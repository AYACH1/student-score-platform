/* score-core: mutate 命令实现。 */
#include "crud.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "model.h"
#include "util.h"

typedef struct {
  int failed;
  int status;
  char field[40];
  char message[512];
} Err;

static void err_reset(Err *e) {
  memset(e, 0, sizeof(*e));
}

static void set_err(Err *e, int status, const char *field, const char *fmt, ...) {
  if (!e || e->failed) return;
  e->failed = 1;
  e->status = status;
  if (field) {
    snprintf(e->field, sizeof(e->field), "%s", field);
  } else {
    e->field[0] = '\0';
  }
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(e->message, sizeof(e->message), fmt, ap);
  va_end(ap);
}

static char *make_error_json(const Err *e) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"ok\":false,\"status\":");
  json_write_int(&sb, e->status);
  sb_puts(&sb, ",\"message\":");
  json_write_string(&sb, e->message);
  if (e->field[0]) {
    sb_puts(&sb, ",\"field\":");
    json_write_string(&sb, e->field);
  }
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

static char *error_json(int status, const char *field, const char *fmt, ...) {
  Err e;
  err_reset(&e);
  e.failed = 1;
  e.status = status;
  if (field) snprintf(e.field, sizeof(e.field), "%s", field);
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(e.message, sizeof(e.message), fmt, ap);
  va_end(ap);
  return make_error_json(&e);
}

static char *make_success_json(const char *op, const char *dataJson, const char *resultJson) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"ok\":true,\"op\":");
  json_write_string(&sb, op);
  sb_puts(&sb, ",\"data\":");
  sb_puts(&sb, dataJson ? dataJson : "{}");
  sb_puts(&sb, ",\"result\":");
  sb_puts(&sb, resultJson ? resultJson : "{}");
  sb_puts(&sb, ",\"core\":{\"name\":\"score-core\",\"version\":\"1.0.0\",\"language\":\"C11\"}}");
  return sb_detach(&sb);
}

/* ---------- 通用字段解析 ---------- */

static const Json *payload_field(const Json *payload, const char *key) {
  if (!payload || payload->type != JSON_OBJECT) return NULL;
  return json_obj_get(payload, key);
}

static int is_missing_or_null(const Json *v) {
  return v == NULL || v->type == JSON_NULL;
}

/* 文本字段：create 缺失/null 视为 ""；update 缺失/null 保留原值；显式 "" 清空。 */
static int get_text_field(const Json *payload, const char *key, const char *label, int required, int maxLen,
                          int isUpdate, const char *existing, char **out, Err *err) {
  const Json *v = payload_field(payload, key);
  if (is_missing_or_null(v)) {
    if (isUpdate) {
      *out = xstrdup(existing ? existing : "");
      return 1;
    }
    if (required) {
      set_err(err, 400, key, "%s不能为空", label);
      return 0;
    }
    *out = xstrdup("");
    return 1;
  }
  if (v->type != JSON_STRING) {
    set_err(err, 400, key, "%s格式不正确", label);
    return 0;
  }
  char *t = trim_dup(v->str);
  if (required && t[0] == '\0') {
    set_err(err, 400, key, "%s不能为空", label);
    free(t);
    return 0;
  }
  if (utf8_count(t) > maxLen) {
    set_err(err, 400, key, "%s不能超过 %d 个字符", label, maxLen);
    free(t);
    return 0;
  }
  *out = t;
  return 1;
}

static int get_gender_field(const Json *payload, int isUpdate, const char *existing, char **out, Err *err) {
  const Json *v = payload_field(payload, "gender");
  if (is_missing_or_null(v)) {
    *out = xstrdup(isUpdate && existing ? existing : "");
    return 1;
  }
  if (v->type != JSON_STRING) {
    set_err(err, 400, "gender", "性别格式不正确");
    return 0;
  }
  char *t = trim_dup(v->str);
  if (utf8_count(t) > 10) {
    set_err(err, 400, "gender", "性别不能超过 10 个字符");
    free(t);
    return 0;
  }
  if (t[0] == '\0') {
    *out = t;
    return 1;
  }
  if (strcmp(t, "男") == 0 || strcmp(t, "女") == 0 || strcmp(t, "其他") == 0) {
    *out = t;
    return 1;
  }
  if (ascii_ci_eq(t, "m") || ascii_ci_eq(t, "male")) {
    free(t);
    *out = xstrdup("男");
    return 1;
  }
  if (ascii_ci_eq(t, "f") || ascii_ci_eq(t, "female")) {
    free(t);
    *out = xstrdup("女");
    return 1;
  }
  set_err(err, 400, "gender", "性别只能是 男 / 女 / 其他");
  free(t);
  return 0;
}

