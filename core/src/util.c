/* score-core: 通用工具实现。 */
#include "util.h"

#include <ctype.h>
#include <errno.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* ---------- 内存 ---------- */

void *xmalloc(size_t n) {
  void *p = malloc(n ? n : 1);
  if (!p) {
    fputs("score-core: out of memory\n", stderr);
    exit(1);
  }
  return p;
}

void *xcalloc(size_t n, size_t size) {
  void *p = calloc(n ? n : 1, size ? size : 1);
  if (!p) {
    fputs("score-core: out of memory\n", stderr);
    exit(1);
  }
  return p;
}

void *xrealloc(void *p, size_t n) {
  void *q = realloc(p, n ? n : 1);
  if (!q) {
    fputs("score-core: out of memory\n", stderr);
    exit(1);
  }
  return q;
}

char *xstrdup(const char *s) {
  if (!s) s = "";
  size_t n = strlen(s);
  char *r = xmalloc(n + 1);
  memcpy(r, s, n + 1);
  return r;
}

char *xstrndup(const char *s, size_t n) {
  char *r = xmalloc(n + 1);
  if (n) memcpy(r, s, n);
  r[n] = '\0';
  return r;
}

/* ---------- StrBuf ---------- */

void sb_init(StrBuf *sb) {
  sb->data = NULL;
  sb->len = 0;
  sb->cap = 0;
}

void sb_free(StrBuf *sb) {
  free(sb->data);
  sb_init(sb);
}

void sb_reserve(StrBuf *sb, size_t extra) {
  if (sb->len + extra + 1 <= sb->cap) return;
  size_t cap = sb->cap ? sb->cap : 256;
  while (cap < sb->len + extra + 1) cap *= 2;
  sb->data = xrealloc(sb->data, cap);
  sb->cap = cap;
}

void sb_putc(StrBuf *sb, char c) {
  sb_reserve(sb, 1);
  sb->data[sb->len++] = c;
  sb->data[sb->len] = '\0';
}

void sb_putn(StrBuf *sb, const char *s, size_t n) {
  if (!n) return;
  sb_reserve(sb, n);
  memcpy(sb->data + sb->len, s, n);
  sb->len += n;
  sb->data[sb->len] = '\0';
}

void sb_puts(StrBuf *sb, const char *s) {
  if (!s) return;
  sb_putn(sb, s, strlen(s));
}

void sb_printf(StrBuf *sb, const char *fmt, ...) {
  va_list ap;
  va_start(ap, fmt);
  char tmp[512];
  int n = vsnprintf(tmp, sizeof(tmp), fmt, ap);
  va_end(ap);
  if (n < 0) return;
  if ((size_t)n < sizeof(tmp)) {
    sb_putn(sb, tmp, (size_t)n);
    return;
  }
  sb_reserve(sb, (size_t)n + 1);
  va_start(ap, fmt);
  vsnprintf(sb->data + sb->len, (size_t)n + 1, fmt, ap);
  va_end(ap);
  sb->len += (size_t)n;
}

char *sb_detach(StrBuf *sb) {
  if (!sb->data) {
    sb->data = xmalloc(1);
    sb->data[0] = '\0';
  }
  char *r = sb->data;
  sb->data = NULL;
  sb->len = 0;
  sb->cap = 0;
  return r;
}

/* ---------- UTF-8 ---------- */

/* 解码一个码点；非法序列按单字节处理并返回 1。返回消耗字节数。 */
static int utf8_next(const unsigned char *s, size_t len, int *cp) {
  if (len == 0) {
    *cp = 0;
    return 0;
  }
  unsigned char c = s[0];
  if (c < 0x80) {
    *cp = c;
    return 1;
  }
  int need;
  int val;
  if ((c & 0xE0) == 0xC0) {
    need = 1;
    val = c & 0x1F;
  } else if ((c & 0xF0) == 0xE0) {
    need = 2;
    val = c & 0x0F;
  } else if ((c & 0xF8) == 0xF0) {
    need = 3;
    val = c & 0x07;
  } else {
    *cp = c;
    return 1;
  }
  if ((size_t)need + 1 > len) {
    *cp = c;
    return 1;
  }
  for (int i = 1; i <= need; i++) {
    if ((s[i] & 0xC0) != 0x80) {
      *cp = c;
      return 1;
    }
    val = (val << 6) | (s[i] & 0x3F);
  }
  *cp = val;
  return need + 1;
}

int utf8_count(const char *s) {
  if (!s) return 0;
  int count = 0;
  const unsigned char *p = (const unsigned char *)s;
  while (*p) {
    if ((*p & 0xC0) != 0x80) count++;
    p++;
  }
  return count;
}

