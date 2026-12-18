/* score-core: mutate 命令（学生/科目/成绩 CRUD 校验）。 */
#ifndef SCORE_CORE_CRUD_H
#define SCORE_CORE_CRUD_H

#include "json.h"

/* 返回 malloc 的 JSON 输出字符串（业务错误也是 ok:false JSON）。 */
char *cmd_mutate(const Json *root);

#endif
