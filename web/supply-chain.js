'use strict';
/* ============================================================
   供应链图谱 · 品类—品相
   只读展示 GET /api/supply-chain 的供给侧资料：不报价、不下单。
   ============================================================ */

const supplyState = { category: 'all', query: '' };
let supplyData = null;

const SUPPLY_TABLE_COLS = ['品相', '供应商/供给方', '主要服务品牌', '品类角色'];

function supplyText(v) {
  return esc(String(v == null ? '' : v));
}

function supplyChips(list, cls) {
  return (list || [])
    .map((t) => `<span class="${cls}">${supplyText(t)}</span>`)
    .join('');
}

// 窄屏才显示；表格在横向滚动容器里，先把「可以滑动」说清楚
function supplySwipeHint() {
  return '<p class="supply-swipe-hint">表格较宽，左右滑动可看完整列</p>';
}

function supplyMatch(f, cat, q) {
  if (!q) return true;
  const hay = [f.form, ...(f.suppliers || []), ...(f.brands || []), f.role || '', cat.name, cat.summary || '']
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

/* ---------------------------- 加载 ---------------------------- */

async function loadSupplyChain(force) {
  const box = document.getElementById('supplyBody');
  if (!box) return;
  if (supplyData && !force) {
    renderSupply();
    return;
  }
  box.innerHTML = `<div class="card list-status">${skeletonHTML('正在加载品类—品相资料，请稍候…')}</div>`;
  try {
    supplyData = await api('/api/supply-chain');
    renderSupply();
  } catch (e) {
    box.innerHTML = `<div class="card list-status list-load-error" role="alert"><p>加载失败：${supplyText(e.message)}</p><button class="ghost-btn" id="supplyRetry">重试</button></div>`;
    const retry = document.getElementById('supplyRetry');
    if (retry) retry.addEventListener('click', () => loadSupplyChain(true));
  }
}

/* ---------------------------- 渲染 ---------------------------- */

function renderSupply() {
  const box = document.getElementById('supplyBody');
  if (!box || !supplyData) return;
  const d = supplyData;
  box.innerHTML = [
    supplyFrameworkHTML(d),
    supplyCatsHTML(d),
    supplyFormsPanelHTML(d),
    supplyBrandModesHTML(d),
    supplySkusHTML(d),
    supplyInventoryHTML(d),
    supplySourceHTML(d),
  ].join('');
  renderSupplyForms();
  syncSupplyCatButtons();
  box.dataset.rendered = 'true';
}

function supplyFrameworkHTML(d) {
  const metrics = d.framework.metrics
    .map((m) => `<div class="supply-metric"><span>${supplyText(m.label)}</span><strong>${supplyText(m.value)}</strong></div>`)
    .join('');
  const s = d.stats;
  const stats = [
    `${s.categories} 大类`,
    `${s.forms} 个品相`,
    `${s.suppliers} 个供应商/供给方`,
    `${s.brands} 种供应链模式`,
  ]
    .map((t) => `<span>${supplyText(t)}</span>`)
    .join('');
  return `<section class="card supply-framework" aria-labelledby="supplyFrameworkTitle">
    <div class="card-head"><div class="card-title" id="supplyFrameworkTitle">品类—品相框架</div><span class="card-hint">品相决定供应商分层与门店成本结构</span></div>
    <div class="card-body">
      <p class="supply-lead">${supplyText(d.framework.intro)}</p>
      <div class="supply-metrics">${metrics}</div>
      <p class="supply-note">${supplyText(d.framework.sullivan)}</p>
      <p class="supply-stats">${stats}</p>
    </div>
  </section>`;
}

function supplyCatsHTML(d) {
  const on = (id) => (supplyState.category === id ? ' is-on' : '');
  const pressed = (id) => (supplyState.category === id ? 'true' : 'false');
  const all = `<button type="button" class="supply-cat${on('all')}" data-cat="all" aria-pressed="${pressed('all')}">
      <span class="supply-cat-no">全部</span>
      <strong>全部品类</strong>
      <span class="supply-cat-meta">${d.stats.forms} 个品相</span>
    </button>`;
  const items = d.categories
    .map(
      (c) => `<button type="button" class="supply-cat${on(c.id)}" data-cat="${supplyText(c.id)}" aria-pressed="${pressed(c.id)}">
      <span class="supply-cat-no">品类 ${c.no}</span>
      <strong>${supplyText(c.name)}</strong>
      <span class="supply-cat-meta">${c.forms.length} 个品相 · ${supplyText(c.summary || '')}</span>
    </button>`
    )
    .join('');
  return `<div class="supply-cats" role="group" aria-label="按品类筛选">${all}${items}</div>`;
}

function supplyFormsPanelHTML() {
  return `<section class="card supply-panel" aria-labelledby="supplyFormsTitle">
    <div class="card-head"><div class="card-title" id="supplyFormsTitle">品相与供应商</div><span class="card-hint">先定品类，再确认品相等级</span></div>
    <div class="card-body">
      <div class="supply-toolbar">
        <label class="supply-search">
          <span class="supply-sr">筛选品相、供应商或品牌</span>
          <input type="search" id="supplySearch" value="${supplyText(supplyState.query)}" placeholder="筛选品相 / 供应商 / 品牌，如「鲜奶」「佳禾」" autocomplete="off" />
        </label>
      </div>
      <div id="supplyForms"></div>
    </div>
  </section>`;
}

function renderSupplyForms() {
  const host = document.getElementById('supplyForms');
  if (!host || !supplyData) return;
  host.innerHTML = supplyFormsInnerHTML(supplyData);
}

function supplyFormsInnerHTML(d) {
  const q = supplyState.query.trim().toLowerCase();
  const wanted = d.categories.filter((c) => supplyState.category === 'all' || c.id === supplyState.category);
  const scope = supplyState.category === 'all' ? '全部品类' : (wanted[0] || {}).name || '当前品类';
  let total = 0;
  let shown = 0;
  const blocks = [];

  for (const c of wanted) {
    total += c.forms.length;
    const rows = c.forms.filter((f) => supplyMatch(f, c, q));
    shown += rows.length;
    if (!rows.length) continue;

    const body = rows
      .map(
        (f) => `<tr>
        <th scope="row" class="supply-form">${supplyText(f.form)}${f.pending ? '<span class="pill amber supply-pending">待验证</span>' : ''}</th>
        <td><div class="supply-chips">${supplyChips(f.suppliers, 'sup-chip') || '<span class="supply-none">—</span>'}</div></td>
        <td><div class="supply-chips">${supplyChips(f.brands, 'brand-chip') || '<span class="supply-none">—</span>'}</div></td>
        <td class="supply-role">${f.role ? supplyText(f.role) : '<span class="supply-none">—</span>'}</td>
      </tr>`
      )
      .join('');

    const notes = [];
    if (c.insight) notes.push(`<p class="supply-inline-note"><b>品类洞察</b>${supplyText(c.insight)}</p>`);
    if (c.formNote) notes.push(`<p class="supply-inline-note"><b>${supplyText(c.formNote.label)}</b>${supplyText(c.formNote.text)}</p>`);

    blocks.push(`<tbody>
      <tr class="supply-group"><th colspan="4" scope="colgroup">
        <span class="supply-group-no">品类 ${c.no}</span><strong>${supplyText(c.name)}</strong><span class="supply-group-meta">${rows.length} / ${c.forms.length} 个品相</span>
      </th></tr>
      ${body}
      ${notes.length ? `<tr class="supply-group-note"><td colspan="4">${notes.join('')}</td></tr>` : ''}
    </tbody>`);
  }

  const count = `<p class="supply-count" role="status">显示 ${shown} / ${total} 个品相 · ${supplyText(scope)}${q ? ` · 关键词「${supplyText(supplyState.query.trim())}」` : ''}</p>`;

  if (!shown) {
    return `${count}<div class="list-status supply-empty" role="status"><p>这个筛选条件下没有可展示的品相。换一个品类或关键词，或清除筛选查看全部。</p><button class="ghost-btn" data-supply-reset="1">清除筛选</button></div>`;
  }

  const head = SUPPLY_TABLE_COLS.map((c) => `<th scope="col">${c}</th>`).join('');
  return `${count}
    ${supplySwipeHint()}
    <div class="supply-table-wrap">
      <table class="supply-table">
        <caption class="supply-sr">品类—品相对应关系，含供应商、主要服务品牌与品类角色</caption>
        <thead><tr>${head}</tr></thead>
        ${blocks.join('')}
      </table>
    </div>`;
}

function supplyBrandModesHTML(d) {
  const rows = d.brandModes
    .map(
      (b) => `<tr>
      <th scope="row" class="supply-brand">${supplyText(b.brand)}</th>
      <td><span class="pill blue">${supplyText(b.mode)}</span></td>
      <td>${supplyText(b.depth)}</td>
      <td>${supplyText(b.strategy)}</td>
      <td class="supply-data">${supplyText(b.data)}</td>
    </tr>`
    )
    .join('');
  return `<section class="card supply-panel" aria-labelledby="supplyBrandTitle">
    <div class="card-head"><div class="card-title" id="supplyBrandTitle">品牌供应链模式对比</div><span class="card-hint">按品类—品相控制深度重排</span></div>
    <div class="card-body">
      ${supplySwipeHint()}
      <div class="supply-table-wrap">
        <table class="supply-table">
          <caption class="supply-sr">六个品牌的供应链模式、品类控制深度、品相策略与关键数据</caption>
          <thead><tr><th scope="col">品牌</th><th scope="col">供应链模式</th><th scope="col">品类控制深度</th><th scope="col">品相策略</th><th scope="col">关键数据</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="supply-callout"><b>模式本质</b>${supplyText(d.modeNote)}</p>
    </div>
  </section>`;
}

function supplySkusHTML(d) {
  const rows = d.skus
    .map(
      (s) => `<tr>
      <th scope="row" class="supply-brand">${supplyText(s.brand)}</th>
      <td class="supply-sku">${supplyText(s.sku)}</td>
      <td><span class="pill gray">${supplyText(s.category)}</span></td>
      <td>${supplyText(s.forms)}</td>
      <td class="supply-data">${supplyText(s.cost)}${s.pending ? '<span class="pill amber supply-pending">待验证</span>' : ''}</td>
    </tr>`
    )
    .join('');
  return `<section class="card supply-panel" aria-labelledby="supplySkuTitle">
    <div class="card-head"><div class="card-title" id="supplySkuTitle">代表性 SKU 与成本结构</div><span class="card-hint">单杯成本以品牌实际 BOM 为准</span></div>
    <div class="card-body">
      ${supplySwipeHint()}
      <div class="supply-table-wrap">
        <table class="supply-table">
          <caption class="supply-sr">代表性商品的核心品相组合与成本结构估算</caption>
          <thead><tr><th scope="col">品牌</th><th scope="col">代表性 SKU</th><th scope="col">品类</th><th scope="col">核心品相组合</th><th scope="col">成本结构估算</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="supply-callout"><b>成本框架</b>${supplyText(d.costFrame)}</p>
    </div>
  </section>`;
}

function supplyInventoryHTML(d) {
  const rows = d.inventory
    .map(
      (r) => `<tr>
      <th scope="row" class="supply-brand">${supplyText(r.category)}</th>
      <td>${supplyText(r.form)}</td>
      <td>${supplyText(r.shelf)}</td>
      <td class="supply-loss-cell">${supplyText(r.loss)}</td>
      <td>${supplyText(r.points)}</td>
    </tr>`
    )
    .join('');
  const levels = d.lossLevels
    .map(
      (l) => `<div class="supply-level">
      <dt>${supplyText(l.who)}${l.pending ? '<span class="pill amber supply-pending">待验证</span>' : ''}</dt>
      <dd><strong>${supplyText(l.value)}</strong><span>${supplyText(l.note)}</span></dd>
    </div>`
    )
    .join('');
  return `<section class="card supply-panel" aria-labelledby="supplyStockTitle">
    <div class="card-head"><div class="card-title" id="supplyStockTitle">库存与效期管理</div><span class="card-hint">品类—品相驱动的差异化管理</span></div>
    <div class="card-body">
      ${supplySwipeHint()}
      <div class="supply-table-wrap">
        <table class="supply-table">
          <caption class="supply-sr">按品类与品相的典型效期、报损率与管理要点</caption>
          <thead><tr><th scope="col">品类</th><th scope="col">品相</th><th scope="col">典型效期/周转</th><th scope="col">报损率参考</th><th scope="col">管理要点</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <dl class="supply-levels">${levels}</dl>
      <p class="supply-callout"><b>短保周转</b>${supplyText(d.shortShelfNote)}</p>
    </div>
  </section>`;
}

function supplySourceHTML(d) {
  const pending = [];
  for (const c of d.categories) {
    for (const f of c.forms) if (f.pending) pending.push(`${c.name} · ${f.form}`);
  }
  for (const s of d.skus) if (s.pending) pending.push(`${s.brand} · ${s.sku}`);
  for (const l of d.lossLevels) if (l.pending) pending.push(l.who);
  const list = pending.length
    ? `<ul class="supply-pending-list">${pending.map((t) => `<li>${supplyText(t)}</li>`).join('')}</ul>`
    : '';
  return `<footer class="supply-source" aria-labelledby="supplySourceTitle">
    <h3 id="supplySourceTitle">数据说明</h3>
    <p>${supplyText(d.dataNote)}</p>
    ${list ? `<p class="supply-source-sub">标注「待验证」的条目</p>${list}` : ''}
  </footer>`;
}

/* ---------------------------- 交互 ---------------------------- */

function syncSupplyCatButtons() {
  document.querySelectorAll('.supply-cat').forEach((btn) => {
    const on = btn.dataset.cat === supplyState.category;
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function setSupplyCategory(id) {
  supplyState.category = id;
  syncSupplyCatButtons();
  renderSupplyForms();
}

document.addEventListener('click', (e) => {
  const cat = e.target.closest('.supply-cat');
  if (cat && cat.dataset.cat) {
    setSupplyCategory(cat.dataset.cat);
    return;
  }
  if (e.target.closest('[data-supply-reset]')) {
    supplyState.category = 'all';
    supplyState.query = '';
    const input = document.getElementById('supplySearch');
    if (input) input.value = '';
    syncSupplyCatButtons();
    renderSupplyForms();
  }
});

// One delegated listener: the search input is rebuilt only with the panel, not on filtering.
document.addEventListener('input', (e) => {
  if (!e.target || e.target.id !== 'supplySearch') return;
  supplyState.query = e.target.value;
  renderSupplyForms();
});

// 刷新按钮由 market.js 统一接管（商家浏览与品类图谱共用）
