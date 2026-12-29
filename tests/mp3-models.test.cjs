'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRequire } = require('node:module');
const Packer = require('../retort/microscopePacker');
const MP3 = require('../retort/microscopeMP3');
const root = path.resolve(__dirname, '..');

function load(name, stubs, processFake) {
  const file = path.join(root, 'retort', name + '.js'), nativeRequire = createRequire(file), module = { exports: {} };
  vm.runInThisContext('(function(require,module,exports,__dirname,process){\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file })
    (id => Object.hasOwn(stubs, id) ? stubs[id] : nativeRequire(id), module, module.exports, path.dirname(file), processFake);
  return module.exports;
}

function fixture(output = '', { online = true, engine = false, finish = 'stop', wrongAlias = false, sequence = null } = {}) {
  const requests = [], probes = [], sdk = [], starts = [];
  const initialOutput = output;
  const env = { HOLODEK_OLLAMA_URL: 'http://localhost:11434/v1', ...(engine ? { HOLODEK_REMOTE_ENGINE: '1' } : {}) };
  const processFake = { env, cwd: () => root };
  const website = { useForGameModels: () => false, withSnapshot: work => work(), status: async () => ({ worker: { models: [] } }) };
  class OpenAI {
    constructor(options) {
      this.options = options;
      sdk.push(this);
      this.chat = { completions: { create: async body => {
        requests.push({ url: options.baseURL, body });
        const output = sequence ? sequence[Math.min(requests.length - 1, sequence.length - 1)] : initialOutput;
        if (!body.stream) return { choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content: output } }] };
        return (async function* () {
          for (const part of Array.from(output)) yield { choices: [{ index: 0, delta: { content: part }, finish_reason: null }] };
          if (finish) yield { choices: [{ index: 0, delta: {}, finish_reason: finish }] };
        })();
      } } };
    }
  }
  const models = load('gameModels', {
    './websiteAi': { service: () => website, modelClient: () => ({ source: 'website' }) },
    './pcModelHost': { localOllamaURL: () => env.HOLODEK_OLLAMA_URL },
    './doryMP3Host': { installed: () => online && !wrongAlias, ensure: async profile => { starts.push(profile.id); return 'http://127.0.0.1:11846/v1'; } },
    'node:fs': { readFileSync() { throw Error('No key files read in this fixture.'); } },
    openai: { OpenAI }
  }, processFake);
  const fetchImpl = async url => {
    probes.push(url);
    if (url === 'http://localhost:11434/api/tags') return { ok: true, json: async () => ({ models: online ? (wrongAlias ? [{ name: 'qwen3.5-4b:latest' }] : [{ name: 'qwen3.5-4b-mp3:latest' }, { name: 'qwen3.5-4b-mp3-struct:latest' }]) : [] }) };
    assert.equal(url, 'http://127.0.0.1:11844/v1/models', 'Unexpected probe: ' + url);
    return { ok: true, json: async () => ({ data: [{ id: 'dory2.0-4b' }] }) };
  };
  const service = models.createModelService({ localProbe: () => models.probeLocal(fetchImpl), clientFor: () => null });
  const transport = load('modelTransport', {
    './gameModels': models,
    './settingLayer': { applyBody: body => body },
    './coreNarrativeContext': { attach: messages => messages },
    './deltaContext': { applyDeltaAppend: messages => ({ messages }), defaultTracker: { observe() {} } },
    './microscopeAssembly': { formatMemoryForModel: messages => messages },
    './generationDiagnostics': { report() {}, workerProgress() {} },
    './generationPolicy': { ...require('../retort/generationPolicy'), ownsTransport: () => true, currentOwner: () => null }
  }, processFake);
  return { models, service, transport, requests, probes, sdk, fetchImpl, starts };
}

