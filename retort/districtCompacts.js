'use strict';

// A compact binds one archival record, two residents and two competing services to the accepted regional footprint.
// Proof types are engine receipts (districtPlan.PROOFS), never model output. There are no fixed situations here: every
// name (the trouble, the record, the two desks, the archive documents) comes from the district's model-authored plan,
// saved with the district (districtPlan.js). The retired per-genre compacts live only in tests/fixtures/legacy-district-plans.cjs.
const COMPACT_PROOFS = ['witness', 'survey', 'repair', 'control', 'vigil'];
const isCompact = plan => !!plan && COMPACT_PROOFS.includes(plan.proof);
// Which settings get a compact district at all (flag DISTRICT_COMPACTS). The genre picks the art kit only.
function select(ctx) {
  if (!require('./worldFlags').on('DISTRICT_COMPACTS')) return null;
  if (ctx.setting?.kind === 'children-of-the-grave' && !ctx.homebrew && require('./settingLayer').isCotGPlay()) return 'children-of-the-grave';
  const id = ctx.homebrew && ctx.setting?.genres?.[0];
  return id && id !== 'children-of-the-grave' && Object.hasOwn(require('./genreStoryPalette').PALETTES, id) ? id : null;
}
const the = n => 'the ' + n;
function instruction(b) {
  const {profile,people,source,direct} = b;
  const witness = 'Ask ' + people[0].name + ' about ' + profile.issue + ' before the audience ends, or read the ' + profile.testimony + ' at ' + source + '.';
  const control = 'Set the installed control at ' + direct;
  const item = 'complete the regional repair delivery for ' + people[0].name;
  const survey = 'Verify the marked crossing at ' + direct + ' or read the ' + profile.survey + ' at ' + source + '.';
  const requirements = {
    witness, survey, repair:'Recover the missing part and ' + item + ', or ' + control.toLowerCase() + ' and obtain the ' + profile.countersign + '.',
    control:control + ' for immediate certification, or ' + item + ' and obtain the ' + profile.countersign + '.', vigil:witness + ' ' + control + ', or ' + item + '. Before leaving you may pledge to either desk for one extra crossing. A broken pledge leaves only the public register at the other desk.'
  };
  return 'Read the ' + profile.record + ' at ' + direct + '. ' + requirements[profile.proof] +
    ' After '+(b.p.facts.pledge?'four':'three')+' crossings the first audience closes. A late settlement needs the ' + profile.countersign + ' at ' + source + '. ' +
    'At the district board, type “support ' + b.labels[0] + '” or “support ' + b.labels[1] + '”. The first desk offers shelter, the second local work.';
}
function evidence(b,repair) {
  const f=b.p.facts, mode=b.profile.proof, P=b.profile;
  if (!f.charter) return {missing:'Read the ' + P.record + ' at ' + b.direct + '.'};
  if (f.missed && !f.countersign) return {missing:'The first audience has closed. Read the ' + P.countersign + ' at ' + b.source + '.'};
  const testimony=f.interview || f.deposition, survey=f.tally || f.survey;
  if ((mode==='witness' || mode==='vigil') && !testimony) return {missing:'Seek testimony from ' + b.people[0].name + ' or read the ' + P.testimony + ' at ' + b.source + '.'};
  if (mode==='survey' && !survey) return {missing:'Verify the marked crossing or read the ' + P.survey + ' at ' + b.source + '.'};
  if (['repair','control','vigil'].includes(mode) && !f.control && !repair) return {missing:'Complete the installed control or finish the repair delivery for ' + b.people[0].name + '.'};
  if (mode==='repair' && !repair && !f.countersign) return {missing:'The control bypass needs the ' + P.countersign + '. The regional repair delivery is accepted directly.'};
  if (mode==='control' && !f.control && !f.countersign) return {missing:'The parts delivery needs the ' + P.countersign + '. A verified control setting is accepted directly.'};
  return { proof:{record:f.charter, ...(testimony?{testimony}:{}), ...(survey?{survey}:{}),
    ...(f.control?{control:f.control}:{}), ...(repair?{repair:repair.receipt}:{}), ...(f.countersign?{countersign:f.countersign}:{})} };
}
function writings(b,key,sign) {
  const P=b.profile;
  if (key===b.direct) return [sign(b,'charter',P.record,b.c.damage + ' ' + b.people[1].history),
    sign(b,'marker','district route marker',instruction(b))];
  if (key!==b.source) return [];
  return [sign(b,'countersign',P.countersign,b.c.purpose + ' ' + b.people[1].history),
    ...(['witness','vigil'].includes(P.proof)?[sign(b,'deposition',P.testimony,b.people[0].name + ': ' + b.people[0].history)]:[]),
    ...(P.proof==='survey'?[sign(b,'survey',P.survey,b.people[1].name + ': ' + b.people[1].history)]:[])];
}
// Kit shapes for the board-side object and the two desks, from the district's art genre.
function shape(b,index) {
  const kits=require('../assets/genreKits'), art=b.artGenre || b.p.genre, kit=kits.GENRES[art];
  if (!kit) return null;
  const candidates=(index===null?kit.building:kit.props).filter(s=>kits.OWNER[s]?.includes(art));
  return candidates[index===null?0:index] || candidates[0];
}
// Command recognition for one district's plan.
function reads(plan) {
  const out = new Set();
  if (!plan) return out;
  for (const k of ['record','testimony','survey','countersign','closure']) if (plan[k]) out.add(plan[k]);
  for (const s of plan.services || []) out.add(s + ' register');
  return out;
}
function topics(plan) { return plan ? [plan.issue, ...(plan.topics || [])].filter(Boolean) : []; }
function action(plan, input) {
  if (!plan) return null;
  for (const verb of ['support', 'give priority to', ...(plan.actions || [])]) {
    if (input === verb) return { verb, target: '' };
    if (input.startsWith(verb + ' ')) return { verb, target: input.slice(verb.length + 1).replace(/^the /, '') };
  }
  return null;
}
function matches(input, plan){
  if (!plan) return false;
  const read=/^(?:read|inspect|examine|check|consult) (?:the )?(.+)$/.exec(input);
  if(read)return reads(plan).has(read[1]);
  if (/^pledge (?:the [\p{L}\p{N}' -]+ )?to(?: |$)/u.test(input) || action(plan, input)) return true;
  const issue=/^(?:ask|interview|question) .+ about (.+)$/.exec(input)?.[1];
  return topics(plan).includes(issue);
}
module.exports={COMPACT_PROOFS,isCompact,select,instruction,evidence,writings,shape,reads,topics,action,matches};
