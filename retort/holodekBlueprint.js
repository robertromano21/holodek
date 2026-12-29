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

function pickAvailable(preferred, available) {
  const pool = Array.isArray(available) && available.length ? available : preferred;
  const matched = preferred.filter(v => pool.includes(v));
  return matched.length ? matched : pool.slice(0, 8);
}

// Room indices survive repacking. Only the endpoints are fixed by the concept;
// the designer chooses every intermediate room, corridor bend and main width.
function compileAuthoredConnections(chosen, spaces, header) {
  const rooms = spaces.rooms, focal = header.focalRoom, route = [0], corridors = [], seen = new Set();
  const edgeKey = (a, b) => a < b ? `${a}-${b}` : `${b}-${a}`;
  const connect = (fromRoom, toRoom, link, mainRoute = false) => {
    const key = edgeKey(fromRoom, toRoom);
    if (fromRoom === toRoom || seen.has(key)) return;
    seen.add(key);
    corridors.push({ fromRoom, toRoom, style: link.style, width: mainRoute ? link.width : 2, ramp: link.ramp, ...(mainRoute ? { mainRoute: true } : {}) });
  };
  for (const step of (chosen.mainRoute || []).slice(0, 2)) {
    const room = step.room;
    if (!Number.isInteger(room) || room <= 0 || room >= rooms.length || room === focal || route.includes(room)) continue;
    connect(route.at(-1), room, step, true); route.push(room);
  }
  connect(route.at(-1), focal, chosen.focalLink, true); route.push(focal);
  for (const { edge, ...link } of chosen.corridors || []) {
    const [from, to] = edge.split('-').map(Number);
    if (!rooms[from] || !rooms[to] || route.includes(from) && route.includes(to)) continue;
    connect(from, to, link);
  }
  // Keep authored side links, supplement only disconnected components. This is
  // a narrow service passage, never an invented replacement for the main route.
  const reached = new Set(route), repairedSideLinks = [];
  function expand() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const c of corridors) {
        if (reached.has(c.fromRoom) && !reached.has(c.toRoom)) { reached.add(c.toRoom); changed = true; }
        if (reached.has(c.toRoom) && !reached.has(c.fromRoom)) { reached.add(c.fromRoom); changed = true; }
      }
    }
  }
  expand();
  while (reached.size < rooms.length) {
    let best = null, distance = Infinity;
    for (const from of reached) for (let to = 1; to < rooms.length; to++) if (!reached.has(to)) {
      const a = rooms[from], b = rooms[to], d = Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) + (from === 0 ? 1 : 0);
      if (d < distance) { distance = d; best = { from, to }; }
    }
    if (!best) throw Error('Authored side passage cannot connect to the main route.');
    connect(best.from, best.to, { style: 'L', ramp: true }); repairedSideLinks.push([best.from, best.to]); expand();
  }
  const approachRoomIdx = route.length >= 2 ? route.at(-2) : 0;
  const alignedApproach = chosen.approachSection
    ? (route.includes(chosen.approachSection.room) && chosen.approachSection.room !== focal
        ? chosen.approachSection
        : { ...chosen.approachSection, room: approachRoomIdx })
    : null;
  const rawModules = [
    chosen.entranceSection,
    alignedApproach,
    chosen.principalSection,
    ...(Array.isArray(chosen.modules) ? chosen.modules : [])
  ].filter(Boolean);
  const compiledModules = [];
  const seenMods = new Set();
  for (const mod of rawModules) {
    const key = `${mod.type}@${mod.room}`;
    if (seenMods.has(key)) continue;
    seenMods.add(key);
    compiledModules.push(mod);
  }
  return {
    corridors,
    modules: compiledModules,
    mainRoute: {
      roomIndices: route,
      focalFeature: header.focalFeature,
      reveal: { kind: header.revealKind, roomIndex: chosen.revealRoom, position: chosen.revealAt },
      repairedSideLinks
    }
  };
}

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
    generation: generation || { seed: 'dry-run' }
  };
  try {
    const Indoor = require('./indoorBlueprint');
    Indoor.build(virtualDungeon, result.indoorPlan, {
      floor: result.base?.floor ?? 0,
      ceil: result.base?.ceil ?? 4,
      architecture: sceneSpec?.architecture || ''
    });
    const check = Spatial.validatePostRepack(virtualDungeon, {
      indoor: true,
      architecture: sceneSpec?.architecture,
      biome: classification?.biome
    });
    return { ...check, repackedRooms: virtualDungeon.indoorRooms || [] };
  } catch (err) {
    return {
      valid: false,
      issues: [{ code: 'repack-error', stage: 'spaces', severity: 'error', message: String(err.message || err) }],
      metrics: { indoor: true, roofed: false },
      anchors: null,
      repackedRooms: []
    };
  }
}

