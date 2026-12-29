/**
 * models.js — Live & frontier model catalog (v3.0)
 */

import { Router } from 'express';
import {
  PROVIDERS,
  staticModelCatalog,
  NVIDIA_CURATED_MODELS,
  resolveKey,
  catalogForProvider,
  getActivePrimaryProvider,
} from '../utils/providers.js';
import { extractClientKeys } from '../utils/client_keys.js';
import { env } from '../utils/env.js';

const router = Router();

async function fetchNvidiaModels(apiKey) {
  const base = env('NVIDIA_BASE_URL', 'https://integrate.api.nvidia.com/v1').replace(/\/$/, '');
  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(8000) : undefined,
  });
  if (!res.ok) throw new Error(`NVIDIA models ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return list
    .map((m) => {
      const id = m.id || m.name;
      if (!id) return null;
      const lower = String(id).toLowerCase();
      if (lower.includes('embed') || lower.includes('rerank') || lower.includes('retrieval')) {
        return { id, name: id.split('/').pop(), tier: 'embed', chat: false };
      }
      return { id, name: id.split('/').pop(), tier: 'catalog', chat: true };
    })
    .filter(Boolean);
}

// GET /api/models — full catalog with live NVIDIA discovery when keyed
router.get('/', async (req, res) => {
  const clientKeys = extractClientKeys(req);
  const catalog = staticModelCatalog().map((p) => ({
    ...p,
    serverConfigured: !!p.configured,
    clientConfigured: !!clientKeys[p.id],
    configured: !!resolveKey(p.id, clientKeys),
  }));

  const nvidiaKey = resolveKey('nvidia', clientKeys);
  if (nvidiaKey) {
    try {
      const live = await fetchNvidiaModels(nvidiaKey);
      const chatModels = live.filter((m) => m.chat !== false);
      const nvidiaEntry = catalog.find((c) => c.id === 'nvidia');
      if (nvidiaEntry && chatModels.length) {
        const ids = new Set(chatModels.map((m) => m.id));
        const extras = NVIDIA_CURATED_MODELS.filter((m) => m.chat !== false && !ids.has(m.id));
        nvidiaEntry.models = [...chatModels, ...extras];
        nvidiaEntry.live = true;
        nvidiaEntry.liveCount = chatModels.length;
      }
    } catch (err) {
      console.warn('[models] NVIDIA live catalog failed:', err.message);
      const nvidiaEntry = catalog.find((c) => c.id === 'nvidia');
      if (nvidiaEntry) {
        nvidiaEntry.live = false;
        nvidiaEntry.liveError = err.message;
      }
    }
  }

  res.json({
    providers: catalog,
    primary: getActivePrimaryProvider(clientKeys),
    timestamp: new Date().toISOString(),
  });
});

router.get('/providers', (req, res) => {
  const clientKeys = extractClientKeys(req);
  res.json({
    primary: getActivePrimaryProvider(clientKeys),
    providers: Object.values(PROVIDERS).map((p) => ({
      id: p.id,
      name: p.name,
      primary: !!p.primary,
      configured: !!resolveKey(p.id, clientKeys),
      color: p.color,
      description: p.description,
    })),
  });
});

router.get('/:provider', async (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) {
    return res.status(404).json({ error: 'Unknown provider' });
  }
  const clientKeys = extractClientKeys(req);
  let models = catalogForProvider(provider);
  let live = false;
  if (provider === 'nvidia' && resolveKey('nvidia', clientKeys)) {
    try {
      const liveModels = await fetchNvidiaModels(resolveKey('nvidia', clientKeys));
      models = liveModels.filter((m) => m.chat !== false);
      live = true;
    } catch {
      /* curated fallback */
    }
  }
  res.json({ provider, models, live, configured: !!resolveKey(provider, clientKeys) });
});

export default router;
