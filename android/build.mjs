#!/usr/bin/env node
/**
 * 学生成绩管理 · Android APK 离线构建脚本（无 Gradle、无联网下载）
 *
 * 工具链（全部来自项目内 .toolchain，可用环境变量覆盖）：
 *   JDK 17          : .toolchain/jdk/jdk-17.0.21.1+2         （JAVA_HOME 可覆盖）
 *   Android SDK     : .toolchain/android-sdk                 （ANDROID_SDK_ROOT / ANDROID_HOME 可覆盖）
 *     build-tools   : 37.0.0  (aapt2, zipalign, lib/d8.jar, lib/apksigner.jar)
 *     platform      : android-36 (android.jar)
 *   Python 3        : 打包 APK（.toolchain 外的系统 Python 即可；PYTHON 可覆盖）
 *
 * 构建步骤：
 *   1. 桌面 JVM 运行 ServerAddress 地址规范化自测（无 Android 依赖）
 *   2. aapt2 compile 资源
 *   3. aapt2 link 生成 base.apk + R.java
 *   4. javac 编译 Java 源码（-source/-target 8，bootclasspath=android.jar）
 *   5. jar 打包 classes → d8 转 classes.dex（min-api 26）
 *   6. keytool 生成/复用 debug keystore（android/keystore/debug.keystore）
 *   7. Python zipfile 合并 base.apk + classes.dex（保留 resources.arsc 为 stored）
 *   8. zipalign 4 字节对齐
 *   9. apksigner 签名（v1+v2+v3）→ release/student-score-android.apk
 *  10. 验证：apksigner verify、aapt2 dump badging/permissions、zipalign -c、APK 条目检查、SHA-256
 *
 * 用法：
 *   node android/build.mjs                # 或 android\build.cmd
 *   node android/build.mjs --skip-tests   # 跳过 ServerAddress 桌面自测
 *   node android/build.mjs --help
 *
 * 说明：d8 / apksigner 通过 `java -cp d8.jar com.android.tools.r8.D8` 与
 * `java -jar apksigner.jar` 调用（与 d8.bat / apksigner.bat 等价），避免
 * Windows 批处理在含空格路径下的引号问题，并显式传入 JAVA_HOME 与 PATH。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ANDROID_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(ANDROID_DIR, '..');
const BUILD_DIR = path.join(ANDROID_DIR, 'build');
const RES_DIR = path.join(ANDROID_DIR, 'res');
const SRC_DIR = path.join(ANDROID_DIR, 'src');
const TEST_DIR = path.join(ANDROID_DIR, 'test');
const ASSETS_DIR = path.join(ANDROID_DIR, 'assets');
const TOOLS_DIR = path.join(ANDROID_DIR, 'tools');
const KEYSTORE_DIR = path.join(ANDROID_DIR, 'keystore');
const KEYSTORE = path.join(KEYSTORE_DIR, 'debug.keystore');
const MANIFEST = path.join(ANDROID_DIR, 'AndroidManifest.xml');
const RELEASE_DIR = path.join(ROOT, 'release');
const OUTPUT_APK = path.join(RELEASE_DIR, 'student-score-android.apk');
const LOG_FILE = path.join(ANDROID_DIR, 'build.log');

const PACKAGE_NAME = 'com.studentscore.app';
const VERSION_NAME = '1.0.0';
const VERSION_CODE = '1';
const MIN_SDK = '26';
const TARGET_SDK = '36';
const KEY_ALIAS = 'androiddebugkey';
const KEYSTORE_PASS = 'android';
const KEY_PASS = 'android';

const isWindows = process.platform === 'win32';
const EXE = isWindows ? '.exe' : '';

class BuildError extends Error {}

const logLines = [];
let stepNo = 0;

function log(line = '') {
  logLines.push(line);
  console.log(line);
}

function flushLog() {
  try {
    fs.mkdirSync(BUILD_DIR, { recursive: true });
    fs.writeFileSync(LOG_FILE, `${logLines.join('\n')}\n`, 'utf8');
  } catch {
    /* logging must never mask the real result */
  }
}