static int get_full_score_field(const Json *payload, int isUpdate, double existing, double *out, Err *err) {
  const Json *v = payload_field(payload, "fullScore");
  if (is_missing_or_null(v)) {
    *out = isUpdate ? existing : 100.0;
    return 1;
  }
  double n = 0.0;
  int ok = 0;
  if (v->type == JSON_NUMBER) {
    n = v->num;
    ok = isfinite(n);
  } else if (v->type == JSON_STRING) {
    ok = parse_number_strict(v->str, &n);
  }
  if (!ok) {
    set_err(err, 400, "fullScore", "满分必须是数字");
    return 0;
  }
  if (n < 0.01 || n > 1000.0) {
    set_err(err, 400, "fullScore", "满分必须在 0.01 ~ 1000 之间");
    return 0;
  }
  *out = round2(n);
  return 1;
}

/* 解析正整数 ID（number 或数字字符串）；失败返回 0。 */
static int parse_id_value(const Json *v) {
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

static int target_id_of(const Json *root, int *out) {
  const Json *v = json_obj_get(root, "targetId");
  int id = parse_id_value(v);
  if (id <= 0) return 0;
  *out = id;
  return 1;
}

static void free_all(char **a, int n) {
  for (int i = 0; i < n; i++) {
    if (a[i]) free(a[i]);
    a[i] = NULL;
  }
}

/* ---------- 学生 ---------- */

static char *student_data_json(int id, const char *studentNo, const char *name, const char *gender,
                               const char *className, const char *groupName, const char *notes,
                               const char *createdAt, const char *updatedAt) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"id\":");
  json_write_int(&sb, id);
  sb_puts(&sb, ",\"studentNo\":");
  json_write_string(&sb, studentNo);
  sb_puts(&sb, ",\"name\":");
  json_write_string(&sb, name);
  sb_puts(&sb, ",\"gender\":");
  json_write_string(&sb, gender);
  sb_puts(&sb, ",\"className\":");
  json_write_string(&sb, className);
  sb_puts(&sb, ",\"groupName\":");
  json_write_string(&sb, groupName);
  sb_puts(&sb, ",\"notes\":");
  json_write_string(&sb, notes);
  sb_puts(&sb, ",\"createdAt\":");
  json_write_string(&sb, createdAt);
  sb_puts(&sb, ",\"updatedAt\":");
  json_write_string(&sb, updatedAt);
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

static char *op_student_create(const Json *payload, const Snapshot *snap) {
  Err err;
  err_reset(&err);
  char *f[6] = {0};
  int ok = get_text_field(payload, "studentNo", "学号", 1, 40, 0, NULL, &f[0], &err) &&
           get_text_field(payload, "name", "姓名", 1, 60, 0, NULL, &f[1], &err) &&
           get_gender_field(payload, 0, NULL, &f[2], &err) &&
           get_text_field(payload, "className", "班级", 0, 60, 0, NULL, &f[3], &err) &&
           get_text_field(payload, "groupName", "小组", 0, 60, 0, NULL, &f[4], &err) &&
           get_text_field(payload, "notes", "备注", 0, 500, 0, NULL, &f[5], &err);
  if (!ok) {
    char *out = make_error_json(&err);
    free_all(f, 6);
    return out;
  }
  for (int i = 0; i < snap->studentCount; i++) {
    if (ascii_ci_eq(snap->students[i].studentNo, f[0])) {
      set_err(&err, 409, "studentNo", "学号已存在");
      char *out = make_error_json(&err);
      free_all(f, 6);
      return out;
    }
  }
  int id = snapshot_max_student_id(snap) + 1;
  char *now = iso_now();
  char *data = student_data_json(id, f[0], f[1], f[2], f[3], f[4], f[5], now, now);
  char *out = make_success_json("student.create", data, "{}");
  free(data);
  free(now);
  free_all(f, 6);
  return out;
}

