'use strict';
// 小程序端检查：工程结构 / AXML 约束 / 与同一套 Node 服务的接口契约。
// 说明：这里不能运行支付宝小程序运行时，所以验证分三层——
//   1) 工程完整性（app.json、页面四件套、JSON 可解析）
//   2) 静态约束（AXML 不支持函数调用、页面必须 Page()）
//   3) 接口契约（按小程序实际调用顺序打一遍真实服务，字段与状态都要对得上）
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { execFileSync, spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const project = path.join(__dirname, '..');
const mini = path.join(project, 'miniapp');
const checks = [];

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/* ---------------- 1. 工程结构 ---------------- */
const app = readJson(path.join(mini, 'app.json'));
checks.push(['app.json 可解析', !!app]);
checks.push(['声明了 4 个 tab', (app.tabBar.items || []).length === 4, (app.tabBar.items || []).map((x) => x.name).join('/')]);
for (const p of app.pages) {
  const base = path.join(mini, p);
  const exists = ['.js', '.axml', '.json'].every((ext) => fs.existsSync(base + ext));
  checks.push([`页面四件套存在 ${p}`, exists]);
}
for (const item of app.tabBar.items) {
  checks.push([`tab 页面在 pages 里 ${item.name}`, app.pages.includes(item.pagePath)]);
}
const pageDirs = fs.readdirSync(path.join(mini, 'pages'), { withFileTypes: true }).filter((d) => d.isDirectory());
checks.push(['页面目录数 = 声明数', pageDirs.length === app.pages.length, `${pageDirs.length}/${app.pages.length}`]);

/* ---------------- 2. 静态约束 ---------------- */
const allFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else allFiles.push(p);
  }
})(mini);

for (const f of allFiles.filter((x) => x.endsWith('.js'))) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    checks.push([`JS 语法 ${path.relative(mini, f)}`, false, String(e.stderr || e.message).slice(0, 120)]);
  }
}
checks.push(['全部 JS 通过语法检查', !checks.some(([n]) => n.startsWith('JS 语法'))]);

for (const f of allFiles.filter((x) => x.endsWith('.json'))) {
  let ok = true;
  try { readJson(f); } catch (e) { ok = false; }
  checks.push([`JSON 可解析 ${path.relative(mini, f)}`, ok]);
}

