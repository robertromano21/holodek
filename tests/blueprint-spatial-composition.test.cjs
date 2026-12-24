'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../retort/indoorBlueprint');
const Spatial = require('../retort/blueprintSpatialComposition');
const Pillars = require('../retort/blueprintPillars');
const Puzzles = require('../assets/physicalPuzzles');

function makeDungeon(plan, opts = {}) {
  const size = opts.size || 64;
  const indoor = opts.indoor !== false;
  const d = {
    layout: { width: size, height: size },
    start: { x: Math.floor(size / 2), y: Math.floor(size * 0.78) },
    cells: {},
    tiles: {},
    classification: { indoor, biome: opts.biome || (indoor ? 'temple' : 'wasteland') },
    sceneSpec: {
      indoor,
      biome: opts.biome || (indoor ? 'temple' : 'wasteland'),
      architecture: opts.architecture || (indoor ? 'temple' : 'ruins'),
      source: { roomName: opts.roomName || 'Test Chamber', description: opts.description || 'A vaulted chamber.' }
    },
    blueprint: indoor ? { indoorPlan: plan } : plan,
    generation: { seed: opts.seed || 'spatial-test-1' }
  };
  if (indoor) {
    d.blueprint.spatialComposition = Spatial.buildContract(d.blueprint, {
      indoor: true,
      biome: d.classification.biome,
      architecture: d.sceneSpec.architecture,
      roofPolicy: plan.roofPolicy || 'covered',
      size
    });
    B.build(d, plan, { floor: 0, ceil: 4, architecture: d.sceneSpec.architecture });
  } else {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        d.cells[`${x},${y}`] = { tile: 'floor', floorHeight: 0, ceilHeight: 6 };
      }
    }
    d.blueprint.spatialComposition = Spatial.buildContract(d.blueprint, {
      indoor: false,
      biome: d.classification.biome,
      architecture: d.sceneSpec.architecture,
      roofPolicy: 'open',
      size
    });
    Spatial.resolveSpatialAnchors(d);
  }
  return d;
}

function validTemplePlan() {
  return {
    strictDistinctRooms: true,
    roofPolicy: 'covered',
    rooms: [
      { x: .40, y: .76, w: .20, h: .16, role: 'entrance', shape: 'hall', clearance: 4, roofStyle: 'stone', floor: 0 },
      { x: .34, y: .42, w: .32, h: .28, role: 'hall', shape: 'hall', clearance: 7, roofStyle: 'barrel', floor: 0, columnOrder: 'corinthian' },
      { x: .36, y: .08, w: .28, h: .24, role: 'sanctum', shape: 'round', clearance: 9, roofStyle: 'ribbed', floor: 1, columnOrder: 'corinthian' },
      // Deliberate paired symmetric flanking chapels (2 matching)
      { x: .06, y: .44, w: .18, h: .16, role: 'chapel', shape: 'hall', clearance: 4, roofStyle: 'groin', floor: 0 },
      { x: .76, y: .44, w: .18, h: .16, role: 'chapel', shape: 'hall', clearance: 4, roofStyle: 'groin', floor: 0 },
      // Distinct crypts and shrine with varied proportions/shapes
      { x: .06, y: .16, w: .20, h: .18, role: 'crypt', shape: 'irregular', clearance: 4, roofStyle: 'barrel', floor: -1 },
      { x: .74, y: .14, w: .16, h: .22, role: 'shrine', shape: 'round', clearance: 5, roofStyle: 'domed', floor: 0 }
    ],
    corridors: [
      { fromRoom: 0, toRoom: 1, style: 'V', width: 3 },
      { fromRoom: 1, toRoom: 2, style: 'V', width: 3 },
      { fromRoom: 1, toRoom: 3, style: 'H', width: 2 },
      { fromRoom: 1, toRoom: 4, style: 'H', width: 2 },
      { fromRoom: 2, toRoom: 5, style: 'H', width: 2 },
      { fromRoom: 2, toRoom: 6, style: 'H', width: 2 }
    ]
  };
}

