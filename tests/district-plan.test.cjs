'use strict';
// These suites test their own feature with the newer district features at their former off default (they are on by default in play).
for (const f of ["DISTRICT_COMPACTS", "DISTRICT_AGENDA", "DISTRICT_RIVAL", "NPC_MEMORY", "DISTRICT_SITUATIONS"]) if (process.env['HOLODEK_' + f] === undefined) process.env['HOLODEK_' + f] = '0';
// Model-authored district plans, campaign context, and composed pressure wired into the live living-region queue.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.HOLODEK_LIVING_REGION = '1';
process.env.HOLODEK_DISTRICT_PRESSURE = '1';
process.env.HOLODEK_PRESSURE_CONSTRAINTS = '1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'district-plan-'));
const Plan = require('../retort/districtPlan'), Fiction = require('../retort/districtFiction'), Comp = require('../retort/pressureComposition');
for (const M of [Plan, Fiction, Comp]) M.directory = tmp; // the anti-repeat histories stay out of the repo's data folder
const D = require('../retort/districtPressure'), Region = require('../retort/livingRegion'), PC = require('../retort/pressureConstraints');
const Campaign = require('../retort/campaignContext'), PA = require('../retort/pressureAuthoring'), Memory = require('../retort/npcMemory');
const Legacy = require('./fixtures/legacy-district-plans.cjs');
const { campaign, home, direct, archive } = require('./fixtures/district-campaign.cjs');
const QUEST = '\nCurrent Quest: Recover the Lantern of Sael\nNext Artifact: Lantern of Sael\nNext Boss: Mother Kettle\nNext Boss Room: Kettle Vault\nBoss Room Coordinates: X: 0, Y: 1, Z: 0\n';

// A fake model: answers per component, tried in order; each failed validation is the retry the host would ask for.
function model(answers) {
  const prompts = [], log = [];
  const request = async (agent, { component, parameters, validate }) => {
    log.push({ component, parameters }); let error = null;
    for (const a of answers[component] || []) {
      try { return { value: validate(typeof a === 'function' ? a() : structuredClone(a)) }; }
      catch (e) { error = e; log.push({ component, error: e.message, issues: e.issues }); }
    }
    return { value: null, error: error || Error('no answer for ' + component) };
  };
  return { $: { user: async t => { prompts.push(t); } }, request, prompts, log };
}
const fresh = { proof: 'dispatch', issue: 'the drowned ledger', topics: ['the ledger'], record: 'harbour manifest', refuge: 'lamp-lit hostel', desk: 'tide clerks',
  testimony: 'sworn statement', survey: 'tide count', countersign: 'clerk seal', closure: 'lamp-out notice', closureText: 'The hostel lamps have gone out.', window: 'Ledger hatch',
  lateEnd: 'the clerks seal the ledger for good', routeMark: 'chalk tally', actions: ['hand the statement to'], lead: 'The clerk seal still names the buyer.', ties: [] };
