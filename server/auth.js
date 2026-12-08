'use strict';
/**
 * 演示账号与登录令牌（零依赖）
 *
 * 安全约束：
 *  - 口令只在服务端校验，摘要（sha256 + 固定盐）存库，明文/token 绝不进日志。
 *  - token 用 crypto.randomBytes 生成，落在 data/db.json 的 auth_tokens，服务重启不丢。
 *  - 令牌有效期 7 天（AUTH_TOKEN_TTL_MS 可配置），logout 只做 revoked 标记。
 *  - 内置 4 个演示账号作为「本地校验」真值来源；即使未跑迁移（users 为空）也能登录，
 *    登录时幂等把账号/商户同步进库，便于 scope 按 merchant_id 隔离。
 */
const crypto = require('crypto');
const store = require('./store');
const env = require('./env');

/** 与 scripts/migrate-v06.js 完全一致的本地口令摘要（仅演示，非生产口令存储）。 */
function hashPassword(plain) {
  return crypto.createHash('sha256').update('ant-v1-demo:' + String(plain)).digest('hex');
}

const DEMO_PASSWORD = 'demo1234';
const PWD_HASH = hashPassword(DEMO_PASSWORD);

/** 内置演示账号（本地校验）。real_owner 属于空库真实分区，用于验证商户隔离。 */
const ACCOUNTS = [
  { id: 'u_demo_owner', username: 'demo_owner', role: 'owner', display_name: '老陈（店主）', merchant_id: 'm_demo', store_id: 'st_demo', demo: true, type: 'demo', mode: 'demo' },
  { id: 'u_demo_manager', username: 'demo_manager', role: 'manager', display_name: '阿芳（店长）', merchant_id: 'm_demo', store_id: 'st_demo', demo: true, type: 'demo', mode: 'demo' },
  { id: 'u_demo_buyer', username: 'demo_buyer', role: 'buyer', display_name: '小周（采购员）', merchant_id: 'm_demo', store_id: 'st_demo', demo: true, type: 'demo', mode: 'demo' },
  { id: 'u_real_owner', username: 'real_owner', role: 'owner', display_name: '真实商户（店主）', merchant_id: 'm_real_001', store_id: 'st_real_001', demo: false, type: 'real', mode: 'real' },
];

const MERCHANT_NAMES = {
  m_demo: '老陈快餐 · 中山石岐店',
  m_real_001: '真实商户（空库）',
};

/** 幂等把内置账号与商户同步进库（不覆盖已有记录）。 */
function ensureMaster(db) {
  if (!db.users) db.users = {};
  if (!db.merchants) db.merchants = {};
  if (!db.stores) db.stores = {};
  if (!db.auth_tokens) db.auth_tokens = {};
  for (const a of ACCOUNTS) {
    if (!db.users[a.id]) {
      db.users[a.id] = {
        id: a.id, merchant_id: a.merchant_id, store_id: a.store_id,
        username: a.username, role: a.role, display_name: a.display_name,
        pwd_hash: PWD_HASH, demo: a.demo, status: 'active',
        data_origin: a.demo ? 'demo' : 'real', simulated: a.demo, source_ref: 'auth:accounts',
      };
    }
    if (!db.merchants[a.merchant_id]) {
      db.merchants[a.merchant_id] = {
        id: a.merchant_id, name: MERCHANT_NAMES[a.merchant_id] || a.merchant_id,
        type: a.type, mode: a.mode, store_ids: [a.store_id],
        prefs: { address: '', contact: '' }, price_alert_threshold: env.priceAlertThreshold(),
        created_at: Date.now(), demo: a.demo, data_origin: a.demo ? 'demo' : 'real',
        simulated: a.demo, source_ref: 'auth:accounts',
      };
    }
  }
}

/** 公开的用户视图（绝不含 pwd_hash）。 */
function publicUser(u) {
  return {
    id: u.id, username: u.username, role: u.role,
    name: u.display_name || u.username, display_name: u.display_name || u.username,
    merchant_id: u.merchant_id, store_id: u.store_id || null, demo: !!u.demo,
  };
}

/** 公开的商户视图。 */
function publicMerchant(m) {
  return {
    id: m.id, name: m.name || m.id,
    type: m.type || (m.demo ? 'demo' : 'real'),
    mode: m.mode || m.type || 'demo', demo: !!m.demo,
  };
}

