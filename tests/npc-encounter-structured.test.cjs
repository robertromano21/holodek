
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const I = require('../assets/dungeonInhabitants');
const Encounter = require('../retort/encounterNarration');
const { narrateEncounter } = Encounter;
const { createPopulationService } = require('../retort/roomPopulation');
const { formatStartingCharacterSheet } = require('../retort/initialGameState');
const Models = require('../retort/gameModels');
const Runtime = require('../retort/gameRetort');
const Core = require('../retort/coreNarrativeContext');
const Prompts = require('../retort/graveMasterStoryPrompts');
const shared = require('../sharedState');

function fixture() {
  const d = { geoKey: '1,0,0', classification: { indoor: true }, layout: { width: 32, height: 32 }, start: { x: 4, y: 4 }, cells: {} };
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) d.cells[x + ',' + y] = { tile: 'floor', floorHeight: 0, ceilHeight: 6 };
  const profile = { personality: 'Patient and curious.', voice: 'Warm practical observations.', history: 'Carved the old bridge with her sister.', motivation: 'Repair the memorial.' };
  const p = I.createPopulation(d.geoKey, [{ name: 'Mason', allegiance: 'Neutral', dialogue: ['Old stored greeting.'], ...profile }]);
  I.place(p, d);
  p.actors.Mason.recruitable = false;
  const spot = p.actors.Mason.position;
  const body = { geoKey: d.geoKey, runId: 'run', player: { x: spot.x + .5, y: spot.y + 1.5 } };
  const sheet = (Name, State) => formatStartingCharacterSheet({ Name, HP: 20, MaxHP: 20, Level: 1, Race: 'Human', Class: 'Mason', State });
  let text = ['Room Name: Bell Hall', 'Room Description: A vaulted hall.', 'Coordinates: X: 1, Y: 0, Z: 0', 'PC:', sheet('Hero', 'Alive'),
    'NPCs in Party: None', 'Monsters in Room:', sheet('Mason', 'Neutral'), 'Monsters Equipped Properties: None', 'Monsters State: Neutral', 'Turns: 3', 'Rooms Visited: 2'].join('\n');
  let roster = JSON.stringify([{ name: 'Hero', type: 'pc', hp: 20, mazeX: spot.x, mazeY: spot.y + 1, mazeRoomKey: d.geoKey },
    { name: 'Mason', type: 'monster', hp: 20, mazeX: spot.x, mazeY: spot.y, mazeRoomKey: d.geoKey }]);
  const archive = { runId: 'run', records: [] }, memory = { characters: {}, recent: [] };
  let database = '{}', coords = { x: 1, y: 0, z: 0 };
  const state = { getDungeonRunId: () => 'run', getLastCoords: () => coords, getGamePaused: () => false,
    getUpdatedGameConsole: () => text, setUpdatedGameConsole: value => { text = value; },
    getRoomNameDatabase: () => database, setRoomNameDatabase: value => { database = value; },
    getRoomPopulation: () => p, setRoomPopulation() {}, getCombatCharactersString: () => roster,
    setCombatCharactersString: value => { roster = value; }, getRoomDungeonForSimulation: () => d,
    getCurrentTasks: () => [], getCurrentQuest: () => 'Recover the existing bell.', getActiveTask: () => null,
    getCampaignMemory: () => archive, getDialogueMemory: () => memory,
    getPersonalNarrative: () => 'Personal narrative.' };
  const service = createPopulationService(state);
  return { d, p, state, service, body };
}

function transport(content) {
  const prompts = [], requests = [];
  const run = async fn => {
    const messages = [];
    const add = (parts, ...values) => messages.push(typeof parts === 'string' ? parts : String.raw({ raw: parts }, ...values));
    return fn({ run, user: add, assistant: Object.assign((...args) => add(...args), { generation: async settings => {
      requests.push(settings); prompts.push(...messages); return { content };
    } }) });
  };
  return { prompts, requests, retort: fn => fn, run };
}

const line = 'The keeper entrusted you with the bell. What will you do about the crossing?';
const future = 'My sister did the stonework on that bridge. She would have kept the crossing open.';
const scene = 'Mason puts down her chisel. She holds the memorial stone against her chest and leaves its inscription unfinished.';
const jsonAnswer = JSON.stringify({ narrative: scene,
  speeches: [{ speaker: 'Mason', line, recipient: 'PC' }],
  replies: [{ speaker: 'Mason', lines: [future] }] });
