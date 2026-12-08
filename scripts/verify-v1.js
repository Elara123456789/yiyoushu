'use strict';
/**
 * 蚁有数 v1.0 回归验证（T02 骨架；T08 将补全 15 步演示链路与 P0 全量断言）
 *
 * 用法：
 *   node scripts/verify-v1.js                       # 快速回归（默认等待 1.5s 验证无自动推进）
 *   VERIFY_V1_WAIT_MS=61000 node scripts/verify-v1.js   # 完整判据：支付后等 ≥60 秒仍是 paid
 *   npm run verify:v1
 *
 * 本脚本在 work/ 下复制 server/ 与 web/ 到两个独立空库副本，分别以 compat / strict 启动，
 * 通过真实 HTTP 请求验证，绝不动项目主库 data/db.json，也不改桌面 zip 与备份目录。
 *
 * T02 覆盖三组断言：
 *   [A] 双商户隔离：m_demo 与 m_real_001 的 /api/orders|/api/tasks|/api/memory 结果集无交叉，B 无 demo:true。
 *   [B] 401/403：strict 无 token 401；公开接口放行；buyer confirm 403 + 审计日志；跨商户 403/404；
 *       query merchant_id 不一致 403；失败响应仍是 {error,message} 裸结构。
 *   [C] 无自动推进：源码不含自动推进常量/函数；支付后 status=paid、timeline 含「等待商家确认发货」；
 *       等待 WAIT_MS 后仍是 paid 且 delivered_at 为空。
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const assert = require('assert/strict');
const { spawn } = require('child_process');

const project = path.join(__dirname, '..');
const work = path.join(project, 'work');
const WAIT_MS = Number(process.env.VERIFY_V1_WAIT_MS || 1500);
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

async function startInstance(mode,options={}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const isolated = options.isolated || fs.mkdtempSync(path.join(work, `v1-qa-${mode}-`));
  for (const dir of ['server', 'web', 'scripts']) copyTree(path.join(project, dir), path.join(isolated, dir));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: isolated,
    env: {
      ...process.env,
      AI_MODE: 'rules',
      PORT: String(port),
      HOST: '127.0.0.1',
      ALIPAY_ENV: 'local',
      PAYMENT_PROVIDER: options.mock?'mock':'alipay',
      QUOTE_TTL_MS:options.mock?'250':'900000', DEMO_ALLOW_SIMULATE:'0',
      PUBLIC_BASE_URL: base,
      AUTH_MODE: mode,
      ADMIN_TOKEN: '',
    },
    windowsHide: true,
    stdio: 'pipe',
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  return { base, child, isolated, mode, getLog: () => log };
}

async function waitReady(inst) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await call(inst.base, '/api/health');
      if (r.status === 200) return;
    } catch (_) { /* 端口尚未监听 */ }
    await sleep(100);
  }
  throw new Error(`服务未就绪（${inst.mode}）：\n${inst.getLog()}`);
}

function assertErrorShape(res, status, error) {
  assert.equal(res.status, status, `期望 HTTP ${status}，实际 ${res.status}：${JSON.stringify(res.data)}`);
  if (error) assert.equal(res.data.error, error);
  assert.equal(typeof res.data.error, 'string', '失败响应必须含 error');
  assert.equal(typeof res.data.message, 'string', '失败响应必须含 message');
  assert.ok(!('data' in res.data), '禁止引入 {code,data,message} 包装');
  assert.ok(!('code' in res.data), '禁止引入 {code,data,message} 包装');
}

