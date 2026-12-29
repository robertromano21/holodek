const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const B = require('../retort/indoorBlueprint');
const { applySceneArchitecture, makeNavigation, reachable } = require('../retort/sceneArchitecture');
const { applySceneRoofs } = require('../retort/sceneRoofs');
const T = require('../retort/outdoorTerrain');
const Puzzles = require('../assets/physicalPuzzles');

test('small Qwen and Dory temple work orders author distinct main routes within the existing footprint and module bounds',async t=>{
  const Models=require('../retort/gameModels'),C=require('../retort/generationContracts'),prev=Models.current().id,original=C.request;
  t.after(()=>{Models.restore(prev);C.request=original;});
  const requests=[];
  function answer(schema){
    if(schema.enum)return schema.enum[0];
    if(schema.type==='object')return Object.fromEntries(Object.entries(schema.properties).map(([k,v])=>[k,answer(v)]));
    if(schema.type==='array')return Array.from({length:schema.minItems||0},()=>answer(schema.items));
    if(schema.type==='number')return schema.minimum||0;
    if(schema.type==='boolean')return false;
    return 'test';
  }
  let via=[];
  C.request=async(_$,options)=>{const schema=require('../retort/structuredSchema').toJSON(options.parameters);requests.push({component:options.component,schema});const value=answer(schema);
    if(options.component==='blueprint-connections'){
      value.mainRoute=via.map(room=>({room,style:'H',width:4,ramp:true}));value.revealRoom=via.at(-1)||0;value.revealAt='exit';
    }
    return{value:options.validate(value)};};
  const $={model:'gpt-4.1-mini',run:async fn=>fn({user:async()=>{}})};
  for(const [model,route] of [['qwen3.5-4b',[1]],['qwen3.5-2b',[3,1]],['qwen3.5-0.8b',[4]],['qwen3.5-hybrid',[1,5]],['dory2.0-4b',[1]]]){
    Models.restore(model);requests.length=0;via=route;
    const spec={indoor:true,biome:'temple',architecture:'temple',source:{roomName:'Ruined Temple Entrance',description:'A roofed sanctuary with a damaged corner.'}};
    const result=await require('../retort/holodekBlueprint').generate($,{roomDescription:spec.source.description,classification:{indoor:true,biome:'temple'},size:64,generation:{seed:model},sceneSpec:spec,customTiles:[]});
    const plan=result.indoorPlan;assert.deepEqual(plan.rooms.slice(0,3).map(r=>r.role),['entrance','hall','sanctum']);
    assert.ok(plan.rooms[1].w>plan.rooms[0].w&&plan.rooms[1].clearance>plan.rooms[0].clearance);
    assert.deepEqual(plan.modules.map(m=>m.type),['portico','colonnade','sanctuary']);
    const expected=[0,...via,2];assert.deepEqual(plan.mainRoute.roomIndices,expected);
    assert.deepEqual(plan.corridors.filter(r=>r.mainRoute).map(r=>[r.fromRoom,r.toRoom]),expected.slice(1).map((to,i)=>[expected[i],to]));
    assert.ok(plan.corridors.filter(r=>!r.mainRoute).every(r=>r.width===2));
    assert.equal(plan.roofPolicy,'covered');assert.equal(requests.length,3);
    const d={layout:{width:64,height:64},start:{x:32,y:48},cells:{},tiles:{},classification:{indoor:true,biome:'temple'},sceneSpec:spec,blueprint:result,generation:{seed:model}};
    B.build(d,plan,{...result.base,architecture:'temple'});
    assert.deepEqual(d.spatialAnchors.mainRoute,expected);assert.ok(d.spatialAnchors.reveal.clear);
    assert.equal(require('../retort/blueprintSpatialComposition').validatePostRepack(d).metrics.routeClear,true);
    const ar=applySceneArchitecture(d,spec);assert.ok(ar.modules.every(m=>m.status==='built'),JSON.stringify(ar.modules));
    const roof=applySceneRoofs(d,spec);assert.ok(roof.coverage.covered>0);
    assert.ok(d.indoorRooms[1].w>d.indoorRooms[0].w);B.assertDistinctLayout(d);
  }
});

