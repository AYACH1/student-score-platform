# 学生成绩管理 · Android 客户端（APK）

原生 Android WebView 壳（**纯 Java，无 AndroidX、无 Gradle、无联网依赖**）：首次启动在原生配置页填写 Windows 电脑端的局域网地址，连接测试通过后加载电脑端提供的 `/app/` 前端；页面数据、账号与统计全部来自电脑端服务，APK 只负责安全地承载与桥接。

- 产物：`release/student-score-android.apk`（文件名与后端 `/api/downloads` 约定一致）
- 构建脚本：`android/build.mjs`（离线、可重复、确定性构建）
- Windows 便捷入口：`android/build.cmd`
- 本文件：`android/README.md`

---

## 1. 交付物与版本信息（当前构建）

| 项目 | 值 |
| --- | --- |
| APK 路径 | `release/student-score-android.apk` |
| 大小 | **214,939 bytes（209.9 KB）** |
| SHA-256 | `8a8857ba5aa733b2779eb6c6e7774567ef203b1818f69e832c49a4f4cbffe8df` |
| 包名 | `com.studentscore.app` |
| 应用名 | 学生成绩管理（`@string/app_name`） |
| versionName / versionCode | `1.0.0` / `1` |
| minSdk / targetSdk / compileSdk | `26`（Android 8.0）/ `36`（Android 16）/ `36` |
| 权限 | 仅 `android.permission.INTERNET` |
| 主 Activity | `com.studentscore.app.MainActivity`（`exported=true`，LAUNCHER） |
| 明文 HTTP | `android:usesCleartextTraffic="true"`（局域网 HTTP；WebView 允许混合内容） |
| 签名 | debug keystore：`android/keystore/debug.keystore`，alias `androiddebugkey`，storepass/keypass 均为 `android`；APK Signature Scheme **v2 + v3** 验证通过（v1 文件也在包内；minSdk 26 不依赖 v1） |
| 签名证书 DN | `CN=Student Score Platform, OU=Dev, O=StudentScore, L=Local, ST=Local, C=CN`（RSA 2048，PKCS12，有效期 10000 天） |
| 图标 | 自适应图标（`mipmap-anydpi-v26`，蓝底白色“成”字 + 短横线）+ 传统 PNG（mdpi～xxxhdpi）+ 圆形图标 |
| 架构 | 纯 Java 字节码 + 资源，无 native `.so`（与 CPU 架构无关） |
| 构建日志 | `android/build.log`（步骤/命令/结果/SHA-256）；完整控制台输出见 `android/build-console.log` |
| 校验证据 | `android/verify-evidence.txt`（apksigner / aapt2 / zipalign / dexdump / 资源哈希） |

> **重建会改变哈希的情况**：修改 Java/资源/清单/图标、删除并重新生成 keystore（签名变化）。相同源码与 keystore 下连续两次整包重建 SHA-256 完全一致（已验证）。

---

## 2. 功能清单

### 首次配置页（原生 UI）
- 标题「学生成绩管理」、蓝色渐变头图、说明：输入 Windows 电脑端启动后显示的局域网地址（如 `192.168.1.20:8787`）。
- 服务器地址输入框：单行、URI 键盘、`Go` 键直接触发“保存并连接”；聚焦自动滚动避免被软键盘遮挡；聚焦高亮边框。
- **测试连接**：原生 `HttpURLConnection` 请求 `<base>/api/health`（4.5s 连接 / 6s 读取超时，不依赖 WebView 与前端），仅当 HTTP 200 且 JSON `ok=true` 才判定成功，并展示服务器返回的系统名与版本。
- **保存并连接**：先做同样的健康测试；成功后写入 `SharedPreferences`（`student_score_prefs` / `server_base`）并进入 WebView。
- **失败处理**：按错误类型给出明确中文提示与排查建议（主机解析失败、连接被拒绝、连接超时、网络不可达、404 非本系统、非 JSON、端口错误等），仍显示 **「仍然连接（跳过检测）」** 允许先保存进入（服务稍后启动时可直接重试）；非法地址（如 `ftp://`、空地址、`/index.html`）直接拒绝并提示，不提供“仍然连接”。
- 状态提示条：蓝色=测试中、绿色=成功、红色=失败；显示测试地址与具体原因。
- 常见问题（6 条）：同一 WiFi/热点、启动日志中的“局域网访问”地址、Windows 防火墙放行 8787、默认账号 `admin / admin123`（首次登录强制改密）、固定 IP 与 404 时构建前端、数据只保存在电脑端。
- 自动地址规范化（见 §3）；已保存地址会在下次启动时自动预填并直接进入 WebView。

