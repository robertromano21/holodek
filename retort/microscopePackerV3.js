'use strict';

// Lossless ~MP3 packing aligned to the existing Qwen 3.5 4B and Dory 2.0 4B tokenizers.
// The stream uses static one-token and two-token dictionary codes, a per-message
// phrase cache, and character-length back-references into previously decoded text.

const HEADER = '~MP3';
let compiled = null;

function fail(message) {
  throw new Error('Invalid packed Microscope Assembly: ' + message);
}

function buildCompactTrie(entries) {
  // Each node stores its first child, next sibling, character, and literal cost.
  let capacity = 1024, count = 1;
  let first = new Int32Array(capacity).fill(-1);
  let sibling = new Int32Array(capacity).fill(-1);
  let chars = new Uint16Array(capacity);
  let costs = new Float64Array(capacity).fill(NaN);
  const root = new Map();

  function grow() {
    capacity *= 2;
    const f = new Int32Array(capacity).fill(-1); f.set(first); first = f;
    const n = new Int32Array(capacity).fill(-1); n.set(sibling); sibling = n;
    const c = new Uint16Array(capacity); c.set(chars); chars = c;
    const v = new Float64Array(capacity).fill(NaN); v.set(costs); costs = v;
  }

  function find(node, c) {
    if (node === 0) {
      const x = root.get(c);
      return x === undefined ? -1 : x;
    }
    for (let x = first[node]; x !== -1; x = sibling[x]) {
      if (chars[x] === c) return x;
    }
    return -1;
  }

  for (const [p, cost] of entries) {
    let node = 0;
    for (let i = 0; i < p.length; i++) {
      const c = p.charCodeAt(i);
      let x = find(node, c);
      if (x < 0) {
        if (count === capacity) grow();
        x = count++;
        chars[x] = c;
        if (node === 0) root.set(c, x);
        else {
          sibling[x] = first[node];
          first[node] = x;
        }
      }
      node = x;
    }
    costs[node] = cost;
  }
  return { find, costs };
}

function load() {
  if (compiled) return compiled;
  const d = require('./microscopePackerV3Data.js');
  const reserved = new Set(d.reserved);
  const dictionaries = {};

  for (const [name, dict] of Object.entries(d.dictionaries)) {
    const decode = new Map();
    const phraseTrie = { children: new Map(), id: -1 };
    const entries = [];

    function addCode(code, value) {
      if (!code) throw new Error('Empty Microscope v3 code');
      let node = decode;
      for (const ch of code) {
        if (node.has(null)) throw new Error('Microscope v3 codes are not prefix-free');
        if (!node.has(ch)) node.set(ch, new Map());
        node = node.get(ch);
      }
      if (node.size) throw new Error('Microscope v3 codes are not prefix-free');
      node.set(null, value);
    }

    const stateless = Boolean(dict.stateless);
    const dictEscape = dict.escape || d.escape;
    const dictReserved = dict.reserved ? new Set(dict.reserved) : reserved;
    addCode(dictEscape, { type: 'escape' });
    if (!stateless) {
      d.cache.forEach((c, i) => addCode(c, { type: 'cache', index: i }));
      d.refs.forEach((c, i) => addCode(c, { type: 'ref', length: d.refLengths[i] }));
      d.extensions.forEach((c, i) => addCode(c, { type: 'extension', index: i }));
      d.longRefs.forEach((c, i) => addCode(c, { type: 'longref', index: i }));
    }

    const operandIndex = new Map(d.operands.map((c, i) => [c, i]));
    const phrases = new Set(dict.phrases);

    dict.phrases.forEach((p, i) => {
      const code = dict.codes[i];
      const cost = dict.costs[i];
      entries.push({ text: p, code, cost });
      addPhrase(phraseTrie, p, i);
    });

    // Extended codes are decoded through their extension opcode and operand.
    const extended = new Map();
    dict.codes.forEach((code, i) => {
      const value = { type: 'text', text: dict.phrases[i] };
      if (i < dict.singleCount) addCode(code, value);
      else extended.set(code, value);
    });

    const warp = stateless ? buildWarpDecoder(decode, dictReserved, new Set(), false,
      HEADER + (d.markers && Object.prototype.hasOwnProperty.call(d.markers, name) ? d.markers[name] : '')) : null;
    dictionaries[name] = { decode, phraseTrie, entries, phrases, operandIndex, extended, stateless, escape: dictEscape, reserved: dictReserved, warp };
  }

  const literalTrie = buildCompactTrie(d.literalCosts);

  compiled = { d, reserved, dictionaries, literalTrie };
  return compiled;
}

