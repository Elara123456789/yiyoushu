'use strict';
/**
 * 采购 Agent 对话编排
 * 流程：解析需求 → 合并草稿 → 缺口追问 → 检索比价 → 生成需求卡/推荐
 * 说明：understanding 模块支持规则解析或模型结构化抽取，随后执行统一的校验与工具编排；
 *      工具调用层（search/compare/memory）保持不变。
 */
const store = require('./store');
const catalog = require('./catalog');
const intent = require('./intent');
const understanding = require('./understanding');
const chatsInFlight = new Set();
const tasks = require('./tasks');
const context = require('./context');
const cardsEngine = require('./cards');
const agentState = require('./agent-state');
const inventorySvc = require('./inventory');
const alertsSvc = require('./alerts');
const purchaseTask = require('./purchase-task');

/* ------------------------- 会话 ------------------------- */

function getSession(id) {
  const db = store.get();
  if (!db.sessions[id]) {
    db.sessions[id] = { id, draft: null, task_draft: null, messages: [], created_at: Date.now() };
    store.save();
  }
  return db.sessions[id];
}

function say(session, role, text, extra = {}) {
  const msg = { id: store.uid('msg'), role, text, at: Date.now(), ...extra };
  session.messages.push(msg);
  store.save();
  return msg;
}

/* ------------------------- 记忆 ------------------------- */

function lastPurchase(ctx) {
  const db = store.get();
  const {hidden}=require('./shop-settings')(ctx);
  const paid = require('./scope').all(db,'orders',ctx)
    .filter((o) => o.paid_at && !hidden.orders.includes(o.id) && !hidden.skus.includes(o.items[0].sku_id) && !hidden.suppliers.includes(o.items[0].supplier.id))
    .sort((a, b) => b.paid_at - a.paid_at);
  if (!paid.length) return null;
  const o = paid[0];
  const item = o.items[0];
  const p = catalog.getProduct(item.sku_id);
  return { order: o, item, product: p };
}

/* ------------------------- 缺口判定 ------------------------- */

function computeMissing(d) {
  const missing = [];
  if (!d.category) {
    missing.push({
      field: 'category',
      question: '要采购哪类耗材？',
      options: [
        { label: '打包盒', value: '打包盒' },
        { label: '一次性手套', value: '一次性手套' },
        { label: '餐巾纸', value: '餐巾纸' },
      ],
    });
    return missing;
  }
  const vols = catalog.CATEGORY_VOLUMES[d.category];
  if (vols && !d.volume_ml) {
    missing.push({
      field: 'volume_ml',
      question: `打包盒要多大容量？`,
      options: vols.map((v) => ({ label: `${v}ml`, value: `${v}ml` })),
    });
  }
  if (!d.qty) {
    missing.push({
      field: 'qty',
      question: `${d.volume_ml ? d.volume_ml + 'ml 打包盒' : d.category}要买多少？`,
      options: [
        { label: '500 个', value: '500个' },
        { label: '1000 个', value: '1000个' },
        { label: '2000 个', value: '2000个' },
      ],
    });
  }
  return missing;
}

/* ------------------------- 草稿 ------------------------- */

function emptyDraft(session_id) {
  return {
    id: store.uid('drf'),
    session_id,
    category: null,
    volume_ml: null,
    qty: null,
    qty_unit: null,
    budget: null,
    deadline: null,
    deadline_text: null,
    supplier_pref: null,
    last_supplier_id: null,
    address_text: null,
    items: [],
    missing: [],
    ready: false,
    candidates: { available: [], unavailable: [] },
    selected_sku: null,
    source: 'chat',
    updated_at: Date.now(),
  };
}

