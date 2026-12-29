
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Models = require('../retort/gameModels');
const T = require('../retort/modelTransport');

function svc(chat) {
  const s = Models.createModelService({ clientFor: () => ({ models: { list: async () => ({ data: [{ id: 'gpt-6-luna' }] }) } }),
    localProbe: async () => Models.catalog.filter(r => r.local) });
  return { ...s, getLocalClient: () => ({ chat: { completions: { create: chat } } }) };
}
async function* chunksOf(parts, structured) {
  for (const [k, p] of parts.entries()) yield structured ? { choices: [{ delta: { tool_calls: [{ index: 0, function: { ...(k ? {} : { name: 'answer' }), arguments: p } }] } }] } : { choices: [{ delta: { content: p } }] };
  yield { choices: [{ delta: {}, finish_reason: structured ? 'tool_calls' : 'stop' }] };
}

test('qwen3.5-9b is a PC-local catalog row with thinking off; Luna stays the default', async () => {
  const row = Models.catalog.find(r => r.id === 'qwen3.5-9b');
  assert.ok(row && row.local === 'ollama' && row.provider === 'local' && row.pcOnly === true);
  assert.equal(row.apiModel, 'qwen3.5-9b');
  assert.equal(row.reasoningEffort, 'none');
  assert.equal(Models.DEFAULT_MODEL, 'gpt-6-luna');
  const s = svc();
  const v = await s.view();
  assert.equal(v.all.find(m => m.id === 'qwen3.5-9b').status, 'ready');
  assert.equal(s.current().id, 'gpt-6-luna');
});

test('qwen3.5-9b sends the Ollama name with reasoning_effort none and strips leaked think blocks', async () => {
  let sent;
  const s = svc(async body => { sent = body; return { choices: [{ finish_reason: 'stop', message: { content: '<think>\nplan\n</think>\n\nThe crypt is silent.' } }] }; });
  await s.select('qwen3.5-9b', 0);
  const r = await s.withSnapshot(() => T.complete(null, { model: 'gpt-4.1-mini', messages: [{ role: 'user', content: 'look' }] }, { models: s }));
  assert.equal(sent.model, 'qwen3.5-9b');
  assert.equal(sent.reasoning_effort, 'none');
  assert.equal(r.choices[0].message.content, 'The crypt is silent.');
});

test('qwen3.5-9b streams without think blocks even when tags are split across chunks', async () => {
  const s = svc(async () => chunksOf(['<thi', 'nk>hidden</th', 'ink>Rain ', 'falls.<'], false));
  await s.select('qwen3.5-9b', 0);
  let out = ''; await s.withSnapshot(async () => { for await (const p of T.stream({ model: 'gpt-4.1-mini' }, [{ role: 'user', content: 'x' }], { models: s })) out += p.contentDelta; });
  assert.equal(out, 'Rain falls.<');
});

