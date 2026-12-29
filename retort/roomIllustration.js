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
const builtKinds = { statue: 'statue', column: 'pillar', broken_column: 'rubble', arch: 'arch', slab: 'table',
  table: 'table', pool: 'pool', obelisk: 'obelisk', crystal: 'crystal', cluster: 'crystal', tree: 'tree',
  stalagmite: 'stalactite', mound: 'rubble', pile: 'rubble', barrel: 'barrel', banner: 'banner',
  bookshelf: 'bookshelf', brazier: 'brazier', bowl: 'brazier', grave: 'grave',
  furnace:'forge',g_bench:'table',g_airlock_frame:'door',g_console:'machine_console',
  g_neon_sign:'screen_panel',g_bulkhead_panel:'wall',g_shutter_front:'door' };
const artPigments = { vermilion: '#994c43', lapis: '#536eac', verdigris: '#6f9a83', ochre: '#b58d4b' };
const pigment = (value, fallback) => hexColor.test(value) ? value : fallback;
const mix = (a, b, t) => '#' + [1,3,5].map(i => Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('');
const luminance = c => .299*parseInt(c.slice(1,3),16)+.587*parseInt(c.slice(3,5),16)+.114*parseInt(c.slice(5,7),16);

// Terrain uses the existing 3D heightfield recipe and the described climate. Its
// names are geometry profiles, not scenery we invent for the painting.
function terrainVisuals(target, spec, terrain, buildings, features) {
  const description=target.description||'',biome=target.biome||spec.biome||'wasteland';
  const physical=description.split(/(?<=[.!?])\s+/).slice(0,2).join(' ');
  const weatherText=physical+' '+String(spec.level?.atmosphere?.particles||'');
  const profile=terrain?.profile||'wasteland';
  const namedLandforms=[['mesa',/\bmesas?\b/i],['butte',/\bbuttes?\b/i],['canyon',/canyon|ravine|gorge/i],
    ['thermal_basin',/thermal|geyser|hot spring/i],['caldera',/caldera|volcano|crater/i],['cliff',/\bcliffs?\b/i],
    ['mountain',/mountain|crag/i],['ridge',/ridge|hill/i],['terraces',/terraces?/i]]
    .filter(([,re])=>re.test(description)).map(([kind])=>kind);
  const landforms=[...new Set([...namedLandforms,...(terrain?.features||[]).map(f=>f.kind).filter(k=>!['basin','hill'].includes(k))])].slice(0,6);
  const city=profile==='urban'||biome==='city'||/\b(city_street|village)\b/.test(spec.architecture||'')||
    /\b(street|marketplace|city square|harbor|harbour|village|town)\b/i.test(description);
  const court=sceneCamera({...target,description})?.view==='courtyard'||/\b(open.air|roofless|courtyard|cloister court|plaza courtyard)\b/i.test(description);
  return {profile,landforms,city,court,buildings:[...new Set(buildings||[])].slice(0,6),
    forest:profile==='forest'||profile==='garden'||/\b(forest|woodland|grove|trees?|orchard)\b/i.test(description)||features.some(f=>f.kind==='tree'),
    fertile:/\b(grass|meadow|oasis|reeds|garden|moss|orchard)\b/i.test(description)||['garden','wetland','forest'].includes(profile),
    sand:/\b(dunes?|sand sea|sandy desert|sand drift)\b/i.test(description)||biome==='desert',
    water:/\b(river|stream|lake|oasis|pool|waterfall|canal|sea|coast|wetland|marsh)\b/i.test(physical)||profile==='wetland'||features.some(f=>f.kind==='pool'),
    river:/\b(river|stream|canal)\b/i.test(physical),lava:/\b(lava|magma|molten rock)\b/i.test(physical),
    channel:/\b(?:channels?|grooves?|runnels?)\b/i.test(physical),
    terraced:/\bterraces?\b/i.test(physical)||landforms.includes('terraces'),
    crystals:/\bcrystals?\b/i.test(physical)||features.some(f=>f.kind==='crystal'),
    colonnade:/\b(?:colonnades?|columns?|pillars?)\b/i.test(physical),
    graveyard:/\b(?:graveyard|cemetery|gravestones?|headstones?|tombstones?|burial ground|graves)\b/i.test(physical)||features.some(f=>f.kind==='grave'),
    road:/\b(road|path|trail|track|street|causeway|bridge)\b/i.test(description)||city,
    weather:/sandstorm|sand storm|dust storm|ash storm/i.test(weatherText)?'sandstorm':/steam|smoke|volcanic plume/i.test(weatherText)?'smoke':
      /mist|fog|haze/i.test(weatherText)?'mist':/cloud|storm/i.test(weatherText)?'cloud':null,
    sun:/\b(sun|sunset|sunrise)\b/i.test(physical),moon:/\bmoon\b/i.test(physical)};
}
// Capture only installed, static scenery. No puzzle solution, actor, inventory, or transient action state.
function builtVisuals(dungeon) {
  if (!dungeon?.sceneSpec || !dungeon.cells || !dungeon.layout) return null;
  const spec = dungeon.sceneSpec, level = spec.level || {}, roof = dungeon.sceneRoof || {};
  const features = [], byTile = new Set();
  for (const row of dungeon.sceneLandmarks || []) {
    const tile = dungeon.tiles?.[row.tile]?.spriteSpec;
    const label = row.label || row.type || '';
    const kind = /statue|effigy|colossus/i.test(label) || tile?.voxelShape === 'statue' ? 'statue' :
      /altar|shrine/i.test(label) ? 'altar' : /tomb|sarcophag/i.test(label) ? 'sarcophagus' :
      /grave/i.test(label) ? 'grave' : /mosaic/i.test(label) ? 'mosaic' :
      /brazier|fire bowl|lamp/i.test(label) ? 'brazier' : /bookshelf|bookcase/i.test(label) ? 'bookshelf' :
      builtKinds[tile?.voxelShape] || builtKinds[row.type];
    if (!kind || !Art.allKinds.includes(kind) && !Grammar.isLibraryKind(kind) || byTile.has(row.tile)) continue;
    byTile.add(row.tile);
    features.push({ id: 'feature_' + features.length, kind, label: String(label).slice(0,100),
      color: pigment(tile?.palette?.primary, null) });
  }
  const ornaments = (dungeon.surfaceArt || []).filter(a => ['fresco','mosaic','relief','inscription'].includes(a.kind) &&
    ['wall','floor'].includes(a.surface) && a.key && !a.puzzleClue && !/diagram|instruction plaque/i.test(a.label || '')).slice(0,8).map(a => ({
      kind:a.kind,surface:a.surface,pigment:artPigments[a.pigments]||null,placement:a.placementRole||null
    }));
  const modules = (dungeon.sceneArchitecture?.modules || []).filter(m => m.status === 'built').map(m => m.type);
  const rooms = dungeon.indoorRooms || [], anchors = dungeon.spatialAnchors;
  const focalRoom = rooms[anchors?.destinationIndex] || rooms[0];
  const hasThreshold = !!anchors?.threshold && anchors.destinationIndex !== anchors.entranceIndex;
  const description = spec.source?.description || '';
  const use = /\b(warehouse|workshop|forge|library|archive|tavern|inn|market|registry|study|granary|dwelling|service|bulkhead|conduit)\b/i.exec(description)?.[1] || '';
  const genre = dungeon.genreKit?.genre || 'fantasy';
  const metal = level.wall?.material==='metal'||spec.wallStyleMaterial==='metal'||spec.architecture==='ship'||['sci-fi','cyberpunk'].includes(genre);
  const windows = /\b(?:window|windows|oculus|clerestory|skylight)\b/i.test(description);
  const channel = /\b(?:channel|groove|runnel|drain)\b/i.test(description);
  const lightShaft = /(?:shaft|ray|slant|beam)[^.!?]{0,20}light|light[^.!?]{0,20}(?:shaft|ray|slant|beam)/i.test(description);
  let supports=0,hasDoor=false;
  if(dungeon.classification?.indoor===true||spec.indoor===true)for(const key in dungeon.cells){
    const cell=dungeon.cells[key];
    if(cell.tile==='pillar'||cell.architectureRole==='roof-support')supports++;
    if(cell.tile==='door'&&cell.door)hasDoor=true;
    if(supports>=6&&hasDoor)break;
  }
  const columnIntent = (spec.landmarks||[]).some(l=>l.placement==='rows'&&l.prim?.shape==='column');
  const columns = dungeon.approachColonnade?.pairCount || (columnIntent && supports >= 4 ? Math.min(3,Math.floor(supports/2)) : 0);
  const covered = Number(roof.coveredCells) || 0;
  const indoor = dungeon.classification?.indoor ?? spec.indoor;
  const natural = /^(?:cave|cavern|ice_cave|mine)$/.test(spec.architecture || spec.biome || '');
  const stone = pigment(level.wall?.color || spec.palette?.primary, '#71685a');
  const terrain=terrainVisuals({name:spec.source?.roomName,description,indoor,biome:dungeon.classification?.biome},spec,dungeon.outdoorTerrain,
    (dungeon.sceneExteriors?.buildings||[]).map(b=>b.family).filter(Boolean),features);
  return { terrain, genre, metal, use, sky:pigment(dungeon.classification?.skyTop || spec.palette?.sky,'#b39d6c'), roofed: indoor === true && covered > 0, natural, architecture: spec.architecture || spec.biome || 'room',
    roofStyle: focalRoom?.roofStyle || roof.style || level.ceiling?.kind || 'stone',
    roomShape: focalRoom?.shape || level.shape || 'hall', columns, modules: [...new Set(modules)], hasThreshold, windows, channel, hasDoor, lightShaft,
    ...(anchors?.mainRoute?{authoredRoute:{rooms:anchors.mainRoute.map(i=>rooms[i]?.role),revealKind:anchors.reveal?.kind,
      revealRoom:rooms[anchors.reveal?.roomIndex]?.role||'passage',focalRoom:focalRoom?.role,viewFrom:anchors.reveal?.point,
      viewToward:anchors.reveal?.featurePoint||anchors.reveal?.target,focalFeature:anchors.focalFeature}}:{}),
    stone, ground: pigment(level.floor?.color || spec.palette?.floorPrimary, '#51463c'),
    highlight: pigment(spec.palette?.highlight, '#b9b2a3'), light: pigment(spec.lighting?.color, '#d4b68b'),
    lightSource: spec.lighting?.primary || 'none', floorTreatment: level.floorTreat || '',
    features: features.slice(0,12), ornaments,
    ruined: !!dungeon.sceneArchitecture?.ruined || features.some(f => f.kind === 'rubble'),
    breach: (roof.coverage?.openCells || 0) > 0 || /hole|breach|collapsed section|shaft of sunlight|broken roof|roof[^.!?]{0,35}(?:break|gap|crack|collapsed)|(?:break|gap|crack)[^.!?]{0,35}roof/i.test(description)
  };
}

// Geometry, music and artwork may be authored in parallel by website helpers.
// Compile the same architectural direction from the already committed description
// when the finished grid is not yet available.
function plannedVisuals(room, target) {
  const text = target.description, classification = room.classification || {};
  const roofed=target.indoor===true&&sceneCamera(target)?.view!=='courtyard';
  const spec = room.sceneSpec || {}, palette = spec.palette || room.visualStyle?.palette || {};
  const genre=require('../assets/genreKits').resolve(room,require('./settingLayer').current()).genre;
  const metal=spec.architecture==='ship'||['sci-fi','cyberpunk'].includes(genre)||/pressure.sealed|bulkhead|alloy|airlock|metal decking/i.test(text);
  const use=/\b(warehouse|workshop|forge|library|archive|tavern|inn|market|registry|study|granary|dwelling|service|bulkhead|conduit)\b/i.exec(text)?.[1]||'';
  const natural = /^(?:cave|cavern|ice_cave|mine)$/.test(target.biome || '');
  const roofStyle = /\b(?:domed?|rotunda|cupola)\b/i.test(text) ? 'domed' :
    /\bcoffered\b/i.test(text) ? 'coffered' : /\b(?:timber|wooden beams|hammerbeam|boarded)\b/i.test(text) ? 'timber' :
    /\b(?:ribbed|groin|fan) vault\b/i.test(text) ? 'ribbed' : natural?'rock':'barrel';
  const features=[];
  for(const [kind,pattern] of [['arch',/\b(?:archway|arch|arched threshold|portico)\b/i],['altar',/\baltar\b/i],
    ['sarcophagus',/\b(?:tomb|sarcophagus)\b/i],['pool',/\bpool\b/i],['brazier',/\bbrazier\b/i],
    ['bookshelf',/\b(?:bookcase|bookshelf|shelves of books)\b/i],['crystal',/\bcrystals?\b/i]])
    if(pattern.test(text))features.push({id:'feature_'+features.length,kind,label:kind,color:null});
  const modules=[...[/\bportico\b/i.test(text)?'portico':null,/\bcolonnade\b/i.test(text)?'colonnade':null,
    roofStyle==='domed'?'rotunda':null].filter(Boolean)];
  const ornaments=/\b(?:frieze|molding|cornice|relief|fresco|mosaic)\b/i.test(text)?[{kind:'relief',surface:'wall',pigment:null}]:[];
  const terrainPlan=roofed?null:require('./outdoorTerrain').plan({...spec,indoor:false,biome:target.biome,source:{roomName:target.name,description:text},
    generation:{seed:room.generation?.seed||target.geoKey+':portrait'}},64,64);
  const terrain=terrainVisuals(target,spec,terrainPlan,[],features);
  return { terrain,genre,metal,use,sky:pigment(classification.skyTop||palette.sky,'#b39d6c'),roofed,natural,architecture:spec.architecture||target.biome||'room',roofStyle,roomShape:roofStyle==='domed'?'round':'hall',
    columns:/\b(?:columns?|pillars?|colonnade)\b/i.test(text)?2:0,modules,
    hasThreshold:/\b(?:archway|threshold|doorway|inner passage|sanctum)\b/i.test(text)||Object.keys(room.exits||{}).length>0,
    hasDoor:/\bdoors?\b/i.test(text),windows:/\b(?:windows?|oculus|clerestory|skylight)\b/i.test(text),
    channel:/\b(?:channel|groove|runnel|drain)\b/i.test(text),lightShaft:/\b(?:shaft|ray|slant|beam)[^.!?]{0,20}light/i.test(text),
    stone:pigment(spec.level?.wall?.color||palette.primary||classification.wallColor,'#71685a'),
    ground:pigment(spec.level?.floor?.color||palette.floorPrimary||classification.floorColor,'#51463c'),
    highlight:pigment(palette.highlight,'#b9b2a3'),light:pigment(spec.lighting?.color,'#d4b68b'),lightSource:spec.lighting?.primary||'none',
    floorTreatment:spec.level?.floorTreat||(/tile|flagstone|paving/i.test(text)?'tiles':'stone'),features,ornaments,
    ruined:/ruin|broken|crumbl|rubble/i.test(text),breach:/hole|breach|collapsed section|broken roof/i.test(text) };
}
function interiorCameras(scene) {
  if (scene.natural) return ['cavern_vista', 'cavern_passage'];
  if (scene.metal) return ['industrial_axis','workroom_corner','deep_room','intimate_hall'];
  if (scene.columns || scene.modules.includes('colonnade')) return ['axial_nave', 'oblique_nave', 'sanctum_close',
    ...(/dome|pendentive|squinch/.test(scene.roofStyle)||scene.modules.includes('rotunda')?['rotunda']:[])];
  if (scene.roomShape === 'round' || scene.modules.includes('rotunda') || /dome|pendentive|squinch/.test(scene.roofStyle))
    return ['rotunda', 'sanctum_close', 'corner_chamber'];
  if (/library|archive|tavern|workshop|forge|market|warehouse|registry|granary|ship|inn|study|dwelling/i.test(scene.architecture+' '+scene.use))
    return ['workroom_corner','deep_room','intimate_hall'];
  if (/crypt|dungeon/i.test(scene.architecture)) return ['crypt_passage','vaulted_hall','corner_chamber'];
  return ['vaulted_hall', 'corner_chamber', 'sanctum_close'];
}
function interiorFocus(scene) {
  const choices = [{ id: 'architecture', kind: 'architecture', label: 'overall room volume and roof' }];
  if(scene.hasThreshold||scene.features.some(f=>f.kind==='arch'))choices.push({id:'threshold',kind:'arch',label:'main architectural approach and threshold'});
  if(scene.natural)choices.push({id:'cavern_depth',kind:'architecture',label:'geological scale and receding rocky passage'});
  return choices;
}
const prominentFire = target => /wall of fire|towering flames|firestorm|inferno|conflagration|flames? (?:climb|rise|roar|surge)|blazing fissure/i.test(target.description||'');

// Portrait palettes are color harmonies with assigned material roles. Existing
// catalog pigments are reused alongside combinations for different climates,
// times of day and genres. Artists may also supply their own six pigments.
const portraitPalette=(sky,stone,ground,shadow,light,accent,foliage)=>({sky,stone,ground,shadow,light,accent,foliage});
const portraitPalettes={
  lapis_gold:portraitPalette('#7c9ad5',Catalog.PALETTES.royal_lapis[0],'#79628e','#141a33','#f5e6b0','#e5c060','#577e8a'),
  amethyst_twilight:portraitPalette('#a38bc7','#7664a6','#605687','#211536','#e4ccff','#64d4d1','#486d79'),
  cobalt_moon:portraitPalette('#465c9a','#688ab5','#354b79','#121b3a','#c8e5ff','#b195ec','#32677d'),
  jade_sunlight:portraitPalette('#9fdbd0',Catalog.PALETTES.garden_jade[0],'#6b9851','#102e2c','#fff1a3','#e78cba','#55a868'),
  blue_and_coral:portraitPalette('#76bfdc','#8a86ad','#6595a4','#1c3152','#ffe3b7','#ed867b','#438e78'),
  cavern_teal:portraitPalette('#245b70',Catalog.PALETTES.cavern_teal[0],'#3a6471','#0b222b','#a8fff0','#b979ee','#4cae87'),
  violet_crystal:portraitPalette('#8a83c5','#805fb1','#4f5087','#1c1539','#ebc6ff','#51e0d3','#507c9c'),
  frost_aurora:portraitPalette('#83c8e4','#95c6e8','#639bb9','#1c3446','#e9faff','#83edc2','#5aa6a6'),
  crimson_amber:portraitPalette('#ffb35b','#a95350','#79414f','#220f29','#fff08c','#ff652e','#844c51'),
  copper_turquoise:portraitPalette('#7abbbd','#a16356','#6a807c','#1b2934','#ffe0a0','#48d6cf','#5ba58a'),
  rose_dusk:portraitPalette('#efa5bd','#a86a91','#8b667e','#342242','#ffe1be','#739edc','#66898b'),
  saffron_violet:portraitPalette('#f2d34a','#a87851','#b0834e','#30213b','#fff0a0','#a27cda','#627d6a'),
  neon_indigo:portraitPalette('#41528a','#576fa4','#3d537e','#111b37','#a3eaff','#eb6aba','#53bbc1'),
  alloy_cyan:portraitPalette('#86bbd4','#6c91a7','#527685','#152837','#d6f7fa','#ff9b55','#4ba398'),
  autumn_carmine:portraitPalette('#efc1a0','#ad6864','#9f7754','#34243c','#fff1bc','#e87353','#b35b5e'),
  cream_jade:portraitPalette('#efe0b5','#969d79','#b29b71','#253b38','#fff0c4','#68cfc0','#668f73')
};
const skyPigments={lavender:['#a58bc9','amethyst_twilight'],violet:['#9a72c5','amethyst_twilight'],purple:['#9674bb','amethyst_twilight'],indigo:['#495491','cobalt_moon'],
  azure:['#64b7ec','blue_and_coral'],cerulean:['#72bedd','blue_and_coral'],blue:['#7bb1e0','blue_and_coral'],turquoise:['#75d3d1','copper_turquoise'],teal:['#6cb7b8','copper_turquoise'],
  emerald:['#77bb91','jade_sunlight'],green:['#8ac99c','jade_sunlight'],pink:['#efadc4','rose_dusk'],rose:['#e9a1be','rose_dusk'],
  crimson:['#bf5271','crimson_amber'],scarlet:['#dd6550','crimson_amber'],amber:['#edac60','crimson_amber'],golden:['#f0c76b','saffron_violet'],yellow:['#f2d34a','saffron_violet'],
  cream:['#efe0b5','cream_jade'], ivory:['#e9e1c9','cream_jade'], silver:['#bfcfe7','frost_aurora']};
function paletteOptions(target){
  const s=target.builtVisuals,t=s.terrain||{},text=target.description||'',chosen=[];
  const add=(...ids)=>{for(const id of ids)if(!chosen.includes(id))chosen.push(id);};
  let sky=null;
  for(const [word,[color,id]] of Object.entries(skyPigments)){
    const pattern=new RegExp('\\b'+word+'(?:[- ](?:colored|coloured|hued|lit))?\\s+(?:[a-z-]+\\s+){0,2}sky\\b|\\bsky\\b[^.!?]{0,24}\\b'+word+'\\b','i');
    if(!s.roofed&&pattern.test(text)){sky=color;add(id);break;}
  }
  if(prominentFire(target)||t.lava||s.lightSource==='fire'||s.lightSource==='lava')add('crimson_amber','saffron_violet','autumn_carmine');
  if(t.graveyard||t.moon||s.lightSource==='moon')add('amethyst_twilight','cobalt_moon','rose_dusk');
  if(s.metal)add('neon_indigo','alloy_cyan','copper_turquoise');
  if(t.profile==='glacial'||/\b(?:frost|glacier|ice cave|snow)\b/i.test(text))add('frost_aurora','cobalt_moon','violet_crystal');
  if(!s.roofed&&(t.forest||t.fertile||t.profile==='garden'||t.profile==='wetland'))add('jade_sunlight','cream_jade','blue_and_coral','autumn_carmine');
  if(s.natural||t.crystals||s.lightSource==='crystal'||s.lightSource==='magic')add('cavern_teal','violet_crystal','amethyst_twilight');
  if(!s.roofed&&t.water)add('blue_and_coral','copper_turquoise','cobalt_moon');
  if(!s.roofed&&(t.sand||['badlands','wasteland','geothermal','volcanic'].includes(t.profile)))add('saffron_violet','copper_turquoise','rose_dusk');
  if(s.roofed&&!s.natural&&!s.metal)add('lapis_gold','amethyst_twilight','copper_turquoise');
  const other=['blue_and_coral','rose_dusk','lapis_gold','copper_turquoise','amethyst_twilight'];
  const offset=Art.hash(target.geoKey||target.name||'room')%other.length;
  add(...other.slice(offset),...other.slice(0,offset));
  return {sky,choices:chosen.slice(0,4)};
}

// The model can shape any supported, physically evidenced subject directly in
// canvas space. The envelope is supplied by the room; the drawing is authored.
function drawingSubjects(target) {
  const s=target.builtVisuals,t=s.terrain||{},text=target.description||'',kinds=new Set();
  const has=pattern=>pattern.test(text);
  for(const f of s.features||[])if(!['statue','fresco','mosaic'].includes(f.kind))kinds.add(f.kind);
  if(s.roofed){
    if(s.natural)for(const k of ['ridge','ceiling','stalactite','rubble'])kinds.add(k);
    else for(const k of ['wall','ceiling',s.metal?'screen_panel':'arch'])kinds.add(k);
    if(s.columns)kinds.add('pillar');
    if(s.windows)kinds.add('window');
    if(s.windows||s.breach||s.lightShaft)kinds.add('light_rays');
  }else{
    if(t.landforms?.length)for(const k of ['ridge','mountain','cliff'])kinds.add(k);
    if(t.sand)kinds.add('dunes');
    if(t.forest)kinds.add('tree');
    if(t.fertile)kinds.add('grass');
    if(t.terraced)kinds.add('terrace_steps');
    if(t.channel)kinds.add('channel');
    if(t.crystals)kinds.add('crystal');
    if(t.graveyard)kinds.add('grave');
    if(t.water)kinds.add(t.river?'river':'pool');
    if(t.lava)kinds.add('lava');
    if(t.road)kinds.add('road');
    if(t.sun)kinds.add('sun');
    if(t.moon)kinds.add('moon');
    if(t.weather)kinds.add(t.weather==='cloud'?'cloud':t.weather);
    if(t.city||t.court||t.colonnade){kinds.add('wall'); if(t.colonnade||s.columns)kinds.add('pillar');}
    for(const family of t.buildings||[])kinds.add(s.metal?'arcology_block':exteriorBuilding(family));
  }
  if(s.ruined)kinds.add('rubble');
  for(const [kind,pattern] of [['bridge',/\b(?:bridge|viaduct|causeway)\b/i],['stairs',/\b(?:stairs?|staircase|steps)\b/i],['obelisk',/\bobelisks?\b/i],['grave',/\b(?:gravestones?|headstones?|tombstones?|graves)\b/i],['roots',/\b(?:roots|root.system)\b/i],['brazier',/\b(?:braziers?|fire bowls?)\b/i],['rubble',/\b(?:rubble|debris|fallen masonry)\b/i],['arch',/\b(?:arches|archway|arched entrance)\b/i],['tower',/\b(?:towers?|spire)\b/i],['stalactite',/\b(?:stalactites?|icicles?)\b/i],['crystal',/\bcrystals?\b/i],['pool',/\b(?:pool|basin of water)\b/i]])
    if(has(pattern))kinds.add(kind);
  if(prominentFire(target)||has(/\b(?:flames?|firestorm|inferno|conflagration|burning (?:walls|pillars|trees|ruins)|blazing (?:fire|furnace))\b/i))kinds.add('flame');
  if(has(/\b(?:smoke|soot.black|plumes of ash)\b/i))kinds.add('smoke');
  if(!s.roofed&&has(/\b(?:clouds?|storm clouds)\b/i))kinds.add('cloud');
  return [...kinds].filter(k=>Art.allKinds.includes(k)||Grammar.isLibraryKind(k));
}
function directedScene(target,direction){
  const scene=target.builtVisuals,p=direction.pigments||{},options=paletteOptions(target),scheme=portraitPalettes[options.choices.includes(direction.palette)?direction.palette:options.choices[0]];
  const custom=direction.palette==='custom';
  const authored=(value,base)=>hexColor.test(value)?custom?value:mix(base,value,.35):base;
  let shadow=authored(p.shadow,scheme.shadow),light=authored(p.light,scheme.light);
  if(luminance(shadow)>55)shadow=mix(shadow,'#09070e',.72);
  if(luminance(light)<luminance(shadow)+100)light=mix(light,'#fff4d5',.55);
  return {...scene,shadow,light,highlight:mix(scene.highlight,light,.64),accent:authored(direction.accent,scheme.accent),foliage:scheme.foliage,
    stone:authored(p.stone,mix(scene.stone,scheme.stone,.62)),ground:mix(scene.ground,scheme.ground,.53),
    sky:scene.roofed?scene.sky:options.sky||authored(p.sky,mix(scene.sky||scheme.sky,scheme.sky,.73))};
}
function directedLayers(target,plan,direction){
  const vocabulary=drawingSubjects(target),drawn=Array.isArray(direction.draw)?direction.draw.slice(0,8):[];
  const contours=new Set(['ridge','mountain','cliff','dunes','cloud','smoke','ceiling','pool','river','lava','flame']);
  const atmosphere=new Set(['smoke','mist','cloud','sandstorm','fog_bank']);
  const freeSilhouettes=new Set(['flame','cloud','smoke','ridge','mountain','cliff','dunes','pool','river','lava']);
  let result=plan;
  if(vocabulary.includes('flame')&&prominentFire(target)&&!drawn.some(s=>s.kind==='flame')&&!plan.layers.some(l=>l.kind==='flame')){
    const text=target.description||'',side=/\b(?:far|on the|to the) left\b/i.test(text)?-1:/\b(?:far|on the|to the) right\b/i.test(text)?1:direction.lightSide==='left'?-1:1;
    const w=plan.view==='interior'?56:90,foot=Math.min(175,plan.horizon+62),h=Math.min(145,foot+16);
    const x=Math.round(Math.max(5,Math.min(315-w,plan.vanishing+side*62-w/2)));
    drawn.unshift({kind:'flame',x,y:foot-h,w,h,depth:'mid',color:'#ee7425'});
  }
  for(const stroke of drawn){
    if(!stroke||!vocabulary.includes(stroke.kind)||!Art.depthBands.includes(stroke.depth)||!hexColor.test(stroke.color))continue;
    const {kind,depth,color}=stroke;
    let {x,y,w,h}=stroke;
    if(![x,y,w,h].every(Number.isInteger)||w<3||h<3||x<-80||y<-60||x>=320||y>=200||x+w<=0||y+h<=0||w>400||h>260)continue;
    // Fit the artist's freely chosen masses to the camera. A small distant
    // tree cannot have an enormous detached trunk or float in the sky.
    const suspended=atmosphere.has(kind)||['ceiling','light_rays','window','sun','moon','stalactite','wall'].includes(kind);
    if(!suspended&&!freeSilhouettes.has(kind)){
      const start=['interior','cavern'].includes(plan.view)?plan.horizon+Math.round((200-plan.horizon)*.28):plan.horizon;
      const span=200-start,near=depth==='foreground',far=depth==='far';
      const minimum=start+(far?0:near?span*.55:span*.12),maximum=start+(far?span*.25:near?span:span*.72);
      const bottom=Math.round(Math.max(minimum,Math.min(maximum,y+h)));
      const maxHeight=far?45:near?174:90,maxWidth=kind==='channel'?62:kind==='road'?210:kind==='pillar'?near?52:32:far?65:near?132:105;
      if(kind==='pillar')w=Math.min(w,h*.29);
      w=Math.max(3,Math.round(Math.min(w,maxWidth)));h=Math.max(3,Math.min(h,maxHeight));
      y=bottom-h;
    }else if(kind==='wall'&&depth==='far'&&['interior','cavern'].includes(plan.view)){
      const seam=plan.horizon+Math.round((200-plan.horizon)*.28);
      y=Math.max(0,Math.min(y,plan.horizon-10));h=Math.min(h,seam-y);
    }else if(kind==='ceiling'&&['interior','cavern'].includes(plan.view)){
      y=Math.min(y,Math.round(plan.horizon*.35));h=Math.min(h,Math.max(3,Math.round(plan.horizon*.63)-y));
    }else if(['ridge','mountain','cliff'].includes(kind)&&depth!=='foreground'){
      const foot=plan.horizon+(depth==='far'?5:36);
      h=Math.min(h,depth==='far'?130:165);y=Math.min(y,foot-h);
    }
    if(x>=320||x+w<=0||y>=200||y+h<=0||y<-60)continue;
    const role=kind==='cloud'||kind==='sun'||kind==='moon'?'sky':kind==='ceiling'||kind==='wall'&&depth==='far'||['ridge','mountain','cliff'].includes(kind)?'backdrop':
      ['pool','river','lava','road','channel','terrace_steps','dunes'].includes(kind)?'ground':depth==='foreground'?'framing':'prop';
    const layer={kind,x,y,w,h,depth,role,color,shade:mix(color,plan.shadow,.80),detail:kind==='flame'?mix(color,'#fff4a4',.80):mix(color,plan.light,.70),count:3,pattern:'stipple',brush:'cluster'};
    if(contours.has(kind)&&typeof stroke.ink==='string'&&stroke.ink.length<=170&&new RegExp(Art.inkPlanPattern).test(stroke.ink))layer.ink=stroke.ink;
    // Change the broad mass rather than piling up a second duplicate. Preserve
    // the room envelope, and retain independently authored near and far shapes.
    const existing=freeSilhouettes.has(kind)?result.layers.findIndex(l=>l.kind===kind&&l.depth===depth):-1;
    const layers=result.layers.slice();
    if(existing>=0)layers[existing]=layer;else if(layers.length<36)layers.push(layer);else continue;
    try{result=Art.validate({...result,layers});}catch{
      // A malformed contour can still use the native painter at its authored size.
      delete layer.ink;
      try{result=Art.validate({...result,layers});}catch{/* Preserve the accepted drawing. */}
    }
  }
  return result;
}
function canvasDirection(raw){
  const fit=(value,extent,min,max)=>Number.isFinite(value)?Math.round(Math.max(min,Math.min(max,value))*extent/100):undefined;
  return {...raw,vanishing:fit(raw.vanishing,320,0,100),horizon:fit(raw.horizon,200,0,100),
    draw:Array.isArray(raw.draw)?raw.draw.filter(s=>s&&typeof s==='object').map(s=>({...s,x:fit(s.x,320,-25,99),y:fit(s.y,200,-30,99),w:fit(s.w,320,1,125),h:fit(s.h,200,2,130)})):[]};
}

// The model directs the painting with a small grammar. Geometry owns the horizon, occlusion,
// framing, perspective and installed subject; the same grammar serves every model size.
function composeInterior(target, direction = {}) {
  const scene = directedScene(target,direction), cameras = interiorCameras(scene), focuses = interiorFocus(scene);
  const camera = cameras.includes(direction.camera) ? direction.camera : cameras[0];
  const focus = focuses.find(f => f.id === direction.focus) || focuses[0];
  const lightSide = ['left','right','center'].includes(direction.lightSide) ? direction.lightSide : 'center';
  const mixedLight = mix(scene.light, scene.highlight, .58);
  const light = luminance(mixedLight) < 80 ? mix(mixedLight,'#d9cfb9',.62) : mixedLight;
  const dark = scene.shadow || (luminance(scene.stone) < 30 ? '#08080d' : mix(scene.stone, '#111019', .77));
  const ground = luminance(scene.ground) < 28 ? mix(scene.ground, scene.highlight, .24) : scene.ground;
  const stone = luminance(scene.stone) < 44 ? mix(scene.stone, scene.highlight, .30) : scene.stone;
  const pigments = [scene.light,scene.highlight,...scene.ornaments.map(a=>a.pigment).filter(Boolean)];
  const accent = scene.accent || pigments.find(c => c !== scene.highlight) || scene.highlight;
  const side = lightSide === 'left' ? -1 : lightSide === 'right' ? 1 : 0;
  const oblique = ['oblique_nave','corner_chamber','workroom_corner'].includes(camera);
  const vanishing = Number.isInteger(direction.vanishing)?Math.max(76,Math.min(244,direction.vanishing)):oblique ? (side < 0 ? 128 : 192) : 160;
  const near = ['sanctum_close','intimate_hall'].includes(camera);
  const horizon = Number.isInteger(direction.horizon)?Math.max(84,Math.min(137,direction.horizon)):near ? 110 : camera === 'cavern_vista' ? 101 : 118;
  const seam = Math.round(horizon + (200-horizon)*.28);
  const layers = [];
  const add = (kind, x,y,w,h,depth,role, color=stone, pattern='stone', extras={}) => {
    if (!Art.allKinds.includes(kind) && !Grammar.isLibraryKind(kind)) return;
    layers.push({kind,x:Math.round(x),y:Math.round(y),w:Math.max(3,Math.round(w)),h:Math.max(3,Math.round(h)),
      color,shade:dark,detail:mix(color,light,.52),count:1,pattern,depth,role,brush:depth==='foreground'?'hatch':'cluster',
      ...(['pillar','wall','arch','vault','dome','ceiling'].includes(kind)?{material:scene.metal?'metal':'masonry'}:{}),...extras});
  };
  // Rear mass and floor are ordered before any subjects. All ceiling geometry is above the eye line.
  if (scene.natural) {
    add('ceiling',0,0,320,62,'far','backdrop',mix(stone,dark,.44),'cracked',
      {ink:'hatch-falling 0,0 100,0 100,82 88,61 79,100 67,51 54,87 42,43 28,88 14,54 0,92'});
    add('ridge',-10,32,340,106,'far','backdrop',mix(stone,dark,.25),'cracked',
      {ink:'hatch-rising 0,100 0,28 14,5 27,22 43,10 56,28 69,13 84,29 100,12 100,100'});
    add('floor',0,seam,320,200-seam,'far','ground',ground,'stipple');
    add('ridge',-22,3,92,194,'foreground','framing',mix(stone,dark,.48),'cracked',
      {ink:'crosshatch-vertical 0,0 60,0 88,16 68,34 85,52 67,66 98,100 0,100'});
    add('ridge',270,0,72,195,'foreground','framing',mix(stone,dark,.32),'cracked',
      {ink:'hatch-falling 34,0 100,0 100,100 0,100 24,72 8,55 35,35 12,15'});
    add('rubble',0,155,61,44,'foreground','framing',stone,'cracked');
    add('rubble',259,153,61,46,'foreground','framing',stone,'cracked');
    if(camera==='cavern_passage'){
      add('ridge',vanishing-52,51,104,76,'mid','backdrop',mix(stone,dark,.76),'cracked',
        {ink:'hatch-falling 0,100 10,38 20,20 35,2 62,8 81,23 94,51 100,100'});
      add('road',vanishing-44,seam,88,200-seam,'mid','ground',mix(ground,dark,.21),'cracked');
    }
  } else if(scene.metal){
    add('ceiling',0,0,320,60,'far','backdrop',mix(stone,dark,.28),'plain');
    add('wall',0,35,320,seam-35,'far','backdrop',stone,'plain');
    add('floor',0,seam,320,200-seam,'far','ground',ground,'tiles');
    // Native metal panels, bulkheads and recessed screens, without classical temple trim.
    add('wall',18,30,42,140,'foreground','framing',mix(stone,light,.12),'plain');
    add('wall',260,30,42,140,'foreground','framing',mix(stone,light,.12),'plain');
    add('screen_panel',vanishing-45,seam-70,90,70,'mid','hero',stone,'plain');
    if(scene.features.some(f=>f.kind==='machine_console'||f.kind==='screen_panel'))
      add('machine_console',214,seam-39,52,42,'mid','prop',mix(stone,accent,.21),'plain');
    if(scene.features.some(f=>f.kind==='door')) add('door',vanishing-22,seam-49,44,50,'mid','prop',mix(stone,dark,.19),'plain');
  } else {
    add('ceiling',0,0,320,Math.round(horizon*.55),'far','backdrop',mix(stone,dark,.28));
    add('wall',0,Math.round(horizon*.33),320,seam-Math.round(horizon*.33),'far','backdrop',stone);
    add('floor',0,seam,320,200-seam,'far','ground',ground,'tiles');
    const dome = camera==='rotunda' || /dome|pendentive|squinch/.test(scene.roofStyle);
    const roofKind = dome && Art.allKinds.includes('dome') ? 'dome' :
      /coffered/.test(scene.roofStyle) ? 'coffered_ceiling' :
      /timber|beam|boarded/.test(scene.roofStyle) ? 'ceiling' : 'vault';
    // One coherent overhead form, scaled to the built chamber.
    if (roofKind !== 'ceiling') add(roofKind,dome?24:48,5,dome?272:224,Math.round(horizon*.36),'far','backdrop',mix(stone,scene.highlight,.13));
    else add('ceiling',24,Math.round(horizon*.34),272,12,'far','backdrop',mix(stone,scene.highlight,.13),'plain');
    if (scene.hasThreshold || scene.modules.includes('portico') || scene.features.some(f=>f.kind==='arch') || scene.columns) {
      const w=near?188:focus.id==='threshold'?166:140,h=near?105:90;
      add('arch',vanishing-w/2,seam-h,w,h,'mid',focus.id==='threshold'?'hero':'framing',mix(stone,scene.highlight,.24),'stone',{variant:['weathering','cracks']});
      if(scene.hasDoor) add('door',vanishing-25,seam-47,50,49,'mid','prop',mix(stone,scene.highlight,.18),'stone');
      else if(scene.hasThreshold) add('arch',vanishing-37,seam-56,74,57,'mid','framing',mix(stone,dark,.12),'stone');
    }
    if (scene.ornaments.some(a=>a.surface==='wall')) {
      add('cornice_band',12,Math.round(horizon*.40),296,8,'far','backdrop',mix(stone,scene.highlight,.26),'stone');
      add('dado_band',34,seam-14,252,8,'mid','backdrop',mix(stone,scene.highlight,.16),'stone');
    }
    if (scene.columns || scene.features.some(f=>f.kind==='pillar') || camera==='rotunda') {
      const pairs = scene.columns ? Math.min(3,Math.max(2,scene.columns)) : camera==='rotunda' ? 2 : 1;
      for (let i=0;i<pairs;i++) {
        const scale=.66**i, ph=(near?172:148)*scale, pw=(near?42:35)*scale, bottom=seam+(197-seam)*scale;
        for (const edge of [24,296]) add('pillar',vanishing+(edge-vanishing)*scale-pw/2,bottom-ph,pw,ph,
          i===0?'foreground':i===pairs-1?'far':'mid','framing',mix(stone,scene.highlight,.19+i*.05),'stone',{variant:['fluting','weathering']});
      }
    } else if (!scene.natural) {
      add('wall',0,18,36,155,'foreground','framing',mix(stone,dark,.21));
      add('wall',284,18,36,155,'foreground','framing',mix(stone,dark,.21));
    }
  }
  // Decorative surfaces contribute to the room's pigment and architectural rhythm.
  // The portrait depicts the space in the original stylized painter, not a catalog of its art.
  if(scene.channel) add('channel',vanishing-13,seam,26,200-seam,'mid','ground',mix(ground,dark,.35),'cracked');
  const details=scene.features.filter(f=>['brazier','bookshelf','table','altar','sarcophagus','crystal','pool','obelisk','barrel','forge'].includes(f.kind)).slice(0,
    /library|tavern|workshop|forge|warehouse|inn|study/.test(scene.architecture+' '+scene.use)?3:2);
  details.forEach((f,i)=>{
    const w=f.kind==='bookshelf'?49:44,h=f.kind==='bookshelf'?62:f.kind==='brazier'?44:30;
    const x=i%2===0?50:227,bottom=seam+15;
    add(f.kind,x,bottom-h,w,h,'mid','prop',f.color||mix(stone,scene.highlight,.18),'stone');
  });
  if(scene.windows){
    add('window',34,44,16,40,'mid','backdrop',light,'stone');
    add('window',270,44,16,40,'mid','backdrop',light,'stone');
  }
  if(scene.breach||scene.lightShaft||scene.windows||scene.lightSource==='sun'||scene.lightSource==='moon')
    add('light_rays',vanishing+(side*56)-46,9,92,seam-9,'mid','prop',light,'stipple');
  if(scene.ruined){
    add('rubble',10,167,39,27,'foreground','prop',stone,'cracked');
    add('rubble',271,165,39,30,'foreground','prop',stone,'cracked');
  }
  const composition = camera==='axial_nave'||camera==='rotunda'?'symmetrical_nave':oblique?'diagonal_recession':near?'close_detail':'corridor_depth';
  const lighting = scene.breach?'shaft_from_above':/crystal|magic|sickly/.test(scene.lightSource)?'crystal_glow':
    /torch|fire|candle/.test(scene.lightSource)?'candle_pools':'backlit_silhouette';
  return directedLayers(target,Art.validate({view:scene.natural?'cavern':'interior',horizon,vanishing,sky:dark,ground:ground===dark?mix(ground,light,.2):ground,shadow:dark,stone:stone===dark?mix(stone,light,.2):stone,accent,light,
    groundPattern:scene.natural?'stipple':/tile|flag|marble|mosaic|cobble/.test(scene.floorTreatment)?'tiles':'stone',
    composition:Catalog.COMPOSITIONS.includes(composition)?composition:'symmetrical_nave',
    lighting:Catalog.LIGHTING.includes(lighting)?lighting:'shaft_from_above',
    framing:{emphasis:focus.id==='threshold'?'landmark':'distributed',distance:near?'near':'middle',density:'fine'},
    projection:oblique?'two_point':'one_point',layout:'manual',detailLevel:'rich',layers}),direction);
}

function exteriorCameras(scene) {
  const t=scene.terrain;
  if(t.court)return ['court_axis','court_corner','open_arcade'];
  if(t.city)return ['street_axis','street_corner','street_high',...(t.water?['harbor_view']:[])];
  const choices=['layered_vista','low_approach'];
  if(t.landforms.some(k=>['canyon','mesa','butte','cliff','ridge','mountain','hoodoo'].includes(k)))choices.push('ridge_view','valley_view');
  if(t.water)choices.push('riverbank');
  if(t.forest)choices.push('wooded_path');
  if(t.lava||t.profile==='geothermal'||t.profile==='volcanic')choices.push('volcanic_basin');
  if(t.buildings.length||scene.features.some(f=>['arch','pillar','obelisk'].includes(f.kind)))choices.push('monument_approach');
  return choices;
}
function exteriorFocus(scene) {
  const t=scene.terrain,choices=[{id:'terrain',label:'depth and landscape relief'}];
  if(t.city||t.road)choices.push({id:'route',label:'the perspective of the real route'});
  if(t.water||t.lava)choices.push({id:'water',label:'the built body of water or molten ground'});
  if(t.court||t.buildings.length||scene.features.some(f=>['arch','pillar','obelisk'].includes(f.kind)))
    choices.push({id:'monument',label:'the room?s existing architecture or landmark'});
  return choices;
}
const exteriorBuilding = family => {
  if(/warehouse|granary/.test(family))return 'granary';
  if(/castle|citadel|fortress|keep/.test(family))return 'gatehouse';
  if(/tower/.test(family))return 'keep_tower';
  if(/temple|shrine/.test(family))return 'portico';
  if(/market|shop/.test(family))return 'shopfront';
  if(/port|dock|harbor/.test(family))return 'dock';
  if(/palace|hall/.test(family))return 'domed_hall';
  return 'hall_house';
};
const rockContours={
  mesa:'hatch-vertical 0,100 12,78 22,29 34,22 69,22 81,32 90,77 100,100',
  butte:'hatch-vertical 0,100 25,76 39,12 61,12 75,75 100,100',
  cliff:'hatch-falling 0,4 34,5 42,19 49,13 68,48 80,57 100,100 0,100',
  canyon:'hatch-vertical 0,8 22,17 34,45 48,90 63,52 78,23 100,10 100,100 0,100',
  caldera:'hatch-rising 0,100 24,70 39,19 49,31 60,20 78,70 100,100',
  hoodoo:'hatch-vertical 0,100 37,61 41,19 59,14 65,61 100,100',
  terraces:'hatch-horizontal 0,100 14,75 28,75 28,54 43,54 43,29 66,29 66,45 82,45 82,70 100,84 100,100',
  thermal_basin:'hatch-horizontal 0,67 18,34 31,40 47,71 66,65 81,36 100,55 100,100 0,100'
};
function composeExterior(target,direction={}){
  const scene=directedScene(target,direction),t=scene.terrain,cameras=exteriorCameras(scene),choices=exteriorFocus(scene);
  const camera=cameras.includes(direction.camera)?direction.camera:cameras[0],focus=choices.find(f=>f.id===direction.focus)?.id||choices[0].id;
  const side=direction.lightSide==='left'?-1:direction.lightSide==='right'?1:0;
  const oblique=['street_corner','court_corner'].includes(camera),high=['street_high','ridge_view'].includes(camera);
  const horizon=Number.isInteger(direction.horizon)?Math.max(60,Math.min(148,direction.horizon)):high?137:camera==='low_approach'?82:t.city?113:100,
    vanishing=Number.isInteger(direction.vanishing)?Math.max(66,Math.min(254,direction.vanishing)):oblique?(side<0?122:198):side<0?145:side>0?175:160;
  const sky=scene.sky||'#b39d6c',shadow=scene.shadow||mix(scene.stone,'#17141d',.67),stone=scene.stone,
    ground=scene.ground,light=mix(scene.highlight,scene.light,.40),accent=scene.accent||scene.highlight;
  const layers=[];
  const add=(kind,x,y,w,h,depth,role,color=stone,pattern='stone',extra={})=>{
    if(!Art.allKinds.includes(kind)&&!Grammar.isLibraryKind(kind))return false;
    layers.push({kind,x:Math.round(x),y:Math.round(y),w:Math.max(3,Math.round(w)),h:Math.max(3,Math.round(h)),color,
      shade:mix(color,shadow,.64),detail:mix(color,light,.48),count:1,pattern,depth,role,brush:depth==='foreground'?'hatch':'cluster',...extra});return true;
  };
  if(t.sun||t.moon) add(t.moon?'moon':'sun',side<0?43:248,17,24,24,'far','sky',light,'plain');
  if(t.weather==='cloud'||t.weather==='smoke'||t.weather==='sandstorm'||t.weather==='mist'){
    const k=t.weather==='sandstorm'?'sandstorm':t.weather==='smoke'?'smoke':t.weather==='mist'?'mist':'cloud';
    add(k,-3,17,190,36,'far','sky',mix(sky,shadow,.36),'stipple',{count:3});
    if(t.weather==='cloud')add('cloud',191,14,132,24,'far','sky',mix(sky,light,.28),'stipple',{count:2});
  }
  const floorPattern=t.sand?'sand':t.fertile?'stipple':t.city||t.court?'tiles':'cracked';
  // Like Luna, establish decreasing scale and value contrast from the horizon
  // through a middle landform or facade to the cropped foreground.
  if(t.landforms.length){
    const [first,second]=t.landforms,forms=[first,second||first];
    forms.forEach((form,i)=>{
      const kind=/mountain|caldera/.test(form)?'mountain':'ridge',ink=rockContours[form];
      add(kind,i?124:-34,horizon-(high?68:48)-(i*9),i?230:216,high?79:60,'far','backdrop',mix(stone,sky,.58-i*.08),'stone',ink?{ink}:{count:3});
    });
    const middle=forms[0];add(/mountain|caldera/.test(middle)?'mountain':'ridge',side<0?136:-36,horizon-22,210,53,'mid','backdrop',
      mix(stone,ground,.35),'cracked',rockContours[middle]?{ink:rockContours[middle]}:{count:3});
  }else{
    // A genuinely flat plain gets a low horizon band, not invented mountains.
    add('ridge',-18,horizon-9,360,18,'far','backdrop',mix(ground,sky,.58),'plain',{count:2});
  }
  add('floor',0,horizon,320,200-horizon,'far','ground',ground,floorPattern);
  if(t.city&&!t.court){
    const families=t.buildings.length?t.buildings:['building'];
    const kind=i=>scene.metal?'arcology_block':exteriorBuilding(families[i%families.length]);
    for(let i=0;i<4;i++){
      const x=i%2===0?vanishing-79-i*9:vanishing+19+i*9,h=43+i*8;
      add(kind(i),x,horizon-h+8,42,h,'far','skyline',mix(stone,sky,.24),'stone',{count:3});
    }
    add('road',vanishing-102,horizon+8,204,192-horizon,'mid','ground',ground,'tiles');
    add(kind(0),-15,19,95,149,'foreground','framing',stone,'stone',{count:5});
    add(kind(1),240,27,95,149,'foreground','framing',mix(stone,shadow,.11),'stone',{count:4});
    add(kind(2),73,horizon-58,52,83,'mid','framing',mix(stone,sky,.16),'stone',{count:3});
    add(kind(3),195,horizon-51,50,76,'mid','framing',mix(stone,sky,.12),'stone',{count:3});
  }else if(t.court){
    if(scene.hasThreshold||t.buildings.length)add('wall',24,horizon-36,272,45,'far','backdrop',mix(stone,sky,.25),'stone',{count:3});
    if(scene.hasThreshold||scene.features.some(f=>f.kind==='arch'))add('arch',vanishing-48,horizon-63,96,75,'mid','hero',stone,'stone');
    if(t.colonnade||scene.columns||scene.features.some(f=>f.kind==='pillar')||scene.modules.includes('colonnade')){
      for(let i=0;i<3;i++){
        const scale=.65**i,h=132*scale,w=34*scale,foot=horizon+(193-horizon)*scale;
        for(const edge of [21,299]){
          const broken=scene.ruined&&i>0,kind=broken&&Grammar.isLibraryKind('column_ruin')?'column_ruin':'pillar';
          const ph=broken?h*.62:h;
          add(kind,vanishing+(edge-vanishing)*scale-w/2,foot-ph,w,ph,i===0?'foreground':i===2?'far':'mid','framing',
            mix(stone,light,.14+i*.05),'stone',{variant:['fluting','weathering']});
        }
      }
    }else{
      add('wall',-9,horizon-28,64,98,'foreground','framing',stone,'stone');
      add('wall',265,horizon-28,64,98,'foreground','framing',stone,'stone');
    }
    add('floor',0,horizon,320,200-horizon,'mid','ground',ground,'tiles');
  }else{
    if(t.terraced)add('terrace_steps',18,horizon-14,284,55,'mid','ground',mix(ground,stone,.25),'stone',{count:5});
    if(t.sand)add('dunes',-10,horizon+7,345,67,'mid','ground',mix(ground,sky,.24),'sand',{count:3});
    if(t.channel){
      add('channel',vanishing-28,horizon+5,56,200-horizon-7,'mid','ground',mix(ground,shadow,.35),'stone');
      add('channel',vanishing+57,horizon+16,27,64,'mid','ground',mix(ground,shadow,.30),'stone');
    }
    if(t.road)add('road',vanishing-74,horizon+2,148,198-horizon,'mid','ground',mix(ground,stone,.18),floorPattern);
    if(t.water||t.lava){
      const color=t.lava?mix('#b94f28',ground,.13):mix(mix(accent,'#3b7785',.46),ground,.23),k=t.lava?'lava':t.river?'river':'pool';
      const wide=focus==='water',w=wide?204:t.river?140:118,h=wide?67:t.river?54:38;
      // Use a receding irregular shoreline or lateral river, never a rectangular liquid overlay.
      add(Art.allKinds.includes(k)?k:'pool',side<0?12:190-w/2,horizon+21,w,h,
        'mid','ground',color,'ripples',t.lava?{ink:'hatch-horizontal 0,76 12,41 31,32 49,6 73,16 81,44 100,64 88,91 53,100 20,91'}:{count:3});
    }
    if(t.forest){
      for(const [x,y,w,h,depth] of [[34,horizon-46,27,64,'far'],[234,horizon-51,32,71,'far'],[72,horizon-35,38,82,'mid'],[208,horizon-41,36,85,'mid'],
        [-18,58,66,142,'foreground'],[272,60,59,137,'foreground']])
        add('tree',x,y,w,h,depth,'framing',mix(stone,t.fertile?scene.foliage:shadow,.63),'stipple',{count:3});
    }else if(t.fertile){
      add('grass',-12,horizon+30,108,52,'mid','prop',mix(ground,scene.foliage,.64),'stipple',{count:5});
      add('grass',218,153,115,46,'foreground','framing',mix(ground,scene.foliage,.73),'stipple',{count:7});
    }else{
      add(t.sand?'dunes':'rubble',-10,158,87,43,'foreground','framing',mix(ground,stone,.28),t.sand?'sand':'cracked',{count:5});
      add(t.sand?'dunes':'rubble',247,158,89,42,'foreground','framing',mix(ground,stone,.36),t.sand?'sand':'cracked',{count:4});
    }
    if(t.graveyard){
      for(const [x,w,h,foot,depth] of [[36,12,19,horizon+12,'far'],[227,10,15,horizon+9,'far'],[63,20,34,horizon+42,'mid'],[194,19,30,horizon+32,'mid'],[13,31,48,198,'foreground'],[268,25,40,190,'foreground']])
        add('grave',x,foot-h,w,h,depth,'framing',mix(stone,shadow,.16),'cracked');
    }
    if(t.crystals){
      add('crystal',38,horizon+14,18,28,'mid','prop',mix(accent,'#68a89c',.22),'stone',{count:2});
      add('crystal',241,horizon+20,22,33,'mid','prop',mix(accent,'#68a89c',.24),'stone',{count:2});
      add('crystal',269,154,38,43,'foreground','framing',mix(accent,'#68a89c',.32),'stone',{count:3});
    }
    const landmarks=scene.features.filter(f=>['arch','obelisk','pillar','crystal','altar','sarcophagus','brazier'].includes(f.kind)).slice(0,3);
    if(t.buildings.length||landmarks.length){
      const f=landmarks[0],kind=t.buildings.length?(scene.metal?'arcology_block':exteriorBuilding(t.buildings[0])):f.kind;
      const monumental=focus==='monument',w=monumental?106:58,h=monumental?83:46;
      const x=side<0?253-w/2:67-w/2;
      add(kind,x,horizon+(monumental?25:9)-h,w,h,monumental?'mid':'far',monumental?'hero':'skyline',f?.color||mix(stone,sky,.17),'stone',{count:3});
    }
  }
  while(layers.length<6)add(t.sand?'dunes':'rubble',layers.length%2?9:252,horizon+35,58,24,'mid','prop',ground,floorPattern,{count:3});
  const composition=t.court?(oblique?'diagonal_recession':'symmetrical_nave'):t.city?(oblique?'diagonal_recession':'corridor_depth'):
    high?'high_vista':focus==='monument'?'off_center_landmark':'layered_terraces';
  const lighting=prominentFire(target)?'backlit_silhouette':t.weather==='sandstorm'?'sandstorm_haze':t.lava?'lava_underglow':t.weather==='mist'?'fog_bank':t.moon?'moonlit':'golden_hour';
  return directedLayers(target,Art.validate({view:t.court?'courtyard':'landscape',horizon,vanishing,sky,ground:ground===shadow?mix(ground,light,.2):ground,shadow,stone:stone===shadow?mix(stone,light,.2):stone,accent,light:light===shadow?scene.highlight:light,
    groundPattern:floorPattern,composition,lighting,framing:{emphasis:focus==='monument'?'landmark':t.city||t.court?'distributed':'vista',distance:high?'distant':'middle',density:'fine'},
    projection:oblique?'two_point':'one_point',layout:'manual',detailLevel:'rich',layers:layers.slice(0,36)}),direction);
}
async function generateBuiltInterior($, target) {
  const scene=target.builtVisuals, interior=scene.roofed,
    cameras=interior?interiorCameras(scene):exteriorCameras(scene), focuses=interior?interiorFocus(scene):exteriorFocus(scene);
  const compose=interior?composeInterior:composeExterior;
  const palettes=paletteOptions(target).choices,swatches=Object.fromEntries(palettes.map(id=>[id,portraitPalettes[id]]));
  const accents=[...new Set([...palettes.map(id=>portraitPalettes[id].accent),scene.light,scene.highlight,...scene.ornaments.map(a=>a.pigment).filter(Boolean)])];
  const subjects=drawingSubjects(target),color={type:String,pattern:hexColor.source};
  const models=require('./gameModels'),model=models.snapshot().id;
  const small=model==='minicpm5-2b'||(model!=='qwen3.5-9b'&&models.usesCompactLocalGeneration(model)),limit=small?4:8;
  await $.user('You are the pixel artist. Direct and DRAW one coherent 320x200 portrait of the established room. Use the description to imagine a striking original scene, with a distinctive silhouette, depth, dramatic or quiet light as appropriate, and breathing room. Choose a camera, focal emphasis, light direction and accent. The vanishing point and eye line may be off-center for an asymmetric composition. '+(interior?
    'Paint the whole enclosed space: its overhead structure, receding supports, doorway, floor plane and depth. Never substitute exterior scenery.'+(scene.authoredRoute?' Use the built authored reveal as your viewpoint; represent its actual route, focal space and camera direction. A turn or gallery reveal can be oblique or off-center. ':''):
    'Paint the actual outdoor setting: terrain profile, distant silhouette, middle relief, weather and foreground forms. For streets or courts preserve the perspective of actual structures, with visible open sky. Never add a ceiling to an open landscape.')+
    ' The renderer supplies the room envelope and native pixel shapes. Author one to '+limit+' expressive shapes of your own. Make the first drawing the unusual feature that defines this particular place; vary the remaining shapes in kind, scale and placement. Use percentages of the picture for ALL positions and sizes: x=0 left, x=100 right, y=0 top, y=100 bottom. w and h are percent of frame, and horizon and vanishing are also percentages. For example a distant tree might be x=70,y=35,w=8,h=18; a cropped foreground tree might be x=-5,y=20,w=28,h=80. Choose a color harmony from the suggested palettes, or custom for freely mixed pigments. Favor distinctive color relations: blue or violet shadows, golden or cool cyan light, rich green foliage, crystalline hues, crimson, rose, copper or teal where the setting supports them. Use different local hues for the sky, stone, ground, light and secondary forms. Paint the colors named in the description. Choose subjects, boxes, depth and hue. For unusual silhouettes (fire, rock, clouds, water), optionally draw your own closed 0..100 contour inside its box: "hatch-falling 0,100 14,48 29,70 52,5 70,41 90,65 100,100". Give distant shapes quieter detail and crop foreground forms; paint dark shadow, bright light and intentional local colors. Do not invent scenery beyond the room facts, puzzle clues, people or portable items. Room data: '+JSON.stringify({name:target.name,description:target.description,scene,cameras,focuses,subjects,accents,palettes:swatches,prominentSubjects:[prominentFire(target)?'flame':null,scene.terrain?.graveyard?'grave':null].filter(Boolean)}));
  const result=await Contracts.request($,{component:'room-illustration',context:{geoKey:target.geoKey,contract:interior?'built-interior':'built-exterior'},maxTokens:small?1350:2300,strictAnswer:true,delegated:true,
    parameters:{camera:Contracts.choice(cameras),focus:Contracts.choice(focuses.map(f=>f.id)),lightSide:Contracts.choice(['left','center','right']),palette:Contracts.choice([...palettes,'custom']),accent:color,
      vanishing:{type:Number,optional:true},horizon:{type:Number,optional:true},
      pigments:{...Contracts.object({sky:color,shadow:color,stone:color,light:color}),optional:true},
      ...(subjects.length?{draw:{type:Contracts.list({kind:Contracts.choice(subjects),x:Number,y:Number,w:Number,h:Number,depth:Contracts.choice(Art.depthBands),color,ink:{type:String,optional:true}}),minItems:1,maxItems:limit}}:{})},
    validate:raw=>compose(target,canvasDirection(raw))});
  // A valid room already has enough architectural evidence to paint, even if direction was interrupted.
  if(!result.value) return compose(target);
  return result.value;
}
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
  const dungeon = state.getRoomDungeonForSimulation?.(Object.fromEntries(['x','y','z'].map((k,i)=>[k,Number(geoKey.split(',')[i])]))) ||
    state.getRoomDungeon?.(Object.fromEntries(['x','y','z'].map((k,i)=>[k,Number(geoKey.split(',')[i])])));
  const identity = { geoKey, name: room.name, description: description.trim(),
    indoor: room.classification?.indoor ?? room.indoor ?? room.isIndoor ?? null, biome: room.classification?.biome || '' };
  const built = compositionEnabled() ? builtVisuals(dungeon) : null;
  const visual = built || (compositionEnabled() && room.populationComplete === true ? plannedVisuals(room,identity) : null);
  return { ...identity, ...(visual ? { builtVisuals: visual } : {}),
    realm: room.planarRealm ? { name: room.planarRealm.name, nature: room.planarRealm.nature, palette: room.planarRealm.palette } : null,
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
function fingerprint(target) {
  // A geometry worker finishing must not invalidate the portrait receipt from its
  // parallel sibling. The persistent room identity and description bind both.
  const { builtVisuals: _, ...identity } = target;
  return createHash('sha256').update('grave-room-art:3:' + JSON.stringify(identity)).digest('hex');
}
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
  if (compositionEnabled() && (target.builtVisuals?.roofed || target.builtVisuals?.terrain)) return generateBuiltInterior($, target);
  const brief = prompt(target) + catalogPrompt(target) + '\nCanvas bounds are strictly 320x200 indexed 0..319 horizontally and 0..199 vertically: keep every layer x in -80..319, y in -60..199, w in 3..400, h in 3..260 (never x >= 320 or y >= 200). Any ink outline must be a closed polygon with at least 3 non-collinear points (enclosed area >= 4).' + (target.districtCue ? '\n' + require('./districtAgenda').artBrief(target.districtCue) : '');
  const framed = compositionEnabled();
  const camera = framed ? sceneCamera(target) || (target.indoor === true ?
    {view:/cave|cavern|mine/i.test(target.biome||'')?'cavern':'interior'} : target.indoor === false ? {view:'landscape'} : null) : null;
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
      for (const field of ['ground', 'stone', 'light']) {
        if (raw[field] && raw.shadow && raw[field] === raw.shadow && !issues.some(i => i.path === '$.' + field))
          issues.push({ path: '$.' + field, message: 'Must be a distinct #RRGGBB pigment different from shadow.' });
      }
      raw.layers.forEach((layer, index) => {
        if (framed && flatPaintLayers.has(layer?.kind)) return;
        const path = `$.layers[${index}]`;
        if (!Art.allKinds.includes(layer?.kind)) issues.push({
          path: path + '.kind',
          message: 'Choose the closest supported component from the Retort enum.',
        });
        if (layer) {
          checkColors(layer, pigmentFields, path);
          const checkBound = (f, min, max) => {
            if (layer[f] !== undefined && !(Number.isInteger(layer[f]) && layer[f] >= min && layer[f] <= max))
              issues.push({ path: path + '.' + f, message: 'Must be an integer from ' + min + ' to ' + max + '; received ' + layer[f] + '.' });
          };
          checkBound('x', -80, 319); checkBound('y', -60, 199); checkBound('w', 3, 400); checkBound('h', 3, 260);
          checkBound('count', 1, 10);
          if (layer.pattern !== undefined && !Art.patterns.includes(layer.pattern))
            issues.push({ path: path + '.pattern', message: 'Choose a supported pattern from the enum.' });
          if (framed && !Art.depthBands.includes(layer.depth))
            issues.push({ path: path + '.depth', message: 'Choose a supported depth band from the enum.' });
          if (layer.role !== undefined && !['hero', 'framing', 'backdrop', 'skyline', 'prop', 'ground', 'sky'].includes(layer.role))
            issues.push({ path: path + '.role', message: 'Choose a supported role from the enum.' });
          if (framed && layer.brush !== undefined && !Art.brushes.includes(layer.brush))
            issues.push({ path: path + '.brush', message: 'Choose a supported brush from the enum.' });
          if (!framed && Number.isInteger(layer.x) && Number.isInteger(layer.w) && layer.x + layer.w <= 0)
            issues.push({ path: path + '.x', message: 'Layer footprint is off-screen left (x + w must be > 0).' });
          if (!framed && Number.isInteger(layer.y) && Number.isInteger(layer.h) && layer.y + layer.h <= 0)
            issues.push({ path: path + '.y', message: 'Layer footprint is off-screen top (y + h must be > 0).' });
          if (layer.ink !== undefined && layer.ink !== null) {
            let outline = null, badInk = false;
            if (typeof layer.ink === 'string') {
              const inkRe = Art.inkPlanPattern ? new RegExp(Art.inkPlanPattern) : null;
              if (inkRe && !inkRe.test(layer.ink)) badInk = true;
              else { const sp = layer.ink.indexOf(' '); outline = sp > 0 ? layer.ink.slice(sp + 1) : ''; }
            } else if (typeof layer.ink === 'object' && typeof layer.ink.outline === 'string') {
              outline = layer.ink.outline;
            } else { badInk = true; }
            // GB-33: Qwen3.5 often lists rectangle corners in bow-tie order (e.g. TL TR BL BR),
          // which has zero signed area. The same corners walked around their centroid form the
          // intended enclosed outline, so reorder those points instead of rejecting the whole plan.
          if (!badInk && outline !== null && typeof layer.ink === 'string') {
            const raw = outline.split(' ').map(pair => pair.split(',').map(Number));
            const signed = raw.reduce((sum, [px, py], i) => { const [nx, ny] = raw[(i + 1) % raw.length]; return sum + px * ny - nx * py; }, 0);
            if (raw.length >= 3 && raw.every(p => p.length === 2 && p.every(Number.isFinite)) && Math.abs(signed) < 4) {
              const cx = raw.reduce((t, p) => t + p[0], 0) / raw.length, cy = raw.reduce((t, p) => t + p[1], 0) / raw.length;
              const ordered = raw.map((p, i) => ({ p, i, a: Math.atan2(p[1] - cy, p[0] - cx) })).sort((u, v) => u.a - v.a || u.i - v.i).map(o => o.p);
              const fixedArea = ordered.reduce((sum, [px, py], i) => { const [nx, ny] = ordered[(i + 1) % ordered.length]; return sum + px * ny - nx * py; }, 0);
              if (Math.abs(fixedArea) >= 4) {
                outline = ordered.map(p => p[0] + ',' + p[1]).join(' ');
                layer.ink = layer.ink.slice(0, layer.ink.indexOf(' ')) + ' ' + outline;
              }
            }
          }
          if (!badInk && outline !== null) {
              const pts = outline.split(' ').map(pair => pair.split(',').map(Number));
              const area = pts.reduce((sum, [px, py], i) => { const [nx, ny] = pts[(i + 1) % pts.length]; return sum + px * ny - nx * py; }, 0);
              if (pts.length < 3 || !Number.isFinite(area) || Math.abs(area) < 4) badInk = true;
            }
            if (badInk) issues.push({ path: path + '.ink', message: 'Ink outline must be a valid enclosed polygon with non-zero area (>= 4), or omit ink.' });
          }
        }
      });
      if (issues.length) throw Repair.invalid(issues);
    }
    const origIndices = Array.isArray(raw?.layers) ? raw.layers.map((_, i) => i) : [];
    if (framed && Array.isArray(raw?.layers)) {
      // A pencil layer can start off the left or top edge. If the model
      // leaves the entire footprint outside the frame, keep the crop visible.
      const kept = [], keptIdx = [];
      raw.layers.forEach((layer, idx) => {
        if (flatPaintLayers.has(layer?.kind)) return;
        keptIdx.push(idx);
        if (!layer) { kept.push(layer); return; }
        const { x, y, w, h } = layer;
        kept.push({ ...layer, x: x + w <= 0 && w > 2 ? -Math.floor(w * .38) : x,
          y: y + h <= 0 && h > 2 ? -Math.floor(h * .38) : y });
      });
      origIndices.length = 0; origIndices.push(...keptIdx);
      raw = { ...raw, layers: kept };
    }
    const aligned = camera?.paired && Array.isArray(raw?.layers) && raw.layers.every(Boolean) && raw.layers.length < 34;
    let plan;
    try {
      plan = Art.validate(aligned ? alignColonnade(raw, camera) : raw);
    } catch (caught) {
      if (!aligned && caught?.code === 'ROOM_ART_UNKNOWN_KIND' && Array.isArray(caught.unknown) && caught.unknown.length) {
        const layerIssues = caught.unknown.map(u => origIndices[u.index]).filter(Number.isInteger)
          .map(i => ({ path: '$.layers[' + i + ']', message: caught.message }));
        if (layerIssues.length) throw Repair.invalid(layerIssues);
      }
      const m = !aligned && String(caught?.message || '').match(/^Invalid room art component (\d+)\./);
      if (m && Number.isInteger(origIndices[Number(m[1])])) {
        throw Repair.invalid([{ path: '$.layers[' + origIndices[Number(m[1])] + ']', message: caught.message }]);
      }
      throw caught;
    }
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
  const result = await Contracts.request($, { component: 'room-illustration', context: { geoKey: target.geoKey }, maxTokens: 4200, visualBounds: true,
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
    const models = require('./gameModels');
    const maxActive = require('./roomHelpers').isLocalModel(models, models.current().id) ? 1 : 2;
    if (active >= maxActive) await new Promise(resolve => queue.push(resolve));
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
module.exports = { catalogFields, catalogPrompt, context, fingerprint, accepted, prompt, generate, createService, install, builtVisuals, composeInterior, composeExterior };

