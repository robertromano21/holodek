'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../retort/generationContracts');
const Policy = require('../retort/genreAssetPolicy');
const GLD = require('../retort/genreLevelDesign');
const Setting = require('../retort/settingLayer');
const Indoor = require('../retort/indoorBlueprint');
const OrnamentPass = require('../retort/roomPlanOrnamentPass');
const { applySurfaceArt } = require('../retort/sceneRoomBuilder');
const { mountFloorMosaic } = require('../retort/surfaceArtPlacement');

test.afterEach(() => Setting.setActive(null));

function makeDungeonShell(plan, opts = {}) {
  const size = opts.size || 64;
  const dungeon = {
    layout: { width: size, height: size },
    start: { x: Math.floor(size / 2), y: Math.floor(size * 0.75) },
    cells: {},
    tiles: { floor: {}, wall: {}, door: {}, pillar: { spriteSpec: { voxelShape: 'doric_column', baseWidth: 0.7 } } },
    classification: opts.classification || { indoor: true, biome: 'temple' },
    sceneSpec: opts.sceneSpec || { indoor: true, architecture: 'temple', source: { roomName: 'Sanctum of Echoes', description: 'A classical stone sanctuary.' } },
    blueprint: opts.blueprint || { indoorPlan: plan },
    generation: { seed: 'ornament-pass-test-1' }
  };
  Indoor.build(dungeon, plan, { floor: 0, ceil: 5, architecture: dungeon.sceneSpec.architecture });
  return dungeon;
}

test('architecturalSuite exposes full non-null modules, roles, roofs, columns, and ornament vocabulary across genres', () => {
  const world = g => ({ kind: 'homebrew', seed: 'suite-test', genres: [g], genreWeights: [{ genre: g, weight: 1 }] });
  const fantasy = Policy.architecturalSuite({ architecture: 'temple', source: { roomName: 'Marble Temple' } }, null);
  assert.equal(fantasy.classical, true);
  assert.ok(Array.isArray(fantasy.modules) && fantasy.modules.length >= 20);
  assert.ok(fantasy.modules.includes('portico') && fantasy.modules.includes('rotunda_section'));
  assert.ok(fantasy.roofs.includes('domed') && fantasy.roofs.includes('ribbed'));
  assert.deepEqual(fantasy.columns, ['doric', 'ionic', 'corinthian']);
  assert.ok(fantasy.ornamentVocabulary.mosaicPatterns.length >= 15);
  assert.ok(fantasy.ornamentVocabulary.carvingStyles.length >= 20);

  const scifi = Policy.architecturalSuite({ source: { roomName: 'Orbital Reactor Deck' } }, world('sci-fi'));
  assert.equal(scifi.genre, 'sci-fi');
  assert.equal(scifi.classical, false);
  assert.ok(scifi.modules.includes('rotunda_section') && scifi.modules.includes('raised_gallery'));
  assert.ok(scifi.roomRoles.includes('rotunda') && scifi.roomRoles.includes('keep'));
  assert.deepEqual(scifi.roofs, ['panel']);
  assert.deepEqual(scifi.columns, ['plain']);
  assert.equal(scifi.styleProfile.label, 'Station bulkheads');

  const western = Policy.architecturalSuite({ source: { roomName: 'Assay Hall' } }, world('western'));
  assert.equal(western.genre, 'western');
  assert.ok(western.roofs.includes('timber'));

  for (const g of ['fantasy', 'dark-fantasy', 'sci-fi', 'cyberpunk', 'steampunk', 'western', 'noir', 'cosmic-horror']) {
    const prof = GLD.suiteProfile({ genre: g, source: { roomName: 'Test Hall' } }, { setting: world(g), seed: 's1' });
    assert.ok(prof && prof.id.startsWith(g + ':'), 'suiteProfile for ' + g);
  }
});

