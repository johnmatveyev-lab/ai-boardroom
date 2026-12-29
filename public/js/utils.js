/**
 * utils.js — Shared safe escaping & board metadata (loaded before all app scripts)
 */
(() => {
  const HTML_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_MAP[ch]);
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, '&#96;');
  }

  const ROLE_NAMES = {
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

  const ROLE_SHORT_NAMES = {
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

  window.__boardroomUtils = {
    escapeHtml,
    escapeAttr,
    ROLE_NAMES,
    ROLE_SHORT_NAMES,
  };
})();
