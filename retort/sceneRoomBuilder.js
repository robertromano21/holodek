// retort/sceneRoomBuilder.js
// Step 2 of the scene pipeline: turn a room's scene spec into room graphics.
//  - material-aware floor / wall textures with ground-cover overlays
//  - pixel-art custom_ landmark sprites (condition- and material-aware), reused through a
//    small sprite library so identical props share one PNG
//  - landmark placement on walkable cells, away from the start and doors, never cutting
//    the room's connectivity
//  - per-coordinate persistence so re-entering a room reuses the same dungeon and props
'use strict';

const fs = require('fs');
const path = require('path');
const { createCanvas } = require('canvas');
const { drawLandmarkSprite, resolveLandmarkDrawer, landmarkSpriteSpec } = require('../assets/renderSceneProps.js');
const { drawSceneSurface, drawRoofSurface, hasMaterial } = require('../assets/renderSceneTextures.js');
const { select: selectVoxelShape, architecture, vegetation, biomeProps } = require('../assets/scenePropVoxels.js');
const Masonry = require('../assets/masonryPatterns');
const SculptureForms = require('../assets/sculptureForms');
const SurfaceArt = require('../assets/surfaceArt');
const ArtPresentation = require('../assets/artPresentation');
const {wallFaces,mountWall,mountFloorMosaic}=require('./surfaceArtPlacement');
const RoomPlanOrnamentPass = require('./roomPlanOrnamentPass');
const { roofStyle } = require('./sceneRoofs');
const { appearanceKind } = require('./undergroundEnvironments');

const SPRITE_DIR = process.env.HOLODEK_SPRITE_DIR || path.join(__dirname, '../sid/sprites');
const LIBRARY_FILE = path.join(SPRITE_DIR, '_library.json');
const SCENE_GFX_VERSION = 4; // Native genre sprites replace generic primitive stand-ins.
const OUT_SIZE = 320;

