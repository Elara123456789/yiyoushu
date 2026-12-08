'use strict';
/**
 * Agent Pay 可控模拟通道 · 端到端验证
 *
 * 在隔离副本上起真实 HTTP 服务，覆盖：
 *   A 成功链路（授权 → 发起 → 回调成功 → 订单 paid）
 *   B 失败链路（回调失败 → 支付单 failed，订单不入账）
 *   C 超时链路（TTL 到期 → expired，订单不入账）
 *   D 幂等（同 idempotency_key 重复发起 / 重复回调不重复入账）
 *   E 参数校验（未授权、金额、签名、时间戳、缺参、未知支付单）
 *   F 异常与状态（已支付重复发起、失败后再授权、未知单）
 *   G 日志与脱敏（operation_logs 有审计、无明文签名）
 *
 * 不动主库；退出码非 0 表示失败。
 */
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const project = path.join(__dirname, '..');
const work = path.join(project, 'work');
const SECRET = 'agent-pay-test-secret';
const checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const item of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (item.isDirectory()) copyTree(source, target);
    else if (item.isFile()) fs.copyFileSync(source, target);
  }
}

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return port;
}

async function call(base, url, opts = {}) {
  const { method = 'GET', body = null, token = null } = opts;
  const headers = {};
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(base + url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  let data = {};
  try { data = await res.json(); } catch (_) { data = {}; }
  return { status: res.status, data };
}

function ok(label) {
  checks.push(label);
  console.log('  ✓ ' + label);
}

function signOf(paymentId, outTradeNo, amount, status, timestamp) {
  const crypto = require('node:crypto');
  const raw = [paymentId, outTradeNo, Number(amount).toFixed(2), status, String(timestamp)].join('|');
  return crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
}

async function startInstance() {
  fs.mkdirSync(work, { recursive: true });
  const dir = fs.mkdtempSync(path.join(work, 'agentpay-qa-'));
  for (const sub of ['server', 'web', 'scripts']) copyTree(path.join(project, sub), path.join(dir, sub));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: dir,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      AI_MODE: 'rules',
      ALIPAY_ENV: 'local',
      PAYMENT_PROVIDER: 'alipay',
      PUBLIC_BASE_URL: base,
      AUTH_MODE: 'compat',
      ADMIN_TOKEN: '',
      AGENT_PAY_SECRET: SECRET,
      AGENT_PAY_TTL_MS: '1500',
    },
    stdio: 'pipe',
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  return { base, child, dir, getLog: () => log };
}

async function waitReady(inst) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await call(inst.base, '/api/health');
      if (r.status === 200) return;
    } catch (_) { /* 尚未监听 */ }
    await sleep(100);
  }
  throw new Error('服务未就绪：\n' + inst.getLog());
}

/** 建一张待支付订单，返回 { orderId, payment } */
async function makeOrder(base, token) {
  const session = await call(base, '/api/session', { method: 'POST', body: {} });
  const sid = session.data.session_id;
  await call(base, '/api/chat', { method: 'POST', body: { session_id: sid, text: '买500个1000ml打包盒，预算200元' }, token });
  const state = await call(base, '/api/session/' + sid, { token });
  const candidate = (state.data.draft && state.data.draft.candidates && state.data.draft.candidates.available || [])[0];
  assert.ok(candidate, '应有可下单候选');
  const created = await call(base, '/api/orders', { method: 'POST', body: { session_id: sid, sku_id: candidate.sku_id }, token });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const orderId = created.data.order.id;
  const review = await call(base, `/api/orders/${orderId}/review`, { method: 'POST', body: {}, token });
  assert.equal(review.status, 200, JSON.stringify(review.data));
  const confirm = await call(base, `/api/orders/${orderId}/confirm`, {
    method: 'POST', body: { review_token: review.data.review_token, idempotency_key: 'mk-' + orderId }, token,
  });
  assert.equal(confirm.status, 200, JSON.stringify(confirm.data));
  return { orderId, payment: confirm.data.payment, sessionId: sid };
}

