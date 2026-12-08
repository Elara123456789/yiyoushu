/* ============================================================
   蚁有数 · 商家采购 Agent —— 前端
   ============================================================ */
'use strict';

const S = {
  session_id: null,
  messages: [],
  draft: null,
  taskDraft: null,
  trace: [],
  provider: { name: 'mock', label: '演示支付', is_real: false, is_sandbox: false, is_signed: false },
  prefs: {},
  orders: [],
  tasks: [],
  memory: null,
  busy: false,
  editMode: false,
  prefEdit: false,
  orderPoll: null,
  payPoll: null,
  currentOrderId: null,
};

let modalEpoch = 0;

const QUICK = [
  { label: '采购打包盒', text: '帮我买五百个一千毫升的打包盒，含运费不超过二百元，下周一上午九点前到，优先上次那家。' },
  { label: '再买上次那款', text: '再买上次那款，数量改成一千个' },
  { label: '设个周期任务', text: '以后每周五下午三点买五百个同款打包盒，每次不超过二百元' },
  { label: '帮我选商品', text: '买点打包盒' },
];

const STATUS = {
  awaiting_confirm: { t: '待确认', c: 'amber' },
  awaiting_payment: { t: '待支付', c: 'blue' },
  paid: { t: '已支付', c: 'green' },
  supplier_accepted: { t: '供应商备货', c: 'blue' },
  shipped: { t: '运输中', c: 'blue' },
  delivered: { t: '已签收', c: 'green' },
  cancelled: { t: '已取消', c: 'gray' },
  payment_unknown: { t: '确认支付中', c: 'amber' },
  active: { t: '启用中', c: 'green' },
  paused: { t: '已暂停', c: 'amber' },
  draft: { t: '待确认需求', c: 'amber' },
};

/* ---------------------------- 工具 ---------------------------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function md(s) {
  return esc(displayMoneyText(s)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function displayMoneyText(s) {
  // Presentation only: keep sub-cent unit quotes exact by changing the display basis.
  return String(s ?? '').replace(/¥([\d,]+\.\d{3})\/([个包只张抽])/g, (_,n,u)=>'¥'+money(Number(n.replace(/,/g,''))*1000)+'/千'+u)
    .replace(/¥([\d,]+(?:\.\d+)?)/g, (_,n)=>'¥'+money(Number(n.replace(/,/g,''))));
}

function money(n) {
  return Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ts(t) {
  const d = new Date(t);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function tsFull(t) {
  const d = new Date(t);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(localStorage.getItem('token') ? { Authorization: 'Bearer ' + localStorage.getItem('token') } : {}) },
    signal: AbortSignal.timeout(20000),
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error || '请求失败');
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg, isErr) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  document.getElementById('toastRoot').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity var(--feedback-duration) var(--ease)';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

/* ---------------------------- 启动 ---------------------------- */

async function boot() {
  try {
    const b = await api('/api/bootstrap');
    S.provider = b.provider;
    S.aiConfig=b.understanding;
    S.prefs = b.prefs;
    renderProvider();

    let s;
    const saved = localStorage.getItem('procure.session');
    if (saved) {
      try { s = await api('/api/session/' + encodeURIComponent(saved)); }
      catch (e) { if (e.status !== 404) throw e; }
    }
    if (!s) s = await api('/api/session', { method: 'POST', body: {} });
    S.session_id = s.session_id;
    localStorage.setItem('procure.session', s.session_id);
    S.draft = s.draft || null;
    S.taskDraft = s.task_draft || null;
    S.trace = s.trace || [];
    S.understanding=s.understanding;
    S.evidenceOrigin='GET /api/session/:id';S.modelEvidenceOrigin='GET /api/session/:id';
    S.elapsed = s.elapsed_ms;
    document.getElementById('chatInput').value = localStorage.getItem('procure.input') || '';
    S.messages = s.messages;
    renderQuick();
    renderChat();
    renderMain();

    // 从支付宝 return_url 跳回时带上 ?order=，直接打开订单详情
    const oid = new URLSearchParams(location.search).get('order');
    if (oid) {
      history.replaceState({}, '', '/#orders');
      openOrderDetail(oid, '已从支付页返回');
    }
  } catch (e) {
    const error = document.getElementById('chatError');
    error.hidden = false;
    error.querySelector('span').textContent = '连接服务失败，请检查本地服务后重新连接。';
    document.getElementById('retryChat').textContent = '重新连接';
    document.getElementById('retryChat').onclick = () => location.reload();
  }
  bind();
  document.dispatchEvent(new Event('procure-ready'));
}

function renderProvider() {
  const badge = document.getElementById('providerBadge');
  const txt = document.getElementById('providerText');
  const p = S.provider;
  const real = !!p.is_real;
  const sandbox = !!p.is_sandbox;
  const signed = !!p.is_signed;
  badge.classList.toggle('real', real);
  badge.classList.toggle('signed', !real && signed);
  if (real) txt.textContent = '支付宝 · 已接通';
  else if (sandbox) txt.textContent = '支付宝 · 沙箱（电脑网站支付）';
  else if (signed) txt.textContent = '本地演示 · 无真实资金交易';
  else txt.textContent = '演示支付 · 无签名';
  badge.title = `通道 ${p.name || '-'} · 模式 ${p.mode || '-'} · app_id ${p.app_id || '-'}`;
}

/* ---------------------------- 视图切换 ---------------------------- */

function switchView(name) {
  const titles = { work: '采购工作台', supply: '供应链图谱', orders: '采购订单', tasks: '采购任务', memory: '采购记忆' };
  document.getElementById('viewTitle').textContent = titles[name] || titles.work;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  document.querySelectorAll('.tab').forEach((t) => {
    if (t.dataset.view === name) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  if (name === 'supply') return openSupplyView();
  if (name === 'orders') return loadOrders();
  if (name === 'tasks') return loadTasks();
  if (name === 'memory') return loadMemory();
}

function bind() {
  document.getElementById('tabs').addEventListener('click', (e) => {
    const t = e.target.closest('.tab');
    // 采购市场是跨页链接（a.tab 无 data-view），只走 href，不触发视图切换
    if (t && t.dataset.view) switchView(t.dataset.view);
  });

  const input = document.getElementById('chatInput');
  input.addEventListener('input', () => {
    localStorage.setItem('procure.input', input.value);
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 108) + 'px';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  document.getElementById('sendBtn').addEventListener('click', send);
  document.getElementById('resetDraft').addEventListener('click', resetDraft);
  document.getElementById('refreshOrders').addEventListener('click', loadOrders);
  document.getElementById('refreshTasks').addEventListener('click', loadTasks);
  document.getElementById('refreshMemory').addEventListener('click', loadMemory);

  document.getElementById('quickRow').addEventListener('click', (e) => {
    const q = e.target.closest('.quick');
    if (q) {
      input.value = q.dataset.text;
      send();
    }
  });

  document.getElementById('mainCol').addEventListener('click', onMainClick);
  document.getElementById('chatBody').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) {
      document.getElementById('chatInput').value = chip.dataset.value;
      send();
    }
  });
}

