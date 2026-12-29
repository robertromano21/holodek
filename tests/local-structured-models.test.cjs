'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Models = require('../retort/gameModels');
const T = require('../retort/modelTransport');
const Stored = require('../retort/microscopeStructuredMemory');
const Packer = require('../retort/microscopePacker');
const Contracts = require('../retort/generationContracts');
const { createRuntime } = require('../retort/gameRetort');

const parameters = { mood: { type: String, enum: ['heroic', 'somber'] } };
const history = 'The party crossed the western bridge and promised to return the silver lantern.';
const prior = 'The keeper remembered the promise and opened the lower gate.';
const task = 'Choose the mood for the keeper: heroic or somber.';

function fixture(reply = () => '{"mood":"heroic"}') {
  const sent = [];
  const create = async body => {
    sent.push(body);
    const output = reply(body, sent.length);
    if (!body.stream) return { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: output } }] };
    return (async function* () {
      if (body.tools?.length) {
        yield { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: body.tools[0].function.name, arguments: output } }] } }] };
        yield { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] };
      } else {
        yield { choices: [{ index: 0, delta: { content: output }, finish_reason: 'stop' }] };
      }
    })();
  };
  const client = { chat: { completions: { create } } };
  const service = Models.createModelService({
    clientFor: () => ({ ...client, models: { list: async () => ({ data: [{ id: 'gpt-6-luna' }] }) } }),
    localProbe: async () => Models.catalog.filter(row => row.local)
  });
  const models = { ...service, getLocalClient: () => client, getClient: () => client, getXaiClient: () => client, getGroqClient: () => client };
  const runtime = createRuntime({ models, client, log() {} });
  return { sent, service, models, client, runtime };
}

async function collect(iterator) {
  let out = '';
  for await (const chunk of iterator) out += chunk.contentDelta || '';
  return out;
}

function messages() {
  return [
    { role: 'system', content: 'Full core system prompt.' },
    { role: 'user', content: history },
    { role: 'assistant', content: prior },
    { role: 'user', content: task }
  ];
}

for (const row of Models.catalog.filter(model => model.local)) {
  test(row.id + ' uses native JSON schema for structured answers on the first attempt', async () => {
    const trained = Stored.isMP3(row);
    const f = fixture(() => '{"mood":"heroic"}');
    f.service.restore(row.id);
    const input = messages();
    const answer = await f.service.withSnapshot(() => collect(T.stream(
      { model: row.id, parameters, strictParameters: true, strictAnswer: true }, input, { models: f.models, client: f.client })));
    assert.deepEqual(JSON.parse(answer), { mood: 'heroic' });
    assert.equal(f.sent.length, 1);
    const body = f.sent[0];
    assert.equal(body.response_format?.type, 'json_schema');
    assert.equal(body.response_format.json_schema.strict, true);
    assert.deepEqual(body.response_format.json_schema.schema.properties.mood.enum, ['heroic', 'somber']);
    assert.equal(body.tools, undefined);
    assert.equal(body.tool_choice, undefined);
    assert.ok(body.messages.some(m => m.content === 'Full core system prompt.'));
    if (trained) {
      assert.ok(body.messages.some(m => m.content === Packer.packV3(history, { side: 'input' }).packed));
    } else {
      assert.ok(!JSON.stringify(body.messages).split(require('../retort/microscopeMP3').PLAIN_TEXT_INSTRUCTION).join('').includes('~MP3'));
      for (const text of [history, prior, task]) assert.ok(body.messages.some(m => typeof m.content === 'string' && m.content.includes(text)), text);
    }

    const schema = body.response_format.json_schema.schema;
    const completion = await f.service.withSnapshot(() => T.complete(f.client, {
      model: row.id, messages: messages(),
      tools: [{ type: 'function', function: { name: 'answer', parameters: schema } }],
      tool_choice: { type: 'function', function: { name: 'answer' } }
    }, { models: f.models }));
    assert.equal(completion.choices[0].message.content, '{"mood":"heroic"}');
    assert.equal(f.sent[1].response_format?.type, 'json_schema');
    assert.equal(f.sent[1].tools, undefined);
    if (!trained) assert.ok(!JSON.stringify(f.sent[1].messages).split(require('../retort/microscopeMP3').PLAIN_TEXT_INSTRUCTION).join('').includes('~MP3'));
  });
}

