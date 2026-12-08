'use strict';
// 商家浏览检查：数据结构、渲染与筛选、询价契约。不触碰业务库，HTTP 部分跑在临时副本上。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const project = path.join(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(project, 'web', name), 'utf8');
const market = require('../server/market');
const checks = [];
function check(name, fn) { fn(); checks.push(name); }

/* ------------------------- 1. 数据 ------------------------- */
const listing = market.list();
const summaries = listing.merchants;

check('三类节点齐备：22 家可下单、20 家上游、6 个下游品牌', () => {
  assert.equal(listing.total, 48);
  const byKind = (k) => summaries.filter((m) => m.kind === k).length;
  assert.equal(byKind('local'), 22);
  assert.equal(byKind('upstream'), 20);
  assert.equal(byKind('brand'), 6);
  assert.deepEqual(listing.kinds.map((k) => k.id), ['all', 'local', 'upstream', 'brand']);
});

check('每家节点都有卡片所需的名称、副标题、指标与搜索字段', () => {
  for (const m of summaries) {
    assert.ok(m.id && m.name, 'id/name');
    assert.ok(m.subtitle, m.name + ' 缺副标题');
    assert.ok(Array.isArray(m.metrics) && m.metrics.length >= 2, m.name + ' 指标不足');
    for (const x of m.metrics) assert.ok(x.label && x.value, m.name + ' 指标缺项');
    assert.ok(m.search && m.search.length > m.name.length, m.name + ' 搜索字段过短');
    assert.ok(m.kindLabel);
    assert.match(m.id, /^[A-Za-z0-9_-]+$/); /* 只允许 ASCII，能直接进 URL */
  }
});

check('节点 id 唯一', () => {
  const ids = summaries.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
});

check('可下单供应商的清单带规格、起订量、价格、库存与交期', () => {
  const local = summaries.find((m) => m.kind === 'local');
  const d = market.detail(local.id);
  assert.equal(d.capability.title, '供应能力清单');
  assert.deepEqual(d.capability.columns.map((c) => c.key), ['name', 'spec', 'moq', 'price', 'stock', 'lead']);
  assert.ok(d.capability.rows.length >= 1);
  for (const r of d.capability.rows) {
    assert.match(r.moq, /^\d+ \S+$/);
    assert.match(r.price, /^¥[\d.]+ \/ \S+$/);
    assert.match(r.stock, /^\d+ \S+$/);
    assert.match(r.lead, /^\d+ h$/);
    assert.ok(r.spec && r.spec.length > 0);
    assert.ok(r.inquiryItem && r.inquiryItem.length > 0);
  }
});

check('上游供给方不编造价格与库存，只给品类/品相/品牌/角色', () => {
  const up = summaries.find((m) => m.kind === 'upstream');
  const d = market.detail(up.id);
  assert.deepEqual(d.capability.columns.map((c) => c.key), ['category', 'form', 'brands', 'role']);
  const text = JSON.stringify(d.capability.rows);
  assert.ok(!text.includes('¥'), '上游资料里不应出现价格');
  assert.ok(!/库存/.test(text), '上游资料里不应出现库存');
  assert.match(d.notice, /未接入本店报价链路/);
});

check('下游品牌带供应链画像与代表性 SKU', () => {
  const brand = summaries.find((m) => m.kind === 'brand');
  const d = market.detail(brand.id);
  assert.ok(d.about.some((a) => a.label === '供应链模式'));
  assert.ok(d.capability.rows.length >= 1);
  assert.match(d.notice, /不直接对门店供货/);
});

check('原文里「待验证、没有明确供给方」的品相不会被挂到任何商家名下', () => {
  const forms = summaries
    .filter((m) => m.kind === 'upstream')
    .map((m) => market.detail(m.id))
    .flatMap((d) => d.capability.rows.map((r) => r.form));
  assert.ok(!forms.includes('CTC红茶/浓强型拼配'), '没有明确供应商的品相不能挂到具体商家');
  assert.ok(!forms.includes('珍珠/粉圆'), '没有明确供应商的品相不能挂到具体商家');
});

check('不存在的节点返回空', () => {
  assert.equal(market.detail('nope'), null);
});

