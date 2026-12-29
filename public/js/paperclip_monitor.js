/**
 * paperclip_monitor.js — Agent Activity Panel v3.0
 *
 * Fixes:
 * - Clears polling setInterval on close (eliminates permanent background request leak)
 * - Single-instance modal guard + backdrop & Escape close
 * - Passes active button directly to switchTab (removes deprecated window.event)
 * - Escapes all dynamic text + shows live busy/idle agent states & task metrics
 */

let pollTimer = null;

function escHtml(s) {
  if (window.__boardroomUtils?.escapeHtml) return window.__boardroomUtils.escapeHtml(s);
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function initPaperclipMonitor() {
  const monitorBtn = document.getElementById('monitorBtn');
  if (!monitorBtn) return;
  monitorBtn.addEventListener('click', openMonitorModal);
}

function closeMonitorModal() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  const existing = document.getElementById('paperclipMonitorModal');
  if (existing) existing.remove();
}

function openMonitorModal() {
  // Single-instance guard
  if (document.getElementById('paperclipMonitorModal')) {
    closeMonitorModal();
    return;
  }

  const modal = document.createElement('div');
  modal.className = 'paperclip-monitor-modal';
  modal.id = 'paperclipMonitorModal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Agent Activity Monitor');
  modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h2>Agent Activity</h2>
        <button type="button" class="modal-close" id="monitorModalClose" aria-label="Close monitor">&times;</button>
      </div>

      <div class="monitor-tabs" role="tablist">
        <button type="button" class="tab-btn active" data-tab="agents" role="tab" aria-selected="true">Agents</button>
        <button type="button" class="tab-btn" data-tab="tasks" role="tab" aria-selected="false">Tasks</button>
        <button type="button" class="tab-btn" data-tab="logs" role="tab" aria-selected="false">Logs</button>
      </div>

      <div class="tab-content active" id="agents-tab">
        <div class="agents-grid" id="agentsGrid">
          <p class="loading">Loading agents...</p>
        </div>
      </div>

      <div class="tab-content" id="tasks-tab">
        <div class="tasks-list" id="tasksList">
          <p class="loading">Loading tasks...</p>
        </div>
      </div>

      <div class="tab-content" id="logs-tab">
        <div class="logs-viewer" id="logsViewer">
          <p class="loading">Loading logs...</p>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  modal.querySelector('#monitorModalClose')?.addEventListener('click', closeMonitorModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeMonitorModal();
  });

  modal.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(modal, btn.dataset.tab, btn);
    });
  });

  const refreshAll = () => {
    if (!document.getElementById('paperclipMonitorModal')) {
      closeMonitorModal();
      return;
    }
    loadAgents();
    loadTasks();
    loadLogs();
  };

  refreshAll();
  pollTimer = setInterval(refreshAll, 3000);
}

function switchTab(modal, tabName, activeBtn) {
  modal.querySelectorAll('.tab-content').forEach((tab) => tab.classList.remove('active'));
  modal.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.remove('active');
    btn.setAttribute('aria-selected', 'false');
  });
  const target = modal.querySelector(`#${tabName}-tab`);
  if (target) target.classList.add('active');
  if (activeBtn) {
    activeBtn.classList.add('active');
    activeBtn.setAttribute('aria-selected', 'true');
  }
}

async function loadAgents() {
  try {
    const res = await fetch('/api/paperclip/agents');
    const data = await res.json();
    const grid = document.getElementById('agentsGrid');
    if (!grid) return;

    if (!data.agents || data.agents.length === 0) {
      grid.innerHTML = '<p>No agents configured.</p>';
      return;
    }

    grid.innerHTML = data.agents
      .map(
        (agent) => `
        <div class="agent-card ${agent.status === 'busy' ? 'is-busy' : ''}">
          <div class="agent-icon">◆</div>
          <div class="agent-info">
            <div class="agent-head-row">
              <h3>${escHtml(agent.name)}</h3>
              <span class="agent-status-pill status-${escHtml(agent.status || 'idle')}">${escHtml(agent.status || 'idle')}</span>
            </div>
            <p class="role">${escHtml(agent.role)}</p>
            <p class="description">${escHtml(agent.description)}</p>
            <span class="agent-id">${escHtml(agent.activeTasks || 0)} active · ${escHtml(agent.completedTasks || 0)} done</span>
          </div>
        </div>`
      )
      .join('');
  } catch (err) {
    console.error('[Monitor] Error loading agents:', err);
    const grid = document.getElementById('agentsGrid');
    if (grid) grid.innerHTML = '<p class="error">Failed to load agents</p>';
  }
}

async function loadTasks() {
  try {
    const res = await fetch('/api/paperclip/tasks');
    const data = await res.json();
    const list = document.getElementById('tasksList');
    if (!list) return;

    if (!data.tasks || data.tasks.length === 0) {
      list.innerHTML = '<p class="loading">No tasks yet — send a chat or start a Board session.</p>';
      return;
    }

    list.innerHTML = data.tasks
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 25)
      .map((task) => {
        const lastLog = Array.isArray(task.executionLog) && task.executionLog.length
          ? task.executionLog[task.executionLog.length - 1].message
          : '';
        return `
          <div class="task-item status-${escHtml(task.status)}">
            <div class="task-header">
              <span class="task-id">${escHtml(String(task.id || '').substring(0, 14))}</span>
              <span class="task-status">${escHtml(task.status)}</span>
            </div>
            <p class="task-title">${escHtml(task.title)}</p>
            <p class="task-description">${escHtml(String(lastLog || task.description || '').substring(0, 140))}</p>
            <div class="task-meta">
              <small>${escHtml(new Date(task.createdAt).toLocaleTimeString())}</small>
              <small>${escHtml(task.agentId)}</small>
            </div>
          </div>`;
      })
      .join('');
  } catch (err) {
    console.error('[Monitor] Error loading tasks:', err);
    const list = document.getElementById('tasksList');
    if (list) list.innerHTML = '<p class="error">Failed to load tasks</p>';
  }
}

async function loadLogs() {
  try {
    const res = await fetch('/api/vault/analytics');
    const data = await res.json();
    const viewer = document.getElementById('logsViewer');
    if (!viewer) return;

    if (!data.agentActivity || Object.keys(data.agentActivity).length === 0) {
      viewer.innerHTML = '<p class="loading">No activity logs yet.</p>';
      return;
    }

    const summary = Object.entries(data.agentActivity)
      .sort((a, b) => b[1] - a[1])
      .map(
        ([agent, count]) => `
        <div class="log-entry">
          <strong>${escHtml(agent)}</strong>: ${escHtml(count)} events
        </div>`
      )
      .join('');

    viewer.innerHTML = summary || '<p>No logs available</p>';
  } catch (err) {
    console.error('[Monitor] Error loading logs:', err);
    const viewer = document.getElementById('logsViewer');
    if (viewer) viewer.innerHTML = '<p class="error">Failed to load logs</p>';
  }
}
