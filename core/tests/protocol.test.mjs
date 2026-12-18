/**
 * score-core 协议自测（docs/core-protocol.md）。
 * 运行：node core/tests/protocol.test.mjs   （或 node --test core/tests/protocol.test.mjs）
 *
 * 说明：调用 score_core.exe 走与 server/coreClient.mjs 相同的 stdin/stdout JSON；
 * 受限沙箱中 Node 管道被禁时会自动回退为文件描述符重定向（见 run-core.mjs），行为等价。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runCore, runJson } from './run-core.mjs';

const SNAP_EMPTY = { subjects: [], students: [], scores: [] };
const SNAP = {
  subjects: [
    { id: 1, name: '高等数学', fullScore: 100, sortOrder: 1, createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 2, name: '大学英语', fullScore: 100, sortOrder: 2, createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 3, name: 'C语言程序设计', fullScore: 100, sortOrder: 3, createdAt: '2026-01-01T00:00:00.000Z' },
  ],
  students: [
    { id: 1, studentNo: '2023001', name: '张三', gender: '男', className: '计科2301', groupName: '1组', notes: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 2, studentNo: '2023002', name: '李四', gender: '女', className: '计科2301', groupName: '1组', notes: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 3, studentNo: '2023003', name: '王五', gender: '男', className: '计科2302', groupName: '2组', notes: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 4, studentNo: '2023004', name: '赵六', gender: '女', className: '计科2302', groupName: '2组', notes: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  ],
  scores: [
    { studentId: 1, subjectId: 1, score: 92 }, { studentId: 1, subjectId: 2, score: 88 }, { studentId: 1, subjectId: 3, score: 95 },
    { studentId: 2, subjectId: 1, score: 60 }, { studentId: 2, subjectId: 2, score: 60 }, { studentId: 2, subjectId: 3, score: 60 },
    { studentId: 3, subjectId: 1, score: 45 }, { studentId: 3, subjectId: 2, score: 52 }, { studentId: 3, subjectId: 3, score: 49 },
  ],
};

const mutate = (op, payload, snapshot = SNAP, targetId = 0) =>
  runJson('mutate', { op, targetId, payload, snapshot });

test('info：元信息字段与 commands 顺序', () => {
  const r = runCore('info');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim().split('\n').length, 1, 'info 输出应为单行 JSON');
  const info = JSON.parse(r.stdout);
  assert.equal(info.ok, true);
  assert.equal(info.name, 'score-core');
  assert.equal(info.version, '1.0.0');
  assert.equal(info.language, 'C11');
  assert.match(info.compiler, /^gcc \d+\.\d+\.\d+$/);
  assert.deepEqual(info.commands, ['info', 'selftest', 'compute', 'mutate', 'csv.students', 'csv.scores', 'csv.export']);
  for (const f of ['students-crud', 'subjects-crud', 'scores-crud', 'stats', 'ranking', 'csv-parse', 'csv-export', 'json-ipc']) {
    assert.ok(info.features.includes(f), `features 缺少 ${f}`);
  }
});

test('selftest：真实覆盖 CRUD/排名/CSV，全部通过', () => {
  const r = runCore('selftest');
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.failed, 0);
  assert.equal(out.passed, out.total);
  assert.ok(out.total >= 12, 'selftest 用例应覆盖 CRUD/统计/CSV');
  const names = out.tests.map((t) => t.name);
  for (const expected of [
    'student-create', 'student-duplicate', 'student-update', 'student-delete',
    'subject-create', 'subject-update', 'subject-delete',
    'scores-batch', 'scores-batch-reject', 'compute-totals', 'compute-ranking-ties',
    'compute-personal', 'csv-export', 'csv-parse-students', 'csv-scores',
  ]) {
    assert.ok(names.includes(expected), `selftest 缺少用例 ${expected}`);
  }
});

test('mutate：学生创建/重复/更新/删除；业务错误退出码仍为 0', () => {
  const created = mutate('student.create', {
    studentNo: ' C2026001 ', name: ' 核心验证生 ', gender: 'f', className: 'C核心班', groupName: '验证组', notes: '含逗号,与"引号"',
  });
  assert.equal(created.ok, true);
  assert.equal(created.op, 'student.create');
  assert.equal(created.data.id, 5, 'ID = 快照最大学生 ID + 1');
  assert.equal(created.data.studentNo, 'C2026001');
  assert.equal(created.data.name, '核心验证生');
  assert.equal(created.data.gender, '女');
  assert.match(created.data.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(created.data.createdAt, created.data.updatedAt);
  assert.deepEqual(created.result, {});
  assert.deepEqual(created.core, { name: 'score-core', version: '1.0.0', language: 'C11' });

  // 判重：快照中已包含刚创建的学生（Node 落库后的下一次调用），学号大小写不敏感
  const snapWithCreated = { ...SNAP, students: [...SNAP.students, { ...created.data }] };
  const dup = runCore('mutate', { op: 'student.create', targetId: 0, payload: { studentNo: 'c2026001', name: '重复' }, snapshot: snapWithCreated });
  assert.equal(dup.status, 0, '业务错误进程退出码必须为 0');
  const dupJson = JSON.parse(dup.stdout);
  assert.equal(dupJson.ok, false);
  assert.equal(dupJson.status, 409);
  assert.equal(dupJson.message, '学号已存在');
  assert.equal(dupJson.field, 'studentNo');

  const bad = mutate('student.create', { studentNo: 'x', name: '张'.repeat(61) });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
  assert.equal(bad.message, '姓名不能超过 60 个字符');
  assert.equal(bad.field, 'name');

  // 更新：缺失/null 保留、显式 "" 清空、createdAt 保留、updatedAt 刷新、判重排除自身
  const updated = mutate('student.update', { name: '核心验证生（改）', notes: '更新备注', className: null }, SNAP, 1);
  assert.equal(updated.ok, true);
  assert.equal(updated.data.id, 1);
  assert.equal(updated.data.studentNo, '2023001', '缺失学号保留原值');
  assert.equal(updated.data.name, '核心验证生（改）');
  assert.equal(updated.data.className, '计科2301', 'null 保留原值');
  assert.equal(updated.data.createdAt, '2026-01-01T00:00:00.000Z');
  assert.notEqual(updated.data.updatedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(mutate('student.update', { studentNo: '' }, SNAP, 1).message, '学号不能为空', '必填字段显式清空 → 400');

  const cleared = mutate('student.update', { notes: '' }, SNAP, 1);
  assert.equal(cleared.data.notes, '', '显式 "" 清空');
  assert.equal(cleared.data.name, '张三', '缺失字段保留原值');

  const dupUpdate = mutate('student.update', { studentNo: '2023002' }, SNAP, 1);
  assert.equal(dupUpdate.status, 409);
  assert.equal(dupUpdate.message, '学号已存在');

  const notFound = mutate('student.update', { name: 'x' }, SNAP, 999);
  assert.equal(notFound.ok, false);
  assert.equal(notFound.status, 404);
  assert.equal(notFound.message, '学生不存在');

  const deleted = mutate('student.delete', {}, SNAP, 2);
  assert.equal(deleted.ok, true);
  assert.deepEqual(deleted.data, { id: 2 });
  assert.deepEqual(deleted.result, { ok: true });
});

test('mutate：科目创建/更新（最高分保护）/删除', () => {
  const created = mutate('subject.create', { name: ' 数据结构 ' });
  assert.equal(created.ok, true);
  assert.deepEqual(
    { id: created.data.id, name: created.data.name, fullScore: created.data.fullScore, sortOrder: created.data.sortOrder },
    { id: 4, name: '数据结构', fullScore: 100, sortOrder: 4 }
  );
  const scoreStr = mutate('subject.create', { name: '数据库', fullScore: '88.5' });
  assert.equal(scoreStr.data.fullScore, 88.5);
  assert.equal(mutate('subject.create', { name: '高等数学' }).status, 409);
  assert.equal(mutate('subject.create', { name: 'c语言程序设计' }).message, '科目名称已存在');
  assert.equal(mutate('subject.create', { name: '网络', fullScore: 0 }).message, '满分必须在 0.01 ~ 1000 之间');
  assert.equal(mutate('subject.create', { name: '网络', fullScore: 'abc' }).message, '满分必须是数字');

  const lower = mutate('subject.update', { fullScore: 80 }, SNAP, 1);
  assert.equal(lower.ok, false);
  assert.equal(lower.status, 409);
  assert.equal(lower.message, '该科目已有 92 分的成绩，满分不能低于已有成绩');
  assert.equal(mutate('subject.update', { fullScore: 92 }, SNAP, 1).data.fullScore, 92);
  assert.equal(mutate('subject.update', { name: '大学英语' }, SNAP, 1).status, 409);
  assert.equal(mutate('subject.update', { name: 'x' }, SNAP, 999).status, 404);

  const del = mutate('subject.delete', {}, SNAP, 1);
  assert.equal(del.ok, true);
  assert.deepEqual(del.data, { id: 1 });
  assert.deepEqual(del.result, { removedScores: 3 });
});

test('mutate：scores.batch 保存/删除/四舍五入与各类拒绝', () => {
  const ok = mutate('scores.batch', {
    items: [
      { studentId: 1, subjectId: 1, score: 45.555 },
      { studentId: 2, subjectId: 2, score: '75.5' },
      { studentId: 3, subjectId: 2, score: null },
      { studentId: 4, subjectId: 1, score: '' },
    ],
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.result, { updated: 2, deleted: 2 });
  assert.deepEqual(ok.data.items, [
    { studentId: 1, subjectId: 1, score: 45.56 },
    { studentId: 2, subjectId: 2, score: 75.5 },
    { studentId: 3, subjectId: 2, score: null },
    { studentId: 4, subjectId: 1, score: null },
  ]);

  const cases = [
    [{ items: [{ studentId: 1, subjectId: 1, score: 101 }] }, 400, '成绩必须在 0 ~ 100 之间', 'score'],
    [{ items: [{ studentId: 1, subjectId: 1, score: -1 }] }, 400, '成绩必须在 0 ~ 100 之间', 'score'],
    [{ items: [{ studentId: 1, subjectId: 1, score: 'abc' }] }, 400, '成绩必须是数字', 'score'],
    [{ items: [{ studentId: 99, subjectId: 1, score: 80 }] }, 404, '学生 #99 不存在', undefined],
    [{ items: [{ studentId: 1, subjectId: 99, score: 80 }] }, 404, '科目 #99 不存在', undefined],
    [{ items: [{ studentId: 0, subjectId: 1, score: 80 }] }, 400, 'ID 不正确', 'studentId'],
    [{ items: [{ studentId: 1, subjectId: 'x', score: 80 }] }, 400, 'ID 不正确', 'subjectId'],
    [{ items: {} }, 400, 'items 必须是数组', 'items'],
    [{}, 400, 'items 必须是数组', 'items'],
  ];
  for (const [payload, status, message, field] of cases) {
    const r = mutate('scores.batch', payload);
    assert.equal(r.ok, false, JSON.stringify(payload));
    assert.equal(r.status, status, message);
    assert.equal(r.message, message);
    if (field) assert.equal(r.field, field);
  }
  const many = mutate('scores.batch', { items: Array.from({ length: 5001 }, () => ({ studentId: 1, subjectId: 1, score: 1 })) });
  assert.equal(many.status, 400);
  assert.equal(many.message, '一次最多保存 5000 条成绩');
});

test('compute：统计/排名/个人视角/筛选/排序协议字段', () => {
  const out = runJson('compute', {
    snapshot: SNAP,
    filters: { className: '', groupName: '', search: '' },
    sort: { by: 'default', order: '', subjectId: 0 },
    focusStudentId: 1,
  });
  assert.equal(out.ok, true);
  assert.deepEqual(out.core, { name: 'score-core', version: '1.0.0', language: 'C11', command: 'compute' });
  assert.deepEqual(Object.keys(out.stats.filters).sort(), ['className', 'groupName']);
  assert.deepEqual(out.stats.thresholds, { pass: 60, excellent: 90 });
  assert.equal(out.stats.studentCount, 4);
  assert.equal(out.stats.subjectCount, 3);
  assert.equal(out.stats.scoreCount, 9);
  assert.equal(out.stats.expectedScoreCount, 12);
  assert.equal(out.stats.completionRate, 75);
  assert.deepEqual(out.stats.overall, { averageRate: 66.78, passRate: 66.67, excellentRate: 22.22 });
  assert.deepEqual(out.stats.distribution.labels, ['不及格 (<60%)', '及格 (60–69%)', '中等 (70–79%)', '良好 (80–89%)', '优秀 (90–100%)']);
  assert.deepEqual(out.stats.distribution.counts, [3, 3, 0, 1, 2]);
  assert.equal(out.stats.distribution.total, 9);

  assert.deepEqual(out.students.map((s) => s.id), [1, 2, 3, 4]);
  const s1 = out.students[0];
  assert.deepEqual(s1.scores, { 1: 92, 2: 88, 3: 95 });
  assert.deepEqual(s1.totals, { total: 275, average: 91.67, rate: 91.67, averageRate: 91.67, enteredCount: 3, missingCount: 0, subjectCount: 3 });
  assert.equal(s1.rank, 1);
  const s4 = out.students[3];
  assert.deepEqual(s4.scores, {});
  assert.deepEqual(s4.totals, { total: 0, average: 0, rate: 0, averageRate: null, enteredCount: 0, missingCount: 3, subjectCount: 3 });
  assert.equal(s4.rank, 4);

  // ranking：包含基础字段 + totals + rank，无 scores；按总分降序
  assert.deepEqual(out.stats.ranking.map((r) => r.id), [1, 2, 3, 4]);
  assert.deepEqual(out.stats.ranking.map((r) => r.rank), [1, 2, 3, 4]);
  for (const roster of out.stats.ranking) {
    for (const key of ['id', 'studentNo', 'name', 'gender', 'className', 'groupName', 'notes', 'createdAt', 'updatedAt', 'totals', 'rank']) {
      assert.ok(key in roster, `ranking 缺少字段 ${key}`);
    }
    assert.equal('scores' in roster, false);
  }

  // personal：全量学生计算（不受 filters 影响）；计科2301 有 2 人
  assert.deepEqual(out.personal, { classRank: 1, gradeRank: 1, classSize: 2, gradeSize: 4 });
  const filteredFocus = runJson('compute', {
    snapshot: SNAP, filters: { className: '计科2302' }, sort: { by: 'default', order: '', subjectId: 0 }, focusStudentId: 1,
  });
  assert.deepEqual(filteredFocus.students.map((s) => s.id), [3, 4]);
  assert.deepEqual(filteredFocus.personal, { classRank: 1, gradeRank: 1, classSize: 2, gradeSize: 4 });
  assert.deepEqual(filteredFocus.stats.ranking.map((r) => r.rank), [1, 2], 'rank 基于过滤后集合');

  // 并列名次 1,2,2,4 与 subject 缺考排最后
  const tieSnap = {
    subjects: [{ id: 1, name: '数学', fullScore: 100, sortOrder: 1 }],
    students: [
      { id: 1, studentNo: 'A01', name: '甲' }, { id: 2, studentNo: 'A02', name: '乙' }, { id: 3, studentNo: 'A03', name: '丙' },
      { id: 4, studentNo: 'A04', name: '丁' },
    ],
    scores: [
      { studentId: 1, subjectId: 1, score: 90 }, { studentId: 2, subjectId: 1, score: 80 },
      { studentId: 3, subjectId: 1, score: 80 },
    ],
  };
  const tie = runJson('compute', { snapshot: tieSnap, filters: {}, sort: { by: 'default', order: '', subjectId: 0 }, focusStudentId: 0 });
  assert.deepEqual(tie.stats.ranking.map((r) => [r.id, r.rank]), [[1, 1], [2, 2], [3, 2], [4, 4]]);
  const tieSubject = runJson('compute', { snapshot: tieSnap, filters: {}, sort: { by: 'subject', order: 'asc', subjectId: 1 }, focusStudentId: 0 });
  assert.deepEqual(tieSubject.students.map((s) => s.id), [2, 3, 1, 4], 'subject 升序且缺考最后');
  assert.equal(tieSubject.personal, null);

  // 空集：率/平均为 null，计数 0，ranking=[]
  const empty = runJson('compute', { snapshot: SNAP_EMPTY, filters: {}, sort: {}, focusStudentId: 0 });
  assert.equal(empty.stats.studentCount, 0);
  assert.equal(empty.stats.completionRate, null);
  assert.deepEqual(empty.stats.overall, { averageRate: null, passRate: null, excellentRate: null });
  assert.deepEqual(empty.stats.ranking, []);
  assert.deepEqual(empty.students, []);
  assert.equal(empty.personal, null);
});

test('csv.export：BOM/引号/逗号/CRLF/内换行/空值', () => {
  const r = runJson('csv.export', {
    headers: ['学号', '姓名', '备注'],
    rows: [
      ['2023001', '张三', '含逗号,与"引号"'],
      ['2023002', '李四', '多行\r\n文本'],
      ['2023003', '王五', ''],
      ['2023004', '赵六', null],
      ['2023005', '钱七', 91.666],
    ],
    bom: true,
  });
  assert.equal(r.ok, true);
  assert.equal(
    r.csv,
    '\uFEFF学号,姓名,备注\r\n' +
      '2023001,张三,"含逗号,与""引号"""\r\n' +
      '2023002,李四,"多行\r\n文本"\r\n' +
      '2023003,王五,\r\n' +
      '2023004,赵六,\r\n' +
      '2023005,钱七,91.67\r\n'
  );
  const noBom = runJson('csv.export', { headers: ['A', 'B'], rows: [['1', 'x']], bom: false });
  assert.equal(noBom.csv, 'A,B\r\n1,x\r\n');
});

test('csv.students：引号/逗号/换行/空行/别名/缺列 null/逐行首错', () => {
  const csv =
    '\uFEFF学号,姓名,性别,班级,小组,备注\r\n' +
    '2023100,导入学生,女,导入班,1组,CSV 导入\r\n' +
    '2023101,,男,导入班,1组,缺少姓名\r\n' +
    '\r\n' +
    '2023102,"李,四",m,"引号""测试",1组,"多行\n备注"\r\n';
  const r = runJson('csv.students', { csv });
  assert.equal(r.ok, true);
  assert.deepEqual(r.columns, { studentNo: 0, name: 1, gender: 2, className: 3, groupName: 4, notes: 5 });
  assert.equal(r.total, 3);
  assert.equal(r.errorCount, 1);
  assert.equal(r.rows[0].line, 2);
  assert.deepEqual(r.rows[0].errors, []);
  assert.equal(r.rows[0].gender, '女');
  assert.equal(r.rows[1].line, 3);
  assert.equal(r.rows[1].name, '');
  assert.deepEqual(r.rows[1].errors, ['姓名不能为空']);
  assert.equal(r.rows[2].line, 4, '空行被忽略，行号为逻辑行号');
  assert.equal(r.rows[2].name, '李,四');
  assert.equal(r.rows[2].gender, '男', 'm 归一化为男');
  assert.equal(r.rows[2].className, '引号"测试');
  assert.equal(r.rows[2].notes, '多行\n备注');

  // 缺可选列 → null；Tab 分隔 + 别名
  const tab = runJson('csv.students', { csv: 'student_no\tName\tSex\tClass_Name\nA001\t张三\tF\t1班\n' });
  assert.equal(tab.ok, true);
  assert.deepEqual(tab.columns, { studentNo: 0, name: 1, gender: 2, className: 3 });
  assert.equal(tab.rows[0].gender, '女');
  assert.equal(tab.rows[0].groupName, null);
  assert.equal(tab.rows[0].notes, null);

  // 表头缺列 / 空 CSV / 超 5000 行
  for (const [badCsv, message] of [
    ['姓名,班级\n张三,计科2301\n', 'CSV 表头必须包含“学号”和“姓名”两列'],
    ['', 'CSV 表头必须包含“学号”和“姓名”两列'],
  ]) {
    const bad = runJson('csv.students', { csv: badCsv });
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 400);
    assert.equal(bad.message, message);
  }
  const tooMany = runJson('csv.students', { csv: '学号,姓名\r\n' + '2023001,张三\r\n'.repeat(5001) });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.message, '一次最多导入 5000 行');

  const onlyHeader = runJson('csv.students', { csv: '学号,姓名\r\n' });
  assert.equal(onlyHeader.ok, true);
  assert.deepEqual(onlyHeader.rows, []);
  assert.equal(onlyHeader.total, 0);
});

test('csv.scores：cells/subjects/errors/createdSubjects/skip/忽略列/上限', () => {
  const snapshot = {
    subjects: [
      { id: 1, name: '高等数学', fullScore: 100, sortOrder: 1 },
      { id: 2, name: '大学英语', fullScore: 100, sortOrder: 2 },
      { id: 3, name: '物理', fullScore: 88.5, sortOrder: 3 },
    ],
    students: [
      { id: 1, studentNo: '2023001', name: '张三' },
      { id: 2, studentNo: '2023002', name: '李四' },
    ],
    scores: [],
  };
  const csv =
    '学号,姓名,高等数学,新科目,物理,班级,总分\r\n' +
    '2023001,张三,90,88,80,计科2301,178\r\n' +
    '2023999,不存在,80,80,80,计科2301,160\r\n' +
    '2023002,李四,101,abc,90,计科2301,0\r\n' +
    ',空学号,80,80,80,,0\r\n';
  const r = runJson('csv.scores', { csv, snapshot, createSubjects: true });
  assert.equal(r.ok, true);
  assert.equal(r.studentNoIndex, 0);
  assert.equal(r.totalRows, 4);
  assert.equal(r.errorCount, 5);
  assert.deepEqual(r.createdSubjects, ['新科目']);
  assert.deepEqual(r.subjects, [
    { name: '高等数学', index: 2, fullScore: 100, existing: true, created: false, skip: false },
    { name: '新科目', index: 3, fullScore: 100, existing: false, created: true, skip: false },
    { name: '物理', index: 4, fullScore: 88.5, existing: true, created: false, skip: false },
  ]);
  assert.deepEqual(r.cells, [
    { line: 2, studentNo: '2023001', studentId: 1, subject: '高等数学', subjectIndex: 2, score: 90 },
    { line: 2, studentNo: '2023001', studentId: 1, subject: '新科目', subjectIndex: 3, score: 88 },
    { line: 2, studentNo: '2023001', studentId: 1, subject: '物理', subjectIndex: 4, score: 80 },
  ]);
  assert.deepEqual(r.errors, [
    { line: 3, message: '学号 2023999 不存在，请先导入学生' },
    { line: 4, subject: '高等数学', message: '成绩必须在 0 ~ 100 之间' },
    { line: 4, subject: '新科目', message: '“abc”不是有效成绩' },
    { line: 4, subject: '物理', message: '成绩必须在 0 ~ 88.5 之间' },
    { line: 5, message: '学号为空' },
  ]);

  // createSubjects:false → 科目 skip + line 1 错误；空单元格跳过；忽略 总分/排名/得分率(%) 等列
  const skip = runJson('csv.scores', {
    csv: '学号,高等数学,新科目,总分,平均分,得分率(%),排名,rank\r\n2023001,90,88,178,89,89,1,1\r\n2023002,,,0,0,0,2,2\r\n',
    snapshot,
    createSubjects: false,
  });
  assert.equal(skip.ok, true);
  assert.deepEqual(skip.createdSubjects, []);
  assert.deepEqual(skip.cells, [{ line: 2, studentNo: '2023001', studentId: 1, subject: '高等数学', subjectIndex: 1, score: 90 }]);
  assert.deepEqual(skip.errors, [{ line: 1, subject: '新科目', message: '科目不存在（未开启自动创建）' }]);
  assert.equal(skip.subjects[1].skip, true);
  assert.equal(skip.errorCount, 1);

  // 表头级错误
  const headerCases = [
    ['学号,数学,数学\n2023001,90,91\n', 'CSV 中存在重复列名：数学'],
    ['学号,姓名,总分\n2023001,张三,100\n', '未找到任何科目列'],
    ['姓名,数学\n张三,90\n', 'CSV 表头必须包含“学号”列'],
    ['学号,数学\n', 'CSV 至少需要表头和一行数据'],
    ['', 'CSV 至少需要表头和一行数据'],
  ];
  for (const [badCsv, message] of headerCases) {
    const bad = runJson('csv.scores', { csv: badCsv, snapshot, createSubjects: true });
    assert.equal(bad.ok, false, badCsv);
    assert.equal(bad.status, 400);
    assert.equal(bad.message, message);
  }
  const tooMany = runJson('csv.scores', { csv: '学号,高等数学\r\n' + '2023001,90\r\n'.repeat(5001), snapshot });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.message, '一次最多导入 5000 行');
});

test('UTF-8 中文/emoji 安全与 JSON 转义', () => {
  const created = mutate('student.create', { studentNo: 'U001', name: '张三😀', gender: '男', notes: ' 引号"反斜杠\\换行\n制表\t  ' });
  assert.equal(created.ok, true);
  assert.equal(created.data.name, '张三😀');
  assert.equal(created.data.notes, '引号"反斜杠\\换行\n制表', '字符串首尾 trim（含制表符/空格），内部引号/反斜杠/换行保留');
  // 原始 stdout 中中文原样输出（非 \u 转义）
  const raw = runCore('mutate', { op: 'student.create', targetId: 0, payload: { studentNo: 'U002', name: '李四' }, snapshot: SNAP_EMPTY });
  assert.ok(raw.stdout.includes('李四'), '中文应原样输出');
  assert.equal(JSON.parse(raw.stdout).data.name, '李四');
});

test('致命错误：未知命令 / 非法 JSON → 退出码 1 且无 JSON 输出；根非对象 → JSON 400', () => {
  const unknown = runCore('nope', {});
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stdout.trim(), '');
  assert.match(unknown.stderr, /unknown command/);

  const badJson = runCore('compute', '{not-json');
  assert.equal(badJson.status, 1);
  assert.equal(badJson.stdout.trim(), '');
  assert.match(badJson.stderr, /invalid JSON/);

  const nonObject = runCore('compute', '[]');
  assert.equal(nonObject.status, 0);
  const parsed = JSON.parse(nonObject.stdout);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.status, 400);
});
