'use strict';
// These suites test their own feature with the newer district features at their former off default (they are on by default in play).
for (const f of ["DISTRICT_RIVAL", "NPC_MEMORY", "DISTRICT_SITUATIONS"]) if (process.env['HOLODEK_' + f] === undefined) process.env['HOLODEK_' + f] = '0';
// Model-composed pressure constraints: enum axes, compatibility checker, host mechanics, anti-repeat, no preset fiction, no length caps.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.HOLODEK_DISTRICT_PRESSURE = '1'; process.env.HOLODEK_DISTRICT_AGENDA = '1'; process.env.HOLODEK_DISTRICT_COMPACTS = '1';
process.env.HOLODEK_GENRE_EXPANSION = '1'; process.env.HOLODEK_PRESSURE_CONSTRAINTS = '1';
const Cat = require('../retort/pressureCatalog'), Comp = require('../retort/pressureComposition'), PC = require('../retort/pressureConstraints');
const Fiction = require('../retort/districtFiction'), Agenda = require('../retort/districtAgenda'), D = require('../retort/districtPressure');
const Journal = require('../retort/adventureJournal'), Legacy = require('./fixtures/legacy-agenda-presets.cjs');
const { campaign, home } = require('./fixtures/district-campaign.cjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pressure-'));
const SIGNS = { early: 'a first sign', mid: 'a growing sign', late: 'a last sign', missed: 'the sign after the miss' };
function build(kind, o = {}) {
  const k = Cat.KINDS[kind], reveals = o.reveals || [k.reveals[0]];
  return { kind, source: o.source || 'environment', advancers: o.advancers || [k.advancers[0]], pushbacks: o.pushbacks || [], length: o.length || 4, shape: o.shape || 'steady',
    reveals, consequence: o.consequence || 'lead-only', goods: o.goods || (reveals.includes('prices') ? 'potion' : 'none'), link: o.link || 'none',
    title: o.title || `${kind} pressure`, situation: 'The model\'s own account, as long as it needs to be.', signs: SIGNS, residents: { early: 'r1', mid: 'r2', late: 'r3', missed: 'r4' }, lead: 'a lead remains', obstacle: o.obstacle || 'a rickety bridge over a chasm' };
}
const comp = (constraints, o = {}) => ({ fulfillment: o.fulfillment || 'delivery', reaction: o.reaction || 'ignores', constraints });
const quest = { kind: 'quest', id: 'q1', title: 'The long road' }, job = { kind: 'job', id: 'j1', title: 'A delivery' };
const ctxOf = (subject, opponent = null, extra = {}) => ({ genre: 'any', subject, opponent, contacts: [], ...extra });
const paths = issues => issues.map(i => i.path);

test('parameters: every axis is an enum with described values, and no schema field carries a length cap', () => {
  const p = Comp.parameters(), walk = (v, trail = '$') => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, trail + '[' + i + ']'));
    if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) { assert.notEqual(k, 'maxLength', trail); walk(c, trail + '.' + k); }
  };
  walk(p);
  const row = p.constraints.type[0].type;
  assert.deepEqual(row.kind.enum, Object.keys(Cat.KINDS)); assert.deepEqual(row.consequence.enum, Object.keys(Cat.CONSEQUENCES));
  assert.deepEqual(row.shape.enum, Object.keys(Cat.SHAPES)); assert.deepEqual(row.link.enum, Object.keys(Cat.LINKS));
  assert.deepEqual(row.advancers.type[0].enum, Cat.EVENTS);
  for (const v of Object.keys(Cat.KINDS)) assert.match(row.kind.description, new RegExp(v + ': '));
  assert.equal(p.constraints.maxItems, 2); assert.equal(p.constraints.minItems, 0);
  for (const [n, f] of Object.entries({ ...row, ...row.signs.type, ...row.residents.type })) if (f.type === String && !f.enum) assert.equal(f.maxLength, undefined, n);
  const f = Fiction.parameters(); walk(f);
});

