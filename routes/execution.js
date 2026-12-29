/**
 * execution.js — Code Execution API (gated by requireCodeExecEnabled + requireAuth)
 */

import { Router } from 'express';
import { executeJavaScript, executePython, executeShell, clampTimeout, ExecutionContext } from '../utils/code_executor.js';
import { logSystemEvent } from '../utils/vault.js';

const router = Router();
const contexts = new Map();
const MAX_CONTEXTS = 100;

const SHELL_ALLOW = [
  /^node\s+--version$/,
  /^npm\s+--version$/,
  /^python3?\s+--version$/,
  /^ls(\s+-[alA]+)?(\s+\.?[\w./-]*)?$/,
  /^pwd$/,
  /^date$/,
  /^echo\s+[\w\s./_-]+$/,
  /^git\s+(status|branch)(\s+--short|\s+-sb|\s+-a)?$/,
  /^git\s+log(\s+-[n0-9]+|\s+--oneline)*$/,
  /^git\s+diff\s+--stat$/,
];

function getContext(sessionId = 'default') {
  const key = String(sessionId || 'default').slice(0, 64);
  if (!contexts.has(key)) {
    contexts.set(key, new ExecutionContext(key));
    if (contexts.size > MAX_CONTEXTS) {
      const oldest = contexts.keys().next().value;
      contexts.delete(oldest);
    }
  }
  return contexts.get(key);
}

export function isShellAllowed(command) {
  if (typeof command !== 'string') return false;
  const c = command.trim();
  if (!c || c.length > 200) return false;
  if (/[;&|`$<>\\\n\r'"(){}]/.test(c)) return false;
  if (c.includes('..') || /\.env|\.git\b/i.test(c)) return false;
  return SHELL_ALLOW.some((re) => re.test(c));
}

router.post('/javascript', async (req, res) => {
  try {
    const { code, sessionId = 'default', timeout = 5000 } = req.body || {};
    if (!code || typeof code !== 'string') {
      return res.status(400).json({ error: 'Code is required' });
    }
    if (code.length > 50_000) {
      return res.status(400).json({ error: 'Code too large' });
    }

    const context = getContext(sessionId);
    const result = await executeJavaScript(code, { timeout: clampTimeout(timeout) });
    context.recordExecution('javascript', code, result);
    try {
      await logSystemEvent('coder', 'CODE_EXECUTED', `JavaScript: ${result.success ? 'ok' : 'fail'} ${result.duration}ms`);
    } catch { /* ignore */ }

    res.json({
      success: result.success,
      output: result.output,
      error: result.error,
      exitCode: result.exitCode,
      duration: result.duration,
      language: 'javascript',
    });
  } catch (err) {
    console.error('[EXECUTION ERROR]', err.message);
    res.status(500).json({ error: 'Execution failed' });
  }
});

router.post('/python', async (req, res) => {
  try {
    const { code, sessionId = 'default', timeout = 5000 } = req.body || {};
    if (!code || typeof code !== 'string') {
      return res.status(400).json({ error: 'Code is required' });
    }
    if (code.length > 50_000) {
      return res.status(400).json({ error: 'Code too large' });
    }

    const context = getContext(sessionId);
    const result = await executePython(code, { timeout: clampTimeout(timeout) });
    context.recordExecution('python', code, result);
    try {
      await logSystemEvent('coder', 'CODE_EXECUTED', `Python: ${result.success ? 'ok' : 'fail'} ${result.duration}ms`);
    } catch { /* ignore */ }

    res.json({
      success: result.success,
      output: result.output,
      error: result.error,
      exitCode: result.exitCode,
      duration: result.duration,
      language: 'python',
    });
  } catch (err) {
    console.error('[EXECUTION ERROR]', err.message);
    res.status(500).json({ error: 'Execution failed' });
  }
});

router.post('/shell', async (req, res) => {
  try {
    const { command, sessionId = 'default', timeout = 5000 } = req.body || {};
    if (!command || typeof command !== 'string') {
      return res.status(400).json({ error: 'Command is required' });
    }

    if (!isShellAllowed(command)) {
      try {
        await logSystemEvent('security', 'COMMAND_BLOCKED', `Blocked shell: ${command.slice(0, 120)}`);
      } catch { /* ignore */ }
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Command not on the allowlist. Only safe read-only diagnostics are permitted.',
      });
    }

    const context = getContext(sessionId);
    const result = await executeShell(command, { timeout: clampTimeout(timeout) });
    context.recordExecution('shell', command, result);
    try {
      await logSystemEvent('devops', 'COMMAND_EXECUTED', `Shell: ${result.success ? 'ok' : 'fail'} ${result.duration}ms`);
    } catch { /* ignore */ }

    res.json({
      success: result.success,
      output: result.output,
      error: result.error,
      exitCode: result.exitCode,
      duration: result.duration,
      language: 'shell',
    });
  } catch (err) {
    console.error('[EXECUTION ERROR]', err.message);
    res.status(500).json({ error: 'Execution failed' });
  }
});

router.get('/status', (req, res) => {
  const { sessionId = 'default' } = req.query;
  const context = getContext(sessionId);
  res.json({
    summary: context.getSummary(),
    recentExecutions: context.executions.slice(-10),
  });
});

export default router;
