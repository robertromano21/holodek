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
const LIMIT = 3;
const limitFor = p => LIMIT + (p.facts.primed || p.facts.pledge ? 1 : 0);
const names = {
  noir: ['night shelter', 'dispatch office'],
  solarpunk: ['cooling shelter', 'growers exchange']
};
const enabled = () => Flags.on('DISTRICT_PRESSURE') && Flags.on('LIVING_REGION');
function genre(ctx) {
  const primary = ctx.homebrew && ctx.setting?.genres?.[0];
  if (!enabled()) return null;
  return Object.hasOwn(names, primary) ? primary : Compacts.select(ctx);
}
function guidance(ctx) {
  const kind = genre(ctx);
  if (kind === 'noir') return 'In the first community, dispute a missed dispatch. The first resident witnessed the handoff, the second audited its route. Write what each personally saw into their history. Their goals and the damaged local landmark still obey the fixed plan.';
  if (kind === 'solarpunk') return 'In the first community, connect a damaged canopy water supply to a cooling shelter and a growers exchange. Give the first resident a repair part for that supply and the second a role servicing its controls. Ground their different needs in the terrain and their work.';
  const profile=Compacts.profiles[kind];
  if (profile) return 'Ground '+profile.issue+' in the first community’s terrain, shared landmark and two resident jobs. Give the first resident a personally witnessed account and the second an independent observation for the '+profile.record+'. Explain why '+profile.services.join(' and ')+' need priority. Keep their assigned regional objectives feasible.';
  return '';
}
function create(region, ctx) {
  const kind = genre(ctx), community = region.communities[0];
  const operators = region.residents.filter(r => r.homeCommunityId === community?.id).slice(0, 2);
  if (!kind || operators.length !== 2) return;
  region.district = { source: SOURCE, runId: region.runId, genre: kind, communityId: community.id,
    operators: operators.map(r => r.id), goals: operators.map(r => r.goal.id), phase: 'waiting',
    trips: 0, revision: 0, facts: {}, first: null };
}
function binding(region) {
  const p = region?.district;
  if (p?.source !== SOURCE || p.runId !== region.runId) return null;
  const profile=Object.hasOwn(Compacts.profiles,p.genre) && Flags.on('DISTRICT_COMPACTS') ? Compacts.profiles[p.genre] : null;
  if (!profile && !Object.hasOwn(names,p.genre)) return null;
  const c = region.communities.find(c => c.id === p.communityId);
  const route = region.routes.find(r => r.communityId === c?.id && r.status !== 'abandoned' && r.anchor === c.anchor.key);
  const people = p.operators.map(id => region.residents.find(r => r.id === id));
  if (!route?.footprint || people.some(r => !r)) return null;
  const source = route.footprint.objectives[people[0].id]?.key, direct = route.footprint.objectives[people[1].id]?.key;
  if (!source || !direct || source === direct) return null;
  return { p, c, people, route, home: route.anchor, source, direct, profile, labels: profile?.services || names[p.genre] };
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
  const end = b.p.genre === 'noir' ? 'the shift witness stops taking interviews' : 'the reserve drains and the archived distribution schedule becomes necessary';
  return `${b.c.name}: ${b.c.need} After ${LIMIT} committed room crossings, ${end}. ` +
    (b.p.genre === 'noir' ? `Ask ${b.people[0].name} about the missed dispatch here. The marked hazard in ${b.direct} carries the route tally. The longer records trip to ${b.source} has the tally and a signed shift copy.` :
      `Read the district board. Work the installed control in ${b.direct}, or complete ${b.people[0].name}'s delivery of ${sourceGoal(b,0)?.item}. A correct partial setting buys one extra crossing. The distribution schedule is posted at ${b.source}.`) +
    directions + ` At the district board, ${b.p.genre === 'noir' ? 'report the dispatch to' : 'route water to'} ${a} or ${d}. The shelter offers lodging and the other desk handles local work.`;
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
    role: 'lore', motif: b.p.genre === 'noir' ? 'Eye' : 'Leaf', backstory: b.c.name,
    districtTargets:tag==='board'?b.labels:undefined, chapters: [{title: name, text}] };
}
function signs(b, key) {
  if (key === b.home) {
    const records = [sign(b, 'board', 'district board', warn(b))];
    if (b.p.facts.missed) records.push(sign(b, 'closed', 'shift closure notice', b.p.genre === 'noir' ? 'The interview window has closed. Use the signed shift copy.' : 'The reserve is empty. Read the distribution schedule before recommissioning a branch.'));
    if (b.p.first !== null) records.push(sign(b, 'service', b.labels[b.p.first] + ' register', b.people[b.p.first].history));
    if (b.p.both) records.push(sign(b,'second-service',b.labels[1-b.p.first] + ' register',b.people[1-b.p.first].history));
    if (b.profile && b.p.facts.missed) records[1] = sign(b,'closed','shift closure notice','The early allocation is gone. Read the countersign at '+b.source+'.');
    return records;
  }
  if (b.profile) return Compacts.writings(b,key,sign);
  if (key === b.direct) return [sign(b, 'marker', 'district route marker', b.p.genre === 'noir' ?
    `Inspect the marked patch before crossing or making it safe to verify the tally. The archive in ${b.source} offers another route.` :
    `This control feeds ${b.c.fixture.name}. Use its instruction plaque or recover the part for ${b.people[0].name}.`)];
  if (key !== b.source) return [];
  return b.p.genre === 'noir' ? [sign(b, 'copy', 'signed shift copy', b.people[0].history),
    sign(b, 'tally', 'dispatch tally', b.people[1].history)] : [sign(b, 'schedule', 'distribution schedule', b.c.purpose + ' ' + b.c.damage)];
}
function apparatus(b, choice = null) {
  const genre = b.profile?.artGenre || b.p.genre;
  if (b.profile) return {id:choice===null?'district-window':'district-service-'+choice,genre,
    name:choice===null?b.profile.issue:b.labels[choice],form:choice===null?'frame':choice?'column':'slab',
    kitShape:Compacts.shape(b,choice),state:choice===null && b.p.facts.missed && b.p.first===null?'damaged':'restored'};
  if (choice === null) return { id: 'district-window', genre, name: genre === 'noir' ? 'Shift window' : 'Reserve headgate',
    kitShape: genre === 'noir' ? 'g_blind_window' : 'f_solarpunk_device',
    form: 'frame', state: b.p.facts.missed && b.p.first === null ? 'damaged' : 'restored' };
  return { id: 'district-service-' + choice, genre, name: b.labels[choice], form: choice ? 'column' : 'slab',
    kitShape: genre === 'noir' ? (choice ? 'g_desk' : 'g_bench') : (choice ? 'f_solarpunk_planter' : 'g_solarpunk_canopy'), state: 'restored' };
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
  const records = signs(b, key);
  let changed = records.length > 0 && Writings.apply(dungeon, { inscriptions: records }).length > 0;
  if (key === b.home) {
    const fixtures = [apparatus(b)];
    if (b.p.first !== null) fixtures.push(apparatus(b,b.p.first));
    if (b.p.both) fixtures.push(apparatus(b,1-b.p.first));
    for (const fixture of fixtures) if (Fixture.read(dungeon,fixture.id)?.state !== fixture.state) {
      if (Fixture.apply(dungeon,fixture).changed) changed = true;
    }
  }
  return changed;
}
function saveScene(state, key, region) {
  const d = state.getRoomDungeon(coords(key));
  if (!d) return;
  applyScene(d, key, region);
  Fixture.stamp(d, key); state.setRoomDungeon(coords(key), d, d.customTiles || []);
}
function arrive(state, db, region, { key, from, turn, actors, notices }) {
  if (!enabled() || !require('node:worker_threads').isMainThread || region.runId !== state.getDungeonRunId() || state.getActiveCityFloor?.()) return;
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
    const message = warn(b);
    if (report(region,b,'warning',message,key,turn,actors)) {
      b.p.phase = 'open'; b.p.lastRoom = key; notices.push(message);
    }
    return;
  }
  if (b.p.first !== null || b.p.lastRoom === key) return;
  b.p.lastRoom = key;
  const deadline = limitFor(b.p);
  if (b.p.trips >= deadline) return;
  const count = b.p.trips + 1;
  const message = count === deadline ? (b.p.genre === 'noir' ? 'The shift interview window has closed. The signed copy remains available.' :
    'The reserve has drained. Read the distribution schedule to restore service.') : `District shift: ${count} of ${deadline} crossings spent.`;
  const notice = b.profile && count===deadline ? 'The first allocation for '+b.profile.issue+' has closed. Read the countersign at '+b.source+' to reopen an audience.' : message;
  if (report(region,b,count === deadline ? 'missed' : 'trip-' + count,notice,key,turn,actors,{ from, to: key })) {
    b.p.trips = count; notices.push(notice);
    if (count === deadline) { b.p.phase = 'late'; saveScene(state,b.home,region); }
  }
}
function context(state) {
  if (!enabled() || !require('node:worker_threads').isMainThread) return null;
  const db = JSON.parse(state.getRoomNameDatabase()), region = db['0,0,0']?.livingRegion;
  const b = binding(region);
  if (!b || region.runId !== state.getDungeonRunId()) return null;
  const text = state.getUpdatedGameConsole(), key = I.roomKey(text.match(/^Coordinates:[ \t]*(.*)$/m)?.[1]);
  const here = state.getLastCoords();
  if (!key || !here || key !== `${here.x},${here.y},${here.z}` || state.getActiveCityFloor?.()) return null;
  const d = state.getRoomDungeon(coords(key)), roster = JSON.parse(state.getCombatCharactersString() || '[]');
  const pc = roster.find(a => a.type === 'pc' && I.canAct(a));
  if (!pc || !d || !Reach.position(pc,key)) return null;
  return { state,db,region,b,key,d,pc,roster,text,turn:Number(text.match(/^Turns:[ \t]*(\d+)/m)?.[1]) || 0 };
}
function persist(x) {
  x.state.setRoomNameDatabase(JSON.stringify(x.db));
  require('./livingRegion').mirror(x.state,x.region);
}
function record(x,tag,message,evidence,others = []) {
  if (report(x.region,x.b,tag,message,x.key,x.turn,[x.pc.name,...others],evidence)) persist(x);
  return message;
}
function read(x, name) {
  const records = signs(x.b,x.key), record = records.find(r => r.name === name);
  if (!record) return { allowed:false, message:'That district record is unavailable here.' };
  return Readers.prepare({ input:'read ' + name, dungeon:x.d, actor:x.pc, consoleText:x.text, geoKey:x.key,
    database:{[x.key]:{inscriptions:[record]}} }) || {allowed:false, message:'The record is unavailable.'};
}
function status(b) {
  if (b.p.both) return `Both services are open. ${b.labels[b.p.first]} received the first allocation.`;
  return b.p.first !== null ? `${b.labels[b.p.first]} is open. Its register is available here.` +
    (b.p.genre === 'solarpunk' ? ' Complete both the control repair and the parts delivery to supply the other branch.' : '') :
    `${b.p.trips}/${limitFor(b.p)} crossings. ${b.p.facts.missed ? 'Shift closed.' : 'Reserve shift open.'} Both district services await a decision.`;
}
function handle(x,input) {
  const {b, key, pc} = x, p = b.p;
  const match = /^(?:read|inspect|examine|check|consult) (?:the )?(.+)$/.exec(input);
  if (match) {
    const name = match[1], result = read(x,name);
    if (!result.allowed) return result.message;
    if (name === 'district board') {
      if (p.first === null) return result.message + ' ' + status(b);
      const r = b.people[p.first];
      return status(b) + '\n' + r.history + '\n' + (require('./livingRegion').objectiveInstruction(x.db,r,b.home) || r.goal.text);
    }
    if (name === 'district route marker' && p.genre === 'noir') return result.message + ' Marked patch: ' + (x.d.roomHazards?.hazards?.[0]?.label || 'unavailable; use the archive') + '.';
    if (name.endsWith(' register') && p.first !== null) {
      const r = b.people[b.labels.indexOf(name.slice(0,-9))];
      return result.message + '\n' + (require('./livingRegion').objectiveInstruction(x.db,r,b.home) || r.goal.text);
    }
    const tag = {'dispatch tally':'tally','signed shift copy':'copy','distribution schedule':'schedule'}[name];
    const compactTag=b.profile && (name===b.profile.record?'charter':{'countersign':'countersign','signed deposition':'deposition','independent survey':'survey'}[name]);
    if (tag || compactTag) return record(x, tag || compactTag,result.message,{readableId:result.record.id});
    return result.message;
  }
  if (/^(?:ask|interview|question) /.test(input)) {
    const who = b.people.find(r => b.profile && ['ask','interview','question'].some(verb=>input===verb+' '+r.name.toLowerCase()+' about '+b.profile.issue) || input === 'interview ' + r.name.toLowerCase() + ' about the dispatch' ||
      input === 'ask ' + r.name.toLowerCase() + ' about the missed dispatch' || input === 'question ' + r.name.toLowerCase() + ' about the dispatch');
    if (b.profile && (!who || !input.endsWith(' about '+b.profile.issue))) return 'Ask '+b.people[0].name+' about '+b.profile.issue+'.';
    if (!who || (!b.profile && p.genre !== 'noir')) return 'Which shift witness do you want to ask about the dispatch?';
    const actor = x.roster.find(a => a.type === 'monster' && a.name === who.name);
    const row = x.db[key]?.inhabitants?.actors?.[who.name];
    if (row?.livingRegion?.runId !== p.runId || row.livingRegion.residentId !== who.id || row.status !== 'present' ||
        !I.canAct(row) || I.allegiance(row) === 'Hostile' || !actor || !I.dialogueReach(x.d,actor,Reach.position(pc,key)).canSpeak)
      return `Approach ${who.name} while they are available, or consult the archive at ${b.source}.`;
    if (who === b.people[0] && p.facts.missed) return `The shift interview is closed. Read the ${b.profile?'signed deposition':'signed shift copy'} at ${b.source}.`;
    return record(x,who === b.people[0] ? 'interview' : 'motive',who.name + ': ' + who.history,{residentId:who.id},[who.name]);
  }
  if (key !== b.home) return `The district board is at ${b.c.name} (${b.home}).`;
  const board = read(x,'district board');
  if (!board.allowed) return board.message;
  if (p.both || p.first !== null && (p.genre === 'noir' || b.profile)) return status(b);
  if (p.phase === 'waiting') return 'The district shift has not opened yet.';
  if (input.startsWith('pledge the vigil to')) {
    if (b.profile?.proof!=='vigil') return 'This board has no vigil pledge.';
    if (p.facts.pledge) return 'Your pledge to '+b.labels[p.pledged]+' is already in the register.';
    if (p.phase!=='open' || p.trips) return 'The watch accepts a pledge only before your first crossing.';
    const desk=b.labels.indexOf(input.replace(/^pledge the vigil to (?:the )?/,''));
    if (desk<0) return 'Which vigil desk: '+b.labels.join(' or ')+'?';
    p.pledged=desk;
    return record(x,'pledge','Your pledge to '+b.labels[desk]+' holds the watch for one extra crossing.',{desk,recipientId:b.people[desk].id});
  }
  const verb = b.profile ? /^(?:support|give priority to) (?:the )?(.+)$/ : p.genre === 'noir' ? /^(?:report the dispatch|send the evidence|submit the evidence) to (?:the )?(.+)$/ :
    /^(?:route|divert|send) (?:the )?water to (?:the )?(.+)$/;
  const target = verb.exec(input)?.[1], index = b.labels.findIndex((n,i) => n === target || b.people[i].name.toLowerCase() === target);
  if (index < 0) return (target ? `There is no district connection to ${target}. ` : '') + `Which desk: ${b.labels.join(' or ')}?`;
  if (index === p.first) return status(b);
  const additional = p.first !== null;
  let evidence;
  if (p.genre === 'noir') {
    if (!p.facts.tally || !(p.facts.interview || p.facts.copy)) return 'Bring both the dispatch tally and an attributed interview or signed shift copy.';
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
    if (additional && !(solved && repaired)) return 'The first branch is working. Finish both the control repair and the parts delivery before restoring the second branch.';
    if (!solved && !repaired) return `Work the installed control in ${o?.cacheKey || b.direct}, or finish the repair delivery for ${b.people[0].name}.`;
    if (p.facts.missed && !p.facts.schedule) return `The reserve is empty. Read the distribution schedule at ${b.source}.`;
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
    (breached ? ' You broke the vigil pledge. The register accepts the filing, but the watch withholds its personal service.' : desk ? ` ${who.name} offers ${desk.capabilities.includes('lodging') ? 'paid lodging and local work' : 'local work when a reachable recipient is known'}.` : ' The register accepts filings while its operator is away.');
  if (b.profile?.proof==='vigil' && p.facts.pledge) evidence.vow={pledge:p.facts.pledge,kept:!breached};
  if (!report(x.region,b,additional ? 'second-service' : 'resolution',message,key,x.turn,[pc.name],{ ...evidence, recipientId:who.id, fixture:placed ? fixture.id : board.record.id, desk:desk?.id || null })) return status(b);
  if (additional) p.both = true;
  else p.first = index;
  p.phase = 'resolved';
  applyScene(clone,key,x.region);
  Fixture.stamp(clone,key); x.state.setRoomDungeon(coords(key),clone,clone.customTiles || []);
  // Geometry storage can update room metadata. Preserve it in the same synchronous host commit.
  const latest = JSON.parse(x.state.getRoomNameDatabase());
  latest['0,0,0'].livingRegion = x.region;
  if (desk && !existing) latest[key].venueDesks = {...latest[key].venueDesks,[desk.id]:desk};
  x.db = latest; persist(x);
  return message;
}
const commandPattern = /^(?:(?:read|consult|inspect|examine|check) (?:the )?(?:district board|district route marker|signed shift copy|dispatch tally|distribution schedule|shift closure notice|(?:night shelter|dispatch office|cooling shelter|growers exchange) register)|(?:ask|interview|question) .+ about the (?:missed )?dispatch|(?:report the dispatch|send the evidence|submit the evidence|(?:route|divert|send) (?:the )?water) to .+)$/;
function command(state, raw, broadcast) {
  if (!enabled() || typeof raw !== 'string') return null;
  const input = raw.trim().toLowerCase().replace(/^(?:please |i(?: would like to| want to) )/,'').replace(/[.!?]+$/,'');
  const compact=Flags.on('DISTRICT_COMPACTS') && Compacts.matches(input);
  if (!compact && !commandPattern.test(input) && !/^(?:report the dispatch|send the evidence|submit the evidence|(?:route|divert|send) (?:the )?water)$/.test(input)) return null;
  const x = context(state);
  if (!x || compact && !x.b.profile) return null;
  const combat=x.db['0,0,0']?.combatLife;
  if (state.getGamePaused?.() || require('./actionDice').actionDice.active || combat?.runId===x.b.p.runId && combat.inCombat) return {content:'Finish the current roll or resume exploration before using the district board.',actionOnly:true};
  const before = x.b.p.revision;
  const content = handle(x,input);
  let feedback = content;
  if (broadcast && before !== x.b.p.revision && x.b.p.first !== null && x.key === x.b.home) {
    try { broadcast({type:'dungeonLoaded',geoKey:x.key,dungeon:state.getRoomDungeon(coords(x.key))}); }
    catch (error) {
      console.warn('[DistrictPressure] Room update delivery failed:',error.message);
      feedback += ' The decision is saved. Reopen the room to refresh its appearance.';
    }
  }
  return {content:feedback, actionOnly:true, districtAction:true, updatedGameConsole:x.text, roomNameDatabaseString:state.getRoomNameDatabase(), combatCharactersString:state.getCombatCharactersString()};
}
function crossing(state,key,hazard,kind,actor,success) {
  if (!enabled() || (kind !== 'enter' && kind !== 'disarm')) return '';
  const x = context(state);
  if (!x || x.key !== key || x.b.direct !== key || (x.b.p.genre !== 'noir' && x.b.profile?.proof!=='survey') || x.b.p.phase === 'waiting' || x.b.p.first !== null || x.b.p.facts.tally ||
      x.b.p.facts.spoiled || x.pc.name !== actor || x.d.roomHazards?.hazards?.[0]?.id !== hazard.id) return '';
  const fallback=x.b.profile?'independent survey':'dispatch tally';
  if (!success) return record(x,'spoiled',`The route mark at ${hazard.label} is unreadable after the failed approach. Read the ${fallback} at ${x.b.source}.`,{hazardId:hazard.id,revision:x.d.roomHazards.revision});
  return record(x,'tally',`The route mark at ${hazard.label} corroborates the ${x.b.profile?.record || 'dispatch tally'}. ${x.b.people[1].history}`,
    {hazardId:hazard.id,revision:x.d.roomHazards.revision});
}
// Called only after the normal host control transition and geometry write.
function control(state, key, plan, actor, runId) {
  if (!enabled() || state.getDungeonRunId() !== runId || !plan.allowed || !plan.nextState) return '';
  const x = context(state);
  if (!x || x.key !== key || x.pc.name !== actor || (x.b.p.genre !== 'solarpunk' && !['control','repair','vigil'].includes(x.b.profile?.proof)) || x.b.p.both) return '';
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
    return record(x,'primed','The partial setting steadies the reserve. The district now has one extra crossing.',evidence);
  return '';
}
module.exports = { enabled, guidance, create, binding, arrive, applyScene, command, crossing, control, validHelperGeometry };