function ensureDir(d) { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); }
function hash(s) {
  let h = 2166136261;
  const t = String(s);
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
function safeKey(k) { return String(k).replace(/[^0-9a-z,_-]/gi, '_'); }

// ---------------- sprite library ----------------
let libraryCache = null;
function loadLibrary() {
  if (libraryCache) return libraryCache;
  try { libraryCache = JSON.parse(fs.readFileSync(LIBRARY_FILE, 'utf8')); } catch (_) { libraryCache = {}; }
  return libraryCache;
}
function saveLibrary() {
  try { ensureDir(SPRITE_DIR); fs.writeFileSync(LIBRARY_FILE, JSON.stringify(libraryCache || {}, null, 2)); } catch (e) { console.warn('[SceneGfx] library save failed', e.message); }
}

/**
 * Return a URL for a sprite described by `descriptor`; draws it only if no identical sprite
 * exists yet. `filePrefix` keeps the catalog naming (custom_<type>_..., scene_floor_...).
 */
function librarySprite(descriptor, filePrefix, paint) {
  const lib = loadLibrary();
  const key = hash(JSON.stringify({ v: SCENE_GFX_VERSION, ...descriptor }));
  const existing = lib[key];
  if (existing && fs.existsSync(path.join(SPRITE_DIR, existing))) {
    return { url: `/sid/sprites/${existing}`, file: existing, reused: true };
  }
  const file = `${filePrefix}_${key}.png`;
  const canvas = createCanvas(OUT_SIZE, OUT_SIZE);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  paint(ctx);
  ensureDir(SPRITE_DIR);
  fs.writeFileSync(path.join(SPRITE_DIR, file), canvas.toBuffer());
  lib[key] = file;
  saveLibrary();
  return { url: `/sid/sprites/${file}`, file, reused: false };
}

// ---------------- materials for props ----------------
const PROP_MATERIAL_WORDS = {
  marble: /marble|alabaster/, obsidian: /obsidian|black glass|basalt/, bone: /\bbone|skull|ivory/,
  gold: /gold|gilded|golden/, metal: /iron|steel|bronze|brass|metal/, wood: /wood|oak|timber/,
  crystal: /crystal|quartz|amethyst/, ice: /\bice\b|frozen|icy/, ash: /\bash|charred|soot|burnt|scorched/,
  rust: /rust/, stone: /stone|granite/
};
const PROP_MATERIAL_FROM_ROOM = { stone: 'stone', marble: 'marble', bone: 'bone', obsidian: 'obsidian', ash: 'ash', ice: 'ice', crystal: 'crystal', metal: 'metal', brick: 'stone', sand: 'stone', sandstone: 'stone', earth: 'stone', roots: 'stone', wood: 'stone', flesh: 'bone', lava: 'obsidian' };
// Landmark types whose material is intrinsic (a bookshelf is wood whatever the walls are).
const INTRINSIC = new Set(['bookshelf', 'table', 'chest', 'barrel', 'crate', 'bed', 'pew', 'cage', 'chains', 'gate', 'brazier', 'tree', 'dead_tree', 'bone_pile', 'crystal_cluster', 'banner', 'tent', 'mushroom', 'ash_flora', 'campfire', 'torch_stand', 'candelabra', 'bridge']);

function landmarkMaterial(spec, landmark) {
  const key = resolveLandmarkDrawer(landmark.type);
  if (INTRINSIC.has(key)) return null; // renderSceneProps default
  const text = String(spec?.source?.description || '').toLowerCase();
  const label = String(landmark.label || landmark.type).toLowerCase();
  // material word in the same clause as the landmark ("a marble altar", "statues of black obsidian")
  const idx = text.indexOf(label);
  if (idx >= 0) {
    const clause = text.slice(Math.max(0, idx - 30), idx + label.length + 30).split(/[.;]/).find(c => c.includes(label)) || '';
    for (const [mat, re] of Object.entries(PROP_MATERIAL_WORDS)) if (re.test(clause)) return mat;
  }
  if (landmark.condition && landmark.condition.includes('burnt')) return 'ash';
  return PROP_MATERIAL_FROM_ROOM[spec.wallMaterial] || 'stone';
}

// ---------------- textures ----------------
function coverList(spec) {
  return (spec.groundCover || []).filter(g => (g.strength || 1) >= 0.3).map(g => g.type).slice(0, 3);
}

/**
 * Replace the room's floor/wall textures with material-aware ones and redraw every custom
 * landmark with a dedicated pixel-art drawer. Adds custom tiles for landmarks the LLM missed.
 */
function applySceneGraphics(dungeon, spec, { geoKey, customTiles }) {
  if (!dungeon || !spec) return { textures: [], landmarks: [] };
  require('./genreAssetPolicy').restrictScene(spec);
  const report = { textures: [], landmarks: [] };
  const undergroundProfile = appearanceKind(spec);
  const cover = coverList(spec).filter(type => !undergroundProfile || type !== 'lava');
  const pal = { ...(spec.palette || {}), ...(dungeon.visualStyle?.palette || {}) };
  const surfaceSeed = dungeon.generation?.seed || spec.generation?.seed || spec.textHash || geoKey;
  const surfaceAppearance = undergroundProfile ? { undergroundProfile } : {};
  const defaultMaterial = undergroundProfile === 'lava_tube' ? 'obsidian' : undergroundProfile === 'ice_cave' ? 'ice' : 'stone';
  let floorMat = undergroundProfile === 'lava_tube' ? 'obsidian' : spec.floorStyleMaterial || spec.floorMaterial || (undergroundProfile ? defaultMaterial : null);
  const wallText = String(spec.source?.description || '').split(/[.;!?]/)
    .filter(s => /wall|masonry|brickwork|facade/i.test(s)).join(' ');
  let wallMat = Masonry.fromDescription(wallText) || spec.wallStyleMaterial || spec.wallMaterial || (undergroundProfile ? defaultMaterial : null);
  // world1 GENRE_ARCH: homebrew genre building style picks the materials (new texture names; CotG/fantasy -> null, unchanged).
  let arch = null;
  try { arch = require('./genreLayer').archFor({ name: spec.roomName || spec.source?.roomName || dungeon.sceneSpec?.roomName || '', roomKey: dungeon.generation?.roomKey || spec.generation?.roomKey || geoKey, seed: surfaceSeed, planarRealm: spec.worldContext?.planarRealm || dungeon.planarRealm, genreKit: dungeon.genreKit, city:spec.city }); } catch (e) { report.archError = e.message; }
  if (arch && !undergroundProfile) { floorMat = arch.floor || floorMat; wallMat = arch.wall || wallMat; dungeon.genreArch = arch; report.arch = { genre: arch.genre, zone: arch.zone, wall: arch.wall, floor: arch.floor, door: arch.door, window: arch.window, trim: arch.trim, shape: arch.shape, horror: arch.horror, corrupt: arch.corrupt }; }
  else if (arch) { dungeon.genreArch = { ...arch, wall: null, floor: null }; }
  const archOpts = dungeon.genreArch ? { window: dungeon.genreArch.window || null, trim: dungeon.genreArch.trim || null, taint: dungeon.genreArch.taint || 0 } : null;
  const roof = roofStyle(spec) || (dungeon.genreArch?.ceiling && !undergroundProfile ? (dungeon.genreArch.ceiling === 'wood' ? 'timber' : 'stone') : null);
  if (roof) {
    const genre = require('./settingLayer').current() ? dungeon.genreArch?.genre || dungeon.genreKit?.genre : null;
    const ceiling = genre && require('../assets/genreCeilings').PROFILES[genre];
    const material = ceiling?.material || (dungeon.genreArch?.ceiling && !undergroundProfile ? dungeon.genreArch.ceiling : roof === 'timber' ? 'wood' : (wallMat || 'stone'));
    const r = librarySprite({ kind: 'ceiling', undersideVersion: 4, genre, material, style: roof, palette: pal, seed: surfaceSeed }, `scene_ceiling_${material}`,
      ctx => drawRoofSurface(ctx, createCanvas, { genre, material, palette: pal, style: roof, seed: surfaceSeed }));
    dungeon.tiles.ceiling = { url: r.url };
    if (ceiling) dungeon.genreCeiling = { version: 1, genre, pattern: ceiling.pattern, material };
    report.textures.push({ tile: 'ceiling', material, style: roof, reused: r.reused });
  }

  if (floorMat && hasMaterial('floor', floorMat) || cover.length || (spec.scatter || []).length) {
    const material = floorMat && hasMaterial('floor', floorMat) ? floorMat : 'stone';
    const floorPalette = dungeon.visualStyle?.floorPalette || { primary: pal.floorPrimary || pal.primary, secondary: pal.floorSecondary || pal.secondary, highlight: pal.highlight, shadow: pal.shadow };
    const style = dungeon.visualStyle?.floor || {};
    const scatter = spec.scatter || [];
    const fArch = archOpts ? { taint: archOpts.taint } : null;
    const r = librarySprite({ kind: 'floor', appearanceVersion: 2, ...surfaceAppearance, material, cover, palette: floorPalette, scatter, style, seed: surfaceSeed, ps: spec.paletteStrength || 0, ...(fArch ? { arch: fArch } : {}) }, `scene_floor_${material}`,
      ctx => drawSceneSurface(ctx, createCanvas, 'floor', { ...surfaceAppearance, material, palette: floorPalette, groundCover: cover, scatter, style, seed: surfaceSeed, paletteStrength: spec.paletteStrength, genreArch: fArch }));
    dungeon.tiles.floor = { ...(dungeon.tiles.floor || {}), url: r.url };
    report.textures.push({ tile: 'floor', material, ...surfaceAppearance, pattern: style.pattern || null, seed: surfaceSeed, cover, reused: r.reused });
  }
  if (wallMat && hasMaterial('wall', wallMat)) {
    const wallCover = cover.filter(c => ['water', 'moss', 'ash', 'blood', 'cobweb', 'snow', 'ice'].includes(c));
    const decals = spec.decals || [];
    const style = dungeon.visualStyle?.wall || {};
    const r = librarySprite({ kind: 'wall', appearanceVersion: 2, ...surfaceAppearance, material: wallMat, cover: wallCover, palette: pal, decals, style, seed: surfaceSeed, ps: spec.paletteStrength || 0, ...(archOpts ? { arch: archOpts } : {}) }, `scene_wall_${wallMat}`,
      ctx => drawSceneSurface(ctx, createCanvas, 'wall', { ...surfaceAppearance, material: wallMat, palette: pal, groundCover: wallCover, decals, style, seed: surfaceSeed, paletteStrength: spec.paletteStrength, genreArch: archOpts }));
    dungeon.tiles.wall = { ...(dungeon.tiles.wall || {}), url: r.url };
    report.textures.push({ tile: 'wall', material: wallMat, ...surfaceAppearance, cover: wallCover, reused: r.reused });
  }

  if (dungeon.genreArch?.door && hasMaterial('wall', dungeon.genreArch.door)) { // genre door (new texture; the door tile's other fields are kept)
    const material = dungeon.genreArch.door, dArch = archOpts ? { taint: archOpts.taint } : null;
    const r = librarySprite({ kind: 'door', material, palette: pal, seed: surfaceSeed, ...(dArch ? { arch: dArch } : {}) }, `scene_door_${material}`,
      ctx => drawSceneSurface(ctx, createCanvas, 'wall', { material, palette: pal, seed: surfaceSeed, paletteStrength: .2, genreArch: dArch }));
    dungeon.tiles.door = { ...(dungeon.tiles.door || {}), url: r.url };
    report.textures.push({ tile: 'door', material, reused: r.reused });
  }
  // Landmarks: make sure each spec landmark has a custom tile, then draw it.
  const tiles = Array.isArray(customTiles) ? customTiles : (dungeon.customTiles = []);
  const lightColor = spec.lighting && spec.lighting.color;
  const glowFromLight = spec.lighting && ['magic', 'crystal', 'fungus', 'sickly'].includes(spec.lighting.primary);
  for (const lm of spec.landmarks || []) {
    if (lm.type === 'pillar') continue; // uses the built-in cylinder pillar tile
    const drawer = resolveLandmarkDrawer(lm.type);
    const shape = selectVoxelShape(lm.type, lm.assembly, lm.prim);
    let idx = tiles.findIndex(t => t && t.type && (t.type === lm.type || (!shape && !lm.prim && drawer && resolveLandmarkDrawer(t.type) === drawer)));
    if (idx < 0) {
      tiles.push({ type: lm.type, procedure: {}, spriteSpec: null, fromSceneSpec: true });
      idx = tiles.length - 1;
    }
    const tile = tiles[idx];
    tile.name = `custom_${tile.type}_${idx}`;
    tile.sceneLandmark = { type: lm.type, count: lm.count, condition: lm.condition || [], label: lm.label, prim: lm.prim || null, assembly: lm.assembly || (lm.prim && lm.prim.assembly) || null, sculpture:lm.sculpture || null,shrine:lm.shrine || null,inscription:lm.inscription || null };
  }
  tiles.forEach((tile, idx) => {
    if (!tile || !tile.type) return;
    const prim = tile.sceneLandmark && tile.sceneLandmark.prim;
    const shape = selectVoxelShape(tile.type, tile.sceneLandmark?.assembly, prim);
    const piece = architecture[shape] || vegetation[shape] || biomeProps[shape];
    const drawer = vegetation[shape] ? shape : piece?.drawer || resolveLandmarkDrawer(tile.type) || (prim ? '_primitive' : null);
    if (!drawer) return; // keep the LLM-procedure sprite for unknown types
    const lm = tile.sceneLandmark || (spec.landmarks || []).find(l => resolveLandmarkDrawer(l.type) === drawer) || { type: tile.type, condition: [] };
    const sculpture=shape==='statue'?SculptureForms.normalize(SculptureForms.visualSpec({label:lm.label||'Ancient statue',form:'human',pose:'contrapposto',head:'bare',robe:'pleated',attribute:'none',workmanship:'carved',...(lm.sculpture||{})})):null;
    const condition = Array.from(new Set([...(lm.condition || []), ...(glowFromLight && ['obelisk', 'crystal_cluster', 'portal', 'statue'].includes(drawer) ? ['glowing'] : [])]));
    const material = piece?.material === 'stone' && Masonry.names.includes(wallMat) ? wallMat : piece?.material || landmarkMaterial(spec, lm);
    const name = `custom_${tile.type}_${idx}`;
    tile.name = name;
    const assembly = (tile.sceneLandmark && tile.sceneLandmark.assembly) || (prim && prim.assembly) || null;
    const descriptor = { kind: 'landmark', drawer, voxelShape: shape || null, material, condition: condition.slice().sort(), light: lightColor || null, accent: pal.highlight || null, prim: prim || null, assembly,sculpture,
      ...(lm.inscription?{inscriptionMotif:lm.inscription.motif}: {}), ...(lm.shrine?{shrine:lm.shrine}: {}) };
    const r = librarySprite(descriptor, `custom_${assembly ? 'asm_' + assembly.kit + '_' + assembly.state : (prim ? 'prim_' + prim.shape : drawer)}`, ctx => {
      if (require('../assets/genreKits').has(shape)) {
        require('../assets/genreKits').paint(ctx, shape, 0, 0, OUT_SIZE, OUT_SIZE); return;
      }
      if (require('./worldFlags').on('ARCHITECTURE_EXPANSION') && require('../assets/genreExpansion').has(shape)) {
        require('../assets/genreExpansion').paint(ctx,shape,0,0,OUT_SIZE,OUT_SIZE); return;
      }
      drawLandmarkSprite(ctx, createCanvas, prim ? tile.type : drawer, {
        material: material || undefined, condition, light: lightColor, accent: drawer === 'portal' || drawer === 'obelisk' ? lightColor : undefined, seed: drawer, prim: prim || undefined, assembly: assembly || undefined,inscription:lm.inscription,shrine:lm.shrine
      });
    });
    const sculpted = shape==='statue' ? librarySprite({...descriptor,sculptureVersion:4},'custom_effigy',ctx=>{
      ctx.fillStyle=pal.secondary||'#b6a58c';ctx.fillRect(OUT_SIZE*.25,OUT_SIZE*.89,OUT_SIZE*.5,OUT_SIZE*.08);
      SculptureForms.paintFigure(ctx,sculpture,pal,{x:0,y:0,width:OUT_SIZE,height:OUT_SIZE*.9});
    }) : null;
    const prevSpec = dungeon.tiles[name] && dungeon.tiles[name].spriteSpec;
    dungeon.tiles[name] = {
      url: sculpted?.url || r.url,
      // Retain sprites for the map/Canvas fallback; solid props use the GPU voxel pass.
      spriteSpec: { ...landmarkSpriteSpec(drawer, prim),
        ...(piece ? { heightRatio: piece.heightRatio, baseWidth: piece.baseWidth, gridWidth: piece.baseWidth } : {}),
        ...(prim?.color ? { palette: { primary: prim.color, ...(prim.color2 ? { secondary: prim.color2 } : {}) } } : {}),
        ...(shape ? {
          voxelShape: shape, material: material || (/tree|oak|pine|willow|cypress|roots|stump/.test(shape) ? 'wood' : 'stone')
        } : {}),
        ...(shape==='statue'?{sculpture,voxelSeed:hash(lm.label||tile.type)}:{}),
        ...(lm.shrine?{shrine:lm.shrine}:{}),
        ...(lm.inscription?{inscription:lm.inscription}:{}),
        ...(typeof prim?.blocking === 'boolean' ? { collisionBlocking: prim.blocking } : {}),
        ...(prevSpec && prevSpec.collisionRadius ? { collisionRadius: prevSpec.collisionRadius } : {}) },
      landmark: { type: lm.type, drawer, material, condition, shape: prim ? prim.shape : null, label: lm.label || null }
    };
    report.landmarks.push({ tile: name, drawer, material, condition, voxelShape: dungeon.tiles[name].spriteSpec.voxelShape || null, reused: r.reused });
  });
  dungeon.customTiles = tiles;
  try { report.genre = require('./genreLayer').decorate(dungeon, { name: spec.roomName || spec.source?.roomName, planarRealm: spec.worldContext?.planarRealm || dungeon.planarRealm, genreKit: dungeon.genreKit }, { geoKey })?.genre || null; } catch (e) { report.genreError = e.message; }
  return report;
}

// ---------------- landmark placement ----------------
const WALKABLE = new Set(['floor', 'door']);
function isWalkable(cell) { return !!cell && WALKABLE.has(cell.tile); }

function bfsCount(cells, w, h, sx, sy) {
  const seen = new Uint8Array(w * h);
  const q = [sx + sy * w];
  if (!isWalkable(cells[`${sx},${sy}`])) return { count: 0, seen };
  seen[q[0]] = 1;
  let head = 0;
  while (head < q.length) {
    const i = q[head++];
    const x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = nx + ny * w;
      if (seen[j]) continue;
      if (!isWalkable(cells[`${nx},${ny}`])) continue;
      seen[j] = 1; q.push(j);
    }
  }
  return { count: q.length, seen };
}

