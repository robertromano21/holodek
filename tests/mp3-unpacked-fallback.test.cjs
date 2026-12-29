'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const Contracts = require('../retort/generationContracts');
const Models = require('../retort/gameModels');
const Packer = require('../retort/microscopePacker');
const root = path.resolve(__dirname, '..');

function loadModule(name, stubs, processFake) {
  const file = path.join(root, 'retort', name + '.js');
  const nativeRequire = createRequire(file);
  const mod = { exports: {} };
  vm.runInThisContext('(function(require,module,exports,__dirname,process){\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file })(
    id => (Object.hasOwn(stubs, id) ? stubs[id] : nativeRequire(id)),
    mod,
    mod.exports,
    path.dirname(file),
    processFake
  );
  return mod.exports;
}

function makeMp3Models() {
  const fetchImpl = async url => {
    if (url.includes('/api/tags')) {
      return { ok: true, json: async () => ({ models: [{ name: 'qwen3.5-4b-mp3-struct:latest' }] }) };
    }
    return { ok: true, json: async () => ({ data: [] }) };
  };
  return Models.createModelService({ localProbe: () => Models.probeLocal(fetchImpl), clientFor: () => null });
}

test('strict structured call falls back to unpacked after two failed attempts and logs visibly', async () => {
  const models = makeMp3Models();
  await models.view({ refresh: true });
  await models.select('qwen3.5-4b-mp3-struct', models.current().revision);
  const seenSettings = [];
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  const origProfile = Models.profile;
  Models.profile = id => models.profile(id || 'qwen3.5-4b-mp3-struct');
  try {
    let calls = 0;
    const fakeAgent = {
      settings: { model: 'qwen3.5-4b-mp3-struct' },
      messages: [],
      async user() {},
      assistant: {
        async generation(opts) {
          calls++;
          seenSettings.push({ attempt: calls, unpackedFallback: !!opts.unpackedFallback });
          if (calls <= 2) return { content: JSON.stringify({ mood: 'WRONG_ENUM' }) };
          return { content: JSON.stringify({ mood: 'heroic' }) };
        }
      }
    };
    const res = await Contracts.request(fakeAgent, {
      component: 'test-strict-fallback',
      parameters: { mood: Contracts.choice(['heroic', 'somber']) },
      strictAnswer: true,
      validate(v) {
        if (!['heroic', 'somber'].includes(v.mood)) throw Error('Invalid mood enum');
        return v;
      }
    });
    assert.deepEqual(res.value, { mood: 'heroic' });
    assert.equal(res.attempt, 3);
    assert.deepEqual(seenSettings, [
      { attempt: 1, unpackedFallback: false },
      { attempt: 2, unpackedFallback: false },
      { attempt: 3, unpackedFallback: true }
    ]);
    assert.ok(
      warnings.some(w => w.includes('[MP3Fallback]') && w.includes('"fallback":"unpacked"') && w.includes('test-strict-fallback')),
      'Expected visible [MP3Fallback] warning log, got: ' + JSON.stringify(warnings)
    );
  } finally {
    Models.profile = origProfile;
    console.warn = origWarn;
  }
});

test('strict structured call succeeding on attempt 1 or 2 never triggers unpacked fallback', async () => {
  const models = makeMp3Models();
  await models.view({ refresh: true });
  await models.select('qwen3.5-4b-mp3-struct', models.current().revision);
  const seenSettings = [];
  let calls = 0;
  const fakeAgent = {
    settings: { model: 'qwen3.5-4b-mp3-struct' },
    messages: [],
    async user() {},
    assistant: {
      async generation(opts) {
        calls++;
        seenSettings.push({ attempt: calls, unpackedFallback: !!opts.unpackedFallback });
        return { content: JSON.stringify({ mood: calls === 1 ? 'BAD' : 'somber' }) };
      }
    }
  };
  const res = await Contracts.request(fakeAgent, {
    component: 'test-no-fallback',
    parameters: { mood: Contracts.choice(['heroic', 'somber']) },
    strictAnswer: true,
    validate(v) {
      if (!['heroic', 'somber'].includes(v.mood)) throw Error('Invalid mood enum');
      return v;
    }
  });
  assert.deepEqual(res.value, { mood: 'somber' });
  assert.deepEqual(seenSettings, [
    { attempt: 1, unpackedFallback: false },
    { attempt: 2, unpackedFallback: false }
  ]);
});

