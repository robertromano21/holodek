'use strict';
// District agenda (HOLODEK_DISTRICT_AGENDA=1, with HOLODEK_DISTRICT_PRESSURE=1; other genres also need
// HOLODEK_DISTRICT_COMPACTS=1). A genre-driven layer over the saved district pressure:
//  - a progress clock that lives only in the adventurers' journal (no lamps, no HUD; the world shows it through story),
//  - the situation's own object (a shutter, a basin, an altar) that strains, gives way or recovers as the story moves,
//  - a rival agenda that moves with the clock and leaves notices behind in the community room,
//  - resident activity that changes with the stage and remembers the decision,
//  - downtime at the district board, a named host event that spends one clock segment,
//  - a journal projection (stage, clock, scarcity, cost, outcome, icon) for the journal gauge. Counts live only there.
// Every value is derived from the existing district record (phase, trips, facts, first, both). The only saved
// additions are optional (district.agenda). Host main thread only: helpers never call these writers.
const Flags = require('./worldFlags');
const Fixture = require('./livingRegionFixture');

const enabled = () => Flags.on('DISTRICT_AGENDA') && Flags.on('DISTRICT_PRESSURE') && Flags.on('LIVING_REGION');
const ROLES = ['storage','workstation','seat','light','barrier','transport','device','display','sleeping','food','medical',
  'communication','research','craft','table','bookshelf','wardrobe','basin','altar','stage','noticeboard','tools','wares',
  'planter','vessel','instrument'];
const PRESSURES = ['departure','drain','decay','closure','drift','surge'];
const ICONS = ['eye','drop','candle','scroll','ward','hearth','cell','key','ration','gear','sun','crate','wave','star','book','bolt','bubble','moon','flask'];
const STAGES = ['brewing','warned','pressing','last','missed','resolved','recovered','settled'];
// What each engine proof type makes decisive, in the district's own authored names (districtPlan.js).
const DECISIVE = {
  dispatch: P => ({ levers:['an attributed account from the first resident'], evidence:[P.routeMark, P.testimony], tools:['crossing or disarming the marked hazard'] }),
  supply: P => ({ levers:['the part-holder\'s repair delivery'], evidence:[P.countersign + ' (after the moment has passed)'], tools:['installed district control','partial control setting (+1 clock segment)'] }),
  witness: P => ({ levers:['testimony from the first resident'], evidence:[P.record, P.testimony], tools:['reading records in person'] }),
  survey: P => ({ levers:['the second resident\'s independent observation'], evidence:[P.record, P.survey], tools:['crossing or disarming the marked hazard'] }),
  repair: P => ({ levers:['the first resident\'s repair delivery'], evidence:[P.record, P.countersign + ' for a control bypass'], tools:['repair delivery','installed control with ' + P.countersign] }),
  control: P => ({ levers:['the operator\'s certification'], evidence:[P.record, P.countersign + ' for a delivery'], tools:['installed district control','repair delivery with ' + P.countersign] }),
  vigil: P => ({ levers:['a pledge before the first crossing','testimony or the ' + P.testimony], evidence:[P.record], tools:['control or repair delivery'] })
};
// Graphic vocabulary per genre kit: which art kit draws the cue, which pressure
// type and pixel icon the journal shows, and which kit role the situation's own object takes. This is NOT fiction: there are no
// situations, names, agenda lines or rivals here. All of that text is written fresh by the model for each district (see
// districtFiction.js) and saved with it. The retired presets live only in tests/fixtures/legacy-agenda-presets.cjs.
const KIT = {
  "noir": { artGenre:'noir', pressure:'departure', icon:'eye', role:'barrier' },
  "solarpunk": { artGenre:'solarpunk', pressure:'drain', icon:'drop', role:'basin' },
  "children-of-the-grave": { artGenre:'dark-fantasy', pressure:'decay', icon:'candle', role:'altar' },
  "fantasy": { artGenre:'fantasy', pressure:'closure', icon:'scroll', role:'altar' },
  "dark-fantasy": { artGenre:'dark-fantasy', pressure:'decay', icon:'ward', role:'barrier' },
  "mythic": { artGenre:'mythic', pressure:'closure', icon:'hearth', role:'altar' },
  "sci-fi": { artGenre:'sci-fi', pressure:'drain', icon:'cell', role:'device' },
  "cyberpunk": { artGenre:'cyberpunk', pressure:'closure', icon:'key', role:'communication' },
  "post-apocalyptic": { artGenre:'post-apocalyptic', pressure:'drain', icon:'ration', role:'storage' },
  "steampunk": { artGenre:'steampunk', pressure:'drain', icon:'gear', role:'device' },
  "western": { artGenre:'western', pressure:'closure', icon:'sun', role:'barrier' },
  "modern": { artGenre:'modern', pressure:'drain', icon:'crate', role:'storage' },
  "nautical": { artGenre:'nautical', pressure:'drift', icon:'wave', role:'barrier' },
  "cosmic-horror": { artGenre:'cosmic-horror', pressure:'surge', icon:'star', role:'research' },
  "gothic-horror": { artGenre:'gothic-horror', pressure:'closure', icon:'book', role:'bookshelf' },
  "dieselpunk": { artGenre:'dieselpunk', pressure:'drain', icon:'bolt', role:'communication' },
  "underwater": { artGenre:'underwater', pressure:'drain', icon:'bubble', role:'device' },
  "prehistoric": { artGenre:'prehistoric', pressure:'closure', icon:'moon', role:'display' },
  "desert-fantasy": { artGenre:'desert-fantasy', pressure:'drain', icon:'flask', role:'basin' }
};
const PROFILES = Object.create(null);
for (const [genre, k] of Object.entries(KIT)) PROFILES[genre] = { genre, artGenre: k.artGenre, pressure: k.pressure, icon: k.icon, cue: { role: k.role } };

