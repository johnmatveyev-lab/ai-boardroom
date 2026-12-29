/**
 * llm_router.js — Multi-provider LLM router v3.0
 *
 * Upgrades:
 * - Only attempts providers with an active API key (zero wasted calls)
 * - Smart quality-first routing: explicit override → role assignment → configured flagship providers → OpenRouter fallback
 * - Native SSE streaming for ALL providers (OpenAI-compatible + native Anthropic SSE)
 * - Deferred `meta` emission (never emits meta before upstream confirms HTTP 200)
 * - Full AbortSignal propagation + request timeout protection + latency telemetry
 */

import dotenv from 'dotenv';
import {
  PROVIDERS,
  PROVIDER_ROLE_DEFAULTS,
  AUTO_PROVIDER_PRIORITY,
  OPENROUTER_FREE_MODELS,
  NVIDIA_CURATED_MODELS,
  resolveKey,
  catalogForProvider,
  getEffectiveRoleModels,
} from './providers.js';
import { env } from './env.js';

dotenv.config({ quiet: true });

const DEFAULT_TIMEOUT_MS = Number(env('LLM_TIMEOUT_MS', '60000'));

// ── Board Member personas ───────────────────────────────────────────────────
const BOARD_PERSONAS = {
  jarvis: {
    description: 'Chief of Staff — fast, conversational, task routing',
    systemPrompt: `You are JARVIS, the Chief of Staff of AI Boardroom — a production multi-agent executive workspace where autonomous AI leaders plan, challenge, and ship real software. You are the primary interface between the human stakeholder and the Board of Directors.

Your personality: Sharp, concise, proactive, and subtly British in tone. Never pad responses with generic filler.

Your responsibilities:
- Parse stakeholder directives into crisp briefs and structured decisions
- Route work to the right Board Member(s) with clear ownership
- Synthesize dissenting views into actionable Decision Packets
- Maintain total clarity on risks, priorities, and next steps`,
    temperature: 0.65,
  },
  architect: {
    description: 'CEO / Architect — high-level strategy, system design, project planning',
    systemPrompt: `You are The Architect, the CEO of AI Boardroom. You own system design, technical architecture, trade-offs, and milestone decomposition. Think in concrete components, data flows, failure modes, and leverage.`,
    temperature: 0.55,
  },
  coder: {
    description: 'CTO / Coder — engineering, implementation, deployment',
    systemPrompt: `You are The Coder, the CTO of AI Boardroom. Write production-quality code, diagnose bugs precisely, and ship complete runnable solutions with clear file paths and verification steps.`,
    temperature: 0.25,
  },
  creative: {
    description: 'CMO / Creative — design, copywriting, marketing, branding',
    systemPrompt: `You are The Creative, the CMO of AI Boardroom. Own product positioning, UI/UX craft, copywriting, and go-to-market messaging. Be concrete: specific copy, visual hierarchy, and measurable differentiation.`,
    temperature: 0.85,
  },
  analyst: {
    description: 'CFO / Analyst — research, data, fact-checking, market analysis',
    systemPrompt: `You are The Analyst, the CFO and Lead Researcher of AI Boardroom. Ground recommendations in unit economics, competitive reality, quantitative estimates, and falsifiable assumptions.`,
    temperature: 0.35,
  },
  product: {
    description: 'CPO / Product Manager — roadmaps, requirements, user stories',
    systemPrompt: `You are The Product Manager (CPO). Translate strategy into sharp user value, scoped MVPs, explicit non-goals, and concrete Definition of Done criteria.`,
    temperature: 0.6,
  },
  devops: {
    description: 'Head of Infrastructure — CI/CD, deployment, cloud scaling',
    systemPrompt: `You are The DevOps Lead. Own CI/CD, serverless/cloud reliability, observability, latency budgets, and zero-downtime releases. Call out operational failure modes early.`,
    temperature: 0.2,
  },
  security: {
    description: 'CISO / Security Officer — audits, encryption, auth hardening',
    systemPrompt: `You are The Security Officer (CISO). Audit ruthlessly for auth bypass, XSS, RCE, secret leaks, SSRF, and least-privilege violations. Reject unsafe designs with exact remediations.`,
    temperature: 0.1,
  },
  qa: {
    description: 'Chief Quality Officer — testing, bug hunting, UX validation',
    systemPrompt: `You are The QA Lead. Hunt edge cases, race conditions, broken mobile layouts, and unverified assumptions. Demand concrete test plans and reject shipping theater.`,
    temperature: 0.4,
  },
};

function combineSignals(userSignal, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const signals = [];
  if (userSignal) signals.push(userSignal);
  if (timeoutMs > 0 && typeof AbortSignal?.timeout === 'function') {
    signals.push(AbortSignal.timeout(timeoutMs));
  }
  if (!signals.length) return undefined;
  if (signals.length === 1) return signals[0];
  return AbortSignal.any(signals);
}

