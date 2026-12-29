'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Menu = require('../assets/menuMusic');
const Launch = require('../retort/launchTheme');
const Composition = require('../retort/sidComposition');
const Author = require('../retort/menuThemeAuthor');
const { EventEmitter } = require('node:events');

test('each launch writes a three-minute score that uses the complete composition style catalog', () => {
  const first = Launch.compose('first launch');
  const next = Launch.compose('next launch');
  assert.equal(first.seconds, 180);
  assert.deepEqual(new Set(first.styles), new Set(Composition.styleGuide().styles));
  assert.notDeepEqual(first.notes, next.notes);
  for (let i = 0; i < first.styles.length; i++) {
    assert.ok(first.notes.some(([at]) => at >= i * 10 && at < (i + 1) * 10));
  }
  for (const [at, duration, midi] of first.notes) {
    assert.ok(at >= 0 && at + duration <= first.seconds && Number.isInteger(midi));
  }
});

test('character scores are one minute and stable across sprite updates', () => {
  const mortacia = { Name: 'Mortacia', Race: 'Goddess', Class: 'Assassin-Fighter-Necromancer-Goddess' };
  const knight = { name: 'Suzerain', race: 'Human', class: 'Knight of Atinus' };
  const mage = { name: 'Amar', race: 'Human', class: 'Mage' };
  const score = (character, cotg = true) => Menu.characterScore(Menu.identity(character, cotg));
  assert.equal(score(mortacia).seconds, 60);
  assert.deepEqual(score(mortacia), score({ ...mortacia, sprite: { dataUrl: 'rerolled' } }));
  assert.notDeepEqual(score(mortacia), score(knight));
  assert.notDeepEqual(score(mortacia), score(mortacia, false));
  assert.notDeepEqual(score(mage), score({ ...mage, name: 'Ione' }));
});

function responseFor(parameters) {
  const value = {};
  for (const [key, shape] of Object.entries(parameters)) if (shape.enum) value[key] = shape.enum[0];
  const Theory = require('../retort/sidMusicTheory');
  const compatible = parameters.progression.enum.filter(name => Theory.PROGRESSIONS[name]?.modes?.includes(value.scale));
  value.progression = compatible[0];
  value.contrastProgression = compatible[1] || compatible[0];
  for (const field of ['motif', 'contrast']) {
    value[`${field}Rhythm`] = field === 'motif' ? [8, 8, 4, 8, 8, 4] : [4, 8, 8, 4, 8, 8];
    value[`${field}Contour`] = field === 'motif' ? [0, 2, 4, 3, 1, 0] : [0, -2, 1, 2, 3, 2];
  }
  value.title = 'Embers in the Hollow';
  if (parameters.styles) value.styles = parameters.styles.type[0].enum.toReversed();
  else value.contrastStyle = parameters.contrastStyle.enum[1];
  return value;
}

test('the model owns melodies, style order and instrumentation in the exact-length menu scores', async () => {
  const agent = { system() {}, user() {} };
  const request = async (_agent, { parameters, validate }) => {
    const answer = responseFor(parameters);
    const rejected = { ...answer, motifContour: [0, 0] };
    assert.throws(() => validate(rejected), /motifContour/);
    if (answer.styles) assert.throws(() => validate({ ...answer, styles: answer.styles.map(() => answer.styles[0]) }), /each|every/);
    return { value: validate(answer) };
  };
  const launchPlan = await Author.author(agent, { kind: 'launch', seed: 'launch', context: {} }, request);
  const title = Launch.compose('launch', launchPlan);
  assert.equal(title.seconds, 180);
  assert.deepEqual(title.styles, [...launchPlan.styles, launchPlan.styles[0]]);
  assert.equal(title.title, launchPlan.title);
  assert.equal(title.source, 'llm-validated-plan');
  assert.notDeepEqual(title.notes, Launch.compose('launch').notes);
  const plan = await Author.author(agent, { kind: 'character', seed: 'person', context: {} }, request);
  const character = Launch.characterScore('person', plan);
  assert.equal(character.seconds, 60);
  assert.equal(character.source, 'llm-validated-plan');
  assert.equal(character.styles[2], plan.contrastStyle);
  assert.notDeepEqual(character.notes, Launch.characterScore('person', { ...plan, motifContour: [0, -2, 1, 2, 3, 2] }).notes);
  assert.ok(character.notes.every(([time, duration]) => time + duration <= 60));
});

test('launches author fresh plans and character reviews send only selected character and world context', async () => {
  const handlers = new Map(), calls = [];
  let homebrew = false;
  const app = { get: (path, fn) => handlers.set(path, fn), post: (path, fn) => handlers.set(path, fn) };
  Launch.install(app, { localRequest: req => req.local, setting: {
    isCotGPlay: () => !homebrew, current: () => homebrew ? { name: 'Lucent Isles', genres: ['solarpunk'] } : null },
  createRuntime: ({ signal }) => ({ retort: fn => fn, run: fn => fn({ signal }) }),
  author: (agent, options) => {
    calls.push(options);
    return Author.author({ system() {}, user() {} }, options, async (_agent, { parameters, validate }) => ({ value: validate(responseFor(parameters)) }));
  } });
  const call = async (path, body) => {
    const res = Object.assign(new EventEmitter(), { set() {}, end() { this.writableEnded = true; },
      status(code) { this.statusCode = code; return this; }, json(value) { this.value = value; this.end(); } });
    await handlers.get(path)({ local: true, body }, res);
    return res;
  };
  const first = await call('/music/launch-theme');
  const next = await call('/music/launch-theme');
  assert.equal(first.value.source, 'llm-validated-plan');
  assert.equal(next.value.source, 'llm-validated-plan');
  assert.notEqual(calls[0].seed, calls[1].seed);
  assert.equal(calls[1].recent.length, 1);
  homebrew = true;
  assert.equal((await call('/music/launch-theme')).statusCode, 204);
  const review = await call('/music/character-theme', { name: 'Mortacia', race: 'Goddess', class: 'Pilot',
    appearance: { garb: 'pressure suit', history: 'private backstory' } });
  assert.equal(review.value.source, 'llm-validated-plan');
  assert.deepEqual(calls.at(-1).context, { campaign: 'Lucent Isles', genres: ['solarpunk'], premise: '',
    character: { name: 'Mortacia', race: 'Goddess', class: 'Pilot', appearance: { garb: 'pressure suit' } } });
});