function nearDoor(cells, x, y) {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const c = cells[`${x + dx},${y + dy}`];
    if (c && (c.tile === 'door' || c.door)) return true;
  }
  return false;
}
function openNeighbours(cells, x, y) {
  let n = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    if (isWalkable(cells[`${x + dx},${y + dy}`])) n++;
  }
  return n;
}

/**
 * Place every spec landmark `count` times (minus ones the blueprint already placed).
 * Rules: walkable floor cell reachable from the start, >= 2 cells from the start, not next
 * to a door, in open space (>= 6 open neighbours, so corridors stay clear), and placing it
 * must not disconnect any walkable cell. Altars / thrones / sarcophagi go to the far end of
 * the room; statues flank the altar; everything else is spread out.
 */

// When the level designer authored intact supports with placement "rows", target those rows along the
// main approach sightline inside the approach room (paired left/right of the center aisle). This only
// positions supports the LLM asked to place in rows; it never adds supports or changes other placements.
function approachColonnadeTarget(dungeon, lm, have, want, candidates, aisleKeys) {
  const anchors = dungeon && dungeon.spatialAnchors;
  const rooms = Array.isArray(dungeon && dungeon.indoorRooms) ? dungeon.indoorRooms : [];
  if (!anchors || !anchors.indoor || !anchors.sightline || !rooms.length) return null;
  const text = String(lm.type || '') + ' ' + String(lm.label || '');
  const columnLike = /pillar|column/.test(String(lm.type || '')) || (lm.prim && lm.prim.shape === 'column');
  if (!columnLike || /broken|fallen|fragment|skeletal|ruin|collapsed|drum/.test(text)) return null;
  const { entranceIndex, approachIndex, destinationIndex } = anchors;
  if (approachIndex === entranceIndex && destinationIndex === entranceIndex) return null;
  const room = rooms[approachIndex];
  if (!room) return null;
  const line=anchors.approachSightline||anchors.sightline;
  const from = line.from, to = line.to;
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
  if (!(len >= 3)) return null;
  const ux = dx / len, uy = dy / len, px = -uy, py = ux;
  const shortSide = Math.min(room.w, room.h);
  const offset = Math.max(2.5, Math.min(5, Math.floor(shortSide / 2) - 1.5));
  const pairs = Math.max(1, Math.ceil(want / 2));
  const slot = Math.floor(have / 2), side = have % 2 ? 1 : -1;
  const t = pairs === 1 ? 0.5 : 0.2 + 0.6 * (slot / (pairs - 1));
  const ax = from.x + dx * t, ay = from.y + dy * t;
  const tx = ax + px * side * offset, ty = ay + py * side * offset;
  const inside = p => p.x >= room.x && p.y >= room.y && p.x < room.x + room.w && p.y < room.y + room.h;
  let best = null, bestScore = Infinity;
  for (const p of candidates) {
    if (!inside(p) || aisleKeys.has(p.x + ',' + p.y)) continue;
    const vx = p.x - from.x, vy = p.y - from.y;
    const lat = vx * px + vy * py;
    if (Math.sign(lat) !== side || Math.abs(lat) < 2) continue;
    const score = Math.hypot(p.x - tx, p.y - ty);
    if (score < bestScore) { bestScore = score; best = p; }
  }
  return bestScore <= 3.5 ? best : null;
}

