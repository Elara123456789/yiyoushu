'use strict';
/**
 * 库存台账与盘点（T03 · 零依赖）
 *
 * 11 字段台账：on_hand / daily_usage / daily_usage_source / safety_stock / in_transit_qty /
 * in_transit_eta / last_checked_at / lead_time_hours / units_per_pack / data_origin / source_ref。
 *
 * 盘点 check() 每次恰好写 1 条 stock_ledger（type='check'，unique_key='chk:'+id+':'+ts+序号），
 * 允许多次盘点产生多条流水；收货幂等由 applyReceiptDelta() 的 'ledger:rcv:'+order_id 唯一键保证（T06 调用）。
 */
const crypto = require('crypto');
const store = require('./store');
const scope = require('./scope');
const context = require('./context');
const operationLog = require('./operation-log');

const WRITE_ROLES = ['owner', 'manager'];

/** 本商户库存台账（按 sku 稳定排序）。 */
function list(ctx) {
  return scope.all(store.get(), 'inventory', ctx)
    .sort((a, b) => String(a.sku_id || a.id).localeCompare(String(b.sku_id || b.id)));
}

/** 单条台账（跨商户 403 / 不存在 404）。 */
function detail(ctx, id) {
  return scope.owned(store.get(), 'inventory', id, ctx);
}

function nextCheckKey(db, id, ts) {
  const prefix = `chk:${id}:${ts}`;
  const used = Object.values(db.stock_ledger || {})
    .filter((r) => String(r.unique_key || '').startsWith(prefix)).length;
  return `${prefix}:${used + 1}`;
}

/**
 * 盘点：写恰好 1 条 check 流水并把 on_hand 更新为实盘数。
 * @returns {{ok:true, inventory:Object, ledger:Object, balance_after:number}}
 */
function check(ctx, id, actualQty, note) {
  const db = store.get();
  if (!WRITE_ROLES.includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'inventory', id, { action: 'inventory.check', role: ctx.role }, null);
    context.assertRole(ctx, WRITE_ROLES);
  }
  const qty = Number(actualQty);
  if (!Number.isFinite(qty) || qty < 0) {
    context.fail(400, 'INVALID_QUANTITY', '实盘数量必须是非负数字。');
  }
  const rec = scope.owned(db, 'inventory', id, ctx);
  const before = { on_hand: rec.on_hand, last_checked_at: rec.last_checked_at };
  const ts = Date.now();
  const ledgerId = store.uid('led');
  const ledger = {
    id: ledgerId,
    type: 'check',
    sku_id: rec.sku_id,
    inventory_id: id,
    at: ts,
    qty_delta: Math.round((qty - Number(rec.on_hand || 0)) * 100) / 100,
    balance_after: qty,
    before_qty: Number(rec.on_hand || 0),
    actual_qty: qty,
    note: String(note || ''),
    unique_key: nextCheckKey(db, id, ts),
    ref_order_id: null,
    ref_receive_id: null,
  };
  scope.stamp(ledger, ctx, { source_ref: `inventory:${id}:check:${ledgerId}` });
  if (!db.stock_ledger || typeof db.stock_ledger !== 'object') db.stock_ledger = {};
  db.stock_ledger[ledgerId] = ledger;

  rec.on_hand = qty;
  rec.last_checked_at = ts;
  rec.updated_at = ts;
  operationLog.write(ctx, 'inventory.check', 'inventory', id, before, {
    on_hand: rec.on_hand, last_checked_at: ts, ledger_id: ledgerId,
  });
  store.saveNow();
  return { ok: true, inventory: rec, ledger, balance_after: qty };
}

/**
 * 调整台账：支持 delta（数量增减）与 daily_usage（可置 null）。
 * 数量变化写 1 条 type='adjust' 流水；仅改估算字段时不写实物流水。
 */