function searchCandidates(d) {
  const res = catalog.search({
    category: d.category,
    volume_ml: d.volume_ml,
    qty: d.qty,
    qty_unit: d.qty_unit,
    budget: d.budget,
    deadline: d.deadline,
    supplier_pref: d.supplier_pref,
    last_supplier_id: d.last_supplier_id,
  });
  const history = require('./memory').summary({merchant_id:store.get().sessions?.[d.session_id]?.merchant_id || 'm_demo'});
  const bought = new Set(history.items.map((i) => i.sku_id));
  for (const c of [...res.available, ...res.unavailable]) c.last_used = bought.has(c.sku_id);
  d.candidates = res;
  d.ready = !!(d.category && d.qty && !d.missing.length);
  d.updated_at = Date.now();
  return res;
}

/** 合并新解析出的条件到草稿（只覆盖有值的字段） */
function mergeSlots(d, slots) {
  // 切品类时清掉旧品类的规格，避免“1000ml 手套”这种残留过滤把候选清空
  if (slots.category && slots.category !== d.category) {
    d.volume_ml = null;
    d.qty_unit = null;
    d.selected_sku = null;
  }
  if (slots.category) d.category = slots.category;
  if (slots.volume_ml) d.volume_ml = slots.volume_ml;
  if (slots.qty) {
    d.qty = slots.qty;
    // 无单位的「数量改成500」继承当前单位，不清空（规则引擎返回 unit:null）。
    if (slots.qty_unit) d.qty_unit = slots.qty_unit;
  }
  if (slots.budget != null) d.budget = slots.budget;
  if (slots.deadline) {
    d.deadline = slots.deadline;
    d.deadline_text = slots.deadline_text;
  }
  if (slots.supplier_pref) d.supplier_pref = slots.supplier_pref;
  if (slots.address) d.address_text = slots.address;
  // 多商品联合清单：只保留结构化字段（category/qty/qty_unit/spec），绝不含金额或卡片。
  if (Array.isArray(slots.items)) d.items = slots.items;
}

/* ------------------------- 回复文案 ------------------------- */

function money(n) {
  return `¥${Number(n).toFixed(2)}`;
}

function buildReply(d) {
  if (d.missing.length) {
    return {
      text: d.missing[0].question,
      chips: d.missing[0].options || [],
    };
  }
  const av = d.candidates.available;
  if (!av.length) {
    const rejected = d.candidates.unavailable || [];
    const reasons = rejected.map(c => `${c.supplier.name}：${(c.rejection_reasons || c.reasons).join('；')}`).join('\n');
    return { text: `当前没有满足全部硬性条件的方案，暂不能下单。${reasons ? '\n' + reasons : ''}\n请明确修改预算、到货时间或采购规格后重新比价；不会自动放宽条件。`, chips: [] };
  }
  const best = av[0];
  const lines = [];
  const chips = [];
  const deadCount = (d.candidates.unavailable || []).length;

  lines.push(`比完 ${av.length + deadCount} 家，推荐 **${best.supplier.name}** 的「${best.name}」：`);
  lines.push(
    `买 ${best.billable_qty} ${best.base_unit}${best.packs_text ? `（${best.packs_text}）` : ''}，商品 ${money(best.goods_amount)} + 运费 ${money(best.freight)} = **${money(best.total)}**，${best.eta_text}到。`
  );

  if (d.budget != null) lines.push(`预算 ${money(d.budget)}，还剩 ${money(d.budget - best.total)}。`);

  for (const rejected of d.candidates.unavailable || []) {
    lines.push(`未选 ${rejected.supplier.name}：${(rejected.rejection_reasons || rejected.reasons).join('；')}。`);
  }
  lines.push('供应商偏好仅参与合格方案排序，不会覆盖预算、交期、库存或规格要求。');
  const otherWarn = best.warnings.filter((w) => !/超出预算/.test(w));
  if (otherWarn.length) lines.push(`注意：${otherWarn.join('；')}。`);

  return { text: lines.join('\n'), chips };
}

/* ------------------------- 主入口 ------------------------- */