### WebView 页
- 全屏加载 `${base}/app/`；顶部**原生工具栏**：标题「学生成绩管理」+ 当前主机（如 `192.168.1.20:8787`）、**刷新**、**服务器**（回到配置页，可改地址；返回键可取消并回到原页面，不丢当前页面状态）。
- 加载中：顶部细进度条 + 居中“正在加载页面…”遮罩，避免白屏闪烁。
- 错误处理（不白屏）：
  - 主框架网络错误 → 原生错误页：图标、标题、中文原因、当前地址/错误码/排查建议、「重试」「修改服务器地址」。
  - 主框架 HTTP 4xx/5xx → 原生错误页；404 特别提示“前端可能尚未构建，执行 `pnpm run build:web` 后重启电脑端”。
  - HTTPS 证书校验失败 → 取消加载并提示改用 `http://`（不信任自签证书）。
  - 渲染进程崩溃/被回收（`onRenderProcessGone`）→ 原生错误页，重试时重建 WebView。
  - `ERR_ABORTED` 等取消导航不会误显示错误页；子资源错误（favicon 等）不打断页面。
- 返回键优先级（兼容 Android 13+ 预测返回与 API 26–32）：
  1. 配置页打开时（从 WebView 点“服务器”进入）→ 回到 WebView；否则退出应用；
  2. WebView `canGoBack()` → 网页后退；
  3. 根页面：2 秒内再按一次退出（Toast「再按一次返回键退出」）。
- WebView 设置：JavaScript、DOM Storage、Database、Mixed Content 允许、响应式 viewport/缩放（隐藏缩放按钮）、缓存默认、`file://` 跨源访问关闭、UA 追加 `StudentScoreAndroid/1.0.0`；保留 `file/content` 访问以兼容第三方文件管理器返回的 `file://` CSV。 
- 同源策略：`http(s)` 链接仅与已配置服务器同源（scheme+host+port）时在 WebView 内打开，其他外链交给系统浏览器；`about:`/`javascript:`/`blob:`/`data:` 交由 WebView 处理；不启用多窗口/弹窗。
- 原生 JS 对话框兜底：`alert` / `confirm` / `prompt` 用原生 `AlertDialog`（当前前端使用自定义 Modal，不依赖；保留以兼容旧页面/异常场景）。
- 屏幕适配：适配 Android 15/16（targetSdk 36）强制 edge-to-edge 与刘海屏/手势条/软键盘 insets；配置页与 WebView 均不会被状态栏、导航条或输入法遮挡；状态栏白字蓝底、导航栏深色图标浅底；旋转/深色模式不重建 Activity（`configChanges`），保留输入与页面状态。

### CSV 文件选择（导入）
- 实现 `WebChromeClient.onShowFileChooser`：`ACTION_GET_CONTENT` + `CATEGORY_OPENABLE`，`*/*` + `EXTRA_MIME_TYPES`。
- 前端为 `<input type="file" accept=".csv,text/csv,.txt,text/plain">`；APK 放行 `text/csv`、`text/comma-separated-values`、`text/plain`、`application/csv`、`application/vnd.ms-excel`、`application/octet-stream`（不少文件管理器把 CSV 报成二进制）以及 accept 中声明的其他类型；支持多选（前端需要时）。
- 选完通过 `FileChooserParams.parseResult` 回调 WebView（content URI 由 Chromium 读取，`file.text()` 正常工作）；取消/异常/销毁时必定回调一次 `null`，不会卡死文件输入框。
- 粘贴 CSV 文本的兜底方式始终可用（前端已提供）。

### 导出 / 下载 / 备份（CSV、数据库备份）
- 前端导出统一为：`fetch(带 Bearer) → blob → URL.createObjectURL → 隐藏 <a download="文件名"> 挂到 body → a.click()`，blob URL 15 秒后才 revoke（已核对 `web/src/api.js` 的 `downloadFile`）。
- APK 在每次页面加载完成后注入 `assets/download_hook.js`（幂等，ES5）：
  1. 覆写 `HTMLAnchorElement.prototype.click`，拦截 `blob:`/`data:` 且带 `download` 的点击；
  2. 捕获阶段监听 `click`，覆盖真实点击/`dispatchEvent` 场景；
  3. `window.open(blobUrl)` 兜底；
  4. `blob:` 用 XHR + `FileReader.readAsDataURL` 读为 base64；`data:` 直接解码；经 `@JavascriptInterface` 桥 `StudentScoreAndroid.saveBase64(name, mime, base64)` 交给原生保存；`a.click()` 不再触发原生下载。
- 保存位置：
  - **Android 10+（API 29+）**：通过 MediaStore 写入公共 `下载/学生成绩管理/<文件名>`（`IS_PENDING` 两阶段写入；无需存储权限；重名由系统自动重命名）；
  - **Android 8.0/8.1/9（API 26–28）**：写入应用专属目录 `Android/data/com.studentscore.app/files/Download/学生成绩管理/`（无需存储权限；Toast 显示完整路径；可用文件管理器/电脑 USB 访问）。
  - 保存完成 Toast：`已保存：下载/学生成绩管理/scores.csv（1.2 KB）`；失败、空内容、损坏 base64、超过约 35MB 均有中文提示。
- 下载回退：若页面内 hook 未拦截到 `blob:`/`data:` 下载，`DownloadListener` 会再通过 JS 读取一次并保存；普通 `http(s)` 下载（如 `/downloads/student-score-android.apk`、Windows 便携包）交给系统 `DownloadManager`（带 Cookie；保存至公共下载目录，通知栏可见；Android 8/9 保存到应用下载目录）。
- 限制：`http(s)` 直链下载无法附带前端 `Authorization` 头（前端鉴权导出走 blob 路径，已覆盖；若未来新增“直接 `<a href>` 导出接口”，需改走 blob 或 Cookie 鉴权）。当前前端的“复制 CSV 文本”兜底在 Android WebView 中若 `navigator.clipboard` 不可用会回退到文本框长按复制，APK 不做额外剪贴板注入。

