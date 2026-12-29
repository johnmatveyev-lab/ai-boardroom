# AI Boardroom v3.0

Multi-agent executive workspace with **parallel board sessions**, **actionable Decision Packets**, **frontier multi-provider LLMs**, **serverless-safe Obsidian vault**, **Architecture Canvas**, **Neural Mind Map**, and **Live Voice**.

## Highlights
- **Board Sessions (Default):** JARVIS brief → 3 parallel seats (auto or custom seat picker) → adversarial Challenge → structured Decision Packet → Vault minutes + 1-click **Push Tasks → Projects**, **Send → Canvas**, **Open Minutes**, and **Follow-up Round**.
- **Direct Mode:** Real SSE streaming across all providers (including native Anthropic SSE), real `AbortController` upstream cancellation, Regenerate, and rich safe Markdown (tables, code blocks with copy, blockquotes, checklists).
- **Frontier Multi-Provider Router:** Automatic smart routing across **NVIDIA NIM** (live catalog), **Google Gemini 4** (Neon / Carbon / Hydrogen / 3.8 Flash), **Anthropic Claude 5.6** (Opus / Sonnet / Fable / Haiku), **OpenAI GPT-6** (Astra / Sol / Terra / Luna), **xAI Grok 4.7**, and **OpenRouter** fallbacks — plus per-provider **Test** buttons with latency checks.
- **Live Voice Agent:** xAI Grok Voice Agent, Google **Gemini 4 Live** (server-side ephemeral tokens — never exposes raw server key), and OpenAI Realtime, with live tool calling.
- **Workspace Tools:** Session History drawer, Architecture Canvas (with Auto-Layout & vault persistence), Neural Mind Map (with search, layer filters & Edit-in-Notepad), Vault Notepad (with Markdown Preview), and real-time Agent Activity Monitor.
- **Hardened Security:** Fail-closed local tool/code execution gates (`ENABLE_LOCAL_TOOLS`, `ENABLE_CODE_EXECUTION`), constant-time `BOARDROOM_API_KEY` write auth, strict XSS escaping, path-traversal/symlink protection, and **0 `npm audit` vulnerabilities**.

## Quick Start
```bash
npm install
cp .env.example .env   # optional
npm start              # http://localhost:8080
npm test               # run unit, security & API integration tests
```

Open **Settings** → paste any provider key (or use server env vars) → click **Test** → **Save**.

## Environment Variables
| Key | Purpose |
|-----|---------|
| `NVIDIA_API_KEY` | NVIDIA NIM primary catalog |
| `GEMINI_API_KEY` | Google Gemini 4 / 3.8 Flash + Gemini 4 Live ephemeral voice + file analysis |
| `ANTHROPIC_API_KEY` | Anthropic Claude 5.6 (native SSE) |
| `OPENAI_API_KEY` | OpenAI GPT-6 + Realtime Voice |
| `XAI_API_KEY` | xAI Grok 4 + Grok Voice Agent |
| `OPENROUTER_API_KEY` | OpenRouter auto / free-tier fallback |
| `BOARDROOM_API_KEY` | Optional lock key (`X-API-Key`) for write endpoints (also enterable in Settings) |
| `ENABLE_LOCAL_TOOLS` | `true` to opt into local workspace tools (disabled by default) |
| `ENABLE_CODE_EXECUTION` | `true` to opt into sandboxed code execution (disabled by default) |
| `ALLOWED_ORIGINS` | Comma-separated CORS allowlist |
