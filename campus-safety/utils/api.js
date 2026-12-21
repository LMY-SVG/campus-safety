const { cloud } = require('./cloud');

const TABLE = {
  campuses: 'campuses',
  inspections: 'inspections',
  hazards: 'hazards',
  idle: 'idle_items',
  repairs: 'repairs',
  urges: 'urges',
};

function unwrap(res) {
  if (res && res.error) throw res.error;
  return res ? res.data : null;
}

// ---------- 登录 ----------
let loginPromise = null;

function wechatLogin() {
  if (loginPromise) return loginPromise;
  loginPromise = new Promise((resolve, reject) => {
    wx.login({
      success(res) {
        if (!res.code) {
          reject(new Error('微信登录未返回 code'));
          return;
        }
        let appid = '';
        try {
          appid = wx.getAccountInfoSync().miniProgram.appId;
        } catch (e) {
          appid = '';
        }
        cloud.auth
          .signInWithWechat(res.code, appid)
          .then((result) => {
            if (result && result.error) {
              reject(result.error);
              return;
            }
            resolve(result ? result.data : null);
          })
          .catch(reject);
      },
      fail(err) {
        reject(err);
      },
    });
  });
  loginPromise.catch(() => {
    loginPromise = null;
  });
  return loginPromise;
}

async function currentSession() {
  const res = await cloud.auth.getSession();
  if (res && res.error) return null;
  return res ? res.data : null;
}

async function ensureSession() {
  const session = await currentSession();
  if (session) return session;
  return wechatLogin();
}

// ---------- 通用查询 ----------
async function selectAll(table, columns, applyFilters) {
  let query = cloud.database.from(table).select(columns || '*').limit(2000);
  if (typeof applyFilters === 'function') query = applyFilters(query);
  const res = await query;
  if (res.error) throw res.error;
  return res.data || [];
}

async function insertRow(table, row) {
  const res = await cloud.database.from(table).insert(row).select();
  if (res.error) throw res.error;
  return (res.data && res.data[0]) || null;
}

async function updateRow(table, id, patch) {
  const res = await cloud.database.from(table).update(patch).eq('id', id).select();
  if (res.error) throw res.error;
  return (res.data && res.data[0]) || null;
}

async function deleteWhere(table, column, value) {
  const res = await cloud.database.from(table).delete().eq(column, value);
  if (res.error) throw res.error;
  return true;
}

// ---------- 业务读取 ----------
async function loadOverview() {
  const [inspections, hazards, repairs, idle] = await Promise.all([
    selectAll(TABLE.inspections, 'campus_id,campus_name,inspector,inspect_date'),
    selectAll(TABLE.hazards, 'id,campus_id,campus_name,category,checkpoint,description,images,suggestion,track_status,report_date,finish_date,cost,remark,inspector,inspect_date'),
    selectAll(TABLE.repairs, 'id,campus_id,location,content,qty,before_images,after_images,inspector'),
    selectAll(TABLE.idle, 'id,campus_id,has_item'),
  ]);
  return { inspections, hazards, repairs, idle };
}

async function loadCampusDetail(campusId) {
  const [inspection, hazards, idle, repairs] = await Promise.all([
    selectAll(TABLE.inspections, '*', (q) => q.eq('campus_id', campusId)),
    selectAll(TABLE.hazards, '*', (q) => q.eq('campus_id', campusId)),
    selectAll(TABLE.idle, '*', (q) => q.eq('campus_id', campusId)),
    selectAll(TABLE.repairs, '*', (q) => q.eq('campus_id', campusId)),
  ]);
  return {
    inspection: inspection[0] || null,
    hazards,
    idle,
    repairs,
  };
}

// 某个检查点下的全部隐患（同一检查点可以有多条）
async function loadCheckpointHazards(campusId, category, checkpoint) {
  return selectAll(TABLE.hazards, '*', (q) =>
    q.eq('campus_id', campusId).eq('category', category).eq('checkpoint', checkpoint)
  );
}

async function saveInspection(campus) {
  await ensureSession();
  const inspector = wx.getStorageSync('inspectorName') || '排查人';
  const today = formatDate(new Date());
  const existing = await selectAll(TABLE.inspections, '*', (q) => q.eq('campus_id', campus.id));
  if (existing.length) {
    return updateRow(TABLE.inspections, existing[0].id, {
      inspector,
      inspect_date: today,
      campus_name: campus.name,
      updated_at: new Date().toISOString(),
    });
  }
  return insertRow(TABLE.inspections, {
    campus_id: campus.id,
    campus_name: campus.name,
    inspector,
    inspect_date: today,
  });
}