/* ------------------------- 2. 渲染 ------------------------- */
const boxes = {};
const events = {};
const document = {
  getElementById: (id) => boxes[id] || (boxes[id] = { id, innerHTML: '', value: '', dataset: {}, classList: { contains: () => false, toggle() {} }, hidden: false, addEventListener() {}, setAttribute() {}, querySelector: () => null, scrollTop: 0, scrollHeight: 0 }),
  addEventListener: (type, fn) => (events[type] = events[type] || []).push(fn),
  querySelectorAll: () => [],
  querySelector: () => null,
};
const session = {};
const context = vm.createContext({
  document,
  sessionStorage: { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = v; } },
  localStorage: { getItem: () => null, setItem() {} },
  console,
  esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  api: async (url, opts) => {
    if (url === '/api/market') return listing;
    const id = url.startsWith('/api/market/') ? decodeURIComponent(url.slice('/api/market/'.length)) : null;
    if (id) return market.detail(id);
    if (url.startsWith('/api/inquiries')) return { inquiries: [] };
    if (opts && opts.method === 'POST') return { inquiry: { id: 'inq_t', created_at: Date.now(), message: 'x', item: null } };
    throw new Error('unexpected ' + url);
  },
  toast() {},
  closeModal() {},
  loadSupplyChain() {},
});
vm.runInContext(source('market.js'), context);
const run = (code) => vm.runInContext(code, context);
const fire = (type, event) => (events[type] || []).forEach((fn) => fn(event));

