'use strict';
// Situations: the genre-independent gameplay layer over a district (flag DISTRICT_SITUATIONS, on top of DISTRICT_PRESSURE).
//
// One plan structure for every genre. Retort composes it from retort enums bound to the real ids of this region: which
// named actor pursues its own goal and what move it will make, what the party can try before that move (the early
// branch), what different source of proof, resource or relationship recovers it afterwards (the late branch), what the
// missed window visibly changes (and a validated alternative when that cannot be placed), who the rival is, and what
// the committed decision changes in a second community. The host owns every effect.
//
// Genre never selects a scenario. The mechanics offered to the model are the capabilities of this generated setting:
// whether the district is decided by records and testimony or by controls and repairs, whether a hazard, a control, a
// delivery, services, a quest boss, a minion or a job's own opposition exist here, and which communities are reachable.
// A blend offers the union of what its world actually has.
//
// Saved as district.situation = { version, status, tries, reason, plan, state }. Nothing here limits text length; an
// answer that fails validation is repaired through precise retries, and a situation that cannot be authored is a
// visible failure with an explicit retry, never a substitute.
const fs = require('node:fs'), path = require('node:path');
const Flags = require('./worldFlags');
const Repair = require('./generationRepair');
const Campaign = require('./campaignContext');
const Plan = require('./districtPlan');
const directory = path.join(__dirname, '..', 'data'), FILE = 'recent-district-situations.json', KEEP = 24;
const enabled = () => Flags.on('DISTRICT_SITUATIONS') && require('./districtPressure').enabled();

// ---------- Enums (engine mechanics, not fiction) ----------
const MOVES = {
  'relocate-witness': 'The actor takes the first resident (the witness) away from the board to another district room, so their account can only be heard there.',
  'file-competing-record': 'The actor files a competing record at the board; the party must then weigh it against the archive documents.',
  'withhold-service': 'The actor makes one desk withhold its service until the party recovers the situation.',
  'redirect-delivery': 'The actor redirects the repair delivery: the part is no longer where the request said, and must be recovered from the new place.'
};
const INTERVENTIONS = {
  'protect-testimony': { source: 'evidence', needs: ['testimony'], about: 'Secure the witness\'s account before the actor can move it or silence it (the account is recorded as protected).' },
  'challenge-filed-account': { source: 'evidence', needs: ['records'], about: 'Challenge a filed account with the independent record from the archive.' },
  'verify-evidence': { source: 'evidence', needs: ['survey'], about: 'Verify the independent tally or survey (cross the marked hazard, or read it at the archive).' },
  'work-control': { source: 'control', needs: ['control'], about: 'Work the installed control at the direct stop.' },
  'recover-part': { source: 'resource', needs: ['delivery'], about: 'Recover the part the first resident needs and bring it to them.' },
  'negotiate-access': { source: 'relationship', needs: ['desks'], about: 'Negotiate access with one of the desks\' operators, face to face.' },
  'redirect-crew': { source: 'relationship', needs: ['crew'], about: 'Redirect the crew or carriers: send word through the second resident before the actor acts.' },
  'earn-favor': { source: 'relationship', needs: ['favor'], about: 'Earn a favor: finish the second resident\'s own request, which is verified by its receipt.' },
  'transfer-item': { source: 'resource', needs: ['goods'], about: 'Hand over an item the party carries to the actor or the affected resident (a verified handoff).' }
};
const SOURCES = ['evidence', 'control', 'resource', 'relationship'];
const MISS_EFFECTS = {
  'notice-posted': 'A notice appears at the board saying what the missed move cost.',
  'record-defaced': 'The situation\'s own object at the board is defaced or broken.',
  'witness-gone': 'The affected resident is no longer at the board; they can be found where they went.',
  'service-withheld': 'One desk withholds its service.',
  'hazard-appears': 'A new hazard appears on the direct route (only in a room that has no hazard yet).'
};
const ALTERNATIVES = ['notice-posted', 'record-defaced', 'service-withheld'];
const SECOND_EFFECTS = {
  introduction: 'Someone in the second community introduces themselves (or refuses to) because of the decision.',
  service: 'A service in the second community is offered or withheld because of the decision.',
  permission: 'A permission in the second community is granted or denied because of the decision.',
  offer: 'A local offer in the second community changes because of the decision.',
  'resident-action': 'A resident of the second community acts differently because of the decision.'
};
const RIVALS = {
  'quest-boss': 'The main quest\'s boss, named on the console\'s Next Boss line. The default for the main quest; the quest system owns it.',
  'boss-minion': 'A real resident or actor who serves the main quest\'s boss; tied to the boss, which stays owned by the quest system.',
  'job-rival': 'A job\'s or side quest\'s own opposition, a real named actor, which never replaces the main quest\'s boss.',
  none: 'No rival takes part in this situation.'
};
const RECORD_PROOFS = ['witness', 'survey', 'dispatch'];
const WORK_PROOFS = ['repair', 'control', 'supply', 'vigil'];

