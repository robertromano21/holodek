'use strict';
// What a missed pressure constraint changes in the world (flag PRESSURE_CONSTRAINTS). Every miss is fail-forward: it
// always leaves its lead in the campaign threads (campaignContext.js), and its consequence goes through the systems that
// already own that part of the world: room hazards for a new obstacle, the room population for a guard in the lair,
// NPC memory for a contact or helper who turns away, job pay for changed terms. Nothing here touches a quest's own
// requirements, items or gate, so the quest stays winnable; a change that needs a room that is not built yet waits as
// pending and is applied when the room exists.
const Campaign = require('./campaignContext');
const coords = key => { const [x, y, z] = String(key).split(',').map(Number); return { x, y, z }; };
const TERMS = 0.8;

function lead(db, rec, c, i) {
  return Campaign.addLead(db, { id: `${rec.subject.id}:${i}`, from: rec.subject.title, subject: rec.subject.id, kind: c.consequence, text: c.lead });
}
// One more guard in the antagonist's lair, through the room population (as quest recovery wardens are added).
function guard(db, rec, i) {
  const key = rec.bossKey, room = key && db[key];
  if (!room) return { type: 'guard', pending: true, key: key || null };
  const I = require('../assets/dungeonInhabitants'), { formatStartingCharacterSheet } = require('./initialGameState');
  const name = `${rec.opponent} sentinel ${String(rec.subject.id).replace(/[^a-z0-9]/gi, '').slice(-6)}${i}`;
  const population = room.inhabitants || I.createPopulation(key, [], { indoor: room.indoor !== false });
  if (population.actors?.[name]) return { type: 'guard', key, name, applied: true };
  const extra = I.createPopulation(key, [{ name, allegiance: 'Hostile', routine: 'guard', encounterId: 'pressure:' + rec.subject.id, job: `guards ${rec.opponent}'s lair`, dialogue: [] }], { indoor: population.indoor });
  for (const a of Object.values(extra.actors)) {
    a.hp = a.maxHp = 18; a.recruitable = false;
    a.sheet = formatStartingCharacterSheet({ Name: a.name, Race: 'Human', Class: 'Fighter', Sex: 'Unknown', Level: 2, HP: a.hp, MaxHP: a.hp, AC: 12, Attack: 2, Damage: 2 }, 6, 'npc').replace('State: Friendly', 'State: Hostile');
  }
  population.actors ||= {}; population.groups ||= [];
  Object.assign(population.actors, extra.actors); population.groups.push(...extra.groups); delete population.placementStamp;
  population.initialSheets = [population.initialSheets, ...Object.values(extra.actors).map(a => a.sheet)].filter(Boolean).join('\n');
  room.inhabitants = population; room.monsters ||= {};
  room.monsters.inRoom = room.monsters.consoleBlock = [room.monsters.inRoom && room.monsters.inRoom !== 'None' ? room.monsters.inRoom : '', ...Object.values(extra.actors).map(a => a.sheet)].filter(Boolean).join('\n');
  return { type: 'guard', key, name, applied: true };
}
// A new hazard through the room-hazard catalogue, in the job's destination or the boss room. The catalogue keeps every
// route open, and each hazard can be crossed, disarmed or gone around.
function obstacle(db, rec, c, state) {
  const key = rec.target || rec.bossKey, d = key && state?.getRoomDungeon?.(coords(key));
  if (!d || !db[key]) return { type: 'obstacle', pending: true, key: key || null, text: c.obstacle };
  if (d.roomHazards?.hazards?.length) return blocked(db, rec, c, key, state);
  delete d.roomHazards;
  const report = require('./roomHazards').install(d, { text: c.obstacle });
  if (!report?.hazards?.length) { if (report) delete d.roomHazards; return { type: 'obstacle', pending: true, key, text: c.obstacle, reason: 'no connected site keeps every route open' }; }
  db[key].roomHazards = d.roomHazards; state.setRoomDungeon(coords(key), d, d.customTiles || []);
  return { type: 'obstacle', key, applied: true, hazards: report.hazards.map(h => h.id) };
}
// The room already has its hazards: the authored lead is posted there once, as a readable notice, instead of waiting forever.
function blocked(db, rec, c, key, state) {
  const id = 'district:pressure:' + rec.subject.id + ':notice', room = db[key];
  room.inscriptions ||= [];
  if (!room.inscriptions.some(r => r.id === id)) room.inscriptions.push({ id, questStoryId: id, mechanismId: id, name: 'pressure notice', title: 'pressure notice',
    type: 'stone_tablet', kind: 'inscription', role: 'lore', motif: 'Eye', chapters: [{ title: 'pressure notice', text: c.lead }] });
  const d = state?.getRoomDungeon?.(coords(key));
  if (d) { require('../assets/questWritings').apply(d, { inscriptions: room.inscriptions.filter(r => r.id === id) }); state.setRoomDungeon(coords(key), d, d.customTiles || []); }
  return { type: 'notice', key, applied: true, alternative: true, reason: 'the room already has its hazards' };
}
function contact(db, runId, rec, c, i) {
  const name = (rec.contacts || [])[0];
  if (!name) return { type: c.consequence, applied: false };
  require('./npcMemory').record(db, runId, name, { id: `pressure:${rec.subject.id}:${i}`, kind: c.consequence, weight: -1, text: c.lead }, { force: true });
  return { type: c.consequence, name, applied: true };
}
function apply(db, runId, rec, c, i, state) {
  lead(db, rec, c, i);
  let change = { type: c.consequence, applied: true };
  if (c.consequence === 'boss-gains-ground') change = guard(db, rec, i);
  else if (c.consequence === 'new-obstacle') change = obstacle(db, rec, c, state);
  else if (c.consequence === 'harder-terms') {
    if (rec.subject.kind === 'job') { rec.terms = { payFactor: TERMS }; change = { type: 'terms', payFactor: TERMS, applied: true }; }
    else change = rec.opponent ? guard(db, rec, i) : obstacle(db, rec, c, state);
  } else if (c.consequence === 'lost-ally' || c.consequence === 'soured-contact') change = contact(db, runId, rec, c, i);
  c.outcome = { type: c.consequence, lead: c.lead, change };
  return change;
}
// Changes that waited for their room are applied once it exists.
function retry(db, rec, state) {
  const done = [];
  rec.constraints.forEach((c, i) => {
    const ch = c.outcome?.change;
    if (!ch?.pending) return;
    c.outcome.change = ch.type === 'guard' ? guard(db, rec, i) : obstacle(db, rec, c, state);
    if (c.outcome.change.applied) done.push(c.outcome.change);
  });
  return done;
}
module.exports = { apply, retry, guard, obstacle, TERMS };
