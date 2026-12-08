'use strict';

// Presentation and existing endpoint wiring only. The server owns prices and transitions.
const taskFeedback=new Map(), taskForms=new Map(), taskBusy=new Set();
const memorySections={items:true,suppliers:true,shipping:true};
const numberText=n=>Number(n||0).toLocaleString('zh-CN');
function pill(status) {const st=STATUS[status]||{t:status,c:'gray'};return `<span class="pill ${st.c}">${esc(st.t)}</span>`;}
function emptyPage(text,action,label) {return `<div class="card"><div class="empty"><div class="ico">${emptyIcon()}</div><p>${text}</p><button class="btn primary" data-page-action="${action}">${label}</button></div></div>`;}

function orderChecksHTML(order,checked=order.constraint_check) {
  return `<dl class="validation-facts purchase-checks">${[['budget','预算'],['deadline','交期'],['stock','库存']].map(([key,label])=>{
    const check=checked?.checks?.find(c=>c.key===key);
    const state=check?(check.ok?'通过':'未通过'):'待复核';
    const detail=!check?'旧订单未保存此项结果，确认时由服务端复核。':!check.ok?check.reason:key==='budget'?(order.budget==null?'未设置预算上限':`含运费 ¥${money(order.total)} / 上限 ¥${money(order.budget)}`):key==='deadline'?(order.deadline?`预计 ${order.items[0].eta_text}，截止 ${tsFull(order.deadline)}`:'未设置到货截止时间'):`实购 ${numberText(order.items[0].billable_qty)}${order.items[0].base_unit}，建单时已核验库存`;
    return `<div><dt>${label}<span class="pill ${check?(check.ok?'green':'red'):'gray'}">${state}</span></dt><dd>${esc(detail)}</dd></div>`;
  }).join('')}</dl>`;
}
function orderSheetHTML(o,checked=o.constraint_check) {
  const it=o.items[0];
  return `<div class="purchase-sheet">
  <section class="sheet-section" aria-label="商品规格"><h4>商品规格</h4><strong>${esc(it.name)}</strong><p>${esc(it.spec_text)}</p><dl class="kv-grid"><div class="kv"><dt>实购数量</dt><dd class="num">${numberText(it.billable_qty)} ${esc(it.base_unit)} ${esc(it.packs_text||'')}</dd></div><div class="kv"><dt>供应商</dt><dd>${esc(it.supplier.name)}</dd></div><div class="kv"><dt>预计到货</dt><dd>${esc(it.eta_text)}</dd></div></dl>${(o.warnings||[]).map(w=>`<p class="warn-box">${esc(w)}</p>`).join('')}</section>
  <section class="sheet-section" aria-label="收货信息"><h4>收货信息</h4><dl class="kv-grid"><div class="kv span-all"><dt>收货地址</dt><dd>${esc(o.address||'未提供')}</dd></div><div class="kv"><dt>联系人</dt><dd>${esc(o.contact||'未提供')}</dd></div></dl></section>
  <section class="sheet-section" aria-label="费用明细"><h4>费用明细</h4>${quoteSourceHTML(it,"order.items[0]")}<div class="dl"><div class="dl-row"><span>货款</span><span class="num">¥${money(o.goods_amount)}</span></div><div class="dl-row"><span>运费</span><span class="num">¥${money(o.freight)}</span></div><div class="dl-row total"><strong>含运费总额</strong><b class="num">¥${money(o.total)}</b></div></div></section>
  <section class="sheet-section" aria-label="条件校验结果"><h4>条件校验结果</h4>${orderChecksHTML(o,checked)}<p class="muted">以上为建单或最近一次复核记录；确认时将再次核验报价与条件。</p></section></div>`;
}
function orderTimelineHTML(o) {
  return `<section class="execution order-timeline" aria-label="订单状态时间线"><h3>订单状态记录</h3>${o.demo_delivery&&o.paid_at?'<p class="muted">以下来自订单记录；供应商及物流节点为本地演示加速数据。</p>':''}<ol>${o.timeline.slice().sort((a,b)=>a.at-b.at).map(t=>`<li><strong>${esc(t.text)}</strong><time datetime="${esc(new Date(t.at).toISOString())}">${tsFull(t.at)}</time><span>${esc(t.who||'系统')}</span></li>`).join('')}</ol></section>`;
}
function orderPaymentHTML(o,pay) {return `<details class="secondary-disclosure"><summary>支付与关联信息</summary><dl class="kv-grid"><div class="kv"><dt>订单来源</dt><dd>${o.task_id?'周期任务':'采购对话'}</dd></div><div class="kv"><dt>支付环境</dt><dd>${esc(S.provider.is_real?'支付宝':S.provider.is_sandbox?'支付宝沙箱':'本地演示')}</dd></div>${pay?`<div class="kv"><dt>支付状态</dt><dd>${esc(pay.status==='paid'?'已支付':pay.status==='unknown'?'结果待确认':pay.status==='closed'?'已关闭':pay.status==='refund_needed'?'待退款':'待支付')}</dd></div><div class="kv"><dt>支付单号</dt><dd>${esc(pay.id)}</dd></div>${pay.trade_no?`<div class="kv span-all"><dt>交易号</dt><dd>${esc(pay.trade_no)}</dd></div>`:''}`:'<div class="kv"><dt>支付状态</dt><dd>尚未生成支付单</dd></div>'}</dl></details>`;}
function modalConditionEditor(o) {
 const c=o.constraints||{},it=o.items[0];
 return `<section class="sheet-section" aria-label="在弹窗内修改采购条件"><h4>修改条件并重新询价</h4><p class="muted">原订单与历史记录保留。重新询价后选择方案，再核对新的待确认订单。</p><div class="edit-grid"><div class="field"><label for="sheetQty">采购数量（${esc(c.qty_unit||it.qty_unit||it.base_unit)}）</label><input id="sheetQty" name="quantity" inputmode="numeric" type="number" min="1" step="1" value="${esc(c.qty??it.want_qty_input??it.billable_qty)}"></div><div class="field"><label for="sheetBudget">含运费预算（元）</label><input id="sheetBudget" name="budget" inputmode="decimal" type="number" min="0" step="0.01" value="${o.budget??''}" placeholder="留空为不限"></div>${o.task_id?'<p class="muted span-all">来源任务没有独立到货截止字段，本次沿用既有任务能力。</p>':`<div class="field span-all"><label for="sheetDeadline">到货截止时间</label><input id="sheetDeadline" name="arrival-deadline" type="datetime-local" value="${localDateValue(o.deadline)}"></div>`}<div class="field span-all"><label for="sheetAddress">收货地址</label><input id="sheetAddress" name="shipping-address" autocomplete="shipping street-address" value="${esc(o.address)}"></div></div><div class="section-actions"><button class="btn secondary" data-sheet-action="requote">重新询价</button><button class="link-btn" data-sheet-action="hideEdit">收起修改</button></div><div id="sheetQuoteStatus" role="status"></div></section>`;
}
function renderPurchaseConfirmation(initialOrder) {
 closeModal();
 const epoch=modalEpoch;
 const ctx={order:initialOrder,editing:false,stale:initialOrder.status==='cancelled',error:'',quotes:null,session:initialOrder.session_id,busy:false,notice:''};
 const root=document.getElementById('modalRoot');
 function paint() {
  if(epoch!==modalEpoch)return;
  const o=ctx.order;
  root.innerHTML=`<div class="modal-mask"><div class="modal wide purchase-confirm"><div class="modal-head"><div><h3>核对采购单</h3><p>${esc(o.no)} ${pill(o.status)}</p></div><button class="x-btn" data-sheet-action="close" aria-label="关闭弹窗">×</button></div><div class="modal-body">
  ${ctx.error?`<div class="inline-error persistent-failure" role="alert"><strong>付款前复核未通过</strong><p>${esc(ctx.error)}</p><p>${ctx.stale?'这笔订单已失效，不会继续付款。可在此重新询价并核对新订单。':'当前没有确认成功。可直接重新复核，或修改条件后重新询价。'}</p><div class="section-actions">${ctx.stale?'':`<button class="btn secondary" data-sheet-action="confirm">重新复核</button>`}<button class="link-btn" data-sheet-action="edit">修改条件</button>${ctx.stale?'<button class="btn secondary" data-sheet-action="requote">重新询价</button>':''}</div></div>`:''}
  ${ctx.notice?`<p class="warn-box info" role="status">${esc(ctx.notice)}</p>`:''}
  ${ctx.editing?modalConditionEditor(ctx.editValues||o):''}
  ${ctx.quotes?`<section class="sheet-section" aria-label="重新询价结果"><h4>重新询价结果</h4>${o.task_id?'<p class="warn-box">本单来自周期任务。采用方案会同步本次数量、预算及地址到来源任务，后续执行也使用新条件；若原单仍待确认，会先取消原单。仅可沿用任务当前商品。</p>':'<p class="muted">新订单需再次确认；原订单的记录与状态保留。</p>'}${ctx.quotes.candidates.available.length?ctx.quotes.candidates.available.map((q,i)=>`<div class="quote-choice"><strong>${esc(q.supplier.name)} · ¥${money(q.total)}</strong><p>${esc(q.spec_text)}；实购 ${numberText(q.billable_qty)}${esc(q.base_unit)}；${esc(q.eta_text)}前到</p><button class="btn secondary" data-sheet-action="choose" data-index="${i}" ${o.task_id&&q.sku_id!==o.items[0].sku_id?'disabled':''}>${o.task_id?(q.sku_id===o.items[0].sku_id?'同步任务条件并核对这款':'其他商品需另建采购'):'采用并核对这款'}</button></div>`).join(''):'<p>当前没有满足条件的方案，请继续修改预算、数量或到货截止时间。</p>'}</section>`:''}
  ${ctx.quotes?'<h4>原订单记录（待采用新方案）</h4>':''}${orderSheetHTML(o,ctx.checks)}<p class="muted">${esc(S.provider.is_real?'当前为支付宝支付环境。':'当前为演示支付环境，不产生真实资金流。')}</p><div id="sheetCancelConfirm" class="warn-box" hidden><p>取消后本订单不能继续付款，记录仍会保留。之后采购需重新生成订单。</p><button class="btn secondary danger-action" data-sheet-action="cancelConfirmed">确认取消订单</button><button class="link-btn" data-sheet-action="keepOrder">保留订单</button></div></div><div class="modal-foot">${paymentEnvironmentHTML()}<p class="confirmation-consequence">该待确认订单已生成。点击确认将重新复核报价与条件并创建支付单，随后进入收银台；此处不会自动扣款，也不承诺锁价。</p><button class="btn primary" data-sheet-action="confirm" ${ctx.stale||ctx.editing||ctx.quotes?'disabled':''}>确认并生成支付单 · ¥${money(o.total)}</button><div class="secondary-actions"><button class="btn secondary" data-sheet-action="edit">修改条件</button><button class="link-btn" data-sheet-action="close">关闭，稍后处理</button>${o.status==='awaiting_confirm'?'<button class="link-btn danger-action" data-sheet-action="askCancel">取消订单</button>':''}</div></div></div></div>`;
 }
 paint();
 root.querySelector('.modal-mask').addEventListener('click',handle);
 function repaint(){paint();root.querySelector('.modal-mask')?.addEventListener('click',handle);}
 function busy(on,label) {ctx.busy=on;root.querySelectorAll('button,input').forEach(b=>b.disabled=on);if(!on){root.querySelectorAll('[data-sheet-action="confirm"]').forEach(b=>b.disabled=!!(ctx.stale||ctx.editing||ctx.quotes));root.querySelectorAll('[data-sheet-action="choose"]').forEach(b=>b.disabled=!!ctx.order.task_id&&ctx.quotes?.candidates.available[Number(b.dataset.index)]?.sku_id!==ctx.order.items[0].sku_id);}root.querySelector('.modal').setAttribute('aria-busy',String(on));let status=root.querySelector('#sheetRequestStatus');if(!status){status=document.createElement('div');status.id='sheetRequestStatus';root.querySelector('.modal-body').prepend(status);}status.innerHTML=on?skeletonHTML(label):'';}
 async function handle(e) {
  const b=e.target.closest('[data-sheet-action]');if(!b||ctx.busy)return;
  const act=b.dataset.sheetAction;
  if(act==='confirm'&&(ctx.stale||ctx.editing||ctx.quotes))return;
  if(act==='close')return closeModal();
  if(act==='askCancel'){root.querySelector('#sheetCancelConfirm').hidden=false;root.querySelector('[data-sheet-action="cancelConfirmed"]').focus();return;}
  if(act==='keepOrder'){root.querySelector('#sheetCancelConfirm').hidden=true;root.querySelector('[data-sheet-action="askCancel"]').focus();return;}
  if(act==='edit'){ctx.editing=true;repaint();root.querySelector('#sheetBudget').focus();return;}
  if(act==='hideEdit'){ctx.editing=false;repaint();root.querySelector('[data-sheet-action="edit"]').focus();return;}
  if(act==='requote') {
   let patch=ctx.order.constraints?{...ctx.order.constraints}:{qty:ctx.order.items[0].want_qty_input||ctx.order.items[0].billable_qty,qty_unit:ctx.order.items[0].qty_unit,budget:ctx.order.budget,deadline:ctx.order.deadline};
   patch.address_text=ctx.order.address;
   if(ctx.editing){patch={...patch,qty:Number(root.querySelector('#sheetQty').value),budget:root.querySelector('#sheetBudget').value===''?null:Number(root.querySelector('#sheetBudget').value),deadline:root.querySelector('#sheetDeadline')?.value||null,address_text:root.querySelector('#sheetAddress').value.trim()};}
   if(!Number.isInteger(patch.qty)||patch.qty<1||patch.budget!==null&&(!Number.isFinite(patch.budget)||patch.budget<0)){showModalError('数量须为正整数，预算须为非负数。所填内容已保留。');return;}
   busy(true,'正在按本次条件重新询价…');
   try {
    if(!ctx.session)ctx.session=(await api('/api/session',{method:'POST',body:{}})).session_id;
    const r=await api('/api/draft/edit',{method:'POST',body:{session_id:ctx.session,patch}});
    if(epoch!==modalEpoch)return;
    ctx.quotes=r.draft;ctx.notice='询价结果已返回。请选择合格方案，核对新订单后再次确认。';
    if(ctx.session===S.session_id){S.draft=r.draft;S.taskDraft=r.task_draft;S.messages.push(r.message);S.trace=r.trace;S.elapsed=r.elapsed_ms;S.evidenceOrigin='POST /api/draft/edit';renderChat();renderMain();}
    // Keep the populated editor in place; no field is lost on failure or success.
    ctx.editValues={...ctx.order,budget:patch.budget,deadline:patch.deadline?new Date(patch.deadline).getTime():null,address:patch.address_text,constraints:patch};
    ctx.editing=false;busy(false);repaint();
   } catch(err){if(epoch!==modalEpoch)return;busy(false);showModalError('重新询价失败：'+err.message+'。所填内容已保留，请重试。');}
   return;
  }
  busy(true,act==='confirm'?'正在复核条件并创建支付单…':act==='choose'?'正在生成新的待确认订单…':'正在取消订单…');
  try {
   if(act==='choose') {
    const q=ctx.quotes.candidates.available[Number(b.dataset.index)];
    let r;
    if(ctx.order.task_id) {
     const tasks=await api('/api/tasks');
     const task=tasks.tasks.find(t=>t.id===ctx.order.task_id);
     if(!task||task.status==='cancelled')throw new Error('来源任务不存在或已取消，不能恢复执行。');
     if(task.sku_id!==q.sku_id)throw new Error('来源任务商品已变化，请重新核对任务配置；未替换商品。');
     if(ctx.order.status==='awaiting_confirm')await api('/api/orders/'+ctx.order.id+'/cancel',{method:'POST',body:{reason:'在采购单内采用新条件，取消原待确认单'}});
     const revised=ctx.editValues||ctx.order;
     await api('/api/tasks/'+task.id,{method:'PATCH',body:{qty:revised.constraints.qty,qty_unit:revised.constraints.qty_unit,budget:revised.budget,address:revised.address}});
     r=await api('/api/tasks/'+task.id,{method:'PATCH',body:{action:'run'}});
    } else r=await api('/api/orders',{method:'POST',body:{session_id:ctx.session,sku_id:q.sku_id}});
    if(epoch!==modalEpoch)return;
    ctx.order=r.order;ctx.stale=false;ctx.error='';ctx.checks=undefined;ctx.quotes=null;ctx.notice='新的待确认订单已生成，请重新核对金额与条件后确认。';busy(false);repaint();refreshCounts();return;
   }
   if(act==='cancelConfirmed'){await api('/api/orders/'+ctx.order.id+'/cancel',{method:'POST',body:{}});if(epoch===modalEpoch){closeModal();loadOrders();}return;}
   if(act==='confirm') {
    location.href='/order-review.html?order_id='+encodeURIComponent(ctx.order.id);
   }
  } catch(err) {
   if(epoch!==modalEpoch)return;
   busy(false);
   if(act==='confirm'){ctx.order=err.data?.order||ctx.order;ctx.stale=ctx.order.status==='cancelled';ctx.checks=err.data?.constraints;ctx.error=err.message||'复核未通过，请重试。';repaint();}
   else showModalError(err.message||'操作未完成，请重试。');
  }
 }
}

