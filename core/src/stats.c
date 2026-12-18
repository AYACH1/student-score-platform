/* score-core: compute 命令实现（统计口径对齐 server/stats.mjs）。 */
#include "stats.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "model.h"
#include "util.h"

#define PASS_RATE 60.0
#define EXCELLENT_RATE 90.0
#define SCORE_EPSILON 2.220446049250313e-16

typedef struct {
  double total;
  double average;
  double rate;
  double averageRate;
  int hasAverage;
  int hasRate;
  int hasAverageRate;
  int enteredCount;
  int missingCount;
  int subjectCount;
  long long totalCents;
} Totals;

static long long cents_of(double x) {
  return (long long)floor((x + SCORE_EPSILON) * 100.0 + 0.5);
}

static void compute_totals(const Snapshot *snap, const ScoreMap *map, int studentId, Totals *t) {
  memset(t, 0, sizeof(*t));
  double total = 0.0;
  double sumFull = 0.0;
  double enteredRateSum = 0.0;
  int entered = 0;
  for (int i = 0; i < snap->subjectCount; i++) {
    const Subject *sub = &snap->subjects[i];
    sumFull += sub->fullScore;
    double val;
    if (scoremap_get(map, studentId, sub->id, &val)) {
      total += val;
      entered++;
      enteredRateSum += sub->fullScore > 0.0 ? (val / sub->fullScore) * 100.0 : 0.0;
    }
  }
  t->subjectCount = snap->subjectCount;
  t->enteredCount = entered;
  t->missingCount = snap->subjectCount - entered;
  t->totalCents = cents_of(total);
  t->total = (double)t->totalCents / 100.0;
  if (snap->subjectCount > 0) {
    t->average = round2(total / snap->subjectCount);
    t->hasAverage = 1;
  }
  if (sumFull > 0.0) {
    t->rate = round2((total / sumFull) * 100.0);
    t->hasRate = 1;
  }
  if (entered > 0) {
    t->averageRate = round2(enteredRateSum / entered);
    t->hasAverageRate = 1;
  }
}

static void write_totals(StrBuf *sb, const Totals *t) {
  sb_puts(sb, "{\"total\":");
  json_write_number(sb, t->total);
  sb_puts(sb, ",\"average\":");
  if (t->hasAverage) json_write_number(sb, t->average); else json_write_null(sb);
  sb_puts(sb, ",\"rate\":");
  if (t->hasRate) json_write_number(sb, t->rate); else json_write_null(sb);
  sb_puts(sb, ",\"averageRate\":");
  if (t->hasAverageRate) json_write_number(sb, t->averageRate); else json_write_null(sb);
  sb_puts(sb, ",\"enteredCount\":");
  json_write_int(sb, t->enteredCount);
  sb_puts(sb, ",\"missingCount\":");
  json_write_int(sb, t->missingCount);
  sb_puts(sb, ",\"subjectCount\":");
  json_write_int(sb, t->subjectCount);
  sb_putc(sb, '}');
}

/* ---------- 排序 ---------- */

enum {
  SORT_DEFAULT = 0,
  SORT_STUDENTNO,
  SORT_NAME,
  SORT_CLASS,
  SORT_GROUP,
  SORT_TOTAL,
  SORT_AVERAGE,
  SORT_RATE,
  SORT_SUBJECT
};

typedef struct {
  const Snapshot *snap;
  const Totals *totals;
  const ScoreMap *map;
  int by;
  int desc;
  int subjectId;
} SortCtx;

static SortCtx g_ctx;

static int cmp_student_no(const Student *a, const Student *b) {
  int c = ascii_ci_cmp(a->studentNo, b->studentNo);
  if (c) return c;
  c = strcmp(a->studentNo, b->studentNo);
  if (c) return c;
  if (a->id != b->id) return a->id < b->id ? -1 : 1;
  return 0;
}

static int cmp_nullable(double va, int ha, double vb, int hb, int desc) {
  if (ha != hb) return ha ? -1 : 1; /* 空值排最后 */
  if (!ha) return 0;
  if (va < vb) return desc ? 1 : -1;
  if (va > vb) return desc ? -1 : 1;
  return 0;
}

