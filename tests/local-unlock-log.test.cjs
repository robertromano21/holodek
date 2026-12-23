'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'assets/game.js'), 'utf8');
const helpers = source.slice(source.indexOf('function displayLocalCommandResult('), source.indexOf('const roomDatabaseSyncClient'));
const command = source.slice(source.indexOf('async function chatbotprocessinput('), source.indexOf('//const sharedState', source.indexOf('async function chatbotprocessinput(')));

function fixture(value, exits, inventory = ['sepulchral key']) {
  const input = { value }, chat = { innerHTML: 'Prior adventure.' }, visible = { innerHTML: '' }, background = { innerHTML: '' };
  const intervals = new Map(); let timer = 0;
  const context = { console: { log() {} }, window: { CommandIntent: require('../assets/commandIntent'), dungeonRunId: 'run', LocalExitSync: { queue(event) { context.unlock = event; } } },
    currentCoordinates: { x: 0, y: 0, z: 0 }, inventory, roomNameDatabase: new Map([['0,0,0', { exits }]]),
    roomDatabaseSyncClient: {}, roomConversationHistories: {}, coordinatesToString: () => '0,0,0',
    document: { getElementById: id => id === 'chatuserinput' ? input : chat },
    localStorage: { getItem: () => 'test' }, getPromptsAndResponsesForConversation: async () => [],
    mapToPlainObject: map => Object.fromEntries(map), refreshConsoleExitStatus() {}, scrollToBottom() {},
    syncGameLogTranscript: () => visible.innerHTML = chat.innerHTML,
    syncBackgroundChatLog: () => background.innerHTML = chat.innerHTML,
    updateChatLog: () => { throw Error('Do not publish the temporary Loading transcript before the final result.'); },
    setInterval: fn => { intervals.set(++timer, fn); return timer; }, clearInterval: id => intervals.delete(id),
    fetch: () => { throw Error('A local unlock should not generate an LLM request.'); } };
  vm.runInNewContext(helpers + '\n' + command, context);
  return { context, chat, visible, background, intervals };
}

for (const status of ['locked', 'sealed']) test(`unlocking the southeast ${status} door replaces Loading and synchronizes both Game Logs`, async () => {
  const exit = { status, key: 'sepulchral key' }, f = fixture('unlock door with sepulchral key', { southeast: exit });
  await f.context.chatbotprocessinput();
  assert.equal(exit.status, 'open'); assert.equal(exit.key, null);
  assert.equal(f.context.unlock.direction, 'southeast'); assert.equal(f.context.unlock.keyName, 'sepulchral key');
  assert.match(f.visible.innerHTML, new RegExp(`The southeast exit has been ${status === 'sealed' ? 'unsealed' : 'unlocked'} using the sepulchral key`));
  assert.equal(f.visible.innerHTML, f.chat.innerHTML); assert.equal(f.background.innerHTML, f.chat.innerHTML);
  assert.doesNotMatch(f.chat.innerHTML, /Loading/); assert.equal(f.intervals.size, 0);
  assert.equal(f.context.window.keepAliveInterval, null);
});

for (const value of ['unlock door', 'unlock door with wrong key', 'unlock door with unknown key']) test(`a rejected local unlock is logged without a lingering Loading timer: ${value}`, async () => {
  const exit = { status: 'locked', key: 'sepulchral key' }, f = fixture(value, { southeast: exit }, ['sepulchral key', 'wrong key']);
  await f.context.chatbotprocessinput();
  assert.equal(exit.status, 'locked'); assert.equal(f.intervals.size, 0);
  assert.equal(f.visible.innerHTML, f.chat.innerHTML); assert.doesNotMatch(f.visible.innerHTML, /Loading/);
});

test('unlocking where there is no lock also completes the local log update', async () => {
  const f = fixture('unlock door with sepulchral key', { southeast: { status: 'open' } });
  await f.context.chatbotprocessinput();
  assert.match(f.visible.innerHTML, /There is no locked exit here/); assert.equal(f.intervals.size, 0);
});

