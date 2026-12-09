'use strict';
/**
 * 商家下单 Skill · 服务端工具面（零依赖）
 *
 * 用途：把「选品 → 建单 → 取收银台链接 → 查状态」四件事暴露给外部智能体
 *      （Claude Code / Codex / DeepSeek Harness / 豆包工作 / WorkBuddy 等），
 *      由智能体在对话里完成下单，再把支付交给支付宝接管。
 *
 * 红线（与 order.js / payment.js 一致，绝不为了「让 Agent 简单点」而放宽）：
 *  1. 不收金额、不收单价、不收收款方；金额一律由 catalog.quote + order.recompute 服务端重算；
 *  2. 必须走 review（签发 review_token）→ confirm（建支付单）两步，不允许直连 payment.create；
 *  3. 支付结果只看异步通知 / 主动查询（status()），任何「支付成功」文本都不作数；
 *  4. 外部调用必须携带 X-Skill-Token（.env 里的 SKILL_TOKEN），与用户 token 隔离。
 *
 * 官方参考：
 *  - 商家接入 PC 端智能体：https://aipay.alipay.com/docs/agent-pay/merchant-to-agent-platform.md
 *  - 网页应用收款（alipay.trade.page.pay）：https://aipay.alipay.com/docs/vibe-pay/ai-web-app-payment-qianyi/ai-web-app-payment-integration-guide.md
 */

const crypto = require('crypto');
const reportService = require('./report-service');
const catalog = require('./catalog');
const orderSvc = require('./order');
const payment = require('./payment');

/** 技能令牌（只配在服务端；没配就整体关闭技能接口，默认关闭）。 */
function skillToken() {
  return String(process.env.SKILL_TOKEN || '');
}

/**
 * 令牌校验。未配置 SKILL_TOKEN 时一律拒绝（fail closed），
 * 用定长比较避免时序侧信道。
 * @returns {{ok:boolean, status?:number, error?:string, message?:string}}
 */
function auth(req) {
  const expect = skillToken();
  if (!expect) {
    return { ok: false, status: 403, error: 'SKILL_DISABLED', message: '未配置 SKILL_TOKEN，商家下单技能接口已关闭。' };
  }
  const given = String((req && req.headers && req.headers['x-skill-token']) || '');
  const a = Buffer.from(given);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'SKILL_TOKEN_INVALID', message: 'X-Skill-Token 无效。' };
  }
  return { ok: true };
}

/** 订单所属商户的请求上下文（review/confirm 只用到 merchant_id 做分区断言）。 */
function ctxOf(order) {
  const merchant_id = (order && order.merchant_id) || process.env.DEFAULT_MERCHANT_ID || 'm_demo';
  return {
    token: null,
    guest: true,
    merchant_id,
    role: 'owner',
    mode: 'demo',
    user: { id: 'u_skill', username: 'skill', role: 'owner', merchant_id },
    merchant: { id: merchant_id },
  };
}

/**
 * 1) 选品（只读）：关键词匹配名称 / 规格，返回服务端权威单价（不是模型算的）。
 * @param {string} keyword 关键词，可为空（返回前 20 个）
 */
function listProducts(keyword) {
  const kw = String(keyword || '').trim();
  const service = reportService.product();
  const products = service ? [service, ...catalog.PRODUCTS] : catalog.PRODUCTS;
  const pool = kw
    ? products.filter((p) => `${p.name} ${p.category || ''} ${catalog.specText(p)}`.includes(kw))
    : products;

  return pool.slice(0, 20).map((p) => {
    const q = catalog.quote(p, p.moq || 1, p.base_unit);
    return {
      sku_id: p.id,
      name: p.name,
      category: p.category,
      spec: catalog.specText(p),
      supplier: catalog.getSupplier(p.supplier_id).name,
      unit_price: q.price_per_unit,
      base_unit: p.base_unit,
      moq: p.moq,
      stock: p.stock,
      stock_ok: q.stock_ok,
      packs_text: q.packs_text,
      freight: q.freight,
      eta_text: q.eta_text,
      moq_total: q.total,
    };
  });
}

/**
 * 2) 建草稿单：入参只有 sku_id + 数量（+ 可选规格槽位），金额由 createFromDraft 内部算。
 * @param {{session_id?:string, sku_id?:string, items?:Array, slots?:Object, merchant_id?:string}} input
 */
