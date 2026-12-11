'use strict';

const Flags = require('./worldFlags');
const Ledger = require('./livingRegionLedger');
const Fixture = require('./livingRegionFixture');
const Writings = require('../assets/questWritings');
const Readers = require('./readableActions');
const I = require('../assets/dungeonInhabitants');
const Reach = require('./dungeonReach');
const Puzzles = require('../assets/physicalPuzzles');
const Venues = require('./cityVenueServices');

const SOURCE = 'engine-district-pressure-v1';
const Compacts = require('./districtCompacts');
const Agenda = require('./districtAgenda');
const Rival = require('./districtRival');
const Plan = require('./districtPlan');
const LIMIT = 3;
const limitFor = p => LIMIT + (p.facts.primed || p.facts.pledge ? 1 : 0);
// Settings the original district feature covers without DISTRICT_COMPACTS (eligibility only; the plan is model-authored).
const BASE_GENRES = ['noir', 'solarpunk'];
const enabled = () => Flags.on('DISTRICT_PRESSURE') && Flags.on('LIVING_REGION');
function genre(ctx) {
  const primary = ctx.homebrew && ctx.setting?.genres?.[0];
  if (!enabled()) return null;
  return BASE_GENRES.includes(primary) ? primary : Compacts.select(ctx);
}
const proofOf = b => b.plan.proof;
// No situation is supplied: the model invents the community's pressing trouble here, and the district plan
// (districtPlan.js) is authored from it afterwards. The engine's own route and objectives are unchanged.
function guidance(ctx) {
  if (!genre(ctx)) return '';
  return 'Ground a pressing local trouble of your own invention in the first community\'s terrain, shared landmark and two resident jobs. Give the first resident a personally witnessed account and the second an independent observation. Their goals and the damaged local landmark still obey the fixed plan.';
}
function create(region, ctx) {
  const kind = genre(ctx), community = region.communities[0];
  const operators = region.residents.filter(r => r.homeCommunityId === community?.id).slice(0, 2);
  if (!kind || operators.length !== 2) return;
  region.district = { source: SOURCE, runId: region.runId, genre: kind, communityId: community.id,
    operators: operators.map(r => r.id), goals: operators.map(r => r.goal.id), phase: 'waiting',
    trips: 0, revision: 0, facts: {}, first: null, plan: null, authoring: { status: 'pending', tries: 0 } };
}
// Host call: attach a validated, model-authored plan (districtPlan.js). Throws on an invalid plan; never substitutes one.
function install(region, plan, { origin = 'authored', proofs = null } = {}) {
  const p = region?.district;
  if (p?.source !== SOURCE) throw Error('This region has no district to plan.');
  const issues = Plan.check(plan, { proofs: proofs || (p.authoring?.proof ? [p.authoring.proof] : null), keep: p.authoring?.keep });
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  p.plan = { ...Plan.normalise(plan), origin };
  p.authoring = { ...(p.authoring || {}), status: 'authored', at: Date.now() };
  return p.plan;
}
// A district saved before plans were authored: harvest what its rooms already show, then queue authoring for the rest
// with those names held fixed. readRoom(key) returns the saved room geometry or null.
function migrate(region, readRoom) {
  const p = region?.district;
  if (p?.source !== SOURCE || p.plan || p.authoring) return false;
  const c = region.communities.find(c => c.id === p.communityId);
  const route = region.routes.find(r => r.communityId === c?.id && r.status !== 'abandoned' && r.anchor === c.anchor.key);
  const keys = [route?.anchor, ...p.operators.map(id => route?.footprint?.objectives?.[id]?.key)].filter(Boolean);
  const rooms = Object.fromEntries(keys.map(k => [k, readRoom(k)]).filter(([, d]) => d));
  const h = Plan.harvest(region, rooms), seen = Object.keys(h.shown).length > 0;
  p.authoring = { status: 'pending', tries: 0, legacy: true, ...(seen && h.proof ? { proof: h.proof } : {}), keep: seen ? h.keep : {}, shown: h.shown };
  return true;
}
function binding(region) {
  const p = region?.district;
  if (p?.source !== SOURCE || p.runId !== region.runId) return null;
  const plan = p.plan;
  if (!plan || (Compacts.isCompact(plan) && !Flags.on('DISTRICT_COMPACTS'))) return null;
  const profile = Compacts.isCompact(plan) ? plan : null;
  const c = region.communities.find(c => c.id === p.communityId);
  const route = region.routes.find(r => r.communityId === c?.id && r.status !== 'abandoned' && r.anchor === c.anchor.key);
  const people = p.operators.map(id => region.residents.find(r => r.id === id));
  if (!route?.footprint || people.some(r => !r)) return null;
  const source = route.footprint.objectives[people[0].id]?.key, direct = route.footprint.objectives[people[1].id]?.key;
  if (!source || !direct || source === direct) return null;
  return { p, c, people, route, home: route.anchor, source, direct, profile, plan, labels: plan.services, artGenre: Agenda.PROFILES[p.genre]?.artGenre || p.genre };
}
const coords = key => { const [x,y,z] = key.split(',').map(Number); return { x,y,z }; };
function sourceGoal(b, index) {
  const r = b.people[index];
  return [r.goal, ...(r.pastGoals || [])].find(g => g.id === b.p.goals[index]);
}
function warn(b) {
  const [a, d] = b.labels;
  const trail = (b.route.dirs || []).slice().reverse().map(dir => require('./livingRegionTopology').OPP[dir]);
  const directions = trail.length ? ` From the board, follow ${trail.join(', then ')} to the records. The direct stop is on that trail.` : '';
  if (b.profile) return b.c.name + ': ' + b.c.need + ' ' + Compacts.instruction(b) + directions;
  const P = b.plan, verb = P.actions?.[0] || 'support';
  return `${b.c.name}: ${b.c.need} ${Agenda.enabled() ? 'If the district is left to drift' : 'After ' + LIMIT + ' committed room crossings'}, ${P.lateEnd.replace(/[.!]+$/,'')}. ` +
    (proofOf(b) === 'dispatch' ? `Ask ${b.people[0].name} about ${P.issue} here. The marked hazard in ${b.direct} carries the ${P.routeMark}. The longer records trip to ${b.source} has the ${P.survey} and the ${P.testimony}.` :
      `Read the district board. Work the installed control in ${b.direct}, or complete ${b.people[0].name}'s delivery of ${sourceGoal(b,0)?.item}. A correct partial setting buys one extra crossing. The ${P.countersign} is posted at ${b.source}.`) +
    directions + ` At the district board, ${verb} ${a} or ${d}. The first desk offers lodging and the other handles local work.`;
}
function report(region, b, tag, text, key, turn, actors, evidence = {}) {
  if (b.p.facts[tag]) return false;
  const receipt = Ledger.append(region.ledger, { kind: 'discovery', writer: 'verified-record', key: 'district:' + tag,
    communityId: b.c.id, roomKey: key, turn, actors, text, evidence: [{ ...evidence, runId: region.runId, revision: b.p.revision + 1, witnesses: actors }] });
  if (!receipt) return false;
  b.p.facts[tag] = receipt.id;
  b.p.revision++;
  return true;
}
function sign(b, tag, name, text) {
  const id = 'district:' + b.p.runId + ':' + tag;
  return { id, questStoryId: id, mechanismId: id, name, title: name, type: 'stone_tablet', kind: 'inscription',
    role: 'lore', motif: proofOf(b) === 'dispatch' ? 'Eye' : 'Leaf', backstory: b.c.name,
    districtTargets:tag==='board'?b.labels:undefined, districtActions:tag==='board'?b.plan.actions:undefined,
    districtTopics:tag==='board'?Compacts.topics(b.plan):undefined, districtReads:tag==='board'?[...Compacts.reads(b.plan)]:undefined, chapters: [{title: name, text}] };
}
function signs(b, key) {
  if (key === b.home) {
    const records = [sign(b, 'board', 'district board', warn(b))];
    if (b.p.facts.missed) records.push(sign(b, 'closed', b.plan.closure, b.plan.closureText + ' ' + (proofOf(b) === 'dispatch' ? `Use the ${b.plan.testimony}.` : `Read the ${b.plan.countersign} before recommissioning a desk.`)));
    if (b.p.first !== null) records.push(sign(b, 'service', b.labels[b.p.first] + ' register', b.people[b.p.first].history));
    if (b.p.both) records.push(sign(b,'second-service',b.labels[1-b.p.first] + ' register',b.people[1-b.p.first].history));
    if (b.profile && b.p.facts.missed) records[1] = sign(b,'closed',b.plan.closure,b.plan.closureText+' Read the '+b.plan.countersign+' at '+b.source+'.');
    return records;
  }
  if (b.profile) return Compacts.writings(b,key,sign);
  if (key === b.direct) return [sign(b, 'marker', 'district route marker', proofOf(b) === 'dispatch' ?
    `Inspect the marked patch before crossing or making it safe to verify the ${b.plan.survey}. The archive in ${b.source} offers another route.` :
    `This control feeds ${b.c.fixture.name}. Use its instruction plaque or recover the part for ${b.people[0].name}.`)];
  if (key !== b.source) return [];
  return proofOf(b) === 'dispatch' ? [sign(b, 'copy', b.plan.testimony, b.people[0].history),
    sign(b, 'tally', b.plan.survey, b.people[1].history)] : [sign(b, 'schedule', b.plan.countersign, b.c.purpose + ' ' + b.c.damage)];
}
// The board-side object (named by the plan) and the two desks, drawn with the district's genre kit.
function apparatus(b, choice = null) {
  return {id:choice===null?'district-window':'district-service-'+choice,genre:b.artGenre,
    name:choice===null?b.plan.window:b.labels[choice],form:choice===null?'frame':choice?'column':'slab',
    kitShape:Compacts.shape(b,choice),state:choice===null && b.p.facts.missed && b.p.first===null?'damaged':'restored'};
}
// Helpers may echo previously published district decoration. The host recreates missing
// pieces at publication. New and edited district signs and fixtures belong to the host.
function validHelperGeometry(previous,dungeon) {
  function ownedParts(room) {
    const parts=new Map(), owned=id=>typeof id==='string' && (id.startsWith('district:') || id.startsWith('living-fixture:district-'));
    const add=(key,value)=>{if(parts.has(key))return false;parts.set(key,JSON.stringify(value));return true;};
    if (!room) return parts;
    for (const field of ['sceneStructures','questWritings','inscriptions']) {
      for (const part of room[field] || []) if (owned(part.id) && !add(field+'/'+part.id,part)) return null;
    }
    for (const [name,tile] of Object.entries(room.tiles || {})) {
      const spec=tile.spriteSpec;
      if (spec?.livingRegionFixture?.id?.startsWith('district-') || owned(spec?.inscription?.id)) add('tile/'+name,tile);
    }
    for (const [id,fixture] of Object.entries(room.livingRegionFixtures || {}))
      if (id.startsWith('district-')) add('fixture/'+id,fixture);
    for (const [key,cell] of Object.entries(room.cells || {}))
      if (cell.livingFixture?.startsWith('district-')) add('cell/'+key,[cell.livingFixture,cell.navigationReserved]);
    return parts;
  }
  const current=ownedParts(dungeon);
  if (!current) return false;
  if (!current.size) return true;
  const prior=ownedParts(previous);
  return !!prior && Array.from(current).every(([key,value])=>prior.get(key)===value);
}
// Scene compilation only. Helpers receive a projection and never advance district state.
function applyScene(dungeon, key, region) {
  if (!enabled() || !require('node:worker_threads').isMainThread) return false;
  const b = binding(region);
  if (!b) return false;
  const records = [...signs(b, key), ...Agenda.signs(b, key), ...require('./districtSituationPlay').signs(region, b, key)];
  let changed = records.length > 0 && Writings.apply(dungeon, { inscriptions: records }).length > 0;
  if (key === b.home) {
    const fixtures = [apparatus(b)];
    if (b.p.first !== null) fixtures.push(apparatus(b,b.p.first));
    if (b.p.both) fixtures.push(apparatus(b,1-b.p.first));
    for (const fixture of fixtures) if (Fixture.read(dungeon,fixture.id)?.state !== fixture.state) {
      if (Fixture.apply(dungeon,fixture).changed) changed = true;
    }
    if (Agenda.applyScene(dungeon,key,b)) changed = true;
  }
  return changed;
}
function saveScene(state, key, region) {
  const d = state.getRoomDungeon(coords(key));
  if (!d) return;
  applyScene(d, key, region);
  Fixture.stamp(d, key); state.setRoomDungeon(coords(key), d, d.customTiles || []);
}
function arriveDistrict(state, db, region, { key, from, turn, actors, notices }) {
  if (!enabled() || !require('node:worker_threads').isMainThread || region.runId !== state.getDungeonRunId() || state.getActiveCityFloor?.()) return;
  migrate(region, k => state.getRoomDungeon(coords(k)));
  const b = binding(region);
  if (!b || !actors.length || !key || from === key || !Object.values(db[from]?.exits || {}).some(e => e.status === 'open' && e.targetCoordinates === key)) return;
  if (key===b.home && b.p.first===null && !b.p.facts.companion && region.companionThreads?.length) {
    const present=I.parseSheets(state.getUpdatedGameConsole?.(),'NPCs in Party').filter(I.canAct);
    const thread=region.companionThreads.find(t=>t.communityId===b.c.id && t.stake && present.some(a=>a.name===t.companion));
    if (thread) {
      const observation=thread.companion+' explains their stake in the decision: '+thread.stake;
      if (report(region,b,'companion',observation,key,turn,[...actors,thread.companion],{threadId:thread.id})) notices.push(observation);
    }
  }
  if (b.p.phase === 'waiting') {
    if (key !== b.home) return;
    const message = warn(b) + Agenda.warning(b);
    if (report(region,b,'warning',message,key,turn,actors)) {
      b.p.phase = 'open'; b.p.lastRoom = key; notices.push(message);
      Agenda.remember(b); Agenda.sync(db,b,state);
    }
    return;
  }
  if (key === b.home) Agenda.sync(db,b,state);
  if (b.p.first !== null || b.p.lastRoom === key) return;
  b.p.lastRoom = key;
  // The clock counts committed crossings on the district's own route only. With situations on, travel elsewhere
  // (to and from another community, an unrelated corridor) leaves the district alone.
  const route = [b.home, b.direct, b.source];
  if (require('./districtSituationPlay').enabled() && !(route.includes(key) && route.includes(from))) return;
  if (spend(state,region,b,key,turn,actors,notices,{ from, to: key })) { Agenda.sync(db,b,state); threads(db,b); }
}
function arrive(state, db, region, args) {
  try { return arriveDistrict(state, db, region, args); }
  finally { if (args?.key) arriveSituation(state, db, region, args.key, args.notices || []); }
}
// Situation layer (flag DISTRICT_SITUATIONS): runs after the district's own arrival logic, including arrivals that
// logic ignores (the first arrival in the home room, or walking into the second community).
function arriveSituation(state, db, region, key, notices) {
  const Play = require('./districtSituationPlay');
  if (!Play.enabled()) return;
  for (const k of Play.arrive(state, db, region, { key, notices })) saveScene(state, k, region);
}
// Spends one step of the district's slow clock (counted only in the adventurers' journal). Named host events only: a linked room arrival, downtime at the board, or paid lodging.
function spend(state, region, b, key, turn, actors, notices, evidence) {
  const deadline = limitFor(b.p);
  if (b.p.trips >= deadline) return false;
  const count = b.p.trips + 1;
  const P = b.plan, message = count === deadline ? (proofOf(b) === 'dispatch' ? `${P.closureText} The ${P.testimony} remains available.` :
    `${P.closureText} Read the ${P.countersign} to restore service.`) : (Agenda.enabled() ? 'The hours in the district slip by.' : `District shift: ${count} of ${deadline} crossings spent.`);
  Rival.adopt(b,state);
  const notice = (b.profile && count===deadline ? P.closureText+' Read the '+P.countersign+' at '+b.source+' to reopen an audience.' : message) +
    Agenda.advance(b,count,deadline,evidence.cause) + Rival.line(b,count,deadline);
  if (!report(region,b,count === deadline ? 'missed' : 'trip-' + count,notice,key,turn,actors,evidence)) return false;
  b.p.trips = count; notices.push(notice);
  if (count === deadline) b.p.phase = 'late';
  Agenda.remember(b);
  const marked = Rival.tick(b,count,deadline,evidence.cause);
  if (count === deadline || Agenda.enabled()) saveScene(state,b.home,region);
  if (marked && marked !== b.home) saveScene(state,marked,region);
  return true;
}
// Paid lodging is downtime too: the night passes for the district (named host event 'lodging').
// Called by the economy lodge action with its own db, which the economy then commits. Host-only, flag-gated.
function lodging(state, db, geoKey, actors) {
  if (!Agenda.enabled() || !require('node:worker_threads').isMainThread) return '';
  const region = db?.['0,0,0']?.livingRegion, b = binding(region);
  if (!b || region.runId !== state.getDungeonRunId()) return '';
  const p = b.p;
  if (p.phase === 'waiting' || (p.first !== null && p.first !== undefined) || p.trips >= limitFor(p)) return '';
  const turn = Number(String(state.getUpdatedGameConsole?.() || '').match(/^Turns:[ \t]*(\d+)/m)?.[1]) || 0, notices = [];
  if (!spend(state,region,b,geoKey,turn,actors,notices,{ cause:'lodging', at:geoKey })) return '';
  p.agenda.downtime = (p.agenda.downtime || 0) + 1;
  Agenda.remember(b); Agenda.sync(db,b,state); threads(db,b);
  require('./livingRegion').mirror(state,region);
  return notices.join(' ');
}
function downtime(x) {
  const {b, key, pc} = x, p = b.p;
  if (key !== b.home) return `Downtime is taken at the district board in ${b.c.name} (${b.home}).`;
  const board = read(x,'district board');
  if (!board.allowed) return board.message;
  if (p.phase === 'waiting') return 'The district shift has not opened yet.';
  if (p.first !== null) return 'The district is settled. Downtime passes without new pressure.';
  if (p.trips >= limitFor(p)) return `${Agenda.enabled() ? 'The moment has passed.' : 'The clock has already run out.'} ${status(b)}`;
  const notices = [];
  if (!spend(x.state,x.region,b,key,x.turn,[pc.name],notices,{ cause:'downtime', at:key })) return status(b);
  p.agenda.downtime = (p.agenda.downtime || 0) + 1;
  persist(x);
  const shown = require('./pressureConstraints').fire(x.state, 'downtime', { at: { key } });
  return notices.join(' ') + (shown ? ' ' + shown : '');
}
function context(state) {
  if (!enabled() || !require('node:worker_threads').isMainThread) return null;
  const db = JSON.parse(state.getRoomNameDatabase()), region = db['0,0,0']?.livingRegion;
  if (migrate(region, k => state.getRoomDungeon(coords(k)))) state.setRoomNameDatabase(JSON.stringify(db));
  const b = binding(region);
  if (!b || region.runId !== state.getDungeonRunId()) return null;
  const text = state.getUpdatedGameConsole(), key = I.roomKey(text.match(/^Coordinates:[ \t]*(.*)$/m)?.[1]);
  const here = state.getLastCoords();
  if (!key || !here || key !== `${here.x},${here.y},${here.z}` || state.getActiveCityFloor?.()) return null;
  const d = state.getRoomDungeon(coords(key)), roster = JSON.parse(state.getCombatCharactersString() || '[]');
  const pc = roster.find(a => a.type === 'pc' && I.canAct(a)), placed = !!(pc && Reach.position(pc,key));
  // With the agenda on, a just-entered room whose party position has not synced yet still answers district commands
  // (the clock reads without a position; everything else asks the player to step up) instead of falling to narration.
  if (!pc || !d || !placed && !Agenda.enabled()) return null;
  return { state,db,region,b,key,d,pc,roster,text,placed,turn:Number(text.match(/^Turns:[ \t]*(\d+)/m)?.[1]) || 0 };
}
// The district in the campaign's threads: a missed moment leaves the plan's lead; a decision settles the district.
function threads(db, b) {
  const Campaign = require('./campaignContext'), p = b.p;
  if (p.facts.missed) Campaign.addLead(db, { id: 'district:' + p.runId, from: b.c.name, subject: 'district:' + p.runId, kind: 'district-missed', text: b.plan.lead });
  if (p.first !== null && p.first !== undefined) Campaign.settle(db, { id: 'district:' + p.runId, community: b.c.name, issue: b.plan.issue,
    text: `In ${b.c.name}, the party gave the ${b.labels[p.first]} priority over the ${b.labels[1 - p.first]} in ${b.plan.issue}${p.facts.missed ? ', after the first moment had passed' : ''}.` });
}
function persist(x) {
  threads(x.db, x.b);
  Agenda.remember(x.b); Agenda.sync(x.db,x.b,x.state);
  x.state.setRoomNameDatabase(JSON.stringify(x.db));
  require('./livingRegion').mirror(x.state,x.region);
}
function record(x,tag,message,evidence,others = []) {
  if (report(x.region,x.b,tag,message,x.key,x.turn,[x.pc.name,...others],evidence)) persist(x);
  return message;
}
function read(x, name) {
  const records = [...signs(x.b,x.key), ...Agenda.signs(x.b,x.key)], fresh = records.find(r => r.name === name);
  if (!fresh) return { allowed:false, message:'That district record is unavailable here.' };
  // What is already engraved in this room is what the player reads (saved districts keep their text).
  const engraved = (x.d.inscriptions || []).find(r => r.id === fresh.id && r.chapters?.[0]?.text);
  const record = engraved ? { ...fresh, chapters: engraved.chapters } : fresh;
  return Readers.prepare({ input:'read ' + name, dungeon:x.d, actor:x.pc, consoleText:x.text, geoKey:x.key,
    database:{[x.key]:{inscriptions:[record]}} }) || {allowed:false, message:'The record is unavailable.'};
}
function status(b) {
  if (b.p.both) return `Both services are open. ${b.labels[b.p.first]} received the first allocation.`;
  return b.p.first !== null ? `${b.labels[b.p.first]} is open. Its register is available here.` +
    (proofOf(b) === 'supply' ? ' Complete both the control repair and the parts delivery to supply the other desk.' : '') :
    (Agenda.enabled() ? `${Agenda.status(b)} Both district services await a decision.` : `${b.p.trips}/${limitFor(b.p)} crossings. ${b.p.facts.missed ? 'Shift closed.' : 'Shift open.'} Both district services await a decision.`);
}
function handle(x,input) {
  const {b, key, pc} = x, p = b.p;
  if (Agenda.matches(input) && /(?:pressure gauge|clock)$/.test(input)) return key === b.home ? Agenda.status(b) : `The district board is at ${b.c.name} (${b.home}).`;
  if (!x.placed) return 'Step up to the district record you want to use first; your place in this room is not confirmed yet.';
  if (Agenda.matches(input)) {
    if (Agenda.readPattern.test(input)) return read(x,input.replace(/^\w+ (?:the )?/,'')).message;
    return downtime(x);
  }
  const match = /^(?:read|inspect|examine|check|consult) (?:the )?(.+)$/.exec(input);
  if (match) {
    const name = match[1], result = read(x,name);
    if (!result.allowed) return result.message;
    if (name === 'district board') {
      if (p.first === null) return result.message + ' ' + status(b);
      const r = b.people[p.first];
      return status(b) + '\n' + r.history + '\n' + (require('./livingRegion').objectiveInstruction(x.db,r,b.home) || r.goal.text);
    }
    if (name === 'district route marker' && proofOf(b) === 'dispatch') return result.message + ' Marked patch: ' + (x.d.roomHazards?.hazards?.[0]?.label || 'unavailable; use the archive') + '.';
    if (name.endsWith(' register') && p.first !== null) {
      const r = b.people[b.labels.indexOf(name.slice(0,-9))];
      return result.message + '\n' + (require('./livingRegion').objectiveInstruction(x.db,r,b.home) || r.goal.text);
    }
    const P = b.plan, tag = !b.profile && ({[P.survey]:'tally',[P.testimony]:'copy',[P.countersign]:'schedule'})[name];
    const compactTag=b.profile && (name===P.record?'charter':{[P.countersign]:'countersign',[P.testimony]:'deposition',[P.survey]:'survey'}[name]);
    if (tag || compactTag) return record(x, tag || compactTag,result.message,{readableId:result.record.id});
    return result.message;
  }
  if (/^(?:ask|interview|question) /.test(input)) {
    const topics = Compacts.topics(b.plan), asks = (b.profile || proofOf(b) === 'dispatch');
    const who = asks && b.people.find(r => ['ask','interview','question'].some(verb => topics.some(t => input === verb+' '+r.name.toLowerCase()+' about '+t)));
    if (!who) return 'Ask '+b.people[0].name+' about '+b.plan.issue+'.';
    const actor = x.roster.find(a => a.type === 'monster' && a.name === who.name);
    const row = x.db[key]?.inhabitants?.actors?.[who.name];
    if (row?.livingRegion?.runId !== p.runId || row.livingRegion.residentId !== who.id || row.status !== 'present' ||
        !I.canAct(row) || I.allegiance(row) === 'Hostile' || !actor || !I.dialogueReach(x.d,actor,Reach.position(pc,key)).canSpeak)
      return `Approach ${who.name} while they are available, or consult the archive at ${b.source}.`;
    if (who === b.people[0] && p.facts.missed) return `${who.name}'s account is closed to you now. Read the ${b.plan.testimony} at ${b.source}.`;
    return record(x,who === b.people[0] ? 'interview' : 'motive',who.name + ': ' + who.history,{residentId:who.id},[who.name]);
  }
  if (key !== b.home) return `The district board is at ${b.c.name} (${b.home}).`;
  const board = read(x,'district board');
  if (!board.allowed) return board.message;
  if (p.both || p.first !== null && (proofOf(b) === 'dispatch' || b.profile)) return status(b);
  if (p.phase === 'waiting') return 'The district shift has not opened yet.';
  const situationGate = require('./districtSituationPlay').gate(x);
  if (situationGate && /^(?:support|give priority to) |(?:to) /.test(input) && !/^pledge/.test(input)) return situationGate;
  const pledge = /^pledge (?:the [\p{L}\p{N}' -]+ )?to(?: (?:the )?(.*))?$/u.exec(input);
  if (pledge) {
    if (b.profile?.proof!=='vigil') return 'This board takes no pledge.';
    if (p.facts.pledge) return 'Your pledge to '+b.labels[p.pledged]+' is already in the register.';
    if (p.phase!=='open' || p.trips) return 'The board accepts a pledge only before your first crossing.';
    const desk=b.labels.indexOf(pledge[1] || '');
    if (desk<0) return 'Which desk: '+b.labels.join(' or ')+'?';
    p.pledged=desk;
    return record(x,'pledge','Your pledge to '+b.labels[desk]+(Agenda.enabled() ? ' buys the district a little more time.' : ' holds the district for one extra crossing.'),{desk,recipientId:b.people[desk].id});
  }
  const target = Compacts.action(b.plan, input)?.target, index = b.labels.findIndex((n,i) => n === target || b.people[i].name.toLowerCase() === target);
  if (index < 0) return (target ? `There is no district connection to ${target}. ` : '') + `Which desk: ${b.labels.join(' or ')}?`;
  if (index === p.first) return status(b);
  const additional = p.first !== null;
  let evidence;
  if (proofOf(b) === 'dispatch') {
    if (!p.facts.tally || !(p.facts.interview || p.facts.copy)) return `Bring both the ${b.plan.survey} and an attributed account or the ${b.plan.testimony}.`;
    evidence = { tally:p.facts.tally, testimony:p.facts.interview || p.facts.copy };
  } else {
    const o = sourceGoal(b,1)?.objective;
    const solved = p.facts.control;
    const q = x.region.quests.find(q => q.goalId === p.goals[0] && q.receipt?.rewardReceiptId && q.consequence?.kind === 'fixture' && q.consequence.fixture === b.c.fixture.id);
    const repaired = q && b.c.fixture.state === 'restored' && Fixture.read(x.d,b.c.fixture.id)?.state === 'restored' ? q : null;
    if (b.profile) {
      const outcome=Compacts.evidence(b,repaired);
      if (outcome.missing) return outcome.missing;
      evidence=outcome.proof;
    } else {
    if (additional && !(solved && repaired)) return 'The first desk is served. Finish both the control repair and the parts delivery before serving the second.';
    if (!solved && !repaired) return `Work the installed control in ${o?.cacheKey || b.direct}, or finish the repair delivery for ${b.people[0].name}.`;
    if (p.facts.missed && !p.facts.schedule) return `${b.plan.closureText} Read the ${b.plan.countersign} at ${b.source}.`;
    evidence = { ...(solved ? {controlReceipt:solved} : {}), ...(repaired ? {repair:repaired.receipt} : {}) };
    }
  }
  const room = x.db[key], who = b.people[index], actor = room.inhabitants?.actors?.[who.name];
  const breached=b.profile?.proof==='vigil' && p.facts.pledge && index!==p.pledged;
  const available = !breached && actor?.livingRegion?.residentId === who.id && actor.livingRegion.runId === p.runId && actor.status === 'present' && I.canAct(actor) && I.allegiance(actor) !== 'Hostile';
  // A posted register is usable even if the operator has died, moved or joined the party.
  const fixture = apparatus(b,index), clone = structuredClone(x.d);
  // A cramped room can use the existing board for its register. Never cut a route to furnish an extra desk.
  const placed = Fixture.apply(clone,fixture).placed;
  const existing = available && Venues.forActor(room,who.name);
  const desk = available && (existing || Venues.bind(room,actor,{mode:'work',venueId:'district-' + index,venueType:index ? 'guild' : 'inn'},key));
  const message = (additional ? `${b.labels[index]} now has service as well.` : `${b.labels[index]} received priority.`) + ' Its register is open at the district board.' +
    (breached ? ' You broke your pledge. The register accepts the filing, but '+b.labels[p.pledged]+' withholds its personal service.' : desk ? ` ${who.name} offers ${desk.capabilities.includes('lodging') ? 'paid lodging and local work' : 'local work when a reachable recipient is known'}.` : ' The register accepts filings while its operator is away.');
  if (b.profile?.proof==='vigil' && p.facts.pledge) evidence.vow={pledge:p.facts.pledge,kept:!breached};
  if (require('./districtSituationPlay').withheld(x.region, index)) return `${b.labels[index]} is withholding its service. ${require('./districtSituationPlay').situation(x.region).plan.late.verb ? 'The way back is "' + require('./districtSituationPlay').situation(x.region).plan.late.verb + '".' : ''}`.trim();
  if (!report(x.region,b,additional ? 'second-service' : 'resolution',message,key,x.turn,[pc.name],{ ...evidence, recipientId:who.id, fixture:placed ? fixture.id : board.record.id, desk:desk?.id || null })) return status(b);
  if (additional) p.both = true;
  else p.first = index;
  p.phase = 'resolved';
  Agenda.remember(b);
  applyScene(clone,key,x.region);
  Fixture.stamp(clone,key); x.state.setRoomDungeon(coords(key),clone,clone.customTiles || []);
  // Geometry storage can update room metadata. Preserve it in the same synchronous host commit.
  const latest = JSON.parse(x.state.getRoomNameDatabase());
  latest['0,0,0'].livingRegion = x.region;
  if (desk && !existing) latest[key].venueDesks = {...latest[key].venueDesks,[desk.id]:desk};
  x.db = latest;
  const decidedMessage = additional ? message : require('./districtSituationPlay').decided(x, index, message);
  persist(x);
  return decidedMessage;
}
const commandPattern = /^(?:read|consult|inspect|examine|check) (?:the )?(?:district board|district route marker)$/;
function situationCommand(state, input) { try { return require('./districtSituationPlay').commandIn(JSON.parse(state.getRoomNameDatabase())['0,0,0']?.livingRegion, input); } catch { return false; } }
// The plan of the district in this save, read without building a full context (for command recognition only).
function planIn(state) {
  try { return JSON.parse(state.getRoomNameDatabase())['0,0,0']?.livingRegion?.district?.plan || null; } catch { return null; }
}
function command(state, raw, broadcast) {
  if (!enabled() || typeof raw !== 'string') return null;
  const input = raw.trim().toLowerCase().replace(/^(?:please |i(?: would like to| want to) )/,'').replace(/[.!?]+$/,'');
  const agenda=Agenda.matches(input);
  const situation = require('./districtSituationPlay').enabled() && situationCommand(state, input);
  if (!agenda && !situation && !commandPattern.test(input) && !Compacts.matches(input, planIn(state))) return null;
  const x = context(state);
  if (!x) return null;
  const combat=x.db['0,0,0']?.combatLife;
  if (state.getGamePaused?.() || require('./actionDice').actionDice.active || combat?.runId===x.b.p.runId && combat.inCombat) return {content:'Finish the current roll or resume exploration before using the district board.',actionOnly:true};
  const before = x.b.p.revision;
  const Play = require('./districtSituationPlay');
  const content = (situation && Play.commandIn(x.region, input) ? Play.handle(x, input) : null) ?? handle(x,input);
  let feedback = content;
  if (broadcast && before !== x.b.p.revision && (x.b.p.first !== null || Agenda.enabled()) && x.key === x.b.home) {
    try { broadcast({type:'dungeonLoaded',geoKey:x.key,dungeon:state.getRoomDungeon(coords(x.key))}); }
    catch (error) {
      console.warn('[DistrictPressure] Room update delivery failed:',error.message);
      feedback += ' The decision is saved. Reopen the room to refresh its appearance.';
    }
  }
  return {content:feedback, actionOnly:true, districtAction:true, updatedGameConsole:x.text, roomNameDatabaseString:state.getRoomNameDatabase(), combatCharactersString:state.getCombatCharactersString()};
}
// A failed hazard approach is a committed host event for any composed pressure constraint, district or not.
function crossing(state,key,hazard,kind,actor,success) {
  const base = crossingInDistrict(state,key,hazard,kind,actor,success);
  const shown = !success && (kind === 'enter' || kind === 'disarm') ? require('./pressureConstraints').fire(state, 'failed-check', { at: { key } }) : '';
  return shown ? (base ? base + ' ' : '') + shown : base;
}
function crossingInDistrict(state,key,hazard,kind,actor,success) {
  if (!enabled() || (kind !== 'enter' && kind !== 'disarm')) return '';
  const x = context(state);
  if (!x || x.key !== key || x.b.direct !== key || (proofOf(x.b) !== 'dispatch' && x.b.profile?.proof!=='survey') || x.b.p.phase === 'waiting' || x.b.p.first !== null || x.b.p.facts.tally ||
      x.b.p.facts.spoiled || x.pc.name !== actor || x.d.roomHazards?.hazards?.[0]?.id !== hazard.id) return '';
  const fallback=x.b.plan.survey;
  if (!success) return record(x,'spoiled',`The route mark at ${hazard.label} is unreadable after the failed approach. Read the ${fallback} at ${x.b.source}.`,{hazardId:hazard.id,revision:x.d.roomHazards.revision});
  return record(x,'tally',`The route mark at ${hazard.label} corroborates the ${x.b.profile?.record || x.b.plan.survey}. ${x.b.people[1].history}`,
    {hazardId:hazard.id,revision:x.d.roomHazards.revision});
}
// Called only after the normal host control transition and geometry write.
function control(state, key, plan, actor, runId) {
  if (!enabled() || state.getDungeonRunId() !== runId || !plan.allowed || !plan.nextState) return '';
  const x = context(state);
  if (!x || x.key !== key || x.pc.name !== actor || (proofOf(x.b) !== 'supply' && !['control','repair','vigil'].includes(x.b.profile?.proof)) || x.b.p.both) return '';
  const objective = sourceGoal(x.b,1)?.objective;
  if (key !== (objective?.cacheKey || x.b.direct)) return '';
  const m = x.db[key]?.puzzleMechanism, built = x.d.physicalPuzzle, transition = plan.outcomes?.puzzle_action;
  if (!m || !transition || m.id !== transition.mechanismId || (objective?.mechanismId && objective.mechanismId !== m.id) ||
      transition.expectedRevision + 1 !== m.state.revision || !Puzzles.validState(m,m.state) ||
      !Puzzles.matchesDefinition(m,built?.definition) || JSON.stringify(m.state) !== JSON.stringify(built.state) ||
      JSON.stringify(m.state) !== JSON.stringify(plan.nextState)) return '';
  const evidence = {mechanismId:m.id, revision:m.state.revision, controlId:transition.controlId};
  if (m.state.status === 'complete' && !x.b.p.facts.control)
    return record(x,'control','The district control is set. Choose a branch at the district board.',evidence);
  const index = m.controls.findIndex(c => c.id === transition.controlId);
  if (!x.b.profile && index >= 0 && x.b.p.phase === 'open' && !x.b.p.facts.primed &&
      (m.state.progress.includes(transition.controlId) || m.state.values[index] === m.controls[index].goal && m.controls[index].initial !== m.controls[index].goal))
    return record(x,'primed',(Agenda.enabled() ? 'The partial setting holds, and buys the district a little more time.' : 'The partial setting holds. The district now has one extra crossing.'),evidence);
  return '';
}
module.exports = { arriveSituation, enabled, guidance, create, install, migrate, binding, arrive, applyScene, command, crossing, control, lodging, validHelperGeometry, genre, BASE_GENRES, SOURCE };

