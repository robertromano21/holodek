'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const P = require('../retort/microscopePacker');
const A = require('../retort/microscopeAssembly');
const S = require('../retort/memorySemantic');
const W = require('../retort/ramkvWarehouse');
const C = require('../retort/campaignMemory');
const { unpackMemoryText } = require('../retort/memoryUnpack');

const long = text => text + ' ' + text;
const formats = [
  ['~MPW', text => P.pack(text, { version: 1 }).packed],
  ['~MP2', text => P.pack(text, { version: 2 }).packed],
  ['~MPR', text => '~MPR' + text],
];

function env(t, values = {}) {
  const keys = ['HOLODEK_MICROSCOPE_PACK', 'HOLODEK_MICROSCOPE_PACK_VERSION'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  for (const k of keys) {
    if (values[k] === undefined) delete process.env[k];
    else process.env[k] = values[k];
  }
  t.after(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
}

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holodek-unpacked-rank-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function spyPacking(t) {
  const calls = [];
  const pack = P.pack, packV2 = P.packV2;
  P.pack = function (text) {
    const result = pack.apply(this, arguments);
    calls.push({ text: Array.isArray(text) ? text.join('\n') : text, packed: result.packed });
    return result;
  };
  P.packV2 = function (text) {
    const result = packV2.apply(this, arguments);
    calls.push({ text, packed: result.packed });
    return result;
  };
  t.after(() => { P.pack = pack; P.packV2 = packV2; });
  return calls;
}

function semantic(t) {
  const dir = temp(t);
  const seen = [];
  const service = S.createService({
    cacheDir: dir,
    logger: { info() {} },
    embed: async texts => texts.map(text => {
      seen.push(text);
      const v = new Array(384).fill(0);
      const lower = text.toLowerCase();
      v[0] = lower.includes('moonwell') || lower.includes('mira') ? 1 : 0;
      v[1] = lower.includes('bridge') || lower.includes('tovan') ? 1 : 0;
      v[2] = lower.includes('kelp') || lower.includes('tide') ? 1 : 0;
      v[3] = 0.05;
      return v;
    }),
  });
  t.after(() => service.close());
  return { service, seen };
}

function noPacked(values) {
  for (const value of values) {
    assert.equal(typeof value, 'string');
    assert.doesNotMatch(value, /~MP[WR2]/);
  }
}

const entries = [
  { id: 'mira', turn: 1, kind: 'promise', speaker: 'Mira Venn', roomName: 'Moonwell Shrine',
    text: long('Mira Venn promised to guard the Moonwell key.'), blocks: [1] },
  { id: 'tovan', turn: 2, kind: 'event', speaker: 'Tovan Reed', roomName: 'Eastern Bridge',
    text: long('Tovan Reed repaired the eastern bridge.'), blocks: [2] },
  { id: 'nadia', turn: 3, kind: 'event', speaker: 'Nadia Kelp', roomName: 'Salt Harbor',
    text: long('The spring tide shut down the kelp harvest.'), blocks: [3] },
];
const query = {
  roomName: 'Moonwell Shrine',
  playerInput: long('What did Mira promise about the Moonwell key?'),
  recentTail: [long('Mira stood beside the Moonwell basin.')],
};

function warehouse(t, dir = temp(t)) {
  const routed = async url => {
    const endpoint = new URL(url).pathname;
    const body = endpoint === '/tokenize' ? Array.from({ length: 64 }, (_, i) => i) : { status: 'ok', enabled: true };
    return { ok: true, text: async () => JSON.stringify(body) };
  };
  return W.createWarehouseClient({ fetch: routed, saveDir: dir, url: 'http://127.0.0.1:1' });
}

test('warehouse stores and restores unpacked retrieval text for every packed format', async t => {
  env(t, { HOLODEK_MICROSCOPE_PACK: '1' });
  const dir = temp(t);
  const wh = warehouse(t, dir);
  for (const [format, pack] of formats) {
    const packed = pack(entries[0].text);
    assert.ok(packed.startsWith(format));
    const result = await wh.appendArchiveChunk(packed, { id: format, prefill: false });
    assert.ok(result.entry);
  }
  const plainWh = warehouse(t);
  await plainWh.appendArchiveChunk(entries[0].text, { id: 'plain', prefill: false });
  for (const row of wh.getIndexedRecords()) {
    assert.equal(row.text, plainWh.getIndexedRecords()[0].text);
  }

  fs.writeFileSync(wh.sessionFilePath(1, dir), 'test');
  fs.writeFileSync(wh.sessionFilePath(1, dir) + '.meta.json', JSON.stringify({
    archiveText: P.packV2(entries[1].text).packed,
    turnArchive: { session: 'test' },
    blockIndex: formats.map(([format, pack], i) => ({
      id: 'saved' + i, category: 'event', text: pack(entries[0].text),
      roomName: pack(long('Moonwell Shrine')), blocks: [i + 1],
    })),
  }));
  assert.equal((await wh.loadSession(1, { directory: dir })).loaded, true);
  const restored = wh.getIndexedRecords();
  assert.equal(restored.length, 3);
  for (const row of restored) assert.equal(row.text, entries[0].text);

  const { service, seen } = semantic(t);
  const packedQuery = { roomName: P.packV2(query.roomName).packed, playerInput: P.packV2(query.playerInput).packed };
  const calls = spyPacking(t);
  const ranked = await wh.rankAndPinSemanticHits(
    packedQuery,
    { topK: 1, semanticRanker: (q, rows) => service.rank(q, rows) });
  assert.equal(ranked.source, 'minilm');
  assert.equal(ranked.hits.length, 1);
  assert.equal(calls.length, 0);
  noPacked(seen);
  noPacked(ranked.assemblyLines);

  await wh.saveSession(2, { directory: dir });
  const saved = JSON.parse(fs.readFileSync(wh.sessionFilePath(2, dir) + '.meta.json', 'utf8'));
  noPacked(saved.blockIndex.map(row => row.text));
  assert.equal(saved.archiveText, entries[1].text);
});

test('campaign memory loads and stores unpacked records before retrieval', async t => {
  env(t);
  const base = { runId: 'run', roomKey: '0,0,0', roomName: 'Moonwell Shrine', kind: 'room-history',
    turn: 1, witnesses: ['Traveler'], actors: ['Traveler'] };
  const ledger = { runId: 'run', records: [
    { ...base, id: 'saved', text: P.packV2(entries[0].text).packed },
  ] };
  const state = {
    getDungeonRunId: () => 'run',
    getCampaignMemory: () => ledger,
    getUpdatedGameConsole: () => 'Coordinates: X: 0, Y: 0, Z: 0\nRoom Name: Moonwell Shrine\nTurns: 2',
  };
  const loaded = C.exportRecords(state);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].text, entries[0].text);
  C.add(state, [
    { ...base, id: 'legacy', text: P.pack(entries[1].text).packed },
    { ...base, id: 'raw', text: '~MPR' + entries[2].text },
  ]);
  assert.deepEqual(C.exportRecords(state).map(r => r.text), entries.map(e => e.text));
});

