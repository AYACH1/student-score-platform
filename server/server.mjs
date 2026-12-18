#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, APP_NAME, APP_VERSION } from './createServer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
const dataDir = process.env.DATA_DIR || path.join(projectRoot, 'data');
const webDistDir = process.env.WEB_DIST_DIR || path.join(projectRoot, 'web', 'dist');
const landingDir = process.env.LANDING_DIR || path.join(projectRoot, 'web', 'landing');
const downloadsDir = process.env.DOWNLOADS_DIR || path.join(projectRoot, 'release');

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('PORT 配置不正确');
  process.exit(1);
}

let app;
try {
  app = await startServer({ port, host, dataDir, webDistDir, landingDir, downloadsDir });
} catch (err) {
  if (err?.code === 'EADDRINUSE') {
    console.error(`${APP_NAME} 启动失败：端口 ${port} 已被占用，请关闭占用该端口的程序，或设置环境变量 PORT 使用其他端口。`);
  } else {
    console.error(`启动失败：`, err);
  }
  process.exit(1);
}

console.log(`  Web 入口：http://127.0.0.1:${app.port}/app/`);
console.log(`  下载页  ：http://127.0.0.1:${app.port}/`);
console.log(`  版本    ：${APP_VERSION}`);
console.log('  按 Ctrl+C 停止服务\n');

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  try {
    await app.close();
  } finally {
    process.exit(0);
  }
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
