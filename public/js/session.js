/**
 * session.js — 10x Board Session Theater (v3.0)
 *
 * - 4-phase live progress stepper (Brief → Deliberate → Challenge → Decision Packet)
 * - Per-seat provider/model + latency telemetry
 * - Isolated ${phase}:${role} stream buffers (zero overwriting)
 * - Actionable Decision Packet bar: Copy, Push to Projects, Send to Canvas, Open Minutes, Follow-up Round
 * - Persistent local session history cache (works even on ephemeral serverless vaults)
 */
(() => {
  const HISTORY_KEY = 'ai_boardroom_sessions_v3';
  const ROLE_NAMES = window.__boardroomUtils?.ROLE_SHORT_NAMES || {
    jarvis: 'JARVIS',
    architect: 'Architect',
    coder: 'Coder',
    creative: 'Creative',
    analyst: 'Analyst',
    product: 'Product',
    devops: 'DevOps',
    security: 'Security',
    qa: 'QA',
  };

  const PHASES = ['brief', 'deliberate', 'challenge', 'packet'];
  const PHASE_LABEL = {
    brief: 'Brief',
    deliberate: 'Deliberation',
    challenge: 'Challenge',
    packet: 'Decision Packet',
  };

  const escHtml = (t) => window.__boardroomUtils?.escapeHtml?.(t) ?? String(t ?? '');
  const fmtDur = (ms) => window.__boardroomUtils?.formatDuration?.(ms) ?? '';
  const renderMd = (t) => window.__boardroomUtils?.renderMarkdown?.(t) ?? escHtml(t);

  function loadLocalHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalSession(entry) {
    try {
      const list = loadLocalHistory().filter((s) => s.id !== entry.id);
      list.unshift(entry);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 40)));
      window.dispatchEvent(new CustomEvent('boardroom:sessions-updated'));
    } catch {
      /* ignore quota */
    }
  }

  function createSessionCard(directive) {
    const el = document.createElement('div');
    el.className = 'session-card is-live';
    el.innerHTML = `
      <div class="session-head">
        <div class="session-head-left">
          <div class="session-kicker">Board Session</div>
          <div class="session-phase-label" data-phase>Convening…</div>
        </div>
        <div class="session-stepper" data-stepper>
          ${PHASES.map(
            (p, idx) =>
              `<span class="step-pill" data-step="${p}"><span class="step-num">${idx + 1}</span>${PHASE_LABEL[p]}</span>`
          ).join('')}
        </div>
      </div>
      <div class="session-brief" hidden>
        <div class="session-col-head">
          <span class="role-dot" data-role="jarvis"></span>
          <span>JARVIS Brief</span>
          <span class="session-col-meta" data-brief-meta></span>
        </div>
        <div class="session-col-body" data-brief></div>
      </div>
      <div class="session-grid" data-grid></div>
      <div class="session-challenge" hidden>
        <div class="session-col-head" data-challenge-head>Challenge</div>
        <div class="session-col-body" data-challenge></div>
      </div>
      <div class="session-packet" hidden data-packet></div>
      <div class="session-foot" data-foot></div>
    `;
    el.dataset.directive = directive || '';
    return el;
  }

  function ensureColumn(grid, role) {
    let col = grid.querySelector(`[data-seat="${role}"]`);
    if (col) return col;
    col = document.createElement('article');
    col.className = 'session-col is-speaking';
    col.dataset.seat = role;
    col.innerHTML = `
      <div class="session-col-head">
        <span class="role-dot" data-role="${escHtml(role)}"></span>
        <img src="/images/${escHtml(role)}.png" alt="" class="session-avatar" onerror="this.style.display='none'"/>
        <span class="session-col-name">${escHtml(ROLE_NAMES[role] || role)}</span>
        <span class="session-col-meta" data-seat-meta></span>
        <span class="session-col-status">speaking</span>
      </div>
      <div class="session-col-body"></div>
    `;
    grid.appendChild(col);
    return col;
  }

  function packetToMarkdown(packet, directive) {
    if (!packet) return '';
    return [
      `# Decision Packet`,
      directive ? `**Directive:** ${directive}` : '',
      `**Decision:** ${packet.decision || packet.goal || ''}`,
      packet.goal && packet.goal !== packet.decision ? `**Goal:** ${packet.goal}` : '',
      '',
      packet.plan?.length ? `## Plan\n${packet.plan.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : '',
      '',
      packet.risks?.length ? `## Risks\n${packet.risks.map((r) => `- ${r}`).join('\n')}` : '',
      '',
      packet.actions?.length ? `## Owners\n${packet.actions.map((a) => `- [ ] **${a.owner}:** ${a.action}`).join('\n')}` : '',
      '',
      packet.dissent ? `## Unresolved Dissent\n${packet.dissent}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  function renderPacket(packet, vaultPath, ephemeral) {
    if (!packet) return '';
    const actions = (packet.actions || [])
      .map(
        (a) =>
          `<li><span class="pkt-owner">${escHtml(a.owner)}</span> ${escHtml(a.action)}</li>`
      )
      .join('');
    const plan = (packet.plan || []).map((p) => `<li>${escHtml(p)}</li>`).join('');
    const risks = (packet.risks || []).map((p) => `<li>${escHtml(p)}</li>`).join('');
    const files = (packet.files || []).map((p) => `<code>${escHtml(p)}</code>`).join(' ');
    return `
      <div class="pkt-kicker">Decision Packet</div>
      <h3 class="pkt-decision">${escHtml(packet.decision || packet.goal || '')}</h3>
      ${packet.goal && packet.goal !== packet.decision ? `<p class="pkt-goal">${escHtml(packet.goal)}</p>` : ''}
      ${plan ? `<div class="pkt-block"><h4>Plan</h4><ol>${plan}</ol></div>` : ''}
      ${risks ? `<div class="pkt-block"><h4>Risks</h4><ul>${risks}</ul></div>` : ''}
      ${actions ? `<div class="pkt-block"><h4>Owners</h4><ul>${actions}</ul></div>` : ''}
      ${packet.dissent ? `<div class="pkt-block pkt-dissent"><h4>Dissent</h4><p>${escHtml(packet.dissent)}</p></div>` : ''}
      ${files ? `<div class="pkt-block"><h4>Artifacts</h4><p>${files}</p></div>` : ''}
      ${
        vaultPath
          ? `<p class="pkt-vault">Minutes saved to <code>${escHtml(vaultPath)}</code>${ephemeral ? ' <span class="pkt-ephemeral">(serverless session cache — copy or export to keep permanently)</span>' : ''}</p>`
          : ''
      }
      <div class="pkt-actions">
        <button type="button" class="msg-action-btn" data-pkt="copy">Copy Markdown</button>
        <button type="button" class="msg-action-btn msg-action-btn--accent" data-pkt="projects">Push Tasks → Projects</button>
        <button type="button" class="msg-action-btn" data-pkt="canvas">Send → Canvas</button>
        ${vaultPath ? `<button type="button" class="msg-action-btn" data-pkt="minutes">Open Minutes</button>` : ''}
        <button type="button" class="msg-action-btn" data-pkt="followup">Follow-up Round</button>
        <span class="pkt-feedback" data-pkt-feedback></span>
      </div>
    `;
  }

  function updateStepper(stepperEl, activePhase, done = false) {
    if (!stepperEl) return;
    const activeIdx = done ? PHASES.length : PHASES.indexOf(activePhase);
    stepperEl.querySelectorAll('.step-pill').forEach((el) => {
      const idx = PHASES.indexOf(el.dataset.step);
      el.classList.toggle('is-done', idx < activeIdx);
      el.classList.toggle('is-active', !done && idx === activeIdx);
    });
  }

  function shortModel(model) {
    if (!model) return '';
    return String(model).split('/').pop();
  }

  async function runBoardSession({ message, api, signal, onStatus, seats = null, context = '' }) {
    const messagesEl = document.getElementById('messages');
    if (!messagesEl) throw new Error('messages missing');

    const card = createSessionCard(message);
    messagesEl.appendChild(card);
    requestAnimationFrame(() => {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    });

    const briefEl = card.querySelector('[data-brief]');
    const briefMeta = card.querySelector('[data-brief-meta]');
    const briefWrap = card.querySelector('.session-brief');
    const grid = card.querySelector('[data-grid]');
    const challengeWrap = card.querySelector('.session-challenge');
    const challengeBody = card.querySelector('[data-challenge]');
    const challengeHead = card.querySelector('[data-challenge-head]');
    const packetEl = card.querySelector('[data-packet]');
    const phaseEl = card.querySelector('[data-phase]');
    const stepperEl = card.querySelector('[data-stepper]');
    const foot = card.querySelector('[data-foot]');

    const buffers = {};
    let sessionMeta = { id: `sess-${Date.now().toString(36)}`, seats: [], challenger: '' };
    let vaultPath = '';
    let vaultEphemeral = false;
    let packet = null;

    const setPhase = (phase, extra) => {
      phaseEl.textContent = extra || PHASE_LABEL[phase] || phase;
      updateStepper(stepperEl, phase, false);
      onStatus?.(phase);
    };

    const settings =
      window.__boardroomSettings?.getSettings?.() || { roleModels: {}, globalProvider: '', globalModel: '' };
    const body = {
      message,
      sessionId: window.__boardroom?.state?.sessionId,
      roleModels: settings.roleModels || {},
      seats: Array.isArray(seats) && seats.length >= 2 ? seats : null,
      context: context || '',
    };
    if (settings.globalModel && settings.globalProvider) {
      body.provider = settings.globalProvider;
      body.model = settings.globalModel;
    }

    const res = await api('/api/session/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Session failed (${res.status})`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    const handle = (ev) => {
      if (ev.type === 'session') {
        sessionMeta = { id: ev.id || sessionMeta.id, seats: ev.seats || [], challenger: ev.challenger || '' };
        phaseEl.textContent = `Seats: ${(ev.seats || []).map((s) => ROLE_NAMES[s] || s).join(' · ')}`;
      } else if (ev.type === 'phase') {
        setPhase(ev.phase);
      } else if (ev.type === 'member_meta') {
        const label = `${ev.provider ? ev.provider + ' · ' : ''}${shortModel(ev.model)}`;
        if (ev.phase === 'brief' && briefMeta) briefMeta.textContent = label;
        else if (ev.phase === 'deliberate') {
          const col = ensureColumn(grid, ev.role);
          const m = col.querySelector('[data-seat-meta]');
          if (m) m.textContent = label;
        }
      } else if (ev.type === 'member_start') {
        const bufKey = `${ev.phase || 'default'}:${ev.role || 'jarvis'}`;
        buffers[bufKey] = '';
        if (ev.phase === 'brief') briefWrap.hidden = false;
        else if (ev.phase === 'deliberate') ensureColumn(grid, ev.role);
        else if (ev.phase === 'challenge') {
          challengeWrap.hidden = false;
          challengeHead.innerHTML = `<span class="role-dot" data-role="${escHtml(ev.role)}"></span> <span>Challenge — ${escHtml(ROLE_NAMES[ev.role] || ev.role)}</span><span class="session-col-meta" data-challenge-meta></span>`;
        }
      } else if (ev.type === 'delta') {
        const bufKey = `${ev.phase || 'default'}:${ev.role || 'jarvis'}`;
        buffers[bufKey] = (buffers[bufKey] || '') + (ev.delta || '');
        if (ev.phase === 'brief') briefEl.innerHTML = renderMd(buffers[bufKey]);
        else if (ev.phase === 'challenge') challengeBody.innerHTML = renderMd(buffers[bufKey]);
        else if (ev.phase === 'deliberate') {
          const col = ensureColumn(grid, ev.role);
          col.querySelector('.session-col-body').innerHTML = renderMd(buffers[bufKey]);
        }
        messagesEl.scrollTop = messagesEl.scrollHeight;
      } else if (ev.type === 'member_done') {
        const dur = fmtDur(ev.durationMs);
        const info = [shortModel(ev.model), dur].filter(Boolean).join(' · ');
        if (ev.phase === 'brief' && briefMeta && info) {
          briefMeta.textContent = info;
        } else if (ev.phase === 'deliberate') {
          const col = ensureColumn(grid, ev.role);
          col.classList.remove('is-speaking');
          const m = col.querySelector('[data-seat-meta]');
          if (m && info) m.textContent = info;
          const st = col.querySelector('.session-col-status');
          if (st) st.textContent = 'done';
        } else if (ev.phase === 'challenge') {
          const cm = challengeHead.querySelector('[data-challenge-meta]');
          if (cm && info) cm.textContent = info;
        }
      } else if (ev.type === 'packet') {
        packet = ev.packet;
        packetEl.hidden = false;
        packetEl.innerHTML = renderPacket(packet, vaultPath, vaultEphemeral);
      } else if (ev.type === 'vault') {
        vaultPath = ev.path || '';
        vaultEphemeral = !!ev.ephemeral;
        if (packet) packetEl.innerHTML = renderPacket(packet, vaultPath, vaultEphemeral);
      } else if (ev.type === 'vault_error') {
        foot.innerHTML = `<span class="session-note session-note--err">Vault minutes failed: ${escHtml(ev.error)}</span>`;
      } else if (ev.type === 'done') {
        card.classList.remove('is-live');
        updateStepper(stepperEl, 'packet', true);
        const dur = fmtDur(ev.durationMs);
        phaseEl.textContent = dur ? `Completed in ${dur}` : 'Session complete';
        if (ev.demo) {
          foot.innerHTML = '<span class="session-note">Demo session — add any provider key in Settings for live models.</span>';
        } else if (vaultPath) {
          foot.innerHTML = `<span class="session-note">Minutes saved · ${escHtml(vaultPath)}${dur ? ` · ${escHtml(dur)}` : ''}</span>`;
        } else if (!foot.innerHTML) {
          foot.innerHTML = `<span class="session-note">Session closed${dur ? ` · ${escHtml(dur)}` : ''}.</span>`;
        }
      } else if (ev.type === 'error') {
        foot.innerHTML = `<span class="session-note session-note--err">${escHtml(ev.error)}</span>`;
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('');
        if (!line) continue;
        try {
          handle(JSON.parse(line));
        } catch {
          /* skip */
        }
      }
    }

    card.classList.remove('is-live');

    if (packet) {
      saveLocalSession({
        id: sessionMeta.id,
        timestamp: new Date().toISOString(),
        directive: message,
        decision: packet.decision || packet.goal || '',
        seats: sessionMeta.seats,
        challenger: sessionMeta.challenger,
        vaultPath,
        packet,
      });
    }

    // Wire interactive Decision Packet action bar
    packetEl?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pkt]');
      if (!btn || !packet) return;
      const action = btn.dataset.pkt;
      const feedback = packetEl.querySelector('[data-pkt-feedback]');

      if (action === 'copy') {
        const md = packetToMarkdown(packet, message);
        await navigator.clipboard?.writeText(md);
        btn.textContent = 'Copied';
        setTimeout(() => (btn.textContent = 'Copy Markdown'), 1400);
      } else if (action === 'projects' || action === 'canvas') {
        btn.disabled = true;
        if (feedback) feedback.textContent = 'Saving…';
        try {
          const authHdrs = window.__boardroomSettings?.getAuthHeaders?.() || {};
          const r = await fetch('/api/vault/actions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHdrs },
            body: JSON.stringify({
              sessionId: sessionMeta.id,
              directive: message,
              decision: packet.decision || packet.goal,
              actions: packet.actions || [],
              pushToProjects: action === 'projects',
              pushToCanvas: action === 'canvas',
            }),
          });
          const data = await r.json();
          if (!r.ok) throw new Error(data.message || data.error || `HTTP ${r.status}`);
          if (feedback) {
            feedback.textContent =
              action === 'projects'
                ? `✓ Added ${data.tasksAdded} task(s) to Active Projects`
                : `✓ Added ${data.nodesAdded} node(s) to Canvas`;
          }
          btn.textContent = action === 'projects' ? 'Pushed ✓' : 'Sent ✓';
        } catch (err) {
          if (feedback) feedback.textContent = `Error: ${err.message}`;
          btn.disabled = false;
        }
      } else if (action === 'minutes' && vaultPath) {
        window.__boardroomNotepad?.openFile?.(vaultPath);
      } else if (action === 'followup') {
        window.__boardroom?.setFollowupContext?.(
          packet.decision || message,
          packetToMarkdown(packet, message)
        );
      }
    });

    return { packet, vaultPath, id: sessionMeta.id };
  }

  window.__boardSession = {
    runBoardSession,
    loadLocalHistory,
    packetToMarkdown,
  };
})();