/** 无 HTTP 上下文（脚本直调）时回落到 compat 演示身份，保证分区读取不越界。 */
function effectiveCtx(ctx) {
  return (ctx && ctx.merchant_id) ? ctx : context.guestCtx();
}

/** 把结构化联合清单项映射到真实 SKU（只做资料匹配，不计算金额）。 */
function pickSku(it) {
  const pool = catalog.PRODUCTS.filter((p) => (!it.category || p.category === it.category) && p.stock > 0);
  if (it.spec) {
    const hit = pool.find((p) => catalog.specText(p).includes(it.spec) || p.name.includes(it.spec));
    if (hit) return hit.id;
  }
  return pool.length ? pool[0].id : null;
}

/**
 * 统一包装层：给 handleChat / editDraft 的返回追加 message.cards[] 与 agent_state，
 * 并把真实 trace 阶段上报为阿数状态事件。只追加字段，绝不删改 v0.6 既有返回字段。
 */
function withPresentation(session_id, out, ctx) {
  if (!out || Array.isArray(out)) return out;
  const c = effectiveCtx(ctx);
  const session = getSession(session_id);
  const trace = Array.isArray(out.trace) ? out.trace : [];

  const events = [];
  for (const t of trace) {
    if (t.tool === 'check_slots') {
      if (/缺/.test(String(t.detail || ''))) events.push('slots_missing');
      continue;
    }
    const ev = agentState.TRACE_EVENT_MAP[t.tool];
    if (ev) events.push(ev);
  }
  const understanding = out.understanding || session.understanding || null;
  if (understanding && (understanding.engine === 'unavailable' || (understanding.code && /AI_/.test(String(understanding.code))))) {
    events.push('ai_unavailable');
  }
  if (session.purchase_task_id) events.push('purchase_task_ready');
  const stamp = Date.now();
  for (let i = 0; i < events.length; i += 1) {
    const eventId = `${session_id}:${stamp}:${i}:${events[i]}`;
    agentState.emit(session, events[i], {
      event_id: eventId,
      payload: { event_id: eventId, source: 'agent.trace', tool: trace[i] ? trace[i].tool : null },
    });
  }

  let inv = [];
  let als = [];
  let task = null;
  try { inv = inventorySvc.list(c); } catch (_) { inv = []; }
  try { als = alertsSvc.list(c); } catch (_) { als = []; }
  if (session.purchase_task_id) {
    try { task = purchaseTask.get(c, session.purchase_task_id); } catch (_) { task = null; }
  }
  let cardList = [];
  try {
    cardList = cardsEngine.build(c, {
      draft: out.draft || session.draft || null,
      trace, task, inventory: inv, alerts: als,
    });
  } catch (_) { cardList = []; }

  session.cards_log = cardList;
  if (out.message && typeof out.message === 'object') out.message.cards = cardList;
  out.cards = cardList;
  out.agent_state = agentState.forSession(session_id);
  out.purchase_task_id = session.purchase_task_id || null;
  store.save();
  return out;
}

