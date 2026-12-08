'use strict';
/* ============================================================
   供应链图谱 · 商家浏览
   列表 → 详情 → 询价。数据来自 GET /api/market，询价写 /api/inquiries。
   ============================================================ */

const marketState = {
  // 进入这一页永远先看到商家浏览（对标电商的那块）；用户在本页内切到品类图谱后，
  // 只在本次页面生命周期内记住，刷新或重新进入都回到商家浏览。
  mode: 'market',
  kind: 'all',
  cat: 'all',
  query: '',
  data: null,
  view: 'feed', // feed | detail
  detail: null,
  scrollTop: 0,
  loading: false,
};

const KIND_CTA = { local: '进店', upstream: '看供给', brand: '看模式' };
const KIND_SHORT = { local: '可下单', upstream: '上游', brand: '下游' };

function mText(v) {
  return esc(String(v == null ? '' : v));
}

function marketPage() {
  return document.getElementById('supplyPage');
}

/* ---------------------------- 模式切换 ---------------------------- */

const SUPPLY_SUBTITLE = {
  market: '按商家与上下游节点浏览，进店看供应能力，直接询价。',
  lens: '品类—品相框架 · 中国现制茶饮供应链。七大类物料先归入品类，再落到门店实际流通的品相。',
};

function setSupplyMode(mode) {
  marketState.mode = mode === 'lens' ? 'lens' : 'market';
  document.querySelectorAll('[data-supply-mode]').forEach((btn) => {
    const on = btn.dataset.supplyMode === marketState.mode;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.classList.toggle('is-on', on);
  });
  const marketRoot = document.getElementById('marketRoot');
  const lensRoot = document.getElementById('supplyBody');
  if (marketRoot) marketRoot.hidden = marketState.mode !== 'market';
  if (lensRoot) lensRoot.hidden = marketState.mode !== 'lens';
  const subtitle = document.getElementById('supplySubtitle');
  if (subtitle) subtitle.textContent = SUPPLY_SUBTITLE[marketState.mode];
  syncSupplyTabSubs();
  if (marketState.mode === 'lens' && lensRoot && !lensRoot.dataset.rendered) loadSupplyChain();
  if (marketState.mode === 'market' && !marketState.data) loadMarket();
}

/** 模式卡上写清楚里面有什么，用户不用点进去才知道 */
function syncSupplyTabSubs() {
  const marketSub = document.getElementById('marketTabSub');
  if (marketSub) {
    marketSub.textContent = marketState.data
      ? `${marketState.data.total} 个节点 · 进店看清单`
      : '卡片流 · 进店看清单与询价';
  }
}

function openSupplyView() {
  // 每次从导航进入都先落在商家浏览：这块是对标电商的浏览模块，不能被上次的选择藏起来
  marketState.mode = 'market';
  setSupplyMode('market');
  if (marketState.data) {
    if (marketState.view === 'detail' && marketState.detail) renderMarketDetail();
    else renderMarketFeed();
  } else {
    loadMarket();
  }
}

/* ---------------------------- 列表 ---------------------------- */

async function loadMarket(force) {
  const root = document.getElementById('marketRoot');
  if (!root) return;
  if (marketState.loading) return;
  if (marketState.data && !force) { renderMarketFeed(); return; }
  marketState.loading = true;
  marketState.view = 'feed';
  root.innerHTML = `<div class="market-skeleton" aria-live="polite">
    <div class="sk-bar"></div>
    <div class="sk-card"></div><div class="sk-card"></div><div class="sk-card"></div>
  </div>`;
  try {
    marketState.data = await api('/api/market');
    syncSupplyTabSubs();
    renderMarketFeed();
  } catch (e) {
    root.innerHTML = `<div class="card list-status" role="alert"><p>商家列表加载失败：${mText(e.message)}</p><button class="ghost-btn" data-market-retry="1">重试</button></div>`;
  } finally {
    marketState.loading = false;
  }
}

