'use strict';
/**
 * 补货测算（T03 · 零依赖，纯函数）
 *
 * 所有数量由真实台账字段计算，绝不凭空生成日均消耗：
 *   future_usage = daily_usage × horizon(默认 7 天)
 *   need         = future_usage + safety_stock - on_hand - in_transit_on_time
 *   再按 moq 与 units_per_pack 向上取整，得到非负整数 suggest_qty。
 *
 * daily_usage == null 时直接返回 NEED_USAGE_ESTIMATE（由 HTTP 层转 422）：
 * suggest_qty:null、带 estimate_form、不产出任何补货数量。
 * 本模块不读写数据库（items 由调用方从 inventory.list(ctx) 传入），无副作用。
 */
const env = require('./env');
const catalog = require('./catalog');

const DEFAULT_HORIZON = 7;

function estimateForm(row) {
  return {
    field: 'daily_usage',
    label: '请填写或确认日均消耗',
    unit: `${row.unit || '个'}/天`,
    inventory_id: row.id,
    sku_id: row.sku_id,
    horizon_days: null,
    action: 'POST /api/inventory/:id/estimate',
    payload_hint: { daily_usage: null, confirmed: true },
    note: '缺少可靠的日均消耗数据，不能凭空生成补货数量；请填写估算值并确认后再测算。',
  };
}

/**
 * 计算补货建议。
 * @param {Array<Object>} items inventory 台账记录数组（来自 inventory.list(ctx)）
 * @param {Object} ctx 请求上下文（仅用于 source 标注，不参与数值）
 * @param {number} [horizonDays] 预测周期，默认取 HORIZON_DAYS(7)
 * @returns {Object} 成功 {ok:true,items:[...]}；缺估算 {ok:false,error:'NEED_USAGE_ESTIMATE',...}
 */
function calc(items, ctx, horizonDays) {
  const horizon = Number.isFinite(Number(horizonDays)) && Number(horizonDays) > 0
    ? Math.round(Number(horizonDays)) : (env.horizonDays() || DEFAULT_HORIZON);
  const rows = Array.isArray(items) ? items : [];
  const now = Date.now();
  const horizonEnd = now + horizon * 86400000;

  // 先做完整性校验：任一物料缺日均消耗 → 整体不产出补货数量（避免给出半套方案）。
  const missing = rows.filter((r) => r.daily_usage == null || !Number.isFinite(Number(r.daily_usage)));
  if (missing.length) {
    return {
      ok: false,
      error: 'NEED_USAGE_ESTIMATE',
      message: `${missing.length} 项物料缺少日均消耗，需用户填写/确认估算后才能测算补货数量。`,
      horizon_days: horizon,
      suggest_qty: null,
      items: rows.map((r) => {
        const isMissing = r.daily_usage == null || !Number.isFinite(Number(r.daily_usage));
        return {
          inventory_id: r.id,
          sku_id: r.sku_id,
          name: r.name || null,
          daily_usage: isMissing ? null : Number(r.daily_usage),
          daily_usage_source: r.daily_usage_source || null,
          suggest_qty: null,
          breakdown: null,
          estimate_form: isMissing ? { ...estimateForm(r), horizon_days: horizon } : null,
          source_ref: `inventory:${r.id}`,
          simulated: true,
        };
      }),
      estimate_form: { ...estimateForm(missing[0]), horizon_days: horizon },
      source: 'replenish.calc',
    };
  }

  const computed = rows.map((r) => {
    const daily = Number(r.daily_usage);
    const onHand = Number(r.on_hand) || 0;
    const safety = Number(r.safety_stock) || 0;
    const inTransitQty = Number(r.in_transit_qty) || 0;
    const eta = r.in_transit_eta ? Number(r.in_transit_eta) : null;
    // 只有预计在预测周期内到货的在途量才计入可用量；逾期在途不抵扣。
    const inTransitOnTime = inTransitQty > 0 && eta != null && eta <= horizonEnd ? inTransitQty : 0;
    const futureUsage = Math.round(daily * horizon * 100) / 100;
    const rawNeed = Math.max(0, futureUsage + safety - onHand - inTransitOnTime);
    // 起订量优先取台账覆盖值，否则回落到 catalog 中该 SKU 的真实 moq。
    const product = catalog.getProduct(r.sku_id);
    const minOrder = Number(r.moq != null ? r.moq : (product && product.moq)) || 0;
    const afterMoq = rawNeed > 0 && minOrder > 0 && rawNeed < minOrder ? minOrder : rawNeed;
    const unitsPerPack = Number(r.units_per_pack) || 0;
    const afterPack = unitsPerPack > 0 && afterMoq > 0
      ? Math.ceil(afterMoq / unitsPerPack) * unitsPerPack : afterMoq;
    const suggest = Math.max(0, Math.round(afterPack));
    const leadHours = Number(r.lead_time_hours) || 0;
    const leadDays = Math.ceil(leadHours / 24);

    return {
      inventory_id: r.id,
      sku_id: r.sku_id,
      name: r.name || null,
      unit: r.unit || null,
      daily_usage: daily,
      daily_usage_source: r.daily_usage_source || null,
      user_confirmed_estimate: r.daily_usage_source === 'user_estimate',
      suggest_qty: suggest,
      breakdown: {
        future_usage: futureUsage,
        safety_stock: safety,
        available: onHand,
        in_transit: inTransitOnTime,
        lead_time: { hours: leadHours, days: leadDays, in_horizon: leadDays <= horizon },
        moq: { required: minOrder, applied: afterMoq !== rawNeed },
        pack_rounding: { units_per_pack: unitsPerPack, before: afterMoq, after: afterPack },
        daily_usage_source: r.daily_usage_source || null,
      },
      source_ref: `inventory:${r.id}`,
      simulated: true,
      data_origin: 'demo',
    };
  });

  return {
    ok: true,
    horizon_days: horizon,
    items: computed,
    total_suggest_qty: computed.reduce((sum, x) => sum + x.suggest_qty, 0),
    source: 'replenish.calc',
    data_origin: (ctx && ctx.data_origin) || 'demo',
  };
}

module.exports = { calc, estimateForm, DEFAULT_HORIZON };