### 其它健壮性
- 单线程 IO 执行器做健康检查；用递增序号丢弃过期异步结果；页面销毁/切屏时不再回调 UI。
- 所有 WebView/监听器/桥在 `onDestroy` 中释放；`WebView.setWebContentsDebuggingEnabled` 仅在 debuggable 构建开启（正式 APK 关闭）。
- 无外部库、无反射黑魔法、无 native 依赖；`classes.dex` 约 67 KB，APK 约 210 KB。

---

## 3. 服务器地址规范化规则（`ServerAddress`）

实现：`android/src/com/studentscore/app/ServerAddress.java`（纯 Java，零 Android 依赖，可在桌面 JVM 单测）。

| 输入示例 | 规范化结果 | 说明 |
| --- | --- | --- |
| `192.168.1.20:8787` | `http://192.168.1.20:8787` | 自动补 `http://` |
| `  http://192.168.1.20:8787  ` | 同上 | 去首尾空白；内部空白也移除 |
| `192.168.1.20:8787/`、`...///` | 同上 | 去末尾 `/` |
| `192.168.1.20:8787/app`、`.../app/` | 同上 | 去末尾 `/app` |
| `http://192.168.1.20:8787/app/index.html` | 同上 | 从 `/app/` 起全部截掉 |
| `HTTP://192.168.1.20:8787` | `http://...` | scheme 小写 |
| `https://example.local:9443/` | `https://example.local:9443` | 保留 `https` |
| `192.168.1.20` | `http://192.168.1.20` | 未写端口则保持默认 80（不自动补 8787） |
| `[::1]:8787` | `http://[::1]:8787` | 支持 IPv6 字面量 |
| `/app`、`?x=1`、`#frag` | 被丢弃/规范化 | 查询与片段不参与 base |
| 空/空白 | 报错 | 「请输入服务器地址，例如 192.168.1.20:8787」 |
| `ftp://...` | 报错 | 仅支持 http/https |
| `http://`、`http://host:0`、`:99999` | 报错 | 主机/端口校验 |
| `http://host:8787/index.html` | 报错 | 具体页面路径需去掉；应填服务器根地址 |

- 规范化后基地址用于：健康检查 `${base}/api/health`、WebView `${base}/app/`、同源判断（scheme + host + 有效端口，忽略路径与默认端口差异）。
- **默认端口是 8787**：如果只输入 IP 忘记端口，会按 80 端口测试并得到“连接被拒绝/超时”，提示中会提醒默认端口 8787（不自动补端口，避免误连 80 端口服务）。
- 输入带 `/app` 的完整访问地址（例如从电脑端日志直接复制 `http://192.168.1.20:8787/app/`）可直接使用。
- 若电脑端部署在反向代理子路径下，本应用会保留该前缀（`https://host/foo` → `.../foo/app/`、`.../foo/api/health`）；当前服务端默认部署在根路径，正常使用无需填写子路径。

### 地址规范化自测（39 项）

`android/test/ServerAddressTest.java` 覆盖：补全、去尾斜杠、去 `/app`、大小写 scheme、空白、IPv6、query/fragment、非法输入、派生 URL、同源判断、默认端口等。构建脚本默认先跑自测。

手动运行（Windows PowerShell，示例）：

```powershell
$root = "C:\Users\wujin\Documents\deepseek-harness\default-workspace\student-score-platform"
$jdk = "$root\.toolchain\jdk\jdk-17.0.21.1+2\bin"
& "$jdk\javac.exe" -encoding UTF-8 -Xlint:-options -d "$root\android\build\test" `
  "$root\android\src\com\studentscore\app\ServerAddress.java" "$root\android\test\ServerAddressTest.java"
& "$jdk\java.exe" -cp "$root\android\build\test" ServerAddressTest
# 输出：ServerAddressTest: 39 checks passed
```

跳过自测构建：`node android/build.mjs --skip-tests`。

---

## 4. 离线构建

### 4.1 环境（已就绪，无需联网下载）

| 组件 | 默认位置（相对项目根） | 覆盖方式 |
| --- | --- | --- |
| JDK 17 | `.toolchain/jdk/jdk-17.0.21.1+2`（`javac`/`java`/`jar`/`keytool`） | `JAVA_HOME` |
| Android SDK | `.toolchain/android-sdk` | `ANDROID_SDK_ROOT` 或 `ANDROID_HOME` |
| build-tools | `.toolchain/android-sdk/build-tools/37.0.0`（`aapt2.exe`、`zipalign.exe`、`lib/d8.jar`、`lib/apksigner.jar`） | 自动选择满足条件的最高版本 |
| platform | `.toolchain/android-sdk/platforms/android-36/android.jar` | 自动优先 `android-36` |
| Node.js | 任意 Node ≥ 18（本机 `C:\Users\wujin\AppData\Local\Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`，不在 PATH） | 用完整路径或 `node`/`android\build.cmd` |
| Python 3 | PATH 中的 `python`（本机 3.14），或 DSH 内置 Python；**仅用标准库**（zipfile）打包与检查 APK | `PYTHON` |

> 不需要 Gradle、Android Studio、网络、pip、npm 安装；不读取也不修改 `.toolchain` 之外的依赖。

### 4.2 构建命令

在项目根执行（三选一）：

```powershell
# 方式 A：直接调用 Node（本会话 Node 不在 PATH 时用完整路径）
& 'C:\Users\wujin\AppData\Local\Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe' android\build.mjs

