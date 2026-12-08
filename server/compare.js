'use strict';
/**
 * 智能比价（v1.3 · 零依赖）
 *
 * 同款比价：同品类 + 同规格（specKey 一致），比较不同供应商的含运费单价、起订量、交期、评分。
 * 同类比价：同品类下所有商品，按统一采购量折算后综合比较。
 *
 * 综合性价比分（0-100，越高越好）：
 *   价格 50%  + 供应商评分 20%  + 起订量灵活度 15%  + 交期速度 15%
 * 价格按「含运费折算单价 = (货款 + 运费) / 实购数量」比较，避免只看标价忽略运费与整箱规则。
 *
 * 输出：目标商品、候选行（含分项与总分）、推荐方案、备选方案、推荐理由、口径说明。
 * 红线：只读，不写库、不发起支付；所有数字来自 catalog.quote 的程序计算，不编造。
 */
const catalog = require('./catalog');

const WEIGHTS = { price: 0.5, rating: 0.2, moq: 0.15, lead: 0.15 };

function round(n, digits = 4) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** 同款判定键：品类 + 容量 + 材质 + 每包数量 + 是否带盖 + 规格补充。 */
function specKey(p) {
  const s = p.spec || {};
  return [p.category, s.volume_ml || '', s.material || '', s.count_per_pack || '', s.lid ? 'lid' : '', s.extra || ''].join('|');
}

function brief(p) {
  const sup = catalog.getSupplier(p.supplier_id);
  return {
    sku_id: p.id,
    name: p.name,
    category: p.category,
    spec: catalog.specText(p),
    spec_key: specKey(p),
    supplier: { id: sup.id, name: sup.name, city: sup.city, rating: sup.rating },
    base_unit: p.base_unit,
    moq: p.moq,
    price_per_unit: p.price_per_unit,
    lead_time_hours: p.lead_time_hours,
    stock: p.stock,
    source: p.source,
  };
}

/** 按统一采购量折算一行（含运费单价与分项得分）。 */
function buildRow(p, qty) {
  const q = catalog.quote(p, qty, p.base_unit);
  const sup = catalog.getSupplier(p.supplier_id);
  const unitTotal = q.billable_qty > 0 ? q.total / q.billable_qty : 0;
  return {
    ...brief(p),
    want_qty: q.want_qty_input,
    billable_qty: q.billable_qty,
    packs_text: q.packs_text,
    goods_amount: q.goods_amount,
    freight: q.freight,
    total: q.total,
    unit_total: round(unitTotal, 4),
    eta_text: q.eta_text,
    warnings: q.warnings,
    score_detail: { price: 0, rating: 0, moq: 0, lead: 0 },
    score: 0,
    // 表格展示用
    unit_text: `¥${round(unitTotal, 3)}/${p.base_unit}`,
    freight_text: q.freight === 0 ? '包邮' : `¥${q.freight}`,
    total_text: `¥${round(q.total, 2)}`,
  };
}

/** 计算性价比：以候选集合中的最优值为基准归一化。 */
function scoreRows(rows) {
  if (!rows.length) return rows;
  const minUnit = Math.min(...rows.map((r) => r.unit_total || Infinity));
  const minMoq = Math.min(...rows.map((r) => r.moq || Infinity));
  const minLead = Math.min(...rows.map((r) => r.lead_time_hours || Infinity));
  for (const r of rows) {
    const price = minUnit > 0 ? (minUnit / (r.unit_total || minUnit)) * 100 : 100;
    const rating = (r.supplier.rating / 5) * 100;
    const moq = minMoq > 0 ? (minMoq / (r.moq || minMoq)) * 100 : 100;
    const lead = minLead > 0 ? (minLead / (r.lead_time_hours || minLead)) * 100 : 100;
    r.score_detail = {
      price: round(price, 1),
      rating: round(rating, 1),
      moq: round(moq, 1),
      lead: round(lead, 1),
    };
    r.score = round(
      price * WEIGHTS.price + rating * WEIGHTS.rating + moq * WEIGHTS.moq + lead * WEIGHTS.lead,
      1
    );
  }
  return rows.sort((a, b) => b.score - a.score || a.unit_total - b.unit_total);
}

