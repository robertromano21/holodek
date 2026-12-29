'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const root = path.resolve(__dirname, '..');

function load(name, stubs = {}, processFake = process, fetchFake = globalThis.fetch) {
  const file = path.join(root, 'retort', name + '.js');
  const nativeRequire = createRequire(file);
  const module = { exports: {} };
  vm.runInThisContext('(function(require,module,exports,__dirname,process,fetch){\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file })
    (id => Object.hasOwn(stubs, id) ? stubs[id] : nativeRequire(id), module, module.exports, path.dirname(file), processFake, fetchFake);
  return module.exports;
}

function fakeHost({ occupied = false, manual = null } = {}) {
  const servers = new Map(), spawned = [];
  if (manual) servers.set(11847, manual);
  const net = {
    createServer() {
      const s = new EventEmitter();
      s.listen = ({ port }, callback) => { s.callback = callback; setImmediate(() => {
        if (servers.has(port) || (occupied && port === 11847)) return s.emit('error', new Error('EADDRINUSE'));
        s.port = port || 49152;
        s.emit('listening');
        if (s.callback) s.callback();
      }); };
      s.address = () => ({ port: s.port });
      s.close = cb => cb();
      return s;
    }
  };
  const spawn = (exe, args, options) => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.exitCode = null;
    const arg = k => args[args.indexOf(k) + 1];
    const port = Number(arg('--port'));
    const info = { exe, args, options, port, killed: false };
    spawned.push(info);
    servers.set(port, { path: arg('--model'), ids: arg('--alias').split(',') });
    child.kill = () => {
      if (info.killed) return;
      info.killed = true;
      servers.delete(port);
      setImmediate(() => child.emit('exit', 0));
    };
    return child;
  };
  const fetchFake = async url => {
    const u = new URL(url), s = servers.get(Number(u.port));
    if (!s) throw new Error('ECONNREFUSED');
    return { ok: true, json: async () => u.pathname === '/props' ? { model_path: s.path } : { data: [{ id: s.ids[s.ids.length - 1], aliases: s.ids }] } };
  };
  const proc = new EventEmitter();
  proc.env = { Path: 'C:/Windows', HOLODEK_KVBITS_CODEC: 'wrong', HOLODEK_KVBITS_Q8: '5k' };
  const host = load('kvbitsHost', {
    'node:fs': { existsSync: () => true },
    'node:net': net,
    'node:child_process': { spawn }
  }, proc, fetchFake);
  return { host, spawned, servers, proc };
}

function fixture({ installed = true, remote = false } = {}) {
  const h = fakeHost();
  const requests = [];
  class OpenAI {
    constructor(options) {
      this.chat = { completions: { create: async body => {
        requests.push({ url: options.baseURL, body });
        return { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"lines":["ok"]}' } }] };
      } } };
    }
  }
  const env = remote ? { HOLODEK_REMOTE_ENGINE: '1' } : {};
  const website = { useForGameModels: () => false, withSnapshot: work => work(), status: async () => ({ worker: { models: [] } }) };
  const host = installed ? h.host : { ...h.host, installed: () => false };
  const models = load('gameModels', {
    './websiteAi': { service: () => website, modelClient: () => ({}) },
    './pcModelHost': { localOllamaURL: () => 'http://localhost:11434/v1' },
    './doryMP3Host': { installed: () => false, ensure: async () => { throw new Error('unexpected MP3'); } },
    './kvbitsHost': host,
    'node:fs': { readFileSync() { throw new Error('No key files read in this fixture.'); } },
    openai: { OpenAI }
  }, { env, cwd: () => root });
  const fetchImpl = async url => {
    if (String(url).includes('/api/tags')) return { ok: true, json: async () => ({ models: [] }) };
    return { ok: true, json: async () => ({ data: [{ id: 'dory2.0-4b' }] }) };
  };
  const service = models.createModelService({ localProbe: () => models.probeLocal(fetchImpl), clientFor: () => null });
  return { ...h, models, service, requests };
}

