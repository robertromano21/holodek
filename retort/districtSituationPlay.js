'use strict';
// Host mechanics for district situations (districtSituation.js, flag DISTRICT_SITUATIONS). Every effect is the host's:
// signs and notices are district writings (click-to-read sends the same proximity-checked "read <name>" command),
// receipts are living-region ledger discoveries, resident relocation uses the population records' own presence status,
// and consequences in the second community are posted there when the party arrives. No model is called during play.
//
// district.situation = { version, status, tries, reason, plan, state }, state:
//   { opened, signShown, actorMoved, moveReceipt, early: receipt|null, late: receipt|null, miss: {effect, alternative}|null,
//     decided: { desk, branch, at }|null, second: { applied, text }|null, lead: { status: 'open'|'pursued'|'resolved', ... }, companion: bool }
const Ledger = require('./livingRegionLedger');
const I = require('../assets/dungeonInhabitants');
const Reach = require('./dungeonReach');
const S = require('./districtSituation');
const coords = key => { const [x, y, z] = String(key).split(',').map(Number); return { x, y, z }; };
const norm = s => String(s ?? '').trim().toLowerCase();
const enabled = S.enabled;

function situation(region) {
  const s = region?.district?.situation;
  return enabled() && s?.status === 'authored' && s.plan ? s : null;
}
const fresh = () => ({ opened: false, signShown: false, actorMoved: false, moveReceipt: null, early: null, late: null, miss: null, decided: null, second: null,
  lead: { status: 'open' }, companion: false, withheld: null, relocated: null, receipts: {} });

// ---------- Authoring queue state ----------
function roomsOf(state, region) {
  const D = require('./districtPressure'), b = D.binding(region);
  if (!b) return {};
  return Object.fromEntries([b.home, b.direct, b.source].map(k => { try { return [k, state.getRoomDungeon(coords(k))]; } catch { return [k, null]; } }).filter(([, d]) => d));
}
function capsFor(state, db, region, consoleText) { return S.capabilities(region, db, { consoleText, rooms: roomsOf(state, region) }); }
function queue(region) {
  const p = region?.district;
  if (!enabled() || !p?.plan || p.situation) return false;
  p.situation = { version: 1, status: 'pending', tries: 0 };
  return true;
}
function install(region, plan, caps) {
  const p = region?.district;
  if (!p?.plan) throw Error('This region has no authored district to give a situation.');
  const issues = S.check(plan, { caps, planNames: S.planNames(p.plan) });
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  const actor = caps.actors.find(a => a.id === plan.actor);
  const rivalName = plan.rivalKind === 'quest-boss' ? caps.boss : plan.rivalKind === 'boss-minion' ? caps.minions.find(m => m.id === plan.rivalActor)?.name
    : plan.rivalKind === 'job-rival' ? caps.jobRivals.find(j => j.id === plan.rivalActor)?.name : null;
  p.situation = { ...(p.situation || { version: 1, tries: 0 }), status: 'authored', at: Date.now(),
    plan: { ...S.normalise(plan), actorName: actor.name, rivalName: rivalName || null, servesBoss: plan.rivalKind === 'boss-minion' ? caps.boss : null,
      secondCommunityName: caps.communities.find(c => c.id === plan.secondCommunity)?.name || null },
    state: fresh() };
  return p.situation;
}

// ---------- Receipts ----------
function receipt(region, b, tag, text, key, turn, actors, evidence = {}) {
  const st = region.district.situation.state;
  if (st.receipts[tag]) return st.receipts[tag];
  const r = Ledger.append(region.ledger, { kind: 'discovery', writer: 'verified-record', key: 'situation:' + tag, communityId: b.c.id, roomKey: key, turn, actors, text,
    evidence: [{ ...evidence, runId: region.runId, witnesses: actors }] });
  if (!r) return null;
  st.receipts[tag] = r.id;
  return r.id;
}

