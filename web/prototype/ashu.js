'use strict';
/* 阿数陪伴版 · 原型
   四屏共用一只手机壳，底部四个入口常驻；订单/我的读本机接口。 */

const GOODS = '<span class="sup-tag">可下单</span>';
const STATUS = {
  awaiting_confirm: { t: '待确认', c: 'amber' },
  awaiting_payment: { t: '待支付', c: 'amber' },
  payment_unknown: { t: '支付待确认', c: 'amber' },
  paid: { t: '已支付', c: 'green' },
  supplier_accepted: { t: '供应商备货', c: 'blue' },
  shipped: { t: '运输中', c: 'blue' },
  delivered: { t: '已签收', c: 'green' },
  cancelled: { t: '已取消', c: 'gray' },
  active: { t: '启用中', c: 'green' },
  paused: { t: '已暂停', c: 'amber' },
  draft: { t: '待确认需求', c: 'amber' },
  cancelled_task: { t: '已取消', c: 'gray' },
};

const state = {
  screen: 'home',
  data: null,
  filter: 'all',
  motion: true,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (n) => '¥' + Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (ts) => {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

async function api(path, opts) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || '请求失败');
  return data;
}

/* ---------------- 导航 ---------------- */
function go(screen) {
  if (!['home', 'chat', 'orders', 'me'].includes(screen)) return;
  state.screen = screen;
  document.body.dataset.screen = screen;
  $$('.screen').forEach((s) => s.classList.toggle('is-on', s.dataset.screen === screen));
  $$('#dock [data-go]').forEach((b) => {
    const on = b.dataset.go === screen;
    b.classList.toggle('is-on', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const scr = $(`.screen[data-screen="${screen}"]`);
  if (scr) scr.scrollTop = 0;
  if (screen === 'orders') renderOrders();
  if (screen === 'me') renderMe();
}

$('#dock').addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});

/* ---------------- 数据 ---------------- */
async function loadData(force) {
  if (state.data && !force) return state.data;
  const [o, t, m, b] = await Promise.allSettled([
    api('/api/orders'),
    api('/api/tasks'),
    api('/api/memory'),
    api('/api/bootstrap'),
  ]);
  state.data = {
    orders: o.status === 'fulfilled' ? o.value.orders || [] : null,
    tasks: t.status === 'fulfilled' ? t.value.tasks || [] : null,
    memory: m.status === 'fulfilled' ? m.value : null,
    boot: b.status === 'fulfilled' ? b.value : null,
  };
  return state.data;
}

function pendingCount(orders) {
  return (orders || []).filter((x) => ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(x.status)).length;
}

/* ---------------- 首页 ---------------- */
function renderHome() {
  const d = state.data || {};
  const orders = d.orders || [];
  const tasks = d.tasks || [];
  const pending = orders.filter((x) => x.status === 'awaiting_confirm');
  const paying = orders.filter((x) => ['awaiting_payment', 'payment_unknown'].includes(x.status));
  const activeTasks = tasks.filter((x) => x.status === 'active');
  const draftTasks = tasks.filter((x) => x.status === 'draft');

  const brief = $('#briefText');
  const todos = $('#homeTodos');
  if (d.orders === null && d.tasks === null) {
    brief.innerHTML = '数据没读出来，点「订单」页里的刷新再试一次。';
    todos.innerHTML = '';
    return;
  }

  const parts = [];
  if (pending.length) parts.push(`<b>${pending.length} 单等你确认</b>`);
  if (paying.length) parts.push(`<b>${paying.length} 笔支付没结果</b>`);
  if (activeTasks.length) parts.push(`<b>${activeTasks.length} 条周期任务</b>`);
  if (draftTasks.length) parts.push(`<b>${draftTasks.length} 条周期需求待确认</b>`);
  brief.innerHTML = parts.length
    ? `今天 ${parts.length} 件事：${parts.join('、')}。`
    : '今天没有待办。要补货说一句，我盯着就行。';

  const rows = [];
  if (pending.length) {
    rows.push(`<button class="todo" type="button" data-go="orders">
      <span class="todo-i">✓</span>
      <span class="todo-main"><strong>${pending.length} 单待确认</strong><span>${esc(pending[0].items[0].name)} ${money(pending[0].total)}</span></span>
      <span class="todo-go">去确认</span></button>`);
  }
  if (paying.length) {
    rows.push(`<button class="todo" type="button" data-go="orders">
      <span class="todo-i warn">!</span>
      <span class="todo-main"><strong>${paying.length} 笔支付待确认</strong><span>${esc(paying[0].no)}</span></span>
      <span class="todo-go">查结果</span></button>`);
  }
  if (activeTasks.length) {
    rows.push(`<button class="todo" type="button" data-go="me">
      <span class="todo-i warn">⏱</span>
      <span class="todo-main"><strong>周期任务 ${activeTasks.length} 条</strong><span>${esc(activeTasks[0].rule.label)} · 下次 ${when(activeTasks[0].next_run_at)}</span></span>
      <span class="todo-go">看任务</span></button>`);
  }
  if (draftTasks.length) {
    rows.push(`<button class="todo" type="button" data-go="me">
      <span class="todo-i">?</span>
      <span class="todo-main"><strong>${draftTasks.length} 条周期需求待确认</strong><span>${esc(draftTasks[0].demand_text || draftTasks[0].title)}</span></span>
      <span class="todo-go">去看看</span></button>`);
  }
  todos.innerHTML = rows.join('');

  const badge = $('#orderBadge');
  const n = pendingCount(orders);
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

/* ---------------- 订单 ---------------- */
function statusOf(status) {
  return STATUS[status] || { t: status, c: 'gray' };
}

function orderCard(o) {
  const st = statusOf(o.status);
  const item = (o.items && o.items[0]) || {};
  const supplier = item.supplier || {};
  const canAct = ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status);
  return `<button class="order-card" type="button" data-order="${esc(o.id)}" aria-expanded="false">
    <span class="order-top"><span class="order-no">${esc(o.no)}</span><span class="pill ${st.c}">${esc(st.t)}</span></span>
    <strong class="order-name">${esc(item.name || '采购订单')}</strong>
    <span class="order-meta"><span>${esc(item.spec_text || '')}</span><span class="amt">${money(o.total)}</span></span>
    <span class="order-meta"><span>${esc(supplier.name || '')}</span><span>${when(o.created_at)}</span></span>
    <span class="order-detail">
      <dl>
        <dt>实购数量</dt><dd>${item.billable_qty || 0} ${esc(item.base_unit || '个')}</dd>
        <dt>货款/运费</dt><dd>${money(item.goods_amount)} + ${money(item.freight)}</dd>
        <dt>预计到货</dt><dd>${esc(item.eta_text || '—')}</dd>
        <dt>供应商</dt><dd>${esc(supplier.name || '—')} · ${esc(supplier.city || '')}</dd>
        <dt>报价来源</dt><dd>${esc(item.source || '—')}</dd>
      </dl>
      ${canAct ? '<span class="sup-tag" style="margin-top:10px;display:inline-block">去支付宝确认这笔</span>' : ''}
    </span>
  </button>`;
}

function filteredOrders() {
  const orders = (state.data && state.data.orders) || [];
  if (state.filter === 'todo') return orders.filter((o) => ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status));
  if (state.filter === 'done') return orders.filter((o) => ['paid', 'supplier_accepted', 'shipped', 'delivered'].includes(o.status));
  return orders;
}