function addPhrase(root, p, id) {
  let node = root;
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    let next = node.children.get(c);
    if (!next) { next = { children: new Map(), id: -1 }; node.children.set(c, next); }
    node = next;
  }
  node.id = id;
}


function isLetter(c) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}
function isDigit(c) { return c >= 48 && c <= 57; }
function isHigh(c) { return c >= 0xD800 && c <= 0xDBFF; }
function isLow(c) { return c >= 0xDC00 && c <= 0xDFFF; }

function charLength(s, i) {
  return i + 1 < s.length && isHigh(s.charCodeAt(i)) && isLow(s.charCodeAt(i + 1)) ? 2 : 1;
}
function splitsPair(s, i) {
  return i > 0 && i < s.length && isLow(s.charCodeAt(i)) && isHigh(s.charCodeAt(i - 1));
}

// Back-reference anchors depend only on decoded text; the cache also records encoding operations.
function createState(C, D) {
  const d = C.d;
  const slots = new Array(d.cache.length).fill(null);
  const cache = new Map();
  const cachePrefixes = new Map();
  const starts = [];
  const startIndex = new Map();
  let text = '';
  let nextSlot = 0;
  let cursor = 0;
  let indexed = 0;
  let previous = null;
  let previous2 = null;
  const canonicalCount = d.cacheCanonical === undefined ? slots.length : d.cacheCanonical;
  let operationSlot = canonicalCount;
  let opPending = '';
  let opPrevious = null;

  function removePrefix(s) {
    const k = s.slice(0, 2);
    const a = cachePrefixes.get(k);
    if (a) {
      a.delete(s);
      if (!a.size) cachePrefixes.delete(k);
    }
  }

  function addCache(s) {
    if (!slots.length || s.length < 4 || s.length > 600 || cache.has(s) || D.phrases.has(s)) return;
    if (!canonicalCount) return;
    putCache(s, nextSlot);
    nextSlot = (nextSlot + 1) % canonicalCount;
  }

  function putCache(s, slot) {
    if (slots[slot] !== null) {
      cache.delete(slots[slot]);
      removePrefix(slots[slot]);
    }
    slots[slot] = s;
    cache.set(s, slot);
    const k = s.slice(0, 2);
    let a = cachePrefixes.get(k);
    if (!a) { a = new Set(); cachePrefixes.set(k, a); }
    a.add(s);
  }

  function addOperationCache(s) {
    if (canonicalCount >= slots.length || s.length < 2 || s.length > 600 || cache.has(s) || D.phrases.has(s)) return;
    putCache(s, operationSlot);
    operationSlot++;
    if (operationSlot >= slots.length) operationSlot = canonicalCount;
  }

  function operationRecord(s) {
    if (opPrevious !== null) addOperationCache(opPrevious + s);
    addOperationCache(s);
    opPrevious = s;
  }

  function flushOperations() {
    if (!opPending) return;
    const p = opPending;
    opPending = '';
    for (let i = 0; i < p.length;) {
      let j = i;
      if (p.charCodeAt(j) === 32 && j + 1 < p.length) {
        const c = p.charCodeAt(j + 1);
        if (c !== 32 && c !== 10 && c !== 13 && c !== 9) j++;
      }
      const c = p.charCodeAt(j);
      if (isLetter(c)) {
        while (j < p.length && isLetter(p.charCodeAt(j))) j++;
      } else if (isDigit(c)) {
        while (j < p.length && isDigit(p.charCodeAt(j))) j++;
      } else {
        j += charLength(p, j);
      }
      operationRecord(p.slice(i, j));
      i = j;
    }
  }

  function appendLiteral(s) {
    append(s);
    if (canonicalCount < slots.length) opPending += s;
  }

  function appendCoded(s) {
    append(s);
    if (canonicalCount < slots.length) {
      flushOperations();
      operationRecord(s);
    }
  }

  function unitEnd(i) {
    if (i >= text.length) return -1;
    let j = i;
    let c = text.charCodeAt(j);
    if (c === 32) {
      if (j + 1 >= text.length) return -1;
      const next = text.charCodeAt(j + 1);
      if (next === 32 || next === 10 || next === 13 || next === 9) return j + 1;
      j++;
      c = next;
    }
    if (isLetter(c)) {
      while (j < text.length && isLetter(text.charCodeAt(j))) j++;
      return j < text.length ? j : -1;
    }
    if (isDigit(c)) {
      while (j < text.length && isDigit(text.charCodeAt(j))) j++;
      return j < text.length ? j : -1;
    }
    if (isHigh(c)) {
      if (j + 1 >= text.length) return -1;
      return j + (isLow(text.charCodeAt(j + 1)) ? 2 : 1);
    }
    return j + 1;
  }

  function append(s) {
    const begin = text.length;
    text += s;
    for (let i = begin; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (isLow(c) && i > 0 && isHigh(text.charCodeAt(i - 1))) continue;
      let anchor = i === 0 || c === 32 || c === 10;
      if (!anchor) {
        const p = text.charCodeAt(i - 1);
        anchor = (!isLetter(c) && !isDigit(c)) || (!isLetter(p) && !isDigit(p) && p !== 32);
      }
      if (anchor) starts.push(i);
    }
    while (indexed < starts.length && starts[indexed] + 3 <= text.length) {
      const st = starts[indexed];
      const key = text.slice(st, st + 3);
      let a = startIndex.get(key);
      if (!a) { a = []; startIndex.set(key, a); }
      a.push(indexed);
      indexed++;
    }
    if (canonicalCount) {
      for (;;) {
        const end = unitEnd(cursor);
        if (end < 0) break;
        const unit = text.slice(cursor, end);
        cursor = end;
        addCache(unit);
        if (previous !== null) addCache(previous + unit);
        if (previous2 !== null && previous !== null) addCache(previous2 + previous + unit);
        previous2 = previous;
        previous = unit;
      }
    }
  }

  return {
    slots, cache, cachePrefixes, starts, startIndex, append, appendLiteral, appendCoded,
    get text() { return text; },
    copy(distance, length) {
      const idx = starts.length - 1 - distance;
      if (idx < 0 || distance < 0) fail('invalid back-reference distance');
      const start = starts[idx];
      if (length <= 0 || start + length > text.length) fail('invalid back-reference length');
      return text.slice(start, start + length);
    }
  };
}

