'use strict';
/**
 * 极简 .env 加载器（零依赖）
 * - 复制 .env.example 为 .env，填写后直接 npm start 即可
 * - 支持 KEY=VALUE、# 注释、单双引号；不覆盖已有环境变量
 * - 私钥请写成一行并用 \n 表示换行（keys.js 会还原）
 *
 * v1.0：新增 AUTH_MODE / 令牌 TTL / 报价 TTL / 涨价阈值 / 补货估算开关 /
 * 默认商户 / 演示模拟开关 / 补货周期等变量。.env 解析逻辑保持不变（通用 KEY=VALUE），
 * 这里另外提供带默认值的读取器，保证「不配置 .env」时也有确定性行为。
 */
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  AUTH_MODE: 'compat',
  AUTH_TOKEN_TTL_MS: '604800000',
  QUOTE_TTL_MS: '900000',
  PRICE_ALERT_THRESHOLD: '0.10',
  USAGE_ESTIMATE_REQUIRED: '1',
  DEFAULT_MERCHANT_ID: 'm_demo',
  DEMO_ALLOW_SIMULATE: '0',
  HORIZON_DAYS: '7',
};

function load(filePath) {
  const file = filePath || path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return false;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const idx = s.indexOf('=');
    if (idx <= 0) continue;
    const key = s.slice(0, idx).trim();
    let value = s.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) process.env[key] = value;
  }
  return true;
}

/** 读取带默认值的配置项。 */
function get(key) {
  const v = process.env[key];
  if (v === undefined || v === '') return DEFAULTS[key] !== undefined ? DEFAULTS[key] : '';
  return v;
}

function authMode() {
  return String(get('AUTH_MODE')).toLowerCase() === 'strict' ? 'strict' : 'compat';
}

function authTokenTtlMs() {
  const n = Number(get('AUTH_TOKEN_TTL_MS'));
  return Number.isFinite(n) && n > 0 ? n : 604800000;
}

function quoteTtlMs() {
  const n = Number(get('QUOTE_TTL_MS'));
  return Number.isFinite(n) && n > 0 ? n : 900000;
}

function priceAlertThreshold() {
  const n = Number(get('PRICE_ALERT_THRESHOLD'));
  return Number.isFinite(n) && n >= 0 ? n : 0.1;
}

function usageEstimateRequired() {
  return get('USAGE_ESTIMATE_REQUIRED') !== '0';
}

function defaultMerchantId() {
  return get('DEFAULT_MERCHANT_ID') || 'm_demo';
}

function horizonDays() {
  const n = Number(get('HORIZON_DAYS'));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 7;
}

function allowSimulate() {
  return get('DEMO_ALLOW_SIMULATE') === '1';
}

load();

module.exports = {
  load,
  get,
  DEFAULTS,
  authMode,
  authTokenTtlMs,
  quoteTtlMs,
  priceAlertThreshold,
  usageEstimateRequired,
  defaultMerchantId,
  horizonDays,
  allowSimulate,
};
