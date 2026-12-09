'use strict';
const SKU = 'PROCUREMENT_REPORT_1';
const SELLER = 'report_merchant';

function product() {
  const price = String(process.env.REPORT_PRICE_YUAN || '').trim();
  const hours = String(process.env.REPORT_DELIVERY_HOURS || '').trim();
  if (!/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(price) || Number(price) <= 0 ||
      !/^[1-9]\d{0,3}$/.test(hours)) return null;
  return {
    id: SKU, supplier_id: SELLER, name: '采购比价报告', category: '采购服务',
    spec: {extra: '一份人工比价报告，列出商品来源、报价及运费信息；不含实物，付款后 '+Number(hours)+' 小时内人工交付'},
    base_unit: '份', moq: 1, stock: 1, sell_by_pack: false, price_per_unit: Number(price),
    lead_time_hours: Number(hours), source: '商户自营服务', service: true,
  };
}

function canCharge(order) {
  const p = product();
  const it = order?.items?.[0];
  return !!(p && order?.items?.length === 1 && it?.sku_id === SKU &&
    it.billable_qty === 1 && it.want_qty_input === 1 && it.base_unit === '份' &&
    it.price_per_unit === p.price_per_unit && it.lead_time_hours === p.lead_time_hours &&
    order.freight === 0 && order.total === p.price_per_unit && order.goods_amount === p.price_per_unit &&
    order.report_brief?.trim() && order.source === 'agent_skill');
}
module.exports = {SKU, SELLER, product, canCharge};
