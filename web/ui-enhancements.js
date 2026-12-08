'use strict';

function showModalError(message) {
  const body=document.querySelector('#modalRoot .modal-body');
  if (!body) return;
  let error=body.querySelector('.modal-error');
  if (!error) {
    error=document.createElement('p');error.className='inline-error modal-error';error.setAttribute('role','alert');
    body.prepend(error);
  }
  error.textContent=message;
  error.tabIndex=-1;error.focus();
}

function showConditionError(message,fieldId) {
  document.querySelector('.condition-edit-error')?.remove();
  document.querySelectorAll('.requirement-editor [aria-invalid]').forEach(x=>{x.removeAttribute('aria-invalid');x.removeAttribute('aria-describedby');});
  const error=document.createElement('p');error.id='conditionValidation';error.className='inline-error condition-edit-error';error.setAttribute('role','alert');error.textContent=message;
  document.querySelector('.edit-grid').after(error);
  const field=document.getElementById(fieldId);field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',error.id);field.focus();
}

function localDateValue(value) {
  if (!value) return '';
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function matchesConstraints(c, d) {
  return c.constraints ? c.constraints.eligible : c.stock_ok && (d.budget == null || c.total <= d.budget) && (!d.deadline || new Date(c.eta).getTime() <= d.deadline);
}

function recommendationCard(d) { return coreRecommendation(d); }
function executionCard() { return coreExecution(); }

function setWorkspacePanel(panel) {
  panel = panel === 'plan' ? 'plan' : 'chat';
  sessionStorage.setItem('procure.panel',panel);
  document.getElementById('view-work').dataset.panel = panel;
  document.querySelectorAll('.workspace-switch button[data-panel]').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.panel === panel)));
}
document.querySelectorAll('.workspace-switch button[data-panel]').forEach(b=>b.addEventListener('click',()=>setWorkspacePanel(b.dataset.panel)));
setWorkspacePanel(sessionStorage.getItem('procure.panel') || 'chat');
document.getElementById('retryChat').addEventListener('click', ()=>S.session_id ? send(S.failedMessageId) : location.reload());
document.getElementById('collapseNav').addEventListener('click', (e)=>{
  const collapsed = document.querySelector('.app').classList.toggle('nav-collapsed');
  e.currentTarget.setAttribute('aria-expanded',String(!collapsed));
  e.currentTarget.textContent = collapsed ? '展开导航' : '收起导航';
});

// Keep data screens addressable and restore the active view on refresh/back.
const originalSwitchView = switchView;
switchView = function(name) {
  if (!['work','supply','orders','tasks','memory'].includes(name)) name = 'work';
  if (document.getElementById('modalRoot').hasChildNodes()) closeModal();
  if (location.hash !== '#' + name) history.pushState({},'', '#' + name);
  document.querySelector('.app').dataset.view=name;
  document.querySelector('.workspace-switch').hidden = name !== 'work';
  return originalSwitchView(name);
};
function restoreRoute() {
  const [route, orderId] = location.hash.slice(1).split('/');
  const name = route || 'work';
  document.querySelector('.app').dataset.view=name;
  if (!orderId && document.getElementById('modalRoot').hasChildNodes()) closeModal();
  originalSwitchView(['work','supply','orders','tasks','memory'].includes(name) ? name : 'work');
  document.querySelector('.workspace-switch').hidden = name !== 'work';
  if (name === 'orders' && orderId && /^[\w-]+$/.test(orderId)) openOrderDetail(orderId).catch(e=>toast(e.message,true));
}
window.addEventListener('popstate', restoreRoute);

// Initial boot is already waiting for bootstrap; route after it has bound a session.
function onReady() {
  restoreRoute();
  refreshCounts();
  // 上一次停在"查看方案"时会把面板状态写进 sessionStorage。若本次根本没有方案
  // （空态），恢复成"查看方案"会让对话列在窄屏整列隐藏，看起来像"发出去的消息没了"。
  // 因此空态一律回到对话栏。
  const work = document.getElementById('view-work');
  if (sessionStorage.getItem('procure.panel') === 'plan' && work && work.classList.contains('is-empty')) {
    setWorkspacePanel('chat');
  }
}
document.addEventListener('procure-ready', onReady, {once:true});
if (S.session_id) queueMicrotask(onReady);

