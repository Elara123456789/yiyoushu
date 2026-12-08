'use strict';
/**
 * 支付上翻适配层（对应官方《商家接入 PC 端智能体》里的 SKILL/references/create-cashier-url.js）
 *
 * 职责只有一件事：把 `alipay.trade.page.pay` 产出的 **pageRedirectionData** 变成
 * 可以被 `alipay-bot submit-payment` 消费的**支付短链**。
 *
 * 为什么需要这一步（官方原文）：
 *   "取 alipay.trade.page.pay 接口返回的 pageRedirectionData 字段，为了防止
 *    pageRedirectionData 过长，需要唤起支付宝 alipay-bot trigger-payment-signal
 *    命令做链接压缩，得到支付短链。"
 *
 * 两种用法：
 *  1) 作为模块：const { createCashierUrl } = require('./references/create-cashier-url');
 *  2) 作为命令：node SKILL/references/create-cashier-url.js --order ord_xxx
 *
 * 环境变量：SKILL_BASE_URL、SKILL_TOKEN（--order 模式需要）
 */

const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = (process.env.SKILL_BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const TOKEN = process.env.SKILL_TOKEN || '';

/**
 * 找 alipay-bot 可执行文件。
 * 刚装完 CLI 的终端里 PATH 可能还没刷新，所以除了 PATH 还会去默认安装目录找一遍。
 */
let BOT_CACHE = null;
function resolveBot() {
  if (BOT_CACHE) return BOT_CACHE;
  if (process.env.ALIPAY_BOT_BIN) return (BOT_CACHE = process.env.ALIPAY_BOT_BIN);

  const exe = process.platform === 'win32' ? 'alipay-bot.exe' : 'alipay-bot';
  const dirs = [
    path.join(os.homedir(), '.openclaw-autoclaw', 'alipay-bot-cli', 'bin'),
    path.join(os.homedir(), '.alipay', 'alipay-bot-cli', 'bin'),
  ];
  for (const d of dirs) {
    const p = path.join(d, exe);
    if (fs.existsSync(p)) return (BOT_CACHE = p);
  }
  return (BOT_CACHE = 'alipay-bot');
}

/** 拼一条可安全交给 shell 的命令（Windows 上路径可能带空格，统一加引号）。 */
function q(s) {
  return '"' + String(s == null ? '' : s).replace(/["&|<>^`]/g, '') + '"';
}

function runBot(args) {
  const bin = resolveBot();
  const cmd = [bin.includes(' ') ? q(bin) : bin]
    .concat(args.map((a) => (a && a.includes(' ') ? q(a) : a)))
    .join(' ');
  return execSync(cmd, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** alipay.trade.page.pay 的 GET 形态就是完整 URL；POST 形态是自动提交的 form html，这里都兼容。 */
function extractUrl(data) {
  if (!data) return null;
  const s = String(data).trim();
  if (/^https?:\/\//i.test(s)) return s;
  const m = s.match(/action\s*=\s*["']([^"']+)["']/i)
    || s.match(/location(?:\.href)?\s*=\s*["']([^"']+)["']/i)
    || s.match(/https?:\/\/[^\s"'<>]+/i);
  return m ? (m[1] || m[0]) : null;
}

function botAvailable() {
  try {
    runBot(['--version']);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * 调 alipay-bot 压缩支付链接。
 * @returns {{ok:boolean, short_link?:string, raw?:string, error?:string}}
 */
function compressLink(pageRedirectionData, { merchantInfo, amount } = {}) {
  const link = extractUrl(pageRedirectionData);
  if (!link) return { ok: false, error: 'INVALID_PAGE_REDIRECTION_DATA' };

  if (!botAvailable()) {
    return {
      ok: false,
      error: 'ALIPAY_BOT_NOT_FOUND',
      hint: '先执行：npx -y @alipay/agent-payment@latest install',
      command: buildCommand(link, merchantInfo, amount),
    };
  }

  try {
    const out = runBot([
      'trigger-payment-signal',
      '--payment-link', q(link),
      '--merchant-info', q(merchantInfo || ''),
      '--amount', q(String(amount || '')),
    ]);
    // 实测 alipay-bot 0.4.9 返回：{ degraded, paymentLink: "alipay_xxx", success }
    // 注意：它不是把链接缩成 URL，而是生成一个**支付别名**（本地 alias），供 submit-payment 用。
    try {
      const j = JSON.parse(out);
      const alias = j.paymentLink || j.payment_link;
      if (alias) return { ok: true, payment_link: String(alias), degraded: !!j.degraded, raw: out };
      const short = j.shortLink || j.short_link || j.url;
      if (short) return { ok: true, payment_link: String(short), degraded: false, raw: out };
    } catch (e) { /* 非 JSON，按纯文本处理 */ }
    const line = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
    if (line && /^(https?:\/\/|alipay_)/i.test(line)) return { ok: true, payment_link: line, degraded: false, raw: out };
    return { ok: false, error: 'UNPARSABLE_BOT_OUTPUT', raw: out };
  } catch (e) {
    return { ok: false, error: 'BOT_CALL_FAILED', message: (e && e.message) || String(e) };
  }
}

function buildCommand(link, merchantInfo, amount) {
  return `alipay-bot trigger-payment-signal --payment-link "${link}" --merchant-info "${merchantInfo || ''}" --amount "${amount || ''}"`;
}

/**
 * 主入口：给订单号取收银台（调蚁有数服务端）→ 压缩成短链。
 * @param {{orderId?:string, pageRedirectionData?:string, merchantInfo?:string, amount?:string, compress?:boolean}} opts
 */
async function createCashierUrl(opts = {}) {
  const { orderId, merchantInfo, compress = true } = opts;
  let pageRedirectionData = opts.pageRedirectionData;
  let amount = opts.amount;
  let info = merchantInfo;
  let order = null;

  if (!pageRedirectionData) {
    if (!orderId) throw new Error('需要 orderId 或 pageRedirectionData');
    if (!TOKEN) throw new Error('缺少 SKILL_TOKEN');

    const res = await fetch(`${BASE}/api/skill/cashier`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-skill-token': TOKEN },
      body: JSON.stringify({ order_id: orderId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data || data.ok !== true) {
      throw new Error('取收银台失败：' + ((data && (data.message || data.error)) || `HTTP ${res.status}`));
    }
    pageRedirectionData = data.pageRedirectionData || data.cashier_url;
    amount = data.amount;
    order = data.order || null;
    info = info || `蚁有数 · ${(order && order.items || []).map((i) => i.name).join('、')} · ¥${amount}`;
  }

  const link = extractUrl(pageRedirectionData);
  const out = {
    ok: true,
    order,
    amount,
    page_redirection_length: link ? link.length : 0,
    pageRedirectionData: link,
    merchant_info: info,
    payment_link: null,        // alipay-bot 生成的支付别名（alipay_xxx），交给 submit-payment
    degraded: null,            // true = 安全信号上报降级，仍可继续走 submit-payment
    bot_available: compress ? botAvailable() : false,
    submit_command: `alipay-bot submit-payment --payment-link <payment_link> --intent-summary "${info || ''}"`,
  };

  if (compress && link) {
    const r = compressLink(link, { merchantInfo: info, amount });
    if (r.ok) {
      out.payment_link = r.payment_link;
      out.degraded = r.degraded;
    } else {
      Object.assign(out, { compress_error: r.error, compress_hint: r.hint, trigger_command: r.command });
    }
  }
  return out;
}

module.exports = { createCashierUrl, compressLink, extractUrl, botAvailable, buildCommand };

/* --------------------------- CLI --------------------------- */

function argOf(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : fallback;
}

if (require.main === module) {
  const orderId = argOf('order');
  const link = argOf('link');
  const amount = argOf('amount');
  const info = argOf('info');
  const noBot = process.argv.includes('--no-bot');

  createCashierUrl({
    orderId,
    pageRedirectionData: link,
    amount,
    merchantInfo: info,
    compress: !noBot,
  })
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => {
      console.error('失败：' + (e.message || e));
      process.exit(1);
    });
}
