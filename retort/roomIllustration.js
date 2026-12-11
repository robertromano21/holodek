'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Art = require('../assets/roomIllustration');
const Grammar = require('../assets/sceneryGrammar');
const Pieces = require('../assets/sceneryPieces');
const Contracts = require('./generationContracts');
const Repair = require('./generationRepair');
const Catalog = require('../assets/designCatalog');
const Flags = require('./worldFlags');
const directory = path.join(__dirname, '..', '.retort-data', 'room-art');
const compositionEnabled = () => Flags.on('ROOM_ART_COMPOSITION');
const RoomArtPrompt = require('../assets/roomArtPrompt');
const { inkInstructions, sceneCamera, sceneDirection, structureInstructions, atmosphereInstructions } = RoomArtPrompt;
const hexColor = /^#[0-9a-fA-F]{6}$/;
const baseColors = ['sky', 'ground', 'shadow', 'stone', 'accent', 'light'];
const pigmentFields = ['color', 'shade', 'detail'];
const pieceRefs = [
  'wall_seg', 'wall_seg:stone', 'roof', 'roof:gable', 'roof:dome', 'roof:onion',
  'tower_body', 'floor', 'window', 'window:arched', 'door', 'archway',
  'column', 'column:fluted', 'colonnade_bay', 'colonnade_bay:stone',
  'stairs', 'buttress', 'lantern', 'foliage', 'rock', 'panel'
];

function recipeFields() {
  return {
    parts: { ...Contracts.object(Object.fromEntries(Object.entries(Grammar.PART_VARIANTS).map(([slot, variants]) => [slot, Contracts.choice(variants)]))), optional: true },
    assembly: { ...Contracts.object({
      preset: Contracts.choice(Grammar.presetNames()),
      condition: Contracts.choice(Grammar.CONDITIONS),
      roof: Contracts.choice(Pieces.ROOFS),
      windows: Contracts.choice(Pieces.WINDOWS),
      material: Contracts.choice(Pieces.MATERIALS),
      stack: [Contracts.choice(pieceRefs)],
      attach: [Contracts.choice(pieceRefs)],
      repeat: [Contracts.choice(pieceRefs)]
    }), optional: true }
  };
}

function context(state, geoKey) {
  if (typeof geoKey !== 'string' || !/^-?\d+,-?\d+,-?\d+$/.test(geoKey)) throw Error('Invalid room coordinates.');
  const room = JSON.parse(state.getRoomNameDatabase() || '{}')[geoKey];
  if (!room || typeof room.name !== 'string') throw Error('That room is not registered.');
  const consoleText = state.getUpdatedGameConsole?.() || '';
  const c = state.getLastCoords();
  const here = `${c.x},${c.y},${c.z}` === geoKey;
  const description = Art.description(room, here ? consoleText.match(/^Room Description:[ \t]*(.*)$/m)?.[1] : '');
  if (typeof description !== 'string' || !description.trim()) throw Error('This room needs its saved description before it can be illustrated.');
  return { geoKey, name: room.name, description: description.trim(), indoor: room.classification?.indoor ?? room.indoor ?? room.isIndoor ?? null,
    biome: room.classification?.biome || '', realm: room.planarRealm ? { name: room.planarRealm.name, nature: room.planarRealm.nature, palette: room.planarRealm.palette } : null,
    ...(require('./worldFlags').on('CITY_COMPLETE') && room.cityRoom ? { city: require('./cityCompletion').artContext(room) } : {}),
    ...(require('./worldFlags').on('ARCHITECTURE_EXPANSION') ? { visualGenre:require('../assets/genreKits').resolve(room,require('./settingLayer').current()).genre } : {}),
    ...districtCue(state, geoKey) };
}
// District agenda (flag DISTRICT_AGENDA): the active pressure cue and its state, as room data the portrait draws with
// its existing parts. Absent when the flag is off or the room is not the community's home, so other briefs are unchanged.
function districtCue(state, geoKey) {
  if (!require('./worldFlags').on('DISTRICT_AGENDA')) return {};
  const cue = require('./districtAgenda').artCue(JSON.parse(state.getRoomNameDatabase() || '{}'), geoKey);
  return cue ? { districtCue: cue } : {};
}
function fingerprint(target) { return createHash('sha256').update('grave-room-art:2:' + JSON.stringify(target)).digest('hex'); }
function accepted(record, source) {
  if (!record || record.version !== 1 || record.source !== source) return null;
  try {
    const result = { version: 1, source, plan: Art.validate(record.plan) }, rasters = record.rasters;
    const png = value => {
      if (typeof value !== 'string' || value.length > 1024 * 1024 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value)) return false;
      const bytes = Buffer.from(value.slice(22), 'base64');
      return bytes.length >= 33 && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) === Art.width && bytes.readUInt32BE(20) === Art.height;
    };
    if (rasters?.version === Art.rasterVersion(result.plan) && rasters.source === source && png(rasters.modern) && png(rasters.retro)) result.rasters = rasters;
    return result;
  } catch { return null; }
}
function prompt(target) {
  return RoomArtPrompt.prompt(target, { framed: compositionEnabled(), compact: require('./graveMasterStoryPrompts').isHolodek1() });
}
// world1 ART_CATALOG: extra picks the artist chooses from; the client validator drops anything off-catalog (safe fallback).
function catalogFields() {
  const composition = Contracts.choice(Catalog.COMPOSITIONS);
  if (!Flags.on('ART_CATALOG')) return compositionEnabled() ? { composition, lighting: Contracts.choice(Catalog.LIGHTING) } : {};
  return { palette: Contracts.choice(Object.keys(Catalog.PALETTES)), lighting: Contracts.choice(Catalog.LIGHTING), composition, motif: Contracts.choice(Catalog.ORNAMENTS) };
}
function catalogPrompt(target) { return RoomArtPrompt.catalogPrompt(target, Flags.on('ART_CATALOG')); }

