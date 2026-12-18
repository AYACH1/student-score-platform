# score-core 测试说明

本目录测试**真实调用** `core/bin/score_core.exe`（与 `server/coreClient.mjs` 相同的 stdin/stdout JSON 协议），不 mock C 核心。

## 推荐运行命令（项目根执行）

```powershell
# 0) 先编译（0 warning，静态链接）
core\build.bat

# 1) 内置自测（22 项；真实覆盖 CRUD/排名/CSV）
core\bin\score_core.exe info
core\bin\score_core.exe selftest

# 2) 协议自测（node:test，11 个用例组，约 1.2s）
node core\tests\protocol.test.mjs

# 3) 与 Node 参考实现一致性对照（29 项，约 1.5s）
node core\tests\parity.mjs
```

> `node` 不在 PATH 时使用项目约定的 DSH Node：
> `C:\Users\wujin\AppData\Local\Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`
>
> 直接 `node <测试文件>` 运行即可（`node:test` 会进程内执行）；不要依赖 `node --test`，其 test runner 会另起子进程，在受限沙箱会话中可能 EPERM。
> `run-core.mjs` 采用 `spawnSync` + 文件描述符重定向（`stdio:[fdIn,fdOut,fdErr]`），不创建命名管道；与 `server/coreClient.mjs` 的调用方式一致。
> 后端测试也可直接运行：`node server\test\api.test.mjs`（10/10）、`node server\test\core.test.mjs`（6/6）。

## 当前结果（2026-12-17 实测；最终二进制 `score_core.exe` 171,386 字节 / SHA-256 `9969f3dc…`）

| 命令 | 结果 |
| --- | --- |
| `core\bin\score_core.exe info` | `ok:true`，`compiler:"gcc 16.2.0"`，7 条 commands |
| `core\bin\score_core.exe selftest` | **22/22 通过**，`failed:0`，退出码 0 |
| `node core\tests\protocol.test.mjs` | **11/11 通过**（`tests 11, pass 11, fail 0`） |
| `node core\tests\parity.mjs` | **29/29 通过**（`PARITY OK: 29 checks passed`） |
| `node server\test\api.test.mjs` | **10/10 通过** |
| `node server\test\core.test.mjs` | **6/6 通过**（含 C 与 `server/stats.mjs` 字段级 parity、C 不可用 503） |

`protocol.test.mjs` 用例组：
1. `info` 元信息字段与 commands 顺序
2. `selftest` 真实覆盖 CRUD/排名/CSV，全部通过
3. `mutate` 学生创建/重复/更新/删除；业务错误退出码仍为 0
4. `mutate` 科目创建/更新（最高分保护）/删除
5. `mutate` `scores.batch` 保存/删除/四舍五入与各类拒绝
6. `compute` 统计/排名/个人视角/筛选/排序协议字段（含 1,2,2,4 并列、subject 缺考最后、空集 null）
7. `csv.export` BOM/引号/逗号/CRLF/内换行/空值/数字
8. `csv.students` 引号/逗号/换行/空行/别名/缺列 null/逐行首错/上限
9. `csv.scores` cells/subjects/errors/createdSubjects/skip/忽略列/上限
10. UTF-8 中文/emoji 安全与 JSON 转义
11. 致命错误：未知命令 / 非法 JSON → 退出码 1 且无 JSON 输出；根非对象 → JSON 400

`parity.mjs` 对照内容（C 输出 vs `server/stats.mjs` / `server/csv.mjs` / `server/snapshot.mjs`）：
- demo 数据全量：counts、completionRate、thresholds、overall、distribution、subjects（10 字段）、classes、groups、ranking（总分/排名/totals）、students 排序与字段/scores/totals/rank、personal；
- 3 组过滤（班级 / 班级+小组 / 小组）；
- 排序：total desc（含 tie-break 与 rank 对应）、subject desc（缺考最后）、studentNo asc 与 `fetchStudents` 一致；
- 搜索 6 组（姓名/学号/班级/小组/不存在/`%` 字面匹配）；
- `csv.export` 与 `toCsv` 逐字节一致（BOM 开/关）；`csv.students` 解析与 `parseCsv` 在 5 组复杂输入上一致（Tab、引号、内换行、空行、`""`）。

## 文件说明

| 文件 | 说明 |
| --- | --- |
| `run-core.mjs` | 调用辅助：标准 `spawnSync` 管道；沙箱 EPERM 时回退到文件描述符重定向（无管道），返回 `{status,stdout,stderr,mode}` |
| `protocol.test.mjs` | 协议级自测（node:test），断言与 `docs/core-protocol.md` 对应 |
| `parity.mjs` | 与 Node 参考实现逐字段一致性对照（可独立运行，不依赖 node:test） |
| `fixtures/demo-snapshot.json` | 由 `server/db.mjs` 种子数据经 `buildSnapshot` 导出的 12 学生/3 科目/36 成绩快照 |
| `fixtures/compute-request.json` | 过滤 `计科2301` + 总分降序 + `focusStudentId:1` 的 compute 请求 |
| `fixtures/compute-response.json` | 上述请求的真实 C 输出（可作演示/对比样例） |
| `fixtures/students-sample.csv` | 学生导入样例：含引号内逗号、`""` 转义、一行缺姓名错误 |
| `fixtures/scores-sample.csv` | 成绩导入样例：含自动建科目、未知学号、越界、非数字、空学号错误 |

## 手工示例

```powershell
# 用 fixtures 调 compute（PowerShell 直接管道；UTF-8 输入建议用文件重定向或 Node）
Get-Content core\tests\fixtures\compute-request.json -Raw | core\bin\score_core.exe compute | Out-File -Encoding utf8 core\tests\fixtures\compute-response.json

# 用 fixtures 调 csv.students：拼 JSON 后通过 Node 传 stdin
node -e "const {spawnSync}=require('node:child_process');const fs=require('node:fs');const csv=fs.readFileSync('core/tests/fixtures/students-sample.csv','utf8');const r=spawnSync('core/bin/score_core.exe',['csv.students'],{input:JSON.stringify({csv}),encoding:'utf8'});console.log(r.stdout)"
```

## 调试建议

- 手工喂 JSON 时建议用文件重定向或 Node `spawnSync`/`execFileSync` 传 stdin，不要用会改编码/换行的 PowerShell 管道拼接中文字面量。
- 业务错误（400/404/409）exit code 恒为 0；若看到 exit 1，检查命令名与 stdin 是否为合法 JSON（stderr 有诊断）。
- `core\tests\fixtures\compute-response.json` 可用于核对统计口径/排序结果。
