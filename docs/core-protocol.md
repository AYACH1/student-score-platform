# score-core v1 协议（C 核心 ↔ Node 胶水层）

> 本文件是冻结接口。C 核心二进制：`core/bin/score_core.exe`（Windows x64）。
> Node 通过 stdin 传入 UTF-8 JSON、读取 stdout JSON 调用。所有输出均为单个 JSON 对象。
> **业务错误也必须输出 JSON 且进程退出码为 0**（`{ "ok": false, "status": 400, "message": "..." }`）；
> 仅当命令行/JSON 彻底无法解析等致命错误时退出码为 1（stderr 可写诊断信息）。

## 0. 通用约定

- C11，UTF-8，无第三方依赖。JSON 字符串必须正确转义（`"`、`\`、控制字符），中文原样输出。
- 对象字段名固定为 camelCase。
- 时间：ISO-8601 UTC，形如 `2026-12-17T15:40:00.123Z`，由 C 生成。
- 数值保留 2 位小数：`round(x * 100) / 100`（与 JS `Math.round((x+EPSILON)*100)/100` 对齐；整数/常规数据应一致）。
- 身份校验规则与现有 Node 行为保持一致（见各命令）。
- C 核心不得依赖数据库；所有业务数据通过 `snapshot` 传入。

### 快照 snapshot

```json
{
  "subjects": [
    { "id": 1, "name": "高等数学", "fullScore": 100, "sortOrder": 1 }
  ],
  "students": [
    {
      "id": 1, "studentNo": "2023001", "name": "张三", "gender": "男",
      "className": "计科2301", "groupName": "1组", "notes": "",
      "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": "2026-01-01T00:00:00.000Z"
    }
  ],
  "scores": [
    { "studentId": 1, "subjectId": 1, "score": 92 }
  ]
}
```

- `scores` 只包含已录入成绩；缺失成绩不占条目。
- `students`/`subjects` 的 ID 为正整数，已有 ID 可能不连续。
- 输入可能包含未知字段，忽略即可。

## 1. `score_core.exe info`

无 stdin。输出：

```json
{
  "ok": true,
  "name": "score-core",
  "version": "1.0.0",
  "language": "C11",
  "compiler": "gcc 16.2.0",
  "features": ["students-crud", "subjects-crud", "scores-crud", "stats", "ranking", "csv-parse", "csv-export", "json-ipc"],
  "commands": ["info", "selftest", "compute", "mutate", "csv.students", "csv.scores", "csv.export"]
}
```

## 2. `score_core.exe selftest`

无 stdin。在 C 内部的数据结构上完成至少这些用例：创建学生/科目/成绩、修改、删除、重复学号拒绝、成绩越界拒绝、总分/平均分/及格率/排名断言、CSV 解析（含引号/逗号）与校验。输出：

```json
{ "ok": true, "total": 12, "passed": 12, "failed": 0, "tests": [ { "name": "student-crud", "passed": true } ] }
```

任一用例失败则 `ok:false`、退出码仍为 0 并列出 `failed`；供 Node 和验收脚本调用。

## 3. `score_core.exe compute`

输入：

```json
{
  "snapshot": { "students": [], "subjects": [], "scores": [] },
  "filters": { "className": "", "groupName": "", "search": "" },
  "sort": { "by": "default", "order": "", "subjectId": 0 },
  "focusStudentId": 0
}
```

- `filters` 可缺省。`className`/`groupName` 精确匹配；`search` 对学号、姓名、班级、小组做大小写不敏感子串匹配（空串=不过滤）。
- `sort.by`：`default`（班级→学号，空班级排最后）、`studentNo`、`name`、`class`、`group`、`total`、`average`、`rate`、`subject`。
  - `total`/`average`/`rate`/`subject` 未显式给 `order` 时默认 `desc`，其余默认 `asc`。
  - `order`：`asc`/`desc`。`subject` 使用 `subjectId`，缺失成绩者永远排最后；并列时按学号升序。
- `focusStudentId > 0` 时，`personal` 用**全量学生**（不受 filters 影响）计算：班级排名（同班级；班级为空则全体）与年级排名（全体）；否则 `personal` 为 `null`。

输出：

```json
{
  "ok": true,
  "core": { "name": "score-core", "version": "1.0.0", "language": "C11", "command": "compute" },
  "stats": {
    "filters": { "className": "", "groupName": "" },
    "thresholds": { "pass": 60, "excellent": 90 },
    "studentCount": 12, "subjectCount": 4, "scoreCount": 40,
    "expectedScoreCount": 48, "completionRate": 83.33,
    "overall": { "averageRate": 78.5, "passRate": 82.5, "excellentRate": 35.0 },
    "distribution": {
      "labels": ["不及格 (<60%)", "及格 (60–69%)", "中等 (70–79%)", "良好 (80–89%)", "优秀 (90–100%)"],
      "counts": [5, 4, 8, 10, 13], "total": 40
    },
    "subjects": [
      { "id": 1, "name": "高等数学", "fullScore": 100, "count": 12,
        "average": 77.5, "averageRate": 77.5, "passRate": 83.33,
        "excellentRate": 33.33, "max": 95, "min": 45 }
    ],
    "classes": [
      { "className": "计科2301", "studentCount": 4, "scoreCount": 12,
        "averageRate": 75.0, "passRate": 83.33, "excellentRate": 33.33 }
    ],
    "groups": [
      { "groupName": "1组", "studentCount": 6, "scoreCount": 18,
        "averageRate": 80.0, "passRate": 88.89, "excellentRate": 38.89 }
    ],
    "ranking": [
      { "id": 1, "studentNo": "2023001", "name": "张三", "gender": "男",
        "className": "计科2301", "groupName": "1组", "notes": "",
        "createdAt": "...", "updatedAt": "...",
        "totals": { "total": 275, "average": 91.67, "rate": 91.67, "averageRate": 91.67,
                    "enteredCount": 3, "missingCount": 0, "subjectCount": 3 },
        "rank": 1 }
    ]
  },
  "students": [
    { "id": 1, "studentNo": "2023001", "name": "张三", "gender": "男",
      "className": "计科2301", "groupName": "1组", "notes": "",
      "createdAt": "...", "updatedAt": "...",
      "scores": { "1": 92, "2": 88, "3": 95 },
      "totals": { "total": 275, "average": 91.67, "rate": 91.67, "averageRate": 91.67,
                  "enteredCount": 3, "missingCount": 0, "subjectCount": 3 },
      "rank": 1 }
  ],
  "personal": null
}
```

统计口径（与现有 `server/stats.mjs` 严格一致）：

- 单学生 `totals.total` = 已录入成绩之和；`average = total / subjectCount`（未录入按 0 计入总分，除数仍是科目总数）；`rate = total / sum(满分) * 100`；`averageRate` = 已录入各科得分率的平均；`enteredCount`、`missingCount = subjectCount - enteredCount`。
- 单科 `average` = 已录入成绩平均；`averageRate` = 已录入 `score/fullScore*100` 平均；及格 = 单科得分率 `>= 60`，优秀 = `>= 90`；`passRate`/`excellentRate` 为占已录入数的百分比；`max`/`min` 为原始分。
- 全体 `overall` 基于所有已录入成绩的得分率；`distribution` 按得分率分桶：`<60`、`60–69.999…`、`70–79.999…`、`80–89.999…`、`>=90`。
- `ranking`：按 `totals.total` 降序；并列同分同名次（1,2,2,4 竞赛排名）；同分按学号升序。`rank` 基于当前过滤后的学生集合。
- `students`：受 filters 影响，按 `sort` 排序；`scores` 对象的 key 为科目 ID 字符串；`rank` 与 `ranking` 对应。额外字段可保留。
- `classes`/`groups`：`studentCount` 为过滤后该班/组全部学生（含无成绩），`scoreCount` 为已录入成绩数；均按名称升序；空值归为 `未分班`/`未分组`（仅在存在对应学生时出现）。
- 统计空集时，率/平均为 `null`，计数为 0，`ranking=[]`。

## 4. `score_core.exe mutate`

输入：

```json
{
  "op": "student.create",
  "targetId": 0,
  "payload": { "studentNo": "2023100", "name": "新同学", "gender": "女", "className": "计科2301", "groupName": "1组", "notes": "" },
  "snapshot": { "students": [], "subjects": [], "scores": [] }
}
```

`op`：`student.create` / `student.update` / `student.delete` / `subject.create` / `subject.update` / `subject.delete` / `scores.batch`。

成功输出：

```json
{ "ok": true, "op": "student.create", "data": { "...": "..." }, "result": {}, "core": { "name": "score-core", "version": "1.0.0", "language": "C11" } }
```

失败输出（退出码 0）：

```json
{ "ok": false, "status": 400, "message": "学号不能为空", "field": "studentNo" }
```

字段与校验（尽量与现有 Node 报错一致；`status` 用于 Node 直接映射 HTTP）：

### 通用文本
- 字段类型必须为字符串（缺失/null 视为 `""`；update 时缺失/null 表示**保留原值**；显式 `""` 表示清空）。
- 长度按 Unicode 字符数（UTF-8 码点）计。
- 标签与上限：
  - `studentNo` 学号：必填，`<=40`
  - `name` 姓名：必填，`<=60`
  - `gender` 性别：`<=10`；空串允许；接受 `男`/`女`/`其他`、`m`/`male`→`男`、`f`/`female`→`女`（大小写不敏感，trim）；否则 400 `性别只能是 男 / 女 / 其他`
  - `className` 班级：`<=60`
  - `groupName` 小组：`<=60`
  - `notes` 备注：`<=500`
  - `subject.name` 科目名称：必填，`<=60`
  - `subject.fullScore` 满分：数字或数字字符串；默认 100；范围 `0.01 ~ 1000`；否则 400 `满分必须在 0.01 ~ 1000 之间` / `满分必须是数字`
- 必填为空：400 `学号不能为空`、`姓名不能为空`、`科目名称不能为空`；类型错误：400 `${标签}格式不正确`；超长：400 `${标签}不能超过 ${max} 个字符`。
- 所有字符串 trim 后保存/校验。

### 学生
- `student.create`：校验后按学号**大小写不敏感**判重（快照内）→ 409 `学号已存在`；ID = 快照最大学生 ID + 1；生成 createdAt/updatedAt；`data` 为完整学生对象（不含 scores/totals）。
- `student.update`：`targetId` 必须存在，否则 404 `学生不存在`；缺失/null 字段保留原值；显式 `""` 表示清空；判重排除自身 → 409 `学号已存在`；保留 createdAt，更新 updatedAt；`data` 为完整学生对象。
- `student.delete`：`targetId` 不存在 → 404 `学生不存在`；输出 `data: {id}`、`result: {ok: true}`（Node 负责级联删除成绩）。
- 学号比较：ASCII 大小写不敏感。

### 科目
- `subject.create`：名称判重（大小写不敏感）→ 409 `科目名称已存在`；ID = 最大科目 ID + 1；`sortOrder` = 最大 `sortOrder` + 1；`fullScore` 默认 100；`data` 为 `{id,name,fullScore,sortOrder,createdAt}`。
- `subject.update`：不存在 → 404 `科目不存在`；缺失/null 保留；判重排除自身 → 409 `科目名称已存在`；若快照中该科目已有最高分 `> 新满分` → 409 `该科目已有 X 分的成绩，满分不能低于已有成绩`（X 去尾零，如 88、88.5）；`data` 为 `{id,name,fullScore,sortOrder,createdAt}`。
- `subject.delete`：不存在 → 404 `科目不存在`；`result: {removedScores: 该科目成绩条数}`；`data: {id}`。

### 成绩
- `scores.batch`，`payload.items` 必须为数组，最多 5000 条，否则 400（`items 必须是数组` / `一次最多保存 5000 条成绩`）。
- 每一项：`studentId`、`subjectId` 必须为正整数且存在于快照，否则 404 `学生 #ID 不存在` / `科目 #ID 不存在`（非正整数 → 400 `ID 不正确`）。
- `score`：null / 缺失 / `""` 表示删除该成绩；否则数字或数字字符串，2 位小数，范围 `0 ~ 科目满分`，否则 400 `成绩必须是数字` / `成绩必须在 0 ~ 满分 之间`。
- 输出 `data: { items: [{studentId, subjectId, score|null}] }`，`result: { updated, deleted }`（updated = 非空条数，deleted = 空条数）。允许同批重复键（按顺序由 Node 覆盖）。

