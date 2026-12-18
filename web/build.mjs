#!/usr/bin/env node
/**
 * Web 前端构建脚本（React 19 + esbuild CLI）
 *
 * 用法：
 *   node web/build.mjs            # 生产构建 → web/dist/
 *   node web/build.mjs --watch    # 监听源码变化并增量重建
 *
 * 产物：
 *   web/dist/index.html
 *   web/dist/assets/app.js
 *   web/dist/assets/app.css
 *
 * 说明：
 * - 后端仅从 /app/ 提供 web/dist，因此 index.html 使用 /app/assets/... 绝对路径。
 * - 构建通过 esbuild 原生 CLI 完成（stdio 继承，避免在受限环境下因管道 spawn 失败）；
 *   当前仓库的依赖使用 pnpm 隔离布局，@esbuild/win32-x64 未提升到 node_modules 顶层，
 *   脚本会自动定位 .pnpm 中的平台二进制并通过 ESBUILD_BINARY_PATH 传给 esbuild。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile, stat } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const srcDir = path.join(here, 'src');
const distDir = path.join(here, 'dist');
const assetsDir = path.join(distDir, 'assets');
const watch = process.argv.includes('--watch');
const entry = path.join(srcDir, 'main.jsx');

/** 定位 esbuild 原生二进制（不修改 node_modules、不联网）。 */
function findEsbuildBinary() {
  if (process.env.ESBUILD_BINARY_PATH && existsSync(process.env.ESBUILD_BINARY_PATH)) {
    return process.env.ESBUILD_BINARY_PATH;
  }
  const exe = process.platform === 'win32' ? 'esbuild.exe' : 'esbuild';
  const platformPkg = `${process.platform}-${process.arch}`;
  const candidates = [
    path.join(projectRoot, 'node_modules', '@esbuild', platformPkg, exe),
    path.join(projectRoot, 'node_modules', 'esbuild', 'bin', exe),
  ];
  const pnpmDir = path.join(projectRoot, 'node_modules', '.pnpm');
  if (existsSync(pnpmDir)) {
    let names = [];
    try {
      names = readdirSync(pnpmDir).filter((n) => n.startsWith(`@esbuild+${platformPkg}@`));
    } catch {
      names = [];
    }
    for (const name of names) {
      candidates.push(path.join(pnpmDir, name, 'node_modules', '@esbuild', platformPkg, exe));
    }
  }
  return candidates.find((p) => existsSync(p)) || '';
}

function buildIndexHtml() {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#131c33" />
    <meta name="description" content="学生成绩管理系统：学生与成绩管理、统计分析、自定义科目、CSV 导入导出，C11 核心驱动。" />
    <title>学生成绩管理系统</title>
    <link rel="icon" type="image/svg+xml" href="/landing/favicon.svg" />
    <link rel="stylesheet" href="/app/assets/app.css" />
    <style>
      html, body { margin: 0; background: #f3f5f9; }
      #boot-splash {
        position: fixed; inset: 0; display: flex; flex-direction: column; gap: 14px;
        align-items: center; justify-content: center; color: #4b5675;
        font: 14px/1.6 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      }
      #boot-splash .boot-logo {
        width: 44px; height: 44px; border-radius: 12px; background: linear-gradient(135deg, #2f5bea, #0fa89a);
        display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; font-size: 20px;
        box-shadow: 0 8px 24px rgba(47, 91, 234, 0.28);
      }
      #boot-splash .boot-bar { width: 132px; height: 4px; border-radius: 99px; background: #e4e8f0; overflow: hidden; }
      #boot-splash .boot-bar i { display: block; width: 40%; height: 100%; border-radius: 99px; background: #2f5bea; animation: boot-slide 1s ease-in-out infinite; }
      @keyframes boot-slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(260%); } }
    </style>
  </head>
  <body>
    <div id="root">
      <div id="boot-splash">
        <div class="boot-logo">学</div>
        <div>正在加载学生成绩管理系统…</div>
        <div class="boot-bar"><i></i></div>
      </div>
    </div>
    <noscript>请启用 JavaScript 后使用学生成绩管理系统。</noscript>
    <script type="module" src="/app/assets/app.js"></script>
  </body>
</html>
`;
}

function makeEsbuildArgs() {
  const isDev = watch;
  const args = [
    entry,
    '--bundle',
    '--outdir=' + assetsDir,
    '--entry-names=app',
    '--asset-names=asset-[name]-[hash]',
    '--format=esm',
    '--target=es2020,chrome90,safari15',
    '--jsx=automatic',
    '--legal-comments=none',
    '--define:process.env.NODE_ENV="' + (isDev ? 'development' : 'production') + '"',
    '--log-level=info',
    '--color=' + (process.stdout.isTTY ? 'true' : 'false'),
  ];
  if (isDev) {
    args.push('--sourcemap=inline', '--watch');
  } else {
    args.push('--minify');
  }
  return args;
}

async function writeHtml() {
  await writeFile(path.join(distDir, 'index.html'), buildIndexHtml(), 'utf8');
}

async function report() {
  const files = ['index.html', 'assets/app.js', 'assets/app.css'];
  const rows = [];
  for (const f of files) {
    const p = path.join(distDir, f);
    if (existsSync(p)) {
      const st = await stat(p);
      rows.push(`  ${f.padEnd(18)} ${(st.size / 1024).toFixed(1)} KB`);
    }
  }
  console.log(`\n[web] 构建完成 → ${distDir}`);
  console.log(rows.join('\n'));
  if (!existsSync(path.join(here, 'landing', 'index.html'))) {
    console.warn('[web] 警告：未找到 web/landing/index.html，落地页将不可用');
  }
  console.log('');
}

async function main() {
  if (!existsSync(entry)) {
    console.error(`[web] 未找到入口文件：${entry}`);
    process.exit(1);
  }
  const binary = findEsbuildBinary();
  if (!binary) {
    console.error('[web] 未找到 esbuild 原生二进制。请执行 pnpm install（或 npm install）后重试，');
    console.error('      也可设置环境变量 ESBUILD_BINARY_PATH 指向 esbuild 可执行文件。');
    process.exit(1);
  }
  // esbuild 子进程会继承该变量；直接调用二进制本身时也用于内部定位。
  process.env.ESBUILD_BINARY_PATH = binary;

  await mkdir(assetsDir, { recursive: true });
  if (!watch) {
    // 清理旧产物，避免残留文件被后端当作静态资源提供
    await rm(assetsDir, { recursive: true, force: true });
    await mkdir(assetsDir, { recursive: true });
  }
  await writeHtml();

  const args = makeEsbuildArgs();
  if (watch) {
    console.log(`[web] 监听模式启动（esbuild ${binary}）…`);
    const child = spawn(binary, args, { cwd: projectRoot, stdio: 'inherit', env: process.env });
    const stop = (code = 0) => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      process.exit(code);
    };
    process.on('SIGINT', () => stop(0));
    process.on('SIGTERM', () => stop(0));
    child.on('error', (err) => {
      console.error('[web] 启动 esbuild 监听失败：', err.message);
      process.exit(1);
    });
    child.on('exit', (code) => {
      process.exit(code ?? 0);
    });
    return;
  }

  const result = spawnSync(binary, args, { cwd: projectRoot, stdio: 'inherit', env: process.env });
  if (result.error) {
    console.error('[web] 构建失败：', result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[web] 构建失败（esbuild 退出码 ${result.status}）`);
    process.exit(result.status ?? 1);
  }
  await report();
}

main().catch((err) => {
  console.error('[web] 构建失败：', err);
  process.exit(1);
});
