'use strict';
const env = require('./env');
/**
 * 蚁有数 · 商家采购 Agent · 服务端
 * 零依赖 Node HTTP 服务，启动：node server/index.js
 *
 * v1.0 变更（T01 + T02）：
 *  - 横幅版本 v1.0.0；MIME 支持 .webp；bootstrap 增加 mode / schema_version（原字段一个不删）。
 *  - 请求分发前统一 req.ctx = context.resolve(req)，全局捕获 401/403（HttpError → {error,message}）。
 *  - 注册 /api/auth/login|logout|me、/api/operation-logs、/api/mode。
 *  - orders / tasks / memory / confirm / cancel 全部经 scope 分区读写，响应结构保持 v0.6 裸对象。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const store = require('./store');
const catalog = require('./catalog');
const constraints = require('./constraints');
const agent = require('./agent');
const orderSvc = require('./order');
const payment = require('./payment');
const agentPay = require('./agent-pay');
const paymentMode = require('./payment-mode');
const tasks = require('./tasks');
const memory = require('./memory');
const supplyChain = require('./supply-chain');
const market = require('./market');
const compare = require('./compare');
const productsSvc = require('./products');
const inquiries = require('./inquiries');
const alipayGateway = require('./alipay/gateway');
const alipayClient = require('./alipay/client');
const alipayKeys = require('./alipay/keys');
const context = require('./context');
const scope = require('./scope');
const auth = require('./auth');
const operationLog = require('./operation-log');
// T03 经营域 / T04 卡片与状态机
const demoData = require('./demo-data');
const catalogData = require('./catalog-data');
const inventorySvc = require('./inventory');
const replenishSvc = require('./replenish');
const suppliersSvc = require('./suppliers');
const quotesSvc = require('./quotes');
const alertsSvc = require('./alerts');
const purchaseTaskSvc = require('./purchase-task');
const cardsSvc = require('./cards');
const agentStateSvc = require('./agent-state');
const skill = require('./skill');

const PORT = process.env.PORT || 8787;
// 云平台（Render/Railway/Fly 等）必须绑 0.0.0.0，否则平台路由打不进来 → 请求超时
// 本地默认仍只监听 127.0.0.1，保持安全；需要局域网访问时显式设 HOST=0.0.0.0
const ON_CLOUD = !!(process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME);
const HOST = process.env.HOST || (ON_CLOUD ? '0.0.0.0' : '127.0.0.1');
const WEB_DIR = path.join(__dirname, '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

const CORS_HEADERS = 'Content-Type, Authorization, X-Session-Token, Idempotency-Key, X-Skill-Token';

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': CORS_HEADERS,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c) => {
      if (tooLarge) return;
      size += c.length;
      if (size > 2e6) {
        tooLarge = true;
        req.destroy();
        return resolve({});
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const data = Buffer.concat(chunks).toString('utf8');
      if (!data) return resolve({});
      const ct = String(req.headers['content-type'] || '');
      if (ct.includes('application/x-www-form-urlencoded')) {
        return resolve(Object.fromEntries(new URLSearchParams(data)));
      }
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function text(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function html(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

/** 把 context/scope 抛出的 HttpError 统一转成 {error,message}+非 2xx，绝不包装成 {code,data,message}。 */
function sendHttpError(res, err, pathname) {
  if (err && err.name === 'HttpError') {
    return json(res, err.status || 403, { error: err.code || 'FORBIDDEN', message: err.message });
  }
  console.error('[api]', pathname || '', err);
  return json(res, 500, { error: 'internal_error', message: (err && err.message) || String(err) });
}

/** 给新建的周期任务强制打上商户分区字段（写入经 scope 唯一入口）。 */
function stampTask(task, ctx) {
  if (!task || !task.id) return task;
  const db = store.get();
  if (db.tasks[task.id]) scope.stamp(db.tasks[task.id], ctx, { source_ref: 'tasks:user_input' });
  return task;
}

/**
 * 处理支付宝异步通知
 * 顺序很重要：先验签，再校验订单与金额，最后才做幂等判断。
 */
function settleNotify(params) {
  const v = alipayClient.verifyNotify(params);
  if (!v.ok) return { ok: false, reason: v.reason };

  const order = orderSvc.findByNo(params.out_trade_no);
  if (!order) return { ok: false, reason: 'order_not_found' };

  const db = store.get();
  const p = order.payment_id ? db.payments[order.payment_id] : null;
  if (!p) return { ok: false, reason: 'payment_not_found' };

  // 金额必须与本地订单完全一致，防篡改
  if (Number(params.total_amount).toFixed(2) !== Number(order.total).toFixed(2)) {
    console.warn('[notify] 金额不一致', params.out_trade_no, params.total_amount, order.total);
    return { ok: false, reason: 'amount_mismatch' };
  }

  // 订单在支付前被取消：支付通知到来说明用户已在旧收银台付款，不能把订单复活成 paid
  if (order.status === 'cancelled' || p.status === 'closed') {
    p.status = 'refund_needed';
    p.note = '订单已取消后收到支付通知，需退款处理';
    p.notify_raw = params;
    store.saveNow();
    console.warn('[notify] 已取消订单收到支付通知，标记为待退款', order.no);
    return { ok: true, cancelled: true, order };
  }

  // 幂等：重复通知只入账一次
  if (p.status === 'paid') return { ok: true, already: true, order };

  p.status = 'paid';
  p.paid_at = Date.now();
  p.trade_no = params.trade_no;
  p.notify_raw = params;
  p.note = '已由异步通知确认';
  payment.markFlowSettled(p, 'paid');
  store.save();

  orderSvc.markPaid(order.id);
  agentStateSvc.emit(db.sessions[order.session_id], 'payment_confirmed_server', { event_id: 'payment:' + p.id });
  store.saveNow(); // 先持久化再向支付宝应答 success，避免崩溃丢单
  return { ok: true, order };
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(WEB_DIR, safeRel);
  const relCheck = path.relative(WEB_DIR, filePath);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) return json(res, 403, { error: 'forbidden' });
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      // SPA 兜底
      return fs.readFile(path.join(WEB_DIR, 'index.html'), (e2, b2) => {
        if (e2) {
          res.writeHead(404);
          return res.end('Not found');
        }
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(b2);
      });
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}

/* ----------------------------- 路由 ----------------------------- */

const routes = [];
function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

// 基础
route('GET', /^\/api\/health$/, async () => ({ ok: true, ts: Date.now(), provider: payment.current().label }));

