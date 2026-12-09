'use strict';
/**
 * Agent Pay 可控模拟支付通道（v1.2 · 零依赖）
 *
 * 目标：在**不接入官方 Agent Pay** 的前提下，提供一套可控、可观测、
 * 与真实支付链路等价的模拟流程，用于演示与自动化验证。
 *
 * 状态机：
 *   created → authorized → processing → succeeded | failed | expired
 *                                              ↓
 *                                           closed（订单取消）
 *
 * 覆盖能力：
 *   - 支付发起（authorize / execute，支持幂等键与 TTL）
 *   - 参数校验（授权态、金额、订单号、HMAC 签名、时间窗、状态）
 *   - 订单状态流转（由路由层调用 order.markPaid，支付层不越界）
 *   - 成功 / 失败 / 超时（TTL + lazy sweep + 定时扫单）
 *   - 回调与状态同步（callback / statusOf）
 *   - 异常处理（未知支付单、非法签名、金额不一致、重复回调、超时、状态非法）
 *   - 幂等保护（idempotency_key 短路、终态短路、回调去重）
 *   - 日志（flow[] 业务流转 + 路由层 operation_log 审计）
 *
 * 红线：这是模拟通道，非真实资金交易；官方 Agent Pay 未接入（agent_pay 恒 unauthorized）。
 */
const crypto = require('crypto');
const store = require('./store');

const TTL_DEFAULT_MS = 60_000;
const REPLAY_WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

const STAGES = {
  CREATED: 'created',
  AUTHORIZED: 'authorized',
  PROCESSING: 'processing',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  EXPIRED: 'expired',
  CLOSED: 'closed',
};

const TERMINAL = new Set(['paid', 'failed', 'expired', 'closed', 'refund_needed']);

/** 签名密钥：演示默认值，可用环境变量覆盖（仅服务端）。 */
function secret() {
  return process.env.AGENT_PAY_SECRET || 'agent-pay-demo-secret';
}

/** 默认 TTL（毫秒），可用 AGENT_PAY_TTL_MS 覆盖。 */
function ttlMs() {
  const n = Number(process.env.AGENT_PAY_TTL_MS);
  return Number.isFinite(n) && n >= 1_000 ? n : TTL_DEFAULT_MS;
}

/** 回调签名：HMAC-SHA256(payment_id|out_trade_no|amount|status|timestamp)。 */
function signOf(paymentId, outTradeNo, amount, status, timestamp) {
  const raw = [paymentId, outTradeNo, Number(amount).toFixed(2), status, String(timestamp)].join('|');
  return crypto.createHmac('sha256', secret()).update(raw).digest('hex');
}

function find(id) {
  return store.get().payments[id] || null;
}

function err(code, message, status) {
  return { ok: false, error: code, message, status };
}

function ensureFlow(p) {
  if (!p.agent_pay_flow) {
    p.agent_pay_flow = {
      scenario: 'agent_pay_simulated',
      stage: STAGES.CREATED,
      authorized: false,
      authorized_at: null,
      initiated_at: null,
      processing_at: null,
      settled_at: null,
      expires_at: null,
      idempotency_key: null,
      callback_received_at: null,
      callback_raw: null,
      attempts: 0,
      last_error: null,
      note: 'Agent Pay 可控模拟通道；官方 Agent Pay 未接入 · 待授权',
    };
  }
  return p.agent_pay_flow;
}

function pushStage(p, stage, text, extra) {
  if (!Array.isArray(p.flow)) p.flow = [];
  p.flow.push({ at: Date.now(), stage, text, ...(extra || {}) });
}

function setStage(p, stage) {
  ensureFlow(p).stage = stage;
}

/** 授权：Agent 获得支付授权（幂等）。 */
function authorize(id) {
  const p = find(id);
  if (!p) return err('payment_not_found', '支付单不存在。', 404);
  if (p.mode === 'real' || p.is_real) return err('REAL_PAYMENT', '生产支付不能使用模拟通道', 403);
  if (p.status === 'paid') return { ok: true, already: true, payment: p };
  if (TERMINAL.has(p.status)) return err('PAYMENT_CLOSED', '支付单已终结，不能授权。', 409);
  const f = ensureFlow(p);
  if (!f.authorized) {
    f.authorized = true;
    f.authorized_at = Date.now();
    setStage(p, STAGES.AUTHORIZED);
    pushStage(p, 'authorized', 'Agent 已获得支付授权');
    store.save();
    return { ok: true, payment: p, already: false };
  }
  return { ok: true, payment: p, already: true };
}

