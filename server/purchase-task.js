'use strict';
/**
 * 多商品联合采购清单（T04 · 零依赖）
 *
 * 金额一律来自 catalog.quote()，约束一律来自 constraints.evaluate()；
 * by_supplier 按供应商聚单、运费按供应商计一次（取该供应商各项运费最大值）。
 * 预算不足时 status='conflicts' + 3 个调整项，保留真实计算总额，
 * 但绝不生成「刚好等于预算」的虚假方案，也绝不建订单、绝不生成支付链接。
 */
const store = require('./store');
const scope = require('./scope');
const context = require('./context');
const env = require('./env');
const catalog = require('./catalog');
const constraints = require('./constraints');
const operationLog = require('./operation-log');

const ADJUSTMENTS = ['调数量', '调预算', '换供应商'];

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

/** 纯计算：逐项报价 + 逐项硬约束 → 聚单 → 总额与冲突。 */
function compute(ctx, rows, budget, deadline) {
  const built = [];
  const conflicts = [];
  const freightBySupplier = new Map();
  let goods = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] || {};
    const p = catalog.getProduct(row.sku_id);
    if (!p) {
      conflicts.push({ item_index: i, code: 'NO_PRODUCT', message: `第 ${i + 1} 项商品不存在或已下架：${row.sku_id}` });
      continue;
    }
    const q = catalog.quote(p, row.qty, row.qty_unit);
    // 逐项只校验规格/数量/库存/交期；整体预算在汇总后判定，避免单项预算误判。
    const checked = constraints.evaluate(p, q, {
      qty: row.qty, qty_unit: row.qty_unit, category: row.category || p.category,
      volume_ml: row.volume_ml != null ? row.volume_ml : p.spec.volume_ml,
      budget: null, deadline: deadline || null,
    });
    if (!checked.eligible) {
      for (const f of checked.failures) {
        conflicts.push({ item_index: i, sku_id: p.id, code: f.error, message: `${p.name}：${f.reason}` });
      }
    }
    const sid = p.supplier_id;
    if (!freightBySupplier.has(sid) || freightBySupplier.get(sid).freight < q.freight) {
      freightBySupplier.set(sid, {
        supplier_id: sid,
        supplier_name: catalog.getSupplier(sid).name,
        freight: q.freight,
      });
    }
    built.push({
      item_index: i,
      sku_id: p.id,
      name: p.name,
      spec_text: q.spec_text,
      supplier_id: sid,
      supplier_name: catalog.getSupplier(sid).name,
      qty: Number(row.qty),
      qty_unit: row.qty_unit || p.base_unit,
      billable_qty: q.billable_qty,
      price_per_unit: q.price_per_unit,
      goods_amount: q.goods_amount,
      freight: q.freight,
      lead_time_hours: q.lead_time_hours,
      stock_ok: q.stock_ok,
      warnings: q.warnings,
      source_ref: `catalog.quote:${p.id}`,
    });
    goods = round2(goods + q.goods_amount);
  }

  const bySupplier = [];
  for (const [, head] of freightBySupplier) {
    const groupItems = built.filter((it) => it.supplier_id === head.supplier_id);
    const groupGoods = round2(groupItems.reduce((s, it) => s + it.goods_amount, 0));
    bySupplier.push({
      supplier_id: head.supplier_id,
      supplier_name: head.supplier_name,
      items: groupItems.map((it) => it.item_index),
      goods_amount: groupGoods,
      freight: head.freight,
      subtotal: round2(groupGoods + head.freight),
    });
  }
  const freight = round2(bySupplier.reduce((s, g) => s + g.freight, 0));
  const total = round2(goods + freight);
  const overBudget = budget != null && total > Number(budget);
  if (overBudget) {
    conflicts.unshift({
      code: 'OVER_BUDGET',
      message: `含运费总额 ¥${total.toFixed(2)} 超过预算 ¥${Number(budget).toFixed(2)}（超出 ¥${(total - Number(budget)).toFixed(2)}）`,
      total,
      budget: Number(budget),
    });
  }

  return {
    items: built,
    by_supplier: bySupplier,
    goods_amount: goods,
    freight,
    total,
    over_budget: overBudget,
    conflicts,
    adjustments: overBudget || conflicts.length ? [...ADJUSTMENTS] : [],
    status: overBudget || conflicts.length ? 'conflicts' : 'ready',
    source_ref: built.length ? built.map((it) => it.source_ref).join('|') : 'catalog.quote:none',
    data_origin: (ctx && ctx.data_origin) || 'demo',
  };
}

