'use strict';

// Presentation state only. Existing chat/edit/order/task APIs remain authoritative.
const ENTRY_SCENES = {
  first: { label:'首次采购', example:'买500个1000ml打包盒，含运费预算200元', note:'明确商品、规格、数量和预算，先比价，再由你确认采购。' },
  rebuy: { label:'复购', example:'再买上次那款，数量500个，预算200元', note:'读取最近一次已支付采购，沿用商品信息，再按当前报价和条件重新比较。' },
  recurring: { label:'周期采购', example:'以后每周五下午三点买500个1000ml打包盒，每次含运费预算200元', note:'按指定时间生成待确认订单。每次重新查价、核库存，不自动扣款。' },
};
let entryScene = 'first';

function sceneContextHTML() {
  const scene = ENTRY_SCENES[entryScene];
  const last = S.orders.filter(o=>o.paid_at).sort((a,b)=>b.paid_at-a.paid_at)[0];
  if (entryScene === 'rebuy') {
    return last ? `<div class="scene-context"><strong>最近采购：${esc(last.items[0].name)}</strong><p>${esc(last.items[0].supplier.name)}，实购 ${last.items[0].billable_qty} ${esc(last.items[0].base_unit)}。历史金额 ¥${money(last.total)}，本次将重新报价。</p><button class="link-btn" data-act="prefillScene">编辑复购需求</button><button class="link-btn" data-act="viewMemory">查看采购记忆</button></div>`
      : `<div class="scene-context" role="status"><strong>暂无已支付采购记录</strong><p>完成首单后可沿用历史商品复购。当前可以先填写首次采购需求。</p><button class="link-btn" data-act="startFirst">填写首单示例</button><button class="link-btn" data-act="viewMemory">查看采购记忆</button></div>`;
  }
  if (entryScene === 'recurring') {
    return `<div class="scene-context"><strong>示例：每周五 15:00 采购</strong><p>${esc(scene.note)}</p><div class="scene-actions"><button class="link-btn" data-act="prefillScene">编辑周期采购示例</button><button class="link-btn" data-act="viewTasks">查看已有任务</button></div></div>`;
  }
  return `<div class="scene-context"><strong>先说明这一次要买什么</strong><p>${esc(scene.note)}</p><button class="link-btn" data-act="prefillScene">载入示例，编辑后发送</button></div>`;
}

function renderEntryControls() {
  const root=document.getElementById('entryControls');
  if (!root) return;
  root.innerHTML=`<div class="entry-scenes" role="group" aria-label="采购场景">${Object.entries(ENTRY_SCENES).map(([key,scene])=>`<button type="button" data-act="chooseScene" data-scene="${key}" aria-pressed="${entryScene===key}">${scene.label}</button>`).join('')}</div>${sceneContextHTML()}`;
}

function fillSceneExample(sceneName=entryScene) {
  entryScene=sceneName;
  renderEntryControls();
  const input=document.getElementById('chatInput');
  input.value=ENTRY_SCENES[sceneName].example;
  localStorage.setItem('procure.input',input.value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  setWorkspacePanel('chat');
  input.focus();
}

function workbenchEmptyHTML() {
  return `<section class="welcome entry-preview" aria-label="采购方案空状态"><span class="welcome-kicker">采购方案</span><h1>采购方案将在这里生成。</h1><p class="welcome-lead">在对话面板选择采购场景，编辑需求后发送。这里会显示含运费报价、预计到货和推荐依据。</p><div class="empty-result-outline"><div><strong>推荐商品</strong><span>按品类、规格与实购数量核对</span></div><div><strong>含运费总额</strong><span>计入起订量、整箱数量和运费</span></div><div><strong>预计到货与推荐依据</strong><span>先满足硬性条件，再考虑供应商偏好</span></div></div><p class="welcome-foot">先比价选品，再核对订单；每笔采购由你确认。</p><button class="btn secondary empty-return" data-act="clarify">返回采购对话</button></section>`;
}

function requirementSummary(d) {
  const fields=[
    ['category','商品',d.category||'待补充'],
    ['volume_ml','规格',d.category==='打包盒'?(d.volume_ml?d.volume_ml+'ml':'待补充容量'):'按商品规格'],
    ['qty','数量',d.qty?d.qty+' '+(d.qty_unit||'个'):'待补充'],
    ['budget','含运费预算',d.budget==null?'不限':'¥'+money(d.budget)],
    ['deadline','到货截止',d.deadline?ts(d.deadline):'未设置'],
  ];
  return `<section class="requirement-summary" aria-label="采购需求摘要"><div class="summary-heading"><strong>当前需求</strong><span>点击条件可修改</span></div><section class="requirements-group" aria-label="硬性条件"><h3>硬性条件 · 必须满足</h3><div class="summary-fields">${fields.map(([field,label,value])=>`<button type="button" class="summary-field" data-act="editCondition" data-field="${field}" aria-label="修改${label}，当前${esc(value)}" title="${esc(label+'：'+(field==='deadline'&&d.deadline_text?d.deadline_text:value))}"><span>${label}</span><strong ${sourceAttr('draft.'+field)} ${['volume_ml','qty','budget','deadline'].includes(field)?`data-figure="需求${label}"`:''}>${esc(value)}</strong></button>`).join('')}</div></section><section class="requirements-preference" aria-label="供应商偏好"><h3>供应商偏好</h3><p ${sourceAttr('draft.supplier_pref / last_supplier_id')}>${esc(supplierPreference(d))}</p></section></section>`;
}

function focusCondition(field) {
  const ids={category:'edCategory',volume_ml:'edVolume',qty:'edQty',budget:'edBudget',deadline:'edDeadline'};
  const target=document.getElementById(ids[field])||document.getElementById('edCategory');
  if (target) {target.focus();target.scrollIntoView({block:'nearest',behavior:'instant'});}
}

document.querySelector('.col-chat').addEventListener('click',onMainClick);
