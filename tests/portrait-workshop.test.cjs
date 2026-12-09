'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp, ollamaRecipeRequest } = require('../tools/serve-portrait-workshop.cjs');
const Art = require('../assets/roomIllustration');
const RoomBrief = require('../assets/portraitRoomBrief');
const Flags = require('../retort/worldFlags');
const RoomArt = require('../retort/roomIllustration');
const Pencil = require('../assets/portraitDrawing');
const Studio = require('../tools/portrait-studio.cjs');
const samples = require('../assets/portrait-samples');
const { createCanvas, loadImage } = require('canvas');
const { vista } = require('./fixtures/room-art.cjs');

async function start(t, options) {
  const server = createApp({
    listModels: async () => ({ options: [{ id: 'gpt-oss-20b', name: 'Local model', local: true }], selected: 'gpt-oss-20b' }),
    ...options,
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, body, origin = base) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  });
  return { base, post };
}

const brief = { name: 'Copper Divide', description: 'An open sandstone canyon divides a wide plateau beneath a copper sky.', environment: 'outdoor' };

test('the standalone page serves the shared painter and builds the selected model’s prompt without generation', async t => {
  const { base, post } = await start(t, { author: () => assert.fail('Building a prompt must not call the model.') });
  assert.equal((await fetch(base + '/api/health').then(response => response.json())).workshop, 'holodek-room-portraits');
  const html = await fetch(base + '/portrait-workshop.html').then(response => response.text());
  assert.match(html, /href="http:\/\/127\.0\.0\.1:3000\/portrait-workshop\.html"/);
  assert.doesNotMatch(html.match(/<a id="generator-link"[^>]+>/)[0], /target="_blank"/);
  for (const [, asset] of html.matchAll(/src="\.\/(assets\/[^" ]+)"/g)) assert.equal((await fetch(base + '/' + asset)).status, 200, asset);
  assert.equal((await fetch(base + '/keys/openai.key')).status, 404);
  assert.equal((await post('/api/prompt', { ...brief, description: '   ' })).status, 400);
  const longBrief = { ...brief, description: brief.description.repeat(65) + ' The foreground holds one kneeling figure.' };
  const longPrompt = await post('/api/prompt', longBrief).then(response => response.json());
  assert.ok(longPrompt.prompt.includes(longBrief.description));
  assert.equal((await post('/api/generate', brief, 'https://other.example')).status, 403);
  const event = { phase: 'session_opened', session: '152293f1-347e-44b4-bd9f-a9ce4f91e002' };
  assert.equal((await post('/api/workshop-event', event)).status, 204);
  assert.equal((await post('/api/workshop-event', event, 'https://other.example')).status, 403);
  const result = await post('/api/prompt', { ...brief, model: 'holodek-1' }).then(response => response.json());
  assert.match(result.prompt, /^Paint this established place/);
  assert.ok(result.prompt.includes(brief.name) && result.prompt.includes(brief.description) && result.prompt.includes('"indoor":false'));
  assert.equal(result.prompt, RoomBrief.planningPrompt(RoomBrief.targetFrom(brief), 'holodek-1', Flags.snapshot()));
});

test('each genre can fill a room brief offline and supplies an alternative on the next build', () => {
  for (const genre of RoomBrief.genres) {
    const room = RoomBrief.buildRoom(genre);
    const target = RoomBrief.targetFrom(room);
    assert.equal(target.visualGenre, genre);
    assert.equal(typeof target.indoor, 'boolean');
    assert.notEqual(RoomBrief.buildRoom(genre, room.name).name, room.name);
    const prompt = RoomBrief.planningPrompt(target, 'gpt-oss-20b', { ART_CATALOG: true, ROOM_ART_COMPOSITION: true });
    assert.ok(prompt.includes(room.name) && prompt.includes(room.description), genre);
    assert.ok(prompt.includes('"visualGenre":' + JSON.stringify(genre)));
  }
  const target = RoomBrief.targetFrom(brief);
  assert.equal(RoomBrief.planningPrompt(target, 'gpt-6-luna', {
    ...Flags.snapshot(), ARCHITECTURE_EXPANSION: false,
  }), RoomArt.prompt(target) + RoomArt.catalogPrompt(target));
  assert.throws(() => RoomBrief.buildRoom(''), /Choose a genre/);
  assert.throws(() => RoomBrief.targetFrom({ ...brief, genre: 'unsupported' }), /Choose a supported genre/);
});

