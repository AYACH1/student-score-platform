学生成绩管理系统 v1.0.0 — Windows 便携版
================================================

免安装、免联网：解压后双击 start.bat 即可启动；数据保存在本目录 data\ 下。

一、启动
  1. 双击 start.bat（推荐），或在本目录打开命令行执行：
       runtime\node.exe launcher.mjs
  2. 启动成功后会自动打开浏览器进入 http://127.0.0.1:8787/app/
     （默认端口 8787 被占用时，会自动改用 8788 ~ 8797 中的下一个空闲端口，
       实际地址以控制台输出为准。）
  3. 浏览器没有自动打开时，请手动访问控制台打印的“本机访问”地址。
  4. 停止服务：在运行 start.bat 的窗口按 Ctrl+C，或直接关闭该窗口。

二、演示账号
  admin   / admin123    管理员（首次登录必须修改密码）
  teacher / teacher123  教师（可管理学生、成绩、科目、CSV 导入导出）
  student / student123  学生（仅可查看本人成绩与排名，对应 2023001 张三）

  说明：初始库含 12 名学生、3 门科目（高等数学、大学英语、C语言程序设计）。
  所有账号密码仅用于课程演示，请勿用于真实数据。

三、访问地址
  本机：      http://127.0.0.1:8787/app/
  下载/落地页：http://127.0.0.1:8787/
  Android 配置服务器地址：http://<本机局域网IP>:8787（见控制台“Android 配置”一行）
  手机与电脑需连接同一 Wi-Fi / 局域网；若连不上，请放行 Windows 防火墙的
  8787 端口（详见 docs\DEPLOY.md）。

四、数据与重置
  - 数据目录：本目录 data\（数据库 data\grades.db，启动时自动备份到 data\backups\）。
  - 重置演示数据：停止服务，删除 data\grades.db（以及同目录下的 grades.db-wal、
    grades.db-shm），重新启动即可恢复初始 12 名学生 / 3 门科目 / 3 个账号。
  - 迁移/备份：停止服务后复制整个 data\ 目录即可。

五、Android 安装
  本包 release\student-score-android.apk 为 Android 安装包（若存在）。
  传到手机安装后，首次启动填写服务器地址 http://<本机局域网IP>:8787，
  点击“测试连接”通过后保存即可使用；可随时在应用内重新配置地址。

六、常见问题
  1. 提示找不到 Node 或 start.bat 一闪而过：请勿单独移动 start.bat；确保
     runtime\node.exe 与本文件位于同一目录，或改用命令行运行 runtime\node.exe launcher.mjs。
  2. 业务接口提示 503 / “C 核心不可用”：请确认 core\bin\score_core.exe 存在且未被
     杀毒软件隔离。本版本不提供纯 JS 降级，C 核心是业务必需组件。
  3. 端口被占用：启动器会自动尝试 8788-8797；也可手动指定：
       runtime\node.exe launcher.mjs --port 8800
  4. 想修改数据目录或监听地址：使用 --data-dir <目录>、--host <地址>，或设置同名
     环境变量；完整参数见 README.md / docs\DEPLOY.md。
  5. 浏览器打开的是旧页面/旧数据：强制刷新（Ctrl+F5）；确认访问的是控制台打印的端口。

七、更多文档
  README.md           项目总览、功能清单、C 核心说明
  README.txt          本文件（便携版快速上手）
  docs\DEMO.md        验收演示步骤与答辩讲稿
  docs\DEPLOY.md      部署、局域网、Android、数据备份与重置
  docs\ARCHITECTURE.md 架构与数据流
  docs\TEST-REPORT.md 测试环境、命令与真实结果
  docs\CONTRIBUTIONS.md 组员贡献清单模板
  samples\            示例 CSV（导入演示用）
  core\README.md      C 核心编译与自测说明
  docs\core-protocol.md C 核心与 Node 胶水层协议

提示：本便携包仅面向 Windows 10/11 x64；内嵌 Node.js 运行时，无需另装 Node。