## 5. `score_core.exe csv.export`

输入：

```json
{ "headers": ["学号", "姓名"], "rows": [["2023001", "张三"], ["2023002", "李四, Jr."]], "bom": true }
```

- 逗号分隔，CRLF；字段含 `,` `"` CR LF 时加引号，内部 `"` 双写；`bom` 默认 true（输出 UTF-8 BOM，JSON 中建议写 `\ufeff` 转义）。
- 输出 `{ "ok": true, "csv": "\ufeff学号,姓名\r\n..." }`。

## 6. `score_core.exe csv.students`

输入 `{ "csv": "<原始 CSV 文本>" }`。

- 解析规则：去 UTF-8 BOM；首行若含 Tab 且不含逗号则按 Tab，否则按逗号；支持 `"..."` 引号、`""` 转义、引号内换行、CRLF/LF；忽略全空行。逻辑行号从 2 开始（表头为第 1 行）。
- 表头归一化：trim、去所有空白、ASCII 小写；别名与现有 Node 一致：
  `studentNo`: 学号/studentno/student_no/no/id；`name`: 姓名/name；`gender`: 性别/gender/sex；`className`: 班级/class/classname/class_name；`groupName`: 小组/组别/group/groupname/group_name；`notes`: 备注/notes。
- 若缺 `studentNo` 或 `name` 列：`{ok:false,status:400,message:"CSV 表头必须包含“学号”和“姓名”两列"}`。
- 输出：

