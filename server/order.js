'use strict';
/**
 * 订单：草稿报价复核 → 独立审核（review）→ 确认（confirm）→ 创建支付 → 显式履约
 * 关键防护（对应 PRD 第 8 节异常处理 / 架构 §6.3）：
 *  - 提交前重新报价（价格可能变动，变动则要求再次确认）
 *  - 独立审核页：金额一律由服务端重算，client_total 只是篡改检测，绝不采信前端金额
 *  - review_token 绑定 total_hash（重算金额 + 逐项摘要）+ 有效期 + 商户分区
 *  - confirm 前置：无 token / 过期 / total_hash 不符 一律 409
 *  - 幂等：同一幂等键只创建一笔订单 / 一次支付；只有 payment.create 成功后才写 payment_id
 *  - 支付成功后订单只停在 paid；发货 / 收货由 T06 的显式接口驱动，绝不自动履约
 *
 * 【必修 B / v1.0】已移除 v0.6 的自动推进逻辑；get()/list() 不再推进状态。
 */
const crypto = require('crypto');
const store = require('./store');
const reportService = require('./report-service');
const catalog = require('./catalog');
const constraints = require('./constraints');
const payment = require('./payment');
const paymentMode = require('./payment-mode');
const env = require('./env');

/** 关键路径落盘：单测用内存 mock 时可能只有 save()，做兼容降级。 */
function persistNow() {
  if (typeof store.saveNow === 'function') store.saveNow();
  else store.save();
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function orderNo() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const db = store.get();
  db.counters['orderNo_' + ymd] = (db.counters['orderNo_' + ymd] || 0) + 1;
  return `CG${ymd}${String(db.counters['orderNo_' + ymd]).padStart(3, '0')}`;
}

function token() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function pushTimeline(order, status, text, who) {
  if (!Array.isArray(order.timeline)) order.timeline = [];
  order.timeline.push({ at: Date.now(), status, text, who: who || '系统' });
}

