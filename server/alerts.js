'use strict';
/**
 * 经营异常告警（T03 · 零依赖）
 *
 * rebuild(ctx) 只从真实记录派生：quotes（涨价）、inventory（低库存）、purchase_tasks（预算冲突）。
 * price_increase 的 change_pct 一律由 quotes.changePct(prev,cur) 程序计算，
 * 且仅当 change_pct / 100 >= PRICE_ALERT_THRESHOLD(默认 0.10) 才命中；source_ref 可下钻到原始报价记录。
 */
const store = require('./store');
const scope = require('./scope');
const env = require('./env');
const quotes = require('./quotes');

const THRESHOLD = () => env.priceAlertThreshold();

function stamp(rec, ctx, sourceRef) {
  if (!rec.created_at) rec.created_at = Date.now();
  return scope.stamp(rec, ctx, { source_ref: sourceRef });
}

/** 删除本商户中由某类来源派生的旧告警（用户手工创建的其它告警保留）。 */
function clearDerived(db, ctx, type, prefix) {
  let removed = 0;
  for (const rec of scope.all(db, 'alerts', ctx)) {
    if (rec.type === type && String(rec.source_ref || '').startsWith(prefix)) {
      delete db.alerts[rec.id];
      removed += 1;
    }
  }
  return removed;
}

/**
 * 重建本商户派生告警。
 * @returns {{rebuilt:number, by_type:Object, threshold:number, source:'rebuild'}}
 */
function rebuild(ctx) {
  const db = store.get();
  if (!db.alerts || typeof db.alerts !== 'object') db.alerts = {};
  const threshold = THRESHOLD();
  const byType = { price_increase: 0, low_stock: 0, budget_conflict: 0 };

  clearDerived(db, ctx, 'price_increase', 'quotes:');
  clearDerived(db, ctx, 'low_stock', 'inventory:');
  clearDerived(db, ctx, 'budget_conflict', 'purchase_tasks:');

  // 1) 涨价：按 (supplier_id, sku_id) 分组，取最早/最新两条报价程序计算涨幅
  const groups = new Map();
  for (const q of scope.all(db, 'quotes', ctx)) {
    if (!Number.isFinite(Number(q.price))) continue;
    const key = `${q.supplier_id}|${q.sku_id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(q);
  }
  for (const [key, rows] of groups) {
    rows.sort((a, b) => (a.recorded_at || 0) - (b.recorded_at || 0));
    if (rows.length < 2) continue;
    const prev = rows[0];
    const cur = rows[rows.length - 1];
    const pct = quotes.changePct(prev.price, cur.price);
    if (pct == null || pct <= 0) continue;
    if (pct / 100 < threshold) continue;
    const [, skuId] = key.split('|');
    const id = `alert_price_${skuId}_${String(cur.id).replace(/[^\w-]/g, '')}`;
    db.alerts[id] = stamp({
      id,
      type: 'price_increase',
      sku_id: skuId,
      supplier_id: cur.supplier_id,
      prev_price: Number(prev.price),
      cur_price: Number(cur.price),
      change_pct: pct,
      threshold,
      computed_by: 'quotes.changePct',
      prev_quote_id: prev.id,
      cur_quote_id: cur.id,
      detected_at: Date.now(),
      status: 'open',
    }, ctx, `quotes:${prev.id}|quotes:${cur.id}`);
    byType.price_increase += 1;
  }

  // 2) 低库存：现有量低于安全库存
  for (const inv of scope.all(db, 'inventory', ctx)) {
    const onHand = Number(inv.on_hand);
    const safety = Number(inv.safety_stock);
    if (!Number.isFinite(onHand) || !Number.isFinite(safety) || onHand >= safety) continue;
    const id = `alert_low_${inv.id}`;
    db.alerts[id] = stamp({
      id,
      type: 'low_stock',
      sku_id: inv.sku_id,
      on_hand: onHand,
      safety_stock: safety,
      gap: Math.max(0, safety - onHand),
      detected_at: Date.now(),
      status: 'open',
    }, ctx, `inventory:${inv.id}`);
    byType.low_stock += 1;
  }

  // 3) 预算冲突：联合清单 status=conflicts
  for (const t of scope.all(db, 'purchase_tasks', ctx)) {
    if (t.status !== 'conflicts') continue;
    const id = `alert_budget_${t.id}`;
    db.alerts[id] = stamp({
      id,
      type: 'budget_conflict',
      purchase_task_id: t.id,
      budget: t.budget,
      total: t.total,
      conflicts: Array.isArray(t.conflicts) ? t.conflicts.length : 0,
      detected_at: Date.now(),
      status: 'open',
    }, ctx, `purchase_tasks:${t.id}`);
    byType.budget_conflict += 1;
  }

  const rebuilt = byType.price_increase + byType.low_stock + byType.budget_conflict;
  store.save();
  return { rebuilt, by_type: byType, threshold, source: 'rebuild' };
}

/** 本商户告警列表（可按 type 过滤），派生告警先重建保证与真实记录一致。 */
function list(ctx, type) {
  rebuild(ctx);
  let rows = scope.all(store.get(), 'alerts', ctx);
  if (type) rows = rows.filter((a) => a.type === String(type));
  return rows.sort((a, b) => (b.detected_at || b.created_at || 0) - (a.detected_at || a.created_at || 0));
}

module.exports = { rebuild, list, clearDerived, THRESHOLD };
