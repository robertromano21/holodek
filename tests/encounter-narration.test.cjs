'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const I = require('../assets/dungeonInhabitants');
const Campaign = require('../retort/campaignMemory');
const { narrateEncounter, replayHistory } = require('../retort/encounterNarration');
const { createPopulationService } = require('../retort/roomPopulation');
const { formatStartingCharacterSheet } = require('../retort/initialGameState');

function fixture() {
  const d = { geoKey: '1,0,0', classification: { indoor: true }, layout: { width: 32, height: 32 }, start: { x: 4, y: 4 }, cells: {} };
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) d.cells[`${x},${y}`] = { tile: 'floor', floorHeight: 0, ceilHeight: 6 };
  const profile = { personality: 'Patient and curious.', voice: 'Warm practical observations.', history: 'Carved the old bridge with her sister.', motivation: 'Repair the memorial.' };
  const p = I.createPopulation(d.geoKey, [{ name: 'Mason', allegiance: 'Neutral', dialogue: ['Old stored greeting.'], ...profile }]);
  I.place(p, d);
  // Ordinary meetings are creative exchanges; actual recruitment uses its own verified mechanics.
  p.actors.Mason.recruitable = false;
  const spot = p.actors.Mason.position;
  const body = { geoKey: d.geoKey, runId: 'run', player: { x: spot.x + .5, y: spot.y + 1.5 } };
  const sheet = (Name, State) => formatStartingCharacterSheet({ Name, HP: 20, MaxHP: 20, Level: 1, Race: 'Human', Class: 'Mason', State });
  let text = `Room Name: Bell Hall\nRoom Description: A vaulted hall.\nCoordinates: X: 1, Y: 0, Z: 0\nPC:\n${sheet('Hero', 'Alive')}\nNPCs in Party: None\nMonsters in Room:\n${sheet('Mason', 'Neutral')}\nMonsters Equipped Properties: None\nMonsters State: Neutral\nTurns: 3\nRooms Visited: 2`;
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
    getPersonalNarrative: () => '$.user `I promised to restore the crossing.`\n$.assistant `The ferry keeper entrusted you with the old bell.`' };
  const service = createPopulationService(state);
  return { d, p, state, service, body, memory, archive, leave: () => { coords = { x: 2, y: 0, z: 0 }; } };
}

function transport(content, after = () => {}) {
  const prompts = [], requests = [];
  const run = async fn => {
    const messages = [];
    const add = (parts, ...values) => messages.push(typeof parts === 'string' ? parts : String.raw({ raw: parts }, ...values));
    return fn({ run, user: add, assistant: Object.assign((...args) => add(...args), { generation: async settings => {
      requests.push(settings); prompts.push(...messages); after(); return { content };
    } }) });
  };
  return { prompts, requests, retort: fn => fn, run };
}
const line = 'The keeper entrusted you with the bell. What will you do about the crossing?';
const future = 'My sister did the stonework on that bridge. She would have kept the crossing open.';
const scene = 'Mason puts down her chisel. She holds the memorial stone against her chest and leaves its inscription unfinished.';
const encounterProse = (speech = line) => scene + '\n\nMason turns toward you. "[[SPEECH:"Mason"]]' + speech + '[[/SPEECH]]"\n\n' +
  '[[CHARACTER_DIALOGUE]]' + JSON.stringify({spoken:[{speaker:'Mason',recipient:'PC',attention:'question'}],
    replies:[{speaker:'Mason',lines:[future]}],exchanges:[]}) + '[[/CHARACTER_DIALOGUE]]';
const compact = JSON.stringify({scene,
  topic:'the fate of the crossing',
  turns:[{speaker:'Mason',recipient:'PC',action:'turns toward you.',line,attention:'question'}],
  replies:[{speaker:'Mason',lines:[future]}]});

