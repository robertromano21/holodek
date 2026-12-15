'use strict';
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
if (require.main === module) process.chdir(root);
const serverLog = require.main === module ? require('../serverLogger').installServerLogger(undefined, { component: 'portrait-workshop' }) : null;
const Flags = require('../retort/worldFlags');
const Models = require('../retort/gameModels');
const RoomArt = require('../retort/roomIllustration');
const Painter = require('../assets/roomIllustration');
const RoomBrief = require('../assets/portraitRoomBrief');
const Diagnostics = require('../retort/workshopDiagnostics');
const PencilStudio = require('./portrait-studio.cjs');
const SceneStudio = require('../retort/scenePlanSpec');
// Portraits are scene plans drawn by assets/sceneAssembly.js. HOLODEK_PORTRAIT_PENCIL=1 restores the pencil-1 mark drawings.
// A request that carries a pencil-1 study or drawing stays on the pencil path so saved work still reviews.
const pencilInput = body => !!(body?.study?.masses || body?.plan?.format === 'pencil-1');
const studioFor = body => Flags.on('PORTRAIT_PENCIL') || pencilInput(body) ? PencilStudio : SceneStudio;
const Studio = { prepare: (phase, body) => studioFor(body).prepare(phase, body), canReview: model => SceneStudio.canReview(model),
  workOrder: (phase, target, input) => studioFor(input).workOrder(phase, target, input),
  author: (phase, job, input, ...rest) => studioFor(input).author(phase, job, input, ...rest) };
const { clean } = require('../retort/privateDiagnostics');
const { localOllamaURL } = require('../retort/pcModelHost');

const port = 3000;
const workshop = 'holodek-room-portraits';
const assets = ['designCatalog.js', 'genreFixtures.js', 'genreFurnishings.js', 'architectureDesigns.js', 'urbanDesigns.js',
  'genreExpansion.js', 'sceneryGrammar.browser.js', 'roomIllustration.js',
  'roomArtPrompt.js', 'portraitRoomBrief.js', 'portraitDrawing.js', 'sceneAssembly.js', 'portraitScene.js', 'portrait-samples.js', 'retroGraphics.js', 'portrait-workshop.js'];

function withModel(model, work) {
  const previous = Models.current().id;
  Models.restore(model);
  try { return Models.withSnapshot(work); }
  finally { Models.restore(previous); }
}

function planningPrompt(target, model) {
  return RoomBrief.planningPrompt(target, model, Flags.snapshot());
}

function ollamaEndpoint(route) { return localOllamaURL().replace(/\/v1$/, '') + route; }

function ollamaRecipeSchema(schema, field, recovery) {
  const result = { ...schema };
  // Ollama's grammar applies numeric bounds to integer fields. Room geometry
  // and component counts are whole numbers in the painter's recipe.
  if (schema.type === 'number') result.type = 'integer';
  else if (Array.isArray(schema.type)) result.type = schema.type.map(value => value === 'number' ? 'integer' : value);
  if (schema.properties) {
    result.properties = Object.fromEntries(Object.entries(schema.properties)
      .map(([key, child]) => [key, ollamaRecipeSchema(child, key, recovery)]));
  }
  if (schema.items) result.items = ollamaRecipeSchema(schema.items, undefined, recovery);
  if (field === 'layers') {
    Object.assign(result, { minItems: 6, maxItems: 36 });
    if (recovery && result.items?.properties?.kind) {
      const fields = result.items.properties;
      fields.kind = { type: 'string', enum: Painter.allKinds };
      for (const key of ['ink', 'parts', 'assembly']) if (fields[key]?.type?.includes('null')) fields[key] = { type: 'null' };
      // The painter discards box outlines on built-in scenery. Supply a valid
      // box when the Retort schema requires the ink key on every layer.
      if (fields.ink?.type === 'string') fields.ink.enum = ['solid 0,0 100,0 100,100 0,100'];
    }
  }
  if (['sky', 'ground', 'shadow', 'stone', 'accent', 'light', 'color', 'shade', 'detail'].includes(field)) {
    result.pattern = '^#[0-9a-fA-F]{6}$';
  }
  return result;
}

