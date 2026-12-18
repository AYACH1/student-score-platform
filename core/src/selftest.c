/* score-core: 内置自测（真实调用 CRUD / compute / CSV 实现与 JSON 解析器）。 */
#include "selftest.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "crud.h"
#include "csv.h"
#include "json.h"
#include "stats.h"
#include "util.h"

/* ---------- 测试框架 ---------- */

#define MAX_TESTS 64
#define MAX_MSG 320

typedef struct {
  const char *name;
  int passed;
  char error[MAX_MSG];
} TestResult;

static TestResult g_results[MAX_TESTS];
static int g_resultCount = 0;
static int g_current = -1;

static void test_begin(const char *name) {
  if (g_resultCount >= MAX_TESTS) {
    g_current = -1;
    return;
  }
  g_current = g_resultCount++;
  g_results[g_current].name = name;
  g_results[g_current].passed = 1;
  g_results[g_current].error[0] = '\0';
}

static void test_failf(const char *fmt, ...) {
  if (g_current < 0 || !g_results[g_current].passed) return;
  g_results[g_current].passed = 0;
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(g_results[g_current].error, sizeof(g_results[g_current].error), fmt, ap);
  va_end(ap);
}

static const char *brief(const Json *v) {
  static char bufs[4][256];
  static int slot = 0;
  slot = (slot + 1) % 4;
  char *s = json_stringify(v);
  snprintf(bufs[slot], sizeof(bufs[slot]), "%s", s ? s : "null");
  free(s);
  return bufs[slot];
}

static Json *jget(const Json *obj, const char *key) {
  return obj ? json_obj_get(obj, key) : NULL;
}

static int expect_true(int cond, const char *what) {
  if (!cond) test_failf("%s: condition failed", what);
  return cond;
}

static int expect_int(const Json *obj, const char *key, long long expected, const char *what) {
  const Json *v = jget(obj, key);
  if (!v || v->type != JSON_NUMBER || (long long)v->num != expected || v->num != (double)expected) {
    test_failf("%s: %s expected %lld, got %s", what, key, expected, brief(v));
    return 0;
  }
  return 1;
}

static int expect_num(const Json *obj, const char *key, double expected, const char *what) {
  const Json *v = jget(obj, key);
  if (!v || v->type != JSON_NUMBER || fabs(v->num - expected) > 1e-9) {
    test_failf("%s: %s expected %.4f, got %s", what, key, expected, brief(v));
    return 0;
  }
  return 1;
}

static int expect_str(const Json *obj, const char *key, const char *expected, const char *what) {
  const Json *v = jget(obj, key);
  if (!v || v->type != JSON_STRING || strcmp(v->str, expected) != 0) {
    test_failf("%s: %s expected %s, got %s", what, key, expected, brief(v));
    return 0;
  }
  return 1;
}

static int expect_null(const Json *obj, const char *key, const char *what) {
  const Json *v = jget(obj, key);
  if (!v || v->type != JSON_NULL) {
    test_failf("%s: %s expected null, got %s", what, key, brief(v));
    return 0;
  }
  return 1;
}

static int expect_bool(const Json *obj, const char *key, int expected, const char *what) {
  const Json *v = jget(obj, key);
  if (!v || v->type != JSON_BOOL || v->boolean != expected) {
    test_failf("%s: %s expected %s, got %s", what, key, expected ? "true" : "false", brief(v));
    return 0;
  }
  return 1;
}

static int expect_array_len(const Json *obj, const char *key, int expected, const char *what) {
  const Json *v = jget(obj, key);
  if (!v || v->type != JSON_ARRAY || (int)v->count != expected) {
    test_failf("%s: %s length expected %d, got %s", what, key, expected, brief(v));
    return 0;
  }
  return 1;
}

/* 校验成功/错误响应并返回 out。 */
static Json *expect_ok(Json *out, const char *what) {
  if (!out) return NULL;
  expect_bool(out, "ok", 1, what);
  return out;
}

static Json *expect_error(Json *out, int status, const char *message, const char *what) {
  if (!out) return NULL;
  expect_bool(out, "ok", 0, what);
  expect_int(out, "status", status, what);
  if (message) expect_str(out, "message", message, what);
  return out;
}

static int check_ids(const Json *out, const char *arrayKey, const int *expected, int n, const char *what) {
  const Json *arr = jget(out, arrayKey);
  if (!arr || arr->type != JSON_ARRAY || (int)arr->count != n) {
    test_failf("%s: %s length expected %d, got %s", what, arrayKey, n, brief(arr));
    return 0;
  }
  for (int i = 0; i < n; i++) {
    const Json *idv = jget(arr->items[i], "id");
    if (!idv || idv->type != JSON_NUMBER || (int)idv->num != expected[i]) {
      test_failf("%s: %s[%d].id expected %d, got %s", what, arrayKey, i, expected[i], brief(idv));
      return 0;
    }
  }
  return 1;
}

static int check_ranks(const Json *out, const char *arrayKey, const int *expected, int n, const char *what) {
  const Json *arr = jget(out, arrayKey);
  if (!arr || arr->type != JSON_ARRAY || (int)arr->count != n) {
    test_failf("%s: %s length expected %d, got %s", what, arrayKey, n, brief(arr));
    return 0;
  }
  for (int i = 0; i < n; i++) {
    const Json *rv = jget(arr->items[i], "rank");
    if (!rv || rv->type != JSON_NUMBER || (int)rv->num != expected[i]) {
      test_failf("%s: %s[%d].rank expected %d, got %s", what, arrayKey, i, expected[i], brief(rv));
      return 0;
    }
  }
  return 1;
}

/* ---------- 命令调用 ---------- */

static char *run_command(const char *cmd, const Json *root) {
  if (strcmp(cmd, "compute") == 0) return cmd_compute(root);
  if (strcmp(cmd, "mutate") == 0) return cmd_mutate(root);
  if (strcmp(cmd, "csv.students") == 0) return cmd_csv_students(root);
  if (strcmp(cmd, "csv.scores") == 0) return cmd_csv_scores(root);
  if (strcmp(cmd, "csv.export") == 0) return cmd_csv_export(root);
  return xstrdup("{\"ok\":false,\"status\":400,\"message\":\"未知命令\"}");
}

static Json *invoke(const char *cmd, const char *input, char **rawOut) {
  char *err = NULL;
  Json *in = json_parse(input, &err);
  if (!in) {
    test_failf("input JSON parse failed (%s): %s", cmd, err ? err : "?");
    free(err);
    if (rawOut) *rawOut = NULL;
    return NULL;
  }
  char *out = run_command(cmd, in);
  json_free(in);
  Json *j = json_parse(out, &err);
  if (!j) {
    test_failf("output JSON parse failed (%s): %s", cmd, err ? err : "?");
    free(err);
    free(out);
    if (rawOut) *rawOut = NULL;
    return NULL;
  }
  free(err);
  if (rawOut) *rawOut = out;
  else free(out);
  return j;
}

static void repeat_utf8(char *dst, size_t cap, const char *unit, int times) {
  size_t ulen = strlen(unit);
  size_t pos = 0;
  dst[0] = '\0';
  for (int i = 0; i < times && pos + ulen + 1 <= cap; i++) {
    memcpy(dst + pos, unit, ulen);
    pos += ulen;
  }
  dst[pos] = '\0';
}

/* 构造 mutate 输入。 */
static char *mutate_input(const char *op, int targetId, const char *payloadJson, const char *snapshotJson) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"op\":");
  json_write_string(&sb, op);
  sb_puts(&sb, ",\"targetId\":");
  json_write_int(&sb, targetId);
  sb_puts(&sb, ",\"payload\":");
  sb_puts(&sb, payloadJson ? payloadJson : "{}");
  sb_puts(&sb, ",\"snapshot\":");
  sb_puts(&sb, snapshotJson ? snapshotJson : "{\"subjects\":[],\"students\":[],\"scores\":[]}");
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

/* 构造 compute 输入。 */
static char *compute_input(const char *snapshotJson, const char *filtersJson, const char *sortJson, int focusId) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"snapshot\":");
  sb_puts(&sb, snapshotJson ? snapshotJson : "{\"subjects\":[],\"students\":[],\"scores\":[]}");
  sb_puts(&sb, ",\"filters\":");
  sb_puts(&sb, filtersJson ? filtersJson : "{}");
  sb_puts(&sb, ",\"sort\":");
  sb_puts(&sb, sortJson ? sortJson : "{}");
  sb_puts(&sb, ",\"focusStudentId\":");
  json_write_int(&sb, focusId);
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

/* ---------- 测试快照 ---------- */

/* 4 学生 / 3 科目 / 9 条成绩：覆盖及格、不及格、优秀、缺考。 */
static const char *const SNAP_A =
    "{\"subjects\":["
    "{\"id\":1,\"name\":\"高等数学\",\"fullScore\":100,\"sortOrder\":1,\"createdAt\":\"2026-01-01T00:00:00.000Z\"},"
    "{\"id\":2,\"name\":\"大学英语\",\"fullScore\":100,\"sortOrder\":2,\"createdAt\":\"2026-01-01T00:00:00.000Z\"},"
    "{\"id\":3,\"name\":\"C语言程序设计\",\"fullScore\":100,\"sortOrder\":3,\"createdAt\":\"2026-01-01T00:00:00.000Z\"}],"
    "\"students\":["
    "{\"id\":1,\"studentNo\":\"2023001\",\"name\":\"张三\",\"gender\":\"男\",\"className\":\"计科2301\",\"groupName\":\"1组\",\"notes\":\"\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"updatedAt\":\"2026-01-01T00:00:00.000Z\"},"
    "{\"id\":2,\"studentNo\":\"2023002\",\"name\":\"李四\",\"gender\":\"女\",\"className\":\"计科2301\",\"groupName\":\"1组\",\"notes\":\"\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"updatedAt\":\"2026-01-01T00:00:00.000Z\"},"
    "{\"id\":3,\"studentNo\":\"2023003\",\"name\":\"王五\",\"gender\":\"男\",\"className\":\"计科2302\",\"groupName\":\"2组\",\"notes\":\"\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"updatedAt\":\"2026-01-01T00:00:00.000Z\"},"
    "{\"id\":4,\"studentNo\":\"2023004\",\"name\":\"赵六\",\"gender\":\"女\",\"className\":\"计科2302\",\"groupName\":\"2组\",\"notes\":\"\",\"createdAt\":\"2026-01-01T00:00:00.000Z\",\"updatedAt\":\"2026-01-01T00:00:00.000Z\"}],"
    "\"scores\":["
    "{\"studentId\":1,\"subjectId\":1,\"score\":92},{\"studentId\":1,\"subjectId\":2,\"score\":88},{\"studentId\":1,\"subjectId\":3,\"score\":95},"
    "{\"studentId\":2,\"subjectId\":1,\"score\":60},{\"studentId\":2,\"subjectId\":2,\"score\":60},{\"studentId\":2,\"subjectId\":3,\"score\":60},"
    "{\"studentId\":3,\"subjectId\":1,\"score\":45},{\"studentId\":3,\"subjectId\":2,\"score\":52},{\"studentId\":3,\"subjectId\":3,\"score\":49}]}";