function placeSceneLandmarks(dungeon, spec) {
  const placed = [];
  if (!dungeon || !spec || !dungeon.cells || !dungeon.layout) return { placed, missing: [] };
  const { width: w, height: h } = dungeon.layout;
  const cells = dungeon.cells;
  const sx = dungeon.start.x, sy = dungeon.start.y;
  const tiles = dungeon.customTiles || [];
  const missing = [];
  // stable pseudo-random from the room text so placement is reproducible
  let seed = parseInt(hash(`${spec.generation?.seed || spec.textHash}|place`), 16) >>> 0;
  const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9E3779B9) >>> 0; return seed / 4294967296; };

  const base = bfsCount(cells, w, h, sx, sy);
  if (!base.count) return { placed, missing: (spec.landmarks || []).map(l => l.type) };
  let reachable = base.count;

  const anchors = {}; // drawer -> [{x,y}]
  const spatial=dungeon.spatialAnchors;
  const focalRoom=spatial?.mainRoute?dungeon.indoorRooms?.[spatial.destinationIndex]:null;
  const focalFeature=focalRoom&&spatial.focalFeature!=='architecture'?spatial.focalFeature:null;
  const centerAisleKeys = new Set(Array.isArray(spatial?.centerAisleKeys) ? spatial.centerAisleKeys : []);
  const Spatial=focalFeature?require('./blueprintSpatialComposition'):null;
  const all = [];
  const tileFor = (lm) => {
    if (lm.type === 'pillar') return 'pillar';
    const drawer = resolveLandmarkDrawer(lm.type);
    let idx = tiles.findIndex(t => t?.type === lm.type);
    if (idx < 0 && !lm.prim && drawer) {
      const shape = selectVoxelShape(lm.type, lm.assembly, lm.prim);
      idx = tiles.findIndex(t => t?.type && resolveLandmarkDrawer(t.type) === drawer &&
        (!shape || selectVoxelShape(t.type, t.sceneLandmark?.assembly, t.sceneLandmark?.prim) === shape));
    }
    return idx >= 0 ? `custom_${tiles[idx].type}_${idx}` : null;
  };
  // count what the blueprint already put down
  const existing = {};
  for (const [k, c] of Object.entries(cells)) {
    if (!c || !c.tile) continue;
    existing[c.tile] = (existing[c.tile] || 0) + 1;
    if (String(c.tile).startsWith('custom_') || c.tile === 'pillar') {
      const [x, y] = k.split(',').map(Number);
      all.push({ x, y });
    }
  }

  // candidate pool
  let pool = [];
  const maxD = Math.max(w, h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const c = cells[`${x},${y}`];
    if (!c || c.tile !== 'floor' || c.navigationReserved) continue;
    if (!base.seen[x + y * w]) continue;
    if (Math.max(Math.abs(x - sx), Math.abs(y - sy)) < 2) continue;
    if (nearDoor(cells, x, y)) continue;
    if (openNeighbours(cells, x, y) < 6) continue;
    pool.push({ x, y, d: Math.hypot(x - sx, y - sy) });
  }
  // outdoor maps are huge; keep placement inside the area the player actually sees first
  const viewR = spec.indoor === false ? 18 : maxD;
  const near = pool.filter(p => p.d <= viewR);
  if (near.length > 20) pool = near;

  // wall-hugging candidates (statues, vines, fungi, sand drifts, braziers): floor cells with a wall neighbour
  const isWallCell = (x, y) => { const c = cells[`${x},${y}`]; return !c || c.tile === 'wall' || c.tile === 'torch'; };
  const wallScore = (p) => [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => isWallCell(p.x + dx, p.y + dy)).length;
  let wallPool = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const c = cells[`${x},${y}`];
    if (!c || c.tile !== 'floor' || c.navigationReserved || !base.seen[x + y * w]) continue;
    if (Math.max(Math.abs(x - sx), Math.abs(y - sy)) < 2 || nearDoor(cells, x, y)) continue;
    const p = { x, y, d: Math.hypot(x - sx, y - sy) };
    if (p.d > viewR) continue;
    if (wallScore(p) >= 1) wallPool.push(p);
  }
  const rubbleIdx = tiles.findIndex(t => t && t.sceneLandmark && t.sceneLandmark.prim && ['pile', 'mound'].includes(t.sceneLandmark.prim.shape));
  const rubbleTile = rubbleIdx >= 0 ? `custom_${tiles[rubbleIdx].type}_${rubbleIdx}` : null;
  const tryPlace = (p, tileName) => {
    const key = `${p.x},${p.y}`;
    const c = cells[key];
    if (!c || c.tile !== 'floor' || c.navigationReserved || centerAisleKeys.has(key)) return false;
    const prev = { tile: c.tile, feature: c.feature };
    c.tile = tileName; c.feature = tileName;
    const after = bfsCount(cells, w, h, sx, sy);
    if (after.count !== reachable - 1) { c.tile = prev.tile; c.feature = prev.feature; return false; }
    reachable = after.count;
    return true;
  };
  const minDistTo = (p, list) => list.reduce((m, q) => Math.min(m, Math.hypot(p.x - q.x, p.y - q.y)), Infinity);

  // order: far-end anchors first, then flanking statues, then the rest
  const order = (spec.landmarks || []).slice().sort((a, b) => rank(a) - rank(b));
  function isStatueLandmark(lm, d) { return d === 'statue' || lm?.prim?.shape === 'statue' || lm?.assembly?.kit === 'statue' || !!lm?.sculpture; }
  function rank(lm) {
    if(focalFeature&&lm.type===focalFeature)return -1;
    if (lm.placement === 'far_end') return 0;
    if (lm.placement === 'rows') return 0.5;
    const d = resolveLandmarkDrawer(lm.type) || lm.type;
    if (['altar', 'throne', 'sarcophagus', 'portal', 'fountain'].includes(d)) return 0;
    if (isStatueLandmark(lm, d)) return 1;
    return 2;
  }

  for (const lm of order) {
    if (lm.fromVegetation) continue; // The bounded grove compiler places ambient vegetation as a batch.
    const tileName = tileFor(lm);
    if (!tileName) { missing.push(lm.type); continue; }
    const want = Math.max(1, lm.count || 1);
    const plannedColumn = dungeon.sceneRoof?.status === 'built' &&
      ['pillar', 'fluted_column', 'doric_column', 'ionic_column', 'corinthian_column'].includes(lm.type);
    if (plannedColumn) {
      const count = Object.values(cells).filter(c => c.tile === 'pillar' || c.architectureRole === 'roof-support' && c.feature === 'pillar').length;
      if (count < want) missing.push(`${lm.type} (${count}/${want}, architectural bays retained)`);
      continue;
    }
    let have = lm.type === 'pillar' ? Math.min(existing.pillar || 0, want) : (existing[tileName] || 0);
    const drawer = resolveLandmarkDrawer(lm.type) || lm.type;
    let guard = 0;
    while (have < want && guard++ < 40 && (pool.length || wallPool.length)) {
      let choice = null;
      const role = /sarcophag|coffin|tomb/.test(lm.type) ? 'tomb' : drawer;
      const structureAnchors = (dungeon.sceneArchitecture?.anchors || []).filter(a => a.role === role);
      if(focalFeature===lm.type&&have===0&&spatial.reveal?.point){
        const candidates=pool.filter(p=>p.x>=focalRoom.x&&p.y>=focalRoom.y&&p.x<focalRoom.x+focalRoom.w&&p.y<focalRoom.y+focalRoom.h&&!centerAisleKeys.has(`${p.x},${p.y}`));
        const target=spatial.reveal.target||spatial.destinationCenter;
        candidates.sort((a,b)=>Math.hypot(a.x-target.x,a.y-target.y)-Math.hypot(b.x-target.x,b.y-target.y));
        choice=candidates.find(p=>Spatial.featureSightline(dungeon,spatial.reveal.point,p).clear)||null;
      }
      if (!choice&&structureAnchors.length) {
        const anchor = structureAnchors[have % structureAnchors.length];
        choice = pool.slice().sort((a, b) => Math.hypot(a.x - anchor.x, a.y - anchor.y) - Math.hypot(b.x - anchor.x, b.y - anchor.y))[0] || null;
      }
      if (choice) { /* The room plan provides a physical destination for this landmark. */ }
      else if (lm.placement === 'rows') {
        // colonnade / arcade: two parallel rows along the room's long axis, evenly spaced (multi-cell structure)
        const horiz = w >= h;
        // LLM asked for rows of intact supports: align those rows with the main approach sightline
        // inside the approach room so the pairs flank the route to the threshold. Other placements are untouched.
        const approachRows = approachColonnadeTarget(dungeon, lm, have, want, pool.concat(wallPool), centerAisleKeys);
        if (approachRows) choice = approachRows;
        else {
        const lineA = Math.round((horiz ? h : w) / 3), lineB = Math.round((horiz ? h : w) * 2 / 3);
        const along = (p) => (horiz ? p.x : p.y), across = (p) => (horiz ? p.y : p.x);
        const step = Math.max(2, Math.floor((horiz ? w : h) / (Math.ceil(want / 2) + 1)));
        const slot = Math.floor(have / 2) + 1, line = have % 2 ? lineB : lineA;
        const target = slot * step;
        choice = (wallPool.concat(pool)).filter(p => Math.abs(across(p) - line) <= 1 && pool.concat(wallPool).includes(p))
          .sort((a, b) => Math.abs(along(a) - target) + Math.abs(across(a) - line) * 0.5 - Math.abs(along(b) - target) - Math.abs(across(b) - line) * 0.5)[0] || null;
        }
      } else if (lm.placement === 'walls' || lm.placement === 'corners') {
        const src = wallPool.filter(p => minDistTo(p, all) >= 2);
        if (src.length) choice = lm.placement === 'corners' ? src.sort((a, b) => wallScore(b) - wallScore(a))[0] : src[Math.floor(rnd() * src.length)];
      } else if (lm.placement === 'center' && !anchors[lm.type]) {
        const cx0 = w / 2, cy0 = h / 2;
        choice = pool.slice().sort((a, b) => Math.hypot(a.x - cx0, a.y - cy0) - Math.hypot(b.x - cx0, b.y - cy0))[0] || null;
      }
      if (choice) { /* placement hint chose */ } else if (rank(lm) === 0) {
        // far end: the farthest candidate in the start's column band, else farthest overall
        const band = pool.filter(p => Math.abs(p.x - sx) <= Math.max(2, w * 0.15));
        const src = band.length ? band : pool;
        choice = src.reduce((a, b) => (b.d > a.d ? b : a));
        if (have > 0) choice = src.filter(p => minDistTo(p, anchors[drawer] || []) >= 3).sort((a, b) => b.d - a.d)[0] || choice;
      } else if (isStatueLandmark(lm, drawer) && (anchors.altar || anchors.throne || anchors.sarcophagus)) {
        const a = (anchors.altar || anchors.throne || anchors.sarcophagus)[0];
        const side = have % 2 === 0 ? -1 : 1;
        const ring = 2 + Math.floor(have / 2);
        choice = pool.filter(p => Math.abs(p.y - a.y) <= 1 && Math.sign(p.x - a.x) === side && Math.abs(p.x - a.x) >= ring)
          .sort((p, q) => Math.abs(p.x - a.x) - Math.abs(q.x - a.x))[0] || null;
      }
      if (!choice) {
        // spread: best of a random sample by distance to other landmarks, mid-range from start
        let best = null, bestScore = -Infinity;
        for (let i = 0; i < 160 && pool.length; i++) {
          const p = pool[Math.floor(rnd() * pool.length)];
          const sep = Math.min(6, minDistTo(p, all));
          const mid = -Math.abs(p.d - Math.min(viewR, maxD) * 0.45) * 0.15;
          const score = sep + mid + rnd() * 0.5;
          if (score > bestScore) { bestScore = score; best = p; }
        }
        choice = best;
      }
      pool = pool.filter(p => p !== choice);
      wallPool = wallPool.filter(p => p !== choice);
      if (!choice) break;
      if (!tryPlace(choice, tileName)) continue;
      if(focalFeature===lm.type&&have===0&&spatial.reveal?.point&&focalRoom&&choice.x>=focalRoom.x&&choice.y>=focalRoom.y&&choice.x<focalRoom.x+focalRoom.w&&choice.y<focalRoom.y+focalRoom.h){
        const view=Spatial.featureSightline(dungeon,spatial.reveal.point,choice);
        if(view.clear){
          spatial.reveal.featurePoint={x:choice.x,y:choice.y};spatial.reveal.featureSightline=view.aisleCells.slice(0,-1);
          for(const key of spatial.reveal.featureSightline)centerAisleKeys.add(key);
          spatial.centerAisleKeys=[...centerAisleKeys];
        }
      }
      // collapsed pillars spill a fallen drum into a neighbouring cell (multi-cell structure)
      if (lm.prim && lm.prim.shape === 'broken_column' && rubbleTile) {
        const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: choice.x + dx, y: choice.y + dy }))
          .find(q => pool.some(p => p.x === q.x && p.y === q.y) || wallPool.some(p => p.x === q.x && p.y === q.y));
        if (nb && tryPlace(nb, rubbleTile)) { placed.push({ type: 'fallen_drum', tile: rubbleTile, x: nb.x, y: nb.y }); all.push(nb); }
      }
      have++;
      (anchors[drawer] = anchors[drawer] || []).push(choice);
      all.push(choice);
      // keep a one-cell walkway around each landmark
      pool = pool.filter(p => Math.max(Math.abs(p.x - choice.x), Math.abs(p.y - choice.y)) > 1);
      wallPool = wallPool.filter(p => Math.max(Math.abs(p.x - choice.x), Math.abs(p.y - choice.y)) > 1);
      placed.push({ type: lm.type, tile: tileName, x: choice.x, y: choice.y, ...(lm.label ? { label: lm.label } : {}) });
    }
    if (have < want) missing.push(`${lm.type} (${have}/${want})`);
  }
  dungeon.sceneLandmarks = placed;
  return { placed, missing };
}

