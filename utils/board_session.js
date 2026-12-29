/**
 * board_session.js — Seat selection, follow-up context & prompt packs (v3.0)
 */

export const ROLE_LABELS = {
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

export const VALID_SEAT_ROLES = [
  'architect',
  'coder',
  'creative',
  'analyst',
  'product',
  'devops',
  'security',
  'qa',
];

const RULES = [
  { re: /code|implement|api|bug|refactor|function|mvp|app|repo|typescript|python|deploy|database|postgres/i, roles: ['coder', 'architect'] },
  { re: /design|brand|copy|landing|ui|ux|visual|marketing|gtm|go.to.market|launch/i, roles: ['creative', 'product'] },
  { re: /market|research|compet|pricing|data|analy|forecast|cfo|revenue|cost|budget|hiring/i, roles: ['analyst', 'product'] },
  { re: /roadmap|user stor|requirement|mvp|feature|backlog|product|strategy/i, roles: ['product', 'architect'] },
  { re: /infra|ci\/cd|docker|k8s|scale|observab|sre|vercel|cloud|server/i, roles: ['devops', 'coder'] },
  { re: /auth|secur|xss|owasp|privacy|encrypt|ciso|compliance|audit/i, roles: ['security', 'coder'] },
  { re: /test|qa|regress|edge case|quality|reliability/i, roles: ['qa', 'coder'] },
];

const DEFAULT_FALLBACK_SEATS = ['architect', 'product', 'analyst'];

/**
 * Pick 3 relevant board seats (or use validated custom seats, 2–4 seats).
 */
export function pickSeats(directive = '', customSeats = null) {
  if (Array.isArray(customSeats) && customSeats.length) {
    const valid = [...new Set(customSeats.map((s) => String(s).toLowerCase().trim()))].filter((r) =>
      VALID_SEAT_ROLES.includes(r)
    );
    if (valid.length >= 2) return valid.slice(0, 4);
  }

  const scored = new Map();
  scored.set('architect', 1);
  for (const rule of RULES) {
    if (!rule.re.test(directive)) continue;
    for (const r of rule.roles) scored.set(r, (scored.get(r) || 0) + 2);
  }
  const seats = [...scored.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([r]) => r)
    .filter((r) => r !== 'jarvis')
    .slice(0, 3);

  for (const fb of DEFAULT_FALLBACK_SEATS) {
    if (seats.length >= 3) break;
    if (!seats.includes(fb)) seats.push(fb);
  }
  return [...new Set(seats)].slice(0, 3);
}

/**
 * Pick an adversarial challenger, preferring a role NOT already seated when possible.
 */
export function pickChallenger(seats = [], directive = '', customChallenger = null) {
  if (customChallenger && VALID_SEAT_ROLES.includes(String(customChallenger).toLowerCase())) {
    return String(customChallenger).toLowerCase();
  }
  if (/auth|secur|privacy|xss|owasp/i.test(directive)) return 'security';
  if (/test|qa|ship|launch|quality/i.test(directive)) return 'qa';

  const preferred = seats.includes('coder') || seats.includes('devops') ? ['security', 'qa', 'analyst'] : ['qa', 'security', 'analyst'];
  const unseated = preferred.find((r) => !seats.includes(r));
  return unseated || preferred[0];
}

export function briefPrompt(directive, context = '') {
  const ctxBlock = context ? `\nPrior context / decision:\n"""${String(context).slice(0, 1200)}"""\n` : '';
  return `Stakeholder directive:\n"""${directive}"""${ctxBlock}\nWrite a crisp 5-line board brief:
1. Goal (one sentence)
2. Constraints (time, quality, risk)
3. Who should speak and why
4. What "done" looks like
5. What we will NOT do

Be terse. No preamble.`;
}

export function memberPrompt(directive, brief, role, context = '') {
  const ctxBlock = context ? `\nPrior context:\n${String(context).slice(0, 800)}\n` : '';
  return `BOARD SESSION

Stakeholder directive:
"""${directive}"""${ctxBlock}

JARVIS brief:
${brief}

You are seated as ${ROLE_LABELS[role] || role}. Give YOUR seat's perspective only.
- 4–6 sharp, concrete bullets
- Be specific and opinionated (name trade-offs, tools, numbers, or files)
- Call out one genuine dissent or blind spot
- End with a single recommended next action owned by YOUR function
No fluff, no repeating the brief.`;
}

export function challengePrompt(directive, brief, transcripts, challenger) {
  const body = Object.entries(transcripts)
    .map(([role, text]) => `### ${ROLE_LABELS[role] || role}\n${text}`)
    .join('\n\n');
  return `You are ${ROLE_LABELS[challenger]}. The seated board members just spoke. Stress-test and challenge their plan.

Directive: ${directive}

Brief:
${brief}

Deliberation:
${body}

Output:
- 3 hardest questions / hidden blockers
- What would make you REJECT this plan
- One concrete condition required for your sign-off
Be sharp and direct.`;
}

export function packetPrompt(directive, brief, transcripts, challenge) {
  const body = Object.entries(transcripts)
    .map(([role, text]) => `### ${ROLE_LABELS[role] || role}\n${text}`)
    .join('\n\n');
  return `Compile the executive Decision Packet for this board session. Return ONLY valid JSON (no markdown fences):

{
  "decision": "one-sentence crisp executive decision",
  "goal": "measurable goal",
  "plan": ["concrete step 1", "concrete step 2", "concrete step 3"],
  "risks": ["top risk 1 + mitigation", "top risk 2 + mitigation"],
  "actions": [{"owner":"coder","action":"concrete deliverable"},{"owner":"product","action":"concrete deliverable"}],
  "files": ["path or artifact name"],
  "dissent": "the strongest unresolved objection to watch"
}

Directive: ${directive}

Brief:
${brief}

Deliberation:
${body}

Challenge (${challenge.role}):
${challenge.content}`;
}

export function parsePacket(text) {
  if (!text) return null;
  try {
    const cleaned = String(text).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const match = cleaned.match(/\{[\s\S]*\}/);
    const json = JSON.parse(match ? match[0] : cleaned);
    if (!json.decision && !json.goal) return null;
    return {
      decision: String(json.decision || json.goal || ''),
      goal: String(json.goal || json.decision || ''),
      plan: Array.isArray(json.plan) ? json.plan.map(String) : [],
      risks: Array.isArray(json.risks) ? json.risks.map(String) : [],
      actions: Array.isArray(json.actions)
        ? json.actions.map((a) => ({
            owner: String(a.owner || a.role || 'jarvis'),
            action: String(a.action || a.task || ''),
          }))
        : [],
      files: Array.isArray(json.files) ? json.files.map(String) : [],
      dissent: String(json.dissent || ''),
    };
  } catch {
    return null;
  }
}

export function minutesMarkdown({ directive, brief, seats, transcripts, challenge, packet, id }) {
  const when = new Date().toISOString();
  const lines = [
    `# Board session — ${when.slice(0, 16).replace('T', ' ')}`,
    '',
    `id: \`${id}\``,
    '',
    '## Directive',
    '',
    directive,
    '',
    '## Brief',
    '',
    brief || '_none_',
    '',
    `## Seats: ${seats.map((s) => ROLE_LABELS[s] || s).join(', ')}`,
    '',
  ];
  for (const [role, text] of Object.entries(transcripts || {})) {
    lines.push(`### ${ROLE_LABELS[role] || role}`, '', text || '_silent_', '');
  }
  if (challenge?.content) {
    lines.push(`## Challenge — ${ROLE_LABELS[challenge.role] || challenge.role}`, '', challenge.content, '');
  }
  if (packet) {
    lines.push('## Decision packet', '');
    lines.push(`**Decision:** ${packet.decision}`, '');
    if (packet.goal && packet.goal !== packet.decision) lines.push(`**Goal:** ${packet.goal}`, '');
    if (packet.plan?.length) lines.push('**Plan**', ...packet.plan.map((p) => `- ${p}`), '');
    if (packet.risks?.length) lines.push('**Risks**', ...packet.risks.map((p) => `- ${p}`), '');
    if (packet.actions?.length) {
      lines.push('**Actions**', ...packet.actions.map((a) => `- [ ] **${a.owner}:** ${a.action}`), '');
    }
    if (packet.dissent) lines.push(`**Dissent:** ${packet.dissent}`, '');
    lines.push(`<!-- PACKET_JSON:${JSON.stringify(packet)} -->`, '');
  }
  return lines.join('\n');
}

export function slugify(text) {
  return String(text || 'session')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'session';
}

export function demoSession(directive, customSeats = null, customChallenger = null) {
  const seats = pickSeats(directive, customSeats);
  const challenger = pickChallenger(seats, directive, customChallenger);
  const brief =
    `1. Goal: turn "${directive.slice(0, 80)}" into an executable Decision Packet.\n` +
    `2. Constraints: live parallel deliberation, honest dissent, zero fluff.\n` +
    `3. Seats: ${seats.map((s) => ROLE_LABELS[s] || s).join(', ')}.\n` +
    `4. Done: a Decision Packet with owners pushed to Active Projects & Canvas.\n` +
    `5. Won't: fabricate metrics or ship unverified work.`;
  const transcripts = {};
  for (const role of seats) {
    transcripts[role] =
      `- **Demo seat (${ROLE_LABELS[role]}):** Add any provider key (Gemini, NVIDIA, Anthropic, OpenAI, xAI, or OpenRouter) in Settings for live reasoning.\n` +
      `- Scope: I own the **${role}** workstream for this directive.\n` +
      `- Risk: Running in offline demo mode gives placeholder structure instead of live analysis.\n` +
      `- **Next action:** Add an API key in Settings and click **Follow-up Round** or re-run live.`;
  }
  const challenge = {
    role: challenger,
    content:
      `- **Hardest question:** Which live provider key unlocks real deliberation for this team?\n` +
      `- **Reject condition:** Treating demo output as a real business decision.\n` +
      `- **Condition to accept:** Configure a live LLM key, re-run the session, and push owners to Active Projects.`,
  };
  const packet = {
    decision: 'Connect a live LLM provider key in Settings and re-run this directive with the full board.',
    goal: 'Bring live multi-agent deliberation online.',
    plan: [
      'Open Settings and paste a Gemini, NVIDIA NIM, Anthropic, OpenAI, or xAI key',
      'Click Test on the provider card to verify latency',
      'Re-run this directive and push the Decision Packet actions to Active Projects & Canvas',
    ],
    risks: ['Demo responses are structural previews, not real analysis'],
    actions: [
      { owner: 'jarvis', action: 'Verify live provider connectivity in Settings' },
      { owner: seats[0] || 'architect', action: 'Re-run full board deliberation with live models' },
    ],
    files: ['sessions/demo-decision.md'],
    dissent: 'A demo packet is a dry run until backed by live models.',
  };
  return { seats, challenger, brief, transcripts, challenge, packet };
}

export default {
  ROLE_LABELS,
  VALID_SEAT_ROLES,
  pickSeats,
  pickChallenger,
  briefPrompt,
  memberPrompt,
  challengePrompt,
  packetPrompt,
  parsePacket,
  minutesMarkdown,
  slugify,
  demoSession,
};
