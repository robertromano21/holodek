'use strict';
// Accepted structured results are stored as ~MP3. The plain shadow is retained
// only for MiniLM retrieval and for callers that need the original game data.
const { createHash } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const GENERATED = Symbol.for('holodek.generatedHistory');
const contracts = new AsyncLocalStorage();
const entries = new Map();
const conversations = new WeakMap();
const MAX_ENTRIES = 256;
const MAX_CHARS = 8 * 1024 * 1024;
let chars = 0;

const keyOf = text => createHash('sha256').update(text).digest('hex');
const sizeOf = entry => entry.packed.length + entry.plain.length;

function isMP3(profile) {
  return !!profile && (profile.microscopeVersion === 3 ||
    ['qwen3.5-4b-mp3', 'qwen3.5-4b-mp3-struct', 'dory2.0-4b-mp3', 'dory2.0-4b-mp3-struct'].includes(profile.id));
}

function pack(text, side = 'output') {
  const Packer = require('./microscopePacker');
  const packed = Packer.packV3(text, { side }).packed;
  if (Packer.unpack(packed) !== text) throw new Error('The accepted structured result did not round-trip losslessly as ~MP3.');
  return packed;
}

function store(value, { component = null, model = null, conversation = null } = {}) {
  const plain = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof plain !== 'string') throw new TypeError('An accepted structured result is required for ~MP3 storage.');
  const key = keyOf(plain);
  let entry = entries.get(key);
  if (entry) {
    entries.delete(key);
    entries.set(key, entry);
  } else {
    entry = Object.freeze({ id: 'structured:' + key, component, model, kind: 'structured-result',
      packed: pack(plain, 'output'), plain });
    entries.set(key, entry);
    chars += sizeOf(entry);
    while (entries.size > 1 && (entries.size > MAX_ENTRIES || chars > MAX_CHARS)) {
      const oldest = entries.keys().next().value;
      chars -= sizeOf(entries.get(oldest));
      entries.delete(oldest);
    }
  }
  if (conversation && (typeof conversation === 'object' || typeof conversation === 'function')) {
    const list = conversations.get(conversation) || [];
    if (!list.includes(entry)) list.push(entry);
    conversations.set(conversation, list);
  }
  return entry;
}

function lookup(text) {
  if (typeof text !== 'string' || !text || !entries.size) return null;
  return entries.get(keyOf(text)) || null;
}

function packedFor(text, side = 'output') {
  const entry = lookup(text);
  if (!entry) return null;
  return side === 'output' ? entry.packed : null;
}

// Return records compatible with memorySemantic: text is packed, and the
// retrieval shadow is the original plain text.
function records(conversation = null) {
  const list = conversation ? (conversations.get(conversation) || []) : [...entries.values()];
  return list.map(entry => ({ id: entry.id, component: entry.component, model: entry.model,
    kind: entry.kind, text: entry.packed, plainText: entry.plain }));
}

async function rank(query, { conversation = null, semantic = require('./memorySemantic') } = {}) {
  return semantic.rank(query, records(conversation));
}

module.exports = { GENERATED, contracts, isMP3, pack, store, lookup, packedFor, records, rank };
