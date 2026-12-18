/** 数据读取与统计计算。 */

export const PASS_RATE = 60;
export const EXCELLENT_RATE = 90;

export function round(value, digits = 2) {
  if (value == null || Number.isNaN(value)) return null;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function mapSubject(row) {
  return { id: row.id, name: row.name, fullScore: row.full_score, sortOrder: row.sort_order };
}

export function mapStudent(row) {
  return {
    id: row.id,
    studentNo: row.student_no,
    name: row.name,
    gender: row.gender,
    className: row.class_name,
    groupName: row.group_name,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function fetchSubjects(db) {
  return db
    .prepare('SELECT * FROM subjects ORDER BY sort_order ASC, id ASC')
    .all()
    .map(mapSubject);
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function fetchStudents(db, { className = '', groupName = '', search = '', studentId = null } = {}) {
  const where = [];
  const params = [];
  if (studentId != null) {
    where.push('id = ?');
    params.push(Number(studentId));
  }
  if (className) {
    where.push('class_name = ?');
    params.push(String(className));
  }
  if (groupName) {
    where.push('group_name = ?');
    params.push(String(groupName));
  }
  if (search) {
    const like = `%${escapeLike(search)}%`;
    where.push("(student_no LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR class_name LIKE ? ESCAPE '\\' OR group_name LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  const sql = `SELECT * FROM students ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY CASE WHEN class_name = '' THEN 1 ELSE 0 END, class_name COLLATE NOCASE, student_no COLLATE NOCASE`;
  return db.prepare(sql).all(...params).map(mapStudent);
}

export function fetchScoreRows(db) {
  return db.prepare('SELECT student_id, subject_id, score FROM scores').all();
}

export function loadScoreMap(db) {
  const map = new Map();
  for (const row of fetchScoreRows(db)) {
    map.set(`${row.student_id}:${row.subject_id}`, row.score);
  }
  return map;
}

export function computeTotals(subjects, scoreMap, studentId) {
  let total = 0;
  let enteredCount = 0;
  let sumFull = 0;
  let enteredRateSum = 0;
  for (const subject of subjects) {
    sumFull += subject.fullScore;
    const value = scoreMap.get(`${studentId}:${subject.id}`);
    if (value != null) {
      total += value;
      enteredCount += 1;
      enteredRateSum += subject.fullScore > 0 ? (value / subject.fullScore) * 100 : 0;
    }
  }
  const subjectCount = subjects.length;
  const average = subjectCount > 0 ? total / subjectCount : null;
  const rate = sumFull > 0 ? (total / sumFull) * 100 : null;
  const averageRate = enteredCount > 0 ? enteredRateSum / enteredCount : null;
  return {
    total: round(total),
    average: round(average),
    rate: round(rate),
    averageRate: round(averageRate),
    enteredCount,
    missingCount: subjectCount - enteredCount,
    subjectCount,
  };
}

function cellStats(values, fullScore) {
  if (!values.length) {
    return {
      count: 0,
      average: null,
      averageRate: null,
      passRate: null,
      excellentRate: null,
      max: null,
      min: null,
    };
  }
  let sum = 0;
  let rateSum = 0;
  let pass = 0;
  let excellent = 0;
  let max = -Infinity;
  let min = Infinity;
  for (const value of values) {
    sum += value;
    const rate = fullScore > 0 ? (value / fullScore) * 100 : 0;
    rateSum += rate;
    if (rate >= PASS_RATE) pass += 1;
    if (rate >= EXCELLENT_RATE) excellent += 1;
    if (value > max) max = value;
    if (value < min) min = value;
  }
  return {
    count: values.length,
    average: round(sum / values.length),
    averageRate: round(rateSum / values.length),
    passRate: round((pass / values.length) * 100),
    excellentRate: round((excellent / values.length) * 100),
    max: round(max),
    min: round(min),
  };
}

function bucketOf(rate) {
  if (rate < 60) return 0;
  if (rate < 70) return 1;
  if (rate < 80) return 2;
  if (rate < 90) return 3;
  return 4;
}

const DISTRIBUTION_LABELS = ['不及格 (<60%)', '及格 (60–69%)', '中等 (70–79%)', '良好 (80–89%)', '优秀 (90–100%)'];

export function computeStats(db, { className = '', groupName = '' } = {}) {
  const subjects = fetchSubjects(db);
  const students = fetchStudents(db, { className, groupName });
  const scoreMap = loadScoreMap(db);

  const rankings = students.map((student) => ({
    ...student,
    totals: computeTotals(subjects, scoreMap, student.id),
  }));
  rankings.sort((a, b) => {
    const diff = (b.totals.total ?? 0) - (a.totals.total ?? 0);
    if (diff !== 0) return diff;
    return String(a.studentNo).localeCompare(String(b.studentNo), 'zh-CN', { numeric: true });
  });
  let previousTotal = null;
  let previousRank = 0;
  rankings.forEach((student, index) => {
    const total = student.totals.total ?? 0;
    if (previousTotal === null || total !== previousTotal) {
      previousRank = index + 1;
      previousTotal = total;
    }
    student.rank = previousRank;
  });

  const allCellRates = [];
  const distribution = [0, 0, 0, 0, 0];
  const byClass = new Map();
  const byGroup = new Map();
  const bySubject = new Map(subjects.map((s) => [s.id, { values: [], subject: s }]));

  const pushSummary = (map, key) => {
    if (!map.has(key)) map.set(key, { cellRates: [], studentCount: 0 });
    return map.get(key);
  };

  for (const student of students) {
    const classEntry = pushSummary(byClass, student.className || '未分班');
    const groupEntry = pushSummary(byGroup, student.groupName || '未分组');
    classEntry.studentCount += 1;
    groupEntry.studentCount += 1;
    for (const subject of subjects) {
      const value = scoreMap.get(`${student.id}:${subject.id}`);
      if (value == null) continue;
      const rate = subject.fullScore > 0 ? (value / subject.fullScore) * 100 : 0;
      allCellRates.push(rate);
      distribution[bucketOf(rate)] += 1;
      classEntry.cellRates.push(rate);
      groupEntry.cellRates.push(rate);
      const subjectEntry = bySubject.get(subject.id);
      if (subjectEntry) subjectEntry.values.push(value);
    }
  }

  const cells = allCellRates.length;
  const passCells = allCellRates.filter((r) => r >= PASS_RATE).length;
  const excellentCells = allCellRates.filter((r) => r >= EXCELLENT_RATE).length;
  const averageRate = cells ? allCellRates.reduce((a, b) => a + b, 0) / cells : null;
  const expectedCells = students.length * subjects.length;

  const summarize = (map, keyName, fallbackName) =>
    Array.from(map.entries())
      .map(([name, entry]) => {
        const n = entry.cellRates.length;
        return {
          [keyName]: name || fallbackName,
          studentCount: entry.studentCount,
          scoreCount: n,
          averageRate: n ? round(entry.cellRates.reduce((a, b) => a + b, 0) / n) : null,
          passRate: n ? round((entry.cellRates.filter((r) => r >= PASS_RATE).length / n) * 100) : null,
          excellentRate: n ? round((entry.cellRates.filter((r) => r >= EXCELLENT_RATE).length / n) * 100) : null,
        };
      })
      .sort((a, b) => String(a[keyName]).localeCompare(String(b[keyName]), 'zh-CN', { numeric: true }));

  return {
    filters: { className, groupName },
    thresholds: { pass: PASS_RATE, excellent: EXCELLENT_RATE },
    studentCount: students.length,
    subjectCount: subjects.length,
    scoreCount: cells,
    expectedScoreCount: expectedCells,
    completionRate: expectedCells ? round((cells / expectedCells) * 100) : null,
    overall: {
      averageRate: round(averageRate),
      passRate: cells ? round((passCells / cells) * 100) : null,
      excellentRate: cells ? round((excellentCells / cells) * 100) : null,
    },
    distribution: {
      labels: DISTRIBUTION_LABELS,
      counts: distribution,
      total: cells,
    },
    subjects: subjects.map((subject) => {
      const entry = bySubject.get(subject.id);
      return {
        id: subject.id,
        name: subject.name,
        fullScore: subject.fullScore,
        ...cellStats(entry?.values ?? [], subject.fullScore),
      };
    }),
    classes: summarize(byClass, 'className', '未分班'),
    groups: summarize(byGroup, 'groupName', '未分组'),
    ranking: rankings,
    subjectsList: subjects,
  };
}

/** 学生本人视角：只返回自己的信息，附带班级/全体排名。 */
export function personalRanking(db, studentId) {
  const subjects = fetchSubjects(db);
  const scoreMap = loadScoreMap(db);
  const all = fetchStudents(db).map((s) => ({ ...s, totals: computeTotals(subjects, scoreMap, s.id) }));
  const target = all.find((s) => s.id === studentId);
  if (!target) return { classRank: null, gradeRank: null, classSize: 0, gradeSize: all.length };
  const rankIn = (list) => {
    const sorted = [...list].sort((a, b) => (b.totals.total ?? 0) - (a.totals.total ?? 0));
    const key = target.totals.total ?? 0;
    let rank = 1;
    for (const s of sorted) {
      if ((s.totals.total ?? 0) > key) rank += 1;
    }
    return rank;
  };
  const sameClass = target.className ? all.filter((s) => s.className === target.className) : all;
  return {
    classRank: rankIn(sameClass),
    gradeRank: rankIn(all),
    classSize: sameClass.length,
    gradeSize: all.length,
  };
}