test('unlock events survive stale snapshots and retry after a connection failure', async () => {
  const { createLocalExitSync } = require('../assets/roomDatabaseSync');
  const event = { runId: 'run', roomKey: '0,0,0', direction: 'southeast', keyName: 'key', targetCoordinates: '1,-1,0', previousStatus: 'locked' };
  let calls = 0;
  const sync = createLocalExitSync({ send: async e => {
    if (++calls === 1) throw Error('offline');
    return { ...e, status: 'open' };
  } });
  assert.equal(await sync.queue(event), false);
  const exit = { status: 'locked', key: 'key', targetCoordinates: '1,-1,0' };
  assert.equal(sync.overlay(new Map([['0,0,0', { exits: { southeast: exit } }]]), 'run'), true);
  assert.equal(exit.status, 'open');
  assert.equal(await sync.flush('run'), true);
  assert.equal(await sync.flush('run'), true);
  assert.equal(calls, 2);
});

test('the server commits the exact unlock without replacing unrelated room state or consuming a key', () => {
  const { applyLocalExitUnlock } = require('../retort/adjudicationState');
  let db = { '0,0,0': { exits: { southeast: { status: 'sealed', key: 'key', targetCoordinates: '1,-1,0', questGateId: 'gate', locked: true } } }, '1,-1,0': { name: 'Field' } };
  let text = 'Inventory: key, sword\nAdjacent Rooms: southeast: Field (sealed)\n';
  const state = { getLastCoords: () => ({ x: 0, y: 0, z: 0 }), getDungeonRunId: () => 'run',
    getRoomNameDatabase: () => JSON.stringify(db), setRoomNameDatabase: value => db = JSON.parse(value),
    getUpdatedGameConsole: () => text, setUpdatedGameConsole: value => text = value };
  const event = { runId: 'run', roomKey: '0,0,0', direction: 'southeast', keyName: 'key', targetCoordinates: '1,-1,0' };
  assert.throws(() => applyLocalExitUnlock(state, { ...event, keyName: 'wrong' }), /required key/);
  assert.throws(() => applyLocalExitUnlock(state, { ...event, runId: 'old' }), /different adventure/);
  const receipt = applyLocalExitUnlock(state, event);
  assert.equal(receipt.status, 'open');
  assert.deepEqual(applyLocalExitUnlock(state, event), receipt);
  assert.deepEqual(db['0,0,0'].exits.southeast, { status: 'open', key: null, targetCoordinates: '1,-1,0', questGateId: 'gate', locked: false });
  assert.equal(db['1,-1,0'].name, 'Field');
  assert.match(text, /Inventory: key, sword/);
  assert.doesNotMatch(text, /sealed/);
});

// Regression: refreshConsoleExitStatus used to read the out-of-scope updatedGameConsole and throw
// "ReferenceError: updatedGameConsole is not defined", which aborted the instant unlock before LocalExitSync.queue.
const refreshSource = source.slice(source.indexOf('function consoleAdjacentRooms('), source.indexOf('function consoleExitDestinationName('));

function liveFixture(value, exits, inventory = ['adjudication']) {
  const input = { value }, chat = { innerHTML: 'Prior adventure.' };
  const label = { textContent: 'east: Cobblestone Ashfields (sealed)' };
  const container = { dataset: { consoleGeoKey: '0,0,0' }, querySelector: sel => sel === '[data-adjacent-rooms]' ? label : null };
  const queued = [];
  const context = { console: { log() {} },
    window: { CommandIntent: require('../assets/commandIntent'), dungeonRunId: 'run', DungeonInhabitants: require('../assets/dungeonInhabitants'),
      latestUpdatedData: { adjacentRooms: 'east: Cobblestone Ashfields (sealed)' },
      LocalExitSync: { queue(event) { queued.push(event); } } },
    currentCoordinates: { x: 0, y: 0, z: 0 }, inventory,
    roomNameDatabase: new Map([['0,0,0', { name: 'Ruined Temple Entrance', exits }], ['1,0,0', { name: 'Cobblestone Ashfields' }], ['-1,0,0', { name: 'Shale Vent Shaft' }]]),
    roomDatabaseSyncClient: {}, roomConversationHistories: {}, coordinatesToString: c => [c.x, c.y, c.z].join(','),
    document: { getElementById: id => id === 'chatuserinput' ? input : id === 'phaser-container' ? container : chat },
    localStorage: { getItem: () => 'test' }, getPromptsAndResponsesForConversation: async () => [],
    mapToPlainObject: map => Object.fromEntries(map), syncDungeonExitNavigation() {}, scrollToBottom() {},
    syncGameLogTranscript() {}, syncBackgroundChatLog() {},
    updateChatLog: () => { throw Error('unexpected updateChatLog'); },
    setInterval: () => 1, clearInterval() {},
    fetch: () => { throw Error('A local unlock should not generate an LLM request.'); } };
  vm.runInNewContext(refreshSource + '\n' + helpers + '\n' + command, context);
  return { context, chat, label, queued };
}

