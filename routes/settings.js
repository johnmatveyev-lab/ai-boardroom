/**
 * settings.js — Public settings schema, capability probe & universal key tester (v3.0)
 */

import { Router } from 'express';
import {
  PROVIDERS,
  VOICE_PROVIDERS,
  FAST_PROBE_MODELS,
  resolveKey,
  getServerKey,
  getActivePrimaryProvider,
  getEffectiveRoleModels,
} from '../utils/providers.js';
import { extractClientKeys } from '../utils/client_keys.js';
import { env } from '../utils/env.js';
import { authEnabled } from '../utils/auth.js';

const router = Router();

router.get('/', (req, res) => {
  const clientKeys = extractClientKeys(req);

  const providers = Object.values(PROVIDERS).map((p) => ({
    id: p.id,
    name: p.name,
    primary: !!p.primary,
    description: p.description,
    color: p.color,
    envKey: p.envKey,
    serverConfigured: !!getServerKey(p.id),
    clientConfigured: !!clientKeys[p.id],
    configured: !!resolveKey(p.id, clientKeys),
  }));

  const voice = Object.values(VOICE_PROVIDERS).map((v) => ({
    id: v.id,
    name: v.name,
    description: v.description,
    envKey: v.envKey,
    serverConfigured: !!env(v.envKey),
    clientConfigured: !!(clientKeys[v.id] || (v.id === 'gemini' && clientKeys.google)),
    configured:
      !!env(v.envKey) ||
      !!clientKeys[v.id] ||
      (v.id === 'gemini' && !!clientKeys.google),
  }));

  const effectiveDefaults = getEffectiveRoleModels({}, clientKeys);

  res.json({
    version: '3.0.0',
    primaryProvider: getActivePrimaryProvider(clientKeys),
    authRequired: authEnabled(),
    providers,
    voice,
    defaultRoleModels: effectiveDefaults,
    roles: Object.keys(effectiveDefaults),
    notes: [
      'API keys entered in Settings stay in your browser (localStorage) and override empty server keys.',
      'Server environment keys (Vercel / .env) are used automatically when browser keys are empty.',
      'Smart routing automatically selects your highest-tier configured provider.',
    ],
    timestamp: new Date().toISOString(),
  });
});

// POST /api/settings/test-key — validate ANY provider key (browser key OR server key if apiKey omitted)
router.post('/test-key', async (req, res) => {
  const started = Date.now();
  try {
    const { provider, apiKey, model } = req.body || {};
    if (!provider || !PROVIDERS[provider]) {
      return res.status(400).json({ ok: false, error: 'Valid provider is required' });
    }

    const clientKeys = extractClientKeys(req);
    const mergedKeys = apiKey ? { ...clientKeys, [provider]: String(apiKey).trim() } : clientKeys;
    const effectiveKey = resolveKey(provider, mergedKeys);
    if (!effectiveKey) {
      return res.status(400).json({ ok: false, error: `No API key provided or configured on server for ${provider}` });
    }

    const { routeToLLM } = await import('../utils/llm_router.js');
    const testModel = model || FAST_PROBE_MODELS[provider];

    const result = await routeToLLM({
      prompt: 'Reply with exactly: OK',
      role: 'jarvis',
      provider,
      model: testModel,
      clientKeys: mergedKeys,
      temperature: 0,
      maxTokens: 16,
    });

    res.json({
      ok: true,
      provider: result.provider,
      model: result.model,
      durationMs: result.durationMs || Date.now() - started,
      sample: String(result.content).slice(0, 120),
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message, durationMs: Date.now() - started });
  }
});

export default router;
