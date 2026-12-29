/**
 * app.js — AI Boardroom frontend v3.0
 * Board sessions · Direct SSE streaming · Custom seat picker · Session history · Safe markdown
 */
(() => {
  const escHtml = (t) => window.__boardroomUtils?.escapeHtml?.(t) ?? String(t ?? '');
  const renderMd = (t) => window.__boardroomUtils?.renderMarkdown?.(t) ?? escHtml(t);
  const fmtDur = (ms) => window.__boardroomUtils?.formatDuration?.(ms) ?? '';

  const ROLE_NAMES = window.__boardroomUtils?.ROLE_NAMES || {
    jarvis: 'JARVIS',
    architect: 'The Architect',
    coder: 'The Coder',
    creative: 'The Creative',
    analyst: 'The Analyst',
    product: 'The Product Manager',
    devops: 'The DevOps Lead',
    security: 'The Security Officer',
    qa: 'The QA Lead',
  };

  const ROLE_SHORT = window.__boardroomUtils?.ROLE_SHORT_NAMES || ROLE_NAMES;

  const state = {
    activeRole: 'jarvis',
    sessionId: crypto.randomUUID(),
    isLoading: false,
    boardMembers: [],
    boardPanelOpen: false,
    activePanelTab: 'board',
    abortController: null,
    lastUserMessage: null,
    lastAssistantEl: null,
    mode: 'board',
    customSeats: [],
    followupContext: '',
    followupLabel: '',
    directHistory: [],
  };

  const $ = (sel) => document.querySelector(sel);
  const messagesEl = $('#messages');
  const chatInput = $('#chatInput');
  const sendBtn = $('#sendBtn');
  const welcomeScreen = $('#welcomeScreen');
  const statusDot = $('.status-dot');
  const statusText = $('.status-text');
  const boardBtn = $('#boardBtn');
  const boardPanel = $('#boardPanel');
  const panelClose = $('#panelClose');
  const boardMembersEl = $('#boardMembers');
  const inputRole = $('#inputRole');
  const roleSelector = $('#roleSelector');
  const metaModel = $('#metaModel');
  const seatsChip = $('#seatsChip');
  const seatsChipLabel = $('#seatsChipLabel');
  const seatsPopover = $('#seatsPopover');
  const liveRegion = () => document.getElementById('ariaLive');

  function authHeaders() {
    return window.__boardroomSettings?.getAuthHeaders?.() || window.__boardroomSettings?.getProviderKeysHeader?.() || {};
  }

  function getSettings() {
    return (
      window.__boardroomSettings?.getSettings?.() || {
        roleModels: {},
        globalProvider: '',
        globalModel: '',
      }
    );
  }

  async function api(url, options = {}) {
    return fetch(url, {
      ...options,
      headers: { ...authHeaders(), ...(options.headers || {}) },
    });
  }

  function announce(msg) {
    const el = liveRegion();
    if (el) el.textContent = msg;
  }

  function init() {
    setupEventListeners();
    initMobileChrome();
    initModalChrome();
    initWaveform();
    checkSystemStatus();
    loadBoardMembers();
    loadAnalytics();
    loadSessionHistory();
    setInterval(loadAnalytics, 20000);

    window.addEventListener('boardroom:settings', () => {
      checkSystemStatus();
      loadBoardMembers();
    });
    window.addEventListener('boardroom:sessions-updated', loadSessionHistory);

    const setVh = () => document.documentElement.style.setProperty('--app-vh', `${window.innerHeight * 0.01}px`);
    window.addEventListener('resize', setVh);
    setVh();

    if (window.visualViewport) {
      const vv = window.visualViewport;
      const onVV = () => {
        document.documentElement.style.setProperty(
          '--vv-offset',
          `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`
        );
      };
      vv.addEventListener('resize', onVV);
      vv.addEventListener('scroll', onVV);
    }
    updateSendButton();
    setMode('board');
  }

  function setupEventListeners() {
    sendBtn?.addEventListener('click', () => {
      if (state.isLoading) stopGeneration();
      else sendMessage();
    });

    chatInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (state.isLoading) return;
        // If files are attached, let upload.js send them
        if (window.__boardroomUpload?.hasFiles?.()) {
          window.__boardroomUpload.submitAttachedFiles();
          return;
        }
        sendMessage();
      }
      if (e.key === 'Escape' && state.isLoading) stopGeneration();
    });

    chatInput?.addEventListener('input', () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = Math.min(chatInput.scrollHeight, 160) + 'px';
      updateSendButton();
      setComposerActive(!!chatInput.value.trim() || state.isLoading);
    });

    chatInput?.addEventListener('focus', () => setComposerActive(true));
    chatInput?.addEventListener('blur', () => {
      if (!chatInput.value.trim() && !state.isLoading) setComposerActive(false);
    });

    document.querySelectorAll('.quick-action').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!chatInput) return;
        chatInput.value = btn.dataset.prompt || '';
        chatInput.dispatchEvent(new Event('input'));
        sendMessage();
      });
    });

    document.getElementById('newSessionBtn')?.addEventListener('click', startNewSession);

    boardBtn?.addEventListener('click', () => {
      state.boardPanelOpen = !state.boardPanelOpen;
      boardPanel?.classList.toggle('open', state.boardPanelOpen);
      boardBtn.setAttribute('aria-expanded', state.boardPanelOpen ? 'true' : 'false');
      if (state.boardPanelOpen && state.activePanelTab === 'history') loadSessionHistory();
    });
    panelClose?.addEventListener('click', () => {
      state.boardPanelOpen = false;
      boardPanel?.classList.remove('open');
      boardBtn?.setAttribute('aria-expanded', 'false');
    });

    // Sidebar tabs: Board | Sessions
    document.querySelectorAll('[data-panel-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.panelTab;
        state.activePanelTab = target;
        document.querySelectorAll('[data-panel-tab]').forEach((t) => {
          const active = t.dataset.panelTab === target;
          t.classList.toggle('is-active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const boardPane = document.getElementById('panelPaneBoard');
        const histPane = document.getElementById('panelPaneHistory');
        if (boardPane) boardPane.hidden = target !== 'board';
        if (histPane) histPane.hidden = target !== 'history';
        if (target === 'history') loadSessionHistory();
      });
    });

    document.getElementById('historyRefresh')?.addEventListener('click', loadSessionHistory);
    document.getElementById('historySearch')?.addEventListener('input', renderSessionHistory);

    // Custom seat picker popover
    seatsChip?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSeatsPopover();
    });
    seatsPopover?.addEventListener('click', (e) => e.stopPropagation());
    document.getElementById('seatsPopoverGrid')?.addEventListener('change', () => {
      const boxes = [...document.querySelectorAll('#seatsPopoverGrid input[type="checkbox"]:checked')];
      if (boxes.length > 4) {
        boxes[boxes.length - 1].checked = false;
        return;
      }
      state.customSeats = boxes.map((b) => b.value);
      updateSeatsChip();
    });
    document.getElementById('seatsResetBtn')?.addEventListener('click', () => {
      document.querySelectorAll('#seatsPopoverGrid input[type="checkbox"]').forEach((b) => (b.checked = false));
      state.customSeats = [];
      updateSeatsChip();
    });

    document.getElementById('followupClear')?.addEventListener('click', clearFollowupContext);

    inputRole?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleRoleSelector();
    });
    inputRole?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleRoleSelector();
      }
    });

    document.querySelectorAll('.role-option').forEach((opt) => {
      if (!opt.hasAttribute('role')) opt.setAttribute('role', 'option');
      if (!opt.hasAttribute('tabindex')) opt.setAttribute('tabindex', '0');
      opt.addEventListener('click', () => {
        setActiveRole(opt.dataset.role);
        if (roleSelector) roleSelector.hidden = true;
        inputRole?.setAttribute('aria-expanded', 'false');
      });
      opt.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          opt.click();
        }
      });
    });

    document.addEventListener('click', () => {
      if (roleSelector) roleSelector.hidden = true;
      inputRole?.setAttribute('aria-expanded', 'false');
      if (seatsPopover) seatsPopover.hidden = true;
      seatsChip?.setAttribute('aria-expanded', 'false');
    });

    document.getElementById('modelChip')?.addEventListener('click', () => {
      document.getElementById('settingsBtn')?.click();
    });

    messagesEl?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-msg-action]');
      if (!btn) return;
      const action = btn.dataset.msgAction;
      const msg = btn.closest('.message');
      if (action === 'copy') {
        const raw = msg?.dataset?.raw || msg?.querySelector('.msg-content')?.innerText || '';
        navigator.clipboard?.writeText(raw).then(() => {
          btn.textContent = 'Copied';
          setTimeout(() => (btn.textContent = 'Copy'), 1200);
        });
      } else if (action === 'regenerate') {
        if (state.lastUserMessage && !state.isLoading) {
          sendMessage(state.lastUserMessage, { regenerate: true });
        }
      } else if (action === 'copy-code') {
        const pre = btn.closest('pre');
        const code = pre?.querySelector('code')?.innerText || '';
        navigator.clipboard?.writeText(code).then(() => {
          btn.textContent = 'Copied';
          setTimeout(() => (btn.textContent = 'Copy'), 1200);
        });
      }
    });

    document.getElementById('modeBoard')?.addEventListener('click', () => setMode('board'));
    document.getElementById('modeDirect')?.addEventListener('click', () => setMode('direct'));
  }

  function startNewSession() {
    if (state.isLoading) stopGeneration();
    state.sessionId = crypto.randomUUID();
    state.directHistory = [];
    state.lastUserMessage = null;
    clearFollowupContext();
    if (messagesEl) {
      messagesEl.querySelectorAll('.message, .session-card').forEach((el) => el.remove());
    }
    if (welcomeScreen) welcomeScreen.style.display = '';
    chatInput?.focus();
    announce('Started a new boardroom session');
  }

  function setFollowupContext(label, contextText) {
    state.followupLabel = String(label || '').slice(0, 90);
    state.followupContext = String(contextText || '');
    const banner = document.getElementById('followupBanner');
    const labelEl = document.getElementById('followupLabel');
    if (labelEl) labelEl.textContent = `Follow-up context: ${state.followupLabel}`;
    if (banner) banner.hidden = false;
    setMode('board');
    chatInput?.focus();
  }

  function clearFollowupContext() {
    state.followupContext = '';
    state.followupLabel = '';
    const banner = document.getElementById('followupBanner');
    if (banner) banner.hidden = true;
  }

  function updateSeatsChip() {
    if (!seatsChipLabel) return;
    if (!state.customSeats.length) {
      seatsChipLabel.textContent = 'Seats: Auto (3)';
      seatsChip?.classList.remove('is-custom');
    } else if (state.customSeats.length === 1) {
      seatsChipLabel.textContent = `Pick 1 more (${ROLE_SHORT[state.customSeats[0]] || state.customSeats[0]})`;
      seatsChip?.classList.add('is-custom');
    } else {
      seatsChipLabel.textContent = state.customSeats.map((r) => ROLE_SHORT[r] || r).join(' · ');
      seatsChip?.classList.add('is-custom');
    }
  }

  function toggleSeatsPopover() {
    if (!seatsPopover || !seatsChip) return;
    if (roleSelector) roleSelector.hidden = true;
    const rect = seatsChip.getBoundingClientRect();
    const narrow = window.matchMedia('(max-width: 900px)').matches;
    if (narrow) {
      seatsPopover.style.left = '10px';
      seatsPopover.style.right = '10px';
    } else {
      seatsPopover.style.left = Math.max(12, rect.left) + 'px';
      seatsPopover.style.right = 'auto';
    }
    seatsPopover.style.bottom = Math.max(12, window.innerHeight - rect.top + 8) + 'px';
    const open = seatsPopover.hidden;
    seatsPopover.hidden = !open;
    seatsChip.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function toggleRoleSelector() {
    if (!roleSelector || !inputRole) return;
    if (seatsPopover) seatsPopover.hidden = true;
    const rect = inputRole.getBoundingClientRect();
    const narrow = window.matchMedia('(max-width: 900px)').matches;
    if (narrow) {
      roleSelector.style.left = '10px';
      roleSelector.style.right = '10px';
      roleSelector.style.width = 'auto';
    } else {
      roleSelector.style.left = rect.left + 'px';
      roleSelector.style.right = 'auto';
      roleSelector.style.width = '';
    }
    roleSelector.style.bottom = Math.max(12, window.innerHeight - rect.top + 8) + 'px';
    const open = roleSelector.hidden;
    roleSelector.hidden = !open;
    inputRole.setAttribute('aria-expanded', open ? 'true' : 'false');
    roleSelector.setAttribute('role', 'listbox');
  }

  function updateSendButton() {
    if (!sendBtn) return;
    if (state.isLoading) {
      sendBtn.disabled = false;
      sendBtn.classList.add('is-stop');
      sendBtn.setAttribute('aria-label', 'Stop generating');
      sendBtn.title = 'Stop';
      sendBtn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
    } else {
      const hasInput = !!chatInput?.value?.trim() || !!window.__boardroomUpload?.hasFiles?.();
      sendBtn.classList.remove('is-stop');
      sendBtn.setAttribute('aria-label', 'Send message');
      sendBtn.title = 'Send';
      sendBtn.disabled = !hasInput;
      sendBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>`;
    }
  }

  function setMode(mode) {
    state.mode = mode === 'direct' ? 'direct' : 'board';
    const board = document.getElementById('modeBoard');
    const direct = document.getElementById('modeDirect');
    board?.classList.toggle('is-on', state.mode === 'board');
    direct?.classList.toggle('is-on', state.mode === 'direct');
    board?.setAttribute('aria-pressed', state.mode === 'board' ? 'true' : 'false');
    direct?.setAttribute('aria-pressed', state.mode === 'direct' ? 'true' : 'false');
    if (seatsChip) seatsChip.hidden = state.mode !== 'board';
    if (chatInput) {
      chatInput.placeholder = state.mode === 'board' ? 'Directive for the Board…' : `Message ${ROLE_NAMES[state.activeRole] || state.activeRole}…`;
    }
  }

  function setComposerActive(on) {
    document.getElementById('composerShell')?.classList.toggle('is-active', on);
    document.getElementById('composerShell')?.classList.toggle('is-thinking', state.isLoading);
  }

  function setActiveRole(role) {
    state.activeRole = role;
    const dot = inputRole?.querySelector('.role-dot');
    const name = inputRole?.querySelector('.role-name');
    if (dot) dot.dataset.role = role;
    if (name) name.textContent = ROLE_NAMES[role] || role;
    const member = state.boardMembers.find((m) => m.role === role);
    if (member && metaModel) {
      metaModel.textContent = `${member.provider || ''} · ${member.model || ''}`.replace(/^ · /, '');
    }
    updateModelChip();
    if (role !== 'jarvis') setMode('direct');
    else setMode('board');
  }

  async function checkSystemStatus() {
    try {
      const res = await api('/api/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      statusDot?.classList.add('online');
      statusDot?.classList.remove('offline');
      const narrow = window.matchMedia('(max-width: 900px)').matches;
      const providerLabels = {
        nvidia: 'NVIDIA NIM',
        google: 'Gemini',
        anthropic: 'Claude',
        openai: 'OpenAI',
        xai: 'Grok',
        openrouter: 'OpenRouter',
      };
      if (data.demoMode) {
        statusText.textContent = narrow ? 'Demo' : 'Demo · add keys';
      } else {
        const label = providerLabels[data.primaryProvider] || 'Online';
        statusText.textContent = narrow ? label.split(' ')[0] : `${label} Online`;
      }
    } catch {
      statusDot?.classList.add('offline');
      statusDot?.classList.remove('online');
      if (statusText) statusText.textContent = 'Offline';
    }
  }

  async function loadBoardMembers() {
    try {
      const settings = getSettings();
      const q = encodeURIComponent(JSON.stringify(settings.roleModels || {}));
      const res = await api(`/api/board?roleModels=${q}`);
      if (!res.ok) throw new Error('board fetch failed');
      const data = await res.json();
      state.boardMembers = data.members || [];
      renderBoardMembers();
      const active = state.boardMembers.find((m) => m.role === state.activeRole) || state.boardMembers[0];
      if (active && metaModel) metaModel.textContent = `${active.provider} · ${active.model}`;
      updateModelChip();
    } catch {
      /* offline */
    }
  }

  function updateModelChip() {
    const chip = document.getElementById('modelChipLabel');
    if (!chip) return;
    const settings = getSettings();
    const pref = settings.roleModels?.[state.activeRole];
    if (pref?.model) {
      chip.textContent = pref.model.split('/').pop();
      return;
    }
    if (settings.globalModel) {
      chip.textContent = settings.globalModel.split('/').pop();
      return;
    }
    const member = state.boardMembers.find((m) => m.role === state.activeRole);
    chip.textContent = (member?.model || 'Auto').split('/').pop();
  }

  let cachedSessions = [];

  async function loadSessionHistory() {
    const localList = window.__boardSession?.loadLocalHistory?.() || [];
    let remoteList = [];
    try {
      const res = await api('/api/vault/sessions?limit=30');
      if (res.ok) {
        const data = await res.json();
        remoteList = data.sessions || [];
      }
    } catch {
      /* offline */
    }
    // Merge remote + local deduplicated by id
    const byId = new Map();
    for (const s of [...remoteList, ...localList]) {
      if (!s?.id) continue;
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
    cachedSessions = [...byId.values()];
    renderSessionHistory();
  }

  function renderSessionHistory() {
    const listEl = document.getElementById('historyList');
    if (!listEl) return;
    const q = (document.getElementById('historySearch')?.value || '').toLowerCase().trim();
    const items = cachedSessions.filter((s) => {
      if (!q) return true;
      return `${s.directive || ''} ${s.decision || ''}`.toLowerCase().includes(q);
    });
    if (!items.length) {
      listEl.innerHTML = `<div class="history-empty">${q ? 'No matching sessions.' : 'No board sessions recorded yet.'}</div>`;
      return;
    }
    listEl.innerHTML = items
      .map(
        (s) => `
      <div class="history-item" data-session-id="${escHtml(s.id)}" data-vault-path="${escHtml(s.path || s.vaultPath || '')}">
        <div class="history-item-title">${escHtml(s.decision || s.directive || 'Board Session')}</div>
        <div class="history-item-meta">${escHtml((s.timestamp || '').slice(0, 16).replace('T', ' '))}</div>
        <div class="history-item-actions">
          ${s.path || s.vaultPath ? `<button type="button" class="history-act" data-hist-open>Minutes</button>` : ''}
          <button type="button" class="history-act" data-hist-followup>Follow-up</button>
        </div>
      </div>`
      )
      .join('');

    listEl.querySelectorAll('.history-item').forEach((row) => {
      const id = row.dataset.sessionId;
      const vp = row.dataset.vaultPath;
      const sess = cachedSessions.find((x) => x.id === id);
      row.querySelector('[data-hist-open]')?.addEventListener('click', () => {
        if (vp) window.__boardroomNotepad?.openFile?.(vp);
      });
      row.querySelector('[data-hist-followup]')?.addEventListener('click', () => {
        if (!sess) return;
        const ctx = sess.packet
          ? window.__boardSession?.packetToMarkdown?.(sess.packet, sess.directive)
          : `Directive: ${sess.directive}\nDecision: ${sess.decision}`;
        setFollowupContext(sess.decision || sess.directive, ctx);
        state.boardPanelOpen = false;
        boardPanel?.classList.remove('open');
      });
    });
  }

  async function loadAnalytics() {
    try {
      const res = await api('/api/vault/analytics');
      if (!res.ok) return;
      const { metrics, agentActivity } = await res.json();
      const analyticsEl = document.getElementById('analyticsMetrics');
      if (!analyticsEl) return;
      const activity = agentActivity || {};
      analyticsEl.innerHTML = `
        <div class="analytics-block">
          <div class="analytics-row"><span>Board sessions</span><strong>${metrics?.boardSessions ?? 0}</strong></div>
          <div class="analytics-row"><span>Direct queries</span><strong>${metrics?.chatQueries ?? 0}</strong></div>
          <div class="analytics-row"><span>Vault events</span><strong>${metrics?.totalEvents ?? 0}</strong></div>
          <div class="analytics-top">
            ${
              Object.keys(activity).length
                ? Object.entries(activity)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 4)
                    .map(
                      ([a, c]) =>
                        `<div class="analytics-row"><span>${escHtml(a)}</span><strong class="accent">${escHtml(c)}</strong></div>`
                    )
                    .join('')
                : '<div class="analytics-empty">No events yet</div>'
            }
          </div>
        </div>`;
    } catch {
      /* silent */
    }
  }

  function renderBoardMembers() {
    if (!boardMembersEl) return;
    boardMembersEl.innerHTML = state.boardMembers
      .map(
        (member) => `
      <button type="button" class="member-card" data-role="${escHtml(member.role)}">
        <div class="member-card-avatar">
          <img src="/images/${escHtml(member.role)}.png" alt="${escHtml(ROLE_NAMES[member.role] || member.role)}" onerror="this.src='/images/jarvis.png'" />
        </div>
        <div class="member-card-content">
          <h3>${escHtml(ROLE_NAMES[member.role] || member.role)}</h3>
          <p>${escHtml(member.description || '')}</p>
          <div class="member-meta">
            <span class="model-tag">${escHtml((member.provider || '') + ' · ' + (member.model || ''))}</span>
          </div>
        </div>
      </button>`
      )
      .join('');

    boardMembersEl.querySelectorAll('.member-card').forEach((card) => {
      card.addEventListener('click', () => {
        setActiveRole(card.dataset.role);
        state.boardPanelOpen = false;
        boardPanel?.classList.remove('open');
        boardBtn?.setAttribute('aria-expanded', 'false');
      });
    });
  }

  function stopGeneration() {
    try {
      state.abortController?.abort();
    } catch {
      /* ignore */
    }
    state.abortController = null;
    state.isLoading = false;
    setComposerActive(!!chatInput?.value?.trim());
    updateSendButton();
    announce('Generation stopped');
  }

  async function sendMessage(forcedText, opts = {}) {
    const text = (forcedText ?? chatInput?.value?.trim()) || '';
    if (!text || state.isLoading) return;
    if (welcomeScreen) welcomeScreen.style.display = 'none';

    state.lastUserMessage = text;
    if (!opts.regenerate) {
      appendMessage('user', text);
      if (chatInput) {
        chatInput.value = '';
        chatInput.style.height = 'auto';
      }
    } else {
      messagesEl?.querySelector('.session-card:last-of-type')?.remove();
      const last = messagesEl?.querySelector('.message--assistant:last-of-type');
      last?.remove();
    }

    state.isLoading = true;
    setComposerActive(true);
    updateSendButton();
    state.abortController = new AbortController();

    if (state.mode === 'board' && window.__boardSession?.runBoardSession) {
      announce('Convening the board');
      const ctxToSend = state.followupContext;
      clearFollowupContext();
      try {
        await window.__boardSession.runBoardSession({
          message: text,
          api,
          signal: state.abortController.signal,
          onStatus: announce,
          seats: state.customSeats.length >= 2 ? state.customSeats : null,
          context: ctxToSend,
        });
        loadAnalytics();
      } catch (err) {
        if (err.name !== 'AbortError') {
          appendMessage('assistant', `Board session error: ${err.message}`, { role: 'jarvis', model: 'error' });
        }
      } finally {
        state.isLoading = false;
        state.abortController = null;
        setComposerActive(!!chatInput?.value?.trim());
        updateSendButton();
        announce('Session closed');
      }
      return;
    }

    announce('Generating response');
    const streamEl = beginAssistantStream();

    try {
      const settings = getSettings();
      const body = {
        message: text,
        sessionId: state.sessionId,
        role: state.activeRole,
        roleModels: settings.roleModels || {},
        history: state.directHistory.slice(-16),
      };
      if (settings.globalModel && settings.globalProvider) {
        body.provider = settings.globalProvider;
        body.model = settings.globalModel;
      }

      const res = await api('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: state.abortController.signal,
      });

      if (!res.ok) {
        const fallback = await api('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await fallback.json();
        const replyText = data.response || data.error || 'No response';
        finalizeAssistantStream(streamEl, replyText, {
          role: data.role || state.activeRole,
          model: data.model,
          provider: data.provider,
          boardMember: data.boardMember,
          durationMs: data.durationMs,
        });
        state.directHistory.push({ role: 'user', content: text }, { role: 'assistant', content: replyText });
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error('No stream reader');
      const decoder = new TextDecoder();
      let buffer = '';
      let full = '';
      let meta = { role: state.activeRole };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const line = part
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join('');
          if (!line) continue;
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            continue;
          }
          if (ev.type === 'meta') {
            meta = { ...meta, ...ev };
            updateStreamHeader(streamEl, meta);
          } else if (ev.type === 'delta' && ev.delta) {
            full += ev.delta;
            updateStreamContent(streamEl, full);
          } else if (ev.type === 'done') {
            full = ev.content || full;
            meta = { ...meta, ...ev };
          } else if (ev.type === 'error' && !full) {
            full = ev.error || 'Error';
          }
        }
      }

      const finalText = full || 'No response.';
      finalizeAssistantStream(streamEl, finalText, meta);
      state.directHistory.push({ role: 'user', content: text }, { role: 'assistant', content: finalText });
      if (state.directHistory.length > 30) state.directHistory = state.directHistory.slice(-30);
      if (metaModel && meta.model) {
        metaModel.textContent = `${meta.provider || ''} · ${meta.model}`.replace(/^ · /, '');
      }
      loadAnalytics();
    } catch (err) {
      if (err.name === 'AbortError') {
        const partial = streamEl?.dataset?.raw || '';
        finalizeAssistantStream(streamEl, partial ? partial + '\n\n*(stopped)*' : '*(stopped)*', {
          role: state.activeRole,
          model: 'stopped',
        });
      } else {
        finalizeAssistantStream(streamEl, `Connection error: ${err.message}`, {
          role: 'jarvis',
          model: 'error',
        });
      }
    } finally {
      state.isLoading = false;
      state.abortController = null;
      setComposerActive(!!chatInput?.value?.trim());
      updateSendButton();
      announce('Response ready');
    }
  }

  function beginAssistantStream() {
    if (!messagesEl) return null;
    const role = state.activeRole;
    const msgEl = document.createElement('div');
    msgEl.className = 'message message--assistant is-streaming';
    msgEl.innerHTML = `
      <div class="msg-avatar msg-avatar--${escHtml(role)}">
        <img src="/images/${escHtml(role)}.png" alt="${escHtml(ROLE_NAMES[role] || role)}" onerror="this.src='/images/jarvis.png'" />
      </div>
      <div class="msg-body">
        <div class="msg-header">
          <span class="msg-name">${escHtml(ROLE_NAMES[role] || role)}</span>
          <span class="msg-time">${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          <span class="msg-model msg-model--live">streaming…</span>
        </div>
        <div class="msg-content"><span class="stream-cursor"></span></div>
        <div class="msg-actions" hidden></div>
      </div>`;
    messagesEl.appendChild(msgEl);
    state.lastAssistantEl = msgEl;
    scrollToBottom();
    return msgEl;
  }

  function updateStreamHeader(msgEl, meta) {
    if (!msgEl) return;
    const name = msgEl.querySelector('.msg-name');
    const model = msgEl.querySelector('.msg-model');
    const role = meta.role || state.activeRole;
    if (name) name.textContent = ROLE_NAMES[role] || role;
    if (model) {
      const dur = fmtDur(meta.durationMs);
      const label = [meta.provider, meta.model?.split('/').pop(), dur].filter(Boolean).join(' · ');
      model.textContent = label || 'streaming…';
    }
    const img = msgEl.querySelector('.msg-avatar img');
    if (img) img.src = `/images/${role}.png`;
  }

  function updateStreamContent(msgEl, text) {
    if (!msgEl) return;
    msgEl.dataset.raw = text;
    const content = msgEl.querySelector('.msg-content');
    if (content) content.innerHTML = renderMd(text) + '<span class="stream-cursor"></span>';
    scrollToBottom();
  }

  function finalizeAssistantStream(msgEl, text, meta = {}) {
    if (!msgEl) {
      appendMessage('assistant', text, meta);
      return;
    }
    msgEl.classList.remove('is-streaming');
    msgEl.dataset.raw = text;
    updateStreamHeader(msgEl, meta);
    const content = msgEl.querySelector('.msg-content');
    if (content) content.innerHTML = renderMd(text);
    const actions = msgEl.querySelector('.msg-actions');
    if (actions) {
      actions.hidden = false;
      actions.innerHTML = `
        <button type="button" class="msg-action-btn" data-msg-action="copy">Copy</button>
        <button type="button" class="msg-action-btn" data-msg-action="regenerate">Regenerate</button>
      `;
    }
    scrollToBottom();
  }

  function appendMessage(type, content, meta = {}) {
    if (!messagesEl) return;
    if (welcomeScreen) welcomeScreen.style.display = 'none';
    const msgEl = document.createElement('div');
    msgEl.className = `message message--${type}`;
    msgEl.dataset.raw = content;
    const role = meta.role || state.activeRole;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (type === 'user') {
      msgEl.innerHTML = `
        <div class="msg-avatar msg-avatar--user">YOU</div>
        <div class="msg-body">
          <div class="msg-header"><span class="msg-name">You</span><span class="msg-time">${time}</span></div>
          <div class="msg-content">${escHtml(content)}</div>
        </div>`;
    } else {
      const dur = fmtDur(meta.durationMs);
      const badge = [meta.provider, meta.model?.split('/').pop(), dur].filter(Boolean).join(' · ');
      msgEl.innerHTML = `
        <div class="msg-avatar msg-avatar--${escHtml(role)}">
          <img src="/images/${escHtml(role)}.png" alt="${escHtml(ROLE_NAMES[role] || role)}" onerror="this.src='/images/jarvis.png'" />
        </div>
        <div class="msg-body">
          <div class="msg-header">
            <span class="msg-name">${escHtml(ROLE_NAMES[role] || role)}</span>
            <span class="msg-time">${time}</span>
            ${badge ? `<span class="msg-model">${escHtml(badge)}</span>` : ''}
          </div>
          <div class="msg-content">${renderMd(content)}</div>
          <div class="msg-actions">
            <button type="button" class="msg-action-btn" data-msg-action="copy">Copy</button>
            <button type="button" class="msg-action-btn" data-msg-action="regenerate">Regenerate</button>
          </div>
        </div>`;
    }
    messagesEl.appendChild(msgEl);
    scrollToBottom();
    return msgEl;
  }

  function showTyping() {
    return beginAssistantStream();
  }

  function removeTyping(el) {
    if (el?.parentNode && el.classList.contains('is-streaming') && !el.dataset.raw) {
      el.parentNode.removeChild(el);
    }
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
    });
  }

  function initModalChrome() {
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const settings = document.getElementById('settingsModal');
      if (settings && !settings.hidden) {
        settings.hidden = true;
        return;
      }
      const monitor = document.getElementById('paperclipMonitorModal');
      if (monitor) {
        monitor.querySelector('#monitorModalClose')?.click();
        return;
      }
      ['mindMapModal', 'canvasModal', 'notepadModal', 'attachSheet'].forEach((id) => {
        const el = document.getElementById(id);
        if (el && !el.hidden) {
          el.hidden = true;
          if (id === 'mindMapModal') window.__boardroomMindMap?.destroy?.();
        }
      });
      if (state.boardPanelOpen) {
        state.boardPanelOpen = false;
        boardPanel?.classList.remove('open');
        boardBtn?.setAttribute('aria-expanded', 'false');
      }
      if (roleSelector) roleSelector.hidden = true;
      if (seatsPopover) seatsPopover.hidden = true;
    });

    const settings = document.getElementById('settingsModal');
    if (settings) {
      settings.setAttribute('role', 'dialog');
      settings.setAttribute('aria-modal', 'true');
      settings.setAttribute('aria-label', 'Boardroom settings');
    }
  }

  function initMobileChrome() {
    const moreBtn = document.getElementById('headerMoreBtn');
    const moreMenu = document.getElementById('headerMoreMenu');
    if (moreBtn && moreMenu) {
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = moreMenu.hasAttribute('hidden');
        if (open) moreMenu.removeAttribute('hidden');
        else moreMenu.setAttribute('hidden', '');
        moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      moreMenu.querySelectorAll('[data-trigger]').forEach((item) => {
        item.addEventListener('click', () => {
          document.getElementById(item.getAttribute('data-trigger'))?.click();
          moreMenu.setAttribute('hidden', '');
          moreBtn.setAttribute('aria-expanded', 'false');
        });
      });
      document.addEventListener('click', () => {
        moreMenu.setAttribute('hidden', '');
        moreBtn.setAttribute('aria-expanded', 'false');
      });
      moreMenu.addEventListener('click', (e) => e.stopPropagation());
    }

    document.getElementById('chatInput')?.addEventListener('focus', () => {
      setTimeout(() => {
        document.getElementById('composerShell')?.scrollIntoView({ block: 'end', behavior: 'smooth' });
      }, 280);
    });

    document.getElementById('main')?.addEventListener('click', (e) => {
      if (!window.matchMedia('(max-width: 900px)').matches) return;
      if (!state.boardPanelOpen) return;
      if (e.target.closest?.('#boardPanel, #boardBtn')) return;
      state.boardPanelOpen = false;
      boardPanel?.classList.remove('open');
      boardBtn?.setAttribute('aria-expanded', 'false');
    });
  }

  function initWaveform() {
    const canvas = document.getElementById('composerWave');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let t = 0;

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const h = window.matchMedia('(max-width: 900px)').matches ? 22 : 36;
      canvas.width = Math.max(120, rect.width) * dpr;
      canvas.height = h * dpr;
      canvas.style.width = '100%';
      canvas.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    const preferReduce = window.matchMedia('(prefers-reduced-motion: reduce)');

    function draw() {
      const shell = document.getElementById('composerShell');
      const active = shell?.classList.contains('is-active') || shell?.classList.contains('is-thinking');
      const thinking = shell?.classList.contains('is-thinking');
      t += !active && !thinking ? 0.2 : 1;

      const w = canvas.clientWidth || 300;
      const h = window.matchMedia('(max-width: 900px)').matches ? 22 : 36;
      ctx.clearRect(0, 0, w, h);
      const bars = 48;
      const gap = 2;
      const barW = (w - gap * bars) / bars;
      for (let i = 0; i < bars; i++) {
        const phase = t * (thinking ? 0.18 : 0.08) + i * 0.35;
        const envelope = active
          ? 0.55 + 0.45 * Math.sin(phase) * Math.sin(phase * 0.4 + t * 0.05)
          : 0.12 + 0.06 * Math.sin(i + t * 0.02);
        const bh = Math.max(2, envelope * (h - 8));
        const x = i * (barW + gap);
        const y = (h - bh) / 2;
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, thinking ? '#22d3ee' : '#60a5fa');
        grad.addColorStop(1, thinking ? '#a78bfa' : '#06b6d4');
        ctx.fillStyle = grad;
        ctx.globalAlpha = active ? 0.85 : 0.28;
        ctx.beginPath();
        const r = Math.min(2, barW / 2);
        if (ctx.roundRect) ctx.roundRect(x, y, barW, bh, r);
        else ctx.rect(x, y, barW, bh);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (preferReduce.matches && !thinking) {
        setTimeout(() => requestAnimationFrame(draw), 400);
      } else if (!active && !thinking) {
        setTimeout(() => requestAnimationFrame(draw), 120);
      } else {
        requestAnimationFrame(draw);
      }
    }
    draw();
  }

  document.addEventListener('DOMContentLoaded', init);

  window.__boardroom = {
    state,
    appendMessage,
    showTyping,
    removeTyping,
    scrollToBottom,
    reloadStatus: checkSystemStatus,
    loadBoardMembers,
    loadSessionHistory,
    updateSendButton,
    setFollowupContext,
    clearFollowupContext,
    stopGeneration,
    api,
  };
})();
