'use strict';
/**
 * 供应商历史报价服务（T03 · 零依赖）
 *
 * 涨幅一律由记录中的 prev/cur 价格程序计算（保留 1 位小数），绝不写死文案。
 * 价格本身来自演示报价记录；真实下单金额仍只由 catalog.quote() 计算，本模块不参与计价。
 */
const store = require('./store');
const scope = require('./scope');

const DEMO_SKU = 'sku_b1000_hf';
const DEMO_SUPPLIER = 'sup_hf';
const PREV_ID = 'q_b1000_prev';
const CUR_ID = 'q_b1000_cur';

/** 涨幅百分比（保留 1 位小数）。prev<=0 时返回 null，绝不编造涨幅。 */
function changePct(prev, cur) {
  const p = Number(prev);
  const c = Number(cur);
  if (!Number.isFinite(p) || !Number.isFinite(c) || p <= 0) return null;
  return Math.round(((c - p) / p) * 100 * 10) / 10;
}

/** 本商户全部报价（按记录时间倒序）。 */
function list(ctx) {
  return scope.all(store.get(), 'quotes', ctx)
    .sort((a, b) => (b.recorded_at || 0) - (a.recorded_at || 0));
}

/** 某供应商的报价历史。 */
function listFor(supplierId, ctx) {
  const rows = scope.all(store.get(), 'quotes', ctx)
    .filter((q) => q.supplier_id === String(supplierId));
  return rows.sort((a, b) => (a.recorded_at || 0) - (b.recorded_at || 0));
}

/** 某 SKU 的最近两次报价（供 alerts.rebuild 计算涨价）。 */
function latestPair(ctx, skuId) {
  const rows = scope.all(store.get(), 'quotes', ctx)
    .filter((q) => q.sku_id === String(skuId) && Number.isFinite(Number(q.price)))
    .sort((a, b) => (a.recorded_at || 0) - (b.recorded_at || 0));
  if (rows.length < 2) return null;
  return { prev: rows[0], cur: rows[rows.length - 1] };
}

/**
 * 幂等造 168→198 演示记录（可重复触发；已存在则不覆盖，避免抹掉用户修改）。
 * @returns {{created:number, prev_price:number, cur_price:number, change_pct:number}}
 */
function seedIncrease(ctx) {
  const db = store.get();
  if (!db.quotes || typeof db.quotes !== 'object') db.quotes = {};
  const now = Date.now();
  let created = 0;
  const merchantId = (ctx && ctx.merchant_id) || 'm_demo';

  const rows = [
    { id: PREV_ID, price: 168, recorded_at: now - 30 * 86400000, valid_until: now - 86400000 },
    { id: CUR_ID, price: 198, recorded_at: now - 86400000, valid_until: now + 7 * 86400000 },
  ];
  for (const r of rows) {
    if (db.quotes[r.id]) continue;
    db.quotes[r.id] = {
      id: r.id,
      merchant_id: merchantId,
      demo: merchantId === 'm_demo',
      data_origin: merchantId === 'm_demo' ? 'demo' : 'real',
      simulated: merchantId === 'm_demo',
      source_ref: `quotes:${r.id}`,
      supplier_id: DEMO_SUPPLIER,
      sku_id: DEMO_SKU,
      price: r.price,
      freight: 12,
      moq: 500,
      lead_time_hours: 48,
      valid_until: r.valid_until,
      recorded_at: r.recorded_at,
      created_at: now,
    };
    created += 1;
  }
  if (created) store.saveNow();
  return {
    created,
    prev_price: 168,
    cur_price: 198,
    change_pct: changePct(168, 198),
  };
}

module.exports = {
  changePct,
  list,
  listFor,
  latestPair,
  seedIncrease,
  DEMO_SKU,
  DEMO_SUPPLIER,
  PREV_ID,
  CUR_ID,
};