/** 推荐理由：命中哪些最优项。 */
function reasonOf(row, rows) {
  const reasons = [];
  if (row.unit_total === Math.min(...rows.map((r) => r.unit_total))) reasons.push('含运费单价最低');
  if (row.supplier.rating === Math.max(...rows.map((r) => r.supplier.rating))) reasons.push('供应商评分最高');
  if (row.moq === Math.min(...rows.map((r) => r.moq))) reasons.push('起订量最灵活');
  if (row.lead_time_hours === Math.min(...rows.map((r) => r.lead_time_hours))) reasons.push('交期最短');
  if (!reasons.length) reasons.push('价格、评分、起订量与交期的综合性价比最优');
  return reasons;
}

/**
 * 同款 / 同类比价。
 * @param {string} skuId 目标商品
 * @param {{qty?:number, strict?:boolean}} opts qty 统一采购量（默认目标商品起订量）；strict 仅同规格
 */
function compareSku(skuId, opts = {}) {
  const target = catalog.getProduct(skuId);
  if (!target) return null;
  const qty = Math.max(1, Number(opts.qty) || target.moq);
  const sameSpec = catalog.PRODUCTS.filter(
    (p) => p.id !== target.id && p.category === target.category && specKey(p) === specKey(target)
  );
  const sameCategory = catalog.PRODUCTS.filter(
    (p) => p.id !== target.id && p.category === target.category
  );
  const peers = opts.strict ? sameSpec : sameSpec.length ? sameSpec : sameCategory;
  const rows = scoreRows([target, ...peers].map((p) => buildRow(p, qty)));
  const recommendation = rows[0];
  return {
    target: brief(target),
    qty,
    scope: sameSpec.length ? 'same_spec' : 'same_category',
    scope_label: sameSpec.length ? '同规格同款' : '同品类同类',
    same_spec_count: sameSpec.length,
    compared: rows.length,
    rows,
    recommendation,
    recommendation_reason: reasonOf(recommendation, rows),
    alternatives: rows.slice(1, 3),
    weights: WEIGHTS,
    note:
      '价格按「(货款 + 运费) / 实购数量」折算为含运费单价，已计入整箱/起订量规则；' +
      '评分取自供应商档案；所有数字由服务端程序计算，非人工填写。',
    data_origin: 'demo',
    simulated: true,
  };
}

/**
 * 同类（按品类）比价。
 * @param {string} category 品类
 * @param {{qty?:number}} opts
 */
function compareCategory(category, opts = {}) {
  const pool = catalog.PRODUCTS.filter((p) => p.category === category);
  if (!pool.length) return null;
  const base = pool.reduce((a, b) => (a.moq <= b.moq ? a : b), pool[0]);
  const qty = Math.max(1, Number(opts.qty) || base.moq);
  const rows = scoreRows(pool.map((p) => buildRow(p, qty)));
  const recommendation = rows[0];
  return {
    target: null,
    category,
    qty,
    scope: 'same_category',
    scope_label: '同品类同类',
    compared: rows.length,
    rows,
    recommendation,
    recommendation_reason: reasonOf(recommendation, rows),
    alternatives: rows.slice(1, 3),
    weights: WEIGHTS,
    note: '同一品类内按统一采购量折算，比较含运费单价、起订量、交期与供应商评分。',
    data_origin: 'demo',
    simulated: true,
  };
}

/** 关键词比价：先找最匹配的商品，再做同款/同类比价。 */
function compareQuery(q, opts = {}) {
  const kw = String(q || '').trim();
  if (!kw) return null;
  const hit = catalog.PRODUCTS.find(
    (p) => p.name.includes(kw) || catalog.specText(p).includes(kw) || p.category.includes(kw)
  );
  if (hit) return compareSku(hit.id, opts);
  const cat = Object.keys(catalog.CATEGORY_KEYWORDS || {}).find(
    (c) => c.includes(kw) || kw.includes(c)
  );
  if (cat) return compareCategory(cat, opts);
  return null;
}

module.exports = { compareSku, compareCategory, compareQuery, specKey, WEIGHTS };
