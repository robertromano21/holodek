'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const P = require('../retort/microscopePacker');
const D = require('../retort/microscopePackerV2Data.js');

const campaign = [
  '@V 1',
  '@H task=queued-dialogue turn=5 pc=- room=Ruined Temple Entrance at=0,0,0 biome=-',
  '@R Ruined Temple Entrance | visited=3 | dest=Throne Room',
  '@N Benedict | job=Archivist | side=Neutral',
  '@Q The party takes a moment to gather their thoughts and strategize.',
  '@E t=5 player-input Benedict: Ask the party who they were when they were alive.',
  '@E t=6 dialogue Benedict: The party takes a moment to gather their thoughts and strategize.',
  '@P '
].join('\n');

test('v2 packs and unpacks campaign blocks, JSON, Unicode, and reserved headers exactly', () => {
  const samples = [
    '', ' ', '\n', 'a', campaign, campaign.repeat(3),
    JSON.stringify({ speaker: 'Evara Liltglass', lines: ['The spring tide has returned.', 'The spring tide has returned.'] }),
    '~MPW', '~MPR', '~MP2', '~MP2 literal text',
    'emoji 😀😀 and combining e\u0301\r\n\t',
    'unpaired \ud800 surrogate \udc00',
    'a'.repeat(5000),
    D.escape + D.cache[0] + D.refs[0],
    ' ' + D.codes[0] + '  ' + D.codes[D.codes.length - 1]
  ];
  for (const s of samples) {
    const r = P.pack(s, { version: 2 });
    assert(r.packed.startsWith(P.HEADER_V2));
    assert.equal(P.unpack(r.packed), s);
    assert.deepEqual(Buffer.from(P.unpack(r.packed)), Buffer.from(s));
    assert.equal(P.packV2(s).packed, r.packed);
  }
});

test('v2 round-trips deterministic arbitrary strings containing dictionary symbols', () => {
  let seed = 1234567;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const alphabet = [' ', '  ', '\n', 'a', 'the ', '"', ',', '~', '😀', D.escape, ...D.codes.slice(0, 30), ...D.codes.slice(-30)];
  for (let n = 0; n < 300; n++) {
    let s = '';
    const len = Math.floor(random() * 80);
    for (let i = 0; i < len; i++) s += alphabet[Math.floor(random() * alphabet.length)];
    assert.equal(P.unpack(P.packV2(s).packed), s);
  }
});

test('legacy default packing and legacy unpacking remain unchanged', () => {
  const legacy = P.pack(campaign).packed;
  assert(legacy.startsWith('~MPW'));
  assert.equal(P.pack(campaign, { version: 1 }).packed, legacy);
  assert.equal(P.unpack(legacy), campaign);
  assert.equal(P.unpack('~MPW' + 'literal legacy text'), 'literal legacy text');
  assert.equal(P.unpack('~MPR~MPW'), '~MPW');
  assert.equal(P.unpack('plain text'), 'plain text');
  assert.equal(P.unpack(P.pack('~MP2').packed), '~MP2');
  assert.throws(() => P.pack(campaign, { version: 4 }), /Unknown Microscope packing version/);
});

test('v2 rejects malformed streams', () => {
  assert.throws(() => P.unpack('~MP2' + D.escape), /Invalid packed/);
  assert.throws(() => P.unpack('~MP2' + D.cache[0]), /Invalid packed/);
  assert.throws(() => P.unpack('~MP2' + D.refs[0]), /Invalid packed/);
  assert.throws(() => P.unpack('~MP2' + D.refs[0] + D.operands[0]), /Invalid packed/);
});

test('v2 compresses a campaign block by at least 2x in estimated tokens', () => {
  const text = campaign.repeat(2);
  const packed = P.packV2(text).packed;
  const codes = new Set([D.escape, ...D.cache, ...D.refs, ...D.codes]);
  let tokens = 0, literal = '';
  const flush = () => { if (literal) { tokens += Math.ceil(literal.length / 3); literal = ''; } };
  for (let i = P.HEADER_V2.length; i < packed.length;) {
    let found = null;
    for (let j = i + 1; j <= Math.min(packed.length, i + 12); j++) {
      const part = packed.slice(i, j);
      if (codes.has(part)) { found = part; break; }
    }
    if (found) { flush(); tokens++; i += found.length; }
    else { literal += packed[i]; i++; }
  }
  flush();
  const plainUnits = text.match(/[A-Za-z]+|[0-9]|[^\sA-Za-z0-9]/g).length;
  assert(tokens * 2 <= plainUnits, 'expected at least 2x compression, got ' + plainUnits + ' plain units and ' + tokens + ' packed tokens');
});

test('assembly packing selects v2 only when requested', () => {
  const A = require('../retort/microscopeAssembly');
  const previous = process.env.HOLODEK_MICROSCOPE_PACK_VERSION;
  try {
    delete process.env.HOLODEK_MICROSCOPE_PACK_VERSION;
    assert(A.prepareAssemblyInjection({ text: campaign }, null, { packAssembly: true }).text.startsWith('~MPW'));
    process.env.HOLODEK_MICROSCOPE_PACK_VERSION = '2';
    const packed = A.prepareAssemblyInjection({ text: campaign }, null, { packAssembly: true }).text;
    assert(packed.startsWith('~MP2'));
    assert.equal(P.unpack(packed), campaign);
    assert.equal(A.prepareAssemblyInjection({ text: campaign }, null, { packAssembly: false }).text, campaign);
    assert(A.prepareAssemblyInjection({ text: campaign }, null, { packAssembly: true, packVersion: 1 }).text.startsWith('~MPW'));
  } finally {
    if (previous === undefined) delete process.env.HOLODEK_MICROSCOPE_PACK_VERSION;
    else process.env.HOLODEK_MICROSCOPE_PACK_VERSION = previous;
  }
});

test('v2 round-trips available dataset rows', t => {
  const dirs = [process.env.HOLODEK_MICROSCOPE_DATASET, 'C:\\Users\\rober\\holodek\\microscope-dataset', '/workspace/microscope-dataset'].filter(Boolean);
  const dir = dirs.find(d => fs.existsSync(path.join(d, 'val.jsonl')));
  if (!dir) { t.skip('Microscope dataset is not available'); return; }
  const rows = fs.readFileSync(path.join(dir, 'val.jsonl'), 'utf8').split('\n').filter(Boolean).slice(0, 50).map(JSON.parse);
  for (const row of rows) {
    for (const m of row.messages.slice(1)) assert.equal(P.unpack(P.packV2(m.content).packed), m.content);
  }
});