/* ---------------------------- 对话 ---------------------------- */

function renderQuick() {
  const options = S.draft ? [{label:'调整预算',text:'预算改成150元'}, {label:'调整数量',text:'数量改成1000个'}] : [];
  document.getElementById('quickRow').innerHTML = options.map(
    (q) => `<button class="quick" data-text="${esc(q.text)}">${esc(q.label)}</button>`
  ).join('');
}

function bubbleHTML(m, showChips) {
  const isUser = m.role === 'user';
  const chips = showChips && m.chips && m.chips.length;
  return `<div class="msg ${isUser ? 'user' : 'agent'}">
    <div class="avatar">${isUser ? '店' : '蚁'}</div>
    <div class="bubble ${m.delivery==='failed'?'failed-bubble':''}">${messageBody(m)}${messageStatus(m)}${
      chips
        ? `<div class="chips">${m.chips
            .map((c) => `<button class="chip" data-value="${esc(c.value)}">${esc(c.label)}</button>`)
            .join('')}</div>`
        : ''
    }</div>
  </div>`;
}

function traceHTML(trace) {return renderToolRecords(trace);}

function renderChat() {
  const box = document.getElementById('chatBody');
  // 只有最后一条带选项的消息显示选项，避免旧选项被重复点击
  let lastChipIdx = -1;
  S.messages.forEach((m, i) => {
    if (m.chips && m.chips.length) lastChipIdx = i;
  });
  box.innerHTML = S.messages.map((m, i) => bubbleHTML(m, i === lastChipIdx)).join('');
  // 新气泡插入与 is-empty 状态切换都会改变高度，必须等布局完成后再滚到底，
  // 否则用旧 scrollHeight 计算，最后一条会停在可视区之外。
  const stick = () => { box.scrollTop = box.scrollHeight; };
  stick();
  requestAnimationFrame(stick);
}

function typing(on) {
  const box = document.getElementById('chatBody');
  const id = 'typingMsg';
  const old = document.getElementById(id);
  if (old) old.remove();
  if (on) {
    const el = document.createElement('div');
    el.id = id;
    el.className = 'msg agent';
    el.innerHTML = `<div class="avatar">蚁</div><div class="bubble">${skeletonHTML('需求已发送，等待服务端返回解析与比价结果…')}</div>`;
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
  }
}

async function send(retryKey) {
  const input = document.getElementById('chatInput');
  if(S.busy)return;
  const requested = typeof retryKey==='string' ? S.messages.find(m=>m.client_id===retryKey&&m.delivery==='failed')
    : S.failedMessageId&&input.value===S.failedText ? S.messages.find(m=>m.client_id===S.failedMessageId&&m.delivery==='failed') : null;
  const text = requested ? requested.text : input.value;
  if (!text.trim()) return;
  const otherDraft = requested && input.value!==text ? input.value : '';
  const repeatAddress=document.getElementById('repeatAddress')?.value.trim();
  const outgoing = requested || {role:'user',text,client_id:'client_'+Date.now()+'_'+S.messages.length};
  if(!requested)S.messages.push(outgoing);
  outgoing.delivery='sending';outgoing.failure=null;
  S.busy=true;
  localStorage.setItem('procure.input',otherDraft||text);
  document.getElementById('chatError').hidden=true;
  document.getElementById('chatBody').setAttribute('aria-busy','true');
  input.value=text;
  document.getElementById('sendBtn').disabled=true;
  document.getElementById('sendBtn').setAttribute('aria-label','正在发送采购需求');
  S.trace=[];
  // 窄屏（<=1279px）下工作台按 data-panel 只显示一栏：若停留在"查看方案"，
  // 刚发出的消息会被整列 display:none 吞掉。发送动作必须把对话栏切到台前。
  if(typeof setWorkspacePanel==='function') setWorkspacePanel('chat');
  renderMain();
  renderChat();
  syncComposerState('sending');
  typing(true);
  try {
    const r=await api('/api/chat',{method:'POST',body:{session_id:S.session_id,text}});
    // The memory prefill exposes a structured, editable address. Use the existing
    // editor endpoint so rule-mode text parsing cannot truncate a long address.
    if(repeatAddress&&r.draft) {
      const edited=await api('/api/draft/edit',{method:'POST',body:{session_id:S.session_id,patch:{address_text:repeatAddress}}});
      r.draft=edited.draft;r.task_draft=edited.task_draft;r.message=edited.message;r.trace=[...r.trace,...edited.trace];
    }
    S.responseReceivedAt=Date.now();
    outgoing.delivery='sent';
    S.evidenceOrigin=repeatAddress?'POST /api/chat + POST /api/draft/edit':'POST /api/chat';S.modelEvidenceOrigin='POST /api/chat';
    document.getElementById('repeatNotice')?.remove();
    localStorage.removeItem('procure.repeat-shipping');
    S.failedText=null;S.failedMessageId=null;S.conditionUpdateFailed=false;
    typing(false);
    S.messages.push(r.message);
    S.draft=r.draft;S.taskDraft=r.task_draft;S.trace=r.trace;
    S.understanding=r.understanding||S.understanding;S.elapsed=r.elapsed_ms;S.editMode=false;
    input.value=otherDraft;input.style.height='auto';
    localStorage.setItem('procure.input',otherDraft);
    renderChat();renderMain(true);
  } catch(e) {
    typing(false);
    outgoing.delivery='failed';outgoing.failure=e.message||'网络请求失败';
    S.failedText=text;S.failedMessageId=outgoing.client_id;
    input.value=otherDraft||text;
    localStorage.setItem('procure.input',input.value);
    renderChat();
    const error=document.getElementById('chatError');error.hidden=false;
    error.querySelector('span').textContent='发送未确认。原文保留在失败消息和输入框中，可就地重试。';
  } finally {
    S.busy=false;
    document.getElementById('chatBody').setAttribute('aria-busy','false');
    document.getElementById('sendBtn').disabled=false;
    document.getElementById('sendBtn').setAttribute('aria-label','发送采购需求');
    syncComposerState();
    input.focus();
  }
}

