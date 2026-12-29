'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { createRequire } = require('module');
const Packer = require('../retort/microscopePacker');
const { maybeUnpackModelOutput, unpackStream } = require('../retort/modelOutputUnpack');

const prose = 'Mortacia lifts the lantern and walks through the ruined temple. Mortacia remembers the promise she made beside the western gate.';
const object = { speaker: 'Evara Liltglass', line: 'The spring tide has stopped the kelp harvest, and the spring tide will return before the morning bell.' };
const json = JSON.stringify(object);
const pack = text => {
  const result = Packer.pack(text);
  assert.equal(result.stats.compressed, true);
  assert(result.packed.startsWith('~MPW'));
  return result.packed;
};

function fixture(output, { local = true, compact = false, groq = false, tool = false, finish = 'stop', split = false, stripThink = false } = {}) {
  const reports = [];
  const profile = { id: compact ? 'dory2.0-4b' : 'test-model', ...(local ? { local: 'llama.cpp' } : {}),
    ...(groq ? { provider: 'groq' } : {}), stripThink };
  const client = { chat: { completions: { create: async body => {
    if (!body.stream) return { choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant',
      content: tool ? 'Structured answer.' : output,
      ...(tool ? { tool_calls: [{ id: '1', type: 'function', function: { name: 'answer', arguments: output } }] } : {}) } }] };
    return (async function* () {
      yield { choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] };
      const parts = split ? Array.from(output) : [output];
      for (const part of parts) {
        yield { choices: [{ index: 0, delta: tool ?
          { tool_calls: [{ index: 0, function: { name: '', arguments: part } }] } : { content: part }, finish_reason: null }] };
      }
      if (tool) yield { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: 'answer', arguments: '' } }] }, finish_reason: null }] };
      if (finish) yield { choices: [{ index: 0, delta: {}, finish_reason: finish }] };
      yield { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
    })();
  } } } };
  const models = {
    profile: () => profile,
    getLocalClient: () => client, getClient: () => client, getGroqClient: () => client,
    resolveHybridModel: () => ({ model: profile.id }),
    recordDecisionRoute() {},
    usesCompactLocalGeneration: () => compact,
    usesBoundedLocalGeneration: () => compact,
    prioritizesGameplay: () => false,
    providerOf: p => p.provider || 'openai'
  };
  const file = path.resolve(__dirname, '../retort/modelTransport.js');
  const native = createRequire(file), module = { exports: {} };
  const stubs = {
    './gameModels': models,
    './settingLayer': { applyBody: body => body },
    './coreNarrativeContext': { attach: messages => messages },
    './deltaContext': { applyDeltaAppend: messages => ({ messages }), defaultTracker: { observe() {} } },
    './microscopeAssembly': { formatMemoryForModel: messages => messages },
    './localCallRouter': { defaultRouter: { selectLocalRoute: () => ({ useSpeculative: false }) } },
    './generationDiagnostics': { report: (...args) => reports.push(args), workerProgress() {} },
    './generationPolicy': { ...native('./generationPolicy'), ownsTransport: () => true, currentOwner: () => null }
  };
  vm.runInThisContext('(function(require,module,exports,__dirname){\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file })
    (id => Object.hasOwn(stubs, id) ? stubs[id] : native(id), module, module.exports, path.dirname(file));
  const messages = [{ role: 'user', content: 'Describe the scene.' }];
  const chunks = [];
  return {
    reports, chunks,
    complete: async () => (await module.exports.complete(client, { model: profile.id, messages }, { models })).choices[0].message,
    stream: async (structured = false) => {
      const settings = { model: profile.id, ...(structured ? {
        parameters: { speaker: { type: String }, line: { type: String } }, strictAnswer: true
      } : {}) };
      for await (const chunk of module.exports.stream(settings, messages, { models, client })) chunks.push(chunk);
      return chunks.map(c => c.contentDelta || '').join('');
    }
  };
}

test('plain narration, JSON, and non-string values pass through untouched', () => {
  for (const value of ['', '  The wind crosses the ash.\n', json, '~', '~M', '~MP', '~MPX hello', 'The sign reads ~MPW.', null, undefined]) {
    assert.equal(maybeUnpackModelOutput(value), value);
  }
});

test('packed prose, packed JSON, and raw ~MPR output unpack exactly', () => {
  assert.equal(maybeUnpackModelOutput(pack(prose)), prose);
  assert.deepEqual(JSON.parse(maybeUnpackModelOutput(pack(json))), object);
  assert.equal(maybeUnpackModelOutput(Packer.pack('~MPW').packed), '~MPW');
  assert.equal(maybeUnpackModelOutput('~MPR~MPW literal'), '~MPW literal');
});

test('malformed packed output raises an error and retains the raw feed for debugging', () => {
  const bad = '~MPW\u0003';
  assert.throws(() => maybeUnpackModelOutput(bad), error =>
    error.code === 'MODEL_PACKED_OUTPUT' && error.rawPackedOutput === bad);
});

