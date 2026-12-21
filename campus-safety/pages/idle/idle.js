const campuses = require('../../utils/campuses');
const api = require('../../utils/api');

Page({
  data: {
    campus: null,
    hasItem: false,
    items: [],
    saving: false,
    loaded: false,
  },

  onLoad(query) {
    const id = query && query.id;
    this.campus = campuses.filter((c) => c.id === id)[0];
    this.setData({ campus: this.campus });
    api
      .loadCampusDetail(this.campus.id)
      .then((res) => {
        const rows = (res.idle || []).filter((r) => r.has_item);
        this.setData({
          hasItem: rows.length > 0,
          items: rows.length
            ? rows.map((r) => ({ item_name: r.item_name || '', model: r.model || '', qty: r.qty || '' }))
            : [{ item_name: '', model: '', qty: '' }],
          loaded: true,
        });
      })
      .catch(() => {
        this.setData({ items: [{ item_name: '', model: '', qty: '' }], loaded: true });
      });
  },

  pickHas(e) {
    const has = e.currentTarget.dataset.v === '1';
    const items = this.data.items && this.data.items.length ? this.data.items : [{ item_name: '', model: '', qty: '' }];
    this.setData({ hasItem: has, items: items });
  },

  onItem(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const field = e.currentTarget.dataset.field;
    const items = this.data.items.slice();
    items[idx][field] = e.detail.value;
    this.setData({ items: items });
  },

  addRow() {
    const items = this.data.items.concat([{ item_name: '', model: '', qty: '' }]);
    this.setData({ items: items });
  },

  removeRow(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const items = this.data.items.slice();
    items.splice(idx, 1);
    if (!items.length) items.push({ item_name: '', model: '', qty: '' });
    this.setData({ items: items });
  },

  save() {
    if (this.data.saving) return;
    const hasItem = this.data.hasItem;
    if (hasItem) {
      const valid = this.data.items.filter((i) => i.item_name);
      if (!valid.length) {
        wx.showToast({ title: '请填写物品名称', icon: 'none' });
        return;
      }
    }
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中', mask: true });
    api
      .saveIdleItems(this.campus, hasItem, this.data.items)
      .then(() => api.saveInspection(this.campus))
      .then(() => {
        wx.hideLoading();
        this.setData({ saving: false });
        wx.showToast({ title: '已保存', icon: 'success' });
        setTimeout(() => wx.navigateBack(), 600);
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