int utf8_is_whitespace(int cp) {
  if (cp >= 0x09 && cp <= 0x0D) return 1;
  if (cp == 0x20 || cp == 0x85 || cp == 0xA0 || cp == 0x1680) return 1;
  if (cp >= 0x2000 && cp <= 0x200A) return 1;
  if (cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F) return 1;
  if (cp == 0x3000 || cp == 0xFEFF) return 1;
  return 0;
}

int str_is_blank(const char *s) {
  if (!s) return 1;
  size_t n = strlen(s);
  size_t i = 0;
  while (i < n) {
    int cp;
    int k = utf8_next((const unsigned char *)s + i, n - i, &cp);
    if (k <= 0) break;
    if (!utf8_is_whitespace(cp)) return 0;
    i += (size_t)k;
  }
  return 1;
}

char *trim_dup(const char *s) {
  if (!s) return xstrdup("");
  size_t n = strlen(s);
  size_t start = 0;
  size_t end = n;
  while (start < end) {
    int cp;
    int k = utf8_next((const unsigned char *)s + start, end - start, &cp);
    if (k <= 0 || !utf8_is_whitespace(cp)) break;
    start += (size_t)k;
  }
  while (end > start) {
    size_t p = end - 1;
    while (p > start && ((unsigned char)s[p] & 0xC0) == 0x80) p--;
    int cp;
    int k = utf8_next((const unsigned char *)s + p, end - p, &cp);
    if (k <= 0 || !utf8_is_whitespace(cp)) break;
    end = p;
  }
  return xstrndup(s + start, end - start);
}

char *normalize_header(const char *h) {
  StrBuf sb;
  sb_init(&sb);
  if (h) {
    size_t n = strlen(h);
    const unsigned char *p = (const unsigned char *)h;
    size_t i = 0;
    while (i < n) {
      int cp;
      int k = utf8_next(p + i, n - i, &cp);
      if (k <= 0) break;
      if (utf8_is_whitespace(cp)) {
        i += (size_t)k;
        continue;
      }
      if (cp >= 'A' && cp <= 'Z') {
        sb_putc(&sb, (char)(cp + 32));
      } else {
        sb_putn(&sb, (const char *)p + i, (size_t)k);
      }
      i += (size_t)k;
    }
  }
  return sb_detach(&sb);
}

/* ---------- ASCII 大小写不敏感 ---------- */

static unsigned char fold_ascii(unsigned char c) {
  return (c >= 'A' && c <= 'Z') ? (unsigned char)(c + 32) : c;
}

int ascii_ci_eq(const char *a, const char *b) {
  if (!a) a = "";
  if (!b) b = "";
  while (*a && *b) {
    if (fold_ascii((unsigned char)*a) != fold_ascii((unsigned char)*b)) return 0;
    a++;
    b++;
  }
  return *a == '\0' && *b == '\0';
}

int ascii_ci_cmp(const char *a, const char *b) {
  if (!a) a = "";
  if (!b) b = "";
  while (*a && *b) {
    unsigned char ca = fold_ascii((unsigned char)*a);
    unsigned char cb = fold_ascii((unsigned char)*b);
    if (ca != cb) return ca < cb ? -1 : 1;
    a++;
    b++;
  }
  if (*a) return 1;
  if (*b) return -1;
  return 0;
}

int ci_contains(const char *haystack, const char *needle) {
  if (!haystack) haystack = "";
  if (!needle || !*needle) return 1;
  size_t hn = strlen(haystack);
  size_t nn = strlen(needle);
  if (nn > hn) return 0;
  for (size_t i = 0; i + nn <= hn; i++) {
    size_t j = 0;
    while (j < nn && fold_ascii((unsigned char)haystack[i + j]) == fold_ascii((unsigned char)needle[j])) j++;
    if (j == nn) return 1;
  }
  return 0;
}

int text_sort_cmp(const char *a, const char *b) {
  int c = ascii_ci_cmp(a, b);
  if (c) return c;
  return strcmp(a ? a : "", b ? b : "");
}

/* ---------- 数值 ---------- */

#define SCORE_EPSILON 2.220446049250313e-16

double round2(double x) {
  if (!isfinite(x)) return x;
  double v = (x + SCORE_EPSILON) * 100.0;
  double r = floor(v + 0.5);
  return r / 100.0;
}

