/**
 * file_processor.js — Multimodal File Analysis Pipeline (v3.0)
 *
 * Upgrades:
 * - Uses sanitized env('GEMINI_API_KEY') + browser clientKeys.google
 * - Uses valid Gemini models (gemini-3.8-flash → gemini-2.5-flash fallback)
 * - Uses @google/genai v1 camelCase `inlineData` / `mimeType`
 * - Falls back to any configured text LLM (via routeToLLM) for text/md/csv when no Gemini key is present
 */

import { GoogleGenAI } from '@google/genai';
import fs from 'fs/promises';
import path from 'path';
import { env } from './env.js';
import { resolveKey } from './providers.js';
import { routeToLLM } from './llm_router.js';

const SYSTEM_INSTRUCTION = `You are a document intelligence agent for AI Boardroom.
Your job is to analyze uploaded files and extract structured operational intelligence.
Always respond with valid JSON only. No markdown, no explanation outside the JSON object.`;

const ANALYSIS_PROMPT = `Analyze this file and respond with ONLY a JSON object in this exact schema:

{
  "summary": "2-4 sentence description of what this file contains and its purpose",
  "key_topics": ["topic1", "topic2", "topic3"],
  "suggested_tasks": [
    "Specific actionable task derived from this file",
    "Another task"
  ],
  "suggested_agents": ["architect"],
  "category": "strategy"
}

Rules:
- summary: Concise, informative, 2-4 sentences. Describe content AND relevance to a software product team.
- key_topics: 3-7 specific topics, technologies, concepts, or entities found in the file.
- suggested_tasks: 2-5 concrete, actionable tasks formatted as imperative sentences.
- suggested_agents: Array of 1-3 agent names from: jarvis, architect, coder, creative, analyst, product, devops, security, qa.
- category: ONE of: strategy, design, engineering, research, document, image, data

Respond with the JSON object only.`;

const GEMINI_INLINE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

export async function processUploadedFile(file, { clientKeys = {} } = {}) {
  const storedAs = path.basename(file.path);

  let analysis;
  try {
    analysis = await analyzeFile(file, clientKeys);
  } catch (err) {
    console.error('[File Processor] Analysis failed:', err.message);
    analysis = getFallbackAnalysis(file);
  }

  const vaultPath = `uploads/${storedAs}.md`;
  const vaultContent = buildVaultMarkdown(file, analysis, storedAs);

  return {
    originalName: file.originalname,
    storedAs,
    mimetype: file.mimetype,
    size: file.size,
    analysis,
    vaultContent,
    vaultPath,
  };
}

function parseAnalysisJson(responseText) {
  if (!responseText || responseText.includes('<!DOCTYPE') || responseText.includes('<html')) return null;
  const match = responseText.match(/\{[\s\S]*\}/);
  if (!match) return null;
  const parsed = JSON.parse(match[0]);
  if (
    !parsed.summary ||
    !Array.isArray(parsed.key_topics) ||
    !Array.isArray(parsed.suggested_tasks) ||
    !Array.isArray(parsed.suggested_agents) ||
    !parsed.category
  ) {
    return null;
  }
  return parsed;
}

async function analyzeFile(file, clientKeys = {}) {
  const geminiKey = resolveKey('google', clientKeys) || env('GEMINI_API_KEY');
  const isTextLike =
    file.mimetype.startsWith('text/') ||
    /\.(txt|md|csv|json)$/i.test(file.originalname || '');

  // 1) Try Gemini multimodal when key available and format supported
  if (geminiKey && (GEMINI_INLINE_MIMES.has(file.mimetype) || isTextLike)) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    let contents;
    if (GEMINI_INLINE_MIMES.has(file.mimetype)) {
      const buf = await fs.readFile(file.path);
      contents = [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: file.mimetype, data: buf.toString('base64') } },
            { text: ANALYSIS_PROMPT },
          ],
        },
      ];
    } else {
      let textContent = await fs.readFile(file.path, 'utf-8');
      if (textContent.length > 50000) {
        textContent = textContent.slice(0, 50000) + '\n\n[... truncated ...]';
      }
      contents = [
        {
          role: 'user',
          parts: [{ text: `File: ${file.originalname} (${file.mimetype})\n\n${textContent}\n\n${ANALYSIS_PROMPT}` }],
        },
      ];
    }

    const models = [env('GEMINI_VISION_MODEL', 'gemini-3.8-flash'), 'gemini-2.5-flash'];
    for (const model of [...new Set(models)]) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: { systemInstruction: SYSTEM_INSTRUCTION, temperature: 0.2 },
        });
        const parsed = parseAnalysisJson(response.text?.trim() || '');
        if (parsed) return parsed;
      } catch (err) {
        console.warn(`[File Processor] Gemini ${model} failed:`, err.message);
      }
    }
  }

  // 2) Text fallback via any configured LLM provider
  if (isTextLike) {
    try {
      let textContent = await fs.readFile(file.path, 'utf-8');
      if (textContent.length > 24000) textContent = textContent.slice(0, 24000) + '\n[... truncated ...]';
      const llm = await routeToLLM({
        prompt: `${SYSTEM_INSTRUCTION}\n\nFile: ${file.originalname}\n\n${textContent}\n\n${ANALYSIS_PROMPT}`,
        role: 'analyst',
        temperature: 0.2,
        clientKeys,
        maxTokens: 700,
      });
      const parsed = parseAnalysisJson(llm.content);
      if (parsed) return parsed;
    } catch (err) {
      console.warn('[File Processor] Text LLM fallback failed:', err.message);
    }
  }

  return getFallbackAnalysis(file);
}

function getFallbackAnalysis(file) {
  const category = determineCategoryFromMime(file.mimetype);
  const topic = (file.originalname || 'file').split('.')[0].replace(/[-_]/g, ' ').toLowerCase();
  return {
    summary: `Uploaded file: ${file.originalname}. Type: ${file.mimetype}.`,
    key_topics: [topic, 'uploaded-document'],
    suggested_tasks: [`Review uploaded file: ${file.originalname}`],
    suggested_agents: ['jarvis'],
    category,
  };
}

function determineCategoryFromMime(mimetype = '') {
  if (mimetype.startsWith('image/')) return 'image';
  if (mimetype === 'application/pdf') return 'document';
  if (mimetype.includes('spreadsheet') || mimetype.includes('csv')) return 'data';
  return 'document';
}

function buildVaultMarkdown(file, analysis, storedFilename) {
  const timestamp = new Date().toISOString();
  const sizeKB = (file.size / 1024).toFixed(1);
  const topicsSection = analysis.key_topics.length ? analysis.key_topics.map((t) => `- ${t}`).join('\n') : '- (none)';
  const tasksSection = analysis.suggested_tasks.length
    ? analysis.suggested_tasks.map((t) => `- [ ] ${t}`).join('\n')
    : '- [ ] Review this uploaded file';
  const agentsSection = analysis.suggested_agents.length
    ? analysis.suggested_agents.map((a) => `- [[${a}]]`).join('\n')
    : '- [[jarvis]]';

  return `# Uploaded: ${file.originalname}

**Uploaded:** ${timestamp}
**Type:** ${file.mimetype}
**Size:** ${sizeKB} KB
**Stored as:** ${storedFilename}
**Category:** ${analysis.category}

## Summary

${analysis.summary}

## Key Topics

${topicsSection}

## Suggested Tasks

${tasksSection}

## Suggested Agents

${agentsSection}

---
*Auto-generated by AI Boardroom v3 file ingestion pipeline*
`;
}