function orderNextAction(o) {return o.status==='awaiting_confirm'?'核对并确认':o.status==='awaiting_payment'?'去付款':o.status==='payment_unknown'?'查询支付结果':['paid','supplier_accepted','shipped'].includes(o.status)?'查看物流':'查看详情';}
renderOrders=function() {
 const box=document.getElementById('ordersList');
 if(!S.orders.length){box.innerHTML=emptyPage('还没有采购订单。先描述需求，比价后核对采购单。','first','开始采购');return;}
 box.innerHTML=S.orders.map(o=>{const it=o.items[0];return `<article class="card order-row" data-order-row="${esc(o.id)}"><div class="order-row-copy"><p class="muted">${esc(o.no)} · ${tsFull(o.created_at)}${o.task_id?' · 周期任务':''}</p><h3>${esc(it.name)}</h3><p>${esc(it.spec_text)} · 实购 ${numberText(it.billable_qty)}${esc(it.base_unit)}</p><p class="muted">${esc(it.supplier.name)}</p></div><div class="order-row-decision"><span class="muted">含运费总额</span><strong class="ord-amt num">¥${money(o.total)}</strong>${pill(o.status)}<button class="btn ${['awaiting_confirm','awaiting_payment'].includes(o.status)?'primary':'secondary'}" data-order-next="${esc(o.id)}">${orderNextAction(o)}</button><button class="link-btn" data-source-order="${esc(o.id)}">订单详情</button></div><div class="row-feedback span-all" role="status"></div></article>`;}).join('');
};
document.getElementById('ordersList').addEventListener('click',async e=>{
 const b=e.target.closest('[data-order-next]');if(!b)return;b.disabled=true;
 try {const r=await api('/api/orders/'+b.dataset.orderNext);if(r.order.status==='awaiting_confirm')location.href='/order-review.html?order_id='+encodeURIComponent(r.order.id);else if(r.order.status==='awaiting_payment'&&r.payment)openCashier(r.order,r.payment);else await openOrderDetail(r.order.id);}
 catch(err){const status=b.closest('.order-row').querySelector('.row-feedback');status.textContent=err.message+'。可点击原按钮重试。';status.setAttribute('role','alert');}
 finally{b.disabled=false;}
});

