import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { extractClientKeys } from '../utils/client_keys.js';
import { authEnabled, localToolsEnabled, codeExecutionEnabled } from '../utils/auth.js';
import { buildAttemptPlan } from '../utils/llm_router.js';
import { isSensitivePath, parseSafeCommand, ensureInsideWorkspace } from '../routes/tools.js';
import { isShellAllowed } from '../routes/execution.js';
import { clampTimeout, MIN_TIMEOUT, MAX_TIMEOUT } from '../utils/code_executor.js';

const ROOT = path.resolve(process.cwd());

test('extractClientKeys parses base64 header', () => {
  const keys = { nvidia: 'nv-test' };
  const hdr = Buffer.from(JSON.stringify(keys)).toString('base64');
  const req = { headers: { 'x-provider-keys': hdr }, body: {} };
  assert.equal(extractClientKeys(req).nvidia, 'nv-test');
});

test('extractClientKeys empty on garbage', () => {
  const req = { headers: { 'x-provider-keys': '!!!' }, body: {} };
  assert.deepEqual(extractClientKeys(req), {});
});

test('buildAttemptPlan prefers role model', () => {
  const plan = buildAttemptPlan({
    role: 'coder',
    roleModels: { coder: { provider: 'openai', model: 'gpt-4o-mini' } },
    clientKeys: { openai: 'sk', nvidia: 'nv' },
  });
  assert.ok(plan.length);
  assert.equal(plan[0].provider, 'openai');
});

test('auth & execution gates are booleans and default closed', () => {
  assert.equal(typeof authEnabled(), 'boolean');
  assert.equal(localToolsEnabled(), false);
  assert.equal(codeExecutionEnabled(), false);
});

test('isSensitivePath blocks .git, .env, node_modules, private keys', () => {
  assert.equal(isSensitivePath(path.join(ROOT, '.git', 'config')), true);
  assert.equal(isSensitivePath(path.join(ROOT, '.env')), true);
  assert.equal(isSensitivePath(path.join(ROOT, '.env.local')), true);
  assert.equal(isSensitivePath(path.join(ROOT, 'node_modules', 'express', 'package.json')), true);
  assert.equal(isSensitivePath(path.join(ROOT, 'certs', 'server.key')), true);
  assert.equal(isSensitivePath(path.join(ROOT, 'README.md')), false);
});

test('ensureInsideWorkspace blocks traversal and sensitive paths', async () => {
  await assert.rejects(() => ensureInsideWorkspace(path.resolve(ROOT, '../etc/passwd')), /escapes workspace/);
  await assert.rejects(() => ensureInsideWorkspace(path.resolve(ROOT, '.git/config')), /sensitive path/);
  await assert.rejects(() => ensureInsideWorkspace(path.resolve(ROOT, '.env')), /sensitive path/);
  const ok = await ensureInsideWorkspace(path.resolve(ROOT, 'README.md'), { mustExist: true });
  assert.ok(ok.endsWith('README.md'));
});

test('parseSafeCommand blocks RCE interpreters, metacharacters, and sensitive args', () => {
  assert.throws(() => parseSafeCommand('node --version'), /not allowlisted/);
  assert.throws(() => parseSafeCommand('node -e console.log(1)'), /Shell metacharacters|not allowlisted/);
  assert.throws(() => parseSafeCommand('python3 -c import(os)'), /Shell metacharacters|not allowlisted/);
  assert.throws(() => parseSafeCommand('npm run start'), /not allowlisted/);
  assert.throws(() => parseSafeCommand('cat .git/config'), /Sensitive path/);
  assert.throws(() => parseSafeCommand('cat .env'), /Sensitive path/);
  assert.throws(() => parseSafeCommand('cat ../package.json'), /Path traversal/);
  assert.throws(() => parseSafeCommand('ls; id'), /Shell metacharacters/);
  assert.throws(() => parseSafeCommand('git diff --output=pwned'), /not allowlisted/);
  assert.throws(() => parseSafeCommand('git status -c core.pager=id'), /Disallowed git flag/);
  assert.deepEqual(parseSafeCommand('git status'), ['git', 'status']);
  assert.deepEqual(parseSafeCommand('pwd'), ['pwd']);
});

