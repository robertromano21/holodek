'use strict';
const C = require('./generationContracts');
const Spatial = require('./blueprintSpatialComposition');
const OrnamentPass = require('./roomPlanOrnamentPass');
const { isNaturalUnderground } = require('./undergroundEnvironments');
const num = (minimum, maximum) => ({ type: Number, minimum, maximum });
const xy = { x: num(0, 1), y: num(0, 1) }, rectangle = { ...xy, w: num(.03, .8), h: num(.03, .8) };
const roof = ['stone', 'barrel', 'groin', 'ribbed', 'fan', 'coffered', 'timber', 'hammerbeam', 'boarded', 'gold-coffered', 'pendentive', 'squinch', 'domed'];
const modules = ['portico', 'colonnade', 'vaulted_bay', 'rotunda_section', 'sanctuary', 'courtyard', 'terrace', 'raised_gallery', 'staircase',
  'cloister', 'apsidal_chapel', 'switchback_stair', 'split_raised_gallery', 'temple', 'basilica', 'rotunda', 'bathhouse', 'castle', 'catacomb', 'ruins', 'forum', 'domus', 'villa', 'warehouse', 'insula', 'infrastructure'];
function list(item, min, max = min) { return { type: C.list(item), minItems: min, maxItems: max }; }

function dryRunPostRepack(result, { size, classification, sceneSpec, generation }) {
  const grid = Math.max(32, Math.min(192, Math.round(Number(size) || 64)));
  const virtualDungeon = {
    layout: { width: grid, height: grid },
    start: { x: Math.floor(grid / 2), y: Math.floor(grid * 0.75) },
    cells: {},
    tiles: {},
    classification: classification || { indoor: true },
    sceneSpec: sceneSpec || {},
    blueprint: result,
    generation: generation || { seed: result.seed || 'spatial-check' }
  };
  try {
    require('./indoorBlueprint').build(virtualDungeon, result.indoorPlan, {
      ...(result.base || {}),
      architecture: sceneSpec?.architecture,
      cavernVillage: sceneSpec?.worldContext?.village?.container === 'vast-cavern',
      coveredStorey: sceneSpec?.worldContext?.fortifiedFloor?.stairs?.includes('up')
    });
  } catch (error) {
    return {
      valid: false,
      issues: [{ code: 'repack-failed', stage: 'spaces', severity: 'error', message: String(error.message || error) }],
      metrics: { indoor: true, repackFailed: true },
      anchors: null
    };
  }
  const check = Spatial.validatePostRepack(virtualDungeon, {
    indoor: true,
    biome: classification?.biome,
    architecture: sceneSpec?.architecture,
    roofPolicy: result.indoorPlan?.roofPolicy
  });
  return { ...check, repackedRooms: virtualDungeon.indoorRooms || [] };
}

