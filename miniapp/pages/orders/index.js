const api = require('../../utils/api');
const fmt = require('../../utils/format');

Page({
  data: {
    list: [],
    filter: 'all',
    counts: { all: 0, todo: 0, done: 0 },
    loading: true,
    error: '',
  },

  onShow() {
    this.load();
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const r = await api.request('/api/orders');
      this.orders = (r.orders || []).map((o) => {
        const st = fmt.statusOf(o.status);
        const item = (o.items && o.items[0]) || {};
        return {
          id: o.id,
          no: o.no,
          status: o.status,
          statusText: st.t,
          statusClass: st.c,
          name: item.name || '采购订单',
          supplier: (item.supplier && item.supplier.name) || '',
          when: fmt.when(o.created_at),
          amount: fmt.money(o.total),
        };
      });
      const counts = {
        all: this.orders.length,
        todo: this.orders.filter((o) => ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status)).length,
        done: this.orders.filter((o) => ['paid', 'supplier_accepted', 'shipped', 'delivered'].includes(o.status)).length,
      };
      this.setData({ counts, loading: false });
      this.applyFilter();
    } catch (e) {
      this.setData({ loading: false, error: e.message || '订单读取失败' });
    }
  },

  setFilter(e) {
    this.setData({ filter: e.currentTarget.dataset.f });
    this.applyFilter();
  },

  applyFilter() {
    const f = this.data.filter;
    const all = this.orders || [];
    const list = f === 'todo'
      ? all.filter((o) => ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status))
      : f === 'done'
      ? all.filter((o) => ['paid', 'supplier_accepted', 'shipped', 'delivered'].includes(o.status))
      : all;
    this.setData({ list });
  },

  goDetail(e) {
    my.navigateTo({ url: '/pages/order-detail/index?id=' + e.currentTarget.dataset.id });
  },

  goChat() {
    my.switchTab({ url: '/pages/ashu/index' });
  },
});
