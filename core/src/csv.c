/* score-core: CSV 导出/解析/导入校验实现。 */
#include "csv.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "model.h"
#include "util.h"

/* ---------- 通用错误输出 ---------- */

static char *csv_error_json(int status, const char *message) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"ok\":false,\"status\":");
  json_write_int(&sb, status);
  sb_puts(&sb, ",\"message\":");
  json_write_string(&sb, message);
  sb_putc(&sb, '}');
  return sb_detach(&sb);
}

/* ---------- CSV 解析（与 server/csv.mjs 行为一致） ---------- */

typedef struct {
  char **cells;
  int count;
  int cap;
} CsvRow;

typedef struct {
  CsvRow *rows;
  int count;
  int cap;
} CsvTable;

static void csv_row_init(CsvRow *row) {
  row->cells = NULL;
  row->count = 0;
  row->cap = 0;
}

static void csv_row_free(CsvRow *row) {
  for (int i = 0; i < row->count; i++) free(row->cells[i]);
  free(row->cells);
  csv_row_init(row);
}

static void csv_row_push(CsvRow *row, const char *data, size_t len) {
  if (row->count == row->cap) {
    row->cap = row->cap ? row->cap * 2 : 8;
    row->cells = xrealloc(row->cells, (size_t)row->cap * sizeof(char *));
  }
  row->cells[row->count++] = xstrndup(data ? data : "", len);
}

static int csv_row_nonblank(const CsvRow *row) {
  for (int i = 0; i < row->count; i++) {
    if (!str_is_blank(row->cells[i])) return 1;
  }
  return 0;
}

static void csv_table_init(CsvTable *t) {
  t->rows = NULL;
  t->count = 0;
  t->cap = 0;
}

static void csv_table_free(CsvTable *t) {
  for (int i = 0; i < t->count; i++) csv_row_free(&t->rows[i]);
  free(t->rows);
  csv_table_init(t);
}

static void csv_table_take(CsvTable *t, CsvRow *row) {
  if (t->count == t->cap) {
    t->cap = t->cap ? t->cap * 2 : 8;
    t->rows = xrealloc(t->rows, (size_t)t->cap * sizeof(CsvRow));
  }
  t->rows[t->count++] = *row;
  csv_row_init(row);
}

static void csv_end_field(StrBuf *field, CsvRow *row) {
  csv_row_push(row, field->data ? field->data : "", field->len);
  sb_free(field);
  sb_init(field);
}

static void csv_end_row(CsvTable *t, CsvRow *row, StrBuf *field) {
  csv_end_field(field, row);
  if (csv_row_nonblank(row)) {
    csv_table_take(t, row);
  } else {
    csv_row_free(row);
  }
}

/* 解析：去 BOM；首行含 Tab 且不含逗号时按 Tab，否则逗号；支持引号/""/引号内换行/CRLF/LF；忽略全空行。 */
static void parse_csv(const char *text, CsvTable *out) {
  csv_table_init(out);
  const char *p = text ? text : "";
  if ((unsigned char)p[0] == 0xEF && (unsigned char)p[1] == 0xBB && (unsigned char)p[2] == 0xBF) p += 3;
  char delim = ',';
  {
    const char *q = p;
    int hasTab = 0;
    int hasComma = 0;
    while (*q && *q != '\n' && *q != '\r') {
      if (*q == '\t') hasTab = 1;
      if (*q == ',') hasComma = 1;
      q++;
    }
    if (hasTab && !hasComma) delim = '\t';
  }

  CsvRow row;
  csv_row_init(&row);
  StrBuf field;
  sb_init(&field);
  int inQuotes = 0;

  for (const char *s = p; *s; s++) {
    char ch = *s;
    if (inQuotes) {
      if (ch == '"') {
        if (s[1] == '"') {
          sb_putc(&field, '"');
          s++;
        } else {
          inQuotes = 0;
        }
      } else {
        sb_putc(&field, ch);
      }
    } else if (ch == '"') {
      if (field.len == 0) {
        inQuotes = 1;
      } else {
        sb_putc(&field, ch);
      }
    } else if (ch == delim) {
      csv_end_field(&field, &row);
    } else if (ch == '\r') {
      if (s[1] == '\n') s++;
      csv_end_row(out, &row, &field);
    } else if (ch == '\n') {
      csv_end_row(out, &row, &field);
    } else {
      sb_putc(&field, ch);
    }
  }
  csv_end_field(&field, &row);
  if (csv_row_nonblank(&row)) {
    csv_table_take(out, &row);
  } else {
    csv_row_free(&row);
  }
  sb_free(&field);
}