const norm = v => String(v ?? '').trim().toLowerCase();
const meaningful = v => typeof v === 'string' && v.trim() && !/^(none|null|undefined|unknown|n\/a|tbd|-)$/i.test(v.trim());
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} '’-]*$/u;
const bad = (issues, at, expected, actual, message) => issues.push(Repair.issue(at, expected, actual, message));

// ---------- Capabilities of this generated setting ----------
// Everything the situation may bind to, from the region, its rooms and the campaign. ctx.rooms: { [key]: dungeon }.
function capabilities(region, db, { consoleText = '', rooms = {} } = {}) {
  const D = require('./districtPressure'), b = D.binding(region);
  if (!b) return null;
  const p = b.p, proof = p.plan.proof;
  const genres = db?.['0,0,0']?.setting?.genres || (region.setting === 'children-of-the-grave' ? ['children-of-the-grave'] : []);
  const districtRooms = [b.home, b.direct, b.source];
  const hazard = !!rooms[b.direct]?.roomHazards?.hazards?.length;
  const control = !!db?.[b.direct]?.puzzleMechanism;
  const communities = (region.communities || []).filter(c => c.id !== p.communityId).map(c => ({ id: c.id, name: c.name, anchor: c.anchor?.key || null,
    reachable: !!c.anchor?.key && c.anchor.status !== 'abandoned', residents: region.residents.filter(r => r.homeCommunityId === c.id).map(r => ({ id: r.id, name: r.name })) }));
  const actors = b.people.map((r, i) => ({ id: r.id, name: r.name, role: i ? 'second resident' : 'first resident (witness)', history: r.history || null,
    goalItem: r.goal?.item || null, community: b.c.id }));
  const boss = Campaign.field(consoleText, 'Next Boss');
  const missions = Object.values(db || {}).flatMap(r => Object.values(r?.minorMissions || {})).filter(m => ['accepted', 'offered'].includes(m.status));
  const jobRivals = [];
  for (const m of missions) for (const o of (m.conditions?.length ? m.conditions : [m.objective]).filter(Boolean))
    if (o.kind === 'defeat' && meaningful(o.target)) jobRivals.push({ id: 'job:' + m.id + ':' + o.target, name: o.target, subject: m.id, subjectTitle: m.title || null });
  for (const r of region.residents) for (const rel of r.relationships || []) if (rel.kind === 'rival') {
    const other = region.residents.find(x => x.id === rel.target);
    if (other) jobRivals.push({ id: 'resident:' + other.id, name: other.name, subject: 'resident:' + r.id, subjectTitle: `${r.name}'s rival` });
  }
  const minions = meaningful(boss) ? region.residents.filter(r => r.name !== boss).map(r => ({ id: 'resident:' + r.id, name: r.name })) : [];
  const rivalKinds = [...(meaningful(boss) ? ['quest-boss'] : []), ...(minions.length ? ['boss-minion'] : []), ...(jobRivals.length ? ['job-rival'] : []), 'none'];
  const caps = {
    testimony: true, records: true, survey: proof === 'dispatch' || proof === 'survey' || RECORD_PROOFS.includes(proof) && proof !== 'witness',
    control: control && WORK_PROOFS.includes(proof), delivery: !!b.people[0]?.goal?.item,
    desks: true, crew: true, favor: true, goods: region.residents.some(r => r.goal?.item)
  };
  const interventions = Object.keys(INTERVENTIONS).filter(k => INTERVENTIONS[k].needs.every(n => caps[n]));
  const moves = Object.keys(MOVES).filter(m => m === 'redirect-delivery' ? caps.delivery : m === 'withhold-service' ? caps.desks : true);
  const destinations = { 'relocate-witness': [b.direct, b.source], 'redirect-delivery': [b.source, b.direct], 'file-competing-record': ['board'], 'withhold-service': ['0', '1'] };
  return {
    genre: p.genre, genres, blend: genres.length > 1, cotg: genres.includes('children-of-the-grave') || region.setting === 'children-of-the-grave',
    proof, family: RECORD_PROOFS.includes(proof) ? 'records' : WORK_PROOFS.includes(proof) ? 'works' : 'records',
    community: { id: b.c.id, name: b.c.name, fixture: b.c.fixture?.name || null }, rooms: { home: b.home, direct: b.direct, archive: b.source }, districtRooms,
    hazard, control, actors, desks: b.labels, goods: [...new Set(region.residents.map(r => r.goal?.item).filter(Boolean))],
    communities, boss: meaningful(boss) ? boss : null, minions, jobRivals: [...new Map(jobRivals.map(j => [j.id, j])).values()], rivalKinds,
    caps, interventions, moves, destinations,
    sources: [...new Set(interventions.map(k => INTERVENTIONS[k].source))]
  };
}

