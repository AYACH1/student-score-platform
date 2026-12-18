/* score-core: 内存数据模型实现。 */
#include "model.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

/* ---------- 小工具 ---------- */

static char *dup_field_string(const Json *obj, const char *key) {
  const Json *v = json_obj_get(obj, key);
  if (!v) return xstrdup("");
  if (v->type == JSON_STRING) return xstrdup(v->str);
  if (v->type == JSON_NUMBER) {
    char buf[64];
    format_number(buf, sizeof(buf), v->num);
    return xstrdup(buf);
  }
  return xstrdup("");
}

static int field_int(const Json *obj, const char *key, int def) {
  const Json *v = json_obj_get(obj, key);
  if (!v) return def;
  if (v->type == JSON_NUMBER) {
    double d = v->num;
    if (isfinite(d) && d >= -2147483648.0 && d <= 2147483647.0) return (int)d;
    return def;
  }
  if (v->type == JSON_STRING) {
    double d;
    if (parse_number_strict(v->str, &d) && d >= -2147483648.0 && d <= 2147483647.0) return (int)d;
  }
  return def;
}

static int positive_id(const Json *v) {
  if (!v) return 0;
  double d;
  if (v->type == JSON_NUMBER) {
    d = v->num;
  } else if (v->type == JSON_STRING) {
    if (!parse_number_strict(v->str, &d)) return 0;
  } else {
    return 0;
  }
  if (!isfinite(d) || d < 1.0 || d > 2147483647.0 || floor(d) != d) return 0;
  return (int)d;
}

static int field_positive_id(const Json *obj, const char *key) {
  return positive_id(json_obj_get(obj, key));
}

static double field_number(const Json *obj, const char *key, double def) {
  const Json *v = json_obj_get(obj, key);
  if (!v) return def;
  if (v->type == JSON_NUMBER && isfinite(v->num)) return v->num;
  if (v->type == JSON_STRING) {
    double d;
    if (parse_number_strict(v->str, &d)) return d;
  }
  return def;
}

/* ---------- 快照加载 ---------- */

static int subject_cmp(const void *pa, const void *pb) {
  const Subject *a = (const Subject *)pa;
  const Subject *b = (const Subject *)pb;
  if (a->sortOrder != b->sortOrder) return a->sortOrder < b->sortOrder ? -1 : 1;
  if (a->id != b->id) return a->id < b->id ? -1 : 1;
  if (a->origIndex != b->origIndex) return a->origIndex < b->origIndex ? -1 : 1;
  return 0;
}

