'use strict';
(async function(){
 const id=new URLSearchParams(location.search).get('order_id'), msg=document.getElementById('message');
 const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 async function api(path,body){const token=localStorage.getItem('token');const r=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});const v=await r.json();if(!r.ok)throw Error(v.message||v.error||'请求失败');return v;}
 if(!id){msg.textContent='缺少订单编号，请返回采购页。';return}
 const from=new URLSearchParams(location.search).get('from');
 const back=from==='mobile'?'/mobile.html':from==='shop'?'/shop.html':'/';
 document.querySelectorAll('a[href="/"]').forEach(a=>a.href=back);
 const endpoint='/api/orders/'+encodeURIComponent(id);
 async function showProgress(detail) {
   const section=document.getElementById('content');
   section.hidden=false;
   section.replaceChildren();
   const heading=document.createElement('h2');
   const labels={awaiting_payment:'待支付',paid:'已支付，待发货',shipped:'已发货，待收货',received:'已收货',cancelled:'已取消'};
   document.querySelector('h1').textContent=detail.receipt?'收货凭证':'订单进度';
   document.querySelector('main > p').textContent=detail.fulfillment?'模拟履约':'支付状态由服务端确认。';
   heading.textContent=detail.order.no+' · '+(labels[detail.order.status]||detail.order.status);
   section.append(heading);
   // ---- Agent Pay 模拟流程：状态时间线 + 授权 / 发起 / 处理中 ----
   if(detail.payment && !detail.payment.is_real){
     const p=detail.payment, af=p.agent_pay_flow||{}, flow=p.flow||[];
     const box=document.createElement('div');box.className='agent-pay';
     const t=document.createElement('h3');t.textContent='Agent Pay 支付流程（模拟场景 · 非真实交易）';box.append(t);
     const mode=document.createElement('p');mode.className='mode-line';
     mode.textContent=af.scenario==='agent_pay_simulated'?'场景：模拟 Agent Pay · 官方 Agent Pay 未接入（待授权）':'场景：'+(p.label||'');
     box.append(mode);
     const ol=document.createElement('ol');ol.className='flow';
     for(const f of flow){const li=document.createElement('li');li.className='stage stage-'+f.stage;li.textContent=f.text+(f.at?' · '+new Date(f.at).toLocaleTimeString('zh-CN'):'');ol.append(li);}
     box.append(ol);
     if(detail.order.status==='awaiting_payment' && p.status!=='processing' && !['failed','closed','refund_needed','expired'].includes(p.status)){
       const b=document.createElement('button');
       if(!af.authorized){b.textContent='授权 Agent 支付';b.onclick=async()=>{b.disabled=true;try{await api('/api/payments/'+p.id+'/authorize',{});await showProgress(await api(endpoint));}catch(e){msg.textContent=e.message;b.disabled=false;}};}
       else{b.textContent='发起 Agent Pay';b.onclick=async()=>{b.disabled=true;try{await api('/api/payments/'+p.id+'/execute',{});await showProgress(await api(endpoint));}catch(e){msg.textContent=e.message;b.disabled=false;}};}
       box.append(b);
     }
     if(p.status==='processing'){
       const left=af.expires_at?Math.max(0,Math.ceil((af.expires_at-Date.now())/1000)):null;
       const s=document.createElement('p');s.className='processing';s.textContent='支付处理中，正在等待网关确认…'+(left!=null?'（剩余 '+left+' 秒）':'');box.append(s);
       window.__payPoll=(window.__payPoll||0)+1;
       if(window.__payPoll<12)setTimeout(async()=>{try{await showProgress(await api(endpoint));}catch(_){}},1500);
     }else if(p.status==='expired'){
       const s=document.createElement('p');s.className='expired';s.textContent='支付已超时关闭，本次支付未入账。请返回采购清单重新下单。';box.append(s);
       window.__payPoll=0;
     }else if(p.status==='failed'){
       const s=document.createElement('p');s.className='failed';s.textContent='支付失败，本次支付未入账。请返回采购清单重新下单。';box.append(s);
       window.__payPoll=0;
     }else{window.__payPoll=0;}
     section.append(box);
   }
   if(detail.receipt){
     for(const row of detail.receipt.received_qty){
       const item=detail.order.items.find(item=>item.sku_id===row.sku_id);
       const line=document.createElement('p');line.textContent=(item?.name||row.sku_id)+' · 实收 '+row.received_qty+(item?.base_unit||'');section.append(line);
     }
     const shortages=detail.receipt.shortage_damage.map(note=>typeof note==='string'?note:note.note||note.reason||'已记录');
     const note=document.createElement('p');note.textContent='缺货或破损：'+(shortages.join('，')||'无记录');section.append(note);
   }
   for(const node of detail.fulfillment?.nodes||[]){
     const line=document.createElement('p');line.textContent=node.text;section.append(line);
   }
   msg.textContent=detail.receipt?'已收货，不重复入库。':'';
   if(detail.order.status==='awaiting_payment' && detail.payment?.pay_url){
     const link=document.createElement('a');link.href=detail.payment.pay_url;link.textContent=detail.payment.is_real?'查看支付宝收银台':'进入模拟收银台';section.append(link);
   }
   if(detail.order.status==='awaiting_payment' && detail.payment?.payment_mode==='mock_ui'){
     for(const [label,outcome] of [['模拟支付成功','success'],['模拟支付失败','fail']]){
       const button=document.createElement('button');button.textContent=label;
       button.onclick=async()=>{try{await api('/api/payments/'+detail.payment.id+'/simulate',{outcome});await showProgress(await api(endpoint));}catch(e){msg.textContent=e.message;}};section.append(button);
     }
     if(detail.payment.status==='failed')msg.textContent='模拟支付失败，可重试或返回采购页。';
   }
   if(detail.order.report_brief){
     if(detail.order.status==='paid'){heading.textContent=detail.order.no+' · 服务费已支付';msg.textContent='请按约定渠道联系商户领取报告。';}
     return;
   }
   if(!['paid','shipped'].includes(detail.order.status)) return;
   const ship=detail.order.status==='paid';
   const fields=[];
   if(!ship) for(const item of detail.order.items){
     const label=document.createElement('label'),input=document.createElement('input');
     label.textContent=item.name+' 实收数量（'+item.base_unit+'）';
     input.type='number';input.min=0;input.max=item.billable_qty;input.value=item.billable_qty;
     label.append(input);section.append(label);fields.push({item,input});
   }
   const note=document.createElement('input');
   if(!ship){note.placeholder='缺货或破损说明';section.append(note);}
   const button=document.createElement('button');button.textContent=ship?'确认发货（模拟履约）':'确认收货并入库';section.append(button);
   button.onclick=async()=>{
     button.disabled=true;
     try{
       const payload=ship?{}:{received_qty:fields.map(({item,input})=>({sku_id:item.sku_id,qty:input.valueAsNumber})),shortage_damage:note.value?[note.value]:[]};
       await api(endpoint+(ship?'/ship':'/receive'),payload);
       await showProgress(await api(endpoint));
     }catch(error){msg.textContent=error.message;button.disabled=false;}
   };
 }
 try{const detail=await api(endpoint);if(detail.order.status!=='awaiting_confirm'){await showProgress(detail);return;}const r=await api('/api/orders/'+encodeURIComponent(id)+'/review',{}),o=r.order,q=r.quote;
 document.getElementById('mode').textContent='支付模式：'+(r.payment_mode.label||r.payment_mode.mode||JSON.stringify(r.payment_mode));
 // 当前订单商品来自 catalog.js 的演示商品库，供应商名称不代表支付宝实际收款账户。
 document.getElementById('items').innerHTML=o.items.map(i=>'<p><strong>'+esc(i.name)+'</strong><br>'+esc(i.spec_text)+' · '+esc(i.billable_qty)+esc(i.base_unit)+(o.report_brief?'<br>服务提供方：':'<br>商品供应商（演示数据）：')+esc(i.supplier?.name)+'</p>').join('');
 const rows=[['货款','¥'+Number(q.goods_amount).toFixed(2)],['运费','¥'+Number(q.freight).toFixed(2)],['总额（服务端计算）','¥'+Number(q.total).toFixed(2)],['收货信息',o.address],['交期',o.deadline_text],['报价有效期',new Date(q.quote_valid_until).toLocaleString('zh-CN')],['方案来源',q.source_ref]];
 if(o.report_brief){rows[0][0]='报告服务费';rows.splice(3,2,['报告需求',o.report_brief],['交付时限','付款后 '+o.items[0].lead_time_hours+' 小时内']);}
 document.getElementById('details').innerHTML=rows.map(([a,b])=>'<dt>'+esc(a)+'</dt><dd>'+esc(b)+'</dd>').join('');
 msg.textContent='';document.getElementById('content').hidden=false;
 document.getElementById('confirm').onclick=async function(){this.disabled=true;try{const c=await api('/api/orders/'+encodeURIComponent(id)+'/confirm',{review_token:r.review_token,idempotency_key:'review-'+id});if(c.payment?.pay_url)location.href=c.payment.pay_url;else await showProgress(await api(endpoint))}catch(e){msg.textContent=e.message;document.getElementById('retry').hidden=false;this.disabled=true}};
 document.getElementById('cancel').onclick=async function(){try{await api('/api/orders/'+encodeURIComponent(id)+'/cancel',{});location.href=back}catch(e){msg.textContent=e.message}};
 }catch(e){msg.textContent=e.message;document.getElementById('retry').hidden=false}
})();
