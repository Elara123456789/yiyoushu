'use strict';
/**
 * 支付适配层
 *
 * 三个 provider：
 *   alipay（默认）  真实 RSA2 签名 + 异步通知验签。
 *                  密钥来自环境变量时打到官方网关（real），否则打到本地模拟网关（local）。
 *   mock            纯 UI 模拟，无签名，仅用于对比演示或兜底。
 *
 * 安全红线（不可绕过）：
 *  - 商户私钥只存在服务端，绝不下发前端
 *  - 金额、订单号、签名全部由服务端生成与校验，前端参数一律不采信
 *  - 支付结果以「异步通知 + 主动查询」为准，前端回调视为不可信
 *  - 同一笔交易只入账一次（幂等）
 *
 * 官方文档：https://opendocs.alipay.com/open/ （接口能力与准入条件以官方最新文档为准）
 */

const store = require('./store');
const keys = require('./alipay/keys');
const client = require('./alipay/client');
const env = require('./env');
const paymentMode = require('./payment-mode');
const agentPay = require('./agent-pay');

const PROVIDER = process.env.PAYMENT_PROVIDER || 'alipay';

/* ------------------------- 真实签名 Provider ------------------------- */

const alipay = {
  name: 'alipay',
  isSigned: true,

  get isReal() {
    return keys.load().mode === 'real';
  },
  get isSandbox() {
    return keys.load().mode === 'sandbox';
  },
  get label() {
    const m = keys.load().mode;
    if (m === 'real') {
      // 全站使用同一配置状态文案，不把本地开关解释为支付宝签约状态。
      return paymentMode.describe('real_page_pay').label;
    }
    if (m === 'sandbox') return '支付宝 · 沙箱（电脑网站支付）';
    return '支付宝 · 模拟网关（真实签名）';
  },

  create(order) {
    // 双保险：真实收款必须显式开闸，避免「只是填了密钥」就自动开始收真钱
    if (keys.load().mode === 'real' && !paymentMode.realAllowed()) {
      throw new Error('生产支付未启用：请在 .env 设置 ALIPAY_ALLOW_REAL=1（前提是已完成签约与真实商户资质）');
    }
    if (keys.load().mode === 'real' && !require('./report-service').canCharge(order)) {
      throw new Error('生产收银台仅接受当前已配置的单份自营比价报告，请重新核对服务和报价');
    }
    const db = store.get();
    const id = store.uid('pay');
    const item = order.items[0];
    const subject = `${item.name}${item.billable_qty ? ` ×${item.billable_qty}` : ''}`.slice(0, 120);

    // 商户订单号用本地订单号，保证与订单一一对应
    const r = client.buildPagePay({
      out_trade_no: order.no,
      total_amount: order.total,
      subject,
    });

    const payment = {
      id,
      order_id: order.id,
      out_trade_no: order.no,
      amount: order.total,
      provider: 'alipay',
      mode: keys.load().mode,
      status: 'pending',
      created_at: Date.now(),
      paid_at: null,
      trade_no: null,
      pay_url: r.payUrl,
      sign_type: 'RSA2',
      sign_fp: keys.fingerprint(r.params.sign),
      sign_preview: r.params.sign.slice(0, 44) + '…',
      notify_raw: null,
      note:
        keys.load().mode === 'real'
          ? '等待支付宝异步通知'
          : keys.load().mode === 'sandbox'
          ? '等待支付宝沙箱异步通知 / 同步回跳查询'
          : '等待模拟网关异步通知',
    };
    db.payments[id] = payment;
    store.save();
    return payment;
  },

  /** 手工 settle 仅在 mock 兜底时使用；真实链路以 notify 为准 */
  settle(paymentId, outcome) {
    const db = store.get();
    const p = db.payments[paymentId];
    if (!p) return { ok: false, error: 'payment_not_found' };
    if (p.status === 'paid') return { ok: true, already: true, payment: p };
    p.status = outcome === 'success' ? 'paid' : outcome === 'fail' ? 'failed' : 'unknown';
    if (p.status === 'paid') p.paid_at = Date.now();
    store.save();
    return { ok: true, payment: p };
  },

  query(paymentId) {
    return store.get().payments[paymentId] || null;
  },

  /** 关闭未支付的交易（取消订单时调用） */
  close(order) {
    const db = store.get();
    const p = order && order.payment_id ? db.payments[order.payment_id] : null;
    if (!p) return { ok: true, skipped: true };
    if (p.status === 'paid') return { ok: false, error: 'already_paid' };
    if (keys.load().mode === 'local') {
      try {
        require('./alipay/gateway').close(p.out_trade_no);
      } catch (e) {
        console.warn('[payment] 关闭本地交易失败', e.message);
      }
    } else if (client.closeTrade) {
      // real 模式：应调用 alipay.trade.close 并校验响应；失败也不阻塞本地取消
      try {
        const r = client.closeTrade(p.out_trade_no);
        if (r && r.catch) r.catch(() => {});
      } catch (e) {
        console.warn('[payment] 调用支付宝关单失败', e.message);
      }
    }
    p.status = 'closed';
    p.note = '订单已取消，交易已关闭';
    store.save();
    return { ok: true, payment: p };
  },

  /** 主动查询交易（用于支付结果未知时对账） */
  queryTrade(payment) {
    return client.queryTrade(payment.out_trade_no);
  },
};

