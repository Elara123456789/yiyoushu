'use strict';
/**
 * 结构化卡片引擎（T04 · 零依赖，纯函数 build）
 *
 * 14 类 card_type 枚举（任务列表 §12.3）。每卡标准结构：
 *   {id, card_type, payload, actions[], data_origin, simulated, source_ref}
 * 卡片内容全部来自真实业务数据（draft / trace / purchase_task / inventory / alerts / catalog），
 * 绝不从 Markdown 解析、绝不由模型输出卡片或金额、卡片内不出现无 source_ref 的业务数字。
 */
const crypto = require('crypto');
const catalog = require('./catalog');
const replenish = require('./replenish');

const CARD_TYPES = [
  'purchase_requirement', 'product_recommend', 'supplier_compare', 'purchase_memory',
  'inventory_warning', 'replenish_suggest', 'price_alert', 'purchase_list',
  'recurring_task', 'order_review', 'payment_status', 'fulfillment',
  'expense_analysis', 'exception',
];

function card(cardType, payload, actions, sourceRef, dataOrigin, simulated, seq) {
  return {
    id: `card_${cardType}_${seq}_${crypto.randomBytes(3).toString('hex')}`,
    card_type: cardType,
    payload,
    actions: Array.isArray(actions) ? actions : [],
    data_origin: dataOrigin,
    simulated: !!simulated,
    source_ref: sourceRef,
  };
}

/**
 * 由真实业务数据生成 cards[]（不读库、不写库、无副作用）。
 * @param {Object} ctx 请求上下文
 * @param {Object} input {draft,trace,task,inventory,alerts,order,payment}
 * @returns {Array<Object>}
 */