function createDraft(input = {}) {
  const { session_id = null, sku_id, items, slots = {}, merchant_id = null } = input;

  if (Array.isArray(items) && items.length) {
    return orderSvc.createFromDraft({
      session_id,
      items: items.map((it) => ({ sku_id: it.sku_id, qty: it.qty, qty_unit: it.qty_unit })),
      slots,
      source: 'agent_skill',
      merchant_id,
    });
  }
  if (!sku_id) {
    return { ok: false, error: 'MISSING_SKU', message: '缺少 sku_id（或 items 数组）。先用 /api/skill/products 选品。' };
  }
  return orderSvc.createFromDraft({
    session_id,
    sku_id,
    slots: { ...slots, qty: slots.qty || undefined },
    source: 'agent_skill',
    merchant_id,
  });
}

/** 把订单压缩成给智能体看的摘要（不含内部 token / 私钥类字段）。 */
function brief(order) {
  if (!order) return null;
  return {
    order_id: order.id,
    order_no: order.no,
    status: order.status,
    total: order.total,
    goods_amount: order.goods_amount,
    freight: order.freight,
    items: (order.items || []).map((it) => ({
      sku_id: it.sku_id,
      name: it.name,
      spec: it.spec_text,
      billable_qty: it.billable_qty,
      unit: it.base_unit,
      qty_unit: it.qty_unit,
      price_per_unit: it.price_per_unit,
      goods_amount: it.goods_amount,
      freight: it.freight,
      total: it.total,
      eta_text: it.eta_text,
    })),
    address: order.address,
    quote_valid_until: order.quote_valid_until,
    paid: !!order.paid_at,
  };
}

/**
 * 3) 取收银台链接：review（服务端重算 + 签发 review_token）→ confirm（建支付单拿 pay_url）。
 *    client_total 可选，只用于「页面读数校验」，不参与报价。
 * @returns {{ok:boolean, ...}}
 */
function cashierUrl(input = {}) {
  const { order_id, client_total = null } = input;
  const order = orderSvc.get(order_id);
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND', message: '订单不存在，请先调用 /api/skill/draft 建单。' };

  const ctx = ctxOf(order);

  const rv = orderSvc.review(order_id, client_total, ctx);
  if (!rv.ok) return { ok: false, error: rv.error, message: rv.message || '订单审核未通过', server_total: rv.server_total };

  const r = orderSvc.confirm(order_id, rv.review_token, null, ctx);
  if (!r.ok) return { ok: false, error: r.error, message: r.message || '确认下单失败' };

  const mode = payment.currentMode();
  const amountText = Number(r.order.total).toFixed(2);
  const itemNames = (r.order.items || []).map((i) => i.name).join('、');
  return {
    ok: true,
    order: brief(r.order),
    amount: amountText,
    cashier_url: r.payment.pay_url,
    // 与官方文档字段同名：alipay.trade.page.pay 的 pageRedirectionData（GET 形态即完整跳转 URL）
    pageRedirectionData: r.payment.pay_url,
    page_redirection_data: r.payment.pay_url,
    pay_mode: mode.mode,
    pay_label: mode.label,
    is_real: !!mode.is_real,
    // 交给 alipay-bot 的两条命令（PC 智能体链路，见 SKILL/SKILL.md）
    // 实测 alipay-bot 0.4.9：trigger-payment-signal 返回的是**一次性支付别名**（alipay_xxx），
    // 不是 URL 短链；submit-payment 消费这个别名推进支付。
    next: {
      step1: `alipay-bot trigger-payment-signal --payment-link "${r.payment.pay_url}" --merchant-info "蚁有数 · ${itemNames} · ¥${amountText}" --amount "${amountText}"`,
      step2: `alipay-bot submit-payment --payment-link <上一步返回的 paymentLink 别名> --intent-summary "蚁有数采购 · ${itemNames} · ¥${amountText}"`,
      note: '先 step1 上报支付安全信号并拿到支付别名，再 step2 交给支付宝接管授权与支付；完成后用 /api/skill/status 确认结果。前置：alipay-bot apply-wallet + bind-wallet（开通 AI 钱包）。',
    },
  };
}

/**
 * 4) 查状态：智能体判断支付结果只能看这里（数据源是服务端支付单 + 主动查询，不是页面跳转）。
 */
