'use strict';
/**
 * 本地模拟支付宝网关
 *
 * 作用：在没有商户资质的情况下，提供一个「会真实验签、真实签名」的交易对手，
 *      让整条支付链路（签名 → 网关验签 → 异步通知签名 → 商户验签）可以端到端跑通。
 *
 * 它不做的事：不联网、不产生真实资金流、不代表支付宝官方行为。
 * 界面与日志中均明确标注「模拟」。真实接入时把网关地址换成官方地址即可，
 * 商户侧代码（client.js / payment.js）无需修改。
 */

const http = require('http');
const crypto = require('crypto');
const keys = require('./keys');
const signer = require('./sign');

const trades = new Map();

function nowStr(ts) {
  const d = new Date(ts || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function envelope(ok, title, message) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{margin:0;font-family:-apple-system,"PingFang SC",sans-serif;background:#F3F5F9;color:#101828;
       display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
  .card{background:#fff;border-radius:18px;max-width:420px;width:100%;padding:28px 24px;text-align:center;
        box-shadow:0 12px 40px rgba(16,24,40,.10)}
  .flag{display:inline-block;background:#FFF6E8;color:#8A4B00;font-size:12px;padding:4px 10px;border-radius:99px;margin-bottom:16px}
  h1{font-size:17px;margin:0 0 10px;font-weight:600}
  p{font-size:13.5px;color:#556072;line-height:1.7;margin:0}
  code{background:#F4F6FA;padding:2px 6px;border-radius:5px;font-size:12px}
</style></head><body><div class="card">
<div class="flag">模拟支付宝网关 · 非真实交易</div>
<h1>${esc(title)}</h1><p>${message}</p>
</div></body></html>`;
}

/** 网关入口：验签 → 建单 → 渲染收银台 */
function handleGateway(params) {
  const k = keys.load();

  if (!params.sign) {
    return { status: 400, html: envelope(false, '缺少签名', '请求未携带 <code>sign</code> 参数。') };
  }
  if (!signer.verify(params, k.appPublic)) {
    return {
      status: 400,
      html: envelope(false, '验签失败', '网关用应用公钥验签未通过，签名与参数不匹配。<br>这类请求在真实环境会被支付宝直接拒绝。'),
      verified: false,
    };
  }
  if (String(params.app_id) !== String(k.appId)) {
    return { status: 400, html: envelope(false, '应用不匹配', 'app_id 与网关登记的应用不一致。'), verified: true };
  }

  let biz;
  try {
    biz = JSON.parse(params.biz_content);
  } catch (e) {
    return { status: 400, html: envelope(false, '参数错误', 'biz_content 不是合法 JSON。'), verified: true };
  }

  const amount = Number(biz.total_amount);
  if (!biz.out_trade_no || !(amount > 0)) {
    return { status: 400, html: envelope(false, '参数缺失', '缺少 out_trade_no 或金额不合法。'), verified: true };
  }

  const trade = {
    out_trade_no: biz.out_trade_no,
    trade_no: '2026' + String(Date.now()).slice(-12) + String(Math.floor(Math.random() * 900) + 100),
    total_amount: amount.toFixed(2),
    subject: biz.subject || '商品',
    status: 'created',
    created_at: Date.now(),
    paid_at: null,
    notify_url: params.notify_url,
    verified: true,
  };
  trades.set(trade.out_trade_no, trade);

  return { status: 200, html: cashierHtml(trade, params), trade, verified: true };
}

function cashierHtml(t, params) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>模拟支付宝收银台</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,"PingFang SC",sans-serif;background:#F3F5F9;color:#101828;
       display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px}
  .card{background:#fff;border-radius:20px;max-width:400px;width:100%;overflow:hidden;
        box-shadow:0 14px 44px rgba(16,24,40,.12)}
  .top{background:#1677FF;color:#fff;padding:22px 20px 26px;text-align:center}
  .top .lb{font-size:12px;opacity:.85}
  .top .amt{font-size:38px;font-weight:600;letter-spacing:-1px;margin:6px 0 6px}
  .top .amt i{font-size:20px;font-style:normal;font-weight:500;margin-right:2px}
  .top .sub{font-size:12px;opacity:.8}
  .body{padding:18px 20px 0}
  .flag{display:flex;gap:7px;background:#FFF6E8;color:#8A4B00;border-radius:10px;padding:9px 11px;
        font-size:12.5px;line-height:1.55;margin-bottom:14px}
  .row{display:flex;justify-content:space-between;font-size:13px;padding:7px 0;border-bottom:1px solid #F0F3F8}
  .row span:first-child{color:#8B95A5}
  .row span:last-child{font-variant-numeric:tabular-nums}
  .ok{display:flex;gap:7px;background:#E8F8F2;color:#0B6B4B;border-radius:10px;padding:9px 11px;
      font-size:12.5px;line-height:1.55;margin-top:14px}
  .foot{padding:16px 20px 20px;display:flex;flex-direction:column;gap:9px}
  button{width:100%;padding:12px;border:none;border-radius:11px;font-size:14.5px;font-weight:600;
         font-family:inherit;cursor:pointer}
  .pay{background:#1677FF;color:#fff}
  .pay:hover{background:#0B57CC}
  .cancel{background:#F2F5FA;color:#556072}
  .note{font-size:11px;color:#A9B2C0;text-align:center;line-height:1.6;margin-top:2px}
</style></head><body>
<div class="card">
  <div class="top">
    <div class="lb">模拟支付宝 · 演示收银台</div>
    <div class="amt"><i>¥</i>${esc(t.total_amount)}</div>
    <div class="sub">${esc(t.subject)}</div>
  </div>
  <div class="body">
    <div class="flag"><span>⚠</span><span>这是本地模拟网关，不产生真实资金流。界面上方金额与订单均由商户签名后提交，网关已验签通过。</span></div>
    <div class="row"><span>商户订单号</span><span>${esc(t.out_trade_no)}</span></div>
    <div class="row"><span>收款方 app_id</span><span>${esc(String(params.app_id).slice(0, 12))}…</span></div>
    <div class="row"><span>签名算法</span><span>RSA2 (SHA256withRSA)</span></div>
    <div class="ok"><span>✓</span><span>网关已用应用公钥验签通过，请求参数未被篡改</span></div>
  </div>
  <div class="foot">
    <form method="POST" action="/mock-alipay/pay" style="margin:0">
      <input type="hidden" name="out_trade_no" value="${esc(t.out_trade_no)}">
      <button class="pay" type="submit">确认支付 ¥${esc(t.total_amount)}</button>
    </form>
    <form method="POST" action="/mock-alipay/close" style="margin:0">
      <input type="hidden" name="out_trade_no" value="${esc(t.out_trade_no)}">
      <button class="cancel" type="submit">取消支付</button>
    </form>
    <div class="note">支付成功后，网关会向商户 notify_url 发送带签名的异步通知</div>
  </div>
</div></body></html>`;
}

function findTrade(outTradeNo) {
  return trades.get(outTradeNo) || null;
}

/** 组装并签名异步通知参数 */
function buildNotify(trade) {
  const k = keys.load();
  const p = {
    notify_time: nowStr(),
    notify_type: 'trade_status_sync',
    notify_id: crypto.randomBytes(12).toString('hex'),
    app_id: k.appId,
    charset: 'utf-8',
    version: '1.0',
    sign_type: 'RSA2',
    trade_no: trade.trade_no,
    out_trade_no: trade.out_trade_no,
    trade_status: 'TRADE_SUCCESS',
    total_amount: trade.total_amount,
    seller_id: '2088000000000000',
    buyer_id: '2088100000000000',
    gmt_create: nowStr(trade.created_at),
    gmt_payment: nowStr(trade.paid_at || Date.now()),
    subject: trade.subject,
  };
  p.sign = signer.sign(p, k.alipayPrivate);
  return p;
}

/** 向商户 notify_url 发送异步通知 */
function sendNotify(url, params) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return resolve({ ok: false, error: 'bad_notify_url' });
    }
    const body = new URLSearchParams(params).toString();
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 5000,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ ok: data.trim() === 'success', status: res.statusCode, body: data.trim() }));
      }
    );
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });
    req.write(body);
    req.end();
  });
}