static int student_cmp_idx(const void *pa, const void *pb) {
  int ia = *(const int *)pa;
  int ib = *(const int *)pb;
  const SortCtx *c = &g_ctx;
  const Student *a = &c->snap->students[ia];
  const Student *b = &c->snap->students[ib];
  int r = 0;
  switch (c->by) {
    case SORT_STUDENTNO:
      r = cmp_student_no(a, b);
      return c->desc ? -r : r;
    case SORT_NAME:
      r = text_sort_cmp(a->name, b->name);
      if (r) return c->desc ? -r : r;
      return cmp_student_no(a, b);
    case SORT_CLASS: {
      int ea = a->className[0] == '\0';
      int eb = b->className[0] == '\0';
      if (ea != eb) return ea ? 1 : -1;
      r = text_sort_cmp(a->className, b->className);
      if (r) return c->desc ? -r : r;
      return cmp_student_no(a, b);
    }
    case SORT_GROUP: {
      int ea = a->groupName[0] == '\0';
      int eb = b->groupName[0] == '\0';
      if (ea != eb) return ea ? 1 : -1;
      r = text_sort_cmp(a->groupName, b->groupName);
      if (r) return c->desc ? -r : r;
      return cmp_student_no(a, b);
    }
    case SORT_TOTAL: {
      long long ta = c->totals[ia].totalCents;
      long long tb = c->totals[ib].totalCents;
      if (ta != tb) return ta < tb ? (c->desc ? 1 : -1) : (c->desc ? -1 : 1);
      return cmp_student_no(a, b);
    }
    case SORT_AVERAGE:
      r = cmp_nullable(c->totals[ia].average, c->totals[ia].hasAverage, c->totals[ib].average,
                       c->totals[ib].hasAverage, c->desc);
      if (r) return r;
      return cmp_student_no(a, b);
    case SORT_RATE:
      r = cmp_nullable(c->totals[ia].rate, c->totals[ia].hasRate, c->totals[ib].rate,
                       c->totals[ib].hasRate, c->desc);
      if (r) return r;
      return cmp_student_no(a, b);
    case SORT_SUBJECT: {
      double va = 0.0, vb = 0.0;
      int ha = scoremap_get(c->map, a->id, c->subjectId, &va);
      int hb = scoremap_get(c->map, b->id, c->subjectId, &vb);
      if (ha != hb) return ha ? -1 : 1; /* 缺失成绩永远排最后 */
      if (ha) {
        if (va < vb) return c->desc ? 1 : -1;
        if (va > vb) return c->desc ? -1 : 1;
      }
      return cmp_student_no(a, b);
    }
    case SORT_DEFAULT:
    default: {
      int ea = a->className[0] == '\0';
      int eb = b->className[0] == '\0';
      if (ea != eb) return ea ? 1 : -1; /* 空班级排最后 */
      r = text_sort_cmp(a->className, b->className);
      if (r) return c->desc ? -r : r;
      r = cmp_student_no(a, b);
      return c->desc ? -r : r;
    }
  }
}

static int ranking_cmp_idx(const void *pa, const void *pb) {
  int ia = *(const int *)pa;
  int ib = *(const int *)pb;
  long long ta = g_ctx.totals[ia].totalCents;
  long long tb = g_ctx.totals[ib].totalCents;
  if (ta != tb) return ta > tb ? -1 : 1;
  return cmp_student_no(&g_ctx.snap->students[ia], &g_ctx.snap->students[ib]);
}

/* ---------- 分组 ---------- */

typedef struct {
  char *name;
  int studentCount;
  int scoreCount;
  int pass;
  int excellent;
  double rateSum;
} GroupAcc;

typedef struct {
  GroupAcc *items;
  int count;
  int cap;
} GroupList;

static GroupAcc *group_find_or_add(GroupList *list, const char *name) {
  for (int i = 0; i < list->count; i++) {
    if (strcmp(list->items[i].name, name) == 0) return &list->items[i];
  }
  if (list->count == list->cap) {
    list->cap = list->cap ? list->cap * 2 : 8;
    list->items = xrealloc(list->items, (size_t)list->cap * sizeof(GroupAcc));
  }
  GroupAcc *e = &list->items[list->count++];
  memset(e, 0, sizeof(*e));
  e->name = xstrdup(name);
  return e;
}

static void group_list_free(GroupList *list) {
  for (int i = 0; i < list->count; i++) free(list->items[i].name);
  free(list->items);
  list->items = NULL;
  list->count = 0;
  list->cap = 0;
}

static int is_unassigned_name(const char *name) {
  return strcmp(name, "未分班") == 0 || strcmp(name, "未分组") == 0;
}

