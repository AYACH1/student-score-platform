#!/usr/bin/env node
/**
 * 学生成绩管理系统 - Windows 便携启动器 / 开发启动器
 *
 * 特点：
 *  - 仅使用 Node 内置模块，无需 node_modules；
 *  - 自动定位项目根（兼容“工作区目录结构”与“便携包目录结构”）；
 *  - 默认端口 8787，被占用时依次尝试 8788 ~ 8797；
 *  - 以子进程方式启动 server/server.mjs，复用服务端启动日志与局域网地址；
 *  - 轮询 /api/health 就绪后打印本机 /app/ 地址、局域网地址（供 Android 填写）与 C 核心信息；
 *  - 默认自动打开系统浏览器，--no-open 可关闭（自动冒烟使用）。
 *
 * 用法：
 *   node desktop/launcher.mjs [--no-open] [--port 8787] [--host 0.0.0.0]
 *                             [--data-dir <dir>] [--root <dir>]
 * 便携包内：
 *   runtime\node.exe launcher.mjs [--no-open]
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const APP_NAME = '学生成绩管理系统';
const LAUNCHER_VERSION = '1.0.0';
const DEFAULT_PORTS = Array.from({ length: 11 }, (_, i) => 8787 + i); // 8787..8797
const HEALTH_TIMEOUT_MS = 30000;
const HEALTH_INTERVAL_MS = 200;
const CORE_INFO_TIMEOUT_MS = 3000;

const HELP = `${APP_NAME} 启动器 v${LAUNCHER_VERSION}

用法：
  node desktop/launcher.mjs [选项]        （工作区）
  runtime\\node.exe launcher.mjs [选项]    （便携包）

选项：
  --no-open            启动后不自动打开浏览器（自动测试/服务器环境使用）
  --port <端口>        指定端口（默认 8787；默认端口被占用时自动尝试 8788-8797）
  --host <地址>        监听地址（默认 0.0.0.0，允许局域网内手机/其他电脑访问）
  --data-dir <目录>    数据目录（默认 <项目根>/data）
  --root <目录>        项目根目录（默认自动识别）
  --pid-file <文件>    写入启动器/后端 PID、端口与 URL 的 JSON（自动化冒烟关闭用）
  -h, --help           显示本帮助
  -v, --version        显示版本

环境变量：
  PORT、HOST、DATA_DIR、WEB_DIST_DIR、LANDING_DIR、DOWNLOADS_DIR、SCORE_CORE_BIN
  NO_OPEN=1 等价于 --no-open

示例：
  start.bat                       工作区一键启动（自动打开浏览器）
  start.bat --no-open             工作区启动，不打开浏览器
  runtime\\node.exe launcher.mjs --port 8800 --no-open
`;

function parsePort(raw, label) {
  const value = String(raw ?? '').trim();
  if (!/^\d+$/.test(value)) {
    throw new Error(`${label} 必须是 0-65535 的整数，当前为：${JSON.stringify(raw)}`);
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${label} 超出范围（0-65535）：${value}`);
  }
  return port;
}

function parseArgs(argv) {
  const opts = {
    open: true,
    port: undefined,
    host: undefined,
    dataDir: undefined,
    root: undefined,
    pidFile: undefined,
    help: false,
    version: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`选项 ${arg} 缺少参数`);
      i += 1;
      return argv[i];
    };
    if (arg === '--no-open') opts.open = false;
    else if (arg === '--open') opts.open = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--version' || arg === '-v') opts.version = true;
    else if (arg === '--port' || arg === '-p') opts.port = parsePort(next(), '--port');
    else if (arg.startsWith('--port=')) opts.port = parsePort(arg.slice('--port='.length), '--port');
    else if (arg === '--host') opts.host = next();
    else if (arg.startsWith('--host=')) opts.host = arg.slice('--host='.length);
    else if (arg === '--data-dir') opts.dataDir = next();
    else if (arg.startsWith('--data-dir=')) opts.dataDir = arg.slice('--data-dir='.length);
    else if (arg === '--root') opts.root = next();
    else if (arg.startsWith('--root=')) opts.root = arg.slice('--root='.length);
    else if (arg === '--pid-file') opts.pidFile = next();
    else if (arg.startsWith('--pid-file=')) opts.pidFile = arg.slice('--pid-file='.length);
    else throw new Error(`未知参数：${arg}（使用 --help 查看用法）`);
  }
  return opts;
}

/** 兼容两种目录结构：工作区（launcher 在 desktop/ 下）与便携包（launcher 在根目录）。 */
function resolveRoot(explicitRoot) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [];
  if (explicitRoot) candidates.push(path.resolve(explicitRoot));
  candidates.push(here, path.resolve(here, '..'), process.cwd());
  const seen = new Set();
  for (const dir of candidates) {
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (existsSync(path.join(dir, 'server', 'server.mjs')) && existsSync(path.join(dir, 'server', 'createServer.mjs'))) {
      return dir;
    }
  }
  return null;
}