/* 取单元格（列存在但行内缺列 → ""）；列下标 <0 返回 NULL。 */
static char *cell_trim(const CsvRow *row, int idx) {
  if (idx < 0) return NULL;
  if (idx >= row->count) return xstrdup("");
  return trim_dup(row->cells[idx]);
}

/* ---------- 表头别名 ---------- */

enum {
  COL_STUDENTNO = 0,
  COL_NAME,
  COL_GENDER,
  COL_CLASS,
  COL_GROUP,
  COL_NOTES,
  COL_COUNT
};

static const char *COL_KEYS[COL_COUNT] = {"studentNo", "name", "gender", "className", "groupName", "notes"};

static int header_col_index(const char *norm) {
  if (!norm) return -1;
  if (strcmp(norm, "学号") == 0 || strcmp(norm, "studentno") == 0 || strcmp(norm, "student_no") == 0 ||
      strcmp(norm, "no") == 0 || strcmp(norm, "id") == 0) {
    return COL_STUDENTNO;
  }
  if (strcmp(norm, "姓名") == 0 || strcmp(norm, "name") == 0) return COL_NAME;
  if (strcmp(norm, "性别") == 0 || strcmp(norm, "gender") == 0 || strcmp(norm, "sex") == 0) return COL_GENDER;
  if (strcmp(norm, "班级") == 0 || strcmp(norm, "class") == 0 || strcmp(norm, "classname") == 0 ||
      strcmp(norm, "class_name") == 0) {
    return COL_CLASS;
  }
  if (strcmp(norm, "小组") == 0 || strcmp(norm, "组别") == 0 || strcmp(norm, "group") == 0 ||
      strcmp(norm, "groupname") == 0 || strcmp(norm, "group_name") == 0) {
    return COL_GROUP;
  }
  if (strcmp(norm, "备注") == 0 || strcmp(norm, "notes") == 0) return COL_NOTES;
  return -1;
}

static int is_studentno_header(const char *norm) {
  return strcmp(norm, "学号") == 0 || strcmp(norm, "studentno") == 0 || strcmp(norm, "student_no") == 0 ||
         strcmp(norm, "no") == 0 || strcmp(norm, "id") == 0;
}

static int is_score_ignored_header(const char *norm) {
  static const char *ignored[] = {
      "学号", "studentno", "student_no", "no", "id",
      "姓名", "name", "性别", "gender", "sex",
      "班级", "class", "classname", "class_name",
      "小组", "组别", "group", "groupname", "group_name",
      "备注", "notes",
      "总分", "总成绩", "平均分", "得分率", "得分率(%)", "排名", "rank",
      NULL};
  for (int i = 0; ignored[i]; i++) {
    if (strcmp(norm, ignored[i]) == 0) return 1;
  }
  return 0;
}

/* 性别归一化（CSV 用）：返回 1 成功；失败时 *errmsg 为错误消息。 */
static int gender_normalize(const char *raw, char **out, const char **errmsg) {
  if (utf8_count(raw) > 10) {
    *errmsg = "性别不能超过 10 个字符";
    return 0;
  }
  if (raw[0] == '\0') {
    *out = xstrdup("");
    return 1;
  }
  if (strcmp(raw, "男") == 0 || strcmp(raw, "女") == 0 || strcmp(raw, "其他") == 0) {
    *out = xstrdup(raw);
    return 1;
  }
  if (ascii_ci_eq(raw, "m") || ascii_ci_eq(raw, "male")) {
    *out = xstrdup("男");
    return 1;
  }
  if (ascii_ci_eq(raw, "f") || ascii_ci_eq(raw, "female")) {
    *out = xstrdup("女");
    return 1;
  }
  *errmsg = "性别只能是 男 / 女 / 其他";
  return 0;
}