async function main() {
  fs.mkdirSync(work, { recursive: true });
  console.log('\n蚁有数 v1.0 回归验证（T02 骨架）');
  console.log(`  等待时长 WAIT_MS=${WAIT_MS}（≥60000 时满足「支付后等 ≥60 秒仍是 paid」完整判据）`);
  console.log('─'.repeat(56));

  const instances = [];
  let compat;
  let strict;
  try {
    compat = await startInstance('compat');
    instances.push(compat);
    strict = await startInstance('strict');
    instances.push(strict);
    await waitReady(compat);
    await waitReady(strict);
    console.log(`  · compat ${compat.base} / strict ${strict.base}\n`);

    /* ---------------- T01：bootstrap 字段与版本 ---------------- */
    const boot = await call(compat.base, '/api/bootstrap');
    assert.equal(boot.status, 200);
    for (const k of ['provider', 'understanding', 'prefs', 'suppliers', 'catalog', 'stats']) {
      assert.ok(k in boot.data, `bootstrap 必须保留 v0.6 字段 ${k}`);
    }
    assert.ok('mode' in boot.data, 'bootstrap 需新增 mode');
    assert.equal(boot.data.schema_version, 2, 'bootstrap 需新增 schema_version=2');
    assert.equal(boot.data.mode.auth, 'compat');
    ok('bootstrap 保留 v0.6 全部原字段并新增 mode / schema_version=2');

    /* ---------------- 准备：登录 4 个账号 ---------------- */
    const login = async (base, username) => {
      const r = await call(base, '/api/auth/login', { method: 'POST', body: { username, password: 'demo1234' } });
      assert.equal(r.status, 200, `${username} 登录失败：${JSON.stringify(r.data)}`);
      assert.ok(r.data.token && r.data.user && r.data.expires_at > Date.now());
      return r.data;
    };
    const owner = await login(compat.base, 'demo_owner');
    const manager = await login(compat.base, 'demo_manager');
    const buyer = await login(compat.base, 'demo_buyer');
    const realOwner = await login(compat.base, 'real_owner');
    const badLogin = await call(compat.base, '/api/auth/login', { method: 'POST', body: { username: 'demo_owner', password: 'wrong' } });
    assertErrorShape(badLogin, 401, 'UNAUTHORIZED');
    ok('4 个演示账号可登录，令牌落库且带 7 天有效期；错误口令 401');

    const me = await call(compat.base, '/api/auth/me', { token: owner.token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.username, 'demo_owner');
    assert.ok(Array.isArray(me.data.permissions) && me.data.permissions.includes('order.confirm'));
    ok('/api/auth/me 返回身份、商户与权限');

    /* ---------------- 造演示订单与周期任务（compat 游客） ---------------- */
    const session = await call(compat.base, '/api/session', { method: 'POST', body: {} });
    assert.equal(session.status, 200);
    const chat = await call(compat.base, '/api/chat', {
      method: 'POST', body: { session_id: session.data.session_id, text: '买500个1000ml打包盒，预算200元' },
    });
    assert.equal(chat.status, 200);
    const state = await call(compat.base, '/api/session/' + session.data.session_id);
    const candidates = (state.data.draft && state.data.draft.candidates && state.data.draft.candidates.available) || [];
    assert.ok(candidates.length, '应有可下单候选');
    const created = await call(compat.base, '/api/orders', {
      method: 'POST', body: { session_id: session.data.session_id, sku_id: candidates[0].sku_id },
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const orderId = created.data.order.id;
    assert.equal(created.data.order.merchant_id, 'm_demo');
    assert.equal(created.data.order.demo, true);
    assert.equal(created.data.order.demo_delivery, false);
    ok('compat 游客可沿用 v0.6 链路建单，订单带 m_demo 分区与 demo_delivery=false');

    const taskRes = await call(compat.base, '/api/tasks', {
      method: 'POST',
      body: {
        session_id: session.data.session_id,
        task: { title: '每周五采购打包盒（v1 验证）', rule: { freq: 'weekly', weekday: 5, time: '15:00' } },
      },
    });
    assert.equal(taskRes.status, 200, JSON.stringify(taskRes.data));
    assert.equal(taskRes.data.task.merchant_id, 'm_demo');
    ok('周期任务写入经 scope 打上 merchant_id 分区');

    /* ---------------- [B] 401 / 403 ---------------- */
    const strictNoToken = await call(strict.base, '/api/orders');
    assertErrorShape(strictNoToken, 401, 'UNAUTHORIZED');
    assert.equal((await call(strict.base, '/api/health')).status, 200);
    assert.equal((await call(strict.base, '/api/bootstrap')).status, 200);
    assert.equal((await call(strict.base, '/api/mode')).status, 200);
    assert.equal((await call(strict.base, '/api/alipay/info')).status, 200);
    const strictLogin = await login(strict.base, 'demo_owner');
    const strictWithToken = await call(strict.base, '/api/orders', { token: strictLogin.token });
    assert.equal(strictWithToken.status, 200);
    ok('strict 无 token 业务接口 401 UNAUTHORIZED；公开接口放行；登录后 200');

    const buyerConfirm = await call(compat.base, `/api/orders/${orderId}/confirm`, {
      method: 'POST', body: { idempotency_key: 'v1-buyer-1' }, token: buyer.token,
    });
    assertErrorShape(buyerConfirm, 403, 'FORBIDDEN');
    const logs = await call(compat.base, '/api/operation-logs?action=auth.denied', { token: owner.token });
    assert.equal(logs.status, 200);
    assert.ok(logs.data.logs.some((l) => l.action === 'auth.denied' && l.target_id === orderId),
      'buyer 被拒必须留下审计日志');
    assert.ok(!JSON.stringify(logs.data).includes('demo1234'), '日志不得出现明文口令');
    ok('buyer confirm 403 FORBIDDEN 且写入脱敏 operation_logs');

    const cross = await call(compat.base, `/api/orders/${orderId}`, { token: realOwner.token });
    assertErrorShape(cross, 403, 'FORBIDDEN');
    const missing = await call(compat.base, '/api/orders/no_such_order', { token: realOwner.token });
    assertErrorShape(missing, 404, 'NOT_FOUND');
    const qMismatch = await call(compat.base, '/api/orders?merchant_id=m_real_001', { token: owner.token });
    assertErrorShape(qMismatch, 403, 'FORBIDDEN');
    ok('跨商户 id 403 / 不存在 404 / query merchant_id 不一致 403（统一裸错误结构）');

    /* ---------------- [A] 双商户隔离 ---------------- */
    const aOrders = await call(compat.base, '/api/orders', { token: owner.token });
    const bOrders = await call(compat.base, '/api/orders', { token: realOwner.token });
    assert.equal(aOrders.status, 200);
    assert.equal(bOrders.status, 200);
    assert.ok(aOrders.data.orders.length >= 1);
    assert.equal(bOrders.data.orders.length, 0, 'm_real_001 不应看到任何演示订单');
    const aIds = new Set(aOrders.data.orders.map((o) => o.id));
    assert.ok(bOrders.data.orders.every((o) => !aIds.has(o.id)), '订单结果集不得交叉');
    assert.ok(aOrders.data.orders.every((o) => (o.merchant_id || 'm_demo') === 'm_demo'));
    assert.ok(bOrders.data.orders.every((o) => !o.demo && o.merchant_id === 'm_real_001'));

    const aTasks = await call(compat.base, '/api/tasks', { token: owner.token });
    const bTasks = await call(compat.base, '/api/tasks', { token: realOwner.token });
    assert.ok(aTasks.data.tasks.length >= 1);
    assert.equal(bTasks.data.tasks.length, 0, 'm_real_001 不应看到演示任务');
    ok('A/B 商户 /api/orders 与 /api/tasks 结果集无交叉，B 无 demo:true');

    /* ---------------- [C] 无自动推进（含真实支付链路） ---------------- */
    const orderSrc = fs.readFileSync(path.join(project, 'server', 'order.js'), 'utf8');
    assert.ok(!/STEPS|advance\(/.test(orderSrc), 'order.js 不得残留自动推进常量/函数');
    ok('源码断言：server/order.js 无 STEPS / advance( 残留');

    const reviewed = await call(compat.base, `/api/orders/${orderId}/review`, { method: 'POST', body: {}, token: manager.token });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
    const confirmed = await call(compat.base, `/api/orders/${orderId}/confirm`, {
      method: 'POST', body: { review_token: reviewed.data.review_token, idempotency_key: 'v1-owner-1' }, token: manager.token,
    });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
    assert.ok(confirmed.data.payment && confirmed.data.payment.pay_url, 'manager 可确认并生成支付入口');
    const cashier = await fetch(confirmed.data.payment.pay_url, { signal: AbortSignal.timeout(10000) });
    assert.ok(cashier.ok, '模拟收银台应可访问');
    const paid = await fetch(compat.base + '/mock-alipay/pay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ out_trade_no: created.data.order.no }),
      signal: AbortSignal.timeout(10000),
    });
    assert.ok(paid.ok, '模拟支付通知应成功');
    const immediate = await call(compat.base, `/api/orders/${orderId}`, { token: owner.token });
    assert.equal(immediate.data.order.status, 'paid', '支付成功后应停在 paid');
    assert.equal(immediate.data.order.delivered_at || null, null);
    assert.ok(immediate.data.order.timeline.some((t) => String(t.text).includes('等待商家确认发货')),
      'timeline 必须明确「等待商家确认发货」');

    const notify=immediate.data.payment.notify_raw;
    assert.ok(notify?.sign);
    for(let n=0;n<2;n++){
      const replay=await fetch(compat.base+'/api/alipay/notify',{method:'POST',body:new URLSearchParams(notify)});
      assert.equal(await replay.text(),'success');
    }
    assert.deepEqual((await call(compat.base,'/api/orders/'+orderId,{token:owner.token})).data.order.timeline,immediate.data.order.timeline);
    ok('签名通知重复两次，订单时间线不变');
    console.log(`  · 支付完成，等待 ${WAIT_MS} ms 复核状态…`);
    await sleep(WAIT_MS);
    const later = await call(compat.base, `/api/orders/${orderId}`, { token: owner.token });
    assert.equal(later.data.order.status, 'paid', `等待 ${WAIT_MS}ms 后不得自动进入履约/收货`);
    assert.equal(later.data.order.delivered_at || null, null, '不得自动生成交付时间');
    assert.ok(!['shipped', 'delivered', 'received'].includes(later.data.order.status));
    ok(`支付后等待 ${WAIT_MS}ms 仍是 paid，无自动履约推进`);

    const aMemory = await call(compat.base, '/api/memory', { token: owner.token });
    const bMemory = await call(compat.base, '/api/memory', { token: realOwner.token });
    assert.equal(aMemory.status, 200);
    assert.equal(bMemory.status, 200);
    assert.ok(aMemory.data.orders_count >= 1);
    assert.equal(bMemory.data.orders_count, 0, 'm_real_001 记忆不得包含演示订单');
    assert.equal(bMemory.data.last_order, null);
    ok('A/B 商户 /api/memory 结果集无交叉（B 记忆为空）');
    const verify = async (url,body,expected=200,token=owner.token) => {
      const r=await call(compat.base,url,{method:body?'POST':'GET',body,token});
      assert.equal(r.status,expected,r.data.message||r.data.error);return r.data;
    };
    const previousPrefs=(await verify('/api/memory')).prefs;
    await verify('/api/memory/prefs',{address:'测试店铺 B'},200,realOwner.token);
    assert.equal((await verify('/api/bootstrap',null,200,realOwner.token)).prefs.address,'测试店铺 B');
    assert.deepEqual((await verify('/api/memory')).prefs,previousPrefs);
    ok('店铺设置隔离，真实店铺修改地址后演示店铺保留原值');
    const weekly=await verify('/api/reports/weekly');
    assert.equal(weekly.week_purchase.value,created.data.order.total);
    assert.equal(weekly.period.tz,'Asia/Shanghai');
    assert.equal((await verify('/api/reports/weekly',null,200,realOwner.token)).week_purchase.value,null);
    ok('周报按自然周汇总并隔离真实分区');
    await verify('/api/orders/'+orderId+'/ship',{});
    const receipt=await verify('/api/orders/'+orderId+'/receive',{});
    assert.equal(receipt.agent_state.state,'completed');
    assert.equal((await verify('/api/orders/'+orderId+'/receive',{},409)).error,'DUPLICATE_RECEIVE');
    ok('模拟发货、显式收货、状态完成、拒绝重复入库');
    await require('./verify-demo-chain')(verify,ok,compat.base);
    const readDb=()=>JSON.parse(fs.readFileSync(path.join(compat.isolated,'data/db.json'),'utf8'));
    const realRows=db=>Object.fromEntries(Object.entries(db).map(([key,rows])=>[key,Object.values(rows||{}).filter(row=>row?.merchant_id==='m_real_001')]));
    const closed=Object.values(readDb().orders).find(o=>o.status==='cancelled' && o.payment_id);
    const gateway=require(path.join(compat.isolated,'server/alipay/gateway'));
    const signed=gateway.buildNotify({out_trade_no:closed.no,total_amount:closed.total,trade_no:'local-late',subject:'本地回调测试',created_at:Date.now()});
    const late=await fetch(compat.base+'/api/alipay/notify',{method:'POST',body:new URLSearchParams(signed)});
    assert.equal(await late.text(),'success');
    assert.equal((await verify('/api/payments/'+closed.payment_id)).payment.status,'refund_needed');
    ok('取消后收到签名通知，支付单标待退款');
    assert.equal((await verify('/api/payments/'+closed.payment_id+'/simulate',{outcome:'success'},403)).error,'simulate_disabled');
    ok('本地签名模式禁用模拟捷径');
    const persisted=readDb();
    const exited=new Promise(resolve=>compat.child.once('exit',resolve));compat.child.kill();await exited;
    compat=await startInstance('compat',{isolated:compat.isolated,mock:true});instances.push(compat);await waitReady(compat);
    const restored=readDb();
    for(const k of ['auth_tokens','orders','stock_ledger','tasks','operation_logs'])assert.deepEqual(restored[k],persisted[k]);
    assert.equal((await verify('/api/bootstrap')).provider.payment_mode.mode,'mock_ui');
    ok('重启后令牌、订单、流水、任务、日志均保留，支付模式已切换');
    const ss=await verify('/api/session',{});
    await verify('/api/chat',{session_id:ss.session_id,text:'买500个1000ml打包盒，预算200元'});
    const fresh=await verify('/api/orders',{session_id:ss.session_id,sku_id:'sku_b1000_hf'});
    const fu='/api/orders/'+fresh.order.id;
    const rv=await verify(fu+'/review',{});await sleep(300);
    assert.equal((await verify(fu+'/confirm',{review_token:rv.review_token},409)).error,'QUOTE_EXPIRED');
    ok('异常：过期报价不能生成支付');
    const valid=await verify(fu+'/review',{});
    const cp=await verify(fu+'/confirm',{review_token:valid.review_token});
    const failure=await verify('/api/payments/'+cp.payment.id+'/simulate',{outcome:'fail'});
    assert.equal(failure.payment.status,'failed');assert.equal((await verify(fu)).agent_state.state,'error');
    ok('异常：模拟支付失败后阿数显示失败，订单未入账');
    const before=realRows(readDb());
    await verify('/api/demo/reset',{},403,realOwner.token);
    const reset=await verify('/api/demo/reset',{});
    assert.ok(fs.existsSync(path.join(compat.isolated,'data',reset.snapshot)));
    const after=readDb();assert.deepEqual(realRows(after),before);
    assert.equal(Object.values(after.orders).filter(o=>o.merchant_id==='m_demo').length,2);
    assert.equal(Object.values(after.inventory).filter(o=>o.merchant_id==='m_demo').length,3);
    ok('已备份并恢复演示分区，真实分区内容一致');

    /* ---------------- 登出 ---------------- */
    // 令牌只落在各自实例的库里，因此必须在同一实例内完成「登录 → 登出 → 失效」闭环。
    const logoutLogin = await login(strict.base, 'demo_owner');
    const beforeLogout = await call(strict.base, '/api/orders', { token: logoutLogin.token });
    assert.equal(beforeLogout.status, 200);
    const logout = await call(strict.base, '/api/auth/logout', { method: 'POST', body: {}, token: logoutLogin.token });
    assert.equal(logout.status, 200);
    const afterLogout = await call(strict.base, '/api/orders', { token: logoutLogin.token });
    assertErrorShape(afterLogout, 401, 'UNAUTHORIZED');
    ok('/api/auth/logout 使令牌失效（strict 下再次访问 401）');

    console.log('─'.repeat(56));
    console.log(`全部通过：${checks.length} 组断言\n`);
  } finally {
    for (const inst of instances) {
      try { inst.child.kill('SIGTERM'); } catch (_) { /* 已退出 */ }
    }
    await sleep(200);
    for (const inst of instances) {
      try { fs.rmSync(inst.isolated, { recursive: true, force: true }); } catch (_) { /* 保留临时目录不影响结论 */ }
    }
  }
}

main().catch((e) => {
  console.error('\n验证失败：', e && e.stack ? e.stack : e);
  console.error(`已通过 ${checks.length} 组断言`);
  process.exit(1);
});
