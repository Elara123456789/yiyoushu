'use strict';
const store = require('./store');
const scope = require('./scope');
const catalog = require('./catalog');
const day = 86400000;
const round = n => Math.round(n*100)/100;

function weekly(ctx, now=Date.now()) {
  const db = store.get();
  const local = new Date(now+8*3600000);
  const start = Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()-(local.getUTCDay()+6)%7)-8*3600000;
  const period = {tz:'Asia/Shanghai', start, end:start+7*day};
  const all = name => scope.all(db,name,ctx);
  const orders = all('orders').filter(o=>o.paid_at && o.status!=='cancelled');
  const current = orders.filter(o=>o.paid_at>=start && o.paid_at<period.end);
  const previous = orders.filter(o=>o.paid_at>=start-7*day && o.paid_at<start);
  const metric = (collection,rows,value) => ({
    value:rows.length?value:null, source_ref:rows.map(r=>collection+':'+r.id).join(',')||collection+':empty',
    data_origin:ctx.data_origin,simulated:ctx.simulated
  });
  const amount = rows => metric('orders',rows,round(rows.reduce((n,o)=>n+o.total,0)));
  const supplier = {}, category = {};
  const quotes = all('quotes');
  let savings=0;const sources=[];
  for(const order of current) for(const item of order.items){
    const group=catalog.getProduct(item.sku_id)?.category||'其他';
    category[group]=round((category[group]||0)+item.goods_amount);
    supplier[item.supplier.name]=round((supplier[item.supplier.name]||0)+item.goods_amount);
    const comparable=quotes.filter(q=>q.sku_id===item.sku_id && q.recorded_at<=order.paid_at && q.valid_until>=order.paid_at && q.moq<=item.billable_qty && q.unit===item.base_unit && Number.isFinite(q.price));
    const matched=comparable.find(q=>q.supplier_id===item.supplier.id && q.price===item.price_per_unit && Number(q.freight||0)===item.freight);
    const alternatives=comparable.filter(q=>q.supplier_id!==item.supplier.id);
    if(matched && alternatives.length){
      savings+=Math.max(0,Math.min(...alternatives.map(q=>q.price*item.billable_qty+Number(q.freight||0)))-item.total);
      sources.push('orders:'+order.id,...comparable.map(q=>'quotes:'+q.id));
    }
  }
  const alerts=all('alerts'),stocks=all('inventory'),tasks=all('tasks');
  const changes=alerts.filter(a=>a.type==='price_increase' && a.created_at>=start && a.created_at<period.end);
  const result={period,week_purchase:amount(current),last_week_purchase:amount(previous),
    by_category:metric('orders',current,category),supplier_distribution:metric('orders',current,supplier),
    pending_receipt_amount:amount(orders.filter(o=>['paid','shipped'].includes(o.status))),
    stock_anomaly_count:metric('inventory',stocks,stocks.filter(i=>i.on_hand<i.safety_stock).length),
    task_runs:metric('tasks',tasks,tasks.flatMap(t=>t.runs||[]).filter(r=>r.at>=start && r.at<period.end).length),
    price_changes:metric('alerts',changes,changes.map(a=>({sku_id:a.sku_id,change_pct:a.change_pct,source_ref:a.source_ref}))),
    savings:{value:sources.length?round(savings):null,source_ref:sources.join(',')||'quotes:empty',simulated:ctx.simulated,data_origin:ctx.data_origin}};
  const id='weekly_'+ctx.merchant_id+'_'+start;
  db.reports[id]=scope.stamp({id,...result},ctx,{source_ref:'reports:'+id});
  store.save();
  return result;
}
module.exports={weekly};