/* ---------- csv.export ---------- */

static char *json_scalar_to_text(const Json *v) {
  if (!v || v->type == JSON_NULL) return xstrdup("");
  if (v->type == JSON_STRING) return xstrdup(v->str);
  if (v->type == JSON_NUMBER) {
    char buf[64];
    format_number(buf, sizeof(buf), v->num);
    return xstrdup(buf);
  }
  if (v->type == JSON_BOOL) return xstrdup(v->boolean ? "true" : "false");
  return json_stringify(v);
}

static void csv_escape_cell(StrBuf *out, const char *text) {
  int needQuote = 0;
  for (const char *p = text; *p; p++) {
    if (*p == ',' || *p == '"' || *p == '\r' || *p == '\n') {
      needQuote = 1;
      break;
    }
  }
  if (!needQuote) {
    sb_puts(out, text);
    return;
  }
  sb_putc(out, '"');
  for (const char *p = text; *p; p++) {
    if (*p == '"') sb_puts(out, "\"\"");
    else sb_putc(out, *p);
  }
  sb_putc(out, '"');
}

static void csv_emit_row(StrBuf *out, const Json *row) {
  if (!row || row->type != JSON_ARRAY) return;
  for (size_t i = 0; i < row->count; i++) {
    if (i) sb_putc(out, ',');
    char *cell = json_scalar_to_text(row->items[i]);
    csv_escape_cell(out, cell);
    free(cell);
  }
  sb_puts(out, "\r\n");
}

char *cmd_csv_export(const Json *root) {
  const Json *headers = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "headers") : NULL;
  const Json *rows = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "rows") : NULL;
  const Json *bomv = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "bom") : NULL;
  int bom = 1;
  if (bomv) {
    if (bomv->type == JSON_BOOL && !bomv->boolean) bom = 0;
    else if (bomv->type == JSON_NUMBER && bomv->num == 0) bom = 0;
    else if (bomv->type == JSON_STRING && ascii_ci_eq(bomv->str, "false")) bom = 0;
  }
  StrBuf csv;
  sb_init(&csv);
  if (bom) sb_puts(&csv, "\xEF\xBB\xBF");
  if (headers && headers->type == JSON_ARRAY) csv_emit_row(&csv, headers);
  if (rows && rows->type == JSON_ARRAY) {
    for (size_t i = 0; i < rows->count; i++) {
      if (rows->items[i] && rows->items[i]->type == JSON_ARRAY) csv_emit_row(&csv, rows->items[i]);
    }
  }
  StrBuf out;
  sb_init(&out);
  sb_puts(&out, "{\"ok\":true,\"csv\":");
  json_write_string(&out, csv.data ? csv.data : "");
  sb_putc(&out, '}');
  sb_free(&csv);
  return sb_detach(&out);
}

/* ---------- csv.students ---------- */

