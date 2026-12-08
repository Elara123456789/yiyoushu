'use strict';
/**
 * v0.6.0 → v1.0 数据迁移（零依赖，幂等）
 *
 * 用法：node scripts/migrate-v06.js
 *
 * 步骤：
 *  ① data/db.json → data/db.json.v06-backup-<ts>（迁移前快照）
 *  ② 用 schema.ensureCollections 补齐 22 集合（旧 8 键保持）
 *  ③ 建 m_demo / m_real_001 / st_demo / 演示账号
 *  ④ 旧 sessions/orders/payments/tasks 逐条打 merchant_id/demo/data_origin/simulated/source_ref
 *  ⑤ prefs 归入 merchants[m_demo].prefs（保留全局 db.prefs，兼容 bootstrap）
 *  ⑥ 断言订单数不丢（orders_before === orders_after），写 meta（schema_version=2）
 *
 * 幂等：meta.schema_version === 2 时输出「已是 v2，跳过」并退出 0，不改动任何数据。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const schema = require('../server/schema');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const LEGACY_KEYS = ['sessions', 'orders', 'payments', 'tasks'];
const MIGRATION_TAG = 'v0.6-migration';

/** 与 server/auth.js 一致的本地口令摘要（仅演示，非生产口令存储）。 */
function hashPassword(plain) {
  return crypto.createHash('sha256').update('ant-v1-demo:' + String(plain)).digest('hex');
}

