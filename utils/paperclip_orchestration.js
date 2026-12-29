/**
 * Agent activity store — real in-process task tracking for the Agent Monitor UI (v3.0).
 * Tracks dynamic busy/idle status, completion counts, latency, and per-seat board tasks.
 */

const BOARD_AGENTS = {
  jarvis: { id: 'agent-jarvis', name: 'JARVIS', role: 'chief-of-staff', description: 'Chief of Staff' },
  architect: { id: 'agent-architect', name: 'Architect', role: 'ceo', description: 'CEO / Strategy' },
  coder: { id: 'agent-coder', name: 'Coder', role: 'cto', description: 'CTO / Engineering' },
  creative: { id: 'agent-creative', name: 'Creative', role: 'cmo', description: 'CMO / Design' },
  analyst: { id: 'agent-analyst', name: 'Analyst', role: 'cfo', description: 'CFO / Research' },
  product: { id: 'agent-product', name: 'Product', role: 'cpo', description: 'CPO / Roadmap' },
  devops: { id: 'agent-devops', name: 'DevOps', role: 'sre', description: 'SRE / Infrastructure' },
  security: { id: 'agent-security', name: 'Security', role: 'ciso', description: 'CISO / Hardening' },
  qa: { id: 'agent-qa', name: 'QA Lead', role: 'cqo', description: 'CQO / Testing' },
};

const tasks = new Map();
const MAX_TASKS = 250;

export function getAgent(role) {
  return BOARD_AGENTS[role] || BOARD_AGENTS.jarvis;
}

export function getAllAgents() {
  const allTasks = [...tasks.values()];
  return Object.values(BOARD_AGENTS).map((a) => {
    const activeTasks = allTasks.filter((t) => t.agentId === a.id && t.status === 'in_progress').length;
    const completedTasks = allTasks.filter((t) => t.agentId === a.id && t.status === 'done').length;
    return {
      ...a,
      status: activeTasks > 0 ? 'busy' : 'idle',
      activeTasks,
      completedTasks,
    };
  });
}

export function createTask(agentId, title, description) {
  const now = new Date().toISOString();
  const task = {
    id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    agentId,
    title,
    description: String(description || ''),
    status: 'assigned',
    createdAt: now,
    updatedAt: now,
    executionLog: [],
  };
  tasks.set(task.id, task);
  while (tasks.size > MAX_TASKS) {
    const oldest = tasks.keys().next().value;
    tasks.delete(oldest);
  }
  return task;
}

export function updateTaskStatus(taskOrId, status, message) {
  const task = typeof taskOrId === 'string' ? tasks.get(taskOrId) : taskOrId;
  if (!task) return null;
  task.status = status;
  task.updatedAt = new Date().toISOString();
  task.executionLog.push({
    timestamp: task.updatedAt,
    status,
    message: String(message || status),
  });
  tasks.set(task.id, task);
  return task;
}

export async function orchestrateMessage({ message, sessionId = 'default', role = 'jarvis', label = 'Chat' }) {
  const agent = getAgent(role);
  const task = createTask(agent.id, `${label}: "${String(message).slice(0, 56)}"`, message);
  updateTaskStatus(task, 'in_progress', `${agent.name} started ${label.toLowerCase()}`);
  return { task, agent, sessionId, timestamp: new Date().toISOString() };
}

export async function completeTask(taskId, summary = 'Completed') {
  return updateTaskStatus(taskId, 'done', summary);
}

export async function failTask(taskId, err = 'Failed') {
  return updateTaskStatus(taskId, 'failed', err);
}

export async function getTaskStatus(taskId) {
  const task = tasks.get(taskId);
  if (!task) {
    return { taskId, status: 'unknown', message: 'Task not found' };
  }
  return {
    taskId: task.id,
    status: task.status,
    message: task.executionLog.at(-1)?.message || task.status,
    task,
  };
}

export function listTasks(limit = 50) {
  return [...tasks.values()]
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .slice(0, limit);
}

export default {
  getAgent,
  getAllAgents,
  createTask,
  updateTaskStatus,
  orchestrateMessage,
  getTaskStatus,
  completeTask,
  failTask,
  listTasks,
};
