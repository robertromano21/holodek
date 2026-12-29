'use strict';
// District situations (flag DISTRICT_SITUATIONS): coverage across the genre registry (settingLayer GENRES with
// GENRE_EXPANSION, plus Children of the Grave) and representative blends, through the normal host commands, with model
// output supplied by a mock through the real living-region job queue.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
for (const f of ['LIVING_REGION', 'DISTRICT_PRESSURE', 'DISTRICT_COMPACTS', 'GENRE_EXPANSION', 'DISTRICT_SITUATIONS', 'PRESSURE_CONSTRAINTS']) process.env['HOLODEK_' + f] = '1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'district-situation-'));
const S = require('../retort/districtSituation'), Play = require('../retort/districtSituationPlay'), Plan = require('../retort/districtPlan');
const Comp = require('../retort/pressureComposition'), Fiction = require('../retort/districtFiction');
for (const M of [S, Plan, Comp, Fiction]) M.directory = tmp;
const D = require('../retort/districtPressure'), Region = require('../retort/livingRegion'), Setting = require('../retort/settingLayer');
const PC = require('../retort/pressureConstraints');
const Legacy = require('./fixtures/legacy-district-plans.cjs');
const { campaign: baseCampaign, correctControls, home, direct, archive } = require('./fixtures/district-campaign.cjs');
const second = '1,3,0', far = '5,5,0';
const xyz = k => Object.fromEntries(k.split(',').map((n, i) => [['x', 'y', 'z'][i], Number(n)]));
const QUEST = '\nCurrent Quest: Recover the Lantern of Sael\nNext Boss: Mother Kettle\nBoss Room Coordinates: X: 0, Y: 1, Z: 0\n';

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
async function runQueue(w, fake, userInput = '') {
  await Region.ensure(fake.$, w.state, { request: fake.request, userInput });
  await Region.jobs.settle();
  const db = JSON.parse(w.state.getRoomNameDatabase()), region = db['0,0,0'].livingRegion, notices = [];
  Region.mergeJobs(db, region, w.state, notices, new Set());
  db['0,0,0'].livingRegion = region; w.state.setRoomNameDatabase(JSON.stringify(db));
  return notices;
}
// A campaign with a second community (East Quay) and an unrelated far room, reached from the district home.
function campaign(genres, seed, snapshot) {
  const w = baseCampaign(genres, seed, snapshot);
  const db = w.data.db;
  if (!snapshot) {
    const region = db['0,0,0'].livingRegion;
    region.communities.push({ id: 'c2', index: 1, name: 'East Quay', need: 'The quay wants news.', fixture: { id: 'lrfix:c2', name: 'quay bell', form: 'column', state: 'damaged', history: [] },
      anchor: { key: second, status: 'reachable' } });
    region.residents.push({ id: 'r3', name: 'Oren Pike', communityId: 'c2', homeCommunityId: 'c2', history: 'Keeps the quay ledger.', relationships: [], travels: [], pastGoals: [],
      goal: { id: 'lrg:r3', item: 'rope coil', text: 'Bring rope coil to Oren Pike.', objective: {} }, materialized: { roomKey: second } });
    for (const k of [second, far]) {
      db[k] = { name: k === second ? 'East Quay' : 'Old Culvert', exits: {}, inhabitants: { actors: {}, groups: [] } };
      w.data.floors[k] = w.data.floors[home] && JSON.parse(JSON.stringify({ ...w.data.floors[home], geoKey: k, questWritings: [], inscriptions: [], sceneStructures: [], livingRegionFixtures: {} }));
    }
    db[home].exits.east = { status: 'open', targetCoordinates: second }; db[second].exits.west = { status: 'open', targetCoordinates: home };
    db[second].exits.east = { status: 'open', targetCoordinates: far }; db[far].exits.west = { status: 'open', targetCoordinates: second };
    db[second].inhabitants.actors['Oren Pike'] = { name: 'Oren Pike', hp: 15, status: 'present', allegiance: 'Neutral', livingRegion: { source: Region.SOURCE, residentId: 'r3', runId: region.runId } };
    w.state.setRoomNameDatabase(JSON.stringify(db));
  }
  const text = w.state.getUpdatedGameConsole;
  w.state.getUpdatedGameConsole = () => text().replace(/^Coordinates:[^\n]*$/m, `Coordinates: X: ${xyz(w.data.key).x}, Y: ${xyz(w.data.key).y}, Z: ${xyz(w.data.key).z}`) + QUEST;
  w.sit = () => w.reg().district.situation;
  return w;
}
function capsOf(w) { return Play.capsFor(w.state, w.data.db, w.reg(), w.state.getUpdatedGameConsole()); }

