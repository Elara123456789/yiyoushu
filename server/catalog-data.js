'use strict';
/**
 * 商品/供应商主数据映射（T03 · 零依赖）
 *
 * 职责：把 catalog.PRODUCTS(9 SKU) 与 catalog.SUPPLIERS(3 家) 幂等映射进
 * data/db.json 的 products / suppliers 集合，供经营域接口读取。
 *
 * 硬约束：
 *  - **catalog.js 不改**：quote() / search() / constraints.evaluate() 仍是唯一算价与约束入口，
 *    本模块只做「资料映射」，绝不重新计算价格、库存、运费或交期。
 *  - 只写 m_demo 演示分区，且只在记录缺失时补写，绝不覆盖用户已修改的数据或真实商户数据。
 *  - 每条记录带全量来源字段：merchant_id / demo / data_origin / simulated / source_ref / created_at。
 */
const catalog = require('./catalog');

const DEMO = 'm_demo';
const SOURCE = 'catalog.PRODUCTS';

function stamp(rec, sourceRef) {
  rec.merchant_id = DEMO;
  rec.demo = true;
  rec.data_origin = 'demo';
  rec.simulated = true;
  rec.source_ref = sourceRef;
  if (!rec.created_at) rec.created_at = Date.now();
  return rec;
}

/**
 * 幂等补齐 9 个 SKU 与 3 家供应商。
 * @param {Object} db store.get() 返回的库对象
 * @param {Object} [ctx] 请求/启动上下文（保留参数以匹配架构签名，不参与写入）
 * @returns {{products:number, suppliers:number, skipped:number}} 新增计数
 */
function ensureProducts(db, ctx) {
  if (!db || typeof db !== 'object') return { products: 0, suppliers: 0, skipped: 0 };
  if (!db.products || typeof db.products !== 'object') db.products = {};
  if (!db.suppliers || typeof db.suppliers !== 'object') db.suppliers = {};
  let products = 0;
  let suppliers = 0;
  let skipped = 0;

  for (const p of catalog.PRODUCTS) {
    if (db.products[p.id]) { skipped += 1; continue; }
    db.products[p.id] = stamp({
      id: p.id,
      category: p.category,
      name: p.name,
      spec: { ...(p.spec || {}) },
      spec_text: catalog.specText(p),
      supplier_id: p.supplier_id,
      supplier_name: catalog.getSupplier(p.supplier_id).name,
      base_unit: p.base_unit,
      price_per_unit: p.price_per_unit,
      moq: p.moq,
      units_per_pack: p.units_per_pack,
      sell_by_pack: !!p.sell_by_pack,
      freight: { ...(p.freight || {}) },
      lead_time_hours: p.lead_time_hours,
      stock: p.stock,
      source_note: p.source,
    }, `${SOURCE}:${p.id}`);
    products += 1;
  }

  for (const s of Object.values(catalog.SUPPLIERS)) {
    if (db.suppliers[s.id]) { skipped += 1; continue; }
    db.suppliers[s.id] = stamp({
      id: s.id,
      name: s.name,
      city: s.city,
      rating: s.rating,
      deals: s.deals,
      tags: [...(s.tags || [])],
      contact: 'catalog.SUPPLIERS（演示档案）',
      main_products: [],
      frequent_products: [],
      moq: null,
      freight: null,
      lead_time_hours: null,
      status: 'active',
      note: '由演示商品库映射生成，报价以 catalog.quote() 为准',
      history: [],
    }, `catalog.SUPPLIERS:${s.id}`);
    suppliers += 1;
  }

  return { products, suppliers, skipped };
}

module.exports = { ensureProducts, stamp, SOURCE, DEMO };
