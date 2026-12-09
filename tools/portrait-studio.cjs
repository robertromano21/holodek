'use strict';
const { createCanvas } = require('canvas');
const Drawing = require('../assets/portraitDrawing');
const Models = require('../retort/gameModels');
const { localOllamaURL } = require('../retort/pcModelHost');

const string = { type: 'string' };
const integer = { type: 'integer' };
const array = items => ({ type: 'array', items });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const layer = object({ name: string, marks: string });
const inks = ['#17141e', '#50485d', '#a39aab', '#f2eadd'];
const study = object({ title: string, intent: string, masses: array(object({ pigment: { ...string, enum: inks }, contour: string })) });
const schemas = {
  drawing: object({ ground: string, layers: array(layer) }),
  review: object({ critique: string, edits: array(object({ index: integer, marks: string })) }),
  assessment: object({ preferred: { ...string, enum: ['first', 'revision'] }, reason: string,
    meetsStyle: { type: 'boolean' }, shapes: string, depth: string, ink: string, pixels: string }),
};
const { workOrder } = Drawing;

const canReview = model => Models.providerOf(model) === 'openai' && !model.local;

function paperFor(plan, omittedIndex) {
  const paper = createCanvas(Drawing.width, Drawing.height);
  Drawing.paint(paper.getContext('2d'), plan, omittedIndex);
  return paper;
}

function visibleLayers(plan, first) {
  const original = first.toBuffer('raw');
  return plan.layers.map(({ name }, index) => {
    const without = paperFor(plan, index).toBuffer('raw');
    let count = 0, left = Drawing.width, top = Drawing.height, right = 0, bottom = 0;
    for (let i = 0; i < original.length; i += 4) {
      if (original.readUInt32LE(i) === without.readUInt32LE(i)) continue;
      const y = Math.floor(i / 4 / Drawing.width), x = i / 4 % Drawing.width;
      count++;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
    return { index, name, pixels: count, ...(count ? { bounds: [left, top, right, bottom] } : {}) };
  });
}

function reviewImage(...drawings) {
  const proof = createCanvas(Drawing.width * 2 * drawings.length, Drawing.height * 2);
  const ctx = proof.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  drawings.forEach((drawing, index) => ctx.drawImage(drawing, index * Drawing.width * 2, 0, Drawing.width * 2, proof.height));
  return proof.toDataURL('image/png');
}

async function completion(model, phase, prompt, image, schema) {
  const messages = [{ role: 'system', content: 'You are an environment pixel artist. Return your work as the requested structured JSON.' },
    { role: 'user', content: image ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image } }] : prompt }];
  if (model.local) {
    const format = structuredClone(schema);
    if (phase === 'thumbnails') {
      for (const entry of Object.values(format.properties.studies.properties)) {
        const masses = entry.properties.masses;
        Object.assign(masses, { minItems: 4, maxItems: 9 });
        masses.items.properties.contour.pattern = '^(?:[0-9]{1,3},[0-9]{1,3} ){2,27}[0-9]{1,3},[0-9]{1,3}$';
      }
    }
    const response = await fetch(localOllamaURL().replace(/\/v1$/, '') + '/api/chat', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model.apiModel, messages, stream: false, think: 'low', format,
        options: { num_ctx: 12288, num_predict: 6500 } }),
    });
    if (!response.ok) throw Error('Ollama returned HTTP ' + response.status + '.');
    const result = await response.json();
    if (!result.done || result.done_reason !== 'stop') throw Error('Ollama did not finish the drawing within its output limit.');
    return JSON.parse(result.message.content);
  }
  // The website model worker accepts text messages. Send the workshop's PNG from the PC.
  const client = image ? Models.getDirectOpenAIClient()
    : Models.providerOf(model) === 'groq' ? Models.getGroqClient()
      : Models.providerOf(model) === 'xai' ? Models.getXaiClient() : Models.getClient();
  if (!client) throw Error('The workshop has no API key for the selected model.');
  const result = await client.chat.completions.create({
    model: model.apiModel || model.id, messages, stream: false,
    ...(model.reasoningNone ? { reasoning_effort: 'none' } : {}),
    response_format: { type: 'json_schema', json_schema: { name: 'portrait_' + phase, strict: true, schema } },
  }, { signal: AbortSignal.timeout(60000), timeout: 60000, maxRetries: 0 });
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== 'stop' || !choice.message?.content) throw Error('The selected model did not finish its ' + phase + ' answer.');
  return JSON.parse(choice.message.content);
}

function prepare(phase, input) {
  if (phase === 'drawing') return { study: Drawing.validateStudy(input?.study) };
  if (phase === 'review') return { plan: Drawing.validate(input?.plan) };
  return {};
}

function finish(phase, input, result, views) {
  if (phase === 'drawing') return Drawing.validate(result);
  if (phase === 'review') return Drawing.revise(input.plan, result);
  const studies = views.map(view => {
    const shot = result?.studies?.[view];
    return { ...shot, view, masses: shot?.masses?.map(mass => 'f ' + mass.pigment + ' ' + mass.contour) };
  });
  return Drawing.validateStudies({ ...result, studies, selected: views.indexOf(result?.selected) });
}

async function author(phase, { target, modelInfo, onRepair }, input, ask = completion) {
  const first = phase === 'review' ? paperFor(input.plan) : undefined;
  let prompt = workOrder(phase, target, input);
  if (first) prompt += '\nVisible pixels attributable to each layer and their canvas bounds. Layers with zero pixels are covered or blend into their surroundings:\n' +
    JSON.stringify(visibleLayers(input.plan, first));
  const image = first ? reviewImage(first) : undefined;
  const { views } = Drawing.direction(target);
  const schema = schemas[phase] || object({
    studies: object(Object.fromEntries(views.map(view => [view, study]))), selected: { ...string, enum: views }, reason: string,
  });
  const answer = await ask(modelInfo, phase, prompt, image, schema);
  let result, revision;
  function accept(value) {
    const candidate = finish(phase, input, value, views);
    if (first) {
      revision = paperFor(candidate.plan);
      if (first.toBuffer('raw').equals(revision.toBuffer('raw'))) throw Error('The edits do not change the visible drawing.');
    }
    return candidate;
  }
  try { result = accept(answer); }
  catch (error) {
    onRepair?.(error);
    const repair = `The previous answer could not be drawn. ${error.message} Return a complete corrected answer with the same artistic intent. Previous answer:\n${JSON.stringify(answer)}`;
    result = accept(await ask(modelInfo, phase, prompt + '\n' + repair, image, schema));
  }
  if (!first) return result;
  try {
    const assessment = await ask(modelInfo, 'assessment', workOrder('assessment', target), reviewImage(first, revision), schemas.assessment);
    if (!['first', 'revision'].includes(assessment?.preferred) || typeof assessment.meetsStyle !== 'boolean' ||
        ['reason', 'shapes', 'depth', 'ink', 'pixels'].some(key => typeof assessment[key] !== 'string' || !assessment[key].trim() || assessment[key].length > 500))
      throw Error('The comparison did not return a complete style assessment.');
    return { ...result, assessment };
  } catch (error) {
    onRepair?.(error);
    return result;
  }
}

module.exports = { prepare, author, canReview, workOrder };
