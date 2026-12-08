'use strict';

// Pure presentation safety checks. No HTTP calls, credentials or stored data.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const app=fs.readFileSync(path.join(__dirname,'../web/app.js'),'utf8');
const helpers=fs.readFileSync(path.join(__dirname,'../web/core-experience.js'),'utf8');
const context=vm.createContext({document:{getElementById:()=>({addEventListener(){}})}});
vm.runInContext(app.slice(0,app.indexOf('async function api('))+app.slice(app.indexOf('function traceHTML('),app.indexOf('function renderChat('))+fs.readFileSync(path.join(__dirname,'../web/decision-transparency.js'),'utf8')+helpers,context);
const run=source=>vm.runInContext(source,context);
const checks=[];
function check(name,test){test();checks.push(name);}
const candidate={sku_id:'best',spec_text:'1000ml · 带盖 · PP 食品级 · 方形',billable_qty:500,base_unit:'个',moq:500,total:92};
context.best=candidate;
check('代码与表格中的 HTML 只显示文本，不插入可执行元素',()=>{
 const html=run('richMessage("```html\\n<script>alert(1)</script>\\n```\\n| 名称 | 说明 |\\n| --- | --- |\\n| A | <img src=x onerror=alert(1)> |")');
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('&lt;img'));assert.ok(!/<script|<img/.test(html));
});
check('长代码和表格各有独立的横向滚动容器',()=>{
 assert.ok(run('richMessage("```js\\nlong code\\n```")').includes('message-code'));
 assert.ok(run('richMessage("| A | B |\\n| --- | --- |\\n| 1 | 2 |")').includes('message-table-wrap'));
});
check('只有完整规格及实购数量一致才标记同规格比较',()=>{
 context.other={...candidate,sku_id:'same',total:107};
 assert.ok(run('priceComparison(other,best)').includes('同规格、同实购数量的含运费总额比较'));
});
check('容量不同必须紧邻价差解释，不能宣称同款节省',()=>{
 context.other={...candidate,sku_id:'volume',spec_text:'1200ml · 带盖 · PP 食品级 · 方形',total:107};
 const html=run('priceComparison(other,best)');assert.ok(html.includes('容量不同：此款 1200ml，入选 1000ml'));assert.ok(html.includes('非同规格'));
});
check('起订导致实购不同必须明确显示双方数量',()=>{
 context.other={...candidate,sku_id:'quantity',moq:800,billable_qty:800,total:107};
 const html=run('priceComparison(other,best)');assert.ok(html.includes('起订 800个，实购 800个；入选实购 500个'));
});
check('同容量不同形状不被标记成同规格节省',()=>{
 context.other={...candidate,sku_id:'shape',spec_text:'1000ml · 带盖 · PP 食品级 · 圆形',total:107};
 const html=run('priceComparison(other,best)');assert.ok(html.includes('¥15.00'));assert.ok(html.includes('形状不同'));assert.ok(!html.includes('同规格、同实购数量的含运费总额比较'));
});
check('缺失的材质和形状保持未提供，不编造规格',()=>{
 assert.equal(run('quoteSpecs({spec_text:"1000ml"}).material'),'未提供');assert.equal(run('quoteSpecs({spec_text:"1000ml"}).shape'),'未提供');
});
check('无返回记录时不生成任何执行节点',()=>{
 run('S.trace=[]');assert.equal(run('coreExecution()'),'');
});
check('仅有理解事件时不能提前显示查询或生成已完成',()=>{
 run('S.trace=[{tool:"parse_intent",detail:"已提取条件"}];S.draft=null;S.messages=[]');
 const html=run('coreExecution()');assert.ok(html.includes('<strong>理解需求</strong>'));assert.ok(!html.includes('<strong>查询报价</strong>'));assert.ok(!html.includes('<strong>生成方案</strong>'));assert.ok(html.includes('接口未提供时间'));
});
check('返回结果的四个节点明确标注批次时间和生成依据',()=>{
 run('S.trace=[{tool:"parse_intent",detail:"解析完成"},{tool:"check_slots"},{tool:"search_catalog",detail:"3家报价"}];S.messages=[{role:"agent",at:1796400000000}];S.draft={missing:[],candidates:{available:[{supplier:{name:"测试供应商"},billable_qty:500,base_unit:"个",total:92}],unavailable:[]}}');
 const html=run('coreExecution()');
 for(const name of ['理解需求','查询报价','校验条件','生成方案'])assert.ok(html.includes('<strong>'+name+'</strong>'));
 assert.ok(html.includes('不代表各节点独立完成时间'));assert.ok(html.includes('不是额外执行步骤'));
});
check('金额保留千分位和两位小数',()=>assert.equal(run('money(12345.6)'),'12,345.60'));
check('核心反馈模块无计时器或动画帧推进节点',()=>assert.ok(!/setTimeout|setInterval|requestAnimationFrame/.test(helpers)));
console.log(JSON.stringify({ok:true,checks},null,2));