function taskPauseReason(t) {const failed=[...t.runs].reverse().find(r=>!r.order_id&&r.reason);return failed&&failed.at>=t.updated_at?displayMoneyText(failed.reason):'接口未记录独立的暂停原因；原有配置仍保留。';}
function taskEditHTML(t) {
 const draft=taskForms.get(t.id)||t;
 return `<section class="task-editor" aria-label="编辑周期任务"><h4>编辑单次采购条件</h4><p class="muted">原执行规则保持为 ${esc(t.rule.label||'已配置规则')}，恢复任务无需重新配置。</p><div class="edit-grid"><div class="field"><label for="taskQty-${t.id}">每次数量</label><input id="taskQty-${t.id}" name="qty" type="number" min="1" step="1" value="${esc(draft.qty)}"></div><div class="field"><label for="taskBudget-${t.id}">单次预算（元）</label><input id="taskBudget-${t.id}" name="budget" type="number" min="0" step="0.01" placeholder="留空不限" value="${draft.budget??''}"></div><div class="field span-all"><label for="taskAddress-${t.id}">收货地址</label><input id="taskAddress-${t.id}" name="address" value="${esc(draft.address)}"></div></div><div class="section-actions"><button class="btn primary" data-task-action="save" data-id="${t.id}">保存条件</button><button class="btn secondary" data-task-action="dismissEdit" data-id="${t.id}">取消编辑</button></div></section>`;
}
function demandCardHTML(t) {
  const unmatched = !t.sku_id;
  return `<article class="card task-card task-draft" id="task-${esc(t.id)}"><div class="card-head"><h3 class="card-title">${esc(t.title)}</h3>${pill(t.status)}</div><div class="card-body">
  <dl class="task-priorities"><div><dt>执行周期</dt><dd><time>${esc(t.rule.label || '')}</time></dd></div><div><dt>每次数量</dt><dd class="num">${t.qty ? numberText(t.qty) + ' ' + esc(t.qty_unit || '个') : '待补充'}</dd></div><div><dt>单次含运费预算</dt><dd class="num">${t.budget == null ? '不限' : '¥' + money(t.budget)}</dd></div></dl>
  <p class="task-item">${esc(t.item_name || '商品型号待匹配')}${t.spec_text ? ' · ' + esc(t.spec_text) : ''}</p>
  ${t.demand_text ? `<p class="muted">需求原文：${esc(t.demand_text)}</p>` : ''}
  <div class="warn-box info">${unmatched ? `商品库里没有匹配型号，还不能生成订单；${t.missing && t.missing.length ? `还差：${t.missing.map(x => esc(x)).join('、')}` : '补一个品类或规格即可'}。这条需求已保存，重新打开也能看到。` : '等待你确认；确认后才会到点重新核价，并生成待确认订单，不会自动扣款。'}</div>
  <div class="section-actions task-actions">
    ${t.sku_id ? `<button class="btn primary" data-task-action="confirmDemand" data-id="${t.id}">确认生效</button>` : `<button class="btn primary" data-task-action="goChat" data-id="${t.id}">补商品型号</button>`}
    <button class="btn secondary" data-task-action="goChat" data-id="${t.id}">去对话补充</button>
    <button class="link-btn danger-action" data-task-action="cancel" data-id="${t.id}">删除需求</button>
  </div>
  <p class="muted">记录时间 ${tsFull(t.updated_at || t.created_at)}</p>
 </div></article>`;
}
renderTasks=function() {
 const box=document.getElementById('tasksList');
 if(!S.tasks.length){box.innerHTML=emptyPage('还没有周期任务。设置执行规则后，到点生成待确认订单，不自动扣款。','recurring','编辑周期采购需求');return;}
 box.innerHTML=(S.taskBackOrderId?`<div class="page-return"><button class="link-btn" data-source-order="${esc(S.taskBackOrderId)}">返回来源订单</button></div>`:'')+S.tasks.map(t=>{if(t.status==='draft')return demandCardHTML(t);const feedback=taskFeedback.get(t.id);return `<article class="card task-card" id="task-${esc(t.id)}"><div class="card-head"><h3 class="card-title">${esc(t.title)}</h3>${pill(t.status)}</div><div class="card-body">
 ${t.status==='paused'?`<div class="task-pause warn-box"><div><strong>任务已暂停</strong><p>暂停原因：${esc(taskPauseReason(t))}</p></div><button class="btn primary" data-task-action="resume" data-id="${t.id}">恢复任务</button></div>`:''}
 <dl class="task-priorities"><div><dt>${t.status==='active'?'下次执行':'原定执行（当前不自动执行）'}</dt><dd><time>${tsFull(t.next_run_at)}</time></dd></div><div><dt>每次数量</dt><dd class="num">${numberText(t.qty)} ${esc(t.qty_unit||'个')}</dd></div><div><dt>单次含运费预算</dt><dd class="num">${t.budget==null?'不限':'¥'+money(t.budget)}</dd></div></dl><p class="task-item">${esc(t.item_name)}${t.spec_text?' · '+esc(t.spec_text):''} · ${esc(t.rule.label||'')}</p><p class="muted">到点重新核价、核库存，生成待确认订单，不自动扣款。</p>
 ${feedback?`<div class="${feedback.error?'inline-error':'warn-box info'}" role="${feedback.error?'alert':'status'}">${esc(feedback.text)}${feedback.order?`<button class="link-btn" data-source-order="${esc(feedback.order)}">查看待处理订单</button>`:''}</div>`:''}
 <div class="section-actions task-actions">${t.status!=='cancelled'?`<button class="btn ${t.status==='active'?'primary':'secondary'}" data-task-action="run" data-id="${t.id}">立即执行</button>`:''}<button class="btn secondary" data-task-action="edit" data-id="${t.id}">编辑条件</button>${t.status==='active'?`<button class="link-btn danger-action" data-task-action="askPause" data-id="${t.id}">暂停任务</button>`:''}${t.status!=='cancelled'?`<button class="link-btn danger-action" data-task-action="askCancel" data-id="${t.id}">取消任务</button>`:''}</div>
 <div class="task-confirm warn-box" hidden></div>${taskForms.has(t.id)?taskEditHTML(t):''}
 <details class="task-secondary"><summary>配置与执行记录 · ${numberText(t.runs.length)} 次</summary><dl class="kv-grid"><div class="kv"><dt>创建时间</dt><dd>${tsFull(t.created_at)}</dd></div><div class="kv"><dt>收货地址</dt><dd>${esc(t.address)}</dd></div></dl><div class="execution"><ol>${t.runs.slice().reverse().map(r=>`<li><strong>${r.order_id?'已生成待确认订单':esc(r.reason||r.status)}</strong><time>${tsFull(r.at)}</time>${r.order_id?`<button class="link-btn" data-source-order="${esc(r.order_id)}">查看本次订单</button>`:''}</li>`).join('')}</ol>${t.runs.length?'':'<p class="muted">暂无执行记录。</p>'}</div></details></div></article>`;}).join('');
};
document.getElementById('tasksList').addEventListener('input',e=>{const card=e.target.closest('.task-card');if(!card||!taskForms.has(card.id.slice(5)))return;const draft=taskForms.get(card.id.slice(5));draft[e.target.name]=e.target.value;});
document.getElementById('tasksList').addEventListener('click',async e=>{
 const b=e.target.closest('[data-task-action]');if(!b)return;const id=b.dataset.id,act=b.dataset.taskAction,t=S.tasks.find(t=>t.id===id);if(taskBusy.has(id))return;
 if(act==='edit'){taskForms.set(id,{...t});renderTasks();document.getElementById('taskBudget-'+id).focus();return;}
 if(act==='dismissEdit'){taskForms.delete(id);renderTasks();document.querySelector(`[data-task-action="edit"][data-id="${id}"]`).focus();return;}
 if(act==='askPause'||act==='askCancel'){const target=b.closest('.task-card').querySelector('.task-confirm');target.hidden=false;target.dataset.returnAction=act;const action=act==='askPause'?'pause':'cancel';target.innerHTML=`<div><strong>${action==='pause'?'暂停后将停止定时执行，可一键恢复。':'取消后不能恢复此任务，历史记录会保留。'}</strong><div class="section-actions"><button class="btn secondary danger-action" data-task-action="${action}" data-id="${id}">${action==='pause'?'确认暂停':'确认取消任务'}</button><button class="link-btn" data-task-action="dismissConfirm" data-id="${id}">暂不操作</button></div></div>`;target.querySelector('button').focus();return;}
 if(act==='dismissConfirm'){const confirm=b.closest('.task-confirm');confirm.hidden=true;document.querySelector(`[data-task-action="${confirm.dataset.returnAction||'askCancel'}"][data-id="${id}"]`).focus();return;}
 if(act==='goChat'){switchView('work');setWorkspacePanel('chat');toast('补一句品类，比如「打包盒」或「一次性手套」');document.getElementById('chatInput').focus();return;}
 if(act==='confirmDemand'){
  if(taskBusy.has(id))return;taskBusy.add(id);
  try{const r=await api('/api/tasks',{method:'POST',body:{session_id:S.session_id,task:{record_id:id,sku_id:t.sku_id,qty:t.qty,qty_unit:t.qty_unit,budget:t.budget,rule:t.rule}}});
   if(S.taskDraft&&S.taskDraft.record_id===id){S.taskDraft=null;renderMain();}
   taskFeedback.set(id,{text:r.task?'周期任务已生效':''});
  }catch(err){taskFeedback.set(id,{error:true,text:err.data?.message||err.message||'确认失败，请重试。'});}
  finally{taskBusy.delete(id);await loadTasks();refreshCounts();}
  return;
 }
 let body={action:act};
 if(act==='save'){const d=taskForms.get(id);body={qty:Number(d.qty),budget:d.budget===''?null:Number(d.budget),address:d.address};if(!Number.isInteger(body.qty)||body.qty<1||body.budget!==null&&(!Number.isFinite(body.budget)||body.budget<0)){taskFeedback.set(id,{error:true,text:'每次数量须为正整数，预算须为非负数。所填内容已保留。'});renderTasks();document.getElementById((!Number.isInteger(body.qty)||body.qty<1?'taskQty-':'taskBudget-')+id).focus();return;}}
 taskBusy.add(id);const card=b.closest('.task-card');card.setAttribute('aria-busy','true');card.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{const r=await api('/api/tasks/'+id,{method:'PATCH',body});taskFeedback.set(id,{text:act==='run'?'已生成待确认订单 '+r.order.no:act==='save'?'采购条件已保存':act==='resume'?'任务已恢复，沿用原配置':act==='pause'?'任务已暂停':'任务已取消',order:r.order?.id});if(act==='save')taskForms.delete(id);}
 catch(err){const reason=err.data?.message||err.data?.task?.runs?.slice(-1)[0]?.reason||({OVER_BUDGET:'当前报价超过单次预算，请编辑条件后重试。',OUT_OF_STOCK:'当前库存不足，请调整采购数量。',NO_PRODUCT:'商品已下架，请重新选择商品。'})[err.data?.error]||err.message;taskFeedback.set(id,{error:true,text:displayMoneyText(reason||'操作失败，可在当前卡片重试。'),order:err.data?.order?.id});}
 finally{taskBusy.delete(id);await loadTasks();refreshCounts();}
});

