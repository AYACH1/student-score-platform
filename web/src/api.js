/**
 * 后端 API 封装：统一鉴权、错误格式 { error, code }、401 会话失效与强制改密事件。
 * 后端地址与页面同源（Web / Electron / Android WebView 均从服务端加载 /app/）。
 */
const TOKEN_KEY = 'ssp_token';

export class ApiError extends Error {
  constructor(message, status = 0, code = '') {
    super(message || '请求失败');
    this.name = 'ApiError';
    this.status = status;
    this.code = code || '';
  }
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 存储不可用时仅保留内存会话 */
  }
}

export function clearToken() {
  setToken('');
}

function emit(name, detail) {
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    /* ignore */
  }
}

/** 告知界面刷新 C 核心调用统计（由后端 C 核心参与的操作触发）。 */
export function notifyCoreActivity() {
  emit('ssp:core-refresh');
}

function authFailure(status, code) {
  if (status === 401) emit('ssp:unauthorized');
  else if (status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') emit('ssp:force-password');
}

async function parseError(res) {
  let data = null;
  try {
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) data = await res.json();
    else {
      const text = await res.text();
      if (text && text.length < 300) data = { error: text };
    }
  } catch {
    /* ignore */
  }
  let message = data?.error || '';
  if (!message) {
    if (res.status === 401) message = '登录已失效，请重新登录';
    else if (res.status === 403) message = '没有权限执行该操作';
    else if (res.status === 404) message = '请求的资源不存在';
    else if (res.status === 413) message = '请求内容过大';
    else if (res.status >= 500) message = '服务器开小差了，请稍后重试';
    else message = `请求失败（${res.status}）`;
  }
  return new ApiError(message, res.status, data?.code || '');
}

async function request(method, path, body, { auth = true, skipAuthEvent = false, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('无法连接服务器，请检查网络连接或确认服务已启动', 0, 'NETWORK');
  }
  if (!res.ok) {
    const error = await parseError(res);
    if (auth && !skipAuthEvent) authFailure(error.status, error.code);
    throw error;
  }
  if (res.status === 204) return null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('json')) return res.json();
  return res.text();
}

function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
}

function filenameFromDisposition(header, fallback) {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* ignore */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || fallback;
}

async function fetchFile(path) {
  const token = getToken();
  let res;
  try {
    res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiError('无法连接服务器，请检查网络连接或确认服务已启动', 0, 'NETWORK');
  }
  if (!res.ok) {
    const error = await parseError(res);
    authFailure(error.status, error.code);
    throw error;
  }
  const blob = await res.blob();
  return { blob, name: filenameFromDisposition(res.headers.get('content-disposition'), 'download') };
}

/** 触发浏览器下载（fetch + blob + a[download]）。Android WebView 可能无法保存 blob，请配合“复制 CSV 文本”。 */
export async function downloadFile(path, fallbackName) {
  const { blob, name } = await fetchFile(path);
  const filename = name || fallbackName || 'download';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
  return { filename, size: blob.size };
}

/** 获取 CSV 文本（用于“复制 CSV 文本”兜底与预览）。 */
export async function fetchCsvText(path) {
  const token = getToken();
  let res;
  try {
    res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiError('无法连接服务器，请检查网络连接或确认服务已启动', 0, 'NETWORK');
  }
  if (!res.ok) {
    const error = await parseError(res);
    authFailure(error.status, error.code);
    throw error;
  }
  return {
    text: await res.text(),
    filename: filenameFromDisposition(res.headers.get('content-disposition'), 'export.csv'),
  };
}

