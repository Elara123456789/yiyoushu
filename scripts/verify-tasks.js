'use strict';
// 周期需求记录检查：识别 → 落记录 → 补充更新 → 确认/取消 → 重启后仍在。
// 跑在临时副本上，不触碰真实业务库。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const project = path.join(__dirname, '..');
const checks = [];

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

function makeClient(base) {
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
  return {
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b),
    patch: (u, b) => call('PATCH', u, b),
  };
}

async function startServer(cwd) {
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', AI_MODE: 'rules' },
    windowsHide: true,
    stdio: 'pipe',
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const api = makeClient(base);
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) });
      if (r.ok) { ready = true; break; }
    } catch (_) { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.ok(ready, log);
  return { proc, api, base, log: () => log };
}
async function stopServer(srv) {
  await new Promise((resolve) => {
    srv.proc.once('exit', resolve);
    srv.proc.kill();
    setTimeout(resolve, 3000);
  });
}

(async () => {
  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'task-qa-'));
  copyTree(path.join(project, 'server'), path.join(isolated, 'server'));
  copyTree(path.join(project, 'web'), path.join(isolated, 'web'));
  let srv = await startServer(isolated);
  let api = srv.api;
  try {
    /* 1. 识别周期 + 落记录 */
    const s1 = (await api.post('/api/session', {})).data;
    const c1 = (await api.post('/api/chat', { session_id: s1.session_id, text: '以后每周五下午三点买五百个1000ml打包盒' })).data;
    const td1 = c1.task_draft;
    checks.push(['周期需求生成任务卡', !!(td1 && td1.record_id)]);
    checks.push(['任务卡带商品与规格', !!(td1 && td1.sku_id && td1.spec_text && td1.spec_text.includes('1000ml'))]);
    checks.push(['回复说明已保存/待确认', /确认后生效|已记下/.test(c1.message.text)]);

    let tasks = (await api.get('/api/tasks')).data.tasks;
    const rec1 = tasks.find((t) => t.id === td1.record_id);
    checks.push(['需求已写入可查看记录', !!rec1 && rec1.status === 'draft']);
    checks.push(['记录保存周期', !!(rec1 && rec1.rule && rec1.rule.label === '每周五 15:00'), rec1 && rec1.rule && rec1.rule.label]);
    checks.push(['记录保存型号与规格', !!(rec1 && rec1.sku_id === 'sku_b1000_sf' && rec1.spec_text)]);
    checks.push(['记录保存需求原文', !!(rec1 && rec1.demand_text === '以后每周五下午三点买五百个1000ml打包盒')]);

    /* 2. 补充预算：不清卡、不新建记录 */
    const c2 = (await api.post('/api/chat', { session_id: s1.session_id, text: '每次不超过两百元' })).data;
    checks.push(['补充条件后任务卡仍在', !!(c2.task_draft && c2.task_draft.record_id === td1.record_id)]);
    checks.push(['补充的预算写进任务卡', !!(c2.task_draft && c2.task_draft.budget === 200)]);
    tasks = (await api.get('/api/tasks')).data.tasks;
    const rec1b = tasks.find((t) => t.id === td1.record_id);
    checks.push(['补充后记录仍是一条', tasks.filter((t) => t.demand_text === rec1.demand_text).length === 1]);
    checks.push(['补充后预算落库', !!(rec1b && rec1b.budget === 200)]);

    /* 3. 商品库没有的型号 */
    const s2 = (await api.post('/api/session', {})).data;
    const c3 = (await api.post('/api/chat', { session_id: s2.session_id, text: '每周五订购某个型号的杯盖' })).data;
    const td3 = c3.task_draft;
    checks.push(['未匹配型号也生成记录', !!(td3 && td3.record_id && td3.unmatched)]);
    checks.push(['未匹配记录带周期', !!(td3 && td3.rule.label.startsWith('每周五'))]);
    checks.push(['未匹配记录带需求原文', !!(td3 && td3.demand_text === '每周五订购某个型号的杯盖')]);
    checks.push(['回复指出缺少的字段', /还差|品类|容量/.test(c3.message.text)]);
    tasks = (await api.get('/api/tasks')).data.tasks;
    const rec3 = tasks.find((t) => t.id === td3.record_id);
    checks.push(['未匹配记录已入库且没有伪造型号', !!(rec3 && rec3.status === 'draft' && rec3.sku_id === null)]);

    /* 4. 没有型号不能确认 */
    const bad = await api.post('/api/tasks', { session_id: s2.session_id, task: { record_id: rec3.id } });
    checks.push(['无型号确认被拒绝', bad.status === 409 && /MISSING_SKU/.test(JSON.stringify(bad.data))]);

    /* 5. 确认生效：同一条记录升级 */
    const conf = await api.post('/api/tasks', { session_id: s1.session_id, task: { record_id: rec1.id, sku_id: rec1.sku_id, qty: rec1.qty, qty_unit: rec1.qty_unit, budget: rec1.budget, rule: rec1.rule } });
    checks.push(['确认后升级为 active', conf.data.task && conf.data.task.status === 'active']);
    checks.push(['升级写入规格', !!(conf.data.task && conf.data.task.spec_text)]);
    const afterConfirm = (await api.get('/api/tasks')).data.tasks;
    checks.push(['确认不产生重复记录', afterConfirm.filter((t) => t.demand_text === rec1.demand_text).length === 1]);
    checks.push(['active 任务有下次执行时间', !!(afterConfirm.find((t) => t.id === rec1.id).next_run_at)]);
    const session1 = (await api.get('/api/session/' + s1.session_id)).data;
    checks.push(['确认后会话里的任务卡清空', !session1.task_draft]);

    /* 6. 补型号后激活（PATCH） */
    const fixed = await api.patch('/api/tasks/' + rec3.id, { sku_id: 'sku_g100_hf', qty: 20, qty_unit: '包' });
    checks.push(['补型号后草稿自动激活', !!(fixed.data.task && fixed.data.task.status === 'active')]);

    /* 7. 取消周期需求 */
    const s3 = (await api.post('/api/session', {})).data;
    const c4 = (await api.post('/api/chat', { session_id: s3.session_id, text: '以后每周三买二百个餐巾纸' })).data;
    const rid = c4.task_draft.record_id;
    const c5 = (await api.post('/api/chat', { session_id: s3.session_id, text: '不要周期任务了' })).data;
    checks.push(['说「不要周期任务了」后任务卡消失', !c5.task_draft]);
    const cancelled = (await api.get('/api/tasks')).data.tasks.find((t) => t.id === rid);
    checks.push(['对应需求记录被标记取消', cancelled && cancelled.status === 'cancelled']);

    /* 8. 重启后仍在 */
    const before = (await api.get('/api/tasks')).data.tasks;
    await stopServer(srv);
    srv = await startServer(isolated);
    api = srv.api;
    const after = (await api.get('/api/tasks')).data.tasks;
    checks.push(['重启后记录条数一致', after.length === before.length, `${before.length} → ${after.length}`]);
    const kept = after.find((t) => t.id === rec1.id);
    checks.push(['重启后周期/型号/数量/预算都还在', !!(kept && kept.rule.label === '每周五 15:00' && kept.sku_id === 'sku_b1000_sf' && kept.qty === 500 && kept.budget === 200)]);
    checks.push(['重启后需求原文还在', !!(kept && kept.demand_text === rec1.demand_text)]);
    checks.push(['重启后已确认任务仍为 active', !!(kept && kept.status === 'active')]);
  } finally {
    await stopServer(srv);
    fs.rmSync(isolated, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  }

  const failed = checks.filter(([, pass]) => !pass);
  console.log(JSON.stringify({ ok: failed.length === 0, passed: checks.length - failed.length, total: checks.length, failed: failed.map(([name, , extra]) => ({ name, extra })) }, null, 2));
  if (failed.length) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