function marketFiltersHTML() {
  const d = marketState.data;
  if (!d) return '';
  const kinds = d.kinds
    .map(
      (k) => `<button type="button" class="market-kind${marketState.kind === k.id ? ' is-on' : ''}" role="tab" aria-selected="${marketState.kind === k.id}" data-kind="${mText(k.id)}">
      ${mText(k.label)}<span class="market-kind-count">${k.count}</span>
    </button>`
    )
    .join('');
  const cats = [{ id: 'all', name: '全部品类' }, ...d.categories]
    .map(
      (c) => `<button type="button" class="market-cat${marketState.cat === c.id ? ' is-on' : ''}" data-cat="${mText(c.id)}">${mText(c.name)}${
        c.id === 'all' ? '' : `<span>${c.count}</span>`
      }</button>`
    )
    .join('');
  return `<div class="market-controls">
    <label class="market-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg>
      <span class="supply-sr">搜索商家、品类或品项</span>
      <input id="marketSearch" type="search" value="${mText(marketState.query)}" placeholder="搜商家、品类或品项，如「打包盒」「奶基底」「佳禾」" autocomplete="off" />
      <button type="button" class="market-clear" data-market-clear="1" aria-label="清空搜索"${marketState.query ? '' : ' hidden'}>×</button>
    </label>
    <div class="market-kinds" role="tablist" aria-label="节点类型">${kinds}</div>
    <div class="market-cats" role="group" aria-label="按品类筛选">${cats}</div>
  </div>`;
}

function renderMarketFeed() {
  const root = document.getElementById('marketRoot');
  if (!root || !marketState.data) return;
  marketState.view = 'feed';
  marketState.detail = null;
  root.innerHTML = marketFiltersHTML() + `
    <p class="market-result" role="status" id="marketResult"></p>
    <div class="market-rail-wrap" id="marketRailWrap"></div>
    <div class="market-list" id="marketList"></div>`;
  renderMarketResults();
}

function filteredMerchants() {
  const q = marketState.query.trim().toLowerCase();
  return marketState.data.merchants.filter((m) => {
    if (marketState.kind !== 'all' && m.kind !== marketState.kind) return false;
    if (marketState.cat !== 'all' && !(m.categoryIds || []).includes(marketState.cat)) return false;
    if (q && !String(m.search || '').includes(q)) return false;
    return true;
  });
}

function renderMarketResults() {
  const list = document.getElementById('marketList');
  const result = document.getElementById('marketResult');
  const rail = document.getElementById('marketRailWrap');
  if (!list || !marketState.data) return;

  const rows = filteredMerchants();
  const total = marketState.data.total;
  const filtered = marketState.query.trim() || marketState.kind !== 'all' || marketState.cat !== 'all';
  const kindLabel = (marketState.data.kinds.find((k) => k.id === marketState.kind) || {}).label || '全部节点';
  const catLabel = marketState.cat === 'all' ? '' : (marketState.data.categories.find((c) => c.id === marketState.cat) || {}).name || '';

  if (result) {
    const parts = [filtered ? `筛出 ${rows.length} / ${total} 个节点` : `共 ${total} 个节点`, kindLabel, catLabel].filter(Boolean);
    result.innerHTML = `${mText(parts.join(' · '))}${
      filtered ? '<button type="button" class="market-reset" data-market-reset="1">清除筛选</button>' : ''
    }`;
  }

  if (rail) {
    const locals = marketState.data.merchants.filter((m) => m.kind === 'local');
    rail.innerHTML =
      filtered || !locals.length
        ? ''
        : `<div class="market-rail-head"><strong>本店可下单</strong><span>${locals.length} 家 · 有报价和库存，可直接比价</span></div>
           <div class="market-rail" role="list">${locals.map((m) => railCardHTML(m)).join('')}</div>`;
  }

  list.innerHTML = rows.length
    ? rows.map((m) => merchantCardHTML(m)).join('')
    : `<div class="card list-status market-empty" role="status"><p>没有匹配的商家或节点。换个关键词，或清除筛选看全部 ${total} 个节点。</p><button class="ghost-btn" data-market-reset="1">清除筛选</button></div>`;
}

function railCardHTML(m) {
  const sold = (m.metrics[0] || {}).value || '';
  const lead = (m.metrics[2] || {}).value || '';
  return `<button type="button" class="rail-card" data-open="${mText(m.id)}" role="listitem">
    <span class="mc-avatar" data-kind="${mText(m.kind)}">${mText(m.name.slice(0, 1))}</span>
    <span class="rail-text">
      <strong>${mText(m.name)}</strong>
      <span class="rail-meta">${mText([sold, lead ? lead + ' 发货' : ''].filter(Boolean).join(' · '))}</span>
    </span>
    <span class="rail-cta" aria-hidden="true">进店</span>
  </button>`;
}

