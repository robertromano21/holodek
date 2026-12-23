'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const P = require('../assets/physicalPuzzles'), I = require('../assets/dungeonInhabitants');
const Actions = require('../retort/physicalPuzzleActions'), Feedback = require('../assets/actionFeedback');
const State = require('../retort/adjudicationState'), Progress = require('../retort/questProgress');
const { parseSheets } = require('../assets/partyRoster');
const { buildInitialGameConsole, buildInitialWorldConsole } = require('../retort/initialGameState');
const source = fs.readFileSync('retort/retortWithUserInput.js', 'utf8').replace(/\r\n/g, '\n');
const slice = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const helpers = slice('async function tryPhysicalPuzzleAction(', 'async function tryDungeonDoorAction(');
const readableHelpers=slice('async function tryReadableItemAction(', 'async function tryPhysicalPuzzleAction(');
const commit = slice('function processGameUpdate(', 'async function adjudicateActionWithCodeInterpreter(');
const dispatch = slice('  // Mechanical puzzle commands never enter a model session', "  let dialogueParts = personalNarrative.split");
const quiet = { log() {}, info() {}, warn() {}, error() {} };

function fixture(kind = 'alignment', puzzle) {
  // A fixed alignment fixture makes the completion boundary easy to test.
  const p = puzzle || P.compile({ kind, title: 'Archive', context: 'The instrument seals a cabinet.', lore: 'An old route is recorded within.',
    controls: ['West', 'East'].map((name, index) => ({ id: name.toLowerCase(), label: `${name} ${kind === 'alignment' ? 'dial' : 'button'}`,
      mark: ['Crown', 'Eye'][index], options: ['Sun', 'Moon', 'Wave'], initial: 0, goal: index + 1 })), order: ['west', 'east'] });
  const dungeon = { geoKey: '0,0,0', layout: { width: 32, height: 32 }, start: { x: 16, y: 16 },
    classification: { indoor: true }, tiles: {}, cells: {}, sceneObjects: [], _geometryStamp: 'initial' };
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) dungeon.cells[`${x},${y}`] =
    { tile: !x || !y || x === 31 || y === 31 ? 'wall' : 'floor', floorHeight: 0, ceilHeight: 3 };
  P.install(dungeon, { puzzleMechanism: p });
  const prose = P.prose(p);
  const state = { dungeon, text: buildInitialGameConsole(buildInitialWorldConsole().console,
    { Name: 'Hero', HP: 30, MaxHP: 30, XP: 100 }, [])
    .replace('Puzzle in Room: None', `Puzzle in Room: ${prose.description}`).replace('Puzzle Solution: None', `Puzzle Solution: ${prose.solution}`),
    database: { '0,0,0': { objects: [], exits: {}, puzzleMechanism: { ...p, state: P.initialState(p) } } },
    roster: [{ name: 'Hero', type: 'pc', hp: 30, xp: 100, mazeRoomKey: '0,0,0' }], events: [], narrationCalls: 0 };
  const sharedState = { getLastCoords: () => ({ x: 0, y: 0, z: 0 }), getDungeonRunId: () => 'run',
    getRoomDungeon: () => state.dungeon, setRoomDungeon: (_coords, d) => state.dungeon = d,
    getRoomNameDatabase: () => JSON.stringify(state.database), setRoomNameDatabase: value => state.database = JSON.parse(value),
    getCombatCharactersString: () => JSON.stringify(state.roster), setCombatCharactersString: value => state.roster = JSON.parse(value),
    getUpdatedGameConsole: () => state.text, setUpdatedGameConsole: value => state.text = value };
  const context = { sharedState, directCombat: false, Inhabitants: I, PhysicalPuzzles: P, ActionFeedback: Feedback, preparePhysicalPuzzleAction: Actions.prepare,
    require: require('node:module').createRequire(require.resolve('../retort/retortWithUserInput')),
    StoryPrompts: { isHolodek1: () => false },
    ReadableItems:require('../assets/readableItems'),prepareReadableAction:require('../retort/readableActions').prepare,
    bindPhysicalPuzzleTask: Actions.bindTask, ...Progress, applyAdditionalOutcomes: State.applyAdditionalOutcomes, parseSheets,
    console: quiet, broadcast: event => state.events.push(event),
    finalizeRoomDungeon: (_key, d) => ({ ...d, _geometryStamp: `revision-${d.physicalPuzzle.state.revision}` }) };
  const build = vm.compileFunction(`let updatedGameConsole = sharedState.getUpdatedGameConsole(); let roomNameDatabaseString = '';
    ${commit}\n${readableHelpers}\n${helpers}
    return async function(userInput, options = {}) { ${dispatch}
      state.narrationCalls++; return { newlyCompleted: physicalPuzzleResult }; };`, [...Object.keys(context), 'state']);
  const command = build(...Object.values(context), state);
  async function act(id, input) {
    const f = state.dungeon.physicalPuzzle.fixtures.find(f => f.id === id), [x, y] = f.key.split(',').map(Number);
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => state.dungeon.cells[`${x + dx},${y + dy}`]?.tile === 'floor');
    Object.assign(state.roster[0], { mazeX: x + dx, mazeY: y + dy });
    return command(input || P.command(p, f));
  }
  return { state, p, act, command };
}

