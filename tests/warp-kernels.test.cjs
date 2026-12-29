'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DeltaContext = require('../retort/deltaContext');
const MemorySemantic = require('../retort/memorySemantic');
const MicroscopeAssembly = require('../retort/microscopeAssembly');
const RamkvWarehouse = require('../retort/ramkvWarehouse');
const CampaignMemory = require('../assets/campaignMemory');

test('deltaContext: prefix cache handles alternating prefixes and strips duplicate static blocks', () => {
  const paraA = 'A'.repeat(140) + ' static rule alpha.';
  const paraB = 'B'.repeat(140) + ' static rule beta.';
  const sys1 = paraA + '\n\n' + paraB;
  const sys2 = paraB + '\n\n' + 'C'.repeat(150);

  const h1a = DeltaContext.computePrefixHash([{ role: 'system', content: sys1 }]);
  const h2 = DeltaContext.computePrefixHash([{ role: 'system', content: sys2 }]);
  const h1b = DeltaContext.computePrefixHash([{ role: 'system', content: sys1 }]);
  assert.equal(h1a, h1b);
  assert.notEqual(h1a, h2);

  const res = DeltaContext.applyDeltaAppend([
    { role: 'system', content: sys1 },
    { role: 'user', content: paraA + '\n\nActual player turn.' },
    { role: 'user', content: paraB },
    { role: 'assistant', content: 'Normal narration without duplicates.' },
  ], { recentTurns: 4, assemblyInjection: false });

  assert.equal(res.stats.prefixHash, h1a);
  assert.equal(res.stats.dedupedBlocks, 2);
  assert.equal(res.messages.length, 3);
  assert.equal(res.messages[1].content, 'Actual player turn.');
  assert.equal(res.messages[2].content, 'Normal narration without duplicates.');
});

test('memorySemantic: Float32Array dot384, normalizeVector384, readVector384, and passages edge cases', () => {
  const rawA = new Array(384).fill(0).map((_, i) => Math.sin(i + 1));
  const rawB = new Array(384).fill(0).map((_, i) => Math.cos(i + 1));
  const nA = MemorySemantic.normalizeVector384(rawA);
  const nB = MemorySemantic.normalizeVector384(rawB);
  assert.ok(nA instanceof Float32Array && nA.length === 384);
  assert.ok(Math.abs(MemorySemantic.dot384(nA, nA) - 1) < 1e-5);

  const expectedDot = Array.from(nA).reduce((s, v, i) => s + v * nB[i], 0);
  assert.ok(Math.abs(MemorySemantic.dot384(nA, nB) - expectedDot) < 1e-6);

  // Round-trip via little-endian Buffer
  const buf = Buffer.alloc(384 * 4);
  for (let i = 0; i < 384; i++) buf.writeFloatLE(nA[i], i * 4);
  const decoded = MemorySemantic.readVector384(buf);
  assert.ok(decoded instanceof Float32Array);
  assert.ok(Math.abs(MemorySemantic.dot384(decoded, nA) - 1) < 1e-5);

  // Reject non-finite values
  const bad = rawA.slice();
  bad[17] = NaN;
  assert.equal(MemorySemantic.normalizeVector384(bad), null);

  // Passages edge cases: quotes, ellipsis, newlines, punctuation-only
  const p1 = MemorySemantic.passages({ roomName: 'Hall', speaker: 'Mira', text: 'Wait... "Are you sure?"\nYes!' });
  assert.deepEqual(p1, ['Hall\nMira\nWait... "Are you sure?" Yes!']);
  const p2 = MemorySemantic.passages({ roomName: '', speaker: '', text: '...' });
  assert.deepEqual(p2, ['...']);
});

test('microscopeAssembly: cleanField, parseConsoleField, and lexicalFallbackScore exactness', () => {
  assert.equal(MicroscopeAssembly.cleanField('  hello | world\n\t  again  ', 220), 'hello / world again');
  assert.equal(MicroscopeAssembly.cleanField('   ', 220), '-');
  assert.equal(MicroscopeAssembly.cleanField('abcdefghij', 7), 'abcd...');
  assert.equal(MicroscopeAssembly.cleanField('abc   defghij', 7), 'abc...');

  const consoleText = 'Turns: 42\nRoom Name: Obsidian Vault\nCoordinates: X: 1, Y: 2, Z: 3\nBiome: crypt';
  assert.equal(MicroscopeAssembly.parseConsoleField(consoleText, 'Turns'), '42');
  assert.equal(MicroscopeAssembly.parseConsoleField(consoleText, 'Room Name'), 'Obsidian Vault');
  assert.equal(MicroscopeAssembly.parseConsoleField(consoleText, 'Missing'), '');

  // Exact match against Set-based Jaccard/cosine formula
  const q = 'Silver-Lantern passphrase in Moonwell Shrine';
  const t = 'Mira swore the silver-lantern passphrase by the moonwell!';
  const s = MicroscopeAssembly.lexicalFallbackScore(q, t);
  // q tokens (>=3): silver-lantern, passphrase, moonwell, shrine (4)
  // t tokens (>=3): mira, swore, the, silver-lantern, passphrase, moonwell (6) -> 3 hits
  assert.ok(Math.abs(s - (3 / Math.sqrt(4 * 6))) < 1e-12);
  assert.equal(MicroscopeAssembly.lexicalFallbackScore('a b', t), 0);
});

test('ramkvWarehouse: dedupeSortBlocks bitset handles duplicates, invalid values, and overflow >= 65536', () => {
  assert.deepEqual(RamkvWarehouse.dedupeSortBlocks([10, 2, -1, 10, 1.5, 0, 2, 70000, 65536, 70000]), [0, 2, 10, 65536, 70000]);
  assert.deepEqual(RamkvWarehouse.dedupeSortBlocks([]), []);
  assert.deepEqual(RamkvWarehouse.tokenSpanToBlocks(0, 128), [0, 1]);
  assert.deepEqual(RamkvWarehouse.tokenSpanToBlocks(64, 65), [1]);
});

test('assets/campaignMemory: ASCII fast path + Unicode fallback + surrogate hash exactness', () => {
  const idx = CampaignMemory.createIndex('run-u', []);
  idx.add({
    id: 'u1',
    runId: 'run-u',
    roomKey: '0,0,0',
    roomName: 'Café Crypt',
    turn: 1,
    at: 100,
    kind: 'dialogue',
    authority: 'statement',
    source: 'turn-dialogue',
    speaker: 'Élodie',
    actors: ['Élodie'],
    witnesses: ['Élodie', 'Traveler'],
    text: 'Élodie promised to guard the résumé and silver keys.',
  });
  const hits = idx.search('Elodie promise resume key', { roomKey: '0,0,0', actors: ['Élodie'], turn: 2 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'u1');

  // Verify surrogate pair hash matches for..of charCodeAt(0)
  const str = 'lantern 🏮 seal';
  let expected = 2166136261;
  for (const ch of str) expected = Math.imul(expected ^ ch.charCodeAt(0), 16777619);
  assert.equal(CampaignMemory.hash(str), (expected >>> 0).toString(16));
});