test('kvbits models are optional, share one server, and route to the selected model', async () => {
  const f = fixture();
  assert.equal(f.models.DEFAULT_MODEL, 'gpt-6-luna');
  const list = await f.service.view();
  for (const id of ['dory2.0-4b', 'dory2.0-4b-kvbits', 'qwen3.5-4b-kvbits']) assert(list.models.some(r => r.id === id), id);
  assert.equal(f.spawned.length, 0, 'listing models must not start a server');

  const dory = f.models.catalog.find(r => r.id === 'dory2.0-4b-kvbits');
  const qwen = f.models.catalog.find(r => r.id === 'qwen3.5-4b-kvbits');
  await f.service.select(dory.id, f.service.current().revision);
  await f.models.getLocalClient(dory).chat.completions.create({ model: 'ignored', messages: [] });
  await f.service.select(qwen.id, f.service.current().revision);
  await f.models.getLocalClient(qwen).chat.completions.create({ model: 'ignored', messages: [] });

  assert.deepEqual(f.requests.map(r => [r.url, r.body.model]), [
    ['http://127.0.0.1:11847/v1', 'dory2.0-4b-kvbits'],
    ['http://127.0.0.1:11847/v1', 'qwen3.5-4b-kvbits']
  ]);
  assert.equal(f.spawned.length, 2);
  assert.equal(f.spawned[0].killed, true);
  assert.equal(f.spawned[1].killed, false);
  const arg = (s, k) => s.args[s.args.indexOf(k) + 1];
  assert.equal(arg(f.spawned[0], '--cache-type-k'), 'q8_0');
  assert.equal(arg(f.spawned[0], '--cache-type-v'), 'q8_0');
  assert.equal(arg(f.spawned[1], '--cache-type-k'), 'q5_0');
  assert.equal(arg(f.spawned[1], '--cache-type-v'), 'q5_0');
  assert.match(arg(f.spawned[1], '--kvbits'), /qwen-r512\.hkv$/);
  assert.equal(f.spawned[0].options.env.HOLODEK_KVBITS_CODEC, undefined);
  assert.equal(f.spawned[0].options.env.HOLODEK_KVBITS_Q8, undefined);
  assert(f.models.usesCompactLocalGeneration(dory.id));
  assert(f.models.usesCompactLocalGeneration(qwen.id));

  const router = require('../retort/localCallRouter');
  const route = router.defaultRouter.selectLocalRoute(qwen, { structured: true, component: 'dialogue-repair', env: { HOLODEK_JSON_SPEC_ENABLED: '1' } });
  assert.equal(route.useSpeculative, false);

  f.proc.emit('exit');
  assert.equal(f.spawned[1].killed, true);
});

test('kvbits reuses a matching manual server and avoids unrelated occupied ports', async () => {
  const f = fixture();
  const qwen = f.models.catalog.find(r => r.id === 'qwen3.5-4b-kvbits');
  const dory = f.models.catalog.find(r => r.id === 'dory2.0-4b-kvbits');

  const manual = fakeHost({ manual: { path: qwen.gguf, ids: ['qwen3.5-4b-kvbits', 'qwen3.5-4b'] } });
  assert.equal(await manual.host.ensure(qwen), 'http://127.0.0.1:11847/v1');
  assert.equal(manual.spawned.length, 0);
  await assert.rejects(manual.host.ensure(dory), /Another kvbits model was started manually/);
  assert(manual.servers.has(11847));

  const occupied = fakeHost({ occupied: true });
  assert.equal(await occupied.host.ensure(qwen), 'http://127.0.0.1:49152/v1');
  occupied.proc.emit('exit');
});

test('kvbits is unavailable when missing or running on a remote engine', async () => {
  for (const options of [{ installed: false }, { remote: true }]) {
    const f = fixture(options);
    const list = await f.service.view();
    assert(!list.models.some(r => r.id.endsWith('-kvbits')));
    await assert.rejects(f.service.select('qwen3.5-4b-kvbits', f.service.current().revision), /kvbits.*unavailable/);
    assert.equal(f.spawned.length, 0);
  }
});