function kitShape(artGenre, role) {
  try { const shape = 'f_' + artGenre + '_' + role; return require('../assets/genreKits').OWNER[shape]?.includes(artGenre) ? shape : null; }
  catch { return null; }
}
// Genre pieces for the clock lamps and the rival's notice: a signature kit piece where the kit has one (else the kit's
// own light or noticeboard), plus the portrait-vocabulary parts the room art uses for the same objects.
const SIGNATURE = {
  noir:{ notice:'sign:billboard' },
  modern:{ notice:'sign:billboard' },
  cyberpunk:{ board:'g_neon_sign', notice:'sign:neon_sign' },
  'sci-fi':{ board:'g_console', notice:'sign:holo_sign' },
  steampunk:{ notice:'sign:hanging_sign' },
  dieselpunk:{ notice:'sign:billboard' },
  'post-apocalyptic':{ board:'g_wreck_panel', notice:'sign:signpost' },
  western:{ notice:'sign:signpost' },
  fantasy:{ board:'g_rune_stone', notice:'sign:hanging_sign' },
  'dark-fantasy':{ notice:'banner:tattered' },
  mythic:{ notice:'obelisk:glyphs' },
  'cosmic-horror':{ board:'g_eldritch_obelisk', notice:'obelisk:glyphs' },
  'gothic-horror':{ notice:'sign:hanging_sign' },
  nautical:{ notice:'sign:hanging_sign' },
  underwater:{ notice:'obelisk:rune_stone' },
  prehistoric:{ notice:'obelisk:monolith' },
  'desert-fantasy':{ notice:'banner:hanging' },
  solarpunk:{ notice:'sign:signpost' }
};
const CUE_ART = { storage:'furniture:crates', research:'furniture:workbench', display:'sign:signpost', device:'furniture:machinery',
  communication:'furniture:console', bookshelf:'furniture:bookshelf', basin:'lake:pool', barrier:'gatehouse:iron_gates', altar:'furniture:altar' };
