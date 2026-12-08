const api = require('../../utils/api');

Page({
  data: {
    shop: '商家工作空间',
    address: '读取收货信息…',
    contact: '—',
    stats: { orders: '—', suppliers: '—', items: '—' },
    memItems: [],
    taskText: '',
    provider: '读取中',
  },

  onShow() { this.load(); },

  async load() {
    try {
      const [mem, tasks, boot] = await Promise.all([
        api.request('/api/memory'),
        api.request('/api/tasks'),
        api.request('/api/bootstrap'),
      ]);
      const prefs = mem.prefs || (boot && boot.prefs) || {};
      const addr = prefs.address || '';
      const m = addr.match(/·\s*([^（(]+)/);
      const tk = tasks.tasks || [];
      const working = tk.filter((t) => t.status === 'active' || t.status === 'draft').length;
      this.setData({
        shop: m ? m[1].trim() : '商家工作空间',
        address: addr || '还没有收货地址',
        contact: prefs.contact || '—',
        stats: { orders: mem.orders_count, suppliers: (mem.suppliers || []).length, items: (mem.items || []).length },
        memItems: (mem.items || []).slice(0, 5),
        taskText: working ? working + ' 条在用' : '暂无',
        provider: (boot && boot.provider && boot.provider.label) || '未知',
      });
    } catch (e) {
      /* 保持占位，不白屏 */
    }
  },

  async login(e) {
    try{const r=await api.request('/api/auth/login',{method:'POST',data:e.detail.value});
      const globals=getApp().globalData;globals.token=r.token;globals.sessionId='';my.setStorageSync({key:'procure.token',data:r.token});
      this.setData({account:r.user.display_name});await this.load();}
    catch(error){my.showToast({content:error.message});}
  },
  goTasks() { my.navigateTo({ url: '/pages/tasks/index' }); },
  goSuppliers() { my.navigateTo({ url: '/pages/suppliers/index' }); },
});
