'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Assembly = require('../retort/microscopeAssembly');
const Packer = require('../retort/microscopePacker');
const Transport = require('../retort/modelTransport');
const Core = require('../retort/coreNarrativeContext');
const { createModelService } = require('../retort/gameModels');

const entries = [
  { id: 'a', kind: 'promise', speaker: 'Sera Luthia', roomName: 'Ruined Temple Entrance', turn: 3, text: 'Sera promised to open the western gate.', blocks: [4] },
  { id: 'b', kind: 'memory', turn: 2, text: 'The western gate was sealed with ash.', blocks: [5] },
];
const ranker = async () => new Map([['a', 0.9], ['b', 0.8]]);
const options = model => ({ topK: 5, maxInjectTokens: 384, semanticRanker: ranker, model, packAssembly: false });

function fixtureEnv(t) {
  const keys = ['HOLODEK_MICROSCOPE_TUNED_MODELS', 'HOLODEK_MICROSCOPE_PACK', 'HOLODEK_DELTA_APPEND', 'HOLODEK_JSON_SPEC_ENABLED', 'HOLODEK_JSON_SPEC_URL'];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  t.after(() => { for (const k of keys) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
}

async function wire(model, messages, { tier, component = 'story-scene' } = {}) {
  const sent = [];
  const client = { chat: { completions: { create: async body => {
    sent.push(JSON.parse(JSON.stringify(body)));
    if (body.stream) return (async function* () {
      yield { choices: [{ index: 0, delta: { content: 'The gate is closed.' }, finish_reason: null }] };
      yield { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] };
    })();
    return { choices: [{ index: 0, message: { role: 'assistant', content: 'The gate is closed.' }, finish_reason: 'stop' }] };
  } } } };
  const models = createModelService({ initial: model === 'qwen3.5-2b-holodek:r2' ? 'qwen3.5-hybrid-r2' : model, clientFor: () => client });
  const service = { ...models, getLocalClient: () => client };
  for await (const _ of Transport.stream({ model, stream: true }, messages, { models: service, client, component, tier, assemblyInjection: true, recentTurns: 2 })) {}
  await Transport.complete(client, { model, messages }, { models: service, component, tier, assemblyInjection: true, recentTurns: 2 });
  assert.equal(sent.length, 2);
  return sent;
}

test('untuned 2B models receive ranked MiniLM hits as plain-text bullets', async t => {
  fixtureEnv(t);
  const base = await Assembly.selectRankedLongTail('western gate', entries, options(undefined));
  for (const model of ['qwen3.5-2b', 'qwen3.5-2b-holodek:r2', 'minicpm5-2b']) {
    const result = await Assembly.selectRankedLongTail('western gate', entries, { ...options(model), packAssembly: true });
    assert.equal(result.source, 'minilm');
    assert.equal(result.assemblyLines.length, 2);
    for (const line of result.assemblyLines) {
      assert.match(line, /^- /);
      assert.doesNotMatch(line, /@[VHRNQFIETP]\b/);
    }
    assert.match(result.assemblyLines[0], /Sera Luthia/);
    assert.match(result.assemblyLines[0], /Sera promised to open the western gate\./);
    assert.deepEqual(result.hits.map(h => h.id), base.hits.map(h => h.id));
    assert.deepEqual(result.blockIds, base.blockIds);
  }
});

test('4B and Microscope-tuned 2B models keep Microscope Assembly v1', async t => {
  fixtureEnv(t);
  for (const model of ['qwen3.5-4b', 'dory2.0-4b', 'qwen3.5-2b-microscope']) {
    const result = await Assembly.selectRankedLongTail('western gate', entries, options(model));
    assert.equal(result.assemblyLines[0], '@E t=3 promise Sera Luthia: Sera promised to open the western gate.');
  }
  process.env.HOLODEK_MICROSCOPE_TUNED_MODELS = 'qwen3.5-2b-holodek:r2';
  const tuned = await Assembly.selectRankedLongTail('western gate', entries, options('qwen3.5-2b-holodek:r2'));
  assert.match(tuned.assemblyLines[0], /^@E /);
  assert.equal(Assembly.usesPlainMemory('qwen3.5-2b'), true);
});

test('completion and streaming format memory for the actual routed model and preserve the core prompt', async t => {
  fixtureEnv(t);
  const asm = Assembly.buildMicroscopeAssembly({
    pc: 'Mortacia', room: 'Ruined Temple Entrance',
    rooms: [{ name: 'Ruined Temple Entrance', current: true }],
    npcs: [{ name: 'Sera Luthia', side: 'Friendly' }],
    recentTail: ['You enter the temple.'], playerTurn: 'look',
  }, { packAssembly: false });
  const ranked = await Assembly.selectRankedLongTail('western gate', entries, options(undefined));
  const injection = Assembly.prepareAssemblyInjection(asm, ranked, { packAssembly: false }).text;
  const block = '=== MICROSCOPE ASSEMBLY v1 (LONG-TAIL MEMORY) ===\n' + injection + '\n=== END ASSEMBLY ===';
  const messages = [
    { role: 'user', content: 'Earlier question' },
    { role: 'assistant', content: 'Earlier answer' },
    { role: 'user', content: 'Another question' },
    { role: 'assistant', content: 'Another answer' },
    { role: 'user', content: 'Third question' },
    { role: 'user', content: block + '\nFINAL STORY RESPONSE: Answer the player.' },
  ];
  const before = JSON.stringify(messages);

  for (const [model, tier] of [['qwen3.5-2b'], ['qwen3.5-2b-holodek:r2'], ['qwen3.5-hybrid-r2', 'ordinary']]) {
    for (const body of await wire(model, messages, { tier, component: 'npc-live-speech' })) {
      assert.equal(Assembly.usesPlainMemory(body.model), true, 'actual target: ' + body.model);
      const text = body.messages.filter(m => m.role !== 'system').map(m => m.content).join('\n');
      assert.match(text, /=== CAMPAIGN MEMORY ===/);
      assert.match(text, /- Promise Sera Luthia \(turn 3\): Sera promised to open the western gate\./);
      assert.doesNotMatch(text, /^@[VHRNQFIETP]\b/m);
      assert.match(text, /FINAL STORY RESPONSE: Answer the player\./);
      assert.equal(body.messages[0].role, 'system');
      assert.ok(body.messages[0].content.includes(Core.build().content));
    }
  }
  for (const [model, tier] of [['qwen3.5-4b'], ['dory2.0-4b'], ['qwen3.5-hybrid-r2', 'heavy']]) {
    for (const body of await wire(model, messages, { tier })) {
      const text = body.messages.map(m => m.content).join('\n');
      assert.ok(text.includes(block), model + ' keeps the original assembly');
      assert.doesNotMatch(text, /=== CAMPAIGN MEMORY ===/);
    }
  }
  assert.equal(JSON.stringify(messages), before);

  const packed = Packer.pack(injection).packed;
  const converted = Assembly.formatMemoryForModel([{ role: 'user', content:
    '=== MICROSCOPE ASSEMBLY v1 (LONG-TAIL MEMORY) ===\n' + packed + '\n=== END ASSEMBLY ===' }], 'qwen3.5-2b');
  assert.doesNotMatch(converted[0].content, /~MPW|@[VHRNQFIETP]\b/);
  assert.match(converted[0].content, /Sera promised to open the western gate/);
});

test('only legacy holodek-1 retains its compact prompt; Dory, Qwen and Luna receive the full core', () => {
  const models = createModelService({ initial: 'gpt-6-luna' });
  const messages = [{ role: 'user', content: 'Describe the current scene.' }];
  const legacyModels = createModelService({ initial: 'holodek-1' });
  const legacy = Transport.requestBody({ model: 'holodek-1', messages }, { models: legacyModels, component: 'npc-live-speech' });
  assert.equal(legacy.messages.some(m => typeof m.content === 'string' && m.content.includes(Core.START)), false);
  assert.ok(legacy.messages.some(m => m.content === messages[0].content));
  for (const model of ['dory2.0-4b', 'qwen3.5-4b', 'qwen3.5-2b', 'gpt-6-luna']) {
    const selected = createModelService({ initial: model });
    const body = Transport.requestBody({ model, messages }, { models: selected, component: 'npc-live-speech' });
    assert.equal(body.model, model);
    assert.ok(body.messages.some(m => typeof m.content === 'string' && m.content.includes(Core.build().content)), model);
  }
});
