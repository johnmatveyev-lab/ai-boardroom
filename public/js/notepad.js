/**
 * notepad.js — Vault Notepad v3.0 (Markdown editor + live preview + programmatic open)
 */

export function initNotepad() {
  const btn = document.getElementById('notepadBtn');
  const modal = document.getElementById('notepadModal');
  const closeBtn = document.getElementById('notepadClose');
  const refreshBtn = document.getElementById('notepadRefresh');
  const newBtn = document.getElementById('notepadNew');
  const previewBtn = document.getElementById('notepadPreviewToggle');
  const previewEl = document.getElementById('notepadPreview');
  const filesEl = document.getElementById('notepadFiles');
  const pathEl = document.getElementById('notepadPath');
  const textEl = document.getElementById('notepadText');
  const loadBtn = document.getElementById('notepadLoad');
  const saveBtn = document.getElementById('notepadSave');
  const statusEl = document.getElementById('notepadStatus');

  if (!btn || !modal) return;

  let currentPath = '';
  let previewMode = false;

  function authHeaders() {
    return window.__boardroomSettings?.getAuthHeaders?.() || {};
  }

  function setStatus(text, type = '') {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.dataset.type = type;
  }

  function setPreview(on) {
    previewMode = !!on;
    if (previewEl && textEl) {
      previewEl.hidden = !previewMode;
      textEl.hidden = previewMode;
      if (previewMode) {
        const render = window.__boardroomUtils?.renderMarkdown;
        previewEl.innerHTML = render ? render(textEl.value || '_Empty note_') : escapeHtml(textEl.value || '');
      }
    }
    if (previewBtn) previewBtn.textContent = previewMode ? 'Edit' : 'Preview';
  }

  function openModal(initialPath = '') {
    modal.hidden = false;
    setPreview(false);
    setStatus('Loading vault…');
    loadFileList().finally(async () => {
      if (initialPath) {
        if (pathEl) pathEl.value = initialPath;
        await loadFile(initialPath);
      } else {
        setStatus('');
      }
    });
    setTimeout(() => pathEl?.focus(), 50);
  }

  function closeModal() {
    modal.hidden = true;
    setStatus('');
  }

  async function loadFileList() {
    if (!filesEl) return;
    filesEl.innerHTML = '<div class="notepad-empty">Loading…</div>';
    try {
      const res = await fetch('/api/vault', { headers: authHeaders() });
      const data = await res.json();
      const files = (data.files || []).slice().sort();
      if (!files.length) {
        filesEl.innerHTML = '<div class="notepad-empty">No markdown files found.</div>';
        return;
      }
      filesEl.innerHTML = files
        .map(
          (f) => `
          <button type="button" class="notepad-file${f === currentPath ? ' active' : ''}" data-path="${escapeAttr(f)}">
            ${escapeHtml(f)}
          </button>`
        )
        .join('');
      filesEl.querySelectorAll('.notepad-file').forEach((b) => {
        b.addEventListener('click', async () => {
          const p = b.dataset.path || '';
          if (!p) return;
          if (pathEl) pathEl.value = p;
          await loadFile(p);
        });
      });
    } catch {
      filesEl.innerHTML = '<div class="notepad-empty">Failed to load vault.</div>';
    }
  }

  async function loadFile(filePath) {
    const p = (filePath || '').trim();
    if (!p) return;
    setStatus('Loading…');
    try {
      const res = await fetch(`/api/vault/${encodeURIComponent(p).replace(/%2F/g, '/')}`, {
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error('Not found');
      const data = await res.json();
      currentPath = p;
      if (textEl) textEl.value = data.content || '';
      if (previewMode) setPreview(true);
      setStatus(`Loaded ${p}`, 'ok');
      await loadFileList();
      setTimeout(() => setStatus(''), 1200);
    } catch {
      setStatus(`Could not load ${p}`, 'error');
      setTimeout(() => setStatus(''), 2000);
    }
  }

  async function saveFile() {
    const p = (pathEl?.value || '').trim();
    if (!p) {
      setStatus('Enter a file path to save', 'error');
      setTimeout(() => setStatus(''), 2000);
      return;
    }

    setStatus('Saving…');
    try {
      const res = await fetch('/api/vault/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          filePath: p,
          content: textEl?.value || '',
          actor: 'jarvis',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || data.error || `HTTP ${res.status}`);
      }
      currentPath = p;
      setStatus(data.storage === 'ephemeral' ? `Saved ${p} (session cache)` : `Saved ${p}`, 'ok');
      await loadFileList();
      setTimeout(() => setStatus(''), 1500);
    } catch (e) {
      setStatus(e.message || 'Save failed', 'error');
      setTimeout(() => setStatus(''), 3000);
    }
  }

  btn.addEventListener('click', () => openModal());
  closeBtn?.addEventListener('click', closeModal);
  refreshBtn?.addEventListener('click', loadFileList);
  newBtn?.addEventListener('click', () => {
    const day = new Date().toISOString().slice(0, 10);
    currentPath = '';
    if (pathEl) pathEl.value = `notes/${day}-note.md`;
    if (textEl) textEl.value = `# Note — ${day}\n\n`;
    setPreview(false);
    textEl?.focus();
    setStatus('New draft', '');
  });
  previewBtn?.addEventListener('click', () => setPreview(!previewMode));
  loadBtn?.addEventListener('click', () => loadFile(pathEl?.value));
  saveBtn?.addEventListener('click', saveFile);

  document.addEventListener('keydown', (e) => {
    if (modal.hidden) return;
    if (e.key === 'Escape') closeModal();
    const isSave = (e.key === 's' || e.key === 'S') && (e.metaKey || e.ctrlKey);
    if (isSave) {
      e.preventDefault();
      saveFile();
    }
  });

  window.__boardroomNotepad = {
    openFile: (filePath) => openModal(filePath),
    close: closeModal,
  };
}

function escapeHtml(text) {
  if (window.__boardroomUtils?.escapeHtml) return window.__boardroomUtils.escapeHtml(text);
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(text ?? '').replace(/[&<>"']/g, (c) => map[c]);
}

function escapeAttr(text) {
  return escapeHtml(text);
}