test('the real physical command path returns reads turns invalid settings and repeat solves before any model session', async () => {
  const f = fixture();
  const read = await f.act('plaque'); assert.equal(read.actionOnly, true); assert.match(read.content, /relief/);
  const bad = await f.act('west', 'set West dial to nonsense'); assert.equal(bad.actionOnly, true); assert.match(bad.content, /not on this control/);
  assert.equal(f.state.database['0,0,0'].puzzleMechanism.state.revision, 0);
  const moved = await f.act('west', 'set West dial to Moon'); assert.equal(moved.actionOnly, true);
  assert.equal(f.state.database['0,0,0'].puzzleMechanism.state.revision, 1);
  assert.equal(f.state.narrationCalls, 0); assert.equal(f.state.roster[0].xp, 100);
  assert.ok(f.state.events.some(event => event.type === 'dungeonCellUpdate'));
  const solved = await f.act('east', 'set East dial to Wave');
  assert.equal(solved.newlyCompleted.completed, true); assert.equal(f.state.narrationCalls, 1);
  assert.equal(f.state.roster[0].xp, 350);
  assert.equal(f.state.database['0,0,0'].puzzleMechanism.state.status, 'complete');
  assert.equal(f.state.events.filter(event => event.kind === 'puzzle-complete').length, 1);
  const again = await f.act('east'); assert.equal(again.actionOnly, true); assert.match(again.content, /already solved/);
  await f.act('receiver'); assert.equal(f.state.narrationCalls, 1); assert.equal(f.state.roster[0].xp, 350);
});