function alignColonnade(plan, camera) {
  const pillars = plan.layers.filter(p => ['pillar', 'pillars', 'column', 'columns', 'fluted_column'].includes(p.kind));
  if (!pillars.length) return plan;
  const remaining = plan.layers.filter(p => !pillars.includes(p) &&
    !(p.kind === 'portico' && camera.roofless && camera.towardArch) &&
    !(p.kind === 'crystal' && !camera.crystal)).map(p => {
    if (p.kind === 'cloud') return { ...p, depth: 'far', role: 'sky',
      ...(camera.clouds ? { y: Math.max(-32, p.y), h: Math.max(53, p.h), brush: 'cluster' } : {}) };
    if (['pavement', 'paving', 'floor'].includes(p.kind)) return { ...p, kind: 'floor', role: 'ground' };
    if (p.kind === 'wall' && p.w > 230) return { ...p, y: Math.max(p.y, plan.horizon - 44), h: Math.min(p.h, 62), depth: 'far', role: 'backdrop' };
    if (p.kind === 'arch' && camera.towardArch) {
      const w = Math.min(94, Math.max(45, p.w)), h = Math.min(95, Math.max(49, p.h));
      return { ...p, x: Math.round(plan.vanishing - w / 2), y: plan.horizon + 9 - h, w, h, depth: 'mid', role: 'hero' };
    }
    return p;
  });
  if (camera.farWall && !remaining.some(p => p.kind === 'wall')) {
    const wall = { kind: 'wall', y: Math.round(plan.horizon * .30), h: Math.round(plan.horizon * .83),
      color: plan.stone, shade: plan.shadow, detail: plan.accent, count: 4, pattern: 'cracked',
      depth: 'mid', role: 'backdrop', brush: 'hatch' };
    const right = plan.vanishing + 48;
    remaining.unshift({ ...wall, x: -13, w: plan.vanishing - 36 }, { ...wall, x: right, w: 331 - right });
  }
  const n = Math.min(4, Math.max(2, Math.round(pillars.length / 2)));
  for (const [side, edge] of [[0, 13], [1, 281]]) {
    for (let i = 0; i < n; i++) {
      const { ink, parts, assembly, ...p } = pillars[(side * n + i) % pillars.length];
      const scale = .68 ** i;
      const nearWidth = Math.min(34, Math.max(23, p.w));
      const nearHeight = Math.min(157, Math.max(126, p.h));
      const w = Math.round(nearWidth * scale), h = Math.round(nearHeight * scale), center = edge + nearWidth / 2;
      remaining.push({ ...p, kind: 'pillar', role: 'framing', brush: i === 0 ? 'hatch' : 'cluster',
        depth: i === 0 ? 'foreground' : 'mid', x: Math.round(plan.vanishing + (center - plan.vanishing) * scale - w / 2),
        y: Math.round(plan.horizon + (184 - plan.horizon) * scale) - h, w, h,
        detail: camera.warmBacklight ? plan.light : p.detail });
    }
  }
  return { ...plan, projection: 'one_point', layout: 'auto', composition: 'symmetrical_nave', groundPattern: 'tiles',
    ...(camera.warmBacklight ? { lighting: 'backlit_silhouette' } : {}), layers: remaining };
}