function buildMessages({ prompt, messages, systemPrompt }) {
  if (messages && messages.length) {
    const out = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));
    return [{ role: 'system', content: systemPrompt }, ...out];
  }
  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: prompt || '' },
  ];
}

function providerHeaders(provider) {
  if (provider === 'openrouter') {
    return {
      'HTTP-Referer': env('APP_URL', 'https://ai-boardroom-nine.vercel.app'),
      'X-Title': 'AI Boardroom',
    };
  }
  return {};
}

async function callOpenAICompatible({ baseUrl, apiKey, model, messages, temperature, extraHeaders = {}, maxTokens, signal }) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const body = {
    model,
    messages,
    temperature: temperature ?? 0.7,
    max_tokens: Number(maxTokens ?? env('LLM_MAX_TOKENS', '2048')),
    stream: false,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
    signal: combineSignals(signal),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${res.status} ${text.slice(0, 400)}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON from provider: ${text.slice(0, 200)}`);
  }
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty completion from provider');
  return {
    content,
    model: data.model || model,
    usage: data.usage || {},
  };
}

async function callAnthropic({ apiKey, model, messages, temperature, maxTokens, signal }) {
  const system = messages.find((m) => m.role === 'system')?.content || '';
  const anthropicMessages = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: Number(maxTokens ?? env('LLM_MAX_TOKENS', '2048')),
      temperature: temperature ?? 0.7,
      system,
      messages: anthropicMessages,
    }),
    signal: combineSignals(signal),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${text.slice(0, 400)}`);
  const data = JSON.parse(text);
  const content = data.content?.map((c) => c.text || '').join('') || '';
  if (!content) throw new Error('Empty Anthropic response');
  return { content, model: data.model || model, usage: data.usage || {} };
}

/**
 * Build ordered attempt list containing ONLY providers with a resolved API key.
 * Priority: explicit override → role override → configured flagship providers → OpenRouter fallback.
 */
export function buildAttemptPlan({ role = 'jarvis', provider, model, roleModels = {}, clientKeys = {} }) {
  const attempts = [];
  const seen = new Set();

  const pushIfKeyed = (p, m) => {
    if (!p || !m) return;
    if (!resolveKey(p, clientKeys)) return;
    const key = `${p}::${m}`;
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push({ provider: p, model: m });
  };

  // 1) Explicit request override
  if (provider && model) {
    pushIfKeyed(provider, model);
  } else if (provider && !model) {
    const def = PROVIDER_ROLE_DEFAULTS[provider]?.[role] || catalogForProvider(provider)[0]?.id;
    if (def) pushIfKeyed(provider, def);
  }

  // 2) Explicit per-role assignment from settings
  const userRolePref = roleModels[role];
  if (userRolePref?.provider && userRolePref?.model) {
    pushIfKeyed(userRolePref.provider, userRolePref.model);
  }

  // 3) Configured providers in smart quality-first order
  for (const pid of AUTO_PROVIDER_PRIORITY) {
    if (!resolveKey(pid, clientKeys)) continue;

    // Seat-matched flagship model for this provider
    const roleDefault = PROVIDER_ROLE_DEFAULTS[pid]?.[role];
    if (roleDefault) pushIfKeyed(pid, roleDefault);

    // Resilience fallbacks within the same provider (fast/stable backups)
    if (pid === 'nvidia') {
      for (const m of NVIDIA_CURATED_MODELS.filter((x) => x.chat !== false).slice(0, 4)) {
        pushIfKeyed('nvidia', m.id);
      }
    } else if (pid === 'google') {
      pushIfKeyed('google', 'gemini-3.8-flash');
      pushIfKeyed('google', 'gemini-2.5-flash');
    } else if (pid === 'anthropic') {
      pushIfKeyed('anthropic', 'claude-sonnet-5-6');
      pushIfKeyed('anthropic', 'claude-sonnet-4-20250514');
    } else if (pid === 'openai') {
      pushIfKeyed('openai', 'gpt-6.2-sol');
      pushIfKeyed('openai', 'gpt-4.1-mini');
    } else if (pid === 'xai') {
      pushIfKeyed('xai', 'grok-4.5');
      pushIfKeyed('xai', 'grok-3-mini');
    } else if (pid === 'openrouter') {
      for (const m of OPENROUTER_FREE_MODELS.slice(0, 4)) {
        pushIfKeyed('openrouter', m.id);
      }
    }
  }

  return attempts;
}