/** 新建联合清单（不建订单、不生成支付）。 */
function create(ctx, input) {
  const db = store.get();
  const rows = Array.isArray(input && input.items) ? input.items : [];
  if (!rows.length) context.fail(400, 'MISSING_ITEMS', '联合采购清单至少需要 1 项商品。');
  const budget = input.budget == null || input.budget === '' ? null : Number(input.budget);
  if (budget != null && (!Number.isFinite(budget) || budget < 0)) {
    context.fail(400, 'INVALID_BUDGET', '预算必须是非负数字。');
  }
  const now = Date.now();
  const result = compute(ctx, rows, budget, input.deadline || null);
  const id = store.uid('ptask');
  const task = {
    id,
    session_id: input.session_id || null,
    status: result.status,
    budget,
    deadline: input.deadline || null,
    items: rows.map((r) => ({ sku_id: r.sku_id, qty: Number(r.qty), qty_unit: r.qty_unit || null })),
    ...result,
    plan_source: {
      type: 'purchase_task',
      source_ref: result.source_ref,
      generated_at: now,
      data_origin: result.data_origin,
    },
    quote_valid_until: now + env.quoteTtlMs(),
    order_created: false,
    quote_ready: false,
    created_at: now,
    updated_at: now,
  };
  scope.stamp(task, ctx, { source_ref: result.source_ref });
  task.created_at = now;
  db.purchase_tasks[id] = task;
  // 关联到会话，供 /api/chat 生成 purchase_list 卡片（不创建周期任务、不建订单）。
  if (input.session_id && db.sessions && db.sessions[input.session_id]) {
    db.sessions[input.session_id].purchase_task_id = id;
  }
  require('./agent-state').emit(db.sessions[input.session_id], task.over_budget?'budget_conflict':'purchase_task_ready',{event_id:'plan:'+task.id});
  operationLog.write(ctx, 'purchase_task.create', 'purchase_task', id, null, {
    status: task.status, total: task.total, items: task.items.length,
  });
  store.saveNow();
  return task;
}

/** 重算：改单项数量后 id 不变、total 重算、source_ref 保留。 */
function recalc(ctx, id, patch) {
  const db = store.get();
  const task = scope.owned(db, 'purchase_tasks', id, ctx);
  const before = { total: task.total, items: task.items.map((i) => ({ ...i })), status: task.status };
  const rows = task.items.map((i) => ({ ...i }));
  const idx = Number(patch && patch.item_index);
  if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length) {
    context.fail(400, 'INVALID_ITEM_INDEX', 'item_index 必须是清单内的有效下标。');
  }
  if (patch.qty != null) rows[idx].qty = Number(patch.qty);
  if (patch.qty_unit != null) rows[idx].qty_unit = patch.qty_unit;
  if (patch.budget !== undefined) task.budget = patch.budget == null ? null : Number(patch.budget);

  const result = compute(ctx, rows, task.budget, task.deadline);
  task.items = rows;
  task.status = result.status;
  task.by_supplier = result.by_supplier;
  task.goods_amount = result.goods_amount;
  task.freight = result.freight;
  task.total = result.total;
  task.over_budget = result.over_budget;
  task.conflicts = result.conflicts;
  task.adjustments = result.adjustments;
  task.source_ref = result.source_ref;
  task.plan_source = {
    type: 'purchase_task_recalc',
    source_ref: result.source_ref,
    generated_at: Date.now(),
    data_origin: result.data_origin,
  };
  task.quote_valid_until = Date.now() + env.quoteTtlMs();
  task.updated_at = Date.now();
  require('./agent-state').emit(db.sessions[task.session_id], task.over_budget?'budget_conflict':'purchase_task_ready',{event_id:'recalc:'+task.id+':'+task.updated_at});
  operationLog.write(ctx, 'purchase_task.recalc', 'purchase_task', id, before, {
    total: task.total, items: task.items, status: task.status,
  });
  store.saveNow();
  return task;
}

function get(ctx, id) {
  return scope.owned(store.get(), 'purchase_tasks', id, ctx);
}

function list(ctx) {
  return scope.all(store.get(), 'purchase_tasks', ctx)
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

module.exports = { create, recalc, get, list, compute, ADJUSTMENTS };
