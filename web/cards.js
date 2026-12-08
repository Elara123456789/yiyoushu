'use strict';
const cardViews = {
  purchase_requirement: ['采购需求', p => [p.category, p.qty && p.qty+p.qty_unit, p.budget!=null && '预算 ¥'+p.budget]],
  supplier_compare: ['供应商比价', p => p.options?.map(o => o.supplier_name+' · ¥'+o.total)],
  inventory_warning: ['库存预警', p => ['需补货 '+p.risk_count+' 项']],
  replenish_suggest: ['补货建议', p => p.needs_estimate || p.error ? ['请确认日均消耗'] : p.items?.map(i=>i.name+' · '+i.suggest_qty)],
  price_alert: ['报价变动',p=>p.rows?.map(i=>i.prev_price+' → '+i.cur_price+'（'+i.change_pct+'%）')],
  purchase_list: ['联合采购清单',p=>['合计 ¥'+p.total, ...(p.conflicts||[]).map(row=>row.message), ...p.items.map(i=>i.sku_id+' × '+i.qty)]],
  purchase_memory:['采购记忆',p=>[p.label]],product_recommend:['商品推荐',p=>[p.name]],
  recurring_task:['周期任务',p=>[p.title]],order_review:['订单审核',p=>[p.status]],
  payment_status:['支付状态',p=>[p.status]],fulfillment:['模拟履约',p=>[p.status]],
  expense_analysis:['采购支出',p=>[p.total]],exception:['需处理',p=>[p.message]]
};
function renderBusinessCards(cards,onAction){
  const block=document.createElement('div');
  for(const c of cards||[]){
    const view=cardViews[c.card_type]; if(!Array.isArray(view))continue;
    const card=document.createElement('article');card.className='card';
    const title=document.createElement('h3');title.textContent=view[0];card.append(title);
    for(const line of (view[1](c.payload)||[]).filter(Boolean)){
      const p=document.createElement('div');p.textContent=line;card.append(p);
    }
    const ref=document.createElement('small');ref.textContent=c.source_ref;card.append(ref);
    for(const action of c.actions||[]){
      if(!['recalc','edit_draft','calc','review'].includes(action.action))continue;
      const button=document.createElement('button');button.className='chip';button.textContent=action.label;
      if(action.action==='review' && c.payload.status==='conflicts'){button.disabled=true;button.textContent='需先调整清单';}
      button.onclick=()=>onAction(c,action);card.append(button);
    }
    block.append(card);
  }
  return block;
}
