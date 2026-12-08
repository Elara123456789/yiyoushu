'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// 内存持久化，不触碰真实业务库
let db, sequence;
require.cache[require.resolve('../server/store')] = {
  exports: {
    get: () => db,
    uid: (prefix) => `${prefix}_${++sequence}`,
    save() {},
    saveNow() {},
  },
};
const tasks = require('../server/tasks');

const RULE = { freq: 'weekly', weekday: 5, time: '15:00', label: '每周五 15:00' };

beforeEach(() => {
  db = { orders: {}, tasks: {}, payments: {}, prefs: { address: '测试地址', contact: '测试人' }, counters: {} };
  sequence = 0;
});

test('周期需求先落记录：没有商品型号也能保存周期与原文', () => {
  const rec = tasks.upsertDemand('s1', { rule: RULE, demand_text: '每周五订购某个型号的杯盖' });
  assert.equal(rec.status, 'draft');
  assert.equal(rec.unmatched, true);
  assert.equal(rec.demand_text, '每周五订购某个型号的杯盖');
  assert.equal(rec.rule.label, '每周五 15:00');
  assert.equal(rec.next_run_at, null);
  assert.equal(db.tasks[rec.id].id, rec.id);
});

test('同一会话的补充只更新同一条记录，需求原文不被覆盖', () => {
  const first = tasks.upsertDemand('s1', { rule: RULE, qty: 500, demand_text: '以后每周五买五百个打包盒' });
  const second = tasks.upsertDemand('s1', { budget: 200, qty: 600 });
  assert.equal(second.id, first.id);
  assert.equal(Object.keys(db.tasks).length, 1);
  assert.equal(second.budget, 200);
  assert.equal(second.qty, 600);
  assert.equal(second.demand_text, '以后每周五买五百个打包盒');
});

test('不同会话各自一条记录', () => {
  tasks.upsertDemand('s1', { rule: RULE, demand_text: 'a' });
  tasks.upsertDemand('s2', { rule: RULE, demand_text: 'b' });
  assert.equal(Object.keys(db.tasks).length, 2);
});

test('没有型号不能升级为任务', () => {
  const rec = tasks.upsertDemand('s1', { rule: RULE, demand_text: '每周五订杯盖' });
  const r = tasks.promote(rec.id, {});
  assert.equal(r.ok, false);
  assert.equal(r.error, 'MISSING_SKU');
  assert.equal(tasks.get(rec.id).status, 'draft');
});

test('补上型号后升级为可执行任务，写入规格并算出下次执行', () => {
  const rec = tasks.upsertDemand('s1', { rule: RULE, demand_text: '每周五订打包盒' });
  const r = tasks.promote(rec.id, { sku_id: 'sku_b1000_sf', qty: 500, qty_unit: '个' });
  assert.ok(r.ok);
  assert.equal(r.task.status, 'active');
  assert.equal(r.task.unmatched, false);
  assert.ok(r.task.spec_text.includes('1000ml'));
  assert.ok(r.task.next_run_at > Date.now());
  assert.equal(Object.keys(db.tasks).length, 1, '升级不产生第二条记录');
});

test('草稿不能被直接执行', () => {
  const rec = tasks.upsertDemand('s1', { rule: RULE, demand_text: 'x' });
  const r = tasks.execute(rec);
  assert.equal(r.error, 'DRAFT_NOT_CONFIRMED');
});

test('巡检只处理 active，草稿不生成订单', () => {
  tasks.upsertDemand('s1', { rule: { freq: 'daily', time: '00:00', label: '每天 00:00' }, demand_text: 'x' });
  const t = Object.values(db.tasks)[0];
  t.next_run_at = Date.now() - 1000; // 即使到期也不会被执行
  assert.equal(tasks.tick().length, 0);
  assert.equal(Object.keys(db.orders).length, 0);
});

test('删除未确认需求标记为 cancelled，不再出现在活跃列表', () => {
  const rec = tasks.upsertDemand('s1', { rule: RULE, demand_text: 'x' });
  const r = tasks.cancelDemand(rec.id);
  assert.ok(r.ok);
  assert.equal(tasks.get(rec.id).status, 'cancelled');
  assert.equal(tasks.execute(tasks.get(rec.id)).error, 'TASK_CANCELLED');
});

test('PATCH 补型号时草稿自动生效', () => {
  const rec = tasks.upsertDemand('s1', { rule: RULE, demand_text: 'x' });
  const r = tasks.update(rec.id, { sku_id: 'sku_g100_hf', qty: 20, qty_unit: '包' });
  assert.ok(r.ok);
  assert.equal(r.task.status, 'active');
  assert.equal(r.task.item_name, '一次性 PE 手套 · 100 只/包');
});
