'use strict';
const { fail } = require('./context');

function quantities(order, input) {
  const limits = new Map();
  for (const item of order.items) {
    limits.set(item.sku_id, (limits.get(item.sku_id) || 0) + item.billable_qty);
  }
  const rows = input ?? Array.from(limits, ([sku_id, qty]) => ({ sku_id, qty }));
  if (!Array.isArray(rows) || rows.length !== limits.size) fail(422, 'INVALID_QUANTITY', '请逐项确认实际收货量。');
  return rows.map(row => {
    const sku_id = row?.sku_id;
    const qty = row?.received_qty ?? row?.qty;
    if (!limits.has(sku_id) || !Number.isSafeInteger(qty) || qty < 0 || qty > limits.get(sku_id)) {
      fail(422, 'INVALID_QUANTITY', '实收数量必须在订购数量范围内，每个商品只填一次。');
    }
    limits.delete(sku_id);
    return { sku_id, received_qty: qty };
  });
}
module.exports = { quantities };