test('the compiled main route may bend through a gallery and keeps its chosen reveal fixed',()=>{
  const plan=validTemplePlan();plan.rooms[3].role='gallery';
  plan.mainRoute={roomIndices:[0,3,1,2],focalFeature:'architecture',reveal:{kind:'turn',roomIndex:1,position:'exit'}};
  plan.corridors=[{fromRoom:0,toRoom:3,style:'H',width:4,mainRoute:true},
    {fromRoom:3,toRoom:1,style:'H',width:3,mainRoute:true},{fromRoom:1,toRoom:2,style:'V',width:4,mainRoute:true},
    {fromRoom:1,toRoom:4,style:'H',width:2},{fromRoom:2,toRoom:5,style:'H',width:2},{fromRoom:2,toRoom:6,style:'H',width:2}];
  const d=makeDungeon(plan),check=Spatial.validatePostRepack(d);
  assert.deepEqual(check.anchors.mainRoute,[0,3,1,2]);assert.deepEqual(check.metrics.spineCorridorWidths,[4,3,4]);
  assert.equal(check.metrics.routeClear,true,JSON.stringify(check.issues));assert.equal(check.anchors.reveal.clear,true);
  assert.deepEqual(check.anchors.reveal.point,check.anchors.reveal.firstVisiblePoint);
  assert.ok(check.metrics.routeTurns>0);assert.notDeepEqual(check.anchors.reveal.point,d.start);
  const point={...check.anchors.reveal.point},key=check.anchors.sightline.aisleCells.find(k=>k!==`${point.x},${point.y}`);
  d.cells[key].tile='pillar';const final=Spatial.validateFinalGrid(d);
  assert.deepEqual(final.anchors.reveal.point,point);assert.ok(final.issues.some(i=>i.code==='approach-view-blocked'));
});

test('excessive entrance fan-out is rejected post-repack while spine + branching passes', () => {
  const good = makeDungeon(validTemplePlan());
  const goodCheck = Spatial.validatePostRepack(good);
  assert.equal(goodCheck.valid, true, JSON.stringify(goodCheck.issues));
  assert.equal(goodCheck.metrics.entranceDegree, 1);

  const hubSpoke = validTemplePlan();
  hubSpoke.corridors = [
    { fromRoom: 0, toRoom: 1, style: 'V', width: 3 },
    { fromRoom: 1, toRoom: 2, style: 'V', width: 3 },
    { fromRoom: 0, toRoom: 3, style: 'L', width: 2 },
    { fromRoom: 0, toRoom: 4, style: 'L', width: 2 },
    { fromRoom: 0, toRoom: 5, style: 'L', width: 2 },
    { fromRoom: 0, toRoom: 6, style: 'L', width: 2 }
  ];
  const bad = makeDungeon(hubSpoke);
  const badCheck = Spatial.validatePostRepack(bad);
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.issues.some(i => i.code === 'excessive-entrance-fanout'), JSON.stringify(badCheck.issues));
});

test('repeated rectangular sibling footprints are rejected post-repack while deliberate symmetric pairs pass', () => {
  // Paired chapels (2 matching) + varied crypt/shrine passes
  const symmetric = makeDungeon(validTemplePlan());
  const symCheck = Spatial.validatePostRepack(symmetric);
  assert.equal(symCheck.valid, true, JSON.stringify(symCheck.issues));
  assert.ok(symCheck.metrics.symmetricPairs >= 1);

  // 6 identical rectangular side chambers (like 3 chapels + 3 crypts all 7x8) fails
  const cloned = {
    strictDistinctRooms: true,
    roofPolicy: 'covered',
    rooms: [
      { x: .40, y: .76, w: .20, h: .16, role: 'entrance', shape: 'hall', clearance: 4, roofStyle: 'stone' },
      { x: .34, y: .42, w: .32, h: .28, role: 'hall', shape: 'hall', clearance: 7, roofStyle: 'barrel' },
      { x: .36, y: .08, w: .28, h: .24, role: 'sanctum', shape: 'round', clearance: 9, roofStyle: 'ribbed' },
      { x: .06, y: .10, w: .12, h: .14, role: 'chapel', shape: 'hall', clearance: 4, roofStyle: 'barrel' },
      { x: .06, y: .32, w: .12, h: .14, role: 'chapel', shape: 'hall', clearance: 4, roofStyle: 'barrel' },
      { x: .06, y: .54, w: .12, h: .14, role: 'chapel', shape: 'hall', clearance: 4, roofStyle: 'barrel' },
      { x: .80, y: .10, w: .12, h: .14, role: 'crypt', shape: 'hall', clearance: 4, roofStyle: 'barrel' },
      { x: .80, y: .32, w: .12, h: .14, role: 'crypt', shape: 'hall', clearance: 4, roofStyle: 'barrel' },
      { x: .80, y: .54, w: .12, h: .14, role: 'crypt', shape: 'hall', clearance: 4, roofStyle: 'barrel' }
    ],
    corridors: [
      { fromRoom: 0, toRoom: 1, style: 'V', width: 3 },
      { fromRoom: 1, toRoom: 2, style: 'V', width: 3 },
      { fromRoom: 1, toRoom: 3, style: 'H', width: 2 },
      { fromRoom: 1, toRoom: 4, style: 'H', width: 2 },
      { fromRoom: 1, toRoom: 5, style: 'H', width: 2 },
      { fromRoom: 2, toRoom: 6, style: 'H', width: 2 },
      { fromRoom: 2, toRoom: 7, style: 'H', width: 2 },
      { fromRoom: 2, toRoom: 8, style: 'H', width: 2 }
    ]
  };
  const bad = makeDungeon(cloned);
  const badCheck = Spatial.validatePostRepack(bad);
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.issues.some(i => i.code === 'repeated-footprints'), JSON.stringify(badCheck.issues));
});

