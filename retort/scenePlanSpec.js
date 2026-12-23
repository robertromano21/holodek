'use strict';
// Room portrait scene plans (format scene-1), following the trait-spec pattern:
//  - the prompt lists only enumerated archetypes, cameras and part kinds; answers use JSON mode / a strict schema
//  - each answer is normalised and validated; an invalid answer is re-asked with the validation problems (up to 3 attempts)
//  - the model authors a complete palette; missing or contradictory palettes are retried, never filled from a genre default
// Same interface as tools/portrait-studio.cjs: prepare, author, canReview, workOrder.
const zlib = require('node:zlib');
const Scene = require('../assets/sceneAssembly');
const Portrait = require('../assets/portraitScene');
const Models = require('./gameModels');
const { localOllamaURL } = require('./pcModelHost');

const MAX_ATTEMPTS = 5;
const { workOrder, schemas } = Portrait;
const canReview = model => Models.providerOf(model) === 'openai' && !model.local;

let Kits = null;
try { Kits = require('../assets/genreKits'); } catch { Kits = null; }

// Genre accent and highlight pigments from the character genre kits tint the scene palette where the
// scene library has no hand-tuned palette, so portraits and characters share a colour family.
function paletteFor(genre) {
  const id = Scene.pickGenre(genre);
  const kit = Kits?.GENRES?.[id]?.palette;
  const overrides = {};
  if (kit && id !== 'children-of-the-grave') {
    if (/^#[0-9a-f]{6}$/i.test(kit.accent || '')) overrides.accent = kit.accent;
    if (/^#[0-9a-f]{6}$/i.test(kit.highlight || '')) overrides.glow = kit.highlight;
  }
  return Scene.palette(id, null, Object.keys(overrides).length ? overrides : undefined);
}

function withPalette(raw, genre) {
  return { ...(raw || {}), genre: genre || raw?.genre };
}

function png(rgba, w, h, scale = 2) {
  const W = w * scale, H = h * scale, row = W * 4 + 1, raw = Buffer.alloc(row * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = ((y / scale | 0) * w + (x / scale | 0)) * 4, d = y * row + 1 + x * 4;
    raw[d] = rgba[s]; raw[d + 1] = rgba[s + 1]; raw[d + 2] = rgba[s + 2]; raw[d + 3] = 255;
  }
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]), sum = Buffer.alloc(4);
    len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Side-by-side proof at 2x for the vision model.
function reviewImage(...renders) {
  const w = Scene.width, h = Scene.height, n = renders.length, out = new Uint8ClampedArray(w * n * h * 4);
  renders.forEach((r, i) => { for (let y = 0; y < h; y++) out.set(r.rgba.subarray(y * w * 4, (y + 1) * w * 4), (y * w * n + i * w) * 4); });
  return 'data:image/png;base64,' + png(out, w * n, h).toString('base64');
}

function visibleParts(plan, render) {
  return plan.parts.map((part, index) => ({ index, kind: part.kind, variant: part.variant, role: part.role,
    pixels: render.coverage[index], ...(render.bounds[index] ? { bounds: render.bounds[index] } : {}) }));
}

// Generous output budget under the parameter name this model accepts.
// GPT-5+, GPT-6, and o-series reject `max_tokens` (HTTP 400 unsupported_parameter).
const OUTPUT_TOKENS = 16384;
function outputTokenParam(model, n = OUTPUT_TOKENS) {
  const id = String(model?.apiModel || model?.id || '');
  const provider = model?.local ? 'local' : (model?.provider || 'openai');
  if (provider === 'openai' && /^(gpt-([5-9]|\d{2,})|o[1-9])/i.test(id)) return { max_completion_tokens: n };
  return { max_tokens: n };
}

async function completion(model, phase, prompt, image, schema, problems) {
  const messages = [{ role: 'system', content: 'You are an environment pixel artist who plans scenes from a fixed part library. Return your work as the requested structured JSON.' },
    { role: 'user', content: image ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }] : prompt }];
  if (problems?.length) messages.push({ role: 'user', content: 'Your previous answer failed validation:\n- ' + [...new Set(problems)].join('\n- ') +
    '\nFix every listed point (if a subject keeps vanishing, choose an upright subject kind or a different view) and return a corrected JSON object with the same artistic intent.' });
  if (model.local) {
    const response = await fetch(localOllamaURL().replace(/\/v1$/, '') + '/api/chat', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model.apiModel, messages, stream: false, think: model.reasoningEffort === 'none' ? false : 'low', format: schema,
        options: { ...(/^(?:qwen3\.5-|minicpm5-)/.test(String(model.apiModel || model.id || '')) ? {} : { num_ctx: 32768 }), num_predict: 16384 } }),
    });
    if (!response.ok) throw Error('Ollama returned HTTP ' + response.status + '.');
    const result = await response.json();
    if (!result.done || result.done_reason !== 'stop') {
      const error = Error('The model did not finish the JSON; return the complete object.');
      error.problems = [error.message];
      throw error;
    }
    const answer = String(result.message.content ?? '');
    return JSON.parse(model.stripThink ? answer.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '').trim() : answer);
  }
  const client = image ? Models.getDirectOpenAIClient()
    : Models.providerOf(model) === 'groq' ? Models.getGroqClient()
      : Models.providerOf(model) === 'xai' ? Models.getXaiClient() : Models.getClient();
  if (!client) throw Error('The workshop has no API key for the selected model.');
  const result = await client.chat.completions.create({
    model: model.apiModel || model.id, messages, stream: false, ...outputTokenParam(model),
    ...(model.reasoningNone ? { reasoning_effort: 'none' } : {}),
    response_format: { type: 'json_schema', json_schema: { name: 'scene_' + phase, strict: true, schema } },
  }, { signal: AbortSignal.timeout(180000), timeout: 180000, maxRetries: 0 });
  const choice = result.choices?.[0];
  if (choice?.finish_reason === 'length' || (choice?.finish_reason !== 'stop' || !choice.message?.content)) {
    const error = Error(choice?.finish_reason === 'length'
      ? 'The model did not finish the JSON; return the complete object.'
      : 'The selected model did not finish its ' + phase + ' answer.');
    if (choice?.finish_reason === 'length') error.problems = [error.message];
    throw error;
  }
  return JSON.parse(choice.message.content);
}