async function resetDraft() {
  if(S.busy) return toast('正在理解采购需求，请完成后再开始新对话。');
  const s = await api('/api/session', { method: 'POST', body: {} });
  S.session_id = s.session_id;
  localStorage.setItem('procure.session', s.session_id);
  S.messages = s.messages;
  S.draft = null;
  S.taskDraft = null;
  S.understanding = null;
  S.trace = [];
  S.failedMessageId=null;S.failedText=null;S.conditionUpdateFailed=false;
  document.getElementById('repeatNotice')?.remove();
  localStorage.removeItem('procure.repeat-shipping');
  document.getElementById('chatError').hidden=true;
  S.editMode = false;
  renderChat();
  renderMain();
  toast('已开始新一轮对话');
}

/* ---------------------------- 右栏 ---------------------------- */

function renderMain(scrollTop) {
  renderQuick();
  renderUnderstandingStatus();
  const col = document.getElementById('mainCol');
  const d = S.draft;
  const isEmpty = !d?.understanding_blocked && (!d || (!d.category && !d.qty && !d.candidates.available.length));
  document.getElementById('view-work').classList.toggle('is-empty',isEmpty);
  document.getElementById('entryControls').hidden=!isEmpty;
  renderEntryControls();
  if(d?.understanding_blocked) {
    col.innerHTML=`<section class="card recommendation"><h2>请先确认采购需求</h2><p>${esc(d.clarification)}</p><p class="muted">已有条件已保留，确认后再生成新方案。</p><button class="btn primary" data-act="clarify">返回对话补充需求</button></section>${executionCard()}`;
    if(scrollTop) setWorkspacePanel('plan');
    return;
  }

  if (isEmpty) {
    col.innerHTML = workbenchEmptyHTML();
    if (!S.busy) setWorkspacePanel('chat');
    return;
  }

  let html = draftCard(d) + '<section class="result-stack" aria-label="采购方案"><div class="results-head"><h2>采购方案</h2><span>' + (d.candidates.available.length ? '待你核对确认' : '请先补充或调整条件') + '</span></div>' + recommendationCard(d);
  if (d.candidates.available.length || d.candidates.unavailable.length) {
    html += `<section class="alternatives core-alternatives" data-result-order="alternatives">${candCard(d)}</section>`;
  }
  if (S.taskDraft) html += taskDraftCard(S.taskDraft);
  if (S.trace.length) html += `<section class="execution-disclosure" data-result-order="execution">${executionCard()}</section>`;
  html += '</section>';
  col.innerHTML = html;
  if (scrollTop) {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    col.scrollTo({ top: 0, behavior });
    if (matchMedia('(max-width: 767px)').matches) setWorkspacePanel('plan');
  }
}

function draftCard(d) {
  const budgetText = d.budget == null ? '未设置' : `¥${money(d.budget)} 含运费`;
  const over = d.budget != null && d.candidates.available[0] && d.candidates.available[0].over_budget;

  const vols = d.category === '打包盒' ? [500, 750, 1000] : null;
  const editor = `
    <div class="edit-grid">
      <div class="field"><label for="edCategory">商品品类</label><select id="edCategory">${['打包盒','一次性手套','餐巾纸'].map(cat=>`<option ${d.category===cat?'selected':''}>${cat}</option>`).join('')}</select></div>
      ${vols ? `<div class="field"><label for="edVolume">容量</label><select id="edVolume">
        ${vols.map((v) => `<option value="${v}" ${d.volume_ml === v ? 'selected' : ''}>${v}ml</option>`).join('')}
      </select></div>` : ''}
      <div class="field"><label for="edQty">数量（${esc(d.qty_unit || '个')}）</label>
        <input id="edQty" type="number" min="1" step="1" value="${d.qty || ''}" placeholder="500" /></div>
      <div class="field"><label for="edBudget">预算（元，含运费）</label>
        <input id="edBudget" type="number" min="0" step="1" value="${d.budget == null ? '' : d.budget}" placeholder="留空为不限" /></div>
      <div class="field" style="grid-column:1/-1"><label for="edDeadline">到货截止时间</label><input id="edDeadline" type="datetime-local" value="${localDateValue(d.deadline)}" /></div>
      <div class="field" style="grid-column:1/-1"><label for="edAddr">收货信息</label>
        <input id="edAddr" type="text" value="${esc(d.address_text || '')}" placeholder="${esc(S.prefs.address || '')}" /></div>
    </div>
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="btn primary" style="flex:0 0 auto;padding:8px 18px" data-act="applyEdit">应用并重新比价</button>
      <button class="btn secondary" style="flex:0 0 auto;padding:8px 16px" data-act="cancelEdit">取消</button>
    </div>`;

  return requirementSummary(d) + (S.editMode ? `<section class="card requirement-editor" aria-label="修改采购条件"><div class="card-head"><h3>修改采购条件</h3></div><div class="card-body">${editor}</div></section>` : '');

}

function candCard(d) { return coreComparison(d); }
function compareCard(d) { return ''; }

