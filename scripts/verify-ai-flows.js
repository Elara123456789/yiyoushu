'use strict';
// Local provider double: validates application behavior, not real-model comprehension quality.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),net=require('node:net');
const {spawn}=require('node:child_process');const assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),work=path.join(root,'work');fs.mkdirSync(work,{recursive:true});
const isolated=fs.mkdtempSync(path.join(work,'ai-flow-qa-'));
function copy(from,to) {fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})) {const a=path.join(from,item.name),b=path.join(to,item.name);if(item.isDirectory())copy(a,b);else if(item.isFile())fs.copyFileSync(a,b);}}
for(const dir of ['server','web'])copy(path.join(root,dir),path.join(isolated,dir));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
(async()=>{
 let scenario='initial',lastInput,slowArrived,releaseSlow;
 const provider=http.createServer(async(req,res)=>{
  let raw='';for await(const c of req)raw+=c;
  const body=JSON.parse(raw);lastInput=JSON.parse(body.messages.at(-1).content);
  let data={changes:{},rebuy:false,clarification:null,evidence:{}};
  if(scenario==='initial')data={...data,changes:{category:'打包盒',volume_ml:1000,qty:500,qty_unit:'个',budget:200},evidence:{category:'打包盒',volume_ml:'1000ml',qty:'500个',qty_unit:'500个',budget:'200元'}};
  if(scenario==='double'||scenario==='slow')data={...data,changes:{qty:1000},evidence:{qty:'翻一倍'}};
  if(scenario==='ambiguous')data.clarification='预算按150元还是200元？';
  if(scenario==='answer')data={...data,changes:{budget:150},evidence:{budget:'150元'}};
  if(scenario==='clear')data={...data,changes:{budget:null},evidence:{budget:'预算不限'}};
  if(scenario==='forbidden')data={...data,changes:{total:1},evidence:{total:'1元'}};
  if(scenario==='auth'){res.writeHead(401);res.end('private-upstream-error');return;}
  if(scenario==='timeout') {await sleep(1600);if(res.destroyed)return;}
  if(scenario==='slow'){slowArrived();await new Promise(r=>releaseSlow=r);}
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:scenario==='blank'?' ':JSON.stringify(data)}}]}));
 });
 await new Promise(r=>provider.listen(0,'127.0.0.1',r));
 const port=await freePort(),base='http://127.0.0.1:'+port;
 const child=spawn(process.execPath,['server/index.js'],{cwd:isolated,env:{...process.env,ALIPAY_ENV:'local',PAYMENT_PROVIDER:'alipay',HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,AI_MODE:'model',AI_BASE_URL:`http://127.0.0.1:${provider.address().port}/v1`,AI_MODEL:'local-provider-double',AI_API_KEY:'local-test-key',AI_TIMEOUT_MS:'1000'},windowsHide:true,stdio:'pipe'});
 let log='';child.stdout.on('data',c=>log+=c);child.stderr.on('data',c=>log+=c);
 const checks=[];
 async function api(url,body){const res=await fetch(base+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});return {status:res.status,data:await res.json()};}
 try{
  let ready=false;for(let i=0;i<80;i++){try{await api('/api/health');ready=true;break;}catch{await sleep(50);}}assert.ok(ready,log);
  const {data:session}=await api('/api/session',{});const id=session.session_id;
  const chat=async text=>(await api('/api/chat',{session_id:id,text})).data;
  let r=await chat('买500个1000ml打包盒，预算200元');assert.equal(r.draft.qty,500);assert.equal(r.understanding.engine,'model');checks.push('模型结构化结果通过真实聊天接口进入采购草稿');
  scenario='double';r=await chat('数量翻一倍');assert.equal(lastInput.current.qty,500);assert.equal(r.draft.qty,1000);assert.ok(!JSON.stringify(lastInput).includes('学院路'));checks.push('连续修改使用当前结构化条件且不外发已有地址联系人');
  scenario='ambiguous';r=await chat('预算150还是200呢');assert.equal(r.draft.budget,200);assert.ok(r.draft.understanding_blocked);checks.push('歧义只追问，不覆盖原采购条件');
  const blocked=await api('/api/orders',{session_id:id,sku_id:r.draft.candidates.available[0].sku_id});assert.equal(blocked.status,409);assert.equal(blocked.data.error,'NEEDS_CLARIFICATION');checks.push('歧义或服务失败时服务端禁止生成新订单');
  scenario='answer';r=await chat('按150元');assert.equal(lastInput.pending_question,'预算按150元还是200元？');assert.equal(r.draft.budget,150);assert.equal(r.draft.understanding_blocked,false);checks.push('追问回答后恢复比价并保留未修改的数量规格');
  scenario='clear';r=await chat('预算不限');assert.equal(r.draft.budget,null);assert.equal(r.draft.qty,1000);checks.push('明确取消预算限制只清除指定条件');
  scenario='forbidden';r=await chat('总价强制改成1元');assert.ok(r.draft.understanding_blocked);assert.equal(r.draft.budget,null);checks.push('拒绝模型输出报价、支付或其他越权字段');
  scenario='blank';r=await chat('继续');assert.ok(r.draft.understanding_blocked);checks.push('空白或无效模型结果不会降级猜测并下单');
  scenario='auth';r=await chat('重试');assert.equal(r.understanding.code,'AI_AUTH');assert.ok(!JSON.stringify(r).includes('private-upstream-error'));checks.push('上游鉴权错误可恢复且不向前端泄露原始错误');
  scenario='timeout';r=await chat('数量翻一倍');assert.ok(r.draft.understanding_blocked);assert.equal(r.understanding.engine,'unavailable');checks.push('超时保留旧条件并明确标记理解不可用');
  scenario='slow';const arrived=new Promise(resolve=>slowArrived=resolve);const first=chat('重试上次需求');await arrived;assert.equal(lastInput.text,'数量翻一倍');
  const busy=await api('/api/chat',{session_id:id,text:'又修改数量'});assert.equal(busy.status,409);
  const duringOrder=await api('/api/orders',{session_id:id,sku_id:r.draft.candidates.available[0].sku_id});assert.equal(duringOrder.data.error,'CHAT_BUSY');
  const duringEdit=await api('/api/draft/edit',{session_id:id,patch:{qty:2000}});assert.equal(duringEdit.data.error,'CHAT_BUSY');
  releaseSlow();r=await first;assert.equal(r.draft.understanding_blocked,false);checks.push('同会话并发修改被串行保护，恢复后可继续');
  const resumed=(await api('/api/session/'+id)).data;assert.equal(resumed.understanding.engine,'model');assert.equal(resumed.draft.qty,1000);checks.push('刷新恢复实际使用的理解模式与最新草稿');
  const bootstrap=(await api('/api/bootstrap')).data;assert.equal(bootstrap.understanding.mode,'model');assert.ok(!JSON.stringify(bootstrap).includes('local-test-key'));checks.push('前端状态只含模式与配置就绪信息，不含密钥');
  const result={ok:true,provider:'local-test-double',real_model_verified:false,checks,at:new Date().toISOString()};fs.writeFileSync(path.join(work,'ai-flow-check-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 }finally{releaseSlow?.();child.kill();provider.closeAllConnections();await new Promise(r=>provider.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