// ---------- Signs ----------
function sign(region, b, tag, name, text) {
  const id = 'district:' + b.p.runId + ':situation-' + tag;
  return { id, questStoryId: id, mechanismId: id, name, title: name, type: 'stone_tablet', kind: 'inscription', role: 'lore', motif: 'Leaf', backstory: b.c.name,
    situationCommands: true, situationPhrases: [norm(region.district.situation.plan.early.verb), norm(region.district.situation.plan.late.verb)], chapters: [{ title: name, text }] };
}
const limit = b => 3 + (b.p.facts.primed || b.p.facts.pledge ? 1 : 0);
function signs(region, b, key) {
  const s = situation(region);
  if (!s) return [];
  const P = s.plan, st = s.state, out = [];
  if (key === b.home) {
    if (b.p.phase !== 'waiting') out.push(sign(region, b, 'sign', P.signName, P.sign + ' ' + boardHint(b, s)));
    if (st.actorMoved) out.push(sign(region, b, 'move', P.signName + ' aftermath', P.moveText));
    if (st.miss) out.push(sign(region, b, 'miss', 'situation notice', P.missText));
    if (st.decided && st.lead.status !== 'resolved') out.push(sign(region, b, 'lead', P.leadName, P.lead + (st.lead.status === 'pursued' ? ' The party is following it.' : ` Pursue it with "pursue ${P.leadName}".`)));
  }
  if (st.relocated && st.relocated.to === key) out.push(sign(region, b, 'witness-away', P.signName + ' whereabouts', `${b.people[0].name} was brought here. Ask ${b.people[0].name} about ${b.plan.issue} here.`));
  if (st.second?.applied && key === st.second.key) out.push(sign(region, b, 'second', P.secondCommunityName + ' word', st.second.text));
  return out;
}
function boardHint(b, s) {
  const P = s.plan, st = s.state;
  const who = `${P.actorName} wants this for ${P.actorName === b.people[0].name ? 'themselves' : 'their own ends'}: ${P.objective}`;
  if (st.decided) return who;
  if (!st.actorMoved) return `${who} Before ${P.actorName} acts, the party can try "${P.early.verb}".`;
  return `${who} ${P.actorName} has acted. The way back is "${P.late.verb}".`;
}

// ---------- Actor move and missed window ----------
function present(db, key, name) { const a = db[key]?.inhabitants?.actors?.[name]; return a && a.status === 'present' ? a : null; }
// Relocate a resident through the population records: departed at the old room, present at the new one.
function relocate(db, region, from, to, name, residentId) {
  const a = present(db, from, name);
  if (!a || !db[to]) return false;
  if (db[to].inhabitants?.actors?.[name]) return false;
  const copy = structuredClone(a);
  Object.assign(a, { status: 'departed', departedTo: to });
  db[to].inhabitants ||= { actors: {}, groups: [] }; db[to].inhabitants.actors ||= {};
  db[to].inhabitants.actors[name] = { ...copy, status: 'present', location: to };
  const r = region.residents.find(x => x.id === residentId);
  if (r) { r.materialized = { roomKey: to, at: Date.now() }; r.travels = [...(r.travels || []), { from, to, situation: true }]; }
  return true;
}
function actorMove(db, region, b, state, notices) {
  const s = situation(region), P = s.plan, st = s.state;
  if (st.actorMoved || st.early || b.p.first !== null) return false;
  const rooms = [];
  let done = true, how = P.move;
  if (P.move === 'relocate-witness') {
    const w = b.people[0];
    done = relocate(db, region, b.home, P.moveTarget, w.name, w.id);
    if (done) { st.relocated = { name: w.name, from: b.home, to: P.moveTarget }; rooms.push(b.home, P.moveTarget); }
  } else if (P.move === 'withhold-service') st.withheld = Number(P.moveTarget);
  else if (P.move === 'redirect-delivery') st.redirected = P.moveTarget;
  if (!done) { // the move cannot be placed (the witness is not at the board): the authored alternative happens instead, once
    how = 'alternative:' + P.alternative;
    if (P.alternative === 'service-withheld') st.withheld = Number(['0', '1'].includes(P.moveTarget) ? P.moveTarget : 0);
  }
  st.actorMoved = true; st.moveApplied = how;
  st.moveReceipt = receipt(region, b, 'move', P.moveText, b.home, 0, [P.actorName], { move: P.move, applied: how });
  notices.push(P.moveText);
  return rooms;
}
function missEffect(db, region, b, state) {
  const s = situation(region), P = s.plan, st = s.state;
  if (st.miss) return [];
  let effect = P.missEffect, alternative = false;
  const rooms = [];
  if (effect === 'hazard-appears') {
    const O = require('./pressureOutcomes'), key = b.direct;
    const change = O.obstacle(db, { target: key, subject: { id: 'situation:' + region.runId } }, { obstacle: P.missText }, state);
    if (change.applied) rooms.push(key); else { effect = P.alternative; alternative = true; }
  }
  if (effect === 'witness-gone' && !st.relocated) {
    const w = b.people[0];
    if (relocate(db, region, b.home, b.source, w.name, w.id)) { st.relocated = { name: w.name, from: b.home, to: b.source }; rooms.push(b.home, b.source); }
    else { effect = P.alternative; alternative = true; }
  }
  if (effect === 'service-withheld' && st.withheld === null) st.withheld = 0;
  if (effect === 'record-defaced') { st.defaced = true; rooms.push(b.home); }
  st.miss = { effect, alternative, receipt: receipt(region, b, 'miss', P.missText, b.home, 0, [], { effect, alternative }) };
  rooms.push(b.home);
  return rooms;
}

