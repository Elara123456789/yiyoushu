const { API_BASE } = require('./config');

App({
  globalData: {
    boot: null,
    sessionId: '',
  },
  onLaunch() {
    this.globalData.token=my.getStorageSync({key:'procure.token'}).data||'';
    const saved = my.getStorageSync({ key: 'procure.session' });
    if (saved && saved.data) this.globalData.sessionId = saved.data;
    my.request({
      url: API_BASE + '/api/bootstrap',
      method: 'GET',
      success: (res) => { this.globalData.boot = res.data || null; },
      fail: () => {},
    });
  },
});
