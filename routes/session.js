/**
 * session.js — Board session orchestrator v3.0 (SSE)
 * Phases: brief → parallel deliberation → challenge → decision packet → vault minutes
 *
 * Upgrades:
 * - Supports custom seat selection (seats[]) & challenger override
 * - Supports follow-up round context (context / priorDecision)
 * - Registers per-seat agent activity tasks for live Agent Monitor visibility
 * - Propagates client disconnect AbortSignal to cancel upstream LLM streams
 * - Reports per-seat provider/model/durationMs & vault storage mode
 */

import { Router } from 'express';
import { collectStream } from '../utils/llm_router.js';
import { resolveKey, PROVIDERS } from '../utils/providers.js';
import { extractClientKeys } from '../utils/client_keys.js';
import { writeVault, logSystemEvent, isEphemeralVault } from '../utils/vault.js';
import { orchestrateMessage, completeTask, failTask } from '../utils/paperclip_orchestration.js';
import {
  pickSeats,
  pickChallenger,
  briefPrompt,
  memberPrompt,
  challengePrompt,
  packetPrompt,
  parsePacket,
  minutesMarkdown,
  slugify,
  demoSession,
} from '../utils/board_session.js';

const router = Router();

function anyKey(clientKeys) {
  return Object.keys(PROVIDERS).some((id) => !!resolveKey(id, clientKeys));
}