```json
{
  "ok": true,
  "columns": { "studentNo": 0, "name": 1, "gender": 2, "className": 3, "groupName": 4, "notes": 5 },
  "rows": [
    { "line": 2, "studentNo": "2023100", "name": "导入学生", "gender": "女",
      "className": "导入班", "groupName": "1组", "notes": "CSV 导入", "errors": [] },
    { "line": 4, "studentNo": "2023101", "name": "", "gender": "男",
      "className": "导入班", "groupName": "1组", "notes": "缺少姓名", "errors": ["姓名不能为空"] }
  ],
  "total": 2,
  "errorCount": 1
}
```

- `columns` 只包含 CSV 中实际出现的已知列（值为列下标）。`rows[i]` 的字段：列存在则为 trim 后字符串（可为 `""`），列不存在则为 `null`。
- 每行按顺序校验，**遇到第一个错误即停**并写入 `errors: [message]`：学号/姓名必填、各字段长度、性别合法（同 mutate 规则；合法值输出归一化后的性别，如 `m`→`男`）。
- 不要求姓名列必须存在于每行？表头已要求 name 列；若该行 name 单元格为空 → `姓名不能为空`。学号、姓名必填即使 Node 端是更新（与旧行为一致）。
- `total` = 数据行数；`errorCount` = 有错误的行数。
- 行数超过 5000：`{ok:false,status:400,message:"一次最多导入 5000 行"}`。

