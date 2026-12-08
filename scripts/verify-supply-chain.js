'use strict';
// 供应链图谱检查：数据完整性 + 渲染逻辑，不发业务请求、不改业务库。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const project = path.join(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(project, 'web', name), 'utf8');
const payload = require('../server/supply-chain').build();
const checks = [];
function check(name, fn) { fn(); checks.push(name); }

/* ------------------------- 1. 数据结构 ------------------------- */
check('七大类、23 个品相、6 种品牌模式、7 条 SKU、5 条库存策略齐备', () => {
  assert.equal(payload.stats.categories, 7);
  assert.equal(payload.stats.forms, 23);
  assert.equal(payload.brandModes.length, 6);
  assert.equal(payload.skus.length, 7);
  assert.equal(payload.inventory.length, 5);
  assert.deepEqual(payload.categories.map((c) => c.name), ['茶基底', '奶基底', '果类原料', '口感颗粒', '糖与甜味', '包材', '设备']);
});

check('每个品相都有供应商与主要服务品牌，没有空行', () => {
  for (const c of payload.categories) {
    assert.ok(c.forms.length > 0, c.name);
    for (const f of c.forms) {
      assert.ok(f.form && f.form.length > 0, c.name + ' 品相名');
      assert.ok(Array.isArray(f.suppliers) && f.suppliers.length > 0, c.name + ' / ' + f.form + ' 缺供应商');
      assert.ok(Array.isArray(f.brands) && f.brands.length > 0, c.name + ' / ' + f.form + ' 缺品牌');
    }
  }
});

check('原文数字与口径原样保留，未被改写', () => {
  const all = JSON.stringify(payload);
  for (const n of ['17%—21%', '35%—45%', '94.16%', '15.93%', '248.29亿元', '17.87%', '49.21亿元', '9.17亿元', '11.2%', '4300亩', '150 km', '6亿杯', '24款', '13+7+14', '5%—8%', '15%—20%', '8%—12%', '3.2%', '7—22元', '2—8元']) {
    assert.ok(all.includes(n), '缺数字 ' + n);
  }
});

check('「待验证」条目在原位标记，未补全也未删除', () => {
  const flagged = [];
  for (const c of payload.categories) for (const f of c.forms) if (f.pending) flagged.push(f.form);
  for (const s of payload.skus) if (s.pending) flagged.push(s.sku);
  for (const l of payload.lossLevels) if (l.pending) flagged.push(l.who);
  assert.equal(flagged.length, 5);
  const all = JSON.stringify(payload);
  assert.ok(all.includes('待验证具体供应商'));
  assert.ok(all.includes('待验证具体单杯克重与采购价'));
  assert.ok(all.includes('待品牌官方口径验证'));
});

/* ------------------------- 2. 渲染逻辑 ------------------------- */
const boxes = {};
const events = {};
const document = {
  getElementById: (id) => boxes[id] || (boxes[id] = { id, innerHTML: '', value: '', dataset: {}, addEventListener() {} }),
  addEventListener: (type, fn) => (events[type] = events[type] || []).push(fn),
  querySelectorAll: () => [],
  querySelector: () => null,
};
const app = source('app.js');
const context = vm.createContext({
  document,
  console,
  api: async () => payload,
  skeletonHTML: (label) => '<div class="skeleton">' + label + '</div>',
});
vm.runInContext(app.slice(0, app.indexOf('async function api(')), context);
vm.runInContext(source('supply-chain.js'), context);
const run = (code) => vm.runInContext(code, context);
const fire = (type, event) => (events[type] || []).forEach((fn) => fn(event));
const formRows = (html) => (html.match(/class="supply-form"/g) || []).length;