function ollamaRecipeRequest(body, schema) {
  const fullRecipe = !!schema.properties?.layers;
  const recovery = fullRecipe && body.messages.at(-1)?.content?.startsWith('The previous structured answer failed validation:');
  const instructions = !fullRecipe ? 'Return only the requested correction fields as JSON, with whole pixel coordinates and counts.'
    : recovery ? 'Return a complete corrected recipe. Use pieces from the built-in painters in the schema and keep each bounding box partially inside the canvas. Keep the original composition, colors, and scene details.'
      : 'Return the JSON object matching the response schema. Set the projection first. Lay out the visible sky or rear wall, smaller distant silhouettes, overlapping middle shapes, and distinct cropped foreground. Place every described visual subject; give nearby materials and their lit and shadowed faces different colors. Use 10–18 layers where the room calls for them. Use null for unused details where the schema permits, whole pixel coordinates, and six-digit hex colors.';
  return {
    model: body.model, messages: [...body.messages, { role: 'user', content: instructions }],
    stream: false, think: 'low', format: ollamaRecipeSchema(schema, undefined, recovery),
    options: { temperature: body.temperature, top_p: body.top_p, num_ctx: 32768, num_predict: 16384 },
  };
}

function localRecipeClient() {
  return { chat: { completions: { async create(body, options) {
    const answer = body.tools?.[0]?.function;
    if (!answer?.parameters) return Models.getLocalClient('gpt-oss-20b').chat.completions.create(body, options);
    // Ollama's tool mode can omit required fields and ignore enums. Use its JSON
    // grammar and leave room for the drawing brief plus a detailed recipe.
    const response = await fetch(ollamaEndpoint('/api/chat'), {
      method: 'POST', redirect: 'error', signal: options.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ollamaRecipeRequest(body, answer.parameters)),
    });
    if (!response.ok) throw Error('Ollama returned HTTP ' + response.status + '.');
    const result = await response.json();
    if (result.model !== body.model) throw Error('Ollama returned a different planning model.');
    return (async function* () {
      const content = result.message?.content?.trim();
      const accepted = content && result.done && result.done_reason === 'stop';
      if (accepted) yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: answer.name, arguments: content } }] } }] };
      yield { choices: [{ finish_reason: accepted ? 'tool_calls' : result.done_reason || 'stop' }],
        usage: { prompt_tokens: result.prompt_eval_count, completion_tokens: result.eval_count } };
    })();
  } } } };
}

async function authorPlan(target, model) {
  const models = model === 'gpt-oss-20b' ? {
    ...Models,
    getLocalClient: localRecipeClient,
  } : Models;
  const runtime = require('../retort/gameRetort').createRuntime({ models, log() {} });
  return withModel(model, () => runtime.run(runtime.retort($ => {
    $.model = model;
    return RoomArt.generate($, target);
  }), null, { shouldSaveToLog: false }));
}

async function workshopModels() {
  let local = new Set();
  if (!Models.hostedOnly) {
    try {
      const response = await fetch(ollamaEndpoint('/api/tags'), { signal: AbortSignal.timeout(3000), redirect: 'error' });
      if (response.ok) local = new Set((await response.json()).models.map(row => row.name || row.model));
    } catch { /* The workshop can run without Ollama. */ }
  }
  const keys = Models.keys();
  const options = Models.catalog.filter(row => row.local ? local.has(row.apiModel) || local.has(row.apiModel + ':latest') : keys[Models.providerOf(row)] !== 'none')
    .map(row => ({ id: row.id, name: row.name, local: !!row.local, vision: Studio.canReview(row) }));
  const selected = options.find(row => row.id === Models.DEFAULT_MODEL) || options.find(row => row.id === 'gpt-oss-20b') ||
    options.find(row => row.local) || options[0];
  return { options, selected: selected?.id || Models.DEFAULT_MODEL, hostedOnly: Models.hostedOnly };
}

function recipeError(error, model) {
  const message = String(error.message || '');
  const providerError = error => ({ error, ...(model.local ? {} : { code: 'provider_unavailable' }) });
  if (/context|budget|output limit/i.test(message)) return { error: 'The model did not finish the scene plan. It will need another attempt with the same brief.' };
  if (/timeout|timed out/i.test(message)) return providerError(`${model.name} timed out while planning the portrait.`);
  if (/unknown kind|ink outline|invalid room art component|component layers/i.test(message))
    return { error: 'The model returned a drawing layer the renderer could not use. Try generating again from the same brief.' };
  if (/schema|invalid room (?:art|illustration)|distinct material|invalid structured|empty answer|no final/i.test(message))
    return { error: 'The model replied, but its drawing recipe did not pass validation. Try generating again from the same brief.' };
  if (/\b(?:401|403)\b|unauthori[sz]ed|API key/i.test(message)) return providerError(`The provider rejected the credentials for ${model.name}.`);
  if (/model_not_found|model .*does not exist|do not have access/i.test(message))
    return providerError(`The provider account could not access ${model.name}.`);
  if (/\b429\b|rate limit|quota/i.test(message)) return providerError(`The provider reached its usage limit for ${model.name}.`);
  if (/unavailable|connect|Ollama returned HTTP|\b5(?:00|02|03|04)\b/i.test(message))
    return providerError(model.local ? `${model.name} is unavailable. Check that Ollama is running.` : `The workshop could not reach the API for ${model.name}.`);
  return { error: `${model.name} could not complete the drawing recipe. Try generating again or select another model.` };
}

