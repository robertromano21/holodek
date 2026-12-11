'use strict';
// These suites test their own feature with the newer district features at their former off default (they are on by default in play).
for (const f of ["DISTRICT_RIVAL", "PRESSURE_CONSTRAINTS", "NPC_MEMORY", "DISTRICT_SITUATIONS"]) if (process.env['HOLODEK_' + f] === undefined) process.env['HOLODEK_' + f] = '0';
const test = require('node:test'), assert = require('node:assert/strict');
process.env.HOLODEK_DISTRICT_PRESSURE = '1';
process.env.HOLODEK_DISTRICT_AGENDA = '1';
process.env.HOLODEK_DISTRICT_COMPACTS = '1';
process.env.HOLODEK_GENRE_EXPANSION = '1';
const Agenda = require('../retort/districtAgenda'), D = require('../retort/districtPressure'), F = require('../retort/livingRegionFixture');
const Journal = require('../retort/adventureJournal'), Ledger = require('../retort/livingRegionLedger'), Hazards = require('../retort/roomHazards');
const LegacyPlans = require('./fixtures/legacy-district-plans.cjs'), { PALETTES } = require('../retort/genreStoryPalette'), Art = require('../assets/districtAgendaArt');
const Flags = require('../retort/worldFlags');
const { campaign: rawCampaign, correctControls, home, direct, archive } = require('./fixtures/district-campaign.cjs');
// The retired presets stand in for what the model writes. A fresh world gets one attached the way the host would after authoring.
const Legacy = require('./fixtures/legacy-agenda-presets.cjs'), Presets = Legacy.PRESETS;
function campaign(genres, seed, snapshot, { fiction = true } = {}) {
  const w = rawCampaign(genres, seed, snapshot);
  const b = D.binding(w.reg());
  if (fiction && !snapshot && b && Agenda.enabled() && !Agenda.fictionOf(b)) {
    Agenda.setFiction(b, Legacy.fiction(b.p.genre));
    if (w.data.floors[home]) Agenda.applyScene(w.data.floors[home], home, b);
    for (const k of [home, direct, archive]) if (w.data.floors[k]) D.applyScene(w.data.floors[k], k, w.reg());
    Agenda.sync(w.data.db, b, w.state);
  }
  return w;
}

const activity = (w, name) => w.data.db[home].inhabitants.actors[name].activity;
// The clock lamps were removed: the countdown lives only in the journal. This lists any lamp fixture still in the home room.
const lamps = w => [0, 1, 2, 3, 4].map(i => F.read(w.data.floors[home], 'district-clock-' + i)?.state).filter(Boolean);
const cue = w => F.read(w.data.floors[home], 'district-pressure');
const shapeOf = (w, id) => w.data.floors[home].tiles[F.read(w.data.floors[home], id).tile].spriteSpec.voxelShape;
const notices = w => w.data.floors[home].questWritings.filter(x => x.name === 'agenda notice');
const pressure = w => Journal.project(w.state).pressure;
const reload = (w, genres, seed) => campaign(genres, seed, w.snapshot());

test('every genre kit has a graphic profile with no fiction in it, and its cues resolve to that kit', () => {
  assert.equal(Flags.DEFAULTS.DISTRICT_AGENDA, true);
  assert.deepEqual(Object.keys(Agenda.PROFILES).sort(), [...Object.keys(PALETTES), 'children-of-the-grave'].sort());
  for (const [genre, p] of Object.entries(Agenda.PROFILES)) {
    // The proof is the authored plan's (an engine enum chosen per district), never a per-genre table.
    assert.equal(p.proof, undefined, genre);
    assert.equal(p.artGenre, genre === 'children-of-the-grave' ? 'dark-fantasy' : genre);
    assert.ok(Agenda.PRESSURES.includes(p.pressure), genre);
    assert.ok(Art.ICONS[p.icon], genre);
    const plan = LegacyPlans.plan(genre);
    assert.ok(Agenda.DECISIVE[plan.proof](plan).evidence.length, genre);
    for (const role of [p.cue.role, 'noticeboard']) assert.ok(Agenda.kitShape(p.artGenre, role), genre + ' ' + role);
    // No situation, rival, agenda, witness, scarcity or clock wording lives in runtime code any more.
    assert.deepEqual(Object.keys(p).sort(), ['artGenre', 'cue', 'genre', 'icon', 'pressure'], genre);
    assert.deepEqual(Object.keys(p.cue), ['role'], genre);
    assert.ok(Presets[genre].agenda.pressing && Presets[genre].rival, genre + ' fixture presets cover every genre');
  }
});

