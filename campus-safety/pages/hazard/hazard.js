const campuses = require('../../utils/campuses');
const api = require('../../utils/api');
const upload = require('../../utils/upload');
const ck = require('../../utils/checkpoints');

function safeDecode(text) {
  if (!text) return '';
  try {
    return decodeURIComponent(text);
  } catch (e) {
    return text;
  }
}

Page({
  data: {
    campus: null,
    category: '',
    checkpoint: '',
    icon: '',
    list: [],
    status: 'loading',
    inspector: '',
    today: '',
    suggestions: ck.SUGGESTIONS,
    editorShow: false,
    editor: null,
    saving: false,
  },

  onLoad(query) {
    const campusId = query && query.id;
    const campus = campuses.filter((c) => c.id === campusId)[0];
    const category = safeDecode(query && query.c);
    const checkpoint = safeDecode(query && query.p);
    const cat = ck.CATEGORIES.filter((c) => c.key === category)[0] || {};
    this.setData({
      campus: campus,
      category: category,
      checkpoint: checkpoint,
      icon: cat.icon || '',
      inspector: wx.getStorageSync('inspectorName') || '',
      today: api.formatDate(new Date()),
    });
    wx.setNavigationBarTitle({ title: category || '隐患录入' });
    this.load();
  },

  onShow() {
    if (this.shown) this.load(true);
    this.shown = true;
  },

  load(silent) {
    if (!this.data.campus) {
      this.setData({ status: 'ready' });
      return Promise.resolve();
    }
    if (!silent) this.setData({ status: 'loading' });
    return api
      .loadCheckpointHazards(this.data.campus.id, this.data.category, this.data.checkpoint)
      .then((rows) => {
        const list = (rows || []).map((row, idx) => ({
          id: row.id,
          no: idx + 1,
          description: row.description || '',
          suggestion: row.suggestion || '无',
          images: row.images || [],
          imageCount: (row.images || []).length,
          track_status: row.track_status || '',
          inspector: row.inspector || '',
          inspect_date: row.inspect_date || '',
        }));
        this.setData({ list: list, status: 'ready' });
        this.signThumbs(list);
      })
      .catch(() => {
        this.setData({ status: 'ready' });
      });
  },

  signThumbs(list) {
    list.forEach((item) => {
      if (!item.images.length) return;
      upload.signList(item.images.slice(0, 3)).then((urls) => {
        const key = 'list[' + (item.no - 1) + '].thumbs';
        this.setData({ [key]: urls });
      });
    });
  },

  openNew() {
    if (!this.data.inspector.trim()) {
      wx.showToast({ title: '请先在上一页填写排查人', icon: 'none' });
      return;
    }
    this.setData({
      editorShow: true,
      editor: {
        id: '',
        no: this.data.list.length + 1,
        desc: '',
        suggestion: '无',
        images: [],
      },
    });
  },

  openEdit(e) {
    const id = e.currentTarget.dataset.id;
    const row = this.data.list.filter((r) => r.id === id)[0];
    if (!row) return;
    this.setData({
      editorShow: true,
      editor: {
        id: row.id,
        no: row.no,
        desc: row.description,
        suggestion: row.suggestion,
        images: row.images.map((p) => ({ path: p, url: '' })),
      },
    });
    this.signEditorImages();
  },

  signEditorImages() {
    const editor = this.data.editor;
    if (!editor || !editor.images.length) return;
    const paths = editor.images.map((i) => i.path);
    upload.signList(paths).then((urls) => {
      const images = editor.images.map((img, idx) => ({ path: img.path, url: urls[idx] || img.url }));
      this.setData({ 'editor.images': images });
    });
  },

  closeEditor() {
    this.setData({ editorShow: false, editor: null });
  },

  noop() {},

  onDesc(e) {
    this.setData({ 'editor.desc': e.detail.value });
  },

  pickSuggestion(e) {
    this.setData({ 'editor.suggestion': e.currentTarget.dataset.s });
  },

  addImage() {
    const editor = this.data.editor;
    const remain = 6 - editor.images.length;
    if (remain <= 0) {
      wx.showToast({ title: '最多 6 张', icon: 'none' });
      return;
    }
    upload
      .chooseImages(remain)
      .then((paths) => {
        if (!paths.length) return;
        const images = this.data.editor.images.concat(paths.map((p) => ({ path: p, url: p, temp: true })));
        this.setData({ 'editor.images': images });
      })
      .catch(() => {});
  },

  removeImage(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const images = this.data.editor.images.slice();
    images.splice(idx, 1);
    this.setData({ 'editor.images': images });
  },

  previewImage(e) {
    const urls = this.data.editor.images.map((i) => i.url || i.path).filter(Boolean);
    upload.previewImages(urls, e.currentTarget.dataset.url);
  },

  previewThumb(e) {
    const id = e.currentTarget.dataset.id;
    const row = this.data.list.filter((r) => r.id === id)[0];
    if (!row) return;
    const current = e.currentTarget.dataset.url;
    upload.previewImages(row.thumbs || row.images, current);
  },

  saveEditor() {
    const editor = this.data.editor;
    if (!editor || this.data.saving) return;
    const desc = (editor.desc || '').trim();
    const suggestion = editor.suggestion || '无';
    if (!desc) {
      wx.showToast({ title: '请填写隐患描述', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    wx.showLoading({ title: '保存中', mask: true });

    const campus = this.data.campus;
    const tempFiles = editor.images.filter((i) => i.temp).map((i) => i.path);
    const keepFiles = editor.images.filter((i) => !i.temp).map((i) => i.path);

    const doSave = (images) =>
      api
        .saveHazard({
          id: editor.id || undefined,
          campus_id: campus.id,
          campus_name: campus.name,
          region: campus.region,
          area: campus.area,
          category: this.data.category,
          checkpoint: this.data.checkpoint,
          description: desc,
          images: images,
          suggestion: suggestion,
          inspector: this.data.inspector.trim() || wx.getStorageSync('inspectorName') || '排查人',
          inspect_date: this.data.today,
        })
        .then(() => api.saveInspection(campus));

    const done = (skipped) => {
      wx.hideLoading();
      this.setData({ saving: false, editorShow: false, editor: null });
      this.load(true);
      wx.showToast({
        title: skipped ? '已存文字，图片未传' : '已保存',
        icon: skipped ? 'none' : 'success',
      });
    };

    const fail = (err) => {
      wx.hideLoading();
      this.setData({ saving: false });
      const text = upload.describeError(err);
      wx.showModal({
        title: '保存失败',
        content: String(text || '请检查网络后重试').slice(0, 200),
        showCancel: false,
      });
    };

    api
      .ensureSession()
      .then(() => {
        if (!tempFiles.length) return { paths: [], failed: 0 };
        return upload
          .uploadImages(tempFiles, 'hazard')
          .then((paths) => ({ paths: paths, failed: 0 }))
          .catch((err) => ({ paths: [], failed: tempFiles.length, error: err }));
      })
      .then((res) => {
        if (!res.failed) return doSave(keepFiles.concat(res.paths)).then(() => done(false)).catch(fail);

        // 图片没传上去，先问是否只存文字，避免整条隐患丢失
        wx.hideLoading();
        this.setData({ saving: false });
        wx.showModal({
          title: '图片上传失败',
          content:
            upload.describeError(res.error) + '\n\n是否先保存隐患内容（不含这些图片），稍后再补传？',
          confirmText: '先保存',
          cancelText: '重试',
          success: (ans) => {
            if (!ans.confirm) return;
            wx.showLoading({ title: '保存中', mask: true });
            this.setData({ saving: true });
            doSave(keepFiles)
              .then(() => done(true))
              .catch(fail);
          },
        });
      })
      .catch(fail);
  },

  removeOne(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '删除这条隐患？',
      content: '删除后不可恢复',
      success: (res) => {
        if (!res.confirm) return;
        api
          .removeHazard(id)
          .then(() => {
            this.load(true);
            wx.showToast({ title: '已删除', icon: 'success' });
          })
          .catch(() => {
            wx.showToast({ title: '删除失败', icon: 'none' });
          });
      },
    });
  },
});
