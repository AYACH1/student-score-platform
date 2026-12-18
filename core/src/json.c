/* score-core: 自研 JSON 解析与输出实现。 */
#include "json.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static Json *json_new(JsonType t) {
  Json *v = xcalloc(1, sizeof(Json));
  v->type = t;
  return v;
}

void json_free(Json *v) {
  if (!v) return;
  switch (v->type) {
    case JSON_STRING:
      free(v->str);
      break;
    case JSON_ARRAY:
      for (size_t i = 0; i < v->count; i++) json_free(v->items[i]);
      free(v->items);
      break;
    case JSON_OBJECT:
      for (size_t i = 0; i < v->count; i++) {
        free(v->keys[i]);
        json_free(v->vals[i]);
      }
      free(v->keys);
      free(v->vals);
      break;
    default:
      break;
  }
  free(v);
}

Json *json_obj_get(const Json *obj, const char *key) {
  if (!obj || obj->type != JSON_OBJECT || !key) return NULL;
  for (size_t i = obj->count; i > 0; i--) {
    if (strcmp(obj->keys[i - 1], key) == 0) return obj->vals[i - 1];
  }
  return NULL;
}

/* ---------- 解析 ---------- */

typedef struct {
  const char *s;
  size_t len;
  size_t pos;
  int depth;
  char *err;
} Parser;

static void perr(Parser *p, const char *msg) {
  if (!p->err) p->err = xstrdup(msg);
}

static void skip_ws(Parser *p) {
  while (p->pos < p->len) {
    char c = p->s[p->pos];
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
      p->pos++;
    } else {
      break;
    }
  }
}