function createApp({ author = authorPlan, studio = Studio.author, listModels = workshopModels, stop } = {}) {
  const app = express();
  let generating = false, stopping = false;
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const address = req.socket.remoteAddress;
    const host = req.get('Host');
    const localPort = req.socket.localPort;
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(address) ||
        ![`127.0.0.1:${localPort}`, `localhost:${localPort}`].includes(host) ||
        (req.method === 'POST' && req.get('Origin') !== 'http://' + host)) {
      return res.status(403).json({ error: 'Open the workshop at its local 127.0.0.1 address.' });
    }
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/', (_req, res) => res.redirect('/portrait-workshop.html'));
  app.get('/portrait-workshop.html', (_req, res) => {
    const browserFlags = { ...Flags.snapshot(), PORTRAIT_PENCIL: Flags.on('PORTRAIT_PENCIL') };
    const page = fs.readFileSync(path.join(root, 'portrait-workshop.html'), 'utf8');
    res.type('html').send(page.replace(/\/\* WORKSHOP_FLAGS \*\/ \{[^}]+\}/, JSON.stringify(browserFlags)));
  });
  for (const file of assets) app.get('/assets/' + file, (_req, res) => res.sendFile(path.join(root, 'assets', file)));
  app.get('/api/health', (_req, res) => res.json({ workshop, ready: true, pid: process.pid }));
  app.get('/api/models', async (_req, res, next) => {
    try { res.json(await listModels()); } catch (error) { next(error); }
  });
  app.use('/api/studio', express.json({ limit: '160kb' }));
  app.use('/api', express.json({ limit: '12kb' }));
  app.post('/api/workshop-event', Diagnostics.browserHandler('portrait'));
  if (stop) app.post('/api/stop', (req, res) => {
    if (req.body?.pid !== process.pid) return res.status(409).json({ error: 'The workshop process changed. Run the stop command again.' });
    if (generating || stopping) return res.status(409).json({ error: 'Wait for the current portrait or shutdown to finish.' });
    stopping = true;
    res.once('finish', stop);
    res.json({ stopping: true });
  });
  function prepare(req, res) {
    try {
      const target = RoomBrief.targetFrom(req.body || {});
      const model = req.body?.model || Models.DEFAULT_MODEL;
      const modelInfo = Models.catalog.find(row => row.id === model);
      if (!modelInfo) throw Error('Choose a supported planning model.');
      return { target, model, modelInfo };
    } catch (error) { res.status(400).json({ error: error.message }); return null; }
  }
  app.post('/api/prompt', (req, res) => {
    const job = prepare(req, res);
    if (job) res.json({ prompt: planningPrompt(job.target, job.model) });
  });
  // A compact trace of the plan the model chose, so a logged generation can be compared with its brief and re-rendered.
  const planSummary = plan => plan && plan.parts ? clean(`${plan.archetype} ${plan.camera?.projection}/${plan.camera?.eye}/h${plan.camera?.horizon} light ${plan.light?.kind} | ` +
    plan.parts.map(p => [p.kind, p.variant, p.role === 'subject' ? 'SUBJECT' : '', p.distance != null ? 'd' + p.distance : '', p.size != null ? 's' + p.size : '', p.count != null ? 'n' + p.count : '',
      p.x != null ? 'x' + p.x : '', p.y != null ? 'y' + p.y : ''].filter(Boolean).join(':')).join(' '), 1800) : undefined;
  app.post('/api/studio/:phase', async (req, res) => {
    const phase = req.params.phase;
    if (!['thumbnails', 'drawing', 'review'].includes(phase)) return res.sendStatus(404);
    const job = prepare(req, res);
    if (!job) return;
    if (phase === 'review' && !Studio.canReview(job.modelInfo))
      return res.status(400).json({ error: 'Select a vision-capable API model to review the drawing.' });
    let input;
    try { input = Studio.prepare(phase, req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    if (generating || stopping) return res.status(409).json({ error: 'The workshop is busy.' });
    const { target, model, modelInfo } = job;
    const started = Date.now(), trace = { request: randomUUID(), session: Diagnostics.sessionId(req.body?.session),
      model, genre: target.visualGenre, indoor: target.indoor };
    const log = (status, details, failure) => Diagnostics.write('portrait', { ...trace, phase: phase + '_' + status,
      elapsedMs: Date.now() - started, ...details }, failure);
    generating = true;
    try {
      log('started', { room: target.name, ...(input.study ? { view: input.study.view } : {}), image: phase === 'review' });
      if (!(await listModels()).options.some(row => row.id === model)) {
        log('model_unavailable', {}, true);
        return res.status(409).json({ error: `${modelInfo.name} is no longer available. Reload the workshop to refresh the model list.`,
          ...(!modelInfo.local ? { code: 'provider_unavailable' } : {}) });
      }
      const result = await studio(phase, { ...job, onRepair: error => log('repair', { causes: Diagnostics.summarizeError(error) }, true) }, input);
      const plan = phase === 'drawing' ? result : result.plan;
      log('ready', { ...(plan ? { layers: plan.layers.length, plan: planSummary(plan) } : { views: result.studies.map(study => study.view), selected: result.selected,
          studies: result.studies.map(study => planSummary(study.plan)) }),
        ...(phase === 'review' ? { changed: result.changed, critique: result.critique,
          preferred: result.assessment?.preferred, meetsStyle: result.assessment?.meetsStyle,
          assessment: result.assessment?.reason } : {}) });
      const prompt = Studio.workOrder(phase, target, input);
      if (!plan) return res.json({ prompt, ...result });
      const portrait = { version: 1, name: target.name, description: target.description, source: RoomArt.fingerprint(target), plan };
      res.json({ prompt, portrait, ...(phase === 'review' ? { critique: result.critique, changed: result.changed, assessment: result.assessment } : {}) });
    } catch (error) {
      log('failed', { causes: Diagnostics.summarizeError(error) }, true);
      const failure = recipeError(error, modelInfo);
      if (phase === 'review' && !failure.code) failure.error = `${modelInfo.name} could not finish the visual review. The first drawing is still available.`;
      res.status(502).json(failure);
    } finally { generating = false; }
  });
  app.post('/api/generate', async (req, res) => {
    const job = prepare(req, res);
    if (!job) return;
    if (generating || stopping) return res.status(409).json({ error: stopping ? 'The portrait workshop is stopping.' : 'A portrait is already being planned.' });
    const { target, model, modelInfo } = job;
    const start = Date.now(), trace = { request: randomUUID(), session: Diagnostics.sessionId(req.body?.session), model,
      genre: target.visualGenre, indoor: target.indoor };
    generating = true;
    Diagnostics.write('portrait', { ...trace, phase: 'generation_started', descriptionChars: target.description.length });
    try {
      if (!(await listModels()).options.some(row => row.id === model)) {
        Diagnostics.write('portrait', { ...trace, phase: 'model_unavailable', elapsedMs: Date.now() - start }, true);
        return res.status(409).json({ error: `${modelInfo.name} is no longer available. Reload the workshop to refresh the model list.`,
          ...(!modelInfo.local ? { code: 'provider_unavailable' } : {}) });
      }
      const prompt = planningPrompt(target, model);
      const plan = Painter.validate(await author(target, model));
      Diagnostics.write('portrait', { ...trace, phase: 'plan_ready', elapsedMs: Date.now() - start,
        view: plan.view, projection: plan.projection, layers: plan.layers.length });
      res.json({ prompt, portrait: { version: 1, name: target.name, description: target.description, source: RoomArt.fingerprint(target), plan } });
    } catch (error) {
      Diagnostics.write('portrait', { ...trace, phase: 'generation_failed', elapsedMs: Date.now() - start,
        causes: Diagnostics.summarizeError(error) }, true);
      res.status(502).json(recipeError(error, modelInfo));
    } finally { generating = false; }
  });
  app.use((error, _req, res, _next) => res.status(error.status === 400 || error.status === 413 ? error.status : 500)
    .json({ error: error.status === 413 ? 'The request is too large.' : error.status === 400 ? 'Enter valid JSON.' : 'The workshop request failed.' }));
  return app;
}

if (require.main === module) {
  const app = createApp({ stop: () => server.close() });
  const server = app.listen(port, '127.0.0.1', () => console.info(`Room Portrait Workshop http://127.0.0.1:${port}/portrait-workshop.html`))
    .on('error', error => {
      console.error(`Room Portrait Workshop could not listen on port ${port}: ${error.code || 'server error'}`);
      process.exitCode = 1; void serverLog?.close();
    });
  server.once('close', () => { console.info('[PortraitWorkshop] Session stopped.'); void serverLog?.close(); });
}

module.exports = { createApp, ollamaRecipeRequest };
