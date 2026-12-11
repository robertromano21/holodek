'use strict';
// Background authoring of a new district's plan (districtPlan.js) and, with the agenda on, its fiction
// (districtFiction.js), through the living region's job queue. Same contract as the region's other deferred stages:
// the job never blocks a turn; one retry; then a visible notice and an explicit "retry living region". The district
// stays inactive until its plan is accepted: nothing is substituted in the meantime.
const Plan = require('./districtPlan');
const Campaign = require('./campaignContext');
const id = region => `${region.runId}:district`;
const field = (text, label) => String(text || '').match(new RegExp('^' + label + ':[ \\t]*([^\\r\\n]*)', 'm'))?.[1]?.trim() || '';
function inputs(state, db, region, consoleText) {
  const p = region.district, c = region.communities.find(c => c.id === p.communityId);
  const people = p.operators.map(id => region.residents.find(r => r.id === id)).filter(Boolean);
  const campaign = Campaign.gather({ state, db, region, consoleText });
  const Agenda = require('./districtAgenda'), pr = Agenda.PROFILES[p.genre];
  const boss = field(consoleText, 'Next Boss');
  return {
    plan: { genre: p.genre, community: c ? { name: c.name, need: c.need, damage: c.damage } : null, residents: people.map(r => ({ name: r.name, history: r.history })),
      ...(p.authoring.proof ? { proofs: [p.authoring.proof] } : {}), keep: p.authoring.keep || {}, shown: p.authoring.shown || {}, campaign },
    fiction: Agenda.enabled() && !p.agenda?.fiction ? { genre: p.genre, community: c ? { name: c.name, need: c.need } : null, residents: people.map(r => r.name),
      cueKit: pr ? Agenda.kitShape(pr.artGenre, pr.cue.role) : null, boss: boss && !/^none$/i.test(boss) ? boss : null, campaign } : null
  };
}
function start(state, db, region, agent, kick, consoleText, opts = {}) {
  const p = region?.district;
  if (!p || p.plan || p.authoring?.status !== 'pending' || !require('./districtPressure').enabled()) return null;
  const input = inputs(state, db, region, consoleText);
  const job = kick(id(region), async () => {
    const plan = await Plan.author(agent.$, input.plan, opts);
    const fiction = input.fiction ? await require('./districtFiction').author(agent.$, { ...input.fiction, plan }, opts) : null;
    return { ok: true, plan, fiction };
  });
  Object.assign(p.authoring, { status: 'running', startedAt: Date.now() });
  return job.id;
}
function merge(db, region, take, notices) {
  const p = region?.district;
  if (p?.authoring?.status !== 'running') return false;
  const job = take(id(region));
  if (!job) return false;
  const District = require('./districtPressure');
  if (job.value?.ok) {
    try {
      District.install(region, job.value.plan, { origin: p.authoring.legacy ? 'saved-and-authored' : 'authored' });
      if (job.value.fiction) require('./districtAgenda').setFiction({ p }, job.value.fiction);
      Campaign.follow(db, job.value.plan.ties, 'district:' + region.runId);
      p.authoring.ms = job.ms;
      console.info('[DistrictPlan]', JSON.stringify({ phase: 'authored', runId: region.runId, proof: p.plan.proof, issue: p.plan.issue, ties: (p.plan.ties || []).map(t => t.ref), ms: job.ms }));
      return true;
    } catch (error) { job.value = { ok: false, reason: error.message }; }
  }
  p.authoring.tries = (p.authoring.tries || 0) + 1; p.authoring.reason = job.value?.reason || 'invalid answer';
  if (p.authoring.tries < 2) p.authoring.status = 'pending';
  else {
    p.authoring.status = 'failed';
    notices.push(`District error: this region's district could not be authored (${p.authoring.reason}). No district was substituted; the district stays inactive until it is authored. Type "retry living region" to try again.`);
  }
  console.warn('[DistrictPlan]', JSON.stringify({ phase: 'failed', tries: p.authoring.tries, reason: p.authoring.reason }));
  return true;
}
function recover(region, has) {
  const p = region?.district;
  if (p?.authoring?.status === 'running' && !has(id(region))) { p.authoring.status = 'pending'; return true; }
  return false;
}
function retry(region) {
  const p = region?.district;
  if (p?.authoring?.status === 'failed') { Object.assign(p.authoring, { status: 'pending', tries: 0 }); return true; }
  return false;
}
module.exports = { start, merge, recover, retry, inputs, id };