async function handleChat(session_id,text,ctx) {
  if(chatsInFlight.has(session_id)) return [409,{error:'CHAT_BUSY',message:'正在处理上一条需求，请稍候再试。'}];
  chatsInFlight.add(session_id);
  try {return withPresentation(session_id,await handleChatInner(session_id,text,ctx),ctx);} finally {chatsInFlight.delete(session_id);}
}
async function handleChatInner(session_id, text, ctx) {
  const session = getSession(session_id);
  const trace = [];
  const t0 = Date.now();
  say(session, 'user', text);

  if (!session.draft) session.draft = emptyDraft(session_id);
  const requestText = session.retry_input && /^(重试|再试一次|重试上次需求)$/.test(text.trim()) ? session.retry_input : text;
  let parsed;
  try {
    parsed = await understanding.parse(requestText, {now:Date.now(),draft:session.draft,question:session.pending_question,pending_input:session.pending_input,repeat:session.task_draft?.rule});
  } catch(error) {
    const code=error instanceof understanding.UnderstandingError ? error.code : 'AI_UNAVAILABLE';
    return blockUnderstanding(session,'模型服务暂时无法可靠理解本次需求。原采购条件已保留，请稍后重试；也可在服务端配置中切换规则模式。',trace,t0,{engine:'unavailable',code},requestText);
  }
  session.understanding={engine:parsed.engine,model:parsed.model||null};
  if(parsed.clarification) return blockUnderstanding(session,parsed.clarification,trace,t0,session.understanding,requestText);
  session.draft.understanding_blocked=false;
  session.draft.clarification=null;
  session.pending_question=null;
  session.pending_input=null;
  session.retry_input=null;
  trace.push({
    tool: 'parse_intent',
    label: '理解采购需求',
    detail: (parsed.engine==='model'?'大模型抽取并通过结构校验 · ':'规则解析 · ') + (parsed.hits.length ? `提取 ${parsed.hits.length} 项条件` : '未识别到采购条件'),
    hits: parsed.hits,
  });

  // 1) 续接已有草稿
  if (!session.draft) session.draft = emptyDraft(session_id);
  const d = session.draft;

  // 2) 翻单场景
  if (parsed.isRebuy) {
    const last = lastPurchase(ctx);
    if (!last) {
      trace.push({ tool: 'load_memory', label: '读取采购记忆', detail: '暂无历史采购记录' });
      const msg = say(
        session,
        'agent',
        '我这儿还没有你的采购记录。先把这一单说清楚——买什么、多少、预算多少，成交之后我就记住了，下次「再买上次那款」能直接翻单。'
      );
      store.save();
      return {
        session_id,
        message: msg,
        draft: d,
        task_draft: null,
        trace,
        elapsed_ms: Date.now() - t0,
        understanding: session.understanding,
    payment_provider: require('./payment').current().label,
      };
    }
    d.category = last.product ? last.product.category : d.category;
    d.volume_ml = last.product && last.product.spec.volume_ml ? last.product.spec.volume_ml : d.volume_ml;
    d.supplier_pref = 'last';
    d.last_supplier_id = last.item.supplier.id;
    d.source = 'rebuy';
    trace.push({
      tool: 'load_memory',
      label: '读取采购记忆',
      detail: `命中 ${new Date(last.order.paid_at).toLocaleDateString('zh-CN')} 的订单 ${last.order.no}`,
    });
  }

  for(const key of parsed.clear_fields || []) {
    if(key==='repeat') {
      session.task_draft=null;
      if (session.task_record_id) {
        tasks.cancelDemand(session.task_record_id);
        session.task_record_id = null;
      }
      continue;
    }
    if(key==='items') {d.items=[];continue;}
    d[key==='address'?'address_text':key]=null;
    if(key==='deadline') {d.deadline_text=null;d.deadline_source=null;}
    if(key==='supplier_pref') d.last_supplier_id=null;
  }
  if(parsed.slots.supplier_pref==='any') d.last_supplier_id=null;
  mergeSlots(d, parsed.slots);
  if (parsed.slots.deadline) d.deadline_source = requestText;

  // 多商品联合清单：把结构化 items 映射到真实 SKU 后创建/更新 purchase_task。
  // 只生成清单，绝不建订单、绝不生成支付链接；金额仍由 catalog.quote() 计算。
  if (Array.isArray(parsed.slots.items) && parsed.slots.items.length >= 2) {
    const c = effectiveCtx(ctx);
    const rows = [];
    for (const it of parsed.slots.items) {
      const sku = pickSku(it);
      if (!sku) continue;
      rows.push({ sku_id: sku, qty: it.qty || d.qty, qty_unit: it.qty_unit || d.qty_unit });
    }
    if (rows.length >= 2) {
      try {
        if (session.purchase_task_id) {
          purchaseTask.recalc(c, session.purchase_task_id, { item_index: 0, qty: rows[0].qty });
          trace.push({ tool: 'purchase_task_recalc', label: '更新联合采购清单', detail: `${rows.length} 项商品按当前条件重算` });
        } else {
          const t = purchaseTask.create(c, { session_id, items: rows, budget: d.budget, deadline: d.deadline });
          trace.push({ tool: 'purchase_task_ready', label: '生成联合采购清单', detail: `${t.items.length} 项商品，含运费总额 ¥${t.total}` });
        }
      } catch (e) {
        trace.push({ tool: 'purchase_task_recalc', label: '联合清单待匹配', detail: String(e.message || e) });
      }
    }
  }

  // 2.5) “优先上次那家”单独出现时也要真正读到上次供应商（不能只依赖“再买上次那款”）
  if (parsed.slots.supplier_pref === 'last' && !d.last_supplier_id) {
    const last = lastPurchase(ctx);
    if (last) {
      d.last_supplier_id = last.item.supplier.id;
      trace.push({
        tool: 'load_memory',
        label: '读取供应商偏好',
        detail: `上次供应商：${last.item.supplier.name}`,
      });
    } else {
      trace.push({ tool: 'load_memory', label: '读取供应商偏好', detail: '暂无历史供应商记录' });
    }
  }

  // 3) 缺口
  d.missing = computeMissing(d);
  if(d.missing.length) {d.ready=false;d.candidates={available:[],unavailable:[]};}
  trace.push({
    tool: 'check_slots',
    label: '校验必要条件',
    detail: d.missing.length ? `缺 ${d.missing.map((m) => m.field).join('、')}` : '条件齐备',
  });

  // 4) 检索比价
  let res = d.candidates;
  if (!d.missing.length) {
    res = searchCandidates(d);
    trace.push({
      tool: 'search_catalog',
      label: '查询商品库',
      detail: `命中 ${res.available.length + res.unavailable.length} 个 SKU（${new Set([...res.available, ...res.unavailable].map((x) => x.supplier.id)).size} 家供应商）`,
    });
    trace.push({
      tool: 'compare_price',
      label: '按总额比价',
      detail: '已换算起订量 / 整箱数量 / 运费',
    });
  }

  // 5) 周期需求：一旦识别到周期，就把需求写成可查看的记录（商品未匹配也写）
  const MISSING_LABEL = { category: '品类', volume_ml: '容量', qty: '数量' };
  const missingLabels = d.missing.map((m) => MISSING_LABEL[m.field] || m.field);
  if (parsed.wantsTask && parsed.slots.repeat) {
    const td = buildTaskDraft(session, d, parsed.slots.repeat, res.available[0] || null);
    td.demand_text = requestText;
    td.spec_text = (res.available[0] && res.available[0].spec_text) || null;
    td.missing = missingLabels;
    const record = tasks.upsertDemand(session.id, {
      title: td.title,
      rule: parsed.slots.repeat,
      qty: d.qty,
      qty_unit: d.qty_unit,
      budget: d.budget,
      sku_id: td.sku_id,
      item_name: td.item_name,
      category: td.category,
      volume_ml: td.volume_ml,
      spec_text: td.spec_text,
      missing: missingLabels,
      demand_text: requestText,
      address: d.address_text,
    });
    td.record_id = record.id;
    session.task_record_id = record.id;
    session.task_draft = td;
    trace.push({
      tool: 'draft_task',
      label: '写入周期采购需求',
      detail: `${parsed.slots.repeat.label}${td.unmatched ? ' · 商品待匹配' : ' · ' + td.item_name}`,
    });
  } else if (session.task_draft) {
    // 后续补充（预算/数量/地址/换型号）不清掉任务卡，跟着当前条件更新
    const td = session.task_draft;
    const best = res.available[0] || null;
    if (best) {
      td.sku_id = best.sku_id;
      td.item_name = best.name;
      td.category = d.category;
      td.volume_ml = d.volume_ml;
      td.spec_text = best.spec_text || td.spec_text;
      td.unmatched = false;
      td.supplier_scope = `固定 ${best.supplier.name}，异常暂停后由你调整`;
    }
    td.qty = d.qty;
    td.qty_unit = d.qty_unit || td.qty_unit;
    td.qty_text = d.qty ? `${d.qty}${td.qty_unit}` : td.qty_text;
    td.budget = d.budget;
    td.missing = missingLabels;
    td.title = `${td.rule.label} 采购${d.volume_ml ? d.volume_ml + 'ml ' : ''}${d.category || td.category || ''}`.trim();
    if (d.address_text) td.address = d.address_text;
    if (session.task_record_id) {
      tasks.upsertDemand(session.id, {
        title: td.title,
        rule: td.rule,
        qty: td.qty,
        qty_unit: td.qty_unit,
        budget: td.budget,
        sku_id: td.sku_id,
        item_name: td.item_name,
        category: td.category,
        volume_ml: td.volume_ml,
        spec_text: td.spec_text,
        missing: missingLabels,
        address: td.address,
      });
    }
    trace.push({
      tool: 'update_task_draft',
      label: '更新周期采购需求',
      detail: `预算 ${d.budget == null ? '不限' : money(d.budget)} · 数量 ${d.qty || '待补充'}`,
    });
  } else {
    session.task_draft = null;
  }

  // 6) 回复
  const reply = buildReply(d);
  if (session.task_draft) {
    const td = session.task_draft;
    reply.text += td.unmatched
      ? `\n\n这条周期需求我已经记下了：**${td.rule.label}**${td.qty ? `，每次 ${td.qty_text}` : ''}。现在商品库里还没有匹配的商品型号${
          td.missing && td.missing.length ? `（还差：${td.missing.join('、')}）` : ''
        }，所以还不能建单——补上我就能接着建。需求已保存到「采购任务」，重新打开也看得到。`
      : `\n\n已经按这个规格生成周期任务卡：**${td.rule.label}**，每次 ${td.qty_text}，${
          td.budget != null ? `单次上限 ${money(td.budget)}` : '不限预算'
        }。确认后生效——到点我会先查价、生成订单等你确认，不会自动付款。`;
  }
  session.trace = trace;
  session.elapsed_ms = Date.now() - t0;
  const agentMsg = say(session, 'agent', reply.text, { chips: reply.chips });
  store.save();

  return {
    session_id,
    message: agentMsg,
    draft: d,
    task_draft: session.task_draft,
    trace,
    elapsed_ms: Date.now() - t0,
    understanding: session.understanding,
    payment_provider: require('./payment').current().label,
  };
}

