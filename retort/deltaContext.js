'use strict';

const { createHash } = require('node:crypto');
const MicroscopeAssembly = require('./microscopeAssembly');

const DEFAULT_RECENT_TURNS = 8;

// Warp-style 4-slot MRU cache for static leading system prefixes.
// Consecutive turns with a byte-identical prefix hit O(1) with zero SHA-256 or regex work.
const PREFIX_CACHE_SLOTS = 4;
const _pcText = new Array(PREFIX_CACHE_SLOTS).fill(null);
const _pcHash = new Array(PREFIX_CACHE_SLOTS).fill(null);
const _pcBytes = new Int32Array(PREFIX_CACHE_SLOTS);
const _pcSigSet = new Array(PREFIX_CACHE_SLOTS).fill(null);
const _pcSigMin = new Int32Array(PREFIX_CACHE_SLOTS);
const _pcSigMax = new Int32Array(PREFIX_CACHE_SLOTS);
let _pcNextSlot = 0;

function lookupPrefixSlot(text) {
  for (let i = 0; i < PREFIX_CACHE_SLOTS; i++) {
    if (_pcText[i] === text) return i;
  }
  const slot = _pcNextSlot;
  _pcNextSlot = (slot + 1) & (PREFIX_CACHE_SLOTS - 1);
  _pcText[slot] = text;
  _pcHash[slot] = createHash('sha256').update(text, 'utf8').digest('hex');
  _pcBytes[slot] = Buffer.byteLength(text, 'utf8');
  _pcSigSet[slot] = null;
  _pcSigMin[slot] = 0;
  _pcSigMax[slot] = 0;
  return slot;
}

function computePrefixHash(messages) {
  if (!Array.isArray(messages) || !messages.length) return null;
  const first = messages[0];
  if (!first || first.role !== 'system' || typeof first.content !== 'string') return null;
  return _pcHash[lookupPrefixSlot(first.content)];
}

function createPrefixTracker() {
  let lastHash = null;
  let consecutiveHits = 0;
  let totalCalls = 0;
  let changes = 0;
  return {
    observe(messages) {
      const hash = computePrefixHash(messages);
      totalCalls++;
      if (!hash) return { hash: null, hit: false, consecutiveHits, totalCalls, changes };
      const hit = lastHash !== null && lastHash === hash;
      if (hit) consecutiveHits++;
      else {
        if (lastHash !== null) changes++;
        lastHash = hash;
        consecutiveHits = 0;
      }
      return { hash, hit, consecutiveHits, totalCalls, changes };
    },
    stats() {
      return { lastHash, consecutiveHits, totalCalls, changes };
    },
    reset() {
      lastHash = null; consecutiveHits = 0; totalCalls = 0; changes = 0;
    },
  };
}

// Fast ASCII-first trim bounds [start, end) without allocating a trimmed copy.
function trimBounds(str, start, end) {
  let s = start;
  let e = end;
  while (s < e) {
    const c = str.charCodeAt(s);
    if (c <= 32 || c === 0x00a0 || c === 0xfeff) s++;
    else break;
  }
  while (e > s) {
    const c = str.charCodeAt(e - 1);
    if (c <= 32 || c === 0x00a0 || c === 0xfeff) e--;
    else break;
  }
  return (s * 4294967296) + e;
}