route('GET', /^\/api\/bootstrap$/, async (m,body,req) => {
  const db = store.get();
  const understanding = require('./understanding');
  return {
    provider: {
      payment_mode: paymentMode.describe(),
      agent_pay: paymentMode.agentPay().state,
      agent_pay_label: paymentMode.agentPay().label,
      ai_mode_label: understanding.status().configured && understanding.status().mode === 'model' ? '大模型模式' : '规则演示模式（未接入大模型）',
      name: payment.current().name,
      label: payment.current().label,
      is_real: !!payment.current().isReal,
      is_sandbox: !!payment.current().isSandbox,
      is_signed: !!payment.current().isSigned,
      mode: alipayKeys.info().mode,
      env: alipayKeys.info().env,
      app_id: alipayKeys.info().app_id,
      app_key_fp: alipayKeys.info().app_key_fp,
    },
    payment_mode:paymentMode.describe(),
    auth_mode:env.authMode(),
    ai_mode_label:understanding.status().configured && understanding.status().mode==='model'?'大模型模式':'规则演示模式（未接入大模型）',
    understanding: understanding.status(),
    agent_pay: paymentMode.agentPay().state,
    agent_pay_label: paymentMode.agentPay().label,
    prefs:req.ctx.unauthenticated?{}:require('./shop-settings')(req.ctx).prefs,
    suppliers: catalog.SUPPLIERS,
    catalog: catalog.PRODUCTS.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      spec_text: catalog.specText(p),
      supplier: catalog.getSupplier(p.supplier_id).name,
      base_unit: p.base_unit,
      price: p.price_per_unit,
      moq: p.moq,
      stock: p.stock,
      lead_time_hours: p.lead_time_hours,
    })),
    stats: {
      orders: scope.all(db,'orders',req.ctx).length,
      tasks: scope.all(db,'tasks',req.ctx).length,
    },
    // v1.0 新增（只增不减）
    mode: {
      auth: env.authMode(),
      ai: understanding.status().mode,
      ai_configured: !!understanding.status().configured,
      ai_mode_label: understanding.status().configured && understanding.status().mode === 'model'
        ? '大模型模式' : '规则演示模式（未接入大模型）',
      payment: payment.current().name,
      default_merchant_id: env.defaultMerchantId(),
      demo: true,
    },
    schema_version: (db.meta && db.meta.schema_version) || 2,
  };
});

/** 运行模式总览（strict 下也公开，便于前端常驻展示「规则演示模式」标识）。 */
route('POST', /^\/api\/demo\/reset$/, async (m,body,req)=>require('./demo').reset(req.ctx));
route('GET', /^\/api\/reports\/weekly$/, async (m,body,req)=>require('./reports').weekly(req.ctx));
route('GET', /^\/api\/mode$/, async (m,body,req) => {
  const db = store.get();
  const ai = require('./understanding').status();
  return {
    auth_mode: env.authMode(),
    schema_version: (db.meta && db.meta.schema_version) || 2,
    ai_mode: ai.mode,
    ai_configured: !!ai.configured,
    ai_mode_label: ai.configured && ai.mode === 'model' ? '大模型模式' : '规则演示模式（未接入大模型）',
    payment_mode: paymentMode.describe().mode,
    mode:req.ctx.mode || 'demo',
    merchant_type:req.ctx.merchant?.type || 'demo',
    agent_pay: paymentMode.agentPay().state,
    agent_pay_label: paymentMode.agentPay().label,
    ai:{mode:ai.mode,configured:!!ai.configured,label:ai.configured && ai.mode==='model'?'大模型模式':'规则演示模式（未接入大模型）'},
    payment_label: payment.current().label,
    default_merchant_id: env.defaultMerchantId(),
  };
});

// 登录与身份（T02）
route('POST', /^\/api\/auth\/login$/, async (m, body) => auth.login(body.username, body.password));

route('POST', /^\/api\/auth\/logout$/, async (m, body, req) => auth.logout(req.ctx));

route('GET', /^\/api\/auth\/me$/, async (m, body, req) => {
  if (req.ctx.unauthenticated) return [401, { error: 'UNAUTHORIZED', message: '请先登录后再查看身份信息。' }];
  return auth.me(req.ctx);
});

/** 敏感操作审计日志（按商户分区，可按 ?action= 过滤）。 */
route('GET', /^\/api\/operation-logs$/, async (m, body, req) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  return { logs: operationLog.list(req.ctx, { action: q.get('action') || undefined }) };
});

// 品类—品相图谱：只读供给侧资料，不参与报价与下单
route('GET', /^\/api\/supply-chain$/, async () => supplyChain.build());

// 商家与供应链节点：列表 + 详情（只读），询价单独落盘
route('GET', /^\/api\/market$/, async () => market.list());
route('GET', /^\/api\/market\/([\w-]+)$/, async (m) => market.detail(m[1]) || [404, { error: 'MERCHANT_NOT_FOUND', message: '这个节点不存在。' }]);

/**
 * 智能比价（v1.3）：同款 / 同类，按统一采购量折算含运费单价后综合评分。
 * GET /api/compare/:sku_id?qty=500&strict=1
 * GET /api/compare?q=关键词&qty=500  |  ?category=原料&qty=500
 */
route('GET', /^\/api\/compare\/([\w-]+)$/, async (m, body, req) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  const r = compare.compareSku(m[1], { qty: q.get('qty'), strict: q.get('strict') === '1' });
  if (!r) return [404, { error: 'SKU_NOT_FOUND', message: '商品不存在。' }];
  return r;
});

route('GET', /^\/api\/compare$/, async (m, body, req) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  const kw = q.get('q');
  const cat = q.get('category');
  const qty = q.get('qty');
  const r = kw ? compare.compareQuery(kw, { qty }) : cat ? compare.compareCategory(cat, { qty }) : null;
  if (!r) return [404, { error: 'NOT_FOUND', message: '没有可比较的商品，请提供 q 或 category。' }];
  return r;
});

/**
 * 商品目录（v1.3 淘宝式浏览）
 * GET /api/products?q=&category=&region=&min_price=&max_price=&max_moq=&min_rating=&sort=&limit=
 * GET /api/products/:id   商品详情（含阶梯价、供应商档案、同款比价）
 * GET /api/stores/:id     店铺页（供应商档案 + 全部商品）
 */
route('GET', /^\/api\/products$/, async (m, body, req) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  return productsSvc.list({
    q: q.get('q'), category: q.get('category'), region: q.get('region'),
    min_price: q.get('min_price'), max_price: q.get('max_price'),
    max_moq: q.get('max_moq'), min_rating: q.get('min_rating'),
    sort: q.get('sort'), limit: q.get('limit'),
  });
});

route('GET', /^\/api\/products\/([\w-]+)$/, async (m) => {
  const r = productsSvc.detail(m[1]);
  return r || [404, { error: 'PRODUCT_NOT_FOUND', message: '这个商品不存在。' }];
});

