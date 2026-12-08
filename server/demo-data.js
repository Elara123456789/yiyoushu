'use strict';
/**
 * 演示经营域数据 · 幂等 ensure（零依赖，进程内安全）
 *
 * 从 scripts/seed-demo.js 抽出的纯逻辑：3 项库存 / 3 家供应商 / 168→198 历史报价 / 涨价告警。
 * 服务启动钩子（server/index.js）与演示脚本（scripts/seed-demo.js）共用这一份实现，
 * 因此独立副本只复制 server/ 也能正常启动，不需要 scripts/ 目录。
 *
 * 硬约束：只写 m_demo 分区；只在记录缺失时补写，绝不覆盖用户已修改的数据或真实商户数据；
 * 每条带 merchant_id / demo / data_origin / simulated / source_ref / created_at。
 */
const schema = require('./schema');
const catalog = require('./catalog');

const DEMO = 'm_demo';
const NOW = Date.now();

function demoStamp(rec, sourceRef) {
  rec.merchant_id = DEMO;
  rec.demo = true;
  rec.data_origin = 'demo';
  rec.simulated = true;
  rec.source_ref = sourceRef;
  if (!rec.created_at) rec.created_at = NOW;
  return rec;
}

/**
 * 幂等补齐经营域主数据；已存在则不动，避免覆盖用户修改（如盘点后的 on_hand）。
 * @param {Object} db store.get() 返回的库对象
 * @returns {{inventory:number, suppliers:number, quotes:number, alerts:number}} 新增计数
 */
function seedBusinessData(db) {
  schema.ensureCollections(db);
  const added = { inventory: 0, suppliers: 0, quotes: 0, alerts: 0 };

  // 3 项物料库存台账（映射现有 SKU，11 字段齐全）
  const inventory = [
    {
      id: 'inv_b1000', sku_id: 'sku_b1000_hf', name: '1000ml 一次性打包盒 · 带盖',
      spec_text: catalog.specText(catalog.getProduct('sku_b1000_hf')), unit: '个',
      on_hand: 1200, daily_usage: 60, daily_usage_source: 'measured',
      safety_stock: 300, in_transit_qty: 500, in_transit_eta: NOW + 2 * 86400000,
      last_checked_at: null, lead_time_hours: 48, units_per_pack: 500,
    },
    {
      id: 'inv_t200', sku_id: 'sku_t200_hf', name: '餐巾纸 · 200 抽/包',
      spec_text: catalog.specText(catalog.getProduct('sku_t200_hf')), unit: '包',
      on_hand: 260, daily_usage: 22, daily_usage_source: 'measured',
      safety_stock: 60, in_transit_qty: 0, in_transit_eta: null,
      last_checked_at: null, lead_time_hours: 48, units_per_pack: 30,
    },
    {
      id: 'inv_g100', sku_id: 'sku_g100_hf', name: '一次性 PE 手套 · 100 只/包',
      spec_text: catalog.specText(catalog.getProduct('sku_g100_hf')), unit: '包',
      on_hand: 48, daily_usage: 6, daily_usage_source: 'measured',
      safety_stock: 20, in_transit_qty: 0, in_transit_eta: null,
      last_checked_at: null, lead_time_hours: 48, units_per_pack: 20,
    },
  ];
  for (const item of inventory) {
    if (!db.inventory[item.id]) {
      db.inventory[item.id] = demoStamp(item, `inventory:${item.id}:catalog.${item.sku_id}`);
      added.inventory += 1;
    }
  }

  // 3 家供应商档案（映射 catalog.SUPPLIERS）
  const suppliers = [
    {
      id: 'sup_hf', name: catalog.getSupplier('sup_hf').name, contact: '恒丰业务 · 138****2210',
      main_products: ['打包盒', '餐巾纸', '一次性手套'], frequent_products: ['1000ml 打包盒', '200 抽餐巾纸'],
      moq: 500, freight: 12, lead_time_hours: 48, status: 'preferred', note: '老供应商，48h 发货',
      history: [{ at: NOW - 14 * 86400000, text: '历史履约正常', on_time: true }],
    },
    {
      id: 'sup_sf', name: catalog.getSupplier('sup_sf').name, contact: '顺发批发 · 139****8831',
      main_products: ['打包盒', '一次性手套'], frequent_products: ['1000ml 打包盒（整箱）'],
      moq: 500, freight: 0, lead_time_hours: 24, status: 'backup', note: '24h 发货，满额包邮',
      history: [{ at: NOW - 7 * 86400000, text: '历史履约正常', on_time: true }],
    },
    {
      id: 'sup_xd', name: catalog.getSupplier('sup_xd').name, contact: '鑫达包装 · 137****5520',
      main_products: ['打包盒', '餐巾纸'], frequent_products: ['加厚打包盒'],
      moq: 2000, freight: 20, lead_time_hours: 72, status: 'active', note: '加厚款',
      history: [],
    },
  ];
  for (const s of suppliers) {
    if (!db.suppliers[s.id]) {
      db.suppliers[s.id] = demoStamp(s, `suppliers:${s.id}:catalog.SUPPLIERS`);
      added.suppliers += 1;
    }
  }

  // 历史报价：同一 SKU 由 168 → 198（涨幅由记录计算，不写死文案）
  const quotes = [
    {
      id: 'q_b1000_prev', supplier_id: 'sup_hf', sku_id: 'sku_b1000_hf',
      price: 168, freight: 12, moq: 500, lead_time_hours: 48,
      valid_until: NOW - 86400000, recorded_at: NOW - 30 * 86400000,
    },
    {
      id: 'q_b1000_cur', supplier_id: 'sup_hf', sku_id: 'sku_b1000_hf',
      price: 198, freight: 12, moq: 500, lead_time_hours: 48,
      valid_until: NOW + 7 * 86400000, recorded_at: NOW - 1 * 86400000,
    },
  ];
  for (const q of quotes) {
    if (!db.quotes[q.id]) {
      db.quotes[q.id] = demoStamp(q, `quotes:${q.id}`);
      added.quotes += 1;
    }
  }

  // 涨价告警：change_pct 由 168→198 程序计算 = 17.9，阈值 0.10
  const prev = 168;
  const cur = 198;
  const changePct = Math.round(((cur - prev) / prev) * 100 * 10) / 10;
  if (!db.alerts.alert_price_b1000) {
    db.alerts.alert_price_b1000 = demoStamp({
      id: 'alert_price_b1000', type: 'price_increase', sku_id: 'sku_b1000_hf', supplier_id: 'sup_hf',
      prev_price: prev, cur_price: cur, change_pct: changePct, threshold: 0.10,
      detected_at: NOW,
    }, 'quotes:q_b1000_prev|q_b1000_cur');
    added.alerts += 1;
  }

  return added;
}

module.exports = { demoStamp, seedBusinessData, DEMO };