test('Qwen 9B uses traditional blueprint authoring and Dory uses the staged path',async()=>{
  const Models=require('../retort/gameModels');
  assert.equal(Models.usesAuthoredTempleRoute('gpt-6-luna'),false);
  const source=fs.readFileSync(require.resolve('../retort/retortWithUserInput'),'utf8'),start=source.indexOf('async function generateDungeonBlueprint(');
  for(const model of ['qwen3.5-9b','dory2.0-4b']){
    const staged=model==='dory2.0-4b';
    assert.equal(Models.usesAuthoredTempleRoute(model),staged);
    let api=0,local=0;
    const context={DungeonGeneration:require('../retort/dungeonGeneration'),BlueprintDesign:require('../retort/blueprintDesign'),console:{info(){}},
      StoryPrompts:{isHolodek1:()=>false,isLocalPlay:()=>true},require:id=>id==='./gameModels'?{snapshot:()=>({id:model})}:id==='./holodekBlueprint'?{generate(){local++;return {indoorPlan:{rooms:[]}};}}:require('../retort/'+id.slice(2))};
    vm.runInNewContext(source.slice(start,source.indexOf('function buildDungeonFromBlueprint(',start)),context);
    await context.generateDungeonBlueprint({user(){},assistant:{generation(){api++;return {content:'{"indoorPlan":{"rooms":[]}}'};}}},'Temple interior.','',{indoor:true},64,[],{seed:model}, {architecture:'temple'});
    assert.equal(api,staged?0:1);
    assert.equal(local,staged?1:0);
    if(staged) assert.deepEqual(Models.resolveHybridModel(model,{component:'blueprint-spaces'}),{model,tier:null,component:'blueprint-spaces'});
  }
});

function fixture(seed = 'complex-a', modules = []) {
  const plan = { rooms: [
    { x: .41, y: .70, w: .18, h: .18, role: 'entrance' },
    { x: .05, y: .05, w: .34, h: .40, role: 'hall', roofStyle: 'coffered', clearance: 7 },
    { x: .56, y: .07, w: .25, h: .25, role: 'rotunda', roofStyle: 'domed', columnOrder: 'ionic' },
    { x: .54, y: .38, w: .22, h: .22, role: 'shrine' },
    { x: .10, y: .49, w: .24, h: .19, role: 'courtyard' },
    { x: .07, y: .78, w: .22, h: .15, role: 'crypt', roofStyle: 'barrel' }
  ], heightLevels: [0, .5, 1], modules, corridors: [
    { fromRoom: 0, toRoom: 4, style: 'H', width: 2 },
    { fromRoom: 4, toRoom: 1, style: 'V', width: 2 },
    { fromRoom: 1, toRoom: 2, style: 'H', width: 2 },
    { fromRoom: 2, toRoom: 3, style: 'V', width: 2 },
    { fromRoom: 3, toRoom: 0, style: 'V', width: 2 },
    { fromRoom: 0, toRoom: 5, style: 'H', width: 2 }
  ] };
  const d = { layout: { width: 64, height: 64 }, start: { x: 32, y: 48 }, cells: {}, tiles: {},
    generation: { seed }, classification: { indoor: true }, blueprint: { indoorPlan: plan } };
  const spec = { indoor: true, architecture: 'temple', source: { roomName: 'Ruined Temple Entrance',
    description: 'A Roman temple complex contains a grand columned hall, a domed rotunda, a shrine, a sky courtyard and burial corridors.' },
    exits: ['east', 'up'], wallStyleMaterial: 'marble' };
  B.build(d, plan, { floor: 0, ceil: 5 });
  return { d, spec, plan };
}

test('authored rooms, loops, elevations and roles survive the initial build without an extra stock spawn hall', () => {
  const { d, plan } = fixture();
  assert.equal(d.indoorRooms.length, plan.rooms.length);
  assert.equal(d.indoorLayout.source, 'llm-blueprint');
  assert.equal(d.indoorLayout.corridors.length, plan.corridors.length);
  assert.equal(d.indoorLayout.repairedLinks, 0);
  assert.equal(d.indoorLayout.disconnectedRooms, 0);
  assert.equal(d.indoorRooms[1].clearance, 7);
  assert.equal(d.indoorRooms[2].columnOrder, 'ionic');
  assert.deepEqual(d.indoorHeightLevels, [0, .5, 1, 0, .5, 1]);
});

test('indoor architecture decorates the blueprint instead of erasing its maze, doors or objects', () => {
  const { d, spec } = fixture();
  d.cells['35,48'].interactable = { id: 'sealed-chest' };
  const original = structuredClone(d.cells);
  const a = applySceneArchitecture(d, spec);
  assert.equal(a.mode, 'blueprint-decoration');
  assert.equal(a.preservedLayout, true);
  assert.equal(a.chambers.length, 6);
  for (const [key, c] of Object.entries(d.cells)) {
    assert.equal(c.tile, original[key].tile, key);
    assert.equal(c.floorHeight, original[key].floorHeight, key);
  }
  assert.deepEqual(d.cells['35,48'].interactable, { id: 'sealed-chest' });
  assert.equal(a.exteriorZones.length, 0, 'Do not classify every floor outside a template rectangle as outdoor');
  assert.equal(applySceneArchitecture(d, spec), a, 'Cached rooms are not redesigned');
});