function quoteArg(arg) {
  const s = String(arg);
  if (/^[A-Za-z0-9_./:=+@%\\-]+$/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function indent(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => `     │ ${line}`)
    .join('\n');
}

function stepTitle(label) {
  stepNo += 1;
  log('');
  log(`[${String(stepNo).padStart(2, '0')}] ${label}`);
}

function noteStep(label, message) {
  stepTitle(label);
  log(`     ${message}`);
}

let childEnv = { ...process.env };

function run(label, command, args = [], opts = {}) {
  if (label) stepTitle(label);
  const cmdline = [command, ...args].map(quoteArg).join(' ');
  log(`     $ ${cmdline}`);
  const started = Date.now();
  // NOTE: stdio is inherited instead of piped on purpose.
  //  - The build tools' output is streamed live to the console (and can be
  //    captured by the caller with `2>&1 | Tee-Object`, `> build-console.log`, etc.).
  //  - Piped child stdio is blocked by some sandboxed Windows environments
  //    (spawnSync EPERM on named pipes), while inherited stdio always works.
  //  - Command lines, pass/fail status and timings are recorded in android/build.log.
  const res = spawnSync(command, args, {
    cwd: opts.cwd || ROOT,
    env: childEnv,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  if (res.error) {
    log(`     ! 无法启动：${res.error.message}`);
    throw new BuildError(`${label || command} 失败：无法启动 ${command}`);
  }
  if (res.status !== 0) {
    log(`     ✗ 失败（退出码 ${res.status}，耗时 ${Date.now() - started} ms）`);
    throw new BuildError(`${label || command} 失败（退出码 ${res.status}）`);
  }
  if (label) log(`     ✓ 完成（${Date.now() - started} ms）`);
  return { status: res.status };
}

// ---------------------------------------------------------------------------
// Toolchain discovery
// ---------------------------------------------------------------------------

function hasFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function compareVersions(a, b) {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i += 1) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x - y;
  }
  return a.localeCompare(b);
}

function findJdk() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  const jdkRoot = path.join(ROOT, '.toolchain', 'jdk');
  if (fs.existsSync(jdkRoot)) {
    const entries = fs
      .readdirSync(jdkRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => compareVersions(b, a));
    for (const name of entries) candidates.push(path.join(jdkRoot, name));
    candidates.push(jdkRoot);
  }
  for (const dir of candidates) {
    if (hasFile(path.join(dir, 'bin', `javac${EXE}`)) && hasFile(path.join(dir, 'bin', `java${EXE}`))) {
      return path.resolve(dir);
    }
  }
  throw new BuildError(
    '未找到 JDK 17。请设置 JAVA_HOME，或确认 .toolchain/jdk/jdk-17.x 存在（需包含 bin/javac 与 bin/java）。'
  );
}

function findSdk() {
  const candidates = [];
  if (process.env.ANDROID_SDK_ROOT) candidates.push(process.env.ANDROID_SDK_ROOT);
  if (process.env.ANDROID_HOME) candidates.push(process.env.ANDROID_HOME);
  candidates.push(path.join(ROOT, '.toolchain', 'android-sdk'));

  for (const sdk of candidates) {
    if (!fs.existsSync(sdk)) continue;
    const btRoot = path.join(sdk, 'build-tools');
    const platRoot = path.join(sdk, 'platforms');
    if (!fs.existsSync(btRoot) || !fs.existsSync(platRoot)) continue;

    const btVersions = fs
      .readdirSync(btRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => compareVersions(b, a));
    let buildToolsDir = null;
    let buildToolsVersion = '';
    for (const v of btVersions) {
      const dir = path.join(btRoot, v);
      if (
        hasFile(path.join(dir, `aapt2${EXE}`)) &&
        hasFile(path.join(dir, `zipalign${EXE}`)) &&
        hasFile(path.join(dir, 'lib', 'd8.jar')) &&
        hasFile(path.join(dir, 'lib', 'apksigner.jar'))
      ) {
        buildToolsDir = dir;
        buildToolsVersion = v;
        break;
      }
    }
    if (!buildToolsDir) continue;

    const platNames = fs
      .readdirSync(platRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => compareVersions(b, a));
    let platformDir = null;
    const preferred = [`android-${TARGET_SDK}`, 'android-36'];
    for (const name of [...preferred, ...platNames]) {
      const dir = path.join(platRoot, name);
      if (hasFile(path.join(dir, 'android.jar'))) {
        platformDir = dir;
        break;
      }
    }
    if (!platformDir) continue;

    return {
      sdk: path.resolve(sdk),
      buildToolsDir: path.resolve(buildToolsDir),
      buildToolsVersion,
      platformDir: path.resolve(platformDir),
      androidJar: path.resolve(path.join(platformDir, 'android.jar')),
    };
  }
  throw new BuildError(
    '未找到 Android SDK（build-tools 37.0.0 + platform android-36）。请设置 ANDROID_SDK_ROOT，或确认 .toolchain/android-sdk 存在。'
  );
}