function literalCosts(s, resSet) {
  const costs = new Float64Array(s.length);
  for (let i = 0; i < s.length;) {
    const l = charLength(s, i);
    const ch = s.slice(i, i + l);
    let cost = 1;
    if (resSet.has(ch)) cost = 2;
    else if (l === 2) cost = 2;
    else if (ch.charCodeAt(0) >= 128) cost = 1.5;
    costs[i] = cost;
    i += l;
  }
  return costs;
}

function backward(s, C, D, cc) {
  const n = s.length;
  const dp = new Float64Array(n + 1);
  const lens = new Int32Array(n);
  const ids = new Int32Array(n).fill(-1);
  for (let i = n - 1; i >= 0; i--) {
    const l = charLength(s, i);
    let best = cc[i] + dp[i + l];
    let len = l, id = -1;

    let literalNode = 0;
    for (let j = i; j < n; j++) {
      literalNode = C.literalTrie.find(literalNode, s.charCodeAt(j));
      if (literalNode < 0) break;
      const cost = C.literalTrie.costs[literalNode];
      if (!Number.isNaN(cost)) {
        const v = cost + dp[j + 1];
        if (v < best) { best = v; len = j + 1 - i; id = -1; }
      }
    }
    let node = D.phraseTrie;
    for (let j = i; j < n; j++) {
      node = node.children.get(s.charCodeAt(j));
      if (!node) break;
      if (node.id >= 0) {
        const v = D.entries[node.id].cost + dp[j + 1];
        if (v < best) { best = v; len = j + 1 - i; id = node.id; }
      }
    }
    dp[i] = best; lens[i] = len; ids[i] = id;
  }
  return { dp, lens, ids };
}