# 方式 B（推荐，自动定位 Node：PATH → DeepSeek Harness 内置 Node → ~/.dsh 内置 Node）
android\build.cmd

# 方式 C：若 node/pnpm 在 PATH 中
node android/build.mjs
pnpm run build:android
```

选项：`--skip-tests`（跳过桌面自测）、`--help`。

完整控制台日志保存示例：

```powershell
android\build.cmd *> android\build-console.log
```

> ⚠️ **并发提示**：构建期间 `release/student-score-android.apk` 会被删除并重写（`build.mjs` 先清理旧产物，签名完成约需 30–40 秒）。**请勿在构建进行时与 Windows 打包脚本等并发操作/复制该 APK**；发布打包（如 `release/StudentScorePlatform-Windows-x64.zip`）应在构建完成并核对大小（214,939 bytes）与 SHA-256 后再进行。若因并发导致 APK 被截断/覆盖为 0 字节，重新执行 `android\build.cmd` 即可恢复（确定性构建，SHA-256 不变）。

> 构建脚本与 DSH 沙箱的适配：Node 的 `child_process` 管道 stdio 在沙箱中会 `EPERM`，因此 `build.mjs` 统一使用 `stdio: 'inherit'` 运行工具（实时输出到控制台），通过退出码判断成败；`android/build.log` 记录每步命令、耗时、结果与最终摘要。`d8`/`apksigner` 以 `java -cp lib/d8.jar com.android.tools.r8.D8` 与 `java -jar lib/apksigner.jar` 调用（等价于 `d8.bat`/`apksigner.bat`，避开 `.bat` 在含空格路径下的引号问题），并在子进程环境中显式设置 `JAVA_HOME` 与 `PATH`（含 JDK `bin` 与 build-tools）。

### 4.3 构建步骤（`build.mjs` 实际执行）

| # | 步骤 | 工具/产物 |
| --- | --- | --- |
| 01–02 | 编译并运行 `ServerAddress` 桌面自测 | `javac`/`java` → `build/test`，39 项断言 |
| 03 | 清理并准备目录（保留 `android/keystore` 与源码） | `build/gen`、`build/classes`、`build/dex` |
| 04 | 编译资源 | `aapt2 compile --dir res -o build/compiled-res.zip` |
| 05 | 链接清单与资源、生成 `R.java`、打入 `assets/` | `aapt2 link -I android.jar --manifest ... --java build/gen -A assets --auto-add-overlay ...` → `build/base.apk` |
| 06 | 编译 Java 8 字节码（`-bootclasspath android.jar`，UTF-8） | `javac` → `build/classes`（34 个 `.class`） |
| 07 | 打包 `.class` → `classes.jar` | `jar cf` |
| 08 | 生成 `classes.dex`（min-api 26、release 模式） | `d8` → `build/dex/classes.dex` |
| 09 | 生成/复用 debug keystore | `keytool`（已存在则跳过；`android/keystore/debug.keystore`） |
| 10 | 打包 APK：合并 `base.apk` + `classes.dex`，**保留 `resources.arsc` 为 stored**，固定时间戳 | `python android/tools/package_apk.py build ...` → `build/unsigned.apk` |
| 11 | 4 字节对齐（`-p` 同时对齐 native 库） | `zipalign -f -p 4` → `build/aligned.apk`；随后 `zipalign -c -v 4` 校验 |
| 12 | 签名 v1+v2+v3 | `apksigner sign ... --out release/student-score-android.apk` |
| 13–17 | 自动验证 | `apksigner verify --verbose --print-certs`、`aapt2 dump badging`、`aapt2 dump permissions`、`package_apk.py list`（条目/压缩方式/资源检查）、SHA-256 汇总 |

为什么不用普通 zip / `jar` 重新打包：Android 11+（targetSdk 30+）要求 `resources.arsc` 未压缩且 4 字节对齐；`package_apk.py` 逐条复制 aapt2 产物并保留压缩方式（`resources.arsc` 强制 stored），再交给 `zipalign`，避免安装失败。

### 4.4 可复现性（确定性构建）

- 所有 ZIP 条目时间戳统一为固定值 `2026-01-01 00:00:00`；条目顺序固定；RSA 签名确定性。
- 关闭 v4 签名（`--v4-signing-enabled false`），不产生 `.idsig` 旁路文件；交付物是单个自包含 APK（v2+v3 足够 Android 8.0+ 安装校验）。
- 实测：在源码与 keystore 不变时连续多次整包重建，SHA-256 **均为** `8a8857ba5aa733b2779eb6c6e7774567ef203b1818f69e832c49a4f4cbffe8df`。
- 变更代码/资源后重新构建会得到新哈希，请以 `android/build.log` / 构建输出与 `Get-FileHash` 为准并同步文档。

### 4.5 图标重建（可选，构建不需要）

图标 PNG 已提交在 `android/res/mipmap-*`。如需重画：

```powershell
# 需要 Pillow（DSH 内置 Python 已包含；系统 Python 若无 Pillow 则用内置解释器）
& 'C:\Users\wujin\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' android\tools\make_icons.py
```

脚本会重生成 `ic_launcher.png`、`ic_launcher_round.png`、`ic_launcher_foreground.png`（各密度）与预览图 `android/icon-preview.png`；运行后重新执行构建。

---

## 5. 验证

### 5.1 一键复跑命令

```powershell
$root = "C:\Users\wujin\Documents\deepseek-harness\default-workspace\student-score-platform"
$jdk  = "$root\.toolchain\jdk\jdk-17.0.21.1+2"
$bt   = "$root\.toolchain\android-sdk\build-tools\37.0.0"
$apk  = "$root\release\student-score-android.apk"
$env:JAVA_HOME = $jdk
$env:PATH = "$jdk\bin;$bt;$env:PATH"     # 供 *.bat 查找 java

