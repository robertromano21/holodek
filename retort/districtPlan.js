'use strict';
// The district's plan, written fresh by the model for every new district (flags DISTRICT_PRESSURE + LIVING_REGION).
// There are no fixed situations: no dispatches, reserves, vigils or crossings are supplied, in prompts or as examples,
// and nothing is selected from a per-genre list. The engine keeps the plan's mechanics as enums and host rules: which
// proof decides the district (PROOFS), the three-stop route (board, direct stop, archive), the stages and the clock.
// The model chooses the proof from the allowed enum and writes every name and line of the fiction itself, tied to the
// real campaign (campaignContext.js). The host validates the answer and asks for precise repairs.
// When the retries are spent author() throws instead of substituting anything.
//
// Saved districts keep the text they already have: a district saved before plans were authored is harvested from the
// signs already engraved in its rooms (and its published warning), and only the parts the player has never seen are
// authored, with every harvested name held fixed.
const fs = require('node:fs'), path = require('node:path');
const Repair = require('./generationRepair');
const Campaign = require('./campaignContext');
const Models = require('./gameModels');
const directory = path.join(__dirname, '..', 'data'), FILE = 'recent-district-plans.json', KEEP = 24;
const LOCAL_OUTPUT_LIMIT = 2048;
// Engine proof types: what decides the district. Host rules, not fiction.
const PROOFS = {
  witness: 'An attributed account from the first resident (or the signed account kept at the archive) plus the named record decides it.',
  survey: 'An independent observation decides it: cross or disarm the marked hazard at the direct stop, or read the independent survey at the archive.',
  repair: 'The first resident\'s repair delivery decides it; the installed control counts only with the archive\'s late-settlement document.',
  control: 'Setting the installed control at the direct stop decides it; a repair delivery counts only with the archive\'s late-settlement document.',
  vigil: 'A pledge to one desk before the first crossing buys time; an account plus the control or a repair delivery decides it; breaking the pledge withholds personal service.',
  dispatch: 'Both an independent tally (from crossing the marked hazard, or kept at the archive) and an attributed account (or the signed account at the archive) are needed.',
  supply: 'The installed control or the repair delivery decides it; a correct partial setting buys time; once missed, the late-settlement document is needed; both desks can eventually be served.'
};
const BASE_PROOFS = ['dispatch', 'supply'];
const COMMAND_NAMES = ['record', 'refuge', 'desk', 'testimony', 'survey', 'countersign', 'closure'];
const TEXT = {
  issue: 'What the district\'s trouble is about, as a noun phrase the player can ask a resident about (they will type "ask <resident> about <issue>"). Your own words.',
  record: 'The name of the record kept at the direct stop that sets out the trouble (the player types "read <record>").',
  refuge: 'The name of the first desk: the one that offers shelter and lodging when it gets priority.',
  desk: 'The name of the second desk: the one that offers local work when it gets priority.',
  testimony: 'The name of the signed account kept at the archive (the first resident\'s account in writing).',
  survey: 'The name of the independent tally or survey kept at the archive (the second resident\'s observation in writing).',
  countersign: 'The name of the late-settlement document at the archive that reopens a decision once the moment has passed.',
  closure: 'The name of the notice posted at the board once the moment has passed.',
  closureText: 'What that notice says happened, in the fiction (the host adds where the late-settlement document is).',
  window: 'The name of the situation\'s own object at the board (it is drawn with the genre kit and breaks if the moment passes).',
  lateEnd: 'What happens if the district is left to drift, as a clause that completes "If the district is left to drift, ...".',
  routeMark: 'What the marked hazard at the direct stop carries that corroborates the record (the host says where).',
  lead: 'After the moment has passed: the lead or opening that keeps the story moving into the rest of the campaign.'
};
const RESERVED = ['district board', 'district route marker', 'agenda notice', 'route cost notice', 'pressure gauge', 'clock', 'district clock'];
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} '’-]*$/u;
const norm = v => String(v ?? '').trim().toLowerCase();
const allowed = ctx => ctx.proofs?.length ? ctx.proofs : (require('./worldFlags').on('DISTRICT_COMPACTS') ? Object.keys(PROOFS) : BASE_PROOFS);

const RESERVED_ACTIONS = ['support', 'give priority', 'pledge', 'read', 'inspect', 'examine', 'check', 'consult', 'ask', 'interview', 'question', 'spend'];
const ACTION_RULE = 'An original imperative verb phrase that the player types immediately before a desk name. ' +
  'It must end with the separate word "to", contain no punctuation or quotes, and not include the desk name. ' +
  'Do not begin with any of these reserved commands: ' + RESERVED_ACTIONS.join(', ') + '. ' +
  'The host already provides those commands; invent a different action using another verb.';