const ART_STATE = { restored:'intact', degraded:'cracked', damaged:'broken' };
function piece(artGenre) {
  const sig = SIGNATURE[artGenre]?.board;
  try { if (sig && require('../assets/genreKits').OWNER[sig]?.includes(artGenre)) return sig; } catch {}
  return kitShape(artGenre, 'noticeboard');
}
function artParts(pr) {
  const sig = SIGNATURE[pr.artGenre] || {};
  return { cue: pr.cue.role === 'barrier' && pr.artGenre === 'western' ? 'gatehouse:ranch_gate' : CUE_ART[pr.cue.role], notice: sig.notice };
}
// The situation's own object as room data for the room portrait brief (host db only). Null when off, elsewhere or unbound.
function artCue(db, key) {
  if (!enabled()) return null;
  const b = require('./districtPressure').binding(db?.['0,0,0']?.livingRegion), pr = profileFor(b);
  if (!pr || key !== b.home) return null;
  const parts = artParts(pr), cue = fixtures(b)[0];
  return { name: say(b, 'cueName') || 'the ' + pr.cue.role, state: ART_STATE[cue.state], part: parts.cue,
    notice: { name: say(b, 'noticeName') || 'notice board', part: parts.notice, agenda: say(b, 'agenda', agendaKey(stage(b))) } };
}
function artBrief(cue) {
  if (!cue) return '';
  return `The district's trouble shows in this room: draw the ${cue.name} as ${cue.part} in a ${cue.state} state, and the ${cue.notice.name} as ${cue.notice.part}.`;
}
// The district's fiction is written fresh by the model for each district and saved at district.agenda.fiction (districtFiction.js).
// With none saved (an older save, or before authoring) the layer stays mechanical and silent: no preset text is ever substituted.
function fictionOf(b) { return b?.p?.agenda?.fiction || null; }
function say(b, ...path) { let o = fictionOf(b); for (const k of path) o = o?.[k]; return typeof o === 'string' ? o : ''; }
// Host call: attach validated, model-written fiction to the district. Idempotent per call; never overwrites with a failed validation.
function setFiction(b, fiction) {
  const issues = require('./districtFiction').check(fiction);
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  b.p.agenda ||= { seen: [], downtime: 0 };
  b.p.agenda.fiction = structuredClone(fiction);
  return true;
}
// The genre's art vocabulary plus the proof the district's authored plan runs on.
function profileFor(b) { const g = b?.p && b.plan && PROFILES[b.p.genre]; return g ? { ...g, proof: b.plan.proof } : null; }
function limitOf(b) { return 3 + (b.p.facts.primed || b.p.facts.pledge ? 1 : 0); }
function stage(b) {
  const p = b.p;
  if (p.both) return 'settled';
  if (p.first !== null && p.first !== undefined) return p.facts.missed ? 'recovered' : 'resolved';
  if (p.facts.missed) return 'missed';
  if (p.phase === 'waiting') return 'brewing';
  if (!p.trips) return 'warned';
  return p.trips === limitOf(b) - 1 ? 'last' : 'pressing';
}
const settled = s => s === 'resolved' || s === 'recovered' || s === 'settled';
const agendaKey = s => settled(s) ? 'resolved' : s === 'warned' ? 'brewing' : s;
function agendaLine(b, s) { return say(b, 'agenda', agendaKey(s)); }
function decisive(pr, b) { return DECISIVE[pr.proof](b.plan); }
// Appended to the existing warning. Story only: the count lives in the adventurers' journal.
function warning(b) {
  const pr = enabled() && profileFor(b);
  if (!pr) return '';
  const brewing = say(b, 'agenda', 'brewing'), lost = say(b, 'lost');
  // The rules of the board (not fiction): claims are not evidence, and idle time at the board is a choice with a cost.
  const rules = ' Claims alone do not count; only what you can show changes the outcome. You can spend downtime at the board, but time does not wait.';
  return `${brewing ? ` ${brewing}${lost ? ` If this drifts - through long errands, nights of rest or idle hours at the board - ${lost}.` : ''}` : ''}${rules}`;
}
// What the world shows when a committed step is spent. In fiction only; no counts.
function advance(b, count, limit, cause) {
  const pr = enabled() && profileFor(b);
  if (!pr) return '';
  const lead = cause === 'downtime' ? 'You let the hours pass at the board. ' : cause === 'lodging' ? 'The night passes while you rest. ' : '';
  const line = say(b, 'agenda', count === limit ? 'missed' : count === limit - 1 ? 'last' : 'pressing');
  return lead || line ? ` ${lead}${line}`.trimEnd() : '';
}
function sign(b, tag, name, text) {
  const id = 'district:' + b.p.runId + ':' + tag;
  // ambient: a posted sign the player can read, never announced like a quest writing.
  return { id, questStoryId: id, mechanismId: id, name, title: name, type: 'stone_tablet', kind: 'inscription', role: 'lore', ambient: true,
    motif: 'Eye', backstory: b.c.name, chapters: [{ title: name, text }] };
}
// Readable writings. Agenda notices are added once per stage reached and never removed, so the rival leaves a trail.
function signs(b, key) {
  const pr = enabled() && profileFor(b);
  if (!pr) return [];
  return [...stageSigns(b, key, pr), ...require('./districtRival').signs(b, key, sign)];
}
function stageSigns(b, key, pr) {
  if (key === b.home) {
    const keys = [];
    for (const s of ['brewing', ...(b.p.agenda?.seen || []), stage(b)]) if (STAGES.includes(s) && !keys.includes(agendaKey(s))) keys.push(agendaKey(s));
    return keys.reverse().filter(k => say(b, 'agenda', k)).map(k => sign(b, 'agenda-' + k, 'agenda notice', say(b, 'agenda', k)));
  }
  if (key === b.source) return [sign(b, 'route-safe', 'route cost notice', `Archive route: safe, but the long way round costs time the district cannot spare.`)];
  if (key === b.direct) return [sign(b, 'route-risk', 'route cost notice', `Direct route: the marked hazard here is quicker, and a failed approach can cost a lead. The archive route is safe but slower.`)];
  return [];
}
// Fixtures through the existing living-region fixture path (protected cells, reachability, save/load).
const CUE_FLAVOUR = { restored: 'standing sound', degraded: 'showing strain', damaged: 'given way' };
// The situation's own object and the rival's notice board. There are no clock lamps: the countdown lives in the journal.
function fixtures(b) {
  const pr = enabled() && profileFor(b);
  if (!pr) return [];
  const s = stage(b), genre = pr.artGenre, cueState = settled(s) ? 'restored' : s === 'missed' ? 'damaged' : 'degraded', noticeState = settled(s) ? 'damaged' : 'restored';
  return [{ id:'district-pressure', genre, name:`${say(b, 'cueName') || 'the ' + pr.cue.role}, ${CUE_FLAVOUR[cueState]}`, form:'frame', kitShape:kitShape(genre, pr.cue.role), state: cueState },
    { id:'district-agenda', genre, name:noticeState === 'restored' ? 'a notice board, freshly posted' : 'a notice board, torn down', form:'slab', kitShape:piece(genre), state: noticeState }];
}
const RETIRED_FIXTURES = ['district-clock-0', 'district-clock-1', 'district-clock-2', 'district-clock-3', 'district-clock-4'];
function applyScene(dungeon, key, b) {
  if (!enabled() || !profileFor(b) || key !== b.home) return false;
  let changed = false;
  // Saves made while the clock lamps existed: take them out of the saved room.
  for (const id of RETIRED_FIXTURES) if (Fixture.read(dungeon, id)) { Fixture.clear(dungeon, { id }); changed = true; }
  for (const f of fixtures(b)) {
    const now = Fixture.read(dungeon, f.id);
    if ((now?.state !== f.state || dungeon.sceneStructures?.find(x => x.id === 'living-fixture:' + f.id)?.name !== f.name) && Fixture.apply(dungeon, f).changed) changed = true;
  }
  return changed;
}
function remember(b) {
  if (!enabled() || !profileFor(b)) return;
  const s = stage(b);
  b.p.agenda ||= { seen: [], downtime: 0 };
  if (!b.p.agenda.seen.includes(s)) b.p.agenda.seen.push(s);
}
function activities(b) {
  const pr = profileFor(b), s = stage(b), out = {};
  if (!pr) return out;
  b.people.forEach((r, i) => {
    let text;
    if (settled(s)) text = b.p.both || b.p.first === i ? `running the ${b.labels[i]} with the new priority` :
      `remembers the party chose the ${b.labels[b.p.first]} over the ${b.labels[i]}`;
    else if (i === 0) text = say(b, 'witness', s === 'missed' ? 'missed' : s === 'last' ? 'last' : s === 'pressing' ? 'pressing' : 'worried');
    else text = s === 'missed' ? `turning people away from the ${b.labels[i]}` : s === 'last' ? `bracing for the worst at the ${b.labels[i]}` : `waiting on a decision for the ${b.labels[i]}`;
    if (text) out[r.name] = { residentId: r.id, text };
  });
  return out;
}
// Writes the resident activity into the community room's saved inhabitants and, when the host has it, the live
// room population the client reads (host only). A resident busy with an accepted plan keeps the plan's activity;
// the district text becomes the plan's base activity, so completing the plan restores it instead of a stale one.
function apply(row, a) {
  if (!row || row.livingRegion?.residentId !== a.residentId) return false;
  const plan = row.residentPlan;
  if (plan?.status === 'active') { if (plan.baseActivity === a.text) return false; plan.baseActivity = a.text; return true; }
  if (plan && plan.baseActivity !== a.text) plan.baseActivity = a.text;
  if (row.activity === a.text) return false;
  row.activity = a.text; return true;
}
function sync(db, b, state) {
  if (!enabled() || !profileFor(b)) return false;
  let changed = false, liveChanged = false;
  const live = state?.getRoomPopulation?.(b.home);
  for (const [name, a] of Object.entries(activities(b))) {
    if (apply(db?.[b.home]?.inhabitants?.actors?.[name], a)) changed = true;
    if (live && live !== db?.[b.home]?.inhabitants && apply(live.actors?.[name], a)) liveChanged = true;
  }
  if (liveChanged) state.setRoomPopulation?.(b.home, live);
  const remembered = require('./npcMemory').fromDistrict(db, b);
  return changed || liveChanged || remembered;
}
// Exact phrases only, so ordinary words like 'wait' or 'rest' stay with the story's own systems.
const downtimePattern = /^spend (?:some )?downtime$/;
const readPattern = /^(?:read|inspect|examine|check|consult) (?:the )?(?:agenda notice|route cost notice|pressure gauge|clock|district clock)$/;
function matches(input) { return enabled() && (downtimePattern.test(input) || readPattern.test(input)); }
const TIME_FEEL = { brewing: 'There is time yet, but not to waste.', warned: 'There is time yet, but not to waste.', pressing: 'Time is slipping away.',
  last: 'There is hardly any time left.', missed: '' };