/** 尝试绑定端口，成功返回实际端口并立即释放；失败返回错误码。 */
function tryBind(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', (err) => resolve({ ok: false, code: err?.code || 'UNKNOWN', message: err?.message || String(err) }));
    srv.listen({ port, host, exclusive: true }, () => {
      const actual = srv.address()?.port ?? port;
      srv.close(() => resolve({ ok: true, port: actual }));
    });
  });
}

async function pickPort(explicitPort, host) {
  if (explicitPort !== undefined) {
    const result = await tryBind(explicitPort, host);
    if (result.ok) return result.port;
    throw new Error(
      `指定的端口 ${explicitPort} 不可用（${result.code}）。默认模式会自动尝试 ${DEFAULT_PORTS[0]}-${DEFAULT_PORTS.at(-1)}，或请改用 --port 指定其他端口。`
    );
  }
  for (const port of DEFAULT_PORTS) {
    const result = await tryBind(port, host);
    if (result.ok) return result.port;
  }
  throw new Error(`端口 ${DEFAULT_PORTS[0]}-${DEFAULT_PORTS.at(-1)} 均被占用，请关闭占用端口的程序，或用 --port 指定其他端口。`);
}

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) out.push({ name, address: item.address });
    }
  }
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, timeoutMs = 3000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* 非 JSON 响应 */
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err?.message || String(err) };
  }
}

function shortSha(value) {
  const sha = String(value || '');
  return sha ? `${sha.slice(0, 12)}…` : '';
}

function formatCoreLines(core) {
  if (!core) {
    return ['C 核心     : 未检测到信息（/api/core/info 不可用，server 可能尚未接入 C 核心）'];
  }
  const available = core.available !== undefined ? core.available : core.ok !== false;
  if (!available) {
    const reason = core.error || core.message || 'score_core.exe 不可用';
    return [
      `C 核心     : 不可用（${reason}）`,
      '             学生/成绩/统计/CSV 接口将返回 503；请先编译 core/bin/score_core.exe（见 core/README.md）。',
    ];
  }
  const name = core.name || 'score-core';
  const version = core.version || '?';
  const language = core.language || 'C11';
  const compiler = core.compiler ? `，${core.compiler}` : '';
  const lines = [`C 核心     : ${name} v${version}（${language}${compiler}）`];
  const bin = core.binary || '';
  if (bin) lines.push(`             二进制：${bin}`);
  const sha = core.sha256 ? `SHA-256 ${shortSha(core.sha256)}` : '';
  const calls = core.calls != null ? `已调用 ${core.calls} 次` : '';
  const last = core.lastCommand ? `最近 ${core.lastCommand}${core.lastMs != null ? ` ${core.lastMs}ms` : ''}` : '';
  const extra = [sha, calls, last].filter(Boolean).join(' · ');
  if (extra) lines.push(`             ${extra}`);
  return lines;
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    return true;
  } catch {
    return false;
  }
}

