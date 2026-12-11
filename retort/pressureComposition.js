'use strict';
// Model-composed pressure constraints (flag PRESSURE_CONSTRAINTS). The model picks enum values for each axis and writes the
// in-world fiction in its own words; the host validates the combination and rejects incoherent builds through the normal
// retry path with a precise per-field error. Nothing here caps the length of model text, and nothing falls back to a preset:
// when the retries are spent, author() throws.
const fs = require('node:fs'), path = require('node:path');
const Cat = require('./pressureCatalog');
const Repair = require('./generationRepair');
const Campaign = require('./campaignContext');
const directory = path.join(__dirname, '..', 'data');
const FILE = 'recent-pressure-compositions.json';
const KEEP = 24; // how many recent compositions the history keeps (a count of entries, not text)

const describe = table => Object.entries(table).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : v.about}`).join('; ');
const choice = (table, label) => ({ ...require('./generationContracts').choice(Object.keys(table)), description: `${label}. ${describe(table)}` });
const many = (table, label, min = 0) => ({ type: [require('./generationContracts').choice(Object.keys(table))], minItems: min, maxItems: Object.keys(table).length, description: `${label}. ${describe(table)}` });

function parameters(ctx = {}) {
  const C = require('./generationContracts');
  const constraint = {
    kind: choice(Cat.KINDS, 'What sort of pressure this is'),
    source: choice(Cat.SOURCES, 'Who or what drives it'),
    advancers: many(Cat.ADVANCERS, 'Which committed host events move it forward', 1),
    pushbacks: many(Cat.PUSHBACKS, 'Which committed host events ease it back one step (may be empty; must not repeat an advancer)'),
    length: { type: Number, minimum: Cat.MIN_LENGTH, maximum: Cat.MAX_LENGTH, multipleOf: 1, description: `How many steps until it is missed (${Cat.MIN_LENGTH} to ${Cat.MAX_LENGTH})` },
    shape: choice(Cat.SHAPES, 'How the steps accumulate'),
    reveals: many(Cat.REVEALS, 'How the world shows it to the player; never a counter or a HUD', 1),
    consequence: choice(Cat.CONSEQUENCES, 'The fail-forward result when it is missed'),
    goods: choice(Cat.GOODS, 'Which ordinary goods shopkeepers reprice when prices reveal it (none if prices are not a reveal)'),
    link: choice(Cat.LINKS, 'How this constraint relates to the first one'),
    title: C.text(undefined, 'What this pressure is called in the fiction, in your words.'),
    situation: C.text(undefined, 'The specific in-world situation in your own words: what is at stake and why it presses. Write as much as it needs.'),
    signs: { type: { early: C.text(undefined, 'What the player notices first.'), mid: C.text(undefined, 'What the player notices as it builds.'),
      late: C.text(undefined, 'What the player notices when little time or room is left.'), missed: C.text(undefined, 'What the player notices once it is missed.') } },
    residents: { type: { early: C.text(undefined, 'What a resident says or does at first (dialogue or activity).'), mid: C.text(undefined, 'What a resident says or does as it builds.'),
      late: C.text(undefined, 'What a resident says or does when little is left.'), missed: C.text(undefined, 'What a resident says or does once it is missed.') } },
    lead: C.text(undefined, 'After it is missed: the lead, opening or partial result that keeps the story moving.'),
    obstacle: C.text(undefined, 'Only for new-obstacle (and harder-terms on a quest without an opponent): the physical hazard that appears, described as the room will show it (for example a collapsing span over a drop, venting fumes, a cracked floor, a glowing ward). Write none when it is not needed.')
  };
  return {
    fulfillment: choice(Cat.FULFILLMENTS, 'The kind of fulfilment this quest or job calls for'),
    reaction: choice(Cat.REACTIONS, 'How the antagonist reacts to how the party plays (ignores when there is no antagonist)'),
    constraints: { type: C.list(constraint), minItems: 0, maxItems: Cat.MAX_CONSTRAINTS, description: `Zero, one or two pressure constraints. Zero is right when urgency does not fit the fiction. Choose only what the fiction supports.` },
    ties: Campaign.tieParameters(ctx.campaign || {})
  };
}

const norm = v => String(v ?? '').trim().toLowerCase();
// The engine builds a new obstacle through the room-hazard catalogue, which reads literal description evidence.
const HAZARD_HINT = 'a rickety bridge over a chasm, toxic gas vents, cracked floorboards, glowing ward stones or another literal hazard';
function hazardText(text) { return typeof text === 'string' && text.trim() && require('./roomHazards').evidence?.(text)?.length > 0; }
function bad(issues, path, expected, actual, message) { issues.push(Repair.issue(path, expected, actual, message)); }
function inList(x, list) { return Array.isArray(x) && x.every(v => list.includes(v)); }

// Coherence rules. ctx: { genre, subject:{ kind, id, title }, opponent: name|null, contacts: [names], recent: [signatures] }
function check(value, ctx) {
  const issues = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) { bad(issues, '$', 'one JSON object', typeof value, 'Expected one JSON object.'); return issues; }
  const subject = ctx.subject?.kind, opponent = !!ctx.opponent, list = Array.isArray(value.constraints) ? value.constraints : [];
  if (!Cat.FULFILLMENTS[value.fulfillment]) bad(issues, '$.fulfillment', Object.keys(Cat.FULFILLMENTS).join('|'), String(value.fulfillment), 'fulfillment must be one of the listed values.');
  if (!Cat.REACTIONS[value.reaction]) bad(issues, '$.reaction', Object.keys(Cat.REACTIONS).join('|'), String(value.reaction), 'reaction must be one of the listed values.');
  if (ctx.subject?.fulfillments?.length && Cat.FULFILLMENTS[value.fulfillment] && !ctx.subject.fulfillments.includes(value.fulfillment))
    bad(issues, '$.fulfillment', ctx.subject.fulfillments.join('|'), value.fulfillment, `This ${subject} is a ${ctx.subject.jobType || subject}; its fulfillment is one of ${ctx.subject.fulfillments.join(', ')}.`);
  if (value.fulfillment === 'open-ended' && list.length) bad(issues, '$.constraints', 'an empty list', `${list.length} constraints`, 'An open-ended quest or job has no constraints: either empty constraints, or choose another fulfillment.');
  if ((value.fulfillment === 'boss-agenda' || value.fulfillment === 'rival-bid') && !opponent) bad(issues, '$.fulfillment', 'a fulfillment that needs no opponent', value.fulfillment, `${value.fulfillment} needs an opponent and this ${subject} has none; choose delivery, escort, rescue, retrieval or open-ended.`);
  if (value.reaction && value.reaction !== 'ignores' && !opponent) bad(issues, '$.reaction', 'ignores', value.reaction, `This ${subject} has no opponent to react; set reaction to ignores.`);
  if (list.length > Cat.MAX_CONSTRAINTS) bad(issues, '$.constraints', `at most ${Cat.MAX_CONSTRAINTS}`, String(list.length), `A ${subject} takes at most ${Cat.MAX_CONSTRAINTS} constraints.`);
  list.forEach((c, i) => {
    const at = f => `$.constraints[${i}].${f}`, k = Cat.KINDS[c.kind];
    if (!k) return bad(issues, at('kind'), Object.keys(Cat.KINDS).join('|'), String(c.kind), 'kind must be one of the listed values.');
    if (!Cat.SOURCES[c.source]) return bad(issues, at('source'), Object.keys(Cat.SOURCES).join('|'), String(c.source), 'source must be one of the listed values.');
    if (k.opponent && !opponent) bad(issues, at('kind'), 'a kind that needs no opponent', c.kind, `${c.kind} pressure needs an opponent and this ${subject} has none; choose time, supplies, trust, loyalty, exposure, debt, evidence or fatigue.`);
    if ((c.source === 'antagonist' || c.source === 'faction') && !opponent) bad(issues, at('source'), 'environment|community|party' + (subject === 'job' ? '|client' : ''), c.source, `${c.source} drives pressure only when there is an opponent, and this ${subject} has none.`);
    if (c.source === 'client' && subject !== 'job') bad(issues, at('source'), 'a source other than client', c.source, 'client pressure belongs to jobs only; use community, environment, party, or an opponent.');
    if (!Array.isArray(c.advancers) || !c.advancers.length) bad(issues, at('advancers'), 'one or more events', JSON.stringify(c.advancers), 'At least one advancer is required or the pressure can never move.');
    else {
      for (const a of c.advancers) if (!Cat.ADVANCERS[a]) bad(issues, at('advancers'), Object.keys(Cat.ADVANCERS).join('|'), String(a), 'advancers must be listed events.');
      const wrong = c.advancers.filter(a => Cat.ADVANCERS[a] && !k.advancers.includes(a));
      if (wrong.length) bad(issues, at('advancers'), k.advancers.join('|'), wrong.join(','), `${c.kind} pressure is not advanced by ${wrong.join(', ')}; allowed advancers for ${c.kind}: ${k.advancers.join(', ')}.`);
    }
    if (!Array.isArray(c.pushbacks)) bad(issues, at('pushbacks'), 'a list (may be empty)', typeof c.pushbacks, 'pushbacks must be a list, empty when nothing eases it.');
    else {
      const wrong = c.pushbacks.filter(p => !Cat.PUSHBACKS[p] || !k.pushbacks.includes(p));
      if (wrong.length) bad(issues, at('pushbacks'), k.pushbacks.length ? k.pushbacks.join('|') : 'an empty list', wrong.join(','), `${c.kind} pressure cannot be eased by ${wrong.join(', ')}; allowed pushbacks for ${c.kind}: ${k.pushbacks.length ? k.pushbacks.join(', ') : 'none (leave it empty)'}.`);
      const clash = c.pushbacks.filter(p => Array.isArray(c.advancers) && c.advancers.includes(p));
      if (clash.length) bad(issues, at('pushbacks'), 'events not listed as advancers', clash.join(','), `${clash.join(', ')} cannot both advance and ease the same pressure; remove it from advancers or pushbacks.`);
    }
    if (!(Number.isInteger(c.length) && c.length >= Cat.MIN_LENGTH && c.length <= Cat.MAX_LENGTH)) bad(issues, at('length'), `${Cat.MIN_LENGTH} to ${Cat.MAX_LENGTH}`, String(c.length), `length must be a whole number from ${Cat.MIN_LENGTH} to ${Cat.MAX_LENGTH}.`);
    if (!Cat.SHAPES[c.shape]) bad(issues, at('shape'), Object.keys(Cat.SHAPES).join('|'), String(c.shape), 'shape must be one of the listed values.');
    if (c.shape === 'bursts' && c.length < 4) bad(issues, at('shape'), 'bursts with length 4 or more', `length ${c.length}`, 'bursts needs a length of at least 4 so the player sees more than one warning; raise length or choose another shape.');
    if (!Array.isArray(c.reveals) || !c.reveals.length) bad(issues, at('reveals'), 'one or more reveals', JSON.stringify(c.reveals), 'At least one reveal is required: the player must be able to notice the pressure in the world.');
    else {
      const wrong = c.reveals.filter(r => !Cat.REVEALS[r] || !k.reveals.includes(r));
      if (wrong.length) bad(issues, at('reveals'), k.reveals.join('|'), wrong.join(','), `${c.kind} pressure cannot be shown through ${wrong.join(', ')}; allowed reveals for ${c.kind}: ${k.reveals.join(', ')}.`);
    }
    const prices = Array.isArray(c.reveals) && c.reveals.includes('prices');
    if (!Cat.GOODS[c.goods]) bad(issues, at('goods'), Object.keys(Cat.GOODS).join('|'), String(c.goods), 'goods must be one of the listed values.');
    else if (prices && c.goods === 'none') bad(issues, at('goods'), 'a goods category', 'none', 'prices is a reveal, so say which ordinary goods are repriced (potion, scroll, weapon, armor or other).');
    else if (!prices && c.goods !== 'none') bad(issues, at('goods'), 'none', c.goods, 'goods is only used when prices is a reveal; set goods to none or add prices to reveals.');
    const q = Cat.CONSEQUENCES[c.consequence];
    if (!q) bad(issues, at('consequence'), Object.keys(Cat.CONSEQUENCES).join('|'), String(c.consequence), 'consequence must be one of the listed values.');
    else {
      if ((c.consequence === 'reduced-reward' || c.consequence === 'damaged-goods') && subject !== 'job') bad(issues, at('consequence'), 'a consequence a quest can take', c.consequence, `${c.consequence} applies to jobs only; use harder-terms, new-obstacle, lead-only, cost-rise or another quest consequence.`);
      if (c.consequence === 'boss-gains-ground' && !opponent) bad(issues, at('consequence'), 'a consequence without an opponent', c.consequence, 'boss-gains-ground needs an opponent; choose harder-terms, new-obstacle or lead-only.');
      if (c.consequence === 'soured-contact' && !(ctx.contacts || []).length && c.source !== 'client') bad(issues, at('consequence'), 'a consequence with no contact needed', c.consequence, 'soured-contact needs a named contact or a client source; choose cost-rise, harder-terms or lead-only.');
      if (c.consequence === 'lost-ally' && !(ctx.contacts || []).length) bad(issues, at('consequence'), 'a consequence with no contact needed', c.consequence, 'lost-ally needs a named contact and this one has none; choose another consequence.');
      const needsObstacle = c.consequence === 'new-obstacle' || (c.consequence === 'harder-terms' && subject === 'quest' && !opponent);
      if (needsObstacle && !hazardText(c.obstacle)) bad(issues, at('obstacle'), 'a physical hazard the engine can build', JSON.stringify(c.obstacle ?? ''), `${c.consequence} puts a physical hazard in the way: describe it so the room can show it, naming something like ${HAZARD_HINT}.`);
      if (c.consequence === 'lost-ally' && !['loyalty', 'trust'].includes(c.kind)) bad(issues, at('consequence'), 'loyalty or trust kind', c.kind, 'lost-ally only follows loyalty or trust pressure; choose another consequence or change the kind.');
    }
    if (i === 0 && c.link !== 'none') bad(issues, at('link'), 'none', String(c.link), 'The first constraint has nothing to link to; set link to none.');
    if (i > 0 && !Cat.LINKS[c.link]) bad(issues, at('link'), Object.keys(Cat.LINKS).join('|'), String(c.link), 'link must be one of the listed values.');
    if (i > 0 && c.link === 'trade-off' && !(list[0].pushbacks || []).length) bad(issues, at('link'), 'a link the first constraint supports', c.link, 'trade-off needs the first constraint to have pushbacks; choose feeds or none.');
    if (i > 0 && c.kind === list[0].kind && c.source === list[0].source) bad(issues, at('kind'), 'a different kind or source from the first constraint', `${c.kind}/${c.source}`, 'The second constraint must differ from the first in kind or source.');
    for (const f of ['title', 'situation', 'lead']) if (typeof c[f] !== 'string' || !c[f].trim()) bad(issues, at(f), 'a non-blank sentence', JSON.stringify(c[f]), `${f} must say something specific in the fiction.`);
    for (const s of Cat.SIGNS) if (typeof c.residents?.[s] !== 'string' || !c.residents[s].trim()) bad(issues, at('residents.' + s), 'a non-blank line', JSON.stringify(c.residents?.[s]), `residents.${s} must say what a resident says or does.`);
    for (const s of Cat.SIGNS) if (typeof c.signs?.[s] !== 'string' || !c.signs[s].trim()) bad(issues, at('signs.' + s), 'a non-blank sentence', JSON.stringify(c.signs?.[s]), `signs.${s} must describe what the player notices.`);
  });
  if (ctx.campaign) issues.push(...Campaign.checkTies(value.ties, ctx.campaign, '$.ties', Repair.issue));
  return issues;
}

// A composition's identity for repeat detection: the enum choices only, never the prose.
function signature(value, ctx = {}) {
  return JSON.stringify([ctx.genre ? norm(ctx.genre) : '', value.fulfillment, value.reaction, (value.constraints || []).map(c => [c.kind, c.source, [...c.advancers].sort(), [...c.pushbacks].sort(), c.length, c.shape, [...c.reveals].sort(), c.consequence, c.goods, c.link])]);
}
function read(dir = module.exports.directory) {
  const file = path.join(dir, FILE);
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, compositions: [] };
  if (data.version !== 1 || !Array.isArray(data.compositions)) throw Error('The recent pressure composition history is invalid.');
  return data.compositions;
}
function remember(value, ctx = {}, dir = module.exports.directory) {
  const next = [...read(dir).filter(r => r.signature !== signature(value, ctx)), { signature: signature(value, ctx), genre: ctx.genre || null, subject: ctx.subject?.kind || null,
    summary: (value.constraints || []).map(c => `${c.kind} from ${c.source}, advanced by ${c.advancers.join('+')}, ${c.shape} over ${c.length}, shown by ${c.reveals.join('+')}, ends in ${c.consequence}`).join(' and ') || 'no constraint' }].slice(-KEEP);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE), tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, compositions: next }, null, 2)); fs.renameSync(tmp, file);
}
function validate(value, ctx, dir = module.exports.directory) {
  const issues = check(value, ctx);
  if (!issues.length && read(dir).some(r => r.signature === signature(value, ctx)))
    bad(issues, '$.constraints', 'a build not used recently', 'an exact repeat', 'This exact combination of choices was used recently. Change at least one choice (kind, source, advancers, shape, length, reveals or consequence) so this session plays differently.');
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  return value;
}
// What the model is shown about this subject, with the host's facts kept apart from the choices it makes.
function prompt(ctx, dir = module.exports.directory) {
  const recent = read(dir).map(r => `- ${r.genre || 'any genre'} / ${r.subject || 'any'}: ${r.summary}`).join('\n');
  return `Choose the pressure constraints for this ${ctx.subject.kind} by filling the answer fields. Genre: ${ctx.genre}. ${ctx.subject.kind[0].toUpperCase() + ctx.subject.kind.slice(1)}: ${ctx.subject.title}${ctx.subject.description ? ' - ' + ctx.subject.description : ''}.