function readDb() {
  if (!fs.existsSync(DB_FILE)) return {};
  const raw = fs.readFileSync(DB_FILE, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function writeDb(db) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function stampLegacy(rec) {
  if (!rec || typeof rec !== 'object') return;
  // 只增不减：已存在的字段一律保留
  if (!rec.merchant_id) rec.merchant_id = 'm_demo';
  if (rec.demo === undefined) rec.demo = true;
  if (!rec.data_origin) rec.data_origin = 'demo';
  if (rec.simulated === undefined) rec.simulated = true;
  if (!rec.source_ref) rec.source_ref = MIGRATION_TAG;
}

function buildAccounts() {
  const pwd = hashPassword('demo1234');
  return {
    u_demo_owner: {
      id: 'u_demo_owner', merchant_id: 'm_demo', store_id: 'st_demo',
      username: 'demo_owner', role: 'owner', display_name: '老陈（店主）',
      pwd_hash: pwd, demo: true, status: 'active',
      data_origin: 'demo', simulated: true, source_ref: MIGRATION_TAG,
    },
    u_demo_manager: {
      id: 'u_demo_manager', merchant_id: 'm_demo', store_id: 'st_demo',
      username: 'demo_manager', role: 'manager', display_name: '阿芳（店长）',
      pwd_hash: pwd, demo: true, status: 'active',
      data_origin: 'demo', simulated: true, source_ref: MIGRATION_TAG,
    },
    u_demo_buyer: {
      id: 'u_demo_buyer', merchant_id: 'm_demo', store_id: 'st_demo',
      username: 'demo_buyer', role: 'buyer', display_name: '小周（采购员）',
      pwd_hash: pwd, demo: true, status: 'active',
      data_origin: 'demo', simulated: true, source_ref: MIGRATION_TAG,
    },
    // 真实分区账号：仅用于验证商户隔离（空库，无任何业务数据）。
    u_real_owner: {
      id: 'u_real_owner', merchant_id: 'm_real_001', store_id: 'st_real_001',
      username: 'real_owner', role: 'owner', display_name: '真实商户（店主）',
      pwd_hash: pwd, demo: false, status: 'active',
      data_origin: 'real', simulated: false, source_ref: MIGRATION_TAG,
    },
  };
}

function ensureMasterData(db) {
  const now = Date.now();
  const prefs = db.prefs || { ...schema.DEFAULT_PREFS };

  if (!db.merchants) db.merchants = {};
  if (!db.merchants.m_demo) {
    db.merchants.m_demo = {
      id: 'm_demo', name: '老陈快餐 · 中山石岐店', type: 'demo', mode: 'demo',
      store_ids: ['st_demo'], prefs: { ...prefs }, price_alert_threshold: 0.10,
      created_at: now, demo: true, data_origin: 'demo', simulated: true, source_ref: MIGRATION_TAG,
    };
  }
  if (!db.merchants.m_real_001) {
    db.merchants.m_real_001 = {
      id: 'm_real_001', name: '真实商户（空库）', type: 'real', mode: 'real',
      store_ids: ['st_real_001'], prefs: { address: '', contact: '' }, price_alert_threshold: 0.10,
      created_at: now, demo: false, data_origin: 'real', simulated: false, source_ref: MIGRATION_TAG,
    };
  }

  if (!db.stores) db.stores = {};
  if (!db.stores.st_demo) {
    db.stores.st_demo = {
      id: 'st_demo', merchant_id: 'm_demo', name: '老陈快餐 · 中山石岐店',
      address: prefs.address || '', contact: prefs.contact || '', is_default: true,
      demo: true, data_origin: 'demo', simulated: true, source_ref: MIGRATION_TAG,
    };
  }
  if (!db.stores.st_real_001) {
    db.stores.st_real_001 = {
      id: 'st_real_001', merchant_id: 'm_real_001', name: '真实商户门店',
      address: '', contact: '', is_default: true,
      demo: false, data_origin: 'real', simulated: false, source_ref: MIGRATION_TAG,
    };
  }

  if (!db.users) db.users = {};
  const accounts = buildAccounts();
  for (const [id, user] of Object.entries(accounts)) {
    if (!db.users[id]) db.users[id] = user;
  }
  if (!db.auth_tokens) db.auth_tokens = {};
  if (!db.idempotency) db.idempotency = {};
}

function main() {
  let db = readDb();

  // 幂等短路：已经是 v2 就完全不动数据。
  if (db.meta && db.meta.schema_version === 2) {
    console.log('已是 v2，跳过（data/db.json 未改动）。');
    return;
  }

  // ① 迁移前快照备份
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(DATA_DIR, `db.json.v06-backup-${ts}`);
  if (fs.existsSync(DB_FILE)) {
    fs.copyFileSync(DB_FILE, backup);
  } else {
    fs.writeFileSync(backup, JSON.stringify(db, null, 2));
  }
  console.log(`备份：${path.basename(backup)}`);

  // ② 记录迁移前订单数（断言用）
  const ordersBefore = Object.keys(db.orders || {}).length;

  // ③ 补 22 集合（幂等）
  schema.ensureCollections(db);

  // ④ 建主数据 + 账号
  ensureMasterData(db);

  // ⑤ 旧业务记录打分区标
  for (const key of LEGACY_KEYS) {
    const bag = db[key];
    if (!bag || typeof bag !== 'object') continue;
    for (const id of Object.keys(bag)) stampLegacy(bag[id]);
  }

  // ⑥ prefs 归入 m_demo 商户档案（保留全局 db.prefs）
  if (db.merchants.m_demo) {
    db.merchants.m_demo.prefs = { ...(db.prefs || {}) };
  }

  // ⑦ 断言订单数不丢
  const ordersAfter = Object.keys(db.orders || {}).length;
  if (ordersAfter !== ordersBefore) {
    console.error(`迁移失败：orders_before=${ordersBefore} orders_after=${ordersAfter}，订单数不一致，已保留原文件。`);
    process.exit(1);
  }

  // ⑧ 写 meta
  db.meta = {
    schema_version: 2,
    migrated_at: Date.now(),
    migrated_from: '0.6.0',
    orders_before: ordersBefore,
    orders_after: ordersAfter,
    migration_complete: true,
  };

  writeDb(db);
  console.log(`orders_before=${ordersBefore} orders_after=${ordersAfter}（一致，订单零丢失）`);
  console.log(`顶层键数量=${Object.keys(db).length} meta.schema_version=${db.meta.schema_version}`);
  console.log(`迁移完成：m_demo（老陈快餐·中山石岐店）=demo 分区，m_real_001=real 空库分区。`);
}

main();