function prepare(phase, input) {
  const genre = input?.genre || input?.visualGenre;
  if (phase === 'drawing') return { study: Portrait.validateStudy(input?.study) };
  if (phase === 'review') {
    const out = { plan: Portrait.validate(withPalette(input?.plan, input?.plan?.genre || genre)) };
    if (input?.study) out.study = Portrait.validateStudy(input.study);
    return out;
  }
  return {};
}

function failure(problems) {
  const error = Error('The scene plan failed validation: ' + problems.join('; '));
  error.problems = problems;
  return error;
}

// Turn one model answer into the phase result, or throw with problems the model can fix.
function finish(phase, target, input, answer, attempt = MAX_ATTEMPTS) {
  const genre = target.visualGenre;
  if (phase === 'thumbnails') {
    const raw = answer?.studies || {};
    const list = Portrait.slots.map(slot => raw[slot]);
    if (list.some(study => !study)) throw failure(['return all three views']);
    const problems = [];
    const studies = list.map((study, i) => {
      const { plan, problems: found } = Portrait.check(withPalette({ ...study, genre }), { minParts: 4, genre, description: target.description });
      // Views are block-in drafts: only structural problems are fatal; subject size and occlusion are refitted later.
      found.filter(problem => !/covers only|hidden by nearer/.test(problem)).forEach(problem => problems.push(`view ${Portrait.slots[i]}: ${problem}`));
      return { title: study.title, intent: study.intent, plan };
    });
    // Description fidelity (first answer only, so it costs at most one retry): some view should feature the brief's main thing.
    const lead = Portrait.coverage(target.description, { parts: [] }).lead;
    if (attempt === 1 && lead && !studies.some(study => Portrait.coverage(target.description, study.plan).subjectMatches))
      problems.push(`no view makes the brief's main feature, the ${lead.noun}, its subject; give at least one view a ${lead.suggest} subject`);
    if (problems.length) throw failure(problems);
    try { return Portrait.validateStudies({ studies, selected: answer.selected, reason: answer.reason }); }
    catch (error) { throw failure([error.message]); }
  }
  if (phase === 'drawing') {
    const keep = input.study.plan;
    const { plan, problems } = Portrait.check(withPalette({ ...answer, genre }), { minParts: 6, genre, keep, description: target.description });
    if (plan.archetype !== keep.archetype) problems.push(`keep the chosen archetype ${keep.archetype}`);
    const missing = Portrait.coverage(target.description, plan).missing;
    if (attempt === 1 && missing.length) problems.push(`the brief names ${missing.map(f => f.noun).join(', ')} but no part draws ${missing.length > 1 ? 'them' : 'it'}; add ${missing.map(f => f.suggest).join(', ')}`);
    if (problems.length) throw failure(problems);
    return plan;
  }
  let revised;
  try { revised = Portrait.revise(input.plan, answer, { genre: input.plan.genre }); }
  catch (error) { throw failure([error.message]); }
  // same normalize / draw-order / window-preservation path as the first draw; openings come from the thumbnail when we have it
  const keep = input.study?.plan || input.plan;
  const checked = Portrait.check(withPalette(revised.plan, input.plan.genre), { minParts: 4, genre: input.plan.genre, keep, description: target.description });
  if (checked.problems.length) throw failure(checked.problems);
  revised.plan = checked.plan;
  return revised;
}