(async () => {
  await run('loadSupplyChain()');
  const page = boxes.supplyBody.innerHTML;

  check('图谱页渲染出框架、品类筛选、四个表格区与数据说明', () => {
    for (const t of ['品类—品相框架', '全部品类', '品类 1', '品类 7', '品牌供应链模式对比', '代表性 SKU 与成本结构', '库存与效期管理', '数据说明']) {
      assert.ok(page.includes(t), '缺区块 ' + t);
    }
  });

  check('默认展示全部 23 个品相，并标注待验证', () => {
    const forms = boxes.supplyForms.innerHTML;
    assert.equal(formRows(forms), 23);
    assert.ok(forms.includes('显示 23 / 23 个品相'));
    assert.ok(forms.includes('待验证'));
  });

  check('品类洞察与品相分层说明随对应品类出现', () => {
    const forms = boxes.supplyForms.innerHTML;
    assert.ok(forms.includes('大宗茶过剩与高品质原叶不足并存'));
    assert.ok(forms.includes('鲜奶（真乳、短保）'));
    assert.ok(forms.includes('珍珠 4—6 h、芋圆 6 h'));
  });

  check('按品类筛选只保留该品类品相', () => {
    run("setSupplyCategory('milk')");
    const forms = boxes.supplyForms.innerHTML;
    assert.equal(formRows(forms), 4);
    assert.ok(forms.includes('显示 4 / 4 个品相 · 奶基底'));
    assert.ok(forms.includes('植脂末/粉末油脂'));
    assert.ok(!forms.includes('原叶茶（高品质条索'));
  });

  check('关键词筛选跨供应商与品牌生效', () => {
    run("setSupplyCategory('all')");
    fire('input', { target: { id: 'supplySearch', value: '佳禾' } });
    const forms = boxes.supplyForms.innerHTML;
    assert.equal(formRows(forms), 1);
    assert.ok(forms.includes('植脂末/粉末油脂'));
    assert.ok(forms.includes('显示 1 / 23 个品相'));
  });

  check('无匹配时给出空状态与清除筛选入口', () => {
    fire('input', { target: { id: 'supplySearch', value: '不存在的关键词' } });
    const forms = boxes.supplyForms.innerHTML;
    assert.equal(formRows(forms), 0);
    assert.ok(forms.includes('没有可展示的品相'));
    assert.ok(forms.includes('data-supply-reset'));
  });

  check('清除筛选恢复全部品相与空搜索框', () => {
    fire('click', { target: { closest: (sel) => (sel === '[data-supply-reset]' ? {} : null) } });
    assert.equal(formRows(boxes.supplyForms.innerHTML), 23);
    assert.equal(run('supplyState.query'), '');
  });

  check('内容转义，不把资料里的尖括号当 HTML 注入', () => {
    payload.categories[0].forms[0].form = '<img src=x onerror=alert(1)>';
    run("setSupplyCategory('tea')");
    const forms = boxes.supplyForms.innerHTML;
    assert.ok(forms.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!forms.includes('<img src=x'));
    payload.categories[0].forms[0].form = '原叶茶（高品质条索/单丛/拼配）';
  });

  /* ------------------------- 3. HTTP 契约 ------------------------- */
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
  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'supply-qa-'));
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

    const res = await fetch(base + '/api/supply-chain');
    const body = await res.json();
    check('GET /api/supply-chain 返回完整资料且只读', () => {
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(body.stats.forms, 23);
      assert.equal(body.categories.length, 7);
    });

    const index = await (await fetch(base + '/')).text();
    check('图谱页导航、视图与资源已接入首页', () => {
      assert.ok(index.includes('data-view="supply"'));
      assert.ok(index.includes('id="view-supply"'));
      assert.ok(index.includes('/supply-chain.css'));
      assert.ok(index.includes('/supply-chain.js'));
    });

    for (const asset of ['/supply-chain.js', '/supply-chain.css']) {
      const r = await fetch(base + asset);
      check('静态资源可访问 ' + asset, () => assert.equal(r.status, 200));
    }

    const missing = await fetch(base + '/api/supply-chain', { method: 'POST' });
    check('图谱接口不接受写操作', () => assert.equal(missing.status, 404));
  } finally {
    // 先等子进程真正退出，它仍有工作目录句柄时不放行删除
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
