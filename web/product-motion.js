'use strict';
// Presentation hooks only: no requests, prices, progress or business state mutations.
(()=>{
 const reduce=matchMedia('(prefers-reduced-motion: reduce)');
 const active=new Map();let pending=false,previous=null,entryPlayed=false;
 let reflectionTarget=null,reflectionLayer=null,reflectionLight=null,reflectionBounds=null,reflectionFrame=0,reflectionPoint=null;
 const allowed=()=>!reduce.matches&&!document.hidden&&document.documentElement.dataset.productMotion!=='off';
 function stop(){for(const a of active.values())a.cancel();active.clear();clearReflection();}
 function play(el,frames,duration=240){
  if(!el||!allowed()||(el.closest('#view-work')&&document.querySelector('.app').dataset.view!=='work'))return;
  active.get(el)?.cancel();active.delete(el);
  const state=document.getElementById('view-work').dataset.chatState;
  const limit=['sending','updating'].includes(state)?1:2;
  while(active.size>=limit){const [key,a]=active.entries().next().value;a.cancel();active.delete(key);}
  const a=el.animate(frames,{duration,easing:'cubic-bezier(.2,.8,.2,1)'});
  active.set(el,a);a.finished.catch(()=>{}).finally(()=>{if(active.get(el)===a)active.delete(el);});
 }
 const snapshot=()=>({budget:S.draft?.budget,qty:S.draft?.qty,price:S.draft?.candidates?.available?.[0]?.total,sku:S.draft?.candidates?.available?.[0]?.sku_id});
 const originalSync=syncComposerState;
 syncComposerState=function(forced){
  originalSync(forced);
  const state=document.getElementById('view-work').dataset.chatState;
  const waiting=state==='sending'||state==='updating';
  if(waiting){
   const toggle=document.createElement('button');toggle.className='link-btn';toggle.type='button';
   const label=()=>toggle.textContent=document.documentElement.dataset.productMotion==='off'?'启用装饰动效':'停止装饰动效';label();
   toggle.onclick=()=>{document.documentElement.dataset.productMotion=document.documentElement.dataset.productMotion==='off'?'on':'off';if(!allowed())stop();label();};
   document.getElementById('composerStatus').append(toggle);
  }
  if(waiting&&!pending){stop();previous=snapshot();}
  if(pending&&!waiting&&!['failed','update-failed'].includes(state)){
   const current=snapshot(),card=document.querySelector('.recommendation');
   play(card,[{opacity:.72,transform:'translateY(6px)'},{opacity:1,transform:'none'}]);
   if(previous&&(previous.price!==current.price||previous.budget!==current.budget||previous.qty!==current.qty)){
    const target=document.querySelector(previous.price!==current.price?'.recommendation-price':'.requirement-summary');
    // One highlight alongside one result reveal; never animate the number itself.
    play(target,[{opacity:.45},{opacity:1}],420);
   }
  }
  pending=waiting;
  if(!entryPlayed&&document.querySelector('#view-work.is-empty')){
   entryPlayed=true;play(document.querySelector('.procurement-art'),[{opacity:.3,transform:'translateY(8px)'},{opacity:1,transform:'none'}],380);
   play(document.querySelector('.input-wrap'),[{opacity:.65},{opacity:1}],380);
  }
 };
 document.addEventListener('visibilitychange',()=>{document.documentElement.dataset.motionPaused=String(document.hidden);if(document.hidden)stop();});
 reduce.addEventListener('change',()=>{if(reduce.matches)stop();});
 document.addEventListener('click',e=>{if(e.target.closest('.tab,.workspace-switch button,.x-btn,[data-sheet-action="close"]'))stop();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')stop();});
 // Native details open state is immediate; fading content does not animate its layout.
 document.addEventListener('toggle',e=>{if(e.target.tagName==='DETAILS'&&e.target.open)play(e.target,[{opacity:.65},{opacity:1}],160);},true);
 const originalPanel=setWorkspacePanel;
 setWorkspacePanel=function(panel){stop();originalPanel(panel);play(document.querySelector(panel==='plan'?'.col-main':'.col-chat'),[{opacity:.65},{opacity:1}],160);};
 window.addEventListener('pagehide',stop);
 let confirmationReturned=false;
 const originalApi=api;
 api=async function(path,options){const result=await originalApi(path,options);if(options?.method==='POST'&&/^\/api\/orders\/[^/]+\/confirm$/.test(path)&&result.payment)confirmationReturned=true;return result;};
 new MutationObserver(()=>{
  const modal=document.querySelector('#modalRoot .modal');
  if(!confirmationReturned||!modal)return;
  confirmationReturned=false;
  const receipt=document.createElement('p');receipt.className='confirmation-receipt';receipt.setAttribute('role','status');receipt.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 4 4 10-10"/></svg>复核通过，支付单已生成；尚未付款。';
  modal.prepend(receipt);stop();play(receipt,[{opacity:.3,transform:'scale(.98)'},{opacity:1,transform:'none'}]);
 }).observe(document.getElementById('modalRoot'),{childList:true});

 // A single local light follows a real mouse/pen; text stays above it.
 function clearReflection(){
  if(reflectionFrame)cancelAnimationFrame(reflectionFrame);
  reflectionFrame=0;reflectionPoint=null;reflectionBounds=null;
  reflectionTarget?.classList.remove('surface-reflective');reflectionLayer?.remove();
  reflectionTarget=null;reflectionLayer=null;reflectionLight=null;
 }
 function moveReflection(e){
  const waiting=['sending','updating'].includes(document.getElementById('view-work').dataset.chatState);
  const target=e.target.closest?.('.recommendation,.input-wrap');
  if(!allowed()||active.size||waiting||!target||!['mouse','pen'].includes(e.pointerType)){clearReflection();return;}
  if(target!==reflectionTarget){
   clearReflection();reflectionTarget=target;
   // One measurement on entry; no layout reads in the animation frame.
   reflectionBounds=target.getBoundingClientRect();
   reflectionLayer=document.createElement('span');reflectionLayer.className='surface-glint';reflectionLayer.setAttribute('aria-hidden','true');
   reflectionLight=document.createElement('span');reflectionLight.className='surface-glint-light';reflectionLayer.append(reflectionLight);
   target.classList.add('surface-reflective');target.prepend(reflectionLayer);
  }
  reflectionPoint={x:e.clientX-reflectionBounds.left,y:e.clientY-reflectionBounds.top};
  if(reflectionFrame)return;
  reflectionFrame=requestAnimationFrame(()=>{
   reflectionFrame=0;
   if(!allowed()||!reflectionTarget?.isConnected||!reflectionPoint){clearReflection();return;}
   reflectionLight.style.transform=`translate3d(${reflectionPoint.x}px,${reflectionPoint.y}px,0) translate(-50%,-50%)`;
   reflectionLayer.style.opacity='1';
  });
 }
 const reflectionEvents=new AbortController(),reflectionOptions={passive:true,signal:reflectionEvents.signal};
 document.addEventListener('pointermove',moveReflection,reflectionOptions);
 document.addEventListener('pointerout',e=>{
  if(reflectionTarget&&!reflectionTarget.contains(e.relatedTarget)){
   if(reflectionFrame)cancelAnimationFrame(reflectionFrame);reflectionFrame=0;
   if(reflectionLayer)reflectionLayer.style.opacity='0';
  }
 },reflectionOptions);
 document.addEventListener('scroll',clearReflection,{...reflectionOptions,capture:true});
 window.addEventListener('resize',clearReflection,reflectionOptions);
 const reflectionObserver=new MutationObserver(()=>{if(reflectionTarget&&!reflectionTarget.isConnected)clearReflection();});
 reflectionObserver.observe(document.getElementById('mainCol'),{childList:true,subtree:true});
 window.addEventListener('pagehide',e=>{clearReflection();if(!e.persisted){reflectionEvents.abort();reflectionObserver.disconnect();}});
 // The glass navigation changes only presentation; routes remain owned by switchView.
 const tabs=document.getElementById('tabs'),glider=document.createElement('span');
 glider.className='glass-nav-glider';glider.setAttribute('aria-hidden','true');tabs.prepend(glider);
 function syncGlider(){
  const selected=tabs.querySelector('.tab.active');if(!selected)return;
  for(const tab of tabs.querySelectorAll('.tab')){if(tab===selected)tab.setAttribute('aria-current','page');else tab.removeAttribute('aria-current');}
  glider.style.width=selected.offsetWidth+'px';
  glider.style.height=selected.offsetHeight+'px';
  glider.style.transform=`translate(${selected.offsetLeft}px,${selected.offsetTop}px)`;
 }
 new MutationObserver(syncGlider).observe(tabs,{subtree:true,attributes:true,attributeFilter:['class']});
 const navResize=new ResizeObserver(syncGlider);navResize.observe(tabs);syncGlider();
 const motionToggle=document.getElementById('glassMotionToggle');
 function syncMotionLabel(){const off=document.documentElement.dataset.productMotion==='off';motionToggle.textContent=off?'开启动效':'关闭动效';motionToggle.removeAttribute('aria-pressed');if(off)stop();}
 motionToggle.addEventListener('click',()=>{document.documentElement.dataset.productMotion=document.documentElement.dataset.productMotion==='off'?'on':'off';});
 new MutationObserver(syncMotionLabel).observe(document.documentElement,{attributes:true,attributeFilter:['data-product-motion']});
 syncMotionLabel();
})();