/* 5 学生 / 2 科目：覆盖同分并列（1,2,2,4,5）、空班级/空小组、缺考。 */
static const char *const SNAP_B =
    "{\"subjects\":["
    "{\"id\":1,\"name\":\"数学\",\"fullScore\":100,\"sortOrder\":1},"
    "{\"id\":2,\"name\":\"语文\",\"fullScore\":100,\"sortOrder\":2}],"
    "\"students\":["
    "{\"id\":1,\"studentNo\":\"2023001\",\"name\":\"甲\",\"gender\":\"男\",\"className\":\"A班\",\"groupName\":\"1组\"},"
    "{\"id\":2,\"studentNo\":\"2023002\",\"name\":\"乙\",\"gender\":\"女\",\"className\":\"B班\",\"groupName\":\"1组\"},"
    "{\"id\":3,\"studentNo\":\"2023003\",\"name\":\"丙\",\"gender\":\"男\",\"className\":\"B班\",\"groupName\":\"2组\"},"
    "{\"id\":4,\"studentNo\":\"2023004\",\"name\":\"丁\",\"gender\":\"女\",\"className\":\"A班\",\"groupName\":\"2组\"},"
    "{\"id\":5,\"studentNo\":\"2023010\",\"name\":\"戊\",\"gender\":\"男\",\"className\":\"B班\",\"groupName\":\"2组\"}],"
    "\"scores\":["
    "{\"studentId\":1,\"subjectId\":1,\"score\":100},{\"studentId\":1,\"subjectId\":2,\"score\":100},"
    "{\"studentId\":2,\"subjectId\":1,\"score\":80},{\"studentId\":2,\"subjectId\":2,\"score\":70},"
    "{\"studentId\":3,\"subjectId\":1,\"score\":70},{\"studentId\":3,\"subjectId\":2,\"score\":80},"
    "{\"studentId\":4,\"subjectId\":1,\"score\":50},{\"studentId\":4,\"subjectId\":2,\"score\":50}]}";

/* csv.scores 用快照：含 100 分与 88.5 分科目。 */
static const char *const SNAP_SCORES =
    "{\"subjects\":["
    "{\"id\":1,\"name\":\"高等数学\",\"fullScore\":100,\"sortOrder\":1},"
    "{\"id\":2,\"name\":\"大学英语\",\"fullScore\":100,\"sortOrder\":2},"
    "{\"id\":3,\"name\":\"物理\",\"fullScore\":88.5,\"sortOrder\":3}],"
    "\"students\":["
    "{\"id\":1,\"studentNo\":\"2023001\",\"name\":\"张三\"},"
    "{\"id\":2,\"studentNo\":\"2023002\",\"name\":\"李四\"}],"
    "\"scores\":[]}";

/* ---------- 1. 学生 CRUD ---------- */

static void test_student_create(void) {
  test_begin("student-create");
  char *in = mutate_input(
      "student.create", 0,
      "{\"studentNo\":\" 2023100 \",\"name\":\" 新同学 \",\"gender\":\"f\",\"className\":\"计科2301\","
      "\"groupName\":\"1组\",\"notes\":\"备注 \\\"引号\\\" 与 \\\\ 斜杠\"}",
      SNAP_A);
  Json *out = expect_ok(invoke("mutate", in, NULL), "student-create");
  free(in);
  if (!out) return;
  expect_str(out, "op", "student.create", "student-create");
  Json *data = jget(out, "data");
  expect_int(data, "id", 5, "student-create id = max+1");
  expect_str(data, "studentNo", "2023100", "student-create studentNo trim");
  expect_str(data, "name", "新同学", "student-create name trim");
  expect_str(data, "gender", "女", "student-create gender f -> 女");
  expect_str(data, "className", "计科2301", "student-create className");
  expect_str(data, "groupName", "1组", "student-create groupName");
  expect_str(data, "notes", "备注 \"引号\" 与 \\ 斜杠", "student-create notes JSON escape roundtrip");
  const Json *ca = jget(data, "createdAt");
  const Json *ua = jget(data, "updatedAt");
  expect_true(ca && ca->type == JSON_STRING && strlen(ca->str) == 24 && ca->str[10] == 'T' && ca->str[23] == 'Z',
              "student-create createdAt ISO-8601 UTC");
  expect_true(ua && ua->type == JSON_STRING && ca && ca->type == JSON_STRING && strcmp(ua->str, ca->str) == 0,
              "student-create createdAt == updatedAt");
  const Json *result = jget(out, "result");
  expect_true(result && result->type == JSON_OBJECT && result->count == 0, "student-create result = {}");
  expect_str(jget(out, "core"), "name", "score-core", "student-create core.name");
  expect_str(jget(out, "core"), "version", "1.0.0", "student-create core.version");
  expect_str(jget(out, "core"), "language", "C11", "student-create core.language");
  json_free(out);
}

static void test_student_duplicate(void) {
  test_begin("student-duplicate");
  char *in = mutate_input("student.create", 0, "{\"studentNo\":\"abc01\",\"name\":\"大小写\"}",
                          "{\"subjects\":[],\"students\":[],\"scores\":[]}");
  Json *created = expect_ok(invoke("mutate", in, NULL), "student-duplicate setup");
  free(in);
  if (!created) return;
  char *dataStr = json_stringify(jget(created, "data"));
  json_free(created);

  StrBuf snap;
  sb_init(&snap);
  sb_puts(&snap, "{\"subjects\":[],\"students\":[");
  sb_puts(&snap, dataStr);
  sb_puts(&snap, "],\"scores\":[]}");

  in = mutate_input("student.create", 0, "{\"studentNo\":\"ABC01\",\"name\":\"重复学号\"}", snap.data);
  Json *dup = expect_error(invoke("mutate", in, NULL), 409, "学号已存在", "student-duplicate case-insensitive");
  free(in);
  if (dup) {
    expect_str(dup, "field", "studentNo", "student-duplicate field");
    json_free(dup);
  }

  in = mutate_input("student.create", 0, "{\"studentNo\":\"2023001\",\"name\":\"重复学号\"}", SNAP_A);
  Json *dup2 = expect_error(invoke("mutate", in, NULL), 409, "学号已存在", "student-duplicate existing snapshot");
  free(in);
  if (dup2) json_free(dup2);

  free(dataStr);
  sb_free(&snap);
}

static void test_student_validation(void) {
  test_begin("student-validation");
  struct {
    const char *payload;
    int status;
    const char *message;
    const char *field;
    const char *what;
  } cases[] = {
      {"{\"studentNo\":\"   \",\"name\":\"x\"}", 400, "学号不能为空", "studentNo", "blank studentNo"},
      {"{\"name\":\"x\"}", 400, "学号不能为空", "studentNo", "missing studentNo"},
      {"{\"studentNo\":\"x1\",\"name\":\" \"}", 400, "姓名不能为空", "name", "blank name"},
      {"{\"studentNo\":\"x2\",\"name\":\"x\",\"gender\":\"未知\"}", 400, "性别只能是 男 / 女 / 其他", "gender",
       "invalid gender"},
      {"{\"studentNo\":123,\"name\":\"x\"}", 400, "学号格式不正确", "studentNo", "non-string studentNo"},
      {"{\"studentNo\":\"x3\",\"name\":\"x\",\"notes\":5}", 400, "备注格式不正确", "notes", "non-string notes"},
  };
  for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
    char *in = mutate_input("student.create", 0, cases[i].payload, SNAP_A);
    Json *out = invoke("mutate", in, NULL);
    free(in);
    if (!out) continue;
    expect_error(out, cases[i].status, cases[i].message, cases[i].what);
    expect_str(out, "field", cases[i].field, cases[i].what);
    json_free(out);
  }

  /* 长度按 UTF-8 码点：60 个汉字允许，61 个汉字拒绝 */
  char big[512];
  repeat_utf8(big, sizeof(big), "张", 61);
  StrBuf p;
  sb_init(&p);
  sb_puts(&p, "{\"studentNo\":\"n61\",\"name\":");
  json_write_string(&p, big);
  sb_putc(&p, '}');
  char *in = mutate_input("student.create", 0, p.data, SNAP_A);
  Json *out = expect_error(invoke("mutate", in, NULL), 400, "姓名不能超过 60 个字符", "name 61 code points");
  free(in);
  if (out) {
    expect_str(out, "field", "name", "name 61 field");
    json_free(out);
  }

  repeat_utf8(big, sizeof(big), "张", 60);
  sb_free(&p);
  sb_init(&p);
  sb_puts(&p, "{\"studentNo\":\"n60\",\"name\":");
  json_write_string(&p, big);
  sb_putc(&p, '}');
  in = mutate_input("student.create", 0, p.data, SNAP_A);
  out = expect_ok(invoke("mutate", in, NULL), "name 60 code points allowed");
  free(in);
  if (out) {
    expect_str(jget(out, "data"), "name", big, "name 60 code points value");
    json_free(out);
  }
  sb_free(&p);

  /* 性别归一化：M / Female / 其他 / 空串 */
  struct {
    const char *payload;
    const char *expected;
    const char *what;
  } genders[] = {
      {"{\"studentNo\":\"g1\",\"name\":\"g\",\"gender\":\"M\"}", "男", "gender M"},
      {"{\"studentNo\":\"g2\",\"name\":\"g\",\"gender\":\" Female \"}", "女", "gender Female"},
      {"{\"studentNo\":\"g3\",\"name\":\"g\",\"gender\":\"其他\"}", "其他", "gender 其他"},
      {"{\"studentNo\":\"g4\",\"name\":\"g\"}", "", "gender missing"},
  };
  for (size_t i = 0; i < sizeof(genders) / sizeof(genders[0]); i++) {
    in = mutate_input("student.create", 0, genders[i].payload, SNAP_A);
    out = invoke("mutate", in, NULL);
    free(in);
    if (!out) continue;
    expect_ok(out, genders[i].what);
    expect_str(jget(out, "data"), "gender", genders[i].expected, genders[i].what);
    json_free(out);
  }
}