function encode(s, options = {}) {
  if (typeof s !== 'string') throw new TypeError('pack expects a string');
  if (!s.isWellFormed()) throw new TypeError('pack expects well-formed Unicode text');
  const C = load(), d = C.d;
  const name = options.side || options.direction || d.defaultSide || 'shared';
  if (!Object.prototype.hasOwnProperty.call(C.dictionaries, name)) {
    throw new RangeError('Unknown Microscope v3 dictionary: ' + name);
  }
  const D = C.dictionaries[name];
  const n = s.length;
  const cc = literalCosts(s, D.reserved);
  const { dp, lens, ids } = backward(s, C, D, cc);
  const state = D.stateless ? null : createState(C, D);
  const wire = [];

  for (let i = 0; i < n;) {
    let bestLen = lens[i];
    let bestWire = ids[i] >= 0 ? D.entries[ids[i]].code : null;
    let bestCost = dp[i];

    if (!D.stateless && state.cache.size && i + 2 <= n) {
      const candidates = state.cachePrefixes.get(s.slice(i, i + 2));
      if (candidates) {
        for (const text of candidates) {
          if (s.startsWith(text, i)) {
            const end = i + text.length;
            if (splitsPair(s, end)) continue;
            const v = 1 + dp[end];
            if (v < bestCost - 0.01) {
              bestCost = v; bestLen = text.length;
              bestWire = d.cache[state.cache.get(text)];
            }
          }
        }
      }
    }

    if (!D.stateless && d.refs.length && i + 3 <= n) {
      const arr = state.startIndex.get(s.slice(i, i + 3));
      if (arr) {
        let checked = 0;
        let longest = 0;
        for (let z = arr.length - 1; z >= 0 && checked < 24; z--) {
          const h = arr[z];
          const distance = state.starts.length - 1 - h;
          if (distance >= d.operands.length) break;
          checked++;
          const start = state.starts[h];
          const available = Math.min(state.text.length - start, n - i, d.maxRefLength);
          let match = 0;
          while (match < available && s.charCodeAt(i + match) === state.text.charCodeAt(start + match)) match++;
          if (match <= longest || match < 3) continue;
          const previousLongest = longest;
          longest = match;

          for (let r = 0; r < d.refLengths.length; r++) {
            const len = d.refLengths[r];
            if (len > match) break;
            if (len <= previousLongest) continue;
            const end = i + len;
            if (splitsPair(s, end)) continue;
            const v = 2 + dp[end];
            if (v < bestCost - 0.01) {
              bestCost = v; bestLen = len;
              bestWire = d.refs[r] + d.operands[distance];
            }
          }

          if (d.longRefs.length && match >= 32) {
            const maxLen = Math.min(match, d.operands.length);
            for (let len = maxLen; len > Math.max(31, previousLongest); len--) {
              const end = i + len;
              if (!splitsPair(s, end)) {
                const v = 3 + dp[end];
                if (v < bestCost - 0.01) {
                  bestCost = v; bestLen = len;
                  bestWire = d.longRefs[0] + d.operands[distance] + d.operands[len - 1];
                }
              }
              if (len > 128) len -= 7;
            }
          }
        }
      }
    }

    const text = s.slice(i, i + bestLen);
    if (bestWire !== null) {
      if (state) state.appendCoded(text);
      wire.push({ coded: true, text: bestWire });
    } else {
      if (state) state.appendLiteral(text);
      for (const ch of text) {
        if (D.reserved.has(ch)) wire.push({ coded: true, text: D.escape + ch });
        else wire.push({ coded: false, text: ch });
      }
    }
    i += bestLen;
  }

  // Escape a literal space only when the decoder could interpret that space
  // and the following characters as a space-prefixed code.
  const rendered = wire.map(w => w.text);
  const spaceRoot = D.decode.get(' ');
  for (let j = wire.length - 1; j >= 0; j--) {
    if (!wire[j].coded && wire[j].text === ' ' && j + 1 < wire.length && spaceRoot) {
      let node = spaceRoot;
      let ambiguous = false;
      for (let k = j + 1; k < wire.length && node; k++) {
        for (const ch of rendered[k]) {
          node = node.get(ch);
          if (!node) break;
          if (node.has(null)) { ambiguous = true; break; }
        }
        if (ambiguous) break;
      }
      if (ambiguous) rendered[j] = D.escape + ' ';
    }
  }
  return HEADER + (d.markers ? d.markers[name] : '') + rendered.join('');
}

