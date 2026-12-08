const api = require('../../utils/api');
const fmt = require('../../utils/format');

Page({
  data: {
    order: null,
    statusText: '',
    statusClass: '',
    amount: '',
    goodsText: '0.00',
    freightText: '0.00',
    loading: true,
    error: '',
  },

  onLoad(options) {
    this.id = options.id;
    this.load();
  },

  onShow() {
    if (this.id) this.load();
  },

  async load() {
    if (!this.id) return this.setData({ loading: false, error: '缺少订单号' });
    this.setData({ loading: true, error: '' });
    try {
      const r = await api.request('/api/orders/' + this.id);
      this.payment = r.payment || null;
      const o = r.order;
      const st = fmt.statusOf(o.status);
      const item = (o.items && o.items[0]) || {};
      const timeline = (o.timeline || []).slice().reverse().map((t) => ({ at: t.at, when: fmt.when(t.at), text: t.text }));
      this.setData({
        order: Object.assign({}, o, {
          createdText: fmt.when(o.created_at),
          timeline,
          items: (o.items || []).map((it) => Object.assign({}, it, { priceText: fmt.money((it.price_per_unit || 0) * (it.billable_qty || 0)) })),
        }),
        statusText: st.t,
        statusClass: st.c,
        amount: fmt.money(o.total),
        goodsText: Number(item.goods_amount || 0).toFixed(2),
        freightText: Number(item.freight || 0).toFixed(2),
        loading: false,
      });
    } catch (e) {
      this.setData({ loading: false, error: e.message || '订单读取失败' });
    }
  },


  async confirmOrder() {
    my.navigateTo({ url: '/pages/order-review/index?id=' + encodeURIComponent(this.id) });
  },

  async payOrder() {
    if (!this.payment) return my.showToast({ content: '没有待支付的支付单', type: 'none' });
    // 有收银台地址就走小程序内 web-view，和网页端打开收银台是同一套流程
    if (this.payment.pay_url) {
      return my.navigateTo({ url: '/pages/cashier/index?url=' + encodeURIComponent(this.payment.pay_url) });
    }
    my.showLoading({ content: '支付中…' });
    try {
      await api.request('/api/payments/' + this.payment.id + '/simulate', { method: 'POST', data: { outcome: 'success' } });
      my.hideLoading();
      my.showToast({ content: '已支付（演示）', type: 'success' });
      this.load();
    } catch (e) {
      my.hideLoading();
      my.showToast({ content: e.message || '支付失败', type: 'fail' });
    }
  },

  cancelOrder() {
    const self = this;
    my.confirm({
      title: '取消订单',
      content: '取消后不能恢复，历史记录会保留。',
      confirmButtonText: '取消订单',
      cancelButtonText: '再想想',
      success(res) {
        if (!res.confirm) return;
        my.showLoading({ content: '取消中…' });
        api.request('/api/orders/' + self.id + '/cancel', { method: 'POST', data: { reason: '小程序端取消' } })
          .then(() => {
            my.hideLoading();
            my.showToast({ content: '订单已取消', type: 'success' });
            self.load();
          })
          .catch((e) => {
            my.hideLoading();
            my.showToast({ content: e.message || '取消失败', type: 'fail' });
          });
      },
    });
  },
});