static int group_cmp(const void *pa, const void *pb) {
  const GroupAcc *a = (const GroupAcc *)pa;
  const GroupAcc *b = (const GroupAcc *)pb;
  int ua = is_unassigned_name(a->name);
  int ub = is_unassigned_name(b->name);
  if (ua != ub) return ua ? 1 : -1; /* 未分班/未分组排在最后（贴近中文按名称排序习惯） */
  return text_sort_cmp(a->name, b->name);
}

/* ---------- 单科累计 ---------- */

typedef struct {
  int count;
  int pass;
  int excellent;
  double sum;
  double rateSum;
  double max;
  double min;
} CellAcc;

static void cell_acc_add(CellAcc *acc, double value, double fullScore) {
  double rate = fullScore > 0.0 ? (value / fullScore) * 100.0 : 0.0;
  if (acc->count == 0) {
    acc->max = value;
    acc->min = value;
  } else {
    if (value > acc->max) acc->max = value;
    if (value < acc->min) acc->min = value;
  }
  acc->count++;
  acc->sum += value;
  acc->rateSum += rate;
  if (rate >= PASS_RATE) acc->pass++;
  if (rate >= EXCELLENT_RATE) acc->excellent++;
}

/* ---------- 字段辅助 ---------- */

static char *dup_str_field(const Json *obj, const char *key) {
  if (!obj || obj->type != JSON_OBJECT) return xstrdup("");
  const Json *v = json_obj_get(obj, key);
  if (v && v->type == JSON_STRING) return xstrdup(v->str);
  return xstrdup("");
}

static int int_field(const Json *obj, const char *key, int def) {
  if (!obj || obj->type != JSON_OBJECT) return def;
  const Json *v = json_obj_get(obj, key);
  if (!v) return def;
  double d;
  if (v->type == JSON_NUMBER) {
    d = v->num;
  } else if (v->type == JSON_STRING) {
    if (!parse_number_strict(v->str, &d)) return def;
  } else {
    return def;
  }
  if (!isfinite(d)) return def;
  return (int)d;
}

/* ---------- 记录输出 ---------- */

static void write_student_record(StrBuf *sb, const Snapshot *snap, const ScoreMap *map, const Student *st,
                                 const Totals *t, int rank, int includeScores) {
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
  if (includeScores) {
    sb_puts(sb, ",\"scores\":{");
    int first = 1;
    for (int j = 0; j < snap->subjectCount; j++) {
      const Subject *sub = &snap->subjects[j];
      double val;
      if (!scoremap_get(map, st->id, sub->id, &val)) continue;
      if (!first) sb_putc(sb, ',');
      first = 0;
      char key[32];
      snprintf(key, sizeof(key), "%d", sub->id);
      json_write_string(sb, key);
      sb_putc(sb, ':');
      json_write_number(sb, val);
    }
    sb_putc(sb, '}');
  }
  sb_puts(sb, ",\"totals\":");
  write_totals(sb, t);
  sb_puts(sb, ",\"rank\":");
  json_write_int(sb, rank);
  sb_putc(sb, '}');
}

static void write_group_rate(StrBuf *sb, int count, double sum) {
  if (count <= 0) {
    json_write_null(sb);
  } else {
    json_write_number(sb, sum / (double)count);
  }
}

static void write_group_pct(StrBuf *sb, int count, int hits) {
  if (count <= 0) {
    json_write_null(sb);
  } else {
    json_write_number(sb, (double)hits * 100.0 / (double)count);
  }
}

static void write_group_list(StrBuf *sb, const char *keyName, const GroupList *list) {
  sb_putc(sb, '[');
  for (int i = 0; i < list->count; i++) {
    const GroupAcc *g = &list->items[i];
    if (i) sb_putc(sb, ',');
    sb_putc(sb, '{');
    json_write_string(sb, keyName);
    sb_putc(sb, ':');
    json_write_string(sb, g->name);
    sb_puts(sb, ",\"studentCount\":");
    json_write_int(sb, g->studentCount);
    sb_puts(sb, ",\"scoreCount\":");
    json_write_int(sb, g->scoreCount);
    sb_puts(sb, ",\"averageRate\":");
    write_group_rate(sb, g->scoreCount, g->rateSum);
    sb_puts(sb, ",\"passRate\":");
    write_group_pct(sb, g->scoreCount, g->pass);
    sb_puts(sb, ",\"excellentRate\":");
    write_group_pct(sb, g->scoreCount, g->excellent);
    sb_putc(sb, '}');
  }
  sb_putc(sb, ']');
}