## 7. `score_core.exe csv.scores`

输入：

```json
{
  "csv": "学号,姓名,高等数学,新科目\r\n...",
  "snapshot": { "students": [ { "id": 1, "studentNo": "2023001", "name": "张三" } ], "subjects": [ { "id": 1, "name": "高等数学", "fullScore": 100 } ] },
  "createSubjects": true
}
```

- CSV 解析规则同 `csv.students`。表头：
  - 至少 2 行（表头+1 行数据），否则 400 `CSV 至少需要表头和一行数据`；数据行 >5000 → 400 `一次最多导入 5000 行`。
  - 必须含学号列（别名 `学号/studentno/student_no/no/id`，归一化后匹配），否则 400 `CSV 表头必须包含“学号”列`。
  - 忽略列（归一化后）：学号、姓名、性别、班级、小组、备注、总分、总成绩、平均分、得分率、排名、rank 及上述别名。其余非空表头为科目列，保留原始 trim 后名称。
  - 科目列名归一化后重复 → 400 `CSV 中存在重复列名：A、B`。
  - 没有科目列 → 400 `未找到任何科目列`。
  - 每个科目列：按名称与快照科目匹配（ASCII 大小写不敏感）。存在：`existing:true, fullScore:快照满分`。不存在且 `createSubjects:true`：`existing:false, fullScore:100, created:true`；不存在且 `createSubjects:false`：`skip:true` 并追加错误 `{line:1,subject:名称,message:"科目不存在（未开启自动创建）"}`。
- 输出：

```json
{
  "ok": true,
  "studentNoIndex": 0,
  "subjects": [
    { "name": "高等数学", "index": 2, "fullScore": 100, "existing": true, "created": false, "skip": false }
  ],
  "cells": [
    { "line": 2, "studentNo": "2023100", "studentId": 7, "subject": "高等数学", "subjectIndex": 2, "score": 90 }
  ],
  "errors": [
    { "line": 3, "message": "学号 2023999 不存在，请先导入学生" },
    { "line": 4, "subject": "高等数学", "message": "成绩必须在 0 ~ 100 之间" }
  ],
  "totalRows": 4,
  "errorCount": 2,
  "createdSubjects": ["新科目"]
}
```

- 行校验：学号为空 → 错误 `学号为空`，跳过该行；学号在快照不存在 → `学号 X 不存在，请先导入学生`，跳过；否则逐科目：空单元格跳过（不记错误）；非数字 → `“raw”不是有效成绩`；超出 `0 ~ fullScore` → `成绩必须在 0 ~ fullScore 之间`；合法则写入 `cells`。错误带 `line`，科目相关带 `subject`；`errorCount = errors.length`（含 header 级错误）。
- `createdSubjects` 顺序与科目列顺序一致；`skip` 的科目不出现在 cells。

## 8. 验收自检命令

```powershell
core\bin\score_core.exe info
core\bin\score_core.exe selftest
```
