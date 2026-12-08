'use strict';
/**
 * 阿数 12 态状态机（T04 · 零依赖，纯函数 derive + 持久化 emit）
 *
 * 唯一状态写入口。事件源白名单 = 架构 §6.2 / 任务列表 §12.4；
 * 禁止定时器、前端置位、模型输出状态、按秒推进、伪造动画素材。
 *
 * 守卫：
 *  - paid 仅由 payment_confirmed_server 触发（order_shipped 只能「保持」已 paid，不得跳变）；
 *  - completed 仅由 order_received 且 payload.ledger_ok === true 触发；
 *  - 状态不可回退（正常事件目标 rank < 当前 rank 时忽略）；
 *  - event_id 幂等（重复上报忽略，状态不变）。
 */
const store = require('./store');

const STATES = [
  'idle', 'understanding', 'clarification', 'comparing', 'calculating',
  'proposal_ready', 'awaiting_confirmation', 'paying', 'paid', 'warning', 'error', 'completed',
];

const STATE_RANK = {
  idle: 0, understanding: 1, clarification: 2, comparing: 3, calculating: 4,
  proposal_ready: 5, awaiting_confirmation: 6, paying: 7, paid: 8, completed: 9,
  warning: 100, error: 100,
};

const EVENTS = [
  'chat_accepted', 'parse_intent', 'slots_missing', 'understanding_blocked',
  'load_memory', 'search_catalog', 'compare_price',
  'replenish_calc', 'purchase_task_recalc', 'purchase_task_ready', 'review_required',
  'payment_initiated', 'payment_confirmed_server',
  'price_alert', 'low_stock', 'budget_conflict', 'out_of_stock', 'need_usage_estimate',
  'quote_changed', 'quote_expired', 'payment_failed', 'payment_cancelled',
  'order_cancelled', 'ai_unavailable',
  'order_shipped', 'order_received', 'task_reset',
];

/** 架构 §6.2 事件 → 目标状态映射。 */
const EVENT_STATE_MAP = {
  chat_accepted: 'understanding',
  parse_intent: 'understanding',
  slots_missing: 'clarification',
  understanding_blocked: 'clarification',
  load_memory: 'comparing',
  search_catalog: 'comparing',
  compare_price: 'comparing',
  replenish_calc: 'calculating',
  purchase_task_recalc: 'calculating',
  purchase_task_ready: 'proposal_ready',
  review_required: 'awaiting_confirmation',
  payment_initiated: 'paying',
  payment_confirmed_server: 'paid',
  price_alert: 'warning',
  low_stock: 'warning',
  budget_conflict: 'warning',
  out_of_stock: 'warning',
  need_usage_estimate: 'warning',
  quote_changed: 'error',
  quote_expired: 'error',
  payment_failed: 'error',
  payment_cancelled: 'error',
  order_cancelled: 'error',
  ai_unavailable: 'error',
  order_shipped: 'paid',
  order_received: 'completed',
  task_reset: 'idle',
};

/** 静态资源复用表：只允许这 4 张现有 WebP，绝无伪造动画素材。 */
const ASSET_DIR = 'web/assets/ashu/';
const ASSET_MAP = {
  idle: ASSET_DIR + 'ashu-board.webp',
  understanding: ASSET_DIR + 'ashu-board.webp',
  clarification: ASSET_DIR + 'ashu-board.webp',
  comparing: ASSET_DIR + 'ashu-desk.webp',
  calculating: ASSET_DIR + 'ashu-desk.webp',
  paying: ASSET_DIR + 'ashu-desk.webp',
  proposal_ready: ASSET_DIR + 'ashu-ok.webp',
  awaiting_confirmation: ASSET_DIR + 'ashu-ok.webp',
  paid: ASSET_DIR + 'ashu-ok.webp',
  completed: ASSET_DIR + 'ashu-ok.webp',
  warning: ASSET_DIR + 'ashu-board.webp',
  error: ASSET_DIR + 'ashu-board.webp',
  avatar: ASSET_DIR + 'ashu-avatar.webp',
};

const STATE_LABEL = {
  idle: '在等你说话', understanding: '我在理一下', clarification: '还差一项',
  comparing: '在比几家', calculating: '在算数量与含运费总价', paying: '去确认一下支付',
  proposal_ready: '方案好了', awaiting_confirmation: '等你审核', paid: '付好了',
  completed: '这次采购完成', warning: '有个地方要你看一下', error: '没成功，可重试',
};

function currentState(session) {
  const s = session && session.agent_state;
  return (s && STATES.includes(s.state)) ? s.state : 'idle';
}

/**
 * 纯函数：根据当前会话状态与一个真实事件推导下一个状态。
 * 不修改 session、不写库、无定时器。
 * @returns {{state:string, changed:boolean, duplicate:boolean, reason:string, event:string, asset:string, label:string}}
 */