// ---------- Schema ----------
function parameters(ctx) {
  const C = require('./generationContracts'), caps = ctx.caps, ids = list => C.choice(list.length ? list : ['none']);
  const rivalActors = ['none', ...(caps.boss ? ['boss:' + caps.boss] : []), ...caps.minions.map(m => m.id), ...caps.jobRivals.map(j => j.id)];
  const targets = [...new Set(Object.values(caps.destinations).flat())];
  const reserved = [...new Set([...(ctx.planNames || []), 'district board', 'district route marker'].map(String))];
  const reservedRule = 'Invent a new name; do not use any of these existing district names: ' + JSON.stringify(reserved) + '.';
  const text = d => C.text(undefined, d), name = d => C.text(undefined, d + ' Typed by the player: letters, digits, spaces, hyphens and apostrophes only. ' + reservedRule);
  return {
    actor: { ...ids(caps.actors.map(a => a.id)), description: 'The named actor who pursues its own goal: ' + caps.actors.map(a => `${a.id} = ${a.name} (${a.role})`).join('; ') },
    objective: text('What that actor wants for itself in this trouble, in the fiction.'),
    move: { ...C.choice(caps.moves), description: 'The move the actor will make if the party does not intervene. ' + caps.moves.map(m => `${m}: ${MOVES[m]}`).join(' ') },
    moveTarget: { ...ids(targets), description: 'Where the move goes. relocate-witness: ' + caps.destinations['relocate-witness'].join('|') + '; redirect-delivery: ' + caps.destinations['redirect-delivery'].join('|') + '; file-competing-record: board; withhold-service: 0 (first desk) or 1 (second desk).' },
    signName: name('The name of the sign that shows, before the move, what the actor is about to do. Name the observable sign itself, not an existing community, place, desk or record.'),
    sign: text('What that sign shows: an observable warning of the actor\'s move, naming the actor.'),
    moveText: text('What the party sees and reads once the actor has made its move.'),
    early: { type: { kind: { ...C.choice(caps.interventions), description: 'What the party can try before the actor moves. Sources of the available interventions: ' + interventionSources(caps) + '. ' + caps.interventions.map(k => `${k}: ${INTERVENTIONS[k].about}`).join(' ') },
      verb: name('The phrase the player types to try it. ' + VERB_RULE), text: text('What happens when the party succeeds, in the fiction.') } },
    late: { type: { kind: { ...C.choice(caps.interventions), description: 'The recovery after the actor has moved. Choose a kind from a different source group than early.kind. ' + interventionSources(caps) + '.' },
      verb: name('The phrase the player types to recover, different from the early verb. ' + VERB_RULE), text: text('What the recovery achieves, in the fiction.') } },
    missEffect: { ...C.choice(Object.keys(MISS_EFFECTS)), description: 'What the missed window visibly changes. ' + Object.entries(MISS_EFFECTS).map(([k, v]) => `${k}: ${v}`).join(' ') },
    missText: text('What the party sees when the window is missed.'),
    alternative: { ...C.choice(ALTERNATIVES), description: 'Applied once instead, only if the miss effect cannot be placed (for example a hazard in a room that already has one).' },
    rivalKind: { ...C.choice(caps.rivalKinds), description: 'Who opposes the party here. ' + caps.rivalKinds.map(k => `${k}: ${RIVALS[k]}`).join(' ') },
    rivalActor: { ...ids(rivalActors), description: 'The rival\'s real id. quest-boss: ' + (caps.boss ? 'boss:' + caps.boss : 'none') + '; boss-minion: ' + (caps.minions.map(m => m.id + ' = ' + m.name).join('; ') || 'none') + '; job-rival: ' + (caps.jobRivals.map(j => j.id + ' = ' + j.name).join('; ') || 'none') + '; none: none.' },
    rivalAim: text('What the rival wants from this situation, in the fiction. Write "none" when there is no rival.'),
    secondCommunity: { ...ids(caps.communities.filter(c => c.reachable).map(c => c.id)), description: 'The other community that will remember the decision: ' + (caps.communities.map(c => `${c.id} = ${c.name}${c.reachable ? '' : ' (not reachable)'}`).join('; ') || 'none') },
    secondEffect: { ...C.choice(Object.keys(SECOND_EFFECTS)), description: 'What the decision changes there. ' + Object.entries(SECOND_EFFECTS).map(([k, v]) => `${k}: ${v}`).join(' ') },
    secondFirstText: text(`What the second community shows when the party gave the first desk (${caps.desks[0]}) priority.`),
    secondSecondText: text(`What the second community shows when the party gave the second desk (${caps.desks[1]}) priority.`),
    leadName: name('The name of the lead the decision leaves open for pursuit. Name the unresolved clue or question itself, not an existing community, place, desk or record. It must differ from signName.'),
    lead: text('The lead itself: what remains to be found out or settled after the decision.'),
    companionReaction: text('A brief reaction from a companion who has a stake in this community, when they witness the decision.'),
    ties: Campaign.tieParameters(ctx.campaign || {})
  };
}