// ---------------- Objects in Room: pickable floor items ----------------
/**
 * Put every "Objects in Room" entry on its own reachable floor cell (items do not block movement).
 * dungeon.sceneObjects = [{ id, name, type, magic, x, y }]; the client draws them in the 2D combat map and as
 * billboards in the 3D view, and hides any whose name is no longer in the console's Objects in Room list.
 * Prefers cells next to the room's anchor landmark (altar, throne...) for the first, most magical item, then
 * spreads the rest at mid distance from the start, >= 2 cells apart, never on the start cell or in a doorway.
 */
function placeSceneObjects(dungeon, spec) {
  const out = [];
  if (!dungeon || !dungeon.cells || !dungeon.layout || !spec) return out;
  const items = (spec.props || []).filter(p => p && p.name);
  if (!items.length) { dungeon.sceneObjects = out; return out; }
  const { width: w, height: h } = dungeon.layout;
  const cells = dungeon.cells;
  const sx = dungeon.start ? dungeon.start.x : 1, sy = dungeon.start ? dungeon.start.y : 1;
  const reach = bfsCount(cells, w, h, sx, sy);
  let seed = parseInt(hash(`${spec.generation?.seed || spec.textHash}|objects`), 16) >>> 0;
  const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9E3779B9) >>> 0; return seed / 4294967296; };
  const viewR = spec.indoor === false ? 12 : Math.max(w, h);
  let pool = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const c = cells[`${x},${y}`];
    if (!c || c.tile !== 'floor' || !reach.seen[x + y * w]) continue;
    const d = Math.hypot(x - sx, y - sy);
    if (d < 2 || d > viewR || nearDoor(cells, x, y)) continue;
    pool.push({ x, y, d });
  }
  if (!pool.length) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (reach.seen[x + y * w] && (x !== sx || y !== sy)) pool.push({ x, y, d: Math.hypot(x - sx, y - sy) });
  }
  const anchor = (dungeon.sceneLandmarks || []).find(p => /altar|throne|sarcophag|pedestal|shrine/.test(String(p.type)));
  const sorted = items.slice().sort((a, b) => (b.magic || 0) - (a.magic || 0));
  const taken = [];
  const farFrom = (p) => taken.reduce((m, q) => Math.min(m, Math.hypot(p.x - q.x, p.y - q.y)), 9);
  sorted.forEach((it, i) => {
    if (!pool.length) return;
    let best = null, bestScore = -Infinity;
    for (const p of pool) {
      let score = Math.min(4, farFrom(p)) * 1.2 - Math.abs(p.d - Math.min(viewR, Math.max(w, h)) * 0.35) * 0.25 + rnd() * 0.8;
      if (anchor && i === 0) score = -Math.hypot(p.x - anchor.x, p.y - anchor.y) * 3 + rnd();
      if (score > bestScore) { bestScore = score; best = p; }
    }
    taken.push(best);
    pool = pool.filter(p => p !== best);
    out.push({ id: it.id, name: it.name, type: it.declaredType || it.category || '', magic: it.magic || 0, assembly: it.assembly || null, x: best.x, y: best.y });
  });
  dungeon.sceneObjects = out;
  return out;
}