test('portrait generation validates the shared recipe and serializes explicit requests', async t => {
  let release, started;
  const waiting = new Promise(resolve => { started = resolve; });
  let stopped = false;
  const { post } = await start(t, { stop: () => { stopped = true; }, author: async (target, model) => {
    assert.equal(target.description, brief.description);
    assert.equal(target.visualGenre, 'desert-fantasy');
    assert.equal(model, 'gpt-oss-20b');
    await new Promise(resolve => { release = resolve; started(); });
    return vista();
  } });
  const body = { ...brief, model: 'gpt-oss-20b', genre: 'desert-fantasy' };
  assert.equal((await post('/api/generate', { ...brief, model: 'gpt-6-luna' })).status, 409);
  const first = post('/api/generate', body);
  await waiting;
  try {
    assert.equal((await post('/api/generate', body)).status, 409);
    assert.equal((await post('/api/stop', { pid: process.pid })).status, 409);
  } finally { release(); }
  const response = await first;
  assert.equal(response.status, 200);
  const { portrait, prompt } = await response.json();
  assert.equal(portrait.name, brief.name);
  assert.match(portrait.source, /^[a-f0-9]{64}$/);
  assert.deepEqual(portrait.plan, Art.validate(vista()));
  assert.match(prompt, /Copper Divide/);
  assert.equal((await post('/api/stop', { pid: -1 })).status, 409);
  assert.equal((await post('/api/stop', { pid: process.pid }, 'https://other.example')).status, 403);
  assert.equal(stopped, false);
  assert.deepEqual(await post('/api/stop', { pid: process.pid }).then(reply => reply.json()), { stopping: true });
  assert.equal(stopped, true);
});

test('local recipe recovery requests supported painters and keeps the first attempt open to custom ink', () => {
  const schema = { properties: { layers: { type: 'array', items: { properties: {
    kind: { type: 'string', pattern: '^[a-z]+$' },
    ink: { type: ['string', 'null'] },
    x: { type: 'number', minimum: -80, maximum: 319 },
  } } } } };
  const body = { model: 'gpt-oss:20b', messages: [{ role: 'user', content: 'Draw this room.' }] };
  const original = ollamaRecipeRequest(body, schema).format.properties.layers;
  assert.equal(original.minItems, 6);
  assert.equal(original.items.properties.kind.pattern, '^[a-z]+$');
  assert.deepEqual(original.items.properties.x, { type: 'integer', minimum: -80, maximum: 319 });
  body.messages.push({ role: 'user', content: 'The previous structured answer failed validation: invalid ink outline.' });
  const recovered = ollamaRecipeRequest(body, schema).format.properties.layers.items.properties;
  assert.deepEqual(recovered.kind.enum, Art.allKinds);
  assert.equal(recovered.ink.type, 'null');
  schema.properties.layers.items.properties.ink.type = 'string';
  const requiredInk = ollamaRecipeRequest(body, schema).format.properties.layers.items.properties.ink;
  assert.match(requiredInk.enum[0], new RegExp(Art.inkPlanPattern));
  const targeted = ollamaRecipeRequest(body, { properties: { fix_0: { type: 'number' } } });
  assert.match(targeted.messages.at(-1).content, /only the requested correction fields/);
});

test('recipe errors identify invalid drawing layers without exposing the raw model answer', async t => {
  const { post } = await start(t, { author: () => { throw Error('Room art was not generated: Invalid room art component 1: unknown kind needs a drawing recipe.'); } });
  const reply = await post('/api/generate', { ...brief, model: 'gpt-oss-20b' });
  assert.equal(reply.status, 502);
  assert.match((await reply.json()).error, /drawing layer the renderer could not use/);
});

test('an unreachable API model returns a retryable provider error with the selected model name', async t => {
  const model = { id: 'gpt-6-luna', name: 'GPT-6 Luna', local: false };
  const { post } = await start(t, {
    listModels: async () => ({ options: [model], selected: model.id }),
    author: () => { throw Error('Room art was not generated: Connection error.'); },
  });
  const reply = await post('/api/generate', brief);
  assert.equal(reply.status, 502);
  assert.deepEqual(await reply.json(), {
    error: 'The workshop could not reach the API for GPT-6 Luna.',
    code: 'provider_unavailable',
  });
});

const studies = ['vista', 'oblique', 'high_angle'].map((view, i) => ({
  view, title: 'Study ' + view, intent: 'Test the changing foreground.',
  masses: ['f #f2eadd 0,0 320,0 320,100 0,100',
    `f #50485d 0,100 320,${100 + 25*i} 320,200 0,200`,
    `f #17141e ${40 + 100*i},150 ${70 + 100*i},150 ${40 + 100*i},180`],
}));
const drawing = { ground: '#1b2234', layers: [
  { name: 'Planet', marks: 'e #bb8a4c (21, 10, 305, 180)\nf #d99153 (80,30) (290,55) (310,73) (100,46)\nh #996c43 5 80,30 290,55 310,73 100,46' },
  { name: 'Pane', marks: 'l #44768e 1 60,16 45,120 50,180' },
  { name: 'Near strut', marks: 'l #0f1422 5 170,10 180,110 174,190\np #537a85 175,22,2,3 176,25,3 177,26' },
] };
const review = { critique: 'Strengthen the silhouette of the near strut so it frames the planet.',
  edits: [{ index: 2, marks: 'l #0f1422 8 170,10 180,110 174,190\np #6de3e5 175,22,3,3 176,25,3,1' }] };