async function* contentChunks(parts, finish = 'stop') {
  for (const p of parts) yield { choices: [{ delta: { content: p } }] };
  yield { choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
}
async function collect(s, settings, messages = [{ role: 'user', content: 'x' }]) {
  let out = ''; await s.withSnapshot(async () => { for await (const p of T.stream({ model: 'gpt-4.1-mini', ...settings }, messages, { models: s })) out += p.contentDelta; });
  return out;
}

test('qwen3.5-9b structured stream uses grammar-constrained json_schema with thinking off and parses final JSON strictly', async () => {
  let sent;
  const s = svc(async body => { sent = body; return contentChunks(['<think>\n</think>\n{\n  "room"', ': "Crypt"\n}']); });
  await s.select('qwen3.5-9b', 0);
  const messages = [{ role: 'system', content: 'gm' }, { role: 'user', content: 'x' }, { role: 'system', content: 'later system note' }];
  const out = await collect(s, { name: 'answer', parameters: { room: String }, strictParameters: true }, messages);
  assert.equal(sent.model, 'qwen3.5-9b');
  assert.equal(sent.reasoning_effort, 'none');
  assert.equal(sent.stream, true);
  assert.ok(!sent.tools && !sent.tool_choice);
  assert.equal(sent.response_format?.type, 'json_schema');
  assert.equal(sent.response_format.json_schema.strict, true);
  assert.deepEqual(sent.response_format.json_schema.schema.required, ['room']);
  assert.deepEqual(sent.messages, [{ role: 'system', content: 'gm' }, { role: 'user', content: 'x' }, { role: 'user', content: 'Backend context and instructions:\nlater system note' }], 'qwen keeps later system notes after the leading system message without adding schema prose');
  assert.deepEqual(JSON.parse(out), { room: 'Crypt' });
});

test('qwen3.5-9b structured stream enforces enum choices and rejects invalid or non-JSON answers without repair', async () => {
  const params = { contrastRhythm: { type: String, enum: ['4,4,4,8,8', '8,8,8,4,8,4'] } };
  let s = svc(async () => contentChunks(['{"contrastRhythm": "16,16,8,16,16"}']));
  await s.select('qwen3.5-9b', 0);
  await assert.rejects(collect(s, { name: 'answer', parameters: params, strictParameters: true }), e => /contrastRhythm: value is not one of the allowed enum choices/.test(e.message));
  s = svc(async () => contentChunks(['Here is the answer: {"contrastRhythm": "4,4,4,8,8"}'])); await s.select('qwen3.5-9b', 0);
  await assert.rejects(collect(s, { name: 'answer', parameters: params, strictParameters: true }), /invalid structured JSON/);
  s = svc(async () => contentChunks(['{"contrastRhythm": "8,8,8,4,8,4"}'])); await s.select('qwen3.5-9b', 0);
  assert.deepEqual(JSON.parse(await collect(s, { name: 'answer', parameters: params, strictParameters: true })), { contrastRhythm: '8,8,8,4,8,4' });
});

test('qwen3.5-9b fix-only retry schema is sent as json_schema and plain JSON text is accepted', async () => {
  let sent;
  const s = svc(async body => { sent = body; return contentChunks(['{"fix_0": "4,4,4,8,8"}']); });
  await s.select('qwen3.5-9b', 0);
  const out = await collect(s, { name: 'answer', parameters: { fix_0: { type: String, enum: ['4,4,4,8,8'] } }, strictParameters: true },
    [{ role: 'user', content: 'Return ONLY the requested fix fields. ... through the requested Retort answer function.' }]);
  assert.equal(sent.response_format?.type, 'json_schema');
  assert.deepEqual(sent.response_format.json_schema.schema.properties.fix_0.enum, ['4,4,4,8,8']);
  assert.deepEqual(JSON.parse(out), { fix_0: '4,4,4,8,8' });
});

test('holodek-1 and gpt-oss-20b use the native json_schema path', async () => {
  let sent;
  const s = svc(async body => { sent = body; return contentChunks(['{"room":"Crypt"}']); });
  await s.select('holodek-1', 0);
  await collect(s, { name: 'answer', parameters: { room: String }, strictAnswer: true });
  assert.equal(sent.response_format?.type, 'json_schema');
  assert.ok(sent.messages.some(m => m.role === 'system' && /Reply with ONLY one JSON object/.test(m.content)), 'holodek-1 schema instruction kept');
  sent = undefined;
  const s2 = svc(async body => { sent = body; return contentChunks(['{"room":', '"Crypt"}']); });
  await s2.select('gpt-oss-20b', 0);
  assert.deepEqual(JSON.parse(await collect(s2, { name: 'answer', parameters: { room: String } })), { room: 'Crypt' });
  assert.equal(sent.response_format?.type, 'json_schema');
  assert.equal(sent.tools, undefined);
  assert.equal(sent.tool_choice, undefined);
});
test('qwen3.5-9b not in PC Ollama: selection is refused, no other model substituted', async () => {
  const s = Models.createModelService({ clientFor: () => null, localProbe: async () => Models.catalog.filter(r => r.id === 'gpt-oss-20b') });
  await assert.rejects(s.select('qwen3.5-9b', 0), e => e.status === 409 && /qwen3.5-9b is not installed/.test(e.message));
  assert.equal(s.current().id, 'gpt-6-luna');
});

test('portrait workshop scene plans turn thinking off for qwen3.5-9b only', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'retort', 'scenePlanSpec.js'), 'utf8');
  assert.match(src, /think: model\.reasoningEffort === 'none' \? false : 'low'/);
});

test('generationPolicy fails fast on deterministic Qwen Jinja template 500 errors without retrying', () => {
  const Policy = require('../retort/generationPolicy');
  const err = Object.assign(new Error("500 raise_exception('System message must be at the beginning.')"), { status: 500 });
  assert.equal(Policy.providerRetry(err), false);
  assert.equal(Policy.recoverable(err, 'transport'), false);
});