static void test_student_update(void) {
  test_begin("student-update");
  char *in = mutate_input("student.update", 1,
                          "{\"name\":\" 张三丰 \",\"className\":\"计科2303\",\"notes\":\"改备注\"}", SNAP_A);
  Json *out = expect_ok(invoke("mutate", in, NULL), "student-update basic");
  free(in);
  if (out) {
    expect_str(out, "op", "student.update", "student-update op");
    Json *data = jget(out, "data");
    expect_int(data, "id", 1, "student-update id");
    expect_str(data, "studentNo", "2023001", "student-update keep studentNo");
    expect_str(data, "name", "张三丰", "student-update trim name");
    expect_str(data, "gender", "男", "student-update keep gender");
    expect_str(data, "className", "计科2303", "student-update change className");
    expect_str(data, "groupName", "1组", "student-update keep groupName");
    expect_str(data, "notes", "改备注", "student-update notes");
    expect_str(data, "createdAt", "2026-01-01T00:00:00.000Z", "student-update keep createdAt");
    const Json *ua = jget(data, "updatedAt");
    expect_true(ua && ua->type == JSON_STRING && strlen(ua->str) == 24 && ua->str[23] == 'Z' &&
                    strcmp(ua->str, "2026-01-01T00:00:00.000Z") != 0,
                "student-update refresh updatedAt");
    json_free(out);
  }

  /* 显式 "" 清空；缺失/null 保留原值 */
  in = mutate_input("student.update", 1, "{\"notes\":\"\"}", SNAP_A);
  out = expect_ok(invoke("mutate", in, NULL), "student-update clear notes");
  free(in);
  if (out) {
    expect_str(jget(out, "data"), "notes", "", "student-update explicit empty clears");
    expect_str(jget(out, "data"), "name", "张三", "student-update missing keeps name");
    json_free(out);
  }
  in = mutate_input("student.update", 1, "{\"name\":null,\"className\":\"\",\"gender\":null}", SNAP_A);
  out = expect_ok(invoke("mutate", in, NULL), "student-update null keeps / empty clears");
  free(in);
  if (out) {
    expect_str(jget(out, "data"), "name", "张三", "student-update null keeps name");
    expect_str(jget(out, "data"), "gender", "男", "student-update null keeps gender");
    expect_str(jget(out, "data"), "className", "", "student-update empty clears className");
    json_free(out);
  }

  /* 判重排除自身；改成他人学号 409 */
  in = mutate_input("student.update", 1, "{\"studentNo\":\"2023002\"}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 409, "学号已存在", "student-update duplicate other");
  free(in);
  if (out) json_free(out);
  in = mutate_input("student.update", 1, "{\"studentNo\":\"2023001\"}", SNAP_A);
  out = expect_ok(invoke("mutate", in, NULL), "student-update same studentNo allowed");
  free(in);
  if (out) json_free(out);

  in = mutate_input("student.update", 999, "{\"name\":\"x\"}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 404, "学生不存在", "student-update missing target");
  free(in);
  if (out) json_free(out);
}

static void test_student_delete(void) {
  test_begin("student-delete");
  char *in = mutate_input("student.delete", 2, "{}", SNAP_A);
  Json *out = expect_ok(invoke("mutate", in, NULL), "student-delete");
  free(in);
  if (out) {
    expect_str(out, "op", "student.delete", "student-delete op");
    expect_int(jget(out, "data"), "id", 2, "student-delete data.id");
    expect_bool(jget(out, "result"), "ok", 1, "student-delete result.ok");
    json_free(out);
  }
  /* 已删除（快照中不再存在）后再次删除 → 404；targetId 0 → 404 */
  const char *snapAfter =
      "{\"subjects\":[],\"students\":[{\"id\":1,\"studentNo\":\"2023001\",\"name\":\"张三\"}],\"scores\":[]}";
  in = mutate_input("student.delete", 2, "{}", snapAfter);
  out = expect_error(invoke("mutate", in, NULL), 404, "学生不存在", "student-delete again");
  free(in);
  if (out) json_free(out);
  in = mutate_input("student.delete", 0, "{}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 404, "学生不存在", "student-delete targetId 0");
  free(in);
  if (out) json_free(out);
}

/* ---------- 2. 科目 CRUD ---------- */

static void test_subject_create(void) {
  test_begin("subject-create");
  char *in = mutate_input("subject.create", 0, "{\"name\":\" 数据结构 \"}", SNAP_A);
  Json *out = expect_ok(invoke("mutate", in, NULL), "subject-create default fullScore");
  free(in);
  if (out) {
    expect_str(out, "op", "subject.create", "subject-create op");
    Json *data = jget(out, "data");
    expect_int(data, "id", 4, "subject-create id = max+1");
    expect_str(data, "name", "数据结构", "subject-create name trim");
    expect_num(data, "fullScore", 100, "subject-create default fullScore 100");
    expect_int(data, "sortOrder", 4, "subject-create sortOrder = max+1");
    const Json *ca = jget(data, "createdAt");
    expect_true(ca && ca->type == JSON_STRING && strlen(ca->str) == 24 && ca->str[23] == 'Z',
                "subject-create createdAt ISO");
    json_free(out);
  }

  in = mutate_input("subject.create", 0, "{\"name\":\"数据库\",\"fullScore\":\"88.5\"}", SNAP_A);
  out = expect_ok(invoke("mutate", in, NULL), "subject-create numeric string fullScore");
  free(in);
  if (out) {
    expect_num(jget(out, "data"), "fullScore", 88.5, "subject-create 88.5");
    json_free(out);
  }

  struct {
    const char *payload;
    int status;
    const char *message;
    const char *what;
  } bad[] = {
      {"{\"name\":\"操作系统\",\"fullScore\":0}", 400, "满分必须在 0.01 ~ 1000 之间", "fullScore 0"},
      {"{\"name\":\"编译原理\",\"fullScore\":\"abc\"}", 400, "满分必须是数字", "fullScore abc"},
      {"{\"name\":\"网络\",\"fullScore\":1001}", 400, "满分必须在 0.01 ~ 1000 之间", "fullScore 1001"},
      {"{\"name\":\"   \"}", 400, "科目名称不能为空", "blank subject name"},
      {"{\"name\":\"c语言程序设计\"}", 409, "科目名称已存在", "duplicate subject name case-insensitive"},
  };
  for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++) {
    in = mutate_input("subject.create", 0, bad[i].payload, SNAP_A);
    out = expect_error(invoke("mutate", in, NULL), bad[i].status, bad[i].message, bad[i].what);
    free(in);
    if (out) json_free(out);
  }
}

static void test_subject_update(void) {
  test_begin("subject-update");
  char *in = mutate_input("subject.update", 1, "{\"name\":\"高等数学（上）\"}", SNAP_A);
  Json *out = expect_ok(invoke("mutate", in, NULL), "subject-update rename");
  free(in);
  if (out) {
    Json *data = jget(out, "data");
    expect_int(data, "id", 1, "subject-update id");
    expect_str(data, "name", "高等数学（上）", "subject-update name");
    expect_num(data, "fullScore", 100, "subject-update keep fullScore");
    expect_int(data, "sortOrder", 1, "subject-update keep sortOrder");
    expect_str(data, "createdAt", "2026-01-01T00:00:00.000Z", "subject-update keep createdAt");
    json_free(out);
  }

  in = mutate_input("subject.update", 1, "{\"fullScore\":80}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 409,
                     "该科目已有 92 分的成绩，满分不能低于已有成绩", "subject-update fullScore below max");
  free(in);
  if (out) json_free(out);

  in = mutate_input("subject.update", 1, "{\"fullScore\":92}", SNAP_A);
  out = expect_ok(invoke("mutate", in, NULL), "subject-update fullScore equal max allowed");
  free(in);
  if (out) {
    expect_num(jget(out, "data"), "fullScore", 92, "subject-update fullScore 92");
    expect_str(jget(out, "data"), "name", "高等数学", "subject-update keep name");
    json_free(out);
  }

  in = mutate_input("subject.update", 1, "{\"name\":\"大学英语\"}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 409, "科目名称已存在", "subject-update duplicate name");
  free(in);
  if (out) json_free(out);

  in = mutate_input("subject.update", 999, "{\"name\":\"x\"}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 404, "科目不存在", "subject-update missing target");
  free(in);
  if (out) json_free(out);

  /* 满分为小数时，消息里的最高分去尾零（88.5） */
  const char *snap =
      "{\"subjects\":[{\"id\":1,\"name\":\"物理\",\"fullScore\":100,\"sortOrder\":1,\"createdAt\":\"2026-01-01T00:00:00.000Z\"}],"
      "\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"甲\"}],"
      "\"scores\":[{\"studentId\":1,\"subjectId\":1,\"score\":88.5}]}";
  in = mutate_input("subject.update", 1, "{\"fullScore\":80}", snap);
  out = expect_error(invoke("mutate", in, NULL), 409,
                     "该科目已有 88.5 分的成绩，满分不能低于已有成绩", "subject-update max score 88.5 message");
  free(in);
  if (out) json_free(out);
}

static void test_subject_delete(void) {
  test_begin("subject-delete");
  char *in = mutate_input("subject.delete", 1, "{}", SNAP_A);
  Json *out = expect_ok(invoke("mutate", in, NULL), "subject-delete");
  free(in);
  if (out) {
    expect_str(out, "op", "subject.delete", "subject-delete op");
    expect_int(jget(out, "data"), "id", 1, "subject-delete data.id");
    expect_int(jget(out, "result"), "removedScores", 3, "subject-delete removedScores");
    json_free(out);
  }
  in = mutate_input("subject.delete", 999, "{}", SNAP_A);
  out = expect_error(invoke("mutate", in, NULL), 404, "科目不存在", "subject-delete missing");
  free(in);
  if (out) json_free(out);
}

/* ---------- 3. 成绩批量 ---------- */

static void test_scores_batch(void) {
  test_begin("scores-batch");
  char *in = mutate_input(
      "scores.batch", 0,
      "{\"items\":[{\"studentId\":5,\"subjectId\":1,\"score\":90},{\"studentId\":2,\"subjectId\":2,\"score\":\"75.5\"},"
      "{\"studentId\":1,\"subjectId\":1,\"score\":null},{\"studentId\":3,\"subjectId\":2,\"score\":\"\"},"
      "{\"studentId\":4,\"subjectId\":1,\"score\":89.995}]}",
      SNAP_B);
  Json *out = expect_ok(invoke("mutate", in, NULL), "scores-batch");
  free(in);
  if (!out) return;
  expect_str(out, "op", "scores.batch", "scores-batch op");
  Json *items = jget(jget(out, "data"), "items");
  expect_true(items && items->type == JSON_ARRAY && items->count == 5, "scores-batch items length 5");
  Json *result = jget(out, "result");
  expect_int(result, "updated", 3, "scores-batch updated");
  expect_int(result, "deleted", 2, "scores-batch deleted");
  if (items && items->type == JSON_ARRAY && items->count == 5) {
    expect_int(items->items[0], "studentId", 5, "scores-batch item0 studentId");
    expect_int(items->items[0], "subjectId", 1, "scores-batch item0 subjectId");
    expect_num(items->items[0], "score", 90, "scores-batch item0 score");
    expect_num(items->items[1], "score", 75.5, "scores-batch numeric string");
    expect_null(items->items[2], "score", "scores-batch null deletes");
    expect_null(items->items[3], "score", "scores-batch empty string deletes");
    expect_num(items->items[4], "score", 90, "scores-batch 89.995 rounds to 90");
  }
  json_free(out);
}

static void test_scores_batch_reject(void) {
  test_begin("scores-batch-reject");
  static const char *const SNAP_EMPTY = "{\"subjects\":[],\"students\":[],\"scores\":[]}";
  (void)SNAP_EMPTY;
  struct {
    const char *payload;
    int status;
    const char *message;
    const char *field;
    const char *what;
  } cases[] = {
      {"{\"items\":[{\"studentId\":1,\"subjectId\":1,\"score\":101}]}", 400, "成绩必须在 0 ~ 100 之间", "score",
       "score > fullScore"},
      {"{\"items\":[{\"studentId\":1,\"subjectId\":1,\"score\":-0.01}]}", 400, "成绩必须在 0 ~ 100 之间", "score",
       "score < 0"},
      {"{\"items\":[{\"studentId\":1,\"subjectId\":1,\"score\":\"abc\"}]}", 400, "成绩必须是数字", "score",
       "score non-numeric"},
      {"{\"items\":[{\"studentId\":1,\"subjectId\":1,\"score\":true}]}", 400, "成绩必须是数字", "score",
       "score boolean rejected"},
      {"{\"items\":[{\"studentId\":99,\"subjectId\":1,\"score\":80}]}", 404, "学生 #99 不存在", NULL,
       "missing student"},
      {"{\"items\":[{\"studentId\":1,\"subjectId\":99,\"score\":80}]}", 404, "科目 #99 不存在", NULL,
       "missing subject"},
      {"{\"items\":[{\"studentId\":0,\"subjectId\":1,\"score\":80}]}", 400, "ID 不正确", "studentId",
       "studentId zero"},
      {"{\"items\":[{\"studentId\":1,\"subjectId\":\"x\",\"score\":80}]}", 400, "ID 不正确", "subjectId",
       "subjectId non-numeric"},
      {"{\"items\":{}}", 400, "items 必须是数组", "items", "items not array"},
      {"{}", 400, "items 必须是数组", "items", "items missing"},
  };
  for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
    char *in = mutate_input("scores.batch", 0, cases[i].payload, SNAP_B);
    Json *out = expect_error(invoke("mutate", in, NULL), cases[i].status, cases[i].message, cases[i].what);
    free(in);
    if (!out) continue;
    if (cases[i].field) expect_str(out, "field", cases[i].field, cases[i].what);
    json_free(out);
  }

  /* 超过 5000 条：400 */
  StrBuf in;
  sb_init(&in);
  sb_puts(&in, "{\"op\":\"scores.batch\",\"payload\":{\"items\":[");
  for (int i = 0; i < 5001; i++) {
    if (i) sb_putc(&in, ',');
    sb_puts(&in, "{\"studentId\":1,\"subjectId\":1,\"score\":1}");
  }
  sb_puts(&in, "]},\"snapshot\":");
  sb_puts(&in, SNAP_B);
  sb_putc(&in, '}');
  Json *out = expect_error(invoke("mutate", in.data, NULL), 400, "一次最多保存 5000 条成绩", "5001 items");
  sb_free(&in);
  if (out) json_free(out);
}

/* ---------- 4. compute 统计 ---------- */

static void check_student_totals(const Json *rec, const char *what, double total, int hasAvg, double avg, int hasRate,
                                 double rate, int hasAvgRate, double avgRate, int entered, int missing, int subjectCount) {
  const Json *t = jget(rec, "totals");
  if (!t || t->type != JSON_OBJECT) {
    test_failf("%s: missing totals", what);
    return;
  }
  expect_num(t, "total", total, what);
  if (hasAvg) expect_num(t, "average", avg, what); else expect_null(t, "average", what);
  if (hasRate) expect_num(t, "rate", rate, what); else expect_null(t, "rate", what);
  if (hasAvgRate) expect_num(t, "averageRate", avgRate, what); else expect_null(t, "averageRate", what);
  expect_int(t, "enteredCount", entered, what);
  expect_int(t, "missingCount", missing, what);
  expect_int(t, "subjectCount", subjectCount, what);
}

static void test_compute_totals(void) {
  test_begin("compute-totals");
  char *in = compute_input(SNAP_A, "{}", "{}", 0);
  Json *out = expect_ok(invoke("compute", in, NULL), "compute-totals");
  free(in);
  if (!out) return;
  expect_str(jget(out, "core"), "command", "compute", "compute core.command");
  Json *stats = jget(out, "stats");
  expect_int(stats, "studentCount", 4, "stats.studentCount");
  expect_int(stats, "subjectCount", 3, "stats.subjectCount");
  expect_int(stats, "scoreCount", 9, "stats.scoreCount");
  expect_int(stats, "expectedScoreCount", 12, "stats.expectedScoreCount");
  expect_num(stats, "completionRate", 75, "stats.completionRate");
  expect_str(jget(stats, "filters"), "className", "", "stats.filters.className");
  expect_str(jget(stats, "filters"), "groupName", "", "stats.filters.groupName");
  {
    const Json *th = jget(stats, "thresholds");
    expect_int(th, "pass", 60, "thresholds.pass");
    expect_int(th, "excellent", 90, "thresholds.excellent");
  }
  {
    const Json *ov = jget(stats, "overall");
    expect_num(ov, "averageRate", 66.78, "overall.averageRate");
    expect_num(ov, "passRate", 66.67, "overall.passRate");
    expect_num(ov, "excellentRate", 22.22, "overall.excellentRate");
  }
  {
    const Json *dist = jget(stats, "distribution");
    const Json *counts = jget(dist, "counts");
    expect_true(counts && counts->type == JSON_ARRAY && counts->count == 5, "distribution.counts length 5");
    if (counts && counts->type == JSON_ARRAY && counts->count == 5) {
      int exp[5] = {3, 3, 0, 1, 2};
      for (int i = 0; i < 5; i++) {
        if ((int)counts->items[i]->num != exp[i]) {
          test_failf("distribution.counts[%d] expected %d, got %d", i, exp[i], (int)counts->items[i]->num);
        }
      }
    }
    expect_int(dist, "total", 9, "distribution.total");
    const Json *labels = jget(dist, "labels");
    expect_true(labels && labels->type == JSON_ARRAY && labels->count == 5, "distribution.labels length 5");
    if (labels && labels->type == JSON_ARRAY && labels->count == 5) {
      expect_true(strcmp(labels->items[0]->str, "不及格 (<60%)") == 0, "labels[0]");
      expect_true(strcmp(labels->items[1]->str, "及格 (60–69%)") == 0, "labels[1] en dash");
      expect_true(strcmp(labels->items[2]->str, "中等 (70–79%)") == 0, "labels[2]");
      expect_true(strcmp(labels->items[3]->str, "良好 (80–89%)") == 0, "labels[3]");
      expect_true(strcmp(labels->items[4]->str, "优秀 (90–100%)") == 0, "labels[4]");
    }
  }
  {
    const Json *subs = jget(stats, "subjects");
    expect_true(subs && subs->type == JSON_ARRAY && subs->count == 3, "stats.subjects length 3");
    if (subs && subs->type == JSON_ARRAY && subs->count == 3) {
      expect_str(subs->items[0], "name", "高等数学", "subjects sorted by sortOrder");
      expect_int(subs->items[0], "id", 1, "subjects[0].id");
      expect_num(subs->items[0], "fullScore", 100, "subjects[0].fullScore");
      expect_int(subs->items[0], "count", 3, "subjects[0].count");
      expect_num(subs->items[0], "average", 65.67, "subjects[0].average");
      expect_num(subs->items[0], "averageRate", 65.67, "subjects[0].averageRate");
      expect_num(subs->items[0], "passRate", 66.67, "subjects[0].passRate");
      expect_num(subs->items[0], "excellentRate", 33.33, "subjects[0].excellentRate");
      expect_num(subs->items[0], "max", 92, "subjects[0].max");
      expect_num(subs->items[0], "min", 45, "subjects[0].min");

      expect_str(subs->items[1], "name", "大学英语", "subjects[1].name");
      expect_num(subs->items[1], "average", 66.67, "subjects[1].average");
      expect_num(subs->items[1], "passRate", 66.67, "subjects[1].passRate");
      expect_num(subs->items[1], "excellentRate", 0, "subjects[1].excellentRate");
      expect_num(subs->items[1], "max", 88, "subjects[1].max");
      expect_num(subs->items[1], "min", 52, "subjects[1].min");

      expect_str(subs->items[2], "name", "C语言程序设计", "subjects[2].name");
      expect_num(subs->items[2], "average", 68, "subjects[2].average");
      expect_num(subs->items[2], "passRate", 66.67, "subjects[2].passRate");
      expect_num(subs->items[2], "excellentRate", 33.33, "subjects[2].excellentRate");
      expect_num(subs->items[2], "max", 95, "subjects[2].max");
      expect_num(subs->items[2], "min", 49, "subjects[2].min");
    }
  }

  Json *students = jget(out, "students");
  expect_true(students && students->type == JSON_ARRAY && students->count == 4, "students length 4");
  if (students && students->type == JSON_ARRAY && students->count == 4) {
    /* 默认排序：班级→学号 */
    const Json *s1 = students->items[0];
    const Json *s2 = students->items[1];
    const Json *s3 = students->items[2];
    const Json *s4 = students->items[3];
    expect_int(s1, "id", 1, "default order[0]");
    expect_int(s2, "id", 2, "default order[1]");
    expect_int(s3, "id", 3, "default order[2]");
    expect_int(s4, "id", 4, "default order[3]");
    expect_str(s1, "studentNo", "2023001", "student.studentNo");
    expect_str(s1, "name", "张三", "student.name");
    expect_str(s1, "gender", "男", "student.gender");
    expect_str(s1, "className", "计科2301", "student.className");
    expect_str(s1, "groupName", "1组", "student.groupName");
    expect_str(s1, "createdAt", "2026-01-01T00:00:00.000Z", "student.createdAt");
    expect_str(s1, "updatedAt", "2026-01-01T00:00:00.000Z", "student.updatedAt");
    const Json *scores1 = jget(s1, "scores");
    expect_true(scores1 && scores1->type == JSON_OBJECT && scores1->count == 3, "s1.scores has 3 keys");
    expect_num(scores1, "1", 92, "s1.scores.1");
    expect_num(scores1, "2", 88, "s1.scores.2");
    expect_num(scores1, "3", 95, "s1.scores.3");
    check_student_totals(s1, "s1", 275, 1, 91.67, 1, 91.67, 1, 91.67, 3, 0, 3);
    expect_int(s1, "rank", 1, "s1.rank");
    check_student_totals(s2, "s2", 180, 1, 60, 1, 60, 1, 60, 3, 0, 3);
    expect_int(s2, "rank", 2, "s2.rank");
    check_student_totals(s3, "s3", 146, 1, 48.67, 1, 48.67, 1, 48.67, 3, 0, 3);
    expect_int(s3, "rank", 3, "s3.rank");
    check_student_totals(s4, "s4", 0, 1, 0, 1, 0, 0, 0, 0, 3, 3);
    expect_int(s4, "rank", 4, "s4.rank");
    const Json *scores4 = jget(s4, "scores");
    expect_true(scores4 && scores4->type == JSON_OBJECT && scores4->count == 0, "s4.scores empty");
  }

  {
    const Json *ranking = jget(stats, "ranking");
    expect_true(ranking && ranking->type == JSON_ARRAY && ranking->count == 4, "stats.ranking length 4");
    if (ranking && ranking->type == JSON_ARRAY && ranking->count == 4) {
      int ids[4] = {1, 2, 3, 4};
      int ranks[4] = {1, 2, 3, 4};
      for (int i = 0; i < 4; i++) {
        expect_int(ranking->items[i], "id", ids[i], "ranking id order");
        expect_int(ranking->items[i], "rank", ranks[i], "ranking rank");
      }
      const Json *r0 = ranking->items[0];
      expect_str(r0, "studentNo", "2023001", "ranking[0].studentNo");
      expect_str(r0, "name", "张三", "ranking[0].name");
      expect_str(r0, "gender", "男", "ranking[0].gender");
      expect_str(r0, "className", "计科2301", "ranking[0].className");
      expect_str(r0, "groupName", "1组", "ranking[0].groupName");
      expect_true(jget(r0, "scores") == NULL, "ranking entries omit scores");
      const Json *t0 = jget(r0, "totals");
      expect_num(t0, "total", 275, "ranking[0].totals.total");
      expect_num(t0, "average", 91.67, "ranking[0].totals.average");
    }
  }
  expect_null(out, "personal", "personal null when focusStudentId 0");
  json_free(out);
}

static void test_compute_classes_groups(void) {
  test_begin("compute-classes-groups");
  char *in = compute_input(SNAP_A, "{}", "{}", 0);
  Json *out = expect_ok(invoke("compute", in, NULL), "compute-classes-groups");
  free(in);
  if (!out) return;
  Json *stats = jget(out, "stats");
  const Json *classes = jget(stats, "classes");
  expect_true(classes && classes->type == JSON_ARRAY && classes->count == 2, "classes length 2");
  if (classes && classes->type == JSON_ARRAY && classes->count == 2) {
    const Json *c0 = classes->items[0];
    const Json *c1 = classes->items[1];
    expect_str(c0, "className", "计科2301", "classes sorted asc [0]");
    expect_int(c0, "studentCount", 2, "class 计科2301 studentCount");
    expect_int(c0, "scoreCount", 6, "class 计科2301 scoreCount");
    expect_num(c0, "averageRate", 75.83, "class 计科2301 averageRate");
    expect_num(c0, "passRate", 100, "class 计科2301 passRate");
    expect_num(c0, "excellentRate", 33.33, "class 计科2301 excellentRate");
    expect_str(c1, "className", "计科2302", "classes sorted asc [1]");
    expect_int(c1, "studentCount", 2, "class 计科2302 studentCount");
    expect_int(c1, "scoreCount", 3, "class 计科2302 scoreCount");
    expect_num(c1, "averageRate", 48.67, "class 计科2302 averageRate");
    expect_num(c1, "passRate", 0, "class 计科2302 passRate");
    expect_num(c1, "excellentRate", 0, "class 计科2302 excellentRate");
  }
  const Json *groups = jget(stats, "groups");
  expect_true(groups && groups->type == JSON_ARRAY && groups->count == 2, "groups length 2");
  if (groups && groups->type == JSON_ARRAY && groups->count == 2) {
    const Json *g0 = groups->items[0];
    const Json *g1 = groups->items[1];
    expect_str(g0, "groupName", "1组", "groups sorted asc [0]");
    expect_int(g0, "studentCount", 2, "group 1组 studentCount");
    expect_int(g0, "scoreCount", 6, "group 1组 scoreCount");
    expect_num(g0, "averageRate", 75.83, "group 1组 averageRate");
    expect_num(g0, "passRate", 100, "group 1组 passRate");
    expect_num(g0, "excellentRate", 33.33, "group 1组 excellentRate");
    expect_str(g1, "groupName", "2组", "groups sorted asc [1]");
    expect_int(g1, "studentCount", 2, "group 2组 studentCount");
    expect_int(g1, "scoreCount", 3, "group 2组 scoreCount");
    expect_num(g1, "averageRate", 48.67, "group 2组 averageRate");
    expect_num(g1, "passRate", 0, "group 2组 passRate");
    expect_num(g1, "excellentRate", 0, "group 2组 excellentRate");
  }
  json_free(out);
}

static void test_compute_ranking_ties(void) {
  test_begin("compute-ranking-ties");
  char *in = compute_input(SNAP_B, "{}", "{}", 0);
  Json *out = expect_ok(invoke("compute", in, NULL), "compute-ranking-ties");
  free(in);
  if (!out) return;
  Json *stats = jget(out, "stats");
  const Json *ranking = jget(stats, "ranking");
  expect_true(ranking && ranking->type == JSON_ARRAY && ranking->count == 5, "ranking length 5");
  if (ranking && ranking->type == JSON_ARRAY && ranking->count == 5) {
    int ids[5] = {1, 2, 3, 4, 5};
    int ranks[5] = {1, 2, 2, 4, 5};
    for (int i = 0; i < 5; i++) {
      expect_int(ranking->items[i], "id", ids[i], "tie ranking id order");
      expect_int(ranking->items[i], "rank", ranks[i], "tie ranking rank (1,2,2,4,5)");
    }
    expect_num(jget(ranking->items[0], "totals"), "total", 200, "ranking[0] total 200");
    expect_num(jget(ranking->items[1], "totals"), "total", 150, "ranking[1] total 150");
    expect_num(jget(ranking->items[2], "totals"), "total", 150, "ranking[2] total 150");
    expect_num(jget(ranking->items[3], "totals"), "total", 100, "ranking[3] total 100");
    check_student_totals(ranking->items[4], "ranking[4] (戊)", 0, 1, 0, 1, 0, 0, 0, 0, 2, 2);
  }
  const Json *students = jget(out, "students");
  expect_array_len(out, "students", 5, "tie students length");
  if (students && students->type == JSON_ARRAY && students->count == 5) {
    int order[5] = {1, 4, 2, 3, 5};
    for (int i = 0; i < 5; i++) expect_int(students->items[i], "id", order[i], "default order with classes");
    expect_int(students->items[2], "rank", 2, "students rank ties");
    expect_int(students->items[3], "rank", 2, "students rank ties");
  }
  {
    const Json *classes = jget(stats, "classes");
    expect_true(classes && classes->type == JSON_ARRAY && classes->count == 2, "classes length 2");
    if (classes && classes->type == JSON_ARRAY && classes->count == 2) {
      expect_str(classes->items[0], "className", "A班", "class A班 first");
      expect_int(classes->items[0], "studentCount", 2, "A班 studentCount");
      expect_int(classes->items[0], "scoreCount", 4, "A班 scoreCount");
      expect_num(classes->items[0], "averageRate", 75, "A班 averageRate");
      expect_num(classes->items[0], "passRate", 50, "A班 passRate");
      expect_num(classes->items[0], "excellentRate", 50, "A班 excellentRate");
      expect_str(classes->items[1], "className", "B班", "class B班 second");
      expect_int(classes->items[1], "studentCount", 3, "B班 studentCount includes no-score student");
      expect_int(classes->items[1], "scoreCount", 4, "B班 scoreCount");
      expect_num(classes->items[1], "averageRate", 75, "B班 averageRate");
      expect_num(classes->items[1], "passRate", 100, "B班 passRate");
      expect_num(classes->items[1], "excellentRate", 0, "B班 excellentRate");
    }
  }
  {
    const Json *ov = jget(stats, "overall");
    expect_num(ov, "averageRate", 75, "SNAP_B overall averageRate");
    expect_num(ov, "passRate", 75, "SNAP_B overall passRate");
    expect_num(ov, "excellentRate", 25, "SNAP_B overall excellentRate");
    const Json *counts = jget(jget(stats, "distribution"), "counts");
    if (counts && counts->type == JSON_ARRAY && counts->count == 5) {
      int exp[5] = {2, 0, 2, 2, 2};
      for (int i = 0; i < 5; i++) {
        if ((int)counts->items[i]->num != exp[i]) test_failf("SNAP_B distribution[%d] expected %d", i, exp[i]);
      }
    }
  }
  json_free(out);
}

static void test_compute_sort(void) {
  test_begin("compute-sort");
  struct {
    const char *snapshot;
    const char *sortJson;
    const int *expected;
    int count;
    const char *what;
  } cases[] = {
      {SNAP_B, "{\"by\":\"total\"}", (const int[]){1, 2, 3, 4, 5}, 5, "sort total desc default"},
      {SNAP_B, "{\"by\":\"total\",\"order\":\"asc\"}", (const int[]){5, 4, 2, 3, 1}, 5, "sort total asc"},
      {SNAP_B, "{\"by\":\"average\"}", (const int[]){1, 2, 3, 4, 5}, 5, "sort average desc default"},
      {SNAP_B, "{\"by\":\"rate\",\"order\":\"asc\"}", (const int[]){5, 4, 2, 3, 1}, 5, "sort rate asc"},
      {SNAP_B, "{\"by\":\"subject\",\"subjectId\":1}", (const int[]){1, 2, 3, 4, 5}, 5, "sort subject desc, missing last"},
      {SNAP_B, "{\"by\":\"subject\",\"subjectId\":1,\"order\":\"asc\"}", (const int[]){4, 3, 2, 1, 5}, 5,
       "sort subject asc, missing last"},
      {SNAP_B, "{\"by\":\"studentNo\",\"order\":\"asc\"}", (const int[]){1, 2, 3, 4, 5}, 5, "sort studentNo asc"},
      {SNAP_B, "{\"by\":\"studentNo\",\"order\":\"desc\"}", (const int[]){5, 4, 3, 2, 1}, 5, "sort studentNo desc"},
      {SNAP_B, "{\"by\":\"class\",\"order\":\"desc\"}", (const int[]){2, 3, 5, 1, 4}, 5, "sort class desc"},
      {SNAP_B, "{\"by\":\"group\",\"order\":\"asc\"}", (const int[]){1, 2, 3, 4, 5}, 5, "sort group asc"},
      /* name 排序使用 ASCII 大小写不敏感；中文按 UTF-8 码点序（见 README） */
      {"{\"subjects\":[],\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"Charlie\"},"
       "{\"id\":2,\"studentNo\":\"s2\",\"name\":\"alice\"},{\"id\":3,\"studentNo\":\"s3\",\"name\":\"Bob\"}],\"scores\":[]}",
       "{\"by\":\"name\"}", (const int[]){2, 3, 1}, 3, "sort name asc (ASCII CI)"},
      {"{\"subjects\":[],\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"Charlie\"},"
       "{\"id\":2,\"studentNo\":\"s2\",\"name\":\"alice\"},{\"id\":3,\"studentNo\":\"s3\",\"name\":\"Bob\"}],\"scores\":[]}",
       "{\"by\":\"name\",\"order\":\"desc\"}", (const int[]){1, 3, 2}, 3, "sort name desc"},
      /* 空班级排最后；未分班/未分组最后 */
      {"{\"subjects\":[],\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"无班级\",\"className\":\"\",\"groupName\":\"\"},"
       "{\"id\":2,\"studentNo\":\"s2\",\"name\":\"有班级\",\"className\":\"X班\",\"groupName\":\"Y组\"}],\"scores\":[]}",
       "{}", (const int[]){2, 1}, 2, "default sort empty class last"},
      {"{\"subjects\":[],\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"无班级\",\"className\":\"\",\"groupName\":\"\"},"
       "{\"id\":2,\"studentNo\":\"s2\",\"name\":\"有班级\",\"className\":\"X班\",\"groupName\":\"Y组\"}],\"scores\":[]}",
       "{\"by\":\"class\",\"order\":\"asc\"}", (const int[]){2, 1}, 2, "class sort empty class last"},
  };
  for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
    char *in = compute_input(cases[i].snapshot, "{}", cases[i].sortJson, 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (!out) continue;
    expect_ok(out, cases[i].what);
    check_ids(out, "students", cases[i].expected, cases[i].count, cases[i].what);
    json_free(out);
  }

  /* 空班级快照的 classes/groups 归并：X班 + 未分班；未分组只有一项 */
  char *in = compute_input(
      "{\"subjects\":[],\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"无班级\",\"className\":\"\",\"groupName\":\"\"},"
      "{\"id\":2,\"studentNo\":\"s2\",\"name\":\"有班级\",\"className\":\"X班\",\"groupName\":\"Y组\"}],\"scores\":[]}",
      "{}", "{}", 0);
  Json *out = invoke("compute", in, NULL);
  free(in);
  if (out) {
    Json *stats = jget(out, "stats");
    const Json *classes = jget(stats, "classes");
    expect_true(classes && classes->type == JSON_ARRAY && classes->count == 2, "unassigned classes length 2");
    if (classes && classes->type == JSON_ARRAY && classes->count == 2) {
      expect_str(classes->items[0], "className", "X班", "class X班 first");
      expect_str(classes->items[1], "className", "未分班", "未分班 last");
      expect_int(classes->items[1], "studentCount", 1, "未分班 studentCount");
      expect_int(classes->items[1], "scoreCount", 0, "未分班 scoreCount");
      expect_null(classes->items[1], "averageRate", "未分班 averageRate null");
      expect_null(classes->items[1], "passRate", "未分班 passRate null");
      expect_null(classes->items[1], "excellentRate", "未分班 excellentRate null");
    }
    const Json *groups = jget(stats, "groups");
    expect_true(groups && groups->type == JSON_ARRAY && groups->count == 2, "groups length 2");
    if (groups && groups->type == JSON_ARRAY && groups->count == 2) {
      expect_str(groups->items[0], "groupName", "Y组", "group Y组 first");
      expect_str(groups->items[1], "groupName", "未分组", "未分组 last");
    }
    json_free(out);
  }
}

static void test_compute_filters(void) {
  test_begin("compute-filters");
  {
    char *in = compute_input(SNAP_B, "{\"className\":\"B班\"}", "{}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      expect_ok(out, "filter className");
      Json *stats = jget(out, "stats");
      expect_int(stats, "studentCount", 3, "filter B班 studentCount");
      expect_int(stats, "scoreCount", 4, "filter B班 scoreCount");
      expect_int(stats, "expectedScoreCount", 6, "filter B班 expectedScoreCount");
      expect_num(stats, "completionRate", 66.67, "filter B班 completionRate");
      expect_str(jget(stats, "filters"), "className", "B班", "filter echo className");
      int ids[3] = {2, 3, 5};
      check_ids(out, "students", ids, 3, "filter B班 students");
      int rids[3] = {2, 3, 5};
      int rranks[3] = {1, 1, 3};
      const Json *ranking = jget(stats, "ranking");
      expect_true(ranking && ranking->type == JSON_ARRAY && ranking->count == 3, "filter B班 ranking length");
      if (ranking && ranking->type == JSON_ARRAY && ranking->count == 3) {
        for (int i = 0; i < 3; i++) {
          expect_int(ranking->items[i], "id", rids[i], "filter B班 ranking id");
          expect_int(ranking->items[i], "rank", rranks[i], "filter B班 ranking rank (1,1,3)");
        }
      }
      const Json *classes = jget(stats, "classes");
      expect_true(classes && classes->type == JSON_ARRAY && classes->count == 1, "filter B班 classes length 1");
      if (classes && classes->type == JSON_ARRAY && classes->count == 1) {
        expect_str(classes->items[0], "className", "B班", "filter B班 class name");
        expect_int(classes->items[0], "studentCount", 3, "filter B班 class studentCount");
        expect_int(classes->items[0], "scoreCount", 4, "filter B班 class scoreCount");
        expect_num(classes->items[0], "averageRate", 75, "filter B班 class averageRate");
        expect_num(classes->items[0], "passRate", 100, "filter B班 class passRate");
        expect_num(classes->items[0], "excellentRate", 0, "filter B班 class excellentRate");
      }
      const Json *groups = jget(stats, "groups");
      expect_true(groups && groups->type == JSON_ARRAY && groups->count == 2, "filter B班 groups length 2");
      if (groups && groups->type == JSON_ARRAY && groups->count == 2) {
        expect_str(groups->items[0], "groupName", "1组", "filter B班 group 1组");
        expect_int(groups->items[0], "studentCount", 1, "filter B班 group 1组 studentCount");
        expect_int(groups->items[0], "scoreCount", 2, "filter B班 group 1组 scoreCount");
        expect_str(groups->items[1], "groupName", "2组", "filter B班 group 2组");
        expect_int(groups->items[1], "studentCount", 2, "filter B班 group 2组 studentCount");
        expect_int(groups->items[1], "scoreCount", 2, "filter B班 group 2组 scoreCount");
      }
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"groupName\":\"2组\"}", "{}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      /* 默认排序仍按 班级→学号：A班 丁 在前，B班 丙、戊 随后 */
      int ids[3] = {4, 3, 5};
      check_ids(out, "students", ids, 3, "filter group 2组 (default sort)");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"search\":\"b班\"}", "{}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      int ids[3] = {2, 3, 5};
      check_ids(out, "students", ids, 3, "search class CI");
      expect_int(jget(out, "stats"), "studentCount", 3, "search class count");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"search\":\"2023003\"}", "{}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      int ids[1] = {3};
      check_ids(out, "students", ids, 1, "search studentNo");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"search\":\"戊\"}", "{}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      int ids[1] = {5};
      check_ids(out, "students", ids, 1, "search name");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"search\":\"zzz-no-match\"}", "{}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      expect_ok(out, "search no match");
      Json *stats = jget(out, "stats");
      expect_int(stats, "studentCount", 0, "no-match studentCount 0");
      expect_int(stats, "scoreCount", 0, "no-match scoreCount 0");
      expect_int(stats, "expectedScoreCount", 0, "no-match expectedScoreCount 0");
      expect_null(stats, "completionRate", "no-match completionRate null");
      expect_null(jget(stats, "overall"), "averageRate", "no-match averageRate null");
      expect_null(jget(stats, "overall"), "passRate", "no-match passRate null");
      expect_null(jget(stats, "overall"), "excellentRate", "no-match excellentRate null");
      expect_array_len(stats, "ranking", 0, "no-match ranking []");
      expect_array_len(stats, "subjects", 2, "no-match subjects still listed");
      if (jget(stats, "subjects") && jget(stats, "subjects")->type == JSON_ARRAY) {
        const Json *s0 = jget(stats, "subjects")->items[0];
        expect_int(s0, "count", 0, "no-match subject count 0");
        expect_null(s0, "average", "no-match subject average null");
        expect_null(s0, "averageRate", "no-match subject averageRate null");
        expect_null(s0, "passRate", "no-match subject passRate null");
        expect_null(s0, "excellentRate", "no-match subject excellentRate null");
        expect_null(s0, "max", "no-match subject max null");
        expect_null(s0, "min", "no-match subject min null");
      }
      expect_array_len(stats, "classes", 0, "no-match classes []");
      expect_array_len(stats, "groups", 0, "no-match groups []");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"className\":\"A班\",\"groupName\":\"2组\"}", "{\"by\":\"total\"}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      int ids[1] = {4};
      check_ids(out, "students", ids, 1, "combined filters A班+2组");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{\"className\":\"A班\"}", "{\"by\":\"total\",\"order\":\"desc\"}", 0);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      int ids[2] = {1, 4};
      check_ids(out, "students", ids, 2, "filter A班 sorted total desc");
      int ranks[2] = {1, 2};
      check_ranks(out, "students", ranks, 2, "filter A班 ranks based on subset");
      json_free(out);
    }
  }
}

static void test_compute_personal(void) {
  test_begin("compute-personal");
  {
    /* 焦点学生在过滤集合之外，personal 仍按全量学生计算 */
    char *in = compute_input(SNAP_B, "{\"className\":\"A班\"}", "{}", 3);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      expect_ok(out, "personal focus 3 filtered");
      const Json *p = jget(out, "personal");
      expect_int(p, "classRank", 1, "focus 3 classRank");
      expect_int(p, "gradeRank", 2, "focus 3 gradeRank");
      expect_int(p, "classSize", 3, "focus 3 classSize");
      expect_int(p, "gradeSize", 5, "focus 3 gradeSize");
      int ids[2] = {1, 4};
      check_ids(out, "students", ids, 2, "filters still applied to students");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{}", "{}", 1);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      const Json *p = jget(out, "personal");
      expect_int(p, "classRank", 1, "focus 1 classRank");
      expect_int(p, "gradeRank", 1, "focus 1 gradeRank");
      expect_int(p, "classSize", 2, "focus 1 classSize");
      expect_int(p, "gradeSize", 5, "focus 1 gradeSize");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{}", "{}", 5);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      const Json *p = jget(out, "personal");
      expect_int(p, "classRank", 3, "focus 5 classRank");
      expect_int(p, "gradeRank", 5, "focus 5 gradeRank");
      expect_int(p, "classSize", 3, "focus 5 classSize");
      expect_int(p, "gradeSize", 5, "focus 5 gradeSize");
      json_free(out);
    }
  }
  {
    char *in = compute_input(SNAP_B, "{}", "{}", 999);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      const Json *p = jget(out, "personal");
      expect_null(p, "classRank", "focus missing classRank null");
      expect_null(p, "gradeRank", "focus missing gradeRank null");
      expect_int(p, "classSize", 0, "focus missing classSize 0");
      expect_int(p, "gradeSize", 5, "focus missing gradeSize all");
      json_free(out);
    }
  }
  {
    /* 空班级学生：班级排名按全体计算 */
    const char *snap =
        "{\"subjects\":[{\"id\":1,\"name\":\"数学\",\"fullScore\":100,\"sortOrder\":1}],"
        "\"students\":[{\"id\":1,\"studentNo\":\"s1\",\"name\":\"无班级\",\"className\":\"\",\"groupName\":\"\"},"
        "{\"id\":2,\"studentNo\":\"s2\",\"name\":\"有班级\",\"className\":\"X班\",\"groupName\":\"\"}],"
        "\"scores\":[{\"studentId\":1,\"subjectId\":1,\"score\":90},{\"studentId\":2,\"subjectId\":1,\"score\":100}]}";
    char *in = compute_input(snap, "{}", "{}", 1);
    Json *out = invoke("compute", in, NULL);
    free(in);
    if (out) {
      const Json *p = jget(out, "personal");
      expect_int(p, "classRank", 2, "empty class classRank = grade rank");
      expect_int(p, "gradeRank", 2, "empty class gradeRank");
      expect_int(p, "classSize", 2, "empty class classSize = all");
      expect_int(p, "gradeSize", 2, "empty class gradeSize");
      json_free(out);
    }
  }
}

static void test_compute_empty(void) {
  test_begin("compute-empty");
  char *in = compute_input("{\"students\":[],\"subjects\":[],\"scores\":[]}", "{}", "{}", 0);
  Json *out = invoke("compute", in, NULL);
  free(in);
  if (!out) return;
  expect_ok(out, "compute-empty");
  Json *stats = jget(out, "stats");
  expect_int(stats, "studentCount", 0, "empty studentCount");
  expect_int(stats, "subjectCount", 0, "empty subjectCount");
  expect_int(stats, "scoreCount", 0, "empty scoreCount");
  expect_int(stats, "expectedScoreCount", 0, "empty expectedScoreCount");
  expect_null(stats, "completionRate", "empty completionRate null");
  expect_null(jget(stats, "overall"), "averageRate", "empty overall averageRate null");
  expect_null(jget(stats, "overall"), "passRate", "empty overall passRate null");
  expect_null(jget(stats, "overall"), "excellentRate", "empty overall excellentRate null");
  expect_array_len(stats, "subjects", 0, "empty subjects []");
  expect_array_len(stats, "classes", 0, "empty classes []");
  expect_array_len(stats, "groups", 0, "empty groups []");
  expect_array_len(stats, "ranking", 0, "empty ranking []");
  expect_array_len(out, "students", 0, "empty students []");
  expect_null(out, "personal", "empty personal null");
  const Json *dist = jget(stats, "distribution");
  const Json *counts = jget(dist, "counts");
  if (counts && counts->type == JSON_ARRAY && counts->count == 5) {
    for (int i = 0; i < 5; i++) {
      if ((int)counts->items[i]->num != 0) test_failf("empty distribution counts[%d] != 0", i);
    }
  } else {
    test_failf("empty distribution counts missing");
  }
  expect_int(dist, "total", 0, "empty distribution total");
  json_free(out);
}

/* ---------- 5. CSV ---------- */

#define UTF8_BOM "\xEF\xBB\xBF"

static char *csv_input(const char *csv) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"csv\":");
  json_write_string(&sb, csv);
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

