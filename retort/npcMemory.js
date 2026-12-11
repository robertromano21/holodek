'use strict';
// NPC memory (flag NPC_MEMORY): a host-written record of the party's committed choices that affected a resident.
// Dialogue reads it as part of the resident's recollection; shop offers read its attitude to adjust prices.
// Saved as the optional db['0,0,0'].npcMemory = { runId, actors: { [name]: { events: [...] } } }. Only named host
// events write it (district decisions and missed shifts); free text and helpers cannot.
const Flags = require('./worldFlags');
const enabled = () => Flags.on('NPC_MEMORY');
const STEP = 0.1, LIMIT = 2;
function store(db, runId, create) {
  const root = db?.['0,0,0'];
  if (!root) return null;
  if (root.npcMemory?.runId !== runId) { if (!create) return null; root.npcMemory = { runId, actors: {} }; }
  return root.npcMemory;
}
// Idempotent by event id. weight: +1 grateful, -1 resentful.
// force: a host system with its own flag (pressure constraints) records a committed event even when NPC_MEMORY is off;
// attitude-driven prices and dialogue still follow NPC_MEMORY.
function record(db, runId, name, event, { force = false } = {}) {
  if ((!enabled() && !force) || !name || !event?.id) return false;
  const m = store(db, runId, true), a = m.actors[name] ||= { events: [] };
  if (a.events.some(e => e.id === event.id)) return false;
  a.events.push({ id: event.id, kind: event.kind, weight: Math.sign(event.weight || 0), text: event.text });
  if (a.events.length > 24) a.events.shift();
  return true;
}
function attitude(db, runId, name) {
  const a = enabled() && store(db, runId, false)?.actors?.[name];
  if (!a) return 0;
  return Math.max(-LIMIT, Math.min(LIMIT, a.events.reduce((n, e) => n + e.weight, 0)));
}
const mood = n => n > 0 ? 'grateful' : n < 0 ? 'resentful' : 'even';
// Prices: a grateful resident sells cheaper and pays more; a resentful one the reverse. Off or unknown: unchanged.
function price(db, runId, name, base) { const n = attitude(db, runId, name); return n ? Math.max(1, Math.round(base * (1 - STEP * n))) : base; }
function sale(db, runId, name, base) { const n = attitude(db, runId, name); return n ? Math.max(1, Math.floor(base * (1 + STEP * n))) : base; }
function recollection(db, runId, name) {
  const a = enabled() && store(db, runId, false)?.actors?.[name];
  if (!a?.events.length) return null;
  const n = attitude(db, runId, name);
  return { attitude: mood(n), remembers: a.events.slice(-3).map(e => e.text) };
}
// District decisions as named host events (called by the district agenda's host sync).
function fromDistrict(db, b) {
  if (!enabled() || !b?.p) return false;
  const run = b.p.runId, [witness, operator] = b.people.map(r => r.name);
  let changed = false;
  if (b.p.first !== null) {
    const chosen = b.labels[b.p.first], other = b.labels[1 - b.p.first], gain = b.people[b.p.first].name, lose = b.people[1 - b.p.first].name;
    changed = record(db, run, gain, { id: `district:${run}:choice`, kind: 'district-choice', weight: 1, text: `The party gave the ${chosen} priority over the ${other}.` }) || changed;
    changed = record(db, run, lose, { id: `district:${run}:choice`, kind: 'district-choice', weight: -1, text: `The party passed over the ${other} for the ${chosen}.` }) || changed;
  }
  if (b.p.facts.missed) changed = record(db, run, witness, { id: `district:${run}:missed`, kind: 'district-missed', weight: -1,
    text: 'The party let the moment pass before the decision.' }) || changed;
  if (b.p.both) changed = record(db, run, operator, { id: `district:${run}:both`, kind: 'district-both', weight: 1, text: 'The party came back and opened both services.' }) || changed;
  return changed;
}
module.exports = { enabled, record, attitude, mood, price, sale, recollection, fromDistrict, STEP, LIMIT };
