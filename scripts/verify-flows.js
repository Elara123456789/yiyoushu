// Runs exclusively against a fresh G: copy; no application data is reset or replaced.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const net=require('node:net');
const project=path.join(__dirname,'..');
const work=path.join(project,'work');fs.mkdirSync(work,{recursive:true});
const isolated=fs.mkdtempSync(path.join(work,'flow-qa-'));
function copyTree(from,to) {
 fs.mkdirSync(to,{recursive:true});
 for(const item of fs.readdirSync(from,{withFileTypes:true})) {
  const source=path.join(from,item.name), target=path.join(to,item.name);
  if(item.isDirectory()) copyTree(source,target); else if(item.isFile()) fs.copyFileSync(source,target);
 }
}
for(const dir of ['server','web']) copyTree(path.join(project,dir),path.join(isolated,dir));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const base='http://127.0.0.1:'+port;
 const server=spawn(process.execPath,['server/index.js'],{cwd:isolated,env:{...process.env,AI_MODE:'rules',PORT:String(port),HOST:'127.0.0.1',ALIPAY_ENV:'local',PAYMENT_PROVIDER:'alipay',PUBLIC_BASE_URL:base},windowsHide:true,stdio:'pipe'});
 let log='';server.stdout.on('data',d=>log+=d);server.stderr.on('data',d=>log+=d);
 const checks=[];
 const api=async(url,body,method=body?'POST':'GET')=>{const res=await fetch(base+url,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000)});const data=await res.json();assert.ok(res.ok,JSON.stringify(data));return data;};
 try {
  let ready=false;
  for(let i=0;i<80;i++){try{await api('/api/health');ready=true;break;}catch{await sleep(100);}}
  assert.ok(ready,log);
  const session=await api('/api/session',{});
  let chat=await api('/api/chat',{session_id:session.session_id,text:'买500个1000ml打包盒，预算200元，优先上次那家'});
  assert.ok(chat.draft.candidates.available.length);
  assert.ok(chat.draft.candidates.available.every(c=>!c.last_used));checks.push('无采购历史时无上次买过标签');
  const restored=await api('/api/session/'+session.session_id);
  assert.equal(restored.trace.length,chat.trace.length);assert.equal(restored.messages.length,3);checks.push('会话、草稿与执行记录可恢复');
  const edited=await api('/api/draft/edit',{session_id:session.session_id,patch:{qty:1000,budget:200,deadline:'2026-12-20T09:00:00+08:00'}});
  assert.equal(edited.draft.qty,1000);assert.equal(edited.draft.deadline_source,'手动指定日期');checks.push('条件和交期编辑后重新比价');
  chat=await api('/api/chat',{session_id:session.session_id,text:'数量改成500个'});
  const sku='sku_b1000_hf'; // Seed a paid previous supplier that costs 107 for the 100-budget regression.
  const created=await api('/api/orders',{session_id:session.session_id,sku_id:sku});
  const reviewed=await api('/api/orders/'+created.order.id+'/review',{});
  const confirmed=await api('/api/orders/'+created.order.id+'/confirm',{review_token:reviewed.review_token,idempotency_key:'qa-'+created.order.id});
  assert.ok(confirmed.payment.pay_url);checks.push('订单确认生成本地签名支付入口');
  const page=await fetch(confirmed.payment.pay_url);assert.ok(page.ok);
  const cashier=await page.text();assert.ok(cashier.includes('模拟'));
  const pay=await fetch(base+'/mock-alipay/pay',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({out_trade_no:created.order.no})});
  assert.ok(pay.ok);const paid=await api('/api/orders/'+created.order.id);assert.ok(paid.order.paid_at);checks.push('本地模拟支付通知完成入账');
  const memory=await api('/api/memory');assert.equal(memory.items[0].last_order_id,created.order.id);assert.equal(memory.suppliers[0].last_order_id,created.order.id);checks.push('商品与供应商记忆关联来源订单');
  const repeat=await api('/api/chat',{session_id:session.session_id,text:'再买上次那款，数量改成500个'});assert.ok(repeat.draft.candidates.available.find(c=>c.sku_id===sku).last_used);checks.push('支付后复购标签来自真实本地订单');
  const taskChat=await api('/api/chat',{session_id:session.session_id,text:'以后每周五下午三点买500个1000ml打包盒，每次不超过200元'});
  assert.ok(taskChat.task_draft);
  const taskEdit=await api('/api/draft/edit',{session_id:session.session_id,patch:{qty:1000,budget:220,address_text:'演示收货地址'}});
  assert.equal(taskEdit.task_draft.qty,1000);assert.equal(taskEdit.task_draft.budget,220);assert.equal(taskEdit.task_draft.address,'演示收货地址');
  const taskRestore=await api('/api/session/'+session.session_id);assert.equal(taskRestore.task_draft.qty,1000);checks.push('编辑后周期任务草稿及刷新恢复保持新条件');
  const task=await api('/api/tasks',{session_id:session.session_id,task:taskEdit.task_draft});
  const run=await api('/api/tasks/'+task.task.id,{action:'run'},'PATCH');assert.equal(run.order.task_id,task.task.id);checks.push('周期任务生成带来源关联的待确认订单');
  const pendingResponse=await fetch(base+'/api/tasks/'+task.task.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'run'})});
  const pending=await pendingResponse.json();assert.equal(pending.error,'PENDING_ORDER');assert.equal(pending.order.id,run.order.id);checks.push('重复执行任务不重复生成待处理订单');
  const zero=await api('/api/chat',{session_id:session.session_id,text:'预算改成0元'});assert.equal(zero.draft.candidates.available.length,0);assert.ok(zero.draft.candidates.unavailable.length>0);assert.ok(zero.draft.candidates.unavailable.every(c=>c.over_budget));checks.push('零元预算排除所有付费商品');
  const poor=await api('/api/chat',{session_id:session.session_id,text:'预算改成1元'});assert.equal(poor.draft.candidates.available.length,0);assert.ok(poor.draft.candidates.unavailable.length>0);checks.push('预算不足时无可下单方案并列明淘汰原因');
  const noStock=await api('/api/chat',{session_id:session.session_id,text:'数量改成999999个'});assert.equal(noStock.draft.candidates.available.length,0);checks.push('库存不足无可下单推荐');
  const strictSession=await api('/api/session',{});
  const strictId=strictSession.session_id;
  let strict=await api('/api/chat',{session_id:strictId,text:'买500个1000ml打包盒，含运费不超过100元，优先上次那家'});
  assert.equal(strict.draft.last_supplier_id,'sup_hf');assert.equal(strict.draft.candidates.available[0].sku_id,'sku_b1000_sf');
  assert.ok(strict.message.text.includes('107.00') && strict.message.text.includes('100.00'));checks.push('真实本地历史供应商偏好不能覆盖100元预算，推荐92元方案并解释107元淘汰原因');
  async function rejected(url,body,error){const res=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await res.json();assert.equal(res.status,409);assert.equal(data.error,error);}
  await rejected('/api/orders',{session_id:strictId,sku_id:'sku_b1000_hf'},'OVER_BUDGET');
  await rejected('/api/orders',{session_id:strictId,sku_id:'sku_b500_sf'},'SPEC_MISMATCH');checks.push('直接提交超预算或不符规格SKU时服务端拒绝建单');
  await rejected('/api/tasks',{session_id:strictId,task:{sku_id:'sku_b1000_hf',qty:500,qty_unit:'个',budget:100}},'OVER_BUDGET');checks.push('周期任务创建也拒绝超预算商品');
  strict=await api('/api/draft/edit',{session_id:strictId,patch:{budget:107}});assert.equal(strict.draft.candidates.available[0].sku_id,'sku_b1000_hf');
  const allowed=await api('/api/orders',{session_id:strictId,sku_id:'sku_b1000_hf'});assert.equal(allowed.order.constraints.budget,107);await api('/api/orders/'+allowed.order.id+'/cancel',{});checks.push('只有明确修改预算到107元后，老供应商才能重新入选并建单');
  await api('/api/draft/edit',{session_id:strictId,patch:{budget:0}});await rejected('/api/orders',{session_id:strictId,sku_id:'sku_b1000_sf'},'OVER_BUDGET');checks.push('零预算在HTTP建单入口不能绕过');
  strict=await api('/api/draft/edit',{session_id:strictId,patch:{budget:200,deadline:new Date(Date.now()-60000).toISOString()}});assert.equal(strict.draft.candidates.available.length,0);
  await rejected('/api/orders',{session_id:strictId,sku_id:'sku_b1000_sf'},'DEADLINE_MISSED');checks.push('过期到货期限在推荐和HTTP建单入口一致拦截');
  let persisted=false;
  for(let i=0;i<30;i++) {
    const disk=JSON.parse(fs.readFileSync(path.join(isolated,'data','db.json'),'utf8'));
    if(disk.tasks[task.task.id]?.runs.some(r=>r.order_id===run.order.id) && disk.sessions[session.session_id]?.draft.qty===999999) {persisted=true;break;}
    await sleep(50);
  }
  assert.ok(persisted,'异步写入必须在关闭测试服务前完成');checks.push('任务记录与最新草稿已实际持久化到磁盘');
  fs.writeFileSync(path.join(work,'flow-check-result.json'),JSON.stringify({ok:true,checks,isolated,at:new Date().toISOString()},null,2));
  console.log(JSON.stringify({ok:true,checks},null,2));
 } finally {server.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});
