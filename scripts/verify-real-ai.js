'use strict';
require('../server/env');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');const assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),work=path.join(root,'work');fs.mkdirSync(work,{recursive:true});
const isolated=fs.mkdtempSync(path.join(work,'real-ai-qa-'));
function copy(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){const a=path.join(from,item.name),b=path.join(to,item.name);if(item.isDirectory())copy(a,b);else if(item.isFile())fs.copyFileSync(a,b);}}
for(const dir of ['server','web'])copy(path.join(root,dir),path.join(isolated,dir));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const status=require('../server/understanding').status();assert.ok(status.configured&&status.mode==='model','实际模型配置未齐备');
 const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server/index.js'],{cwd:isolated,env:{...process.env,HOST:'127.0.0.1',PORT:String(port),ALIPAY_ENV:'local',PUBLIC_BASE_URL:base},windowsHide:true,stdio:'pipe'});
 let log='';child.stdout.on('data',c=>log+=c);child.stderr.on('data',c=>log+=c);
 async function api(url,body){const res=await fetch(base+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(18000)});return {status:res.status,data:await res.json()};}
 const checks=[];
 try{
  let ready=false;for(let i=0;i<60;i++){try{await api('/api/health');ready=true;break;}catch{await sleep(100);}}assert.ok(ready,'本地验收服务未启动');
  const session=(await api('/api/session',{})).data;
  async function chat(text){const {status:code,data}=await api('/api/chat',{session_id:session.session_id,text});assert.equal(code,200);return data;}
  let r=await chat('给店里备500个1000ml打包盒，含运费总共别超过200元');
  assert.equal(r.understanding.engine,'model');assert.equal(r.draft.qty,500);assert.equal(r.draft.budget,200);assert.equal(r.draft.volume_ml,1000);checks.push('口语采购需求通过实际模型进入业务草稿');
  r=await chat('不是1000个，还是500个，预算改成150元');assert.equal(r.draft.qty,500);assert.equal(r.draft.budget,150);checks.push('否定句不误采纳被否定数量');
  r=await chat('数量翻一倍，其他条件不变');assert.equal(r.draft.qty,1000);assert.equal(r.draft.budget,150);checks.push('上下文换算数量并保留预算');
  r=await chat('预算不限制了，数量别改');assert.equal(r.draft.budget,null);assert.equal(r.draft.qty,1000);checks.push('明确清除预算而不清除数量');
  r=await chat('数量改500还是1000我拿不准，先问我再决定');assert.ok(r.draft.understanding_blocked);assert.equal(r.draft.qty,1000);checks.push('歧义进入追问且保留旧条件');
  let order=await api('/api/orders',{session_id:session.session_id,sku_id:'sku_b1000_sf'});assert.equal(order.status,409);checks.push('追问期间服务端阻止生成新订单');
  r=await chat('那就500个');assert.equal(r.draft.qty,500);assert.equal(r.draft.understanding_blocked,false);checks.push('回答追问后恢复方案');
  r=await chat('下周一上午9点前到货');
  const expected=require('../server/intent').extractDeadline('下周一上午9点前到货',new Date()).ts;
  assert.equal(r.draft.deadline,expected);checks.push('相对日期与自然周规则结果一致');
  r=await chat('以后每周五下午三点采购同样的数量，每次预算200元');
  assert.ok(r.task_draft,'周期任务应生成待确认草稿');assert.equal(r.task_draft.rule.weekday,5);assert.equal(r.task_draft.rule.time,'15:00');assert.equal(r.draft.deadline,expected);checks.push('周期执行时间不覆盖到货截止时间');
  const restored=(await api('/api/session/'+session.session_id)).data;assert.equal(restored.understanding.engine,'model');assert.equal(restored.draft.qty,500);checks.push('刷新恢复实际模型模式和最新条件');
  order=await api('/api/orders',{session_id:session.session_id,sku_id:r.draft.candidates.available[0].sku_id});assert.equal(order.status,200);assert.ok(order.data.order.total>0);checks.push('模型仅提条件，订单金额仍由服务端计算且不发起付款');
  const bootstrap=(await api('/api/bootstrap')).data;assert.ok(!JSON.stringify(bootstrap).includes(process.env.AI_API_KEY));checks.push('实际密钥不出现在前端启动数据');
  const result={ok:true,model:status.model,at:new Date().toISOString(),checks,scope:'真实模型基础业务验收；本地商品与支付环境，未进行真实支付',isolated};
  fs.writeFileSync(path.join(work,'real-ai-flow-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({...result,isolated:undefined},null,2));
 }finally{child.kill();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
