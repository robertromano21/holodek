'use strict';

// Warp-style packing (maximum host throughput, no emulator).
// Deterministic, lossless Microscope Assembly transform. One forward byte pass
// in each direction, using preallocated typed arrays and a static byte trie.
//
// Version 2 wire format: "~MP2", encoded by microscopePackerV2.js.
// Select it with pack(text, { version: 2 }) or packV2(text).
// unpack() accepts version 2 and both legacy formats.
//
// Legacy wire format: "~MPW" followed by literal UTF-8 and single-byte control opcodes.
//   ESC   <byte>                 literal reserved control byte
//   <dict opcode>                static dictionary token
//   EXT   <operand>              additional static dictionary token
//   REF3  <a> <b>                back-reference: combined distance and length
//   REF4  <a> <b> <len>          back-reference: distance < 8836
//   REF5  <a> <b> <c> <len>      back-reference: longer distance
//   CACHE <a>                    repeat a recently referenced span
//   TURN  <a>                    "@E t=<previous turn + delta> "
//   NEXT_TURN                    "@E t=<previous turn + 1> "
// Operands are printable ASCII (0x21..0x7E), so valid UTF-8 input produces
// valid UTF-8 output. "@E t=" is followed by literal canonical digits and a
// space, which set the turn tracker. Uncompressed string input is returned
// unchanged; input that begins with a reserved header is prefixed by "~MPR".

const HEADER = '~MPW';
const RAW_HEADER = '~MPR';
const HEADER_V2 = '~MP2';
const HEADER_V3 = '~MP3';
const HLEN = 4;
const BASE = 94;
const OBASE = 33;

const OPCODES = [];
for (let c = 1; c <= 31; c++) {
  // Leave tab, LF, VT, FF and CR literal: they are whitespace to String.trim().
  if (c !== 9 && c !== 10 && c !== 11 && c !== 12 && c !== 13) OPCODES.push(c);
}
OPCODES.push(127);

let opIndex = 0;
const ESC = OPCODES[opIndex++];
const EXT = OPCODES[opIndex++];
const REF3 = OPCODES[opIndex++];
const REF4 = OPCODES[opIndex++];
const REF5 = OPCODES[opIndex++];
const CACHE = OPCODES[opIndex++];
const TURN = OPCODES[opIndex++];
const NEXT_TURN = OPCODES[opIndex++];

const PRIMARY = [
  '@V ', '@H ', '@R ', '@N ', '@Q ', '@F ', '@I ', '@E ', '@T ', '@P ',
  ' | ', '@E t=', 'turn=', 'room=', 'task=', 'biome=', 'status=', 'npc=', 'quest=',
];
const SECONDARY = [
  'flag=', 'pc=', 'at=', 'seq=', 'speaker=', 'visited=', 'dest=', 'visits=',
  'exits=', 'objects=', 'obj=', 'motive=', 'trait=', 'side=', 'job=', 'race=',
  'with=', 'mem=', 'room-history:', 'dialogue', 'preceding', 'biography',
  'player-input', 'completed', 'memory', 'promise', 'Objects in Room: ',
  'active', 'artifacts', 'bound-boss', 'npc-reply-cache', 'queued-dialogue',
  'narrate-encounter', 'npc-live-speech', 'final-story', 'story-scene',
  'room-entry', 'Neutral', 'Friendly', 'Hostile', 'pending', 'promised',
  'offered', 'activity:', 'the ', ' and ', ' of ', ' to ',
];
if (PRIMARY.length !== OPCODES.length - opIndex) {
  throw new Error('Invalid Microscope Packer dictionary size');
}

