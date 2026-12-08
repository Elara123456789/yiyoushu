'use strict';
const store = require('./store');

// Preserve the demo store's legacy fields; other shops own their settings.
function settings(ctx) {
  const db = store.get();
  const id = ctx?.merchant_id || 'm_demo';
  if (id === 'm_demo') {
    db.memory_hidden ||= {skus:[], suppliers:[], orders:[]};
    return {prefs:db.prefs, hidden:db.memory_hidden};
  }
  const merchant = db.merchants[id];
  if (!merchant) throw new Error('商户不存在');
  merchant.settings ||= {prefs:{address:'',contact:''}, hidden:{skus:[],suppliers:[],orders:[]}};
  return merchant.settings;
}
module.exports = settings;