test('qwen3.5-4b, qwen3.5-2b, qwen3.5-0.8b, and qwen3.5-hybrid are PC-local catalog rows; Luna stays default', () => {
  for (const id of ['qwen3.5-4b', 'qwen3.5-2b', 'qwen3.5-0.8b', 'qwen3.5-hybrid']) {
    const row = Models.catalog.find(r => r.id === id);
    assert.ok(row, id + ' exists in catalog');
    assert.equal(row.local, 'ollama');
    assert.equal(row.provider, 'local');
    assert.equal(row.pcOnly, true);
    assert.equal(row.singleLeadingSystem, true);
    assert.equal(row.reasoningEffort, 'none');
    assert.equal(row.stripThink, true);
    assert.equal(Models.isQwen35Model(id), true);
  }
  const hybrid = Models.catalog.find(r => r.id === 'qwen3.5-hybrid');
  assert.deepEqual(hybrid.requiresLocalModels, ['qwen3.5-4b', 'qwen3.5-2b']);
  assert.equal(hybrid.hybridRoutes.heavy, 'qwen3.5-4b');
  assert.equal(hybrid.hybridRoutes.ordinary, 'qwen3.5-2b');
  assert.equal(hybrid.hybridRoutes.fast, 'qwen3.5-2b');
  assert.equal(Models.DEFAULT_MODEL, 'gpt-6-luna');
});

test('probeLocal exposes qwen3.5-hybrid only when both qwen3.5-4b and qwen3.5-2b are installed', async () => {
  const fakeFetch = tags => async () => ({ ok: true, json: async () => ({ models: tags.map(name => ({ name })) }) });
  const only2b = await Models.probeLocal(fakeFetch(['qwen3.5-2b:latest']));
  assert.equal(only2b.some(r => r.id === 'qwen3.5-hybrid'), false);
  const both = await Models.probeLocal(fakeFetch(['qwen3.5-4b:latest', 'qwen3.5-2b:latest']));
  assert.equal(both.some(r => r.id === 'qwen3.5-hybrid'), true);
});

test('qwen3.5-hybrid routes heavy structured components to 4B and ordinary/fast/default calls to 2B', async () => {
  const Policy = require('../retort/generationPolicy');
  const sentBodies = [];
  const s = svc(async body => { sentBodies.push(body); return contentChunks(['{"ok":true}']); });
  await s.select('qwen3.5-hybrid', 0);
  const hybridProfile = s.profile('gpt-4.1-mini');
  for (const comp of ['room-illustration', 'physical-puzzle', 'campaign-atlas', 'level-spec', 'sid-composition', 'district-plan', 'living-region', 'quest-required-placement', 'resident-conversation-topics', 'npc-encounter']) {
    const route = Models.resolveHybridModel(hybridProfile, { component: comp + '|{"geoKey":"0,0,0"}' });
    assert.equal(route.tier, 'heavy', comp);
    assert.equal(route.model, 'qwen3.5-4b', comp);
  }
  for (const comp of ['story-response', 'inhabitants', 'portable-items', 'spell-flavor', 'environment-intent', null]) {
    const route = Models.resolveHybridModel(hybridProfile, { component: comp });
    assert.equal(route.tier, 'ordinary', String(comp));
    assert.equal(route.model, 'qwen3.5-2b', String(comp));
  }
  for (const comp of ['dialogue-cache', 'npc-reply-cache', 'object-name']) {
    const route = Models.resolveHybridModel(hybridProfile, { component: comp });
    assert.equal(route.tier, 'fast', comp);
    assert.equal(route.model, 'qwen3.5-2b', comp);
  }
  // Verify transport picks up Policy.withTransportOwner component automatically and uses json_schema + singleLeadingSystem
  const heavyUnit = Policy.budget('room-illustration|{"geoKey":"0,0,0"}');
  await Policy.withTransportOwner(heavyUnit, () => collect(s, { name: 'answer', parameters: { ok: Boolean }, strictParameters: true },
    [{ role: 'system', content: 'sys1' }, { role: 'user', content: 'draw' }, { role: 'system', content: 'sys2' }]));
  const heavySent = sentBodies.at(-1);
  assert.equal(heavySent.model, 'qwen3.5-4b');
  assert.equal(heavySent.response_format?.type, 'json_schema');
  assert.equal(heavySent.reasoning_effort, 'none');
  assert.deepEqual(heavySent.messages, [{ role: 'system', content: 'sys1' }, { role: 'user', content: 'draw' }, { role: 'user', content: 'Backend context and instructions:\nsys2' }]);
  assert.equal('component' in heavySent, false);
  // Untagged ordinary turn routes to 2B
  await collect(s, { name: 'answer', parameters: { ok: Boolean }, strictParameters: true }, [{ role: 'user', content: 'look around' }]);
  assert.equal(sentBodies.at(-1).model, 'qwen3.5-2b');
});

