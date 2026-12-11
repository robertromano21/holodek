'use strict';
// Background authoring of a district's situation (districtSituation.js), through the living region's job queue, after
// the district plan is installed. Same contract as the region's other deferred stages: the job never blocks a turn; one
// retry; then a visible error on the explicit error path and "retry living region". Nothing is substituted: while the
// situation is not authored, the situation layer stays inactive and says so.
const S = require('./districtSituation');
const Play = require('./districtSituationPlay');
const Campaign = require('./campaignContext');
const id = region => `${region.runId}:situation`;
function start(state, db, region, agent, kick, consoleText, opts = {}) {
  const p = region?.district;
  if (!S.enabled() || !p?.plan) return null;
  Play.queue(region);
  const s = p.situation;
  if (!s || s.status !== 'pending') return null;
  const caps = Play.capsFor(state, db, region, consoleText);
  if (!caps) return null;
  const ctx = { caps, plan: p.plan, planNames: S.planNames(p.plan), campaign: Campaign.gather({ state, db, region, consoleText }) };
  const job = kick(id(region), async () => ({ ok: true, plan: await S.author(agent.$, ctx, opts) }));
  // The capabilities the answer was written for are kept, so the merge re-checks it against the same world.
  Object.assign(s, { status: 'running', startedAt: Date.now(), caps });
  return job.id;
}
function merge(db, region, take, notices) {
  const p = region?.district, s = p?.situation;
  if (!S.enabled() || s?.status !== 'running') return false;
  const job = take(id(region));
  if (!job) return false;
  if (job.value?.ok) {
    try {
      Play.install(region, job.value.plan, s.caps);
      Campaign.follow(db, job.value.plan.ties, 'situation:' + region.runId);
      console.info('[DistrictSituation]', JSON.stringify({ phase: 'authored', runId: region.runId, move: p.situation.plan.move, early: p.situation.plan.early.kind, late: p.situation.plan.late.kind, rival: p.situation.plan.rivalKind }));
      return true;
    } catch (error) { job.value = { ok: false, reason: error.message }; }
  }
  s.tries = (s.tries || 0) + 1; s.reason = job.value?.reason || 'invalid answer';
  if (s.tries < 2) s.status = 'pending';
  else {
    s.status = 'failed';
    notices.push(`District situation error: this district's situation could not be authored (${s.reason}). No situation was substituted; the situation stays inactive. Type "retry living region" to try again.`);
  }
  console.warn('[DistrictSituation]', JSON.stringify({ phase: 'failed', tries: s.tries, reason: s.reason }));
  return true;
}
function recover(region, has) {
  const s = region?.district?.situation;
  if (s?.status === 'running' && !has(id(region))) { s.status = 'pending'; return true; }
  return false;
}
function retry(region) {
  const s = region?.district?.situation;
  if (s?.status === 'failed') { Object.assign(s, { status: 'pending', tries: 0 }); return true; }
  return false;
}
module.exports = { start, merge, recover, retry, id };