async function refreshCounts() {
  try {
    const [orders,tasks] = await Promise.all([api('/api/orders'),api('/api/tasks')]);
    S.orders = orders.orders;
    S.tasks = tasks.tasks;
    syncRepeatEntry();
    for (const [name,count] of [['orders',S.orders.filter(o=>['awaiting_confirm','awaiting_payment','payment_unknown'].includes(o.status)).length],['tasks',S.tasks.filter(t=>t.status==='active'||t.status==='draft').length]]) {
      const button = document.querySelector(`.tab[data-view="${name}"]`);
      const badge = button.querySelector('.nav-count');
      badge.hidden = count === 0;
      if (badge.textContent !== String(count)) badge.textContent = String(count);
    }
  } catch (_) { /* Page loaders expose retry; optional badges never block navigation. */ }
}

function syncRepeatEntry() {
  if (document.getElementById('entryControls') && !document.getElementById('entryControls').hidden) renderEntryControls();
}

const baseRenderMain=renderMain;
renderMain=function(scrollTop) {baseRenderMain(scrollTop);syncRepeatEntry();syncComposerState();};

const listDefinitions = [
  ['loadOrders','ordersList','/api/orders',r=>{S.orders=r.orders;renderOrders();}],
  ['loadTasks','tasksList','/api/tasks',r=>{S.tasks=r.tasks;renderTasks();}],
  ['loadMemory','memoryBody','/api/memory',r=>{S.memory=r;renderMemory();}],
];
function listLoader(id,path,render) {
  let request = 0;
  return async function load() {
    const current = ++request;
    const box = document.getElementById(id);
    const retained=!!box.dataset.loaded;
    box.setAttribute('aria-busy','true');
    if (!retained) box.innerHTML = '<div class="card list-status">'+skeletonHTML('正在加载，请稍候…')+'</div>';
    else {
      box.querySelector('.list-load-error')?.remove();
      let note=box.querySelector('.updated-at');
      if(!note){note=document.createElement('p');note.className='updated-at';box.prepend(note);}
      note.textContent='正在刷新，以下为上次结果…';note.setAttribute('role','status');
    }
    try {
      const result = await api(path);
      if (current !== request) return;
      const focus=captureControlFocus(document.activeElement);
      render(result);box.dataset.loaded='true';
      box.insertAdjacentHTML('afterbegin',`<p class="updated-at">更新于 ${esc(new Date().toLocaleTimeString('zh-CN'))}</p>`);
      decorateEmptyStates();
      if(focus) restoreControlFocus(focus);
      refreshCounts();
    } catch (e) {
      if (current !== request) return;
      const failure=`<div class="card list-status list-load-error" role="alert"><p>加载失败：${esc(e.message)}${retained?'。以下保留上次结果，尚未更新。':''}</p><button class="ghost-btn retry-list">重试</button></div>`;
      if(retained) box.insertAdjacentHTML('afterbegin',failure);else box.innerHTML=failure;
      box.querySelector('.retry-list').addEventListener('click',load);
    } finally { if (current === request) box.setAttribute('aria-busy','false'); }
  };
}
loadOrders = listLoader(...listDefinitions[0].slice(1));
loadTasks = listLoader(...listDefinitions[1].slice(1));
loadMemory = listLoader(...listDefinitions[2].slice(1));

function emptyIcon() {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/></svg>';
}
function decorateEmptyStates() {
  for (const [id,label,text] of [['ordersList','开始采购','买点打包盒'],['tasksList','创建周期采购任务',QUICK[2].text],['memoryBody','完成首次采购，建立记忆','买点打包盒']]) {
    const empty = document.querySelector(`#${id} .empty`);
    if (!empty || empty.querySelector('button')) continue;
    empty.querySelector('.ico').innerHTML = emptyIcon();
    const button = document.createElement('button');
    button.className='btn primary';button.textContent=label;
    button.addEventListener('click',()=>{switchView('work');setWorkspacePanel('chat');document.getElementById('chatInput').value=text;document.getElementById('chatInput').focus();});
    empty.appendChild(button);
  }
}

