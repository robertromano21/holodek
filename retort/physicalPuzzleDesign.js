'use strict';
const Puzzles = require('../assets/physicalPuzzles');
const Sculptures = require('../assets/sculptureForms');
const Frescoes = require('../assets/surfaceArt');
const Iconography = require('../assets/shrineIconography');
const Readables = require('../assets/readableItems');
const Contracts = require('./generationContracts');
const Diagnostics = require('./generationDiagnostics');
const PuzzleContract = require('./puzzleContract');
const Policy = require('./generationPolicy');
const Models = require('./gameModels');
const PUZZLE_OUTPUT_LIMIT = 4200;
const homebrew = () => require('./worldFlags').on('ARCHITECTURE_EXPANSION') && require('./settingLayer').current();

function supplementalReadables(context) {
  const roomName = String(context.roomName || 'the archive');
  if (!/\b(temple|library|archive|study|scriptorium|hall|keep|palace|cathedral|basilica|crypt|tomb)\b/i.test(roomName)) return [];
  const world = homebrew();
  if (world) return Readables.validate([{kind:'book',name:('journal of '+roomName.toLowerCase().replace(/[^a-z '-]/g,' ').replace(/\s+/g,' ').trim()),title:('Records of '+roomName),
    backstory:'An unread local volume. Its contents have not yet been examined.',role:'lore',chapters:[],bookLore:{version:2,pending:true}}]);
  const place = roomName.toLowerCase().replace(/[^a-z '-]/g, ' ').replace(/\s+/g, ' ').trim() || 'the archive';
  const literary = /\b(library|archive|study|scriptorium)\b/i.test(roomName);
  const definitions = [
    { kind: 'book', name: 'chronicle of ' + place, title: 'Unread local volume',backstory:'An unread local volume.',chapters:[] },
    { kind: 'scroll', name: 'keepers scroll of ' + place, title: 'The Keeper\'s Marginal Notes',
      backstory: 'A rolled commentary kept beside the records of ' + roomName + '. Its author left a practical note for anyone studying the local apparatus.',
      chapters: [{ title: 'On Reading a Mechanism', text: 'Study the marks and the reference diagram before moving a control. A painted vessel need not be a real vessel, and a named lever is not an exit. These notes describe a method of observation, not an additional secret condition for the apparatus.' }] }
  ];
  if (literary) definitions.push(
    { kind: 'spellbook', name: 'grimoire of ' + place, title: 'A Keeper\'s Arcane Index', role: 'spell_reference',
      backstory: 'An unread reference volume.',chapters:[] },
    { kind: 'map', name: 'historical map of ' + place, title: 'Notes on the Fiorenan Peninsula',
      backstory: 'A historical atlas leaf preserved in ' + roomName + ', identifying Darkwood, Nappol\'s Sea and Dragon\'s Claw rather than the present dungeon.',
      chapters: [{ title: 'Places Beyond These Halls', text: 'The Fiorenan Peninsula is recorded with Darkwood, Nappol\'s Sea and Dragon\'s Claw. This historical leaf is not a survey of Tartarus. No current room exits, encounter positions or quest routes can be inferred from it.' }] }
  );
  return Readables.validate(definitions.map(r => ({ ...r, title: r.title, backstory: r.backstory, role: r.role || 'lore',
    ...(['book','spellbook'].includes(r.kind)?{title:r.name,backstory:'An unread local volume. Its contents have not yet been examined.',chapters:[],bookLore:{version:2,pending:true}}:{}) })));
}

function addSupplementalReadables(raw, context) {
  return raw.readables?.length ? raw : { ...raw, readables: supplementalReadables(context) };
}
function schemaContract(brief) {
  return `REQUIRED OUTPUT CONTRACT: One complete JSON object. kind:${JSON.stringify(brief.kind)}, moduleKit:${JSON.stringify(brief.moduleKit)}. title, context and lore: nonempty authored text with no character-count or word-count limits. Single-line strings, no HTML.
Every roomArt entry requires kind, surface, label (NOT name), description and motifs, even with figures/scene. Example of a valid decorative entry: ${JSON.stringify({ kind: 'fresco', surface: 'wall', label: 'The Keeper of the Dead', description: 'Mortacia judging the dead.', motifs: ['Mortacia'], pigments: 'ochre' })}. Use complete labels, descriptions and optional text; motifs: 1-6 strings. pigments is ONE palette-name string, never an array. All enums must exactly match the toolboxes. Omit unused optional fields, never required fields.`;
}
function designPrompt({ roomName, description, quest, task, seed, recentKinds = [], geoKey, runId, mythCounts = {} }) {
  const text=value=>String(typeof value==='object'?JSON.stringify(value):value||'');
  const scaffold=Puzzles.fallback(seed,roomName,{recentKinds});
  const world = homebrew();
  if (world) return `Design ONE tangible, solvable adventure-game mechanism for this world's room. ${require('./settingLayer').visualDirection()}
World bible (read-only): ${JSON.stringify(world)}.
Room context: ${JSON.stringify({roomName:text(roomName),description:text(description),quest:text(quest),task:text(task)})}.
Validated mechanical toolbox: ${JSON.stringify(Puzzles.toolbox())}.
Required kind:${JSON.stringify(scaffold.kind)} and moduleKit:${JSON.stringify(scaffold.moduleKit)}. Their geometry and interaction verbs are fixed; author their names, materials and local purpose for this genre, not a medieval reskin. Keep every control visible, named and reachable. The player sees each attempted action move actual parts. No new controls, physics, navigation, quest conditions or inventory consumption.
Use this solvable scaffold, replacing its generic prose and marks with world-appropriate labels while keeping its valid kind/kit and control ids: ${JSON.stringify(scaffold)}.
Single-line strings; no HTML. Controls have unique labels ending in the mechanic's suffix, unique marks and ids matching [a-z][a-z0-9_]{0,23}. Initial/goal indexes are valid. Ordered puzzles include every control once; interlocks include each control's complete coupling list and a reachable goal; balance starts with a different total from its target. Optional glyphs have unique names and seven seven-character binary rows. Never copy a clue from another setting.
Every roomArt entry needs kind (fresco|mosaic|relief|inscription), surface (wall|floor|object), label, description and 1-6 motifs. Pigments is one of vermilion/lapis/verdigris/ochre. Artwork may depict the world's real history and residents, never newly invented player victories. Omit optional scene/figure/style enums rather than inventing unsupported ones. Use empty sculptures and shrines arrays: the canonical deity renderer is not this world's pantheon.
Optional readables: kind book|spellbook|scroll|map, lower-case unique name including its kind, title, backstory, role lore|mechanism_clue|route_notes|spell_reference, 1-3 chapters with title and text. No false navigation or spells learned by reading. Optional inscriptions: type stone_tablet|gravestone|chest_tomb|sarcophagus|obelisk, unique lower-case name, title, backstory, text, role lore|mechanism_clue, motif. They are decorative/readable fixtures, not extra controls. Clues must match the validated diagram; never promise hidden treasure or a new quest. All optional arrays may be empty. Authored text has no character-count or word-count ceilings. Return one complete JSON object only.`;
  const sculptures = Sculptures.toolbox(), artwork = Frescoes.toolbox();
  // world1 ART_CATALOG: same toolboxes, compact a/b/c enum notation so the larger catalog fits the 35k bound.
  const CATALOG = require('./worldFlags').on('ART_CATALOG'), J = v => CATALOG ? JSON.stringify(v, (k, x) => Array.isArray(x) && x.length > 1 && x.every(e => typeof e === 'string') ? x.join('/') : x) : JSON.stringify(v);
  for (const field of ['people', 'attributes', 'robes']) if (JSON.stringify(artwork[field]) === JSON.stringify(sculptures[field]))
    artwork[field] = 'same as sculpture toolbox above';
  // holodek-1 only: compact design order; same contract, toolbox, scaffold, parser and validator.
  if (require('./graveMasterStoryPrompts').isHolodek1()) return `Design ONE tangible puzzle physically built in this 3D room: the player clicks visible controls and sees each attempt change the apparatus. No popup menus. Data context: ${JSON.stringify({roomName:text(roomName),description:text(description),quest:text(quest),task:text(task),seed:text(seed),recentKinds:recentKinds.slice(-3)})}.
${schemaContract(scaffold)}
Available validated mechanical toolbox: ${J(Puzzles.toolbox())}.
This room REQUIRES kind:"${scaffold.kind}" and moduleKit:"${scaffold.moduleKit}". Keep both; name and theme the apparatus, controls, symbols, clue and lore for this room. Use 2-4 controls. Optional sculptures, shrines, roomArt and inscriptions may be omitted; include one to four readables only when fitting.
Return only JSON metadata; description and exact solution are compiled from this validated design.
Schema scaffold (replace generic prose and names with the room's story; keep its kind/kit): ${JSON.stringify(scaffold)}.
sequence and harmonics: order is a permutation of ALL ids, suffix button/chime, options engine-supplied. channels and interlock: suffix lever, initial/goal 0=closed,1=open; interlock additionally needs couplings: one array per control listing ALL control ids toggled by that lever, including itself. Supply a reachable goal. alignment: suffix dial, three distinct image options. sliding: suffix block, three track positions. balance: suffix weight; indexes 0,1,2 count reusable stones; target is SUM of goals, initial SUM must differ. All nonordered controls use valid indexes and start unsolved. IDs match [a-z][a-z0-9_]{0,23}. Labels unique ending with the kind's suffix. Marks unique. No coordinates.
FINAL SCHEMA CHECK: Nonempty title, context and lore. roomArt (if any) requires label, description, motifs; pigments is one string. Exact toolbox enums; solvable controls.`;
  return `Design ONE tangible adventure-game puzzle physically built in the 3D maze${CATALOG?', in the tradition of classic first-person puzzle adventures':', in the tradition of Myst and Ultima Underworld'}. The player must understand what can be clicked and see each attempt change the apparatus. No popup menus. Data context: ${JSON.stringify({roomName:text(roomName),description:text(description),quest:text(quest),task:text(task),seed:text(seed),recentKinds:recentKinds.slice(-3)})}.
${schemaContract(scaffold)}
Act as a master maker of ancient mechanisms and sacred imagery, not a modern engineer. Stone tracks, timber winches, bronze axles, counterweights, dragon shrines and magical resonators must have a meaningful local purpose. The underworld is Tartarus: yellow sky, immense mountains, sandstorms, dark magic, celestial dragons, angels, demons and souls. Each device should reveal a concrete fact about this room's history, an established deity or the EXISTING quest. If quest is None, reveal local/campaign lore, never invent a side quest in Ruined Temple Entrance. Vary composition, material, mechanism and symbolic language, not just names.
Available validated mechanical toolbox: ${J(Puzzles.toolbox())}.
This room's seeded construction brief REQUIRES kind:"${scaffold.kind}" and moduleKit:"${scaffold.moduleKit}". Keep these two choices; name and theme the apparatus, controls, symbols, clue and lore for this room. This rotates the actual reasoning task and receiver, not merely the title, and avoids the last two mechanism families. Do not copy the recurring West/East Sun-Moon-Wave instrument. All families remain available in later rooms, including dials; Ruined Temple Entrance has no mandatory celestial dial machine.
New sculptures use workmanship:"carved" and sculptureStyle:"classical" (restrained weight shift, straight bearing leg, relaxed bent leg, opposing hip/shoulder tilts, orderly drapery) or "renaissance" (stronger counterpose, inclined head, gathered folds). Both have adult proportions, small defined heads/facial planes, separated hands and supported feet/seats. Use original museum-informed forms, not copies of statues or a universal numerical canon. Preserve deity anatomy and attributes; workmanship:"classic" remains available. Avoid inflated cylinders or abstract totems. Dragon fresco figures use anatomy:"serpentine": tapering long neck/tail, angular head, wings and TWO hind legs, no extra arms. Weapons may be heraldic attributes beside them. Anatomy:"classic" remains available; proportions:"classical" gives painted figures smaller heads. Vary orator, benediction, bowing, embracing, flying and ascending poses. Never change live character sprites.
${CATALOG?`Optional roomArt stonework: carvingStyle/carvingBorder/carvingDepth(incised|raised)/stoneworkRole, optional ornamentSecond (a second carvingStyle) and ornamentWeave(single|overlay|strapwork|nested) from the stonework toolbox; these build real relief geometry. New styles interlock into large continuous fields across modules (meanders, step-frets, girih-like stars, tracery, rinceau, coffers, lotus/papyrus, cloud scrolls, lattices). Roles cornice/dado/skirting/baseboard give moldings; the engine adds smaller matching cornice and baseboard courses and carved gate surrounds. Use a coherent theme, not every wall patterned. Inscriptions may carry the same ornament fields and a canonical deity motif. Carvings are decorative, never puzzle controls or hidden clues; the engine keeps viewing positions and wall sconces.`:"Optional roomArt stonework fields: carvingStyle/carvingBorder/carvingDepth from the stonework toolbox. These produce actual shallow relief geometry as well as pixels: acanthus, guilloche, egg-and-dart, vine scrolls, dragon knots, ossuary lattices, rosettes, palmettes, waves, winged medallions, runic lintels, heraldic beasts, stars and interlace. Use a few architectural accents, not a uniformly patterned room. CarvingDepth is incised or raised. Inscriptions may carry the same ornament metadata and a canonical deity name as motif; preserve the readable words in text. These are decorative carvings, never extra puzzle controls or hidden mandatory clues. The engine retains clear viewing positions and installs small warm wall sconces for wall art, rather than hiding art behind columns or painting it self-luminous."}
Stonework is common architecture in indoor buildings: carved wall bands and patterned entrance paving are built separately from the authored painting allowance. Theme optional authored reliefs and inscriptions to the room, rather than promising invisible carvings. Candles belong on flanking wall brackets or existing altars, never on the painted faces of plaques or frescoes. Mosaics use their OWN composition templates, not fresco scenes with a tile filter. Use kind:"mosaic", surface:"wall" or "floor", format:"mural", style and mosaicPattern. Gold tesserae, lapis borders, interlace, radial medallions and sacred emblems are rendered as individual tiles. The canonical figure schema is shared to keep anatomy, costumes and deity identities consistent, but mosaicPattern controls the arrangement; omit fresco scene/composition for mosaics.
Mosaic-only mosaicShape is rectangle/circle/hexagon/octagon. Circular medallions and polygonal compartments are true shaped artworks, not a round design inside a rectangular painted backing. The engine masks their corners and preserves their natural proportions on walls and floors. Vary these with the existing large rectangular mosaics; do not replace or shrink the fresco cycle. Museum-informed additional mosaicPattern recipes are guilloche_emblems (braided circular borders), meander_pavement (returning right-angle keys and lozenges), honeycomb_medallions (hexagonal emblem compartments), spiral_shield (concentric rotating triangle bands), and intersecting_circles (overlapping circle lattice). These are decorative campaign adaptations of geometric structures, not copies of historical figures or new puzzles. Choose shapes that complement the pattern; radial patterns favor circle, honeycomb favors hexagon and broad narrative panels favor rectangle.
New fresco murals normally use aspectRatio:2 for a broad composition; aspectRatio:2.5 is available for a procession or landscape, and the original aspectRatio:1.5 remains available. These are SOURCE image proportions: the renderer gives murals sufficient height to keep circles circular on widescreen displays, not small postage-stamp panels. Retain grand multi-tile scale. Compose more architectural space and deliberate spacing around figures, never stretched anatomy. Stonework should match the room's masonry color and use coherent dado, skirting or cornice roles; the engine assembles proportioned middle/end modules and separates carved depth with tonal contrast.
Additional fresco scenes include council_of_dragons, weaving_fates, descent_to_tartarus, sculptors_workshop, celestial_orbit, banquet_of_shades, covenant_of_races and vigil_of_angels. These have distinct narrative settings and group arrangements; use them alongside all existing scenes. Connect subjects to established local history, not invented recent player deeds. Mosaic-only mosaicPattern selects apse_court (one sacred figure in a mandorla surrounded by emblems), interlaced_roundels, opus_sectile, celestial_wheel, river_vine, dragon_guardians, star_lattice, funerary_garden, emerald_throne, pantheon_rosette (radial petals and deity medallions), sepulchra_knot (a faceted emerald within a braided circular knot) or wyvern_spiral (a long elegant dragon within a coiled ornamental seal). Choose geometric pavements and emblem-centered wall mosaics to suit the room, without fresco perspective floors, architectural stage sets or borrowed fresco group layouts. These supplement, not replace, the grand fresco cycle. New stonework families include laurel_festoon, lotus_chain, coffered_roses, shell_niches, ogee_tracery, dragon_scales, ribbon_scroll and fluted_reeds. Keep a coherent building vocabulary rather than mixing all patterns. Carved statue poses additionally include laureate (laurel-crowned civic figure), mantled_scholar (seated reader), victorious (raised arm) and lyrist (instrument held at the chest). Choose the appropriate head, robe and attribute explicitly. Layered toga folds, curled hair, facial planes, molded plinths and supported seats are built geometry, not flat painted silhouettes. All previous styles remain available.
Canonical visual refinements: Mortacia is a tall athletic blonde woman with grey, bone-ribbed dragon MEMBRANES, raised pointed wrists and scalloped trailing edges, not bare skeleton wings or feathers. Her live costume remains unchanged; paintings may use elegant robes, mantles or armor and different gestures. Her usual depicted weapon is a sword; her canonical Reaper/scythe remains an available ceremonial attribute. Sepulchra is the large GREEN EMERALD containing much of her power, not a deity. Use scene:"sepulchra_vigil" for the faceted gem or scene:"throne_of_hades" for the gem set into Hades' throne; mosaicPattern:"emerald_throne" is also implemented. Include a fitting historical Sepulchra depiction in the opening temple art. These are painted historical/symbolic representations, NOT a physical relic, recovered quest item, new quest or victory. Atinus has a narrow horned dragon-skull emblem; Atricles is pale, banded and long-tailed with broad wings and golden rings; Dantuea has skeletal draconic anatomy with ribs and bony wing spars. Turthus is a GIANT TURTLE DRAGON, with a massive segmented carapace, draconic neck/head and sturdy turtle limbs, not a generic wyvern. Retain all other pantheon figures and their canonical attributes.
Use 2-4 controls; choose a compatible moduleKit, arrangement, clueStyle and material. The engine builds a reachable reference diagram AND the kit's receiver (gate, statue, fountain, iris, beacon, mosaic or cabinet). They are NOT all cabinets. The receiver is a local apparatus, not a newly created campaign exit. The diagram must convey all information needed; the player acts by clicking the mechanism, not a popup menu. No ash/ember/bone seals, poetry-as-password, abstract moral acts, invisible objects, guessing precise prose, remote NPC help, unavoidable traps, consumable costs, limited attempts, or random chance. Required quest mechanisms must always remain retryable. Only explicitly declared readables may add portable lore items. Never acquire or relocate an item, or create a boss key, monster, campaign exit or bound quest target. Lore may point toward an EXISTING objective but cannot complete it. Do not promise beam reflection, free-moving Sokoban, flooding whole rooms, forging inventory items or perspective-dependent solutions: those simulations are not implemented by these kits.
Optional selective art/sculpture toolbox, including canon iconography: ${J(sculptures)}. Deities originate as dragons, not generic human Olympians; Mortacia is the tall blonde White Lady with skeletal dragon wings. Use canonical deity names and forms. Reuse dragon, skeletal, spectral, angelic or demonic figure parts for shrine imagery. Classical gesture, counterposed weight and robe folds can inform original poses; never copy a real statue. Choose zero to two sculptures and up to SIX artworks. Indoor temples, halls, crypts and keeps should normally have four decorative pieces; grand palaces, basilicas and cathedrals can have six. Fill a few substantial wall sections with a coherent cycle, not every wall with repeats. Frescoes can have format:"mural" (large multi-tile painting) or "panel" (small), and pigments:"vermilion"/"lapis"/"verdigris"/"ochre". Use dignified adult figures, detailed draconic deities, solemn gestures, dramatic dark-to-light contrasts and the campaign pantheon, never mascot-like monsters or cute icon pairs. For a shrine or a room explicitly describing frescoes/statues, include an appropriate focal artwork, not an empty gallery. A wall relief, floor mosaic or fresco should belong to its architectural setting and add story or help explain the mechanism. Frescoes have an optional composition: procession/apotheosis/judgment/lamentation/constellation/cosmogony, providing depth, architecture, planetary imagery and grouped figures. Decorative art is never an unimplemented hidden puzzle.
Suzerain is a named HERO, not a deity. Fresco/mosaic figures may use subject:"Suzerain", head:"class", robe:"class", attribute:"sword" to depict his armored figure and reference helmet. His helmet has a dark angular visor, flared neck guard, red-gold edging and a curled, spear-point brow emblem. Decorative roomArt motifs "Suzerain" or "Suzerain emblem" paint that emblem; "Suzerain helmet" paints the helmet itself. Do not change his live equipment, invent a god named Suzerain, or spawn a collectible helmet from a painted image.
A historical atlas or lore document may describe the Fiorenan Peninsula when appropriate to existing room history. The supplied geographic reference shows Darkwood, Nappol's Sea and Dragon's Claw. This geography is NOT the generated Tartarus room map: never infer current exits, quest routes or encounter coordinates from it. Keep any such readable in role:"lore", not an unverified route_notes or mechanism_clue.
Return only JSON metadata. Both description AND exact solution are compiled from this validated design, not invented in separate responses:
Artwork toolbox (fresco scenes, separate mosaicPattern templates, shared canonical figures): ${J(artwork)}. Each fresco may add style, scene, and figures:[{subject:"Mortacia",pose:"offering",facing:"front",attribute:"scales",robe:"pleated",head:"bare"}]. Mosaics may add the same figure descriptors but use their own mosaicPattern layout and defaults. Use up to six figures with distinct meaningful gestures. Choose one coherent visual tradition for the building; vary scenes and figure arrangements within it rather than randomly switching styles on every wall. Styles guide frames, backgrounds, scale, ornament and profile/frontal arrangements, not real-world gods or imported paintings. Scenes are historical or symbolic depictions, never newly witnessed quest outcomes. Keep Mortacia blonde and winged; all other named gods retain their draconic bodies. Books, bowls, weapons and ritual objects depicted in paintings are decorative, not physical pickups or new puzzle controls. Critical clues still come from the verified mechanism diagram, not a randomly depicted item. Poses change actual assembled head, arm, leg and body geometry in the painted sprite; no live character sprite is altered.
Depict the campaign's races and professions as well as its gods. A mortal figure uses subject:"mortal", race:"Dwarf", className:"Knight of Atinus", patron:"Atinus" (optional), sex:"Male" (optional), pose:"guarding". Omit robe/head or choose "class" to preserve class costume; optional attribute can override the class's painted tool. Race anatomy and stature are preserved rather than stretching all figures into humans. A statue uses the same optional race/className/patron/sex fields, with head:"class", robe:"class" and an implemented attribute. Knights wear armor; wizards carry books or staffs; thieves/assassins carry daggers; masons picks; bards instruments. Choose professions/races from the toolbox, including the nine core races and eleven starting classes, plus supported underworld creatures and lore occupations. Make the depicted community fit the room's purpose, inhabitants and history, not a random checklist. A knight serving Atinus is not Atinus himself: deity names belong in subject/deity only for the actual god. Never put race/class/patron overrides on a deity. Canonical emblems come from the supplied pantheon: Mortacia is a winged White Lady, Rama a flaming ruby heart, Atinus a draconic skull, Atricles a banded-agate dragon. These emblems and favored-weapon motifs are decorative and cannot create equipment, change alignment or reveal unseen encounters. Do not assert a feline body for Raakshasa: their anatomy is unspecified in the campaign prompt and the art retains the existing humanoid interpretation.
Ordinary combat loot is generated independently and must remain intact: weapons, armor, shields and equipped magic items are not traded away for lore pieces. The optional readables allowance is up to FOUR ADDITIONAL portable documents, and inscriptions allows up to FOUR nonportable fixtures. Use a few appropriate pieces, not every option in every room. Keep combined document and inscription prose concise enough for this single bounded response; no extra API call is made to populate these pieces.
An optional shrines array contains at most ONE focal altar: {type: one altarTypes entry,label: original name,deity: canonical name,candles: integer 0-3}. Its carved emblem and candles are built, not merely described. Altar puzzle kits use permanently mounted ritual controls (offering tracks or incense buttons), not inventory consumption. Optional roomArt can mount reliefs on that altar with surface:"object". Never claim an ordinary decorative candle or knife has become a new interaction unless it is a validated named control.
Include a readables array of one to four portable documents when fitting the room or its puzzle. These are additional puzzle pieces alongside normal loot, not replacements for it. Example: {kind:"book",name:"chronicle of the pale court",title:"History of the Pale Court",backstory:"Who wrote this and why it was kept here",role:"mechanism_clue",clueChapter:1,chapters:[{title:"The Witnesses",text:"Original campaign-specific prose"}],modifiers:{attack_modifier:0,damage_modifier:0,ac:0,magic:1},spellRefs:[]}. Kind is book/spellbook/scroll/map; name lower case, plain words including its kind (book may also use tome/codex/ledger/journal/chronicle; spellbook may use grimoire). Type is always Other. One to three chapters with original titles. Role lore/mechanism_clue/route_notes/spell_reference. For a mechanism_clue, the engine appends the exact verified diagram to clueChapter; prose must not contradict it. Backstory and chapter text are stored once, not reinvented on each search or reading. Good subjects include the History of the Underworld, dragon wars, a mason's ledger, ritual commentary or a star map. Documents need concrete authorship, a local purpose, and a discovery relevant to the existing story. Never make them the only recoverable clue to a mandatory puzzle. Modifiers are optional integers 0-8 and represent the existing equipped-item system, not rewards for reading. Spellbooks may have up to six snake_case spellRefs for FUTURE spell-system integration; reading never teaches or casts a spell now. Maps are lore or mechanism diagrams, not invented navigation coordinates or unseen encounter locations. Never add a quest, boss key or new exit through document prose.
Optional inscriptions: [{type:"stone_tablet",name:"tablet of the departed",title:"The Mason's Record",backstory:"Why this was erected here",text:"A specific epitaph, ancient law, chronicle fragment or ritual instruction",role:"lore",motif:"Dragon"}]. Types stone_tablet/gravestone/chest_tomb/sarcophagus/obelisk. Obelisks carry vertical bands of carved emblems on all four faces and a persistent readable dedication. Names lower case, unique plain words, distinct from all documents and mechanism controls. Role lore or mechanism_clue; the latter appends the exact verified diagram automatically. Motif Skull/Dragon/Crown/Moon/Star/Key/Eye/Wave/Sun/Leaf/Mountain/Serpent or a canonical deity. These are solid stone fixtures with visible carved emblems and persistent readable text, not portable loot. Tombs and sarcophagi have closed lids and no implemented opening/looting interaction: do not promise hidden treasure or an unbuilt lock. Fit funerary imagery to the current room, its occupants and established pantheon; don't fill every room with graves or spoil unvisited story events.
Schema scaffold (replace generic prose and names with the room's story; you may change valid control settings and arrangements, but not its required kind/kit): ${JSON.stringify(scaffold)}. Add optional sculptures, shrines, roomArt, readables and inscriptions using the schemas above. This scaffold is structural, not a completed lore response.
sequence and harmonics: order is a permutation of ALL ids, suffix button/chime, options engine-supplied. channels and interlock: suffix lever, initial/goal 0=closed,1=open; interlock additionally needs couplings: one array per control listing ALL control ids toggled by that lever, including itself. Supply a reachable goal, not a contradictory linkage. alignment: suffix dial, three distinct image options. sliding: suffix block, three track positions (e.g. Near/Middle/Far); not free room-wide movement. balance: suffix weight; indexes 0,1,2 correspond to count of reusable stones; target is SUM of goals, initial SUM must differ. All nonordered controls use valid indexes and start unsolved. Custom glyphs are optional {name,pixels:[seven strings of seven binary digits]}; use for new named symbols, not built-in symbols. IDs match [a-z][a-z0-9_]{0,23}. Labels unique, plain words ending with kind's suffix. Marks unique. No coordinates: safe placement and solvability are engine-verified. Keep every clue visual/readable and action grammar literal.
FINAL SCHEMA CHECK BEFORE ANSWERING: Nonempty title, context and lore. roomArt requires label, description, motifs; pigments is one string. Exact toolbox enums; solvable controls.${require('./worldFlags').on('STATUE_VARIETY')?'\nSTATUES: deity aspect "dragon" (engine-varied) or "avatar" (Greco-Roman human form, deity weapon); mix both.':''}${require('./mythSelector').promptBlock(seed, geoKey, mythCounts, runId)}`;
}
function qwenParameters(brief) {
  const tools = Puzzles.toolbox(), mechanic = tools.mechanics[brief.kind];
  const positions = Array.from({ length: mechanic.positions }, (_, i) => i);
  const str = () => ({ type: String, minLength: 1 });
  const controls = {
    id: str(), label: str(), mark: str(),
    options: { type: [str()], minItems: mechanic.positions, maxItems: mechanic.positions },
    initial: { type: Number, enum: mechanic.ordered ? [0] : positions },
    goal: { type: Number, enum: mechanic.ordered ? [1] : positions }
  };
  const out = {
    kind: Contracts.choice([brief.kind]),
    moduleKit: Contracts.choice([brief.moduleKit]),
    title: str(), context: str(), lore: str(),
    controls: { type: Contracts.list(controls), minItems: brief.controls.length, maxItems: brief.controls.length },
    order: { type: [str()], minItems: mechanic.ordered ? brief.controls.length : 0, maxItems: mechanic.ordered ? brief.controls.length : 0 },
    arrangement: Contracts.choice(tools.arrangements),
    clueStyle: Contracts.choice(tools.clueStyles),
    material: Contracts.choice(tools.materials),
    outputLabel: str(), storyLead: str(),
    readables: { type: Contracts.list({
      kind: Contracts.choice(['book', 'scroll']), name: str(), title: str(), backstory: str(),
      role: Contracts.choice(['mechanism_clue', 'lore']),
      chapters: { type: Contracts.list({ title: str(), text: str() }), minItems: 1, maxItems: 1 }
    }), minItems: 1, maxItems: 1 }
  };
  if (brief.kind === 'interlock') {
    out.couplings = { type: [{ type: [str()], minItems: 1, maxItems: brief.controls.length }], minItems: brief.controls.length, maxItems: brief.controls.length };
  }
  return out;
}
function qwenDesignPrompt(context, brief, direction) {
  const tools = Puzzles.toolbox(), mechanic = tools.mechanics[brief.kind];
  return [
    'Design a solvable physical puzzle mechanism for room: ' + (context.roomName || 'Unknown') + '.',
    'Room description: ' + String(context.roomDescription || context.description || '').slice(0, 600),
    'Fixed engine kind: ' + brief.kind + ', moduleKit: ' + brief.moduleKit + ', exact control count: ' + brief.controls.length + '.',
    'Every control id must be lowercase snake_case (e.g. north_lever). Every control label must end with space + ' + mechanic.suffix + ' (no <> or newlines).',
    'Each control has exactly ' + mechanic.positions + ' option strings, initial/goal integers (initial != goal for at least one control).',
    mechanic.ordered ? 'order must be a permutation of all control ids.' : 'order must be an empty array [].',
    brief.kind === 'interlock' ? 'couplings must have ' + brief.controls.length + ' arrays (one per control), each listing control ids toggled by that control (include its own id) so the goal state is reachable from initial.' : '',
    'Include 1 readable (role: mechanism_clue) whose chapter text clearly explains the marks and solution without breaking setting tone.',
    'Stage the gate/receiver, clue plaque/relief, and controls together at the room\'s shared approach threshold so the player can see and reach them from the main approach.',
    'Structural seed (replace names/lore with original room fiction): ' + JSON.stringify({ controls: brief.controls, order: brief.order, couplings: brief.couplings, arrangement: brief.arrangement, material: brief.material }),
    direction ? String(direction).slice(0, 300) : ''
  ].filter(Boolean).join('\n');
}
// Qwen often returns readable names such as 'Guardian Inscription' (capitals, no kind word) or lore with
// line breaks; the engine requires lowercase names containing the kind word and single-line lore.
function normalizeQwenReadables(rows) {
  if (!Array.isArray(rows)) return rows;
  const kinds = ['book', 'spellbook', 'scroll', 'map'];
  const words = { book: /\b(?:book|tome|codex|ledger|journal|chronicle)\b/, spellbook: /\b(?:spellbook|grimoire)\b/, scroll: /\bscroll\b/, map: /\bmap\b/ };
  const add = { book: 'book', spellbook: 'spellbook', scroll: 'scroll', map: 'map' };
  const line = v => typeof v === 'string' ? v.replace(/[<>\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() : v;
  const used = new Set();
  return rows.map((r, i) => {
    if (!r || typeof r !== 'object') return r;
    const out = { ...r };
    const kind = kinds.includes(out.kind) ? out.kind : 'scroll';
    out.kind = kind;
    let name = String(out.name || '').toLowerCase().replace(/[^a-z '-]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[^a-z]+/, '');
    if (!name) name = 'inscribed';
    if (!words[kind].test(name)) name = (name + ' ' + add[kind]).trim();
    if (!/^[a-z][a-z '-]+$/.test(name)) name = 'inscribed ' + add[kind];
    let unique = name, n = 2;
    while (used.has(unique)) unique = name + ' ' + 'abcdefghijklmnopqrstuvwxyz'[n++];
    used.add(unique);
    out.name = unique.slice(0, 65).trim();
    if (typeof out.title === 'string') out.title = line(out.title);
    if (typeof out.backstory === 'string') out.backstory = line(out.backstory);
    if (!['lore', 'mechanism_clue', 'route_notes', 'spell_reference'].includes(out.role)) out.role = 'mechanism_clue';
    if (Array.isArray(out.chapters)) out.chapters = out.chapters.map(c => c && typeof c === 'object' ? { ...c, title: line(c.title), text: line(c.text) } : c);
    return out;
  });
}
async function generateDesign($, context) { return Policy.scope(() => generateDesignScoped($, context)); }
async function generateDesignScoped($, context) {
  const selected = Models.snapshot().id;
  const compact = Models.usesCompactLocalGeneration(selected) || selected === 'minicpm5-2b';
  const local = require('./graveMasterStoryPrompts').isHolodek1(), attempts = Policy.ATTEMPTS;
  const prompt = !local && !compact ? designPrompt(context) : null;
  if (prompt) { $.model = 'gpt-4.1-mini'; $.temperature = .85; }
  const direction = require('./settingLayer').visualDirection();
  const brief=Puzzles.fallback(context.seed,context.roomName,{recentKinds:context.recentKinds});
  let failure = '';
  let rawResponse = '';
  const budget = Policy.budget('physical-puzzle|' + context.seed + '|' + context.geoKey);
  const checkpoint = new Map();
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (prompt) await $.user`${prompt}${direction ? '\n' + direction : ''}${failure ? `\nThe previous design was rejected: ${failure}. Return a corrected complete design.` : ''}`;
    try {
      let response;
      if (local) {
        $.model = 'gpt-4.1-mini'; $.temperature = .85;
        const parameters = PuzzleContract.parameters(brief), count = brief.controls.length;
        const localRules = require('./puzzleLocalWork').rules(brief, checkpoint);
        parameters.order = { type: [Contracts.text(24)], minItems: 0, maxItems: count };
        parameters.couplings = { type: [{ type: [Contracts.text(24)], minItems: 1, maxItems: count }], optional: true, minItems: 0, maxItems: count };
        parameters.controls.type[0].type.options = { type: [Contracts.text(25)], minItems: 2, maxItems: 3 };
        parameters.roomArt.type[0].type.motifs = { type: [Contracts.text(28)], minItems: 1, maxItems: 4 };
        const planned = await Contracts.request($, { component: 'physical-puzzle', parameters,
          localWork: { ...localRules, leading: ['kind', 'moduleKit', 'title', 'context', 'lore', 'controls'],
            brief: `${require('./underworldLore').GUIDANCE}\nDesign a solvable local apparatus and original decorative art for ${context.roomName}: ${context.roomDescription || context.description || ''}. Fixed engine kind ${brief.kind}, kit ${brief.moduleKit}. Structural example, not authored lore: ${JSON.stringify({ controls: brief.controls, order: brief.order, arrangement: brief.arrangement, material: brief.material })}. Preserve control IDs after choosing them. Marks, options and readable diagrams must convey the full solution. Ordered mechanisms use a permutation of control IDs; channels/interlock use binary settings, alignment/sliding/balance use valid position indexes. No new actors, exits, keys, mandatory consumables, invisible clues, unsupported mechanics or completed quests. Artwork depicts this room's established history and canonical pantheon, not new game entities. Mortacia is the blonde White Lady with bone-ribbed dragon membranes; Sepulchra is an emerald, never a god. Fresco aspectRatio only on frescoes; mosaicPattern/mosaicShape only on mosaics. Figurative art needs adult classical proportions; match architecture and original setting. Readables and inscriptions are persistent lore, not new quest prerequisites. ${direction || ''}`,
            arrays: { controls: { count: brief.controls.length, max: 4, batch: 1, split: true }, order: localRules.order, roomArt: { min: 4, max: 6, batch: 1, split: true },
              sculptures: { min: 0, max: 2, batch: 1 }, shrines: { min: 0, max: 1, batch: 1 },
              readables: { min: 0, max: 2, batch: 1 }, inscriptions: { min: 0, max: 2, batch: 1 },
              glyphs: { min: 0, max: 2, batch: 1 }, figures: { min: 0, max: 3, batch: 1 }, chapters: { min: 1, max: 3, batch: 1 } } } });
        if (!planned.value) throw planned.error || Error('Local mechanism chain returned no accepted design.');
        response = { content: planned.response };
      } else if (compact) {
        const Runtime = require('./gameRetort');
        const planned = await Runtime.run(Runtime.retort(async agent => {
          await agent.system('Design a solvable physical puzzle mechanism for this dungeon room. Preserve the fixed engine kind, moduleKit, and exact control count. Make every mark, option, and readable clue unambiguously convey the solution. Return one JSON object matching the schema, then stop.');
          await agent.user(qwenDesignPrompt(context, brief, direction));
          if (failure) await agent.user('The previous design was rejected: ' + failure + '. Return a corrected complete design.');
          return Contracts.request(agent, { component: 'physical-puzzle', context: { geoKey: context.geoKey },
            budget, parameters: qwenParameters(brief), outputTokenLimit: PUZZLE_OUTPUT_LIMIT, stopAfterJSON: true, delegated: true });
        }), null, { shouldSaveToLog: false });
        if (!planned.value) throw planned.error;
        const suffix = Puzzles.toolbox().mechanics[brief.kind].suffix;
        const stripBad = v => String(v || "").trim().replace(/[<>\r\n]+/g, " ").replace(/\s+/g, " ").trim();
        const controls = Array.isArray(planned.value.controls) ? planned.value.controls.map((c, idx) => {
          const id = String(c.id || "control_" + idx).trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "c_").slice(0, 24);
          let label = stripBad(c.label || ("Control " + (idx + 1)));
          const sufTail = " " + String(suffix).toLowerCase();
          while (label.toLowerCase().endsWith(sufTail)) label = label.slice(0, -sufTail.length).trim();
          label = (label + " " + suffix).trim();
          return { ...c, id, label, mark: stripBad(c.mark), options: (c.options || []).map(stripBad) };
        }) : planned.value.controls;
        const fixed = { ...planned.value, controls };
        for (const f of ['title', 'context', 'lore', 'outputLabel', 'storyLead']) if (typeof fixed[f] === 'string') fixed[f] = stripBad(fixed[f]);
        if (Array.isArray(fixed.readables)) fixed.readables = normalizeQwenReadables(fixed.readables);
        const merged = { glyphs: [], roomArt: [], sculptures: [], shrines: [], inscriptions: [], ...fixed };
        response = { content: JSON.stringify(merged) };
      } else {
        const planned = await Contracts.request($, { component: 'physical-puzzle', context: { geoKey: context.geoKey },
          budget, parameters: PuzzleContract.parameters(brief), outputTokenLimit: PUZZLE_OUTPUT_LIMIT });
        if (!planned.value) throw planned.error;
        response = { content: planned.response };
      }
      rawResponse = String(response?.content || '');
      const raw = String(response?.content || '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
      const parsed=Contracts.compact(JSON.parse(raw));
      // A compile failure invalidates this plan; transport failures retain only accepted bounded parts.
      checkpoint.clear();
      if (homebrew() && parsed.shrines?.length) throw Error('This world does not use the canonical shrine renderer; return an empty shrines array.');
      if(Array.isArray(parsed.sculptures))parsed.sculptures=parsed.sculptures.map(s=>Sculptures.visualSpec({...s,workmanship:s.workmanship||'carved',...(require('./worldFlags').on('STATUE_VARIETY')?{world1Variety:true}:{})}));
      if(Array.isArray(parsed.roomArt))for(const art of parsed.roomArt)if(Array.isArray(art.figures))for(const figure of art.figures){
        figure.proportions ||= 'classical';
        const deity=Iconography.name(figure.subject);
        if(deity&&Iconography.pantheon[deity].form==='dragon'||/^dragon$/i.test(figure.subject||''))figure.anatomy ||= 'serpentine';
      }
      if(Array.isArray(parsed.roomArt)&&context.geoKey)require('./mythSelector').enforce(parsed.roomArt,context.seed,context.geoKey,{...(context.mythCounts||{})});
      const definition = Puzzles.compile(addSupplementalReadables(parsed, context));
      if(definition.kind!==brief.kind||definition.moduleKit!==brief.moduleKit)throw Error(`Use the seeded kind ${brief.kind} and kit ${brief.moduleKit}; do not copy a different example.`);
      console.info('[PuzzleDesign]', JSON.stringify({ source: 'generated', id: definition.id, kind: definition.kind,kit:definition.moduleKit,
        controls: definition.controls.length,art:definition.roomArt?.length||0,sculptures:definition.sculptures?.length||0,shrines:definition.shrines?.length||0,readables:definition.readables?.length||0 }));
      Diagnostics.report('physical-puzzle', { status: attempt ? 'recovered' : 'generated', geoKey: context.geoKey, attempt: attempt + 1, id: definition.id });
      return definition;
    } catch (error) {
      failure = error.message;
      Diagnostics.report('physical-puzzle', { status: 'rejected', attempt: attempt + 1, reason: error, response: rawResponse, roomName: context.roomName });
      console.warn('[PuzzleDesignAttempt]', JSON.stringify({ attempt: attempt + 1, room: String(context.roomName || '').slice(0, 100),
        kind: brief.kind, kit: brief.moduleKit, reason: String(failure).slice(0, 1200) }));
      if (!Policy.recoverable(error, 'validation') || !local && budget.used >= budget.limit) break;
    }
  }
  const definition = Puzzles.compile(addSupplementalReadables(brief, context));
  Diagnostics.report('physical-puzzle', { status: 'fallback', reason: failure, replacement: 'validated-local-mechanism', id: definition.id });
  console.warn('[PuzzleDesign]', JSON.stringify({ source: 'validated-fallback', reason: failure, id: definition.id, kind: definition.kind, readables: definition.readables.length }));
  return definition;
}
module.exports = { designPrompt, generateDesign, supplementalReadables };