const legacyProse = scene + '\n\nMason turns toward you. "[[SPEECH:"Mason"]]' + line + '[[/SPEECH]]"\n\n' +
  '[[CHARACTER_DIALOGUE]]' + JSON.stringify({ spoken: [{ speaker: 'Mason', recipient: 'PC', attention: 'question' }],
    replies: [{ speaker: 'Mason', lines: [future] }], exchanges: [] }) + '[[/CHARACTER_DIALOGUE]]';
const scrambled = '[[SPEECH:"Mason"]]She pauses beside the passage and turns toward the guest. [[/SPEECH]]\n' +
  '[[SPEECH:"' + line + '"]] [[/SPEECH]]\n\n[[CHARACTER_DIALOGUE{"spoken":[],"replies":[],"exchanges":[]}][[/CHARACTER_DIALOGUE]]';

async function approach(content) {
  const f = fixture(), runtime = transport(content), visit = f.service.visit({ ...f.body, deferIntroductions: true });
  const result = await narrateEncounter({ state: f.state, service: f.service, visit, runtime });
  return { f, runtime, result };
}

test('npc-encounter requests a JSON schema with exact speaker enums and no length limits', () => {
  const schema = Encounter.encounterSchema(['Ashen Wraith Storm Eater', 'Ashen Storm Warden']);
  assert.deepEqual(Object.keys(schema), ['narrative', 'speeches', 'replies']);
  assert.deepEqual(schema.speeches.type[0].type.speaker.enum, ['Ashen Wraith Storm Eater', 'Ashen Storm Warden']);
  assert.deepEqual(schema.speeches.type[0].type.recipient.enum, ['PC', 'Ashen Wraith Storm Eater', 'Ashen Storm Warden']);
  assert.equal(schema.speeches.minItems, 1);
  assert.doesNotMatch(JSON.stringify(schema), /maxLength/);
  const wire = require('../retort/structuredSchema').toJSON(require('../retort/generationContracts').authoringParameters(schema));
  assert.equal(wire.type, 'object');
  assert.ok(wire.required.includes('narrative') && wire.required.includes('speeches'));
  assert.doesNotMatch(JSON.stringify(wire), /maxLength/);
});

