const api = require('../../utils/api');

Page({
  data: {
    kinds: [],
    cats: [],
    list: [],
    total: 0,
    filterKind: 'all',
    filterCat: 'all',
    query: '',
    loading: true,
    error: '',
  },

  onLoad() { this.load(); },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const r = await api.request('/api/market');
      this.all = (r.merchants || []).map((m) => Object.assign({}, m, {
        metricText: (m.metrics || []).map((x) => x.label + ' ' + x.value).join(' · '),
      }));
      this.catList = [{ id: 'all', name: '全部品类', count: 0 }].concat(r.categories || []);
      this.kindList = r.kinds || [];
      this.setData({
        kinds: this.kindList,
        cats: this.catList,
        total: r.total || this.all.length,
        loading: false,
      });
      this.apply();
    } catch (e) {
      this.setData({ loading: false, error: e.message || '读取失败' });
    }
  },

  onQuery(e) {
    this.setData({ query: e.detail.value });
    this.apply();
  },
  setKind(e) {
    this.setData({ filterKind: e.currentTarget.dataset.id });
    this.apply();
  },
  setCat(e) {
    this.setData({ filterCat: e.currentTarget.dataset.id });
    this.apply();
  },

  apply() {
    const q = (this.data.query || '').trim().toLowerCase();
    const list = (this.all || []).filter((m) => {
      if (this.data.filterKind !== 'all' && m.kind !== this.data.filterKind) return false;
      if (this.data.filterCat !== 'all' && !(m.categoryIds || []).includes(this.data.filterCat)) return false;
      if (q && String(m.search || '').indexOf(q) < 0) return false;
      return true;
    });
    this.setData({ list });
  },

  openDetail(e) {
    my.navigateTo({ url: '/pages/supplier-detail/index?id=' + e.currentTarget.dataset.id });
  },
});
