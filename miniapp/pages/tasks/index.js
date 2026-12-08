const api = require('../../utils/api');
const fmt = require('../../utils/format');

Page({
  data: { list: [], loading: true, error: '' },

  onShow() { this.load(); },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const r = await api.request('/api/tasks');
      const list = (r.tasks || []).map((t) => {
        const st = fmt.statusOf(t.status);
        const missing = Array.isArray(t.missing) ? t.missing : [];
        return {
          id: t.id,
          status: t.status,
          statusText: st.t,
          statusClass: st.c,
          title: t.title,
          ruleText: t.rule ? t.rule.label : '',
          qtyText: t.qty ? t.qty + ' ' + (t.qty_unit || '个') : '待补充',
          budgetText: t.budget == null ? '不限' : '¥' + t.budget,
          itemText: t.item_name ? t.item_name + (t.spec_text ? ' · ' + t.spec_text : '') : (t.status === 'draft' ? '待匹配商品型号' : ''),
          demandText: t.demand_text || '',
          missingText: missing.join('、'),
          skuId: t.sku_id || '',
        };
      });
      this.setData({ list, loading: false });
    } catch (e) {
      this.setData({ loading: false, error: e.message || '读取失败' });
    }
  },

  async confirm(e) {
    const id = e.currentTarget.dataset.id;
    const t = this.data.list.find((x) => x.id === id);
    if (!t) return;
    my.showLoading({ content: '确认中…' });
    try {
      await api.request('/api/tasks', {
        method: 'POST',
        data: { session_id: getApp().globalData.sessionId || '', task: { record_id: id, sku_id: t.skuId } },
      });
      my.hideLoading();
      my.showToast({ content: '周期任务已生效', type: 'success' });
      this.load();
    } catch (err) {
      my.hideLoading();
      my.showToast({ content: err.message || '确认失败', type: 'fail' });
    }
  },

  cancel(e) { this.patch(e, 'cancel', '需求已删除'); },
  pause(e) { this.patch(e, 'pause', '任务已暂停'); },
  resume(e) { this.patch(e, 'resume', '任务已恢复'); },
  run(e) {
    const id = e.currentTarget.dataset.id;
    my.showLoading({ content: '执行中…' });
    api.request('/api/tasks/' + id, { method: 'PATCH', data: { action: 'run' } })
      .then((r) => {
        my.hideLoading();
        my.showToast({ content: '已生成订单 ' + (r.order ? r.order.no : ''), type: 'success' });
        this.load();
      })
      .catch((err) => {
        my.hideLoading();
        my.showToast({ content: err.message || '执行失败', type: 'fail' });
        this.load();
      });
  },

  patch(e, action, okText) {
    const id = e.currentTarget.dataset.id;
    my.showLoading({ content: '处理中…' });
    api.request('/api/tasks/' + id, { method: 'PATCH', data: { action } })
      .then(() => {
        my.hideLoading();
        my.showToast({ content: okText, type: 'success' });
        this.load();
      })
      .catch((err) => {
        my.hideLoading();
        my.showToast({ content: err.message || '操作失败', type: 'fail' });
      });
  },

  goChat() { my.switchTab({ url: '/pages/ashu/index' }); },
});