function taskDraftCard(t) {
  const unmatched = t.unmatched || !t.sku_id;
  return `<div class="card task-draft">
    <div class="card-head"><div class="card-title">周期需求卡 · 已记录</div><span class="tag amber">${unmatched ? '商品待匹配' : '确认后生效'}</span></div>
    <div class="card-body">
      <dl class="kv-grid">
        <div class="kv"><dt>采购内容</dt><dd>${esc(t.item_name || '待匹配商品型号')}</dd></div>
        <div class="kv"><dt>每次数量</dt><dd>${esc(t.qty_text || '待补充')}</dd></div>
        <div class="kv"><dt>执行规则</dt><dd>${esc(t.rule.label)}</dd></div>
        <div class="kv"><dt>下次执行</dt><dd>${esc(t.next_run_text)}</dd></div>
        <div class="kv"><dt>单次上限</dt><dd>${t.budget == null ? '不限' : '¥' + money(t.budget)}</dd></div>
        <div class="kv"><dt>记录位置</dt><dd>采购任务 → ${unmatched ? '待确认需求' : '待确认需求'}</dd></div>
        <div class="kv" style="grid-column:1/-1"><dt>收货</dt><dd>${esc(t.address)} · ${esc(t.contact)}</dd></div>
      </dl>
      ${
        unmatched
          ? `<div class="warn-box info">商品库里没有匹配到型号，还不能建单；${
              t.missing && t.missing.length ? `还差：${t.missing.join('、')}` : '补一个品类或规格'
            }就能继续。这条需求已经保存，重新打开也能在「采购任务」里看到。</div>`
          : `<div class="warn-box info">到点我会重新查价、核库存，生成一笔待确认订单提醒你；不会自动扣款。</div>`
      }
      <div style="display:flex;gap:8px;margin-top:12px">
        ${
          unmatched
            ? `<button class="btn primary" data-act="clarify">补商品型号</button>`
            : `<button class="btn primary" data-act="createTask">确认创建任务</button>`
        }
        <button class="btn secondary" style="flex:0 0 100px" data-act="dismissTask">稍后处理</button>
      </div>
    </div>
  </div>`;
}

/* ---------------------------- 右栏交互 ---------------------------- */

async function onMainClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if(S.busy) return toast('正在理解新需求，请稍候再操作采购方案。');

  if(act==='clarify') {setWorkspacePanel('chat');document.getElementById('chatInput').focus();return;}
  if (act === 'chooseScene') {
    entryScene = btn.dataset.scene;
    renderEntryControls();
    document.querySelector('[data-scene="'+entryScene+'"]').focus();
  } else if (act === 'prefillScene') {
    fillSceneExample();
  } else if (act === 'startFirst') {
    fillSceneExample('first');
  } else if (act === 'viewMemory') {
    switchView('memory');
  } else if (act === 'viewTasks') {
    switchView('tasks');
  } else if (act === 'editCondition') {
    S.editReturnField=btn.dataset.field;
    S.editMode = true;
    renderMain();
    focusCondition(btn.dataset.field);
  } else if (act === 'scenario') {
    fillSceneExample(['first','rebuy','recurring'][Number(btn.dataset.quick)]||'first');
  } else if (act === 'editDraft') {
    S.editMode = true;
    renderMain();
    focusCondition('category');
  } else if (act === 'cancelEdit') {
    S.conditionUpdateFailed=false;
    S.editMode = false;
    renderMain();
    document.querySelector(`.summary-field[data-field="${S.editReturnField||'budget'}"]`)?.focus();
  } else if (act === 'applyEdit') {
    if(S.busy)return;
    const patch = {};
    const category = document.getElementById('edCategory');
    if (category) patch.category = category.value;
    const q = document.getElementById('edQty');
    const b = document.getElementById('edBudget');
    const a = document.getElementById('edAddr');
    const v = document.getElementById('edVolume');
    if (q) patch.qty = q.value ? Number(q.value) : null;
    if (b) patch.budget = b.value === '' ? null : Number(b.value);
    if (a) patch.address_text = a.value;
    patch.deadline = document.getElementById('edDeadline').value || null;
    if (v) patch.volume_ml = Number(v.value);
    if (category && category.value !== S.draft.category) patch.volume_ml = category.value === '打包盒' && v ? Number(v.value) : null;
    if (!Number.isInteger(patch.qty) || patch.qty < 1) return showConditionError('数量必须为大于零的整数。所填内容已保留。','edQty');
    if (patch.budget !== null && (!Number.isFinite(patch.budget) || patch.budget < 0)) return showConditionError('预算必须为非负数。所填内容已保留。','edBudget');
    document.querySelector('.condition-edit-error')?.remove();
    document.querySelectorAll('.requirement-editor [aria-invalid]').forEach(x=>{x.removeAttribute('aria-invalid');x.removeAttribute('aria-describedby');});
    S.conditionUpdateFailed=false;S.updatingConditions=true;S.busy=true;
    syncComposerState();
    try {
      const r = await api('/api/draft/edit', { method: 'POST', body: { session_id: S.session_id, patch } });
      S.draft = r.draft;
      S.evidenceOrigin='POST /api/draft/edit';
      S.taskDraft = r.task_draft;
      S.messages.push(r.message);
      S.trace = r.trace;
      S.understanding=r.understanding || S.understanding;
      S.elapsed = r.elapsed_ms;
      S.editMode = false;
      S.failedMessageId=null;S.failedText=null;
      document.getElementById('chatError').hidden=true;
      renderChat();
      renderMain(true);
      toast('条件已更新，比价已重算');
    } catch (err) {
      S.conditionUpdateFailed=true;
      const error=document.createElement('p');error.className='inline-error condition-edit-error';error.setAttribute('role','alert');
      error.textContent='重新比价失败：'+err.message+'。所填条件已保留，可点击“应用并重新比价”重试。';
      document.querySelector('.edit-grid').after(error);
    } finally {
      S.updatingConditions=false;S.busy=false;syncComposerState();
    }
  } else if (act === 'pick') {
    await pickSku(btn.dataset.sku);
  } else if (act === 'createTask') {
    await createTask();
  } else if (act === 'dismissTask') {
    S.taskDraft = null;
    renderMain();
    toast('需求已保存，可在「采购任务」里继续处理');
  }
}

async function pickSku(sku_id) {
  if (S.picking) return;
  S.picking = true;
  document.querySelectorAll('[data-act="pick"]').forEach(b=>b.disabled=true);
  try {
    const r = await api('/api/orders', { method: 'POST', body: { session_id: S.session_id, sku_id } });
    location.href = '/order-review.html?order_id=' + encodeURIComponent(r.order.id);
  } catch (e) {
    toast(e.message || '创建订单失败', true);
    if (e.data && e.data.error === 'OUT_OF_STOCK') loadDraft();
  } finally {
    S.picking = false;
    document.querySelectorAll('[data-act="pick"]').forEach(b=>b.disabled=false);
  }
}

async function loadDraft() {
  const s = await api('/api/session/' + S.session_id);
  S.draft = s.draft;
  S.taskDraft = s.task_draft;
  renderMain();
}

