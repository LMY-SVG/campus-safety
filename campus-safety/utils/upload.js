const { cloud, publicConfig } = require('./cloud');

const urlCache = {};

// 云存储 HTTP 端点（与 SDK 内部一致）
const STORAGE_URL = publicConfig.endpoint + '/.cloud/storage';
// 应用只有一个 bucket：runtime
const BUCKET = 'runtime';

// ---------- 错误信息统一成字符串 ----------
function describeError(err) {
  if (!err) return '未知错误';
  if (typeof err === 'string') return err;
  const parts = [];
  if (err.message) parts.push(err.message);
  else if (err.msg) parts.push(err.msg);
  else if (err.errMsg) parts.push(err.errMsg);
  if (err.code) parts.push('(' + err.code + ')');
  if (err.statusCode) parts.push('HTTP ' + err.statusCode);
  const text = parts.join(' ').trim();
  if (text) return text;
  try {
    const json = JSON.stringify(err);
    if (json && json !== '{}') return json.slice(0, 200);
  } catch (e) {
    /* ignore */
  }
  return '未知错误';
}

function chooseImages(count) {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: count || 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success(res) {
        resolve((res.tempFiles || []).map((f) => f.tempFilePath));
      },
      fail(err) {
        if (err && /cancel/i.test(err.errMsg || '')) resolve([]);
        else reject(err);
      },
    });
  });
}

function contentTypeOf(path) {
  const lower = String(path).toLowerCase();
  if (lower.indexOf('.png') > -1) return 'image/png';
  if (lower.indexOf('.webp') > -1) return 'image/webp';
  if (lower.indexOf('.gif') > -1) return 'image/gif';
  return 'image/jpeg';
}

function extOf(path) {
  const type = contentTypeOf(path);
  if (type === 'image/png') return 'png';
  if (type === 'image/webp') return 'webp';
  if (type === 'image/gif') return 'gif';
  return 'jpg';
}

function fileSize(filePath) {
  return new Promise((resolve) => {
    try {
      wx.getFileSystemManager().getFileInfo({
        filePath,
        success(res) {
          resolve(res && res.size ? res.size : 0);
        },
        fail() {
          resolve(0);
        },
      });
    } catch (e) {
      resolve(0);
    }
  });
}

// 超过 600KB 的图先压缩，降低上传失败率和流量
function maybeCompress(filePath) {
  return fileSize(filePath).then((size) => {
    if (!size || size <= 600 * 1024) return filePath;
    return new Promise((resolve) => {
      if (typeof wx.compressImage !== 'function') {
        resolve(filePath);
        return;
      }
      wx.compressImage({
        src: filePath,
        quality: 70,
        success(res) {
          resolve(res.tempFilePath || filePath);
        },
        fail() {
          resolve(filePath);
        },
      });
    });
  });
}

function readFile(filePath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      success(res) {
        resolve(res.data);
      },
      fail(err) {
        reject(new Error('读取图片失败：' + describeError(err)));
      },
    });
  });
}

function accessToken() {
  if (typeof cloud.auth.getAccessToken === 'function') {
    return Promise.resolve()
      .then(() => cloud.auth.getAccessToken())
      .then((token) => token || '')
      .catch(() => '');
  }
  return cloud.auth
    .getSession()
    .then((res) => (res && res.data && res.data.accessToken) || '')
    .catch(() => '');
}

function currentUid() {
  return Promise.resolve()
    .then(() => cloud.auth.getSession())
    .then((res) => {
      const session = res && res.data ? res.data : null;
      const user = session && session.user ? session.user : null;
      return (user && user.id) || '';
    })
    .catch(() => '');
}

