const STATUS = {
  awaiting_confirm: { t: '待确认', c: 'amber' },
  awaiting_payment: { t: '待支付', c: 'amber' },
  payment_unknown: { t: '支付待确认', c: 'amber' },
  paid: { t: '已支付', c: 'green' },
  supplier_accepted: { t: '供应商备货', c: 'blue' },
  shipped: { t: '运输中', c: 'blue' },
  delivered: { t: '已签收', c: 'green' },
  cancelled: { t: '已取消', c: 'gray' },
  active: { t: '启用中', c: 'green' },
  paused: { t: '已暂停', c: 'amber' },
  draft: { t: '待确认需求', c: 'amber' },
};

function money(n) {
  return '¥' + Number(n || 0).toFixed(2);
}
function when(ts) {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function statusOf(s) {
  return STATUS[s] || { t: s, c: 'gray' };
}
module.exports = { STATUS, money, when, statusOf };
