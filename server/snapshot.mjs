/** SQLite → C 核心快照；仅做字段映射，业务计算在 C 核心完成。 */

export function mapStudentRow(row) {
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

export function mapSubjectRow(row) {
  return {
    id: row.id,
    name: row.name,
    fullScore: row.full_score,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

export function buildSnapshot(db) {
  const subjects = db
    .prepare('SELECT * FROM subjects ORDER BY sort_order ASC, id ASC')
    .all()
    .map(mapSubjectRow);
  const students = db.prepare('SELECT * FROM students ORDER BY id ASC').all().map(mapStudentRow);
  const scores = db
    .prepare('SELECT student_id, subject_id, score FROM scores')
    .all()
    .map((row) => ({ studentId: row.student_id, subjectId: row.subject_id, score: row.score }));
  return { subjects, students, scores };
}

export function scoreMapOf(snapshot) {
  const map = new Map();
  for (const row of snapshot.scores || []) {
    map.set(`${row.studentId}:${row.subjectId}`, row.score);
  }
  return map;
}

/** 去掉 C 核心附带的派生字段，仅保留学生档案字段（对应 withScores=0）。 */
export function baseStudent(student) {
  return {
    id: student.id,
    studentNo: student.studentNo,
    name: student.name,
    gender: student.gender,
    className: student.className,
    groupName: student.groupName,
    notes: student.notes,
    createdAt: student.createdAt,
    updatedAt: student.updatedAt,
  };
}
