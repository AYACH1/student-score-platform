# score-core（C11 核心）

学生成绩管理系统的业务计算核心：**学生/科目/成绩 CRUD 校验、统计与排名、CSV 解析/校验/导出**全部由本目录的 C11 程序完成。
Node 后端（`server/coreClient.mjs`）只负责启动子进程、传入 UTF-8 JSON 快照与请求、把 C 的决策落库。

- 协议（冻结契约）：[`docs/core-protocol.md`](../docs/core-protocol.md)
- 二进制：`core/bin/score_core.exe`（Windows x64，**静态链接**；`core/bin/score_core.dll` 为可选附加产物）
- 语言/依赖：C11，**零第三方库**（JSON 解析与输出、UTF-8 处理、哈希表、CSV 状态机均为自研）
- 编译器：MSYS2 ucrt64 `gcc 16.2.0`（`gcc` 在 PATH）
- 运行时：不依赖数据库；所有业务数据经 `snapshot` 传入；不占用端口、不写文件（仅 stdin/stdout）

---

## 1. 目录结构

```
core/
├─ bin/
│  ├─ score_core.exe        # 主产物（静态链接，可单独拷走运行）
│  └─ score_core.dll        # 可选 DLL（build.bat dll / make dll 构建）
├─ src/
│  ├─ main.c                # 入口、命令分发、info、stdin 读取、退出码约定
│  ├─ util.c/.h             # StrBuf、UTF-8 码点/trim、ASCII 大小写不敏感、round2、ISO 时间、StrMap
│  ├─ json.c/.h             # 自研 JSON 解析（含 \uXXXX/代理对）与输出（转义/BOM→\ufeff/数值格式化）
│  ├─ model.c/.h            # 快照模型（科目/学生/成绩）、score 哈希表、排序与输出片段
│  ├─ crud.c/.h             # mutate：student.* / subject.* / scores.batch 校验与决策
│  ├─ stats.c/.h            # compute：过滤、排序、统计、分布、排名、个人视角
│  ├─ csv.c/.h              # csv.export / csv.students / csv.scores
│  └─ selftest.c/.h         # 内置 22 项自测（真实调用上述实现）
├─ tests/
│  ├─ run-core.mjs          # Node 调用辅助（标准管道；受限沙箱自动回退到 fd 重定向）
│  ├─ protocol.test.mjs     # 协议自测（node:test，11 个用例组）
│  ├─ parity.mjs            # 与 Node 参考实现（server/stats.mjs、csv.mjs、snapshot.mjs）一致性对照（29 项）
│  ├─ README.md             # 测试运行命令与结果
│  └─ fixtures/             # demo 快照、compute 请求/响应、示例学生/成绩 CSV
├─ build.bat                # Windows 一键编译（可带 test / dll 参数）
├─ Makefile                 # 等价构建（MSYS2 make / mingw32-make）
└─ README.md
```

---

## 2. 编译

### 2.1 Windows（推荐）

```powershell
cd core
.\build.bat            # 编译 core\bin\score_core.exe（-static）
.\build.bat test       # 编译并运行内置 selftest
.\build.bat dll        # 额外编译 core\bin\score_core.dll（可选，非阻塞）
```

等价的手动命令（项目根执行）：

```powershell
gcc -std=c11 -O2 -Wall -Wextra -static -o core\bin\score_core.exe `
  core\src\main.c core\src\util.c core\src\json.c core\src\model.c `
  core\src\crud.c core\src\stats.c core\src\csv.c core\src\selftest.c
```

- 当前构建：**0 warning**，`-static` 链接；`objdump -p core\bin\score_core.exe` 仅显示
  `KERNEL32.dll` 与 Windows 自带的 `api-ms-win-crt-*.dll`（UCRT），**不依赖 libgcc / libwinpthread / 任何 MinGW DLL**。