test('the compact district route ends on complete JSON and keeps the cap during targeted repair', async t => {
  const Models = require('../retort/gameModels'), { createRuntime } = require('../retort/gameRetort');
  const prior = Models.current().id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'district-wire-'));
  t.after(() => { Models.restore(prior); fs.rmSync(dir, { recursive: true, force: true }); });
  const ctx = { proofs: ['dispatch'], genre: 'noir', community: { name: 'Lantern Quay' }, keep: { refuge: fresh.refuge },
    campaign: { quest: { 'Current Quest': 'Recover the Lantern' },
      journal: Array.from({ length: 6 }, (_, i) => ({ text: 'Journal entry number ' + i })) } };
  const expected = { ...fresh, ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The manifest records the lantern.' }] };
  for (const [id, repair] of [['qwen3.5-0.8b'], ['qwen3.5-2b'], ['qwen3.5-4b'], ['qwen3.5-hybrid'], ['dory2.0-4b'], ['dory2.0-4b', true]]) {
    Models.restore(id);
    const requests = [], controllers = [];
    const answers = repair ? [{ ...expected, refuge: 'wrong hostel' }, { fix_0: fresh.refuge }] : [expected];
    const client = { chat: { completions: { create: async body => {
      requests.push(body);
      assert.ok(answers.length, 'unexpected additional generation');
      const answer = JSON.stringify(answers.shift()), controller = new AbortController();
      controllers.push(controller);
      return { controller, async *[Symbol.asyncIterator]() {
        yield { choices: [{ delta: { content: answer.slice(0, -1) } }] };
        yield { choices: [{ delta: { content: '}' } }] };
        assert.fail('The model should be stopped before any further output.');
      } };
    } } } };
    const runtime = createRuntime({ models: { ...Models, getLocalClient: () => client }, log() {} });
    const plan = await runtime.run(runtime.retort(async $ => {
      await $.user('previous room transcript');
      return Plan.author($, ctx, { dir });
    }), null, { shouldSaveToLog: false });
    assert.deepEqual(plan, expected, id);
    assert.equal(requests.length, repair ? 2 : 1, id);
    for (const body of requests) {
      assert.equal(body.max_tokens, 2048, id);
      assert.equal(body.response_format.type, 'json_schema', id);
    }
    assert.ok(controllers.every(controller => controller.signal.aborted), id);
    const prompt = requests[0].messages.map(message => message.content).join('\n');
    assert.match(prompt, /Lantern Quay/);
    assert.match(prompt, /Recover the Lantern/);
    assert.match(prompt, /Keep these exactly: \{"refuge":"lamp-lit hostel"\}/);
    assert.match(prompt, /Journal entry number 5/);
    assert.doesNotMatch(prompt, /previous room transcript|Journal entry number 0/);
    if (repair) assert.deepEqual(Object.keys(requests[1].response_format.json_schema.schema.properties), ['fix_0']);
  }
});
function withQuest(w) { const text = w.state.getUpdatedGameConsole; w.state.getUpdatedGameConsole = () => text() + QUEST; return w; }
async function runQueue(w, fake, userInput = '') {
  await Region.ensure(fake.$, w.state, { request: fake.request, userInput });
  await Region.jobs.settle();
  const db = JSON.parse(w.state.getRoomNameDatabase()), region = db['0,0,0'].livingRegion, notices = [];
  Region.mergeJobs(db, region, w.state, notices, new Set());
  db['0,0,0'].livingRegion = region; w.state.setRoomNameDatabase(JSON.stringify(db));
  return notices;
}
const unplanned = (genres, seed) => { const w = withQuest(campaign(genres, seed, null, { plan: false })); w.reg().social = { status: 'authored' }; return w; };
const legacyText = () => {
  const out = new Set();
  for (const g of Legacy.GENRES) { const p = Legacy.plan(g); for (const v of [p.issue, p.record, p.refuge, p.desk, p.closureText, p.lateEnd, p.window, ...p.actions, ...p.topics]) if (v.length >= 10 && !/^the (?:first|early)/.test(v)) out.add(v.toLowerCase()); }
  for (const s of ['signed shift copy', 'dispatch tally', 'distribution schedule', 'shift window', 'reserve headgate', 'missed dispatch', 'route water', 'report the dispatch']) out.add(s);
  return [...out];
};

test('production district code carries no fixed situation, and the plan schema caps nothing', () => {
  const files = ['retort/districtPressure.js', 'retort/districtCompacts.js', 'retort/districtAgenda.js', 'retort/districtPlan.js', 'retort/campaignContext.js', 'retort/districtAuthoring.js', 'assets/questWritings.js'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').toLowerCase();
    for (const t of legacyText()) assert.ok(!src.includes(t), `${f} still contains "${t}"`);
  }
  const schema = JSON.stringify(Plan.parameters({ campaign: {} }));
  assert.doesNotMatch(schema, /maxLength/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'retort/districtPlan.js'), 'utf8'), /\.slice\(0, ?\d+\)/);
  const prompt = Plan.prompt({ genre: 'noir', community: { name: 'Upper Basin' }, residents: [{ name: 'Vale Finch' }], campaign: {} }, tmp).toLowerCase();
  for (const t of legacyText()) assert.ok(!prompt.includes(t), 'prompt leaks ' + t);
  assert.match(prompt, /no ready-made situations/);
});

