'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const understanding=require('../server/understanding');
const now=Date.parse('2026-12-04T10:00:00+08:00');
function sample(changes,text,evidence) {return [{changes,rebuy:false,clarification:null,evidence},{text,now}];}
test('模型抽取只接受白名单字段和原文证据',()=>{
  const [data,ctx]=sample({qty:1000,budget:150},'翻一倍，最多150块',{qty:'翻一倍',budget:'最多150块'});
  assert.equal(understanding.validate(data,{...ctx,draft:{qty:500}}).slots.qty,1000);
  assert.throws(()=>understanding.validate({...data,changes:{total:1}},ctx));
  assert.throws(()=>understanding.validate({...data,evidence:{qty:'不存在的证据',budget:'最多150块'}},ctx));
});
test('拒绝非法数字、单位、品类、日期以及模型工具动作',()=>{
  for(const [field,value] of [['qty',-1],['qty',0],['qty',1.5],['qty','500'],['budget',-1],['budget',Infinity],['qty_unit','美元'],['category','汽车'],['deadline','2026-12-07 09:00'],['deadline','2026-11-01T09:00:00+08:00']]) {
    const [data,ctx]=sample({[field]:value},'测试',{[field]:'测试'});
    assert.throws(()=>understanding.validate(data,ctx),field);
  }
  assert.throws(()=>understanding.validate({changes:{},rebuy:false,clarification:null,evidence:{},tool_calls:[{name:'pay'}]},{text:'测试',now}));
});
test('清除条件和周期执行与到货日期分离',()=>{
  const [data,ctx]=sample({budget:null,repeat:{freq:'weekly',weekday:5,time:'15:00'}},'预算不限，每周五下午三点买',{budget:'预算不限',repeat:'每周五下午三点'});
  const result=understanding.validate(data,ctx);
  assert.deepEqual(result.clear_fields,['budget']);assert.equal(result.slots.repeat.weekday,5);assert.equal(result.slots.deadline,undefined);
});
test('服务端模型适配器：成功、截断、空响应、鉴权失败和格式异常',async t=>{
  let result,code=200,lastRequest;
  const server=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    lastRequest=JSON.parse(body);res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(result));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const saved={...process.env};
  Object.assign(process.env,{AI_MODE:'model',AI_BASE_URL:`http://127.0.0.1:${server.address().port}/v1`,AI_MODEL:'local-test-double',AI_API_KEY:'test-only',AI_THINKING:'disabled'});
  try {
    result={choices:[{finish_reason:'stop',message:{content:JSON.stringify({changes:{qty:1000},rebuy:false,clarification:null,evidence:{qty:'翻一倍'}})}}]};
    const p=await understanding.parse('翻一倍',{now,draft:{qty:500,address_text:'不应外发地址',contact:'不应外发联系人'}});
    assert.equal(p.slots.qty,1000);assert.equal(p.engine,'model');assert.equal(lastRequest.response_format.type,'json_object');
    assert.deepEqual(lastRequest.thinking,{type:'disabled'});
    assert.ok(!JSON.stringify(lastRequest).includes('不应外发'));assert.ok(!JSON.stringify(understanding.status()).includes('test-only'));
    for(const content of ['', 'not json', '{"changes":{"price":1}}']) {
      result={choices:[{finish_reason:'stop',message:{content}}]};await assert.rejects(understanding.parse('翻一倍',{now}));
    }
    result={choices:[{finish_reason:'length',message:{content:'{}'}}]};await assert.rejects(understanding.parse('翻一倍',{now}));
    code=401;await assert.rejects(understanding.parse('翻一倍',{now}),{code:'AI_AUTH'});
    delete process.env.AI_API_KEY;await assert.rejects(understanding.parse('翻一倍',{now}),{code:'AI_NOT_CONFIGURED'});
  } finally {
    for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];
    Object.assign(process.env,saved);server.closeAllConnections();await new Promise(r=>server.close(r));
  }
});