- 可独立运行验证：把 `PATH` 清到只剩 `C:\Windows\System32;C:\Windows` 后执行 `core\bin\score_core.exe selftest` 仍通过。
- 当前产物指纹（2026-12-17 最终构建，与发布包内二进制一致）：
  - `core/bin/score_core.exe`：**171,386 字节**，SHA-256 `9969f3dc55a2b5af3220f12561d2239f0b69f85a969baff1cac2aaf2c9739f4b`
  - `core/bin/score_core.dll`（可选）：157,766 字节，SHA-256 `b6cb794bb4789743d33e4e4ceca8c14eed46576cbadd664e865165f925c08fd2`
  - 以当前文件哈希为准；脚本/文档中的 `sha256` 由 `server/coreClient.mjs` 启动时实时计算。
- MSYS2 下可用 `make`（或 `mingw32-make`）：`make` / `make test` / `make dll` / `make clean`。
- 如需重新分发，只需 `core/bin/score_core.exe` 一个文件；源码完整保留在 `core/src/`。

### 2.2 可选 DLL

`core\build.bat dll` 生成 `core/bin/score_core.dll`（`-shared -static-libgcc -Wl,--export-all-symbols`，导出 `cmd_*` 等函数；同样不依赖 MinGW DLL）。
运行时的主路径仍是 `.exe` 子进程 IPC；DLL 仅作为可选附加产物，供需要进程内调用的场景使用。

---

## 3. 自测与验证

### 3.1 内置自测（二进制自带，无需 Node）

```powershell
core\bin\score_core.exe info
core\bin\score_core.exe selftest
```

当前结果：`selftest` **22 / 22 通过**（`{"ok":true,"total":22,"passed":22,"failed":0,...}`），覆盖：

| 用例 | 验证点 |
| --- | --- |
| student-create / duplicate / validation / update / delete | 创建（ID=max+1、trim、性别归一化 f→女、ISO 时间）、重复学号 409（大小写不敏感）、必填/类型/长度（按码点）/性别校验、缺失/null 保留 vs 显式 `""` 清空、createdAt 保留 + updatedAt 刷新、判重排除自身、404、删除返回值 |
| subject-create / update / delete | 默认满分 100、数字字符串 "88.5"、名称判重 409、满分范围/非数字 400、已有最高分保护 409（88.5 去尾零文案）、sortOrder=max+1、removedScores 统计 |
| scores-batch / scores-batch-reject | 保存/删除语义、数字字符串、45.555→45.56 四舍五入、越界/非数字/布尔/不存在学生/不存在科目/非法 ID/items 非数组/5001 条上限、错误字段与状态码 |
| compute-totals / classes-groups / ranking-ties / sort / filters / personal / empty | 总分/平均分/得分率/平均得分率、缺考计数、分布 5 桶、单科/班级/小组统计、1,2,2,4 竞赛排名、并列按学号、subject 缺考最后、默认/总分/平均/得分率/单科/学号/姓名/班级/小组排序、过滤/搜索（大小写不敏感）、personal 全量口径、空集 null 约定 |
| csv-export / parse-students / students-validation / scores / scores-validation | BOM/引号/逗号/内换行/CRLF/空值/数字单元格；CSV 状态机（BOM、Tab/逗号、`""`、引号内换行、空行忽略、逻辑行号）；缺失可选项输出 `null`、逐行首错、长度/性别校验、5000 行上限、cells/subjects/errors/createdSubjects/skip/忽略列/重复列/缺学号列 |

`selftest` 失败时仍输出 JSON 且退出码为 0（`ok:false` 并列出失败用例），供 Node/验收脚本判断。

### 3.2 Node 侧测试（本目录，真实调用二进制）

```powershell
# C 协议自测（11 用例组，约 1.2s）
node core\tests\protocol.test.mjs

# 与 Node 参考实现（server/stats.mjs / csv.mjs）逐字段一致性对照（29 项，约 1.5s）
node core\tests\parity.mjs

# 后端集成测试（真实启动 HTTP 服务 + coreClient 调用 C 核心；直接运行测试文件，不要用 node --test）
node server\test\api.test.mjs     # 10/10
node server\test\core.test.mjs    # 6/6（C 与 server/stats.mjs 字段级 parity、排序/过滤、CRUD、CSV、C 不可用 503）
```

当前结果（本机实际运行，最终二进制 `score_core.exe` 171,386 字节 / SHA-256 `9969f3dc…`）：

