const api = require('../../utils/api');
const fmt = require('../../utils/format');

let seq = 0;

Page({
  data: {
    messages: [],
    input: '',
    sending: false,
    error: '',
    candidates: [],
    taskDraft: null,
    intoView: '',
  },

  onLoad() {
    this.boot();
  },

  onShow() {
    const app = getApp();
    const text = app.globalData.pendingText;
    if (text) {
      app.globalData.pendingText = '';
      this.setData({ input: text });
      this.send();
    }
  },

  async boot() {
    try {
      const r = await api.ensureSession();
      const s = r.session;
      this.sessionId = r.sessionId;
      this.applySession(s);
    } catch (e) {
      this.setData({ error: e.message || '连不上服务，请稍后重试' });
    }
  },

  applySession(s) {
    const src = (s.messages || []).map((m) => this.msg(m.role === 'user' ? 'user' : 'agent', m.text, m.created_at));
    const td = s.task_draft ? this.normalizeTask(s.task_draft) : null;
    this.setData({
      messages: src,
      taskDraft: td,
      candidates: this.pickCandidates(s.draft),
      intoView: src.length ? src[src.length - 1].key : '',
    });
  },

  msg(role, text, at) {
    seq += 1;
    return { key: 'm' + seq, role, text: String(text || ''), at: at || Date.now() };
  },

  normalizeTask(td) {
    const missing = Array.isArray(td.missing) ? td.missing : [];
    return Object.assign({}, td, { missingText: missing.length ? missing.join('、') : '品类或规格' });
  },

  pickCandidates(draft) {
    const list = draft && draft.candidates && draft.candidates.available ? draft.candidates.available : [];
    return list.slice(0, 3).map((c) => ({
      sku_id: c.sku_id,
      name: c.name,
      total: c.total,
      best: !!c.best,
      eta_text: c.eta_text,
      supplier: c.supplier || { name: '' },
    }));
  },

  onInput(e) {
    this.setData({ input: e.detail.value });
  },

  async send() {
    const text = (this.data.input || '').trim();
    if (!text || this.data.sending) return;
    const userMsg = this.msg('user', text);
    const messages = this.data.messages.concat(userMsg);
    this.setData({ messages, input: '', sending: true, error: '', intoView: userMsg.key });

    try {
      if (!this.sessionId) {
        const r = await api.ensureSession();
        this.sessionId = r.sessionId;
      }
      const res = await api.request('/api/chat', { method: 'POST', data: { session_id: this.sessionId, text } });
      const reply = this.msg('agent', (res.message && res.message.text) || '我看了一下，暂时没有可说的。');
      const td = res.task_draft ? this.normalizeTask(res.task_draft) : null;
      this.setData({
        cards:res.cards||[],stateLabel:(res.agent_state && res.agent_state.label)||'',
        messages: messages.concat(reply),
        candidates: this.pickCandidates(res.draft),
        taskDraft: td,
        sending: false,
        intoView: reply.key,
      });
    } catch (e) {
      this.setData({ sending: false, error: e.message || '发送失败，请重试' });
    }
  },

  async placeOrder(e) {
    const sku = e.currentTarget.dataset.sku;
    if (!sku || this.busy) return;
    this.busy = true;
    my.showLoading({ content: '下单中…' });
    try {
      const created = await api.request('/api/orders', { method: 'POST', data: { session_id: this.sessionId, sku_id: sku } });
      const order = created.order;
      my.hideLoading();
      my.navigateTo({ url: '/pages/order-review/index?id=' + encodeURIComponent(order.id) });
    } catch (err) {
      my.hideLoading();
      const msg = (err.data && (err.data.message || (err.data.constraints && err.data.constraints.failures && err.data.constraints.failures[0] && err.data.constraints.failures[0].reason))) || err.message || '下单失败';
      this.setData({ error: msg });
      my.showToast({ content: msg, type: 'fail' });
    } finally {
      this.busy = false;
      my.hideLoading();
    }
  },

  async confirmTask() {
    const td = this.data.taskDraft;
    if (!td) return;
    if (!td.sku_id) {
      my.showToast({ content: '先在对话里补一句品类', type: 'none' });
      return;
    }
    my.showLoading({ content: '创建任务…' });
    try {
      await api.request('/api/tasks', {
        method: 'POST',
        data: {
          session_id: this.sessionId,
          task: { record_id: td.record_id, sku_id: td.sku_id, qty: td.qty, qty_unit: td.qty_unit, budget: td.budget, rule: td.rule },
        },
      });
      my.hideLoading();
      my.showToast({ content: '周期任务已生效', type: 'success' });
      this.setData({ taskDraft: null });
    } catch (e) {
      my.hideLoading();
      my.showToast({ content: e.message || '创建失败', type: 'fail' });
    }
  },
});
