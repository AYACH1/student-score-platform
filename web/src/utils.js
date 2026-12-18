/** 通用工具：数字/日期格式化、排序、排名、C 核心信息归一化。 */

export const APP_NAME = '学生成绩管理系统';
export const APP_VERSION = '1.0.0';

export const DEMO_ACCOUNTS = [
  { username: 'admin', password: 'admin123', role: 'admin', label: '管理员', note: '首次登录强制修改密码' },
  { username: 'teacher', password: 'teacher123', role: 'teacher', label: '教师', note: '学生 / 成绩 / 科目 / 导入导出' },
  { username: 'student', password: 'student123', role: 'student', label: '学生', note: '仅查看本人成绩与排名' },
];

export const ROLE_LABELS = { admin: '管理员', teacher: '教师', student: '学生' };

export const ROLE_DESCRIPTIONS = {
  admin: {
    title: '系统管理员',
    desc: '拥有全部功能权限：学生与成绩管理、统计、科目、导入导出，以及用户账号管理、重置密码与数据备份。',
    items: ['用户管理 / 重置密码 / 启停账号', '学生、成绩、科目全部操作', 'CSV 导入导出与数据库备份'],
  },
  teacher: {
    title: '教师',
    desc: '负责日常教学数据维护：学生档案、成绩录入、统计分析和科目管理，可导入导出 CSV，但不能管理用户账号。',
    items: ['学生与成绩的增删改查', '统计分析、排名与分组统计', 'CSV 导入导出、自定义科目'],
  },
  student: {
    title: '学生',
    desc: '仅可查看绑定到本人学生档案的成绩、总分、平均分及班级 / 年级排名，不能访问任何管理功能。',
    items: ['仅个人成绩视图', '班级排名与年级排名', '可修改本人密码'],
  },
};

export function isAdmin(user) {
  return user?.role === 'admin';
}

export function canManage(user) {
  return user?.role === 'admin' || user?.role === 'teacher';
}

export function fmtScore(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
  const n = Number(value);
  const rounded = Math.round((n + Number.EPSILON) * 100) / 100;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(2).replace(/0$/, '');
}

export function fmtNumber(value, digits = 1) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) return '—';
  return Number(value).toFixed(digits);
}