const expected = [
  { id: 'qwen3.5-4b-mp3', name: 'Qwen3.5 4B (~MP3, local)', alias: 'qwen3.5-4b-mp3', local: 'ollama', url: 'http://localhost:11434/v1',
    gguf: 'C:/Users/rober/holodek/qwen3.5-4b/Qwen3.5-4B-mp3-io-Q4_K_M.gguf' },
  { id: 'qwen3.5-4b-mp3-struct', name: 'Qwen3.5 4B (~MP3 structured, local)', alias: 'qwen3.5-4b-mp3-struct', local: 'ollama', url: 'http://localhost:11434/v1',
    gguf: 'C:/Users/rober/holodek/qwen3.5-4b/Qwen3.5-4B-mp3-struct-v3-Q4_K_M.gguf' },
  { id: 'dory2.0-4b-mp3', name: 'NVIDIA Nemotron Dory 2.0 4B (~MP3, local)', alias: 'dory2.0-4b', local: 'llama.cpp', url: 'http://127.0.0.1:11846/v1',
    gguf: 'C:/Users/rober/holodek/dory2.0-4b/NVIDIA-Nemotron-Labs-Dory2.0-4B-mp3-io-Q4_K_M.gguf' },
  { id: 'dory2.0-4b-mp3-struct', name: 'NVIDIA Nemotron Dory 2.0 4B (~MP3 structured, local)', alias: 'dory2.0-4b', local: 'llama.cpp', url: 'http://127.0.0.1:11846/v1',
    gguf: 'C:/Users/rober/holodek/dory2.0-4b/NVIDIA-Nemotron-Labs-Dory2.0-4B-mp3-struct-v3-Q4_K_M.gguf' }
];
const prose = 'Mortacia lifts the lantern and walks through the ruined temple. Mortacia remembers the promise she made beside the western gate. 🐉';
const object = { speaker: 'Evara Liltglass', line: 'The spring tide will return before the morning bell.' };
const packed = text => Packer.packV3(text, { side: 'output' }).packed;

test('both shipped ~MP3 models are listed and selectable while Luna stays default', async () => {
  const f = fixture();
  await f.models.chooseStartupDefault(f.service, { env: {}, log() {} });
  const view = await f.service.view();
  assert.equal(f.models.DEFAULT_MODEL, 'gpt-6-luna');
  assert.equal(view.current.id, 'gpt-6-luna');
  for (const e of expected) {
    const row = view.all.find(m => m.id === e.id);
    assert.ok(row, e.id);
    assert.equal(row.name, e.name);
    assert.equal(row.status, 'ready');
    assert.equal(row.apiModel, e.alias);
    assert.equal(row.local, e.local);
    assert.equal(row.gguf, e.gguf);
    assert.equal(row.port, undefined);
    assert.equal(row.launcher, undefined);
    assert.equal(row.microscopeVersion, 3);
    assert.equal((await f.service.select(e.id, f.service.current().revision)).id, e.id);
    if (e.local === 'ollama') assert.equal(f.models.getLocalClient(e.id), f.models.getLocalClient('qwen3.5-4b'));
    assert.equal(f.models.canRestore(e.id), true);
  }
  assert.equal(f.models.getLocalClient('dory2.0-4b').options.baseURL, 'http://127.0.0.1:11844/v1');
  assert.equal(f.starts.length, 0, 'Listing and selecting models must not start a server');
  assert.ok(view.all.some(m => m.id === 'dory2.0-4b' && m.status === 'ready'));
  assert.ok(!view.all.some(m => /mp4/i.test(m.id + ' ' + m.name)));
});

