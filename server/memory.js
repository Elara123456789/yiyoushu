'use strict';
/**
 * 采购记忆：从历史订单派生，支持查看 / 删除（PRD 6.4）
 * 记忆是「店铺级」的，不随会话丢失。
 */
const store = require('./store');
const catalog = require('./catalog');
const settings = require('./shop-settings');

function ensure() {
  const db = store.get();
  if (!db.memory_hidden) db.memory_hidden = { skus: [], suppliers: [], orders: [] };
  return db;
}

/**
 * 采购记忆汇总。
 * @param {Object} [ctx] 请求上下文；传入时按 merchant_id 分区过滤（GET /api/memory 用）。
 *                       不传时保持 v0.6 全库行为（agent.js 内部读取历史用）。
 */
function summary(ctx) {
  const db = ensure();
  const {hidden,prefs} = settings(ctx);
  // 只有真实完成的采购才进入记忆（未支付/已取消的不算）
  let orders = Object.values(db.orders).filter((o) => !hidden.orders.includes(o.id) && o.paid_at);
  if (ctx && ctx.merchant_id) {
    // 兼容：无 merchant_id 的遗留记录归默认演示分区，真实商户看不到任何演示记录。
    orders = orders.filter((o) => (o.merchant_id || 'm_demo') === ctx.merchant_id);
  }

  const bySku = new Map();
  const bySup = new Map();

  for (const o of orders) {
    for (const it of o.items) {
      const prod = catalog.getProduct(it.sku_id);
      const cur = bySku.get(it.sku_id) || {
        sku_id: it.sku_id,
        name: it.name,
        spec_text: it.spec_text,
        supplier_name: it.supplier.name,
        base_unit: (prod && prod.base_unit) || '个',
        times: 0,
        total_qty: 0,
        last_price: it.price_per_unit,
        last_at: 0,
        last_order_no: null,
        last_qty: 0,
      };
      cur.times += 1;
      const receipt=db.receipts?.['rcv:'+o.id];
      const actual=receipt?.received_qty.find(row=>row.sku_id===it.sku_id)?.received_qty ?? it.billable_qty;
      cur.total_qty += actual;
      if (o.created_at >= cur.last_at) {
        cur.last_at = o.created_at;
        cur.last_order_no = o.no;
        cur.last_order_id = o.id;
        cur.last_qty = actual;
        cur.last_price = it.price_per_unit;
      }
      bySku.set(it.sku_id, cur);

      const sup = it.supplier;
      const s = bySup.get(sup.id) || {
        id: sup.id,
        name: sup.name,
        city: sup.city,
        rating: sup.rating,
        orders: 0,
        amount: 0,
        last_at: 0,
      };
      s.orders += 1;
      s.amount += it.total;
      if (o.created_at >= s.last_at) s.last_order_id = o.id;
      s.last_at = Math.max(s.last_at, o.created_at);
      bySup.set(sup.id, s);
    }
  }

  const items = [...bySku.values()]
    .filter((x) => !hidden.skus.includes(x.sku_id))
    .sort((a, b) => b.last_at - a.last_at);

  const suppliers = [...bySup.values()]
    .filter((x) => !hidden.suppliers.includes(x.id))
    .sort((a, b) => b.last_at - a.last_at);

  // 最近一次采购（供「上次那家」使用）；与 agent.lastPurchase 统一按 paid_at 排序
  const lastOrder = orders.slice().sort((a, b) => (b.paid_at || 0) - (a.paid_at || 0))[0] || null;

  return {
    items,
    suppliers,
    prefs,
    last_order: lastOrder
      ? {
          id: lastOrder.id,
          no: lastOrder.no,
          at: lastOrder.paid_at || lastOrder.created_at,
          total: lastOrder.total,
          item_name: lastOrder.items[0].name,
          supplier_name: lastOrder.items[0].supplier.name,
        }
      : null,
    orders_count: orders.length,
  };
}

function hide(type, id, ctx) {
  const {hidden} = settings(ctx);
  const key = type === 'sku' ? 'skus' : type === 'supplier' ? 'suppliers' : 'orders';
  if (!hidden[key].includes(id)) hidden[key].push(id);
  store.save();
  return { ok: true };
}

function restore(type, id, ctx) {
  const {hidden} = settings(ctx);
  const key = type === 'sku' ? 'skus' : type === 'supplier' ? 'suppliers' : 'orders';
  hidden[key] = hidden[key].filter((x) => x !== id);
  store.save();
  return { ok: true };
}

function setPrefs(patch, ctx) {
  const {prefs} = settings(ctx);
  for(const key of ['address','contact']) if(typeof patch[key]==='string') prefs[key]=patch[key];
  store.save();
  return { ok: true, prefs };
}

module.exports = { summary, hide, restore, setPrefs, ensure };