Snapshot *snapshot_load(const Json *root) {
  Snapshot *s = xcalloc(1, sizeof(Snapshot));
  if (!root || root->type != JSON_OBJECT) return s;

  const Json *js = json_obj_get(root, "subjects");
  if (js && js->type == JSON_ARRAY) {
    for (size_t i = 0; i < js->count; i++) {
      const Json *it = js->items[i];
      if (!it || it->type != JSON_OBJECT) continue;
      int id = field_positive_id(it, "id");
      if (id <= 0) continue;
      if (s->subjectCount == s->subjectCap) {
        s->subjectCap = s->subjectCap ? s->subjectCap * 2 : 8;
        s->subjects = xrealloc(s->subjects, (size_t)s->subjectCap * sizeof(Subject));
      }
      Subject *sub = &s->subjects[s->subjectCount];
      memset(sub, 0, sizeof(*sub));
      sub->id = id;
      sub->name = dup_field_string(it, "name");
      sub->fullScore = field_number(it, "fullScore", 0.0);
      sub->sortOrder = field_int(it, "sortOrder", 0);
      sub->createdAt = dup_field_string(it, "createdAt");
      sub->origIndex = s->subjectCount;
      s->subjectCount++;
    }
    if (s->subjectCount > 1) qsort(s->subjects, (size_t)s->subjectCount, sizeof(Subject), subject_cmp);
  }

  const Json *jst = json_obj_get(root, "students");
  if (jst && jst->type == JSON_ARRAY) {
    for (size_t i = 0; i < jst->count; i++) {
      const Json *it = jst->items[i];
      if (!it || it->type != JSON_OBJECT) continue;
      int id = field_positive_id(it, "id");
      if (id <= 0) continue;
      if (s->studentCount == s->studentCap) {
        s->studentCap = s->studentCap ? s->studentCap * 2 : 8;
        s->students = xrealloc(s->students, (size_t)s->studentCap * sizeof(Student));
      }
      Student *st = &s->students[s->studentCount];
      memset(st, 0, sizeof(*st));
      st->id = id;
      st->studentNo = dup_field_string(it, "studentNo");
      st->name = dup_field_string(it, "name");
      st->gender = dup_field_string(it, "gender");
      st->className = dup_field_string(it, "className");
      st->groupName = dup_field_string(it, "groupName");
      st->notes = dup_field_string(it, "notes");
      st->createdAt = dup_field_string(it, "createdAt");
      st->updatedAt = dup_field_string(it, "updatedAt");
      st->origIndex = s->studentCount;
      s->studentCount++;
    }
  }

  const Json *jsc = json_obj_get(root, "scores");
  if (jsc && jsc->type == JSON_ARRAY) {
    for (size_t i = 0; i < jsc->count; i++) {
      const Json *it = jsc->items[i];
      if (!it || it->type != JSON_OBJECT) continue;
      int sid = field_positive_id(it, "studentId");
      int subid = field_positive_id(it, "subjectId");
      if (sid <= 0 || subid <= 0) continue;
      const Json *sv = json_obj_get(it, "score");
      double val;
      if (sv && sv->type == JSON_NUMBER && isfinite(sv->num)) {
        val = sv->num;
      } else if (sv && sv->type == JSON_STRING && parse_number_strict(sv->str, &val)) {
        /* 容忍快照中以字符串给出的成绩 */
      } else {
        continue;
      }
      if (s->scoreCount == s->scoreCap) {
        s->scoreCap = s->scoreCap ? s->scoreCap * 2 : 16;
        s->scores = xrealloc(s->scores, (size_t)s->scoreCap * sizeof(ScoreEntry));
      }
      ScoreEntry *e = &s->scores[s->scoreCount++];
      e->studentId = sid;
      e->subjectId = subid;
      e->score = val;
    }
  }

  return s;
}

void snapshot_free(Snapshot *s) {
  if (!s) return;
  for (int i = 0; i < s->subjectCount; i++) {
    free(s->subjects[i].name);
    free(s->subjects[i].createdAt);
  }
  free(s->subjects);
  for (int i = 0; i < s->studentCount; i++) {
    free(s->students[i].studentNo);
    free(s->students[i].name);
    free(s->students[i].gender);
    free(s->students[i].className);
    free(s->students[i].groupName);
    free(s->students[i].notes);
    free(s->students[i].createdAt);
    free(s->students[i].updatedAt);
  }
  free(s->students);
  free(s->scores);
  free(s);
}

Student *snapshot_find_student(const Snapshot *s, int id) {
  if (!s) return NULL;
  for (int i = 0; i < s->studentCount; i++) {
    if (s->students[i].id == id) return &s->students[i];
  }
  return NULL;
}

Subject *snapshot_find_subject(const Snapshot *s, int id) {
  if (!s) return NULL;
  for (int i = 0; i < s->subjectCount; i++) {
    if (s->subjects[i].id == id) return &s->subjects[i];
  }
  return NULL;
}

int snapshot_max_student_id(const Snapshot *s) {
  int m = 0;
  if (!s) return 0;
  for (int i = 0; i < s->studentCount; i++) {
    if (s->students[i].id > m) m = s->students[i].id;
  }
  return m;
}

int snapshot_max_subject_id(const Snapshot *s) {
  int m = 0;
  if (!s) return 0;
  for (int i = 0; i < s->subjectCount; i++) {
    if (s->subjects[i].id > m) m = s->subjects[i].id;
  }
  return m;
}

int snapshot_max_sort_order(const Snapshot *s) {
  int m = 0;
  if (!s) return 0;
  for (int i = 0; i < s->subjectCount; i++) {
    if (s->subjects[i].sortOrder > m) m = s->subjects[i].sortOrder;
  }
  return m;
}

