const campuses = require('../../utils/campuses');
const api = require('../../utils/api');

Page({
  data: {
    status: 'loading',
    campus: null,
    inspection: null,
    hazards: [],
    hazardCount: 0,
    pendingCount: 0,
    trackedCount: 0,
    idleCount: 0,
    repairCount: 0,
    urgeShow: false,
    urgeMethod: '钉钉消息',
    urgeNote: '',
    urgeText: '',
    urgeMethods: ['钉钉消息', '电话', '微信', '当面沟通'],
    loginError: '',
    errorText: '',
  },

  onLoad(query) {
    const id = query && query.id;
    const campus = campuses.filter((c) => c.id === id)[0];
    if (!campus) {
      this.setData({ status: 'error', errorText: '未找到该校区' });
      return;
    }
    this.campus = campus;
    this.setData({ campus: campus, loginError: getApp().globalData.loginError });
    this.load();
  },

  onShow() {
    if (this.loadedOnce) this.load(true);
  },

  load(silent) {
    if (!silent) this.setData({ status: 'loading' });
    return api
      .loadCampusDetail(this.campus.id)
      .then((res) => {
        this.loadedOnce = true;
        const hazards = (res.hazards || []).map((h) => ({
          id: h.id,
          category: h.category,
          checkpoint: h.checkpoint,
          description: h.description,
          suggestion: h.suggestion,
          track_status: h.track_status || '',
          imageCount: (h.images || []).length,
          cost: h.cost,
          remark: h.remark || '',
          report_date: h.report_date || '',
          finish_date: h.finish_date || '',
        }));
        const pending = hazards.filter((h) => h.suggestion !== '无' && !h.track_status);
        const tracked = hazards.filter((h) => h.suggestion !== '无' && h.track_status);
        this.setData({
          status: 'ready',
          inspection: res.inspection,
          hazards: hazards,
          hazardCount: hazards.length,
          pendingCount: pending.length,
          trackedCount: tracked.length,
          idleCount: (res.idle || []).filter((i) => i.has_item).length,
          repairCount: (res.repairs || []).length,
          loginError: getApp().globalData.loginError,
        });
        this.pendingHazards = pending;
      })
      .catch((err) => {
        this.setData({
          status: 'error',
          errorText: (err && (err.message || err.msg)) || '加载失败，请下拉重试',
        });
      });
  },

  startInspect() {
    wx.navigateTo({ url: '/pages/inspect/inspect?id=' + this.campus.id });
  },

  openIdle() {
    wx.navigateTo({ url: '/pages/idle/idle?id=' + this.campus.id });
  },

  openRepair() {
    wx.navigateTo({ url: '/pages/repair/repair?id=' + this.campus.id });
  },

  openTrack() {
    wx.navigateTo({ url: '/pages/track/track?id=' + this.campus.id });
  },

  openAdmin() {
    wx.navigateTo({ url: '/pages/admin/admin?id=' + this.campus.id });
  },

  openUrge() {
    if (!this.data.pendingCount) {
      wx.showToast({ title: '暂无待维修隐患', icon: 'none' });
      return;
    }
    const lines = (this.pendingHazards || []).map((h, i) => i + 1 + '.' + h.checkpoint + '：' + (h.description || '') + '（' + h.suggestion + '）');
    const text =
      this.campus.name +
      ' 负责人 ' +
      this.campus.leader +
      ' 您好：本次校区安全隐患巡查发现 ' +
      this.data.pendingCount +
      ' 项待维修隐患，麻烦尽快安排处理，谢谢！\n' +
      lines.join('\n');
    this.setData({ urgeShow: true, urgeText: text });
  },

  closeUrge() {
    this.setData({ urgeShow: false });
  },

  pickMethod(e) {
    this.setData({ urgeMethod: e.currentTarget.dataset.m });
  },

  onUrgeNote(e) {
    this.setData({ urgeNote: e.detail.value });
  },

  copyUrge() {
    wx.setClipboardData({ data: this.data.urgeText });
  },

  submitUrge() {
    api
      .addUrge(this.campus, this.data.pendingCount, this.data.urgeMethod, this.data.urgeNote)
      .then(() => {
        this.setData({ urgeShow: false, urgeNote: '' });
        wx.showToast({ title: '催办已记录', icon: 'success' });
      })
      .catch((err) => {
        wx.showModal({ title: '记录失败', content: (err && (err.message || err.msg)) || '请稍后重试', showCancel: false });
      });
  },

  noop() {},
});
