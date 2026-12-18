/* score-core: 入口与命令分发。
 *
 * 协议：docs/core-protocol.md
 * - stdin: UTF-8 JSON；stdout: 单个 JSON 对象；业务错误退出码 0。
 * - 命令行/JSON 无法解析等致命错误：stderr 诊断，退出码 1。
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

#include "crud.h"
#include "csv.h"
#include "json.h"
#include "selftest.h"
#include "stats.h"
#include "util.h"

#define STR2(x) #x
#define STR(x) STR2(x)
#define GCC_VERSION_STR STR(__GNUC__) "." STR(__GNUC_MINOR__) "." STR(__GNUC_PATCHLEVEL__)

static char *cmd_info(void) {
  StrBuf sb;
  sb_init(&sb);
  sb_puts(&sb, "{\"ok\":true,\"name\":\"score-core\",\"version\":\"1.0.0\",\"language\":\"C11\",\"compiler\":\"gcc ");
  sb_puts(&sb, GCC_VERSION_STR);
  sb_puts(&sb, "\",\"features\":[\"students-crud\",\"subjects-crud\",\"scores-crud\",\"stats\",\"ranking\",\"csv-parse\",\"csv-export\",\"json-ipc\"],");
  sb_puts(&sb, "\"commands\":[\"info\",\"selftest\",\"compute\",\"mutate\",\"csv.students\",\"csv.scores\",\"csv.export\"]}");
  return sb_detach(&sb);
}

static char *read_stdin_all(void) {
  StrBuf sb;
  sb_init(&sb);
  char buf[8192];
  size_t n;
  while ((n = fread(buf, 1, sizeof(buf), stdin)) > 0) sb_putn(&sb, buf, n);
  return sb_detach(&sb);
}

int main(int argc, char **argv) {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  _setmode(_fileno(stderr), _O_BINARY);
#endif
  if (argc < 2) {
    fprintf(stderr, "usage: score_core.exe <info|selftest|compute|mutate|csv.export|csv.students|csv.scores>\n");
    return 1;
  }
  const char *cmd = argv[1];
  if (strcmp(cmd, "info") == 0) {
    char *out = cmd_info();
    fputs(out, stdout);
    fputc('\n', stdout);
    free(out);
    return 0;
  }
  if (strcmp(cmd, "selftest") == 0) {
    char *out = cmd_selftest();
    fputs(out, stdout);
    fputc('\n', stdout);
    free(out);
    return 0;
  }
  int known = strcmp(cmd, "compute") == 0 || strcmp(cmd, "mutate") == 0 || strcmp(cmd, "csv.export") == 0 ||
              strcmp(cmd, "csv.students") == 0 || strcmp(cmd, "csv.scores") == 0;
  if (!known) {
    fprintf(stderr, "score-core: unknown command: %s\n", cmd);
    return 1;
  }

  char *input = read_stdin_all();
  char *err = NULL;
  Json *root = json_parse(input, &err);
  free(input);
  if (!root) {
    fprintf(stderr, "score-core: invalid JSON input: %s\n", err ? err : "parse error");
    free(err);
    return 1;
  }

  char *out = NULL;
  if (root->type != JSON_OBJECT) {
    out = xstrdup("{\"ok\":false,\"status\":400,\"message\":\"请求格式不正确\"}");
  } else if (strcmp(cmd, "compute") == 0) {
    out = cmd_compute(root);
  } else if (strcmp(cmd, "mutate") == 0) {
    out = cmd_mutate(root);
  } else if (strcmp(cmd, "csv.export") == 0) {
    out = cmd_csv_export(root);
  } else if (strcmp(cmd, "csv.students") == 0) {
    out = cmd_csv_students(root);
  } else {
    out = cmd_csv_scores(root);
  }
  json_free(root);
  fputs(out, stdout);
  fputc('\n', stdout);
  free(out);
  return 0;
}
