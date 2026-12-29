import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSeats, pickChallenger, parsePacket, slugify, minutesMarkdown } from '../utils/board_session.js';
import { buildAttemptPlan } from '../utils/llm_router.js';
import { getConfiguredProviders, getEffectiveRoleModels } from '../utils/providers.js';
import { orchestrateMessage, completeTask, getAllAgents } from '../utils/paperclip_orchestration.js';

test('code directives seat coder + architect (3 seats)', () => {
  const seats = pickSeats('Implement the TypeScript API and deploy the MVP');
  assert.ok(seats.includes('coder'));
  assert.ok(seats.includes('architect'));
  assert.equal(seats.length, 3);
});

test('general directives still convene 3 distinct seats', () => {
  const seats = pickSeats('How should we think about next quarter?');
  assert.equal(seats.length, 3);
  assert.equal(new Set(seats).size, 3);
});

test('pickSeats honors custom seats (2-4 valid roles)', () => {
  const seats = pickSeats('Anything', ['creative', 'analyst', 'devops', 'invalid_role']);
  assert.deepEqual(seats, ['creative', 'analyst', 'devops']);
});

test('security directive challenges with security', () => {
  const seats = pickSeats('Harden auth and stop XSS');
  assert.equal(pickChallenger(seats, 'Harden auth and stop XSS'), 'security');
});

test('pickChallenger avoids duplicating seated member when possible', () => {
  const seats = ['architect', 'coder', 'security'];
  const ch = pickChallenger(seats, 'Build a new microservice');
  assert.equal(ch, 'qa');
});

test('parsePacket reads JSON blob with or without markdown fences', () => {
  const p = parsePacket('```json\n{"decision":"Ship it","goal":"MVP","plan":["a"],"risks":[],"actions":[{"owner":"coder","action":"PR"}],"files":[],"dissent":"none"}\n```');
  assert.equal(p.decision, 'Ship it');
  assert.equal(p.actions[0].owner, 'coder');
});

test('minutesMarkdown embeds parseable PACKET_JSON marker', () => {
  const packet = { decision: 'Adopt Postgres', goal: 'Persistence', plan: ['Add schema'], risks: ['Migration'], actions: [{ owner: 'coder', action: 'Write migration' }], files: [], dissent: 'SQLite is simpler' };
  const md = minutesMarkdown({
    directive: 'Add DB',
    brief: '1. Goal',
    seats: ['architect', 'coder'],
    transcripts: { architect: 'Yes', coder: 'Ready' },
    challenge: { role: 'security', content: 'Encrypt PII' },
    packet,
    id: 'sess-test1',
  });
  assert.ok(md.includes('<!-- PACKET_JSON:'));
  assert.ok(md.includes('Adopt Postgres'));
});

test('slugify trims cleanly', () => {
  assert.equal(slugify('Hello, Board!!!'), 'hello-board');
});

test('buildAttemptPlan skips unconfigured providers and prefers Google over OpenRouter', () => {
  const plan = buildAttemptPlan({
    role: 'architect',
    clientKeys: { openrouter: 'or-key', google: 'gm-key' },
  });
  assert.ok(plan.length >= 2);
  assert.equal(plan[0].provider, 'google');
  assert.equal(plan[0].model, 'gemini-4-neon');
  assert.equal(plan.some((a) => a.provider === 'nvidia'), false);
});

test('getConfiguredProviders and getEffectiveRoleModels adapt to available keys', () => {
  const keys = ['NVIDIA_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY', 'OPENROUTER_API_KEY'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    const configured = getConfiguredProviders({ google: 'gm-key' });
    assert.deepEqual(configured, ['google']);
    const roles = getEffectiveRoleModels({}, { google: 'gm-key' });
    assert.equal(roles.architect.provider, 'google');
    assert.equal(roles.architect.model, 'gemini-4-neon');
    assert.equal(roles.jarvis.model, 'gemini-3.8-flash');
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('agent activity reflects dynamic busy vs idle state', async () => {
  const orch = await orchestrateMessage({ message: 'Run audit', role: 'security', label: 'Deliberate' });
  const busySec = getAllAgents().find((a) => a.id === 'agent-security');
  assert.equal(busySec.status, 'busy');
  assert.ok(busySec.activeTasks >= 1);
  await completeTask(orch.task.id, 'Done');
  const idleSec = getAllAgents().find((a) => a.id === 'agent-security');
  assert.equal(idleSec.activeTasks, 0);
  assert.equal(idleSec.status, 'idle');
});