// Warp-style packing/unpacking (maximum host throughput, no emulator).
// Stateless output decoding: one forward pass over UTF-8 bytes.
let warpIn = new Uint8Array(65536);
let warpInBuffer = Buffer.from(warpIn.buffer);
let warpOut = new Uint8Array(65536);
let warpOutBuffer = Buffer.from(warpOut.buffer);
const warpUtf8Length = new Uint8Array(256);
for (let b = 0; b < 256; b++) {
  warpUtf8Length[b] = b < 0x80 ? 1 : b < 0xE0 ? 2 : b < 0xF0 ? 3 : 4;
}

function buildWarpCharSet(chars) {
  const bmp = new Uint8Array(65536);
  const astral = [];
  const leads = new Uint8Array(256);
  for (const ch of chars) {
    const cp = ch.codePointAt(0);
    leads[Buffer.from(ch, 'utf8')[0]] = 1;
    if (cp <= 0xFFFF) bmp[cp] = 1;
    else astral.push(cp);
  }
  astral.sort((a, b) => a - b);
  return { bmp, astral: Int32Array.from(astral), leads };
}

function warpHasChar(S, src, p) {
  const b0 = src[p];
  if (S.leads[b0] === 0) return 0;
  let cp = b0;
  if (b0 >= 0xF0) {
    cp = ((b0 & 7) << 18) | ((src[p + 1] & 63) << 12) | ((src[p + 2] & 63) << 6) | (src[p + 3] & 63);
    let lo = 0, hi = S.astral.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = S.astral[mid];
      if (v === cp) return 1;
      if (v < cp) lo = mid + 1; else hi = mid - 1;
    }
    return 0;
  }
  if (b0 >= 0xE0) cp = ((b0 & 15) << 12) | ((src[p + 1] & 63) << 6) | (src[p + 2] & 63);
  else if (b0 >= 0x80) cp = ((b0 & 31) << 6) | (src[p + 1] & 63);
  return S.bmp[cp];
}

function buildWarpDecoder(trie, reserved, spaceStarts, strict, prefix) {
  // Node 0 means no transition. Root transitions are stored separately.
  const nodes = [{ children: new Map(), term: -1 }];
  const poolParts = [];
  const offsets = [];
  const lengths = [];
  let poolSize = 0, maxStep = 4;

  function walk(source, index) {
    if (source.has(null)) {
      const value = source.get(null);
      if (value.type === 'escape' || value.escape) nodes[index].term = -2;
      else if (value.type === 'text' || typeof value.text === 'string') {
        const bytes = Buffer.from(value.text, 'utf8');
        nodes[index].term = offsets.length;
        offsets.push(poolSize);
        lengths.push(bytes.length);
        poolParts.push(bytes);
        poolSize += bytes.length;
        if (bytes.length > maxStep) maxStep = bytes.length;
      } else throw new Error('Unknown stateless Microscope operation');
    }
    for (const [ch, child] of source) {
      if (ch === null) continue;
      let at = index;
      const bytes = Buffer.from(ch, 'utf8');
      for (let k = 0; k < bytes.length; k++) {
        const b = bytes[k];
        let next = nodes[at].children.get(b);
        if (next === undefined) {
          next = nodes.length;
          nodes.push({ children: new Map(), term: -1 });
          nodes[at].children.set(b, next);
        }
        at = next;
      }
      walk(child, at);
    }
  }
  walk(trie, 0);

  const root = new Int32Array(256);
  for (const [b, next] of nodes[0].children) root[b] = next;
  const term = new Int32Array(nodes.length);
  const base = new Int32Array(nodes.length);
  const min = new Uint8Array(nodes.length);
  const range = new Int32Array(nodes.length);
  let tableSize = 0;
  for (let n = 0; n < nodes.length; n++) {
    term[n] = nodes[n].term;
    if (n === 0 || nodes[n].children.size === 0) continue;
    let lo = 255, hi = 0;
    for (const b of nodes[n].children.keys()) {
      if (b < lo) lo = b;
      if (b > hi) hi = b;
    }
    base[n] = tableSize;
    min[n] = lo;
    range[n] = hi - lo + 1;
    tableSize += hi - lo + 1;
  }
  const trans = new Int32Array(tableSize);
  for (let n = 1; n < nodes.length; n++) {
    for (const [b, next] of nodes[n].children) trans[base[n] + b - min[n]] = next;
  }
  const pairs = new Int32Array(65536);
  for (let b = 0; b < 256; b++) {
    const first = root[b];
    if (first === 0 || term[first] !== -1) continue;
    for (const [c, next] of nodes[first].children) pairs[(b << 8) | c] = next;
  }
  const pool = new Uint8Array(poolSize);
  let off = 0;
  for (const part of poolParts) { pool.set(part, off); off += part.length; }
  const reservedSet = buildWarpCharSet(reserved);
  const spaces = buildWarpCharSet(spaceStarts);
  const active = new Uint8Array(256);
  for (let b = 0; b < 256; b++) {
    if (strict) active[b] = reservedSet.leads[b];
    else active[b] = root[b] !== 0 || reservedSet.leads[b] !== 0 ? 1 : 0;
  }
  if (strict && spaceStarts.size) active[32] = 1;
  let precheck = 0;
  if (strict) {
    for (const ch of trie.keys()) {
      if (ch === null) continue;
      if (!reserved.has(ch)) {
        if (ch !== ' ' || trie.get(ch).has(null)) precheck = 1;
      }
    }
  }
  return {
    root, pairs, term, base, min, range, trans, pool,
    offsets: Int32Array.from(offsets), lengths: Int32Array.from(lengths),
    reserved: reservedSet, spaces, active,
    strict: strict ? 1 : 0, precheck, maxStep,
    prefixBytes: Buffer.byteLength(prefix, 'utf8')
  };
}