function derive(session, event, payload) {
  const cur = currentState(session);
  const p = payload || {};
  const base = (state, changed, reason, duplicate = false) => ({
    state, changed, duplicate, reason, event,
    asset: ASSET_MAP[state], label: STATE_LABEL[state],
  });

  if (!EVENTS.includes(event)) return base(cur, false, 'event_not_in_whitelist');
  const seen = Array.isArray(session && session.agent_state_events) ? session.agent_state_events : [];
  if (p.event_id && seen.includes(String(p.event_id))) {
    return base(cur, false, 'duplicate_event_id', true);
  }

  const target = EVENT_STATE_MAP[event];

  // 守卫 1：paid 只能由服务端确认事件触发；order_shipped 仅保持已 paid，绝不把别的状态跳成 paid。
  if (target === 'paid' && event === 'order_shipped') {
    return base(cur, false, cur === 'paid' ? 'shipped_keeps_paid' : 'cannot_jump_to_paid');
  }
  if (target === 'paid' && event !== 'payment_confirmed_server') {
    return base(cur, false, 'paid_requires_server_confirmation');
  }

  // 守卫 2：completed 只由收货事务成功触发。
  if (target === 'completed') {
    if (p.ledger_ok !== true) return base(cur, false, 'completed_requires_ledger_ok');
    if (cur !== 'paid') return base(cur, false, 'completed_requires_paid');
  }

  // 守卫 3：error/warning 为异常旁支，可进入；其余正常事件不得回退。
  const abnormal = target === 'error' || target === 'warning';
  if (!abnormal && target !== 'idle' && STATE_RANK[target] < STATE_RANK[cur]) {
    // 允许从异常态由新的正常事件恢复（显式重新开始对话），但不允许从 paid/completed 回退。
    const recovering = cur === 'error' || cur === 'warning';
    if (!recovering) return base(cur, false, 'state_cannot_rollback');
  }
  if (target === 'paid' && cur === 'completed') return base(cur, false, 'state_cannot_rollback');

  return base(target, target !== cur, abnormal ? 'exception_event' : 'normal_transition');
}

/**
 * 持久化上报一个真实事件；derive 通过后才写 session 并 saveNow()。
 * @param {Object} session 会话对象
 * @param {string} event 事件名（白名单内）
 * @param {Object} [src] {event_id, payload, ...}；也兼容直接传 payload
 */
function emit(session, event, src) {
  if (!session) return null;
  const s = src || {};
  const payload = s.payload || s;
  const result = derive(session, event, payload);
  if (!result.changed && !result.duplicate) return result;
  if (!result.duplicate) {
    const now = Date.now();
    session.agent_state = {
      state: result.state,
      asset: result.asset,
      label: result.label,
      event,
      updated_at: now,
      history: [
        ...(Array.isArray(session.agent_state && session.agent_state.history)
          ? session.agent_state.history : []),
        { event, event_id: payload.event_id || null, state: result.state, at: now, reason: result.reason },
      ].slice(-50),
    };
    if (payload.event_id) {
      if (!Array.isArray(session.agent_state_events)) session.agent_state_events = [];
      session.agent_state_events.push(String(payload.event_id));
      session.agent_state_events = session.agent_state_events.slice(-200);
    }
    store.saveNow();
  }
  return result;
}

/** 按真实 trace 工具名映射事件（供 agent.js 在各执行阶段后上报）。 */
const TRACE_EVENT_MAP = {
  parse_intent: 'parse_intent',
  understanding_check: 'slots_missing',
  check_slots: 'slots_missing',
  load_memory: 'load_memory',
  search_catalog: 'search_catalog',
  compare_price: 'compare_price',
  draft_task: 'purchase_task_recalc',
  update_task_draft: 'purchase_task_recalc',
  recompute: 'purchase_task_recalc',
};

/** 供 GET /api/agent-state?session_id= 读取。 */
function forSession(sessionId) {
  const db = store.get();
  const session = db.sessions && db.sessions[sessionId];
  const state = currentState(session);
  const s = session && session.agent_state;
  return {
    session_id: sessionId || null,
    state,
    asset: ASSET_MAP[state],
    label: STATE_LABEL[state],
    updated_at: s ? s.updated_at : null,
    history: s && Array.isArray(s.history) ? s.history : [],
    asset_map: ASSET_MAP,
    states: STATES,
  };
}

module.exports = {
  STATES, STATE_RANK, EVENTS, EVENT_STATE_MAP, ASSET_MAP, ASSET_DIR, STATE_LABEL,
  TRACE_EVENT_MAP, derive, emit, forSession, currentState,
};