const originalRenderOrders = renderOrders;
renderOrders = function() {
  const all=S.orders;
  const filter=S.orderFilter || 'all';
  S.orders=filter==='all' ? all : all.filter(o=>o.status===filter);
  originalRenderOrders();S.orders=all;
  const box=document.getElementById('ordersList');
  if (filter !== 'all' && !all.some(o=>o.status===filter)) {
    box.innerHTML='<div class="card list-status"><p>没有符合当前状态的订单。</p><button class="ghost-btn clear-filter">查看全部订单</button></div>';
    box.querySelector('button').onclick=()=>{S.orderFilter='all';renderOrders();decorateEmptyStates();};
  }
  box.insertAdjacentHTML('afterbegin',`<label class="order-filter">订单状态 <select id="orderFilter"><option value="all">全部</option>${Object.entries(STATUS).filter(([key])=>!['active','paused'].includes(key)).map(([key,v])=>`<option value="${key}" ${filter===key?'selected':''}>${esc(v.t)}</option>`).join('')}</select></label>`);
  box.querySelector('select').addEventListener('change',e=>{S.orderFilter=e.target.value;renderOrders();decorateEmptyStates();});
};

// Dialog semantics and focus management also apply to dynamically rendered cashiers.
function captureControlFocus(element) {
  if(!element||element===document.body||element.closest('#modalRoot'))return null;
  const attrs=[...element.attributes].filter(a=>a.name.startsWith('data-'));
  return {element,id:element.id,attrs:attrs.map(a=>[a.name,a.value]),text:element.textContent.trim(),tag:element.tagName};
}
function restoreControlFocus(saved) {
  if(!saved||document.querySelector('#modalRoot .modal'))return;
  let target=saved.element?.isConnected?saved.element:null;
  if(!target&&saved.id)target=document.getElementById(saved.id);
  if(!target&&saved.attrs.length){
    const selector=saved.tag+saved.attrs.map(([k,v])=>`[${k}="${CSS.escape(v)}"]`).join('');
    target=document.querySelector(selector);
    const taskId=saved.attrs.find(([k])=>k==='data-id')?.[1];
    if(!target&&taskId&&saved.attrs.some(([k])=>k==='data-task-action'))target=document.querySelector(`[data-task-action="edit"][data-id="${CSS.escape(taskId)}"]`);
  }
  if(!target&&saved.text)target=[...document.querySelectorAll('button,a,summary')].find(x=>x.textContent.trim()===saved.text&&x.getClientRects().length);
  if(!target?.getClientRects().length||target.disabled)target=document.getElementById('top');
  target.focus({preventScroll:true});
}
let dialogReturnFocus = null;
let dialogOpen = false;
const modalRoot=document.getElementById('modalRoot');
let lastOutsideFocus=null;
document.addEventListener('focusin',e=>{if(!dialogOpen&&!e.target.closest('#modalRoot'))lastOutsideFocus=captureControlFocus(e.target);});
new MutationObserver(()=>{
  const modal=modalRoot.querySelector('.modal');
  if (!modal) {
    if (dialogOpen) {
      document.querySelector('.app').inert=false;
      restoreControlFocus(dialogReturnFocus);
    }
    dialogOpen=false;return;
  }
  modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');
  modal.setAttribute('aria-label', modal.querySelector('h3')?.textContent || '采购支付详情');modal.tabIndex=-1;
  const activeInside = modal.contains(document.activeElement);
  if (!dialogOpen) {
    dialogReturnFocus=captureControlFocus(document.activeElement)||lastOutsideFocus;dialogOpen=true;document.querySelector('.app').inert=true;modal.focus();
  } else if (!activeInside && document.activeElement===document.body) modal.focus();
  modal.querySelectorAll('.x-btn').forEach(b=>b.setAttribute('aria-label','关闭弹窗'));
}).observe(modalRoot,{childList:true});
document.addEventListener('keydown', e=>{
  if (e.key!=='Tab' || !dialogOpen) return;
  const modal=modalRoot.querySelector('.modal');
  const controls=[...modal.querySelectorAll('button,a[href],input,select,textarea,summary,[tabindex="0"]')].filter(x=>x.getClientRects().length&&!x.disabled&&!x.closest('[inert]')&&x.tabIndex>=0);
  const first=controls[0],last=controls.at(-1);
  if (!first) {e.preventDefault();modal.focus();}
  else if (e.shiftKey && (document.activeElement===first || document.activeElement===modal)) {e.preventDefault();last.focus();}
  else if (!e.shiftKey && (document.activeElement===last || document.activeElement===modal)) {e.preventDefault();first.focus();}
});