// Dictionary ids: 0..PRIMARY.length-1 are primary; the rest are extended.
const DICT = PRIMARY.concat(SECONDARY).map(s => Buffer.from(s, 'utf8'));
const DICT_COUNT = DICT.length;
let dictBytes = 0;
for (const d of DICT) dictBytes += d.length;
const DICT_DATA = new Uint8Array(dictBytes);
const DICT_OFF = new Int32Array(DICT_COUNT);
const DICT_LEN = new Int32Array(DICT_COUNT);
const DICT_COST = new Uint8Array(DICT_COUNT);
const DICT_OP = new Uint8Array(DICT_COUNT);
{
  let off = 0;
  for (let i = 0; i < DICT_COUNT; i++) {
    DICT_OFF[i] = off;
    DICT_LEN[i] = DICT[i].length;
    DICT_DATA.set(DICT[i], off);
    off += DICT[i].length;
    if (i < PRIMARY.length) {
      DICT_COST[i] = 1;
      DICT_OP[i] = OPCODES[opIndex++];
    } else {
      DICT_COST[i] = 2;
      DICT_OP[i] = EXT;
    }
  }
}
const EVENT_ID = PRIMARY.indexOf('@E t=');
const EVENT_OP = DICT_OP[EVENT_ID];

// Flat trie. Root transitions are direct; other nodes use sibling chains.
const TRIE_ROOT = new Int32Array(256).fill(-1);
const TRIE_CHAR = new Uint8Array(dictBytes + 1);
const TRIE_CHILD = new Int32Array(dictBytes + 1).fill(-1);
const TRIE_SIBLING = new Int32Array(dictBytes + 1).fill(-1);
const TRIE_TERM = new Int32Array(dictBytes + 1).fill(-1);
{
  let nodes = 0;
  for (let id = 0; id < DICT_COUNT; id++) {
    const d = DICT[id];
    let node = TRIE_ROOT[d[0]];
    if (node < 0) {
      node = nodes++;
      TRIE_ROOT[d[0]] = node;
      TRIE_CHAR[node] = d[0];
    }
    for (let j = 1; j < d.length; j++) {
      let child = TRIE_CHILD[node];
      while (child >= 0 && TRIE_CHAR[child] !== d[j]) child = TRIE_SIBLING[child];
      if (child < 0) {
        child = nodes++;
        TRIE_CHAR[child] = d[j];
        TRIE_SIBLING[child] = TRIE_CHILD[node];
        TRIE_CHILD[node] = child;
      }
      node = child;
    }
    TRIE_TERM[node] = id;
  }
}

const RESERVED = new Uint8Array(256);
const DECODE_DICT = new Int32Array(256).fill(-1);
for (let i = 0; i < OPCODES.length; i++) RESERVED[OPCODES[i]] = 1;
for (let i = 0; i < PRIMARY.length; i++) DECODE_DICT[DICT_OP[i]] = i;

// 1 = identifier byte, including UTF-8 continuation/leading bytes.
const WORD = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
      c === 45 || c === 95 || c >= 128) WORD[c] = 1;
}

// Near references: 16 possible lengths (5..20), remaining capacity for distance.
const NEAR_LENGTHS = 16;
const NEAR_MAX_DIST = 552; // 552 * 16 = 8832 <= 94 * 94
const FAR_MAX_DIST = BASE * BASE;
const LONG_MAX_DIST = BASE * BASE * BASE;
const MAX_MATCH = 98; // 5 + 93
const MIN_MATCH = 5;

const SLOTS = 512;
const HASH_MASK = SLOTS - 1;
const HASH_OFF = new Int32Array(SLOTS);
const HASH_LEN = new Int32Array(SLOTS);
const HASH_GEN = new Int32Array(SLOTS);
const HASH_PREV = new Int32Array(SLOTS);
const HASH_PREV_GEN = new Int32Array(SLOTS);
let generation = 0;

const CACHE_SIZE = 32;
const CACHE_OFF = new Int32Array(CACHE_SIZE);
const CACHE_LEN = new Int32Array(CACHE_SIZE);

// Match results avoid returning objects from helper functions.
const MATCH = new Int32Array(4); // length, source offset, cost, cache index

const sharedBuffers = {
  packed: new Uint8Array(16384),
  unpacked: new Uint8Array(16384),
  packedLength: 0,
  unpackedLength: 0,
};

function nextGeneration() {
  generation = (generation + 1) | 0;
  if (generation <= 0 || generation === 0x7fffffff) {
    HASH_GEN.fill(0);
    HASH_PREV_GEN.fill(0);
    generation = 1;
  }
  return generation;
}