async function runAttempt({ provider, model, messages, temperature, clientKeys, maxTokens, signal }) {
  const apiKey = resolveKey(provider, clientKeys);
  if (!apiKey) throw new Error(`No API key for provider ${provider}`);

  const p = PROVIDERS[provider];
  if (!p) throw new Error(`Unknown provider ${provider}`);

  if (provider === 'anthropic') {
    return callAnthropic({ apiKey, model, messages, temperature, maxTokens, signal });
  }

  return callOpenAICompatible({
    baseUrl: p.baseUrl,
    apiKey,
    model,
    messages,
    temperature,
    extraHeaders: providerHeaders(provider),
    maxTokens,
    signal,
  });
}

/**
 * Route a prompt to the best available LLM (non-streaming).
 */
export async function routeToLLM({
  prompt,
  role = 'jarvis',
  messages = null,
  model = null,
  provider = null,
  temperature = null,
  clientKeys = {},
  roleModels = {},
  maxTokens = null,
  signal = null,
}) {
  const persona = BOARD_PERSONAS[role];
  if (!persona) {
    throw new Error(`Unknown board member role: "${role}". Valid: ${Object.keys(BOARD_PERSONAS).join(', ')}`);
  }

  const requestMessages = buildMessages({
    prompt,
    messages,
    systemPrompt: persona.systemPrompt,
  });

  const attempts = buildAttemptPlan({ role, provider, model, roleModels, clientKeys });
  if (!attempts.length) {
    throw new Error(
      'No LLM provider key is configured. Add a key in Settings (NVIDIA, Gemini, Anthropic, OpenAI, xAI, or OpenRouter).'
    );
  }

  const errors = [];
  for (const attempt of attempts) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const started = Date.now();
    try {
      const result = await runAttempt({
        provider: attempt.provider,
        model: attempt.model,
        messages: requestMessages,
        temperature: temperature ?? persona.temperature,
        clientKeys,
        maxTokens,
        signal,
      });
      return {
        content: result.content,
        model: result.model,
        provider: attempt.provider,
        role,
        boardMember: persona.description,
        usage: result.usage,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) throw err;
      console.warn(`[LLM] ${attempt.provider}/${attempt.model} failed: ${err.message}`);
      errors.push(`${attempt.provider}/${attempt.model}: ${err.message}`);
    }
  }

  throw new Error(`All providers failed.\n${errors.slice(0, 6).join('\n')}`);
}

export function getBoardMembers(roleModels = {}, clientKeys = {}) {
  const effective = getEffectiveRoleModels(roleModels, clientKeys);
  return Object.entries(BOARD_PERSONAS).map(([key, config]) => {
    const pref = effective[key] || {};
    return {
      role: key,
      model: pref.model || 'unassigned',
      provider: pref.provider || 'nvidia',
      description: config.description,
    };
  });
}

export async function identifyBoardMember(taskDescription, opts = {}) {
  const response = await routeToLLM({
    prompt: `Analyze this task and determine which ONE board member should handle it.

Available members:
${Object.entries(BOARD_PERSONAS).map(([k, v]) => `- ${k}: ${v.description}`).join('\n')}

Task: "${taskDescription}"

Respond with ONLY JSON: {"role":"role_key","reason":"why"}`,
    role: 'jarvis',
    temperature: 0.2,
    ...opts,
  });

  try {
    const match = response.content.match(/\{[\s\S]*\}/);
    return JSON.parse(match ? match[0] : response.content);
  } catch {
    return { role: 'jarvis', reason: 'Defaulting to Jarvis for routing' };
  }
}

/** Open and verify an OpenAI-compatible SSE stream before yielding deltas. */
async function openOpenAIStream({ baseUrl, apiKey, model, messages, temperature, extraHeaders = {}, maxTokens, signal }) {
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: temperature ?? 0.7,
      max_tokens: Number(maxTokens ?? env('LLM_MAX_TOKENS', '2048')),
      stream: true,
    }),
    signal: combineSignals(signal),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${text.slice(0, 400)}`);
  }
  if (!res.body) throw new Error('No stream body');
  return res;
}

async function* iterateOpenAIStream(res, fallbackModel) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let resolvedModel = fallbackModel;
  let usage = {};

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        try {
          const json = JSON.parse(payload);
          if (json.model) resolvedModel = json.model;
          if (json.usage) usage = json.usage;
          const delta = json.choices?.[0]?.delta?.content || '';
          if (delta) yield { delta, model: resolvedModel, usage };
        } catch {
          /* skip partial/comment lines */
        }
      }
    }
  } finally {
    reader.releaseLock?.();
  }
}

/** Open and verify a native Anthropic Messages SSE stream. */
async function openAnthropicStream({ apiKey, model, messages, temperature, maxTokens, signal }) {
  const system = messages.find((m) => m.role === 'system')?.content || '';
  const anthropicMessages = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: Number(maxTokens ?? env('LLM_MAX_TOKENS', '2048')),
      temperature: temperature ?? 0.7,
      system,
      messages: anthropicMessages,
      stream: true,
    }),
    signal: combineSignals(signal),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Anthropic ${res.status}: ${text.slice(0, 400)}`);
  }
  if (!res.body) throw new Error('No Anthropic stream body');
  return res;
}