test('hybrid complexes retain grounded grand ceilings, pediments, a dome, open court and all remaining routes', () => {
  const { d, spec } = fixture();
  applySceneArchitecture(d, spec);
  const before = reachable(makeNavigation(d), d.start);
  const floors = Object.fromEntries(Object.entries(d.cells).map(([key, c]) => [key, c.floorHeight]));
  const roof = applySceneRoofs(d, spec);
  assert.equal(roof.status, 'built');
  assert.ok(d.sceneStructures.some(p => p.shape === 'pediment'));
  assert.ok(d.sceneStructures.some(p => p.shape === 'dome_shell'));
  assert.ok(roof.bays.some(b => b.springHeight >= 7));
  for (const b of roof.bays) for (const key of b.supports) {
    assert.ok(d.cells[key].ceilHeight >= b.springHeight || b.supportCaps.includes(key), key);
  }
  const court = d.indoorRooms[4];
  for (let y = court.y; y < court.y + court.h; y++) for (let x = court.x; x < court.x + court.w; x++) assert.equal(d.cells[`${x},${y}`].roof, undefined);
  const nav = makeNavigation(d), after = reachable(nav, d.start);
  for (let i = 0; i < before.seen.length; i++) if (before.seen[i] && nav.passable[i]) assert.ok(after.seen[i]);
  for (const [key, c] of Object.entries(d.cells)) assert.equal(c.floorHeight, floors[key], key);
});

test('a full temple module fits inside a selected hall without replacing exterior chambers and includes its terrace and portico', () => {
  const { d, spec } = fixture('module-game', [{ type: 'temple', room: 1, ruined: true }]);
  const old = structuredClone(d.cells);
  const a = applySceneArchitecture(d, spec);
  const m = a.modules[0];
  assert.equal(m.status, 'built', JSON.stringify(m));
  for (const [key, c] of Object.entries(d.cells)) {
    const [x, y] = key.split(',').map(Number);
    if (x < m.x || y < m.y || x >= m.x + m.width || y >= m.y + m.height) {
      assert.equal(c.tile, old[key].tile); assert.equal(c.floorHeight, old[key].floorHeight);
    }
    if (old[key].tile === 'wall') assert.equal(c.tile, 'wall', 'No existing maze wall is erased');
  }
  assert.ok(Object.values(d.cells).some(c => c.architectureRole === 'sanctuary-step'));
  assert.ok(Object.values(d.cells).some(c => c.architectureRole === 'sanctuary-terrace'));
  applySceneRoofs(d, spec);
  assert.ok(d.sceneStructures.some(p => p.shape === 'pediment'));
});

test('an occupied or undersized module is rejected atomically while its blueprint survives', () => {
  for (const request of [{ type: 'temple', room: 0 }, { type: 'castle', room: 1 }]) {
    const { d, spec } = fixture('occupied', [request]);
    if (request.room === 1) d.cells['15,12'].interactable = { id: 'puzzle' };
    const original = structuredClone(d.cells);
    const a = applySceneArchitecture(d, spec);
    assert.equal(a.modules[0].status, 'rejected');
    for (const [key, c] of Object.entries(d.cells)) assert.equal(c.tile, original[key].tile);
    assert.deepEqual(d.cells['15,12'].interactable, original['15,12'].interactable);
  }
});

test('template sections can be combined without installing a whole building shell', () => {
  const { d, spec } = fixture('sections', [{ type: 'portico', room: 1, x: 0, y: 1, width: 5, height: 6, columnOrder: 'corinthian' },
    { type: 'vaulted_bay', room: 1, x: 1, y: 0, width: 5, height: 6, roofStyle: 'groin' },
    { type: 'courtyard', room: 1, x: 1, y: 1, width: 5, height: 5 }]);
  const old = structuredClone(d.cells);
  const a = applySceneArchitecture(d, spec);
  assert.ok(a.modules.every(m => m.section && m.status === 'built'), JSON.stringify(a.modules));
  for (const [key, c] of Object.entries(d.cells)) {
    assert.equal(c.tile, old[key].tile, 'No temple shell or fixed partition is imposed');
    assert.equal(c.floorHeight, old[key].floorHeight);
  }
  applySceneRoofs(d, spec);
  assert.ok(d.sceneStructures.some(p => p.shape === 'groin_vault_shell'));
  assert.ok(d.sceneStructures.some(p => p.shape === 'pediment'));
});

test('the required first-room portico varies between seeds even with an identical designer plan', () => {
  const locations = new Set();
  for (let i = 0; i < 8; i++) {
    const { d, spec } = fixture(`portico-${i}`);
    applySceneArchitecture(d, spec);
    const roof = applySceneRoofs(d, spec);
    const shrine = roof.bays.find(b => b.role === 'shrine');
    assert.ok(shrine, JSON.stringify(roof.rejected));
    assert.ok(d.sceneStructures.some(p => p.shape === 'pediment'));
    locations.add(`${shrine.x},${shrine.y}`);
  }
  assert.ok(locations.size > 1, 'Not a fixed portico at a fixed coordinate');
});

