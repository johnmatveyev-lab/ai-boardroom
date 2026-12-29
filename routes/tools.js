/**
 * tools.js — Hardened sandboxed tool bridge for workspace actions.
 *
 * Security invariants:
 * - Route itself is gated behind requireLocalToolsEnabled (opt-in + auth)
 * - Segment-level sensitive path denylist (.env*, .git, node_modules, keys) + realpath symlink check
 * - Strict read-only binary allowlist (no interpreters like node/python/npm)
 * - Strict write jail limited to uploads/, obsidian_vault/, workspace_out/
 */

import { Router } from 'express';
import path from 'path';
import fs from 'fs/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';

const router = Router();
const execFileAsync = promisify(execFile);
const BASE_WORKSPACE = path.resolve(process.cwd());
const WRITE_ROOTS = [
  path.resolve(BASE_WORKSPACE, 'uploads'),
  path.resolve(BASE_WORKSPACE, 'obsidian_vault'),
  path.resolve(BASE_WORKSPACE, 'workspace_out'),
];

// Read-only diagnostic binaries only — no code interpreters (node, python, npm, sh)
const ALLOWED_BINARIES = new Set(['ls', 'pwd', 'echo', 'cat', 'head', 'tail', 'wc', 'date', 'git']);
const ALLOWED_GIT_SUBCOMMANDS = new Set(['status', 'log', 'branch']);

const SENSITIVE_SEGMENTS = new Set(['.git', 'node_modules', '.ssh', '.gnupg', '.vercel']);

export function isSensitivePath(targetPath) {
  const rel = path.relative(BASE_WORKSPACE, targetPath);
  const segments = rel.split(path.sep).filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (SENSITIVE_SEGMENTS.has(lower)) return true;
    if (lower.startsWith('.env')) return true;
    if (/\.(pem|key|p12|pfx|jks)$/.test(lower) || lower === 'id_rsa' || lower === 'id_ed25519') {
      return true;
    }
  }
  return false;
}

export async function ensureInsideWorkspace(targetPath, { mustExist = false } = {}) {
  const resolvedBase = path.resolve(BASE_WORKSPACE);
  if (typeof targetPath !== 'string' || !targetPath || targetPath.includes('\0')) {
    throw new Error('Security Exception: Invalid path');
  }
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Security Exception: Path escapes workspace');
  }
  if (isSensitivePath(resolvedTarget)) {
    throw new Error('Security Exception: Access to sensitive path blocked');
  }
  try {
    const realBase = await fs.realpath(resolvedBase);
    const realTarget = await fs.realpath(resolvedTarget);
    if (realTarget !== realBase && !realTarget.startsWith(realBase + path.sep)) {
      throw new Error('Security Exception: Symlink escapes workspace');
    }
    if (isSensitivePath(realTarget)) {
      throw new Error('Security Exception: Symlink resolves to sensitive path');
    }
    return realTarget;
  } catch (err) {
    if (mustExist || err.message?.startsWith('Security Exception:')) throw err;
    // Target does not exist yet (for write_file) — verify nearest existing parent dir
    const parent = path.dirname(resolvedTarget);
    try {
      const realBase = await fs.realpath(resolvedBase);
      const realParent = await fs.realpath(parent);
      if (realParent !== realBase && !realParent.startsWith(realBase + path.sep)) {
        throw new Error('Security Exception: Parent symlink escapes workspace');
      }
    } catch (parentErr) {
      if (parentErr.message?.startsWith('Security Exception:')) throw parentErr;
    }
    return resolvedTarget;
  }
}

export function parseSafeCommand(command) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new Error('Command is required');
  }
  if (command.length > 240) {
    throw new Error('Security Exception: Command too long');
  }
  if (/[;&|`$<>\\\n\r'"(){}]/.test(command)) {
    throw new Error('Security Exception: Shell metacharacters are not allowed');
  }
  const parts = command.trim().split(/\s+/);
  const bin = parts[0];
  if (!ALLOWED_BINARIES.has(bin)) {
    throw new Error(`Security Exception: Binary not allowlisted: ${bin}`);
  }
  if (bin === 'git') {
    const sub = parts[1];
    if (!sub || !ALLOWED_GIT_SUBCOMMANDS.has(sub)) {
      throw new Error(`Security Exception: Git subcommand not allowlisted: ${sub || '(none)'}`);
    }
    // Disallow git config overrides or output file flags
    for (const arg of parts.slice(2)) {
      if (/^(--output|--exec|-c$|--git-dir|--work-tree)/i.test(arg)) {
        throw new Error(`Security Exception: Disallowed git flag: ${arg}`);
      }
    }
  }
  for (const arg of parts.slice(1)) {
    if (arg.includes('..')) {
      throw new Error('Security Exception: Path traversal blocked');
    }
    if (arg.startsWith('/')) {
      throw new Error('Security Exception: Absolute paths blocked');
    }
    if (!arg.startsWith('-')) {
      const candidate = path.resolve(BASE_WORKSPACE, arg);
      if (isSensitivePath(candidate)) {
        throw new Error('Security Exception: Sensitive path argument blocked');
      }
    }
  }
  return parts;
}

router.post('/execute', async (req, res) => {
  const { name, args, callId } = req.body || {};

  if (!name || !args || typeof args !== 'object') {
    return res.status(400).json({ error: 'Missing name or args for tool execution' });
  }

  try {
    let result = null;

    if (name === 'execute_cli_command') {
      const parts = parseSafeCommand(args.command);
      const [bin, ...argv] = parts;
      const { stdout, stderr } = await execFileAsync(bin, argv, {
        cwd: BASE_WORKSPACE,
        timeout: 8000,
        maxBuffer: 1024 * 1024,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG },
      });
      result = { stdout: String(stdout).slice(0, 16000), stderr: String(stderr).slice(0, 4000) };
    } else if (name === 'read_file') {
      const { filePath } = args;
      if (!filePath || typeof filePath !== 'string') throw new Error('filePath must be a string');
      const targetPath = await ensureInsideWorkspace(path.resolve(BASE_WORKSPACE, filePath), { mustExist: true });
      const content = await fs.readFile(targetPath, 'utf-8');
      result = { content: content.slice(0, 64000) };
    } else if (name === 'write_file') {
      const { filePath, content } = args;
      if (!filePath || typeof filePath !== 'string') throw new Error('filePath must be a string');
      if (typeof content !== 'string') throw new Error('content must be a string');
      const targetPath = await ensureInsideWorkspace(path.resolve(BASE_WORKSPACE, filePath));
      const allowedWrite = WRITE_ROOTS.some(
        (root) => targetPath === root || targetPath.startsWith(root + path.sep)
      );
      if (!allowedWrite) {
        throw new Error('Security Exception: Writes limited to uploads/, obsidian_vault/, workspace_out/');
      }
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, content, 'utf-8');
      result = { success: true, message: `File written successfully at ${filePath}` };
    } else {
      throw new Error(`Unknown tool specified: ${name}`);
    }

    res.json({ name, id: callId, result });
  } catch (error) {
    console.error('[Tool Bridge] Execution failed:', error.message);
    const status = error.message?.startsWith('Security Exception:') ? 403 : 400;
    res.status(status).json({ name, id: callId, error: error.message || 'Execution error' });
  }
});

export default router;