test('Noir: act early vs detour from one pre-decision save; cue, clock, activity and outcome survive reload', () => {
  const start = campaign(['noir'], 41);
  assert.equal(cue(start).state, 'degraded'); assert.equal(cue(start).mark, true);
  assert.equal(shapeOf(start, 'district-pressure'), 'f_noir_barrier');
  assert.deepEqual(lamps(start), []);
  const warning = start.go(home);
  assert.match(warning, /If the district is left to drift/); assert.doesNotMatch(warning, /\b\d+ (?:committed|crossings)/); assert.ok(warning.includes(Presets.noir.agenda.brewing)); assert.match(warning, /Claims alone do not count/);
  assert.equal(pressure(start).stage, 'warned'); assert.equal(pressure(start).clock.spent, 0);
  const checkpoint = start.snapshot();

  const fast = campaign(['noir'], 41, checkpoint);
  fast.near('district board');
  const before = fast.snapshot();
  assert.equal(fast.act('I already have the dispatch tally and the witness statement'), undefined);
  assert.equal(fast.snapshot(), before);
  assert.match(fast.act('send the evidence to night shelter'), /Bring both/);
  fast.data.x = 4; fast.data.y = 4;
  assert.match(fast.act('ask Vale Finch about the missed dispatch'), /I saw/);
  const trail = fast.go(direct);
  assert.match(trail, new RegExp(Presets.noir.agenda.pressing.slice(0, 20))); assert.doesNotMatch(trail, /\d+ of \d+|crossings spent|clock/i);
  const h = fast.data.floors[direct].roomHazards.hazards[0], cell = h.keys[0].split(',').map(Number);
  const hp = Hazards.planEnter(fast.data.floors[direct], h.id, 'Rin', { x: cell[0] + .5, y: cell[1] + .5 });
  Hazards.outcome(fast.data.floors[direct], hp, true);
  assert.match(D.crossing(fast.state, direct, h, 'enter', 'Rin', true), /corroborates/);
  fast.go(home);
  assert.deepEqual(lamps(fast), []);
  assert.equal(activity(fast, 'Vale Finch'), Presets.noir.witness.last);
  assert.equal(pressure(fast).stage, 'last');
  fast.near('district board');
  assert.match(fast.act('send the evidence to night shelter'), /received priority/);
  const early = reload(fast, ['noir'], 41);
  assert.equal(cue(early).state, 'restored'); assert.equal(cue(early).mark, undefined);
  assert.equal(F.read(early.data.floors[home], 'district-agenda').state, 'damaged');
  assert.deepEqual(lamps(early), []);
  assert.match(activity(early, 'Vale Finch'), /running the night shelter/);
  assert.match(activity(early, 'Ada Bell'), /remembers the party chose the night shelter/);
  assert.equal(pressure(early).stage, 'resolved'); assert.match(pressure(early).outcome, /night shelter received priority/);
  assert.ok(notices(early).length >= 3);
  assert.ok(Ledger.verify(early.reg().ledger).ok);

  const late = campaign(['noir'], 41, checkpoint);
  late.go(direct); late.go(archive);
  late.near('dispatch tally'); late.act('check the dispatch tally');
  late.near('signed shift copy'); late.act('read signed shift copy');
  late.near('route cost notice'); assert.match(late.act('read route cost notice'), /Archive route: safe/);
  assert.match(late.go(direct), /interview window has closed[\s\S]*got to the shift witness first/);
  assert.equal(cue(late).state, 'damaged'); assert.ok(cue(late).rubble);
  assert.deepEqual(lamps(late), []);
  assert.equal(activity(late, 'Vale Finch'), Presets.noir.witness.missed);
  assert.equal(pressure(late).stage, 'missed'); assert.match(pressure(late).outcome, /A lead remains at 0,1,0/);
  late.go(home);
  assert.match(late.act('ask Vale Finch about the missed dispatch'), /account is closed/);
  late.near('district board');
  assert.match(late.act('report the dispatch to dispatch office'), /received priority/);
  const recovered = reload(late, ['noir'], 41);
  assert.equal(pressure(recovered).stage, 'recovered'); assert.equal(cue(recovered).state, 'restored');
  assert.match(activity(recovered, 'Vale Finch'), /remembers the party chose the dispatch office/);
  // The detour cost one more clock segment than acting early.
  assert.equal(recovered.reg().district.trips - early.reg().district.trips, 1);
});

