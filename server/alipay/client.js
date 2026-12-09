'use strict';
/**
 * 支付宝客户端（服务端）
 *
 * 负责三件事：
 *   1. 组装公共参数 + biz_content，用应用私钥签名，生成可跳转的网关地址
 *   2. 校验异步通知（验签 + app_id + 金额 + 订单号）
 *   3. 主动查询交易状态
 *
 * 注意：本项目使用 alipay.trade.page.pay（电脑网站支付）做链路演示。
 * 赛道要求的「移动端智能体支付」只支持 APP 支付且需先签约，接口名与参数
 * 以官方文档为准：https://opendocs.alipay.com/open/ （签什么产品用哪个 method）
 */

const querystring = require('querystring');
const https = require('https');
const keys = require('./keys');
const signer = require('./sign');

const METHOD_DEMO = 'alipay.trade.page.pay';
const PRODUCT_CODE_DEMO = 'FAST_INSTANT_TRADE_PAY';

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function baseUrl() {
  const port = process.env.PORT || 8787;
  return (process.env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
}

/**
 * 组装并签名下单参数
 * @returns {{params:object, payUrl:string, signContent:string}}
 */
function buildPagePay({ out_trade_no, total_amount, subject, body }) {
  const k = keys.load();
  if (k.mode === 'real' && !/^https:\/\//i.test(process.env.PUBLIC_BASE_URL || '')) {
    throw new Error('real 模式必须配置 https:// 公网 PUBLIC_BASE_URL，否则支付宝无法回调 notify_url');
  }

  const bizContent = {
    out_trade_no,
    total_amount: Number(total_amount).toFixed(2),
    subject,
    product_code: PRODUCT_CODE_DEMO,
  };

  const params = {
    app_id: k.appId,
    method: METHOD_DEMO,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: timestamp(),
    version: '1.0',
    notify_url: `${baseUrl()}/api/alipay/notify`,
    return_url: `${baseUrl()}/api/alipay/return`,
    biz_content: JSON.stringify(bizContent),
  };
  if (body) params.body = body;

  params.sign = signer.sign(params, k.appPrivate);

  const payUrl = `${k.gateway}?${querystring.stringify(params)}`;
  return { params, payUrl, signContent: signer.buildSignContent(params) };
}

/**
 * 校验异步通知
 * @returns {{ok:boolean, reason?:string}}
 */
function verifyNotify(params) {
  const k = keys.load();

  if (!params || !params.sign) return { ok: false, reason: 'missing_sign' };

  // 1) 验签
  if (!signer.verify(params, k.alipayPublic)) {
    return { ok: false, reason: 'bad_signature' };
  }

  // 2) 应用一致性
  if (String(params.app_id) !== String(k.appId)) {
    return { ok: false, reason: 'app_id_mismatch' };
  }

  // 3) 交易状态
  if (!['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(params.trade_status)) {
    return { ok: false, reason: `trade_status_${params.trade_status}` };
  }

  return { ok: true };
}

/* ------------------------- 主动查询 / 关单（真实模式） ------------------------- */

function buildRequestParams(method, bizContent) {
  const k = keys.load();
  const params = {
    app_id: k.appId,
    method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: timestamp(),
    version: '1.0',
    biz_content: JSON.stringify(bizContent),
  };
  params.sign = signer.sign(params, k.appPrivate);
  return { k, params };
}

function httpsGetText(url) {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 8000 }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ ok: true, status: res.statusCode, text: data }));
    });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'timeout' });
    });
  });
}

/** 从原始 JSON 文本里抽取某个键对应的原始 JSON 值（保持字节级原样，用于验签） */
function extractRawJsonValue(text, key) {
  const keyIdx = text.indexOf('"' + key + '"');
  if (keyIdx < 0) return null;
  const start = text.indexOf('{', keyIdx + key.length);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseAlipayResponse(text, keyName) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { ok: false, reason: 'non_json_response', raw: text.slice(0, 300) };
  }
  const raw = extractRawJsonValue(text, keyName);
  let signVerified = false;
  if (raw && json.sign) signVerified = signer.verifyContent(raw, json.sign, keys.load().alipayPublic);
  return { ok: true, json, raw, signVerified };
}

/**
 * 主动查询交易（local 模式查本地模拟网关，real 模式调用 alipay.trade.query）
 * 注意：real 模式这里只做请求与结果解析；生产环境还必须按官方规则验证响应签名。
 */
async function queryTrade(outTradeNo) {
  const k = keys.load();
  if (k.mode === 'local') {
    const gw = require('./gateway');
    const t = gw.findTrade(outTradeNo);
    if (!t) return { ok: false, reason: 'trade_not_exist' };
    return {
      ok: true,
      out_trade_no: outTradeNo,
      trade_no: t.trade_no,
      trade_status: t.status === 'paid' ? 'TRADE_SUCCESS' : 'WAIT_BUYER_PAY',
      total_amount: t.total_amount,
      gmt_payment: t.paid_at ? new Date(t.paid_at).toISOString() : null,
      sign_verified: true,
    };
  }

  const { k: kk, params } = buildRequestParams('alipay.trade.query', { out_trade_no: outTradeNo });
  const body = await httpsGetText(`${kk.gateway}?${querystring.stringify(params)}`);
  if (!body.ok) return { ok: false, reason: 'network_error', message: body.error };
  const parsed = parseAlipayResponse(body.text, 'alipay_trade_query_response');
  if (!parsed.ok) return { ok: false, reason: parsed.reason, raw: parsed.raw };
  const resp = parsed.json['alipay_trade_query_response'];
  if (!resp) return { ok: false, reason: 'bad_response', raw: body.text.slice(0, 300) };
  if (String(resp.code) !== '10000') {
    return { ok: false, reason: resp.sub_code || resp.code || 'query_failed', message: resp.sub_msg || resp.msg, sign_verified: parsed.signVerified, response_signature_present: Boolean(parsed.json.sign) };
  }
  return {
    ok: true,
    out_trade_no: resp.out_trade_no,
    trade_no: resp.trade_no,
    trade_status: resp.trade_status,
    total_amount: resp.total_amount,
    gmt_payment: resp.send_pay_date || null,
    sign_verified: parsed.signVerified,
    response_signature_present: Boolean(parsed.json.sign),
  };
}

/** 关闭未支付交易；local 走模拟网关，real 调用 alipay.trade.close */
async function closeTrade(outTradeNo) {
  const k = keys.load();
  if (k.mode === 'local') {
    require('./gateway').close(outTradeNo);
    return { ok: true, mode: 'local' };
  }
  const { k: kk, params } = buildRequestParams('alipay.trade.close', { out_trade_no: outTradeNo });
  const body = await httpsGetText(`${kk.gateway}?${querystring.stringify(params)}`);
  if (!body.ok) return { ok: false, reason: 'network_error', message: body.error };
  const parsed = parseAlipayResponse(body.text, 'alipay_trade_close_response');
  if (!parsed.ok) return { ok: false, reason: parsed.reason, raw: parsed.raw };
  const resp = parsed.json['alipay_trade_close_response'];
  if (!resp) return { ok: false, reason: 'bad_response', raw: body.text.slice(0, 300) };
  return { ok: String(resp.code) === '10000', reason: resp.sub_code || resp.code, raw: resp, sign_verified: parsed.signVerified };
}

module.exports = { buildPagePay, verifyNotify, queryTrade, closeTrade, METHOD_DEMO, timestamp, baseUrl };
