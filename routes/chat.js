/**
 * chat.js — Chat + SSE streaming + thread history + agent activity (v3.0)
 */

import { Router } from 'express';
import { routeToLLM, streamRouteToLLM, getBoardMembers, identifyBoardMember } from '../utils/llm_router.js';
import { logSystemEvent, isEphemeralVault } from '../utils/vault.js';
import {
  orchestrateMessage,
  getTaskStatus,
  getAllAgents,
  completeTask,
  failTask,
  listTasks,
} from '../utils/paperclip_orchestration.js';
import { resolveKey, PROVIDERS, getActivePrimaryProvider } from '../utils/providers.js';
import { extractClientKeys } from '../utils/client_keys.js';
import { authEnabled } from '../utils/auth.js';

const router = Router();
const conversations = new Map();

function anyProviderConfigured(clientKeys = {}) {
  return Object.keys(PROVIDERS).some((id) => !!resolveKey(id, clientKeys));
}

function demoResponse(role = 'jarvis') {
  return {
    response:
      `I'm **JARVIS**, your Chief of Staff. No LLM provider keys are active yet.\n\n` +
      `**Quick start:**\n` +
      `1. Open **Settings**\n` +
      `2. Paste any key — **NVIDIA NIM**, **Google Gemini**, **Anthropic**, **OpenAI**, **xAI**, or **OpenRouter**\n` +
      `3. Click **Test** on the card, then **Save** → chat & board sessions stream live\n\n` +
      `Vault, canvas, mind map, and notepad work offline either way.`,
    model: 'demo-mode',
    provider: 'none',
    role,
    boardMember: 'Jarvis — Demo Mode',
    usage: {},
    timestamp: new Date().toISOString(),
  };
}

function isMissingKeyError(message = '') {
  return /Neither NVIDIA_API_KEY|no LLM provider|not configured|No API key for provider|No LLM provider/i.test(
    message
  );
}

function getHistory(sessionId) {
  const key = String(sessionId || 'default').slice(0, 80);
  if (!conversations.has(key)) conversations.set(key, []);
  return conversations.get(key);
}

function trimHistory(sessionId, history) {
  const key = String(sessionId || 'default').slice(0, 80);
  if (history.length > 50) conversations.set(key, history.slice(-50));
  if (conversations.size > 100) {
    const first = conversations.keys().next().value;
    conversations.delete(first);
  }
}

