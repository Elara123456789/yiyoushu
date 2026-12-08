#!/usr/bin/env node
'use strict';
/**
 * 支付宝签名自检（零依赖）
 *
 * 作用：把「我的签名到底被不被支付宝接受」变成一条命令，10 秒出结论。
 *      任何一次控制台改动（换密钥 / 改 appid）之后，跑一次就知道通没通。
 *
 * 用法：
 *   node scripts/check-alipay-sign.js            # 用当前 .env 配置实测
 *   node scripts/check-alipay-sign.js --keep     # 不落库，只测签名（默认会建一张草稿单）
 *
 * 判定依据（不看 HTTP 状态码，看页面内容——支付宝错误页也是 200）：
 *   ✅ 通过：页面里出现收银台特征（收款方 / 付款金额 / 确认付款 / 登录 等），且没有 invalid-signature
 *   ❌ 失败：出现 invalid-signature / 调试错误 / 验签出错
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const signer = require(path.join(ROOT, 'server', 'alipay', 'sign.js'));

function loadEnv() {
  const p = path.join(ROOT, '.env');
  if (!fs.existsSync(p)) throw new Error('缺少 .env，先跑 scripts/set-sandbox-env.js');
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function pem(text, kind) {
  const body = String(text).replace(/\\n/g, '\n').replace(/\s+/g, '');
  const lines = (body.match(/.{1,64}/g) || []).join('\n');
  if (kind === 'public') return `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----\n`;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

async function main() {
  const env = loadEnv();
  const appId = env.ALIPAY_APP_ID;
  const gateway = (env.ALIPAY_ENV || '').toLowerCase() === 'sandbox'
    ? 'https://openapi-sandbox.dl.alipaydev.com/gateway.do'
    : 'https://openapi.alipay.com/gateway.do';

  // 私钥可能被 \n 转义，先还原
  const privRaw = (env.ALIPAY_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  let priv;
  try {
    priv = privRaw.includes('BEGIN') ? crypto.createPrivateKey(privRaw) : crypto.createPrivateKey(pem(privRaw, 'private'));
  } catch (e) {
    // 也许是 PKCS#1
    const body = privRaw.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const lines = (body.match(/.{1,64}/g) || []).join('\n');
    priv = crypto.createPrivateKey(`-----BEGIN RSA PRIVATE KEY-----\n${lines}\n-----END RSA PRIVATE KEY-----\n`);
  }

  const pub = crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' });
  const pubB64 = pub.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');

  const outTradeNo = 'SELFTEST' + Date.now();
  const ts = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${ts.getFullYear()}-${p2(ts.getMonth() + 1)}-${p2(ts.getDate())} ${p2(ts.getHours())}:${p2(ts.getMinutes())}:${p2(ts.getSeconds())}`;

  const params = {
    app_id: appId,
    method: 'alipay.trade.page.pay',
    format: 'JSON',
    charset: 'utf-8',
    sign_type: 'RSA2',
    timestamp: stamp,
    version: '1.0',
    notify_url: (env.PUBLIC_BASE_URL || 'http://localhost:8787') + '/api/alipay/notify',
    return_url: (env.PUBLIC_BASE_URL || 'http://localhost:8787') + '/api/alipay/return',
    biz_content: JSON.stringify({
      out_trade_no: outTradeNo,
      total_amount: '0.01',
      subject: '签名自检',
      product_code: 'FAST_INSTANT_TRADE_PAY',
    }),
  };
  params.sign = signer.sign(params, crypto.createPrivateKey(priv.export({ type: 'pkcs8', format: 'pem' })));

  const content = signer.buildSignContent(params);
  const selfOk = signer.verifyContent(content, params.sign, pub);

  console.log('\n═══ 支付宝签名自检 ═══');
  console.log('app_id      :', appId);
  console.log('网关        :', gateway);
  console.log('模式        :', env.ALIPAY_ENV);
  console.log('私钥导出公钥:', pubB64.slice(0, 32) + '…' + pubB64.slice(-24));
  console.log('本地自验    :', selfOk ? '通过（私钥与自身公钥配对正常）' : '失败（私钥有问题）');

  const qs = Object.keys(params).map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
  const url = gateway + '?' + qs;

  const res = await fetch(url, { redirect: 'follow' });
  const buf = Buffer.from(await res.arrayBuffer());
  let text = buf.toString('utf8');
  // 支付宝错误页/收银台是 gb2312 编码，直接按 UTF-8 读会变乱码、关键词匹配不上
  if (/charset\s*=\s*["']?gb/i.test(text)) {
    try {
      text = new TextDecoder('gbk').decode(buf);
    } catch (e) { /* 没有 gbk 解码器就按原样判断 */ }
  }
  const bad = /invalid-signature|调试错误|验签出错|错误代码/.test(text);
  const good = /收款方|付款金额|确认付款|收银台|登录支付宝|立即支付|扫码支付/.test(text);

  console.log('HTTP        :', res.status);
  if (bad) {
    const m = text.match(/错误代码[^<]*/);
    const reason = text.match(/错误原因[^<]*/);
    console.log('结果        : ❌ 支付宝拒绝（' + (m ? m[0].trim() : 'invalid-signature') + '）');
    if (reason) console.log('原因        :', reason[0].trim());
    console.log('\n含义：你控制台为该 app_id 登记的公钥 ≠ 本机私钥对应的公钥。');
    console.log('两条修法任选：');
    console.log('  A) 换 app_id：用密钥面板所属应用的真实 appid 改 .env 的 ALIPAY_APP_ID');
    console.log('  B) 换公钥：控制台「接口加签方式 → 自定义密钥」上传下面这串应用公钥');
    console.log('\n----- 需要上传的应用公钥 -------------------------------------------------');
    console.log(pubB64);
    console.log('-------------------------------------------------------------------------');
    process.exit(2);
  }
  if (good) {
    console.log('结果        : ✅ 签名被接受，收银台已生成');
    console.log('\n可以付款的链接（0.01 元自检单，仅用于验证）：');
    console.log(url);
    process.exit(0);
  }
  console.log('结果        : ⚠️ 无法判断（页面既不报错也不像收银台）');
  console.log('页面开头    :', text.replace(/\s+/g, ' ').slice(0, 200));
  process.exit(1);
}

main().catch((e) => {
  console.error('自检异常：' + (e && e.message ? e.message : e));
  process.exit(1);
});
