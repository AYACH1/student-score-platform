import { DatabaseSync } from 'node:sqlite';
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const ROLES = ['admin', 'teacher', 'student'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_no TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT '',
  class_name TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_score REAL NOT NULL DEFAULT 100 CHECK (full_score > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
  display_name TEXT NOT NULL,
  student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_student
  ON users(student_id) WHERE student_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS scores (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  score REAL NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (student_id, subject_id)
);

CREATE INDEX IF NOT EXISTS idx_scores_subject ON scores(subject_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`;

export function nowIso() {
  return new Date().toISOString();
}

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password, hash, salt) {
  try {
    const expected = Buffer.from(hash, 'hex');
    const actual = scryptSync(String(password), salt, 64);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function insertUser(db, { username, password, role, displayName, studentId = null, mustChange = 0 }) {
  const { hash, salt } = hashPassword(password);
  db.prepare(
    `INSERT INTO users (username, password_hash, password_salt, role, display_name, student_id, active, must_change_password, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(username, hash, salt, role, displayName, studentId, mustChange ? 1 : 0, nowIso());
}

const DEMO_SUBJECTS = ['高等数学', '大学英语', 'C语言程序设计'];

// 与 C 语言课程设计内置示例数据保持一致，便于新旧版本对照演示。
const DEMO_STUDENTS = [
  ['2023001', '张三', '男', '计科2301', '1组', [92, 88, 95]],
  ['2023002', '李四', '女', '计科2301', '1组', [76, 82, 79]],
  ['2023003', '王五', '男', '计科2301', '2组', [58, 64, 61]],
  ['2023004', '赵六', '女', '计科2301', '2组', [88, 91, 84]],
  ['2023005', '陈晨', '男', '计科2302', '1组', [45, 52, 49]],
  ['2023006', '刘洋', '女', '计科2302', '1组', [95, 93, 98]],
  ['2023007', '孙悦', '女', '计科2302', '2组', [67, 73, 70]],
  ['2023008', '周杰', '男', '计科2302', '2组', [81, 77, 85]],
  ['2023009', '吴敏', '女', '软工2301', '1组', [90, 86, 92]],
  ['2023010', '郑强', '男', '软工2301', '1组', [72, 69, 75]],
  ['2023011', '冯雪', '女', '软工2301', '2组', [86, 90, 88]],
  ['2023012', '何伟', '男', '软工2301', '2组', [63, 58, 66]],
];

function seedDemo(db) {
  const studentCount = db.prepare('SELECT COUNT(*) AS c FROM students').get().c;
  const subjectCount = db.prepare('SELECT COUNT(*) AS c FROM subjects').get().c;
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (studentCount === 0 && subjectCount === 0) {
      const insStudent = db.prepare(
        `INSERT INTO students (student_no, name, gender, class_name, group_name, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insSubject = db.prepare(
        `INSERT INTO subjects (name, full_score, sort_order, created_at) VALUES (?, 100, ?, ?)`
      );
      const insScore = db.prepare(
        `INSERT INTO scores (student_id, subject_id, score, updated_at) VALUES (?, ?, ?, ?)`
      );
      const subjectIds = DEMO_SUBJECTS.map((name, i) =>
        Number(insSubject.run(name, i + 1, nowIso()).lastInsertRowid)
      );
      const studentIds = DEMO_STUDENTS.map(([no, name, gender, klass, group, scores]) => {
        const id = Number(
          insStudent.run(no, name, gender, klass, group, '', nowIso(), nowIso()).lastInsertRowid
        );
        scores.forEach((score, i) => insScore.run(id, subjectIds[i], score, nowIso()));
        return id;
      });
      if (userCount === 0) {
        insertUser(db, {
          username: 'admin',
          password: 'admin123',
          role: 'admin',
          displayName: '系统管理员',
          mustChange: 1,
        });
        insertUser(db, {
          username: 'teacher',
          password: 'teacher123',
          role: 'teacher',
          displayName: '王老师',
        });
        insertUser(db, {
          username: 'student',
          password: 'student123',
          role: 'student',
          displayName: '张三（学生）',
          studentId: studentIds[0],
        });
      }
    } else if (userCount === 0) {
      insertUser(db, {
        username: 'admin',
        password: 'admin123',
        role: 'admin',
        displayName: '系统管理员',
        mustChange: 1,
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function openDatabase(dataDir, { backups = true } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const dbPath = join(dataDir, 'grades.db');
  const existed = existsSync(dbPath);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  seedDemo(db);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
  if (existed && backups) {
    try {
      backupDatabase(db, dataDir, 'startup');
    } catch (err) {
      console.warn('[backup] 启动备份失败：', err.message);
    }
  }
  return db;
}

function pruneBackups(dir, keep = 12) {
  try {
    const files = readdirSync(dir)
      .filter((f) => f.startsWith('grades-') && f.endsWith('.db'))
      .sort()
      .reverse();
    for (const f of files.slice(keep)) unlinkSync(join(dir, f));
  } catch {
    /* 备份清理失败不影响主流程 */
  }
}

export function backupDatabase(db, dataDir, label = 'manual') {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true });
  const stamp = nowIso().replace(/[:.]/g, '-');
  const file = join(dir, `grades-${label}-${stamp}.db`);
  const escaped = file.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  pruneBackups(dir);
  return file;
}

export function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    studentId: row.student_id,
    active: !!row.active,
    mustChangePassword: !!row.must_change_password,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}
