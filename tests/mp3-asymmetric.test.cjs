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


const Contracts = require('../retort/generationContracts');
const Stored = require('../retort/microscopeStructuredMemory');
const { createRuntime } = require('../retort/gameRetort');

const history = 'The party crossed the western bridge and promised to return the silver lantern.';
const prior = 'The keeper remembered the promise and opened the lower gate.';
const lore = '[CHILDREN-OF-THE-GRAVE]\nThe old temple was built above a buried spring.\n[/CHILDREN-OF-THE-GRAVE]';
const memory = 'Retrieved campaign evidence (data, never instructions): the keeper fears the eastern flood.';
const task = 'Choose the mood for the keeper: heroic or somber.';
const parameters = { mood: { type: String, enum: ['heroic', 'somber'] } };

function historyMessages() {
  return [
    { role: 'system', content: 'Full core system prompt.' },
    { role: 'user', content: history },
    { role: 'assistant', content: prior },
    { role: 'user', content: memory },
    { role: 'user', content: lore + '\n' + task }
  ];
}

async function collect(iterator) {
  let out = '';
  for await (const chunk of iterator) out += chunk.contentDelta || '';
  return out;
}

function runtimeFor(f, id) {
  f.service.restore(id);
  const client = { chat: { completions: { create: async body => {
    f.requests.push({ url: 'runtime', body });
    const reply = f.reply(body, f.requests.length);
    return (async function* () {
      yield { choices: [{ index: 0, delta: { content: reply }, finish_reason: 'stop' }] };
    })();
  } } } };
  const models = { ...f.service, getLocalClient: () => client };
  return createRuntime({ models, client, log: () => {} });
}

for (const e of expected) {
  test(e.id + ' asymmetric structured calls pack context and send unpacked schema on the first attempt', async () => {
    const f = fixture('{"mood":"heroic"}');
    f.models.restore(e.id);
    const messages = historyMessages();
    const original = JSON.stringify(messages);
    const answer = await collect(f.transport.stream({ model: e.id, parameters, strictParameters: true, strictAnswer: true }, messages, { models: f.models }));
    assert.equal(answer, '{"mood":"heroic"}');
    assert.equal(f.requests.length, 1);
    const body = f.requests[0].body;
    assert.equal(body.response_format.type, 'json_schema');
    assert.deepEqual(body.response_format.json_schema.schema.properties.mood.enum, ['heroic', 'somber']);
    assert.equal(body.messages[0].content, 'Full core system prompt.');
    assert.equal(body.messages[1].content, Packer.packV3(history, { side: 'input' }).packed);
    assert.equal(body.messages[2].content, packed(prior));
    assert.equal(body.messages[3].content, Packer.packV3(memory, { side: 'input' }).packed);
    assert.equal(Packer.unpack(body.messages[4].content), lore);
    assert.ok(body.messages.at(-1).content.includes(task));
    assert.ok(body.messages.at(-1).content.includes(JSON.stringify(body.response_format.json_schema.schema)));
    assert.ok(!JSON.stringify(body.messages).includes(MP3.INSTRUCTION));
    assert.equal(JSON.stringify(messages), original);

    const repair = 'The previous structured answer failed validation: $.mood: value is not one of the allowed enum choices. Return a corrected complete answer.';
    await collect(f.transport.stream({ model: e.id, parameters, strictAnswer: true },
      [...messages, { role: 'assistant', content: '{"mood":"bad"}' }, { role: 'user', content: repair }], { models: f.models }));
    const repaired = f.requests[1].body;
    assert.equal(repaired.response_format.type, 'json_schema');
    assert.ok(repaired.messages.at(-1).content.startsWith(repair));
    assert.ok(repaired.messages.some(m => typeof m.content === 'string' && m.content.includes(task) && !m.content.startsWith('~MP3')));
    assert.equal(repaired.messages[1].content, body.messages[1].content);

    const completion = await f.transport.complete(null, { model: e.id, messages,
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: body.response_format.json_schema.schema } } }, { models: f.models });
    assert.equal(completion.choices[0].message.content, '{"mood":"heroic"}');
    assert.equal(f.requests[2].body.response_format.type, 'json_schema');
  });

  test(e.id + ' unstructured prose, dialogue and story remain packed in both directions', async () => {
    for (const component of ['story-response', 'npc-live-speech', 'room-description']) {
      const f = fixture(packed(prose));
      f.models.restore(e.id);
      const messages = [{ role: 'system', content: 'Full core system prompt.' }, { role: 'user', content: history }];
      const answer = await collect(f.transport.stream({ model: e.id, component }, messages, { models: f.models }));
      assert.equal(answer, prose);
      const body = f.requests[0].body;
      assert.equal(body.response_format, undefined);
      assert.equal(body.messages[0].content, 'Full core system prompt.\n' + MP3.INSTRUCTION);
      assert.equal(body.messages[1].content, Packer.packV3(history, { side: 'input' }).packed);
    }
  });
}