test('first approach uses the contextual scene and private witnessed context without building a room', async () => {
  const f = fixture(), runtime = transport(encounterProse()), before = JSON.stringify(f.d);
  const visit = f.service.visit({ ...f.body, deferIntroductions: true });
  assert.equal(visit.dialogue.length, 0); assert.equal(visit.encounters.length, 1); assert.equal(f.p.groups[0].introPlayed, false);
  const result = await narrateEncounter({ state: f.state, service: f.service, visit, runtime });
  assert.equal(runtime.requests.length, 1);
  const approach = runtime.prompts.find(text => text.includes('Automatic encounter: the player has just approached'));
  assert.ok(approach, 'Expected the approach prompt.');
  assert.match(approach, /^Write an interactive fiction adventure without using any \*'s/);
  assert.match(approach, /Do not type commands on behalf of the player/);
  assert.match(approach, /monsters in the current room/);
  const approachLive = runtime.prompts.find(text => text.startsWith('Current room: Bell Hall.'));
  assert.ok(approachLive, 'Expected the live encounter context.');
  assert.ok(runtime.prompts.indexOf(approach) < runtime.prompts.indexOf(approachLive));
  assert.match(approachLive, /Current Game Console \(authoritative\): Room Name: Bell Hall/);
  assert.match(approachLive, /the player has just approached these existing residents: \["Mason"\]/);
  assert.ok(runtime.prompts.some(text => text.includes('The ferry keeper entrusted you with the old bell.')));
  assert.ok(runtime.prompts.some(text => text.includes('These provide Grave Master continuity')));
  assert.ok(runtime.prompts.some(text => text.includes('Answer with one JSON object matching the requested schema')));
  assert.ok(runtime.requests[0].parameters?.narrative && runtime.requests[0].parameters?.speeches);
  assert.equal(runtime.requests[0].component, 'npc-encounter');
  assert.match(result.story.content, /Mason puts down her chisel/); assert.equal(result.dialogue[0].line, line);
  assert.deepEqual(result.story.dialogue.map(({speaker,line,recipient,attribution})=>({speaker,line,recipient,attribution})),
    [{speaker:'Mason',line,recipient:'PC',attribution:'labelled'}]);
  assert.deepEqual(f.p.actors.Mason.dialogue,[future]);
  assert.ok(!result.story.content.includes(future));
  assert.equal(JSON.stringify(f.d), before); assert.equal(f.p.groups[0].introPlayed, true);
  assert.ok(f.memory.characters.Mason.recent.includes(line));
  assert.ok(f.memory.recent.some(row=>row.speaker==='Mason'&&row.recipient==='PC'));
  assert.ok(Campaign.exportRecords(f.state).some(row => row.kind === 'dialogue' && row.speaker === 'Mason' && row.recipient==='PC' && row.text.includes('crossing')));
  assert.ok(Campaign.dialogueContext(f.state,[{name:'Mason'}],'crossing').flatMap(row=>row.memories).some(row=>row.speaker==='Mason'&&row.recipient==='PC'));
  assert.ok(Campaign.exportRecords(f.state).some(row => row.kind === 'room-history'));
  assert.equal(f.service.visit({ ...f.body, deferIntroductions: true }).encounters.length, 0);
});

test('a late encounter result cannot spend an introduction or create memories after leaving the room', async () => {
  const f = fixture(), runtime = transport(encounterProse(), f.leave), visit = f.service.visit({ ...f.body, deferIntroductions: true });
  const result = await narrateEncounter({ state: f.state, service: f.service, visit, runtime });
  assert.equal(result.stale, true); assert.equal(result.story, undefined);
  assert.equal(f.p.groups[0].introPlayed, false); assert.deepEqual(f.memory.recent, []);
  assert.deepEqual(f.p.actors.Mason.dialogue,['Old stored greeting.']);
});

test('a new group member gets a first encounter while a familiar resident may continue the exchange',async()=>{
  const f=fixture(),group=f.p.groups[0],record=f.p.actors.Mason;
  f.service.visit({...f.body,deferIntroductions:true});
  I.noteSpoken(f.p,[{speaker:'Mason',line:'Hello, traveler.'}],true);
  assert.deepEqual(group.introducedNames,['Mason']);
  const spot={x:record.position.x+1,y:record.position.y};
  f.p.actors.Restorer={...record,name:'Restorer',position:spot,encounteredAt:0,dialogue:['Hello.'],dialogueIndex:0};
  group.members.push('Restorer');
  const roster=JSON.parse(f.state.getCombatCharactersString());
  roster.push({name:'Restorer',type:'monster',hp:20,mazeX:spot.x,mazeY:spot.y,mazeRoomKey:f.d.geoKey});
  f.state.setCombatCharactersString(JSON.stringify(roster));
  const visit=f.service.visit({...f.body,deferIntroductions:true});
  assert.deepEqual(visit.encounters[0].names,['Restorer']);
  assert.deepEqual(visit.encounters[0].present,['Mason','Restorer']);
  const prose = 'Restorer takes the other end of the memorial stone.\n\nRestorer says, "[[SPEECH:"Restorer"]]I can hold it while you set the letters.[[/SPEECH]]"';
  const runtime = transport(prose);
  const result = await narrateEncounter({ state: f.state, service: f.service, visit, runtime });
  assert.equal(runtime.requests.length, 1);
  const firstContact = runtime.prompts.find(text => text.startsWith('FIRST CONTACT SCENE:'));
  assert.ok(firstContact, 'Expected the first-contact prompt.');
  assert.match(firstContact, /Every character has free will and agency and may speak their mind/);
  assert.match(firstContact, /Introductions belong only to newly approached residents: \["Restorer"\]/);
  assert.match(firstContact, /Other nearby residents: \["Mason"\]/);
  assert.match(firstContact, /They may react or continue a relevant exchange without introducing themselves again/);
  assert.ok(runtime.prompts.some(text => text.includes('Only these nearby characters may speak: ["Mason","Restorer"]')));
  assert.deepEqual(result.dialogue.map(row => row.speaker), ['Restorer']);
  assert.deepEqual(group.introducedNames, ['Mason','Restorer']);
});

test('failed story generation leaves the introduction unspent instead of substituting a canned greeting', async () => {
  const f = fixture(), visit = f.service.visit({ ...f.body, deferIntroductions: true });
  await assert.rejects(narrateEncounter({ state: f.state, service: f.service, visit, runtime: transport('') }), /no narrative or no speech/);
  assert.equal(f.p.groups[0].introPlayed, false); assert.deepEqual(f.memory.recent, []);
});

test('Luna, Qwen and Dory share the full-story first encounter, answered as schema-constrained JSON',async t=>{
  const Models=require('../retort/gameModels'),prior=Models.current().id;
  t.after(()=>Models.restore(prior));
  for(const model of ['gpt-6-luna','grok-4.20-0309-non-reasoning','qwen3.5-0.8b','qwen3.5-2b','qwen3.5-4b','qwen3.5-9b','qwen3.5-hybrid','dory2.0-4b','holodek-1']){
    Models.restore(model);
    const shortContext = model === 'holodek-1';
    const f=fixture(),runtime=transport(shortContext ? compact : encounterProse()),visit=f.service.visit({...f.body,deferIntroductions:true});
    const result=await narrateEncounter({state:f.state,service:f.service,visit,runtime});
    assert.equal(runtime.requests.length,1,model);
    assert.equal(!!runtime.requests[0].parameters,true,model);
    if (!shortContext) assert.deepEqual(runtime.requests[0].parameters.speeches.type[0].type.speaker.enum, ['Mason'], model);
    assert.ok(runtime.prompts.some(text=>text.includes(shortContext ? 'Turn rules:' : 'Write an interactive fiction adventure')),model);
    assert.ok(runtime.prompts.some(text=>text.includes(shortContext ? 'FINAL STORY RESPONSE' : 'narrative is the encounter told in flowing prose first as a short, natural scene of conversation')),model);
    if (!shortContext) assert.ok(runtime.prompts.some(text =>
      text.startsWith('FIRST CONTACT SCENE: Every character has free will and agency and may speak their mind.')), model);
    assert.ok(runtime.prompts.some(text=>text.includes('Separate short paragraphs with blank lines')),model);
    assert.equal(result.dialogue[0].line,line,model);
  }
});

test('the full encounter delivers long authored speech through every subtitle card', async () => {
  const speech = Array.from({ length: 34 }, (_, i) => `My sister kept her ${i + 1}st drawing of the bridge in an ashwood box.`).join(' ');
  const f = fixture(), runtime = transport(encounterProse(speech));
  const visit = f.service.visit({ ...f.body, deferIntroductions: true });
  const result = await narrateEncounter({ state: f.state, service: f.service, visit, runtime });
  assert.equal(result.story.dialogue[0].line, speech);
  assert.equal(I.splitSpeech(result.story.dialogue[0].line).join(' '), speech);
  assert.match(result.story.content, /34st drawing of the bridge/);
});

test('history replay preserves multiline conversation roles without truncating to the old cache excerpt', () => {
  const messages = [], $ = { user: content => messages.push(['user', content]), assistant: content => messages.push(['assistant', content]) };
  const long = 'An earlier promise. '.repeat(200);
  replayHistory($, '$.user `A question.`\n$.assistant `' + long + '\nThe answer continues.`');
  assert.equal(messages.length, 2); assert.equal(messages[0][0], 'user');
  assert.equal(messages[1][0], 'assistant'); assert.ok(messages[1][1].includes(long));
});
