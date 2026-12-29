'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const hostedOnly = process.env.HOLODEK_HOSTED_MODELS === '1';
const DORY_MODEL = 'dory2.0-4b';
const DORY_URL = (process.env.HOLODEK_MODEL_URL || 'http://127.0.0.1:11844/v1').replace(/\/+$/, '');

// Capability allowlist checked against official model pages on 2026-10-14.
// Account discovery supplies availability, never guesses reasoning/tool support.
const fullCatalog = Object.freeze([
  ['gpt-6-luna', 'GPT-6 Luna', 'Efficient, high-volume model', true],
  ['gpt-6-sol', 'GPT-6 Sol', 'Higher-capability GPT-6 alternative', true],
  ['gpt-5.6-luna', 'GPT-5.6 Luna', 'Cost-sensitive GPT-5.6 model', true],
  ['gpt-5.6-terra', 'GPT-5.6 Terra', 'Balanced GPT-5.6 model', true],
  ['gpt-5.6-sol', 'GPT-5.6 Sol', 'Flagship GPT-5.6 model', true],
  ['gpt-5.5', 'GPT-5.5', 'Flagship professional model', true],
  ['gpt-4.1', 'GPT-4.1', 'Legacy non-reasoning model', false, '2027-01-14'],
  ['gpt-4.1-mini', 'GPT-4.1 Mini', 'Original primary game model', false, '2027-01-14'],
  ['gpt-4.1-nano', 'GPT-4.1 Nano', 'Small legacy non-reasoning model', false],
  ['gpt-4o', 'GPT-4o', 'Legacy general-purpose model', false, '2027-01-14'],
  ['gpt-4o-mini', 'GPT-4o Mini', 'Original lightweight game model', false, '2027-01-14'],
  // holodek-1: Grave Master fine-tune of gpt-oss-20b (run5 LoRA merged, GGUF in Ollama). Manual opt-in, usable everywhere.
  // Recommended Ollama Modelfile: PARAMETER num_gpu 99 + PARAMETER num_ctx 4096 (100% GPU on the RTX 5070 Laptop, ~12 GB loaded).
  // A per-model num_ctx overrides the OLLAMA_CONTEXT_LENGTH=32768 user env var, which only gave ~37% GPU.
  ['holodek-1', 'holodek-1 (Grave Master fine-tune)', 'Local Grave Master fine-tune of gpt-oss-20b via Ollama; manual opt-in', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'holodek-1', reasoningEffort: 'low', guide: 'grave-master-local-holodek1.md', recommended: { num_gpu: 99, num_ctx: 4096 }, documentation: 'https://ollama.com/library/gpt-oss', note: 'Free, offline, 100% GPU with num_gpu 99 / num_ctx 4096; optional local model' }],
  // Local model served by Ollama on this PC (OpenAI-compatible endpoint, no API key). Reasoning is kept low and only the final answer is used.
  ['gpt-oss-20b', 'gpt-oss-20b (local)', 'Local open-weight model via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'gpt-oss:20b', reasoningEffort: 'low', guide: 'grave-master-local.md', documentation: 'https://ollama.com/library/gpt-oss', note: 'Free, offline, runs on this PC' }],
  // Qwen3.5 9B (Q4_K_M GGUF imported into PC Ollama as qwen3.5-9b from C:/Users/rober/holodek/qwen3.5-9b). Manual opt-in, usable in Holodek and CotG.
  // Ollama thinks by default with this model (and reasoning_effort 'low' also thinks), so reasoningEffort 'none' keeps thinking off.
  ['qwen3.5-9b', 'Qwen3.5 9B (local)', 'Local Qwen3.5 9B (Q4_K_M) via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-9b', singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; thinking off' }],
  // Qwen3.5 4B / 2B / 0.8B (Q4_K_M unsloth GGUFs imported into PC Ollama from C:/Users/rober/holodek/qwen3.5-<size>). Same settings and GB-31 fixes as Qwen3.5 9B.
  ['qwen3.5-4b', 'Qwen3.5 4B (local)', 'Local Qwen3.5 4B (Q4_K_M) via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-4b', singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; thinking off' }],
  ['qwen3.5-2b', 'Qwen3.5 2B (local)', 'Local Qwen3.5 2B (Q4_K_M) via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b', singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; thinking off' }],
  ['qwen3.5-0.8b', 'Qwen3.5 0.8B (local)', 'Local Qwen3.5 0.8B (Q4_K_M) via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-0.8b', singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; thinking off' }],
  // Qwen3.5 Hybrid (local): routes heavy/complex structured generation to qwen3.5-4b and ordinary turns, dialogue,
  // and narrow fast tasks to qwen3.5-2b (4B+2B+0.8B causes 8.9s eviction thrash on 8 GB VRAM). Manual opt-in; Luna stays default.
  ['qwen3.5-hybrid', 'Qwen3.5 Hybrid (local)', 'Local Qwen3.5 Hybrid via Ollama (4B heavy structured + 2B turns/dialogue); free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b', requiresLocalModels: ['qwen3.5-4b', 'qwen3.5-2b'],
      hybridRoutes: Object.freeze({ heavy: 'qwen3.5-4b', ordinary: 'qwen3.5-2b', fast: 'qwen3.5-2b' }),
      singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; routes heavy structured work to 4B and turns/dialogue to 2B' }],
  // Qwen3.5 Hybrid R2 (local): stock qwen3.5-4b for heavy structured/adjudication + Round 2 LoRA-tuned qwen3.5-2b-holodek:r2 for turns/dialogue.
  // Manual opt-in; Luna stays default and stock qwen3.5-hybrid remains untouched.
  ['qwen3.5-hybrid-r2', 'Qwen3.5 Hybrid R2 (4B + Tuned 2B)', 'Local Qwen3.5 Hybrid R2 via Ollama (stock 4B heavy/ruling + Round 2 tuned 2B dialogue); free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b-holodek:r2', requiresLocalModels: ['qwen3.5-4b', 'qwen3.5-2b-holodek:r2'],
      hybridRoutes: Object.freeze({ heavy: 'qwen3.5-4b', ordinary: 'qwen3.5-2b-holodek:r2', fast: 'qwen3.5-2b-holodek:r2' }),
      singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; stock 4B for heavy/rulings + Round 2 tuned 2B for turns/dialogue' }],
  // Qwen3.5 Hybrid Pilot (local): Round 1 LoRA-tuned qwen3.5-4b-holodek:pilot for heavy structured/adjudication + Round 2 LoRA-tuned qwen3.5-2b-holodek:r2 for turns/dialogue.
  // Manual opt-in; Luna stays default and stock qwen3.5-hybrid and qwen3.5-hybrid-r2 remain untouched.
  ['qwen3.5-hybrid-pilot', 'Qwen3.5 Hybrid Pilot (4B Pilot + 2B R2)', 'Local Qwen3.5 Hybrid Pilot via Ollama (Round 1 tuned 4B heavy/ruling + Round 2 tuned 2B dialogue); free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b-holodek:r2', requiresLocalModels: ['qwen3.5-4b-holodek:pilot', 'qwen3.5-2b-holodek:r2'],
      hybridRoutes: Object.freeze({ heavy: 'qwen3.5-4b-holodek:pilot', ordinary: 'qwen3.5-2b-holodek:r2', fast: 'qwen3.5-2b-holodek:r2' }),
      singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, runs on this PC; Round 1 tuned 4B pilot for heavy/rulings + Round 2 tuned 2B for turns/dialogue' }],
  // MiniCPM5-2B (OpenBMB, official Q4_K_M GGUF from openbmb/MiniCPM5-2B-GGUF, imported into PC Ollama as minicpm5-2b from C:/Users/rober/holodek/minicpm5-2b).
  // Standard Llama architecture; Ollama parses its XML tool calls into OpenAI tool_calls, so structured Retort answers use the tool path.
  // It thinks by default; reasoning_effort 'none' turns thinking off on /v1 (think:false does not on streamed tool calls). num_ctx 98304 keeps it 100% GPU.
  ['minicpm5-2b', 'MiniCPM5 2B (local)', 'Local MiniCPM5 2B (Q4_K_M) by OpenBMB via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'minicpm5-2b', pcOnly: true, singleLeadingSystem: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://huggingface.co/openbmb/MiniCPM5-2B', note: 'Free, offline, runs on this PC; thinking off; 98,304-token context' }],
  [DORY_MODEL, 'NVIDIA Nemotron Dory 2.0 4B (local)', 'Local NVIDIA Dory 2.0 4B via llama.cpp', false, null,
    { local: 'llama.cpp', provider: 'local', apiModel: DORY_MODEL, pcOnly: true, singleLeadingSystem: true, stripThink: true,
      documentation: 'https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory2.0-4B-GGUF', note: 'Free, offline, runs on this PC using its Dory llama.cpp server' }],
  // Shipped standalone ~MP3 models. Manual opt-in; Luna remains the default.
  // The original Dory entry above remains the :11844 fallback.
  ['qwen3.5-4b-mp3', 'Qwen3.5 4B (~MP3, local)', 'Standalone Qwen3.5 4B ~MP3 (Q4_K_M) via Ollama', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-4b-mp3', pcOnly: true, singleLeadingSystem: true, stripThink: true, reasoningEffort: 'none',
      microscopeVersion: 3,
      gguf: 'C:/Users/rober/holodek/qwen3.5-4b/Qwen3.5-4B-mp3-io-Q4_K_M.gguf',
      documentation: 'https://ollama.com/library/qwen3.5',
      note: 'Free, offline, ~MP3 packed input and output; loads automatically through PC Ollama' }],
  ['qwen3.5-4b-mp3-struct', 'Qwen3.5 4B (~MP3 structured, local)', 'Standalone Qwen3.5 4B ~MP3 tuned for structured JSON (Q4_K_M) via Ollama', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-4b-mp3-struct', pcOnly: true, singleLeadingSystem: true, stripThink: true, reasoningEffort: 'none',
      microscopeVersion: 3,
      gguf: 'C:/Users/rober/holodek/qwen3.5-4b/Qwen3.5-4B-mp3-struct-v3-Q4_K_M.gguf',
      documentation: 'https://ollama.com/library/qwen3.5',
      note: 'Free, offline, ~MP3 packed input and output, tuned for structured JSON; loads automatically through PC Ollama' }],
  ['dory2.0-4b-mp3', 'NVIDIA Nemotron Dory 2.0 4B (~MP3, local)', 'Standalone NVIDIA Dory 2.0 4B ~MP3 (Q4_K_M) via llama.cpp', false, null,
    { local: 'llama.cpp', provider: 'local', apiModel: 'dory2.0-4b', pcOnly: true, singleLeadingSystem: true, stripThink: true,
      microscopeVersion: 3, autoStart: true,
      gguf: 'C:/Users/rober/holodek/dory2.0-4b/NVIDIA-Nemotron-Labs-Dory2.0-4B-mp3-io-Q4_K_M.gguf',
      documentation: 'https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory2.0-4B-GGUF',
      note: 'Free, offline, ~MP3 packed input and output; Holodek starts its Dory llama.cpp runtime automatically' }],
  ['dory2.0-4b-mp3-struct', 'NVIDIA Nemotron Dory 2.0 4B (~MP3 structured, local)', 'Standalone NVIDIA Dory 2.0 4B ~MP3 tuned for structured JSON (Q4_K_M) via llama.cpp', false, null,
    { local: 'llama.cpp', provider: 'local', apiModel: 'dory2.0-4b', pcOnly: true, singleLeadingSystem: true, stripThink: true,
      microscopeVersion: 3, autoStart: true,
      gguf: 'C:/Users/rober/holodek/dory2.0-4b/NVIDIA-Nemotron-Labs-Dory2.0-4B-mp3-struct-v3-Q4_K_M.gguf',
      documentation: 'https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory2.0-4B-GGUF',
      note: 'Free, offline, ~MP3 packed input and output, tuned for structured JSON; reuses :11844 or starts its Dory llama.cpp runtime automatically' }],
  // Opt-in compressed KV cache. Both entries share one automatically started runtime.
  ["dory2.0-4b-kvbits", "NVIDIA Nemotron Dory 2.0 4B (kvbits, local)", "Local NVIDIA Nemotron Dory 2.0 4B (kvbits, local) with compressed KV cache", false, null,
    {"local": "llama.cpp", "provider": "local", "apiModel": "dory2.0-4b-kvbits", "pcOnly": true, "singleLeadingSystem": true, "stripThink": true, "gguf": "C:/Users/rober/holodek/dory2.0-4b/NVIDIA-Nemotron-Labs-Dory2.0-4B-Q4_K_M.gguf", "kvbits": {"model": "dory", "codec": "C:/Users/rober/holodek/kvbits-proto/dory-r512.hkv", "aliases": "dory2.0-4b-kvbits,dory2.0-4b", "cacheK": "q8_0", "cacheV": "q8_0"}, "note": "Experimental compressed KV cache; starts automatically. Higher precision fixes generation, but saves little or no total VRAM on Dory"}],
  ["qwen3.5-4b-kvbits", "Qwen3.5 4B (kvbits, local)", "Local Qwen3.5 4B (kvbits, local) with compressed KV cache", false, null,
    {"local": "llama.cpp", "provider": "local", "apiModel": "qwen3.5-4b-kvbits", "pcOnly": true, "singleLeadingSystem": true, "stripThink": true, "gguf": "C:/Users/rober/holodek/qwen3.5-4b/Qwen3.5-4B-Q4_K_M.gguf", "kvbits": {"model": "qwen", "codec": "C:/Users/rober/holodek/kvbits-proto/qwen-r512.hkv", "aliases": "qwen3.5-4b-kvbits,qwen3.5-4b", "cacheK": "q5_0", "cacheV": "q5_0"}, "note": "Optional compressed KV cache; starts automatically when selected"}],
  // Plain-English Retort v1 local models (LoRA-tuned on plain-English Retort examples, no ~MP3 packing). Manual opt-in; Luna stays default.
  ['qwen3.5-4b-retort-v1', 'Qwen 3.5 4B Retort v1', 'Local Qwen3.5 4B Retort v1 (plain English, Q4_K_M) via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-4b-retort:v1', singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, plainEnglish: true,
      gguf: 'C:/Users/rober/Documents/holodek/holodek-1/.retort-data/lora-distill/gguf/Qwen3.5-4B-retort-v1-Q4_K_M.gguf',
      documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, plain-English Retort v1 fine-tune (no ~MP3); loads through PC Ollama; thinking off' }],
  ['qwen3.5-2b-retort-v1', 'Qwen 3.5 2B Retort v1', 'Local Qwen3.5 2B Retort v1 (plain English, Q4_K_M) via Ollama; free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b-retort:v1', singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, plainEnglish: true,
      gguf: 'C:/Users/rober/Documents/holodek/holodek-1/.retort-data/lora-distill/gguf/Qwen3.5-2B-retort-v1-Q4_K_M.gguf',
      documentation: 'https://ollama.com/library/qwen3.5', note: 'Free, offline, plain-English Retort v1 fine-tune (no ~MP3); loads through PC Ollama; thinking off' }],
  // Dory Retort v1 is served by its own llama.cpp runtime, started on demand on a free port (never :11844, which keeps its current GGUF).
  ['dory2.0-4b-retort-v1', 'Dory 4B Retort v1', 'Local NVIDIA Dory 2.0 4B Retort v1 (plain English, Q4_K_M) via its own llama.cpp runtime', false, null,
    { local: 'llama.cpp', provider: 'local', apiModel: 'dory2.0-4b', pcOnly: true, singleLeadingSystem: true, stripThink: true, plainEnglish: true,
      dedicatedGguf: true, autoStart: true,
      gguf: 'C:/Users/rober/holodek/dory2.0-4b/NVIDIA-Nemotron-Labs-Dory2.0-4B-retort-v1-Q4_K_M.gguf',
      documentation: 'https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory2.0-4B-GGUF',
      note: 'Free, offline, plain-English Retort v1 fine-tune (no ~MP3); Holodek starts a separate Dory llama.cpp runtime for this GGUF without changing :11844' }],
  // Retort v1 hybrid splits: the 2B is the cache neural splicer for ordinary turns, dialogue and NPC live speech;
  // the 4B (Qwen or Dory Retort v1) handles heavy structured generation, adjudication and rich narration.
  ['retort-v1-qwen-hybrid', 'Qwen 4B / Qwen 2B', 'Retort v1 hybrid via Ollama (Qwen 3.5 4B Retort v1 heavy structured/narration + Qwen 3.5 2B Retort v1 turns/dialogue splicer); free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b-retort:v1', requiresLocalModels: ['qwen3.5-4b-retort:v1', 'qwen3.5-2b-retort:v1'],
      hybridRoutes: Object.freeze({ heavy: 'qwen3.5-4b-retort:v1', ordinary: 'qwen3.5-2b-retort:v1', fast: 'qwen3.5-2b-retort:v1' }),
      retortV1Hybrid: true, cacheSplicer: 'qwen3.5-2b-retort:v1', plainEnglish: true,
      singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true, documentation: 'https://ollama.com/library/qwen3.5',
      note: 'Free, offline, plain English; 4B Retort v1 for heavy structured work and narration, 2B Retort v1 cache splicer for turns/dialogue with a stable prefix' }],
  ['retort-v1-dory-hybrid', 'Dory 4B / Qwen 2B', 'Retort v1 hybrid (Dory 4B Retort v1 heavy structured/narration via llama.cpp + Qwen 3.5 2B Retort v1 turns/dialogue splicer via Ollama); free, runs on this PC', false, null,
    { local: 'ollama', provider: 'local', apiModel: 'qwen3.5-2b-retort:v1', requiresLocalModels: ['qwen3.5-2b-retort:v1'],
      hybridRoutes: Object.freeze({ heavy: 'dory2.0-4b', ordinary: 'qwen3.5-2b-retort:v1', fast: 'qwen3.5-2b-retort:v1' }),
      hybridHeavyModelId: 'dory2.0-4b-retort-v1', retortV1Hybrid: true, cacheSplicer: 'qwen3.5-2b-retort:v1', plainEnglish: true,
      singleLeadingSystem: true, pcOnly: true, reasoningEffort: 'none', stripThink: true,
      note: 'Free, offline, plain English; Dory 4B Retort v1 for heavy structured work and narration, 2B Retort v1 cache splicer for turns/dialogue with a stable prefix' }],
  ['groq-gpt-oss-120b', 'GPT-OSS 120B (Groq)', 'Groq-hosted base model; separate from the local holodek-1 fine-tune', false, null,
    { provider:'groq', apiModel:'openai/gpt-oss-120b', reasoningEffort:'low', documentation:'https://console.groq.com/docs/model/openai/gpt-oss-120b', note:'Paid Groq inference; 131,072-token context; needs GROQ_API_KEY' }],
  // xAI non-reasoning model (docs.x.ai/docs/models, checked 2026-10-20: $1.25 in / $2.50 out per 1M tokens under 200k prompt tokens).
  ['grok-4.20-0309-non-reasoning', 'Grok 4.20 (non-reasoning)', 'xAI non-reasoning model', false, null,
    { provider: 'xai', documentation: 'https://docs.x.ai/docs/models', note: 'Paid (xAI): $1.25 in / $2.50 out per 1M tokens; needs XAI_API_KEY' }]
].map(([id, name, description, reasoningNone, shutdownDate, extra = {}]) => Object.freeze({
  id, name, description, reasoningNone, shutdownDate: shutdownDate || null,
  documentation: 'https://developers.openai.com/api/docs/models/' + id, ...extra
})));
const catalog = hostedOnly ? Object.freeze(fullCatalog.filter(row => !row.local)) : fullCatalog;
const canRestore = id => id === 'original' || fullCatalog.some(row => row.id === id);
const OLLAMA_URL = () => (process.env.HOLODEK_OLLAMA_URL || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
let localClient, doryClient, xaiClient, groqClient;
const kvbitsClients = new Map();
const mp3Clients = new Map();
// Provider keys: an environment key (e.g. `$env:OPENAI_API_KEY=...; pm2 start server.js`) always wins. A key typed in the game is
// saved to <HOLODEK_KEY_DIR or ./keys>/<provider>.key only when no env key exists, and is never logged or returned.
const KEY_ENV = { openai: 'OPENAI_API_KEY', xai: 'XAI_API_KEY', groq: 'GROQ_API_KEY' }, keySource = {};
const keyDir = () => process.env.HOLODEK_KEY_DIR || require('node:path').join(process.cwd(), 'keys');
const keyPath = p => require('node:path').join(keyDir(), p + '.key');
function loadSavedKeys(env = process.env) { const fs = require('node:fs');
  for (const [p, name] of Object.entries(KEY_ENV)) { if (env[name] && !(p === 'openai' && env.HOLODEK_OPENAI_KEY_PLACEHOLDER === '1')) { keySource[p] = 'env'; continue; }
    try { const k = fs.readFileSync(keyPath(p), 'utf8').trim(); if (k) { env[name] = k; keySource[p] = 'file'; continue; } } catch {} keySource[p] = 'none'; } }
loadSavedKeys();
function saveKey(provider, key, { persistOnly = false } = {}) {
  const name = KEY_ENV[provider]; if (!name) throw problem('Unknown provider.');
  const environmentWins = keySource[provider] === 'env';
  if (environmentWins && !persistOnly) throw problem('This key is set by the server environment; change it there.', 409);
  const k = String(key || '').trim(); if (!/^[\x21-\x7e]{20,300}$/.test(k)) throw problem('That does not look like an API key.');
  const fs = require('node:fs'); fs.mkdirSync(keyDir(), { recursive: true, mode: 0o700 });
  if (fs.lstatSync(keyDir()).isSymbolicLink() || fs.existsSync(keyPath(provider)) && fs.lstatSync(keyPath(provider)).isSymbolicLink()) throw problem('Unsafe local key storage.', 409);
  const temporary = keyPath(provider) + '.' + require('node:crypto').randomUUID() + '.tmp';
  try { fs.writeFileSync(temporary, k + '\n', { mode: 0o600, flag:'wx' }); fs.renameSync(temporary,keyPath(provider)); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  if (environmentWins) return keys();
  process.env[name] = k; keySource[provider] = 'file'; if (provider === 'openai') process.env.HOLODEK_OPENAI_KEY_PLACEHOLDER = ''; if (provider === 'xai') xaiClient = null; if (provider === 'groq') groqClient = null; if (provider === 'openai') client = null;
  return keys();
}
const keys = () => Object.fromEntries(Object.keys(KEY_ENV).map(p => [p, keySource[p] || 'none']));
const storedKeys = () => Object.fromEntries(Object.keys(KEY_ENV).map(p => { try { const stat=require('node:fs').lstatSync(keyPath(p)); return [p,stat.isFile() && !stat.isSymbolicLink() && stat.size>0]; } catch { return [p,false]; } }));
function getXaiClient() { // key from the environment only; never logged
  if (!process.env.XAI_API_KEY) return null;
  const website = require('./websiteAi');
  if (website.service().useForGameModels()) return website.modelClient(website.service(), 'xai');
  return xaiClient ||= new (require('openai').OpenAI)({ apiKey: process.env.XAI_API_KEY, baseURL: process.env.HOLODEK_XAI_URL || 'https://api.x.ai/v1', timeout: 60000, maxRetries: 0 });
}
function getGroqClient(){
  if(!process.env.GROQ_API_KEY)return null;
  const website=require('./websiteAi');if(website.service().useForGameModels())return website.modelClient(website.service(),'groq');
  return groqClient ||= new (require('openai').OpenAI)({apiKey:process.env.GROQ_API_KEY,baseURL:'https://api.groq.com/openai/v1',timeout:60000,maxRetries:0});
}
const groqRows=(env=process.env)=>env.GROQ_API_KEY?catalog.filter(row=>row.provider==='groq'):[];
const xaiRows = (env = process.env) => env.XAI_API_KEY ? catalog.filter(row => row.provider === 'xai') : [];
const providerOf = row => row.provider || 'openai';
const dedicatedClients = new Map();
const hybridClients = new Map();
const ollamaClient = () => localClient ||= new (require('openai').OpenAI)({ apiKey: 'ollama-local', baseURL: OLLAMA_URL(), timeout: 600000, maxRetries: 0 });
// A dedicated llama.cpp runtime for one plain-English GGUF. doryMP3Host reuses a server only when it serves the same
// GGUF file (checked via /props model_path) and otherwise starts one on :11846 or another free port; :11844 is left as it is.
function dedicatedGgufClient(row) {
  if (!dedicatedClients.has(row.id)) {
    const clients = new Map();
    dedicatedClients.set(row.id, { chat: { completions: { create: async (body, options) => {
      const baseURL = await require('./doryMP3Host').ensure(row, options?.signal);
      if (!clients.has(baseURL)) clients.set(baseURL, new (require('openai').OpenAI)({ apiKey: 'dory-local', baseURL, timeout: 600000, maxRetries: 0 }));
      return clients.get(baseURL).chat.completions.create({ ...body, model: row.apiModel }, options);
    } } } });
  }
  return dedicatedClients.get(row.id);
}
function getLocalClient(profileOrId) { // Remote engines proxy back through Website AI; holodek-1 inference stays on the PC.
  if (hostedOnly) throw problem('Choose a model from a hosted API provider.');
  const id = typeof profileOrId === 'string' ? profileOrId : profileOrId?.id || service.snapshot().id;
  if (id === DORY_MODEL) {
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') throw problem('Dory requires the PC game server.');
    return doryClient ||= new (require('openai').OpenAI)({ apiKey: 'dory-local', baseURL: DORY_URL, timeout: 600000, maxRetries: 0 });
  }
  const dedicated = catalog.find(row => row.id === id && row.dedicatedGguf);
  if (dedicated) {
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') throw problem(dedicated.name + ' requires the PC game server.');
    return dedicatedGgufClient(dedicated);
  }
  const doryHybrid = catalog.find(row => row.id === id && row.hybridHeavyModelId);
  if (doryHybrid) {
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') throw problem(doryHybrid.name + ' requires the PC game server.');
    if (!hybridClients.has(id)) {
      const heavy = catalog.find(row => row.id === doryHybrid.hybridHeavyModelId);
      hybridClients.set(id, { chat: { completions: { create: async (body, options) =>
        (body?.model === doryHybrid.hybridRoutes.heavy ? dedicatedGgufClient(heavy) : ollamaClient()).chat.completions.create(body, options) } } });
    }
    return hybridClients.get(id);
  }
  const kvbits = catalog.find(row => row.id === id && row.kvbits);
  if (kvbits) {
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') throw problem(kvbits.name + ' requires the PC game server.');
    if (!kvbitsClients.has(id)) {
      const clients = new Map();
      kvbitsClients.set(id, { chat: { completions: { create: async (body, options) => {
        const baseURL = await require('./kvbitsHost').ensure(kvbits, options?.signal);
        if (!clients.has(baseURL)) clients.set(baseURL, new (require('openai').OpenAI)({ apiKey: 'kvbits-local', baseURL, timeout: 600000, maxRetries: 0 }));
        return clients.get(baseURL).chat.completions.create({ ...body, model: kvbits.apiModel }, options);
      } } } });
    }
    return kvbitsClients.get(id);
  }
  const mp3 = catalog.find(row => row.id === id && row.microscopeVersion === 3);
  if (mp3) {
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') throw problem(mp3.name + ' requires the PC game server.');
    if (mp3.local === 'ollama') return localClient ||= new (require('openai').OpenAI)({ apiKey: 'ollama-local', baseURL: OLLAMA_URL(), timeout: 600000, maxRetries: 0 });
    if (!mp3Clients.has(id)) {
      const clients = new Map();
      const clientFor = async signal => {
        const baseURL = await require('./doryMP3Host').ensure(mp3, signal);
        if (!clients.has(baseURL)) clients.set(baseURL, new (require('openai').OpenAI)({ apiKey: 'mp3-local', baseURL, timeout: 600000, maxRetries: 0 }));
        return clients.get(baseURL);
      };
      mp3Clients.set(id, { chat: { completions: { create: async (body, options) => (await clientFor(options?.signal)).chat.completions.create(body, options) } } });
    }
    return mp3Clients.get(id);
  }
  if (id === 'holodek-1' && process.env.HOLODEK_REMOTE_ENGINE !== '1') return require('./pcModelHost').modelClient();
  const pcOnly = catalog.some(row => row.id === id && row.pcOnly);
  if (pcOnly && process.env.HOLODEK_REMOTE_ENGINE !== '1') return localClient ||= new (require('openai').OpenAI)({ apiKey: 'ollama-local', baseURL: OLLAMA_URL(), timeout: 600000, maxRetries: 0 });
  const website = require('./websiteAi');
  if (process.env.HOLODEK_REMOTE_ENGINE === '1' || website.service().useForGameModels()) return website.modelClient();
  return localClient ||= new (require('openai').OpenAI)({ apiKey: 'ollama-local', baseURL: OLLAMA_URL(), timeout: 600000, maxRetries: 0 });
}
async function probeLocal(fetchImpl = globalThis.fetch) { // which local catalog models Ollama has pulled; [] if Ollama is not running
  if (hostedOnly) return [];
  const website = require('./websiteAi').service(), remote = website.useForGameModels();
  const tags = value => new Set((value?.models || []).map(model => model.name || model.model));
  const pc = async () => {
    try {
      const url = require('./pcModelHost').localOllamaURL();
      const response = await fetchImpl(url.replace(/\/v1$/, '') + '/api/tags', { signal: AbortSignal.timeout(3000), redirect: 'error' });
      if (!response.ok) return new Set();
      return tags(await response.json());
    } catch { return new Set(); }
  };
  const web = async () => { try { return tags((await website.status()).worker); } catch { return new Set(); } };
  const dory = async () => {
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') return false;
    try {
      const response = await fetchImpl(DORY_URL + '/models', { signal: AbortSignal.timeout(3000), redirect: 'error' });
      if (!response.ok) return false;
      const { data } = await response.json();
      return Array.isArray(data) && data.some(model => model?.id === DORY_MODEL);
    } catch { return false; }
  };
  const mp3 = async () => {
    const ready = new Set();
    if (process.env.HOLODEK_REMOTE_ENGINE === '1') return ready;
    for (const row of catalog) if (row.microscopeVersion === 3 && row.autoStart && require('./doryMP3Host').installed(row)) ready.add(row.id);
    return ready;
  };
  const [onPC, onWebsite, hasDory, readyMP3] = await Promise.all([pc(), remote ? web() : Promise.resolve(null), dory(), mp3()]);
  return catalog.filter(row => {
    if (!row.local) return false;
    if (row.id === DORY_MODEL) return hasDory;
    if (row.kvbits) return process.env.HOLODEK_REMOTE_ENGINE !== '1' && require('./kvbitsHost').installed(row);
    if (row.microscopeVersion === 3 && row.autoStart) return readyMP3.has(row.id);
    if (row.dedicatedGguf) return process.env.HOLODEK_REMOTE_ENGINE !== '1' && require('./doryMP3Host').installed(row);
    if (row.hybridHeavyModelId) {
      const heavy = catalog.find(r => r.id === row.hybridHeavyModelId);
      return process.env.HOLODEK_REMOTE_ENGINE !== '1' && !!heavy && require('./doryMP3Host').installed(heavy) &&
        row.requiresLocalModels.every(m => onPC.has(m) || onPC.has(m + ':latest'));
    }
    const have = row.id === 'holodek-1' || row.pcOnly || !remote ? onPC : onWebsite;
    if (Array.isArray(row.requiresLocalModels) && row.requiresLocalModels.length)
      return row.requiresLocalModels.every(m => have.has(m) || have.has(m + ':latest'));
    return have.has(row.apiModel) || have.has(row.apiModel + ':latest');
  });
}
const DEFAULT_MODEL = 'gpt-6-luna';
let client;
function getDirectOpenAIClient() {
  if (!process.env.OPENAI_API_KEY || process.env.HOLODEK_OPENAI_KEY_PLACEHOLDER === '1') return null;
  return client ||= new (require('openai').OpenAI)({ apiKey: process.env.OPENAI_API_KEY, timeout: 60000, maxRetries: 0 });
}
function getClient() {
  const client = getDirectOpenAIClient();
  if (!client) return null;
  const website = require('./websiteAi');
  if (website.service().useForGameModels()) return { ...website.modelClient(website.service(), 'openai'), models: client.models };
  return client;
}
// Optional CotG-only rows (cotgOnly: true) are usable only during Children of the Grave play. No row uses it now; holodek-1 is unrestricted.
const cotgPlay = () => { try { return require('./settingLayer').isCotGPlay() === true; } catch { return false; } };
const problem = (message, status = 400) => Object.assign(new Error(message), { status });
function createModelService({ clientFor = getClient, now = Date.now, initial = DEFAULT_MODEL, localProbe = probeLocal, isCotG = cotgPlay } = {}) {
  const context = new AsyncLocalStorage();
  let selected = initial, revision = 0, cached = null, pending = null, availabilityRevision = 0;
  if (initial !== 'original' && !catalog.some(row => row.id === initial)) throw problem('Unsupported initial game model.');
  const current = () => ({ id: selected, revision, name: catalog.find(row => row.id === selected)?.name || 'Original settings' });
  const snapshot = () => context.getStore() || current();
  const withSnapshot = callback => require('./websiteAi').service().withSnapshot(() =>
    context.getStore() ? callback() : context.run(Object.freeze(current()), callback));
  function profile(requested) {
    const id = snapshot().id === 'original' ? requested : snapshot().id;
    let found = catalog.find(row => row.id === id);
    if (found?.cotgOnly && !isCotG()) found = catalog.find(row => row.id === found.fallback); // outside CotG play: default local model
    if (!found) throw problem('This game model has no verified non-reasoning configuration. Choose a supported model in Menu > Game Model.');
    return found;
  }
  async function available(refresh = false) {
    if (cached && (!refresh || now() - cached.at < 10000) && now() - cached.at < 120000) return cached;
    if (pending) return pending;
    const discoveryRevision = availabilityRevision;
    const work = pending = (async () => {
      let local = [];
      try {
        const c = clientFor();
        local = (hostedOnly ? [] : await localProbe()).concat(xaiRows(), groqRows());
        const localWarning = hostedOnly || local.some(row => row.local) ? null : 'Local models are unavailable. holodek-1 requires PC Ollama; gpt-oss-20b uses the selected PC/website Ollama.';
        if (!c) return { at: now(), models: local, warning: local.length ? null : hostedOnly ?
          'Configure an OpenAI, xAI, or Groq API key to choose a game model.' : 'The server needs an OpenAI API key to check model availability.' };
        const result = await c.models.list({ timeout: 15000, maxRetries: 0 });
        if (!Array.isArray(result.data)) throw problem('Invalid model list.');
        const listed = new Map(result.data.map(row => [row.id, row]));
        return { at: now(), models: catalog.filter(row => {
          const model = listed.get(row.id), shutdown = model?.shutdown_date || row.shutdownDate;
          return !row.local && providerOf(row) === 'openai' && model && (!shutdown || shutdown > new Date(now()).toISOString().slice(0, 10));
        }).map(row => ({ ...row, shutdownDate: listed.get(row.id).shutdown_date || row.shutdownDate })).concat(local), warning: null, localWarning };
      } catch {
        return { at: now(), models: local, warning: 'Could not verify OpenAI model access. Your current setting is unchanged. Try refreshing the list.' };
      }
    })();
    try { const result = await work; if (discoveryRevision === availabilityRevision) cached = result; return result; }
    finally { if (pending === work) pending = null; }
  }
  // Every catalog model, with why it can or cannot run right now (both menus list them all).
  function statusOf(row, list) {
    const p = providerOf(row), has = id => list.models.some(m => m.id === id);
    if (row.local) return has(row.id) ? 'ready' : 'not running';
    if (p === 'groq') return process.env.GROQ_API_KEY ? 'ready' : 'needs key';
    if (p === 'xai') return process.env.XAI_API_KEY ? 'ready' : 'needs key';
    if (!process.env.OPENAI_API_KEY || process.env.HOLODEK_OPENAI_KEY_PLACEHOLDER === '1') return 'needs key';
    return has(row.id) ? 'ready' : 'not verified';
  }
  const noteOf = row => row.note || (row.shutdownDate ? 'Paid (OpenAI); retiring ' + row.shutdownDate : 'Paid (OpenAI API)');
  async function view(refresh = false) {
    const list = await available(refresh);
    return { current: current(), all: catalog.map(row => ({ ...row, provider: providerOf(row), note: noteOf(row), status: statusOf(row, list) })), models: list.models.map(row => ({ ...row, provider: providerOf(row), note: row.note || (row.shutdownDate ? 'Paid (OpenAI); retiring ' + row.shutdownDate : 'Paid (OpenAI API)') })), warning: list.warning, localWarning: list.localWarning || null, startupNote, keys: keys(), storedKeys: storedKeys(), checkedAt: new Date(list.at).toISOString(),
      reasoning: 'off', scope: 'shared-game', applies: 'next-action' };
  }
  async function select(id, expectedRevision) {
    if (typeof id !== 'string' || id !== 'original' && !catalog.some(row => row.id === id)) throw problem('Choose a supported non-reasoning game model.');
    if (!Number.isInteger(expectedRevision)) throw problem('Refresh model settings before changing the model.');
    const list = id === 'original' ? null : await available();
    if (expectedRevision !== revision) throw problem('The game model changed in another window. Refresh this panel before choosing again.', 409);
    const row = catalog.find(r => r.id === id);
    if (row?.id === 'holodek-1' && !list.models.some(r => r.id === id))
      throw problem('holodek-1 is not installed or available in PC Ollama. Check the PC loopback HOLODEK_OLLAMA_URL. No other model was substituted.', 409);
    if (row?.id === DORY_MODEL && !list.models.some(r => r.id === id))
      throw problem('Dory 2.0 is unavailable. Start its PC llama.cpp server and refresh the model list.', 409);
    if (row?.microscopeVersion === 3 && !list.models.some(r => r.id === id))
      throw problem(row.name + ' is unavailable. ' + (row.local === 'ollama' ? 'Check that ' + row.apiModel + ' is installed in PC Ollama' : 'Check its installed Dory llama.cpp runtime and ~MP3 GGUF') + ' and refresh the model list. No other model was substituted.', 409);
    if ((row?.dedicatedGguf || row?.hybridHeavyModelId) && !list.models.some(r => r.id === id))
      throw problem(row.name + ' is unavailable. Check its Dory llama.cpp runtime, the Retort v1 GGUF, and that qwen3.5-2b-retort:v1 is installed in PC Ollama. No other model was substituted.', 409);
    if (row?.kvbits && !list.models.some(r => r.id === id))
      throw problem(row.name + ' is unavailable. Check its installed kvbits runtime, model, and codec. No other model was substituted.', 409);
    if (row?.pcOnly && !list.models.some(r => r.id === id))
      throw problem(row.id + ' is not installed or available in PC Ollama. No other model was substituted.', 409);
    if (row?.local && row.id !== 'holodek-1' && !row.pcOnly && require('./websiteAi').service().useForGameModels() && !list.models.some(r => r.id === id))
      throw problem(row.id + ' is not installed in website Ollama. No other model was substituted.', 409);
    if (row?.provider === 'groq' && !process.env.GROQ_API_KEY) throw problem('Groq needs an API key. Enter it to use this model.',428);
    if (row?.provider === 'xai' && !process.env.XAI_API_KEY) throw problem('Grok needs an xAI API key. Enter it to use this model.', 428);
    if (list && !row?.local && !['xai','groq'].includes(row?.provider) && !list.models.some(r => r.id === id)) throw problem('That model is not currently verified as available to the server API key.', 409);
    if (selected !== id) { selected = id; revision++; }
    return current();
  }
  function restore(id) {
    if (!canRestore(id)) throw problem('Unsupported saved game model.');
    // A desktop upgrade can open checkpoints made with a development model.
    if (hostedOnly && fullCatalog.some(row => row.id === id && row.local)) return current();
    selected = id; revision++; return current();
  }
  const invalidate = () => { availabilityRevision++; cached = null; pending = null; };
  return { current, snapshot, withSnapshot, profile, view, select, restore, invalidate, getClient: clientFor };
}
const service = createModelService();
// Startup default: Luna, unless explicitly configured. Local model availability never changes this choice.
// Only chooses the starting model; it is never a per-call fallback.
const LOCAL_DEFAULT = 'gpt-oss-20b';
let startupNote = null;
async function chooseStartupDefault(models = service, { env = process.env, log = console.info } = {}) {
  const wanted = String(env.HOLODEK_DEFAULT_MODEL || '').trim();
  if (wanted) { try { models.restore(wanted); startupNote = 'Default model from HOLODEK_DEFAULT_MODEL: ' + models.current().name; }
    catch { startupNote = 'HOLODEK_DEFAULT_MODEL=' + wanted + ' is not a supported model; using ' + models.current().name + '.'; } log('[GameModel]', startupNote); return models.current(); }
  if (models.current().revision !== 0) return models.current(); // a player already chose a model
  if (models.current().id !== DEFAULT_MODEL) models.restore(DEFAULT_MODEL);
  startupNote = hostedOnly ? 'Default model: GPT-6 Luna.' : 'Default model: GPT-6 Luna. Local models are available by explicit selection.';
  log('[GameModel]', startupNote); return models.current();
}
function install(app, models = service) {
  if (models === service) chooseStartupDefault(models).catch(() => {});
  app.get('/game-models', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await models.view(req.query?.refresh === '1'));
  });
  app.post('/provider-key', (req, res) => { res.setHeader('Cache-Control', 'no-store');
    if (!require('./websiteAi').localRequest(req)) return res.status(403).json({error:'Enter provider keys from the local game window.'});
    try { const k = saveKey(String(req.body?.provider || ''), req.body?.key, { persistOnly:req.body?.persistOnly===true }); models.invalidate(); console.info('[GameModel] key saved for', req.body.provider); res.json({ keys: k, storedKeys:storedKeys() }); }
    catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not save the key.' }); } });
  app.post('/game-models', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const current = await models.select(req.body?.id, req.body?.revision);
      console.info('[GameModel]', JSON.stringify({ ...current, reasoning: 'off', applies: 'next-action' }));
      res.json({ current, reasoning: 'off', applies: 'next-action' });
    } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'Unable to change the game model.' }); }
  });
  // Express continuations and their background work inherit this action's model.
  app.use(['/processInput7', '/startGameWithCharacter', '/beginCharacterGeneration', '/rerollCharacterSprite',
    '/character-traits', '/spells/cast', '/room-population/engage', '/room-population/autonomy'],
  (_req, _res, next) => models.withSnapshot(next));
}
const QWEN35_MODEL_IDS = Object.freeze(new Set(['qwen3.5-9b', 'qwen3.5-4b', 'qwen3.5-2b', 'qwen3.5-0.8b', 'qwen3.5-hybrid', 'qwen3.5-hybrid-r2', 'qwen3.5-hybrid-pilot']));
const isQwen35Model = id => QWEN35_MODEL_IDS.has(typeof id === 'string' ? id : id?.id);
const MP3_MODEL_IDS = Object.freeze(new Set(['qwen3.5-4b-mp3', 'qwen3.5-4b-mp3-struct', 'dory2.0-4b-mp3', 'dory2.0-4b-mp3-struct']));
const KVBITS_MODEL_IDS = new Set(["dory2.0-4b-kvbits", "qwen3.5-4b-kvbits"]);
const RETORT_V1_MODEL_IDS = Object.freeze(new Set(['qwen3.5-4b-retort-v1', 'qwen3.5-2b-retort-v1', 'dory2.0-4b-retort-v1', 'retort-v1-qwen-hybrid', 'retort-v1-dory-hybrid']));
const isRetortV1Model = id => RETORT_V1_MODEL_IDS.has(typeof id === 'string' ? id : id?.id);
const usesCompactLocalGeneration = id => id === DORY_MODEL || KVBITS_MODEL_IDS.has(id) || MP3_MODEL_IDS.has(id) || isQwen35Model(id) || isRetortV1Model(id);
const usesBoundedLocalGeneration = id => id !== 'qwen3.5-9b' && usesCompactLocalGeneration(id);
const prioritizesGameplay = usesBoundedLocalGeneration;
const authoredTempleModels = new Set(['qwen3.5-4b', 'qwen3.5-2b', 'qwen3.5-0.8b', 'qwen3.5-hybrid', 'qwen3.5-hybrid-r2', 'qwen3.5-hybrid-pilot', DORY_MODEL, ...MP3_MODEL_IDS, ...KVBITS_MODEL_IDS, ...RETORT_V1_MODEL_IDS]);
const usesAuthoredTempleRoute = id => authoredTempleModels.has(typeof id === 'string' ? id : id?.id);
const HYBRID_HEAVY_COMPONENTS = Object.freeze(new Set([
  'room-illustration', 'physical-puzzle', 'quest-required-placement', 'regional-adventure',
  'campaign-atlas', 'campaign-cities', 'living-region', 'district-plan', 'district-fiction',
  'district-situation', 'level-spec', 'sid-music-direction', 'sid-composition',
  'dungeon-blueprint', 'fortified-site', 'village-plan', 'planar-portal',
  'setting-bible', 'world-roster', 'pressure-composition', 'room-cast', 'story-scene', 'resident-conversation-topics', 'npc-encounter',
  'action-xp', 'action-range-plan', 'action-range-outcome', 'action-outcomes', 'npc-recruitment-ruling', 'conversation-adjudication'
]));
const HYBRID_FAST_COMPONENTS = Object.freeze(new Set([
  'dialogue-cache', 'npc-reply-cache', 'object-name', 'book-cover', 'texture-spec'
]));
// Retort v1 hybrids: extra heavy structured/narration components on top of the shared heavy set.
const RETORT_V1_HEAVY_COMPONENTS = Object.freeze(new Set([
  'custom-tiles', 'inhabitants', 'inhabitant-name', 'inhabitant-race-class', 'resident-plan', 'portable-items',
  'room-description', 'room-entry', 'final-story', 'narrate-encounter', 'encounter-narration', 'death-story', 'world-death-story',
  'master-prompt', 'instructions-expand', 'world-abilities', 'book-chapter', 'deity-biography', 'genre-scenery', 'spell-flavor',
  'ornaments', 'blueprint-ornaments'
]));
function resolveHybridModel(profileOrId, { component = null, tier = null } = {}) {
  const row = typeof profileOrId === 'string' ? fullCatalog.find(r => r.id === profileOrId) : profileOrId;
  let normalizedComponent = component ? String(component).split('|')[0].trim() : null;
  if (!row?.hybridRoutes) return { model: row?.apiModel || row?.id || null, tier: null, component: normalizedComponent };
  // Split work parts (component + '-part') follow their parent component on the Retort v1 hybrids.
  if (row.retortV1Hybrid && normalizedComponent && normalizedComponent.endsWith('-part')) normalizedComponent = normalizedComponent.slice(0, -5);
  let resolvedTier = tier && Object.hasOwn(row.hybridRoutes, tier) ? tier : null;
  if (!resolvedTier) {
    if (normalizedComponent && (HYBRID_HEAVY_COMPONENTS.has(normalizedComponent) ||
        normalizedComponent.startsWith('blueprint-') || normalizedComponent.startsWith('menu-music-') ||
        (row.retortV1Hybrid && RETORT_V1_HEAVY_COMPONENTS.has(normalizedComponent)))) {
      resolvedTier = 'heavy';
    } else if (normalizedComponent && HYBRID_FAST_COMPONENTS.has(normalizedComponent)) {
      resolvedTier = 'fast';
    } else {
      resolvedTier = 'ordinary';
    }
  }
  return { model: row.hybridRoutes[resolvedTier] || row.apiModel, tier: resolvedTier, component: normalizedComponent };
}
const isLocalHybrid = id => { const k = typeof id === 'string' ? id : id?.id; return k === 'qwen3.5-hybrid' || k === 'qwen3.5-hybrid-r2' || k === 'qwen3.5-hybrid-pilot' || k === 'retort-v1-qwen-hybrid' || k === 'retort-v1-dory-hybrid'; };
const decisionRouteListeners = new Set();
function onDecisionRoute(listener) {
  if (typeof listener !== 'function') return () => {};
  decisionRouteListeners.add(listener);
  return () => decisionRouteListeners.delete(listener);
}
function recordDecisionRoute(entry) {
  if (!decisionRouteListeners.size) return;
  const payload = { at: new Date().toISOString(), ...entry };
  for (const listener of decisionRouteListeners) { try { listener(payload); } catch {} }
}
module.exports = { ...service, DEFAULT_MODEL, catalog, hostedOnly, canRestore, createModelService, install, getDirectOpenAIClient, getLocalClient, getXaiClient, getGroqClient, providerOf, probeLocal, OLLAMA_URL, chooseStartupDefault, LOCAL_DEFAULT, saveKey, keys, storedKeys, loadSavedKeys, QWEN35_MODEL_IDS, isQwen35Model, RETORT_V1_MODEL_IDS, isRetortV1Model, RETORT_V1_HEAVY_COMPONENTS, usesCompactLocalGeneration, usesBoundedLocalGeneration, prioritizesGameplay, usesAuthoredTempleRoute, HYBRID_HEAVY_COMPONENTS, HYBRID_FAST_COMPONENTS, resolveHybridModel, isLocalHybrid, onDecisionRoute, recordDecisionRoute };
