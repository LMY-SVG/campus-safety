const campuses = require('../../utils/campuses');
const api = require('../../utils/api');

function emptyStats() {
  return { total: campuses.length, done: 0, todo: campuses.length, hazard: 0, pending: 0, repair: 0, idle: 0, pct: 0 };
}

const STATUS_OPTIONS = ['全部', '已巡查', '未巡查', '有隐患'];

Page({
  data: {
    status: 'loading',
    errorText: '',
    keyword: '',
    statusOptions: STATUS_OPTIONS,
    statusIndex: 0,
    statusLabel: '全部',
    inspector: '',
    inspectorFirst: '我',
    loginError: '',
    list: [],
    stats: emptyStats(),
  },

  onLoad() {
    const name = wx.getStorageSync('inspectorName') || '';
    this.setData({
      inspector: name,
      inspectorFirst: name ? name.substring(0, 1) : '我',
    });
    this.load();
  },

  onShow() {
    if (this.loadedOnce) this.load(true);
  },

  onPullDownRefresh() {
    this.load(true).then(() => {
      wx.stopPullDownRefresh();
    });
  },

  load(silent) {
    if (!silent) this.setData({ status: 'loading' });
    return api
      .loadOverview()
      .then((res) => {
        this.raw = res;
        this.loadedOnce = true;
        this.build();
        this.setData({ status: 'ready', errorText: '', loginError: getApp().globalData.loginError });
      })
      .catch((err) => {
        this.setData({
          status: 'error',
          errorText: (err && (err.message || err.msg)) || '数据加载失败，请检查网络后重试',
          loginError: getApp().globalData.loginError,
        });
      });
  },

  build() {
    const res = this.raw || { inspections: [], hazards: [], repairs: [], idle: [] };
    const inspectionMap = {};
    res.inspections.forEach((row) => {
      inspectionMap[row.campus_id] = row;
    });
    const hazardMap = {};
    res.hazards.forEach((row) => {
      const id = row.campus_id;
      if (!hazardMap[id]) hazardMap[id] = { count: 0, pending: 0 };
      hazardMap[id].count += 1;
      if (row.suggestion && row.suggestion !== '无' && !row.track_status) hazardMap[id].pending += 1;
    });
    const repairMap = {};
    res.repairs.forEach((row) => {
      repairMap[row.campus_id] = (repairMap[row.campus_id] || 0) + 1;
    });
    const idleMap = {};
    res.idle.forEach((row) => {
      if (row.has_item) idleMap[row.campus_id] = (idleMap[row.campus_id] || 0) + 1;
    });

    const stats = emptyStats();
    const list = campuses.map((c) => {
      const inspection = inspectionMap[c.id];
      const hz = hazardMap[c.id] || { count: 0, pending: 0 };
      const done = !!inspection;
      if (done) stats.done += 1;
      stats.hazard += hz.count;
      stats.pending += hz.pending;
      stats.repair += repairMap[c.id] || 0;
      stats.idle += idleMap[c.id] || 0;
      return Object.assign({}, c, {
        done: done,
        hazardCount: hz.count,
        pendingCount: hz.pending,
        repairCount: repairMap[c.id] || 0,
        inspector: (inspection && inspection.inspector) || '',
        inspect_date: (inspection && inspection.inspect_date) || '',
      });
    });
    stats.todo = stats.total - stats.done;
    stats.pct = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;

    this.fullList = list;
    this.setData({ stats: stats });
    this.applyFilter();
  },

  applyFilter() {
    const keyword = (this.data.keyword || '').trim();
    const statusLabel = this.data.statusLabel;
    const list = (this.fullList || []).filter((c) => {
      if (statusLabel === '已巡查' && !c.done) return false;
      if (statusLabel === '未巡查' && c.done) return false;
      if (statusLabel === '有隐患' && !c.hazardCount) return false;
      if (keyword) {
        const text = c.name + (c.grp || '') + (c.leader || '');
        if (text.indexOf(keyword) === -1) return false;
      }
      return true;
    });
    this.setData({ list: list });
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value });
    this.applyFilter();
  },

  onStatus(e) {
    const index = Number(e.detail.value);
    this.setData({ statusIndex: index, statusLabel: STATUS_OPTIONS[index] });
    this.applyFilter();
  },

  editName() {
    wx.showModal({
      title: '排查人姓名',
      editable: true,
      placeholderText: '请输入你的姓名',
      content: this.data.inspector || '',
      success: (res) => {
        if (res.confirm && res.content) {
          const name = res.content.trim();
          wx.setStorageSync('inspectorName', name);
          this.setData({ inspector: name, inspectorFirst: name.substring(0, 1) });
        }
      },
    });
  },

  openCampus(e) {
    wx.navigateTo({ url: '/pages/campus/campus?id=' + e.currentTarget.dataset.id });
  },
});
