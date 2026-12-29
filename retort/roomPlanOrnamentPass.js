'use strict';
const SurfaceArt = require('../assets/surfaceArt');
const Mosaics = require('../assets/mosaicDesigns');
const Carvings = require('../assets/stoneCarvings');
const DesignCatalog = require('../assets/designCatalog');
const FrescoDesigns = require('../assets/frescoDesigns');
const Repair = require('./generationRepair');
const { mountFloorMosaic, mountWallInRoom, roomCenter } = require('./surfaceArtPlacement');

const VERSION = 1;
const PLACEMENT_ROLES = Object.freeze([
  'threshold_inlay',
  'aisle_runner',
  'focal_medallion',
  'wall_frieze',
  'cornice_band',
  'dado_band',
  'skirting_band',
  'shrine_backdrop',
  'side_accent'
]);

const ROLE_TO_STONEWORK = Object.freeze({
  cornice_band: 'cornice',
  dado_band: 'dado',
  skirting_band: 'skirting',
  wall_frieze: 'dado',
  shrine_backdrop: 'dado',
  side_accent: 'dado'
});

function buildRoomSummary(rooms = [], anchors = null) {
  if (!Array.isArray(rooms) || !rooms.length) return [];
  return rooms.map((r, i) => {
    let hierarchy = 'secondary';
    if (anchors) {
      if (i === anchors.entranceIndex) hierarchy = 'entrance';
      else if (i === anchors.approachIndex) hierarchy = 'main_approach';
      else if (i === anchors.destinationIndex) hierarchy = 'destination';
      else if (anchors.mainRoute?.includes(i)) hierarchy = 'main_route';
    } else if (i === 0 || r.role === 'entrance') {
      hierarchy = 'entrance';
    }
    return {
      roomIndex: i,
      role: r.role || 'chamber',
      shape: r.shape || 'hall',
      w: r.w,
      h: r.h,
      roofStyle: r.roofStyle || null,
      columnOrder: r.columnOrder || null,
      floor: r.floor ?? 0,
      clearance: r.clearance ?? 4,
      hierarchy
    };
  });
}