test('Solarpunk: kit cue, early and late restoration, and the chosen service survive reload', () => {
  const start = campaign(['solarpunk'], 74);
  assert.equal(shapeOf(start, 'district-pressure'), 'f_solarpunk_basin');
  assert.ok(start.go(home).includes(Presets.solarpunk.agenda.brewing));
  const checkpoint = start.snapshot();
  for (const late of [false, true]) {
    const w = campaign(['solarpunk'], 74, checkpoint);
    w.near('district board'); assert.match(w.act('divert water to cooling shelter'), /Work the installed control/);
    w.go(direct); if (late) { w.go(archive); w.go(direct); }
    correctControls(w); w.go(home);
    if (late) {
      assert.equal(cue(w).state, 'damaged'); assert.equal(activity(w, 'Sola Reed'), Presets.solarpunk.witness.missed);
      w.near('district board'); assert.match(w.act('route water to growers exchange'), /reserve is empty/);
      w.go(direct); w.go(archive); w.near('distribution schedule'); w.act('read distribution schedule'); w.go(direct); w.go(home);
    } else assert.equal(cue(w).state, 'degraded');
    w.near('district board');
    assert.match(w.act('divert water to ' + (late ? 'growers exchange' : 'cooling shelter')), /received priority/);
    const r = reload(w, ['solarpunk'], 74);
    assert.equal(cue(r).state, 'restored');
    assert.equal(pressure(r).stage, late ? 'recovered' : 'resolved');
    assert.match(activity(r, late ? 'Dara Lake' : 'Sola Reed'), /running the/);
  }
});

test('downtime spends the clock at the board only, records the cost and cannot continue past the deadline', () => {
  const w = campaign(['noir'], 41);
  const fresh = w.snapshot();
  assert.match(w.act('spend downtime'), /district board in Upper Basin/);
  assert.equal(w.snapshot(), fresh);
  w.go(home);
  w.data.x = 28; w.data.y = 28;
  const far = w.snapshot();
  assert.match(w.act('spend downtime'), /Move closer|within reach|closer|reach/i);
  assert.equal(w.snapshot(), far);
  w.near('district board');
  assert.match(w.act('spend downtime'), /hours pass at the board/);
  assert.equal(w.reg().district.trips, 1); assert.equal(w.reg().district.agenda.downtime, 1);
  assert.deepEqual(lamps(w), []);
  const fact = w.reg().ledger.facts.find(f => f.id === w.reg().district.facts['trip-1']);
  assert.equal(fact.evidence[0].cause, 'downtime');
  const said = w.act('check the clock');
  assert.match(said, /Time is slipping away/); assert.doesNotMatch(said, /\d|lamp/i);
  w.act('spend downtime'); w.act('spend downtime');
  assert.equal(pressure(w).stage, 'missed'); assert.equal(pressure(w).downtime, 3);
  const done = w.snapshot();
  assert.match(w.act('spend downtime'), /moment has passed/); assert.equal(w.snapshot(), done);
  w.go(direct);
  assert.match(w.act('spend downtime'), /district board in/);
});

