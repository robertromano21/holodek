'use strict';

// Call-type router for local Qwen3.5 / Dory models:
// - Structured JSON / schema / repair / dialogue-metadata calls -> speculative path (:11436),
//   gated on rolling acceptance rate >= 0.55 (timings.draft_n_accepted / timings.draft_n).
// - Prose, narration, open dialogue, room description -> non-speculative fast path
//   (2B preferred where quality/role allows, otherwise 4B/Dory).
// - Luna (gpt-6-luna) and all cloud models are never touched.

const DEFAULT_JSON_SPEC_URL = 'http://127.0.0.1:11436/v1';
const DEFAULT_MIN_ACCEPT_RATE = 0.55;
const ACCEPT_WINDOW = 8;
const DOWN_BACKOFF_MS = 30000;

const STRUCTURED_JSON_COMPONENTS = Object.freeze(new Set([
  'dialogue-cache', 'npc-reply-cache', 'dialogue-metadata', 'dialogue-repair',
  'action-outcomes', 'action-range-plan', 'action-range-outcome', 'action-xp',
  'conversation-adjudication', 'npc-recruitment-ruling', 'room-cast', 'story-scene',
  'resident-conversation-topics', 'object-name', 'book-cover', 'texture-spec',
  'physical-puzzle', 'quest-required-placement', 'room-illustration',
  'dungeon-blueprint', 'district-plan', 'district-situation', 'level-spec',
  'sid-music-direction', 'sid-composition', 'fortified-site', 'village-plan',
  'planar-portal', 'setting-bible', 'world-roster', 'pressure-composition',
]));

const PROSE_COMPONENTS = Object.freeze(new Set([
  'final-story', 'narrate-encounter', 'encounter-narration', 'room-description',
  'room-entry', 'open-dialogue', 'queued-dialogue', 'prose', 'narration', 'death-story',
]));

function normalizeComponent(component) {
  return component ? String(component).split('|')[0].trim().toLowerCase() : 'default';
}

function classifyCallType({ structured = false, component = null, isRepair = false } = {}) {
  const comp = normalizeComponent(component);
  if (isRepair) return 'structured-json';
  if (structured) return 'structured-json';
  if (PROSE_COMPONENTS.has(comp)) return 'prose';
  if (STRUCTURED_JSON_COMPONENTS.has(comp) || comp.startsWith('blueprint-') || comp.endsWith('-json') || comp.endsWith('-schema') || comp.endsWith('-repair')) {
    return 'structured-json';
  }
  return 'prose';
}

