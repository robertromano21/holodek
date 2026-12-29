'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), os = require('node:os');
const Warehouse = require('../retort/ramkvWarehouse');
const Core = require('../retort/coreNarrativeContext');
const shared = require('../sharedState');

const source = fs.readFileSync(path.join(__dirname, '../retort/retortWithUserInput.js'), 'utf8').replace(/\r\n/g, '\n');
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'turn loop section exists: ' + start);
  return source.slice(a, b);
}
const beginCode = section('// RAM-KV turn archive: register static prefix', '// End RAM-KV prefix registration');
const endCode = section('// RAM-KV turn archive: append completed turn', '// End RAM-KV completed turn');

async function setup(t, { offline = false } = {}) {
  const saved = { url: process.env.HOLODEK_RAMKV_URL, enabled: process.env.HOLODEK_RAMKV_ENABLED };
  t.after(() => {
    for (const [key, value] of [['HOLODEK_RAMKV_URL', saved.url], ['HOLODEK_RAMKV_ENABLED', saved.enabled]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  delete process.env.HOLODEK_RAMKV_ENABLED;
  const calls = [];
  const control = { offline, release: null };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holodek-ramkv-turn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fetch = async (url, init) => {
    const endpoint = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, endpoint, body });
    if (control.offline) throw new Error('connect ECONNREFUSED');
    if (control.release) await control.release;
    let value = {};
    if (endpoint === '/health') value = { status: 'ok' };
    else if (endpoint === '/tokenize') value = { tokens: Array.from({ length: Math.ceil(body.content.length / 4) }, (_, i) => i) };
    else if (endpoint === '/ramkv/stats') value = { enabled: true, n_virtual_tokens: 100, n_hot_tokens: 100 };
    else if (endpoint === '/ramkv/save' || endpoint === '/ramkv/load') {
      if (endpoint === '/ramkv/save') fs.writeFileSync(body.path, 'test');
      value = { ok: true, tokens_restored: true };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(value) };
  };
  const wh = Warehouse.createWarehouseClient({ fetch, saveDir: dir });
  // Derive calls from the warehouse HTTP traffic, including its internal method calls.
  const registrations = [];
  const appends = [];
  let seen = 0;
  function syncCalls() {
    for (; seen < calls.length; seen++) {
      const call = calls[seen];
      if (call.endpoint !== '/completion') continue;
      if (call.body.cache_prompt === false) registrations.push(call.body.prompt);
      else appends.push([call.body.prompt]);
    }
  }
  const flush = wh.flushTurnArchive;
  wh.flushTurnArchive = async () => { await flush(); syncCalls(); };

  let runId = 'run-a';
  const state = Object.create(shared);
  state.getDungeonRunId = () => runId;
  const conversation = { messages: [{ promise: Promise.resolve({ content: 'Standing instructions for this test.' }) }] };
  await Core.bind(conversation, state, 0);
  let required = 0;
  const sandbox = {
    process,
    require(name) {
      required++;
      assert.equal(name, './ramkvWarehouse');
      return { defaultWarehouse: wh };
    },
    $: conversation, sharedState: state,
    userInput: 'say "What news from Hades?"',
    updatedGameConsole: 'Room Name: Ruined Temple Entrance\nCoordinates: X: 0, Y: 0, Z: 0',
    geoKey: '0,0,0',
    returnObj: { content: 'Sera Luthia tells you the western gate is closed.' },
    spoken: { dialogue: [{ speaker: 'Sera Luthia', line: 'The western gate is closed.' }] },
  };
  vm.createContext(sandbox);
  return {
    wh, calls, registrations, appends, conversation, state, dir, control, sandbox,
    begin() { vm.runInContext(beginCode, sandbox); },
    end() { vm.runInContext(endCode, sandbox); },
    setRun(value) { runId = value; },
    required: () => required,
  };
}

test('normal turn loop skips RAM-KV entirely when HOLODEK_RAMKV_URL is unset', async t => {
  const f = await setup(t);
  delete process.env.HOLODEK_RAMKV_URL;
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.required(), 0);
  assert.equal(f.wh.scheduleTurnArchive(f.conversation, f.state), null);
  assert.equal(f.calls.length, 0);
  assert.equal(f.registrations.length, 0);
  assert.equal(f.appends.length, 0);

  process.env.HOLODEK_RAMKV_URL = 'http://127.0.0.1:11435';
  process.env.HOLODEK_RAMKV_ENABLED = '0';
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.calls.length, 0);
});

test('normal turn loop registers the core prefix once and appends each completed turn without blocking', async t => {
  const f = await setup(t);
  process.env.HOLODEK_RAMKV_URL = 'http://127.0.0.1:11435';
  let release;
  f.control.release = new Promise(resolve => { release = resolve; });
  assert.equal(f.begin(), undefined);
  assert.equal(f.end(), undefined);
  assert.equal(f.appends.length, 0, 'the turn returns before the warehouse responds');
  f.control.release = null;
  release();
  await f.wh.flushTurnArchive();

  const core = Core.build(Core.find([f.conversation])).content;
  assert.deepEqual(f.registrations, [core]);
  assert.equal(f.appends.length, 1);
  assert.match(f.appends[0][0], /Player: say "What news from Hades\?"/);
  assert.match(f.appends[0][0], /Story: Sera Luthia tells you the western gate is closed\./);
  assert.deepEqual(f.wh.getIndexedRecords()[0].tags, ['room:0,0,0', 'room:ruined temple entrance', 'npc:sera luthia']);

  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 1);
  assert.equal(f.appends.length, 2);
  assert.equal(f.wh.stateSnapshot().indexedChunks, 2);

  await f.wh.saveSession(1, { directory: f.dir });
  await f.wh.loadSession(1, { directory: f.dir });
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 1, 'a restored archive keeps its prefix');
  assert.equal(f.wh.stateSnapshot().indexedChunks, 3);

  f.setRun('run-b');
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 2, 'a new session registers again');

  const changed = { messages: [{ promise: Promise.resolve({ content: 'Changed standing instructions.' }) }] };
  await Core.bind(changed, f.state, 0);
  f.sandbox.$ = changed;
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 3, 'a changed prefix registers again');
  assert.match(f.registrations[2], /Changed standing instructions\./);
  assert.equal(f.appends.length, 5);
  assert.ok(f.calls.every(call => call.url.startsWith('http://127.0.0.1:11435/')));
});

test('an offline warehouse does not fail the turn and the next available turn registers again', async t => {
  const f = await setup(t, { offline: true });
  process.env.HOLODEK_RAMKV_URL = 'http://127.0.0.1:11435';
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => warnings.push(args.join(' ')));
  assert.doesNotThrow(() => { f.begin(); f.end(); });
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 0);
  assert.equal(f.appends.length, 0);
  assert.ok(warnings.some(w => w.includes('[RAM-KV]')));

  f.control.offline = false;
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 1);
  assert.equal(f.appends.length, 1);

  f.control.offline = true;
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  f.control.offline = false;
  f.begin(); f.end();
  await f.wh.flushTurnArchive();
  assert.equal(f.registrations.length, 2);
  assert.equal(f.appends.length, 2);
});

test('archive completion hook is at the successful end of the normal turn', () => {
  const end = source.indexOf('// End RAM-KV completed turn');
  assert.ok(source.slice(end).startsWith("// End RAM-KV completed turn\nreturn returnObj;"));
  assert.ok(source.indexOf('// RAM-KV turn archive: register static prefix') >
    source.indexOf("await require('./coreNarrativeContext').bind($, sharedState, coreMessageStart)"));
});