test('helpers cannot publish or edit agenda fixtures and signs', () => {
  const w = campaign(['noir'], 41); w.go(home);
  const prior = w.data.floors[home], same = structuredClone(prior);
  assert.equal(D.validHelperGeometry(prior, same), true);
  const forged = structuredClone(prior);
  forged.sceneStructures.find(s => s.id === 'living-fixture:district-pressure').state = 'restored';
  assert.equal(D.validHelperGeometry(prior, forged), false);
  const forgedSign = structuredClone(prior);
  forgedSign.questWritings.find(x => x.name === 'agenda notice').inscription.chapters[0].text = 'The fixer gave up.';
  assert.equal(D.validHelperGeometry(prior, forgedSign), false);
});

test('flag off: no agenda geometry, text, journal gauge or commands; old saves load and gain the layer when enabled', () => {
  process.env.HOLODEK_DISTRICT_AGENDA = '0';
  try {
    const w = campaign(['noir'], 41);
    assert.equal(cue(w), null); assert.equal(notices(w).length, 0);
    const warning = w.go(home);
    assert.doesNotMatch(warning, /Pressure:/);
    assert.equal(pressure(w), undefined);
    w.near('district board');
    assert.equal(w.act('spend downtime'), undefined);
    assert.equal(w.reg().district.agenda, undefined);
    var old = w.snapshot();
  } finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; }
  const loaded = campaign(['noir'], 41, old);
  assert.equal(pressure(loaded).stage, 'warned');
  loaded.go(direct);
  assert.equal(cue(loaded).state, 'degraded');
  assert.deepEqual(lamps(loaded), []);
});

for (const [index, genre] of Object.keys(LegacyPlans.COMPACTS).entries()) {
  test(genre + ' smoke: authored pressure, kit cue, clock and journal gauge', () => {
    const p = Agenda.PROFILES[genre], w = campaign([genre], 41 + index);
    assert.equal(shapeOf(w, 'district-pressure'), Agenda.kitShape(p.artGenre, p.cue.role));
    assert.equal(F.read(w.data.floors[home], 'district-clock-0'), null);
    assert.ok(w.go(home).includes(Presets[genre].agenda.brewing), genre + ' the first arrival shows the model-written opening line');
    const j = pressure(w);
    assert.equal(j.genre, genre); assert.equal(j.icon, p.icon); assert.equal(j.clock.limit, 3);
    assert.doesNotMatch(w.act('check the clock'), /\d/);
    w.go(direct);
    assert.equal(pressure(w).clock.spent, 1);
    assert.equal(activity(w, w.people[0]), Presets[genre].witness.pressing);
  });
}

test('journal art uses only the 16 retro colours and renders every icon', () => {
  const allowed = new Set(Art.PALETTE.map(c => 'rgb(' + c.join(',') + ')')), used = new Set();
  const ctx = { set fillStyle(v) { used.add(v); }, fillRect() {} };
  for (const icon of Object.keys(Art.ICONS)) for (const stage of ['pressing', 'resolved'])
    Art.drawBadge(ctx, { icon, stage, pressure: 'drain', clock: { limit: 4, spent: 2 } }, 2);
  assert.equal(Art.PALETTE.length, 16);
  for (const c of used) assert.ok(allowed.has(c), c);
});

test('resident-plan completion and the live room population keep the district activity', () => {
  const w = campaign(['noir'], 41);
  const live = structuredClone(w.data.db[home].inhabitants);
  w.state.getRoomPopulation = key => key === home ? live : null;
  let published = 0; w.state.setRoomPopulation = () => { published++; };
  const row = w.data.db[home].inhabitants.actors['Vale Finch'];
  row.residentPlan = { status: 'active', activity: 'carrying crates to the dock', baseActivity: 'studying the ruins' };
  row.activity = 'carrying crates to the dock';
  live.actors['Vale Finch'].activity = 'studying the ruins';
  w.go(home); w.go(direct); w.go(home);
  const district = Presets.noir.witness.last;
  assert.equal(row.activity, 'carrying crates to the dock', 'an active plan keeps its visible activity');
  assert.equal(row.residentPlan.baseActivity, district);
  row.activity = row.residentPlan.baseActivity; row.residentPlan.status = 'completed'; // residentPlans completion path
  assert.equal(row.activity, district);
  assert.equal(live.actors['Vale Finch'].activity, district);
  assert.ok(published > 0);
});