function hash4(src, i) {
  let h = Math.imul(src[i], 0x9e3779b1);
  h = Math.imul(h ^ src[i + 1], 0x85ebca6b);
  h = Math.imul(h ^ src[i + 2], 0xc2b2ae35);
  h ^= src[i + 3];
  return (h ^ (h >>> 15)) & HASH_MASK;
}

function matchLength(src, a, b, n) {
  let limit = n - b;
  if (limit > MAX_MATCH) limit = MAX_MATCH;
  let len = 0;
  while (len < limit && src[a + len] === src[b + len]) len++;
  // Never split a UTF-8 sequence.
  while (len > 0 && b + len < n && (src[b + len] & 0xc0) === 0x80) len--;
  return len;
}

function refCost(dist, len) {
  if (dist <= NEAR_MAX_DIST && len < MIN_MATCH + NEAR_LENGTHS) return 3;
  if (dist <= FAR_MAX_DIST) return 4;
  if (dist <= LONG_MAX_DIST) return 5;
  return 1000;
}

function consider(src, i, n, candidate) {
  if (candidate < 0 || candidate >= i) return;
  const dist = i - candidate;
  if (dist > LONG_MAX_DIST) return;
  if (src[candidate] !== src[i] || src[candidate + 1] !== src[i + 1]) return;
  const len = matchLength(src, candidate, i, n);
  if (len < MIN_MATCH) return;
  let useLen = len;
  let cost = refCost(dist, len);
  // A shorter near reference can be cheaper than a longer near reference.
  if (dist <= NEAR_MAX_DIST && len >= MIN_MATCH + NEAR_LENGTHS) {
    let shortLen = MIN_MATCH + NEAR_LENGTHS - 1;
    while (shortLen > 0 && (src[i + shortLen] & 0xc0) === 0x80) shortLen--;
    if (shortLen >= MIN_MATCH && shortLen - 3 > len - cost) {
      useLen = shortLen;
      cost = 3;
    }
  }
  if (useLen - cost > MATCH[0] - MATCH[2] || MATCH[0] === 0) {
    MATCH[0] = useLen;
    MATCH[1] = candidate;
    MATCH[2] = cost;
    MATCH[3] = -1;
  }
}

function overlaps(a, b) {
  return a.length > 0 && b.length > 0 && a.buffer === b.buffer &&
    a.byteOffset < b.byteOffset + b.length && b.byteOffset < a.byteOffset + a.length;
}

function growPacked(needed) {
  let size = sharedBuffers.packed.length * 2;
  while (size < needed) size *= 2;
  sharedBuffers.packed = new Uint8Array(size);
}

function growUnpacked(needed, used) {
  let size = sharedBuffers.unpacked.length * 2;
  while (size < needed) size *= 2;
  const next = new Uint8Array(size);
  next.set(sharedBuffers.unpacked.subarray(0, used));
  sharedBuffers.unpacked = next;
  return next;
}

function isDigit(c) {
  return c >= 48 && c <= 57;
}

// Returns the end of canonical decimal digits followed by a space, or -1.
function numberEnd(src, start, n) {
  let p = start;
  while (p < n && isDigit(src[p]) && p - start < 9) p++;
  if (p === start || p >= n || src[p] !== 32) return -1;
  if (p - start > 1 && src[start] === 48) return -1;
  return p;
}

function readNumber(src, start, end) {
  let v = 0;
  for (let p = start; p < end; p++) v = v * 10 + (src[p] - 48);
  return v;
}

/**
 * Pack src into out. Returns the number of bytes written.
 * If out is omitted, sharedBuffers.packed is used.
 */