test('vertical hierarchy is checked on roofed interiors and skipped for outdoor, open-sky, and natural cave biomes', () => {
  // Roofed interior with flat, shorter destination fails
  const flatPlan = validTemplePlan();
  flatPlan.rooms[2].clearance = 4;
  flatPlan.rooms[2].roofStyle = 'barrel';
  const flatTemple = makeDungeon(flatPlan);
  const flatCheck = Spatial.validatePostRepack(flatTemple);
  assert.equal(flatCheck.valid, false);
  assert.ok(flatCheck.issues.some(i => i.code === 'missing-destination-hierarchy'), JSON.stringify(flatCheck.issues));

  // Same room clearances in an open-sky ruin pass cleanly (no false vault failure)
  const openRuinPlan = validTemplePlan();
  openRuinPlan.roofPolicy = 'open';
  openRuinPlan.rooms[2].clearance = 4;
  openRuinPlan.rooms[2].roofStyle = 'stone';
  const openRuin = makeDungeon(openRuinPlan, { architecture: 'ruins', biome: 'ruins' });
  assert.equal(Spatial.validatePostRepack(openRuin).valid, true);

  // Natural cave biome passes cleanly without masonry vault requirement
  const cavePlan = validTemplePlan();
  cavePlan.rooms[2].clearance = 4;
  cavePlan.rooms[2].roofStyle = 'stone';
  const cave = makeDungeon(cavePlan, { architecture: 'cave', biome: 'cave' });
  assert.equal(Spatial.validatePostRepack(cave).valid, true);

  // Outdoor biome passes cleanly
  const outdoor = makeDungeon({
    buildings: [{ type: 'ruins', x: .35, y: .15, w: .28, h: .22, ruined: true }],
    paths: [{ from: [.5, .75], to: [.49, .37], widthTiles: 3, ramp: true }]
  }, { indoor: false, biome: 'wasteland', architecture: 'ruins' });
  const outCheck = Spatial.validateFinalGrid(outdoor);
  assert.equal(outCheck.valid, true, JSON.stringify(outCheck.issues));
  assert.equal(outCheck.postRepack.metrics.roofed, false);
});

test('blueprint pillars respect the approach center sightline and blocked sightlines are detected', () => {
  const d = makeDungeon(validTemplePlan());
  const nave = d.indoorRooms[1];
  const report = Pillars.apply(d, {
    x: nave.x / d.layout.width,
    y: nave.y / d.layout.height,
    w: nave.w / d.layout.width,
    h: nave.h / d.layout.height,
    tile: 'pillar',
    floor: 0,
    ceil: 7
  });
  assert.ok(report.count > 0, 'Flanking columns should still be placed in the nave');
  // Center sightline must remain clear after pillar placement
  const checkAfterPillars = Spatial.validatePostRepack(d);
  assert.equal(checkAfterPillars.valid, true, JSON.stringify(checkAfterPillars.issues));

  // Manually blocking a center aisle cell triggers blocked-approach-sightline
  const midKey = d.spatialAnchors.sightline.aisleCells[Math.floor(d.spatialAnchors.sightline.aisleCells.length / 2)];
  d.cells[midKey].tile = 'pillar';
  const blockedCheck = Spatial.validatePostRepack(d);
  assert.equal(blockedCheck.valid, false);
  assert.ok(blockedCheck.issues.some(i => i.code === 'blocked-approach-sightline'), JSON.stringify(blockedCheck.issues));
});

