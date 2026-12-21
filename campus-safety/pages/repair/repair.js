const campuses = require('../../utils/campuses');
const api = require('../../utils/api');
const upload = require('../../utils/upload');

Page({
  data: {
    campus: null,
    list: [],
    showForm: false,
    form: { location: '', content: '', qty: '' },
    beforeImages: [],
    afterImages: [],
    saving: false,
    status: 'loading',
  },

  onLoad(query) {
    const id = query && query.id;
    this.campus = campuses.filter((c) => c.id === id)[0];
    this.setData({ campus: this.campus });
    this.load();
  },

  load() {
    api
      .loadCampusDetail(this.campus.id)
      .then((res) => {
        const list = (res.repairs || []).map((r) => ({
          id: r.id,
          location: r.location,
          content: r.content,
          qty: r.qty,
          inspector: r.inspector,
          repair_date: r.repair_date,
          beforeCount: (r.before_images || []).length,
          afterCount: (r.after_images || []).length,
          beforeImages: r.before_images || [],
          afterImages: r.after_images || [],
          beforeUrls: [],
          afterUrls: [],
        }));
        this.setData({ list: list, status: 'ready' });
        this.signListImages(list);
      })
      .catch(() => {
        this.setData({ status: 'ready' });
      });
  },

  signListImages(list) {
    list.forEach((row, idx) => {
      if (row.beforeCount) {
        upload.signList(row.beforeImages).then((urls) => {
          this.setData({ ['list[' + idx + '].beforeUrls']: urls });
        });
      }
      if (row.afterCount) {
        upload.signList(row.afterImages).then((urls) => {
          this.setData({ ['list[' + idx + '].afterUrls']: urls });
        });
      }
    });
  },

  toggleForm() {
    this.setData({ showForm: !this.data.showForm });
  },

  onField(e) {
    const field = e.currentTarget.dataset.field;
    this.setData({ ['form.' + field]: e.detail.value });
  },

  addBefore() {
    upload.chooseImages(6 - this.data.beforeImages.length).then((paths) => {
      if (paths.length) {
        this.setData({ beforeImages: this.data.beforeImages.concat(paths.map((p) => ({ path: p, url: p }))) });
      }
    });
  },

  addAfter() {
    upload.chooseImages(6 - this.data.afterImages.length).then((paths) => {
      if (paths.length) {
        this.setData({ afterImages: this.data.afterImages.concat(paths.map((p) => ({ path: p, url: p }))) });
      }
    });
  },

  removeBefore(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const arr = this.data.beforeImages.slice();
    arr.splice(idx, 1);
    this.setData({ beforeImages: arr });
  },

  removeAfter(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const arr = this.data.afterImages.slice();
    arr.splice(idx, 1);
    this.setData({ afterImages: arr });
  },

  preview(e) {
    const type = e.currentTarget.dataset.type;
    const idx = Number(e.currentTarget.dataset.idx);
    const current = e.currentTarget.dataset.url;
    let urls = [];
    if (type === 'beforeForm') urls = this.data.beforeImages.map((i) => i.url || i.path);
    else if (type === 'afterForm') urls = this.data.afterImages.map((i) => i.url || i.path);
    else {
      const row = this.data.list[idx];
      if (!row) return;
      urls = (type === 'after' ? row.afterUrls : row.beforeUrls) || [];
    }
    upload.previewImages(urls, current);
  },

  submit() {
    const form = this.data.form;
    if (!form.location || !form.content) {
      wx.showToast({ title: '请填写位置和维修内容', icon: 'none' });
      return;
    }
    if (this.data.saving) return;
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中', mask: true });
    const before = this.data.beforeImages.map((i) => i.path);
    const after = this.data.afterImages.map((i) => i.path);
    api
      .ensureSession()
      .then(() => upload.uploadImages(before, 'repair-before'))
      .then((beforePaths) =>
        upload.uploadImages(after, 'repair-after').then((afterPaths) => ({ beforePaths, afterPaths }))
      )
      .then((res) =>
        api.addRepair(this.campus, {
          location: form.location,
          content: form.content,
          qty: form.qty,
          before_images: res.beforePaths,
          after_images: res.afterPaths,
        })
      )
      .then(() => api.saveInspection(this.campus))
      .then(() => {
        wx.hideLoading();
        this.setData({
          saving: false,
          showForm: false,
          form: { location: '', content: '', qty: '' },
          beforeImages: [],
          afterImages: [],
        });
        wx.showToast({ title: '已保存', icon: 'success' });
        this.load();
      })
      .catch((err) => {
        wx.hideLoading();
        this.setData({ saving: false });
        const text = upload.describeError(err);
        wx.showModal({
          title: '保存失败',
          content: String(text || '请稍后重试').slice(0, 200),
          showCancel: false,
        });
      });
  },

  remove(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '删除本条记录？',
      content: '删除后不可恢复',
      success: (res) => {
        if (!res.confirm) return;
        api.removeRepair(id).then(() => {
          wx.showToast({ title: '已删除', icon: 'success' });
          this.load();
        });
      },
    });
  },
});