/** 发起支付：进入 processing，设置超时窗口（幂等键短路）。 */
function execute(id, opts = {}) {
  const p = find(id);
  if (!p) return err('payment_not_found', '支付单不存在。', 404);
  if (p.mode === 'real' || p.is_real) return err('REAL_PAYMENT', '生产支付不能使用模拟通道', 403);
  const f = ensureFlow(p);
  const key = typeof opts.idempotency_key === 'string' ? opts.idempotency_key.trim() : '';

  if (p.status === 'paid') return { ok: true, already: true, payment: p };
  if (key && f.idempotency_key && f.idempotency_key === key) {
    return { ok: true, already: true, payment: p, idempotent: true };
  }
  if (!f.authorized) return err('NOT_AUTHORIZED', '请先完成支付授权。', 409);
  if (TERMINAL.has(p.status)) return err('PAYMENT_CLOSED', '支付单已终结，不能发起。', 409);
  if (f.attempts >= MAX_ATTEMPTS) return err('TOO_MANY_ATTEMPTS', '发起次数过多，请重新创建支付单。', 429);
  if (p.status === 'processing') return { ok: true, payment: p, already: true };

  const ttl = Math.max(1_000, Number(opts.ttl_ms) || ttlMs());
  const now = Date.now();
  if (key && !f.idempotency_key) f.idempotency_key = key;
  f.initiated_at = f.initiated_at || now;
  f.processing_at = now;
  f.expires_at = now + ttl;
  f.attempts += 1;
  f.last_error = null;
  p.status = 'processing';
  p.note = 'Agent Pay 已发起，等待回调/查询确认（模拟通道）';
  setStage(p, STAGES.PROCESSING);
  pushStage(p, 'initiated', '已发起 Agent Pay 支付请求');
  pushStage(p, 'processing', `支付处理中，超时 ${Math.round(ttl / 1000)} 秒`);
  store.save();
  return { ok: true, payment: p, ttl_ms: ttl, already: false };
}

/** 单笔超时检查：processing 且超过 expires_at → expired。 */
function sweepOne(p) {
  if (!p || p.mode === 'real' || p.is_real || p.status !== 'processing') return false;
  const f = ensureFlow(p);
  if (!f.expires_at || Date.now() <= f.expires_at) return false;
  p.status = 'expired';
  f.settled_at = Date.now();
  f.last_error = 'PAYMENT_TIMEOUT';
  p.note = 'Agent Pay 超时关闭（模拟通道）';
  setStage(p, STAGES.EXPIRED);
  pushStage(p, 'expired', '支付超时，已自动关闭');
  store.save();
  return true;
}

/**
 * 回调：验签 → 校验金额/订单号/时间窗 → 幂等短路 → 超时检查 → 结算。
 * 成功只改支付单状态；订单状态由路由层同步（order.markPaid）。
 */
function callback(body = {}) {
  const { payment_id, out_trade_no, amount, status, timestamp, sign, trade_no } = body;
  if (!payment_id || !out_trade_no || amount == null || !status || !timestamp || !sign) {
    return err('INVALID_PARAM', '回调缺少必填参数（payment_id/out_trade_no/amount/status/timestamp/sign）。', 400);
  }
  if (!['success', 'fail'].includes(status)) return err('INVALID_STATUS', '回调 status 只能是 success 或 fail。', 400);

  const p = find(payment_id);
  if (!p) return err('payment_not_found', '支付单不存在。', 404);
  if (p.mode === 'real' || p.is_real) return err('REAL_PAYMENT', '生产支付不能使用模拟通道', 403);

  if (Number(amount).toFixed(2) !== Number(p.amount).toFixed(2)) {
    return err('AMOUNT_MISMATCH', '回调金额与支付单不一致。', 400);
  }
  if (String(out_trade_no) !== String(p.out_trade_no)) {
    return err('TRADE_NO_MISMATCH', '回调订单号与支付单不一致。', 400);
  }

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) {
    return err('TIMESTAMP_EXPIRED', '回调时间戳超出允许窗口（±5 分钟）。', 400);
  }

  const expect = signOf(payment_id, out_trade_no, amount, status, timestamp);
  const given = String(sign);
  if (given.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expect))) {
    return err('INVALID_SIGN', '回调签名校验失败。', 400);
  }

  // 幂等：终态短路，重复回调不重复入账
  if (p.status === 'paid') return { ok: true, already: true, payment: p };
  if (p.status === 'failed') return { ok: true, already: true, payment: p };

  if (sweepOne(p)) return err('PAYMENT_EXPIRED', '支付单已超时关闭。', 409);
  if (p.status !== 'processing') {
    return err('INVALID_STATE', `支付单当前状态 ${p.status} 不接受回调。`, 409);
  }

  const f = ensureFlow(p);
  f.callback_received_at = Date.now();
  f.callback_raw = { status, amount: Number(amount), trade_no: trade_no || null };
  f.settled_at = Date.now();

  if (status === 'success') {
    p.status = 'paid';
    p.paid_at = Date.now();
    p.trade_no = trade_no || `AP${Date.now()}`;
    p.note = 'Agent Pay 回调确认成功（模拟通道）';
    setStage(p, STAGES.SUCCEEDED);
    pushStage(p, 'succeeded', '支付成功，Agent Pay 已完成');
    store.save();
    return { ok: true, payment: p, already: false };
  }

  p.status = 'failed';
  p.note = 'Agent Pay 回调确认失败（模拟通道）';
  setStage(p, STAGES.FAILED);
  pushStage(p, 'failed', '支付失败，可重试或返回采购页');
  store.save();
  return { ok: true, payment: p, already: false };
}

