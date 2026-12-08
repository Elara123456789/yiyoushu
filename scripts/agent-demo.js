#!/usr/bin/env node
'use strict';
/**
 * 外部智能体 · Agent Pay 全链路演示（零依赖）
 *
 * 它扮演的是「别的 Agent」：不是蚁有数自己，而是一个只有 SKILL.md + 令牌的第三方智能体。
 * 链路严格对齐官方「商家接入 PC 端智能体」：
 *
 *   发现服务(manifest) → 读 SKILL.md → 选品 → 建单 → 取收银台
 *   → alipay-bot trigger-payment-signal（链接压缩）→ alipay-bot submit-payment（支付宝接管）
 *   → 异步通知/主动查询确认 → 交付回执
 *
 * 用法：
 *   node scripts/agent-demo.js                        # 默认选「打包盒」，建 500 个
 *   node scripts/agent-demo.js --keyword 手套 --qty 10
 *   node scripts/agent-demo.js --autopay              # 本地模拟模式下自动完成付款（仅演示用）
 *   node scripts/agent-demo.js --json                 # 输出结构化结果（便于录屏/存档）
 *
 * 环境变量：
 *   SKILL_BASE_URL  默认 http://127.0.0.1:8787
 *   SKILL_TOKEN     与服务端 .env 一致
 *
 * 红线：脚本不会伪造支付成功。--autopay 只在本地模拟网关（local_signed_simulation）下
 *       走一次真实签名的回调，用来演示"通知→验签→入账"这一段；真实模式下它只做轮询。
 */