route('GET', /^\/api\/stores\/([\w-]+)$/, async (m) => {
  const r = productsSvc.store(m[1]);
  return r || [404, { error: 'STORE_NOT_FOUND', message: '这家供应商不存在。' }];
});

route('GET', /^\/api\/inquiries$/, async (m, body, req) => {
  const merchantId = new URL(req.url, 'http://localhost').searchParams.get('merchant_id');
  return { inquiries: inquiries.allFor(merchantId || null) };
});
route('POST', /^\/api\/inquiries$/, async (m, body) => inquiries.create(body));

route('POST', /^\/api\/session$/, async (m,body,req) => {
  const db = store.get();
  const id = store.uid('ses');
  db.sessions[id] = scope.stamp({ id, draft:null, task_draft:null, messages:[] }, req.ctx);
  store.save();
  const s = db.sessions[id];
  agent.say(
    s,
    'agent',
    '我是阿数，帮你采购店面耗材。\n直接跟我要东西就行，比如：\n「帮我买五百个一千毫升的打包盒，含运费不超过二百元，下周一上午九点前到，优先上次那家。」'
  );
  return { session_id: id, messages: s.messages };
});

route('GET', /^\/api\/session\/([\w-]+)$/, async (m) => {
  const db = store.get();
  const s = db.sessions[m[1]];
  if (!s) return [404, { error: 'session_not_found' }];
  if (s.draft?.ready && !s.draft.understanding_blocked && !agent.isChatPending(s.id)) {
    agent.searchCandidates(s.draft);
    if (s.task_draft && !s.draft.candidates.available.some(c=>c.sku_id===s.task_draft.sku_id)) s.task_draft=null;
    store.save();
  }
  // v1.0 T04 追加字段（旧字段一个不少）：agent_state / cards / message.cards[] 可追溯。
  const lastMessage = s.messages.length ? s.messages[s.messages.length - 1] : null;
  return {
    session_id: s.id, messages: s.messages, draft: s.draft, task_draft: s.task_draft,
    trace: s.trace || [], elapsed_ms: s.elapsed_ms, understanding: s.understanding || null,
    agent_state: agentStateSvc.forSession(s.id),
    cards: s.cards_log || [],
    message: lastMessage,
    purchase_task_id: s.purchase_task_id || null,
  };
});

// 对话
route('POST', /^\/api\/chat$/, async (m, body, req) => {
  const session_id = body.session_id;
  if (!session_id) return [400, { error: 'missing session_id' }];
  const text = String(body.text || '').trim();
  if(text.length>4000) return [400,{error:'TEXT_TOO_LONG',message:'采购需求请控制在4000字以内。'}];
  if (!text) return [400, { error: 'empty text' }];
  return agent.handleChat(session_id, text, req.ctx);
});

route('POST', /^\/api\/draft\/edit$/, async (m, body, req) => {
  if (!body.session_id) return [400, { error: 'missing session_id' }];
  const r=agent.editDraft(body.session_id,body.patch||{},req.ctx);
  return r.ok ? r : [409,r];
});

route('POST', /^\/api\/draft\/reset$/, async (m, body) => {
  const db = store.get();
  const s = db.sessions[body.session_id];
  if (!s) return [404, { error: 'session_not_found' }];
  s.draft = null;
  s.task_draft = null;
  store.save();
  return { ok: true };
});

// 订单
route('POST', /^\/api\/orders$/, async (m, body, req) => {
  const db = store.get();
  const s = db.sessions[body.session_id];
  const directItems = Array.isArray(body.items) && body.items.length ? body.items : null;
  // v1.3：商品页「立即采购」可直接传 items（无需先对话）；原有 draft / purchase_task 链路保持不变。
  if (!s) return [400, { error:'no_draft',message:'会话不存在，请先创建会话。' }];
  if (!s.draft && !body.purchase_task_id && !directItems) return [400, { error:'no_draft',message:'请先生成采购清单。' }];
  const d = s.draft || {};
  if(agent.isChatPending(body.session_id)) return [409,{error:'CHAT_BUSY',message:'正在理解新需求，请稍候再生成订单。'}];
  const task = body.purchase_task_id ? scope.owned(db,'purchase_tasks',body.purchase_task_id,req.ctx) : null;
  if(task && (task.session_id!==s.id || task.status==='conflicts'))return [409,{error:'PLAN_NOT_READY',message:'请先调整本会话采购清单。'}];
  if(task && Date.now()>task.quote_valid_until)return [409,{error:'QUOTE_EXPIRED',message:'报价已过期，请重新测算。'}];
  if(d.understanding_blocked || (!d.ready && !task && !directItems)) return [409,{error:'NEEDS_CLARIFICATION',message:'请先完成需求确认，再生成采购订单。'}];
  const sku_id = task?.items[0]?.sku_id || body.sku_id || d.selected_sku || (d.candidates?.available?.[0] || {}).sku_id || (directItems?.[0] || {}).sku_id;
  if (!sku_id) return [400, { error: 'no_sku' }];

  const res = orderSvc.createFromDraft({
    session_id: body.session_id,
    sku_id,
    slots: {
      category: d.category,
      volume_ml: d.volume_ml,
      qty: d.qty,
      qty_unit: d.qty_unit || null,
      budget: d.budget,
      deadline: d.deadline,
      deadline_text: d.deadline_text,
      address_text: d.address_text,
    },
    items: task?.items || (Array.isArray(body.items) ? body.items : null),
    merchant_id: req.ctx.merchant_id,
    quote_valid_until: task?.quote_valid_until || null,
    plan_source: task?.plan_source || null,
  });
  if (!res.ok) return [409, res];

  // 记录选择，便于回到工作台恢复
  if(task){res.order.purchase_task_id=task.id;res.order.budget=task.budget;task.order_created=true;task.order_id=res.order.id;}
  d.selected_sku = sku_id;
  store.save();
  return res;
});

route('GET', /^\/api\/orders$/, async (m, body, req) => ({
  orders: scope.all(store.get(), 'orders', req.ctx)
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0)),
}));

route('GET', /^\/api\/orders\/([\w-]+)$/, async (m, body, req) => {
  const o = scope.owned(store.get(), 'orders', m[1], req.ctx);
  const p = o.payment_id ? payment.query(o.payment_id) : null;
  return { order: o, payment: p, fulfillment: store.get().fulfillments[o.id] || null, receipt: store.get().receipts['rcv:'+o.id] || null, agent_state: agentStateSvc.forSession(o.session_id), provider: payment.current().label };
});