& "$bt\apksigner.bat" verify --verbose --print-certs $apk
& "$bt\aapt2.exe" dump badging $apk
& "$bt\aapt2.exe" dump permissions $apk
& "$bt\aapt2.exe" dump xmltree --file AndroidManifest.xml $apk
& "$bt\zipalign.exe" -c -v 4 $apk
& python "$root\android\tools\package_apk.py" list $apk
Get-FileHash $apk -Algorithm SHA256
```

### 5.2 本次实测结果（输出原文见 `android/verify-evidence.txt`、`android/build.log`、`android/build-console.log`）

- **签名**：`apksigner.bat verify --verbose --print-certs` → `Verifies`；`Verified using v2 scheme: true`、`v3 scheme: true`；`Number of signers: 1`；V3.0 Signer DN `CN=Student Score Platform, OU=Dev, O=StudentScore, L=Local, ST=Local, C=CN`，证书 SHA-256 `41b16f8e5940e24be97fc097effc82dfd7ddd12c52dfcab8bfa2e7c2f0584c40`。`Verified using v1 scheme: false` 属正常：`--min-sdk-version 26` 下 apksigner 以 v2/v3 验证（包内仍有 `META-INF/ANDROIDD.SF/.RSA/MANIFEST.MF`）。
- **清单（badging）**：`package: name='com.studentscore.app' versionCode='1' versionName='1.0.0'`；`minSdkVersion:'26'`；`targetSdkVersion:'36'`；`uses-permission: name='android.permission.INTERNET'`；`application-label:'学生成绩管理'`；`launchable-activity: name='com.studentscore.app.MainActivity'`；图标 `res/mipmap-anydpi-v26/ic_launcher.xml`。
- **清单（xmltree）**：`usesCleartextTraffic=true`、`exported=true`、`launchMode=1`（singleTop）、`enableOnBackInvokedCallback=true`、`windowSoftInputMode=0x10`（adjustResize）、`allowBackup=false`、`roundIcon` 存在。
- **权限**：`aapt2 dump permissions` → 仅 `android.permission.INTERNET`。
- **对齐**：`zipalign -c -v 4` → 全部条目 OK、`Verification successful`；`resources.arsc` 为 `stored`（3924 bytes，偏移 164244，4 字节对齐）。
- **ZIP 内容（24 条目）**：`AndroidManifest.xml`、`resources.arsc`、`classes.dex`（67,472 → 32,086）、`assets/download_hook.js`、`res/mipmap-*/ic_launcher*.png`（15 张）、`res/mipmap-anydpi-v26/ic_launcher*.xml`、`META-INF/ANDROIDD.SF`、`META-INF/ANDROIDD.RSA`、`META-INF/MANIFEST.MF`。`package_apk.py list` 校验通过。
- **代码打包**：`dexdump -f classes.dex` 列出 `Lcom/studentscore/app/MainActivity;`、`...$AppWebViewClient;`、`...$AppWebChromeClient;`、`...$AppDownloadListener;`、`...$DownloadBridge;`、`.../ServerAddress;` 及内部类；`classes.dex` 67 KB。
- **资源一致性**：APK 内 `assets/download_hook.js` 与 `android/assets/download_hook.js` SHA-256 完全一致。
- **逻辑自测**：`ServerAddressTest: 39 checks passed`。
- **构建**：`node android/build.mjs` 退出码 0；`android\build.cmd` 退出码 0；两次整包重建 SHA-256 相同。
- **未做**：本环境无 Android 设备/模拟器（`.toolchain` 仅 platform + build-tools，无 emulator/system image、无 adb 设备），因此**未做真机安装与点击冒烟**；以上为静态/打包/逻辑验证。首次真机安装时请按 §6/§7 走一遍配置→登录→导入/导出。

---

## 6. 安装与首次配置

### 6.1 安装

1. 构建或取得 `release/student-score-android.apk`（214,939 bytes；校验 SHA-256 见 §1）。
2. 传到 Android 手机（数据线 / 微信/QQ 文件 / 局域网共享 / 网盘均可），点击安装；系统提示“未知来源”时允许当前文件管理器安装。
3. 或使用 adb（若环境有 adb）：`adb install -r release\student-score-android.apk`。
4. 系统要求 Android 8.0（API 26）及以上；WebView 使用系统 Android System WebView（建议在应用商店更新到较新版本，Android 8+ 设备通常已随系统更新）。
5. 签名是 debug 签名：不同 keystore/不同机器重新构建的 APK 不能覆盖安装，需先卸载旧版（会丢失本地配置，不影响电脑端数据）。

### 6.2 启动 Windows 电脑端

1. 在电脑上启动学生成绩管理服务（项目根 `pnpm start` / `node server/server.mjs`，或 Windows 便携包中的 `start.bat`）。
2. 终端日志会打印：
   - `本机访问：http://127.0.0.1:8787/app/`
   - `局域网访问：http://192.168.x.x:8787/  （网卡名）`
   - `初始管理员：admin / admin123（首次登录必须修改密码）`
