/**
 * providers.js — Multi-provider LLM catalog (v3.0 — Late-2026 frontier lineup)
 *
 * Smart auto-priority:
 * - NVIDIA NIM (live catalog when keyed)
 * - Google Gemini 4 (Neon / Carbon / Hydrogen / Helium) & 3.8 Flash
 * - Anthropic Claude 5.6 (Opus / Sonnet / Fable / Haiku)
 * - OpenAI GPT-6 (Astra / Sol / Terra / Luna)
 * - xAI Grok 4.7 / 4.6 / 4.20 Reasoning + Grok Voice Agent
 * - OpenRouter free & auto fallbacks
 */

import { env } from './env.js';

export const PROVIDERS = {
  nvidia: {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    primary: true,
    baseUrl: env('NVIDIA_BASE_URL', 'https://integrate.api.nvidia.com/v1'),
    envKey: 'NVIDIA_API_KEY',
    openAiCompatible: true,
    color: '#76b900',
    description: 'Hosted NIM models — Nemotron, Llama, DeepSeek, Qwen (live catalog)',
  },
  google: {
    id: 'google',
    name: 'Google Gemini',
    primary: false,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    envKey: 'GEMINI_API_KEY',
    openAiCompatible: true,
    color: '#4285f4',
    description: 'Gemini 4 Neon, Carbon, Hydrogen & 3.8 Flash (1M context)',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    primary: false,
    baseUrl: 'https://api.anthropic.com/v1',
    envKey: 'ANTHROPIC_API_KEY',
    openAiCompatible: false,
    color: '#d4a27f',
    description: 'Claude 5.6 Opus, Sonnet, Fable & Haiku (native SSE)',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    primary: false,
    baseUrl: 'https://api.openai.com/v1',
    envKey: 'OPENAI_API_KEY',
    openAiCompatible: true,
    color: '#10a37f',
    description: 'GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.1 Terra & GPT-6 Luna',
  },
  xai: {
    id: 'xai',
    name: 'xAI Grok',
    primary: false,
    baseUrl: env('XAI_BASE_URL', 'https://api.x.ai/v1'),
    envKey: 'XAI_API_KEY',
    openAiCompatible: true,
    color: '#e8e8e8',
    description: 'Grok 4.7, 4.20 Reasoning & Speech-to-Speech Voice Agent',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    primary: false,
    baseUrl: 'https://openrouter.ai/api/v1',
    envKey: 'OPENROUTER_API_KEY',
    openAiCompatible: true,
    color: '#a855f7',
    description: 'Multi-model router with free & auto fallbacks',
  },
};

/** Curated NVIDIA NIM chat models (fallback when live /models fetch is unavailable) */
export const NVIDIA_CURATED_MODELS = [
  { id: 'nvidia/llama-3.3-nemotron-super-49b-v1', name: 'Nemotron Super 49B', tier: 'flagship' },
  { id: 'nvidia/llama-3.1-nemotron-70b-instruct', name: 'Nemotron 70B Instruct', tier: 'flagship' },
  { id: 'deepseek-ai/deepseek-r1', name: 'DeepSeek R1', tier: 'reasoning' },
  { id: 'deepseek-ai/deepseek-v3.1', name: 'DeepSeek V3.1', tier: 'flagship' },
  { id: 'qwen/qwen2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B', tier: 'code' },
  { id: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B', tier: 'flagship' },
  { id: 'meta/llama-3.1-405b-instruct', name: 'Llama 3.1 405B', tier: 'flagship' },
  { id: 'qwen/qwen2.5-72b-instruct', name: 'Qwen 2.5 72B', tier: 'flagship' },
  { id: 'nvidia/llama-3.1-nemotron-51b-instruct', name: 'Nemotron 51B Instruct', tier: 'balanced' },
  { id: 'mistralai/mistral-large-2-instruct', name: 'Mistral Large 2', tier: 'flagship' },
  { id: 'microsoft/phi-4', name: 'Phi-4', tier: 'fast' },
  { id: 'nvidia/nemotron-mini-4b-instruct', name: 'Nemotron Mini 4B', tier: 'fast' },
  { id: 'meta/llama-3.1-8b-instruct', name: 'Llama 3.1 8B', tier: 'fast' },
  { id: 'nvidia/nv-embedqa-e5-v5', name: 'NV EmbedQA (embed only)', tier: 'embed', chat: false },
];

/** Google Gemini late-2026 frontier lineup */
export const GOOGLE_MODELS = [
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', tier: 'flagship' },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', tier: 'flagship' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', tier: 'balanced' },
  { id: 'gemini-helium', name: 'Gemini Helium', tier: 'balanced' },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', tier: 'fast' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', tier: 'fast' },
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash (compat)', tier: 'fast' },
];

