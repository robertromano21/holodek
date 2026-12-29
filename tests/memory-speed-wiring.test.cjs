'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DeltaContext = require('../retort/deltaContext');
const LocalCallRouter = require('../retort/localCallRouter');
const MicroscopeAssembly = require('../retort/microscopeAssembly');
const RamkvWarehouse = require('../retort/ramkvWarehouse');
const GameModels = require('../retort/gameModels');

test('stable prefix SHA-256 hits across consecutive turns and delta-append strips duplicate static blocks', () => {
  const staticBlock = 'Grave Master core rules: ' + 'Keep player agency intact and follow deterministic combat and room geometry rules. '.repeat(3);
  const tracker = DeltaContext.createPrefixTracker();

  const turn1 = [
    { role: 'system', content: staticBlock },
    { role: 'user', content: 'Room Name: Ash Courtyard\nLook around.' },
    { role: 'assistant', content: 'The courtyard is quiet beneath the yellow sky.' },
    // Simulate accidental re-send of static block inside a later user message
    { role: 'user', content: staticBlock + '\n\nAsk Mira about the moonwell.' },
  ];
  const r1 = DeltaContext.applyDeltaAppend(turn1, { recentTurns: 4, assemblyInjection: false });
  assert.equal(r1.stats.dedupedBlocks, 1);
  assert.equal(r1.messages[0].content, staticBlock);
  assert.ok(!r1.messages[r1.messages.length - 1].content.includes(staticBlock));
  assert.ok(r1.messages[r1.messages.length - 1].content.includes('Ask Mira about the moonwell.'));

  const obs1 = tracker.observe(r1.messages);
  assert.equal(obs1.hit, false);

  const turn2 = [
    { role: 'system', content: staticBlock },
    { role: 'user', content: 'Room Name: Glass Stair\nStep onto the stairs.' },
  ];
  const r2 = DeltaContext.applyDeltaAppend(turn2, { recentTurns: 4, assemblyInjection: false });
  const obs2 = tracker.observe(r2.messages);
  assert.equal(obs2.hit, true);
  assert.equal(obs2.hash, obs1.hash);
  assert.equal(obs2.consecutiveHits, 1);
});

test('delta-append evicts older turns into Microscope Assembly v1 while keeping recent raw tail verbatim', () => {
  const messages = [{ role: 'system', content: 'Static GM rules.' }];
  for (let i = 1; i <= 10; i++) {
    messages.push({ role: 'user', content: `Player turn ${i}: Mira promised the passphrase SILVER-LANTERN-7741 at turn ${i}.` });
    messages.push({ role: 'assistant', content: `GM turn ${i}: The ash settles over the stone.` });
  }
  const out = DeltaContext.applyDeltaAppend(messages, { recentTurns: 3, assemblyInjection: true, maxColdTokens: 512 });
  assert.equal(out.stats.assemblyInjected, true);
  assert.equal(out.stats.evictedTurns, 14);
  assert.equal(out.messages[0].role, 'system');
  assert.ok(out.messages[1].content.startsWith('@V 1\n@H '));
  assert.ok(out.messages[1].content.includes('SILVER-LANTERN-7741'));
  // Last 6 messages (3 turns) stay verbatim
  assert.equal(out.messages[out.messages.length - 1].content, 'GM turn 10: The ash settles over the stone.');
});

test('localCallRouter routes structured JSON/repair to :11436, gates on >=55% accept rate, and keeps prose & Luna non-speculative', () => {
  const router = LocalCallRouter.createLocalCallRouter({
    specUrl: 'http://127.0.0.1:11436/v1',
    createClient: url => ({ mockUrl: url }),
  });
  const qwen4b = GameModels.catalog.find(m => m.id === 'qwen3.5-4b');
  const luna = GameModels.catalog.find(m => m.id === 'gpt-6-luna');

  // Luna (cloud default) is never routed to speculative
  const lunaRoute = router.selectLocalRoute(luna, { structured: true, component: 'dialogue-cache' });
  assert.equal(lunaRoute.useSpeculative, false);
  assert.equal(lunaRoute.target, 'cloud');

  // Prose is NEVER routed to speculative
  const proseRoute = router.selectLocalRoute(qwen4b, { structured: false, component: 'final-story' });
  assert.equal(proseRoute.useSpeculative, false);
  assert.equal(proseRoute.reason, 'prose-always-nonspec');

  // Structured JSON routes to :11436
  const jsonRoute = router.selectLocalRoute(qwen4b, { structured: true, component: 'dialogue-cache' });
  assert.equal(jsonRoute.useSpeculative, true);
  assert.equal(jsonRoute.url, 'http://127.0.0.1:11436/v1');

  // Repair routes to :11436
  const repairRoute = router.selectLocalRoute(qwen4b, { structured: false, component: 'final-story', isRepair: true });
  assert.equal(repairRoute.useSpeculative, true);

  // High acceptance (>= 55%) keeps routing to :11436
  const high = router.recordSpecTiming('dialogue-cache', { draft_n: 100, draft_n_accepted: 77 }, () => {});
  assert.equal(high.pass, true);
  assert.equal(router.selectLocalRoute(qwen4b, { structured: true, component: 'dialogue-cache' }).useSpeculative, true);

  // Drop acceptance below 55% -> fallback to non-speculative for that component
  for (let i = 0; i < 8; i++) router.recordSpecTiming('dialogue-cache', { draft_n: 100, draft_n_accepted: 30 }, () => {});
  const gated = router.selectLocalRoute(qwen4b, { structured: true, component: 'dialogue-cache' });
  assert.equal(gated.useSpeculative, false);
  assert.equal(gated.reason, 'accept-rate-below-gate');

  // Unreachable backoff -> fallback
  router.markSpecUnavailable('ECONNREFUSED', 1000, () => {});
  const down = router.selectLocalRoute(qwen4b, { structured: true, component: 'action-outcomes', now: 2000 });
  assert.equal(down.useSpeculative, false);
  assert.equal(down.reason, 'spec-backoff');
});