function packBytes(src, out) {
  if (!(src instanceof Uint8Array)) throw new TypeError('packBytes expects a Uint8Array');
  const n = src.length | 0;
  const needed = n * 2 + HLEN;
  if (out === undefined) {
    if (overlaps(src, sharedBuffers.packed)) throw new RangeError('packBytes input and output buffers overlap');
    if (sharedBuffers.packed.length < needed) growPacked(needed);
    out = sharedBuffers.packed;
  } else {
    if (!(out instanceof Uint8Array)) throw new TypeError('packBytes output must be a Uint8Array');
    if (out.length < needed) throw new RangeError('packBytes output buffer is too small');
    if (overlaps(src, out)) throw new RangeError('packBytes input and output buffers overlap');
  }

  const gen = nextGeneration();
  out[0] = 126; out[1] = 77; out[2] = 80; out[3] = 87;
  let o = HLEN;
  let i = 0;
  let turn = 0;
  let cacheCount = 0;
  let cacheNext = 0;
  let prevLine = -1;
  let lineStart = 0;

  while (i < n) {
    const c = src[i];

    if (c === 10) {
      prevLine = lineStart;
      lineStart = i + 1;
    }

    // Static dictionary lookup.
    let dictId = -1;
    let dictLen = 0;
    let dictSave = 0;
    let node = TRIE_ROOT[c];
    if (node >= 0) {
      let p = i + 1;
      while (node >= 0) {
        const id = TRIE_TERM[node];
        if (id >= 0) {
          const len = DICT_LEN[id];
          const save = len - DICT_COST[id];
          if (save > dictSave && (id !== EVENT_ID || numberEnd(src, i + len, n) >= 0)) {
            dictId = id;
            dictLen = len;
            dictSave = save;
          }
        }
        if (p >= n) break;
        const next = src[p++];
        let child = TRIE_CHILD[node];
        while (child >= 0 && TRIE_CHAR[child] !== next) child = TRIE_SIBLING[child];
        node = child;
      }
    }

    // Event-turn delta.
    if (dictId === EVENT_ID) {
      const start = i + dictLen;
      const end = numberEnd(src, start, n);
      const value = readNumber(src, start, end);
      const delta = value - turn;
      const deltaAllowed = turn <= 999999999 ? 1 : 0;
      const literalCost = 1 + (end + 1 - start);
      let emitted = 0;
      if (deltaAllowed && delta === 1 && literalCost > 1) {
        out[o++] = NEXT_TURN;
        emitted = 1;
      } else if (deltaAllowed && delta >= 0 && delta < 64 && literalCost > 2) {
        out[o++] = TURN;
        out[o++] = OBASE + delta;
        emitted = 1;
      } else if (deltaAllowed && delta < 0 && delta >= -30 && literalCost > 2) {
        out[o++] = TURN;
        out[o++] = OBASE + 64 + (-delta - 1);
        emitted = 1;
      }
      if (!emitted) {
        out[o++] = EVENT_OP;
        for (let p = start; p <= end; p++) out[o++] = src[p];
      }
      turn = value;
      i = end + 1;
      continue;
    }

    // Repeated names, quest identifiers and line prefixes.
    MATCH[0] = 0;
    MATCH[2] = 0;
    MATCH[3] = -1;
    const boundary = i === 0 || WORD[src[i - 1]] === 0 || src[i - 1] === 45 || src[i - 1] === 95;
    if (i + 4 <= n && (c & 0xc0) !== 0x80 && (boundary || c === 64)) {
      const h = hash4(src, i);
      if (HASH_GEN[h] === gen) {
        consider(src, i, n, HASH_OFF[h]);
        if (HASH_PREV_GEN[h] === gen) consider(src, i, n, HASH_PREV[h]);
      }
      if (i === lineStart && prevLine >= 0) consider(src, i, n, prevLine);

      // Record the current position for later occurrences.
      if (HASH_GEN[h] === gen) {
        HASH_PREV[h] = HASH_OFF[h];
        HASH_PREV_GEN[h] = gen;
      }
      HASH_OFF[h] = i;
      HASH_LEN[h] = MATCH[0] > 0 ? MATCH[0] : 4;
      HASH_GEN[h] = gen;
    }

    // Check recently referenced spans for a two-byte cache reference.
    if (cacheCount > 0 && MATCH[0] >= MIN_MATCH) {
      for (let k = 0; k < cacheCount; k++) {
        const len = CACHE_LEN[k];
        if (len > MATCH[0] || len - 2 <= MATCH[0] - MATCH[2]) continue;
        const from = CACHE_OFF[k];
        if (src[from] !== c || src[from + len - 1] !== src[i + len - 1]) continue;
        let j = 1;
        while (j < len && src[from + j] === src[i + j]) j++;
        if (j === len) {
          MATCH[0] = len;
          MATCH[1] = from;
          MATCH[2] = 2;
          MATCH[3] = k;
        }
      }
    }

    if (MATCH[0] >= MIN_MATCH && MATCH[0] - MATCH[2] > dictSave) {
      const len = MATCH[0];
      const from = MATCH[1];
      const dist = i - from;
      const cost = MATCH[2];
      if (cost === 2) {
        out[o++] = CACHE;
        out[o++] = OBASE + MATCH[3];
      } else {
        if (cost === 3) {
          const code = (dist - 1) * NEAR_LENGTHS + (len - MIN_MATCH);
          out[o++] = REF3;
          out[o++] = OBASE + ((code / BASE) | 0);
          out[o++] = OBASE + (code % BASE);
        } else if (cost === 4) {
          const d = dist - 1;
          out[o++] = REF4;
          out[o++] = OBASE + ((d / BASE) | 0);
          out[o++] = OBASE + (d % BASE);
          out[o++] = OBASE + (len - MIN_MATCH);
        } else {
          const d = dist - 1;
          out[o++] = REF5;
          out[o++] = OBASE + (((d / FAR_MAX_DIST) | 0));
          out[o++] = OBASE + ((((d / BASE) | 0)) % BASE);
          out[o++] = OBASE + (d % BASE);
          out[o++] = OBASE + (len - MIN_MATCH);
        }
        CACHE_OFF[cacheNext] = i;
        CACHE_LEN[cacheNext] = len;
        cacheNext = (cacheNext + 1) & (CACHE_SIZE - 1);
        if (cacheCount < CACHE_SIZE) cacheCount++;
      }

      // Index skipped positions so later names and line prefixes can refer to them.
      const end = i + len;
      for (let p = i + 1; p < end; p++) {
        const b = src[p];
        if (b === 10) {
          prevLine = lineStart;
          lineStart = p + 1;
        }
        if (p + 4 <= n && (b & 0xc0) !== 0x80 &&
            (WORD[src[p - 1]] === 0 || src[p - 1] === 45 || src[p - 1] === 95 || b === 64)) {
          const h = hash4(src, p);
          if (HASH_GEN[h] === gen) {
            HASH_PREV[h] = HASH_OFF[h];
            HASH_PREV_GEN[h] = gen;
          }
          HASH_OFF[h] = p;
          HASH_LEN[h] = 4;
          HASH_GEN[h] = gen;
        }
      }
      i = end;
      continue;
    }

    if (dictId >= 0) {
      out[o++] = DICT_OP[dictId];
      if (DICT_COST[dictId] === 2) out[o++] = OBASE + (dictId - PRIMARY.length);
      i += dictLen;
      continue;
    }

    if (RESERVED[c] !== 0) out[o++] = ESC;
    out[o++] = c;
    i++;
  }

  if (out === sharedBuffers.packed) sharedBuffers.packedLength = o;
  return o;
}