test('the checker gives precise, per-field repairs for incoherent plans', () => {
  const issues = v => Plan.check(v, { proofs: ['dispatch', 'supply'] }).map(i => i.path);
  assert.deepEqual(issues(fresh), []);
  assert.deepEqual(issues({ ...fresh, proof: 'vigil' }), ['$.proof']);
  assert.deepEqual(issues({ ...fresh, record: 'the harbour manifest' }), ['$.record']);
  assert.deepEqual(issues({ ...fresh, desk: 'lamp-lit hostel' }), ['$.desk']);
  assert.deepEqual(issues({ ...fresh, survey: 'tide count!' }), ['$.survey']);
  assert.deepEqual(issues({ ...fresh, closure: 'district board' }), ['$.closure']);
  assert.deepEqual(issues({ ...fresh, actions: ['hand the statement'] }), ['$.actions[0]']);
  assert.deepEqual(issues({ ...fresh, actions: ['support to'] }), ['$.actions[0]']);
  assert.deepEqual(issues({ ...fresh, lateEnd: ' ' }), ['$.lateEnd']);
  const kept = Plan.check(fresh, { proofs: ['dispatch'], keep: { refuge: 'night shelter' } });
  assert.equal(kept[0].path, '$.refuge'); assert.match(kept[0].message, /already seen/);
  const ctx = { campaign: { quest: { 'Current Quest': 'Recover the Lantern' }, residents: [{ name: 'Vale Finch' }] } };
  assert.equal(Plan.check(fresh, { proofs: ['dispatch'], ...ctx })[0].path, '$.ties');
  const wrongKind = Plan.check({ ...fresh, ties: [{ kind: 'pays-off-lead', ref: 'quest', how: 'x' }] }, { proofs: ['dispatch'], ...ctx })[0];
  assert.equal(wrongKind.path, '$.ties[0].kind');
  assert.deepEqual(wrongKind.choices, ['escalates-thread', 'follows-quest']);
});

test('a new district is authored through the live living-region queue with the real campaign, then plays with its own names', async () => {
  const w = unplanned(['noir'], 41), db = w.data.db;
  db['0,0,0'].campaignThreads = { version: 1, leads: [{ id: 'district:older-run', from: 'Ash Row', text: 'The ferryman kept the second key.', status: 'open' }], settled: [], changes: [] };
  db['0,0,0'].npcMemory = { runId: w.reg().runId, actors: { 'Ada Bell': { events: [{ id: 'e1', kind: 'favor', weight: 1, text: 'The party returned her winding key.' }] } } };
  assert.equal(D.binding(w.reg()), null, 'no plan yet: the district waits, nothing is substituted');
  const fake = model({ 'district-plan': [{ ...fresh, desk: 'lamp-lit hostel' }, { ...fresh, ties: [{ kind: 'pays-off-lead', ref: 'lead:district:older-run', how: 'The ferryman\'s key opens the drowned ledger.' }, { kind: 'involves-npc', ref: 'npc:Ada Bell', how: 'Ada Bell keeps the tide count.' }] }] });
  assert.deepEqual(await runQueue(w, fake), []);
  const prompt = fake.prompts.find(p => p.includes('district\'s plan'));
  for (const t of ['Recover the Lantern of Sael', 'Mother Kettle', 'The ferryman kept the second key.', 'The party returned her winding key.', 'Vale Finch', 'lead:district:older-run'])
    assert.ok(prompt.includes(t), 'prompt is missing campaign context: ' + t);
  assert.match(prompt, /never rewrite/);
  assert.equal(fake.log.find(l => l.error)?.issues[0].path, '$.desk', 'the retry names the exact field');
  const p = w.reg().district;
  assert.ok(p.plan, JSON.stringify({ authoring: p.authoring, errors: fake.log.filter(l => l.error).map(l => l.error) }));
  assert.equal(p.plan.origin, 'authored'); assert.equal(p.plan.issue, 'the drowned ledger'); assert.deepEqual(p.plan.services, ['lamp-lit hostel', 'tide clerks']);
  assert.equal(w.data.db['0,0,0'].campaignThreads.leads[0].status, 'followed');
  for (const k of [home, direct, archive]) D.applyScene(w.data.floors[k], k, w.reg());
  const warning = w.go(home);
  assert.match(warning, /Ask Vale Finch about the drowned ledger here/); assert.match(warning, /hand the statement to lamp-lit hostel or tide clerks/);
  w.near('district board');
  assert.match(w.act('hand the statement to the moon'), /no district connection/);
  assert.match(w.act('hand the statement to tide clerks'), /Bring both the tide count/);
  assert.ok(require('../assets/questWritings').districtCommand(w.data.floors[home], 'hand the statement to tide clerks'));
  w.data.x = 4; w.data.y = 4; assert.match(w.act('ask Vale Finch about the ledger'), /I saw/);
});