const BOILERPLATE_ORNAMENT_RE = /\b(deliberate focal ornament|hinting at continuity|framing the secondary hall|required suite quota|ornament pass)\b/i;
const STORY_STOPWORDS = new Set(['the','and','for','with','from','that','this','into','over','upon','near','under','their','room','hall','wall','floor','stone','ancient','ruined','temple','chamber','space','focal','main','side','pass','ornament','piece','motif','story','rite']);
function storyKeywords(storyThread) {
  if (!storyThread || typeof storyThread !== 'object') return [];
  const raw = [storyThread.title, storyThread.focalSubject, storyThread.riteOrPurpose, ...(Array.isArray(storyThread.recurringMotifs) ? storyThread.recurringMotifs : [])].filter(Boolean).join(' ');
  const words = raw.toLowerCase().match(/[a-z]{4,}/g) || [];
  return [...new Set(words.filter(w => !STORY_STOPWORDS.has(w)))];
}
function formatStoryBrief(storyThread) {
  if (!storyThread || typeof storyThread !== 'object') return '';
  const motifs = Array.isArray(storyThread.recurringMotifs) ? storyThread.recurringMotifs.filter(Boolean).join(', ') : '';
  return 'UNIFIED ROOM STORY & RITE COHESION: Theme "' + String(storyThread.title || '').trim() + '" — focal subject: ' + String(storyThread.focalSubject || '').trim() + '; rite/purpose: ' + String(storyThread.riteOrPurpose || '').trim() + (motifs ? '; recurring visual motifs: ' + motifs : '') + '. Every fresco, mosaic, relief, inscription, and molding must depict concrete in-world imagery tied to this specific story, its focal landmark, and its puzzle rather than generic architectural filler. Never echo meta/prompt phrases like "deliberate focal ornament" or "hinting at continuity".';
}
function promptGuidance({ indoor, genre, styleLabel, roomCount, anchors = null, rooms = [], quotas = null, storyThread = null } = {}) {
  const styleDesc = styleLabel ? ` (${styleLabel})` : '';
  if (indoor) {
    const destIdx = Number.isInteger(anchors?.destinationIndex) ? anchors.destinationIndex : null;
    const destRole = destIdx !== null ? (rooms[destIdx]?.role || 'destination') : null;
    const destLine = destIdx !== null
      ? `Give the destination/climax chamber (roomIndex ${destIdx}, role "${destRole}") its own deliberate focal ornament (e.g. shrine_backdrop wall mosaic or fresco, focal_medallion floor mosaic, or carved inscription) rather than placing everything in the entrance and approach.`
      : 'Give the climax/destination chamber its own deliberate focal ornament rather than placing everything in the entrance and approach.';
    return [
      `ROOM-PLAN ORNAMENT PASS (${genre || 'fantasy'}${styleDesc}):`,
      `Author surface ornaments tied directly to the ${roomCount || 'repacked'} rooms in the room plan using roomIndex and placementRole.`,
      'Draw from the full ornament suite across rooms: floor mosaics (surface:"floor", kind:"mosaic", format:"mural" with mosaicPattern and mosaicShape), wall mosaics (surface:"wall", kind:"mosaic", format:"mural"), frescoes (surface:"wall", kind:"fresco", format:"mural" with aspectRatio), carved inscriptions (surface:"wall", kind:"inscription", format:"panel" with short carved text), architectural reliefs (surface:"wall", kind:"relief" with carvingStyle/carvingBorder/carvingDepth), and carved moldings (surface:"wall", kind:"molding", format:"mural" with carvingStyle at cornice_band/dado_band/skirting_band).',
      destLine,
      ...(anchors?.mainRoute?[`The authored walking route follows room indices ${anchors.mainRoute.join(' -> ')}. The reveal is ${anchors.reveal?.kind||'threshold'} from room ${anchors.reveal?.roomIndex??anchors.approachIndex}; tie threshold inlays and aisle runners to those actual rooms, and place focal ornaments in the destination. If a focal landmark is selected (${anchors.focalFeature||'architecture'}), let the decoration lead toward or explain it.`]:[]),
      'Give each work a distinctive title and a specific narrative subject from the supplied room identity and world: a remembered rite, event, creature, craft, patron or local tradition. Use the medium and placement to express that story. Avoid labels that merely repeat the kind or placement role, and do not import a foreign civilization solely because the room contains stone or sand. Decoration may depict history, never new completed quests or puzzle solutions.',
      'Use label for the title and description for its inspected caption. Frescoes and mosaics tell their stories through imagery and ornament. Reserve carved words for inscriptions. Write player-facing captions in ordinary prose. Give every ornament, including every accent, its own meaningful title and its own caption. No two titles or descriptions may repeat, even in different rooms. Each label must be a short descriptive title made of words, never punctuation or a placeholder. Each description must be one or two plain English sentences about a different image, material, or detail specific to the room and placement.',
      `REQUIRED SUITE QUOTAS for multi-room plans: include at least one wall fresco/mural (kind:"fresco", surface:"wall", format:"mural", aspectRatio:2), at least one mosaic (kind:"mosaic", surface:"floor" or "wall", with mosaicPattern & mosaicShape), at least one architectural stonework or epigraphic piece (relief, molding, or inscription — every kind:"inscription" MUST supply a non-empty single-line carved text string, never null), and at least ${quotas?.ornaments?.minDistinctCategories || 3} distinct ornament types/surfaces overall.${quotas?.ornaments?.requiredRooms?.length ? ' Required rooms that must receive >=1 ornament: roomIndex ' + quotas.ornaments.requiredRooms.join(', ') + '. Scale ornament density by room footprint and role (grand halls/sanctums get 1-2 focal pieces; compact side rooms stay lighter).' : ' Include at least one ornament in the destination/climax room.'}`
,
      formatStoryBrief(storyThread)
    ].filter(Boolean).join(' ');
  }
  return [
    `OUTDOOR ORNAMENT PASS (${genre || 'fantasy'}${styleDesc}):`,
    'Author 1-3 surface ornaments (threshold_inlay, focal_medallion, wall_frieze, or shrine_backdrop) tied to the primary approach, monument, or building facade using the genre ornament and mosaic vocabulary.',
    'Use label for the title and description for its inspected caption. Frescoes and mosaics tell their stories through imagery and ornament. Give every ornament, including every accent, its own meaningful title and its own caption. No two titles or descriptions may repeat, even in different rooms. Each label must be a short descriptive title made of words, never punctuation or a placeholder. Each description must be one or two plain English sentences about a different image, material, or detail specific to the room and placement.',
    formatStoryBrief(storyThread)
  ].filter(Boolean).join(' ');
}