static void test_csv_export(void) {
  test_begin("csv-export");
  {
    const char *in =
        "{\"headers\":[\"学号\",\"姓名\",\"备注\"],"
        "\"rows\":[[\"2023001\",\"张三\",\"a,b\"],[\"2023002\",\"李\\\"四\\\"\",\"多行\\r\\n文本\"],"
        "[\"2023003\",\"王五\",\"\"],[\"2023004\",\"赵六\",null]],\"bom\":true}";
    Json *out = expect_ok(invoke("csv.export", in, NULL), "csv-export");
    if (out) {
      const char *expected =
          UTF8_BOM "学号,姓名,备注\r\n"
                   "2023001,张三,\"a,b\"\r\n"
                   "2023002,\"李\"\"四\"\"\",\"多行\r\n文本\"\r\n"
                   "2023003,王五,\r\n"
                   "2023004,赵六,\r\n";
      expect_str(out, "csv", expected, "csv-export content (BOM/quotes/commas/CRLF)");
      json_free(out);
    }
  }
  {
    Json *out = expect_ok(invoke("csv.export", "{\"headers\":[\"A\",\"B\"],\"rows\":[[\"1\",\"x\"]],\"bom\":false}",
                                 NULL),
                          "csv-export bom false");
    if (out) {
      expect_str(out, "csv", "A,B\r\n1,x\r\n", "csv-export without BOM");
      json_free(out);
    }
  }
  {
    Json *out = expect_ok(
        invoke("csv.export", "{\"headers\":[\"总分\",\"平均分\"],\"rows\":[[275,91.666]],\"bom\":false}", NULL),
        "csv-export numbers");
    if (out) {
      expect_str(out, "csv", "总分,平均分\r\n275,91.67\r\n", "csv-export numeric cells");
      json_free(out);
    }
  }
}