function growWarpInput(needed) {
  let size = warpIn.length * 2;
  while (size < needed) size *= 2;
  warpIn = new Uint8Array(size);
  warpInBuffer = Buffer.from(warpIn.buffer);
}

function growWarpOutput(needed, used) {
  let size = warpOut.length * 2;
  while (size < needed) size *= 2;
  const next = new Uint8Array(size);
  for (let k = 0; k < used; k++) next[k] = warpOut[k];
  warpOut = next;
  warpOutBuffer = Buffer.from(next.buffer);
  return next;
}

function warpDecode(W, packed) {
  if (packed.length * 3 > warpIn.length) {
    const needed = Buffer.byteLength(packed, 'utf8');
    if (needed > warpIn.length) growWarpInput(needed);
  }
  const n = warpInBuffer.write(packed, 0, warpIn.length, 'utf8') | 0;
  const src = warpIn;
  let out = warpOut;
  const root = W.root, pairs = W.pairs, term = W.term, base = W.base, min = W.min, range = W.range;
  const trans = W.trans, pool = W.pool, offsets = W.offsets, lengths = W.lengths;
  const active = W.active, reserved = W.reserved, spaces = W.spaces;
  const strict = W.strict | 0, precheck = W.precheck | 0, maxStep = W.maxStep | 0;
  const spaceLeads = W.spaces.leads, spaceReserved = W.reserved.bmp[32] | 0;
  let p = W.prefixBytes | 0;
  let o = 0;

  while (p < n) {
    if (o + maxStep > out.length) out = growWarpOutput(o + maxStep, o);
    const b = src[p];

    if (active[b] === 0 || (strict !== 0 && b === 32 && spaceReserved === 0 &&
        (p + 1 >= n || spaceLeads[src[p + 1]] === 0))) {
      out[o++] = b;
      p++;
      const limit = out.length;
      while (p < n && o < limit) {
        const c = src[p];
        if (active[c] !== 0) {
          if (strict === 0 || c !== 32 || spaceReserved !== 0) break;
          if (p + 1 < n && spaceLeads[src[p + 1]] !== 0) break;
        }
        out[o++] = c;
        p++;
      }
      continue;
    }

    let node = root[b];
    if (precheck !== 0) {
      let start = warpHasChar(reserved, src, p);
      if (b === 32 && p + 1 < n && warpHasChar(spaces, src, p + 1) !== 0) start = 1;
      if (start === 0) {
        const len = warpUtf8Length[b];
        for (let k = 0; k < len; k++) out[o++] = src[p++];
        continue;
      }
    }
    let q = p + 1;
    let t = -1;
    if (node !== 0) {
      t = term[node];
      if (t === -1 && q < n) {
        node = pairs[(b << 8) | src[q]];
        if (node !== 0) {
          q++;
          t = term[node];
        }
      }
      while (node !== 0 && t === -1 && q < n) {
        const x = src[q] - min[node];
        if (x < 0 || x >= range[node]) { node = 0; break; }
        node = trans[base[node] + x];
        if (node === 0) break;
        q++;
        t = term[node];
      }
    }

    if (t === -1) {
      if (strict !== 0) {
        let start = warpHasChar(reserved, src, p);
        if (b === 32 && p + 1 < n && warpHasChar(spaces, src, p + 1) !== 0) start = 1;
        if (start !== 0) {
          if (node === 0) fail('invalid or truncated output code');
          fail('truncated output code');
        }
      } else if (warpHasChar(reserved, src, p) !== 0) fail('invalid or truncated code');
      const len = warpUtf8Length[b];
      for (let k = 0; k < len; k++) out[o++] = src[p++];
      continue;
    }

    p = q;
    if (t === -2) {
      if (p >= n) fail('truncated escape');
      const len = warpUtf8Length[src[p]];
      for (let k = 0; k < len; k++) out[o++] = src[p++];
      continue;
    }

    const off = offsets[t];
    const len = lengths[t];
    for (let k = 0; k < len; k++) out[o++] = pool[off + k];
  }
  return warpOutBuffer.toString('utf8', 0, o);
}