3. 记下“局域网访问”的 IP 与端口（默认 8787）；手机与电脑必须处于同一 WiFi/热点。
4. Windows 防火墙首次弹窗时允许 Node.js 通过“专用网络”；如被拦截，手动放行 TCP 8787（或为 `node.exe` 添加入站规则）。

### 6.3 手机首次配置

1. 打开「学生成绩管理」→ 显示原生配置页。
2. 在“服务器地址”输入电脑端地址，例如 `192.168.1.20:8787`（可省略 `http://`，也可直接粘贴 `http://192.168.1.20:8787/app/`）。
3. 点「测试连接」：
   - 成功：绿色提示「连接成功：学生成绩管理系统 v1.0.0，服务运行正常。」+ 测试地址；
   - 失败：红色提示（原因 + 排查建议），并出现「仍然连接（跳过检测）」。
4. 点「保存并连接」（或键盘 `Go`/回车）：先做健康检查，成功后保存并加载 `${base}/app/`。
5. 若测试失败但你认为服务稍后会启动，可点「仍然连接」保存并进入；WebView 会显示原生错误页，服务恢复后点「重试」即可。
6. 首次登录网页：默认 `admin / admin123`，系统会要求修改密码；之后按前端页面使用。
7. 已保存的地址存于应用私有 `SharedPreferences`（`student_score_prefs` → `server_base`）；下次启动直接进入 WebView，不再显示配置页（若服务不可达则显示错误页 → 「修改服务器地址」）。

### 6.4 重新配置服务器

- WebView 页右上角点「服务器」→ 回到配置页（预填当前地址，可修改）；返回键取消并回到原页面。
- 修改后重新「测试连接」/「保存并连接」；保存成功会清空旧页面历史并加载新地址的 `/app/`。
- 电脑 IP 变化（DHCP）时在此更新；建议路由器为电脑保留固定 IP。

---

## 7. 使用说明与故障排查

| 现象 | 排查 |
| --- | --- |
| 提示“连接被拒绝/超时/网络不可达” | 电脑端是否已启动；手机与电脑是否同一 WiFi（注意访客网络隔离、AP 隔离）；Windows 防火墙是否放行 8787；IP 是否填成 `127.0.0.1`/`localhost`（手机端无效）；端口是否 8787 |
| 提示“页面不存在（HTTP 404）” | 服务器可连通但 `/app/` 未构建：在项目根执行 `pnpm run build:web`（或 `node web/build.mjs`）并重启电脑端；确认地址端口正确 |
| 提示“服务器响应格式不正确/不是本系统服务” | 填的地址指向了别的 HTTP 服务（如路由器后台）；核对 IP:端口 |
| 提示“HTTPS 证书校验失败” | 局域网请用 `http://`；APK 不信任自签证书 |
| 白屏/一直加载 | 看是否出现错误页；点「刷新」或「重试」；检查电脑端终端日志；更新系统 WebView；查看 `adb logcat -s StudentScore`（release 关闭远程调试） |
| 导出 CSV 后找不到文件 | Android 10+：文件管理器/“文件”应用 → 下载 → 学生成绩管理；Android 8/9：`Android/data/com.studentscore.app/files/Download/学生成绩管理/`；保存后会弹出“已保存：…”Toast，留意文件名与大小；也可用前端“复制 CSV 文本”兜底 |
| 文件选择器里看不到 CSV | 选择器按 CSV/文本/二进制过滤；若第三方文件管理器把 CSV 标成特殊 MIME，改用系统文件选择器（DocumentsUI）或前端“粘贴 CSV 文本”导入 |
| 返回键直接退出/未逐页后退 | 页面为 hash 路由；较新系统 WebView 会把 hash 历史计入 `canGoBack`。若个别旧 WebView 不记录 hash 历史，在根页面会按“再按一次退出”处理；用页面内导航/刷新即可 |
| 软键盘遮挡输入框 | 配置页聚焦时会自动滚动；网页内输入框由 WebView + insets 调整；如仍遮挡可手动上滑页面 |
| 安装失败“应用未安装/签名冲突” | 先卸载旧版（debug 签名不同）；确认 Android ≥ 8.0；确认文件完整（比对 SHA-256） |

