const { API_BASE } = require('../config');

function request(path, options) {
  const opt = options || {};
  return new Promise((resolve, reject) => {
    my.request({
      url: API_BASE + path,
      method: opt.method || 'GET',
      data: opt.data,
      headers: { 'Content-Type': 'application/json', ...(getApp().globalData.token ? {Authorization:'Bearer '+getApp().globalData.token} : {}) },
      timeout: 20000,
      success(res) {
        const body = res.data || {};
        if (res.status >= 200 && res.status < 300) return resolve(body);
        const err = new Error(body.message || body.error || '请求失败');
        err.status = res.status;
        err.data = body;
        reject(err);
      },
      fail(err) {
        reject(new Error((err && err.errorMessage) || '网络异常，请稍后重试'));
      },
    });
  });
}

async function ensureSession() {
  const app = getApp();
  const id = app.globalData.sessionId;
  if (id) {
    try {
      const s = await request('/api/session/' + encodeURIComponent(id));
      return { sessionId: id, session: s, restored: true };
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  const created = await request('/api/session', { method: 'POST', data: {} });
  app.globalData.sessionId = created.session_id;
  my.setStorageSync({ key: 'procure.session', data: created.session_id });
  return { sessionId: created.session_id, session: created, restored: false };
}

module.exports = { request, ensureSession, API_BASE };