test('LLM-authored room-plan ornament pass places mosaics & friezes in authored rooms without procedural auto-fill', async (t) => {
  const originalRequest = C.request;
  t.after(() => { C.request = originalRequest; });
  const seen = {};
  C.request = async (_agent, options) => {
    seen[options.component] = options;
    if (options.component === 'blueprint-concept') return { value: { base: { floor: 0, ceil: 5 }, roomCount: 4 } };
    if (options.component === 'blueprint-spaces') {
      return {
        value: {
          entrance: { x: 0.38, y: 0.72, w: 0.24, h: 0.18, role: 'entrance', shape: 'hall', floor: 0, clearance: 5, roofStyle: 'stone', columnOrder: 'doric' },
          rooms: [
            { x: 0.30, y: 0.40, w: 0.40, h: 0.26, role: 'hall', shape: 'hall', floor: 0, clearance: 7, roofStyle: 'ribbed', columnOrder: 'ionic' },
            { x: 0.32, y: 0.10, w: 0.36, h: 0.24, role: 'sanctum', shape: 'round', floor: 0, clearance: 9, roofStyle: 'domed', columnOrder: 'corinthian' },
            { x: 0.06, y: 0.42, w: 0.18, h: 0.18, role: 'chapel', shape: 'irregular', floor: 0, clearance: 5, roofStyle: 'barrel', columnOrder: 'doric' }
          ]
        }
      };
    }
    if (options.component === 'blueprint-connections') {
      return {
        value: {
          corridors: [
            { fromRoom: 0, toRoom: 1, style: 'V', width: 3, ramp: false },
            { fromRoom: 1, toRoom: 2, style: 'V', width: 3, ramp: false },
            { fromRoom: 1, toRoom: 3, style: 'H', width: 2, ramp: false }
          ],
          modules: [{ type: 'portico', room: 0, x: 0.5, y: 0.5, width: 6, height: 6, roofStyle: 'coffered' }]
        }
      };
    }
    if (options.component === 'blueprint-ornaments') {
      const payload = {
        ornaments: [
          { roomIndex: 1, placementRole: 'aisle_runner', kind: 'mosaic', surface: 'floor', format: 'mural', mosaicPattern: 'meander_pavement', mosaicShape: 'rectangle', pigments: 'lapis', label: 'Nave Processional Mosaic', description: 'A tessellated runner along the central nave.', motifs: ['meander', 'wave'] },
          { roomIndex: 2, placementRole: 'focal_medallion', kind: 'mosaic', surface: 'floor', format: 'mural', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle', pigments: 'ochre', label: 'Sanctum Solar Medallion', description: 'A circular stone medallion beneath the dome.', motifs: ['sun', 'rosette'] },
          { roomIndex: 1, placementRole: 'wall_frieze', kind: 'relief', surface: 'wall', format: 'mural', carvingStyle: 'rinceau_scroll', ornamentSecond: 'meander_field', ornamentWeave: 'overlay', carvingBorder: 'meander', pigments: 'vermilion', label: 'Nave Carved Frieze', description: 'Interlaced scroll relief framing the nave walls.', motifs: ['scroll', 'vine'] },
          { roomIndex: 3, placementRole: 'side_accent', kind: 'fresco', surface: 'wall', format: 'mural', pigments: 'verdigris', label: 'Chapel Vigil Fresco', description: 'A painted mural of quiet guardians in the side chapel.', motifs: ['vigil', 'lantern'] }
        ]
      };
      options.validate(payload);
      return { value: payload };
    }
    throw new Error('Unexpected component: ' + options.component);
  };

  const $ = { model: 'test-model', user: async () => {} };
  const spec = { indoor: true, architecture: 'temple', source: { roomName: 'The Sunken Temple', description: 'A ruined stone temple.' } };
  const bp = await require('../retort/holodekBlueprint').generate($, {
    roomDescription: spec.source.description,
    classification: { indoor: true, biome: 'temple' },
    size: 64,
    customTiles: [],
    generation: { seed: 'orn-test' },
    sceneSpec: spec,
    enableSpatialRetry: false,
    enableOrnamentPass: true
  });

  assert.ok(seen['blueprint-ornaments'], 'blueprint-ornaments stage must run');
  assert.equal(bp.ornamentPlan.items.length, 4);

  const dungeon = makeDungeonShell(bp.indoorPlan, { blueprint: bp, sceneSpec: spec });
  const report = applySurfaceArt(dungeon, spec);
  assert.equal(report.ornamentPass.status, 'built');
  assert.equal(report.ornamentPass.placed, 4);
  assert.equal(report.floorMosaics, 2);
  assert.equal(report.mosaics, 2);
  assert.equal(report.reliefs, 1);
  assert.equal(report.frescoes, 1);
  // Strictly NO procedurally injected frescoes or extra stonework bands on top of LLM ornamentPlan!
  assert.equal(dungeon.surfaceArt.length, 4);
  for (const art of dungeon.surfaceArt) {
    assert.equal(art.source, 'room-plan-ornament-pass');
    assert.ok(dungeon.tiles[art.tile]?.url, 'painted tile registered');
  }
  // Floor mosaics must sit on valid walkable floor cells inside their authored rooms.
  const floorMosaics = dungeon.surfaceArt.filter(a => a.kind === 'mosaic' && a.surface === 'floor');
  assert.equal(floorMosaics.length, 2);
  for (const fm of floorMosaics) {
    const room = dungeon.indoorRooms[fm.roomIndex];
    for (const key of fm.keys) {
      const [x, y] = key.split(',').map(Number);
      assert.equal(dungeon.cells[key].tile, 'floor');
      assert.ok(x >= room.x && x < room.x + room.w && y >= room.y && y < room.y + room.h, 'floor mosaic inside authored room');
    }
  }
});

test('the compact temple ornament contract prevents repeated media and compiles the first complete answer', async () => {
  const Transport = require('../retort/modelTransport'), Schema = require('../retort/structuredSchema');
  const Models = require('../retort/gameModels');
  const sceneSpec = { indoor: true, architecture: 'temple', source: { roomName: 'The Pale Witness' } };
  const rooms = ['entrance', 'hall', 'sanctum', 'chapel', 'crypt', 'gallery'].map(role => ({ role, w: 16, h: 16 }));
  const anchors = { entranceIndex: 0, approachIndex: 1, destinationIndex: 2 };
  const storyThread = { title: 'The Pale Witness', focalSubject: 'Pale figure', recurringMotifs: ['myrrh', 'grave markers'] };
  const suite = Policy.architecturalSuite(sceneSpec);
  const quotas = Policy.suiteAssetQuotas({ suite, sceneSpec, rooms, anchors });
  const context = { rooms, anchors, suite, quotas, storyThread };
  const item = OrnamentPass.itemParameters(suite.ornamentVocabulary, rooms.length);
  const portfolio = OrnamentPass.compactPortfolio(item, context);
  const schema = Transport.strictSchema(Schema.toJSON(C.authoringParameters(portfolio.parameters)));
  assert.deepEqual(schema.required, ['mosaic', 'fresco', 'relief', 'detail', 'accents']);
  assert.equal(schema.properties.accents.minItems, 1);
  assert.equal(schema.properties.accents.maxItems, 4);
  const art = (kind, roomIndex, placementRole, label, fields) => ({ kind, roomIndex, placementRole, label,
    pigments: item.pigments.enum[0], description: 'Myrrh marks the procession of mourners.', motifs: ['myrrh'], ...fields });
  const answer = {
    mosaic: art('mosaic', 1, 'aisle_runner', 'Ash Procession', { surface: 'floor',
      mosaicPattern: item.mosaicPattern.enum[0], mosaicShape: 'rectangle' }),
    fresco: art('fresco', 2, 'shrine_backdrop', 'The Witness Unveiled', { aspectRatio: 2 }),
    relief: art('relief', 3, 'wall_frieze', 'Mourners at the Gate', { carvingStyle: item.carvingStyle.enum[0],
      carvingBorder: null, carvingDepth: null, ornamentSecond: null, ornamentWeave: null }),
    detail: art('inscription', 2, 'side_accent', 'The Keepers’ Epitaph', { text: 'Keep the names of the lost' }),
    accents: [art('mosaic', 5, 'wall_frieze', 'The Last Offering', { surface: 'wall',
      mosaicPattern: item.mosaicPattern.enum[0], mosaicShape: 'circle' })]
  };
  assert.ok(Transport.matches(answer, schema));
  assert.throws(() => portfolio.decode(answer), error => error.issues?.some(issue => issue.path === '$.fresco.description'));
  for (const piece of [answer.mosaic, answer.fresco, answer.relief, answer.detail, ...answer.accents])
    piece.description = 'Myrrh marks the procession of mourners in ' + piece.label + '.';
  const repeat = { ...answer, relief: answer.mosaic, detail: answer.mosaic };
  assert.equal(Transport.matches(repeat, schema), false, 'the logged two-medium failure is excluded by the grammar');
  assert.equal(Transport.matches({ ...answer, fresco: { ...answer.fresco, roomIndex: 0 } }, schema), false);
  assert.equal(Transport.matches({ ...answer, mosaic: { ...answer.mosaic, text: 'an accidental label inside the art' } }, schema), false);
  const controller = new AbortController();
  const models = Models.createModelService({ initial: 'dory2.0-4b' });
  let calls = 0;
  models.getLocalClient = () => ({ chat: { completions: { create: async body => {
    calls++;
    assert.equal(body.max_tokens, 4200);
    const Grammar = require('../retort/localGrammar');
    const wire = body.response_format.json_schema.schema;
    assert.deepEqual(wire, Grammar.plainText(Grammar.expand(schema)));
    assert.equal(wire.$defs.plainTitle.pattern, Grammar.PATTERNS.plainTitle);
    assert.equal(wire.$defs.plainText.pattern, Grammar.PATTERNS.plainText);
    return { controller, async *[Symbol.asyncIterator]() {
      yield { choices: [{ delta: { content: JSON.stringify(answer) } }] };
      assert.fail('the transport should stop after the complete portfolio');
    } };
  } } } });
  const result = await C.request({ assistant: { async generation(options) {
    let content = '';
    for await (const chunk of Transport.stream({ ...options, model: 'dory2.0-4b' },
      [{ role: 'user', content: portfolio.brief }], { models })) content += chunk.contentDelta;
    return { content };
  } } }, { component: 'blueprint-ornaments', parameters: portfolio.parameters, outputTokenLimit: 4200, validate: portfolio.decode });
  assert.equal(calls, 1);
  assert.equal(result.attempt, 1);
  assert.equal(controller.signal.aborted, true);
  assert.deepEqual(result.value.ornaments.map(piece => [piece.kind, piece.surface, piece.roomIndex]), [
    ['mosaic', 'floor', 1], ['fresco', 'wall', 2], ['relief', 'wall', 3], ['inscription', 'wall', 2], ['mosaic', 'wall', 5]
  ]);
  assert.throws(() => portfolio.decode({ ...answer, relief: { ...answer.relief, label: 'untitled' } }),
    error => error.issues?.[0]?.path === '$.relief.label');
});

test('ornament title repair preserves the placement and authored imagery', () => {
  const Repair = require('../retort/generationRepair');
  const original = { ornaments: [
    { roomIndex: 0, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', label: 'none', description: 'A gatekeeper lights three lamps.', motifs: ['lamps'] },
    { roomIndex: 0, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', label: 'None', description: 'A pilgrim hangs a bronze key.', motifs: ['key'] }
  ] };
  const params = { ornaments: { type: [{ type: { label: { type: String } } }] } };
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments(original.ornaments), error => {
    assert.deepEqual(error.issues.map(issue => issue.path), ['$.ornaments[0].label', '$.ornaments[1].label']);
    const plan = Repair.prepare(params, original, error.issues);
    const repaired = Repair.apply(plan, { fix_0: 'The Three Lamps', fix_1: 'The Pilgrim’s Key' });
    assert.deepEqual(repaired.ornaments.map(piece => piece.description), original.ornaments.map(piece => piece.description));
    assert.equal(repaired.ornaments[1].placementRole, 'wall_frieze');
    assert.doesNotThrow(() => OrnamentPass.validateAuthoredOrnaments(repaired.ornaments));
    return true;
  });
});
test('validateAuthoredOrnaments rejects invalid patterns, shapes, carving styles, and room indices (no silent fallbacks)', () => {
  const rooms = [{ role: 'entrance' }, { role: 'hall' }];
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', mosaicPattern: 'invented_pattern', mosaicShape: 'circle', label: 'Bad', description: 'Bad.', motifs: ['a'] }
  ], { rooms }), /mosaicPattern/);
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', mosaicPattern: 'pantheon_rosette', mosaicShape: 'triangle', label: 'Bad', description: 'Bad.', motifs: ['a'] }
  ], { rooms }), /mosaicShape/);
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 5, placementRole: 'wall_frieze', kind: 'relief', surface: 'wall', carvingStyle: 'meander_field', label: 'Bad', description: 'Bad.', motifs: ['a'] }
  ], { rooms }), /roomIndex/);
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 1, placementRole: 'wall_frieze', kind: 'relief', surface: 'wall', carvingStyle: 'fake_carving', label: 'Bad', description: 'Bad.', motifs: ['a'] }
  ], { rooms }), /carvingStyle/);
});