route('POST', /^\/api\/orders\/([\w-]+)\/(ship|receive)$/, async (m, body, req) =>
  require('./fulfillment').update(m[1], m[2], body, req.ctx));

route('POST', /^\/api\/orders\/([\w-]+)\/review$/, async (m, body, req) => {
  context.assertRole(req.ctx, ['owner', 'manager']);
  scope.owned(store.get(), 'orders', m[1], req.ctx);
  const r = orderSvc.review(m[1], body.client_total, req.ctx);
  if(r.ok)agentStateSvc.emit(store.get().sessions[r.order.session_id],'review_required',{event_id:'review:'+r.order.id});

  return r.ok ? r : [409, r];
});

route('POST', /^\/api\/orders\/([\w-]+)\/confirm$/, async (m, body, req) => {
  const ctx = req.ctx;
  const db = store.get();
  // 角色门禁：buyer 不能确认下单；被拒时写一条脱敏审计日志。
  if (!['owner', 'manager'].includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'order', m[1], { action: 'order.confirm', role: ctx.role }, null);
    context.assertRole(ctx, ['owner', 'manager']);
  }
  const order = scope.owned(db, 'orders', m[1], ctx);
  const before = { status: order.status, total: order.total };
  const key = req.headers['idempotency-key'] || body.idempotency_key;
  const r = orderSvc.confirm(m[1], body.review_token, key, ctx);
  operationLog.write(ctx, 'order.confirm', 'order', m[1], before, {
    ok: r.ok, status: r.order && r.order.status, error: r.error || null,
  });
  if (!r.ok) {
    const event={QUOTE_CHANGED:'quote_changed',QUOTE_EXPIRED:'quote_expired',OVER_BUDGET:'budget_conflict'}[r.error];
    if(event)agentStateSvc.emit(db.sessions[order.session_id],event,{event_id:event+':'+order.id});
    return [409,r];
  }
  if (!r.replayed && r.payment) {
    scope.stamp(r.payment, ctx, { source_ref: 'order:' + order.id });
    agentStateSvc.emit(db.sessions[order.session_id], 'payment_initiated', { event_id: 'payment-init:' + r.payment.id });
    store.saveNow();
  }
  return r;
});

route('POST', /^\/api\/orders\/([\w-]+)\/cancel$/, async (m, body, req) => {
  const ctx = req.ctx;
  const db = store.get();
  if (!['owner', 'manager'].includes(ctx.role)) {
    operationLog.write(ctx, 'auth.denied', 'order', m[1], { action: 'order.cancel', role: ctx.role }, null);
    context.assertRole(ctx, ['owner', 'manager']);
  }
  const order = scope.owned(db, 'orders', m[1], ctx);
  const before = { status: order.status, total: order.total };
  const r = orderSvc.cancel(m[1], body.reason);
  if(r.ok)agentStateSvc.emit(db.sessions[order.session_id],'order_cancelled',{event_id:'cancel:'+order.id});
  operationLog.write(ctx, 'order.cancel', 'order', m[1], before, {
    ok: r.ok, status: r.order && r.order.status, error: r.error || null,
  });
  return r.ok ? r : [409, r];
});

// 支付（演示 / 真实签名）
route('GET', /^\/api\/alipay\/info$/, async () => {
  const k = alipayKeys.info();
  return {
    ...k,
    gateway: alipayKeys.load().gateway,
    provider: payment.current().name,
    label: payment.current().label,
    is_real: !!payment.current().isReal,
    is_sandbox: !!payment.current().isSandbox,
    is_signed: !!payment.current().isSigned,
  };
});

route('POST', /^\/api\/alipay\/notify$/, async (m, body) => {
  // 支付宝要求应答纯文本 success，否则会持续重试
  const r = settleNotify(body);
  if (r.ok) return { __raw: 'success' };
  console.warn('[notify] 拒绝', r.reason, body.out_trade_no);
  return { __raw: 'failure' };
});

async function reconcilePayment(p,order) {
  const query=await payment.current().queryTrade(p);
  const trusted=query.ok && query.sign_verified===true && query.trade_status==='TRADE_SUCCESS'
    && query.out_trade_no===order.no && Number.isFinite(Number(query.total_amount))
    && Number(query.total_amount).toFixed(2)===Number(order.total).toFixed(2);
  if(!trusted || p.status==='paid')return {ok:true,reconciled:false,query,order};
  if(order.status==='cancelled' || p.status==='closed' || p.status==='refund_needed'){
    p.status='refund_needed';
    p.note='订单已取消后查询到支付成功，待退款处理';
    store.saveNow();
    return {ok:true,reconciled:false,cancelled:true,query,order};
  }
  p.status='paid';
  p.paid_at=Date.now();
  p.trade_no=query.trade_no;
  p.note='服务端主动查询确认';
  orderSvc.markPaid(order.id);
  agentStateSvc.emit(store.get().sessions[order.session_id],'payment_confirmed_server',{event_id:'payment:'+p.id});
  store.saveNow();
  return {ok:true,reconciled:true,query,order};
}

route('GET', /^\/api\/alipay\/return$/, async (m, body, req) => {
  const u = new URL(req.url, 'http://localhost');
  const no = u.searchParams.get('out_trade_no');
  const order = orderSvc.findByNo(no);

  if (order && order.payment_id) {
    const p=payment.query(order.payment_id);
    if(p && p.status!=='paid') await reconcilePayment(p,order);
  }

  const target = order ? `/?order=${order.id}` : '/';
  return { __redirect: target };
});

route('GET', /^\/api\/alipay\/query\/([\w-]+)$/, async (m, body, req) => {
  const p = scope.owned(store.get(),'payments',m[1],req.ctx);
  if (!p) return [404, { error: 'payment_not_found' }];
  const q = await payment.current().queryTrade(p);
  return { payment: p, query: q };
});

/**
 * 主动对账：异步通知丢失时，主动查询交易状态并补单
 * （PRD 6.3 要求「支付结果不明确时主动查询」）
 */
route('POST', /^\/api\/alipay\/reconcile\/([\w-]+)$/, async (m, body, req) => {
  const p = scope.owned(store.get(),'payments',m[1],req.ctx);
  if (!p) return [404, { error: 'payment_not_found' }];
  if (p.status === 'paid') return { ok: true, reconciled: false, already: true, order: orderSvc.get(p.order_id) };

  return reconcilePayment(p,orderSvc.get(p.order_id));
});

route('GET', /^\/api\/payments\/([\w-]+)$/, async (m, body, req) => {
  const p = scope.owned(store.get(), 'payments', m[1], req.ctx);
  return { payment: p, payment_mode: paymentMode.describe() };
});