load();

function decode(packed) {
  const C = load(), d = C.d;
  if (typeof packed !== 'string') throw new TypeError('unpack expects a string');
  if (!packed.startsWith(HEADER)) fail('missing v3 header');

  let i = HEADER.length;
  let name = d.defaultSide || 'shared';
  if (d.markers) {
    const found = Object.entries(d.markers).find(([, marker]) => marker && packed.startsWith(marker, i));
    if (found) {
      name = found[0];
      i += found[1].length;
    } else {
      const empty = Object.entries(d.markers).find(([, marker]) => marker === '');
      if (!empty) fail('missing dictionary marker');
      name = empty[0];
    }
  }
  const D = C.dictionaries[name];
  if (!D) fail('unknown dictionary');
  // UTF-8 cannot represent unpaired surrogates. Preserve the previous behavior
  // for such ill-formed JavaScript strings, which the encoder never produces.
  if (D.stateless && packed.isWellFormed()) return warpDecode(D.warp, packed);
  const state = D.stateless ? null : createState(C, D);
  const statelessOut = D.stateless ? [] : null;

  function readCode(at) {
    let node = D.decode;
    let j = at;
    while (j < packed.length) {
      const ch = String.fromCodePoint(packed.codePointAt(j));
      node = node.get(ch);
      if (!node) return null;
      j += ch.length;
      if (node.has(null)) return { value: node.get(null), end: j };
    }
    return null;
  }

  function readOperand(at) {
    const o = readCode(at);
    if (!o) fail('truncated or invalid operand');
    const code = packed.slice(at, o.end);
    const idx = D.operandIndex.get(code);
    if (idx === undefined) fail('invalid operand');
    return { index: idx, end: o.end };
  }

  while (i < packed.length) {
    const found = readCode(i);
    if (!found) {
      const ch = String.fromCodePoint(packed.codePointAt(i));
      if (D.reserved.has(ch)) fail('invalid or truncated code');
      if (state) state.appendLiteral(ch); else statelessOut.push(ch);
      i += ch.length;
      continue;
    }
    const v = found.value;
    i = found.end;
    if (v.type === 'escape') {
      if (i >= packed.length) fail('truncated escape');
      const ch = String.fromCodePoint(packed.codePointAt(i));
      i += ch.length;
      if (state) state.appendLiteral(ch); else statelessOut.push(ch);
      continue;
    }

    let text;
    if (v.type === 'text') text = v.text;
    else if (v.type === 'cache') {
      text = state.slots[v.index];
      if (text === null) fail('invalid cache reference');
    } else if (v.type === 'extension') {
      const o = readOperand(i);
      i = o.end;
      const ext = D.extended.get(d.extensions[v.index] + d.operands[o.index]);
      if (!ext) fail('invalid extended dictionary code');
      text = ext.text;
    } else if (v.type === 'ref') {
      const o = readOperand(i);
      i = o.end;
      text = state.copy(o.index, v.length);
    } else if (v.type === 'longref') {
      const o = readOperand(i);
      const l = readOperand(o.end);
      i = l.end;
      text = state.copy(o.index, l.index + 1);
    } else fail('unknown operation');
    if (state) state.appendCoded(text); else statelessOut.push(text);
  }
  return state ? state.text : statelessOut.join('');
}

module.exports = { HEADER, encode, decode };
Object.defineProperty(module.exports, 'warp', {
  value: { buildWarpDecoder, warpDecode }, enumerable: false
});