/** 支付：改状态 → 签通知 → 推给商户 */
async function pay(outTradeNo) {
  const t = trades.get(outTradeNo);
  if (!t) return { ok: false, error: 'trade_not_exist' };
  if (t.status === 'closed') return { ok: false, error: 'trade_closed' };
  if (t.status === 'paid') return { ok: true, already: true, trade: t };

  t.status = 'paid';
  t.paid_at = Date.now();

  const notify = buildNotify(t);
  const r = await sendNotify(t.notify_url, notify);

  return { ok: true, trade: t, notify, notifyResult: r };
}

function close(outTradeNo) {
  const t = trades.get(outTradeNo);
  if (t) t.status = 'closed';
  return { ok: true, trade: t };
}

function listTrades() {
  return [...trades.values()].sort((a, b) => b.created_at - a.created_at);
}

/** 支付完成页 */
function resultPage(trade, notifyOk, notifyResult, titleOverride) {
  const okTitle = titleOverride || '支付成功';
  const notifyLine = notifyOk
    ? '已向商户发送带签名的异步通知，商户验签通过并返回 success'
    : notifyOk === false
    ? `通知商户失败：${esc((notifyResult && (notifyResult.error || notifyResult.body)) || '未知原因')}`
    : '未发送通知';

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(okTitle)}</title>
<style>
  body{margin:0;font-family:-apple-system,"PingFang SC",sans-serif;background:#F3F5F9;color:#101828;
       display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
  .card{background:#fff;border-radius:20px;max-width:400px;width:100%;padding:30px 24px;text-align:center;
        box-shadow:0 14px 44px rgba(16,24,40,.10)}
  .ico{width:52px;height:52px;border-radius:50%;margin:0 auto 14px;display:grid;place-items:center;
       background:#E8F8F2;color:#00A870;font-size:24px}
  .ico.warn{background:#FFF6E8;color:#B25E00}
  h1{font-size:17px;margin:0 0 8px;font-weight:600}
  .amt{font-size:26px;font-weight:600;margin:6px 0 10px;font-variant-numeric:tabular-nums}
  p{font-size:12.5px;color:#556072;line-height:1.7;margin:0 0 4px}
  .flag{display:inline-block;background:#FFF6E8;color:#8A4B00;font-size:11.5px;padding:4px 10px;
        border-radius:99px;margin-bottom:16px}
  a.btn{display:block;margin-top:16px;padding:11px;border-radius:11px;background:#1677FF;color:#fff;
        text-decoration:none;font-size:14px;font-weight:600}
  a.ghost{background:#F2F5FA;color:#556072;margin-top:8px}
</style></head><body><div class="card">
  <div class="flag">模拟支付宝网关 · 非真实交易</div>
  <div class="ico${okTitle === '支付成功' ? '' : ' warn'}">${okTitle === '支付成功' ? '✓' : '!'}</div>
  <h1>${esc(okTitle)}</h1>
  ${trade ? `<div class="amt">¥${esc(trade.total_amount)}</div>` : ''}
  <p>${notifyLine}</p>
  ${trade ? `<p style="margin-top:8px;font-size:11.5px;color:#A9B2C0">商户订单号 ${esc(trade.out_trade_no)}</p>` : ''}
  <a class="btn" href="/api/alipay/return?out_trade_no=${esc((trade && trade.out_trade_no) || '')}">返回商家查看订单</a>
</div></body></html>`;
}

/** 简单错误页 */
function errorPage(title, message) {
  return envelope(false, title || '处理失败', esc(message || '未知错误'));
}

module.exports = {
  handleGateway,
  cashierHtml,
  findTrade,
  buildNotify,
  sendNotify,
  pay,
  close,
  listTrades,
  resultPage,
  errorPage,
  trades,
};