test('the rival notice board uses each kit\'s own pieces, there are no clock lamps, and the portrait parts exist in the scene vocabulary', () => {
  const K = require('../assets/genreKits'), vocab = require('../assets/sceneAssembly').vocabulary();
  const part = id => { const [kind, variant] = id.split(':'); return !!vocab.kinds[kind]?.variants.includes(variant); };
  const notices = new Set();
  for (const [genre, p] of Object.entries(Agenda.PROFILES)) {
    const board = Agenda.piece(p.artGenre), sig = Agenda.SIGNATURE[p.artGenre];
    assert.ok(sig, genre); assert.ok(K.OWNER[board]?.includes(p.artGenre), genre + ' ' + board);
    if (sig.board && K.OWNER[sig.board]?.includes(p.artGenre)) assert.equal(board, sig.board, genre);
    const parts = Agenda.artParts(p);
    assert.deepEqual(Object.keys(parts).sort(), ['cue', 'notice'], genre + ' no lamp part');
    for (const id of [parts.cue, parts.notice]) assert.ok(part(id), genre + ' ' + id);
    notices.add(board);
  }
  assert.equal(Agenda.piece('cosmic-horror'), 'g_eldritch_obelisk');
  assert.equal(Agenda.piece('western'), 'f_western_noticeboard');
  assert.ok(notices.size >= 15, 'genres do not share one notice board');
  const w = campaign(['noir'], 41); w.go(home);
  assert.deepEqual(lamps(w), []);
  assert.deepEqual(Agenda.fixtures(w.reg().district ? require('../retort/districtPressure').binding(w.reg()) : null).map(f => f.id), ['district-pressure', 'district-agenda']);
});

test('old saves with clock lamp fixtures load with the lamps gone, in every genre kit', () => {
  const w = campaign(['noir'], 41); w.go(home);
  const floor = w.data.floors[home];
  // Put the retired lamps back the way an earlier build saved them.
  for (let i = 0; i < 3; i++) F.apply(floor, { id: 'district-clock-' + i, genre: 'noir', name: 'a street lamp, lit', form: 'frame', kitShape: 'g_street_lamp', state: 'restored' });
  assert.equal(lamps(w).length >= 1, true, 'the legacy lamps are present before load');
  const b = D.binding(w.reg());
  assert.equal(Agenda.applyScene(floor, home, b), true);
  assert.deepEqual(lamps(w), []);
  assert.equal(F.read(floor, 'district-pressure').state, 'degraded');
  assert.equal(Agenda.applyScene(floor, home, b), false, 'idempotent once the lamps are gone');
});

test('the room portrait brief carries the situation\'s own object and notice board, no lamps, no counts, only at the home room and only with the flag', () => {
  const Portrait = require('../assets/portraitScene'), Room = require('../retort/roomIllustration');
  const w = campaign(['noir'], 41); w.go(home);
  let cue = Agenda.artCue(w.data.db, home);
  assert.deepEqual([cue.name, cue.state, cue.part], ['Shuttered dispatch window', 'cracked', 'gatehouse:iron_gates']);
  assert.equal(cue.notice.part, 'sign:billboard'); assert.equal(cue.lamps, undefined);
  assert.equal(Agenda.artCue(w.data.db, direct), null);
  const order = Portrait.workOrder('thumbnails', { name: 'Upper Basin', description: 'A square with a lamp post.', districtCue: cue });
  assert.match(order, /District trouble: draw the Shuttered dispatch window with gatehouse:iron_gates in the cracked state, and the .*notice with sign:billboard/);
  assert.doesNotMatch(order + Agenda.artBrief(cue), /shift lamps|\d+ lit|stage \w+\)|\d of \d/i);
  w.data.db[home].description = 'A wet square under the dispatch office.'; w.data.db[direct].description = 'A narrow crossing over a dark drop.';
  const state = { ...w.state, getLastCoords: () => ({ x: 0, y: 3, z: 0 }), getUpdatedGameConsole: () => 'Room Description: A wet square under the dispatch office.' };
  assert.equal(Room.context(state, home).districtCue.name, 'Shuttered dispatch window');
  assert.equal(Room.context(state, direct).districtCue, undefined);
  for (const k of [direct, home, direct]) w.go(k);
  cue = Agenda.artCue(w.data.db, home);
  assert.equal(cue.state, 'broken');
  process.env.HOLODEK_DISTRICT_AGENDA = '0';
  try { assert.equal(Room.context(state, home).districtCue, undefined); assert.equal(Agenda.artCue(w.data.db, home), null); }
  finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; }
});