/** 报价摘要哈希：绑定订单金额与逐项单价/数量，供独立审核页签发 review_token。 */
function quoteHash(order) {
  const basis = {
    total: Number(order.total).toFixed(2),
    goods_amount: Number(order.goods_amount).toFixed(2),
    freight: Number(order.freight).toFixed(2),
    items: (order.items || []).map((it) => ({
      sku_id: it.sku_id,
      spec_text: it.spec_text,
      billable_qty: it.billable_qty,
      price_per_unit: it.price_per_unit,
      goods_amount: it.goods_amount,
      freight: it.freight,
      total: it.total,
    })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(basis)).digest('hex').slice(0, 32);
}

/** 由单 SKU 报价构造一个订单项（v0.6 原结构，字段不删）。 */
function buildItem(p, q, slots) {
  return {
    sku_id: p.id,
    name: p.name,
    spec_text: catalog.specText(p),
    supplier: catalog.getSupplier(p.supplier_id),
    billable_qty: q.billable_qty,
    base_unit: p.base_unit,
    qty_unit: slots.qty_unit || p.base_unit,
    want_qty_input: q.want_qty_input,
    unit_note: q.unit_note,
    packs_text: q.packs_text,
    price_per_unit: q.price_per_unit,
    goods_amount: q.goods_amount,
    freight: q.freight,
    total: q.total,
    source: p.source,
    lead_time_hours: p.lead_time_hours,
    eta_text: q.eta_text,
  };
}

/**
 * 由草稿 + SKU（或 items[] 多商品）创建待确认订单（服务端重新报价，前端金额一律不采信）。
 * 兼容：不传 items[] 时行为与 v0.6 完全一致。
 */
function createFromDraft({ session_id, sku_id, slots, source = 'chat', task_id = null,
  items = null, merchant_id = null, quote_valid_until = null, plan_source = null }) {
  const db = store.get();
  const now = Date.now();
  const {prefs:pref}=require('./shop-settings')({merchant_id});
  const ttl = env.quoteTtlMs();
  const requested = Array.isArray(items) && items.length ? items : [{sku_id}];
  const isReport = requested.some(i => i.sku_id === reportService.SKU);
  let reportFields = {};
  if (isReport) {
    if (!reportService.product()) return {ok:false, error:'SERVICE_UNAVAILABLE', message:'报告尚未配置价格和交付时限'};
    if (requested.length !== 1 || source !== 'agent_skill') return {ok:false,error:'REPORT_ORDER_ONLY',message:'请在采购 Skill 中为一份比价报告单独建单'};
    const brief = typeof slots?.report_brief === 'string' ? slots.report_brief.trim() : '';
    if (!brief || brief.length > 1000) return {ok:false,error:'REPORT_BRIEF_REQUIRED',message:'请提供采购规格、数量及目标地区（最多 1000 字）'};
    reportFields = { report_brief:brief, demo:false, simulated:false, data_origin:'merchant_service', source_ref:'merchant.report',
      address:null, contact:null, plan_source:{type:'service',source_ref:'merchant.report',data_origin:'merchant_service'} };
  }

  if (Array.isArray(items) && items.length) {
    const built = [];
    const warnings = [];
    const freightBySupplier = new Map();
    let goods = 0;
    for (const row of items) {
      const p = catalog.getProduct(row.sku_id);
      if (!p) return { ok: false, error: 'NO_PRODUCT', message: `商品不存在或已下架：${row.sku_id}` };
      const q = catalog.quote(p, row.qty, row.qty_unit);
      const checked = constraints.evaluate(p, q, { ...row, budget: null });
      if (!checked.eligible) return constraints.failure(checked);
      const it = buildItem(p, q, { qty_unit: row.qty_unit });
      built.push(it);
      goods = Math.round((goods + q.goods_amount) * 100) / 100;
      const sid = p.supplier_id;
      if (!freightBySupplier.has(sid) || freightBySupplier.get(sid) < q.freight) {
        freightBySupplier.set(sid, q.freight);
      }
      warnings.push(...q.warnings);
    }
    const freight = Math.round([...freightBySupplier.values()].reduce((a, b) => a + b, 0) * 100) / 100;
    const total = Math.round((goods + freight) * 100) / 100;

    const id = store.uid('ord');
    const order = {
      id, no: orderNo(), session_id, source, task_id,
      status: 'awaiting_confirm',
      items: built, goods_amount: goods, freight, total,
      budget: slots && slots.budget != null ? slots.budget : null,
      constraints: slots || {},
      constraint_check: { eligible: true, checks: [], failures: [] },
      over_budget: false,
      address: (slots && slots.address_text) || pref.address,
      contact: pref.contact,
      deadline: (slots && slots.deadline) || null,
      deadline_text: (slots && slots.deadline_text) || null,
      warnings,
      payment_id: null, confirm_token: token(), idempotency_key: null,
      created_at: now, confirmed_at: null, paid_at: null, delivered_at: null,
      payment_provider: payment.current().name,
      timeline: [{ at: now, status: 'created', text: '采购订单已生成，等待店主确认', who: 'Agent' }],
      demo_delivery: false,
      merchant_id: merchant_id || env.defaultMerchantId(),
      demo: (merchant_id || env.defaultMerchantId()) === 'm_demo',
      data_origin: (merchant_id || env.defaultMerchantId()) === 'm_demo' ? 'demo' : 'real',
      simulated: (merchant_id || env.defaultMerchantId()) === 'm_demo',
      source_ref: plan_source ? plan_source.source_ref || 'purchase_task' : 'catalog.quote',
      quote_valid_until: quote_valid_until || (now + ttl),
      plan_source: plan_source || { type: 'chat', source_ref: 'catalog.quote', generated_at: now, data_origin: 'demo' },
      review: null, fulfill_status: null, review_token_used: null,
    };
    Object.assign(order, reportFields);
    db.orders[id] = order;
    store.save();
    return { ok: true, order };
  }

  const p = catalog.getProduct(sku_id);
  if (!p) return { ok: false, error: '商品不存在' };

  const q = catalog.quote(p, slots.qty, slots.qty_unit);
  const checked = constraints.evaluate(p, q, slots);
  if (!checked.eligible) return constraints.failure(checked);

  const id = store.uid('ord');
  const order = {
    id,
    no: orderNo(),
    session_id,
    source,
    task_id,
    status: 'awaiting_confirm',
    items: [buildItem(p, q, slots)],
    goods_amount: q.goods_amount,
    freight: q.freight,
    total: q.total,
    budget: slots.budget ?? null,
    constraints: { category: slots.category || p.category, volume_ml: slots.volume_ml ?? p.spec.volume_ml ?? null, qty: slots.qty, qty_unit: slots.qty_unit || p.base_unit, budget: slots.budget ?? null, deadline: slots.deadline ?? null },
    constraint_check: checked,
    over_budget: false,
    address: slots.address_text || pref.address,
    contact: pref.contact,
    deadline: slots.deadline || null,
    deadline_text: slots.deadline_text || null,
    warnings: q.warnings.slice(),
    payment_id: null,
    confirm_token: token(),
    idempotency_key: null,
    created_at: now,
    confirmed_at: null,
    paid_at: null,
    delivered_at: null,
    payment_provider: payment.current().name,
    timeline: [{ at: now, status: 'created', text: '采购订单已生成，等待店主确认', who: 'Agent' }],
    demo_delivery: false,
    merchant_id: merchant_id || env.defaultMerchantId(),
    demo: (merchant_id || env.defaultMerchantId()) === 'm_demo',
    data_origin: (merchant_id || env.defaultMerchantId()) === 'm_demo' ? 'demo' : 'real',
    simulated: (merchant_id || env.defaultMerchantId()) === 'm_demo',
    source_ref: plan_source ? (plan_source.source_ref || 'purchase_task') : 'catalog.quote',
    quote_valid_until: quote_valid_until || (now + ttl),
    plan_source: plan_source || { type: 'chat', source_ref: 'catalog.quote', generated_at: now, data_origin: 'demo' },
    review: null, fulfill_status: null, review_token_used: null,
  };

  Object.assign(order, reportFields);
  db.orders[id] = order;
  store.save();
  return { ok: true, order };
}

/**
 * 服务端逐项重新报价（独立审核页 / confirm 二次重算共用）。
 * 与 createFromDraft 保持完全一致的算法：多商品运费按供应商去重取最大值。
 * 返回 { ok, goods_amount, freight, total, checked }；失败时返回 constraints.failure 结构。
 */
function recompute(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  if (!items.length) return { ok: false, error: 'NO_ITEMS', message: '订单没有可复核的商品。', order };
  const multi = items.length > 1;
  const freightBySupplier = new Map();
  const rows = [];
  let goods = 0;
  let lastChecked = null;
  for (const it of items) {
    const p = catalog.getProduct(it.sku_id);
    if (!p) return { ok: false, error: 'NO_PRODUCT', message: `商品不存在或已下架：${it.sku_id}`, order };
    if (p.service && it.lead_time_hours !== p.lead_time_hours)
      return {ok:false,error:'QUOTE_CHANGED',message:'交付时限已变化，请重新生成报告订单'};
    const want = it.want_qty_input != null ? it.want_qty_input : it.billable_qty;
    const unit = it.qty_unit || it.base_unit;
    const q = catalog.quote(p, want, unit);
    const c = order.constraints || {};
    const slots = {
      category: multi ? p.category : c.category || p.category,
      volume_ml: multi ? p.spec.volume_ml : c.volume_ml != null ? c.volume_ml : (p.spec && p.spec.volume_ml) ?? null,
      qty: want,
      qty_unit: unit,
      budget: multi ? null : (c.budget != null ? c.budget : order.budget),
      deadline: c.deadline != null ? c.deadline : order.deadline,
    };
    const checked = constraints.evaluate(p, q, slots);
    if (!checked.eligible) return { ...constraints.failure(checked), order };
    lastChecked = checked;
    goods = round2(goods + q.goods_amount);
    const sid = p.supplier_id;
    if (!freightBySupplier.has(sid) || freightBySupplier.get(sid) < q.freight) {
      freightBySupplier.set(sid, q.freight);
    }
    rows.push({
      sku_id: it.sku_id,
      spec_text: catalog.specText(p),
      billable_qty: q.billable_qty,
      price_per_unit: q.price_per_unit,
      goods_amount: q.goods_amount,
      freight: q.freight,
      total: q.total,
    });
  }
  const freight = round2([...freightBySupplier.values()].reduce((a, b) => a + b, 0));
  const total = round2(goods + freight);
  if (multi && order.budget != null && total > Number(order.budget)) {
    const over = {
      eligible: false,
      checks: [{ key: 'budget', ok: false, error: 'OVER_BUDGET', reason: `含运费总额 ¥${total.toFixed(2)} 超过预算上限 ¥${Number(order.budget).toFixed(2)}` }],
      failures: [{ key: 'budget', ok: false, error: 'OVER_BUDGET', reason: `含运费总额 ¥${total.toFixed(2)} 超过预算上限 ¥${Number(order.budget).toFixed(2)}` }],
    };
    return { ...constraints.failure(over), order };
  }
  return { ok: true, goods_amount: goods, freight, total, items: rows, checked: lastChecked };
}

/**
 * 独立订单审核：金额一律由服务端重算，忽略客户端金额。
 * @param {string} orderId 订单 id
 * @param {number|null} clientTotal 可选的页面金额校验读数，不用于计价
 * @param {Object} [ctx] 请求上下文（商户分区），可缺省（脚本/单测直接调用）
 * @returns {{ok:boolean, ...}} 成功含 review_token / quote / payment_mode；失败含 error
 */
function review(orderId, clientTotal, ctx) {
  const db = store.get();
  const order = db.orders[orderId];
  if (!order) return { ok: false, error: 'ORDER_NOT_FOUND', message: '订单不存在或已失效。' };
  if (order.status === 'cancelled') {
    return { ok: false, error: 'ORDER_CANCELLED', message: '订单已取消或已失效，请返回采购工作台重新生成订单。', order };
  }
  if (order.status !== 'awaiting_confirm' && order.status !== 'awaiting_payment') {
    return { ok: false, error: 'INVALID_ORDER_STATE', message: `订单当前状态 ${order.status} 不可审核。`, order };
  }

  // 步骤 3/4：逐项重新报价 + 五项硬约束
  const r = recompute(order);
  if (!r.ok) return r;

  // client_total 是审核页读数的校验值，不参与报价。
  if (clientTotal != null && (!Number.isFinite(Number(clientTotal)) || Number(clientTotal) !== r.total)) {
    return { ok: false, error: 'AMOUNT_TAMPERED', message: '页面金额与服务端报价不符，请重新审核。' };
  }

  // 步骤 6：与订单快照比较（建单后价格变动 → 要求返回清单重生成）
  const changed = round2(r.total) !== round2(order.total)
    || round2(r.goods_amount) !== round2(order.goods_amount)
    || round2(r.freight) !== round2(order.freight);
  if (changed) {
    return {
      ok: false,
      error: 'QUOTE_CHANGED',
      message: '报价或实购数量已变化，请返回采购清单重新生成订单并核对金额。',
      changed: true,
      requires_reconfirm: true,
      server_total: r.total,
      order,
    };
  }
  order.constraint_check = r.checked || order.constraint_check;

  // 步骤 7：签发 review_token（绑定 total_hash + 有效期 + 商户分区 + nonce）
  const now = Date.now();
  const ttl = env.quoteTtlMs();
  const validUntil = now + ttl;
  const totalHash = quoteHash(order);
  const reviewToken = crypto.randomBytes(24).toString('hex');
  const merchantId = (ctx && ctx.merchant_id) || order.merchant_id || env.defaultMerchantId();
  order.review = {
    token: reviewToken,
    at: now,
    total_hash: totalHash,
    quote_valid_until: validUntil,
    valid_until: validUntil,
    merchant_id: merchantId,
    server_total: r.total,
    nonce: crypto.randomBytes(6).toString('hex'),
  };
  order.quote_valid_until = validUntil;
  persistNow();

  // 步骤 8：返回服务端重算值与支付模式（前端只读展示）
  return {
    ok: true,
    order,
    quote: {
      goods_amount: r.goods_amount,
      freight: r.freight,
      total: r.total,
      quote_valid_until: validUntil,
      plan_source: order.plan_source || { source_ref: order.source_ref, generated_at: order.created_at, data_origin: order.data_origin },
      source_ref: order.source_ref,
      simulated: order.simulated !== false,
      data_origin: order.data_origin,
      computed_by: 'order.review/recompute',
    },
    payment_mode: paymentMode.describe(),
    reviewed_total: r.total,
    total_hash: totalHash,
    quote_valid_until: validUntil,
    review_token: reviewToken,
    changed: false,
    requires_reconfirm: false,
    data_origin: order.data_origin,
    source_ref: order.source_ref,
  };
}

/**
 * 确认下单 → 创建支付。前置必须带有效 review_token（架构 §6.3）。
 * @param {string} orderId 订单 id
 * @param {string} reviewToken 独立审核页签发的 token
 * @param {string} idempotencyKey 前端每次点击生成一次，重复提交返回同一结果
 * @param {Object} [ctx] 请求上下文（商户分区断言），可缺省
 */
function confirm(orderId, reviewToken, idempotencyKey, ctx) {
  const db = store.get();
  const order = db.orders[orderId];
  if (!order) return { ok: false, error: '订单不存在' };

  if (order.status === 'cancelled') {
    return { ok: false, error: 'ORDER_CANCELLED', message: '订单已取消或已失效，请返回采购工作台重新生成订单。', order };
  }

  // 幂等重放（保持 v0.6 行为）：已确认或不同幂等键重复提交都返回同一结果，绝不生成第二笔支付。
  if (order.idempotency_key && idempotencyKey && order.idempotency_key !== idempotencyKey) {
    return { ok: true, order, payment: order.payment_id ? db.payments[order.payment_id] : null, replayed: true };
  }
  if (order.status !== 'awaiting_confirm') {
    return { ok: true, order, payment: order.payment_id ? db.payments[order.payment_id] : null, replayed: true };
  }

  // 前置 1：无 review_token → REVIEW_REQUIRED
  if (!reviewToken) {
    return { ok: false, error: 'REVIEW_REQUIRED', message: '请先在独立审核页核对服务端重算金额后再确认下单。', order };
  }
  const rv = order.review;
  if (!rv || rv.token !== reviewToken) {
    return { ok: false, error: 'REVIEW_REQUIRED', message: '审核令牌无效或已重新审核，请返回审核页重新核对金额。', order };
  }
  // 商户分区断言：token 只能用于签发它的商户
  const merchantId = (ctx && ctx.merchant_id) || order.merchant_id || env.defaultMerchantId();
  if (String(rv.merchant_id || merchantId) !== String(merchantId)) {
    return { ok: false, error: 'FORBIDDEN', message: '审核令牌与当前商户不一致。', order };
  }
  // 前置 2：过期 → QUOTE_EXPIRED
  if (!rv.valid_until || Date.now() > rv.valid_until) {
    return { ok: false, error: 'QUOTE_EXPIRED', message: '报价已过期，请返回审核页重新核对金额。', requires_reconfirm: true, order };
  }
  // 前置 3：total_hash 不符（订单快照被改动）→ QUOTE_CHANGED
  if (quoteHash(order) !== rv.total_hash) {
    return { ok: false, error: 'QUOTE_CHANGED', message: '订单金额或商品清单已变化，请重新审核。', requires_reconfirm: true, order };
  }

  // 二次重算：价格可能变动（catalog 改动 / 规格 / 库存 / 预算 / 交期），失败即取消订单
  const recalculated = recompute(order);
  if (!recalculated.ok) return { ...recalculated, order };
  if (round2(recalculated.total) !== round2(order.total) ||
      round2(recalculated.goods_amount) !== round2(order.goods_amount) ||
      round2(recalculated.freight) !== round2(order.freight) ||
      recalculated.items.some((item, i) => item.billable_qty !== order.items[i].billable_qty || item.price_per_unit !== order.items[i].price_per_unit || item.spec_text !== order.items[i].spec_text)) {
    return { ok: false, error: 'QUOTE_CHANGED', message: '报价已变化，请重新审核。', order };
  }

  // 只有 payment.create() 成功后才写 payment_id，避免出现「待支付但没有 payment_id」的死单
  let pay;
  try {
    pay = payment.create(order);
  } catch (e) {
    return { ok: false, error: 'PAYMENT_CREATE_FAILED', message: e.message || '支付参数创建失败', order };
  }

  order.idempotency_key = idempotencyKey || token();
  order.status = 'awaiting_payment';
  order.confirmed_at = Date.now();
  pushTimeline(order, 'awaiting_payment', '店主已在独立审核页确认订单，等待支付', '店主');
  order.payment_id = pay.id;
  order.payment_provider = pay.provider;
  order.review_token_used = reviewToken;
  store.save();

  return { ok: true, order, payment: pay };
}

/** 支付成功后的状态同步（幂等）。只把状态置为 paid，绝不自动进入履约。 */
function markPaid(orderId) {
  const db = store.get();
  const order = db.orders[orderId];
  if (!order) return null;
  if (order.status === 'cancelled') return order;
  if (order.paid_at) return order;
  order.paid_at = Date.now();
  order.status = 'paid';
  pushTimeline(order, 'paid', `支付成功，交易号 ${db.payments[order.payment_id] ? db.payments[order.payment_id].trade_no : '-'}`, '支付宝');
  pushTimeline(order, 'paid', '等待商家确认发货', '系统');
  store.save();
  return order;
}

function markPaymentUnknown(orderId) {
  const db = store.get();
  const order = db.orders[orderId];
  if (!order) return null;
  order.status = 'payment_unknown';
  pushTimeline(order, 'payment_unknown', '支付结果未确认，正在向支付宝查询，请勿重复支付', '系统');
  store.save();
  return order;
}

function cancel(orderId, reason) {
  const db = store.get();
  const order = db.orders[orderId];
  if (!order) return { ok: false, error: '订单不存在' };
  if (order.paid_at) return { ok: false, error: '订单已支付，不能取消，请联系供应商' };
  if (order.status === 'cancelled') return { ok: true, order, already: true };
  try {
    payment.close(order);
  } catch (e) {
    console.warn('[order] 关闭支付失败', order.no, e.message);
  }
  order.status = 'cancelled';
  pushTimeline(order, 'cancelled', reason || '店主取消订单', '店主');
  store.save();
  return { ok: true, order };
}

function get(orderId) {
  const db = store.get();
  return db.orders[orderId] || null;
}

/** 按商户订单号查（异步通知里只有 out_trade_no）。 */
function findByNo(no) {
  if (!no) return null;
  const db = store.get();
  return Object.values(db.orders).find((o) => o.no === String(no)) || null;
}

function list(filter = {}) {
  const db = store.get();
  let arr = Object.values(db.orders);
  if (filter.session_id) arr = arr.filter((o) => o.session_id === filter.session_id);
  if (filter.status) arr = arr.filter((o) => o.status === filter.status);
  if (filter.merchant_id) arr = arr.filter((o) => (o.merchant_id || 'm_demo') === filter.merchant_id);
  arr.sort((a, b) => b.created_at - a.created_at);
  return arr;
}

module.exports = {
  createFromDraft,
  recompute,
  review,
  confirm,
  markPaid,
  markPaymentUnknown,
  cancel,
  get,
  findByNo,
  list,
  quoteHash,
};