test('mountFloorMosaic searches other repacked rooms instead of dropping when entrance is crowded', () => {
  const plan = {
    rooms: [
      { x: 0.40, y: 0.78, w: 0.14, h: 0.14, role: 'entrance', shape: 'hall', floor: 0, clearance: 4, roofStyle: 'stone' },
      { x: 0.25, y: 0.20, w: 0.45, h: 0.35, role: 'hall', shape: 'hall', floor: 0, clearance: 7, roofStyle: 'coffered' }
    ],
    corridors: [{ fromRoom: 0, toRoom: 1, style: 'V', width: 3, ramp: false }]
  };
  const dungeon = makeDungeonShell(plan);
  // Crowd every floor cell within 12 tiles of start with a feature so entrance cannot fit a 2x2 mosaic.
  const candidates = [];
  for (const [key, cell] of Object.entries(dungeon.cells)) {
    if (cell.tile !== 'floor') continue;
    const [x, y] = key.split(',').map(Number);
    if (Math.hypot(x - dungeon.start.x, y - dungeon.start.y) <= 12) cell.feature = 'crowded';
    else candidates.push({ key, x, y, d: Math.hypot(x - dungeon.start.x, y - dungeon.start.y) });
  }
  const row = { kind: 'mosaic', surface: 'floor', format: 'mural', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle' };
  const mount = mountFloorMosaic(dungeon, row, candidates, new Set());
  assert.ok(mount && mount.keys.length >= 4, 'mosaic placed in open hall instead of dropped');
});

test('non-temple built interior requires >=1 architectural module and natural caves skip indoor ornament pass', async (t) => {
  const originalRequest = C.request;
  t.after(() => { C.request = originalRequest; });
  let minModsSeen = null;
  let caveOrnamentsCalled = false;
  Setting.setActive({ kind: 'homebrew', seed: 'sci-fi-mod', genres: ['sci-fi'], genreWeights: [{ genre: 'sci-fi', weight: 1 }] });
  C.request = async (_agent, options) => {
    if (options.component === 'blueprint-concept') return { value: { base: { floor: 0, ceil: 5 }, roomCount: 3 } };
    if (options.component === 'blueprint-spaces') {
      return {
        value: {
          entrance: { x: 0.4, y: 0.72, w: 0.2, h: 0.16, role: 'entrance', shape: 'hall', floor: 0, clearance: 4, roofStyle: 'panel', columnOrder: 'plain' },
          rooms: [
            { x: 0.3, y: 0.38, w: 0.35, h: 0.24, role: 'hall', shape: 'hall', floor: 0, clearance: 6, roofStyle: 'panel', columnOrder: 'plain' },
            { x: 0.35, y: 0.10, w: 0.26, h: 0.20, role: 'rotunda', shape: 'round', floor: 0, clearance: 7, roofStyle: 'panel', columnOrder: 'plain' }
          ]
        }
      };
    }
    if (options.component === 'blueprint-connections') {
      minModsSeen = options.parameters.modules.minItems;
      return {
        value: {
          corridors: [{ fromRoom: 0, toRoom: 1, style: 'V', width: 3, ramp: false }, { fromRoom: 1, toRoom: 2, style: 'V', width: 3, ramp: false }],
          modules: [{ type: 'rotunda_section', room: 2, x: 0.5, y: 0.5, width: 9, height: 9, roofStyle: 'panel' }]
        }
      };
    }
    if (options.component === 'blueprint-ornaments') {
      caveOrnamentsCalled = true;
      return { value: { ornaments: [] } };
    }
    throw new Error('Unexpected: ' + options.component);
  };
  const $ = { model: 'test-model', user: async () => {} };
  await require('../retort/holodekBlueprint').generate($, {
    roomDescription: 'A pressurized orbital reactor deck.',
    classification: { indoor: true, biome: 'station' },
    size: 64, customTiles: [], generation: { seed: 'sf-1' },
    sceneSpec: { indoor: true, architecture: 'station' },
    enableSpatialRetry: false, enableOrnamentPass: false
  });
  assert.equal(minModsSeen, 1);

  // Natural cave must skip ornament pass even when enableOrnamentPass: true
  caveOrnamentsCalled = false;
  await require('../retort/holodekBlueprint').generate($, {
    roomDescription: 'A damp limestone cavern.',
    classification: { indoor: true, biome: 'cave' },
    size: 64, customTiles: [], generation: { seed: 'cave-1' },
    sceneSpec: { indoor: true, architecture: 'cave' },
    enableSpatialRetry: false, enableOrnamentPass: true
  });
  assert.equal(caveOrnamentsCalled, false);
});


test('ornament validation enforces destination/sanctum coverage, inscription text, molding wall surface, and full-suite variety', () => {
  const rooms = [
    { role: 'entrance', shape: 'hall', w: 12, h: 12 },
    { role: 'hall', shape: 'hall', w: 22, h: 16 },
    { role: 'sanctum', shape: 'round', w: 16, h: 16 }
  ];
  const anchors = { entranceIndex: 0, approachIndex: 1, destinationIndex: 2 };

  // Missing destination room (roomIndex 2) must be rejected
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle', label: 'Threshold', description: 'Floor inlay.', motifs: ['sun'] },
    { roomIndex: 0, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', label: 'Procession', description: 'Wall fresco.', motifs: ['pilgrims'] },
    { roomIndex: 1, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', carvingStyle: 'meander_field', label: 'Cornice', description: 'Carved cornice.', motifs: ['fret'] },
    { roomIndex: 1, placementRole: 'dado_band', kind: 'relief', surface: 'wall', carvingStyle: 'lotus_scroll', label: 'Dado', description: 'Carved dado.', motifs: ['lotus'] }
  ], { rooms, anchors }), /destination\/climax room \(roomIndex 2/);

  // Inscription without carved text must be rejected
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle', label: 'Threshold', description: 'Floor inlay.', motifs: ['sun'] },
    { roomIndex: 1, placementRole: 'wall_frieze', kind: 'inscription', surface: 'wall', label: 'Tablet', description: 'Carved tablet.', motifs: ['runes'] },
    { roomIndex: 2, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', carvingStyle: 'meander_field', label: 'Cornice', description: 'Carved cornice.', motifs: ['fret'] }
  ], { rooms, anchors }), /inscription.*text/i);

  // Molding on floor must be rejected
  assert.throws(() => OrnamentPass.validateAuthoredOrnaments([
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle', label: 'Threshold', description: 'Floor inlay.', motifs: ['sun'] },
    { roomIndex: 1, placementRole: 'cornice_band', kind: 'molding', surface: 'floor', carvingStyle: 'meander_field', label: 'Bad Molding', description: 'Floor molding.', motifs: ['fret'] },
    { roomIndex: 2, placementRole: 'shrine_backdrop', kind: 'fresco', surface: 'wall', label: 'Apse', description: 'Wall fresco.', motifs: ['stars'] }
  ], { rooms, anchors }), /molding.*surface:"wall"/i);

  // Full suite (floor mosaic, wall mosaic, fresco, inscription, relief, molding) covering sanctum passes and mounts cleanly
  const fullPlan = [
    { roomIndex: 0, placementRole: 'threshold_inlay', kind: 'mosaic', surface: 'floor', format: 'mural', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle', pigments: 'ochre', label: 'Entrance Medallion', description: 'Circular stone medallion.', motifs: ['sun'] },
    { roomIndex: 1, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', format: 'mural', aspectRatio: 2, pigments: 'lapis', label: 'Nave Procession', description: 'Painted frieze along the nave.', motifs: ['pilgrims'] },
    { roomIndex: 1, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', format: 'mural', carvingStyle: 'meander_field', carvingBorder: 'dentils', pigments: 'ochre', label: 'Nave Cornice', description: 'Carved cornice molding.', motifs: ['meander'] },
    { roomIndex: 2, placementRole: 'shrine_backdrop', kind: 'mosaic', surface: 'wall', format: 'mural', mosaicPattern: 'celestial_wheel', mosaicShape: 'octagon', pigments: 'lapis', label: 'Sanctum Wall Mosaic', description: 'Octagonal wall mosaic behind the altar.', motifs: ['star'] },
    { roomIndex: 2, placementRole: 'side_accent', kind: 'inscription', surface: 'wall', format: 'panel', text: 'ENTER IN SILENCE', pigments: 'ochre', label: 'Sanctum Epigraph', description: 'Carved threshold inscription.', motifs: ['script'] },
    { roomIndex: 2, placementRole: 'dado_band', kind: 'relief', surface: 'wall', format: 'mural', carvingStyle: 'lotus_scroll', carvingBorder: 'bead_reel', pigments: 'vermilion', label: 'Sanctum Relief', description: 'Carved lotus dado.', motifs: ['lotus'] }
  ];
  assert.doesNotThrow(() => OrnamentPass.validateAuthoredOrnaments(fullPlan, { rooms, anchors }));

  const dungeon = makeDungeonShell({
    rooms: [
      { x: 0.35, y: 0.72, w: 0.24, h: 0.20, role: 'entrance', shape: 'hall', floor: 0, clearance: 4, roofStyle: 'hammerbeam' },
      { x: 0.22, y: 0.38, w: 0.44, h: 0.26, role: 'hall', shape: 'hall', floor: 0, clearance: 7, roofStyle: 'ribbed' },
      { x: 0.26, y: 0.08, w: 0.34, h: 0.24, role: 'sanctum', shape: 'round', floor: 0, clearance: 9, roofStyle: 'domed' }
    ],
    corridors: [
      { fromRoom: 0, toRoom: 1, style: 'V', width: 4, ramp: false },
      { fromRoom: 1, toRoom: 2, style: 'V', width: 4, ramp: false }
    ]
  });
  dungeon.blueprint = { ornamentPlan: { version: 1, genre: 'fantasy', items: fullPlan } };
  const candidates = [];
  for (const [key, cell] of Object.entries(dungeon.cells)) {
    if (cell.tile !== 'floor') continue;
    const [x, y] = key.split(',').map(Number);
    candidates.push({ key, x, y, d: Math.hypot(x - dungeon.start.x, y - dungeon.start.y) });
  }
  const walls = require('../retort/surfaceArtPlacement').wallFaces(dungeon, candidates);
  const report = OrnamentPass.apply(dungeon, { indoor: true, biome: 'temple' }, { candidates, walls });
  assert.equal(report.floorMosaics, 1);
  assert.equal(report.wallMosaics, 1);
  assert.equal(report.frescoes, 1);
  assert.equal(report.inscriptions, 1);
  assert.equal(report.moldings, 1);
  assert.equal(report.reliefs, 1);
  assert.ok((report.byRoom['2'] || 0) >= 1, 'sanctum (room 2) received ornament-pass additions');
});

test('indoor rooms exclude outdoor dead_tree dressing and non-library temples exclude hardcoded bookshelves', () => {
  const Living = require('../assets/livingEnvironments');
  const SceneSpec = require('../retort/sceneSpec');

  // Indoor temple must NOT get dead_tree injected by LivingEnvironments
  const indoorTemple = { indoor: true, biome: 'temple', source: { roomName: 'Ruined Temple Entrance', description: 'A vaulted stone temple hall.' }, landmarks: [] };
  Living.enrichSceneSpec(indoorTemple);
  assert.ok(!indoorTemple.landmarks.some(l => l.type === 'dead_tree'), 'indoor temple should not receive dead_tree');

  // Outdoor temple courtyard (indoor: false) may still receive outdoor vegetation
  const outdoorCourtyard = { indoor: false, biome: 'temple', source: { roomName: 'Ruined Temple Courtyard', description: 'An open-air ruined courtyard.' }, landmarks: [] };
  Living.enrichSceneSpec(outdoorCourtyard);
  assert.ok(outdoorCourtyard.landmarks.some(l => l.type === 'dead_tree'), 'outdoor courtyard retains dead_tree');

  // Ruined Temple Entrance must NOT receive hardcoded toppled bookshelves under LIBRARY_BOOKS
  const prevFlag = process.env.HOLODEK_LIBRARY_BOOKS;
  process.env.HOLODEK_LIBRARY_BOOKS = '1';
  try {
    const templeSpec = SceneSpec.buildSceneSpec({
      roomName: 'Ruined Temple Entrance',
      description: 'An obsidian-floored ruined temple hall with cracked stone walls and vaulted arches.',
      indoorHint: true
    });
    assert.ok(!templeSpec.landmarks.some(l => l.type === 'bookshelf'), 'Ruined Temple Entrance should not get hardcoded bookshelves');

    // A genuine library still receives bookshelves
    const libSpec = SceneSpec.buildSceneSpec({
      roomName: 'Grand Archive Library',
      description: 'Tall stone halls lined with quiet study alcoves.',
      indoorHint: true
    });
    assert.ok(libSpec.landmarks.some(l => l.type === 'bookshelf'), 'genuine library still receives bookshelves');
  } finally {
    if (prevFlag === undefined) delete process.env.HOLODEK_LIBRARY_BOOKS;
    else process.env.HOLODEK_LIBRARY_BOOKS = prevFlag;
  }
});

test('freestanding statue landmarks survive into sceneLandmarks and never intrude on centerAisleKeys', () => {
  const Builder = require('../retort/sceneRoomBuilder');
  const dungeon = makeDungeonShell({
    rooms: [
      { x: 0.36, y: 0.72, w: 0.24, h: 0.18, role: 'entrance', shape: 'hall', floor: 0, clearance: 4, roofStyle: 'hammerbeam' },
      { x: 0.24, y: 0.36, w: 0.44, h: 0.28, role: 'hall', shape: 'hall', floor: 0, clearance: 7, roofStyle: 'ribbed' },
      { x: 0.28, y: 0.08, w: 0.34, h: 0.22, role: 'sanctum', shape: 'hall', floor: 0, clearance: 9, roofStyle: 'domed' }
    ],
    corridors: [
      { fromRoom: 0, toRoom: 1, style: 'V', width: 4, ramp: false },
      { fromRoom: 1, toRoom: 2, style: 'V', width: 4, ramp: false }
    ]
  });
  const aisleKeys = new Set(dungeon.spatialAnchors?.centerAisleKeys || []);
  dungeon.customTiles = [
    { type: 'altar', spriteSpec: { voxelShape: 'slab' } },
    { type: 'guardian_effigy', spriteSpec: { voxelShape: 'statue' } }
  ];
  const spec = {
    indoor: true,
    biome: 'temple',
    textHash: 'statue-test-1',
    landmarks: [
      { type: 'altar', label: 'obsidian altar', count: 1, placement: 'far_end' },
      { type: 'guardian_effigy', label: 'carved guardian statue', count: 2, placement: 'walls', prim: { shape: 'statue' }, assembly: { kit: 'statue' } }
    ]
  };
  const placed = Builder.placeSceneLandmarks(dungeon, spec);
  const statues = (dungeon.sceneLandmarks || []).filter(l => l.type === 'guardian_effigy');
  assert.equal(statues.length, 2, 'both freestanding statues placed into sceneLandmarks');
  for (const s of statues) {
    assert.ok(!aisleKeys.has(s.x + ',' + s.y), 'statue must not intrude into centerAisleKeys');
  }
});


test('freestanding statue landmarks are not stripped by puzzle control label substrings (moon block sculpture regression)', () => {
  const Living = require('../assets/livingEnvironments');
  const puzzleMechanism = {
    id: 'mechanism:moon',
    controls: [
      { id: 'sun_block', label: 'Sun block', mark: 'Sun' },
      { id: 'wave_block', label: 'Wave block', mark: 'Wave' },
      { id: 'moon_block', label: 'Moon block', mark: 'Moon' }
    ],
    outputLabel: 'Temple Gate'
  };
  const statue = {
    type: 'moon_block_sculpture',
    label: 'moon block sculpture',
    count: 1,
    placement: 'far_end',
    prim: { shape: 'statue' },
    assembly: { kit: 'statue' }
  };
  const dummyControl = { type: 'moon_block', label: 'Moon block', count: 1, prim: { shape: 'block' } };
  const dummyLever = { type: 'moon_block_lever', label: 'moon block lever', count: 1, prim: { shape: 'statue' } };

  assert.equal(Living.isReservedScenery(puzzleMechanism, statue), false, 'freestanding statue must not be stripped by control substring');
  assert.equal(Living.isReservedScenery(puzzleMechanism, dummyControl), true, 'plain duplicate control copy is still stripped');
  assert.equal(Living.isReservedScenery(puzzleMechanism, dummyLever), true, 'mechanism keyword (lever) is still stripped');

  const spec = {
    indoor: true,
    biome: 'temple',
    source: { roomName: 'Ruined Temple Entrance', description: 'A vaulted stone temple hall.' },
    landmarks: [statue, dummyControl],
    level: { structures: [{ name: 'moon block sculpture', shape: 'statue', assembly: { kit: 'statue' } }, { name: 'Moon block', shape: 'block' }], layoutFeatures: [] },
    puzzleMechanism
  };
  Living.enrichSceneSpec(spec);
  assert.ok(spec.landmarks.some(l => l.type === 'moon_block_sculpture'), 'moon block sculpture survives enrichSceneSpec');
  assert.ok(!spec.landmarks.some(l => l.type === 'moon_block'), 'duplicate control removed');
  assert.ok(!spec.puzzleRenderContract.omittedScenery.includes('moon block sculpture'), 'statue not listed in omittedScenery');
});

test('multi-room ornament validation rejects plans missing fresco when fresco is in genre vocabulary', () => {
  const rooms = [
    { role: 'entrance', shape: 'hall', w: 12, h: 12 },
    { role: 'hall', shape: 'hall', w: 22, h: 16 },
    { role: 'sanctum', shape: 'round', w: 16, h: 16 },
    { role: 'chapel', shape: 'round', w: 10, h: 10 },
    { role: 'crypt', shape: 'irregular', w: 12, h: 10 }
  ];
  const anchors = { entranceIndex: 0, approachIndex: 1, destinationIndex: 2 };
  const noFrescoPlan = [
    { roomIndex: 0, placementRole: 'cornice_band', kind: 'molding', surface: 'wall', format: 'mural', carvingStyle: 'meander_field', label: 'Cornice', description: 'Carved cornice.', motifs: ['fret'] },
    { roomIndex: 1, placementRole: 'skirting_band', kind: 'mosaic', surface: 'wall', format: 'mural', mosaicPattern: 'celestial_wheel', mosaicShape: 'rectangle', label: 'Wall Mosaic', description: 'Wall mosaic.', motifs: ['path'] },
    { roomIndex: 2, placementRole: 'focal_medallion', kind: 'mosaic', surface: 'floor', format: 'mural', mosaicPattern: 'pantheon_rosette', mosaicShape: 'circle', label: 'Sanctum Medallion', description: 'Floor mosaic.', motifs: ['sun'] },
    { roomIndex: 3, placementRole: 'dado_band', kind: 'inscription', surface: 'wall', format: 'panel', text: 'SILENCE IN STONE', label: 'Epigraph', description: 'Carved text.', motifs: ['script'] },
    { roomIndex: 4, placementRole: 'wall_frieze', kind: 'relief', surface: 'wall', format: 'mural', carvingStyle: 'lotus_scroll', label: 'Relief', description: 'Carved relief.', motifs: ['lotus'] }
  ];
  assert.throws(
    () => OrnamentPass.validateAuthoredOrnaments(noFrescoPlan, { rooms, anchors }),
    /fresco/i
  );

  // Adding a fresco satisfies validation
  const withFrescoPlan = [
    ...noFrescoPlan.slice(0, 4),
    { roomIndex: 4, placementRole: 'wall_frieze', kind: 'fresco', surface: 'wall', format: 'mural', aspectRatio: 2, pigments: 'lapis', label: 'Sanctuary Fresco', description: 'Painted wall mural.', motifs: ['procession'] }
  ];
  assert.doesNotThrow(() => OrnamentPass.validateAuthoredOrnaments(withFrescoPlan, { rooms, anchors }));
});


test('suiteAssetQuotas scales by room footprint, role, indoor/outdoor, and biome/genre', () => {
  const Policy = require('../retort/genreAssetPolicy');
  const rooms = [
    { role: 'entrance', w: 12, h: 12 },
    { role: 'hall', w: 24, h: 16 },
    { role: 'sanctum', w: 18, h: 16 },
    { role: 'chapel', w: 8, h: 8 },
    { role: 'crypt', w: 8, h: 7 }
  ];
  const anchors = { entranceIndex: 0, approachIndex: 1, destinationIndex: 2 };

  // Built multi-room temple: grand approach & sanctum require ornaments, fresco + mosaic + statue enforced
  const templeQ = Policy.suiteAssetQuotas({ rooms, anchors, indoor: true, architecture: 'temple', biome: 'temple', size: 'large' });
  assert.equal(templeQ.landmarks.statues.min, 1);
  assert.equal(templeQ.landmarks.statues.target, 2);
  assert.equal(templeQ.landmarks.forbidOutdoorTrees, true);
  assert.equal(templeQ.ornaments.minimums.fresco, 1);
  assert.equal(templeQ.ornaments.minimums.mosaic, 1);
  assert.deepEqual(templeQ.ornaments.requiredRooms, [2, 1]);
  assert.equal(templeQ.ornaments.perRoom[1].tier, 'grand');
  assert.equal(templeQ.ornaments.perRoom[2].tier, 'grand');
  assert.equal(templeQ.ornaments.perRoom[4].tier, 'compact');
  assert.equal(templeQ.ornaments.perRoom[4].min, 0);

  // Natural cave: zero compulsory statues, zero ornaments
  const caveQ = Policy.suiteAssetQuotas({ rooms, anchors, indoor: true, architecture: 'cave', biome: 'cave', naturalUnderground: true });
  assert.equal(caveQ.landmarks.statues.min, 0);
  assert.equal(caveQ.ornaments.min, 0);
  assert.equal(caveQ.ornaments.max, 0);
});