async function createTask() {
  const t = S.taskDraft;
  if (!t) return;
  if (!t.sku_id) {
    toast('这条需求还没有商品型号，先在对话里补一句品类', true);
    setWorkspacePanel('chat');
    document.getElementById('chatInput').focus();
    return;
  }
  try {
    const task = {
      title: t.title,
      sku_id: t.sku_id,
      item_name: t.item_name,
      qty: t.qty,
      qty_unit: t.qty_unit,
      budget: t.budget,
      address: t.address,
      contact: t.contact,
      rule: t.rule,
      mode: t.mode,
    };
    // 带着需求记录 id 去升级，避免重复建一条
    if (t.record_id) task.record_id = t.record_id;
    await api('/api/tasks', { method: 'POST', body: { session_id: S.session_id, task } });
    S.taskDraft = null;
    renderMain();
    toast('周期任务已创建');
    switchView('tasks');
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------------------------- 订单确认弹层 ---------------------------- */

function closeModal() {
  modalEpoch += 1;
  document.getElementById('modalRoot').innerHTML = '';
  if (S.orderPoll) {
    clearInterval(S.orderPoll);
    S.orderPoll = null;
  }
  if (S.payPoll) {
    clearInterval(S.payPoll);
    S.payPoll = null;
  }
}

function openConfirmModal(order) {
  return renderPurchaseConfirmation(order);
}

/* ---------------------------- 收银台 ---------------------------- */

function openCashier(order, payment) {
  let lastKey = '';
  const epoch = modalEpoch;
  let curOrder = order;
  let curPay = payment;
  let mounted = false;

  const render = async () => {
    // 弹层已被关闭或被其它弹层替换时，停止轮询，避免"复活"
    const root = document.getElementById('modalRoot');
    if (mounted && !root.querySelector('.cashier-top')) {
      if (S.payPoll) {
        clearInterval(S.payPoll);
        S.payPoll = null;
      }
      return;
    }

    try {
      const r = await api('/api/orders/' + curOrder.id);
      curOrder = r.order;
      curPay = r.payment || curPay;
    } catch (e) {}

    if (epoch !== modalEpoch) return;
    const key = `${curPay.status}|${curOrder.status}`;
    if (key === lastKey) return;
    lastKey = key;
    mounted = true;

    const paid = curPay.status === 'paid';
    const signed = curPay.sign_type === 'RSA2';

    document.getElementById('modalRoot').innerHTML = `
    <div class="modal-mask">
      <div class="modal" style="padding:0;overflow:hidden">
        <div class="cashier-top"${paid ? ' style="background:linear-gradient(150deg,var(--color-success),var(--color-success))"' : ''}>
          <div class="label">${paid ? '支付已完成' : '应付金额'}</div>
          <div class="amount"><i>¥</i>${money(curPay.amount)}</div>
          <div class="sub">${esc(curOrder.no)} · ${esc(curOrder.items[0].supplier.name)}</div>
        </div>
        <div class="cashier-body">
          ${
            paid
              ? ''
              : `<div class="demo-flag"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 10 18H2zM12 9v5m0 3v.1"/></svg><span>${
                  S.provider.is_sandbox
                    ? '当前是<b>支付宝沙箱</b>环境，不产生真实资金流；签名与异步通知走真实 RSA2 算法。'
                    : S.provider.is_real
                    ? '当前是<b>支付宝</b>支付环境。'
                    : '交易对手是<b>本地模拟网关</b>，不产生真实资金流。签名与验签走的是真实 RSA2 算法。'
                }</span></div>`
          }
          <p class="payment-state" role="status">${paid ? "支付已完成" : "等待付款或支付结果确认"}</p><details class="payment-tech"><summary>查看支付技术详情与交易凭证</summary><div class="dl" style="margin-bottom:12px">
            <div class="dl-row"><span>商户订单号</span><span class="num">${esc(curPay.out_trade_no || curOrder.no)}</span></div>
            <div class="dl-row"><span>签名算法</span><span>${signed ? 'RSA2 · SHA256withRSA' : '无签名'}</span></div>
            ${signed ? `<div class="dl-row"><span>签名指纹</span><span class="num">${esc(curPay.sign_fp)}</span></div>` : ''}
            <div class="dl-row"><span>交易状态</span><span>${
              paid ? '<span style="color:var(--color-success)">已支付</span>' : '<span style="color:var(--color-warning)">待支付</span>'
            }</span></div>
            ${curPay.trade_no ? `<div class="dl-row"><span>支付宝交易号</span><span class="num" style="font-size:var(--font-size-12)">${esc(curPay.trade_no)}</span></div>` : ''}
          </div>
          </details>${
            paid
              ? `<div class="warn-box ok" style="margin-top:0;margin-bottom:12px"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg><span>异步通知已验签通过，订单已入账</span></div>`
              : signed
              ? `<div class="warn-box info" style="margin-top:0;margin-bottom:12px"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg><span>下单参数已用应用私钥签名，网关收到后先验签再建单</span></div>`
              : ''
          }
        </div>
        <div class="modal-foot" style="flex-direction:column;gap:8px">${paymentEnvironmentHTML()}<button class="btn secondary" data-act="close">关闭，稍后继续</button>
          ${
            paid
              ? `<button class="btn primary" style="width:100%" data-act="detail">查看订单详情</button>`
              : signed
              ? `<button class="btn primary" style="width:100%" data-act="goPay">${S.provider.is_real ? "前往支付宝付款" : S.provider.is_sandbox ? "打开支付宝沙箱收银台" : "打开本地模拟收银台"} ¥${money(curPay.amount)}</button>
                 <button class="btn secondary" style="width:100%" data-act="check">我已付款，查询结果</button>`
              : `<button class="btn primary" style="width:100%" data-act="simOk">模拟完成支付</button>`
          }
        </div>
      </div>
    </div>`;

    document.querySelector('.modal-mask').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;

      if (act === 'close') return closeModal();
      if (act === 'goPay') {
        const w = window.open(curPay.pay_url, '_blank');
        if (!w) location.href = curPay.pay_url;
        toast(w ? '已打开收银台，完成后返回查询结果' : '正在前往收银台');
        return;
      }

      if (act === 'check') {
        b.disabled = true;
        b.textContent = '查询中…';
        try {
          const r = await api('/api/alipay/reconcile/' + curPay.id, { method: 'POST', body: {} });
          lastKey = '';
          await render();
          if (r.reconciled || r.already || r.order?.paid_at) toast('已确认支付，订单已入账');
          else toast('网关还没收到付款，完成支付后再查一次', true);
        } catch (err) {
          b.disabled = false;
          b.textContent = '我已付款，查询结果';
          toast(err.message, true);
        }
        return;
      }

      if (act === 'detail') {
        openOrderDetail(curOrder.id, '支付成功');
        return;
      }

      if (act === 'simOk') {
        b.disabled = true;
        try {
          const r = await api('/api/payments/' + curPay.id + '/simulate', {
            method: 'POST',
            body: { outcome: 'success' },
          });
          openOrderDetail(r.order.id, '支付成功');
        } catch (err) {
          b.disabled = false;
          toast(err.message, true);
        }
      }
    });

    if (paid && S.payPoll) {
      clearInterval(S.payPoll);
      S.payPoll = null;
    }
  };

  render();
  if (S.payPoll) clearInterval(S.payPoll);
  S.payPoll = setInterval(render, 2500);
}