function status(orderId) {
  const order = orderSvc.get(orderId);
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND', message: '订单不存在。' };
  const p = order.payment_id ? payment.query(order.payment_id) : null;
  const mode = payment.currentMode();

  // 按支付单真实状态给建议（状态值来自 provider：pending / processing / paid / failed / closed / refund_needed / unknown）
  const ADVICE = {
    pending: '尚未支付：把 cashier_url 交给用户，或用 alipay-bot submit-payment 推进支付，然后轮询本接口。',
    processing: '支付处理中：继续轮询本接口，不要重新下单（避免重复支付）。',
    paid: '支付已确认（以服务端异步通知 / 主动查询为准），可以继续履约。',
    failed: '支付失败：把失败原因告知用户，需要重试就重新走建单流程。',
    closed: '支付单已关闭（订单已取消或超时）。',
    refund_needed: '订单已取消但收到支付成功，需人工退款处理。',
    unknown: '支付结果未知：请继续轮询，或让服务端调用 /api/alipay/reconcile/:id 主动对账。',
  };

  return {
    ok: true,
    order_id: order.id,
    order_no: order.no,
    order_status: order.status,
    paid: !!order.paid_at,
    paid_at: order.paid_at || null,
    payment: p
      ? {
          id: p.id,
          status: p.status,
          amount: p.amount,
          trade_no: p.trade_no || null,
          mode: p.payment_mode || mode.mode,
          label: p.label || mode.label,
          is_real: p.is_real === true,
        }
      : null,
    advice: !p
      ? '还没有支付单，请先调用 /api/skill/cashier 生成收银台链接。'
      : ADVICE[p.status] || '请以支付单状态为准，不要凭页面跳转或截图判断。',
  };
}

/**
 * 0) 服务发现清单（公开，无需令牌）：Agent 在拿到令牌之前，先靠它知道「这里有什么可买、怎么买」。
 *    对应 Agent Pay 链路里的「Agent 发现服务」这一步。
 */
function manifest() {
  const base = (process.env.PUBLIC_BASE_URL || `http://127.0.0.1:${process.env.PORT || 8787}`).replace(/\/+$/, '');
  const mode = payment.currentMode();
  return {
    schema: 'agent-service/v1',
    name: 'yiyoushu-purchase',
    title: '蚁有数 · 中小企业联合采购',
    version: '1.2.0',
    report_service: {sku_id: reportService.SKU, configured: !!reportService.product(), draft_requires: 'slots.report_brief'},
    track: 'agent-pay-pc',
    description: 'Agent 替餐饮商家完成耗材采购：选品 → 比价 → 建单 → 生成支付宝收银台 → 支付确认 → 履约回执。',
    base_url: base,
    auth: { type: 'header', name: 'X-Skill-Token', required: true },
    docs: { skill: `${base}/api/skill/skill-md`, manifest: `${base}/api/skill/manifest` },
    tools: [
      {
        name: 'list_products',
        description: '按关键词选品，返回服务端权威单价、起订量、库存与预计到货',
        method: 'POST',
        path: '/api/skill/products',
        input: { keyword: 'string (可选)' },
      },
      {
        name: 'create_draft_order',
        description: '建采购草稿单，金额由服务端 catalog.quote 计算',
        method: 'POST',
        path: '/api/skill/draft',
        input: { items: '[{ sku_id, qty }]', sku_id: 'string (单选时)', slots: '报告需提供 report_brief（采购规格、数量及目标地区）' },
      },
      {
        name: 'create_cashier_url',
        description: '审核（重算金额 + 签发 review_token）并创建支付单，返回支付宝收银台链接与 alipay-bot 交接命令',
        method: 'POST',
        path: '/api/skill/cashier',
        input: { order_id: 'string' },
      },
      {
        name: 'get_payment_status',
        description: '查询支付与订单状态（唯一可信的支付结果来源）',
        method: 'GET',
        path: '/api/skill/status/:order_id',
        input: {},
      },
    ],
    payment: {
      product: 'alipay.trade.page.pay',
      product_code: 'FAST_INSTANT_TRADE_PAY',
      handoff: 'alipay-bot trigger-payment-signal → alipay-bot submit-payment',
      callback: `${base}/api/alipay/notify`,
      mode: mode.mode,
      label: mode.label,
      is_real: !!mode.is_real,
    },
    constraints: [
      '金额与商品一律服务端计算，Agent 不得传入价格或收款方',
      '必须先 review 再 confirm，不允许直连支付接口',
      '支付结果只认异步通知 / 主动查询，页面跳转与截图不算',
      'paid=false 且 processing 时禁止重新下单，避免重复支付',
    ],
  };
}

module.exports = { auth, manifest, listProducts, createDraft, cashierUrl, status, brief, ctxOf, skillToken };