static char *op_student_update(const Json *root, const Json *payload, const Snapshot *snap) {
  int targetId = 0;
  Student *existing = target_id_of(root, &targetId) ? snapshot_find_student(snap, targetId) : NULL;
  if (!existing) return error_json(404, NULL, "学生不存在");
  Err err;
  err_reset(&err);
  char *f[6] = {0};
  int ok = get_text_field(payload, "studentNo", "学号", 1, 40, 1, existing->studentNo, &f[0], &err) &&
           get_text_field(payload, "name", "姓名", 1, 60, 1, existing->name, &f[1], &err) &&
           get_gender_field(payload, 1, existing->gender, &f[2], &err) &&
           get_text_field(payload, "className", "班级", 0, 60, 1, existing->className, &f[3], &err) &&
           get_text_field(payload, "groupName", "小组", 0, 60, 1, existing->groupName, &f[4], &err) &&
           get_text_field(payload, "notes", "备注", 0, 500, 1, existing->notes, &f[5], &err);
  if (!ok) {
    char *out = make_error_json(&err);
    free_all(f, 6);
    return out;
  }
  for (int i = 0; i < snap->studentCount; i++) {
    if (snap->students[i].id == existing->id) continue;
    if (ascii_ci_eq(snap->students[i].studentNo, f[0])) {
      set_err(&err, 409, "studentNo", "学号已存在");
      char *out = make_error_json(&err);
      free_all(f, 6);
      return out;
    }
  }
  char *now = iso_now();
  char *data = student_data_json(existing->id, f[0], f[1], f[2], f[3], f[4], f[5],
                                 existing->createdAt ? existing->createdAt : "", now);
  char *out = make_success_json("student.update", data, "{}");
  free(data);
  free(now);
  free_all(f, 6);
  return out;
}

static char *op_student_delete(const Json *root, const Snapshot *snap) {
  int targetId = 0;
  Student *existing = target_id_of(root, &targetId) ? snapshot_find_student(snap, targetId) : NULL;
  if (!existing) return error_json(404, NULL, "学生不存在");
  StrBuf data;
  sb_init(&data);
  sb_puts(&data, "{\"id\":");
  json_write_int(&data, existing->id);
  sb_putc(&data, '}');
  char *d = sb_detach(&data);
  char *out = make_success_json("student.delete", d, "{\"ok\":true}");
  free(d);
  return out;
}

/* ---------- 科目 ---------- */

static char *subject_data_json(const Subject *sub, const char *name, double fullScore) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"id\":");
  json_write_int(&sb, sub->id);
  sb_puts(&sb, ",\"name\":");
  json_write_string(&sb, name);
  sb_puts(&sb, ",\"fullScore\":");
  json_write_number(&sb, fullScore);
  sb_puts(&sb, ",\"sortOrder\":");
  json_write_int(&sb, sub->sortOrder);
  sb_puts(&sb, ",\"createdAt\":");
  json_write_string(&sb, sub->createdAt ? sub->createdAt : "");
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

static char *op_subject_create(const Json *payload, const Snapshot *snap) {
  Err err;
  err_reset(&err);
  char *name = NULL;
  double fullScore = 100.0;
  int ok = get_text_field(payload, "name", "科目名称", 1, 60, 0, NULL, &name, &err) &&
           get_full_score_field(payload, 0, 0.0, &fullScore, &err);
  if (!ok) {
    char *out = make_error_json(&err);
    free(name);
    return out;
  }
  for (int i = 0; i < snap->subjectCount; i++) {
    if (ascii_ci_eq(snap->subjects[i].name, name)) {
      set_err(&err, 409, "name", "科目名称已存在");
      char *out = make_error_json(&err);
      free(name);
      return out;
    }
  }
  Subject sub;
  memset(&sub, 0, sizeof(sub));
  sub.id = snapshot_max_subject_id(snap) + 1;
  sub.sortOrder = snapshot_max_sort_order(snap) + 1;
  char *now = iso_now();
  sub.createdAt = now;
  sub.name = name;
  sub.fullScore = fullScore;
  char *data = subject_data_json(&sub, name, fullScore);
  char *out = make_success_json("subject.create", data, "{}");
  free(data);
  free(now);
  free(name);
  return out;
}