// Single linear pass over systemText to extract significant static paragraphs (>= 120 chars)
// into a Set with min/max length bounds. Cached per leading system prefix.
function ensurePrefixSignatures(slot) {
  let sigSet = _pcSigSet[slot];
  if (sigSet !== null) return sigSet;
  sigSet = new Set();
  const text = _pcText[slot];
  const len = text.length;
  let minLen = 0x7fffffff;
  let maxLen = 0;
  if (len >= 120) {
    let partStart = 0;
    let i = 0;
    while (i <= len) {
      let isSplit = false;
      let nextPos = i + 1;
      if (i === len) {
        isSplit = true;
      } else if (text.charCodeAt(i) === 10 && i + 1 < len && text.charCodeAt(i + 1) === 10) {
        isSplit = true;
        nextPos = i + 2;
        while (nextPos < len && text.charCodeAt(nextPos) === 10) nextPos++;
      }
      if (isSplit) {
        if (i - partStart >= 120) {
          let s = partStart;
          let e = i;
          while (s < e) {
            const c = text.charCodeAt(s);
            if (c <= 32 || c === 0x00a0 || c === 0xfeff) s++;
            else break;
          }
          while (e > s) {
            const c = text.charCodeAt(e - 1);
            if (c <= 32 || c === 0x00a0 || c === 0xfeff) e--;
            else break;
          }
          const tLen = e - s;
          if (tLen >= 120) {
            sigSet.add(text.slice(s, e));
            if (tLen < minLen) minLen = tLen;
            if (tLen > maxLen) maxLen = tLen;
          }
        }
        partStart = nextPos;
        i = nextPos;
      } else {
        i++;
      }
    }
  }
  _pcSigSet[slot] = sigSet;
  _pcSigMin[slot] = sigSet.size ? minLen : 0;
  _pcSigMax[slot] = sigSet.size ? maxLen : 0;
  return sigSet;
}

// Single linear pass duplicate static paragraph stripper:
// Zero regex, zero array allocation when nothing is deduped (common case).
let _lastDeduped = 0;
function stripDuplicateStaticBlocksFast(content, sigSet, minLen, maxLen) {
  _lastDeduped = 0;
  const len = content.length;
  if (!sigSet || !sigSet.size || len < minLen) return content;

  let deduped = 0;
  let kept = null;
  let partStart = 0;
  let i = 0;
  let prevPartsEnd = 0;

  while (i <= len) {
    let isSplit = false;
    let nextPos = i + 1;
    if (i === len) {
      isSplit = true;
    } else if (content.charCodeAt(i) === 10 && i + 1 < len && content.charCodeAt(i + 1) === 10) {
      isSplit = true;
      nextPos = i + 2;
      while (nextPos < len && content.charCodeAt(nextPos) === 10) nextPos++;
    }
    if (isSplit) {
      let isDup = false;
      if (i - partStart >= minLen) {
        let s = partStart;
        let e = i;
        while (s < e) {
          const c = content.charCodeAt(s);
          if (c <= 32 || c === 0x00a0 || c === 0xfeff) s++;
          else break;
        }
        while (e > s) {
          const c = content.charCodeAt(e - 1);
          if (c <= 32 || c === 0x00a0 || c === 0xfeff) e--;
          else break;
        }
        const tLen = e - s;
        if (tLen >= minLen && tLen <= maxLen && sigSet.has(content.slice(s, e))) {
          isDup = true;
        }
      }
      if (isDup) {
        if (kept === null) {
          kept = [];
          // Backfill earlier non-duplicate parts before this first duplicate
          if (prevPartsEnd > 0) {
            let bp = 0;
            let bi = 0;
            while (bi <= prevPartsEnd) {
              if (bi === prevPartsEnd) {
                kept.push(content.slice(bp, bi));
                break;
              }
              if (content.charCodeAt(bi) === 10 && bi + 1 < prevPartsEnd && content.charCodeAt(bi + 1) === 10) {
                kept.push(content.slice(bp, bi));
                bi += 2;
                while (bi < prevPartsEnd && content.charCodeAt(bi) === 10) bi++;
                bp = bi;
              } else {
                bi++;
              }
            }
          }
        }
        deduped++;
      } else if (kept !== null) {
        kept.push(content.slice(partStart, i));
      } else {
        prevPartsEnd = i;
      }
      partStart = nextPos;
      i = nextPos;
    } else {
      i++;
    }
  }

  _lastDeduped = deduped;
  if (deduped === 0) return content;
  return kept.join('\n\n').trim();
}

