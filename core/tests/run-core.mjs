/**
 * 调用 score_core.exe 的测试辅助（core/tests 自测脚本共用）。
 *
 * 与 server/coreClient.mjs 一致：使用“临时文件 + 继承文件描述符”
 *   spawnSync(bin, [command], { stdio: [fdIn, fdOut, fdErr] })
 * 交换 stdin/stdout JSON，不创建命名管道（受限沙箱/桌面环境都可用）。
 * 若 fd 重定向不可用，则回退到标准管道调用。
 */
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const CORE_BIN = path.resolve(import.meta.dirname, '..', 'bin', 'score_core.exe');

/**
 * @param {string} command  info / selftest / compute / mutate / csv.students / csv.scores / csv.export
 * @param {any} [payload]  对象或原始 JSON 字符串；undefined 表示不传 stdin（info/selftest）
 * @returns {{ status: number|null, stdout: string, stderr: string, mode: string }}
 */
export function runCore(command, payload, { binPath = CORE_BIN, timeout = 30000 } = {}) {
  const input = payload === undefined || payload === null ? '' : typeof payload === 'string' ? payload : JSON.stringify(payload);

  // 1) 首选：临时文件 + 继承 fd（与 server/coreClient.mjs 相同的 IPC 方式）
  const dir = mkdtempSync(path.join(tmpdir(), 'score-core-ipc-'));
  const inFile = path.join(dir, 'in.json');
  const outFile = path.join(dir, 'out.json');
  const errFile = path.join(dir, 'err.txt');
  writeFileSync(inFile, input, 'utf8');
  let inFd = -1;
  let outFd = -1;
  let errFd = -1;
  try {
    inFd = openSync(inFile, 'r');
    outFd = openSync(outFile, 'w');
    errFd = openSync(errFile, 'w');
    const res = spawnSync(binPath, [command], {
      stdio: [inFd, outFd, errFd],
      timeout,
      windowsHide: true,
    });
    if (!res.error) {
      return { status: res.status, stdout: readFileSync(outFile, 'utf8'), stderr: readFileSync(errFile, 'utf8'), mode: 'fd-redirect' };
    }
    if (res.error.code !== 'EPERM' && res.error.code !== 'ENOENT') throw res.error;
    if (res.error.code === 'ENOENT' && !/score_core/i.test(res.error.message || '')) throw res.error;
  } finally {
    for (const fd of [inFd, outFd, errFd]) {
      if (fd >= 0) {
        try {
          closeSync(fd);
        } catch {
          /* ignore */
        }
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }

  // 2) 回退：标准 stdin/stdout 管道
  const direct = spawnSync(binPath, [command], {
    input,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (direct.error) throw direct.error;
  return { status: direct.status, stdout: direct.stdout || '', stderr: direct.stderr || '', mode: 'pipe' };
}

/** 调用并解析 JSON 输出；进程退出码非 0 或输出非 JSON 时抛错（用于协议自测）。 */
export function runJson(command, payload, opts) {
  const res = runCore(command, payload, opts);
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new Error(`score_core ${command} 输出非 JSON（status=${res.status}, mode=${res.mode}）：${res.stdout.slice(0, 200)} ${res.stderr.slice(0, 200)}`);
  }
  return { ...parsed, __status: res.status, __stderr: res.stderr, __mode: res.mode };
}
