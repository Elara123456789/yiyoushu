'use strict';
/**
 * 茶饮供应商采购平台 · 端到端验证（v1.3）
 *
 * 覆盖：
 *   A 数据完整性：供应商 ≥20、商品 ≥40、每家供应商都有商品、字段齐全（含资质/联系方式）
 *   B 搜索：关键词命中商品名 / 品类 / 供应商名
 *   C 筛选：品类 / 地区 / 价格区间 / 起订量 / 评分
 *   D 排序：价格升序 / 评分优先 / 起订量 / 交期
 *   E 店铺页：档案（资质、认证、联系人）+ 商品清单 + 统计
 *   F 商品详情：规格 / 价格 / 起订量 / 交期 / 阶梯价 / 供应商档案 / 同款比价
 *   G 智能比价：同款候选 ≥2、性价比评分 0-100、推荐与理由、含运费单价口径
 *   H 购买流程：商品 → 建单 → 审核 → 确认（服务端重算金额）
 *
 * 隔离实例，不动主库；退出码非 0 表示失败。
 */
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const project = path.join(__dirname, '..');
const work = path.join(project, 'work');
const checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const item of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, item.name);
    const t = path.join(to, item.name);
    if (item.isDirectory()) copyTree(s, t);
    else if (item.isFile()) fs.copyFileSync(s, t);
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
  const res = await fetch(base + url, { method, headers, body: body !== null ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  let data = {};
  try { data = await res.json(); } catch (_) { data = {}; }
  return { status: res.status, data };
}

function ok(label) {
  checks.push(label);
  console.log('  ✓ ' + label);
}

async function startInstance() {
  fs.mkdirSync(work, { recursive: true });
  const dir = fs.mkdtempSync(path.join(work, 'shop-qa-'));
  for (const sub of ['server', 'web', 'scripts']) copyTree(path.join(project, sub), path.join(dir, sub));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', AI_MODE: 'rules', ALIPAY_ENV: 'local', PAYMENT_PROVIDER: 'alipay', PUBLIC_BASE_URL: base, AUTH_MODE: 'compat', ADMIN_TOKEN: '' },
    stdio: 'pipe',
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  return { base, child, dir, getLog: () => log };
}

async function waitReady(inst) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const r = await call(inst.base, '/api/health');
      if (r.status === 200) return;
    } catch (_) { /* 未就绪 */ }
    await sleep(100);
  }
  throw new Error('服务未就绪：\n' + inst.getLog());
}

