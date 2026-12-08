'use strict';
/**
 * 蚁有数 v1.0 · T03 + T04 逐条判据验证（零依赖）
 *
 * 用法：node scripts/verify-t03-t04.js
 *
 * 在 work/ 下启动两个独立空库副本（只复制 server/ + web/），通过真实 HTTP 请求验证：
 *   T03 判据 ①~⑦：库存台账/盘点流水/缺估算 422/用户确认估算/168→198 告警/供应商隔离与授权。
 *   T04 判据 ①~⑦：三轮改条件/结构化卡片/无 Markdown/联合清单/重算/预算冲突/12 态事件守卫。
 * 判据 ⑧（npm test / verify:ai）由外部命令单独执行。
 *
 * 绝不动项目主库 data/db.json、备份目录与桌面 zip。
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const assert = require('assert/strict');
const { spawn } = require('child_process');

const project = path.join(__dirname, '..');
const work = path.join(project, 'work');
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const item of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, item.name);
    const b = path.join(to, item.name);
    if (item.isDirectory()) copyTree(a, b);
    else if (item.isFile()) fs.copyFileSync(a, b);
  }
}

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}

async function call(base, url, opts = {}) {
  const { method = 'GET', body = null, token = null } = opts;
  const headers = {};
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(base + url, {
    method, headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  let data = {};
  try { data = await res.json(); } catch (_) { data = {}; }
  return { status: res.status, data };
}

function ok(label, detail) {
  results.push({ label, detail });
  console.log(`  ✓ ${label}${detail ? ' — ' + detail : ''}`);
}

async function startInstance(tag, extraEnv) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const isolated = fs.mkdtempSync(path.join(work, `t34-qa-${tag}-`));
  for (const dir of ['server', 'web']) copyTree(path.join(project, dir), path.join(isolated, dir));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: isolated,
    env: {
      ...process.env,
      AI_MODE: 'rules', PORT: String(port), HOST: '127.0.0.1',
      ALIPAY_ENV: 'local', PAYMENT_PROVIDER: 'alipay',
      PUBLIC_BASE_URL: base, AUTH_MODE: 'compat', ADMIN_TOKEN: '',
      ...(extraEnv || {}),
    },
    windowsHide: true, stdio: 'pipe',
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  return { base, child, isolated, getLog: () => log, db: () => JSON.parse(fs.readFileSync(path.join(isolated, 'data', 'db.json'), 'utf8')) };
}

async function waitReady(inst) {
  for (let i = 0; i < 100; i += 1) {
    try { const r = await call(inst.base, '/api/health'); if (r.status === 200) return; } catch (_) { /* 未监听 */ }
    await sleep(100);
  }
  throw new Error(`服务未就绪：\n${inst.getLog()}`);
}

async function login(base, username) {
  const r = await call(base, '/api/auth/login', { method: 'POST', body: { username, password: 'demo1234' } });
  assert.equal(r.status, 200, `${username} 登录失败：${JSON.stringify(r.data)}`);
  return r.data.token;
}

const INV_FIELDS = [
  'on_hand', 'daily_usage', 'daily_usage_source', 'safety_stock', 'in_transit_qty',
  'in_transit_eta', 'last_checked_at', 'lead_time_hours', 'units_per_pack', 'data_origin', 'source_ref',
];
const CARD_NEED = [
  'purchase_requirement', 'supplier_compare', 'inventory_warning',
  'replenish_suggest', 'price_alert', 'purchase_list',
];
const KNOWN_TOOLS = [
  'parse_intent', 'understanding_check', 'check_slots', 'load_memory', 'search_catalog',
  'compare_price', 'draft_task', 'update_task_draft', 'recompute',
  'purchase_task_recalc', 'purchase_task_ready',
];
const ITEMS3 = [
  { sku_id: 'sku_b1000_hf', qty: 500, qty_unit: '个' },
  { sku_id: 'sku_t200_hf', qty: 20, qty_unit: '包' },
  { sku_id: 'sku_g100_hf', qty: 10, qty_unit: '包' },
];

