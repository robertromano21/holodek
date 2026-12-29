'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Models = require('../retort/gameModels');
const Transport = require('../retort/modelTransport');
const Core = require('../retort/coreNarrativeContext');
const Stored = require('../retort/microscopeStructuredMemory');
const Setting = require('../retort/settingLayer');
const shared = require('../sharedState');
const { createModelService } = Models;

const NEW = {
  'qwen3.5-4b-retort-v1': { name: 'Qwen 3.5 4B Retort v1', apiModel: 'qwen3.5-4b-retort:v1', local: 'ollama' },
  'qwen3.5-2b-retort-v1': { name: 'Qwen 3.5 2B Retort v1', apiModel: 'qwen3.5-2b-retort:v1', local: 'ollama' },
  'dory2.0-4b-retort-v1': { name: 'Dory 4B Retort v1', apiModel: 'dory2.0-4b', local: 'llama.cpp' },
  'retort-v1-qwen-hybrid': { name: 'Qwen 4B / Qwen 2B', apiModel: 'qwen3.5-2b-retort:v1', local: 'ollama' },
  'retort-v1-dory-hybrid': { name: 'Dory 4B / Qwen 2B', apiModel: 'qwen3.5-2b-retort:v1', local: 'ollama' },
};
const row = id => Models.catalog.find(r => r.id === id);

test('Luna stays the default and all five Retort v1 entries are plain-English catalog rows', async () => {
  assert.equal(Models.DEFAULT_MODEL, 'gpt-6-luna');
  assert.equal(createModelService({ clientFor: () => null }).current().id, 'gpt-6-luna');
  for (const [id, want] of Object.entries(NEW)) {
    const r = row(id);
    assert.ok(r, id + ' missing from catalog');
    assert.equal(r.name, want.name, id);
    assert.equal(r.apiModel, want.apiModel, id);
    assert.equal(r.local, want.local, id);
    assert.equal(r.provider, 'local', id);
    assert.equal(r.plainEnglish, true, id);
    assert.equal(r.microscopeVersion, undefined, id + ' must not be an ~MP3 model');
    assert.equal(Stored.isMP3(r), false, id + ' must not pack ~MP3');
    assert.equal(r.singleLeadingSystem, true, id);
    assert.equal(Models.usesCompactLocalGeneration(id), true, id + ' gets compact local generation + delta append');
    assert.equal(Models.canRestore(id), true, id);
  }
  assert.match(row('dory2.0-4b-retort-v1').gguf, /NVIDIA-Nemotron-Labs-Dory2\.0-4B-retort-v1-Q4_K_M\.gguf$/);
  assert.equal(row('dory2.0-4b-retort-v1').dedicatedGguf, true);
  assert.deepEqual(row('retort-v1-qwen-hybrid').requiresLocalModels, ['qwen3.5-4b-retort:v1', 'qwen3.5-2b-retort:v1']);
  assert.equal(row('retort-v1-qwen-hybrid').cacheSplicer, 'qwen3.5-2b-retort:v1');
  assert.equal(row('retort-v1-dory-hybrid').cacheSplicer, 'qwen3.5-2b-retort:v1');
  assert.equal(row('retort-v1-dory-hybrid').hybridHeavyModelId, 'dory2.0-4b-retort-v1');
  assert.equal(Models.isLocalHybrid('retort-v1-qwen-hybrid'), true);
  assert.equal(Models.isLocalHybrid('retort-v1-dory-hybrid'), true);
});

test('the /game-models menu payload lists all five Retort v1 entries as ready on this PC', async () => {
  const service = createModelService({ clientFor: () => null, localProbe: Models.probeLocal });
  const view = await service.view(true);
  assert.equal(view.current.id, 'gpt-6-luna');
  for (const [id, want] of Object.entries(NEW)) {
    const entry = view.all.find(r => r.id === id);
    assert.ok(entry, id + ' missing from menu payload');
    assert.equal(entry.name, want.name);
    assert.equal(entry.status, 'ready', id + ' status');
    assert.ok(view.models.some(r => r.id === id), id + ' missing from selectable models');
  }
  for (const id of Object.keys(NEW)) assert.equal((await service.select(id, service.current().revision)).id, id);
});

test('Retort v1 hybrids route heavy structured/narration to the 4B and ordinary/dialogue/splicer calls to the 2B', () => {
  const heavy = ['district-plan', 'district-fiction', 'district-situation', 'living-region', 'regional-adventure', 'campaign-atlas',
    'campaign-cities', 'setting-bible', 'world-roster', 'dungeon-blueprint', 'blueprint-ornaments', 'blueprint-rooms', 'level-spec',
    'custom-tiles', 'custom-tiles-part', 'inhabitants', 'physical-puzzle', 'sid-composition', 'sid-music-direction', 'menu-music-theme',
    'room-illustration', 'room-cast', 'room-description', 'story-scene', 'npc-encounter', 'action-outcomes', 'action-xp',
    'npc-recruitment-ruling', 'conversation-adjudication', 'world-death-story'];
  const splicer = ['npc-live-speech', 'dialogue-cache', 'npc-reply-cache', 'action-kind', 'action-gate', 'environment-intent',
    'object-name', 'npc-item-request', 'story-response', null];
  for (const [id, big] of [['retort-v1-qwen-hybrid', 'qwen3.5-4b-retort:v1'], ['retort-v1-dory-hybrid', 'dory2.0-4b']]) {
    for (const component of heavy) {
      const r = Models.resolveHybridModel(id, { component });
      assert.equal(r.model, big, id + ' ' + component);
      assert.equal(r.tier, 'heavy', id + ' ' + component);
    }
    for (const component of splicer) {
      const r = Models.resolveHybridModel(id, { component });
      assert.equal(r.model, 'qwen3.5-2b-retort:v1', id + ' ' + component);
      assert.notEqual(r.tier, 'heavy', id + ' ' + component);
    }
    // Failed smaller-model attempts escalate to the 4B, as on the existing hybrids.
    assert.equal(Models.resolveHybridModel(id, { component: 'npc-live-speech', tier: 'heavy' }).model, big);
    assert.equal(Transport.requestBody({ model: id, messages: [] }, { models: createModelService({ initial: id }), component: 'npc-live-speech' }).model, 'qwen3.5-2b-retort:v1');
    assert.equal(Transport.requestBody({ model: id, messages: [] }, { models: createModelService({ initial: id }), component: 'custom-tiles' }).model, big);
  }
  // Existing hybrids keep their previous routing (custom-tiles stays ordinary there).
  assert.equal(Models.resolveHybridModel('qwen3.5-hybrid', { component: 'custom-tiles' }).model, 'qwen3.5-2b');
  assert.equal(Models.resolveHybridModel('qwen3.5-hybrid', { component: 'district-plan' }).model, 'qwen3.5-4b');
  assert.equal(Models.resolveHybridModel('gpt-6-luna', { component: 'district-plan' }).tier, null);
});