function adjust(ctx, id, patch) {
  const db = store.get();
  if (!WRITE_ROLES.includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'inventory', id, { action: 'inventory.adjust', role: ctx.role }, null);
    context.assertRole(ctx, WRITE_ROLES);
  }
  const rec = scope.owned(db, 'inventory', id, ctx);
  const before = { on_hand: rec.on_hand, daily_usage: rec.daily_usage, daily_usage_source: rec.daily_usage_source };
  const p = patch || {};
  let ledger = null;

  if ('delta' in p && Number(p.delta) !== 0) {
    const delta = Number(p.delta);
    if (!Number.isFinite(delta)) context.fail(400, 'INVALID_QUANTITY', '调整量必须是数字。');
    const after = Math.max(0, Math.round((Number(rec.on_hand || 0) + delta) * 100) / 100);
    const ledgerId = store.uid('led');
    ledger = {
      id: ledgerId,
      type: 'adjust',
      sku_id: rec.sku_id,
      inventory_id: id,
      at: Date.now(),
      qty_delta: delta,
      balance_after: after,
      note: String(p.note || ''),
      unique_key: `adj:${id}:${Date.now()}:${crypto.randomBytes(3).toString('hex')}`,
    };
    scope.stamp(ledger, ctx, { source_ref: `inventory:${id}:adjust:${ledgerId}` });
    if (!db.stock_ledger || typeof db.stock_ledger !== 'object') db.stock_ledger = {};
    db.stock_ledger[ledgerId] = ledger;
    rec.on_hand = after;
  }
  if ('daily_usage' in p) {
    rec.daily_usage = p.daily_usage == null ? null : Number(p.daily_usage);
    if (rec.daily_usage == null) rec.daily_usage_source = null;
  }
  rec.updated_at = Date.now();
  operationLog.write(ctx, 'inventory.adjust', 'inventory', id, before, {
    on_hand: rec.on_hand, daily_usage: rec.daily_usage, daily_usage_source: rec.daily_usage_source,
  });
  store.saveNow();
  return { ok: true, inventory: rec, ledger };
}

/**
 * 用户填写/确认日均消耗估算。
 * confirmed:true → daily_usage_source='user_estimate'；daily_usage:null 则清空估算，等待用户填写。
 * 绝不凭空生成日均消耗，也不写实物库存流水。
 */
function estimate(ctx, id, dailyUsage, confirmed) {
  const db = store.get();
  if (!WRITE_ROLES.includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'inventory', id, { action: 'inventory.estimate', role: ctx.role }, null);
    context.assertRole(ctx, WRITE_ROLES);
  }
  const rec = scope.owned(db, 'inventory', id, ctx);
  const before = { daily_usage: rec.daily_usage, daily_usage_source: rec.daily_usage_source };
  if (dailyUsage == null) {
    rec.daily_usage = null;
    rec.daily_usage_source = null;
  } else {
    const n = Number(dailyUsage);
    if (!Number.isFinite(n) || n < 0) context.fail(400, 'INVALID_USAGE', '日均消耗必须是非负数字。');
    rec.daily_usage = n;
    rec.daily_usage_source = confirmed === true ? 'user_estimate' : 'measured';
  }
  rec.updated_at = Date.now();
  operationLog.write(ctx, 'inventory.estimate', 'inventory', id, before, {
    daily_usage: rec.daily_usage, daily_usage_source: rec.daily_usage_source, confirmed: !!confirmed,
  });
  store.saveNow();
  return { ok: true, inventory: rec, daily_usage_source: rec.daily_usage_source };
}

/**
 * 收货入账（供 T06 调用）：按 'ledger:rcv:'+order_id 唯一键查重，
 * 每次收货恰好 1 条流水；重复调用直接返回 already，不改库存。
 */
function applyReceiptDelta(ctx, orderId, items) {
  const db = store.get();
  if (!db.stock_ledger || typeof db.stock_ledger !== 'object') db.stock_ledger = {};
  const uniqueKey = `ledger:rcv:${orderId}`;
  const existing = Object.values(db.stock_ledger).find((r) => r.unique_key === uniqueKey);
  if (existing) return { ok: true, already: true, ledger: existing };

  const rows = Array.isArray(items) ? items : [];
  const changed = [];
  for (const row of rows) {
    const rec = Object.values(db.inventory || {}).find(
      (i) => i.sku_id === row.sku_id && scope.belongsTo(i, ctx)
    );
    if (!rec) continue;
    const delta = Number(row.received_qty || row.qty || 0);
    if (!Number.isFinite(delta) || delta === 0) continue;
    const beforeQty = Number(rec.on_hand || 0);
    rec.on_hand = Math.max(0, Math.round((beforeQty + delta) * 100) / 100);
    rec.updated_at = Date.now();
    changed.push({ inventory_id: rec.id, sku_id: rec.sku_id, before: beforeQty, after: rec.on_hand });
  }
  const ledgerId = store.uid('led');
  const ledger = {
    id: ledgerId,
    type: 'receive',
    at: Date.now(),
    qty_delta: changed.reduce((sum, c) => sum + (c.after - c.before), 0),
    balance_after: null,
    unique_key: uniqueKey,
    ref_order_id: orderId,
    items: changed,
  };
  scope.stamp(ledger, ctx, { source_ref: `receipts:${orderId}:stock_ledger` });
  db.stock_ledger[ledgerId] = ledger;
  operationLog.write(ctx, 'inventory.receive', 'order', orderId, null, { ledger_id: ledgerId, changed });
  store.saveNow();
  return { ok: true, already: false, ledger, changed };
}

module.exports = { list, detail, check, adjust, estimate, applyReceiptDelta };
