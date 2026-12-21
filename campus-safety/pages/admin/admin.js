const api = require('../../utils/api');

const PASSWORD = '8888';

Page({
  data: {
    unlocked: false,
    pwd: '',
    status: 'idle',
    scopeName: '',
    list: [],
    editing: null,
    editingShow: false,
    saving: false,
  },

  onLoad(query) {
    this.campusId = (query && query.id) || '';
    if (this.campusId) {
      const campus = require('../../utils/campuses').filter((c) => c.id === this.campusId)[0];
      this.setData({ scopeName: campus ? campus.name : '' });
    }
    if (wx.getStorageSync('adminUnlocked')) {
      this.setData({ unlocked: true });
      this.load();
    }
  },

  onPwd(e) {
    this.setData({ pwd: e.detail.value });
  },

  unlock() {
    if (this.data.pwd.trim() === PASSWORD) {
      wx.setStorageSync('adminUnlocked', true);
      this.setData({ unlocked: true, pwd: '' });
      this.load();
    } else {
      wx.showToast({ title: '口令不正确', icon: 'none' });
    }
  },

  load() {
    this.setData({ status: 'loading' });
    api
      .selectAll('hazards', '*')
      .then((rows) => {
        const list = rows
          .filter((r) => r.track_status === '已提报流程')
          .filter((r) => !this.campusId || r.campus_id === this.campusId)
          .map((r) => ({
            id: r.id,
            campus_name: r.campus_name,
            category: r.category,
            checkpoint: r.checkpoint,
            description: r.description,
            suggestion: r.suggestion,
            inspector: r.inspector,
            inspect_date: r.inspect_date,
            report_date: r.report_date || '',
            finish_date: r.finish_date || '',
            cost: r.cost === null || r.cost === undefined ? '' : r.cost,
            remark: r.remark || '',
          }));
        this.setData({ list: list, status: 'ready' });
      })
      .catch(() => {
        this.setData({ status: 'ready' });
      });
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const row = this.data.list.filter((r) => r.id === id)[0];
    this.setData({
      editingShow: true,
      editing: {
        id: row.id,
        campus_name: row.campus_name,
        description: row.description,
        report_date: row.report_date,
        finish_date: row.finish_date,
        cost: String(row.cost === null || row.cost === undefined ? '' : row.cost),
        remark: row.remark,
      },
    });
  },

  closeEdit() {
    this.setData({ editingShow: false, editing: null });
  },

  noop() {},

  onEditField(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['editing.' + field]: e.detail.value });
  },

  pickDate(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['editing.' + field]: e.detail.value });
  },

  saveEdit() {
    const editing = this.data.editing;
    if (!editing || this.data.saving) return;
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中', mask: true });
    api
      .updateAdminInfo(editing.id, {
        report_date: editing.report_date,
        finish_date: editing.finish_date,
        cost: editing.cost,
        remark: editing.remark,
      })
      .then(() => {
        wx.hideLoading();
        this.setData({ saving: false, editingShow: false, editing: null });
        wx.showToast({ title: '已保存', icon: 'success' });
        this.load();
      })
      .catch((err) => {
        wx.hideLoading();
        this.setData({ saving: false });
        wx.showModal({
          title: '保存失败',
          content: (err && (err.message || err.msg)) || '请稍后重试',
          showCancel: false,
        });
      });
  },
});