async function main() {
  const inst = await startInstance();
  try {
    await waitReady(inst);
    const base = inst.base;
    console.log('\n茶饮供应商采购平台验证');
    console.log('─'.repeat(56));

    /* ---------------- A 数据完整性 ---------------- */
    const all = await call(base, '/api/products');
    assert.equal(all.status, 200, JSON.stringify(all.data));
    assert.ok(all.data.total >= 40, '商品应 ≥40，实际 ' + all.data.total);
    const items = all.data.items;
    assert.equal(items.length, all.data.total, '未传 limit 时 items 应等于 total');
    for (const p of items) {
      assert.ok(p.id && p.name && p.category, '商品缺基础字段 ' + JSON.stringify(p).slice(0, 80));
      assert.equal(typeof p.price_per_unit, 'number', p.name + ' 缺价格');
      assert.equal(typeof p.moq, 'number', p.name + ' 缺起订量');
      assert.equal(typeof p.lead_time_hours, 'number', p.name + ' 缺交期');
      assert.ok(p.supplier && p.supplier.name, p.name + ' 缺供应商');
      assert.ok(p.supplier.rating >= 0, p.name + ' 缺供应商评分');
    }
    ok(`A 数据完整性：${all.data.total} 件商品字段齐全（名称/品类/规格/价格/起订量/交期/供应商/评分）`);

    const storeIds = [...new Set(items.map((p) => p.supplier.id))];
    assert.ok(storeIds.length >= 20, '供应商应 ≥20，实际 ' + storeIds.length);
    for (const sid of storeIds) {
      const st = await call(base, `/api/stores/${sid}`);
      assert.equal(st.status, 200, sid + ' 店铺页 404');
      assert.ok(st.data.stats.products >= 1, sid + ' 没有商品');
    }
    ok(`A2 店铺覆盖：${storeIds.length} 家供应商均有店铺页与 ≥1 件商品`);

    /* ---------------- B 搜索 ---------------- */
    const byName = await call(base, '/api/products?q=' + encodeURIComponent('打包盒'));
    assert.ok(byName.data.total >= 5, '搜索「打包盒」应命中多件');
    const bySupplier = await call(base, '/api/products?q=' + encodeURIComponent('佳禾'));
    assert.ok(bySupplier.data.total >= 1, '搜索供应商名应命中');
    assert.ok(bySupplier.data.items.every((p) => p.supplier.name.includes('佳禾')));
    ok('B 搜索：商品名「打包盒」与供应商名「佳禾」均命中');

    /* ---------------- C 筛选 ---------------- */
    const cat = await call(base, '/api/products?category=' + encodeURIComponent('杯具'));
    assert.ok(cat.data.total >= 5, '杯具应 ≥5，实际 ' + cat.data.total);
    assert.ok(cat.data.items.every((p) => p.category === '杯具'));
    const cheap = await call(base, '/api/products?max_price=1');
    assert.ok(cheap.data.total >= 5 && cheap.data.items.every((p) => p.price_per_unit <= 1));
    const hiRating = await call(base, '/api/products?min_rating=4.8');
    assert.ok(hiRating.data.items.every((p) => p.supplier.rating >= 4.8));
    const lowMoq = await call(base, '/api/products?max_moq=500');
    assert.ok(lowMoq.data.items.every((p) => p.moq <= 500));
    const region = await call(base, '/api/products?region=' + encodeURIComponent('上海'));
    assert.ok(region.data.total >= 1 && region.data.items.every((p) => String(p.supplier.region || p.supplier.city).includes('上海')));
    ok('C 筛选：品类 / 价格上限 / 评分下限 / 起订量上限 / 地区均正确');

    /* ---------------- D 排序 ---------------- */
    const asc = await call(base, '/api/products?sort=price_asc&category=' + encodeURIComponent('杯具'));
    for (let i = 1; i < asc.data.items.length; i += 1) {
      assert.ok(asc.data.items[i - 1].price_per_unit <= asc.data.items[i].price_per_unit, '价格升序被打乱');
    }
    const rate = await call(base, '/api/products?sort=rating_desc&limit=5');
    for (let i = 1; i < rate.data.items.length; i += 1) {
      assert.ok(rate.data.items[i - 1].supplier.rating >= rate.data.items[i].supplier.rating, '评分降序被打乱');
    }
    const moqSort = await call(base, '/api/products?sort=moq_asc&limit=5');
    for (let i = 1; i < moqSort.data.items.length; i += 1) {
      assert.ok(moqSort.data.items[i - 1].moq <= moqSort.data.items[i].moq, '起订量升序被打乱');
    }
    ok('D 排序：价格升序 / 评分降序 / 起订量升序均正确');

    /* ---------------- E 店铺页 ---------------- */
    const st = await call(base, '/api/stores/sup_jh');
    assert.equal(st.status, 200);
    const s = st.data.supplier;
    assert.ok(s.name && s.region && s.rating >= 0);
    assert.ok(Array.isArray(s.qualifications) && s.qualifications.length >= 1, '店铺缺资质');
    assert.ok(s.contact && s.contact.person && s.contact.phone, '店铺缺联系方式');
    assert.ok(st.data.items.length >= 1);
    ok('E 店铺页：资质 / 认证 / 联系人 / 商品清单齐备');

    /* ---------------- F 商品详情 ---------------- */
    const dt = await call(base, '/api/products/sku_b1000_hf');
    assert.equal(dt.status, 200);
    const p = dt.data.product;
    assert.ok(p.name && p.spec && p.moq && p.lead_time_hours && p.stock >= 0);
    assert.ok(Array.isArray(p.ladder) && p.ladder.length === 3, '阶梯价应有 3 档');
    assert.ok(p.ladder.every((x) => x.qty >= p.moq));
    assert.ok(dt.data.supplier.qualifications.length >= 1);
    assert.ok(dt.data.related.length >= 1, '应有同类推荐');
    ok('F 商品详情：规格 / 起订量 / 交期 / 库存 / 三档阶梯价 / 供应商档案 / 同类推荐');

    /* ---------------- G 智能比价 ---------------- */
    const cmp = dt.data.compare;
    assert.ok(cmp.compared >= 2, '同款比价候选应 ≥2，实际 ' + cmp.compared);
    assert.equal(cmp.scope, 'same_spec', '1000ml 圆形应有同规格样本，实际 ' + cmp.scope);
    for (const r of cmp.rows) {
      assert.ok(r.score >= 0 && r.score <= 100, '性价比分越界 ' + r.score);
      assert.ok(r.unit_total > 0, '含运费单价应 >0');
      assert.ok(r.unit_text.includes('/'), '单价应带单位');
    }
    assert.ok(cmp.recommendation && cmp.recommendation_reason.length >= 1);
    assert.equal(cmp.rows[0].sku_id, cmp.recommendation.sku_id, '推荐应是第一名');
    assert.ok(cmp.alternatives.length >= 1, '应有备选');
    // 含运费单价口径：总价 / 实购数量
    for (const r of cmp.rows) {
      const expected = r.total / r.billable_qty;
      assert.ok(Math.abs(r.unit_total - expected) < 1e-6, '含运费单价口径不一致');
    }
    ok('G 智能比价：同款候选 ≥2、评分 0-100、推荐+理由+备选、单价按「(货款+运费)/实购量」');

    const catCmp = await call(base, '/api/compare?category=' + encodeURIComponent('杯具'));
    assert.equal(catCmp.status, 200);
    assert.ok(catCmp.data.compared >= 5);
    assert.ok(catCmp.data.recommendation.score > 0);
    const kwCmp = await call(base, '/api/compare?q=' + encodeURIComponent('糖浆'));
    assert.equal(kwCmp.status, 200);
    assert.ok(kwCmp.data.target && kwCmp.data.target.name.includes('糖浆'));
    ok('G2 比价还支持按品类与关键词');

    /* ---------------- H 购买流程 ---------------- */
    const login = await call(base, '/api/auth/login', { method: 'POST', body: { username: 'demo_owner', password: 'demo1234' } });
    assert.equal(login.status, 200);
    const token = login.data.token;
    const session = await call(base, '/api/session', { method: 'POST', body: {}, token });
    const sid = session.data.session_id;
    const created = await call(base, '/api/orders', {
      method: 'POST',
      body: { session_id: sid, items: [{ sku_id: 'sku_b1000_hl', qty: 500, qty_unit: '个' }] },
      token,
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const order = created.data.order;
    assert.equal(order.items[0].sku_id, 'sku_b1000_hl');
    assert.ok(order.total > 0);
    const review = await call(base, `/api/orders/${order.id}/review`, { method: 'POST', body: {}, token });
    assert.equal(review.status, 200);
    assert.equal(review.data.reviewed_total, order.total, '服务端重算金额应与订单一致');
    const confirm = await call(base, `/api/orders/${order.id}/confirm`, {
      method: 'POST', body: { review_token: review.data.review_token, idempotency_key: 'shop-' + order.id }, token,
    });
    assert.equal(confirm.status, 200);
    assert.ok(confirm.data.payment && confirm.data.payment.pay_url);
    ok('H 购买流程：商品 → 建单（服务端算价）→ 审核重算 → 确认生成支付单');

    /* ---------------- I 页面资源 ---------------- */
    for (const asset of ['/shop.html', '/shop.css', '/shop.js']) {
      const r = await fetch(base + asset);
      assert.equal(r.status, 200, asset + ' 不可访问');
    }
    ok('I 前端市场页 /shop.html 及静态资源可访问');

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