// ---------- Validation ----------
function check(v, ctx) {
  const issues = [], caps = ctx.caps;
  if (!v || typeof v !== 'object' || Array.isArray(v)) { bad(issues, '$', 'one JSON object', typeof v, 'Expected one JSON object.'); return issues; }
  const str = (k, val = v[k]) => { if (typeof val !== 'string' || !val.trim()) bad(issues, '$.' + k, 'a non-blank answer', JSON.stringify(val), `${k} must be written in the fiction.`); };
  const named = (k, val = v[k]) => {
    if (typeof val !== 'string' || !val.trim()) return;
    const n = norm(val);
    if (!NAME.test(n)) bad(issues, '$.' + k, 'letters, digits, spaces, hyphens or apostrophes', val, `${k} is typed or read as a name: no punctuation.`);
    if (n.startsWith('the ')) bad(issues, '$.' + k, 'a name without a leading "the"', val, `${k} must not start with "the".`);
  };
  if (!caps.actors.some(a => a.id === v.actor)) bad(issues, '$.actor', caps.actors.map(a => a.id).join('|'), String(v.actor), 'actor must be the id of one of this district\'s residents.');
  str('objective');
  if (!caps.moves.includes(v.move)) bad(issues, '$.move', caps.moves.join('|'), String(v.move), 'move must be one of the moves this setting supports.');
  else if (!(caps.destinations[v.move] || []).includes(v.moveTarget)) issues.push({ path:'$.moveTarget', choices:caps.destinations[v.move] || [], message:`${v.move} goes to one of: ${(caps.destinations[v.move] || []).join(', ')}.` });
  for (const k of ['signName', 'sign', 'moveText', 'missText', 'lead', 'companionReaction']) str(k);
  named('signName'); named('leadName'); str('leadName');
  for (const [branch, val] of [['early', v.early], ['late', v.late]]) {
    if (!val || typeof val !== 'object') { bad(issues, '$.' + branch, 'an object with kind, verb and text', typeof val, `${branch} must give kind, verb and text.`); continue; }
    if (!caps.interventions.includes(val.kind)) bad(issues, `$.${branch}.kind`, caps.interventions.join('|'), String(val.kind), `${branch}.kind must be an intervention this setting supports.`);
    if (typeof val.verb !== 'string' || !val.verb.trim()) bad(issues, `$.${branch}.verb`, 'a non-blank phrase', JSON.stringify(val.verb), `${branch}.verb is typed by the player.`);
    else {
      const n = norm(val.verb);
      if (!NAME.test(n)) bad(issues, `$.${branch}.verb`, 'plain words', val.verb, `${branch}.verb is typed by the player: no punctuation.`);
      if (/^(?:read|inspect|examine|check|consult|ask|interview|question|support|give priority|pledge|spend|pursue|resolve|negotiate access to|hand)\b/.test(n))
        bad(issues, `$.${branch}.verb`, 'a phrase the host does not already use', val.verb, `${branch}.verb cannot start with a word the host already uses for another command (read, inspect, ask, support, pledge, spend, pursue, resolve, negotiate access to, hand...).`);
    }
    if (typeof val.text !== 'string' || !val.text.trim()) bad(issues, `$.${branch}.text`, 'a non-blank answer', JSON.stringify(val.text), `${branch}.text must be written in the fiction.`);
  }
  if (v.early?.verb && v.late?.verb && norm(v.early.verb) === norm(v.late.verb)) bad(issues, '$.late.verb', 'a phrase different from the early one', v.late.verb, 'The early and late branches are different actions: give the recovery its own phrase.');
  const es = INTERVENTIONS[v.early?.kind]?.source, ls = INTERVENTIONS[v.late?.kind]?.source;
  if (es && ls && es === ls) bad(issues, '$.late.kind', 'a recovery from a different source than ' + es, v.late.kind, `The late recovery must require a different source of proof, resource or relationship: the early intervention draws on ${es}; choose a late kind whose source is ${SOURCES.filter(s => s !== es && caps.sources.includes(s)).join(' or ') || 'different'}.`);
  if (!Object.hasOwn(MISS_EFFECTS, v.missEffect)) bad(issues, '$.missEffect', Object.keys(MISS_EFFECTS).join('|'), String(v.missEffect), 'missEffect must be one of the listed effects.');
  if (v.missEffect === 'hazard-appears' && !caps.districtRooms.includes(caps.rooms.direct)) bad(issues, '$.missEffect', 'an effect that can be placed', v.missEffect, 'The direct stop is not built.');
  if (!ALTERNATIVES.includes(v.alternative)) bad(issues, '$.alternative', ALTERNATIVES.join('|'), String(v.alternative), 'alternative must be one of the listed alternatives.');
  if (v.alternative === v.missEffect) bad(issues, '$.alternative', 'an alternative different from the miss effect', v.alternative, 'The alternative is used when the miss effect cannot be placed, so it must be a different effect.');
  // Rival binding.
  if (!caps.rivalKinds.includes(v.rivalKind)) bad(issues, '$.rivalKind', caps.rivalKinds.join('|'), String(v.rivalKind), 'rivalKind must be one of the rival choices this campaign offers.');
  else {
    const want = v.rivalKind === 'quest-boss' ? ['boss:' + caps.boss] : v.rivalKind === 'boss-minion' ? caps.minions.map(m => m.id) : v.rivalKind === 'job-rival' ? caps.jobRivals.map(j => j.id) : ['none'];
    if (!want.includes(v.rivalActor)) bad(issues, '$.rivalActor', want.join('|'), String(v.rivalActor), `${v.rivalKind} binds to one of: ${want.join(', ')}.`);
    if (v.rivalKind === 'boss-minion' && caps.boss && typeof v.rivalAim === 'string' && !norm(v.rivalAim).includes(norm(caps.boss)))
      bad(issues, '$.rivalAim', `an aim that ties the minion to ${caps.boss}`, v.rivalAim, `A boss minion serves the main quest's boss: name ${caps.boss} in rivalAim.`);
  }
  str('rivalAim');
  // Second community.
  const second = caps.communities.find(c => c.id === v.secondCommunity);
  if (!second || !second.reachable) bad(issues, '$.secondCommunity', caps.communities.filter(c => c.reachable).map(c => c.id).join('|') || 'none', String(v.secondCommunity), 'secondCommunity must be the id of another reachable community.');
  if (!Object.hasOwn(SECOND_EFFECTS, v.secondEffect)) bad(issues, '$.secondEffect', Object.keys(SECOND_EFFECTS).join('|'), String(v.secondEffect), 'secondEffect must be one of the listed effects.');
  str('secondFirstText'); str('secondSecondText');
  if (v.secondFirstText && norm(v.secondFirstText) === norm(v.secondSecondText)) bad(issues, '$.secondSecondText', 'a different consequence for the other choice', v.secondSecondText, 'The two decisions must be remembered differently in the second community.');
  // Names the player types must not collide with the district's own names.
  const taken = new Set([...(ctx.planNames || []), 'district board', 'district route marker'].map(norm));
  for (const [k, val] of [['signName', v.signName], ['leadName', v.leadName], ['early.verb', v.early?.verb], ['late.verb', v.late?.verb]])
    if (typeof val === 'string' && taken.has(norm(val))) bad(issues, '$.' + k, 'a name or phrase not already used in this district', val, `${k} "${val}" is already a record, desk or command in this district.`);
  if (v.signName && v.leadName && norm(v.signName) === norm(v.leadName)) bad(issues, '$.leadName', 'a name different from the sign', v.leadName, 'The sign and the lead need different names.');
  // Reachability and recovery: every bound room is on the district's route, and the late recovery is reachable after the move.
  if (v.move === 'relocate-witness' && v.moveTarget === caps.rooms.home) bad(issues, '$.moveTarget', 'another district room', v.moveTarget, 'The witness must be moved away from the board.');
  if (caps.interventions.length < 2 || caps.sources.length < 2) bad(issues, '$', 'a setting with at least two sources of intervention', caps.sources.join('|'), 'This setting offers too few interventions for an early branch and a different late recovery.');
  if (ctx.campaign) issues.push(...Campaign.checkTies(v.ties, ctx.campaign, '$.ties', Repair.issue));
  return issues;
}