test('no HUD gauge: the module and its mount are gone, and the journal is the only place the count appears', () => {
  const fs = require('node:fs'), path = require('node:path');
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'assets', 'districtAgendaHud.js')), false);
  for (const file of ['assets/adventureJournalUi.js', 'assets/worldInteractionUi.js', 'assets/portraitScene.js', 'retort/districtAgenda.js', 'retort/districtPressure.js'])
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), /districtAgendaHud|DistrictAgendaHud|loadHud/, file);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'worldInteractionUi.js'), 'utf8');
  assert.doesNotMatch(ui, /segment of the district clock|district clock|deadline has passed|building/);
});

const withFlags = (flags, fn) => {
  const prior = Object.fromEntries(flags.map(f => [f, process.env['HOLODEK_' + f]]));
  for (const f of flags) process.env['HOLODEK_' + f] = '1';
  try { return fn(); } finally { for (const f of flags) if (prior[f] === undefined) delete process.env['HOLODEK_' + f]; else process.env['HOLODEK_' + f] = prior[f]; }
};
const Rival = require('../retort/districtRival'), Npc = require('../retort/npcMemory');
const rivalSign = (w, key) => (w.data.floors[key].questWritings || []).find(x => x.name === 'rival sign');
function noirEarly(w) {
  w.go(home); w.data.x = 4; w.data.y = 4;
  w.act('ask Vale Finch about the missed dispatch');
  w.go(direct);
  const h = w.data.floors[direct].roomHazards.hazards[0], cell = h.keys[0].split(',').map(Number);
  Hazards.outcome(w.data.floors[direct], Hazards.planEnter(w.data.floors[direct], h.id, 'Rin', { x: cell[0] + .5, y: cell[1] + .5 }), true);
  D.crossing(w.state, direct, h, 'enter', 'Rin', true);
  w.go(home); w.near('district board');
  return w.act('send the evidence to night shelter');
}

test('offscreen rival: moves only on committed clock segments, leaves persistent signs, deterministic and saved', () => withFlags(['DISTRICT_RIVAL'], () => {
  const w = campaign(['noir'], 41);
  w.go(home);
  assert.equal(w.reg().district.rival, undefined, 'the warning is not a clock segment');
  const checkpoint = w.snapshot();
  w.near('district board'); assert.equal(w.act('I bribe the route fixer to leave town'), undefined);
  assert.equal(w.reg().district.rival, undefined, 'free text does not move the rival');
  assert.match(w.go(direct), /route fixer is rumoured to be moving through the archive road/i);
  assert.deepEqual([w.reg().district.rival.at, w.reg().district.rival.step], [archive, 1]);
  assert.match(rivalSign(w, archive).inscription.chapters[0].text, /The route fixer has passed through here: fresh chalk/);
  w.go(home); w.near('district board');
  assert.match(w.act('spend downtime'), /route fixer has been at the district board/i);
  assert.equal(w.reg().district.rival.trail[direct].cause, 'crossing');
  assert.equal(w.reg().district.rival.trail[home].cause, 'downtime');
  assert.ok(rivalSign(w, direct) && rivalSign(w, home));
  // Same events from the same save: same rival, on any host.
  const twin = campaign(['noir'], 41, checkpoint);
  twin.go(direct); twin.go(home); twin.near('district board'); twin.act('spend downtime');
  assert.deepEqual(twin.reg().district.rival, w.reg().district.rival);
  const back = reload(w, ['noir'], 41);
  assert.deepEqual(back.reg().district.rival, w.reg().district.rival);
  assert.equal(pressure(back).rivalAt.at, home); assert.deepEqual(pressure(back).rivalAt.rooms.sort(), [archive, direct, home].sort());
}));

