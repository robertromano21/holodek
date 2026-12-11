'use strict';
// Host mechanics for composed pressure constraints (flag PRESSURE_CONSTRAINTS). A constraint advances only on named host
// events (travel, rest, downtime, spending, failed-check) and shows itself through the world: narration, resident behaviour,
// shop prices, rumours and the situation's own object. Counts are kept only for the adventurers' journal.
// Saved as the optional db['0,0,0'].pressureConstraints = { version, runId, subjects: { [id]: record } }.
// The quest stays in charge: this module never writes quests, jobs or items, never blocks a reward and never prices a quest item.
// A miss is fail-forward: it is recorded with its lead and changes terms, never an unwinnable state.
const Flags = require('./worldFlags');
const Cat = require('./pressureCatalog');
const Comp = require('./pressureComposition');
const Outcomes = require('./pressureOutcomes');
const enabled = () => Flags.on('PRESSURE_CONSTRAINTS');
const STAGE_SIGN = { early: 'early', mid: 'mid', late: 'late', missed: 'missed' };
const PRICE = { early: 1, mid: 1.1, late: 1.2, missed: 1.4 };

function root(db, runId, create) {
  const r = db?.['0,0,0'];
  if (!r) return null;
  if (r.pressureConstraints?.runId !== runId) { if (!create) return null; r.pressureConstraints = { version: 1, runId, subjects: {} }; }
  return r.pressureConstraints;
}
const half = c => Math.ceil(c.length / 2);
function stageOf(c) {
  if (c.missed || c.level >= c.length) return 'missed';
  if (c.level <= 0) return 'quiet';
  if (c.level === c.length - 1) return 'late';
  return c.level >= half(c) ? 'mid' : 'early';
}
// Attach a validated composition to a quest or job. Throws when the combination is incoherent (hosts never attach a bad build).
function attach(db, runId, subject, composition, ctx = {}) {
  if (!enabled()) return null;
  const issues = Comp.check(composition, { ...ctx, subject });
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  const r = root(db, runId, true);
  r.subjects[subject.id] = { subject: { kind: subject.kind, id: subject.id, title: subject.title }, fulfillment: composition.fulfillment, reaction: composition.reaction,
    opponent: ctx.opponent || null, contacts: ctx.contacts || [], target: ctx.target || null, bossKey: ctx.bossKey || null,
    // What this pressure is actually about: events outside its rooms, routes and actors leave it alone.
    scope: ctx.scope || null, ties: composition.ties || [], settled: false,
    constraints: composition.constraints.map(c => ({ ...structuredClone(c), level: 0, seen: [], eventsSeen: 0, missed: false, outcome: null })) };
  return r.subjects[subject.id];
}
// How far one event moves one constraint, before links.
function delta(rec, c, event) {
  let d = 0, advances = c.advancers.includes(event);
  if (advances) {
    c.eventsSeen++;
    d += c.shape === 'accelerating' ? (c.level >= half(c) ? 2 : 1) : c.shape === 'bursts' ? (c.eventsSeen % 2 === 0 ? 2 : 0) : c.shape === 'stalling' ? (c.eventsSeen === 1 ? 0 : 1) : 1;
  }
  if (c.pushbacks.includes(event)) d -= 1;
  if (rec.opponent && ['antagonist', 'faction'].includes(c.source)) {
    if (rec.reaction === 'punishes-failure' && event === 'failed-check') d += 1;
    if (rec.reaction === 'punishes-haste' && event === 'travel' && c.level >= half(c)) d += 1;
    if (rec.reaction === 'rewards-patience' && event === 'downtime' && !advances) d -= 1;
  }
  return d;
}
function setLevel(c, level) { c.level = Math.max(0, Math.min(c.length, level)); if (c.level >= c.length) c.missed = true; }
// Apply a named host event. Returns { changed, lines } where lines are what the world shows now (in fiction, no counts).
// Does this event concern this subject? Unscoped records (attached before scoping) keep their old behaviour.
function concerns(db, rec, name, at = {}) {
  const sc = rec.scope;
  if (!sc) return true;
  const rooms = new Set([...(sc.rooms || []), ...(sc.routeRooms || [])]);
  if (name === 'travel') return !!at.key && (rooms.has(at.key) || (!!at.from && rooms.has(at.from) && rooms.has(at.key)));
  if (name === 'failed-check' || name === 'noise' || name === 'rest' || name === 'downtime') return !at.key || rooms.has(at.key);
  if (name === 'npc-talk') return (at.names || []).some(n => (sc.actors || []).includes(n));
  if (name === 'spending') return !at.key || !(sc.markets || []).length || sc.markets.includes(at.key);
  return true;
}
function event(db, runId, name, { subjectId = null, notices = null, state = null, at = null } = {}) {
  const out = { changed: false, lines: [], rooms: [] };
  const note = ch => { if (ch?.applied && ch.key && !out.rooms.includes(ch.key)) out.rooms.push(ch.key); };
  if (!enabled() || !Cat.EVENTS.includes(name)) return out;
  const r = root(db, runId, false);
  if (!r) return out;
  for (const rec of Object.values(r.subjects)) {
    if (rec.settled || (subjectId && rec.subject.id !== subjectId)) continue;
    if (at && !concerns(db, rec, name, at)) continue;
    for (const ch of Outcomes.retry(db, rec, state)) { note(ch); out.changed = true; }
    let firstPushed = false, firstLate = false;
    rec.constraints.forEach((c, i) => {
      if (c.missed) return;
      const before = stageOf(c);
      let d = delta(rec, c, name);
      if (i === 1 && c.link === 'feeds' && firstLate) d += 1;
      if (i === 1 && c.link === 'trade-off' && firstPushed) d += 1;
      if (i === 0 && d < 0) firstPushed = true;
      if (!d) return;
      setLevel(c, c.level + d);
      const after = stageOf(c);
      if (i === 0 && (after === 'late' || after === 'missed') && before !== after) firstLate = true;
      if (after === before) return;
      out.changed = true;
      if (after === 'quiet') return;
      const text = c.signs[STAGE_SIGN[after]];
      if (!c.seen.some(s => s.stage === after)) c.seen.push({ stage: after, text });
      out.lines.push(text);
      if (after === 'missed') note(Outcomes.apply(db, runId, rec, c, i, state));
    });
  }
  if (notices && out.lines.length) notices.push(...out.lines);
  return out;
}
// Same, for callers holding only the game state: loads and saves the room database.
function fire(state, name, opts = {}) {
  if (!enabled()) return '';
  const db = JSON.parse(state.getRoomNameDatabase?.() || '{}'), out = event(db, state.getDungeonRunId?.(), name, { state, ...opts });
  if (out.changed) state.setRoomNameDatabase(JSON.stringify(db));
  return out.lines.join(' ');
}
// Completion settles a subject's constraints. A job done earns its client's regard; a quest finished before any of its
// constraints was missed (the boss beaten early) leaves a lasting change that the next composition sees.
function settle(db, runId, subjectId, { client = null } = {}) {
  const rec = enabled() && root(db, runId, false)?.subjects?.[subjectId];
  if (!rec || rec.settled) return false;
  rec.settled = true;
  const missed = rec.constraints.filter(c => c.missed), Campaign = require('./campaignContext');
  if (rec.subject.kind === 'job' && client && !missed.length)
    require('./npcMemory').record(db, runId, client, { id: 'job:' + subjectId, kind: 'job-done', weight: 1, text: `The party finished ${rec.subject.title || 'the job'} on time.` }, { force: true });
  if (rec.subject.kind === 'quest' && rec.constraints.length)
    Campaign.change(db, { id: 'quest:' + subjectId, subject: subjectId, kind: missed.length ? 'won-after-setbacks' : 'beaten-early', opponent: rec.opponent,
      text: missed.length ? `${rec.subject.title} was won, but only after ${missed.map(c => c.title).join(' and ')} slipped away.` :
        `${rec.opponent ? rec.opponent + ' was stopped' : rec.subject.title + ' was won'} before ${rec.constraints.map(c => c.title).join(' or ')} could come to pass.` });
  return true;
}
function live(db, runId) {
  const r = enabled() && root(db, runId, false);
  return r ? Object.values(r.subjects).flatMap(rec => rec.constraints.map(c => ({ rec, c }))) : [];
}
// Residents react: the current authored sign for each constraint that reveals itself through behaviour.
function behaviour(db, runId) {
  return live(db, runId).filter(({ rec, c }) => !rec.settled && c.reveals.includes('npc-behaviour') && stageOf(c) !== 'quiet')
    .map(({ c }) => c.residents[STAGE_SIGN[stageOf(c)]]);
}
function rumours(db, runId) {
  return live(db, runId).filter(({ rec, c }) => !rec.settled && c.reveals.includes('rumour') && stageOf(c) !== 'quiet').map(({ c }) => c.signs[STAGE_SIGN[stageOf(c)]]);
}
// Ordinary stock only. Quest, mission and boss-key items are never repriced.
function priceFactor(db, runId, item, category, geoKey = null) {
  if (!item || require('./districtScarcity').questItem(item)) return 1;
  let f = 1;
  for (const { rec, c } of live(db, runId)) {
    if (rec.settled) continue;
    if (geoKey && rec.scope?.markets?.length && !rec.scope.markets.includes(geoKey)) continue;
    const s = stageOf(c), shows = c.reveals.includes('prices') || (c.missed && c.consequence === 'cost-rise');
    if (!shows || s === 'quiet' || (c.goods !== 'none' && c.goods !== category && !(c.goods === 'other' && !['potion', 'scroll', 'weapon', 'armor'].includes(category)))) continue;
    f = Math.max(f, c.missed && c.consequence === 'cost-rise' ? PRICE.missed : PRICE[s]);
  }
  return f;
}
// Job pay after a miss: reduced but never zero, and only when the constraint's consequence says so. Quest rewards are not routed here.
function pay(db, runId, jobId, owed) {
  if (!(owed > 0)) return owed;
  const rec = enabled() && root(db, runId, false)?.subjects?.[jobId];
  if (!rec || rec.subject.kind !== 'job') return owed;
  const c = rec.constraints.find(c => c.missed && (c.consequence === 'reduced-reward' || c.consequence === 'damaged-goods'));
  const factor = (c ? (c.consequence === 'damaged-goods' ? 0.75 : 0.6) : 1) * (rec.terms?.payFactor || 1);
  return factor < 1 ? Math.max(1, Math.floor(owed * factor)) : owed;
}
// Journal rows: the only place counts appear. Only subjects that have a clock are listed.
function view(db, runId) {
  const rows = [];
  for (const { rec, c } of live(db, runId)) {
    const stage = stageOf(c);
    rows.push({ subject: { kind: rec.subject.kind, id: rec.subject.id, title: rec.subject.title }, label: `${c.kind} pressure`, source: c.source, level: c.level, length: c.length,
      stage: rec.settled ? 'settled' : stage, seen: c.seen.map(s => s.text), consequence: c.missed && c.outcome ? `${c.outcome.type.replace(/-/g, ' ')}. ${c.outcome.lead}` : null,
      fulfillment: rec.fulfillment });
  }
  return rows;
}
module.exports = { concerns, enabled, attach, event, fire, settle, behaviour, rumours, priceFactor, pay, view, stageOf, root, PRICE };
