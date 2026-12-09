'use strict';
/**
 * 支付宝 RSA2（SHA256withRSA）签名与验签
 *
 * ⚠️ 关键（2026-12 实测踩坑）：支付宝 Java SDK 对「签名」和「验签」的待签串
 *    **规则不一致**，这不是笔误：
 *      - 签名 rsaSign()    → getSignContent()   ：只剔除 sign，**sign_type 参与签名**
 *      - 验签 rsaCheckV1() → getSignContentV1() ：剔除 sign **和 sign_type**
 *    我们最初两边都剔除 sign_type，结果沙箱网关一直返回 invalid-signature：
 *    本地自验通过、支付宝就是不认。改成上面这套后立刻通过（真实沙箱收银台返回 200）。
 *
 *    为了让本地模拟网关（自己签、自己验）与历史数据继续可用，验签时两种待签串
 *    都会试一遍，任一通过即算验签成功 —— 安全性不变：仍然必须是私钥签出的合法签名。
 *
 * 规则细节：
 *   1. 取所有非空参数
 *   2. 剔除 sign（签名）/ 剔除 sign 与 sign_type（验签）
 *   3. 按参数名 ASCII 升序排序
 *   4. 拼成 k1=v1&k2=v2，值为原始字符串，不做 URL 编码
 *   5. SHA256withRSA（PKCS#1 v1.5），Base64 输出
 *
 * 参考：https://opendocs.alipay.com/common/02kf5q
 */

const crypto = require('crypto');
const { rsaKey } = require('./key-format');

/** 签名用：只剔除 sign（sign_type 参与签名） */
const SIGN_EXCLUDE = ['sign'];
/** 验签用：剔除 sign 与 sign_type（官方 rsaCheckV1 行为） */
const VERIFY_EXCLUDE = ['sign', 'sign_type'];

/** 生成待签名字符串 */
function buildSignContent(params, exclude) {
  const skip = exclude || SIGN_EXCLUDE;
  return Object.keys(params)
    .filter((k) => !skip.includes(k))
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
}

/** 签名：返回 Base64 字符串（sign_type 参与签名） */
function sign(params, privateKeyPem) {
  const content = buildSignContent(params, SIGN_EXCLUDE);
  return crypto.createSign('RSA-SHA256').update(content, 'utf8').sign(rsaKey(privateKeyPem, 'private'), 'base64');
}

/**
 * 验签：两种待签串都试（兼容官方通知规则与本地模拟网关）。
 * params 中必须含 sign 字段。
 */
function verify(params, publicKeyPem) {
  if (!params || !params.sign) return false;
  const candidates = [buildSignContent(params, VERIFY_EXCLUDE), buildSignContent(params, SIGN_EXCLUDE)];
  for (const content of candidates) {
    if (verifyContent(content, params.sign, publicKeyPem)) return true;
  }
  return false;
}

/** 验签任意原始内容（用于支付宝 JSON 响应的 sign 校验） */
function verifyContent(content, signature, publicKeyPem) {
  if (!content || !signature || !publicKeyPem) return false;
  try {
    return crypto.createVerify('RSA-SHA256').update(content, 'utf8').verify(rsaKey(publicKeyPem, 'public'), signature, 'base64');
  } catch (e) {
    return false;
  }
}

/** 便于排查：返回本次参与签名的原文（脱敏后可打印） */
function debugContent(params) {
  return buildSignContent(params, SIGN_EXCLUDE);
}

module.exports = {
  buildSignContent,
  sign,
  verify,
  verifyContent,
  debugContent,
  SIGN_EXCLUDE,
  VERIFY_EXCLUDE,
  excludeKeys: () => SIGN_EXCLUDE,
};