test('rival off: no rival record and no rival signs', () => {
  const w = campaign(['noir'], 41); w.go(home); w.go(direct);
  assert.equal(w.reg().district.rival, undefined); assert.equal(rivalSign(w, archive), undefined);
  assert.equal(pressure(w).rivalAt, undefined);
});

test('NPC memory: committed district choices change recollections and prices; off leaves both unchanged', () => {
  const Dialogue = require('../retort/dialogueMemory');
  const off = campaign(['noir'], 41); assert.match(noirEarly(off), /received priority/);
  const run = off.reg().runId;
  assert.equal(Npc.price(off.data.db, run, 'Ada Bell', 100), 100); assert.equal(off.data.db['0,0,0'].npcMemory, undefined);
  withFlags(['NPC_MEMORY'], () => {
    const w = campaign(['noir'], 41);
    w.go(home); assert.equal(w.data.db['0,0,0'].npcMemory, undefined, 'no record before a committed choice');
    w.near('district board'); w.act('I promised Ada Bell the dispatch office gets priority');
    assert.equal(w.data.db['0,0,0'].npcMemory, undefined, 'free text writes nothing');
    assert.match(noirEarly(campaign(['noir'], 41, w.snapshot())), /received priority/);
    const r = campaign(['noir'], 41); noirEarly(r);
    const db = r.data.db;
    assert.equal(Npc.attitude(db, run, 'Vale Finch'), 1); assert.equal(Npc.attitude(db, run, 'Ada Bell'), -1);
    assert.deepEqual([Npc.price(db, run, 'Vale Finch', 100), Npc.price(db, run, 'Ada Bell', 100)], [90, 110]);
    assert.deepEqual([Npc.sale(db, run, 'Vale Finch', 50), Npc.sale(db, run, 'Ada Bell', 50)], [55, 45]);
    assert.equal(Npc.fromDistrict(db, D.binding(db['0,0,0'].livingRegion)), false, 'idempotent');
    const back = reload(r, ['noir'], 41);
    assert.equal(Npc.attitude(back.data.db, run, 'Ada Bell'), -1, 'survives reload');
    const state = { getDialogueMemory: () => ({ characters: {}, recent: [] }), getRoomNameDatabase: () => JSON.stringify(back.data.db), getDungeonRunId: () => run };
    const ctx = Dialogue.memoryContext(state, ['Ada Bell', 'Vale Finch'], back.data.db[home].inhabitants, 4000);
    const ada = ctx.find(x => x.name === 'Ada Bell').recollection.choices;
    assert.equal(ada.attitude, 'resentful'); assert.match(ada.remembers[0], /passed over the dispatch office for the night shelter/);
    assert.equal(ctx.find(x => x.name === 'Vale Finch').recollection.choices.attitude, 'grateful');
    assert.equal(Npc.attitude(back.data.db, 'another-run', 'Ada Bell'), 0, 'another game does not inherit the memory');
  });
  const state = { getDialogueMemory: () => ({ characters: {}, recent: [] }), getRoomNameDatabase: () => JSON.stringify(off.data.db), getDungeonRunId: () => run };
  assert.deepEqual(Dialogue.memoryContext(state, ['Ada Bell'], off.data.db[home].inhabitants, 4000), []);
});

