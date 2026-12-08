'use strict';
/**
 * 密钥管理
 *
 * 三种模式（由 ALIPAY_ENV 控制）：
 *   local    默认。自动生成本地密钥对，请求打到本地模拟网关；签名验签全流程真实，交易对手模拟
 *   sandbox  提供 ALIPAY_APP_ID / ALIPAY_PRIVATE_KEY / ALIPAY_PUBLIC_KEY 且 ALIPAY_ENV=sandbox
 *            → 请求打到支付宝沙箱网关，可用沙箱买家账号实测电脑网站支付
 *   real     ALIPAY_ENV=real（或仅提供三把密钥、未显式指定时的兼容行为）→ 生产网关
 *
 * 安全红线：私钥只存在服务端。real/sandbox 模式绝不落盘、绝不返回前端。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEY_DIR = path.join(__dirname, '..', '..', 'data', 'keys');

const FILES = {
  appPrivate: 'app_private.pem',
  appPublic: 'app_public.pem',
  alipayPrivate: 'alipay_private.pem',
  alipayPublic: 'alipay_public.pem',
};

let cache = null;

function genKeyPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function ensureLocalKeys() {
  if (!fs.existsSync(KEY_DIR)) fs.mkdirSync(KEY_DIR, { recursive: true });

  const out = {};
  // 商户（应用）密钥对
  if (!fs.existsSync(path.join(KEY_DIR, FILES.appPrivate))) {
    const kp = genKeyPair();
    fs.writeFileSync(path.join(KEY_DIR, FILES.appPrivate), kp.privateKey, { mode: 0o600 });
    fs.writeFileSync(path.join(KEY_DIR, FILES.appPublic), kp.publicKey, { mode: 0o644 });
    console.log('[alipay] 已生成本地应用密钥对（仅用于模拟网关）');
  }
  // 模拟支付宝的密钥对
  if (!fs.existsSync(path.join(KEY_DIR, FILES.alipayPrivate))) {
    const kp = genKeyPair();
    fs.writeFileSync(path.join(KEY_DIR, FILES.alipayPrivate), kp.privateKey, { mode: 0o600 });
    fs.writeFileSync(path.join(KEY_DIR, FILES.alipayPublic), kp.publicKey, { mode: 0o644 });
    console.log('[alipay] 已生成本地模拟支付宝密钥对');
  }

  out.appPrivate = fs.readFileSync(path.join(KEY_DIR, FILES.appPrivate), 'utf8');
  out.appPublic = fs.readFileSync(path.join(KEY_DIR, FILES.appPublic), 'utf8');
  out.alipayPrivate = fs.readFileSync(path.join(KEY_DIR, FILES.alipayPrivate), 'utf8');
  out.alipayPublic = fs.readFileSync(path.join(KEY_DIR, FILES.alipayPublic), 'utf8');
  return out;
}

function load() {
  if (cache) return cache;

  const hasCreds = !!(process.env.ALIPAY_APP_ID && process.env.ALIPAY_PRIVATE_KEY && process.env.ALIPAY_PUBLIC_KEY);
  const env = String(process.env.ALIPAY_ENV || (hasCreds ? 'real' : 'local')).toLowerCase();

  if (hasCreds && env !== 'local') {
    const sandbox = env === 'sandbox' || env === 'sandbox-test' || env === 'test';
    cache = {
      mode: sandbox ? 'sandbox' : 'real',
      env: sandbox ? 'sandbox' : 'production',
      appId: process.env.ALIPAY_APP_ID,
      appPrivate: process.env.ALIPAY_PRIVATE_KEY.replace(/\\n/g, '\n'),
      appPublic: process.env.ALIPAY_APP_PUBLIC_KEY ? process.env.ALIPAY_APP_PUBLIC_KEY.replace(/\\n/g, '\n') : null,
      alipayPublic: process.env.ALIPAY_PUBLIC_KEY.replace(/\\n/g, '\n'),
      gateway:
        process.env.ALIPAY_GATEWAY ||
        (sandbox
          ? 'https://openapi-sandbox.dl.alipaydev.com/gateway.do'
          : 'https://openapi.alipay.com/gateway.do'),
    };
  } else {
    if (env !== 'local') {
      console.warn('[alipay] ALIPAY_ENV=' + env + ' 但缺少 ALIPAY_APP_ID / ALIPAY_PRIVATE_KEY / ALIPAY_PUBLIC_KEY，回退本地模拟网关');
    }
    const k = ensureLocalKeys();
    cache = {
      mode: 'local',
      env: 'local',
      appId: process.env.ALIPAY_APP_ID || '2021000000000000',
      ...k,
      gateway: 'http://localhost:' + (process.env.PORT || 8787) + '/mock-alipay/gateway.do',
    };
  }
  return cache;
}

/** 指纹：用于在界面上证明密钥确实存在且未被替换（不泄露密钥本身） */
function fingerprint(pem) {
  if (!pem) return null;
  const h = crypto.createHash('sha256').update(pem).digest('hex');
  return h.slice(0, 16);
}

function info() {
  const k = load();
  // v1.0 T05：仅补充展示用的支付模式提示，绝不动密钥生成/加载/签名逻辑，也不返回任何私钥值。
  let payment_mode_hint;
  try {
    payment_mode_hint = require('../payment-mode').describe();
  } catch (e) {
    payment_mode_hint = { mode: 'local_signed_simulation', label: '模拟支付宝网关 · 真实 RSA2 签名 · 非真实交易', agent_pay: 'unauthorized' };
  }
  return {
    mode: k.mode,
    env: k.env || k.mode,
    gateway: k.gateway,
    app_id: k.appId,
    app_key_fp: fingerprint(k.appPrivate),
    alipay_key_fp: fingerprint(k.alipayPublic),
    payment_mode_hint,
  };
}

module.exports = { load, info, fingerprint, KEY_DIR };