function merchantCardHTML(m) {
  return `<article class="mc" data-open="${mText(m.id)}" tabindex="0" role="button" aria-label="${mText(m.name)}，${mText(m.kindLabel)}，${KIND_CTA[m.kind] || '查看'}">
    <span class="mc-avatar" data-kind="${mText(m.kind)}" aria-hidden="true">${mText(m.name.slice(0, 1))}</span>
    <div class="mc-main">
      <div class="mc-head">
        <h3>${mText(m.name)}</h3>
        <span class="mc-badge" data-kind="${mText(m.kind)}">${KIND_SHORT[m.kind] || ''}</span>
      </div>
      <p class="mc-sub">${mText(m.subtitle)}</p>
      <div class="mc-metrics">${(m.metrics || [])
        .map((x) => `<div><span>${mText(x.label)}</span><strong>${mText(x.value)}</strong></div>`)
        .join('')}</div>
      ${(m.tags || []).length ? `<div class="mc-tags">${m.tags.map((t) => `<span>${mText(t)}</span>`).join('')}</div>` : ''}
    </div>
    <span class="mc-side">
      <span class="mc-cta">${KIND_CTA[m.kind] || '查看'}</span>
      <button type="button" class="mc-inquire" data-inquiry="${mText(m.id)}" aria-label="向${mText(m.name)}询价">询价</button>
    </span>
  </article>`;
}

/* ---------------------------- 详情 ---------------------------- */

async function openMarketDetail(id) {
  const page = marketPage();
  if (page) marketState.scrollTop = page.scrollTop;
  marketState.view = 'detail';
  marketState.detailId = id;
  const root = document.getElementById('marketRoot');
  if (!root) return;
  root.innerHTML = `<div class="market-detail" aria-busy="true">
    <div class="md-bar"><button type="button" class="md-back" data-market-back="1">← 返回</button><span class="md-bar-title">节点详情</span></div>
    <div class="market-skeleton"><div class="sk-card"></div><div class="sk-card"></div></div></div>`;
  if (page) page.scrollTop = 0;
  try {
    const d = await api('/api/market/' + encodeURIComponent(id));
    marketState.detail = d;
    renderMarketDetail();
  } catch (e) {
    root.innerHTML = `<div class="market-detail">
      <div class="md-bar"><button type="button" class="md-back" data-market-back="1">← 返回</button><span class="md-bar-title">节点详情</span></div>
      <div class="card list-status" role="alert"><p>详情加载失败：${mText(e.message)}</p><button class="ghost-btn" data-market-retry-detail="${mText(id)}">重试</button></div></div>`;
  }
}

function renderMarketDetail() {
  const root = document.getElementById('marketRoot');
  const d = marketState.detail;
  if (!root || !d) return;
  marketState.view = 'detail';

  const cols = d.capability.columns;
  const head = cols.map((c) => `<th scope="col"${c.num ? ' class="num"' : ''}>${mText(c.label)}</th>`).join('');
  const body = d.capability.rows
    .map((r) => {
      const cells = cols
        .map((c) => {
          const raw = r[c.key];
          const value = raw == null || raw === '' ? '—' : mText(raw);
          const pending = c.key === (cols[0] || {}).key && r.pending ? '<span class="pill amber md-pending">待验证</span>' : '';
          const sub = c.key === (cols[0] || {}).key && r.extra ? `<span class="md-sub">${mText(r.extra)}</span>` : '';
          return `<td data-label="${mText(c.label)}"${c.num ? ' class="num"' : ''}><span class="md-val"><span class="md-value">${value}${pending}</span>${sub}</span></td>`;
        })
        .join('');
      return `<tr>${cells}<td class="md-act"><button type="button" class="md-inquire" data-inquire="${mText(d.id)}" data-item="${mText(r.inquiryItem || '')}">询价</button></td></tr>`;
    })
    .join('');

  const about = d.about.map((a) => `<div><dt>${mText(a.label)}</dt><dd>${mText(a.value)}</dd></div>`).join('');

  root.innerHTML = `<div class="market-detail">
    <div class="md-bar">
      <button type="button" class="md-back" data-market-back="1">← 返回</button>
      <span class="md-bar-title">${mText(d.kindLabel)}</span>
    </div>

    <header class="md-hero">
      <span class="mc-avatar" data-kind="${mText(d.kind)}" aria-hidden="true">${mText(d.name.slice(0, 1))}</span>
      <div class="md-hero-main">
        <h2>${mText(d.name)}</h2>
        <p>${mText(d.subtitle)}</p>
        <div class="mc-tags">${(d.tags || []).map((t) => `<span>${mText(t)}</span>`).join('')}
          <span>收录 ${mText(d.collectedAt)}</span></div>
      </div>
      <button type="button" class="btn primary md-hero-cta" data-inquire="${mText(d.id)}" data-item="${mText(d.inquiry.firstItem)}">一键询价</button>
    </header>

    <dl class="md-about">${about}</dl>

    <section class="md-cap" aria-labelledby="mdCapTitle">
      <div class="md-cap-head">
        <h3 id="mdCapTitle">${mText(d.capability.title)}</h3>
        <span>${d.capability.rows.length} 项</span>
      </div>
      <p class="md-cap-note">${mText(d.capability.note)}</p>
      <div class="md-table-wrap">
        <table class="md-table">
          <caption class="supply-sr">${mText(d.name)}${mText(d.capability.title)}，每行可直接询价</caption>
          <thead><tr>${head}<th scope="col">沟通</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </section>

    <p class="md-notice" role="note">${mText(d.notice)}</p>

    <div class="md-sticky">
      <div class="md-sticky-text"><strong>${mText(d.name)}</strong><span>直接问规格、起订量与报价</span></div>
      <button type="button" class="btn primary" data-inquire="${mText(d.id)}" data-item="${mText(d.inquiry.firstItem)}">一键询价</button>
    </div>
  </div>`;
  const page = marketPage();
  if (page) page.scrollTop = 0;
}