/**
 * v1.2 Agent Pay 可控模拟通道
 * 授权 → 发起支付（processing，带 TTL）→ 回调 / 模拟（success | fail | timeout）
 * 红线：模拟通道，官方 Agent Pay 未接入；金额、签名、幂等仍由服务端校验。
 */
route('POST', /^\/api\/payments\/([\w-]+)\/authorize$/, async (m, body, req) => {
  context.assertRole(req.ctx, ['owner', 'manager']);
  const p = scope.owned(store.get(), 'payments', m[1], req.ctx);
  const r = payment.authorize(p.id);
  if (!r.ok) return [r.status || 409, { error: r.error, message: r.message || '授权失败' }];
  const o = orderSvc.get(r.payment.order_id);
  operationLog.write(req.ctx, 'payment.authorize', 'payment', p.id, null, { amount: p.amount, scenario: 'agent_pay_simulated', already: !!r.already });
  return { ok: true, already: !!r.already, payment: r.payment, order: o, agent_state: agentStateSvc.forSession(o.session_id) };
});

route('POST', /^\/api\/payments\/([\w-]+)\/execute$/, async (m, body, req) => {
  context.assertRole(req.ctx, ['owner', 'manager']);
  const p = scope.owned(store.get(), 'payments', m[1], req.ctx);
  const r = payment.execute(p.id, { idempotency_key: body && body.idempotency_key, ttl_ms: body && body.ttl_ms });
  if (!r.ok) return [r.status || 409, { error: r.error, message: r.message || '发起支付失败' }];
  const o = orderSvc.get(r.payment.order_id);
  operationLog.write(req.ctx, 'payment.execute', 'payment', p.id, null, {
    amount: p.amount, scenario: 'agent_pay_simulated', idempotency_key: (body && body.idempotency_key) || null, ttl_ms: r.ttl_ms, already: !!r.already,
  });
  return { ok: true, already: !!r.already, payment: r.payment, order: o, ttl_ms: r.ttl_ms, agent_state: agentStateSvc.forSession(o.session_id) };
});

/** 状态同步：查询前先做 lazy 超时检查（定时 sweeper 也会扫）。 */
route('GET', /^\/api\/agent-pay\/status\/([\w-]+)$/, async (m, body, req) => {
  const p = scope.owned(store.get(), 'payments', m[1], req.ctx);
  const r = agentPay.statusOf(p.id);
  if (!r.ok) return [r.status || 404, { error: r.error, message: r.message }];
  return { ok: true, payment: r.payment, stage: r.stage, expires_at: r.expires_at, order: orderSvc.get(r.payment.order_id) };
});

/** 可控模拟：success / fail / timeout（success/fail 走完整签名+校验链路，不是绕过）。 */
route('POST', /^\/api\/agent-pay\/simulate$/, async (m, body, req) => {
  context.assertRole(req.ctx, ['owner', 'manager']);
  const p = scope.owned(store.get(), 'payments', body && body.payment_id, req.ctx);
  const r = agentPay.simulate(p.id, body && body.outcome, { trade_no: body && body.trade_no });
  if (!r.ok) return [r.status || 409, { error: r.error, message: r.message || '模拟支付失败' }];
  const o = orderSvc.get(r.payment.order_id);
  if (r.payment.status === 'paid' && o) {
    orderSvc.markPaid(o.id);
    agentStateSvc.emit(store.get().sessions[o.session_id], 'payment_confirmed_server', { event_id: 'payment:' + r.payment.id });
    store.saveNow();
  }
  operationLog.write(req.ctx, 'payment.simulate', 'payment', p.id, null, { outcome: body && body.outcome, status: r.payment.status, scenario: 'agent_pay_simulated' });
  const latest = orderSvc.get(r.payment.order_id);
  return { ok: true, payment: r.payment, order: latest, agent_state: latest ? agentStateSvc.forSession(latest.session_id) : null };
});

/**
 * 外部回调入口：真实 Agent Pay / 网关回调到这里。
 * HMAC 签名 + 金额 / 订单号 / 时间窗校验，不依赖用户 token；重复回调幂等。
 */
route('POST', /^\/api\/agent-pay\/callback$/, async (m, body) => {
  const r = agentPay.callback(body);
  if (!r.ok) {
    operationLog.write(null, 'payment.callback.rejected', 'payment', body && body.payment_id ? body.payment_id : '-', null, { error: r.error });
    return [r.status || 400, { error: r.error, message: r.message }];
  }
  const o = orderSvc.get(r.payment.order_id);
  if (r.payment.status === 'paid' && o) {
    orderSvc.markPaid(o.id);
    agentStateSvc.emit(store.get().sessions[o.session_id], 'payment_confirmed_server', { event_id: 'payment:' + r.payment.id });
    store.saveNow();
  }
  operationLog.write(null, 'payment.callback', 'payment', r.payment.id, null, { status: r.payment.status, already: !!r.already });
  return { ok: true, already: !!r.already, payment: r.payment, order: orderSvc.get(r.payment.order_id) };
});


route('POST', /^\/api\/payments\/([\w-]+)\/simulate$/, async (m, body, req) => {
  // 仅 mock provider 或显式开启演示开关时可用，避免真实签名模式下被无签名接口绕过
  if (payment.current().name !== 'mock' && !env.allowSimulate()) {
    return [403, { error: 'simulate_disabled', message: '当前支付模式不允许模拟支付' }];
  }
  const p = scope.owned(store.get(), 'payments', m[1], req.ctx);
  const relatedOrder = scope.owned(store.get(), 'orders', p.order_id, req.ctx);
  if (relatedOrder.status === 'cancelled' || p.status === 'closed' || p.status === 'refund_needed') {
    return [409, { error: 'ORDER_CANCELLED', message: '订单已取消，不能模拟支付。' }];
  }
  if(p.status==='paid')return {ok:true,already:true,payment:p,order:relatedOrder};
  const outcome = body.outcome || 'success';
  if (!['success', 'fail', 'unknown'].includes(outcome)) return [400, { error: 'INVALID_OUTCOME', message: '无效的模拟支付结果。' }];
  const r = payment.settle(m[1], outcome);

  if (outcome === 'success') {
    const o = orderSvc.markPaid(p.order_id);
    agentStateSvc.emit(store.get().sessions[o.session_id], 'payment_confirmed_server', { event_id: 'payment:' + p.id });
    store.saveNow();
    return { ok: true, payment: r.payment, order: o };
  }
  if (outcome === 'unknown') {
    const o = orderSvc.markPaymentUnknown(p.order_id);
    return { ok: true, payment: r.payment, order: o };
  }
  const o = orderSvc.get(p.order_id);
  if(r.payment.status==='failed')agentStateSvc.emit(store.get().sessions[o.session_id],'payment_failed',{event_id:'failed:'+p.id});
  return { ok: true, payment: r.payment, order: o };
});