test('MiniLM directly unpacks packed queries, candidates, and metadata before embedding', async t => {
  env(t);
  const { service, seen } = semantic(t);
  const expected = await service.rank(query.playerInput, entries);
  const initial = seen.length;
  assert.ok(expected.has('mira'));

  for (const [format, pack] of formats) {
    const packedEntries = entries.map(e => Object.freeze({
      ...e, text: pack(e.text), roomName: pack(e.roomName), speaker: pack(e.speaker),
    }));
    const actual = await service.rank(pack(query.playerInput), packedEntries);
    assert.deepEqual([...actual], [...expected], format);
    for (const row of packedEntries) assert.ok(row.text.startsWith(format), 'stored record is not mutated');
  }
  assert.equal(seen.length, initial, 'equivalent plain text reuses the existing embedding cache');

  const wrapped = 'Earlier context.\n=== MICROSCOPE ASSEMBLY v1 (LONG-TAIL MEMORY) ===\n' +
    P.packV2('@V 1\n@R Moonwell Shrine\n@P Ask Mira').packed + '\n=== END ASSEMBLY ===\nLater context.';
  assert.equal(unpackMemoryText(wrapped),
    'Earlier context.\n=== MICROSCOPE ASSEMBLY v1 (LONG-TAIL MEMORY) ===\n@V 1\n@R Moonwell Shrine\n@P Ask Mira\n=== END ASSEMBLY ===\nLater context.');
  await service.rank(Buffer.from(P.packV2('Moonwell Mira buffer query').packed), [
    { id: 'wrapped', text: wrapped },
    { id: 'labeled', text: 'Room: ' + P.packV2('Moonwell Shrine').packed + '\n' + P.pack(entries[1].text).packed },
  ]);
  assert.ok(seen.some(s => s.includes('Moonwell Mira buffer query')));
  assert.ok(seen.some(s => s.includes('Tovan Reed repaired')));
  noPacked(seen);
  noPacked(S.passages({ text: P.packV2(entries[0].text).packed }));

  const before = seen.length;
  const D = require('../retort/microscopePackerV2Data.js');
  const invalid = await service.rank('~MP2' + D.escape, entries);
  assert.equal(invalid.size, 0);
  assert.equal(seen.length, before, 'malformed packed query is never embedded');
});