// Called from District.arrive after the district's own arrival logic. Returns rooms whose scene changed.
function arrive(state, db, region, { key, notices }) {
  if (!enabled()) return [];
  queue(region);
  const D = require('./districtPressure'), b = D.binding(region), s = situation(region);
  if (!b || !s) return [];
  const st = s.state, rooms = [], p = b.p;
  if (p.phase !== 'waiting' && !st.opened && key === b.home) {
    st.opened = true; st.signShown = true;
    notices.push(`${s.plan.sign} ${boardHint(b, s)}`);
    rooms.push(b.home);
  }
  // The actor moves on its own once the window is nearly closed (one step before the miss), unless the party intervened.
  // The actor makes its move when the window closes; its sign is posted from the start, so the party sees it coming.
  if (p.phase !== 'waiting' && p.first === null && !st.actorMoved && !st.early && p.facts.missed) {
    const moved = actorMove(db, region, b, state, notices);
    if (moved) rooms.push(...moved);
  }
  if (p.facts.missed && !st.miss) {
    if (!st.actorMoved && !st.early) { const moved = actorMove(db, region, b, state, notices); if (moved) rooms.push(...moved); }
    rooms.push(...missEffect(db, region, b, state));
    notices.push(s.plan.missText);
  }
  // The second community remembers the decision.
  if (st.decided && !st.second?.applied) {
    const c = region.communities.find(c => c.id === s.plan.secondCommunity);
    if (c?.anchor?.key === key) {
      st.second = { applied: true, key, text: st.decided.desk === 0 ? s.plan.secondFirstText : s.plan.secondSecondText,
        receipt: receipt(region, b, 'second', st.decided.desk === 0 ? s.plan.secondFirstText : s.plan.secondSecondText, key, 0, [], { communityId: c.id, effect: s.plan.secondEffect }) };
      notices.push(st.second.text);
      rooms.push(key);
    }
  }
  return [...new Set(rooms)];
}

// A decision at the board was committed (District.handle). Companion reaction and the lead opening.
function decided(x, desk, message) {
  const s = situation(x.region);
  if (!s || s.state.decided) return message;
  const st = s.state, P = s.plan;
  st.decided = { desk, branch: st.early ? 'early' : st.late ? 'late' : x.b.p.facts.missed ? 'missed' : 'unopposed', receipt: x.b.p.facts.resolution || null };
  receipt(x.region, x.b, 'decision', message, x.key, x.turn, [x.pc.name], { desk, branch: st.decided.branch });
  let extra = ` A lead remains: ${P.leadName}.`;
  if (!st.companion && x.region.companionThreads?.length) {
    const present = I.parseSheets(x.text, 'NPCs in Party').filter(I.canAct);
    const thread = x.region.companionThreads.find(t => t.communityId === x.b.c.id && t.stake && present.some(a => a.name === t.companion));
    if (thread) { st.companion = true; extra += ` ${thread.companion}: ${P.companionReaction}`; receipt(x.region, x.b, 'companion', P.companionReaction, x.key, x.turn, [thread.companion], { threadId: thread.id }); }
  }
  return message + extra;
}