// 任务
route('GET', /^\/api\/tasks$/, async (m, body, req) => ({
  tasks: scope.all(store.get(), 'tasks', req.ctx)
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0)),
}));

route('POST', /^\/api\/tasks$/, async (m, body, req) => {
  if(agent.isChatPending(body.session_id)) return [409,{error:'CHAT_BUSY',message:'正在理解新需求，请稍候再创建任务。'}];
  const payload = body.task || body;
  const session = store.get().sessions[body.session_id];
  if (session?.draft?.understanding_blocked) return [409,{error:'NEEDS_CLARIFICATION',message:'请先确认采购需求，再创建周期任务。'}];

  // A. 把「待确认需求记录」升级为可执行任务（不新建，保持同一条记录）
  const recordId = payload.record_id;
  if (recordId) {
    const rec = tasks.get(recordId);
    if (!rec) return [404, { error: 'TASK_NOT_FOUND', message: '这条需求记录不存在' }];
    scope.owned(store.get(), 'tasks', recordId, req.ctx);
    const skuId = payload.sku_id || rec.sku_id;
    if (!skuId) return [409, { error: 'MISSING_SKU', message: '这条需求还没有商品型号，先在对话里补一句品类' }];
    const product = catalog.getProduct(skuId);
    if (!product) return [409, { error: 'NO_PRODUCT', message: '商品已下架，请重新选择。' }];
    const qty = payload.qty ?? rec.qty ?? product.moq;
    const qtyUnit = payload.qty_unit || rec.qty_unit || product.base_unit;
    const budget = 'budget' in payload ? payload.budget : rec.budget;
    const checked = constraints.evaluate(product, catalog.quote(product, qty, qtyUnit), { ...payload, qty, qty_unit: qtyUnit, budget });
    if (!checked.eligible) return [409, constraints.failure(checked)];
    const r = tasks.promote(recordId, { ...payload, sku_id: skuId, qty, qty_unit: qtyUnit, budget });
    if (!r.ok) return [409, r];
    if (session) { session.task_draft = null; session.task_record_id = null; }
    stampTask(r.task, req.ctx);
    store.save();
    return { ok: true, task: r.task };
  }

  // B. 没有商品也先把需求记下来（待匹配），用户重新打开仍能看到
  if (!payload.sku_id) {
    if (!payload.rule) return [400, { error: 'MISSING_RULE', message: '周期需求需要执行规则（每周 / 每月 / 每 N 天）' }];
    const rec = tasks.upsertDemand(body.session_id, payload,req.ctx);
    if (session) session.task_record_id = rec.id;
    stampTask(rec, req.ctx);
    store.save();
    return { ok: true, task: rec, pending_sku: true };
  }

  // C. 直接创建可执行任务
  const product = catalog.getProduct(payload.sku_id);
  if (!product) return [409,{error:'NO_PRODUCT',message:'商品已下架，请重新选择。'}];
  const checked = constraints.evaluate(product, catalog.quote(product,payload.qty,payload.qty_unit),payload);
  if (!checked.eligible) return [409,constraints.failure(checked)];
  const t = tasks.create(payload, body.session_id,req.ctx);
  if (session) { session.task_draft = null; session.task_record_id = null; }
  stampTask(t, req.ctx);
  store.save();
  return { ok: true, task: t };
});

route('PATCH', /^\/api\/tasks\/([\w-]+)$/, async (m, body, req) => {
  scope.owned(store.get(), 'tasks', m[1], req.ctx);
  const action = body.action;
  // 先落字段修改，再执行动作（允许「改预算 + 恢复」一次完成）
  if (Object.keys(body).some((k) => k !== 'action')) {
    const patch = tasks.update(m[1], body);
    if (!patch.ok) return [404, patch];
  }
  if (action === 'pause') return tasks.setStatus(m[1], 'paused');
  if (action === 'resume') return tasks.setStatus(m[1], 'active');
  if (action === 'cancel') return tasks.setStatus(m[1], 'cancelled');
  if (action === 'run') {
    const t = tasks.get(m[1]);
    if (!t) return [404, { error: 'task_not_found' }];
    // 手动执行点必须唯一：v0.6 用 manual:${Date.now()}，两次点击落在同一毫秒会
    // 命中 DUPLICATE_RUN 而跳过「已有待处理订单」的 PENDING_ORDER 校验。
    // 幂等仍由 tasks.execute 的 PENDING_ORDER 与定时执行点 runKey（t.id:next_run_at）保证。
    const runKey = `manual:${t.id}:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`;
    const r = tasks.execute(t, { manual: true, runKey });
    return r.ok ? r : [409, r];
  }
  const t = tasks.get(m[1]);
  return t ? { ok: true, task: t } : [404, { error: 'task_not_found' }];
});

// 记忆
route('GET', /^\/api\/memory$/, async (m, body, req) => memory.summary(req.ctx));

route('DELETE', /^\/api\/memory\/(sku|supplier|order)\/([\w-]+)$/, async (m,body,req) => memory.hide(m[1], m[2],req.ctx));

route('POST', /^\/api\/memory\/prefs$/, async (m, body, req) => memory.setPrefs(body, req.ctx));

/* ----------------------------- T03 · 经营域 ----------------------------- */

route('GET', /^\/api\/inventory$/, async (m, body, req) => ({ inventory: inventorySvc.list(req.ctx) }));

route('POST', /^\/api\/inventory\/([\w-]+)\/check$/, async (m, body, req) =>
  inventorySvc.check(req.ctx, m[1], body.actual_qty, body.note));

route('POST', /^\/api\/inventory\/([\w-]+)\/adjust$/, async (m, body, req) =>
  inventorySvc.adjust(req.ctx, m[1], body));

route('POST', /^\/api\/inventory\/([\w-]+)\/estimate$/, async (m, body, req) =>
  inventorySvc.estimate(req.ctx, m[1], body.daily_usage, body.confirmed));

route('POST', /^\/api\/replenish\/calc$/, async (m, body, req) => {
  const items = Array.isArray(body.inventory_ids) && body.inventory_ids.length
    ? body.inventory_ids.map((id) => inventorySvc.detail(req.ctx, id))
    : inventorySvc.list(req.ctx);
  const r = replenishSvc.calc(items, req.ctx, body.horizon_days);
  if(body.session_id)agentStateSvc.emit(store.get().sessions[body.session_id],r.ok?'replenish_calc':'need_usage_estimate',{});

  return r.ok ? r : [422, r];
});

route('GET', /^\/api\/suppliers$/, async (m, body, req) => ({ suppliers: suppliersSvc.list(req.ctx) }));