static void test_csv_parse_students(void) {
  test_begin("csv-parse-students");
  {
    const char *csv =
        UTF8_BOM "学号,姓名,性别,班级,小组,备注\r\n"
                 "2023100,导入学生,女,导入班,1组,CSV 导入\r\n"
                 "2023101,,男,导入班,1组,缺少姓名\r\n"
                 "\r\n"
                 "2023102,\"李,四\",m,\"引号\"\"测试\",1组,\"多行\n备注\"\r\n";
    char *in = csv_input(csv);
    Json *out = expect_ok(invoke("csv.students", in, NULL), "csv.students quoted");
    free(in);
    if (!out) return;
    expect_int(out, "total", 3, "csv.students total");
    expect_int(out, "errorCount", 1, "csv.students errorCount");
    const Json *cols = jget(out, "columns");
    expect_int(cols, "studentNo", 0, "columns.studentNo");
    expect_int(cols, "name", 1, "columns.name");
    expect_int(cols, "gender", 2, "columns.gender");
    expect_int(cols, "className", 3, "columns.className");
    expect_int(cols, "groupName", 4, "columns.groupName");
    expect_int(cols, "notes", 5, "columns.notes");
    const Json *rows = jget(out, "rows");
    expect_true(rows && rows->type == JSON_ARRAY && rows->count == 3, "csv.students rows length 3");
    if (rows && rows->type == JSON_ARRAY && rows->count == 3) {
      const Json *r0 = rows->items[0];
      const Json *r1 = rows->items[1];
      const Json *r2 = rows->items[2];
      expect_int(r0, "line", 2, "row0 line 2");
      expect_str(r0, "studentNo", "2023100", "row0 studentNo");
      expect_str(r0, "name", "导入学生", "row0 name");
      expect_str(r0, "gender", "女", "row0 gender");
      expect_str(r0, "className", "导入班", "row0 className");
      expect_str(r0, "notes", "CSV 导入", "row0 notes");
      expect_array_len(r0, "errors", 0, "row0 errors empty");

      expect_int(r1, "line", 3, "row1 line 3");
      expect_str(r1, "studentNo", "2023101", "row1 studentNo");
      expect_str(r1, "name", "", "row1 name empty");
      expect_str(r1, "gender", "男", "row1 gender");
      expect_array_len(r1, "errors", 1, "row1 errors length");
      const Json *e1 = jget(r1, "errors");
      if (e1 && e1->type == JSON_ARRAY && e1->count == 1) {
        expect_true(strcmp(e1->items[0]->str, "姓名不能为空") == 0, "row1 first error = 姓名不能为空");
      }

      /* 逻辑行号：中间空行被忽略，第 4 条数据行 line=4；引号内逗号/引号/换行均保留 */
      expect_int(r2, "line", 4, "row2 logical line 4");
      expect_str(r2, "studentNo", "2023102", "row2 studentNo");
      expect_str(r2, "name", "李,四", "row2 name with comma");
      expect_str(r2, "gender", "男", "row2 gender m -> 男");
      expect_str(r2, "className", "引号\"测试", "row2 className escaped quotes");
      expect_str(r2, "notes", "多行\n备注", "row2 notes with newline");
      expect_array_len(r2, "errors", 0, "row2 errors empty");
    }
    json_free(out);
  }
  {
    /* Tab 分隔 + 别名 + 大小写 + 空白归一化 */
    const char *csv = "student_no\tName\tSex\tClass_Name\tGroup_Name\tNotes\nA001\t张三\tF\t1班\t2组\tx\n";
    char *in = csv_input(csv);
    Json *out = expect_ok(invoke("csv.students", in, NULL), "csv.students tab+aliases");
    free(in);
    if (out) {
      expect_int(out, "total", 1, "tab total");
      expect_int(out, "errorCount", 0, "tab errorCount");
      const Json *cols = jget(out, "columns");
      expect_int(cols, "studentNo", 0, "tab columns.studentNo");
      expect_int(cols, "name", 1, "tab columns.name");
      expect_int(cols, "gender", 2, "tab columns.gender");
      expect_int(cols, "className", 3, "tab columns.className");
      expect_int(cols, "groupName", 4, "tab columns.groupName");
      expect_int(cols, "notes", 5, "tab columns.notes");
      const Json *rows = jget(out, "rows");
      if (rows && rows->type == JSON_ARRAY && rows->count == 1) {
        expect_str(rows->items[0], "studentNo", "A001", "tab row studentNo");
        expect_str(rows->items[0], "name", "张三", "tab row name");
        expect_str(rows->items[0], "gender", "女", "tab row gender F -> 女");
        expect_str(rows->items[0], "notes", "x", "tab row notes");
      } else {
        test_failf("tab rows missing");
      }
      json_free(out);
    }
  }
  {
    /* 缺可选列输出 null；表头含空白/全角空格仍可识别；同名别名取首列 */
    const char *csv = " 学 号 , 姓 名 \n2023001,张三\n";
    char *in = csv_input(csv);
    Json *out = expect_ok(invoke("csv.students", in, NULL), "csv.students nullable columns");
    free(in);
    if (out) {
      expect_int(out, "total", 1, "nullable total");
      const Json *rows = jget(out, "rows");
      if (rows && rows->type == JSON_ARRAY && rows->count == 1) {
        const Json *r = rows->items[0];
        expect_str(r, "studentNo", "2023001", "nullable studentNo");
        expect_str(r, "name", "张三", "nullable name");
        expect_null(r, "gender", "nullable gender null");
        expect_null(r, "className", "nullable className null");
        expect_null(r, "groupName", "nullable groupName null");
        expect_null(r, "notes", "nullable notes null");
        expect_array_len(r, "errors", 0, "nullable errors empty");
      } else {
        test_failf("nullable rows missing");
      }
      const Json *cols = jget(out, "columns");
      expect_true(cols && cols->type == JSON_OBJECT && cols->count == 2, "columns only known present columns");
      json_free(out);
    }
  }
  {
    const char *csv = "学号,姓名,Name\n2023001,张三,李四\n";
    char *in = csv_input(csv);
    Json *out = expect_ok(invoke("csv.students", in, NULL), "csv.students first alias wins");
    free(in);
    if (out) {
      const Json *rows = jget(out, "rows");
      if (rows && rows->type == JSON_ARRAY && rows->count == 1) {
        expect_str(rows->items[0], "name", "张三", "first 姓名 column wins");
      } else {
        test_failf("first alias rows missing");
      }
      json_free(out);
    }
  }
}