export function fmtRate(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return `${Number(value).toFixed(digits)}%`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtBytes(bytes) {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) return '';
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function initials(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  // 中文取末字（更像姓名简称）或首字；英文取首字母
  if (/^[\u4e00-\u9fa5]/.test(text)) return text.slice(0, 1);
  return text.slice(0, 2).toUpperCase();
}

export function compareStudentNo(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
}

/** 学生列表排序选项（与后端 /api/students 的 sort 参数一致）。 */
export const STUDENT_SORT_OPTIONS = [
  { value: 'default', label: '默认排序（班级 → 学号）' },
  { value: 'total', label: '总分' },
  { value: 'average', label: '平均分' },
  { value: 'rate', label: '得分率' },
  { value: 'studentNo', label: '学号' },
  { value: 'name', label: '姓名' },
  { value: 'subject', label: '单科成绩' },
];

export const SCORE_SORTS = new Set(['total', 'average', 'rate', 'subject']);

export function defaultOrderFor(sort) {
  return SCORE_SORTS.has(sort) ? 'desc' : 'asc';
}

/** 与 C 核心一致的姓名排序：按 UTF-8 码点（BMP 中文字符即 Unicode 码点）升序。 */
function compareNameCodePoint(a, b) {
  const x = String(a.name ?? '');
  const y = String(b.name ?? '');
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

/** 拼音序（中文界面习惯）；仅用于判断接口顺序是否已是“可接受的姓名排序”。 */
function compareNamePinyin(a, b) {
  return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh-CN', { numeric: true });
}

/**
 * 本地兜底排序（与后端/C 核心约定一致）：
 * - total / average / rate：按 totals 对应字段；并列按学号升序
 * - subject：按 subjectId 对应成绩，缺成绩永远排最后；并列按学号升序
 * - studentNo：按学号（数字感知）排序
 * - name：按 UTF-8 码点排序（与 C 核心一致；前端另兼容拼音序以尊重接口顺序）
 * 若接口返回顺序已满足要求，则保持接口顺序（由 sortStudentsSmart 判断）。
 */
export function compareBySort(sort, order, subjectId) {
  const dir = order === 'asc' ? 1 : -1;
  const val = (s) => {
    switch (sort) {
      case 'total':
        return s.totals?.total ?? 0;
      case 'average':
        return s.totals?.average ?? 0;
      case 'rate':
        return s.totals?.rate ?? 0;
      case 'subject': {
        const raw = s.scores?.[String(subjectId)];
        return raw === null || raw === undefined ? null : Number(raw);
      }
      default:
        return null;
    }
  };
  return (a, b) => {
    if (sort === 'subject') {
      const av = val(a);
      const bv = val(b);
      if (av === null && bv === null) return compareStudentNo(a.studentNo, b.studentNo);
      if (av === null) return 1; // 缺成绩永远最后
      if (bv === null) return -1;
      if (av !== bv) return (av - bv) * dir;
      return compareStudentNo(a.studentNo, b.studentNo);
    }
    if (sort === 'studentNo') {
      const diff = compareStudentNo(a.studentNo, b.studentNo) * dir;
      return diff !== 0 ? diff : compareStudentNo(a.studentNo, b.studentNo);
    }
    if (sort === 'name') {
      const diff = compareNameCodePoint(a, b) * dir;
      return diff !== 0 ? diff : compareStudentNo(a.studentNo, b.studentNo);
    }
    const diff = (val(b) - val(a)) * (order === 'asc' ? -1 : 1);
    if (diff !== 0) return diff;
    return compareStudentNo(a.studentNo, b.studentNo);
  };
}

/** 判断数组是否已按比较器有序（用于“以接口顺序为准、本地兜底”）。 */
export function isSortedBy(list, compare) {
  for (let i = 1; i < list.length; i += 1) {
    if (compare(list[i - 1], list[i]) > 0) return false;
  }
  return true;
}

/**
 * 优先采用接口返回顺序；若接口尚未实现排序参数（顺序不符合期望），则本地兜底排序。
 * name 排序同时认可 C 核心的码点序与中文习惯的拼音序，避免把接口结果改成另一种顺序。
 */
export function sortStudentsSmart(list, sort, order, subjectId) {
  if (!Array.isArray(list)) return [];
  if (!sort || sort === 'default') return list;
  const dir = order === 'asc' ? 1 : -1;
  if (sort === 'name') {
    const codeCompare = compareBySort('name', order, subjectId);
    const pinyinCompare = (a, b) => {
      const diff = compareNamePinyin(a, b) * dir;
      return diff !== 0 ? diff : compareStudentNo(a.studentNo, b.studentNo);
    };
    if (isSortedBy(list, codeCompare) || isSortedBy(list, pinyinCompare)) return list;
    return [...list].sort(codeCompare);
  }
  const compare = compareBySort(sort, order, subjectId);
  if (isSortedBy(list, compare)) return list;
  return [...list].sort(compare);
}

/** 按当前（含未保存编辑）的成绩计算学生合计，口径与后端 computeTotals 一致。 */
export function computeTotals(subjects, scoreMap) {
  let total = 0;
  let enteredCount = 0;
  let sumFull = 0;
  let enteredRateSum = 0;
  for (const subject of subjects) {
    sumFull += Number(subject.fullScore) || 0;
    const raw = scoreMap[String(subject.id)];
    if (raw === null || raw === undefined || raw === '') continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    total += value;
    enteredCount += 1;
    enteredRateSum += subject.fullScore > 0 ? (value / subject.fullScore) * 100 : 0;
  }
  const subjectCount = subjects.length;
  return {
    total: Math.round((total + Number.EPSILON) * 100) / 100,
    average: subjectCount > 0 ? Math.round((total / subjectCount + Number.EPSILON) * 100) / 100 : null,
    rate: sumFull > 0 ? Math.round((total / sumFull + Number.EPSILON) * 10000) / 100 : null,
    averageRate: enteredCount > 0 ? Math.round((enteredRateSum / enteredCount + Number.EPSILON) * 100) / 100 : null,
    enteredCount,
    missingCount: subjectCount - enteredCount,
    subjectCount,
  };
}

/**
 * 竞争排名（1,1,3）：对 rows 中具有有效值的记录按降序排名；
 * 缺值（null/undefined）不参与排名，rank 为 null。
 */
export function rankByValue(rows, getValue) {
  const scored = rows
    .map((row, index) => ({ row, index, value: getValue(row) }))
    .filter((item) => item.value !== null && item.value !== undefined && Number.isFinite(Number(item.value)))
    .sort((a, b) => {
      const diff = Number(b.value) - Number(a.value);
      if (diff !== 0) return diff;
      return compareStudentNo(a.row.studentNo, b.row.studentNo);
    });
  const map = new Map();
  let prevValue = null;
  let prevRank = 0;
  scored.forEach((item, idx) => {
    const v = Number(item.value);
    if (prevValue === null || v !== prevValue) {
      prevRank = idx + 1;
      prevValue = v;
    }
    map.set(item.row.id, prevRank);
  });
  return map;
}

/** 校验成绩输入：空 → 清空；否则必须是 0~fullScore 的数字。 */
export function validateScore(raw, fullScore) {
  const text = String(raw ?? '').trim();
  if (text === '') return { ok: true, value: null };
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, message: '请输入数字' };
  const n = Number(text);
  if (!Number.isFinite(n)) return { ok: false, message: '请输入数字' };
  if (n < 0 || n > Number(fullScore)) return { ok: false, message: `需在 0 ~ ${fullScore} 之间` };
  return { ok: true, value: Math.round((n + Number.EPSILON) * 100) / 100 };
}

/** 将 CSV 上传/粘贴文本规范化：去掉 BOM，兼容 CRLF。 */
export function normalizeCsvText(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// ---------------- C 核心信息 ----------------

/** /api/core/info 为扁平结构；同时兼容嵌套与字段别名，做容错。 */
export function normalizeCoreInfo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const info = raw.info && typeof raw.info === 'object' ? raw.info : raw;
  const runtime = raw.runtime && typeof raw.runtime === 'object' ? raw.runtime : {};
  const pick = (...keys) => {
    for (const key of keys) {
      if (info[key] !== undefined && info[key] !== null) return info[key];
      if (runtime[key] !== undefined && runtime[key] !== null) return runtime[key];
      if (raw[key] !== undefined && raw[key] !== null) return raw[key];
    }
    return undefined;
  };
  const available = raw.available !== undefined ? !!raw.available : info.available !== undefined ? !!info.available : !!pick('name');
  const calls = pick('calls', 'callCount', 'invocations');
  const lastCommand = pick('lastCommand', 'last_command', 'lastCmd');
  const lastMs = pick('lastMs', 'last_ms', 'durationMs');
  return {
    raw,
    available,
    error: pick('error'),
    name: pick('name') || 'score-core',
    version: pick('version') || '',
    language: pick('language') || 'C11',
    compiler: pick('compiler') || '',
    sha256: pick('sha256', 'hash', 'digest') || '',
    sizeBytes: pick('sizeBytes', 'size', 'binarySize'),
    binary: pick('binary') || '',
    source: pick('source') || '',
    calls: calls === undefined ? null : Number(calls),
    errors: pick('errors') === undefined ? null : Number(pick('errors')),
    totalMs: pick('totalMs', 'total_ms') === undefined ? null : Number(pick('totalMs', 'total_ms')),
    lastCommand: lastCommand || '',
    lastMs: lastMs === undefined || lastMs === null ? null : Number(lastMs),
    lastAt: pick('lastAt') || '',
    startedAt: pick('startedAt') || '',
    features: Array.isArray(pick('features')) ? pick('features') : [],
    commands: Array.isArray(pick('commands')) ? pick('commands') : [],
    recent: Array.isArray(raw.recent) ? raw.recent : Array.isArray(info.recent) ? info.recent : [],
  };
}

/** /api/core/selftest：{ok,total,passed,failed,tests,calls,__coreMs}；容错部分字段缺失。 */
export function normalizeSelftest(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw.selftest && typeof raw.selftest === 'object' ? raw.selftest : raw;
  const tests = Array.isArray(src.tests) ? src.tests : [];
  const passed = src.passed !== undefined ? Number(src.passed) : tests.filter((t) => t?.passed).length;
  const failed = src.failed !== undefined ? Number(src.failed) : tests.filter((t) => t && t.passed === false).length;
  const total = src.total !== undefined ? Number(src.total) : tests.length || passed + failed;
  return {
    raw,
    ok: src.ok !== undefined ? !!src.ok : failed === 0,
    total,
    passed,
    failed,
    tests,
    calls: src.calls !== undefined ? Number(src.calls) : null,
    ms: src.__coreMs !== undefined ? Number(src.__coreMs) : src.ms !== undefined ? Number(src.ms) : null,
  };
}

export const PASS_RATE = 60;
export const EXCELLENT_RATE = 90;