const assessment = { preferred: 'revision', meetsStyle: false, reason: 'The near strut reads more clearly.',
  shapes: 'Heavy window strut.', depth: 'Clear overlap.', ink: 'Thicker near line.', pixels: 'Cyan rim clusters.' };

test('thumbnails render at quarter scale and require different viewpoints and outlines', async () => {
  const result = Pencil.validateStudies({ studies, selected: 1, reason: 'The angles make the depth clear.' });
  const rasters = result.studies.map(study => {
    const canvas = createCanvas(80, 50);
    Pencil.sketch(canvas.getContext('2d'), study);
    return canvas.toDataURL();
  });
  assert.equal(new Set(rasters).size, 3);
  assert.throws(() => Pencil.validateStudies({ ...result, studies: studies.map(s => ({ ...s, masses: studies[0].masses })) }), /different value masses/);
  assert.throws(() => Pencil.validate({ ...drawing, layers: [...drawing.layers.slice(0, 2),
    { name: 'Bad ink', marks: 'l #000000 9 0,0 15,15' }] }), /Bad ink.*Invalid drawing command/);
  assert.equal(new Set(samples.map(sample => RoomBrief.targetFrom(sample).name)).size, 3);
});

test('the visual review sees the rendered PNG and only replaces the named layers', async () => {
  const plan = Pencil.validate(drawing);
  const job = { target: RoomBrief.targetFrom(samples[2]), modelInfo: { id: 'gpt-6-luna' } };
  const result = await Studio.author('review', job, { plan }, async (model, phase, prompt, image) => {
    assert.equal(model.id, 'gpt-6-luna');
    assert.match(prompt, /Terminator Observatory/);
    const rendered = await loadImage(Buffer.from(image.split(',')[1], 'base64'));
    if (phase === 'assessment') {
      assert.equal(rendered.width, 1280);
      assert.match(prompt, /first drawing is on the left/);
      return assessment;
    }
    assert.equal(phase, 'review');
    assert.match(prompt, /Near strut/);
    assert.match(prompt, /"name":"Near strut","pixels":[1-9]/);
    assert.equal(rendered.width, 640);
    assert.equal(rendered.height, 400);
    const canvas = createCanvas(640, 400);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(rendered, 0, 0);
    assert.deepEqual([...ctx.getImageData(340, 20, 1, 1).data], [15, 20, 34, 255]);
    return review;
  });
  assert.deepEqual(result.changed, [2]);
  assert.deepEqual(result.assessment, assessment);
  assert.deepEqual(result.plan.layers.slice(0, 2), plan.layers.slice(0, 2));
  assert.deepEqual(result.plan.layers[2], { name: 'Near strut', marks: review.edits[0].marks });
  assert.equal(plan.layers[2].marks, drawing.layers[2].marks);
});

test('the workshop hands a selected sketch to the drawing model and gates image review by model capability', async t => {
  const model = { id: 'gpt-6-luna', name: 'GPT-6 Luna', vision: true };
  const { post } = await start(t, {
    listModels: async () => ({ options: [model], selected: model.id }),
    studio: async (phase, job, input) => {
      assert.equal(job.target.name, samples[2].name);
      return Studio.author(phase, job, input, async (_model, step) => {
        const { views } = Pencil.direction(job.target);
        if (step === 'thumbnails') return { studies: Object.fromEntries(studies.map((study, i) => [views[i], { ...study,
          masses: study.masses.map(mass => ({ pigment: mass.slice(2, 9), contour: mass.slice(10) })) }])),
          selected: views[0], reason: 'The large vista suits the view.' };
        if (step === 'drawing') {
          assert.deepEqual(input.study, { ...studies[2], view: views[2] });
          return drawing;
        }
        return step === 'review' ? review : assessment;
      });
    },
  });
  const room = samples[2];
  const choices = await post('/api/studio/thumbnails', room).then(reply => reply.json());
  assert.equal(choices.studies.length, 3);
  assert.equal(choices.selected, 0);
  const sketch = { ...room, study: choices.studies[2] };
  const first = await post('/api/studio/drawing', sketch).then(reply => reply.json());
  assert.match(first.prompt, /Study high_angle/);
  assert.equal(first.portrait.plan.format, Pencil.version);
  const input = { ...room, plan: first.portrait.plan };
  assert.equal((await post('/api/studio/review', { ...input, model: 'gpt-oss-20b' })).status, 400);
  const revised = await post('/api/studio/review', input).then(reply => reply.json());
  assert.deepEqual(revised.changed, [2]);
  assert.deepEqual(revised.assessment, assessment);
  assert.match(revised.critique, /frames the planet/);
  assert.equal(revised.portrait.source, first.portrait.source);
});