async function main() {
  const inst = await startInstance();
  let login;
  try {
    await waitReady(inst);
    login = await call(inst.base, '/api/auth/login', { method: 'POST', body: { username: 'demo_owner', password: 'demo1234' } });
    assert.equal(login.status, 200, 'demo_owner 登录失败：' + JSON.stringify(login.data));
    const token = login.data.token;
    const base = inst.base;

    console.log('\nAgent Pay 模拟通道验证');
    console.log('─'.repeat(56));

    /* ---------------- A 成功链路 ---------------- */
    const a = await makeOrder(base, token);
    const au = await call(base, `/api/payments/${a.payment.id}/authorize`, { method: 'POST', body: {}, token });
    assert.equal(au.status, 200, JSON.stringify(au.data));
    assert.equal(au.data.payment.agent_pay_flow.authorized, true);
    const ex = await call(base, `/api/payments/${a.payment.id}/execute`, { method: 'POST', body: { idempotency_key: 'exec-A' }, token });
    assert.equal(ex.status, 200, JSON.stringify(ex.data));
    assert.equal(ex.data.payment.status, 'processing');
    const ts = Date.now();
    const cb = await call(base, '/api/agent-pay/callback', {
      method: 'POST',
      body: {
        payment_id: a.payment.id,
        out_trade_no: a.payment.out_trade_no,
        amount: a.payment.amount,
        status: 'success',
        timestamp: ts,
        sign: signOf(a.payment.id, a.payment.out_trade_no, a.payment.amount, 'success', ts),
        trade_no: 'AP-TEST-0001',
      },
    });
    assert.equal(cb.status, 200, JSON.stringify(cb.data));
    assert.equal(cb.data.payment.status, 'paid');
    const orderA = await call(base, `/api/orders/${a.orderId}`, { token });
    assert.equal(orderA.data.order.status, 'paid', '订单应同步为 paid');
    const stages = cb.data.payment.flow.map((f) => f.stage);
    for (const s of ['created', 'authorized', 'initiated', 'processing', 'succeeded']) {
      assert.ok(stages.includes(s), 'flow 缺阶段 ' + s + '：' + JSON.stringify(stages));
    }
    ok('A 成功链路：授权 → 发起 → 回调成功 → 支付单 paid、订单 paid、flow 完整');

    /* ---------------- B 失败链路 ---------------- */
    const b = await makeOrder(base, token);
    await call(base, `/api/payments/${b.payment.id}/authorize`, { method: 'POST', body: {}, token });
    await call(base, `/api/payments/${b.payment.id}/execute`, { method: 'POST', body: {}, token });
    const tsB = Date.now();
    const cbB = await call(base, '/api/agent-pay/callback', {
      method: 'POST',
      body: {
        payment_id: b.payment.id,
        out_trade_no: b.payment.out_trade_no,
        amount: b.payment.amount,
        status: 'fail',
        timestamp: tsB,
        sign: signOf(b.payment.id, b.payment.out_trade_no, b.payment.amount, 'fail', tsB),
      },
    });
    assert.equal(cbB.status, 200, JSON.stringify(cbB.data));
    assert.equal(cbB.data.payment.status, 'failed');
    const orderB = await call(base, `/api/orders/${b.orderId}`, { token });
    assert.equal(orderB.data.order.status, 'awaiting_payment', '失败不得把订单置 paid');
    assert.ok(cbB.data.payment.flow.some((f) => f.stage === 'failed'));
    ok('B 失败链路：回调失败 → 支付单 failed，订单保持 awaiting_payment（未入账）');

    /* ---------------- C 超时链路 ---------------- */
    const c = await makeOrder(base, token);
    await call(base, `/api/payments/${c.payment.id}/authorize`, { method: 'POST', body: {}, token });
    const exC = await call(base, `/api/payments/${c.payment.id}/execute`, { method: 'POST', body: {}, token });
    assert.equal(exC.status, 200);
    await sleep(1800); // TTL 1500ms
    const stC = await call(base, `/api/agent-pay/status/${c.payment.id}`, { token });
    assert.equal(stC.status, 200, JSON.stringify(stC.data));
    assert.equal(stC.data.payment.status, 'expired', '超时后应为 expired');
    assert.ok(stC.data.payment.flow.some((f) => f.stage === 'expired'));
    const orderC = await call(base, `/api/orders/${c.orderId}`, { token });
    assert.equal(orderC.data.order.status, 'awaiting_payment');
    ok('C 超时链路：TTL 到期 → 支付单 expired，订单未入账，flow 记录超时');

    /* ---------------- D 幂等 ---------------- */
    const d = await makeOrder(base, token);
    await call(base, `/api/payments/${d.payment.id}/authorize`, { method: 'POST', body: {}, token });
    const ex1 = await call(base, `/api/payments/${d.payment.id}/execute`, { method: 'POST', body: { idempotency_key: 'dup-key' }, token });
    const ex2 = await call(base, `/api/payments/${d.payment.id}/execute`, { method: 'POST', body: { idempotency_key: 'dup-key' }, token });
    assert.equal(ex1.status, 200);
    assert.equal(ex2.status, 200);
    assert.equal(ex2.data.already, true, '同 idempotency_key 第二次应返回 already');
    const tsD = Date.now();
    const sigD = signOf(d.payment.id, d.payment.out_trade_no, d.payment.amount, 'success', tsD);
    const bodyD = { payment_id: d.payment.id, out_trade_no: d.payment.out_trade_no, amount: d.payment.amount, status: 'success', timestamp: tsD, sign: sigD };
    const cb1 = await call(base, '/api/agent-pay/callback', { method: 'POST', body: bodyD });
    const paidAt1 = cb1.data.payment.paid_at;
    await sleep(120);
    const cb2 = await call(base, '/api/agent-pay/callback', { method: 'POST', body: bodyD });
    assert.equal(cb2.status, 200);
    assert.equal(cb2.data.already, true, '重复回调应返回 already');
    assert.equal(cb2.data.payment.paid_at, paidAt1, '重复回调不得二次入账');
    const succeededCount = cb2.data.payment.flow.filter((f) => f.stage === 'succeeded').length;
    assert.equal(succeededCount, 1, 'succeeded 只应出现一次');
    ok('D 幂等：同 key 重复发起 / 重复回调均 already，paid_at 不变、succeeded 只记一次');

    /* ---------------- E 参数校验 ---------------- */
    const e = await makeOrder(base, token);
    const noAuth = await call(base, `/api/payments/${e.payment.id}/execute`, { method: 'POST', body: {}, token });
    assert.equal(noAuth.status, 409);
    assert.equal(noAuth.data.error, 'NOT_AUTHORIZED');

    await call(base, `/api/payments/${e.payment.id}/authorize`, { method: 'POST', body: {}, token });
    await call(base, `/api/payments/${e.payment.id}/execute`, { method: 'POST', body: {}, token });

    const tsE = Date.now();
    const amountBad = await call(base, '/api/agent-pay/callback', {
      method: 'POST',
      body: {
        payment_id: e.payment.id, out_trade_no: e.payment.out_trade_no, amount: 0.01, status: 'success',
        timestamp: tsE, sign: signOf(e.payment.id, e.payment.out_trade_no, 0.01, 'success', tsE),
      },
    });
    assert.equal(amountBad.status, 400);
    assert.equal(amountBad.data.error, 'AMOUNT_MISMATCH');

    const signBad = await call(base, '/api/agent-pay/callback', {
      method: 'POST',
      body: {
        payment_id: e.payment.id, out_trade_no: e.payment.out_trade_no, amount: e.payment.amount, status: 'success',
        timestamp: tsE, sign: 'deadbeef',
      },
    });
    assert.equal(signBad.status, 400);
    assert.equal(signBad.data.error, 'INVALID_SIGN');

    const oldTs = Date.now() - 10 * 60 * 1000;
    const tsOld = await call(base, '/api/agent-pay/callback', {
      method: 'POST',
      body: {
        payment_id: e.payment.id, out_trade_no: e.payment.out_trade_no, amount: e.payment.amount, status: 'success',
        timestamp: oldTs, sign: signOf(e.payment.id, e.payment.out_trade_no, e.payment.amount, 'success', oldTs),
      },
    });
    assert.equal(tsOld.status, 400);
    assert.equal(tsOld.data.error, 'TIMESTAMP_EXPIRED');

    const missing = await call(base, '/api/agent-pay/callback', { method: 'POST', body: { payment_id: e.payment.id } });
    assert.equal(missing.status, 400);
    assert.equal(missing.data.error, 'INVALID_PARAM');

    const unknown = await call(base, '/api/agent-pay/callback', {
      method: 'POST',
      body: { payment_id: 'pay_not_exist', out_trade_no: 'x', amount: 1, status: 'success', timestamp: tsE, sign: 'x' },
    });
    assert.equal(unknown.status, 404);
    ok('E 参数校验：未授权 409 / 金额不一致 / 签名错 / 时间戳过期 / 缺参 400 / 未知单 404');

    /* ---------------- F 异常与状态 ---------------- */
    const again = await call(base, `/api/payments/${a.payment.id}/execute`, { method: 'POST', body: {}, token });
    assert.equal(again.status, 200);
    assert.equal(again.data.already, true);
    const reAuth = await call(base, `/api/payments/${b.payment.id}/authorize`, { method: 'POST', body: {}, token });
    assert.equal(reAuth.status, 409);
    assert.equal(reAuth.data.error, 'PAYMENT_CLOSED');
    ok('F 异常与状态：已支付重复发起返回 already；失败单再授权 409 PAYMENT_CLOSED');

    /* ---------------- G 日志与脱敏 ---------------- */
    const logs = await call(base, '/api/operation-logs', { token });
    assert.equal(logs.status, 200);
    const actions = new Set((logs.data.logs || []).map((l) => l.action));
    for (const act of ['payment.authorize', 'payment.execute', 'payment.callback']) {
      assert.ok(actions.has(act), '缺少审计日志 ' + act);
    }
    const raw = JSON.stringify(logs.data);
    assert.ok(!raw.includes('agent-pay-test-secret'), '日志不得出现签名密钥');
    assert.ok(!/sign_img|"[a-f0-9]{64}"/.test(raw), '日志不得出现明文签名');
    ok('G 日志：authorize/execute/callback 均已审计，密钥与签名不落日志');

    console.log('─'.repeat(56));
    console.log(`全部通过：${checks.length} 组断言\n`);
  } finally {
    try { inst.child.kill('SIGTERM'); } catch (_) { /* 已退出 */ }
    await sleep(200);
    try { fs.rmSync(inst.dir, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
  }
}

main().catch((e) => {
  console.error('\n验证失败：', e && e.stack ? e.stack : e);
  console.error(`已通过 ${checks.length} 组断言`);
  process.exit(1);
});
