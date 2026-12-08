'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yuan = (n) => '¥' + (Math.round(Number(n) * 1000) / 1000);

  const KEYS = ['q', 'category', 'region', 'min_price', 'max_price', 'max_moq', 'min_rating', 'sort', 'store'];
  const state = { q: '', category: '', region: '', min_price: '', max_price: '', max_moq: '', min_rating: '', sort: 'price_asc', store: '' };

  // 从 URL 恢复筛选（刷新 / 分享 / 返回都能还原）
  const init = new URLSearchParams(location.search);
  for (const k of KEYS) if (init.has(k)) state[k] = init.get(k) || '';

  function syncUrl() {
    const p = new URLSearchParams();
    for (const k of KEYS) if (state[k]) p.set(k, state[k]);
    const qs = p.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
  }

  async function api(path, opts) {
    const r = await fetch(path, {
      method: opts && opts.body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const v = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(v.message || v.error || '请求失败');
    return v;
  }

  function query() {
    const p = new URLSearchParams();
    for (const k of KEYS) {
      if (k === 'store') continue;
      if (state[k] !== '' && state[k] != null) p.set(k, state[k]);
    }
    return p.toString();
  }

  /* ---------------- 加载 ---------------- */

  async function load() {
    syncUrl();
    if (state.store) return loadStore();
    $('storehead').hidden = true;
    $('filters').hidden = false;
    $('hint').textContent = '正在加载商品…';
    try {
      const data = await api('/api/products?' + query());
      renderFilters(data);
      renderGrid(data.items, '');
      const filterOn = ['category', 'region', 'min_price', 'max_price', 'max_moq', 'min_rating'].some((k) => state[k]);
      $('hint').textContent = `共 ${data.total} 件商品 · 显示 ${data.returned} 件` + (filterOn ? ' · 已有筛选条件' : '') + ' · 价格与库存来自演示商品库';
    } catch (e) {
      $('hint').textContent = e.message;
      $('grid').replaceChildren();
    }
  }

  async function loadStore() {
    $('storehead').hidden = false;
    $('filters').hidden = true;
    $('hint').textContent = '正在加载店铺…';
    try {
      const d = await api('/api/stores/' + encodeURIComponent(state.store));
      const s = d.supplier;
      const head = $('storehead');
      head.innerHTML = `
        <div class="rowline" style="justify-content:space-between">
          <h2>${esc(s.name)}</h2>
          <button class="chip" id="backMarket" type="button">← 返回市场</button>
        </div>
        <p class="sub">${esc(s.region || s.city)} · ${esc(s.category || '')} · ${esc(s.description || '')}</p>
        <div class="grid2">
          <div><b>综合评分</b><span class="star">★ ${esc(s.rating)}</span></div>
          <div><b>成交单数</b><span>${esc(s.deals)}</span></div>
          <div><b>在售商品</b><span>${esc(d.stats.products)} 件</span></div>
          <div><b>最低单价</b><span>${esc(d.stats.min_price_text)}</span></div>
          <div><b>成立年份</b><span>${esc(s.established || '—')}</span></div>
          <div><b>营业时间</b><span>${esc(s.business_hours || '—')}</span></div>
          <div><b>联系人</b><span>${esc(s.contact ? s.contact.person + ' · ' + s.contact.phone : '—')}</span></div>
          <div><b>微信</b><span>${esc(s.contact ? s.contact.wechat : '—')}</span></div>
        </div>
        <div class="rowline"><b style="font-size:12px;color:#63758e">资质</b>${tags(s.qualifications)}</div>
        <div class="rowline"><b style="font-size:12px;color:#63758e">认证</b>${tags(s.certifications, 'cert')}</div>`;
      $('backMarket').onclick = () => { state.store = ''; load(); };
      renderGrid(d.items, state.store);
      $('hint').textContent = `店铺内 ${d.items.length} 件商品 · 可直接下单`;
    } catch (e) {
      $('hint').textContent = e.message;
      $('grid').replaceChildren();
    }
  }

  /* ---------------- 渲染 ---------------- */

  function tags(list, cls) {
    return (list || []).map((t) => `<span class="tag ${cls || ''}">${esc(t)}</span>`).join('') || '<span class="note">—</span>';
  }

  function chip(label, active, onClick, count) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (active ? ' on' : '');
    b.innerHTML = esc(label) + (count != null ? `<span class="n">${count}</span>` : '');
    b.onclick = onClick;
    return b;
  }

  function renderFilters(data) {
    const catRow = $('catRow'); catRow.replaceChildren();
    const cats = data.facets.categories || [];
    const totalCount = cats.reduce((n, c) => n + c.count, 0);
    catRow.append(chip('全部', !state.category, () => { state.category = ''; load(); }, totalCount));
    for (const c of cats) catRow.append(chip(c.name, state.category === c.name, () => { state.category = c.name; load(); }, c.count));

    const sortRow = $('sortRow'); sortRow.replaceChildren();
    const sorts = [['price_asc', '价格从低到高'], ['rating_desc', '供应商评分优先'], ['moq_asc', '起订量最低'], ['lead_asc', '交期最短'], ['price_desc', '价格从高到低']];
    for (const [id, label] of sorts) sortRow.append(chip(label, state.sort === id, () => { state.sort = id; load(); }));

    const extra = $('extraRow'); extra.replaceChildren();
    const regions = (data.facets.regions || []).slice(0, 8);
    if (regions.length) {
      extra.append(chip('全部地区', !state.region, () => { state.region = ''; load(); }));
      for (const r of regions) extra.append(chip(r.name, state.region === r.name, () => { state.region = r.name; load(); }, r.count));
    }
    const bandMap = { lt1: ['', '1'], '1to10': ['1', '10'], '10to100': ['10', '100'], gt100: ['100', ''] };
    for (const b of data.facets.price_bands || []) {
      if (!b.count) continue;
      const [lo, hi] = bandMap[b.id] || ['', ''];
      const active = String(state.min_price) === lo && String(state.max_price) === hi && (lo || hi);
      extra.append(chip(b.label, active, () => {
        if (active) { state.min_price = ''; state.max_price = ''; } else { state.min_price = lo; state.max_price = hi; }
        load();
      }, b.count));
    }
    extra.append(chip('4.5 分以上', String(state.min_rating) === '4.5', () => {
      state.min_rating = state.min_rating === '4.5' ? '' : '4.5'; load();
    }));
    extra.append(chip('起订量 ≤ 500', String(state.max_moq) === '500', () => {
      state.max_moq = state.max_moq === '500' ? '' : '500'; load();
    }));

    // 清空全部筛选（只清筛选，不清关键词与店铺）
    const hasFilter = ['category', 'region', 'min_price', 'max_price', 'max_moq', 'min_rating'].some((k) => state[k]);
    if (hasFilter) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'clearall';
      clear.textContent = '清空筛选';
      clear.onclick = () => {
        for (const k of ['category', 'region', 'min_price', 'max_price', 'max_moq', 'min_rating']) state[k] = '';
        load();
      };
      extra.append(clear);
    }
  }

  function renderGrid(items, storeId) {
    const grid = $('grid'); grid.replaceChildren();
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '没有匹配的商品，换个关键词或清空筛选试试。';
      grid.append(p);
      return;
    }
    for (const p of items) {
      const card = document.createElement('article');
      card.className = 'card';
      card.innerHTML = `
        <h3>${esc(p.name)}</h3>
        <div class="spec">${esc(p.spec)} · ${esc(p.category)}</div>
        <div class="price">${esc(yuan(p.price_per_unit))}<small> /${esc(p.base_unit)}</small></div>
        <div class="meta"><span>起订 ${esc(p.moq_text)}</span><span>交期 ${esc(p.lead_text)}</span><span>库存 ${esc(p.stock_text)}</span></div>
        <div class="sup"><span class="star">★ ${esc(p.supplier.rating)}</span><span>${esc(p.supplier.name)}</span><span>· ${esc(p.supplier.region || p.supplier.city)}</span></div>`;
      card.onclick = () => openDetail(p.id);
      grid.append(card);
    }
  }

  /* ---------------- 详情抽屉 ---------------- */

  function lockScroll(lock) {
    document.body.style.overflow = lock ? 'hidden' : '';
  }

  async function openDetail(id) {
    const box = $('detail');
    const body = $('detailBody');
    box.hidden = false;
    lockScroll(true);
    body.innerHTML = '<p class="hint">正在读取商品详情…</p>';
    try {
      const d = await api('/api/products/' + encodeURIComponent(id));
      const p = d.product, s = d.supplier, c = d.compare;
      const ladder = (p.ladder || []).map((x) => `<tr><td>${x.qty} ${esc(p.base_unit)}</td><td>${esc(x.unit_total_text)}</td><td>${esc(x.total_text)}</td><td>${x.freight === 0 ? '包邮' : '¥' + x.freight}</td></tr>`).join('');
      const rows = (c.rows || []).map((r) => {
        const best = r.sku_id === c.recommendation.sku_id;
        return `<tr class="${best ? 'best' : ''}"><td>${esc(r.supplier.name)}${best ? ' <span class="tag">推荐</span>' : ''}</td><td>${esc(r.spec)}</td><td>${esc(r.unit_text)}</td><td>${esc(r.freight_text)}</td><td>${esc(r.moq)} ${esc(r.base_unit)}</td><td>${esc(r.supplier.rating)}</td><td>${esc(r.score)}</td></tr>`;
      }).join('');

      body.innerHTML = `
        <button class="close" id="close2" type="button" aria-label="关闭">×</button>
        <h2>${esc(p.name)}</h2>
        <div class="spec">${esc(p.spec)} · ${esc(p.category)}</div>
        <div class="big">${esc(yuan(p.price_per_unit))}<small style="font-size:13px;color:#63758e"> /${esc(p.base_unit)}</small></div>
        <div class="kv">
          <div><b>起订量</b><span>${esc(p.moq_text)}</span></div>
          <div><b>交期</b><span>${esc(p.lead_text)}</span></div>
          <div><b>库存</b><span>${esc(p.stock_text)}</span></div>
          <div><b>运费</b><span>${esc(p.freight_text)}</span></div>
        </div>
        <h3>供应商</h3>
        <div class="kv">
          <div><b>店铺</b><span>${esc(s.name)}</span></div>
          <div><b>地区</b><span>${esc(s.region || s.city)}</span></div>
          <div><b>评分</b><span class="star">★ ${esc(s.rating)} · ${esc(s.deals)} 单</span></div>
          <div><b>成立年份</b><span>${esc(s.established || '—')}</span></div>
          <div><b>联系人</b><span>${esc(s.contact ? s.contact.person + ' ' + s.contact.phone : '—')}</span></div>
          <div><b>微信</b><span>${esc(s.contact ? s.contact.wechat : '—')}</span></div>
        </div>
        <div class="rowline"><b style="font-size:12px;color:#63758e">资质</b>${tags(s.qualifications)}</div>
        <div class="rowline"><b style="font-size:12px;color:#63758e">认证</b>${tags(s.certifications, 'cert')}</div>
        <p class="note">${esc(s.description)}</p>

        <h3>阶梯价参考</h3>
        <table><thead><tr><th>采购量</th><th>含运费单价</th><th>合计</th><th>运费</th></tr></thead><tbody>${ladder}</tbody></table>

        <h3>智能比价 · ${esc(c.scope_label)}（${c.compared} 个候选）</h3>
        <table><thead><tr><th>供应商</th><th>规格</th><th>含运费单价</th><th>运费</th><th>起订量</th><th>评分</th><th>性价比</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="note">推荐：<b>${esc(c.recommendation.supplier.name)}</b> — ${esc((c.recommendation_reason || []).join('、'))}。${esc(c.note)}</p>

        <div class="qtyrow">
          <label for="qtyInput">采购数量</label>
          <input id="qtyInput" type="number" min="${esc(p.moq)}" step="1" value="${esc(p.moq)}" inputmode="numeric">
          <span class="note">${esc(p.base_unit)} · 最少 ${esc(p.moq)}</span>
        </div>
        <div class="actions">
          <button class="btn" id="buyNow" type="button">立即采购</button>
          <button class="btn ghost" id="goStore" type="button">进店看看</button>
          <button class="btn ghost" id="close3" type="button">关闭</button>
        </div>
        <p class="note">采购会进入订单审核页，金额由服务端重新计算；支付为本地模拟，不产生真实资金交易。</p>`;

      $('close2').onclick = closeDetail;
      $('close3').onclick = closeDetail;
      $('goStore').onclick = () => { closeDetail(); state.store = s.id; load(); };
      $('buyNow').onclick = async () => {
        const btn = $('buyNow');
        const qty = Math.max(p.moq, Number($('qtyInput').value) || p.moq);
        btn.disabled = true;
        btn.textContent = '正在创建订单…';
        try {
          const ss = await api('/api/session', { body: {} });
          const created = await api('/api/orders', {
            body: { session_id: ss.session_id, items: [{ sku_id: p.id, qty, qty_unit: p.base_unit }] },
          });
          location.href = '/order-review.html?order_id=' + encodeURIComponent(created.order.id) + '&from=shop';
        } catch (e) {
          btn.disabled = false;
          btn.textContent = '立即采购';
          alert(e.message);
        }
      };
    } catch (e) {
      body.innerHTML = '<p class="hint">' + esc(e.message) + '</p>';
    }
  }

  function closeDetail() {
    $('detail').hidden = true;
    lockScroll(false);
    window.__payPoll = 0;
  }

  /* ---------------- 事件 ---------------- */

  $('searchBtn').onclick = () => { state.q = $('q').value.trim(); state.store = ''; load(); };
  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { state.q = $('q').value.trim(); state.store = ''; load(); }
    if (e.key === 'Escape') { $('q').value = ''; state.q = ''; load(); }
  });
  $('closeDetail').onclick = closeDetail;
  $('detail').addEventListener('click', (e) => { if (e.target === $('detail')) closeDetail(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('detail').hidden) closeDetail();
  });

  // 初始化：回填搜索框
  if (state.q) $('q').value = state.q;
  load();
})();
