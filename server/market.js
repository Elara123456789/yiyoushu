'use strict';
/**
 * 商家与供应链节点（供「供应链图谱 → 商家浏览」使用）
 *
 * 三类节点，数据来源不同，页面必须区分：
 *  - local    本地可下单供应商：来自演示商品库，有单价、起订量、库存、交期
 *  - upstream 上游供给方：来自品类—品相资料里的供应商名单，只有品类/品相/服务品牌，没有报价
 *  - brand    下游品牌：来自品牌供应链模式对比，只有模式与关键数据
 * 不在这里补造任何价格、库存或认证信息。
 */

const catalog = require('./catalog');
const supply = require('./supply-chain');

const COLLECTED_AT = '2026-12-06';
const KIND_LABEL = { local: '可下单供应商', upstream: '上游供给方', brand: '下游品牌' };

// 资料里出现过的法人/品牌供给方，按原文名称列出；匹配靠子串，不补写简称
const UPSTREAM_ORGS = [
  '福建桔品茶叶', '帮利茶叶', '味全', '三元', '伊利', '蒙牛', '新乳业', '光明',
  '认养一头牛', '佳禾食品', '冰博朗', '田野股份', '鲜活饮品', '唯可鲜', '德馨食品',
  '中粮糖业', '南王科技', '恒鑫生活', '富岭股份', '东贝集团',
];

// 演示商品库的品类归入资料里的七大类，「门店耗材」单列
const CATALOG_CATEGORY_MAP = { 打包盒: 'pack', 一次性手套: 'consumables', 餐巾纸: 'consumables' };
const EXTRA_CATEGORIES = [{ id: 'consumables', name: '门店耗材' }];

function uniq(list) {
  return [...new Set(list.filter(Boolean))];
}

function supplierSlug(id) {
  return String(id).replace(/^sup_/, '');
}