// Zero-allocation live-state / instruction prefix check (no msg.content.trim() copy).
function isLiveStateOrInstruction(msg) {
  if (!msg || typeof msg.content !== 'string') return false;
  const s = msg.content;
  const len = s.length;
  let i = 0;
  while (i < len) {
    const c = s.charCodeAt(i);
    if (c <= 32 || c === 0x00a0 || c === 0xfeff) i++;
    else break;
  }
  if (i >= len) return false;
  const c0 = s.charCodeAt(i);
  if (c0 === 66) return s.startsWith('Backend context and instructions:', i);
  if (c0 === 82) return s.startsWith('Room Name:', i) || s.startsWith('ROOM ENTRY NARRATION:', i);
  if (c0 === 70) return s.startsWith('FINAL STORY RESPONSE:', i);
  if (c0 === 73) return s.startsWith('INITIAL GAME ARRIVAL:', i);
  if (c0 === 64) return s.startsWith('@V 1\n@H ', i);
  if (c0 === 126 && process.env.HOLODEK_MICROSCOPE_PACK === '1') {
    return s.startsWith('~MPW', i) || s.startsWith('~MPR', i) || s.startsWith('~MP2', i) || s.startsWith('~MP1\n', i) || s.startsWith('~MP0\n', i);
  }
  return false;
}

// Apply delta-append to a normalized message list:
// 1. Keep messages[0] (the leading static system prefix) byte-identical.
// 2. Strip duplicate static Grave Master / schema blocks from subsequent messages.
// 3. Keep only live world state + last N raw turns + current instruction.
// 4. When older turns are evicted and assemblyInjection is enabled, summarize evicted
//    turns into a compact Microscope Assembly v1 block (bounded by maxColdTokens)
//    while keeping the recent raw tail verbatim.
function applyDeltaAppend(messages, options = {}) {
  if (!Array.isArray(messages) || messages.length <= 1) {
    const first = messages && messages[0];
    const isSys = !!(first && first.role === 'system' && typeof first.content === 'string');
    const slot = isSys ? lookupPrefixSlot(first.content) : -1;
    return {
      messages,
      stats: {
        prefixHash: slot >= 0 ? _pcHash[slot] : null,
        prefixBytes: slot >= 0 ? _pcBytes[slot] : 0,
        dedupedBlocks: 0,
        keptRecentTurns: Math.max(0, (messages ? messages.length : 0) - 1),
        evictedTurns: 0,
        assemblyInjected: false,
      },
    };
  }

  const recentTurns = Number.isFinite(Number(options.recentTurns))
    ? Math.max(2, Number(options.recentTurns))
    : Number.isFinite(Number(process.env.HOLODEK_HOT_RECENT_TURNS))
      ? Math.max(2, Number(process.env.HOLODEK_HOT_RECENT_TURNS))
      : DEFAULT_RECENT_TURNS;

  const first = messages[0];
  const hasLeadingSystem = !!(first && first.role === 'system' && typeof first.content === 'string');
  const leading = hasLeadingSystem ? first : null;
  const slot = hasLeadingSystem ? lookupPrefixSlot(leading.content) : -1;
  const sigSet = slot >= 0 ? ensurePrefixSignatures(slot) : null;
  const minLen = slot >= 0 ? _pcSigMin[slot] : 0;
  const maxLen = slot >= 0 ? _pcSigMax[slot] : 0;

  let dedupedBlocks = 0;
  const startIdx = hasLeadingSystem ? 1 : 0;
  const msgCount = messages.length;
  const cleaned = [];
  for (let idx = startIdx; idx < msgCount; idx++) {
    const msg = messages[idx];
    if (!msg || typeof msg.content !== 'string') {
      cleaned.push(msg);
      continue;
    }
    const stripped = stripDuplicateStaticBlocksFast(msg.content, sigSet, minLen, maxLen);
    const d = _lastDeduped;
    if (d === 0) {
      cleaned.push(msg);
    } else {
      dedupedBlocks += d;
      if (!stripped) continue; // message was 100% duplicated static prefix
      cleaned.push({ ...msg, content: stripped });
    }
  }

  // Keep last N messages (1 turn = ~2 messages user+assistant, so maxTailMessages = recentTurns * 2)
  // while preserving leading live-state context if present.
  const maxTailMessages = options.maxTailMessages ?? recentTurns * 2;
  let finalBody = cleaned;
  let evictedTurns = 0;
  let assemblyInjected = false;

  if (cleaned.length > maxTailMessages) {
    const cut = cleaned.length - maxTailMessages;
    const tail = cleaned.slice(cut);
    evictedTurns = cut;

    const injectAssembly = options.assemblyInjection ?? MicroscopeAssembly.isAssemblyInjectionEnabled(options);
    if (injectAssembly) {
      const events = [];
      for (let idx = 0; idx < cut; idx++) {
        const m = cleaned[idx];
        if (!m || typeof m.content !== 'string' || isLiveStateOrInstruction(m)) continue;
        const trimmed = m.content.trim();
        if (!trimmed) continue;
        events.push({
          turn: events.length + 1,
          kind: m.role === 'assistant' ? 'narration' : 'player',
          speaker: m.role === 'assistant' ? 'GM' : 'PC',
          text: require('./memoryUnpack').unpackMemoryText(trimmed),
        });
      }
      if (events.length) {
        const asm = MicroscopeAssembly.buildMicroscopeAssembly({
          task: options.task || 'story-scene',
          turn: options.turn || cut,
          pc: options.pc || '-',
          room: options.room || '-',
          at: options.at || '-',
          biome: options.biome || '-',
          events,
          quests: options.quests || [],
          npcs: options.npcs || [],
          rooms: options.rooms || [],
          favors: options.favors || [],
        }, { maxColdTokens: options.maxColdTokens, packAssembly: false });
        const packing = typeof options.packAssembly === 'boolean' ? { packAssembly: options.packAssembly } : {};
        const injected = MicroscopeAssembly.isPackingEnabled(packing)
          ? MicroscopeAssembly.prepareLiveAssemblyInjection(asm, null, packing).text : asm.text;
        finalBody = [{ role: 'user', content: injected }, ...tail];
        assemblyInjected = true;
      } else {
        finalBody = tail;
      }
    } else {
      finalBody = tail;
    }
  }

  const outLen = (hasLeadingSystem ? 1 : 0) + finalBody.length;
  const result = new Array(outLen);
  if (hasLeadingSystem) {
    result[0] = leading;
    for (let j = 0; j < finalBody.length; j++) result[j + 1] = finalBody[j];
  } else {
    for (let j = 0; j < finalBody.length; j++) result[j] = finalBody[j];
  }

  return {
    messages: result,
    stats: {
      prefixHash: slot >= 0 ? _pcHash[slot] : null,
      prefixBytes: slot >= 0 ? _pcBytes[slot] : 0,
      dedupedBlocks,
      keptRecentTurns: finalBody.length,
      evictedTurns,
      assemblyInjected,
    },
  };
}

