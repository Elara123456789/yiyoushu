'use strict';
const test = require('node:test');
const assert = require('node:assert');

const intent = require('../server/intent');
const catalog = require('../server/catalog');
const tasks = require('../server/tasks');

test('预算改写：预算改成 / 改为 / 调到 都能识别', () => {
  for (const text of [
    '买五百个一千毫升的打包盒，预算改成150元',
    '买五百个一千毫升的打包盒，预算改为150元',
    '买五百个一千毫升的打包盒，把预算调到150',
  ]) {
    const parsed = intent.parse(text, { now: Date.parse('2026-11-19T10:00:00+08:00') });
    assert.equal(parsed.slots.budget, 150, text);
  }
});

test('单位换算：500 只手套 = 5 包，按起订量 10 包计价', () => {
  const p = catalog.getProduct('sku_g100_hf');
  const q = catalog.quote(p, 500, '只');
  assert.equal(q.want_qty, 5);
  assert.equal(q.billable_qty, 10);
  assert.equal(q.total, 44); // 10 包 × 3.2 + 12 运费
});

test('单位换算：1 箱 500ml 酱料盒 = 1000 个，并按整箱计价', () => {
  const p = catalog.getProduct('sku_b500_sf');
  const q = catalog.quote(p, 1, '箱');
  assert.equal(q.billable_qty, 1000);
  assert.equal(q.packs, 1);
  assert.equal(q.total, 110);
});

test('切换品类后，旧容量不应过滤掉新品类商品', () => {
  const res = catalog.search({ category: '餐巾纸', volume_ml: 1000, qty: 200, qty_unit: '包' });
  assert.ok(res.available.length > 0);
  assert.equal(res.available[0].category, '餐巾纸');
});

test('每月任务：1 月 31 日设每月 30 号，不应跳到 3 月 2 日', () => {
  const from = Date.parse('2026-01-31T19:00:00+08:00');
  const next = new Date(tasks.computeNextRun({ freq: 'monthly', day: 30, time: '09:00' }, from));
  assert.equal(next.getMonth() + 1, 2); // 2 月
  assert.ok(next.getDate() <= 29);
});

test('已取消任务不能再执行', () => {
  const r = tasks.execute({ id: 'x', status: 'cancelled', sku_id: 'sku_b1000_hf', qty: 500, rule: {} });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'TASK_CANCELLED');
});

test('明确下周按自然周计算，覆盖跨月与跨年', () => {
  for (const [from, text, expected] of [
    ['2026-12-03T10:00:00', '下周一上午九点前到', '2026-12-07'],
    ['2026-12-06T10:00:00', '下周一上午九点前到', '2026-12-07'],
    ['2026-12-07T10:00:00', '下周一上午九点前到', '2026-12-14'],
    ['2026-12-30T10:00:00', '下周一上午九点前到', '2027-01-04'],
    ['2026-12-03T10:00:00', '下下周一上午九点前到', '2026-12-14'],
    ['2026-11-30T10:00:00', '下周二上午九点前到', '2026-12-08'],
  ]) {
    const value = new Date(intent.parse(text, {now: new Date(from).getTime()}).slots.deadline);
    const ymd = [value.getFullYear(), String(value.getMonth()+1).padStart(2,'0'), String(value.getDate()).padStart(2,'0')].join('-');
    assert.equal(ymd, expected, from + text);
    assert.equal(value.getHours(), 9);
  }
});
test('商品库不能声明商家的购买历史', () => {
  assert.ok(catalog.PRODUCTS.every(p => !p.last_used));
});

test('零元预算不应被当成未设置预算', () => {
  const result=catalog.search({category:'打包盒',volume_ml:1000,qty:500,budget:0});
  assert.equal(result.available.length,0);
  assert.ok(result.unavailable.length > 0);
  assert.ok(result.unavailable.every(c=>c.over_budget && c.over_amount===c.total));
});