function build(ctx, input) {
  const o = input || {};
  const draft = o.draft || null;
  const trace = Array.isArray(o.trace) ? o.trace : [];
  const task = o.task || null;
  const inventory = Array.isArray(o.inventory) ? o.inventory : [];
  const alerts = Array.isArray(o.alerts) ? o.alerts : [];
  const origin = (ctx && ctx.data_origin) || 'demo';
  const simulated = ctx ? ctx.simulated !== false : true;
  const cards = [];
  let seq = 0;
  const add = (type, payload, actions, sourceRef) => {
    cards.push(card(type, payload, actions, sourceRef, origin, simulated, (seq += 1)));
  };

  // 1) 采购需求确认卡：字段直接来自草稿，不含任何金额。
  if (draft) {
    add('purchase_requirement', {
      category: draft.category || null,
      volume_ml: draft.volume_ml || null,
      qty: draft.qty || null,
      qty_unit: draft.qty_unit || null,
      budget: draft.budget ?? null,
      deadline: draft.deadline || null,
      deadline_text: draft.deadline_text || null,
      missing: Array.isArray(draft.missing) ? draft.missing.map((m) => m.field) : [],
      ready: !!draft.ready,
      items: Array.isArray(draft.items) ? draft.items.length : 0,
    }, [
      { action: 'edit_draft', label: '改数量', endpoint: 'POST /api/draft/edit', patch: { qty: null } },
      { action: 'edit_draft', label: '改预算', endpoint: 'POST /api/draft/edit', patch: { budget: null } },
    ], `draft:${draft.id || 'current'}`);
  }

  // 2) 多供应商比价卡：3 家档案来自 catalog.SUPPLIERS（真实资料），
  //    金额只在存在真实 catalog.quote 候选时展示，且每条带 source_ref。
  const candidates = draft && draft.candidates && Array.isArray(draft.candidates.available)
    ? draft.candidates.available : [];
  add('supplier_compare', {
    suppliers: Object.values(catalog.SUPPLIERS).map((s) => ({
      id: s.id, name: s.name, city: s.city, rating: s.rating, tags: [...(s.tags || [])],
      source_ref: `catalog.SUPPLIERS:${s.id}`,
    })),
    compared: candidates.length,
    options: candidates.slice(0, 5).map((c) => ({
      sku_id: c.sku_id, name: c.name, supplier_id: c.supplier && c.supplier.id,
      supplier_name: c.supplier && c.supplier.name,
      total: c.total, goods_amount: c.goods_amount, freight: c.freight,
      source_ref: `catalog.quote:${c.sku_id}`,
    })),
    trace_stage: trace.some((t) => t.tool === 'compare_price') ? 'compare_price' : null,
  }, [
    { action: 'switch_supplier', label: '换一家', endpoint: 'POST /api/suppliers/switch', patch: { authorized: false } },
  ], 'catalog.SUPPLIERS|catalog.quote');

  // 3/4) 库存预警 + 补货建议：数量由 replenish.calc 从真实台账计算。
  const calcResult = replenish.calc(inventory, ctx);
  const suggestions = calcResult.ok && Array.isArray(calcResult.items) ? calcResult.items : [];
  const needRows = suggestions.filter((r) => r.suggest_qty > 0);
  add('inventory_warning', {
    horizon_days: calcResult.horizon_days || 7,
    checked: inventory.length,
    risk_count: needRows.length,
    rows: needRows.map((r) => ({
      inventory_id: r.inventory_id, sku_id: r.sku_id, name: r.name,
      on_hand: inventory.find((i) => i.id === r.inventory_id)?.on_hand ?? null,
      safety_stock: r.breakdown && r.breakdown.safety_stock,
      suggest_qty: r.suggest_qty,
      source_ref: r.source_ref,
    })),
    needs_estimate: !calcResult.ok,
  }, [
    { action: 'estimate', label: '填写日均消耗', endpoint: 'POST /api/inventory/:id/estimate' },
  ], `inventory:list:${inventory.length}`);

  add('replenish_suggest', {
    ok: calcResult.ok,
    horizon_days: calcResult.horizon_days || 7,
    error: calcResult.error || null,
    suggest_qty: calcResult.ok ? calcResult.total_suggest_qty : null,
    estimate_form: calcResult.estimate_form || null,
    items: suggestions.map((r) => ({
      sku_id: r.sku_id, name: r.name, suggest_qty: r.suggest_qty,
      daily_usage: r.daily_usage, daily_usage_source: r.daily_usage_source,
      user_confirmed_estimate: !!r.user_confirmed_estimate,
      breakdown: r.breakdown, source_ref: r.source_ref,
    })),
    computed_by: 'replenish.calc',
  }, [
    { action: 'calc', label: '重新测算', endpoint: 'POST /api/replenish/calc' },
  ], 'replenish.calc|inventory:list');

  // 5) 涨价提醒卡：只有 alerts.rebuild 判定命中阈值的记录才出现。
  const priceAlerts = alerts.filter((a) => a.type === 'price_increase');
  if (priceAlerts.length) {
    add('price_alert', {
      count: priceAlerts.length,
      threshold: priceAlerts[0].threshold,
      rows: priceAlerts.map((a) => ({
        sku_id: a.sku_id, supplier_id: a.supplier_id,
        prev_price: a.prev_price, cur_price: a.cur_price,
        change_pct: a.change_pct, computed_by: a.computed_by || 'quotes.changePct',
        prev_quote_id: a.prev_quote_id || null, cur_quote_id: a.cur_quote_id || null,
        source_ref: a.source_ref,
      })),
    }, [
      { action: 'switch_supplier', label: '换供应商', endpoint: 'POST /api/suppliers/switch', patch: { authorized: false } },
    ], priceAlerts[0].source_ref || 'alerts:rebuild');
  }

  // 6) 多商品采购清单卡：只在本会话确有 purchase_task 时生成（不伪造清单）。
  if (task) {
    add('purchase_list', {
      purchase_task_id: task.id,
      status: task.status,
      items: (task.items || []).map((it, i) => ({
        item_index: i, sku_id: it.sku_id, qty: it.qty, qty_unit: it.qty_unit,
        source_ref: `catalog.quote:${it.sku_id}`,
      })),
      by_supplier: task.by_supplier || [],
      goods_amount: task.goods_amount, freight: task.freight, total: task.total,
      over_budget: task.over_budget, conflicts: task.conflicts || [],
      quote_valid_until: task.quote_valid_until,
      plan_source: task.plan_source,
      source_ref: task.source_ref,
    }, [
      { action: 'recalc', label: '改数量', endpoint: 'POST /api/purchase-tasks/:id/recalc', patch: { item_index: 0, qty: null } },
      { action: 'review', label: '去审核', endpoint: 'POST /api/orders/:id/review' },
    ], task.source_ref || `purchase_tasks:${task.id}`);
  }

  // 7) 执行记录卡：trace 每个 tool 都对应真实阶段，不凭空生成阶段。
  if (trace.length) {
    add('expense_analysis', {
      stages: trace.map((t) => ({ tool: t.tool, label: t.label || t.tool, detail: t.detail || null })),
      stage_count: trace.length,
    }, [], `trace:${trace.length}:real_stages`);
  }

  // 8) 异常卡：预算冲突/缺估算/报价变化等真实异常才生成。
  const exceptions = [];
  if (task && task.status === 'conflicts') exceptions.push({ code: 'budget_conflict', detail: task.conflicts });
  if (!calcResult.ok) exceptions.push({ code: 'need_usage_estimate', detail: calcResult.estimate_form });
  if (exceptions.length) {
    add('exception', { exceptions }, [
      { action: 'edit_draft', label: '调预算', endpoint: 'POST /api/draft/edit' },
      { action: 'calc', label: '重新测算', endpoint: 'POST /api/replenish/calc' },
    ], 'exceptions:real');
  }

  return cards;
}