test('outdoor architecture builds only at blueprint-selected building sites, not over the landscape', () => {
  const d = { layout: { width: 96, height: 96 }, start: { x: 48, y: 72 }, cells: {}, tiles: {},
    classification: { indoor: false }, generation: { seed: 'outdoor-buildings' },
    blueprint: { buildings: [{ type: 'temple', x: .1, y: .1, w: .3, h: .3, ruined: true }] } };
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) d.cells[`${x},${y}`] = { tile: 'floor', floorHeight: 0, ceilHeight: 5 };
  const old = structuredClone(d.cells);
  const a = applySceneArchitecture(d, { indoor: false, source: { roomName: 'Tartarus Wastes' } });
  assert.equal(a.mode, 'landscape-decoration');
  assert.equal(a.modules[0].status, 'built');
  const site = a.modules[0];
  for (const [key, c] of Object.entries(d.cells)) {
    const [x, y] = key.split(',').map(Number);
    if (x < site.x || y < site.y || x >= site.x + site.width || y >= site.y + site.height) {
      assert.equal(c.tile, old[key].tile); assert.equal(c.floorHeight, old[key].floorHeight);
    }
  }
});

test('a planned wasteland watchtower has a tall supported shell, an accessible hall and unchanged surrounding terrain', () => {
  const d = { layout: { width: 96, height: 96 }, start: { x: 48, y: 72 }, cells: {}, tiles: {},
    classification: { indoor: false }, generation: { seed: 'watchtower' },
    blueprint: { buildings: [{ type: 'castle', variant: 'watchtower', x: .1, y: .1, w: .3, h: .3, ruined: true }] } };
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) d.cells[`${x},${y}`] = { tile: 'floor', floorHeight: 3, ceilHeight: 6 };
  const spec = { indoor: false, source: { roomName: 'Ash Wastes', description: 'A ruined watchtower overlooks the trails.' } };
  const a = applySceneArchitecture(d, spec);
  assert.equal(a.modules[0].status, 'built'); assert.equal(a.modules[0].variant, 'watchtower');
  const walls = Object.values(d.cells).filter(c => c.architectureRole === 'watchtower-shell');
  assert.ok(walls.length > 8 && walls.every(c => c.ceilHeight - c.floorHeight >= 10));
  const hall = a.zones.find(z => z.role === 'keep-hall'); assert.equal(hall.clearance, 10);
  const nav = makeNavigation(d), connected = reachable(nav, d.start);
  for (let i = 0; i < nav.passable.length; i++) if (nav.passable[i]) assert.ok(connected.seen[i]);
  const roof = applySceneRoofs(d, spec); assert.equal(roof.status, 'built');
  assert.ok(roof.bays.some(b => b.springHeight >= 13), 'The roof rises with the tower, not the surrounding courtyard');
  assert.equal(d.cells['80,80'].tile, 'floor'); assert.equal(d.cells['80,80'].floorHeight, 3);
});

test('partial corridor plans are honored and only their missing links are repaired', () => {
  const { d, plan } = fixture();
  const partial = { ...plan, corridors: plan.corridors.slice(0, 1) };
  B.build(d, partial, { floor: 0, ceil: 5 });
  assert.equal(d.indoorLayout.corridors[0].repaired, false);
  assert.ok(d.indoorLayout.repairedLinks > 0);
  assert.equal(d.indoorLayout.disconnectedRooms, 0);
});

test('overlapping raised spawn chambers get reachable repair ramps and a buildable physical puzzle',()=>{
  // Replay the 2026-10-11 second-room failure: a raised 6x6 chamber encloses the spawn.
  const rooms=[
    [22,44,19,16,'entrance',0,6],[18,25,25,19,'hall',.5,8],
    [6,12,16,16,'chapel',1.5,5],[44,12,16,16,'chapel',2.5,5],
    [9,44,9,9,'gallery',0,4],[44,44,9,9,'gallery',.5,4],
    [28,6,6,6,'sanctum',1.5,6],[28,47,6,6,'chamber',2.5,5]
  ];
  const roofs=['barrel','groin','pendentive','pendentive','ribbed','ribbed','domed','boarded'],orders=['doric','corinthian','ionic','ionic','doric','doric','corinthian','doric'];
  const plan={rooms:rooms.map(([x,y,w,h,role,floor,clearance],i)=>({x:(x+.01)/63,y:(y+.01)/63,w:(w+.01)/64,h:(h+.01)/64,role,floor,clearance,
    roofStyle:roofs[i],columnOrder:orders[i]})),
    corridors:[[0,1,3],[1,2,3],[1,3,3],[1,4,2],[1,5,2],[2,6,3],[4,7,2]].map(([fromRoom,toRoom,width])=>({fromRoom,toRoom,width}))};
  const d={geoKey:'0,-1,0',layout:{width:64,height:64},start:{x:32,y:48},cells:{},tiles:{},classification:{indoor:true},
    generation:{seed:'dungeon-v1:b50c23e4-b4e8-4834-b9a3-6c057b7c1ff2:0,-1,0'},blueprint:{indoorPlan:plan}};
  B.build(d,plan,{floor:0,ceil:6});
  assert.equal(d.indoorLayout.disconnectedRooms,0);assert.ok(d.indoorLayout.reachableCells>1500);
  assert.deepEqual(d.start,{x:32,y:48});assert.equal(d.cells['32,48'].floorHeight,2.5);
  for(const [i,r]of d.indoorRooms.entries())assert.equal(r.floor,rooms[i][5],'Authored room elevations remain in the plan');
  assert.equal(d.cells['8,14'].floorHeight,1.5,'Distant chapel floor survives');
  assert.equal(d.cells['57,14'].floorHeight,2.5,'Distant second chapel floor survives');
  const connected=reachable(makeNavigation(d),d.start);
  for(const r of d.indoorRooms)assert.ok(connected.seen[(r.y+Math.floor(r.h/2))*64+r.x+Math.floor(r.w/2)]);
  const spec={indoor:true,architecture:'basilica',source:{roomName:'Basilica of Echoes',description:'A stone basilica with pendentive vaults.'},
    exits:['north','up'],wallStyleMaterial:'brick'};
  assert.equal(applySceneArchitecture(d,spec).status,'built');
  assert.equal(applySceneRoofs(d,spec).status,'built');
  assert.ok(reachable(makeNavigation(d),d.start).count>1000,'Architecture and roofs preserve the restored connecting ramps');
  const built=Puzzles.install(d,{puzzleMechanism:Puzzles.fallback('overlapping-spawn','Hall of Echoes')});
  assert.equal(built.valid,true);assert.equal(Puzzles.verify(d).valid,true);
});