function itemParameters(vocab, roomCount) {
  const C = require('./generationContracts');
  return {
    roomIndex: { type: Number, enum: Array.from({ length: Math.max(1, roomCount) }, (_, i) => i) },
    placementRole: C.choice(PLACEMENT_ROLES),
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
    label: require('./localGrammar').attach(C.nonblankText(72, 'A unique, meaningful single-line title of several words separated by spaces for this ornament. Use words, not punctuation or underscores, and never repeat another ornament title.'), { kind: 'title' }),
    description: C.nonblankText(180, 'One or two concise plain English sentences describing this ornament. Name an image or detail specific to its room and placement; do not repeat another ornament description.'),
    motifs: { type: [C.nonblankText(28)], minItems: 1, maxItems: 4 }
  };
}

function compactPortfolio(item, context) {
  const { rooms, quotas: { ornaments: quota } } = context;
  if (rooms.length < 3 || !quota.minimums.fresco) return null;
  const C = require('./generationContracts');
  const { alternatives } = require('./structuredSchema');
  const { roomIndex, placementRole, pigments, label, description, motifs } = item;
  const [destination = rooms.length - 1, approach] = quota.requiredRooms;
  const floorRoles = ['threshold_inlay', 'aisle_runner', 'focal_medallion', 'side_accent'];
  const wallRoles = ['wall_frieze', 'shrine_backdrop', 'side_accent'];
  const requiredField = field => ({ ...field, optional: false });
  const carving = { carvingStyle: requiredField(item.carvingStyle), carvingBorder: item.carvingBorder,
    carvingDepth: item.carvingDepth, ornamentSecond: item.ornamentSecond, ornamentWeave: item.ornamentWeave };
  const media = {
    mosaic: { surface: item.surface, mosaicPattern: requiredField(item.mosaicPattern), mosaicShape: requiredField(item.mosaicShape) },
    fresco: { aspectRatio: requiredField(item.aspectRatio) },
    relief: carving,
    inscription: { text: requiredField(item.text) },
    molding: carving
  };
  const roles = { mosaic: placementRole, fresco: C.choice(wallRoles), relief: C.choice(wallRoles),
    inscription: C.choice(wallRoles), molding: C.choice(['cornice_band', 'dado_band', 'skirting_band']) };
  const piece = (kind, roomChoices = roomIndex) => ({
    roomIndex: roomChoices, kind: C.choice([kind]), placementRole: roles[kind], pigments, label, description, motifs,
    ...media[kind]
  });
  const choice = branches => alternatives(branches[0], branches);
  const mosaicRooms = Number.isInteger(approach) ? [approach] : roomIndex.enum.filter(i => i !== destination);
  const mosaic = piece('mosaic', { ...roomIndex, enum: mosaicRooms });
  const mosaicOptions = ['floor', 'wall'].map(surface => ({
    ...mosaic, surface: C.choice([surface]), placementRole: C.choice(surface === 'floor' ? floorRoles : wallRoles)
  }));
  const parameters = {
    mosaic: choice(mosaicOptions),
    fresco: C.object(piece('fresco', { ...roomIndex, enum: [destination] })),
    relief: C.object(piece('relief'))
  };
  if (quota.minDistinctCategories >= 4) parameters.detail = choice([piece('inscription'), piece('molding')]);
  const required = Object.keys(parameters);
  const otherMedia = Object.keys(media).filter(kind => kind !== 'mosaic').map(kind => piece(kind));
  const anyMosaicRoom = mosaicOptions.map(branch => ({ ...branch, roomIndex }));
  parameters.accents = { type: [choice([...anyMosaicRoom, ...otherMedia])], minItems: quota.min - required.length, maxItems: quota.max - required.length };

  function decode(answer) {
    const paths = [...required, ...answer.accents.map((_, i) => `accents[${i}]`)];
    const items = [...required.map(key => answer[key]), ...answer.accents].map(piece => ({
      ...piece, surface: piece.surface || 'wall', format: piece.kind === 'inscription' ? 'panel' : 'mural'
    }));
    try { validateAuthoredOrnaments(items, context); }
    catch (error) {
      if (!error.issues) throw error;
      throw Repair.invalid(error.issues.map(issue => ({ ...issue,
        path: issue.path.replace(/^\$\.ornaments\[(\d+)\]/, (_, i) => '$.' + paths[i]) })));
    }
    return { ornaments: items };
  }
  const brief = 'Author one coordinated set of surface artworks for the built rooms. Fill each named artwork slot and use accents for other pieces. ' +
    'Use the room indices and placement roles allowed by each field. Make the works lead along the walking route toward its reveal where it fits the story. ' +
    'Give each piece an original title, a concrete image or pattern tied to the supplied story and world, and an ordinary prose caption. Give every ornament, including every accent, its own meaningful title and its own caption. No two titles or descriptions may repeat, even in different rooms. Each label must be a short descriptive title made of words, never punctuation or a placeholder. Each description must be one or two plain English sentences about a different image, material, or detail specific to the room and placement. ' +
    'Mosaics and frescoes depict imagery. Only an inscription carries carved words. Keep established world facts and puzzle solutions intact.';
  return { parameters, decode, brief };
}

