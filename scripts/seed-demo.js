'use strict';
/**
 * 一键灌入演示数据（v1.0）
 * 用法：
 *   npm run demo:seed          // 空库时灌入，已有数据则跳过历史订单部分
 *   npm run demo:seed -- --force  // 只重置 m_demo 分区后重新灌入（真实分区与账号零改动）
 *
 * 经营域主数据（3 库存 / 3 供应商 / 168→198 报价 / 涨价告警）的幂等逻辑已下沉到
 * server/demo-data.js，服务启动钩子与本脚本共用同一份实现，避免「外部进程写主库
 * 被服务内存单例覆盖」以及独立副本缺 scripts/ 目录无法启动的问题。
 * 本脚本额外负责造历史已支付订单与周期任务（只在直接运行时执行）。
 */
require('../server/env');
const store = require('../server/store');
const schema = require('../server/schema');
const catalog = require('../server/catalog');
const orderSvc = require('../server/order');
const payment = require('../server/payment');
const tasks = require('../server/tasks');
const demoData = require('../server/demo-data');

const force = process.argv.includes('--force') || process.argv.includes('--reset');
const NOW = Date.now();
const demoStamp = demoData.demoStamp;
const seedBusinessData = demoData.seedBusinessData;

/** 造一笔历史已支付订单（复用既有下单→确认→支付链路，不伪造支付结果）。 */
function seedPaidOrder({ sku_id, qty, qty_unit, daysAgo }) {
  const p = catalog.getProduct(sku_id);
  if (!p) throw new Error(`商品不存在：${sku_id}`);
  const created = orderSvc.createFromDraft({
    session_id: null, sku_id, source: 'seed',
    slots: { qty, qty_unit, budget: null, deadline: null, deadline_text: null, address_text: null },
  });
  if (!created.ok) throw new Error(created.message || created.error);
  const confirmed = orderSvc.confirm(created.order.id, orderSvc.review(created.order.id).review_token, `seed-${created.order.id}`);
  if (!confirmed.ok) throw new Error(confirmed.message || confirmed.error);
  payment.settle(confirmed.payment.id, 'success');
  const pay = store.get().payments[confirmed.payment.id];
  if (pay) {
    pay.trade_no = `SEED${String(Date.now()).slice(-10)}`;
    demoStamp(pay, 'seed:paid_order');
  }
  const order = orderSvc.markPaid(created.order.id);
  const at = NOW - daysAgo * 24 * 3600 * 1000;
  order.created_at = at;
  order.confirmed_at = at + 60 * 1000;
  order.paid_at = at + 2 * 60 * 1000;
  if (pay) {
    pay.created_at = order.confirmed_at;
    pay.paid_at = order.paid_at;
    pay.note = '演示种子数据';
  }
  demoStamp(order, 'seed:paid_order');
  store.saveNow();
  console.log(`  ✓ 已生成历史订单 ${order.no}：${p.name} ×${qty}${qty_unit || p.base_unit}，¥${order.total}`);
  return order;
}

function main() {
  console.log('\n蚁有数 · 演示数据初始化（v1.0 · m_demo 分区）');
  console.log('─'.repeat(48));

  const db = store.get();
  schema.ensureCollections(db);

  if (force) {
    // 只重置演示分区，真实分区（m_real_001）与账号体系零改动。
    const removed = store.resetScoped(schema.DEMO_MERCHANT_ID);
    console.log(`  · 已重置 m_demo 分区：删除 ${removed.removed} 条记录`);
  }

  // 历史订单/周期任务：仅当演示分区没有已支付订单时灌入
  const hasPaid = Object.values(db.orders).some((o) => o.merchant_id === 'm_demo' && o.paid_at);
  if (!hasPaid) {
    // v1.1：演示历史订单覆盖不同供应商与品类，避免订单列表总是同一家「东莞顺发塑业」
    seedPaidOrder({ sku_id: 'sku_b1000_hf', qty: 500, qty_unit: '个', daysAgo: 14 }); // 义乌恒丰包装 · 打包盒
    seedPaidOrder({ sku_id: 'sku_sy_yl', qty: 12, qty_unit: '瓶', daysAgo: 7 });      // 广州粤岭食品原料 · 糖浆
    const t = tasks.create(
      {
        title: '每周五 15:00 采购 500 个 1000ml 打包盒',
        sku_id: 'sku_b1000_hf',
        item_name: catalog.getProduct('sku_b1000_hf').name,
        qty: 500, qty_unit: '个', budget: 200,
        rule: { freq: 'weekly', weekday: 5, time: '15:00', label: '每周五 15:00' },
        mode: 'remind',
      },
      null
    );
    demoStamp(t, 'seed:recurring_task');
    console.log(`  ✓ 已生成周期任务：${t.title}`);
  } else {
    console.log('  · 演示分区已有历史订单，跳过历史订单/周期任务灌入');
  }

  const added = seedBusinessData(db);
  console.log(`  ✓ 经营域数据：库存 +${added.inventory} / 供应商 +${added.suppliers} / 报价 +${added.quotes} / 告警 +${added.alerts}`);

  store.saveNow();
  console.log('─'.repeat(48));
  console.log('演示数据就绪。启动：npm start\n');
}

// 作为脚本直接运行时执行完整灌入（含历史订单/周期任务）；
// 被 server/demo-data 或测试 require 时只暴露函数，绝不产生副作用。
if (require.main === module) main();

module.exports = { demoStamp, seedBusinessData, seedPaidOrder, main };
