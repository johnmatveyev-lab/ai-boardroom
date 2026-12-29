/**
 * auth.js — Write-path protection, feature gates, and constant-time API key auth
 *
 * - Reads env dynamically so tests and runtime config stay accurate.
 * - Never accepts API keys from URL query strings.
 * - Dangerous local tool / code execution routes fail closed unless explicitly opted in.
 */

import crypto from 'crypto';
import { env, envBool } from './env.js';

function getApiKey() {
  return env('BOARDROOM_API_KEY') || '';
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function extractProvidedKey(req) {
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  return null;
}

export function authEnabled() {
  return !!getApiKey();
}

export function localToolsEnabled() {
  return envBool('ENABLE_LOCAL_TOOLS', false);
}

export function codeExecutionEnabled() {
  return envBool('ENABLE_CODE_EXECUTION', false);
}

export function requireAuth(req, res, next) {
  const apiKey = getApiKey();
  if (!apiKey) {
    req.boardroomAuth = { mode: 'open', ok: true };
    return next();
  }
  const provided = extractProvidedKey(req);
  if (!provided || !safeEqual(provided, apiKey)) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Send X-API-Key header (or Authorization: Bearer) matching BOARDROOM_API_KEY.',
    });
  }
  req.boardroomAuth = { mode: 'keyed', ok: true };
  return next();
}

/**
 * Protects state-mutating endpoints (vault write, canvas save, uploads, voice tools).
 * - When BOARDROOM_API_KEY is configured, enforces constant-time key verification.
 * - When REQUIRE_AUTH_WRITES=1 and no key is configured, fails closed (503).
 */
export function requireWriteAuth(req, res, next) {
  const apiKey = getApiKey();
  if (apiKey) {
    return requireAuth(req, res, next);
  }
  if (envBool('REQUIRE_AUTH_WRITES', false)) {
    return res.status(503).json({
      error: 'Write auth misconfigured',
      message: 'REQUIRE_AUTH_WRITES is enabled but BOARDROOM_API_KEY is not set.',
    });
  }
  req.boardroomAuth = { mode: 'open', ok: true };
  return next();
}

/** Fail-closed gate for /api/tools/* (opt-in via ENABLE_LOCAL_TOOLS=true). */
export function requireLocalToolsEnabled(req, res, next) {
  if (!localToolsEnabled()) {
    return res.status(503).json({
      error: 'Tool bridge disabled',
      message: 'Set ENABLE_LOCAL_TOOLS=true (and BOARDROOM_API_KEY in production) to enable local workspace tools.',
    });
  }
  const isProd = env('NODE_ENV') === 'production' || env('VERCEL') === '1';
  if (isProd && !getApiKey()) {
    return res.status(503).json({
      error: 'Tool bridge requires BOARDROOM_API_KEY in production',
    });
  }
  return requireAuth(req, res, next);
}

/** Fail-closed gate for /api/execution/* (opt-in via ENABLE_CODE_EXECUTION=true). */
export function requireCodeExecEnabled(req, res, next) {
  if (!codeExecutionEnabled()) {
    return res.status(503).json({
      error: 'Code execution disabled',
      message: 'Set ENABLE_CODE_EXECUTION=true (and BOARDROOM_API_KEY in production) to enable code execution.',
    });
  }
  const isProd = env('NODE_ENV') === 'production' || env('VERCEL') === '1';
  if (isProd && !getApiKey()) {
    return res.status(503).json({
      error: 'Code execution requires BOARDROOM_API_KEY in production',
    });
  }
  return requireAuth(req, res, next);
}

export default {
  requireAuth,
  requireWriteAuth,
  requireLocalToolsEnabled,
  requireCodeExecEnabled,
  authEnabled,
  localToolsEnabled,
  codeExecutionEnabled,
};