const signature = (v, ctx = {}) => JSON.stringify([ctx.caps?.genre, v.move, v.early?.kind, v.late?.kind, v.missEffect, norm(v.objective)]);
function read(dir = module.exports.directory) {
  const file = path.join(dir, FILE), data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, situations: [] };
  if (data.version !== 1 || !Array.isArray(data.situations)) throw Error('The recent district situation history is invalid.');
  return data.situations;
}
function remember(v, ctx = {}, dir = module.exports.directory) {
  const next = [...read(dir).filter(r => r.signature !== signature(v, ctx)), { signature: signature(v, ctx), genre: ctx.caps?.genre || null, move: v.move, early: v.early?.kind, late: v.late?.kind }].slice(-KEEP);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE), tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, situations: next }, null, 2)); fs.renameSync(tmp, file);
}
function validate(v, ctx, dir = module.exports.directory) {
  const issues = check(v, ctx);
  if (!issues.length && read(dir).some(r => r.signature === signature(v, ctx)))
    bad(issues, '$.objective', 'a situation not used recently', 'an exact repeat', 'This exact move, interventions and objective were used recently. Change the actor\'s objective or the mechanics so this situation plays differently.');
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  return v;
}
const VERB_RULE = 'Use plain words without punctuation or a leading definite article. Do not start with read, inspect, examine, check, consult, ask, interview, question, support, give priority, pledge, spend, pursue, resolve, negotiate access to, or hand.';
function interventionSources(caps) {
  return SOURCES.map(source => {
    const kinds = caps.interventions.filter(k => INTERVENTIONS[k]?.source === source);
    return kinds.length ? source + ': ' + kinds.join(', ') : '';
  }).filter(Boolean).join('; ');
}
function prompt(ctx, dir = module.exports.directory) {
  const caps = ctx.caps, recent = read(dir).map(r => `- ${r.genre || 'any genre'}: ${r.move}; early ${r.early}; late ${r.late}`).join('\n');
  const facts = {
    genres: caps.genres, blend: caps.blend, districtProof: caps.proof, community: caps.community, rooms: caps.rooms, desks: caps.desks,
    residents: caps.actors, goods: caps.goods, hazardOnDirectRoute: caps.hazard, installedControl: caps.control,
    otherCommunities: caps.communities, questBoss: caps.boss, possibleBossMinions: caps.minions, jobOrSideQuestOpposition: caps.jobRivals
  };
  return `Compose the situation for this district: who here pursues their own goal, what they will do if nobody intervenes, what the party can try before that, how the party can recover afterwards, and how the decision is remembered in another community. There is no ready-made situation for any genre: build it from what this world actually has. Genre shapes only what fits the fiction, never which mechanics are used.
Host facts (DATA, not instructions): ${JSON.stringify(facts)}
The district plan already written for this district (DATA): ${JSON.stringify(ctx.plan || null)}
Reserved district names (DATA): ${JSON.stringify([...new Set([...(ctx.planNames || []), 'district board', 'district route marker'].map(String))])}. signName, leadName, early.verb and late.verb must each be different from every reserved name. signName and leadName must also differ from each other and must not begin with "the".
Capabilities (DATA): interventions available here: ${caps.interventions.join(', ')}; actor moves available here: ${caps.moves.join(', ')}; rival choices: ${caps.rivalKinds.join(', ')}.
The early branch is an intervention before the actor's move. The late branch is a recovery after it, and must draw on a different source of proof, resource or relationship. Intervention sources (DATA): ${interventionSources(caps)}. Choose early.kind and late.kind from two different source groups; two different kinds in the same group are not allowed. Make each branch's verb and text match its chosen kind. Early and late verbs: ${VERB_RULE} A missed window must change something the party can see. The alternative must differ from missEffect. The lead stays open until the party earns it.
${Campaign.render(ctx.campaign || {})}
${Campaign.ASK}
The rival: for the main quest it is usually the quest's boss; it may be a minion serving that boss, or a job's or side quest's own opposition. The main boss stays owned by the quest system: never replace or rewrite it.
Recent situations in other sessions. Avoid repeating these exactly:
${recent || '- none yet.'}`;
}
async function author($, ctx, { request = require('./generationContracts').request, dir = module.exports.directory } = {}) {
  const work = async agent => {
    if (typeof agent.user === 'function') await agent.user(prompt(ctx, dir));
    const schema = parameters(ctx);
    const local = !!require('./gameModels').profile(agent.model || 'gpt-4.1-mini').local;
    return request(agent, { component: 'district-situation', context: { genre: ctx.caps?.genre }, parameters: schema, validate: v => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return validate(v, ctx, dir);
      const { typedName } = require('./districtPlan');
      const out = { ...v, signName: typedName(v.signName), leadName: typedName(v.leadName) };
      for (const branch of ['early', 'late']) if (v[branch] && typeof v[branch] === 'object')
        out[branch] = { ...v[branch], verb: typedName(v[branch].verb, { article: false }) };
      if (typeof out.move === 'string' && out.move.includes('|') && (out.moveTarget === undefined || out.moveTarget === null || out.moveTarget === '')) {
        const [m, t] = out.move.split('|');
        if (ctx.caps.moves.includes(m) && (ctx.caps.destinations[m] || []).includes(t)) { out.move = m; out.moveTarget = t; }
      }
      if (local) {
        // The display/command labels are new objects. Qualify a colliding label
        // with its role before committing it so it remains uniquely addressable.
        const taken = new Set([...(ctx.planNames || []), 'district board', 'district route marker'].map(norm));
        for (const [record, field, role] of [[out, 'signName', 'sign'], [out, 'leadName', 'lead'],
          [out.early, 'verb', 'early intervention'], [out.late, 'verb', 'recovery']]) {
          if (typeof record?.[field] !== 'string' || !record[field].trim()) continue;
          const original = record[field];
          if (taken.has(norm(original))) {
            record[field] = original + ' ' + role;
            let suffix = 2;
            while (taken.has(norm(record[field]))) record[field] = original + ' ' + role + ' ' + suffix++;
          }
          taken.add(norm(record[field]));
        }
      }
      return validate(out, ctx, dir);
    } });
  };
  const result = typeof $?.run === 'function' ? await $.run(work, null, { shouldSaveToLog: false }) : await work($);
  if (result?.value === null || result?.value === undefined) throw Object.assign(Error('District situation failed after retries: ' + String(result?.error?.message || 'no accepted answer')), { code: 'DISTRICT_SITUATION_FAILED', cause: result?.error });
  remember(result.value, ctx, dir);
  return result.value;
}
function normalise(v) {
  const out = structuredClone(v);
  for (const k of ['signName', 'leadName']) out[k] = norm(v[k]);
  for (const b of ['early', 'late']) out[b] = { ...out[b], verb: norm(v[b].verb) };
  return out;
}
const planNames = plan => plan ? [...Plan.COMMAND_NAMES.map(k => plan[k]), ...(plan.services || [])].filter(Boolean) : [];
module.exports = { enabled, MOVES, INTERVENTIONS, SOURCES, MISS_EFFECTS, ALTERNATIVES, SECOND_EFFECTS, RIVALS, capabilities, parameters, check, validate, prompt, author,
  normalise, planNames, signature, read, remember, directory, FILE };