/** Anthropic Claude late-2026 lineup */
export const ANTHROPIC_MODELS = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', tier: 'flagship' },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', tier: 'balanced' },
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', tier: 'reasoning' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', tier: 'fast' },
  { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4 (compat)', tier: 'balanced' },
];

/** OpenAI GPT-6 lineup */
export const OPENAI_MODELS = [
  { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', tier: 'flagship' },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', tier: 'balanced' },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', tier: 'balanced' },
  { id: 'gpt-6-luna', name: 'GPT-6 Luna', tier: 'fast' },
  { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini (compat)', tier: 'fast' },
];

/** xAI Grok 4 lineup */
export const XAI_MODELS = [
  { id: 'grok-4.7', name: 'Grok 4.7', tier: 'flagship' },
  { id: 'grok-4.6', name: 'Grok 4.6', tier: 'flagship' },
  { id: 'grok-4.5', name: 'Grok 4.5', tier: 'balanced' },
  { id: 'grok-4.3', name: 'Grok 4.3 (1M ctx)', tier: 'balanced' },
  { id: 'grok-4.20-0309-reasoning', name: 'Grok 4.20 Reasoning', tier: 'reasoning' },
  { id: 'grok-4.20-multi-agent-0309', name: 'Grok 4.20 Multi-Agent', tier: 'flagship' },
  { id: 'grok-3-mini', name: 'Grok 3 Mini (compat)', tier: 'fast' },
];

/** OpenRouter free + auto fallbacks */
export const OPENROUTER_FREE_MODELS = [
  { id: 'openrouter/auto', name: 'OpenRouter Auto', tier: 'auto' },
  { id: 'meta-llama/llama-3.3-70b-instruct:free', name: 'Llama 3.3 70B (free)', tier: 'free' },
  { id: 'deepseek/deepseek-r1:free', name: 'DeepSeek R1 (free)', tier: 'free' },
  { id: 'deepseek/deepseek-chat-v3-0324:free', name: 'DeepSeek Chat V3 (free)', tier: 'free' },
  { id: 'qwen/qwen-2.5-coder-32b-instruct:free', name: 'Qwen Coder 32B (free)', tier: 'free' },
  { id: 'qwen/qwen-2.5-72b-instruct:free', name: 'Qwen 2.5 72B (free)', tier: 'free' },
  { id: 'google/gemma-2-9b-it:free', name: 'Gemma 2 9B (free)', tier: 'free' },
  { id: 'nvidia/llama-3.1-nemotron-70b-instruct:free', name: 'Nemotron 70B (free)', tier: 'free' },
];

/** Provider-specific role defaults so every configured provider maps smartly to each seat */
export const PROVIDER_ROLE_DEFAULTS = {
  nvidia: {
    jarvis: 'nvidia/llama-3.1-nemotron-70b-instruct',
    architect: 'nvidia/llama-3.3-nemotron-super-49b-v1',
    coder: 'qwen/qwen2.5-coder-32b-instruct',
    creative: 'meta/llama-3.3-70b-instruct',
    analyst: 'deepseek-ai/deepseek-r1',
    product: 'nvidia/llama-3.3-nemotron-super-49b-v1',
    devops: 'qwen/qwen2.5-coder-32b-instruct',
    security: 'deepseek-ai/deepseek-v3.1',
    qa: 'microsoft/phi-4',
  },
  google: {
    jarvis: 'gemini-3.8-flash',
    architect: 'gemini-4-neon',
    coder: 'gemini-4-neon',
    creative: 'gemini-4-hydrogen',
    analyst: 'gemini-4-carbon',
    product: 'gemini-4-hydrogen',
    devops: 'gemini-3.8-flash',
    security: 'gemini-4-neon',
    qa: 'gemini-3.8-flash',
  },
  anthropic: {
    jarvis: 'claude-sonnet-5-6',
    architect: 'claude-opus-5-6',
    coder: 'claude-opus-5-6',
    creative: 'claude-sonnet-5-6',
    analyst: 'claude-fable-5-2',
    product: 'claude-sonnet-5-6',
    devops: 'claude-sonnet-5-6',
    security: 'claude-opus-5-6',
    qa: 'claude-haiku-5-5',
  },
  openai: {
    jarvis: 'gpt-6.2-sol',
    architect: 'gpt-6.3-astra',
    coder: 'gpt-6.3-astra',
    creative: 'gpt-6.1-terra',
    analyst: 'gpt-6.3-astra',
    product: 'gpt-6.2-sol',
    devops: 'gpt-6.2-sol',
    security: 'gpt-6.3-astra',
    qa: 'gpt-6-luna',
  },
  xai: {
    jarvis: 'grok-4.5',
    architect: 'grok-4.7',
    coder: 'grok-4.7',
    creative: 'grok-4.5',
    analyst: 'grok-4.20-0309-reasoning',
    product: 'grok-4.6',
    devops: 'grok-4.6',
    security: 'grok-4.20-0309-reasoning',
    qa: 'grok-4.5',
  },
  openrouter: {
    jarvis: 'openrouter/auto',
    architect: 'openrouter/auto',
    coder: 'qwen/qwen-2.5-coder-32b-instruct:free',
    creative: 'meta-llama/llama-3.3-70b-instruct:free',
    analyst: 'deepseek/deepseek-r1:free',
    product: 'meta-llama/llama-3.3-70b-instruct:free',
    devops: 'qwen/qwen-2.5-coder-32b-instruct:free',
    security: 'deepseek/deepseek-chat-v3-0324:free',
    qa: 'openrouter/auto',
  },
};

/** Default board member → preferred NVIDIA model (compat export) */
export const DEFAULT_ROLE_MODELS = Object.fromEntries(
  Object.entries(PROVIDER_ROLE_DEFAULTS.nvidia).map(([role, model]) => [role, { provider: 'nvidia', model }])
);

/** Priority order when auto-routing across configured providers */
export const AUTO_PROVIDER_PRIORITY = ['nvidia', 'google', 'anthropic', 'openai', 'xai', 'openrouter'];

export const FAST_PROBE_MODELS = {
  nvidia: 'nvidia/nemotron-mini-4b-instruct',
  google: 'gemini-3.5-flash-lite',
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
  xai: 'grok-4.5',
  openrouter: 'openrouter/auto',
};

export const VOICE_PROVIDERS = {
  xai: {
    id: 'xai',
    name: 'Grok Voice Agent',
    envKey: 'XAI_API_KEY',
    description: 'xAI Speech-to-Speech · tools · web/X search · MCP',
    primary: true,
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini Live',
    envKey: 'GEMINI_API_KEY',
    description: 'Google Gemini 4 Live bidirectional native audio (ephemeral token)',
  },
  openai: {
    id: 'openai',
    name: 'ChatGPT Voice (Realtime)',
    envKey: 'OPENAI_API_KEY',
    description: 'OpenAI Realtime API speech-to-speech',
  },
};

export function getServerKey(providerId) {
  const p = PROVIDERS[providerId];
  if (!p) return null;
  return env(p.envKey) || null;
}

export function resolveKey(providerId, clientKeys = {}) {
  if (clientKeys && clientKeys[providerId]) return String(clientKeys[providerId]).trim();
  if (providerId === 'google' && clientKeys?.gemini) return String(clientKeys.gemini).trim();
  return getServerKey(providerId);
}

export function getConfiguredProviders(clientKeys = {}) {
  return AUTO_PROVIDER_PRIORITY.filter((id) => !!resolveKey(id, clientKeys));
}

export function getActivePrimaryProvider(clientKeys = {}) {
  return getConfiguredProviders(clientKeys)[0] || 'nvidia';
}

export function getEffectiveRoleModels(roleModels = {}, clientKeys = {}) {
  const primary = getActivePrimaryProvider(clientKeys);
  const defaults = PROVIDER_ROLE_DEFAULTS[primary] || PROVIDER_ROLE_DEFAULTS.nvidia;
  const out = {};
  for (const role of Object.keys(PROVIDER_ROLE_DEFAULTS.nvidia)) {
    const userPref = roleModels[role];
    if (userPref?.provider && userPref?.model && resolveKey(userPref.provider, clientKeys)) {
      out[role] = userPref;
    } else {
      out[role] = { provider: primary, model: defaults[role] || catalogForProvider(primary)[0]?.id };
    }
  }
  return out;
}

export function catalogForProvider(providerId) {
  switch (providerId) {
    case 'nvidia':
      return NVIDIA_CURATED_MODELS.filter((m) => m.chat !== false);
    case 'google':
      return GOOGLE_MODELS;
    case 'anthropic':
      return ANTHROPIC_MODELS;
    case 'openai':
      return OPENAI_MODELS;
    case 'xai':
      return XAI_MODELS;
    case 'openrouter':
      return OPENROUTER_FREE_MODELS;
    default:
      return [];
  }
}

export function staticModelCatalog() {
  return Object.values(PROVIDERS).map((p) => ({
    ...p,
    configured: !!getServerKey(p.id),
    models: catalogForProvider(p.id),
  }));
}

export default {
  PROVIDERS,
  NVIDIA_CURATED_MODELS,
  GOOGLE_MODELS,
  ANTHROPIC_MODELS,
  OPENAI_MODELS,
  XAI_MODELS,
  OPENROUTER_FREE_MODELS,
  PROVIDER_ROLE_DEFAULTS,
  DEFAULT_ROLE_MODELS,
  AUTO_PROVIDER_PRIORITY,
  FAST_PROBE_MODELS,
  VOICE_PROVIDERS,
  getServerKey,
  resolveKey,
  getConfiguredProviders,
  getActivePrimaryProvider,
  getEffectiveRoleModels,
  catalogForProvider,
  staticModelCatalog,
};