// ---------- 隐患排查 ----------
async function saveHazard(payload) {
  await ensureSession();
  if (payload.id) {
    return updateRow(TABLE.hazards, payload.id, {
      description: payload.description,
      images: payload.images || [],
      suggestion: payload.suggestion || '无',
      inspector: payload.inspector,
      inspect_date: payload.inspect_date,
      updated_at: new Date().toISOString(),
    });
  }
  return insertRow(TABLE.hazards, {
    campus_id: payload.campus_id,
    campus_name: payload.campus_name,
    region: payload.region,
    area: payload.area,
    category: payload.category,
    checkpoint: payload.checkpoint,
    description: payload.description,
    images: payload.images || [],
    suggestion: payload.suggestion || '无',
    inspector: payload.inspector,
    inspect_date: payload.inspect_date,
  });
}

async function removeHazard(id) {
  await ensureSession();
  const res = await cloud.database.from(TABLE.hazards).delete().eq('id', id);
  if (res.error) throw res.error;
  return true;
}

async function updateTrack(id, status) {
  await ensureSession();
  return updateRow(TABLE.hazards, id, {
    track_status: status,
    updated_at: new Date().toISOString(),
  });
}

async function updateAdminInfo(id, info) {
  await ensureSession();
  return updateRow(TABLE.hazards, id, {
    report_date: info.report_date || null,
    finish_date: info.finish_date || null,
    cost: info.cost === '' || info.cost === null || info.cost === undefined ? null : Number(info.cost),
    remark: info.remark || '',
    updated_at: new Date().toISOString(),
  });
}

// ---------- 闲置物品 ----------
async function saveIdleItems(campus, hasItem, items) {
  await ensureSession();
  const inspector = wx.getStorageSync('inspectorName') || '排查人';
  const today = formatDate(new Date());
  await deleteWhere(TABLE.idle, 'campus_id', campus.id);
  if (!hasItem) {
    await insertRow(TABLE.idle, {
      campus_id: campus.id,
      campus_name: campus.name,
      has_item: false,
      item_name: '无',
      inspector,
      inspect_date: today,
    });
    return true;
  }
  const rows = (items || []).filter((it) => it.item_name || it.model || it.qty);
  for (let i = 0; i < rows.length; i += 1) {
    await insertRow(TABLE.idle, {
      campus_id: campus.id,
      campus_name: campus.name,
      has_item: true,
      item_name: rows[i].item_name || '',
      model: rows[i].model || '',
      qty: rows[i].qty ? Number(rows[i].qty) : null,
      inspector,
      inspect_date: today,
    });
  }
  return true;
}

// ---------- 已帮助维修 ----------
async function addRepair(campus, payload) {
  await ensureSession();
  const inspector = wx.getStorageSync('inspectorName') || '排查人';
  return insertRow(TABLE.repairs, {
    campus_id: campus.id,
    campus_name: campus.name,
    location: payload.location,
    content: payload.content,
    qty: payload.qty ? Number(payload.qty) : null,
    before_images: payload.before_images || [],
    after_images: payload.after_images || [],
    inspector,
    repair_date: payload.repair_date || formatDate(new Date()),
  });
}

async function removeRepair(id) {
  await ensureSession();
  const res = await cloud.database.from(TABLE.repairs).delete().eq('id', id);
  if (res.error) throw res.error;
  return true;
}

// ---------- 催办 ----------
async function addUrge(campus, pendingCount, method, note) {
  await ensureSession();
  return insertRow(TABLE.urges, {
    campus_id: campus.id,
    campus_name: campus.name,
    leader: campus.leader,
    pending_count: pendingCount,
    method: method,
    note: note || '',
    urgier: wx.getStorageSync('inspectorName') || '排查人',
  });
}

// ---------- 工具 ----------
function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatDate(date) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return y + '-' + m + '-' + d;
}

module.exports = {
  TABLE,
  cloud,
  ensureSession,
  currentSession,
  wechatLogin,
  selectAll,
  loadOverview,
  loadCampusDetail,
  loadCheckpointHazards,
  saveInspection,
  saveHazard,
  removeHazard,
  updateTrack,
  updateAdminInfo,
  saveIdleItems,
  addRepair,
  removeRepair,
  addUrge,
  formatDate,
};