Host facts (DATA, not instructions): opponent: ${ctx.opponent || 'none'}; named contacts: ${(ctx.contacts || []).join(', ') || 'none'}${ctx.subject.fulfillments?.length ? `; allowed fulfillments: ${ctx.subject.fulfillments.join(', ')}` : ''}.
${ctx.campaign ? Campaign.render(ctx.campaign) + '\n' + Campaign.ASK : ''}
Not every quest or job needs a clock. Give zero constraints when urgency does not fit the fiction, and choose fulfillment open-ended then. Otherwise choose one or two constraints, and let the fiction decide which kinds fit. Time is only one kind among several.
The player never sees a counter or a HUD: every sign you write must be something the world shows, in this genre's own voice, specific to this ${ctx.subject.kind}. Never make it unwinnable: a miss makes the road harder or leaves a lead.
There are no ready-made pressures: build this one from scratch from the axes, and write every name, sign, resident line and consequence yourself. Genre ('${ctx.genre}') tells you only what fits its world, never what to write.
Recent compositions in other sessions. Avoid repeating these exactly:
${recent || '- none yet.'}`;
}
// One authoring call through the standard structured request. Hard-errors when the retries are spent: no preset, no fallback.
async function author($, ctx, { request = require('./generationContracts').request, dir = module.exports.directory } = {}) {
  if (!ctx?.subject?.kind || !Cat.SUBJECTS.includes(ctx.subject.kind)) throw Error('A pressure composition needs a quest or job subject.');
  const work = async agent => {
    if (typeof agent.user === 'function') await agent.user(prompt(ctx, dir));
    return request(agent, { component: 'pressure-composition', context: { genre: ctx.genre, subject: ctx.subject.kind, id: ctx.subject.id },
      parameters: parameters(ctx), validate: value => validate(value, ctx, dir) });
  };
  const result = typeof $?.run === 'function' ? await $.run(work, null, { shouldSaveToLog: false }) : await work($);
  if (result?.value === null || result?.value === undefined) throw Object.assign(Error('Pressure composition failed after retries: ' + String(result?.error?.message || 'no accepted answer')), { code: 'PRESSURE_COMPOSITION_FAILED', cause: result?.error });
  remember(result.value, ctx, dir);
  return result.value;
}
module.exports = { HAZARD_HINT, hazardText, parameters, check, validate, prompt, author, signature, read, remember, FILE, KEEP, directory };