function sse(res, obj) {
  res.write(`data: ${JSON.stringify(obj)}\n\n`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function streamDemo(directive, sessionId, send, customSeats, customChallenger, signal) {
  const demo = demoSession(directive, customSeats, customChallenger);
  const checkAbort = () => signal?.aborted;

  send({ type: 'phase', phase: 'brief' });
  send({ type: 'member_start', role: 'jarvis', phase: 'brief' });
  for (const chunk of demo.brief.match(/.{1,40}/g) || [demo.brief]) {
    if (checkAbort()) return;
    send({ type: 'delta', role: 'jarvis', phase: 'brief', delta: chunk });
    await sleep(10);
  }
  send({ type: 'member_done', role: 'jarvis', phase: 'brief', content: demo.brief, model: 'demo-mode', provider: 'demo', durationMs: 120 });

  send({ type: 'phase', phase: 'deliberate', seats: demo.seats });
  await Promise.all(
    demo.seats.map(async (role) => {
      send({ type: 'member_start', role, phase: 'deliberate' });
      const text = demo.transcripts[role];
      for (const chunk of text.match(/.{1,48}/g) || [text]) {
        if (checkAbort()) return;
        send({ type: 'delta', role, phase: 'deliberate', delta: chunk });
        await sleep(8);
      }
      send({ type: 'member_done', role, phase: 'deliberate', content: text, model: 'demo-mode', provider: 'demo', durationMs: 160 });
    })
  );

  if (checkAbort()) return;
  send({ type: 'phase', phase: 'challenge', role: demo.challenge.role });
  send({ type: 'member_start', role: demo.challenge.role, phase: 'challenge' });
  for (const chunk of demo.challenge.content.match(/.{1,40}/g) || [demo.challenge.content]) {
    if (checkAbort()) return;
    send({ type: 'delta', role: demo.challenge.role, phase: 'challenge', delta: chunk });
    await sleep(10);
  }
  send({
    type: 'member_done',
    role: demo.challenge.role,
    phase: 'challenge',
    content: demo.challenge.content,
    model: 'demo-mode',
    provider: 'demo',
    durationMs: 140,
  });

  if (checkAbort()) return;
  send({ type: 'phase', phase: 'packet' });
  send({ type: 'packet', packet: demo.packet, demo: true });
  send({ type: 'done', demo: true, sessionId, seats: demo.seats, challenger: demo.challenge.role });
}

router.post('/session/stream', async (req, res) => {
  const {
    message,
    sessionId = 'default',
    roleModels = {},
    provider = null,
    model = null,
    seats: customSeats = null,
    challenger: customChallenger = null,
    context = '',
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
    if (!res.writableEnded && !ac.signal.aborted) sse(res, obj);
  };

  const clientKeys = extractClientKeys(req);
  const seats = pickSeats(message, customSeats);
  const challenger = pickChallenger(seats, message, customChallenger);
  const id = `sess-${Date.now().toString(36)}`;
  const sessionStart = Date.now();
  let taskId = null;

  send({ type: 'session', id, seats, challenger, sessionId });

  try {
    const orch = await orchestrateMessage({ message, sessionId, role: 'jarvis', label: 'Board Session' });
    taskId = orch?.task?.id || null;
    if (taskId) send({ type: 'task', taskId });
  } catch {
    /* ignore */
  }

  if (!anyKey(clientKeys)) {
    await streamDemo(message, sessionId, send, seats, challenger, ac.signal);
    if (taskId) await completeTask(taskId, 'Demo board session');
    if (!res.writableEnded) res.end();
    return;
  }

  const llmBase = { clientKeys, roleModels, provider, model, signal: ac.signal };

  try {
    // ── 1. Brief ──────────────────────────────────────────
    send({ type: 'phase', phase: 'brief' });
    send({ type: 'member_start', role: 'jarvis', phase: 'brief' });
    const briefStart = Date.now();
    const briefResult = await collectStream(
      {
        ...llmBase,
        role: 'jarvis',
        prompt: briefPrompt(message, context),
        temperature: 0.4,
        maxTokens: 360,
      },
      (delta) => send({ type: 'delta', role: 'jarvis', phase: 'brief', delta }),
      (meta) => send({ type: 'member_meta', role: 'jarvis', phase: 'brief', provider: meta.provider, model: meta.model })
    );
    const brief = briefResult.content || '';
    send({
      type: 'member_done',
      role: 'jarvis',
      phase: 'brief',
      content: brief,
      model: briefResult.model,
      provider: briefResult.provider,
      durationMs: briefResult.durationMs || Date.now() - briefStart,
    });

    if (ac.signal.aborted) {
      if (taskId) await failTask(taskId, 'Aborted by client');
      if (!res.writableEnded) res.end();
      return;
    }

    // ── 2. Parallel deliberation ──────────────────────────
    send({ type: 'phase', phase: 'deliberate', seats });
    const transcripts = {};
    await Promise.all(
      seats.map(async (role) => {
        send({ type: 'member_start', role, phase: 'deliberate' });
        let seatTaskId = null;
        try {
          const seatOrch = await orchestrateMessage({ message, sessionId, role, label: 'Deliberate' });
          seatTaskId = seatOrch?.task?.id || null;
        } catch {
          /* ignore */
        }

        const seatStart = Date.now();
        try {
          const result = await collectStream(
            {
              ...llmBase,
              role,
              prompt: memberPrompt(message, brief, role, context),
              temperature: 0.5,
              maxTokens: 480,
            },
            (delta) => send({ type: 'delta', role, phase: 'deliberate', delta }),
            (meta) => send({ type: 'member_meta', role, phase: 'deliberate', provider: meta.provider, model: meta.model })
          );
          transcripts[role] = result.content || '';
          const durationMs = result.durationMs || Date.now() - seatStart;
          if (seatTaskId) await completeTask(seatTaskId, `${result.provider}/${result.model} (${durationMs}ms)`);
          send({
            type: 'member_done',
            role,
            phase: 'deliberate',
            content: transcripts[role],
            model: result.model,
            provider: result.provider,
            durationMs,
          });
        } catch (err) {
          if (err.name === 'AbortError' || ac.signal.aborted) {
            if (seatTaskId) await failTask(seatTaskId, 'Aborted');
            return;
          }
          transcripts[role] = `(${role} failed: ${err.message.slice(0, 180)})`;
          if (seatTaskId) await failTask(seatTaskId, err.message);
          send({ type: 'member_error', role, phase: 'deliberate', error: err.message });
          send({ type: 'member_done', role, phase: 'deliberate', content: transcripts[role] });
        }
      })
    );

    if (ac.signal.aborted) {
      if (taskId) await failTask(taskId, 'Aborted by client');
      if (!res.writableEnded) res.end();
      return;
    }

    // ── 3. Challenge ──────────────────────────────────────
    send({ type: 'phase', phase: 'challenge', role: challenger });
    send({ type: 'member_start', role: challenger, phase: 'challenge' });
    let challengeTaskId = null;
    try {
      const chOrch = await orchestrateMessage({ message, sessionId, role: challenger, label: 'Challenge' });
      challengeTaskId = chOrch?.task?.id || null;
    } catch {
      /* ignore */
    }

    let challengeContent = '';
    const chStart = Date.now();
    try {
      const ch = await collectStream(
        {
          ...llmBase,
          role: challenger,
          prompt: challengePrompt(message, brief, transcripts, challenger),
          temperature: 0.3,
          maxTokens: 420,
        },
        (delta) => send({ type: 'delta', role: challenger, phase: 'challenge', delta }),
        (meta) => send({ type: 'member_meta', role: challenger, phase: 'challenge', provider: meta.provider, model: meta.model })
      );
      challengeContent = ch.content || '';
      const durationMs = ch.durationMs || Date.now() - chStart;
      if (challengeTaskId) await completeTask(challengeTaskId, `${ch.provider}/${ch.model} (${durationMs}ms)`);
      send({
        type: 'member_done',
        role: challenger,
        phase: 'challenge',
        content: challengeContent,
        model: ch.model,
        provider: ch.provider,
        durationMs,
      });
    } catch (err) {
      if (err.name === 'AbortError' || ac.signal.aborted) {
        if (challengeTaskId) await failTask(challengeTaskId, 'Aborted');
        if (!res.writableEnded) res.end();
        return;
      }
      challengeContent = `(challenge failed: ${err.message.slice(0, 180)})`;
      if (challengeTaskId) await failTask(challengeTaskId, err.message);
      send({ type: 'member_error', role: challenger, phase: 'challenge', error: err.message });
      send({ type: 'member_done', role: challenger, phase: 'challenge', content: challengeContent });
    }

    if (ac.signal.aborted) {
      if (taskId) await failTask(taskId, 'Aborted by client');
      if (!res.writableEnded) res.end();
      return;
    }

    // ── 4. Decision packet ────────────────────────────────
    send({ type: 'phase', phase: 'packet' });
    send({ type: 'member_start', role: 'jarvis', phase: 'packet' });
    let packet = null;
    let packetRaw = '';
    const pkStart = Date.now();
    try {
      const pk = await collectStream(
        {
          ...llmBase,
          role: 'jarvis',
          prompt: packetPrompt(message, brief, transcripts, {
            role: challenger,
            content: challengeContent,
          }),
          temperature: 0.2,
          maxTokens: 600,
        },
        (delta) => send({ type: 'delta', role: 'jarvis', phase: 'packet', delta })
      );
      packetRaw = pk.content || '';
      packet = parsePacket(packetRaw);
      send({
        type: 'member_done',
        role: 'jarvis',
        phase: 'packet',
        content: packetRaw,
        model: pk.model,
        provider: pk.provider,
        durationMs: pk.durationMs || Date.now() - pkStart,
      });
    } catch (err) {
      if (err.name === 'AbortError' || ac.signal.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      send({ type: 'member_error', role: 'jarvis', phase: 'packet', error: err.message });
    }

    if (!packet) {
      packet = {
        decision: packetRaw.slice(0, 280) || 'Board recorded deliberation without a structured packet.',
        goal: message.slice(0, 180),
        plan: Object.keys(transcripts).map((r) => `${r} to execute their next action`),
        risks: [challengeContent.split('\n').find((l) => l.trim()) || 'See challenge notes'],
        actions: seats.map((r) => ({ owner: r, action: 'Follow through on seated recommendation' })),
        files: [],
        dissent: challengeContent.slice(0, 240),
      };
    }
    send({ type: 'packet', packet });

    // ── 5. Vault minutes ──────────────────────────────────
    const day = new Date().toISOString().slice(0, 10);
    const vaultPath = `sessions/${day}-${slugify(message)}-${id.slice(-4)}.md`;
    try {
      await writeVault(
        vaultPath,
        minutesMarkdown({
          directive: message,
          brief,
          seats,
          transcripts,
          challenge: { role: challenger, content: challengeContent },
          packet,
          id,
        })
      );
      send({ type: 'vault', path: vaultPath, ephemeral: isEphemeralVault() });
      await logSystemEvent('jarvis', 'SESSION', `Board session ${id} → ${vaultPath}`);
    } catch (err) {
      send({ type: 'vault_error', error: err.message });
    }

    const totalDurationMs = Date.now() - sessionStart;
    if (taskId) await completeTask(taskId, `Board session ${id} (${totalDurationMs}ms)`);
    send({
      type: 'done',
      id,
      sessionId,
      seats,
      challenger,
      vaultPath,
      ephemeral: isEphemeralVault(),
      durationMs: totalDurationMs,
      taskId,
    });
  } catch (err) {
    if (err.name === 'AbortError' || ac.signal.aborted) {
      if (taskId) await failTask(taskId, 'Aborted by client');
    } else {
      console.error('[SESSION]', err.message);
      if (taskId) await failTask(taskId, err.message);
      send({ type: 'error', error: err.message });
      send({ type: 'done', error: true });
    }
  }

  if (!res.writableEnded) res.end();
});

export default router;