- `protocol.test.mjs`：**11 / 11 通过**（`tests 11, pass 11, fail 0`）
- `parity.mjs`：**29 / 29 通过**（`PARITY OK: 29 checks passed`）——demo 数据全量统计/排名/科目/班级/小组/个人视角、3 组过滤、总分/单科/学号排序、6 组搜索（含 `%` 字面匹配）、CSV 导出与复杂 CSV 解析均与 Node 参考实现逐字段一致。
- `server/test/api.test.mjs`：**10 / 10 通过**（端到端：登录/改密、角色权限、学生/科目/成绩 CRUD、统计、CSV 导入导出、用户管理、限流）。
- `server/test/core.test.mjs`：**6 / 6 通过**（C 元信息/selftest/响应头、`/api/stats` 与 `server/stats.mjs` 字段级一致性、过滤/排序/搜索、写入 CRUD + CSV 引号、`/api/core/info` 调用证据、C 不可用时 503）。

> IPC 说明：`server/coreClient.mjs` 使用**临时文件 + 继承文件描述符**（`spawnSync(..., {stdio:[fdIn,fdOut,fdErr]})`）与 C 核心交换 stdin/stdout JSON，不创建命名管道；
> 因此在会拦截 Node 管道的受限沙箱会话里也能直接运行 `server/test/*.test.mjs`。`core/tests/run-core.mjs` 同样优先进程 fd 重定向，普通环境无差异。
> 注意：`node --test` 的 test runner 会另起子进程，受限会话中可能 EPERM；请直接 `node <测试文件>` 运行（`node:test` 会进程内执行）。

### 3.3 手工验证示例

```powershell
# 协议示例：demo 快照 + 过滤 + 总分排序
Get-Content core\tests\fixtures\compute-request.json -Raw | core\bin\score_core.exe compute

# 也可用 Node（把 stdin 传进去，避免 PowerShell 管道改编码/换行）
node -e "const {spawnSync}=require('node:child_process');const fs=require('node:fs');const r=spawnSync('core/bin/score_core.exe',['compute'],{input:fs.readFileSync('core/tests/fixtures/compute-request.json'),encoding:'utf8'});console.log(r.stdout)"
```

`fixtures/compute-response.json` 即上述请求的真实输出（4 名学生、全部有成绩、`personal={classRank:1,gradeRank:2,classSize:4,gradeSize:12}`）。

---

## 4. 命令与协议对应关系

所有命令：stdin 传 UTF-8 JSON（`info`/`selftest` 不需要），stdout 输出单个 JSON 对象。
**业务错误也是 JSON 且进程退出码为 0**；仅命令行/JSON 无法解析（未知命令、非法 JSON、空输入）时退出码 1、stderr 诊断、stdout 为空。
Windows 下 stdin/stdout/stderr 设为二进制模式，避免 CRLF 改写与编码问题；中文按 UTF-8 原样输出，`\uFEFF` 以 `\ufeff` 转义。

| 命令 | 协议章节 | 输入要点 | 输出要点 |
| --- | --- | --- | --- |
| `info` | §1 | 无 | `ok/name/version/language/compiler/features/commands`（compiler 由 `__GNUC__` 生成，当前 `gcc 16.2.0`） |
| `selftest` | §2 | 无 | `ok/total/passed/failed/tests[{name,passed,error?}]`，失败也 exit 0 |
| `compute` | §3 | `snapshot`、`filters{className,groupName,search}`、`sort{by,order,subjectId}`、`focusStudentId` | `core{...,command:"compute"}`、`stats{filters,thresholds,studentCount,subjectCount,scoreCount,expectedScoreCount,completionRate,overall,distribution,subjects,classes,groups,ranking}`、`students`（含 scores/totals/rank）、`personal` |
| `mutate` | §4 | `op`、`targetId`、`payload`、`snapshot` | 成功：`{ok,op,data,result,core}`；失败：`{ok:false,status,message,field?}`（退出码 0） |
| `csv.export` | §5 | `headers`、`rows`、`bom`（默认 true） | `{ok:true,csv}`（BOM 在 JSON 中以 `\ufeff` 转义；逗号分隔、CRLF、末尾 CRLF） |
| `csv.students` | §6 | `csv` | `{ok,columns,rows[{line,studentNo,name,gender,className,groupName,notes,errors}],total,errorCount}`；缺失列 → `null`；表头错误/超限 → 400 |
| `csv.scores` | §7 | `csv`、`snapshot`、`createSubjects` | `{ok,studentNoIndex,subjects,cells,errors,totalRows,errorCount,createdSubjects}`；表头级错误/超限 → 400 |