test('no length caps or brevity instructions in any pressure, agenda, rival, memory or scarcity code or prompt', () => {
  const files = ['pressureCatalog', 'pressureComposition', 'pressureConstraints', 'districtFiction', 'districtAgenda', 'districtRival', 'npcMemory', 'districtScarcity'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'retort', f + '.js'), 'utf8');
    assert.doesNotMatch(src, /maxLength|maxTokens|max_tokens/, f);
    assert.doesNotMatch(src, /keep it short|under \d+ words|at most \d+ (?:words|characters|sentences)|\d+ (?:words|characters) or (?:fewer|less)|be brief|concise/i, f);
    assert.doesNotMatch(src, /\.(?:slice|substring|substr)\(0, *\d+\)/, f + ' truncates text');
  }
  const dir = tmp(), ctx = ctxOf(quest, 'The Warden');
  for (const text of [Comp.prompt(ctx, dir), Fiction.prompt({ genre: 'noir', community: { name: 'X' }, residents: ['A'] }, dir)]) assert.doesNotMatch(text, /keep it short|under \d+ words|brief|concise|at most \d+ (?:words|characters)/i);
});

test('the option space is enumerable: every axis value is usable, and every rejection names a field and says how to fix it', () => {
  const used = { kind: new Set(), source: new Set(), advancers: new Set(), pushbacks: new Set(), reveals: new Set(), consequence: new Set(), shape: new Set(), goods: new Set(), fulfillment: new Set(), reaction: new Set() };
  let valid = 0, rejected = 0, sims = 0;
  const sources = Object.keys(Cat.SOURCES), shapes = Object.keys(Cat.SHAPES), consequences = Object.keys(Cat.CONSEQUENCES);
  for (const subject of [quest, job]) for (const opponent of [null, 'The Warden']) for (const kind of Object.keys(Cat.KINDS)) {
    const k = Cat.KINDS[kind];
    for (const source of sources) for (const adv of k.advancers) for (const reveal of k.reveals) for (const shape of shapes) for (const consequence of consequences) {
      const pool = k.pushbacks.filter(p => p !== adv), pushbacks = pool.length ? [pool[(sources.indexOf(source) + shapes.indexOf(shape) + consequences.indexOf(consequence)) % pool.length]] : [];
      const c = build(kind, { source, advancers: [adv], reveals: [reveal], shape, consequence, pushbacks, length: shape === 'bursts' ? 4 : 3 });
      const ctx = ctxOf(subject, opponent, { contacts: ['Dara'] }), value = comp([c], { fulfillment: 'delivery' }), issues = Comp.check(value, ctx);
      if (issues.length) { rejected++; for (const i of issues) { assert.match(i.path, /^\$/); assert.ok(i.message.length > 10); } continue; }
      valid++;
      for (const [axis, v] of [['kind', kind], ['source', source], ['consequence', consequence], ['shape', shape]]) used[axis].add(v);
      used.advancers.add(adv); used.reveals.add(reveal); for (const p of pushbacks) used.pushbacks.add(p); used.goods.add(c.goods);
      if (valid % 40 === 0) { // run a sample of the valid builds through every stage, save and reload
        sims++;
        const db = { '0,0,0': {} }, rec = PC.attach(db, 'run', subject, value, ctx);
        assert.ok(rec);
        const seen = [];
        for (let i = 0; i < 40 && !PC.view(db, 'run')[0].stage.startsWith('missed'); i++) {
          const out = PC.event(db, 'run', adv, {});
          const reloaded = JSON.parse(JSON.stringify(db)); assert.deepEqual(PC.view(reloaded, 'run'), PC.view(db, 'run'));
          if (out.changed) seen.push(PC.view(db, 'run')[0].stage);
          assert.ok(out.lines.every(l => l.length > 0));
        }
        assert.equal(PC.view(db, 'run')[0].stage, 'missed', 'every valid build can reach its miss: ' + JSON.stringify(c));
        assert.ok(seen.length >= 1 && seen.at(-1) === 'missed' && seen.includes('missed'));
        assert.ok(PC.view(db, 'run')[0].consequence.includes('a lead remains'), 'a miss carries its lead (fail-forward)');
      }
    }
  }
  assert.ok(valid > 1000 && rejected > 1000 && sims > 20, `${valid} valid, ${rejected} rejected, ${sims} simulated`);
  for (const k of Object.keys(Cat.KINDS)) assert.ok(used.kind.has(k), 'kind ' + k);
  for (const k of Object.keys(Cat.SOURCES)) assert.ok(used.source.has(k), 'source ' + k);
  for (const k of Object.keys(Cat.CONSEQUENCES)) assert.ok(used.consequence.has(k), 'consequence ' + k);
  for (const k of Object.keys(Cat.SHAPES)) assert.ok(used.shape.has(k), 'shape ' + k);
  for (const k of Cat.EVENTS) assert.ok(used.advancers.has(k), 'advancer ' + k);
  for (const k of Object.keys(Cat.REVEALS)) assert.ok(used.reveals.has(k), 'reveal ' + k);
  for (const k of Object.keys(Cat.PUSHBACKS)) assert.ok(used.pushbacks.has(k), 'pushback ' + k);
});