const BASE = (process.env.SKILL_BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const TOKEN = process.env.SKILL_TOKEN || '';
const JSON_OUT = process.argv.includes('--json');
const AUTOPAY = process.argv.includes('--autopay');
const NO_WAIT = process.argv.includes('--no-wait');

function argOf(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : fallback;
}

const t0 = Date.now();
const steps = [];
let stepNo = 0;

function log(text, extra) {
  if (JSON_OUT) return;
  const ms = String(Date.now() - t0).padStart(6, ' ');
  console.log(`${ms}ms  ${text}${extra ? '\n         ' + extra : ''}`);
}

function step(name, ok, detail) {
  stepNo += 1;
  steps.push({ no: stepNo, name, ok, detail, at_ms: Date.now() - t0 });
  log(`${ok ? '✓' : '✗'} [${stepNo}] ${name}`, detail);
}

async function call(method, path, body, { auth = true } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth) headers['x-skill-token'] = TOKEN;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = { raw: text };
  }
  return { status: res.status, data };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!JSON_OUT) {
    console.log('\n═══ 外部智能体 · Agent Pay 链路演示 ═══');
    console.log(`服务端 ${BASE}  |  令牌 ${TOKEN ? TOKEN.slice(0, 4) + '****' : '(缺失)'}\n`);
  }
  if (!TOKEN) throw new Error('缺少 SKILL_TOKEN 环境变量（要与服务端 .env 一致）');

  // 1 发现服务
  const man = await call('GET', '/api/skill/manifest', undefined, { auth: false });
  const m = man.data || {};
  step('发现服务（GET /api/skill/manifest）', man.status === 200, `${m.name || '?'} · ${(m.tools || []).length} 个工具 · 支付 ${m.payment ? m.payment.product : '?'}`);

  // 2 读 SKILL.md（Agent 的说明书）
  const md = await fetch(BASE + '/api/skill/skill-md').then((r) => r.text()).catch(() => '');
  step('读取 SKILL.md', md.length > 500, `${md.length} 字符${md.includes('alipay-bot') ? ' · 含 alipay-bot 交接说明' : ''}`);

  // 3 选品
  const keyword = argOf('keyword', '打包盒');
  const prods = await call('POST', '/api/skill/products', { keyword });
  const items = (prods.data && prods.data.items) || [];
  if (!items.length) throw new Error(`没有匹配「${keyword}」的商品`);
  const pick = items[0];
  step('选品（list_products）', true, `${items.length} 个候选 → ${pick.name} ¥${pick.unit_price}/${pick.base_unit}，起订 ${pick.moq}`);
  if (JSON_OUT) console.log(JSON.stringify({ choose: pick }, null, 2));

  // 4 建单
  const qty = Number(argOf('qty', pick.moq)) || pick.moq;
  const draft = await call('POST', '/api/skill/draft', { items: [{ sku_id: pick.sku_id, qty }] });
  if (draft.status !== 200) throw new Error('建单失败：' + JSON.stringify(draft.data).slice(0, 200));
  const order = draft.data.order;
  step('建草稿单（create_draft_order）', true, `${order.order_no} · ${qty}${pick.base_unit} · 服务端计价 ¥${order.total}`);

  // 5 取收银台（review + confirm）
  const cashier = await call('POST', '/api/skill/cashier', { order_id: order.order_id });
  if (cashier.status !== 200 || !cashier.data.ok) throw new Error('取收银台失败：' + JSON.stringify(cashier.data).slice(0, 300));
  const c = cashier.data;
  step('生成收银台（create_cashier_url）', true, `金额 ¥${c.amount} · 模式 ${c.pay_label}`);

  // 6 打印 alipay-bot 交接命令（这是"支付宝接管支付"的那一步）
  step('生成 alipay-bot 交接命令', true, '见下方两条命令（真实环境由 alipay-bot 执行）');
  if (!JSON_OUT) {
    console.log('\n  ┌─ alipay-bot step 1 ─────────────────────────────────────────');
    console.log('  │ ' + (c.next && c.next.step1));
    console.log('  └─────────────────────────────────────────────────────────────');
    console.log('  ┌─ alipay-bot step 2 ─────────────────────────────────────────');
    console.log('  │ ' + (c.next && c.next.step2));
    console.log('  └─────────────────────────────────────────────────────────────\n');
  }

  // 7 支付（真实环境=用户在支付宝里付款；本地模拟=走一次真实签名的回调）
  const isLocal = String(c.pay_mode || '').includes('local');
  if (AUTOPAY && isLocal) {
    await fetch(c.cashier_url).catch(() => null); // 打开收银台 → 模拟网关建交易
    const pay = await fetch(BASE + '/mock-alipay/pay', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ out_trade_no: order.order_no }).toString(),
    }).catch(() => null);
    step('本地模拟收银台付款（真实签名回调）', !!pay && pay.status === 200, pay ? `HTTP ${pay.status}` : '请求失败');
  } else if (!JSON_OUT) {
    console.log('  ⏳ 等待付款（真实环境请在这个页面用支付宝完成支付）：');
    console.log('     ' + c.cashier_url.slice(0, 120) + (c.cashier_url.length > 120 ? '…' : '') + '\n');
  }

  // 8 轮询确认（支付结果的唯一可信来源）
  let final = null;
  if (!NO_WAIT) {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const st = await call('GET', `/api/skill/status/${order.order_id}`);
      final = st.data;
      if (final && final.payment && ['paid', 'failed', 'closed', 'refund_needed'].includes(final.payment.status)) break;
      await sleep(1500);
    }
    const paid = !!(final && final.paid);
    step('轮询确认支付结果（get_payment_status）', paid, paid ? `trade_no ${final.payment.trade_no}` : `当前 ${final && final.payment ? final.payment.status : '无支付单'}`);
    if (final && final.advice) log(`\n  智能体收到建议：${final.advice}`);
  }

  // 9 交付回执
  const receipt = {
    service: 'yiyoushu-purchase',
    order_no: order.order_no,
    amount: c.amount,
    paid: !!(final && final.paid),
    trade_no: final && final.payment ? final.payment.trade_no : null,
    pay_mode: c.pay_mode,
    delivery: '采购单已生成，商家可继续确认发货 → 收货 → 库存与记忆更新',
    elapsed_ms: Date.now() - t0,
    steps,
  };
  step('生成交付回执', true, `${receipt.paid ? '已支付' : '待支付'} · 全程 ${(receipt.elapsed_ms / 1000).toFixed(1)}s`);

  if (JSON_OUT) {
    console.log(JSON.stringify(receipt, null, 2));
  } else {
    console.log('\n═══ 交付回执 ═══');
    console.log(JSON.stringify({
      order_no: receipt.order_no,
      amount: receipt.amount,
      paid: receipt.paid,
      trade_no: receipt.trade_no,
      elapsed_ms: receipt.elapsed_ms,
    }, null, 2));
    console.log('\n提示：把这段输出截图/录屏，就是 Agent Pay 赛道「发现 → 下单 → 支付 → 交付」的证据链。');
  }
}

main().catch((e) => {
  console.error('\n演示中断：' + (e.message || e));
  if (steps.length) console.error('已完成步骤：' + steps.map((s) => s.name).join(' → '));
  process.exit(1);
});
