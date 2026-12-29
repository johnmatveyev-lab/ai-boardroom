import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Prevent server.js from auto-binding port 8080 during test import
process.env.NODE_ENV = 'test';
delete process.env.ENABLE_LOCAL_TOOLS;
delete process.env.ENABLE_CODE_EXECUTION;
delete process.env.BOARDROOM_API_KEY;
delete process.env.NVIDIA_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.XAI_API_KEY;

const { default: app } = await import('../server.js');

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /health returns ok and security headers without x-powered-by', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, 'ai-boardroom');
});

test('GET /api/status and /api/chat/status alias both return 200', async () => {
  const r1 = await fetch(`${baseUrl}/api/status`);
  const r2 = await fetch(`${baseUrl}/api/chat/status`);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  const d1 = await r1.json();
  const d2 = await r2.json();
  assert.equal(d1.status, 'operational');
  assert.equal(d2.status, 'operational');
  assert.equal(d1.demoMode, true);
});

test('POST /api/tools/execute fails closed (503) by default', async () => {
  const res = await fetch(`${baseUrl}/api/tools/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'execute_cli_command', args: { command: 'node -e console.log(1)' } }),
  });
  assert.equal(res.status, 503);
});

test('POST /api/execution/javascript fails closed (503) by default', async () => {
  const res = await fetch(`${baseUrl}/api/execution/javascript`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'console.log(1)' }),
  });
  assert.equal(res.status, 503);
});

test('GET /api/vault blocks path traversal', async () => {
  const res = await fetch(`${baseUrl}/api/vault/..%2Fpackage.json`);
  assert.equal(res.status, 400);
});

test('Write endpoints enforce BOARDROOM_API_KEY when set', async () => {
  process.env.BOARDROOM_API_KEY = 'test-secret-key-xyz';
  try {
    const noKey = await fetch(`${baseUrl}/api/vault/write`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath: 'tmp.md', content: 'hi' }),
    });
    assert.equal(noKey.status, 401);

    const canvasNoKey = await fetch(`${baseUrl}/api/canvas/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodes: [], edges: [] }),
    });
    assert.equal(canvasNoKey.status, 401);

    const wrongKey = await fetch(`${baseUrl}/api/vault/write`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': 'wrong' },
      body: JSON.stringify({ filePath: 'tmp.md', content: 'hi' }),
    });
    assert.equal(wrongKey.status, 401);
  } finally {
    delete process.env.BOARDROOM_API_KEY;
  }
});

test('POST /api/session/stream runs demo board session cleanly', async () => {
  const res = await fetch(`${baseUrl}/api/session/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Design a secure auth system', sessionId: 'test-sess' }),
  });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes('"type":"session"'));
  assert.ok(text.includes('"type":"packet"'));
  assert.ok(text.includes('"type":"done"'));
});
