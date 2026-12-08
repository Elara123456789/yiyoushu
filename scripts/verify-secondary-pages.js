'use strict';
// Pure rendering checks; no service calls, credentials or application-data writes.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=name=>fs.readFileSync(path.join(__dirname,'../web',name),'utf8');
const app=source('app.js'),ui=source('ui-enhancements.js');
const boxes={};const element=id=>boxes[id]||(boxes[id]={innerHTML:'',addEventListener(){}});
const context=vm.createContext({document:{getElementById:element,addEventListener(){}},renderOrders(){},renderTasks(){},renderMemory(){},emptyIcon:()=>'<svg></svg>'});
vm.runInContext(app.slice(0,app.indexOf('async function api('))+ui.slice(ui.indexOf('function localDateValue('),ui.indexOf('function matchesConstraints('))+source('decision-transparency.js')+source('secondary-pages.js'),context);
const run=s=>vm.runInContext(s,context),checks=[];
function check(name,test){test();checks.push(name);}
const o={id:'order',no:'CG-TEST',status:'awaiting_confirm',created_at:1796400000000,budget:100,goods_amount:80,freight:12,total:92,address:'测试路 A 区 <后厨>',contact:'测试联系人',warnings:[],deadline:null,constraint_check:{checks:[{key:'budget',ok:true},{key:'stock',ok:true},{key:'deadline',ok:true}]},items:[{sku_id:'sku',name:'测试商品',spec_text:'1000ml · PP · 方形',billable_qty:500,base_unit:'个',supplier:{name:'测试供应商'},eta_text:'12-06 10:00'}],timeline:[{at:1796400000000,text:'订单已生成',who:'Agent'}]};
context.order=o;
check('采购单固定四分组，费用明确显示货款、运费与总额',()=>{const h=run('orderSheetHTML(order)');for(const label of ['商品规格','收货信息','费用明细','条件校验结果'])assert.ok(h.includes('aria-label="'+label+'"'));for(const amount of ['¥80.00','¥12.00','¥92.00'])assert.ok(h.includes(amount));});
check('未保存复核结果的旧订单标记待复核，不编造通过',()=>{const h=run('orderChecksHTML({...order,constraint_check:null})');assert.equal((h.match(/>待复核</g)||[]).length,3);assert.ok(!h.includes('>通过<'));});
check('复核失败显示服务端具体原因',()=>{context.bad={checks:[{key:'budget',ok:false,reason:'超预算 ¥7.00'}]};assert.ok(run('orderChecksHTML(order,bad)').includes('超预算 ¥7.00'));});
check('订单时间线只渲染真实存在的记录和对应时间',()=>{const h=run('orderTimelineHTML(order)');assert.equal((h.match(/<li>/g)||[]).length,1);assert.ok(h.includes('订单已生成'));assert.ok(h.includes(new Date(o.timeline[0].at).toISOString()));assert.ok(!h.includes('已签收'));});
check('历史地址与内容安全转义，不注入 HTML',()=>{const h=run('orderSheetHTML(order)');assert.ok(h.includes('&lt;后厨&gt;'));assert.ok(!h.includes('<后厨>'));});
check('自动暂停识别 paused 类型失败记录，显示具体原因',()=>{context.task={id:'task',title:'测试任务',status:'paused',qty:500,budget:1,qty_unit:'个',item_name:'测试商品',address:'测试地址',rule:{label:'每周五 15:00'},created_at:100,updated_at:200,next_run_at:1796400000000,runs:[{at:300,status:'paused',order_id:null,reason:'含运费 ¥92.00 超预算 ¥91.00'}]};assert.ok(run('taskPauseReason(task)').includes('¥91.00'));});
check('手动暂停的未知原因不会误用旧执行失败原因',()=>{assert.ok(run('taskPauseReason({...task,updated_at:400})').includes('未记录'));});
check('暂停原因与恢复入口出现在任务关键指标之前',()=>{run('S.tasks=[task];renderTasks()');const h=boxes.tasksList.innerHTML;assert.ok(h.indexOf('暂停原因')<h.indexOf('task-priorities'));assert.ok(h.indexOf('恢复任务')<h.indexOf('task-priorities'));});
check('任务危险操作与执行操作采用不同等级',()=>{run('S.tasks=[{...task,status:"active"}];renderTasks()');const h=boxes.tasksList.innerHTML;assert.ok(/class="btn primary" data-task-action="run"/.test(h));assert.ok(/class="link-btn danger-action" data-task-action="askPause"/.test(h));assert.ok(/data-task-action="askCancel"/.test(h));});
check('空采购记忆仍包含三个分区和收货编辑入口',()=>{run('S.memory={items:[],suppliers:[],prefs:{address:"地址",contact:"联系人"}};renderMemory()');const h=boxes.memoryBody.innerHTML;for(const key of ['items','suppliers','shipping'])assert.ok(h.includes('data-memory-section="'+key+'"'));assert.ok(h.includes('编辑收货信息'));assert.ok(h.includes('开始首次采购'));});
check('订单下一步按实际状态呈现，不把未知付款当成付款入口',()=>{assert.equal(run('orderNextAction({status:"awaiting_payment"})'),'去付款');assert.equal(run('orderNextAction({status:"payment_unknown"})'),'查询支付结果');assert.equal(run('orderNextAction({status:"shipped"})'),'查看物流');});
check('记忆行包含采购时间、来源订单和历史价格说明',()=>{context.item={name:'商品',spec_text:'1000ml',supplier_name:'供应商',last_at:1796400000000,last_order_id:'order',last_order_no:'CG-TEST',last_qty:500,base_unit:'个',times:1,last_price:.184,sku_id:'sku'};const h=run('memoryEntry(item,"items")');assert.ok(h.includes('来源订单 CG-TEST'));assert.ok(h.includes('最近采购'));assert.ok(h.includes('历史货款参考'));assert.ok(h.includes('复购'));assert.ok(!h.includes('data-act="pick"'));});
console.log(JSON.stringify({ok:true,checks},null,2));