static char *op_subject_update(const Json *root, const Json *payload, const Snapshot *snap) {
  int targetId = 0;
  Subject *existing = target_id_of(root, &targetId) ? snapshot_find_subject(snap, targetId) : NULL;
  if (!existing) return error_json(404, NULL, "科目不存在");
  Err err;
  err_reset(&err);
  char *name = NULL;
  double fullScore = existing->fullScore;
  int ok = get_text_field(payload, "name", "科目名称", 1, 60, 1, existing->name, &name, &err) &&
           get_full_score_field(payload, 1, existing->fullScore, &fullScore, &err);
  if (!ok) {
    char *out = make_error_json(&err);
    free(name);
    return out;
  }
  for (int i = 0; i < snap->subjectCount; i++) {
    if (snap->subjects[i].id == existing->id) continue;
    if (ascii_ci_eq(snap->subjects[i].name, name)) {
      set_err(&err, 409, "name", "科目名称已存在");
      char *out = make_error_json(&err);
      free(name);
      return out;
    }
  }
  double maxScore = 0.0;
  int hasMax = 0;
  for (int i = 0; i < snap->scoreCount; i++) {
    if (snap->scores[i].subjectId != existing->id) continue;
    if (!hasMax || snap->scores[i].score > maxScore) {
      maxScore = snap->scores[i].score;
      hasMax = 1;
    }
  }
  if (hasMax && maxScore > fullScore) {
    char num[64];
    format_number(num, sizeof(num), maxScore);
    set_err(&err, 409, "fullScore", "该科目已有 %s 分的成绩，满分不能低于已有成绩", num);
    char *out = make_error_json(&err);
    free(name);
    return out;
  }
  char *data = subject_data_json(existing, name, fullScore);
  char *out = make_success_json("subject.update", data, "{}");
  free(data);
  free(name);
  return out;
}

static char *op_subject_delete(const Json *root, const Snapshot *snap) {
  int targetId = 0;
  Subject *existing = target_id_of(root, &targetId) ? snapshot_find_subject(snap, targetId) : NULL;
  if (!existing) return error_json(404, NULL, "科目不存在");
  int removed = 0;
  for (int i = 0; i < snap->scoreCount; i++) {
    if (snap->scores[i].subjectId == existing->id) removed++;
  }
  StrBuf data;
  sb_init(&data);
  sb_puts(&data, "{\"id\":");
  json_write_int(&data, existing->id);
  sb_putc(&data, '}');
  char *d = sb_detach(&data);
  StrBuf result;
  sb_init(&result);
  sb_puts(&result, "{\"removedScores\":");
  json_write_int(&result, removed);
  sb_putc(&result, '}');
  char *r = sb_detach(&result);
  char *out = make_success_json("subject.delete", d, r);
  free(d);
  free(r);
  return out;
}

/* ---------- 成绩批量 ---------- */

typedef struct {
  int studentId;
  int subjectId;
  int hasScore;
  double score;
} PreparedScore;