function blockUnderstanding(session,question,trace,t0,meta,requestText) {
  const d=session.draft;
  d.understanding_blocked=true;d.clarification=question;d.ready=false;
  session.task_draft=null;session.pending_question=question;session.pending_input=requestText;session.understanding=meta;
  session.retry_input=meta.engine==='unavailable'?requestText:null;
  trace.push({tool:'understanding_check',label:meta.engine==='unavailable'?'需求理解暂不可用':'需要补充确认',detail:question});
  session.trace=trace;session.elapsed_ms=Date.now()-t0;
  const message=say(session,'agent',question,{chips:meta.engine==='unavailable'?[{label:'重试上次需求',value:'重试上次需求'}]:[]});
  store.save();
  return {session_id:session.id,message,draft:d,task_draft:null,trace,elapsed_ms:session.elapsed_ms,understanding:meta};
}

/** 编辑需求卡：改数量/预算/容量等，同步重算推荐 */
function editDraft(session_id, patch, ctx) {
  if(chatsInFlight.has(session_id)) return {ok:false,error:'CHAT_BUSY',message:'正在理解新需求，请完成后再修改条件。'};
  const session = getSession(session_id);
  if (!session.draft) return { ok: false, error: 'no_draft' };
  const d = session.draft;
  if(d.understanding_blocked) return {ok:false,error:'NEEDS_CLARIFICATION',message:'请先在对话中完成本次需求确认。'};

  if ('category' in patch) d.category = patch.category;
  if ('volume_ml' in patch) d.volume_ml = patch.volume_ml ? Number(patch.volume_ml) : null;
  if ('qty' in patch) d.qty = patch.qty ? Number(patch.qty) : null;
  if ('budget' in patch) d.budget = patch.budget === '' || patch.budget == null ? null : Number(patch.budget);
  if ('address_text' in patch) d.address_text = patch.address_text;
  if ('deadline' in patch) {
    d.deadline_source = '手动指定日期';
    d.deadline = patch.deadline ? new Date(patch.deadline).getTime() : null;
    d.deadline_text = patch.deadline
      ? intent.fmtDeadline(new Date(patch.deadline))
      : null;
  }

  d.missing = computeMissing(d);
  if (!d.missing.length) searchCandidates(d);
  else { d.ready = false; d.candidates = {available:[], unavailable:[]}; }
  if (session.task_draft) {
    session.task_draft = d.ready && d.candidates.available.length
      ? buildTaskDraft(session, d, session.task_draft.rule, d.candidates.available[0]) : null;
  }

  const reply = buildReply(d);
  const agentMsg = say(session, 'agent', reply.text, { chips: reply.chips, kind: 'recompute' });
  session.trace = [{tool:'recompute',label:'条件已更新，重新比价',detail:'已按当前需求重算价格、库存与交期'}];
  session.elapsed_ms = null;
  store.save();
  const out = {
    ok: true, draft: d, task_draft: session.task_draft, message: agentMsg,
    trace: session.trace, elapsed_ms: session.elapsed_ms, session_id,
  };
  return withPresentation(session_id, out, ctx);
}