/* ---------- 过滤 ---------- */

static int student_matches(const Student *st, const char *className, const char *groupName, const char *search) {
  if (className[0] && strcmp(st->className, className) != 0) return 0;
  if (groupName[0] && strcmp(st->groupName, groupName) != 0) return 0;
  if (search[0]) {
    if (!ci_contains(st->studentNo, search) && !ci_contains(st->name, search) &&
        !ci_contains(st->className, search) && !ci_contains(st->groupName, search)) {
      return 0;
    }
  }
  return 1;
}

/* ---------- 入口 ---------- */

char *cmd_compute(const Json *root) {
  const Json *snapj = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "snapshot") : NULL;
  Snapshot *snap = snapshot_load(snapj);
  const Json *filters = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "filters") : NULL;
  const Json *sortj = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "sort") : NULL;

  char *className = dup_str_field(filters, "className");
  char *groupName = dup_str_field(filters, "groupName");
  char *searchRaw = dup_str_field(filters, "search");
  char *search = trim_dup(searchRaw);
  free(searchRaw);

  char *byStr = dup_str_field(sortj, "by");
  char *orderStr = dup_str_field(sortj, "order");
  int subjectId = int_field(sortj, "subjectId", 0);
  int focusId = int_field(root, "focusStudentId", 0);
  if (focusId < 0) focusId = 0;

  int by = SORT_DEFAULT;
  if (ascii_ci_eq(byStr, "studentNo")) by = SORT_STUDENTNO;
  else if (ascii_ci_eq(byStr, "name")) by = SORT_NAME;
  else if (ascii_ci_eq(byStr, "class")) by = SORT_CLASS;
  else if (ascii_ci_eq(byStr, "group")) by = SORT_GROUP;
  else if (ascii_ci_eq(byStr, "total")) by = SORT_TOTAL;
  else if (ascii_ci_eq(byStr, "average")) by = SORT_AVERAGE;
  else if (ascii_ci_eq(byStr, "rate")) by = SORT_RATE;
  else if (ascii_ci_eq(byStr, "subject")) by = SORT_SUBJECT;

  int desc = 0;
  int orderSet = 0;
  if (ascii_ci_eq(orderStr, "asc")) {
    orderSet = 1;
    desc = 0;
  } else if (ascii_ci_eq(orderStr, "desc")) {
    orderSet = 1;
    desc = 1;
  }
  if (!orderSet) desc = (by == SORT_TOTAL || by == SORT_AVERAGE || by == SORT_RATE || by == SORT_SUBJECT);
  free(byStr);
  free(orderStr);

  ScoreMap *map = scoremap_build(snap);
  int n = snap->studentCount;
  Totals *totals = xcalloc(n ? (size_t)n : 1, sizeof(Totals));
  for (int i = 0; i < n; i++) compute_totals(snap, map, snap->students[i].id, &totals[i]);

  int *filtered = xcalloc(n ? (size_t)n : 1, sizeof(int));
  int fcount = 0;
  for (int i = 0; i < n; i++) {
    if (student_matches(&snap->students[i], className, groupName, search)) filtered[fcount++] = i;
  }

  g_ctx.snap = snap;
  g_ctx.totals = totals;
  g_ctx.map = map;
  g_ctx.by = SORT_TOTAL;
  g_ctx.desc = 1;
  g_ctx.subjectId = 0;

  int *rankingOrder = xcalloc(fcount ? (size_t)fcount : 1, sizeof(int));
  memcpy(rankingOrder, filtered, (size_t)fcount * sizeof(int));
  qsort(rankingOrder, (size_t)fcount, sizeof(int), ranking_cmp_idx);

  int *ranks = xcalloc(n ? (size_t)n : 1, sizeof(int));
  {
    int rank = 0;
    long long prev = 0;
    int havePrev = 0;
    for (int k = 0; k < fcount; k++) {
      int idx = rankingOrder[k];
      long long cents = totals[idx].totalCents;
      if (!havePrev || cents != prev) {
        rank = k + 1;
        prev = cents;
        havePrev = 1;
      }
      ranks[idx] = rank;
    }
  }

  int *sortedIdx = xcalloc(fcount ? (size_t)fcount : 1, sizeof(int));
  memcpy(sortedIdx, filtered, (size_t)fcount * sizeof(int));
  g_ctx.by = by;
  g_ctx.desc = desc;
  g_ctx.subjectId = subjectId;
  qsort(sortedIdx, (size_t)fcount, sizeof(int), student_cmp_idx);

  /* 统计累计 */
  int subjCount = snap->subjectCount;
  CellAcc *subjAcc = xcalloc(subjCount ? (size_t)subjCount : 1, sizeof(CellAcc));
  GroupList classes = {0};
  GroupList groups = {0};
  double rateSum = 0.0;
  int cellCount = 0;
  int passCells = 0;
  int excCells = 0;
  int dist[5] = {0, 0, 0, 0, 0};

  for (int fi = 0; fi < fcount; fi++) {
    const Student *st = &snap->students[filtered[fi]];
    GroupAcc *ce = group_find_or_add(&classes, st->className[0] ? st->className : "未分班");
    GroupAcc *ge = group_find_or_add(&groups, st->groupName[0] ? st->groupName : "未分组");
    ce->studentCount++;
    ge->studentCount++;
    for (int j = 0; j < subjCount; j++) {
      const Subject *sub = &snap->subjects[j];
      double val;
      if (!scoremap_get(map, st->id, sub->id, &val)) continue;
      double rate = sub->fullScore > 0.0 ? (val / sub->fullScore) * 100.0 : 0.0;
      int bucket;
      if (rate < 60.0) bucket = 0;
      else if (rate < 70.0) bucket = 1;
      else if (rate < 80.0) bucket = 2;
      else if (rate < 90.0) bucket = 3;
      else bucket = 4;
      dist[bucket]++;
      cellCount++;
      rateSum += rate;
      if (rate >= PASS_RATE) passCells++;
      if (rate >= EXCELLENT_RATE) excCells++;
      if (ce->scoreCount == 0) ce->rateSum = 0.0;
      ce->scoreCount++;
      ce->rateSum += rate;
      if (rate >= PASS_RATE) ce->pass++;
      if (rate >= EXCELLENT_RATE) ce->excellent++;
      ge->scoreCount++;
      ge->rateSum += rate;
      if (rate >= PASS_RATE) ge->pass++;
      if (rate >= EXCELLENT_RATE) ge->excellent++;
      cell_acc_add(&subjAcc[j], val, sub->fullScore);
    }
  }
  if (classes.count > 1) qsort(classes.items, (size_t)classes.count, sizeof(GroupAcc), group_cmp);
  if (groups.count > 1) qsort(groups.items, (size_t)groups.count, sizeof(GroupAcc), group_cmp);

  long long expected = (long long)fcount * (long long)subjCount;

  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"ok\":true,\"core\":{\"name\":\"score-core\",\"version\":\"1.0.0\",\"language\":\"C11\",\"command\":\"compute\"},\"stats\":{\"filters\":{\"className\":");
  json_write_string(&sb, className);
  sb_puts(&sb, ",\"groupName\":");
  json_write_string(&sb, groupName);
  sb_puts(&sb, "},\"thresholds\":{\"pass\":60,\"excellent\":90},\"studentCount\":");
  json_write_int(&sb, fcount);
  sb_puts(&sb, ",\"subjectCount\":");
  json_write_int(&sb, subjCount);
  sb_puts(&sb, ",\"scoreCount\":");
  json_write_int(&sb, cellCount);
  sb_puts(&sb, ",\"expectedScoreCount\":");
  json_write_int(&sb, expected);
  sb_puts(&sb, ",\"completionRate\":");
  if (expected > 0) json_write_number(&sb, ((double)cellCount * 100.0) / (double)expected);
  else json_write_null(&sb);
  sb_puts(&sb, ",\"overall\":{\"averageRate\":");
  if (cellCount > 0) json_write_number(&sb, rateSum / (double)cellCount); else json_write_null(&sb);
  sb_puts(&sb, ",\"passRate\":");
  if (cellCount > 0) json_write_number(&sb, (double)passCells * 100.0 / (double)cellCount); else json_write_null(&sb);
  sb_puts(&sb, ",\"excellentRate\":");
  if (cellCount > 0) json_write_number(&sb, (double)excCells * 100.0 / (double)cellCount); else json_write_null(&sb);
  sb_puts(&sb, "},\"distribution\":{\"labels\":[\"不及格 (<60%)\",\"及格 (60–69%)\",\"中等 (70–79%)\",\"良好 (80–89%)\",\"优秀 (90–100%)\"],\"counts\":[");
  for (int i = 0; i < 5; i++) {
    if (i) sb_putc(&sb, ',');
    json_write_int(&sb, dist[i]);
  }
  sb_puts(&sb, "],\"total\":");
  json_write_int(&sb, cellCount);
  sb_puts(&sb, "},\"subjects\":[");
  for (int j = 0; j < subjCount; j++) {
    const Subject *sub = &snap->subjects[j];
    const CellAcc *acc = &subjAcc[j];
    if (j) sb_putc(&sb, ',');
    sb_puts(&sb, "{\"id\":");
    json_write_int(&sb, sub->id);
    sb_puts(&sb, ",\"name\":");
    json_write_string(&sb, sub->name);
    sb_puts(&sb, ",\"fullScore\":");
    json_write_number(&sb, sub->fullScore);
    sb_puts(&sb, ",\"count\":");
    json_write_int(&sb, acc->count);
    sb_puts(&sb, ",\"average\":");
    if (acc->count > 0) json_write_number(&sb, acc->sum / (double)acc->count); else json_write_null(&sb);
    sb_puts(&sb, ",\"averageRate\":");
    if (acc->count > 0) json_write_number(&sb, acc->rateSum / (double)acc->count); else json_write_null(&sb);
    sb_puts(&sb, ",\"passRate\":");
    write_group_pct(&sb, acc->count, acc->pass);
    sb_puts(&sb, ",\"excellentRate\":");
    write_group_pct(&sb, acc->count, acc->excellent);
    sb_puts(&sb, ",\"max\":");
    if (acc->count > 0) json_write_number(&sb, acc->max); else json_write_null(&sb);
    sb_puts(&sb, ",\"min\":");
    if (acc->count > 0) json_write_number(&sb, acc->min); else json_write_null(&sb);
    sb_putc(&sb, '}');
  }
  sb_puts(&sb, "],\"classes\":");
  write_group_list(&sb, "className", &classes);
  sb_puts(&sb, ",\"groups\":");
  write_group_list(&sb, "groupName", &groups);
  sb_puts(&sb, ",\"ranking\":[");
  for (int k = 0; k < fcount; k++) {
    int idx = rankingOrder[k];
    if (k) sb_putc(&sb, ',');
    write_student_record(&sb, snap, map, &snap->students[idx], &totals[idx], ranks[idx], 0);
  }
  sb_puts(&sb, "]},\"students\":[");
  for (int k = 0; k < fcount; k++) {
    int idx = sortedIdx[k];
    if (k) sb_putc(&sb, ',');
    write_student_record(&sb, snap, map, &snap->students[idx], &totals[idx], ranks[idx], 1);
  }
  sb_puts(&sb, "],\"personal\":");

  if (focusId > 0) {
    int target = -1;
    for (int i = 0; i < n; i++) {
      if (snap->students[i].id == focusId) {
        target = i;
        break;
      }
    }
    if (target < 0) {
      sb_puts(&sb, "{\"classRank\":null,\"gradeRank\":null,\"classSize\":0,\"gradeSize\":");
      json_write_int(&sb, n);
      sb_putc(&sb, '}');
    } else {
      const Student *tst = &snap->students[target];
      long long key = totals[target].totalCents;
      int sameClass = tst->className[0] != '\0';
      int classSize = 0;
      int classRank = 1;
      int gradeRank = 1;
      for (int i = 0; i < n; i++) {
        if (totals[i].totalCents > key) gradeRank++;
        if (!sameClass || strcmp(snap->students[i].className, tst->className) == 0) {
          classSize++;
          if (totals[i].totalCents > key) classRank++;
        }
      }
      sb_puts(&sb, "{\"classRank\":");
      json_write_int(&sb, classRank);
      sb_puts(&sb, ",\"gradeRank\":");
      json_write_int(&sb, gradeRank);
      sb_puts(&sb, ",\"classSize\":");
      json_write_int(&sb, classSize);
      sb_puts(&sb, ",\"gradeSize\":");
      json_write_int(&sb, n);
      sb_putc(&sb, '}');
    }
  } else {
    sb_puts(&sb, "null");
  }
  sb_puts(&sb, "}");

  free(className);
  free(groupName);
  free(search);
  free(filtered);
  free(rankingOrder);
  free(ranks);
  free(sortedIdx);
  free(subjAcc);
  group_list_free(&classes);
  group_list_free(&groups);
  free(totals);
  scoremap_free(map);
  snapshot_free(snap);
  return sb_detach(&sb);
}