test('Microscope Assembly v1 emits exact @V/@H/@R/@N/@Q/@F/@I/@E/@T/@P grammar, respects maxColdTokens, and preserves verbatim @T tail', () => {
  const asm = MicroscopeAssembly.buildMicroscopeAssembly({
    task: 'final-story',
    turn: 24,
    pc: 'Mortacia',
    room: 'Moonwell Shrine',
    at: '2,1,0',
    biome: 'ruined-temple',
    quests: [{ label: 'active', value: 'Unseal the Glass Vault | Stage 2' }],
    favors: [{ actor: 'Mira', status: 'accepted', title: 'Bring moonwater from the shrine' }],
    rooms: [{ key: '2,1,0', name: 'Moonwell Shrine', current: true, visits: 3, summary: 'Silver basin under cracked dome.' }],
    npcs: [{ name: 'Mira', present: true, job: 'keeper', side: 'ally', mem: 'Promised passphrase SILVER-LANTERN-7741' }],
    inventory: [{ holder: 'Mortacia', items: ['iron key', 'ash lantern'] }],
    events: [
      { turn: 2, kind: 'promise', speaker: 'Mira', text: 'Mira promised the passphrase SILVER-LANTERN-7741 at the moonwell.' },
      ...Array.from({ length: 40 }, (_, i) => ({ turn: i + 3, kind: 'ambient', text: 'Ambient ash drifted across the courtyard stones for a long while #' + i + ' '.repeat(30) })),
    ],
    recentTail: ['Mira: "Do you still remember what I told you by the basin?"', 'Mortacia: "Every word."'],
    playerTurn: 'Ask Mira to confirm the vault passphrase.',
  }, { maxColdTokens: 320 });

  assert.ok(asm.text.startsWith('@V 1\n@H task=final-story turn=24 pc=Mortacia room=Moonwell Shrine at=2,1,0 biome=ruined-temple'));
  assert.ok(asm.text.includes('@Q active | Unseal the Glass Vault / Stage 2')); // | sanitized to /
  assert.ok(asm.text.includes('@F Mira | accepted | Bring moonwater from the shrine'));
  assert.ok(asm.text.includes('@R Moonwell Shrine | visits=3 | at=2,1,0'));
  assert.ok(asm.text.includes('@N Mira | job=keeper | side=ally'));
  assert.ok(asm.text.includes('@I Mortacia | iron key, ash lantern'));
  assert.ok(asm.text.includes('SILVER-LANTERN-7741'));
  assert.ok(asm.text.includes('@T\nMira: "Do you still remember what I told you by the basin?"\nMortacia: "Every word."'));
  assert.ok(asm.text.endsWith('@P Ask Mira to confirm the vault passphrase.'));
  assert.ok(asm.coldTokensEst <= 320);
  assert.ok(asm.droppedCold > 0);
  assert.deepEqual(asm.pinTargets.mentionedNpcs, ['Mira']);
  assert.equal(asm.pinTargets.currentRoomKey, '2,1,0');
});