static void test_csv_students_validation(void) {
  test_begin("csv-students-validation");
  {
    /* 逐行首错即停 + 长度/性别校验（按码点） */
    StrBuf csv;
    sb_init(&csv);
    char bigNo[64];
    char bigClass[256];
    char bigNotes[2048];
    repeat_utf8(bigNo, sizeof(bigNo), "1", 41);
    repeat_utf8(bigClass, sizeof(bigClass), "班", 61);
    repeat_utf8(bigNotes, sizeof(bigNotes), "备", 501);
    sb_puts(&csv, "学号,姓名,性别,班级,小组,备注\r\n");
    sb_puts(&csv, bigNo);
    sb_puts(&csv, ",超长学号,男,班,1组,\r\n");
    sb_puts(&csv, "a2,,男,班,1组,\r\n");
    sb_puts(&csv, "a3,性别错误,未知,班,1组,\r\n");
    sb_puts(&csv, "a4,超长班级,男,");
    sb_puts(&csv, bigClass);
    sb_puts(&csv, ",1组,\r\n");
    sb_puts(&csv, "a5,超长备注,男,班,1组,");
    sb_puts(&csv, bigNotes);
    sb_puts(&csv, "\r\n");
    sb_puts(&csv, "a6,正常,其他,班,1组,ok\r\n");
    char *in = csv_input(csv.data);
    Json *out = expect_ok(invoke("csv.students", in, NULL), "csv.students validation");
    free(in);
    sb_free(&csv);
    if (out) {
      expect_int(out, "total", 6, "csv validation total");
      expect_int(out, "errorCount", 5, "csv validation errorCount");
      const Json *rows = jget(out, "rows");
      if (rows && rows->type == JSON_ARRAY && rows->count == 6) {
        const char *expected[6] = {"学号不能超过 40 个字符", "姓名不能为空", "性别只能是 男 / 女 / 其他",
                                   "班级不能超过 60 个字符", "备注不能超过 500 个字符", NULL};
        for (int i = 0; i < 6; i++) {
          const Json *r = rows->items[i];
          const Json *errs = jget(r, "errors");
          if (expected[i] == NULL) {
            if (!errs || errs->type != JSON_ARRAY || errs->count != 0) test_failf("row %d expected no errors", i);
          } else {
            if (!errs || errs->type != JSON_ARRAY || errs->count != 1 ||
                strcmp(errs->items[0]->str, expected[i]) != 0) {
              test_failf("row %d expected error %s, got %s", i, expected[i], brief(errs));
            }
          }
        }
        expect_str(rows->items[2], "gender", "未知", "invalid gender kept raw");
        expect_str(rows->items[5], "gender", "其他", "valid gender 其他");
        expect_array_len(rows->items[5], "errors", 0, "valid row errors empty");
      } else {
        test_failf("csv validation rows missing");
      }
      json_free(out);
    }
  }
  {
    char *in = csv_input("姓名,班级\n张三,计科2301\n");
    Json *out = expect_error(invoke("csv.students", in, NULL), 400,
                             "CSV 表头必须包含“学号”和“姓名”两列", "csv.students missing required columns");
    free(in);
    if (out) json_free(out);
  }
  {
    char *in = csv_input("");
    Json *out = expect_error(invoke("csv.students", in, NULL), 400,
                             "CSV 表头必须包含“学号”和“姓名”两列", "csv.students empty csv");
    free(in);
    if (out) json_free(out);
  }
  {
    /* 仅表头：允许（返回 rows: []，由 Node 层决定是否报“至少需要表头和一行数据”） */
    char *in = csv_input("学号,姓名\r\n");
    Json *out = expect_ok(invoke("csv.students", in, NULL), "csv.students header-only");
    free(in);
    if (out) {
      expect_int(out, "total", 0, "header-only total");
      expect_int(out, "errorCount", 0, "header-only errorCount");
      expect_array_len(out, "rows", 0, "header-only rows []");
      json_free(out);
    }
  }
  {
    /* 超过 5000 行 */
    StrBuf csv;
    sb_init(&csv);
    sb_puts(&csv, "学号,姓名\r\n");
    for (int i = 0; i < 5001; i++) {
      sb_puts(&csv, "2023001,张三\r\n");
    }
    char *in = csv_input(csv.data);
    Json *out = expect_error(invoke("csv.students", in, NULL), 400, "一次最多导入 5000 行", "csv.students > 5000 rows");
    free(in);
    sb_free(&csv);
    if (out) json_free(out);
  }
}

