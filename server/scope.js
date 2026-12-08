'use strict';
/**
 * 商户分区读写唯一入口（零依赖）
 *
 * 所有业务集合的读取必须经 all()/owned()，写入新建记录必须经 stamp()。
 * 兼容规则：未打 merchant_id 的遗留记录视为属于默认演示分区（m_demo），
 * 这样 v0.6 老脚本在独立空库里创建的记录仍能被 compat 游客读到，
 * 而真实商户（m_real_001）永远看不到任何演示记录，隔离判定成立。
 */

const env = require('./env');
const { fail } = require('./context');

const DEFAULT_MERCHANT = 'm_demo';

/** 记录归属的商户（遗留无标记录归默认演示分区）。 */
function ownerOf(rec) {
  return (rec && rec.merchant_id) || DEFAULT_MERCHANT;
}

function belongsTo(rec, ctx) {
  if (!rec || typeof rec !== 'object') return false;
  const target = (ctx && ctx.merchant_id) || env.defaultMerchantId();
  return ownerOf(rec) === target;
}

/** 全局/主数据集合不参与分区过滤（merchants/users/products 等由专门接口管理）。 */
const UNSCOPED = new Set(['prefs', 'counters', 'seq_log', 'meta', 'memory_hidden']);

/**
 * 取本商户在某集合的全部记录（数组，不改动顺序）。
 */
function all(db, coll, ctx) {
  if (UNSCOPED.has(coll)) return [];
  const bag = db[coll];
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return [];
  return Object.values(bag).filter((rec) => belongsTo(rec, ctx));
}

/**
 * 取单条记录并校验归属：
 *  - 不存在 → 404 NOT_FOUND
 *  - 存在但非本商户 → 403 FORBIDDEN（全站统一）
 */
function owned(db, coll, id, ctx) {
  const bag = db[coll];
  const rec = bag && typeof bag === 'object' ? bag[id] : null;
  if (!rec) fail(404, 'NOT_FOUND', '记录不存在或已失效。');
  if (!belongsTo(rec, ctx)) fail(403, 'FORBIDDEN', '无权访问其他商户的记录。');
  return rec;
}

/**
 * 给新建业务记录强制注入 5 个分区/来源字段（只增不减）。
 * @param {Object} rec 已写入库的对象引用
 * @param {Object} ctx 请求上下文
 * @param {Object} [opts] 可覆盖 data_origin/source_ref/simulated
 */
function stamp(rec, ctx, opts = {}) {
  if (!rec || typeof rec !== 'object') return rec;
  const demo = opts.demo !== undefined ? opts.demo : (ctx && ctx.simulated !== false);
  rec.merchant_id = (ctx && ctx.merchant_id) || env.defaultMerchantId();
  rec.demo = !!demo;
  rec.data_origin = opts.data_origin || (ctx && ctx.data_origin) || (demo ? 'demo' : 'real');
  rec.simulated = opts.simulated !== undefined ? opts.simulated : !!demo;
  rec.source_ref = opts.source_ref || (ctx && ctx.source_ref) || 'user_input';
  if (!rec.created_at) rec.created_at = Date.now();
  return rec;
}

/** 是否可写（用于更新/删除前的归属判断）。 */
function writable(rec, ctx) {
  return belongsTo(rec, ctx);
}

module.exports = {
  DEFAULT_MERCHANT,
  UNSCOPED,
  ownerOf,
  belongsTo,
  all,
  owned,
  stamp,
  writable,
};