test('switching from a trained model to base models stores and sends plain structured history', async () => {
  const f = fixture(body => {
    const id = f.service.current().id;
    if (!body.response_format && Stored.isMP3(Models.catalog.find(row => row.id === id)))
      return Packer.packV3('Plain prose.', { side: 'output' }).packed;
    if (!body.response_format) return 'Plain prose.';
    return JSON.stringify({ keeper: 'Control keeper for ' + id });
  });
  const original = Models.profile;
  Models.profile = requested => f.service.profile(requested);
  try {
    for (const id of ['qwen3.5-4b-mp3-struct', 'qwen3.5-4b', 'qwen3.5-2b', 'dory2.0-4b', 'minicpm5-2b', 'gpt-oss-20b']) {
      f.service.restore(id);
      const trained = Stored.isMP3(f.service.profile(id));
      await f.service.withSnapshot(() => f.runtime.run(f.runtime.retort(async $ => {
        $.model = id;
        await $.user(history);
        await $.user('Name the keeper.');
        const result = await Contracts.request($, {
          component: 'test-local-control-' + id,
          parameters: { keeper: String }, strictAnswer: true
        });
        assert.deepEqual(result.value, { keeper: 'Control keeper for ' + id });
        const accepted = $.messages.at(-1);
        if (trained) {
          assert.ok(accepted.packedContent.startsWith('~MP3'));
          assert.ok(Stored.records($).length > 0);
        } else {
          assert.equal(accepted.packedContent, undefined);
          assert.equal(accepted.content, JSON.stringify({ keeper: 'Control keeper for ' + id }));
          assert.deepEqual(Stored.records($), []);
          assert.equal(Stored.lookup(accepted.content), null);
        }
        await $.user('Continue the story.');
        const story = await $.assistant.generation({});
        assert.equal(story.content, 'Plain prose.');
        const next = f.sent.at(-1);
        assert.equal(next.response_format, undefined);
        if (!trained) {
          assert.ok(!JSON.stringify(next.messages).includes('~MP3'));
          assert.ok(next.messages.some(m => m.role === 'assistant' && m.content === accepted.content));
        }
      }), null, { shouldSaveToLog: false }));
    }
  } finally { Models.profile = original; }
});

test('a base local model retries invalid structured answers with native JSON schema and plain messages', async () => {
  const f = fixture((body, n) => n <= 2 ? '{"mood":"unknown"}' : '{"mood":"somber"}');
  f.service.restore('qwen3.5-2b');
  const original = Models.profile, originalSnapshot = Models.snapshot;
  Models.profile = requested => f.service.profile(requested);
  Models.snapshot = () => f.service.snapshot();
  try {
    await f.service.withSnapshot(() => f.runtime.run(f.runtime.retort(async $ => {
      $.model = 'qwen3.5-2b';
      await $.user(task);
      const result = await Contracts.request($, { component: 'test-local-control-retry', parameters, strictAnswer: true });
      assert.deepEqual(result.value, { mood: 'somber' });
      assert.equal($.messages.at(-1).packedContent, undefined);
    }), null, { shouldSaveToLog: false }));
  } finally { Models.profile = original; Models.snapshot = originalSnapshot; }
  assert.equal(f.sent.length, 3);
  for (const body of f.sent) {
    assert.equal(body.response_format?.type, 'json_schema');
    assert.equal(body.tools, undefined);
    assert.ok(!JSON.stringify(body.messages).split(require('../retort/microscopeMP3').PLAIN_TEXT_INSTRUCTION).join('').includes('~MP3'));
  }
  assert.ok(f.sent.at(-1).messages.some(m => typeof m.content === 'string' &&
    m.content.includes('as one JSON object matching the requested schema')));
  assert.ok(!f.sent.at(-1).messages.some(m => typeof m.content === 'string' &&
    m.content.includes('through the requested Retort answer function')));
});

test('Luna remains the default and cloud structured calls keep their existing tool-call transport', async () => {
  assert.equal(Models.DEFAULT_MODEL, 'gpt-6-luna');
  for (const id of ['gpt-6-luna', 'grok-4.20-0309-non-reasoning']) {
    const f = fixture();
    f.service.restore(id);
    const answer = await f.service.withSnapshot(() => collect(T.stream(
      { model: id, parameters, strictParameters: true }, messages(), { models: f.models, client: f.client })));
    assert.deepEqual(JSON.parse(answer), { mood: 'heroic' });
    const body = f.sent[0];
    assert.equal(body.response_format, undefined);
    assert.equal(body.tools?.length, 1);
    assert.equal(body.tool_choice?.type, 'function');
    assert.ok(!JSON.stringify(body.messages).split(require('../retort/microscopeMP3').PLAIN_TEXT_INSTRUCTION).join('').includes('~MP3'));

    const schema = { type: 'object', properties: { mood: { type: 'string' } } };
    await f.service.withSnapshot(() => T.complete(f.client, {
      model: id, messages: messages(), tools: [{ type: 'function', function: { name: 'answer', parameters: schema } }]
    }, { models: f.models }));
    assert.equal(f.sent[1].tools?.length, 1);
    assert.equal(f.sent[1].response_format, undefined);
  }
});