test('incoherent combinations are rejected with a precise, fixable message', () => {
  const E = (value, ctx) => Comp.check(value, ctx);
  let i = E(comp([build('supplies', { advancers: ['rest'], pushbacks: ['spending'] })]), ctxOf(quest));
  assert.deepEqual(i, []);
  i = E(comp([{ ...build('fatigue', { advancers: ['travel'] }), pushbacks: ['rest'], advancers: ['rest'] }]), ctxOf(quest));
  assert.ok(paths(i).includes('$.constraints[0].advancers'), 'fatigue is not advanced by rest');
  i = E(comp([build('supplies', { advancers: ['spending'], pushbacks: ['spending'] })]), ctxOf(quest));
  assert.deepEqual(paths(i), ['$.constraints[0].pushbacks']); assert.match(i[0].message, /cannot both advance and ease/);
  i = E(comp([build('heat', { source: 'antagonist' })]), ctxOf(quest, null));
  assert.ok(paths(i).includes('$.constraints[0].kind') && paths(i).includes('$.constraints[0].source')); assert.match(i[0].message, /needs an opponent/);
  assert.deepEqual(E(comp([build('heat', { source: 'antagonist' })]), ctxOf(quest, 'The Warden')), []);
  assert.deepEqual(paths(E(comp([build('time')], { fulfillment: 'boss-agenda' }), ctxOf(quest, null))), ['$.fulfillment']);
  assert.deepEqual(paths(E(comp([build('time')], { reaction: 'punishes-failure' }), ctxOf(quest, null))), ['$.reaction']);
  assert.ok(paths(E(comp([build('time', { consequence: 'reduced-reward' })]), ctxOf(quest))).includes('$.constraints[0].consequence'));
  assert.deepEqual(E(comp([build('time', { consequence: 'reduced-reward' })]), ctxOf(job)), []);
  assert.ok(paths(E(comp([build('time', { source: 'client' })]), ctxOf(quest))).includes('$.constraints[0].source'));
  assert.ok(paths(E(comp([build('time', { shape: 'bursts', length: 3 })]), ctxOf(quest))).includes('$.constraints[0].shape'));
  assert.ok(paths(E(comp([build('time')], { fulfillment: 'open-ended' }), ctxOf(quest))).includes('$.constraints'));
  assert.deepEqual(E(comp([], { fulfillment: 'open-ended' }), ctxOf(quest)), []);
  assert.ok(paths(E(comp([build('supplies', { reveals: ['prices'], goods: 'none' })]), ctxOf(quest))).includes('$.constraints[0].goods'));
  assert.ok(paths(E(comp([build('time', { goods: 'potion' })]), ctxOf(quest))).includes('$.constraints[0].goods'));
  assert.ok(paths(E(comp([build('time', { reveals: ['prices'], goods: 'potion' })]), ctxOf(quest))).includes('$.constraints[0].reveals'));
  assert.ok(paths(E(comp([build('time', { consequence: 'lost-ally' })]), ctxOf(quest))).includes('$.constraints[0].consequence'));
  assert.ok(paths(E(comp([build('time', { consequence: 'soured-contact' })]), ctxOf(quest))).includes('$.constraints[0].consequence'));
  assert.deepEqual(E(comp([build('time', { consequence: 'soured-contact' })]), ctxOf(quest, null, { contacts: ['Dara'] })), []);
  const two = comp([build('time'), build('supplies', { link: 'feeds' })]);
  assert.deepEqual(E(two, ctxOf(quest)), []);
  assert.ok(paths(E(comp([build('time', { link: 'feeds' })]), ctxOf(quest))).includes('$.constraints[0].link'));
  assert.ok(paths(E(comp([build('time'), build('time')]), ctxOf(quest))).includes('$.constraints[1].kind'));
  assert.ok(paths(E(comp([build('time'), build('supplies', { link: 'trade-off' })]), ctxOf(quest))).includes('$.constraints[1].link'));
  assert.ok(paths(E(comp([build('time'), build('supplies'), build('trust')]), ctxOf(quest))).includes('$.constraints'));
  for (const bad of [{ length: 2 }, { length: 7 }, { length: 3.5 }]) assert.ok(paths(E(comp([{ ...build('time'), ...bad }]), ctxOf(quest))).includes('$.constraints[0].length'));
  assert.ok(paths(E(comp([{ ...build('time'), signs: { ...SIGNS, mid: '  ' } }]), ctxOf(quest))).includes('$.constraints[0].signs.mid'));
  assert.ok(paths(E(comp([{ ...build('time'), residents: { ...build('time').residents, late: '' } }]), ctxOf(quest))).includes('$.constraints[0].residents.late'));
  assert.ok(paths(E(comp([{ ...build('time'), title: '' }]), ctxOf(quest))).includes('$.constraints[0].title'));
  assert.deepEqual(paths(E({ ...comp([]), fulfillment: 'made-up' }, ctxOf(quest))), ['$.fulfillment']);
});