route('POST', /^\/api\/suppliers$/, async (m, body, req) => suppliersSvc.create(req.ctx, body));

/** 换供应商：未带 authorized:true 或非 owner/manager → 403 SUPPLIER_SWITCH_UNAUTHORIZED。 */
route('POST', /^\/api\/suppliers\/switch$/, async (m, body, req) =>
  suppliersSvc.assertSwitchAuthorized(req.ctx, body.from_id, body.to_id, body.authorized));

route('PATCH', /^\/api\/suppliers\/([\w-]+)$/, async (m, body, req) => {
  if (body.action === 'switch') {
    return suppliersSvc.assertSwitchAuthorized(req.ctx, body.from_id || m[1], body.to_id, body.authorized);
  }
  const status = body.action === 'disable' ? 'disabled'
    : body.action === 'enable' ? 'active' : body.status;
  if (body.action === 'disable' || body.action === 'enable' || body.status) {
    return suppliersSvc.setStatus(req.ctx, m[1], status);
  }
  return suppliersSvc.update(req.ctx, m[1], body);
});

route('GET', /^\/api\/suppliers\/([\w-]+)\/quotes$/, async (m, body, req) => {
  suppliersSvc.detail(req.ctx, m[1]);
  const rows = quotesSvc.listFor(m[1], req.ctx);
  const pair = quotesSvc.latestPair(req.ctx, quotesSvc.DEMO_SKU);
  return {
    supplier_id: m[1],
    quotes: rows,
    change_pct: pair ? quotesSvc.changePct(pair.prev.price, pair.cur.price) : null,
    computed_by: 'quotes.changePct',
  };
});

/** 可重复触发 168→198 演示报价（幂等，不覆盖已有记录）。 */
route('POST', /^\/api\/quotes\/seed-increase$/, async (m, body, req) =>
  quotesSvc.seedIncrease(req.ctx));

route('GET', /^\/api\/alerts$/, async (m, body, req) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  return {
    alerts: alertsSvc.list(req.ctx, q.get('type')),
    threshold: alertsSvc.THRESHOLD(),
    computed_by: 'quotes.changePct',
  };
});

/* ----------------------------- T04 · 联合清单 / 卡片 / 状态机 ----------------------------- */

route('GET', /^\/api\/purchase-tasks$/, async (m, body, req) =>
  ({ purchase_tasks: purchaseTaskSvc.list(req.ctx) }));

route('POST', /^\/api\/purchase-tasks$/, async (m, body, req) =>
  purchaseTaskSvc.create(req.ctx, body));

route('GET', /^\/api\/purchase-tasks\/([\w-]+)$/, async (m, body, req) =>
  purchaseTaskSvc.get(req.ctx, m[1]));

route('POST', /^\/api\/purchase-tasks\/([\w-]+)\/recalc$/, async (m, body, req) =>
  purchaseTaskSvc.recalc(req.ctx, m[1], body.patch || body));

route('POST', /^\/api\/cards\/([\w-]+)\/action$/, async (m, body, req) => {
  const r = cardsSvc.applyAction(m[1], body.action, body.patch || body, req.ctx);
  return r.ok ? r : [r.error === 'REVIEW_NOT_AVAILABLE' ? 409 : 400, r];
});

route('GET', /^\/api\/agent-state$/, async (m, body, req) => {
  const q = new URL(req.url, 'http://localhost').searchParams;
  return agentStateSvc.forSession(q.get('session_id') || '');
});

/** 状态机验证入口：外部禁止上报支付确认/收货事件（paid/completed 只能由服务端内部 emit）。 */
route('POST', /^\/api\/agent-state\/events$/, async (m, body, req) => {
  return [403, {error:'EVENT_SOURCE_FORBIDDEN',message:'阿数状态只由服务端业务事件更新。'}];
});

/* ----------------------------- 商家下单 Skill（外部智能体工具面） -----------------------------
 * 供 Claude Code / Codex / DeepSeek Harness / 豆包工作 等外部智能体调用：
 *   选品 → 建草稿单 → 取收银台链接（review + confirm）→ 查支付状态
 * 鉴权：X-Skill-Token = .env 的 SKILL_TOKEN（未配置则整组接口关闭）。
 * 红线：金额与商品一律服务端重算；支付结果只认通知/查询。
 */

/** 统一鉴权：不通过时返回 [status, {error,message}]，通过返回 null。 */
function skillGuard(req) {
  const a = skill.auth(req);
  return a.ok ? null : [a.status || 401, { error: a.error, message: a.message }];
}

/** 服务发现 + Skill 原文：公开只读，Agent 拿令牌之前先读这两个（Agent Pay 链路的「发现服务」）。 */
route('GET', /^\/api\/skill\/manifest$/, async () => skill.manifest());

// Explicitly authenticated diagnostics; does not enable payment or modify orders.
let productionCheckInFlight = null;
let productionCheckCached = null;
route('POST', /^\/api\/skill\/production-check$/, async (m, body, req) => {
  const bad = skillGuard(req);
  if (bad) return bad;
  if (productionCheckCached && Date.now() - productionCheckCached.at < 60000) {
    return productionCheckCached.report;
  }
  if (!productionCheckInFlight) {
    productionCheckInFlight = require('./alipay/production-check').checkProduction()
      .then(report => {
        productionCheckCached = { at: Date.now(), report };
        return report;
      })
      .finally(() => { productionCheckInFlight = null; });
  }
  return productionCheckInFlight;
});

route('GET', /^\/api\/skill\/skill-md$/, async () => {
  try {
    return { __raw: fs.readFileSync(path.join(__dirname, '..', 'SKILL', 'SKILL.md'), 'utf8') };
  } catch (e) {
    return [404, { error: 'SKILL_MD_NOT_FOUND', message: 'SKILL/SKILL.md 不存在。' }];
  }
});

route('POST', /^\/api\/skill\/products$/, async (m, body, req) => {
  const bad = skillGuard(req);
  if (bad) return bad;
  return { ok: true, items: skill.listProducts(body && body.keyword), source_ref: 'catalog.PRODUCTS' };
});

route('POST', /^\/api\/skill\/draft$/, async (m, body, req) => {
  const bad = skillGuard(req);
  if (bad) return bad;
  const r = skill.createDraft(body || {});
  if (!r || r.ok === false) return [422, { error: (r && r.error) || 'DRAFT_FAILED', message: (r && r.message) || '建单失败', detail: r }];
  operationLog.write(req.ctx, 'skill.draft', 'order', r.order.id, null, { source: 'agent_skill', total: r.order.total });
  return { ok: true, order: skill.brief(r.order) };
});