function validateAuthoredOrnaments(items, { rooms = [], anchors = null, suite = null, quotas = null, storyThread = null } = {}) {
  if (!Array.isArray(items) || !items.length) {
    throw new Error('ornaments must be a non-empty array of authored room-plan ornaments.');
  }
  const validPatterns = new Set(Mosaics.patterns || []);
  const validShapes = new Set(Mosaics.shapes || ['rectangle', 'circle', 'hexagon', 'octagon']);
  const validCarvings = new Set([...(Carvings.allStyles || []), ...(DesignCatalog.ORNAMENTS || [])]);
  const validBorders = new Set(Carvings.borders || []);
  const validWeaves = new Set(DesignCatalog.WEAVES || []);
  const validPigments = new Set(['vermilion', 'lapis', 'verdigris', 'ochre']);
  const maxRoom = Math.max(0, rooms.length - 1);
  const labelIssues = [];
  const seenKeys = new Set();
  const seenDescriptions = new Set();
  const descriptionIssues = [];

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    if (!a || typeof a !== 'object') throw new Error(`ornaments[${i}] must be an object.`);
    if (!['mosaic', 'relief', 'fresco', 'inscription', 'molding'].includes(a.kind)) {
      throw new Error(`ornaments[${i}].kind must be mosaic, relief, fresco, inscription, or molding.`);
    }
    if (!['floor', 'wall'].includes(a.surface)) {
      throw new Error(`ornaments[${i}].surface must be floor or wall.`);
    }
    if ((a.kind === 'fresco' || a.kind === 'molding') && a.surface !== 'wall') {
      throw new Error(`ornaments[${i}] (${a.kind}) must use surface:"wall".`);
    }
    if (!PLACEMENT_ROLES.includes(a.placementRole)) {
      throw new Error(`ornaments[${i}].placementRole must be one of ${PLACEMENT_ROLES.join(', ')}.`);
    }
    if (rooms.length && (!Number.isInteger(a.roomIndex) || a.roomIndex < 0 || a.roomIndex > maxRoom)) {
      throw new Error(`ornaments[${i}].roomIndex must be an integer between 0 and ${maxRoom}.`);
    }
    if (typeof a.description !== 'string' || !a.description.trim() || /[<>\r\n]/.test(a.description)) {
      throw new Error(`ornaments[${i}].description must be a single-line string.`);
    }
    const label = typeof a.label === 'string' ? a.label.trim() : '';
    const key = label.toLowerCase().replace(/[_\s]+/g, ' ');
    const descriptionKey = a.description.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (seenDescriptions.has(descriptionKey)) {
      descriptionIssues.push({ unique: true, path: '$.ornaments[' + i + '].description',
        message: 'Write a distinct plain English caption for this ' + a.kind + ' in room ' + a.roomIndex +
          '. Describe a different image, material, or detail specific to this room and placement.' });
    } else seenDescriptions.add(descriptionKey);
    if (!label || /[<>\r\n]/.test(a.label) || !/[\p{L}]/u.test(label) || /^(?:none|null|n\/a|untitled)$/i.test(label) || seenKeys.has(key)) {
      labelIssues.push({ unique: true, path: `$.ornaments[${i}].label`,
        message: `Give this ${a.kind} in room ${a.roomIndex} a distinct single-line title reflecting its existing description: ${a.description.slice(0, 180)}` });
    } else seenKeys.add(key);
    if (!Array.isArray(a.motifs) || !a.motifs.length || a.motifs.some(m => typeof m !== 'string' || !m.trim() || /[<>\r\n]/.test(m))) {
      throw new Error(`ornaments[${i}].motifs must be 1-6 single-line strings.`);
    }
    if (a.pigments !== undefined && !validPigments.has(a.pigments)) {
      throw new Error(`ornaments[${i}].pigments must be vermilion, lapis, verdigris, or ochre.`);
    }
    if (a.kind === 'mosaic') {
      if (!a.mosaicPattern || !validPatterns.has(a.mosaicPattern)) {
        throw new Error(`ornaments[${i}] (mosaic) requires a valid mosaicPattern from the vocabulary.`);
      }
      if (!a.mosaicShape || !validShapes.has(a.mosaicShape)) {
        throw new Error(`ornaments[${i}] (mosaic) requires a valid mosaicShape (rectangle/circle/hexagon/octagon).`);
      }
    }
    if (a.kind === 'relief' || a.kind === 'molding') {
      if (!a.carvingStyle || !validCarvings.has(a.carvingStyle)) {
        throw new Error(`ornaments[${i}] (${a.kind}) requires a valid carvingStyle from the vocabulary.`);
      }
      if (a.ornamentSecond !== undefined && a.ornamentSecond !== null && a.ornamentSecond !== '' && !validCarvings.has(a.ornamentSecond)) {
        throw new Error(`ornaments[${i}].ornamentSecond is not a valid carving style.`);
      }
      if (a.ornamentWeave !== undefined && a.ornamentWeave !== null && a.ornamentWeave !== '' && !validWeaves.has(a.ornamentWeave)) {
        throw new Error(`ornaments[${i}].ornamentWeave is not a valid weave.`);
      }
      if (a.carvingBorder !== undefined && a.carvingBorder !== null && a.carvingBorder !== '' && !validBorders.has(a.carvingBorder)) {
        throw new Error(`ornaments[${i}].carvingBorder is not a valid carvingBorder.`);
      }
    }
    if (a.kind === 'inscription') {
      if (typeof a.text !== 'string' || !a.text.trim() || /[<>\r\n]/.test(a.text)) {
        throw new Error(`ornaments[${i}] (inscription) requires a short single-line carved text string.`);
      }
    }
  }
  // Prevent duplicate identical ornaments in the same room and single-medium collapse on multi-room plans.
  if (labelIssues.length) {
    const repairing = new Set(labelIssues.map(issue => issue.path));
    const taken = [...new Set(items.filter((item, i) => !repairing.has('$.ornaments[' + i + '].label'))
      .map(item => typeof item.label === 'string' ? item.label.trim() : '').filter(Boolean))];
    const usedWords = new Set(items.flatMap(item => String(item.label || '').toLowerCase().match(/[a-z]+/g) || []));
    const assigned = new Set();
    const common = new Set(['with','from','this','that','these','those','wall','walls','floor','shows','bears','bearing','along','beside','their','there','into','under','beneath','above','across','small','row','rows','scene','depicts','records','purpose','place','where','while','which','stone','carved','raised','band']);
    for (const issue of labelIssues) {
      const index = Number(issue.path.match(/[0-9]+/)[0]), item = items[index];
      const room = rooms[item.roomIndex];
      const candidates = [...new Set([...(item.motifs || []), item.description, room?.role || '', item.kind]
        .join(' ').toLowerCase().match(/[a-z]{4,}/g) || [])].filter(word => !common.has(word));
      let words = candidates.filter(word => !usedWords.has(word) && !assigned.has(word));
      if (!words.length) words = candidates.filter(word => !assigned.has(word));
      if (!words.length) words = candidates;
      words = words.slice(0, 3);
      words.forEach(word => assigned.add(word));
      if (words.length) issue.titleWords = words;
      issue.message += ' This title is for ' + item.kind + ' (' + String(item.placementRole).replace(/_/g, ' ') + ') in room ' + item.roomIndex +
        (room && room.role ? ' (' + room.role + ')' : '') + '. Write a meaningful title using words. Already accepted titles: ' + JSON.stringify(taken) + '.' +
        ' Every replacement title must differ from these titles and from every other replacement title.' +
        (words.length ? ' Include at least one of these distinguishing words in the new title: ' + words.join(', ') + '.' : '');
    }
    throw Repair.invalid([...labelIssues, ...descriptionIssues]);
  }
  if (descriptionIssues.length) throw Repair.invalid(descriptionIssues);
  if (items.length >= 3 && rooms.length >= 2) {
    const kindsUsed = new Set(items.map(a => a.kind));
    if (kindsUsed.size < 2) {
      throw new Error('All ' + items.length + ' ornaments used the same kind (' + [...kindsUsed][0] + '). Vary mediums across the room plan (include at least one floor or wall mosaic alongside reliefs/frescoes/inscriptions/moldings).');
    }
    if (!kindsUsed.has('mosaic')) {
      throw new Error('Include at least one authored mosaic (kind:"mosaic", surface:"floor" or "wall", with mosaicPattern and mosaicShape) in the multi-room ornament plan.');
    }
  }
  if (items.length >= 3 && rooms.length >= 3) {
    const roomsUsed = new Set(items.map(a => a.roomIndex));
    if (roomsUsed.size < 2) {
      throw new Error('Ornaments are concentrated in a single room. Distribute ornaments across at least 2 rooms including the climax/destination space.');
    }
    const destIdx = Number.isInteger(anchors?.destinationIndex) ? anchors.destinationIndex : null;
    if (destIdx !== null && destIdx >= 0 && destIdx < rooms.length && !roomsUsed.has(destIdx)) {
      const destRole = rooms[destIdx]?.role || 'destination';
      throw new Error('The destination/climax room (roomIndex ' + destIdx + ', role "' + destRole + '") received no ornament-pass addition. Include at least one authored ornament for roomIndex ' + destIdx + '.');
    }
  }
  if (items.length >= 4 && rooms.length >= 3) {
    const vocabKinds = new Set(Array.isArray(suite?.ornamentVocabulary?.kinds) && suite.ornamentVocabulary.kinds.length
      ? suite.ornamentVocabulary.kinds
      : ['mosaic', 'relief', 'fresco', 'inscription', 'molding']);
    const minCats = Math.min(items.length, quotas?.ornaments?.minDistinctCategories || 3);
    const categories = new Set(items.map(a => a.kind === 'mosaic' ? (a.surface + '_mosaic') : a.kind));
    if (categories.size < minCats) {
      throw new Error('Use at least ' + minCats + ' distinct ornament types/surfaces across the multi-room plan (combine floor_mosaic, wall_mosaic, fresco, inscription, relief, and/or molding) instead of repeating one medium.');
    }
    const needFresco = quotas?.ornaments?.minimums ? (quotas.ornaments.minimums.fresco || 0) : (vocabKinds.has('fresco') ? 1 : 0);
    if (needFresco > 0 && items.filter(a => a.kind === 'fresco').length < needFresco) {
      throw new Error('Include at least ' + needFresco + ' authored wall fresco/mural (kind:"fresco", surface:"wall", format:"mural", with aspectRatio 1.5/2/2.5 and pigments) in the multi-room ornament plan.');
    }
    const hasStoneworkOrEpigraphic = items.some(a => a.kind === 'relief' || a.kind === 'molding' || a.kind === 'inscription');
    if (!hasStoneworkOrEpigraphic) {
      throw new Error('Include at least one architectural stonework or epigraphic ornament (kind:"relief", kind:"molding", or kind:"inscription" with text) alongside mosaics and frescoes.');
    }
    const reqRooms = Array.isArray(quotas?.ornaments?.requiredRooms) ? quotas.ornaments.requiredRooms : [];
    const roomsUsed = new Set(items.map(a => a.roomIndex));
    for (const rIdx of reqRooms) {
      if (rIdx >= 0 && rIdx < rooms.length && !roomsUsed.has(rIdx)) {
        const rRole = rooms[rIdx]?.role || 'chamber';
        throw new Error('Required room (roomIndex ' + rIdx + ', role "' + rRole + '") received no ornament-pass addition. Include at least one authored ornament for roomIndex ' + rIdx + '.');
      }
    }
  }
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    const combined = [a.label, a.description].filter(Boolean).join(' ');
    if (BOILERPLATE_ORNAMENT_RE.test(combined)) {
      throw new Error('ornaments[' + i + '] echoes generic prompt wording ("' + combined.slice(0, 80) + '"). Describe concrete in-world imagery, subjects, and materials tied to this specific room.');
    }
  }
  const storyTerms = storyKeywords(storyThread);
  if (storyTerms.length >= 2 && items.length >= 2) {
    let aligned = 0;
    for (const a of items) {
      const hay = [a.label, a.description, a.text, ...(Array.isArray(a.motifs) ? a.motifs : [])].filter(Boolean).join(' ').toLowerCase();
      if (storyTerms.some(term => hay.includes(term.slice(0, Math.min(term.length, 5))))) aligned++;
    }
    const needed = Math.min(2, items.length);
    if (aligned < needed) {
      const motifs = Array.isArray(storyThread.recurringMotifs) ? storyThread.recurringMotifs.join(', ') : '';
      throw new Error('Ornament suite does not reinforce the room storyThread "' + (storyThread.title || 'theme') + '" (only ' + aligned + ' of ' + items.length + ' items echo its subject/motifs). Tie at least ' + needed + ' ornaments explicitly to ' + (storyThread.focalSubject || storyThread.title) + (motifs ? ' and motifs: ' + motifs : '') + '.');
    }
  }
  return items;
}

