import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import {
  ROLES,
  backupDatabase,
  hashPassword,
  hashToken,
  nowIso,
  openDatabase,
  publicUser,
  verifyPassword,
} from './db.mjs';
import { fetchSubjects } from './stats.mjs';
import { CoreError, createCoreClient } from './coreClient.mjs';
import { baseStudent, buildSnapshot, mapStudentRow, scoreMapOf } from './snapshot.mjs';

export const APP_NAME = '学生成绩管理系统';
export const APP_VERSION = '1.0.0';
const SESSION_DAYS = 30;
const SESSION_SLIDING_THRESHOLD_DAYS = 23;

export const DOWNLOAD_FILES = [
  { key: 'android', label: 'Android 安装包（APK）', fileName: 'student-score-android.apk', platform: 'Android 8.0+' },
  { key: 'windows', label: 'Windows 电脑版（便携 ZIP）', fileName: 'StudentScorePlatform-Windows-x64.zip', platform: 'Windows 10/11 x64' },
];

export class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
  '.zip': 'application/zip',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.db': 'application/octet-stream',
  '.woff2': 'font/woff2',
};

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function fail(status, message, code) {
  throw new HttpError(status, message, code);
}

function applyBaseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.setHeader('Access-Control-Max-Age', '86400');
}

async function readBody(req, limit = 10 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, '请求内容过大');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed == null || typeof parsed !== 'object') fail(400, '请求格式不正确');
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    fail(400, '请求格式不正确（需要 JSON）');
  }
}

function text(value, field, { required = false, max = 100 } = {}) {
  if (value == null) value = '';
  if (typeof value !== 'string') fail(400, `${field}格式不正确`);
  const v = value.trim();
  if (required && !v) fail(400, `${field}不能为空`);
  if (v.length > max) fail(400, `${field}不能超过 ${max} 个字符`);
  return v;
}

function toId(value, field = 'ID') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) fail(400, `${field}不正确`);
  return n;
}

function requireRole(user, roles) {
  if (!roles.includes(user.role)) fail(403, '没有权限执行该操作', 'FORBIDDEN');
}

