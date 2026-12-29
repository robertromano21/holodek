'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { unpackMemoryText, unpackMemoryRecord } = require('./memoryUnpack');

// Client for the Holodek RAM-KV prefix & long-archive warehouse (:11435).
// Supports:
// - Hashed static prefix registration + prefix .ramkv caching
// - Long archive chunk indexing (64-token blocks)
// - Automatic /ramkv/pin of high-value blocks (active quest, named NPCs, current room history)
// - .ramkv session save/load alongside Holodek's normal save slots
// Gracefully no-ops whenever :11435 is not running.

const DEFAULT_RAMKV_URL = 'http://127.0.0.1:11435';

// Automatic turn archiving is opt-in through an explicitly configured warehouse URL.
function turnArchiveUrl(env = process.env) {
  if (!env || env.HOLODEK_RAMKV_ENABLED === '0' || env.HOLODEK_RAMKV_ENABLED === 'false') return null;
  const url = typeof env.HOLODEK_RAMKV_URL === 'string' ? env.HOLODEK_RAMKV_URL.trim() : '';
  return url ? url.replace(/\/+$/, '') : null;
}
const BLOCK_TOKENS = 64;
const GPU_SINK_TOKENS = 5120;

// Warp-style pre-allocated generation-stamped bitset for O(N + span) block deduplication & sorting.
// Covers block indices 0..65535 (up to 4,194,304 tokens) with zero Set or comparator allocation.
const BITSET_CAP = 65536;
const _blockGenTable = new Uint32Array(BITSET_CAP);
let _blockGen = 0;

function nextBlockGen() {
  _blockGen = (_blockGen + 1) >>> 0;
  if (_blockGen === 0) {
    _blockGenTable.fill(0);
    _blockGen = 1;
  }
  return _blockGen;
}

function dedupeSortBlocks(blocks) {
  if (!blocks || !blocks.length) return [];
  const gen = nextBlockGen();
  let minB = BITSET_CAP;
  let maxB = -1;
  let count = 0;
  let overflow = null;
  for (let i = 0, len = blocks.length; i < len; i++) {
    const b = blocks[i];
    if (!Number.isInteger(b) || b < 0) continue;
    if (b < BITSET_CAP) {
      if (_blockGenTable[b] !== gen) {
        _blockGenTable[b] = gen;
        if (b < minB) minB = b;
        if (b > maxB) maxB = b;
        count++;
      }
    } else {
      if (overflow === null) overflow = new Set();
      overflow.add(b);
    }
  }
  const extra = overflow ? overflow.size : 0;
  const out = new Array(count + extra);
  let pos = 0;
  if (count > 0) {
    for (let b = minB; b <= maxB; b++) {
      if (_blockGenTable[b] === gen) out[pos++] = b;
    }
  }
  if (extra > 0) {
    const tail = [...overflow].sort((a, b) => a - b);
    for (let i = 0; i < tail.length; i++) out[pos++] = tail[i];
  }
  return out;
}

function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function tokenSpanToBlocks(startToken, endToken) {
  if (!Number.isFinite(startToken) || !Number.isFinite(endToken) || endToken <= startToken) return [];
  const first = Math.floor(startToken / BLOCK_TOKENS);
  const last = Math.floor((endToken - 1) / BLOCK_TOKENS);
  const count = last - first + 1;
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = first + i;
  return out;
}