test('modelTransport packs ~MP3 by default and skips ~MP3 with json_schema when unpackedFallback is true', async () => {
  const capturedBodies = [];
  let nextReply = '{"mood":"heroic"}';
  class FakeOpenAI {
    constructor() {
      this.chat = {
        completions: {
          create: async reqBody => {
            capturedBodies.push(reqBody);
            const reply = nextReply;
            if (!reqBody.stream) {
              return { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: reply } }] };
            }
            return (async function* () {
              yield { choices: [{ index: 0, delta: { content: reply }, finish_reason: 'stop' }] };
            })();
          }
        }
      };
    }
  }
  const env = { HOLODEK_OLLAMA_URL: 'http://localhost:11434/v1' };
  const processFake = { env, cwd: () => root };
  const website = { useForGameModels: () => false, withSnapshot: work => work(), status: async () => ({ worker: { models: [] } }) };
  const modelsMod = loadModule('gameModels', {
    './websiteAi': { service: () => website, modelClient: () => ({ source: 'website' }) },
    './pcModelHost': { localOllamaURL: () => env.HOLODEK_OLLAMA_URL },
    './doryMP3Host': { installed: () => false, ensure: async () => 'http://127.0.0.1:11846/v1' },
    'node:fs': { readFileSync() { throw Error('No key files'); } },
    openai: { OpenAI: FakeOpenAI }
  }, processFake);
  const fetchImpl = async url => {
    if (url.includes('/api/tags')) return { ok: true, json: async () => ({ models: [{ name: 'qwen3.5-4b-mp3-struct:latest' }] }) };
    return { ok: true, json: async () => ({ data: [] }) };
  };
  const service = modelsMod.createModelService({ localProbe: () => modelsMod.probeLocal(fetchImpl), clientFor: () => null });
  await service.view();
  await service.select('qwen3.5-4b-mp3-struct', service.current().revision);

  const transportMod = loadModule('modelTransport', {
    './gameModels': modelsMod,
    './settingLayer': { applyBody: body => body },
    './coreNarrativeContext': { attach: messages => messages },
    './deltaContext': { applyDeltaAppend: messages => ({ messages }), defaultTracker: { observe() {} } },
    './microscopeAssembly': { formatMemoryForModel: messages => messages },
    './generationDiagnostics': { report() {}, workerProgress() {} }
  }, processFake);

  const baseSettings = {
    model: 'qwen3.5-4b-mp3-struct',
    component: 'test-transport-unpacked',
    parameters: { mood: { type: String, enum: ['heroic', 'somber'] } },
    strictParameters: true,
    strictAnswer: true
  };
  const messages = [
    { role: 'system', content: 'Return JSON.' },
    { role: 'user', content: 'Pick a mood.' }
  ];

  // 1) Normal structured attempt: packed history, unpacked schema and output
  let packedOut = '';
  const historyMessages = [messages[0], { role: 'user', content: 'The party entered the ruined temple.' },
    { role: 'assistant', content: 'The temple doors closed behind them.' }, messages[1]];
  for await (const chunk of transportMod.stream(baseSettings, historyMessages, { models: service })) {
    if (chunk.contentDelta) packedOut += chunk.contentDelta;
  }
  assert.equal(packedOut, '{"mood":"heroic"}');
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].response_format?.type, 'json_schema');
  assert.equal(capturedBodies[0].messages[1].content, Packer.packV3(historyMessages[1].content, { side: 'input' }).packed);
  assert.match(capturedBodies[0].messages.at(-1).content, /^Pick a mood\./);

  // 2) Fallback attempt: skips ~MP3 wire packing, keeps json_schema response_format, accepts plain JSON
  nextReply = '{"mood":"somber"}';
  let unpackedOut = '';
  for await (const chunk of transportMod.stream({ ...baseSettings, unpackedFallback: true }, messages, { models: service })) {
    if (chunk.contentDelta) unpackedOut += chunk.contentDelta;
  }
  assert.equal(unpackedOut, '{"mood":"somber"}');
  assert.equal(capturedBodies.length, 2);
  assert.equal(capturedBodies[1].response_format?.type, 'json_schema');
  assert.ok(!JSON.stringify(capturedBodies[1].messages).split(require('../retort/microscopeMP3').PLAIN_TEXT_INSTRUCTION).join('').includes('~MP3'), 'Unpacked fallback call must not pack with ~MP3');
});
