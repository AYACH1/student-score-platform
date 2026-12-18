/* score-core: CSV 导出/解析/导入校验。 */
#ifndef SCORE_CORE_CSV_H
#define SCORE_CORE_CSV_H

#include "json.h"

char *cmd_csv_export(const Json *root);
char *cmd_csv_students(const Json *root);
char *cmd_csv_scores(const Json *root);

#endif
