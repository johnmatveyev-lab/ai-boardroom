/**
 * settings.js — Providers, dynamic model selector, per-provider tests, server lock key & voice config (v3.0)
 */
(() => {
  const STORAGE_KEY = 'ai_boardroom_settings_v2';
  const escHtml = (s) => window.__boardroomUtils?.escapeHtml?.(s) ?? String(s ?? '');
  const escAttr = (s) => window.__boardroomUtils?.escapeAttr?.(s) ?? String(s ?? '');

  const DEFAULT_VOICE_AGENT = {
    provider: 'xai',
    model: 'grok-voice-latest',
    voice: 'eve',
    customVoiceId: '',
    instructions: '',
    reasoningEffort: 'high',
    outputSpeed: 1.0,
    languageHint: 'en',
    greetOnConnect: true,
    greetText: 'Hello Sir — Boardroom voice online. How can I help?',
    vadEnabled: true,
    vadThreshold: 0.85,
    silenceDurationMs: 700,
    prefixPaddingMs: 333,
    idleTimeoutMs: 0,
    sampleRate: 24000,
    tools: {
      webSearch: true,
      xSearch: true,
      fileSearch: false,
      boardroomFunctions: true,
    },
    webSearch: {
      allowedDomains: '',
      excludedDomains: '',
      enableImageUnderstanding: true,
      country: '',
      city: '',
    },
    xSearch: {
      allowedHandles: '',
      excludedHandles: '',
      fromDate: '',
      toDate: '',
      enableImageUnderstanding: true,
      enableVideoUnderstanding: false,
    },
    fileSearch: {
      vectorStoreIds: '',
      maxNumResults: 8,
    },
    mcpServers: [],
    replaceMap: '',
  };

  const DEFAULTS = {
    providerKeys: {
      nvidia: '',
      google: '',
      anthropic: '',
      openai: '',
      xai: '',
      openrouter: '',
    },
    boardroomApiKey: '',
    roleModels: {},
    voiceProvider: 'xai',
    globalProvider: '',
    globalModel: '',
    voiceAgent: structuredClone(DEFAULT_VOICE_AGENT),
    privacyAck: false,
  };

  let lastCatalog = { providers: [], primary: 'nvidia' };

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULTS);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULTS),
        ...parsed,
        providerKeys: { ...DEFAULTS.providerKeys, ...(parsed.providerKeys || {}) },
        voiceAgent: {
          ...structuredClone(DEFAULT_VOICE_AGENT),
          ...(parsed.voiceAgent || {}),
          tools: { ...DEFAULT_VOICE_AGENT.tools, ...(parsed.voiceAgent?.tools || {}) },
          webSearch: { ...DEFAULT_VOICE_AGENT.webSearch, ...(parsed.voiceAgent?.webSearch || {}) },
          xSearch: { ...DEFAULT_VOICE_AGENT.xSearch, ...(parsed.voiceAgent?.xSearch || {}) },
          fileSearch: { ...DEFAULT_VOICE_AGENT.fileSearch, ...(parsed.voiceAgent?.fileSearch || {}) },
        },
      };
    } catch {
      return structuredClone(DEFAULTS);
    }
  }

  function save(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent('boardroom:settings', { detail: state }));
  }

  function getSettings() {
    return load();
  }

  function getProviderKeysHeader() {
    const { providerKeys } = load();
    const cleaned = {};
    for (const [k, v] of Object.entries(providerKeys || {})) {
      if (v && String(v).trim()) cleaned[k] = String(v).trim();
    }
    if (!Object.keys(cleaned).length) return {};
    return {
      'X-Provider-Keys': btoa(unescape(encodeURIComponent(JSON.stringify(cleaned)))),
    };
  }

  /** Returns provider keys header + optional X-API-Key lock key for protected write endpoints. */
  function getAuthHeaders() {
    const hdrs = { ...getProviderKeysHeader() };
    const { boardroomApiKey } = load();
    if (boardroomApiKey && String(boardroomApiKey).trim()) {
      hdrs['X-API-Key'] = String(boardroomApiKey).trim();
    }
    return hdrs;
  }

  function apiFetch(url, options = {}) {
    return fetch(url, {
      ...options,
      headers: { ...getAuthHeaders(), ...(options.headers || {}) },
    });
  }

  function disconnectAll() {
    localStorage.removeItem(STORAGE_KEY);
    try {
      ['ai_boardroom_settings', 'ai_boardroom_keys', 'gemini_api_key', 'openai_api_key', 'xai_api_key'].forEach((k) =>
        localStorage.removeItem(k)
      );
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent('boardroom:settings', { detail: load() }));
  }

  function populateGlobalModels(providerId, selectedModel = '') {
    const sel = document.getElementById('globalModelSelect');
    if (!sel) return;
    const targetProvider = providerId || lastCatalog.primary || 'nvidia';
    const entry = (lastCatalog.providers || []).find((p) => p.id === targetProvider);
    const models = entry?.models || [];
    const options = models
      .map(
        (m) =>
          `<option value="${escAttr(m.id)}" ${selectedModel === m.id ? 'selected' : ''}>${escHtml(m.name || m.id)}${m.tier ? ' · ' + escHtml(m.tier) : ''}</option>`
      )
      .join('');
    sel.innerHTML = `<option value="">Auto (best seat default)</option>${options}`;
    if (selectedModel && models.some((m) => m.id === selectedModel)) {
      sel.value = selectedModel;
    } else {
      sel.value = '';
    }
  }

  async function testSingleProvider(providerId, resultEl) {
    const state = collectForm();
    save(state);
    if (resultEl) {
      resultEl.textContent = 'Testing…';
      resultEl.className = 'provider-test-msg';
    }
    try {
      const res = await fetch('/api/settings/test-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          provider: providerId,
          apiKey: state.providerKeys[providerId] || undefined,
        }),
      });
      const data = await res.json();
      if (resultEl) {
        if (data.ok) {
          const ms = data.durationMs ? ` · ${data.durationMs}ms` : '';
          resultEl.textContent = `OK · ${data.model}${ms}`;
          resultEl.className = 'provider-test-msg is-ok';
        } else {
          resultEl.textContent = `Fail: ${String(data.error || 'Error').slice(0, 80)}`;
          resultEl.className = 'provider-test-msg is-err';
        }
      }
    } catch (e) {
      if (resultEl) {
        resultEl.textContent = `Error: ${e.message}`;
        resultEl.className = 'provider-test-msg is-err';
      }
    }
  }

  function initSettings() {
    const btn = document.getElementById('settingsBtn');
    const modal = document.getElementById('settingsModal');
    const closeBtn = document.getElementById('settingsClose');
    if (!btn || !modal) return;

    btn.addEventListener('click', () => {
      modal.hidden = false;
      renderSettings();
    });
    closeBtn?.addEventListener('click', () => {
      modal.hidden = true;
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });

    document.getElementById('settingsSave')?.addEventListener('click', () => {
      const state = collectForm();
      save(state);
      const status = document.getElementById('settingsStatus');
      if (status) {
        status.textContent = 'Saved on this device';
        setTimeout(() => (status.textContent = ''), 2500);
      }
      window.__boardroom?.reloadStatus?.();
      window.__boardroom?.loadBoardMembers?.();
      renderSettings();
    });

    document.getElementById('settingsDisconnectAll')?.addEventListener('click', () => {
      if (!confirm('Clear all API keys and local settings from this browser?')) return;
      disconnectAll();
      const status = document.getElementById('settingsStatus');
      if (status) status.textContent = 'Cleared all local keys';
      window.__boardroom?.reloadStatus?.();
      window.__boardroom?.loadBoardMembers?.();
      renderSettings();
    });

    document.getElementById('settingsTestVoice')?.addEventListener('click', async () => {
      const state = collectForm();
      save(state);
      const status = document.getElementById('settingsStatus');
      const vp = state.voiceProvider || 'xai';
      if (status) status.textContent = `Testing ${vp} voice token…`;
      try {
        const res = await fetch('/api/voice/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({
            provider: vp,
            voiceAgent: state.voiceAgent,
          }),
        });
        const data = await res.json();
        if (status) {
          status.textContent = res.ok
            ? `Voice OK · ${data.provider} · ${data.model || data.protocol}${data.ephemeral ? ' (ephemeral)' : ''}`
            : `Voice fail: ${data.message || data.error}`;
        }
      } catch (e) {
        if (status) status.textContent = e.message;
      }
    });

    // Delegated events inside settingsBody
    const body = document.getElementById('settingsBody');
    body?.addEventListener('click', (e) => {
      const testBtn = e.target.closest('[data-test-provider]');
      if (testBtn) {
        const pid = testBtn.getAttribute('data-test-provider');
        const msgEl = document.getElementById(`test_msg_${pid}`);
        testSingleProvider(pid, msgEl);
      }
    });

    body?.addEventListener('change', (e) => {
      if (e.target?.id === 'globalProviderSelect') {
        populateGlobalModels(e.target.value, '');
      }
    });
  }

  function collectForm() {
    const state = load();
    for (const id of Object.keys(state.providerKeys)) {
      const el = document.getElementById(`key_${id}`);
      if (el) state.providerKeys[id] = el.value.trim();
    }
    const lockEl = document.getElementById('boardroomApiKeyInput');
    if (lockEl) state.boardroomApiKey = lockEl.value.trim();

    const voice = document.getElementById('voiceProviderSelect');
    if (voice) state.voiceProvider = voice.value;
    const gp = document.getElementById('globalProviderSelect');
    if (gp) state.globalProvider = gp.value;
    const gm = document.getElementById('globalModelSelect');
    if (gm) state.globalModel = gm.value;

    document.querySelectorAll('[data-role-model]').forEach((sel) => {
      const role = sel.dataset.roleModel;
      const val = sel.value;
      if (!val) {
        delete state.roleModels[role];
        return;
      }
      const [provider, ...rest] = val.split('::');
      state.roleModels[role] = { provider, model: rest.join('::') };
    });

    const va = state.voiceAgent || structuredClone(DEFAULT_VOICE_AGENT);
    const g = (id) => document.getElementById(id);
    if (g('va_model')) va.model = g('va_model').value;
    if (g('va_voice')) va.voice = g('va_voice').value;
    if (g('va_customVoiceId')) va.customVoiceId = g('va_customVoiceId').value.trim();
    if (g('va_instructions')) va.instructions = g('va_instructions').value;
    if (g('va_reasoningEffort')) va.reasoningEffort = g('va_reasoningEffort').value;
    if (g('va_outputSpeed')) va.outputSpeed = Number(g('va_outputSpeed').value) || 1;
    if (g('va_languageHint')) va.languageHint = g('va_languageHint').value.trim() || 'en';
    if (g('va_greetOnConnect')) va.greetOnConnect = g('va_greetOnConnect').checked;
    if (g('va_greetText')) va.greetText = g('va_greetText').value;
    if (g('va_vadEnabled')) va.vadEnabled = g('va_vadEnabled').checked;
    if (g('va_vadThreshold')) va.vadThreshold = Number(g('va_vadThreshold').value);
    if (g('va_silenceDurationMs')) va.silenceDurationMs = Number(g('va_silenceDurationMs').value);
    if (g('va_prefixPaddingMs')) va.prefixPaddingMs = Number(g('va_prefixPaddingMs').value);
    if (g('va_idleTimeoutMs')) va.idleTimeoutMs = Number(g('va_idleTimeoutMs').value);
    if (g('va_sampleRate')) va.sampleRate = Number(g('va_sampleRate').value);

    va.tools = va.tools || {};
    if (g('va_tool_web')) va.tools.webSearch = g('va_tool_web').checked;
    if (g('va_tool_x')) va.tools.xSearch = g('va_tool_x').checked;
    if (g('va_tool_file')) va.tools.fileSearch = g('va_tool_file').checked;
    if (g('va_tool_board')) va.tools.boardroomFunctions = g('va_tool_board').checked;

    va.webSearch = va.webSearch || {};
    if (g('va_ws_allowed')) va.webSearch.allowedDomains = g('va_ws_allowed').value;
    if (g('va_ws_excluded')) va.webSearch.excludedDomains = g('va_ws_excluded').value;
    if (g('va_ws_images')) va.webSearch.enableImageUnderstanding = g('va_ws_images').checked;
    if (g('va_ws_country')) va.webSearch.country = g('va_ws_country').value.trim();
    if (g('va_ws_city')) va.webSearch.city = g('va_ws_city').value.trim();

    va.xSearch = va.xSearch || {};
    if (g('va_xs_allowed')) va.xSearch.allowedHandles = g('va_xs_allowed').value;
    if (g('va_xs_excluded')) va.xSearch.excludedHandles = g('va_xs_excluded').value;
    if (g('va_xs_from')) va.xSearch.fromDate = g('va_xs_from').value;
    if (g('va_xs_to')) va.xSearch.toDate = g('va_xs_to').value;
    if (g('va_xs_images')) va.xSearch.enableImageUnderstanding = g('va_xs_images').checked;
    if (g('va_xs_video')) va.xSearch.enableVideoUnderstanding = g('va_xs_video').checked;

    va.fileSearch = va.fileSearch || {};
    if (g('va_fs_ids')) va.fileSearch.vectorStoreIds = g('va_fs_ids').value;
    if (g('va_fs_max')) va.fileSearch.maxNumResults = Number(g('va_fs_max').value) || 8;

    if (g('va_mcp_json')) {
      try {
        const raw = g('va_mcp_json').value.trim();
        va.mcpServers = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(va.mcpServers)) va.mcpServers = [];
      } catch {
        /* keep previous */
      }
    }
    if (g('va_replaceMap')) va.replaceMap = g('va_replaceMap').value;
    va.provider = state.voiceProvider || 'xai';
    state.voiceAgent = va;
    return state;
  }

  async function renderSettings() {
    const state = load();
    const body = document.getElementById('settingsBody');
    if (!body) return;

    let catalog = { providers: [], primary: 'nvidia' };
    let serverSettings = { authRequired: false, voice: [] };
    let voiceOpts = null;

    const [modelsRes, settingsRes, voiceRes] = await Promise.allSettled([
      apiFetch('/api/models').then((r) => r.json()),
      apiFetch('/api/settings').then((r) => r.json()),
      apiFetch('/api/voice/options').then((r) => r.json()),
    ]);
    if (modelsRes.status === 'fulfilled' && modelsRes.value?.providers) catalog = modelsRes.value;
    if (settingsRes.status === 'fulfilled' && settingsRes.value) serverSettings = settingsRes.value;
    if (voiceRes.status === 'fulfilled' && voiceRes.value) {
      voiceOpts = voiceRes.value;
    } else {
      voiceOpts = {
        models: [
          { id: 'grok-voice-latest', name: 'Grok Voice Latest' },
          { id: 'grok-voice-think-fast-2.0', name: 'Think Fast 2.0' },
        ],
        voices: [
          { id: 'eve', name: 'Eve' },
          { id: 'ara', name: 'Ara' },
          { id: 'rex', name: 'Rex' },
          { id: 'sal', name: 'Sal' },
          { id: 'leo', name: 'Leo' },
        ],
        boardroomTools: [],
      };
    }
    lastCatalog = catalog;

    const configuredProviders = (catalog.providers || []).filter((p) => p.configured || state.providerKeys[p.id]);
    const anyVoice = (serverSettings.voice || []).some((v) => v.configured);
    const readySteps = [
      { title: 'LLM Provider Ready', done: configuredProviders.length > 0, detail: configuredProviders.length ? configuredProviders.map((p) => p.name).join(', ') : 'Add any provider key below (Gemini, NVIDIA, Anthropic, OpenAI, xAI, or OpenRouter)' },
      { title: 'Live Voice Ready (optional)', done: anyVoice, detail: anyVoice ? 'Voice engine configured' : 'Add xAI, Gemini, or OpenAI key for live speech-to-speech' },
      { title: 'Write Auth Key', done: !serverSettings.authRequired || !!state.boardroomApiKey, detail: serverSettings.authRequired ? (state.boardroomApiKey ? 'Lock key set in browser' : 'Server requires BOARDROOM_API_KEY for vault/canvas/upload writes') : 'Open local mode (no lock key required)' },
    ];
    const doneCount = readySteps.filter((s) => s.done).length;
    const pct = Math.round((doneCount / readySteps.length) * 100);

    const providerGuides = {
      nvidia: { label: 'build.nvidia.com', href: 'https://build.nvidia.com' },
      google: { label: 'aistudio.google.com/apikey', href: 'https://aistudio.google.com/apikey' },
      anthropic: { label: 'console.anthropic.com', href: 'https://console.anthropic.com' },
      openai: { label: 'platform.openai.com/api-keys', href: 'https://platform.openai.com/api-keys' },
      xai: { label: 'console.x.ai', href: 'https://console.x.ai' },
      openrouter: { label: 'openrouter.ai/keys', href: 'https://openrouter.ai/keys' },
    };

    const providerBlocks = (catalog.providers || [])
      .map((p) => {
        const val = state.providerKeys[p.id] || '';
        const isServer = !!p.serverConfigured;
        const isClient = !!val;
        const badgeText = isClient ? 'Browser key' : isServer ? 'Server env' : 'Not set';
        const badgeCls = isClient || isServer ? 'ready' : 'empty';
        const guide = providerGuides[p.id];
        return `
          <div class="settings-card" id="card_${escAttr(p.id)}">
            <div class="settings-card-head">
              <span class="settings-provider-dot" style="background:${escAttr(p.color || '#888')}"></span>
              <div>
                <strong>${escHtml(p.name)}${catalog.primary === p.id ? ' · Active Primary' : ''}</strong>
                <p>${escHtml(p.description || '')}</p>
                ${guide ? `<a class="settings-guide-link" href="${escAttr(guide.href)}" target="_blank" rel="noopener noreferrer">${escHtml(guide.label)}</a>` : ''}
              </div>
              <span class="settings-badge settings-badge--${badgeCls}">${escHtml(badgeText)}</span>
            </div>
            <label class="settings-label" for="key_${escAttr(p.id)}">API Key (${escHtml(p.envKey || p.id)})</label>
            <div class="settings-key-row">
              <input class="settings-input" id="key_${escAttr(p.id)}" type="password" autocomplete="off"
                placeholder="${isServer ? 'Using server key (paste to override)' : 'Paste key — stays in this browser'}"
                value="${escAttr(val)}" />
              <button type="button" class="settings-btn settings-btn--sm" data-test-provider="${escAttr(p.id)}">Test</button>
            </div>
            <div class="provider-test-msg" id="test_msg_${escAttr(p.id)}"></div>
          </div>`;
      })
      .join('');

    const activeGlobalProvider = state.globalProvider || catalog.primary || 'nvidia';
    const providerSelectOpts = (catalog.providers || [])
      .map(
        (p) =>
          `<option value="${escAttr(p.id)}" ${activeGlobalProvider === p.id ? 'selected' : ''}>${escHtml(p.name)}${p.configured ? ' ✓' : ''}</option>`
      )
      .join('');

    const roles = ['jarvis', 'architect', 'coder', 'creative', 'analyst', 'product', 'devops', 'security', 'qa'];
    const roleRows = roles
      .map((role) => {
        const pref = state.roleModels[role];
        const current = pref ? `${pref.provider}::${pref.model}` : '';
        const opts = (catalog.providers || [])
          .map(
            (p) =>
              `<optgroup label="${escAttr(p.name)}">${(p.models || [])
                .map((m) => {
                  const v = `${p.id}::${m.id}`;
                  return `<option value="${escAttr(v)}" ${v === current ? 'selected' : ''}>${escHtml(m.name || m.id)}</option>`;
                })
                .join('')}</optgroup>`
          )
          .join('');
        return `
          <div class="settings-role-row">
            <span class="settings-role-name">${escHtml(role)}</span>
            <select class="settings-select" data-role-model="${escAttr(role)}">
              <option value="">Auto (${escHtml(catalog.primary || 'best')} default)</option>
              ${opts}
            </select>
          </div>`;
      })
      .join('');

    const va = state.voiceAgent || DEFAULT_VOICE_AGENT;
    const modelOpts = (voiceOpts.models || [])
      .map((m) => `<option value="${escAttr(m.id)}" ${va.model === m.id ? 'selected' : ''}>${escHtml(m.name || m.id)}</option>`)
      .join('');
    const voiceOptsHtml = (voiceOpts.voices || [])
      .map(
        (v) =>
          `<option value="${escAttr(v.id)}" ${va.voice === v.id ? 'selected' : ''}>${escHtml(v.name || v.id)}${v.note ? ' · ' + escHtml(v.note) : ''}</option>`
      )
      .join('');
    const boardToolsList = (voiceOpts.boardroomTools || [])
      .map((t) => `<li><code>${escHtml(t.name)}</code> — ${escHtml(t.description || '')}</li>`)
      .join('');
    const mcpJson = JSON.stringify(va.mcpServers || [], null, 2);

    body.innerHTML = `
      <section class="settings-section settings-section--checklist">
        <h3>Readiness Status</h3>
        <div class="checklist-progress">
          <div class="checklist-progress-bar" style="width:${pct}%"></div>
        </div>
        <div class="checklist-meta">${doneCount} / ${readySteps.length} ready · Active primary: <strong>${escHtml(catalog.primary || 'none')}</strong></div>
        <ol class="setup-checklist">
          ${readySteps
            .map(
              (s, i) => `
            <li class="setup-step ${s.done ? 'is-done' : ''}">
              <span class="setup-step-num">${s.done ? '✓' : i + 1}</span>
              <div class="setup-step-body">
                <strong>${escHtml(s.title)}</strong>
                <p>${escHtml(s.detail)}</p>
              </div>
            </li>`
            )
            .join('')}
        </ol>
      </section>

      <section class="settings-section">
        <h3>1 · Provider API keys</h3>
        <p class="settings-help">Browser keys stay in <strong>this browser only</strong> and override empty server env vars. Click <strong>Test</strong> on any card to verify connectivity & latency.</p>
        <div class="settings-grid">${providerBlocks}</div>
      </section>

      <section class="settings-section">
        <h3>2 · Default chat provider & model</h3>
        <p class="settings-help">Pick a global model override or leave on Auto to let each Board Member use their optimized frontier model.</p>
        <div class="settings-inline">
          <select class="settings-select" id="globalProviderSelect" aria-label="Default provider">
            ${providerSelectOpts}
          </select>
          <select class="settings-select" id="globalModelSelect" aria-label="Default model">
            <option value="">Auto (best seat default)</option>
          </select>
        </div>
      </section>

      <section class="settings-section">
        <h3>3 · Per-seat board models</h3>
        <div class="settings-roles">${roleRows}</div>
      </section>

      <section class="settings-section">
        <h3>4 · Server Lock Key (optional write auth)</h3>
        <p class="settings-help">Required only when your deployment sets <code>BOARDROOM_API_KEY</code> to protect vault writes, canvas saves, and file uploads.</p>
        <label class="settings-label" for="boardroomApiKeyInput">X-API-Key (${serverSettings.authRequired ? 'Required by server' : 'Not enforced on this server'})</label>
        <input class="settings-input" id="boardroomApiKeyInput" type="password" autocomplete="off"
          placeholder="Paste BOARDROOM_API_KEY to unlock authenticated writes"
          value="${escAttr(state.boardroomApiKey || '')}" />
      </section>

      <section class="settings-section settings-section--voice">
        <h3>5 · Live Voice Agent</h3>
        <p class="settings-help">Speech-to-speech voice via xAI Grok Voice, Google Gemini 4 Live (ephemeral token), or OpenAI Realtime.</p>

        <label class="settings-label" for="voiceProviderSelect">Voice engine</label>
        <select class="settings-select" id="voiceProviderSelect">
          <option value="xai" ${state.voiceProvider === 'xai' ? 'selected' : ''}>Grok Voice Agent (xAI)</option>
          <option value="gemini" ${state.voiceProvider === 'gemini' ? 'selected' : ''}>Gemini 4 Live (Google)</option>
          <option value="openai" ${state.voiceProvider === 'openai' ? 'selected' : ''}>ChatGPT Voice (OpenAI Realtime)</option>
        </select>

        <div class="settings-inline" style="margin-top:12px">
          <div>
            <label class="settings-label">Grok Voice model</label>
            <select class="settings-select" id="va_model">${modelOpts}</select>
          </div>
          <div>
            <label class="settings-label">Voice persona</label>
            <select class="settings-select" id="va_voice">${voiceOptsHtml}</select>
          </div>
        </div>

        <label class="settings-label">Custom voice ID (optional)</label>
        <input class="settings-input" id="va_customVoiceId" type="text" placeholder="voice_id from console.x.ai"
          value="${escAttr(va.customVoiceId || '')}" />

        <label class="settings-label">System prompt / instructions</label>
        <textarea class="settings-input settings-textarea" id="va_instructions" rows="3"
          placeholder="You are JARVIS…">${escHtml(va.instructions || '')}</textarea>

        <div class="settings-inline">
          <div>
            <label class="settings-label">Reasoning effort</label>
            <select class="settings-select" id="va_reasoningEffort">
              <option value="high" ${va.reasoningEffort === 'high' ? 'selected' : ''}>High</option>
              <option value="none" ${va.reasoningEffort === 'none' ? 'selected' : ''}>None</option>
            </select>
          </div>
          <div>
            <label class="settings-label">Speech speed</label>
            <input class="settings-input" id="va_outputSpeed" type="number" min="0.7" max="1.5" step="0.05"
              value="${escAttr(va.outputSpeed ?? 1)}" />
          </div>
          <div>
            <label class="settings-label">Language hint</label>
            <input class="settings-input" id="va_languageHint" type="text" value="${escAttr(va.languageHint || 'en')}" />
          </div>
          <div>
            <label class="settings-label">Sample rate</label>
            <select class="settings-select" id="va_sampleRate">
              ${[16000, 24000, 48000]
                .map((r) => `<option value="${r}" ${(va.sampleRate || 24000) === r ? 'selected' : ''}>${r} Hz</option>`)
                .join('')}
            </select>
          </div>
        </div>

        <div class="settings-check-row">
          <label class="settings-check"><input type="checkbox" id="va_greetOnConnect" ${va.greetOnConnect !== false ? 'checked' : ''}/> Greet on connect</label>
          <label class="settings-check"><input type="checkbox" id="va_vadEnabled" ${va.vadEnabled !== false ? 'checked' : ''}/> Server VAD</label>
        </div>
        <label class="settings-label">Greeting prompt</label>
        <input class="settings-input" id="va_greetText" type="text" value="${escAttr(va.greetText || '')}" />

        <h4 class="settings-subhead">Built-in voice tools</h4>
        <div class="settings-check-grid">
          <label class="settings-check"><input type="checkbox" id="va_tool_web" ${va.tools?.webSearch !== false ? 'checked' : ''}/> Web Search</label>
          <label class="settings-check"><input type="checkbox" id="va_tool_x" ${va.tools?.xSearch !== false ? 'checked' : ''}/> X Search</label>
          <label class="settings-check"><input type="checkbox" id="va_tool_file" ${va.tools?.fileSearch ? 'checked' : ''}/> Collections search</label>
          <label class="settings-check"><input type="checkbox" id="va_tool_board" ${va.tools?.boardroomFunctions !== false ? 'checked' : ''}/> Boardroom functions</label>
        </div>

        <h4 class="settings-subhead">Remote MCP connectors (JSON array)</h4>
        <textarea class="settings-input settings-textarea settings-mono" id="va_mcp_json" rows="4">${escHtml(mcpJson)}</textarea>

        <h4 class="settings-subhead">Pronunciation map (phrase=spoken)</h4>
        <textarea class="settings-input settings-textarea settings-mono" id="va_replaceMap" rows="2">${escHtml(va.replaceMap || '')}</textarea>

        <h4 class="settings-subhead">Boardroom function tools</h4>
        <ul class="settings-tool-list">${boardToolsList || '<li>consult_board, list_board_members, vault_read, vault_append</li>'}</ul>
      </section>
    `;

    // Populate globalModelSelect for the currently selected provider immediately
    populateGlobalModels(activeGlobalProvider, state.globalModel || '');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initSettings());
  } else {
    initSettings();
  }

  window.__boardroomSettings = {
    getSettings,
    getProviderKeysHeader,
    getAuthHeaders,
    apiFetch,
    load,
    save,
    disconnectAll,
  };
})();
