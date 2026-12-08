'use strict';
/**
 * 请求级上下文（零依赖）
 *
 * 规则（架构 D5 / §3.2）：
 *  - merchant_id 永远以「服务端令牌记录」为准，query/body 里的 merchant_id 只做一致性断言。
 *  - AUTH_MODE=compat（默认）：无 token 注入 m_demo 游客身份（owner 级），
 *    保证 v0.6 老前端与 scripts/verify-*.js 无需改动即可继续运行。
 *  - AUTH_MODE=strict：无有效 token → 401 UNAUTHORIZED（公开接口除外）。
 *  - 两种模式都强制角色校验与 merchant 分区过滤。
 */

const env = require('./env');
const auth = require('./auth');

/** 可携带业务状态码的错误，由 index.js 统一转成 {error,message}+非2xx。 */
class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function fail(status, code, message) {
  throw new HttpError(status, code, message);
}

/** compat 游客身份：硬编码构造，不依赖库内 merchants（独立副本也能跑）。 */
function guestCtx() {
  return {
    token: null,
    guest: true,
    compat: true,
    user: {
      id: 'u_guest', username: 'guest', role: 'owner', display_name: '演示游客',
      merchant_id: 'm_demo', store_id: 'st_demo', demo: true,
    },
    merchant: {
      id: 'm_demo', name: '老陈快餐 · 中山石岐店', type: 'demo', mode: 'demo', demo: true,
    },
    merchant_id: 'm_demo',
    role: 'owner',
    mode: 'demo',
    data_origin: 'demo',
    simulated: true,
    source_ref: 'compat:guest',
  };
}

/** 从请求头取令牌：Authorization: Bearer <t> 或 X-Session-Token: <t>。 */
function readToken(req) {
  const h = req.headers || {};
  const bearer = String(h.authorization || '');
  if (/^Bearer\s+/i.test(bearer)) return bearer.replace(/^Bearer\s+/i, '').trim();
  const alt = String(h['x-session-token'] || '').trim();
  return alt || null;
}

/** strict 模式下无需登录的公开接口（与架构 §3.2 一致）。 */
const PUBLIC = [
  /^GET \/api\/health$/,
  /^GET \/api\/bootstrap$/,
  /^GET \/api\/mode$/,
  /^GET \/api\/supply-chain$/,
  /^GET \/api\/market$/,
  /^GET \/api\/market\/[\w-]+$/,
  /^GET \/api\/inquiries$/,
  /^POST \/api\/inquiries$/,
  /^POST \/api\/auth\/login$/,
  /^POST \/api\/auth\/logout$/,
  /^GET \/api\/auth\/me$/,
  /^GET \/api\/operation-logs$/,
  /^GET \/api\/alipay\/info$/,
  /^POST \/api\/alipay\/notify$/,
  /^GET \/api\/alipay\/return$/,
  // 商家下单 Skill：外部智能体用 X-Skill-Token 鉴权（见 server/skill.js），不走用户登录态
  /^GET \/api\/skill\/manifest$/,     // 服务发现（公开只读）
  /^GET \/api\/skill\/skill-md$/,     // SKILL.md 原文（公开只读）
  /^POST \/api\/skill\/products$/,
  /^POST \/api\/skill\/draft$/,
  /^POST \/api\/skill\/cashier$/,
  /^GET \/api\/skill\/status\/[\w-]+$/,
];

function isPublic(method, pathname) {
  const key = `${method} ${pathname}`;
  return PUBLIC.some((re) => re.test(key));
}

/**
 * 解析请求身份。strict 且无有效 token 且接口非公开 → 抛 401。
 * @returns {Object} ctx：{token, user, merchant, merchant_id, role, mode, compat, guest, ...}
 */
function resolve(req) {
  const token = readToken(req);
  const mode = env.authMode();
  const found = auth.tokenContext(token);
  if (found) {
    return {
      ...found,
      compat: mode !== 'strict',
      guest: false,
      data_origin: found.merchant && found.merchant.demo ? 'demo' : (found.mode === 'demo' ? 'demo' : 'real'),
      simulated: found.mode === 'demo',
      source_ref: 'auth:token',
    };
  }
  if (mode === 'strict') {
    // 公开接口放行，但身份仍是「未认证」；业务接口一律 401。
    const method = req.method || 'GET';
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (!isPublic(method, pathname)) {
      fail(401, 'UNAUTHORIZED', '请先登录后再访问该接口。');
    }
    return {
      token: null, guest: false, compat: false, unauthenticated: true,
      user: null, merchant: null, merchant_id: env.defaultMerchantId(),
      role: 'guest', mode: 'demo',
    };
  }
  return guestCtx();
}

/** 角色校验：不在允许列表 → 403 FORBIDDEN。 */
function assertRole(ctx, roles) {
  const allowed = Array.isArray(roles) ? roles : [roles];
  if (!ctx || !allowed.includes(ctx.role)) {
    fail(403, 'FORBIDDEN', '当前角色无权执行此操作（需要 owner/manager 授权）。');
  }
  return ctx;
}

/** 商户一致性断言：query/body 里的 merchant_id 与令牌不符 → 403。 */
function assertMerchant(ctx, queryId) {
  if (queryId == null || queryId === '') return ctx;
  if (String(queryId) !== String(ctx.merchant_id)) {
    fail(403, 'FORBIDDEN', '请求的 merchant_id 与登录身份不一致。');
  }
  return ctx;
}

module.exports = {
  HttpError,
  fail,
  guestCtx,
  readToken,
  isPublic,
  resolve,
  assertRole,
  assertMerchant,
};