function renderOrders() {
  const box = $('#orderList');
  const d = state.data || {};
  const orders = d.orders;
  const sub = $('#ordersSub');
  const all = orders || [];

  $('#countAll').textContent = all.length;
  $('#countTodo').textContent = all.filter((o) => ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status)).length;
  $('#countDone').textContent = all.filter((o) => ['paid', 'supplier_accepted', 'shipped', 'delivered'].includes(o.status)).length;

  if (!orders) {
    sub.textContent = '读取失败，点刷新重试';
    box.innerHTML = '<div class="order-empty">订单没读出来。检查本机服务后点右上角刷新。</div>';
    return;
  }
  sub.textContent = all.length ? `共 ${all.length} 笔 · 最近更新 ${when(Date.now())}` : '还没有订单';
  const rows = filteredOrders();
  if (!rows.length) {
    box.innerHTML = `<div class="order-empty">${state.filter === 'all' ? '还没有采购订单。<br>去对话里说一句要买什么，第一单就有了。' : '这个筛选下没有订单。'}<br><button type="button" data-go="chat">去对话下单</button></div>`;
    return;
  }
  box.innerHTML = rows.map(orderCard).join('');
}

/* ---------------- 我的 ---------------- */
function renderMe() {
  const d = state.data || {};
  const mem = d.memory;
  const boot = d.boot;
  const prefs = (mem && mem.prefs) || (boot && boot.prefs) || {};
  const tasks = d.tasks || [];

  const addr = prefs.address || '';
  const shop = (addr.match(/·\s*([^（(]+)/) || [])[1] || '商家工作空间';
  $('#shopName').textContent = shop.trim();
  $('#shopAddr').textContent = addr || '还没有收货地址';
  $('#shopContact').textContent = prefs.contact || '—';

  $('#statOrders').textContent = mem ? mem.orders_count : '—';
  $('#statSuppliers').textContent = mem ? mem.suppliers.length : '—';
  $('#statItems').textContent = mem ? mem.items.length : '—';

  const active = tasks.filter((t) => t.status === 'active' || t.status === 'draft');
  $('#taskCount').textContent = tasks.length ? `${active.length} 条在用 / 共 ${tasks.length} 条` : '';
  const mini = $('#taskMini');
  if (!tasks.length) {
    mini.innerHTML = '<p class="muted">还没有周期任务。在对话里说「以后每周五买五百个打包盒」就会生成。</p>';
  } else {
    mini.innerHTML = tasks
      .slice(0, 4)
      .map((t) => {
        const st = statusOf(t.status);
        return `<div class="task-item"><strong>${esc(t.title)}</strong><span>${esc(t.rule ? t.rule.label : '')} · <span class="pill ${st.c}">${esc(st.t)}</span>${t.demand_text ? ' · ' + esc(t.demand_text) : ''}</span></div>`;
      })
      .join('');
  }
}

/* ---------------- 对话 ---------------- */
const ASHU_POSE = {
  idle: { src: '/assets/ashu/ashu-board.webp', label: '在等你说话' },
  thinking: { src: '/assets/ashu/ashu-board.webp', label: '我在理一下' },
  searching: { src: '/assets/ashu/ashu-desk.webp', label: '在比三家' },
  result: { src: '/assets/ashu/ashu-ok.webp', label: '方案好了' },
  paid: { src: '/assets/ashu/ashu-ok.webp', label: '已付好' },
  error: { src: '/assets/ashu/ashu-board.webp', label: '这单没发出去' },
};
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, REDUCED ? 60 : ms));

