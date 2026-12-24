'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Models = require('../retort/gameModels');
const C = require('../retort/generationContracts');
const Setting = require('../retort/settingLayer');
const HolodekBlueprint = require('../retort/holodekBlueprint');
const IndoorBlueprint = require('../retort/indoorBlueprint');
const { applySceneArchitecture } = require('../retort/sceneArchitecture');
const Spatial = require('../retort/blueprintSpatialComposition');
const OrnamentPass = require('../retort/roomPlanOrnamentPass');
const Policy = require('../retort/genreAssetPolicy');

function schemaAnswer(schema) {
  if (schema.enum) return schema.enum[0];
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, schemaAnswer(v)]));
  if (schema.type === 'array') return Array.from({ length: schema.minItems || 0 }, () => schemaAnswer(schema.items));
  if (schema.type === 'number') return schema.minimum || 0;
  if (schema.type === 'boolean') return false;
  return 'ash_vigil';
}

test('storyThread cohesion and anti-boilerplate validation in roomPlanOrnamentPass', () => {
  const rooms = [
    { role: 'entrance', shape: 'hall', w: 12, h: 12 },
    { role: 'hall', shape: 'hall', w: 20, h: 16 },
    { role: 'sanctum', shape: 'round', w: 16, h: 16 }
  ];
  const anchors = { entranceIndex: 0, approachIndex: 1, destinationIndex: 2 };
  const storyThread = {
    title: 'Vigil of the Ash Lanterns',
    focalSubject: 'bronze lantern cenotaph of the silent watch',
    riteOrPurpose: 'mourners kindle ash lanterns before crossing the threshold',
    recurringMotifs: ['ash lantern', 'bronze bell', 'silent watch'],
    progressionArc: 'entrance portico to colonnaded vigil hall to cenotaph sanctum'
  };

  // Prompt guidance includes storyThread
  const brief = OrnamentPass.promptGuidance({ indoor: true, genre: 'fantasy', roomCount: 3, anchors, rooms, storyThread });
  assert.match(brief, /Vigil of the Ash Lanterns/);
  assert.match(brief, /ash lantern/);

  // Rejects meta/prompt-scaffolding boilerplate
  const boilerplatePlan = [
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', format: 'panel', mosaicPattern: "apse_court", mosaicShape: 'rectangle', pigments: 'ochre', label: 'Threshold Band', description: 'Subtle cornices hinting at continuity along the entry.', motifs: ['ash lantern'] },
    { roomIndex: 1, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', format: 'mural', aspectRatio: 2, pigments: 'vermilion', label: 'Hall Fresco', description: 'The destination deliberate focal ornament on the wall.', motifs: ['bronze bell'] },
    { roomIndex: 2, placementRole: 'shrine_backdrop', kind: 'inscription', surface: 'wall', format: 'panel', text: 'Keep the ash lantern lit.', pigments: 'lapis', label: 'Sanctum Verse', description: 'Carved hymn of the silent watch.', motifs: ['silent watch'] },
    { roomIndex: 1, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', format: 'panel', carvingStyle: "acanthus", pigments: 'ochre', label: 'Lantern Cornice', description: 'Carved stone border depicting bronze bells.', motifs: ['bronze bell'] }
  ];
  assert.throws(
    () => OrnamentPass.validateAuthoredOrnaments(boilerplatePlan, { rooms, anchors, storyThread }),
    /generic prompt wording/i
  );

  // Rejects disconnected ornaments that ignore storyThread
  const disconnectedPlan = [
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', format: 'panel', mosaicPattern: "apse_court", mosaicShape: 'rectangle', pigments: 'ochre', label: 'Checkered Paving', description: 'Geometric gray paving squares across the floor.', motifs: ['squares'] },
    { roomIndex: 1, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', format: 'mural', aspectRatio: 2, pigments: 'vermilion', label: 'Generic Clouds', description: 'Faded storm clouds painted above the stone plinth.', motifs: ['clouds'] },
    { roomIndex: 2, placementRole: 'shrine_backdrop', kind: 'inscription', surface: 'wall', format: 'panel', text: 'Beware the cold stone.', pigments: 'lapis', label: 'Cold Tablet', description: 'Worn letters cut into a dark slab.', motifs: ['stone'] },
    { roomIndex: 1, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', format: 'panel', carvingStyle: "acanthus", pigments: 'ochre', label: 'Plain Trim', description: 'Simple carved stone trim along the ceiling.', motifs: ['trim'] }
  ];
  assert.throws(
    () => OrnamentPass.validateAuthoredOrnaments(disconnectedPlan, { rooms, anchors, storyThread }),
    /storyThread/i
  );

  // Accepts cohesive suite echoing storyThread
  const cohesivePlan = [
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', format: 'panel', mosaicPattern: "apse_court", mosaicShape: 'rectangle', pigments: 'ochre', label: 'Ash Lantern Threshold', description: 'Tesserae depicting hooded bearers carrying ash lanterns.', motifs: ['ash lantern'] },
    { roomIndex: 1, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', format: 'mural', aspectRatio: 2, pigments: 'vermilion', label: 'Procession of Bronze Bells', description: 'Mourners ringing bronze bells during the silent watch.', motifs: ['bronze bell', 'silent watch'] },
    { roomIndex: 2, placementRole: 'shrine_backdrop', kind: 'inscription', surface: 'wall', format: 'panel', text: 'Kindle the ash lantern before the cenotaph.', pigments: 'lapis', label: 'Cenotaph Oath', description: 'Carved vigil oath above the bronze lantern cenotaph.', motifs: ['ash lantern', 'cenotaph'] },
    { roomIndex: 1, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', format: 'panel', carvingStyle: "acanthus", pigments: 'ochre', label: 'Bell-Rim Cornice', description: 'Carved bronze bell silhouettes along the upper wall.', motifs: ['bronze bell'] }
  ];
  assert.doesNotThrow(() => OrnamentPass.validateAuthoredOrnaments(cohesivePlan, { rooms, anchors, storyThread }));
});

test('approach pacing bounds reject overly winding routes and accept purposeful delayed reveals', () => {
  assert.equal(Spatial.MAX_APPROACH_TURNS, 5);
  assert.equal(Spatial.maxApproachLength(64), 54);

  // Build a simple valid 3-room dungeon and inject an overly winding mainRoutePoints to verify pacing check
  const d = {
    layout: { width: 64, height: 64 },
    start: { x: 32, y: 48 },
    cells: {},
    tiles: {},
    classification: { indoor: true, biome: 'temple' },
    sceneSpec: { indoor: true, architecture: 'temple', source: { roomName: 'Ruined Temple', description: 'A vaulted temple.' } },
    generation: { seed: 'pacing-check' },
    blueprint: {
      base: { floor: 0, ceil: 5 },
      indoorPlan: {
        strictDistinctRooms: true,
        roofPolicy: 'covered',
        rooms: [
          { x: 0.4, y: 0.72, w: 0.2, h: 0.16, role: 'entrance', shape: 'hall', floor: 0, clearance: 4, roofStyle: 'stone', columnOrder: 'doric' },
          { x: 0.28, y: 0.38, w: 0.38, h: 0.22, role: 'hall', shape: 'hall', floor: 0, clearance: 7, roofStyle: 'coffered', columnOrder: 'doric' },
          { x: 0.34, y: 0.10, w: 0.28, h: 0.20, role: 'sanctum', shape: 'round', floor: 0.5, clearance: 8, roofStyle: 'domed', columnOrder: 'doric' }
        ],
        corridors: [
          { fromRoom: 0, toRoom: 1, style: 'V', width: 4, ramp: false, mainRoute: true },
          { fromRoom: 1, toRoom: 2, style: 'V', width: 4, ramp: true, mainRoute: true }
        ],
        modules: [],
        mainRoute: { roomIndices: [0, 1, 2], focalFeature: 'statue', reveal: { kind: 'threshold', roomIndex: 1, position: 'exit' } }
      }
    }
  };
  d.blueprint.spatialComposition = Spatial.buildContract(d.blueprint, { indoor: true, architecture: 'temple', biome: 'temple', roofPolicy: 'covered', size: 64 });
  IndoorBlueprint.build(d, d.blueprint.indoorPlan, { floor: 0, ceil: 5, architecture: 'temple' });
  const okCheck = Spatial.validatePostRepack(d, { indoor: true, architecture: 'temple' });
  assert.ok(Array.isArray(okCheck.metrics.mainRoute), 'mainRoute present: ' + JSON.stringify(okCheck.metrics));
  assert.equal(okCheck.metrics.approachPacingOk, true);
  assert.ok(!okCheck.issues.some(i => i.code === 'approach-too-winding'));
  // Simulate an overly winding corridor path (> 5 turns) to verify approach-too-winding fires
  const zig = [];
  let cx = d.indoorRooms[0].x + 2, cy = d.indoorRooms[0].y + 2;
  for (let s = 0; s < 14; s++) {
    const dx = s % 2 === 0 ? 1 : 0, dy = s % 2 === 1 ? -1 : 0;
    for (let k = 0; k < 2; k++) { cx += dx; cy += dy; zig.push({ x: cx, y: cy }); }
  }
  const windingDungeon = { ...d, indoorLayout: { ...d.indoorLayout, corridors: d.indoorLayout.corridors.map((c, idx) => idx === 0 ? { ...c, path: zig } : c) } };
  const badCheck = Spatial.validatePostRepack(windingDungeon, { indoor: true, architecture: 'temple' });
  assert.equal(badCheck.metrics.approachPacingOk, false);
  assert.ok(badCheck.issues.some(i => i.code === 'approach-too-winding'));
});

test('Qwen multi-biome blueprinting supports crypt, castle, natural cave, sci-fi station, and outdoor ruins', async (t) => {
  const prevModel = Models.current().id;
  const origRequest = C.request;
  t.after(() => {
    Models.restore(prevModel);
    C.request = origRequest;
    Setting.setActive(null);
  });

  Models.restore('qwen3.5-hybrid');
  const $ = { model: 'qwen3.5-hybrid', run: async fn => fn({ user: async () => {} }) };

  C.request = async (_agent, options) => {
    const schema = require('../retort/structuredSchema').toJSON(options.parameters);
    const val = schemaAnswer(schema);
    if (options.component === 'blueprint-connections' && Array.isArray(val.mainRoute)) {
      val.mainRoute = [{ room: 1, style: 'V', width: 4, ramp: true }];
      val.revealRoom = 1;
      val.revealAt = 'exit';
    }
    return { value: options.validate ? options.validate(val) : val };
  };

  // 1. Crypt (classical monumental indoor -> gets authored route, storyThread, and colonnade approachSection)
  Setting.setActive(null);
  const cryptBp = await HolodekBlueprint.generate($, {
    roomDescription: 'A sunken marble crypt with ossuary alcoves and a vaulted tomb sanctum.',
    classification: { indoor: true, biome: 'crypt' },
    size: 64, customTiles: [], generation: { seed: 'crypt-1' },
    sceneSpec: { indoor: true, architecture: 'crypt', biome: 'crypt', source: { roomName: 'Sunken Crypt', description: 'A sunken marble crypt.' } },
    enableSpatialRetry: false, enableOrnamentPass: false
  });
  assert.ok(cryptBp.storyThread && cryptBp.storyThread.title);
  assert.deepEqual(cryptBp.indoorPlan.mainRoute.roomIndices, [0, 1, 2]);
  assert.ok(cryptBp.indoorPlan.modules.some(m => m.type === 'colonnade'), 'crypt includes colonnade approach section');

  // Verify approach colonnade builds cleanly on the compiled grid
  const cryptDungeon = {
    layout: { width: 64, height: 64 }, start: { x: 32, y: 48 }, cells: {}, tiles: {},
    classification: { indoor: true, biome: 'crypt' },
    sceneSpec: { indoor: true, architecture: 'crypt', biome: 'crypt', source: { roomName: 'Sunken Crypt', description: 'A sunken marble crypt.' } },
    blueprint: cryptBp, generation: { seed: 'crypt-1' }
  };
  IndoorBlueprint.build(cryptDungeon, cryptBp.indoorPlan, { ...cryptBp.base, architecture: 'crypt' });
  const archRep = applySceneArchitecture(cryptDungeon, cryptDungeon.sceneSpec);
  assert.ok(archRep.modules.every(m => m.status === 'built'), JSON.stringify(archRep.modules));
  assert.ok(cryptDungeon.approachColonnade && cryptDungeon.approachColonnade.trigger === 'llm-colonnade-module');

  // 2. Natural Cave (authored route + storyThread, irregular/round shapes, ZERO classical modules, skips ornament pass)
  let caveOrnamentsRan = false;
  const prevMock = C.request;
  C.request = async (agent, options) => {
    if (options.component === 'blueprint-ornaments') caveOrnamentsRan = true;
    return prevMock(agent, options);
  };
  const caveBp = await HolodekBlueprint.generate($, {
    roomDescription: 'A flooded limestone cavern with stalactites and a glowing underground grotto.',
    classification: { indoor: true, biome: 'cave' },
    size: 64, customTiles: [], generation: { seed: 'cave-qwen-1' },
    sceneSpec: { indoor: true, architecture: 'cave', biome: 'cave', source: { roomName: 'Crystal Cavern', description: 'A damp limestone cavern.' } },
    enableSpatialRetry: false, enableOrnamentPass: true
  });
  assert.ok(caveBp.storyThread && caveBp.storyThread.title);
  assert.deepEqual(caveBp.indoorPlan.mainRoute.roomIndices, [0, 1, 2]);
  assert.equal(caveBp.indoorPlan.modules.length, 0, 'natural cave has zero classical modules');
  assert.equal(caveOrnamentsRan, false, 'natural cave skips indoor ornament pass');

  // 3. Sci-Fi Station (scoped genre -> authored route + storyThread + native modules only, no portico/colonnade)
  Setting.setActive({ kind: 'homebrew', seed: 'sf-qwen', genres: ['sci-fi'], genreWeights: [{ genre: 'sci-fi', weight: 1 }] });
  const sfBp = await HolodekBlueprint.generate($, {
    roomDescription: 'An orbital reactor bulkhead deck leading to a radial control rotunda.',
    classification: { indoor: true, biome: 'station' },
    size: 64, customTiles: [], generation: { seed: 'sf-qwen-1' },
    sceneSpec: { indoor: true, architecture: 'station', biome: 'station', source: { roomName: 'Reactor Deck', description: 'An orbital reactor deck.' } },
    enableSpatialRetry: false, enableOrnamentPass: false
  });
  assert.ok(sfBp.storyThread && sfBp.storyThread.title);
  assert.deepEqual(sfBp.indoorPlan.mainRoute.roomIndices, [0, 1, 2]);
  assert.ok(sfBp.indoorPlan.modules.length >= 1);
  assert.ok(!sfBp.indoorPlan.modules.some(m => m.type === 'portico' || m.type === 'colonnade'), 'sci-fi station uses native modules, not classical temple modules');

  // 4. Outdoor Ruins (storyThread authored alongside terrain, buildings, and paths)
  Setting.setActive(null);
  const outdoorBp = await HolodekBlueprint.generate($, {
    roomDescription: 'Wind-scoured hilltop ruins overlooking a sunken stone causeway.',
    classification: { indoor: false, biome: 'ruins' },
    size: 64, customTiles: [], generation: { seed: 'out-ruins-1' },
    sceneSpec: { indoor: false, architecture: 'ruins', biome: 'ruins', source: { roomName: 'Hilltop Ruins', description: 'Wind-scoured hilltop ruins.' } },
    enableSpatialRetry: false, enableOrnamentPass: false
  });
  assert.ok(outdoorBp.storyThread && outdoorBp.storyThread.title);
  assert.ok(Array.isArray(outdoorBp.landforms) && outdoorBp.landforms.length >= 2);
});