`mutate` 操作：`student.create / student.update / student.delete / subject.create / subject.update / subject.delete / scores.batch`。
`data`/`result` 形状与 `server/createServer.mjs` 的消费方式对齐：
- 学生：`data` 为完整学生对象（`id,studentNo,name,gender,className,groupName,notes,createdAt,updatedAt`）；`student.delete` → `data:{id}`、`result:{ok:true}`。
- 科目：`data` 为 `{id,name,fullScore,sortOrder,createdAt}`；`subject.delete` → `result:{removedScores}`。
- 成绩：`data.items:[{studentId,subjectId,score|null}]`；`result:{updated,deleted}`。
- 错误：`status` 可直接映射 HTTP（400/404/409）；字段级错误带 `field`（camelCase 字段名，如 `studentNo`/`name`/`gender`/`fullScore`/`score`/`items`）。

`compute` 统计口径严格对齐 `server/stats.mjs`：`total=已录入成绩之和`、`average=total/科目总数`（未录入按 0）、`rate=total/sum(满分)*100`、`averageRate=已录入得分率均值`、及格/优秀按单科得分率 ≥60/≥90、分布 5 桶、班级/小组成员数含无成绩学生、空集时率/平均为 `null`。`parity.mjs` 对 demo 数据逐字段比对通过。

---

## 5. 实现要点

