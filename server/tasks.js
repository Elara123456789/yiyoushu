'use strict';
/**
 * 周期 / 定时采购任务
 * - next_run_at 由规则计算，服务端每 15 秒巡检一次
 * - 同一执行点最多生成一笔订单（run_key 幂等）
 * - 首版执行方式默认「提醒确认」，自动下单需用户显式授权（PRD 第 4 章 P1）
 */
const store = require('./store');
const catalog = require('./catalog');
const orderSvc = require('./order');

// 任务类写入立即落盘：记录不能因为进程被杀或 20ms 防抖窗口而丢
function persist() {
  if (typeof store.saveNow === 'function') store.saveNow();
  else store.save();
}

function computeNextRun(rule, from = Date.now()) {
  const now = new Date(from);
  const [hh, mm] = (rule.time || '09:00').split(':').map(Number);
  const t = new Date(now);
  t.setSeconds(0, 0);
  t.setHours(hh, mm, 0, 0);

  if (rule.freq === 'weekly') {
    let diff = (rule.weekday - now.getDay() + 7) % 7;
    if (diff === 0 && t.getTime() <= now.getTime()) diff = 7;
    t.setDate(t.getDate() + diff);
  } else if (rule.freq === 'daily') {
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1);
  } else if (rule.freq === 'every_n_days') {
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + (rule.interval || 1));
  } else if (rule.freq === 'monthly') {
    // 用“目标月的最后一天”夹取，避免 1 月 31 日设置每月 30 号时跳到 3 月 2 日
    const day = Math.max(1, Math.min(31, Number(rule.day) || 1));
    const make = (y, m) => {
      const last = new Date(y, m + 1, 0).getDate();
      return new Date(y, m, Math.min(day, last), hh, mm, 0, 0);
    };
    let candidate = make(now.getFullYear(), now.getMonth());
    if (candidate.getTime() <= now.getTime()) {
      candidate = make(now.getFullYear(), now.getMonth() + 1);
    }
    return candidate.getTime();
  } else if (rule.freq === 'once') {
    return rule.at || t.getTime();
  }
  return t.getTime();
}

function create(input, session_id, ctx) {
  const db = store.get();
  const {prefs}=require('./shop-settings')(ctx || db.sessions?.[session_id]);
  const id = store.uid('task');
  const now = Date.now();
  const rule = input.rule || { freq: 'weekly', weekday: 5, time: '15:00' };
  const product = catalog.getProduct(input.sku_id);

  const task = {
    id,
    session_id: session_id || null,
    title: input.title || '周期采购',
    sku_id: input.sku_id,
    category: product?.category || null,
    volume_ml: product?.spec.volume_ml ?? null,
    spec_text: product ? catalog.specText(product) : null,
    item_name: input.item_name || (product || {}).name || '',
    qty: Number(input.qty) || 0,
    qty_unit: input.qty_unit || null,
    budget: input.budget == null ? null : Number(input.budget),
    address: input.address || prefs.address,
    contact: input.contact || prefs.contact,
    rule,
    mode: input.mode || 'remind',
    status: 'active', // active | paused | cancelled | draft
    next_run_at: computeNextRun(rule, now),
    last_run_key: null,
    runs: [],
    created_at: now,
    updated_at: now,
  };
  db.tasks[id] = task;
  persist();
  return task;
}

/**
 * 周期需求记录（status=draft）
 * 用户说出周期就落一条可查看的记录；商品还没匹配到也保留，等补型号后再升级为可执行任务。
 * 同一会话只保留一条未处理的需求记录，后续补充（预算/数量/换型号）是更新而不是新建。
 */