function parseBoolParam(value, defaultValue) {
  if (value == null) return defaultValue;
  return !['0', 'false', 'no', ''].includes(String(value).toLowerCase());
}

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function sendJsonBuffer(res, status, data, headers = {}) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { ...JSON_HEADERS, ...headers, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

async function serveFile(res, filePath, { downloadName = '', type } = {}) {
  let st;
  try {
    st = await stat(filePath);
  } catch {
    fail(404, '文件不存在');
  }
  if (!st.isFile()) fail(404, '文件不存在');
  const headers = {
    'Content-Type': type || MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': filePath.endsWith('index.html') || filePath.endsWith('sw.js') ? 'no-cache' : 'public, max-age=60',
  };
  if (downloadName) headers['Content-Disposition'] = `attachment; filename="${downloadName}"`;
  res.writeHead(200, headers);
  if (res.req?.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
}

function safeResolve(root, urlPath) {
  if (!root) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const base = path.resolve(root);
  const target = path.resolve(base, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  return target;
}

export async function startServer({
  port = 8787,
  host = '0.0.0.0',
  dataDir,
  webDistDir,
  landingDir,
  downloadsDir,
  quiet = false,
  backups = true,
  coreBin,
} = {}) {
  if (!dataDir) fail(500, '缺少数据目录配置');
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(dataDir, { backups });
  if (downloadsDir) mkdirSync(downloadsDir, { recursive: true });

  // C11 核心：业务读写、统计排名、CSV 解析校验全部通过子进程调用 score_core.exe。
  const core = createCoreClient({
    binPath: coreBin || process.env.SCORE_CORE_BIN || undefined,
    quiet,
    onCall:
      process.env.SCORE_CORE_LOG === '1'
        ? ({ command, ms, ok }) => {
            if (!quiet) console.log(`  [C核心] ${command} ${ok ? 'ok' : 'failed'} ${ms.toFixed(2)}ms`);
          }
        : null,
  });
  const coreBoot = core.boot();

  function coreCall(fn) {
    try {
      return fn();
    } catch (err) {
      if (err instanceof CoreError) {
        fail(err.status || 500, err.message, err.code && err.code !== 'CORE_ERROR' ? err.code : '');
      }
      throw err;
    }
  }

  function coreHeader() {
    return core.header();
  }

  const loginFailures = new Map();
  const LOGIN_WINDOW_MS = 10 * 60 * 1000;
  const LOGIN_BLOCK_MS = 10 * 60 * 1000;
  const LOGIN_MAX_FAILURES = 8;

  function failureKey(req, username) {
    return `${req.socket.remoteAddress || 'unknown'}|${username.toLowerCase()}`;
  }

  function checkLoginBlocked(key) {
    const entry = loginFailures.get(key);
    if (!entry) return;
    const now = Date.now();
    if (entry.blockedUntil && entry.blockedUntil > now) {
      const minutes = Math.ceil((entry.blockedUntil - now) / 60000);
      fail(429, `登录失败次数过多，请 ${minutes} 分钟后再试`);
    }
    if (now - entry.firstAt > LOGIN_WINDOW_MS) loginFailures.delete(key);
  }

  function recordLoginFailure(key) {
    const now = Date.now();
    const entry = loginFailures.get(key);
    if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) {
      loginFailures.set(key, { count: 1, firstAt: now, blockedUntil: 0 });
      return;
    }
    entry.count += 1;
    if (entry.count >= LOGIN_MAX_FAILURES) {
      entry.blockedUntil = now + LOGIN_BLOCK_MS;
      entry.count = 0;
      entry.firstAt = now;
    }
  }

  function authenticate(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) fail(401, '请先登录', 'UNAUTHORIZED');
    const tokenHash = hashToken(token);
    const row = db
      .prepare(
        `SELECT s.token_hash AS session_token_hash, s.expires_at AS session_expires_at, u.*
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND u.active = 1`
      )
      .get(tokenHash);
    if (!row) fail(401, '登录已失效，请重新登录', 'UNAUTHORIZED');
    if (new Date(row.session_expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      fail(401, '登录已过期，请重新登录', 'UNAUTHORIZED');
    }
    const remainingDays = (new Date(row.session_expires_at).getTime() - Date.now()) / 86400000;
    if (remainingDays < SESSION_SLIDING_THRESHOLD_DAYS) {
      const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
      db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(expires, tokenHash);
    }
    return { tokenHash, user: row };
  }

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  function studentRowOr404(id) {
    const row = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    if (!row) fail(404, '学生不存在');
    return row;
  }

  function userRowOr404(id) {
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!row) fail(404, '用户不存在');
    return row;
  }

  function activeAdminCount() {
    return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c;
  }

  function getLanAddresses(currentPort) {
    const out = [];
    const interfaces = os.networkInterfaces();
    for (const [name, list] of Object.entries(interfaces)) {
      for (const item of list || []) {
        if (item.family === 'IPv4' && !item.internal) {
          out.push({ name, address: item.address, url: `http://${item.address}:${currentPort}` });
        }
      }
    }
    return out;
  }

  function availableDownloads() {
    const list = [];
    for (const item of DOWNLOAD_FILES) {
      const filePath = downloadsDir ? path.join(downloadsDir, item.fileName) : null;
      if (filePath && existsSync(filePath)) {
        const st = statSync(filePath);
        list.push({ ...item, url: `/downloads/${encodeURIComponent(item.fileName)}`, size: st.size });
      }
    }
    return list;
  }

  async function handleApi(req, res, url, pathname) {
    const method = req.method || 'GET';
    applyCors(res);
    res.setHeader('X-Score-Core', coreHeader());
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/api/health' && method === 'GET') {
      const boot = core.bootInfo || coreBoot || {};
      json(res, 200, {
        ok: true,
        name: APP_NAME,
        version: APP_VERSION,
        time: nowIso(),
        core: {
          available: !!boot.available,
          name: boot.name || 'score-core',
          version: boot.version || '',
          language: boot.language || 'C11',
          compiler: boot.compiler || '',
          binary: boot.binary || '',
          sha256: core.sha256 || '',
          calls: core.counters.calls,
          errors: core.counters.errors,
        },
      });
      return;
    }

    if (pathname === '/api/core/info' && method === 'GET') {
      json(res, 200, core.info());
      return;
    }

    if (pathname === '/api/core/selftest' && method === 'GET') {
      try {
        json(res, 200, core.selftest());
      } catch (err) {
        if (err instanceof CoreError) {
          json(res, 503, { ok: false, available: false, error: err.message, calls: core.counters.calls });
          return;
        }
        throw err;
      }
      return;
    }

    if (pathname === '/api/downloads' && method === 'GET') {
      json(res, 200, { downloads: availableDownloads() });
      return;
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readBody(req);
      const username = text(body.username, '用户名', { required: true, max: 64 });
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password) fail(400, '密码不能为空');
      const key = failureKey(req, username);
      checkLoginBlocked(key);
      const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      let ok = false;
      if (row && row.active) ok = verifyPassword(password, row.password_hash, row.password_salt);
      else if (!row) {
        verifyPassword(password, '00'.repeat(64), '00'.repeat(16));
      }
      if (!ok) {
        recordLoginFailure(key);
        fail(401, '用户名或密码错误');
      }
      loginFailures.delete(key);
      const token = randomBytes(32).toString('base64url');
      const now = new Date();
      const expires = new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString();
      db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
        hashToken(token),
        row.id,
        now.toISOString(),
        expires
      );
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now.toISOString(), row.id);
      json(res, 200, {
        token,
        user: publicUser({ ...row, last_login_at: now.toISOString() }),
      });
      return;
    }

    // 以下接口均需要登录
    const { tokenHash, user } = authenticate(req);
    const pathAllowedForPendingPassword = [
      '/api/auth/me',
      '/api/auth/change-password',
      '/api/auth/logout',
    ];
    if (user.must_change_password && !pathAllowedForPendingPassword.includes(pathname)) {
      fail(403, '首次登录或密码被重置后，请先修改密码', 'PASSWORD_CHANGE_REQUIRED');
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      json(res, 200, { user: publicUser(user) });
      return;
    }

    if (pathname === '/api/auth/logout' && (method === 'POST' || method === 'GET')) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      json(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/auth/change-password' && method === 'POST') {
      const body = await readBody(req);
      const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (!oldPassword) fail(400, '请输入原密码');
      if (!verifyPassword(oldPassword, user.password_hash, user.password_salt)) fail(400, '原密码不正确');
      if (newPassword.length < 6) fail(400, '新密码至少 6 位');
      if (newPassword.length > 128) fail(400, '新密码过长');
      if (newPassword === oldPassword) fail(400, '新密码不能与原密码相同');
      const { hash, salt } = hashPassword(newPassword);
      transaction(() => {
        db.prepare(
          'UPDATE users SET password_hash = ?, password_salt = ?, must_change_password = 0 WHERE id = ?'
        ).run(hash, salt, user.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(user.id, tokenHash);
      });
      json(res, 200, { ok: true, user: publicUser({ ...user, must_change_password: 0 }) });
      return;
    }

    if (pathname === '/api/server-info' && method === 'GET') {
      const currentPort = server.address()?.port ?? port;
      const addresses = getLanAddresses(currentPort);
      json(res, 200, {
        name: APP_NAME,
        version: APP_VERSION,
        platform: process.platform,
        port: currentPort,
        dataDir,
        addresses,
        publicUrl: process.env.PUBLIC_URL || '',
        downloads: availableDownloads(),
        core: {
          available: !!core.bootInfo?.available,
          name: core.bootInfo?.name || 'score-core',
          version: core.bootInfo?.version || '',
          language: core.bootInfo?.language || 'C11',
          compiler: core.bootInfo?.compiler || '',
          calls: core.counters.calls,
        },
      });
      return;
    }

    if (pathname === '/api/meta' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const classes = db
        .prepare("SELECT DISTINCT class_name AS v FROM students WHERE class_name <> '' ORDER BY class_name COLLATE NOCASE")
        .all()
        .map((r) => r.v);
      const groups = db
        .prepare("SELECT DISTINCT group_name AS v FROM students WHERE group_name <> '' ORDER BY group_name COLLATE NOCASE")
        .all()
        .map((r) => r.v);
      json(res, 200, {
        classes,
        groups,
        subjects: fetchSubjects(db),
        studentCount: db.prepare('SELECT COUNT(*) AS c FROM students').get().c,
        subjectCount: db.prepare('SELECT COUNT(*) AS c FROM subjects').get().c,
        userCount: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
      });
      return;
    }

    if (pathname === '/api/me/student' && method === 'GET') {
      requireRole(user, ['student']);
      if (!user.student_id) fail(404, '该账号尚未绑定学生档案，请联系管理员');
      const snapshot = buildSnapshot(db);
      const out = coreCall(() =>
        core.compute({
          snapshot,
          filters: {},
          sort: { by: 'default', order: '', subjectId: 0 },
          focusStudentId: Number(user.student_id),
        })
      );
      const student = out.students.find((s) => s.id === Number(user.student_id));
      if (!student) fail(404, '绑定的学生档案不存在，请联系管理员');
      json(res, 200, {
        student,
        subjects: snapshot.subjects.map(({ id, name, fullScore, sortOrder }) => ({
          id,
          name,
          fullScore,
          sortOrder,
        })),
        ranking: out.personal || { classRank: null, gradeRank: null, classSize: 0, gradeSize: out.students.length },
        thresholds: out.stats.thresholds,
      });
      return;
    }

    if (pathname === '/api/students' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const className = url.searchParams.get('class') || '';
      const groupName = url.searchParams.get('group') || '';
      const search = (url.searchParams.get('search') || '').trim();
      const withScores = parseBoolParam(url.searchParams.get('withScores'), true);
      const sortBy = url.searchParams.get('sort') || 'default';
      const orderRaw = (url.searchParams.get('order') || '').toLowerCase();
      const subjectId = Number(url.searchParams.get('subjectId') || 0) || 0;
      const snapshot = buildSnapshot(db);
      // 查询过滤、总分/单科排序、排名与统计全部由 C 核心 compute 执行。
      const out = coreCall(() =>
        core.compute({
          snapshot,
          filters: { className, groupName, search },
          sort: { by: sortBy, order: orderRaw === 'asc' || orderRaw === 'desc' ? orderRaw : '', subjectId },
          focusStudentId: 0,
        })
      );
      let students = out.students;
      if (!withScores) students = students.map(baseStudent);
      json(res, 200, students);
      return;
    }

    if (pathname === '/api/students' && method === 'POST') {
      requireRole(user, ['admin', 'teacher']);
      const body = await readBody(req);
      const snapshot = buildSnapshot(db);
      // 校验、归一化、ID 分配、时间戳均由 C 核心 CRUD 完成；Node 仅把 C 的决定持久化到 SQLite。
      const out = coreCall(() => core.mutate('student.create', body, snapshot, 0));
      const d = out.data;
      db.prepare(
        `INSERT INTO students (id, student_no, name, gender, class_name, group_name, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(d.id, d.studentNo, d.name, d.gender, d.className, d.groupName, d.notes, d.createdAt || nowIso(), d.updatedAt || nowIso());
      json(res, 201, mapStudentRow(db.prepare('SELECT * FROM students WHERE id = ?').get(d.id)));
      return;
    }

    let m = pathname.match(/^\/api\/students\/(\d+)$/);
    if (m && method === 'PUT') {
      requireRole(user, ['admin', 'teacher']);
      const id = toId(m[1]);
      const body = await readBody(req);
      const snapshot = buildSnapshot(db);
      const out = coreCall(() => core.mutate('student.update', body, snapshot, id));
      const d = out.data;
      db.prepare(
        `UPDATE students SET student_no = ?, name = ?, gender = ?, class_name = ?, group_name = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(d.studentNo, d.name, d.gender, d.className, d.groupName, d.notes, d.updatedAt || nowIso(), id);
      json(res, 200, mapStudentRow(db.prepare('SELECT * FROM students WHERE id = ?').get(id)));
      return;
    }
    if (m && method === 'DELETE') {
      requireRole(user, ['admin', 'teacher']);
      const id = toId(m[1]);
      coreCall(() => core.mutate('student.delete', {}, buildSnapshot(db), id));
      db.prepare('DELETE FROM students WHERE id = ?').run(id);
      json(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/subjects' && method === 'GET') {
      json(res, 200, fetchSubjects(db));
      return;
    }

    if (pathname === '/api/subjects' && method === 'POST') {
      requireRole(user, ['admin', 'teacher']);
      const body = await readBody(req);
      const out = coreCall(() => core.mutate('subject.create', body, buildSnapshot(db), 0));
      const d = out.data;
      db.prepare('INSERT INTO subjects (id, name, full_score, sort_order, created_at) VALUES (?, ?, ?, ?, ?)').run(
        d.id,
        d.name,
        d.fullScore,
        d.sortOrder,
        d.createdAt || nowIso()
      );
      const row = db.prepare('SELECT * FROM subjects WHERE id = ?').get(d.id);
      json(res, 201, { id: row.id, name: row.name, fullScore: row.full_score, sortOrder: row.sort_order });
      return;
    }

    m = pathname.match(/^\/api\/subjects\/(\d+)$/);
    if (m && method === 'PUT') {
      requireRole(user, ['admin', 'teacher']);
      const id = toId(m[1]);
      const body = await readBody(req);
      const out = coreCall(() => core.mutate('subject.update', body, buildSnapshot(db), id));
      const d = out.data;
      db.prepare('UPDATE subjects SET name = ?, full_score = ? WHERE id = ?').run(d.name, d.fullScore, id);
      json(res, 200, { id, name: d.name, fullScore: d.fullScore });
      return;
    }
    if (m && method === 'DELETE') {
      requireRole(user, ['admin', 'teacher']);
      const id = toId(m[1]);
      const out = coreCall(() => core.mutate('subject.delete', {}, buildSnapshot(db), id));
      db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
      json(res, 200, { ok: true, removedScores: out.result?.removedScores ?? 0 });
      return;
    }

    if (pathname === '/api/scores/batch' && method === 'POST') {
      requireRole(user, ['admin', 'teacher']);
      const body = await readBody(req);
      // 成绩范围/学生与科目存在性/空值删除语义由 C 核心校验并归一化。
      const out = coreCall(() => core.mutate('scores.batch', body, buildSnapshot(db), 0));
      const items = out.data?.items || [];
      transaction(() => {
        const upsert = db.prepare(
          `INSERT INTO scores (student_id, subject_id, score, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(student_id, subject_id)
           DO UPDATE SET score = excluded.score, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
        );
        const remove = db.prepare('DELETE FROM scores WHERE student_id = ? AND subject_id = ?');
        const now = nowIso();
        for (const item of items) {
          if (item.score == null) remove.run(item.studentId, item.subjectId);
          else upsert.run(item.studentId, item.subjectId, item.score, user.id, now);
        }
      });
      json(res, 200, {
        ok: true,
        updated: out.result?.updated ?? items.filter((i) => i.score != null).length,
        deleted: out.result?.deleted ?? items.filter((i) => i.score == null).length,
      });
      return;
    }

    if (pathname === '/api/stats' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const className = url.searchParams.get('class') || '';
      const groupName = url.searchParams.get('group') || '';
      // 全部统计、分布、分组与排名由 C 核心计算（server/stats.mjs 仅保留作一致性对照测试）。
      const out = coreCall(() =>
        core.compute({
          snapshot: buildSnapshot(db),
          filters: { className, groupName, search: '' },
          sort: { by: 'default', order: '', subjectId: 0 },
          focusStudentId: 0,
        })
      );
      json(res, 200, out.stats);
      return;
    }

    if (pathname === '/api/import/students' && method === 'POST') {
      requireRole(user, ['admin', 'teacher']);
      const body = await readBody(req);
      // C 核心负责 CSV 解析（引号/BOM/分隔符）与逐行字段校验；Node 只按 C 的结论落库。
      const parsed = coreCall(() => core.csvStudents(String(body.csv ?? '')));
      if (!parsed.rows?.length) fail(400, 'CSV 至少需要表头和一行数据');
      const errors = [];
      let inserted = 0;
      let updated = 0;
      transaction(() => {
        const find = db.prepare('SELECT * FROM students WHERE student_no = ?');
        const insert = db.prepare(
          `INSERT INTO students (student_no, name, gender, class_name, group_name, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const update = db.prepare(
          `UPDATE students SET name = ?, gender = ?, class_name = ?, group_name = ?, notes = ?, updated_at = ? WHERE id = ?`
        );
        const now = nowIso();
        for (const row of parsed.rows) {
          if (row.errors?.length) {
            errors.push({ line: row.line, message: row.errors[0] });
            continue;
          }
          const existing = find.get(row.studentNo);
          const pick = (key, column, fallback = '') =>
            row[key] === null || row[key] === undefined ? (existing ? existing[column] : fallback) : row[key];
          const name = row.name;
          const gender = pick('gender', 'gender');
          const className = pick('className', 'class_name');
          const groupName = pick('groupName', 'group_name');
          const notes = pick('notes', 'notes');
          if (existing) {
            update.run(name, gender, className, groupName, notes, now, existing.id);
            updated += 1;
          } else {
            insert.run(row.studentNo, name, gender, className, groupName, notes, now, now);
            inserted += 1;
          }
        }
      });
      json(res, 200, {
        ok: true,
        inserted,
        updated,
        total: parsed.total ?? parsed.rows.length,
        errors: errors.slice(0, 500),
        errorCount: errors.length,
      });
      return;
    }

    if (pathname === '/api/import/scores' && method === 'POST') {
      requireRole(user, ['admin', 'teacher']);
      const body = await readBody(req);
      const createSubjects = body.createSubjects !== false;
      const snapshot = buildSnapshot(db);
      // C 核心解析成绩 CSV、校验学号/科目/分数/范围，并返回合法单元格与错误清单。
      const parsed = coreCall(() =>
        core.csvScores({ csv: String(body.csv ?? ''), snapshot, createSubjects })
      );
      const subjectIdByName = new Map(
        snapshot.subjects.map((s) => [String(s.name).trim().toLowerCase(), s.id])
      );
      let maxOrder = Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM subjects').get().m);
      const createdSubjects = [];
      const errors = Array.isArray(parsed.errors) ? [...parsed.errors] : [];
      let saved = 0;
      let inserted = 0;
      let updated = 0;
      transaction(() => {
        for (const col of parsed.subjects || []) {
          if (col.skip) continue;
          const name = String(col.name).trim();
          const key = name.toLowerCase();
          if (subjectIdByName.has(key)) continue;
          maxOrder += 1;
          const id = Number(
            db
              .prepare('INSERT INTO subjects (name, full_score, sort_order, created_at) VALUES (?, ?, ?, ?)')
              .run(name, Number(col.fullScore ?? 100), maxOrder, nowIso()).lastInsertRowid
          );
          subjectIdByName.set(key, id);
          createdSubjects.push(name);
        }
        const findScore = db.prepare('SELECT 1 FROM scores WHERE student_id = ? AND subject_id = ?');
        const upsert = db.prepare(
          `INSERT INTO scores (student_id, subject_id, score, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(student_id, subject_id)
           DO UPDATE SET score = excluded.score, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
        );
        const now = nowIso();
        for (const cell of parsed.cells || []) {
          const subjectId = subjectIdByName.get(String(cell.subject).trim().toLowerCase());
          if (!subjectId || !cell.studentId) {
            errors.push({ line: cell.line, subject: cell.subject, message: '科目或学生映射失败' });
            continue;
          }
          const already = findScore.get(cell.studentId, subjectId);
          upsert.run(cell.studentId, subjectId, cell.score, user.id, now);
          if (already) updated += 1;
          else inserted += 1;
          saved += 1;
        }
      });
      json(res, 200, {
        ok: true,
        saved,
        inserted,
        updated,
        skipped: errors.length,
        totalRows: parsed.totalRows ?? 0,
        errors: errors.slice(0, 500),
        errorCount: errors.length,
        createdSubjects,
        subjects: (parsed.subjects || [])
          .filter((c) => !c.skip)
          .map((c) => ({ name: String(c.name).trim(), fullScore: Number(c.fullScore ?? 100) })),
      });
      return;
    }

    if (pathname === '/api/export/template-students.csv' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const csv = coreCall(() => core.csvExport(['学号', '姓名', '性别', '班级', '小组', '备注'], []));
      sendCsv(res, 'students-template.csv', csv);
      return;
    }

    if (pathname === '/api/export/students.csv' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const out = coreCall(() =>
        core.compute({
          snapshot: buildSnapshot(db),
          filters: { className: '', groupName: '', search: '' },
          sort: { by: 'default', order: '', subjectId: 0 },
          focusStudentId: 0,
        })
      );
      const rows = [
        ['学号', '姓名', '性别', '班级', '小组', '备注'],
        ...out.students.map((s) => [s.studentNo, s.name, s.gender, s.className, s.groupName, s.notes]),
      ];
      sendCsv(res, 'students.csv', coreCall(() => core.csvExport(rows[0], rows.slice(1))));
      return;
    }

    if (pathname === '/api/export/template-scores.csv' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const snapshot = buildSnapshot(db);
      const out = coreCall(() =>
        core.compute({
          snapshot,
          filters: { className: '', groupName: '', search: '' },
          sort: { by: 'default', order: '', subjectId: 0 },
          focusStudentId: 0,
        })
      );
      const subjectNames = snapshot.subjects.map((s) => s.name);
      const rows = [
        ['学号', '姓名', ...subjectNames],
        ...out.students.map((s) => [s.studentNo, s.name, ...subjectNames.map(() => '')]),
      ];
      sendCsv(res, 'scores-template.csv', coreCall(() => core.csvExport(rows[0], rows.slice(1))));
      return;
    }

    if (pathname === '/api/export/scores.csv' && method === 'GET') {
      requireRole(user, ['admin', 'teacher']);
      const className = url.searchParams.get('class') || '';
      const groupName = url.searchParams.get('group') || '';
      const snapshot = buildSnapshot(db);
      const out = coreCall(() =>
        core.compute({
          snapshot,
          filters: { className, groupName, search: '' },
          sort: { by: 'default', order: '', subjectId: 0 },
          focusStudentId: 0,
        })
      );
      const subjects = snapshot.subjects;
      const scoreMap = scoreMapOf(snapshot);
      const rows = [
        ['学号', '姓名', '性别', '班级', '小组', ...subjects.map((s) => s.name), '总分', '平均分', '得分率(%)', '排名'],
        ...out.stats.ranking.map((s) => [
          s.studentNo,
          s.name,
          s.gender,
          s.className,
          s.groupName,
          ...subjects.map((subject) => {
            const v = scoreMap.get(`${s.id}:${subject.id}`);
            return v == null ? '' : v;
          }),
          s.totals.total,
          s.totals.average,
          s.totals.rate,
          s.rank,
        ]),
      ];
      sendCsv(res, 'scores.csv', coreCall(() => core.csvExport(rows[0], rows.slice(1))));
      return;
    }

    if (pathname === '/api/users' && method === 'GET') {
      requireRole(user, ['admin']);
      const rows = db
        .prepare(
          `SELECT u.*, s.student_no AS bound_student_no, s.name AS bound_student_name
           FROM users u LEFT JOIN students s ON s.id = u.student_id ORDER BY u.id`
        )
        .all();
      json(
        res,
        200,
        rows.map((row) => ({
          ...publicUser(row),
          boundStudentNo: row.bound_student_no || null,
          boundStudentName: row.bound_student_name || null,
        }))
      );
      return;
    }

    if (pathname === '/api/users' && method === 'POST') {
      requireRole(user, ['admin']);
      const body = await readBody(req);
      const username = text(body.username, '用户名', { required: true, max: 32 });
      if (/\s/.test(username) || username.length < 3) fail(400, '用户名需为 3–32 个字符且不能包含空格');
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 6) fail(400, '初始密码至少 6 位');
      if (password.length > 128) fail(400, '密码过长');
      const role = body.role;
      if (!ROLES.includes(role)) fail(400, '角色不正确');
      const displayName = text(body.displayName, '姓名', { required: true, max: 60 });
      let studentId = null;
      if (role === 'student') {
        if (body.studentId == null || body.studentId === '') fail(400, '学生账号必须绑定学生档案');
        studentId = toId(body.studentId, '学生');
        studentRowOr404(studentId);
        if (db.prepare('SELECT 1 FROM users WHERE student_id = ?').get(studentId)) {
          fail(409, '该学生已绑定其他账号');
        }
      }
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, '用户名已存在');
      const { hash, salt } = hashPassword(password);
      const result = db
        .prepare(
          `INSERT INTO users (username, password_hash, password_salt, role, display_name, student_id, active, must_change_password, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)`
        )
        .run(username, hash, salt, role, displayName, studentId, nowIso());
      const row = userRowOr404(Number(result.lastInsertRowid));
      json(res, 201, publicUser(row));
      return;
    }

    m = pathname.match(/^\/api\/users\/(\d+)$/);
    if (m && method === 'PUT') {
      requireRole(user, ['admin']);
      const id = toId(m[1]);
      const existing = userRowOr404(id);
      const body = await readBody(req);
      const displayName = text(body.displayName ?? existing.display_name, '姓名', { required: true, max: 60 });
      const role = body.role ?? existing.role;
      if (!ROLES.includes(role)) fail(400, '角色不正确');
      let active = existing.active;
      if (body.active !== undefined) active = body.active ? 1 : 0;
      if (id === user.id && !active) fail(400, '不能停用当前登录的账号');
      if (id === user.id && role !== existing.role) fail(400, '不能修改当前登录账号的角色');
      if (existing.role === 'admin' && existing.active && (role !== 'admin' || !active)) {
        if (activeAdminCount() <= 1) fail(409, '系统至少需要保留一个启用的管理员账号');
      }
      let studentId = null;
      if (role === 'student') {
        const sid = body.studentId ?? existing.student_id;
        if (sid == null || sid === '') fail(400, '学生账号必须绑定学生档案');
        studentId = toId(sid, '学生');
        studentRowOr404(studentId);
        if (db.prepare('SELECT 1 FROM users WHERE student_id = ? AND id <> ?').get(studentId, id)) {
          fail(409, '该学生已绑定其他账号');
        }
      }
      db.prepare(
        'UPDATE users SET display_name = ?, role = ?, active = ?, student_id = ? WHERE id = ?'
      ).run(displayName, role, active ? 1 : 0, studentId, id);
      const row = userRowOr404(id);
      if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      json(res, 200, publicUser(row));
      return;
    }
    if (m && method === 'DELETE') {
      requireRole(user, ['admin']);
      const id = toId(m[1]);
      if (id === user.id) fail(400, '不能删除当前登录的账号');
      const existing = userRowOr404(id);
      if (existing.role === 'admin' && existing.active && activeAdminCount() <= 1) {
        fail(409, '系统至少需要保留一个启用的管理员账号');
      }
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
      json(res, 200, { ok: true });
      return;
    }

    m = pathname.match(/^\/api\/users\/(\d+)\/reset-password$/);
    if (m && method === 'POST') {
      requireRole(user, ['admin']);
      const id = toId(m[1]);
      if (id === user.id) fail(400, '请使用“修改密码”功能修改当前账号密码');
      const existing = userRowOr404(id);
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
      const bytes = randomBytes(10);
      let temp = '';
      for (let i = 0; i < 10; i += 1) temp += alphabet[bytes[i] % alphabet.length];
      const { hash, salt } = hashPassword(temp);
      transaction(() => {
        db.prepare(
          'UPDATE users SET password_hash = ?, password_salt = ?, must_change_password = 1 WHERE id = ?'
        ).run(hash, salt, id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      });
      json(res, 200, {
        ok: true,
        username: existing.username,
        temporaryPassword: temp,
        user: publicUser({ ...existing, must_change_password: 1 }),
      });
      return;
    }

    if (pathname === '/api/admin/backup' && method === 'GET') {
      requireRole(user, ['admin']);
      const file = backupDatabase(db, dataDir, 'manual');
      const data = await readFile(file);
      const name = `grades-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': data.length,
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      });
      res.end(data);
      return;
    }

    fail(404, '接口不存在');
  }

  function sendCsv(res, filename, csvText) {
    const body = Buffer.from(csvText, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Length': body.length,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  async function handle(req, res) {
    applyBaseHeaders(res);
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      try {
        await handleApi(req, res, url, pathname);
      } catch (err) {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (err instanceof HttpError) {
          json(res, err.status, { error: err.message, code: err.code || undefined });
        } else {
          console.error('[api] 未处理异常：', err);
          json(res, 500, { error: '服务器内部错误，请稍后重试' });
        }
      }
      return;
    }

    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, '不支持的请求方法');
      if (pathname === '/downloads' || pathname === '/downloads/') {
        res.writeHead(302, { Location: '/' });
        res.end();
        return;
      }
      if (pathname.startsWith('/downloads/')) {
        const fileName = path.basename(decodeURIComponent(pathname.slice('/downloads/'.length)));
        const known = DOWNLOAD_FILES.find((d) => d.fileName === fileName);
        if (!known || !downloadsDir) fail(404, '文件不存在');
        await serveFile(res, path.join(downloadsDir, known.fileName), { downloadName: known.fileName });
        return;
      }
      if (pathname === '/app') {
        res.writeHead(308, { Location: '/app/' });
        res.end();
        return;
      }
      if (pathname === '/app/' || pathname.startsWith('/app/')) {
        if (!webDistDir) fail(404, '前端尚未构建');
        const rel = pathname === '/app/' ? '/index.html' : pathname.slice('/app'.length);
        const target = safeResolve(webDistDir, rel);
        if (!target) fail(404, '页面不存在');
        await serveFile(res, target);
        return;
      }
      if (pathname === '/' || pathname === '/index.html') {
        if (!landingDir) {
          res.writeHead(302, { Location: '/app/' });
          res.end();
          return;
        }
        await serveFile(res, path.join(landingDir, 'index.html'));
        return;
      }
      if (pathname === '/landing') {
        res.writeHead(308, { Location: '/landing/' });
        res.end();
        return;
      }
      if (pathname === '/landing/') {
        if (!landingDir) fail(404, '页面不存在');
        await serveFile(res, path.join(landingDir, 'index.html'));
        return;
      }
      if (pathname.startsWith('/landing/')) {
        if (!landingDir) fail(404, '页面不存在');
        const rel = pathname.slice('/landing'.length);
        const target = safeResolve(landingDir, rel);
        if (!target) fail(404, '页面不存在');
        await serveFile(res, target);
        return;
      }
      if (pathname === '/favicon.ico' && landingDir && existsSync(path.join(landingDir, 'favicon.png'))) {
        await serveFile(res, path.join(landingDir, 'favicon.png'), { type: 'image/png' });
        return;
      }
      fail(404, '页面不存在');
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpError) {
        const message = err.status === 404 ? '页面不存在' : err.message;
        res.writeHead(err.status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(message);
      } else {
        console.error('[static] 未处理异常：', err);
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('服务器内部错误');
      }
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error('[server] 未处理异常：', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '服务器内部错误' }));
      } else {
        res.end();
      }
    });
  });

  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });

  const actualPort = server.address().port;
  if (!quiet) {
    const addrs = getLanAddresses(actualPort);
    console.log(`\n${APP_NAME} v${APP_VERSION} 已启动`);
    console.log(`  本机访问：http://127.0.0.1:${actualPort}/app/`);
    if (addrs.length) {
      for (const a of addrs) console.log(`  局域网访问：${a.url}/  （${a.name}，Android 可填 ${a.url}）`);
    }
    console.log(`  数据目录：${dataDir}`);
    if (coreBoot.available) {
      console.log(
        `  C 核心：${coreBoot.name} v${coreBoot.version}（${coreBoot.language}，${coreBoot.compiler || 'gcc'}）${core.bootInfo?.binary || core.binPath}`
      );
      console.log(`  证据：响应头 X-Score-Core: ${core.header()}；GET /api/core/info、/api/core/selftest`);
    } else {
      console.warn(`  [警告] C 核心不可用：${coreBoot.error || coreBoot.message || '未知错误'}`);
      console.warn('  请先在项目根运行 core\\build.bat 编译 C 核心，否则学生/统计/导入导出接口会返回 503。');
    }
    console.log('  初始管理员：admin / admin123（首次登录必须修改密码）；教师：teacher / teacher123；学生：student / student123\n');
  }

  return {
    server,
    db,
    port: actualPort,
    host,
    dataDir,
    async close() {
      for (const socket of sockets) {
        try {
          socket.destroy();
        } catch {
          /* ignore */
        }
      }
      await new Promise((resolve) => server.close(() => resolve()));
      try {
        db.close();
      } catch {
        /* ignore */
      }
    },
  };
}

export { SESSION_DAYS };