test('a just-entered room with an unsynced party position answers the clock and asks to step up, not narration', () => {
  const w = campaign(['noir'], 41); w.go(home);
  const real = w.state.getCombatCharactersString;
  w.state.getCombatCharactersString = () => JSON.stringify(JSON.parse(real()).map(a => a.type === 'pc' ? { ...a, mazeRoomKey: direct } : a));
  const before = w.snapshot();
  { const said = w.act('check the district clock'); assert.match(said, /There is time yet/); assert.doesNotMatch(said, /\d|lamp/i); }
  assert.match(w.act('spend downtime'), /Step up to the district record/);
  assert.equal(w.snapshot(), before);
  process.env.HOLODEK_DISTRICT_AGENDA = '0';
  try { assert.equal(w.act('check the district board'), undefined, 'agenda off keeps the old fall-through'); }
  finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; }
});

const Scarce = require('../retort/districtScarcity');
const water = { name: 'Canteen of water', consumable_kind: 'healing' }, permit = { name: 'Transit scroll' }, rope = { name: 'Rope', type: 'gear' };
test('paid lodging is downtime: one clock segment, recorded with its cause; never past the deadline; off does nothing', () => withFlags(['DISTRICT_RIVAL'], () => {
  const w = campaign(['noir'], 41);
  assert.equal(D.lodging(w.state, w.data.db, home, ['Rook']), '', 'nothing before the shift opens');
  w.go(home);
  const night = D.lodging(w.state, w.data.db, home, ['Rook']);
  assert.match(night, /The night passes while you rest\./);
  assert.equal(w.reg().district.trips, 1); assert.equal(w.reg().district.agenda.downtime, 1);
  const rival = w.reg().district.rival; assert.equal(rival.trail[rival.at].cause, 'lodging', 'the rival moves offscreen while the party sleeps');
  assert.match(JSON.stringify(w.reg().ledger), /"cause":"lodging"/, 'the ledger records the cause');
  for (let i = 0; i < 6; i++) D.lodging(w.state, w.data.db, home, ['Rook']);
  assert.equal(w.reg().district.trips, 3, 'stops at the deadline'); assert.equal(D.lodging(w.state, w.data.db, home, ['Rook']), '');
  const back = reload(w, ['noir'], 41); assert.equal(back.reg().district.trips, 3);
  process.env.HOLODEK_DISTRICT_AGENDA = '0';
  try { const o = campaign(['noir'], 41); o.go(home); assert.equal(D.lodging(o.state, o.data.db, home, ['Rook']), ''); assert.equal(o.reg().district.trips, 0); }
  finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; }
}));

test('genre scarcity: the drained good costs more at the anchor room while pressing or missed, and recovers when settled', () => {
  const w = campaign(['solarpunk'], 41);
  w.go(home);
  assert.equal(Scarce.price(w.data.db, home, water, 100), 100, 'warned: baseline');
  w.go(direct); w.go(home);
  const s = Scarce.read(w.data.db, home);
  assert.equal(s.goods, 'potion'); assert.equal(s.stage, 'last');
  assert.deepEqual([Scarce.price(w.data.db, home, water, 100), Scarce.sale(w.data.db, home, water, 50)], [125, 63]);
  assert.equal(Scarce.price(w.data.db, home, rope, 100), 100, 'other goods unaffected');
  assert.equal(Scarce.price(w.data.db, direct, water, 100), 100, 'only at the anchor room');
  assert.match(Scarce.note(w.data.db, home), /canopy reserve water is short here, and the shopkeeper is asking more for potions/i); assert.doesNotMatch(Scarce.note(w.data.db, home), /\d/);
  const n = campaign(['noir'], 41); n.go(home); n.go(direct);
  assert.equal(Scarce.read(n.data.db, home).goods, 'scroll', 'noir: records and permits');
  assert.equal(Scarce.price(n.data.db, home, permit, 100), 125);
  for (const k in Agenda.PROFILES) assert.ok(Scarce.GOODS[Agenda.PROFILES[k].pressure], k + ' scarcity maps to a market good');
  process.env.HOLODEK_DISTRICT_AGENDA = '0';
  try { assert.equal(Scarce.price(w.data.db, home, water, 100), 100); assert.equal(Scarce.note(w.data.db, home), ''); }
  finally { process.env.HOLODEK_DISTRICT_AGENDA = '1'; }
});