async function generate($, { roomDescription, puzzleDesc, classification, size, customTiles, generation, sceneSpec, enableSpatialRetry, enableOrnamentPass }) {
  const startedAt = Date.now();
  const Policy = require('./genreAssetPolicy');
  const approved = Policy.catalog(sceneSpec);
  const suite = Policy.architecturalSuite(sceneSpec);
  const scoped = approved.strict && !approved.classical;
  const roofs = scoped ? approved.roofs : suite.roofs;
  const availableModules = suite.modules;
  const availableRoles = suite.roomRoles;
  const indoor = classification?.indoor === true;
  const OUTDOOR_ONLY_PROP_IDS = new Set(['dead_tree', 'tree', 'roots', 'stump', 'thorn_bush', 'bramble_patch', 'ash_reeds']);
  const ids = (customTiles || []).map(tile => tile?.type || tile?.name).filter(id => id && (!indoor || !OUTDOOR_ONLY_PROP_IDS.has(String(id).toLowerCase())));
  const naturalUnderground = indoor && isNaturalUnderground({ indoor: true, architecture: sceneSpec?.architecture, biome: classification?.biome });
  const models = require('./gameModels'), local = require('./graveMasterStoryPrompts').isLocalPlay();
  const temple = indoor && !scoped && sceneSpec?.architecture === 'temple' && !sceneSpec?.city?.venue && models.isQwen35Model(models.snapshot().id);
  const roofPolicy = indoor && require('./indoorRoofPlan').whollyRoofless({ source: { description: roomDescription } }) ? 'open' : 'covered';
  const design = require('./genreLevelDesign');
  const profile = design.forRoom(sceneSpec || {}, { seed: generation?.seed }) || design.suiteProfile(sceneSpec || {}, { seed: generation?.seed });
  const data = { description: roomDescription, indoor, size, biome: classification?.biome, architecture: sceneSpec?.architecture,
    venue: sceneSpec?.city?.venue, floorProgram: sceneSpec?.city?.floorProgram,
    savedBuilding: sceneSpec?.city?.architecture ? { lobby: sceneSpec.city.architecture.lobby, circulation: sceneSpec.city.architecture.circulation,
      width: sceneSpec.city.architecture.plan.width, depth: sceneSpec.city.architecture.plan.depth } : undefined,
    features: classification?.features, levelFeatures: sceneSpec?.level?.layoutFeatures, exits: sceneSpec?.exits,
    levelDesign: profile ? design.directive(profile) : undefined,
    storey: sceneSpec?.worldContext?.fortifiedFloor, puzzle: sceneSpec?.puzzleMechanism ? 'Dedicated builder owns controls; reserve accessible workshop space, no duplicate devices.' : puzzleDesc };
  const templeBrief = temple ? 'TEMPLE PROGRAM: one building. Establish one main spine: smaller entrance -> broad, high nave -> taller sanctum with a distinctive vault. Attach chapels, crypts, galleries and service chambers to the nave or sanctum they serve rather than radiating most corridors from the entrance; vary side-chamber footprints and shapes while allowing paired symmetric flanking chapels. Place matched supports along the nave flanking a clear center sightline to the sanctum threshold, repeating matched intact supports as pairs on both sides of the nave sightline, with broken pillars only as accents. Make the entrance -> nave and nave -> sanctum spine corridors wider (3-4 tiles) than the side passages to chapels, crypts and galleries (2 tiles). Place a locally sized architectural section in the entrance and one in the nave or sanctum. These sections belong inside the existing building. The roof covers the interior; localized damage can leave one breach. ' : '';
  const suiteGuidance = `ARCHITECTURAL SUITE (${suite.genre}${suite.styleProfile?.label ? ' - ' + suite.styleProfile.label : ''}): Make full use of this genre's available room shapes (${suite.roomShapes.join('/')}), roof styles (${roofs.join('/')}), column orders (${suite.columns.join('/')}), architectural modules (${availableModules.slice(0, 12).join('/')}), and stepped floor elevations (e.g. a raised destination dais with ramp:true on its approach corridor, or sunken crypt/side chambers) across the floor plan rather than keeping every room flat, collapsing to one uniform room shape, or skipping colonnade/destination modules.`;
  const spatialGuidance = Spatial.promptGuidance({ indoor, biome: classification?.biome, architecture: sceneSpec?.architecture, roofPolicy, venue: sceneSpec?.city?.venue });
  const brief = `${templeBrief}${suiteGuidance} ${spatialGuidance ? spatialGuidance + ' ' : ''}Design only this room's geometry from saved facts: ${JSON.stringify(data)}. All positions and footprint dimensions are normalized 0..1; x and y are the TOP LEFT of each rectangle. A room's rectangle must not overlap another room: x+w and y+h must fit inside 1, with a gap for corridors. Allocate a small distinct footprint for each side room. For a named venue the normalized plan fills its supplied physical envelope, not the whole district. Give a temple a broad tall nave and an arena a broad competition floor; keep service rooms secondary. ${require('./cityLife').guidance(sceneSpec?.city?.venue)} Spawn (0.5,0.75) stays clear. Invent a fresh, connected layout, not the example plan. Connect every room to the entrance by real corridor links between DIFFERENT room indices; never link a room to itself or repeat links. One walkable surface per XY cell, supported stairs/ramps for elevation changes. Natural caves/mines/ice/lava tubes have solid ceilings, dry connected routes and no compulsory classical shrine. Built interiors need coherent supported architecture matching this room. A declared upper storey means no sky court. Outdoor terrain remains outdoor with distinct near/mid/far scenery and bounded buildings, never a dungeon maze. No actors, items, new exits or quest state.`;
  async function request(component, parameters, arrays, context = {}) {
    const work = async agent => {
      agent.model = $.model || 'gpt-4.1-mini';
      await agent.user(brief + '\nUNITS: x and y are normalized fractions from 0 to 1; room/building w and h are fractions from 0.03 to 0.8. base.ceil and room clearance are grid tile heights from 3 to 9. Module width and height, corridor width and path widthTiles are grid tile counts, never fractions. Honor each field\'s numeric range.\nApproved assets: ' + JSON.stringify({ genre: suite.genre, genres: suite.genres, styleLabel: suite.styleProfile?.label || null, roofs, columns: suite.columns, roomShapes: suite.roomShapes, roomRoles: availableRoles, modules: availableModules, wallStyles: suite.wallStyles, floorTreatments: suite.floorTreatments }) +
        '\nAccepted geometry to preserve: ' + JSON.stringify(context));
      return C.request(agent, { component: 'blueprint-' + component, parameters,
        localWork: { brief: brief + '\nAccepted geometry to preserve: ' + JSON.stringify(context), arrays },
        visualBounds: true, validate: value => value });
    };
    const result = require('./graveMasterStoryPrompts').isLocalPlay() && typeof $.run === 'function' ?
      await $.run(work, null, { shouldSaveToLog: false }) : await work($);
    if (!result.value) throw result.error || Error('No valid blueprint ' + component);
    return result.value;
  }
  const numberChoice = values => ({ type: Number, enum: values });
  const header = await request('concept', { base: temple ? { floor: numberChoice([0]), ceil: numberChoice([4, 5, 6]) } : { floor: num(-4, 4), ceil: num(3, 9) },
    ...(indoor ? { roomCount: { type: Number, enum: temple ? [7, 8, 9] : sceneSpec?.city?.floorProgram ? [Math.max(4, Math.min(12, sceneSpec.city.floorProgram.units + 2))] : sceneSpec?.city?.venue && ['shop', 'home', 'bar', 'clinic'].includes(sceneSpec.city.venue.type) ? [3, 4, 5] : [6, 7, 8, 9, 10, 11, 12] } } : {
      landformCount: { type: Number, enum: [2, 3, 4, 5, 6] }, buildingCount: { type: Number, enum: [0, 1, 2, 3] } }) }, {});
  let result;
  let spatialRetries = 0;
  let spatialCheck = { valid: true, issues: [], metrics: { indoor, roofed: false } };
  if (indoor) {
    const room = { ...rectangle,
      shape: C.choice(['hall', 'round', 'irregular']), clearance: num(3, 9), floor: num(-3, 3),
      roofStyle: C.choice(roofs), columnOrder: C.choice(suite.columns) };
    const templeRoom = (roles, positionsX, positionsY, widths, heights, clearances, shapes) => ({ ...room,
      role: C.choice(roles), x: numberChoice(positionsX), y: numberChoice(positionsY), w: numberChoice(widths), h: numberChoice(heights),
      shape: C.choice(shapes), clearance: numberChoice(clearances), floor: numberChoice([-1, -.5, 0, .5, 1]) });
    const sidePositions = [.06, .12, .18, .24, .42, .55, .65, .73, .81];

    async function authorSpaces(extraContext = {}) {
      const authored = temple ? await request('spaces', {
        entrance: templeRoom(['entrance'], [.3, .36, .42, .48, .54], [.67, .72, .77], [.18, .21, .24, .27], [.15, .18, .21], [4, 5], ['hall']),
        nave: templeRoom(['hall'], [.18, .24, .3, .36, .42], [.35, .4, .45, .5], [.32, .36, .4, .44], [.19, .22, .25, .28], [6, 7, 8], ['hall']),
        sanctum: templeRoom(['sanctum'], [.24, .3, .36, .42, .48], [.08, .13, .18, .23], [.23, .27, .31, .35], [.16, .19, .22, .25], [7, 8, 9], ['hall', 'round', 'irregular']),
        rooms: list(templeRoom(['chapel', 'gallery', 'crypt', 'chamber', 'shrine', 'rotunda'], sidePositions, sidePositions, [.11, .14, .17, .2], [.11, .14, .17, .2], [3, 4, 5], ['hall', 'round', 'irregular']), header.roomCount - 3)
      }, { rooms: { count: header.roomCount - 3, max: 6, batch: 2 } }, { ...header, ...extraContext }) : await request('spaces', {
        entrance: { ...room, role: C.choice(['entrance']) },
        rooms: list({ ...room, role: C.choice(availableRoles) }, header.roomCount - 1)
      }, { rooms: { count: header.roomCount - 1, max: 11, batch: 2 } }, { ...header, ...extraContext });
      return { rooms: temple ? [authored.entrance, authored.nave, authored.sanctum, ...authored.rooms] : [authored.entrance, ...authored.rooms] };
    }

    async function authorConnections(spaces, extraContext = {}) {
      const index = { type: Number, enum: Array.from({ length: spaces.rooms.length }, (_, i) => i) };
      if (temple) {
        const nonEntryLinks = spaces.rooms.flatMap((_, i) => spaces.rooms.flatMap((_, j) => i >= 1 && i < j && !(i === 1 && j === 2) ? [`${i}-${j}`] : []));
        const entryLinks = spaces.rooms.flatMap((_, j) => j >= 2 ? [`0-${j}`] : []);
        const links = [...nonEntryLinks, ...entryLinks];
        const link = { style: C.choice(['L', 'H', 'V']), width: numberChoice([4, 3]), ramp: Boolean };
        const fractions = numberChoice([0, .25, .5, .75, 1]);
        const module = (types, rooms, widths, heights) => ({ type: C.choice(types), room: numberChoice(rooms), x: fractions, y: fractions,
          width: numberChoice(widths), height: numberChoice(heights), roofStyle: C.choice(roofs) });
        const chosen = await request('connections', {
          entryLink: link, sanctumLink: link, corridors: list({ edge: C.choice(links), ...link, width: numberChoice([2, 3]) }, header.roomCount - 3, header.roomCount + 1),
          entranceSection: C.object(module(['portico', 'colonnade', 'vaulted_bay', 'courtyard', 'terrace'], [0], [5, 6, 7, 8], [5, 6, 7, 8])),
          principalSection: C.object(module(['sanctuary', 'colonnade', 'vaulted_bay', 'rotunda_section', 'cloister', 'apsidal_chapel', 'raised_gallery'], [1, 2], [7, 9, 11, 13], [7, 9, 11]))
        }, {}, { ...spaces, ...extraContext });
        return { corridors: [{ ...chosen.entryLink, fromRoom: 0, toRoom: 1 }, { ...chosen.sanctumLink, fromRoom: 1, toRoom: 2 }, ...chosen.corridors.map(({ edge, ...other }) => {
          const [fromRoom, toRoom] = edge.split('-').map(Number); return { ...other, fromRoom, toRoom };
        })], modules: [chosen.entranceSection, chosen.principalSection] };
      }
      const minMods = (!sceneSpec?.city?.venue && !naturalUnderground && availableModules.length) ? 1 : 0;
      return request('connections', {
        corridors: list({ fromRoom: index, toRoom: index, style: C.choice(['L', 'H', 'V']), width: { type: Number, enum: [2, 3, 4] }, ramp: Boolean }, header.roomCount - 1, header.roomCount + 3),
        modules: list({ type: C.choice(availableModules), room: index, ...xy, width: num(3, 25), height: num(5, 32), roofStyle: C.choice(roofs) }, minMods, 3)
      }, { corridors: { min: header.roomCount - 1, max: header.roomCount + 3, batch: 3 }, modules: { min: minMods, max: 3, batch: 1 } }, { ...spaces, ...extraContext });
    }

    let spaces = await authorSpaces();
    let routes = await authorConnections(spaces);
    const compileIndoor = () => {
      const compiled = {
        base: header.base,
        indoorPlan: {
          ...(local ? { strictDistinctRooms: true, roofPolicy } : {}),
          roomCount: header.roomCount,
          rooms: spaces.rooms,
          corridors: routes.corridors,
          modules: routes.modules,
          heightLevels: [...new Set(spaces.rooms.map(room => room.floor))]
        }
      };
      compiled.spatialComposition = Spatial.buildContract(compiled, {
        indoor: true, biome: classification?.biome, architecture: sceneSpec?.architecture,
        roofPolicy: compiled.indoorPlan.roofPolicy || roofPolicy, size
      });
      return compiled;
    };

    result = compileIndoor();

    // Post-repack validation loop: verify that spatial composition survives actual room repacking.
    // Never fall back to procedural templates; feed crisp diagnostics back to the LLM when retrying.
    if (!sceneSpec?.city?.venue && !sceneSpec?.worldContext?.village?.container) {
      const canRetry = enableSpatialRetry === true || (enableSpatialRetry !== false && C.request.name === 'request');
      spatialCheck = dryRunPostRepack(result, { size, classification, sceneSpec, generation });
      while (!spatialCheck.valid && canRetry && spatialRetries < 2) {
        spatialRetries++;
        const correction = {
          spatialCompositionErrors: spatialCheck.issues.map(i => i.message),
          instruction: 'Fix the post-repack spatial composition issues above without repeating identical footprints or radiating most corridors from the entrance.'
        };
        const needsSpaces = spatialCheck.issues.some(i => i.stage === 'spaces');
        if (needsSpaces) {
          spaces = await authorSpaces(correction);
          routes = await authorConnections(spaces, correction);
        } else {
          routes = await authorConnections(spaces, correction);
        }
        result = compileIndoor();
        spatialCheck = dryRunPostRepack(result, { size, classification, sceneSpec, generation });
      }
    }
  } else {
    const terrain = await request('terrain', { landforms: list({ kind: C.choice(['hill', 'ridge', 'mountain', 'mesa', 'butte', 'hoodoo', 'terraces', 'basin', 'cliff', 'canyon', 'thermal_basin', 'caldera']),
      ...xy, radiusX: num(.03, .7), radiusY: num(.03, .7), rise: num(1, 60), angle: num(0, 359) }, header.landformCount) },
      { landforms: { count: header.landformCount, max: 6, batch: 2 } }, header);
    const structures = await request('buildings', { buildings: list({ type: C.choice(scoped ? approved.buildings : ['temple', 'castle', 'rotunda', 'bathhouse', 'catacomb', 'ruins', 'basilica', 'forum', 'villa', 'domus', 'warehouse', 'insula']),
      ...(scoped ? {} : { variant: C.choice(['gatehouse', 'stone-keep', 'shell-keep', 'motte-bailey', 'concentric', 'watchtower']) }), ...rectangle, ruined: Boolean }, header.buildingCount) },
      { buildings: { count: header.buildingCount, max: 3, batch: 1 } }, terrain);
    const routes = await request('paths', { paths: list({ from: { type: [num(0, 1)], minItems: 2, maxItems: 2 },
      to: { type: [num(0, 1)], minItems: 2, maxItems: 2 }, widthTiles: num(3, 8), ramp: { type: Boolean, enum: [true] } }, 3, 8) },
      { paths: { min: 3, max: 8, batch: 2 } }, { ...terrain, ...structures });
    result = { base: header.base, ...terrain, ...structures, ...routes };
    result.spatialComposition = Spatial.buildContract(result, {
      indoor: false, biome: classification?.biome, architecture: sceneSpec?.architecture, roofPolicy: 'open', size
    });
  }
  if (ids.length) {
    const dressed = await request('scenery', { props: list({ type: C.choice(ids), ...xy, scale: num(.5, 1.4) }, 3, 8) },
      { props: { min: 3, max: 8, batch: 3 } }, indoor ? { rooms: result.indoorPlan.rooms } : { buildings: result.buildings });
    result.props = dressed.props;
  } else result.props = [];
  // LLM-driven room-plan ornament pass: runs with exact repacked rooms & spatial anchors.
  const canAuthorOrnaments = enableOrnamentPass === true || (enableOrnamentPass !== false && C.request.name === 'request');
  const shouldAuthorOrnaments = canAuthorOrnaments && !sceneSpec?.city?.venue && (
    (indoor && !naturalUnderground) || (!indoor && Array.isArray(result.buildings) && result.buildings.length > 0)
  );
  if (shouldAuthorOrnaments) {
    const repackedRooms = (spatialCheck.repackedRooms && spatialCheck.repackedRooms.length)
      ? spatialCheck.repackedRooms
      : (result.indoorPlan?.rooms || []);
    const roomSummary = OrnamentPass.buildRoomSummary(repackedRooms, spatialCheck.anchors || null);
    const vocab = suite.ornamentVocabulary;
    const roomIdxEnum = roomSummary.length
      ? { type: Number, enum: roomSummary.map(r => r.roomIndex) }
      : { type: Number, enum: [0] };
    const ornamentItem = {
      roomIndex: roomIdxEnum,
      placementRole: C.choice(OrnamentPass.PLACEMENT_ROLES),
      kind: C.choice(vocab.kinds),
      surface: C.choice(vocab.surfaces),
      format: C.choice(['mural', 'panel']),
      mosaicPattern: { ...C.choice(vocab.mosaicPatterns.slice(0, 12)), optional: true },
      mosaicShape: { ...C.choice(vocab.mosaicShapes), optional: true },
      carvingStyle: { ...C.choice(vocab.carvingStyles.slice(0, 16)), optional: true },
      ornamentSecond: { ...C.choice(vocab.carvingStyles.slice(0, 16)), optional: true },
      ornamentWeave: { ...C.choice(vocab.weaves), optional: true },
      carvingBorder: { ...C.choice(vocab.carvingBorders), optional: true },
      carvingDepth: { ...C.choice(['incised', 'raised']), optional: true },
      aspectRatio: { type: Number, enum: [1.5, 2, 2.5], optional: true },
      text: { ...C.text(90), optional: true },
      pigments: C.choice(vocab.pigments),
      label: C.text(72),
      description: C.text(180),
      motifs: { type: [C.text(28)], minItems: 1, maxItems: 4 }
    };
    const suiteQuotas = Policy.suiteAssetQuotas({
      suite,
      sceneSpec,
      rooms: repackedRooms,
      anchors: spatialCheck.anchors || null,
      indoor,
      architecture: sceneSpec?.architecture,
      biome: classification?.biome,
      naturalUnderground
    });
    const minOrn = Math.max(1, suiteQuotas.ornaments.min || (indoor ? 2 : 1));
    const maxOrn = Math.max(minOrn, suiteQuotas.ornaments.max || (indoor ? 8 : 3));
    const ornBrief = OrnamentPass.promptGuidance({
      indoor,
      genre: suite.genre,
      styleLabel: suite.styleProfile?.label,
      roomCount: roomSummary.length,
      anchors: spatialCheck.anchors || null,
      rooms: repackedRooms,
      quotas: suiteQuotas
    });
    const ornContext = {
      ornamentBrief: ornBrief,
      suiteQuotas: suiteQuotas.ornaments,
      roomIdentity: { name: sceneSpec?.source?.roomName || '', description: roomDescription,
        setting: sceneSpec?.worldContext?.setting || null, puzzleTheme: puzzleDesc || '' },
      roomPlan: roomSummary,
      spatialAnchors: spatialCheck.anchors ? {
        entranceIndex: spatialCheck.anchors.entranceIndex,
        approachIndex: spatialCheck.anchors.approachIndex,
        destinationIndex: spatialCheck.anchors.destinationIndex,
        threshold: spatialCheck.anchors.threshold || null
      } : null,
      ornamentVocabulary: {
        tradition: vocab.tradition,
        theme: vocab.theme,
        mosaicPatterns: vocab.mosaicPatterns.slice(0, 12),
        mosaicShapes: vocab.mosaicShapes,
        carvingStyles: vocab.carvingStyles.slice(0, 16),
        carvingBorders: vocab.carvingBorders,
        weaves: vocab.weaves
      }
    };
    const ornWork = async agent => {
      agent.model = $.model || 'gpt-4.1-mini';
      await agent.user(ornBrief + '\nRoom plan & ornament vocabulary: ' + JSON.stringify(ornContext));
      return C.request(agent, {
        component: 'blueprint-ornaments',
        parameters: { ornaments: list(ornamentItem, minOrn, maxOrn) },
        localWork: {
          brief: ornBrief + '\nRoom plan & ornament vocabulary: ' + JSON.stringify(ornContext),
          arrays: { ornaments: { min: minOrn, max: maxOrn, batch: 2 } }
        },
        visualBounds: true,
        validate: value => {
          OrnamentPass.validateAuthoredOrnaments(value?.ornaments, { rooms: repackedRooms, anchors: spatialCheck.anchors || null, suite, quotas: suiteQuotas });
          return value;
        }
      });
    };
    const ornResult = require('./graveMasterStoryPrompts').isLocalPlay() && typeof $.run === 'function'
      ? await $.run(ornWork, null, { shouldSaveToLog: false })
      : await ornWork($);
    if (!ornResult.value) throw ornResult.error || Error('No valid blueprint ornaments');
    result.ornamentPlan = {
      version: OrnamentPass.VERSION,
      genre: suite.genre,
      items: ornResult.value.ornaments
    };
  }
  result.seed = generation?.seed || 'local-blueprint';
  result.spatialCompositionMeta = {
    durationMs: Date.now() - startedAt,
    retries: spatialRetries,
    postRepackValid: spatialCheck.valid,
    issues: spatialCheck.issues || [],
    metrics: spatialCheck.metrics || {}
  };
  console.info('[HolodekWork]', JSON.stringify({ component: 'dungeon-blueprint', phase: 'compiled', indoor,
    spaces: result.indoorPlan?.rooms.length, landforms: result.landforms?.length, props: result.props.length,
    durationMs: result.spatialCompositionMeta.durationMs, spatialRetries, postRepackValid: spatialCheck.valid, ornaments: result.ornamentPlan?.items?.length || 0 }));
  return result;
}
module.exports = { generate };
