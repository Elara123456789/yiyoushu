const api=require('../../utils/api');
Page({data:{rows:[],week:'—'},async onShow(){
  try{const [stock,report]=await Promise.all([api.request('/api/inventory'),api.request('/api/reports/weekly')]);
  this.setData({rows:stock.inventory,week:(report.week_purchase.value===null||report.week_purchase.value===undefined)?'—':report.week_purchase.value});}
  catch(e){this.setData({error:e.message});}
}});