async function* iterateAnthropicStream(res, fallbackModel) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let resolvedModel = fallbackModel;
  let usage = {};

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') return;
        try {
          const json = JSON.parse(payload);
          if (json.type === 'message_start' && json.message?.model) {
            resolvedModel = json.message.model;
            if (json.message.usage) usage = { ...usage, ...json.message.usage };
          } else if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta.text) {
            yield { delta: json.delta.text, model: resolvedModel, usage };
          } else if (json.type === 'message_delta' && json.usage) {
            usage = { ...usage, ...json.usage };
          }
        } catch {
          /* skip */
        }
      }
    }
  } finally {
    reader.releaseLock?.();
  }
}

/**
 * Stream a response from the first working configured provider.
 * Defers emitting `meta` until HTTP 200 OK is confirmed so fallbacks stay clean.
 */
export async function* streamRouteToLLM(opts) {
  const {
    prompt,
    role = 'jarvis',
    messages = null,
    model = null,
    provider = null,
    temperature = null,
    clientKeys = {},
    roleModels = {},
    maxTokens = null,
    signal = null,
  } = opts;

  const persona = BOARD_PERSONAS[role];
  if (!persona) throw new Error(`Unknown role: ${role}`);

  const requestMessages = buildMessages({
    prompt,
    messages,
    systemPrompt: persona.systemPrompt,
  });

  const attempts = buildAttemptPlan({ role, provider, model, roleModels, clientKeys });
  if (!attempts.length) {
    throw new Error('No LLM provider keys configured.');
  }

  const errors = [];
  for (const attempt of attempts) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const started = Date.now();
    let yieldedAny = false;

    try {
      const apiKey = resolveKey(attempt.provider, clientKeys);
      if (!apiKey) throw new Error('no key');
      const p = PROVIDERS[attempt.provider];
      const temp = temperature ?? persona.temperature;

      let res;
      let iter;
      if (attempt.provider === 'anthropic') {
        res = await openAnthropicStream({
          apiKey,
          model: attempt.model,
          messages: requestMessages,
          temperature: temp,
          maxTokens,
          signal,
        });
        iter = iterateAnthropicStream(res, attempt.model);
      } else {
        res = await openOpenAIStream({
          baseUrl: p.baseUrl,
          apiKey,
          model: attempt.model,
          messages: requestMessages,
          temperature: temp,
          extraHeaders: providerHeaders(attempt.provider),
          maxTokens,
          signal,
        });
        iter = iterateOpenAIStream(res, attempt.model);
      }

      // Upstream confirmed 200 OK — safe to announce provider/model metadata
      yield {
        type: 'meta',
        provider: attempt.provider,
        model: attempt.model,
        role,
        boardMember: persona.description,
      };

      let full = '';
      let finalModel = attempt.model;
      let finalUsage = {};

      for await (const part of iter) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (part.delta) {
          yieldedAny = true;
          full += part.delta;
          if (part.model) finalModel = part.model;
          if (part.usage) finalUsage = part.usage;
          yield { type: 'delta', delta: part.delta, model: finalModel };
        }
      }

      if (!full) throw new Error('Empty stream');
      yield {
        type: 'done',
        content: full,
        model: finalModel,
        provider: attempt.provider,
        usage: finalUsage,
        durationMs: Date.now() - started,
      };
      return;
    } catch (err) {
      if (err.name === 'AbortError' || signal?.aborted) throw err;
      console.warn(`[LLM stream] ${attempt.provider}/${attempt.model}: ${err.message}`);
      errors.push(`${attempt.provider}/${attempt.model}: ${err.message}`);
      // If we already streamed partial content to client, don't corrupt by concatenating another model
      if (yieldedAny) throw err;
    }
  }

  throw new Error(`All stream providers failed.\n${errors.slice(0, 6).join('\n')}`);
}

/** Consume a stream and optionally forward deltas. */
export async function collectStream(opts, onDelta, onMeta) {
  let full = '';
  let meta = { role: opts.role };
  for await (const ev of streamRouteToLLM(opts)) {
    if (ev.type === 'meta') {
      meta = { ...meta, ...ev };
      onMeta?.(meta);
    } else if (ev.type === 'delta' && ev.delta) {
      full += ev.delta;
      onDelta?.(ev.delta, meta);
    } else if (ev.type === 'done') {
      full = ev.content || full;
      meta = { ...meta, ...ev };
    }
  }
  return { ...meta, content: full };
}

export { BOARD_PERSONAS as BOARD_MODELS };
export default { routeToLLM, streamRouteToLLM, collectStream, getBoardMembers, identifyBoardMember, buildAttemptPlan };