/* ------------------------- Mock Provider（兜底） ------------------------- */

const mock = {
  name: 'mock',
  isReal: false,
  isSigned: false,
  label: '演示支付（未接入真实支付宝）',

  create(order) {
    const db = store.get();
    const id = store.uid('pay');
    const payment = {
      id,
      order_id: order.id,
      out_trade_no: order.no,
      amount: order.total,
      provider: 'mock',
      status: 'pending',
      created_at: Date.now(),
      paid_at: null,
      trade_no: null,
      sign_type: null,
      note: '演示通道：无签名，仅模拟状态流转',
    };
    db.payments[id] = payment;
    store.save();
    return payment;
  },

  settle(paymentId, outcome = 'success') {
    const db = store.get();
    const p = db.payments[paymentId];
    if (!p) return { ok: false, error: 'payment_not_found' };
    if (p.status === 'paid') return { ok: true, already: true, payment: p };
    if (outcome === 'success') {
      p.status = 'paid';
      p.paid_at = Date.now();
      p.trade_no = 'MOCK' + String(p.paid_at).slice(-12);
    } else if (outcome === 'fail') {
      p.status = 'failed';
    } else {
      p.status = 'unknown';
    }
    store.save();
    return { ok: true, already: false, payment: p };
  },

  query(paymentId) {
    return store.get().payments[paymentId] || null;
  },

  close(order) {
    const db = store.get();
    const p = order && order.payment_id ? db.payments[order.payment_id] : null;
    if (!p) return { ok: true, skipped: true };
    if (p.status === 'paid') return { ok: false, error: 'already_paid' };
    p.status = 'closed';
    p.note = '演示支付已关闭';
    store.save();
    return { ok: true, payment: p };
  },

  queryTrade() {
    return { ok: false, reason: 'mock_has_no_trade' };
  },
};

const providers = { alipay, mock };

/* ------------------------- Agent Pay 模拟通道（委托 server/agent-pay.js） -------------------------
 * 完整状态机（created→authorized→processing→succeeded/failed/expired）、参数校验、
 * TTL 超时、幂等键与回调验签都在 server/agent-pay.js；
 * payment 层只保留薄封装，保持既有导出与调用方兼容。
 */

/** 结算后补写 flow（成功/失败/关闭），供前端动态展示 */
function markFlowSettled(p, outcome) {
  if (!p || p.mode === 'real' || p.is_real) return;
  const flow = agentPay.ensureFlow(p);
  flow.settled_at = Date.now();
  if (outcome === 'paid') {
    agentPay.pushStage(p, 'succeeded', '支付成功，Agent Pay 已完成');
  } else if (outcome === 'failed') {
    agentPay.pushStage(p, 'failed', '支付失败，可重试或返回采购页');
  } else if (outcome === 'closed') {
    agentPay.pushStage(p, 'closed', '支付单已关闭');
  }
}


function current() {
  return providers[PROVIDER] || alipay;
}

/** 当前支付模式描述（架构 §3.4 统一取 describe()）。纯函数、不读密钥。 */
function currentMode() {
  return paymentMode.describe();
}

module.exports = {
  PROVIDER,
  providers,
  current,
  currentMode,
  keys,
  create(order) {
    if (order.report_brief && !current().isReal) throw new Error('自营报告仅接受生产支付，当前可查价、建草稿');
    const p = current().create(order);
    // v1.0 T05：支付记录统一带 payment_mode/is_real/is_simulated/label/merchant_id。
    // 只增不减，两个 provider 的原始字段全部保留。
    const info = paymentMode.describe();
    p.payment_mode = info.mode;
    p.is_real = info.is_real;
    p.is_simulated = info.is_simulated;
    p.is_signed = info.is_signed;
    p.label = info.label;
    p.agent_pay = info.agent_pay;
    p.merchant_id = order.merchant_id || env.defaultMerchantId();
    // v1.1：agent pay 模拟流程元数据 + 状态流转起点（与 p.agent_pay 模式描述分开存）
    if (!p.is_real) {
      agentPay.ensureFlow(p);
      agentPay.pushStage(p, 'created', '支付单已创建，等待 Agent 授权');
    }
    store.save();
    return p;
  },
  authorize(id) {
    return agentPay.authorize(id);
  },
  execute(id, opts) {
    return agentPay.execute(id, opts);
  },
  settle(id, outcome) {
    // 幂等复核：已入账的支付单直接返回 already，绝不二次入账。
    const existing = current().query(id);
    if (existing?.mode === 'real' || existing?.is_real) return {ok:false,error:'REAL_PAYMENT'};
    if (existing && existing.status === 'paid') {
      return { ok: true, already: true, payment: existing };
    }
    const r = current().settle(id, outcome);
    // 结算后补写 flow（成功/失败/关闭），供前端动态展示
    if (r && r.payment) markFlowSettled(r.payment, r.payment.status);
    store.save();
    return r;
  },
  query(id) {
    return current().query(id);
  },
  close(order) {
    return current().close ? current().close(order) : { ok: false, error: 'close_not_supported' };
  },
  markFlowSettled,
};