/* ---------------------------- 订单 ---------------------------- */

async function loadOrders() {
  const r = await api('/api/orders');
  S.orders = r.orders;
  renderOrders();
}

function renderOrders() {
  const box = document.getElementById('ordersList');
  if (!S.orders.length) {
    box.innerHTML = `<div class="card"><div class="empty"><div class="ico"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/></svg></div><p>还没有订单。回工作台下一单试试。</p></div></div>`;
    return;
  }
  box.innerHTML = S.orders
    .map((o) => {
      const st = STATUS[o.status] || { t: o.status, c: 'gray' };
      const it = o.items[0];
      return `<button type="button" class="ord" data-id="${o.id}" aria-label="查看订单 ${esc(o.no)} ${esc(st.t)}">
      <div class="ord-main">
        <div class="ord-no">${esc(o.no)} · ${ts(o.created_at)}${o.source === 'task' ? ' · 周期任务' : ''}</div>
        <div class="ord-name">${esc(it.name)}</div>
        <div class="ord-sub">${esc(it.supplier.name)} · ${it.billable_qty} ${esc(it.base_unit)}${o.demo_delivery && o.paid_at ? ' · 交付进度演示加速' : ''}</div>
      </div>
      <div class="ord-right">
        <div class="ord-amt"><i>¥</i>${money(o.total)}</div>
        <div style="margin-top:5px"><span class="pill ${st.c}">${st.t}</span></div>
      </div>
    </button>`;
    })
    .join('');

  box.querySelectorAll('.ord').forEach((el) => {
    el.addEventListener('click', () => openOrderDetail(el.dataset.id));
  });
}

