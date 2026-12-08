#!/usr/bin/env node
'use strict';
/**
 * 沙箱 .env 生成器（零依赖）
 *
 * 目的：把「从支付宝控制台抄来的三串东西」安全地写进 .env，
 *      顺手解决三个必踩的坑：
 *        1. 多行私钥要转成单行 \n（否则读进来是坏的）
 *        2. 支付宝密钥工具常给「不带 BEGIN/END 的裸 base64」，要补 PEM 头
 *        3. 粘贴时带上的空格、引号、BOM、CRLF 要清掉
 *
 * 用法：
 *   1) 在项目根目录建一个 keys-in/ 文件夹
 *   2) 在里面放三个文本文件（记事本粘贴、另存为 UTF-8 即可）：
 *        keys-in/appid.txt          只放 APPID（2021... 那串）
 *        keys-in/app_private.txt    应用私钥（整坨，可以多行）
 *        keys-in/alipay_public.txt  支付宝公钥（整坨，可以多行）
 *   3) 运行：node scripts/set-sandbox-env.js
 *   4) 按提示重启服务
 *
 * 安全：脚本只把密钥写进 .env（已在 .gitignore），屏幕上只打印指纹，不打印密钥内容。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const IN = path.join(ROOT, 'keys-in');
const ENV = path.join(ROOT, '.env');

function readIn(name) {
  const p = path.join(IN, name);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

/** 清理粘贴带来的杂物 */
function clean(s) {
  if (!s) return '';
  return String(s)
    .replace(/^\uFEFF/, '')                 // BOM
    .replace(/\\n/g, '\n')                  // 已经是 \n 字面量的
    .replace(/[\u2018\u2019\u201C\u201D]/g, '') // 智能引号
    .replace(/["'`]/g, '')                  // 引号
    .replace(/\r\n?/g, '\n')                // CRLF → LF
    .split('\n')
    .map((l) => l.replace(/^\s+|\s+$/g, ''))
    .filter(Boolean)
    .join('\n');
}

/** 裸 base64 → 带 PEM 头 */
function toPem(text, kind) {
  const t = clean(text);
  if (!t) return '';
  if (/-----BEGIN/.test(t)) return t + (t.endsWith('\n') ? '' : '\n');

  const headers = kind === 'private'
    ? [['-----BEGIN PRIVATE KEY-----', '-----END PRIVATE KEY-----'], ['-----BEGIN RSA PRIVATE KEY-----', '-----END RSA PRIVATE KEY-----']]
    : [['-----BEGIN PUBLIC KEY-----', '-----END PUBLIC KEY-----']];

  const body = t.replace(/\s+/g, '');
  const lines = body.match(/.{1,64}/g) || [];
  const [h, f] = headers[0];
  return `${h}\n${lines.join('\n')}\n${f}\n`;
}

/**
 * 私钥可能有 PKCS#8（BEGIN PRIVATE KEY）或 PKCS#1（BEGIN RSA PRIVATE KEY）两种编码，
 * 支付宝「查看密钥」给的多半是 PKCS#1。这里两种都试，谁能解析就用谁。
 */
function toValidPrivatePem(text) {
  const t = clean(text);
  if (!t) return null;
  if (/-----BEGIN/.test(t)) {
    try {
      crypto.createPrivateKey(t + (t.endsWith('\n') ? '' : '\n'));
      return t + (t.endsWith('\n') ? '' : '\n');
    } catch (e) {
      return null;
    }
  }
  const body = t.replace(/\s+/g, '');
  const lines = (body.match(/.{1,64}/g) || []).join('\n');
  const candidates = [
    `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`,
    `-----BEGIN RSA PRIVATE KEY-----\n${lines}\n-----END RSA PRIVATE KEY-----\n`,
  ];
  for (const pem of candidates) {
    try {
      crypto.createPrivateKey(pem);
      return pem;
    } catch (e) { /* 试下一个 */ }
  }
  return null;
}

function fp(pem) {
  return crypto.createHash('sha256').update(pem).digest('hex').slice(0, 12);
}

/** 单行形式（.env 里用 \n） */
function oneLine(pem) {
  return pem.replace(/\n/g, '\\n');
}

function upsert(envText, key, value) {
  const re = new RegExp('^' + key + '=.*$', 'm');
  const line = `${key}=${value}`;
  if (re.test(envText)) return envText.replace(re, line);
  return envText.replace(/\s*$/, '\n') + line + '\n';
}

function main() {
  if (!fs.existsSync(IN)) {
    console.error(`\n缺少目录：${IN}\n请先建这个文件夹，并在里面放 appid.txt / app_private.txt / alipay_public.txt\n`);
    process.exit(1);
  }

  const appid = clean(readIn('appid.txt')).split('\n')[0];
  const privRaw = readIn('app_private.txt');
  const pubRaw = readIn('alipay_public.txt');

  if (!appid || !/^\d{10,}$/.test(appid)) {
    console.error('\nappid.txt 内容不对，应该是 2021 开头的一串纯数字。当前读到：' + (appid ? appid.slice(0, 6) + '…' : '(空)'));
    process.exit(1);
  }
  if (!privRaw) return fail('缺 keys-in/app_private.txt（应用私钥）');
  if (!pubRaw) return fail('缺 keys-in/alipay_public.txt（支付宝公钥）');

  const privPem = toValidPrivatePem(privRaw);
  const pubPem = toPem(pubRaw, 'public');

  if (!privPem) {
    return fail(
      '应用私钥解析失败（PKCS#8 / PKCS#1 两种格式都试过了）。\n' +
        '  常见原因：粘贴不完整（开头应是 MIIE... 或 MIIEv...）、复制时混进空格、或复制成了公钥。'
    );
  }
  try {
    crypto.createPublicKey(pubPem);
  } catch (e) {
    return fail('支付宝公钥解析失败：' + e.message + '\n  常见原因：填成了「应用公钥」，或粘贴不完整。');
  }

  // 读 / 建 .env
  let env = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  if (!env) {
    const ex = path.join(ROOT, 'env.example');
    if (fs.existsSync(ex)) env = fs.readFileSync(ex, 'utf8');
  }

  const token = (env.match(/^SKILL_TOKEN=(.*)$/m) || [, ''])[1].trim()
    || crypto.randomBytes(12).toString('hex');

  env = upsert(env, 'ALIPAY_ENV', 'sandbox');
  env = upsert(env, 'ALIPAY_APP_ID', appid);
  env = upsert(env, 'ALIPAY_PRIVATE_KEY', oneLine(privPem));
  env = upsert(env, 'ALIPAY_PUBLIC_KEY', oneLine(pubPem));
  env = upsert(env, 'SKILL_TOKEN', token);
  env = upsert(env, 'PORT', '8787');
  env = upsert(env, 'ALIPAY_ALLOW_REAL', '0');

  fs.writeFileSync(ENV, env, 'utf8');
  try { fs.chmodSync(ENV, 0o600); } catch (e) { /* Windows 上忽略 */ }

  console.log('\n✅ 已写入 ' + ENV);
  console.log('   ALIPAY_ENV        = sandbox');
  console.log('   ALIPAY_APP_ID     = ' + appid);
  console.log('   应用私钥指纹       = ' + fp(privPem) + '（只显示指纹，不显示内容）');
  console.log('   支付宝公钥指纹     = ' + fp(pubPem));
  console.log('   SKILL_TOKEN       = ' + token);
  console.log('\n下一步：');
  console.log('   1) 重启服务：npm start');
  console.log('   2) 启动日志里应该出现：支付通道: 支付宝 · 沙箱（电脑网站支付）');
  console.log('   3) 打开 http://127.0.0.1:8787/ 走一遍下单，收银台地址应以 openapi-sandbox.dl.alipaydev.com 开头');
  console.log('\n提示：keys-in/ 里的明文密钥，配好之后建议删掉整个文件夹。\n');
}

function fail(msg) {
  console.error('\n❌ ' + msg + '\n');
  process.exit(1);
}

main();