async function generate($, { roomDescription, puzzleDesc, classification, size, customTiles, generation, sceneSpec, enableSpatialRetry, enableOrnamentPass, authoredRoute } = {}) {
  const startedAt = Date.now();
  const Policy = require('./genreAssetPolicy');
  const approved = Policy.catalog(sceneSpec || {});
  const suite = Policy.architecturalSuite(sceneSpec || {});
  const scoped = approved.strict && !approved.classical;
  const roofs = scoped ? approved.roofs : suite.roofs;
  const availableModules = suite.modules;
  const availableRoles = suite.roomRoles;
  const indoor = classification?.indoor === true;
  const OUTDOOR_ONLY_PROP_IDS = new Set(['dead_tree', 'tree', 'roots', 'stump', 'thorn_bush', 'bramble_patch', 'ash_reeds']);
  const ids = (customTiles || []).map(tile => tile?.type || tile?.name).filter(id => id && (!indoor || !OUTDOOR_ONLY_PROP_IDS.has(String(id).toLowerCase())));
  const naturalUnderground = indoor && isNaturalUnderground({ indoor: true, architecture: sceneSpec?.architecture, biome: classification?.biome });
  const models = require('./gameModels'), local = require('./graveMasterStoryPrompts').isLocalPlay();
  const useAuthoredModel = authoredRoute === true || (authoredRoute !== false && models.usesAuthoredTempleRoute(models.snapshot().id));
  const authoredIndoor = indoor && !sceneSpec?.city?.venue && !sceneSpec?.worldContext?.village?.container && useAuthoredModel;
  const temple = authoredIndoor && !scoped && sceneSpec?.architecture === 'temple';
  const hasColonnadeSuite = authoredIndoor && !naturalUnderground && !scoped && availableModules.includes('colonnade');
  const roofPolicy = indoor && require('./indoorRoofPlan').whollyRoofless({ source: { description: roomDescription } }) ? 'open' : 'covered';
  const design = require('./genreLevelDesign');
  const profile = design.forRoom(sceneSpec || {}, { seed: generation?.seed }) || design.suiteProfile(sceneSpec || {}, { seed: generation?.seed });
  const archLabel = String(sceneSpec?.architecture || classification?.biome || 'interior');
  const data = { description: roomDescription, indoor, size, biome: classification?.biome, architecture: sceneSpec?.architecture,
    ...(authoredIndoor ? { designSeed: generation?.seed, landmarkRoles: (sceneSpec?.landmarks || []).map(l => ({ type: l.type, label: l.label, placement: l.placement })).slice(0, 12) } : {}),
    venue: sceneSpec?.city?.venue, floorProgram: sceneSpec?.city?.floorProgram,
    savedBuilding: sceneSpec?.city?.architecture ? { lobby: sceneSpec.city.architecture.lobby, circulation: sceneSpec.city.architecture.circulation,
      width: sceneSpec.city.architecture.plan.width, depth: sceneSpec.city.architecture.plan.depth } : undefined,
    features: classification?.features, levelFeatures: sceneSpec?.level?.layoutFeatures, exits: sceneSpec?.exits,
    levelDesign: profile ? design.directive(profile) : undefined,
    storey: sceneSpec?.worldContext?.fortifiedFloor, puzzle: sceneSpec?.puzzleMechanism ? 'Dedicated builder owns controls; reserve accessible workshop space, no duplicate devices.' : puzzleDesc };

  const storyCohesionBrief = 'UNIFIED ARCHITECTURAL STORY: In concept.storyThread, author one concrete, room-specific story, ceremony, craft, or rite drawn from the room description, campaign setting, landmarks, and puzzle — with a specific focalSubject, riteOrPurpose, 2-4 concrete recurringMotifs, and a progressionArc. Let every spatial decision, architectural section, landmark framing, and surface ornament reinforce this single story rather than generic disconnected features. ';
  const programBrief = temple
    ? 'TEMPLE PROGRAM: one building with entrance room 0, broad high nave room 1, sanctum room 2, and individually authored secondary rooms (indices 3 onward). Decide which principal room is the focal space and how a visitor discovers it. Invent the architecture and ordered pilgrimage yourself: a direct approach, a single-bend approach, an intervening gallery, or a central hall leading toward a side sanctuary. Keep the main progression purposeful (at most 1-2 intermediate rooms and <= 5 turns — dramatic delayed reveals without overly winding mazes). Keep 3-4 tile main passages and 2-tile secondary passages. Attach chapels and service rooms to the spaces they serve. Arrange supports around the walking lane and the chosen reveal point, which may be at arrival, after a turn, from a gallery or near the focal threshold. Place an entranceSection in room 0, an approachSection (such as a colonnade flanking the approach lane) in room 1 or 0, and a principalSection in the nave or sanctum, with intact interior roof and localized damage. '
    : authoredIndoor
      ? (naturalUnderground
          ? `SUBTERRANEAN PROGRAM (${archLabel}): one connected natural underground complex with entrance room 0, primary cavern/passage room 1, focal grotto/chamber room 2, and distinct secondary chambers (indices 3 onward). Choose which principal cavern is the focal destination and how a visitor discovers it along a purposeful main route (at most 1-2 intermediate rooms, <= 5 turns, 3-4 tile main passages, 2-tile side tunnels). Use organic irregular or round footprints and solid natural rock ceilings; skip classical colonnades and masonry porticos. `
          : `ARCHITECTURAL PROGRAM (${archLabel}): one connected interior complex with entrance room 0, primary approach/hall room 1, focal destination chamber room 2, and individually authored secondary rooms (indices 3 onward). Decide which principal room is the focal space and how a visitor discovers it along a purposeful main route (at most 1-2 intermediate rooms, <= 5 turns, 3-4 tile main passages, 2-tile side passages). Attach side chambers to the spaces they logically serve. Choose genre-fitting room shapes, stepped elevations, roof styles, and architectural sections${hasColonnadeSuite ? ' — including an approachSection (such as a colonnade) flanking the main approach when it fits this building' : ''}. `)
      : '';
  const suiteGuidance = `ARCHITECTURAL SUITE (${suite.genre}${suite.styleProfile?.label ? ' - ' + suite.styleProfile.label : ''}): Make full use of this genre's available room shapes (${suite.roomShapes.join('/')}), roof styles (${roofs.join('/')}), column orders (${suite.columns.join('/')}), architectural modules (${availableModules.slice(0, 12).join('/')}), and stepped floor elevations (e.g. a raised destination dais with ramp:true on its approach corridor, or sunken crypt/side chambers) across the floor plan rather than keeping every room flat, collapsing to one uniform room shape, or skipping colonnade/destination modules.`;
  const spatialGuidance = Spatial.promptGuidance({ indoor, biome: classification?.biome, architecture: sceneSpec?.architecture, roofPolicy, venue: sceneSpec?.city?.venue, authoredRoute: authoredIndoor });
  const brief = `${storyCohesionBrief}${programBrief}${suiteGuidance} ${spatialGuidance ? spatialGuidance + ' ' : ''}Design only this room's geometry from saved facts: ${JSON.stringify(data)}. All positions and footprint dimensions are normalized 0..1; x and y are the TOP LEFT of each rectangle. A room's rectangle must not overlap another room: x+w and y+h must fit inside 1, with a gap for corridors. Allocate a small distinct footprint for each side room. For a named venue the normalized plan fills its supplied physical envelope, not the whole district. Give a temple a broad tall nave and an arena a broad competition floor; keep service rooms secondary. ${require('./cityLife').guidance(sceneSpec?.city?.venue)} Spawn (0.5,0.75) stays clear. Invent a fresh, connected layout, not the example plan. Connect every room to the entrance by real corridor links between DIFFERENT room indices; never link a room to itself or repeat links. One walkable surface per XY cell, supported stairs/ramps for elevation changes. Natural caves/mines/ice/lava tubes have solid ceilings, dry connected routes and no compulsory classical shrine. Built interiors need coherent supported architecture matching this room. A declared upper storey means no sky court. Outdoor terrain remains outdoor with distinct near/mid/far scenery and bounded buildings, never a dungeon maze. No actors, items, new exits or quest state.`;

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
  const featureChoices = [...new Set([...(sceneSpec?.landmarks || []).map(l => l.type).filter(type => /statue|altar|shrine|tomb|sarcophag|obelisk|throne|portal|fountain|forge|crystal|console|monolith|brazier|idol|effigy|colossus/i.test(type || '')), 'architecture'])].slice(0, 20);
  const storyThreadSchema = C.object({
    title: C.text(),
    focalSubject: C.text(),
    riteOrPurpose: C.text(),
    recurringMotifs: { type: [C.text()], minItems: 2, maxItems: 4 },
    progressionArc: C.text()
  });

  const header = await request('concept', {
    base: authoredIndoor ? { floor: numberChoice([0]), ceil: numberChoice([4, 5, 6]) } : { floor: num(-4, 4), ceil: num(3, 9) },
    storyThread: storyThreadSchema,
    ...(authoredIndoor ? { focalRoom: numberChoice([2, 1]), focalFeature: C.choice(featureChoices), revealKind: C.choice(['arrival', 'turn', 'gallery', 'threshold']) } : {}),
    ...(indoor ? {
      roomCount: {
        type: Number,
        enum: authoredIndoor
          ? [6, 7, 8]
          : sceneSpec?.city?.floorProgram
            ? [Math.max(4, Math.min(12, sceneSpec.city.floorProgram.units + 2))]
            : sceneSpec?.city?.venue && ['shop', 'home', 'bar', 'clinic'].includes(sceneSpec.city.venue.type)
              ? [3, 4, 5]
              : [6, 7, 8, 9, 10, 11, 12]
      }
    } : {
      landformCount: { type: Number, enum: [2, 3, 4, 5, 6] },
      buildingCount: { type: Number, enum: [0, 1, 2, 3] }
    })
  }, {});
  const storyThread = header.storyThread && typeof header.storyThread === 'object' ? header.storyThread : null;

  let result;
  let spatialRetries = 0;
  let spatialCheck = { valid: true, issues: [], metrics: { indoor, roofed: false } };
  if (indoor) {
    const room = { ...rectangle,
      shape: C.choice(['hall', 'round', 'irregular']), clearance: num(3, 9), floor: num(-3, 3),
      roofStyle: C.choice(roofs), columnOrder: C.choice(suite.columns) };
    const sizedRoom = (roles, positionsX, positionsY, widths, heights, clearances, shapes) => ({ ...room,
      role: C.choice(roles), x: numberChoice(positionsX), y: numberChoice(positionsY), w: numberChoice(widths), h: numberChoice(heights),
      shape: C.choice(shapes), clearance: numberChoice(clearances), floor: numberChoice([-1, -.5, 0, .5, 1]) });
    const sidePositions = [.06, .12, .18, .24, .42, .55, .65, .73, .81];
    const approachRoles = naturalUnderground
      ? pickAvailable(['gallery', 'chamber', 'hall'], availableRoles)
      : pickAvailable(['hall', 'gallery', 'courtyard', 'chamber'], availableRoles);
    const focalRoles = naturalUnderground
      ? pickAvailable(['chamber', 'rotunda', 'hall', 'crypt'], availableRoles)
      : pickAvailable(['sanctum', 'keep', 'rotunda', 'shrine', 'crypt', 'chamber', 'hall'], availableRoles);
    const sideRoles = naturalUnderground
      ? pickAvailable(['chamber', 'crypt', 'gallery'], availableRoles)
      : pickAvailable(['chapel', 'gallery', 'crypt', 'chamber', 'shrine', 'rotunda', 'courtyard'], availableRoles);
    const principalShapes = naturalUnderground ? ['irregular', 'round'] : ['hall', 'round', 'irregular'];

    async function authorSpaces(extraContext = {}) {
      if (authoredIndoor) extraContext = { ...extraContext,
        alignmentInstruction: 'Align the centers (x + w / 2) of the entrance, the approach room or nave, and the focal room on the same vertical axis, as closely as the available choices allow. Keep these three principal rooms close together from south to north, leaving only a small gap for each corridor. The compiled main route must be at most 54 tiles and 5 turns. Keep secondary rooms entirely to the left or right of this central axis.' };
      if (temple) {
        const authored = await request('spaces', {
          entrance: sizedRoom(['entrance'], [.3, .36, .42, .48, .54], [.67, .72, .77], [.18, .21, .24, .27], [.15, .18, .21], [4, 5], ['hall']),
          nave: sizedRoom(['hall'], [.18, .24, .3, .36, .42], [.35, .4, .45, .5], [.32, .36, .4, .44], [.19, .22, .25, .28], [6, 7, 8], ['hall']),
          sanctum: sizedRoom(['sanctum'], [.24, .3, .36, .42, .48], [.08, .13, .18, .23], [.23, .27, .31, .35], [.16, .19, .22, .25], [7, 8, 9], ['hall', 'round', 'irregular']),
          rooms: list(sizedRoom(['chapel', 'gallery', 'crypt', 'chamber', 'shrine', 'rotunda'], sidePositions, sidePositions, [.11, .14, .17, .2], [.11, .14, .17, .2], [3, 4, 5], ['hall', 'round', 'irregular']), header.roomCount - 3)
        }, { rooms: { count: header.roomCount - 3, max: 6, batch: 2 } }, { ...header, ...extraContext });
        return { rooms: [authored.entrance, authored.nave, authored.sanctum, ...authored.rooms] };
      }
      if (authoredIndoor) {
        const authored = await request('spaces', {
          entrance: sizedRoom(['entrance'], [.3, .36, .42, .48, .54], [.67, .72, .77], [.18, .21, .24, .27], [.15, .18, .21], [4, 5], naturalUnderground ? ['irregular', 'round'] : ['hall', 'round']),
          approach: sizedRoom(approachRoles, [.18, .24, .3, .36, .42], [.35, .4, .45, .5], [.3, .34, .38, .42], [.18, .21, .24, .27], [5, 6, 7, 8], principalShapes),
          focal: sizedRoom(focalRoles, [.24, .3, .36, .42, .48], [.08, .13, .18, .23], [.22, .26, .3, .34], [.16, .19, .22, .25], [6, 7, 8, 9], principalShapes),
          rooms: list(sizedRoom(sideRoles, sidePositions, sidePositions, [.11, .14, .17, .2], [.11, .14, .17, .2], [3, 4, 5], principalShapes), header.roomCount - 3)
        }, { rooms: { count: header.roomCount - 3, max: 6, batch: 2 } }, { ...header, ...extraContext });
        return { rooms: [authored.entrance, authored.approach, authored.focal, ...authored.rooms] };
      }
      const authored = await request('spaces', {
        entrance: { ...room, role: C.choice(['entrance']) },
        rooms: list({ ...room, role: C.choice(availableRoles) }, header.roomCount - 1)
      }, { rooms: { count: header.roomCount - 1, max: 11, batch: 2 } }, { ...header, ...extraContext });
      return { rooms: [authored.entrance, ...authored.rooms] };
    }

    async function authorConnections(spaces, extraContext = {}) {
      const index = { type: Number, enum: Array.from({ length: spaces.rooms.length }, (_, i) => i) };
      if (authoredIndoor) {
        const links = spaces.rooms.flatMap((_, i) => spaces.rooms.flatMap((_, j) => i < j ? [`${i}-${j}`] : []));
        // Room 2 lies beyond room 1. Visiting it before a focal room 1 forces the main route to backtrack.
        const via = spaces.rooms.map((_, i) => i).filter(i => i !== 0 && i !== header.focalRoom &&
          !(header.focalRoom === 1 && i === 2));
        const link = { style: C.choice(['L', 'H', 'V']), width: numberChoice([4, 3]), ramp: Boolean };
        const fractions = numberChoice([0, .25, .5, .75, 1]);
        const moduleSpec = (types, rooms, widths, heights) => ({
          type: C.choice(types), room: numberChoice(rooms), x: fractions, y: fractions,
          width: numberChoice(widths), height: numberChoice(heights), roofStyle: C.choice(roofs)
        });
        const sectionParams = temple ? {
          entranceSection: C.object(moduleSpec(['portico', 'colonnade', 'vaulted_bay', 'courtyard', 'terrace'], [0], [5, 6, 7, 8], [5, 6, 7, 8])),
          approachSection: C.object(moduleSpec(['colonnade', 'vaulted_bay', 'cloister', 'raised_gallery'], [1, 0], [5, 6, 7, 8], [5, 6, 7, 8])),
          principalSection: C.object(moduleSpec(['sanctuary', 'colonnade', 'vaulted_bay', 'rotunda_section', 'cloister', 'apsidal_chapel', 'raised_gallery'], [1, 2], [7, 9, 11, 13], [7, 9, 11]))
        } : naturalUnderground ? {} : hasColonnadeSuite ? {
          entranceSection: C.object(moduleSpec(pickAvailable(['portico', 'vaulted_bay', 'courtyard', 'terrace', 'colonnade'], availableModules), [0], [5, 6, 7, 8], [5, 6, 7, 8])),
          approachSection: C.object(moduleSpec(pickAvailable(['colonnade', 'vaulted_bay', 'cloister', 'raised_gallery', 'staircase'], availableModules), [1, 0], [5, 6, 7, 8], [5, 6, 7, 8])),
          principalSection: C.object(moduleSpec(pickAvailable(['sanctuary', 'rotunda_section', 'vaulted_bay', 'raised_gallery', 'apsidal_chapel', 'cloister', 'shrine'], availableModules), [1, 2], [6, 7, 9, 11], [6, 7, 9, 10]))
        } : (availableModules.length ? {
          modules: list(moduleSpec(availableModules, Array.from({ length: spaces.rooms.length }, (_, i) => i), [5, 6, 7, 8], [5, 6, 7, 8]), 1, Math.min(3, availableModules.length))
        } : {});

        const routeClearance = 'Architectural sections reserve their entire rectangular footprint, and corridors must go around them. Place entranceSection and approachSection against the left or right side of their room (x 0 or 1). An approach colonnade still creates matched columns flanking the walking lane. Place principalSection against the left or right side, or at the far northern end (y 0) of the focal room. Leave the center of each room and the straight line between successive main-route room centers clear. Prefer the direct principal route through room 1 when focalRoom is 2. When focalRoom is 1, set mainRoute to an empty array so focalLink connects entrance 0 directly to room 1; connect room 2 to room 1 with a secondary corridor. Corridor style: V moves vertically first, H horizontally first, L makes one bend. Use V for rooms aligned vertically. Set ramp true whenever the two connected rooms have different floor elevations. Do not repeat main-route links in corridors.';
        for (const [name, field] of Object.entries(sectionParams)) {
          if (field?.type && !Array.isArray(field.type) && typeof field.type === 'object') {
            const sideOnly = name === 'entranceSection' || name === 'approachSection';
            sectionParams[name] = { ...field, description: routeClearance,
              type: { ...field.type, x: { ...field.type.x, ...(sideOnly ? { enum: [0, 1] } : {}),
                description: sideOnly ? 'Horizontal placement inside the room: 0 is the left side and 1 is the right side. Both keep the central walking axis clear.' :
                  'Horizontal placement inside the room. Keep the central walking axis clear by using a side, or place this section at the far northern end of the focal room.' } } };
          }
        }
        const chosen = await request('connections', {
          mainRoute: { ...list({ room: numberChoice(via), ...link }, 0, Math.min(2, via.length)),
            description: header.focalRoom === 1 ?
              'Intermediate rooms from entrance 0 to focal room 1. Return an empty array to connect entrance 0 directly to room 1. Room 2 lies beyond room 1 and must be connected as a secondary corridor.' :
              'Intermediate rooms from entrance 0 to focal room 2. Prefer a single entry for room 1. Every step must progress toward the focal room without backtracking.' },
          focalLink: link,
          revealRoom: index,
          revealAt: C.choice(['entry', 'center', 'exit']),
          corridors: list({ edge: C.choice(links), style: link.style, width: numberChoice([2]), ramp: Boolean }, Math.max(1, header.roomCount - 3), header.roomCount + 1),
          ...sectionParams
        }, {}, {
          ...header,
          ...spaces,
          ...extraContext,
          routeInstruction: routeClearance + ' mainRoute is the ordered intermediate room list between entrance 0 and focalRoom (at most 2 intermediate rooms so the approach stays purposeful and within 5 turns). Each step describes the passage into that room; focalLink is the final passage into focalRoom. Select revealRoom along the route and revealAt within it. Use corridors only for 2-tile secondary links. ' + (hasColonnadeSuite ? 'Place approachSection (prefer colonnade for monumental/classical approaches) in the room immediately preceding focalRoom along mainRoute (room 1 when routing through the nave/hall, or room 0 for a direct approach) so matched columns frame the walking lane.' : '')
        });
        return compileAuthoredConnections(chosen, spaces, header);
      }
      const minMods = (!sceneSpec?.city?.venue && !naturalUnderground && availableModules.length) ? 1 : 0;
      return request('connections', {
        corridors: list({ fromRoom: index, toRoom: index, style: C.choice(['L', 'H', 'V']), width: { type: Number, enum: [2, 3, 4] }, ramp: Boolean }, header.roomCount - 1, header.roomCount + 3),
        modules: list({ type: C.choice(availableModules), room: index, ...xy, width: num(3, 25), height: num(5, 32), roofStyle: C.choice(roofs) }, minMods, 3)
      }, { corridors: { min: header.roomCount - 1, max: header.roomCount + 3, batch: 3 }, modules: { min: minMods, max: 3, batch: 1 } }, { ...header, ...spaces, ...extraContext });
    }

    let spaces = await authorSpaces();
    let routes = await authorConnections(spaces);
    const compileIndoor = () => {
      const compiled = {
        base: header.base,
        ...(storyThread ? { storyThread } : {}),
        indoorPlan: {
          ...(local || authoredIndoor ? { strictDistinctRooms: true, roofPolicy } : {}),
          roomCount: header.roomCount,
          rooms: spaces.rooms,
          corridors: routes.corridors,
          modules: routes.modules,
          ...(routes.mainRoute ? { mainRoute: routes.mainRoute } : {}),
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
          instruction: 'Fix the post-repack spatial composition issues above without repeating identical footprints, radiating most corridors from the entrance, or creating an overly winding approach. Preserve the chosen focal space, storyThread, and intended reveal whenever possible.'
        };
        const needsSpaces = spatialCheck.issues.some(i => i.stage === 'spaces' ||
          (authoredIndoor && i.code === 'approach-too-winding'));
        if (needsSpaces) {
          spaces = await authorSpaces(correction);
          routes = await authorConnections(spaces, correction);
        } else {
          routes = await authorConnections(spaces, correction);
        }
        result = compileIndoor();
        spatialCheck = dryRunPostRepack(result, { size, classification, sceneSpec, generation });
      }
      if (authoredIndoor && (!spatialCheck.metrics.routeClear || !spatialCheck.anchors?.reveal?.clear)) throw Error('Authored route or reveal could not be realized on the compiled grid: ' + spatialCheck.issues.map(i => i.message).join(' '));
    }
  } else {
    const terrain = await request('terrain', { landforms: list({ kind: C.choice(['hill', 'ridge', 'mountain', 'mesa', 'butte', 'hoodoo', 'terraces', 'basin', 'cliff', 'canyon', 'thermal_basin', 'caldera']),
      ...xy, radiusX: num(.03, .7), radiusY: num(.03, .7), rise: num(1, 60), angle: num(0, 359) }, header.landformCount) },
      { landforms: { count: header.landformCount, max: 6, batch: 2 } }, header);
    const structures = await request('buildings', { buildings: list({ type: C.choice(scoped ? approved.buildings : ['temple', 'castle', 'rotunda', 'bathhouse', 'catacomb', 'ruins', 'basilica', 'forum', 'villa', 'domus', 'warehouse', 'insula']),
      ...(scoped ? {} : { variant: C.choice(['gatehouse', 'stone-keep', 'shell-keep', 'motte-bailey', 'concentric', 'watchtower']) }), ...rectangle, ruined: Boolean }, header.buildingCount) },
      { buildings: { count: header.buildingCount, max: 3, batch: 1 } }, { ...header, ...terrain });
    const routes = await request('paths', { paths: list({ from: { type: [num(0, 1)], minItems: 2, maxItems: 2 },
      to: { type: [num(0, 1)], minItems: 2, maxItems: 2 }, widthTiles: num(3, 8), ramp: { type: Boolean, enum: [true] } }, 3, 8) },
      { paths: { min: 3, max: 8, batch: 2 } }, { ...header, ...terrain, ...structures });
    result = { base: header.base, ...(storyThread ? { storyThread } : {}), ...terrain, ...structures, ...routes };
    result.spatialComposition = Spatial.buildContract(result, {
      indoor: false, biome: classification?.biome, architecture: sceneSpec?.architecture, roofPolicy: 'open', size
    });
  }
  if (ids.length) {
    const dressed = await request('scenery', { props: list({ type: C.choice(ids), ...xy, scale: require('./localGrammar').attach({ ...num(.5, 1.4), description: 'Finite decimal scale between 0.5 and 1.4, for example 0.8, 1, or 1.2. Never use exponent notation.' }, { kind: 'numbers', values: [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4] }) }, 3, 8) },
      { props: { min: 3, max: 8, batch: 3 } }, indoor ? { ...(storyThread ? { storyThread } : {}), rooms: result.indoorPlan.rooms, ...(result.indoorPlan.mainRoute ? { mainRoute: result.indoorPlan.mainRoute, verifiedReveal: spatialCheck.anchors?.reveal, threshold: spatialCheck.anchors?.threshold } : {}) } : { ...(storyThread ? { storyThread } : {}), buildings: result.buildings });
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
    const ornamentItem = OrnamentPass.itemParameters(vocab, roomSummary.length);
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
      quotas: suiteQuotas,
      storyThread
    });
    const ornContext = {
      ...(storyThread ? { storyThread } : {}),
      suiteQuotas: suiteQuotas.ornaments,
      roomIdentity: { name: sceneSpec?.source?.roomName || '', description: roomDescription,
        setting: sceneSpec?.worldContext?.setting || null, puzzleTheme: puzzleDesc || '' },
      roomPlan: roomSummary,
      spatialAnchors: spatialCheck.anchors ? {
        entranceIndex: spatialCheck.anchors.entranceIndex,
        approachIndex: spatialCheck.anchors.approachIndex,
        destinationIndex: spatialCheck.anchors.destinationIndex,
        threshold: spatialCheck.anchors.threshold || null,
        ...(spatialCheck.anchors.mainRoute ? { mainRoute: spatialCheck.anchors.mainRoute, reveal: spatialCheck.anchors.reveal } : {})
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
    const selected = models.snapshot().id;
    const compactOrnaments = models.usesCompactLocalGeneration(selected);
    const ornamentChecks = { rooms: repackedRooms, anchors: spatialCheck.anchors || null, suite, quotas: suiteQuotas, storyThread };
    const portfolio = models.usesBoundedLocalGeneration(selected) ? OrnamentPass.compactPortfolio(ornamentItem, ornamentChecks) : null;
    const ornamentPrompt = (portfolio?.brief || ornBrief) + '\nRoom plan & ornament vocabulary: ' + JSON.stringify(ornContext);
    const ornWork = async agent => {
      agent.model = $.model || 'gpt-4.1-mini';
      await agent.user(ornamentPrompt);
      return C.request(agent, {
        component: 'blueprint-ornaments',
        parameters: portfolio?.parameters || { ornaments: list(ornamentItem, minOrn, maxOrn) },
        ...(compactOrnaments ? { outputTokenLimit: 4200, stopAfterJSON: true } : {}),
        localWork: {
          brief: ornamentPrompt,
          arrays: { ornaments: { min: minOrn, max: maxOrn, batch: 2 } }
        },
        visualBounds: true,
        validate: portfolio?.decode || (value => {
          OrnamentPass.validateAuthoredOrnaments(value?.ornaments, ornamentChecks);
          return value;
        })
      });
    };
    const ornResult = require('./graveMasterStoryPrompts').isLocalPlay() && typeof $.run === 'function'
      ? await $.run(ornWork, null, { shouldSaveToLog: false })
      : await ornWork($);
    if (!ornResult.value) throw ornResult.error || Error('No valid blueprint ornaments');
    result.ornamentPlan = {
      version: OrnamentPass.VERSION,
      genre: suite.genre,
      ...(storyThread ? { storyThread } : {}),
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
    storyTitle: storyThread?.title || null, modules: result.indoorPlan?.modules?.map(m => m.type) || [],
    durationMs: result.spatialCompositionMeta.durationMs, spatialRetries, postRepackValid: spatialCheck.valid, ornaments: result.ornamentPlan?.items?.length || 0 }));
  return result;
}
module.exports = { generate };