// POST /api/chat — non-streaming
router.post('/chat', async (req, res) => {
  try {
    const {
      message,
      sessionId = 'default',
      role = 'jarvis',
      model = null,
      provider = null,
      roleModels = {},
      history: clientHistory = null,
    } = req.body || {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Message is required' });
    }

    const clientKeys = extractClientKeys(req);
    const history = getHistory(sessionId);
    if (Array.isArray(clientHistory) && clientHistory.length && history.length === 0) {
      // Rehydrate conversation context after serverless cold start
      for (const m of clientHistory.slice(-20)) {
        if (m?.content && (m.role === 'user' || m.role === 'assistant')) {
          history.push({ role: m.role, content: String(m.content).slice(0, 8000) });
        }
      }
    }

    let taskId = null;
    try {
      const orch = await orchestrateMessage({ message, sessionId, role });
      taskId = orch?.task?.id || null;
    } catch (e) {
      console.warn('[AgentActivity]', e.message);
    }

    history.push({ role: 'user', content: message });

    if (!anyProviderConfigured(clientKeys)) {
      const demo = demoResponse(role);
      history.push({ role: 'assistant', content: demo.response });
      if (taskId) await completeTask(taskId, 'Demo response');
      return res.json({ ...demo, taskId });
    }

    const result = await routeToLLM({
      messages: history,
      role,
      model,
      provider,
      clientKeys,
      roleModels,
    });

    history.push({ role: 'assistant', content: result.content });
    trimHistory(sessionId, history);
    if (taskId) await completeTask(taskId, `Done via ${result.provider}/${result.model} (${result.durationMs}ms)`);

    try {
      await logSystemEvent(role, 'CHAT', `Processed by ${result.boardMember} via ${result.provider}/${result.model}`);
    } catch {
      /* ignore */
    }

    res.json({
      response: result.content,
      model: result.model,
      provider: result.provider,
      role: result.role,
      boardMember: result.boardMember,
      usage: result.usage,
      durationMs: result.durationMs,
      taskId,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[CHAT ERROR]', err.message);
    if (isMissingKeyError(err.message)) return res.json(demoResponse(req.body?.role || 'jarvis'));
    res.status(200).json({
      response: `I hit an error talking to the model providers:\n\n\`\`\`\n${err.message.slice(0, 1200)}\n\`\`\`\n\nOpen **Settings** to verify or test your API keys.`,
      model: 'error',
      provider: 'error',
      role: req.body?.role || 'jarvis',
      boardMember: 'Jarvis — Error Recovery',
      usage: {},
      timestamp: new Date().toISOString(),
      error: true,
    });
  }
});

// POST /api/chat/stream — Server-Sent Events streaming with AbortController propagation
router.post('/chat/stream', async (req, res) => {
  const {
    message,
    sessionId = 'default',
    role = 'jarvis',
    model = null,
    provider = null,
    roleModels = {},
    history: clientHistory = null,
  } = req.body || {};

  if (!message || typeof message !== 'string') {
    return res.status(400).json({ error: 'Message is required' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  const send = (obj) => {
    if (!res.writableEnded && !ac.signal.aborted) {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    }
  };

  const clientKeys = extractClientKeys(req);
  const history = getHistory(sessionId);
  if (Array.isArray(clientHistory) && clientHistory.length && history.length === 0) {
    for (const m of clientHistory.slice(-20)) {
      if (m?.content && (m.role === 'user' || m.role === 'assistant')) {
        history.push({ role: m.role, content: String(m.content).slice(0, 8000) });
      }
    }
  }

  let taskId = null;
  try {
    const orch = await orchestrateMessage({ message, sessionId, role });
    taskId = orch?.task?.id || null;
  } catch {
    /* ignore */
  }

  history.push({ role: 'user', content: message });

  if (!anyProviderConfigured(clientKeys)) {
    const demo = demoResponse(role);
    history.push({ role: 'assistant', content: demo.response });
    send({ type: 'meta', ...demo, taskId });
    send({ type: 'delta', delta: demo.response });
    send({ type: 'done', content: demo.response, taskId });
    if (taskId) await completeTask(taskId, 'Demo');
    if (!res.writableEnded) res.end();
    return;
  }

  try {
    let full = '';
    let meta = { role, taskId };
    for await (const ev of streamRouteToLLM({
      messages: history,
      role,
      model,
      provider,
      clientKeys,
      roleModels,
      signal: ac.signal,
    })) {
      if (ac.signal.aborted) break;
      if (ev.type === 'meta') {
        meta = { ...meta, ...ev, taskId };
        send({ type: 'meta', ...meta });
      } else if (ev.type === 'delta') {
        full += ev.delta;
        send({ type: 'delta', delta: ev.delta });
      } else if (ev.type === 'done') {
        full = ev.content || full;
        send({
          type: 'done',
          content: full,
          model: ev.model || meta.model,
          provider: ev.provider || meta.provider,
          role: meta.role,
          boardMember: meta.boardMember,
          usage: ev.usage || {},
          durationMs: ev.durationMs,
          taskId,
        });
      }
    }

    if (full) {
      history.push({ role: 'assistant', content: full });
      trimHistory(sessionId, history);
      if (taskId) await completeTask(taskId, `Streamed via ${meta.provider || 'llm'}/${meta.model || ''}`);
      try {
        await logSystemEvent(role, 'CHAT', `Streamed via ${meta.provider}/${meta.model}`);
      } catch {
        /* ignore */
      }
    } else if (taskId) {
      await failTask(taskId, ac.signal.aborted ? 'Aborted' : 'Empty stream');
    }
  } catch (err) {
    if (err.name === 'AbortError' || ac.signal.aborted) {
      if (taskId) await failTask(taskId, 'Aborted by client');
    } else {
      console.error('[CHAT STREAM]', err.message);
      if (taskId) await failTask(taskId, err.message);
      if (isMissingKeyError(err.message)) {
        const demo = demoResponse(role);
        send({ type: 'meta', ...demo, taskId });
        send({ type: 'delta', delta: demo.response });
        send({ type: 'done', content: demo.response, taskId });
      } else {
        const msg = `Provider error:\n\n\`\`\`\n${err.message.slice(0, 800)}\n\`\`\``;
        send({ type: 'error', error: err.message });
        send({ type: 'delta', delta: msg });
        send({ type: 'done', content: msg, error: true, taskId });
      }
    }
  }

  if (!res.writableEnded) res.end();
});

router.get('/chat/history/:sessionId', (req, res) => {
  const history = getHistory(req.params.sessionId);
  res.json({ sessionId: req.params.sessionId, messages: history });
});

router.delete('/chat/history/:sessionId', (req, res) => {
  conversations.delete(String(req.params.sessionId || 'default').slice(0, 80));
  res.json({ ok: true });
});

router.post('/delegate', async (req, res) => {
  try {
    const { task, targetRole, roleModels = {} } = req.body || {};
    if (!task) return res.status(400).json({ error: 'Task description is required' });
    const clientKeys = extractClientKeys(req);

    let role = targetRole;
    if (!role) {
      const id = await identifyBoardMember(task, { clientKeys, roleModels });
      role = id.role;
    }

    const result = await routeToLLM({
      prompt: task,
      role,
      clientKeys,
      roleModels,
    });

    res.json({
      response: result.content,
      role: result.role,
      boardMember: result.boardMember,
      model: result.model,
      provider: result.provider,
      durationMs: result.durationMs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/board', (req, res) => {
  const clientKeys = extractClientKeys(req);
  let roleModels = {};
  try {
    if (req.query.roleModels) roleModels = JSON.parse(String(req.query.roleModels));
  } catch {
    /* ignore */
  }
  res.json({ members: getBoardMembers(roleModels, clientKeys) });
});

function statusHandler(req, res) {
  const clientKeys = extractClientKeys(req);
  const providerStatus = {};
  for (const id of Object.keys(PROVIDERS)) {
    providerStatus[id] = !!resolveKey(id, clientKeys);
  }
  const activePrimary = getActivePrimaryProvider(clientKeys);
  const anyConfigured = Object.values(providerStatus).some(Boolean);
  res.json({
    status: 'operational',
    platform: 'AI Boardroom',
    version: '3.0.0',
    primaryProvider: activePrimary,
    providers: providerStatus,
    nvidiaConfigured: providerStatus.nvidia,
    apiKeyConfigured: anyConfigured,
    demoMode: !anyConfigured,
    authRequired: authEnabled(),
    vaultStorage: isEphemeralVault() ? 'ephemeral' : 'persistent',
    features: {
      streaming: true,
      boardSession: true,
      customSeats: true,
      voice: true,
      vault: true,
      canvas: true,
      mindmap: true,
      agentMonitor: true,
    },
  });
}

router.get('/status', statusHandler);
router.get('/chat/status', statusHandler);

router.get('/paperclip/agents', (_req, res) => {
  res.json({ agents: getAllAgents() });
});

router.get('/paperclip/tasks', (_req, res) => {
  res.json({ tasks: listTasks(50) });
});

router.get('/paperclip/tasks/:id', async (req, res) => {
  res.json(await getTaskStatus(req.params.id));
});

export default router;