test('puzzle placement shares the blueprint threshold anchor and passes final-grid verification', () => {
  const d = makeDungeon(validTemplePlan());
  const mechanism = Puzzles.compile({
    kind: 'balance', title: 'Sanctum Counterweights', context: 'Paired stone counterweights flank the inner gate.',
    lore: 'Balancing the weights releases the inner threshold.',
    controls: ['West', 'Middle', 'East'].map((s, i) => ({
      id: s.toLowerCase(), label: `${s} ${Puzzles.toolbox().mechanics.balance.suffix}`,
      mark: ['Crown', 'Eye', 'Star'][i], options: ['Low', 'Level', 'High'], initial: 0, goal: i
    })),
    order: [], exhaustionLimit: 4
  });
  const report = Puzzles.install(d, { puzzleMechanism: mechanism });
  assert.equal(report.status, 'built');
  assert.equal(report.valid, true);
  assert.equal(report.thresholdValid, true);
  assert.ok(d.physicalPuzzle.thresholdAnchor, 'Puzzle should record the shared threshold anchor');
  const protectedLine=new Set(d.spatialAnchors.sightline.aisleCells);
  assert.ok(d.physicalPuzzle.fixtures.every(f=>!protectedLine.has(f.key)), 'Puzzle controls must leave the direct approach open.');
  assert.equal(Spatial.validateApproachClearance(d).metrics.pathClear,true);

  const finalCheck = Spatial.validateFinalGrid(d);
  assert.equal(finalCheck.valid, true, JSON.stringify(finalCheck.issues));
  assert.equal(finalCheck.puzzleThreshold.valid, true);

  // Moving the receiver to a detached corner side room triggers puzzle-threshold diagnostics
  const sideCrypt = d.indoorRooms[5];
  const receiver = d.physicalPuzzle.fixtures.find(f => f.id === 'receiver');
  receiver.key = `${sideCrypt.x + 1},${sideCrypt.y + 1}`;
  const badPuz = Spatial.validatePuzzleThreshold(d);
  assert.equal(badPuz.valid, false);
  assert.ok(badPuz.issues.some(i => i.code === 'puzzle-clue-separated' || i.code === 'puzzle-detached-from-threshold'), JSON.stringify(badPuz.issues));
});

test('holodekBlueprint retries connections when post-repack validation detects excessive entrance fan-out', async (t) => {
  const C = require('../retort/generationContracts');
  const originalRequest = C.request;
  t.after(() => { C.request = originalRequest; });

  let connectionCalls = 0;
  let sawDiagnostic = false;
  C.request = async (_agent, options) => {
    if (options.component === 'blueprint-concept') {
      return { value: { base: { floor: 0, ceil: 4 }, roomCount: 7 } };
    }
    if (options.component === 'blueprint-spaces') {
      const plan = validTemplePlan();
      return {
        value: {
          entrance: plan.rooms[0],
          nave: plan.rooms[1],
          sanctum: plan.rooms[2],
          rooms: plan.rooms.slice(1)
        }
      };
    }
    if (options.component === 'blueprint-connections') {
      connectionCalls++;
      if (String(options.localWork?.brief || '').includes('Excessive entrance fan-out')) {
        sawDiagnostic = true;
      }
      if (connectionCalls === 1) {
        // Attempt 1: bad hub-and-spoke fan-out from room 0
        return {
          value: {
            corridors: [
              { fromRoom: 0, toRoom: 1, style: 'V', width: 3, ramp: false },
              { fromRoom: 1, toRoom: 2, style: 'V', width: 3, ramp: false },
              { fromRoom: 0, toRoom: 3, style: 'L', width: 2, ramp: false },
              { fromRoom: 0, toRoom: 4, style: 'L', width: 2, ramp: false },
              { fromRoom: 0, toRoom: 5, style: 'L', width: 2, ramp: false },
              { fromRoom: 0, toRoom: 6, style: 'L', width: 2, ramp: false }
            ],
            modules: []
          }
        };
      }
      // Attempt 2: LLM fixes connections after receiving post-repack feedback
      return {
        value: {
          corridors: validTemplePlan().corridors.map(c => ({ ...c, ramp: false })),
          modules: []
        }
      };
    }
    return { value: { props: [] } };
  };

  const $ = { model: 'gpt-4.1-mini', user: async () => {}, run: async fn => fn({ user: async () => {} }) };
  const result = await require('../retort/holodekBlueprint').generate($, {
    roomDescription: 'A vaulted temple sanctuary with flanking chapels.',
    classification: { indoor: true, biome: 'temple' },
    size: 64,
    customTiles: [],
    generation: { seed: 'retry-test' },
    sceneSpec: { indoor: true, biome: 'temple', architecture: 'temple' },
    enableSpatialRetry: true
  });

  assert.equal(connectionCalls, 2);
  assert.equal(sawDiagnostic, true, 'LLM retry prompt should receive the exact post-repack diagnostic');
  assert.equal(result.spatialCompositionMeta.retries, 1);
  assert.equal(result.spatialCompositionMeta.postRepackValid, true);
  assert.ok(result.spatialCompositionMeta.durationMs >= 0);
});