route('POST', /^\/api\/skill\/cashier$/, async (m, body, req) => {
  const bad = skillGuard(req);
  if (bad) return bad;
  const r = skill.cashierUrl(body || {});
  if (!r.ok) return [409, r];
  const orderId = r.order && r.order.order_id;
  operationLog.write(req.ctx, 'skill.cashier', 'order', orderId, null, { amount: r.amount, mode: r.pay_mode, is_real: r.is_real });
  return r;
});

route('GET', /^\/api\/skill\/status\/([\w-]+)$/, async (m, body, req) => {
  const bad = skillGuard(req);
  if (bad) return bad;
  const r = skill.status(m[1]);
  return r.ok ? r : [404, r];
});

// 运维
route('POST', /^\/api\/admin\/reset$/, async (m, body) => {
  const token = process.env.ADMIN_TOKEN || '';
  if (!token || body.token !== token) return [403, { error: 'forbidden', message: '需要 ADMIN_TOKEN' }];
  store.reset();
  return { ok: true };
});

/* ----------------------------- 模拟支付宝网关 ----------------------------- */

async function handleMockAlipay(req, res, u, pathname) {
  // 网关入口（替代 openapi.alipay.com/gateway.do）
  if (pathname === '/mock-alipay/gateway.do') {
    const params = Object.fromEntries(u.searchParams);
    const r = alipayGateway.handleGateway(params);
    return html(res, r.status, r.html);
  }

  // 确认支付：改状态 → 签名 → 推送异步通知给商户
  if (pathname === '/mock-alipay/pay' && req.method === 'POST') {
    const body = await readBody(req);
    const r = await alipayGateway.pay(body.out_trade_no);
    if (!r.ok) return html(res, 400, alipayGateway.errorPage('支付失败', r.error));
    const notified = !!(r.notifyResult && r.notifyResult.ok);
    return html(res, 200, alipayGateway.resultPage(r.trade, notified, r.notifyResult));
  }

  if (pathname === '/mock-alipay/close' && req.method === 'POST') {
    const body = await readBody(req);
    alipayGateway.close(body.out_trade_no);
    return html(res, 200, alipayGateway.resultPage(null, null, null, '已取消支付'));
  }

  if (pathname === '/mock-alipay/trades') {
    return json(res, 200, { trades: alipayGateway.listTrades() });
  }

  return text(res, 404, 'mock alipay: not found');
}

/* ----------------------------- 启动 ----------------------------- */

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = u.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': CORS_HEADERS,
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    });
    return res.end();
  }

  if (pathname.startsWith('/mock-alipay/')) {
    try {
      return await handleMockAlipay(req, res, u, pathname);
    } catch (e) {
      console.error('[mock-alipay]', pathname, e);
      return html(res, 500, alipayGateway.errorPage('网关内部错误', e.message));
    }
  }

  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  // 统一身份解析：strict 无有效 token 且非公开接口 → 401；query merchant_id 不一致 → 403。
  try {
    req.ctx = context.resolve(req);
    const qMerchant = u.searchParams.get('merchant_id');
    // /api/inquiries 与 /api/market 的 merchant_id 是「供应链节点 id」，不是租户身份，不参与断言。
    if (qMerchant && !/^\/api\/(inquiries|market)(\/|$)/.test(pathname)) {
      context.assertMerchant(req.ctx, qMerchant);
    }
  } catch (e) {
    return sendHttpError(res, e, pathname);
  }

  const body = req.method === 'GET' ? {} : await readBody(req);

  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = pathname.match(r.pattern);
    if (!m) continue;
    try {
      const sid=body.session_id || body.patch?.session_id || u.searchParams.get('session_id') || (pathname.startsWith('/api/session/') ? m[1] : null);
      if(sid && store.get().sessions[sid]) scope.owned(store.get(),'sessions',sid,req.ctx);
      const out = await r.handler(m, body, req);
      if (out && out.__raw !== undefined) return text(res, 200, out.__raw);
      if (out && out.__redirect !== undefined) {
        res.writeHead(302, { Location: out.__redirect });
        return res.end();
      }
      if (Array.isArray(out)) return json(res, out[0], out[1]);
      return json(res, 200, out);
    } catch (e) {
      return sendHttpError(res, e, pathname);
    }
  }
  return json(res, 404, { error: 'not_found', path: pathname });
});

server.listen(PORT, HOST, () => {
  console.log(`\n  蚁有数 · 商家采购 Agent (v1.0.0)`);
  console.log(`  → http://${HOST}:${PORT}`);
  console.log(`  支付通道: ${payment.current().label}`);
  console.log(`  认证模式: ${env.authMode()} / schema_version: ${(store.get().meta || {}).schema_version || 2}`);
  console.log(`  数据文件: ${store.DB_FILE}\n`);

  // Agent Pay 模拟通道：定时扫描 processing 超时支付单（unref，不阻塞退出）
  agentPay.startSweeper(10000);
   console.log(`  Agent Pay 模拟通道: 已启用（TTL ${Math.round(agentPay.ttlMs()/1000)}s，定时扫单 10s）`);
  // AI 付 / 商家下单 Skill 状态（不打印任何密钥值）
  const ap = paymentMode.agentPay();
  console.log(`  官方 Agent Pay: ${ap.state}（${ap.label}）`);
  console.log(
    `  商家下单 Skill: ${skill.skillToken() ? '已开启 /api/skill/*' : '未配置 SKILL_TOKEN，已关闭'}` +
      `  | ALIPAY_ALLOW_REAL=${paymentMode.realAllowed() ? '1' : '0'} AI_PAY_ENABLED=${paymentMode.aiPayEnabled() ? '1' : '0'}`
  );

  // 主库演示数据：服务进程内幂等 ensure。只写 m_demo 分区、只在记录缺失时补写，
  // 绝不覆盖已有真实商户数据或用户已修改的数据；也绝不用外部进程写主库
  //（那会被服务内存单例随后的 save() 覆盖）。
  try {
    const db = store.get();
    const seeded = demoData.seedBusinessData(db);
    const mapped = catalogData.ensureProducts(db);
    store.saveNow();
    const count = (k) => Object.values(db[k] || {}).filter((r) => r && r.merchant_id === 'm_demo').length;
    console.log(`  演示数据(m_demo): 库存 ${count('inventory')} / 供应商 ${count('suppliers')} / 报价 ${count('quotes')} / 告警 ${count('alerts')} / 商品 ${count('products')}`);
    console.log(`  ensure 增量: ${JSON.stringify({ seeded, mapped })}\n`);
  } catch (e) {
    console.error('[bootstrap] 演示数据补齐失败', e.message);
  }

  tasks.startScheduler(15000);
});
