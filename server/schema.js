'use strict';
/**
 * 蚁有数 v1.0 · 数据字典与集合骨架（零依赖）
 *
 * 设计要点（架构文档 §3.1 / D3）：
 *  - 单物理库 data/db.json + 强制 merchant_id 逻辑分区，不拆双库。
 *  - 旧 8 键 sessions/orders/payments/tasks/prefs/counters/seq_log/memory_hidden 原样保留，
 *    其中 prefs/counters/seq_log/memory_hidden 是全局兼容键，不参与分区。
 *  - 每条业务记录强制三字段 data_origin / simulated / source_ref，另有 merchant_id / demo / created_at。
 *  - ensureCollections(db) 幂等：只为缺失的顶层键补默认值，绝不覆盖已有数据。
 */

const SCHEMA_VERSION = 2;

/** 默认商户（未登录、compat 游客身份所属分区）。 */
const DEMO_MERCHANT_ID = 'm_demo';

/** 需要重置演示库时保留的全局/主数据集合（不随 m_demo 分区删除）。 */
const GLOBAL_KEYS = [
  'meta', 'prefs', 'counters', 'seq_log', 'memory_hidden',
  'merchants', 'stores', 'users', 'auth_tokens', 'products', 'inquiries',
];

/** map 型集合：键 -> 记录对象。 */
const MAP_COLLECTIONS = [
  'merchants', 'stores', 'users', 'auth_tokens', 'products', 'suppliers', 'quotes',
  'inventory', 'stock_ledger', 'purchase_tasks', 'order_items', 'orders', 'payments',
  'fulfillments', 'receipts', 'alerts', 'reports', 'agent_memory', 'conversations',
  'notifications', 'operation_logs', 'import_batches', 'sessions', 'tasks',
  'inquiries', 'idempotency', 'counters',
];

/** 字段字典：供迁移/校验/文档使用，不参与运行时逻辑。 */
const COLLECTIONS = {
  meta: ['schema_version', 'migrated_at', 'migrated_from', 'orders_before', 'orders_after', 'migration_complete'],
  merchants: ['id', 'name', 'type', 'mode', 'store_ids', 'prefs', 'price_alert_threshold', 'created_at'],
  stores: ['id', 'merchant_id', 'name', 'address', 'contact', 'is_default'],
  users: ['id', 'merchant_id', 'store_id', 'username', 'role', 'display_name', 'pwd_hash', 'demo', 'status'],
  auth_tokens: ['token', 'user_id', 'merchant_id', 'mode', 'issued_at', 'expires_at', 'revoked'],
  products: ['id', 'category', 'name', 'spec', 'supplier_id', 'base_unit', 'price_per_unit', 'moq', 'units_per_pack', 'sell_by_pack', 'freight', 'lead_time_hours', 'stock', 'data_origin', 'source_ref'],
  suppliers: ['id', 'merchant_id', 'name', 'contact', 'main_products', 'frequent_products', 'moq', 'freight', 'lead_time_hours', 'status', 'note', 'history', 'data_origin', 'source_ref', 'simulated', 'demo'],
  quotes: ['id', 'merchant_id', 'supplier_id', 'sku_id', 'price', 'freight', 'moq', 'lead_time_hours', 'valid_until', 'recorded_at', 'source_ref', 'simulated', 'data_origin', 'demo'],
  inventory: ['id', 'merchant_id', 'sku_id', 'name', 'spec_text', 'unit', 'on_hand', 'daily_usage', 'daily_usage_source', 'safety_stock', 'in_transit_qty', 'in_transit_eta', 'last_checked_at', 'lead_time_hours', 'units_per_pack', 'data_origin', 'source_ref', 'simulated', 'demo'],
  stock_ledger: ['id', 'merchant_id', 'sku_id', 'at', 'type', 'qty_delta', 'balance_after', 'ref_order_id', 'ref_receive_id', 'unique_key', 'source_ref', 'simulated', 'demo'],
  purchase_tasks: ['id', 'merchant_id', 'session_id', 'status', 'budget', 'items', 'by_supplier', 'goods_amount', 'freight', 'total', 'over_budget', 'conflicts', 'plan_source', 'quote_valid_until', 'data_origin', 'source_ref', 'simulated', 'demo'],
  order_items: ['id', 'order_id', 'sku_id', 'merchant_id'],
  orders: ['id', 'no', 'merchant_id', 'status', 'items', 'total', 'payment_id', 'timeline', 'data_origin', 'simulated', 'source_ref', 'demo'],
  payments: ['id', 'order_id', 'merchant_id', 'status', 'amount', 'provider'],
  fulfillments: ['id', 'merchant_id', 'order_id', 'ship_at', 'simulated', 'nodes', 'status'],
  receipts: ['id', 'merchant_id', 'order_id', 'received_at', 'received_qty', 'shortage_damage', 'receive_unique_key', 'simulated', 'source_ref'],
  alerts: ['id', 'merchant_id', 'type', 'sku_id', 'supplier_id', 'prev_price', 'cur_price', 'change_pct', 'threshold', 'source_ref', 'created_at', 'simulated', 'demo'],
  reports: ['id', 'merchant_id', 'kind', 'period', 'metrics', 'generated_at'],
  agent_memory: ['id', 'merchant_id', 'kind', 'ref_id', 'payload', 'origin', 'hidden', 'source_ref'],
  conversations: ['id', 'merchant_id', 'session_id', 'messages', 'agent_state', 'trace', 'created_at'],
  notifications: ['id', 'merchant_id', 'type', 'title', 'body', 'source_ref', 'read', 'created_at'],
  operation_logs: ['id', 'merchant_id', 'user_id', 'role', 'action', 'target_type', 'target_id', 'before', 'after', 'at'],
  import_batches: ['id', 'merchant_id', 'status', 'rows', 'source_ref', 'created_at'],
  sessions: ['id', 'merchant_id', 'draft', 'task_draft', 'messages', 'agent_state', 'cards_log', 'mode', 'created_at'],
  tasks: ['id', 'merchant_id', 'session_id', 'status', 'sku_id', 'rule', 'created_at'],
  inquiries: ['id', 'merchant_id', 'message', 'created_at'],
  idempotency: ['key', 'merchant_id', 'action', 'target_id', 'created_at'],
  counters: [],
  prefs: ['address', 'contact'],
  seq_log: [],
  memory_hidden: ['skus', 'suppliers', 'orders'],
};

