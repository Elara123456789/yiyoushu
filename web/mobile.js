
(function(){
  'use strict';
  var $ = function(s){ return document.querySelector(s); };
  var state = { sessionId:null, messages:[], draft:null, bootstrap:null, orders:[], tasks:[], memory:null, market:null, busy:false };
  var STATUS = {
    awaiting_confirm:['待确认','amber'], awaiting_payment:['待支付','amber'], payment_unknown:['支付待确认','amber'],
    paid:['已支付','green'], supplier_accepted:['供应商备货','blue'], shipped:['运输中','blue'],
    delivered:['已签收','green'], cancelled:['已取消','gray'], active:['启用中','green'],
    paused:['已暂停','amber'], draft:['待确认需求','amber'], cancelled_task:['已取消','gray']
  };
  var QUICK = [
    '帮我买五百个一千毫升的打包盒，含运费不超过二百元',
    '再买上次那款，数量改成一千个',
    '以后每周五下午三点买五百个同款打包盒',
    '买点打包盒，帮我挑一家'
  ];

  function esc(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function rich(t){ return esc(t).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/\n/g,'<br>'); }
  function money(n){ return '¥'+Number(n||0).toFixed(2); }
  function stamp(ts){ if(!ts) return ''; var d=new Date(ts),p=function(x){return String(x).padStart(2,'0');};
    return p(d.getMonth()+1)+'-'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes()); }
  function st(s){ var v=STATUS[s]||[s||'—','gray']; return '<span class="pill '+v[1]+'">'+esc(v[0])+'</span>'; }
  function toast(msg){ var t=$('#toast'); t.textContent=msg; t.classList.add('on'); clearTimeout(t._tm);
    t._tm=setTimeout(function(){t.classList.remove('on');},2400); }

  function api(path, opts){
    var o=opts||{};
    return fetch(path,{method:o.method||'GET',headers:{'Content-Type':'application/json',...(localStorage.getItem('token')?{Authorization:'Bearer '+localStorage.getItem('token')}:{})},
      body:o.body!==undefined?JSON.stringify(o.body):undefined}).then(function(r){
      return r.json().catch(function(){return {};}).then(function(d){
        if(!r.ok){ var e=new Error(d.message||d.error||('HTTP '+r.status)); e.data=d; throw e; }
        return d;
      });
    });
  }

  function switchTab(name, keepScroll){
    ['home','orders','ops','me'].forEach(function(k){
      var el=$('#screen-'+k); if(el) el.classList.toggle('on',k===name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#tabbar button'),function(b){
      b.classList.toggle('on',b.getAttribute('data-tab')===name);
    });
    // 发送消息后不能把视口拉回顶部，否则对话区被推到屏幕外，新消息看不见。
    if(!keepScroll) $('#viewport').scrollTop=0;
    if(name==='ops')loadOps();
    if(name==='orders'){loadOrders();loadProcure();}
    if(name==='me')api('/api/auth/me').then(d=>{$('#identity').textContent=(d.user?.display_name||'演示游客')+' · '+(d.user?.role||'');}).catch(e=>toast(e.message));
  }

  // 对话区在首页靠下，发送后必须主动把视口与消息列表滚到最新一条，
  // 否则新气泡落在屏幕外，用户会以为"消息没发出去/没显示"。
  var stickChat=false;
  function scrollChatToEnd(){
    var vp=$('#viewport'), box=$('#msgs'), conv=$('#conversation');
    if(box) box.scrollTop=box.scrollHeight;
    if(!vp||!conv) return;
    var top=conv.getBoundingClientRect().top-vp.getBoundingClientRect().top;
    var target=Math.max(0, vp.scrollTop+top-8);
    try{ vp.scrollTo({top:target,behavior:'smooth'}); }catch(e){ vp.scrollTop=target; }
  }

  function openSheet(title,html){
    $('#sheetTitle').textContent=title; $('#sheetBody').innerHTML=html; $('#sheet').classList.add('on');
  }
  function closeSheet(){ $('#sheet').classList.remove('on'); }

  /* ---------------- 会话 / 对话 ---------------- */
  function ensureSession(){
    var saved=null;
    try{ saved=localStorage.getItem('ant.mobile.session'); }catch(e){}
    var use=function(s){ state.sessionId=s.session_id; state.messages=s.messages||[]; state.draft=s.draft||null; };
    if(saved){
      return api('/api/session/'+encodeURIComponent(saved)).then(use).catch(function(){
        return api('/api/session',{method:'POST',body:{}}).then(function(s){
          try{localStorage.setItem('ant.mobile.session',s.session_id);}catch(e){}
          use(s);
        });
      });
    }
    return api('/api/session',{method:'POST',body:{}}).then(function(s){
      try{localStorage.setItem('ant.mobile.session',s.session_id);}catch(e){}
      use(s);
    });
  }

  function renderChat(){
    var html=state.messages.map(function(m){
      var mine=m.role==='user';
      return '<div class="bubble '+(mine?'user':'agent')+'">'+rich(m.text||'')+'</div>';
    }).join('');
    $('#msgs').innerHTML=html||'<div class="empty">暂无消息</div>';
    // 整体重绘后布局已变，滚动必须放到下一帧，否则拿到的是旧高度。
    if(stickChat){ stickChat=false; requestAnimationFrame(scrollChatToEnd); }
    const cards=state.cards||state.messages.filter(m=>m.cards).at(-1)?.cards||[];
    $('#businessCards').replaceChildren(renderBusinessCards(cards,async(c,a)=>{
      try{
        if(a.action==='review'){
          const r=await api('/api/orders',{method:'POST',body:{session_id:state.sessionId,purchase_task_id:c.payload.purchase_task_id}});
          location.href='/order-review.html?order_id='+encodeURIComponent(r.order.id)+'&from=mobile';return;
        }
        const patch={...a.patch,session_id:state.sessionId,task_id:c.payload.purchase_task_id};
        if(a.action==='recalc'||a.action==='edit_draft'){
          if(a.action==='recalc'){const n=prompt('修改第几项？（1 至 '+c.payload.items.length+'）','1');if(n===null)return;patch.item_index=Number(n)-1;}
          const value=prompt(a.label); if(value===null)return;
          patch['budget' in patch?'budget':'qty']=Number(value);
        }
        const result=await api('/api/cards/'+encodeURIComponent(c.id)+'/action',{method:'POST',body:{action:a.action,patch,session_id:state.sessionId}});
        state.cards=result.cards;renderChat();
      }catch(e){toast(e.message)}
    }));
    if(state.sessionId)api('/api/agent-state?session_id='+encodeURIComponent(state.sessionId)).then(showAshu).catch(e=>toast(e.message));
    var list=((state.draft||{}).candidates||{}).available||[];
    if(!list.length){ $('#cands').innerHTML=''; return; }
    $('#cands').innerHTML='<div class="card"><h3>比价结果 · 点「用这家下单」生成订单</h3>'+
      list.slice(0,3).map(function(c){
        return '<div class="cand">'+
          '<div class="row"><b>'+esc(c.name)+'</b><span class="price">'+money(c.total)+'</span></div>'+
          '<div class="meta">'+esc((c.supplier||{}).name||'')+' · '+esc(c.packs_text||'')+' · 含运费 · '+esc(c.eta_text||'')+'</div>'+
          '<div class="row"><span class="muted">'+esc(c.spec_text||'')+'</span>'+
          '<button class="btn sm" type="button" data-act="order" data-sku="'+esc(c.sku_id)+'">用这家下单</button></div>'+
        '</div>';
      }).join('')+'</div>';
  }

  function send(text){
    switchTab('home', true);
    if(state.busy||!text) return;
    state.busy=true;
    stickChat=true;
    var btn=$('#sendBtn'); btn.disabled=true; btn.textContent='…';
    $('#msgs').insertAdjacentHTML('beforeend','<div class="bubble user">'+esc(text)+'</div>');
    $('#msgs').insertAdjacentHTML('beforeend','<div class="bubble agent" id="thinking">阿数正在理解需求、比价…</div>');
    requestAnimationFrame(scrollChatToEnd);
    api('/api/chat',{method:'POST',body:{session_id:state.sessionId,text:text}}).then(function(r){
      state.cards=r.cards;
      return api('/api/session/'+encodeURIComponent(state.sessionId)).then(function(s){
        state.messages=s.messages||[]; state.draft=s.draft||r.draft||null;
        renderChat();
        if((s.task_draft||r.task_draft)) toast('已记录一条周期需求，去「我的」查看');
      });
    }).catch(function(e){
      var t=$('#thinking'); if(t) t.textContent='请求失败：'+e.message+'，可重试。';
      toast(e.message);
    }).then(function(){
      state.busy=false; btn.disabled=false; btn.textContent='发送';
      loadOrders(); loadTasks();
    });
  }

  function placeOrder(sku){
    if(state.busy) return;
    state.busy=true;
    api('/api/orders',{method:'POST',body:{session_id:state.sessionId,sku_id:sku}}).then(function(r){
      location.href='/order-review.html?order_id='+encodeURIComponent(r.order.id)+'&from=mobile';
    }).catch(function(e){ toast('下单失败：'+e.message); }).then(function(){ state.busy=false; });
  }

  /* ---------------- 各页数据 ---------------- */
  function loadBootstrap(){
    return api('/api/bootstrap').then(function(d){
      state.bootstrap=d;
      $('#mePrefs').innerHTML='<div class="kv"><span>收货地址</span><b>'+esc((d.prefs||{}).address||'—')+'</b></div>'+
        '<div class="kv"><span>联系人</span><b>'+esc((d.prefs||{}).contact||'—')+'</b></div>';
      $('#mode-label').textContent=d.provider.ai_mode_label+' · '+d.provider.payment_mode.badge;
      var apLab=$('#agentPayLabel');
      if(apLab) apLab.textContent=(d.provider&&d.provider.agent_pay_label)||'官方 Agent Pay · 未实现 · 待授权';
      $('#meEnv').innerHTML='<div class="kv"><span>支付通道</span><b>'+esc((d.provider||{}).label||'—')+'</b></div>'+
        '<div class="kv"><span>理解引擎</span><b>'+esc(((d.understanding||{}).mode)||'—')+'</b></div>'+
        '<div class="kv"><span>商品库</span><b>'+((d.catalog||[]).length)+' 个 SKU</b></div>'+
        '<div class="kv"><span>服务地址</span><b>127.0.0.1:8787</b></div>';
    }).catch(function(e){ $('#meEnv').innerHTML='<div class="empty">读取失败：'+esc(e.message)+'</div>'; });
  }

  function loadHome(){
    return Promise.all([api('/api/orders'),api('/api/tasks'),api('/api/memory'),api('/api/market')]).then(function(rs){
      var orders=rs[0].orders||[], tasks=rs[1].tasks||[], mem=rs[2], market=rs[3];
      state.market=market;
      $('#statOrders').textContent=orders.length;
      $('#statTasks').textContent=tasks.length;
      $('#statMemory').textContent=(mem.items||[]).length+(mem.suppliers||[]).length;
      $('#homeBrief').textContent=orders.length
        ? ('今天已有 '+orders.length+' 笔采购订单，最近一笔 '+orders[0].no+'。有需要直接说一句就行。')
        : '今天的采购还没开始。说一句「500个1000ml打包盒」就能比价下单。';
      var quick=QUICK.map(function(q,i){
        return '<button class="chip'+(i===0?' primary':'')+'" type="button" data-act="say" data-text="'+esc(q)+'">'+esc(q.length>18?q.slice(0,18)+'…':q)+'</button>';
      }).join('');
      $('#quickHome').innerHTML=quick;
      $('#quickChat').innerHTML=QUICK.map(function(q){
        return '<button class="chip" type="button" data-act="say" data-text="'+esc(q)+'">'+esc(q.length>14?q.slice(0,14)+'…':q)+'</button>';
      }).join('');
      var locals=(market.merchants||[]).filter(function(m){return m.kind==='local';});
      $('#supRail').innerHTML=locals.length?locals.map(function(m){
        return '<button class="sup" type="button" data-act="merchant" data-id="'+esc(m.id)+'">'+
          '<b>'+esc(m.name)+'</b><small>'+esc(m.subtitle||'')+'</small>'+
          '<span class="tag">'+esc(m.kindLabel||'')+'</span></button>';
      }).join(''):'<div class="empty">暂无可下单节点</div>';
      var drafts=tasks.filter(function(t){return t.status==='draft';});
      $('#homeTasks').innerHTML=drafts.length?drafts.map(function(t){
        return '<div class="list-item" data-act="tab" data-tab="me"><div class="row"><b>'+esc(t.title||t.name||'待确认需求')+'</b>'+st(t.status)+'</div>'+
          '<div class="muted">'+esc(t.rule_text||t.rule||t.raw_text||'去「我的」查看完整信息')+'</div></div>';
      }).join(''):'<div class="empty">暂无待确认需求。可以在对话里说「以后每周五买五百个打包盒」。</div>';
      renderMeTasks(tasks); renderMeMemory(mem);
    }).catch(function(e){ toast('首页数据读取失败：'+e.message); });
  }

  function renderMeTasks(tasks){
    $('#meTasks').innerHTML=tasks.length?tasks.map(function(t){
      return '<div class="kv"><span>'+st(t.status)+'</span><b>'+esc(t.title||t.name||t.id||'周期任务')+'</b></div>';
    }).join(''):'<div class="empty">暂无周期任务</div>';
  }
  function renderMeMemory(mem){
    var rows=[];
    (mem.items||[]).slice(0,6).forEach(function(x){ rows.push('<div class="kv"><span>常用商品</span><b>'+esc(x.name||x.sku_id||x.id)+'</b></div>'); });
    (mem.suppliers||[]).slice(0,6).forEach(function(x){ rows.push('<div class="kv"><span>常用供应商</span><b>'+esc(x.name||x.id)+'</b></div>'); });
    if(mem.last_order) rows.push('<div class="kv"><span>上一单</span><b>'+esc(mem.last_order.no||mem.last_order.id)+'</b></div>');
    $('#meMemory').innerHTML=rows.length?rows.join(''):'<div class="empty">还没有采购记忆，下单后会慢慢攒起来</div>';
  }

  function loadOrders(){
    return api('/api/orders').then(function(d){
      state.orders=d.orders||[];
      $('#statOrders').textContent=state.orders.length;
      $('#orderList').innerHTML=state.orders.length?state.orders.map(function(o){
        var it=(o.items||[])[0]||{};
        return '<div class="list-item" data-act="order-detail" data-id="'+esc(o.id)+'">'+
          '<div class="row"><b>'+esc(o.no||o.id)+'</b>'+st(o.status)+'</div>'+
          '<div class="muted">'+esc(it.name||'采购品项')+' · '+esc((it.supplier||{}).name||'')+'</div>'+
          '<div class="row" style="margin-top:6px"><span class="muted">'+stamp(o.created_at)+'</span><b style="color:var(--brand)">'+money(o.total)+'</b></div>'+
        '</div>';
      }).join(''):'<div class="empty">还没有订单。去「对话」说一句要买什么。</div>';
    }).catch(function(e){ $('#orderList').innerHTML='<div class="empty">读取失败：'+esc(e.message)+'</div>'; });
  }

  function loadTasks(){ return api('/api/tasks').then(function(d){ renderMeTasks(d.tasks||[]); }).catch(function(){}); }

  function openOrder(id){
    api('/api/orders/'+encodeURIComponent(id)).then(function(d){
      var o=d.order||{}, p=d.payment||{};
      var items=(o.items||[]).map(function(it){
        return '<div class="kv"><span>'+esc(it.name)+'</span><b>'+esc(it.packs_text||'')+' · '+money(it.total)+'</b></div>';
      }).join('');
      var html='<div class="card"><h3>'+esc(o.no||o.id)+' '+st(o.status)+'</h3>'+
        '<div class="kv"><span>创建时间</span><b>'+esc(stamp(o.created_at))+'</b></div>'+
        '<div class="kv"><span>商品金额</span><b>'+money(o.goods_amount)+'</b></div>'+
        '<div class="kv"><span>运费</span><b>'+money(o.freight)+'</b></div>'+
        '<div class="kv"><span>含运费总额</span><b>'+money(o.total)+'</b></div>'+
        '<div class="kv"><span>预算上限</span><b>'+money(o.budget)+'</b></div>'+items+'</div>'+
        '<div class="card"><h3>支付单</h3>'+
        '<div class="kv"><span>状态</span><b>'+esc(p.status||'无支付单')+'</b></div>'+
        '<div class="kv"><span>通道</span><b>'+esc(d.provider||'—')+'</b></div>'+
        (p.pay_url?'<a class="btn" style="margin-top:10px" href="'+esc(p.pay_url)+'" target="_blank" rel="noopener">'+(p.is_real||(p.payment_mode==='sandbox_page_pay')?'打开支付宝收银台 ↗':'打开模拟收银台 ↗')+'</a>':'')+
        '<p class="muted" style="margin:9px 0 0">'+(p.is_real||(p.payment_mode==='sandbox_page_pay')?'支付宝收银台（'+(p.payment_mode==='sandbox_page_pay'?'沙箱环境':'生产环境')+'），支付结果以服务端通知/查询为准。':'模拟网关，不发生真实资金交易。')+'付完点「刷新状态」。</p></div>';
      openSheet('订单详情',html);
    }).catch(function(e){ toast(e.message); });
  }

  function openMerchant(id){
    api('/api/market/'+encodeURIComponent(id)).then(function(m){
      return api('/api/inquiries?merchant_id='+encodeURIComponent(id)).then(function(h){ return {m:m,h:h}; });
    }).then(function(r){
      var m=r.m, hist=(r.h.inquiries||[]);
      var cap=m.capability||{};
      var rows=(cap.rows||[]).map(function(x){
        return '<tr><td>'+esc(x.name)+'<div class="muted">'+esc(x.spec||'')+'</div></td>'+
          '<td>'+esc(x.moq||'')+'<div class="muted">'+esc(x.price||'')+'</div></td>'+
          '<td>'+esc(x.stock||'')+'<div class="muted">'+esc(x.lead||'')+'</div></td>'+
          '<td><button class="btn ghost sm" type="button" data-act="inquiry" data-merchant="'+esc(m.id)+'" data-item="'+esc(x.inquiryItem||x.name)+'">询价</button></td></tr>';
      }).join('');
      var about=(m.about||[]).map(function(a){ return '<div class="kv"><span>'+esc(a.label)+'</span><b>'+esc(a.value)+'</b></div>'; }).join('');
      var html='<div class="card"><h3>'+esc(m.name)+' <span class="pill blue">'+esc(m.kindLabel||'')+'</span></h3>'+
        '<div class="muted">'+esc(m.subtitle||'')+'</div><div style="margin-top:8px">'+about+'</div></div>'+
        '<div class="card"><h3>'+esc(cap.title||'供应能力清单')+'</h3>'+
        '<div class="muted" style="margin-bottom:8px">'+esc(cap.note||'')+'</div>'+
        (rows?'<table class="table"><thead><tr><th>品项 / 规格</th><th>起订 / 单价</th><th>库存 / 交期</th><th></th></tr></thead><tbody>'+rows+'</tbody></table>':'<div class="empty">该节点为资料型节点，无报价与库存</div>')+'</div>'+
        '<div class="card"><h3>询价记录</h3>'+
        (hist.length?hist.map(function(i){ return '<div class="kv"><span>'+esc(stamp(i.created_at))+'</span><b>'+esc(i.message)+'</b></div>'; }).join(''):'<div class="empty">还没有询价记录</div>')+
        '<p class="muted" style="margin:8px 0 0">演示环境没有商家侧，不会有真人回复，仅记录消息。</p></div>';
      openSheet('商家详情',html);
    }).catch(function(e){ toast(e.message); });
  }

  function sendInquiry(merchantId,item){
    var msg='想询价：'+item+'，请问起订量、含运费单价与交期？';
    api('/api/inquiries',{method:'POST',body:{merchant_id:merchantId,item:item,message:msg}}).then(function(){
      toast('询价已记录'); openMerchant(merchantId);
    }).catch(function(e){ toast('询价失败：'+e.message); });
  }

  /* ---------------- 事件 ---------------- */
  document.addEventListener('click',function(ev){
    var el=ev.target.closest('[data-act]'); if(!el) return;
    var act=el.getAttribute('data-act');
    if(act==='tab'){ switchTab(el.getAttribute('data-tab')); }
    else if(act==='say'){
      var text=el.getAttribute('data-text')||''; switchTab('home');
      $('#chatInput').value=text; $('#chatInput').focus();
    }
    else if(act==='order'){ placeOrder(el.getAttribute('data-sku')); }
    else if(act==='order-detail'){ location.href='/order-review.html?order_id='+encodeURIComponent(el.getAttribute('data-id'))+'&from=mobile'; }
    else if(act==='merchant'){ openMerchant(el.getAttribute('data-id')); }
    else if(act==='inquiry'){ sendInquiry(el.getAttribute('data-merchant'),el.getAttribute('data-item')); }
    else if(act==='close-sheet'){ closeSheet(); }
    else if(act==='refresh-orders'){ loadOrders().then(function(){toast('订单状态已刷新');}); }
    else if(act==='refresh-all'){ refreshAll().then(function(){toast('全部数据已刷新');}); }
  });
  $('#sheet').addEventListener('click',function(ev){ if(ev.target===$('#sheet')) closeSheet(); });
  $('#sendBtn').addEventListener('click',function(){
    var v=$('#chatInput').value.trim(); if(!v) return; $('#chatInput').value=''; send(v);
  });
  $('#chatInput').addEventListener('keydown',function(ev){
    if(ev.key==='Enter'){ ev.preventDefault(); var v=this.value.trim(); if(v){this.value='';send(v);} }
  });

  $('#joint-plan').onclick=async()=>{
    try{
      const {inventory}=await api('/api/inventory');
      const calc=await api('/api/replenish/calc',{method:'POST',body:{}}).catch(()=>({items:[]}));
      const form=$('#joint-form');form.replaceChildren();form.hidden=false;
      const fields=inventory.map(i=>{
        const suggestion=calc.items.find(row=>row.sku_id===i.sku_id);
        const label=document.createElement('label'),input=document.createElement('input');
        label.textContent=i.name+' · 在库 '+i.on_hand+i.unit+'，采购数量';
        input.type='number';input.min=0;input.value=suggestion?.suggest_qty??'';input.required=true;
        label.append(input);form.append(label);return {i,input};
      });
      const budget=document.createElement('input');budget.type='number';budget.min=0;budget.placeholder='总预算（元）';
      const submit=document.createElement('button');submit.textContent='按实填数量生成清单';submit.className='btn';form.append(budget,submit);
      form.onsubmit=async e=>{e.preventDefault();try{
        const items=fields.map(({i,input})=>({sku_id:i.sku_id,qty:input.valueAsNumber,qty_unit:i.unit})).filter(row=>row.qty>0);
        if(!items.length)throw Error('请填写至少一项采购数量。');
        const task=await api('/api/purchase-tasks',{method:'POST',body:{session_id:state.sessionId,items,budget:budget.value===''?null:budget.valueAsNumber}});
        const rec=await api('/api/purchase-tasks/'+task.id);
        state.cards=[{id:rec.id,card_type:'purchase_list',payload:{...rec,purchase_task_id:rec.id},actions:[{action:'recalc',label:'改数量',patch:{item_index:0}},{action:'review',label:'去审核'}],source_ref:rec.source_ref}];
        renderChat();$('#businessCards').scrollIntoView();
      }catch(error){toast(error.message);}};
    }catch(error){toast(error.message);}
  };
  function panel(box,title,lines,source){
    const card=document.createElement('article');card.className='card';
    const heading=document.createElement('h3');heading.textContent=title;card.append(heading);
    for(const row of lines.length?lines:['—']){const line=document.createElement('p');line.textContent=row;card.append(line);}
    if(source){const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='数据来源';details.append(summary,document.createTextNode(source));card.append(details);}
    box.append(card);return card;
  }
  async function loadProcure(){
    const box=$('#procureData');try{
      const [lists,sup,tasks]=await Promise.all(['/api/purchase-tasks','/api/suppliers','/api/tasks'].map(p=>api(p)));
      box.replaceChildren();
      panel(box,'采购清单',lists.purchase_tasks.map(t=>(t.items||[]).length+' 项 · ¥'+t.total+' · '+t.status));
      panel(box,'供应商',sup.suppliers.map(s=>s.name));panel(box,'周期任务',tasks.tasks.map(t=>t.title));
    }catch(e){box.textContent=e.message;}
  }
  async function loadOps(){
    const box=$('#opsData');try{
      const [stock,alerts,weekly]=await Promise.all(['/api/inventory','/api/alerts','/api/reports/weekly'].map(p=>api(p)));
      box.replaceChildren();
      for(const item of stock.inventory){
        const card=panel(box,item.name,['库存 '+item.on_hand+item.unit,'日均消耗 '+(item.daily_usage??'待确认')],item.source_ref);
        for(const [title,action,field] of [['盘点','check','actual_qty'],['确认日均消耗','estimate','daily_usage']]){
          const button=document.createElement('button');button.className='chip';button.textContent=title;
          button.onclick=async()=>{const answer=prompt(title+'（'+item.unit+'）');if(answer===null||answer.trim()==='')return;
            try{await api('/api/inventory/'+item.id+'/'+action,{method:'POST',body:{[field]:Number(answer),confirmed:true}});await loadOps();}
            catch(e){toast(e.message);}
          };card.append(button);
        }
      }
      panel(box,'异常提醒',alerts.alerts.map(i=>i.change_pct!=null?'供应商报价变动 '+i.change_pct+'%':i.message||i.title||i.type));
      const restock=await api('/api/replenish/calc',{method:'POST',body:{}}).catch(e=>({message:e.message}));
      panel(box,'建议补货',(restock.items||[]).map(i=>i.name+' · '+(i.suggest_qty??'—')).concat(restock.message?[restock.message]:[]));
      const labels={week_purchase:'本周采购额',last_week_purchase:'上周采购额',pending_receipt_amount:'待收货金额',stock_anomaly_count:'库存异常数',task_runs:'任务执行次数',savings:'可核实节省额',by_category:'品类支出',supplier_distribution:'供应商分布',price_changes:'本周价格变动'};
      for(const [key,label] of Object.entries(labels)){
        const metric=weekly[key];if(!metric)continue;
        let lines=[];
        if(Array.isArray(metric.value))lines=metric.value.map(i=>i.sku_id+' · '+i.change_pct+'%');
        else if(metric.value && typeof metric.value==='object')lines=Object.entries(metric.value).map(([k,v])=>k+' · ¥'+v);
        else if(metric.value!=null)lines=[String(metric.value)];
        panel(box,label,lines,metric.source_ref);
      }
    }catch(error){box.textContent=error.message;}
  }
  $('#loginForm').onsubmit=async e=>{e.preventDefault();try{
    const login=await api('/api/auth/login',{method:'POST',body:Object.fromEntries(new FormData(e.target))});
    localStorage.setItem('token',login.token);localStorage.removeItem('ant.mobile.session');location.reload();
  }catch(error){toast(error.message);}};
  $('#reset-demo').onclick=async()=>{if(!confirm('备份后重置演示店铺的订单、任务和库存？'))return;
    try{await api('/api/demo/reset',{method:'POST',body:{}});localStorage.removeItem('ant.mobile.session');location.reload();}catch(error){toast(error.message);}
  };
  if(window.visualViewport){
    const resize=()=>document.documentElement.style.setProperty('--visible-height',visualViewport.height+'px');
    visualViewport.addEventListener('resize',resize);resize();
  }
  function tick(){
    var d=new Date(); $('#clock').textContent=d.getHours()+':'+String(d.getMinutes()).padStart(2,'0');
    $('#homeDate').textContent=(d.getMonth()+1)+'月'+d.getDate()+'日 · 中山';
  }

  function refreshAll(){
    return Promise.all([loadBootstrap(),loadHome(),loadOrders(),loadTasks()]).then(function(){
      return api('/api/session/'+encodeURIComponent(state.sessionId));
    }).then(function(s){ state.messages=s.messages||[]; state.draft=s.draft||null; renderChat(); })
      .catch(function(){});
  }

  tick(); setInterval(tick,30000);
  ensureSession().then(function(){ renderChat(); return refreshAll(); })
    .catch(function(e){ toast('初始化失败：'+e.message); });
})();
