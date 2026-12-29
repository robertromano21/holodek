'use strict';

// Tokenizer-aligned, lossless Microscope packing.
// Each dictionary code is a single token shared by the supported model tokenizers.
// The stream combines a static phrase dictionary, a dynamic phrase cache, and
// references to previously decoded operations.

const HEADER = '~MP2';
let compiled = null;

const UNIT = / ?[A-Za-z]+(?:'[A-Za-z]+)?| ?[0-9]+| ?[^A-Za-z0-9\s]|\s+|./gsu;

function fail(message) {
  throw new Error('Invalid packed Microscope Assembly: ' + message);
}

function load() {
  if (compiled) return compiled;
  const d = require('./microscopePackerV2Data.js');
  const encodeMap = new Map();
  const decodeTrie = new Map();
  const phraseTrie = new Map();
  const reserved = new Set();

  function addCode(code, value) {
    if (!code) throw new Error('Empty Microscope v2 code');
    let node = decodeTrie;
    for (let i = 0; i < code.length; i++) {
      const c = code.charCodeAt(i);
      if (node.has(-1)) throw new Error('Microscope v2 codes are not prefix-free');
      let next = node.get(c);
      if (!next) { next = new Map(); node.set(c, next); }
      node = next;
      if (c >= 128) reserved.add(code[i]);
    }
    if (node.size) throw new Error('Microscope v2 codes are not prefix-free');
    node.set(-1, value);
  }

  addCode(d.escape, { type: 'escape' });
  d.cache.forEach((c, i) => addCode(c, { type: 'cache', index: i }));
  d.refs.forEach((c, i) => addCode(c, { type: 'ref', count: i + 3 }));
  const operands = d.operands;
  const operandIndex = new Map(operands.map((c, i) => [c, i]));
  d.phrases.forEach((p, i) => {
    const code = d.codes[i];
    encodeMap.set(p, code);
    addCode(code, { type: 'text', text: p, code });
    let node = phraseTrie;
    for (let j = 0; j < p.length; j++) {
      const c = p.charCodeAt(j);
      let next = node.get(c);
      if (!next) { next = new Map(); node.set(c, next); }
      node = next;
    }
    node.set(-1, p);
  });

  compiled = {
    d, encodeMap, decodeTrie, phraseTrie, reserved,
    operands, operandIndex,
    literalCosts: new Map(d.literalCosts)
  };
  return compiled;
}

function segment(s, C) {
  const n = s.length;
  const dp = new Float64Array(n + 1);
  const lens = new Int32Array(n);
  const vals = new Array(n);
  const litLen = new Int32Array(n);
  const litCost = new Float64Array(n);

  UNIT.lastIndex = 0;
  let m;
  while ((m = UNIT.exec(s))) {
    const u = m[0];
    let c = C.literalCosts.get(u);
    if (c === undefined) {
      c = 0;
      for (const ch of u) c += C.reserved.has(ch) ? 2 : (/[A-Za-z ]/.test(ch) ? 0.28 : 1);
      c = Math.max(1, c);
    }
    litLen[m.index] = u.length;
    litCost[m.index] = c;
  }

  for (let i = n - 1; i >= 0; i--) {
    let best = (C.reserved.has(s[i]) ? 2 : 1.05) + dp[i + 1];
    let len = 1, val = null;
    if (litLen[i]) {
      const v = litCost[i] + dp[i + litLen[i]];
      if (v < best) { best = v; len = litLen[i]; }
    }
    let node = C.phraseTrie;
    for (let j = i; j < n; j++) {
      node = node.get(s.charCodeAt(j));
      if (!node) break;
      const p = node.get(-1);
      if (p !== undefined) {
        const v = 1 + dp[j + 1];
        if (v < best) { best = v; len = j + 1 - i; val = p; }
      }
    }
    dp[i] = best; lens[i] = len; vals[i] = val;
  }

  const pieces = [];
  let literal = '';
  function flush() {
    if (!literal) return;
    UNIT.lastIndex = 0;
    let x;
    while ((x = UNIT.exec(literal))) pieces.push(x[0]);
    literal = '';
  }
  for (let i = 0; i < n; i += lens[i]) {
    if (vals[i] !== null) { flush(); pieces.push(vals[i]); }
    else literal += s.slice(i, i + lens[i]);
  }
  flush();
  return pieces;
}

function splitLiteral(text) {
  const out = [];
  UNIT.lastIndex = 0;
  let m;
  while ((m = UNIT.exec(text))) out.push(m[0]);
  return out;
}

function createState(C, onOperation) {
  const slots = new Array(C.d.cache.length).fill(null);
  const cache = new Map();
  const history = [];
  let nextSlot = 0;
  let prev = null;
  let pending = '';
  let pendingStart = 0;
  let offset = 0;

  function add(text) {
    if (!slots.length || text.length < 2 || cache.has(text) || C.encodeMap.has(text)) return;
    const slot = nextSlot;
    nextSlot = (nextSlot + 1) % slots.length;
    if (slots[slot] !== null) cache.delete(slots[slot]);
    slots[slot] = text;
    cache.set(text, slot);
  }

  function record(text, start) {
    history.push({ text, start });
    if (onOperation) onOperation(history.length - 1, start);
    if (prev !== null) add(prev + text);
    add(text);
    prev = text;
  }

  function flush() {
    if (!pending) return;
    let start = pendingStart;
    for (const unit of splitLiteral(pending)) {
      record(unit, start);
      start += unit.length;
    }
    pending = '';
  }

  return {
    slots, cache, history, flush,
    literal(text) {
      if (!pending) pendingStart = offset;
      pending += text;
      offset += text.length;
    },
    coded(text) {
      flush();
      record(text, offset);
      offset += text.length;
    },
    reference(count, distance) {
      const index = history.length - 1 - distance;
      if (index < 0 || index + count > history.length) fail('invalid back-reference');
      let text = '';
      for (let i = index; i < index + count; i++) text += history[i].text;
      return text;
    }
  };
}

function encode(s) {
  const C = load();
  const ps = segment(s, C);
  const offsets = new Int32Array(ps.length + 1);
  for (let i = 0; i < ps.length; i++) offsets[i + 1] = offsets[i] + ps[i].length;

  const index = new Map();
  const state = createState(C, (h, start) => {
    if (start + 3 <= s.length) {
      const key = s.slice(start, start + 3);
      let arr = index.get(key);
      if (!arr) { arr = []; index.set(key, arr); }
      arr.push(h);
    }
  });

  const wire = [];
  const costs = ps.map(p => C.encodeMap.has(p) ? 1 : Math.max(1, Math.ceil(p.length / 4)));

  for (let i = 0; i < ps.length;) {
    const pos = offsets[i];
    let bestN = 1, bestWire = null, bestSave = 0;

    if (state.cache.size) {
      let text = ps[i];
      let cost = costs[i];
      for (let n = 1; n <= 24 && i + n <= ps.length; n++) {
        if (n > 1) { text += ps[i + n - 1]; cost += costs[i + n - 1]; }
        const slot = state.cache.get(text);
        if (slot !== undefined && cost - 1 > bestSave) {
          bestSave = cost - 1;
          bestN = n;
          bestWire = C.d.cache[slot];
        }
        if (text.length > 500) break;
      }
    }

    if (pos + 3 <= s.length) {
      const arr = index.get(s.slice(pos, pos + 3));
      if (arr) {
        let checked = 0;
        for (let z = arr.length - 1; z >= 0 && checked < 30; z--, checked++) {
          const h = arr[z];
          const distance = state.history.length - 1 - h;
          if (distance >= C.operands.length) break;

          // A reference copies whole previously decoded operations.
          let copied = 0;
          let n = 0, cost = 0;
          for (let count = 1; count <= C.d.refs.length + 2 && h + count - 1 < state.history.length; count++) {
            const part = state.history[h + count - 1].text;
            if (!s.startsWith(part, pos + copied)) break;
            copied += part.length;
            while (i + n < ps.length && offsets[i + n + 1] - pos <= copied) {
              cost += costs[i + n];
              n++;
            }
            if (count >= 3 && offsets[i + n] - pos === copied && cost - 2 > bestSave) {
              bestSave = cost - 2;
              bestN = n;
              bestWire = C.d.refs[count - 3] + C.operands[distance];
            }
          }
        }
      }
    }

    const text = s.slice(pos, offsets[i + bestN]);
    if (bestWire !== null) {
      wire.push([1, bestWire]);
      state.coded(text);
    } else if (C.encodeMap.has(text)) {
      wire.push([1, C.encodeMap.get(text)]);
      state.coded(text);
    } else {
      state.literal(text);
      for (const ch of text) wire.push([0, C.reserved.has(ch) ? C.d.escape + ch : ch]);
    }
    i += bestN;
  }
  state.flush();

  // Work backwards because escaping one literal space can make the preceding
  // literal space ambiguous as well.
  const rendered = new Array(wire.length);
  for (let j = wire.length - 1; j >= 0; j--) {
    const [type, w] = wire[j];
    if (!type && w === ' ' && j + 1 < wire.length && rendered[j + 1].charCodeAt(0) >= 128) {
      rendered[j] = C.d.escape + ' ';
    } else rendered[j] = w;
  }
  return HEADER + rendered.join('');
}

function decode(packed) {
  const C = load();
  if (typeof packed !== 'string') throw new TypeError('unpack expects a string');
  if (!packed.startsWith(HEADER)) fail('missing v2 header');

  const out = [];
  const state = createState(C, null);

  function readCode(i) {
    let node = C.decodeTrie;
    for (let j = i; j < packed.length; j++) {
      node = node.get(packed.charCodeAt(j));
      if (!node) return null;
      const value = node.get(-1);
      if (value !== undefined) return { value, end: j + 1 };
    }
    return null;
  }

  for (let i = HEADER.length; i < packed.length;) {
    const found = readCode(i);
    if (!found) {
      const cp = packed.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      if (C.reserved.has(ch)) fail('invalid or truncated v2 code');
      out.push(ch);
      state.literal(ch);
      i += ch.length;
      continue;
    }
    i = found.end;
    const v = found.value;
    if (v.type === 'escape') {
      if (i >= packed.length) fail('truncated escape');
      const ch = String.fromCodePoint(packed.codePointAt(i));
      i += ch.length;
      out.push(ch);
      state.literal(ch);
      continue;
    }

    // Resolve references against the state before the preceding literal run is committed,
    // matching the encoder's decision point.
    let text;
    if (v.type === 'text') text = v.text;
    else if (v.type === 'cache') {
      text = state.slots[v.index];
      if (text === null) fail('invalid cache reference');
    } else if (v.type === 'ref') {
      const operand = readCode(i);
      if (!operand) fail('truncated or invalid back-reference');
      const code = packed.slice(i, operand.end);
      const distance = C.operandIndex.get(code);
      if (distance === undefined) fail('invalid back-reference distance');
      i = operand.end;
      text = state.reference(v.count, distance);
    }
    out.push(text);
    state.coded(text);
  }
  state.flush();
  return out.join('');
}

module.exports = { HEADER, encode, decode };
