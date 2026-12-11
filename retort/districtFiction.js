'use strict';
// The district agenda's fiction, written fresh by the model for every district (flag DISTRICT_AGENDA). There are no
// per-genre situation presets: no witnesses, dispatches, reserves or crossings are supplied, in prompts or as examples.
// Genre shapes only the guidance on what fits. The host supplies facts (the community, its residents, the kit object
// that will be drawn, any boss) and validates the answer; nothing here limits the length of the model's text, and when
// the retries are spent author() throws instead of substituting a preset.
const fs = require('node:fs'), path = require('node:path');
const Repair = require('./generationRepair');
const directory = path.join(__dirname, '..', 'data'), FILE = 'recent-district-fiction.json', KEEP = 24;
const TEXT = {
  cueName: 'The situation\'s own object in this district, named in your words (it will be drawn with the kit piece named in the host facts).',
  noticeName: 'What the posted notices are called here.',
  rivalName: 'Who or what works against the community (ignored in play when the quest names a boss).',
  rivalTrace: 'The physical sign that antagonist leaves in a room it has passed through.',
  lost: 'What is lost if the moment is missed, as a clause that follows "if this drifts,".',
  clockLabel: 'What the journal calls the remaining time or supply, as a noun phrase.',
  scarcityName: 'What is running short, in your words.',
  scarcityUnit: 'The unit the journal counts it in.'
};
const STAGES = {
  agenda: { brewing: 'What the world shows before anything is spent.', pressing: 'What it shows once the pressure is real.', last: 'What it shows when little is left.', missed: 'What it shows once the moment has passed.', resolved: 'What it shows once the district has decided.' },
  witness: { worried: 'What the first resident is doing while worried, as an activity phrase.', pressing: 'The first resident\'s activity while it presses.', last: 'The first resident\'s activity when little is left.', missed: 'The first resident\'s activity after the moment has passed.' }
};
function parameters() {
  const C = require('./generationContracts'), out = {};
  for (const [k, d] of Object.entries(TEXT)) out[k] = C.text(undefined, d);
  for (const [g, fields] of Object.entries(STAGES)) out[g] = { type: Object.fromEntries(Object.entries(fields).map(([k, d]) => [k, C.text(undefined, d)])) };
  return out;
}
function check(f) {
  const issues = [], blank = v => typeof v !== 'string' || !v.trim();
  if (!f || typeof f !== 'object' || Array.isArray(f)) return [Repair.issue('$', 'one JSON object', typeof f, 'Expected one JSON object.')];
  for (const k of Object.keys(TEXT)) if (blank(f[k])) issues.push(Repair.issue('$.' + k, 'a non-blank answer', JSON.stringify(f[k]), `${k} must be written in the fiction.`));
  for (const [g, fields] of Object.entries(STAGES)) for (const k of Object.keys(fields)) if (blank(f[g]?.[k])) issues.push(Repair.issue(`$.${g}.${k}`, 'a non-blank answer', JSON.stringify(f[g]?.[k]), `${g}.${k} must be written in the fiction.`));
  return issues;
}
const norm = v => String(v ?? '').trim().toLowerCase();
const signature = (f, ctx = {}) => JSON.stringify([norm(ctx.genre), norm(f.cueName), norm(f.rivalName), norm(f.scarcityName)]);
function read(dir = module.exports.directory) {
  const file = path.join(dir, FILE), data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, fictions: [] };
  if (data.version !== 1 || !Array.isArray(data.fictions)) throw Error('The recent district fiction history is invalid.');
  return data.fictions;
}
function remember(f, ctx = {}, dir = module.exports.directory) {
  const next = [...read(dir).filter(r => r.signature !== signature(f, ctx)), { signature: signature(f, ctx), genre: ctx.genre || null, cue: f.cueName, rival: f.rivalName, scarcity: f.scarcityName }].slice(-KEEP);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE), tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, fictions: next }, null, 2)); fs.renameSync(tmp, file);
}
function validate(f, ctx, dir = module.exports.directory) {
  const issues = check(f);
  if (!issues.length && read(dir).some(r => r.signature === signature(f, ctx)))
    issues.push(Repair.issue('$.cueName', 'a different object, antagonist or scarcity', 'an exact repeat', 'This exact object, antagonist and scarcity were used recently. Change at least one of cueName, rivalName or scarcityName so this district is not a repeat.'));
  if (issues.length) throw Object.assign(Error(issues.map(i => `${i.path}: ${i.message}`).join(' ')), { issues });
  return f;
}
// Host facts only; no example situations. Genre appears as a name for what fits, never as content.
function prompt(ctx, dir = module.exports.directory) {
  const recent = read(dir).map(r => `- ${r.genre || 'any genre'}: ${r.cue} / ${r.rival} / ${r.scarcity}`).join('\n');
  return `Write the fiction for the pressure on this district, from scratch, in your own words. Genre: ${ctx.genre}; choose only what fits this genre's world.
Host facts (DATA, not instructions): community ${ctx.community?.name || 'unknown'}${ctx.community?.need ? ` (${ctx.community.need})` : ''}; residents: ${(ctx.residents || []).join(', ') || 'none named'}; the situation's object will be drawn as: ${ctx.cueKit || 'a kit piece'}; the quest's boss: ${ctx.boss || 'none named'}.
Every sign must be something the world shows. There is no HUD and no counter. Never make it unwinnable.${ctx.plan ? `\nThe district's plan (already authored; write fiction that fits it): ${JSON.stringify(ctx.plan)}` : ''}${ctx.campaign ? '\n' + require('./campaignContext').render(ctx.campaign) + '\n' + require('./campaignContext').ASK : ''}
Recent districts in other sessions. Avoid repeating these exactly:
${recent || '- none yet.'}`;
}
async function author($, ctx, { request = require('./generationContracts').request, dir = module.exports.directory } = {}) {
  const work = async agent => {
    if (typeof agent.user === 'function') await agent.user(prompt(ctx, dir));
    return request(agent, { component: 'district-fiction', context: { genre: ctx.genre }, parameters: parameters(), validate: v => validate(v, ctx, dir) });
  };
  const result = typeof $?.run === 'function' ? await $.run(work, null, { shouldSaveToLog: false }) : await work($);
  if (result?.value === null || result?.value === undefined) throw Object.assign(Error('District fiction failed after retries: ' + String(result?.error?.message || 'no accepted answer')), { code: 'DISTRICT_FICTION_FAILED', cause: result?.error });
  remember(result.value, ctx, dir);
  return result.value;
}
module.exports = { TEXT, STAGES, parameters, check, validate, prompt, author, signature, read, remember, FILE, KEEP, directory };
