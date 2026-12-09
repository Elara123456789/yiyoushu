'use strict';
// In-memory database, no keys, network, or cashier URLs.
const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const db={orders:{},payments:{},prefs:{},counters:{}};
let seq=0,signCalls=0;
function stub(path,exports){require.cache[require.resolve(path)]={exports};}
stub('../server/store',{get:()=>db,uid:p=>p+(++seq),save(){},saveNow(){}});
stub('../server/alipay/keys',{load:()=>({mode:'real'})});
stub('../server/alipay/client',{buildPagePay(){signCalls++;throw Error('OFFLINE_SIGN_BOUNDARY');}});
process.env.PAYMENT_PROVIDER='alipay';
const skill=require('../server/skill'), orders=require('../server/order'), pay=require('../server/payment');
const svc=require('../server/report-service'), agentPay=require('../server/agent-pay');
const draft=(extra={})=>skill.createDraft({sku_id:svc.SKU,slots:{qty:1,report_brief:'按数量和运费比价',...extra}});
beforeEach(()=>{ process.env.REPORT_PRICE_YUAN='4.50';process.env.REPORT_DELIVERY_HOURS='24';delete process.env.ALIPAY_ALLOW_REAL;signCalls=0; });
test('invalid configuration unlists the report and prevents direct drafts',()=>{
  for(const [field,value] of [['REPORT_PRICE_YUAN','0'],['REPORT_PRICE_YUAN','1.001'],['REPORT_DELIVERY_HOURS','']]){
    const prev=process.env[field];process.env[field]=value;
    assert.deepEqual(skill.listProducts('比价报告'),[]);assert.equal(draft().error,'SERVICE_UNAVAILABLE');process.env[field]=prev;
  }
});
test('the Agent can quote and review one report with its brief; a changed fee requires a new draft',()=>{
  assert.equal(skill.listProducts('比价报告')[0].moq_total,4.5);
  const o=draft().order;
  assert.equal(o.data_origin,'merchant_service');assert.equal(o.address,null);
  assert.equal(orders.review(o.id,4.5).ok,true);
  assert.equal(draft({qty:0.5}).ok,false);assert.equal(draft({qty_unit:'箱'}).ok,false);
  assert.equal(draft({report_brief:''}).error,'REPORT_BRIEF_REQUIRED');
  const mixed=skill.createDraft({items:[{sku_id:svc.SKU,qty:1},{sku_id:'sku_b1000_sf',qty:500}],slots:{report_brief:'比价'}});
  assert.equal(mixed.error,'REPORT_ORDER_ONLY');
  process.env.REPORT_PRICE_YUAN='5';assert.equal(orders.review(o.id,null).error,'QUOTE_CHANGED');
});
test('production gate refuses disabled, demo, mixed, changed-term and wrong-price orders before signing',()=>{
  const o=draft().order;
  assert.throws(()=>pay.create(o),/未启用/);
  process.env.ALIPAY_ALLOW_REAL='1';
  for(const invalid of [{...o,total:0.01},{...o,items:[...o.items,...o.items]},{...o,items:[{...o.items[0],sku_id:'sku_b1000_sf'}]}])
    assert.throws(()=>pay.create(invalid),/仅接受/);
  process.env.REPORT_DELIVERY_HOURS='48';assert.throws(()=>pay.create(o),/仅接受/);
  assert.equal(signCalls,0);process.env.REPORT_DELIVERY_HOURS='24';
  assert.throws(()=>pay.create(o),/OFFLINE_SIGN_BOUNDARY/);assert.equal(signCalls,1);
});
test('simulated settlement cannot change a real payment',()=>{
  const p=db.payments.p={id:'p',mode:'real',status:'pending'};
  assert.equal(agentPay.authorize('p').ok,false);assert.equal(agentPay.execute('p').ok,false);
  assert.equal(agentPay.simulate('p','success').ok,false);
  assert.equal(agentPay.callback({payment_id:'p',out_trade_no:'x',amount:1,status:'success',timestamp:1,sign:'x'}).ok,false);
  assert.equal(p.status,'pending');
});