(async () => {
  await run('openSupplyView()');
  await new Promise((r) => setTimeout(r, 10));

  check('列表默认渲染全部 48 个节点，并带可下单横滑区与筛选条', () => {
    const html = boxes.marketList.innerHTML;
    assert.equal((html.match(/class="mc"/g) || []).length, 48);
    const root = boxes.marketRoot.innerHTML;
    assert.ok(root.includes('market-search'));
    assert.ok(root.includes('data-kind="local"') && root.includes('data-kind="brand"'));
    assert.ok(root.includes('data-cat="milk"'));
  });

  check('按类型筛选：可下单 22 家', () => {
    run("marketState.kind='local'; renderMarketResults()");
    assert.equal((boxes.marketList.innerHTML.match(/class="mc"/g) || []).length, 22);
    run("marketState.kind='upstream'; renderMarketResults()");
    assert.equal((boxes.marketList.innerHTML.match(/class="mc"/g) || []).length, 20);
    run("marketState.kind='all'");
  });

  check('按品类筛选：奶基底同时命中本地与上游', () => {
    run("marketState.cat='milk'; renderMarketResults()");
    const html = boxes.marketList.innerHTML;
    const n = (html.match(/class="mc"/g) || []).length;
    assert.equal(n, listing.categories.find((c) => c.id === 'milk').count);
    run("marketState.cat='all'");
  });

  check('关键词筛选命中供应商名，且没有结果时给空状态', () => {
    fire('input', { target: { id: 'marketSearch', value: '佳禾' } });
    assert.ok((boxes.marketList.innerHTML.match(/class="mc"/g) || []).length >= 1);
    assert.ok(boxes.marketList.innerHTML.includes('佳禾食品'));
    fire('input', { target: { id: 'marketSearch', value: '不存在的东西' } });
    assert.ok(boxes.marketList.innerHTML.includes('没有匹配的商家'));
    fire('input', { target: { id: 'marketSearch', value: '' } });
    assert.equal((boxes.marketList.innerHTML.match(/class="mc"/g) || []).length, 48);
  });

  check('卡片内容转义，名称里的尖括号不进 DOM', () => {
    const evil = { ...summaries[0], name: '<img src=x>', search: 'x' };
    context.evil = evil;
    const html = run('merchantCardHTML(evil)');
    assert.ok(html.includes('&lt;img src=x&gt;'));
    assert.ok(!html.includes('<img src=x'));
  });

  check('详情页渲染清单表、一键询价与来源说明', async () => {
    const local = summaries.find((m) => m.kind === 'local');
    context.localId = local.id;
    await run('openMarketDetail(localId)');
    const html = boxes.marketRoot.innerHTML;
    assert.ok(html.includes('md-hero-cta'), '缺一键询价');
    assert.ok(html.includes('data-market-back'), '缺返回');
    assert.ok(html.includes('供应能力清单'));
    assert.ok(html.includes('最小起订量'));
    assert.ok(html.includes('md-sticky'), '缺移动端底部询价条');
    assert.ok(html.includes('演示商品库'));
  });

  /* ------------------------- 3. HTTP ------------------------- */
  const freePort = () => new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const copyTree = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const item of fs.readdirSync(from, { withFileTypes: true })) {
      const a = path.join(from, item.name);
      const b = path.join(to, item.name);
      if (item.isDirectory()) copyTree(a, b);
      else if (item.isFile()) fs.copyFileSync(a, b);
    }
  };
  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'market-qa-'));
  copyTree(path.join(project, 'server'), path.join(isolated, 'server'));
  copyTree(path.join(project, 'web'), path.join(isolated, 'web'));
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: isolated,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', AI_MODE: 'rules' },
    windowsHide: true,
    stdio: 'pipe',
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try {
        const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) });
        if (r.ok) { ready = true; break; }
      } catch (_) { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(ready, log);

    const listRes = await fetch(base + '/api/market');
    const listBody = await listRes.json();
    check('GET /api/market 返回 48 个节点且不缓存', () => {
      assert.equal(listRes.status, 200);
      assert.equal(listRes.headers.get('cache-control'), 'no-store');
      assert.equal(listBody.merchants.length, 48);
      assert.equal(listBody.kinds.length, 4);
    });

    const localId = summaries.find((m) => m.kind === 'local').id;
    const detailRes = await fetch(base + '/api/market/' + localId);
    const detailBody = await detailRes.json();
    check('GET /api/market/:id 返回该节点供应能力清单', () => {
      assert.equal(detailRes.status, 200);
      assert.equal(detailBody.id, localId);
      assert.ok(detailBody.capability.rows.length >= 1);
      assert.ok(Array.isArray(detailBody.inquiry.quickQuestions));
      assert.ok(detailBody.inquiry.quickQuestions.length >= 3);
    });

    const missing = await fetch(base + '/api/market/nope');
    check('不存在的节点返回 404', () => assert.equal(missing.status, 404));

    const emptyRes = await fetch(base + '/api/inquiries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant_id: localId, message: '   ' }),
    });
    check('空询价被拒绝', () => assert.equal(emptyRes.status, 400));

    const ghostRes = await fetch(base + '/api/inquiries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant_id: 'nope', message: '在吗' }),
    });
    check('向不存在的节点询价返回 404', () => assert.equal(ghostRes.status, 404));

    const okRes = await fetch(base + '/api/inquiries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant_id: localId, message: '1000ml 打包盒 500 个，含运费多少？', item: '1000ml 一次性打包盒 · 带盖' }),
    });
    const okBody = await okRes.json();
    check('询价落盘并返回记录', () => {
      assert.equal(okRes.status, 200);
      assert.ok(okBody.inquiry.id);
      assert.equal(okBody.inquiry.merchant_id, localId);
      assert.equal(okBody.inquiry.status, 'sent');
      assert.ok(okBody.inquiry.created_at > 0);
    });

    const thread = await (await fetch(base + '/api/inquiries?merchant_id=' + localId)).json();
    check('按节点可回放已发送的询价', () => {
      assert.equal(thread.inquiries.length, 1);
      assert.equal(thread.inquiries[0].message, '1000ml 打包盒 500 个，含运费多少？');
    });

    const other = await (await fetch(base + '/api/inquiries?merchant_id=' + summaries.find((m) => m.kind === 'brand').id)).json();
    check('询价按节点隔离，不串号', () => assert.equal(other.inquiries.length, 0));

    const index = await (await fetch(base + '/')).text();
    check('浏览页接入首页：视图容器与资源', () => {
      assert.ok(index.includes('id="marketRoot"'));
      assert.ok(index.includes('data-supply-mode="market"'));
      assert.ok(index.includes('/market.js') && index.includes('/market.css'));
    });

    for (const asset of ['/market.js', '/market.css']) {
      const r = await fetch(base + asset);
      check('静态资源可访问 ' + asset, () => assert.equal(r.status, 200));
    }
  } finally {
    await new Promise((resolve) => {
      server.once('exit', resolve);
      server.kill();
      setTimeout(resolve, 3000);
    });
    fs.rmSync(isolated, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  }

  console.log(JSON.stringify({ ok: true, checks }, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
