'use strict';
/**
 * 供应商档案服务（T03 · 零依赖）
 *
 * 全部读写经 scope 分区；敏感操作（创建/改状态/换供应商）校验 owner|manager 并写 operation_logs。
 * 换供应商必须显式授权：未带 authorized:true 或非 owner/manager → 403 SUPPLIER_SWITCH_UNAUTHORIZED。
 */
const store = require('./store');
const scope = require('./scope');
const context = require('./context');
const operationLog = require('./operation-log');

const WRITE_ROLES = ['owner', 'manager'];
const ALLOWED_STATUS = ['active', 'preferred', 'backup', 'disabled'];

/** 本商户供应商列表（倒序）。 */
function list(ctx) {
  const rows = scope.all(store.get(), 'suppliers', ctx);
  return rows.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

/** 单条详情（跨商户 403 / 不存在 404）。 */
function detail(ctx, id) {
  return scope.owned(store.get(), 'suppliers', id, ctx);
}

/** 新建供应商档案。 */
function create(ctx, payload) {
  const db = store.get();
  if (!WRITE_ROLES.includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'supplier', null, { action: 'supplier.create', role: ctx.role }, null);
    context.assertRole(ctx, WRITE_ROLES);
  }
  const name = String((payload && payload.name) || '').trim();
  if (!name) context.fail(400, 'INVALID_SUPPLIER', '供应商名称不能为空。');
  const id = store.uid('sup');
  const rec = {
    id,
    name,
    contact: String((payload && payload.contact) || ''),
    main_products: Array.isArray(payload && payload.main_products) ? payload.main_products.slice(0, 30) : [],
    frequent_products: Array.isArray(payload && payload.frequent_products) ? payload.frequent_products.slice(0, 30) : [],
    moq: payload && payload.moq != null ? Number(payload.moq) : null,
    freight: payload && payload.freight != null ? Number(payload.freight) : null,
    lead_time_hours: payload && payload.lead_time_hours != null ? Number(payload.lead_time_hours) : null,
    status: 'active',
    note: String((payload && payload.note) || ''),
    history: [],
    created_at: Date.now(),
    updated_at: Date.now(),
  };
  scope.stamp(rec, ctx, { source_ref: `suppliers:${id}:user_input` });
  db.suppliers[id] = rec;
  operationLog.write(ctx, 'supplier.create', 'supplier', id, null, rec);
  store.saveNow();
  return rec;
}

/** 修改档案字段（不覆盖分区与来源字段）。 */
function update(ctx, id, patch) {
  const db = store.get();
  if (!WRITE_ROLES.includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'supplier', id, { action: 'supplier.update', role: ctx.role }, null);
    context.assertRole(ctx, WRITE_ROLES);
  }
  const rec = scope.owned(db, 'suppliers', id, ctx);
  const before = { name: rec.name, status: rec.status, contact: rec.contact };
  for (const key of ['name', 'contact', 'main_products', 'frequent_products', 'moq', 'freight', 'lead_time_hours', 'note']) {
    if (patch && key in patch) rec[key] = patch[key];
  }
  rec.updated_at = Date.now();
  operationLog.write(ctx, 'supplier.update', 'supplier', id, before, rec);
  store.saveNow();
  return rec;
}

/** 启停供应商（buyer 无权）。 */
function setStatus(ctx, id, status) {
  const db = store.get();
  if (!WRITE_ROLES.includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'supplier', id, { action: 'supplier.setStatus', status, role: ctx.role }, null);
    context.assertRole(ctx, WRITE_ROLES);
  }
  if (!ALLOWED_STATUS.includes(status)) {
    context.fail(400, 'INVALID_STATUS', `状态只能是 ${ALLOWED_STATUS.join(' / ')}。`);
  }
  const rec = scope.owned(db, 'suppliers', id, ctx);
  const before = { status: rec.status };
  rec.status = status;
  rec.updated_at = Date.now();
  operationLog.write(ctx, 'supplier.setStatus', 'supplier', id, before, { status });
  store.saveNow();
  return rec;
}

/**
 * 换供应商的显式授权断言：必须由 owner|manager 且携带 authorized === true。
 * 未授权一律 403 SUPPLIER_SWITCH_UNAUTHORIZED，并留审计记录。
 */
function assertSwitchAuthorized(ctx, fromId, toId, authorized) {
  const allowed = WRITE_ROLES.includes(ctx && ctx.role) && authorized === true;
  if (!allowed) {
    operationLog.write(ctx, 'auth.denied', 'supplier', fromId || null, {
      action: 'supplier.switch', from_id: fromId, to_id: toId,
      authorized: !!authorized, role: ctx && ctx.role,
    }, null);
    context.fail(403, 'SUPPLIER_SWITCH_UNAUTHORIZED',
      '更换供应商需要店主/店长身份并显式确认授权（authorized:true）。');
  }
  const db = store.get();
  const from = fromId ? scope.owned(db, 'suppliers', fromId, ctx) : null;
  const to = toId ? scope.owned(db, 'suppliers', toId, ctx) : null;
  operationLog.write(ctx, 'supplier.switch', 'supplier', toId || fromId || null,
    { from_id: fromId, to_id: toId }, { authorized: true, switched: true });
  return { ok: true, from, to, authorized: true };
}

module.exports = {
  ALLOWED_STATUS,
  list,
  detail,
  create,
  update,
  setStatus,
  assertSwitchAuthorized,
};