test('refreshConsoleExitStatus updates the rendered Adjacent Rooms label without an out-of-scope console variable', () => {
  const f = liveFixture('', { east: { status: 'open', targetCoordinates: '1,0,0' } });
  assert.doesNotThrow(() => f.context.refreshConsoleExitStatus());
  assert.equal(f.label.textContent, 'east: Cobblestone Ashfields');
  assert.equal(f.context.window.latestUpdatedData.adjacentRooms, 'east: Cobblestone Ashfields');
});

for (const value of ['open door with adjudication', 'unlock door with adjudication']) test('instant browser unlock of the east sealed door refreshes the console and syncs to the server: ' + value, async () => {
  const east = { status: 'sealed', key: 'adjudication', targetCoordinates: '1,0,0', locked: true };
  const f = liveFixture(value, { east, west: { status: 'open', targetCoordinates: '-1,0,0' } });
  await f.context.chatbotprocessinput();
  assert.equal(east.status, 'open'); assert.equal(east.key, null); assert.equal(east.locked, false);
  assert.equal(f.queued.length, 1);
  const event = f.queued[0];
  assert.deepEqual([event.runId, event.roomKey, event.direction, event.keyName, event.targetCoordinates, event.previousStatus, { ...event.previousFlags }],
    ['run', '0,0,0', 'east', 'adjudication', '1,0,0', 'sealed', { locked: true }]);
  assert.equal(f.label.textContent, 'east: Cobblestone Ashfields, west: Shale Vent Shaft');
  assert.equal(f.context.window.latestUpdatedData.adjacentRooms, f.label.textContent);
  assert.match(f.chat.innerHTML, /The east exit has been unsealed using the adjudication/);
  assert.equal(JSON.parse(f.context.roomNameDatabaseString)['0,0,0'].exits.east.status, 'open');
});

test('a server rejection rolls the east exit back and refreshes the console without throwing', async () => {
  const { createLocalExitSync } = require('../assets/roomDatabaseSync');
  const east = { status: 'sealed', key: 'adjudication', targetCoordinates: '1,0,0', locked: true };
  const f = liveFixture('open door with adjudication', { east });
  const start = source.indexOf('  onRejected(event, error) {');
  const end = source.indexOf('\n  }\n});', start) + '\n  }'.length;
  const rollbackSource = source.slice(start, end);
  assert.match(rollbackSource, /refreshConsoleExitStatus\(\)/);
  const onRejected = new Function('roomNameDatabase', 'mapToPlainObject', 'refreshConsoleExitStatus', 'updateChatLog', 'console', 'window',
    'let roomNameDatabasePlainObject, roomNameDatabaseString; return {' + rollbackSource + '};')(
    f.context.roomNameDatabase, f.context.mapToPlainObject, f.context.refreshConsoleExitStatus, () => {}, { warn() {} }, f.context.window).onRejected;
  const sync = createLocalExitSync({ send: async () => { throw Object.assign(Error('The party does not possess the required key.'), { retryable: false }); }, onRejected });
  f.context.window.LocalExitSync = sync;
  await f.context.chatbotprocessinput();
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.equal(east.status, 'sealed'); assert.equal(east.key, 'adjudication'); assert.equal(east.locked, true);
  assert.match(f.label.textContent, /east: Cobblestone Ashfields \(sealed\)/);
});
