'use strict';

// Quote, order and recurring execution use this same set of hard constraints.
function evaluate(p, q, slots) {
  const checks = [];
  const add = (key, ok, error, reason) => checks.push({ key, ok: !!ok, error, reason });
  add('quantity', Number.isFinite(Number(slots.qty)) && Number(slots.qty) > 0 && !q.unknown_unit,
    'INVALID_QUANTITY', '采购数量须大于零，且数量单位必须能够明确换算');
  if (p.service) add('service_quantity', Number(slots.qty) === 1 && (!slots.qty_unit || slots.qty_unit === '份'),
    'INVALID_QUANTITY', '每份比价报告须单独下单，数量为一份');
  add('specification', (!slots.category || p.category === slots.category) &&
    (!(p.category === '打包盒' && slots.volume_ml != null) || Number(p.spec.volume_ml) === Number(slots.volume_ml)),
    'SPEC_MISMATCH', '商品品类或容量与采购需求不符');
  add('stock', q.stock_ok, 'OUT_OF_STOCK', `库存 ${p.stock}${p.base_unit}，本次实购需 ${q.billable_qty}${p.base_unit}`);
  const validBudget = slots.budget == null || (Number.isFinite(Number(slots.budget)) && Number(slots.budget) >= 0);
  add('budget', validBudget && (slots.budget == null || q.total <= Number(slots.budget)), 'OVER_BUDGET',
    validBudget ? `含运费总额 ¥${q.total.toFixed(2)} 超过预算上限 ¥${Number(slots.budget).toFixed(2)}（超出 ¥${Math.max(0,q.total-Number(slots.budget)).toFixed(2)}）` : '预算须为大于等于零的有效金额');
  const deadline = slots.deadline == null ? null : new Date(slots.deadline).getTime();
  add('deadline', deadline == null || (Number.isFinite(deadline) && new Date(q.eta).getTime() <= deadline),
    'DEADLINE_MISSED', `预计 ${q.eta_text}到货，无法满足指定截止时间`);
  const failures = checks.filter(c => !c.ok);
  return { eligible: failures.length === 0, checks, failures };
}

function failure(result) {
  return { ok: false, error: result.failures[0].error,
    message: result.failures.map(c => c.reason).join('；') + '。请先修改采购条件或重新选择商品。', constraints: result };
}

module.exports = { evaluate, failure };
