'use strict';
/**
 * 支付宝 RSA2（SHA256withRSA）签名与验签
 *
 * 规则说明（务必对照官方文档核对，不同接口版本对 sign_type 是否参与签名有差异）：
 *   1. 取所有非空参数
 *   2. 剔除 sign（以及 sign_type —— 与官方 Java SDK 的 getSignCheckContentV1 行为一致）
 *   3. 按参数名 ASCII 升序排序
 *   4. 拼成 k1=v1&k2=v2 的形式，值为原始字符串，不做 URL 编码
 *   5. 用 SHA256withRSA（PKCS#1 v1.5）签名，Base64 输出
 *
 * 若官方文档要求 sign_type 参与签名，把 EXCLUDE_SIGN_TYPE 改为 false 即可，无需改其它代码。
 * 参考：https://opendocs.alipay.com/common/02kf5q （以官方最新文档为准）
 */

const crypto = require('crypto');

const EXCLUDE_SIGN_TYPE = true;

function excludeKeys() {
  return EXCLUDE_SIGN_TYPE ? ['sign', 'sign_type'] : ['sign'];
}

/** 生成待签名字符串 */
function buildSignContent(params, exclude) {
  const skip = exclude || excludeKeys();
  return Object.keys(params)
    .filter((k) => !skip.includes(k))
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

/** 签名：返回 Base64 字符串 */
function sign(params, privateKeyPem) {
  const content = buildSignContent(params);
  return crypto.createSign('RSA-SHA256').update(content, 'utf8').sign(privateKeyPem, 'base64');
}

/** 验签：params 中必须含 sign 字段 */
function verify(params, publicKeyPem) {
  if (!params || !params.sign) return false;
  const content = buildSignContent(params);
  return verifyContent(content, params.sign, publicKeyPem);
}

/** 验签任意原始内容（用于支付宝 JSON 响应的 sign 校验） */
function verifyContent(content, signature, publicKeyPem) {
  if (!content || !signature || !publicKeyPem) return false;
  try {
    return crypto.createVerify('RSA-SHA256').update(content, 'utf8').verify(publicKeyPem, signature, 'base64');
  } catch (e) {
    return false;
  }
}

/** 便于排查：返回本次参与签名的原文（脱敏后可打印） */
function debugContent(params) {
  return buildSignContent(params);
}

module.exports = { buildSignContent, sign, verify, verifyContent, debugContent, excludeKeys };