async function generate($, target) {
  const brief = prompt(target) + catalogPrompt(target) + (target.districtCue ? '\n' + require('./districtAgenda').artBrief(target.districtCue) : '');
  const framed = compositionEnabled();
  const camera = framed ? sceneCamera(target) : null;
  const framingFields = framed ? { framing: { ...Contracts.object({
    emphasis: Contracts.choice(Art.framingEmphases), distance: Contracts.choice(Art.subjectDistances)
  }), required: true }, projection: camera?.projection ? Contracts.choice([camera.projection]) : { ...Contracts.choice(Art.projections), optional: true } } : {};
  const inkFields = framed ? { ink: { ...Contracts.text(170), pattern: Art.inkPlanPattern, optional: true } } : {};
  const brushFields = framed ? { brush: { ...Contracts.choice(Art.brushes), optional: true } } : {};
  const flatPaintLayers = new Set(['background', 'sky', 'shadow', 'shadows', 'rim', 'rim_light', 'highlight', 'highlights', 'outline', 'fill', 'light']);
  const validate = raw => {
    const issues = [];
    const checkColors = (value, fields, path) => {
      for (const field of fields) {
        const color = value[field];
        if (!hexColor.test(color) && !(Number.isInteger(color) && color >= 0 && color < Art.palette.length)) issues.push({
          path: `${path}.${field}`, message: 'Use a #RRGGBB pigment, with no descriptive prose.',
        });
      }
    };
    if (Array.isArray(raw?.layers)) {
      checkColors(raw, baseColors, '$');
      raw.layers.forEach((layer, index) => {
        if (framed && flatPaintLayers.has(layer?.kind)) return;
        const path = `$.layers[${index}]`;
        if (!Art.allKinds.includes(layer?.kind)) issues.push({
          path: path + '.kind',
          message: 'Choose the closest supported component from the Retort enum.',
        });
        if (layer) checkColors(layer, pigmentFields, path);
      });
      if (issues.length) throw Repair.invalid(issues);
    }
    if (framed && Array.isArray(raw?.layers)) {
      // A pencil layer can start off the left or top edge. If the model
      // leaves the entire footprint outside the frame, keep the crop visible.
      raw = { ...raw, layers: raw.layers.flatMap(layer => {
        if (flatPaintLayers.has(layer?.kind)) return [];
        if (!layer) return [layer];
        const { x, y, w, h } = layer;
        return [{ ...layer, x: x + w <= 0 && w > 2 ? -Math.floor(w * .38) : x,
          y: y + h <= 0 && h > 2 ? -Math.floor(h * .38) : y }];
      }) };
    }
    const aligned = camera?.paired && Array.isArray(raw?.layers) && raw.layers.every(Boolean) && raw.layers.length < 34;
    const plan = Art.validate(aligned ? alignColonnade(raw, camera) : raw);
    if (framed && !plan.framing) throw Error('Room illustration is missing framing.');
    return plan;
  };
  await $.user(brief);
  let architectureBrief = '';
  if (Flags.on('ARCHITECTURE_EXPANSION')) {
    architectureBrief = RoomArtPrompt.architecturePrompt(target);
    await $.user(architectureBrief);
  }
  const number = (min, max) => ({ type: Number, minimum: min, maximum: max, multipleOf: 1 });
  const pigment = { ...Contracts.text(7, 'Hex pigment in #RRGGBB format.'), pattern: hexColor.source };
  const colors = Object.fromEntries(baseColors.map(k => [k, pigment]));
  const result = await Contracts.request($, { component: 'room-illustration', context: { geoKey: target.geoKey }, maxTokens: 4200,
    localWork: { brief: (framed ? `Draw this saved place in 320x200 pixelated pen and ink. Room data: ${JSON.stringify(target)}. Depict only described scenery. Block the main value masses from far to near, with muted distant shapes, saturated near forms and directional light. Choose a solid, cluster or hatch brush for every layer. A vista can have no hero. ${sceneDirection(target)} ${structureInstructions} ${inkInstructions} ${atmosphereInstructions}` : brief) + '\n' + architectureBrief,
      arrays: { layers: { min: 12, max: 24, batch: 3 } } },
    parameters: { view: Contracts.choice(camera ? [camera.view] : ['interior', 'landscape', 'cavern', 'courtyard']),
      horizon: camera?.paired ? number(90, 137) : number(45, 150), vanishing: camera?.paired ? number(128, 192) : number(40, 280),
      ...colors, groundPattern: Contracts.choice(Art.patterns), ...catalogFields(), ...framingFields,
      ...(camera?.composition ? { composition: Contracts.choice([camera.composition]) } : {}),
      detailLevel: Contracts.choice(['sparse', 'moderate', 'rich']),
      layout: Contracts.choice(['auto', 'manual']),
      layers: { type: Contracts.list({ kind: Contracts.choice(Art.allKinds),
        x: number(-80, 319), y: number(-60, 199), w: number(3, 400), h: number(3, 260),
        color: pigment, shade: pigment, detail: pigment, count: number(1, 10), pattern: Contracts.choice(Art.patterns),
        depth: { ...Contracts.choice(Art.depthBands), ...(framed ? { required: true } : {}) },
        role: Contracts.choice(['hero', 'framing', 'backdrop', 'skyline', 'prop', 'ground', 'sky']),
        ...recipeFields(), ...inkFields, ...brushFields }), minItems: 6, maxItems: 36 } },
    validate });
  if (!result.value) throw new Error(`Room art was not generated: ${result.error?.message || 'invalid plan'}`, { cause: result.error });
  return result.value;
}