char *cmd_csv_students(const Json *root) {
  const Json *csvv = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "csv") : NULL;
  char *csvText = (csvv && csvv->type == JSON_STRING) ? xstrdup(csvv->str) : xstrdup("");
  CsvTable table;
  parse_csv(csvText, &table);
  free(csvText);

  int dataRows = table.count > 0 ? table.count - 1 : 0;
  if (dataRows > 5000) {
    csv_table_free(&table);
    return csv_error_json(400, "一次最多导入 5000 行");
  }
  if (table.count == 0) {
    csv_table_free(&table);
    return csv_error_json(400, "CSV 表头必须包含“学号”和“姓名”两列");
  }

  const CsvRow *header = &table.rows[0];
  int colIdx[COL_COUNT];
  for (int k = 0; k < COL_COUNT; k++) colIdx[k] = -1;
  for (int j = 0; j < header->count; j++) {
    char *trimmed = trim_dup(header->cells[j]);
    char *norm = normalize_header(trimmed);
    int key = header_col_index(norm);
    if (key >= 0 && colIdx[key] < 0) colIdx[key] = j;
    free(trimmed);
    free(norm);
  }
  if (colIdx[COL_STUDENTNO] < 0 || colIdx[COL_NAME] < 0) {
    csv_table_free(&table);
    return csv_error_json(400, "CSV 表头必须包含“学号”和“姓名”两列");
  }

  StrBuf rowsBuf;
  sb_init(&rowsBuf);
  int errorCount = 0;
  for (int i = 1; i < table.count; i++) {
    const CsvRow *row = &table.rows[i];
    int line = i + 1;
    char *v[COL_COUNT];
    for (int k = 0; k < COL_COUNT; k++) v[k] = cell_trim(row, colIdx[k]);

    const char *emsg = NULL;
    if (v[COL_STUDENTNO][0] == '\0') {
      emsg = "学号不能为空";
    } else if (v[COL_NAME][0] == '\0') {
      emsg = "姓名不能为空";
    } else if (utf8_count(v[COL_STUDENTNO]) > 40) {
      emsg = "学号不能超过 40 个字符";
    } else if (utf8_count(v[COL_NAME]) > 60) {
      emsg = "姓名不能超过 60 个字符";
    }
    if (!emsg && v[COL_GENDER]) {
      char *normalized = NULL;
      const char *gerr = NULL;
      if (gender_normalize(v[COL_GENDER], &normalized, &gerr)) {
        free(v[COL_GENDER]);
        v[COL_GENDER] = normalized;
      } else {
        emsg = gerr;
      }
    }
    if (!emsg && v[COL_CLASS] && utf8_count(v[COL_CLASS]) > 60) emsg = "班级不能超过 60 个字符";
    if (!emsg && v[COL_GROUP] && utf8_count(v[COL_GROUP]) > 60) emsg = "小组不能超过 60 个字符";
    if (!emsg && v[COL_NOTES] && utf8_count(v[COL_NOTES]) > 500) emsg = "备注不能超过 500 个字符";

    if (emsg) errorCount++;
    if (i > 1) sb_putc(&rowsBuf, ',');
    sb_puts(&rowsBuf, "{\"line\":");
    json_write_int(&rowsBuf, line);
    for (int k = 0; k < COL_COUNT; k++) {
      sb_putc(&rowsBuf, ',');
      json_write_string(&rowsBuf, COL_KEYS[k]);
      sb_putc(&rowsBuf, ':');
      if (v[k]) json_write_string(&rowsBuf, v[k]);
      else json_write_null(&rowsBuf);
    }
    sb_puts(&rowsBuf, ",\"errors\":[");
    if (emsg) json_write_string(&rowsBuf, emsg);
    sb_puts(&rowsBuf, "]}");
    for (int k = 0; k < COL_COUNT; k++) free(v[k]);
  }

  StrBuf out;
  sb_init(&out);
  sb_puts(&out, "{\"ok\":true,\"columns\":{");
  int firstCol = 1;
  for (int k = 0; k < COL_COUNT; k++) {
    if (colIdx[k] < 0) continue;
    if (!firstCol) sb_putc(&out, ',');
    firstCol = 0;
    json_write_string(&out, COL_KEYS[k]);
    sb_putc(&out, ':');
    json_write_int(&out, colIdx[k]);
  }
  sb_puts(&out, "},\"rows\":[");
  sb_puts(&out, rowsBuf.data ? rowsBuf.data : "");
  sb_puts(&out, "],\"total\":");
  json_write_int(&out, dataRows);
  sb_puts(&out, ",\"errorCount\":");
  json_write_int(&out, errorCount);
  sb_putc(&out, '}');
  sb_free(&rowsBuf);
  csv_table_free(&table);
  return sb_detach(&out);
}

/* ---------- csv.scores ---------- */

typedef struct {
  int index;
  char *name;
  char *norm;
  int existing;
  int created;
  int skip;
  double fullScore;
} ScoreCol;

typedef struct {
  char *name;
} DupName;

