'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../server/catalog');

// In-memory persistence and payment boundaries: tests never touch merchant data or keys.
let db, sequence, paymentCalls;
require.cache[require.resolve('../server/store')] = { exports: {
  get: () => db, uid: prefix => `${prefix}_${++sequence}`, save() {},
} };
require.cache[require.resolve('../server/payment')] = { exports: {
  current: () => ({ name: 'test' }),
  create(order) { paymentCalls++; const pay = { id: 'pay_' + order.id }; db.payments[pay.id] = pay; return pay; },
} };
const orders = require('../server/order');
const tasks = require('../server/tasks');
const originals = catalog.PRODUCTS.map(p => ({ ...p }));
const slots = extra => ({ category: '打包盒', volume_ml: 1000, qty: 500, qty_unit: '个', budget: 100, ...extra });
const create = (extra = {}, sku = 'sku_b1000_sf') => orders.createFromDraft({ session_id: 'qa', sku_id: sku, slots: slots(extra) });
beforeEach(() => { db = { orders: {}, tasks: {}, payments: {}, prefs: {}, counters: {} }; sequence = 0; paymentCalls = 0; });
afterEach(() => catalog.PRODUCTS.forEach((p, i) => Object.assign(p, originals[i])));

test('预算先于历史供应商偏好：107 元淘汰，92 元推荐', () => {
  const result = catalog.search({ ...slots(), supplier_pref: 'last', last_supplier_id: 'sup_hf' });
  assert.equal(result.available[0].sku_id, 'sku_b1000_sf');
  assert.equal(result.available[0].total, 92);
  const rejected = result.unavailable.find(c => c.sku_id === 'sku_b1000_hf');
  assert.ok(rejected.rejection_reasons.some(r => r.includes('107.00') && r.includes('100.00')));
  assert.equal(create({}, rejected.sku_id).error, 'OVER_BUDGET');
  assert.equal(Object.keys(db.orders).length, 0);
  assert.ok(create({ budget: 107 }, rejected.sku_id).ok);
});

test('零预算、错误容量、跨品类 SKU、未知单位与非法数字均不可建单', () => {
  for (const [extra, sku, error] of [
    [{ budget: 0 }, undefined, 'OVER_BUDGET'],
    [{ volume_ml: 750 }, undefined, 'SPEC_MISMATCH'],
    [{ budget: null }, 'sku_g100_hf', 'SPEC_MISMATCH'],
    [{ qty_unit: '车' }, undefined, 'INVALID_QUANTITY'],
    [{ qty: -1 }, undefined, 'INVALID_QUANTITY'],
    [{ budget: NaN }, undefined, 'OVER_BUDGET'],
    [{ deadline: NaN }, undefined, 'DEADLINE_MISSED'],
  ]) assert.equal(create(extra, sku).error, error);
  assert.equal(Object.keys(db.orders).length, 0);
});

test('交期用同一工作时间算法校验，晚到方案不能靠偏好入选', () => {
  const sf = catalog.quote(catalog.getProduct('sku_b1000_sf'), 500, '个');
  const result = catalog.search({ ...slots({ budget: 200 }), deadline: new Date(sf.eta).getTime() + 60000, supplier_pref: 'last', last_supplier_id: 'sup_hf' });
  assert.equal(result.available[0].sku_id, sf.sku_id);
  assert.ok(result.unavailable.find(c => c.sku_id === 'sku_b1000_hf').constraints.failures.some(f => f.key === 'deadline'));
  const blocked = create({ deadline: Date.now() - 1 });
  assert.equal(blocked.error, 'DEADLINE_MISSED');
});