/**
 * 可控模拟：success / fail / timeout。
 * success / fail 由服务端自签合法回调走完整校验链路，不是绕过。
 */
function simulate(id, outcome, opts = {}) {
  const p = find(id);
  if (!p) return err('payment_not_found', '支付单不存在。', 404);
  if (p.mode === 'real' || p.is_real) return err('REAL_PAYMENT', '生产支付不能使用模拟通道', 403);
  if (!['success', 'fail', 'timeout'].includes(outcome)) {
    return err('INVALID_OUTCOME', 'outcome 只能是 success / fail / timeout。', 400);
  }
  if (p.status === 'paid' && outcome !== 'success') {
    return err('ALREADY_PAID', '支付单已成功，不能改为其他结果。', 409);
  }
  if (outcome === 'timeout') {
    if (p.status !== 'processing') return err('INVALID_STATE', '只有处理中的支付单可以模拟超时。', 409);
    ensureFlow(p).expires_at = Date.now() - 1;
    sweepOne(p);
    return { ok: true, payment: p, outcome: 'timeout' };
  }
  if (p.status !== 'processing') return err('INVALID_STATE', '请先发起支付再模拟回调。', 409);
  const timestamp = Date.now();
  const status = outcome === 'success' ? 'success' : 'fail';
  const sign = signOf(id, p.out_trade_no, p.amount, status, timestamp);
  return callback({
    payment_id: id,
    out_trade_no: p.out_trade_no,
    amount: p.amount,
    status,
    timestamp,
    sign,
    trade_no: opts.trade_no,
  });
}

/** 状态同步：读取支付单前先做一次 lazy 超时检查。 */
function statusOf(id) {
  const p = find(id);
  if (!p) return err('payment_not_found', '支付单不存在。', 404);
  if (p.mode === 'real' || p.is_real) return {ok:true,payment:p,stage:p.status,expires_at:null};
  sweepOne(p);
  const f = ensureFlow(p);
  return { ok: true, payment: p, stage: f.stage, expires_at: f.expires_at };
}

/** 扫描全部 processing 支付单，批量标记超时。 */
function sweepAll() {
  const db = store.get();
  let n = 0;
  for (const p of Object.values(db.payments || {})) {
    if (sweepOne(p)) n += 1;
  }
  if (n) console.log(`[agent-pay] 超时关闭 ${n} 笔支付单`);
  return n;
}

/** 启动定时扫单（unref，不阻塞进程退出）。 */
function startSweeper(intervalMs = 10_000) {
  const timer = setInterval(() => {
    try {
      sweepAll();
    } catch (e) {
      console.warn('[agent-pay] sweep 失败', e.message);
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = {
  STAGES,
  TTL_DEFAULT_MS,
  REPLAY_WINDOW_MS,
  MAX_ATTEMPTS,
  authorize,
  execute,
  callback,
  simulate,
  statusOf,
  sweepAll,
  sweepOne,
  startSweeper,
  signOf,
  ttlMs,
  ensureFlow,
  pushStage,
  setStage,
};