test('hybrid repair escalates to 4B within the same bounded generation owner', async () => {
  const Policy = require('../retort/generationPolicy'), sent = [];
  const s = svc(async body => { sent.push(body.model); return contentChunks(['{"ok":true}']); });
  await s.select('qwen3.5-hybrid', 0);
  const unit = Policy.budget('portable-items|test');
  for (let n=0;n<2;n++) {
    Policy.claim(unit);
    await Policy.withTransportOwner(unit, () => collect(s, { parameters: { ok: Boolean }, strictParameters: true }));
  }
  assert.deepEqual(sent,['qwen3.5-2b','qwen3.5-4b']);
});

test('an unowned local structured answer that hits the output limit retries with 4B, without publishing partial JSON', async () => {
  const sent=[];
  const s=svc(async body=>{sent.push(body);return sent.length===1?contentChunks(['{"ok":'], 'length'):contentChunks(['{"ok":true}']);});
  await s.select('qwen3.5-hybrid',0);
  assert.deepEqual(JSON.parse(await collect(s,{parameters:{ok:Boolean},strictParameters:true})),{ok:true});
  assert.deepEqual(sent.map(body=>body.model),['qwen3.5-2b','qwen3.5-4b']);
  assert.match(sent[1].messages.at(-1).content,/incomplete or invalid/);
});

test('MiniCPM uses grammar JSON rather than incompatible streamed tool calls', async () => {
  let sent;
  const s=svc(async body=>{sent=body;return contentChunks(['{"item":"bronze sword"}']);});
  await s.select('minicpm5-2b',0);
  assert.deepEqual(JSON.parse(await collect(s,{parameters:{item:String},strictParameters:true})),{item:'bronze sword'});
  assert.equal(sent.response_format.type,'json_schema');assert.equal(sent.tools,undefined);
});

for (const model of ['qwen3.5-9b','qwen3.5-4b','qwen3.5-2b','qwen3.5-hybrid']) test(`${model} fits opted-in visual bounds without altering kind or fiction`, async () => {
  const s = svc(async () => contentChunks(['{"x":320,"y":-80,"name":"painted gate"}']));
  await s.select(model,0);
  const parameters={x:{type:Number,minimum:-80,maximum:319,multipleOf:1},y:{type:Number,minimum:-60,maximum:199,multipleOf:1},name:String};
  assert.deepEqual(JSON.parse(await collect(s,{parameters,strictParameters:true,visualBounds:true})),{x:319,y:-60,name:'painted gate'});
  await assert.rejects(collect(s,{parameters,strictParameters:true}),/maximum 319/);
});

test('itemAuthoring.validate emits surgical Repair issues for a single bad row and preserves valid rows', () => {
  const ItemAuthoring = require('../retort/itemAuthoring');
  const Repair = require('../retort/generationRepair');
  const C = require('../retort/generationContracts');
  const raw = {
    items: [
      { name: 'iron dagger', type: 'weapon', attack_modifier: 3, damage_modifier: 4, ac: 0, magic: 0, consumable_kind: 'none', description: 'A notched iron blade wrapped in worn leather.' },
      { name: 'rusty mace', type: 'weapon', attack_modifier: 3, damage_modifier: 4, ac: 0, magic: 0, consumable_kind: 'none', description: 'Deals 1d8 damage with attack +3.' },
      { name: 'oak buckler', type: 'shield', attack_modifier: 0, damage_modifier: 0, ac: 1, magic: 0, consumable_kind: 'none', description: 'A banded wooden buckler scarred by old blows.' }
    ]
  };
  let caught;
  try { ItemAuthoring.validate(raw, { count: 3, types: ['weapon', 'shield', 'armor', 'other'] }); } catch (e) { caught = e; }
  assert.ok(caught && caught.code === 'GENERATION_VALIDATION');
  assert.deepEqual(caught.issues.map(i => i.path), ['$.items[1].description']);
  const params = {
    items: { type: C.list({ name: C.text(80), type: C.choice(['weapon', 'shield', 'armor', 'other']), ...ItemAuthoring.parameters(), consumable_kind: C.choice(['none', 'healing']), description: C.text(240) }), minItems: 3, maxItems: 3 }
  };
  const plan = Repair.prepare(params, raw, caught.issues);
  assert.ok(plan, 'Repair.prepare should produce a surgical plan');
  assert.deepEqual(Object.keys(plan.parameters), ['fix_0']);
  const repaired = Repair.apply(plan, { fix_0: 'A heavy iron mace with pitted flanges.' });
  assert.equal(repaired.items[0].name, 'iron dagger');
  assert.equal(repaired.items[2].name, 'oak buckler');
  const accepted = ItemAuthoring.validate(repaired, { count: 3, types: ['weapon', 'shield', 'armor', 'other'] });
  assert.equal(accepted.length, 3);
});