function findPython() {
  const candidates = [];
  if (process.env.PYTHON) candidates.push(process.env.PYTHON);
  candidates.push('python', 'python3', 'py');
  // DSH bundled Python locations (used when this repo is built inside the harness).
  candidates.push(
    path.join(os.homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe')
  );
  if (process.env.LOCALAPPDATA) {
    candidates.push(
      path.join(
        process.env.LOCALAPPDATA,
        'Programs',
        'DeepSeek Harness',
        'resources',
        'runtime',
        'primary-runtime',
        'dependencies',
        'python',
        'python.exe'
      )
    );
  }
  for (const candidate of candidates) {
    if (candidate === 'py') {
      continue; // 'py' launcher is awkward with spawnSync on some machines; not needed
    }
    if (candidate.includes(path.sep) && !hasFile(candidate)) continue;
    try {
      // stdio: 'ignore' avoids the sandboxed-Windows piped-stdio restriction.
      const probe = spawnSync(candidate, ['--version'], {
        stdio: 'ignore',
        windowsHide: true,
        env: childEnv,
        timeout: 15000,
      });
      if (probe.status === 0) {
        return { command: candidate, version: 'Python 3' };
      }
    } catch {
      /* try next candidate */
    }
  }
  throw new BuildError('未找到 Python 3。请设置 PYTHON 环境变量（仅用于 zip 打包与 APK 检查，只用标准库）。');
}

function listFilesRecursive(dir, suffix) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, suffix));
    else if (!suffix || entry.name.endsWith(suffix)) out.push(full);
  }
  return out.sort();
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function printHelp() {
  console.log(`学生成绩管理 · Android APK 离线构建

用法:
  node android/build.mjs [--skip-tests]
  android\\build.cmd [--skip-tests]        (Windows 便捷入口，自动定位 Node)
  pnpm run build:android                   (若 Node/pnpm 在 PATH 中)

环境变量覆盖:
  JAVA_HOME                指定 JDK 17（默认 .toolchain/jdk/jdk-17.*）
  ANDROID_SDK_ROOT         指定 Android SDK（默认 .toolchain/android-sdk）；ANDROID_HOME 亦可
  PYTHON                   指定 Python 3（默认 PATH 中的 python，或 DSH 内置 Python）

产物:
  release/student-score-android.apk       签名后的 APK（包名 ${PACKAGE_NAME}，v${VERSION_NAME}）
  android/build.log                       构建步骤 / 命令 / 结果 / SHA-256 日志
  android/build/                          中间产物（base.apk / classes.dex / R.java / 未签名 APK 等）
`);
}