function createWarehouseClient(options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const saveDir = options.saveDir || path.join(__dirname, '..', '.retort-data', 'saves');
  const timeoutMs = options.timeoutMs || 180000;

  let activePrefixHash = null;
  let activePrefixTokens = 0;
  let archiveText = '';
  let archiveTokens = 0;
  let pinnedBlocks = new Set();
  const blockIndex = []; // { id, category, tags: string[], startToken, endToken, blocks: number[] }

  function baseUrl(env = process.env) {
    if (options.url) return String(options.url).replace(/\/+$/, '');
    if (env.HOLODEK_RAMKV_ENABLED === '0' || env.HOLODEK_RAMKV_ENABLED === 'false') return null;
    return String(env.HOLODEK_RAMKV_URL || DEFAULT_RAMKV_URL).replace(/\/+$/, '');
  }

  async function api(endpoint, body = null, { timeout = timeoutMs, env = process.env } = {}) {
    const url = baseUrl(env);
    if (!url) throw Object.assign(new Error('RAM-KV warehouse disabled'), { code: 'RAMKV_DISABLED' });
    const res = await fetchImpl(url + endpoint, {
      method: body === null ? 'GET' : 'POST',
      headers: body === null ? undefined : { 'Content-Type': 'application/json' },
      body: body === null ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw Object.assign(new Error(`RAM-KV ${endpoint} HTTP ${res.status}: ${msg.slice(0, 200)}`), { status: res.status });
    }
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  async function isHealthy(env = process.env) {
    try {
      const h = await api('/health', null, { timeout: 1500, env });
      return h?.status === 'ok';
    } catch {
      return false;
    }
  }

  async function stats(env = process.env) {
    return api('/ramkv/stats', null, { timeout: 5000, env });
  }

  async function tokenize(content, env = process.env) {
    const r = await api('/tokenize', { content: String(content || ''), add_special: false, parse_special: true }, { timeout: 30000, env });
    return Array.isArray(r?.tokens) ? r.tokens : [];
  }

  // Register and prefill the static system prefix into the 5120-token GPU sink.
  async function registerStaticPrefix(prefixText, { modelTag = 'qwen', savePrefixFile = false, env = process.env } = {}) {
    const hash = sha256(prefixText);
    const tokens = await tokenize(prefixText, env);
    const completion = await api('/completion', {
      prompt: prefixText,
      n_predict: 0,
      temperature: 0,
      seed: 42,
      cache_prompt: false,
      stream: false,
    }, { env });
    activePrefixHash = hash;
    activePrefixTokens = tokens.length;
    archiveText = prefixText;
    archiveTokens = tokens.length;
    blockIndex.length = 0;
    pinnedBlocks.clear();

    let savedPath = null;
    if (savePrefixFile) {
      fs.mkdirSync(saveDir, { recursive: true });
      savedPath = path.join(saveDir, `prefix-${modelTag}-${hash.slice(0, 16)}.ramkv`);
      await api('/ramkv/save', { path: savedPath }, { env });
    }
    return {
      prefixHash: hash,
      prefixTokens: tokens.length,
      timings: completion?.timings || {},
      tokensCached: completion?.tokens_cached ?? completion?.timings?.cache_n ?? 0,
      savedPath,
    };
  }

  // Append a tagged campaign archive chunk (room history, NPC promise, quest update, assembly)
  // and record its exact 64-token block indices for /ramkv/pin.
  async function appendArchiveChunk(text, { id = null, category = 'event', tags = [], prefill = true, env = process.env } = {}) {
    const chunk = unpackMemoryText(Buffer.isBuffer(text) ? text : String(text || ''));
    if (!chunk) return null;
    const startToken = archiveTokens;
    archiveText += chunk;
    const allTokens = await tokenize(archiveText, env);
    const endToken = allTokens.length;
    archiveTokens = endToken;
    const blocks = tokenSpanToBlocks(startToken, endToken);
    const entry = {
      id: id || `chunk:${blockIndex.length + 1}`,
      category,
      tags: [...new Set((tags || []).map(t => String(t).toLowerCase()).filter(Boolean))],
      text: chunk.replace(/\s+/g, ' ').trim().slice(0, 480),
      startToken,
      endToken,
      blocks,
    };
    blockIndex.push(entry);
    let completion = null;
    if (prefill) {
      completion = await api('/completion', {
        prompt: archiveText,
        n_predict: 0,
        temperature: 0,
        seed: 42,
        cache_prompt: true,
        stream: false,
      }, { env });
    }
    return { entry, timings: completion?.timings || null };
  }

  async function pinBlocks(blocks, { action = 'add', env = process.env, _presorted = false } = {}) {
    const unique = _presorted ? blocks : dedupeSortBlocks(blocks);
    const res = await api('/ramkv/pin', { action, blocks: unique }, { timeout: 10000, env });
    if (action === 'clear') pinnedBlocks.clear();
    else if (action === 'add') {
      for (let i = 0; i < unique.length; i++) pinnedBlocks.add(unique[i]);
    }
    return { ok: true, action, blocks: unique, response: res };
  }

  // Warp-style single-pass high-value block matcher & bitset deduplicator.
  async function pinHighValueBlocks({ activeQuest = null, mentionedNpcs = [], currentRoomKey = null, currentRoomName = null } = {}, env = process.env) {
    const wanted = [];
    if (activeQuest) wanted.push('active-quest');
    if (mentionedNpcs && mentionedNpcs.length) {
      for (let i = 0; i < mentionedNpcs.length; i++) {
        const npc = mentionedNpcs[i];
        if (npc) wanted.push('npc:' + String(npc).toLowerCase());
      }
    }
    if (currentRoomKey) wanted.push('room:' + String(currentRoomKey).toLowerCase());
    if (currentRoomName) wanted.push('room:' + String(currentRoomName).toLowerCase());
    const wantedLen = wanted.length;

    const gen = nextBlockGen();
    let minB = BITSET_CAP;
    let maxB = -1;
    let count = 0;
    let overflow = null;

    for (let i = 0, idxLen = blockIndex.length; i < idxLen; i++) {
      const entry = blockIndex[i];
      let hit = entry.category === 'active-quest' || entry.category === 'promise';
      if (!hit && wantedLen > 0) {
        const tags = entry.tags;
        const tLen = tags.length;
        outer: for (let j = 0; j < tLen; j++) {
          const tag = tags[j];
          for (let w = 0; w < wantedLen; w++) {
            if (tag === wanted[w]) { hit = true; break outer; }
          }
        }
      }
      if (!hit) continue;
      const eb = entry.blocks;
      for (let k = 0, bLen = eb.length; k < bLen; k++) {
        const b = eb[k];
        if (!Number.isInteger(b) || b < 0) continue;
        if (b < BITSET_CAP) {
          if (_blockGenTable[b] !== gen) {
            _blockGenTable[b] = gen;
            if (b < minB) minB = b;
            if (b > maxB) maxB = b;
            count++;
          }
        } else {
          if (overflow === null) overflow = new Set();
          overflow.add(b);
        }
      }
    }

    const extra = overflow ? overflow.size : 0;
    if (count === 0 && extra === 0) return { ok: true, pinned: [], skipped: true };

    const unique = new Array(count + extra);
    let pos = 0;
    if (count > 0) {
      for (let b = minB; b <= maxB; b++) {
        if (_blockGenTable[b] === gen) unique[pos++] = b;
      }
    }
    if (extra > 0) {
      const tail = [...overflow].sort((a, b) => a - b);
      for (let i = 0; i < tail.length; i++) unique[pos++] = tail[i];
    }

    const result = await pinBlocks(unique, { action: 'add', env, _presorted: true });
    return { ok: true, pinned: result.blocks, response: result.response };
  }

  function sessionFilePath(slotOrKey, dir = saveDir) {
    const safe = String(slotOrKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const name = /^(?:[1-9]|10)$/.test(safe) ? 'slot-' + safe.padStart(2, '0') : safe;
    return path.join(dir, name + '.ramkv');
  }

  // Save .ramkv session alongside a Holodek game save slot. Gracefully no-ops if :11435 is offline.
  async function saveSession(slotOrKey, { directory = saveDir, meta = {}, env = process.env } = {}) {
    if (turnPending) await turnQueue;
    if (!(await isHealthy(env))) {
      return { saved: false, reason: 'warehouse-unavailable' };
    }
    fs.mkdirSync(directory, { recursive: true });
    const ramkvPath = sessionFilePath(slotOrKey, directory);
    const metaPath = ramkvPath + '.meta.json';
    const saveRes = await api('/ramkv/save', { path: ramkvPath }, { env });
    const st = await stats(env).catch(() => null);
    const sidecar = {
      version: 1,
      savedAt: new Date().toISOString(),
      ramkvPath,
      prefixHash: activePrefixHash,
      prefixTokens: activePrefixTokens,
      archiveTokens,
      pinnedBlocks: [...pinnedBlocks].sort((a, b) => a - b),
      blockIndex,
      ...(turnArchive ? { archiveText, turnArchive } : {}),
      meta,
    };
    fs.writeFileSync(metaPath, JSON.stringify(sidecar, null, 2), 'utf8');
    return { saved: true, path: ramkvPath, metaPath, prefixHash: activePrefixHash, pinnedBlocks: sidecar.pinnedBlocks, response: saveRes, stats: st };
  }

  // Load .ramkv session alongside a Holodek game load and re-apply pinned high-value blocks.
  async function loadSession(slotOrKey, { directory = saveDir, env = process.env } = {}) {
    if (turnPending) await turnQueue;
    const ramkvPath = sessionFilePath(slotOrKey, directory);
    const metaPath = ramkvPath + '.meta.json';
    if (!fs.existsSync(ramkvPath)) {
      return { loaded: false, reason: 'no-ramkv-file', path: ramkvPath };
    }
    if (!(await isHealthy(env))) {
      return { loaded: false, reason: 'warehouse-unavailable', path: ramkvPath };
    }
    const loadRes = await api('/ramkv/load', { path: ramkvPath }, { env });
    let repinned = [];
    if (fs.existsSync(metaPath)) {
      try {
        const sidecar = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        activePrefixHash = sidecar.prefixHash || activePrefixHash;
        activePrefixTokens = sidecar.prefixTokens || activePrefixTokens;
        archiveTokens = sidecar.archiveTokens || archiveTokens;
        blockIndex.length = 0;
        if (Array.isArray(sidecar.blockIndex)) blockIndex.push(...sidecar.blockIndex.map(unpackMemoryRecord));
        if (typeof sidecar.archiveText === 'string' && sidecar.turnArchive) {
          archiveText = unpackMemoryText(sidecar.archiveText);
          turnArchive = { ...sidecar.turnArchive };
        } else {
          turnArchive = null;
        }
        if (Array.isArray(sidecar.pinnedBlocks) && sidecar.pinnedBlocks.length) {
          const pinRes = await pinBlocks(sidecar.pinnedBlocks, { action: 'add', env });
          repinned = pinRes.blocks;
        }
      } catch {}
    }
    const st = await stats(env).catch(() => null);
    return {
      loaded: true,
      path: ramkvPath,
      tokensRestored: !!loadRes?.tokens_restored,
      repinnedBlocks: repinned,
      response: loadRes,
      stats: st,
    };
  }

  function getIndexedRecords() {
    const len = blockIndex.length;
    const out = new Array(len);
    for (let i = 0; i < len; i++) {
      const e = unpackMemoryRecord(blockIndex[i]);
      if (e !== blockIndex[i]) blockIndex[i] = e;
      out[i] = {
        id: e.id,
        kind: e.category || 'event',
        category: e.category || 'event',
        tags: e.tags || [],
        text: e.text || '',
        blocks: e.blocks || [],
      };
    }
    return out;
  }

  // Rank indexed archive blocks with MiniLM (retort/memorySemantic.js, lexical fallback on error),
  // take top 3-5 hits, force-pin their :11435 block IDs via /ramkv/pin, and return compact assembly lines.
  async function rankAndPinSemanticHits(queryContext, { topK = 5, maxInjectTokens = 384, semanticRanker, env = process.env } = {}) {
    const MicroscopeAssembly = require('./microscopeAssembly');
    // This path only retrieves and pins blocks; packing happens at model injection.
    const ranked = await MicroscopeAssembly.selectRankedLongTail(queryContext, getIndexedRecords(), { topK, maxInjectTokens, semanticRanker, deferPacking: true });
    let pinned = [];
    if (ranked.blockIds.length && (await isHealthy(env))) {
      const pinRes = await pinBlocks(ranked.blockIds, { action: 'add', env });
      pinned = pinRes.blocks;
    }
    return { ...ranked, pinnedBlocks: pinned };
  }
  // Serialized background queue for normal game turns. Gameplay never awaits this queue.
  let turnQueue = Promise.resolve();
  let turnPending = 0;
  let turnArchive = null;
  let turnSequence = 0;

  function enqueueTurnArchive(work) {
    turnPending++;
    const next = turnQueue.then(work).catch(error => {
      turnArchive = null;
      console.warn('[RAM-KV] turn archive failed:', error.message);
      return { archived: false, reason: 'error', error: error.message };
    }).finally(() => { turnPending--; });
    turnQueue = next;
    return next;
  }

  async function ensureTurnPrefix(job, env) {
    const Core = require('./coreNarrativeContext');
    const prefix = job.prefix !== undefined ? job.prefix : Core.build(job.context).content;
    if (typeof prefix !== 'string' || !prefix.trim()) throw new Error('RAM-KV turn archive requires the core narrative prefix.');
    const prefixHash = sha256(prefix);
    const health = await api('/health', null, { timeout: 1500, env }).catch(error => {
      console.warn('[RAM-KV] warehouse unavailable; turn not archived:', error.message);
      return null;
    });
    if (!health || health.status !== 'ok') {
      turnArchive = null;
      return false;
    }
    let registered = turnArchive && turnArchive.url === job.url &&
      turnArchive.session === job.session && turnArchive.prefixHash === prefixHash &&
      activePrefixHash === prefixHash;
    if (registered) {
      // A restarted warehouse has no retained tokens; register the prefix again.
      const st = await stats(env);
      if (st && st.enabled && st.n_virtual_tokens === 0 && st.n_hot_tokens === 0) registered = false;
    }
    if (!registered) {
      turnArchive = null;
      await registerStaticPrefix(prefix, { env });
      turnArchive = { url: job.url, session: job.session, prefixHash };
    }
    return true;
  }

  function scheduleTurnArchive(conversation, state, completed = null) {
    const url = turnArchiveUrl();
    if (!url) return null;
    try {
      const Core = require('./coreNarrativeContext');
      const context = Core.find([conversation]);
      if (!context) throw new Error('RAM-KV turn archive requires a bound core narrative context.');
      const runId = state.getDungeonRunId?.();
      const job = { url, context, session: runId === undefined || runId === null ? null : String(runId) };
      // Capture the exact prefix now, but build it outside the synchronous turn path.
      // The bound context is specific to this turn.
      let chunk = null;
      let chunkOptions = null;
      if (completed) {
        const lines = ['', ''];
        if (completed.roomName || completed.roomKey) {
          lines.push('Room: ' + [unpackMemoryText(completed.roomName), completed.roomKey ? '(' + completed.roomKey + ')' : ''].filter(Boolean).join(' '));
        }
        if (completed.userInput) lines.push('Player: ' + unpackMemoryText(String(completed.userInput)));
        if (completed.content) lines.push('Story: ' + unpackMemoryText(String(completed.content)));
        chunk = lines.join('\n');
        if (!completed.userInput && !completed.content) return null;
        const tags = [];
        if (completed.roomKey) tags.push('room:' + completed.roomKey);
        if (completed.roomName) tags.push('room:' + completed.roomName);
        for (const speaker of completed.speakers || []) if (speaker) tags.push('npc:' + speaker);
        chunkOptions = {
          id: 'turn:' + Date.now() + ':' + (++turnSequence),
          category: 'event',
          tags,
          prefill: true,
        };
      }
      const env = { HOLODEK_RAMKV_URL: url };
      return enqueueTurnArchive(async () => {
        if (!(await ensureTurnPrefix(job, env))) return { archived: false, reason: 'warehouse-unavailable' };
        if (chunk === null) return { archived: false, registered: true };
        const result = await appendArchiveChunk(chunk, { ...chunkOptions, env });
        return { archived: true, entry: result.entry };
      });
    } catch (error) {
      console.warn('[RAM-KV] turn archive could not be scheduled:', error.message);
      return null;
    }
  }

  function stateSnapshot() {
    return {
      prefixHash: activePrefixHash,
      prefixTokens: activePrefixTokens,
      archiveTokens,
      pinnedBlocks: [...pinnedBlocks].sort((a, b) => a - b),
      indexedChunks: blockIndex.length,
    };
  }

  return {
    baseUrl,
    api,
    isHealthy,
    stats,
    tokenize,
    registerStaticPrefix,
    appendArchiveChunk,
    pinBlocks,
    pinHighValueBlocks,
    getIndexedRecords,
    rankAndPinSemanticHits,
    saveSession,
    loadSession,
    sessionFilePath,
    stateSnapshot,
    scheduleTurnArchive,
    flushTurnArchive: () => turnQueue,
  };
}

const defaultWarehouse = createWarehouseClient();

module.exports = {
  DEFAULT_RAMKV_URL,
  BLOCK_TOKENS,
  GPU_SINK_TOKENS,
  sha256,
  tokenSpanToBlocks,
  dedupeSortBlocks,
  createWarehouseClient,
  defaultWarehouse,
  turnArchiveUrl,
};
