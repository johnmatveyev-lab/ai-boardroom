/**
 * vault.js — Vault files, Mind Map graph, Analytics, Sessions Archive & Decision Actions (v3.0)
 */

import { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';
import {
  readVault,
  listVault,
  writeVault,
  appendVault,
  listSessions,
  getVaultPath,
  isEphemeralVault,
  logSystemEvent,
} from '../utils/vault.js';
import { requireWriteAuth } from '../utils/auth.js';

const router = Router();
const BASE_PATH = path.resolve(process.cwd());

async function buildForceGraphData(dirPath, rootId, displayPrefix, depth = 0) {
  let nodes = [];
  let links = [];

  if (depth > 3) return { nodes, links };

  try {
    const items = await fs.readdir(dirPath, { withFileTypes: true });
    for (const item of items) {
      if (item.name === 'node_modules' || item.name === '.git' || item.name.startsWith('.')) continue;

      const fullPath = path.join(dirPath, item.name);
      const nodeId = displayPrefix ? `${displayPrefix}/${item.name}` : item.name;
      const isDir = item.isDirectory();

      let group = 1;
      if (nodeId.startsWith('obsidian_vault')) group = 2;
      else if (nodeId.startsWith('routes') || nodeId.startsWith('utils')) group = 3;
      else if (nodeId.startsWith('public')) group = 4;

      nodes.push({ id: nodeId, name: item.name, group, isDir });
      links.push({ source: rootId, target: nodeId });

      if (isDir) {
        const childGraph = await buildForceGraphData(fullPath, nodeId, nodeId, depth + 1);
        nodes = nodes.concat(childGraph.nodes);
        links = links.concat(childGraph.links);
      }
    }
  } catch (error) {
    console.warn('[Mind Map] Error scanning', dirPath, error.message);
  }

  return { nodes, links };
}

router.get('/mindmap', async (_req, res) => {
  const rootId = 'AI Boardroom';
  let nodes = [{ id: rootId, name: 'AI Boardroom Hub', group: 0, isDir: true }];
  let links = [];

  // Scan live writable vault under the obsidian_vault prefix so Mind Map reflects new session notes
  const liveVault = await getVaultPath();
  const vaultGraph = await buildForceGraphData(liveVault, rootId, 'obsidian_vault', 0);
  nodes = nodes.concat(vaultGraph.nodes);
  links = links.concat(vaultGraph.links);

  const codeFolders = ['routes', 'utils', 'public', 'api'];
  for (const folder of codeFolders) {
    const g = await buildForceGraphData(path.join(BASE_PATH, folder), rootId, folder, 0);
    nodes = nodes.concat(g.nodes);
    links = links.concat(g.links);
  }

  const coreFiles = ['server.js', 'package.json', 'vercel.json'];
  coreFiles.forEach((file) => {
    nodes.push({ id: file, name: file, group: 1, isDir: false });
    links.push({ source: rootId, target: file });
  });

  res.json({ nodes, links });
});

router.get('/analytics', async (_req, res) => {
  try {
    let logContent = '';
    try {
      logContent = await readVault('00_system_logs.md');
    } catch {
      return res.json({
        metrics: { totalEvents: 0, chatQueries: 0, boardSessions: 0, serverStarts: 0 },
        agentActivity: {},
        storage: isEphemeralVault() ? 'ephemeral' : 'persistent',
      });
    }

    const lines = logContent.split('\n').filter((l) => l.includes('['));
    let totalEvents = 0;
    let chatQueries = 0;
    let boardSessions = 0;
    let serverStarts = 0;
    const agentActivity = {};

    lines.forEach((line) => {
      totalEvents++;
      const match = line.match(/\[(.*?)\]/g);
      if (match && match.length >= 3) {
        const actor = match[1].replace('[', '').replace(']', '');
        const eventType = match[2].replace('[', '').replace(']', '');
        if (eventType === 'CHAT') chatQueries++;
        if (eventType === 'SESSION') boardSessions++;
        if (eventType === 'SERVER_START') serverStarts++;
        agentActivity[actor] = (agentActivity[actor] || 0) + 1;
      }
    });

    res.json({
      metrics: { totalEvents, chatQueries, boardSessions, serverStarts },
      agentActivity,
      storage: isEphemeralVault() ? 'ephemeral' : 'persistent',
    });
  } catch (error) {
    res.json({
      metrics: { totalEvents: 0, chatQueries: 0, boardSessions: 0, serverStarts: 0 },
      agentActivity: {},
      warning: error.message,
    });
  }
});

// GET /api/vault/sessions — list past Board Sessions & Decision Packets
router.get('/sessions', async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const sessions = await listSessions(limit);
    res.json({ sessions, storage: isEphemeralVault() ? 'ephemeral' : 'persistent' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/vault/actions — push a Decision Packet into Active Projects and/or Architecture Canvas
router.post('/actions', requireWriteAuth, async (req, res) => {
  try {
    const {
      directive = '',
      decision = '',
      actions = [],
      pushToProjects = false,
      pushToCanvas = false,
      sessionId = '',
    } = req.body || {};

    if (!decision && (!Array.isArray(actions) || !actions.length)) {
      return res.status(400).json({ error: 'Provide a decision or actions[] to push.' });
    }

    let tasksAdded = 0;
    let nodesAdded = 0;
    const today = new Date().toISOString().slice(0, 10);

    if (pushToProjects) {
      const validActions = (Array.isArray(actions) ? actions : []).filter((a) => a && (a.action || typeof a === 'string'));
      const lines = validActions.length
        ? validActions.map((a) =>
            typeof a === 'string' ? `- [ ] ${a}` : `- [ ] **${a.owner || 'jarvis'}:** ${a.action}`
          )
        : [`- [ ] Execute decision: ${decision}`];

      const section = [
        '',
        `### Decision: ${String(decision || directive).slice(0, 90)}`,
        `- **Date:** ${today}`,
        sessionId ? `- **Session:** \`${sessionId}\`` : null,
        directive ? `- **Directive:** ${String(directive).slice(0, 160)}` : null,
        '',
        ...lines,
        '',
      ]
        .filter((l) => l !== null)
        .join('\n');

      await appendVault('01_active_projects.md', section);
      tasksAdded = lines.length;
    }

    if (pushToCanvas) {
      let state = { version: 1, nodes: [], edges: [], pan: { x: 0, y: 0 }, zoom: 1 };
      try {
        const raw = await readVault('02_canvas_state.json');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
          state = parsed;
        }
      } catch {
        /* start fresh */
      }

      const maxY = state.nodes.reduce((acc, n) => Math.max(acc, Number(n.y) || 0), 0);
      const baseY = maxY + 220;
      const decisionNodeId = `dec_${Date.now().toString(36)}`;
      state.nodes.push({
        id: decisionNodeId,
        type: 'hub',
        title: String(decision || 'Board Decision').slice(0, 72),
        desc: String(directive || '').slice(0, 140),
        status: 'active',
        x: 340,
        y: baseY,
        w: 260,
      });
      nodesAdded++;

      const validActions = (Array.isArray(actions) ? actions : []).slice(0, 6);
      validActions.forEach((a, idx) => {
        const owner = typeof a === 'string' ? 'jarvis' : a.owner || 'jarvis';
        const text = typeof a === 'string' ? a : a.action || '';
        const actionId = `act_${Date.now().toString(36)}_${idx}`;
        state.nodes.push({
          id: actionId,
          type: 'task',
          title: `${String(owner).toUpperCase()}: ${String(text).slice(0, 52)}`,
          desc: String(text).slice(0, 160),
          status: 'pending',
          x: 80 + idx * 260,
          y: baseY + 190,
          w: 230,
        });
        state.edges.push({
          id: `e_${decisionNodeId}_${idx}`,
          from: decisionNodeId,
          to: actionId,
        });
        nodesAdded++;
      });

      state.updatedAt = new Date().toISOString();
      await writeVault('02_canvas_state.json', JSON.stringify(state, null, 2));
    }

    await logSystemEvent(
      'jarvis',
      'DECISION_ACTION',
      `Pushed decision (${tasksAdded} tasks, ${nodesAdded} canvas nodes)`
    );

    res.json({
      ok: true,
      tasksAdded,
      nodesAdded,
      storage: isEphemeralVault() ? 'ephemeral' : 'persistent',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/', async (_req, res) => {
  try {
    const files = await listVault();
    res.json({ files, storage: isEphemeralVault() ? 'ephemeral' : 'persistent' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/{*filepath}', async (req, res) => {
  try {
    const relPathRaw = req.params.filepath;
    const relPath = Array.isArray(relPathRaw) ? relPathRaw.join('/') : relPathRaw;
    if (!relPath) return res.status(400).json({ error: 'Missing vault filepath' });
    if (relPath.includes('..') || path.isAbsolute(relPath)) {
      return res.status(400).json({ error: 'Invalid path' });
    }
    const content = await readVault(relPath);
    res.json({ path: relPath, content });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.post('/write', requireWriteAuth, async (req, res) => {
  try {
    const { filePath, content, actor = 'system' } = req.body || {};
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'filePath is required' });
    }
    if (typeof content !== 'string') {
      return res.status(400).json({ error: 'content must be a string' });
    }
    if (filePath.includes('..') || path.isAbsolute(filePath) || filePath.includes('.env')) {
      return res.status(400).json({ error: 'Invalid or forbidden path' });
    }

    await writeVault(filePath, content);
    try {
      await logSystemEvent(actor, 'VAULT_WRITE', `Wrote ${filePath}`);
    } catch {
      /* ignore */
    }

    res.json({ success: true, path: filePath, storage: isEphemeralVault() ? 'ephemeral' : 'persistent' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
