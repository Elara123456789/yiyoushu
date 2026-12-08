'use strict';
/**
 * 商品目录（v1.3 · 淘宝式浏览）
 *
 * 列表：关键词搜索 + 品类/地区/价格/起订量/评分筛选 + 多种排序。
 * 详情：商品规格、阶梯价参考、起订量、交期、库存、供应商档案（资质/联系方式）、同款比价。
 *
 * 只读：不写库、不发起交易；价格与库存均来自 catalog，不编造。
 */
const catalog = require('./catalog');
const profiles = require('./supplier-profile');
const compare = require('./compare');

function round(n, d = 3) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function supplierOf(p) {
  const sup = catalog.getSupplier(p.supplier_id);
  const profile = profiles.get(p.supplier_id) || {};
  return {
    id: sup.id,
    name: sup.name,
    city: sup.city,
    region: profile.region || sup.city,
    rating: sup.rating,
    deals: sup.deals,
    tags: sup.tags || [],
    category: profile.category || '',
    qualifications: profile.qualifications || [],
    certifications: profile.certifications || [],
    contact: profile.contact || null,
    established: profile.established || null,
    description: profile.description || '',
    business_hours: profile.business_hours || '',
  };
}

/** 列表项：一行可展示、可比较的最小集合。 */
function brief(p) {
  const sup = supplierOf(p);
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    spec: catalog.specText(p),
    spec_text: catalog.specText(p),
    base_unit: p.base_unit,
    price_per_unit: p.price_per_unit,
    price_text: `¥${round(p.price_per_unit)}/${p.base_unit}`,
    moq: p.moq,
    moq_text: `${p.moq} ${p.base_unit}起`,
    lead_time_hours: p.lead_time_hours,
    lead_text: `${p.lead_time_hours}h`,
    stock: p.stock,
    stock_text: `${p.stock} ${p.base_unit}`,
    freight: p.freight,
    freight_text: p.freight.type === 'free' ? '包邮' : `满 ¥${p.freight.free_over} 免运费 / 否则 ¥${p.freight.amount}`,
    supplier: sup,
    rating: sup.rating,
    source: p.source,
  };
}

const SORTS = {
  price_asc: (a, b) => a.price_per_unit - b.price_per_unit,
  price_desc: (a, b) => b.price_per_unit - a.price_per_unit,
  rating_desc: (a, b) => b.supplier.rating - a.supplier.rating,
  moq_asc: (a, b) => a.moq - b.moq,
  lead_asc: (a, b) => a.lead_time_hours - b.lead_time_hours,
};

/**
 * 商品列表。
 * @param {Object} opts { q, category, region, min_price, max_price, max_moq, min_rating, sort, limit }
 */
function list(opts = {}) {
  const { q, category, region, min_price, max_price, max_moq, min_rating, sort, limit } = opts;
  const kw = String(q || '').trim();
  // 注意：Number(null) === 0，会把「未传」误当成 0 过滤整表；只在有值时转换。
  const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const minPrice = num(min_price);
  const maxPrice = num(max_price);
  const maxMoq = num(max_moq);
  const minRating = num(min_rating);

  let pool = catalog.PRODUCTS.map(brief);

  if (kw) {
    const k = kw.toLowerCase();
    pool = pool.filter(
      (p) =>
        p.name.toLowerCase().includes(k) ||
        p.spec.toLowerCase().includes(k) ||
        p.category.toLowerCase().includes(k) ||
        p.supplier.name.toLowerCase().includes(k) ||
        (p.supplier.tags || []).some((t) => String(t).toLowerCase().includes(k))
    );
  }
  if (category) pool = pool.filter((p) => p.category === category);
  if (region) pool = pool.filter((p) => String(p.supplier.region || p.supplier.city).includes(region));
  if (Number.isFinite(minPrice)) pool = pool.filter((p) => p.price_per_unit >= minPrice);
  if (Number.isFinite(maxPrice)) pool = pool.filter((p) => p.price_per_unit <= maxPrice);
  if (Number.isFinite(maxMoq)) pool = pool.filter((p) => p.moq <= maxMoq);
  if (Number.isFinite(minRating)) pool = pool.filter((p) => p.supplier.rating >= minRating);

  if (SORTS[sort]) pool = pool.slice().sort(SORTS[sort]);

  const total = pool.length;
  const lim = num(limit);
  const limited = Number.isFinite(lim) && lim > 0 ? pool.slice(0, lim) : pool;

  // 可按维度聚合的筛选项（供前端渲染）
  const facets = {
    categories: countBy(pool, (p) => p.category),
    regions: countBy(pool, (p) => p.supplier.region || p.supplier.city),
    price_bands: [
      { id: 'lt1', label: '¥1 以下', count: pool.filter((p) => p.price_per_unit < 1).length },
      { id: '1to10', label: '¥1-10', count: pool.filter((p) => p.price_per_unit >= 1 && p.price_per_unit <= 10).length },
      { id: '10to100', label: '¥10-100', count: pool.filter((p) => p.price_per_unit > 10 && p.price_per_unit <= 100).length },
      { id: 'gt100', label: '¥100 以上', count: pool.filter((p) => p.price_per_unit > 100).length },
    ],
    ratings: [
      { id: '45', label: '4.5 分以上', count: pool.filter((p) => p.supplier.rating >= 4.5).length },
      { id: '48', label: '4.8 分以上', count: pool.filter((p) => p.supplier.rating >= 4.8).length },
    ],
  };

  return {
    total,
    returned: limited.length,
    items: limited,
    facets,
    sorts: Object.keys(SORTS),
    filters: { q: kw || null, category: category || null, region: region || null, sort: sort || null },
    note: '商品与价格来自演示商品库；可下单前请以商品详情页的起订量、运费与交期为准。',
    data_origin: 'demo',
    simulated: true,
  };
}