// ---------------- per-coordinate reuse ----------------
function layoutKey(spec) {
  // Objects can be taken without the room changing shape, so they don't invalidate the layout.
  const s = spec && spec.source ? spec.source : {};
  return hash(`${SCENE_GFX_VERSION}|${s.roomName || ''}|${s.description || ''}|${(s.exits || []).join(',')}`);
}

function saveStoredRoom(geoKey, dungeon) {
  // Room layouts are authoritative from the active generation turn and cached in browser IndexedDB.
  // Keep this helper inert so scene building can stay without persisting server-side layout JSON.
  return false;
}

function spriteExists(url) {
  if (!url) return false;
  const rel = String(url).split('?')[0].replace(/^\/sid\/sprites\//, '');
  return fs.existsSync(path.join(SPRITE_DIR, rel));
}

/** Server-side room layout reuse is disabled; browser IndexedDB owns room layout caching. */
function loadStoredRoom(geoKey, spec) {
  return null;
}

function applySurfaceArt(dungeon,spec) {
  if(!dungeon.readables)dungeon.readables=(spec.puzzleMechanism?.readables||[]).map(r=>({...r,mechanismId:spec.puzzleMechanism.id}));
  if(!dungeon.inscriptions)dungeon.inscriptions=(spec.puzzleMechanism?.inscriptions||[]).map(r=>({...r,mechanismId:spec.puzzleMechanism.id}));
  if (dungeon.surfaceArt) return {status:'existing',count:dungeon.surfaceArt.length};
  const hasAuthoredOrnamentPlan = Array.isArray(dungeon?.blueprint?.ornamentPlan?.items) && dungeon.blueprint.ornamentPlan.items.length > 0 ||
    Array.isArray(spec?.ornamentPlan?.items) && spec.ornamentPlan.items.length > 0;
  const rawPlanArt = SurfaceArt.plan(spec);
  const authoredRoomArtLabels = new Set((spec?.puzzleMechanism?.roomArt || []).map(a => a?.label).filter(Boolean));
  const art = (hasAuthoredOrnamentPlan
    ? rawPlanArt.filter(a => a.puzzleClue || authoredRoomArtLabels.has(a.label))
    : rawPlanArt
  ).sort((a,b)=>Number(!!b.puzzleClue)-Number(!!a.puzzleClue));
  const placed=[],{width:w,height:h}=dungeon.layout;
  const reach=bfsCount(dungeon.cells,w,h,dungeon.start.x,dungeon.start.y),used=new Set();
  const anchor=dungeon.physicalPuzzle?.fixtures.find(f=>f.id==='plaque')?.key.split(',').map(Number) || [dungeon.start.x,dungeon.start.y];
  const candidates=[];
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const key=`${x},${y}`,c=dungeon.cells[key];
    if(!reach.seen[x+y*w]||c?.tile!=='floor'||c.feature||c.navigationReserved||c.exit||c.interactable)continue;
    candidates.push({x,y,key,d:Math.hypot(x-anchor[0],y-anchor[1])});
  }
  candidates.sort((a,b)=>a.d-b.d);
  const walls=wallFaces(dungeon,candidates),groups=new Map(),centers=[];
  for(const row of art){
    let mount=null;
    if(row.surface==='object')for(const [key,cell] of Object.entries(dungeon.cells)){
      const tile=dungeon.tiles[cell.tile],s=tile?.spriteSpec;
      const altar=s?.voxelShape==='altar'||SculptureForms.altarTypes.includes(s?.voxelShape);
      if(s?.voxelShape!=='statue'&&!altar||used.has(key))continue;
      const[x,y]=key.split(',').map(Number),width=s.baseWidth||.85,base=cell.floorHeight||0;
      const height=cell.structureHeight??Math.max(.5,((cell.ceilHeight??base+2)-base)*(s.heightRatio||1));
      mount={key,axis:'y',sign:-1,surface:'object',position:{x:x+.5-width*(altar?.2:.35),y:y+.5-width*(altar?.24:.325),z:base+(altar?height*.26:.02)},
        size:{x:width*(altar?.4:.7),y:.02,z:height*(altar?.16:.14)}};break;
    }
    if(row.surface==='wall')mount=mountWall(walls,row,used,groups,centers);
    const floorCandidates=row.surface==='floor'?(row.puzzleClue?candidates:candidates.slice().sort((a,b)=>
      Math.hypot(a.x-dungeon.start.x,a.y-dungeon.start.y)-Math.hypot(b.x-dungeon.start.x,b.y-dungeon.start.y))):[];
    if(row.surface==='floor')mount=mountFloorMosaic(dungeon,row,floorCandidates,used);
    for(const c of row.kind==='mosaic'&&!row.puzzleClue&&row.format==='mural'?[]:floorCandidates){
      if(mount||row.surface==='object')break;
      if(used.has(c.key))continue;
      const z=dungeon.cells[c.key].floorHeight||0;
      if(row.surface==='floor'){
        if((row.puzzleClue?c.d:Math.hypot(c.x-dungeon.start.x,c.y-dungeon.start.y))>12)continue;
        const span=row.format==='mural'&&!row.puzzleClue?2:1,keys=[];
        for(let dy=0;dy<span;dy++)for(let dx=0;dx<span;dx++){
          const key=`${c.x+dx},${c.y+dy}`,cell=dungeon.cells[key];
          if(!reach.seen[c.x+dx+(c.y+dy)*w]||cell?.tile!=='floor'||used.has(key)||cell.feature||cell.exit||cell.interactable||cell.navigationReserved||Math.abs((cell.floorHeight||0)-z)>.01)continue;
          keys.push(key);
        }
        if(keys.length!==span*span)continue;
        mount={key:c.key,keys,axis:'y',sign:-1,surface:'floor',position:{x:c.x+.05,y:c.y+.05,z:z+.01},size:{x:span-.1,y:span-.1,z:.02}};break;
      }
    }
    // A physical clue always has a readable freestanding plaque even without a suitable wall.
    if(!mount&&row.puzzleClue){
      const f=dungeon.physicalPuzzle?.fixtures.find(f=>f.id==='plaque');
      if(f){const[x,y]=f.key.split(',').map(Number),z=dungeon.cells[f.key].floorHeight||0;
        mount={key:f.key,axis:f.axis,sign:-1,surface:'object',position:{x:x+.5-(f.axis==='x'?.24:.22),y:y+.5-(f.axis==='y'?.24:.22),z:z+.42},
          size:{x:f.axis==='x'?.02:.44,y:f.axis==='y'?.02:.44,z:.47}};
      }
    }
    if(!mount)continue;
    const glyphs=spec.puzzleMechanism?.glyphs || [],palette=row.kind==='fresco'||row.kind==='mosaic'&&row.style?SurfaceArt.frescoPalette(row):dungeon.visualStyle?.palette || spec.palette || {};
    if((row.carvingStyle||row.moldingStyle)&&!row.puzzleClue)mount.size[mount.surface==='floor'?'z':mount.axis]=.08;
    const r=librarySprite({kind:'surface-art',artVersion:row.kind==='mosaic'||row.kind==='fresco'?11:9,art:row,palette,glyphs},'scene_art',ctx=>SurfaceArt.paint(ctx,createCanvas,row,palette,glyphs));
    const tile=`surface_art_${hash(r.url)}`;dungeon.tiles[tile]={url:r.url};
    placed.push({...row,...mount,tile,description:row.puzzleClue?require('../assets/physicalPuzzles').clue(spec.puzzleMechanism):row.description});
    for(const key of mount.keys||[mount.key])used.add(key);
  }
  const ornamentReport = RoomPlanOrnamentPass.apply(dungeon, spec, {
    createCanvas, librarySprite, hash, candidates, walls, used, groups, centers
  });
  for (const item of ornamentReport.items) placed.push(item);
  dungeon.surfaceArt=placed;
  dungeon.floorMosaicScaleVersion=1;
  dungeon.artLamps=placed.flatMap(art=>ArtPresentation.plan(art,dungeon));
  // world1 MOLDINGS: mounted after (never instead of) the authored art, with the same wall-safety rules.
  const moldings=[];
  for(const row of SurfaceArt.moldings?.(placed,{room:spec.roomName||spec.source?.roomName||''})||[]){
    const mount=mountWall(walls,row,used,groups,centers);if(!mount)continue;
    const palette=dungeon.visualStyle?.palette||spec.palette||{};mount.size[mount.axis]=.08;
    const r=librarySprite({kind:'surface-art',artVersion:9,art:row,palette,glyphs:[]},'scene_art',ctx=>SurfaceArt.paint(ctx,createCanvas,row,palette,[]));
    const tile=`surface_art_${hash(r.url)}`;dungeon.tiles[tile]={url:r.url};
    moldings.push({...row,...mount,tile});for(const key of mount.keys||[mount.key])used.add(key);
  }
  const authoredMoldings = placed.filter(a => a.molding || a.ornamentKind === 'molding');
  if(moldings.length)dungeon.moldingArt=moldings;
  const report = {
    status:'built',
    count:placed.length,
    requested:art.length + ornamentReport.requested,
    frescoes:placed.filter(a=>a.kind==='fresco').length,
    murals:placed.filter(a=>a.kind==='fresco'&&Math.max(a.size.x,a.size.y)>1).length,
    mosaics:placed.filter(a=>a.kind==='mosaic').length,
    floorMosaics:placed.filter(a=>a.kind==='mosaic'&&a.surface==='floor').length,
    wallMosaics:placed.filter(a=>a.kind==='mosaic'&&a.surface==='wall').length,
    reliefs:placed.filter(a=>a.kind==='relief'&&!a.molding&&a.ornamentKind!=='molding').length,
    inscriptions:placed.filter(a=>a.kind==='inscription').length,
    moldings:moldings.length + authoredMoldings.length,
    ornamentPass: {
      status: ornamentReport.status,
      requested: ornamentReport.requested,
      placed: ornamentReport.placed,
      mosaics: ornamentReport.mosaics,
      floorMosaics: ornamentReport.floorMosaics,
      wallMosaics: ornamentReport.wallMosaics,
      reliefs: ornamentReport.reliefs,
      frescoes: ornamentReport.frescoes,
      inscriptions: ornamentReport.inscriptions,
      moldings: ornamentReport.moldings,
      byRoom: ornamentReport.byRoom
    }
  };
  console.info('[SurfaceArt]', JSON.stringify(report));
  return report;
}
function rebuildSceneGraphics(dungeon, geoKey) {
  const spec = dungeon.sceneSpec;
  if (!spec) return;
  // applySceneGraphics also prepares tile definitions. Work on a disposable
  // drawing copy and copy back URLs only, never overwrite gameplay/voxel state.
  const drawing = JSON.parse(JSON.stringify({ tiles: dungeon.tiles, customTiles: dungeon.customTiles,
    visualStyle: dungeon.visualStyle, generation: dungeon.generation, genreKit: dungeon.genreKit,
    genreArch: dungeon.genreArch, classification: dungeon.classification }));
  applySceneGraphics(drawing, spec, { geoKey, customTiles: drawing.customTiles });
  if (drawing.genreCeiling) dungeon.genreCeiling = drawing.genreCeiling;
  for (const [name, tile] of Object.entries(drawing.tiles)) if (dungeon.tiles[name]) dungeon.tiles[name].url = tile.url;
  for (const art of [...(dungeon.surfaceArt || []), ...(dungeon.moldingArt || [])]) {
    const glyphs = spec.puzzleMechanism?.glyphs || [];
    const palette = art.kind === 'fresco' || art.kind === 'mosaic' && art.style ? SurfaceArt.frescoPalette(art) : dungeon.visualStyle?.palette || spec.palette || {};
    const r = librarySprite({ kind: 'restored-art', version: art.kind === 'mosaic' || art.kind === 'fresco' ? 2 : 1, art, palette, glyphs }, 'scene_art', ctx => SurfaceArt.paint(ctx, createCanvas, art, palette, glyphs));
    if (dungeon.tiles[art.tile]) dungeon.tiles[art.tile].url = r.url;
  }
}
module.exports = { applySceneGraphics, applySurfaceArt, rebuildSceneGraphics, placeSceneLandmarks, placeSceneObjects, saveStoredRoom, loadStoredRoom, layoutKey, SCENE_GFX_VERSION };