test('time is only one kind; a quest takes zero, one or two constraints and an unclocked entry shows nothing in the journal', () => {
  const db = { '0,0,0': {} };
  PC.attach(db, 'run', quest, comp([build('trust', { advancers: ['failed-check'], pushbacks: ['spending'] }), build('fatigue', { link: 'feeds' })]), ctxOf(quest));
  PC.attach(db, 'run', job, comp([], { fulfillment: 'open-ended' }), ctxOf(job));
  const rows = PC.view(db, 'run');
  assert.deepEqual(rows.map(r => [r.subject.kind, r.label]), [['quest', 'trust pressure'], ['quest', 'fatigue pressure']]);
  assert.equal(rows.some(r => r.subject.id === 'j1'), false, 'an unclocked job has no row');
  assert.equal(db['0,0,0'].pressureConstraints.subjects.j1.constraints.length, 0, 'the choice of no clock is saved');
});

test('advancers, push-back, shapes, links and boss reactions are applied deterministically on host events only', () => {
  const run = (c, events, subject = quest, opponent = null, o = {}) => {
    const db = { '0,0,0': {} }; PC.attach(db, 'r', subject, comp(Array.isArray(c) ? c : [c], o), ctxOf(subject, opponent));
    const levels = []; for (const e of events) { PC.event(db, 'r', e); levels.push(db['0,0,0'].pressureConstraints.subjects[subject.id].constraints.map(x => x.level)); } return levels;
  };
  assert.deepEqual(run(build('supplies', { advancers: ['rest', 'travel'], pushbacks: ['spending'], length: 5 }), ['rest', 'spending', 'spending', 'travel', 'rest']).map(l => l[0]), [1, 0, 0, 1, 2]);
  assert.deepEqual(run(build('time', { shape: 'accelerating', length: 6 }), ['travel', 'travel', 'travel', 'travel']).map(l => l[0]), [1, 2, 3, 5]);
  assert.deepEqual(run(build('time', { shape: 'bursts', length: 4 }), ['travel', 'travel', 'travel', 'travel']).map(l => l[0]), [0, 2, 2, 4]);
  assert.deepEqual(run(build('time', { shape: 'stalling' }), ['travel', 'travel']).map(l => l[0]), [0, 1]);
  assert.deepEqual(run(build('time'), ['spending', 'failed-check', 'travel']).map(l => l[0]), [0, 0, 1], 'only the listed advancer (travel) moves it');
  const feeds = run([build('time', { advancers: ['travel'], length: 3 }), build('supplies', { advancers: ['rest'], link: 'feeds', length: 4 })], ['travel', 'travel']);
  assert.deepEqual(feeds.at(-1), [2, 1], 'the second advances when the first reaches its last stretch');
  const trade = run([build('heat', { source: 'antagonist', advancers: ['failed-check'], pushbacks: ['spending'], length: 4 }), build('supplies', { advancers: ['rest'], link: 'trade-off', length: 4 })], ['failed-check', 'spending'], quest, 'The Warden');
  assert.deepEqual(trade.at(-1), [0, 1], 'pushing the first back advances the second');
  const boss = { source: 'antagonist', advancers: ['travel'], length: 5 };
  assert.deepEqual(run(build('heat', { ...boss, pushbacks: ['spending'] }), ['failed-check', 'travel'], quest, 'The Warden', { reaction: 'punishes-failure' }).map(l => l[0]), [1, 2]);
  assert.deepEqual(run(build('heat', { ...boss, advancers: ['failed-check'] }), ['failed-check', 'failed-check'], quest, 'The Warden', { reaction: 'ignores' }).map(l => l[0]), [1, 2]);
  assert.deepEqual(run(build('heat', { ...boss }), ['travel', 'travel', 'travel', 'travel'], quest, 'The Warden', { reaction: 'punishes-haste' }).map(l => l[0]), [1, 2, 3, 5]);
  assert.deepEqual(run(build('heat', { ...boss, pushbacks: ['spending'] }), ['travel', 'travel', 'downtime'], quest, 'The Warden', { reaction: 'rewards-patience' }).map(l => l[0]), [1, 2, 1]);
  const off = process.env.HOLODEK_PRESSURE_CONSTRAINTS; process.env.HOLODEK_PRESSURE_CONSTRAINTS = '0';
  try { const db = { '0,0,0': {} }; assert.equal(PC.attach(db, 'r', quest, comp([build('time')]), ctxOf(quest)), null); assert.equal(PC.event(db, 'r', 'travel').changed, false); }
  finally { process.env.HOLODEK_PRESSURE_CONSTRAINTS = off; }
});