document.getElementById('capabilityInfo').addEventListener('click',()=>{
  modalRoot.innerHTML=`<div class="modal-mask"><div class="modal"><div class="modal-head"><h3>运行环境与记录</h3><button class="x-btn" id="closeCapabilities" aria-label="关闭弹窗">×</button></div><div class="modal-body"><p>${esc(modelConnectionText())}</p>${paymentEnvironmentHTML()}<p>报价来源标在每个方案旁；执行记录在采购结果下方。模型只识别条件，报价、库存和支付以各自返回记录为准。</p><p class="muted">商品与本地交付记录含演示数据。真实用户反馈、付费数据与效率统计均待补充。</p></div><div class="modal-foot"><button class="btn primary" id="doneCapabilities">关闭</button></div></div></div>`;
  document.getElementById('closeCapabilities').onclick=closeModal;
  document.getElementById('doneCapabilities').onclick=closeModal;
});
document.getElementById('mobileCapabilityInfo').addEventListener('click',()=>document.getElementById('capabilityInfo').click());

let openingOrder = false;
let orderReturnRoute = '#orders';
const baseOpenOrderDetail = openOrderDetail;
openOrderDetail = async function(orderId,flash) {
  openingOrder=true;
  let pending;
  try {
    if (!location.hash.startsWith('#orders/')) orderReturnRoute = location.hash || '#work';
    if (location.hash !== '#orders/'+orderId) history.pushState({},'', '#orders/'+orderId);
    pending=baseOpenOrderDetail(orderId,flash);
  } finally {openingOrder=false;}
  const epoch=modalEpoch;
  try {await pending;}
  catch(error) {
    if (epoch !== modalEpoch) return;
    showModalError('订单详情加载失败，请检查连接后重试。');
    const retry=document.querySelector('.retry-order');
    if (retry) retry.hidden=false;
  }
};
const baseCloseModal = closeModal;
closeModal = function() {
  const wasOpen=modalRoot.hasChildNodes();
  baseCloseModal();
  if (!openingOrder && location.hash.startsWith('#orders/')) history.replaceState({},'', orderReturnRoute);
  if (wasOpen && !openingOrder && document.getElementById('view-orders').classList.contains('active')) loadOrders();
  if (wasOpen) refreshCounts();
};
document.addEventListener('click', async e=>{
  const orderButton=e.target.closest('[data-source-order]');
  const taskButton=e.target.closest('[data-source-task]');
  if (orderButton?.dataset.sourceOrder) {
    try {await openOrderDetail(orderButton.dataset.sourceOrder);} catch(error) {toast(error.message,true);}
  }
  if (taskButton) {
    const taskId=taskButton.dataset.sourceTask;
    S.taskBackOrderId=S.currentOrderId;
    closeModal();await switchView('tasks');
    const card=document.getElementById('task-'+taskId);
    if (card) {card.tabIndex=-1;card.focus();card.scrollIntoView({block:'nearest'});}
  }
});


function renderUnderstandingStatus() {
  renderConnectionStatus();
}

boot();