function sheet() {
  return ['Room Name: Test Hall', 'Room Description: A quiet hall.', 'PC: Mortacia', '      Female', '      Goddess', '      Necromancer',
    '      Level: 1', '      AC: 10', '      XP: 0', '      HP: 10', '      MaxHP: 10', '      Equipped: Weapon: None, Armor: None, Shield: None, Other: None',
    '      Attack: 0', '      Damage: 0', '      Armor: 0', '      Magic: 0', '      State: Alive', 'NPCs in Party: None', ''].join('\n');
}

async function send(models, client, id, messages, component, extra = {}) {
  let answer = '';
  for await (const chunk of Transport.stream({ model: id, component, coreNarrative: true, ...extra }, messages, { models, client })) answer += chunk.contentDelta || '';
  return answer;
}

test('the 2B cache splicer keeps the full core system prompt and a byte-identical prefix across consecutive turns', async () => {
  const before = { console: shared.getUpdatedGameConsole(), pc: shared.getCurrentPC(), roster: shared.getCombatCharactersString(), world: Setting.current() };
  try {
    shared.setUpdatedGameConsole(sheet());
    shared.setCurrentPC({ Name: 'Mortacia' });
    shared.setCombatCharactersString('[]');
    for (const id of ['retort-v1-qwen-hybrid', 'retort-v1-dory-hybrid', 'qwen3.5-2b-retort-v1']) {
      const sent = [];
      const client = { chat: { completions: { create: async body => {
        sent.push(JSON.parse(JSON.stringify(body)));
        return (async function* () {
          yield { choices: [{ index: 0, delta: { content: 'The keeper nods.' }, finish_reason: null }] };
          yield { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] };
        })();
      } } } };
      const service = createModelService({ initial: id, clientFor: () => client });
      const models = { ...service, getLocalClient: () => client, getClient: () => client };
      const core = Core.build(null).content;
      const base = [
        { role: 'system', content: 'Grave Master standing instructions for the adventure.' },
        { role: 'user', content: 'I look around the hall.' },
        { role: 'assistant', content: 'Dust drifts through the tall windows.' },
      ];
      await service.withSnapshot(async () => {
        await send(models, client, id, [...base, { role: 'user', content: 'Keeper, what do you remember?' }], 'npc-live-speech');
        await send(models, client, id, [...base, { role: 'user', content: 'Keeper, what do you remember?' },
          { role: 'assistant', content: 'The keeper nods.' }, { role: 'user', content: 'And the lantern?' }], 'npc-live-speech');
      });
      assert.equal(sent.length, 2, id);
      for (const body of sent) {
        assert.equal(body.model, 'qwen3.5-2b-retort:v1', id + ' splicer call goes to the 2B');
        assert.equal(body.messages[0].role, 'system');
        assert.ok(body.messages[0].content.includes(core), id + ' full core narrative context is present verbatim');
        assert.ok(body.messages[0].content.includes('[CORE NARRATIVE CONTEXT]'), id);
        assert.ok(!JSON.stringify(body.messages).includes('~MP3'), id + ' plain English');
      }
      assert.equal(sent[0].messages[0].content, sent[1].messages[0].content, id + ' leading system prefix is byte-identical across turns');
      // The whole first-turn prompt (minus nothing) is a prefix of the second turn: append-only history.
      const first = sent[0].messages, second = sent[1].messages;
      assert.ok(second.length > first.length, id);
      for (let i = 0; i < first.length; i++) assert.deepEqual(second[i], first[i], id + ' message ' + i + ' unchanged on the next turn');
    }
  } finally {
    shared.setUpdatedGameConsole(before.console);
    shared.setCurrentPC(before.pc);
    shared.setCombatCharactersString(before.roster || '[]');
  }
});

test('delta append never strips the core narrative context from the 2B splicer prefix', () => {
  const Delta = require('../retort/deltaContext');
  const core = Core.build(null).content;
  const messages = [{ role: 'system', content: core + '\n\nStanding instructions.' }];
  for (let i = 0; i < 30; i++) messages.push({ role: i % 2 ? 'assistant' : 'user', content: 'Turn text ' + i });
  const out = Delta.applyDeltaAppend(messages, { isLocal: true }).messages;
  assert.equal(out[0].content, core + '\n\nStanding instructions.');
});