test('every stage change shows through the world: authored signs, resident behaviour, rumours, prices, never a counter', () => {
  const db = { '0,0,0': {} };
  PC.attach(db, 'r', quest, comp([build('debt', { advancers: ['travel'], reveals: ['npc-behaviour', 'prices', 'rumour'], goods: 'potion', length: 4, consequence: 'cost-rise' })]), ctxOf(quest));
  const heard = [];
  for (let i = 0; i < 4; i++) heard.push(PC.event(db, 'r', 'travel').lines.join(' '));
  assert.equal(heard.filter(Boolean).length, 4, 'early, mid, late and missed each show something');
  assert.ok(heard.every(h => h && !/\d/.test(h)), 'one diegetic line per stage change, no numbers');
  assert.deepEqual(PC.behaviour(db, 'r'), ['r4']); assert.deepEqual(PC.rumours(db, 'r'), [SIGNS.missed]);
  const potion = { name: 'Vial', consumable_kind: 'healing' };
  assert.equal(PC.priceFactor(db, 'r', potion, 'potion'), PC.PRICE.missed);
  assert.equal(PC.priceFactor(db, 'r', { ...potion, minor_mission_id: 'm1' }, 'potion'), 1, 'quest items are never repriced');
  assert.equal(PC.priceFactor(db, 'r', { name: 'Rope' }, 'weapon'), 1, 'other goods are untouched');
  PC.settle(db, 'r', 'q1'); assert.equal(PC.priceFactor(db, 'r', potion, 'potion'), 1); assert.deepEqual(PC.behaviour(db, 'r'), []);
});

test('job pay: a miss reduces pay or damages goods but is never zero or a refusal; quests are not paid through here', () => {
  for (const consequence of ['reduced-reward', 'damaged-goods']) {
    const db = { '0,0,0': {} };
    PC.attach(db, 'r', job, comp([build('time', { consequence })]), ctxOf(job));
    assert.equal(PC.pay(db, 'r', 'j1', 100), 100, 'on time: full pay');
    for (let i = 0; i < 4; i++) PC.event(db, 'r', 'travel');
    const paid = PC.pay(db, 'r', 'j1', 100); assert.ok(paid > 0 && paid < 100, consequence + ' ' + paid);
    assert.equal(PC.pay(db, 'r', 'j1', 1), 1, 'never below one');
    assert.equal(PC.pay(db, 'r', 'someone-else', 100), 100);
  }
  const db = { '0,0,0': {} }; PC.attach(db, 'r', quest, comp([build('time', { consequence: 'harder-terms' })]), ctxOf(quest));
  for (let i = 0; i < 4; i++) PC.event(db, 'r', 'travel');
  assert.equal(PC.pay(db, 'r', 'q1', 100), 100);
});