/**
 * 登录：成功返回裸对象；失败返回 [401, {error,message}]。
 */
function login(username, password) {
  const db = store.get();
  ensureMaster(db);
  const name = String(username || '').trim();
  const inputHash = hashPassword(String(password || ''));

  // 本地校验：先查库内用户，再回退内置常量（口令摘要一致）。
  let user = Object.values(db.users).find((u) => u.username === name && u.status !== 'disabled');
  if (!user) {
    const builtin = ACCOUNTS.find((a) => a.username === name);
    if (builtin) user = builtin;
  }
  if (!user || user.pwd_hash !== inputHash) {
    return [401, { error: 'UNAUTHORIZED', message: '账号或口令不正确。' }];
  }

  const merchant = db.merchants[user.merchant_id];
  if (!merchant) return [401, { error: 'UNAUTHORIZED', message: '账号所属商户不存在。' }];

  const token = crypto.randomBytes(24).toString('hex');
  const issuedAt = Date.now();
  const expiresAt = issuedAt + env.authTokenTtlMs();
  db.auth_tokens[token] = {
    token,
    user_id: user.id,
    merchant_id: merchant.id,
    role: user.role,
    mode: merchant.mode || merchant.type || 'demo',
    user: publicUser(user),
    merchant: publicMerchant(merchant),
    issued_at: issuedAt,
    expires_at: expiresAt,
    revoked: false,
    simulated: user.demo !== false,
    data_origin: user.demo !== false ? 'demo' : 'real',
    source_ref: 'auth:login',
  };
  store.saveNow();

  const understanding = require('./understanding');
  const ai = understanding.status();
  return {
    token,
    user: publicUser(user),
    merchant: publicMerchant(merchant),
    mode: merchant.mode || merchant.type || 'demo',
    expires_at: expiresAt,
    ai_mode_label: ai.configured && ai.mode === 'model' ? '大模型模式' : '规则演示模式（未接入大模型）',
  };
}

/** 校验令牌，返回可直接构造 ctx 的片段；无效返回 null。 */
function tokenContext(token) {
  if (!token) return null;
  const db = store.get();
  const rec = db.auth_tokens && db.auth_tokens[token];
  if (!rec || rec.revoked || (rec.expires_at && rec.expires_at <= Date.now())) return null;
  return {
    authenticated: true,
    token,
    user: rec.user || { id: rec.user_id, role: rec.role },
    merchant: rec.merchant || { id: rec.merchant_id, type: rec.mode, mode: rec.mode },
    merchant_id: rec.merchant_id,
    role: rec.role || (rec.user && rec.user.role) || 'buyer',
    mode: rec.mode || 'demo',
  };
}

/** 登出：把当前令牌标记 revoked。 */
function logout(ctx) {
  const db = store.get();
  if (ctx && ctx.token && db.auth_tokens && db.auth_tokens[ctx.token]) {
    db.auth_tokens[ctx.token].revoked = true;
    db.auth_tokens[ctx.token].revoked_at = Date.now();
    store.saveNow();
  }
  return { ok: true };
}

const PERMISSIONS = {
  owner: ['order.confirm', 'order.cancel', 'order.review', 'supplier.manage', 'inventory.check', 'operation_logs.read', 'demo.reset'],
  manager: ['order.confirm', 'order.cancel', 'order.review', 'supplier.manage', 'inventory.check'],
  buyer: ['order.create', 'catalog.read'],
};

/** 当前登录身份视图。 */
function me(ctx) {
  const db = store.get();
  const merchant = (db.merchants && ctx.merchant_id && db.merchants[ctx.merchant_id]) || ctx.merchant || {};
  const storeRec = (db.stores && ctx.user && ctx.user.store_id && db.stores[ctx.user.store_id]) || null;
  return {
    user: ctx.user,
    merchant: publicMerchant(merchant),
    store: storeRec ? { id: storeRec.id, name: storeRec.name, address: storeRec.address, contact: storeRec.contact } : null,
    mode: ctx.mode,
    permissions: PERMISSIONS[ctx.role] || [],
  };
}

module.exports = {
  hashPassword,
  ACCOUNTS,
  PERMISSIONS,
  ensureMaster,
  publicUser,
  publicMerchant,
  login,
  logout,
  me,
  tokenContext,
};