const pageJs = allFiles.filter((f) => f.endsWith('.js') && f.includes(`${path.sep}pages${path.sep}`));
checks.push(['每个页面都调用 Page()', pageJs.every((f) => /Page\(\{/.test(fs.readFileSync(f, 'utf8')))]);

const axml = allFiles.filter((f) => f.endsWith('.axml'));
const callPattern = /\{\{[a-zA-Z_$][\w$]*\(/;
const bad = axml.filter((f) => callPattern.test(fs.readFileSync(f, 'utf8')));
checks.push(['AXML 没有函数调用表达式（支付宝模板不支持）', bad.length === 0, bad.map((f) => path.relative(mini, f)).join(',')]);

const bomFiles = allFiles.filter((f) => {
  const b = fs.readFileSync(f);
  return b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
});
checks.push(['文件不带 UTF-8 BOM', bomFiles.length === 0, bomFiles.map((f) => path.relative(mini, f)).join(',')]);

/* ---------------- 3. 接口契约 ---------------- */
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

(async () => {
  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-qa-'));
  copyTree(path.join(project, 'server'), path.join(isolated, 'server'));
  copyTree(path.join(project, 'web'), path.join(isolated, 'web'));
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: isolated,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', AI_MODE: 'rules', DEMO_ALLOW_SIMULATE: '1' },
    windowsHide: true,
    stdio: 'pipe',
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));

  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    return { status: res.status, data };
  };

  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try {
        const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) });
        if (r.ok) { ready = true; break; }
      } catch (_) { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(ready, log);

    // 首页：bootstrap / orders / tasks
    const boot = await call('GET', '/api/bootstrap');
    checks.push(['GET /api/bootstrap 有 provider 与 prefs', !!(boot.data.provider && boot.data.prefs)]);
    const orders0 = await call('GET', '/api/orders');
    const tasks0 = await call('GET', '/api/tasks');
    checks.push(['GET /api/orders 返回数组', Array.isArray(orders0.data.orders)]);
    checks.push(['GET /api/tasks 返回数组', Array.isArray(tasks0.data.tasks)]);

    // 对话：建会话 → 发一句话 → 拿候选
    const session = await call('POST', '/api/session', {});
    checks.push(['POST /api/session 返回 session_id', !!session.data.session_id]);
    const chat = await call('POST', '/api/chat', { session_id: session.data.session_id, text: '买 500 个 1000ml 打包盒，含运费两百以内' });
    const cands = chat.data.draft && chat.data.draft.candidates && chat.data.draft.candidates.available;
    checks.push(['POST /api/chat 返回候选', Array.isArray(cands) && cands.length > 0, cands && cands.length]);
    const first = (cands || [])[0] || {};
    checks.push(['候选含小程序用到的字段', !!(first.sku_id && first.name && typeof first.total === 'number' && first.supplier && first.supplier.name && first.eta_text)]);

    // 下单 → 确认 → 模拟支付
    const created = await call('POST', '/api/orders', { session_id: session.data.session_id, sku_id: first.sku_id });
    checks.push(['POST /api/orders 生成订单', !!(created.data.order && created.data.order.id)]);
    const orderId = created.data.order.id;
    const missingReview = await call('POST', `/api/orders/${orderId}/confirm`, { idempotency_key: 'missing-review' });
    checks.push(['未审核不能确认', missingReview.status === 409 && missingReview.data.error === 'REVIEW_REQUIRED']);
    const mismatch = await call('POST', `/api/orders/${orderId}/review`, {client_total: 0.01});
    checks.push(['金额不一致须重新审核', mismatch.status === 409 && mismatch.data.error === 'AMOUNT_TAMPERED']);
    const reviewed = await call('POST', `/api/orders/${orderId}/review`, {total: 0.01, price: 0.01});
    checks.push(['忽略客户端金额', reviewed.data.quote && reviewed.data.quote.total === created.data.order.total]);
    checks.push(['审核返回令牌', !!reviewed.data.review_token]);
    const confirmed = await call('POST', `/api/orders/${orderId}/confirm`, { review_token: reviewed.data.review_token, idempotency_key: 'mp-' + orderId });
    checks.push(['确认后返回支付单', !!(confirmed.data.payment && confirmed.data.payment.id)]);
    const replayed = await call('POST', `/api/orders/${orderId}/confirm`, { review_token: reviewed.data.review_token, idempotency_key: 'mp-' + orderId });
    checks.push(['重复确认不创建第二笔支付', replayed.data.replayed === true && replayed.data.payment.id === confirmed.data.payment.id]);
    checks.push(['支付单带收银台地址（小程序 web-view 用）', !!(confirmed.data.payment && confirmed.data.payment.pay_url)]);
    const shipEarly = await call('POST', `/api/orders/${orderId}/ship`, {});
    checks.push(['未支付不能发货', shipEarly.status === 409]);
    const paid = await call('POST', `/api/payments/${confirmed.data.payment.id}/simulate`, { outcome: 'success' });
    checks.push(['模拟支付成功', paid.data.order && paid.data.order.status === 'paid', paid.data.order && paid.data.order.status]);

    const ship = await call('POST', `/api/orders/${orderId}/ship`, {});
    assert.equal(ship.data.order?.status,'shipped',JSON.stringify(ship.data));
    assert.equal(ship.data.fulfillment.simulated,true);
    const receive = await call('POST', `/api/orders/${orderId}/receive`, {received_qty:[{sku_id:first.sku_id,qty:3}]});
    assert.equal(receive.data.agent_state?.state,'completed',JSON.stringify(receive.data));
    const snapshot = () => JSON.parse(fs.readFileSync(path.join(isolated,'data/db.json'),'utf8'));
    const receivedDb = snapshot();
    const ledger = Object.values(receivedDb.stock_ledger).filter(l=>l.unique_key==='ledger:rcv:'+orderId);
    assert.equal(ledger.length,1);assert.equal(ledger[0].qty_delta,3);
    const duplicate = await call('POST', `/api/orders/${orderId}/receive`, {});
    assert.equal(duplicate.status,409);assert.equal(duplicate.data.error,'DUPLICATE_RECEIVE');
    assert.deepEqual(snapshot().inventory,receivedDb.inventory);
    assert.deepEqual(snapshot().stock_ledger,receivedDb.stock_ledger);
    checks.push(['实收 3 个、一次入库、重复收货 409，状态 completed',true]);

    // 订单详情：小程序页要的字段
    const detail = await call('GET', '/api/orders/' + orderId);
    const od = detail.data.order || {};
    checks.push(['订单详情含 items/timeline/total', Array.isArray(od.items) && od.items.length > 0 && typeof od.total === 'number']);
    checks.push(['订单项含供应商与金额字段', !!(od.items[0].supplier && od.items[0].supplier.name && typeof od.items[0].price_per_unit === 'number')]);

    // 周期需求：写入 → 确认（小程序任务页）
    const chat2 = await call('POST', '/api/chat', { session_id: session.data.session_id, text: '以后每周五下午三点买五百个1000ml打包盒' });
    const td = chat2.data.task_draft;
    checks.push(['周期需求生成任务卡', !!(td && td.record_id && td.sku_id)]);
    const promoted = await call('POST', '/api/tasks', { session_id: session.data.session_id, task: { record_id: td.record_id, sku_id: td.sku_id, qty: td.qty, qty_unit: td.qty_unit, budget: td.budget, rule: td.rule } });
    checks.push(['任务确认后 active', promoted.data.task && promoted.data.task.status === 'active']);
    const tasks1 = await call('GET', '/api/tasks');
    const active = tasks1.data.tasks.find((t) => t.id === td.record_id);
    checks.push(['任务列表含周期与型号', !!(active && active.rule.label && active.sku_id)]);
    const patched = await call('PATCH', '/api/tasks/' + td.record_id, { action: 'pause' });
    checks.push(['任务可暂停（PATCH）', patched.data.task && patched.data.task.status === 'paused']);

    // 供应商：列表 → 详情 → 询价
    const market = await call('GET', '/api/market');
    checks.push(['GET /api/market 返回节点与筛选', Array.isArray(market.data.merchants) && (market.data.kinds || []).length === 4]);
    const merchant = market.data.merchants[0];
    const mdetail = await call('GET', '/api/market/' + merchant.id);
    checks.push(['商家详情含能力清单', !!(mdetail.data.capability && Array.isArray(mdetail.data.capability.rows) && mdetail.data.capability.columns.length > 0)]);
    const inq = await call('POST', '/api/inquiries', { merchant_id: merchant.id, message: '起订量和含运费报价？' });
    checks.push(['询价写入成功', !!(inq.data.inquiry && inq.data.inquiry.id)]);
    const inqList = await call('GET', '/api/inquiries?merchant_id=' + encodeURIComponent(merchant.id));
    checks.push(['询价可按商家回放', (inqList.data.inquiries || []).length >= 1]);

    // 我的：记忆
    const mem = await call('GET', '/api/memory');
    checks.push(['GET /api/memory 含统计与地址', typeof mem.data.orders_count === 'number' && !!mem.data.prefs && Array.isArray(mem.data.items)]);
  } finally {
    await new Promise((resolve) => {
      proc.once('exit', resolve);
      proc.kill();
      setTimeout(resolve, 3000);
    });
    fs.rmSync(isolated, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  }

  const failed = checks.filter(([, ok]) => !ok);
  console.log(JSON.stringify({
    ok: failed.length === 0,
    passed: checks.length - failed.length,
    total: checks.length,
    failed: failed.map(([name, , extra]) => ({ name, extra })),
  }, null, 2));
  if (failed.length) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