test('processional spine corridor width is checked post-repack: uniform 2-tile corridors fail, wider spine passes', () => {
  const good = makeDungeon(validTemplePlan());
  const goodCheck = Spatial.validatePostRepack(good);
  assert.equal(goodCheck.valid, true, JSON.stringify(goodCheck.issues));
  assert.deepEqual(goodCheck.metrics.spineCorridorWidths, [3, 3]);
  assert.deepEqual(goodCheck.metrics.sideCorridorWidths, [2, 2, 2, 2]);

  const uniform = validTemplePlan();
  uniform.corridors = uniform.corridors.map(c => ({ ...c, width: 2 }));
  const bad = makeDungeon(uniform);
  const badCheck = Spatial.validatePostRepack(bad);
  assert.equal(badCheck.valid, false);
  const issue = badCheck.issues.find(i => i.code === 'spine-corridor-not-processional');
  assert.ok(issue, JSON.stringify(badCheck.issues));
  assert.equal(issue.stage, 'connections');
  assert.deepEqual(badCheck.metrics.spineCorridorWidths, [2, 2]);
  // The check never mutates authored widths.
  assert.ok(bad.indoorLayout.corridors.every(c => c.width === 2));

  // Spine wider than sides but only 4 vs 2 also passes.
  const wide = validTemplePlan();
  wide.corridors = wide.corridors.map((c, i) => ({ ...c, width: i < 2 ? 4 : 2 }));
  const wideCheck = Spatial.validatePostRepack(makeDungeon(wide));
  assert.equal(wideCheck.valid, true, JSON.stringify(wideCheck.issues));

  // Spine equal to side passages (3 vs 3) is not processional.
  const equal = validTemplePlan();
  equal.corridors = equal.corridors.map(c => ({ ...c, width: 3 }));
  assert.ok(Spatial.validatePostRepack(makeDungeon(equal)).issues.some(i => i.code === 'spine-corridor-not-processional'));

  // Natural underground interiors are not held to built processional corridor widths.
  const cave = makeDungeon(uniform, { architecture: 'cave', biome: 'cave' });
  assert.ok(!Spatial.validatePostRepack(cave).issues.some(i => i.code === 'spine-corridor-not-processional'));

  // Two-room plans have no side passages to compare and are left alone.
  const twoRoom = makeDungeon({ strictDistinctRooms: true, roofPolicy: 'covered', rooms: validTemplePlan().rooms.slice(0, 2),
    corridors: [{ fromRoom: 0, toRoom: 1, style: 'V', width: 2 }] });
  assert.ok(!Spatial.validatePostRepack(twoRoom).issues.some(i => i.code === 'spine-corridor-not-processional'));
});

function placeFlankingPair(d, alongFraction, offset) {
  const a = d.spatialAnchors;
  const from = a.sightline.from, to = a.sightline.to;
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
  const ux = dx / len, uy = dy / len;
  const room = d.indoorRooms[a.approachIndex];
  const placed = [];
  for (const side of [-1, 1]) {
    const tx = from.x + dx * alongFraction + (-uy) * side * offset;
    const ty = from.y + dy * alongFraction + ux * side * offset;
    let best = null, bestDist = Infinity;
    for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) {
      const c = d.cells[x + ',' + y];
      if (!c || c.tile !== 'floor' || a.centerAisleKeys.includes(x + ',' + y)) continue;
      const dist = Math.hypot(x - tx, y - ty);
      if (dist < bestDist) { bestDist = dist; best = { x, y }; }
    }
    d.cells[best.x + ',' + best.y].tile = 'pillar';
    placed.push(best);
  }
  return placed;
}