function sanitizeLine(value) {
  return typeof value === 'string' ? value.replace(/[<>\r\n]+/g, ' ').trim() : '';
}

function compileAuthoredEntry(raw, { rooms = [], suite = null, spec = {} } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const roomIndex = Number.isInteger(raw.roomIndex) && raw.roomIndex >= 0 && raw.roomIndex < rooms.length ? raw.roomIndex : 0;
  const room = rooms[roomIndex] || null;
  const textContext = [spec?.source?.roomName, spec?.source?.description, suite?.genre, raw.label].filter(Boolean).join(' ');
  const style = FrescoDesigns.tradition(textContext);

  const entry = {
    kind: raw.kind,
    surface: raw.surface,
    format: raw.format || (raw.surface === 'floor' && raw.kind === 'mosaic' ? 'mural' : (raw.kind === 'inscription' ? 'panel' : 'mural')),
    label: sanitizeLine(raw.label),
    description: sanitizeLine(raw.description),
    motifs: (raw.motifs || []).map(sanitizeLine).filter(Boolean).slice(0, 6),
    text: sanitizeLine(raw.text),
    pigments: raw.pigments || 'lapis',
    composition: raw.composition || 'judgment',
    roomIndex,
    roomRole: room?.role || 'chamber',
    placementRole: raw.placementRole,
    source: 'room-plan-ornament-pass'
  };

  if (entry.kind === 'mosaic') {
    entry.style = style;
    entry.mosaicPattern = raw.mosaicPattern;
    entry.mosaicShape = raw.mosaicShape;
    entry.figures = Mosaics.figures(entry);
  } else if (entry.kind === 'relief' || entry.kind === 'molding') {
    const isMolding = entry.kind === 'molding';
    if (isMolding) {
      entry.kind = 'relief';
      entry.ornamentKind = 'molding';
      entry.molding = true;
      entry.moldingStyle = raw.carvingStyle;
    }
    entry.carvingStyle = raw.carvingStyle;
    if (raw.ornamentSecond && raw.ornamentSecond !== raw.carvingStyle) {
      entry.ornamentSecond = raw.ornamentSecond;
      if (raw.ornamentWeave) entry.ornamentWeave = raw.ornamentWeave;
    }
    if (raw.carvingBorder) entry.carvingBorder = raw.carvingBorder;
    entry.stoneworkRole = ROLE_TO_STONEWORK[raw.placementRole] || (isMolding ? 'cornice' : 'dado');
    entry.carvingDepth = raw.carvingDepth === 'raised' ? 'raised' : 'incised';
  } else if (entry.kind === 'fresco') {
    entry.style = style;
    entry.aspectRatio = [1.5, 2, 2.5].includes(raw.aspectRatio) ? raw.aspectRatio : 2;
    entry.scene = FrescoDesigns.sceneFor(textContext);
    entry.figures = FrescoDesigns.figures(entry);
  }
  return entry;
}