function upsertDemand(sessionId, input = {}, ctx) {
  const db = store.get();
  const owner=ctx || db.sessions?.[sessionId];
  const {prefs}=require('./shop-settings')(owner);
  const now = Date.now();
  const rule = input.rule || { freq: 'weekly', weekday: 5, time: '15:00', label: '每周五 15:00' };
  const existing = Object.values(db.tasks).find(
    (t) => t.kind === 'demand' && t.session_id === sessionId && t.status === 'draft'
  );
  const rec = existing || {
    id: store.uid('task'),
    kind: 'demand',
    merchant_id: owner?.merchant_id || 'm_demo',
    session_id: sessionId || null,
    created_at: now,
    runs: [],
    last_run_key: null,
  };
  rec.title = String(input.title || rec.title || `${rule.label} 周期采购需求`).slice(0, 80);
  rec.rule = rule;
  rec.qty = input.qty == null || input.qty === '' ? (rec.qty ?? null) : Number(input.qty);
  rec.qty_unit = input.qty_unit || rec.qty_unit || null;
  rec.budget = 'budget' in input ? (input.budget == null ? null : Number(input.budget)) : (rec.budget ?? null);
  rec.sku_id = input.sku_id || null;
  rec.item_name = input.item_name || rec.item_name || null;
  rec.category = input.category || rec.category || null;
  rec.volume_ml = input.volume_ml == null ? (rec.volume_ml ?? null) : Number(input.volume_ml);
  rec.spec_text = input.spec_text || rec.spec_text || null;
  rec.missing = Array.isArray(input.missing) ? input.missing : rec.missing || [];
  // 原文只取「第一次说出周期需求」的那句，后续补充不覆盖
  rec.demand_text = input.demand_text || rec.demand_text || null;
  rec.address = input.address || rec.address || prefs.address;
  rec.contact = rec.contact || prefs.contact;
  rec.mode = 'remind';
  rec.status = 'draft';
  rec.unmatched = !rec.sku_id;
  rec.next_run_at = null;
  rec.updated_at = now;
  db.tasks[rec.id] = rec;
  persist();
  return rec;
}

/** 需求记录升级为可执行任务 */
function promote(id, input = {}) {
  const t = get(id);
  if (!t) return { ok: false, error: 'TASK_NOT_FOUND', message: '这条需求记录不存在' };
  if (t.status === 'cancelled') return { ok: false, error: 'TASK_CANCELLED', message: '这条需求已取消' };
  if (t.status === 'active') return { ok: true, task: t, already: true };

  const sku = input.sku_id || t.sku_id;
  if (!sku) {
    return { ok: false, error: 'MISSING_SKU', message: '还没有商品型号：先在对话里补一句品类（打包盒 / 一次性手套 / 餐巾纸）' };
  }
  const p = catalog.getProduct(sku);
  if (!p) return { ok: false, error: 'NO_PRODUCT', message: '商品已下架，请重新选择' };

  t.sku_id = sku;
  t.item_name = p.name;
  t.category = p.category;
  t.volume_ml = p.spec.volume_ml ?? null;
  t.spec_text = catalog.specText(p);
  if (input.qty != null && input.qty !== '') t.qty = Number(input.qty);
  if (!t.qty) t.qty = p.moq;
  if (input.qty_unit) t.qty_unit = input.qty_unit;
  if (!t.qty_unit) t.qty_unit = p.base_unit;
  if (input.rule) t.rule = input.rule;
  if (input.title) t.title = input.title;
  t.status = 'active';
  t.unmatched = false;
  t.next_run_at = computeNextRun(t.rule, Date.now());
  t.updated_at = Date.now();
  persist();
  return { ok: true, task: t };
}

/** 取消未确认的需求记录（用户说「不设了」或手动删） */
function cancelDemand(id) {
  const t = get(id);
  if (!t) return { ok: false };
  if (t.status !== 'draft') return { ok: false, error: 'NOT_DRAFT' };
  t.status = 'cancelled';
  t.updated_at = Date.now();
  persist();
  return { ok: true, task: t };
}

function get(id) {
  return store.get().tasks[id] || null;
}

function list() {
  return Object.values(store.get().tasks).sort((a, b) => b.created_at - a.created_at);
}

function setStatus(id, status) {
  const t = get(id);
  if (!t) return { ok: false, error: '任务不存在' };
  t.status = status;
  t.updated_at = Date.now();
  if (status === 'active') t.next_run_at = computeNextRun(t.rule, Date.now());
  persist();
  return { ok: true, task: t };
}

