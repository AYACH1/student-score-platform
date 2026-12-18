/* score-core: 内存数据模型（快照）与通用输出片段。 */
#ifndef SCORE_CORE_MODEL_H
#define SCORE_CORE_MODEL_H

#include "json.h"

typedef struct {
  int id;
  char *name;
  double fullScore;
  int sortOrder;
  char *createdAt;
  int origIndex;
} Subject;

typedef struct {
  int id;
  char *studentNo;
  char *name;
  char *gender;
  char *className;
  char *groupName;
  char *notes;
  char *createdAt;
  char *updatedAt;
  int origIndex;
} Student;

typedef struct {
  int studentId;
  int subjectId;
  double score;
} ScoreEntry;

typedef struct {
  Subject *subjects;
  int subjectCount;
  int subjectCap;
  Student *students;
  int studentCount;
  int studentCap;
  ScoreEntry *scores;
  int scoreCount;
  int scoreCap;
} Snapshot;

/* 从 JSON 快照对象加载；NULL/缺字段按空处理。subjects 按 sortOrder,id,原序 排序。 */
Snapshot *snapshot_load(const Json *root);
void snapshot_free(Snapshot *s);

Student *snapshot_find_student(const Snapshot *s, int id);
Subject *snapshot_find_subject(const Snapshot *s, int id);
int snapshot_max_student_id(const Snapshot *s);
int snapshot_max_subject_id(const Snapshot *s);
int snapshot_max_sort_order(const Snapshot *s);

/* (studentId, subjectId) → score 哈希表 */
typedef struct ScoreMap ScoreMap;
ScoreMap *scoremap_build(const Snapshot *s);
int scoremap_get(const ScoreMap *m, int studentId, int subjectId, double *out);
void scoremap_free(ScoreMap *m);

/* 输出：学生基础字段对象（含首尾花括号） */
void write_student_base(StrBuf *sb, const Student *st);
/* 输出：科目对象（含首尾花括号） */
void write_subject_base(StrBuf *sb, const Subject *sub);

#endif