// ---------- Evidence for interventions ----------
function holds(state, item) {
  const inv = String(state.getUpdatedGameConsole?.() || '').match(/^Inventory:[ \t]*(.*)$/m)?.[1] || '';
  return inv.split(/,\s*/).some(n => norm(n) === norm(item));
}
function handoff(db, item, names) {
  return Object.values(db).flatMap(r => r?.itemTransfers || []).find(t => t.source === 'engine-give-item-v1' && norm(t.item) === norm(item) && names.some(n => norm(n) === norm(t.recipient)) && !t.returnedAt) || null;
}
function favorDone(region, b) {
  const g = b.people[1]?.goal;
  return !!g && (region.quests || []).some(q => q.goalId === g.id && q.receipt?.rewardReceiptId);
}
function repairDone(x, b) {
  const q = x.region.quests.find(q => q.goalId === b.p.goals[0] && q.receipt?.rewardReceiptId && q.consequence?.kind === 'fixture' && q.consequence.fixture === b.c.fixture.id);
  return !!q && b.c.fixture.state === 'restored';
}
function near(x, name) {
  const actor = x.roster.find(a => a.type === 'monster' && a.name === name), row = x.db[x.key]?.inhabitants?.actors?.[name];
  return !!(actor && row && row.status === 'present' && I.canAct(row) && I.allegiance(row) !== 'Hostile' && I.dialogueReach(x.d, actor, Reach.position(x.pc, x.key)).canSpeak);
}
// Returns { ok, why, evidence } for one intervention kind in the current state.
function evidenceFor(x, kind, branch) {
  const b = x.b, p = b.p, f = p.facts, P = situation(x.region).plan, goods = b.people.map(r => r.goal?.item).filter(Boolean);
  const fail = why => ({ ok: false, why });
  switch (kind) {
    case 'protect-testimony': {
      if (f.interview || f.copy) return { ok: true, evidence: { testimony: f.interview || f.copy } };
      const w = b.people[0], at = x.db[x.key]?.inhabitants?.actors?.[w.name];
      if (at && near(x, w.name)) return { ok: true, evidence: { testimony: receipt(x.region, b, 'protected', `${w.name}'s account is protected.`, x.key, x.turn, [x.pc.name, w.name], { residentId: w.id }) } };
      return fail(`${b.people[0].name}'s account is not secured yet: hear it from ${b.people[0].name}, or read the ${b.plan.testimony} at ${b.source}.`);
    }
    case 'challenge-filed-account': {
      const rec = f.tally || f.survey || f.charter;
      return rec ? { ok: true, evidence: { record: rec } } : fail(b.profile ? `Read the ${b.plan.record} at ${b.direct}, or the independent record at ${b.source}, and bring it.` : `Bring the independent record: the ${b.plan.survey} from the archive at ${b.source}.`);
    }
    case 'verify-evidence': {
      const rec = f.tally || f.survey;
      return rec ? { ok: true, evidence: { survey: rec } } : fail(`Verify the ${b.plan.survey}: cross or disarm the marked hazard in ${b.direct}, or read it at ${b.source}.`);
    }
    case 'work-control':
      return f.control ? { ok: true, evidence: { control: f.control } } : fail(`Work the installed control in ${b.direct} first.`);
    case 'recover-part': {
      const item = b.people[0]?.goal?.item;
      if (repairDone(x, b)) return { ok: true, evidence: { repair: true } };
      if (item && holds(x.state, item)) return { ok: true, evidence: { held: item } };
      const h = item && handoff(x.db, item, b.people.map(r => r.name));
      return h ? { ok: true, evidence: { handoff: h.id } } : fail(`Recover ${item || 'the part'} and bring it back first.`);
    }
    case 'negotiate-access': {
      const desk = b.people.find(r => near(x, r.name));
      return desk ? { ok: true, evidence: { negotiated: desk.id } } : fail(`Speak face to face with ${b.people.map(r => r.name).join(' or ')} to negotiate access.`);
    }
    case 'redirect-crew':
      return near(x, b.people[1].name) || f.motive ? { ok: true, evidence: { crew: b.people[1].id } } : fail(`Send word through ${b.people[1].name}, face to face.`);
    case 'earn-favor':
      return favorDone(x.region, b) ? { ok: true, evidence: { favor: b.people[1].goal.id } } : fail(`Earn the favor first: ${b.people[1].goal?.text || b.people[1].name + "'s request"}.`);
    case 'transfer-item': {
      const h = goods.map(g => handoff(x.db, g, [...b.people.map(r => r.name), P.actorName])).find(Boolean);
      return h ? { ok: true, evidence: { handoff: h.id, item: h.item } } : fail(`Hand over ${goods.join(' or ') || 'the item'} to ${P.actorName} first ("give <item> to <name>").`);
    }
  }
  return fail('That is not an intervention here.');
}