test('missing or mismatched ~MP3 models remain visible but cannot be selected', async () => {
  for (const options of [{ online: false }, { wrongAlias: true }]) {
    const f = fixture('', options);
    const view = await f.service.view();
    for (const e of expected) {
      assert.equal(view.all.find(m => m.id === e.id).status, 'not running');
      await assert.rejects(f.service.select(e.id, 0), /unavailable.*No other model was substituted/);
    }
    assert.equal(f.service.current().id, 'gpt-6-luna');
  }
  const remote = fixture('', { engine: true });
  await remote.models.probeLocal(remote.fetchImpl);
  assert.ok(!remote.probes.some(url => /:1184[56]\//.test(url)));
  for (const e of expected) assert.throws(() => remote.models.getLocalClient(e.id), /requires the PC game server/);
});

test('~MP3 packs and unpacks losslessly alongside legacy formats', () => {
  for (const text of ['', prose, JSON.stringify(object), '~MP3 literal', '~MP4 literal', 'é ü ы 🐉\n\t']) {
    for (const side of ['input', 'output']) assert.equal(Packer.unpack(Packer.packV3(text, { side }).packed), text);
    assert.equal(Packer.unpack(Packer.pack(text).packed), text);
    assert.equal(Packer.unpack(Packer.packV2(text).packed), text);
  }
});

for (const e of expected) {
  test(e.id + ' sends packed requests and unpacks completion and streaming answers', async () => {
    const legacy = Packer.packV2(prose).packed;
    const messages = [
      { role: 'system', content: 'You are the storyteller.' },
      { role: 'user', content: legacy },
      { role: 'assistant', content: prose },
      { role: 'user', content: 'Continue the story.' }
    ];
    const original = JSON.stringify(messages);
    const f = fixture(packed(prose));
    f.models.restore(e.id);
    const result = await f.transport.complete(null, { model: e.id, messages }, { models: f.models });
    assert.equal(result.choices[0].message.content, prose);
    let streamed = '';
    for await (const chunk of f.transport.stream({ model: e.id }, messages, { models: f.models })) streamed += chunk.contentDelta || '';
    assert.equal(streamed, prose);
    assert.equal(f.requests.length, 2);
    for (const { url, body } of f.requests) {
      assert.equal(url, e.url);
      assert.equal(body.model, e.alias);
      if (e.local === 'ollama') {
        assert.equal(body.reasoning_effort, 'none');
        assert.equal(body.chat_template_kwargs, undefined);
      } else assert.equal(body.chat_template_kwargs.enable_thinking, false);
      assert.equal(body.messages[0].content, 'You are the storyteller.\n' + MP3.INSTRUCTION);
      assert.equal(body.messages[1].content, Packer.packV3(prose, { side: 'input' }).packed);
      assert.equal(body.messages[2].content, packed(prose));
      assert.equal(Packer.unpack(body.messages[3].content), 'Continue the story.');
    }
    assert.equal(JSON.stringify(messages), original);

    const j = fixture(JSON.stringify(object));
    j.models.restore(e.id);
    const settings = { model: e.id, name: 'answer', parameters: { speaker: { type: String }, line: { type: String } }, strictAnswer: true };
    let answer = '';
    for await (const chunk of j.transport.stream(settings, [{ role: 'user', content: 'Speak.' }], { models: j.models })) answer += chunk.contentDelta || '';
    assert.deepEqual(JSON.parse(answer), object);
    const body = j.requests[0].body;
    assert.equal(body.response_format?.type, 'json_schema');
    assert.equal(body.tools, undefined);
    assert.match(body.messages.at(-1).content, /JSON schema/);
    assert.doesNotMatch(JSON.stringify(body.messages), /emit ~MP3-packed output/);

    const wrong = fixture(JSON.stringify({ speaker: 3 }));
    wrong.models.restore(e.id);
    await assert.rejects(async () => {
      for await (const chunk of wrong.transport.stream(settings, [{ role: 'user', content: 'Speak.' }], { models: wrong.models })) void chunk;
    });
  });
}

test('~MP3 rejects malformed, truncated, plain, and ~MP4 answers', async () => {
  const e = expected[0];
  for (const [output, finish] of [
    ['~MP3\u00fc\u044b', 'stop'], ['~MP4\u00fcbad', 'stop'], ['plain answer', 'stop'],
    ['~MP', 'stop'], [packed(prose), 'length'], [packed(prose), null]
  ]) {
    const f = fixture(output, { finish });
    f.models.restore(e.id);
    if (finish !== null) await assert.rejects(f.transport.complete(null, { model: e.id, messages: [{ role: 'user', content: 'Hello' }] }, { models: f.models }), JSON.stringify(output.slice(0, 12)));
    let shown = '';
    await assert.rejects(async () => {
      for await (const chunk of f.transport.stream({ model: e.id }, [{ role: 'user', content: 'Hello' }], { models: f.models })) shown += chunk.contentDelta || '';
    });
    assert.equal(shown, '');
  }
});

test('existing models keep their original request and response formats', async () => {
  for (const id of ['dory2.0-4b', 'qwen3.5-4b']) {
    const f = fixture('Plain answer.');
    f.models.restore(id);
    const result = await f.transport.complete(null, { model: id, messages: [{ role: 'user', content: 'Hello' }] }, { models: f.models });
    assert.equal(result.choices[0].message.content, 'Plain answer.');
    assert.deepEqual(f.requests[0].body.messages, [{ role: 'user', content: 'Hello' }]);
  }
});

test('~MP3 models never route to the separate speculative server', () => {
  const f = fixture();
  const router = require('../retort/localCallRouter').createLocalCallRouter({ createClient() { throw Error('must not route'); } });
  for (const e of expected) {
    const route = router.selectLocalRoute(f.models.catalog.find(m => m.id === e.id), {
      structured: true, env: { HOLODEK_JSON_SPEC_ENABLED: '1' }
    });
    assert.equal(route.useSpeculative, false);
  }
});

test('Dory ~MP3 reuses only the matching GGUF and otherwise starts its own runtime once', async () => {
  const { EventEmitter } = require('node:events');
  const originalFetch = globalThis.fetch;
  const profile = { name: 'Dory ~MP3', apiModel: 'dory2.0-4b', gguf: expected[1].gguf };
  let servers, spawned;
  function host(initial) {
    servers = new Map(Object.entries(initial).map(([port, model]) => [Number(port), model]));
    spawned = [];
    globalThis.fetch = async url => {
      const port = Number(new URL(url).port);
      if (!servers.has(port)) throw Error('offline');
      return { ok: true, json: async () => ({ model_path: servers.get(port) }) };
    };
    const net = { createServer() {
      const server = new EventEmitter();
      server.listen = function(options, callback) {
        if (servers.has(options.port)) return this.emit('error', Object.assign(Error('busy'), { code: 'EADDRINUSE' }));
        this.port = options.port || 45000;
        callback();
      };
      server.address = () => ({ port: server.port });
      server.close = callback => callback();
      return server;
    } };
    const spawn = (exe, args, options) => {
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      child.exitCode = null;
      child.killed = false;
      child.kill = () => { child.killed = true; };
      spawned.push({ exe, args, options, child });
      servers.set(Number(args[args.indexOf('--port') + 1]), args[args.indexOf('--model') + 1]);
      return child;
    };
    return load('doryMP3Host', {
      'node:fs': { existsSync: () => true }, 'node:net': net, 'node:child_process': { spawn }
    }, { env: { Path: 'original' }, once() {} });
  }
  try {
    const original = 'C:\\Users\\rober\\holodek\\dory2.0-4b\\NVIDIA-Nemotron-Labs-Dory2.0-4B-Q4_K_M.gguf';
    let h = host({ 11844: profile.gguf.replaceAll('/', '\\') });
    assert.equal(await h.ensure(profile), 'http://127.0.0.1:11844/v1');
    assert.equal(spawned.length, 0);

    h = host({ 11844: original, 11846: profile.gguf });
    assert.equal(await h.ensure(profile), 'http://127.0.0.1:11846/v1');
    assert.equal(spawned.length, 0);

    h = host({ 11844: original });
    const urls = await Promise.all([h.ensure(profile), h.ensure(profile)]);
    assert.deepEqual(urls, ['http://127.0.0.1:11846/v1', 'http://127.0.0.1:11846/v1']);
    assert.equal(spawned.length, 1);
    assert.match(spawned[0].exe, /dory2\.0-4b\/build-cuda-msvc\/bin\/llama-server\.exe$/);
    assert.ok(spawned[0].args.includes('dory2.num_loops=int:1,dory2.recurrent_kv_cache_mode=str:last_loop'));
    assert.equal(servers.get(11844), original);

    h = host({ 11844: original, 11846: 'other.gguf' });
    assert.equal(await h.ensure(profile), 'http://127.0.0.1:45000/v1');
    assert.equal(spawned.length, 1);
    assert.equal(servers.get(11846), 'other.gguf');
  } finally { globalThis.fetch = originalFetch; }
});


for (const e of expected) {
  test(e.id + ' retries invalid forced packed structured answers on the same model', async () => {
    const settings = { model: e.id, name: 'answer', parameters: { speaker: { type: String }, line: { type: String } }, strictAnswer: true, temperature: 1, topP: 1, packedMP3: true };
    const messages = [{ role: 'system', content: 'You are the storyteller.' }, { role: 'user', content: 'Speak.' }];
    const json = JSON.stringify(object);
    for (const sequence of [
      ['{"speaker":"plain"}', packed(json)],
      ['plain', '~MP3', packed(json)],
      ['~MP3\u00fc\u044b', packed(json)]
    ]) {
      const f = fixture('', { sequence });
      f.models.restore(e.id);
      let answer = '';
      for await (const chunk of f.transport.stream(settings, messages, { models: f.models })) answer += chunk.contentDelta || '';
      assert.deepEqual(JSON.parse(answer), object);
      assert.equal(f.requests.length, sequence.length);
      for (const { url, body } of f.requests) {
        assert.equal(url, e.url);
        assert.equal(body.model, e.alias);
        assert.equal(body.response_format, undefined);
        assert.equal(body.format, undefined);
        assert.equal(body.grammar, undefined);
        assert.ok(body.temperature <= 0.7);
        assert.equal(body.top_p, 0.8);
      }
      assert.equal(f.requests[1].body.temperature, 0);
      if (sequence.length === 3) assert.equal(f.requests[2].body.temperature, 0.3);
      assert.match(Packer.unpack(f.requests[0].body.messages.at(-1).content), /Start the answer with ~MP3\u00fc/);
    }

    const c = fixture('', { sequence: ['plain', packed(prose)] });
    c.models.restore(e.id);
    const result = await c.transport.complete(null, { model: e.id, messages }, { models: c.models });
    assert.equal(result.choices[0].message.content, prose);
    assert.equal(c.requests.length, 2);

    const bad = fixture('plain answer');
    bad.models.restore(e.id);
    await assert.rejects(async () => {
      for await (const chunk of bad.transport.stream(settings, messages, { models: bad.models })) void chunk;
    }, /did not return ~MP3 output/);
    assert.equal(bad.requests.length, 3);
  });
}