test('hard error: two rejected rounds leave a visible notice and nothing installed; "retry living region" queues it again', async () => {
  const w = unplanned(['solarpunk'], 74), bad = { ...fresh, proof: 'supply', actions: [], ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The lantern was last seen at the quay.' }] };
  const fake = model({ 'district-plan': [bad, bad] });
  assert.deepEqual(await runQueue(w, fake), []);
  assert.equal(w.reg().district.authoring.status, 'pending', JSON.stringify(w.reg().district.authoring));
  const notices = await runQueue(w, fake);
  assert.equal(w.reg().district.authoring.status, 'failed'); assert.equal(w.reg().district.plan, null);
  assert.match(notices.join(' '), /District error.*retry living region/);
  const ok = model({ 'district-plan': [{ ...fresh, proof: 'supply', ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The lantern was last seen at the quay.' }] }] });
  await runQueue(w, ok, 'retry living region');
  assert.equal(w.reg().district.plan.proof, 'supply');
});

test('flags off: no district, no district job, and region authoring is unchanged', async () => {
  process.env.HOLODEK_DISTRICT_PRESSURE = '0';
  try {
    const w = unplanned(['noir'], 41);
    assert.equal(w.reg().district, undefined);
    const fake = model({});
    await Region.ensure(fake.$, w.state, { request: fake.request });
    assert.ok(!Region.jobs.pending().some(id => id.endsWith(':district')));
    assert.equal(fake.log.filter(l => l.component === 'district-plan').length, 0);
  } finally { process.env.HOLODEK_DISTRICT_PRESSURE = '1'; }
});

test('old save: a district from before authored plans keeps the names and text it already shows; only the rest is authored', async () => {
  const w = withQuest(campaign(['noir'], 41)); w.reg().social = { status: 'authored' };
  w.go(home); w.go(direct); w.go(archive);
  const engraved = w.data.floors[home].inscriptions.find(r => r.id.endsWith(':board')).chapters[0].text;
  const p = w.reg().district; delete p.plan; delete p.authoring; // exactly what a save from before plans holds
  assert.equal(D.binding(w.reg()), null);
  const fake = model({ 'district-plan': [{ ...fresh, ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The lantern was last seen at the quay.' }] }, { ...fresh, ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The lantern was last seen at the quay.' }], refuge: 'night shelter', desk: 'dispatch office', issue: 'the missed dispatch', testimony: 'signed shift copy', survey: 'dispatch tally', actions: ['report the dispatch to'] }] });
  await runQueue(w, fake);
  const kept = w.reg().district;
  assert.ok(kept.plan, JSON.stringify({ authoring: kept.authoring, errors: fake.log.filter(l => l.error).map(l => l.error) }));
  assert.deepEqual(kept.authoring.keep, { refuge: 'night shelter', desk: 'dispatch office', testimony: 'signed shift copy', survey: 'dispatch tally', issue: 'the missed dispatch', actions: ['report the dispatch to'] });
  assert.equal(kept.authoring.proof, 'dispatch');
  assert.match(fake.log.find(l => l.error).error, /already seen refuge as "night shelter"/);
  assert.equal(kept.plan.origin, 'saved-and-authored'); assert.equal(kept.trips, 2, 'progress is untouched');
  const prompt = fake.prompts.find(t => t.includes('saved game')); assert.ok(prompt.includes(engraved.slice(0, 40)));
  w.go(direct); w.go(home); w.near('district board');
  const board = w.act('read district board');
  assert.ok(board.includes(engraved.slice(0, 30)), 'the board reads what is engraved in the saved room: ' + JSON.stringify({ board, engraved }));
  assert.match(w.act('report the dispatch to night shelter'), /Bring both|received priority/);
});

test('campaign context: a lead missed in one district is input to the next composition, and is followed when used', async () => {
  const w = withQuest(campaign(['noir'], 41)); w.reg().social = { status: 'authored' };
  w.go(home); w.go(direct); w.go(archive); w.go(direct);
  assert.ok(w.reg().district.facts.missed);
  const lead = w.data.db['0,0,0'].campaignThreads.leads.find(l => l.kind === 'district-missed');
  assert.equal(lead.text, Legacy.plan('noir').lead);
  const ctx = Campaign.gather({ state: w.state, db: w.data.db });
  assert.ok(Campaign.refs(ctx).includes('lead:' + lead.id)); assert.ok(Campaign.render(ctx).includes(lead.text));
  const composition = { fulfillment: 'boss-agenda', reaction: 'punishes-haste', constraints: [{ kind: 'territory', source: 'antagonist', advancers: ['travel'], pushbacks: [], length: 3, shape: 'steady',
    reveals: ['narration'], consequence: 'boss-gains-ground', goods: 'none', link: 'none', title: 'Kettle\'s tide', situation: 'Mother Kettle buys up the drowned quarter.',
    signs: { early: 'Kettle chalk on doors.', mid: 'Her crews at the quay.', late: 'The quay is hers.', missed: 'Her lamps burn in the vault.' },
    residents: { early: 'Vale glances at the chalk.', mid: 'Vale stops talking.', late: 'Vale packs.', missed: 'Vale is gone to the vault.' },
    lead: 'Her new sentinel drinks at the quay.', obstacle: 'none' }], ties: [{ kind: 'pays-off-lead', ref: 'lead:' + lead.id, how: 'The signed shift copy names Kettle as the buyer.' }] };
  const fake = model({ 'pressure-composition': [composition] });
  PA.scan(w.state, w.data.db, w.state.getUpdatedGameConsole()); w.state.setRoomNameDatabase(JSON.stringify(w.data.db));
  await runQueue(w, fake);
  const prompt = fake.prompts.find(t => t.includes('pressure constraints'));
  assert.ok(prompt.includes(lead.text) && prompt.includes('Mother Kettle') && prompt.includes('lead:' + lead.id));
  const rec = Object.values(w.data.db['0,0,0'].pressureConstraints.subjects)[0];
  assert.equal(rec.subject.kind, 'quest'); assert.equal(rec.opponent, 'Mother Kettle'); assert.equal(rec.bossKey, archive);
  assert.equal(w.data.db['0,0,0'].campaignThreads.leads.find(l => l.id === lead.id).status, 'followed');
});

test('a missed quest pressure changes the world: one more guard in the boss lair, a lead, and a lasting change when the quest moves on', () => {
  const w = withQuest(campaign(['noir'], 41)), db = w.data.db;
  const c = { kind: 'territory', source: 'antagonist', advancers: ['travel'], pushbacks: [], length: 3, shape: 'steady', reveals: ['narration'], consequence: 'boss-gains-ground', goods: 'none', link: 'none',
    title: 'the quay', situation: 's', signs: { early: 'e', mid: 'm', late: 'l', missed: 'The vault lamps are lit.' }, residents: { early: 'e', mid: 'm', late: 'l', missed: 'x' }, lead: 'A sentinel drinks at the quay.', obstacle: 'none' };
  PC.attach(db, w.reg().runId, { kind: 'quest', id: 'quest:a', title: 'Recover the Lantern' }, { fulfillment: 'boss-agenda', reaction: 'ignores', constraints: [c] }, { opponent: 'Mother Kettle', bossKey: archive });
  let out; for (let i = 0; i < 3; i++) out = PC.event(db, w.reg().runId, 'travel', { state: w.state });
  assert.deepEqual(out.rooms, [archive]); assert.deepEqual(out.lines, ['The vault lamps are lit.']);
  const guard = Object.values(db[archive].inhabitants.actors).find(a => /^Mother Kettle sentinel/.test(a.name));
  assert.equal(guard.allegiance, 'Hostile'); assert.match(guard.name, /^Mother Kettle sentinel/);
  assert.equal(db['0,0,0'].campaignThreads.leads.find(l => l.subject === 'quest:a').text, 'A sentinel drinks at the quay.');
  PC.attach(db, w.reg().runId, { kind: 'quest', id: 'quest:b', title: 'Break the Kettle' }, { fulfillment: 'boss-agenda', reaction: 'ignores', constraints: [{ ...c, title: 'the bells' }] }, { opponent: 'Mother Kettle' });
  assert.ok(PC.settle(db, w.reg().runId, 'quest:b'));
  const change = db['0,0,0'].campaignThreads.changes.find(x => x.subject === 'quest:b');
  assert.equal(change.kind, 'beaten-early'); assert.match(change.text, /Mother Kettle was stopped before the bells/);
  assert.ok(Campaign.refs(Campaign.gather({ db })).includes('change:quest:quest:b'));
});

test('jobs: a missed deadline changes the terms or the pay, a new obstacle uses the hazard catalogue, and on-time work earns the client\'s regard', () => {
  const w = withQuest(campaign(['noir'], 41)), db = w.data.db, run = w.reg().runId;
  const base = { source: 'client', advancers: ['travel'], pushbacks: [], length: 3, shape: 'steady', reveals: ['narration'], goods: 'none', link: 'none', title: 't', situation: 's',
    signs: { early: 'e', mid: 'm', late: 'l', missed: 'x' }, residents: { early: 'e', mid: 'm', late: 'l', missed: 'x' }, lead: 'The recipient will still take it late.', obstacle: 'none' };
  PC.attach(db, run, { kind: 'job', id: 'job:a', title: 'Carry the seal' }, { fulfillment: 'delivery', reaction: 'ignores', constraints: [{ ...base, kind: 'time', consequence: 'harder-terms' }] }, { contacts: ['Ada Bell'], target: home });
  PC.attach(db, run, { kind: 'job', id: 'job:b', title: 'Carry the key' }, { fulfillment: 'delivery', reaction: 'ignores', constraints: [{ ...base, kind: 'time', consequence: 'new-obstacle', obstacle: 'Toxic gas vents hiss from the cracked tiles.' }] }, { contacts: ['Ada Bell'], target: home });
  for (let i = 0; i < 3; i++) PC.event(db, run, 'travel', { state: w.state });
  assert.equal(PC.pay(db, run, 'job:a', 10), 8, 'changed terms: still paid, for less');
  const hazards = w.state.getRoomDungeon({ x: 0, y: 3, z: 0 }).roomHazards?.hazards || [];
  assert.ok(hazards.length >= 1, 'the new obstacle is a real, crossable room hazard'); assert.equal(db[home].roomHazards.hazards.length, hazards.length);
  PC.attach(db, run, { kind: 'job', id: 'job:c', title: 'Carry the letter' }, { fulfillment: 'delivery', reaction: 'ignores', constraints: [] }, { contacts: ['Ada Bell'] });
  assert.ok(PC.settle(db, run, 'job:c', { client: 'Ada Bell' }));
  assert.equal(db['0,0,0'].npcMemory.actors['Ada Bell'].events.at(-1).kind, 'job-done');
  assert.equal(PA.jobType({ type: 'delivery' }).fulfillments.includes('escort'), false);
  assert.equal(Comp.check({ fulfillment: 'escort', reaction: 'ignores', constraints: [] }, { subject: { kind: 'job', fulfillments: ['delivery', 'open-ended'], jobType: 'delivery' } })[0].path, '$.fulfillment');
  assert.equal(Comp.check({ fulfillment: 'delivery', reaction: 'ignores', constraints: [{ ...base, kind: 'time', consequence: 'new-obstacle', obstacle: 'none' }] }, { subject: { kind: 'job' }, contacts: ['Ada Bell'] })[0].path, '$.constraints[0].obstacle');
});