- **JSON**：自研递归下降解析（对象/数组/字符串转义含 `\uXXXX` 与代理对、数字按 JSON 文法校验、深度限制 256、重复键取最后一个）；输出按需转义 `"` `\` 与 <0x20 控制字符，中文原样 UTF-8，UTF-8 BOM 转义为 `\ufeff`。
- **UTF-8**：字符长度按 Unicode 码点计（`utf8_count`），与协议“按 Unicode 字符数（UTF-8 码点）”一致；trim 支持 ASCII 空白及常见 Unicode 空白（`\u00A0`、`\u2000–200A`、`\u3000`、`\uFEFF` 等）；不改写中文、不依赖 locale，不调用会按 GBK 处理中文的宽字符/区域函数。
- **数值**：`round2(x) = floor((x + DBL_EPSILON) * 100 + 0.5) / 100`，对齐 JS `Math.round((x + Number.EPSILON) * 100) / 100`；成绩/满分保存前四舍五入到 2 位；输出统一 `round2` 并去尾零（`275`、`91.67`、`88.5`）；`NaN/Inf` 输出 `null`。
- **时间**：`timespec_get(TIME_UTC)` + `gmtime` 生成 `YYYY-MM-DDTHH:MM:SS.mmmZ`；`student.create` 时 `createdAt == updatedAt`，`student.update` 保留 `createdAt`、刷新 `updatedAt`。
- **ID**：`student.create`/`subject.create` 取快照最大 ID + 1；`subject.create` 的 `sortOrder` 取最大 + 1；容忍已有 ID 不连续。
- **重复判定**：学号、科目名称按 ASCII 大小写不敏感（与 SQLite `COLLATE NOCASE` / 协议一致，中文按原样）；`student.update`/`subject.update` 排除自身。
- **成绩批量**：先全量校验、后统一输出（任一错误则整批拒绝，不产生半套结果）；同批重复键按顺序保留；范围校验用未舍入原值，再 `round2` 保存（与旧 Node 行为一致，如 45.555→45.56）。
- **CSV 解析**：状态机与 `server/csv.mjs` 对齐——去 BOM；首行含 Tab 且不含逗号则 Tab，否则逗号；支持 `"..."`、`""` 转义、引号内换行、CRLF/LF；忽略全空行；表头归一化=trim+去所有空白+ASCII 小写；行号为逻辑行号（表头=1，空行不计）。`parity.mjs` 用 5 组复杂输入与 `parseCsv` 对照通过。
- **CSV 导出**：字段含 `,` `"` CR LF 时加引号、内部 `"` 双写；CRLF 行尾、末尾 CRLF；可选 BOM；数字/布尔/null 单元格分别按 `275`、`91.67`、`true`、空串输出。与 `toCsv` 逐字节对照通过。
- **排序**：`default` 空班级最后→班级→学号；`studentNo`/`name`/`class`/`group` 默认 asc，`total`/`average`/`rate`/`subject` 默认 desc；`order` 显式 asc/desc 覆盖；除 `total`/`average`/`rate`/`subject` 外，并列/同名时回退学号升序；`subject` 缺考永远最后；空值（average/rate 为 null）排最后；`ranking` 恒按 `totals.total` 降序、并列按学号升序、竞赛排名（1,2,2,4）。
- **快照**：只读；`students` 顺序按输入；`subjects` 按 `sortOrder,id` 排序（与 `fetchSubjects` 一致）；未知字段忽略；`scores` 只含已录入条目；重复 `(studentId,subjectId)` 后者覆盖。

---

## 6. 与协议/旧 Node 行为的边界说明

以下为有意决策或协议未明确处的取舍，均与当前 `server/createServer.mjs` 的消费方式兼容，已由 `server/test/*.test.mjs` 验证：

1. **`personal` 形状**：仅 `{classRank,gradeRank,classSize,gradeSize}`（与旧 `personalRanking` 同形；`/api/me/student` 直接透传为 `ranking`）。`focusStudentId` 对应学生不存在时返回 `{classRank:null,gradeRank:null,classSize:0,gradeSize:全量人数}`；`focusStudentId<=0` 时为 `null`。
2. **`csv.scores` 忽略列增加 `得分率(%)`**：协议列出“得分率”，但 `/api/export/scores.csv` 实际表头是 `得分率(%)`（旧 Node 忽略集也没有它，导出→导入会凭空造出伪科目）。本实现把 `得分率(%)` 一并忽略（并保留 总分/总成绩/平均分/得分率/排名/rank 等），保证导出→导入闭环；`core.test.mjs` 的导出表头断言不受影响。
3. **排序 collation**：`name`/`class`/`group` 采用 UTF-8 码点序（先 ASCII 大小写不敏感、再原始字节），`未分班`/`未分组` 归并项固定排最后；演示数据与旧 `localeCompare('zh-CN')` 顺序一致，但不做拼音排序（C 无 ICU）。`ranking`/排序并列按学号升序（协议要求；旧 Node 的 `localeCompare(..., {numeric:true})` 在等长学号下等价）。
4. **`csv.students` 行数/表头边界**：0 行（空 CSV）→ 400 `CSV 表头必须包含“学号”和“姓名”两列`；仅表头 → `ok:true, rows:[], total:0, errorCount:0`（由 Node 层按旧行为报 `CSV 至少需要表头和一行数据`）；数据行 >5000 → 400 `一次最多导入 5000 行`。`csv.scores` 则按协议直接要求“表头+至少 1 行数据”。
5. **`csv.students` 校验文案**：采用 mutate 规则的新文案（`学号不能超过 40 个字符`、`姓名不能超过 60 个字符` 等），而非旧 Node 导入的 `学号过长`/`姓名过长`；逐行校验顺序：学号必填→姓名必填→学号长度→姓名长度→性别→班级→小组→备注，遇首错即停。
6. **`fullScore` 空串**：`null`/缺失→默认 100（create）或保留原值（update）；显式 `""`/纯空白 → 400 `满分必须是数字`（协议只列了“满分必须是数字/满分必须在 0.01 ~ 1000 之间”两条；旧 Node 会报“满分不能为空”）。非 number/string（布尔、对象等）同样 `满分必须是数字`。
7. **`scores.batch` 的 score 空白字符串**：仅 `null`/缺失/严格 `""` 表示删除；纯空白字符串按“非数字字符串”报 400 `成绩必须是数字`（旧 Node 因 `Number(" ")=0` 会保存为 0）。`" 75.5 "` 这类带空白数字串仍正常解析。
8. **`targetId` 非法/不存在**：`student.update/delete` 与 `subject.update/delete` 统一按“不存在”返回 404 `学生不存在`/`科目不存在`（含 `targetId=0`、缺失、非正整数）；协议未单独规定此处 400。
9. **错误 `field`**：字段级 400/409 附带 `field`（如 `studentNo`、`name`、`gender`、`fullScore`、`score`、`items`、`studentId`、`subjectId`）；404 实体不存在不带 `field`；未知 `op` 返回 400 `不支持的操作：<op>`。
10. **时间格式**：固定 `YYYY-MM-DDTHH:MM:SS.mmmZ`（UTC、毫秒 3 位）；同一毫秒内更新时 `updatedAt` 可能与 `createdAt` 相同（旧 Node 同理）。
11. **浮点累加顺序**：`compute` 按快照学生顺序累加，旧 `stats.mjs` 按“班级→学号”顺序累加；整数/常规两位小数数据无差异（demo 全字段 parity 通过），极端情况下恰好落在 `.005` 边界的多位小数可能差 0.01。
12. **空快照/缺字段**：`snapshot` 缺失或字段非数组按空处理；快照中非法条目（非正整数 ID 等）跳过；`studentNo`/`name` 等非字符串按空串（快照来自 DB，正常不会出现）。
13. **CSV 解析的细节**：与 `server/csv.mjs` 一致（如引号只在其位于字段开头时生效、未加引号字段中间的 `"` 原样保留、行内多余单元格忽略）；`\r` 单独出现也可作行结束；BOM 只在文本开头剥离。
14. **`csv.scores` `skip` 科目**：仍出现在 `subjects` 数组（`skip:true, existing:false, created:false, fullScore:100`）以便 Node 统一处理；不产出 `cells`；并在 `errors` 头部追加 `{line:1,subject,message:"科目不存在（未开启自动创建）"}`。
15. **UTF-8 输入**：按 UTF-8 原样传递；非法 UTF-8 字节不主动改写（原样输出），`\u0000` 以 U+FFFD 替代（C 字符串限制；业务字段不会出现）。

---

## 7. 已知限制与剩余风险

- 无拼音/ICU collation（见 §6.3）；如需拼音序需在 Node 侧排序或引入映射表。
- 单进程内存模式：快照规模按 Node 传入为准；5000 条成绩/学生上限由 Node/协议保证，当前实现对 demo 与上限级数据（5000 行 CSV、5001 条拒绝）均有测试。
- CSV 字段内嵌 NUL 不支持；超深 JSON 嵌套（>256）会报解析错误（exit 1）。
- 极长字段/超大输入受 Node `maxBuffer`（64MB）与 C 动态内存限制；无固定缓冲截断（除错误消息 512 字节、字段名 40 字节的展示上限）。
- `core/bin/score_core.dll` 为实验性附加产物，未纳入 Node 主链路；以 `.exe` 子进程 IPC 为准。
- 受限沙箱内 `node --test` 的 test runner 可能 EPERM（其内部起子进程）；请直接运行测试文件 `node server\test\api.test.mjs`、`node core\tests\protocol.test.mjs`。
- 早期版本曾假设 `server/coreClient.mjs` 走命名管道；现已改为“临时文件 + 继承 fd”，`core/tests/run-core.mjs` 也采用同样方式，不再受沙箱管道限制。

---

## 8. 相关文档

- [`docs/core-protocol.md`](../docs/core-protocol.md)：冻结协议（唯一契约）
- [`server/coreClient.mjs`](../server/coreClient.mjs)：Node ↔ C 桥（`spawnSync` + stdin/stdout JSON）
- [`server/snapshot.mjs`](../server/snapshot.mjs)：SQLite → 快照映射
- [`server/stats.mjs`](../server/stats.mjs)：统计口径参考（`parity.mjs` 对照基准）
- [`core/tests/README.md`](tests/README.md)：测试命令、结果与 fixtures 说明
- `docs/TEST-REPORT.md`：项目整体测试报告（由 release-dev 汇总）
