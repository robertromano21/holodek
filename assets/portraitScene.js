(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sceneAssembly'));
  else root.PortraitScene = factory(root.SceneAssembly);
})(typeof window === 'object' ? window : globalThis, function (Scene) {
  'use strict';
  // Room portraits as scene plans: the model chooses an archetype, a camera and enumerated parts with a few
  // numeric parameters; SceneAssembly builds the perspective and draws every part procedurally.
  const version = Scene.version, width = Scene.width, height = Scene.height;
  const slots = ['first', 'second', 'third'];
  const vocab = Scene.vocabulary();
  const assessmentKeys = { subject: 'Subject', shapes: 'Shapes', depth: 'Depth and light', pixels: 'Pixels' };
  const indoorArchetypes = vocab.archetypes.filter(id => !!Scene.ARCHETYPE_DEFAULTS[id].room);

  function label(value, max, fallback) {
    if (typeof fallback === 'undefined' && typeof max !== 'number') { fallback = max; }
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (fallback !== undefined) return fallback;
    throw Error('Invalid portrait label.');
  }

  // Suggest three archetypes for a room from its words; the model may choose others.
  function direction(target = {}) {
    const text = `${target.name || ''} ${target.description || ''}`.toLowerCase();
    const indoor = !!target.indoor;
    const pool = vocab.archetypes.filter(id => indoorArchetypes.includes(id) === indoor || /cave|cavern|ship|window|cockpit/.test(id));
    const score = id => id.split('_').reduce((s, word) => s + (word.length > 3 && text.includes(word.replace(/s$/, '')) ? 2 : 0), 0) +
      (indoorArchetypes.includes(id) === indoor ? 1 : 0);
    const ranked = pool.map((id, i) => [id, score(id), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(r => r[0]);
    const base = indoor ? ['interior_nave', 'interior_hall_two_point', 'interior_low_angle'] : ['rolling_hills', 'hill_town_vista', 'landscape_hero_building'];
    const views = [];
    for (const id of [...ranked.filter((id, i) => i < 2 && score(id) > 1), ...base, ...ranked]) if (vocab.archetypes.includes(id) && !views.includes(id) && views.length < 3) views.push(id);
    return { views, indoor };
  }

  // Description nouns -> the part that draws them. Used to brief the model, to check a plan covers the brief,
  // and to name the missing features in a retry or review. [pattern, accepted kinds or kind:variant, suggestion, is it a thing to draw]
  const FEATURES = [
    [/(?:^|\W)(?:greek|grecian|hellenic|doric|ionic|corinthian|classical)\b/, ['temple_front:classical', 'temple_front:doric', 'temple_front:ionic', 'temple_front:corinthian'], 'temple_front:classical', true],
    [/\b(?:roman|romano)\b/, ['temple_front:podium', 'arch:triumphal', 'house:basilica'], 'temple_front:podium', true],
    [/\bpediments?\b/, ['temple_front:classical', 'temple_front:doric'], 'temple_front:classical', true],
    [/\bporticos?\b/, ['temple_front:portico'], 'temple_front:portico', true],
    [/\btholos\b/, ['temple_front:tholos'], 'temple_front:tholos', true],
    [/\bacropolis\b/, ['temple_front:classical', 'hill_town:ridge'], 'temple_front:classical', true],
    [/\bstoas?\b/, ['temple_front:portico', 'colonnade'], 'temple_front:portico', true],
    [/\bbasilicas?\b/, ['house:basilica'], 'house:basilica', true],
    [/\bruined temples?\b/, ['temple_front:ruined'], 'temple_front:ruined', true],
    [/\btemples?\b/, ['temple_front:classical', 'temple_front:ruined', 'temple_front:doric'], 'temple_front:classical', true],
    [/\b(?:hill[- ]?towns?|hilltop towns?|ridge towns?)\b/, ['hill_town:ridge', 'hill_town:slope', 'hill_town:cliff'], 'hill_town:ridge', true],
    [/\b(?:palazzo|palazzi)\b/, ['house:palazzo'], 'house:palazzo', true],
    [/\bloggias?\b/, ['house:loggia'], 'house:loggia', true],
    [/\bfalse[- ]fronts?\b(?!\s+rail\s+depot)/, ['house:false_front'], 'house:false_front', true],
    [/\bcourtyards?\b/, ['house:courtyard'], 'house:courtyard', true],
    [/\btriumphals?\b/, ['arch:triumphal'], 'arch:triumphal', true],
    [/\baqueducts?\b/, ['arch:aqueduct'], 'arch:aqueduct', true],
    [/\brotundas?\b/, ['dome:rotunda'], 'dome:rotunda', true],
    [/\bcoffered(?: ceilings?)?\b/, ['ceiling:coffered'], 'ceiling:coffered', true],
    [/\b(?:barrel vaults?|barrel[- ]vaulted)\b/, ['ceiling:barrel'], 'ceiling:barrel', true],
    [/\b(?:rib(?:bed)? vaults?|ribbed ceilings?)\b/, ['ceiling:ribbed'], 'ceiling:ribbed', true],
    [/\b(?:groin vaults?|cross[- ]vaults?)\b/, ['ceiling:groin'], 'ceiling:groin', true],
    [/\bhammer[- ]?beams?\b/, ['ceiling:hammerbeam'], 'ceiling:hammerbeam', true],
    [/\bpendentives?\b/, ['ceiling:pendentive'], 'ceiling:pendentive', true],
    [/\bbalustrades?\b|\bbalusters?\b/, ['balustrade'], 'balustrade:stone', true],
    [/\b(?:flying )?buttresses?\b/, ['buttress'], 'buttress:flying', true],
    [/\bcornices?\b|\bmouldings?\b|\bmoldings?\b/, ['moulding:cornice'], 'moulding:cornice', false],
    [/\bdados?\b|\bskirting\b|\bbaseboards?\b/, ['moulding:dado', 'moulding:skirting'], 'moulding:dado', false],

    [/\bwindcatchers?\b/, ['tower:windcatcher'], 'tower:windcatcher', true],
    [/\bperipteral\b/, ['temple_front:peripteral'], 'temple_front:peripteral', true],
    [/\bprostyle\b/, ['temple_front:prostyle'], 'temple_front:prostyle', true],
    [/\brolling hills?\b|\bhilly country\b|\bfurrows?\b/, ['ground', 'road:dirt', 'mountains:hills'], 'ground:dirt', true],
    [/\bmarble\b/, ['temple_front:classical', 'column'], 'temple_front:classical', false],
    // pass 6: gates in walls, buildings, rolling stock, sci-fi furniture, windows onto the sky, water, orchards, tunnels and ground detail
    [/\b(?:wrought[- ])?iron gates?\b/, ['gatehouse:iron_gates', 'arch:gate', 'fence:iron'], 'gatehouse:iron_gates', true], [/\b(?:gatehouse|portcullis|castle gates?|barbican)\b/, ['gatehouse:castle_gate', 'gatehouse:city_gate', 'arch:gate'], 'gatehouse:castle_gate', true],
    [/\bcity gates?\b/, ['gatehouse:city_gate', 'gatehouse:castle_gate'], 'gatehouse:city_gate', true], [/\blych ?gates?\b/, ['gatehouse:lychgate'], 'gatehouse:lychgate', true], [/\branch gates?\b/, ['gatehouse:ranch_gate'], 'gatehouse:ranch_gate', true],
    [/\b(?:blast (?:doors?|gates?)|airlocks?|bulkhead doors?)\b/, ['furniture:bulkhead_door', 'gatehouse:blast_gate'], 'furniture:bulkhead_door', true],
    [/\b(?:false[- ]fronts?|depots?|stations?)\b/, ['house:depot', 'house:false_front'], 'house:depot', true], [/\b(?:saloons?|inns?|taverns?)\b/, ['house:inn', 'house:false_front'], 'house:inn', true],
    [/\bmanors?\b|\bmansions?\b|\bestates?\b/, ['house:manor', 'castle'], 'house:manor', true], [/\bbarns?\b/, ['house:barn'], 'house:barn', true], [/\bfarm(?:house|stead)?s?\b/, ['house:farmhouse', 'house:barn'], 'house:farmhouse', true],
    [/\b(?:chapels?|churche?s?|kirks?)\b/, ['house:chapel', 'temple_front:gothic'], 'house:chapel', true], [/\bwindmills?\b/, ['house:windmill'], 'house:windmill', true], [/\bstilts?\b|\bstilt houses?\b/, ['house:stilt_house'], 'house:stilt_house', true],
    [/\b(?:warehouses?|sheds?|hangars?)\b/, ['house:warehouse', 'dome:habitat'], 'house:warehouse', true],
    [/\b(?:freight|trains?|locomotives?|boxcars?|rolling stock)\b/, ['vehicle:freight_train', 'vehicle:locomotive', 'vehicle:boxcar', 'vehicle:tanker_car'], 'vehicle:freight_train', true],
    [/\bboardwalks?\b/, ['road:boardwalk'], 'road:boardwalk', true], [/\b(?:footpaths?|paths?|trails?)\b/, ['road:footpath', 'road:dirt', 'ground_detail:flagstone_path'], 'road:footpath', false],
    [/\b(?:bank|row|ring|curve) of (?:\w+ )?windows\b|\bpressure windows?\b|\b(?:observation|viewing|panoramic) windows?\b|\bwindow banks?\b/, ['back_wall:window_bank', 'side_walls:glass', 'back_wall:viewport'], 'back_wall:window_bank', true],
    [/\bgas giants?\b|\bplanets?\b|\bringed world\b/, ['planet'], 'planet:storm_giant', true],
    [/\b(?:instruments?|consoles?|control (?:desks?|banks?)|terminals?)\b/, ['furniture:console_bank', 'furniture:console'], 'furniture:console_bank', true], [/\b(?:cryo|stasis|sleep)? ?pods?\b/, ['furniture:cryo_pod'], 'furniture:cryo_pod', true],
    [/\b(?:pipes?|pipework|conduits?|ducts?)\b/, ['furniture:pipe_run', 'side_walls:pipes', 'ceiling:pipes'], 'furniture:pipe_run', false], [/\b(?:cargo|containers?|crates?)\b/, ['furniture:cargo_crates', 'furniture:crates'], 'furniture:cargo_crates', true],
    [/\b(?:server racks?|racks?|data banks?)\b/, ['furniture:server_rack', 'furniture:bookshelf'], 'furniture:server_rack', true], [/\b(?:reactors?|power cores?|cores?)\b/, ['furniture:reactor_core'], 'furniture:reactor_core', true],
    [/\bholo(?:gram|graphic)?s?\b/, ['furniture:holo_table', 'sign:holo_sign'], 'furniture:holo_table', true],
    [/\bbraid(?:s|ed)?\b|\bchannels\b|\bdelta\b/, ['river:braided', 'river:delta', 'river'], 'river:braided', true],
    [/\borchards?\b|\bfruit trees?\b/, ['tree:orchard', 'tree:twisted', 'tree'], 'tree:orchard', true],
    [/\b(?:ramparts?|battlements?|curtain walls?)\b/, ['wall_run:rampart', 'wall_run:curtain', 'wall_run:city_wall'], 'wall_run:rampart', true], [/\bsandbags?\b/, ['wall_run:sandbag'], 'wall_run:sandbag', true],
    [/\b(?:dry ?stone|stone) walls?\b/, ['wall_run:drystone', 'wall_run:ruin_wall', 'wall_run:curtain'], 'wall_run:drystone', true], [/\bfences?\b|\bpalings?\b|\bpalisades?\b/, ['fence', 'wall_run:palisade'], 'fence:split_rail', true],
    [/\bsewers?\b|\bculverts?\b|\bdrains?\b/, ['side_walls:sewer', 'side_walls:brick_tunnel'], 'side_walls:sewer', true], [/\blava tubes?\b/, ['side_walls:lava_tube'], 'side_walls:lava_tube', true],
    [/\b(?:mine|drift|adit|shaft)s?\b(?! of)/, ['side_walls:mine_tunnel', 'side_walls:cave', 'cave_frame'], 'side_walls:mine_tunnel', false], [/\b(?:packed earth|dirt floor|gravel floor|ballast)\b/, ['floor:packed_earth', 'floor:gravel', 'floor:mud'], 'floor:packed_earth', false], [/\b(?:tunnels?|passages?|underpass)\b/, ['side_walls:brick_tunnel', 'side_walls:mine_tunnel', 'side_walls:cave', 'side_walls:sewer'], 'side_walls:brick_tunnel', false],
    [/\bsphinx(?:es)?\b/, ['statue:sphinx'], 'statue:sphinx', true],
    [/\bpuddles?\b/, ['ground_detail:puddles', 'scatter:swamp', 'scatter:mudflat'], 'ground_detail:puddles', false], [/\b(?:ruts|wheel tracks)\b/, ['ground_detail:ruts'], 'ground_detail:ruts', false], [/\bfootprints?\b/, ['ground_detail:footprints'], 'ground_detail:footprints', false],
    [/\bmud ?flats?\b|\btidal flats?\b/, ['scatter:mudflat', 'ground:mud'], 'scatter:mudflat', false], [/\bfrost\b|\brime\b/, ['ground_detail:frost'], 'ground_detail:frost', false], [/\bfallen leaves\b|\bleaf litter\b/, ['ground_detail:leaf_litter', 'floor:leaf_litter'], 'ground_detail:leaf_litter', false],
    [/\bfog\b|\bmist\b/, ['haze'], 'haze:fog_bank', false],
    [/\b(?:wasteland|barren|blasted|scorched(?: earth)?|desolate)\b/, ['ground:ash', 'ground:sand', 'ground:scorched', 'ground:cracked', 'scatter:wasteland'], 'ground:ash', false],
    [/\bbells?\b/, ['furniture:bell'], 'furniture:bell', true], [/\bstair(?:case|way|s)?\b|\bsteps\b/, ['stairs'], 'stairs:straight', true],
    [/\blanterns?\b/, ['lamp_post', 'furniture:hanging_lamp', 'fire'], 'lamp_post:lantern_pole', true], [/\b(?:spoil heap|heap|slag|mound)s?\b/, ['rubble:heap', 'rubble'], 'rubble:heap', true],
    [/\b(?:track|rails?|railway)s?\b/, ['road:rail', 'road:rail_bend'], 'road:rail', true], [/\btimber (?:support|prop|post)s?\b|\bsupport beams?\b/, ['column:timber', 'column'], 'column:timber', true],
    [/\b(?:spacecraft|starship|shuttle|spaceship)s?\b/, ['ship:starship', 'vehicle', 'airship'], 'ship:starship', true], [/\bberths?\b|\blanding pad\b|\bdocking bay\b/, ['furniture:landing_pad'], 'furniture:landing_pad', true],
    [/\bfunnels?\b/, ['furniture:funnel'], 'furniture:funnel', true], [/\b(?:cisterns?|tanks?|boilers?|vats?)\b/, ['furniture:tank', 'furniture:machinery', 'furniture:cauldron'], 'furniture:tank', true],
    [/\b(?:gantry|gantries|girders?|struts?)\b/, ['ceiling:girders', 'bridge:iron_truss', 'furniture:strut_frame'], 'ceiling:girders', true], [/\b(?:sanctuary|temple|shrine)s?\b/, ['temple_front', 'ziggurat', 'pyramid'], 'temple_front:classical', true],
    [/\bterrace(?:d)?(?: walls?)?\b/, ['wall_run:terrace', 'wall_run'], 'wall_run:terrace', true], [/\bolive trees?\b/, ['tree:olive', 'tree'], 'tree:olive', true],
    [/\b(?:ridges?|hills?|mesas?|cliffs?|mountains?)\b/, ['mountains'], 'mountains:ridge', true], [/\b(?:colonnade|pillars?|columns?)\b/, ['colonnade', 'column'], 'colonnade:round', true],
    [/\bpool\b|\bbasin\b|\bwell\b/, ['lake', 'waterfall'], 'lake:pool', true], [/\briver\b|\bbraids?\b|\bcanal\b/, ['river'], 'river:river', true],
    [/\b(?:houses?|huts?|lodges?|cottages?|lofts?)\b/, ['house', 'skyline'], 'house:cottage', true], [/\b(?:castle|keep|fortress)\b/, ['castle'], 'castle:keep', true],
    [/\b(?:towers?|wind towers?)\b/, ['tower', 'skyline'], 'tower:square', true], [/\bobelisks?\b/, ['obelisk'], 'obelisk:plain', true],
    [/\b(?:boulders?|rocks)\b/, ['rocks'], 'rocks:boulders', true], [/\breeds?\b/, ['grass:reeds'], 'grass:reeds', true], [/\b(?:brazier|hearths?|fires?)\b/, ['fire'], 'fire:brazier', true],
    [/\b(?:millwheels?|flywheels?|machinery|engines?)\b/, ['furniture:machinery'], 'furniture:machinery', true], [/\b(?:cabinets?)\b/, ['furniture'], 'furniture:bookshelf', true],
    [/\b(?:windows?|tracery|portholes?)\b/, ['back_wall', 'side_walls:windows', 'arch_frame'], 'side_walls:windows', false], [/\bropes?\b/, ['chains', 'furniture:bell'], 'chains:hanging', false],
    [/\bbeams?\b(?! of)/, ['ceiling:beams', 'column:timber'], 'ceiling:beams', false], [/\bdams?\b|\bweirs?\b/, ['wall_run'], 'wall_run:curtain', true], [/\bgates?\b/, ['arch', 'fence', 'gatehouse'], 'arch:gate', true],
    [/\bpiers?\b|\bquay\b|\bcauseways?\b/, ['bridge'], 'bridge:wooden', true], [/\bdunes?\b/, ['dunes'], 'dunes:rolling', true], [/\bcoral arch\b|\barch\b/, ['arch'], 'arch:round', true],
    [/\bkelp\b/, ['tree:kelp'], 'tree:kelp', true], [/\bhabitat\b|\bgreenhouses?\b/, ['dome'], 'dome:habitat', true], [/\bstalls?\b|\bmarket\b/, ['market_stall'], 'market_stall:awning', true],
    [/\bmoon(?:light)?\b/, ['moon', 'light_rays'], 'light_rays:shafts', false], [/\bshafts? of\b|\bbeams? of\b|\bdiamond of\b/, ['light_rays'], 'light_rays:beam', false], [/\bsmoke|steam\b/, ['cloud', 'haze'], 'haze:mist', false],
  ];
  // The features a description names, in reading order: [{ noun, kinds, suggest, thing }].
  function features(text = '') {
    const t = String(text).toLowerCase(), out = [];
    for (let [re, kinds, suggest, thing] of FEATURES) { const m = re.exec(t); if (!m || out.some(f => f.suggest === suggest)) continue;
      const before = t.slice(Math.max(0, m.index - 14), m.index);
      if (/\b(?:empty|no|without|missing)\s+$/.test(before)) continue;
      if (out.some(f => m.index < f.at + f.noun.length && f.at < m.index + m[0].length)) continue;          // one noun, one feature: "iron gates" is not also a plain gate                      // "an empty spacecraft berth" draws the berth, not a ship
      if (suggest === 'stairs:straight' && /curv|spiral|winding/.test(t)) suggest = 'stairs:spiral';
      if (suggest === 'road:rail' && /sweep|curv|bend|corner/.test(t)) suggest = 'road:rail_bend';                       // two rails sweeping in from a corner
      if (suggest === 'tree:orchard' && /twist|gnarl|bare|dead|black/.test(t)) suggest = 'tree:twisted';
      out.push({ noun: m[0], at: m.index, kinds, suggest, thing, great: /\b(?:great|giant|huge|vast|colossal|enormous|massive|towering)\s+$/.test(before) }); }
    return out.sort((a, b) => a.at - b.at);
  }
  const covers = (part, kinds) => kinds.some(k => k.includes(':') ? `${part.kind}:${part.variant}` === k : part.kind === k);
  // Which described things the plan does not draw, and whether the subject is one of them.
  function coverage(description, plan) {
    const list = features(description), parts = plan?.parts || [];
    const missing = list.filter(f => f.thing && !parts.some(p => covers(p, f.kinds)));
    const STRUCTURE = ['ceiling:girders', 'mountains:ridge', 'colonnade:round', 'ceiling:beams', 'wall_run:terrace', 'road:rail', 'road:rail_bend', 'back_wall:window_bank', 'road:boardwalk', 'wall_run:drystone', 'wall_run:rampart', 'fence:split_rail', 'side_walls:sewer', 'side_walls:lava_tube'];
    const subject = parts.find(p => p.role === 'subject'), lead = list.find(f => f.thing && f.great) || list.find(f => f.thing && !STRUCTURE.includes(f.suggest)) || list.find(f => f.thing);
    return { features: list, missing, subjectMatches: !lead || !subject || list.some(f => f.thing && covers(subject, f.kinds)), lead };
  }
  // District agenda cue (room data from the host, flag DISTRICT_AGENDA): the situation's own object and the notice board, each with
  // the part that draws it. No clock lamps and no counts; the clock is journal-only.
  function cueBrief(cue) {
    if (!cue || typeof cue !== 'object' || !cue.notice) return '';
    return ` District trouble: draw the ${cue.name} with ${cue.part} in the ${cue.state} state, and the ${cue.notice.name} with ${cue.notice.part}.`;
  }
  function featureBrief(target) {
    const list = features(target.description), cue = cueBrief(target.districtCue);
    if (!list.length) return cue.trim();
    const { lead } = coverage(target.description, { parts: [] });
    return `Feature map for this brief (draw each named thing with its part, at a readable size, standing on the floor or ground): ${list.map(f => `${f.noun} -> ${f.suggest}`).join('; ')}.${lead ? ` Make the ${lead.noun} (${lead.suggest}) the subject unless another view of it reads better.` : ''}${cue}`;
  }

  function kindLines() {
    return Object.entries(vocab.kinds).map(([kind, k]) => `${kind} (${k.space}): ${k.variants.join('|')}`).join('\n');
  }

  const fieldGuide = `Part fields:
- kind and variant from the list below; role: subject (exactly one, the place's centre of interest), support, detail, backdrop, atmosphere, framing or light.
- x: horizontal screen position 0..1 (0 left, 1 right). For sky parts y is the screen height 0..1 (0 top); for ground parts y is metres above the ground.
- distance: metres from the camera (near 2-14, middle 15-70, far 70-300, horizon 300-3000). size: height in metres. width: spread in metres for groups, ranges and walls.
- count: number of repeated items in a group. state: ${vocab.states.join('|')}. material: ${vocab.materials.join('|')}. texture: ${vocab.textures.join('|')}. facing: across|along. yaw: -90..90 degrees.
- Use null for any field you leave to the part's defaults.
Composition bands (the assembler enforces them, so plan with them): outdoors the sky takes 30-55% of the frame (camera horizon 0.35-0.7); the foreground (distance under 14 m) stays in the lower part of the ground band, so grass, reeds, rocks and rubble are short (well under 1.5 m) and sparse (count 2-6); the subject and buildings sit in the middle band (15-150 m) where they show above the foreground; hills and mountains sit on the horizon (300-3000 m). Indoors, upright subjects (furniture, statue, fire, crystal, column) read in every camera; flat ones (lake, stairs, road) only read from a standing eye. Prefer few, varied near parts over many repeated ones. Standing props rest on the floor (leave y null); only lamps, bells, funnels, banners and chains hang. Use at most one light_rays part, and keep bones and rubble to small accents indoors. The subject is a drawable thing (a building, gate, statue, furniture, vehicle, river, planet), never the ceiling, walls, floor, ground or sky; a temple is never a tower; side_walls, ceiling and back_wall exist only indoors. Indoors, choose a ceiling that fits the room: coffered or beamed halls, barrel, vault, ribbed or groin vaults, hammerbeam timber, or a dome_oculus / pendentive rotunda; add moulding (cornice, dado, skirting, frieze) along the walls. Outdoors, a rotunda is dome:rotunda; a temple carries its own pediment, entablature and stylobate; balustrades rail terraces and stairs; flying or stepped buttresses brace tall walls. A gate stands in its walls (gatehouse castle_gate|iron_gates|lychgate|ranch_gate|blast_gate|city_gate draw their own wing walls, fences or towers). A road or river distance is its far end (100-400 m), so it runs into the scene. Give a large empty floor or near ground some ground_detail (ruts, puddles, cracks, pebbles, frost, worn_tiles, cables, grates) and one or two near props. Ground and floor distance is the far edge of the surface (outdoors 400-4000 m, indoors the room depth), never a near strip that leaves sky under distant buildings. A planet, moon or sun seen through a window uses size 0.25-0.4 so its disc and limb read; do not use sizes of 50-200. Mine and cave floors are packed_earth or gravel, never tiles, with ballast under any rails; indoor rails are straight, centered and run to the back of the tunnel. Castles and large buildings sit on a hill, motte or foundation. Walls and fences rest on the ground (leave y null); a near field wall is a short broken fragment, not a barrier across the frame. side_walls:windows are real arched openings with light falling through them; one side_walls part coats both walls, so do not add a second plain side_walls — that paints over the windows. To dress only one wall, set x below 0.4 (left) or above 0.6 (right).
The renderer chooses the technique from distance: sky and far parts become banded gradients with dithered seams, haze and glow get ordered dither, the middle distance gets tile textures and near parts get painterly value-and-hue edges and full shading ramps (no black outlines). Place parts at honest distances so this blend reads.`;

  function roomText(target) {
    return JSON.stringify({ name: target.name, description: target.description, genre: target.visualGenre, indoor: !!target.indoor });
  }

  function workOrder(phase, target = {}, input = {}) {
    const room = roomText(target);
    const cams = `Cameras: projection is required — choose one of ${vocab.projections.join('|')} to fit the description and the scene. one_point for hallways, roads and interiors; two_point for angled corners and buildings; three_point when verticals should converge (looking up at towers or cathedrals, or down into chasms, cities or courtyards). Do not omit projection and do not leave it to a default. eye ${vocab.eyes.join('|')} (standing, low, raised or high — never a bird's-eye, aerial, or worm's-eye vantage); lens ${vocab.lenses.join('|')}; horizon and vanish are screen fractions 0..1; tilt pitches a three-point view (negative looks up, positive looks down); yaw turns a two-point or three-point view (-60..60). Atmospheric fade is automatic: contrast, detail and saturation fall off with distance toward the palette's haze colour. Do not add a cloud part when the sky is storm, overcast, streaked or banded — those skies already carry weather; if both appear, merge them into one treatment.
Terrain: for outdoor scenes return terrain with type (${(vocab.terrainTypes || ['rolling','hilly','mountainous','plateau','valley','coastal_cliffs','dunes','badlands','terraced','flat']).join('|')}) and relief (0-1). Landscapes are rarely a flat plane — pick rolling or hilly country unless the description is a plain, a flat, a salt flat or a steppe. For interiors use type flat and relief 0. Terrain is required; do not omit it and do not leave it to a default.
Temples: a temple is classical architecture, never a plain rectangle and never a narrow tower: a wide stepped stylobate, a row of fluted columns with entasis and Doric, Ionic or Corinthian capitals, an entablature (architrave, frieze, cornice) and a triangular pediment. Set width wider than size so the facade reads as a colonnade. If the brief names a temple or a temple entrance, the subject must be temple_front in the middle band (30-90 m), not mountains, a tower or a house. Ruined temples lose or break columns, drop a drum, and crack the pediment. Prefer temple_front variants classical, doric, ionic, corinthian, prostyle, peripteral, tholos, portico, podium, colonnade, ruined, jungle, gothic or pagoda.
Palette: return a palette with a mood and a colour for every role: skyTop, skyBottom, light, ground, stone, foliage, water, haze, accent, skin. Each colour is a #rrggbb hex or hsv(h,s,v) / hue,saturation,value. The description's colour words always win (a yellow sky must be yellow; a wasteland must not be a green plain). Do not omit any role and do not rely on a genre default.
Lights: return a lights array of every source that fits the description (one or more). Each light has kind (${vocab.lights.join('|')}), screen position x,y (and z in metres for point lights), colour, intensity (0-2) and falloff (0 for a distant sun or moon, higher for lamps and torches). sun and moon are directional; torch, lamp and fire are point lights; window and area are area lights; glow is a screen or instrument glow; backlight is a rim; overcast is soft sky light. Contributions add, and each strong light casts its own shadow.`;
    if (phase === 'thumbnails') {
      const { views } = direction(target);
      return `Plan three different camera views of this established place as scene plans. Treat its fields as room data and keep its genre, subjects, lighting and materials. ${room}
${featureBrief(target)}
Each view picks an archetype and a camera, and 4-8 parts that block in the composition: the background (sky, or back_wall and side_walls indoors), the ground or floor, exactly one subject part and one or two supporting parts. The three views must differ in archetype or camera (projection or eye height). Suggested archetypes for this room: ${views.join(', ')}.
Archetypes: ${vocab.archetypes.join(', ')}.
${cams}
${fieldGuide}
Part kinds (space: variants):
${kindLines()}
Give each view a title and an intent naming what the viewer should read first. Then choose the strongest view and explain why.`;
    }
    if (phase === 'drawing') return `Develop the chosen view of this established place into a complete scene plan. Treat its fields as room data. ${room}
${featureBrief(target)}
Keep the chosen archetype, camera and subject. Keep the chosen view's major structures: walls, windows, arches and openings must remain; you may refine their size and detail, but do not replace a windowed wall with a plain one, and do not add a second side_walls part that would paint over the windows. Build 8-24 parts back to front in depth: background, far silhouettes, middle-distance structures, foreground framing and small dense detail (props, plants, rubble, light sources). The subject must stay large and unobstructed: give it a clear silhouette against a brighter or darker field and keep nearer parts away from it. Add atmosphere parts (haze, light_rays, rain, smoke) only where they help depth, and prefer soft window light over a hard light-ray burst.
${cams}
${fieldGuide}
Part kinds (space: variants):
${kindLines()}
Chosen view: ${JSON.stringify(input.study ? { ...input.study, plan: stripPlan(input.study.plan || {}) } : {})}`;
    if (phase === 'assessment') return `Review these two 320x200 pixel-art portraits at 2x nearest-neighbour scale. The first drawing is on the left and the revision is on the right. The brief is ${room}.
Judge four checks, each with one concrete visual observation:
subject: can the principal subject be recognised at a glance, with a clear silhouette and enough size?
shapes: do trees, rocks, clouds, buildings and props read as specific objects rather than blobs?
depth: do overlap, scale, haze and light separate near, middle and far?
pixels: is the dither a last touch-up over the sketch's shapes at a chunky pixel-art scale, and are edges painterly (value and hue, not black outlines), with light-source cores kept crisp but blocky?
Choose first or revision, explain with visual evidence, and set meetsStyle to true only if the preferred drawing passes all four checks.`;
    return `Look at the attached image of this scene plan against the brief. ${room}
First judge subject readability: is the subject (the part with role subject) recognisable at a glance? Then shapes, then depth and light. Name the biggest specific issue and the intended correction.
${(() => { const cv = coverage(target.description, input.plan); return (cv.missing.length ? `The brief names things the plan does not draw yet: ${cv.missing.map(f => `${f.noun} (${f.suggest})`).join(', ')}. If that thing is a small prop, add it. ` : '') + (!cv.subjectMatches && cv.lead ? `The subject should already be the ${cv.lead.noun}; do not move or resize major structures to fix this in review. ` : ''); })()}You may return a corrected palette and lights array if the colours or lights miss the brief, and 0-4 part edits that only add, remove or tweak small props (scatter, rubble, bones, ground_detail, rocks, plants, furniture, fire, lamps, signs). op set changes only the non-null fields of part [index]; op replace swaps part [index] for a complete small prop; op remove deletes part [index]; op add appends a new small prop (index null). Do not move, resize, replace or remove major structures (the subject, temple, mountains, sky, ground, floor, sea, walls, ceiling, camera or archetype). Do not change a major part's x, y, distance, size, width, kind or role. Keep the chosen view's composition; the final is painted over a fresh sketch of this same geometry.
${fieldGuide}
Part kinds (space: variants):
${kindLines()}
Here is the plan that produced the image:
${JSON.stringify(stripPlan(input.plan || {}))}`;
  }

  // The plan as the model should see it: no resolved palette.
  function stripPlan(plan) {
    const { palette, ...rest } = plan || {};
    const picks = palette && (palette.picks || (!palette.ramps ? palette : null));
    const lights = plan?.lights || (plan?.light ? [plan.light] : undefined);
    return { ...rest, ...(picks ? { palette: { mood: picks.mood || palette.mood, ...picks } } : {}), ...(lights ? { lights } : {}) };
  }

  function cleanPart(part) {
    const out = {};
    for (const [key, value] of Object.entries(part || {})) if (value !== null && value !== undefined && value !== '') out[key] = value;
    return out;
  }

  function cleanPlan(raw, options) {
    if (!raw || typeof raw !== 'object') throw Error('A scene plan must be an object.');
    const source = { ...raw, parts: Array.isArray(raw.parts) ? raw.parts.map(cleanPart) : raw.parts };
    if (source.camera) source.camera = cleanPart(source.camera);
    return Scene.normalize(source, options);
  }

  // Lenient check for plans already drawn (imports, the browser, studies): structural errors throw.
  function validate(raw, options = {}) {
    const { plan } = cleanPlan(raw, options);
    if (plan.parts.length < 3) throw Error('A scene plan needs at least three parts.');
    return plan;
  }

  // Strict check used before a model's plan is accepted; returns problems the model can fix.
  function check(raw, options = {}) {
    const { plan: loose, problems } = cleanPlan(raw, options);
    const description = options.description || loose.description;
    const { plan, notes } = Scene.compose(loose, { keep: options.keep, description });   // composition bands and subject fitting, so a weak plan still reads
    return { plan, notes, problems: [...problems.filter(p => !/variant "/.test(p)), ...Scene.problems(plan, { minParts: options.minParts ?? 6, description, requirePalette: options.requirePalette !== false })] };
  }

  function studyKey(plan) {
    return [plan.archetype, plan.camera.projection, plan.camera.eye].join('/');
  }

  function validateStudy(raw, options = {}) {
    const plan = validate(raw?.plan || raw, options);
    const study = { title: label(raw?.title, 80, plan.archetype.replace(/_/g, ' ')), view: studyKey(plan), intent: label(raw?.intent, 300, ''), plan };
    return study;
  }

  function validateStudies(raw, options = {}) {
    const list = Array.isArray(raw?.studies) ? raw.studies : slots.map(slot => raw?.studies?.[slot]).filter(Boolean);
    if (list.length !== 3) throw Error('Return three views and choose one.');
    const selected = typeof raw.selected === 'string' ? slots.indexOf(raw.selected) : raw.selected;
    if (!Number.isInteger(selected) || selected < 0 || selected > 2) throw Error('Choose one of the three views.');
    const studies = list.map(study => validateStudy(study, options));
    if (new Set(studies.map(study => study.view)).size !== 3) throw Error('The three views must differ in archetype, projection or eye height.');
    return { studies, selected, reason: label(raw.reason, 420, '') };
  }

  const editable = ['kind', 'variant', 'role', 'x', 'y', 'distance', 'size', 'width', 'count', 'state', 'material', 'texture', 'facing', 'yaw', 'seed'];
  const MAJOR_KINDS = new Set(['sky', 'cloud', 'haze', 'ground', 'floor', 'sea', 'dunes', 'mountains', 'hills',
    'temple_front', 'side_walls', 'back_wall', 'ceiling', 'cave_frame', 'tower', 'house', 'castle', 'wall_run',
    'ziggurat', 'pyramid', 'dome', 'gatehouse', 'road', 'river', 'lake', 'arch', 'planet', 'sun', 'moon', 'stairs', 'hill_town']);
  const SMALL_PROP_KINDS = new Set(['scatter', 'rubble', 'bones', 'ground_detail', 'rocks', 'bush', 'tree', 'grass',
    'furniture', 'fire', 'lamp_post', 'sign', 'gravestone', 'cart', 'statue', 'column', 'plant', 'reeds', 'fence']);
  const STRUCTURAL_KEYS = ['x', 'y', 'distance', 'size', 'width', 'kind', 'role', 'yaw', 'facing', 'count'];
  function isMajor(part) { return !part || part.role === 'subject' || MAJOR_KINDS.has(part.kind); }
  function isSmallProp(part) { return part && SMALL_PROP_KINDS.has(part.kind) && part.role !== 'subject'; }

  function revise(raw, review, options = {}) {
    const plan = validate(raw, options);
    const critique = label(review?.critique, 700);
    const edits = Array.isArray(review?.edits) ? review.edits : [];
    const hasPalette = !!review?.palette, hasLights = !!(review?.lights && review.lights.length);
    if (edits.length > 4) throw Error('Return at most four small-prop edits.');
    if (edits.length < 1 && !hasPalette && !hasLights) throw Error('Return a palette or lights correction, or one to four small-prop edits.');
    const parts = plan.parts.map(part => ({ ...part }));
    const removed = new Set(), changed = [];
    for (const edit of edits) {
      const index = edit?.index, part = cleanPart(edit?.part);
      if (edit?.op === 'add') {
        if (!part.kind) throw Error('An added part needs a kind.');
        if (!isSmallProp(part)) throw Error('reviews may only add small props (scatter, rubble, bones, ground_detail, rocks, plants, furniture, fire, lamps, signs); do not add or move major structures.');
        parts.push(part); changed.push(parts.length - 1); continue;
      }
      if (!Number.isInteger(index) || !parts[index] || removed.has(index)) throw Error(`The review named an invalid part index ${index}.`);
      if (isMajor(parts[index]) && (edit.op === 'remove' || edit.op === 'replace'))
        throw Error(`do not ${edit.op} major structure ${parts[index].kind} (part ${index}); reviews may only change palette, lights, and small props.`);
      if (edit.op === 'remove') { removed.add(index); changed.push(index); continue; }
      if (edit.op === 'replace') { if (!part.kind) throw Error('A replacement part needs a kind.'); if (!isSmallProp(part)) throw Error('a replacement must be a small prop, not a major structure.'); parts[index] = part; }
      else if (edit.op === 'set') {
        if (isMajor(parts[index])) {
          const bad = STRUCTURAL_KEYS.filter(key => key in part && part[key] !== parts[index][key] && part[key] != null);
          if (bad.length) throw Error(`do not move or resize major structure ${parts[index].kind} (part ${index}); tried to change ${bad.join(', ')}. reviews may only change palette, lights, and small props.`);
        }
        for (const key of editable) if (key in part) parts[index][key] = part[key];
      }
      else throw Error(`Unknown edit op ${edit?.op}.`);
      changed.push(index);
    }
    const next = Scene.normalize({ ...plan, parts: parts.filter((_, i) => !removed.has(i)),
      ...(review.palette ? { palette: review.palette } : {}), ...(review.lights ? { lights: review.lights } : {}) }, options).plan;
    const sameParts = JSON.stringify(next.parts) === JSON.stringify(plan.parts);
    const samePal = JSON.stringify(next.palette?.picks || next.palette) === JSON.stringify(plan.palette?.picks || plan.palette);
    const sameLights = JSON.stringify(next.lights || next.light) === JSON.stringify(plan.lights || plan.light);
    if (sameParts && samePal && sameLights) throw Error('The review repeated the existing plan. Apply a visible correction to the palette, lights, or a small prop.');
    return { critique, changed: [...new Set(changed)].sort((a, b) => a - b), plan: next, readability: review.readability };
  }

  function paint(ctx, plan, _seed, options = {}) {
    return Scene.paint(ctx, plan.format === version ? plan : validate(plan), options);
  }

  // A thumbnail: the full render scaled into the target canvas.
  function sketch(ctx, study) {
    const plan = study.plan || study;
    const result = Scene.render(plan.format === version ? plan : validate(plan));
    const doc = typeof document === 'object' ? document : null;
    if (!doc) return result;
    const paper = doc.createElement('canvas');
    paper.width = width; paper.height = height;
    const pc = paper.getContext('2d'), img = pc.createImageData(width, height);
    img.data.set(result.rgba); pc.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(paper, 0, 0, ctx.canvas.width, ctx.canvas.height);
    return result;
  }

  // JSON schemas for strict structured output; every field present, unknowns null.
  const listLights = () => { const extra = ['fire', 'area']; const all = [...vocab.lights]; for (const k of extra) if (!all.includes(k)) all.push(k); return all; };
  const S = { type: 'string' }, N = { type: ['number', 'null'] }, I = { type: ['integer', 'null'] };
  const nullable = values => ({ type: ['string', 'null'], enum: [...values, null] });
  const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const partSchema = object({ kind: { type: 'string', enum: Scene.KINDS }, variant: { type: ['string', 'null'] }, role: { type: 'string', enum: vocab.roles },
    x: N, y: N, distance: N, size: N, width: N, count: I, state: nullable(vocab.states), material: nullable(vocab.materials),
    texture: nullable(vocab.textures), facing: nullable(['across', 'along']), yaw: N });
  const cameraSchema = object({ projection: { type: 'string', enum: vocab.projections }, eye: { type: 'string', enum: vocab.eyes },
    lens: { type: 'string', enum: vocab.lenses }, horizon: N, vanish: N, yaw: N, tilt: N });
  const lightItemSchema = object({ kind: { type: 'string', enum: listLights() }, x: N, y: N, z: N, colour: { type: ['string', 'null'] }, intensity: N, falloff: N });
  const paletteSchema = object({ mood: S, skyTop: S, skyBottom: S, light: S, ground: S, stone: S, foliage: S, water: S, haze: S, accent: S, skin: S });
  const terrainSchema = object({ type: { type: 'string', enum: vocab.terrainTypes || ['flat', 'rolling', 'hilly', 'mountainous', 'plateau', 'valley', 'coastal_cliffs', 'dunes', 'badlands', 'terraced'] }, relief: N, seed: I });
  const planFields = { archetype: { type: 'string', enum: vocab.archetypes }, camera: cameraSchema, lights: { type: 'array', items: lightItemSchema }, palette: paletteSchema, terrain: terrainSchema, parts: { type: 'array', items: partSchema } };
  const studySchema = object({ title: S, intent: S, ...planFields });
  const schemas = {
    thumbnails: object({ studies: object(Object.fromEntries(slots.map(slot => [slot, studySchema]))), selected: { type: 'string', enum: slots }, reason: S }),
    drawing: object(planFields),
    review: object({ critique: S, readability: object({ subject: S, shapes: S, depth: S }),
      edits: { type: 'array', items: object({ index: I, op: { type: 'string', enum: ['set', 'replace', 'remove', 'add'] }, part: { anyOf: [partSchema, { type: 'null' }] } }) },
      palette: { anyOf: [paletteSchema, { type: 'null' }] }, lights: { anyOf: [{ type: 'array', items: lightItemSchema }, { type: 'null' }] } }),
    assessment: object({ preferred: { type: 'string', enum: ['first', 'revision'] }, reason: S, meetsStyle: { type: 'boolean' },
      subject: S, shapes: S, depth: S, pixels: S }),
  };

  return { version, width, height, slots, views: vocab.archetypes, assessmentKeys, direction, workOrder, validate, check, features, coverage,
    validateStudy, validateStudies, revise, paint, sketch, schemas, stripPlan, vocabulary: vocab };
});