/**
 * 卡片动作分发（唯一允许映射到已注册接口的动作）。
 * 返回新的 cards[] + agent_state + trace，不伪造执行结果。
 */
function applyAction(cardId, action, patch, ctx) {
  const p = patch || {};
  const agent = require('./agent');
  const purchaseTask = require('./purchase-task');
  const suppliers = require('./suppliers');
  const agentState = require('./agent-state');
  const store = require('./store');
  const inventory = require('./inventory');
  const alerts = require('./alerts');
  const trace = [];

  let result = null;
  if (action === 'edit_draft') {
    const sessionId = p.session_id;
    result = agent.editDraft(sessionId, p.patch || p, ctx);
    trace.push({ tool: 'recompute', label: '条件已更新，重新比价', detail: 'edit_draft' });
  } else if (action === 'recalc') {
    result = purchaseTask.recalc(ctx, p.task_id || p.purchase_task_id, p.patch || p);
    trace.push({ tool: 'purchase_task_recalc', label: '联合清单重算', detail: 'purchase-task.recalc' });
  } else if (action === 'switch_supplier') {
    result = suppliers.assertSwitchAuthorized(ctx, p.from_id, p.to_id, p.authorized);
    trace.push({ tool: 'compare_price', label: '换供应商授权校验', detail: 'suppliers.assertSwitchAuthorized' });
  } else if (action === 'estimate') {
    result = inventory.estimate(ctx, p.inventory_id, p.daily_usage, p.confirmed);
    trace.push({ tool: 'replenish_calc', label: '用户确认估算', detail: 'inventory.estimate' });
  } else if (action === 'calc') {
    result = replenish.calc(inventory.list(ctx), ctx, p.horizon_days);
    trace.push({ tool: 'replenish_calc', label: '重新测算补货', detail: 'replenish.calc' });
  } else if (action === 'review') {
    // 独立审核页属 T05：本批不提前实现，也不伪造审核/支付结果。
    const orderSvc = require('./order');
    if (typeof orderSvc.review === 'function') {
      require('./context').assertRole(ctx,['owner','manager']);
      require('./scope').owned(store.get(),'orders',p.order_id,ctx);
      result = orderSvc.review(p.order_id, p.client_total, ctx);
      trace.push({ tool: 'review_required', label: '订单审核', detail: 'order.review' });
    } else {
      return {
        ok: false,
        error: 'REVIEW_NOT_AVAILABLE',
        message: '独立订单审核将在 T05 接入，当前不生成订单或支付。',
        card_id: cardId, cards: [], agent_state: null, trace,
      };
    }
  } else {
    return { ok: false, error: 'UNKNOWN_ACTION', message: `未知卡片动作：${action}`, card_id: cardId, cards: [], agent_state: null, trace };
  }

  if(result?.ok===false)return {...result,card_id:cardId};
  const sessionId = p.session_id || (result && result.session_id) || null;
  const session = sessionId ? store.get().sessions[sessionId] : null;
  const draft = session ? session.draft : (result && result.draft) || null;
  const taskId = session && session.purchase_task_id ? session.purchase_task_id : p.task_id || null;
  let task = null;
  if (taskId) {
    try { task = purchaseTask.get(ctx, taskId); } catch (_) { task = null; }
  }
  const cards = build(ctx, {
    draft, trace,
    task: task || (result && result.id && result.by_supplier ? result : null),
    inventory: inventory.list(ctx),
    alerts: alerts.list(ctx),
  });
  return {
    ok: true,
    card_id: cardId,
    action,
    result,
    cards,
    agent_state: sessionId ? agentState.forSession(sessionId) : null,
    trace,
  };
}

module.exports = { CARD_TYPES, build, applyAction, card };