test('fallback complexes remain seeded, varied and safe, including malformed module lists', () => {
  const { d, spec } = fixture();
  const a = structuredClone(d), b = structuredClone(d);
  B.build(a, {}, { ceil: 5 }); B.build(b, {}, { ceil: 5 });
  assert.deepEqual(a.cells, b.cells);
  b.generation.seed = 'different-game'; B.build(b, {}, { ceil: 5 });
  assert.notDeepEqual(a.cells, b.cells);
  d.blueprint.indoorPlan.modules = {};
  assert.equal(applySceneArchitecture(d, spec).mode, 'blueprint-decoration');
});

test('outdoor landforms are designed into the initial heightfield while seeded relief and spawn safety remain', () => {
  const base = T.plan({ indoor: false, generation: { seed: 'wastes' } });
  const old = structuredClone(base);
  const designed = T.design(base, { landforms: [{ kind: 'cliff', x: .8, y: .3, radiusX: .1, radiusY: .2, rise: 60, angle: 30 },
    { kind: 'canyon', x: .2, y: .4, radiusX: .09, radiusY: .3, rise: 35 }] });
  assert.deepEqual(base, old);
  assert.equal(designed.features.length, base.features.length + 2);
  assert.equal(designed.design.authored, 2);
  assert.ok(designed.features.at(-1).rise < 0);
  assert.equal(T.heightAt(designed, designed.spawn.x, designed.spawn.y), 0);
  const peak = designed.features.at(-2);
  assert.ok(T.heightAt(designed, peak.x, peak.y) > T.heightAt(base, peak.x, peak.y) + 50);
  assert.equal(T.design(base, {}), base, 'Omitted design leaves existing fallback intact');
});

test('the production blueprint prompt receives prose, scenery, modules, outdoor tools and a complete response budget', async () => {
  const source = fs.readFileSync(require.resolve('../retort/retortWithUserInput'), 'utf8');
  const start = source.indexOf('async function generateDungeonBlueprint(');
  const context = { DungeonGeneration: require('../retort/dungeonGeneration'), BlueprintDesign: require('../retort/blueprintDesign'), console: { info() {} } };
  vm.runInNewContext(source.slice(start, source.indexOf('function buildDungeonFromBlueprint(', start)), context);
  for (const indoor of [true, false]) {
    let prompt, tokens;
    const $ = { user(parts, ...values) { prompt = parts.map((p, i) => p + (values[i] ?? '')).join(''); },
      assistant: { generation(options) { tokens = options.maxTokens; return { content: '{"indoorPlan":{"rooms":[]}}' }; } } };
    await context.generateDungeonBlueprint($, 'Crimson vaulted rooms overlook a broken canyon.', '', { indoor }, 64, [], { seed: 'campaign-seed' },
      { architecture: 'temple', exits: ['east'], landmarks: [{ type: 'obelisk', count: 2 }] });
    assert.ok(prompt.includes('Crimson vaulted rooms overlook a broken canyon.'));
    assert.ok(prompt.includes('master mason') && prompt.includes('load path') && prompt.includes('arrival sequence'));
    assert.ok(prompt.includes('not a reason to erase its chambers or corridors'));
    for (const word of ['rotunda', 'coffered', 'temple', 'corridors', 'landforms', 'thorn', 'obelisk', 'heightLevels', 'modules', 'mesa', 'butte', 'hoodoo', 'caldera', 'watchtower']) assert.ok(prompt.includes(word), word);
    assert.equal(tokens, indoor ? 6144 : 4096);
    const schema = prompt.slice(prompt.indexOf('Schema for THIS room only'), prompt.indexOf('Rules:'));
    if (indoor) assert.ok(schema.includes('indoorPlan') && !schema.includes('landforms'));
    else {
      assert.ok(schema.includes('landforms') && !schema.includes('indoorPlan') && !schema.includes('roomCount'));
      assert.ok(schema.includes('widthTiles'));
      assert.ok(prompt.includes('(0.5, 0.75)'));
    }
  }
});