static int hexval(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static int parse_hex4(Parser *p, unsigned *out) {
  if (p->pos + 4 > p->len) return 0;
  unsigned v = 0;
  for (int i = 0; i < 4; i++) {
    int h = hexval(p->s[p->pos + (size_t)i]);
    if (h < 0) return 0;
    v = (v << 4) | (unsigned)h;
  }
  p->pos += 4;
  *out = v;
  return 1;
}

static void append_utf8(StrBuf *sb, unsigned cp) {
  if (cp < 0x80) {
    sb_putc(sb, (char)cp);
  } else if (cp < 0x800) {
    sb_putc(sb, (char)(0xC0 | (cp >> 6)));
    sb_putc(sb, (char)(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    sb_putc(sb, (char)(0xE0 | (cp >> 12)));
    sb_putc(sb, (char)(0x80 | ((cp >> 6) & 0x3F)));
    sb_putc(sb, (char)(0x80 | (cp & 0x3F)));
  } else {
    sb_putc(sb, (char)(0xF0 | (cp >> 18)));
    sb_putc(sb, (char)(0x80 | ((cp >> 12) & 0x3F)));
    sb_putc(sb, (char)(0x80 | ((cp >> 6) & 0x3F)));
    sb_putc(sb, (char)(0x80 | (cp & 0x3F)));
  }
}

/* 解析字符串；p->pos 指向起始引号。 */
static char *parse_raw_string(Parser *p) {
  p->pos++; /* 跳过 " */
  StrBuf sb;
  sb_init(&sb);
  while (p->pos < p->len) {
    unsigned char c = (unsigned char)p->s[p->pos++];
    if (c == '"') {
      return sb_detach(&sb);
    }
    if (c == '\\') {
      if (p->pos >= p->len) {
        perr(p, "unterminated escape sequence");
        break;
      }
      char e = p->s[p->pos++];
      switch (e) {
        case '"': sb_putc(&sb, '"'); break;
        case '\\': sb_putc(&sb, '\\'); break;
        case '/': sb_putc(&sb, '/'); break;
        case 'b': sb_putc(&sb, '\b'); break;
        case 'f': sb_putc(&sb, '\f'); break;
        case 'n': sb_putc(&sb, '\n'); break;
        case 'r': sb_putc(&sb, '\r'); break;
        case 't': sb_putc(&sb, '\t'); break;
        case 'u': {
          unsigned cp = 0;
          if (!parse_hex4(p, &cp)) {
            perr(p, "invalid unicode escape");
            break;
          }
          if (cp >= 0xD800 && cp <= 0xDBFF) {
            if (p->pos + 6 <= p->len && p->s[p->pos] == '\\' && p->s[p->pos + 1] == 'u') {
              size_t save = p->pos;
              p->pos += 2;
              unsigned lo = 0;
              if (parse_hex4(p, &lo) && lo >= 0xDC00 && lo <= 0xDFFF) {
                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
              } else {
                p->pos = save;
                cp = 0xFFFD;
              }
            } else {
              cp = 0xFFFD;
            }
          } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
            cp = 0xFFFD;
          }
          if (cp == 0) cp = 0xFFFD; /* C 字符串无法承载内嵌 NUL */
          append_utf8(&sb, cp);
          break;
        }
        default:
          perr(p, "invalid escape character");
          break;
      }
      if (p->err) break;
    } else if (c < 0x20) {
      perr(p, "unescaped control character in string");
      break;
    } else {
      sb_putc(&sb, (char)c);
    }
  }
  if (!p->err) perr(p, "unterminated string");
  sb_free(&sb);
  return NULL;
}

static Json *parse_value(Parser *p);

static Json *parse_number(Parser *p) {
  size_t start = p->pos;
  if (p->pos < p->len && p->s[p->pos] == '-') p->pos++;
  if (p->pos >= p->len) {
    perr(p, "invalid number");
    return NULL;
  }
  if (p->s[p->pos] == '0') {
    p->pos++;
  } else if (p->s[p->pos] >= '1' && p->s[p->pos] <= '9') {
    while (p->pos < p->len && p->s[p->pos] >= '0' && p->s[p->pos] <= '9') p->pos++;
  } else {
    perr(p, "invalid number");
    return NULL;
  }
  if (p->pos < p->len && p->s[p->pos] == '.') {
    p->pos++;
    if (p->pos >= p->len || p->s[p->pos] < '0' || p->s[p->pos] > '9') {
      perr(p, "invalid number fraction");
      return NULL;
    }
    while (p->pos < p->len && p->s[p->pos] >= '0' && p->s[p->pos] <= '9') p->pos++;
  }
  if (p->pos < p->len && (p->s[p->pos] == 'e' || p->s[p->pos] == 'E')) {
    p->pos++;
    if (p->pos < p->len && (p->s[p->pos] == '+' || p->s[p->pos] == '-')) p->pos++;
    if (p->pos >= p->len || p->s[p->pos] < '0' || p->s[p->pos] > '9') {
      perr(p, "invalid number exponent");
      return NULL;
    }
    while (p->pos < p->len && p->s[p->pos] >= '0' && p->s[p->pos] <= '9') p->pos++;
  }
  size_t n = p->pos - start;
  char *tmp = xstrndup(p->s + start, n);
  double d = strtod(tmp, NULL);
  free(tmp);
  Json *v = json_new(JSON_NUMBER);
  v->num = d;
  return v;
}

static Json *parse_array(Parser *p) {
  p->pos++; /* [ */
  p->depth++;
  if (p->depth > 256) {
    perr(p, "nesting too deep");
    p->depth--;
    return NULL;
  }
  Json *arr = json_new(JSON_ARRAY);
  skip_ws(p);
  if (p->pos < p->len && p->s[p->pos] == ']') {
    p->pos++;
    p->depth--;
    return arr;
  }
  for (;;) {
    Json *item = parse_value(p);
    if (!item) {
      json_free(arr);
      p->depth--;
      return NULL;
    }
    if (arr->count == arr->cap) {
      arr->cap = arr->cap ? arr->cap * 2 : 8;
      arr->items = xrealloc(arr->items, arr->cap * sizeof(Json *));
    }
    arr->items[arr->count++] = item;
    skip_ws(p);
    if (p->pos >= p->len) {
      perr(p, "unterminated array");
      json_free(arr);
      p->depth--;
      return NULL;
    }
    if (p->s[p->pos] == ',') {
      p->pos++;
      continue;
    }
    if (p->s[p->pos] == ']') {
      p->pos++;
      p->depth--;
      return arr;
    }
    perr(p, "expected ',' or ']' in array");
    json_free(arr);
    p->depth--;
    return NULL;
  }
}

static Json *parse_object(Parser *p) {
  p->pos++; /* { */
  p->depth++;
  if (p->depth > 256) {
    perr(p, "nesting too deep");
    p->depth--;
    return NULL;
  }
  Json *obj = json_new(JSON_OBJECT);
  skip_ws(p);
  if (p->pos < p->len && p->s[p->pos] == '}') {
    p->pos++;
    p->depth--;
    return obj;
  }
  for (;;) {
    skip_ws(p);
    if (p->pos >= p->len || p->s[p->pos] != '"') {
      perr(p, "expected string key in object");
      json_free(obj);
      p->depth--;
      return NULL;
    }
    char *key = parse_raw_string(p);
    if (!key) {
      json_free(obj);
      p->depth--;
      return NULL;
    }
    skip_ws(p);
    if (p->pos >= p->len || p->s[p->pos] != ':') {
      free(key);
      perr(p, "expected ':' in object");
      json_free(obj);
      p->depth--;
      return NULL;
    }
    p->pos++;
    Json *val = parse_value(p);
    if (!val) {
      free(key);
      json_free(obj);
      p->depth--;
      return NULL;
    }
    if (obj->count == obj->cap) {
      obj->cap = obj->cap ? obj->cap * 2 : 8;
      obj->keys = xrealloc(obj->keys, obj->cap * sizeof(char *));
      obj->vals = xrealloc(obj->vals, obj->cap * sizeof(Json *));
    }
    obj->keys[obj->count] = key;
    obj->vals[obj->count] = val;
    obj->count++;
    skip_ws(p);
    if (p->pos >= p->len) {
      perr(p, "unterminated object");
      json_free(obj);
      p->depth--;
      return NULL;
    }
    if (p->s[p->pos] == ',') {
      p->pos++;
      continue;
    }
    if (p->s[p->pos] == '}') {
      p->pos++;
      p->depth--;
      return obj;
    }
    perr(p, "expected ',' or '}' in object");
    json_free(obj);
    p->depth--;
    return NULL;
  }
}

static Json *parse_value(Parser *p) {
  skip_ws(p);
  if (p->pos >= p->len) {
    perr(p, "unexpected end of input");
    return NULL;
  }
  char c = p->s[p->pos];
  if (c == '{') return parse_object(p);
  if (c == '[') return parse_array(p);
  if (c == '"') {
    char *s = parse_raw_string(p);
    if (!s) return NULL;
    Json *v = json_new(JSON_STRING);
    v->str = s;
    return v;
  }
  if (c == 't') {
    if (p->len - p->pos >= 4 && memcmp(p->s + p->pos, "true", 4) == 0) {
      p->pos += 4;
      Json *v = json_new(JSON_BOOL);
      v->boolean = 1;
      return v;
    }
    perr(p, "invalid literal");
    return NULL;
  }
  if (c == 'f') {
    if (p->len - p->pos >= 5 && memcmp(p->s + p->pos, "false", 5) == 0) {
      p->pos += 5;
      Json *v = json_new(JSON_BOOL);
      v->boolean = 0;
      return v;
    }
    perr(p, "invalid literal");
    return NULL;
  }
  if (c == 'n') {
    if (p->len - p->pos >= 4 && memcmp(p->s + p->pos, "null", 4) == 0) {
      p->pos += 4;
      return json_new(JSON_NULL);
    }
    perr(p, "invalid literal");
    return NULL;
  }
  if (c == '-' || (c >= '0' && c <= '9')) return parse_number(p);
  perr(p, "unexpected character");
  return NULL;
}

Json *json_parse(const char *text, char **error) {
  if (error) *error = NULL;
  Parser p;
  memset(&p, 0, sizeof(p));
  p.s = text ? text : "";
  p.len = strlen(p.s);
  p.pos = 0;
  p.depth = 0;
  p.err = NULL;
  /* 容忍 UTF-8 BOM */
  if (p.len >= 3 && (unsigned char)p.s[0] == 0xEF && (unsigned char)p.s[1] == 0xBB &&
      (unsigned char)p.s[2] == 0xBF) {
    p.s += 3;
    p.len -= 3;
  }
  skip_ws(&p);
  if (p.pos >= p.len) {
    if (error) {
      *error = xstrdup("empty input");
    } else {
      free(p.err);
    }
    return NULL;
  }
  Json *v = parse_value(&p);
  if (!v) {
    if (error) {
      *error = p.err ? p.err : xstrdup("parse error");
    } else {
      free(p.err);
    }
    return NULL;
  }
  skip_ws(&p);
  if (p.pos != p.len) {
    perr(&p, "unexpected trailing characters");
    json_free(v);
    if (error) {
      *error = p.err ? p.err : xstrdup("parse error");
    } else {
      free(p.err);
    }
    return NULL;
  }
  free(p.err);
  return v;
}

/* ---------- 输出 ---------- */

void json_write_string(StrBuf *sb, const char *s) {
  sb_putc(sb, '"');
  if (s) {
    const unsigned char *p = (const unsigned char *)s;
    while (*p) {
      unsigned char c = *p;
      switch (c) {
        case '"': sb_puts(sb, "\\\""); p++; continue;
        case '\\': sb_puts(sb, "\\\\"); p++; continue;
        case '\b': sb_puts(sb, "\\b"); p++; continue;
        case '\f': sb_puts(sb, "\\f"); p++; continue;
        case '\n': sb_puts(sb, "\\n"); p++; continue;
        case '\r': sb_puts(sb, "\\r"); p++; continue;
        case '\t': sb_puts(sb, "\\t"); p++; continue;
        default: break;
      }
      if (c < 0x20) {
        sb_printf(sb, "\\u%04x", (unsigned)c);
        p++;
        continue;
      }
      if (c == 0xEF && p[1] == 0xBB && p[2] == 0xBF) {
        /* UTF-8 BOM 以 \ufeff 转义输出，避免出现在 JSON 文本控制流之外 */
        sb_puts(sb, "\\ufeff");
        p += 3;
        continue;
      }
      sb_putc(sb, (char)c);
      p++;
    }
  }
  sb_putc(sb, '"');
}

void json_write_number(StrBuf *sb, double v) {
  char buf[64];
  format_number(buf, sizeof(buf), v);
  sb_puts(sb, buf);
}

void json_write_int(StrBuf *sb, long long v) {
  sb_printf(sb, "%lld", v);
}

void json_write_bool(StrBuf *sb, int b) {
  sb_puts(sb, b ? "true" : "false");
}

void json_write_null(StrBuf *sb) {
  sb_puts(sb, "null");
}

void json_write_value(StrBuf *sb, const Json *v) {
  if (!v) {
    json_write_null(sb);
    return;
  }
  switch (v->type) {
    case JSON_NULL:
      json_write_null(sb);
      break;
    case JSON_BOOL:
      json_write_bool(sb, v->boolean);
      break;
    case JSON_NUMBER:
      json_write_number(sb, v->num);
      break;
    case JSON_STRING:
      json_write_string(sb, v->str);
      break;
    case JSON_ARRAY:
      sb_putc(sb, '[');
      for (size_t i = 0; i < v->count; i++) {
        if (i) sb_putc(sb, ',');
        json_write_value(sb, v->items[i]);
      }
      sb_putc(sb, ']');
      break;
    case JSON_OBJECT:
      sb_putc(sb, '{');
      for (size_t i = 0; i < v->count; i++) {
        if (i) sb_putc(sb, ',');
        json_write_string(sb, v->keys[i]);
        sb_putc(sb, ':');
        json_write_value(sb, v->vals[i]);
      }
      sb_putc(sb, '}');
      break;
  }
}

char *json_stringify(const Json *v) {
  StrBuf sb;
  sb_init(&sb);
  json_write_value(&sb, v);
  return sb_detach(&sb);
}
