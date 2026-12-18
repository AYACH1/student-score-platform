/* score-core: 自研 JSON 解析与输出（无第三方依赖）。 */
#ifndef SCORE_CORE_JSON_H
#define SCORE_CORE_JSON_H

#include <stddef.h>
#include "util.h"

typedef enum {
  JSON_NULL = 0,
  JSON_BOOL,
  JSON_NUMBER,
  JSON_STRING,
  JSON_ARRAY,
  JSON_OBJECT
} JsonType;

typedef struct Json Json;

struct Json {
  JsonType type;
  double num;      /* JSON_NUMBER */
  int boolean;     /* JSON_BOOL */
  char *str;       /* JSON_STRING */
  Json **items;    /* JSON_ARRAY */
  size_t count;    /* JSON_ARRAY / JSON_OBJECT */
  size_t cap;      /* JSON_ARRAY */
  char **keys;     /* JSON_OBJECT */
  Json **vals;     /* JSON_OBJECT */
};

/* 解析：成功返回 Json*，失败返回 NULL 并在 *error 写入 malloc 的错误信息（调用方 free）。 */
Json *json_parse(const char *text, char **error);
void json_free(Json *v);

/* 取对象字段；不存在/非对象返回 NULL。重复键取最后一个。 */
Json *json_obj_get(const Json *obj, const char *key);

/* 输出 */
void json_write_string(StrBuf *sb, const char *s);
void json_write_number(StrBuf *sb, double v);
void json_write_int(StrBuf *sb, long long v);
void json_write_bool(StrBuf *sb, int b);
void json_write_null(StrBuf *sb);
void json_write_value(StrBuf *sb, const Json *v);
char *json_stringify(const Json *v);

#endif