static void add_unique_name(DupName **list, int *count, int *cap, const char *name) {
  for (int i = 0; i < *count; i++) {
    if (strcmp((*list)[i].name, name) == 0) return;
  }
  if (*count == *cap) {
    *cap = *cap ? *cap * 2 : 4;
    *list = xrealloc(*list, (size_t)*cap * sizeof(DupName));
  }
  (*list)[*count].name = xstrdup(name);
  (*count)++;
}

static void free_dup_names(DupName *list, int count) {
  for (int i = 0; i < count; i++) free(list[i].name);
  free(list);
}

static void score_cols_free(ScoreCol *cols, int count) {
  for (int i = 0; i < count; i++) {
    free(cols[i].name);
    free(cols[i].norm);
  }
  free(cols);
}

static void errors_add_row(StrBuf *errors, int *count, int line, const char *subject, const char *message) {
  if (*count > 0) sb_putc(errors, ',');
  sb_puts(errors, "{\"line\":");
  json_write_int(errors, line);
  if (subject) {
    sb_puts(errors, ",\"subject\":");
    json_write_string(errors, subject);
  }
  sb_puts(errors, ",\"message\":");
  json_write_string(errors, message);
  sb_putc(errors, '}');
  (*count)++;
}

char *cmd_csv_scores(const Json *root) {
  const Json *csvv = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "csv") : NULL;
  const Json *snapj = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "snapshot") : NULL;
  const Json *csvv2 = (root && root->type == JSON_OBJECT) ? json_obj_get(root, "createSubjects") : NULL;
  int createSubjects = 1;
  if (csvv2 && csvv2->type == JSON_BOOL && !csvv2->boolean) createSubjects = 0;

  char *csvText = (csvv && csvv->type == JSON_STRING) ? xstrdup(csvv->str) : xstrdup("");
  CsvTable table;
  parse_csv(csvText, &table);
  free(csvText);
  Snapshot *snap = snapshot_load(snapj);

  if (table.count < 2) {
    csv_table_free(&table);
    snapshot_free(snap);
    return csv_error_json(400, "CSV 至少需要表头和一行数据");
  }
  if (table.count > 5001) {
    csv_table_free(&table);
    snapshot_free(snap);
    return csv_error_json(400, "一次最多导入 5000 行");
  }

  const CsvRow *header = &table.rows[0];
  int headerCount = header->count;
  int studentNoIndex = -1;
  char **headerRaw = xcalloc(headerCount ? (size_t)headerCount : 1, sizeof(char *));
  char **headerNorm = xcalloc(headerCount ? (size_t)headerCount : 1, sizeof(char *));
  for (int j = 0; j < headerCount; j++) {
    headerRaw[j] = trim_dup(header->cells[j]);
    headerNorm[j] = normalize_header(headerRaw[j]);
    if (studentNoIndex < 0 && is_studentno_header(headerNorm[j])) studentNoIndex = j;
  }
  if (studentNoIndex < 0) {
    for (int j = 0; j < headerCount; j++) {
      free(headerRaw[j]);
      free(headerNorm[j]);
    }
    free(headerRaw);
    free(headerNorm);
    csv_table_free(&table);
    snapshot_free(snap);
    return csv_error_json(400, "CSV 表头必须包含“学号”列");
  }

  ScoreCol *cols = NULL;
  int colCount = 0;
  int colCap = 0;
  DupName *dups = NULL;
  int dupCount = 0;
  int dupCap = 0;
  for (int j = 0; j < headerCount; j++) {
    if (headerRaw[j][0] == '\0') continue;
    if (is_score_ignored_header(headerNorm[j])) continue;
    int isDup = 0;
    for (int k = 0; k < colCount; k++) {
      if (strcmp(cols[k].norm, headerNorm[j]) == 0) {
        isDup = 1;
        break;
      }
    }
    if (isDup) {
      add_unique_name(&dups, &dupCount, &dupCap, headerRaw[j]);
      continue;
    }
    if (colCount == colCap) {
      colCap = colCap ? colCap * 2 : 8;
      cols = xrealloc(cols, (size_t)colCap * sizeof(ScoreCol));
    }
    ScoreCol *c = &cols[colCount++];
    memset(c, 0, sizeof(*c));
    c->index = j;
    c->name = xstrdup(headerRaw[j]);
    c->norm = xstrdup(headerNorm[j]);
  }

  if (dupCount > 0) {
    StrBuf msg;
    sb_init(&msg);
    sb_puts(&msg, "CSV 中存在重复列名：");
    for (int i = 0; i < dupCount; i++) {
      if (i) sb_puts(&msg, "、");
      sb_puts(&msg, dups[i].name);
    }
    char *m = sb_detach(&msg);
    char *out = csv_error_json(400, m);
    free(m);
    free_dup_names(dups, dupCount);
    score_cols_free(cols, colCount);
    for (int j = 0; j < headerCount; j++) {
      free(headerRaw[j]);
      free(headerNorm[j]);
    }
    free(headerRaw);
    free(headerNorm);
    csv_table_free(&table);
    snapshot_free(snap);
    return out;
  }
  free_dup_names(dups, dupCount);
  dups = NULL;
  dupCount = 0;

  if (colCount == 0) {
    score_cols_free(cols, colCount);
    for (int j = 0; j < headerCount; j++) {
      free(headerRaw[j]);
      free(headerNorm[j]);
    }
    free(headerRaw);
    free(headerNorm);
    csv_table_free(&table);
    snapshot_free(snap);
    return csv_error_json(400, "未找到任何科目列");
  }

  /* 科目匹配 / 自动创建判定 */
  StrMap *subjectMap = strmap_create((size_t)snap->subjectCount);
  for (int i = 0; i < snap->subjectCount; i++) strmap_put(subjectMap, snap->subjects[i].name, i);
  StrMap *studentMap = strmap_create((size_t)snap->studentCount);
  for (int i = 0; i < snap->studentCount; i++) strmap_put(studentMap, snap->students[i].studentNo, i);

  StrBuf errorsBuf;
  sb_init(&errorsBuf);
  int errorCount = 0;
  StrBuf subjectsBuf;
  sb_init(&subjectsBuf);
  StrBuf createdBuf;
  sb_init(&createdBuf);
  int createdCount = 0;

  for (int k = 0; k < colCount; k++) {
    ScoreCol *c = &cols[k];
    int sidx = -1;
    if (strmap_get(subjectMap, c->name, &sidx)) {
      c->existing = 1;
      c->created = 0;
      c->skip = 0;
      c->fullScore = snap->subjects[sidx].fullScore;
    } else if (createSubjects) {
      c->existing = 0;
      c->created = 1;
      c->skip = 0;
      c->fullScore = 100.0;
    } else {
      c->existing = 0;
      c->created = 0;
      c->skip = 1;
      c->fullScore = 100.0;
      errors_add_row(&errorsBuf, &errorCount, 1, c->name, "科目不存在（未开启自动创建）");
    }
    if (k) sb_putc(&subjectsBuf, ',');
    sb_puts(&subjectsBuf, "{\"name\":");
    json_write_string(&subjectsBuf, c->name);
    sb_puts(&subjectsBuf, ",\"index\":");
    json_write_int(&subjectsBuf, c->index);
    sb_puts(&subjectsBuf, ",\"fullScore\":");
    json_write_number(&subjectsBuf, c->fullScore);
    sb_puts(&subjectsBuf, ",\"existing\":");
    json_write_bool(&subjectsBuf, c->existing);
    sb_puts(&subjectsBuf, ",\"created\":");
    json_write_bool(&subjectsBuf, c->created);
    sb_puts(&subjectsBuf, ",\"skip\":");
    json_write_bool(&subjectsBuf, c->skip);
    sb_putc(&subjectsBuf, '}');
    if (c->created) {
      if (createdCount) sb_putc(&createdBuf, ',');
      json_write_string(&createdBuf, c->name);
      createdCount++;
    }
  }

  /* 行校验 */
  StrBuf cellsBuf;
  sb_init(&cellsBuf);
  int cellCount = 0;
  for (int i = 1; i < table.count; i++) {
    const CsvRow *row = &table.rows[i];
    int line = i + 1;
    char *no = cell_trim(row, studentNoIndex);
    if (!no || no[0] == '\0') {
      errors_add_row(&errorsBuf, &errorCount, line, NULL, "学号为空");
      free(no);
      continue;
    }
    int stIdx = -1;
    if (!strmap_get(studentMap, no, &stIdx)) {
      char msg[512];
      snprintf(msg, sizeof(msg), "学号 %s 不存在，请先导入学生", no);
      errors_add_row(&errorsBuf, &errorCount, line, NULL, msg);
      free(no);
      continue;
    }
    int studentId = snap->students[stIdx].id;
    for (int k = 0; k < colCount; k++) {
      ScoreCol *c = &cols[k];
      if (c->skip) continue;
      char *raw = cell_trim(row, c->index);
      if (!raw || raw[0] == '\0') {
        free(raw);
        continue;
      }
      double n = 0.0;
      int ok = parse_number_strict(raw, &n);
      if (!ok) {
        char msg[512];
        snprintf(msg, sizeof(msg), "“%s”不是有效成绩", raw);
        errors_add_row(&errorsBuf, &errorCount, line, c->name, msg);
        free(raw);
        continue;
      }
      if (n < 0.0 || n > c->fullScore) {
        char num[64];
        char msg[512];
        format_number(num, sizeof(num), c->fullScore);
        snprintf(msg, sizeof(msg), "成绩必须在 0 ~ %s 之间", num);
        errors_add_row(&errorsBuf, &errorCount, line, c->name, msg);
        free(raw);
        continue;
      }
      if (cellCount) sb_putc(&cellsBuf, ',');
      sb_puts(&cellsBuf, "{\"line\":");
      json_write_int(&cellsBuf, line);
      sb_puts(&cellsBuf, ",\"studentNo\":");
      json_write_string(&cellsBuf, no);
      sb_puts(&cellsBuf, ",\"studentId\":");
      json_write_int(&cellsBuf, studentId);
      sb_puts(&cellsBuf, ",\"subject\":");
      json_write_string(&cellsBuf, c->name);
      sb_puts(&cellsBuf, ",\"subjectIndex\":");
      json_write_int(&cellsBuf, c->index);
      sb_puts(&cellsBuf, ",\"score\":");
      json_write_number(&cellsBuf, round2(n));
      sb_putc(&cellsBuf, '}');
      cellCount++;
      free(raw);
    }
    free(no);
  }

  StrBuf out;
  sb_init(&out);
  sb_puts(&out, "{\"ok\":true,\"studentNoIndex\":");
  json_write_int(&out, studentNoIndex);
  sb_puts(&out, ",\"subjects\":[");
  sb_puts(&out, subjectsBuf.data ? subjectsBuf.data : "");
  sb_puts(&out, "],\"cells\":[");
  sb_puts(&out, cellsBuf.data ? cellsBuf.data : "");
  sb_puts(&out, "],\"errors\":[");
  sb_puts(&out, errorsBuf.data ? errorsBuf.data : "");
  sb_puts(&out, "],\"totalRows\":");
  json_write_int(&out, table.count - 1);
  sb_puts(&out, ",\"errorCount\":");
  json_write_int(&out, errorCount);
  sb_puts(&out, ",\"createdSubjects\":[");
  sb_puts(&out, createdBuf.data ? createdBuf.data : "");
  sb_puts(&out, "]}");

  sb_free(&errorsBuf);
  sb_free(&subjectsBuf);
  sb_free(&createdBuf);
  sb_free(&cellsBuf);
  strmap_free(subjectMap);
  strmap_free(studentMap);
  score_cols_free(cols, colCount);
  for (int j = 0; j < headerCount; j++) {
    free(headerRaw[j]);
    free(headerNorm[j]);
  }
  free(headerRaw);
  free(headerNorm);
  csv_table_free(&table);
  snapshot_free(snap);
  return sb_detach(&out);
}