async function author(phase, { target, modelInfo, onRepair }, input, ask = completion) {
  const keep = input.study?.plan || input.keep || input.sketch;
  const first = phase === 'review' ? Scene.render(input.plan, { sketch: input.plan, keep }) : undefined;
  let prompt = workOrder(phase, target, input);
  if (first) prompt += '\nVisible pixels of each part and their canvas bounds [left, top, right, bottom]. Parts with few pixels are hidden or tiny:\n' +
    JSON.stringify(visibleParts(input.plan, first));
  const image = first ? reviewImage(first) : undefined;
  let problems = null, result, revision, lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && !result; attempt++) {
    try {
      const answer = await ask(modelInfo, phase, prompt, image, schemas[phase], problems);
      const candidate = finish(phase, target, input, answer, attempt);
      if (first) {
        revision = Scene.render(candidate.plan, { sketch: candidate.plan, keep });
        if (Buffer.from(revision.rgba).equals(Buffer.from(first.rgba))) throw failure(['the edits do not change the visible image; change the subject or a visible part']);
      }
      result = candidate;
    } catch (error) {
      lastError = error;
      problems = error.problems || [error.message];
      onRepair?.(error);
      if (!error.problems) throw error;            // transport or provider failures are not retried here
    }
  }
  if (!result) {
    const error = lastError || Error('The model did not return a complete, description-consistent plan after ' + MAX_ATTEMPTS + ' attempts.');
    if (/palette|colour|color|lights/.test(String(error.message))) error.message = 'The model did not return a complete palette and lighting consistent with the description after ' + MAX_ATTEMPTS + ' attempts. Drawing nothing. ' + error.message;
    throw error;
  }
  if (!first) return result;
  try {
    const assessment = await ask(modelInfo, 'assessment', workOrder('assessment', target), reviewImage(first, revision), schemas.assessment);
    if (!['first', 'revision'].includes(assessment?.preferred) || typeof assessment.meetsStyle !== 'boolean' ||
        ['reason', ...Object.keys(Portrait.assessmentKeys)].some(key => typeof assessment[key] !== 'string' || !assessment[key].trim()))
      throw Error('The comparison did not return a complete assessment.');
    return { ...result, assessment };
  } catch (error) {
    onRepair?.(error);
    return result;
  }
}

module.exports = { prepare, author, canReview, workOrder, paletteFor, reviewImage, png, completion, outputTokenParam, OUTPUT_TOKENS, MAX_ATTEMPTS };