test('only selected top-k hits are packed with ~MP2 at injection and round-trip exactly', async t => {
  env(t, { HOLODEK_MICROSCOPE_PACK: '1' });
  const packedEntries = entries.map((e, i) => Object.freeze({
    ...e, text: formats[i % 2][1](e.text), speaker: P.packV2(e.speaker).packed,
  }));
  const packedQuery = {
    roomName: P.packV2(query.roomName).packed,
    playerInput: P.pack(query.playerInput).packed,
    recentTail: [P.packV2(query.recentTail[0]).packed],
  };
  const { service, seen } = semantic(t);
  const calls = spyPacking(t);
  let rankedDone = false;
  const asm = A.buildMicroscopeAssembly({
    room: P.packV2(query.roomName).packed,
    events: [packedEntries[0]],
    recentTail: packedQuery.recentTail,
    playerTurn: packedQuery.playerInput,
  }, { packAssembly: false });
  assert.ok(asm.text.startsWith('@V 1\n'));
  noPacked([asm.text]);

  calls.length = 0;
  const ranked = await A.selectRankedLongTail(packedQuery, packedEntries, {
    topK: 1, deferPacking: true,
    semanticRanker: async (q, rows) => {
      assert.equal(calls.length, 0);
      assert.equal(q, A.buildSemanticQuery(query));
      noPacked([q]);
      for (const row of rows) {
        noPacked([row.text, row.roomName, row.speaker, row._orig.text]);
      }
      const scores = await service.rank(q, rows);
      rankedDone = true;
      return scores;
    },
  });
  assert.equal(ranked.source, 'minilm');
  assert.equal(ranked.hits.length, 1);
  assert.equal(ranked.hits[0].id, 'mira');
  assert.equal(calls.length, 0);
  noPacked(ranked.assemblyLines);

  const injected = A.prepareLiveAssemblyInjection(asm, ranked);
  assert.ok(rankedDone);
  assert.equal(calls.length, 1);
  assert.ok(injected.text.startsWith('~MP2'));
  const expected = asm.text + '\n' + ranked.hits.map(h => h.assemblyLine).join('\n');
  assert.equal(P.unpack(injected.text), expected);
  assert.ok(!P.unpack(injected.text).includes('Tovan Reed'));
  assert.ok(!P.unpack(injected.text).includes('Nadia Kelp'));
  noPacked(seen);

  const winnersOnly = A.prepareLiveAssemblyInjection({ text: '' }, ranked);
  assert.equal(P.unpack(winnersOnly.text), '\n' + ranked.assemblyLines.join('\n'));

  const legacy = A.prepareLiveAssemblyInjection(asm, ranked, { packVersion: 1 });
  assert.equal(P.unpack(legacy.text), expected);
  process.env.HOLODEK_MICROSCOPE_PACK_VERSION = '1';
  assert.ok(A.prepareLiveAssemblyInjection(asm, ranked).text.startsWith('~MPW'));
  process.env.HOLODEK_MICROSCOPE_PACK_VERSION = '2';
  assert.ok(A.prepareLiveAssemblyInjection(asm, ranked).text.startsWith('~MP2'));
  delete process.env.HOLODEK_MICROSCOPE_PACK;
  assert.equal(A.prepareLiveAssemblyInjection(asm, ranked).text, expected);
});

