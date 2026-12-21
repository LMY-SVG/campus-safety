const campuses = require('../../utils/campuses');
const api = require('../../utils/api');

Page({
  data: {
    campusId: '',
    campusName: '',
    status: 'loading',
    pending: [],
    decided: [],
    filter: 'pending',
  },

  onLoad(query) {
    const id = (query && query.id) || '';
    const campus = id ? campuses.filter((c) => c.id === id)[0] : null;
    this.setData({ campusId: id, campusName: campus ? campus.name : '全部校区' });
    this.load();
  },

  load() {
    this.setData({ status: 'loading' });
    api
      .selectAll('hazards', '*')
      .then((rows) => {
        const target = this.data.campusId ? rows.filter((r) => r.campus_id === this.data.campusId) : rows;
        const list = target
          .filter((r) => r.suggestion && r.suggestion !== '无')
          .map((r) => ({
            id: r.id,
            campus_id: r.campus_id,
            campus_name: r.campus_name,
            category: r.category,
            checkpoint: r.checkpoint,
            description: r.description,
            suggestion: r.suggestion,
            track_status: r.track_status || '',
            inspector: r.inspector,
            inspect_date: r.inspect_date,
            imageCount: (r.images || []).length,
            cost: r.cost,
            finish_date: r.finish_date || '',
            report_date: r.report_date || '',
            remark: r.remark || '',
          }))
          .sort((a, b) => (a.track_status === b.track_status ? 0 : a.track_status ? 1 : -1));
        this.all = list;
        this.setData({ status: 'ready' });
        this.applyFilter();
      })
      .catch((err) => {
        this.setData({ status: 'ready' });
        wx.showToast({ title: (err && (err.message || err.msg)) || '加载失败', icon: 'none' });
      });
  },

  applyFilter() {
    const all = this.all || [];
    this.setData({
      pending: all.filter((r) => !r.track_status),
      decided: all.filter((r) => r.track_status),
    });
  },

  onFilter(e) {
    this.setData({ filter: e.currentTarget.dataset.f });
  },

  setStatus(e) {
    const id = e.currentTarget.dataset.id;
    const status = e.currentTarget.dataset.s;
    api
      .updateTrack(id, status)
      .then(() => {
        (this.all || []).forEach((r) => {
          if (r.id === id) r.track_status = status;
        });
        this.applyFilter();
        wx.showToast({ title: '已更新', icon: 'success' });
      })
      .catch((err) => {
        wx.showModal({
          title: '更新失败',
          content: (err && (err.message || err.msg)) || '请稍后重试',
          showCancel: false,
        });
      });
  },
});