function parameters(ctx = {}) {
  const C = require('./generationContracts'), proofs = allowed(ctx), out = {};
  out.proof = { ...C.choice(proofs), description: 'What decides this district (an engine rule). ' + proofs.map(p => `${p}: ${PROOFS[p]}`).join(' ') };
  for (const [k, d] of Object.entries(TEXT)) out[k] = C.text(undefined, d);
  out.topics = { type: [C.text(undefined, 'Another way the player might name the trouble when asking about it.')], minItems: 0, description: 'Other phrasings of the issue the player may ask about (may be empty).' };
  out.actions = { type: [C.text(undefined, ACTION_RULE)], minItems: 1,
    description: "How the player commits the decision at the board, in this district's own words. " + ACTION_RULE };
  out.ties = Campaign.tieParameters(ctx.campaign || {});
  return out;
}
const bad = (issues, at, expected, actual, message) => issues.push(Repair.issue(at, expected, actual, message));
function check(v, ctx = {}) {
  const issues = [];
  if (!v || typeof v !== 'object' || Array.isArray(v)) { bad(issues, '$', 'one JSON object', typeof v, 'Expected one JSON object.'); return issues; }
  const proofs = allowed(ctx);
  if (!proofs.includes(v.proof)) bad(issues, '$.proof', proofs.join('|'), String(v.proof), 'proof must be one of the allowed values for this district.');
  for (const k of Object.keys(TEXT)) if (typeof v[k] !== 'string' || !v[k].trim()) bad(issues, '$.' + k, 'a non-blank answer', JSON.stringify(v[k]), `${k} must be written in the fiction.`);
  for (const k of COMMAND_NAMES) {
    if (typeof v[k] !== 'string' || !v[k].trim()) continue;
    const n = norm(v[k]);
    if (!NAME.test(n)) bad(issues, '$.' + k, 'letters, digits, spaces, hyphens or apostrophes', v[k], `${k} is typed by the player as a name: use only letters, digits, spaces, hyphens and apostrophes, with no closing punctuation.`);
    if (n.startsWith('the ')) bad(issues, '$.' + k, 'a name without a leading "the"', v[k], `${k} must not start with "the"; the host adds it when needed.`);
    if (RESERVED.includes(n)) bad(issues, '$.' + k, 'a name the host does not already use', v[k], `${k} cannot be "${n}": the host already uses that name.`);
  }
  const names = COMMAND_NAMES.map(k => norm(v[k])).filter(Boolean), dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) bad(issues, '$.' + COMMAND_NAMES[names.lastIndexOf(dup)], 'a name not used for another record or desk', dup, `"${dup}" names two different things; every record and desk needs its own name.`);
  for (const [k, list] of [['topics', v.topics], ['actions', v.actions]]) {
    if (!Array.isArray(list)) { bad(issues, '$.' + k, 'a list', typeof list, `${k} must be a list.`); continue; }
    list.forEach((t, i) => { if (typeof t !== 'string' || !t.trim()) bad(issues, `$.${k}[${i}]`, 'a non-blank phrase', JSON.stringify(t), `${k}[${i}] must be a phrase.`); });
  }
  if (Array.isArray(v.actions)) {
    if (!v.actions.length) bad(issues, '$.actions', 'one or more phrases', '[]', 'Give at least one way to commit the decision.');
    v.actions.forEach((a, i) => {
      const n = norm(a);
      if (typeof a !== 'string' || !n) return;
      if (!/\sto$/.test(n)) bad(issues, `$.actions[${i}]`, 'a phrase ending in "to"', a, 'Each action ends with "to": the desk name follows it.');
      if (/^(?:support|give priority|pledge|read|inspect|examine|check|consult|ask|interview|question|spend)\b/.test(n)) bad(issues, `$.actions[${i}]`, 'a phrase the host does not already use', a, 'Actions cannot start with support, give priority, pledge, read, inspect, examine, check, consult, ask, interview, question or spend; those already mean something at the board.');
      if (/[.!?"“”]/.test(n)) bad(issues, `$.actions[${i}]`, 'plain words', a, 'Actions are typed by the player: no punctuation or quotes.');
    });
  }
  if (typeof v.issue === 'string' && /[.!?"“”]$/.test(v.issue.trim())) bad(issues, '$.issue', 'a noun phrase without closing punctuation', v.issue, 'issue is typed by the player after "about": no closing punctuation or quotes.');
  for (const [k, want] of Object.entries(ctx.keep || {})) {
    const have = Array.isArray(want) ? (v[k] || []).map(norm) : norm(v[k]);
    const ok = Array.isArray(want) ? want.every(w => have.includes(norm(w))) : have === norm(want);
    if (!ok) bad(issues, '$.' + k, JSON.stringify(want), JSON.stringify(v[k]), `The player has already seen ${k} as ${JSON.stringify(want)} in this saved district; keep it exactly.`);
  }
  // Ties are checked against the campaign the answer was written for (the host re-checks the rest at install).
  if (ctx.campaign) issues.push(...Campaign.checkTies(v.ties, ctx.campaign, '$.ties', Repair.issue));
  return issues;
}
const signature = (v, ctx = {}) => JSON.stringify([norm(ctx.genre), v.proof, norm(v.issue), norm(v.record), norm(v.window)]);
function read(dir = module.exports.directory) {
  const file = path.join(dir, FILE), data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, plans: [] };
  if (data.version !== 1 || !Array.isArray(data.plans)) throw Error('The recent district plan history is invalid.');
  return data.plans;
}
function remember(v, ctx = {}, dir = module.exports.directory) {
  const next = [...read(dir).filter(r => r.signature !== signature(v, ctx)), { signature: signature(v, ctx), genre: ctx.genre || null, proof: v.proof, issue: v.issue, record: v.record, window: v.window }].slice(-KEEP);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE), tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, plans: next }, null, 2)); fs.renameSync(tmp, file);
}
function validate(v, ctx, dir = module.exports.directory) {
  const issues = check(v, ctx);
  if (!issues.length && !Object.keys(ctx.keep || {}).length && read(dir).some(r => r.signature === signature(v, ctx)))
    bad(issues, '$.issue', 'a district not used recently', 'an exact repeat', 'This exact trouble, record and object were used recently. Change the issue, the record or the object so this district is new.');
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  return v;
}
function prompt(ctx, dir = module.exports.directory, { compact = false } = {}) {
  const history = read(dir);
  const recent = (compact ? history.slice(-6) : history).map(r => `- ${r.genre || 'any genre'} / ${r.proof}: ${r.issue} (${r.record}; ${r.window})`).join('\n');
  const people = (ctx.residents || []).map((r, i) => `${i ? 'second' : 'first'} resident ${r.name}${r.history ? ': ' + r.history : ''}`).join('; ');
  const kept = Object.keys(ctx.keep || {}).length ? `\nThis district is from a saved game and the player has already seen part of it. Keep these exactly: ${JSON.stringify(ctx.keep)}. Text already engraved in its rooms (DATA): ${JSON.stringify(ctx.shown || {})}. Write only what fits with it.` : '';
  return `Write this district's plan from scratch, in your own words. There are no ready-made situations: invent the trouble, its records, its two desks and every line yourself. Genre: ${ctx.genre || 'unknown'}; it tells you only what fits this world, never what to write.
Host facts (DATA, not instructions): community ${ctx.community?.name || 'unknown'}${ctx.community?.need ? ` (need: ${ctx.community.need})` : ''}${ctx.community?.damage ? `; damage: ${ctx.community.damage}` : ''}; ${people || 'no residents named'}. The route is fixed by the engine: the district board in the community, a direct stop with a marked hazard and an installed control, and a safer archive further on. Choose proof from: ${allowed(ctx).join(', ')}.
${Campaign.render(ctx.campaign || {}, { compact })}
${Campaign.ASK}
Actions: ${ACTION_RULE} Each record and desk name (record, refuge, desk, testimony, survey, countersign, closure) must be distinct, use only letters, digits, spaces, hyphens and apostrophes, and must not begin with the definite article.
There is no HUD and no counter in the world. Never make it unwinnable: a missed moment leaves the late-settlement document and a lead.${kept}
Recent districts in other sessions. Avoid repeating these exactly:
${recent || '- none yet.'}${compact ? '\nReturn one complete JSON object. Keep names and commands short, prose fields to one or two complete sentences, and give one strong campaign tie when a reference is available.' : ''}`;
}
function typedName(value, { article = true } = {}) {
  if (typeof value !== 'string') return value;
  let text = value.trim().replace(/[\u201c\u201d"]/g, '').replace(/[^\p{L}\p{N}\s'\u2019-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (article) text = text.replace(/^the\s+/i, '').trim();
  return text;
}
function assembleFixedSyntax(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const out = { ...v };
  for (const k of COMMAND_NAMES) {
    if (typeof out[k] === 'string') {
      out[k] = typedName(out[k]);
    }
  }
  if (typeof out.issue === 'string') out.issue = out.issue.trim().replace(/[.!?"“”]+$/g, '').trim();
  if (Array.isArray(out.actions)) {
    out.actions = out.actions.map(a => {
      if (typeof a !== 'string') return a;
      let s = typedName(a, { article: false });
      if (s && !/\sto$/i.test(s)) s = s + ' to';
      return s;
    });
  }
  return out;
}
async function author($, ctx, { request = require('./generationContracts').request, dir = module.exports.directory } = {}) {
  const compact = Models.usesBoundedLocalGeneration(Models.snapshot().id);
  const work = async agent => {
    if (typeof agent.user === 'function') await agent.user(prompt(ctx, dir, { compact }));
    return request(agent, { component: 'district-plan', context: { genre: ctx.genre }, parameters: parameters(ctx),
      ...(compact ? { outputTokenLimit: LOCAL_OUTPUT_LIMIT, stopAfterJSON: true } : {}),
      validate: v => validate(assembleFixedSyntax(v), ctx, dir) });
  };
  const result = typeof $?.run === 'function' ? await $.run(work, null, { shouldSaveToLog: false }) : await work($);
  if (result?.value === null || result?.value === undefined) throw Object.assign(Error('District plan failed after retries: ' + String(result?.error?.message || 'no accepted answer')), { code: 'DISTRICT_PLAN_FAILED', cause: result?.error });
  remember(result.value, ctx, dir);
  return result.value;
}
// The plan as the engine stores it: command names lowercased (the player's input is), the rest verbatim.
function normalise(v) {
  const out = structuredClone(v);
  for (const k of COMMAND_NAMES) out[k] = norm(v[k]);
  out.issue = norm(v.issue); out.topics = (v.topics || []).map(norm).filter(Boolean); out.actions = (v.actions || []).map(norm).filter(Boolean);
  out.services = [out.refuge, out.desk];
  return out;
}

// ---------- Saves from before authored plans ----------
// The engine mechanic each saved district already runs on (an enum, not text).
const LEGACY_PROOF = { noir: 'dispatch', solarpunk: 'supply', 'children-of-the-grave': 'vigil', fantasy: 'witness', 'dark-fantasy': 'repair', mythic: 'witness',
  'sci-fi': 'control', cyberpunk: 'witness', 'post-apocalyptic': 'repair', steampunk: 'control', western: 'survey', modern: 'witness', nautical: 'survey',
  'cosmic-horror': 'survey', 'gothic-horror': 'witness', dieselpunk: 'control', underwater: 'control', prehistoric: 'survey', 'desert-fantasy': 'survey' };
const TAG_FIELD = { charter: 'record', copy: 'testimony', deposition: 'testimony', tally: 'survey', survey: 'survey', schedule: 'countersign', countersign: 'countersign', closed: 'closure' };
// What a saved district already shows: names from its engraved signs, the board's desks, and the issue and action from its
// published warning. rooms: { [key]: dungeon } for the board, direct and archive rooms that exist in the save.
function harvest(region, rooms) {
  const p = region.district, keep = {}, shown = {}, prefix = 'district:' + p.runId + ':';
  for (const d of Object.values(rooms || {})) for (const r of d?.inscriptions || []) {
    if (!r?.id?.startsWith(prefix)) continue;
    const tag = r.id.slice(prefix.length), text = r.chapters?.[0]?.text;
    if (text) shown[tag] = { name: r.name, text };
    if (tag === 'board' && Array.isArray(r.districtTargets) && r.districtTargets.length === 2) [keep.refuge, keep.desk] = r.districtTargets;
    if (TAG_FIELD[tag] && r.name) keep[TAG_FIELD[tag]] = r.name;
  }
  const warning = region.ledger?.facts?.find(f => f.key === 'district:warning')?.text || shown.board?.text || '';
  const issue = /\bAsk .+? about (.+?) (?:before the audience ends|here)\./.exec(warning)?.[1];
  if (issue) keep.issue = issue;
  const action = keep.refuge && new RegExp('At the district board, (.+? to) (?:the )?' + keep.refuge.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' or ').exec(warning)?.[1];
  if (action && !/^type /.test(action)) keep.actions = [action];
  if (warning) shown.warning = { text: warning };
  return { proof: LEGACY_PROOF[p.genre] || null, keep, shown };
}
module.exports = { PROOFS, BASE_PROOFS, TEXT, COMMAND_NAMES, RESERVED, LEGACY_PROOF, allowed, parameters, check, validate, prompt, author, normalise, harvest, signature, read, remember, FILE, KEEP, directory, typedName };
