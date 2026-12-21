const campuses = require('../../utils/campuses');
const api = require('../../utils/api');
const ck = require('../../utils/checkpoints');

function buildPoints() {
  const points = [];
  let index = 0;
  ck.CATEGORIES.forEach((cat) => {
    cat.items.forEach((text) => {
      index += 1;
      points.push({
        key: cat.key + '#' + text,
        no: index,
        category: cat.key,
        icon: cat.icon,
        text: text,
        count: 0, // 该检查点已记录的隐患条数
      });
    });
  });
  return points;
}

Page({
  data: {
    campus: null,
    inspector: '',
    today: '',
    keyword: '',
    searching: false,
    catCards: [],
    activeCat: '',
    activeGroup: null,
    searchResults: [],
    filledCount: 0,
    hazardCount: 0,
    loadTip: '',
  },

  onLoad(query) {
    const id = query && query.id;
    const campus = campuses.filter((c) => c.id === id)[0];
    this.campus = campus;
    this.points = buildPoints();
    this.setData({
      campus: campus,
      inspector: wx.getStorageSync('inspectorName') || '',
      today: api.formatDate(new Date()),
    });
    this.rebuild();
    this.refreshCounts();
  },

  onShow() {
    if (this.shown) this.refreshCounts();
    this.shown = true;
  },

  // 本地数据先渲染，不依赖网络
  rebuild() {
    const catCards = ck.CATEGORIES.map((cat) => {
      const items = this.points.filter((p) => p.category === cat.key);
      return {
        key: cat.key,
        icon: cat.icon,
        count: items.length,
        filled: items.filter((p) => p.count > 0).length,
        hazard: items.reduce((sum, p) => sum + p.count, 0),
      };
    });
    const activeCat = this.data.activeCat;
    let activeGroup = null;
    if (activeCat) {
      const items = this.points.filter((p) => p.category === activeCat);
      const cat = ck.CATEGORIES.filter((c) => c.key === activeCat)[0] || {};
      activeGroup = {
        key: activeCat,
        icon: cat.icon || '',
        count: items.length,
        items: items.map((p) => ({
          key: p.key,
          no: p.no,
          text: p.text,
          count: p.count,
        })),
      };
    }
    this.setData({
      catCards: catCards,
      activeGroup: activeGroup,
      filledCount: this.points.filter((p) => p.count > 0).length,
      hazardCount: this.points.reduce((sum, p) => sum + p.count, 0),
    });
    this.applySearch();
  },

  // 只统计条数，失败不阻塞界面
  refreshCounts() {
    if (!this.campus) return;
    api
      .loadCampusDetail(this.campus.id)
      .then((res) => {
        const map = {};
        (res.hazards || []).forEach((h) => {
          const key = h.category + '#' + h.checkpoint;
          map[key] = (map[key] || 0) + 1;
        });
        this.points.forEach((p) => {
          p.count = map[p.key] || 0;
        });
        this.setData({ loadTip: '' });
        this.rebuild();
      })
      .catch(() => {
        this.setData({ loadTip: '已记录数量暂时读取失败，不影响继续排查' });
      });
  },

  applySearch() {
    const keyword = (this.data.keyword || '').trim();
    if (!keyword) {
      this.setData({ searching: false, searchResults: [] });
      return;
    }
    const results = this.points
      .filter((p) => p.text.indexOf(keyword) > -1 || p.category.indexOf(keyword) > -1)
      .slice(0, 60)
      .map((p) => ({ key: p.key, no: p.no, text: p.text, category: p.category, icon: p.icon, count: p.count }));
    this.setData({ searching: true, searchResults: results });
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value });
    this.applySearch();
  },

  clearKeyword() {
    this.setData({ keyword: '', searching: false, searchResults: [] });
  },

  pickCategory(e) {
    this.setData({ activeCat: e.currentTarget.dataset.key });
    this.rebuild();
    wx.pageScrollTo({ scrollTop: 0, duration: 120 });
  },

  backToCats() {
    this.setData({ activeCat: '' });
    this.rebuild();
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  openPoint(e) {
    const key = e.currentTarget.dataset.key;
    const point = this.points.filter((p) => p.key === key)[0];
    if (!point) return;
    const url =
      '/pages/hazard/hazard?id=' +
      this.campus.id +
      '&c=' +
      encodeURIComponent(point.category) +
      '&p=' +
      encodeURIComponent(point.text);
    wx.navigateTo({ url: url });
  },

  onInspector(e) {
    this.setData({ inspector: e.detail.value });
    wx.setStorageSync('inspectorName', e.detail.value.trim());
  },

  onDate(e) {
    this.setData({ today: e.detail.value });
  },
});