// 直传：POST /.cloud/storage/object/runtime/users/<uid>/<name>，body 为原始二进制
function postBinary(url, buffer, contentType, token) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'POST',
      timeout: 60000,
      header: {
        'x-wb-webapp-access-key': publicConfig.publishableKey,
        Authorization: 'Bearer ' + token,
        'content-type': contentType,
        'cache-control': 'max-age=3600',
        'x-client-info': 'storage-js/2.112.3',
        'x-upsert': 'true',
      },
      data: buffer,
      success(res) {
        const status = res.statusCode || 0;
        if (status >= 200 && status < 300) {
          resolve(res.data);
          return;
        }
        let detail = '';
        const body = res.data;
        if (body && typeof body === 'object') {
          detail = body.message || body.error_description || body.error || '';
        } else if (typeof body === 'string') {
          detail = body.slice(0, 120);
        }
        reject(new Error('HTTP ' + status + (detail ? '：' + detail : '')));
      },
      fail(err) {
        reject(new Error('网络失败：' + describeError(err)));
      },
    });
  });
}

// 兜底：multipart 上传（服务端同样支持）
function postMultipart(url, filePath, token) {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url,
      filePath,
      name: 'file',
      timeout: 60000,
      header: {
        'x-wb-webapp-access-key': publicConfig.publishableKey,
        Authorization: 'Bearer ' + token,
        'cache-control': 'max-age=3600',
        'x-client-info': 'storage-js/2.112.3',
        'x-upsert': 'true',
      },
      formData: {
        cacheControl: '3600',
      },
      success(res) {
        const status = res.statusCode || 0;
        if (status >= 200 && status < 300) {
          resolve(res.data);
          return;
        }
        reject(new Error('HTTP ' + status + '：' + String(res.data || '').slice(0, 120)));
      },
      fail(err) {
        reject(new Error('网络失败：' + describeError(err)));
      },
    });
  });
}

function uploadOne(filePath, fullPath, contentType, token) {
  const url = STORAGE_URL + '/object/' + fullPath;
  return readFile(filePath)
    .then((buffer) => postBinary(url, buffer, contentType, token))
    .catch((err) =>
      // 二进制方式被拒时再试 multipart
      postMultipart(url, filePath, token).catch(() => {
        throw err;
      })
    );
}

async function uploadImages(tempPaths, dir) {
  const paths = [];
  if (!tempPaths || !tempPaths.length) return paths;
  const token = await accessToken();
  if (!token) throw new Error('登录状态已失效，请退出小程序重新进入');
  const uid = (await currentUid()) || 'anonymous';
  for (let i = 0; i < tempPaths.length; i += 1) {
    const temp = tempPaths[i];
    // eslint-disable-next-line no-await-in-loop
    const prepared = await maybeCompress(temp);
    const cluster =
      (dir || 'hazard') +
      '/' +
      Date.now() +
      '-' +
      Math.random().toString(36).slice(2, 8) +
      '.' +
      extOf(prepared);
    const fullPath = uid + '/' + cluster;
    // eslint-disable-next-line no-await-in-loop
    await uploadOne(prepared, BUCKET + '/users/' + fullPath, contentTypeOf(prepared), token);
    paths.push('users/' + fullPath);
  }
  return paths;
}

async function signOne(path) {
  if (!path) return '';
  if (urlCache[path] && urlCache[path].expire > Date.now()) return urlCache[path].url;
  try {
    const res = await cloud.storage.createSignedUrl(path, 3600);
    const url = res && res.data ? res.data.signedUrl : '';
    if (url) urlCache[path] = { url, expire: Date.now() + 3000 * 1000 };
    return url || '';
  } catch (e) {
    return '';
  }
}

async function signList(paths) {
  const input = (paths || []).filter(Boolean);
  if (!input.length) return [];
  const urls = [];
  for (let i = 0; i < input.length; i += 1) {
    // 串行签名，避免并发过多
    // eslint-disable-next-line no-await-in-loop
    urls.push(await signOne(input[i]));
  }
  return urls.filter(Boolean);
}

function previewImages(urls, current) {
  if (!urls || !urls.length) return;
  wx.previewImage({ urls, current: current || urls[0] });
}

module.exports = {
  chooseImages,
  uploadImages,
  signOne,
  signList,
  previewImages,
  describeError,
};