test('the JSON encounter answer delivers narrative prose and speech attributed to the exact speaker', async () => {
  const { f, runtime, result } = await approach(jsonAnswer);
  assert.equal(runtime.requests.length, 1);
  assert.equal(runtime.requests[0].component, 'npc-encounter');
  assert.ok(runtime.requests[0].parameters, 'structured schema request');
  assert.equal(runtime.requests[0].strictParameters, true);
  assert.match(result.story.content, /Mason puts down her chisel/);
  assert.doesNotMatch(result.story.content, /\[\[|CHARACTER_DIALOGUE/);
  assert.equal(result.dialogue[0].speaker, 'Mason');
  assert.equal(result.dialogue[0].line, line);
  assert.equal(result.dialogue[0].recipient, 'PC');
  assert.deepEqual(f.p.actors.Mason.dialogue, [future], 'cached replies still applied');
  assert.ok(!result.story.content.includes(future));
  assert.equal(f.p.groups[0].introPlayed, true);
});

test('the JSON encounter answer may arrive inside a code fence', async () => {
  const fence = String.fromCharCode(96).repeat(3);
  const { result } = await approach(fence + 'json\n' + jsonAnswer + '\n' + fence);
  assert.equal(result.dialogue[0].line, line);
  assert.match(result.story.content, /Mason puts down her chisel/);
});

test('empty narrative, missing speeches, or unattributed speeches are rejected', async () => {
  const bad = [
    JSON.stringify({ narrative: '', speeches: [{ speaker: 'Mason', line }] }),
    JSON.stringify({ speeches: [{ speaker: 'Mason', line }] }),
    JSON.stringify({ narrative: scene, speeches: [] }),
    JSON.stringify({ narrative: scene }),
    JSON.stringify({ narrative: scene, speeches: [{ speaker: line, line: '' }] }),
    JSON.stringify({ narrative: scene, speeches: [{ speaker: 'Someone Else', line }] }),
    JSON.stringify({ narrative: '[[SPEECH:"Mason"]]' + line + '[[/SPEECH]]', speeches: [{ speaker: 'Mason', line }] })
  ];
  for (const content of bad) {
    const f = fixture(), visit = f.service.visit({ ...f.body, deferIntroductions: true });
    await assert.rejects(narrateEncounter({ state: f.state, service: f.service, visit, runtime: transport(content) }), /no narrative/, content);
    assert.equal(f.p.groups[0].introPlayed, false, content);
  }
});

test('the scrambled legacy tag answer from the Dory attempt is rejected instead of delivered', async () => {
  const f = fixture(), visit = f.service.visit({ ...f.body, deferIntroductions: true });
  await assert.rejects(narrateEncounter({ state: f.state, service: f.service, visit, runtime: transport(scrambled) }), /no narrative/);
  assert.equal(f.p.groups[0].introPlayed, false);
});

test('valid legacy [[SPEECH]] tag output still parses and delivers', async () => {
  const { f, result } = await approach(legacyProse);
  assert.match(result.story.content, /Mason puts down her chisel/);
  assert.equal(result.dialogue[0].speaker, 'Mason');
  assert.equal(result.dialogue[0].line, line);
  assert.deepEqual(f.p.actors.Mason.dialogue, [future]);
  const parsed = Encounter.readEncounterAnswer(legacyProse, ['Mason'], ['Mason']);
  assert.equal(parsed.format, 'legacy-tags');
});

function fullOriginal() {
  const parts = [];
  const add = (s, ...v) => { parts.push(Array.isArray(s) ? require('retort-js/dist/message').templateContent(s, ...v) : String(s)); };
  Prompts.appendOriginal({ user: add, system: add }, { full: true });
  return parts;
}

for (const model of ['gpt-6-luna', 'retort-v1-dory-hybrid', 'qwen3.5-4b-retort-v1', 'qwen3.5-2b-retort-v1', 'dory2.0-4b-retort-v1']) {
  test(model + ' sends npc-encounter as native structured JSON with the full core system prompt', async t => {
    const prior = Models.current().id;
    t.after(() => Models.restore(prior));
    const bodies = [];
    const client = { chat: { completions: { create: async body => {
      bodies.push(JSON.parse(JSON.stringify(body)));
      return (async function* () {
        const structured = !!body.tools?.length;
        yield { choices: [{ index: 0, delta: structured ? { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'answer', arguments: jsonAnswer } }] } : { content: jsonAnswer }, finish_reason: null }] };
        yield { choices: [{ index: 0, delta: {}, finish_reason: structured ? 'tool_calls' : 'stop' }] };
      })();
    } } } };
    try {
      const models = { ...Models.createModelService({ initial: model, clientFor: () => client }), getLocalClient: () => client, getClient: () => client };
      const runtime = Runtime.createRuntime({ models, client, log() {} });
      const f = fixture(), visit = f.service.visit({ ...f.body, deferIntroductions: true });
      const result = await narrateEncounter({ state: f.state, service: f.service, visit, runtime });
      const encounterBodies = bodies.filter(b => JSON.stringify(b.messages).includes('FIRST CONTACT SCENE'));
      assert.ok(encounterBodies.length >= 1, 'encounter request captured; bodies=' + bodies.length);
      for (const body of encounterBodies) {
        const schema = body.response_format?.json_schema?.schema || body.tools?.[0]?.function?.parameters;
        assert.ok(schema, model + ' structured decoding engaged: ' + JSON.stringify({ rf: body.response_format?.type, tools: !!body.tools, model: body.model }));
        assert.ok(schema.properties?.narrative, model + ' narrative field');
        assert.ok(schema.properties?.speeches, model + ' speeches field');
        const system = body.messages[0];
        assert.equal(system.role, 'system', model);
        assert.ok(system.content.includes(Core.START), model + ' core context');
        for (const part of fullOriginal()) if (part.trim()) assert.ok(system.content.includes(part.trim()), model + ' complete original core prompt');
        assert.doesNotMatch(JSON.stringify(body.messages), /\[\[SPEECH:/, model + ' no tag protocol in prompt');
        console.log('[wire]', model, JSON.stringify({ requestModel: body.model, response_format: body.response_format?.type || null, tools: !!body.tools?.length }));
      }
      assert.equal(result.dialogue[0]?.line, line, model);
      assert.match(result.story.content, /Mason puts down her chisel/, model);
    } finally {
      Models.restore(prior);
    }
  });
}