test('final-grid flanking colonnade check detects matched pairs, flags unpaired supports, and skips outdoor/cavern biomes', () => {
  // Authored colonnade module but no matched flanking pair on the final grid -> diagnostic.
  const bare = makeDungeon({ ...validTemplePlan(), modules: [{ type: 'colonnade', room: 1, x: .25, y: .25, width: 9, height: 7 }] });
  const bareCheck = Spatial.validateFinalGrid(bare);
  assert.equal(bareCheck.postRepack.metrics.flankingChecked, true);
  assert.equal(bareCheck.postRepack.metrics.flankingPairs, 0);
  assert.equal(bareCheck.postRepack.metrics.supportIntent, 'colonnade-module');
  assert.ok(bareCheck.issues.some(i => i.code === 'missing-flanking-colonnade'), JSON.stringify(bareCheck.issues));

  // Two matched pairs flanking the approach sightline are detected.
  const flanked = makeDungeon({ ...validTemplePlan(), modules: [{ type: 'colonnade', room: 1, x: .25, y: .25, width: 9, height: 7 }] });
  placeFlankingPair(flanked, 0.3, 3);
  placeFlankingPair(flanked, 0.75, 3);
  const flankedCheck = Spatial.validateFinalGrid(flanked);
  assert.ok(flankedCheck.postRepack.metrics.flankingPairs >= 2, JSON.stringify(flankedCheck.postRepack.metrics));
  assert.ok(flankedCheck.postRepack.metrics.leftSupports >= 2 && flankedCheck.postRepack.metrics.rightSupports >= 2);
  assert.ok(!flankedCheck.issues.some(i => i.code === 'missing-flanking-colonnade'), JSON.stringify(flankedCheck.issues));
  assert.equal(flankedCheck.postRepack.metrics.sightlineClear, true);

  // Supports only on one side are not a matched pair.
  const oneSide = makeDungeon({ ...validTemplePlan(), modules: [{ type: 'colonnade', room: 1, x: .25, y: .25, width: 9, height: 7 }] });
  const [leftOnly] = placeFlankingPair(oneSide, 0.5, 3);
  // remove the opposite member by clearing every pillar except the first placed one
  for (const [k, c] of Object.entries(oneSide.cells)) if (c.tile === 'pillar' && k !== leftOnly.x + ',' + leftOnly.y) c.tile = 'floor';
  const oneSideCheck = Spatial.validateFinalGrid(oneSide);
  assert.equal(oneSideCheck.postRepack.metrics.flankingPairs, 0);
  assert.ok(oneSideCheck.issues.some(i => i.code === 'missing-flanking-colonnade'));

  // No authored supports/colonnade: nothing to flag.
  const noIntent = makeDungeon(validTemplePlan());
  assert.ok(!Spatial.validateFinalGrid(noIntent).issues.some(i => i.code === 'missing-flanking-colonnade'));

  // Natural cavern and outdoor biomes skip the check.
  const cave = makeDungeon({ ...validTemplePlan(), modules: [] }, { architecture: 'cave', biome: 'cave' });
  cave.sceneSpec.landmarks = [{ type: 'stone_column', count: 4, placement: 'rows' }];
  const caveCheck = Spatial.validateFinalGrid(cave);
  assert.equal(caveCheck.postRepack.metrics.flankingChecked, false);
  assert.ok(!caveCheck.issues.some(i => i.code === 'missing-flanking-colonnade'));

  const outdoor = makeDungeon({ buildings: [{ type: 'ruins', x: .35, y: .15, w: .28, h: .22 }],
    paths: [{ from: [.5, .75], to: [.49, .37], widthTiles: 3, ramp: true }] }, { indoor: false, biome: 'wasteland', architecture: 'ruins' });
  const outCheck = Spatial.validateFinalGrid(outdoor);
  assert.equal(outCheck.postRepack.metrics.flankingChecked, false);
  assert.equal(outCheck.valid, true);
});

test('LLM-authored rows of intact supports are aligned as flanking pairs along the approach sightline', () => {
  const { placeSceneLandmarks } = require('../retort/sceneRoomBuilder');
  const d = makeDungeon(validTemplePlan());
  d.customTiles = [{ type: 'marble_column', name: 'marble_column' }];
  d.tiles = {};
  const spec = { indoor: true, landmarks: [{ type: 'marble_column', label: 'marble column', count: 4, placement: 'rows', prim: { shape: 'column' } }] };
  // The landmark tile must exist in the custom tile list for placement.
  d.customTiles = [{ type: 'marble_column', name: 'marble_column' }];
  placeSceneLandmarks(d, spec);
  const placed = (d.sceneLandmarks || []).filter(l => l.type === 'marble_column');
  assert.ok(placed.length >= 2, 'expected row supports to be placed, got ' + placed.length);
  d.sceneSpec.landmarks = spec.landmarks;
  const check = Spatial.validateFlankingColonnade(d);
  assert.ok(check.metrics.flankingPairs >= 1, JSON.stringify({ placed, metrics: check.metrics }));

  // A 'walls' placement chosen by the LLM is left as the LLM placed it (not moved onto the approach).
  const walls = makeDungeon(validTemplePlan());
  walls.customTiles = d.customTiles;
  placeSceneLandmarks(walls, { indoor: true, landmarks: [{ ...spec.landmarks[0], placement: 'walls' }] });
  const wallPlaced = (walls.sceneLandmarks || []).filter(l => l.type === 'marble_column');
  assert.ok(wallPlaced.length > 0);
  assert.equal(Spatial.validateFlankingColonnade(walls).metrics.approachSupports, 0);
});


