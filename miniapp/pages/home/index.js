const api = require('../../utils/api');

Page({
  data: {
    brief: '正在看一眼今天的采购…',
    todos: [],
    talks: [
      { label: '按示例来一单', text: '帮我买五百个一千毫升的打包盒，含运费不超过二百元' },
      { label: '再买上次那款', text: '再买上次那款，数量改成一千个' },
      { label: '设个周期任务', text: '以后每周五下午三点买五百个同款打包盒' },
      { label: '只买一样，帮我挑', text: '买点打包盒' },
    ],
    loading: true,
    error: '',
  },

  onShow() {
    this.load();
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const [orders, tasks] = await Promise.all([
        api.request('/api/orders'),
        api.request('/api/tasks'),
      ]);
      const list = orders.orders || [];
      const tk = tasks.tasks || [];
      const pending = list.filter((o) => ['awaiting_confirm', 'awaiting_payment', 'payment_unknown'].includes(o.status));
      const active = tk.filter((t) => t.status === 'active');
      const drafts = tk.filter((t) => t.status === 'draft');

      const parts = [];
      if (pending.length) parts.push(pending.length + ' 单待处理');
      if (active.length) parts.push(active.length + ' 条周期任务');
      if (drafts.length) parts.push(drafts.length + ' 条周期需求待确认');

      const todos = [];
      if (pending.length) {
        todos.push({ key: 'o', icon: '✓', title: pending.length + ' 单等你处理', sub: pending[0].items[0].name + ' · ' + pending[0].no, go: '去处理', to: 'orders' });
      }
      if (drafts.length) {
        todos.push({ key: 'd', icon: '?', title: drafts.length + ' 条周期需求待确认', sub: drafts[0].demand_text || drafts[0].title, go: '去看看', to: 'tasks' });
      }
      if (active.length) {
        todos.push({ key: 't', icon: '⏱', title: active.length + ' 条周期任务在跑', sub: active[0].rule.label, go: '看任务', to: 'tasks' });
      }
      if (!pending.length && !drafts.length && !active.length) {
        todos.push({ key: 'c', icon: '+', title: '说一句要买什么', sub: '打包盒 / 一次性手套 / 餐巾纸', go: '去对话', to: 'chat' });
      }

      this.setData({
        brief: parts.length ? '今天 ' + parts.length + ' 件事：' + parts.join('、') + '。' : '今天没有待办。要补货说一句，我盯着就行。',
        todos,
        loading: false,
      });
    } catch (e) {
      this.setData({ loading: false, brief: '数据没读出来，点重试。', error: e.message || '读取失败' });
    }
  },

  openTodo(e) {
    const to = e.currentTarget.dataset.to;
    if (to === 'tasks') return my.navigateTo({ url: '/pages/tasks/index' });
    if (to === 'orders') return my.switchTab({ url: '/pages/procure/index' });
    if (to === 'chat') return my.switchTab({ url: '/pages/ashu/index' });
  },

  pickTalk(e) {
    getApp().globalData.pendingText = e.currentTarget.dataset.text;
    my.switchTab({ url: '/pages/ashu/index' });
  },

  goSuppliers() {
    my.navigateTo({ url: '/pages/suppliers/index' });
  },
  goTasks() {
    my.navigateTo({ url: '/pages/tasks/index' });
  },
});