function countBy(rows, fn) {
  const out = {};
  for (const r of rows) {
    const k = fn(r) || '其他';
    out[k] = (out[k] || 0) + 1;
  }
  return Object.entries(out).map(([name, count]) => ({ name, count }));
}

/** 阶梯价参考：按起订量的 1x / 5x / 10x 折算（仅展示，下单仍以 quote 为准）。 */
function priceLadder(p) {
  const points = [1, 5, 10];
  return points.map((mult) => {
    const qty = p.moq * mult;
    const q = catalog.quote(p, qty, p.base_unit);
    const unit = q.billable_qty > 0 ? q.total / q.billable_qty : 0;
    return {
      qty,
      unit_price: p.price_per_unit,
      unit_total: round(unit, 4),
      unit_total_text: `¥${round(unit, 3)}/${p.base_unit}`,
      total: q.total,
      total_text: `¥${round(q.total, 2)}`,
      freight: q.freight,
    };
  });
}

/**
 * 商品详情。
 * @param {string} id 商品 id
 */
function detail(id) {
  const p = catalog.getProduct(id);
  if (!p) return null;
  const sup = supplierOf(p);
  const q = catalog.quote(p, p.moq, p.base_unit);
  const cmp = compare.compareSku(id, { qty: p.moq });
  const related = catalog.PRODUCTS.filter((x) => x.category === p.category && x.id !== p.id).map(brief);
  return {
    product: {
      ...brief(p),
      quote: {
        billable_qty: q.billable_qty,
        goods_amount: q.goods_amount,
        freight: q.freight,
        total: q.total,
        total_text: `¥${round(q.total, 2)}`,
        eta_text: q.eta_text,
        warnings: q.warnings,
      },
      ladder: priceLadder(p),
    },
    supplier: sup,
    compare: cmp,
    related: related.slice(0, 6),
    note: '同款比价默认按该商品起订量折算含运费单价；点「比价」可切换同类比较。',
    data_origin: 'demo',
    simulated: true,
  };
}

/** 店铺页：供应商档案 + 其全部商品 + 评分分布 + 资质。 */
function store(id) {
  const sup = catalog.getSupplier(id);
  if (!sup) return null;
  const profile = profiles.get(id) || {};
  const items = catalog.PRODUCTS.filter((p) => p.supplier_id === id).map(brief);
  const categories = countBy(items, (p) => p.category);
  const minPrice = items.length ? Math.min(...items.map((p) => p.price_per_unit)) : null;
  const maxLead = items.length ? Math.max(...items.map((p) => p.lead_time_hours)) : null;
  return {
    supplier: supplierOf({ supplier_id: id }),
    stats: {
      products: items.length,
      categories,
      min_price: minPrice,
      min_price_text: minPrice != null ? `¥${round(minPrice)}` : '—',
      max_lead_hours: maxLead,
      rating: sup.rating,
      deals: sup.deals,
      established: profile.established || null,
    },
    items,
    note: '店铺商品均可直接下单；资质与联系方式来自供应商档案。',
    data_origin: 'demo',
    simulated: true,
  };
}

module.exports = { list, detail, store, brief, supplierOf, priceLadder, SORTS };