// ---------- Commands ----------
function commandIn(region, input) {
  const s = situation(region);
  if (!s) return false;
  const P = s.plan, t = norm(input);
  const target = /^(?:read|inspect|examine|check|consult) (?:the )?(.+)$/.exec(t)?.[1];
  if (target && [P.signName, P.signName + ' aftermath', P.signName + ' whereabouts', 'situation notice', P.leadName, P.secondCommunityName + ' word'].map(norm).includes(target)) return true;
  if (t === P.early.verb || t === P.late.verb) return true;
  if (/^negotiate access to(?: |$)/.test(t) || t === 'negotiate access') return true;
  const lead = /^(?:pursue|resolve) (?:the )?(.+)$/.exec(t)?.[1];
  return !!lead && lead === norm(P.leadName);
}
function handle(x, input) {
  const s = situation(x.region), P = s.plan, st = s.state, b = x.b, t = norm(input);
  if (!x.placed) return 'Step up to the district record you want to use first; your place in this room is not confirmed yet.';
  const target = /^(?:read|inspect|examine|check|consult) (?:the )?(.+)$/.exec(t)?.[1];
  if (target) {
    const records = signs(x.region, b, x.key), found = records.find(r => norm(r.name) === target);
    if (!found) return 'That situation record is not here.';
    const Readers = require('./readableActions');
    const engraved = (x.d.inscriptions || []).find(r => r.id === found.id && r.chapters?.[0]?.text);
    const result = Readers.prepare({ input: 'read ' + found.name, dungeon: x.d, actor: x.pc, consoleText: x.text, geoKey: x.key, database: { [x.key]: { inscriptions: [engraved ? { ...found, chapters: engraved.chapters } : found] } } });
    if (!result?.allowed) return result?.message || 'Step closer to read it.';
    if (norm(found.name) === norm(P.leadName) && st.decided) receipt(x.region, b, 'lead-read', P.lead, x.key, x.turn, [x.pc.name], { lead: P.leadName });
    return result.message;
  }
  const pursue = /^pursue (?:the )?(.+)$/.exec(t), resolve = /^resolve (?:the )?(.+)$/.exec(t);
  if (pursue || resolve) {
    if (!st.decided) return 'There is no lead to follow until the district has decided.';
    if (pursue) {
      if (st.lead.status === 'open') { st.lead = { status: 'pursued', receipt: receipt(x.region, b, 'lead-pursued', `The party takes up ${P.leadName}.`, x.key, x.turn, [x.pc.name], {}) }; persist(x); }
      const c = x.region.communities.find(c => c.id === P.secondCommunity);
      return `You take up ${P.leadName}: ${P.lead} Word of the decision has reached ${c?.name || 'the next community'}${c?.anchor?.key ? ' (' + c.anchor.key + ')' : ''}.`;
    }
    if (st.lead.status === 'resolved') return `${P.leadName} is already settled.`;
    if (!st.second?.applied || x.key !== st.second.key) return `${P.leadName} is settled where the decision was felt: ${P.secondCommunityName}${(() => { const c = x.region.communities.find(c => c.id === P.secondCommunity); return c?.anchor?.key ? ' (' + c.anchor.key + ')' : ''; })()}.`;
    st.lead = { status: 'resolved', receipt: receipt(x.region, b, 'lead-resolved', `${P.leadName} is settled.`, x.key, x.turn, [x.pc.name], { communityId: P.secondCommunity }) };
    persist(x);
    return `${P.leadName} is settled. ${st.second.text}`;
  }
  const early = t === P.early.verb, late = t === P.late.verb, negotiate = /^negotiate access(?: to(?: the)? (.+))?$/.exec(t);
  if (negotiate && !early && !late) {
    const branch = !st.actorMoved && !b.p.facts.missed ? 'early' : 'late';
    const kind = branch === 'early' ? P.early.kind : P.late.kind;
    if (kind !== 'negotiate-access') return 'That is not what this moment calls for. ' + boardHint(b, s);
    return intervene(x, branch);
  }
  if (early || late) return intervene(x, early ? 'early' : 'late');
  return null;
}
function intervene(x, branch) {
  const s = situation(x.region), P = s.plan, st = s.state, b = x.b;
  if (b.p.phase === 'waiting') return 'The district has not opened yet.';
  if (st.decided || b.p.first !== null && st.decided) return 'The district has already decided.';
  if (branch === 'early') {
    if (st.early) return 'That is already done. ' + P.early.text;
    if (st.actorMoved || b.p.facts.missed) return `${P.actorName} has already acted. The way back is "${P.late.verb}".`;
    if (P.early.kind === 'negotiate-access' && x.key !== b.home && !b.people.some(r => near(x, r.name))) return `Negotiate where ${b.people.map(r => r.name).join(' or ')} can be found.`;
    const e = evidenceFor(x, P.early.kind, 'early');
    if (!e.ok) return e.why;
    st.early = { receipt: receipt(x.region, b, 'early', P.early.text, x.key, x.turn, [x.pc.name], { kind: P.early.kind, ...e.evidence }), kind: P.early.kind };
    if (st.withheld !== null) st.withheld = null;
    persist(x);
    return `${P.early.text} ${P.actorName} does not make the move.`;
  }
  if (st.late) return 'That is already done. ' + P.late.text;
  if (!st.actorMoved && !b.p.facts.missed) return `There is still time to act first: "${P.early.verb}".`;
  const e = evidenceFor(x, P.late.kind, 'late');
  if (!e.ok) return e.why;
  st.late = { receipt: receipt(x.region, b, 'late', P.late.text, x.key, x.turn, [x.pc.name], { kind: P.late.kind, ...e.evidence }), kind: P.late.kind };
  if (st.withheld !== null) st.withheld = null;
  persist(x);
  return P.late.text;
}
function persist(x) {
  x.state.setRoomNameDatabase(JSON.stringify(x.db));
  require('./livingRegion').mirror(x.state, x.region);
}

// Can the party commit the decision now? Early intervention or late recovery opens it; after the actor moved, only recovery.
function gate(x) {
  const s = situation(x.region);
  if (!s) return null;
  const st = s.state, P = s.plan;
  if (st.decided) return null;
  if (st.withheld !== null && !st.late && !st.early) return `${x.b.labels[st.withheld]} is withholding its service. The way back is "${P.late.verb}".`;
  if ((st.actorMoved || x.b.p.facts.missed) && !st.late && !st.early) return `${P.actorName} has acted. Before the board will take a decision, recover: "${P.late.verb}".`;
  return null;
}
function withheld(region, desk) { const s = situation(region); return !!s && s.state.withheld === desk && !s.state.late && !s.state.early; }
module.exports = { roomsOf, capsFor, enabled, situation, queue, install, signs, arrive, decided, commandIn, handle, gate, withheld, fresh, relocate };