// ---- Option A: LLM-authored approach colonnade pairs, aisle-free roof supports, finished-grid path + view checks ----
const SceneArchitecture = require('../retort/sceneArchitecture');
const SceneRoofs = require('../retort/sceneRoofs');

function approachTemplePlan(colonnade) {
  const plan = validTemplePlan();
  plan.modules = colonnade
    ? [{ type: 'portico', room: 0, width: 5, height: 5, x: .5, y: .5, roofStyle: 'stone' },
       { type: 'colonnade', room: 1, width: 9, height: 7, x: .25, y: .25, roofStyle: 'barrel' }]
    : [{ type: 'portico', room: 0, width: 5, height: 5, x: .5, y: .5, roofStyle: 'stone' }];
  return plan;
}

function finishTemple(d) {
  SceneArchitecture.applySceneArchitecture(d, d.sceneSpec, { enabled: true });
  SceneRoofs.applySceneRoofs(d, d.sceneSpec);
  return d;
}

function approachColonnadeCells(d) {
  const out = [];
  for (const [key, c] of Object.entries(d.cells)) if (c.colonnadePair !== undefined) out.push({ key, ...(() => { const [x, y] = key.split(',').map(Number); return { x, y }; })(), pair: c.colonnadePair });
  return out;
}

test('an LLM-authored colonnade module builds matched flanking column pairs at regular intervals outside the approach aisle', () => {
  const d = finishTemple(makeDungeon(approachTemplePlan(true)));
  const report = d.approachColonnade;
  assert.ok(report, 'approach colonnade report should exist when a colonnade was authored for the approach');
  assert.equal(report.trigger, 'llm-colonnade-module');
  assert.ok(report.pairCount >= 2, 'expected several matched pairs, got ' + JSON.stringify(report));
  const a = d.spatialAnchors;
  const aisle = new Set([...(a.centerAisleKeys || []), ...(a.sightline.aisleCells || [])]);
  const from = a.sightline.from, to = a.sightline.to;
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
  const lateral = (x, y) => ((x - from.x) * -dy + (y - from.y) * dx) / len;
  const along = (x, y) => ((x - from.x) * dx + (y - from.y) * dy) / len;
  const stations = [];
  for (const p of report.pairs) {
    const [lx, ly] = p.left.split(',').map(Number), [rx, ry] = p.right.split(',').map(Number);
    assert.ok(!aisle.has(p.left) && !aisle.has(p.right), 'pair must stay out of the center aisle: ' + JSON.stringify(p));
    assert.ok(lateral(lx, ly) * lateral(rx, ry) < 0, 'pair must flank opposite sides of the sightline: ' + JSON.stringify(p));
    assert.ok(Math.abs(lateral(lx, ly)) >= 2 && Math.abs(lateral(rx, ry)) >= 2, 'pair must stand clear of the aisle');
    for (const key of [p.left, p.right]) {
      const c = d.cells[key];
      assert.ok(c.feature === 'pillar' || c.architectureRole === 'roof-support', 'pair cell should remain a column: ' + key + ' ' + JSON.stringify(c));
    }
    stations.push((along(lx, ly) + along(rx, ry)) / 2);
  }
  // Regular intervals: consecutive station gaps are similar.
  const gaps = stations.slice(1).map((v, i) => v - stations[i]);
  if (gaps.length >= 2) assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1.5, 'station spacing should be regular: ' + JSON.stringify(gaps));
  const cells = approachColonnadeCells(d);
  assert.equal(cells.length, report.pairCount * 2, 'every placed pair column should survive roof placement');

  const fin = Spatial.validateFinalGrid(d);
  const m = fin.postRepack.metrics;
  assert.equal(m.approachColonnadeAuthored, true);
  assert.ok(m.flankingPairs >= 1, JSON.stringify(m.flankingPairCells));
  assert.equal(m.colonnadePairColumns, report.pairCount * 2);
  assert.equal(m.pathClear, true, JSON.stringify(m.pathBlockers));
  assert.equal(m.viewClear, true, JSON.stringify(m.viewBlockers));
  assert.equal(m.sightlineClear, true);
});

test('no colonnade columns are injected when the LLM did not author a colonnade for the approach', () => {
  const d = finishTemple(makeDungeon(approachTemplePlan(false)));
  assert.equal(d.approachColonnade, undefined);
  assert.equal(approachColonnadeCells(d).length, 0);
  assert.equal(Spatial.validateFinalGrid(d).postRepack.metrics.approachColonnadeAuthored, false);
});