function update(id, patch) {
  const t = get(id);
  if (!t) return { ok: false, error: '任务不存在' };
  for (const k of ['title', 'qty', 'qty_unit', 'budget', 'address', 'contact', 'mode']) {
    if (k in patch) t[k] = patch[k];
  }
  if (patch.rule) {
    t.rule = patch.rule;
    t.next_run_at = computeNextRun(t.rule, Date.now());
  }
  if (patch.sku_id) {
    t.sku_id = patch.sku_id;
    const p = catalog.getProduct(patch.sku_id);
    if (p) {
      t.item_name = p.name;
      t.category = p.category;
      t.volume_ml = p.spec.volume_ml ?? null;
      t.spec_text = catalog.specText(p);
      // 未确认的需求补上型号后直接生效
      if (t.status === 'draft') {
        t.status = 'active';
        t.unmatched = false;
        if (!t.qty) t.qty = p.moq;
        if (!t.qty_unit) t.qty_unit = p.base_unit;
        t.next_run_at = computeNextRun(t.rule, Date.now());
      }
    }
  }
  t.updated_at = Date.now();
  persist();
  return { ok: true, task: t };
}

/**
 * 执行一次（定时触发或手动「立即执行」）
 * 返回生成的待确认订单
 */
function execute(task, { manual = false, runKey = null } = {}) {
  if (task.status === 'draft') {
    return { ok: false, error: 'DRAFT_NOT_CONFIRMED', message: '这条周期需求还没确认，先确认再执行' };
  }
  if (task.status === 'cancelled') {
    return { ok: false, error: 'TASK_CANCELLED', message: '任务已取消，不能再执行' };
  }
  const key = runKey || `${task.id}:${task.next_run_at}`;
  if (task.last_run_key === key) {
    return { ok: false, error: 'DUPLICATE_RUN', message: '该执行点已生成过订单，不重复下单' };
  }

  // 已有未完成的订单时不再重复生成（PRD 8：用户重复触发也不重复下单）
  const db0 = store.get();
  const pending = Object.values(db0.orders).find(
    (o) => o.task_id === task.id && ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status)
  );
  if (pending) {
    return {
      ok: false,
      error: 'PENDING_ORDER',
      message: `该任务已有一笔待处理订单 ${pending.no}，请先确认或取消后再执行`,
      order: pending,
    };
  }

  const p = catalog.getProduct(task.sku_id);
  if (!p) {
    task.status = 'paused';
    task.runs.push({ at: Date.now(), order_id: null, status: 'failed', reason: '商品已下架' });
    persist();
    return { ok: false, error: 'NO_PRODUCT' };
  }

  const res = orderSvc.createFromDraft({
    merchant_id:task.merchant_id,
    session_id: task.session_id,
    sku_id: task.sku_id,
    source: 'task',
    task_id: task.id,
    slots: {
      category: task.category || p.category,
      volume_ml: task.volume_ml ?? p.spec.volume_ml ?? null,
      qty: task.qty,
      qty_unit: task.qty_unit || p.base_unit,
      budget: task.budget,
      deadline: null,
      deadline_text: null,
      address_text: task.address,
    },
  });

  if (!res.ok) {
    task.status = 'paused';
    task.runs.push({ at: Date.now(), order_id: null, status: 'paused', reason: res.message || res.error });
    persist();
    return { ok: false, error: res.error, task };
  }

  const order = res.order;
  order.timeline.unshift({ at: Date.now(), status: 'created', text: `由周期任务「${task.title}」${manual ? '手动' : '定时'}触发`, who: '任务' });

  task.last_run_key = key;
  task.runs.push({ at: Date.now(), order_id: order.id, status: 'created', reason: manual ? '手动执行' : '定时执行' });
  if (task.rule.freq === 'once') {
    task.status = 'cancelled';
  } else {
    task.next_run_at = computeNextRun(task.rule, Date.now() + 1000);
  }
  task.updated_at = Date.now();
  persist();
  return { ok: true, task, order };
}

/** 巡检：到期任务生成待确认订单 */
function tick() {
  const now = Date.now();
  const due = list().filter((t) => t.status === 'active' && t.next_run_at <= now);
  const created = [];
  for (const t of due) {
    const r = execute(t, { runKey: `${t.id}:${t.next_run_at}` });
    if (r.ok) created.push(r.order);
  }
  return created;
}

function startScheduler(intervalMs = 15000) {
  setInterval(() => {
    try {
      const created = tick();
      if (created.length) console.log(`[scheduler] 生成 ${created.length} 笔待确认订单`);
    } catch (e) {
      console.error('[scheduler] 巡检失败', e.message);
    }
  }, intervalMs).unref();
}

module.exports = {
  create,
  upsertDemand,
  promote,
  cancelDemand,
  get,
  list,
  setStatus,
  update,
  execute,
  tick,
  computeNextRun,
  startScheduler,
};