function memoryEntry(entry,type) {
 const item=type==='items';const title=item?entry.name:entry.name;
 return `<article class="memory-entry"><div><h3>${esc(title)}</h3><p class="muted">${item?esc(entry.spec_text)+' · '+esc(entry.supplier_name):esc(entry.city)+' · 合作 '+numberText(entry.orders)+' 单'}</p><p>最近采购 <time>${tsFull(entry.last_at)}</time></p>${item?`<p>上次实购 ${numberText(entry.last_qty)} ${esc(entry.base_unit||'个')} · 采购 ${numberText(entry.times)} 次</p>`:''}<button class="link-btn" data-source-order="${esc(entry.last_order_id||'')}" ${entry.last_order_id?'':'disabled'}>来源订单${entry.last_order_no?' '+esc(entry.last_order_no):''}</button></div><div class="memory-entry-actions"><span class="muted">${item?'历史货款参考 / 千'+esc(entry.base_unit||'个'):'历史合作金额'}</span><strong class="num">¥${money(item?entry.last_price*1000:entry.amount)}</strong><button class="btn secondary" data-memory-action="repeat" data-order="${esc(entry.last_order_id||'')}" data-sku="${item?esc(entry.sku_id):''}" ${entry.last_order_id?'':'disabled'}>复购</button><details class="memory-more"><summary>更多操作</summary><button class="link-btn danger-action" data-memory-action="askDelete" data-type="${item?'sku':'supplier'}" data-id="${esc(item?entry.sku_id:entry.id)}">删除记忆</button></details></div></article>`;
}
function installRepeatNotice(address) {
 document.getElementById('repeatNotice')?.remove();
 const note=document.createElement('div');note.id='repeatNotice';note.className='repeat-prefill';note.innerHTML=`<p class="warn-box info">价格为历史参考，将重新询价。请核对本次预算与到货要求。</p><details><summary>历史收货地址 · 可修改</summary><div class="field"><label for="repeatAddress">本次收货地址</label><input id="repeatAddress" value="${esc(address)}"></div><p class="muted">采购单联系人沿用店铺当前默认，请在确认时核对。</p></details>`;document.querySelector('.input-wrap').before(note);document.getElementById('entryControls').hidden=true;
 const storeAddress=()=>localStorage.setItem('procure.repeat-shipping',JSON.stringify({session_id:S.session_id,address:note.querySelector('input').value}));
 note.querySelector('input').addEventListener('input',()=>{const input=document.getElementById('chatInput');input.value=input.value.replace(/(，送到)[\s\S]*?(，历史联系人：)/,(_,prefix,suffix)=>prefix+note.querySelector('input').value+suffix);input.dispatchEvent(new Event('input',{bubbles:true}));storeAddress();});storeAddress();
}
document.getElementById('chatInput').addEventListener('input',e=>{const address=document.getElementById('repeatAddress');if(!address)return;const match=e.target.value.match(/，送到([\s\S]*?)，历史联系人：/);if(match){address.value=match[1];localStorage.setItem('procure.repeat-shipping',JSON.stringify({session_id:S.session_id,address:match[1]}));}else{document.getElementById('repeatNotice')?.remove();localStorage.removeItem('procure.repeat-shipping');}});
document.addEventListener('procure-ready',()=>{try{const saved=JSON.parse(localStorage.getItem('procure.repeat-shipping'));if(saved?.session_id===S.session_id&&typeof saved.address==='string')installRepeatNotice(saved.address);}catch{/* Ignore damaged local presentation state. */}},{once:true});
renderMemory=function() {
 const m=S.memory,box=document.getElementById('memoryBody');if(!m)return;
 box.innerHTML=`<p class="memory-disclosure">价格为历史参考，将重新询价。复购只预填需求，仍需查询报价、核对条件与确认订单。</p><div id="memoryFeedback" role="status"></div>`+[['items','常买商品',m.items],['suppliers','历史供应商',m.suppliers],['shipping','收货信息',null]].map(([key,title,entries])=>`<details class="card memory-section" data-memory-section="${key}" ${memorySections[key]?'open':''}><summary><strong>${title}</strong><span>${entries?numberText(entries.length)+(key==='items'?' 项':' 家'):'店铺默认'}</span></summary><div class="card-body">${key==='shipping'?S.prefEdit?`<div class="edit-grid"><div class="field span-all"><label for="pfAddr">收货地址</label><input id="pfAddr" value="${esc(S.memoryForm?.address??m.prefs.address)}"></div><div class="field"><label for="pfContact">联系人</label><input id="pfContact" value="${esc(S.memoryForm?.contact??m.prefs.contact)}"></div></div><div class="section-actions"><button class="btn primary" data-memory-action="savePrefs">保存收货信息</button><button class="btn secondary" data-memory-action="cancelPrefs">取消编辑</button></div>`:`<dl class="kv-grid"><div class="kv span-all"><dt>地址</dt><dd>${esc(m.prefs.address||'未填写')}</dd></div><div class="kv"><dt>联系人</dt><dd>${esc(m.prefs.contact||'未填写')}</dd></div></dl><button class="btn secondary" data-memory-action="editPrefs">编辑收货信息</button>`:entries.length?entries.map(entry=>memoryEntry(entry,key)).join(''):`<div class="empty"><p>${key==='items'?'暂无常买商品，完成采购支付后会形成记录。':'暂无历史供应商，完成采购后可查看合作来源。'}</p><button class="btn secondary" data-page-action="first">开始首次采购</button></div>`}</div></details>`).join('');
};
document.getElementById('memoryBody').addEventListener('toggle',e=>{if(e.target.dataset.memorySection)memorySections[e.target.dataset.memorySection]=e.target.open;},true);
document.getElementById('memoryBody').addEventListener('input',e=>{if(e.target.id==='pfAddr'||e.target.id==='pfContact'){S.memoryForm={address:document.getElementById('pfAddr').value,contact:document.getElementById('pfContact').value};}});
document.getElementById('memoryBody').addEventListener('click',async e=>{
 const b=e.target.closest('[data-memory-action]');if(!b)return;const act=b.dataset.memoryAction;const feedback=document.getElementById('memoryFeedback');
 if(act==='editPrefs'){S.prefEdit=true;renderMemory();document.getElementById('pfAddr').focus();return;}
 if(act==='cancelPrefs'){S.prefEdit=false;S.memoryForm=null;renderMemory();document.querySelector('[data-memory-action="editPrefs"]').focus();return;}
 if(act==='askDelete'){b.parentElement.insertAdjacentHTML('beforeend',`<div class="inline-error"><p>将从常用记忆中隐藏此项，来源订单仍保留。</p><button class="btn secondary danger-action" data-memory-action="delete" data-type="${b.dataset.type}" data-id="${b.dataset.id}">确认删除记忆</button></div>`);b.disabled=true;return;}
 b.disabled=true;
 try {
  if(act==='repeat') {
   if(S.busy)throw new Error('当前请求尚未完成，请稍后发起复购。');
   const r=await api('/api/orders/'+b.dataset.order),o=r.order,it=o.items.find(it=>it.sku_id===b.dataset.sku)||o.items[0];
   const category=o.constraints?.category||it.name;
   const text=`采购${it.billable_qty}${it.base_unit}${o.constraints?.volume_ml?o.constraints.volume_ml+'ml':''}${category}，历史规格：${it.spec_text}，送到${o.address}，历史联系人：${o.contact}。请按当前报价重新询价，核对条件后由我确认。`;
   await resetDraft();entryScene='rebuy';await switchView('work');
   const input=document.getElementById('chatInput');input.value=text;localStorage.setItem('procure.input',text);input.dispatchEvent(new Event('input',{bubbles:true}));setWorkspacePanel('chat');
   installRepeatNotice(o.address);input.focus();
  } else if(act==='savePrefs') {
   const address=document.getElementById('pfAddr').value.trim(),contact=document.getElementById('pfContact').value.trim();if(!address)throw new Error('请填写收货地址。');
   await api('/api/memory/prefs',{method:'POST',body:{address,contact}});S.prefs={...S.prefs,address,contact};S.prefEdit=false;S.memoryForm=null;await loadMemory();
  } else if(act==='delete'){await api('/api/memory/'+b.dataset.type+'/'+b.dataset.id,{method:'DELETE'});await loadMemory();}
 }catch(err){feedback.textContent=err.message+' 所填内容保留，可重试。';feedback.className='inline-error';feedback.setAttribute('role','alert');}finally{b.disabled=false;}
});
document.addEventListener('click',e=>{const b=e.target.closest('[data-page-action]');if(!b)return;switchView('work');fillSceneExample(b.dataset.pageAction==='recurring'?'recurring':'first');});