---

## 8. 已知限制与风险

1. **未真机验证**：本环境无 Android 设备/模拟器（无 emulator/system image/adb 设备），未做安装启动与真机点击冒烟；已做离线编译、打包、签名、清单/权限/对齐/条目/dex 检查、39 项地址规范化桌面自测、构建/打包自动断言（资源、R.java、classes.dex、keystore、对齐、签名、条目、资源哈希）与前端源码级契合核对。真机首次验收请按 §6/§7 走查。
2. **无离线缓存**：APK 不内置前端资源，也不缓存数据；服务未启动/断网/不同局域网时只能显示错误页并重试（数据安全地留在电脑端）。
3. **系统 WebView 依赖**：页面渲染、fetch、clipboard 等能力取决于手机系统 WebView 版本；极旧 WebView（Android 8 初始版本）可能缺少部分 ES 特性/剪贴板 API（前端已提供降级）。建议更新 Android System WebView。
4. **明文 HTTP**：按需求允许局域网 HTTP；仅用于可信局域网，不要在公共 WiFi 使用；无证书校验/加密（HTTPS 自签会被拒绝）。
5. **debug 签名**：`android/keystore/debug.keystore` 为公开的演示密钥（alias/pass 均写在文档中），不可用于应用商店/正式发布；正式分发应替换为自有 release keystore（修改 `build.mjs` 的 keystore 参数或自行用 apksigner 重签）。
6. **下载**：`http(s)` 直链下载走系统 DownloadManager，无法附带前端 Bearer Token；前端 CSV/备份导出走 blob 路径已被 APK 拦截保存。Android 8/9 导出文件位于应用专属目录（公共“下载”目录需旧版存储权限，未申请）。单文件上限约 35MB（base64 编码后 ~48MB），超出会提示失败；重名由 MediaStore 自动重命名。
7. **地址路径**：若未来部署在子路径或更换端口/HTTPS，需要相应填写；“只填 IP 不填端口”不会自动补 8787，会按 80 端口失败并提示。
8. **WebView 返回**：依赖系统 WebView 对 hash 历史（`canGoBack`）的支持；根页面采用双击退出。
9. **数据与账号**：APK 不存储成绩、不保存网页登录 token 到原生侧（token 在 WebView localStorage 中）；网站数据/账号/权限全部由电脑端管理；清除应用数据会清掉服务器地址与网页登录态。
10. **依赖 `.toolchain` 的构建机**：构建脚本默认查找项目内 `.toolchain`；换机需准备 JDK 17 + Android SDK build-tools 37.0.0/platform android-36 + Python 3（标准库）或设置 `JAVA_HOME`/`ANDROID_SDK_ROOT`/`PYTHON`。
11. **构建与发布打包不可并发**：`build.mjs` 构建期间会先删除并重写 `release/student-score-android.apk`（约 30–40 秒窗口）；请勿与 Windows 便携包打包等并发执行，发布打包前核对 APK 大小（214,939 bytes）与 SHA-256；若被并发截断为 0 字节，重新构建即可恢复（同 SHA）。本次开发中曾出现一次并发瞬态，已按此流程恢复并复核一致。

---

## 9. 与后端 / 前端的对接（不改 server/、web/、docs/）

- 健康检查：`GET ${base}/api/health`，无鉴权，返回 `{ ok: true, name, version, time }`（`server/createServer.mjs`）；APK 以 `ok === true` 为成功标准，展示 `name` / `version`。无需修改后端；CORS 已为 `*`（APK 健康检查为原生请求，不受 CORS 限制）。
- 页面：`GET ${base}/app/`（`/app` 会 308 到 `/app/`）；APK 只加载该地址。若地址误填根路径以外内容导致 404，会显示对应错误页与 `pnpm run build:web` 提示。
- 导出/导入：已核对 `web/src/api.js` 的 `downloadFile`（fetch → blob → `a.download` → click → 15s revoke）与 `ImportExport.jsx` 的 `<input type="file" accept=".csv,text/csv,.txt,text/plain">`；APK 的 blob 下载桥与文件选择器与之匹配，**前端无需为 APK 改动**。
- 网页落地页/下载：`server` 的 `/api/downloads` 与 `/downloads/<fileName>` 约定文件 `student-score-android.apk`；若要在网页提供 APK 下载，将 `release/student-score-android.apk` 原样放入服务配置的 `downloadsDir` 即可（由 Windows 便携包/发布脚本负责，不在 `android/` 写入范围）。
- 登录账号提示：电脑端首次启动默认 `admin / admin123`，首次登录强制改密（见电脑端启动日志与前端页面）。APK 配置页 FAQ 已展示该提示。

---

## 10. 目录结构