const thread = $('#thread');
const chatAshu = $('#chatAshu');
const chatState = $('#chatState');

function setState(el, stateName) {
  if (!el) return;
  const pose = ASHU_POSE[stateName] || ASHU_POSE.idle;
  el.dataset.state = stateName;
  const img = el.querySelector('img');
  if (img && img.getAttribute('src') !== pose.src) img.setAttribute('src', pose.src);
  const ring = el.querySelector('.ashu-ring');
  if (ring) ring.style.setProperty('--ring', stateName === 'error' ? '#c7b39a' : stateName === 'paid' || stateName === 'result' ? '#f2b23a' : '#447ac8');
}

function setChatState(stateName) {
  setState(chatAshu, stateName);
  chatState.textContent = (ASHU_POSE[stateName] || ASHU_POSE.idle).label;
}

async function runFlow(text) {
  go('chat');
  const user = document.createElement('div');
  user.className = 'msg user';
  user.innerHTML = '<div class="txt"></div>';
  user.querySelector('.txt').textContent = text;
  thread.appendChild(user);

  const reply = document.createElement('div');
  reply.className = 'msg ashu';
  reply.innerHTML = `<div class="ava"><img src="/assets/ashu/ashu-avatar.webp" alt="" /></div>
    <div class="bubble"><p class="say" data-role="say">我在理一下：要买什么、多少、预算多少。</p></div>`;
  thread.appendChild(reply);
  thread.scrollTop = thread.scrollHeight;

  setChatState('thinking');
  await wait(900);
  reply.querySelector('[data-role="say"]').textContent = '在比三家，包邮的优先。';
  setChatState('searching');
  await wait(1500);
  setChatState('result');
  reply.querySelector('.bubble').innerHTML = `
    <p class="say">三家里最便宜这家，含运费 <b>¥92</b>，比你上次那家少 <b>¥15</b>。</p>
    <div class="plan">
      <div class="plan-top"><div class="plan-name">东莞顺发塑业 <span>· 1000ml 整箱装</span></div><span class="sup-tag">最快到货</span></div>
      <p class="plan-price">¥92.00 <small>含运费</small></p>
      <div class="plan-meta"><span>500 个</span><span>12-07 前到</span><span><b>比最高价省 ¥15</b></span></div>
      <button class="plan-cta" type="button">确认并支付</button>
    </div>
    <div class="chips"><button type="button">预算改 150</button><button type="button">数量改 1000</button><button type="button">换一家</button></div>`;
  thread.scrollTop = thread.scrollHeight;
  await wait(600);
  setChatState('idle');
}