/** v0.6 的默认收货信息，保持与旧 store.EMPTY 完全一致（bootstrap 依赖）。 */
const DEFAULT_PREFS = {
  address: '中山市石岐街道 学院路 1 号 · 老陈快餐（后厨收货）',
  contact: '陈先生 138****6621',
};

/** 生成一份全新的空 v1 库（不读写磁盘）。 */
function freshDb() {
  const db = {};
  for (const key of MAP_COLLECTIONS) db[key] = {};
  db.meta = {
    schema_version: SCHEMA_VERSION,
    migrated_at: null,
    migrated_from: null,
    orders_before: null,
    orders_after: null,
    migration_complete: false,
  };
  db.prefs = { ...DEFAULT_PREFS };
  db.seq_log = [];
  db.memory_hidden = { skus: [], suppliers: [], orders: [] };
  return db;
}

/**
 * 幂等补键：给已存在的库补齐 v1 顶层键，只补缺失项，不覆盖任何已有内容。
 * 服务启动（store.ensure）与迁移脚本都会调用，可重复执行。
 */
function ensureCollections(db) {
  if (!db || typeof db !== 'object') return db;
  for (const key of MAP_COLLECTIONS) {
    if (db[key] == null || typeof db[key] !== 'object' || Array.isArray(db[key])) db[key] = {};
  }
  if (!db.meta || typeof db.meta !== 'object' || Array.isArray(db.meta)) db.meta = {};
  if (db.meta.schema_version == null) db.meta.schema_version = SCHEMA_VERSION;
  if (!db.prefs || typeof db.prefs !== 'object' || Array.isArray(db.prefs)) db.prefs = { ...DEFAULT_PREFS };
  if (!Array.isArray(db.seq_log)) db.seq_log = [];
  if (!db.memory_hidden || typeof db.memory_hidden !== 'object' || Array.isArray(db.memory_hidden)) {
    db.memory_hidden = { skus: [], suppliers: [], orders: [] };
  }
  for (const key of ['skus', 'suppliers', 'orders']) {
    if (!Array.isArray(db.memory_hidden[key])) db.memory_hidden[key] = [];
  }
  return db;
}

/** EMPTY_V1：模板快照（导出供外部读取，勿直接修改）。 */
const EMPTY_V1 = freshDb();

module.exports = {
  SCHEMA_VERSION,
  DEMO_MERCHANT_ID,
  DEFAULT_PREFS,
  GLOBAL_KEYS,
  MAP_COLLECTIONS,
  COLLECTIONS,
  EMPTY_V1,
  freshDb,
  ensureCollections,
};