function ensureDirs() {
  for (const dir of [BUILD_DIR, KEYSTORE_DIR, RELEASE_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('-')));
  if (flags.has('--help') || flags.has('-h')) {
    printHelp();
    return;
  }
  const skipTests = flags.has('--skip-tests');
  const unknownFlags = [...flags].filter((f) => f !== '--skip-tests');
  if (unknownFlags.length) {
    throw new BuildError(`未知参数：${unknownFlags.join(' ')}（使用 --help 查看用法）`);
  }

  log('════════════════════════════════════════════════════════════════');
  log(`  学生成绩管理 · Android APK 离线构建  (v${VERSION_NAME}, 包名 ${PACKAGE_NAME})`);
  log(`  时间：${new Date().toISOString()}`);
  log(`  项目根：${ROOT}`);
  log(`  Node：${process.version} (${process.execPath})`);
  log('════════════════════════════════════════════════════════════════');

  // ---- toolchain detection -------------------------------------------------
  const jdkHome = findJdk();
  const jdkBin = path.join(jdkHome, 'bin');
  const sdk = findSdk();
  const python = findPython();

  // Make JAVA_HOME / PATH visible to every child process (needed by d8/apksigner
  // wrappers and any tool that locates java itself).  We still invoke java.exe
  // by absolute path below.
  {
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
    const parts = [jdkBin, sdk.buildToolsDir, env[pathKey] || ''].filter(Boolean);
    env[pathKey] = parts.join(path.delimiter);
    env.JAVA_HOME = jdkHome;
    // Keep tool output UTF-8 / ASCII so logs are readable in any console.
    env.PYTHONIOENCODING = 'utf-8';
    env.PYTHONUTF8 = '1';
    childEnv = env;
  }

  const java = path.join(jdkBin, `java${EXE}`);
  const javac = path.join(jdkBin, `javac${EXE}`);
  const jar = path.join(jdkBin, `jar${EXE}`);
  const keytool = path.join(jdkBin, `keytool${EXE}`);
  const aapt2 = path.join(sdk.buildToolsDir, `aapt2${EXE}`);
  const zipalign = path.join(sdk.buildToolsDir, `zipalign${EXE}`);
  const d8Jar = path.join(sdk.buildToolsDir, 'lib', 'd8.jar');
  const apksignerJar = path.join(sdk.buildToolsDir, 'lib', 'apksigner.jar');
  const packageScript = path.join(TOOLS_DIR, 'package_apk.py');

  log('');
  log('工具链：');
  log(`  JDK        : ${jdkHome}`);
  log(`  Android SDK: ${sdk.sdk}`);
  log(`  build-tools: ${sdk.buildToolsVersion} (${sdk.buildToolsDir})`);
  log(`  platform   : ${path.basename(sdk.platformDir)} (${sdk.androidJar})`);
  log(`  Python     : ${python.command}（仅用标准库，负责 zip 打包与 APK 条目检查）`);
  log(`  输出       : ${OUTPUT_APK}`);

  for (const file of [
    java,
    javac,
    jar,
    keytool,
    aapt2,
    zipalign,
    d8Jar,
    apksignerJar,
    packageScript,
    MANIFEST,
  ]) {
    if (!hasFile(file)) throw new BuildError(`缺少必需文件：${file}`);
  }

  // Remove a stale APK early so a failed build can never look successful.
  if (fs.existsSync(OUTPUT_APK)) {
    fs.rmSync(OUTPUT_APK, { force: true });
  }

  // ---- 1. desktop self-test for ServerAddress ------------------------------
  if (!skipTests) {
    // build dir is cleaned first so test classes are always fresh.
    fs.rmSync(BUILD_DIR, { recursive: true, force: true });
    const testOut = path.join(BUILD_DIR, 'test');
    fs.mkdirSync(testOut, { recursive: true });
    run('编译 ServerAddress 桌面自测', javac, [
      '-encoding', 'UTF-8',
      '-Xlint:-options',
      '-d', testOut,
      path.join(SRC_DIR, 'com', 'studentscore', 'app', 'ServerAddress.java'),
      path.join(TEST_DIR, 'ServerAddressTest.java'),
    ]);
    run('运行 ServerAddress 地址规范化自测', java, ['-Duser.language=en', '-Duser.country=US', '-cp', testOut, 'ServerAddressTest']);
  } else {
    noteStep('跳过 ServerAddress 桌面自测', '--skip-tests');
  }

  // ---- 2. clean & prepare --------------------------------------------------
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  ensureDirs();
  const genDir = path.join(BUILD_DIR, 'gen');
  const classesDir = path.join(BUILD_DIR, 'classes');
  const dexDir = path.join(BUILD_DIR, 'dex');
  for (const dir of [genDir, classesDir, dexDir]) fs.mkdirSync(dir, { recursive: true });
  const resZip = path.join(BUILD_DIR, 'compiled-res.zip');
  const baseApk = path.join(BUILD_DIR, 'base.apk');
  const classesJar = path.join(BUILD_DIR, 'classes.jar');
  const unsignedApk = path.join(BUILD_DIR, 'unsigned.apk');
  const alignedApk = path.join(BUILD_DIR, 'aligned.apk');
  noteStep('清理并准备构建目录', `${BUILD_DIR}（保留 android/keystore 与源码）`);

  // ---- 3. aapt2 compile ----------------------------------------------------
  run('aapt2 编译资源（res/ → compiled-res.zip）', aapt2, [
    'compile',
    '--dir', RES_DIR,
    '-o', resZip,
  ]);
  if (!hasFile(resZip)) throw new BuildError('aapt2 compile 未生成 compiled-res.zip');

  // ---- 4. aapt2 link -------------------------------------------------------
  run('aapt2 链接资源与清单（→ base.apk + R.java，含 assets/）', aapt2, [
    'link',
    '-o', baseApk,
    '-I', sdk.androidJar,
    '--manifest', MANIFEST,
    '--java', genDir,
    '-A', ASSETS_DIR,
    '--auto-add-overlay',
    resZip,
  ]);
  if (!hasFile(baseApk)) throw new BuildError('aapt2 link 未生成 base.apk');
  const rJavaFiles = listFilesRecursive(genDir, '.java');
  if (!rJavaFiles.length) throw new BuildError('aapt2 link 未生成 R.java（检查 AndroidManifest.xml 的 package）');
  log(`     R.java：${rJavaFiles.map((f) => path.relative(ROOT, f)).join(', ')}`);

  // ---- 5. javac ------------------------------------------------------------
  const sourceFiles = [...rJavaFiles, ...listFilesRecursive(SRC_DIR, '.java')];
  log(`     待编译 Java 文件：${sourceFiles.length} 个`);
  run('javac 编译 Java 源码（Java 8 字节码，android.jar 为 bootclasspath）', javac, [
    '-J-Duser.language=en',
    '-J-Duser.country=US',
    '-encoding', 'UTF-8',
    '-source', '8',
    '-target', '8',
    '-Xlint:-options',
    '-proc:none',
    '-bootclasspath', sdk.androidJar,
    '-classpath', sdk.androidJar,
    '-d', classesDir,
    ...sourceFiles,
  ]);
  const classFiles = listFilesRecursive(classesDir, '.class');
  if (!classFiles.length) throw new BuildError('javac 未生成任何 .class 文件');
  log(`     生成 .class 文件：${classFiles.length} 个`);

  // ---- 6. jar + d8 ---------------------------------------------------------
  run('jar 打包编译产物（classes/ → classes.jar）', jar, ['cf', classesJar, '-C', classesDir, '.']);
  run('d8 生成 classes.dex（min-api 26，使用 build-tools 自带 d8.jar）', java, [
    '-Duser.language=en',
    '-Duser.country=US',
    '-cp', d8Jar,
    'com.android.tools.r8.D8',
    '--release',
    '--lib', sdk.androidJar,
    '--min-api', MIN_SDK,
    '--output', dexDir,
    classesJar,
  ]);
  const dexFiles = fs.existsSync(dexDir)
    ? fs.readdirSync(dexDir).filter((f) => /^classes\d*\.dex$/.test(f)).sort()
    : [];
  if (!dexFiles.includes('classes.dex')) throw new BuildError('d8 未生成 classes.dex');
  for (const dex of dexFiles) {
    log(`     ${dex}：${humanSize(fs.statSync(path.join(dexDir, dex)).size)}`);
  }

  // ---- 7. keystore ---------------------------------------------------------
  if (hasFile(KEYSTORE)) {
    noteStep('复用 debug keystore', `${path.relative(ROOT, KEYSTORE)}（alias=${KEY_ALIAS}，密码见 README）`);
  } else {
    run('keytool 生成 debug keystore', keytool, [
      '-J-Duser.language=en',
      '-J-Duser.country=US',
      '-genkeypair',
      '-v',
      '-keystore', KEYSTORE,
      '-storetype', 'PKCS12',
      '-storepass', KEYSTORE_PASS,
      '-keypass', KEY_PASS,
      '-alias', KEY_ALIAS,
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10000',
      '-dname', 'CN=Student Score Platform, OU=Dev, O=StudentScore, L=Local, ST=Local, C=CN',
    ]);
    if (!hasFile(KEYSTORE)) throw new BuildError('keytool 未生成 keystore');
  }

  // ---- 8. package APK (aapt2 output + classes.dex) -------------------------
  run('打包 APK：合并 base.apk 与 classes.dex（保留 resources.arsc 为 stored）', python.command, [
    packageScript,
    'build',
    baseApk,
    dexDir,
    unsignedApk,
  ]);
  if (!hasFile(unsignedApk)) throw new BuildError('打包未生成 unsigned.apk');

  // ---- 9. zipalign ---------------------------------------------------------
  run('zipalign 4 字节对齐（-p 同时对齐 native 库）', zipalign, [
    '-f',
    '-p',
    '4',
    unsignedApk,
    alignedApk,
  ]);
  if (!hasFile(alignedApk)) throw new BuildError('zipalign 未生成 aligned.apk');
  run('zipalign 校验对齐（-c -v 4）', zipalign, ['-c', '-v', '4', alignedApk]);

  // ---- 10. sign ------------------------------------------------------------
  run('apksigner 签名（v1 + v2 + v3，使用 build-tools 自带 apksigner.jar）', java, [
    '-Duser.language=en',
    '-Duser.country=US',
    '-jar', apksignerJar,
    'sign',
    '--ks', KEYSTORE,
    '--ks-pass', `pass:${KEYSTORE_PASS}`,
    '--key-pass', `pass:${KEY_PASS}`,
    '--ks-key-alias', KEY_ALIAS,
    '--min-sdk-version', MIN_SDK,
    '--v1-signing-enabled', 'true',
    '--v2-signing-enabled', 'true',
    '--v3-signing-enabled', 'true',
    // v4 produces a sidecar .idsig next to the APK; not needed for sideloading,
    // and the deliverable must stay a single self-contained APK file.
    '--v4-signing-enabled', 'false',
    '--out', OUTPUT_APK,
    alignedApk,
  ]);
  if (!hasFile(OUTPUT_APK)) throw new BuildError('apksigner 未生成最终 APK');

  // ---- 11. verify ----------------------------------------------------------
  run('验证签名：apksigner verify --verbose --print-certs', java, [
    '-Duser.language=en',
    '-Duser.country=US',
    '-jar', apksignerJar,
    'verify',
    '--verbose',
    '--print-certs',
    OUTPUT_APK,
  ]);
  run('验证清单：aapt2 dump badging', aapt2, ['dump', 'badging', OUTPUT_APK]);
  run('验证权限：aapt2 dump permissions', aapt2, ['dump', 'permissions', OUTPUT_APK]);
  run('验证 ZIP 条目 / resources.arsc 压缩方式（Python zipfile）', python.command, [
    packageScript,
    'list',
    OUTPUT_APK,
  ]);

  // ---- summary -------------------------------------------------------------
  const size = fs.statSync(OUTPUT_APK).size;
  const digest = sha256(OUTPUT_APK);
  log('');
  log('════════════════════════════════════════════════════════════════');
  log('  构建成功 ✓');
  log(`  APK      : ${OUTPUT_APK}`);
  log(`  大小     : ${size} bytes（${humanSize(size)}）`);
  log(`  SHA-256  : ${digest}`);
  log(`  包名     : ${PACKAGE_NAME}    版本: ${VERSION_NAME} (code ${VERSION_CODE})`);
  log(`  SDK      : minSdk ${MIN_SDK} / targetSdk ${TARGET_SDK}`);
  log(`  签名     : ${path.relative(ROOT, KEYSTORE)}（alias=${KEY_ALIAS}，debug 用途，密码见 android/README.md）`);
  log(`  构建日志 : ${LOG_FILE}`);
  log('════════════════════════════════════════════════════════════════');
}

try {
  ensureDirs();
  main();
} catch (err) {
  log('');
  log('════════════════════════════════════════════════════════════════');
  log(`  构建失败 ✗：${err instanceof BuildError ? err.message : err && err.stack ? err.stack : err}`);
  log('════════════════════════════════════════════════════════════════');
  console.error(`\n构建失败：${err instanceof BuildError ? err.message : err}`);
  flushLog();
  process.exitCode = 1;
}
flushLog();