// Exact accepted Qwen hybrid blueprint from run 156cc5e0-894c-4b37-a630-73d85e7351c8, at the Ruined Temple Entrance.
test('the logged twelve-room hybrid blueprint is packed into distinct connected temple chambers before publication',()=>{
  const plan={
  "roomCount": 12,
  "rooms": [
    {
      "clearance": 3.5,
      "columnOrder": "corinthian",
      "floor": 0.08,
      "h": 0.7,
      "role": "entrance",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.6,
      "x": 0.5,
      "y": 0.75
    },
    {
      "clearance": 3.5,
      "columnOrder": "corinthian",
      "floor": 0.1,
      "h": 0.7,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.6,
      "x": 0.5,
      "y": 0.75
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.11,
      "h": 0.68,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.6,
      "x": 0.5,
      "y": 0.77
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.12,
      "h": 0.67,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.6,
      "x": 0.53,
      "y": 0.75
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.13,
      "h": 0.66,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.6,
      "x": 0.54,
      "y": 0.77
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.09,
      "h": 0.72,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.58,
      "x": 0.46,
      "y": 0.73
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.07,
      "h": 0.75,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.56,
      "x": 0.47,
      "y": 0.73
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.08,
      "h": 0.74,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.57,
      "x": 0.48,
      "y": 0.73
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.08,
      "h": 0.73,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.58,
      "x": 0.49,
      "y": 0.73
    },
    {
      "clearance": 3.8,
      "columnOrder": "corinthian",
      "floor": 0.09,
      "h": 0.72,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.59,
      "x": 0.51,
      "y": 0.73
    },
    {
      "clearance": 3.5,
      "columnOrder": "corinthian",
      "floor": 0.1,
      "h": 0.71,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.6,
      "x": 0.5,
      "y": 0.75
    },
    {
      "clearance": 3.5,
      "columnOrder": "corinthian",
      "floor": 0.11,
      "h": 0.7,
      "role": "hall",
      "roofStyle": "coffered",
      "shape": "round",
      "w": 0.61,
      "x": 0.5,
      "y": 0.77
    }
  ],
  "corridors": [
    {
      "fromRoom": 10,
      "ramp": false,
      "style": "L",
      "toRoom": 11,
      "width": 2
    },
    {
      "fromRoom": 9,
      "ramp": true,
      "style": "L",
      "toRoom": 10,
      "width": 2
    },
    {
      "fromRoom": 8,
      "ramp": true,
      "style": "L",
      "toRoom": 9,
      "width": 2
    },
    {
      "fromRoom": 7,
      "ramp": true,
      "style": "L",
      "toRoom": 8,
      "width": 2
    },
    {
      "fromRoom": 6,
      "ramp": true,
      "style": "L",
      "toRoom": 7,
      "width": 2
    },
    {
      "fromRoom": 5,
      "ramp": true,
      "style": "L",
      "toRoom": 6,
      "width": 2
    },
    {
      "fromRoom": 11,
      "ramp": false,
      "style": "L",
      "toRoom": 1,
      "width": 2
    },
    {
      "fromRoom": 1,
      "ramp": false,
      "style": "L",
      "toRoom": 2,
      "width": 2
    },
    {
      "fromRoom": 2,
      "ramp": false,
      "style": "L",
      "toRoom": 3,
      "width": 2
    },
    {
      "fromRoom": 3,
      "ramp": false,
      "style": "L",
      "toRoom": 4,
      "width": 2
    },
    {
      "fromRoom": 4,
      "ramp": false,
      "style": "L",
      "toRoom": 5,
      "width": 2
    },
    {
      "fromRoom": 10,
      "ramp": false,
      "style": "L",
      "toRoom": 11,
      "width": 2
    }
  ],
  "modules": [
    {
      "height": 10,
      "roofStyle": "stone",
      "room": 4,
      "type": "courtyard",
      "width": 3,
      "x": 0.48,
      "y": 0.77
    },
    {
      "height": 8,
      "roofStyle": "barrel",
      "room": 5,
      "type": "catacomb",
      "width": 3,
      "x": 0.48,
      "y": 0.32
    },
    {
      "height": 10,
      "roofStyle": "stone",
      "room": 6,
      "type": "catacomb",
      "width": 3,
      "x": 0.48,
      "y": 0.8142857142857142
    }
  ],
  "heightLevels": [
    0.08,
    0.1,
    0.11,
    0.12,
    0.13,
    0.09,
    0.07
  ]
};
  const level=require('../retort/levelSpec');
  const spec={indoor:true,biome:'temple',source:{roomName:'Ruined Temple Entrance',description:'A vaulted temple with stone pillars.'},exits:['north','east']};
  const art={...level.deriveLevelSpecFromText({description:'A natural cave with rough rock walls.'}),architecture:'cave'};
  level.applyLevelSpecToScene(spec,art);
  assert.equal(spec.architecture,'temple');assert.equal(spec.level.ceiling.kind,'vault');
  const dungeon={layout:{width:64,height:64},start:{x:32,y:48},cells:{},tiles:{},generation:{seed:"dungeon-v1:156cc5e0-894c-4b37-a630-73d85e7351c8:0,0,0"},classification:{indoor:true,biome:'temple'},sceneSpec:spec,blueprint:{indoorPlan:plan}};
  B.build(dungeon,{...plan,strictDistinctRooms:true},{floor:.08,ceil:3,architecture:spec.architecture});
  assert.equal(dungeon.indoorRooms.length,12);assert.equal(dungeon.indoorLayout.repacked,true);
  assert.equal(dungeon.indoorLayout.disconnectedRooms,0);
  assert.ok(dungeon.indoorLayout.corridors.every(c=>c.from.x!==c.to.x||c.from.y!==c.to.y));
  assert.equal(B.assertDistinctLayout(dungeon),true);
  applySceneArchitecture(dungeon,spec);applySceneRoofs(dungeon,spec);
  assert.equal(B.assertDistinctLayout(dungeon),true);
  Object.assign(dungeon.indoorRooms[1],dungeon.indoorRooms[0]);
  assert.throws(()=>B.assertDistinctLayout(dungeon),/overlapping or duplicate/);
});