test('anti-repeat and retries: the model is told what was used recently, exact repeats are rejected precisely, and exhausted retries hard-error', async () => {
  const dir = tmp(), ctx = ctxOf(quest, 'The Warden', { genre: 'western' }), prompts = [];
  const $ = { user: async t => { prompts.push(String(t)); } };
  const a = comp([build('heat', { source: 'antagonist', advancers: ['failed-check'], pushbacks: ['spending'] })]);
  const b = comp([build('time', { advancers: ['travel'], shape: 'stalling' })]);
  let tries = 0; const seq = list => async (agent, opts) => { let error; for (const cand of list) { tries++; try { return { value: opts.validate(structuredClone(cand)) }; } catch (e) { error = e; } } return { value: null, error }; };
  assert.deepEqual(await Comp.author($, ctx, { request: seq([a]), dir }), a);
  assert.equal(Comp.read(dir).length, 1); assert.match(Comp.read(dir)[0].summary, /heat from antagonist/);
  assert.match(prompts.at(-1), /Avoid repeating these exactly/); assert.doesNotMatch(prompts[0], /heat from antagonist/);
  const second = await Comp.author($, ctx, { request: seq([a, b]), dir });
  assert.deepEqual(second, b, 'the exact repeat was rejected and the retry produced a different build');
  assert.match(prompts.at(-1), /heat from antagonist/, 'recent compositions are passed as avoid-repeating context');
  assert.throws(() => Comp.validate(structuredClone(a), ctx, dir), e => /exact combination/.test(e.message) && e.issues[0].path === '$.constraints');
  await assert.rejects(Comp.author($, ctx, { request: seq([a, b]), dir }), e => e.code === 'PRESSURE_COMPOSITION_FAILED' && /exact combination/.test(e.message), 'no fallback: hard error');
  await assert.rejects(Comp.author($, ctxOf(quest, null), { request: seq([comp([build('heat', { source: 'antagonist' })])]), dir: tmp() }), e => e.code === 'PRESSURE_COMPOSITION_FAILED' && /needs an opponent/.test(e.message));
  for (let i = 0; i < Comp.KEEP + 5; i++) Comp.remember(comp([build('time', { length: 3 + (i % 4), shape: Object.keys(Cat.SHAPES)[i % 4], consequence: Object.keys(Cat.CONSEQUENCES)[i % 6] })]), { genre: 'g' + i, subject: quest }, dir);
  assert.equal(Comp.read(dir).length, Comp.KEEP);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, Comp.FILE), 'utf8')).version, 1);
});

test('all genres: compositions are authored fresh, no preset situation reaches any prompt, and sampled genre builds run to a coherent miss', async () => {
  const dir = tmp(), genres = [...Object.keys(Agenda.PROFILES), 'a-genre-not-in-the-kits'];
  const forbidden = [];
  for (const p of Object.values(Legacy.PRESETS)) for (const t of [p.cue.name, p.rival, p.lost, p.scarcity.name, p.agenda.brewing, p.agenda.pressing, p.agenda.missed, p.witness.pressing, p.witness.missed]) if (t.length >= 12) forbidden.push(t);
  const kinds = Object.keys(Cat.KINDS), signatures = new Set();
  for (const [i, genre] of genres.entries()) {
    const prompts = [], $ = { user: async t => { prompts.push(String(t)); } };
    const kind = kinds[i % kinds.length], k = Cat.KINDS[kind], subject = i % 2 ? job : quest;
    const value = comp([build(kind, { advancers: [k.advancers[i % k.advancers.length]], shape: Object.keys(Cat.SHAPES)[i % 4], length: 3 + (i % 4), consequence: subject === job ? 'reduced-reward' : 'harder-terms', title: `${genre} thing ${i}` })]);
    const ctx = { genre, subject, opponent: k.opponent ? 'The Warden' : null, contacts: [] };
    const out = await Comp.author($, ctx, { request: async (agent, opts) => ({ value: opts.validate(value) }), dir });
    signatures.add(Comp.signature(out, ctx));
    for (const t of prompts) { assert.match(t, new RegExp(genre)); for (const f of forbidden) assert.equal(t.includes(f), false, genre + ' prompt leaks preset: ' + f); }
    const fp = []; Fiction.prompt({ genre, community: { name: 'Somewhere' }, residents: ['A', 'B'], cueKit: 'a barrier' }, dir).split('\n').forEach(l => fp.push(l));
    for (const f of forbidden) assert.equal(fp.join('\n').includes(f), false, genre + ' fiction prompt leaks preset: ' + f);
    const db = { '0,0,0': {} }; PC.attach(db, 'run', subject, out, ctx);
    for (let n = 0; n < 40 && PC.view(db, 'run')[0].stage !== 'missed'; n++) PC.event(db, 'run', k.advancers[i % k.advancers.length]);
    assert.equal(PC.view(JSON.parse(JSON.stringify(db)), 'run')[0].stage, 'missed', genre);
  }
  assert.equal(signatures.size, genres.length);
});