/** 复制文本：优先 Clipboard API，退回 execCommand；返回是否成功。 */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续尝试兜底方案 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export const api = {
  // ---- 认证 ----
  login(username, password) {
    return request('POST', '/api/auth/login', { username, password }, { auth: false, skipAuthEvent: true });
  },
  me() {
    return request('GET', '/api/auth/me', undefined, { skipAuthEvent: true });
  },
  logout() {
    return request('POST', '/api/auth/logout', undefined, { skipAuthEvent: true });
  },
  changePassword(oldPassword, newPassword) {
    return request('POST', '/api/auth/change-password', { oldPassword, newPassword });
  },

  // ---- 元数据 ----
  meta() {
    return request('GET', '/api/meta');
  },
  serverInfo() {
    return request('GET', '/api/server-info');
  },
  health() {
    return request('GET', '/api/health', undefined, { auth: false });
  },
  downloads() {
    return request('GET', '/api/downloads', undefined, { auth: false });
  },
  coreInfo() {
    return request('GET', '/api/core/info', undefined, { auth: false, skipAuthEvent: true });
  },
  coreSelftest() {
    return request('GET', '/api/core/selftest', undefined, { auth: false, skipAuthEvent: true });
  },

  // ---- 学生 ----
  students({ search = '', className = '', groupName = '', sort = '', order = '', subjectId = '', withScores = true } = {}) {
    const q = buildQuery({
      withScores: withScores ? 1 : 0,
      search,
      class: className,
      group: groupName,
      sort: sort && sort !== 'default' ? sort : '',
      order: sort && sort !== 'default' ? order : '',
      subjectId: sort === 'subject' ? subjectId : '',
    });
    return request('GET', `/api/students${q}`);
  },
  async createStudent(payload) {
    const data = await request('POST', '/api/students', payload);
    notifyCoreActivity();
    return data;
  },
  async updateStudent(id, payload) {
    const data = await request('PUT', `/api/students/${id}`, payload);
    notifyCoreActivity();
    return data;
  },
  async deleteStudent(id) {
    const data = await request('DELETE', `/api/students/${id}`);
    notifyCoreActivity();
    return data;
  },

  // ---- 科目 ----
  subjects() {
    return request('GET', '/api/subjects');
  },
  async createSubject(payload) {
    const data = await request('POST', '/api/subjects', payload);
    notifyCoreActivity();
    return data;
  },
  async updateSubject(id, payload) {
    const data = await request('PUT', `/api/subjects/${id}`, payload);
    notifyCoreActivity();
    return data;
  },
  async deleteSubject(id) {
    const data = await request('DELETE', `/api/subjects/${id}`);
    notifyCoreActivity();
    return data;
  },

  // ---- 成绩 ----
  async batchScores(items) {
    const data = await request('POST', '/api/scores/batch', { items });
    notifyCoreActivity();
    return data;
  },

  // ---- 统计 ----
  stats({ className = '', groupName = '' } = {}) {
    return request('GET', `/api/stats${buildQuery({ class: className, group: groupName })}`);
  },

  // ---- 导入 ----
  async importStudents(csv) {
    const data = await request('POST', '/api/import/students', { csv });
    notifyCoreActivity();
    return data;
  },
  async importScores(csv, createSubjects = true) {
    const data = await request('POST', '/api/import/scores', { csv, createSubjects });
    notifyCoreActivity();
    return data;
  },

  // ---- 导出路径 ----
  exportPath(key, { className = '', groupName = '' } = {}) {
    switch (key) {
      case 'template-students':
        return '/api/export/template-students.csv';
      case 'students':
        return '/api/export/students.csv';
      case 'template-scores':
        return '/api/export/template-scores.csv';
      case 'scores':
        return `/api/export/scores.csv${buildQuery({ class: className, group: groupName })}`;
      case 'backup':
        return '/api/admin/backup';
      default:
        throw new Error(`未知导出类型：${key}`);
    }
  },
  exportFile(key, options, fallbackName) {
    return downloadFile(api.exportPath(key, options), fallbackName);
  },
  exportText(key, options) {
    return fetchCsvText(api.exportPath(key, options));
  },

  // ---- 用户管理 ----
  users() {
    return request('GET', '/api/users');
  },
  createUser(payload) {
    return request('POST', '/api/users', payload);
  },
  updateUser(id, payload) {
    return request('PUT', `/api/users/${id}`, payload);
  },
  deleteUser(id) {
    return request('DELETE', `/api/users/${id}`);
  },
  resetPassword(id) {
    return request('POST', `/api/users/${id}/reset-password`, {});
  },

  // ---- 学生本人 ----
  meStudent() {
    return request('GET', '/api/me/student');
  },
};

export default api;