function backToMarket() {
  const page = marketPage();
  const root = document.getElementById('marketRoot');
  if (marketState.data) {
    renderMarketFeed();
    if (page) page.scrollTop = marketState.scrollTop;
  } else {
    loadMarket();
  }
  if (root) root.scrollTop = 0;
}

/* ---------------------------- 询价 ---------------------------- */

function inquiryBubble(i) {
  const time = new Date(i.created_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return `<div class="inq-msg from-owner">
    <div class="inq-bubble">${i.item ? `<span class="inq-item">${mText(i.item)}</span>` : ''}${mText(i.message)}</div>
    <span class="inq-time">${mText(time)} · 已发送</span>
  </div>`;
}

async function openInquiry(merchantId, item) {
  if (!merchantId) return;
  let detail = marketState.detail && marketState.detail.id === merchantId ? marketState.detail : null;
  if (!detail) {
    try {
      detail = await api('/api/market/' + encodeURIComponent(merchantId));
    } catch (e) {
      toast(e.message, true);
      return;
    }
  }
  let prior = [];
  try {
    const r = await api('/api/inquiries?merchant_id=' + encodeURIComponent(merchantId));
    prior = r.inquiries || [];
  } catch (e) {
    prior = [];
  }

  const quick = detail.inquiry.quickQuestions || [];
  const prefill = item ? `请问「${item}」的起订量和含运费报价是多少？` : '';
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-mask inq-mask">
    <div class="modal merchant-inquiry">
      <div class="modal-head">
        <div><h3>询价 · ${mText(detail.name)}</h3><p>${mText(detail.kindLabel)} · 消息只保存在本机，演示环境不会有商家真人回复。</p></div>
        <button class="x-btn" data-inq-close="1" aria-label="关闭询价">×</button>
      </div>
      <div class="inq-thread" id="inqThread">
        ${
          prior.length
            ? `<p class="inq-day">已发送 ${prior.length} 条询价</p>${prior.map(inquiryBubble).join('')}<p class="inq-tip" id="inqTailTip">对方回复会显示在这里（演示环境不会产生回复）。</p>`
            : '<p class="inq-tip" id="inqTailTip">还没有向这家发过询价。写清品项、数量和到货时间，对方报价更准；对方回复会显示在这里（演示环境不会产生回复）。</p>'
        }
      </div>
      <div class="inq-quick" role="group" aria-label="常见问题">${quick
        .map((q) => `<button type="button" class="chip" data-inq-quick="${mText(q)}">${mText(q)}</button>`)
        .join('')}</div>
      <div class="modal-foot inq-compose">
        <label class="supply-sr" for="inqInput">询价内容</label>
        <textarea id="inqInput" rows="2" placeholder="写清品项、数量和到货时间，例如：1000ml 打包盒 500 个，含运费多少？">${mText(prefill)}</textarea>
        <button class="btn primary" id="inqSend">发送询价</button>
      </div>
      <p class="inq-error" id="inqError" role="alert" hidden></p>
    </div>
  </div>`;

  const input = document.getElementById('inqInput');
  const sendBtn = document.getElementById('inqSend');
  const thread = document.getElementById('inqThread');
  const errorEl = document.getElementById('inqError');
  let sending = false;

  root.querySelectorAll('[data-inq-close]').forEach((b) => b.addEventListener('click', closeModal));
  root.querySelectorAll('[data-inq-quick]').forEach((b) =>
    b.addEventListener('click', () => {
      input.value = b.dataset.inqQuick;
      input.focus();
    })
  );
  root.querySelector('.modal-mask').addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-mask')) closeModal();
  });

  const send = async () => {
    const text = input.value.trim();
    if (!text || sending) return;
    sending = true;
    sendBtn.disabled = true;
    sendBtn.textContent = '发送中…';
    if (errorEl) errorEl.hidden = true;
    try {
      const r = await api('/api/inquiries', { method: 'POST', body: { merchant_id: detail.id, message: text, item: item || null } });
      const day = thread.querySelector('.inq-day');
      if (day) day.textContent = `已发送 ${prior.length + 1} 条询价`;
      else thread.insertAdjacentHTML('afterbegin', `<p class="inq-day">已发送 1 条询价</p>`);
      const tailEl = document.getElementById('inqTailTip');
      if (tailEl) {
        tailEl.insertAdjacentHTML('beforebegin', inquiryBubble(r.inquiry));
        tailEl.textContent = '对方回复会显示在这里（演示环境不会产生回复）。';
      } else {
        thread.insertAdjacentHTML('beforeend', inquiryBubble(r.inquiry));
      }
      prior.push(r.inquiry);
      input.value = '';
      thread.scrollTop = thread.scrollHeight;
      input.focus();
      toast('询价已记录，可在本页继续补问');
    } catch (e) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = e.message || '发送失败，请重试。';
      }
    } finally {
      sending = false;
      sendBtn.disabled = false;
      sendBtn.textContent = '发送询价';
    }
  };
  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  setTimeout(() => {
    if (input.value) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, 60);
}

/* ---------------------------- 事件 ---------------------------- */

document.addEventListener('click', (e) => {
  const inSupply = e.target.closest('#view-supply');
  if (!inSupply) return;

  const mode = e.target.closest('[data-supply-mode]');
  if (mode) return setSupplyMode(mode.dataset.supplyMode);

  const kind = e.target.closest('[data-kind]');
  if (kind && kind.classList.contains('market-kind')) {
    marketState.kind = kind.dataset.kind;
    renderMarketFeed();
    return;
  }

  const cat = e.target.closest('[data-cat]');
  if (cat) {
    marketState.cat = cat.dataset.cat;
    renderMarketFeed();
    return;
  }

  if (e.target.closest('[data-market-clear]')) {
    marketState.query = '';
    renderMarketFeed();
    const input = document.getElementById('marketSearch');
    if (input) input.focus();
    return;
  }

  if (e.target.closest('[data-market-reset]')) {
    marketState.kind = 'all';
    marketState.cat = 'all';
    marketState.query = '';
    renderMarketFeed();
    return;
  }

  if (e.target.closest('[data-market-retry]')) return loadMarket(true);

  const retryDetail = e.target.closest('[data-market-retry-detail]');
  if (retryDetail) return openMarketDetail(retryDetail.dataset.marketRetryDetail);

  if (e.target.closest('[data-market-back]')) return backToMarket();

  const inquire = e.target.closest('[data-inquire], [data-inquiry]');
  if (inquire) {
    e.preventDefault();
    e.stopPropagation();
    const id = inquire.dataset.inquire || inquire.dataset.inquiry;
    return openInquiry(id, inquire.dataset.item || '');
  }

  const open = e.target.closest('[data-open]');
  if (open) {
    e.preventDefault();
    return openMarketDetail(open.dataset.open);
  }
});

// 键盘：卡片可 Enter/Space 打开
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const card = e.target.closest && e.target.closest('#marketList .mc');
  if (!card || e.target !== card) return;
  e.preventDefault();
  openMarketDetail(card.dataset.open);
});

// 搜索：输入即筛，重建结果区但不重建输入框
document.addEventListener('input', (e) => {
  if (!e.target || e.target.id !== 'marketSearch') return;
  marketState.query = e.target.value;
  renderMarketResults();
  const clear = document.querySelector('.market-clear');
  if (clear) clear.hidden = !marketState.query;
});

const supplyRefreshBtn = document.getElementById('refreshSupply');
if (supplyRefreshBtn) {
  supplyRefreshBtn.addEventListener('click', () => {
    if (marketState.mode === 'lens') return loadSupplyChain(true);
    if (marketState.view === 'detail' && marketState.detail) return openMarketDetail(marketState.detail.id);
    loadMarket(true);
  });
}