test('isShellAllowed blocks dangerous shell commands and allows read-only diagnostics', () => {
  assert.equal(isShellAllowed('rm -rf /'), false);
  assert.equal(isShellAllowed('git diff /etc/passwd /dev/null'), false);
  assert.equal(isShellAllowed('echo $(id)'), false);
  assert.equal(isShellAllowed('cat .env'), false);
  assert.equal(isShellAllowed('pwd'), true);
  assert.equal(isShellAllowed('git status --short'), true);
  assert.equal(isShellAllowed('node --version'), true);
});

test('clampTimeout enforces [MIN_TIMEOUT, MAX_TIMEOUT]', () => {
  assert.equal(clampTimeout(0), 5000);
  assert.equal(clampTimeout(-100), 5000);
  assert.equal(clampTimeout(50), MIN_TIMEOUT);
  assert.equal(clampTimeout(9999999), MAX_TIMEOUT);
  assert.equal(clampTimeout(3000), 3000);
});

test('classic frontend scripts load together without top-level identifier collisions', async () => {
  const html = await fs.readFile(path.join(ROOT, 'public', 'index.html'), 'utf-8');
  const scriptSrcs = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)]
    .map((m) => m[1])
    .filter((src) => src.startsWith('/js/'));
  assert.ok(scriptSrcs.length >= 4, 'Expected classic /js/*.js scripts in index.html');

  // Execute all classic scripts in one shared global context (same as browser window)
  const sandbox = {
    window: null,
    document: {
      readyState: 'loading',
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getElementById() { return null; },
      documentElement: { style: { setProperty() {} } },
    },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    crypto: { randomUUID: () => 'test-uuid' },
    structuredClone,
    CustomEvent: class CustomEvent {},
    Event: class Event {},
    URL,
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    unescape,
    encodeURIComponent,
    fetch: async () => ({ ok: false, json: async () => ({}) }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  for (const src of scriptSrcs) {
    const code = await fs.readFile(path.join(ROOT, 'public', src.slice(1)), 'utf-8');
    // Must not throw SyntaxError (e.g. duplicate `const ROLE_NAMES`)
    vm.runInContext(code, ctx, { filename: src });
  }

  // Verify HTML escaping actually encodes dangerous characters
  const escaped = sandbox.window.__boardroomUtils.escapeHtml('<script>alert("x&\'y")</script>');
  assert.equal(escaped, '&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;');
  assert.equal(sandbox.window.__boardroomUtils.escapeAttr('" onclick="alert(1)'), '&quot; onclick=&quot;alert(1)');

  // Verify rich markdown renderer neutralizes XSS while rendering tables, code blocks, lists & links
  const md = sandbox.window.__boardroomUtils.renderMarkdown(
    '# Title\n\n<img src=x onerror=alert(1)>\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconst x = "<tag>";\n```\n\n- [x] Done'
  );
  assert.equal(md.includes('<img'), false, 'Markdown renderer allowed raw <img> tag');
  assert.ok(md.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(md.includes('<table class="md-table">'));
  assert.ok(md.includes('&lt;tag&gt;'));
  assert.ok(md.includes('is-done'));
});

test('no frontend file contains identity-replacement escapeHtml bug', async () => {
  const jsDir = path.join(ROOT, 'public', 'js');
  const files = (await fs.readdir(jsDir)).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    const content = await fs.readFile(path.join(jsDir, f), 'utf-8');
    assert.equal(
      /\.replace\(\/<\/g,\s*'<'\)/.test(content),
      false,
      `${f} contains broken identity escapeHtml (.replace(/</g, '<'))`
    );
  }
});

test('SECURITY_AUDIT_REPORT.md contains no raw exposed API keys', async () => {
  const report = await fs.readFile(path.join(ROOT, 'SECURITY_AUDIT_REPORT.md'), 'utf-8');
  assert.equal(/sk-or-v1-[a-f0-9]{20,}/i.test(report), false, 'Found raw OpenRouter key in SECURITY_AUDIT_REPORT.md');
  assert.equal(/AIzaSy[A-Za-z0-9_-]{20,}/.test(report), false, 'Found raw Gemini key in SECURITY_AUDIT_REPORT.md');
});