const defaultTracker = createPrefixTracker();

// Core narrative context is standing system content, never disposable history.
function applyDeltaAppendPreservingCore(messages, options = {}) {
  if (!Array.isArray(messages)) return applyDeltaAppend(messages, options);
  const isCore = message => message && typeof message.content === 'string' &&
    message.content.startsWith('[CORE NARRATIVE CONTEXT]') &&
    message.content.trimEnd().endsWith('[/CORE NARRATIVE CONTEXT]');
  const protectedMessages = messages.filter((message, index) => index > 0 && isCore(message));
  const firstCore = isCore(messages[0]) && messages[0].role !== 'system' ? messages[0] : null;
  if (!protectedMessages.length && !firstCore) return applyDeltaAppend(messages, options);

  const pinned = [...(firstCore ? [firstCore] : []), ...protectedMessages];
  const remaining = messages.filter(message => !pinned.includes(message));
  const result = applyDeltaAppend(remaining, options);
  const out = [...result.messages];
  const at = out[0]?.role === 'system' ? 1 : 0;
  out.splice(at, 0, ...pinned);
  return { ...result, messages: out };
}

module.exports = {
  DEFAULT_RECENT_TURNS,
  computePrefixHash,
  createPrefixTracker,
  defaultTracker,
  applyDeltaAppend: applyDeltaAppendPreservingCore,
};
