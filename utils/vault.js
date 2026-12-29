/**
 * vault.js — Serverless-Safe Obsidian Memory Vault Interface (v3.0)
 *
 * - Automatically detects read-only filesystems (e.g. Vercel /var/task) and seeds
 *   a writable working copy in os.tmpdir()/ai-boardroom-vault so writes never crash with EROFS.
 * - Strict path containment preventing traversal / null bytes.
 * - Provides structured session archive parsing (`listSessions`).
 */

import fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import path from 'path';
import os from 'os';
import dotenv from 'dotenv';
import { env } from './env.js';

dotenv.config({ quiet: true });

const IS_VERCEL = process.env.VERCEL === '1' || !!process.env.VERCEL_ENV;
const SEED_VAULT_PATH = path.resolve(process.cwd(), 'obsidian_vault');
const TMP_VAULT_PATH = path.join(os.tmpdir(), 'ai-boardroom-vault');
const TMP_UPLOAD_PATH = path.join(os.tmpdir(), 'ai-boardroom-uploads');

let resolvedVaultPath = null;
let ephemeralMode = false;
let initPromise = null;

async function isDirWritable(dirPath) {
  try {
    await fs.mkdir(dirPath, { recursive: true });
    await fs.access(dirPath, fsConstants.W_OK);
    const probe = path.join(dirPath, `.write-probe-${process.pid}-${Date.now()}`);
    await fs.writeFile(probe, 'ok', 'utf-8');
    await fs.unlink(probe);
    return true;
  } catch {
    return false;
  }
}

async function copySeedIfMissing(srcDir, dstDir) {
  try {
    await fs.mkdir(dstDir, { recursive: true });
    const entries = await fs.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const src = path.join(srcDir, entry.name);
      const dst = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        await copySeedIfMissing(src, dst);
      } else if (entry.isFile()) {
        try {
          await fs.access(dst);
        } catch {
          await fs.copyFile(src, dst);
        }
      }
    }
  } catch {
    /* ignore missing seed */
  }
}

export async function ensureVaultReady() {
  if (resolvedVaultPath) return resolvedVaultPath;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const configured = path.resolve(env('OBSIDIAN_VAULT_PATH', './obsidian_vault'));
    if (!IS_VERCEL && (await isDirWritable(configured))) {
      resolvedVaultPath = configured;
      ephemeralMode = false;
      return resolvedVaultPath;
    }

    // On Vercel or read-only deployment bundles, check if configured path is already writable (e.g. /tmp/...)
    if (await isDirWritable(configured)) {
      resolvedVaultPath = configured;
      ephemeralMode = configured.startsWith(os.tmpdir());
      return resolvedVaultPath;
    }

    // Fall back to writable /tmp vault seeded from the bundled obsidian_vault/
    await copySeedIfMissing(SEED_VAULT_PATH, TMP_VAULT_PATH);
    resolvedVaultPath = TMP_VAULT_PATH;
    ephemeralMode = true;
    return resolvedVaultPath;
  })();

  return initPromise;
}

export async function ensureUploadDir() {
  const localUploads = path.resolve(process.cwd(), 'uploads');
  if (!IS_VERCEL && (await isDirWritable(localUploads))) {
    return localUploads;
  }
  await fs.mkdir(TMP_UPLOAD_PATH, { recursive: true });
  return TMP_UPLOAD_PATH;
}

export function isEphemeralVault() {
  return ephemeralMode;
}

export async function getVaultPath() {
  return ensureVaultReady();
}

async function safeJoin(relPath) {
  if (!relPath || typeof relPath !== 'string') throw new Error('Invalid vault path');
  if (relPath.includes('\0')) throw new Error('Invalid vault path');
  const root = await ensureVaultReady();
  const full = path.resolve(root, relPath);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Path escapes vault');
  }
  return full;
}

export async function readVault(filePath) {
  const fullPath = await safeJoin(filePath);
  try {
    return await fs.readFile(fullPath, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`Vault file not found: ${filePath}`);
    }
    throw err;
  }
}

export async function writeVault(filePath, content) {
  const fullPath = await safeJoin(filePath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content, 'utf-8');
}

export async function appendVault(filePath, content) {
  const fullPath = await safeJoin(filePath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.appendFile(fullPath, '\n' + content, 'utf-8');
}

export async function listVault(subDir = '') {
  const fullPath = subDir ? await safeJoin(subDir) : await ensureVaultReady();
  try {
    await fs.mkdir(fullPath, { recursive: true });
    const entries = await fs.readdir(fullPath, { withFileTypes: true, recursive: true });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith('.md'))
      .map((e) => {
        const parent = e.parentPath || e.path || fullPath;
        return path.join(subDir, path.relative(fullPath, path.join(parent, e.name))).replace(/\\/g, '/');
      });
  } catch {
    return [];
  }
}

/**
 * List saved Board Sessions from sessions/*.md with parsed headers and decision packets.
 */
export async function listSessions(limit = 30) {
  const files = await listVault('sessions');
  const sessions = [];

  for (const relPath of files) {
    try {
      const content = await readVault(relPath);
      const idMatch = content.match(/^id:\s*`([^`]+)`/m);
      const titleMatch = content.match(/^#\s+Board session\s+[—-]\s+(.+)$/m);
      const dirMatch = content.match(/##\s+Directive\s*\n+([\s\S]*?)(?=\n##\s+|$)/);
      const seatsMatch = content.match(/##\s+Seats:\s*(.+)$/m);
      const decMatch = content.match(/\*\*Decision:\*\*\s*(.+)$/m);
      const jsonMatch = content.match(/<!--\s*PACKET_JSON:([\s\S]*?)-->/);

      let packet = null;
      if (jsonMatch) {
        try {
          packet = JSON.parse(jsonMatch[1].trim());
        } catch {
          /* ignore */
        }
      }

      const full = await safeJoin(relPath);
      const st = await fs.stat(full).catch(() => null);

      sessions.push({
        id: idMatch?.[1] || path.basename(relPath, '.md'),
        path: relPath,
        timestamp: titleMatch?.[1]?.trim() || (st ? st.mtime.toISOString() : ''),
        mtimeMs: st ? st.mtimeMs : 0,
        directive: (dirMatch?.[1] || '').trim(),
        decision: packet?.decision || decMatch?.[1]?.trim() || '',
        seats: seatsMatch?.[1]?.split(',').map((s) => s.trim()).filter(Boolean) || [],
        packet,
      });
    } catch {
      /* skip malformed session file */
    }
  }

  return sessions.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

export async function logSystemEvent(agent, action, description) {
  try {
    const timestamp = new Date().toISOString();
    const entry = `\n[${timestamp}] [${String(agent).toUpperCase()}] [${action}] — ${description}`;
    await appendVault('00_system_logs.md', entry);
  } catch (err) {
    console.warn('[Vault] logSystemEvent failed:', err.message);
  }
}

export default {
  ensureVaultReady,
  ensureUploadDir,
  getVaultPath,
  isEphemeralVault,
  readVault,
  writeVault,
  appendVault,
  listVault,
  listSessions,
  logSystemEvent,
};