static void test_csv_scores(void) {
  test_begin("csv-scores");
  {
    const char *csv =
        "学号,姓名,高等数学,新科目,物理,班级,总分\r\n"
        "2023001,张三,90,88,80,计科2301,178\r\n"
        "2023999,不存在,80,80,80,计科2301,160\r\n"
        "2023002,李四,101,abc,90,计科2301,0\r\n"
        ",空学号,80,80,80,,0\r\n";
    StrBuf in;
    sb_init(&in);
    sb_puts(&in, "{\"csv\":");
    json_write_string(&in, csv);
    sb_puts(&in, ",\"snapshot\":");
    sb_puts(&in, SNAP_SCORES);
    sb_puts(&in, ",\"createSubjects\":true}");
    Json *out = expect_ok(invoke("csv.scores", in.data, NULL), "csv.scores");
    sb_free(&in);
    if (!out) return;
    expect_int(out, "studentNoIndex", 0, "csv.scores studentNoIndex");
    expect_int(out, "totalRows", 4, "csv.scores totalRows");
    expect_int(out, "errorCount", 5, "csv.scores errorCount");

    const Json *subs = jget(out, "subjects");
    expect_true(subs && subs->type == JSON_ARRAY && subs->count == 3, "csv.scores subjects length 3");
    if (subs && subs->type == JSON_ARRAY && subs->count == 3) {
      const Json *s0 = subs->items[0];
      const Json *s1 = subs->items[1];
      const Json *s2 = subs->items[2];
      expect_str(s0, "name", "高等数学", "csv.scores subj0 name");
      expect_int(s0, "index", 2, "csv.scores subj0 index");
      expect_num(s0, "fullScore", 100, "csv.scores subj0 fullScore");
      expect_bool(s0, "existing", 1, "csv.scores subj0 existing");
      expect_bool(s0, "created", 0, "csv.scores subj0 created");
      expect_bool(s0, "skip", 0, "csv.scores subj0 skip");
      expect_str(s1, "name", "新科目", "csv.scores subj1 name");
      expect_int(s1, "index", 3, "csv.scores subj1 index");
      expect_num(s1, "fullScore", 100, "csv.scores subj1 fullScore");
      expect_bool(s1, "existing", 0, "csv.scores subj1 existing");
      expect_bool(s1, "created", 1, "csv.scores subj1 created");
      expect_bool(s1, "skip", 0, "csv.scores subj1 skip");
      expect_str(s2, "name", "物理", "csv.scores subj2 name");
      expect_int(s2, "index", 4, "csv.scores subj2 index");
      expect_num(s2, "fullScore", 88.5, "csv.scores subj2 fullScore");
      expect_bool(s2, "existing", 1, "csv.scores subj2 existing");
    }
    const Json *created = jget(out, "createdSubjects");
    expect_true(created && created->type == JSON_ARRAY && created->count == 1 &&
                    strcmp(created->items[0]->str, "新科目") == 0,
                "createdSubjects = [新科目]");

    const Json *cells = jget(out, "cells");
    expect_true(cells && cells->type == JSON_ARRAY && cells->count == 3, "csv.scores cells length 3");
    if (cells && cells->type == JSON_ARRAY && cells->count == 3) {
      const Json *c0 = cells->items[0];
      const Json *c1 = cells->items[1];
      const Json *c2 = cells->items[2];
      expect_int(c0, "line", 2, "cell0 line");
      expect_str(c0, "studentNo", "2023001", "cell0 studentNo");
      expect_int(c0, "studentId", 1, "cell0 studentId");
      expect_str(c0, "subject", "高等数学", "cell0 subject");
      expect_int(c0, "subjectIndex", 2, "cell0 subjectIndex");
      expect_num(c0, "score", 90, "cell0 score");
      expect_int(c1, "line", 2, "cell1 line");
      expect_str(c1, "subject", "新科目", "cell1 subject");
      expect_int(c1, "subjectIndex", 3, "cell1 subjectIndex");
      expect_num(c1, "score", 88, "cell1 score");
      expect_int(c2, "line", 2, "cell2 line");
      expect_str(c2, "subject", "物理", "cell2 subject");
      expect_int(c2, "subjectIndex", 4, "cell2 subjectIndex");
      expect_num(c2, "score", 80, "cell2 score");
    }

    const Json *errors = jget(out, "errors");
    expect_true(errors && errors->type == JSON_ARRAY && errors->count == 5, "csv.scores errors length 5");
    if (errors && errors->type == JSON_ARRAY && errors->count == 5) {
      struct {
        int line;
        const char *subject;
        const char *message;
      } exp[5] = {
          {3, NULL, "学号 2023999 不存在，请先导入学生"},
          {4, "高等数学", "成绩必须在 0 ~ 100 之间"},
          {4, "新科目", "“abc”不是有效成绩"},
          {4, "物理", "成绩必须在 0 ~ 88.5 之间"},
          {5, NULL, "学号为空"},
      };
      for (int i = 0; i < 5; i++) {
        const Json *e = errors->items[i];
        expect_int(e, "line", exp[i].line, "csv.scores error line");
        expect_str(e, "message", exp[i].message, "csv.scores error message");
        if (exp[i].subject) {
          expect_str(e, "subject", exp[i].subject, "csv.scores error subject");
        } else {
          expect_true(jget(e, "subject") == NULL, "csv.scores row error has no subject key");
        }
      }
    }
    json_free(out);
  }
}

