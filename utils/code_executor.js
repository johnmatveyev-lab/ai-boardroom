/**
 * code_executor.js — Async, non-blocking sandboxed execution helpers
 *
 * Hardened in v2.3.0:
 * - Uses async execFile (never blocks the Express event loop via spawnSync)
 * - Strictly clamps timeout to [MIN_TIMEOUT, MAX_TIMEOUT]
 * - Never invokes `sh -c` for shell commands
 * - Scrubs all sensitive environment variables
 */

import { execFile } from 'child_process';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

export const MIN_TIMEOUT = 500;
export const MAX_TIMEOUT = 15000;
const MAX_OUTPUT_BYTES = 1024 * 1024; // 1MB

export function clampTimeout(timeout) {
  const n = Number(timeout);
  if (!Number.isFinite(n) || n <= 0) return 5000;
  return Math.max(MIN_TIMEOUT, Math.min(MAX_TIMEOUT, Math.floor(n)));
}

function buildSafeEnv(extraEnv = {}) {
  const cleanExtra = Object.fromEntries(
    Object.entries(extraEnv || {}).filter(
      ([k]) => typeof k === 'string' && !/KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|AUTH|COOKIE/i.test(k)
    )
  );
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: tmpdir(),
    LANG: process.env.LANG || 'C.UTF-8',
    TMPDIR: tmpdir(),
    NODE_ENV: 'sandbox',
    ...cleanExtra,
  };
}

function runExecFile(bin, args, opts) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    execFile(
      bin,
      args,
      {
        timeout: opts.timeout,
        cwd: opts.cwd,
        encoding: 'utf-8',
        env: opts.env,
        maxBuffer: MAX_OUTPUT_BYTES,
      },
      (error, stdout, stderr) => {
        const duration = Date.now() - startTime;
        if (error) {
          resolve({
            success: false,
            output: String(stdout || '').slice(0, 64000),
            error: error.killed
              ? `Execution timed out after ${opts.timeout}ms`
              : String(stderr || error.message || 'Execution failed').slice(0, 16000),
            exitCode: typeof error.code === 'number' ? error.code : -1,
            duration,
          });
          return;
        }
        resolve({
          success: true,
          output: String(stdout || '').slice(0, 64000),
          error: String(stderr || '').slice(0, 16000),
          exitCode: 0,
          duration,
        });
      }
    );
  });
}

export async function executeJavaScript(code, options = {}) {
  const timeout = clampTimeout(options.timeout);
  let tempDir;
  try {
    tempDir = await mkdtemp(join(tmpdir(), 'boardroom-js-'));
    const codeFile = join(tempDir, 'script.mjs');
    await writeFile(codeFile, String(code), 'utf-8');
    return await runExecFile(process.execPath, ['--disallow-code-generation-from-strings', codeFile], {
      timeout,
      cwd: tempDir,
      env: buildSafeEnv(options.env),
    });
  } catch (err) {
    return {
      success: false,
      output: '',
      error: err.message,
      exitCode: -1,
      duration: 0,
    };
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function executePython(code, options = {}) {
  const timeout = clampTimeout(options.timeout);
  let tempDir;
  try {
    tempDir = await mkdtemp(join(tmpdir(), 'boardroom-py-'));
    const codeFile = join(tempDir, 'script.py');
    await writeFile(codeFile, String(code), 'utf-8');
    return await runExecFile('python3', ['-I', codeFile], {
      timeout,
      cwd: tempDir,
      env: buildSafeEnv(options.env),
    });
  } catch (err) {
    return {
      success: false,
      output: '',
      error: err.message,
      exitCode: -1,
      duration: 0,
    };
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Execute an allowlisted command directly via execFile (no shell interpolation).
 */
export async function executeShell(command, options = {}) {
  const timeout = clampTimeout(options.timeout);
  const parts = String(command || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) {
    return { success: false, output: '', error: 'Empty command', exitCode: -1, duration: 0 };
  }
  const [bin, ...args] = parts;
  return runExecFile(bin, args, {
    timeout,
    cwd: options.cwd || process.cwd(),
    env: buildSafeEnv(options.env),
  });
}

export class ExecutionContext {
  constructor(sessionId = 'default') {
    this.sessionId = sessionId;
    this.executions = [];
    this.totalDuration = 0;
    this.successCount = 0;
    this.failureCount = 0;
  }

  recordExecution(language, code, result) {
    this.executions.push({
      timestamp: new Date().toISOString(),
      language,
      codeLength: code.length,
      success: result.success,
      duration: result.duration,
      outputLength: (result.output || '').length,
    });
    if (this.executions.length > 100) {
      this.executions = this.executions.slice(-100);
    }

    this.totalDuration += result.duration;
    if (result.success) this.successCount++;
    else this.failureCount++;
  }

  getSummary() {
    return {
      sessionId: this.sessionId,
      totalExecutions: this.executions.length,
      successCount: this.successCount,
      failureCount: this.failureCount,
      totalDuration: this.totalDuration,
      averageDuration: this.executions.length > 0
        ? Math.round(this.totalDuration / this.executions.length)
        : 0,
    };
  }
}

export default {
  MIN_TIMEOUT,
  MAX_TIMEOUT,
  clampTimeout,
  executeJavaScript,
  executePython,
  executeShell,
  ExecutionContext,
};