test('付款确认重新检查库存、预算、交期与规格，失败不生成支付', () => {
  for (const kind of ['stock', 'budget', 'deadline', 'specification']) {
    const made = create({ budget: 200 }); assert.ok(made.ok);
    const reviewed = orders.review(made.order.id); assert.ok(reviewed.ok);
    const p = catalog.getProduct('sku_b1000_sf');
    if (kind === 'stock') p.stock = 0;
    if (kind === 'budget') made.order.constraints.budget = 0;
    if (kind === 'deadline') made.order.constraints.deadline = Date.now() - 1;
    if (kind === 'specification') p.spec = { ...p.spec, volume_ml: 750 };
    const result = orders.confirm(made.order.id, reviewed.review_token, 'key');
    assert.equal(result.ok, false, kind); assert.equal(result.order.status, 'awaiting_confirm');
    assert.ok(result.constraints.failures.some(c => c.key === kind));
    Object.assign(p, originals.find(o => o.id === p.id));
  }
  assert.equal(paymentCalls, 0);
});

test('价格变化即使仍在预算内也要重新核价，正常重复确认只生成一次支付', () => {
  const made = create({ budget: 200 });
  const reviewed = orders.review(made.order.id); assert.ok(reviewed.ok);
  const p = catalog.getProduct('sku_b1000_sf'); p.price_per_unit += .001;
  assert.equal(orders.confirm(made.order.id, reviewed.review_token, 'key').error, 'QUOTE_CHANGED');
  assert.equal(paymentCalls, 0);
  const fresh = create({ budget: 200 });
  const freshReview = orders.review(fresh.order.id); assert.ok(freshReview.ok);
  assert.ok(orders.confirm(fresh.order.id, freshReview.review_token, 'key2').ok);
  assert.ok(orders.confirm(fresh.order.id, freshReview.review_token, 'key2').replayed);
  assert.equal(paymentCalls, 1);
});

test('旧版待确认订单也受零预算限制', () => {
  const made = create(); delete made.order.constraints; made.order.budget = 0;
  assert.equal(orders.review(made.order.id).error, 'OVER_BUDGET');
  assert.equal(paymentCalls, 0);
});

test('周期任务重新核价，超预算或缺货暂停，调整后才可恢复建单', () => {
  const task = tasks.create({ sku_id: 'sku_b1000_sf', qty: 500, qty_unit: '个', budget: 0, rule: { freq: 'daily', time: '09:00' } }, 'qa');
  assert.equal(tasks.execute(task).error, 'OVER_BUDGET');
  assert.equal(task.status, 'paused'); assert.ok(task.runs.at(-1).reason.includes('预算'));
  assert.equal(Object.keys(db.orders).length, 0);
  tasks.update(task.id, { budget: 100 }); tasks.setStatus(task.id, 'active');
  catalog.getProduct(task.sku_id).stock = 0;
  assert.equal(tasks.execute(task).error, 'OUT_OF_STOCK');
  assert.equal(task.status, 'paused');
  catalog.getProduct(task.sku_id).stock = 8000;
  tasks.setStatus(task.id, 'active');
  const run = tasks.execute(task); assert.ok(run.ok);
  assert.equal(run.order.constraints.budget, 100);
  assert.equal(run.order.constraints.volume_ml, 1000);
  assert.equal(run.order.deadline, null, '周期执行时间不能被当成到货期限');
  assert.equal(paymentCalls, 0);
});

test('审核令牌绑定订单，失效前不允许绕过，金额来自服务端', () => {
  const made = create({ budget: 200 });
  assert.equal(orders.confirm(made.order.id, null, 'k').error, 'REVIEW_REQUIRED');
  assert.equal(orders.review(made.order.id, 0.01).error, 'AMOUNT_TAMPERED');
  const review = orders.review(made.order.id);
  assert.equal(review.quote.total, made.order.total);
  made.order.review.valid_until = Date.now() - 1;
  assert.equal(orders.confirm(made.order.id, review.review_token, 'k').error, 'QUOTE_EXPIRED');
  assert.equal(paymentCalls, 0);
  const again = orders.review(made.order.id);
  made.order.items[0].billable_qty++;
  assert.equal(orders.confirm(made.order.id, again.review_token, 'k').error, 'QUOTE_CHANGED');
  assert.equal(paymentCalls, 0);
});
