#!/usr/bin/env node
'use strict';
/**
 * AI 付 · 支付链路助手（零依赖）
 *
 * 用途：把「订单 → 收银台链接 → 支付宝接管支付」这一段跑成两条可复制的命令。
 *
 * 用法：
 *   # 从服务端取收银台链接（需要服务已启动 + SKILL_TOKEN）
 *   node scripts/aipay-link.js --order ord_xxxx
 *
 *   # 手上已有链接（比如人已经点过审核页）
 *   node scripts/aipay-link.js --link "https://openapi.alipay.com/gateway.do?..." --amount 128.50 --info "打包盒 500个"
 *
 * 环境变量：
 *   SKILL_BASE_URL  默认 http://127.0.0.1:8787
 *   SKILL_TOKEN     与服务端 .env 一致（--order 模式必需）
 *
 * 说明：本脚本只「打印」alipay-bot 命令，不会替你执行支付；
 *      支付宝端由用户授权与确认，任何脚本都不能代替（这是产品红线）。
 */

const { spawnSync } = require('child_process');

function argOf(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : fallback;
}

const BASE = (process.env.SKILL_BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const TOKEN = process.env.SKILL_TOKEN || '';

function hasAlipayBot() {
  const r = spawnSync('alipay-bot', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0;
}

async function fromOrder(orderId) {
  if (!TOKEN) throw new Error('缺少 SKILL_TOKEN 环境变量（服务端 .env 也要配同名值）');
  const res = await fetch(`${BASE}/api/skill/cashier`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-skill-token': TOKEN },
    body: JSON.stringify({ order_id: orderId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data || data.ok !== true) {
    const err = (data && (data.message || data.error)) || `HTTP ${res.status}`;
    throw new Error(`取收银台链接失败：${err}`);
  }
  return data;
}

function printCommands(link, amount, info) {
  const flags = `--payment-link "${link}" --merchant-info "${info}" --amount "${amount}"`;
  console.log('\n=== 第 1 步：压缩支付链接（拿到支付短链）===\n');
  console.log(`alipay-bot trigger-payment-signal ${flags}\n`);
  console.log('=== 第 2 步：交给支付宝接管支付（用户授权 + 支付确认）===\n');
  console.log(`alipay-bot submit-payment --payment-link <第 1 步返回的支付短链> --intent-summary "${info}"\n`);
  console.log('=== 第 3 步：确认结果（不要凭页面跳转判断）===\n');
  console.log(`curl -s "${BASE}/api/skill/status/<order_id>" -H "x-skill-token: $SKILL_TOKEN"\n`);
}

(async () => {
  const orderId = argOf('order');
  let link = argOf('link');
  let amount = argOf('amount');
  let info = argOf('info');

  if (orderId) {
    const d = await fromOrder(orderId);
    link = d.cashier_url;
    amount = d.amount;
    info = info || `蚁有数 · ${(d.order.items || []).map((i) => i.name).join('、')} · ¥${amount}`;
    console.log(`订单 ${d.order.order_no} · 金额 ¥${amount}`);
    console.log(`支付模式：${d.pay_label}（is_real=${d.is_real}）`);
  }

  if (!link) {
    console.error('用法：node scripts/aipay-link.js --order ord_xxx   （或 --link <url> --amount <元> --info <描述>）');
    process.exit(1);
  }
  amount = Number(amount || 0).toFixed(2);
  info = info || `蚁有数 · ¥${amount}`;

  if (!link.startsWith('http')) {
    console.error('链接必须以 http(s):// 开头');
    process.exit(1);
  }

  printCommands(link, amount, info);

  if (!hasAlipayBot()) {
    console.log('提示：本机还没有 alipay-bot 命令，先执行 →');
    console.log('  npx -y @alipay/agent-payment@latest install\n');
  }
})().catch((e) => {
  console.error(e.message || String(e));
  process.exit(1);
});