/** 生成周期任务卡（待用户确认后创建）；商品未匹配时也能成卡，只是不能直接生效 */
function buildTaskDraft(session, d, repeat, quoteItem) {
  const {prefs:pref}=require('./shop-settings')(session);
  const qtyUnit = d.qty_unit || (quoteItem && quoteItem.base_unit) || '个';
  const fallbackItem = d.category ? `${d.volume_ml ? d.volume_ml + 'ml ' : ''}${d.category}` : null;
  return {
    title: `${repeat.label} 采购${d.volume_ml ? d.volume_ml + 'ml ' : ''}${d.category || fallbackItem || '耗材'}`,
    sku_id: (quoteItem && quoteItem.sku_id) || null,
    category: d.category,
    volume_ml: d.volume_ml,
    item_name: (quoteItem && quoteItem.name) || fallbackItem,
    qty: d.qty,
    qty_unit: qtyUnit,
    qty_text: d.qty ? `${d.qty}${qtyUnit}` : '数量待补充',
    budget: d.budget,
    supplier_scope: quoteItem
      ? `固定 ${quoteItem.supplier.name}，异常暂停后由你调整`
      : '商品库里还没有匹配型号，确认前无法生成订单',
    address: d.address_text || pref.address,
    contact: pref.contact,
    rule: repeat,
    mode: 'remind', // remind | auto —— 首版默认提醒确认（PRD 4：自动执行需明确授权）
    next_run_text: nextRunText(repeat),
    unmatched: !quoteItem,
    warnings: [],
  };
}

function nextRunText(rule) {
  // 与 tasks.computeNextRun 共用一套日期计算，避免两套逻辑算出不同时间
  return intent.fmtDeadline(new Date(tasks.computeNextRun(rule)));
}

module.exports = {
  isChatPending: id => chatsInFlight.has(id),
  handleChat,
  editDraft,
  getSession,
  searchCandidates,
  buildReply,
  nextRunText,
  lastPurchase,
  say,
  money,
};
