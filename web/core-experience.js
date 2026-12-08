'use strict';

// All evidence below comes from the existing response. No simulated progress events.
const expandedReplies = new Set();
function skeletonHTML(label) {
  return `<div class="loading-skeleton" role="status"><span>${esc(label)}</span><div aria-hidden="true" class="skeleton-lines"><i></i><i></i><i></i></div></div>`;
}
function syncComposerState(forced) {
  const input=document.getElementById('chatInput');
  const state=forced || (S.updatingConditions?'updating':S.busy?'sending':S.conditionUpdateFailed?'update-failed':S.failedMessageId?'failed':input.value.trim()?'editing':'idle');
  const waiting=state==='sending'||state==='updating';
  const failed=state==='failed'||state==='update-failed';
  document.getElementById('view-work').dataset.chatState=state;
  input.readOnly=waiting;
  let status=document.getElementById('composerStatus');
  if (!status) {status=document.createElement('p');status.id='composerStatus';status.setAttribute('role','status');document.querySelector('.input-wrap').after(status);}
  status.textContent=state==='updating'?'正在按修改后的条件重新比价，等待服务端返回。':state==='update-failed'?'条件更新未成功，所填条件已保留，请在条件编辑区重新比价。':state==='sending'?'发送中，正在等待服务端响应；尚无实时执行进度。':state==='failed'?'发送未成功，原文已保留。可在失败消息处重试或修改输入。':state==='editing'?'正在编辑，确认需求后发送。':S.messages.some(m=>m.role==='user')?'可补充需求，或点击需求摘要中的条件重新比价。':'支持修改示例后发送。';
  const previous=document.getElementById('planRequestStatus');
  if (previous) previous.remove();
  if (waiting||failed) {
    const hint=document.createElement('div');hint.id='planRequestStatus';hint.className='request-note';hint.setAttribute('role','status');
    if(state==='updating')hint.innerHTML=skeletonHTML('条件更新已提交，正在重新比价。下方为上次返回的方案，暂不能执行。');
    else hint.textContent=state==='sending'?'正在等待本次响应。下方若有方案，为上次返回的结果，暂不能执行。':state==='update-failed'?'条件更新未确认。下方为上次返回的方案，请重试重新比价后再执行。':'本次发送未确认。下方若有方案，为上次返回的结果；请重试或修改条件重新比价后再执行。';
    document.getElementById('mainCol').prepend(hint);
  }
  document.querySelectorAll('[data-act="pick"],[data-act="createTask"],.entry-scenes button').forEach(button=>button.disabled=waiting||failed&&button.dataset.act!=='chooseScene');
  document.querySelectorAll('[data-act="editCondition"],[data-act="editDraft"],[data-act="applyEdit"],[data-act="cancelEdit"],.edit-grid input,.edit-grid select,#repeatAddress').forEach(control=>control.disabled=waiting);
  document.getElementById('sendBtn').disabled=waiting;
  refreshTransparencyState();
}
function inlineMessage(text) {return esc(displayMoneyText(text)).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');}
function richMessage(text) {
  return String(text).split(/(```[\s\S]*?```)/g).map(part=>{
    if(part.startsWith('```')) return `<pre class="message-code" tabindex="0" aria-label="代码内容，可横向滚动"><code>${esc(part.replace(/^```[^\n]*\n?/,'').replace(/```$/,''))}</code></pre>`;
    const lines=part.split('\n');const result=[];
    for(let i=0;i<lines.length;i++) {
      if(lines[i].includes('|') && i+1<lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i+1])) {
        const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim());
        const head=cells(lines[i]);i+=2;const rows=[];
        while(i<lines.length&&lines[i].includes('|')) {rows.push(cells(lines[i]));i++;}i--;
        result.push(`<div class="message-table-wrap" tabindex="0" aria-label="消息表格，可横向滚动"><table class="message-table"><thead><tr>${head.map(x=>`<th>${inlineMessage(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${inlineMessage(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      } else result.push(inlineMessage(lines[i])+(i<lines.length-1?'\n':''));
    }
    return result.join('');
  }).join('');
}
function messageBody(m) {
  if(m.role==='user')return richMessage(m.text);
  const text=String(m.text||'');const key=m.id||m.client_id||'reply-'+S.messages.indexOf(m);
  if(text.length<=600&&text.split('\n').length<=12)return richMessage(text);
  const summary=text.replace(/```[\s\S]*?```/g,'[代码]').replace(/\*\*/g,'').slice(0,180);
  return `<details class="long-reply" data-message-key="${esc(key)}" ${expandedReplies.has(key)?'open':''}><summary><span>${inlineMessage(summary)}…</span><strong>展开 / 收起全部回复（${text.length} 字）</strong></summary><div class="reply-full">${richMessage(text)}</div></details>`;
}
function messageStatus(m) {
  if(!m.client_id)return '';
  return m.delivery==='failed'?`<div class="message-delivery failed" role="alert"><span>${esc(m.failure||'发送失败')}，原文保留。</span><button type="button" class="btn secondary retry-message" data-retry-message="${esc(m.client_id)}">重试这条消息</button></div>`
    :m.delivery==='sending'?'<p class="message-delivery">正在发送这条需求…</p>':'';
}
document.getElementById('chatBody').addEventListener('click',e=>{
  const button=e.target.closest('[data-retry-message]');
  if(button)send(button.dataset.retryMessage);
});
document.getElementById('chatBody').addEventListener('toggle',e=>{
  const key=e.target.dataset?.messageKey;
  if(key) {if(e.target.open)expandedReplies.add(key);else expandedReplies.delete(key);}
},true);
document.getElementById('chatInput').addEventListener('input',()=>syncComposerState());

function quoteSpecs(c) {
  const text=String(c.spec_text||'');const parts=text.split(' · ');
  return {volume:text.match(/\d+ml/)?.[0]||'不适用 / 未提供',shape:parts.find(x=>/方形|圆形/.test(x))||'未提供',material:parts.find(x=>/\bPP\b|\bPE\b|丁腈|PVC|PET/.test(x))||'未提供'};
}
function quoteDifferences(c,best) {
  const a=quoteSpecs(c),b=quoteSpecs(best);const reasons=[];
  for(const [key,label] of [['volume','容量'],['shape','形状'],['material','材质']]) if(a[key]!==b[key]) reasons.push(`${label}不同：此款 ${a[key]}，入选 ${b[key]}`);
  if(c.billable_qty!==best.billable_qty||c.base_unit!==best.base_unit)reasons.push(`起订 ${c.moq}${c.base_unit}，实购 ${c.billable_qty}${c.base_unit}；入选实购 ${best.billable_qty}${best.base_unit}`);
  if(c.spec_text!==best.spec_text&&!reasons.length)reasons.push(`完整规格不同：此款 ${c.spec_text}；入选 ${best.spec_text}`);
  return reasons;
}
function priceComparison(c,best) {
  if(!best||c.sku_id===best.sku_id)return '';
  const differences=quoteDifferences(c,best);
  const comparable=!!c.spec_text&&c.spec_text===best.spec_text&&c.billable_qty===best.billable_qty&&c.base_unit===best.base_unit;
  return `<p class="price-comparison"><strong>方案总额${c.total>=best.total?'高于':'低于'}入选 ¥${money(Math.abs(c.total-best.total))}</strong><span>${comparable?'同规格、同实购数量的含运费总额比较':esc(differences.join('；')||'规格信息不足，不能确认同规格')+'；非同规格或同实购数量的节省金额'}</span></p>`;
}
function coreRecommendation(d) {
  const c=d.candidates.available[0];
  if(!c)return `<section class="card recommendation" data-result-order="recommendation" role="status"><h3>${d.missing.length?'请先补充采购需求':'没有满足全部条件的方案'}</h3><p>${d.missing.length?esc(d.missing[0].question):'不合格方案及原因见下方，可直接修改对应条件重新比价。'}</p><button class="btn primary" data-act="${d.missing.length?'clarify':'editDraft'}">${d.missing.length?'返回对话补充':'修改采购条件'}</button></section>`;
  const checks=[['预算',d.budget==null?'未设置':`¥${money(c.total)} / ¥${money(d.budget)}`],['库存',`${c.stock.toLocaleString('zh-CN')}${c.base_unit} / 需 ${c.billable_qty}${c.base_unit}`],['交期',d.deadline?`${c.eta_text}，截止 ${ts(d.deadline)}`:'未设截止时间'],['规格',c.spec_text]];
  return `<article class="card recommendation" data-result-order="recommendation" aria-label="推荐方案摘要"><div class="results-head"><span class="tag">入选方案 · 待你确认</span><span class="muted">${esc(c.source?.includes("演示")?"演示数据报价":c.source?"已返回报价":"报价来源未提供")}</span></div><h3 ${sourceAttr("draft.candidates.available[0].name")}>${esc(c.name)}</h3><p class="recommended-spec" ${sourceAttr("draft.candidates.available[0].spec_text / billable_qty / base_unit")}>${esc(c.spec_text)}；实购 <strong>${c.billable_qty} ${esc(c.base_unit)}</strong></p><p>供应商：${esc(c.supplier.name)}</p>${quoteSourceHTML(c)}<div class="recommendation-price"><span>含运费总额</span><strong>${evidenceMoney(c.total,"draft.candidates.available[0].total","推荐含运费总额")}</strong></div><p><strong>预计到货：</strong>${evidenceText(c.eta_text||"未提供","draft.candidates.available[0].eta_text","预计到货时间")}</p>${recommendationReasonsHTML(d,c)}<div class="decision-metrics" aria-label="本次处理记录">${decisionMetricsHTML()}</div><button class="btn primary" data-act="pick" data-sku="${esc(c.sku_id)}" ${S.busy?'disabled':''}>核对采购订单 · ¥${money(c.total)}</button>${recommendationBudgetHTML(d,c)}</article><section class="constraint-panel" data-result-order="validation" aria-label="条件校验"><h3>条件校验 · 服务端已通过</h3><dl class="validation-facts">${checks.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl></section>`;
}
function qualifiedTable(d) {
  const best=d.candidates.available[0];
  const cols=['容量','形状','材质','起订量','实购数量','运费'];
  return `<section class="qualified-region" aria-label="合格候选比较"><h3>合格候选比较 <span>${d.candidates.available.length} 个可下单</span></h3>${best?`<div class="spec-comparison-wrap"><table class="spec-comparison"><caption>按固定规格与数量字段比较；总额另列于供应商行。</caption><thead><tr>${cols.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${d.candidates.available.map((c,index)=>{
    const a=quoteSpecs(c),b=quoteSpecs(best);const values=[a.volume,a.shape,a.material,c.moq+' '+c.base_unit,c.billable_qty+' '+c.base_unit,'¥'+money(c.freight)];
    const changed=[a.volume!==b.volume,a.shape!==b.shape,a.material!==b.material,c.moq!==best.moq,c.billable_qty!==best.billable_qty||c.base_unit!==best.base_unit,c.freight!==best.freight];
    return `<tr class="supplier-row"><th colspan="6"><div><strong>${esc(c.supplier.name)}</strong><span>含运费 <b class="num">¥${money(c.total)}</b></span><button class="btn secondary" data-act="pick" data-sku="${esc(c.sku_id)}" ${S.busy?'disabled':''}>核对这款</button></div>${quoteSourceHTML(c,"draft.candidates.available["+index+"]")}${priceComparison(c,best)}</th></tr><tr class="spec-row">${values.map((value,i)=>`<td data-label="${cols[i]}" class="${i>=3?'num ':''}${changed[i]?'key-difference':''}">${esc(value)}${changed[i]?'<small>不同</small>':''}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table></div>`:'<p class="muted">当前没有通过全部条件的候选。</p>'}</section>`;
}
function rejectedRegion(d) {
  const best=d.candidates.available[0];
  const fields={budget:'budget',deadline:'deadline',stock:'qty',quantity:'qty',specification:'volume_ml'};
  return `<aside class="rejected-region" aria-label="不合格方案"><h3>不合格方案 <span>${d.candidates.unavailable.length} 个已排除</span></h3><p>这些方案不能在当前条件下执行，修改条件后会重新校验。</p><ol class="rejected-list">${d.candidates.unavailable.map((c,index)=>{
    const failures=c.constraints?.failures||[];
    return `<li class="rejected-item" data-rejected-sku="${esc(c.sku_id)}" ${sourceAttr("draft.candidates.unavailable["+index+"]")}><div class="rejected-heading"><strong>${esc(c.supplier.name)}</strong><span class="num">参考总额 ¥${money(c.total)}</span></div><p>${esc(c.name)} · ${esc(c.spec_text)}；实购 ${c.billable_qty}${esc(c.base_unit)}</p>${failures.map(f=>{
      const label=f.key==='budget'?`超预算 ¥${money(c.over_amount ?? Math.max(0,c.total-d.budget))}（预算上限 ¥${money(d.budget)}）`:f.key==='deadline'?`交期不满足：预计 ${c.eta_text}，截止 ${ts(d.deadline)}`:f.key==='stock'?`库存不足：库存 ${c.stock}${c.base_unit}，实购需 ${c.billable_qty}${c.base_unit}`:f.reason;
      const field=fields[f.key]||'category';const title=field==='budget'?'修改预算':field==='deadline'?'修改到货时间':field==='qty'?'修改数量，重新核库存':'修改商品规格';
      return `<div class="rejection-reason"><span ${sourceAttr("draft.candidates.unavailable["+index+"].constraints.failures / total / stock / billable_qty")} data-figure="淘汰原因">${esc(label)}</span><button class="link-btn" data-act="editCondition" data-field="${field}">${title}</button></div>`;
    }).join('')}${!failures.length?`<p>${esc((c.rejection_reasons||c.reasons||[]).join('；'))}</p>`:''}${quoteSourceHTML(c,"draft.candidates.unavailable["+index+"]")}${c.constraints?.failures.some(f=>f.key==="budget")?budgetComparisonHTML(d,[{c,path:"draft.candidates.unavailable["+index+"]",label:c.supplier.name}],"淘汰方案与预算"):""}${preferenceExclusionHTML(d,c)}${priceComparison(c,best)}<span class="rejected-status">已排除 · 当前不可执行</span></li>`;
  }).join('')||'<li>本批候选均已通过条件。</li>'}</ol></aside>`;
}
function coreComparison(d) {return qualifiedTable(d)+rejectedRegion(d);}
function coreExecution() {
  if(!S.trace.length)return '';
  const d=S.draft;const all=d?[...d.candidates.available,...d.candidates.unavailable]:[];
  const byTool=tool=>S.trace.find(x=>x.tool===tool);
  const latest=[...S.messages].reverse().find(m=>m.role==='agent'&&m.at);
  const at=latest?.at||S.responseReceivedAt;
  const time=at?tsFull(at):'接口未提供时间';
  const timeLabel=latest?'本次结果记录时间':'本次结果收到时间';
  const records=[];
  if(byTool('parse_intent'))records.push(['理解需求',humanToolDetail(byTool('parse_intent').detail),'来自本次需求识别记录']);
  if(byTool('search_catalog')||byTool('recompute'))records.push(['查询报价',byTool('search_catalog')?humanToolDetail(byTool('search_catalog').detail):`按新条件获得 ${all.length} 个商品报价`,'来自本次报价查询或条件更新记录']);
  if(d&&((byTool('check_slots')&&!d.missing.length)||byTool('recompute')))records.push(['校验条件',`按当前条件校验：${d.candidates.available.length} 款合格，${d.candidates.unavailable.length} 款已排除；核对预算、交期、库存与规格`,'来自本次必要条件与候选校验记录']);
  const best=d?.candidates.available[0];
  if(best&&!d.understanding_blocked)records.push(['生成方案',`${best.supplier.name}，实购 ${best.billable_qty}${best.base_unit}，含运费 ¥${money(best.total)}`,'由已返回的推荐结果确认；不是额外执行步骤']);
  return `<section class="card execution" aria-label="执行状态时间线"><h3>执行状态 · 已返回记录</h3><div class="decision-metrics">${decisionMetricsHTML()}</div><p class="batch-note">处理完成后统一返回记录，未提供每一步的完成时间。以下为本次结果的记录时间，不代表各节点独立完成时间；展示顺序不代表事件先后时间。</p><ol>${records.map(([label,result,evidence])=>`<li><strong>${label}</strong><time>${esc(timeLabel)}：${esc(time)}</time><span>${esc(result)}</span>${label==='理解需求'?identifiedFieldsHTML(byTool('parse_intent')):''}<small>依据：${esc(evidence)}</small></li>`).join('')}</ol>${!records.length?'<p>本次没有可展示的已完成采购节点，请先补充需求或重试。</p>':''}${traceHTML(S.trace)}${pendingValidationHTML()}</section>`;
}