test('district fiction: written fresh by the model, validated, repeats rejected, saved with the district, and no preset ever stands in', async () => {
  const dir = tmp(), seen = Legacy.fiction('noir'), prompts = [];
  assert.deepEqual(Fiction.check(seen), []);
  assert.deepEqual(paths(Fiction.check({ ...seen, rivalName: '  ', agenda: { ...seen.agenda, last: '' } })).sort(), ['$.agenda.last', '$.rivalName']);
  const $ = { user: async t => prompts.push(String(t)) };
  assert.deepEqual(await Fiction.author($, { genre: 'noir', community: { name: 'Upper' }, residents: ['A'] }, { request: async (a, o) => ({ value: o.validate(seen) }), dir }), seen);
  await assert.rejects(Fiction.author($, { genre: 'noir', community: { name: 'Upper' }, residents: ['A'] }, { request: async (a, o) => { try { return { value: o.validate(seen) }; } catch (error) { return { value: null, error }; } }, dir }), e => e.code === 'DISTRICT_FICTION_FAILED');
  const w = campaign(['noir'], 41, undefined);
  const b = D.binding(w.reg());
  assert.equal(Agenda.fictionOf(b), null, 'without authored fiction the layer holds no preset text');
  assert.throws(() => Agenda.setFiction(b, { ...seen, lost: '' }), e => e.issues[0].path === '$.lost');
  assert.equal(Agenda.say(b, 'agenda', 'pressing'), '');
  Agenda.setFiction(b, seen); assert.equal(Agenda.say(b, 'cueName'), 'Shuttered dispatch window');
  assert.deepEqual(JSON.parse(JSON.stringify(w.reg().district.agenda.fiction)), seen, 'saved with the district');
});

test('old saves with the retired presets load and run: no preset text appears, lamps are gone, the mechanics and journal still work', () => {
  const Rival = require('../retort/districtRival');
  process.env.HOLODEK_DISTRICT_RIVAL = '1';
  try {
    const w = campaign(['noir'], 41, undefined, { fiction: false }), b0 = D.binding(w.reg());
    assert.equal(Agenda.fictionOf(b0), null);
    const out = [w.go(home)];
    const text = () => JSON.stringify([out, w.data.floors, w.reg().district]);
    const leak = () => Object.values(Legacy.PRESETS).flatMap(p => [p.cue.name, p.rival, p.lost, p.agenda.brewing, p.agenda.pressing, p.agenda.last, p.agenda.missed, p.witness.pressing, p.witness.last, p.witness.missed]).filter(t => text().includes(t));
    const { direct, archive } = require('./fixtures/district-campaign.cjs');
    out.push(w.go(direct), w.go(home), w.go(direct), w.go(archive));
    assert.deepEqual(leak(), [], 'no preset wording is substituted for missing fiction');
    const j = Journal.project(w.state).pressure;
    assert.equal(j.stage, 'missed'); assert.equal(j.clock.limit, 3); assert.equal(j.clock.spent, 3);
    assert.ok(j.clock.label && j.issue, 'the journal still has plain words'); assert.equal(Rival.project(b0), null, 'no invented rival');
    assert.equal(w.reg().district.trips, 3);
  } finally { process.env.HOLODEK_DISTRICT_RIVAL = '0'; }
});