async function main() {
  fs.mkdirSync(work, { recursive: true });
  console.log('\n蚁有数 v1.0 · T03 + T04 逐条判据验证');
  console.log('─'.repeat(60));
  const instances = [];
  try {
    const mainInst = await startInstance('main', {});
    instances.push(mainInst);
    const failInst = await startInstance('aifail', {
      AI_MODE: 'model', AI_BASE_URL: 'http://127.0.0.1:9/v1',
      AI_MODEL: 'local-unavailable', AI_API_KEY: 'x', AI_TIMEOUT_MS: '400',
    });
    instances.push(failInst);
    await waitReady(mainInst);
    await waitReady(failInst);
    const base = mainInst.base;
    const A = await login(base, 'demo_owner');
    const B = await login(base, 'real_owner');
    const BUYER = await login(base, 'demo_buyer');
    console.log(`  · main ${base} / aifail ${failInst.base}\n`);

    /* =========================== T03 =========================== */
    console.log('【T03 经营域】');

    // 判据 ①：3 项库存、11 字段
    const inv = await call(base, '/api/inventory', { token: A });
    assert.equal(inv.status, 200);
    assert.equal(inv.data.inventory.length, 3);
    for (const row of inv.data.inventory) {
      for (const f of INV_FIELDS) assert.ok(f in row, `库存记录缺字段 ${f}`);
      assert.equal(row.merchant_id, 'm_demo');
    }
    ok('T03-① GET /api/inventory 返回 3 项，每项 11 字段齐全', `ids=${inv.data.inventory.map(r => r.id).join(',')}`);

    // 判据 ②：盘点恰好 1 条流水，二次盘点第 2 条
    const invId = inv.data.inventory[0].id;
    const ledger0 = Object.values(mainInst.db().stock_ledger || {}).length;
    const chk1 = await call(base, `/api/inventory/${invId}/check`, { method: 'POST', body: { actual_qty: 120 }, token: A });
    assert.equal(chk1.status, 200, JSON.stringify(chk1.data));
    assert.equal(chk1.data.balance_after, 120);
    const db1 = mainInst.db();
    const checks1 = Object.values(db1.stock_ledger || {}).filter((r) => r.type === 'check' && r.inventory_id === invId);
    assert.equal(checks1.length, 1);
    assert.equal(checks1[0].balance_after, 120);
    assert.ok(String(checks1[0].unique_key).startsWith(`chk:${invId}:`));
    assert.equal(db1.inventory[invId].on_hand, 120);
    const chk2 = await call(base, `/api/inventory/${invId}/check`, { method: 'POST', body: { actual_qty: 118 }, token: A });
    assert.equal(chk2.status, 200);
    const checks2 = Object.values(mainInst.db().stock_ledger || {}).filter((r) => r.type === 'check' && r.inventory_id === invId);
    assert.equal(checks2.length, 2);
    ok('T03-② 盘点恰好 +1 条 stock_ledger，balance_after=120、on_hand=120；二次盘点第 2 条',
      `ledger_total ${ledger0}→${Object.values(mainInst.db().stock_ledger || {}).length}, type=check ${checks1.length}→${checks2.length}`);

    // 判据 ③：daily_usage 置空 → 422 NEED_USAGE_ESTIMATE
    const est0 = await call(base, `/api/inventory/${invId}/estimate`, {
      method: 'POST', body: { daily_usage: null, confirmed: false }, token: A,
    });
    assert.equal(est0.status, 200);
    const needCalc = await call(base, '/api/replenish/calc', { method: 'POST', body: {}, token: A });
    assert.equal(needCalc.status, 422);
    assert.equal(needCalc.data.error, 'NEED_USAGE_ESTIMATE');
    assert.equal(needCalc.data.suggest_qty, null);
    assert.ok(needCalc.data.estimate_form && needCalc.data.estimate_form.field === 'daily_usage');
    assert.ok(!('total_suggest_qty' in needCalc.data), '不得产出任何补货数量');
    const missingRow = needCalc.data.items.find((r) => r.inventory_id === invId);
    assert.equal(missingRow.suggest_qty, null);
    assert.ok(missingRow.estimate_form);
    ok('T03-③ 日均消耗置空 → 422 NEED_USAGE_ESTIMATE、suggest_qty:null、带 estimate_form、不产出补货数量',
      `error=${needCalc.data.error}, status=${needCalc.status}`);

    // 判据 ④：用户确认估算 → suggest_qty 非负整数、breakdown≥7 项、source=user_estimate
    const est1 = await call(base, `/api/inventory/${invId}/estimate`, {
      method: 'POST', body: { daily_usage: 20, confirmed: true }, token: A,
    });
    assert.equal(est1.status, 200);
    assert.equal(est1.data.daily_usage_source, 'user_estimate');
    const calc = await call(base, '/api/replenish/calc', { method: 'POST', body: {}, token: A });
    assert.equal(calc.status, 200, JSON.stringify(calc.data));
    const row = calc.data.items.find((r) => r.inventory_id === invId);
    assert.ok(row && Number.isInteger(row.suggest_qty) && row.suggest_qty >= 0);
    assert.ok(Object.keys(row.breakdown).length >= 7, `breakdown 项数=${Object.keys(row.breakdown).length}`);
    assert.equal(row.daily_usage_source, 'user_estimate');
    assert.equal(row.user_confirmed_estimate, true);
    ok('T03-④ 用户确认估算后 suggest_qty 非负整数、breakdown≥7 项、source=user_estimate',
      `suggest_qty=${row.suggest_qty}, breakdown=${Object.keys(row.breakdown).length}项`);

    // 判据 ⑤：168→198 → price_increase 且 change_pct===17.9（程序计算）、source_ref 可下钻
    await call(base, '/api/quotes/seed-increase', { method: 'POST', body: {}, token: A });
    const alerts = await call(base, '/api/alerts?type=price_increase', { token: A });
    assert.equal(alerts.status, 200);
    assert.equal(alerts.data.threshold, 0.1);
    const hit = alerts.data.alerts.find((a) => a.change_pct === 17.9);
    assert.ok(hit, '应有 change_pct=17.9 的涨价告警');
    assert.equal(hit.computed_by, 'quotes.changePct');
    assert.equal(hit.prev_price, 168);
    assert.equal(hit.cur_price, 198);
    assert.ok(hit.source_ref.includes('q_b1000_prev') && hit.source_ref.includes('q_b1000_cur'));
    const quotesDb = mainInst.db().quotes;
    assert.equal(quotesDb[hit.prev_quote_id].price, 168);
    assert.equal(quotesDb[hit.cur_quote_id].price, 198);
    ok('T03-⑤ 168→198 命中 price_increase，change_pct=17.9 由 quotes.changePct 计算，source_ref 可下钻',
      `source_ref=${hit.source_ref}, threshold=${alerts.data.threshold}`);

    // 判据 ⑥：A 建供应商 B 看不到；B PATCH A 的 id 403；buyer disable 403
    const sup = await call(base, '/api/suppliers', {
      method: 'POST', body: { name: 'QA 新增供应商', contact: '138****0000' }, token: A,
    });
    assert.equal(sup.status, 200, JSON.stringify(sup.data));
    const supId = sup.data.id;
    const bList = await call(base, '/api/suppliers', { token: B });
    assert.ok(!bList.data.suppliers.some((s) => s.id === supId));
    const bPatch = await call(base, `/api/suppliers/${supId}`, { method: 'PATCH', body: { action: 'disable' }, token: B });
    assert.equal(bPatch.status, 403);
    assert.equal(bPatch.data.error, 'FORBIDDEN');
    const buyerDisable = await call(base, `/api/suppliers/${supId}`, { method: 'PATCH', body: { action: 'disable' }, token: BUYER });
    assert.equal(buyerDisable.status, 403);
    const logs = await call(base, '/api/operation-logs', { token: A });
    assert.ok(logs.data.logs.some((l) => l.action === 'auth.denied' && l.target_id === supId));
    ok('T03-⑥ A 建供应商 B 不可见；B PATCH 403；buyer disable 403 且留审计日志',
      `supplier=${supId}, B=${bPatch.status}, buyer=${buyerDisable.status}`);

    // 判据 ⑦：未带 authorized:true → 403 SUPPLIER_SWITCH_UNAUTHORIZED
    const swBad = await call(base, '/api/suppliers/switch', {
      method: 'POST', body: { from_id: 'sup_hf', to_id: 'sup_sf' }, token: A,
    });
    assert.equal(swBad.status, 403);
    assert.equal(swBad.data.error, 'SUPPLIER_SWITCH_UNAUTHORIZED');
    const swOk = await call(base, '/api/suppliers/switch', {
      method: 'POST', body: { from_id: 'sup_hf', to_id: 'sup_sf', authorized: true }, token: A,
    });
    assert.equal(swOk.status, 200);
    ok('T03-⑦ 未带 authorized:true 换供应商 → 403 SUPPLIER_SWITCH_UNAUTHORIZED；授权后 200',
      `bad=${swBad.status}/${swBad.data.error}, ok=${swOk.status}`);

    /* =========================== T04 =========================== */
    console.log('\n【T04 联合清单 / 卡片 / 状态机】');

    // 判据 ①：三轮改条件，session_id/draft 不变，deadline 保留，未新建任务
    const ses = await call(base, '/api/session', { method: 'POST', body: {}, token: A });
    const sid = ses.data.session_id;
    const c1 = await call(base, '/api/chat', { method: 'POST', body: { session_id: sid, text: '采购1000个打包盒' }, token: A });
    const c2 = await call(base, '/api/chat', { method: 'POST', body: { session_id: sid, text: '对，预算200，周五前到' }, token: A });
    const c3 = await call(base, '/api/chat', { method: 'POST', body: { session_id: sid, text: '数量改成500' }, token: A });
    assert.equal(c3.data.session_id, sid);
    assert.equal(c3.data.draft.qty, 500);
    assert.equal(c3.data.draft.budget, 200);
    assert.ok(c3.data.draft.deadline, 'deadline 应保留');
    assert.equal(c3.data.task_draft, null, '不应新建周期任务');
    const draftId = c3.data.draft.id;
    const c4 = await call(base, '/api/chat', { method: 'POST', body: { session_id: sid, text: '换一家' }, token: A });
    const c5 = await call(base, '/api/chat', { method: 'POST', body: { session_id: sid, text: '不要超过180元' }, token: A });
    assert.equal(c1.data.draft.id, draftId);
    assert.equal(c2.data.draft.id, draftId);
    assert.equal(c4.data.draft.id, draftId);
    assert.equal(c5.data.draft.id, draftId);
    assert.equal(c5.data.draft.budget, 180);
    assert.equal(c4.data.draft.supplier_pref, 'any');
    ok('T04-① 三轮改条件 session_id/draft.id 不变、qty=500、budget=200→180、deadline 保留、未新建任务',
      `draft=${draftId}, qty=${c3.data.draft.qty}, budget=${c3.data.draft.budget}→${c5.data.draft.budget}`);

    // 判据 ②：黑客松开场语 → cards[] ≥5 类，每卡结构完整，trace 阶段真实
    const ses2 = await call(base, '/api/session', { method: 'POST', body: {}, token: A });
    const sid2 = ses2.data.session_id;
    await call(base, '/api/purchase-tasks', {
      method: 'POST', body: { session_id: sid2, items: ITEMS3 }, token: A,
    });
    const opening = await call(base, '/api/chat', {
      method: 'POST',
      body: { session_id: sid2, text: '帮我备下周的货，打包盒、餐巾纸、手套都要，预算300元，优先上次那家' },
      token: A,
    });
    const cardList = opening.data.message && Array.isArray(opening.data.message.cards)
      ? opening.data.message.cards : (opening.data.cards || []);
    const types = [...new Set(cardList.map((c) => c.card_type))];
    const covered = CARD_NEED.filter((t) => types.includes(t));
    assert.ok(covered.length >= 5, `覆盖 ${covered.length} 类：${types.join(',')}`);
    for (const c of cardList) {
      assert.ok(c.id && c.card_type && c.payload && Array.isArray(c.actions), '卡片结构缺字段');
      assert.ok('source_ref' in c && c.source_ref, `卡片 ${c.card_type} 缺 source_ref`);
      assert.equal(typeof c.simulated, 'boolean');
      assert.ok('data_origin' in c);
    }
    const tools = (opening.data.trace || []).map((t) => t.tool);
    assert.ok(tools.length >= 1);
    assert.ok(tools.every((t) => KNOWN_TOOLS.includes(t)), `出现凭空阶段：${tools.join(',')}`);
    ok('T04-② 开场语 cards[] 覆盖 ≥5 类，每卡带 card_type/payload/actions/source_ref/simulated，trace 无凭空阶段',
      `covered=${covered.length}/6 [${covered.join(',')}], cards=${cardList.length}, trace=[${tools.join(',')}]`);

    // 判据 ③：后端不返回需解析的 Markdown 卡片
    const cardsJson = JSON.stringify(cardList);
    assert.ok(!cardsJson.includes('**'), '卡片里不应有 Markdown 粗体');
    assert.ok(!cardsJson.includes('```'), '卡片里不应有 Markdown 代码块');
    assert.ok(!cardList.some((c) => typeof c.payload.text === 'string' && /\|.*\|/.test(c.payload.text)), '不应有 Markdown 表格文本');
    const cardsSrc = fs.readFileSync(path.join(project, 'server', 'cards.js'), 'utf8');
    assert.ok(!/JSON\.parse\(.*markdown|renderMarkdown|marked\(/i.test(cardsSrc), 'cards.js 不应包含 Markdown 解析器');
    ok('T04-③ 后端卡片全结构化，无 Markdown 文本、无 Markdown 解析器（grep 确认）');

    // 判据 ④：GET /api/purchase-tasks/:id → 3 项、by_supplier 非空、total 数字、over_budget=false、conflicts=[]
    const ses3 = await call(base, '/api/session', { method: 'POST', body: {}, token: A });
    const made = await call(base, '/api/purchase-tasks', {
      method: 'POST', body: { session_id: ses3.data.session_id, items: ITEMS3 }, token: A,
    });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const got = await call(base, `/api/purchase-tasks/${made.data.id}`, { token: A });
    assert.equal(got.status, 200);
    assert.equal(got.data.items.length, 3);
    assert.ok(got.data.by_supplier.length > 0);
    assert.equal(typeof got.data.total, 'number');
    assert.equal(got.data.over_budget, false);
    assert.deepEqual(got.data.conflicts, []);
    assert.ok(got.data.plan_source && got.data.plan_source.source_ref);
    ok('T04-④ GET 联合清单 items=3、by_supplier 非空、total 数字、over_budget=false、conflicts=[]',
      `total=${got.data.total}, by_supplier=${got.data.by_supplier.length}`);

    // 判据 ⑤：recalc 改单项数量 → id 不变、total 变化、source_ref 存在
    const beforeTotal = got.data.total;
    const rec = await call(base, `/api/purchase-tasks/${made.data.id}/recalc`, {
      method: 'POST', body: { patch: { item_index: 1, qty: 300 } }, token: A,
    });
    assert.equal(rec.status, 200, JSON.stringify(rec.data));
    assert.equal(rec.data.id, made.data.id);
    assert.notEqual(rec.data.total, beforeTotal);
    assert.ok(rec.data.source_ref);
    ok('T04-⑤ recalc{item_index:1,qty:300} → id 不变、total 变化、source_ref 存在',
      `total ${beforeTotal}→${rec.data.total}`);

    // 判据 ⑥：budget:50 → status=conflicts、3 调整项、不生成刚好 50 元假方案
    const bad = await call(base, '/api/purchase-tasks', {
      method: 'POST', body: { session_id: ses3.data.session_id, budget: 50, items: ITEMS3 }, token: A,
    });
    assert.equal(bad.status, 200, JSON.stringify(bad.data));
    assert.equal(bad.data.status, 'conflicts');
    assert.ok(bad.data.conflicts.length > 0);
    assert.equal(bad.data.adjustments.length, 3);
    assert.notEqual(bad.data.total, 50, '不得伪造刚好 50 元的方案');
    assert.equal(bad.data.order_created, false);
    assert.equal(bad.data.quote_ready, false);
    ok('T04-⑥ budget:50 → status=conflicts、conflicts 非空、3 个调整项、total 不生成 50 元假方案、不建订单',
      `total=${bad.data.total}, adjustments=${bad.data.adjustments.join('/')}`);

    // 判据 ⑦：逐事件状态映射 / AI_UNAVAILABLE → error 绝不为 paid / 重复 event_id 不变
    const ses4 = await call(base, '/api/session', { method: 'POST', body: {}, token: A });
    const sid4 = ses4.data.session_id;
    const cases = [
      ['chat_accepted', 'understanding'], ['load_memory', 'comparing'],
      ['replenish_calc', 'calculating'], ['purchase_task_ready', 'proposal_ready'],
      ['review_required', 'awaiting_confirmation'], ['payment_initiated', 'paying'],
      ['price_alert', 'warning'], ['quote_changed', 'error'], ['task_reset', 'idle'],
    ];
    const machine=require('../server/agent-state');
    const session={};for(const [event,expected] of cases){
      const next=machine.derive(session,event,{});
      assert.equal(next.state,expected);session.agent_state={state:next.state};
    }
    ok('T04-⑦a 服务端状态机九项事件映射');
    session.agent_state_events=['dup-key'];
    assert.equal(machine.derive(session,'payment_initiated',{event_id:'dup-key'}).duplicate,true);
    const posted=await call(base,'/api/agent-state/events',{method:'POST',body:{session_id:sid4,event:'payment_initiated'},token:A});
    assert.equal(posted.status,403);
    ok('T04-⑦b 重复事件被忽略，前端不能自置 paying');
    const forbidden = await call(base, '/api/agent-state/events', {
      method: 'POST', body: { session_id: sid4, event: 'payment_confirmed_server' }, token: A,
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.data.error, 'EVENT_SOURCE_FORBIDDEN');
    ok('T04-⑦c 外部无法上报 payment_confirmed_server（paid 仅服务端确认）', `status=${forbidden.status}`);

    // AI_UNAVAILABLE 副本：人为让 /api/chat 抛 AI_UNAVAILABLE
    const fa = await login(failInst.base, 'demo_owner');
    const fs4 = await call(failInst.base, '/api/session', { method: 'POST', body: {}, token: fa });
    const failedChat = await call(failInst.base, '/api/chat', {
      method: 'POST', body: { session_id: fs4.data.session_id, text: '买500个打包盒' }, token: fa,
    }, );
    assert.equal(failedChat.status, 200);
    assert.equal(failedChat.data.understanding.engine, 'unavailable');
    const failState = await call(failInst.base, `/api/agent-state?session_id=${fs4.data.session_id}`, { token: fa });
    assert.equal(failState.data.state, 'error');
    assert.notEqual(failState.data.state, 'paid');
    ok('T04-⑦d 人为让 /api/chat 抛 AI_UNAVAILABLE → agent_state=error，绝不为 paid',
      `engine=${failedChat.data.understanding.engine}, code=${failedChat.data.understanding.code}, state=${failState.data.state}`);

    console.log('─'.repeat(60));
    console.log(`全部通过：${results.length} 组判据\n`);
    console.log(JSON.stringify({ ok: true, total: results.length, checks: results.map((r) => r.label) }, null, 2));
  } finally {
    for (const inst of instances) { try { inst.child.kill('SIGTERM'); } catch (_) { /* 已退出 */ } }
    await sleep(200);
    for (const inst of instances) {
      try { fs.rmSync(inst.isolated, { recursive: true, force: true }); } catch (_) { /* 保留不影响结论 */ }
    }
  }
}

main().catch((e) => {
  console.error('\n验证失败：', e && e.stack ? e.stack : e);
  console.error(`已通过 ${results.length} 组判据`);
  process.exit(1);
});