static char *op_scores_batch(const Json *payload, const Snapshot *snap) {
  const Json *items = payload_field(payload, "items");
  if (!items || items->type != JSON_ARRAY) {
    return error_json(400, "items", "items 必须是数组");
  }
  if (items->count > 5000) {
    return error_json(400, "items", "一次最多保存 5000 条成绩");
  }
  PreparedScore *prepared = xcalloc(items->count ? items->count : 1, sizeof(PreparedScore));
  int pcount = 0;
  Err err;
  err_reset(&err);
  char *out = NULL;
  for (size_t i = 0; i < items->count; i++) {
    const Json *item = items->items[i];
    if (!item || item->type != JSON_OBJECT) {
      set_err(&err, 400, "studentId", "ID 不正确");
      break;
    }
    const Json *sidv = json_obj_get(item, "studentId");
    const Json *subidv = json_obj_get(item, "subjectId");
    int studentId = parse_id_value(sidv);
    int subjectId = parse_id_value(subidv);
    if (studentId <= 0) {
      set_err(&err, 400, "studentId", "ID 不正确");
      break;
    }
    if (subjectId <= 0) {
      set_err(&err, 400, "subjectId", "ID 不正确");
      break;
    }
    if (!snapshot_find_student(snap, studentId)) {
      set_err(&err, 404, NULL, "学生 #%d 不存在", studentId);
      break;
    }
    Subject *subject = snapshot_find_subject(snap, subjectId);
    if (!subject) {
      set_err(&err, 404, NULL, "科目 #%d 不存在", subjectId);
      break;
    }
    const Json *sv = json_obj_get(item, "score");
    int hasScore = 0;
    double score = 0.0;
    if (!sv || sv->type == JSON_NULL || (sv->type == JSON_STRING && sv->str[0] == '\0')) {
      hasScore = 0;
    } else {
      double n = 0.0;
      int ok = 0;
      if (sv->type == JSON_NUMBER) {
        n = sv->num;
        ok = isfinite(n);
      } else if (sv->type == JSON_STRING) {
        ok = parse_number_strict(sv->str, &n);
      }
      if (!ok) {
        set_err(&err, 400, "score", "成绩必须是数字");
        break;
      }
      if (n < 0.0 || n > subject->fullScore) {
        char num[64];
        format_number(num, sizeof(num), subject->fullScore);
        set_err(&err, 400, "score", "成绩必须在 0 ~ %s 之间", num);
        break;
      }
      hasScore = 1;
      score = round2(n);
    }
    prepared[pcount].studentId = studentId;
    prepared[pcount].subjectId = subjectId;
    prepared[pcount].hasScore = hasScore;
    prepared[pcount].score = score;
    pcount++;
  }
  if (err.failed) {
    out = make_error_json(&err);
    free(prepared);
    return out;
  }
  int updated = 0, deleted = 0;
  StrBuf data;
  sb_init(&data);
  sb_puts(&data, "{\"items\":[");
  for (int i = 0; i < pcount; i++) {
    if (i) sb_putc(&data, ',');
    sb_puts(&data, "{\"studentId\":");
    json_write_int(&data, prepared[i].studentId);
    sb_puts(&data, ",\"subjectId\":");
    json_write_int(&data, prepared[i].subjectId);
    sb_puts(&data, ",\"score\":");
    if (prepared[i].hasScore) {
      json_write_number(&data, prepared[i].score);
      updated++;
    } else {
      json_write_null(&data);
      deleted++;
    }
    sb_putc(&data, '}');
  }
  sb_puts(&data, "]}");
  char *d = sb_detach(&data);
  StrBuf result;
  sb_init(&result);
  sb_puts(&result, "{\"updated\":");
  json_write_int(&result, updated);
  sb_puts(&result, ",\"deleted\":");
  json_write_int(&result, deleted);
  sb_putc(&result, '}');
  char *r = sb_detach(&result);
  out = make_success_json("scores.batch", d, r);
  free(d);
  free(r);
  free(prepared);
  return out;
}

/* ---------- 入口 ---------- */

char *cmd_mutate(const Json *root) {
  if (!root || root->type != JSON_OBJECT) {
    return error_json(400, NULL, "请求格式不正确");
  }
  const Json *opv = json_obj_get(root, "op");
  const char *op = (opv && opv->type == JSON_STRING) ? opv->str : "";
  const Json *payload = json_obj_get(root, "payload");
  const Json *snapj = json_obj_get(root, "snapshot");
  Snapshot *snap = snapshot_load(snapj);
  char *out = NULL;
  if (strcmp(op, "student.create") == 0) {
    out = op_student_create(payload, snap);
  } else if (strcmp(op, "student.update") == 0) {
    out = op_student_update(root, payload, snap);
  } else if (strcmp(op, "student.delete") == 0) {
    out = op_student_delete(root, snap);
  } else if (strcmp(op, "subject.create") == 0) {
    out = op_subject_create(payload, snap);
  } else if (strcmp(op, "subject.update") == 0) {
    out = op_subject_update(root, payload, snap);
  } else if (strcmp(op, "subject.delete") == 0) {
    out = op_subject_delete(root, snap);
  } else if (strcmp(op, "scores.batch") == 0) {
    out = op_scores_batch(payload, snap);
  } else {
    out = error_json(400, NULL, "不支持的操作：%s", op);
  }
  snapshot_free(snap);
  return out;
}