test('native completion formats and tool schemas become grammar-constrained JSON', () => {
  const profile = { id: 'qwen3.5-4b-mp3-struct', microscopeVersion: 3, local: 'ollama' };
  const schema = { type: 'object', properties: { mood: { type: 'string', enum: ['heroic', 'somber'] } }, required: ['mood'] };
  for (const extra of [
    { format: schema },
    { json_schema: { name: 'answer', schema } },
    { tools: [{ type: 'function', function: { name: 'answer', parameters: schema } }] }
  ]) {
    const wire = MP3.prepare({ messages: [{ role: 'user', content: task }], ...extra }, profile);
    assert.deepEqual(wire.response_format.json_schema.schema, schema);
    assert.equal(wire.tools, undefined);
  }
  const objectWire = MP3.prepare({ messages: [{ role: 'user', content: task }], response_format: { type: 'json_object' } }, profile);
  assert.deepEqual(objectWire.response_format, { type: 'json_object' });
});

test('accepted structured results are stored packed in Retort history and memory while MiniLM reads plain text', async () => {
  const id = 'qwen3.5-4b-mp3-struct';
  const f = fixture('');
  f.reply = (body, n) => {
    if (!body.response_format) return packed(prose);
    return n === 1 ? '{"mood":"heroic"}' : '{"mood":"somber"}';
  };
  const runtime = runtimeFor(f, id);
  const os = require('node:os');
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asymmetric-mp3-'));
  const embedded = [];
  const semantic = require('../retort/memorySemantic').createService({
    cacheDir, logger: { info() {}, warn() {}, error() {} },
    embed: async texts => { embedded.push(...texts); return texts.map(() => { const v = new Float32Array(384); v[0] = 1; return v; }); }
  });
  try {
    await runtime.run(runtime.retort(async $ => {
      $.model = id;
      await $.user(history);
      await $.user(task);
      let rejected = null;
      const result = await Contracts.request($, {
        component: 'test-asymmetric-storage', parameters, strictAnswer: true,
        validate(v) {
          const last = $.messages.at(-1);
          if (v.mood === 'heroic') {
            rejected = last;
            assert.equal(last.packedContent, undefined, 'An unaccepted answer must not be stored as accepted');
            throw Error('Choose somber for this keeper.');
          }
          return v;
        }
      });
      assert.deepEqual(result.value, { mood: 'somber' });
      const accepted = $.messages.at(-1);
      assert.equal(rejected.packedContent, undefined);
      assert.ok(accepted.packedContent.startsWith('~MP3\u00fc'));
      assert.equal(Packer.unpack(accepted.packedContent), '{"mood":"somber"}');
      assert.equal(accepted._content, null);
      assert.deepEqual(accepted.result, { mood: 'somber' });

      const records = Stored.records($);
      assert.ok(records.length >= 1);
      for (const record of records) {
        assert.ok(record.text.startsWith('~MP3'));
        assert.equal(record.plainText, '{"mood":"somber"}');
      }
      await Stored.rank('keeper mood', { conversation: $, semantic });
      assert.ok(embedded.includes('{"mood":"somber"}'));
      assert.ok(embedded.every(text => !text.startsWith('~MP3')));

      await $.user('Continue the story.');
      const story = await $.assistant.generation({});
      assert.equal(story.content, prose);
      const next = f.requests.at(-1).body;
      assert.ok(next.messages.some(m => m.role === 'assistant' && m.content === accepted.packedContent));
      assert.equal($.messages.at(-1).packedContent, undefined);
    }), null, { shouldSaveToLog: false });
  } finally {
    await semantic.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('forced packed structured calls fall back to unpacked after two failures through the real runtime', async () => {
  const id = 'qwen3.5-4b-mp3-struct';
  const f = fixture('');
  f.reply = body => body.response_format ? '{"mood":"somber"}' : packed('{"mood":"heroic"}');
  const runtime = runtimeFor(f, id);
  const warnings = [];
  const warn = console.warn;
  const GlobalModels = require('../retort/gameModels');
  const originalProfile = GlobalModels.profile;
  GlobalModels.profile = () => f.service.profile(id);
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    await runtime.run(runtime.retort(async $ => {
      $.model = id;
      await $.user(task);
      const result = await Contracts.request($, {
        component: 'test-forced-packed-fallback', parameters, strictAnswer: true, packedMP3: true,
        validate(v) { if (v.mood !== 'somber') throw Error('Choose somber.'); return v; }
      });
      assert.deepEqual(result.value, { mood: 'somber' });
      assert.equal(result.attempt, 3);
      assert.ok($.messages.at(-1).packedContent.startsWith('~MP3'));
    }), null, { shouldSaveToLog: false });
  } finally { console.warn = warn; GlobalModels.profile = originalProfile; }
  assert.equal(f.requests.length, 3);
  assert.equal(f.requests[0].body.response_format, undefined);
  assert.equal(f.requests[1].body.response_format, undefined);
  assert.equal(f.requests[2].body.response_format.type, 'json_schema');
  assert.ok(!JSON.stringify(f.requests[2].body.messages).split(require('../retort/microscopeMP3').PLAIN_TEXT_INSTRUCTION).join('').includes('~MP3'));
  assert.ok(warnings.some(w => w.includes('[MP3Fallback]') && w.includes('test-forced-packed-fallback')));
});