async function openOrderDetail(orderId, flash) {
  S.currentOrderId = orderId;
  closeModal();
  const epoch = modalEpoch;
  document.getElementById('modalRoot').innerHTML = `<div class="modal-mask"><div class="modal"><div class="modal-head"><h3>采购订单详情</h3><button class="x-btn" aria-label="关闭订单详情">×</button></div><div class="modal-body">${skeletonHTML('正在加载订单详情…')}<button class="ghost-btn retry-order" hidden>重试</button></div></div></div>`;
  document.querySelector('#modalRoot .x-btn').onclick = closeModal;
  document.querySelector('#modalRoot .retry-order').onclick = () => openOrderDetail(orderId, flash);
  let lastDetailKey = '';

  const render = async () => {
    const r = await api('/api/orders/' + orderId);
    if (epoch !== modalEpoch) return null;
    const o = r.order;
    const pay = r.payment;
    const detailKey = JSON.stringify([o.status, o.timeline, pay && pay.status]);
    if (detailKey === lastDetailKey && document.querySelector('.modal.wide')) return o;
    lastDetailKey = detailKey;
    const st = STATUS[o.status] || { t: o.status, c: 'gray' };
    const it = o.items[0];

    const tl = orderTimelineHTML(o);

    const unknown = o.status === 'payment_unknown';

    document.getElementById('modalRoot').innerHTML = `<div class="modal-mask">
      <div class="modal wide">
        <div class="modal-head">
          <div>
            <h3>${esc(o.no)} <span class="pill ${st.c}" style="vertical-align:middle;margin-left:4px">${st.t}</span></h3>
            <p>${esc(it.name)} · ${esc(it.supplier.name)}</p>
          </div>
          <button class="x-btn" data-act="close" aria-label="关闭弹窗">×</button>
        </div>
        <div class="modal-body">
          ${o.task_id ? `<button class="link-btn" data-source-task="${esc(o.task_id)}">查看来源周期任务</button>` : ''}
          ${flash && !unknown ? `<div class="warn-box info" style="margin-top:0;margin-bottom:12px">${esc(flash)}</div>` : ''}
          ${unknown ? `<div class="warn-box" style="margin-top:0;margin-bottom:12px"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 10 18H2zM12 9v5m0 3v.1"/></svg><span>支付结果未确认，正在向支付宝查询。为避免重复付款，请勿再次支付。</span></div>` : ''}

          ${orderSheetHTML(o)}
          ${orderPaymentHTML(o,pay)}
          ${tl}
        </div>
        <div class="modal-foot">
          ${o.status === 'awaiting_confirm' ? `<button class="btn primary" data-act="goPay">核对订单，前往付款</button>` : ''}
          ${o.status === 'awaiting_payment' && pay ? `<button class="btn primary" data-act="resumePay">继续付款或查询结果</button>` : ''}
          <button class="btn secondary" data-act="close">关闭</button>
        </div>
      </div>
    </div>`;

    document.querySelector('.modal-mask').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'close') return closeModal();
      if (b.dataset.act === 'goPay') openConfirmModal(o);
      if (b.dataset.act === 'resumePay') openCashier(o,pay);
    });

    return o;
  };

  if (!await render() || epoch !== modalEpoch) return;

  // 交付进度轮询
  S.orderPoll = setInterval(async () => {
    if (epoch !== modalEpoch || !S.currentOrderId || !document.querySelector('.modal-mask')) {
      clearInterval(S.orderPoll);
      S.orderPoll = null;
      return;
    }
    try {
      const r = await api('/api/orders/' + orderId);
      if (['delivered', 'cancelled', 'awaiting_confirm', 'payment_unknown'].includes(r.order.status)) {
        clearInterval(S.orderPoll);
        S.orderPoll = null;
      }
      await render();
    } catch (e) {}
  }, 3000);
}

/* ---------------------------- 任务 ---------------------------- */

async function loadTasks() {
  const r = await api('/api/tasks');
  S.tasks = r.tasks;
  renderTasks();
}

function renderTasks() {
  const box = document.getElementById('tasksList');
  if (!S.tasks.length) {
    box.innerHTML = `<div class="card"><div class="empty"><div class="ico"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/></svg></div><p>还没有周期任务。<br>在工作台说「以后每周五下午三点买五百个打包盒」即可创建。</p></div></div>`;
    return;
  }
  box.innerHTML = S.tasks
    .map((t) => {
      const isDraft = t.status === 'draft';
      const unmatched = isDraft && !t.sku_id;
      const st = unmatched ? { t: '商品待匹配', c: 'amber' } : STATUS[t.status] || { t: t.status, c: 'gray' };
      const runs = (t.runs || []).slice(-3).reverse();
      const spec = t.spec_text ? ` · ${esc(t.spec_text)}` : '';
      return `<div class="card${isDraft ? ' task-draft' : ''}" id="task-${esc(t.id)}">
      <div class="card-head">
        <div class="card-title">${esc(t.title)}</div>
        <span class="pill ${st.c}">${st.t}</span>
      </div>
      <div class="card-body">
        <dl class="kv-grid">
          <div class="kv"><dt>商品型号</dt><dd>${esc(t.item_name || '待匹配商品型号')}${spec}</dd></div>
          <div class="kv"><dt>每次数量</dt><dd>${t.qty ? t.qty + ' ' + esc(t.qty_unit || '个') : '待补充'}</dd></div>
          <div class="kv"><dt>执行规则</dt><dd>${esc(t.rule.label || '')}</dd></div>
          <div class="kv"><dt>${isDraft ? '下次执行' : t.status === 'active' ? '下次执行' : '原定执行'}</dt><dd>${isDraft ? '确认后计算' : ts(t.next_run_at)}</dd></div>
          <div class="kv"><dt>单次上限</dt><dd>${t.budget == null ? '不限' : '¥' + money(t.budget)}</dd></div>
          ${t.demand_text ? `<div class="kv" style="grid-column:1/-1"><dt>需求原文</dt><dd>${esc(t.demand_text)}</dd></div>` : ''}
          <div class="kv" style="grid-column:1/-1"><dt>${isDraft ? '状态' : '执行方式'}</dt><dd>${
            unmatched
              ? '需求已保存；补一个商品型号后即可生效'
              : isDraft
              ? '等待确认，确认后才会到点生成订单'
              : '到点生成待确认订单'
          }</dd></div>
        </dl>
        ${runs.length ? `<div style="margin-top:12px;font-size:var(--font-size-12);color:var(--color-text-muted);font-weight:var(--font-weight-semibold)">执行记录</div>
        <div style="margin-top:5px;display:flex;flex-direction:column;gap:4px">
          ${runs
            .map(
              (r) =>
                `<div style="font-size:var(--font-size-12);color:var(--color-text-secondary)">${ts(r.at)} · ${
                  r.order_id ? `<a href="javascript:void(0)" data-order="${r.order_id}" style="color:var(--color-action);text-decoration:none">已生成订单</a>` : '<span style="color:var(--color-danger)">' + esc(r.reason) + '</span>'
                }</div>`
            )
            .join('')}
        </div>` : ''}
        <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
          ${
            isDraft
              ? `${t.sku_id ? `<button class="ghost-btn" data-act="confirmTask" data-id="${t.id}">确认生效</button>` : `<button class="ghost-btn" data-act="goChat" data-id="${t.id}">补商品型号</button>`}
                 <button class="ghost-btn" data-act="goChat" data-id="${t.id}">去对话补充</button>
                 <button class="ghost-btn" data-act="cancel" data-id="${t.id}" style="color:var(--color-danger)">删除需求</button>`
              : `${t.status !== 'cancelled' ? `<button class="ghost-btn" data-act="run" data-id="${t.id}">立即执行</button>` : ''}
                 ${t.status === 'active' ? `<button class="ghost-btn" data-act="pause" data-id="${t.id}">暂停</button>` : ''}
                 ${t.status === 'paused' ? `<button class="ghost-btn" data-act="resume" data-id="${t.id}">恢复</button>` : ''}
                 ${t.status !== 'cancelled' ? `<button class="ghost-btn" data-act="cancel" data-id="${t.id}" style="color:var(--color-danger)">取消任务</button>` : ''}
                 <button class="ghost-btn" data-act="editBudget" data-id="${t.id}">改单次上限</button>`
          }
        </div>
      </div>
    </div>`;
    })
    .join('');

  box.querySelectorAll('[data-order]').forEach((a) =>
    a.addEventListener('click', () => openOrderDetail(a.dataset.order))
  );
  box.querySelectorAll('[data-act]').forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.id;
      const act = b.dataset.act;
      try {
        if (act === 'editBudget') {
          const v = prompt('新的单次上限（元），留空表示不限：');
          if (v === null) return;
          const budget = v.trim() === '' ? null : Number(v);
          if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return toast('单次上限必须是非负数', true);
          await api('/api/tasks/' + id, { method: 'PATCH', body: { budget } });
          toast('已更新单次上限');
        } else if (act === 'confirmTask') {
          // 用同一条需求记录升级，不另建一条
          const t = S.tasks.find((x) => x.id === id);
          if (!t) return;
          const r = await api('/api/tasks', {
            method: 'POST',
            body: { session_id: S.session_id, task: { record_id: id, sku_id: t.sku_id, qty: t.qty, qty_unit: t.qty_unit, budget: t.budget, rule: t.rule } },
          });
          toast(r.task ? '周期任务已生效' : '已确认');
          if (S.taskDraft && S.taskDraft.record_id === id) S.taskDraft = null;
        } else if (act === 'goChat') {
          switchView('work');
          setWorkspacePanel('chat');
          const input = document.getElementById('chatInput');
          input.focus();
          toast('补一句品类，比如「打包盒」或「一次性手套」');
          return;
        } else {
          const r = await api('/api/tasks/' + id, { method: 'PATCH', body: { action: act } });
          if (act === 'run') {
            toast('已生成待确认订单 ' + r.order.no);
            loadOrders();
          } else {
            toast({ pause: '任务已暂停', resume: '任务已恢复', cancel: '任务已取消' }[act]);
          }
        }
        loadTasks();
      } catch (e) {
        toast(e.message || '操作失败', true);
        loadTasks();
      }
    })
  );
}

/* ---------------------------- 记忆 ---------------------------- */

async function loadMemory() {
  S.memory = await api('/api/memory');
  renderMemory();
}

function renderMemory() {
  const m = S.memory;
  const box = document.getElementById('memoryBody');
  if (!m) return;

  if (!m.items.length && !m.suppliers.length) {
    box.innerHTML = `<div class="card"><div class="empty"><div class="ico"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/></svg></div><p>还没有采购记忆。<br>完成一笔支付后，商品和供应商会自动记下来。</p></div></div>`;
    return;
  }

  box.innerHTML = `
  <div class="card" style="margin-bottom:12px">
    <div class="card-head">
      <div class="card-title">常用收货信息</div>
      ${S.prefEdit ? '' : '<button class="link-btn" data-act="editPrefs">修改</button>'}
    </div>
    <div class="card-body">
      ${
        S.prefEdit
          ? `<div class="edit-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
              <div class="field" style="grid-column:1/-1"><label>收货地址</label>
                <input id="pfAddr" type="text" value="${esc(m.prefs.address)}" /></div>
              <div class="field"><label>联系人</label>
                <input id="pfContact" type="text" value="${esc(m.prefs.contact)}" /></div>
              <div class="field" style="display:flex;align-items:flex-end;gap:8px">
                <button class="btn primary" style="padding:9px" data-act="savePrefs">保存</button>
                <button class="btn secondary" style="padding:9px" data-act="cancelPrefs">取消</button>
              </div>
            </div>`
          : `<dl class="kv-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))">
              <div class="kv" style="grid-column:1/-1"><dt>地址</dt><dd>${esc(m.prefs.address)}</dd></div>
              <div class="kv"><dt>联系人</dt><dd>${esc(m.prefs.contact)}</dd></div>
              <div class="kv"><dt>累计完成采购</dt><dd>${m.orders_count} 笔</dd></div>
            </dl>`
      }
    </div>
  </div>

  <div class="card" style="margin-bottom:12px">
    <div class="card-head"><div class="card-title">买过的商品</div><span class="card-hint">${m.items.length} 项</span></div>
    <div class="card-body">
      ${m.items
        .map(
          (i) => `<div class="mrow">
        <div style="flex:1;min-width:0">
          <div style="font-size:var(--font-size-14);font-weight:var(--font-weight-semibold)">${esc(i.name)}</div>
          <div style="font-size:var(--font-size-12);color:var(--color-text-muted);margin-top:3px">${esc(i.spec_text)} · ${esc(i.supplier_name)}</div>
          <div style="font-size:var(--font-size-12);color:var(--color-text-muted);margin-top:2px">上次买 ${i.last_qty} 个 · ${esc(i.last_order_no || '')} · 买过 ${i.times} 次</div>
        </div>
        <div style="text-align:right">
          <div class="num" style="font-size:var(--font-size-12);font-weight:var(--font-weight-semibold)">¥${money(i.last_price * 1000)}<span style="font-size:var(--font-size-12);color:var(--color-text-muted);font-weight:var(--font-weight-regular)">/千${esc(i.base_unit || '个')}</span></div>
          <button class="link-btn" data-source-order="${esc(i.last_order_id || '')}">查看来源订单</button><button class="link-btn" data-del-sku="${i.sku_id}" style="margin-top:4px;color:var(--color-danger)">删除记忆</button>
        </div>
      </div>`
        )
        .join('')}
    </div>
  </div>

  <div class="card">
    <div class="card-head"><div class="card-title">合作过的供应商</div><span class="card-hint">${m.suppliers.length} 家</span></div>
    <div class="card-body">
      ${m.suppliers
        .map(
          (s) => `<div class="mrow">
        <div style="flex:1">
          <div style="font-size:var(--font-size-14);font-weight:var(--font-weight-semibold)">${esc(s.name)}</div>
          <div style="font-size:var(--font-size-12);color:var(--color-text-muted);margin-top:3px">${esc(s.city)} · 合作 ${s.orders} 单</div>
        </div>
        <div style="text-align:right">
          <div class="num" style="font-size:var(--font-size-12);font-weight:var(--font-weight-semibold)">¥${money(s.amount)}</div>
          <button class="link-btn" data-source-order="${esc(s.last_order_id || '')}">查看最近订单</button><button class="link-btn" data-del-sup="${s.id}" style="margin-top:4px;color:var(--color-danger)">删除记忆</button>
        </div>
      </div>`
        )
        .join('')}
    </div>
  </div>`;

  box.querySelectorAll('[data-del-sku]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api('/api/memory/sku/' + b.dataset.delSku, { method: 'DELETE' });
      toast('已从记忆中删除');
      loadMemory();
    })
  );
  box.querySelectorAll('[data-del-sup]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api('/api/memory/supplier/' + b.dataset.delSup, { method: 'DELETE' });
      toast('已从记忆中删除');
      loadMemory();
    })
  );

  box.querySelectorAll('[data-act]').forEach((b) =>
    b.addEventListener('click', async () => {
      const act = b.dataset.act;
      if (act === 'editPrefs') {
        S.prefEdit = true;
        renderMemory();
      } else if (act === 'cancelPrefs') {
        S.prefEdit = false;
        renderMemory();
      } else if (act === 'savePrefs') {
        const address = document.getElementById('pfAddr').value.trim();
        const contact = document.getElementById('pfContact').value.trim();
        if (!address) return toast('地址不能为空', true);
        await api('/api/memory/prefs', { method: 'POST', body: { address, contact } });
        S.prefs = { ...S.prefs, address, contact };
        S.prefEdit = false;
        toast('收货信息已保存');
        loadMemory();
      }
    })
  );
}

/* ---------------------------- go ---------------------------- */

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

// ui-enhancements.js starts the app after all renderers and handlers are installed.