test('structural roof supports stay out of the approach center aisle and sightline', () => {
  for (const colonnade of [true, false]) {
    const d = finishTemple(makeDungeon(approachTemplePlan(colonnade)));
    const a = d.spatialAnchors;
    const aisle = new Set([...(a.centerAisleKeys || []), ...(a.sightline.aisleCells || [])]);
    const inAisle = [...aisle].filter(key => d.cells[key]?.architectureRole === 'roof-support');
    assert.deepEqual(inAisle, [], 'roof supports in the approach aisle (colonnade=' + colonnade + ')');
    for (const shift of d.sceneRoof.approachAisleSupportShifts || []) {
      assert.ok(aisle.has(shift.from));
      assert.ok(shift.to === null || !aisle.has(shift.to), 'shifted support must leave the aisle: ' + JSON.stringify(shift));
    }
  }
});

test('finished-grid verification catches a blocked view and a blocked path from the hall to the sanctum threshold', () => {
  const d = finishTemple(makeDungeon(approachTemplePlan(true)));
  const clean = Spatial.validateApproachClearance(d);
  assert.equal(clean.metrics.viewClear, true);
  assert.equal(clean.metrics.pathClear, true);

  // A roof-support column dropped onto the sightline blocks the view; the report names the cell and object type.
  const line = d.spatialAnchors.sightline.aisleCells.filter(key => {
    const c = d.cells[key];
    return c && c.tile === 'floor' && !c.feature && key !== d.spatialAnchors.sightline.from.x + ',' + d.spatialAnchors.sightline.from.y;
  });
  const target = line[Math.floor(line.length / 2)];
  const [tx, ty] = target.split(',').map(Number);
  const original = { ...d.cells[target] };
  Object.assign(d.cells[target], { tile: 'custom_structure_v7_doric_column_test', feature: 'pillar', architectureRole: 'roof-support' });
  const blocked = Spatial.validateFinalGrid(d);
  const bm = blocked.postRepack.metrics;
  assert.equal(bm.viewClear, false);
  assert.equal(bm.sightlineClear, false);
  assert.ok(bm.viewBlockers.some(b => b.x === tx && b.y === ty && /roof-support/.test(b.object)), JSON.stringify(bm.viewBlockers));
  const viewIssue = blocked.issues.find(i => i.code === 'approach-view-blocked');
  assert.ok(viewIssue && viewIssue.severity === 'error', JSON.stringify(blocked.issues));
  assert.ok(viewIssue.message.includes('(' + tx + ', ' + ty + ')'), viewIssue.message);
  assert.equal(blocked.valid, false);
  d.cells[target] = original;

  // A blocking prop across the whole center aisle obstructs the walkable path.
  const a = d.spatialAnchors;
  const saved = new Map();
  for (const key of a.centerAisleKeys) {
    saved.set(key, { ...d.cells[key] });
    Object.assign(d.cells[key], { tile: 'custom_prop_stone_altar', feature: 'prop' });
  }
  const pathBlocked = Spatial.validateFinalGrid(d);
  const pm = pathBlocked.postRepack.metrics;
  assert.equal(pm.pathClear, false, JSON.stringify(pm));
  assert.ok(pm.pathBlockers.length > 0);
  assert.ok(pathBlocked.issues.some(i => i.code === 'approach-path-blocked' && i.severity === 'error'), JSON.stringify(pathBlocked.issues));
  for (const [key, c] of saved) d.cells[key] = c;
  assert.equal(Spatial.validateApproachClearance(d).metrics.pathClear, true);
});

test('an authored approach colonnade without matched flanking pairs on the finished grid is an error', () => {
  const d = finishTemple(makeDungeon(approachTemplePlan(true)));
  const a = d.spatialAnchors;
  const room = d.indoorRooms[a.approachIndex];
  for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) {
    const c = d.cells[x + ',' + y];
    if (c && (c.feature === 'pillar' || c.tile === 'pillar' || c.architectureRole === 'roof-support' || /pillar|column/.test(c.tile))) {
      d.cells[x + ',' + y] = { tile: 'floor', floorHeight: c.floorHeight || 0, ceilHeight: c.ceilHeight };
    }
  }
  const fin = Spatial.validateFinalGrid(d);
  assert.equal(fin.postRepack.metrics.flankingPairs, 0);
  const issue = fin.issues.find(i => i.code === 'missing-flanking-colonnade');
  assert.ok(issue, JSON.stringify(fin.issues));
  assert.equal(issue.severity, 'error');
});