static void test_csv_scores_validation(void) {
  test_begin("csv-scores-validation");
  {
    /* createSubjects:false → skip 列 + line 1 错误 + 不产出 cells */
    const char *csv = "学号,高等数学,新科目\n2023001,90,88\n";
    StrBuf in;
    sb_init(&in);
    sb_puts(&in, "{\"csv\":");
    json_write_string(&in, csv);
    sb_puts(&in, ",\"snapshot\":");
    sb_puts(&in, SNAP_SCORES);
    sb_puts(&in, ",\"createSubjects\":false}");
    Json *out = expect_ok(invoke("csv.scores", in.data, NULL), "csv.scores createSubjects false");
    sb_free(&in);
    if (out) {
      const Json *subs = jget(out, "subjects");
      expect_true(subs && subs->type == JSON_ARRAY && subs->count == 2, "skip subjects length 2");
      if (subs && subs->type == JSON_ARRAY && subs->count == 2) {
        expect_str(subs->items[0], "name", "高等数学", "skip subj0 name");
        expect_bool(subs->items[0], "existing", 1, "skip subj0 existing");
        expect_bool(subs->items[0], "skip", 0, "skip subj0 skip false");
        expect_str(subs->items[1], "name", "新科目", "skip subj1 name");
        expect_bool(subs->items[1], "existing", 0, "skip subj1 existing false");
        expect_bool(subs->items[1], "created", 0, "skip subj1 created false");
        expect_bool(subs->items[1], "skip", 1, "skip subj1 skip true");
      }
      expect_array_len(out, "createdSubjects", 0, "skip createdSubjects empty");
      expect_array_len(out, "cells", 1, "skip cells length 1");
      const Json *cells = jget(out, "cells");
      if (cells && cells->type == JSON_ARRAY && cells->count == 1) {
        expect_str(cells->items[0], "subject", "高等数学", "skip cell subject");
        expect_num(cells->items[0], "score", 90, "skip cell score");
      }
      const Json *errors = jget(out, "errors");
      expect_true(errors && errors->type == JSON_ARRAY && errors->count == 1, "skip errors length 1");
      if (errors && errors->type == JSON_ARRAY && errors->count == 1) {
        expect_int(errors->items[0], "line", 1, "skip error line 1");
        expect_str(errors->items[0], "subject", "新科目", "skip error subject");
        expect_str(errors->items[0], "message", "科目不存在（未开启自动创建）", "skip error message");
      }
      expect_int(out, "errorCount", 1, "skip errorCount");
      expect_int(out, "totalRows", 1, "skip totalRows");
      json_free(out);
    }
  }
  {
    struct {
      const char *csv;
      int status;
      const char *message;
      const char *what;
    } cases[] = {
        {"学号,数学,数学\n2023001,90,91\n", 400, "CSV 中存在重复列名：数学", "duplicate subject columns"},
        {"学号,姓名,总分\n2023001,张三,100\n", 400, "未找到任何科目列", "no subject columns"},
        {"学号,姓名,总分,总成绩,平均分,得分率,排名,rank\n2023001,张三,1,2,3,4,5,6\n", 400, "未找到任何科目列",
         "all ignored columns"},
        {"姓名,数学\n张三,90\n", 400, "CSV 表头必须包含“学号”列", "missing studentNo column"},
        {"学号,数学\n", 400, "CSV 至少需要表头和一行数据", "header only"},
        {"", 400, "CSV 至少需要表头和一行数据", "empty csv"},
        {"学号,数学\n2023001,\n", 200, NULL, "empty cell skipped"},
    };
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); i++) {
      StrBuf in;
      sb_init(&in);
      sb_puts(&in, "{\"csv\":");
      json_write_string(&in, cases[i].csv);
      sb_puts(&in, ",\"snapshot\":");
      sb_puts(&in, SNAP_SCORES);
      sb_puts(&in, ",\"createSubjects\":true}");
      Json *out = invoke("csv.scores", in.data, NULL);
      sb_free(&in);
      if (!out) continue;
      if (cases[i].status == 200) {
        expect_ok(out, cases[i].what);
        expect_array_len(out, "cells", 0, "empty cell yields no cells");
        expect_int(out, "errorCount", 0, "empty cell yields no errors");
      } else {
        expect_error(out, cases[i].status, cases[i].message, cases[i].what);
      }
      json_free(out);
    }
  }
  {
    /* 忽略列：姓名重复不报错；得分率(%)（导出列）也被忽略；空单元格跳过 */
    const char *csv = "学号,姓名,姓名,高等数学,得分率(%)\n2023001,张三,重复,90,88\n";
    StrBuf in;
    sb_init(&in);
    sb_puts(&in, "{\"csv\":");
    json_write_string(&in, csv);
    sb_puts(&in, ",\"snapshot\":");
    sb_puts(&in, SNAP_SCORES);
    sb_puts(&in, ",\"createSubjects\":true}");
    Json *out = expect_ok(invoke("csv.scores", in.data, NULL), "csv.scores ignored columns");
    sb_free(&in);
    if (out) {
      expect_array_len(out, "subjects", 1, "ignored columns: only 1 subject");
      const Json *subs = jget(out, "subjects");
      if (subs && subs->type == JSON_ARRAY && subs->count == 1) {
        expect_str(subs->items[0], "name", "高等数学", "ignored columns subject name");
      }
      expect_array_len(out, "cells", 1, "ignored columns: 1 cell");
      expect_int(out, "errorCount", 0, "ignored columns errorCount 0");
      expect_int(out, "totalRows", 1, "ignored columns totalRows");
      json_free(out);
    }
  }
  {
    /* 5001 数据行 */
    StrBuf csv;
    sb_init(&csv);
    sb_puts(&csv, "学号,高等数学\r\n");
    for (int i = 0; i < 5001; i++) sb_puts(&csv, "2023001,90\r\n");
    StrBuf in;
    sb_init(&in);
    sb_puts(&in, "{\"csv\":");
    json_write_string(&in, csv.data);
    sb_puts(&in, ",\"snapshot\":");
    sb_puts(&in, SNAP_SCORES);
    sb_puts(&in, ",\"createSubjects\":true}");
    Json *out = expect_error(invoke("csv.scores", in.data, NULL), 400, "一次最多导入 5000 行", "csv.scores > 5000 rows");
    sb_free(&in);
    sb_free(&csv);
    if (out) json_free(out);
  }
}

/* ---------- 汇总输出 ---------- */

char *cmd_selftest(void) {
  g_resultCount = 0;
  g_current = -1;

  test_student_create();
  test_student_duplicate();
  test_student_validation();
  test_student_update();
  test_student_delete();
  test_subject_create();
  test_subject_update();
  test_subject_delete();
  test_scores_batch();
  test_scores_batch_reject();
  test_compute_totals();
  test_compute_classes_groups();
  test_compute_ranking_ties();
  test_compute_sort();
  test_compute_filters();
  test_compute_personal();
  test_compute_empty();
  test_csv_export();
  test_csv_parse_students();
  test_csv_students_validation();
  test_csv_scores();
  test_csv_scores_validation();

  int passed = 0, failed = 0;
  for (int i = 0; i < g_resultCount; i++) {
    if (g_results[i].passed) passed++;
    else failed++;
  }
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"ok\":");
  json_write_bool(&sb, failed == 0);
  sb_puts(&sb, ",\"total\":");
  json_write_int(&sb, g_resultCount);
  sb_puts(&sb, ",\"passed\":");
  json_write_int(&sb, passed);
  sb_puts(&sb, ",\"failed\":");
  json_write_int(&sb, failed);
  sb_puts(&sb, ",\"tests\":[");
  for (int i = 0; i < g_resultCount; i++) {
    if (i) sb_putc(&sb, ',');
    sb_puts(&sb, "{\"name\":");
    json_write_string(&sb, g_results[i].name);
    sb_puts(&sb, ",\"passed\":");
    json_write_bool(&sb, g_results[i].passed);
    if (!g_results[i].passed) {
      sb_puts(&sb, ",\"error\":");
      json_write_string(&sb, g_results[i].error);
    }
    sb_putc(&sb, '}');
  }
  sb_puts(&sb, "]}");
  return sb_detach(&sb);
}