```
android/
├─ AndroidManifest.xml                 # 包名/版本/minSdk 26/targetSdk 36/INTERNET/cleartext/exported/launcher
├─ build.mjs                           # 离线构建脚本（检测 .toolchain → aapt2/javac/d8/keytool/zipalign/apksigner → 验证）
├─ build.cmd                           # Windows 入口：自动定位 Node 后调用 build.mjs（CRLF）
├─ build.log                           # 最近一次构建的步骤/命令/结果/SHA-256
├─ build-console.log                   # 最近一次构建的完整控制台输出（含工具原生输出）
├─ verify-evidence.txt                 # apksigner / aapt2 / zipalign / dexdump / 资源哈希验证输出
├─ icon-preview.png                    # 图标预览（512px）
├─ README.md                           # 本文件
├─ assets/
│  └─ download_hook.js                 # 注入 WebView 的 blob/data 下载拦截脚本（打包进 APK assets/）
├─ keystore/
│  └─ debug.keystore                   # debug 签名密钥（PKCS12；alias androiddebugkey / 密码 android）
├─ res/
│  ├─ values/{strings,colors,styles}.xml
│  ├─ values-v31/styles.xml            # Android 12+ 启动画面（品牌蓝底 + 图标）
│  ├─ mipmap-anydpi-v26/ic_launcher{,_round}.xml
│  └─ mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher{,_round,_foreground}.png
├─ src/com/studentscore/app/
│  ├─ MainActivity.java                # 配置页 + WebView 壳 + 文件选择 + 下载桥 + 错误处理 + 系统栏/返回键
│  └─ ServerAddress.java               # 地址规范化/派生 URL/同源判断（纯 Java，可桌面单测）
├─ test/ServerAddressTest.java         # 39 项地址规范化自测
├─ tools/
│  ├─ package_apk.py                   # 仅标准库：合并 base.apk+classes.dex（保留 stored）、检查 APK 条目
│  └─ make_icons.py                    # Pillow 生成 mipmap 图标（可选，构建不需要）
└─ build/                              # 构建中间产物（可删；由 build.mjs 重建）
   ├─ base.apk / classes.jar / classes/ / dex/classes.dex / gen/.../R.java
   ├─ compiled-res.zip / unsigned.apk / aligned.apk / test/
```

`release/student-score-android.apk` 是唯一写入 `release/` 的文件；`android/` 之外未修改任何 web/server/core/docs 文件。

---

## 11. 关键实现位置（便于答辩/维护）

| 主题 | 位置 |
| --- | --- |
| 配置页 UI（卡片/FAQ/渐变头图/按钮/输入框/状态条） | `MainActivity.buildConfigView()`、`newCard()`、`makeActionButton()` 等 |
| 地址规范化与 `tryNormalize` / `healthUrl` / `appUrl` / `sameOrigin` | `ServerAddress` |
| 连接测试、错误原因映射、保存/仍然连接 | `MainActivity.performTest()` / `performSaveAndConnect()` / `beginHealthCheck()` / `checkHealth()` / `saveAndOpen()` |
| WebView 设置、JS 桥、下载监听 | `createConfiguredWebView()`、`DownloadBridge`、`AppDownloadListener` |
| 工具栏 / 进度条 / 加载遮罩 / 错误页 | `ensureWebView()`、`buildLoadingOverlay()`、`buildErrorOverlay()`、`showErrorOverlay()` |
| 页面错误/HTTP 错误/SSL/渲染进程崩溃 | `AppWebViewClient` |
| 文件选择、JS 对话框、进度 | `AppWebChromeClient` / `handleFileChooser()` / `showJsAlert()` / `showJsPrompt()` |
| 返回键（API 33+ 预测返回 + 旧版 `onBackPressed`） | `registerBackCallback()`、`handleBack()`、`onBackPressed()` |
| 边到边/状态栏/刘海/软键盘 insets | `configureSystemBars()`、`buildRootView()`（`setOnApplyWindowInsetsListener`） |
| 下载保存（MediaStore / 旧版目录）、文件名清洗 | `saveDownloadedFile()`、`sanitizeFileName()`、`guessExtension()` |
| blob 下载拦截 | `assets/download_hook.js`、`injectDownloadHook()`、`runDownloadViaJs()` |

---

## 12. 验收清单（可逐项打勾）

- [x] `release/student-score-android.apk` 存在，文件名正确，大小 214,939 bytes
- [x] `apksigner.bat verify --verbose --print-certs` 通过（v2/v3）
- [x] `aapt2 dump badging`：`com.studentscore.app` / 1.0.0 / 1 / minSdk 26 / targetSdk 36 / label 学生成绩管理 / INTERNET / MainActivity
- [x] `usesCleartextTraffic=true`、`exported=true`、`allowBackup=false`
- [x] APK 含 `classes.dex`、`AndroidManifest.xml`、`resources.arsc`（stored）、图标、`assets/download_hook.js`、`META-INF` 签名
- [x] `zipalign -c -v 4` 通过
- [x] 两次重建 SHA-256 一致（确定性）
- [x] `ServerAddressTest` 39 项通过
- [x] 构建/验证/安装/配置/下载说明与已知限制已写入本 README
- [ ] 真机安装 → 配置 → 登录 → CSV 导入 → CSV 导出 → 备份（需在具备 Android 设备的环境补做，见 §5.2、§8）

---

*文档版本：2026-12-17 · 对应 APK SHA-256 `8a8857ba5aa733b2779eb6c6e7774567ef203b1818f69e832c49a4f4cbffe8df`*