function createLocalCallRouter(config = {}) {
  const acceptHistory = new Map(); // component -> number[]
  let specDownUntil = 0;
  let specClient = null;
  let specClientUrl = null;

  function minAcceptRate(env = process.env) {
    const v = Number(config.minAcceptRate ?? env.HOLODEK_JSON_SPEC_MIN_ACCEPT);
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : DEFAULT_MIN_ACCEPT_RATE;
  }

  function specUrl(env = process.env) {
    const explicit = config.specUrl ?? env.HOLODEK_JSON_SPEC_URL;
    if (explicit) return String(explicit).replace(/\/+$/, '');
    if (env.HOLODEK_JSON_SPEC_ENABLED === '1' || config.specEnabled === true) return DEFAULT_JSON_SPEC_URL;
    return null;
  }

  function rollingAcceptRate(component) {
    const comp = normalizeComponent(component);
    const list = acceptHistory.get(comp);
    if (!list || !list.length) return null;
    return list.reduce((a, b) => a + b, 0) / list.length;
  }

  function recordSpecTiming(component, timings, log = console.info) {
    if (!timings || typeof timings !== 'object') return null;
    const draftN = Number(timings.draft_n ?? timings.spec_draft_n ?? 0);
    const accepted = Number(timings.draft_n_accepted ?? timings.spec_draft_n_accepted ?? 0);
    if (!Number.isFinite(draftN) || draftN <= 0) return null;
    const rate = Math.max(0, Math.min(1, accepted / draftN));
    const comp = normalizeComponent(component);
    const list = acceptHistory.get(comp) || [];
    list.push(rate);
    if (list.length > ACCEPT_WINDOW) list.shift();
    acceptHistory.set(comp, list);
    const avg = list.reduce((a, b) => a + b, 0) / list.length;
    const gate = minAcceptRate();
    if (avg < gate) {
      log('[LocalCallRouter]', JSON.stringify({ event: 'spec-gate-fallback', component: comp, lastAccept: Number(rate.toFixed(3)), rollingAccept: Number(avg.toFixed(3)), gate }));
    }
    return { rate, rolling: avg, samples: list.length, pass: avg >= gate };
  }

  function markSpecUnavailable(reason, now = Date.now(), log = console.warn) {
    specDownUntil = now + DOWN_BACKOFF_MS;
    log('[LocalCallRouter]', JSON.stringify({ event: 'spec-unreachable', backoffMs: DOWN_BACKOFF_MS, reason: String(reason || 'connect error').slice(0, 160) }));
  }

  function markSpecHealthy() {
    specDownUntil = 0;
  }

  function getSpecClient(url) {
    if (config.createClient) return config.createClient(url);
    if (!specClient || specClientUrl !== url) {
      const { OpenAI } = require('openai');
      specClient = new OpenAI({ apiKey: 'llama-spec-local', baseURL: url, timeout: 600000, maxRetries: 0 });
      specClientUrl = url;
    }
    return specClient;
  }

  // Decide whether this local call should route to :11436 speculative JSON server
  // or stay on the non-speculative fast server.
  function selectLocalRoute(profile, { structured = false, component = null, isRepair = false, env = process.env, now = Date.now() } = {}) {
    const callType = classifyCallType({ structured, component, isRepair });
    const comp = normalizeComponent(component);
    if (!profile?.local) {
      return { callType, target: 'cloud', useSpeculative: false, reason: 'non-local-model', component: comp };
    }
    if (profile.kvbits) {
      return { callType, target: 'fast-nonspec', useSpeculative: false, reason: 'shared-kvbits-server', component: comp };
    }
    if (profile.microscopeVersion === 3) {
      return { callType, target: 'fast-nonspec', useSpeculative: false, reason: 'dedicated-mp3-server', component: comp };
    }
    if (callType !== 'structured-json') {
      return { callType, target: 'fast-nonspec', useSpeculative: false, reason: 'prose-always-nonspec', component: comp };
    }
    const url = specUrl(env);
    if (!url) {
      return { callType, target: 'fast-nonspec', useSpeculative: false, reason: 'spec-not-configured', component: comp };
    }
    if (now < specDownUntil) {
      return { callType, target: 'fast-nonspec', useSpeculative: false, reason: 'spec-backoff', component: comp };
    }
    const avg = rollingAcceptRate(comp);
    const gate = minAcceptRate(env);
    if (avg !== null && avg < gate) {
      return { callType, target: 'fast-nonspec', useSpeculative: false, reason: 'accept-rate-below-gate', rollingAccept: Number(avg.toFixed(3)), gate, component: comp };
    }
    return {
      callType,
      target: 'json-speculative',
      useSpeculative: true,
      url,
      client: getSpecClient(url),
      rollingAccept: avg === null ? null : Number(avg.toFixed(3)),
      gate,
      component: comp,
    };
  }

  function status() {
    const components = {};
    for (const [k, v] of acceptHistory.entries()) {
      components[k] = {
        samples: v.length,
        rollingAccept: Number((v.reduce((a, b) => a + b, 0) / v.length).toFixed(3)),
      };
    }
    return {
      specUrl: specUrl(),
      minAcceptRate: minAcceptRate(),
      specDown: Date.now() < specDownUntil,
      components,
    };
  }

  function reset() {
    acceptHistory.clear();
    specDownUntil = 0;
  }

  return {
    classifyCallType,
    selectLocalRoute,
    recordSpecTiming,
    markSpecUnavailable,
    markSpecHealthy,
    rollingAcceptRate,
    status,
    reset,
  };
}

const defaultRouter = createLocalCallRouter();

module.exports = {
  DEFAULT_JSON_SPEC_URL,
  DEFAULT_MIN_ACCEPT_RATE,
  STRUCTURED_JSON_COMPONENTS,
  PROSE_COMPONENTS,
  classifyCallType,
  createLocalCallRouter,
  defaultRouter,
};