function fail(message) {
  throw new Error('Invalid packed Microscope Assembly: ' + message);
}

function operand(src, p) {
  if (p >= src.length) fail('truncated operand');
  const v = src[p] - OBASE;
  if (v < 0 || v >= BASE) fail('invalid operand');
  return v;
}

/**
 * Unpack src into out. Returns the number of bytes written.
 * If out is omitted, sharedBuffers.unpacked is used and grows when necessary.
 */
function unpackBytes(src, out) {
  if (!(src instanceof Uint8Array)) throw new TypeError('unpackBytes expects a Uint8Array');
  const n = src.length | 0;
  if (n < HLEN || src[0] !== 126 || src[1] !== 77 || src[2] !== 80 || src[3] !== 87) {
    fail('missing header');
  }
  const useShared = out === undefined;
  if (useShared) {
    out = sharedBuffers.unpacked;
    if (overlaps(src, out)) throw new RangeError('unpackBytes input and output buffers overlap');
  } else {
    if (!(out instanceof Uint8Array)) throw new TypeError('unpackBytes output must be a Uint8Array');
    if (overlaps(src, out)) throw new RangeError('unpackBytes input and output buffers overlap');
  }

  let p = HLEN;
  let o = 0;
  let turn = 0;
  let cacheCount = 0;
  let cacheNext = 0;

  while (p < n) {
    // The largest single operation is bounded by MAX_MATCH.
    if (o + 128 > out.length) {
      if (useShared) out = growUnpacked(o + 128, o);
    }
    const c = src[p++];

    if (RESERVED[c] === 0) {
      if (o >= out.length) throw new RangeError('unpackBytes output buffer is too small');
      out[o++] = c;
      continue;
    }

    if (c === ESC) {
      if (p >= n) fail('truncated escape');
      const literal = src[p++];
      if (RESERVED[literal] === 0) fail('invalid escape');
      if (o >= out.length) throw new RangeError('unpackBytes output buffer is too small');
      out[o++] = literal;
      continue;
    }

    let dictId = DECODE_DICT[c];
    if (c === EXT) {
      const idx = operand(src, p++);
      if (idx >= SECONDARY.length) fail('invalid dictionary index');
      dictId = PRIMARY.length + idx;
    }
    if (dictId >= 0) {
      const len = DICT_LEN[dictId];
      if (o + len > out.length) throw new RangeError('unpackBytes output buffer is too small');
      const off = DICT_OFF[dictId];
      for (let j = 0; j < len; j++) out[o++] = DICT_DATA[off + j];
      if (dictId === EVENT_ID) {
        const end = numberEnd(src, p, n);
        if (end < 0) fail('invalid event turn');
        turn = readNumber(src, p, end);
        const count = end + 1 - p;
        if (o + count > out.length) throw new RangeError('unpackBytes output buffer is too small');
        while (p <= end) out[o++] = src[p++];
      }
      continue;
    }

    if (c === TURN || c === NEXT_TURN) {
      if (c === NEXT_TURN) turn++;
      else {
        const v = operand(src, p++);
        if (v < 64) turn += v;
        else turn -= (v - 64 + 1);
      }
      if (turn < 0 || turn > 1999999999) fail('invalid event turn delta');
      let digits = 1;
      for (let v = turn; v >= 10; v = (v / 10) | 0) digits++;
      if (o + 6 + digits > out.length) throw new RangeError('unpackBytes output buffer is too small');
      out[o++] = 64; out[o++] = 69; out[o++] = 32; out[o++] = 116; out[o++] = 61;
      let v = turn;
      for (let j = digits - 1; j >= 0; j--) {
        out[o + j] = 48 + (v % 10);
        v = (v / 10) | 0;
      }
      o += digits;
      out[o++] = 32;
      continue;
    }

    let dist = 0;
    let len = 0;
    let cached = 0;
    if (c === REF3) {
      const a = operand(src, p++);
      const b = operand(src, p++);
      const code = a * BASE + b;
      dist = ((code / NEAR_LENGTHS) | 0) + 1;
      len = (code % NEAR_LENGTHS) + MIN_MATCH;
    } else if (c === REF4) {
      const a = operand(src, p++);
      const b = operand(src, p++);
      dist = a * BASE + b + 1;
      len = operand(src, p++) + MIN_MATCH;
    } else if (c === REF5) {
      const a = operand(src, p++);
      const b = operand(src, p++);
      const d = operand(src, p++);
      dist = a * FAR_MAX_DIST + b * BASE + d + 1;
      len = operand(src, p++) + MIN_MATCH;
    } else if (c === CACHE) {
      const k = operand(src, p++);
      if (k >= cacheCount) fail('invalid cached reference');
      dist = o - CACHE_OFF[k];
      len = CACHE_LEN[k];
      cached = 1;
    } else {
      fail('unknown opcode');
    }

    if (dist <= 0 || dist > o) fail('invalid back-reference');
    if (o + len > out.length) throw new RangeError('unpackBytes output buffer is too small');
    const from = o - dist;
    for (let j = 0; j < len; j++) {
      out[o] = out[from + j];
      o++;
    }
    if (!cached) {
      CACHE_OFF[cacheNext] = o - len;
      CACHE_LEN[cacheNext] = len;
      cacheNext = (cacheNext + 1) & (CACHE_SIZE - 1);
      if (cacheCount < CACHE_SIZE) cacheCount++;
    }
  }

  if (useShared) sharedBuffers.unpackedLength = o;
  return o;
}

