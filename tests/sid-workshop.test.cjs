'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Workshop = require('../retort/sidWorkshop');
const Archive = require('../retort/sidArchive');
const Settings = require('../retort/settingLayer');

function pageGenres(page) {
  const select = page.match(/<select id="compose-genre">([\s\S]*?)<\/select>/)[1];
  return [...select.matchAll(/<option value="([^"]*)">/g)].map(option => option[1]);
}

function simulatePage(page, location, getGenres) {
  const calls = [], elements = new Map();
  class Option { constructor(text,value) { Object.assign(this,{text,value}); } }
  const element = id => {
    if (!elements.has(id)) {
      const events = new Map();
      elements.set(id,{ value: '', events, options: [], add(option){ this.options.push(option); },
        addEventListener(name, callback){ events.set(name,callback); } });
    }
    return elements.get(id);
  };
  element('compose-genre').options = pageGenres(page).map(value => new Option(value,value));
  element('open-local-workshop').href = page.match(/id="open-local-workshop" href="([^"]+)"/)[1];
  const script = page.slice(page.lastIndexOf('<script>') + '<script>'.length, page.lastIndexOf('</script>'));
  vm.runInNewContext(script, { document: { getElementById: element }, location, URL, URLSearchParams, Option,
    window: { addEventListener() {} }, setInterval() {},
    fetch: async (route, options) => {
      calls.push([route,options]);
      if (route === '/music/workshop-genres') return getGenres();
      return { status: 404 };
    } });
  return { calls, element };
}

function response() {
  return {
    code: 200, status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}
function request(description = 'A vaulted chamber with a restless procession rhythm.', origin = 'http://127.0.0.1:3002') {
  return {
    socket: { remoteAddress: '127.0.0.1' }, body: { description },
    get(name) { return name === 'Origin' ? origin : name === 'Host' ? '127.0.0.1:3002' : undefined; }
  };
}

test('workshop rejects remote and cross-origin requests before spending a model call', async () => {
  let calls = 0;
  const handler = Workshop.createHandler({ compose: async () => { calls++; }, archive: () => {} });
  const remote = request(); remote.socket.remoteAddress = '192.0.2.5';
  const crossOrigin = request(undefined, 'https://example.com');
  const empty = request('   ');
  const badGenre = request(); badGenre.body.genre='invented-genre';
  for (const [req, expected] of [[remote, 403], [crossOrigin, 403], [empty, 400], [badGenre, 400]]) {
    const res = response(); await handler(req, res); assert.equal(res.code, expected);
  }
  assert.equal(calls, 0);
});

test('workshop composes once, archives the actual score, and rejects a concurrent generation', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const direction = { mood: 'mystic', bassStyle: 'pedal', percussion: 'none', arrangementArc:'gradual_reveal' };
  const song = { title: 'Vault of Echoes', voices: [{}, {}, {}],
    composition:{musicDirection:direction,source:'procedural-recovery'}, plan: { themes: [
    { role: 'room', harmonicPhrases: [['C','F','G','Am']] },
    { role: 'return', codaHarmony: ['Am','Dm','G','C'] }
  ] } };
  let input, archived;
  const handler = Workshop.createHandler({
    compose: async options => { input = options; await pending; return song; },
    archive: (value, context) => { archived = { value, context }; return { id: 'vault-of-echoes-0123456789abcdef', manifest: { seconds: 42 } }; }
  });
  const description='A dark vault. '.repeat(300)+'There is light at the end.';
  const fantasy=request(description); fantasy.body.genre='fantasy';
  const first = response(), active = handler(fantasy, first);
  const second = response(); await handler(request(), second);
  assert.equal(second.code, 409);
  release(); await active;
  assert.equal(first.code, 200);
  assert.equal(first.body.title, song.title);
  assert.equal(first.body.seconds, 42);
  assert.equal(first.body.compositionSource,'procedural-recovery');
  assert.deepEqual(first.body.musicDirection,direction);
  assert.deepEqual(first.body.harmony, { phrases: [['C','F','G','Am']], ending: ['Am','Dm','G','C'] });
  assert.equal(archived.value, song);
  assert.equal(archived.context.source, 'sid-workshop');
  assert.equal(input.description, description);
  assert.deepEqual(input.context,{campaign:'homebrew',genre:'fantasy'});
  assert.ok(input.roomKey.startsWith('workshop-'));
});