/* ---------- ScoreMap ---------- */

typedef struct {
  unsigned long long key;
  double value;
  int used;
} ScoreSlot;

struct ScoreMap {
  ScoreSlot *slots;
  size_t cap;
  size_t count;
};

static unsigned long long mix64(unsigned long long x) {
  x += 0x9E3779B97F4A7C15ULL;
  x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ULL;
  x = (x ^ (x >> 27)) * 0x94D049BB133111EBULL;
  return x ^ (x >> 31);
}

static unsigned long long score_key(int studentId, int subjectId) {
  return ((unsigned long long)(unsigned int)studentId << 32) | (unsigned long long)(unsigned int)subjectId;
}

static void scoremap_put(ScoreMap *m, int studentId, int subjectId, double value) {
  unsigned long long k = score_key(studentId, subjectId);
  size_t mask = m->cap - 1;
  size_t idx = (size_t)(mix64(k) & mask);
  for (;;) {
    if (!m->slots[idx].used) {
      m->slots[idx].used = 1;
      m->slots[idx].key = k;
      m->slots[idx].value = value;
      m->count++;
      return;
    }
    if (m->slots[idx].key == k) {
      m->slots[idx].value = value;
      return;
    }
    idx = (idx + 1) & mask;
  }
}

ScoreMap *scoremap_build(const Snapshot *s) {
  ScoreMap *m = xcalloc(1, sizeof(ScoreMap));
  size_t cap = 16;
  size_t expected = s ? (size_t)s->scoreCount : 0;
  while (cap < expected * 2 + 16) cap *= 2;
  m->slots = xcalloc(cap, sizeof(ScoreSlot));
  m->cap = cap;
  m->count = 0;
  if (s) {
    for (int i = 0; i < s->scoreCount; i++) {
      scoremap_put(m, s->scores[i].studentId, s->scores[i].subjectId, s->scores[i].score);
    }
  }
  return m;
}

int scoremap_get(const ScoreMap *m, int studentId, int subjectId, double *out) {
  if (!m) return 0;
  unsigned long long k = score_key(studentId, subjectId);
  size_t mask = m->cap - 1;
  size_t idx = (size_t)(mix64(k) & mask);
  for (;;) {
    if (!m->slots[idx].used) return 0;
    if (m->slots[idx].key == k) {
      if (out) *out = m->slots[idx].value;
      return 1;
    }
    idx = (idx + 1) & mask;
  }
}

void scoremap_free(ScoreMap *m) {
  if (!m) return;
  free(m->slots);
  free(m);
}

/* ---------- 输出片段 ---------- */

void write_student_base(StrBuf *sb, const Student *st) {
  sb_puts(sb, "{\"id\":");
  json_write_int(sb, st->id);
  sb_puts(sb, ",\"studentNo\":");
  json_write_string(sb, st->studentNo);
  sb_puts(sb, ",\"name\":");
  json_write_string(sb, st->name);
  sb_puts(sb, ",\"gender\":");
  json_write_string(sb, st->gender);
  sb_puts(sb, ",\"className\":");
  json_write_string(sb, st->className);
  sb_puts(sb, ",\"groupName\":");
  json_write_string(sb, st->groupName);
  sb_puts(sb, ",\"notes\":");
  json_write_string(sb, st->notes);
  sb_puts(sb, ",\"createdAt\":");
  json_write_string(sb, st->createdAt);
  sb_puts(sb, ",\"updatedAt\":");
  json_write_string(sb, st->updatedAt);
  sb_putc(sb, '}');
}

void write_subject_base(StrBuf *sb, const Subject *sub) {
  sb_puts(sb, "{\"id\":");
  json_write_int(sb, sub->id);
  sb_puts(sb, ",\"name\":");
  json_write_string(sb, sub->name);
  sb_puts(sb, ",\"fullScore\":");
  json_write_number(sb, sub->fullScore);
  sb_puts(sb, ",\"sortOrder\":");
  json_write_int(sb, sub->sortOrder);
  sb_puts(sb, ",\"createdAt\":");
  json_write_string(sb, sub->createdAt);
  sb_putc(sb, '}');
}
