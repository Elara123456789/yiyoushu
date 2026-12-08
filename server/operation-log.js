'use strict';
/**
 * 敏感操作审计日志（零依赖）
 *
 * 显式过滤 token / password / private_key / authorization / sign / notify_raw 等键，
 * 绝不把令牌、口令、密钥写进 data/db.json 或日志。
 */
const store = require('./store');
const scope = require('./scope');

const SENSITIVE_KEY = /(token|password|pwd|private_key|public_key|secret|api_key|authorization|sign|notify_raw|cookie|credential)/i;
const REDACTED = '[redacted]';

/** 递归清洗：命中的键替换为 [redacted]，数组逐项处理，限制深度防止循环引用。 */
function sanitize(value, depth = 0) {
  if (value == null) return value;
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(k)) out[k] = REDACTED;
      else out[k] = sanitize(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 400) return value.slice(0, 400) + '…';
  return value;
}

/**
 * 写一条审计记录。
 * @param {Object} ctx 请求上下文
 * @param {string} action 如 'order.confirm' / 'order.cancel' / 'auth.denied'
 * @param {string} targetType 目标类型
 * @param {string} targetId 目标 id
 * @param {*} before 变更前（可空）
 * @param {*} after 变更后（可空）
 */
function write(ctx, action, targetType, targetId, before, after) {
  const db = store.get();
  if (!db.operation_logs) db.operation_logs = {};
  const c = ctx || {};
  const id = store.uid('oplog');
  const rec = {
    id,
    action: String(action || 'unknown'),
    target_type: targetType == null ? null : String(targetType),
    target_id: targetId == null ? null : String(targetId),
    before: before == null ? null : sanitize(before),
    after: after == null ? null : sanitize(after),
    at: Date.now(),
  };
  scope.stamp(rec, c, { source_ref: 'operation_logs:' + id });
  rec.user_id = c.user ? c.user.id : 'anonymous';
  rec.role = c.role || 'guest';
  db.operation_logs[id] = rec;
  store.save();
  return rec;
}

/** 按商户分区读取日志（可按 action 过滤），倒序。 */
function list(ctx, filter = {}) {
  const db = store.get();
  let rows = scope.all(db, 'operation_logs', ctx);
  if (filter.action) rows = rows.filter((r) => r.action === filter.action);
  return rows.sort((a, b) => (b.at || 0) - (a.at || 0));
}

module.exports = { write, list, sanitize, SENSITIVE_KEY };
