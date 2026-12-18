/**
 * C 核心 ↔ Node 参考实现（server/stats.mjs、server/csv.mjs、server/snapshot.mjs）一致性对照。
 * 运行：node core/tests/parity.mjs
 *
 * 覆盖：demo 数据全量统计/排名/科目/班级/小组/个人视角、过滤、默认排序、总分/单科排序、
 *       搜索结果、CSV 引号/逗号解析与导出。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../server/db.mjs';
import { buildSnapshot, scoreMapOf } from '../../server/snapshot.mjs';
import { computeStats, fetchStudents, fetchSubjects, personalRanking } from '../../server/stats.mjs';
import { parseCsv, toCsv } from '../../server/csv.mjs';
import { runJson } from './run-core.mjs';

const dataDir = mkdtempSync(path.join(tmpdir(), 'score-core-parity-'));
const db = openDatabase(dataDir, { backups: false });
let checks = 0;
function ok(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok ${checks} - ${label}`);
}

function subjectShape(s) {
  return {
    id: s.id,
    name: s.name,
    fullScore: s.fullScore,
    count: s.count,
    average: s.average,
    averageRate: s.averageRate,
    passRate: s.passRate,
    excellentRate: s.excellentRate,
    max: s.max,
    min: s.min,
  };
}
function rankShape(r) {
  return {
    id: r.id,
    studentNo: r.studentNo,
    name: r.name,
    gender: r.gender,
    className: r.className,
    groupName: r.groupName,
    rank: r.rank,
    enteredCount: r.totals.enteredCount,
    missingCount: r.totals.missingCount,
    total: r.totals.total,
    average: r.totals.average,
    rate: r.totals.rate,
    averageRate: r.totals.averageRate,
    subjectCount: r.totals.subjectCount,
  };
}

try {
  const snapshot = buildSnapshot(db);
  const scoreMap = scoreMapOf(snapshot);

  // 1) 全量统计与 JS computeStats 逐字段对照
  {
    const js = computeStats(db, {});
    const c = runJson('compute', {
      snapshot,
      filters: { className: '', groupName: '', search: '' },
      sort: { by: 'default', order: '', subjectId: 0 },
      focusStudentId: 0,
    });
    ok('compute:studentCount/subjectCount/scoreCount/expectedScoreCount/completionRate', () => {
      assert.equal(c.stats.studentCount, js.studentCount);
      assert.equal(c.stats.subjectCount, js.subjectCount);
      assert.equal(c.stats.scoreCount, js.scoreCount);
      assert.equal(c.stats.expectedScoreCount, js.expectedScoreCount);
      assert.equal(c.stats.completionRate, js.completionRate);
    });
    ok('compute:thresholds/overall/distribution', () => {
      assert.deepEqual(c.stats.thresholds, js.thresholds);
      assert.deepEqual(c.stats.overall, js.overall);
      assert.deepEqual(c.stats.distribution, js.distribution);
    });
    ok('compute:subjects（含 sortOrder 顺序、平均/得分率/及格率/优秀率/max/min）', () => {
      assert.deepEqual(c.stats.subjects.map(subjectShape), js.subjects.map(subjectShape));
    });
    ok('compute:classes/groups（含未分班/未分组归并）', () => {
      assert.deepEqual(c.stats.classes, js.classes);
      assert.deepEqual(c.stats.groups, js.groups);
    });
    ok('compute:ranking（总分降序、竞赛排名、totals）', () => {
      assert.deepEqual(c.stats.ranking.map(rankShape), js.ranking.map(rankShape));
    });

    // 2) 默认排序 students 与 fetchStudents(db) 一致（班级→学号，空班级最后）
    const jsStudents = fetchStudents(db, {});
    ok('compute:students 默认排序与 fetchStudents 一致', () => {
      assert.deepEqual(c.students.map((s) => s.id), jsStudents.map((s) => s.id));
      assert.deepEqual(c.students.map((s) => s.studentNo), jsStudents.map((s) => s.studentNo));
    });
    ok('compute:students 字段/scores/totals/rank 完整', () => {
      for (const s of c.students) {
        const base = jsStudents.find((x) => x.id === s.id);
        assert.deepEqual(
          {
            id: s.id,
            studentNo: s.studentNo,
            name: s.name,
            gender: s.gender,
            className: s.className,
            groupName: s.groupName,
            notes: s.notes,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
          },
          base
        );
        const expectedScores = {};
        for (const subject of snapshot.subjects) {
          const v = scoreMap.get(`${s.id}:${subject.id}`);
          if (v != null) expectedScores[subject.id] = v;
        }
        assert.deepEqual(s.scores, expectedScores);
        const expectedRank = js.ranking.find((r) => r.id === s.id);
        assert.deepEqual(rankShape(s), rankShape(expectedRank));
      }
    });
    const jsPersonal = personalRanking(db, 1);
    ok('compute:personal 与 personalRanking 一致（focusStudentId=1）', () => {
      const c2 = runJson('compute', {
        snapshot,
        filters: { className: '', groupName: '', search: '' },
        sort: { by: 'default', order: '', subjectId: 0 },
        focusStudentId: 1,
      });
      assert.equal(c2.personal.classRank, jsPersonal.classRank);
      assert.equal(c2.personal.gradeRank, jsPersonal.gradeRank);
      assert.equal(c2.personal.classSize, jsPersonal.classSize);
      assert.equal(c2.personal.gradeSize, jsPersonal.gradeSize);
    });
  }

  // 3) 过滤（班级/小组）与 JS computeStats 一致
  for (const filters of [{ className: '计科2301' }, { className: '计科2301', groupName: '1组' }, { groupName: '2组' }]) {
    const js = computeStats(db, filters);
    const c = runJson('compute', {
      snapshot,
      filters: { className: filters.className || '', groupName: filters.groupName || '', search: '' },
      sort: { by: 'default', order: '', subjectId: 0 },
      focusStudentId: 0,
    });
    ok(`compute:过滤 ${JSON.stringify(filters)} 统计与 JS 一致`, () => {
      assert.equal(c.stats.studentCount, js.studentCount);
      assert.equal(c.stats.scoreCount, js.scoreCount);
      assert.deepEqual(c.stats.overall, js.overall);
      assert.deepEqual(c.stats.distribution, js.distribution);
      assert.deepEqual(c.stats.subjects.map(subjectShape), js.subjects.map(subjectShape));
      assert.deepEqual(c.stats.classes, js.classes);
      assert.deepEqual(c.stats.groups, js.groups);
      assert.deepEqual(c.stats.ranking.map(rankShape), js.ranking.map(rankShape));
      assert.deepEqual(c.stats.filters, { className: filters.className || '', groupName: filters.groupName || '' });
    });
  }

  // 4) 排序：total desc、subject desc、subject asc、studentNo、name
  {
    const cTotal = runJson('compute', {
      snapshot,
      filters: {},
      sort: { by: 'total', order: 'desc', subjectId: 0 },
      focusStudentId: 0,
    });
    ok('排序 total desc：总分不增 + 学号 tie-break，rank 与 ranking 一致', () => {
      for (let i = 1; i < cTotal.students.length; i += 1) {
        const a = cTotal.students[i - 1];
        const b = cTotal.students[i];
        assert.ok(a.totals.total > b.totals.total || (a.totals.total === b.totals.total && a.studentNo < b.studentNo));
      }
      assert.equal(cTotal.students[0].studentNo, '2023006');
      assert.deepEqual(
        cTotal.students.map((s) => s.rank),
        cTotal.students.map((s) => cTotal.stats.ranking.find((r) => r.id === s.id).rank)
      );
      // 与 JS 排名顺序一致
      const js = computeStats(db, {});
      assert.deepEqual(cTotal.students.map((s) => s.id), js.ranking.map((r) => r.id));
    });

    const math = fetchSubjects(db).find((s) => s.name === '高等数学');
    const cSub = runJson('compute', {
      snapshot,
      filters: {},
      sort: { by: 'subject', order: 'desc', subjectId: math.id },
      focusStudentId: 0,
    });
    ok('排序 subject desc：单科分降序、缺考最后', () => {
      const values = cSub.students.map((s) => s.scores[String(math.id)]);
      const present = values.filter((v) => v != null);
      for (let i = 1; i < present.length; i += 1) assert.ok(present[i - 1] >= present[i]);
      const firstMissing = values.findIndex((v) => v == null);
      if (firstMissing >= 0) assert.ok(values.slice(firstMissing).every((v) => v == null));
      assert.equal(cSub.students[0].studentNo, '2023006');
    });

    // 缺考排最后：用 2023005（有成绩）与临时快照中无成绩学生验证
    const snapMissing = JSON.parse(JSON.stringify(snapshot));
    snapMissing.students.push({
      id: 999,
      studentNo: '9999999',
      name: '缺考同学',
      gender: '男',
      className: '计科2301',
      groupName: '1组',
      notes: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const cSubMissing = runJson('compute', {
      snapshot: snapMissing,
      filters: {},
      sort: { by: 'subject', order: 'desc', subjectId: math.id },
      focusStudentId: 0,
    });
    ok('排序 subject desc：无成绩学生永远排最后', () => {
      assert.equal(cSubMissing.students[cSubMissing.students.length - 1].studentNo, '9999999');
    });

    const cNo = runJson('compute', {
      snapshot,
      filters: {},
      sort: { by: 'studentNo', order: 'asc', subjectId: 0 },
      focusStudentId: 0,
    });
    ok('排序 studentNo asc 与 JS fetchStudents 学号序列一致', () => {
      const js = fetchStudents(db, {});
      assert.deepEqual(cNo.students.map((s) => s.studentNo), js.map((s) => s.studentNo));
    });
  }

  // 5) 搜索（学号/姓名/班级/小组，大小写不敏感；特殊字符 % _ 按字面匹配）
  for (const search of ['张三', '2023001', '软工2301', '1组', 'zhang', 'zzz-none']) {
    ok(`搜索 "${search}" 与 fetchStudents(search) 一致`, () => {
      const js = fetchStudents(db, { search });
      const c = runJson('compute', {
        snapshot,
        filters: { className: '', groupName: '', search },
        sort: { by: 'default', order: '', subjectId: 0 },
        focusStudentId: 0,
      });
      assert.deepEqual(c.students.map((s) => s.id), js.map((s) => s.id));
    });
  }
  {
    const jsPct = fetchStudents(db, { search: '%' });
    const cPct = runJson('compute', {
      snapshot,
      filters: { search: '%' },
      sort: { by: 'default', order: '', subjectId: 0 },
      focusStudentId: 0,
    });
    ok('搜索 "%" 按字面匹配（不当作 LIKE 通配符）', () => {
      assert.deepEqual(cPct.students.map((s) => s.id), jsPct.map((s) => s.id));
    });
  }

  // 6) CSV 导出与 server/csv.mjs 的 toCsv 一致（引号/逗号/换行/空值/BOM）
  {
    const headers = ['学号', '姓名', '备注'];
    const rows = [
      ['2023001', '张三', '含逗号,与"引号"'],
      ['2023002', '李四', '多行\r\n文本'],
      ['2023003', '王五', ''],
      ['2023004', '赵六', null],
    ];
    const c = runJson('csv.export', { headers, rows, bom: true });
    ok('csv.export 与 toCsv 完全一致（BOM/引号/逗号/CRLF）', () => {
      assert.equal(c.csv, toCsv([headers, ...rows]));
      assert.ok(c.csv.startsWith('\uFEFF'));
    });
    const c2 = runJson('csv.export', { headers, rows, bom: false });
    ok('csv.export bom:false 与 toCsv({bom:false}) 一致', () => {
      assert.equal(c2.csv, toCsv([headers, ...rows], { bom: false }));
    });
  }

  // 7) CSV 解析：C 与 server/csv.mjs parseCsv 对复杂输入一致（引号/逗号/内换行/空行/Tab/CRLF）
  {
    const samples = [
      '学号,姓名,性别,班级,小组,备注\r\n2023100,导入学生,女,导入班,1组,CSV 导入\r\n2023101,,男,导入班,1组,缺少姓名\r\n\r\n2023102,"李,四",m,"引号""测试",1组,"多行\n备注"\r\n',
      'no\tname\tsex\tclass\tgroup\tnotes\nA001\t张三\tF\t1班\t2组\tx\n',
      '学号,姓名\n"a""b",c\n',
      '学号,姓名\n\n\n2023001,张三\n',
    ];
    for (const csv of samples) {
      const jsRows = parseCsv(csv);
      const c = runJson('csv.students', { csv });
      // 仅在表头可识别时对比（缺学号/姓名列会被 C 直接 400）
      if (!c.ok) continue;
      ok(`csv.students 解析与 parseCsv 一致（${jsRows.length} 行，${JSON.stringify(csv.slice(0, 14))}…）`, () => {
        assert.equal(c.rows.length, jsRows.length - 1);
        for (let i = 1; i < jsRows.length; i += 1) {
          const r = c.rows[i - 1];
          assert.equal(r.line, i + 1);
          // 逐个已知列对比 trim 后文本（不存在的列 → null）
          const cols = c.columns;
          for (const [key, idx] of Object.entries(cols)) {
            let expected = (jsRows[i][idx] ?? '').trim();
            if (key === 'gender') {
              // C 侧按协议归一化合法性别：m/male→男、f/female→女、空串保留
              const g = expected.toLowerCase();
              if (g === 'm' || g === 'male') expected = '男';
              else if (g === 'f' || g === 'female') expected = '女';
            }
            assert.equal(r[key], expected, `row ${i} ${key}`);
          }
        }
      });
    }
    // 引号/逗号/换行的精确语义（与 parseCsv 同输入）
    const tricky = '学号,姓名,备注\r\n"2023001","李,四","a""b\nc"\r\n';
    const jsRows = parseCsv(tricky);
    const c = runJson('csv.students', { csv: tricky });
    ok('csv.students 引号内逗号/双引号/换行与 parseCsv 一致', () => {
      assert.equal(c.rows[0].studentNo, jsRows[1][0]);
      assert.equal(c.rows[0].name, jsRows[1][1]);
      assert.equal(c.rows[0].notes, jsRows[1][2]);
    });
  }

  console.log(`\nPARITY OK: ${checks} checks passed (C core vs Node reference)`);
} finally {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  rmSync(dataDir, { recursive: true, force: true });
}