// Exact accepted 8:54 AM Qwen hybrid plan; the server had eleven 11x11 rooms,
// three failed temple modules, and zero covered floor cells.
test('the latest collapsed-roof temple builds all authored modules in distinct fit-aware chambers',()=>{
  const plan={
  "strictDistinctRooms": true,
  "roomCount": 11,
  "rooms": [
    {
      "clearance": 3,
      "columnOrder": "doric",
      "floor": 3,
      "h": 0.8,
      "role": "entrance",
      "roofStyle": "groin",
      "shape": "hall",
      "w": 0.8,
      "x": 0.43,
      "y": 0.25
    },
    {
      "clearance": 8,
      "columnOrder": "corinthian",
      "floor": 3,
      "h": 0.8,
      "role": "chamber",
      "roofStyle": "coffered",
      "shape": "hall",
      "w": 0.8,
      "x": 0.2,
      "y": 0.1
    },
    {
      "clearance": 7,
      "columnOrder": "doric",
      "floor": 3,
      "h": 0.8,
      "role": "hall",
      "roofStyle": "groin",
      "shape": "hall",
      "w": 0.8,
      "x": 0.55,
      "y": 0.35
    },
    {
      "clearance": 6,
      "columnOrder": "ionic",
      "floor": 2,
      "h": 0.8,
      "role": "chamber",
      "roofStyle": "ribbed",
      "shape": "hall",
      "w": 0.8,
      "x": 0.3,
      "y": 0.45
    },
    {
      "clearance": 5,
      "columnOrder": "doric",
      "floor": 3,
      "h": 0.8,
      "role": "hall",
      "roofStyle": "barrel",
      "shape": "hall",
      "w": 0.8,
      "x": 0.65,
      "y": 0.5
    },
    {
      "clearance": 7,
      "columnOrder": "corinthian",
      "floor": 3,
      "h": 0.8,
      "role": "chamber",
      "roofStyle": "coffered",
      "shape": "hall",
      "w": 0.8,
      "x": 0.15,
      "y": 0.6
    },
    {
      "clearance": 6,
      "columnOrder": "ionic",
      "floor": 2,
      "h": 0.8,
      "role": "chamber",
      "roofStyle": "ribbed",
      "shape": "hall",
      "w": 0.8,
      "x": 0.35,
      "y": 0.7
    },
    {
      "clearance": 5,
      "columnOrder": "doric",
      "floor": 3,
      "h": 0.8,
      "role": "hall",
      "roofStyle": "barrel",
      "shape": "hall",
      "w": 0.8,
      "x": 0.05,
      "y": 0.8
    },
    {
      "clearance": 7,
      "columnOrder": "corinthian",
      "floor": 3,
      "h": 0.8,
      "role": "chamber",
      "roofStyle": "coffered",
      "shape": "hall",
      "w": 0.8,
      "x": 0.7,
      "y": 0.2
    },
    {
      "clearance": 6,
      "columnOrder": "ionic",
      "floor": 2,
      "h": 0.8,
      "role": "chamber",
      "roofStyle": "ribbed",
      "shape": "hall",
      "w": 0.8,
      "x": 0.85,
      "y": 0.4
    },
    {
      "clearance": 5,
      "columnOrder": "doric",
      "floor": 3,
      "h": 0.8,
      "role": "hall",
      "roofStyle": "barrel",
      "shape": "hall",
      "w": 0.8,
      "x": 0.9,
      "y": 0.65
    }
  ],
  "corridors": [
    {
      "fromRoom": 0,
      "ramp": false,
      "style": "L",
      "toRoom": 3,
      "width": 3
    },
    {
      "fromRoom": 3,
      "ramp": false,
      "style": "L",
      "toRoom": 1,
      "width": 3
    },
    {
      "fromRoom": 1,
      "ramp": false,
      "style": "L",
      "toRoom": 6,
      "width": 3
    },
    {
      "fromRoom": 6,
      "ramp": true,
      "style": "L",
      "toRoom": 4,
      "width": 3
    },
    {
      "fromRoom": 4,
      "ramp": false,
      "style": "L",
      "toRoom": 7,
      "width": 3
    },
    {
      "fromRoom": 7,
      "ramp": false,
      "style": "L",
      "toRoom": 9,
      "width": 3
    },
    {
      "fromRoom": 0,
      "ramp": false,
      "style": "L",
      "toRoom": 2,
      "width": 3
    },
    {
      "fromRoom": 2,
      "ramp": false,
      "style": "L",
      "toRoom": 8,
      "width": 3
    },
    {
      "fromRoom": 8,
      "ramp": false,
      "style": "L",
      "toRoom": 9,
      "width": 3
    },
    {
      "fromRoom": 9,
      "ramp": false,
      "style": "L",
      "toRoom": 5,
      "width": 3
    }
  ],
  "modules": [
    {
      "height": 9,
      "roofStyle": "groin",
      "room": 0,
      "type": "temple",
      "width": 3,
      "x": 0.1,
      "y": 0.1
    },
    {
      "height": 8,
      "roofStyle": "coffered",
      "room": 1,
      "type": "temple",
      "width": 3,
      "x": 0.1,
      "y": 0.3
    },
    {
      "height": 9,
      "roofStyle": "ribbed",
      "room": 2,
      "type": "temple",
      "width": 3,
      "x": 0.3,
      "y": 0.55
    }
  ],
  "heightLevels": [
    3,
    2
  ]
};
  const spec={indoor:true,biome:'temple',architecture:'temple',source:{roomName:'Ruined Temple Entrance',description:"The observer stands within a vast, high-ceilinged sanctuary of polished granite and obsidian stone, the air thick with the scent of ancient ash and ozone from unseen magics. Pale columns rise upward from rough, uneven floors of cracked mortar and dust, supporting a heavy, collapsed roof structure of iron-like metal and weathered wood that has slumped from their supports in silent protest. The walls themselves, a tapestry of weathered limestone and black ash-crusted rock, bear grooves that might once have been carved with symbols but instead now serve to channel invisible dark winds. Outside the open doorway that frames this enclosed space, nothing exists but a haze of gray and ochre rolling dunes under a bruised yellow sky; the only external presence beyond the threshold is the roaring, unbidden wind sweeping up the endless sands of Tartarus."},exits:['north','east','down']};
  const d={layout:{width:64,height:64},start:{x:32,y:48},cells:{},tiles:{},generation:{seed:"dungeon-v1:9390ccfa-6474-44d9-976f-21f510dd16ad:0,0,0"},classification:{indoor:true,biome:'temple'},sceneSpec:spec,blueprint:{indoorPlan:plan}};
  B.build(d,plan,{floor:3,ceil:3,architecture:'temple'});
  assert.equal(d.indoorRooms.length,11);
  assert.ok(new Set(d.indoorRooms.map(r=>r.w+'x'+r.h)).size>1);
  assert.ok(d.indoorRooms.slice(0,3).every(r=>r.w>=21&&r.h>=25));
  assert.ok(Object.values(d.cells).some(c=>c.architectureModuleReserved));
  const architecture=applySceneArchitecture(d,spec);
  assert.equal(architecture.modules.length,3);
  assert.ok(architecture.modules.every(m=>m.status==='built'),JSON.stringify(architecture.modules));
  const roof=applySceneRoofs(d,spec);
  assert.ok(roof.coverage.covered>1000);assert.ok(roof.coverage.ratio>=.75,JSON.stringify(roof.coverage));
  assert.ok(roof.coverage.openZones.some(z=>z.role==='ruined-opening'));
  const roofs=require('../retort/indoorRoofPlan');roofs.assertRoofCoverage(d,spec);B.assertDistinctLayout(d);
  for(const cell of Object.values(d.cells))delete cell.roof;
  assert.throws(()=>roofs.assertRoofCoverage(d,spec),/no ceiling-covered floor/);
});