test('the quest stays in charge: pressure never touches the Current Task, quests, jobs or items, and the journal lists it below them', () => {
  const root = path.join(__dirname, '..');
  for (const f of ['pressureCatalog', 'pressureComposition', 'pressureConstraints', 'districtFiction', 'districtAgenda', 'districtRival', 'districtScarcity', 'npcMemory'])
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'retort', f + '.js'), 'utf8'), /setCurrentTasks|setCurrentTaskIndex|setCurrentQuest|setQuestSeeded|\.minorMissions\s*=|escrow|mission\.status\s*=|removeItem|dropItem/, f);
  const ui = fs.readFileSync(path.join(root, 'assets', 'adventureJournalUi.js'), 'utf8');
  const at = s => ui.indexOf(s);
  assert.ok(at("section('Current Adventure'") < at('pressureSection(data.pressure))') && at("section('Local Contracts'") < at('pressureSection(data.pressure))') && at("section('Planned Route'") < at('pressureSection(data.pressure))'));
  const on = campaign(['noir'], 41), off = (() => { process.env.HOLODEK_DISTRICT_AGENDA = '0'; try { return campaign(['noir'], 41); } finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; } })();
  for (const w of [on, off]) w.go(home);
  process.env.HOLODEK_DISTRICT_AGENDA = '0'; let b; try { b = Journal.project(off.state); } finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; }
  const a = Journal.project(on.state);
  for (const k of ['quest', 'step', 'objective', 'route', 'contracts', 'pendingNextStep']) assert.deepEqual(a[k], b[k], k);
  assert.equal(a.pressure.stage, 'warned'); assert.equal(b.pressure, undefined);
  assert.deepEqual(a.constraints, []);
  const db = on.data.db; PC.attach(db, on.state.getDungeonRunId(), job, comp([build('time')]), ctxOf(job));
  assert.equal(Journal.project(on.state).constraints.length, 1);
  assert.deepEqual(Journal.project(on.state).contracts, a.contracts, 'a job pressure adds its own journal rows and changes no contract data');
});

test('scoped pressure: unrelated travel, shopping, rests and talk leave it alone; prices move only in its own markets', () => {
  const db = { '0,0,0': {} }, scope = { rooms: ['1,0,0'], routeRooms: ['2,0,0'], markets: ['1,0,0'], actors: ['Ada Bell'] };
  const rec = PC.attach(db, 'r', quest, comp([build('debt', { advancers: ['travel', 'spending', 'rest'], reveals: ['prices'], goods: 'potion', length: 4, consequence: 'cost-rise' })]), { ...ctxOf(quest), scope });
  const level = () => rec.constraints[0].level + rec.constraints[0].eventsSeen;
  const before = level();
  for (const [name, at] of [['travel', { key: '9,9,0', from: '8,9,0' }], ['travel', { key: '9,9,0', from: '1,0,0' }], ['spending', { key: '9,9,0', item: 'Vial' }], ['npc-talk', { names: ['Someone Else'] }], ['rest', { key: '9,9,0' }]])
    assert.equal(PC.event(db, 'r', name, { at }).changed, false, `${name} elsewhere leaves the pressure alone`);
  assert.equal(level(), before);
  assert.equal(PC.concerns(db, rec, 'travel', { key: '2,0,0', from: '1,0,0' }), true);
  assert.equal(PC.concerns(db, rec, 'spending', { key: '1,0,0' }), true);
  assert.equal(PC.concerns(db, rec, 'npc-talk', { names: ['Ada Bell'] }), true);
  assert.equal(PC.concerns(db, { scope: null }, 'travel', { key: '9,9,0' }), true, 'a record attached before scoping keeps its old behaviour');
  for (let i = 0; i < 4; i++) PC.event(db, 'r', 'travel', { at: { key: '2,0,0', from: '1,0,0' } });
  const potion = { name: 'Vial', consumable_kind: 'healing' };
  assert.equal(PC.priceFactor(db, 'r', potion, 'potion', '1,0,0'), PC.PRICE.missed, 'the affected market reprices');
  assert.equal(PC.priceFactor(db, 'r', potion, 'potion', '9,9,0'), 1, 'other markets keep their prices');
});
