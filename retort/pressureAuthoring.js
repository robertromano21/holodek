'use strict';
// Model-composed pressure for the live quest (its boss's agenda) and for accepted jobs (flag PRESSURE_CONSTRAINTS),
// through the living region's job queue. A subject is queued once; its composition (pressureComposition.js) is authored
// in the background with the real campaign context and attached when accepted. One retry, then a visible notice and an
// explicit "retry living region": nothing is substituted. The quest system owns quests: this never writes a quest.
// Saved as the optional db['0,0,0'].pressureAuthoring = { version, runId, requests: { [subjectId]: request } }.
const { createHash } = require('node:crypto');
const PC = require('./pressureConstraints');
const Campaign = require('./campaignContext');
const hash = s => createHash('sha1').update(String(s)).digest('hex').slice(0, 10);
const meaningful = v => typeof v === 'string' && v.trim() && !/^(none|null|undefined|unknown)$/i.test(v.trim());
const NO_OPPONENT = ['delivery', 'escort', 'rescue', 'retrieval', 'open-ended'];
// Where a subject's pressure lives: the district rooms and the boss lair for a quest, the job's destination and its
// client's community for a job; the actors are the opponent, the contacts and the residents of those communities.
function scopeOf(db, r) {
  const region = db?.['0,0,0']?.livingRegion, rooms = new Set(), actors = new Set([r.opponent, ...(r.contacts || [])].filter(Boolean));
  const D = require('./districtPressure'), b = region && D.binding(region);
  if (r.subject.kind === 'quest' && b) for (const k of [b.home, b.direct, b.source]) rooms.add(k);
  if (r.bossKey) rooms.add(r.bossKey);
  if (r.target) rooms.add(r.target);
  for (const c of region?.communities || []) {
    const here = c.anchor?.key && rooms.has(c.anchor.key);
    const client = region.residents.filter(x => x.homeCommunityId === c.id && (r.contacts || []).includes(x.name)).length > 0;
    if (here || client) { if (c.anchor?.key) rooms.add(c.anchor.key); for (const x of region.residents.filter(x => x.homeCommunityId === c.id)) actors.add(x.name); }
  }
  if (b && r.subject.kind === 'quest') for (const x of b.people) actors.add(x.name);
  const list = [...rooms];
  return { rooms: list, routeRooms: list, markets: list, actors: [...actors] };
}
function store(db, runId, create) {
  const r = db?.['0,0,0'];
  if (!r) return null;
  if (r.pressureAuthoring?.runId !== runId) { if (!create) return null; r.pressureAuthoring = { version: 1, runId, requests: {} }; }
  return r.pressureAuthoring;
}
const jobKey = (runId, sid) => `${runId}:pressure:${sid}`;
function jobType(m) {
  if (m.type === 'delivery' || m.dispatchItem) return { jobType: 'delivery', fulfillments: ['delivery', 'open-ended'] };
  if (m.source === 'engine-resident-favor-v1' || m.type === 'resident-favor') return { jobType: 'favor', fulfillments: ['retrieval', 'escort', 'rescue', 'delivery', 'open-ended'] };
  return { jobType: 'contract', fulfillments: ['retrieval', 'delivery', 'open-ended'] };
}
function quest(consoleText) {
  const F = Campaign.field, title = F(consoleText, 'Current Quest');
  if (!meaningful(title)) return null;
  const boss = F(consoleText, 'Next Boss'), coords = F(consoleText, 'Boss Room Coordinates');
  let bossKey = null; try { bossKey = meaningful(coords) ? require('../assets/dungeonInhabitants').roomKey(coords) : null; } catch {}
  const details = ['Next Artifact', 'Next Boss Room'].map(l => F(consoleText, l)).filter(meaningful);
  return { subject: { kind: 'quest', id: 'quest:' + hash(title), title, description: details.join('; ') || null, ...(meaningful(boss) ? {} : { fulfillments: NO_OPPONENT }) },
    opponent: meaningful(boss) ? boss : null, contacts: [], target: null, bossKey };
}
function jobs(db) {
  return Object.values(db).flatMap(r => Object.values(r?.minorMissions || {})).filter(m => m.status === 'accepted').map(m => {
    const t = jobType(m), client = m.patron || m.recipient || null;
    return { subject: { kind: 'job', id: m.id, title: m.title || m.description || m.id, description: m.description || m.requestDescription || null, ...t },
      opponent: null, contacts: client ? [client] : [], target: m.roomKey || null, bossKey: null, client };
  });
}
// Per turn: queue what needs a composition; settle a quest the quest system has moved past.
function scan(state, db, consoleText) {
  if (!PC.enabled()) return false;
  const runId = state.getDungeonRunId?.(), s = store(db, runId, true), attached = PC.root(db, runId, false)?.subjects || {};
  let changed = false;
  const q = quest(consoleText);
  for (const rec of Object.values(attached)) if (rec.subject.kind === 'quest' && !rec.settled && rec.subject.id !== q?.subject.id) changed = PC.settle(db, runId, rec.subject.id) || changed;
  for (const item of [q, ...jobs(db)].filter(Boolean)) {
    if (s.requests[item.subject.id] || attached[item.subject.id]) continue;
    s.requests[item.subject.id] = { ...item, status: 'queued', tries: 0, at: Date.now() }; changed = true;
  }
  return changed;
}
function start(state, db, agent, kick, consoleText, opts = {}) {
  if (!PC.enabled()) return [];
  const runId = state.getDungeonRunId?.(), s = store(db, runId, false), started = [];
  if (!s) return started;
  for (const r of Object.values(s.requests).filter(r => r.status === 'queued')) {
    const campaign = Campaign.gather({ state, db, consoleText }), genre = campaign.genre || 'unknown';
    const ctx = { genre, subject: r.subject, opponent: r.opponent, contacts: r.contacts, campaign };
    started.push(kick(jobKey(runId, r.subject.id), async () => ({ ok: true, composition: await require('./pressureComposition').author(agent.$, ctx, opts), genre })).id);
    Object.assign(r, { status: 'running', startedAt: Date.now() });
  }
  return started;
}
function merge(state, db, take, notices) {
  const runId = state.getDungeonRunId?.(), s = store(db, runId, false);
  let changed = false;
  if (!s) return changed;
  for (const r of Object.values(s.requests).filter(r => r.status === 'running')) {
    const job = take(jobKey(runId, r.subject.id));
    if (!job) continue;
    changed = true;
    if (job.value?.ok) {
      try {
        PC.attach(db, runId, r.subject, job.value.composition, { opponent: r.opponent, contacts: r.contacts, target: r.target, bossKey: r.bossKey, genre: job.value.genre, scope: scopeOf(db, r) });
        Campaign.follow(db, job.value.composition.ties, r.subject.id);
        Object.assign(r, { status: 'authored', ms: job.ms });
        console.info('[PressureComposition]', JSON.stringify({ phase: 'attached', subject: r.subject.id, kind: r.subject.kind, constraints: job.value.composition.constraints.map(c => `${c.kind}/${c.source}/${c.consequence}`), ties: (job.value.composition.ties || []).map(t => t.ref) }));
        continue;
      } catch (error) { job.value = { ok: false, reason: error.message }; }
    }
    r.tries = (r.tries || 0) + 1; r.reason = job.value?.reason || 'invalid answer';
    if (r.tries < 2) r.status = 'queued';
    else { r.status = 'failed'; notices.push(`Pressure error: the ${r.subject.kind} "${r.subject.title}" could not be given its pressure (${r.reason}). No pressure was substituted. Type "retry living region" to try again.`); }
  }
  return changed;
}
function recover(state, db, has) {
  const s = store(db, state.getDungeonRunId?.(), false);
  let changed = false;
  for (const r of Object.values(s?.requests || {})) if (r.status === 'running' && !has(jobKey(s.runId, r.subject.id))) { r.status = 'queued'; changed = true; }
  return changed;
}
function retry(state, db) {
  const s = store(db, state.getDungeonRunId?.(), false);
  let changed = false;
  for (const r of Object.values(s?.requests || {})) if (r.status === 'failed') { Object.assign(r, { status: 'queued', tries: 0 }); changed = true; }
  return changed;
}
module.exports = { scan, start, merge, recover, retry, quest, jobs, jobType, store };
