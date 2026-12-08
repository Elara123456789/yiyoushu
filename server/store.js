'use strict';
/**
 * 本地 JSON 持久化（零依赖）
 * 生产版替换为 MySQL/PostgreSQL，接口保持 async 形状不变即可。
 *
 * v1.0 变更：
 *  - ensure() 改用 schema.ensureCollections(db) 幂等补键（旧 8 键保持，新 22 集合自动补齐）。
 *  - 新增 resetScoped(merchantId)：仅删除指定 merchant_id 分区的业务记录，全局键与主数据保留。
 *  - get/save/saveNow/uid/reset/DB_FILE 的签名与行为完全不变。
 */
const fs = require('fs');
const path = require('path');
const schema = require('./schema');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

let db = null;

/** 原子写：先写 tmp 再 rename，避免中断导致文件损坏。 */
function persist() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    db = schema.freshDb();
    persist();
    return;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8').replace(/^\uFEFF/, '');
    db = JSON.parse(raw);
    const before = Object.keys(db).length;
    schema.ensureCollections(db);
    // 只有当确实补了键（v0.6 旧库首次加载）才回写，避免每次启动都做无意义落盘。
    if (Object.keys(db).length !== before) persist();
  } catch (e) {
    // 解析失败不直接覆盖：先把原文件备份成 db.json.broken-时间戳，再重建。
    const backup = `${DB_FILE}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    let kept = false;
    try {
      fs.copyFileSync(DB_FILE, backup);
      kept = true;
    } catch (err) {
      console.error('[store] db.json 备份失败', err.message);
    }
    console.error(`[store] db.json 解析失败，已重建${kept ? `；原文件备份在 ${backup}` : ''}`, e.message);
    db = schema.freshDb();
    persist();
  }
}

let writeTimer = null;
let inTransaction = false;

// Synchronous domain operations share one atomic file replacement.
function transaction(action) {
  if (inTransaction) return action();
  const before = structuredClone(get());
  inTransaction = true;
  try {
    const result = action();
    persist();
    return result;
  } catch (error) {
    db = before;
    throw error;
  } finally {
    inTransaction = false;
  }
}

/** 合并写（同一 tick 内多次修改只落盘一次）。 */
function save() {
  if (inTransaction) return;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try {
      persist();
    } catch (e) {
      console.error('[store] 落盘失败', e.message);
    }
  }, 20);
}

/** 关键路径同步落盘（支付确认/入账前必须确保已持久化）。 */
function saveNow() {
  if (inTransaction) return;
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  persist();
}

function get() {
  if (!db) ensure();
  return db;
}

function uid(prefix) {
  const d = get();
  const n = (d.counters[prefix] || 0) + 1;
  d.counters[prefix] = n;
  return `${prefix}_${Date.now().toString(36)}${String(n).padStart(3, '0')}`;
}

/** 整库重置（admin/reset、seed --force 使用）：回到全新的 v1 空库。 */
function reset() {
  db = schema.freshDb();
  persist();
}

/**
 * 按商户分区重置（demo/reset 使用）：
 * 只删除 merchant_id === merchantId 的业务记录；GLOBAL_KEYS 中的全局键与主数据
 * （merchants/stores/users/auth_tokens/products/counters/prefs/seq_log/meta...）一律保留，
 * 保证真实分区与账号体系零改动。
 * @returns {{merchant_id:string, removed:number, by_collection:Object}}
 */
function resetScoped(merchantId) {
  const d = get();
  const target = String(merchantId || schema.DEMO_MERCHANT_ID);
  const globalSet = new Set(schema.GLOBAL_KEYS);
  const byCollection = {};
  let removed = 0;

  for (const key of Object.keys(d)) {
    if (globalSet.has(key)) continue;
    const bag = d[key];
    if (!bag || typeof bag !== 'object' || Array.isArray(bag)) continue;
    let count = 0;
    for (const id of Object.keys(bag)) {
      const rec = bag[id];
      if (rec && typeof rec === 'object' && rec.merchant_id === target) {
        delete bag[id];
        count += 1;
      }
    }
    if (count) {
      byCollection[key] = count;
      removed += count;
    }
  }
  saveNow();
  return { merchant_id: target, removed, by_collection: byCollection };
}

module.exports = { transaction, get, save, saveNow, uid, reset, resetScoped, DB_FILE };
