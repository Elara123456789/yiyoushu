'use strict';
const store = require('./store');
const scope = require('./scope');
const { assertRole, fail } = require('./context');
const log = require('./operation-log');
const agent = require('./agent-state');
const inventory = require('./inventory');
const { quantities } = require('./receipts');

function update(id, action, body, ctx) {
  assertRole(ctx, ['owner','manager']);
  const db = store.get();
  const order = scope.owned(db, 'orders', id, ctx);
  if (order.report_brief) fail(409,'MANUAL_REPORT_DELIVERY','比价报告人工交付，不走实物模拟收发货');
  const receiptKey = 'rcv:' + id;
  if (action === 'receive' && (db.receipts[receiptKey] || scope.all(db,'stock_ledger',ctx).some(l => l.unique_key === 'ledger:' + receiptKey))) {
    fail(409,'DUPLICATE_RECEIVE','已收货，不重复入库。');
  }
  if (order.status !== (action === 'ship' ? 'paid' : 'shipped')) fail(409,'INVALID_ORDER_STATE','当前订单状态不允许此操作。');
  const at = Date.now();
  const stamp = rec => scope.stamp(rec,ctx,{ simulated:true, source_ref:'order:' + id });
  return store.transaction(() => {
    let receipt = null;
    if (action === 'ship') {
      db.fulfillments[id] = stamp({id,order_id:id,nodes:[{at,text:'商家已确认发货（模拟履约）'}]});
      order.status = order.fulfill_status = 'shipped';
    } else {
      const rows = quantities(order,body.received_qty);
      const notes = body.shortage_damage ?? [];
      if (!Array.isArray(notes)) fail(422,'INVALID_RECEIPT','缺货破损记录应为数组。');
      receipt = stamp({ id:receiptKey,receive_unique_key:receiptKey,order_id:id,label:'演示凭证',received_qty:rows,shortage_damage:notes,at });
      for (const row of rows) {
        if (inventory.list(ctx).some(i => i.sku_id === row.sku_id)) continue;
        const item = order.items.find(i => i.sku_id === row.sku_id);
        const stockId = store.uid('inv');
        db.inventory[stockId] = stamp({id:stockId,sku_id:row.sku_id,name:item.name,unit:item.base_unit,on_hand:0,daily_usage:null,daily_usage_source:null});
      }
      inventory.applyReceiptDelta(ctx,id,rows);
      db.receipts[receiptKey] = receipt;
      order.status = order.fulfill_status = 'received';
      order.received_at = at;
      db.fulfillments[id].nodes.push({at,text:'商家确认收货（模拟履约）'});
    }
    const nodes = db.fulfillments[id].nodes;
    order.timeline.push({at,status:order.status,text:nodes.at(-1).text,who:'商家'});
    agent.emit(db.sessions[order.session_id], action === 'ship' ? 'order_shipped' : 'order_received', {event_id:action+':'+id,ledger_ok:!!receipt});
    log.write(ctx,'order.'+action,'order',id,null,{status:order.status});
    return {ok:true,order,receipt,fulfillment:db.fulfillments[id],agent_state:agent.forSession(order.session_id)};
  });
}
module.exports = {update};
