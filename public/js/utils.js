/**
 * utils.js — Shared safe escaping, markdown rendering, and board metadata (v3.0)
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

  function safeHref(url) {
    try {
      const u = new URL(url, window.location.origin);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    } catch {
      /* ignore */
    }
    return '#';
  }

  /** Safe rich markdown renderer (escapes HTML first, supports code fences, tables, blockquotes, lists, links). */
  function renderMarkdown(text) {
    if (!text) return '';
    const codeBlocks = [];
    // Extract fenced code blocks before inline formatting so code stays pristine
    let src = String(text).replace(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const safeLang = escapeHtml(lang || 'code');
      const safeCode = escapeHtml(code.replace(/\n$/, ''));
      codeBlocks.push(
        `<pre class="md-code-block" data-lang="${safeLang}"><div class="md-code-head"><span class="md-code-lang">${safeLang}</span><button type="button" class="code-copy msg-action-btn" data-msg-action="copy-code">Copy</button></div><code class="lang-${safeLang}">${safeCode}</code></pre>`
      );
      return `\u0000CODEBLOCK_${idx}\u0000`;
    });

    const lines = src.split(/\r?\n/);
    const out = [];
    let i = 0;

    const inlineFormat = (raw) => {
      let s = escapeHtml(raw);
      // Inline code
      s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
      // Links
      s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
        return `<a href="${escapeAttr(safeHref(href))}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      });
      // Bold, italic, strikethrough
      s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/~~(.+?)~~/g, '<del>$1</del>');
      s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s.,!?:;)])/g, '$1<em>$2</em>');
      return s;
    };

    while (i < lines.length) {
      const line = lines[i];

      // Code block placeholder
      const cbMatch = line.trim().match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
      if (cbMatch) {
        out.push(codeBlocks[Number(cbMatch[1])]);
        i++;
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^([-*_]){3,}\s*$/.test(line.trim())) {
        out.push('<hr class="md-hr"/>');
        i++;
        continue;
      }

      // Headings
      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const lvl = hMatch[1].length;
        out.push(`<h${lvl}>${inlineFormat(hMatch[2])}</h${lvl}>`);
        i++;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        const bq = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          bq.push(inlineFormat(lines[i].replace(/^>\s?/, '')));
          i++;
        }
        out.push(`<blockquote>${bq.join('<br>')}</blockquote>`);
        continue;
      }

      // Markdown table
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (r) =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => inlineFormat(c.trim()));
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        out.push(
          `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headers
            .map((h) => `<th>${h}</th>`)
            .join('')}</tr></thead><tbody>${rows
            .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></div>`
        );
        continue;
      }

      // Unordered list (including task checkboxes)
      if (/^\s*([•\-*])\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*([•\-*])\s+/.test(lines[i])) {
          let item = lines[i].replace(/^\s*([•\-*])\s+/, '');
          if (/^\[x\]\s+/i.test(item)) {
            item = `<span class="md-check is-done">✓</span> ${inlineFormat(item.replace(/^\[x\]\s+/i, ''))}`;
          } else if (/^\[\s\]\s+/.test(item)) {
            item = `<span class="md-check">○</span> ${inlineFormat(item.replace(/^\[\s\]\s+/, ''))}`;
          } else {
            item = inlineFormat(item);
          }
          items.push(`<li>${item}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${inlineFormat(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Paragraph
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|>\s?|\s*([•\-*]|\d+\.)\s+|\u0000CODEBLOCK_\d+\u0000$)/.test(lines[i])
      ) {
        para.push(inlineFormat(lines[i]));
        i++;
      }
      if (para.length) out.push(`<p>${para.join('<br>')}</p>`);
    }

    return out.join('').replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || '');
  }

  function formatDuration(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n < 1000) return `${Math.round(n)}ms`;
    return `${(n / 1000).toFixed(1)}s`;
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
    safeHref,
    renderMarkdown,
    formatDuration,
    ROLE_NAMES,
    ROLE_SHORT_NAMES,
  };
})();