function killChildForce(child, exited) {
  if (exited || !child?.pid) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      /* ignore */
    }
  } else {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[launcher] ${err.message}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP);
    return;
  }
  if (opts.version) {
    console.log(`${APP_NAME} launcher v${LAUNCHER_VERSION}`);
    return;
  }

  const root = resolveRoot(opts.root);
  if (!root) {
    console.error('[launcher] 未找到项目根目录（需要包含 server/server.mjs 与 server/createServer.mjs）。');
    console.error('           请在项目根目录运行，或使用 --root <项目根> 指定。');
    process.exit(1);
  }

  const host = opts.host || process.env.HOST || '0.0.0.0';
  let explicitPort = opts.port;
  if (explicitPort === undefined && process.env.PORT !== undefined && process.env.PORT !== '') {
    try {
      explicitPort = parsePort(process.env.PORT, '环境变量 PORT');
    } catch (err) {
      console.error(`[launcher] ${err.message}`);
      process.exit(2);
    }
  }

  const dataDir = path.resolve(opts.dataDir || process.env.DATA_DIR || path.join(root, 'data'));
  const webDistDir = path.resolve(process.env.WEB_DIST_DIR || path.join(root, 'web', 'dist'));
  const landingDir = path.resolve(process.env.LANDING_DIR || path.join(root, 'web', 'landing'));
  const downloadsDir = path.resolve(process.env.DOWNLOADS_DIR || path.join(root, 'release'));
  const serverEntry = path.join(root, 'server', 'server.mjs');
  const coreExe = path.join(root, 'core', 'bin', 'score_core.exe');

  // 提示缺失产物，但继续启动（/api/health 仍可用，便于排查）。
  if (!existsSync(path.join(webDistDir, 'index.html'))) {
    console.warn(`[launcher] 提示：未找到前端构建产物 ${path.join(webDistDir, 'index.html')}，/app/ 可能返回 404（请先构建 web）。`);
  }
  if (!existsSync(coreExe) && !process.env.SCORE_CORE_BIN) {
    console.warn(`[launcher] 提示：未找到 C 核心 ${coreExe}，业务接口可能返回 503（请先编译 core）。`);
  }

  let port;
  try {
    port = await pickPort(explicitPort, host);
  } catch (err) {
    console.error(`[launcher] ${err.message}`);
    process.exit(1);
  }

  const childEnv = {
    ...process.env,
    PORT: String(port),
    HOST: host,
    DATA_DIR: dataDir,
    WEB_DIST_DIR: webDistDir,
    LANDING_DIR: landingDir,
    DOWNLOADS_DIR: downloadsDir,
  };
  if (existsSync(coreExe)) childEnv.SCORE_CORE_BIN = process.env.SCORE_CORE_BIN || coreExe;

  let ready = false;
  let shuttingDown = false;
  let exited = false;
  let exitInfo = null;

  const child = spawn(process.execPath, [serverEntry], {
    cwd: root,
    env: childEnv,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: false,
  });
  child.on('error', (err) => {
    exited = true;
    exitInfo = { code: null, signal: null, error: err };
    if (!ready) console.error(`[launcher] 启动后端进程失败：${err.message}`);
  });
  child.on('exit', (code, signal) => {
    exited = true;
    exitInfo = { code, signal };
    if (!ready) return; // 启动阶段由 waitForHealth 统一报错
    console.log(`\n[launcher] 后端服务已停止（${signal ? `signal ${signal}` : `退出码 ${code}`}）。`);
    process.exit(shuttingDown ? 0 : (code ?? 0));
  });

  const connectHost = host === '0.0.0.0' || host === '::' || host === '0:0:0:0:0:0:0:0' ? '127.0.0.1' : host;
  const base = `http://${connectHost}:${port}`;
  const localUrl = `${base}/app/`;

  // 自动化/冒烟：记录启动器与后端 PID，便于可靠关闭（普通用户无需使用）。
  if (opts.pidFile) {
    try {
      const pidPath = path.resolve(opts.pidFile);
      mkdirSync(path.dirname(pidPath), { recursive: true });
      writeFileSync(
        pidPath,
        JSON.stringify(
          {
            launcherPid: process.pid,
            serverPid: child.pid,
            port,
            host,
            url: localUrl,
            dataDir,
            root,
            startedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );
    } catch (err) {
      console.error(`[launcher] 写入 pid 文件失败：${err.message}`);
    }
  }

  // 等待 /api/health 就绪
  let health = null;
  {
    const deadline = Date.now() + HEALTH_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (exited) break;
      const res = await fetchJson(`${base}/api/health`, 1500);
      if (res.ok && res.data && res.data.ok) {
        health = res.data;
        break;
      }
      await sleep(HEALTH_INTERVAL_MS);
    }
  }
  if (!health) {
    const reason = exited
      ? `后端进程提前退出${exitInfo?.code != null ? `（退出码 ${exitInfo.code}）` : ''}`
      : `等待 /api/health 超时（${HEALTH_TIMEOUT_MS / 1000}s）`;
    console.error(`[launcher] 启动失败：${reason}。`);
    console.error(`[launcher] 请检查上面的服务端日志；常见原因：端口被占用、数据目录不可写、C 核心/前端产物缺失。`);
    child.kill();
    await sleep(300);
    killChildForce(child, exited);
    process.exit(1);
  }

  ready = true;

  const [coreInfo] = await Promise.all([fetchJson(`${base}/api/core/info`, CORE_INFO_TIMEOUT_MS)]);
  let core = null;
  if (coreInfo.ok && coreInfo.data && typeof coreInfo.data === 'object') {
    core = coreInfo.data;
  } else if (health?.core && typeof health.core === 'object') {
    core = health.core;
  } else {
    core = null;
  }

  const addrs = lanAddresses();
  const coreLines = formatCoreLines(core);

  // 机器可读标记（自动冒烟脚本/测试使用）
  console.log(`[launcher] ROOT ${root}`);
  console.log(`[launcher] DATA_DIR ${dataDir}`);
  console.log(`[launcher] READY ${localUrl}`);

  console.log('');
  console.log('============================================================');
  console.log(` ${APP_NAME} v${LAUNCHER_VERSION} 已启动`);
  console.log(` 本机访问   : ${localUrl}`);
  console.log(` 下载/落地页: ${base}/`);
  if (addrs.length) {
    for (const a of addrs) {
      console.log(` 局域网访问 : http://${a.address}:${port}/app/  （${a.name}）`);
      console.log(` Android 配置服务器地址：http://${a.address}:${port}`);
    }
  } else {
    console.log(' 局域网访问 : 未检测到非回环 IPv4 地址（请确认已连接 Wi-Fi/网线）');
  }
  console.log(` 数据目录   : ${dataDir}`);
  for (const line of coreLines) console.log(` ${line}`);
  console.log(' 演示账号   : admin / admin123（首次登录必须改密）');
  console.log('              teacher / teacher123    student / student123');
  console.log(' 停止服务   : 在本窗口按 Ctrl+C');
  console.log('============================================================');
  console.log('');

  if (opts.open && process.env.NO_OPEN !== '1') {
    const opened = openBrowser(localUrl);
    if (!opened) console.log(`[launcher] 无法自动打开浏览器，请手动访问 ${localUrl}`);
  } else {
    console.log('[launcher] --no-open：未自动打开浏览器。');
  }
  console.log('[launcher] 保持运行中…（Ctrl+C 停止）\n');

  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[launcher] 收到 ${signal}，正在停止后端服务…`);
    if (!exited) {
      try {
        child.kill(signal === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
      } catch {
        /* ignore */
      }
      const timer = setTimeout(() => {
        if (!exited) killChildForce(child, exited);
      }, 4000);
      timer.unref?.();
    } else {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGHUP', () => shutdown('SIGHUP'));
}

main().catch((err) => {
  console.error('[launcher] 未处理错误：', err);
  process.exit(1);
});
