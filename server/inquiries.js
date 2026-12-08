'use strict';
/**
 * 询价记录
 * 只做一件事：把店主发给某个节点的询价消息落盘，按节点回放。
 * 演示环境没有商家侧，不会产生回复；页面必须如实说明这一点。
 */

const store = require('./store');
const market = require('./market');

const MAX_MESSAGE = 1000;

function allFor(merchantId) {
  const db = store.get();
  if (!db.inquiries) db.inquiries = {};
  const rows = Object.values(db.inquiries).filter((i) => !merchantId || i.merchant_id === merchantId);
  return rows.sort((a, b) => a.created_at - b.created_at);
}

function create(body) {
  const merchantId = String(body.merchant_id || '').trim();
  const message = String(body.message || '').trim();
  if (!merchantId) return [400, { error: 'missing_merchant_id', message: '缺少询价对象。' }];

  const merchant = market.detail(merchantId);
  if (!merchant) return [404, { error: 'MERCHANT_NOT_FOUND', message: '这个节点不存在，可能已下架。' }];
  if (!message) return [400, { error: 'EMPTY_MESSAGE', message: '请先写一句询价内容。' }];
  if (message.length > MAX_MESSAGE) return [400, { error: 'MESSAGE_TOO_LONG', message: `询价内容请控制在 ${MAX_MESSAGE} 字以内。` }];

  const db = store.get();
  if (!db.inquiries) db.inquiries = {};
  const id = store.uid('inq');
  const record = {
    id,
    merchant_id: merchant.id,
    merchant_name: merchant.name,
    kind: merchant.kind,
    item: String(body.item || '').trim().slice(0, 200) || null,
    message,
    from: '店主',
    status: 'sent',
    created_at: Date.now(),
  };
  db.inquiries[id] = record;
  store.saveNow();
  return { inquiry: record };
}

module.exports = { allFor, create };