test('standalone workshop serves the complete page without a game session', async () => {
  const server = require('../tools/serve-sid-workshop.cjs').createApp().listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const health = await (await fetch(base + '/music/workshop-health')).json();
    assert.equal(health.workshop, true);
    assert.equal(health.apiVersion, 2);
    assert.equal(health.composerRevision, 7);
    const page = await (await fetch(base + '/sid-to-wav.html')).text();
    assert.match(page, /Generate New SID/);
    assert.deepEqual(pageGenres(page),['','cotg',...Settings.BASE_GENRES]);
    const genres=await (await fetch(base+'/music/workshop-genres')).json();
    assert.deepEqual(genres,['cotg',...Settings.GENRES]);
    assert.match(page, /\/music\/generate-audition/);
    assert.match(page, /harmony\.phrases/);
    assert.ok(!page.includes('/*SID_WORKER_BUNDLE*/'));
    const bad = await fetch(base + '/music/generate-audition', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ description: ' ' })
    });
    assert.equal(bad.status, 400);
    const headers = { 'Content-Type': 'application/json', Origin: base };
    const event = { phase: 'wav_finished', session: '619c8554-2823-464e-828b-c4040b5337b7', metrics: { bytes: 1024 } };
    assert.equal((await fetch(base + '/music/workshop-event', { method: 'POST', headers, body: JSON.stringify(event) })).status, 204);
    assert.equal((await fetch(base + '/music/workshop-event', { method: 'POST', headers: { ...headers, Origin: 'https://example.com' }, body: JSON.stringify(event) })).status, 403);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('the generated page keeps genres offline or when catalog loading fails and sends the selected genre', async () => {
  const page = fs.readFileSync(Archive.installTool(),'utf8');
  assert.deepEqual(pageGenres(page),['','cotg',...Settings.BASE_GENRES]);
  const offline = simulatePage(page, { protocol: 'file:', search: '' });
  assert.equal(offline.element('generate').disabled,true);
  assert.equal(offline.element('compose-local').hidden,false);
  offline.element('compose-genre').value = 'western';
  offline.element('compose-genre').events.get('change')();
  const destination = new URL(offline.element('open-local-workshop').href);
  assert.equal(destination.origin,'http://127.0.0.1:3000');
  assert.equal(destination.searchParams.get('genre'),'western');
  offline.element('compose-genre').value = '';
  offline.element('compose-genre').events.get('change')();
  assert.equal(new URL(offline.element('open-local-workshop').href).search,'');
  assert.equal(offline.calls.length,0);

  const hosted = simulatePage(page, { protocol:'http:', search:destination.search }, async () => {
    throw Error('Catalog request failed');
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hosted.element('compose-genre').value,'western');
  assert.equal(hosted.element('compose-genre').options.length,1+1+Settings.BASE_GENRES.length);
  hosted.element('compose-brief').value = 'A quiet camp under a wide desert sky.';
  await hosted.element('generate').events.get('click')();
  const [, submission] = hosted.calls.find(([route])=>route==='/music/generate-audition');
  assert.equal(JSON.parse(submission.body).genre,'western');

  const expanded = simulatePage(page, { protocol:'http:', search:'?genre=underwater' }, async () => ({
    ok:true, json: async () => ['cotg','western','underwater']
  }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(expanded.element('compose-genre').value,'underwater');
  assert.equal(expanded.element('compose-genre').options.filter(option=>option.value==='western').length,1);
});
