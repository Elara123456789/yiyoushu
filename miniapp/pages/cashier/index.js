Page({
  data: { url: '' },
  onLoad(options) {
    const raw = (options && options.url) || '';
    let url = '';
    try {
      url = decodeURIComponent(raw);
    } catch (e) {
      url = raw;
    }
    this.setData({ url });
    my.setNavigationBar({ title: '安全支付（演示）' });
  },
  onMessage(e) {
    const d = e.detail || {};
    if (d.orderId) {
      my.redirectTo({ url: '/pages/order-detail/index?id=' + d.orderId });
    }
  },
  back() {
    my.navigateBack();
  },
});
