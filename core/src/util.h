/* score-core: 通用工具（字符串、UTF-8、数值格式化、哈希表）。 */
#ifndef SCORE_CORE_UTIL_H
#define SCORE_CORE_UTIL_H

#include <stddef.h>

typedef struct {
  char *data;
  size_t len;
  size_t cap;
} StrBuf;

void *xmalloc(size_t n);
void *xcalloc(size_t n, size_t size);
void *xrealloc(void *p, size_t n);
char *xstrdup(const char *s);
char *xstrndup(const char *s, size_t n);

void sb_init(StrBuf *sb);
void sb_free(StrBuf *sb);
void sb_reserve(StrBuf *sb, size_t extra);
void sb_putc(StrBuf *sb, char c);
void sb_putn(StrBuf *sb, const char *s, size_t n);
void sb_puts(StrBuf *sb, const char *s);
void sb_printf(StrBuf *sb, const char *fmt, ...);
char *sb_detach(StrBuf *sb);

/* UTF-8 与文本处理 */
int utf8_count(const char *s);
int utf8_is_whitespace(int cp);
int str_is_blank(const char *s);
char *trim_dup(const char *s);
char *normalize_header(const char *h);

/* ASCII 大小写不敏感比较（非 ASCII 字节按原样比较） */
int ascii_ci_eq(const char *a, const char *b);
int ascii_ci_cmp(const char *a, const char *b);
int ci_contains(const char *haystack, const char *needle);
/* 排序用：先 ASCII 大小写不敏感，再按原始字节（稳定确定） */
int text_sort_cmp(const char *a, const char *b);

/* 数值：round(x*100)/100，对齐 JS Math.round((x+EPSILON)*100)/100 */
double round2(double x);
void format_number(char *out, size_t cap, double x);
int parse_number_strict(const char *text, double *out);

/* ISO-8601 UTC 时间戳（毫秒）：2026-12-17T15:40:00.123Z */
char *iso_now(void);

/* ASCII 大小写不敏感的字符串哈希表（键为 UTF-8 字符串） */
typedef struct StrMap StrMap;
StrMap *strmap_create(size_t expected);
void strmap_put(StrMap *m, const char *key, int value);
int strmap_get(const StrMap *m, const char *key, int *out);
void strmap_free(StrMap *m);

#endif
