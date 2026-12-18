/**
 * C 核心进程桥（Node 胶水层）。
 *
 * 业务规则、CRUD 决策、统计/排名、CSV 解析与校验全部由 core/bin/score_core.exe（C11）执行。
 * 本文件只负责：启动 C 进程、传入 UTF-8 JSON 快照/请求、解析 JSON 响应、记录调用证据。
 * 协议见 docs/core-protocol.md。
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(here, '..');
export const DEFAULT_CORE_BIN = path.join(PROJECT_ROOT, 'core', 'bin', 'score_core.exe');

export class CoreError extends Error {
  constructor(message, status = 500, code = 'CORE_ERROR') {
    super(message);
    this.name = 'CoreError';
    this.status = status;
    this.code = code;
  }
}

function relPath(target) {
  const rel = path.relative(PROJECT_ROOT, target);
  return rel && !rel.startsWith('..') ? rel.replace(/\\/g, '/') : target;
}

export function createCoreClient({
  binPath = process.env.SCORE_CORE_BIN || DEFAULT_CORE_BIN,
  timeoutMs = 20000,
  maxBuffer = 64 * 1024 * 1024,
  quiet = true,
  onCall = null,
} = {}) {
  const resolvedBin = path.resolve(binPath);
  const startedAt = new Date().toISOString();
  const counters = {
    calls: 0,
    errors: 0,
    totalMs: 0,
    lastCommand: '',
    lastMs: 0,
    lastAt: null,
    commandCounts: {},
  };
  const recent = [];
  let bootInfo = null;
  let bootError = null;
  let sha256 = '';
  let sizeBytes = 0;

  function readBinaryMeta() {
    if (!existsSync(resolvedBin)) return;
    try {
      sizeBytes = statSync(resolvedBin).size;
      sha256 = createHash('sha256').update(readFileSync(resolvedBin)).digest('hex');
    } catch {
      /* 读取二进制元信息失败不影响调用 */
    }
  }
  readBinaryMeta();

  function available() {
    return existsSync(resolvedBin);
  }

  function record(command, ms, ok) {
    const at = new Date().toISOString();
    counters.calls += 1;
    counters.lastCommand = command;
    counters.lastMs = Math.round(ms * 100) / 100;
    counters.lastAt = at;
    counters.totalMs = Math.round((counters.totalMs + ms) * 100) / 100;
    counters.commandCounts[command] = (counters.commandCounts[command] || 0) + 1;
    if (!ok) counters.errors += 1;
    recent.unshift({ command, ms: counters.lastMs, at, ok });
    if (recent.length > 30) recent.length = 30;
    if (typeof onCall === 'function') {
      try {
        onCall({ command, ms: counters.lastMs, ok, calls: counters.calls });
      } catch {
        /* 回调不影响主流程 */
      }
    }
  }

  /**
   * 调用 C 核心，返回原始 JSON（即使 ok:false 也返回，由上层按业务错误处理）。
   * 进程异常/输出不可解析时抛出 CoreError(503/500)。
   *
   * 注意：这里使用临时文件 + 继承文件描述符（stdio: [fdIn, fdOut, fdErr]）而不是管道。
   * 原因：部分受限环境（如 Windows 沙箱）会拦截子进程管道；文件描述符方式在普通桌面与
   * 受限环境下都稳定，且不经过 shell，避免命令行转义/中文编码问题。
   */
  function invokeRaw(command, payload, { timeout = timeoutMs, maxOutputBytes = maxBuffer } = {}) {
    if (!available()) {
      counters.errors += 1;
      throw new CoreError(
        `C 核心未找到：${relPath(resolvedBin)}。请先在项目根运行 core\\build.bat 编译 C 核心。`,
        503,
        'CORE_UNAVAILABLE'
      );
    }
    const workDir = mkdtempSync(path.join(tmpdir(), `score-core-${process.pid}-`));
    const inFile = path.join(workDir, 'request.json');
    const outFile = path.join(workDir, 'response.json');
    const errFile = path.join(workDir, 'stderr.txt');
    let inFd = -1;
    let outFd = -1;
    let errFd = -1;
    let result = null;
    let stdout = '';
    let stderr = '';
    const started = process.hrtime.bigint();
    try {
      writeFileSync(inFile, payload === undefined ? '' : JSON.stringify(payload), 'utf8');
      inFd = openSync(inFile, 'r');
      outFd = openSync(outFile, 'w');
      errFd = openSync(errFile, 'w');
      result = spawnSync(resolvedBin, [command], {
        stdio: [inFd, outFd, errFd],
        timeout,
        windowsHide: true,
      });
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
    }
    try {
      if (existsSync(outFile)) stdout = readFileSync(outFile, 'utf8');
      if (existsSync(errFile)) stderr = readFileSync(errFile, 'utf8');
    } finally {
      try {
        rmSync(workDir, { recursive: true, force: true });
      } catch {
        /* 清理失败不影响结果 */
      }
    }
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (result?.error) {
      record(command, ms, false);
      const isTimeout = result.error.code === 'ETIMEDOUT';
      throw new CoreError(
        isTimeout
          ? `C 核心调用超时（${command}，${timeout}ms）`
          : `C 核心进程调用失败（${command}）：${result.error.message}`,
        500
      );
    }
    if (Buffer.byteLength(stdout, 'utf8') > maxOutputBytes) {
      record(command, ms, false);
      throw new CoreError(`C 核心输出过大（${command}）：超过 ${maxOutputBytes} 字节`, 500);
    }
    stdout = stdout.replace(/^\uFEFF/, '').trim();
    if (!stdout) {
      record(command, ms, false);
      const errText = stderr.trim().slice(0, 500);
      throw new CoreError(`C 核心无输出（${command}）${errText ? `：${errText}` : ''}`, 500);
    }
    let parsed;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      record(command, ms, false);
      throw new CoreError(`C 核心返回非法 JSON（${command}）：${stdout.slice(0, 240)}`, 500);
    }
    const ok = parsed?.ok !== false && result?.status === 0;
    record(command, ms, ok);
    if (parsed && typeof parsed === 'object') {
      parsed.__coreMs = Math.round(ms * 100) / 100;
    }
    return parsed;
  }

  function ensureOk(command, response) {
    if (response && response.ok !== false) return response;
    const status = Number.isInteger(response?.status) ? response.status : 400;
    throw new CoreError(response?.message || `C 核心拒绝了 ${command} 请求`, status, response?.code || 'CORE_REJECTED');
  }

  function boot() {
    bootError = null;
    bootInfo = null;
    if (!available()) {
      bootError = new CoreError(
        `C 核心未找到：${relPath(resolvedBin)}。请先在项目根运行 core\\build.bat 编译 C 核心。`,
        503,
        'CORE_UNAVAILABLE'
      );
      bootInfo = { ok: false, available: false, error: bootError.message, binary: relPath(resolvedBin) };
      return bootInfo;
    }
    try {
      const res = invokeRaw('info', undefined);
      if (res?.ok === false) throw new CoreError(res.message || 'C 核心 info 失败', 500);
      bootInfo = res;
      bootInfo.available = true;
      bootInfo.binary = relPath(resolvedBin);
      bootInfo.sha256 = sha256;
      bootInfo.sizeBytes = sizeBytes;
      bootInfo.calls = counters.calls;
      return bootInfo;
    } catch (err) {
      bootError = err;
      bootInfo = {
        ok: false,
        available: false,
        error: err.message,
        binary: relPath(resolvedBin),
        sha256,
        sizeBytes,
      };
      return bootInfo;
    }
  }

  function info() {
    if (!available()) {
      return {
        ok: true,
        available: false,
        name: 'score-core',
        version: '',
        language: 'C11',
        binary: relPath(resolvedBin),
        error: bootError?.message || `C 核心未找到：${relPath(resolvedBin)}`,
        calls: counters.calls,
        errors: counters.errors,
        recent: recent.slice(0, 12),
      };
    }
    let live;
    try {
      live = invokeRaw('info', undefined);
      if (live?.ok === false) throw new CoreError(live.message || 'C 核心 info 失败', 500);
    } catch (err) {
      return {
        ok: true,
        available: false,
        name: 'score-core',
        version: '',
        language: 'C11',
        binary: relPath(resolvedBin),
        error: err.message,
        calls: counters.calls,
        errors: counters.errors,
        recent: recent.slice(0, 12),
      };
    }
    return {
      ...live,
      available: true,
      binary: relPath(resolvedBin),
      source: 'core/src',
      sha256,
      sizeBytes,
      calls: counters.calls,
      errors: counters.errors,
      totalMs: counters.totalMs,
      lastCommand: counters.lastCommand,
      lastMs: counters.lastMs,
      lastAt: counters.lastAt,
      startedAt,
      commandCounts: { ...counters.commandCounts },
      recent: recent.slice(0, 12),
    };
  }

  function selftest() {
    const res = invokeRaw('selftest', undefined, { timeout: Math.max(timeoutMs, 30000) });
    ensureOk('selftest', res);
    return { ...res, calls: counters.calls };
  }

  function compute(payload) {
    const res = invokeRaw('compute', payload);
    return ensureOk('compute', res);
  }

  function mutate(op, payload, snapshot, targetId = 0) {
    const res = invokeRaw('mutate', { op, targetId, payload, snapshot });
    return ensureOk('mutate', res);
  }

  function csvStudents(csv) {
    const res = invokeRaw('csv.students', { csv });
    return ensureOk('csv.students', res);
  }

  function csvScores(payload) {
    const res = invokeRaw('csv.scores', payload);
    return ensureOk('csv.scores', res);
  }

  function csvExport(headers, rows) {
    const res = invokeRaw('csv.export', { headers, rows, bom: true });
    ensureOk('csv.export', res);
    return res.csv;
  }

  return {
    binPath: resolvedBin,
    available,
    boot,
    info,
    selftest,
    compute,
    mutate,
    csvStudents,
    csvScores,
    csvExport,
    get counters() {
      return { ...counters, commandCounts: { ...counters.commandCounts } };
    },
    get bootInfo() {
      return bootInfo;
    },
    get bootError() {
      return bootError;
    },
    get sha256() {
      return sha256;
    },
    get sizeBytes() {
      return sizeBytes;
    },
    header() {
      if (bootInfo?.available) {
        return `score-core/${bootInfo.version || '1.0.0'} (${bootInfo.language || 'C11'})`;
      }
      return 'unavailable';
    },
  };
}