/** 稳定短 id：名称不变则 id 不变，且只含 ASCII，可直接进 URL */
function nameHash(name) {
  let h = 5381;
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/* ------------------------------ 本地供应商 ------------------------------ */

function localMerchants() {
  return Object.values(catalog.SUPPLIERS).map((sup, i) => {
    const skus = catalog.PRODUCTS.filter((p) => p.supplier_id === sup.id);
    // 健壮性：极少数供应商可能尚未绑定商品，跳过而不让整页 500。
    if (!skus.length) return null;
    const prices = skus.map((p) => p.price_per_unit);
    const leads = skus.map((p) => p.lead_time_hours);
    const lowMoq = skus.reduce((a, b) => (a.moq <= b.moq ? a : b), skus[0]);
    const categories = uniq(skus.map((p) => p.category));
    const categoryIds = uniq(skus.map((p) => CATALOG_CATEGORY_MAP[p.category])).filter(Boolean);
    return {
      id: 'l_' + supplierSlug(sup.id),
      kind: 'local',
      name: sup.name,
      subtitle: `${sup.city} · ${categories.join('、')}`,
      tags: sup.tags || [],
      categoryIds,
      categoryNames: categories,
      metrics: [
        { label: '在售品项', value: `${skus.length} 款` },
        { label: '起订量', value: `${lowMoq.moq} ${lowMoq.base_unit}起` },
        { label: '最短交期', value: `${Math.min(...leads)} h` },
      ],
      searchText: [sup.name, sup.city, ...categories, ...(sup.tags || []), ...skus.map((p) => p.name)].join(' '),
      _skus: skus,
      _supplier: sup,
      _order: i,
    };
  });
}

/* ------------------------------ 上游供给方 ------------------------------ */

function upstreamMerchants() {
  return UPSTREAM_ORGS.map((name) => {
    const rows = [];
    for (const c of supply.CATEGORIES) {
      for (const f of c.forms) {
        const hit = f.suppliers.find((s) => s.includes(name));
        if (!hit) continue;
        rows.push({ categoryId: c.id, category: c.name, form: f.form, brands: f.brands || [], role: f.role || '', pending: !!f.pending, quote: hit });
      }
    }
    if (!rows.length) return null;
    const categoryNames = uniq(rows.map((r) => r.category));
    const categoryIds = uniq(rows.map((r) => r.categoryId));
    return {
      id: 'u_' + nameHash(name),
      kind: 'upstream',
      name,
      subtitle: `上游供给方 · ${categoryNames.join(' / ')}`,
      tags: ['行业资料'],
      categoryIds,
      categoryNames,
      metrics: [
        { label: '覆盖品类', value: `${categoryNames.length} 类` },
        { label: '供应品相', value: `${rows.length} 项` },
      ],
      searchText: [name, ...categoryNames, ...rows.map((r) => r.form), ...rows.flatMap((r) => r.brands)].join(' '),
      _rows: rows,
    };
  }).filter(Boolean);
}

/* ------------------------------ 下游品牌 ------------------------------ */

function brandMerchants() {
  return supply.BRAND_MODES.map((b, i) => {
    const skus = supply.SKUS.filter((s) => s.brand === b.brand);
    return {
      id: 'b_' + (i + 1),
      kind: 'brand',
      name: b.brand,
      subtitle: `下游品牌 · ${b.mode}`,
      tags: ['下游品牌'],
      categoryIds: [],
      categoryNames: [],
      metrics: [
        { label: '供应链模式', value: b.mode },
        { label: '代表性 SKU', value: `${skus.length} 款` },
      ],
      searchText: [b.brand, b.mode, b.strategy, b.depth, ...skus.map((s) => s.sku)].join(' '),
      _brand: b,
      _skus: skus,
      _order: i,
    };
  });
}

function allMerchants() {
  return [...localMerchants(), ...upstreamMerchants(), ...brandMerchants()].filter(Boolean);
}

/* ------------------------------ 列表 ------------------------------ */

function summary(m) {
  return {
    id: m.id,
    kind: m.kind,
    kindLabel: KIND_LABEL[m.kind],
    name: m.name,
    subtitle: m.subtitle,
    tags: m.tags,
    categoryIds: m.categoryIds,
    categoryNames: m.categoryNames,
    metrics: m.metrics,
    search: String(m.searchText || '').toLowerCase(),
  };
}

function list() {
  const merchants = allMerchants();
  const kinds = [
    { id: 'all', label: '全部节点', count: merchants.length },
    ...['local', 'upstream', 'brand'].map((k) => ({
      id: k,
      label: KIND_LABEL[k],
      count: merchants.filter((m) => m.kind === k).length,
    })),
  ];
  const categories = [
    ...supply.CATEGORIES.map((c) => ({ id: c.id, name: c.name, count: merchants.filter((m) => m.categoryIds.includes(c.id)).length })),
    ...EXTRA_CATEGORIES.map((c) => ({ id: c.id, name: c.name, count: merchants.filter((m) => m.categoryIds.includes(c.id)).length })),
  ].filter((c) => c.count > 0);
  return { collectedAt: COLLECTED_AT, total: merchants.length, kinds, categories, merchants: merchants.map(summary) };
}

/* ------------------------------ 详情 ------------------------------ */

function aboutRows(m) {
  if (m.kind === 'local') {
    const s = m._supplier;
    return [
      { label: '所在城市', value: s.city },
      { label: '供应商评分', value: `${s.rating} 分` },
      { label: '累计成交', value: `${s.deals} 单` },
      { label: '主营品类', value: m.categoryNames.join('、') },
      { label: '报价来源', value: '演示商品库 · 供应商直供报价' },
    ];
  }
  if (m.kind === 'upstream') {
    const brands = uniq(m._rows.flatMap((r) => r.brands));
    return [
      { label: '节点位置', value: '上游供给方' },
      { label: '覆盖品类', value: m.categoryNames.join('、') },
      { label: '供应品相', value: `${m._rows.length} 项` },
      { label: '关联品牌', value: brands.length ? brands.join('；') : '原文未列出' },
      { label: '资料来源', value: `公开报道与行业研究整理 · ${COLLECTED_AT} 收录` },
    ];
  }
  const b = m._brand;
  return [
    { label: '供应链模式', value: b.mode },
    { label: '品类控制深度', value: b.depth },
    { label: '品相策略', value: b.strategy },
    { label: '关键数据', value: b.data },
  ];
}

function freightText(f) {
  if (!f) return '未提供';
  if (f.type === 'free') return '包邮';
  if (f.type === 'flat') return f.free_over ? `运费 ¥${f.amount}，满 ¥${f.free_over} 包邮` : `运费 ¥${f.amount}`;
  return '未提供';
}

function capabilityBlock(m) {
  if (m.kind === 'local') {
    return {
      title: '供应能力清单',
      note: '下表中的单价、起订量、库存与交期均来自演示商品库，可直接用于本店的下单比价。',
      columns: [
        { key: 'name', label: '品项' },
        { key: 'spec', label: '规格' },
        { key: 'moq', label: '最小起订量' },
        { key: 'price', label: '单价', num: true },
        { key: 'stock', label: '库存', num: true },
        { key: 'lead', label: '交期', num: true },
      ],
      rows: m._skus.map((p) => ({
        id: p.id,
        name: p.name,
        spec: catalog.specText(p),
        moq: `${p.moq} ${p.base_unit}`,
        price: `¥${Number(p.price_per_unit).toFixed(3).replace(/0$/, '')} / ${p.base_unit}`,
        stock: `${p.stock} ${p.base_unit}`,
        lead: `${p.lead_time_hours} h`,
        extra: freightText(p.freight),
        inquiryItem: `${p.name}（起订 ${p.moq} ${p.base_unit}）`,
      })),
    };
  }
  if (m.kind === 'upstream') {
    return {
      title: '供应能力清单',
      note: '这些是原文提供的品相与品牌对应关系，属于行业资料，没有规格、起订量、价格与库存数据；需要报价请直接询价。',
      columns: [
        { key: 'category', label: '品类' },
        { key: 'form', label: '品相' },
        { key: 'brands', label: '主要服务品牌' },
        { key: 'role', label: '品类角色' },
      ],
      rows: m._rows.map((r) => ({
        id: r.categoryId + '_' + r.form,
        category: r.category,
        form: r.form,
        brands: r.brands.join('、'),
        role: r.role || '—',
        pending: r.pending,
        inquiryItem: `${r.category} / ${r.form}`,
      })),
    };
  }
  return {
    title: '代表性 SKU 与成本结构',
    note: '这是下游品牌节点的公开资料，用于理解它采购什么品相；品牌不直接对门店供货。',
    columns: [
      { key: 'sku', label: '代表性 SKU' },
      { key: 'category', label: '品类' },
      { key: 'forms', label: '核心品相组合' },
      { key: 'cost', label: '成本结构估算' },
    ],
    rows: m._skus.map((s) => ({
      id: s.sku,
      sku: s.sku,
      category: s.category,
      forms: s.forms,
      cost: s.cost,
      pending: !!s.pending,
      inquiryItem: `${s.sku} 所用${s.category}`,
    })),
  };
}

const NOTICES = {
  local: '价格、起订量、库存与交期为演示商品库数据；实际下单以服务端二次报价为准。',
  upstream: '该供给方未接入本店报价链路：没有公开的规格、起订量、价格与库存。可发起询价，或在「采购工作台」按品类查询可下单商品。',
  brand: '下游品牌节点只用于理解品相与成本结构，不直接对门店供货。',
};

function detail(id) {
  const m = allMerchants().find((x) => x.id === id);
  if (!m) return null;
  const block = capabilityBlock(m);
  return {
    ...summary(m),
    about: aboutRows(m),
    capability: {
      ...block,
      columns: block.columns,
      rows: block.rows.map((r) => ({ ...r, pending: !!r.pending })),
    },
    notice: NOTICES[m.kind],
    collectedAt: COLLECTED_AT,
    inquiry: {
      merchantId: m.id,
      merchantName: m.name,
      firstItem: (block.rows[0] || {}).inquiryItem || '',
      quickQuestions: ['起订量和含运费报价？', '有现货吗，多久发货？', '可以做我们的规格吗？', '能开增值税发票吗？'],
    },
  };
}

module.exports = { list, detail, KIND_LABEL, COLLECTED_AT, allMerchants };