void format_number(char *out, size_t cap, double x) {
  if (!out || cap == 0) return;
  if (!isfinite(x)) {
    snprintf(out, cap, "null");
    return;
  }
  double r = round2(x);
  if (r == 0.0) r = 0.0; /* 归一化 -0 */
  if (fabs(r) >= 1e15) {
    snprintf(out, cap, "%.17g", r);
    return;
  }
  snprintf(out, cap, "%.2f", r);
  char *dot = strchr(out, '.');
  if (dot) {
    char *e = out + strlen(out) - 1;
    while (e > dot && *e == '0') {
      *e = '\0';
      e--;
    }
    if (*e == '.') *e = '\0';
  }
  if (strcmp(out, "-0") == 0) snprintf(out, cap, "0");
}

int parse_number_strict(const char *text, double *out) {
  if (!text || !out) return 0;
  char *t = trim_dup(text);
  int ok = 0;
  if (t[0] != '\0') {
    char *end = NULL;
    errno = 0;
    double v = strtod(t, &end);
    if (end != t && end && *end == '\0' && isfinite(v)) {
      *out = v;
      ok = 1;
    }
  }
  free(t);
  return ok;
}

/* ---------- 时间 ---------- */

char *iso_now(void) {
  struct timespec ts;
  int have = 0;
  ts.tv_sec = 0;
  ts.tv_nsec = 0;
#if defined(TIME_UTC)
  have = timespec_get(&ts, TIME_UTC) == TIME_UTC;
#endif
  time_t sec = have ? ts.tv_sec : time(NULL);
  long ms = have ? (long)(ts.tv_nsec / 1000000L) : 0;
  if (ms < 0) ms = 0;
  if (ms > 999) ms = 999;
  struct tm tmv;
  struct tm *g = gmtime(&sec);
  char base[64];
  if (g) {
    tmv = *g;
    if (strftime(base, sizeof(base), "%Y-%m-%dT%H:%M:%S", &tmv) == 0) {
      snprintf(base, sizeof(base), "1970-01-01T00:00:00");
    }
  } else {
    snprintf(base, sizeof(base), "1970-01-01T00:00:00");
  }
  char out[80];
  snprintf(out, sizeof(out), "%s.%03ldZ", base, ms);
  return xstrdup(out);
}

/* ---------- StrMap（ASCII 大小写不敏感） ---------- */

typedef struct {
  char *key;
  int value;
  int used;
} StrMapSlot;

struct StrMap {
  StrMapSlot *slots;
  size_t cap;
  size_t count;
};

static unsigned long long str_hash_ci(const char *s) {
  unsigned long long h = 1469598103934665603ULL;
  if (!s) s = "";
  for (; *s; s++) {
    unsigned char c = fold_ascii((unsigned char)*s);
    h ^= (unsigned long long)c;
    h *= 1099511628211ULL;
  }
  return h;
}

StrMap *strmap_create(size_t expected) {
  StrMap *m = xcalloc(1, sizeof(StrMap));
  size_t cap = 16;
  while (cap < expected * 2 + 8) cap *= 2;
  m->slots = xcalloc(cap, sizeof(StrMapSlot));
  m->cap = cap;
  m->count = 0;
  return m;
}

static void strmap_grow(StrMap *m) {
  size_t oldcap = m->cap;
  StrMapSlot *old = m->slots;
  m->cap = oldcap * 2;
  m->slots = xcalloc(m->cap, sizeof(StrMapSlot));
  m->count = 0;
  for (size_t i = 0; i < oldcap; i++) {
    if (old[i].used) {
      strmap_put(m, old[i].key, old[i].value);
      free(old[i].key);
    }
  }
  free(old);
}

void strmap_put(StrMap *m, const char *key, int value) {
  if (!m) return;
  if ((m->count + 1) * 10 >= m->cap * 7) strmap_grow(m);
  size_t mask = m->cap - 1;
  size_t idx = (size_t)(str_hash_ci(key) & mask);
  for (;;) {
    if (!m->slots[idx].used) {
      m->slots[idx].used = 1;
      m->slots[idx].key = xstrdup(key ? key : "");
      m->slots[idx].value = value;
      m->count++;
      return;
    }
    if (ascii_ci_eq(m->slots[idx].key, key)) {
      m->slots[idx].value = value;
      return;
    }
    idx = (idx + 1) & mask;
  }
}

int strmap_get(const StrMap *m, const char *key, int *out) {
  if (!m) return 0;
  size_t mask = m->cap - 1;
  size_t idx = (size_t)(str_hash_ci(key) & mask);
  for (;;) {
    if (!m->slots[idx].used) return 0;
    if (ascii_ci_eq(m->slots[idx].key, key)) {
      if (out) *out = m->slots[idx].value;
      return 1;
    }
    idx = (idx + 1) & mask;
  }
}

void strmap_free(StrMap *m) {
  if (!m) return;
  for (size_t i = 0; i < m->cap; i++) {
    if (m->slots[i].used) free(m->slots[i].key);
  }
  free(m->slots);
  free(m);
}
