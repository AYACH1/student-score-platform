# 学生成绩管理系统（Student Score Platform）

一个完整的学生成绩管理系统，支持学生/科目/成绩管理、统计排名、CSV 导入导出、多用户权限，并提供 Web 端、Android 端与 Windows 便携版。

- 版本：v1.0.0
- 适用：Windows 10/11 x64、Android 8.0+
- 技术栈：C11 核心 + Node.js/SQLite 后端 + React Web 前端 + Android WebView + Windows 便携版

## 项目结构

```
├── core/       C11 核心：学生/科目/成绩 CRUD、统计/排名、CSV 解析校验、自测
├── server/     Node.js 24 后端（仅内置模块：http / sqlite / crypto）
├── web/        React 19 + esbuild 响应式前端与下载落地页
├── android/    Android WebView 壳（纯 Java，无 AndroidX/Gradle）
├── desktop/    Windows 启动器（端口探测、健康检查、打开浏览器、局域网地址）
├── docs/       C 核心与 Node 的接口协议文档
└── package.json
```

## 快速开始（Windows）

1. 构建 C 核心（需 MinGW-w64 / gcc）：

   ```bash
   cd core
   build.bat
   ```

   产物为 `core/bin/score_core.exe`。

2. 构建 Web 前端（需 Node.js 24+）：

   ```bash
   npm install
   node web/build.mjs
   ```

   产物为 `web/dist/`。

3. 启动后端：

   ```bash
   node server/server.mjs
   ```

   浏览器访问 http://127.0.0.1:8787/app/

## 演示账号

| 角色 | 账号 | 密码 |
|------|------|------|
| 教师 | teacher | teacher123 |
| 学生 | student | student123 |
| 管理员 | admin | admin123（首次登录必须修改密码） |

## 主要功能

- 工作台：核心状态、累计调用次数、自测、学生/科目/成绩统计
- 学生管理：按姓名/学号/班级/小组搜索筛选，增删改
- 成绩管理：按学生 × 科目录入成绩，总分/平均分/排名实时重算
- 统计分析：单科统计、分数段、班级/小组分组统计、排名
- 科目管理：自定义科目名称与满分
- 导入导出：CSV 模板下载、学生/成绩导入导出（错误行定位）
- 用户管理：教师/学生账号、绑定学生、重置密码、停用/启用

## 质量验证

- C 核心自测 22/22；C 协议测试 11/11；C 与 JS 统计口径对照 29/29
- 后端 API 端到端 10/10；C 核心专项 6/6；一键验收 20/20
- Web 契约冒烟 202/202；Edge 真实 UI 冒烟 15/15
- Android APK：v2+v3 签名校验通过（minSdk 26 / targetSdk 36）

## 说明

- 系统为 HTTP 明文、单机 SQLite、演示账号，适合课程演示/可信局域网，请勿直接暴露公网。
- 更详细说明见 [使用说明.txt](./使用说明.txt) 与 [源码说明.txt](./源码说明.txt)。
