const api = require('../../utils/api');
const fmt = require('../../utils/format');

Page({
  data: {
    merchant: null,
    about: [],
    rows: [],
    capTitle: '',
    capNote: '',
    notice: '',
    ask: '',
    history: [],
    loading: true,
    error: '',
  },

  onLoad(options) {
    this.id = options.id;
    this.load();
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const d = await api.request('/api/market/' + this.id);
      const cap = d.capability || {};
      const cols = cap.columns || [];
      const rows = (cap.rows || []).map((r, i) => ({
        key: 'r' + i,
        cells: cols.map((c) => ({ label: c.label, value: r[c.key] == null || r[c.key] === '' ? '—' : String(r[c.key]) })),
        pending: !!r.pending,
        item: r.inquiryItem || '',
      }));
      this.setData({
        merchant: d,
        about: d.about || [],
        rows,
        capTitle: cap.title || '供应能力',
        capNote: cap.note || '',
        notice: d.notice || '',
        ask: '请问「' + ((cap.rows && cap.rows[0] && cap.rows[0].inquiryItem) || d.name) + '」的起订量和含运费报价是多少？',
        loading: false,
      });
      this.loadHistory();
    } catch (e) {
      this.setData({ loading: false, error: e.message || '读取失败' });
    }
  },

  async loadHistory() {
    try {
      const r = await api.request('/api/inquiries?merchant_id=' + encodeURIComponent(this.id));
      const history = (r.inquiries || []).map((x) => ({ id: x.id, text: x.message, when: fmt.when(x.created_at) }));
      this.setData({ history });
    } catch (e) {
      /* 历史读取失败不影响询价 */
    }
  },

  onAsk(e) {
    this.setData({ ask: e.detail.value });
  },

  askItem(e) {
    this.setData({ ask: '请问「' + e.currentTarget.dataset.item + '」的起订量和含运费报价是多少？' });
  },

  async sendInquiry() {
    const text = (this.data.ask || '').trim();
    if (!text) return my.showToast({ content: '先写一句询价内容', type: 'none' });
    my.showLoading({ content: '发送中…' });
    try {
      await api.request('/api/inquiries', { method: 'POST', data: { merchant_id: this.id, message: text } });
      my.hideLoading();
      my.showToast({ content: '询价已记录', type: 'success' });
      this.setData({ ask: '' });
      this.loadHistory();
    } catch (e) {
      my.hideLoading();
      my.showToast({ content: e.message || '发送失败', type: 'fail' });
    }
  },
});
