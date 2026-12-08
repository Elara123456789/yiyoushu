'use strict';

// Evidence is read from existing responses. Configuration is never treated as connectivity.
function sourceAttr(path,origin=S.evidenceOrigin||'POST /api/chat') {return `data-source="${esc(origin+' → '+path)}"`;}
function evidenceText(value,path,label,origin) {return `<span ${sourceAttr(path,origin)} data-figure="${esc(label)}">${esc(value)}</span>`;}
function knownNumber(n) {return typeof n==='number'&&Number.isFinite(n);}
function evidenceMoney(n,path,label) {return knownNumber(n)?evidenceText('¥'+money(n),path,label):'<span class="muted">金额不可用</span>';}
function quoteSourceHTML(c,path='draft.candidates.available[0]') {return `<p class="quote-source" ${sourceAttr(path+'.source',path.startsWith('order.')?'GET /api/orders/:id':undefined)}><span>报价来源：</span>${esc(c.source||'未提供，请核对来源')} · 供应商 ${esc(c.supplier?.name||'未提供')}</p>`;}
function paymentEnvironmentText() {
 const p=S.provider||{};
 if(p.is_real===true)return '支付宝正式环境 · 付款会发生真实扣款';
 if(p.is_sandbox===true)return '支付宝沙箱环境 · 不发生真实扣款';
 if(p.mode==='local'||p.mode==='mock'||p.name==='mock'&&S.aiConfig)return '本地模拟支付 · 不发生真实扣款';
 return '支付环境未确认 · 付款前请核对';
}
function paymentEnvironmentHTML() {return `<p class="payment-context" data-source="GET /api/bootstrap → provider.is_real / is_sandbox / mode">${esc(paymentEnvironmentText())}</p>`;}
function modelConnectionText() {
 if(!S.aiConfig)return '模型连接状态：获取中';
 if(S.aiConfig.mode==='rules')return '模型未连接 · 当前用规则识别需求';
 if(S.aiConfig.mode!=='model')return '模型连接状态不可用 · 运行模式未确认';
 if(S.failedMessageId)return '本次请求未确认 · 模型连接状态不可确认';
 if(S.updatingConditions)return '正在按条件重新比价 · 本次不调用模型';
 if(S.busy)return '本次请求等待返回 · 尚未确认连接结果';
 if(S.understanding?.engine==='unavailable')return '模型未连接 · 最近一次需求识别失败';
 if(!S.aiConfig.configured)return '模型未连接 · 配置未完成';
 if(S.understanding?.engine==='model')return '模型已连接 · 最近一次需求识别成功';
 return '模型连接待验证 · 已配置，尚无成功记录';
}
function renderConnectionStatus() {const el=document.querySelector('.chat-status');if(!el)return;el.textContent=modelConnectionText();el.dataset.source='GET /api/bootstrap → understanding.mode/configured；'+(S.modelEvidenceOrigin||'GET /api/session/:id')+' → understanding.engine';}
function supplierPreference(d) {
 if(d.supplier_pref!=='last')return d.supplier_pref==='any'?'不限供应商':'未设置偏好';
 const previous=[...d.candidates.available,...d.candidates.unavailable].find(c=>c.supplier.id===d.last_supplier_id);
 return '优先上次供应商'+(previous?' · '+previous.supplier.name:d.last_supplier_id?' · 本次未返回该供应商报价':' · 暂无可用历史记录');
}
function decisionMetricsHTML() {
 if(S.busy)return '<span>本次耗时：获取中</span><span>本次报价：获取中</span>';
 const d=S.draft,all=d?[...d.candidates.available,...d.candidates.unavailable]:[];
 const queried=S.trace.some(t=>t.tool==='search_catalog'||t.tool==='recompute')||all.length>0;
 const suppliers=d&&all.every(c=>c.supplier?.id)?new Set(all.map(c=>c.supplier.id)).size:null;
 const elapsed=knownNumber(S.elapsed)?evidenceText((S.elapsed/1000).toFixed(3)+' 秒','elapsed_ms ÷ 1000','处理耗时'):'未提供';
 return `<span>本次处理耗时：${elapsed}</span><span>已比较供应商：${queried?(suppliers===null?'数量不可用':evidenceText(suppliers+' 家','distinct(draft.candidates.*[].supplier.id)','已比较供应商数量')):'尚未查询'}</span>`;
}
function refreshTransparencyState() {renderConnectionStatus();document.querySelectorAll('.decision-metrics').forEach(el=>el.innerHTML=decisionMetricsHTML());}
function budgetComparisonHTML(d,rows,label='含运费金额与预算') {
 if(!knownNumber(d.budget))return '';
 const valid=rows.filter(r=>knownNumber(r.c.total));
 if(!valid.length)return '';
 const scale=Math.max(d.budget,...valid.map(r=>r.c.total),0);
 const position=scale?100*d.budget/scale:0;
 return `<div class="budget-comparison" aria-label="${label}"><p class="budget-caption">预算上限 ${evidenceMoney(d.budget,'draft.budget','预算上限')}<span>竖线为预算上限</span></p>${valid.map(r=>{
  const width=scale?100*r.c.total/scale:0,over=Math.max(0,r.c.total-d.budget),remaining=d.budget-r.c.total;
  return `<div class="budget-row ${over>0?'exceeds-budget':''}" style="--quote-width:${width.toFixed(5)}%;--budget-position:${position.toFixed(5)}%;--over-budget-width:${Math.max(0,width-position).toFixed(5)}%"><div class="budget-row-label"><span>${esc(r.label)}</span><strong class="num">${evidenceMoney(r.c.total,r.path+'.total',r.label+'含运费金额')}</strong></div><div class="budget-track" aria-hidden="true"><i class="quote-fill"></i><i class="budget-overflow"></i><i class="budget-limit"></i></div><p>${over>0?'超预算 '+evidenceMoney(over,r.path+'.total − draft.budget','超预算金额'):'预算余额 '+evidenceMoney(remaining,'draft.budget − '+r.path+'.total','预算余额')}</p></div>`;
 }).join('')}</div>`;
}
function recommendationBudgetHTML(d,c) {
 const rows=[{c,path:'draft.candidates.available[0]',label:'入选 · '+c.supplier.name}];
 if(d.supplier_pref==='last'&&d.last_supplier_id){const index=d.candidates.unavailable.findIndex(x=>x.supplier.id===d.last_supplier_id&&x.constraints?.failures.some(f=>f.key==='budget'));if(index>=0)rows.push({c:d.candidates.unavailable[index],path:`draft.candidates.unavailable[${index}]`,label:'上次供应商 · '+d.candidates.unavailable[index].supplier.name});}
 return budgetComparisonHTML(d,rows)+(rows.length>1?'<p class="budget-scope">上次供应商超预算，偏好不豁免硬性条件。规格及数量差异见下方比较。</p>':'');
}
function preferenceExclusionHTML(d,c) {
 if(d.supplier_pref!=='last'||c.supplier.id!==d.last_supplier_id)return '';
 return '<p class="preference-exclusion" '+sourceAttr('draft.supplier_pref / last_supplier_id；候选 constraints.failures')+'><strong>偏好不豁免硬性条件。</strong>这是您偏好的上次供应商，但本次未通过硬性条件。偏好只在硬性条件都满足的方案之间起作用。</p>';
}
function recommendationReasonsHTML(d,c) {
 const path='draft.candidates.available[0]';
 const facts=[`含运费 ${evidenceMoney(c.total,path+'.total','推荐含运费总额')}`];
 if(knownNumber(d.budget)&&knownNumber(c.total))facts.push(`预算余额 ${evidenceMoney(d.budget-c.total,'draft.budget − '+path+'.total','预算余额')}`);
 else facts.push('未设预算上限');
 facts.push(d.deadline?(c.constraints?.checks.find(x=>x.key==='deadline')?.ok?'预计到货满足 '+esc(tsFull(d.deadline))+' 的截止要求':'到货条件待核对'):'未设到货截止时间');
 if(knownNumber(c.stock))facts.push(`库存 ${evidenceText(c.stock.toLocaleString('zh-CN')+c.base_unit,path+'.stock','可用库存')}，覆盖实购 ${evidenceText(c.billable_qty.toLocaleString('zh-CN')+c.base_unit,path+'.billable_qty','实购数量')}`);
 return `<p class="recommendation-why"><strong>推荐依据：</strong>${facts.join('；')}。</p>`;
}
function identifiedFieldsHTML(record) {
 const names={category:'商品',volume_ml:'规格',qty:'数量',qty_unit:'单位',budget:'含运费预算',deadline:'到货截止',supplier_pref:'供应商偏好',address:'收货地址',repeat:'周期安排'};
 if(!record?.hits?.length)return '';
 return `<div class="identified-fields">${record.hits.map((hit,i)=>{
  let value=hit.value;
  if(knownNumber(value)){value=hit.key==='budget'?'¥'+money(value):hit.key==='deadline'?tsFull(value):String(value)+(hit.key==='volume_ml'?'ml':hit.key==='qty'?(S.draft?.qty_unit||''):'');}
  if(hit.key==='supplier_pref')value=value==='last'?'优先上次供应商':value==='any'?'不限供应商':value;
  if(typeof value==='object')value=value?.label||'已返回安排，请核对当前条件';
  return `<span ${sourceAttr('trace[tool=parse_intent].hits['+i+'].value')}>${esc(names[hit.key]||hit.label||'条件')}：${esc(displayMoneyText(value))}</span>`;
 }).join('')}</div>`;
}
function renderToolRecords(trace) {
 if(!trace?.length)return '';
 const labels={parse_intent:'识别采购需求',load_memory:'读取采购历史与偏好',check_slots:'检查采购条件',search_catalog:'查询商品报价',compare_price:'比较含运费报价',recompute:'按新条件重新比价',understanding_check:'确认采购需求'};
 return `<details class="trace"><summary>查看本次已返回的执行记录</summary><ol>${trace.map((t,i)=>`<li data-tool="${esc(t.tool)}" ${sourceAttr('trace['+i+']')}><strong>${esc(labels[t.tool]||t.label||'采购处理记录')}</strong><span class="pill ${t.tool==='understanding_check'?'amber':'green'}">${t.tool==='understanding_check'?(S.understanding?.engine==='unavailable'?'不可用':'待您确认'):'已返回'}</span><p>${esc(humanToolDetail(t.detail))}</p></li>`).join('')}</ol></details>`;
}
function humanToolDetail(detail) {return String(detail||'未提供详细说明').replace(/命中 /g,'找到 ').replace(/(\d+)\s*个\s*SKU/g,'$1 款商品').replace(/SKU/g,'商品').replace(/大模型抽取并通过结构校验/g,'AI 已识别并核对采购条件').replace(/规则解析/g,'规则已识别采购条件').replace(/提取 /g,'识别 ');}
function pendingValidationHTML() {return '<div class="pending-validation" aria-label="待补充的效果验证记录"><p>真实用户反馈 <span>待补充</span></p><p>付费数据 <span>待补充</span></p><p>效率统计 <span>待补充</span></p></div>';}