test('a saved winch with an old fresco caption ID still moves and inspects its gate locally', async () => {
  const outputLabel = 'The gate creaks open revealing a passage.';
  const story = 'a'.repeat(239);
  const p = P.compile({ kind: 'channels', moduleKit: 'wooden_winch', arrangement: 'staggered', clueStyle: 'woven_banner',
    title: 'Temple Winch', context: 'A wooden winch controls the temple gate.', lore: 'A record lies beyond the gate.', outputLabel,
    controls: [{ id: 'west', label: 'West lever', mark: 'Sun', initial: 0, goal: 1 },
      { id: 'east', label: 'East lever', mark: 'Moon', initial: 0, goal: 1 }],
    roomArt: [{ kind: 'fresco', surface: 'wall', label: 'Temple Fresco', description: 'The temple founders.', motifs: ['human'],
      figures: [{ subject: 'human', pose: 'standing', story: `${story} tail` }] }] });
  assert.equal(p.roomArt[0].figures[0].story, `${story} tail`);
  assert.deepEqual(P.compile(p), p);

  // The old validator truncated the caption at a space and hashed the result.
  const legacy = structuredClone(p);
  legacy.roomArt[0].figures[0].story = `${story} `;
  legacy.id = 'mechanism:f8f76991';
  assert.notEqual(legacy.id, p.id);
  const rebuilt = fixture('channels', legacy);
  assert.equal(rebuilt.state.dungeon.physicalPuzzle.definition.id, legacy.id);

  const f = fixture('channels', P.compile(legacy)), saved = f.state.database['0,0,0'].puzzleMechanism;
  const originalState = saved.state;
  f.state.database['0,0,0'].puzzleMechanism = { ...legacy, state: originalState };
  const inspect = await f.act('receiver', `inspect ${outputLabel}`);
  assert.match(inspect.content, /counterweight gate is dormant/);

  originalState.revision++;
  assert.match((await f.act('west')).content, /mechanism changed/);
  originalState.revision--;
  assert.match((await f.act('west')).content, /West lever moves to open/);
  assert.equal(f.state.database['0,0,0'].puzzleMechanism.id, legacy.id);
  assert.equal(f.state.dungeon.physicalPuzzle.state.revision, 1);
  assert.equal(f.state.narrationCalls, 0);
  const solved = await f.act('east');
  assert.equal(solved.newlyCompleted.completed, true);
  assert.equal(f.state.roster[0].xp, 350);
});

test('mechanical dispatch occurs before both quest generation and the main Retort session', () => {
  assert.ok(source.indexOf('// Mechanical puzzle commands') < source.indexOf('    return await run(gameRetort(async ($) => {'));
  assert.ok(source.indexOf('// Mechanical puzzle commands') < source.indexOf('await $.run($ => generateQuest($))'));
  assert.equal((source.match(/await tryPhysicalPuzzleAction\(userInput\)/g) || []).length, 1);
  assert.match(source, /if \(!physicalPuzzleResult && !roomDescriptionGenerated/);
});

test('completion narration failure returns the committed mechanical result rather than re-running or rolling back', async () => {
  const f = fixture(); await f.act('west', 'set West dial to Moon');
  const solved = await f.act('east', 'set East dial to Wave');
  const start = source.indexOf("    } catch (error) {\n      if (!physicalPuzzleResult?.completed) throw error;");
  const fallback = source.slice(start + '    } '.length, source.indexOf('//    await restartGameServer2();', start));
  const ctx = { physicalPuzzleResult: solved.newlyCompleted, console: quiet,
    physicalPuzzleResponse: result => ({ content: result.narrative, console: f.state.text }) };
  const response = await vm.runInNewContext(`(async()=>{try { throw Error('API unavailable'); } ${fallback}})()`, ctx);
  assert.match(response.content, /250 XP/); assert.match(response.console, /XP: 350/);
  assert.equal(f.state.database['0,0,0'].puzzleMechanism.state.status, 'complete');
});

test('a reachable dial previews instantly, rolls back on rejection, and retains an acknowledged server delta', () => {
  const f = fixture(), d = f.state.dungeon, fixtureWest = d.physicalPuzzle.fixtures.find(row => row.id === 'west');
  const [x, y] = fixtureWest.key.split(',').map(Number);
  const position = [[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dy]) => ({ x: x+dx+.5, y: y+dy+.5 }))
    .find(p => P.inReach(d,p,fixtureWest));
  assert.ok(position);
  const initial = d.physicalPuzzle, stamp = d._geometryStamp;
  const predicted = P.previewAction(d, 'set West dial to Moon', position);
  assert.ok(predicted); assert.equal(d.physicalPuzzle.state.values[0], 1);
  assert.equal(d._geometryStamp, stamp); assert.equal(f.state.database['0,0,0'].puzzleMechanism.state.revision, 0);
  assert.equal(predicted.rollback(), true); assert.equal(d.physicalPuzzle, initial);
  const second = P.previewAction(d, 'set West dial to Moon', position);
  d.physicalPuzzle = structuredClone(second.delta.physicalPuzzle);
  assert.equal(second.rollback(), false); assert.equal(d.physicalPuzzle.state.revision, 1);
});