function createService(state, { cacheDirectory = directory, author, logger = console } = {}) {
  const pending = new Map(), failed = new Map();
  let active = 0;
  const queue = [];
  async function slot(work) {
    if (active >= 2) await new Promise(resolve => queue.push(resolve));
    else active++;
    try { return await work(); } finally { const next = queue.shift(); if (next) next(); else active--; }
  }
  function commit(target, record, runId) {
    if (state.getDungeonRunId() !== runId || fingerprint(context(state, target.geoKey)) !== record.source) throw Error('Room changed while its illustration was being painted.');
    // Merge into the latest room; async art must not roll back combat, discoveries or geometry.
    const db = JSON.parse(state.getRoomNameDatabase());
    db[target.geoKey].illustration = record;
    state.setRoomNameDatabase(JSON.stringify(db));
    return record;
  }
  async function ensure(geoKey, runId, { upgradeLegacy = false } = {}) {
    if (runId !== state.getDungeonRunId()) throw Error('That game is no longer active.');
    if (process.env.HOLODEK_REMOTE_ENGINE !== '1') await require('./websiteRoomPipeline').wait(state, geoKey, 'art');
    const target = context(state, geoKey), source = fingerprint(target), db = JSON.parse(state.getRoomNameDatabase());
    const framed = compositionEnabled();
    const cacheFile = path.join(cacheDirectory, source + (framed ? '.framed.json' : '.json'));
    const saved = accepted(db[geoKey].illustration, source);
    if (saved && (!framed || !upgradeLegacy || saved.plan.framing)) return saved;
    const id = `${runId}:${source}`;
    if (pending.has(id)) return pending.get(id);
    if (pending.size >= 8) throw Error('Room art queue is full; try again shortly.');
    if ((failed.get(id) || 0) > Date.now()) throw Error('Room art is cooling down after a failed request; try again shortly.');
    const work = slot(async () => {
      try {
        let cached;
        try { cached = accepted(JSON.parse(await fs.readFile(cacheFile, 'utf8')), source); } catch { /* A save contains everything needed even without this local cache. */ }
        if (cached && (!framed || cached.plan.framing)) return commit(target, cached, runId);
        if (runId !== state.getDungeonRunId()) throw Error('That game is no longer active.');
        const plan = author ? await author(target) : await (async () => {
          const runtime = require('./graveMasterProtocol').runtimeFor(state);
          return runtime.run(runtime.retort(async $ => {
            require('./graveMasterStoryPrompts').appendOriginal($);
            return generate($, target);
          }));
        })();
        const record = { version: 1, source, plan: Art.validate(plan) };
        commit(target, record, runId);
        try {
          await fs.mkdir(cacheDirectory, { recursive: true });
          const tmp = cacheFile + '.' + runId.replace(/[^\w-]/g, '').slice(0, 80) + '.tmp';
          await fs.writeFile(tmp, JSON.stringify(record)); await fs.rename(tmp, cacheFile);
        } catch (error) { logger.warn('[RoomArt] Local cache unavailable:', error.message); }
        logger.info('[RoomArt]', JSON.stringify({ geoKey, source, layers: record.plan.layers.length, status: 'painted' }));
        return record;
      } catch (error) { failed.set(id, Date.now() + 30000); logger.warn('[RoomArt]', JSON.stringify({ geoKey, status: 'unavailable', error: error.message })); throw error; }
      finally { pending.delete(id); if (failed.size > 64) failed.delete(failed.keys().next().value); }
    });
    pending.set(id, work);
    return work;
  }
  return { ensure };
}
function install(app, state, options) {
  const service = createService(state, options);
  app.post('/room-illustration', async (req, res) => {
    const { runId, geoKey } = req.body || {}, c = state.getLastCoords();
    if (runId !== state.getDungeonRunId() || geoKey !== `${c.x},${c.y},${c.z}`) return res.status(409).json({ error: 'Only the current room can be illustrated.' });
    try { res.json({ runId, geoKey, illustration: await service.ensure(geoKey, runId, { upgradeLegacy: true }) }); }
    catch (error) { res.status(503).json({ error: error.message }); }
  });
  return service;
}
module.exports = { catalogFields, catalogPrompt, context, fingerprint, accepted, prompt, generate, createService, install };

