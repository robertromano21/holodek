'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Narration = require('../retort/holodekNarration');
const Work = require('../retort/holodekRoomWork');
const Inhabitants = require('../assets/dungeonInhabitants');

test('party opening arrival requires at least one party speaker in story-scene', async () => {
  const origRequest = Work.request;
  let capturedSchema = null;
  let capturedPrompt = '';
  let capturedValidate = null;
  Work.request = async ($, component, schema, prompt, validate) => {
    if (component === 'story-scene') {
      capturedSchema = schema;
      capturedPrompt = prompt;
      capturedValidate = validate;
      const candidate = { prose: 'Ash drifts across the cracked portico while Mortacia checks the lintel.', speakers: ['Mortacia'] };
      return validate(candidate);
    }
    if (component === 'npc-live-speech') {
      return { line: 'Keep your eyes on the rafters, Benedict. Something moved up there.' };
    }
    return { lines: ['The air tastes of cinder.'] };
  };
  try {
    const out = await Narration.generate({}, {
      consoleText: 'Room Name: Ruined Temple\nRoom Description: A cracked portico overlooking ash.',
      userInput: '',
      initialArrival: true,
      enteringRoom: true,
      audibleNames: ['Mortacia', 'Muogar'],
      characters: [
        { name: 'Mortacia', partyMember: true, allegiance: 'Friendly', job: 'Bard', activity: 'watching the shadows' },
        { name: 'Muogar', partyMember: true, allegiance: 'Friendly', job: 'Warrior', activity: 'gripping his axe' }
      ],
      socialInteractions: []
    });
    assert.ok(capturedSchema, 'story-scene schema should be captured');
    assert.equal(capturedSchema.speakers.minItems, 1, 'party opening arrival should require minItems: 1');
    assert.match(capturedPrompt, /PARTY ARRIVAL:/, 'prompt should include PARTY ARRIVAL guidance');
    assert.throws(() => capturedValidate({ prose: 'Silent room.', speakers: [] }), /party companion/i, 'validator should reject empty speakers on party arrival');
    assert.match(out.content, /Mortacia/, 'compiled story should include party speaker');
  } finally {
    Work.request = origRequest;
  }
});

test('solo opening arrival still permits speakers: []', async () => {
  const origRequest = Work.request;
  let capturedSchema = null;
  Work.request = async ($, component, schema, prompt, validate) => {
    if (component === 'story-scene') {
      capturedSchema = schema;
      return validate({ prose: 'You stand alone beneath the broken arch.', speakers: [] });
    }
    return { lines: [] };
  };
  try {
    const out = await Narration.generate({}, {
      consoleText: 'Room Name: Ruined Temple\nRoom Description: A cracked portico.',
      userInput: '',
      initialArrival: true,
      enteringRoom: true,
      audibleNames: [],
      characters: [],
      socialInteractions: []
    });
    assert.equal(capturedSchema.speakers.minItems, 0, 'solo arrival should keep minItems: 0');
    assert.match(out.content, /broken arch/);
  } finally {
    Work.request = origRequest;
  }
});

test('immediate room-entry dialogue-cache seed triggers when encountered party has 0 queued lines', () => {
  const pop = {
    geoKey: '0,0,0',
    lastDialogueRefreshAt: 0,
    actors: {},
    companions: { Mortacia: { name: 'Mortacia', dialogue: [], dialogueIndex: 0 } },
    dialogueQueue: []
  };
  const roster = [{ name: 'Mortacia', type: 'npc', hp: 20, allegiance: 'Friendly' }];
  assert.equal(Inhabitants.dialogueRefreshDelay(pop, roster), 0, '0 unread lines should yield 0ms refresh delay');

  const rwuSrc = fs.readFileSync(path.join(__dirname, '..', 'retort', 'retortWithUserInput.js'), 'utf8');
  assert.match(rwuSrc, /population.dialogueResumePending = true;/, 'retortWithUserInput should mark entry rooms needing dialogue seed');
  assert.match(rwuSrc, /needsDialogueSeed/, 'runNpcAutonomyTick should allow immediate seed when no unread lines exist');

  const srvSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srvSrc, /needsInitialDialogueSeed/, 'server.js should allow initial dialogue seed without 5-min global throttle');

  const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'assets', 'dungeonLifeUi.js'), 'utf8');
  assert.match(uiSrc, /encounteredNearby/, 'dungeonLifeUi should arm immediate entry dialogue-cache fetch');
});