// Read at the board. In fiction; the exact count is in the adventurers' journal.
function status(b) {
  const pr = profileFor(b), s = stage(b);
  return `${agendaLine(b, s)} ${settled(s) ? '' : TIME_FEEL[s] + ' '}The adventurers' journal keeps the full account.`.replace(/\s+/g, ' ').trim();
}
function project(region, b) {
  const pr = enabled() && b && profileFor(b);
  if (!pr) return null;
  const s = stage(b), limit = limitOf(b), spent = Math.min(b.p.trips || 0, limit), d = decisive(pr, b);
  const outcome = settled(s) ? (b.p.both ? `Both ${b.labels.join(' and ')} have service; the ${b.labels[b.p.first]} came first.` :
    `The ${b.labels[b.p.first]} received priority${s === 'recovered' ? ' after the first audience was lost' : ''}. The ${b.labels[1 - b.p.first]} remembers.`) :
    s === 'missed' ? `${say(b, 'lost') ? 'Missed: ' + say(b, 'lost') + '. ' : 'Missed. '}A lead remains at ${b.source}.` : null;
  return { genre: b.p.genre, icon: pr.icon, pressure: pr.pressure, issue: b.profile?.issue || say(b, 'scarcityName') || 'a district under pressure', community: b.c.name,
    stage: s, clock: { label: say(b, 'clockLabel') || 'time', spent, limit }, scarcity: { name: say(b, 'scarcityName'), unit: say(b, 'scarcityUnit'), remaining: limit - spent },
    rival: require('./districtRival').name(b), agenda: agendaLine(b, s), cost: { direct: 'risk the marked hazard', safe: 'extra crossings on the archive route', lost: say(b, 'lost') },
    decisive: d, downtime: b.p.agenda?.downtime || 0, outcome, cue: { name: say(b, 'cueName') || 'the ' + pr.cue.role, state: fixtures(b)[0].state },
    ...(require('./districtRival').project(b) ? { rivalAt: require('./districtRival').project(b) } : {}) };
}
module.exports = { enabled, say, setFiction, fictionOf, PROFILES, DECISIVE, ROLES, PRESSURES, ICONS, STAGES, SIGNATURE, CUE_ART, kitShape, piece, artParts, artCue, artBrief, stage, warning, advance, signs, fixtures,
  applyScene, remember, activities, sync, matches, downtimePattern, readPattern, status, project, limitOf, CUE_FLAVOUR, RETIRED_FIXTURES, settled, agendaKey };