test('ramkvWarehouse registers prefix, pins high-value blocks, saves/loads .ramkv + sidecar, and gracefully no-ops when offline', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'holodek-ramkv-test-'));
  const calls = [];
  const mockFetch = async (url, init) => {
    const endpoint = new URL(url).pathname;
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ endpoint, body });
    const respond = obj => ({ ok: true, status: 200, text: async () => JSON.stringify(obj) });
    if (endpoint === '/health') return respond({ status: 'ok' });
    if (endpoint === '/tokenize') return respond({ tokens: Array.from({ length: Math.ceil((body.content || '').length / 4) }, (_, i) => i + 1) });
    if (endpoint === '/completion') return respond({ content: '', tokens_cached: 100, timings: { cache_n: 100, prompt_ms: 42 } });
    if (endpoint === '/ramkv/pin') return respond({ ok: true, pinned: body.blocks });
    if (endpoint === '/ramkv/save') { fs.writeFileSync(body.path, 'MOCK_RAMKV'); return respond({ ok: true, path: body.path }); }
    if (endpoint === '/ramkv/load') return respond({ ok: true, tokens_restored: true });
    if (endpoint === '/ramkv/stats') return respond({ gpu_hot_bytes: 1024, n_cold_blocks: 4 });
    return { ok: false, status: 404, text: async () => 'not found' };
  };

  try {
    const wh = RamkvWarehouse.createWarehouseClient({ url: 'http://127.0.0.1:11435', fetch: mockFetch, saveDir: tmpDir });
    const reg = await wh.registerStaticPrefix('A'.repeat(2048));
    assert.equal(reg.prefixTokens, 512);
    await wh.appendArchiveChunk('Mira promised SILVER-LANTERN-7741. '.repeat(20), {
      category: 'promise',
      tags: ['npc:mira', 'room:2,1,0', 'active-quest'],
    });
    const pinned = await wh.pinHighValueBlocks({ activeQuest: 'Unseal Vault', mentionedNpcs: ['Mira'], currentRoomKey: '2,1,0' });
    assert.equal(pinned.ok, true);
    assert.ok(pinned.pinned.length > 0);

    const saved = await wh.saveSession(1, { directory: tmpDir, meta: { runId: 'run-1' } });
    assert.equal(saved.saved, true);
    assert.ok(fs.existsSync(saved.path));
    assert.ok(fs.existsSync(saved.metaPath));

    const loaded = await wh.loadSession(1, { directory: tmpDir });
    assert.equal(loaded.loaded, true);
    assert.equal(loaded.tokensRestored, true);
    assert.deepEqual(loaded.repinnedBlocks, saved.pinnedBlocks);

    // Offline graceful no-op
    const offlineWh = RamkvWarehouse.createWarehouseClient({
      url: 'http://127.0.0.1:19999',
      fetch: async () => { throw new Error('ECONNREFUSED'); },
      saveDir: tmpDir,
    });
    const offSave = await offlineWh.saveSession(2, { directory: tmpDir });
    assert.equal(offSave.saved, false);
    assert.equal(offSave.reason, 'warehouse-unavailable');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MiniLM selectRankedLongTail ranks top 3-5 hits, caps tokens, falls back lexically on error, and pins warehouse blocks', async () => {
  const entries = [
    { id: 'e1', turn: 2, kind: 'promise', speaker: 'Mira', text: 'Mira promised the moonwell passphrase SILVER-LANTERN-7741.', blocks: [82, 83] },
    { id: 'e2', turn: 5, kind: 'event', text: 'Tovan repaired four stone steps in the ash gallery.', blocks: [90] },
    { id: 'e3', turn: 9, kind: 'event', text: 'Bram swept dust off the broken bell hall.', blocks: [95] },
    { id: 'e4', turn: 12, kind: 'event', text: 'Nessa lit an oil lamp by the copper gate.', blocks: [100] },
    { id: 'e5', turn: 15, kind: 'event', text: 'Orrin inspected the reed marsh reeds.', blocks: [105] },
    { id: 'e6', turn: 18, kind: 'event', text: 'Pella counted pebbles near the lantern bridge.', blocks: [110] },
  ];
  const mockRanker = async () => new Map([['e1', 0.91], ['e2', 0.42], ['e3', 0.38], ['e4', 0.33], ['e5', 0.31], ['e6', 0.29]]);
  const res = await MicroscopeAssembly.selectRankedLongTail(
    { roomName: 'Glass Stair', playerInput: 'What passphrase did Mira promise at the moonwell?' },
    entries, { topK: 4, maxInjectTokens: 256, semanticRanker: mockRanker }
  );
  assert.equal(res.source, 'minilm');
  assert.equal(res.hits.length, 4);
  assert.equal(res.hits[0].id, 'e1');
  assert.ok(res.blockIds.includes(82) && res.blockIds.includes(83));
  assert.ok(res.assemblyLines[0].includes('SILVER-LANTERN-7741'));
  assert.ok(res.totalTokensEst <= 256);

  // Lexical fallback when MiniLM throws
  const fb = await MicroscopeAssembly.selectRankedLongTail(
    { roomName: 'Moonwell Shrine', playerInput: 'Mira moonwell passphrase' },
    entries, { topK: 3, semanticRanker: async () => { throw new Error('worker down'); } }
  );
  assert.equal(fb.source, 'lexical-fallback');
  assert.equal(fb.hits[0].id, 'e1');
});