function resolveTargetPoint(entry, room, anchors, dungeon) {
  if (entry.placementRole === 'threshold_inlay' && anchors?.threshold) return anchors.threshold;
  if (entry.placementRole === 'aisle_runner' && anchors?.mainRoute&&room) return roomCenter(room);
  if (entry.placementRole === 'aisle_runner' && anchors?.approachCenter) return anchors.approachCenter;
  if (entry.placementRole === 'focal_medallion' && room) return roomCenter(room);
  return room ? roomCenter(room) : (dungeon.start || { x: 0, y: 0 });
}

function apply(dungeon, spec = {}, runtime = {}) {
  const planObj = dungeon?.blueprint?.ornamentPlan || spec?.ornamentPlan || null;
  const rawItems = Array.isArray(planObj?.items) ? planObj.items : [];
  if (!rawItems.length) {
    return {
      status: 'none',
      hasPlan: false,
      requested: 0,
      placed: 0,
      mosaics: 0,
      floorMosaics: 0,
      wallMosaics: 0,
      reliefs: 0,
      frescoes: 0,
      inscriptions: 0,
      moldings: 0,
      byRoom: {},
      dropped: [],
      items: []
    };
  }

  const rooms = Array.isArray(dungeon.indoorRooms) ? dungeon.indoorRooms : [];
  const anchors = dungeon.spatialAnchors || null;
  const suite = require('./genreAssetPolicy').architecturalSuite(spec);
  const { createCanvas, librarySprite, hash, candidates = [], walls, used = new Set(), groups = new Map(), centers = [] } = runtime;
  const glyphs = spec.puzzleMechanism?.glyphs || [];

  // Place floor mosaics and focal pieces first so wall friezes & accents compose around them.
  const compiled = rawItems
    .map(raw => compileAuthoredEntry(raw, { rooms, suite, spec }))
    .filter(Boolean)
    .sort((a, b) => Number(b.surface === 'floor') - Number(a.surface === 'floor'));

  const placed = [];
  const dropped = [];
  const byRoom = {};

  for (const row of compiled) {
    const room = rooms[row.roomIndex] || null;
    const targetPoint = resolveTargetPoint(row, room, anchors, dungeon);
    let mount = null;

    if (row.surface === 'floor') {
      if (row.kind === 'mosaic') {
        mount = mountFloorMosaic(dungeon, row, candidates, used, { room, targetPoint, strictRoom: false });
      } else {
        const pool = (room ? candidates.filter(c => c.x >= room.x && c.y >= room.y && c.x < room.x + room.w && c.y < room.y + room.h) : candidates)
          .slice()
          .sort((a, b) => Math.hypot(a.x - targetPoint.x, a.y - targetPoint.y) - Math.hypot(b.x - targetPoint.x, b.y - targetPoint.y));
        for (const c of pool) {
          if (used.has(c.key)) continue;
          const cell = dungeon.cells[c.key];
          if (!cell || cell.tile !== 'floor' || cell.feature || cell.exit || cell.interactable || cell.navigationReserved || cell.blocked || cell.obstacle || cell.secretChamber) continue;
          const z = cell.floorHeight || 0;
          mount = { key: c.key, keys: [c.key], axis: 'y', sign: -1, surface: 'floor', position: { x: c.x + .05, y: c.y + .05, z: z + .01 }, size: { x: .9, y: .9, z: .02 } };
          break;
        }
      }
    } else if (row.surface === 'wall' && walls) {
      mount = mountWallInRoom(walls, row, used, groups, centers, room, targetPoint);
    }

    if (!mount) {
      dropped.push({ label: row.label, kind: row.kind, surface: row.surface, roomIndex: row.roomIndex, placementRole: row.placementRole });
      continue;
    }

    const palette = (row.kind === 'fresco' || (row.kind === 'mosaic' && row.style))
      ? SurfaceArt.frescoPalette(row)
      : (dungeon.visualStyle?.palette || spec.palette || {});
    const tileName = (librarySprite && createCanvas && hash)
      ? (() => {
        const r = librarySprite(
          { kind: 'surface-art', artVersion: row.kind === 'mosaic' || row.kind === 'fresco' ? 11 : 9, art: row, palette, glyphs },
          'scene_art',
          ctx => SurfaceArt.paint(ctx, createCanvas, row, palette, glyphs)
        );
        const t = `surface_art_${hash(r.url)}`;
        dungeon.tiles[t] = { url: r.url };
        return t;
      })()
      : `surface_art_ornament_${placed.length}`;

    const artRecord = { ...row, ...mount, tile: tileName };
    placed.push(artRecord);
    for (const k of mount.keys || [mount.key]) used.add(k);
    const rKey = String(row.roomIndex);
    byRoom[rKey] = (byRoom[rKey] || 0) + 1;
  }

  const report = {
    status: placed.length ? 'built' : 'empty',
    hasPlan: true,
    requested: compiled.length,
    placed: placed.length,
    mosaics: placed.filter(a => a.kind === 'mosaic').length,
    floorMosaics: placed.filter(a => a.kind === 'mosaic' && a.surface === 'floor').length,
    wallMosaics: placed.filter(a => a.kind === 'mosaic' && a.surface === 'wall').length,
    reliefs: placed.filter(a => a.kind === 'relief' && !a.molding && a.ornamentKind !== 'molding').length,
    frescoes: placed.filter(a => a.kind === 'fresco').length,
    inscriptions: placed.filter(a => a.kind === 'inscription').length,
    moldings: placed.filter(a => a.molding || a.ornamentKind === 'molding').length,
    byRoom,
    dropped,
    items: placed
  };
  console.info('[OrnamentPass]', JSON.stringify({
    status: report.status,
    requested: report.requested,
    placed: report.placed,
    mosaics: report.mosaics,
    floorMosaics: report.floorMosaics,
    wallMosaics: report.wallMosaics,
    reliefs: report.reliefs,
    frescoes: report.frescoes,
    inscriptions: report.inscriptions,
    moldings: report.moldings,
    byRoom: report.byRoom,
    dropped: report.dropped.length
  }));
  return report;
}

module.exports = {
  VERSION,
  PLACEMENT_ROLES,
  buildRoomSummary,
  promptGuidance,
  validateAuthoredOrnaments,
  itemParameters,
  compactPortfolio,
  compileAuthoredEntry,
  apply
};