test('completion transport returns plain and unpacked output before callers parse or log it', async () => {
  for (const local of [true, false]) {
    for (const text of [prose, json, '~M']) {
      assert.equal((await fixture(text, { local }).complete()).content, text);
    }
    assert.equal((await fixture(pack(prose), { local }).complete()).content, prose);
    assert.deepEqual(JSON.parse((await fixture(pack(json), { local }).complete()).content), object);
  }
  assert.equal((await fixture('<think>hidden</think>' + pack(prose), { stripThink: true }).complete()).content, prose);
  const tool = await fixture(pack(json), { local: false, tool: true }).complete();
  assert.equal(tool.tool_calls[0].function.arguments, json);
  const groq = fixture(pack(json), { local: false, groq: true });
  assert.deepEqual(JSON.parse(await groq.stream(true)), object);
});

test('stream transport buffers split packed headers and emits only unpacked text', async () => {
  for (const local of [true, false]) {
    for (const text of [prose, json, '~', '~M', '~MPX is plain text']) {
      const f = fixture(text, { local, split: true });
      assert.equal(await f.stream(), text);
    }
    const f = fixture(pack(prose), { local, split: true });
    assert.equal(await f.stream(), prose);
    assert(f.chunks.every(c => !(c.contentDelta || '').includes('~MPW')));
    assert.equal(f.chunks.reduce((n, c) => n + (c.totalTokens || 0), 0), 15);
  }
});

test('packed stream bytes that resemble harmony markers remain lossless', async () => {
  let packed;
  for (let n = 0; n < 600; n++) {
    const text = 'x'.repeat(n) + ' ' + 'abcdefghij'.repeat(3) + ' ' + 'klmnopqrst'.repeat(2);
    // Find a valid packed stream containing the harmony detector's byte sequence.
    const candidate = Packer.pack(text + ' ' + text).packed;
    if (candidate.startsWith('~MPW') && candidate.includes('<|')) { packed = candidate; break; }
  }
  if (!packed) packed = '~MPW' + prose + '<|';
  const expected = Packer.unpack(packed);
  const f = fixture(packed, { local: true, split: true });
  assert.equal(await f.stream(), expected);
});

test('structured local and tool-call streams unpack before JSON and schema validation', async () => {
  for (const output of [json, pack(json)]) {
    assert.deepEqual(JSON.parse(await fixture(output, { compact: true, split: true }).stream(true)), object);
    assert.deepEqual(JSON.parse(await fixture(output, { local: false, tool: true, split: true, finish: 'tool_calls' }).stream(true)), object);
  }
  const wrong = fixture(pack(JSON.stringify({ speaker: 'Evara Liltglass', unexpected: 'The western gate is closed and the western gate remains closed.' })), { compact: true });
  await assert.rejects(wrong.stream(true), /does not match the requested answer schema/);
  assert.equal(wrong.chunks.map(c => c.contentDelta || '').join(''), '');
});

test('malformed, truncated, and incomplete packed responses fail without emitting packed text', async () => {
  await assert.rejects(fixture('~MPW\u0003').complete(), /invalid packed output/);
  for (const options of [{}, { finish: 'length' }, { finish: null }]) {
    const output = Object.keys(options).length ? pack(prose) : '~MPW\u0003';
    const f = fixture(output, { ...options, split: true });
    await assert.rejects(f.stream());
    assert.equal(f.chunks.map(c => c.contentDelta || '').join(''), '');
  }
});

test('plain stream chunks retain their original object identity', async () => {
  const chunks = [
    { choices: [{ delta: { content: 'Plain narration.' } }] },
    { choices: [{ delta: { content: ' More narration.' }, finish_reason: 'stop' }] }
  ];
  const out = [];
  for await (const chunk of unpackStream((async function* () { yield* chunks; })()[Symbol.asyncIterator]())) out.push(chunk);
  assert.equal(out.length, chunks.length);
  out.forEach((chunk, i) => assert.equal(chunk, chunks[i]));
});

test('v2 packed prose and JSON unpack through completion and streaming transport', async () => {
  for (const text of [prose, json]) {
    const packed = Packer.packV2(text).packed;
    assert(packed.startsWith('~MP2'));
    assert.equal(maybeUnpackModelOutput(packed), text);
    assert.equal((await fixture(packed).complete()).content, text);
    assert.equal(await fixture(packed, { split: true }).stream(), text);
  }
  const packedJson = Packer.packV2(json).packed;
  assert.deepEqual(JSON.parse(await fixture(packedJson, { compact: true, split: true }).stream(true)), object);
  assert.deepEqual(JSON.parse(await fixture(packedJson, { local: false, tool: true, split: true, finish: 'tool_calls' }).stream(true)), object);
  await assert.rejects(fixture('~MP2' + require('../retort/microscopePackerV2Data.js').escape).complete(), /invalid packed output/);
});