// Mock model output: different mechanics per row, never a renamed copy of one situation.
const MOVES = ['relocate-witness', 'file-competing-record', 'withhold-service', 'redirect-delivery'];
const PAIRS = [['protect-testimony', 'negotiate-access'], ['work-control', 'protect-testimony'], ['negotiate-access', 'verify-evidence'], ['verify-evidence', 'redirect-crew'],
  ['redirect-crew', 'challenge-filed-account'], ['challenge-filed-account', 'work-control'], ['protect-testimony', 'work-control'], ['negotiate-access', 'protect-testimony']];
const RIVALS = ['quest-boss', 'boss-minion', 'job-rival'];
function situationFor(caps, i, over = {}) {
  const move = MOVES[i % MOVES.length];
  const usable = PAIRS.filter(([e, l]) => caps.interventions.includes(e) && caps.interventions.includes(l) && S.INTERVENTIONS[e].source !== S.INTERVENTIONS[l].source);
  const [early, late] = usable[i % usable.length];
  let rivalKind = RIVALS[i % RIVALS.length];
  if (!caps.rivalKinds.includes(rivalKind)) rivalKind = caps.rivalKinds[0];
  const rivalActor = rivalKind === 'quest-boss' ? 'boss:' + caps.boss : rivalKind === 'boss-minion' ? caps.minions[0].id : rivalKind === 'job-rival' ? caps.jobRivals[0].id : 'none';
  const tag = caps.genre.replace(/[^a-z]/g, '');
  return { actor: caps.actors[1].id, objective: `keep the ${tag} tally ${i} in ${caps.actors[1].name}'s own hands`, move, moveTarget: caps.destinations[move][i % caps.destinations[move].length],
    signName: `${tag} warning slip`, sign: `${caps.actors[1].name} has been asking who keeps the tally after dark.`, moveText: `${caps.actors[1].name} has made a move of their own.`,
    early: { kind: early, verb: `secure the ${tag} account`, text: `The ${tag} account is secured before anyone moves it.` },
    late: { kind: late, verb: `recover the ${tag} account`, text: `The ${tag} account is recovered another way.` },
    missEffect: ['notice-posted', 'record-defaced', 'service-withheld', 'hazard-appears'][i % 4], missText: 'The moment has passed, and the board shows it.', alternative: ['record-defaced', 'notice-posted', 'notice-posted', 'service-withheld'][i % 4],
    rivalKind, rivalActor, rivalAim: rivalKind === 'boss-minion' ? `serve ${caps.boss} by keeping the tally quiet` : 'keep the tally out of the party\'s hands',
    secondCommunity: 'c2', secondEffect: ['introduction', 'service', 'permission', 'offer', 'resident-action'][i % 5],
    secondFirstText: `East Quay welcomes the party for backing the ${caps.desks[0]}.`, secondSecondText: `East Quay keeps its distance after the ${caps.desks[1]} took priority.`,
    leadName: `${tag} loose thread`, lead: 'Someone at East Quay knows where the tally went.', companionReaction: 'That was the right call for the basin.',
    ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The tally names who carried the lantern.' }], ...over };
}
async function authored(genres, seed, i, { jobRival = false } = {}) {
  const w = campaign(genres, seed);
  if (jobRival) { w.data.db[home].minorMissions = { j1: { id: 'j1', status: 'accepted', title: 'Stop the tally thief', recipient: 'Ada Bell', conditions: [{ kind: 'defeat', target: 'Silas Crane' }] } }; w.state.setRoomNameDatabase(JSON.stringify(w.data.db)); }
  const caps = capsOf(w), plan = situationFor(caps, i);
  const fake = model({ 'district-situation': [plan] });
  const notices = await runQueue(w, fake);
  return { w, caps, plan, fake, notices };
}
const sit = w => w.reg().district.situation;
function cross(w, n) { for (let i = 0; i < n; i++) { w.go(direct); w.go(home); } }
function scene(w, key = w.data.key) { D.applyScene(w.data.floors[key], key, w.reg()); D.arriveSituation(w.state, w.data.db, w.reg(), key, []); }
function readIfHere(w, n) { if (w.data.floors[w.data.key].questWritings.some(q => q.name === n)) { w.near(n); w.act('read ' + n); return true; } return false; }
function readEvidence(w) { // whatever independent record or signed account this district keeps at its direct stop and archive
  const P = w.reg().district.plan;
  w.go(direct); for (const n of [P.survey, P.record]) readIfHere(w, n);
  w.go(archive); for (const n of [P.survey, P.testimony, P.countersign]) readIfHere(w, n);
  w.go(direct); w.go(home);
}
// The district's own decision evidence for its proof type, through host commands.
function earnDecision(w) {
  const proof = w.reg().district.plan.proof, P = w.reg().district.plan;
  if (proof === 'dispatch') { w.go(direct); const h = w.data.floors[direct].roomHazards.hazards[0]; D.crossing(w.state, direct, h, 'enter', 'Rin', true); w.go(home); }
  if (['vigil', 'control', 'repair', 'supply'].includes(proof)) { w.go(direct); correctControls(w); w.go(home); }
  readEvidence(w);
  if (w.reg().district.facts.missed && proof !== 'dispatch') { w.go(archive); readIfHere(w, P.countersign); w.go(direct); w.go(home); }
}
async function intervene(w, branch) {
  const P = sit(w).plan, kind = P[branch].kind;
  // On the early branch the party gathers what it needs without spending the district's window: the archive documents
  // are read only when they are the late recovery's source.
  if (['challenge-filed-account', 'verify-evidence'].includes(kind) && branch === 'late') readEvidence(w);
  if (['challenge-filed-account', 'verify-evidence'].includes(kind) && branch === 'early') {
    const proof = w.reg().district.plan.proof;
    if (proof === 'dispatch' || proof === 'survey') { w.go(direct); const h = w.data.floors[direct].roomHazards.hazards[0]; D.crossing(w.state, direct, h, 'enter', 'Rin', true); w.go(home); }
    else { w.go(direct); readIfHere(w, w.reg().district.plan.record); w.go(home); }
  }
  if (kind === 'work-control') { w.go(direct); correctControls(w); w.go(home); }
  w.go(home); w.near('district board');
  return w.act(P[branch].verb);
}

// ---------- Coverage matrix ----------
const GENRES = [...Setting.GENRES];
const BLENDS = [['noir', 'solarpunk'], ['western', 'sci-fi'], ['fantasy', 'cyberpunk'], ['solarpunk', 'gothic-horror'], ['prehistoric', 'dieselpunk']];
const matrix = [];

test('the registry is the source of truth: 18 genres plus Children of the Grave', () => {
  assert.equal(GENRES.length, 18); assert.ok(GENRES.includes('noir') && GENRES.includes('solarpunk') && GENRES.includes('desert-fantasy'));
});

const rows = [...GENRES.map(g => ({ name: g, genres: [g] })), { name: 'children-of-the-grave', genres: ['children-of-the-grave'] }, ...BLENDS.map(b => ({ name: b.join('+'), genres: b, blend: true }))];
rows.forEach((row, i) => {
  test(`coverage: ${row.name}`, async () => {
    const jobRival = i % 3 === 2;
    const { w, caps, plan, fake } = await authored(row.genres, 41, i, { jobRival });
    const s = sit(w);
    assert.equal(s?.status, 'authored', JSON.stringify({ situation: s, errors: fake.log.filter(l => l.error).map(l => l.error) }));
    const prompt = fake.prompts.find(p => p.includes('Compose the situation'));
    assert.ok(prompt && prompt.includes('Mother Kettle') && prompt.includes('East Quay'), 'campaign and communities reach the prompt');
    if (row.blend) { assert.ok(caps.blend); for (const g of row.genres) assert.ok(prompt.includes(`"${g}"`), 'blend genres reach the prompt'); }
    const seed = 41;
    // discovery
    const arrival = w.go(home);
    scene(w);
    const writings = w.data.floors[home].questWritings.filter(q => q.id.includes(':situation-'));
    assert.ok(writings.some(q => q.name === s.plan.signName), 'the sign is placed in the room as a clickable writing');
    const clickCommand = 'read ' + s.plan.signName;
    assert.ok(require('../assets/questWritings').districtCommand(w.data.floors[home], clickCommand), 'a click issues the host read command');
    w.near(s.plan.signName);
    const seen = w.act(clickCommand);
    assert.ok(seen.includes(s.plan.sign.slice(0, 20)), 'reading the sign shows the warning: ' + seen);
    assert.match(seen + arrival, new RegExp(s.plan.early.verb));
    const row_ = { row: row.name, proof: w.reg().district.plan.proof, move: s.plan.move, early: s.plan.early.kind, late: s.plan.late.kind, miss: s.plan.missEffect, rival: `${s.plan.rivalKind}:${s.plan.rivalName}`, second: s.plan.secondEffect };

    // early branch from a pre-decision save
    const pre = w.snapshot();
    const tripsBefore = w.reg().district.trips;
    const earlyMsg = await intervene(w, 'early');
    assert.ok(sit(w).state.early, 'early intervention recorded: ' + earlyMsg + ` | trips ${tripsBefore} -> ${w.reg().district.trips}, moved ${sit(w).state.actorMoved}, missed ${!!w.reg().district.facts.missed}, kind ${sit(w).plan.early.kind}, start ${w.data.key}`);
    assert.ok(sit(w).state.early, `trips ${tripsBefore} -> ${w.reg().district.trips}, moved ${sit(w).state.actorMoved}, missed ${!!w.reg().district.facts.missed}, kind ${sit(w).plan.early.kind}`);
    const earlyReceipt = sit(w).state.early.receipt;
    cross(w, 3);
    assert.equal(sit(w).state.actorMoved, false, 'the early intervention stops the actor\'s move');
    w.go(home); w.near('district board');
    earnDecision(w);
    w.near('district board');
    const earlyDecision = w.act('support ' + caps.desks[0]);
    assert.equal(w.reg().district.first, 0, 'early decision: ' + earlyDecision);
    assert.equal(sit(w).state.decided.branch, 'early');
    assert.match(earlyDecision, /lead remains/);
    const earlySave = w.snapshot();
    // replay: the same decision again changes nothing
    const again = w.snapshot(); w.act('support ' + caps.desks[0]); assert.equal(w.reg().district.first, 0);
    // second community remembers the early decision
    w.go(second); scene(w, second);
    assert.equal(sit(w).state.second?.applied, true, 'second community consequence applied');
    assert.equal(sit(w).state.second.text, s.plan.secondFirstText);
    assert.equal(sit(w).state.lead.status, 'open', 'the lead stays open until earned');
    w.near(s.plan.secondCommunityName + ' word');
    assert.ok(w.act('read ' + s.plan.secondCommunityName + ' word').includes(s.plan.secondFirstText.slice(0, 15)));
    assert.match(w.act('pursue ' + s.plan.leadName), /take up/);
    assert.equal(sit(w).state.lead.status, 'pursued', 'pursuit is not completion');
    assert.match(w.act('resolve ' + s.plan.leadName), /settled/);
    assert.equal(sit(w).state.lead.status, 'resolved');
    const resolved = w.snapshot(); w.act('resolve ' + s.plan.leadName); assert.equal(sit(w).state.lead.status, 'resolved');
    // save and reload keeps it
    const reloaded = campaign(row.genres, seed, w.snapshot());
    assert.deepEqual(sit(reloaded).state, sit(w).state);

    // late branch from the same pre-decision save
    const late = campaign(row.genres, seed, pre);
    cross(late, 3);
    assert.equal(sit(late).state.actorMoved, true, 'left alone, the actor makes its move');
    assert.ok(late.reg().district.facts.missed, 'the window is missed');
    assert.ok(sit(late).state.miss, 'the missed window changes the world');
    late.go(home); late.near('district board');
    const blocked = late.act('support ' + caps.desks[1]);
    assert.equal(late.reg().district.first, null, 'no decision before recovery: ' + blocked);
    const lateMsg = await intervene(late, 'late');
    assert.ok(sit(late).state.late, 'late recovery recorded: ' + lateMsg);
    late.go(home); late.near('district board');
    earnDecision(late);
    late.go(home); late.near('district board');
    const lateDecision = late.act('support ' + caps.desks[1]);
    assert.equal(late.reg().district.first, 1, 'late decision: ' + lateDecision);
    assert.equal(sit(late).state.decided.branch, 'late');
    late.go(second);
    assert.equal(sit(late).state.second.text, s.plan.secondSecondText, 'the other decision is remembered differently');
    row_.earlyReceipt = earlyReceipt; row_.missApplied = sit(late).state.miss.effect + (sit(late).state.miss.alternative ? ' (alternative)' : '');
    row_.moveApplied = sit(late).state.moveApplied;
    matrix.push(row_);
  });
});

test('coverage matrix: different worlds use different mechanics', () => {
  fs.writeFileSync(path.join(tmp, 'matrix.json'), JSON.stringify(matrix, null, 2));
  console.log('MATRIX ' + JSON.stringify(matrix));
  assert.equal(matrix.length, rows.length);
  const combos = new Set(matrix.map(r => [r.move, r.early, r.late].join('|')));
  assert.ok(combos.size >= 6, 'mechanics vary across the registry: ' + combos.size);
  assert.ok(new Set(matrix.map(r => r.move)).size >= 3);
  for (const k of RIVALS) assert.ok(matrix.some(r => r.rival.startsWith(k)), 'rival kind covered: ' + k);
});

// ---------- Validation, failure paths, saves, flags and scoping ----------
const issuesOf = (plan, caps, w) => S.check(plan, { caps, planNames: S.planNames(w.reg().district.plan) }).map(i => i.path);

test('local work orders use separate move and moveTarget enums and resolve colliding command names in one answer', async t => {
  const models=require('../retort/gameModels'), previous=models.current().id;
  t.after(()=>models.restore(previous));
  const w=campaign(['fantasy'], 'local-situation-first-pass'), caps=capsOf(w);
  const plan=situationFor(caps, 112);
  const planNames=['wickhaven chime'];
  const wire={...plan, leadName:'The wickhaven chime!'};
  models.restore('qwen3.5-2b');
  const fake=model({'district-situation':[wire]});
  const accepted=await S.author(fake.$,{caps,planNames},{request:fake.request,dir:tmp});
  assert.equal(accepted.move,plan.move);
  assert.equal(accepted.moveTarget,plan.moveTarget);
  assert.equal(accepted.leadName,'wickhaven chime lead');
  assert.equal(fake.log.length,1);
  assert.ok(fake.log[0].parameters.move.enum.every(v => !v.includes('|')));
  assert.ok(Array.isArray(fake.log[0].parameters.moveTarget?.enum));
  assert.ok(fake.log[0].parameters.moveTarget.enum.includes(plan.moveTarget));
  // Legacy pipe-joined move|target still decodes cleanly if present.
  const plan2=situationFor(caps, 113); const legacy={...plan2, move:plan2.move+'|'+plan2.moveTarget};
  delete legacy.moveTarget;
  const fakeLegacy=model({'district-situation':[legacy]});
  const acceptedLegacy=await S.author(fakeLegacy.$,{caps,planNames},{request:fakeLegacy.request,dir:tmp});
  assert.equal(acceptedLegacy.move,plan2.move);
  assert.equal(acceptedLegacy.moveTarget,plan2.moveTarget);
});
test('invalid and unreachable plans are rejected with precise issues', () => {
  const w = campaign(['western'], 41), caps = capsOf(w), good = situationFor(caps, 101);
  assert.deepEqual(issuesOf(good, caps, w), []);
  const cases = [
    [{ actor: 'r9' }, '$.actor'], [{ move: 'teleport' }, '$.move'], [{ moveTarget: 'nowhere' }, '$.moveTarget'],
    [{ secondCommunity: 'c9' }, '$.secondCommunity'], [{ alternative: good.missEffect }, '$.alternative'], [{ missEffect: 'flood' }, '$.missEffect'],
    [{ late: { ...good.late, kind: good.early.kind } }, '$.late.kind'], [{ late: { ...good.late, verb: good.early.verb } }, '$.late.verb'],
    [{ early: { ...good.early, verb: 'read the ledger' } }, '$.early.verb'], [{ early: { ...good.early, kind: 'summon-help' } }, '$.early.kind'],
    [{ signName: 'district board' }, '$.signName'], [{ signName: 'the warning, slip' }, '$.signName'], [{ leadName: good.signName }, '$.leadName'],
    [{ secondSecondText: good.secondFirstText }, '$.secondSecondText'],
    [{ rivalKind: 'quest-boss', rivalActor: 'boss:Someone Else' }, '$.rivalActor'],
    [{ rivalKind: 'boss-minion', rivalActor: caps.minions[0].id, rivalAim: 'keep the tally quiet' }, '$.rivalAim'],
    [{ rivalKind: 'boss-minion', rivalActor: 'resident:r99', rivalAim: 'serve Mother Kettle' }, '$.rivalActor'],
    [{ rivalKind: 'job-rival', rivalActor: 'job:j1:Silas Crane' }, '$.rivalKind'], // this campaign has no job with its own opposition
  ];
  for (const [over, p] of cases) assert.ok(issuesOf({ ...good, ...over }, caps, w).includes(p), `${JSON.stringify(over)} -> ${p}: ${issuesOf({ ...good, ...over }, caps, w)}`);
  // An abandoned community is not reachable: it cannot carry the consequence.
  w.reg().communities.find(c => c.id === 'c2').anchor.status = 'abandoned';
  const caps2 = capsOf(w);
  assert.equal(caps2.communities.find(c => c.id === 'c2').reachable, false);
  assert.ok(issuesOf(good, caps2, w).includes('$.secondCommunity'));
});

test('rival choice comes from the campaign: boss by default, a minion tied to the boss, a job\'s own rival; the boss is never rewritten', async () => {
  const w = campaign(['steampunk'], 41), caps = capsOf(w);
  assert.equal(caps.boss, 'Mother Kettle');
  assert.deepEqual(caps.rivalKinds, ['quest-boss', 'boss-minion', 'none']);
  const p = situationFor(caps, 103, { rivalKind: 'boss-minion', rivalActor: caps.minions[0].id, rivalAim: 'serve Mother Kettle by keeping the tally quiet' });
  await runQueue(w, model({ 'district-situation': [p] }));
  assert.equal(sit(w).status, 'authored');
  assert.equal(sit(w).plan.rivalName, caps.minions[0].name); assert.equal(sit(w).plan.servesBoss, 'Mother Kettle');
  assert.match(w.state.getUpdatedGameConsole(), /Next Boss: Mother Kettle/, 'the quest system keeps its boss');
  assert.equal(JSON.stringify(w.data.db).includes('"Next Boss"'), false, 'the situation writes no boss of its own');
  // A job with its own named opposition adds job-rival, bound to that actor, without replacing the boss.
  const j = campaign(['nautical'], 41);
  j.data.db[home].minorMissions = { j1: { id: 'j1', status: 'accepted', title: 'Stop the tally thief', recipient: 'Ada Bell', conditions: [{ kind: 'defeat', target: 'Silas Crane' }] } };
  j.state.setRoomNameDatabase(JSON.stringify(j.data.db));
  const jc = capsOf(j);
  assert.ok(jc.rivalKinds.includes('job-rival') && jc.rivalKinds.includes('quest-boss'));
  await runQueue(j, model({ 'district-situation': [situationFor(jc, 104, { rivalKind: 'job-rival', rivalActor: 'job:j1:Silas Crane' })] }));
  assert.equal(sit(j).plan.rivalName, 'Silas Crane'); assert.equal(sit(j).plan.servesBoss ?? null, null);
  assert.match(j.state.getUpdatedGameConsole(), /Next Boss: Mother Kettle/);
  // With no main-quest boss there is no boss or minion to choose.
  const n = campaign(['modern'], 41); const text = n.state.getUpdatedGameConsole; n.state.getUpdatedGameConsole = () => text().replace(/Next Boss:[^\n]*\n/, '');
  assert.deepEqual(capsOf(n).rivalKinds, ['none']);
});

test('hard error: two rejected rounds leave a visible notice and nothing installed; "retry living region" authors it again', async () => {
  const w = campaign(['cyberpunk'], 41), caps = capsOf(w), bad = situationFor(caps, 105, { actor: 'r9' });
  const first = await runQueue(w, model({ 'district-situation': [bad, bad] }));
  assert.equal(sit(w).status, 'pending'); assert.equal(sit(w).tries, 1); assert.equal(first.some(n => /situation/i.test(n)), false);
  const second_ = await runQueue(w, model({ 'district-situation': [bad] }));
  assert.equal(sit(w).status, 'failed');
  assert.ok(second_.some(n => /District situation error: .*No situation was substituted.*retry living region/.test(n)), second_.join('\n'));
  assert.equal(sit(w).plan ?? null, null, 'nothing substituted');
  w.go(home); scene(w);
  assert.equal(w.data.floors[home].questWritings.some(q => q.id.includes(':situation-')), false, 'no situation signs while it is not authored');
  const quiet = model({ 'district-situation': [situationFor(caps, 106)] });
  await runQueue(w, quiet); assert.equal(sit(w).status, 'failed', 'only the explicit retry starts it again');
  assert.equal(quiet.log.length, 0, 'no model call without the retry');
  await runQueue(w, model({ 'district-situation': [situationFor(caps, 106)] }), 'retry living region');
  assert.equal(sit(w).status, 'authored');
});

test('a lost response is recovered: a running situation with no job behind it is authored again', async () => {
  const w = campaign(['mythic'], 41);
  Play.queue(w.reg()); Object.assign(w.reg().district.situation, { status: 'running', startedAt: 1 });
  await runQueue(w, model({ 'district-situation': [situationFor(capsOf(w), 107)] }));
  assert.equal(sit(w).status, 'authored');
});

test('flags off: no situation is queued, authored, placed or handled, and the district plays as before', async () => {
  const prior = process.env.HOLODEK_DISTRICT_SITUATIONS; process.env.HOLODEK_DISTRICT_SITUATIONS = '0';
  try {
    const w = campaign(['gothic-horror'], 41), fake = model({ 'district-situation': [situationFor(capsOf(w), 108)] });
    await runQueue(w, fake);
    assert.equal(fake.log.some(l => l.component === 'district-situation'), false, 'no model call');
    assert.equal(w.reg().district.situation ?? null, null);
    w.go(home); scene(w);
    assert.equal(w.data.floors[home].questWritings.some(q => q.id.includes(':situation-')), false);
    w.near('district board'); assert.doesNotMatch(String(w.act('secure the gothichorror account')), /secured|account is/);
    cross(w, 4); assert.ok(w.reg().district.facts.missed, 'the district clock still runs on its own');
  } finally { process.env.HOLODEK_DISTRICT_SITUATIONS = prior; }
});

test('older saves: a district saved before situations keeps its plan and gets one queued without crashing', async () => {
  const w = campaign(['dieselpunk'], 41); w.go(home); w.go(direct);
  const plan = structuredClone(w.reg().district.plan); delete w.reg().district.situation;
  const old = campaign(['dieselpunk'], 41, w.snapshot());
  old.go(home); scene(old, home); old.near('district board'); old.act('read district board'); old.act('secure the account');
  assert.deepEqual(old.reg().district.plan, plan, 'the saved district text is untouched');
  await runQueue(old, model({ 'district-situation': [situationFor(capsOf(old), 109)] }));
  assert.equal(sit(old).status, 'authored');
  assert.deepEqual(old.reg().district.plan, plan);
});

test('stale helper writes cannot alter situation signs; routine host actions make no model call; unrelated travel and failed commands leave the situation alone', async () => {
  const w = campaign(['post-apocalyptic'], 41), caps = capsOf(w), fake = model({ 'district-situation': [situationFor(caps, 110)] });
  await runQueue(w, fake);
  w.go(home); scene(w);
  const room = w.data.floors[home];
  assert.ok(room.questWritings.some(q => q.id.includes(':situation-')));
  assert.equal(D.validHelperGeometry(room, structuredClone(room)), true, 'an unchanged echo is accepted');
  const edited = structuredClone(room); edited.questWritings.find(q => q.id.includes(':situation-')).name = 'counterfeit';
  assert.equal(D.validHelperGeometry(room, edited), false, 'an edited situation sign is a stale or foreign write');
  const calls = fake.log.length, before = structuredClone(sit(w).state), trips = w.reg().district.trips;
  for (let i = 0; i < 4; i++) { w.go(second); w.go(far); w.go(second); }
  w.go(home);
  for (const c of ['frobnicate the quay', 'buy rope coil', 'inspect the floor']) w.act(c);
  assert.equal(fake.log.length, calls, 'routine travel and commands make no model call');
  await runQueue(w, fake);
  assert.equal(fake.log.slice(calls).some(l => l.component === 'district-situation'), false, 'an authored situation is never re-authored by later turns');
  assert.equal(w.reg().district.trips, trips, 'off-route travel does not spend the district window');
  assert.equal(sit(w).state.actorMoved, false); assert.equal(sit(w).state.miss ?? null, before.miss ?? null);
});

test('a hazard miss that cannot be placed posts the authored notice once instead', () => {
  const w = campaign(['underwater'], 41), O = require('../retort/pressureOutcomes');
  const rec = { subject: { id: 'sit-test' }, target: direct }, c = { obstacle: 'The crossing is flooded.', lead: 'The crossing keeper posted a warning.' };
  const a = O.obstacle(w.data.db, rec, c, w.state), b = O.obstacle(w.data.db, rec, c, w.state);
  assert.equal(a.alternative, true); assert.equal(b.applied, true);
  assert.equal(w.data.db[direct].inscriptions.filter(i => i.id === 'district:pressure:sit-test:notice').length, 1, 'applied once');
});

test('a companion with a stake in the community reacts to the decision', async () => {
  const { w, caps } = await authored(['solarpunk'], 41, 133); // same mechanics as the solarpunk matrix row (13), a different objective
  const text = w.state.getUpdatedGameConsole;
  const sheet = require('../retort/initialGameState').formatStartingCharacterSheet({ Name: 'Rook', Sex: 'Female', Race: 'Human', Class: 'Cleric', Level: 2, AC: 10, HP: 12, MaxHP: 20 }, 6, 'npc');
  w.state.getUpdatedGameConsole = () => text() + '\nNPCs in Party:\n' + sheet + '\nMonsters in Room: None\n';
  w.reg().companionThreads = [{ id: 'basin-vow', communityId: 'c1', companion: 'Rook', stake: 'My brother keeps the basin gate.' }];
  w.go(home); scene(w);
  await intervene(w, 'early'); earnDecision(w); w.go(home); w.near('district board');
  const msg = w.act('support ' + caps.desks[0]);
  assert.ok(msg.includes('Rook: ' + sit(w).plan.companionReaction), msg);
  const fact = w.reg().ledger.facts.find(f => f.id === sit(w).state.receipts.companion);
  assert.ok(fact && fact.actors.includes('Rook') && fact.text === sit(w).plan.companionReaction, 'the reaction is a receipt');
});