test('live game wiring keeps memory plain through ranking and injects one ~MP2 block', async t => {
  env(t, { HOLODEK_MICROSCOPE_PACK: '1' });
  const source = fs.readFileSync(path.join(__dirname, '../retort/retortWithUserInput.js'), 'utf8');
  const start = source.indexOf('  // Local Qwen/Dory structured long-tail assembly + RAM-KV warehouse high-value block pin');
  const end = source.indexOf('FINAL STORY RESPONSE: Follow the full Integrate', start);
  assert.ok(start >= 0 && end > start);
  const lineEnd = source.lastIndexOf('\n', end);

  const { service, seen } = semantic(t);
  const calls = spyPacking(t);
  const warnings = [];
  const assembly = {
    ...A,
    selectRankedLongTail: (q, rows, options) => A.selectRankedLongTail(q, rows, {
      ...options,
      semanticRanker: (text, records) => {
        assert.equal(calls.length, 0);
        return service.rank(text, records);
      },
    }),
  };
  const storedEvidence = entries.map(e => ({ ...e, text: P.packV2(e.text).packed }));
  const sandbox = {
    isHolodek1: false,
    StoryPrompts: { isLocalPlay: () => true },
    CampaignMemory: {
      context: () => ({ evidence: storedEvidence }),
    },
    sharedState: {
      getCurrentQuest: () => null,
      getActiveTask: () => null,
      getCurrentPC: () => ({ name: 'Traveler' }),
    },
    userInput: P.packV2(query.playerInput).packed,
    updatedGameConsole: 'Room Name: Moonwell Shrine\nTurns: 4',
    geoKey: '0,0,0', activeTask: null, questUpdate: null,
    residentFavorContext: [], dialogueRoster: [], population: null,
    describeCharacters: () => [],
    retrievedContext: '',
    process: { env: { ...process.env, HOLODEK_RAMKV_ENABLED: '0' } },
    console: { warn: (...args) => warnings.push(args), info() {} },
    require(name) {
      if (name === './microscopeAssembly') return assembly;
      if (name === './memoryUnpack') return require('../retort/memoryUnpack');
      throw new Error('Unexpected require: ' + name);
    },
  };
  vm.createContext(sandbox);
  calls.length = 0; // Exclude packing used only to create the test fixtures.
  await vm.runInContext('(async () => {\n' + source.slice(start, lineEnd) + '\n})()', sandbox);
  assert.deepEqual(warnings, []);
  const match = sandbox.retrievedContext.match(/=== MICROSCOPE ASSEMBLY v1 \(LONG-TAIL MEMORY\) ===\n([\s\S]*)\n=== END ASSEMBLY ===/);
  assert.ok(match, sandbox.retrievedContext);
  assert.ok(match[1].startsWith('~MP2'));
  assert.equal(calls.length, 1);
  const decoded = P.unpack(match[1]);
  assert.ok(decoded.startsWith('@V 1\n'));
  assert.ok(decoded.includes('Mira Venn promised'));
  noPacked([decoded, ...seen]);
  assert.ok(seen.length > 0);
});

test('lexical fallback ranks unpacked entries when MiniLM is unavailable', async t => {
  env(t, { HOLODEK_MICROSCOPE_PACK: '1', HOLODEK_MICROSCOPE_PACK_VERSION: '2' });
  const result = await A.selectRankedLongTail(P.packV2('Moonwell Mira').packed,
    entries.map(e => ({ ...e, text: P.packV2(e.text).packed })),
    { topK: 1, deferPacking: true, semanticRanker: async () => { throw new Error('offline'); } });
  assert.equal(result.source, 'lexical-fallback');
  assert.equal(result.hits[0].id, 'mira');
  noPacked([result.query, ...result.assemblyLines]);
});