function makeStats(original, packed, compressed) {
  const originalChars = original.length;
  const packedChars = packed.length;
  return {
    compressed,
    originalChars,
    packedChars,
    savedChars: originalChars - packedChars,
    reductionPct: originalChars ? Number(((1 - packedChars / originalChars) * 100).toFixed(2)) : 0,
    ratio: packedChars ? Number((originalChars / packedChars).toFixed(3)) : 1,
    originalTokensEst: Math.ceil(originalChars / 4),
    packedTokensEst: Math.ceil(packedChars / 4),
    originalBytes: Buffer.byteLength(original, 'utf8'),
    packedBytes: Buffer.byteLength(packed, 'utf8'),
    dictionaryEntries: 0,
  };
}

function byteView(buffer) {
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function decodeUtf8(bytes, length) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, length).toString('utf8');
}

function pack(assemblyText, options = {}) {
  if (options && (options.version === 2 || options.version === '2')) {
    if (Array.isArray(assemblyText)) {
      if (!assemblyText.every(x => typeof x === 'string')) throw new TypeError('pack expects an array of strings');
      assemblyText = assemblyText.join('\n');
    }
    if (typeof assemblyText !== 'string') throw new TypeError('pack expects a string or an array of strings');
    const packed = require('./microscopePackerV2').encode(assemblyText);
    return { packed, stats: makeStats(assemblyText, packed, packed.length < assemblyText.length) };
  }
  if (options && (options.version === 3 || options.version === '3')) {
    if (Array.isArray(assemblyText)) {
      if (!assemblyText.every(x => typeof x === 'string')) throw new TypeError('pack expects an array of strings');
      assemblyText = assemblyText.join('\n');
    }
    if (typeof assemblyText !== 'string') throw new TypeError('pack expects a string or an array of strings');
    const packed = require('./microscopePackerV3').encode(assemblyText, options);
    return { packed, stats: makeStats(assemblyText, packed, packed.length < assemblyText.length) };
  }
  if (options && options.version !== undefined && options.version !== 1 && options.version !== '1') {
    throw new RangeError('Unknown Microscope packing version: ' + options.version);
  }
  if (Array.isArray(assemblyText)) {
    if (!assemblyText.every(x => typeof x === 'string')) throw new TypeError('pack expects an array of strings');
    assemblyText = assemblyText.join('\n');
  }
  if (typeof assemblyText !== 'string') throw new TypeError('pack expects a string or an array of strings');
  const text = assemblyText;

  // UTF-8 cannot represent unpaired UTF-16 surrogates; preserve such strings verbatim.
  if (text.length > HLEN && text.isWellFormed()) {
    const src = byteView(Buffer.from(text, 'utf8'));
    const len = packBytes(src);
    if (len < src.length) {
      const packed = decodeUtf8(sharedBuffers.packed, len);
      if (packed.length < text.length) {
        return { packed, stats: makeStats(text, packed, true) };
      }
    }
  }
  const packed = text.startsWith(HEADER) || text.startsWith(RAW_HEADER) || text.startsWith(HEADER_V2) || text.startsWith(HEADER_V3) ? RAW_HEADER + text : text;
  return { packed, stats: makeStats(text, packed, false) };
}

function unpack(packedText) {
  if (typeof packedText !== 'string') throw new TypeError('unpack expects a string');
  if (packedText.startsWith(HEADER_V2)) return require('./microscopePackerV2').decode(packedText);
  if (packedText.startsWith(HEADER_V3)) return require('./microscopePackerV3').decode(packedText);
  if (packedText.startsWith(RAW_HEADER)) return packedText.slice(RAW_HEADER.length);
  if (!packedText.startsWith(HEADER)) return packedText;
  const src = byteView(Buffer.from(packedText, 'utf8'));
  const len = unpackBytes(src);
  return decodeUtf8(sharedBuffers.unpacked, len);
}

function packV2(assemblyText) {
  return pack(assemblyText, { version: 2 });
}

module.exports = {
  HEADER, RAW_HEADER, HEADER_V2, HEADER_V3, pack, packV2, packV3: (text, options = {}) => pack(text, { ...options, version: 3 }), unpack, packWithStats: pack,
  packBytes, unpackBytes, sharedBuffers,
};