thread.addEventListener('click', async (e) => {
  const cta = e.target.closest('.plan-cta');
  if (!cta) return;
  setChatState('paid');
  await wait(900);
  setChatState('idle');
});

$('#sayInput').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const v = e.target.value.trim();
  if (!v) return;
  e.target.value = '';
  runFlow(v);
});

document.addEventListener('click', (e) => {
  const say = e.target.closest('[data-say]');
  if (say) return runFlow(say.dataset.say);
  const goBtn = e.target.closest('[data-go]');
  if (goBtn && !goBtn.closest('#dock')) go(goBtn.dataset.go);
});

/* ---------------- 订单展开 / 筛选 ---------------- */
document.addEventListener('click', (e) => {
  const card = e.target.closest('.order-card');
  if (!card) return;
  const open = card.classList.toggle('is-open');
  card.setAttribute('aria-expanded', open ? 'true' : 'false');
});

$('.seg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  state.filter = b.dataset.filter;
  $$('.seg button').forEach((x) => x.classList.toggle('is-on', x === b));
  renderOrders();
});

$('#refreshOrders').addEventListener('click', async () => {
  state.data = null;
  await loadData(true);
  renderHome();
  renderOrders();
  renderMe();
});

/* ---------------- 设置 ---------------- */
$('#toggleMotion').addEventListener('click', () => {
  state.motion = !state.motion;
  document.body.dataset.motion = state.motion ? 'on' : 'off';
  $('#motionValue').textContent = state.motion ? '开' : '关';
});

function openLab(on) {
  document.body.dataset.lab = on ? 'on' : 'off';
  $('#scrim').hidden = !on;
}
$('#openLab').addEventListener('click', () => openLab(true));
$('#closeLab').addEventListener('click', () => openLab(false));
$('#scrim').addEventListener('click', () => openLab(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.dataset.lab === 'on') openLab(false);
});

/* ---------------- 状态实验室 ---------------- */
const CAPTION = {
  idle: ['待机', '呼吸 4s 循环，位移 2px。阿数不抢注意力。'],
  thinking: ['理解中', '点头 900ms 循环。文案给出它听到了什么。'],
  searching: ['比价中', '切办公姿态，左右轻推 1.6s 循环。超过 1.5s 换进度文案，不给假百分比。'],
  result: ['出方案', '切确认姿态，托举 420ms 一次。方案卡同时滑入 8px。'],
  paid: ['支付成功', '点赞 620ms + 三片纸屑一次，不循环。胸前的对勾徽章亮一下即止。'],
  error: ['失败', '降饱和 + 下沉 3px，额角冒一滴汗 1.4s。旁边必须给可点的重试。'],
};

$('#labBtns').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-state]');
  if (!btn) return;
  const s = btn.dataset.state;
  $$('#labBtns button').forEach((b) => b.classList.toggle('is-on', b === btn));
  const labAshu = $('#labAshu');
  setState(labAshu, 'idle');
  requestAnimationFrame(() => setState(labAshu, s));
  const [title, text] = CAPTION[s] || CAPTION.idle;
  const cap = $('#labCaption');
  cap.innerHTML = '<b></b>';
  cap.querySelector('b').textContent = title;
  cap.appendChild(document.createTextNode(text));
  setChatState(s);
});

/* ---------------- 启动 ---------------- */
(async () => {
  document.body.dataset.motion = 'on';
  renderHome();
  try {
    await loadData();
  } catch (e) {
    /* 数据加载失败时保留占位，页面仍可切换 */
  }
  renderHome();
  renderOrders();
  renderMe();
  go('home');
})();
