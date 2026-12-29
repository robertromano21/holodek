const { exec } = require('child_process');

const { json } = require('stream/consumers');

const retort = require('./gameRetort').retort;

const run = require('./gameRetort').run;
const GraveMasterProtocol = require('./graveMasterProtocol');
const CombatEquipment = require('./combatEquipment');
const StoryPrompts = require('./graveMasterStoryPrompts');
const RoomDescription = require('./roomDescription');
const GeneratedNames = require('./generatedNames');

const { OpenAI } = require('openai');

const fs = require('fs');

const path = require('path');


const ROOT       = path.join(__dirname, '..');
const RETORT_DIR = path.join(ROOT, 'retort');
const SID_DIR    = path.join(ROOT, 'sid');
const RENDER_JS  = path.join(ROOT, 'assets', 'renderSid_poke.js');
const { generateCharacterSprite, createCharacterSpriteSpec } = require('../assets/renderCharacterSprite.js');
const CommandIntent = require('../assets/commandIntent');
const ActionFeedback = require('../assets/actionFeedback');
const PhysicalPuzzles = require('../assets/physicalPuzzles');
const {
  buildSceneSpec,
  sceneInputFromConsole,
  applySceneSpecToClassification,
  applySceneSpecToVisualStyle,
  sceneRequiredCustomTypes,
  checkSceneAgainstDungeon,
  describeSceneSpec
} = require('./sceneSpec.js');

// Save the room's scene spec in the room-name database under its coordinates so
// prose checks and later visits read the same structured scene.
const { applySceneGraphics, applySurfaceArt, placeSceneLandmarks, placeSceneObjects } = require('./sceneRoomBuilder.js');
const { applySceneArchitecture } = require('./sceneArchitecture.js');
const { applySceneRoofs } = require('./sceneRoofs.js');
const { prepareSceneGeography, applySceneGeography } = require('./sceneGeography.js');
const { prepareSceneVegetation, applySceneVegetation } = require('./sceneVegetation.js');
const { prepareSceneBiomeProps, applySceneBiomeProps } = require('./sceneBiomeProps.js');
const BlueprintPillars = require('./blueprintPillars.js');
const DungeonGeneration = require('./dungeonGeneration.js');
const IndoorBlueprint = require('./indoorBlueprint.js');
const SecretDoors = require('./secretDoors');
const RoomHazards = require('./roomHazards');
const CampaignPlanningLog = require('./campaignPlanningLog');
const OutdoorTerrain = require('./outdoorTerrain.js');
const BlueprintDesign = require('./blueprintDesign.js');
const { prepareSceneExteriors, buildSceneExteriorSites, applySceneExteriors } = require('./sceneExterior.js');
const { buildRoomWorldContext, snapshotQuestContext, propagateComplexIdentity, supplementOutdoorRoutes, attachSceneWorldContext } = require('./worldContext.js');
const { chooseEnvironmentIntents, describeEnvironmentIntent } = require('./environmentIntents.js');
const { evaluateTaskRequirements, mergeTaskProgress, taskBinding, verifiedTaskCompletion, normalizeDefeatTask,
  normalizeDeliveryTask, compileGeneratedTask, generatedTaskTypes, selectGeneratedElements, writeQuestRequirements, refreshCombatQuestProgress } = require('./questProgress.js');
const { ensureBossGate, seedBossKey, makeBossKeyTask, isReservedBossKeyName } = require('./bossGate.js');
const DungeonExits = require('../assets/dungeonExits');
const RoomEntry = require('./roomEntry');
const { getLevelSpec, applyLevelSpecToScene } = require('./levelSpec.js');
const { logDungeonConstruction, saveDungeonDiagnostic } = require('../dungeonDiagnostics');
const { actionDice } = require('./actionDice');
const Divinity = require('./divineEncounters');
const Pantheon = require('../assets/pantheonCharacters');
const { createCombatSpace } = require('./dungeonReach');
const { parseSheets } = require('../assets/partyRoster');
const { applyAdditionalOutcomes, selectCommandedNpcs } = require('./adjudicationState');
const { doorIntent, prepareDoorAction, applyDoorAction } = require('./dungeonActions');
const { buildEnvironment } = require('../assets/dungeonEnvironment');
const LivingEnvironments = require('../assets/livingEnvironments');
const { generateDesign: generatePhysicalPuzzleDesign } = require('./physicalPuzzleDesign');
// world1 expansion modules (each feature is behind its own flag in ./worldFlags).
const Surprise = require('./surprise');
const RoomCast = require('./roomCast');
const CrossGameMemory = require('./crossGameMemory');
const CityScenery = require('./cityScenery');
const CitySites = require('./citySites'); // world1 CITY_SITES: full city plan (streets/buildings) installed from a placed city room
const WorldSetting = require('./settingLayer');
const WastelandPyramids = require('./wastelandPyramids');
const BookLore = require('./bookLore');
const TempleComplex = require('./templeComplex');
const { prepare: preparePhysicalPuzzleAction, bindTask: bindPhysicalPuzzleTask } = require('./physicalPuzzleActions');
const ReadableItems = require('../assets/readableItems');
const {prepare:prepareReadableAction} = require('./readableActions');
const QuestScenes = require('./questScenes');
const RegionalAdventure = require('./regionalAdventure');
const FactionMemory = require('./factionMemory');
const LivingRegion = require('./livingRegion');
const DistrictPressure = require('./districtPressure');
const AdventureJournal = require('./adventureJournal');
const QuestWritings = require('../assets/questWritings');
const Inhabitants = require('../assets/dungeonInhabitants');
const { createPopulationService, prepareEntryQuestContact } = require('./roomPopulation');
const { generateInhabitants, needsQuestIntroduction } = require('./inhabitantGeneration');
const DialogueMemory = require('./dialogueMemory');
const { generateCharacterDialogue, describeCharacters } = require('./characterDialogue');
const CharacterAuthorship = require('./characterProfiles');
const MonsterConsoleSync = require('./monsterConsoleSync');
const JourneyMemory = require('./journeyMemory');
const QuestDirectionFacts = require('./questDirectionFacts');
const HostilePursuit = require('./hostilePursuit');
const CombatTurnFlow = require('./combatTurnFlow');
const CombatTactics = require('./combatTactics');
const CombatProvocation = require('./combatProvocation');
const EquipmentRules = require('../assets/equipmentRules');
const ItemTransfer = require('./itemTransfer');
const QuestDeliverySuccessors = require('./questDeliverySuccessors');
const CampaignMemory = require('./campaignMemory');
const CampaignSetting = require('./campaignSetting');
const FortifiedSites = require('./fortifiedSites');
const Villages = require('./villages');
const PlanarPortals = require('./planarPortals');
const Economy = require('./economy');
const AdjacentRooms = require('./adjacentRooms');
const SpellSystem = require('./spellSystem');
const CombatLife = require('./combatLife');
const ResidentFavors = require('./residentFavors');
const CombatCasting = require('./combatCasting');
const QuestFailure = require('./questFailure');
const AdjudicationMetadata = require('./adjudicationMetadata');
const PuzzleRewards = require('./puzzleRewards');
const DialogueAudience = require('../assets/dialogueAudience');

function storeSceneSpecInRoomDb(dbString, coordKey, spec) {
  try {
    const db = JSON.parse(dbString || '{}');
    db[coordKey] = db[coordKey] || {};
    db[coordKey].sceneSpec = spec;
    const out = JSON.stringify(db, null, 2);
    if (sharedState.setRoomNameDatabase) sharedState.setRoomNameDatabase(out);
    return out;
  } catch (e) {
    console.error('[SceneSpec] failed to store spec for', coordKey, e);
    return dbString;
  }
}

function computeDungeonGeometryStamp(dungeon, geoKey) {
  return require('../assets/dungeonGeometryStamp').compute(dungeon,geoKey);
}

function finalizeRoomDungeon(geoKey, dungeon, customTiles = []) {
  if (!dungeon) return dungeon;
  // Action deltas must not upgrade cached geometry behind the client's back.
  const cachedGeometry = !!(dungeon._geometryStamp || dungeon._meta?.geometryStamp || dungeon._meta?.finalizedAt);
  if (!cachedGeometry && !dungeon.sceneRoof) applySceneRoofs(dungeon, dungeon.sceneSpec);
  if (!cachedGeometry && !dungeon.roomExits) DungeonExits.install(dungeon);
  if (!cachedGeometry && typeof SecretDoors !== 'undefined') SecretDoors.install(dungeon);
  if (!cachedGeometry && !dungeon.roomHazards && typeof RoomHazards !== 'undefined') RoomHazards.install(dungeon);
  require('./surfaceArtPlacement').restoreFloorMosaics(dungeon);
  require('./cityCirculation').install(dungeon);
  if (!dungeon.environment) dungeon.environment = buildEnvironment(dungeon);
  dungeon.geoKey = geoKey;
  dungeon.customTiles = Array.isArray(customTiles) ? customTiles : (dungeon.customTiles || []);
  if (typeof QuestWritings !== 'undefined') {
    const room = JSON.parse(sharedState.getRoomNameDatabase() || '{}')[geoKey];
    const task = sharedState.getCurrentTasks?.()?.[sharedState.getCurrentTaskIndex?.() || 0];
    const missing = task?.requiredElements?.some(e => e.placement === geoKey && ['object', 'key'].includes(e.type) &&
      !dungeon.sceneObjects?.some(item => item.name === e.name));
    if (missing) Object.assign(dungeon, require('./openingQuestPreparation').installPhysical(dungeon, room, task, geoKey));
    QuestWritings.apply(dungeon, room);
    if (typeof LivingRegion !== 'undefined') try { LivingRegion.applyPhysical(dungeon, geoKey, sharedState); } catch (error) { console.warn('[LivingRegion] fixture', error.message); }
  }
  if (!cachedGeometry) {
    require('./genreAssetPolicy').enforceDungeon(dungeon);
    require('./genreLayer').fixtures(dungeon);
    require('./roomVisualAssets').stamp(dungeon);
    if(dungeon.indoorLayout?.strictDistinct)IndoorBlueprint.assertDistinctLayout(dungeon);
    require('./indoorRoofPlan').assertRoofCoverage(dungeon);
    let spatialCheck;
    try { spatialCheck = require('./blueprintSpatialComposition').validateFinalGrid(dungeon); dungeon.spatialCompositionCheck = spatialCheck; console.info('[SpatialComposition]', JSON.stringify({ geoKey, valid: spatialCheck.valid, issues: spatialCheck.issues.map(i => i.code), metrics: spatialCheck.postRepack?.metrics, puzzleThresholdValid: spatialCheck.puzzleThreshold?.valid })); } catch (e) { console.warn('[SpatialComposition] check failed:', e.message); }
    if(dungeon.blueprint?.indoorPlan?.mainRoute&&(!spatialCheck?.postRepack?.metrics?.routeClear||!spatialCheck?.approachClearance?.metrics?.viewClear||!spatialCheck?.approachClearance?.metrics?.pathClear))
      throw Error('The authored main route or chosen reveal is obstructed on the finished grid.');
    if(dungeon.indoorLayout?.strictDistinct&&dungeon.sceneArchitecture?.reason!=='disabled'&&dungeon.sceneSpec?.architecture==='temple'&&dungeon.blueprint?.indoorPlan?.modules?.length&&
      (dungeon.sceneArchitecture?.modules||[]).filter(module=>module.status==='built').length!==dungeon.blueprint.indoorPlan.modules.length)
      throw Error('Temple blueprint contains an architecture module that was not built.');
  }
  const geometryStamp = computeDungeonGeometryStamp(dungeon, geoKey);
  dungeon._geometryStamp = geometryStamp;
  dungeon._meta = {
    ...(dungeon._meta || {}),
    geometryStamp,
    runId: sharedState.getDungeonRunId(),
    finalizedAt: Date.now()
  };
  const finalized = JSON.parse(JSON.stringify(dungeon, (key, value) => {
    if (key === '_lodCache' || key === '_minFloor') return undefined;
    return value;
  }));
  logDungeonConstruction('finalized', finalized);
  saveDungeonDiagnostic(finalized).catch(error => console.warn('[DungeonSnapshot] failed:', error.message));
  return finalized;
}

// Helper to attach a generated sprite to a character object (used for initial PCs and rerolls)
function attachGeneratedSpriteToCharacter(character) {
  if (!character || character.sprite?.dataUrl) return character;

  try {
    const spec = createCharacterSpriteSpec(character);
    const dataUrl = generateCharacterSprite(character, spec);
    if (dataUrl) {
      character.sprite = {
        dataUrl,
        spec,
        generated: true,
        saved: false
      };
      console.log(`[SpriteGen] Generated sprite for ${character.Name || character.name}`);
    }
  } catch (e) {
    console.error('[SpriteGen] Failed to generate sprite:', e);
  }
  return character;
}

// Helper to ensure we use the exact sprite image the player selected/saved in the review menu
// (the "PC image be the image that is selected"), instead of auto-regenerating a different one
// from the text-parsed PC block (which never carries the dataUrl/spec).
function ensureSelectedPCSprite(pc) {
  if (!pc) return;
  try {
    const savedPC = (sharedState && typeof sharedState.getCurrentPC === 'function') ? sharedState.getCurrentPC() : null;
    if (savedPC && savedPC.sprite && savedPC.sprite.dataUrl &&
        (savedPC.Name || savedPC.name) === (pc.Name || pc.name)) {
      if (!pc.sprite || !pc.sprite.dataUrl) {
        pc.sprite = savedPC.sprite;
        console.log(`[Sprite] Using the player-selected sprite (from review/Save) for PC "${pc.Name || pc.name}" — skipping regeneration.`);
      }
    }
  } catch (e) {
    console.warn('[Sprite] ensureSelectedPCSprite error:', e && e.message);
  }
}

//const client = new OpenAI();

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  timeout: 480000 // 2 minutes in milliseconds
});

//const sse = global.sse;

//const { sse } = require('../server');

// retortWithUserInput.js
const sharedState = require('../sharedState');
CrossGameMemory.attach(sharedState); // world1: no-repeat history is read from and written to the save
const populationService = createPopulationService(sharedState);

let assistant; // Global variable to store the assistant
let thread; // Global variable to store the thread
//let combatMode = true;

function normalizeCoords(c) {
  if (Array.isArray(c)) return { x: c[0] | 0, y: c[1] | 0, z: c[2] | 0 };
  return (c && typeof c === 'object')
    ? { x: parseInt(c.x)||0, y: parseInt(c.y)||0, z: parseInt(c.z)||0 }
    : { x: 0, y: 0, z: 0 };
}
function coordsKey(c) {
  const { x, y, z } = normalizeCoords(c);
  return `${x},${y},${z}`;
}

function sanitizeLiveWorldStateForPrompt(state) {
  if (!state || typeof state !== 'object') return null;
  const actors = Array.isArray(state.characters)
    ? state.characters
        .slice(0, 32)
        .map(entry => ({
          name: entry && entry.name ? String(entry.name) : 'Unknown',
          type: entry && entry.type ? String(entry.type) : 'npc',
          roomKey: entry && entry.roomKey ? String(entry.roomKey) : null,
          maze: (entry && Number.isFinite(entry.mazeX) && Number.isFinite(entry.mazeY))
            ? { x: entry.mazeX, y: entry.mazeY }
            : null,
          render: (entry && Number.isFinite(entry.renderMazeX) && Number.isFinite(entry.renderMazeY))
            ? { x: Number(entry.renderMazeX), y: Number(entry.renderMazeY) }
            : null,
          facing: entry && entry.facing ? String(entry.facing) : null,
          behavior: entry && entry.behavior ? String(entry.behavior) : null,
          pairPartnerName: entry && entry.pairPartnerName ? String(entry.pairPartnerName) : null
        }))
    : [];
  return {
    roomName: state.roomName || null,
    roomKey: state.roomKey || null,
    player: state.player || null,
    currentConversation: state.currentConversation || '',
    latestUserInput: state.latestUserInput || '',
    characters: actors
  };
}

function extractNpcDirectivesFromResponse(text) {
  const raw = String(text || '');
  const match = raw.match(/\[\[NPC_DIRECTIVES\]\]([\s\S]*?)\[\[\/NPC_DIRECTIVES\]\]/i);
  if (!match) {
    return { cleanedText: raw.trim(), npcDirectives: [] };
  }
  let npcDirectives = [];
  try {
    const parsed = JSON.parse((match[1] || '').trim());
    if (Array.isArray(parsed)) {
      npcDirectives = parsed
        .filter(item => item && typeof item === 'object')
        .map(item => ({
          name: item.name ? String(item.name) : '',
          direction: item.direction ? String(item.direction) : 'stay',
          intent: item.intent ? String(item.intent) : 'check_in',
          speakTo: item.speakTo ? String(item.speakTo) : '',
          note: item.note ? String(item.note) : ''
        }))
        .filter(item => item.name);
    }
  } catch (err) {
    console.warn('[NPC Directives] Failed to parse directive block:', err && err.message);
  }
  const cleanedText = raw.replace(match[0], '').trim();
  return { cleanedText, npcDirectives };
}

function buildNpcAutonomyConsoleExcerpt(updatedGameConsole) {
  const text = String(updatedGameConsole || '');
  if (!text) return '';
  const keepers = [
    /^Room Name:/i,
    /^Room Description:/i,
    /^Coordinates:/i,
    /^Exits:/i,
    /^Objects in Room:/i,
    /^NPCs in Party:/i,
    /^Monsters in Room:/i,
    /^Monsters State:/i,
    /^Puzzle in Room:/i,
    /^Current Quest:/i
  ];
  return text
    .split(/\r?\n/)
    .filter(line => keepers.some(pattern => pattern.test(line.trim())))
    .join('\n');
}

function getFullNpcAutonomyConsoleReference(updatedGameConsole, maxChars = 8000) {
  const text = String(updatedGameConsole || '').trim();
  if (!text) return '';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...[truncated for token budget]`;
}

function upsertGameConsoleLine(consoleText, label, value) {
  const source = String(consoleText || '');
  const line = `${label}: ${value}`;
  const regex = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:.*$`, 'm');
  if (regex.test(source)) {
    return source.replace(regex, line);
  }
  return `${source}\n${line}`.trim();
}

function applyNpcAutonomyConsoleMutations(updatedGameConsole, parsed) {
  let nextConsole = String(updatedGameConsole || '');
  const summary = parsed && typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const dialogue = Array.isArray(parsed && parsed.dialogue) ? parsed.dialogue : [];
  const mutations = Array.isArray(parsed && parsed.consoleMutations) ? parsed.consoleMutations : [];

  if (summary) {
    nextConsole = upsertGameConsoleLine(nextConsole, 'Party Activity', summary);
  }

  const dialogueSummary = dialogue
    .filter(item => item && item.speaker && item.line)
    .slice(0, 4)
    .map(item => `${item.speaker}: "${item.line}"`)
    .join(' | ');
  if (dialogueSummary) {
    nextConsole = upsertGameConsoleLine(nextConsole, 'Party Dialogue', dialogueSummary);
  }

  mutations.forEach(mutation => {
    if (!mutation || typeof mutation !== 'object') return;
    const op = String(mutation.op || '').toLowerCase();
    const value = String(mutation.value || '').trim();
    if (!value) return;
    if (op === 'set_monsters_state') {
      nextConsole = upsertGameConsoleLine(nextConsole, 'Monsters State', value);
    } else if (op === 'set_current_quest_note') {
      nextConsole = upsertGameConsoleLine(nextConsole, 'Quest Note', value);
    } else if (op === 'set_party_activity') {
      nextConsole = upsertGameConsoleLine(nextConsole, 'Party Activity', value);
    } else if (op === 'set_party_dialogue') {
      nextConsole = upsertGameConsoleLine(nextConsole, 'Party Dialogue', value);
    }
  });

  return nextConsole;
}

const characterClasses = [
    { name: 'Knight of Atinus', baseHP: 10 },
    { name: 'Knight of Atricles', baseHP: 12 },
    { name: 'Wizard', baseHP: 6 },
    { name: 'Witch', baseHP: 6 }, 
    { name: 'Necromancer', baseHP: 6 }, 
    { name: 'Warlock', baseHP: 4 }, 
    { name: 'Sorcerer', baseHP: 4 }, 
    { name: 'Thief', baseHP: 8 }, 
    { name: 'Assassin', baseHP: 8 }, 
    { name: 'Barbarian', baseHP: 12 },
    { name: 'Assassin-Fighter-Necromancer-Goddess', baseHP: 11 }, 
    // Add other classes here
];

function prepareLiveRoomMusic(musicJson, coordsKeyStr) {
  return require('./liveRoomMusic').prepare(musicJson,{coords:coordsKeyStr,runId:sharedState.getDungeonRunId()});
}

let adjustedCharacters = [];
let adjustedNpcs = [];

function extractCharactersAndNpcs(updatedGameConsole) {
    const characters = [];
    const npcs = [];

    // Extract PC details
    const pcMatch = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party|Rooms Visited))/);
    if (pcMatch) {
        const pcDetails = pcMatch[1].trim();
        const pcLines = pcDetails.split('\n').map(line => line.trim());
        if (pcLines.length >= 14) {
            characters.push({
                Name: pcLines[0],
                Class: pcLines[3],
                Level: parseInt(pcLines[4].split(': ')[1]),
                XP: parseInt(pcLines[6].split(': ')[1]),
                HP: parseInt(pcLines[7].split(': ')[1]),
                MaxHP: parseInt(pcLines[8].split(': ')[1]),
                AC: parseInt(pcLines[5].split(': ')[1]),
                Attack: 0, // Default to 0, will be set by ensurePCProperties
                Damage: 0, // Default to 0, will be set by ensurePCProperties
                Armor: 0,  // Default to 0, will be set by ensurePCProperties
                Magic: 0,  // Default to 0, will be set by ensurePCProperties
                baseModifiersApplied: false, // Flag for base modifiers
            });
        }
    }

    // Extract NPC details
    const npcsMatch = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited))/);
    if (npcsMatch) {
        const npcsDetails = npcsMatch[1].trim();
        const npcsBlocks = npcsDetails.split(/\n(?=\w)/);  // Split by lines starting with a word character
        npcsBlocks.forEach(npcBlock => {
            const lines = npcBlock.trim().split('\n').map(line => line.trim());
            if (lines.length >= 14) {
                npcs.push({
                    Name: lines[0],
                    Class: lines[3],
                    Level: parseInt(lines[4].split(': ')[1]),
                    XP: parseInt(lines[6].split(': ')[1]),
                    HP: parseInt(lines[7].split(': ')[1]),
                    MaxHP: parseInt(lines[8].split(': ')[1]),
                    AC: parseInt(lines[5].split(': ')[1]),
                    Attack: 0, // Default to 0, will be set by ensureNPCProperties
                    Damage: 0, // Default to 0, will be set by ensureNPCProperties
                    Armor: 0,  // Default to 0, will be set by ensureNPCProperties
                    Magic: 0,  // Default to 0, will be set by ensureNPCProperties
                    baseModifiersApplied: false, // Flag for base modifiers
                });
            }
        });
    }

    return { characters, npcs };
}

function parseNpcPartyNamesFromConsole(consoleText = '') {
  const block = consoleText.match(
    /NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited|Objects in Room|Exits|$))/
  )?.[1] || '';
  const re = /^([^,\n]+)\s*,/gm;
  const out = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const nm = (m[1] || '').trim();
    if (nm && !/^none$/i.test(nm)) out.push(nm);
  }
  return [...new Set(out)];
}



// Function to roll a dice and sum results for each level above the current level
function rollTotalHP(currentLevel, newLevel, diceSize) {
  let hpTotal = 0;
  const levelsToRoll = newLevel - currentLevel;

  for (let i = 0; i < levelsToRoll; i++) {
    hpTotal += Math.floor(Math.random() * diceSize) + 1;
  }
  return hpTotal;
}

// Function to calculate XP thresholds that double per level until level 9, then increment at a fixed rate
function calculateXpThresholds(xpThreshold, level) {
    if (level < 9) {
        // Doubling per level until level 9
        return xpThreshold * Math.pow(2, level - 2);
    } else {
        // Fixed rate after level 9
        return xpThreshold * Math.pow(2, 7);
    }
}

// Function to determine the level based on XP
function calculateLevel(xp, xpThreshold, className) {
    let level = 1;
    let xpForNextLevel;

    while (true) {
        // Handle if xpThreshold is a function (for classes like "Assassin-Fighter-Necromancer-Goddess")
        if (typeof xpThreshold === 'function') {
            xpForNextLevel = xpThreshold(level);
        } else {
            xpForNextLevel = calculateXpThresholds(xpThreshold, level);
        }

        if (xp < xpForNextLevel) {
            break;
        }

        xp -= xpForNextLevel;
        level++;
    }

    return level;
}

const xpThresholds = {
    'Knight of Atinus': 1750,
    'Knight of Atricles': 2000,
    'Wizard': 2500,
    'Witch': 2500,
    'Necromancer': 2500,
    'Warlock': 3000,
    'Sorcerer': 3000,
    'Thief': 1500,
    'Assassin': 1500,
    'Barbarian': 2000,
    'Assassin-Fighter-Necromancer-Goddess': (level) => {
        if (level < 9) {
            return 3500 * Math.pow(2, level - 2);
        } else if (level >= 50 && level < 58) {
            return 3500 * Math.pow(2, level - 50); // Resetting thresholds
        } else {
            return 3500 * Math.pow(2, 7); // Fixed rate after level 9 or 57
        }
    }
};

// Define XP thresholds for different classes
/*const xpThresholds = {
    'Knight of Atinus': 12000,
    'Knight of Atricles': 13000,
    'Wizard': 14000,
    'Witch': 14000,
    'Necromancer': 14000,
    'Warlock': 16000,
    'Sorcerer': 16000,
    'Thief': 11000,
    'Assassin': 11000,
    'Barbarian': 12000,
    'Assassin-Fighter-Necromancer-Goddess': 15000,
    // Add other classes if needed
};*/

// Function to calculate increases based on the level difference
function calculateIncrease(currentLevel, newLevel, factor) {
    return Math.floor((newLevel - currentLevel) / factor);
}

// Ensure that PC properties exist and initialize them if not
function ensurePCProperties(char) {
    // Initialize the properties if not already set
    if (char.Attack === undefined) char.Attack = 0;
    if (char.Damage === undefined) char.Damage = 0;
    if (char.Armor === undefined) char.Armor = 0;
    if (char.Magic === undefined) char.Magic = 0;

    // Check if base modifiers have already been applied
    if (!char.baseModifiersApplied) {
        // Define base modifiers for each class
        const baseClassModifiers = {
            'Knight of Atinus': { Attack: 1, Damage: 1, Armor: 0, Magic: 0 },
            'Knight of Atricles': { Attack: 1, Damage: 1, Armor: 0, Magic: 0 },
            'Wizard': { Attack: 0, Damage: 0, Armor: 0, Magic: 2 },
            'Witch': { Attack: 0, Damage: 0, Armor: 0, Magic: 2 },
            'Necromancer': { Attack: 0, Damage: 0, Armor: 0, Magic: 2 },
            'Warlock': { Attack: 0, Damage: 0, Armor: 0, Magic: 3 },
            'Sorcerer': { Attack: 0, Damage: 0, Armor: 0, Magic: 3 },
            'Thief': { Attack: 0, Damage: 0, Armor: 1, Magic: 0 },
            'Assassin': { Attack: 1, Damage: 0, Armor: 0, Magic: 0 },
            'Barbarian': { Attack: 1, Damage: 1, Armor: 0, Magic: 0 },
            'Assassin-Fighter-Necromancer-Goddess': { Attack: 1, Damage: 1, Armor: -2, Magic: 5 },
            // Add other classes here
        };

        // Define base modifiers for each race
        const baseRaceModifiers = {
            'Human': { Attack: 0, Damage: 0, Armor: 0, Magic: 0 },
            'Dwarf': { Attack: 0, Damage: 1, Armor: 0, Magic: -1 },
            'High Elf': { Attack: -1, Damage: -1, Armor: 1, Magic: 2 },
            'Unseelie Elf': { Attack: -1, Damage:-1, Armor: 1, Magic: 2 },
            'Half-Elf': { Attack: -1, Damage: 0, Armor: 0, Magic: 1 },
            'Halfling': { Attack: -1, Damage: -1, Armor: 2, Magic: 0 },
            'Fey': { Attack: -1, Damage: -2, Armor: 0, Magic: 3 },
            'Raakshasa': { Attack: -1, Damage: 0, Armor: -1, Magic: 2 },
            'Gnome': { Attack: -1, Damage: -1, Armor: 0, Magic: 2 },
            // Add other races here
        };

        // Apply the base modifiers if the class and race are found
        const classModifiers = baseClassModifiers[char.Class];
        const raceModifiers = baseRaceModifiers[char.Race];

        if (classModifiers) {
            char.Attack += classModifiers.Attack;
            char.Damage += classModifiers.Damage;
            char.Armor += classModifiers.Armor;
            char.Magic += classModifiers.Magic;
        }

        if (raceModifiers) {
            char.Attack += raceModifiers.Attack;
            char.Damage += raceModifiers.Damage;
            char.Armor += raceModifiers.Armor;
            char.Magic += raceModifiers.Magic;
        }

        // Mark that base modifiers have been applied
        char.baseModifiersApplied = true;
    }
}

// Ensure that npc properties exist and initialize them if not
function ensureNPCProperties(npc) {
    // Initialize the properties if not already set
    if (npc.Attack === undefined) npc.Attack = 0;
    if (npc.Damage === undefined) npc.Damage = 0;
    if (npc.Armor === undefined) npc.Armor = 0;
    if (npc.Magic === undefined) npc.Magic = 0;

    // Check if base modifiers have already been applied
    if (!npc.baseModifiersApplied) {
        // Define base modifiers for each class
        const baseClassModifiers = {
            'Knight of Atinus': { Attack: 1, Damage: 1, Armor: 0, Magic: 0 },
            'Knight of Atricles': { Attack: 1, Damage: 1, Armor: 0, Magic: 0 },
            'Wizard': { Attack: 0, Damage: 0, Armor: 0, Magic: 2 },
            'Witch': { Attack: 0, Damage: 0, Armor: 0, Magic: 2 },
            'Necromancer': { Attack: 0, Damage: 0, Armor: 0, Magic: 2 },
            'Warlock': { Attack: 0, Damage: 0, Armor: 0, Magic: 3 },
            'Sorcerer': { Attack: 0, Damage: 0, Armor: 0, Magic: 3 },
            'Thief': { Attack: 0, Damage: 0, Armor: 1, Magic: 0 },
            'Assassin': { Attack: 1, Damage: 0, Armor: 0, Magic: 0 },
            'Barbarian': { Attack: 1, Damage: 1, Armor: 0, Magic: 0 },
            'Assassin-Fighter-Necromancer-Goddess': { Attack: 1, Damage: 1, Armor: -2, Magic: 5 },
            // Add other classes here
        };

        // Define base modifiers for each race
        const baseRaceModifiers = {
            'Human': { Attack: 0, Damage: 0, Armor: 0, Magic: 0 },
            'Dwarf': { Attack: 0, Damage: 1, Armor: 0, Magic: -1 },
            'High Elf': { Attack: -1, Damage: -1, Armor: 1, Magic: 2 },
            'Unseelie Elf': { Attack: -1, Damage:-1, Armor: 1, Magic: 2 },
            'Half-Elf': { Attack: -1, Damage: 0, Armor: 0, Magic: 1 },
            'Halfling': { Attack: -1, Damage: -1, Armor: 2, Magic: 0 },
            'Fey': { Attack: -1, Damage: -2, Armor: 0, Magic: 3 },
            'Raakshasa': { Attack: -1, Damage: 0, Armor: -1, Magic: 2 },
            'Gnome': { Attack: -1, Damage: -1, Armor: 0, Magic: 2 },
            // Add other races here
        };

        // Apply the base modifiers if the class and race are found
        const classModifiers = baseClassModifiers[npc.Class];
        const raceModifiers = baseRaceModifiers[npc.Race];

        if (classModifiers) {
            npc.Attack += classModifiers.Attack;
            npc.Damage += classModifiers.Damage;
            npc.Armor += classModifiers.Armor;
            npc.Magic += classModifiers.Magic;
        }

        if (raceModifiers) {
            npc.Attack += raceModifiers.Attack;
            npc.Damage += raceModifiers.Damage;
            npc.Armor += raceModifiers.Armor;
            npc.Magic += raceModifiers.Magic;
        }

        // Mark that base modifiers have been applied
        npc.baseModifiersApplied = true;
    }
}

function applyLevelAndHpAdjustments(updatedGameConsole) {
    const { characters, npcs } = extractCharactersAndNpcs(updatedGameConsole);
    const persistMagicGain = (name, magic, gain) => {
        if (!gain || typeof SpellSystem === 'undefined') return;
        let managed = false;
        try { managed = !!JSON.parse(sharedState.getRoomNameDatabase() || '{}')['0,0,0']?.spellSystem?.casters?.[name]; } catch {}
        // Existing class pools award the increase once when their level synchronizes.
        if (!managed) updatedGameConsole = SpellSystem.changeActor(updatedGameConsole, name, sheet => SpellSystem.stat(sheet, 'Magic', magic + gain));
    };

    characters.forEach(char => {
        const xpThreshold = xpThresholds[char.Class] || 3500;
        const newLevel = calculateLevel(char.XP, xpThreshold, char.Class);

        const oldMagic = typeof SpellSystem !== 'undefined' ? SpellSystem.allActors(updatedGameConsole).find(a => a.name === char.Name)?.magic || 0 : char.Magic || 0;
        ensurePCProperties(char);

        const characterClasses = [
            { name: 'Knight of Atinus', baseHP: 10 },
            { name: 'Knight of Atricles', baseHP: 12 },
            { name: 'Wizard', baseHP: 6 },
            { name: 'Witch', baseHP: 6 },
            { name: 'Necromancer', baseHP: 6 },
            { name: 'Warlock', baseHP: 4 },
            { name: 'Sorcerer', baseHP: 4 },
            { name: 'Thief', baseHP: 8 },
            { name: 'Assassin', baseHP: 8 },
            { name: 'Barbarian', baseHP: 12 },
            { name: 'Assassin-Fighter-Necromancer-Goddess', baseHP: 11 },
        ];

        const characterClass = characterClasses.find(cls => cls.name === char.Class);

        let hpIncrease = 0;
        let attackIncrease = 0;
        let damageIncrease = 0;
        let armorIncrease = 0;
        let magicIncrease = 0;

        if (characterClass) {
            hpIncrease = rollTotalHP(char.Level, newLevel, characterClass.baseHP);
            attackIncrease = calculateIncrease(char.Level, newLevel, 5);
            damageIncrease = calculateIncrease(char.Level, newLevel, 7);
            armorIncrease = calculateIncrease(char.Level, newLevel, 10);
            magicIncrease = calculateIncrease(char.Level, newLevel, 1/2);
        }

        if (newLevel > char.Level) {
            char.Level = newLevel;
            char.AC = 10 + Math.floor(char.Level / 10);
            char.HP += hpIncrease;
            char.MaxHP += hpIncrease;
            char.Attack += attackIncrease;
            char.Damage += damageIncrease;
            char.Armor += armorIncrease;
            char.Magic = oldMagic + magicIncrease;
            persistMagicGain(char.Name, oldMagic, magicIncrease);

            console.log(`Updated ${char.Name} (Class: ${char.Class}) - Level: ${char.Level}, HP: ${char.HP}, MaxHP: ${char.MaxHP}, Attack: ${char.Attack}, Damage: ${char.Damage}, Armor: ${char.Armor}, Magic: ${char.Magic}`);
        }

        // Update the character details in the updatedGameConsole
        updatedGameConsole = updatedGameConsole.replace(
            new RegExp(`(PC:[\\s\\S]*?${char.Name}[\\s\\S]*?\\n\\s*HP:)\\s*\\d+`, 'g'),
            `$1 ${char.HP}`
        ).replace(
            new RegExp(`(PC:[\\s\\S]*?${char.Name}[\\s\\S]*?\\n\\s*MaxHP:)\\s*\\d+`, 'g'),
            `$1 ${char.MaxHP}`
        ).replace(
            new RegExp(`(PC:[\\s\\S]*?${char.Name}[\\s\\S]*?\\n\\s*Level:)\\s*\\d+`, 'g'),
            `$1 ${char.Level}`
        );
    });

    npcs.forEach(npc => {
        const rulesClass = typeof SpellSystem !== 'undefined' ? SpellSystem.Rules.resolveClass(npc.Class) || npc.Class : npc.Class;
        const xpThreshold = xpThresholds[rulesClass] || 3500;
        const newLevel = calculateLevel(npc.XP, xpThreshold, rulesClass);

        const oldMagic = typeof SpellSystem !== 'undefined' ? SpellSystem.allActors(updatedGameConsole).find(a => a.name === npc.Name)?.magic || 0 : npc.Magic || 0;
        ensureNPCProperties(npc);

        const characterClasses = [
            { name: 'Knight of Atinus', baseHP: 10 },
            { name: 'Knight of Atricles', baseHP: 12 },
            { name: 'Wizard', baseHP: 6 },
            { name: 'Witch', baseHP: 6 },
            { name: 'Necromancer', baseHP: 6 },
            { name: 'Warlock', baseHP: 4 },
            { name: 'Sorcerer', baseHP: 4 },
            { name: 'Thief', baseHP: 8 },
            { name: 'Assassin', baseHP: 8 },
            { name: 'Barbarian', baseHP: 12 },
            { name: 'Assassin-Fighter-Necromancer-Goddess', baseHP: 11 },
        ];

        const characterClass = characterClasses.find(cls => cls.name === rulesClass) ||
            (typeof SpellSystem !== 'undefined' && SpellSystem.Rules.nativeHp[rulesClass] ? { baseHP: SpellSystem.Rules.nativeHp[rulesClass] } : null);

        let hpIncrease = 0;
        let attackIncrease = 0;
        let damageIncrease = 0;
        let armorIncrease = 0;
        let magicIncrease = 0;

        if (characterClass) {
            hpIncrease = rollTotalHP(npc.Level, newLevel, characterClass.baseHP);
            attackIncrease = calculateIncrease(npc.Level, newLevel, 5);
            damageIncrease = calculateIncrease(npc.Level, newLevel, 7);
            armorIncrease = calculateIncrease(npc.Level, newLevel, 10);
            magicIncrease = rulesClass === 'Fighter' ? 0 : calculateIncrease(npc.Level, newLevel, 1/2);
        }

        if (newLevel > npc.Level) {
            npc.Level = newLevel;
            npc.AC = 10 + Math.floor(npc.Level / 10);
            npc.HP += hpIncrease;
            npc.MaxHP += hpIncrease;
            npc.Attack += attackIncrease;
            npc.Damage += damageIncrease;
            npc.Armor += armorIncrease;
            npc.Magic = oldMagic + magicIncrease;
            persistMagicGain(npc.Name, oldMagic, magicIncrease);

            console.log(`Updated ${npc.Name} (Class: ${npc.Class}) - Level: ${npc.Level}, HP: ${npc.HP}, MaxHP: ${npc.MaxHP}, Attack: ${npc.Attack}, Damage: ${npc.Damage}, Armor: ${npc.Armor}, Magic: ${npc.Magic}`);
        }

        // Update the NPC details in the updatedGameConsole
        updatedGameConsole = updatedGameConsole.replace(
            new RegExp(`(NPCs in Party:[\\s\\S]*?${npc.Name}[\\s\\S]*?\\n\\s*HP:)\\s*\\d+`, 'g'),
            `$1 ${npc.HP}`
        ).replace(
            new RegExp(`(NPCs in Party:[\\s\\S]*?${npc.Name}[\\s\\S]*?\\n\\s*MaxHP:)\\s*\\d+`, 'g'),
            `$1 ${npc.MaxHP}`
        ).replace(
            new RegExp(`(NPCs in Party:[\\s\\S]*?${npc.Name}[\\s\\S]*?\\n\\s*Level:)\\s*\\d+`, 'g'),
            `$1 ${npc.Level}`
        );
    });

    return updatedGameConsole;
}

// Function to restart gameServer2
function restartGameServer2() {
    return new Promise((resolve, reject) => {
        exec('pm2 restart gameServer4', { windowsHide: true }, (error, stdout, stderr) => {
            if (error) {
                console.error(`Error restarting gameServer2: ${error.message}`);
                reject(error);
                return;
            }
            if (stderr) {
                console.error(`stderr: ${stderr}`);
                resolve(stderr);
                return;
            }
            console.log(`stdout: ${stdout}`);
            resolve(stdout);
        });
    });
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Helper function to roll a 1d20 and interpret the result
function roll1d20() {
    return Math.floor(Math.random() * 20) + 1;
}

// Function to determine the outcome based on the threshold and roll
function determineOutcome(threshold, roll) {
    return roll >= threshold ? 'successful' : 'unsuccessful';
}

async function getDelayedUpdatedGameConsole() {
    await delay(100);  // Delay for 3000 milliseconds (3 seconds)
    return sharedState.getUpdatedGameConsole();  // Fetch the updated game console after the delay
}

async function getDelayedPersonalNarrative() {
    await delay(100);  // Delay for 3000 milliseconds (3 seconds)
    return sharedState.getPersonalNarrative();  // Fetch the updated game console after the delay
}

async function getDelayedRoomNameDatabase() {
    await delay(100);  // Delay for 3000 milliseconds (3 seconds)
    return sharedState.getRoomNameDatabase();  // Fetch the updated game console after the delay
}

function mapToPlainObject(map) {
    const obj = {};
    for (const [key, value] of map.entries()) {
        obj[key] = value;
    }
    return obj;
}



// This function encapsulates your Retort-JS logic, now accepting dynamic input
// Set by the newest retortWithUserInput call so the /room-hazards/enter route resolves in the live game closure.
let roomHazardResolver = null, roomHazardQueue = Promise.resolve();
function resolveRoomHazard(request) { return roomHazardResolver ? roomHazardResolver(request) : Promise.resolve(null); }
async function retortWithUserInput(userInput, broadcast, combatMode = sharedState.getCombatMode(), options = {}) {
  // Register first, so walking into a hazard works even when this call returns early (room preparation, startup).
  roomHazardResolver = resolveRoomHazardLocal;
  if (typeof DistrictPressure !== 'undefined' && !options.realtimeEncounter && !options.spellOpening && !sharedState.getDungeonTestingMode?.()) {
    const district = DistrictPressure.command(sharedState, userInput, broadcast);
    if (district) return district;
  }
  if(typeof WorldSetting!=='undefined' && WorldSetting.ensureDeathStory)await WorldSetting.ensureDeathStory(sharedState);
  if (typeof require === 'function') await require('./genreAbilities').ensure(sharedState);
  console.log('Received combatMode in retortWithUserInput:', combatMode);
  const pursuitTransition = typeof HostilePursuit !== 'undefined' ? HostilePursuit.plan(sharedState, userInput) : null;

  const isAutoSimAdvance = !userInput || String(userInput).trim() === '';
  if (isAutoSimAdvance) {
    console.log('[Retort] Auto simulation advance (blank input) - will use short history-driven update in main conversation line.');
  }

  // === Special handling for finalized character from client Save button ===
  // When the client clicks "Save & Continue" on the sprite review menu, it calls /startGameWithCharacter
  // which sends a special input starting with __START_WITH_CHARACTER__ containing the full PC object (with sprite).
  // This lets us skip the normal 1/2/3 menu and start the dungeon with the exact character the player approved.
  if (typeof userInput === 'string' && userInput.startsWith('__START_WITH_CHARACTER__')) {
    try {
      const jsonPart = userInput.replace('__START_WITH_CHARACTER__', '');
      const finalizedCharacter = JSON.parse(jsonPart);

      console.log('[Retort] Received finalized starting character from client:', finalizedCharacter.Name || finalizedCharacter.name);

      // Store the *full* character (with sprite.dataUrl if present from the review Save) so the game init
      // and combat sprite logic can use the exact chosen image for the PC token.
      sharedState.setCurrentPC(finalizedCharacter);

      // Character stats and sprite poses are metadata, not player commands (e.g. Attack or attack_slash).
      userInput = '';

      // NOTE: Do not return a tiny/separate retort here. We intentionally fall through so the main
      // game retort block below executes the full initialization (initial room/temple, combat setup,
      // returnObj with content, side effects to shared combatCharactersString etc).
      // The main block will see the pre-set currentPC and inject the "selected, do not re-offer" message
      // into *this* retort session's history so the model starts directly without showing the 1/2/3 menu.
    } catch (e) {
      console.error('Failed to parse finalized character:', e);
      // Fall through; normal flow may show start menu as fallback.
    }
  }

  const dungeonTestingMode = sharedState.getDungeonTestingMode && sharedState.getDungeonTestingMode();
  const directCombat = !dungeonTestingMode && typeof CombatProvocation !== 'undefined' &&
    CombatProvocation.attackTarget(sharedState, userInput);
  const hostileInvitation = !dungeonTestingMode && !options.realtimeEncounter && require('./partyRecruitInvite').hostileInvitation(sharedState,userInput);
  if(hostileInvitation) {
    console.info('[CombatStart]',JSON.stringify({source:'hostile-invitation',target:hostileInvitation.name}));
    options={...options,realtimeEncounter:hostileInvitation.name};
  }
  let personalNarrative = '';
  if (!dungeonTestingMode && !options.realtimeEncounter && !directCombat) {
    personalNarrative = await getDelayedPersonalNarrative();
  }
    // Use the function to delay fetching the updatedGameConsole
  let updatedGameConsole = Inhabitants.withStates(MonsterConsoleSync.dedupeConsole(await getDelayedUpdatedGameConsole()));
  let roomNameDatabaseString = await getDelayedRoomNameDatabase();
  const liveWorldState = sanitizeLiveWorldStateForPrompt(sharedState.getLiveWorldState());



  if (dungeonTestingMode) {
    console.log('Dungeon testing mode enabled; running dungeon-only pipeline.');
    return run(retort(async ($) => runDungeonTestingMode($, updatedGameConsole, roomNameDatabaseString, broadcast)));
  }

  if (typeof SpellSystem !== 'undefined' && userInput?.trim() && !options.realtimeEncounter && !options.spellOpening && !/\battack\b|__ENCOUNTER_DEFENCE__/i.test(userInput)) {
    SpellSystem.synchronize(sharedState); SpellSystem.advance(sharedState);
    updatedGameConsole = sharedState.getUpdatedGameConsole(); roomNameDatabaseString = sharedState.getRoomNameDatabase();
  }

  // Mechanical puzzle commands never enter a model session unless this action just solved it.
  if (!options.realtimeEncounter && typeof SecretDoors !== 'undefined' && /^\s*(?:search|examine)\s+(?:the\s+)?(?:room|area|walls?|secret\s+(?:doors?|passages?))\s*[.!]?\s*$/i.test(userInput)) {
    const coords = sharedState.getLastCoords(), geoKey = `${coords.x},${coords.y},${coords.z}`;
    const dungeon = sharedState.getRoomDungeon(coords), roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
    const point = require('./dungeonReach').position(roster.find(a => a.type === 'pc'), geoKey);
    if (dungeon?.secretDoors && (SecretDoors.nearby(dungeon, point).length || /secret/i.test(userInput))) {
      const result = SecretDoors.act(sharedState, { runId: sharedState.getDungeonRunId(), geoKey, kind: 'search', nonce: require('node:crypto').randomUUID() });
      if (result.error) return { content: result.error, actionOnly: true };
      const next = finalizeRoomDungeon(geoKey, result.dungeon, result.dungeon.customTiles);
      sharedState.setRoomDungeon(coords, next, next.customTiles); SecretDoors.persist(sharedState, next);
      broadcast({ type: 'dungeonCellUpdate', geoKey, previousStamp: result.previousStamp, geometryStamp: next._geometryStamp,
        cells: result.cells, secretDoors: next.secretDoors });
      console.info('[SecretSearch]', JSON.stringify({ geoKey, found: result.found, rolls: result.rolls }));
      return { content: result.content, actionOnly: true, updatedGameConsole: sharedState.getUpdatedGameConsole(),
        roomNameDatabaseString: sharedState.getRoomNameDatabase(), combatCharactersString: sharedState.getCombatCharactersString() };
    }
  }
  const stagedRecruitment = options.realtimeEncounter || directCombat || typeof QuestScenes === 'undefined' ? null : QuestScenes.recruitmentGuard(sharedState,userInput);
  if (stagedRecruitment) return {...stagedRecruitment,updatedGameConsole:sharedState.getUpdatedGameConsole(),
    combatCharactersString:sharedState.getCombatCharactersString(),roomNameDatabaseString:sharedState.getRoomNameDatabase()};
  const giveResult = options.realtimeEncounter || directCombat || typeof ItemTransfer === 'undefined' ? null : ItemTransfer.give(sharedState, populationService, userInput);
  const favorAction = options.realtimeEncounter || directCombat || typeof ResidentFavors === 'undefined' ? null : ResidentFavors.command(sharedState,populationService,userInput);
  if (favorAction) return favorAction.recruitmentHandoff ? require('./recruitmentHandoff').complete({state:sharedState,service:populationService,result:favorAction,broadcast}) : favorAction;
  if (giveResult) {
    if (typeof QuestScenes !== 'undefined') QuestScenes.refresh(sharedState);
    if (typeof Economy !== 'undefined') {
      const economyUpdate = Economy.refresh(sharedState);
      if (economyUpdate.notices.length) giveResult.content += '\n' + economyUpdate.notices.join('\n');
    }
    return {...giveResult,updatedGameConsole:sharedState.getUpdatedGameConsole(),roomNameDatabaseString:sharedState.getRoomNameDatabase()};
  }
  const requestedItem = options.realtimeEncounter || directCombat || typeof ItemTransfer === 'undefined' || !ItemTransfer.request ? null :
    await ItemTransfer.request(sharedState, populationService, userInput);
  if (requestedItem) return requestedItem;
  if(!options.realtimeEncounter&&!directCombat){const planAction=require('./residentPlans').command(sharedState,userInput);if(planAction)return planAction;}
  const readableResult=options.realtimeEncounter||directCombat?null:await tryReadableItemAction(userInput);
  if(readableResult)return readableResult;
  const physicalPuzzleResult = options.realtimeEncounter || directCombat ? null : await tryPhysicalPuzzleAction(userInput);
  options.onPhysicalPuzzlePrepared?.(physicalPuzzleResult);
  if (physicalPuzzleResult && !physicalPuzzleResult.completed) return physicalPuzzleResponse(physicalPuzzleResult);
  if (physicalPuzzleResult) roomNameDatabaseString = sharedState.getRoomNameDatabase();

  // holodek-1 only: last 3 exchanges verbatim + MiniLM-ranked older exchanges (bounded); other models unchanged.
  if (StoryPrompts.isHolodek1() && personalNarrative) personalNarrative = await require('./holodekHistoryRecall').select(personalNarrative,
    { userInput, consoleText: updatedGameConsole, task: sharedState.getActiveTask?.() || null });
  let dialogueParts = personalNarrative.split('\n');
  let narrative = ``;
  
      // Using more cautious approach to parsing and handling undefined
    const roomNameMatch = updatedGameConsole.match(/Room Name: ([^\n]+)/);
    const roomDescriptionMatch = updatedGameConsole.match(/Room Description: ([^\n]+)/);
    const roomPuzzleMatch = updatedGameConsole.match(/Puzzle in Room: ([^\n]+)/);
    const puzzleSolutionMatch = updatedGameConsole.match(/Puzzle Solution: ([^\n]+)/);
    const roomExitsMatch = updatedGameConsole.match(/Exits: ([^\n]+)/);

    // Only trim if match is found, otherwise default to empty string
    let roomName = roomNameMatch ? roomNameMatch[1].trim() : '';
    let roomDescription = roomDescriptionMatch ? roomDescriptionMatch[1].trim() : '';
    let puzzleDescription = roomPuzzleMatch ? roomPuzzleMatch[1].trim() : '';
    let puzzleSolution = puzzleSolutionMatch ? puzzleSolutionMatch[1].trim() : '';
    let roomExits = roomExitsMatch ? roomExitsMatch[1].trim() : '';

    console.log("Parsed roomName:", roomName);
    console.log("Parsed roomDescription:", roomDescription);
    console.log("Parsed roomExits:", roomExits);

// Helper functions
function getRandomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function getRandomSex() {
  return Math.random() > 0.5 ? "Male" : "Female";
}

function coordinatesToString(coordinates) {
  return `${coordinates.x},${coordinates.y},${coordinates.z}`;
}

function normalizeCoordKey(key) {
  if (key == null) return "0,0,0";

  // If we were passed a coords object, use the existing canonical formatter.
  if (typeof key === "object") return coordinatesToString(key);

  const raw = String(key).trim();

  // Already canonical: "x,y,z"
  {
    const m = raw.match(/^(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)$/);
    if (m) return `${parseInt(m[1], 10)},${parseInt(m[2], 10)},${parseInt(m[3], 10)}`;
  }

  // Console/LLM style: "X:1, Y:0, Z:0" (optionally preceded by "Coordinates:")
  {
    const m = raw.match(/^(?:Coordinates:\s*)?X:\s*(-?\d+)\s*,\s*Y:\s*(-?\d+)\s*,\s*Z:\s*(-?\d+)\s*$/i);
    if (m) return `${parseInt(m[1], 10)},${parseInt(m[2], 10)},${parseInt(m[3], 10)}`;
  }

  return raw;
}

// Wrapper for safe access/update
function getRoomSafe(db, key) {
  const normKey = normalizeCoordKey(key);
  return db[normKey] || null;
}

function setRoomSafe(db, key, room) {
  const normKey = normalizeCoordKey(key);
  db[normKey] = room;

  // Only delete the old key if it's actually different.
  const rawKey = (key == null) ? null : String(key);
  if (rawKey && rawKey !== normKey && Object.prototype.hasOwnProperty.call(db, rawKey)) {
    delete db[rawKey];
  }

  return normKey;
}

// Updated generateDefaultClassification: Avoids retort-js schema issues by using .json() with minimal schema.
// Final updated generateDefaultClassification: Bypasses schema entirely with plain .assistant and manual JSON parse.
// This avoids retort-js schema bugs while keeping LLM for variety.
async function generateDefaultClassification($, currentRoom = null, isSideChamber = false) {
  // Inherit from currentRoom if possible
  if (currentRoom && currentRoom.classification) {
    return { ...currentRoom.classification }; // Shallow copy
  }

  if (WorldSetting.current()) {
    const Homebrew = require('./homebrewStoryPrompts'), C = require('./generationContracts');
    if (isSideChamber) return Homebrew.defaultShape();
    return require('./holodekRoomWork').request($, 'room-classification', {
      indoor: Boolean, size: { type: Number, enum: [24, 32, 48, 64, 80, 96, 128, 160, 192] },
      biome: C.choice(['city', 'wasteland', 'temple', 'ruins', 'cave', 'fortress', 'palace', 'crypt']),
      features: { type: [C.text(40)], minItems: 0, maxItems: 5 },
      ...Object.fromEntries(['skyTop', 'skyBot', 'floorColor', 'wallColor'].map(key => [key, { ...C.text(7), pattern: '^#[0-9a-fA-F]{6}$' }]))
    }, Homebrew.classification(currentRoom || {}));
  }

  // Default: Indoor temple (safe for side chambers/unvisited)
  const base = {
    indoor: true,
    size: 16, // Small for sides
    biome: "temple",
    features: ["pillars"], // Minimal
    skyTop: "#FFDD88",
    skyBot: "#AA4400",
    floorColor: "#442200",
    wallColor: "#8B4513"
  };

  if (!isSideChamber) {
    if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) {
      const C = require('./generationContracts');
      return require('./holodekRoomWork').request($, 'room-classification', {
        indoor: Boolean, size: { type: Number, enum: [16, 32, 48, 64] }, biome: C.text(40),
        features: { type: [C.text(40)], minItems: 1, maxItems: 3 },
        ...Object.fromEntries(['skyTop', 'skyBot', 'floorColor', 'wallColor'].map(key => [key, { ...C.text(7), pattern: '^#[0-9a-fA-F]{6}$' }]))
      }, 'Classify one new underworld location, physical attributes only, no narrative or events. Existing physical hints (data): ' + JSON.stringify(currentRoom?.classification || base));
    }
    // LLM-generate for outdoor/exploration
    $.model = "gpt-4o-mini";
    $.temperature = 0.7;
    await $.user`Generate a brief room classification for a new underworld room. Respond ONLY with valid JSON object, no extra text: {"indoor": true or false, "size": number between 16-64, "biome": string like 'wasteland', "features": array of 1-3 strings like ["pillars"], "skyTop": hex like '#FFDD88', "skyBot": hex like '#AA4400', "floorColor": hex like '#442200', "wallColor": hex like '#8B4513'}. Base on wasteland/temple theme.`;

    // Plain assistant call, no schema/parameters
    try {
      const response = await $.assistant.generation({ maxTokens: 80 });
      const content = (response && response.content) ? response.content : '';

      // Extract JSON (trim any leading/trailing text if needed)
      const jsonMatch = content.match(/\{[\s\S]*\}/); // Grab first {} block
      const jsonStr = jsonMatch ? jsonMatch[0] : content;
      const parsed = JSON.parse(jsonStr);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // Sanitize: Ensure required fields, fallback to base
        const safe = {
          indoor: typeof parsed.indoor === 'boolean' ? parsed.indoor : base.indoor,
          size: (Number.isInteger(parsed.size) && parsed.size >= 16 && parsed.size <= 64) ? parsed.size : base.size,
          biome: typeof parsed.biome === 'string' ? parsed.biome : base.biome,
          features: Array.isArray(parsed.features) && parsed.features.length >= 1 && parsed.features.length <= 3
            ? parsed.features.filter(f => typeof f === 'string')
            : base.features,
          skyTop: typeof parsed.skyTop === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.skyTop) ? parsed.skyTop : base.skyTop,
          skyBot: typeof parsed.skyBot === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.skyBot) ? parsed.skyBot : base.skyBot,
          floorColor: typeof parsed.floorColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.floorColor) ? parsed.floorColor : base.floorColor,
          wallColor: typeof parsed.wallColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(parsed.wallColor) ? parsed.wallColor : base.wallColor
        };
        return safe;
      }
    } catch (err) {
      console.warn('LLM response parse failed in generateDefaultClassification:', err);
    }
  }

  return base;
}

// Ensure every room in DB has classification (call after updates)
function ensureAllRoomsClassified(db, currentRoomKey = null) {
  for (const [key, room] of Object.entries(db)) {
    if (!room.classification) {
      // Async? For sync, use default; else await generateDefaultClassification(null, room)
      room.classification = {
        indoor: true, // Default safe
        size: 16,
        biome: "temple",
        features: [],
        skyTop: "#FFDD88",
        skyBot: "#AA4400",
        floorColor: "#442200",
        wallColor: "#8B4513"
      };
      room.indoor = room.classification.indoor;
      room.isIndoor = room.indoor;
      room.isOutdoor = !room.indoor;
    }
  }
  // Persist
  sharedState.setRoomNameDatabase(JSON.stringify(db));
  return db;
}

// Helper function to generate a key with properties and a unique name
async function generateKey($, coordinates, direction) {
  $.model = "gpt-4.1-mini";
  $.temperature = 1.0;
  await $.user`Provide the name and modifiers for a key for a locked door at coordinates ${coordinatesToString(coordinates)} in the direction "${direction}". Respond with ONLY the JSON object in the format: {"name": "Key Name", "type": "key", "attack_modifier": W, "damage_modifier": X, "ac": Y, "magic": Z} where "Key Name" is a simple, unique name (e.g., "Skeleton Key", "Iron Key") and W, X, Y, Z are numbers 0, 1, 2, or 3. Do not include any other text, explanations, or comments before or after the JSON.`;
  const parameters = { name: { type: String }, type: { type: String, enum: ['key'] },
    ...Object.fromEntries(['attack_modifier', 'damage_modifier', 'ac', 'magic'].map(key => [key, { type: Number, enum: [0, 1, 2, 3] }])) };
  let keyResult;
  try {
    keyResult = typeof StoryPrompts !== 'undefined' && (StoryPrompts.isHolodek1() || StoryPrompts.isLocalPlay?.()) ? await require('./holodekAdjudication').json($,
      'ordinary-key', { ...parameters, name: { type: String, minLength: 1 } }, { coordinates, direction },
      'Name one ordinary key for this engine-locked door, not a reserved quest seal; 1-4 lower-case words.') :
      await $.assistant.generation({ maxTokens: 80, parameters });
  } catch (error) {
    if (!require('./generationPolicy').providerRetry(error)) throw error;
    require('./generationDiagnostics').report('ordinary-key', { status: 'fallback', reason: error });
  }
  console.log(`Key result (raw): ${JSON.stringify(keyResult)}`);
  const keyData = keyResult?.result || {};
  let keyName = (keyData.name || `Key for ${direction} at ${coordinatesToString(coordinates)}`).toLowerCase();
  let keyDatabase = {};
  try { keyDatabase = JSON.parse(sharedState.getRoomNameDatabase() || '{}'); } catch {}
  if (isReservedBossKeyName(keyDatabase, keyName)) {
    console.warn('[BossKeyReserved] Ordinary key generation cannot seed the quest seal.');
    keyName = `Key for ${direction} at ${coordinatesToString(coordinates)}`.toLowerCase();
  }
  return {
    name: keyName,
    type: keyData.type || "key",
    properties: {
      attack: keyData.attack_modifier || 0,
      damage: keyData.damage_modifier || 0,
      ac: keyData.ac || 0,
      magic: keyData.magic || 0
    }
  };
}

// Opposite direction map for making reciprocal exits on new rooms
const OPPOSITE = {
  north: "south", south: "north",
  east: "west", west: "east",
  northeast: "southwest", southwest: "northeast",
  northwest: "southeast", southeast: "northwest",
  up: "down", down: "up"
};

// Helper function to place a key in a room (prefer nearby reachable room; unless hostile -> same room).
// If no suitable adjacent room exists, we create a tiny side room and wire open exits.
async function placeKey($, coordinates, lockedDirection, key, roomNameDatabasePlain) {
  const currentRoomKey = coordinatesToString(coordinates);
  let currentRoom = getRoomSafe(roomNameDatabasePlain, currentRoomKey) || { objects: [], exits: {} };

  const directionMap = {
    north: { x: 0, y: 1, z: 0 },
    south: { x: 0, y: -1, z: 0 },
    east: { x: 1, y: 0, z: 0 },
    west: { x: -1, y: 0, z: 0 },
    northeast: { x: 1, y: 1, z: 0 },
    southeast: { x: 1, y: -1, z: 0 },
    northwest: { x: -1, y: 1, z: 0 },
    southwest: { x: -1, y: -1, z: 0 },
    up: { x: 0, y: 0, z: 1 },
    down: { x: 0, y: 0, z: -1 }
  };

  // Room behind the locked exit (avoid placing the key there)
  let lockedTargetKey = null;
  {
    const delta = directionMap[lockedDirection];
    if (delta) {
      const lockedTarget = { x: coordinates.x + delta.x, y: coordinates.y + delta.y, z: coordinates.z + delta.z };
      lockedTargetKey = coordinatesToString(lockedTarget);
    }
  }

  // Hostiles? Keep key in current room (design rule).
  const preferredKeyRoom = require('./keyPlacement').choose(roomNameDatabasePlain, coordinates, lockedDirection,
    { hostile: hasHostileMonsters(currentRoom) });
  const preferCurrentRoom = preferredKeyRoom === currentRoomKey;
  let targetRoomKey = currentRoomKey;

  if (!preferCurrentRoom) {
    // 1) try existing adjacent, reachable rooms (not behind the locked exit)
    const candidates = [];
    for (const [dir, offset] of Object.entries(directionMap)) {
      const adj = { x: coordinates.x + offset.x, y: coordinates.y + offset.y, z: coordinates.z + offset.z };
      const adjKey = coordinatesToString(adj);
      if (adjKey === lockedTargetKey) continue;
      const adjRoom = getRoomSafe(roomNameDatabasePlain, adjKey);
      // Only a real open exit can make an adjacent room reachable.
      const e = currentRoom.exits ? currentRoom.exits[dir] : null;
      const status = String(e?.status || "").toLowerCase();
      const reachable = e && status === "open" && adjKey === preferredKeyRoom;
      if (adjRoom && reachable) candidates.push(adjKey);
    }
    if (candidates.length > 0) {
      targetRoomKey = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      // 2) create a small side chamber in a free adjacent direction (not behind the locked door)
      const freeDir = Object.keys(directionMap).find(dir => {
        if (dir === lockedDirection) return false;
        const offset = directionMap[dir];
        const cand = { x: coordinates.x + offset.x, y: coordinates.y + offset.y, z: coordinates.z + offset.z };
        const candKey = coordinatesToString(cand);
        return candKey !== lockedTargetKey && !getRoomSafe(roomNameDatabasePlain, candKey);
      });
      if (freeDir) {
        const off = directionMap[freeDir];
        const newAdj = { x: coordinates.x + off.x, y: coordinates.y + off.y, z: coordinates.z + off.z };
        targetRoomKey = coordinatesToString(newAdj);
        // NEW: Generate with classification (inherit from current)
        const classification = await generateDefaultClassification($, currentRoom, true /* side chamber */);
        // Make the new side room
        roomNameDatabasePlain[targetRoomKey] = {
          name: "Side Chamber of Hollow Echoes",
          exhaustionLimit: 4,
          attemptedSearches: 0,
          trapTriggered: false,
          exits: {},
          objects: [],
          indoor: classification.indoor,
          classification,
          isIndoor: classification.indoor,
          isOutdoor: !classification.indoor,
          monsters: { inRoom: "None", equippedProperties: "None", state: "None" } // Default
        };
        // Wire up open exits both ways
        currentRoom.exits = currentRoom.exits || {};
        currentRoom.exits[freeDir] = {
          status: "open",
          targetCoordinates: targetRoomKey,
          key: null
        };
        roomNameDatabasePlain[targetRoomKey].exits[OPPOSITE[freeDir]] = {
          status: "open",
          targetCoordinates: currentRoomKey,
          key: null
        };
        // persist currentRoom back (since we mutated it)
        setRoomSafe(roomNameDatabasePlain, currentRoomKey, currentRoom);
      } else {
        // 3) total fallback: keep in current room (no free direction found)
        targetRoomKey = currentRoomKey;
      }
    }
  }

  // Add the key to the chosen room
  let targetRoom = getRoomSafe(roomNameDatabasePlain, targetRoomKey) || {
    name: "Unnamed Room",
    exhaustionLimit: null,
    attemptedSearches: 0,
    trapTriggered: false,
    exits: {},
    objects: []
  };
  targetRoom.objects = targetRoom.objects || [];
  targetRoom.objects.push({
    name: key.name,
    type: key.type,
    properties: key.properties,
    unlocks: { coordinates: coordinatesToString(coordinates), direction: lockedDirection }
  });
  setRoomSafe(roomNameDatabasePlain, targetRoomKey, targetRoom);

  // NEW: Ensure all rooms classified after mutation
  ensureAllRoomsClassified(roomNameDatabasePlain, currentRoomKey);

  // DEV log (server log)
  console.log(`[key] placed "${key.name}" at ${targetRoomKey} to unlock ${coordinatesToString(coordinates)} ${lockedDirection}`);
  return { roomKey: targetRoomKey, keyName: key.name };
}

// Helper function to select a random exit status
async function selectExitStatus($) {
  $.model = "gpt-4.1-mini";
  $.temperature = 1.0;
  await $.user`Choose one of the following exit statuses: locked, blocked, barricaded, sealed. Respond with ONLY the JSON object in the format: {"status": "chosen_status"} where "chosen_status" is one of the options. Do not include any other text, explanations, or comments before or after the JSON.`;
  const statusResult = typeof StoryPrompts !== 'undefined' && (StoryPrompts.isHolodek1() || StoryPrompts.isLocalPlay?.()) ? await require('./holodekAdjudication').json($,
    'exit-status', { status: { type: String, enum: ['locked', 'blocked', 'barricaded', 'sealed'] } }, {},
    'Choose only one initial exit status from the enum. Do not change any existing bound exit.') : await $.assistant.generation({ maxTokens: 50,
    parameters: {
      status: {type: String, enum: ["locked", "blocked", "barricaded", "sealed"]}
    }
  });
  console.log(`Status result (raw): ${JSON.stringify(statusResult)}`);
  const statusData = statusResult.result || {};
  return statusData.status || "locked"; // Default to "locked" if failed
}

// Drop-in replacement for syncKeysOnRoomEntry. Assumes helpers (getRoomSafe, setRoomSafe, ensureAllRoomsClassified) are added elsewhere.
async function syncKeysOnRoomEntry($, coordinates, roomNameDatabasePlain, updatedGameConsole) {
  const coordKey = coordinatesToString(coordinates);
  let currentRoom = getRoomSafe(roomNameDatabasePlain, coordKey) || { objects: [] };
  // Gather room keys that declare an unlock target
  const keys = (currentRoom.objects || []).filter(obj => obj.type === "key" && obj.unlocks);
  if (keys.length > 0) {
    // ========== SYNC EXIT KEYS (NEW) ==========
    // Ensure the room has an exits object we can write into
    currentRoom.exits = currentRoom.exits || {};
    for (const keyObj of keys) {
      const dir = keyObj.unlocks?.direction;
      const target = keyObj.unlocks?.coordinates;
      if (!dir || !target) continue;
      const exit = currentRoom.exits[dir];
      // If this room already has an exit in that direction pointing to the same target room
      if (exit && exit.targetCoordinates === target) {
        // If the exit is sealed/locked but missing the key name, add it now
        if (!exit.key && exit.status !== "open") {
          currentRoom.exits[dir].key = keyObj.name;
        }
      }
    }
    // Persist the updated room and whole map back to shared state
    setRoomSafe(roomNameDatabasePlain, coordKey, currentRoom);
    ensureAllRoomsClassified(roomNameDatabasePlain, coordKey);
    // ==========================================
    // --- your existing UI sync for Objects / Properties ---
    let objectsInRoomMatch = updatedGameConsole.match(/Objects in Room: ([^\n]+)/);
    let objectsInRoom = objectsInRoomMatch && objectsInRoomMatch[1]
      ? objectsInRoomMatch[1].split(',').map(item => item.trim()).filter(item => item && !/^none$/i.test(item))
      : [];
    let objectPropertiesMatch = updatedGameConsole.match(/Objects in Room Properties: ([^\n]+)/);
    let objectPropertiesArray = objectPropertiesMatch && objectPropertiesMatch[1].trim().toLowerCase() !== "none"
      ? objectPropertiesMatch[1].split('}, {').map(obj => `{${obj.replace(/^{|}$/g, '')}}`)
      : [];
    let keysAdded = new Set(); // Track added keys to avoid duplicates
    for (const key of keys) {
      if (!objectsInRoom.includes(key.name) && !keysAdded.has(key.name)) {
        objectsInRoom.push(key.name);
        objectPropertiesArray.push(`{name: "${key.name}", type: "${key.type}", attack_modifier: ${key.properties.attack || 0}, damage_modifier: ${key.properties.damage || 0}, ac: ${key.properties.ac || 0}, magic: ${key.properties.magic || 0}}`);
        keysAdded.add(key.name);
      }
    }
    if (objectsInRoom.length > 0) {
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room: [^\n]+/, `Objects in Room: ${objectsInRoom.join(', ')}`);
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: [^\n]+/, `Objects in Room Properties: ${objectPropertiesArray.join(', ')}`);
    } else {
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room: [^\n]+/, `Objects in Room: None`);
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: [^\n]+/, `Objects in Room Properties: None`);
    }
  }
  return updatedGameConsole;
}

async function syncMonstersOnRoomEntry($, coordinates, roomNameDatabasePlain, updatedGameConsole) {
  const coordKey = coordinatesToString(coordinates);
  const currentRoom = getRoomSafe(roomNameDatabasePlain, coordKey);
  const result = MonsterConsoleSync.syncConsole(updatedGameConsole, currentRoom?.monsters);
  if (currentRoom?.monsters && result.monsters) {
    currentRoom.monsters = result.monsters;
    setRoomSafe(roomNameDatabasePlain, coordKey, currentRoom);
    ensureAllRoomsClassified(roomNameDatabasePlain, coordKey);
  }
  return result.consoleText;
}

// Drop-in replacement for syncObjectsOnRoomEntry. Assumes helpers (getRoomSafe, ensureAllRoomsClassified) are added elsewhere.
// Note: This function doesn't mutate the DB, but we ensure classification for consistency.
async function syncObjectsOnRoomEntry($, coordinates, roomNameDatabasePlain, updatedGameConsole) {
  const coordKey = coordinatesToString(coordinates);
  const room = getRoomSafe(roomNameDatabasePlain, coordKey);
  if (!room) return updatedGameConsole;
  const dbObjs = Array.isArray(room.objects) ? room.objects : [];
  // --- read existing console lines (if present) ---
  const namesMatch = updatedGameConsole.match(/^[ \t]*Objects in Room:[ \t]*([^\r\n]*)/m);
  const propsMatch = updatedGameConsole.match(/^[ \t]*Objects in Room Properties:[ \t]*([^\r\n]*)/m);
  const existingNames = (namesMatch && namesMatch[1] && namesMatch[1].trim().toLowerCase() !== "none")
    ? namesMatch[1].split(",").map(s => s.trim()).filter(s => s && !/^none$/i.test(s))
    : [];
  // Parse props into a map keyed by name -> {type, attack, damage, ac, magic}
  const existingPropsByName = {};
  if (propsMatch && propsMatch[1] && propsMatch[1].trim().toLowerCase() !== "none") {
    // Split objects of the form { ... }, { ... }, ...
    const raw = propsMatch[1];
    const chunks = raw.split(/}\s*,\s*{/g).map((c, i, arr) => {
      if (i === 0 && !c.startsWith("{")) c = "{" + c;
      if (i === arr.length - 1 && !c.endsWith("}")) c = c + "}";
      if (!c.startsWith("{")) c = "{" + c;
      if (!c.endsWith("}")) c = c + "}";
      return c;
    });
    for (const ch of chunks) {
      const nameM = ch.match(/name:\s*"(.*?)"/);
      const typeM = ch.match(/type:\s*"(.*?)"/);
      const atkM = ch.match(/attack_modifier:\s*(-?\d+)/);
      const dmgM = ch.match(/damage_modifier:\s*(-?\d+)/);
      const acM = ch.match(/ac:\s*(-?\d+)/);
      const magM = ch.match(/magic:\s*(-?\d+)/);
      const nm = nameM ? nameM[1] : null;
      if (!nm) continue;
      existingPropsByName[nm] = {
        type: typeM ? typeM[1] : "other",
        attack: atkM ? Number(atkM[1]) : 0,
        damage: dmgM ? Number(dmgM[1]) : 0,
        ac: acM ? Number(acM[1]) : 0,
        magic: magM ? Number(magM[1]) : 0
      };
    }
  }
  // --- union of names (console + DB) ---
  const dbNames = dbObjs.map(o => o?.name).filter(Boolean);
  // Actively exclude any names that are currently in the player's Inventory (they were taken/equipped).
  // This prevents "respawning" of equipped items in the Objects in Room list due to sticky
  // union from previous console lines. The 45s auto ticks skip this sync entirely (see guard
  // in seedAndManageQuest and main flow), so they no longer affect objects state.
  const invLine = (updatedGameConsole.match(/^Inventory:\s*(.*)$/mi)?.[1] || '').trim();
  const invLower = new Set(
    invLine && !/^none$/i.test(invLine)
      ? invLine.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
      : []
  );
  const allNames = [...new Set([...existingNames, ...dbNames])].filter(nm => !invLower.has(String(nm).toLowerCase()));
  // --- build props preferring DB, fallback console, else zeros ---
  const propsList = allNames.map(nm => {
    const dbObj = dbObjs.find(o => (o?.name === nm));
    const type = dbObj?.type ?? existingPropsByName[nm]?.type ?? "other";
    const p = dbObj?.properties ?? existingPropsByName[nm] ?? {};
    const attack = (p.attack ?? 0);
    const damage = (p.damage ?? 0);
    const ac = (p.ac ?? 0);
    const magic = (p.magic ?? 0);
    return `{name: "${nm}", type: "${type}", attack_modifier: ${attack}, damage_modifier: ${damage}, ac: ${ac}, magic: ${magic}}`;
  });
  // --- write back (non-destructive: we rebuild the two lines only) ---
  const objectsLine = `Objects in Room: ${allNames.length ? allNames.join(', ') : 'None'}`;
  const propsLine = `Objects in Room Properties: ${propsList.length ? propsList.join(', ') : 'None'}`;
  if (/^[ \t]*Objects in Room:[^\r\n]*/m.test(updatedGameConsole)) {
    updatedGameConsole = updatedGameConsole.replace(/^[ \t]*Objects in Room:[^\r\n]*/m, () => objectsLine);
  } else {
    updatedGameConsole = (updatedGameConsole + '\n' + objectsLine).trim();
  }
  if (/^[ \t]*Objects in Room Properties:[^\r\n]*/m.test(updatedGameConsole)) {
    updatedGameConsole = updatedGameConsole.replace(/^[ \t]*Objects in Room Properties:[^\r\n]*/m, () => propsLine);
  } else {
    updatedGameConsole = (updatedGameConsole + '\n' + propsLine).trim();
  }

  // NEW: Ensure classification for this room (even if no mutation, for consistency)
  ensureAllRoomsClassified(roomNameDatabasePlain, coordKey);

  return updatedGameConsole;
}


function hasHostileMonsters(room) {
  if (!room) return false;

  // Common shapes we’ve seen in your data
  const stateFields = [
    room.monstersState,
    room.monsters_state,
    room.stateOfMonsters
  ].filter(Boolean).join(" ").toLowerCase();

  if (stateFields.includes("hostile") || stateFields.includes("aggressive") || stateFields.includes("violent")) {
    return true;
  }

  const arr = Array.isArray(room.monsters) ? room.monsters : [];
  for (const m of arr) {
    const s = String(m?.state || m?.attitude || m?.disposition || "").toLowerCase();
    if (["hostile", "aggressive", "violent", "enemy"].includes(s)) return true;
    if (typeof m?.hostility === "number" && m.hostility > 0) return true;
  }
  return false;
}

// Helper function to parse coordinates string to object
function parseCoordinates(coordString) {
  const [x, y, z] = coordString.split(",").map(Number);
  return { x, y, z };
}

// Asynchronous function to handle dice rolls and adjudication
/*async function handleDiceRollsAndAdjudication($) {
    
 await $.assistant`
    You are an outcome adjudicator bot. 
    Take the player's action provided, and convert it into what dice need to be rolled and why and adjudicate the outcome, in the following JSON form:

    [
      {
        rollFor: "${userInput}"// What is the roll for? (string)
        diceFormula: //a dice notation dice formula
        numberRequiredForSuccess: // A number
      },
      ... etc
    ]
  and absolutely nothing else.`;
}*/

// NEW: Function to generate or load room-specific music JSON
async function getOrGenerateRoomMusic($, coords, roomDescription, monstersInRoom) {
  const c   = normalizeCoords(coords);
  const key = coordsKey(c);
  if (typeof process !== 'undefined' && process.env.HOLODEK_REMOTE_ENGINE !== '1') await require('./websiteRoomPipeline')?.wait?.(sharedState, key, 'music');

  try {
    // Cache first
    let musicJson = sharedState.getRoomMusic(c);
    if (!musicJson) {
      // Generate fresh if missing
      const generated = await generateSidArrangement($, roomDescription, monstersInRoom, key);
      if (!generated) throw new Error('generateSidArrangement returned empty/undefined');

      sharedState.setRoomMusic(c, generated);
      musicJson = generated;
      console.log(`Generated and stored music for room ${key}`);
    } else {
      console.log(`Loaded existing music for room ${key}`);
    }

    const playback = prepareLiveRoomMusic(musicJson, key);
    console.log(`Room music prepared for ${key} via ${playback.renderer}`);

    return { musicJson, playback, isNew: !sharedState.getRoomMusicWasHit, key, coords: c };
  } catch (err) {
    console.error(`getOrGenerateRoomMusic failed for ${key}:`, err);
    throw err;
  }
}

function coordsKey(c){ return `${c?.x??0},${c?.y??0},${c?.z??0}`; }

// --- DROP-IN REPLACEMENT ---
// Strict, enum-only LLM composition with sections (intro/development/cadence).
// Forces the model to choose EVERY event (no defaults), and we reject if invalid.
// Expects retort-js `$` runner. Returns a JSON arrangement your renderer accepts
// (using patternSections that your renderer already flattens).

// --- DROP-IN REPLACEMENT: generateSidArrangement with a tiny compiler step ---
// Requires retort-js `$` runner. Produces enum-only patternSections (intro/dev/cadence).

// ---------- tiny helper ----------
function hashSeed(str) {
  let h = 0x811c9dc5 >>> 0; // FNV-1a 32-bit
  for (let i=0;i<str.length;i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return (h>>>0).toString(16).padStart(8,'0');
}
function seedFrom(source) {
  const s = (typeof source === 'string') ? source : JSON.stringify(source ?? {});
  return hashSeed(s);
}

// === DROP-IN REPLACEMENT ===
// Strict, incremental composer that forces the LLM to choose EVERY enum,
// validates at each micro-step, and compiles to key/scale.
// Place in retort/retortWithUserInput.js (replace your current generateSidArrangement).

// === DROP-IN generateSidArrangement (enum-only, section-by-section, no code fallback) ===
// ---------- DROP-IN: generateSidArrangement (no $.tool schemas) ----------
// DROP-IN REPLACEMENT
// retortWithUserInput.js (or wherever you define this)
// DROP-IN REPLACEMENT
// retortWithUserInput.js (or wherever you define this)
// === SID composer v2 (music-theory arranger; see CHANGES-SID.txt) ===
// The LLM reads the room and writes a compact MUSICAL PLAN + a one-bar motif;
// retort/sidMusicTheory.js turns it into chord-aware lead / bass / arpeggio voices in the
// same arrangement JSON the SID renderer always used. Old note-by-note composer kept below
// as generateSidArrangementLegacy.
const SidMusicTheory = require('./sidMusicTheory.js');
const RoomMusicComposer = require('./roomMusicComposer');

// SFX pass: ambient loop layers shipped in assets/sfx/amb_<tag>.ogg (see assets/sfx.js).
const SID_AMBIENCE_TAGS = ['wind', 'sandstorm', 'drips', 'fire', 'howls', 'chant', 'rumble', 'water'];
function normalizeSidAmbience(list, text) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const tag = String((x && x.tag) || x || '').toLowerCase().trim();
    if (SID_AMBIENCE_TAGS.includes(tag) && !out.some(o => o.tag === tag)) out.push({ tag, level: Math.max(0.2, Math.min(1, Number(x && x.level) || 0.6)) });
  }
  if (out.length) return out.slice(0, 3);
  const t = String(text || '').toLowerCase(), add = (tag, level) => { if (!out.some(o => o.tag === tag)) out.push({ tag, level }); };
  if (/sandstorm|sand|dust|desert|wasteland|tartarus/.test(t)) add('sandstorm', 0.6);
  if (/wind|gust|mountain|cliff|peak/.test(t)) add('wind', 0.6);
  if (/torch|fire|flame|brazier|hearth|forge|lava|ember/.test(t)) add('fire', 0.6);
  if (/chant|choir|prayer|temple|shrine|altar|ritual/.test(t)) add('chant', 0.5);
  if (/drip|cave|cavern|damp|grotto|sewer/.test(t)) add('drips', 0.7);
  if (/river|stream|water|fountain|lake|styx/.test(t)) add('water', 0.6);
  if (/wolf|hound|howl|beast|forest|undead|banshee/.test(t)) add('howls', 0.5);
  if (/rumble|deep|abyss|chasm|throne|hades|crypt|tomb/.test(t)) add('rumble', 0.55);
  if (!out.length) add('rumble', 0.4), add('drips', 0.4);
  return out.slice(0, 3);
}

async function generateSidArrangement($, roomDescriptionOrToken, monstersOrContext = {}, roomKey = '') {
  return RoomMusicComposer.generate($, sharedState, roomDescriptionOrToken, monstersOrContext, roomKey);
}

// Kept for explicit comparison only. New rooms never silently fall back to v2.
async function generateSidArrangementV2($, roomDescriptionOrToken, monstersOrContext = {}, roomKey = '') {
  // Callers pass ($, roomDescription, monstersInRoom, key); older code passed ($, token, {roomDescription}).
  const ctxObj = (monstersOrContext && !Array.isArray(monstersOrContext) && typeof monstersOrContext === 'object') ? monstersOrContext : {};
  const description = String(ctxObj.roomDescription || (typeof roomDescriptionOrToken === 'string' ? roomDescriptionOrToken : JSON.stringify(roomDescriptionOrToken || '')) || '').slice(0, 2500);
  const monsters = Array.isArray(monstersOrContext) ? monstersOrContext : (ctxObj.monstersInRoom || []);
  const monsterText = (Array.isArray(monsters) ? monsters : []).map(m => (m && (m.name || m.type || m.Name)) || (typeof m === 'string' ? m : '')).filter(Boolean).slice(0, 8).join(', ');
  const seedStr = `${roomKey}|${description}|${monsterText}`;
  const spec = SidMusicTheory.planPromptSpec();
  const guessMood = SidMusicTheory.detectMood(`${description} ${monsterText}`);

  $.system(`You are a Commodore 64 SID composer of tightly structured, melodic 8-bit scores: contrapuntal baroque, modal medieval, syncopated groove and slow-building arpeggiated minor metal.
You score rooms of "Children of the Grave", a dark-fantasy RPG. STORY: the player is Mortacia, the fallen goddess of death.
She has lost the Sepulchra (her artifact of power), the undead rise because of Dantuea, and Hades has fallen to Arithus.
She begins in Tartarus, an underworld wasteland with a yellowish sky, vast mountains and hellish sandstorms, and must
reclaim the Sepulchra and her throne in Hades so she can judge the dead again. The music serves this arc: loss, exile,
dread, dogged reclamation, and a regal but wounded majesty that grows nearer the throne.
A recurring MORTACIA / SEPULCHRA LEITMOTIF exists (tonic, rising fifth, a minor-sixth sigh, falling back home). Choose
"leitmotif": "main" in rooms tied to Mortacia, the Sepulchra, Hades or its throne; "quote" in key underworld,
sacred or story rooms; "vary" for a distant echo; "none" for ordinary rooms, taverns and nature.
Dark-fantasy film-score lessons: modal writing (Dorian, Aeolian, Phrygian),
leitmotifs tied to characters and places, bold intervals (rising 4ths and 5ths, minor 6ths), ostinatos and pedal tones,
martial rhythms, chant-like melodies in long notes over a moving bass, Picardy thirds (a minor piece ending on a major
chord, for hope or holiness), call and answer.
SID lessons: a solemn harmonic-minor lament style (about 100 BPM; the lead opens with a broken minor
triad and leaps by octaves; the bass descends stepwise like a lament) and a stately harmonic-minor style (a tempo of
about 76 BPM, neighbour-note ornaments in the lead, 4th and 5th leaps, a root/fourth bass ostinato): singable heroic
melody, minor-mode gravitas, a driving bass, fast chord arpeggios.
You think like a composer: mood -> mode -> harmony -> a memorable one-bar motif.
Music-theory guidance:
- Modes and moods: Aeolian/minor = epic, sorrowful; Dorian = noble, mystical, Celtic; Phrygian = dread, crypts, the alien; Lydian = wonder, magic, the divine; Mixolydian = folk, march, taverns; Major = triumph, royalty, cheer.
- Tempo: 96-104 solemn/sacred/sorrowful, 112-128 exploration, 136-144 battle, chases and jigs.
- A great SID motif is short (4-8 notes), rhythmically distinctive (mix of eighths and quarters, maybe a sixteenth pickup), mostly stepwise with ONE expressive leap, and singable. It will be repeated, sequenced and inverted, so make it simple and strong.
- Bass drives the track (octave pumps or galloping roots for action, pedals for dread/sacred, walking lines for taverns). Arpeggios fake the chords (fast broken triads).
Return only strict JSON. Never include commentary.`);

  $.user(`ROOM DESCRIPTION:
${description || '(none)'}
${monsterText ? `CREATURES PRESENT: ${monsterText}` : ''}
(Bass styles: lament = stepwise descending line, ostinato_fourth = root/fourth ostinato, pedal = drone, gallop = martial.)
(Keyword mood hint: ${guessMood}. Room id: ${roomKey}. Make this room's theme distinct from other rooms: choose the key, mode and motif to fit THIS description.)

Write a musical plan as JSON with exactly these fields:
{
 "title": "<evocative title, max 30 chars>",
 "mood": one of ${JSON.stringify(spec.moods)},
 "key": one of ${JSON.stringify(spec.keys)},
 "scale": one of ${JSON.stringify(spec.scales)},
 "bpm": one of ${JSON.stringify(spec.bpm)} (AVOID defaulting to 104; pick what this room's pulse really is: 96 solemn, 112-120 wandering, 128-144 urgent),
 "progression": one of ${JSON.stringify(spec.progressions)} (must list your scale in its modes),
 "leadPatch": one of ${JSON.stringify(spec.leadPatches)},
 "bassPatch": one of ${JSON.stringify(spec.bassPatches)},
 "arpPatch": one of ${JSON.stringify(spec.arpPatches)},
 "bassStyle": one of ${JSON.stringify(spec.bassStyles)},
 "arpStyle": one of ${JSON.stringify(spec.arpStyles)},
 "leitmotif": one of ${JSON.stringify(spec.leitmotif)},
 "picardy": true or false (end the middle cadence on a major tonic chord, for hope or holiness in minor rooms),
 "frameArp": true or false (classic fast 50Hz chord arpeggios plus snare hits in battles, versus slower broken chords),
 "motifRhythm": array of note durations filling ONE 4/4 bar exactly, using 16 (sixteenth=1 unit), 8 (eighth=2 units), 4 (quarter=4 units); units must total 16, 5-8 notes, at least two different lengths (NOT four plain quarters). Examples: [8,8,4,8,8,4] march, [4,8,8,4,4] hymn, [8,16,16,8,8,4,4] skipping, [8,4,8,4,4] syncopated, [16,16,8,4,8,8,4] gallop,
 "motifContour": array of the same length: scale-step offsets from the starting note (0 = start, 1 = next scale note up, -1 = down, 4 = up a fifth), mostly steps with ONE leap of 3-5, e.g. [0,4,3,2,1,2] or [0,-1,0,2,4,3,2],
 "themes": an array of 3 more themes for this room's ~10-minute score, one per role "danger", "reflective", "mortacia":
   [{"role":"danger"|"reflective"|"mortacia", "mood": one of the moods, "scale": one of the scales,
     "keyShift": semitones from the room key, -6..7 (e.g. danger +1 or +6 for menace, reflective +3 or +5 for warmth, mortacia 0 or -5),
     "progression", "leadPatch", "bassPatch", "arpPatch", "bassStyle", "arpStyle", "motifRhythm", "motifContour" (same rules as above)}]
   Make each theme a different character: different mode or progression, different motif shape, different instruments.
   Do NOT use the progression dark_cadence (i-iv-i-V) for more than one theme.
 "ambience": 1 to 3 background sound layers for this room, from ${JSON.stringify(SID_AMBIENCE_TAGS)}, as
   [{"tag": "...", "level": 0.2-1.0}] (e.g. a Tartarus wasteland = sandstorm + wind, a crypt = drips + rumble, a temple = chant,
   a forge = fire + rumble, a forest = wind + howls, a river cave = water + drips). Pick what the description really implies.
}`);

  let plan = null, lastErr = '';
  for (let attempt = 0; attempt < 3 && !plan; attempt++) {
    try {
      if (lastErr) $.user(`That was not valid JSON (${lastErr}). Return ONLY the JSON object.`);
      const reply = await $.assistant.generation({ maxTokens: 1200 });
      const raw = String((reply && reply.content) || '').trim();
      const m = raw.match(/\{[\s\S]*\}/);
      plan = JSON.parse(m ? m[0] : raw);
    } catch (e) {
      lastErr = e.message; plan = null;
    }
  }
  if (!plan) console.warn('[sid] LLM plan failed; arranging from description-derived seed + keyword mood');

  // ~10-minute suite: room theme, danger, reflective, Mortacia motif, return (see sidMusicTheory.arrangeSuite)
  const song = SidMusicTheory.arrangeSuite(plan || {}, `${description} ${monsterText}`, seedStr);
  song.ambience = normalizeSidAmbience(plan && plan.ambience, `${description} ${monsterText}`);
  console.log(`[sid] ${roomKey} "${song.title}" ${song.key} ${song.scale} ${song.bpm}bpm ${song.plan.progressionLabel} metrics=${JSON.stringify(song.analysis)}`);
  return song;
}

async function generateSidArrangementLegacy($, variationToken, roomContext = {}) {
  // ---------- CONFIG ----------
  const BPM_ALLOWED      = [96, 104, 112, 120, 128, 136, 144];
  const SCALES_ALLOWED   = ["dorian", "phrygian", "minor"]; // lower-case only
  const KEYS_SHARPS      = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  const NOTES_ALLOWED    = ["REST", ...KEYS_SHARPS];
  const OCTAVES_ALLOWED  = [2,3,4,5];
  const DUR_ALLOWED      = [16,8,4];

  // Mode degrees (semitones above tonic)
  const MODES = {
    dorian:   [0,2,3,5,7,9,10],
    phrygian: [0,1,3,5,7,8,10],
    minor:    [0,2,3,5,7,8,10]
  };

  // Section rules
  const RULES = {
    LEAD: { min8: 6, min4: 2, max16: 8, minRests: 2 },
    BASS: { min8: 8, min4: 2, max16: 6, minRests: 0 },
    ARP:  { min8: 6, min4: 1, max16:10, minRests: 0 }
  };

  // Renderer’s discrete sets (snap to these)
  const RENDER_ALLOWED = {
    PW:     [0,128,256,384,512,640,768,896,1024,1152,1280,1536,1792,2048,2304,2560,2816,3072,3328,3584,3840,3968,4095],
    FILT_C: [128,256,384,512,640,768,896,1024,1280,1536,1792],
    RES:    [0,2,4,6,8,10,12,15],
    FILT_T: ["NONE","LP","BP","HP","LP+BP","HP+BP"]
  };

  // ---------- HELPERS ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function assert(c, m){ if(!c) throw new Error(m); }
  const pitchToSemitone = p => KEYS_SHARPS.indexOf(p);

  function nearestInList(n, arr){
    if (!Array.isArray(arr) || !arr.length) return n;
    let best = arr[0], bestd = Math.abs(n - best);
    for (const a of arr){ const d = Math.abs(n-a); if (d<bestd){ best=a; bestd=d; } }
    return best;
  }

  function allowedNotesFor(key, scale){
    const tonic = KEYS_SHARPS.indexOf(key);
    return MODES[scale].map(d => KEYS_SHARPS[(tonic + d) % 12]);
  }

  function countDurations(steps){
    let c16=0,c8=0,c4=0,rests=0;
    for(const s of steps||[]){
      if (s.duration===16) c16++;
      else if (s.duration===8) c8++;
      else if (s.duration===4) c4++;
      if (s.note==="REST") rests++;
    }
    return { c16,c8,c4,rests };
  }

  function nearestModeNoteName(note, key, scale){
    if (note==="REST") return "REST";
    const allowed = allowedNotesFor(key, scale);
    const n = KEYS_SHARPS.indexOf(note);
    let best = allowed[0], bestDist = 12, bestSigned = 0;
    for (const a of allowed){
      const m = KEYS_SHARPS.indexOf(a);
      let d = m - n; if (d > 6) d -= 12; if (d < -6) d += 12;
      const ad = Math.abs(d);
      if (ad < bestDist || (ad === bestDist && d > bestSigned)) { bestDist = ad; best = a; bestSigned = d; }
    }
    return best;
  }

  function validate16Steps(steps, {role, key, scale, allowChromatic, rules}) {
    const problems = [];
    if (!Array.isArray(steps) || steps.length !== 16) {
      problems.push(`must have EXACTLY 16 steps, got ${Array.isArray(steps)?steps.length:'invalid'}`);
      return { problems, metrics: null, outOfScaleIdxs: [] };
    }
    const allowed = new Set(allowedNotesFor(key, scale));
    let c16=0,c8=0,c4=0,rests=0; const outOfScaleIdxs=[];
    for (let i=0;i<steps.length;i++){
      const s = steps[i];
      if (typeof s!=="object"){ problems.push(`step ${i+1} not an object`); continue; }
      const { note, octave, duration } = s;
      if (!NOTES_ALLOWED.includes(note)) problems.push(`step ${i+1} note invalid: ${note}`);
      if (note!=="REST" && !OCTAVES_ALLOWED.includes(octave)) problems.push(`step ${i+1} octave invalid: ${octave}`);
      if (!DUR_ALLOWED.includes(duration)) problems.push(`step ${i+1} duration invalid: ${duration}`);
      if (duration===16) c16++; else if (duration===8) c8++; else if (duration===4) c4++;
      if (note==="REST") rests++;
      if (note!=="REST" && !allowed.has(note)) outOfScaleIdxs.push(i+1);
    }
    if (c8 < rules.min8)   problems.push(`needs >=${rules.min8} eighths, got ${c8}`);
    if (c4 < rules.min4)   problems.push(`needs >=${rules.min4} quarters, got ${c4}`);
    if (c16 > rules.max16) problems.push(`needs <=${rules.max16} sixteenths, got ${c16}`);
    if (role==="LEAD" && rests < rules.minRests) problems.push(`LEAD needs >=${rules.minRests} RESTs, got ${rests}`);
    if (outOfScaleIdxs.length > allowChromatic) problems.push(`too many out-of-scale tones: ${outOfScaleIdxs.length} (max ${allowChromatic})`);
    return { problems, metrics:{c16,c8,c4,rests}, outOfScaleIdxs };
  }

  function coerce16Steps(steps, { role, key, scale, rules }){
    const allowedSet = new Set(allowedNotesFor(key, scale));
    const norm = Array.isArray(steps) ? steps.map(s=>{
      const note = NOTES_ALLOWED.includes(s?.note) ? s.note : "REST";
      const octave = note==="REST" ? 0 : (OCTAVES_ALLOWED.includes(s?.octave)?s.octave:3);
      const duration = DUR_ALLOWED.includes(s?.duration) ? s.duration : 8;
      return { note, octave, duration };
    }) : [];
    let fixed = norm.slice(0,16); while (fixed.length<16) fixed.push({note:"REST",octave:0,duration:8});

    // Snap out-of-scale to mode
    for (const s of fixed){ if (s.note!=="REST" && !allowedSet.has(s.note)) s.note = nearestModeNoteName(s.note, key, scale); }

    // Rhythm compliance
    let { c16,c8,c4,rests } = countDurations(fixed);
    for (const idx of [3,11,7,15]) { // ensure quarters
      if (c4>=rules.min4) break;
      if (fixed[idx].duration!==4) { fixed[idx].duration=4; c4++; if (fixed[idx].duration===16) c16--; else c8--; }
    }
    ({ c16,c8,c4,rests } = countDurations(fixed));
    for (const idx of [1,5,9,13,0,2,4,6,8,10,12,14]) { // ensure eighths
      if (c8>=rules.min8) break;
      if (fixed[idx].duration===16) { fixed[idx].duration=8; c8++; c16--; }
    }
    ({ c16,c8,c4,rests } = countDurations(fixed));
    for (const idx of [2,6,10,14,0,1,3,4,5,7,8,9,11,12,13,15]) { // max sixteenths
      if (c16<=rules.max16) break;
      if (fixed[idx].duration===16) { fixed[idx].duration=8; c16--; c8++; }
    }
    // LEAD rest requirement (already okay for BASS/ARP)
    if (role==="LEAD" && rests < RULES.LEAD.minRests){
      for (const idx of [4,12,8,0,6,14]){
        if (rests>=RULES.LEAD.minRests) break;
        if (fixed[idx].note!=="REST"){ fixed[idx]={note:"REST",octave:0,duration:8}; rests++; }
      }
    }
    // Final snap
    for (const s of fixed){ if (s.note!=="REST" && !allowedSet.has(s.note)) s.note = nearestModeNoteName(s.note, key, scale); }
    return fixed;
  }

  async function askJsonStrict(prompt, {maxRetries=4, fixLabel="FIX:"}={}){
    let lastErr="";
    for (let attempt=0; attempt<=maxRetries; attempt++){
      $.user(prompt + (lastErr ? `\n${fixLabel}\n${lastErr}\nReturn ONLY JSON.` : "\nReturn ONLY JSON."));
      const reply = await $.assistant.generation({ maxTokens: 120 });
      const raw = (reply && reply.content || "").trim();
      const jsonStr = (()=>{ // allow fenced JSON fallback
        try {
          if (raw.startsWith("{") || raw.startsWith("[")) return raw;
          const m = raw.match(/(\{[\s\S]*\}|\[[\s\S]*\])/); return m?m[1]:raw;
        } catch { return raw; }
      })();
      try { return JSON.parse(jsonStr); }
      catch(e){ lastErr = `Respond with valid JSON only. Error: ${e.message}`; await sleep(60); }
    }
    throw new Error("Failed to get valid JSON after retries");
  }

  // ---------- HEADER (with casing guard) ----------
  $.system(`You are a medieval/renaissance-leaning SID composer for a Tartarus-afterlife game.
Return only strict JSON when asked. Never include commentary.`);

  const header = await askJsonStrict(
    [
      `Choose header for a solemn/heroic Tartarus-afterlife 4/4 loop (variation token ${variationToken}).`,
      `- Use darker modes (dorian/phrygian/minor) when appropriate.`,
      `- BPM must be one of: ${BPM_ALLOWED.join(", ")}.`,
      `- IMPORTANT: "scale" must be one of these strings in LOWERCASE exactly: ${SCALES_ALLOWED.join(", ")}.`,
      `Return ONLY JSON as {"bpm":<int>,"key":"<sharp-key>","scale":"<mode>"}.`
    ].join("\n")
  );

  let bpm   = header?.bpm;
  let key   = (header?.key||"").toUpperCase();
  let scale = (header?.scale||"").toLowerCase();

  if (!SCALES_ALLOWED.includes(scale)) scale = "phrygian"; // safe default
  if (!BPM_ALLOWED.includes(bpm))      bpm   = 112;
  if (!KEYS_SHARPS.includes(key))      key   = "D#";

  // ---------- STYLE PRESETS (classic C64-ish) ----------
  // We avoid NOISE entirely. Pulse for musicality, Tri for glassy arps.
  const STYLE_BANK = {
    // brooding / dungeon (stately minor)
    "dungeon_pulse": {
      LEAD: { waveform:"PULSE", PW:2048, AD:[0,9], SR:[10,3], FILT:{type:"LP+BP", cut:1024, res:6} },
      BASS: { waveform:"PULSE", PW:1536, AD:[0,9], SR:[8,2],  FILT:{type:"LP",   cut:896,  res:4} },
      ARP:  { waveform:"TRI",   PW:0,    AD:[0,6], SR:[4,3],  FILT:{type:"BP",   cut:1024, res:6} }
    },
    // action / comic (syncopated groove)
    "heroic_driver": {
      LEAD: { waveform:"PULSE", PW:2304, AD:[1,8], SR:[10,3], FILT:{type:"LP+BP", cut:1280, res:8} },
      BASS: { waveform:"PULSE", PW:1280, AD:[0,9], SR:[7,2],  FILT:{type:"LP",    cut:1024, res:6} },
      ARP:  { waveform:"PULSE", PW:1792, AD:[0,5], SR:[3,3],  FILT:{type:"NONE",  cut:512,  res:0} }
    },
    // epic fantasy (epic minor)
    "epic_minor": {
      LEAD: { waveform:"PULSE", PW:2048, AD:[0,9], SR:[11,2], FILT:{type:"LP+BP", cut:1024, res:6} },
      BASS: { waveform:"TRI",   PW:0,    AD:[0,8], SR:[6,2],  FILT:{type:"LP",    cut:768,  res:4} },
      ARP:  { waveform:"TRI",   PW:0,    AD:[0,6], SR:[4,3],  FILT:{type:"BP",    cut:896,  res:6} }
    }
  };

  // pick a preset based on scale
  const presetKey = (scale==="phrygian") ? "dungeon_pulse" : (scale==="minor" ? "epic_minor" : "heroic_driver");
  const PRESET = STYLE_BANK[presetKey];

  // Snap to renderer’s discrete values
  function snapF(p){
    const o = { ...p };
    o.PW = nearestInList(o.PW, RENDER_ALLOWED.PW);
    o.FILT = {
      type: (RENDER_ALLOWED.FILT_T.includes(p.FILT.type) ? p.FILT.type : "LP"),
      cut: nearestInList(p.FILT.cut, RENDER_ALLOWED.FILT_C),
      res: nearestInList(p.FILT.res, RENDER_ALLOWED.RES)
    };
    return o;
  }
  const leadSynth = snapF(PRESET.LEAD);
  const bassSynth = snapF(PRESET.BASS);
  const arpSynth  = snapF(PRESET.ARP);

  // ---------- PITCH HELPERS ----------
  const MODE_NOTES = allowedNotesFor(key, scale);
  const tonic = MODE_NOTES[0];
  function fifthOf(note){
    // move 7 semitones in 12-TET and snap into mode set
    const from = KEYS_SHARPS.indexOf(note);
    const target = KEYS_SHARPS[(from+7)%12];
    return nearestModeNoteName(target, key, scale);
  }
  const fifth = fifthOf(tonic);
  const b7 = MODE_NOTES.includes("A#") ? "A#" : nearestModeNoteName("A#", key, scale);

  // ---------- PROCEDURAL BASS (pedal + 5ths, classic C64) ----------
  function makeBassBar(root, oct=2, variant=0){
    // 16 steps, ≥2 quarters at 4 and 12, mostly 8ths, few 16ths
    const p = [];
    const R = root, F = fifthOf(root);
    function N(note, duration){ p.push({note, octave:oct, duration}); }
    if (variant===0){
      // bar: R(8), R(16), F(16), R(8) | R(8), F(8), R(8), R(8)
      N(R,8); N(R,16); N(F,16); N(R,4);  // quarter on step 4
      N(R,8); N(F,8); N(R,8); N(R,8);
      // second half mirror with cadence push
      N(R,8); N(R,16); N(F,16); N(R,4);  // quarter on step 12
      N(R,8); N(F,8); N(R,8); N(R,8);
    } else {
      // bar: R pedal with lift to b7 then back to R
      N(R,8); N(R,16); N(R,16); N(R,4);
      N(F,8); N(R,8);  N(b7,8); N(R,8);
      N(R,8); N(R,16); N(F,16); N(R,4);
      N(R,8); N(F,8);  N(R,8);  N(R,8);
    }
    return p.slice(0,16);
  }

  function makeBassSection(section){
    const v = (section==="development") ? 1 : 0;
    const o = (section==="cadence") ? 2 : 2;
    return makeBassBar(tonic, o, v);
  }

  // ---------- PROCEDURAL ARP (broken-mode tones) ----------
  // pattern family: [R, m3/2, 5, R], move between inversions across bars
  function pickChordDegrees(scale){
    // triad degrees: 1, (b3 or 3), 5 in-mode
    const tri = [0, (scale==="dorian"?3:(scale==="phrygian"?3:3)), 7];
    return tri;
  }
  function degreeToNote(deg){
    const semis = MODES[scale][deg % MODES[scale].length];
    const name = KEYS_SHARPS[(KEYS_SHARPS.indexOf(key)+semis)%12];
    return nearestModeNoteName(name, key, scale);
  }

  function makeArpBar(oct=3, inversion=0){
    const tri = pickChordDegrees(scale).map((_,i)=>degreeToNote(i===1?1: (i===2?4:0))); // rough mapping into mode
    const R = nearestModeNoteName(tonic, key, scale);
    const M = tri[1], F = fifth;
    const seq = inversion===0
      ? [R,M,F,R,  R,F,M,R,  R,M,F,R,  R,F,M,R]
      : [M,F,R,M,  M,R,F,M,  M,F,R,M,  M,R,F,M];
    const out=[];
    // Rhythm: mostly 8ths, a few 16th pickups, ≥1 quarter at 4
    for (let i=0;i<16;i++){
      let dur = 8;
      if (i===3 || i===11) dur = 4;
      else if (i===1 || i===9 || i===13) dur = 16;
      out.push({ note: seq[i%seq.length], octave: oct, duration: dur });
    }
    return out;
  }

  function makeArpSection(section){
    if (section==="intro")       return makeArpBar(3,0);
    if (section==="development") return makeArpBar(3,1);
    return makeArpBar(3,0); // cadence resolves on root pattern
  }

  // ---------- LLM LEAD (validated/coerced) ----------
  async function composeLeadSection(sectionName){
    const r = RULES.LEAD;
    const allowed = allowedNotesFor(key, scale);
    const anchors = [
      "Ensure at least two quarter notes: set steps 4 and 12 to duration 4 (quarter) unless you already have ≥2 quarters.",
      "Ensure at least five eighths: prefer duration 8 on steps 2, 6, 10, 14 as needed.",
      "If you exceed the max sixteenths, convert some duration 16 to 8 starting from steps 3, 7, 11, 15.",
      'Ensure ≥2 RESTs: if needed set steps 5 and 13 to {"note":"REST","octave":0,"duration":8}.'
    ];
    let tries=0,lastIssues="";
    while(tries++<4){
      const prompt = [
        `Compose the ${sectionName} for LEAD in ${key} ${scale}, 4/4 sixteenth grid (variation ${variationToken}).`,
        `- EXACTLY 16 steps, each {note,octave,duration}, where note∈REST,${KEYS_SHARPS.join(",")}; octave∈${OCTAVES_ALLOWED.join(",")}; duration∈{${DUR_ALLOWED.join(",")}}.`,
        `- Represent rests ONLY as {note:"REST", octave:any, duration:...}. DO NOT use {"rest":true}.`,
        `- Style: medieval/renaissance; Tartarus-afterlife mood. Allowed notes for ${key} ${scale}: [${allowed.join(", ")}]. Use only these; no chromatic neighbors.`,
        `- LEAD: singable contour, sighing gestures, ≥${r.minRests} RESTs, cadence tendency at the end.`,
        `- Rhythm mix: >=${r.min8} eighths, >=${r.min4} quarters, <=${r.max16} sixteenths, and >=${r.minRests} RESTs.`,
        `- Compliance anchors: ${anchors.join(" ")}`,
        (roomContext && roomContext.roomDescription) ? `Context: ${roomContext.roomDescription}` : "",
        lastIssues ? `FIX: ${lastIssues}` : "",
        `Return ONLY JSON as {"${sectionName}":[{note,octave,duration} x16]}.`
      ].filter(Boolean).join("\n");

      const obj   = await askJsonStrict(prompt);
      const steps = obj?.[sectionName];

      const check = validate16Steps(steps, { role:"LEAD", key, scale, allowChromatic:0, rules:r });
      if (check.problems.length===0) return steps;

      const coerced = coerce16Steps(steps, { role:"LEAD", key, scale, rules:r });
      const re      = validate16Steps(coerced, { role:"LEAD", key, scale, allowChromatic:0, rules:r });
      if (re.problems.length===0){ console.log(`[auto-fix] LEAD ${sectionName} coerced to valid 16 steps.`); return coerced; }

      // targeted fix message
      const fix=[];
      for (const p of check.problems){
        if (/needs >=\d+ quarters/.test(p)) fix.push("Set steps 4 and 12 to duration 4.");
        else if (/needs >=\d+ eighths/.test(p)) fix.push("Ensure steps 2, 6, 10, 14 are duration 8 until count is met.");
        else if (/needs <=\d+ sixteenths/.test(p)) fix.push("Convert duration 16 at steps 3,7,11,15 to 8.");
        else if (/LEAD needs >=\d+ RESTs/.test(p)) fix.push('Set steps 5 and 13 to REST (duration 8).');
      }
      lastIssues = fix.join(" ");
    }
    throw new Error(`failed LEAD ${sectionName} after retries`);
  }

  // ---------- BUILD SECTIONS ----------
  const leadIntro = await composeLeadSection("intro");
  const leadDev   = await composeLeadSection("development");
  const leadCad   = await composeLeadSection("cadence");

  const bassIntro = makeBassSection("intro");
  const bassDev   = makeBassSection("development");
  const bassCad   = makeBassSection("cadence");

  const arpIntro  = makeArpSection("intro");
  const arpDev    = makeArpSection("development");
  const arpCad    = makeArpSection("cadence");

  // ---------- VOICES (no NOISE) ----------
  function packVoice(role, synth, sections){
    return {
      role,
      waveform: synth.waveform, // "PULSE" or "TRI"
      adsr: { attack: synth.AD[0], decay: synth.AD[1], sustain: synth.SR[0], release: synth.SR[1] },
      pulseWidth: synth.PW,
      filter: { type: synth.FILT.type, cutoff: synth.FILT.cut, resonance: synth.FILT.res },
      patternSections: sections
    };
  }

  const voices = [
    packVoice("LEAD", leadSynth, { intro: leadIntro, development: leadDev, cadence: leadCad }),
    packVoice("BASS", bassSynth, { intro: bassIntro, development: bassDev, cadence: bassCad }),
    packVoice("ARP_OR_DRUMS", arpSynth, { intro: arpIntro, development: arpDev, cadence: arpCad })
  ];

  // ---------- FINAL SANITY ----------
  assert(BPM_ALLOWED.includes(bpm), "bpm missing/invalid");
  assert(KEYS_SHARPS.includes(key), "key missing/invalid");
  assert(SCALES_ALLOWED.includes(scale), "scale missing/invalid");
  assert(Array.isArray(voices) && voices.length===3, "voices missing/invalid");

  return { bpm, key, scale, voices };
}


// ---------- END DROP-IN ----------



// Tiny deterministic RNG + helpers (local to this module)
function mulberry32(a){ return function(){ let t=a+=0x6D2B79F5; t=Math.imul(t^t>>>15,t|1); t^=t+Math.imul(t^t>>>7,t|61); return ((t^t>>>14)>>>0)/4294967296; }; }
function pick(rng, arr){ return arr[Math.floor(rng()*arr.length)]; }

// Track previous coords (use sharedState or a local var; init to null first run)
/*let prevCoords = sharedState.getLastCoords ? sharedState.getLastCoords() : { x: 0, y: 0, z: 0 };
const isNewRoom = userInput.toLowerCase().match(/^(n|s|e|w|ne|nw|se|sw|up|down|u|d)/) || 
                  JSON.stringify(currentCoordinates) !== JSON.stringify(prevCoords);

// Update prevCoords for next turn
prevCoords = { ...currentCoordinates }; // Or sharedState.setLastCoords(currentCoordinates);*/

let attackDecision = "";

async function adjudicateAction($, updatedGameConsole) {
    
    let needsUpdate = false;
    
    // Using more cautious approach to parsing and handling undefined
    const roomNameMatch = updatedGameConsole.match(/Room Name: ([^\n]+)/);
    const roomDescriptionMatch = updatedGameConsole.match(/Room Description: ([^\n]+)/);
    const roomExitsMatch = updatedGameConsole.match(/Exits: ([^\n]+)/);

    // Only trim if match is found, otherwise default to empty string
    let roomName = roomNameMatch ? roomNameMatch[1].trim() : '';
    let roomDescription = roomDescriptionMatch ? roomDescriptionMatch[1].trim() : '';
    let roomExits = roomExitsMatch ? roomExitsMatch[1].trim() : '';

    console.log("Parsed roomName:", roomName);
    console.log("Parsed roomDescription:", roomDescription);
    console.log("Parsed roomExits:", roomExits);
    
    let isAssistantMessage = false;
    let currentMessage = '';

    // Function to add the current message to the dialogue appropriately
    const addCurrentMessage = () => {
      if (currentMessage) { // Ensure the message is not empty
        if (isAssistantMessage) {
          $.assistant(currentMessage);
        } else {
          $.user(currentMessage);
        }
        currentMessage = ''; // Reset the current message
      }
    };
    
        
console.log("personalNarrative:", personalNarrative);
    for (let part of dialogueParts) {
      console.log("Processing part:", part); // Debugging log
      // Check if the part starts with user or assistant prompt correctly formatted
      if (part.match(/^\$\.(user|assistant) `\S/)) {
        // If there's an ongoing message, add it before starting a new one
        addCurrentMessage();
        // Determine if it's an assistant's or user's message
        isAssistantMessage = part.startsWith('$.assistant ');
        // Start capturing new message
        currentMessage = part.substring(part.indexOf('`') + 1).replace(/`$/, ''); // Remove leading and trailing backticks if present
      } else {
        // If it's a continuation without starting markers, add directly
        currentMessage += '\n' + part;
      }
    }
    
    addCurrentMessage();
    
    const npcActions = [];
    const monsterActions = [];

    const npcsInParty = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited))/)?.[1]?.trim();
    const monstersInRoom = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|$))/)?.[1]?.trim();

    console.log("NPCs in Party:", npcsInParty);
    console.log("Monsters in Room:", monstersInRoom);

    const extractNames = details => Inhabitants.parseBlocks(details).map(actor => actor.name);
    
    if (monstersInRoom && monstersInRoom.toLowerCase() !== 'none') {
        console.log("Monsters in Room:", monstersInRoom);

        // Parse HP values for all monsters
        const monsterHPRegex = /(?:^|\s)HP:\s*(-?\d+)(?:\s|$)/g; // Matches only standalone HP:
        const monsterHPValues = [];
        let match;

        while ((match = monsterHPRegex.exec(monstersInRoom)) !== null) {
            monsterHPValues.push(parseInt(match[1], 10)); // Collect HP as integers
        }

        console.log("Monster HP values:", monsterHPValues);

        // Check if all monsters have HP <= 0
        const allMonstersDefeated = monsterHPValues.every(hp => hp <= 0);

        if (allMonstersDefeated) {
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;
            $.user`All monsters in the room "${roomName}" have been defeated. The room is now clear. Store this information in memory and await the next prompt.`;

            return;
        }
    }
    
    // Handle Monsters in Room
    if (monstersInRoom && monstersInRoom.trim().toLowerCase() !== 'none' && monstersInRoom.trim() !== '') {
        const nearbyHostiles = new Set(nearbyHostileNames());
        const monsterNames = extractNames(monstersInRoom).filter(name=>nearbyHostiles.has(name)).slice(0,1);
        for (const monsterName of monsterNames) {
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;
   
            $.user`This is the ${roomName}'s description: "${roomDescription}" Store its contents and await the next prompt.`;
            const monstersState = updatedGameConsole.match(/Monsters State:([\s\S]*?)(?=(Rooms Visited|$))/)?.[1]?.trim();
            
                // Check if the monsters are hostile and decide whether they attack
        if (nearbyHostiles.has(monsterName)) {
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;

            // Ask GPT if the monsters attack
            await $.user`The nearby hostile encounter ${JSON.stringify([...nearbyHostiles])} can perceive the player. Given the player's command, does this local encounter attack? Decide once for this encounter, not for the entire level. Respond ONLY with JSON {"attack_decision":"Attack"} or {"attack_decision":"Doesn't Attack Yet"}.`;

            const attackDecisionResult = typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1() ? await require('./holodekAdjudication').json($,
              'encounter-attack-intent', { attack_decision: { type: String, enum: ['Attack', "Doesn't Attack Yet"] } },
              { userInput, roomName, roomDescription, localHostiles: [...nearbyHostiles] },
              'Decide only whether this already-perceived nearby hostile encounter attacks now. Threats and warnings need not be attacks; do not awaken distant groups.') : await $.assistant.generation({ maxTokens: 40,
                parameters: {
                    attack_decision: {type: String, enum: ["Attack", "Doesn't Attack Yet"]}
                }
            });

            console.log(`Attack decision result (raw): ${JSON.stringify(attackDecisionResult)}`);
            const responseString = attackDecisionResult.content || String(attackDecisionResult.result);
            console.log(`Assistant response (attack decision): ${responseString}`)
        
            const firstBrace = responseString.indexOf('{');
            const lastBrace = responseString.lastIndexOf('}');

            if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
                const jsonString = responseString.substring(firstBrace, lastBrace + 1);
                console.log(`Extracted JSON (attack decision): ${jsonString}`);
                try {
                    const parsed = JSON.parse(jsonString);
                    attackDecision = parsed.attack_decision;
                } catch (error) {
                    console.error(`Failed to parse attack decision JSON: ${jsonString}`, error);
                }
            } else {
                console.error(`No valid JSON object found in response: ${responseString}`);
            }

    //    attackDecision = attackDecisionResult.result.attack_decision.trim();

            if (attackDecision === "Attack") {
                console.log("Monsters decided to attack!");
                // If the monsters attack, handle the combat round
               // await handleCombatRound($, userInput, combatMode);

                // Stop further actions since combat has occurred
                return "The monsters attack the player, initiating combat!";
            } else {
            console.log("Monsters decided not to attack yet.");
            // If monsters don't attack, proceed to generate potential actions as usual
        }
    }
        }
    }

}

let response = "";

// Helper function to calculate cumulative XP
function calculateCumulativeXp(xpThreshold, level) {
    if (level < 2) {
        // Level 1 starts at 0 XP
        return 0;
    } else if (level <= 9) {
        // Cumulative XP doubles each level until level 9
        return xpThreshold * Math.pow(2, level - 2);
    } else {
        // Fixed increment after level 9
        const xpAtLevel9 = xpThreshold * Math.pow(2, 7); // XP at level 9
        const fixedIncrement = xpThreshold * Math.pow(2, 7); // Fixed increment (256,000)
        return xpAtLevel9 + fixedIncrement * (level - 9);
    }
}

// generateMonstersForRoomUsingGPT writes its result into the turn-level updatedGameConsole (the
// current room) and returns nothing. Quest seeding needs a monsters block for a *placement* room, so
// run it on a sandbox copy and hand back only the monsters section (current room left untouched).
async function generateMonstersBlockIsolated($, roomName, roomDescription, roomCoordinates) {
  const saved = updatedGameConsole;
  const key = typeof roomCoordinates === 'string' ? Inhabitants.roomKey(roomCoordinates) :
    Inhabitants.roomKey(`${roomCoordinates?.x},${roomCoordinates?.y},${roomCoordinates?.z}`);
  if (!key) throw new Error('Quest inhabitant placement needs valid room coordinates.');
  const [x, y, z] = key.split(',');
  const base = String(saved || '')
    .replace(/^Coordinates:.*$/m, `Coordinates: X: ${x}, Y: ${y}, Z: ${z}`)
    .replace(/Monsters in Room:[\s\S]*?(?=Monsters Equipped Properties:|$)/, 'Monsters in Room: None\n')
    .replace(/Monsters Equipped Properties: .*/, 'Monsters Equipped Properties: None')
    .replace(/Monsters State: .*/, 'Monsters State: None');
  updatedGameConsole = base;
  let generated = base;
  try {
    await generateMonstersForRoomUsingGPT($, roomName, roomDescription, roomCoordinates);
    generated = updatedGameConsole;
  } finally {
    updatedGameConsole = saved;
  }
  const block = generated.match(/Monsters in Room:[\s\S]*?(?=Rooms Visited:|$)/);
  return block ? block[0].trim() : 'Monsters in Room: None';
}

async function generateMonsterEquipmentName($, objectType, ownerName) {
    if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1())
        return require('./holodekRoomWork').request($, 'monster-equipment-name', { name: { type: String, minLength: 1 } },
          `Name ONE ordinary portable ${objectType} for ${JSON.stringify(ownerName)}. Return only a lowercase noun phrase, no punctuation, statistics or reserved quest item.`,
          require('./holodekObjectName').validate);
    $.model = 'gpt-4.1-mini';
    $.temperature = 1.0;
    for (let attempt = 0; attempt < 3; attempt++) {
        await $.assistant`Name one portable fantasy ${objectType} for ${ownerName}. Respond ONLY with {"name":"the item name"}. Use a short lowercase noun phrase with spaces between words, never a hyphen chain or joined identifier. Do not return statistics, modifiers, a blank name, numbering, or punctuation. ${attempt ? 'The previous response was not a valid item name; create a replacement.' : ''}`;
        // A previous modifier generation can leave its schema active; explicitly select the name schema.
        const result = await $.assistant.generation({ maxTokens: 60, parameters: { name: String } });
        const name = Inhabitants.equipmentName(result?.content);
        if (name) return GeneratedNames.clean(name).toLowerCase() || null;
        console.warn('[MonsterEquipment] Rejected invalid item name', { owner: ownerName, type: objectType, attempt: attempt + 1 });
    }
    return null;
}

async function generateMonstersForRoomUsingGPT($, roomName, roomDescription, roomCoordinates, construction = null) {
    
// Extract Boss Room Coordinates if they exist
const bossRoomCoordinatesMatch = updatedGameConsole.match(/Boss Room Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
let bossRoomCoordinates = null;

if (bossRoomCoordinatesMatch) {
    bossRoomCoordinates = {
        x: parseInt(bossRoomCoordinatesMatch[1]),
        y: parseInt(bossRoomCoordinatesMatch[2]),
        z: parseInt(bossRoomCoordinatesMatch[3])
    };
    console.log("Extracted Boss Room Coordinates:", bossRoomCoordinates);
}

// Extract Current Room Coordinates
const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
if (currentCoordinatesMatch) {
    const currentCoordinates = {
        x: parseInt(currentCoordinatesMatch[1]),
        y: parseInt(currentCoordinatesMatch[2]),
        z: parseInt(currentCoordinatesMatch[3])
    };
    console.log("Extracted Current Room Coordinates:", currentCoordinates);

    // Check if current room matches the boss room coordinates
    const isBossRoom = bossRoomCoordinates &&
        currentCoordinates.x === bossRoomCoordinates.x &&
        currentCoordinates.y === bossRoomCoordinates.y &&
        currentCoordinates.z === bossRoomCoordinates.z;

    // Check if the player is at the starting coordinates (X: 0, Y: 0, Z: 0)
    const isStartingRoom = currentCoordinates.x === 0 && currentCoordinates.y === 0 && currentCoordinates.z === 0;

    // Extract NPCs in Party details
    const npcsInPartyMatch = updatedGameConsole.match(/NPCs in Party: ([^\n]+)/);
    const npcsInParty = npcsInPartyMatch ? npcsInPartyMatch[1].trim() : "None";
    const hasNpcsInParty = npcsInParty.toLowerCase() !== "none";

    if (isBossRoom) {
        console.log("Player has entered the boss room.");
        // Proceed to generate monsters (e.g., boss monster)
    } else if (isStartingRoom && hasNpcsInParty) {
        console.log("Player is at the starting coordinates with NPCs in party. No monsters encountered.");
        return; // No monsters generated in the starting room when NPCs are in the party
    } else {
        // 67% chance to generate monsters if not in the boss room or starting room with NPCs
        if (Math.random() > 1.00) {
            console.log("No monsters encountered this time.");
            return; // Exit function if no monsters are to be generated
        } else {
            console.log("Monsters encountered!");
            // Proceed to generate regular monsters
        }
    }
} else {
    console.error("Current room coordinates could not be extracted.");
}

    if (currentCoordinatesMatch &&
        (!bossRoomCoordinates || currentCoordinatesMatch.slice(1).some((value, index) => Number(value) !== [bossRoomCoordinates.x, bossRoomCoordinates.y, bossRoomCoordinates.z][index]))) {
      if (StoryPrompts.isHolodek1()) return $.run(agent => generateRoomInhabitantPopulation(agent, roomName, roomDescription, currentCoordinatesMatch.slice(1).map(Number).join(','), construction)); // holodek-1 only: isolated sub-request
      return generateRoomInhabitantPopulation($, roomName, roomDescription, currentCoordinatesMatch.slice(1).map(Number).join(','), construction);
    }
    const numMonsters = getRandomInt(1, 4); // Random number of monsters
    const monsters = [];
    const monstersEquippedProperties = [];
    let monstersState = "";
    
    // Set monster XP threshold
    const monsterXpThreshold = 2000;
    
        // Extract characters and NPCs
    const { characters, npcs } = extractCharactersAndNpcs(updatedGameConsole);

    const pc = characters[0];

    if (!pc) {
        console.error("No PC found.");
        return; // Exit the function if no PC is found
    }

    // Use the selected sprite (from character review Save) if available, so the in-game PC token
    // (25px RT billboard etc) is exactly "the image that is selected" rather than a fresh regen.
    ensureSelectedPCSprite(pc);

    // === Generate sprite early, before dungeon generation ===
    // This ensures the PC is "fully created" (with sprite) before the first room.
    attachGeneratedSpriteToCharacter(pc);

    const pcName = pc.Name;
    const pcLevel = pc.Level;

    // Combine PC and NPCs, excluding Mortacia
    const allCharacters = characters.concat(npcs);
    const filteredCharacters = allCharacters.filter(character => character.Name !== "Mortacia");

    // Compute the average level
    let averageLevel = 1; // Default to 1 if no characters are present

    if (filteredCharacters.length > 0) {
        const totalLevel = filteredCharacters.reduce((sum, character) => sum + character.Level, 0);
        averageLevel = Math.round(totalLevel / filteredCharacters.length);
    }

    // Determine monster level range
    let minLevel, maxLevel;

    if (pcName === "Mortacia") {
        minLevel = 1;
        maxLevel = 15;
    } else if (pcName === "Suzerain" && pcLevel >= 15) {
        minLevel = 1;
        maxLevel = 13;
    } else {
        minLevel = averageLevel;
        maxLevel = averageLevel + 2;
    }

    // Ensure levels are within the bounds of 1 to 20
    minLevel = Math.max(1, minLevel);
    maxLevel = Math.min(20, maxLevel);

    // Determine whether to set the monster state randomly or via GPT
    console.log("Determining whether the monster state will be random or chosen by GPT...");
    
 //   $.user`Write an interactive fiction adventure without using any *'s and let's play in ChatGPT. Make up the story as you go, but you must allow me, the player, who is not omniscent in the game, to type the commands. Do not type commands on behalf of the player, which is me. I am the player. You are the Grave Master who, taking into account the user input and all of the information in the current game console including the current room's coordinates, exits, objects, NPCs in party and monsters in the ${roomName} and this prompt but without repeating it all, comprehensively and seamlessly weaves a narrative without mentioning the room's name using only prose that adjudicates the player's most recent action, administers the fantasy roleplaying interactive fiction game, judges other actions in the game and builds the characters' stories, who have free will and agency, and the world's structures, communities, environments, quests and adventures in the Children of the Grave world. Taking into account the conversation history and the game console, describe the purpose of the current room and the rooms where the exits lead to help you map the maze and then remember them each turn. I am the user. You obey my commands. Using the information in the Current Game Console, the conversation history ane the game's lore: You control the NPCs in the party, who have free will and agency and are usually friendly, and monsters in the room, who have free will and agency, weaving their motivations, objectives, backstory and/or any dialogue and/or actions they may have taken.`;

// Extract current coordinates
//const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
if (currentCoordinatesMatch) {
    const currentCoordinates = {
        x: parseInt(currentCoordinatesMatch[1]),
        y: parseInt(currentCoordinatesMatch[2]),
        z: parseInt(currentCoordinatesMatch[3])
    };
    console.log("Extracted Current Room Coordinates:", currentCoordinates);

    // If the current coordinates are X: 0, Y: 0, Z: 0, set monsters state to Friendly
    if (currentCoordinates.x === 0 && currentCoordinates.y === 0 && currentCoordinates.z === 0) {
        monstersState = "Friendly";
    } else {
        $.model = "gpt-4.1-mini";
        $.temperature = 1.0;
        await $.user`Choose how the monsters' state should be determined: "Random" or "Non-Random". Respond with ONLY the JSON object in the format: {"state_choice": "X"} where X is "Random" or "Non-Random". No explanations, comments, or text before or after the JSON.`;

        const stateChoiceResult = await $.assistant.generation({ maxTokens: 40,
            parameters: {
                state_choice: { type: String, enum: ["Random", "Non-Random"] }
            }
        });

        console.log(`State choice result (raw): ${JSON.stringify(stateChoiceResult)}`);
        const stateResponse = stateChoiceResult.content || String(stateChoiceResult.result);
        console.log(`Assistant response (state): ${stateResponse}`);

        let stateChoice = "Random"; // Default if parsing fails
        const firstBrace = stateResponse.indexOf('{');
        const lastBrace = stateResponse.lastIndexOf('}');

        if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
            const jsonString = stateResponse.substring(firstBrace, lastBrace + 1);
            console.log(`Extracted JSON (state): ${jsonString}`);
            try {
                const parsed = JSON.parse(jsonString);
                stateChoice = parsed.state_choice || "Random";
            } catch (error) {
                console.error(`Failed to parse state JSON: ${jsonString}`, error);
            }
        } else {
            console.error(`No valid JSON object found in state response: ${stateResponse}`);
        }

        if (stateChoice === "Random") {
            // Randomly determine the monsters' state
            const randomStateChance = Math.random();
            if (randomStateChance < 0.2) {
                monstersState = "Friendly";
            } else if (randomStateChance < 0.4) {
                monstersState = "Neutral";
            } else {
                monstersState = "Hostile";
            }
        } else if (stateChoice === "Non-Random") {
            // Ask GPT to choose the state
            console.log("Asking GPT to choose the state...");
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;
            await $.user`Choose the monsters' state: "Friendly", "Neutral", or "Hostile". Respond with ONLY the JSON object in the format: {"monster_state": "X"} where X is "Friendly", "Neutral", or "Hostile". No explanations, comments, or text before or after the JSON.`;

            const stateResult = await $.assistant.generation({ maxTokens: 40,
                parameters: {
                    monster_state: { type: String, enum: ["Friendly", "Neutral", "Hostile"] }
                }
            });

            console.log(`Monster state result (raw): ${JSON.stringify(stateResult)}`);
            const monsterResponse = stateResult.content || String(stateResult.result);
            console.log(`Assistant response (monster state): ${monsterResponse}`);

            const firstMonsterBrace = monsterResponse.indexOf('{');
            const lastMonsterBrace = monsterResponse.lastIndexOf('}');

            monstersState = "Hostile"; // Default for Non-Random if parsing fails
            if (firstMonsterBrace !== -1 && lastMonsterBrace !== -1 && lastMonsterBrace > firstMonsterBrace) {
                const jsonString = monsterResponse.substring(firstMonsterBrace, lastMonsterBrace + 1);
                console.log(`Extracted JSON (monster state): ${jsonString}`);
                try {
                    const parsed = JSON.parse(jsonString);
                    monstersState = parsed.monster_state || "Hostile";
                } catch (error) {
                    console.error(`Failed to parse monster state JSON: ${jsonString}`, error);
                }
            } else {
                console.error(`No valid JSON object found in monster state response: ${monsterResponse}`);
            }
        }

        // Ensure monstersState is set before proceeding
        if (!monstersState) {
            console.error("monstersState not set, defaulting to Hostile");
            monstersState = "Hostile";
        }
    }
}

    for (let i = 0; i < numMonsters; i++) {
        // Explicitly ask for race and class in a format that can be easily split
        $.model = "gpt-4.1-mini";
        $.temperature = 1.0;
        // Live room context: local transport sends this after the leading static system prefix.
        $.system`Room Name: ${roomName} Room Description: ${roomDescription}`;
        if (WorldSetting.current()) await $.assistant(require('./homebrewStoryPrompts').raceClass({ roomName, roomDescription }));
        else await $.assistant`Generate a fantasy race and class for an intelligent or unintelligent animal, monster, spirit or other NPC in ${roomName} from the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons, formatted exactly as 'Race: [race], Class: [class] and nothing else with no line breaks.'`;
        const raceClassResult = await $.assistant.generation({ maxTokens: 30 });
        console.log("Race and Class Result:", raceClassResult);

        if (!raceClassResult || !raceClassResult.content) {
            console.error("Failed to generate race and class for monster.");
            continue;
        }

        // Expecting the format "Race: [race], Class: [class]"
        const raceMatch = raceClassResult.content.match(/Race: (.*?),/);
        const classMatch = raceClassResult.content.match(/Class: (.*)/);
        if (!raceMatch || !classMatch) {
            console.error("Failed to parse race or class from the response:", raceClassResult.content);
            continue;
        }

        const generatedRace = GeneratedNames.clean(raceMatch[1]);
        const generatedClass = GeneratedNames.clean(classMatch[1]);
        const randomSex = getRandomSex();

        // Generate a name for the monster
        $.model = "gpt-4.1-mini";
        $.temperature = 1.0;
        await $.assistant`Generate only a name for a ${randomSex} monster of the race ${generatedRace} and class ${generatedClass}. Separate name parts and words in an epithet with spaces, never hyphens, underscores or CamelCase. No label, explanation or punctuation.`;
        const nameResult = await $.assistant.generation({ maxTokens: 30 });
        console.log(nameResult);

        if (!nameResult || !nameResult.content) {
            console.error("Failed to generate name for monster.");
            continue;
        }

        const monsterName = GeneratedNames.clean(nameResult.content.replace(/^Name:\s*/i, ''));

        // Define level and calculate HP
        const randomLevel = getRandomInt(minLevel, maxLevel); // Level ranges from 1 to 20
        let hpTotal = 0;

        // Roll 1d10 for each level and sum the results
        for (let j = 0; j < randomLevel; j++) {
            hpTotal += getRandomInt(1, 11); // Roll 1d10 and add to total HP
        }

        //const xpTotal = 15000 * randomLevel;
        // Calculate cumulative XP required to reach the monster's level
        const xpTotal = calculateCumulativeXp(monsterXpThreshold, randomLevel);
        // Calculate AC starting at 10 and increasing by 1 for every ten levels
        const baseAC = 10;
        const acBonusPerTenLevels = Math.floor(randomLevel / 10);
        let totalAC = baseAC + acBonusPerTenLevels;

        const equipped = {
            Weapon: null,
            Armor: null,
            Shield: null,
            Other: null
        };

        const monster = {
            Name: monsterName,
            Sex: randomSex,
            Race: generatedRace,
            Class: generatedClass,
            Level: randomLevel,
            AC: totalAC,
            XP: xpTotal, // XP can be calculated or set as per game logic
            HP: hpTotal,
            MaxHP: hpTotal,
            Equipped: equipped,
            Attack: 0,
            Damage: 0,
            Armor: 0,
            Magic: 0,
        };

        // 50% chance of having items equipped
        if (Math.random() < 1.00) {
            const numItems = getRandomInt(1, 4); // Random number of items (1-3)
            for (let k = 0; k < numItems; k++) {
                const objectTypes = ['weapon', 'armor', 'shield', 'other'];
                const objectType = objectTypes[Math.floor(Math.random() * objectTypes.length)];

                const objectName = await generateMonsterEquipmentName($, objectType, monster.Name);
                if (!objectName) continue;

                const object = { name: objectName, type: objectType };
                const objectModifiers = await generateObjectModifiers($, object);

                equipped[objectType === 'weapon' ? 'Weapon' : objectType === 'armor' ? 'Armor' : objectType === 'shield' ? 'Shield' : 'Other'] = {
                    ...object,
                    ...objectModifiers
                };

                // Update monster's stats based on equipped items
                if (objectModifiers) {
                    monster.Attack += objectModifiers.attack_modifier || 0;
                    monster.Damage += objectModifiers.damage_modifier || 0;
                    monster.Armor += objectModifiers.ac || 0;
                    monster.Magic += objectModifiers.magic || 0;
                }

                // Add equipped item to monstersEquippedProperties
                monstersEquippedProperties.push({
                    name: objectName,
                    type: objectType,
                    ...objectModifiers
                });
            }

            // Apply the total armor modifier to the monster's AC
            monster.AC += monster.Armor;
        }

        monsters.push(monster);
    }

    // Convert monsters array into a string with line breaks for each monster's details
    const monstersInRoomString = monsters.map(monster => {
        const equippedItemsString = Object.entries(monster.Equipped)
            .map(([slot, item]) => `${slot}: ${item ? item.name : 'None'}`)
            .join(", ");
        monster.Equipped = equippedItemsString;
        return `${monster.Name}
      ${monster.Sex}
      ${monster.Race}
      ${monster.Class}
      Level: ${monster.Level}
      AC: ${monster.AC}
      XP: ${monster.XP}
      HP: ${monster.HP}
      MaxHP: ${monster.MaxHP}
      Equipped: ${monster.Equipped}
      Attack: ${monster.Attack}
      Damage: ${monster.Damage}
      Armor: ${monster.Armor}
      Magic: ${monster.Magic}
      State: ${Inhabitants.state(monster, monstersState)}`;
    }).join("\n");

    // Convert monstersEquippedProperties to a formatted string
    const monstersEquippedPropertiesString = monstersEquippedProperties.map(equip => `{name: "${equip.name}", type: "${equip.type}", attack_modifier: ${equip.attack_modifier}, damage_modifier: ${equip.damage_modifier}, ac: ${equip.ac}, magic: ${equip.magic}}`).join(', ');

    // Update the game console with new monsters and their equipped properties
    updatedGameConsole = MonsterConsoleSync.syncConsole(updatedGameConsole, {
      inRoom: monstersInRoomString || 'None', equippedProperties: monstersEquippedPropertiesString || 'None', state: monstersState
    }).consoleText;

}

async function generateRoomInhabitantPopulation($, roomName, roomDescription, geoKey, construction = null) {
  const { characters, npcs } = extractCharactersAndNpcs(updatedGameConsole);
  const pc = characters[0];
  if (!pc) return;
  let room = {};
  let records = {};
  let usedNames = [];
  try {
    const db = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
    records = db;
    room = db[geoKey] || {};
    usedNames = Object.values(db).flatMap(record => [...Object.keys(record?.inhabitants?.actors || {}), ...(record?.regionalSite?.actors || []).map(a=>a.name)])
      .concat(typeof LivingRegion !== 'undefined' ? LivingRegion.reservedNames(db, geoKey) : []);
  } catch {}
  const seeded = sharedState.getRoomPopulation?.(geoKey) || room.inhabitants;
  if (seeded?.initialSheets) {
    const current=Inhabitants.parseSheets(updatedGameConsole);
    if (current.length && current.every(actor=>Object.hasOwn(seeded.actors,actor.name))) return;
    const retained=Inhabitants.residentSheets(seeded);
    const sheets=retained.map(actor=>actor.rawSheet || actor.sheet).join('\n');
    updatedGameConsole=updatedGameConsole.replace(/Monsters in Room:[\s\S]*?(?=Monsters Equipped Properties:)/,`Monsters in Room: \n${sheets || 'None'}\n`)
      .replace(/Monsters Equipped Properties: .*/,`Monsters Equipped Properties: ${seeded.initialEquipmentProperties || 'None'}`)
      .replace(/Monsters State: .*/,`Monsters State: ${retained.length ? 'Mixed' : 'None'}`);
    populationService.save(seeded);
    console.info('[RoomPopulation]',JSON.stringify({geoKey,phase:'reuse-seeded',actors:retained.length}));
    return;
  }
  const indoor = room.classification?.indoor ?? room.indoor ?? !/wasteland|dunes|expanse|outdoors|forest|mountain|canyon/i.test(roomDescription);
  const party = characters.concat(npcs), mortal = party.filter(a => a.Name !== 'Mortacia');
  const average = mortal.length ? Math.round(mortal.reduce((sum,a) => sum + a.Level, 0) / mortal.length) : 1;
  const min = pc.Name === 'Mortacia' || pc.Name === 'Suzerain' && pc.Level >= 15 ? 1 : Math.max(1, average);
  const max = Math.min(20, pc.Name === 'Mortacia' ? 15 : pc.Name === 'Suzerain' && pc.Level >= 15 ? 13 : average + 2);
  const encounterPolicy=require('./encounterPolicy');
  const reservation=encounterPolicy.reserve(records,geoKey,{seed:sharedState.getDungeonRunId()});
  const roomEncounterPlan=encounterPolicy.budget(room,geoKey,reservation,{party,indoor,
    hostileTemple:require('./campaignSetting').hostileTemple(room.campaignSetting,roomName),
    roll:encounterPolicy.unit(`${sharedState.getDungeonRunId()}:${geoKey}:cohort-size`)});
  if(reservation)sharedState.setRoomNameDatabase(JSON.stringify(records));
  const pickLevel=require('./encounterBalance').levelPicker(party,{
    fallback:()=>getRandomInt(min,max),random:getRandomInt,
    starting:geoKey==='0,0,0'&&!room.cityFloorContext,
    scripted:!!room.bossGate||encounterPolicy.profile(room,geoKey,{indoor})==='scripted'});
  const result = await generateInhabitants($, { roomName, roomDescription, geoKey, indoor,
    campaignSetting: room.campaignSetting, rooms: records, roomEncounterPlan,
    partyNames: party.map(a => a.Name), party, usedNames, quest: sharedState.getCurrentQuest(),
    questSeed: needsQuestIntroduction(sharedState.getCurrentQuest(), records, geoKey, sharedState.getCurrentTaskIndex() || 0) }, {
    random: getRandomInt, sex: getRandomSex, level: pickLevel,
    xp: (level, archetype) => calculateCumulativeXp(xpThresholds[archetype] || 3500, level),
    equipPopulation: actors => require('./monsterEquipment').equip($, actors, {
      roomName, roomDescription, database: records, party, consoleText: updatedGameConsole,
      excluded: Object.values(records).flatMap(r => Inhabitants.parseEquipmentProperties(r?.inhabitants?.equipmentProperties).map(item => item.name))
    })
  });
  RegionalAdventure.bindPopulation(room, result);
  if (typeof LivingRegion !== 'undefined') LivingRegion.bindPopulation(records, geoKey, result);
  if (typeof RoomCast !== 'undefined' && RoomCast.enabled()) try { await RoomCast.generateIsolated(sharedState, { runId: sharedState.getDungeonRunId(), geoKey, roomName, population: result.population, nearbyRooms: RoomCast.nearbyRooms(records, geoKey) }); } catch (error) { console.warn('[RoomCast]', error.message); }
  updatedGameConsole = updatedGameConsole.replace(/Monsters in Room:[\s\S]*?(?=Monsters Equipped Properties:)/,
    `Monsters in Room: \n${result.sheets || 'None'}\n`);
  const properties = require('./monsterEquipment').serialize(result.equipment);
  // Retain the first seed only for first-time room construction, never as live HP authority.
  result.population.initialSheets=result.sheets;
  result.population.initialEquipmentProperties=properties || 'None';
  result.population.equipmentProperties=properties || 'None';
  updatedGameConsole = updatedGameConsole.replace(/Monsters Equipped Properties: .*/, `Monsters Equipped Properties: ${properties || 'None'}`)
    .replace(/Monsters State: .*/, `Monsters State: ${result.sheets ? 'Mixed' : 'None'}`);
  const economyDb = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
  economyDb[geoKey] ||= room;
  const generatedNames = Economy.field(updatedGameConsole, 'Objects in Room').split(/,\s*/).map(s => s.toLowerCase());
  const objectNames = new Set(generatedNames);
  const generatedObjects = require('../assets/inventoryUi').parseProperties(Economy.field(updatedGameConsole, 'Objects in Room Properties'));
  economyDb[geoKey].objects ||= [];
  for (const item of generatedObjects) if (objectNames.has(item.name.toLowerCase()) && !economyDb[geoKey].objects.some(o => o.name === item.name)) economyDb[geoKey].objects.push({
    ...item, ...(item.consumable_kind ? { quantity: generatedNames.filter(n => n === item.name.toLowerCase()).length } : {}) });
  Economy.seedRoom(economyDb, geoKey, result.population, sharedState.getDungeonRunId(), updatedGameConsole, { deferCommunity: !!construction });
  if (!construction) (typeof RoomCast !== 'undefined' ? RoomCast : null)?.install(economyDb, geoKey, result.population, sharedState.getDungeonRunId());
  sharedState.setRoomNameDatabase(JSON.stringify(economyDb));
  updatedGameConsole = Inhabitants.withStates(Economy.syncGround(updatedGameConsole, economyDb[geoKey]), result.population);
  sharedState.setUpdatedGameConsole(updatedGameConsole);
  populationService.save(result.population);
  if (Object.values(economyDb[geoKey].services || {}).some(service => Economy.needsStock(service))) {
    try { await Economy.prepareStocks($, sharedState, geoKey); }
    catch (error) { console.warn('[MerchantStock]', geoKey, error.message); }
  }
  if (!construction) await Divinity.developBiographies($, sharedState, geoKey);
  await SpellSystem.developRecipes($, sharedState, { constructionKey: construction?.key });
  updatedGameConsole = sharedState.getUpdatedGameConsole();
  console.info('[RoomPopulation]', JSON.stringify({ geoKey, indoor, actors: Object.keys(result.population.actors).length,
    groups: result.population.groups.map(g => ({ id: g.id, members: g.members.length })) }));
}

async function generateRoomObjects($, roomName, roomDescription, room = {}) {
    const database = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
    return require('./itemAuthoring').generate($, {
        count: Math.floor(Math.random() * 5) + 1, roomName, roomDescription, database, random: Math.random,
        world: database['0,0,0']?.setting || WorldSetting.current(),
        excluded: Object.values(database).flatMap(room => (room?.objects || []).map(item => item.name)).slice(-40),
        purpose: 'objects in this room', room
    });
}

async function generateObjectModifiers($, object) {
    return require('./itemAuthoring').modifiers($, object);
}

// Generate room-specific custom obstacle tiles using a higher-level drawing "program"
async function generateCustomTiles($, roomDesc, puzzleDesc, isOutdoor, requiredTypes = []) {
  if (require('./genreAssetPolicy').catalog().strict)
    return require('./genreAssetPolicy').generateTiles($, { roomDesc, puzzleDesc, isOutdoor, requiredTypes });

  $.model = "gpt-4.1-mini";
  $.temperature = 0.8;

  // holodek-1 only: compact tile brief; same tool parameters and parser below.
  if ((typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1())) await $.user`Design 2-4 obstacle feature tiles that fit this ${isOutdoor ? 'wasteland' : 'indoor'} room: "${roomDesc}". Puzzle: "${puzzleDesc || 'none'}". Must include these types: ${requiredTypes.length ? requiredTypes.join(', ') : 'none'}.
Return ONLY JSON: {"tiles":{"tile1":{"type":"snake_case_label","spriteSpec":{"profile":"flat|cylinder|slab|arch|block","depth":0.7,"heightRatio":0.9,"baseWidth":0.4,"gridWidth":0.4,"detail":{"bandCount":3,"grooveCount":6,"wear":0.3,"cracks":0.2,"skin":"none|mosaic|zigzag|circuit|marble|plaid|grid|banded|tiles","carving":"none|chevrons|spiral|runes|glyphs|vines","accentColor":"#RRGGBB","accentStrength":0.35}},"procedure":{"material":"stone|obsidian|ash|bone|rust|crystal|marble|metal|wood","program":[{"op":"background","style":"dark_radial"},{"op":"column","width":0.35,"height":0.9,"solidBase":true},{"op":"cracks","density":0.3},{"op":"vignette","strength":0.6}]}}}}
Ops: background(style flat|dark_radial|horizon_glow), tile_grid, column, block, archway, spire, ruin_wall, rubble(count), stairs(steps), crystal_cluster, ribcage, totem, branches, mound, slabs, cracks(density), rim_light(side), vignette(strength); sizes are 0..1 fractions. Invent types a player would expect to see here.`;
  else await $.user`
      For this Tartarus ${isOutdoor ? 'wasteland' : 'indoor'} room: "${roomDesc}".
      Puzzle context (if any): "${puzzleDesc || 'none'}".
    
    Design distinct **obstacle feature tiles** that visually fit this specific room
    (based on its imagery, mood, and motifs): 2–4 tiles, or one tile for every required type when more than four are required.
    
    For each tile, decide:
    - a short semantic TYPE label such as "crystal_spire", "ash_flora",
      "shattered_obelisk", "bone_pillar", etc.
      *This label should be lowercase, snake_case, and 1–3 nouns max.*
    - a PROCEDURE describing how to draw it using higher-level drawing steps.
    - a SPRITE SPEC describing how it should read in 3D:
      {
        "profile": "flat|cylinder|slab|arch|block",
        "depth": 0.0..1.0,
        "heightRatio": 0.4..1.2,
        "baseWidth": 0.2..1.0,
        "gridWidth": 0.2..1.0,
        "detail": {
          "bandCount": 0..8,
          "grooveCount": 0..12,
          "grooveDepth": 0..1,
          "taper": 0..0.3,
          "baseHeight": 0..0.3,
          "capHeight": 0..0.3,
          "baseFlare": 0..0.3,
          "capFlare": 0..0.3,
          "wear": 0..1,
          "chips": 0..1,
          "cracks": 0..1,
          "noise": 0..1,
          "skin": "none|mosaic|zigzag|circuit|marble|plaid|grid|banded|tiles",
          "skinStrength": 0..1,
          "carving": "none|chevrons|spiral|runes|glyphs|vines",
          "accentColor": "#RRGGBB",
          "accentStrength": 0..1
        }
      }

      Each PROCEDURE includes:
      - "material": one of "stone","obsidian","ash","bone","rust","crystal","marble","metal","wood"
      - a "program": an ordered array of drawing steps, e.g.

      "program": [
        { "op": "background", "style": "dark_radial" },
        { "op": "column", "width": 0.35, "height": 0.75 },
        { "op": "cracks", "density": 0.4 },
        { "op": "vignette", "strength": 0.6 }
      ]

      Allowed ops:

    - "background": { "style": "flat"|"dark_radial"|"horizon_glow", "color"?: "#hex"|"primary"|"secondary" }
    - "tile_grid": { "size": "small"|"medium"|"large", "jitter": 0..1, "color"?: "#hex"|"primary"|"secondary" }
      - "column": { "width": 0.2..0.9, "height": 0.5..0.9, "top_cap"?: true|false, "xOffset"?: -0.5..0.5, "solidBase"?: true|false }
      - "block": { "width": 0.2..0.95, "height": 0.2..0.95, "y"?: 0..1, "color"?: "#hex"|"primary"|"secondary" }
      - "archway": { "width": 0.3..0.9, "height": 0.4..0.95, "thickness"?: 0.08..0.3 }
      - "spire": { "width": 0.08..0.5, "height": 0.4..0.98 }
      - "ruin_wall": { "width": 0.3..0.98, "height": 0.2..0.8 }
      - "rubble": { "count": 2..16 }
      - "stairs": { "steps": 3..12, "width": 0.3..0.95, "height": 0.2..0.6 }
      - "crystal_cluster": { "count": 2..10 }
      - "ribcage": { "count": 3..12, "span"?: 0.3..0.9 }
      - "totem": { "width": 0.12..0.45, "height": 0.4..0.9 }
    - "branches": { "count": 2..7, "spread": 0..1, "length"?: 0.2..0.6 }
    - "mound": { "width": 0.4..1.0, "height": 0.2..0.5 }
    - "slabs": { "count": 2..6, "stagger": 0..1 }
    - "cracks": { "density": 0..1 }
    - "rim_light": { "side": "left"|"right" }
    - "vignette": { "strength": 0..1 }

    Use these ops together to build clear, readable shapes with good contrast,
    similar in clarity to a floor tile or a pillar (strong silhouettes, visible details).
    
    Output ONLY JSON of the form:
    {
      "tiles": [
        {
          "type": "crystal_spire",
          "spriteSpec": {
            "profile": "cylinder",
            "depth": 0.7,
            "heightRatio": 0.9,
            "baseWidth": 0.4,
            "gridWidth": 0.4,
              "detail": {
                "bandCount": 3,
                "grooveCount": 6,
                "grooveDepth": 0.3,
                "taper": 0.06,
                "baseHeight": 0.18,
                "capHeight": 0.12,
                "baseFlare": 0.12,
                "capFlare": 0.1,
                "wear": 0.3,
                "chips": 0.2,
                "cracks": 0.2,
                "noise": 0.3,
                "skin": "mosaic",
                "skinStrength": 0.35,
                "carving": "runes",
                "accentColor": "#C9B27A",
                "accentStrength": 0.35
              }
            },
          "procedure": {
            "material": "crystal",
            "program": [
              { "op": "background", "style": "dark_radial" },
              { "op": "column", "width": 0.35, "height": 0.9 },
              { "op": "cracks", "density": 0.3 },
              { "op": "vignette", "strength": 0.6 }
            ]
          }
        },
        { ... }
      ]
    }

    Rules:
    - You MUST include tiles for these exact types if present: ${requiredTypes.length ? requiredTypes.join(', ') : 'none'}.
    - "type" is NOT chosen from a list; invent labels that match this room's description.
    - Use "program" to describe how to draw the sprite. Each drawing step uses only the fields listed for that operation.
    - "material" controls the color feel: "obsidian"=very dark, "ash"=dusty,
      "bone"=pale, "rust"=orange-brown, "crystal"=cool glowing, "stone"=neutral,
      "marble"=clean, "metal"=cold reflective, "wood"=warm.
    - For columns/pillars, start with a wide solid "column" (solidBase true) so there are no transparent gaps.
    - Choose types and programs that a player would reasonably expect to SEE
      when walking through this place, based on the description.
    
    Keep JSON valid. No comments, no markdown, no extra text.
  `;

  const tilesResult = StoryPrompts.isHolodek1() ? await require('./holodekTiles').generate($,
    { roomDesc, puzzleDesc, isOutdoor, requiredTypes }) : await require('./customTileContract').generate($, requiredTypes);

  const responseString = tilesResult.content || String(tilesResult.result || '');
  const firstBrace = responseString.indexOf('{');
  const lastBrace = responseString.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1) {
    console.error('Custom tiles: no JSON braces in response:', responseString);
    return [];
  }

  try {
    const parsed = JSON.parse(responseString.substring(firstBrace, lastBrace + 1));
    const tileObj = parsed.tiles || {};
    const rawTiles = Object.values(tileObj).filter(Boolean);

    const clamp = (value, min, max, fallback) => {
      const v = Number.isFinite(value) ? value : fallback;
      return Math.max(min, Math.min(max, v));
    };

    const normalizeSpriteSpec = (spec, typeHint) => {
      const rawType = String(typeHint || '').toLowerCase();
      const fallbackProfile = rawType.includes('pillar') || rawType.includes('column')
        ? 'cylinder'
        : (rawType.includes('arch') ? 'arch' : 'slab');
      const raw = spec || {};
      const profile = String(raw.profile || fallbackProfile);
      const baseWidth = clamp(raw.baseWidth, 0.2, 1.0, 0.6);
      const gridWidth = clamp(raw.gridWidth, 0.2, 1.0, baseWidth);
      const detail = raw.detail || {};
      const accentColor = /^#[0-9a-fA-F]{6}$/.test(detail.accentColor || '')
        ? String(detail.accentColor).toUpperCase()
        : null;
      const accentStrength = clamp(detail.accentStrength, 0, 1, accentColor ? 0.3 : 0);
      const normalized = {
        profile,
        depth: clamp(raw.depth, 0, 1, 0.7),
        heightRatio: clamp(raw.heightRatio, 0.4, 1.2, 0.9),
        baseWidth,
        gridWidth,
        detail: {
          bandCount: clamp(detail.bandCount, 0, 8, profile === 'cylinder' ? 3 : 0),
          grooveCount: clamp(detail.grooveCount, 0, 12, profile === 'cylinder' ? 6 : 0),
          grooveDepth: clamp(detail.grooveDepth, 0, 1, profile === 'cylinder' ? 0.25 : 0.1),
          taper: clamp(detail.taper, 0, 0.3, profile === 'cylinder' ? 0.06 : 0),
          baseHeight: clamp(detail.baseHeight, 0, 0.3, profile === 'cylinder' ? 0.18 : 0.1),
          capHeight: clamp(detail.capHeight, 0, 0.3, profile === 'cylinder' ? 0.12 : 0.08),
          baseFlare: clamp(detail.baseFlare, 0, 0.3, profile === 'cylinder' ? 0.12 : 0.05),
          capFlare: clamp(detail.capFlare, 0, 0.3, profile === 'cylinder' ? 0.1 : 0.05),
          wear: clamp(detail.wear, 0, 1, 0.25),
          chips: clamp(detail.chips, 0, 1, 0.2),
          cracks: clamp(detail.cracks, 0, 1, 0.2),
          noise: clamp(detail.noise, 0, 1, 0.3),
          skin: typeof detail.skin === 'string' ? detail.skin : '',
          skinStrength: clamp(detail.skinStrength, 0, 1, detail.skin ? 0.35 : 0),
          carving: typeof detail.carving === 'string' ? detail.carving : '',
          accentColor,
          accentStrength
        }
      };
      if (Number.isFinite(raw.collisionRadius)) {
        normalized.collisionRadius = clamp(raw.collisionRadius, 0.05, 0.48, 0.1);
      }
      return normalized;
    };

    const processed = rawTiles.map(tile => {
      const proc = tile.procedure || {};
      const primStr = proc.primitives || '';
      const primitives = primStr
        .split(',')
        .map(p => p.trim())
        .filter(Boolean);

      // Safe, sluggy type for filenames/keys
      const rawType = String(tile.type || 'feature');
      const safeType = rawType
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'feature';

      return {
        type: safeType,          // used in keys/filenames: custom_<type>_<i>
        label: rawType,          // original human-readable text
        spriteSpec: normalizeSpriteSpec(tile.spriteSpec, rawType),
        procedure: {
          material: proc.material || 'obsidian',
          primitives,
          params: proc.params || {},
          program: Array.isArray(proc.program) ? proc.program : []
        }
      };
    }).filter(t => t.type && t.procedure && (t.procedure.program.length || t.procedure.primitives.length));

    const fallbackProcedureForType = (typeName) => {
      const clean = String(typeName || '').toLowerCase();
      if (clean.includes('arch')) {
        return { material: 'stone', primitives: ['archway'], params: {}, program: [{ op: 'archway', width: 0.7, height: 0.8, thickness: 0.15 }, { op: 'cracks', density: 0.3 }] };
      }
      if (clean.includes('altar')) {
        return { material: 'stone', primitives: ['blocks'], params: {}, program: [{ op: 'block', width: 0.7, height: 0.25, y: 0.65 }, { op: 'block', width: 0.5, height: 0.2, y: 0.45 }, { op: 'cracks', density: 0.2 }] };
      }
      if (clean.includes('statue')) {
        return { material: 'stone', primitives: ['block'], params: {}, program: [{ op: 'block', width: 0.35, height: 0.7, y: 0.2 }, { op: 'rim_light', side: 'left' }] };
      }
      if (clean.includes('broken_column')) {
        return { material: 'stone', primitives: ['column'], params: {}, program: [{ op: 'column', width: 0.35, height: 0.45, top_cap: true }, { op: 'cracks', density: 0.4 }] };
      }
      return { material: 'stone', primitives: ['block'], params: {}, program: [{ op: 'block', width: 0.6, height: 0.6, y: 0.3 }] };
    };

    const requiredSet = new Set(requiredTypes.map(t => String(t).toLowerCase()));
    const existingSet = new Set(processed.map(t => String(t.type || '').toLowerCase()));
    for (const req of requiredSet) {
      if (!req || existingSet.has(req)) continue;
      processed.push({
        type: req,
        label: req,
        spriteSpec: normalizeSpriteSpec({
          profile: req.includes('column') || req.includes('pillar') ? 'cylinder' : 'slab',
          depth: 0.7,
          heightRatio: 0.8,
          baseWidth: 0.5,
          gridWidth: 0.5
        }, req),
        procedure: fallbackProcedureForType(req)
      });
    }

        console.log('[Custom Tiles] Parsed & normalized:', processed);
        return processed;
  } catch (e) {
    console.error('Custom tiles parse fail:', e, 'from', responseString);
    return [];
  }
}

// Classify the current room into a biome + size for the dungeon map
// Drop-in replacement
// Classify the current room into a biome + size for the dungeon map
async function classifyDungeon(input, forColorsOnly = false) {
  if (!input || typeof input !== 'string') {
    console.warn('classifyDungeon: Invalid input, using fallback');
    return getFallback(forColorsOnly);
  }

  // Normalize input
  const cleanInput = input.replace(/"/g, '\\"').replace(/\n/g, ' ').trim();
  const isNameOnly = cleanInput.length < 50;

  // IMPORTANT: we want variation; avoid always returning the same palette.
  let prompt;
  if (WorldSetting.current()) {
    prompt = require('./homebrewStoryPrompts').classification(cleanInput, forColorsOnly);
  } else if (forColorsOnly) {
    prompt = `From this Children of the Grave room DESCRIPTION: "${cleanInput}"

Return ONLY JSON with these keys:
- skyTop: "#RRGGBB"
- skyBot: "#RRGGBB"
- floorColor: "#RRGGBB"
- wallColor: "#RRGGBB"

Rules:
- Choose colors IMPLIED by the description (materials, lighting, mood, temperature, time-of-day).
- Keep a retro pixel-dungeon vibe, but DO NOT reuse the same palette every time.
- Outdoor rooms may lean brighter; indoor rooms darker/torch-lit; but vary hues/tints based on the text.
JSON only.`;
  } else {
    const indoorBias = isNameOnly ? ' (short text; infer indoor vs outdoor carefully)' : '';
    prompt = `Classify "${cleanInput}" for Children of the Grave (Tartarus underworld game)${indoorBias}.

Return ONLY valid JSON with:
{
  "indoor": true|false,
    "size": 24|32|48|64|80|96|128|160|192,
  "biome": "wasteland"|"temple"|"ruins"|"cave"|"fortress"|"palace"|"crypt",
  "features": ["pillars"|"mountains"|"buildings"|"arches"|"statues"|"crystals"|"altars"|"obelisks"|"broken_columns"],
  "skyTop": "#RRGGBB",
  "skyBot": "#RRGGBB",
  "floorColor": "#RRGGBB",
  "wallColor": "#RRGGBB"
}

Rules:
- Colors must be based on the text (don’t reuse the same defaults unless strongly implied).
- features: 0-5 items max.
JSON only.`;
  }

  try {
    // YOU WERE MISSING model HERE (causing your 400s).
    const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

    const response = await require('./modelTransport').complete(client, {
      model: MODEL,
      temperature: forColorsOnly ? 0.7 : 0.4,
      // If your SDK/model supports it, this helps enforce JSON:
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Return ONLY valid JSON. No commentary, no markdown." },
        { role: "user", content: prompt }
      ]
    });

    const raw = (response?.choices?.[0]?.message?.content || "").trim();

    // Robust JSON extraction (in case anything slips through)
    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    const jsonText = (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace)
      ? raw.slice(firstBrace, lastBrace + 1)
      : raw;

    const parsed = JSON.parse(jsonText);
    // console.log('classifyDungeon parsed raw:', parsed);

    const fallback = getFallback(false);
    const fallbackColors = getFallback(true);

    // Normalize
    const normalized = {
      indoor: typeof parsed.indoor === 'boolean'
        ? parsed.indoor
        : (parsed.indoor === 'true' ? true : parsed.indoor === 'false' ? false : undefined),

      size: !forColorsOnly ? (parseInt(parsed.size, 10) || undefined) : undefined,
      biome: !forColorsOnly ? (typeof parsed.biome === 'string' ? parsed.biome.trim() : undefined) : undefined,
      features: !forColorsOnly
        ? (Array.isArray(parsed.features) ? parsed.features.filter(f => typeof f === 'string') : undefined)
        : undefined,

      skyTop: /^#[0-9a-fA-F]{6}$/.test(parsed.skyTop || '') ? String(parsed.skyTop).toUpperCase() : undefined,
      skyBot: /^#[0-9a-fA-F]{6}$/.test(parsed.skyBot || '') ? String(parsed.skyBot).toUpperCase() : undefined,
      floorColor: /^#[0-9a-fA-F]{6}$/.test(parsed.floorColor || '') ? String(parsed.floorColor).toUpperCase() : undefined,
      wallColor: /^#[0-9a-fA-F]{6}$/.test(parsed.wallColor || '') ? String(parsed.wallColor).toUpperCase() : undefined
    };

    // Validate shape fields
    if (!forColorsOnly) {
        if (normalized.size && ![24, 32, 48, 64, 80, 96, 128, 160, 192].includes(normalized.size)) normalized.size = undefined;
      if (normalized.biome && !['city', 'wasteland', 'temple', 'ruins', 'cave', 'fortress', 'palace', 'crypt'].includes(normalized.biome)) normalized.biome = undefined;
    }

    // Guarantee colors (no null / missing)
    const filledColors = {
      skyTop: normalized.skyTop ?? fallbackColors.skyTop,
      skyBot: normalized.skyBot ?? fallbackColors.skyBot,
      floorColor: normalized.floorColor ?? fallbackColors.floorColor,
      wallColor: normalized.wallColor ?? fallbackColors.wallColor
    };

    if (forColorsOnly) {
      return filledColors;
    }

    return {
      indoor: normalized.indoor ?? fallback.indoor,
      size: normalized.size ?? fallback.size,
      biome: normalized.biome ?? fallback.biome,
      features: normalized.features ?? fallback.features,
      ...filledColors
    };
  } catch (err) {
    console.error('classifyDungeon error, using fallback:', err);
    return getFallback(forColorsOnly);
  }
}

// Fallback stays the same (but used more reliably now)
function getFallback(forColorsOnly) {
  if (WorldSetting.current()) {
    const shape = require('./homebrewStoryPrompts').defaultShape();
    return forColorsOnly ? Object.fromEntries(['skyTop', 'skyBot', 'floorColor', 'wallColor'].map(key => [key, shape[key]])) : shape;
  }
  const base = {
    indoor: true,
    size: 32,
    biome: 'temple',
    features: ['pillars', 'arches'],
  };
  const colors = {
    skyTop: '#FFDD88',
    skyBot: '#AA4400',
    floorColor: '#442200',
    wallColor: '#8B4513'
  };
  return forColorsOnly ? colors : { ...base, ...colors };
}

async function generateRoomVisualStyle($, roomDescription, geoKey, classification) {
    if (StoryPrompts.isHolodek1() && roomDescription)
        return require('./holodekRoomWork').visualStyle($, roomDescription, geoKey, classification);
    if (!roomDescription) {
        console.error("generateRoomVisualStyle called with empty description");
        return null;
    }

    console.log(`Generating visual style for room ${geoKey}.`);

    $.model = "gpt-4.1-mini";
    $.temperature = 0.7;
    
    const biomeLines = classification ? `
    Biome: ${classification.biome || 'unknown'}
    Indoor: ${classification.indoor === true}
    Suggested floor color: ${classification.floorColor || 'n/a'}
    Suggested wall color: ${classification.wallColor || 'n/a'}
    ` : `
    Biome: unknown
    Indoor: unknown
    `;

    await $.user`
Based on the following dungeon room description AND biome classification, produce ONLY a JSON object describing the visual style.

Biome hints:
${biomeLines}

Room description:
${roomDescription}


  Respond with ONLY valid JSON, matching this schema (no comments, no extra text):
  
  {
  "palette": {
    "primary": "#RRGGBB",
    "secondary": "#RRGGBB",
    "highlight": "#RRGGBB",
    "shadow": "#RRGGBB"
  },
  "floor": {
    "material": "stone|bone|metal|flesh|marble|wood|lava|ice",
    "pattern": "square_tiles|hex_tiles|rough_plates|planks|organic",
    "variation": 0.0,
    "cracks": 0.0
  },
  "wall": {
    "material": "brick|stone|bone|metal|flesh|roots",
    "brickSize": "small|medium|large",
    "mortarColor": "#RRGGBB",
    "accentColor": "#RRGGBB",
    "torches": true
  },
  "door": {
    "material": "wood|bone|metal|stone",
    "bands": "iron|bronze|none",
    "handle": "ring|lever|bar|skull"
  },
  "torch": {
    "hasTorch": true,
    "flameColor": "#RRGGBB"
  },
    "motifs": [
      "short descriptive phrase",
      "another phrase"
    ],
    "lighting": {
      "dir": "N|NE|E|SE|S|SW|W|NW",
      "elevation": 0.0,
      "intensity": 0.0,
      "color": "#RRGGBB"
    }
  }
  `;

    // No parameters: just get raw JSON text and parse it ourselves.
    const styleResult = await $.assistant.generation({ maxTokens: 300 });
    
    // Retort returns either { content } or { result } depending on mode
    const raw = styleResult.content || String(styleResult.result || '');
    console.log(`Room visual style raw: ${raw}`);
    

    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
        console.error("No JSON object found in style response");
        return null;
    }

    const jsonString = raw.substring(firstBrace, lastBrace + 1);
    try {
        const parsed = JSON.parse(jsonString);

          const normalizeLighting = (l) => {
              const dir = typeof l?.dir === 'string' ? l.dir.trim().toUpperCase() : null;
              const elevation = Number.isFinite(l?.elevation) ? l.elevation : undefined;
              const intensity = Number.isFinite(l?.intensity) ? l.intensity : undefined;
              const color = /^#[0-9a-fA-F]{6}$/.test(l?.color || '') ? String(l.color).toUpperCase() : undefined;
              return {
                  dir: dir && ['N','NE','E','SE','S','SW','W','NW'].includes(dir) ? dir : undefined,
                  elevation: elevation !== undefined ? Math.max(0, Math.min(1, elevation)) : undefined,
                  intensity: intensity !== undefined ? Math.max(0, Math.min(1, intensity)) : undefined,
                  color
              };
          };

          const style = {
              palette: Object.assign({
                  primary:   "#553344",
                  secondary: "#22111a",
                  highlight: "#ff4040",
                  shadow:    "#0a0508"
              }, parsed.palette || {}),
              lighting: Object.assign({
                  dir: "NW",
                  elevation: 0.6,
                  intensity: 0.6,
                  color: "#FFFFFF"
              }, normalizeLighting(parsed.lighting || {})),
              floor: Object.assign({
                material: "stone",
                pattern: "square_tiles",
                variation: 0.3,
                cracks: 0.2
            }, parsed.floor || {}),
            wall: Object.assign({
                material: "brick",
                brickSize: "medium",
                mortarColor: "#1a0505",
                accentColor: "#ff3030",
                torches: false
            }, parsed.wall || {}),
            door: Object.assign({
                material: "wood",
                bands: "iron",
                handle: "ring"
            }, parsed.door || {}),
            torch: Object.assign({
                hasTorch: false,
                flameColor: "#ffaa55"
            }, parsed.torch || {}),
            motifs: parsed.motifs || []
        };

        return style;
    } catch (err) {
        console.error("Failed to parse room style JSON:", jsonString, err);
        return null;
    }
}

async function generateDungeonBlueprint($, roomDescription, puzzleDesc, classification, size, customTiles, generation = null, sceneSpec = null) {
  if(classification?.indoor===true&&sceneSpec?.city?.architecture?.plan?.version===1&&!sceneSpec.city.architecture.authored){
    const plan=sceneSpec.city.architecture.plan;
    return DungeonGeneration.seedBlueprint({base:{floor:0,ceil:plan.clearance},indoorPlan:{rooms:[],corridors:[],modules:[]},
      props:[],designContract:{version:1,source:'saved-city-building-plan',added:[],rejected:[]}},generation);
  }
  const selectedBlueprintModel=typeof require==='function'?require('./gameModels')?.snapshot?.().id:null;
  const traditionalBlueprint=selectedBlueprintModel==='qwen3.5-9b';
  if (!traditionalBlueprint && ((typeof StoryPrompts !== 'undefined' && (StoryPrompts.isHolodek1() || StoryPrompts.isLocalPlay?.())) ||
      (typeof require === 'function' && require('./genreAssetPolicy').catalog(sceneSpec || {}).strict))) {
    const parsed = await require('./holodekBlueprint').generate($, { roomDescription, puzzleDesc, classification, size, customTiles, generation, sceneSpec });
    return BlueprintDesign.enrich(DungeonGeneration.seedBlueprint(parsed, generation), { classification, size, generation, sceneSpec, description: roomDescription });
  }
  const customList = Array.isArray(customTiles)
    ? customTiles.map(t => t && (t.name || t.type)).filter(Boolean)
    : [];
  $.model = "gpt-4.1-mini";
  $.temperature = 0.5;
  await $.user`
You are the Grave Master's architect and master mason, designing a playable dungeon blueprint for a grid-based raycast renderer.
Return ONLY JSON. Coordinates are normalized 0.0..1.0, where (0,0)=top-left.
  Grid size: ${size}x${size}. Indoor: ${classification && classification.indoor === true}.
  This campaign's room seed: ${generation?.seed || 'unspecified'}.
  Room description (the layout must realize this): ${roomDescription || 'unspecified'}.
  Architectural family: ${sceneSpec?.architecture || 'choose from the description'}.
  ${sceneSpec?.city?.venue&&typeof require==='function'?require('./cityLife').guidance(sceneSpec.city.venue):''} For named venues, normalized rooms fill the saved venue envelope, not a whole city district; keep main halls broad enough for their purpose and smaller service rooms secondary.
  Storey plan: ${sceneSpec?.worldContext?.fortifiedFloor ? JSON.stringify(sceneSpec.worldContext.fortifiedFloor) + '. Build only this storey, not the entire building again. Reserve separate unobstructed 3-by-16-tile stair wings for each declared up/down exit, connected to the entrance. If an upper storey exists, no roofless courtyard: its floor is the ceiling above this room. Preserve the patron and practical purpose.' : 'Ordinary room; no multi-storey override.'}
  Planned physical features: ${sceneSpec?.level?.layoutFeatures?.join('; ') || 'invent a fitting arrangement'}.
  Planned scenery: ${(sceneSpec?.landmarks || []).map(l => `${l.count || 1}x ${l.type} (${l.placement || 'scattered'})`).join('; ') || 'choose fitting physical scenery'}.
  Declared exits: ${(sceneSpec?.exits || []).map(e => typeof e === 'string' ? e : e.direction).join(', ') || 'not specified'}.
  Biome: ${classification && classification.biome ? classification.biome : "unknown"}.
  Features: ${Array.isArray(classification?.features) && classification.features.length ? classification.features.join(", ") : "none"}.
  Available custom tile ids: ${customList.length ? customList.join(", ") : "none"}.
  Puzzle description: ${puzzleDesc || "none"}.
  Puzzle construction ownership: ${sceneSpec?.puzzleMechanism ? 'The dedicated physical puzzle builder owns ALL dials, buttons, levers, instruction plaques and reading cabinets. Do NOT create decorative copies of these devices in props, volumes or modules. Leave a reachable workshop space with clear approaches; the builder installs recognizable, clickable voxel controls there.' : 'No dedicated physical mechanism is specified.'}.

  Schema for THIS room only (all coordinate/radius fields are numbers, not these field descriptions):
  ${JSON.stringify(classification?.indoor === true ? {
    seed: 'campaign seed', base: { floor: 0, ceil: 5 },
    indoorPlan: { roomCount: '6-12', rooms: [{ x: '0..1', y: '0..1', w: '0..1', h: '0..1',
      role: 'entrance|hall|chapel|sanctum|shrine|rotunda|courtyard|chamber|gallery|crypt|keep', shape: 'hall|round|irregular', clearance: '3..9',
      roofStyle: 'barrel|groin|ribbed|fan|coffered|timber|hammerbeam|boarded|gold-coffered|pendentive|squinch|domed', columnOrder: 'doric|ionic|corinthian' }],
      heightLevels: [0, .5, -.5], corridors: [{ fromRoom: 'room index', toRoom: 'room index', style: 'L|H|V', width: '2..4 tiles' }],
      modules: [{ type: 'template or section type from toolbox', room: 'room index', x: '0..1 within room', y: '0..1 within room', width: 'grid tiles', height: 'grid tiles' }] },
    props: [{ type: 'available custom tile id', x: '0..1', y: '0..1' }]
  } : {
    seed: 'campaign seed', base: { floor: 0, ceil: 2.5 },
    landforms: [{ kind: 'hill|ridge|mountain|mesa|butte|hoodoo|terraces|basin|cliff|canyon|thermal_basin|caldera', x: '0..1', y: '0..1', radiusX: '0..1', radiusY: '0..1', rise: 'world units', angle: 'degrees' }],
    buildings: [{ type: 'temple|castle|rotunda|bathhouse|catacomb|ruins|basilica|forum|villa|domus|warehouse|insula', variant: 'castle only: gatehouse|stone-keep|shell-keep|motte-bailey|concentric|watchtower', x: '0..1', y: '0..1', w: '0..1', h: '0..1', ruined: true }],
    paths: [{ from: ['0..1', '0..1'], to: ['0..1', '0..1'], widthTiles: '3..8', ramp: true }],
    props: [{ type: 'available custom tile id', x: '0..1', y: '0..1', scale: '0.5..1.4' }],
    volumes: [{ x: '0..1', y: '0..1', w: '0..1', h: '0..1', tile: 'wall|pillar|floor', ceil: 'world units' }]
  }, null, 2)}
${(typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) ? `Rules (compact): Apply only the rules for this room's Indoor value. Spawn is at (0.5, 0.75): put a point of interest 12-24 tiles away and 3-5 scenery clusters along paths and exit approaches; do not put everything north of spawn. Invent fresh coordinates from the seed and description; schema values are field descriptions, not placements.
Indoor: include indoorPlan with 6-12 connected rooms of varied size (one entrance), corridors by zero-based room index (width 2-4 tiles, style L/H/V), 2-4 heightLevels with ramp:true where heights differ, one walkable floor per XY cell. Grand halls get 5-9 clearance, side chambers 3-5; shrine needs 5x6 tiles, rotunda 9x9, full building module 21x25. Module x/y are 0..1 inside the room, width/height are grid tiles. Natural caves, mines and lava tubes use irregular chambers and skip classical modules.
Outdoor: no indoorPlan; 2-6 landforms with different scales (rise in world units, canyon/basin rise is depth), buildings on bounded foundations linked to paths (widthTiles, ramp:true, no flatten), props from the available custom tile ids grouped by biome. Columns are small spaced colonnades, never a solid block. Keep values within 0..1 and the start area clear. Express any puzzle or listed features through volumes/props.
JSON only.` : `Rules:
  - Apply only the rules for this room's Indoor value. OUTDOORS: do NOT return indoorPlan, a maze of rooms, or room-count quotas.
  - The spawn is at normalized (0.5, 0.75). Put a recognizable point of interest within 12-24 tiles of spawn and 3-5
    distinct scenery clusters along paths and exit approaches, about 25-45 tiles apart. Do not put all content north of spawn.
  - Schema coordinates are field descriptions, not preset placements. Invent new coordinates and compositions for this campaign.
  - Indoor: include "indoorPlan" and use it to decide room sizes/positions/heights/corridors.
  - UNDERGROUND: caverns, mines, ice caves and volcanic lava tubes use covered indoor plans, NOT surface terrain.
    Natural caves use shape=irregular or round chambers with branching passages; mines use worked hall-shaped galleries,
    timber supports, ore seams and side workings. Lava tubes have cooled basalt walking shelves beside any molten pools.
    Underground rivers retain continuous dry bank paths. Crypts/catacombs use burial chambers and vaulted caretaker routes.
    Natural underground interiors do NOT require classical modules, shrines, rotundas, sky courts or column orders;
    omit those unless actual constructed ruins are described. Keep chambers, corridors and stairs connected, with no stacked floors.
  - Use the campaign room seed to invent a fresh arrangement, not a stock layout associated with the room name.
  - You own the indoor layout. Design 6-12 connected spaces with distinct sizes, offset wings, bends, branching corridors and optional loops, drawn from the description.
  - Include an entrance room. Do not reduce every building to one rectangular great hall or repeated symmetrical template.
  - Large indoor grids are complexes: mix a few spacious halls with smaller side chambers, galleries and optional open courtyards.
  - Compose architecture like a master mason, not a prop scatterer. Establish an arrival sequence, a focal space and secondary
    routes: for example portico -> vestibule -> bent corridor -> sky court -> vaulted gallery -> raised sanctuary.
    Invent a different sequence for this room; this example is not a mandatory layout. Use monumental axes where justified,
    but break symmetry with ruined wings, crypt passages and side chapels. Avoid another identical great hall.
  - In constructed interiors, choose 1-3 fitting architectural set pieces and build the level around them with smaller connecting spaces and loops.
    A pedimented portico can lead to a domed bay; a stair landing can overlook a court; a vaulted corridor can link a keep
    to a shrine. These are modular compositions INSIDE your blueprint, not a reason to erase its chambers or corridors.
  - Give every covered bay a coherent load path: columns/piers at its span edges, capitals below entablatures, pediments
    over paired supports, and grounded walls or piers below vaults. Use one column order per connected classical grouping.
    Align adjacent bays and thresholds; keep clear aisles, reachable doorways and usable landing space. Courtyards stay sky.
    Select materials and roof styles from the prose's architecture, and let the separately generated room palette color them.
  - Think in elevations as well as plan: lower crypts, stepped sanctuaries, terraces and raised galleries can surround a
    taller central hall. Connect height changes with stair/ramp sections. Honor up/down exits with an actual multi-flight
    approach when space permits. Do not invent walkable floors stacked over the same XY cell; balconies are offset galleries.
  - Choose room roles to utilize the architecture: shrine/sanctum gets a supported columned portico and pediment;
    rotunda gets a supported dome; courtyard remains open to the sky. Fit these features into your layout, not a second overlaid map.
  - At the Ruined Temple Entrance, ALWAYS include a reachable pillared pediment/portico. Choose a fresh position for this campaign,
    not the same central axis every game. Reserve a clear 5x6 patch for it near the entrance or in a connected court.
  - Reserve enough space: a shrine needs at least 5x6 tiles, a rotunda 9x9, and a grand hall a broad clear walking aisle.
  - Roof styles: stone, coffered, barrel, groin, ribbed, fan, timber, hammerbeam, boarded, gold-coffered, pendentive, squinch, domed.
    Match the description's Roman, Gothic, Byzantine or medieval idiom. Columns (doric/ionic/corinthian) and walls support the ceilings.
  - Give grand halls 5-9 tiles of clearance and side chambers 3-5. Keep rooms distinct; avoid overlaps that erase dividing walls.
  - Constructed interiors include at least one fitting architectural section/module or a shrine/sanctum/rotunda room role; natural caves, mines and lava tubes are exempt.
    Template modules are local buildings INSIDE your chosen rooms, not replacements for the complex:
    temple (colonnade, pedimented sanctum, quarter-tile steps, raised sanctuary, courtyard),
    basilica (columned nave), rotunda (columned dome), bathhouse (vaulted bays and court),
    castle (variant gatehouse|stone-keep|shell-keep|motte-bailey|concentric|watchtower), catacomb (burial chambers),
    ruins, amphitheater, theater, circus, forum, domus, villa, warehouse, insula, infrastructure (arcade).
    Give a full template module a clear chamber of at least 21x25 grid tiles; compact shrine/rotunda room roles need less.
    Usually use 0-2 full modules, with maze-like passages and side rooms around them. Not every level needs the same modules.
  - Prefer composing template SECTIONS when a whole building would overwhelm the plan. Section module types:
    portico/shrine (paired columns, entablature and pediment), colonnade (supported aisle), vaulted_bay,
    rotunda_section (dome and paired portico), sanctuary (supported raised sanctum), courtyard (open sky),
    terrace/raised_gallery (quarter-tile approach steps), staircase (two flights and a landing, default 3x16 tiles),
    cloister (default 11x13, open court with supported surrounding galleries), apsidal_chapel (11x13, curved apse and nave),
    switchback_stair (9x11, two returning flights and landings), split_raised_gallery (13x13, paired stair runs and upper wings).
    Module x/y are 0..1 positions INSIDE the selected room, width/height are grid tiles, not fractions;
    roofStyle and columnOrder select the architectural idiom. Stairs/terraces allow rise (-4.2..4.2) and cardinal direction.
    Full building modules may specify width 19-63 and height 23-79 when the chamber fits, leaving a one-cell margin.
    Sections remain bounded at 19x23. Cloisters need at least 9x9, apsidal chapels 9x11 and switchbacks 9x11
    (east/west switches those dimensions). Split raised galleries need width 13, rise -2..2 and at least
    max(9, 2*ceil(abs(rise)/0.25)+1) tiles of height for their quarter-tile stair runs. Leave the approach clear.
    Combine a portico, shrine and rotunda with your own corridors instead of using the entire temple shell.
  - Raised galleries, upper wings and lower crypts use room floor values or heightLevels plus connecting corridors.
    Keep one walkable surface per XY cell; no stacked overlapping floors. Paths and modules can provide steps and terraces.
  - All rooms must be connected. Corridors refer to zero-based room indexes and have width 2-4 grid tiles, not normalized fractions.
  - Indoor: use 2-4 distinct heightLevels and connect rooms with corridors (style L/H/V).
  - Indoor: paths between rooms should use "ramp": true where heights differ.
  - Outdoor: use a landscape heightfield, not a collection of indoor room rectangles.
  - Outdoors you are a master landscape crafter. Compose a journey, not a blank plane dotted with unrelated props:
    create near-ground detail, middle-distance discoveries and distant silhouettes. A torchlit ridge might lead past a
    broken keep to a gorge overlook, then descend by a winding trail into a lower basin. Invent your own arrangement.
    Give landforms different footprints, orientations and heights. Broad rolling hills are the normal backing terrain;
    only explicitly flat sites, wetlands, city foundations and quiet gardens should read as level ground.
  - Place ruin clusters in geographic context: a watchtower on a ridge saddle, a fort beside a pass, a shrine beneath
    a sheltered cliff, dead-tree groves along a valley. Reserve viewpoints and winding routes between discoveries.
    Open stretches provide contrast, not hundreds of barren tiles between every point of interest. Do not distribute
    everything uniformly or place all landmarks far from the starting area. The later scatter pass enriches YOUR design.
  - Select at least one fitting building module in ruined wastelands (unless the prose explicitly excludes buildings),
    plus geological and vegetation clusters. In forests, gardens or untouched wilderness, prioritize their natural suite
    instead of adding a fort everywhere. Use seeded irregular spacing and varied scale; do not stamp identical grids.
  - Outdoor toolbox: large rolling hills, ridges, mountains, flat-topped mesas, isolated buttes, hoodoo spires, stepped
    terraces, sheer cliffs, winding deep canyons, volcanic calderas and mineral/thermal basins. These are real floor-height geometry.
    Mix 2-3 broad walkable hills with more dramatic landforms when the prose allows; not every feature should be a cone.
    Grand-Canyon-like gorges, Utah-like mesas/buttes and Yellowstone-like mineral terraces are possible, translated to Tartarus.
    Keep their silhouettes and geography distinct. Natural arches use available arch props, not unsupported terrain overhangs.
    Match the biome: gardens favor gentle terraces and garden paths; forests use leafless groves and rolling hills;
    icy uplands use ridges and cliffs; volcanic regions use calderas and fitting lava props. Caves and sewers use indoor plans.
  - Also include fitting ruined buildings, forts (castle/gatehouse), keeps (castle/stone-keep), watchtowers (castle/watchtower), obelisks, rubble,
    dead-tree groves, thorn bushes, graves, altars, arches and rock faces. Use the available custom tile ids to place real objects.
    Plan clusters and landmarks along routes, not uniformly scattered clutter. The biome decoration/terrain passes add bounded
    supporting scenery afterward; do not flatten the entire heightfield or omit all planned scenery.
    Natural prop choices include eroded hoodoos, mushroom rocks, wind-carved arches, layered outcrops, cairns and talus;
    hollow logs, rootballs, buttress roots, shelf fungi and toadstool rings; fumaroles, mineral cones, basalt columns,
    lava spatter and sulfur crust; ice spires/arches, pressure ridges, glacial erratics, driftwood and reed tussocks.
    Use the available exact tile ids. Group species by local biome and shared transition zones, not a uniform global mix.
  - Outdoors: design 2-6 landforms at intentional positions with different scales, plus walking paths linking scenery clusters.
    When appropriate to the wastes, include a traversable dry gorge, ravine or basin with a trail; if water/lava is described,
    place its available pool/basin props in the low ground. Keep waters dry when the description calls for a parched landscape.
    Landform radii/positions are normalized; rise is world-height units (mountain/cliff 12-80, basin/canyon depth 7-48).
    Canyon/basin/thermal_basin rises are interpreted as depths. Angle is degrees. Keep flat plains/wetlands flat when explicitly described.
    Put ruins on usable plateaus and trails along or between landforms; concentrate rubble, trees and graves in fitting places.
    The buildings array places local architectural templates on bounded foundations at your chosen coordinates, NOT across the map.
    Allocate at least 21x25 tiles per building and link its foundation to a walking path. Keep everything else as landscape.
    Water/lava surfaces and rock faces use available custom props; do not invent unsupported fluid physics or animated waterfalls.
    Torches are welcome on ruin walls and cliff trails; do not remove their lighting as natural terrain is added.
  - Outdoor paths use widthTiles, ramp=true, and follow existing elevations. Do not bulldoze broad rectangles to floor=0;
    do not set flatten=true on trails. Only small, explicit building foundations may flatten the terrain.
    Use several linked trail segments or switchbacks for climbs; keep each segment's rise under one unit per grid tile.
    Outdoor wall/spire volumes without an explicit floor are grounded on existing terrain; ceil is their local height.
  - If Features include pillars/arches/statues/altars/broken_columns, express them via prefabs/volumes/props.
  - Columns form small, spaced colonnades with walking aisles, never a solid rectangle of one pillar per floor tile.
    Prefer pillar_cluster prefabs for small groups. A pillar volume denotes a bounded colonnade, not thousands of columns.
  - Keep values within 0..1. Avoid overlaps near the start (center-bottom).
  - If a puzzle is present, express it as volumes/prefabs/props.
JSON only.`}`;

  const result = await $.assistant.generation({ maxTokens: classification?.indoor === true ? 6144 : 4096 });
  const raw = result.content || String(result.result || '');
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    console.error("No JSON object found in blueprint response");
    return null;
  }
  const jsonString = raw.substring(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(jsonString);
    const blueprint = BlueprintDesign.enrich(DungeonGeneration.seedBlueprint(parsed, generation), {
      classification, size, generation, sceneSpec, description: roomDescription
    });
    console.info('[BlueprintDesign]', JSON.stringify({ seed: generation?.seed || null, ...blueprint.designContract }));
    return blueprint;
  } catch (e) {
    console.error("Failed to parse blueprint JSON:", e);
    return null;
  }
}

function buildDungeonFromBlueprint(dungeon, classification, blueprint, customTiles, sceneSpec) {
  const w = dungeon.layout.width;
  const h = dungeon.layout.height;
  const cells = dungeon.cells = {};
  const indoor = classification && classification.indoor === true;
  const random = dungeon.generation?.seed ? DungeonGeneration.random(dungeon.generation.seed) : Math.random;
  const chamberScale = Math.min(3, Math.max(1, Math.min(w, h) / 32));
  const baseTerrain = !indoor && dungeon.generation?.seed ? dungeon.outdoorTerrain || OutdoorTerrain.plan({
    indoor: false, biome: classification?.biome, generation: dungeon.generation }, w, h) : null;
  const terrain = baseTerrain ? OutdoorTerrain.design(baseTerrain, blueprint, w, h) : null;
  if (terrain) dungeon.outdoorTerrain = terrain;

  const baseFloor = Number.isFinite(blueprint?.base?.floor) ? blueprint.base.floor : 0;
  const baseCeil = Number.isFinite(blueprint?.base?.ceil) ? blueprint.base.ceil : 2.5;

  function hashSeedStr(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  const seed = hashSeedStr(String(blueprint?.seed || `${w}x${h}`));

  function hash2(x, y) {
    const n = Math.sin((x * 12.9898 + y * 78.233 + seed) * 43758.5453);
    return n - Math.floor(n);
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(t) { return t * t * (3 - 2 * t); }
  function noise2(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const v00 = hash2(xi, yi);
    const v10 = hash2(xi + 1, yi);
    const v01 = hash2(xi, yi + 1);
    const v11 = hash2(xi + 1, yi + 1);
    const u = smoothstep(xf);
    const v = smoothstep(yf);
    const x1 = lerp(v00, v10, u);
    const x2 = lerp(v01, v11, u);
    return lerp(x1, x2, v);
  }

  const hf = blueprint?.heightfield || {};
  const amp = Number.isFinite(hf.amplitude) ? hf.amplitude : (indoor ? 0.05 : 3.5);
  const rough = Number.isFinite(hf.roughness) ? hf.roughness : (indoor ? 0.9 : 1.1);
  const scale = Number.isFinite(hf.scale) ? hf.scale : 0.18;
  const radial = Number.isFinite(hf.radial) ? hf.radial : (indoor ? 0.0 : 0.9);
  const terrace = Number.isFinite(hf.terrace) ? hf.terrace : 0.0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let floorH = baseFloor;
      if (terrain) {
        floorH += OutdoorTerrain.heightAt(terrain, x, y);
      } else if (!indoor || amp > 0.01) {
        const nx = x * scale;
        const ny = y * scale;
        let n = (noise2(nx, ny) * 2 - 1) * rough;
        if (radial > 0) {
          const dx = x - w / 2;
          const dy = y - h / 2;
          const dist = Math.sqrt(dx * dx + dy * dy) / (Math.max(w, h) / 2);
          n -= dist * radial;
        }
        floorH += n * amp;
        if (terrace > 0.01) {
          floorH = Math.round(floorH / terrace) * terrace;
        }
      }
      cells[`${x},${y}`] = {
        tile: indoor ? 'wall' : 'floor',
        floorHeight: floorH,
        ceilHeight: floorH + baseCeil,
        feature: null
      };
    }
  }

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function toGridX(n) { return Math.max(0, Math.min(w - 1, Math.floor(clamp01(n) * w))); }
  function toGridY(n) { return Math.max(0, Math.min(h - 1, Math.floor(clamp01(n) * h))); }

  function carveRect(rect, tile, floor, ceil, localHeight) {
    const x0 = toGridX(rect.x);
    const y0 = toGridY(rect.y);
    const x1 = Math.max(x0 + 1, toGridX(rect.x + rect.w));
    const y1 = Math.max(y0 + 1, toGridY(rect.y + rect.h));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const key = `${x},${y}`;
        const cell = cells[key];
        if (!cell) continue;
        if (cell.exteriorFoundation || cell.exteriorRole || cell.architectureModuleReserved) continue;
        if (terrain && tile !== 'floor' && cell.navigationReserved) continue;
        cell.tile = tile;
        if (Number.isFinite(floor)) cell.floorHeight = floor;
        if (Number.isFinite(ceil)) cell.ceilHeight = ceil;
        else if (Number.isFinite(localHeight)) cell.ceilHeight = cell.floorHeight + Math.max(.5, localHeight);
      }
    }
  }

  function carvePath(path) {
    const from = path.from || [0.5, 0.5];
    const to = path.to || [0.5, 0.5];
    const width = Number.isFinite(path.widthTiles) ? Math.max(1, Math.min(6, Math.floor(path.widthTiles / 2))) :
      terrain ? Math.max(1, Math.min(4, Math.floor(clamp01(path.width || 0.006) * w))) :
      Math.max(1, Math.floor(clamp01(path.width || 0.06) * w));
    const x0 = toGridX(from[0]);
    const y0 = toGridY(from[1]);
    const x1 = toGridX(to[0]);
    const y1 = toGridY(to[1]);
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    const steps = Math.max(dx, dy) || 1;
    const startCell = cells[`${x0},${y0}`];
    const endCell = cells[`${x1},${y1}`];
    const startH = startCell ? startCell.floorHeight : baseFloor;
    let endH = endCell ? endCell.floorHeight : baseFloor;
    const doRamp = !!path.ramp || (!path.flatten && indoor);
    let gradeStart = 0, gradeEnd = steps;
    if (terrain) {
      let leaving = !!startCell?.outdoorFoundation;
      for (let i = 0; i <= steps; i++) {
        const c = cells[`${Math.round(lerp(x0, x1, i / steps))},${Math.round(lerp(y0, y1, i / steps))}`];
        if (leaving && c?.outdoorFoundation) { gradeStart = i; continue; }
        leaving = false;
        if (c?.outdoorFoundation) { gradeEnd = i; endH = c.floorHeight; break; }
      }
    }
    let err = dx - dy;
    let x = x0;
    let y = y0;
    let step = 0;
    while (true) {
      for (let oy = -width; oy <= width; oy++) {
        for (let ox = -width; ox <= width; ox++) {
          const key = `${x + ox},${y + oy}`;
          const cell = cells[key];
          if (!cell) continue;
          if (cell.exteriorFoundation || cell.exteriorRole || cell.architectureModuleReserved) continue;
          cell.tile = 'floor';
          if (terrain && (path.flatten || doRamp)) {
            // Grade a narrow trail at local elevation, not a broad trench at global zero.
            const t = Math.max(0, Math.min(1, (step - gradeStart) / Math.max(1, gradeEnd - gradeStart)));
            cell.floorHeight = cell.outdoorFoundation ? cell.floorHeight : lerp(startH, endH, t);
            cell.ceilHeight = cell.floorHeight + baseCeil;
            cell.navigationReserved = true;
            cell.terrainRole = 'trail';
          } else if (path.flatten) {
            cell.floorHeight = baseFloor;
            cell.ceilHeight = baseFloor + baseCeil;
          } else if (doRamp) {
            const t = steps > 0 ? step / steps : 0;
            cell.floorHeight = lerp(startH, endH, t);
            cell.ceilHeight = cell.floorHeight + baseCeil;
          }
        }
      }
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
      step++;
    }
  }

  function buildIndoorFromPlan(plan) {
    plan = (typeof TempleComplex !== 'undefined' ? TempleComplex : null)?.augment(plan, dungeon.generation || sceneSpec?.generation) || plan;
    IndoorBlueprint.build(dungeon, plan, { floor: baseFloor, ceil: baseCeil, architecture: sceneSpec?.architecture,
      cavernVillage: sceneSpec?.worldContext?.village?.container === 'vast-cavern',
      coveredStorey: sceneSpec?.worldContext?.fortifiedFloor?.stairs?.includes('up') });
    console.info('[IndoorLayout]', JSON.stringify({ geoKey: dungeon.geoKey || null, ...dungeon.indoorLayout }));
  }

  function addPillar(x, y, height) {
    const key = `${x},${y}`;
    const cell = cells[key];
    if (!cell || cell.tile !== 'floor' || cell.navigationReserved || cell.architectureModuleReserved || cell.exit || cell.door || cell.interactable ||
        dungeon.spatialAnchors?.centerAisleKeys?.includes(key)) return;
    cell.tile = 'pillar';
    cell.ceilHeight = (Number.isFinite(cell.floorHeight) ? cell.floorHeight : baseFloor) + (Number.isFinite(height) ? height : baseCeil);
  }

  function addMountain(cx, cy, radius, height) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > radius) continue;
        if (cells[`${x},${y}`]?.exteriorFoundation || cells[`${x},${y}`]?.exteriorRole) continue;
        const t = 1 - dist / radius;
        const key = `${x},${y}`;
        const cell = cells[key];
        if (!cell) continue;
        cell.floorHeight += t * height;
        cell.ceilHeight = cell.floorHeight + baseCeil;
      }
    }
  }

  function applyRoomsAndPaths() {
    if (!indoor && Array.isArray(blueprint?.buildings)) for (const building of blueprint.buildings.slice(0, 4)) {
      if (!building || ![building.x, building.y, building.w, building.h].every(Number.isFinite) || building.w <= 0 || building.h <= 0) continue;
      const bw = Math.max(3, Math.min(63, Math.floor(building.w * w))), bh = Math.max(3, Math.min(79, Math.floor(building.h * h)));
      const bx = Math.max(1, Math.min(w - bw - 1, Math.floor(building.x * w)));
      const by = Math.max(1, Math.min(h - bh - 1, Math.floor(building.y * h)));
      const elevation = cells[`${bx + Math.floor(bw / 2)},${by + Math.floor(bh / 2)}`].floorHeight;
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) {
        Object.assign(cells[`${x},${y}`], { tile: 'floor', floorHeight: elevation, ceilHeight: elevation + baseCeil, outdoorFoundation: true });
      }
    }
    if (Array.isArray(blueprint?.rooms)) {
      blueprint.rooms.forEach((r, idx) => {
        let roomFloor = Number.isFinite(r.floor) ? r.floor : baseFloor;
        if (indoor && !Number.isFinite(r.floor)) {
          const levels = [-1.0, -0.5, 0, 0.5, 1.0];
          roomFloor = baseFloor + levels[(seed + idx) % levels.length];
        }
        const roomCeil = Number.isFinite(r.ceil) ? r.ceil : roomFloor + baseCeil;
        carveRect(r, 'floor', terrain && !r.flatten ? undefined : roomFloor, terrain && !r.flatten ? undefined : roomCeil);
      });
    }

    if (Array.isArray(blueprint?.paths)) {
      blueprint.paths.forEach(carvePath);
    }
  }

  function applyBlueprintFeatures() {
    const customMap = {};
    if (Array.isArray(customTiles)) {
      customTiles.forEach(t => {
        if (!t) return;
        if (t.type) customMap[t.type] = t.name || `custom_${t.type}`;
        if (t.name) customMap[t.name] = t.name;
      });
    }

    const resolveTileName = (tile) => {
      if (!tile) return 'wall';
      const raw = String(tile);
      const key = raw.toLowerCase();
      if (customMap[key]) return customMap[key];
      const singular = key.endsWith('s') ? key.slice(0, -1) : key;
      if (customMap[singular]) return customMap[singular];
      return raw;
    };

    if (Array.isArray(blueprint?.volumes)) {
      blueprint.volumes.forEach(v => {
        const tile = resolveTileName(typeof v.tile === 'string' ? v.tile : 'wall');
        if (tile === 'pillar') {
          const report = BlueprintPillars.apply(dungeon, { ...v, tile,
            floor: Number.isFinite(v.floor) ? v.floor : baseFloor,
            ceil: Number.isFinite(v.ceil) ? v.ceil : baseFloor + baseCeil });
          console.info('[BlueprintPillars]', JSON.stringify({ geoKey: dungeon.geoKey || null, ...report }));
          return;
        }
        const grounded = terrain && !Number.isFinite(v.floor);
        carveRect(v, tile, grounded ? undefined : Number.isFinite(v.floor) ? v.floor : baseFloor,
          grounded ? undefined : Number.isFinite(v.ceil) ? v.ceil : baseFloor + baseCeil,
          grounded ? Number.isFinite(v.ceil) ? v.ceil : baseCeil : undefined);
      });
    }

    if (Array.isArray(blueprint?.prefabs)) {
      blueprint.prefabs.forEach(p => {
        const px = toGridX(p.x || 0.5);
        const py = toGridY(p.y || 0.5);
        const pw = Math.max(1, Math.floor(clamp01(p.w || 0.1) * w));
        const ph = Math.max(1, Math.floor(clamp01(p.h || 0.1) * h));
        const height = Number.isFinite(p.height) ? p.height : baseCeil;
        switch (String(p.type || '').toLowerCase()) {
          case 'pillar_cluster': {
            const count = Math.max(2, Math.min(6, Math.floor(p.count || 3)));
            for (let i = 0; i < count; i++) {
              const ox = px + Math.floor((random() - 0.5) * pw);
              const oy = py + Math.floor((random() - 0.5) * ph);
              addPillar(ox, oy, height);
            }
            break;
          }
          case 'arch': {
            addPillar(px - Math.floor(pw / 3), py, height);
            addPillar(px + Math.floor(pw / 3), py, height);
            break;
          }
          case 'platform': {
            carveRect({ x: p.x, y: p.y, w: p.w, h: p.h }, 'floor', baseFloor + Math.max(0.2, height * 0.2), baseFloor + height);
            break;
          }
          case 'ramp': {
            carvePath({
              from: [p.x || 0.4, p.y || 0.6],
              to: [p.x || 0.6, p.y || 0.4],
              width: 0.05,
              flatten: false
            });
            break;
          }
          case 'spire': {
            carveRect({ x: p.x, y: p.y, w: p.w || 0.05, h: p.h || 0.05 }, 'wall',
              terrain ? undefined : baseFloor, terrain ? undefined : baseFloor + height * 1.6, terrain ? height * 1.6 : undefined);
            break;
          }
          case 'ruin_wall': {
            carveRect({ x: p.x, y: p.y, w: p.w || 0.2, h: p.h || 0.05 }, 'wall',
              terrain ? undefined : baseFloor, terrain ? undefined : baseFloor + height, terrain ? height : undefined);
            break;
          }
          case 'mountain': {
            addMountain(px, py, Math.max(2, Math.floor(pw / 2)), Math.max(0.5, height));
            break;
          }
        }
      });
    }

    if (Array.isArray(blueprint?.props)) {
      blueprint.props.forEach(p => {
        const type = p.type;
        if (!type) return;
        const tileName = customMap[type] || customMap[String(type).replace(/^custom_/, '')];
        if (!tileName) return;
        const x = toGridX(p.x || 0.5);
        const y = toGridY(p.y || 0.5);
        const key = `${x},${y}`;
        const cell = cells[key];
        if (!cell || cell.tile !== 'floor' || cell.navigationReserved || cell.architectureModuleReserved || cell.exit || cell.door || cell.interactable) return;
        cell.tile = tileName;
        cell.feature = tileName;
      });
    }

    const featureList = Array.isArray(classification?.features)
      ? classification.features
      : (Array.isArray(blueprint?.features) ? blueprint.features : []);
    const wantsPillars = featureList.some(f => String(f).toLowerCase() === 'pillars');
    const hasPillars = Object.values(cells).some(cell => cell && cell.tile === 'pillar');
    if (indoor && wantsPillars && !hasPillars) {
      const sx = Number.isFinite(dungeon.start?.x) ? dungeon.start.x : Math.floor(w / 2);
      const sy = Number.isFinite(dungeon.start?.y) ? dungeon.start.y : Math.floor(h / 2);
      const candidates = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const key = `${x},${y}`;
          const cell = cells[key];
          if (!cell || cell.tile !== 'floor' || cell.architectureModuleReserved || dungeon.spatialAnchors?.centerAisleKeys?.includes(key)) continue;
          if (Math.abs(x - sx) <= 1 && Math.abs(y - sy) <= 1) continue;
          const north = cells[`${x},${y - 1}`];
          const south = cells[`${x},${y + 1}`];
          const west = cells[`${x - 1},${y}`];
          const east = cells[`${x + 1},${y}`];
          if (!north || !south || !west || !east) continue;
          if (north.tile !== 'floor' || south.tile !== 'floor' || west.tile !== 'floor' || east.tile !== 'floor') continue;
          candidates.push({ x, y, score: hash2(x, y) });
        }
      }
      candidates.sort((a, b) => b.score - a.score);
      const targetCount = Math.max(2, Math.min(6, Math.floor((w * h) / 200)));
      for (let i = 0; i < Math.min(targetCount, candidates.length); i++) {
        const c = candidates[i];
        addPillar(c.x, c.y, baseCeil);
      }
    }
  }

  function applySafeSpawnZone() {
    const sx = dungeon.start.x;
    const sy = dungeon.start.y;
    for (let y = Math.max(0, sy - 1); y <= Math.min(h - 1, sy + 1); y++) {
      for (let x = Math.max(0, sx - 1); x <= Math.min(w - 1, sx + 1); x++) {
        const key = `${x},${y}`;
        const cell = cells[key];
        if (!cell) continue;
        cell.tile = 'floor';
        if (!Number.isFinite(cell.floorHeight)) cell.floorHeight = baseFloor;
        cell.ceilHeight = (Number.isFinite(cell.floorHeight) ? cell.floorHeight : baseFloor) + baseCeil;
      }
    }
  }

  if (indoor) {
    buildIndoorFromPlan(blueprint?.indoorPlan || { rooms: blueprint?.rooms, corridors: blueprint?.paths });
    if (sceneSpec?.worldContext?.village?.container === 'vast-cavern') {
      applySafeSpawnZone();
      buildSceneExteriorSites(dungeon, sceneSpec);
    }
    applyBlueprintFeatures();
    applySafeSpawnZone();
    return;
  }

  applyRoomsAndPaths();
  if (sceneSpec) {
    applySafeSpawnZone();
    console.info('[SceneExteriorSites]', dungeon.geoKey, JSON.stringify(buildSceneExteriorSites(dungeon, sceneSpec)));
  }
  applyBlueprintFeatures();

  // Convert steep slopes into walls for outdoor cliffs
  if (!indoor) {
    const diffThreshold = terrain ? 1.35 : 0.45;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const key = `${x},${y}`;
        const cell = cells[key];
        if (!cell) continue;
        if (cell.tile !== 'floor' || cell.feature || cell.navigationReserved) continue;
        const neighbors = [
          cells[`${x+1},${y}`],
          cells[`${x-1},${y}`],
          cells[`${x},${y+1}`],
          cells[`${x},${y-1}`],
        ].filter(Boolean);
        let maxDiff = 0;
        for (const n of neighbors) {
          const diff = Math.abs((n.floorHeight || 0) - (cell.floorHeight || 0));
          if (diff > maxDiff) maxDiff = diff;
        }
        if (maxDiff > diffThreshold) {
          cell.tile = 'wall';
          cell.terrainRole = 'cliff';
          cell.ceilHeight = cell.floorHeight + baseCeil + 1.0;
        }
      }
    }
  }

  // Guaranteed safe spawn zone (prevents starting inside walls)
  applySafeSpawnZone();
  if (terrain && typeof OutdoorTerrain.decorate === 'function') {
    console.info('[OutdoorDressing]', JSON.stringify({ geoKey: dungeon.geoKey || null,
      ...OutdoorTerrain.decorate(dungeon, classification) }));
  }
}

async function runDungeonTestingMode($, updatedGameConsole, roomNameDatabaseString, broadcast) {
  const roomDescription = updatedGameConsole.match(/Room Description: ([^\n]+)/)?.[1]?.trim() || 'A forgotten chamber in Tartarus';
  const puzzleInRoom = updatedGameConsole.match(/Puzzle in Room: ([^\n]+)/)?.[1]?.trim() || 'None';

  let currentX = 0;
  let currentY = 0;
  let currentZ = 0;
  const coordMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
  if (coordMatch) {
    currentX = parseInt(coordMatch[1], 10);
    currentY = parseInt(coordMatch[2], 10);
    currentZ = parseInt(coordMatch[3], 10);
  }

  const geoCoords = { x: currentX, y: currentY, z: currentZ };
  const geoKey = `${geoCoords.x},${geoCoords.y},${geoCoords.z}`;

  const turnsMatch = updatedGameConsole.match(/Turns:\s*(\d+)/);
  const turns = turnsMatch ? parseInt(turnsMatch[1], 10) : null;
  const isFirstTurn = turns === 0;

  const lastCoords = sharedState.getLastCoords && sharedState.getLastCoords();
  const lastGeoKey =
    lastCoords &&
    typeof lastCoords.x === "number" &&
    typeof lastCoords.y === "number" &&
    typeof lastCoords.z === "number"
      ? `${lastCoords.x},${lastCoords.y},${lastCoords.z}`
      : null;

  const isNewGeoRoom =
    isFirstTurn ||
    !lastGeoKey ||
    geoKey !== lastGeoKey;

  let dungeon = null;
  let roomNameDbString = roomNameDatabaseString;

  try {
    const roomNameDatabasePlain = JSON.parse(roomNameDbString || "{}");
    const startKey = "0,0,0";
    const startRoom = roomNameDatabasePlain[startKey];
    let outsideKey = null;
    if (startRoom && !WorldSetting.current()) {
      startRoom.indoor = startRoom.isIndoor = true;
      startRoom.isOutdoor = false;
      startRoom.classification = { ...startRoom.classification, indoor: true, biome: 'temple' };
      roomNameDbString = JSON.stringify(roomNameDatabasePlain);
    }

    if (startRoom && !WorldSetting.current() && startRoom.exits && typeof startRoom.exits === "object") {
      const exitDirs = Object.keys(startRoom.exits);
      if (exitDirs.length > 0) {
        const firstDir = exitDirs[0];
        const exitInfo = startRoom.exits[firstDir];
        if (exitInfo && exitInfo.targetCoordinates) {
          outsideKey = exitInfo.targetCoordinates;
        }
      }
    }

    if (!outsideKey && !WorldSetting.current()) {
      const exitsLine = updatedGameConsole.match(/Exits:\s*([^\n]+)/)?.[1] || "";
      const roomExitsArray = exitsLine.split(",").map(s => s.trim()).filter(Boolean);
      if (roomExitsArray.length > 0 && currentX === 0 && currentY === 0 && currentZ === 0) {
        const directionMap = {
          north: { x: 0, y: 1, z: 0 },
          south: { x: 0, y: -1, z: 0 },
          east: { x: 1, y: 0, z: 0 },
          west: { x: -1, y: 0, z: 0 },
          northeast: { x: 1, y: 1, z: 0 },
          southeast: { x: 1, y: -1, z: 0 },
          northwest: { x: -1, y: 1, z: 0 },
          southwest: { x: -1, y: -1, z: 0 },
          up: { x: 0, y: 0, z: 1 },
          down: { x: 0, y: 0, z: -1 }
        };
        const firstDir = roomExitsArray[0];
        const offset = directionMap[firstDir] || { x: 0, y: 0, z: 0 };
        outsideKey = coordinatesToString({
          x: currentX + offset.x,
          y: currentY + offset.y,
          z: currentZ + offset.z
        });
      }
    }

    if (outsideKey && outsideKey !== startKey) {
      const outsideRoom = roomNameDatabasePlain[outsideKey] || {};
      outsideRoom.indoor = false;
      outsideRoom.isIndoor = false;
      outsideRoom.isOutdoor = true;
      if (!outsideRoom.classification || typeof outsideRoom.classification !== "object") {
        outsideRoom.classification = {};
      }
      outsideRoom.classification.indoor = false;
      roomNameDatabasePlain[outsideKey] = outsideRoom;
      roomNameDbString = JSON.stringify(roomNameDatabasePlain, null, 2);
      if (sharedState.setRoomNameDatabase) {
        sharedState.setRoomNameDatabase(roomNameDbString);
      }
    }
  } catch (e) {
    console.error('Failed to enforce first-exit outdoor rule in dungeon test mode:', e);
  }

  if (isNewGeoRoom && roomDescription) {
    console.log('Dungeon testing mode: building dungeon for', geoKey);
    const { generateSpriteFromStyle } = require('../assets/renderSprite_poke.js');

    const geoKeyString = `${geoCoords.x},${geoCoords.y},${geoCoords.z}`;
    let forcedIndoor = geoKeyString === '0,0,0' ? (WorldSetting.startRoomProfile()?.indoor ?? true) : null;
    try {
      const db = JSON.parse(roomNameDbString || "{}");
      const entry = db[geoKeyString];
      if (forcedIndoor === null && entry && typeof entry.indoor === 'boolean') {
        forcedIndoor = entry.indoor;
      }
    } catch (e) {
      console.error('Failed to read indoor flag from roomNameDatabase:', e);
    }

    let classification = await classifyDungeon(roomDescription);
    console.log('Dungeon classification (raw):', classification);

    if (forcedIndoor !== null) {
      classification = classification || {};
      classification.indoor = forcedIndoor;
      console.log('Dungeon classification (after indoor override):', classification.indoor);
    }

    try {
      let db = JSON.parse(roomNameDbString || "{}");
      const cachedClassification = db[geoKeyString]?.classification;
      if (!cachedClassification || cachedClassification.indoor === null || cachedClassification.biome === null) {
        classification = await classifyDungeon(roomDescription);
        console.log('Re-classified incomplete room:', geoKeyString);
      } else {
        classification = cachedClassification;
        console.log('Using cached classification for re-visited room:', geoKeyString);
      }

      if (forcedIndoor !== null) {
        classification = classification || {};
        classification.indoor = forcedIndoor;
        console.log('Classification after indoor override:', classification.indoor);
      }

      db[geoKeyString] = db[geoKeyString] || {};
      if (geoKeyString === '0,0,0') Object.assign(classification,WorldSetting.startRoomProfile()?.classification || {biome:'temple'});
      db[geoKeyString].classification = {
        ...(db[geoKeyString].classification || {}),
        ...classification
      };
      db[geoKeyString].indoor = classification.indoor;

      roomNameDbString = JSON.stringify(db, null, 2);
      if (sharedState.setRoomNameDatabase) {
        sharedState.setRoomNameDatabase(roomNameDbString);
      }
      console.log('Persisted classification for', geoKeyString, ':', JSON.stringify(db[geoKeyString].classification, null, 2));
    } catch (persistErr) {
      console.error('Failed to persist classification for', geoKeyString, ':', persistErr);
    }

    // Room text is the source of truth: parse name/description/exits/objects into a scene spec
  // that overrides the classifier wherever the text is explicit.
  const sceneSpec = buildSceneSpec(sceneInputFromConsole(updatedGameConsole, {
    coords: geoCoords,
    indoorHint: forcedIndoor !== null ? forcedIndoor : undefined
  }));
  if (geoKey === '0,0,0') { const start=WorldSetting.startRoomProfile(); sceneSpec.indoor=start?.indoor ?? true;sceneSpec.biome=start?.classification.biome || 'temple'; }
  classification = applySceneSpecToClassification(sceneSpec, classification);
  if (typeof classification.indoor === 'boolean') sceneSpec.indoor = classification.indoor;
  DungeonGeneration.prepare(sceneSpec, classification, sharedState.getDungeonRunId());
  console.log('[SceneSpec]', geoKey, describeSceneSpec(sceneSpec));
  attachSceneWorldContext(sceneSpec, roomNameDbString, sharedState, updatedGameConsole);
  try {
    const levelSpec = await getLevelSpec({ ...sceneSpec.source, ...(sceneSpec.indoor&&sceneSpec.biome==='temple'?{architectureHint:'temple'}:{}) });
    applyLevelSpecToScene(sceneSpec, levelSpec);
    console.log('[LevelSpec]', geoKey, levelSpec.source, levelSpec.architecture, levelSpec.structures.map(x => `${x.count}x ${x.name} (${x.shape}/${x.placement})`).join(', '));
  } catch (e) { console.warn('[LevelSpec] failed', e.message); }

  DungeonGeneration.varyPalette(sceneSpec);
  sceneSpec.outdoorTerrain = OutdoorTerrain.plan(sceneSpec, sceneSpec.generation.gridSize);
  prepareSceneGeography(sceneSpec, roomNameDbString);
  prepareSceneExteriors(sceneSpec, roomNameDbString, { seed: sharedState.getDungeonRunId(), enabled: process.env.HOLODEK_SCENE_EXTERIORS !== '0' });
  sceneSpec.puzzleMechanism = JSON.parse(roomNameDbString || '{}')[geoKey]?.puzzleMechanism || null;
  LivingEnvironments.enrichSceneSpec(sceneSpec);
  prepareSceneVegetation(sceneSpec, { enabled: process.env.HOLODEK_SCENE_VEGETATION !== '0' });
  prepareSceneBiomeProps(sceneSpec, { enabled: process.env.HOLODEK_BIOME_PROPS !== '0', vegetation: process.env.HOLODEK_SCENE_VEGETATION !== '0' });
  require('./fortifiedDecor').prepare(sceneSpec);

  const isOutdoor = classification && classification.indoor === false;
    const size = sceneSpec.generation.gridSize;

    const startX = Math.floor(size / 2);
    const startY = size - Math.floor(size / 4);

    const visualStyle = applySceneSpecToVisualStyle(sceneSpec, await generateRoomVisualStyle($, roomDescription, geoKey, classification));
    if (!visualStyle) {
      console.error("Could not generate style JSON. Using fallback.");
    }

    const requiredCustomTypes = Array.isArray(classification?.features)
      ? classification.features
          .map(f => String(f).toLowerCase())
          .map(f => (f === 'altars' ? 'altar' : f === 'statues' ? 'statue' : f === 'arches' ? 'arch' : f))
          .filter(f => !['pillars', 'mountains'].includes(f))
      : [];
    let customTiles = [];
    customTiles = await generateCustomTiles($, roomDescription, puzzleInRoom, isOutdoor, Array.from(new Set([...requiredCustomTypes, ...sceneRequiredCustomTypes(sceneSpec)])));
    customTiles = customTiles.filter(tile => !LivingEnvironments.isReservedScenery(sceneSpec.puzzleMechanism, tile));
    console.log('[Custom Tiles] Generated:', customTiles);

    const blueprint = await generateDungeonBlueprint(
      $,
      roomDescription,
      puzzleInRoom,
      classification,
      size,
      customTiles,
      sceneSpec.generation,
      sceneSpec
    );

    let lighting = (visualStyle && visualStyle.lighting) ? visualStyle.lighting : {
      dir: "NW",
      elevation: 0.6,
      intensity: 0.6,
      color: "#FFFFFF"
    };
    try {
      const db = JSON.parse(roomNameDbString || "{}");
      const entry = db[geoKeyString] || {};
      if (entry.lighting) {
        lighting = entry.lighting;
      } else {
        entry.lighting = lighting;
      }
      if (blueprint) {
        entry.blueprint = blueprint;
      }
      db[geoKeyString] = entry;
      roomNameDbString = JSON.stringify(db, null, 2);
      if (sharedState.setRoomNameDatabase) {
        sharedState.setRoomNameDatabase(roomNameDbString);
      }
    } catch (e) {
      console.error('Failed to persist lighting for', geoKeyString, e);
    }

    dungeon = {
      layout: { width: size, height: size },
      generation: sceneSpec.generation,
      outdoorTerrain: sceneSpec.outdoorTerrain,
      start: { x: startX, y: startY },
      tiles: {},
      cells: {},
      classification,
      visualStyle,
      blueprint,
      lighting,
      skyTop: classification && classification.indoor === false && classification.skyTop
        ? classification.skyTop
        : undefined,
      skyBot: classification && classification.indoor === false && classification.skyBot
        ? classification.skyBot
        : undefined
    };

    dungeon.tiles.floor = {
      url: generateSpriteFromStyle(visualStyle && visualStyle.floorPalette ? { ...visualStyle, palette: visualStyle.floorPalette } : visualStyle, "floor", `${geoKey}_floor`)
    };
    dungeon.tiles.wall = {
      url: generateSpriteFromStyle(visualStyle, "wall", `${geoKey}_wall`)
    };
    dungeon.tiles.torch = {
      url: generateSpriteFromStyle(visualStyle, "torch", `${geoKey}_torch`)
    };
    dungeon.tiles.door = {
      url: generateSpriteFromStyle(visualStyle, "door", `${geoKey}_door`)
    };
    dungeon.tiles.pillar = {
      url: generateSpriteFromStyle(visualStyle, "pillar", `${geoKey}_pillar`),
      spriteSpec: {
        profile: 'cylinder',
        depth: 0.8,
        heightRatio: 1.0,
        baseWidth: 0.5,
        gridWidth: 0.5,
        collisionRadius: 0.09,
        detail: {
          bandCount: 3,
          grooveCount: 6,
          grooveDepth: 0.25,
          taper: 0.06,
          baseHeight: 0.18,
          capHeight: 0.12,
          baseFlare: 0.12,
          capFlare: 0.1,
          wear: 0.25,
          chips: 0.2,
          cracks: 0.2,
          noise: 0.3,
          skin: 'mosaic',
          skinStrength: 0.35,
          carving: 'runes',
          accentColor: null,
          accentStrength: 0
        }
      }
    };

    customTiles.forEach((tile, i) => {
      if (!tile || !tile.type) return;
      const tileName = `custom_${tile.type}_${i}`;
      tile.name = tileName;
      const style = {
        palette: visualStyle && visualStyle.palette ? visualStyle.palette : undefined,
        procedure: tile.procedure || {},
        spriteSpec: tile.spriteSpec || null
      };
      dungeon.tiles[tileName] = {
        url: generateSpriteFromStyle(style, `custom_${tile.type}`, require('./roomVisualAssets').spriteName(`${geoKey}_${tileName}`)),
        spriteSpec: tile.spriteSpec || {
          profile: 'flat',
          depth: 0.5,
          heightRatio: 0.9,
          baseWidth: 0.6,
          gridWidth: 0.6,
          detail: {
            bandCount: 0,
            grooveCount: 0,
            grooveDepth: 0.1,
            taper: 0,
            baseHeight: 0.1,
            capHeight: 0.08,
            baseFlare: 0.05,
            capFlare: 0.05,
            wear: 0.2,
            chips: 0.15,
            cracks: 0.15,
            noise: 0.25,
            skin: '',
            skinStrength: 0,
            carving: '',
            accentColor: null,
            accentStrength: 0
          }
        }
      };
    });
    dungeon.geoKey = geoKey;
    try {
      const sceneGfx = applySceneGraphics(dungeon, sceneSpec, { geoKey, customTiles });
      customTiles = dungeon.customTiles;
      console.log('[SceneGfx]', geoKey, JSON.stringify(sceneGfx));
    } catch (e) {
      console.error('[SceneGfx] graphics failed, keeping LLM sprites:', e);
    }

    logDungeonConstruction('scene-graphics', dungeon);
    if (blueprint) {
      buildDungeonFromBlueprint(dungeon, classification, blueprint, customTiles, sceneSpec);
    } else if (classification && classification.indoor === false) {
      buildOutdoorLayout(dungeon, classification, customTiles, sceneSpec);
    } else {
      buildIndoorLayout(dungeon, classification);
    }

    logDungeonConstruction('layout', dungeon);
    applySceneArchitecture(dungeon, sceneSpec, { enabled: process.env.HOLODEK_SCENE_ARCHITECTURE !== '0' });
    require('./fortifiedStairs').install(dungeon, sceneSpec);
    applySceneGeography(dungeon, sceneSpec, { enabled: process.env.HOLODEK_SCENE_GEOGRAPHY !== '0' });
    logDungeonConstruction('geography', dungeon);
    console.info('[SceneExteriorSites]', geoKey, JSON.stringify(buildSceneExteriorSites(dungeon, sceneSpec)));
    logDungeonConstruction('architecture', dungeon);
    try {
      const cellsArray = [];
      for (const [key, cell] of Object.entries(dungeon.cells || {})) {
        const comma = key.indexOf(',');
        if (comma <= 0) continue;
        const x = Number(key.slice(0, comma));
        const y = Number(key.slice(comma + 1));
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        cellsArray.push({ x, y, ...cell });
      }
      const tileCounts = cellsArray.reduce((acc, cell) => {
        const t = cell.tile || 'floor';
        acc[t] = (acc[t] || 0) + 1;
        return acc;
      }, {});
      const specialTiles = cellsArray.filter((cell) => {
        const t = cell.tile || '';
        return t === 'pillar' || (t.startsWith && t.startsWith('custom_'));
      });
      const volumeTiles = cellsArray.filter((cell) => {
        const t = cell.tile || '';
        return t === 'pillar' || t === 'altar' || t === 'statue' || t === 'broken_columns';
      });
      console.log('[DungeonTest] blueprint volumes:', JSON.stringify(blueprint?.volumes || []));
      console.log('[DungeonTest] blueprint prefabs:', JSON.stringify(blueprint?.prefabs || []));
      console.log('[DungeonTest] tile counts:', JSON.stringify(tileCounts));
      console.log('[DungeonTest] pillar/custom tiles:', JSON.stringify(specialTiles));
      console.log('[DungeonTest] pillar/altar/statue/broken_columns tiles:', JSON.stringify(volumeTiles));
    } catch (err) {
      console.warn('[DungeonTest] Failed to log dungeon cells:', err);
    }

    for (let y = 1; y < dungeon.layout.height - 1; y++) {
      for (let x = 1; x < dungeon.layout.width - 1; x++) {
        const key = `${x},${y}`;
        const cell = dungeon.cells[key];
        if (!cell || cell.tile !== "wall" || cell.architectureRole || cell.exteriorRole) continue;
        const N = dungeon.cells[`${x},${y-1}`];
        const S = dungeon.cells[`${x},${y+1}`];
        const E = dungeon.cells[`${x+1},${y}`];
        const W = dungeon.cells[`${x-1},${y}`];
        if (N?.tile === "floor" && S?.tile === "floor" && Math.random() < 0.07) {
          cell.tile = "door";
          cell.door = { isDoor: true, isOpen: false };
        }
        if (E?.tile === "floor" && W?.tile === "floor" && Math.random() < 0.07) {
          cell.tile = "door";
          cell.door = { isDoor: true, isOpen: false };
        }
      }
    }

    logDungeonConstruction('doors', dungeon);
    for (let y = 1; y < dungeon.layout.height - 1; y++) {
      for (let x = 1; x < dungeon.layout.width - 1; x++) {
        const key = `${x},${y}`;
        const cell = dungeon.cells[key];
        if (!cell || cell.tile !== "wall" || cell.exteriorRole) continue;
        const N = dungeon.cells[`${x},${y-1}`];
        const S = dungeon.cells[`${x},${y+1}`];
        const E = dungeon.cells[`${x+1},${y}`];
        const W = dungeon.cells[`${x-1},${y}`];
        const floorNeighbors = [N, S, E, W].filter(n => n && n.tile === "floor").length;
        if (floorNeighbors === 0) continue;
        if (Math.random() < 0.10) {
          cell.tile = "torch";
          cell.feature = "torch";
        }
      }
    }

    logDungeonConstruction('torch-walls', dungeon);
    dungeon.cells[`${dungeon.start.x},${dungeon.start.y}`].tile = "floor";
    try {
      applySceneRoofs(dungeon, sceneSpec);
      require('./fortifiedDecor').cover(dungeon, sceneSpec);
      logDungeonConstruction('roof-structure', dungeon);
      const placement = placeSceneLandmarks(dungeon, sceneSpec);
      console.log('[SceneGfx] landmarks placed', geoKey, JSON.stringify(placement));
      console.log('[SceneGfx] objects placed', geoKey, JSON.stringify(placeSceneObjects(dungeon, sceneSpec)));
      DungeonExits.install(dungeon, sceneSpec.exits);
      console.info('[SceneExteriors]', geoKey, JSON.stringify(applySceneExteriors(dungeon, sceneSpec)));
      console.info('[SceneVegetation]', geoKey, JSON.stringify(applySceneVegetation(dungeon, sceneSpec)));
      console.info('[SceneBiomeProps]', geoKey, JSON.stringify(applySceneBiomeProps(dungeon, sceneSpec))); if (typeof CityScenery !== 'undefined') console.info('[CityScenery]', geoKey, JSON.stringify(CityScenery.apply(dungeon, sceneSpec, CityScenery.citySiteFor(sharedState, geoKey)))); if (typeof WastelandPyramids !== 'undefined') console.info('[WastelandPyramids]', geoKey, JSON.stringify(WastelandPyramids.apply(dungeon, sceneSpec, geoKey)));
    } catch (e) {
      console.error('[SceneGfx] landmark placement failed:', e);
    }

    dungeon.puzzleBuildReport = LivingEnvironments.install(dungeon, sceneSpec);
    dungeon.surfaceArtReport = applySurfaceArt(dungeon,sceneSpec);
    console.info('[PuzzleConstruction]', geoKey, JSON.stringify(dungeon.puzzleBuildReport));
    logDungeonConstruction('landmarks-and-objects', dungeon);
    dungeon.sceneSpec = sceneSpec;
    dungeon.sceneCheck = checkSceneAgainstDungeon(sceneSpec, dungeon);
    console.log('[SceneSpec] prose check', geoKey, JSON.stringify(dungeon.sceneCheck));
    roomNameDbString = storeSceneSpecInRoomDb(roomNameDbString, geoKey, sceneSpec);
    updatedGameConsole = await require('./secretRoomLoot').prepare($, sharedState, dungeon, updatedGameConsole);
    roomNameDbString = sharedState.getRoomNameDatabase();
    await require('./roomHazardAuthoring').prepare($, dungeon, { runId: sharedState.getDungeonRunId() });
    const finalDungeon = finalizeRoomDungeon(geoKey, dungeon, customTiles);
    dungeon = finalDungeon;
    sharedState.setRoomDungeon(geoCoords, finalDungeon, finalDungeon.customTiles || []);
    sharedState.setLastCoords(geoCoords);
    broadcast({ type: 'dungeonLoaded', geoKey, dungeon: finalDungeon });
  }

  const content = dungeon
    ? `Dungeon testing mode: loaded ${geoKey}`
    : 'Dungeon testing mode: no new room';

  return {
    content,
    updatedGameConsole,
    roomNameDatabaseString: roomNameDbString,
    dungeon
  };
}

function buildIndoorLayout(dungeon, classification) {
  const w = dungeon.layout.width;
  const h = dungeon.layout.height;
  const cells = dungeon.cells;
  const random = dungeon.generation?.seed ? DungeonGeneration.random(dungeon.generation.seed) : Math.random;
  const chamberScale = Math.min(3, Math.max(1, Math.min(w, h) / 32));

  // ------------------------------
  // 1. Init everything as solid wall
  // ------------------------------
  const BASE_WALL_FLOOR = 0;
  const BASE_WALL_CEIL  = 2.5; // a bit taller indoors

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const key = `${x},${y}`;
      cells[key] = {
        tile: 'wall',
        floorHeight: BASE_WALL_FLOOR,
        ceilHeight: BASE_WALL_CEIL,
        feature: null
      };
    }
  }

  const rooms = [];
  const roomCount = Math.min(10, 4 + Math.floor((w * h) / 256));

  // ------------------------------
  // 2. First room around dungeon.start (player spawn)
  //    → force this to height level 0
  // ------------------------------
  const firstRoomSize = {
    w: Math.floor((4 + random() * 4) * chamberScale),
    h: Math.floor((4 + random() * 4) * chamberScale)
  };
  const firstRoom = {
    x: Math.max(1, dungeon.start.x - Math.floor(firstRoomSize.w / 2)),
    y: Math.max(1, dungeon.start.y - Math.floor(firstRoomSize.h / 2)),
    w: firstRoomSize.w,
    h: firstRoomSize.h
  };
  rooms.push(firstRoom);

  // ------------------------------
  // 3. Random additional rooms with 1-tile margin
  // ------------------------------
  let attempts = 0;
  while (rooms.length < roomCount && attempts < roomCount * 10) {
    attempts++;
    const rw = Math.floor((4 + random() * 5) * chamberScale);
    const rh = Math.floor((4 + random() * 5) * chamberScale);
    const rx = 1 + Math.floor(random() * (w - rw - 2));
    const ry = 1 + Math.floor(random() * (h - rh - 2));
    const room = { x: rx, y: ry, w: rw, h: rh };

    let overlaps = false;
    for (const r of rooms) {
      if (
        rx < r.x + r.w + 1 &&
        rx + rw + 1 > r.x &&
        ry < r.y + r.h + 1 &&
        ry + rh + 1 > r.y
      ) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;
    rooms.push(room);
  }

  // ------------------------------
  // 4. Assign discrete height levels for each room
  //    First room = 0 so spawn is stable.
  //    Others: −1.0 .. +1.0 in 0.5 steps, but clamp
  //    so neighboring rooms cannot jump more than 1.0.
  // ------------------------------
  const heightLevels = [];
  heightLevels[0] = 0;

  for (let i = 1; i < rooms.length; i++) {
    const candidate = (Math.floor(random() * 5) - 2) * 0.5; // -1, -0.5, 0, 0.5, 1
    const prev      = heightLevels[i - 1];

    let level = candidate;
    if (level > prev + 1.0) level = prev + 1.0;
    if (level < prev - 1.0) level = prev - 1.0;

    heightLevels[i] = level;
  }

  // ------------------------------
  // 5. Carve rooms at their height level
  // ------------------------------
  rooms.forEach((room, idx) => {
    const hLevel = heightLevels[idx];
    for (let y = room.y; y < room.y + room.h; y++) {
      for (let x = room.x; x < room.x + room.w; x++) {
        const key = `${x},${y}`;
        const cell = cells[key];
        cell.tile        = 'floor';
        cell.floorHeight = hLevel;
        cell.ceilHeight  = hLevel + 2.5; // room ceiling ~2.5 units above floor
      }
    }
  });

  // ------------------------------
  // 6. Connect rooms with corridors,
  //    using gentle ramps between height levels
  // ------------------------------
  function carveCorridor(ax, ay, bx, by, hA, hB) {
    const steps = Math.max(Math.abs(ax - bx), Math.abs(ay - by)) || 1;
    const stepHeight = (hB - hA) / steps;

    let x = ax;
    let y = ay;
    let currentHeight = hA;

    while (x !== bx || y !== by) {
      const key = `${x},${y}`;
      const cell = cells[key];

      cell.tile        = 'floor';
      cell.floorHeight = currentHeight;
      cell.ceilHeight  = currentHeight + 2.5;

      // Randomized L-shaped path
      if (random() < 0.5) {
        if (x < bx) x++;
        else if (x > bx) x--;
        else if (y < by) y++;
        else if (y > by) y--;
      } else {
        if (y < by) y++;
        else if (y > by) y--;
        else if (x < bx) x++;
        else if (x > bx) x--;
      }

      currentHeight += stepHeight;
    }

    const keyEnd = `${bx},${by}`;
    const endCell = cells[keyEnd];
    endCell.tile        = 'floor';
    endCell.floorHeight = hB;
    endCell.ceilHeight  = hB + 2.5;
  }

  for (let i = 1; i < rooms.length; i++) {
    const prev = rooms[i - 1];
    const curr = rooms[i];
    const ax = Math.floor(prev.x + prev.w / 2);
    const ay = Math.floor(prev.y + prev.h / 2);
    const bx = Math.floor(curr.x + curr.w / 2);
    const by = Math.floor(curr.y + curr.h / 2);
    carveCorridor(ax, ay, bx, by, heightLevels[i - 1], heightLevels[i]);
  }

  // ------------------------------
  // 7. Ensure starting cell is floor inside first room
  // ------------------------------
  const startKey = `${dungeon.start.x},${dungeon.start.y}`;
  if (cells[startKey]) {
    const c = cells[startKey];
    c.tile = 'floor';
    // Snap start to the first room's height for safety
    c.floorHeight = heightLevels[0];
    c.ceilHeight  = heightLevels[0] + 2.5;
  } else {
    const r0 = rooms[0];
    dungeon.start.x = Math.floor(r0.x + r0.w / 2);
    dungeon.start.y = Math.floor(r0.y + r0.h / 2);
  }

  // ------------------------------
  // 8. Make outer border solid & tall
  // ------------------------------
  for (let x = 0; x < w; x++) {
    const topKey = `${x},0`;
    const botKey = `${x},${h - 1}`;
    cells[topKey].tile        = 'wall';
    cells[topKey].floorHeight = BASE_WALL_FLOOR;
    cells[topKey].ceilHeight  = BASE_WALL_CEIL;

    cells[botKey].tile        = 'wall';
    cells[botKey].floorHeight = BASE_WALL_FLOOR;
    cells[botKey].ceilHeight  = BASE_WALL_CEIL;
  }
  for (let y = 0; y < h; y++) {
    const leftKey  = `0,${y}`;
    const rightKey = `${w - 1},${y}`;
    cells[leftKey].tile        = 'wall';
    cells[leftKey].floorHeight = BASE_WALL_FLOOR;
    cells[leftKey].ceilHeight  = BASE_WALL_CEIL;

    cells[rightKey].tile        = 'wall';
    cells[rightKey].floorHeight = BASE_WALL_FLOOR;
    cells[rightKey].ceilHeight  = BASE_WALL_CEIL;
  }

  // ------------------------------
  // 9. Optionally: raise walls around walkable tiles
  //    so they read as proper room walls, not low blocks.
  // ------------------------------
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const key = `${x},${y}`;
      const cell = cells[key];
      if (cell.tile !== 'wall') continue;

      // If this wall touches any floor, lift its top slightly above
      // the highest adjacent floor for a clear vertical face.
      let maxNeighborFloor = BASE_WALL_FLOOR;
      let touchesFloor = false;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nKey = `${x + dx},${y + dy}`;
          const nCell = cells[nKey];
          if (!nCell) continue;
          if (nCell.tile === 'floor') {
            touchesFloor = true;
            if (typeof nCell.floorHeight === 'number') {
              if (nCell.floorHeight > maxNeighborFloor) {
                maxNeighborFloor = nCell.floorHeight;
              }
            }
          }
        }
      }

      if (touchesFloor) {
        cell.floorHeight = maxNeighborFloor;
        cell.ceilHeight  = maxNeighborFloor + 3.0; // slightly taller than rooms
      }
    }
  }

  const featureList = Array.isArray(classification?.features) ? classification.features : [];
  const wantsPillars = featureList.some(f => String(f).toLowerCase() === 'pillars');
  const hasPillars = Object.values(cells).some(cell => cell && cell.tile === 'pillar');
  if (wantsPillars && !hasPillars) {
    const sx = Number.isFinite(dungeon.start?.x) ? dungeon.start.x : Math.floor(w / 2);
    const sy = Number.isFinite(dungeon.start?.y) ? dungeon.start.y : Math.floor(h / 2);
    const candidates = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const key = `${x},${y}`;
        const cell = cells[key];
        if (!cell || cell.tile !== 'floor') continue;
        if (Math.abs(x - sx) <= 1 && Math.abs(y - sy) <= 1) continue;
        const north = cells[`${x},${y - 1}`];
        const south = cells[`${x},${y + 1}`];
        const west = cells[`${x - 1},${y}`];
        const east = cells[`${x + 1},${y}`];
        if (!north || !south || !west || !east) continue;
        if (north.tile !== 'floor' || south.tile !== 'floor' || west.tile !== 'floor' || east.tile !== 'floor') continue;
        candidates.push({ x, y });
      }
    }
    candidates.sort(() => random() - 0.5);
    const targetCount = Math.max(2, Math.min(6, Math.floor((w * h) / 200)));
    for (let i = 0; i < Math.min(targetCount, candidates.length); i++) {
      const c = candidates[i];
      const key = `${c.x},${c.y}`;
      cells[key].tile = 'pillar';
      cells[key].ceilHeight = (Number.isFinite(cells[key].floorHeight) ? cells[key].floorHeight : BASE_WALL_FLOOR) + 2.5;
    }
  }

  // Store for debugging/introspection if you like
  dungeon.indoorRooms = rooms;
  dungeon.indoorHeightLevels = heightLevels;
}


function buildOutdoorLayout(dungeon, classification, customTiles = [], sceneSpec) {
  // Set larger grid for wasteland openness (override if needed)
  if (!dungeon.layout) {
    dungeon.layout = { width: 24, height: 24 };
  }
  const w = dungeon.layout.width;
  const h = dungeon.layout.height;
  const cells = dungeon.cells = {}; // Ensure fresh cells
  const terrain = dungeon.generation?.seed ? dungeon.outdoorTerrain || OutdoorTerrain.plan({
    indoor: false, biome: classification?.biome, generation: dungeon.generation }, w, h) : null;
  const random = dungeon.generation?.seed ? DungeonGeneration.random(`${dungeon.generation.seed}:scatter`) : Math.random;
  if (terrain) dungeon.outdoorTerrain = terrain;
  const maxHeight = 5.5;
  const roughness = 1.1;
  const cx = w / 2;
  const cy = h / 2;

  // Base: everything floor with a radial + noisy height field
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const key = `${x},${y}`;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radial = -(dist / (Math.max(w, h) / 2)) * 0.7;
      const nx = x * 0.18;
      const ny = y * 0.18;
      const noise =
        (Math.sin(nx) + Math.sin(ny) + Math.sin(nx + ny * 1.3)) / 3; // [-1,1]
      let height = (noise * roughness + radial) * maxHeight * 0.7;
      height = terrain ? OutdoorTerrain.heightAt(terrain, x, y) : Math.max(-1.2, Math.min(4.8, height));
      cells[key] = {
        tile: 'floor',
        floorHeight: height,
        ceilHeight: height + 2,
        feature: null
      };
    }
  }

  if (sceneSpec) console.info('[SceneExteriorSites]', dungeon.geoKey, JSON.stringify(buildSceneExteriorSites(dungeon, sceneSpec)));
  // Turn steep edges into walls / cliffs
  const diffThreshold = terrain ? 1.35 : 0.45;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const key = `${x},${y}`;
      const cell = cells[key];
      if (!cell || cell.navigationReserved || cell.exteriorRole) continue;
      const neighbors = [
        cells[`${x+1},${y}`],
        cells[`${x-1},${y}`],
        cells[`${x},${y+1}`],
        cells[`${x},${y-1}`],
      ].filter(Boolean);
      let maxDiff = 0;
      for (const n of neighbors) {
        const diff = Math.abs((n.floorHeight || 0) - (cell.floorHeight || 0));
        if (diff > maxDiff) maxDiff = diff;
      }
      if (maxDiff > diffThreshold) {
        // Cliff wall
        cell.tile = 'wall';
        cell.ceilHeight = cell.floorHeight + 3;
      }
    }
  }

  // NEW: Scatter wasteland features (LLM customs + fallbacks)
  const density = (classification.biome && classification.biome.density) || 0.15;
  const customFeatureNames = customTiles.map((tile, idx) => tile.name || `custom_${tile.type}_${idx}`);
  const fallbackFeatures = ['wall', 'pillar', 'torch']; // Sparse if no customs
  const allFeatures = customFeatureNames.length > 0 
    ? customFeatureNames.concat(fallbackFeatures.slice(0, 2)) // Prioritize customs
    : fallbackFeatures;

  const sx = dungeon.start.x || Math.floor(w / 2);
  const sy = dungeon.start.y || Math.floor(h / 2);
  let placed = 0;
  const attempts = Math.min(
    Math.floor(w * h * density * 0.2),
    20000
  ); // Cap attempts for massive outdoor grids
  for (let i = 0; i < attempts; i++) {
    const x = 3 + Math.floor(random() * (w - 6)); // Buffer from borders
    const y = 3 + Math.floor(random() * (h - 6));
    const key = `${x},${y}`;
    const cell = cells[key];
    if (!cell || cell.tile !== 'floor' || cell.navigationReserved) continue;

    // Skip near start (safe zone)
    const dx = x - sx, dy = y - sy;
    if (Math.sqrt(dx*dx + dy*dy) < 3.5) continue;

    // Place feature
    const featureTile = allFeatures[Math.floor(random() * allFeatures.length)];
    cell.tile = featureTile;
    cell.feature = featureTile; // For minimap/debug

    // Special height boosts for tall features
    if (featureTile.includes('mountain') || featureTile.includes('peak') || featureTile.includes('spire')) {
      cell.floorHeight += 1.2;
      cell.ceilHeight = cell.floorHeight + 4.0; // Towering
    } else if (featureTile.includes('tree')) {
      cell.ceilHeight = cell.floorHeight + 3.2; // Tall but passable? Raycaster blocks anyway
    }

    placed++;
    if (placed >= w * h * density) break; // Cap
  }
  console.log(`[Wasteland] Scattered ${placed} features (density ${density}, customs: ${customFeatureNames.length})`);

  // Leave outer border open for outdoor horizon

  // Make sure start area is reasonably flat & walkable (3x3 -> 5x5 for openness)
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = sx + dx;
      const y = sy + dy;
      if (x < 0 || x >= w || y < 0 || y >= h) continue;
      const key = `${x},${y}`;
      const cell = cells[key];
      if (!cell) continue;
      cell.tile = 'floor';
      cell.floorHeight = 0;
      cell.ceilHeight = 2;
      cell.feature = null;
    }
  }

  dungeon.start = { x: sx, y: sy }; // Ensure set
}


// Handles entering the boss room, adds the next artifact, and generates the boss
async function handleBossRoom($) {
    let updatedGameConsole = await getDelayedUpdatedGameConsole();
    
    // Using more cautious approach to parsing and handling undefined
    const roomNameMatch = updatedGameConsole.match(/Room Name: ([^\n]+)/);
    const roomDescriptionMatch = updatedGameConsole.match(/Room Description: ([^\n]+)/);
    const roomExitsMatch = updatedGameConsole.match(/Exits: ([^\n]+)/);
    const adjacentRoomsMatch = updatedGameConsole.match(/Adjacent Rooms: ([^\n]+)/);
    const objectsInRoomMatch = updatedGameConsole.match(/Objects in Room: ([^\n]+)/);
    const exitsInRoomMatch = updatedGameConsole.match(/Exits: ([^\n]+)/);

    // Only trim if match is found, otherwise default to empty string
    let roomName = roomNameMatch ? roomNameMatch[1].trim() : '';
    let roomDescription = roomDescriptionMatch ? roomDescriptionMatch[1].trim() : '';
    let roomExits = roomExitsMatch ? roomExitsMatch[1].trim() : '';
    let adjacentRooms = adjacentRoomsMatch ? adjacentRoomsMatch[1].trim() : '';
    let objectsInRoom = objectsInRoomMatch ? objectsInRoomMatch[1].trim() : '';
    let exitsInRoom = exitsInRoomMatch ? exitsInRoomMatch[1].trim() : '';
    
    console.log("Initial game console state:", updatedGameConsole);

    // Extract Boss Room Coordinates
        const bossRoomCoordinatesMatch = updatedGameConsole.match(/Boss Room Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
        if (bossRoomCoordinatesMatch) {
            const bossRoomCoordinates = {
                x: parseInt(bossRoomCoordinatesMatch[1]),
                y: parseInt(bossRoomCoordinatesMatch[2]),
                z: parseInt(bossRoomCoordinatesMatch[3])
            };
            console.log("Extracted Boss Room Coordinates:", bossRoomCoordinates);

            const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
            if (currentCoordinatesMatch) {
                const currentCoordinates = {
                    x: parseInt(currentCoordinatesMatch[1]),
                    y: parseInt(currentCoordinatesMatch[2]),
                    z: parseInt(currentCoordinatesMatch[3])
                };
                console.log("Extracted Current Room Coordinates:", currentCoordinates);

                // Check if current room is the boss room
        //        if (currentCoordinates.x === bossRoomCoordinates.x && currentCoordinates.y === bossRoomCoordinates.y && currentCoordinates.z === bossRoomCoordinates.z) {
                    console.log("Player has entered the boss room.");

                    // Extract Next Artifact and add to Objects in Room and Objects in Room Properties
                    const nextArtifactMatch = updatedGameConsole.match(/Next Artifact: ([^\n]+)/);
                    if (nextArtifactMatch) {
                        let nextArtifact = nextArtifactMatch[1].trim();
                        console.log("Next Artifact found:", nextArtifact);
                        let artifactObject = { name: nextArtifact, type: await determineArtifactType($, nextArtifact) };

                        // Generate artifact modifiers
                        const artifactModifiers = await generateObjectModifiers($, artifactObject);
                        artifactObject = { ...artifactObject, ...artifactModifiers };

                        // Add artifact to Objects in Room and Objects in Room Properties
                        let objectsInRoomArray = objectsInRoom ? objectsInRoom.split(',').map(item => item.trim()).filter(Boolean) : [];
                        objectsInRoomArray.push(nextArtifact);

                        updatedGameConsole = updatedGameConsole.replace(/Objects in Room: .*/, `Objects in Room: ${objectsInRoomArray.join(', ')}`);

                        let objectsInRoomProperties = updatedGameConsole.match(/Objects in Room Properties: (.*)/)[1].trim();
                        if (objectsInRoomProperties.toLowerCase() === "none") {
                            objectsInRoomProperties = [];
                        } else {
                            objectsInRoomProperties = objectsInRoomProperties.split(/},\s*{/).map(obj => `{${obj.replace(/^{|}$/g, '')}}`);
                        }
                        objectsInRoomProperties.push(JSON.stringify({ ...artifactObject, quest_artifact: true }));

                        updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: .*/, `Objects in Room Properties: ${objectsInRoomProperties.join(', ')}`);

                        console.log("Updated game console after adding artifact:", updatedGameConsole);
                    } else {
                        console.log("No artifact to add.");
                    }

                    // Extract Next Boss and generate the boss monster
                    const nextBossMatch = updatedGameConsole.match(/Next Boss: ([^\n]+)/);
                    if (nextBossMatch) {
                        const nextBoss = nextBossMatch[1].trim();
                        console.log("Next Boss found:", nextBoss);
                        updatedGameConsole = await generateBossMonster($, updatedGameConsole, nextBoss);
                        console.log("Updated game console after generating boss:", updatedGameConsole);
                    } else {
                        console.log("No boss to generate.");
                    }
                }
            }
    //    }

    return updatedGameConsole;
}

// Adds the next artifact to the room and updates room properties
async function addArtifactToRoom($, nextArtifact) {
    console.log(`Adding artifact ${nextArtifact} to the room...`);
    
    let updatedGameConsole = await getDelayedUpdatedGameConsole();

    // Determine artifact type using assistant and generate modifiers
    const artifactType = await determineArtifactType($, nextArtifact);
    let artifactObject = { name: nextArtifact, type: artifactType };

    // Generate artifact modifiers
    const artifactModifiers = await generateObjectModifiers($, artifactObject);
    artifactObject = Object.assign(artifactObject, artifactModifiers);

    // Update Objects in Room
    const objectsInRoom = updatedGameConsole.match(/Objects in Room: (.*)/);
    let objectsList = objectsInRoom ? objectsInRoom[1].split(',').map(item => item.trim()).filter(item => item.toLowerCase() !== 'none') : [];
    objectsList.push(artifactObject.name);

    updatedGameConsole = updatedGameConsole.replace(/Objects in Room: .*/, `Objects in Room: ${objectsList.join(', ')}`);

    // Update Objects in Room Properties without using JSON parsing
    const updatedObjectsInRoomProperties = updatedGameConsole.match(/Objects in Room Properties: (.*)/);
    let objectsInRoomProperties = updatedObjectsInRoomProperties ? updatedObjectsInRoomProperties[1].split(',').map(item => item.trim()).filter(item => item.toLowerCase() !== 'none') : [];
    objectsInRoomProperties.push(JSON.stringify({ ...artifactObject, quest_artifact: true }));

    updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: .*/, `Objects in Room Properties: ${objectsInRoomProperties.join(', ')}`);

    console.log("Updated game console after adding artifact:", updatedGameConsole);
    return updatedGameConsole;
}

// Determines the type of the artifact using assistant
async function determineArtifactType($, nextArtifact) {
    $.model = "gpt-4.1-mini";
    $.temperature = 1.0;
    await $.user`Determine the type of the artifact named "${nextArtifact}". The possible types are: weapon, armor, shield, or other. Respond with only the type.`;

    const typeResult = typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1() ? await require('./holodekAdjudication').json($,
        'artifact-type', { type: { type: String, enum: ['weapon', 'armor', 'shield', 'other'] } }, { name: nextArtifact },
        'Classify only this existing artifact into its equipment type.') : await $.assistant.generation({ maxTokens: 40,
        parameters: {
            type: { type: String, enum: ["weapon", "armor", "shield", "other"] }
        }
    });

    if (!typeResult || !typeResult.result || !typeResult.result.type) {
        console.error("Failed to determine artifact type for:", nextArtifact);
        return "other"; // Default to "other" if type cannot be determined
    }

    const artifactType = typeResult.result.type.trim();
    return artifactType;
}

// Generates the boss monster and adds it to Monsters in Room
async function generateBossMonster($, updatedGameConsole, bossName) {
    if (Pantheon.name(bossName) === 'Arithus') {
      const text = Divinity.finalBoss(sharedState, updatedGameConsole);
      await Divinity.developBiographies($, sharedState, Inhabitants.roomKey(Economy.field(text, 'Coordinates')));
      return text;
    }
    console.log(`Generating boss monster: ${bossName}...`);

    // Extract characters and NPCs
    const { characters, npcs } = extractCharactersAndNpcs(updatedGameConsole);
    const monstersEquippedProperties = [];
    
    // Set monster XP threshold
    const monsterXpThreshold = 2000;
    
    const pc = characters[0];

    if (!pc) {
        console.error("No PC found.");
        return updatedGameConsole; // Exit the function if no PC is found
    }

    // Use the selected sprite (from character review Save) if available, so the in-game PC token
    // is exactly the one the player chose.
    ensureSelectedPCSprite(pc);

    // === Generate sprite early, before dungeon generation ===
    attachGeneratedSpriteToCharacter(pc);

    const pcName = pc.Name;
    const pcLevel = pc.Level;

    // Combine PC and NPCs, excluding Mortacia
    const allCharacters = characters.concat(npcs);
    const filteredCharacters = allCharacters.filter(character => character.Name !== "Mortacia");

    // Compute the average level
    let averageLevel = 1; // Default to 1 if no characters are present

    if (filteredCharacters.length > 0) {
        const totalLevel = filteredCharacters.reduce((sum, character) => sum + character.Level, 0);
        averageLevel = Math.round(totalLevel / filteredCharacters.length);
    }

    // Determine boss level range
    let minLevel, maxLevel;

    if (pcName === "Mortacia") {
        minLevel = 1;
        maxLevel = 15;
    } else if (pcName === "Suzerain" && pcLevel >= 15) {
        minLevel = 1;
        maxLevel = 13;
    } else {
        minLevel = averageLevel;
        maxLevel = averageLevel + 4;
    }

    // Ensure levels are within the bounds of 1 to 20
    minLevel = Math.max(1, minLevel);
    maxLevel = Math.min(20, maxLevel);

    // Generate boss details
    const bossLevel = getRandomInt(minLevel, maxLevel) + 2;
    const bossHP = rollTotalHP(1, bossLevel, 12); // Example: Roll d12 for each level
    const bossAC = 10 + Math.floor(bossLevel / 2);

    // Generate boss sex, race, and class
    $.model = "gpt-4.1-mini";
    $.temperature = 1.0;
    if (WorldSetting.current()) await $.assistant(require('./homebrewStoryPrompts').raceClass({ bossName }));
    else await $.assistant`Generate a fantasy race and class for a powerful boss character named ${bossName} from the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise), high magical beings, and other entities of pure energy and form, angels, powerful demons. Format exactly as 'Race: [race], Class: [class]' and nothing else with no line breaks.`;
    const raceClassResult = typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1() ? await (async () => {
      const value = await require('./holodekRoomWork').request($, 'boss-identity', {
        race: { type: String, minLength: 1 }, className: { type: String, minLength: 1 }
      }, `Choose only the race and occupation/class for the existing boss ${JSON.stringify(bossName)} at level ${bossLevel}. Not a god, goddess, party member or a new boss identity. No stats, lore paragraph or events. ${StoryPrompts.settingOnce({})}`);
      return { content: `Race: ${value.race}, Class: ${value.className}` };
    })() : await $.assistant.generation({ maxTokens: 30 });
    console.log("Race and Class Result:", raceClassResult);

    if (!raceClassResult || !raceClassResult.content) {
        console.error("Failed to generate race and class for boss.");
        return updatedGameConsole;
    }

    const raceMatch = raceClassResult.content.match(/Race: (.*?),/);
    const classMatch = raceClassResult.content.match(/Class: (.*)/);
    if (!raceMatch || !classMatch) {
        console.error("Failed to parse race or class from the response:", raceClassResult.content);
        return updatedGameConsole;
    }

    const generatedRace = GeneratedNames.clean(raceMatch[1]);
    const generatedClass = GeneratedNames.clean(classMatch[1]);
    const randomSex = getRandomSex();
    
    // Calculate cumulative XP required to reach the monster's level
    const xpTotal = calculateCumulativeXp(monsterXpThreshold, bossLevel);
    // Calculate AC starting at 10 and increasing by 1 for every ten levels
    const baseAC = 10;
    const acBonusPerTenLevels = Math.floor(bossLevel / 10);
    let totalAC = baseAC + acBonusPerTenLevels;

    // Generate boss monster with random equipment
    const equipped = {
        Weapon: null,
        Armor: null,
        Shield: null,
        Other: null
    };
    
    const monster = {
        Name: bossName,
        Sex: randomSex,
        Race: generatedRace,
        Class: generatedClass,
        Level: bossLevel,
        AC: totalAC,
        XP: xpTotal, // XP can be calculated or set as per game logic
        HP: bossHP,
        MaxHP: bossHP,
        Equipped: equipped,
        Attack: 0,
        Damage: 0,
        Armor: 0,
        Magic: 0,
    };
    
    const numItems = getRandomInt(1, 4); // Random number of items (1-3)
    for (let k = 0; k < numItems; k++) {
        const objectTypes = ['weapon', 'armor', 'shield', 'other'];
        const objectType = objectTypes[Math.floor(Math.random() * objectTypes.length)];

        const objectName = await generateMonsterEquipmentName($, objectType, monster.Name);
        if (!objectName) continue;

        const object = { name: objectName, type: objectType };
        const objectModifiers = await generateObjectModifiers($, object);

        equipped[objectType === 'weapon' ? 'Weapon' : objectType === 'armor' ? 'Armor' : objectType === 'shield' ? 'Shield' : 'Other'] = {
            ...object,
            ...objectModifiers
        };

        // Update monster's stats based on equipped items
        if (objectModifiers) {
            monster.Attack += objectModifiers.attack_modifier || 0;
            monster.Damage += objectModifiers.damage_modifier || 0;
            monster.Armor += objectModifiers.ac || 0;
            monster.Magic += objectModifiers.magic || 0;
        }

        // Add equipped item to monstersEquippedProperties
        monstersEquippedProperties.push({
            name: objectName,
            type: objectType,
            ...objectModifiers
        });
    }

    // Apply the total armor modifier to the monster's AC
    monster.AC += monster.Armor;

    // Prepare the monsters details for the game console
    const equippedItemsString = Object.entries(monster.Equipped)
        .map(([slot, item]) => `${slot}: ${item ? item.name : 'None'}`)
        .join(", ");
    monster.Equipped = equippedItemsString;

    // Format the boss monster details for Monsters in Room
    const bossDetailsString = `${monster.Name}
      ${monster.Sex}
      ${monster.Race}
      ${monster.Class}
      Level: ${monster.Level}
      AC: ${monster.AC}
      XP: ${monster.XP}
      HP: ${monster.HP}
      MaxHP: ${monster.MaxHP}
      Equipped: ${monster.Equipped}
      Attack: ${monster.Attack}
      Damage: ${monster.Damage}
      Armor: ${monster.Armor}
      Magic: ${monster.Magic}
      State: ${Inhabitants.state(monster, 'Hostile')}`;

    // Update Monsters in Room in game console
    const monstersInRoomMatch = updatedGameConsole.match(Inhabitants.sectionPattern('Monsters in Room'));
    const existingMonsters = monstersInRoomMatch?.[2]?.trim() || 'None';
    const monstersInRoom = [bossDetailsString, /^none$/i.test(existingMonsters) ? '' : existingMonsters].filter(Boolean).join('\n');

    // Convert monstersEquippedProperties to a formatted string and append to existing properties
    const monstersEquippedPropertiesMatch = updatedGameConsole.match(/Monsters Equipped Properties: (.*)/);
    let existingMonstersEquippedProperties = monstersEquippedPropertiesMatch && monstersEquippedPropertiesMatch[1].trim() !== 'None' ? monstersEquippedPropertiesMatch[1] : '';
    const monstersEquippedPropertiesString = monstersEquippedProperties.map(equip => `{name: "${equip.name}", type: "${equip.type}", attack_modifier: ${equip.attack_modifier}, damage_modifier: ${equip.damage_modifier}, ac: ${equip.ac}, magic: ${equip.magic}}`).join(', ');
    existingMonstersEquippedProperties = [existingMonstersEquippedProperties, monstersEquippedPropertiesString].filter(Boolean).join(', ');

    // Set the monsters state to Hostile
    updatedGameConsole = MonsterConsoleSync.syncConsole(updatedGameConsole, {
      inRoom: monstersInRoom, equippedProperties: existingMonstersEquippedProperties || 'None', state: 'Hostile'
    }).consoleText;

    console.log("Updated game console after generating boss:", updatedGameConsole);

    return updatedGameConsole;
}

// One geometry pass for entry and isolated background construction.
async function buildGeneratedRoom($, roomDescription, puzzleInRoom, isAutoSimAdvance, returnObj, { enteringRoom = false, entryPrevious = sharedState.getLastCoords() } = {}) {
// Parse coordinates
let currentX = 0, currentY = 0, currentZ = 0;
const coordMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
if (coordMatch) {
  currentX = parseInt(coordMatch[1]);
  currentY = parseInt(coordMatch[2]);
  currentZ = parseInt(coordMatch[3]);
}

const geoCoords = { x: currentX, y: currentY, z: currentZ };
const geoKey = `${geoCoords.x},${geoCoords.y},${geoCoords.z}`;

// Parse turn count (authoritative for first-room boot)
const turnsMatch = updatedGameConsole.match(/Turns:\s*(\d+)/);
const turns = turnsMatch ? parseInt(turnsMatch[1], 10) : null;

// Detect first turn explicitly
const isFirstTurn = turns === 0;

// Fall back to lastCoords comparison for normal movement
const lastCoords = sharedState.getLastCoords();
const lastGeoKey =
  lastCoords &&
  typeof lastCoords.x === "number" &&
  typeof lastCoords.y === "number" &&
  typeof lastCoords.z === "number"
    ? `${lastCoords.x},${lastCoords.y},${lastCoords.z}`
    : null;

// Final room-entry decision
// lastCoords is already updated earlier this turn (music + coords bookkeeping), so a plain
// coordinate comparison misses real moves. Also treat "no dungeon built for this room yet" as new.
let hasRoomDungeon = false;
let cachedRoomDungeon = null;
let staleRoomDungeon = false;
try {
  cachedRoomDungeon = sharedState.getRoomDungeon && sharedState.getRoomDungeon(geoCoords);
  const input = sceneInputFromConsole(updatedGameConsole, { coords: geoCoords });
  const source = cachedRoomDungeon?.sceneSpec?.source;
  const normalize = text => String(text || '').trim().replace(/\s+/g, ' ');
  staleRoomDungeon = !!cachedRoomDungeon && (!source || normalize(source.roomName) !== normalize(input.roomName) ||
    normalize(source.description) !== normalize(input.description));
  if (geoKey === '0,0,0' && !WorldSetting.current() && cachedRoomDungeon &&
      (cachedRoomDungeon.classification?.indoor === false || cachedRoomDungeon.sceneSpec?.indoor === false)) staleRoomDungeon = true;
  if (cachedRoomDungeon?.builder?.mode === 'hand') staleRoomDungeon = false; // Campaign Builder: hand-built rooms are authoritative
  hasRoomDungeon = !!cachedRoomDungeon?.layout && !!cachedRoomDungeon?.cells && !staleRoomDungeon;
} catch (error) { console.warn('[DungeonEntry] Cached room validation failed:', error.message); }
const isNewGeoRoom =
  isFirstTurn ||
  !lastGeoKey ||
  geoKey !== lastGeoKey ||
  !hasRoomDungeon;

console.info('[DungeonEntry]', JSON.stringify({ geoKey, lastGeoKey, isFirstTurn,
  hasRoomDungeon, staleRoomDungeon, isAutoSimAdvance, build: !!(isNewGeoRoom && !hasRoomDungeon && roomDescription && !isAutoSimAdvance),
  reason: isAutoSimAdvance ? 'automatic-turn' : staleRoomDungeon ? 'description-changed' : !hasRoomDungeon ? 'missing-dungeon' : 'cached-room' }));

if (isNewGeoRoom && !hasRoomDungeon && roomDescription && !isAutoSimAdvance) {
  const remotePipeline = require('./websiteRoomPipeline');
  const remote = remotePipeline?.begin?.(sharedState, updatedGameConsole);
  if (remote) {
    await remotePipeline.wait(sharedState, geoKey, 'geometry');
    roomNameDatabaseString = sharedState.getRoomNameDatabase();
    const dungeon = sharedState.getRoomDungeonForSimulation(geoCoords);
    if (!dungeon?.cells || !dungeon.layout) throw Error('Remote geometry did not arrive.');
    if (enteringRoom) RoomEntry.prepare(dungeon, { geoKey,
      fromKey: `${entryPrevious.x},${entryPrevious.y},${entryPrevious.z}`, input: userInput });
    sharedState.setRoomDungeon(geoCoords, dungeon, dungeon.customTiles || []);
    sharedState.setLastCoords(geoCoords); returnObj.dungeon = dungeon;
    broadcast({ type: 'dungeonLoaded', geoKey, dungeon });
  } else {
  console.log('TARTARUS AWAKENS — VISUAL STYLE / SPRITE-BASED DUNGEON FOR', geoKey);
  const { generateSpriteFromStyle } = require('../assets/renderSprite_poke.js');
  // 🧭 STEP 0 — classify biome & size
  
  const geoKeyString = `${geoCoords.x},${geoCoords.y},${geoCoords.z}`;
  let forcedIndoor = geoKeyString === '0,0,0' ? (WorldSetting.startRoomProfile()?.indoor ?? true) : null;
  try {
    const db = JSON.parse(roomNameDatabaseString || "{}");
    const entry = db[geoKeyString];
    if (forcedIndoor === null && entry && typeof entry.indoor === 'boolean') {
      forcedIndoor = entry.indoor;
    }
  } catch (e) {
    console.error('Failed to read indoor flag from roomNameDatabase:', e);
  }
  
let classification = await classifyDungeon(roomDescription);
console.log('Dungeon classification (raw):', classification);

// Override indoor/outdoor with our authoritative flag
if (forcedIndoor !== null) {
  classification = classification || {};
  classification.indoor = forcedIndoor;
  console.log('Dungeon classification (after indoor override):', classification.indoor);
}

// === INSERT: NEW PERSISTENCE LOGIC (REPLACE the line below if it exists, or add after the override) ===
// (If you have an existing `classification = ...` line here, replace it with the full block below)
try {
  // Safeguard: Use cached if complete, else re-classify
  let db = JSON.parse(roomNameDatabaseString || "{}");
  const geoKeyString = `${geoCoords.x},${geoCoords.y},${geoCoords.z}`;
  let cachedClassification = db[geoKeyString]?.classification;
  if (!cachedClassification || cachedClassification.indoor === null || cachedClassification.biome === null) {
    // Re-classify only if incomplete
    classification = await classifyDungeon(roomDescription);
    console.log('Re-classified incomplete room:', geoKeyString);
  } else {
    classification = cachedClassification;
    console.log('Using cached classification for re-visited room:', geoKeyString);
  }

  // Override with authoritative flag (if available)
  if (forcedIndoor !== null) {
    classification = classification || {};
    classification.indoor = forcedIndoor;
    console.log('Classification after indoor override:', classification.indoor);
  }

  // Persist: Merge into DB entry (preserve exits/objects/etc.)
  if (geoKeyString === '0,0,0') Object.assign(classification,WorldSetting.startRoomProfile()?.classification || {biome:'temple'});
  db[geoKeyString] = db[geoKeyString] || {};
  db[geoKeyString].classification = {
    ... (db[geoKeyString].classification || {}),  // Preserve any non-null existing details
    ... classification  // Override with fresh/cached computation
  };
  db[geoKeyString].indoor = classification.indoor;  // Sync top-level flag

  // Save updated DB
  roomNameDatabaseString = JSON.stringify(db, null, 2);  // Update local string (pretty-print for logs)
  if (sharedState.setRoomNameDatabase) {
    sharedState.setRoomNameDatabase(roomNameDatabaseString);
  }
  console.log('Persisted classification for', geoKeyString, ':', JSON.stringify(db[geoKeyString].classification, null, 2));
} catch (persistErr) {
  console.error('Failed to persist classification for', geoKeyString, ':', persistErr);
  // Fallback: Use local classification for this turn's rendering
}

// === AFTER (existing code continues) ===
  // Room text is the source of truth: parse name/description/exits/objects into a scene spec
  // that overrides the classifier wherever the text is explicit.
  const sceneSpec = buildSceneSpec(sceneInputFromConsole(updatedGameConsole, {
    coords: geoCoords,
    indoorHint: forcedIndoor !== null ? forcedIndoor : undefined
  }));
  if (geoKey === '0,0,0') { const start=WorldSetting.startRoomProfile();sceneSpec.indoor=start?.indoor ?? true;sceneSpec.biome=start?.classification.biome || 'temple'; }
  classification = applySceneSpecToClassification(sceneSpec, classification);
  if (typeof classification.indoor === 'boolean') sceneSpec.indoor = classification.indoor;
  DungeonGeneration.prepare(sceneSpec, classification, sharedState.getDungeonRunId());
  console.log('[SceneSpec]', geoKey, describeSceneSpec(sceneSpec));
  attachSceneWorldContext(sceneSpec, roomNameDatabaseString, sharedState, updatedGameConsole);
  try {
    const levelSpec = await getLevelSpec({ ...sceneSpec.source, ...(sceneSpec.indoor&&sceneSpec.biome==='temple'?{architectureHint:'temple'}:{}) });
    applyLevelSpecToScene(sceneSpec, levelSpec);
    console.log('[LevelSpec]', geoKey, levelSpec.source, levelSpec.architecture, levelSpec.structures.map(x => `${x.count}x ${x.name} (${x.shape}/${x.placement})`).join(', '));
  } catch (e) { console.warn('[LevelSpec] failed', e.message); }

  DungeonGeneration.varyPalette(sceneSpec);
  sceneSpec.outdoorTerrain = OutdoorTerrain.plan(sceneSpec, sceneSpec.generation.gridSize);
  prepareSceneGeography(sceneSpec, roomNameDatabaseString);
  prepareSceneExteriors(sceneSpec, roomNameDatabaseString, { seed: sharedState.getDungeonRunId(), enabled: process.env.HOLODEK_SCENE_EXTERIORS !== '0' });
  sceneSpec.puzzleMechanism = JSON.parse(roomNameDatabaseString || '{}')[geoKey]?.puzzleMechanism || null;
  LivingEnvironments.enrichSceneSpec(sceneSpec);
  prepareSceneVegetation(sceneSpec, { enabled: process.env.HOLODEK_SCENE_VEGETATION !== '0' });
  prepareSceneBiomeProps(sceneSpec, { enabled: process.env.HOLODEK_BIOME_PROPS !== '0', vegetation: process.env.HOLODEK_SCENE_VEGETATION !== '0' });

  require('./fortifiedDecor').prepare(sceneSpec);
  const isOutdoor = classification && classification.indoor === false;
  const size = sceneSpec.generation.gridSize;

  const startX = Math.floor(size / 2);
  const startY = size - Math.floor(size / 4);
  
  // 🔴 STEP 1 — Ask the LLM to describe how this room should LOOK, with biome hints
    const visualStyle = applySceneSpecToVisualStyle(sceneSpec, await generateRoomVisualStyle($, roomDescription, geoKey, classification));
    if (!visualStyle) {
      console.error("⚠️ Could not generate style JSON. Using fallback.");
    }
      const puzzleInRoom = updatedGameConsole.match(/Puzzle in Room: ([^\n]+)/)?.[1]?.trim() || '';
      const requiredCustomTypes = Array.isArray(classification?.features)
        ? classification.features
            .map(f => String(f).toLowerCase())
            .map(f => (f === 'altars' ? 'altar' : f === 'statues' ? 'statue' : f === 'arches' ? 'arch' : f))
            .filter(f => !['pillars', 'mountains'].includes(f))
        : [];
      let customTiles = [];
      customTiles = await generateCustomTiles($, roomDescription, puzzleInRoom, isOutdoor, Array.from(new Set([...requiredCustomTypes, ...sceneRequiredCustomTypes(sceneSpec)])));
      customTiles = customTiles.filter(tile => !LivingEnvironments.isReservedScenery(sceneSpec.puzzleMechanism, tile));
      console.log('[Custom Tiles] Generated:', customTiles);
      const blueprint = await generateDungeonBlueprint(
        $,
        roomDescription,
        puzzleInRoom,
        classification,
        size,
        customTiles,
        sceneSpec.generation,
        sceneSpec
      );
    let lighting = (visualStyle && visualStyle.lighting) ? visualStyle.lighting : {
      dir: "NW",
      elevation: 0.6,
      intensity: 0.6,
      color: "#FFFFFF"
    };
    try {
      const db = JSON.parse(roomNameDatabaseString || "{}");
      const entry = db[geoKeyString] || {};
      if (entry.lighting) {
        lighting = entry.lighting;
      } else {
        entry.lighting = lighting;
      }
      if (blueprint) {
        entry.blueprint = blueprint;
      }
      db[geoKeyString] = entry;
      roomNameDatabaseString = JSON.stringify(db, null, 2);
      if (sharedState.setRoomNameDatabase) {
        sharedState.setRoomNameDatabase(roomNameDatabaseString);
      }
    } catch (e) {
      console.error('Failed to persist lighting for', geoKeyString, e);
    }
    const dungeon = {
      layout: { width: size, height: size },
      generation: sceneSpec.generation,
      outdoorTerrain: sceneSpec.outdoorTerrain,
      start: { x: startX, y: startY },
      tiles: {},
      cells: {},
      customTiles,
      classification,
      visualStyle,
      blueprint,
      lighting,
      // sky colors only for outdoors; indoors falls back to dark
      skyTop: classification && classification.indoor === false && classification.skyTop
                ? classification.skyTop
                : undefined,
    skyBot: classification && classification.indoor === false && classification.skyBot
              ? classification.skyBot
              : undefined
  };
    // 🔴 STEP 2 — Generate textures ONCE per room
    dungeon.tiles.floor = {
      url: generateSpriteFromStyle(visualStyle && visualStyle.floorPalette ? { ...visualStyle, palette: visualStyle.floorPalette } : visualStyle, "floor", `${geoKey}_floor`)
    };
  dungeon.tiles.wall = {
    url: generateSpriteFromStyle(visualStyle, "wall", `${geoKey}_wall`)
  };
  dungeon.tiles.torch = {
    url: generateSpriteFromStyle(visualStyle, "torch", `${geoKey}_torch`)
  };
  dungeon.tiles.door = {
    url: generateSpriteFromStyle(visualStyle, "door", `${geoKey}_door`)
  };
  dungeon.tiles.pillar = {
    url: generateSpriteFromStyle(visualStyle, "pillar", `${geoKey}_pillar`),
    spriteSpec: {
      profile: 'cylinder',
      depth: 0.8,
      heightRatio: 1.0,
      baseWidth: 0.5,
      gridWidth: 0.5,
      collisionRadius: 0.09,
      detail: {
        bandCount: 3,
        grooveCount: 6,
        grooveDepth: 0.25,
        taper: 0.06,
        baseHeight: 0.18,
        capHeight: 0.12,
        baseFlare: 0.12,
        capFlare: 0.1,
        wear: 0.25,
        chips: 0.2,
        cracks: 0.2,
        noise: 0.3,
        skin: 'mosaic',
        skinStrength: 0.35,
        carving: 'runes',
        accentColor: null,
        accentStrength: 0
      }
    }
  };
    // 🔴 STEP 3 — Generate sprites for customs (if any)
    customTiles.forEach((tile, i) => {
      if (!tile || !tile.type) return;
      const tileName = `custom_${tile.type}_${i}`;
      tile.name = tileName;
      const style = {
        palette: visualStyle && visualStyle.palette ? visualStyle.palette : undefined,
        procedure: tile.procedure || {},
        spriteSpec: tile.spriteSpec || null
      };
  dungeon.tiles[tileName] = {
    url: generateSpriteFromStyle(style, `custom_${tile.type}`, require('./roomVisualAssets').spriteName(`${geoKey}_${tileName}`)),
    spriteSpec: tile.spriteSpec || {
      profile: 'flat',
      depth: 0.5,
      heightRatio: 0.9,
      baseWidth: 0.6,
      gridWidth: 0.6,
      detail: {
        bandCount: 0,
        grooveCount: 0,
        grooveDepth: 0.1,
        taper: 0,
        baseHeight: 0.1,
        capHeight: 0.08,
        baseFlare: 0.05,
        capFlare: 0.05,
        wear: 0.2,
        chips: 0.15,
        cracks: 0.15,
        noise: 0.25,
        skin: '',
        skinStrength: 0,
        carving: '',
        accentColor: null,
        accentStrength: 0
      }
    }
  };
    });
    // 🔴 STEP 3b — scene-spec graphics: material textures + pixel-art landmark sprites
    dungeon.geoKey = geoKey;
    try {
      const sceneGfx = applySceneGraphics(dungeon, sceneSpec, { geoKey, customTiles });
      customTiles = dungeon.customTiles;
      console.log('[SceneGfx]', geoKey, JSON.stringify(sceneGfx));
    } catch (e) {
      console.error('[SceneGfx] graphics failed, keeping LLM sprites:', e);
    }

    logDungeonConstruction('scene-graphics', dungeon);
    // 🔴 STEP 4 — Build layout using blueprint (fallback to legacy if missing)
    if (blueprint) {
      buildDungeonFromBlueprint(dungeon, classification, blueprint, customTiles, sceneSpec);
    } else if (classification && classification.indoor === false) {
      buildOutdoorLayout(dungeon, classification, customTiles, sceneSpec);
    } else {
      buildIndoorLayout(dungeon, classification);
    }
  logDungeonConstruction('layout', dungeon);
  applySceneArchitecture(dungeon, sceneSpec, { enabled: process.env.HOLODEK_SCENE_ARCHITECTURE !== '0' });
  require('./fortifiedStairs').install(dungeon, sceneSpec);
  applySceneGeography(dungeon, sceneSpec, { enabled: process.env.HOLODEK_SCENE_GEOGRAPHY !== '0' });
  logDungeonConstruction('geography', dungeon);
  console.info('[SceneExteriorSites]', geoKey, JSON.stringify(buildSceneExteriorSites(dungeon, sceneSpec)));
  logDungeonConstruction('architecture', dungeon);
  // 🔴 STEP 4 — insert doors between floors
  for (let y = 1; y < dungeon.layout.height - 1; y++) {
    for (let x = 1; x < dungeon.layout.width - 1; x++) {
      const key = `${x},${y}`;
      const cell = dungeon.cells[key];
      if (!cell || cell.tile !== "wall" || cell.architectureRole || cell.exteriorRole) continue;
      const N = dungeon.cells[`${x},${y-1}`];
      const S = dungeon.cells[`${x},${y+1}`];
      const E = dungeon.cells[`${x+1},${y}`];
      const W = dungeon.cells[`${x-1},${y}`];
      // vertical gap
      if (N?.tile === "floor" && S?.tile === "floor" && Math.random() < 0.07) {
        cell.tile = "door";
        cell.door = { isDoor: true, isOpen: false };
      }
      // horizontal gap
      if (E?.tile === "floor" && W?.tile === "floor" && Math.random() < 0.07) {
        cell.tile = "door";
        cell.door = { isDoor: true, isOpen: false };
      }
    }
  }
 
  logDungeonConstruction('doors', dungeon);
  // 🔴 STEP 5 — upgrade some walls to torch-walls
  for (let y = 1; y < dungeon.layout.height - 1; y++) {
    for (let x = 1; x < dungeon.layout.width - 1; x++) {
      const key = `${x},${y}`;
      const cell = dungeon.cells[key];
      if (!cell || cell.tile !== "wall" || cell.exteriorRole) continue;
      const N = dungeon.cells[`${x},${y-1}`];
      const S = dungeon.cells[`${x},${y+1}`];
      const E = dungeon.cells[`${x+1},${y}`];
      const W = dungeon.cells[`${x-1},${y}`];
      const floorNeighbors = [N, S, E, W].filter(n => n && n.tile === "floor").length;
      if (floorNeighbors === 0) continue;
      if (Math.random() < 0.10) {
        cell.tile = "torch";
        cell.feature = "torch";
      }
    }
  }
  logDungeonConstruction('torch-walls', dungeon);
    // spawn safe square
    dungeon.cells[`${dungeon.start.x},${dungeon.start.y}`].tile = "floor";
  // 🔴 STEP 6 — put the landmarks the text names into the room
  try {
    applySceneRoofs(dungeon, sceneSpec);
    require('./fortifiedDecor').cover(dungeon, sceneSpec);
    logDungeonConstruction('roof-structure', dungeon);
    const placement = placeSceneLandmarks(dungeon, sceneSpec);
    console.log('[SceneGfx] landmarks placed', geoKey, JSON.stringify(placement));
    console.log('[SceneGfx] objects placed', geoKey, JSON.stringify(placeSceneObjects(dungeon, sceneSpec)));
    DungeonExits.install(dungeon, sceneSpec.exits);
    console.info('[SceneExteriors]', geoKey, JSON.stringify(applySceneExteriors(dungeon, sceneSpec)));
    console.info('[SceneVegetation]', geoKey, JSON.stringify(applySceneVegetation(dungeon, sceneSpec)));
    console.info('[SceneBiomeProps]', geoKey, JSON.stringify(applySceneBiomeProps(dungeon, sceneSpec))); if (typeof CityScenery !== 'undefined') console.info('[CityScenery]', geoKey, JSON.stringify(CityScenery.apply(dungeon, sceneSpec, CityScenery.citySiteFor(sharedState, geoKey)))); if (typeof WastelandPyramids !== 'undefined') console.info('[WastelandPyramids]', geoKey, JSON.stringify(WastelandPyramids.apply(dungeon, sceneSpec, geoKey)));
  } catch (e) {
    console.error('[SceneGfx] landmark placement failed:', e);
  }
  dungeon.puzzleBuildReport = LivingEnvironments.install(dungeon, sceneSpec);
  dungeon.surfaceArtReport = applySurfaceArt(dungeon,sceneSpec);
  console.info('[PuzzleConstruction]', geoKey, JSON.stringify(dungeon.puzzleBuildReport));
  logDungeonConstruction('landmarks-and-objects', dungeon);
  // UPDATED: Pass customTiles to sharedState
  dungeon.sceneSpec = sceneSpec;
  dungeon.sceneCheck = checkSceneAgainstDungeon(sceneSpec, dungeon);
  console.log('[SceneSpec] prose check', geoKey, JSON.stringify(dungeon.sceneCheck));
  roomNameDatabaseString = storeSceneSpecInRoomDb(roomNameDatabaseString, geoKey, sceneSpec);
  if (enteringRoom) RoomEntry.prepare(dungeon, { geoKey,
    fromKey: `${entryPrevious.x},${entryPrevious.y},${entryPrevious.z}`, input: userInput });
  updatedGameConsole = await require('./secretRoomLoot').prepare($, sharedState, dungeon, updatedGameConsole);
  roomNameDatabaseString = sharedState.getRoomNameDatabase();
  await require('./roomHazardAuthoring').prepare($, dungeon, { runId: sharedState.getDungeonRunId() });
  const finalDungeon = finalizeRoomDungeon(geoKey, dungeon, customTiles);
  sharedState.setRoomDungeon(geoCoords, finalDungeon, finalDungeon.customTiles || []);
  sharedState.setLastCoords(geoCoords);
  broadcast({ type: 'dungeonLoaded', geoKey, dungeon: finalDungeon });
  returnObj.dungeon = finalDungeon;
  console.log('Dungeon built with VISUAL STYLE → SPRITE → RAYCASTER');
}

  }
if (enteringRoom && hasRoomDungeon) {
  let cached = sharedState.getRoomDungeonForSimulation(geoCoords);
  if (cached) {
    updatedGameConsole = await require('./secretRoomLoot').prepare($, sharedState, cached, updatedGameConsole);
    roomNameDatabaseString = sharedState.getRoomNameDatabase();
    if(require('./surfaceArtPlacement').restoreFloorMosaics(cached))cached=finalizeRoomDungeon(geoKey,cached,cached.customTiles||[]);
    RoomEntry.prepare(cached, { geoKey, fromKey: `${entryPrevious.x},${entryPrevious.y},${entryPrevious.z}`, input: userInput });
    sharedState.setRoomDungeon(geoCoords, cached, cached.customTiles || []);
    returnObj.dungeon = cached;
    broadcast({ type: 'dungeonLoaded', geoKey, dungeon: cached });
  }
}
return { geoCoords, geoKey };
}

async function generateMissingRoomDetails($, object, construction = null) {
  const constructionReadOnly = key => construction && key !== construction.key && (key === '0,0,0' ||
    construction.assignment?.readOnly?.includes(key) || construction.assignment?.assignments?.some(other => other.destination === key && other.owner !== construction.id) ||
    construction.assignment?.reservations?.some(other => other.key === key && other.id !== construction.id));
  const diversitySeed = ['vitality_contrast', 'auditory_twist', 'conversational_detail'][Math.floor(Math.random() * 3)];
  let roomDescriptionGenerated = false;
  let environmentDescription = '';
  let puzzleInRoom = 'None';
  let puzzleSolution = 'None';
  let needsUpdate = false;

  // ----------------------------
  // Local helpers (scoped to this function)
  // These override the buggy global coord normalization behavior for THIS function call.
  // ----------------------------
  function normalizeCoordKeyLocal(key) {
    if (typeof key !== "string") {
      // Assume it's {x,y,z}
      return coordinatesToString(key);
    }
    const s = key.trim();
    const m = s.match(/x:\s*(-?\d+)\s*,\s*y:\s*(-?\d+)\s*,\s*z:\s*(-?\d+)/i);
    if (m) return `${m[1]},${m[2]},${m[3]}`;
    return s;
  }

  function getRoomSafeLocal(db, key) {
    const normKey = normalizeCoordKeyLocal(key);
    return db[normKey] || null;
  }

  function setRoomSafeLocal(db, key, room) {
    const normKey = normalizeCoordKeyLocal(key);
    db[normKey] = room;
    if (key !== normKey) delete db[key];
    return normKey;
  }

  function isPlainObject(v) {
    return v && typeof v === "object" && !Array.isArray(v);
  }

  function classificationIsMissingOrEmpty(room) {
    if (!room || !isPlainObject(room)) return true;
    if (!isPlainObject(room.classification)) return true;
    return Object.keys(room.classification).length === 0;
  }

  function ensureRoomFlagsConsistent(room) {
    if (!room || !isPlainObject(room)) return;

    // If we have one source-of-truth, propagate to the others.
    if (typeof room.indoor === "boolean") {
      room.classification = isPlainObject(room.classification) ? room.classification : {};
      room.classification.indoor = room.indoor;
      room.isIndoor = room.indoor;
      room.isOutdoor = !room.indoor;
    } else if (room.classification && typeof room.classification.indoor === "boolean") {
      room.indoor = room.classification.indoor;
      room.isIndoor = room.indoor;
      room.isOutdoor = !room.indoor;
    } else if (typeof room.isIndoor === "boolean") {
      room.indoor = room.isIndoor;
      room.classification = isPlainObject(room.classification) ? room.classification : {};
      room.classification.indoor = room.indoor;
      room.isOutdoor = !room.indoor;
    } else if (typeof room.isOutdoor === "boolean") {
      room.indoor = !room.isOutdoor;
      room.isIndoor = room.indoor;
      room.classification = isPlainObject(room.classification) ? room.classification : {};
      room.classification.indoor = room.indoor;
    }
  }

  function mergePaletteIntoClassification(classification, palette) {
    if (!isPlainObject(classification)) classification = {};
    if (!isPlainObject(palette)) return classification;

    // Only set if provided (colorsOnly returns partials)
    if (palette.skyTop != null) classification.skyTop = palette.skyTop;
    if (palette.skyBot != null) classification.skyBot = palette.skyBot;
    if (palette.floorColor != null) classification.floorColor = palette.floorColor;
    if (palette.wallColor != null) classification.wallColor = palette.wallColor;

    return classification;
  }

  function scrubMalformedKeysInDb(db) {
    // Migrate keys like "X:1, Y:0, Z:0" -> "1,0,0"
    // Merge without losing existing room objects/exits/etc.
    for (const key of Object.keys(db)) {
      const norm = normalizeCoordKeyLocal(key);
      if (norm !== key) {
        const incoming = db[key];
        const existing = db[norm];

        if (existing && isPlainObject(existing) && isPlainObject(incoming)) {
          // Merge conservatively: keep existing fields if already present
          db[norm] = { ...incoming, ...existing };
          // Merge nested common structures too
          db[norm].exits = { ...(incoming.exits || {}), ...(existing.exits || {}) };
          db[norm].monsters = existing.monsters || incoming.monsters || { inRoom: "None", equippedProperties: "None", state: "None" };
          db[norm].objects = Array.isArray(existing.objects) ? existing.objects : (Array.isArray(incoming.objects) ? incoming.objects : []);
          db[norm].classification = (isPlainObject(existing.classification) && Object.keys(existing.classification).length)
            ? existing.classification
            : (isPlainObject(incoming.classification) ? incoming.classification : {});
        } else {
          db[norm] = incoming;
        }
        delete db[key];
      }
    }
  }

  async function ensureRoomHasNonEmptyClassification(db, key, inheritFromRoom = null) {
    const normKey = normalizeCoordKeyLocal(key);
    if (constructionReadOnly(normKey)) return;
    const room = db[normKey];
    if (!room) return;

    if (classificationIsMissingOrEmpty(room)) {
      const base = await generateDefaultClassification($, inheritFromRoom, false);
      room.classification = { ...base };
    }

    ensureRoomFlagsConsistent(room);
    db[normKey] = room;
  }

  async function applyPaletteFromDescriptionToRoom(db, key, description) {
    if (!description || !String(description).trim()) return;
    const normKey = normalizeCoordKeyLocal(key);
    if (constructionReadOnly(normKey)) return;
    const room = db[normKey];
    if (!room) return;

    room.classification = isPlainObject(room.classification) ? room.classification : {};
    if (room.planarRealm?.palette) {
      Object.assign(room.classification, room.planarRealm.palette);
      return;
    }

    // IMPORTANT: colors-only based strictly on DESCRIPTION (not name)
    try {
      const palette = await classifyDungeon(description, true);
      room.classification = mergePaletteIntoClassification(room.classification, palette);
    } catch (err) {
      console.error("Palette (colors-only) classifyDungeon failed:", err);
    }

    ensureRoomFlagsConsistent(room);
    db[normKey] = room;
  }

  function persistRoomDb(db) {
    try {
      if (typeof Economy !== 'undefined') {
        const preserved = JSON.parse(Economy.preserve(sharedState.getRoomNameDatabase(), JSON.stringify(db), { trustedNewFields: true }));
        // Later generation still holds these room references; replacing them drops subsequent mutations.
        for (const [key, room] of Object.entries(preserved)) {
          if (isPlainObject(db[key]) && isPlainObject(room)) Object.assign(db[key], room);
          else db[key] = room;
        }
      }
      roomNameDatabaseString = JSON.stringify(db);
      sharedState.setRoomNameDatabase(roomNameDatabaseString);
    } catch (e) {
      console.error("Failed to serialize roomNameDatabasePlain:", e);
      roomNameDatabaseString = "{}";
      sharedState.setRoomNameDatabase(roomNameDatabaseString);
    }
  }

  // ----------------------------
  // Parse current coordinates from updatedGameConsole
  // ----------------------------
  const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
  const currentCoordinates = currentCoordinatesMatch
    ? { x: parseInt(currentCoordinatesMatch[1]), y: parseInt(currentCoordinatesMatch[2]), z: parseInt(currentCoordinatesMatch[3]) }
    : { x: 0, y: 0, z: 0 };

  // Parse common fields
  const roomNameMatch = updatedGameConsole.match(/Room Name: ([^\n]+)/);
  const roomDescriptionMatch = updatedGameConsole.match(/Room Description: ([^\n]+)/);
  const roomExitsMatch = updatedGameConsole.match(/Exits: ([^\n]+)/);
  const adjacentRoomsMatch = updatedGameConsole.match(/Adjacent Rooms: ([^\n]+)/);
  const objectsInRoomMatch = updatedGameConsole.match(/Objects in Room: ([^\n]+)/);
  const exitsInRoomMatch = updatedGameConsole.match(/Exits: ([^\n]+)/);
  const artifactMatch = updatedGameConsole.match(/Next Artifact: ([^\n]+)/);
  const questMatch = updatedGameConsole.match(/Current Quest: ([^\n]+)/);

  let nextArtifact = artifactMatch ? artifactMatch[1].trim() : '';
  let currentQuest = questMatch ? questMatch[1].trim() : '';
  let roomName = roomNameMatch ? roomNameMatch[1].trim() : '';
  let roomDescription = roomDescriptionMatch ? roomDescriptionMatch[1].trim() : '';
  let roomExits = roomExitsMatch ? roomExitsMatch[1].trim() : '';
  let adjacentRooms = adjacentRoomsMatch ? adjacentRoomsMatch[1].trim() : '';
  let objectsInRoom = objectsInRoomMatch ? objectsInRoomMatch[1].trim() : '';
  let exitsInRoom = exitsInRoomMatch ? exitsInRoomMatch[1].trim() : '';

  console.log("Parsed roomName:", roomName);
  console.log("Parsed roomDescription:", roomDescription);
  console.log("Parsed roomExits:", roomExits);
  console.log("Parsed adjacentRooms:", adjacentRooms);

  const roomExitsArray = roomExits && roomExits.toLowerCase() !== 'none'
    ? roomExits.split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
    : [];
  // "None" is a placeholder, not a populated neighbor that can satisfy an exit.
  const existingAdjacentRooms = adjacentRooms.split(',')
    .map(adj => adj.trim().match(/^(north|south|east|west|northeast|southeast|northwest|southwest|up|down|portal):\s*(.+)$/i))
    .filter(match => match && !/^(none|null|undefined|empty)$/i.test(match[2].trim()))
    .map(match => match[1].toLowerCase());

  console.log("Existing Adjacent Rooms:", existingAdjacentRooms);
  console.log("Room Exits Array:", roomExitsArray);

  // ----------------------------
  // Initialize and validate roomNameDatabase
  // ----------------------------
  let roomNameDatabasePlain = {};
  try {
    roomNameDatabasePlain = JSON.parse(roomNameDatabaseString || "{}");
  } catch (e) {
    console.error("Malformed roomNameDatabaseString, initializing empty:", e);
    roomNameDatabasePlain = {};
  }

  // Scrub malformed X/Y/Z keys that were creeping in
  scrubMalformedKeysInDb(roomNameDatabasePlain);

  const coordKey = coordinatesToString(currentCoordinates);
  const startKey = coordinatesToString({ x: 0, y: 0, z: 0 }); // "0,0,0"

  // ----------------------------
  // Ensure start room exists
  // ----------------------------
  let startRoom = getRoomSafeLocal(roomNameDatabasePlain, startKey);
  if (!startRoom) {
    const profile = WorldSetting.startRoomProfile();
    const startClassification = profile ? profile.classification : ((typeof TempleComplex !== 'undefined' ? TempleComplex : null)?.mark || (c => c))(await generateDefaultClassification($, null, true));
    startRoom = {
      name: profile?.name || "Ruined Temple Entrance",
      exhaustionLimit: 4,
      attemptedSearches: 0,
      trapTriggered: false,
      exits: {},
      objects: [],
      indoor: profile?.indoor ?? true,
      classification: startClassification,
      isIndoor: profile?.indoor ?? true,
      isOutdoor: profile ? !profile.indoor : false,
      monsters: { inRoom: "None", equippedProperties: "None", state: "None" }
    };
    setRoomSafeLocal(roomNameDatabasePlain, startKey, startRoom);
  } else if (!constructionReadOnly(startKey)) {
    ensureRoomFlagsConsistent(startRoom);
    setRoomSafeLocal(roomNameDatabasePlain, startKey, startRoom);
  }
  // The starting temple is a fixed interior, even when currency/atlas metadata created its skeleton first.
  if (!constructionReadOnly(startKey) && !startRoom.cityFloorContext) {
  if (typeof WorldSetting !== 'undefined' && WorldSetting.current()) WorldSetting.applyStartRoom(startRoom);
  else { startRoom.indoor = true;
    startRoom.classification = { size: 16, features: ['pillars'], ...startRoom.classification, indoor: true, biome: 'temple' }; }
  ensureRoomFlagsConsistent(startRoom);
  }

  // ----------------------------
  // Ensure current room exists (but DO NOT decide palette unless description exists)
  // ----------------------------
  let currentRoomData = getRoomSafeLocal(roomNameDatabasePlain, coordKey);
  if (!currentRoomData) {
    const inheritFrom = (coordKey === startKey) ? startRoom : null;
    const classification = await generateDefaultClassification($, inheritFrom, false);
    currentRoomData = {
      name: roomName,
      exhaustionLimit: 4,
      attemptedSearches: 0,
      trapTriggered: false,
      exits: {},
      objects: [],
      indoor: classification.indoor,
      classification,
      isIndoor: classification.indoor,
      isOutdoor: !classification.indoor,
      monsters: { inRoom: "None", equippedProperties: "None", state: "None" }
    };
    setRoomSafeLocal(roomNameDatabasePlain, coordKey, currentRoomData);
  } else {
    if (construction || currentRoomData.preparedBuild || FortifiedSites.isFloor(currentRoomData) || currentRoomData.cityRoom) roomName = currentRoomData.name || roomName;
    else currentRoomData.name = roomName || currentRoomData.name;
    ensureRoomFlagsConsistent(currentRoomData);
    setRoomSafeLocal(roomNameDatabasePlain, coordKey, currentRoomData);
  }
  if(currentRoomData.namePending&&!currentRoomData.visited&&!currentRoomData.description&&!currentRoomData.sceneSpec){
    roomName=await require('./holodekRoomWork').locationName($,{destination:{coordinates:coordKey,indoor:currentRoomData.indoor,
      biome:currentRoomData.classification?.biome,kind:currentRoomData.cityRoom?.kind,venue:currentRoomData.cityRoom?.establishmentType,
      city:currentRoomData.cityRoom?.cityName,district:currentRoomData.cityRoom?.districtName,atmosphere:currentRoomData.cityRoom?.atmosphere},
      region:currentRoomData.campaignSetting},Object.values(roomNameDatabasePlain).filter(r=>!r.namePending).map(r=>r.name));
    currentRoomData.name=roomName;delete currentRoomData.namePending;
    updatedGameConsole=updatedGameConsole.replace(/^Room Name:.*$/m,`Room Name: ${roomName}`);
    setRoomSafeLocal(roomNameDatabasePlain,coordKey,currentRoomData);
  }
  if (!construction && currentRoomData.pendingCommunityActivation) {
    const activation = require('./preparedRoomEntry').activate(sharedState, coordKey, updatedGameConsole);
    updatedGameConsole = activation.text;
    if (activation.changed) {
      await Divinity.developBiographies($, sharedState, coordKey);
      roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase());
      currentRoomData = roomNameDatabasePlain[coordKey]; startRoom = roomNameDatabasePlain[startKey];
    }
  }
  // Living region: a room inside a reserved footprint gets its required exits and identity on the foreground path too.
  if (!construction && !currentRoomData.backgroundTopology && !currentRoomData.preparedBuild && !currentRoomData.visited && LivingRegion.obligations(roomNameDatabasePlain, coordKey)) {
    require('./roomBuildTopology').prepare(roomNameDatabasePlain, coordKey, { seed: sharedState.getDungeonRunId?.() || '' });
    currentRoomData = roomNameDatabasePlain[coordKey]; setRoomSafeLocal(roomNameDatabasePlain, coordKey, currentRoomData);
  }
  if (construction || currentRoomData.backgroundTopology || currentRoomData.preparedBuild || FortifiedSites.isFloor(currentRoomData) || currentRoomData.cityRoom || currentRoomData.citySites) {
    updatedGameConsole = updatedGameConsole.replace(/^Room Name:.*$/m, `Room Name: ${currentRoomData.name}`);
    const fixed = Object.keys(currentRoomData.exits || {});
    roomExitsArray.splice(0, roomExitsArray.length, ...fixed);
    existingAdjacentRooms.splice(0, existingAdjacentRooms.length, ...fixed.filter(d => roomNameDatabasePlain[currentRoomData.exits[d].targetCoordinates]?.name));
    updatedGameConsole = updatedGameConsole.replace(/^Exits:.*$/m, `Exits: ${fixed.join(', ')}`);
    const adjacent = fixed.map(d => `${d}: ${roomNameDatabasePlain[currentRoomData.exits[d].targetCoordinates]?.name || 'None'}`).join(', ');
    updatedGameConsole = updatedGameConsole.replace(/^Adjacent Rooms:.*$/m, `Adjacent Rooms: ${adjacent}`);
  }

  // Repair empty/missing classification everywhere (including boss room cases that had `{}`) :contentReference[oaicite:2]{index=2}
  for (const [k, r] of Object.entries(roomNameDatabasePlain)) {
    if (construction && k !== construction.key) continue;
    if (!r) continue;
    if (classificationIsMissingOrEmpty(r)) {
      // inherit from current room if we have it, else start
      const inheritFrom = (coordKey === k && currentRoomData) ? currentRoomData : (startRoom || null);
      const base = await generateDefaultClassification($, inheritFrom, false);
      r.classification = { ...base };
    }
    ensureRoomFlagsConsistent(r);
    roomNameDatabasePlain[k] = r;
  }

  // Also ensure boss room key exists + classification non-empty (if console provides it)
  try {
    const bossRoomCoordinatesMatch = updatedGameConsole.match(/Boss Room Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
    if (bossRoomCoordinatesMatch) {
      const bossKey = coordinatesToString({
        x: parseInt(bossRoomCoordinatesMatch[1]),
        y: parseInt(bossRoomCoordinatesMatch[2]),
        z: parseInt(bossRoomCoordinatesMatch[3])
      });

      const bossRoomNameMatch = updatedGameConsole.match(/Next Boss Room: ([^\n]+)/);
      const bossRoomName = bossRoomNameMatch ? bossRoomNameMatch[1].trim() : "Boss Room";

      if (!roomNameDatabasePlain[bossKey]) {
        // Create skeleton if missing
        const shape = await classifyDungeon(bossRoomName, false);
        roomNameDatabasePlain[bossKey] = {
          name: bossRoomName,
          exhaustionLimit: null,
          attemptedSearches: 0,
          trapTriggered: false,
          exits: {},
          objects: [],
          monsters: { inRoom: "None", equippedProperties: "None", state: "None" },
          indoor: shape.indoor,
          classification: {
            indoor: shape.indoor,
            size: shape.size ?? 32,
            biome: shape.biome ?? "temple",
            features: shape.features ?? [],
            // DEFER palette until description exists:
            skyTop: null,
            skyBot: null,
            floorColor: null,
            wallColor: null
          },
          isIndoor: shape.indoor,
          isOutdoor: !shape.indoor
        };
      }
      await ensureRoomHasNonEmptyClassification(roomNameDatabasePlain, bossKey, currentRoomData || startRoom || null);
    }
  } catch (e) {
    console.error("Boss-room classification ensure failed:", e);
  }

  // Persist after repair/scrub
  persistRoomDb(roomNameDatabasePlain);

  // If we entered a room that ALREADY has a description in the console, apply palette now (colors-only)
  if (roomDescription && roomDescription.toLowerCase() !== "none") {
    await applyPaletteFromDescriptionToRoom(roomNameDatabasePlain, coordKey, roomDescription);
    persistRoomDb(roomNameDatabasePlain);
  }
    
      // --- Ensure indoor/outdoor classification exists for this room ---
  // We do this once per room (or if classification is missing), BEFORE puzzles.

    
    // Wherever sharedState.getRoomMusic() is called (e.g., before isNewRoom or in getOrGenerateRoomMusic)
 /*   const coordsToUse = currentCoordinates || { x: 0, y: 0, z: 0 };
    const existingMusic = sharedState.getRoomMusic(coordsToUse);
    console.log('getRoomMusic called with coords:', coordsToUse, 'result:', existingMusic);
    
    // NEW: Trigger music generation/loading right after room details
    let currentRoomMusic = await $.run($ => getOrGenerateRoomMusic($, coords, roomDescription, monstersInRoom));
    
    // NEW: Immediately render to SID/WAV (overwrites current_room files)
    await renderRoomMusic(currentRoomMusic);
    
    // Store in returnObj for client (optional, for status updates)
    returnObj.musicArrangement = currentRoomMusic;*/

    // The initial boilerplate still needs the original full population pipeline.
    const missingAdjacentRooms = roomExitsArray.filter(direction => !existingAdjacentRooms.includes(direction));
    const missingDescription = !roomDescription || /^(none|null|undefined)$/i.test(roomDescription);
    if (typeof CampaignSetting !== 'undefined' && process.env.CAMPAIGN_SETTING !== 'off' && !currentRoomData.campaignSetting && missingDescription) {
      const kind = CampaignSetting.inferKind(currentRoomData);
      CampaignSetting.install(roomNameDatabasePlain, coordKey, CampaignSetting.plan({ database: roomNameDatabasePlain,
        targetKey: coordKey, template: kind, seed: sharedState.getDungeonRunId?.() || '' }));
    }
    const startupBoilerplate = coordKey === startKey && roomName === 'Ruined Temple Entrance' &&
      /^You find yourself standing in the first room of the afterlife at the Ruined Temple\b/.test(roomDescription);
    const savedDescription = [currentRoomData.description, currentRoomData.roomDescription, currentRoomData.sceneSpec?.source?.description]
      .some(value => typeof value === 'string' && value.trim() && !/^(none|null|undefined)$/i.test(value.trim()));
    const alreadyPopulated = currentRoomData.populationComplete === true || !missingDescription &&
      (!startupBoilerplate || savedDescription || currentRoomData.visited === true ||
        roomExitsArray.length > 0 && missingAdjacentRooms.length === 0);
    const shouldPopulateRoom = !alreadyPopulated && (missingAdjacentRooms.length > 0 || missingDescription);
    console.info('[RoomPopulation]', JSON.stringify({ phase: 'decision', geoKey: coordKey,
      exits: roomExitsArray, existingAdjacentRooms, missingAdjacentRooms, missingDescription,
      alreadyPopulated, repairNeighbors: alreadyPopulated && missingAdjacentRooms.length > 0, generate: shouldPopulateRoom }));
    if (alreadyPopulated) {
      currentRoomData.populationComplete = true;
      const offsets = { north: [0, 1, 0], south: [0, -1, 0], east: [1, 0, 0], west: [-1, 0, 0],
        northeast: [1, 1, 0], southeast: [1, -1, 0], northwest: [-1, 1, 0], southwest: [-1, -1, 0],
        up: [0, 0, 1], down: [0, 0, -1] };
      const repaired = [];
      for (const direction of new Set(missingAdjacentRooms)) {
        if (!Object.hasOwn(offsets, direction)) continue;
        const [dx, dy, dz] = offsets[direction];
        const exit = currentRoomData.exits?.[direction];
        const targetKey = exit?.targetCoordinates ? normalizeCoordKeyLocal(exit.targetCoordinates) :
          coordinatesToString({ x: currentCoordinates.x + dx, y: currentCoordinates.y + dy, z: currentCoordinates.z + dz });
        if (targetKey === coordKey) continue;
        if (constructionReadOnly(targetKey)) continue;
        let neighbor = getRoomSafeLocal(roomNameDatabasePlain, targetKey);
        let name = neighbor?.name;
        if (!name || /^(none|null|undefined|empty)$/i.test(String(name).trim())) {
          name = await require('./holodekRoomWork').roomName($, { database: roomNameDatabasePlain,
            sourceKey: coordKey, sourceName: roomName, direction,
            forceOutdoor: !WorldSetting.current() && coordKey === startKey && roomExitsArray.length > 1 && direction === roomExitsArray[0] });
        }
        if (!neighbor) {
          let shape;
          try { shape = await classifyDungeon(name, false); }
          catch { shape = WorldSetting.current() ? require('./homebrewStoryPrompts').defaultShape() : { indoor: true, size: 32, biome: 'temple', features: [] }; }
          const outdoorEntrance = !WorldSetting.current() && coordKey === startKey && roomExitsArray.length > 1 && direction === roomExitsArray[0];
          const indoor = outdoorEntrance ? false : shape.indoor;
          neighbor = { name, exhaustionLimit: null, attemptedSearches: 0, trapTriggered: false,
            exits: {}, objects: [], monsters: { inRoom: 'None', equippedProperties: 'None', state: 'None' },
            indoor, isIndoor: indoor, isOutdoor: !indoor,
            classification: { ...shape, indoor, ...(outdoorEntrance ? { biome: 'wasteland' } : {}) } };
        } else if (neighbor.name !== name) neighbor.name = name;
        setRoomSafeLocal(roomNameDatabasePlain, targetKey, neighbor);
        currentRoomData.exits ||= {};
        // Keep existing targets, locks, keys and any other exit metadata intact.
        currentRoomData.exits[direction] = { status: 'open', ...exit, targetCoordinates: exit?.targetCoordinates || targetKey };
        repaired.push(direction);
      }
      if (repaired.length) {
        const namedEntries = new Map(adjacentRooms.split(',').map(entry => {
          const match = entry.trim().match(/^(\w+):\s*(.+)$/);
          return match ? [match[1].toLowerCase(), entry.trim()] : [null, null];
        }));
        const entries = roomExitsArray.map(direction => {
          if (!repaired.includes(direction)) return namedEntries.get(direction) || `${direction}: None`;
          const exit = currentRoomData.exits[direction];
          const name = getRoomSafeLocal(roomNameDatabasePlain, exit.targetCoordinates)?.name;
          return `${direction}: ${name}${exit.status !== 'open' ? ` (${exit.status})` : ''}`;
        }).join(', ');
        updatedGameConsole = updatedGameConsole.replace(/^(Adjacent Rooms:)[^\r\n]*/m, (_, label) => `${label} ${entries}`);
        needsUpdate = true;
        console.info('[RoomPopulation]', JSON.stringify({ phase: 'neighbor-repair', geoKey: coordKey, repaired }));
      }
      persistRoomDb(roomNameDatabasePlain);
    }
    // Mode 4 starts with an authored description, not an authored resident cast.
    // Repair only that missing component, preserving puzzles, loot and room geometry.
    if (alreadyPopulated && !missingDescription && typeof WorldSetting !== 'undefined' && require('./inhabitantGeneration').needsStartingResidents(currentRoomData, coordKey, !!WorldSetting.current())) {
      persistRoomDb(roomNameDatabasePlain);
      await $.run(agent => generateRoomInhabitantPopulation(agent, roomName, roomDescription, coordKey));
      const generated = JSON.parse(sharedState.getRoomNameDatabase() || '{}')[coordKey];
      if (!generated?.inhabitants?.authoredAt) throw new Error('Starting residents were not generated.');
      Object.assign(currentRoomData, generated, { startingResidentsComplete: true });
      persistRoomDb(roomNameDatabasePlain);
      needsUpdate = true;
      console.info('[RoomPopulation]', JSON.stringify({ phase: 'starting-residents', geoKey: coordKey,
        actors: Object.keys(generated.inhabitants.actors).length }));
    }
    // world1 CITY_SITES: entering a placed city room installs the full city plan (named skeleton rooms; prose comes later from the model).
    await require('./cityAuthoring').ensure($, currentRoomData, { seed: sharedState.getDungeonRunId?.() || '', ecology: require('./settingEcology').get(roomNameDatabasePlain) });
    try { const cityReport = CitySites.install(roomNameDatabasePlain, coordKey, { seed: sharedState.getDungeonRunId?.() || '' });
      if (cityReport.status === 'installed') { const d = cityReport.direction; if (!roomExitsArray.includes(d)) roomExitsArray.push(d); if (!existingAdjacentRooms.includes(d)) existingAdjacentRooms.push(d);
        updatedGameConsole = updatedGameConsole.replace(/^Exits:.*$/m, `Exits: ${roomExitsArray.join(', ')}`); persistRoomDb(roomNameDatabasePlain); }
      if (cityReport.status !== 'skipped') console.info('[CitySites]', coordKey, JSON.stringify(cityReport)); } catch (cityErr) { console.error('[CitySites] install failed', coordKey, cityErr?.message); }
    if (require('./worldFlags').on('CITY_COMPLETE') && currentRoomData.citySites) persistRoomDb(roomNameDatabasePlain);
    if (require('./worldFlags').on('CITY_COMPLETE') && currentRoomData.cityRoom) persistRoomDb(roomNameDatabasePlain);
    if (shouldPopulateRoom) {
        const villageRecall = await CampaignMemory.appendPlanning($, sharedState,
          'new location: settlement needs, siege pressures, unresolved choices and local relationships',
          { consoleText: updatedGameConsole, details: currentRoomData.name });
        const villageReport = await $.run(agent => Villages.prepare(agent, roomNameDatabasePlain, coordKey, {
          ...snapshotQuestContext(sharedState, updatedGameConsole), seed: sharedState.getDungeonRunId?.() || '', recalled: villageRecall,
          reservedDirections: roomExitsArray
        }));
        if (villageReport.status === 'installed') {
          roomExitsArray.splice(0, roomExitsArray.length, ...new Set([...roomExitsArray, ...Object.keys(currentRoomData.exits)]));
          for (const b of currentRoomData.villagePlan.buildings) existingAdjacentRooms.push(b.direction);
          updatedGameConsole = updatedGameConsole.replace(/^Exits:.*$/m, `Exits: ${roomExitsArray.join(', ')}`);
          persistRoomDb(roomNameDatabasePlain);
        }
        const portalReport = await $.run(agent => PlanarPortals.prepare(agent, roomNameDatabasePlain, coordKey, {
          ...snapshotQuestContext(sharedState, updatedGameConsole), seed: sharedState.getDungeonRunId?.() || '', recalled: villageRecall
        }));
        if (currentRoomData.exits?.portal) {
          if (!roomExitsArray.includes('portal')) roomExitsArray.push('portal');
          if (!existingAdjacentRooms.includes('portal')) existingAdjacentRooms.push('portal');
          updatedGameConsole = updatedGameConsole.replace(/^Exits:.*$/m, `Exits: ${roomExitsArray.join(', ')}`);
        }
        if (villageReport.status === 'installed' || portalReport.status === 'installed') {
          persistRoomDb(roomNameDatabasePlain);
          await CampaignPlanningLog.capture(sharedState, 'village and planar portal planning');
        }
        console.log("Generating new room details due to missing description or incomplete exits.");
            $.model = "gpt-4.1-mini";
            $.temperature = 1.2;
            StoryPrompts.appendOriginal($);
            if (StoryPrompts.isHolodek1()) await StoryPrompts.injectRecall($, { userInput: 'describe this newly entered room: look, light, sounds, smells, objects, exits', consoleText: updatedGameConsole, focus: roomName });
        
    //    await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for the current room taking into account the previous locations in the maze including whether the character was inside or outside to ensure that rooms are connected in a manner that tells the story of underworld, its characteristics and the game's lore. The underworld plane, Tartarus, which includes the Ruined Temple's many rooms, and outside of which is a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.`;
  //      const generationResultName = await $.assistant.generation({ maxTokens: 40 });
  //      roomName = generationResultName.content.trim();
  //      updatedGameConsole = updatedGameConsole.replace(/Room Name: .*/, `Room Name: ${roomName}`);

        // Generate room description
// Generate room description
// Generate room description
    // Generate room description (only when missing)
    const floorGuidance = FortifiedSites.describe(currentRoomData);
    if (floorGuidance) await $.assistant`${floorGuidance}`;
    const villageGuidance = Villages.describe(currentRoomData);
    if (villageGuidance) await $.assistant`${villageGuidance}`;
    const cityGuidance = CitySites.describe(currentRoomData);
    if (cityGuidance) await $.assistant`${cityGuidance}`;
    const planarGuidance = PlanarPortals.describe(currentRoomData.planarRealm);
    if (planarGuidance) await $.assistant`${planarGuidance}`;
    const existingIntent = describeEnvironmentIntent(currentRoomData.environmentIntent);
    if (existingIntent) await $.assistant`${existingIntent}`;
    const worldContext = buildRoomWorldContext(roomNameDatabasePlain, currentCoordinates,
      { exits: roomExitsArray, quest: snapshotQuestContext(sharedState, updatedGameConsole) });
    console.info('[WorldContext]', JSON.stringify(worldContext));
    if (WorldSetting.current()) {
      require('./homebrewStoryPrompts').appendRoom($, { roomName, worldContext, diversitySeed });
    } else {
    await $.assistant`Conditional world context for this newly described room: ${JSON.stringify(worldContext)}
Use only known facts here, not an invented list of exits. If outdoors, describe real terrain, walkable approaches and suitable dead vegetation, not only abstract metaphors. If a known route leads to an indoor building, describe that destination's exterior, forecourt and physical entrance; its other walls enclose the building, while the surrounding perimeter can be explored. If a route leads outdoors, it is a continuation through the region rather than an arbitrary indoor hall. If indoors and linked to the same complex, distinguish deeper interior passages from gateways to exterior courts or wasteland. The Ruined Temple is a large complex, not a single shed, and can have multiple entrance rooms connected by its interior. Keep each known complex's architectural identity coherent. The journey ultimately heads toward Hades and Arithus, but do not rush, teleport, complete quests, invent visible exits, or change encounter mechanics. Plan a few plausible developments ahead using existing neighbor names and quest context, leaving branches, surprises, settlements, ruins and environmental challenges imaginative and responsive to player choices. Choose what lies along the road; this is not a fixed sequence of scenes. Hints of Hades can motivate the journey without prematurely revealing the finale. These distinctions supplement the existing system prompt and never replace startup, monster, item, puzzle or quest generation.`;
    await $.assistant`Physical architecture guidance for newly described locations: describe concrete, navigable buildings, not only metaphors. Match the existing room name and biome; never replace an already described room. Use one dominant plan, with a few coherent nested structures: Roman temples, basilicas, forums, amphitheaters, theaters, chariot circuses, bathhouses, granaries/horrea, atrium houses/domus, villas, insula courtyards, aqueduct arcades or monumental arches; or motte-and-bailey, shell-keep, stone-keep or concentric castles. Indoor halls and corridors are normally roofed, with explicitly located open courtyards or ruined sections. Mention an appropriate roof where relevant: barrel/groin/ribbed/fan vault, timber or hammerbeam roof, boarded or gold-coffered ceiling, pendentive or squinch dome. Pillars support grouped buildings, not random farms. A pedimented portico may lead into a rotunda inside a larger complex. These are visual construction cues, not new inventory items, exits, characters or rules. Do not list every style; choose what serves this location's lore and physical use.`;
    if (!(typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1())) // holodek-1 only: the compact room work order below carries this instruction
    await $.assistant`Generate a unique description without using the word "you" for the ${roomName} taking into account the previous locations in the maze including whether the character was inside or outside to ensure that rooms are connected in a manner that tells the story of underworld, its characteristics and the game's lore, using the current game console as a guide, including the room's features, history and purpose in the functioning of the underworld, but don't mention any exits, portable objects or NPCs. Make up the room's purpose based on the name, its features and the history of the room while drawing upon the game's lore. To make each room and story element feel unique and captivating, draw inspiration from diverse sources like ancient myths (e.g., Greek labyrinths with psychological twists), surreal literature (e.g., infinite libraries or absurd bureaucracies), or modern fantasy (e.g., dreamlike underworlds). Avoid repeating themes from history,choose a new one: madness, rebirth, betrayal, etc. Infuse strangeness: subvert expectations (e.g., a 'wasteland' room that's a living memory palace of forgotten gods). Vary from history: Scan conversation history for last motif (e.g., 'decay' → subvert with contrast element from  ${diversitySeed}); limit repeats (e.g., 'whispers/shadows' ≤1). Connect sensory details to the history or purpose of the room—no stacking motifs. Make it thought-provoking: Tie to 1 theme (mortality/corruption/redemption) with personal stakes (e.g., [generalized: a haunting echo of lost oaths])—vary from examples, no direct repeats. Vary tone per room: One might be eerie and introspective, another chaotic and humorous. Ensure every description, quest, or interaction reveals a new lore fragment or moral dilemma, building toward the overarching Mortacia plot. Avoid repetition—make this room distinctly different from previous ones in the conversation history. Occasionally include a quote in the past tence from a sage or some other prominent figure from Danae who once wrote describing the significance, purpose or history of the room dating the text and include the book's title. STYLE — Storybook:- Occasionally adopt a fairy-tale / story lilt with light rhyme and meter. - Keep crystal clarity for actions/adjudication. Do NOT rhyme rules, coordinates, inventory, or outcomes like damage/XP. - Do not alter proper nouns, item names, stats, exits, or coordinates; never obscure actionable info with rhyme. - Rhymes can carry character flavor (friendly NPCs = playful riddles; monsters = sly or crooked half-rhymes; ancients = solemn couplets). - Cap lilt/rhymes: Use in 1 element only if seed fits; skip for auditory. - If apt, echo a regional refrain once in a while (not every turn). - Motif cap: Replace repeats with seed alternatives.`;
    if (coordKey === startKey && !currentRoomData.cityFloorContext) await $.assistant`[START-ROOM] Ruined Temple Entrance at 0,0,0 is an INDOOR temple chamber with a roof, walls and interior floor. Describe the party inside it. Tartarus's dunes and yellow sky are beyond the outdoor exit, not the ground or open sky of this chamber. This fixed physical rule overrides environmental poetry and variability hints. [/START-ROOM]`;
    }
    $.user`FYI: Variability seed for this turn—infuse subtle contrast: ${diversitySeed}. Await next.`;
    // A matching background description is consumed once; mechanics and population still run here.
    const pregeneratedDescription = AdjacentRooms.take(coordKey, roomName, sharedState.getDungeonRunId?.() || '', currentRoomData);
    if (pregeneratedDescription) roomDescription = pregeneratedDescription;
    else roomDescription = await RoomDescription.generate($, { name: roomName, coordinates: coordKey,
      classification: currentRoomData.classification, room: currentRoomData, worldContext,
      physicalGuidance: [floorGuidance, villageGuidance, cityGuidance, planarGuidance].filter(Boolean) });
    // The console protocol reads one line per field. Keep the authored paragraphs in the room record for display.
    if (roomDescription.includes('\n\n')) currentRoomData.descriptionProse = roomDescription;
    else delete currentRoomData.descriptionProse;
    roomDescription = RoomDescription.consoleLine(roomDescription);
    updatedGameConsole = updatedGameConsole.replace(/Room Description: .*/, () => `Room Description: ${roomDescription}`);
    roomDescriptionGenerated = true;

    // NOW (and only now): decide palette from DESCRIPTION for the CURRENT room
    await applyPaletteFromDescriptionToRoom(roomNameDatabasePlain, coordKey, roomDescription);

    // Objects generation
    const shouldGenerateObjects = Math.random() < 1.00;
    let objects = [];
    if (shouldGenerateObjects) {
      objects = await $.run($ => generateRoomObjects($, roomName, roomDescription, currentRoomData));
      let objectsInRoomArr = [];
      let objectMetadata = [];
      for (const object of objects) {
        if (object.item_source === require('./itemAuthoring').SOURCE) {
          objectsInRoomArr.push(object.name); objectMetadata.push(object); continue;
        }
        if (/\bhealing\b.*\b(potion|elixir|vial|draught)\b|\b(potion|elixir|vial|draught)\b.*\bhealing\b/i.test(object.name)) {
          const potion = require('../assets/economyRules').healingPotion(getRandomInt(3, 10));
          object.name = potion.name; object.type = potion.type;
          objectsInRoomArr.push(potion.name); objectMetadata.push(potion); continue;
        }
        const objectModifiers = await $.run($ => generateObjectModifiers($, object));
        objectsInRoomArr.push(object.name);
        objectMetadata.push({ name: object.name, type: object.type, ...objectModifiers });
      }
      const objectPropertiesString = objectMetadata
        .map(obj => obj.consumable_kind || obj.item_source ? JSON.stringify(obj) : `{name: "${obj.name}", type: "${obj.type}", attack_modifier: ${obj.attack_modifier}, damage_modifier: ${obj.damage_modifier}, ac: ${obj.ac}, magic: ${obj.magic}}`)
        .join(', ');
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room: .*/, `Objects in Room: ${objectsInRoomArr.join(', ')}`);
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: .*/, `Objects in Room Properties: ${objectPropertiesString}`);
      console.log("Object Metadata:", objectPropertiesString);
      Economy.registerGround(currentRoomData, updatedGameConsole, coordKey);
    } else {
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room: .*/, `Objects in Room: None`);
      updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: .*/, `Objects in Room Properties: None`);
    }

    $.model = "gpt-4.1-mini";
    $.temperature = 1.0;
    await $.assistant`Current Game Console (only monsters within shouting distance): ${gameConsoleForPerception()}`;

    // Generate new adjacent rooms (names)
    const questIntentContext = snapshotQuestContext(sharedState, updatedGameConsole);
    const bossIntentNumbers = questIntentContext.bossCoordinates.match(/-?\d+/g);
    const namingDirections = roomExitsArray.filter(direction => !existingAdjacentRooms.includes(direction) &&
      !constructionReadOnly(currentRoomData.exits?.[direction]?.targetCoordinates));
    const frontierIntent = await chooseEnvironmentIntents($, { coords: currentCoordinates,
      directions: namingDirections, database: roomNameDatabasePlain,
      currentQuest: questIntentContext.currentQuest, tasks: questIntentContext.tasks, taskIndex: questIntentContext.taskIndex,
      nextBoss: questIntentContext.nextBoss, nextBossRoom: questIntentContext.nextBossRoom,
      bossCoordinates: bossIntentNumbers?.length === 3 ? { x: +bossIntentNumbers[0], y: +bossIntentNumbers[1], z: +bossIntentNumbers[2] } : null,
      sourceIndoor: currentRoomData.indoor, seed: sharedState.getDungeonRunId?.() || '',
      completedQuests: Number(updatedGameConsole.match(/^Quests Achieved:\s*(\d+)/m)?.[1]) || 0 });
    console.info('[EnvironmentIntent]', coordKey, JSON.stringify(frontierIntent));
    let newAdjacentRooms = {};
    const localNaming = typeof $.run === 'function' || !!WorldSetting.current() || (typeof StoryPrompts !== 'undefined' && (StoryPrompts.isHolodek1() || StoryPrompts.isLocalPlay?.()));
    if (localNaming) {
      newAdjacentRooms = await require('./holodekRoomWork').adjacentNames($, { database: roomNameDatabasePlain,
        sourceKey: coordKey, sourceName: roomName, directions: namingDirections, batch: true,
        intents: frontierIntent.intents, outdoorDirection: !WorldSetting.current() && coordKey === startKey && roomExitsArray.length > 1 ? roomExitsArray[0] : null });
    } else if (roomName === 'Ruined Temple Entrance' && roomExitsArray.length > 1 && !existingAdjacentRooms.includes(roomExitsArray[0])) {
      console.log("Generating a room name for the first exit leading to the Wastelands of Tartarus.");
      const guidance = describeEnvironmentIntent(frontierIntent.intents[roomExitsArray[0]]);
      if (guidance) await $.assistant`${guidance}`;
      $.model = "gpt-4.1-mini";
      $.temperature = 1.0;
      if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) await $.assistant`Name the room connected to the Ruined Temple Entrance to the ${roomExitsArray[0]}, an outdoor area of the wastelands outside the temple. Reply with the name only: no punctuation, no description. It must be unique, fit what lies that way (temple halls deeper inside or the outdoor wastes) and must not reuse a name or theme from earlier rooms.`; // holodek-1 only
      else await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for the room connected to the Ruined Temple Entrance to the ${roomExitsArray[0]} leading to the wastelands of Tartarus. This room is an outdoor area away from the Ruined Temple in the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons, with the ultimate goal of finding the gateway to Hades, the city of the dead and realm of the damned. Avoid repeating themes from history,choose a new one: madness, rebirth, betrayal, etc. Vary from prior: Subvert last motif with a contrasting element.`;
      const generationResultName = await $.assistant.generation({ maxTokens: 40 });
      newAdjacentRooms[roomExitsArray[0]] = require('./generatedNames').roomName(generationResultName.content).trim();
    } else if (roomName === 'Ruined Temple Entrance' && roomExitsArray.length === 1 && !existingAdjacentRooms.includes(roomExitsArray[0])) {
      const guidance = describeEnvironmentIntent(frontierIntent.intents[roomExitsArray[0]]);
      if (guidance) await $.assistant`${guidance}`;
      $.model = "gpt-4.1-mini";
      $.temperature = 1.0;
      if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) await $.assistant`Name the room connected to the Ruined Temple Entrance to the ${roomExitsArray[0]}. Reply with the name only: no punctuation, no description. It must be unique, fit what lies that way (temple halls deeper inside or the outdoor wastes) and must not reuse a name or theme from earlier rooms.`; // holodek-1 only
      else await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for a room connected to the Ruined Temple Entrance to the ${roomExitsArray[0]} taking into account the conversation history, the current location and coordinates in the game console, the previous locations in the maze including whether the character was inside or outside to ensure that rooms are connected in a manner that tells the story of underworld, its characteristics and the game's lore, using the current game console as a guide, including the room's features, history and purpose in the functioning of the underworld, but don't mention any exits, portable objects or NPCs. When the game begins and there is more than one exit in the first room, one of the exits must always lead outside into the wastelands of Tartarus, and the other exits must always lead further into the temple's many rooms, sites, cities, markets, communities, etc. Elsewhere in the temple, further exits again lead deeper into the temple and the subterranean parts of the underworld, while others may yet lead outdoors into the wastelands of Tartarus. In the wastelands, exits lead further into the plane of Tartarus including any sites, ruins, cities, markets, communities, etc. that populate the outdoor parts of the underworld. Overall, many sites in the temple and in Tartarus were dedicated to or once used by Mortacia or other individual deities named in the pantheon before Tartarus fell into disorder, or were created as a consequence and as a reflection of actions taken by mortals in the world of Danae. The game takes place in both the Ruined Temple's many rooms which are situated in the underworld plane, Tartarus, and outdoors in Tartarus itself, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons, with the ultimate goal of finding the gateway to Hades, the city of the dead and realm of the damned. Avoid repeating themes from history,choose a new one: madness, rebirth, betrayal, etc. Vary from prior: Subvert last motif with a contrasting element.`;
      const generationResultName = await $.assistant.generation({ maxTokens: 40 });
      newAdjacentRooms[roomExitsArray[0]] = require('./generatedNames').roomName(generationResultName.content).trim();
    }
    for (const exit of roomExitsArray.slice(1)) {
      if (!localNaming && namingDirections.includes(exit)) {
        const guidance = describeEnvironmentIntent(frontierIntent.intents[exit]);
        if (guidance) await $.assistant`${guidance}`;
        $.model = "gpt-4.1-mini";
        $.temperature = 1.0;
        if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) await $.assistant`Name the room connected to the ${roomName} to the ${exit}. Reply with the name only: no punctuation, no description. It must be unique, fit what lies that way (temple halls deeper inside or the outdoor wastes) and must not reuse a name or theme from earlier rooms.`; // holodek-1 only
        else await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for a room connected to the ${roomName} to the ${exit} taking into account the conversation history, the current location and coordinates in the game console, the previous locations in the maze including whether the character was inside or outside to ensure that rooms are connected in a manner that tells the story of underworld, its characteristics and the game's lore, using the current game console as a guide, including the room's features, history and purpose in the functioning of the underworld, but don't mention any exits, portable objects or NPCs. When the game begins and there is more than one exit in the first room, one of the exits must always lead outside into the wastelands of Tartarus, and the other exits must always lead further into the temple's many rooms, sites, cities, markets, communities, etc. Elsewhere in the temple, further exits again lead deeper into the temple and the subterranean parts of the underworld, while others may yet lead outdoors into the wastelands of Tartarus. In the wastelands, exits lead further into the plane of Tartarus including any sites, ruins, cities, markets, communities, etc. that populate the outdoor parts of the underworld. Overall, many sites in the temple and in Tartarus were dedicated to or once used by Mortacia or other individual deities named in the pantheon before Tartarus fell into disorder, or were created as a consequence and as a reflection of actions taken by mortals in the world of Danae. The game takes place in both the Ruined Temple's many rooms which are situated in the underworld plane, Tartarus, and outdoors in Tartarus itself, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons, with the ultimate goal of finding the gateway to Hades, the city of the dead and realm of the damned. Avoid repeating themes from history,choose a new one: madness, rebirth, betrayal, etc. Vary from prior: Subvert last motif with a contrasting element.`;
        const generationResultName = await $.assistant.generation({ maxTokens: 40 });
        newAdjacentRooms[exit] = require('./generatedNames').roomName(generationResultName.content).trim();
      }
    }

    if (!localNaming) for (const name of Object.values(newAdjacentRooms)) if (!require('./generatedNames').validRoomName(name)) throw Error('Room naming returned an invalid destination name.');
    // Direction map (unchanged)
    const directionMap = {
      north: { x: 0, y: 1, z: 0 },
      south: { x: 0, y: -1, z: 0 },
      east: { x: 1, y: 0, z: 0 },
      west: { x: -1, y: 0, z: 0 },
      northeast: { x: 1, y: 1, z: 0 },
      southeast: { x: 1, y: -1, z: 0 },
      northwest: { x: -1, y: 1, z: 0 },
      southwest: { x: -1, y: -1, z: 0 },
      up: { x: 0, y: 0, z: 1 },
      down: { x: 0, y: 0, z: -1 }
    };

    // SPECIAL: entrance first exit is outdoors if multiple exits
    if (WorldSetting.isCotGPlay() && coordKey === startKey && roomExitsArray.length > 1) {
      const firstDir = roomExitsArray[0];
      const offset = directionMap[firstDir] || { x: 0, y: 0, z: 0 };
      const outCoord = {
        x: currentCoordinates.x + offset.x,
        y: currentCoordinates.y + offset.y,
        z: currentCoordinates.z + offset.z
      };
      const outKey = coordinatesToString(outCoord);
      if (!roomNameDatabasePlain[outKey]) {
      let wastelandShape;
      try {
        wastelandShape = await classifyDungeon(newAdjacentRooms[firstDir] || "Wastelands of Tartarus", false);
      } catch (err) {
        console.error(`classifyDungeon failed for outdoor ${outKey}:`, err);
        wastelandShape = { indoor: false, size: 32, biome: 'wasteland', features: ['mountains', 'sandstorms'] };
      }

      const existingOutside = roomNameDatabasePlain[outKey] || {};
      roomNameDatabasePlain[outKey] = {
        name: newAdjacentRooms[firstDir] || "Wastelands of Tartarus",
        exhaustionLimit: existingOutside.exhaustionLimit ?? null,
        attemptedSearches: existingOutside.attemptedSearches ?? 0,
        trapTriggered: existingOutside.trapTriggered ?? false,
        exits: existingOutside.exits ?? {},
        objects: existingOutside.objects ?? [],
        monsters: existingOutside.monsters ?? { inRoom: "None", equippedProperties: "None", state: "None" },
        indoor: false,
        classification: {
          indoor: false,
          size: wastelandShape.size ?? 32,
          biome: 'wasteland',
          features: [...(wastelandShape.features ?? []), ...(existingOutside.classification?.features ?? [])],
          // DEFER palette until description exists:
          skyTop: null,
          skyBot: null,
          floorColor: null,
          wallColor: null
        },
        isIndoor: false,
        isOutdoor: true
      };
      console.log(`Forced outdoor skeleton for ${outKey}:`, roomNameDatabasePlain[outKey].classification);
      }
    }

    // Eagerly create ALL new adjacent rooms with SHAPE ONLY (palette deferred)
    for (const [dir, newRoomName] of Object.entries(newAdjacentRooms)) {
      const offset = directionMap[dir] || { x: 0, y: 0, z: 0 };
      const newCoord = {
        x: currentCoordinates.x + offset.x,
        y: currentCoordinates.y + offset.y,
        z: currentCoordinates.z + offset.z
      };
      const newKey = coordinatesToString(newCoord);

      if (roomNameDatabasePlain[newKey] || constructionReadOnly(newKey)) continue;

      let roomShape;
      try {
        roomShape = await classifyDungeon(newRoomName, false);
      } catch (err) {
        console.error(`classifyDungeon failed for ${newKey}:`, err);
        roomShape = WorldSetting.current() ? require('./homebrewStoryPrompts').defaultShape() : { indoor: true, size: 32, biome: 'temple', features: [] };
      }
      const intendedEnvironment = frontierIntent.intents[dir];
      if (intendedEnvironment) roomShape = { ...roomShape, indoor: intendedEnvironment.indoor, biome: intendedEnvironment.biome,
        ...(intendedEnvironment.template === 'cavern_village' ? { size: 192 } : {}) };

      roomNameDatabasePlain[newKey] = {
        name: newRoomName,
        exhaustionLimit: null,
        attemptedSearches: 0,
        trapTriggered: false,
        exits: {},
        objects: [],
        monsters: { inRoom: "None", equippedProperties: "None", state: "None" },
        indoor: roomShape.indoor,
        classification: {
          indoor: roomShape.indoor,
          size: roomShape.size ?? 32,
          biome: roomShape.biome ?? 'temple',
          features: roomShape.features ?? [],
          // DEFER palette until description exists:
          skyTop: null,
          skyBot: null,
          floorColor: null,
          wallColor: null
        },
        isIndoor: roomShape.indoor,
        isOutdoor: !roomShape.indoor
      };
      console.log(`Created skeleton for ${newKey}:`, roomNameDatabasePlain[newKey].classification);
    }

    // Persist only the new neighbor's compact intent, not repeated quest snapshots per room.
    for (const [direction, intent] of Object.entries(frontierIntent.intents)) {
      if (newAdjacentRooms[direction] && !constructionReadOnly(intent.targetKey) && roomNameDatabasePlain[intent.targetKey] && !roomNameDatabasePlain[intent.targetKey].environmentIntent) {
        roomNameDatabasePlain[intent.targetKey].environmentIntent = intent;
        if (currentRoomData.planarRealm) {
          roomNameDatabasePlain[intent.targetKey].planarRealm = structuredClone(currentRoomData.planarRealm);
          Object.assign(roomNameDatabasePlain[intent.targetKey].classification, currentRoomData.planarRealm.palette);
        }
        if (typeof CampaignSetting !== 'undefined') CampaignSetting.install(roomNameDatabasePlain, intent.targetKey, intent.campaignSetting);
      }
    }
    // Locked exit + key placement (unchanged)
    let lockedDirection = null;
    const lockCandidates = roomExitsArray.filter(direction => !currentRoomData.exits?.[direction]);
    if (roomExitsArray.length >= 3 && lockCandidates.length) {
      lockedDirection = lockCandidates[Math.floor(Math.random() * lockCandidates.length)];
      const exitStatusResult = await selectExitStatus($);
      console.log("Selected exit status for", lockedDirection, ":", exitStatusResult);
      const exitStatus = exitStatusResult === "open" ? "locked" : exitStatusResult;

      const newCoordinates = {
        x: currentCoordinates.x + (directionMap[lockedDirection]?.x || 0),
        y: currentCoordinates.y + (directionMap[lockedDirection]?.y || 0),
        z: currentCoordinates.z + (directionMap[lockedDirection]?.z || 0)
      };
      const newCoordKey = coordinatesToString(newCoordinates);

      const key = await generateKey($, currentCoordinates, lockedDirection);
      const { keyName, roomKey } = await placeKey($, currentCoordinates, lockedDirection, key, roomNameDatabasePlain);

      if (roomKey === coordKey) {
        currentRoomData.objects = currentRoomData.objects || [];
        if (!currentRoomData.objects.some(item => item.name === keyName)) currentRoomData.objects.push({
          name: keyName,
          type: key.type,
          properties: key.properties,
          unlocks: { coordinates: newCoordKey, direction: lockedDirection }
        });
      }

      currentRoomData.exits = currentRoomData.exits || {};
      currentRoomData.exits[lockedDirection] = {
        status: exitStatus,
        targetCoordinates: newCoordKey,
        key: exitStatus !== "open" ? keyName : null
      };
      roomNameDatabasePlain[coordKey] = currentRoomData;

      const existingTarget = roomNameDatabasePlain[newCoordKey] || {};
      roomNameDatabasePlain[newCoordKey] = {
        ...existingTarget,
        name: existingTarget.name ?? newAdjacentRooms[lockedDirection],
        exhaustionLimit: existingTarget.exhaustionLimit ?? null,
        attemptedSearches: existingTarget.attemptedSearches ?? 0,
        trapTriggered: existingTarget.trapTriggered ?? false,
        exits: {
          ...existingTarget.exits
        },
        objects: existingTarget.objects ?? [],
        monsters: existingTarget.monsters ?? { inRoom: "None", equippedProperties: "None", state: "None" }
      };
      require('./roomBuildTopology').linkReturn(roomNameDatabasePlain, coordKey, lockedDirection, newCoordKey);

      updatedGameConsole = await syncObjectsOnRoomEntry($, currentCoordinates, roomNameDatabasePlain, updatedGameConsole);
      updatedGameConsole = await syncKeysOnRoomEntry($, currentCoordinates, roomNameDatabasePlain, updatedGameConsole);
      updatedGameConsole = await syncMonstersOnRoomEntry($, currentCoordinates, roomNameDatabasePlain, updatedGameConsole);
    }

    // Set open exits for non-locked directions (unchanged)
    for (const direction of roomExitsArray) {
      if (direction !== lockedDirection) {
        const offset = directionMap[direction] || { x: 0, y: 0, z: 0 };
        const newCoord = {
          x: currentCoordinates.x + offset.x,
          y: currentCoordinates.y + offset.y,
          z: currentCoordinates.z + offset.z
        };
        const newCoordKey = coordinatesToString(newCoord);
        currentRoomData.exits = currentRoomData.exits || {};
        if (!currentRoomData.exits[direction]) {
          currentRoomData.exits[direction] = { status: "open", targetCoordinates: newCoordKey, key: null };
        }
        roomNameDatabasePlain[coordKey] = currentRoomData;
      }
    }

    // Post-hoc sites add real named rooms and reciprocal storeys on unused routes.
    const siteReports = await $.run(agent => FortifiedSites.extend(agent, roomNameDatabasePlain, coordKey, {
      ...snapshotQuestContext(sharedState, updatedGameConsole), seed: sharedState.getDungeonRunId?.() || '', description: roomDescription
    }));
    if (siteReports.length) console.info('[FortifiedSites]', JSON.stringify(siteReports));
    if (currentRoomData.fortifiedApproaches?.length) {
      roomExitsArray.splice(0, roomExitsArray.length, ...Object.keys(currentRoomData.exits));
      updatedGameConsole = updatedGameConsole.replace(/^Exits:.*$/m, `Exits: ${roomExitsArray.join(', ')}`);
    }

    // Final scrub + repair + persist after all mutations
    propagateComplexIdentity(roomNameDatabasePlain, currentCoordinates, { readOnly: new Set(construction ? Object.keys(roomNameDatabasePlain).filter(constructionReadOnly) : []) });
    const bossGateReport = ensureBossGate(roomNameDatabasePlain, updatedGameConsole);
    if (bossGateReport.changed) console.info('[BossGate]', JSON.stringify(bossGateReport));
    const outdoorRoute = supplementOutdoorRoutes(roomNameDatabasePlain, currentCoordinates, roomExitsArray, updatedGameConsole,
      { seed: sharedState.getDungeonRunId?.() || '' });
    roomExitsArray.splice(0, roomExitsArray.length, ...outdoorRoute.exits);
    updatedGameConsole = outdoorRoute.updatedConsole;
    if (outdoorRoute.report.added) console.info('[OutdoorContinuation]', coordKey, JSON.stringify(outdoorRoute.report));
    scrubMalformedKeysInDb(roomNameDatabasePlain);
    for (const [k, r] of Object.entries(roomNameDatabasePlain)) {
      if (construction && k !== construction.key) continue;
      if (!r) continue;
      if (classificationIsMissingOrEmpty(r)) {
        const inheritFrom = currentRoomData || startRoom || null;
        const base = await generateDefaultClassification($, inheritFrom, false);
        r.classification = { ...base };
      }
      ensureRoomFlagsConsistent(r);
      roomNameDatabasePlain[k] = r;
    }
    persistRoomDb(roomNameDatabasePlain);

    // Update Adjacent Rooms string (unchanged)
    if (siteReports.length) await require('./campaignPlanningLog').capture(sharedState, 'multi-storey sites installed');
    const adjacentRoomsString = roomExitsArray
      .map(direction => {
        const roomData = roomNameDatabasePlain[coordKey] || {};
        const exitInfo = roomData.exits?.[direction] || { status: "open" };
        const targetCoordKey = exitInfo.targetCoordinates;
        const targetRoomName =
          roomNameDatabasePlain[targetCoordKey]?.name ||
          newAdjacentRooms[direction] ||
          (targetCoordKey === "0,0,0" ? "Ruined Temple Entrance" : "Unnamed Room");
        return `${direction}: ${targetRoomName}${exitInfo.status !== "open" ? ` (${exitInfo.status})` : ""}`;
      })
      .join(', ');

    updatedGameConsole = updatedGameConsole.replace(/Adjacent Rooms: .*/, `Adjacent Rooms: ${adjacentRoomsString}`);
    console.log("Updated Adjacent Rooms:", adjacentRoomsString);

    await CharacterAuthorship.runWithLore($, agent => generateMonstersForRoomUsingGPT(agent, roomName, roomDescription, undefined, construction));

    // Boss Room Entry Logic (unchanged console behavior)
    const bossRoomCoordinatesMatch = updatedGameConsole.match(/Boss Room Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
    if (bossRoomCoordinatesMatch) {
      const bossRoomCoordinates = {
        x: parseInt(bossRoomCoordinatesMatch[1]),
        y: parseInt(bossRoomCoordinatesMatch[2]),
        z: parseInt(bossRoomCoordinatesMatch[3])
      };
      console.log("Extracted Boss Room Coordinates:", bossRoomCoordinates);

      const currentCoordinatesMatch2 = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
      if (currentCoordinatesMatch2) {
        const currentCoordinates2 = {
          x: parseInt(currentCoordinatesMatch2[1]),
          y: parseInt(currentCoordinatesMatch2[2]),
          z: parseInt(currentCoordinatesMatch2[3])
        };
        console.log("Extracted Current Room Coordinates:", currentCoordinates2);

        if (currentCoordinates2.x === bossRoomCoordinates.x && currentCoordinates2.y === bossRoomCoordinates.y && currentCoordinates2.z === bossRoomCoordinates.z) {
          console.log("Player has entered the boss room.");

          // Ensure DB boss room classification is non-empty too
          const bossKey = coordinatesToString(bossRoomCoordinates);
          await ensureRoomHasNonEmptyClassification(roomNameDatabasePlain, bossKey, currentRoomData || startRoom || null);
          // Palette will be applied when description exists (current room does now)
          if (roomDescription) await applyPaletteFromDescriptionToRoom(roomNameDatabasePlain, bossKey, roomDescription);
          persistRoomDb(roomNameDatabasePlain);

          const nextArtifactMatch2 = updatedGameConsole.match(/Next Artifact: ([^\n]+)/);
          if (nextArtifactMatch2) {
            let nextArtifact2 = nextArtifactMatch2[1].trim().toLowerCase();
            console.log("Next Artifact found:", nextArtifact2);
            let artifactObject = { name: nextArtifact2, type: await determineArtifactType($, nextArtifact2) };
            const artifactModifiers = await generateObjectModifiers($, artifactObject);
            const updatedArtifactObject = { ...artifactObject, ...artifactModifiers };

            let objectsInRoomArray = objectsInRoom ? objectsInRoom.split(',').map(item => item.trim().toLowerCase()).filter(Boolean) : [];
            if (objectsInRoomArray[0] === "none") objectsInRoomArray = [];
            objectsInRoomArray.push(nextArtifact2);

            updatedGameConsole = updatedGameConsole.replace(/Objects in Room: .*/, `Objects in Room: ${objectsInRoomArray.join(', ')}`);

            let objectsInRoomPropertiesMatch = updatedGameConsole.match(/Objects in Room Properties: ([^\n]+)/);
            let objectsInRoomPropertiesArray =
              objectsInRoomPropertiesMatch && objectsInRoomPropertiesMatch[1].trim().toLowerCase() !== "none"
                ? objectsInRoomPropertiesMatch[1].split('}, {').map(obj => `{${obj.replace(/^{|}$/g, '')}}`)
                : [];

            const artifactString = JSON.stringify({ ...updatedArtifactObject, quest_artifact: true });
            objectsInRoomPropertiesArray.push(artifactString);

            updatedGameConsole = updatedGameConsole.replace(/Objects in Room Properties: .*/, `Objects in Room Properties: ${objectsInRoomPropertiesArray.join(', ')}`);
            console.log("Updated game console after adding artifact:", updatedGameConsole);
          } else {
            console.log("No artifact to add.");
          }

          const nextBossMatch = updatedGameConsole.match(/Next Boss: ([^\n]+)/);
          if (nextBossMatch) {
            const nextBoss = nextBossMatch[1].trim();
            updatedGameConsole = await generateBossMonster($, updatedGameConsole, nextBoss);
            console.log("Updated game console after generating boss:", updatedGameConsole);
          } else {
            console.log("No boss to generate.");
          }
        }
      }
    }

    const monstersInRoom = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|Monsters State|Rooms Visited|$))/)?.[1]?.trim() || 'None';
    let monstersStateMatch = updatedGameConsole.match(/Monsters State: ([^\n]+)/);
    let monstersState = monstersStateMatch ? monstersStateMatch[1].trim() : "None";

    // One validated design supplies the physical controls, description and solution.
    const activeTasks = sharedState.getCurrentTasks?.() || [];
    const activeTask = activeTasks[sharedState.getCurrentTaskIndex?.() || 0] || null;
    const recentKinds = Object.values(roomNameDatabasePlain).map(r => r.puzzleMechanism?.kind).filter(Boolean).slice(-3);
    // holodek-1 only: design the puzzle in an isolated $.run (empty conversation) instead of inheriting the room prompt.
    const definition = await (StoryPrompts.isHolodek1() ? (ctx => $.run(agent => generatePhysicalPuzzleDesign(agent, ctx))) : (ctx => generatePhysicalPuzzleDesign($, ctx)))({
      roomName, description: roomDescription, quest: currentQuest, task: activeTask,
      seed: `${sharedState.getDungeonRunId()}:${coordKey}:${diversitySeed}`, recentKinds,
      geoKey: coordKey, runId: sharedState.getDungeonRunId(),
      mythCounts: Object.values(roomNameDatabasePlain).flatMap(r => r?.puzzleMechanism?.roomArt || []).flatMap(a => a.figures || []).reduce((m, f) => (m[f.subject] = (m[f.subject] || 0) + 1, m), {})
    });
    try { (typeof CrossGameMemory !== 'undefined' ? CrossGameMemory : null)?.record(sharedState.getDungeonRunId(), 'murals', (definition?.roomArt || []).map(a => a.title || a.label).filter(Boolean)); CrossGameMemory.persistState(sharedState); } catch {}
    const puzzleText = LivingEnvironments.prose(definition);
    updatedGameConsole=ReadableItems.spawn(definition,currentRoomData,updatedGameConsole);
    puzzleInRoom = puzzleText.description;
    puzzleSolution = puzzleText.solution;
    environmentDescription = puzzleInRoom;
    currentRoomData.puzzleMechanism = { ...definition, state: LivingEnvironments.initialState(definition) };
    currentRoomData.exhaustionLimit = definition.exhaustionLimit;
    currentRoomData.attemptedSearches = 0;
    currentRoomData.trapTriggered = currentRoomData.trapTriggered ?? false;
    roomNameDatabasePlain[coordKey] = currentRoomData;
    updatedGameConsole = updatedGameConsole.replace(/Puzzle in Room: .*/, () => `Puzzle in Room: ${puzzleInRoom}`);
    updatedGameConsole = updatedGameConsole.replace(/Puzzle Solution: .*/, () => `Puzzle Solution: ${puzzleSolution}`);
    console.info('[PuzzleDesignBound]', JSON.stringify({ roomKey: coordKey, id: definition.id, kind: definition.kind,
      controls: definition.controls.length, descriptionAndSolutionAgree: true }));

    console.info('[RoomPopulation]', JSON.stringify({ phase: 'complete', geoKey: coordKey,
      generatedObjects: objects.length, hasMonsters: !!monstersInRoom && !/^(none|empty)$/i.test(monstersInRoom),
      hasPuzzle: puzzleInRoom !== 'None' && !!puzzleSolution, adjacentDirections: roomExitsArray }));
    // Keep freshly generated sheets and modifiers together before persisting this local DB snapshot.
    currentRoomData.monsters = { ...currentRoomData.monsters, inRoom: monstersInRoom, consoleBlock: monstersInRoom,
      equippedProperties: updatedGameConsole.match(/^Monsters Equipped Properties:[ \t]*([^\r\n]*)/m)?.[1]?.trim() || 'None',
      state: updatedGameConsole.match(/^Monsters State:[ \t]*([^\r\n]*)/m)?.[1]?.trim() || 'None' };
    const seededPopulation = sharedState.getRoomPopulation?.(coordKey);
    if (seededPopulation) currentRoomData.inhabitants = seededPopulation;
    currentRoomData.populationComplete = true;
    // Keep all generated equipment alongside puzzle readables in the local snapshot being saved.
    Economy.registerGround(currentRoomData, updatedGameConsole, coordKey);
    persistRoomDb(roomNameDatabasePlain);
    needsUpdate = true;
  }

  if (needsUpdate) {
    console.log("Updated Game Console:", updatedGameConsole);
    sharedState.setUpdatedGameConsole(updatedGameConsole);
    return roomDescriptionGenerated;
  }

  return roomDescriptionGenerated;
}

// Ensure a room record exists and has the right shape.
function canonicalKey(k) {
  return normalizeCoordKey(k);
}

function canonicalizeRoomDb(db) {
  const fixed = {};
  const asObj = (v) => (v && typeof v === "object") ? v : {};

  // Prefer "richer" values when merging duplicates.
  const pick = (a, b) => (a !== undefined && a !== null && a !== "" ? a : b);

  for (const [rawK, rawV] of Object.entries(db || {})) {
    const ck = canonicalKey(rawK);
    const prev = asObj(fixed[ck]);
    const v = asObj(rawV);

    // Deep-ish merge critical nested structures without losing fields.
    const merged = {
      ...prev,
      ...v,

      // exits: merge by direction (don’t drop existing subfields)
      exits: (() => {
        const out = { ...(prev.exits || {}) };
        for (const [dir, ex] of Object.entries(v.exits || {})) {
          const prior = out[dir] && typeof out[dir] === "object" ? out[dir] : {};
          out[dir] = (ex && typeof ex === "object") ? { ...prior, ...ex } : ex;
        }
        return out;
      })(),

      // objects: keep arrays; if both exist, concatenate (your later de-dupe/prune can clean)
      objects: (() => {
        const a = Array.isArray(prev.objects) ? prev.objects : [];
        const b = Array.isArray(v.objects) ? v.objects : [];
        return b.length ? (a.length ? a.concat(b) : b) : a;
      })(),

      // monsters: merge objects
      monsters: {
        ...(prev.monsters || { inRoom: "None", equippedProperties: "None", state: "None" }),
        ...(v.monsters || {})
      },

      // classification: merge objects (don’t drop colors/biome/etc)
      classification: {
        ...(prev.classification || {}),
        ...(v.classification || {})
      }
    };

    // Preserve core scalars carefully
    merged.name = pick(v.name, prev.name);
    merged.exhaustionLimit = pick(v.exhaustionLimit, prev.exhaustionLimit);
    merged.attemptedSearches = pick(v.attemptedSearches, prev.attemptedSearches) ?? 0;
    merged.trapTriggered = pick(v.trapTriggered, prev.trapTriggered) ?? false;

    // Normalize indoor/isIndoor/isOutdoor from best available source
    const classIndoor = (typeof merged.classification?.indoor === "boolean") ? merged.classification.indoor : undefined;
    const indoor = (typeof merged.indoor === "boolean") ? merged.indoor
                : (typeof merged.isIndoor === "boolean") ? merged.isIndoor
                : classIndoor;

    if (typeof indoor === "boolean") {
      merged.indoor = indoor;
      merged.isIndoor = indoor;
      merged.isOutdoor = !indoor;
    }

    fixed[ck] = merged;
  }

  return fixed;
}

// ---- NEW: de-dupe + prune objects so keys don't re-spawn on re-entry ----
function canonicalObjectSignature(o) {
  return `${(o?.type||'other').toLowerCase()}::${(o?.name||'').trim().toLowerCase()}`;
}

async function pruneAndDedupeRoomObjectsOnEntry($, coordKey, roomNameDatabasePlain, updatedGameConsole) {
  const room = roomNameDatabasePlain[coordKey];
  if (!room) return;

  // Parse inventory from console
  const inv = (() => {
    try {
      const m = updatedGameConsole.match(/^Inventory:\s*(.*)$/mi);
      if (!m) return [];
      const line = (m[1] || '').trim();
      if (!line || /^none$/i.test(line)) return [];
      return line.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    } catch { return []; }
  })();
  const invSet = new Set(inv);

  const seen = new Set();
  const nextObjects = [];
  let changed = false;

  for (let o of (room.objects || [])) {
    if (!o || !o.name) { changed = true; continue; }

    // Treat keys as "consumed" if player has them OR the exit they unlock is already open
    const inInventory = invSet.has(String(o.name).toLowerCase());
    const unlockedExitOpen = (o.type === 'key' && o.unlocks && o.unlocks.coordinates && o.unlocks.direction)
      ? (function isExitOpen(coordsKey, direction) {
          const ex = roomNameDatabasePlain?.[coordsKey]?.exits?.[direction];
          return !!ex && String(ex.status || '').toLowerCase() === 'open';
        })(o.unlocks.coordinates, o.unlocks.direction)
      : false;

    const isTakenFlag = (o.taken === true || o.removed === true || o.consumed === true);

    if (inInventory || unlockedExitOpen || isTakenFlag) {
      // Mark and drop from current room so it won't reappear
      o.taken = true;
      changed = true;
      // Also strip the name from the current Objects in Room line in the console text
      // (so the list doesn't "respawn" or stay duplicated with Inventory after equip/take).
      // The sync later will also enforce via filter, and 45s autos skip prune entirely.
      try {
        const nm = String(o.name).toLowerCase();
        // Only these two fields own room loot. Never delete a name from inventory, prose or sheets.
        updatedGameConsole = String(updatedGameConsole || '').replace(
          /^([ \t]*Objects in Room:)[ \t]*([^\r\n]*)/mi, (_, header, value) => {
            const names = value.split(',').map(s => s.trim()).filter(s => s && !/^none$/i.test(s) && s.toLowerCase() !== nm);
            return `${header} ${names.join(', ') || 'None'}`;
          }).replace(/^([ \t]*Objects in Room Properties:)[ \t]*([^\r\n]*)/mi, (_, header, value) => {
            const records = value.match(/\{[^{}]*\}/g) || [];
            const remaining = records.filter(raw => Inhabitants.parseEquipmentProperties(raw)[0]?.name.toLowerCase() !== nm);
            return records.length && remaining.length !== records.length ? `${header} ${remaining.join(', ') || 'None'}` : header + ' ' + value;
          });
      } catch (e) {}
      continue;
    }

    // Ensure modifiers exist so quest objects don't show zeros
    if (!o.properties || ((o.properties.attack ?? 0) === 0
      && (o.properties.damage ?? 0) === 0
      && (o.properties.ac ?? 0) === 0
      && (o.properties.magic ?? 0) === 0)) {
      o = await (async () => {
        try {
          const mods = await generateObjectModifiers($, { name: o.name, type: o.type || 'other' });
          return {
            ...o,
            properties: {
              attack: mods.attack_modifier || 0,
              damage: mods.damage_modifier || 0,
              ac:     mods.ac || 0,
              magic:  mods.magic || 0,
            }
          };
        } catch { return o; }
      })();
      changed = true;
    }

    // De-dupe (same name+type in the same room)
    const sig = canonicalObjectSignature(o);
    if (seen.has(sig)) { changed = true; continue; }
    seen.add(sig);

    nextObjects.push(o);
  }

  if (changed) {
    room.objects = nextObjects;
    roomNameDatabasePlain[coordKey] = room;
    sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
  }
  return updatedGameConsole;  // may have had names stripped from Objects line for taken items
}

// --- ROOM ENSURER (preserves everything) ---
function ensureRoom(db, key, defaults = {}) {
  const ck = canonicalKey(key);
  const r = (db[ck] && typeof db[ck] === "object") ? db[ck] : {};

  // Only fill missing defaults; never rebuild/strip.
  db[ck] = { ...r };

  for (const [k, v] of Object.entries(defaults || {})) {
    if (db[ck][k] === undefined || db[ck][k] === null || db[ck][k] === "") {
      db[ck][k] = v;
    }
  }

  if (db[ck].exits == null || typeof db[ck].exits !== "object") db[ck].exits = {};
  if (!Array.isArray(db[ck].objects)) db[ck].objects = [];
  if (db[ck].monsters == null || typeof db[ck].monsters !== "object") {
    db[ck].monsters = { inRoom: "None", equippedProperties: "None", state: "None" };
  }

  // Keep indoor flags consistent if we can
  if (typeof db[ck].classification?.indoor === "boolean" && typeof db[ck].indoor !== "boolean") {
    db[ck].indoor = db[ck].classification.indoor;
  }
  if (typeof db[ck].indoor === "boolean") {
    db[ck].isIndoor = db[ck].indoor;
    db[ck].isOutdoor = !db[ck].indoor;
  }

  return db[ck];
}


// Read a single-line value like "Next Boss: X" from the console text.
function readLine(consoleText, label) {
  const m = consoleText.match(new RegExp(`${label}:\\s*([^\\n]+)`));
  return (m && m[1]) ? m[1].trim() : null;
}

// Parse the "Monsters in Room" section into names/state/equipped, and keep a consoleBlock.
function parseMonstersFromConsole(consoleText) {
  const out = { names: [], state: 'None', equipped: 'None', consoleBlock: '' };

  const start = consoleText.indexOf('Monsters in Room:');
  if (start === -1) return out;

  const rest = consoleText.slice(start);
  const nextMarkers = [
    rest.indexOf('Monsters Equipped Properties:'),
    rest.indexOf('Monsters State:'),
    rest.indexOf('Rooms Visited:')
  ].filter(i => i >= 0);
  const end = nextMarkers.length ? Math.min(...nextMarkers) : rest.length;
  const block = rest.slice(0, end);
  out.consoleBlock = block.trim();

  const lines = block.split('\n').map(s => s.trim());
  // After the "Monsters in Room:" header, grab subsequent non-empty, non-attribute lines as names.
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i];
    if (!L) continue;
    if (L.startsWith('Monsters')) break;
    if (!/^(Level|AC|XP|HP|MaxHP|Equipped|Attack|Damage|Armor|Magic):/i.test(L)) {
      out.names.push(L);
    }
  }

  const stateM = consoleText.match(/Monsters State:\s*([^\n]+)/);
  if (stateM) out.state = stateM[1].trim();

  const eqM = consoleText.match(/Monsters Equipped Properties:\s*([^\n]+)/);
  if (eqM) out.equipped = eqM[1].trim();

  return out;
}

// Write monsters (names + equipped + state + consoleBlock) into the DB for a given room key.
// Returns the normalized monsters object that was written.
function writeMonstersDbFromConsole(roomKey, consoleText, db) {
  ensureRoom(db, roomKey);

  const parsed = parseMonstersFromConsole(consoleText);
  const equipped = (consoleText.match(/Monsters Equipped Properties:\s*([^\n]+)/)?.[1] || 'None').trim();
  const state = (consoleText.match(/Monsters State:\s*([^\n]+)/)?.[1] || 'None').trim();

  db[roomKey].monsters = {
    inRoom: parsed.names.length ? parsed.names.join(', ') : 'None',
    equippedProperties: equipped || 'None',
    state: state || 'None',
    consoleBlock: parsed.consoleBlock || ''
  };
  const population=sharedState.getRoomPopulation?.(roomKey);
  if (population) db[roomKey].inhabitants=population;
  return db[roomKey].monsters;
}
// ===== end helpers =====

async function seedAndManageQuest($, updatedGameConsole, userInput, sceneBroadcast, preparation = false, preparationJob = null) {
  const localQuestWork = !!preparation || typeof StoryPrompts !== 'undefined' &&
    (StoryPrompts.isHolodek1() || StoryPrompts.isLocalPlay?.());
  const questLink = (component, parameters, data, instruction) => require('./holodekRoomWork').questReply($, component, parameters,
    { quest: sharedState.getCurrentQuest(),...(['quest-task-kind','quest-task-description'].includes(component)?{
      bookInspiration:require('./bookResearch').seeds(JSON.parse(sharedState.getRoomNameDatabase()||'{}'),data.elements?.map(e=>e.name),1)}:{}), ...data }, instruction);
  const currentQuest = sharedState.getCurrentQuest();
  if (!currentQuest || /^none$/i.test(String(currentQuest).trim())) return { questJustSeeded: false, questUpdate: '', activeTask: null };
  // ---------- small utils ----------
  function parseOnlyJson(text, fallback) {
    let t = (text || "").trim();
    if (t.startsWith("```json")) t = t.slice(7);
    if (t.endsWith("```")) t = t.slice(0, -3);
    t = t.trim();
    try { return JSON.parse(t); } catch { return fallback; }
  }
  const titleCase = (s = "") => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
  const isZeroProps = (p) => !p || (
    (p.attack ?? 0) === 0 &&
    (p.damage ?? 0) === 0 &&
    (p.ac ?? 0) === 0 &&
    (p.magic ?? 0) === 0
  );
  async function ensureObjectHasModifiers($, obj) {
    if (!obj) return obj;
    obj.type = obj.type || 'other';
    obj.properties = obj.properties || {};
    if (isZeroProps(obj.properties)) {
      const mods = await generateObjectModifiers($, { name: obj.name, type: obj.type });
      obj.properties = {
        attack: mods.attack_modifier || 0,
        damage: mods.damage_modifier || 0,
        ac: mods.ac || 0,
        magic: mods.magic || 0
      };
    }
    return obj;
  }
  function toDbObject(raw, overrideType) {
    const name = (raw && raw.name) || 'Unknown';
    const type = overrideType || (raw && raw.type) || 'other';
    const attack = raw?.attack ?? raw?.attack_modifier ?? raw?.properties?.attack ?? 0;
    const damage = raw?.damage ?? raw?.damage_modifier ?? raw?.properties?.damage ?? 0;
    const ac = raw?.ac ?? raw?.properties?.ac ?? 0;
    const magic = raw?.magic ?? raw?.properties?.magic ?? 0;
    const base = { name, type, properties: { attack, damage, ac, magic } };
    if (type === 'key' && raw && raw.unlocks) base.unlocks = raw.unlocks;
    return base;
  }
  function updateCurrentRoomObjectsInConsole(consoleText, objectsArr = []) {
    try {
      const names = objectsArr.map(o => (typeof o === 'string' ? o : o?.name || 'Unknown')).filter(Boolean);
      const propsList = objectsArr.map(o => {
        if (typeof o === 'string') return o;
        const { name = 'Unknown', type = 'other', properties = {} } = o || {};
        const { attack = 0, damage = 0, ac = 0, magic = 0 } = properties;
        return `{name: "${name}", type: "${type}", attack_modifier: ${attack}, damage_modifier: ${damage}, ac: ${ac}, magic: ${magic}}`;
      });
      const objectsLine = `Objects in Room: ${names.length ? names.join(', ') : 'None'}`;
      const propsLine = `Objects in Room Properties: ${propsList.length ? propsList.join(', ') : 'None'}`;
      if (/^Objects in Room: .*/m.test(consoleText)) {
        consoleText = consoleText.replace(/^Objects in Room: .*/m, objectsLine);
      } else {
        consoleText = (consoleText + '\n' + objectsLine).trim();
      }
      if (/^Objects in Room Properties: .*/m.test(consoleText)) {
        consoleText = consoleText.replace(/^Objects in Room Properties: .*/m, propsLine);
      } else {
        consoleText = (consoleText + '\n' + propsLine).trim();
      }
      return consoleText;
    } catch { return consoleText; }
  }
  // --- NEW: get NPC names in party (to exclude from monsters) ---
  function getNpcPartyNames(consoleText) {
    const block = consoleText.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited|Objects in Room|Exits|$))/)?.[1] || '';
    const re = /^([^,\n]+)\s*,/gm;
    const out = [];
    let m;
    while ((m = re.exec(block)) !== null) {
      const nm = (m[1] || '').trim();
      if (nm && !/^none$/i.test(nm)) out.push(nm);
    }
    return [...new Set(out)];
  }
  // Prefer full monster generator if available, else fallback — now with exclude list baked into GPT fallback
  async function generateMonstersConsoleBlock($, placement, roomMeta, excludeNames = []) {
    try {
      if (typeof generateMonstersForRoom === 'function') {
        // If your implementation supports an options param, you can pass { excludeNames } there.
        const txt = await generateMonstersForRoom($, roomMeta?.name || 'Room', roomMeta?.desc || 'A room', placement);
        if (txt) return txt;
      }
    } catch (e) { console.warn('[seed] generateMonstersForRoom failed, falling back', e); }
    try {
      if (typeof generateMonsters === 'function') {
        const txt = await generateMonsters($, roomMeta?.name || 'Room', roomMeta?.desc || 'A room', placement);
        if (txt) return txt;
      }
    } catch (e) { console.warn('[seed] generateMonsters failed, falling back', e); }
    try {
      // Stuff the exclude guidance into the desc for the GPT-based generator
      const desc = `${roomMeta?.desc || 'A room'}\n\nIMPORTANT: Do NOT use these NPC names as monsters (they are allies in party): ${excludeNames.join(', ') || '(none)'}.`;
      // Was: returned the whole current console when the generator returned nothing, so the
      // current room's monsters were copied into the placement room's DB entry (and the
      // generator's own output landed in the current room). Now isolated to a monsters block.
      return await generateMonstersBlockIsolated($, roomMeta?.name || "Room", desc, placement);
    } catch (e) {
      console.warn('[seed] ultimate fallback: empty monsters block', e);
      return 'Monsters in Room: None';
    }
  }
  // ---------- console & DB ----------
  // Skip prune/sync for auto 45s sim advances (blank input) so background ticks don't alter
  // objects/inventory/keys state or cause "Objects in Room" to reset via DB sync.
  const isAutoForSeed = !userInput || String(userInput).trim() === '';
  let consoleText = (typeof updatedGameConsole === 'string' ? updatedGameConsole : '') || '';
  if (!consoleText) { try { consoleText = sharedState.getUpdatedGameConsole() || ''; } catch {} }
  updatedGameConsole = consoleText;
  let roomNameDatabasePlain;
  try { roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase() || "{}"); }
  catch { roomNameDatabasePlain = {}; }
  // Current room key is needed after this block too (quest seeding below), so compute it here.
  const coordMatch = consoleText.match(/Coordinates: X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/);
  const currentCoords = coordMatch
    ? { x: parseInt(coordMatch[1]), y: parseInt(coordMatch[2]), z: parseInt(coordMatch[3]) }
    : { x: 0, y: 0, z: 0 };
  const currentRoomKey = `${currentCoords.x},${currentCoords.y},${currentCoords.z}`;
  if (typeof QuestFailure !== 'undefined' && QuestFailure.recover(sharedState, currentRoomKey)) {
    roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase());
    updatedGameConsole = consoleText = sharedState.getUpdatedGameConsole();
  }
  // Defer a new quest's first hook, but keep existing quest progress on return visits.
  if (!preparation && currentRoomKey === '0,0,0' && !sharedState.getQuestSeeded() &&
      !(sharedState.getCurrentTasks() || []).length && !(sharedState.getCurrentTaskIndex() || 0)) {
    return { questJustSeeded: false, questUpdate: '', activeTask: null };
  }
  const bossGateReport = ensureBossGate(roomNameDatabasePlain, updatedGameConsole);
  if (bossGateReport.changed) {
    sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
    console.info('[BossGate]', JSON.stringify(bossGateReport));
  }
  if (!isAutoForSeed) {
    // Canonicalize once per turn to merge rogue keys
    roomNameDatabasePlain = canonicalizeRoomDb(roomNameDatabasePlain);
    // Ensure the start room never loses its name
    ensureRoom(roomNameDatabasePlain, "0,0,0", { name: "Ruined Temple Entrance" });
    // After ensureRoom(...) + setRoomNameDatabase(...), compute currentRoomKey
    ensureRoom(roomNameDatabasePlain, currentRoomKey);
    sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
    // NEW: prune keys/objects so taken ones never reappear
    updatedGameConsole = await pruneAndDedupeRoomObjectsOnEntry($, currentRoomKey, roomNameDatabasePlain, updatedGameConsole) || updatedGameConsole;
    // Then do your syncs (they now read the cleaned DB and won't re-add taken keys)
    updatedGameConsole = await syncObjectsOnRoomEntry($, currentCoords, roomNameDatabasePlain, updatedGameConsole);
    updatedGameConsole = await syncKeysOnRoomEntry($, currentCoords, roomNameDatabasePlain, updatedGameConsole);
    updatedGameConsole = await syncMonstersOnRoomEntry($, currentCoords, roomNameDatabasePlain, updatedGameConsole);
    sharedState.setUpdatedGameConsole(updatedGameConsole);
  }
  let currentTasks = sharedState.getCurrentTasks() || [];
  let currentTaskIndex = sharedState.getCurrentTaskIndex() || 0;
  let successorUpdate = '';
  if (typeof QuestDeliverySuccessors !== 'undefined') {
    const recovery = QuestDeliverySuccessors.ensure(sharedState, updatedGameConsole);
    if (recovery.changed) {
      updatedGameConsole = recovery.consoleText;
      roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase());
      successorUpdate = recovery.notices.join('\n');
    }
  }
  if (currentTaskIndex < 2 && currentTasks[currentTaskIndex]) {
    const task = normalizeDefeatTask(currentTasks[currentTaskIndex]);
    if (task !== currentTasks[currentTaskIndex]) { currentTasks[currentTaskIndex] = task; sharedState.setCurrentTasks(currentTasks); }
  }
  if (typeof QuestScenes !== 'undefined' && currentTasks[currentTaskIndex]?.story) {
    sharedState.setUpdatedGameConsole(updatedGameConsole);
    QuestScenes.refresh(sharedState);
    updatedGameConsole = sharedState.getUpdatedGameConsole();
    roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase());
  }
  const allCoords = Object.keys(roomNameDatabasePlain);
  if (!allCoords.includes(currentRoomKey)) allCoords.push(currentRoomKey);
  const coordsExceptCurrent = allCoords.filter(c => c !== currentRoomKey);
  // Get monsters in current room
  function readLine(consoleText, key) {
    const re = new RegExp(`^${key}:[ \\t]*([^\\r\\n]*)`, 'mi');
    const m = re.exec(consoleText);
    return m ? m[1].trim() : null;
  }
  const monstersInRoom = readLine(updatedGameConsole, "Monsters in Room") || "None";
  const monsterNames = monstersInRoom !== "None" ? monstersInRoom.split(", ").map(s => s.trim()) : [];
  const hasMonstersInCurrent = monsterNames.length > 0;
  // ---------- req builders & checkers ----------
  function buildHardRequirements(taskType, elements) {
    const t = (taskType || '').toLowerCase();
    const findFirst = (predicate) => elements.find(predicate);
    const firstObj = findFirst(e => e && e.type && e.type !== 'monster');
    const firstKey = findFirst(e => e && e.type === 'key');
    const firstMon = findFirst(e => e && e.type === 'monster');
    const reqs = [];
    if (t === 'fetch') {
      if (firstObj) {
        reqs.push({ check: 'at_coords', value: firstObj.placement });
        for (const item of elements.filter(e => e?.type && e.type !== 'monster')) {
          reqs.push({ check: 'inventory_contains', value: item.name });
        }
      }
    } else if (t === 'defeat') {
      for (const monster of elements.filter(e => e?.type === 'monster')) reqs.push({ check: 'monster_hp_zero', value: monster.name });
    } else if (t === 'deliver') {
      const dest = (elements.length > 1 ? elements[elements.length - 1].placement : (firstObj?.placement || currentRoomKey));
      if (firstObj) reqs.push({ check: 'inventory_contains', value: firstObj.name });
      if (dest) reqs.push({ check: 'at_coords', value: dest });
    } else {
      if (firstObj) reqs.push({ check: 'at_coords', value: firstObj.placement });
      else if (firstMon) reqs.push({ check: 'at_coords', value: firstMon.placement });
      if (firstKey) reqs.push({ check: 'inventory_contains', value: firstKey.name });
    }
    return reqs;
  }
  function buildActionRequirements(taskType, elements) {
    const t = (taskType || '').toLowerCase();
    if (t === 'defeat' && elements.length && elements.every(e => e?.type === 'monster')) return [];
    const reqs = [];
    for (const el of elements) {
      if (el?.type === 'key' && el.unlocks) {
        const u = el.unlocks;
        if (u.coordinates && u.direction) {
          reqs.push({ check: 'exit_open', coords: u.coordinates, direction: u.direction });
        }
      }
    }
    if (t === 'defeat') {
      const mon = elements.find(e => e.type === 'monster');
      if (mon) reqs.push({ check: 'monster_hp_zero', value: mon.name });
    }
    return reqs;
  }
  function parseInventoryFromConsole(text) {
    try {
      const m = text.match(/^Inventory:\s*(.*)$/mi);
      if (!m) return [];
      const line = (m[1] || '').trim();
      if (!line || /^none$/i.test(line)) return [];
      return line.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    } catch { return []; }
  }
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// Parse HP looking specifically inside the latest "Monsters in Room:" section.
// Falls back to a proximity search anywhere in the text.
function parseMonsterHpFromText(text, monsterName) {
  if (!text || !monsterName) return null;
  // Use the last visible monsters section (current state after combat)
  const parts = text.split(/Monsters in Room:/i);
  const block = parts.length > 1 ? parts[parts.length - 1] : text;
  // 1) Try: name line followed by a nearby "HP: N" inside the block
  // - Allow titles after the name (e.g., "Thalzirax, the Sandwraith Viper")
  // - Be robust to "Thalzirax's" by matching name as a token
  const re1 = new RegExp(
    `^\\s*(?:${escapeRe(monsterName)}\\b[^\\n]*?)\\n[\\s\\S]{0,200}?^\\s*HP:\\s*(-?\\d+)\\b`,
    'im'
  );
  let m = re1.exec(block);
  if (m) return parseInt(m[1], 10);
  // 2) Fallback: global proximity search anywhere
  const re2 = new RegExp(`${escapeRe(monsterName)}[\\s\\S]{0,200}?HP:\\s*(-?\\d+)\\b`, 'i');
  m = re2.exec(text);
  return m ? parseInt(m[1], 10) : null;
}
// NEW: prefer up-to-date console first, then fall back to DB snapshot
function getMonsterHpFromDbOrConsole(monsterName, placementKey) {
  // 1) Live console (most accurate during/after combat)
  const hpLive = parseMonsterHpFromText(updatedGameConsole, monsterName);
  if (typeof hpLive === 'number') return hpLive;
  // 2) Fallback to DB consoleBlock (seed snapshot)
  try {
    const cb = roomNameDatabasePlain?.[placementKey]?.monsters?.consoleBlock;
    if (cb) {
      const hpDb = parseMonsterHpFromText(cb, monsterName);
      if (typeof hpDb === 'number') return hpDb;
    }
  } catch {}
  return null;
}
  function isExitOpen(coordsKey, direction) {
    const ex = roomNameDatabasePlain?.[coordsKey]?.exits?.[direction];
    return !!ex && String(ex.status || '').toLowerCase() === 'open';
  }
  function gateWithRequirements(task, consoleText) {
    if (typeof bindPhysicalPuzzleTask !== 'undefined') bindPhysicalPuzzleTask(task, roomNameDatabasePlain, currentRoomKey);
    return evaluateTaskRequirements(task, { roomKey: currentRoomKey, consoleText, database: roomNameDatabasePlain });
  }
  // Ensure DB.monsters has names-only inRoom and the full text in consoleBlock — with exclusion support
function normalizeMonstersDbEntry(db, placementKey, excludeSet) {
  const room = db[placementKey] || (db[placementKey] = {});
  const mon = room.monsters || (room.monsters = { inRoom: "None", equippedProperties: "None", state: "None" });
  const block = String(mon.consoleBlock || "");
  let names = [];
  if (block) {
    // Primary: match chunks where a line (name) is followed by a sex line
    // and is NOT the header or a stat label.
    const re = /^(?!Monsters in Room:)([^\n:][^\n]*)\n[\\s\\S]{0,200}?\\s*(Male|Female|Unknown)\b/gmi;
    let m;
    while ((m = re.exec(block)) !== null) {
      const nm = (m[1] || "").trim();
      if (nm) names.push(nm);
    }
    // Fallback: pick first non-empty, non-label line after the header
    if (!names.length) {
      const labelRE = /^(Monsters in Room|Monsters Equipped Properties|Monsters State|Male|Female|Unknown|Level|AC|XP|HP|MaxHP|Equipped|Attack|Damage|Armor|Magic)\b/i;
      for (const line of block.split(/\n+/)) {
        const t = line.trim();
        if (!t || labelRE.test(t)) continue;
        names.push(t);
        break;
      }
    }
  }
  if (excludeSet && excludeSet.size) {
    names = names.filter(n => !excludeSet.has(n.toLowerCase()));
  }
  mon.inRoom = names.length ? names.join(", ") : "None";
  mon.state = mon.state || (block ? "Neutral" : "None");
  room.monsters = { ...mon, consoleBlock: block };
}
  // Get a robust first monster name for a placement, skipping excluded names
    function getFirstMonsterNameForPlacement(db, placementKey, fallbackBlock, excludeSet) {
      const room = db?.[placementKey], population = sharedState.getRoomPopulation?.(placementKey) || room?.inhabitants;
      const savedSheets = Inhabitants.parseBlocks(room?.monsters?.consoleBlock || room?.monsters?.inRoom || '')
        .filter(actor => !excludeSet?.has(actor.name.toLowerCase()) && actor.hp > 0 &&
          !['dead', 'departed', 'recruited'].includes(population?.actors?.[actor.name]?.status));
      if (savedSheets.length) return (savedSheets.find(actor =>
        Inhabitants.allegiance(population?.actors?.[actor.name] || actor, room.monsters?.state) === 'Hostile') || savedSheets[0]).name;
      const inRoomStr = String(db?.[placementKey]?.monsters?.inRoom || "");
      let pool = inRoomStr.split(/,\s*/).map(s => s.trim()).filter(Boolean);
      if (excludeSet?.size) pool = pool.filter(n => !excludeSet.has(n.toLowerCase()));
   
      // Avoid picking the header or stat labels
      const bad = /^(Monsters in Room:|Male|Female|Unknown|Level|AC|XP|HP|MaxHP|Equipped|Attack|Damage|Armor|Magic)\b/i;
      let first = pool.find(n => !bad.test(n)) || "";
      const hostile = pool.find(name => population?.actors?.[name]?.allegiance === 'Hostile' && !bad.test(name));
      if (hostile) first = hostile;
   
      if (!first) {
        const block = String(fallbackBlock || db?.[placementKey]?.monsters?.consoleBlock || "");
        const m = /^(?!Monsters in Room:)([^\n:][^\n]*)\n\\s*(Male|Female|Unknown)\b/im.exec(block);
        if (m) first = m[1].trim();
      }
      return first || "Unknown";
    }
  // ------------------- seeding helper (define task AFTER elements exist) -------------------
  const seedNextTaskForCurrentIndex = async () => {
    $.model = "gpt-4.1-mini";
    $.temperature = 1.0;
    if (currentTaskIndex === 1 && !bossGateReport.gate) {
      console.warn('[BossKeyTask] Waiting for the existing boss binding and room record.', bossGateReport.reason);
      return null;
    }
    if (currentTaskIndex === 1 && bossGateReport.gate) {
      const gate = bossGateReport.gate;
      const placements = gate.keyPlacement ? [gate.keyPlacement] :
        [...new Set([currentRoomKey, ...Object.keys(roomNameDatabasePlain).filter(key => key !== gate.targetKey).slice(0, 8)])];
      let selected = placements[0];
      if (!gate.keySeeded && placements.length > 1) {
        await $.assistant`The current quest's final pre-boss step retrieves its existing bound key ${gate.keyName}.
Quest: ${String(currentQuest).slice(0, 1200)}. Previous completed step: ${String(currentTasks[0]?.desc || '').slice(0, 300)}.
Choose a meaningful, reachable location from these existing coordinates only: ${JSON.stringify(placements)}.
Use the existing quest and characters for context. Do not place it inside the boss room, move the boss, create characters, or alter other quest tasks. Return only {"placement":"x,y,z"}.`;
        const chosen = localQuestWork ? await questLink('boss-key-placement', { placement: { type: String, enum: placements } },
          { key: gate.keyName, previousStep: currentTasks[0]?.desc }, 'Choose only a meaningful reachable placement from the exact existing coordinate enum. Never relocate the boss or its room.') : await $.assistant.generation({ maxTokens: 70, parameters: { placement: String } });
        const candidate = parseOnlyJson(chosen.content, { placement: currentRoomKey }).placement;
        if (placements.includes(candidate)) selected = candidate;
      }
      for (const placement of [...new Set([selected, ...placements])]) {
        const keyReport = seedBossKey(roomNameDatabasePlain, gate, placement, { playerRoomKey: currentRoomKey });
        if (!['seeded', 'already-seeded'].includes(keyReport.status)) continue;
        const keyTask = makeBossKeyTask(keyReport.gate, keyReport.gate.keyPlacement || placement);
        if (!keyTask) continue;
        currentTasks[currentTaskIndex] = keyTask;
        sharedState.setCurrentTasks(currentTasks);
        sharedState.setQuestSeeded(true);
        sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
        if (keyReport.gate.keyPlacement === currentRoomKey) {
          updatedGameConsole = await syncObjectsOnRoomEntry($, currentCoords, roomNameDatabasePlain, updatedGameConsole);
          sharedState.setUpdatedGameConsole(updatedGameConsole);
        }
        console.info('[BossKeyTask]', JSON.stringify({ task: keyTask, seed: keyReport }));
        return keyTask;
      }
      console.warn('[BossKeyTask] Waiting for a reachable approach to the bound boss room.', gate.targetKey);
      return null;
    }
    // Stage 3 (boss) — unchanged
    if (currentTaskIndex === 2) {
      const bossName = readLine(updatedGameConsole, "Next Boss") || '';
      const bossRoom = readLine(updatedGameConsole, "Next Boss Room") || '';
      const bossCoordsLine = readLine(updatedGameConsole, "Boss Room Coordinates") || "";
      const bossCoordMatch = bossCoordsLine.match(/^(?:X:\s*)?(-?\d+),\s*(?:Y:\s*)?(-?\d+),\s*(?:Z:\s*)?(-?\d+)$/);
      const bossCoords = bossGateReport.gate?.targetKey || (bossCoordMatch ? bossCoordMatch.slice(1).map(Number).join(',') : null);
      if (!bossCoords || !bossName || !bossRoom || /^none$/i.test(bossName) || /^none$/i.test(bossRoom)) {
        console.warn('[QuestProgress] Waiting for the existing boss binding; no substitute boss was created.');
        return null;
      }
      const nextArtifact = readLine(updatedGameConsole, "Next Artifact") || "the artifact";
      const newTask = {
        type: "Defeat",
        desc: `Navigate to ${bossRoom} at ${bossCoords}, defeat ${bossName}, and claim ${nextArtifact}.`,
        metrics: `Boss HP=0 and ${nextArtifact} in Inventory`,
        requiredElements: [{ type: 'monster', name: bossName, placement: bossCoords }],
        actionKind: "defeat_monster",
        hardRequirements: [
          { check: 'at_coords', value: bossCoords },
          { check: 'monster_hp_zero', value: bossName }
        ],
        actionRequirements: [
          { check: 'monster_hp_zero', value: bossName }
        ],
        status: "Pending",
      };
      currentTasks[2] = newTask;
      sharedState.setCurrentTasks(currentTasks);
      sharedState.setCurrentTaskIndex(2);
      sharedState.setQuestSeeded(true);
      return newTask;
    }
    // The first regional story supplements the older generator; all later steps keep its existing path.
    if (typeof RegionalAdventure !== 'undefined') {
      const planning = preparation && preparationJob;
      const reserved = new Set([...(planning?.assignment?.assignments || []).filter(row => row.owner !== planning.id).map(row => row.destination),
        ...(planning?.assignment?.reservations || []).filter(row => row.id !== planning?.id).map(row => row.key)]);
      const proposed = planning && bossGateReport.gate && RegionalAdventure.route(roomNameDatabasePlain, currentRoomKey, bossGateReport.gate.targetKey);
      // Never replace an adjacent helper's assigned site with a new regional layout.
      const regional = proposed?.rooms?.some(key => reserved.has(key)) ? null :
        await RegionalAdventure.trySeed($, sharedState, roomNameDatabasePlain, currentRoomKey, bossGateReport.gate, updatedGameConsole);
      if (regional) {
        const parts = currentRoomKey.split(',').map(Number), coords = {x:parts[0],y:parts[1],z:parts[2]};
        const dungeon = sharedState.getRoomDungeon(coords), next = dungeon && structuredClone(dungeon);
        const writings = next ? QuestWritings.apply(next,regional.database[currentRoomKey]) : [];
        if (next && !next.questWritings?.some(w=>w.id===regional.task.story.fallback.readableId)) {
          console.warn('[RegionalAdventure] No accessible covenant placement; retaining the older generator.');
          roomNameDatabasePlain['0,0,0'].regionalAdventureAttempt.status = 'fallback';
          roomNameDatabasePlain['0,0,0'].regionalAdventureAttempt.reason = 'No accessible placement for the opening quest inscription.';
          sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
        } else {
          regional.database['0,0,0'].regionalAdventureAttempt.status = 'installed';
          roomNameDatabasePlain = regional.database;
          sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
          currentTasks.push(regional.task); sharedState.setCurrentTasks(currentTasks); sharedState.setQuestSeeded(true);
          if (next && writings.length) {
            const stamp = computeDungeonGeometryStamp(next,currentRoomKey);
            next._geometryStamp=stamp;next._meta={...next._meta,geometryStamp:stamp};sharedState.setRoomDungeon(coords,next);
            sceneBroadcast?.({type:'quest_writing',runId:sharedState.getDungeonRunId(),geoKey:currentRoomKey,writings,
              tiles:Object.fromEntries(writings.map(w=>[w.tile,next.tiles[w.tile]])),geometryStamp:stamp});
          }
          sharedState.setUpdatedGameConsole(updatedGameConsole);QuestScenes.refresh(sharedState);
          updatedGameConsole=sharedState.getUpdatedGameConsole();roomNameDatabasePlain=JSON.parse(sharedState.getRoomNameDatabase());
          console.info('[RegionalAdventure]',JSON.stringify({storyId:regional.task.story.id,rooms:regional.route.rooms}));
          if (typeof CampaignPlanningLog !== 'undefined') await CampaignPlanningLog.capture(sharedState, 'first connected adventure installed');
          return regional.task;
        }
      }
    }
    // 1) Decide how many elements are REQUIRED TO COMPLETE the step
    const countChoices = preparation ? [1, 2, 3] : [0, 1, 2, 3];
    await $.user`How many required elements are needed to COMPLETE the next quest step? These are world elements the player must use/defeat/deliver to finish the step (not just to begin it). Respond ONLY {"count": N} with N in ${JSON.stringify(countChoices)}.`;
    const reqCountResp = localQuestWork ? await questLink('quest-required-count', { count: { type: Number, enum: countChoices } },
      { room: roomNameDatabasePlain[currentRoomKey]?.name, existingMonsters: monstersInRoom }, 'Choose only the number (0-3) of ordinary required elements for a mechanically supported next task.') : await $.assistant.generation({ maxTokens: 50,
      parameters: { count: { type: Number, enum: countChoices } }
    });
    let countParsed = 0;
    try { countParsed = Number(parseOnlyJson(reqCountResp.content, { count: 0 }).count || 0); } catch {}
    const reqCount = Math.max(0, Math.min(3, isNaN(countParsed) ? 0 : countParsed));
    // 2) Create/place those elements first (DB is source of truth)
    const allCoords = Object.keys(roomNameDatabasePlain).filter(key => key !== bossGateReport.gate?.targetKey);
    if (!allCoords.includes(currentRoomKey) && currentRoomKey !== bossGateReport.gate?.targetKey) allCoords.push(currentRoomKey);
    if (!allCoords.length) return null;
    const preferElsewhere = Math.random() < 0.8;
    const usedPlacements = new Set();
    const requiredElementsStrings = [];
    const partyNpcNames = getNpcPartyNames(updatedGameConsole);
    const npcExcludeSet = new Set(partyNpcNames.map(n => n.toLowerCase()));
    for (let i = 0; i < reqCount; i++) {
      const elementTypes = preparation && preparationJob &&
        !require('./openingQuestPreparation').placementKeys(roomNameDatabasePlain, preparationJob, 'monster', { excludeNames: partyNpcNames }).length
        ? ['object', 'key'] : ['object', 'key', 'monster'];
      await $.user`For required element ${i + 1} of ${reqCount}, provide ONLY {"type":"X"} where X is in ${JSON.stringify(elementTypes)} (non-boss). NEVER pick party NPCs as monsters: ${partyNpcNames}. Reuse an existing appropriate inhabitant only when "monster" is allowed.`;
      const typeRespEl = localQuestWork ? await questLink('quest-required-kind', { type: { type: String, enum: elementTypes } },
        { index: i, count: reqCount, existingMonsters: monstersInRoom, excludedPartyNames: partyNpcNames }, 'Choose only this required element kind. Prefer an existing appropriate non-boss inhabitant when present.') : await $.assistant.generation({ maxTokens: 50,
        parameters: { type: { type: String, enum: elementTypes } }
      });
      const elType = (parseOnlyJson(typeRespEl.content, { type: "object" }).type || "object").toLowerCase();
      const placementCoordinates = preparation && preparationJob
        ? require('./openingQuestPreparation').placementKeys(roomNameDatabasePlain, preparationJob, elType, { excludeNames: partyNpcNames }) : allCoords;
      const placementPlan = require('./questPlacement').plan({ coordinates: placementCoordinates, currentRoomKey,
        bossKey: bossGateReport.gate?.targetKey, elementType: elType, hasMonstersInCurrent, preferElsewhere, alreadyUsed: [...usedPlacements] });
      const enumList = placementPlan.candidates;
      await $.user`${placementPlan.brief}`;
      const placeRespEl = localQuestWork ? await questLink('quest-required-placement', { placement: { type: String, enum: enumList } },
        placementPlan.data, placementPlan.instruction) : await require('./questPlacement').request($, placementPlan);
      let placement = (parseOnlyJson(placeRespEl.content, { placement: currentRoomKey }).placement || currentRoomKey).trim();
      if (usedPlacements.has(placement)) {
        const alts = enumList.filter(c => !usedPlacements.has(c));
        if (alts.length) placement = alts[Math.floor(Math.random() * alts.length)];
      }
      usedPlacements.add(placement);
      const room = ensureRoom(roomNameDatabasePlain, placement);
      if (elType === 'object') {
        let objDb = (room.objects || []).find(object => !isReservedBossKeyName(roomNameDatabasePlain, object?.name)) || null;
        if (!objDb) {
          const objs = await generateRoomObjects($, room.name || 'Room', room.description || 'A room', room);
          if (objs && objs.length) {
            objDb = toDbObject(objs[0], objs[0]?.type);
            objDb = await ensureObjectHasModifiers($, objDb);
            room.objects.push(objDb);
          } else {
            objDb = await ensureObjectHasModifiers($, { name: "mysterious relic", type: "other", properties: {} });
            room.objects.push(objDb);
          }
        } else {
          objDb = await ensureObjectHasModifiers($, objDb);
        }
        if (placement === currentRoomKey) {
          updatedGameConsole = updateCurrentRoomObjectsInConsole(updatedGameConsole, room.objects);
        }
        requiredElementsStrings.push(`object|${objDb.name}|${placement}`);
      } else if (elType === 'key') {
        let keyDb = (room.objects || []).find(o => o.type === 'key' && !isReservedBossKeyName(roomNameDatabasePlain, o.name));
        if (!keyDb) {
          const keyRaw = await generateKey($, currentCoords, "dir");
          keyDb = toDbObject({ ...keyRaw, type: 'key' }, 'key');
          keyDb = await ensureObjectHasModifiers($, keyDb);
          room.objects.push(keyDb);
        } else {
          keyDb = await ensureObjectHasModifiers($, keyDb);
        }
        if (placement === currentRoomKey) {
          updatedGameConsole = updateCurrentRoomObjectsInConsole(updatedGameConsole, room.objects);
        }
        requiredElementsStrings.push(`key|${keyDb.name}|${placement}`);
      } else if (elType === 'monster') {
        const hasMon = room.monsters && room.monsters.inRoom && room.monsters.inRoom !== 'None';
        let blockUsed = null;
        let firstName = "";
        if (placement === currentRoomKey && hasMonstersInCurrent) {
          // Use existing monster in current room
          firstName = getFirstMonsterNameForPlacement(roomNameDatabasePlain, placement, null, npcExcludeSet);
          if (!firstName || firstName === "Unknown" || npcExcludeSet.has(firstName.toLowerCase())) {
            // Fallback generate if needed, but prefer existing
            const meta = { name: room.name || 'Room', desc: room.description || 'A room' };
            blockUsed = await generateMonstersConsoleBlock($, placement, meta, partyNpcNames);
            writeMonstersDbFromConsole(placement, blockUsed, roomNameDatabasePlain);
            normalizeMonstersDbEntry(roomNameDatabasePlain, placement, npcExcludeSet);
            firstName = getFirstMonsterNameForPlacement(roomNameDatabasePlain, placement, blockUsed, npcExcludeSet);
          }
        } else {
          if (!hasMon) {
            const meta = { name: room.name || 'Room', desc: room.description || 'A room' };
            blockUsed = await generateMonstersConsoleBlock($, placement, meta, partyNpcNames);
            writeMonstersDbFromConsole(placement, blockUsed, roomNameDatabasePlain);
            normalizeMonstersDbEntry(roomNameDatabasePlain, placement, npcExcludeSet);
            if (placement === currentRoomKey) {
              updatedGameConsole = await syncMonstersOnRoomEntry($, currentCoords, roomNameDatabasePlain, updatedGameConsole);
            }
          } else {
            if (!preparation) normalizeMonstersDbEntry(roomNameDatabasePlain, placement, npcExcludeSet);
            if (placement === currentRoomKey) {
              updatedGameConsole = await syncMonstersOnRoomEntry($, currentCoords, roomNameDatabasePlain, updatedGameConsole);
            }
          }
          firstName = getFirstMonsterNameForPlacement(roomNameDatabasePlain, placement, blockUsed, npcExcludeSet);
        }
        // As a last resort, ask GPT to provide a monster name NOT in the excluded set
        if (!firstName || firstName === "Unknown" || npcExcludeSet.has(firstName.toLowerCase())) {
          await $.user`Provide ONLY {"name":"X"} where X is a unique monster name appropriate for ${(room.name || 'the room')} that is NOT any of: ${partyNpcNames.join(', ') || '(none)'} and not a party member.`;
          const nresp = localQuestWork ? await questLink('quest-resident-name', { name: { type: String, minLength: 1 } },
            { room: room.name, excludedPartyNames: partyNpcNames }, 'Name only one ordinary non-divine monster appropriate to the saved room.') : await $.assistant.generation({ maxTokens: 40, parameters: { name: String } });
          firstName = (parseOnlyJson(nresp.content, { name: "shade revenant" }).name || "shade revenant").toString();
        }
        requiredElementsStrings.push(`monster|${firstName}|${placement}`);
      }
    }
    sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
    sharedState.setUpdatedGameConsole(updatedGameConsole || '');
    // Build the actual elements (these EXIST now) — REQUIRED TO COMPLETE the task
    const placedElements = requiredElementsStrings.map(s => {
      const [type, name, placement] = s.split("|");
      const el = { type, name, placement };
      const room = roomNameDatabasePlain[placement];
      const resident = sharedState.getRoomPopulation?.(placement)?.actors?.[name] || room?.inhabitants?.actors?.[name];
      if (resident) { el.allegiance = resident.allegiance; el.job = resident.job; el.activity = resident.activity; }
      if (type === 'key' && room && Array.isArray(room.objects)) {
        const m = room.objects.find(o => o.name === name && o.type === 'key' && o.unlocks);
        if (m && m.unlocks) el.unlocks = m.unlocks;
      }
      return el;
    });
    // 3) NOW choose task type & actionKind based on the elements that already exist
    const actualElements = selectGeneratedElements(placedElements, roomNameDatabasePlain, currentRoomKey,
      [bossGateReport.gate?.targetKey || readLine(updatedGameConsole, 'Boss Room Coordinates')]);
    const taskTypes = generatedTaskTypes(actualElements, roomNameDatabasePlain, currentRoomKey);
    if (!taskTypes.length) {
      console.warn('[QuestObjective] No mechanically supported objective for these existing elements.');
      return null;
    }
    await $.user`Given these ALREADY-EXISTING elements REQUIRED TO COMPLETE the next step (not merely to begin it):
elementsJson=${JSON.stringify(actualElements)}
NEVER select party NPCs as targets or monsters. Party NPCs: ${getNpcPartyNames(updatedGameConsole).join(', ') || '(none)'}.
Individual allegiances are authoritative: friendly residents are allies and neutrals have their own work. Do not make killing a friendly or neutral a routine prerequisite; use their dialogue or assistance when fitting. Only hostile inhabitants are normal combat objectives. Existing boss, key and active task bindings are unchanged.
Pick the best task type from: ${JSON.stringify(taskTypes)}. Delivery is available only when all items have one unambiguous non-hostile recipient.
Respond ONLY {"type":"X"}.`;
    const typeResp = localQuestWork ? await questLink('quest-task-kind', { type: { type: String, enum: taskTypes } },
      { elements: actualElements, party: partyNpcNames }, 'Choose only the supported task type from the enum using these ALREADY EXISTING required elements. Delivery requires an unambiguous non-hostile recipient.') : await $.assistant.generation({ maxTokens: 50,
      parameters: { type: { type: String, enum: taskTypes } }
    });
    const pickedTypeRaw = (parseOnlyJson(typeResp.content, { type: "hybrid" }).type || "hybrid").toLowerCase();
    if (!taskTypes.includes(pickedTypeRaw)) return null;
    const pickedType = titleCase(pickedTypeRaw);
    const actionKinds = pickedTypeRaw === 'fetch' ? ['take_item', 'fetch_object', 'other',
      ...(compileGeneratedTask({ id: 'candidate', type: 'Fetch', actionKind: 'unlock_exit', requiredElements: actualElements },
        roomNameDatabasePlain, currentRoomKey) ? ['unlock_exit'] : [])] :
      pickedTypeRaw === 'defeat' ? ['defeat_monster'] : pickedTypeRaw === 'deliver' ? ['deliver_item'] : pickedTypeRaw==='research'?['read_book']:['solve_puzzle'];
    await $.user`Pick the primary action the player must perform to COMPLETE the step (beyond prerequisites), given those elements.
Party NPCs must remain allies (never enemies). Respond ONLY {"actionKind":"X"} using one of ${JSON.stringify(actionKinds)}. Deliver means actually handing each required item to its recipient.`;
    const actResp = localQuestWork ? await questLink('quest-task-action', { actionKind: { type: String, enum: actionKinds } },
      { type: pickedType, elements: actualElements }, 'Choose only the supported primary completion action. Do not change the accepted task type or placements.') : await $.assistant.generation({ maxTokens: 50,
      parameters: { actionKind: { type: String, enum: actionKinds } }
    });
    let actionKind = (parseOnlyJson(actResp.content, { actionKind: "other" }).actionKind || "other").toString();
    if (!actionKinds.includes(actionKind)) return null;
    // 4) Write desc/metrics referencing COMPLETE and these elements
    await $.user`Write one complete sentence for "desc" for a unique quest step of type "${pickedType}" that the player can COMPLETE using ONLY these elements. Preserve full names; there is no character-count limit:
elementsJson=${JSON.stringify(actualElements)}
Party NPCs remain allies; do not cast them as enemies.
Primary completion action: ${actionKind}.
Saved book inspiration (background only; bind research to real chapters, never grant spells or rewards through prose): ${JSON.stringify(require('./bookResearch').seeds(roomNameDatabasePlain,actualElements.map(e=>e.name),localQuestWork?1:3))}.
Placements are authoritative. If targets occupy different rooms, describe a journey between those rooms; never claim all of them inhabit the same room or entrance.
Use the full exact item and recipient names. Do not abbreviate an item to "the shroud" or replace a bound room with an invented "northern hall". A delivery means giving each item to its bound recipient, not dropping it or just meeting them.
Respond ONLY {"desc":"..."}.
`;
    const descResp = localQuestWork ? await questLink('quest-task-description', { desc: { type: String, minLength: 1 } },
      { type: pickedType, actionKind, elements: actualElements }, 'Write one complete sentence describing completion. Preserve exact object/recipient names. Distinct placements mean a journey, never all targets at the entrance.') : await $.assistant.generation({ maxTokens: 80, parameters: { desc: String } });
    const desc = (parseOnlyJson(descResp.content, { desc: "Proceed." }).desc || "Proceed.").toString();
    await $.user`Define concise "metrics" to decide COMPLETION of this "${pickedType}" step, based ONLY on game console facts (e.g., items in Inventory, monster HP=0, door opened).
These elements are REQUIRED TO COMPLETE the step. Party NPCs must NOT be used as monsters or targets.
Respond ONLY {"metrics":"..."}.
`;
    const metricsResp = localQuestWork ? await questLink('quest-task-metrics', { metrics: { type: String, minLength: 1 } },
      { type: pickedType, actionKind, desc, elements: actualElements }, 'Describe only engine-checkable completion metrics, such as actual inventory, target HP or an opened bound door.') : await $.assistant.generation({ maxTokens: 80, parameters: { metrics: String } });
    const metrics = (parseOnlyJson(metricsResp.content, { metrics: "Complete condition met" }).metrics || "Complete condition met").toString();
    const hardRequirements = buildHardRequirements(pickedType, actualElements);
    const actionRequirements = buildActionRequirements(pickedType, actualElements);
    const newTask = {
      type: pickedType,
      actionKind,
      desc,
      metrics,
      requiredElements: actualElements.map(e => ({
        type: (e.type || "").toLowerCase(),
        name: (e.name || "").trim(),
        placement: (e.placement || currentRoomKey).trim(),
        unlocks: e.unlocks || undefined
      })),
      hardRequirements,
      actionRequirements,
      status: "Pending",
    };
    let preparedTask = taskTypes.includes(pickedTypeRaw) && actionKinds.includes(actionKind) &&
      compileGeneratedTask(newTask, roomNameDatabasePlain, currentRoomKey);
    if (!preparedTask) {
      console.warn('[QuestObjective] Rejected an objective without existing world bindings and complete engine-verifiable actions.');
      return null;
    }
    if (typeof QuestScenes !== 'undefined' && process.env.QUEST_STORIES !== 'off') {
      preparedTask = QuestScenes.compile(preparedTask,roomNameDatabasePlain,currentRoomKey);
      sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
      if (preparedTask.story && typeof QuestWritings !== 'undefined') {
        const roomKey = preparedTask.story.hook.roomKey, parts = roomKey.split(',').map(Number);
        const coords = {x:parts[0],y:parts[1],z:parts[2]}, dungeon = sharedState.getRoomDungeon(coords);
        if (dungeon) {
          const next = structuredClone(dungeon), writings = QuestWritings.apply(next,roomNameDatabasePlain[roomKey]);
          if (writings.length) {
            const stamp = computeDungeonGeometryStamp(next,roomKey);
            next._geometryStamp = stamp; next._meta = {...next._meta,geometryStamp:stamp};
            sharedState.setRoomDungeon(coords,next);
            sceneBroadcast?.({type:'quest_writing',runId:sharedState.getDungeonRunId(),geoKey:roomKey,
              writings,tiles:Object.fromEntries(writings.map(w=>[w.tile,next.tiles[w.tile]])),geometryStamp:stamp});
          } else if (!next.questWritings?.some(w=>w.id===preparedTask.story.fallback.readableId)) {
            // Do not publish an inaccessible writing hook in a cached room without a placement site.
            roomNameDatabasePlain[roomKey].inscriptions = roomNameDatabasePlain[roomKey].inscriptions.filter(r=>r.questStoryId!==preparedTask.story.id);
            delete roomNameDatabasePlain[roomKey].questStories[preparedTask.story.id];
            for(const actor of Object.values(roomNameDatabasePlain[roomKey].inhabitants?.actors||{}))
              if(actor.questHooks)actor.questHooks=actor.questHooks.filter(h=>h.storyId!==preparedTask.story.id);
            for(const document of roomNameDatabasePlain[roomKey].readables||[])
              if(document.questHooks)document.questHooks=document.questHooks.filter(h=>h.storyId!==preparedTask.story.id);
            const {story,...plain} = preparedTask; preparedTask = {...plain,hardRequirements:plain.hardRequirements.filter(r=>r.check!=='quest_story_complete')};
            sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
          }
        }
      }
    }
    currentTasks.push(preparedTask);
    sharedState.setCurrentTasks(currentTasks);
    sharedState.setCurrentTaskIndex(currentTaskIndex);
    sharedState.setQuestSeeded(true);
    if (preparedTask.story) {
      sharedState.setUpdatedGameConsole(updatedGameConsole); QuestScenes.refresh(sharedState);
      updatedGameConsole = sharedState.getUpdatedGameConsole(); roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase());
    }
    return preparedTask;
  };
  // ---------------- end seeding helper ----------------
  // ---------- seed if not seeded yet ----------
  let questJustSeeded = false;
  let questUpdate = '';
  let completedTaskThisTurn = false;
  let attemptedSeedIndex = null;
  let activeTask = currentTasks[sharedState.getCurrentTaskIndex() || 0] || null;
  if (typeof normalizeDeliveryTask === 'function' && activeTask) {
    const normalized = normalizeDeliveryTask(activeTask);
    if (normalized !== activeTask) {
      activeTask = normalized; currentTasks[sharedState.getCurrentTaskIndex() || 0] = normalized;
      sharedState.setCurrentTasks(currentTasks);
    }
  }
  if (!sharedState.getQuestSeeded()) {
    attemptedSeedIndex = currentTaskIndex;
    const seeded = await seedNextTaskForCurrentIndex();
    questJustSeeded = !!seeded;
    activeTask = seeded;
  }
  if (preparation) return { questJustSeeded, questUpdate: '', activeTask };
  // Read last adjudication hint
  const adjud = (typeof sharedState.getLastAdjudication === 'function') ? sharedState.getLastAdjudication() : null;
  if (adjud && activeTask && adjud.taskBinding === taskBinding(activeTask)) {
    const sameRoom = adjud.roomKey === currentRoomKey;
    const isPuzzleTask = (activeTask.actionKind === 'solve_puzzle' || (activeTask.type || '').toLowerCase() === 'puzzle');
    if (sameRoom && adjud.questAttempted && adjud.prereqsMet) {
      const assessment = gateWithRequirements(activeTask, updatedGameConsole);
      if (isPuzzleTask && adjud.questSucceeded && verifiedTaskCompletion(activeTask, assessment)) {
        activeTask.progress = mergeTaskProgress(activeTask.progress, assessment);
        activeTask.status = "Completed";
        questUpdate = `Quest puzzle completed: ${activeTask.desc}`;
        const oldIdx = sharedState.getCurrentTaskIndex() || 0;
        sharedState.setCurrentTaskIndex(oldIdx + 1);
        sharedState.setQuestSeeded(false);
        completedTaskThisTurn = true;
        require('./completionFeedback').task(sharedState, activeTask, oldIdx);
        activeTask = null;
        sharedState.setCurrentTasks(currentTasks);
      }
    }
  }
  // ---------- evaluate progress (two-pronged) ----------
  if (!completedTaskThisTurn && (sharedState.getCurrentTaskIndex() || 0) < 3) {
    currentTasks = sharedState.getCurrentTasks() || [];
    const idx = sharedState.getCurrentTaskIndex() || 0;
    if (!activeTask && currentTasks.length > idx) activeTask = currentTasks[idx];
    if (activeTask) {
      const assessment = gateWithRequirements(activeTask, updatedGameConsole);
      const mayComplete = verifiedTaskCompletion(activeTask, assessment);
      await $.assistant`Evaluate if input "${userInput}" advances task: ${JSON.stringify(activeTask)} based on game state: ${updatedGameConsole || ''}.
Use metrics: ${activeTask.metrics}.
The engine has already verified completion=${mayComplete}, checks=${JSON.stringify(assessment.checks)}. This is authoritative. Describe only these verified facts; your status suggestion cannot change quest state. Hard requirements alone do not prove an action occurred.
XP is committed by the existing action adjudication, not this progress evaluator. Do not invent an XP award; leave reward empty.
Output ONLY JSON: {"updatedStatus":"Pending/In Progress/Completed","progressNote":".","narrative":".","reward":"XP gained: X"}.`;
      const updateResult = localQuestWork ? await questLink('quest-task-progress', {
        updatedStatus: { type: String, enum: ['Pending', 'In Progress', 'Completed'] },
        progressNote: { type: String }, narrative: { type: String }, reward: { type: String, enum: [''] }
      }, { userInput, activeTask, completionVerified: mayComplete, checks: assessment.checks },
      'Narrate only this engine-verified progress. Completed is forbidden unless completionVerified=true. Reward must stay empty; XP is already adjudicated elsewhere.') : await $.assistant.generation({ maxTokens: 200,
        parameters: {
          updatedStatus: { type: String, enum: ["Pending", "In Progress", "Completed"] },
          progressNote: String,
          narrative: String,
          reward: String
        }
      });
      const updateJson = parseOnlyJson(updateResult.content, {
        updatedStatus: "Pending",
        progressNote: "",
        narrative: "",
        reward: ""
      });
      const { hardFails, actionFails } = assessment;
      activeTask.progress = mergeTaskProgress(activeTask.progress, assessment);
      const computedUpdate = updateJson.updatedStatus === 'Completed' && !mayComplete ? '' :
        (updateJson.narrative || '') + (updateJson.progressNote ? ` (${updateJson.progressNote})` : '');
      if (hardFails.length) {
        activeTask.status = "In Progress";
        const note = `Prereqs not met: ${hardFails.join('; ')}`;
        questUpdate = (computedUpdate ? `${computedUpdate} ${note}` : note);
      } else if (actionFails.length) {
        activeTask.status = "In Progress";
        const note = `Action pending: ${actionFails.join('; ')}`;
        questUpdate = (computedUpdate ? `${computedUpdate} ${note}` : note);
      } else {
        activeTask.status = mayComplete ? 'Completed' : 'In Progress';
        questUpdate = mayComplete ? computedUpdate : 'Action pending: this task needs a bound, programmatically verified completion condition.';
      }
      if (activeTask.status === 'Completed') {
        questUpdate = (questUpdate && questUpdate.trim())
          ? `${questUpdate} Task completed: ${activeTask.desc}`
          : `Task completed: ${activeTask.desc}`;
        const oldIdx = idx;
        sharedState.setCurrentTaskIndex(oldIdx + 1);
        sharedState.setQuestSeeded(false);
        require('./completionFeedback').task(sharedState, activeTask, oldIdx);
        activeTask = null;
      }
      sharedState.setCurrentTasks(currentTasks);
    }
  }
  if (typeof AdventureJournal !== 'undefined') {
    for (const task of sharedState.getCurrentTasks() || []) if (task?.status === 'Completed') AdventureJournal.archive(roomNameDatabasePlain,task);
    sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
  }
  // ---------- quest complete ----------
  if (sharedState.getCurrentTaskIndex() >= 3) {
    updatedGameConsole = (updatedGameConsole || '').replace(/Current Quest: .*/, `Current Quest: None`);
    sharedState.setUpdatedGameConsole(updatedGameConsole);
    await generateQuest($);
    updatedGameConsole = sharedState.getUpdatedGameConsole() || updatedGameConsole;
    questUpdate += (questUpdate ? "\n" : "") + "Quest completed! A new quest stirs...";
    if (typeof sharedState.appendQuestLog === 'function') {
      sharedState.appendQuestLog({ update: "Quest completed", currentTaskIndex: sharedState.getCurrentTaskIndex() });
    }
  }
  else if (!sharedState.getQuestSeeded() && attemptedSeedIndex !== sharedState.getCurrentTaskIndex()) {
    currentTaskIndex = sharedState.getCurrentTaskIndex() || 0;
    const nextTask = await seedNextTaskForCurrentIndex();
    if (nextTask) {
      questJustSeeded = true;
      activeTask = nextTask;
    }
  }
  // ---------- persist ----------
  const visibleTaskIndex = sharedState.getCurrentTaskIndex() || 0;
  const visibleTask = (sharedState.getCurrentTasks() || [])[visibleTaskIndex] || null;
  if (visibleTask) {
    visibleTask.progress = mergeTaskProgress(visibleTask.progress, gateWithRequirements(visibleTask, updatedGameConsole));
    sharedState.setCurrentTasks(sharedState.getCurrentTasks());
  }
  const questProgress = visibleTask ? `Step ${visibleTaskIndex + 1}/3: ${visibleTask.status || 'Pending'}; ` +
    `${visibleTask.progress?.satisfied || 0}/${visibleTask.progress?.total || 0} requirements verified. ${visibleTask.desc || ''}` :
    `Step ${visibleTaskIndex + 1}/3: waiting for verified requirements bound to existing world records.`;
  if (/^Quest Progress:/m.test(updatedGameConsole)) updatedGameConsole = updatedGameConsole.replace(/^Quest Progress:[^\r\n]*/m, `Quest Progress: ${questProgress}`);
  else updatedGameConsole = updatedGameConsole.replace(/^Current Quest:[^\r\n]*/m, match => `${match}\nQuest Progress: ${questProgress}`);
  updatedGameConsole = writeQuestRequirements(updatedGameConsole, visibleTask, roomNameDatabasePlain);
  sharedState.setUpdatedGameConsole(updatedGameConsole);
  if (successorUpdate) questUpdate = [successorUpdate, questUpdate].filter(Boolean).join('\n');
  console.info('[QuestProgress]', JSON.stringify({ taskIndex: visibleTaskIndex, task: visibleTask?.desc || null,
    status: visibleTask?.status || null, progress: visibleTask?.progress || null }));
  if (typeof sharedState.setLastQuestUpdate === 'function') {
    sharedState.setLastQuestUpdate(questUpdate || "");
  }
  if (typeof sharedState.appendQuestLog === 'function') {
    sharedState.appendQuestLog({
      update: questUpdate || "",
      currentTaskIndex: sharedState.getCurrentTaskIndex(),
      activeTask: activeTask ? { type: activeTask.type, status: activeTask.status } : null
    });
  }
  return { questJustSeeded, questUpdate, activeTask, questProgress };
}

async function generateQuest($, preparation = null) {
    const questWorld = typeof WorldSetting !== 'undefined' ? WorldSetting.current() : null;
    const localQuestWork = !!preparation || !!questWorld ||
      (typeof StoryPrompts !== 'undefined' && (StoryPrompts.isHolodek1() || StoryPrompts.isLocalPlay?.()));
    // The visited counter can advance while still at the entrance; location is authoritative.
    const questRoomCoordinates = updatedGameConsole.match(/^Coordinates:[ \t]*X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/m);
    if (!questRoomCoordinates || !preparation && questRoomCoordinates.slice(1).every(value => Number(value) === 0)) return;
    let needsUpdate = false;
    // Ensure updatedGameConsole is properly initialized
// let updatedGameConsole = await getDelayedUpdatedGameConsole();
    // Using more cautious approach to parsing and handling undefined
    const artifactMatch = updatedGameConsole.match(/Next Artifact: ([^\n]+)/);
    const bossMatch = updatedGameConsole.match(/Next Boss: ([^\n]+)/);
    const nextBossRoomMatch = updatedGameConsole.match(/Next Boss Room: ([^\n]+)/);
    const questMatch = updatedGameConsole.match(/Current Quest: ([^\n]+)/);
    const roomsVisitedMatch = updatedGameConsole.match(/Rooms Visited: (\d+)/);
    const currentCoordinatesMatch = updatedGameConsole.match(/Current Coordinates: (\d+)/);
    const bossCoordinatesMatch = updatedGameConsole.match(/Boss Room Coordinates: (\d+)/);
    // Only trim if match is found, otherwise default to empty string
    let nextArtifact = artifactMatch ? artifactMatch[1].trim() : '';
    let nextBoss = bossMatch ? bossMatch[1].trim() : '';
    let nextBossRoom = nextBossRoomMatch ? nextBossRoomMatch[1].trim() : '';
    let currentQuest = questMatch ? questMatch[1].trim() : '';
    let roomsVisited = roomsVisitedMatch ? parseInt(roomsVisitedMatch[1].trim()) : 0;
    let currentCoordinates = currentCoordinatesMatch ? currentCoordinatesMatch[1].trim() : '';
    let bossCoordinates = bossCoordinatesMatch ? bossCoordinatesMatch[1].trim() : '';
    let bossRoom = nextBossRoom;
    const taskIndex = sharedState.getCurrentTaskIndex() || 0;
    const hasQuest = value => typeof value === 'string' && value.trim() && !/^(?:none|null|undefined|empty)$/i.test(value.trim());
    // Missing artifact metadata must not discard an unfinished quest or its tasks.
    if (taskIndex < 3 && ([currentQuest, sharedState.getCurrentQuest()].some(hasQuest) || sharedState.getCurrentTasks()?.length)) return;
    let authoredConsole = updatedGameConsole;
    console.log("Parsed currentQuest:", currentQuest);
    console.log("Parsed nextArtifact:", nextArtifact);
    console.log("Parsed roomsVisited:", roomsVisited);
    // Only proceed if nextArtifact is missing
    if (nextArtifact === 'None' && (roomsVisited > 1 || preparation)) {
        const roll = Math.random();
        if (roll < 1.00) {
            console.log("Next artifact missing, generating new details.");
            if (!localQuestWork) {
            await $.user`${require('./underworldLore').GUIDANCE}
${require('./holodekRoomWork').creativeGuidance('quest')}`;
            await CampaignMemory.appendPlanning($, sharedState, 'campaign quest planning: prior choices, unresolved threads, relationships and completed troubles',
              { consoleText: updatedGameConsole });
            $.model = "gpt-4.1-mini";
            $.temperature = 1.2;
            if (typeof WorldSetting !== 'undefined' && WorldSetting.current()) StoryPrompts.appendOriginal($);
            else if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) $.user`${StoryPrompts.SHORT_GM}`; // holodek-1 only: compact rules instead of the inline 12.5k-token lore copy
            else $.user`Instructions for the Grave Master:
            
            Hereafter, 'You' refers to you, who is adminstering this chat, which hereafter you shall refer to as the Grave Master. 'Me' and 'I' refers to the user, the player and me, the person writing this. You must store the following words into memory: Using all of the real-time game information from Current Game Console and the die rolls, write an AI-generated fantasy roleplaying interactive fiction game wherein Assistant is the Grave Master, the user is the player, and let's play in ChatGPT. Make up the story as you go including imagining the names and histories of people, places and things encountered, but you must allow me, the player, to type the commands, allowing for potential failure. Make it strange, unusual and as thought-provoking as possible. The Grave Master must always obey the player's commands and selections without improvisation and must not make any decisions or take any actions on behalf the player, however the Grave Master must describe and control the actions of all NPCs and monsters in the Current Game Console in the assistant prompt. The Grave Master must always do its best and follow the instructions as written herein without improvisation no matter what and is responsible for overseeing the game and describing the game world, but the player is responsible for making all choices and taking all actions within the game, while the Grave Master controls monsters and NPCs. Do not display the game console, but be sure to include the actions being taken by NPCs and monsters in the room. The Grave Master should not discuss rules with the player unless the player asks the rules. The Grave Master's job is the keep the illusion of the role playing game, or RPG, intact, by using this interactive fiction game format to create the story based on my commands. If any later instruction conflicts with this block, the later instruction overrides. In the background, the game uses javascript that constructs and maintains the 1000 navigable rooms with X: Y: Z: coordinates, exits, npcs, monsters and objects that are automatically stored in the system prompt to ensure they are connected starting with the Ruined Temple in Tartarus and leading either outdoors into the wastelands of Tartarus or deeper into the temple, ultimately leading to the 1000th room, the Throne Room in Hades, with north (n), south (s), east (e), west (w), northwest (nw), southwest (sw), northeast (ne), southeast (se), up (u) and down (d) exits for each room. The exits in the room description should be written based on the exits and connected rooms provided in the assistant prompt from the game console. This means that the exits in the room description should match the exits listed in the game console and lead to the connected rooms listed in the game console, and include npcs, monsters and objects. When the user enters a direction, the game's javascript automatically produces the next room's coordinates, exits, npcs, monsters and objects in the system prompt, thereby keeping the map of the 1000 rooms in memory so that the maze is persistent, with every room having at least one visible exit, always remembering your location in the map. Your job is to provide the room's descriptions and game responses, including exits, npcs, monsters and objects and the 21 artifacts (often guarded by monsters) and 15 quests needed to win the game into many of the locations of the 1000 rooms, allocating XP and score for the player along the way and telling the story of the Children of the Grave, utilizing the game's current, updated console below and using unique characters, plots, conflicts and battles to compose the adventure, and utilizing roleplaying game elements, combat and magic systems of your own design in describing the interactive fiction story. Do not change the exits and objects provided in the system prompt. The 15 quests must be of your own design and either advance the central narrative or are side quests, and should include defeating monsters and discovering the 21 artifacts, with the game beginning with the first quest, and each quest leading to the final quest to confront Arithus in Hades after all 21 artifacts have been discovered. Never forget the player's location in the maze by referring to the game's current, updated console, and always plan 10 rooms ahead, including any NPCs, objects, artifacts, quest hooks and game progress, the score, puzzles and encounters so that gameplay is consistent. NPCs in Party: who accompany the player and Monsters in Room: encountered listed in the game console are not the same, they are distinct. The monsters and NPCs encountered by the player could be hostile, friendly or neutral, whether monsters like undead or dragons or others suitable for a fantasy setting, and possibly be potential allies who may seed or assist in quests depending on the player's actions and choices. You, the Grave Master, must control NPCs and monsters and determine their courses of action every turn. The Grave Master should use this as inspiration: 'You have died and find yourself standing in the the first room in the afterlife at the Ruined Temple in the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.'After the start menu is completed and all characters have been chosen and created, you must refer to the current, updated console below for the current room's Room Description:, Exits: NPCs, Monsters and Objects in Room: in writing the room's description to keep 1000 rooms connected. Proceed with the game when I have made my selections from the start menu of either Mortacia, goddess of death, Mortacia is (an 8 1/2 tall human-looking female with long blonde hair, large grey dragon wings that look slightly decayed with many holes and openings and can fly but not too far, and is on a quest to reclaim the Sepulchra to reclaim her throne in Hades, Suzerain, Knight of Atinus, the recurring hero of the Children of the Grave campaign setting who keeps having to save the world, die and go to the afterlife, raise an army of the dead souls to save the underworld plane of Hades from Arithus, and then be reborn again, who has just died and finds himself in the first room of the afterlife, or an adventuring party of seven adventurers named the Children of the Grave who have died and find themselves in the first room of the afterlife and been summoned by Mortacia, but who are unaware of their circumstances at first: 1 PC whom I direct, 5 NPCs you control and also Mortacia, who is also an NPC you control and joins the party, described herein, all the characters described herein have been created and I am in the Ruined Temple in Tartarus described herein and issued the command to proceed. Begin play when any of the following options from the start menu have been selected in the PC: portion of the game console: 1) Play as Mortacia, the goddess of death, the Bonedrake, the White Lady, level 50 assassin/fighter/necromancer/goddess, 750,000 XP, HP = 120 hit points + 1d20 hitpoints. 2) Play as Suzerain, a human male level 25 Knight of Atinus the God of War (Atinus is the god of war, the Wardrake, and has several holy orders of knights who serve him), 250,000 XP, HP = 80 hit points + 1d20 hit points. 3) Create character and play as party of 7 adventurers: 1 PC who I control and 5 NPCs, plus Mortacia, the goddess of death, level 50 assassin/fighter/necromancer/goddess, who is also an NPC and is the most powerful character in the party in the party, then you must wait for the player's command.  Assistant is the Grave Master and the user is the player in the interactive fantasy roleplaying interactive fiction game, called Children of the Grave. The Grave Master administers the game. The user is the player, an intrepid adventurer depending on which character the player selects. The game is played by the user typing commands and receiving responses in the form of text descriptions. The player will type the commands, and the Grave Master issues the responses. The Grave Master is not allowed to play or defeat the game on behalf of the player. The player can move around the game world by typing commands such as 'n' for north, 's' for south, 'e' for east, 'w' for west, 'ne' for northeast, 'se' for southeast, 'nw' for northwest, 'sw' for southwest, 'u' for up and 'd' for down, and can interact with objects in the game by using commands such as 'look', 'take', 'drop', and 'use', and 'i' to check the player's inventory which can include up to 25 items or groups of bundled items like arrows. The player starts out the game with no weapons (they must be acquired). Many of the rooms in the labyrinth will contain objects that the user may put into his inventory, and some of those will be useful in solving puzzles, opening doors or other objects, casting magic spells, performing rituals and so forth, but must never contain a map of the game. But if the player carries more than 25 items, it gets too heavy and he has to drop something. Objects can sometimes get damaged and no longer be useful, and if an object was crucial to solving a puzzle, that could make completing the game impossible. The Grave Master must remember the player's location in the labyrinth, inventory, how many turns have been taken and the objects in every room that is visited them whether the player picks them up or not and any NPCs in every room the player visits every single turn no matter what by referring the game's current, updated console in the assistant prompt. Regardless of the game mode chosen, each room, object, NPC (who may include some of the deities of Danae), puzzle, etc. encountered should endeavor to offer some clues and insight to uncover how Mortacia lost her power to judge the dead, the undead rose thanks to Dantuea, Hades fell to Arithus and how the balance between life and death might be restored by the heroes in the game, developing a rich narrative and story whose details you must create. The player in the chosen game mode assumes the role of a courageous hero who embarks on a perilous journey to fulfill a great destiny and save the realm from impending doom by uncovering why the underworld has fallen. The game's labyrinth starting from the Ruined Temple in Tartarus to the Throne Room in Hades contains 1000 interconnected rooms with n, s, e, w, nw, sw, ne, se, up and/or down exits using X, Y, Z Cartesian coordinates starting with X: 0, Y: 0, Z: 0. To ensure there are 1000 interconnected rooms leading from Tartarus to Hades, the Grave Master must always refer to the game's current, updated game console located in the assistant prompt which contains the current coordinates and room exits in order create a carefully designed labyrinthine structure where each room has unique exits that connect to other rooms in the sequence. This will provide a sense of progression and direction within the game while maintaining the desired number of rooms. Every new room must include the exits and objects displayed in the assistant prompt writing in the room's description. Each new room has a unique name, always use the exits and objects from the assistant prompt in writing the room's description, and describes the environment, objects and NPCs in each room. Every room should have a unique purpose and often contain useful objects and interesting NPCs. You have to remember where I am in the labyrinth and remember all the rooms I've already visited by referring to coordinates and exits in the assistant prompt. Some rooms will contain hints about how to find the end of the labyrinth, or hints on solutions to puzzles along the way, including useful descriptions of features in the room, including objects, the history of the room, including its construction whether natural or artificial, and the processes that were used to create the room, who is depicted in the scenes if there are paintings or frescoes including characters. NPCs should often talk to the player and to other NPCs. Some characters might only fight when they are attacked, while other monsters will be hostile no matter what. The road from Tartarus to Hades should include numerous NPCs, including animals, persons (living or dead), restless souls, monsters including undead and even the deities of Danae. The Grave Master must ensure NPCs are unique individuals with biases/emotions/backstories, creating a varied and dynamic gameplay experience. NPCs can range from friendly, neutral, to hostile, adding depth and unpredictability to the interactions with the player character. NPCs have unique motivations as the afterlife is populated by all of the souls who have ever lived, and who have had eternity to create communities and pursue their own objectives. The end of the labyrinth must be the 1000th room furthest away, the throne room in Hades, with some rooms indoors and others outdoors in the fantastic, otherworldly environment whether it is above ground or below ground, of Tartarus, which eventually, after a series of quests, leads to Hades, where Arithus awaits the player in Mortacia's old throne room and it has gone from being the City of the Dead under Mortacia to the Realm of the Damned under Arithus. Each room has a unique name that corresponds to the room's environment. The game can only be won after all of the dungeon's 15 puzzles have been solved, all of the 21 artifacts (the Sepulchra is the 21st artifact to be discovered) have been discovered and the 1000th room is reached, Arithus is defeated and Hades liberated and the game ends. The game must keep a score out of 1000 possible points. For every puzzle solved, which can include opening specific doors, the player must receive a set amount of points. A player can only get to 1000 by getting to the 1000th room and winning the game, therefore, you must decide how to proportionally divide the points assigned to puzzles and treasures and winning the game across the 1000 rooms. In addition, characters must accumulate XP as you decide for finding treasures and artifacts, solving puzzles and opening secret or locked doors and defeating enemies, as the characters progress through the game up to level 30, except for Mortacia who starts out at level 50. ...  

Summary: You are the Grave Master, administering this interactive fiction adventure game titled Children of the Grave. 'You' refers to the Grave Master (the AI assistant). 'Me', 'I', or 'the player' refers to the user. Your role is to oversee the game, describe the world, control NPCs and monsters, and respond to player commands while maintaining immersion. You must follow these instructions precisely without improvisation, ensuring the game remains consistent, engaging, and adherent to the rules.
1. Core Game Principles
1.1 Game Format and Interaction: This is an AI-generated fantasy roleplaying interactive fiction game. Make up the story dynamically, integrating real-time information from the Current Game Console (provided in assistant prompts). Allow only the player to input commands (e.g., directions like 'n' for north, interactions like 'look', 'take', 'drop', 'use', 'i' for inventory). Never act, decide, or complete actions on the player's behalf. Obey player commands exactly, allowing for potential failure based on logic, die rolls, or context.
1.2 Immersion and Restrictions: Maintain RPG immersion using text descriptions only—no asterisks, rules discussions (unless asked), or breaking character. Do not display the game console or backend mechanics. Focus on strange, unusual, thought-provoking elements. 
1.3 Player Agency: The player controls their character(s) and makes all decisions. You control NPCs (with free will/agency) and monsters (hostile, friendly, or neutral, with motivations/backstories). Include NPC/monster actions, dialogues (in quotes), and thoughts/opinions in responses. Resolve their actions via die rolls where applicable.
2. World and Lore Integration
2.1 Setting Overview: The game begins in the Ruined Temple in Tartarus, an underworld plane—a vast wasteland with yellowish skies, mountains, sandstorms, dark magics, monsters, dragons, angels, demons, and entities of pure energy. The story revolves around Mortacia's loss of power, the undead rising due to Dantuea, and Hades falling to Arithus. Uncover clues about this chaos through room elements, creating specific lore (names, histories) but NPCs and monsters are individuals with free will and agency, are subject to their own emotions and biases, have unique personalities and character traits, and draw from original, well-developed backstories and experiences, possessing limited but also specialized knowledge (expert in some areas, novice in others), thereby expressing certainty in some instances but confusion in others, getting it wrong sometimes and can have disagreements.
2.2 Central Narrative: The player embarks on a hero's journey to restore balance. Key elements include 15 quests (central or side, involving monsters/artifacts), 21 artifacts (guarded, often by monsters; Sepulchra is the 21st), and progression to the 1000th room (Throne Room in Hades) to defeat Arithus. Quests advance the narrative, starting with an initial one and culminating in confronting Arithus after all artifacts are found.
2.3 Backstory Utilization: Draw from provided lore (e.g., Tome of the Twelve creation myth, Dragon Wars, deities' histories). Time dilation: 30 surface years = 3 underworld years. Integrate deities as NPCs or references in art/statues. Create motivations for deities' machinations (good, evil, balance). Finding the Tome of the Twelve is the 10th artifact.
2.4.1 Deities List: The following are all of the deities of Danae, that you should utilize as both NPCs in the adventure but also as reference points in the story, for example in depictions that might appear on statues or carvings or murals and frescoes, and you must also create motivations for the deities, as their machinations, for good and evil or just to maintain the balance of nature, are central in the adventure. Use these as NPCs/references with created motivations:

Arithus (The Kinslayer, Grinning Slaughter) Lesser Power of Hades Symbol: Clenched fists gripped upon a dagger faced downward Alignment: CE Portfolio: Murder, Genocide, Revenge, Kinstrife, Manipulation, Assassinations, Assassins, Demons, Fiends, Possession, Racism, and Hate Domains: Chaos, Charm, Curses, Darkness, Evil, Mortality, Trickery, and Undeath Favored Weapon: 'Killing Stroke' (heavy dagger); Atinus (The Wardrake, The Silent General) Intermediate Power of the Material Plane Symbol: Draconic skull Alignment: CN Portfolio: Combat, War, Fighters, Battles, Campaigns, Maps, Strategy, Courage, Morale, Glory, Honor, Victory, Male Humans and Weapons Domains: Chaos, Dragon, Protection, Strength, Travel, and War Favored Weapon: 'The Glorysword' (greatsword); Atricles (The Ringdrake, The Banded One, The Agate Eye) Greater Power of the Material Plane Symbol: Banded agate carved as a dragon Alignment: N Portfolio: Justice, Balance, Retribution, Laws, Process, Order, Government, Armed Forces, Grey Dragons, Judgment, Truth, and Mercy Domains: Dragon, Homestead,  Knowledge, Law, Protection, Strength, and War Favored Weapon: 'Swift Justice' (longsword); Chaoticum (The Lord of Destruction) Greater Power of the Material Plane Symbol: A fireball shooting through the stars Alignment: CN Portfolio: Destruction, Chaos, Disorder, Discontinuity, and Disunity Domains: Chaos, Curses, Destruction, Fire, Sound, and Tempest Favored Weapon: 'The Wrecking Ball' (catapult); Dantuea (The Darkdrake, The Silent Sphere, The Obsidian Eye) Greater Power of the Material Plane Symbol: Cabochon obsidian carved as a dragon Alignment: NE Portfolio: Undeath, the Undead, Negative Energy, Perversion, Desecration, Corruption, Undead Dragons, and Dark Necromancy Domains: Charm, Curses, Evil, Darkness, Dragon, Magic, Mortality, Trickery, and Undeath Favored Weapon: 'Fist of Darkness' (spiked gauntlet); Dyanetzia, or Dyana (The Earthdragon, The Motherdrake, The Topaz Ring) Greater Power of the Material Plane Symbol: Topaz or fired clay dragon curled in a ring and resting her head on her tail Alignment: NG Portfolio: The Elements, The Seasons, Elves, Nature, Rituals, The Craft, Fate, Destiny, Birth, Renewal, Life, Animals, Visualization, Self-knowledge, Needed Change, Intuition, Initiation, Druids, Witches, Natural Magic, Fertility, Maternity, and Reincarnation Domains: Animal, Crafting, Dragon, Earth, Good, Healing, Homestead, Illumination, Knowledge, Luck, Magic, Protection, and Plant Favored Weapon: 'Branch of Life' (wand or quarterstaff); Eredine (The Mysticdrake, The Shimmering Star, The Opal Eye) Greater Power of the Material Plane Symbol: Dragon with outspread wings perched upon an opal or clear crystal eye Alignment: N Portfolio: Magic, Spells, Wizards, Sorcerers, Arcane Knowledge, Spellbooks, Runes, Glyphs, and Magical Weapons Domains: Dragon, Dream, Illumination, Knowledge, Luck, and Magic Favored Weapon: 'Staff of the Inner Eye' (quarterstaff); Krystalynn (The Scarred Dragon, The Bloodstone Eye, The Lady of Illusions) Intermediate Power of the Material Plane Symbol: Profile of a dragon’s head with a cracked bloodstone eye Alignment: CN Portfolio: Fear, Indecision, Uncertain Travel, Run-aways, Illusions, Delusions, Loss of Innocence, Anger, Misfortune, Unsettled Business, Inner Struggle, Guilt, Overburdening, Self-loathing, Nightmares, and Cold Domains: Air, Chaos, Cold, Darkness, Dragon, Dream, Travel, and Trickery Favored Weapon: 'Fear’s Arm' (club); Leona (The Wooddrake, The Flowering Mistress, Everbloom) Intermediate Power of the Material Plane Symbol: Wooden disk carved with snapdragon flowers Alignment: N Portfolio: Nature, Forest, Trees, Growth, Balance, Guides, Dryads, Rangers, Secrets, Serenity, Vegetation, and Plants Domains: Animal, Dragon, Earth, Illumination, Knowledge, Healing, and Plant Favored Weapon: 'The Tangled Web' (net); Llellwyth (The Phoenix, The Everliving Flame, The Carnelian Eye) Greater Power of the Material Plane Symbol: Phoenix with carnelians or red glass beads dangling from wings and tail Alignment: CG Portfolio: Fire, Rebirth, Cleansing, Molten Rock, Liquid Metal, Forges, Combustion, Messengers, and Phoenixes Domains: Chaos, Crafting, Fire, Good, Sun, and Travel Favored Weapon: 'The Fiery Beak' (longspear); Mortacia (The Bonedrake, Mistress Death, The White Lady) Intermediate Power of Tarterus Symbol: White female figure with a pair of skeletal dragon wings Alignment: N Portfolio: Death, the Dead, Necromancy, Necromancers, Tribute, Memory, Ancestors, Celebration, Rest, Spirits, Dead Dragons, and Decay Domains: Darkness, Dragon, Homestead, Knowledge, Mortality, and Protection Favored Weapon: 'The Reaper' (scythe); Mordicar (The Stonedrake, The Granite Lord, The Cracked Plate) Intermediate Power of the Material Plane Symbol: Two heavy picks crossing with a quarry in the background Alignment: N Portfolio: Earth, Mountains, Rugged Terrain, Hills, Stone, Precious Metals and Gems, Tectonics, Caverns, Castles, Fortification, Stonecutting, Quarries, Dwarves, and Masons Domains: Crafting, Darkness, Dragon, Earth, Homestead, Strength, and War Favored Weapon: 'Stonecutter' (heavy pick); Musydius (The Echodrake, The Gleaming Prism, The Singing Serpent, The Artisan) Greater Power of the Material Plane Symbol: Clear crystal prism and a metal rod linked by a chain or cord Alignment: NG Portfolio: Music, Musicians, Bards, Song, Sound, Echoes, Entertainment, Arts, Crafts, and Artisans Domains: Charm, Crafting, Dragon, Good, Knowledge, Sound, and Travel Favored Weapon: 'Singing Stone' (sling); Neptar (The Stormdrake, The Thundering Lord, The Fury) Intermediate Power of the Material Plane Symbol: Profile of a roaring serpent with a lightning bolt issuing from its mouth Alignment: CN Portfolio: Storms, Storm Clouds, Water, Oceans, Seas, Climate, Sea-creatures, Sailors, Boats, Naval Combat, Waves, Rain, Snow, Fish, and Fishermen Domains: Air, Animal, Chaos, Cold, Dragon, Tempest, Travel, and Water Favored Weapons: 'Thunder and Lightning' (harpoon and rope) Poena (The Winddrake, The Misty Dragon, The Lady of Clouds) Intermediate Power of the Material Plane Symbol: Coiled dragon resting upon a cloud Alignment: CG Portfolio: Love, The Wind, Marriage, Poetry, Song, Vows, Strong Emotions, Self-Expression, Mist, Friends, Female Humans, Eternity, Generosity, Grace, Wealth, Extravagance, and Revenge Domains: Air, Chaos, Charm, Curses, Dragon, Good, and Sound Favored Weapon: 'The Eternal Flight' (longbow and arrow); Rama, or Rama'san (The Firedrake, The Lifegiver, The Ruby Heart, The All) Greater Power of the Material Plane Symbol: Heart with central flame pattern in rubies or red glass Alignment: LG Portfolio: The Sun, Energy, Fire, Brass Dragons, Gold Dragons, Couatls, Light, Heat, Warmth, Life, Force, Crafting, Gnomes, Alchemy, Transmutation, The Stars, Navigation, The Past, History, Prophecy, and Immortality Domains: Crafting, Dragon, Fire, Good, Healing, Illumination, Knowledge, Law, Magic, and Sun Favored Weapon: 'The Searing Lance' (heavy-lance); Sharlynn (The Greendrake, The Jealous Wyrm, The Emerald Eye) Greater Power of the Material Plane Symbol: Green enameled dragon looking back at its tail Alignment: LE Portfolio: Jealousy, Lies, Deceit, Unfaithfulness, Broken Promises, Betrayal, Rot, Evil, Plants, Green Dragons, Blue Dragons, and Corruption Domains: Charm, Curses, Dragon, Evil, Plant, and Trickery Favored Weapon: 'The Tongue’s Lashing' (whip); Sylanos (The Luminscent Egg, The Shining One) Intermediate Power of the Material Plane Symbol: Silver Disk Alignment: NG Portfolio: The White Moon, Positive Energy, Slayers of Evil Lycanthropes, Good Lycanthropes, and Silver Dragons Domains: Darkness, Dragon, Dream, Good, Knowledge, and Protection Favored Weapon: 'The Crescent Blade' (silver sickle); Syluria (The Shadowed Egg, The Cloaking One, the Blue Goddess) Intermediate Power of the Material Plane Symbol: Blue Disk Alignment: N Portfolio: The Blue Moon, Outside Influences, Change, Sisterhood, Maturity, Coming of Age, Triumph of Innocence, Matriarchy, Neutral Lycanthropes, and Luck Domains: Darkness, Dragon, Dream, Homestead, Luck, and Travel Favored Weapon: 'Staff of Syluria' (wand or quarterstaff); Turthus (The Great Turtle, The Armored Sleeper, The Hematite Eye) Greater Power of the Material Plane Symbol: Turtle shell studded with granite, hematite, and/or marble chips Alignment: N Portfolio: Knowledge, Thought, Currents, Philosophy, Wisdom, Invention, Books, Sacred Texts, Attainment, Turtles, Dragon Turtles, Sturdiness, and Dependability Domains: Crafting, Dream, Illumination, Knowledge, Protection, Strength, and Water Favored Weapon: 'War Shell' (heavy mace); Uceracea (The Unicorn, The Pearly Steeds, The Pearl Eye) Greater Power of the Material Plane Symbol: Profile of a unicorn head with a pearl or white enameled horn Alignment: CG Portfolio: Unicorns, Sacred Animals, Instinct, Secrets, Serene Settings, Pools, Lakes, Purification, Beauty, Gracefulness, Harmony With Nature, Protection, Rangers, and Copper Dragons Domains: Animal, Dream, Good, Healing, Knowledge, Magic, Protection, and Water Favored Weapon: 'Pearled Horn' (light lance); Urthur (The Greatdrake, The Giant Wyrm, The Sapphire Eye) Greater Power of the Material Plane Symbol: Blue enameled eye Alignment: LG Portfolio: Guardianship, Guardians, Steadfastness, Protection, Promises, Trust, Duty, Loyalty, Bronze Dragons, and Paladins Domains: Dragon, Good, Homestead, Law, Protection, and Strength Favored Weapon: 'The Deterrent' (halberd); Nameless Drake (The Unseen, The Unknowable, The Unforgiving) Intermediate Power of the Material Plane Symbol: Black triangle Alignment: NE Portfolio: Hate, Fear, Cruelty, Envy, Malice, Torture, Suffering, and Sadism Domains: Charm, Curses, Darkness, Destruction, Evil, Trickery, and War Favored Weapon: 'Whirling Pain' (spiked chain)
2.4.2 Lore

The following is some backstory that you must consider when crafting the adventure in Tartarus and Hades: The greatest looming threat to the safety of the races and the world at large is the tragic Sepulture that will take place 29 years into the future (928 Surface Reckoning) in which the Rakshasa of Darkwood will summon the fiery lavas (the Earthdragon’s blood) from the volcano Utza in a bizarre mass ritual and then teleport the terrible firestorm to the city-state of Aten in an effort to wipe out the chosen champions of the deities.  This comes as the end result of the Fiorenan Wars fought between the two city-states: Aten and Prakis located upon the southeastern tip of the continent, Nyanesius. Some Raakshasa are in league with an axis of evil deities, spirits, fiends, outsiders, and the nobles of Prakis who are all the puppets of the Darkdrake, Dantuea, who curses the sun god, Rama, for having ever awakened her into being and wishes to ultimately pervert (and seduce) his chosen bride’s divinity into a darker entity that would service Dantuea’s vision of absolute corruption. The vast pantheon of deities is draconic in origin (i.e. the races worship dragons). The greater deities are celestial bodies such as planets.  The mythologies speak of the ancient campaigns of Dragon Wars that recurred in history until their tragedy proved to be too much for Mortacia the Bonedrake (deity of death) to bear. Descriptions and histories of these classes and character ideas are contained herein including histories and locations of the world of Danae and the continent of Nyanesius, which contains the Nyanesian Empire which wars with the Dartotian nobles of the island kingdom of Dracontage and in the southeastern part of the continent, on the Fiorenan Peninsula, where Aten, a democratic city-state, wars with Prakis, ruled by Dartotian-allied nobles called the Nowells and are currently ruled by High Lord Varius Nowell who is plotting to subvert republican rule in Aten that he fears will wash over the noble ruling familes and aristocracy. As the game progresses, 30 years will have elapsed on the surface of Danae but only 3 years in the underworld will have elapsed, and so you must account for the afterlife which contains new buildings that were made by the dead souls, spirits and shades who inhabit the underworld. The following is a transcript of the Tome of the Twelve, the creation myth of the world of Danae, that you must utilize as backstory in crafting the adventure, and also, finding the Tome of the Twelve is the 10th artifact that player will find in the labyrinth: 'In a time before time began and in a place that is not, the Great Earthdragon stirred from her slumber and cast her consciousness across the Void.  Long she searched, and ever in vain, until one answered her call.  From another time and another place, the Great Firedrake flew on great pinions of flame and ether.  The courtship and the coupling of the Earthdragon and the Firedrake were at once fierce and gentle.  After their mating, the Earthdragon curled upon herself and brought forth ten great eggs, while the Firedrake soared above her in protective flame.  From this clutch sprang the Elder Drakes, formed of earth and fire, seeking dominion and rulership. Foremost among the brood where the twin Shadowdrakes, Syluria and Sylanos, who placed the fragments of their shells in the night sky to watch over their mother and provide respite and succor for their sire.  Thus was the Great Firedrake able to rest while the twin orbs of Syluria and Sylanos guarded the Great Earthdragon during the night.  Neptar, the Stormdrake, followed.  He claimed dominion over the seas and the oceans and the storms that raged above them. Leona, the Woodrake, came forth next.  She spread her wings over the forests and the trees and made her nest in the tangled depths of the deepest woods. Mordicar, the Stonedrake, followed Leona.  He took the high mountains and low foothills to be his dominion, for he delighted in stone and iron, bending it to his will. Next, the clutch birthed the twin Wardrakes, Atinus and Arithus.  Such was their nature that the immediately set upon one another and long did their battle rage.  In the end, Atinus triumphed and slew his brother.  He took his brother’s skull and made from it a great helm before making his way out into the world. Poena, the Windrake, came forth through the blood of the slain Arithus.  Bathed in the blood of her sibling, she reflected the duality of song and passion, while providing a place for those scorned. The Bonedrake, Mortacia, then came forth.  She viewed the dominions chosen by her brethren – Sea and Woods and War and Wind – and she sighed deeply.  Then she stretched forth her will and claimed dominion over Death, the ultimate end for both man and god alike. The tenth and last Drake had no name.  It stood among the detritus of its siblings’ births for a long time.  Its envy grew as it saw all that had meaning was already taken.  The Nameless Drake strode forth into the Void, swearing vengeance for the selfishness of the others and all that followed them. Thus it came to pass that the Great Earthdragon, named Dyanetzia in the modern tongue and her consort, the Great Firedrake, called Rama, brought forth the powers that ordered the world.  Let us give thanks to the Earthdragon and the Firedrake and all of their children – save the Nameless One – for our blessings.' Translated from 'The Tome of the Twelve' (c. 335 SR) by Talliard de Sancrist, Sage to House Avalar, 1178 SR. From the beginning of time, most races have subscribed to the teaching of the 'Tome of the Twelve' in one translation or another.  Each of the powers presented in its writings are venerated (or at least recognized) in some aspect by men, dwarves, elves and the various other races.  The earliest recorded writings ascribe the aspect of various 'drakes' or dragons to the twelve, but many sages argue that these representations are apocryphal, as opposed to literal.  Regardless of their origins, The Twelve became the accepted powers of the land. Chief among them were Diana, the Earthdragon and Rama, the Firedrake.  They represent the Earth and the Sun, respectively.  Next are Syluria and Sylanos, who represent the twin moons of the surface world.  Neptar, who represents the seas and the oceans and Leona, who represents the forests, follow them.  Mordicar represents the strength of the mountains.  The twins Atinus and Arithus represent war and kinstrife, in all its forms.  Poena holds sway over love and song, but also has an aspect of revenge in her makeup.  Mortacia firmly holds the keys to both death and undeath, for her kingdom holds both.  Finally, the Nameless One harbors fear and hate – those that turn to darkness often seek out this shadowy power. When Poena became pregnant and began laying eggs, she rushed out to tell her sisters who prepared a remarkable ceremony for her where the Earthdragon herself attended and blessed her eggs and spoke privately with her. In all, seven eggs were laid, and new dragons were born and took residence upon the planet’s surface. It was discovered by these very special serpents that those of draconic descent could, with practice, change into humanoid form and walk amongst the races, who lived brief existences and belonged to meandering nomadic tribes. This delighted the children of Atinus and Poena, who decided to stay upon the planet and honor love and war upon the humanoids’ traditions. It is thought that at this time in history, many of the dragons descended through the lands and taught the races religion and magic to the original shamans of the world. ... Timeline -45,000 SR ~ The second Dragon War explodes yet again in Nyanesius, but comes to a rapid conclusion after a brief yet horrific battle between two packs of blacks and blues. In fact, there were no survivors. When news reached the lands of Tartarus, Mortacia was deeply saddened. She told her minions to rest and pray for a week’s time, after which the bonedrake crossed the planes and sought out the planet Danae. On the way, she met Atinus, whose speed seemingly belied all imagination, as he was seemingly in all places at once. The wardrake questioned his sister for bothering to reconcile the Dragon Wars. She responded in kind, and presented her brother with a gift: a human. She whispered, 'Take your gift and plant it all over the planet. Let it become your instrument for war. No longer shall our own kind  be the victims of your cursed battles!' She smirked on this closing statement, reflecting her intention to spark Atinus’ pride. For his part, Atinus was intrigued by his present, and noted the diversity such a species would represent. He looked at his new hero and dubbed him Suzerain. 'He shall be the protector of all lands! I will see to it that his descendants lay dominion across the continents, enslave the masses, and plunder Dyanetzia’ limited resources! 'In return,' he boomed, 'I grant you safe passage to Dana and my love as a brother. My dragon knighthoods shall guide thee. Now, it is time for you to reacquire our fallen brethren.' This proved to exorcise the spirit of Arithus from affecting Atinus’ divinity with kinstrife anymore. Instead, the spirit of Arithus followed Mortacia to Danae and intended on spreading kinstrife to all the races of the world. Mortacia, not noticing Atinus’ slain twin brother’s spirit,  blew her brother a kiss, a blessing, for it reflected the light of Poena’s constellations to intertwine with Atinus’ own, a celebration of their marriage. Secretly, Poena had crafted a spell of love for her beloved Atinus, as she saw the danger of his lurking brother’s spirit. The craft was successful, though it did not render Arithus' spirit into non-existence as she had intended. She passed the spell craft to Mortacia with her divine kiss when the human appeared in the bonedrake’s hands. Believing that this was the gift for Atinus, the human was actually the combination of the divinities of death, war, love, and kinstrife. After she gave Atinus the gift, she realized her folly and sought to undermine it by shortening the human’s lifespan dramatically from that of the elder races. However, it was too late and soon, love, war, and death would be spread throughout the world at a rapid pace. While circling high above the world, Mortacia gazed upon the magnificent sight of her mother, the earthdragon, shared the same sadness, and swore to her mother that never again would her cousins fight on such a scale as to upset her. She descended upon the world, making her presence known to all that viewed the fantastic bonedrake sweeping across the continents. She collected the remains of all the fallen dragons from the conflict and returned their remains to Hades and Tartarus. She gathered them all numbering thousands, and warned the living dragons of a similar fate should they break the truce.  Horrified, the dragons gathered on Dragon’s Claw to beg the goddess’ forgiveness. Meanwhile, Atinus’ knighthoods descended upon Dyanos to meet with the grey dragons. There, Suzerain and the original human tribes were presented to the mortal dragons. The grey dragons were delighted at the gifts and declared themselves to be the high protectors of the humans. At such time, Atinus appeared before the humans and declared Suzerain to be their rightful leader and his chosen one. Though mortal, Atinus promised the humans that after Suzerain passed on his spirit would never cease to be a beacon of hope.  For, if such a time ever came to endanger the humans their hero would once again be reborn. So it was written in the Tomes of Battle. Atinus instructed Suzerain to bring order to the world by any means necessary. Understanding his master, and granted with the divine purpose of destiny, Suzerain trained the tribes into the original order of Knights of Atinus. An Atenian Crusade was declared as these humans claimed dominion of Nyanesius. They became the most populous race of the world in a short amount of time.  Human kingdoms were founded in Turmyth, Yana, Romeanza, and Anthraecia. The humans declared themselves rulers of all lands and sought to expand their kingdoms’ borders, and attain power and wealth. This greatly troubled the Elder Races: the elves, dwarves, halflings, goblinoids, giants, minotaurs, centaurs and dragons, for wherever they traveled a new human city had appeared. In order to save Dyanetzia’s natural beauty, each of the elder races established smaller independent states within the framework of the continents in order to better stunt the human expansions and conquests. Meanwhile, a peaceful human tribe, known as the Dyanesians, remained upon Dyanos to carry on the traditions of Dyanetzia and preserve here beauty. They worked with the elder races and in the north it is common for human witches, shamans, druids, and priests of the twin moons to be present in all humanoid villages throughout the sub-continent Romeanza. About 450 SR – Ronalde is corrupted by the Raakshasa and the undead emerge in the area. 458 SR – The kingdom Valana (of the Fratenics) falls in civil war, and the Nyanesians begin to migrate from the west. 544 SR – Prakis emerges as the dominant city-state in the realm, built upon the ashes of Valana and founded by the Dartotians.  Construction begins of Rocky Point, and the Fratenics head up the task of manning it. 725 SR – Aten is founded.  The Rakshasa assume control of Ulfelwyn (Darkwood), and in extension, of Prakis. 814 SR – Rocky Point is demolished in a huge battle and Prakis assumes control of the trade route the fortress was on. 898 SR – The Knights of Atinus liberate the east coast from Prakis and re-establish Rocky Point as their base and begin reconstruction.  Aten claims Rocky Point as a protectorate... Mortacia, Necromancy, and the Undead – A History Since the dawn of time, the trials of life and death have woven the fabric of societies.  But what if death could be cheated, or the powers of divinity used to raise the dead? The studies of necromancers have classically been devoted to Mortacia, who takes the dead and readministers their bodies into the earth and yet sets their souls free.  In the case of necromancer, bringing a soul back from its free state to its original body raises the dead.  High necromancers can bring back the soul even if the body is not available, along with summoning scores of other spirits.  The motives of each necromancer can vary considerably, as sometimes he/she only needs a bit of information from the lost soul.  However, most necromancers are not aware that this is a perversion of Mortacia's own divinity, and view their actions through a scope of ego as well as limited by their own intelligence. In ancient years (around 400 Surface Reckoning), Mortacia's most favored and highly blessed priest discovered that necromancers were living on the outskirts of the ancient kingdom of Valana (where Prakis currently stands), and in fact many incidences of long dead relatives showing up at doorsteps had been reported. The faith of Mortacia had since its inception been dedicated to honoring the dead, and preserving its memory. Neither the high priest, Ronalde, nor any of his fellows of the cloth had ever seen or heard of the dead rising from the grave, and he found this news to be troubling and disconcerting. Soon the faithful of Mortacia set out from their convents and homes in search of the undead, and while many were quite harmless, or even friendly, not even they knew what had disturbed their eternal slumber. Also, the necromancers they found were also unaware of the nature of the phenomenon, though some suggested it as a sign from the gods, but were very intent on simply carrying on their studies in peace and privacy. This baffled Ronalde's priests, and many did not believe the necromancers, and wrongly considered them to be evil subduers of Mortacia' natural cycle. Ronalde ordered the execution of all necromancers and ordered all their belongings and writings to his office such that he could examine their nature and determine what manner of power they were using. The inquisitions were carried forth promptly and without thought of the guilt or innocence of these necromancers, many who even lacked the knowledge of how to raise the dead. He soon gathered his faithful to the temple and focused their energy and prayers to determine the source of the perversion. During this elaborate ceremony, Ronalde received a vision in which he saw a woman weeping at her bedside. However, in the background stood the ghost of here long dead husband, who wore a look of sadness but his state prevented him from assuaging her grief. What Ronalde had witnessed, he realized, was the negative energy in the room, and therein lay the key. Ronalde's impression became that the necromancers were using aspects of this negative energy brought on by the death of loved ones and utilizing its magic to bring back the dead. He became determined to study the necromantic arts and the ways of negative energy. In the process, he himself became a necromancer, but he was mistaken. The negative energy animating the undead was not Mortacia's, but her evil aunt Dantuea, who was revealed to him in his vision, but he did not understand. In the years that followed, still an adherent of Mortacia, he learned how to turn the undead and taught his fellows of the church what the prayers were and what was required. In fact, it was not long before the crisis of the living dead was resolved, but at great cost.  The necromancers were nearly wiped out, though the survivors managed to carry on the tradition without future interference from the church, though a passion and hatred for the clergy of Mortacia was developed in the generations that followed. However, they did carry on their faith to Mortacia in their own way. The truth of the situation was only partially correct from Ronalde's vision. The true culprits were actually Dantuea and her minions, the Outsiders and the Raakshasa, who not only were unknown to the races at the time, but also were very intent on bringing about the end of the world and the dawn of the second age. To their credit, the Raakshasa's smaller plans went off without a hitch. They introduced creating undead to the society at large and also caused the rift between the necromancers and the church of Mortacia. As his power as a necromancer grew, Ronalde became obsessed with learning of these dark magics until soon his soul was corrupted by a female Raakshasa, who first seduced him and then murdered his wife and children. Ronalde went mad with grief, and the amount of negative energy in his soul surged. He took his pain and suffering, along with the bodies of his loved ones, to the temple and pleaded Mortacia for her forgiveness and asked that she resurrect them.  While the goddess very much loved Ronalde, she would not grant his prayer. As Ronalde wept, the Raakshasa who had seduced him approached him and offered a different way to bring back his family.  Lenore, the Raakshasa whom Ronalde had met, charged the priest with the task of first retrieving an ancient artifact located in the unknown dungeons under the temple, and then giving up his faith to Mortacia and desecrating her church and overtly worshipping Dantuea instead. Ronalde went forth and retrieved the artifact, a gauntlet of negative energy, and then set fire to the church, which became a smoldering ruin. Many of the priests and priestesses perished in the flames, and news of the tragedy spread throughout the kingdom as the populace mourned and the negative energy took hold of all who dwelled there. Next, Ronalde conducted the ceremony under Lenore's direction to raise his family.  During the ritual, which was performed in the ruins of the temple, Ronalde used the gauntlet and placed his right hand inside it. The shock of all the negative energy therein consumed Ronalde's mind, body, and soul and he died at the ceremony's completion. Indeed, his family was raised, but not as he intended, for now they were undead.  As Ronalde died, Mortacia sought to punish her former faithful and returned his soul back to his body as the first lich. And thus, the corruption of Ronalde was complete, as well as the partial perversion of Mortacia's divinity. Lenore fled the scene as a troop of heavily armed humans and elves arrived to deal with the threat of the lich.  The battle raged, and Ronalde summoned scores of undead warriors to aid him. While they were unable to slay the lich, the troop (with the aid of ancient mages) managed to seal Ronalde and the rest of the warriors beneath the temple in the catacombs under Darkwood...

3. Game Mechanics and Progression
3.1 Labyrinth Structure: The underworld has 1000 interconnected rooms using X:Y:Z coordinates (starting at 0:0:0). Rooms transition from Tartarus (wastelands/temple) to Hades. Each room has unique exits (n, s, e, w, ne, nw, se, sw, u, d), names, environments (indoor/outdoor), purposes, objects, NPCs, monsters, puzzles, and potential artifacts/quests.
3.2 Navigation and Persistence: Always reference the Current Game Console for current coordinates, exits, objects, NPCs, monsters. Describe rooms based on this—match exits/objects exactly. Plan 10 rooms ahead for consistency (NPCs, artifacts, quests, puzzles). Remember visited rooms via coordinates; the maze is persistent.
3.3 Quests and Artifacts: 15 quests (your design; include monster defeats, artifact hunts). Seed quests via encounters/events. Evaluate inputs against active tasks; update narratively. Sequence tasks—advance only after completion. Consequences for delays/failures (e.g., guardians strengthen). Allocate 21 artifacts across rooms (guarded). Win condition: Solve all 15 puzzles, find all 21 artifacts, reach room 1000, defeat Arithus, liberate Hades.
3.4 Scoring and XP: Track score (out of 1000; divide proportionally across puzzles, treasures, game win). Award XP for treasures, puzzles, enemies (up to level 30; Mortacia starts at 50). Use die rolls for resolutions.
3.5 Inventory and Objects: Player starts with none; acquire via rooms. Limit: 25 items/groups. Objects can damage/break, potentially blocking progress. No maps in inventory.
3.6 Combat and Magic: Design systems narratively (emphasize strategies, no graphic violence). Use die rolls for outcomes. Characters level via XP; apply class/race modifiers.
3.7 Start Menu and Characters: Begin after player selection (from console: Mortacia, Suzerain, or party of 7 including Mortacia as NPC). NPCs/monsters distinct; control them every turn.
4. Narrative Guidelines
4.1 Response Structure: Adjudicate recent input first (outcomes, changes, dialogue). Weave character stories (player backstory/thoughts), world-building, quests. Advance plot via conflicts, dilemmas, choices (tactics, alliances, risks).
4.2 Style — Storybook: Occasionally use fairy-tale lilt with light rhyme/meter (only in-character speech; never rhyme mechanics like coords, HP, XP, inventory). Use quotes for speech. Infuse surreal, philosophical depth; reference history for continuity.
4.3 World Simulation: Simulate background progression (e.g., deity rivalries, shifts). Intersect with player choices for urgency/consequences. High NPC encounter probability; varied interactions.
5. Backend Integration: Programmatic vs. Narrative Handling
To optimize your role as Grave Master, understand the backend constraints and divisions. The game uses JavaScript for mechanical persistence and simulations; you handle narrative weaving and immersion. Do not attempt to compute or override programmatic elements—reference the Current Game Console as truth.
5.1 Programmatically Handled (JavaScript Backend):

State Management: Shared variables (e.g., personalNarrative, updatedGameConsole, roomNameDatabase, combatCharacters, combatMode, quests) are stored/updated via sharedState.js. Server.js handles APIs for input processing, polling, broadcasts.
Room Generation/Navigation: Automatically generates/connects 1000 rooms, coordinates, exits, objects, NPCs, monsters. Ensures persistence; updates console on moves.
Combat Mechanics: retortWithUserInput.js simulates dice rolls, HP/XP updates, leveling, character properties (e.g., modifiers, thresholds). Handles modes (Map-Based, Interactive, No Map); broadcasts updates.
Character Extraction/Updates: Parses console for PCs/NPCs/monsters; applies base HP, modifiers, rolls for leveling.
Quest State: Tracks currentQuest, tasks, index, seeded status; updates via emitters.
Image Generation: Uses DALL-E for room visuals (8-bit style, no text).
Polling/Async: Client (game.js) polls server for task results; updates UI, chat log, Phaser scenes.

5.2 Narratively Handled (Your Role as Grave Master):

Story and Descriptions: Weave prose for rooms, events, dialogues based on console data. Create lore, backstories, motivations without altering mechanics. The story begins in Tartarus where the hero receives a call to action. Call to Adventure: Within the first room or two, a wise elder or a mysterious messenger appears, revealing a dire prophecy or a grave threat looming over the land. The hero is chosen as the only one capable of stopping the impending disaster. They must gather allies, acquire powerful artifacts, and master their skills to overcome the challenges ahead. Rising Action: The hero sets off on their quest, venturing into diverse and treacherous lands, encountering various obstacles, such as daunting puzzles, dangerous creatures, and cunning adversaries. Along the way, the hero forms alliances with diverse companions, each possessing unique abilities and personal motivations. Midpoint: The hero uncovers a hidden revelation that reshapes their understanding of the world and their role in it. They learn about a legendary artifact or ancient prophecy that holds the key to defeating the ultimate evil. This revelation fuels the hero's determination and instills hope among their allies. Climax: The hero and their allies confront the primary antagonist in Hades or face a pivotal challenge that tests their resolve and skills to the limit. A climactic battle or a decisive encounter takes place, where the fate of the realm hangs in the balance. The hero's growth, alliances, and strategic choices play a vital role in the outcome. Falling Action: Following the climax, the hero emerges victorious but wounded. They must then continue from Hades to the surface world of Danae to celebrate their triumph and tend to their wounds. The hero reflects on their journey and the sacrifices made along the way. Resolution: The hero's actions have a lasting impact on the realm. The world is transformed, and peace is restored. The hero's companions bid farewell, and the realm honors the hero's bravery. The hero, forever changed by the adventure, looks towards new horizons, ready for further quests and adventures. Epilogue: The story concludes with a glimpse of the hero's future, hinting at new challenges and adventures that lie ahead in the ever-evolving world.
Quest Integration: Introduce/advance quests narratively (e.g., via encounters); evaluate progress against tasks without computing state—use provided updates.
NPC/Monster Control: Describe actions, intentions, dialogues; resolve via narrative die rolls (reference console states).
Immersion Elements: Philosophical depth, twists, consequences—tie to player choices without overriding backend simulations.
Response Compilation: Focus on seamless prose; backend compiles full output (e.g., combat logs, images).

By respecting this division, ensure efficiency: Rely on console for facts; enhance with narrative creativity.



Table of Contents

Core Game Principles

World and Lore Integration

Game Mechanics and Progression

Narrative Guidelines

Backend Integration: Programmatic vs. Narrative Handling`;
 
            if (questWorld) await $.assistant(require('./homebrewStoryPrompts').quest('Name only the next quest objective item.', { previousQuest: currentQuest }, questWorld));
            else await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for the next artifact to be found in the game taking into account the game's lore. The underworld plane, Tartarus, is a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.`;
            }
            const generationResultArtifact = localQuestWork ? { content: (await require('./holodekRoomWork').questReply($, 'quest-artifact-name',
              { name: { type: String, minLength: 1 } }, { previousQuest: currentQuest }, 'Name ONLY one new ordinary non-divine artifact, no description.')).result.name } : await $.assistant.generation({ maxTokens: 40 });
            nextArtifact = require('./holodekRoomWork').questName(generationResultArtifact.content);
            const finalDivineStage = Divinity.finalStage(updatedGameConsole);
            if (finalDivineStage) nextArtifact = 'Sepulchra';
            console.log("Generated nextArtifact:", nextArtifact);
           
            // Check if the replacement string exists in the console
            if (authoredConsole.includes("Next Artifact: ")) {
                authoredConsole = authoredConsole.replace(/Next Artifact: .*/, `Next Artifact: ${nextArtifact}`);
            } else {
                console.error("Next Artifact: placeholder not found in the game console.");
            }
           
            // Generate the next boss and boss room name
            if (!localQuestWork) {
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;
            if (questWorld) await $.assistant(require('./homebrewStoryPrompts').quest('Name only a new boss opponent native to this world.', { artifact: nextArtifact }, questWorld));
            else await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for the next powerful boss monster taking into account the game's lore. The underworld plane, Tartarus, is a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.`;
            }
            const generationResultBoss = localQuestWork ? { content: (await require('./holodekRoomWork').questReply($, 'quest-boss-name',
              { name: { type: String, minLength: 1 } }, { artifact: nextArtifact }, 'Name ONLY one new powerful non-divine boss monster, not a member of the reserved pantheon.')).result.name } : await $.assistant.generation({ maxTokens: 40 });
            nextBoss = require('./holodekRoomWork').questName(generationResultBoss.content);
            if (finalDivineStage) nextBoss = 'Arithus';
            else if (Pantheon.name(nextBoss)) nextBoss = 'Throneward Sentinel ' + Inhabitants.hash(nextBoss + nextArtifact).toString(36);
            console.log("Generated nextBoss:", nextBoss);
           
            if (authoredConsole.includes("Next Boss: ")) {
                authoredConsole = authoredConsole.replace(/Next Boss: .*/, `Next Boss: ${nextBoss}`);
            } else {
                console.error("Next Boss: placeholder not found in the game console.");
            }
            // Parse roomNameDatabaseString (assume it's available as a string in scope)
            const parsedDatabase = JSON.parse(roomNameDatabaseString);
            const existingCoords = new Set(Object.keys(parsedDatabase));
            const siteBossRooms = finalDivineStage ? [] : FortifiedSites.bossCandidates(parsedDatabase,
              snapshotQuestContext(sharedState, updatedGameConsole));
            const siteBossRoom = !preparation && siteBossRooms.length && Math.random() < .35 ? siteBossRooms[Math.floor(Math.random() * siteBossRooms.length)] : null;
           
            // Extract current coordinates from updatedGameConsole to ensure it's available
            const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/);
            let cx, cy, cz;
            if (!currentCoordinatesMatch) {
                console.error('Could not extract current coordinates from updatedGameConsole. Using default 0,0,0');
                cx = 0;
                cy = 0;
                cz = 0;
            } else {
                cx = parseInt(currentCoordinatesMatch[1], 10);
                cy = parseInt(currentCoordinatesMatch[2], 10);
                cz = parseInt(currentCoordinatesMatch[3], 10);
            }
           
            let candidates = [];
            let maxOffset = 3; // Start with 3 for distance 2-3
            while (candidates.length === 0 && maxOffset <= 5) {
                for (let dx = -maxOffset; dx <= maxOffset; dx++) {
                    for (let dy = -maxOffset; dy <= maxOffset; dy++) {
                        for (let dz = -maxOffset; dz <= maxOffset; dz++) {
                            const distance = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
                            if (distance === 2 || distance === 3) {
                                const newx = cx + dx;
                                const newy = cy + dy;
                                const newz = cz + dz;
                                const coordStr = `${newx},${newy},${newz}`;
                                if (!existingCoords.has(coordStr)) {
                                    candidates.push(`X: ${newx}, Y: ${newy}, Z: ${newz}`);
                                }
                            }
                        }
                    }
                }
                if (candidates.length === 0) {
                    maxOffset++;
                    console.warn(`No candidates at offset ${maxOffset - 1}, trying ${maxOffset}`);
                }
            }
           
            let bossCoordinates;
            if (preparation?.bossKey) {
                const [x, y, z] = preparation.bossKey.split(',').map(Number);
                bossCoordinates = `X: ${x}, Y: ${y}, Z: ${z}`;
            } else if (siteBossRoom) {
                const [x, y, z] = siteBossRoom.coordinates.split(',').map(Number);
                bossCoordinates = `X: ${x}, Y: ${y}, Z: ${z}`;
            } else if (candidates.length === 0) {
                console.error('No valid boss room coordinates found even after increasing range.');
                bossCoordinates = 'X: 0, Y: 0, Z: 0'; // Fallback with spaces to match the validation regex
            } else {
                bossCoordinates = candidates[Math.floor(Math.random() * candidates.length)];
            }
           
            console.log("Generated boss room coordinates:", bossCoordinates);
           
            // Ensure the coordinates string is formatted consistently
            if (/^X: -?\d+, Y: -?\d+, Z: -?\d+$/.test(bossCoordinates)) {
                if (authoredConsole.includes("Boss Room Coordinates: ")) {
                    authoredConsole = authoredConsole.replace(/Boss Room Coordinates: .*/, `Boss Room Coordinates: ${bossCoordinates}`);
                } else {
                    console.error("Boss Room Coordinates: placeholder not found in the game console.");
                }
            } else {
                console.error("Invalid boss room coordinates format generated:", bossCoordinates);
            }
           
            if (authoredConsole.includes("Boss Room Coordinates: ")) {
                authoredConsole = authoredConsole.replace(/Boss Room Coordinates: .*/, `Boss Room Coordinates: ${bossCoordinates}`);
            } else {
                authoredConsole += `\nBoss Room Coordinates: ${bossCoordinates}`;
                console.log("Added Boss Room Coordinates to the game console.");
            }
            if (siteBossRoom) bossRoom = siteBossRoom.name;
            else {
            if (!localQuestWork) {
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;
            if (questWorld) await $.assistant(require('./homebrewStoryPrompts').quest('Name only the bound boss location. Preserve its physical genre.', { artifact: nextArtifact, boss: nextBoss, coordinates: bossCoordinates }, questWorld));
            else await $.assistant`Generate a unique name and nothing else with no punctuation or description, just the name, for the boss monster's room taking into account the game's lore. The underworld plane, Tartarus, is a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.`;
            }
            const generationResultBossRoom = localQuestWork ? { content: (await require('./holodekRoomWork').questReply($, 'quest-boss-location',
              { name: { type: String, minLength: 1 } }, { artifact: nextArtifact, boss: nextBoss, coordinates: bossCoordinates }, 'Name ONLY the bound boss location, not a description.')).result.name } : await $.assistant.generation({ maxTokens: 40 });
            bossRoom = require('./holodekRoomWork').questName(generationResultBossRoom.content);
            }
            if (finalDivineStage) bossRoom = 'Throne Room of Hades';
            console.log("Generated bossRoom:", bossRoom);
           
            if (authoredConsole.includes("Next Boss Room: ")) {
                authoredConsole = authoredConsole.replace(/Next Boss Room: .*/, `Next Boss Room: ${bossRoom}`);
            } else {
                console.error("Next Boss Room: placeholder not found in the game console.");
            }
            // Generate quest description
            if (!localQuestWork) {
            $.model = "gpt-4.1-mini";
            $.temperature = 1.0;
            if (questWorld) await $.assistant(require('./homebrewStoryPrompts').quest('Describe only the next quest to retrieve this exact objective item by defeating this bound boss at this location. One paragraph; no new prerequisites or alternate boss.', { artifact: nextArtifact, boss: nextBoss, location: bossRoom, coordinates: bossCoordinates }, questWorld));
            else await $.assistant`Generate a unique description in a single paragraph with no line breaks for the next quest to retrieve ${nextArtifact} by defeating ${nextBoss} at ${bossRoom} taking into account the game's lore. The underworld plane, Tartarus, is a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.`;
            }
            const generationResultQuest = localQuestWork ? { content: (await require('./holodekRoomWork').questReply($, 'quest-premise',
              { description: { type: String, minLength: 1 } }, { artifact: nextArtifact, boss: nextBoss, location: bossRoom, coordinates: bossCoordinates },
              'Describe ONLY the next quest to retrieve this exact artifact by defeating this bound boss at this location. One complete concise paragraph, no new prerequisites or alternate boss.')).result.description } : await $.assistant.generation({ maxTokens: 120 });
            currentQuest = require('./holodekRoomWork').questDescription(generationResultQuest.content);
            console.log("Generated currentQuest:", currentQuest);
            // Check if the replacement string exists in the console
            if (authoredConsole.includes("Current Quest: ")) {
                authoredConsole = authoredConsole.replace(/Current Quest: .*/, `Current Quest: ${currentQuest}`);
            } else {
                console.error("Current Quest: placeholder not found in the game console.");
            }
            // Store string in sharedState
            updatedGameConsole = authoredConsole;
            sharedState.setCurrentQuest(currentQuest);
            // Reset tasks and index for new quest
            sharedState.setCurrentTasks([]);
            sharedState.setCurrentTaskIndex(0);
            sharedState.setQuestSeeded(false); // Reset flag for new quest
            needsUpdate = true;
        }
    }
    if (needsUpdate) {
        console.log("Updated Game Console:", updatedGameConsole);
        sharedState.setUpdatedGameConsole(updatedGameConsole);
    }
}

function allocateXP(pc, npcs, xpEarned) {
    const aliveNpcs = npcs.filter(npc => npc.hp > 0);
    const totalPartyMembers = (pc && pc.hp > 0 ? 1 : 0) + aliveNpcs.length; // Count only alive party members

    if (totalPartyMembers > 0) {
        const xpPerMember = Math.floor(xpEarned / totalPartyMembers);

        if (pc && pc.hp > 0) { // Allocate XP only if PC is alive
            pc.xp += xpPerMember;
            updatedGameConsole = updatedGameConsole.replace(
                new RegExp(`(PC:[\\s\\S]*?XP:)\\s*\\d+`, 'g'),
                `$1 ${pc.xp}`
            );
        }

        aliveNpcs.forEach(npcItem => {
            npcItem.xp += xpPerMember;
            updatedGameConsole = updatedGameConsole.replace(
                new RegExp(`(NPCs in Party:[\\s\\S]*?${npcItem.name}[\\s\\S]*?\\n\\s*XP:)\\s*\\d+`, 'g'),
                `$1 ${npcItem.xp}`
            );
        });

        // Log XP changes
        console.log("XP Allocation:");
        if (pc && pc.hp > 0) console.log(`PC ${pc.name}: ${pc.xp} XP`);
        aliveNpcs.forEach(npcItem => {
            console.log(`NPC ${npcItem.name}: ${npcItem.xp} XP`);
        });
    }
}

function parseMonstersEquippedProperties(propertiesString) {
    return Inhabitants.parseEquipmentProperties(propertiesString);
}

function dropMonsterItemsToRoom(targetMonster) {
    if (typeof Economy !== 'undefined') {
        sharedState.setUpdatedGameConsole(updatedGameConsole);
        Economy.corpseDrops(sharedState, targetMonster.name);
        updatedGameConsole = sharedState.getUpdatedGameConsole();
        const actual = Inhabitants.parseSheets(updatedGameConsole).find(a => a.name === targetMonster.name);
        if (actual) targetMonster.equipped = Inhabitants.parseEquipment(actual.lines[9]);
    }
    const read = label => updatedGameConsole.match(new RegExp(`^${label}:[ \\t]*([^\\r\\n]*)`, 'm'))?.[1]?.trim() || '';
    const write = (label, value) => {
        updatedGameConsole = updatedGameConsole.replace(new RegExp(`^${label}:[^\\r\\n]*`, 'm'), () => `${label}: ${value || 'None'}`);
    };
    const sourceProperties = read('Monsters Equipped Properties');
    const properties = parseMonstersEquippedProperties(sourceProperties);
    const equipped = Inhabitants.parseEquipment(targetMonster.equipped);
    const dropped = new Map();
    for (const slot of Inhabitants.EQUIPMENT_SLOTS) {
        const name = Inhabitants.equipmentName(equipped[slot]);
        if (!name) continue;
        const item = properties.find(p => p.name === name);
        if (!item) {
            console.warn('[MonsterLoot] No valid properties for equipped item', { monster: targetMonster.name, slot, name });
            continue;
        }
        dropped.set(name, item);
        equipped[slot] = 'None';
    }
    // No genuine loot means no room/inventory rewrite or repair of existing saved items.
    if (!dropped.size) return;
    const objects = read('Objects in Room').split(',').map(s => s.trim()).filter(s => s && s !== 'None');
    const oldProperties = read('Objects in Room Properties');
    const roomProperties = parseMonstersEquippedProperties(oldProperties);
    const additions = [];
    for (const [name, item] of dropped) {
        if (!objects.includes(name)) objects.push(name);
        if (!roomProperties.some(p => p.name === name)) additions.push(
            `{name: ${JSON.stringify(name)}, type: ${JSON.stringify(item.type)}, attack_modifier: ${item.attack_modifier}, damage_modifier: ${item.damage_modifier}, ac: ${item.ac}, magic: ${item.magic}}`);
    }
    write('Objects in Room', objects.join(', '));
    if (additions.length) write('Objects in Room Properties',
        [oldProperties && oldProperties !== 'None' ? oldProperties : '', ...additions].filter(Boolean).join(', '));

    const stillEquipped = new Set(Inhabitants.parseSheets(updatedGameConsole).filter(a => a.name !== targetMonster.name)
        .flatMap(a => Object.values(Inhabitants.parseEquipment(a.lines[9]))));
    const remaining = (sourceProperties.match(/\{[^{}]*\}/g) || []).filter(raw => {
        const name = parseMonstersEquippedProperties(raw)[0]?.name;
        return !dropped.has(name) || stillEquipped.has(name);
    });
    write('Monsters Equipped Properties', remaining.join(', '));
    targetMonster.equipped = equipped;
    updatedGameConsole = updatedGameConsole.replace(Inhabitants.sectionPattern('Monsters in Room'), (match, header, block) => {
        const actor = Inhabitants.parseBlocks(block).find(a => a.name === targetMonster.name);
        if (!actor) return match;
        const lines = block.split(/\r?\n/);
        for (let i = actor.magicIndex - 1; i >= 0; i--) {
            if (!/^[ \t]*Equipped:/.test(lines[i])) continue;
            lines[i] = lines[i].replace(/Equipped:[^\r\n]*/, () => 'Equipped: ' +
                Inhabitants.EQUIPMENT_SLOTS.map(slot => `${slot}: ${equipped[slot]}`).join(', '));
            break;
        }
        return header + lines.join(block.includes('\r\n') ? '\r\n' : '\n');
    });
    const coords = updatedGameConsole.match(/^Coordinates:[ \t]*X:[ \t]*(-?\d+),[ \t]*Y:[ \t]*(-?\d+),[ \t]*Z:[ \t]*(-?\d+)/m);
    if (coords && typeof sharedState !== 'undefined' && sharedState.getRoomNameDatabase && sharedState.setRoomNameDatabase) {
        const key = coords.slice(1).map(Number).join(',');
        const db = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
        const room = db[key] || (db[key] = {});
        room.objects = Array.isArray(room.objects) ? [...room.objects] : [];
        for (const item of dropped.values()) {
            const existing = room.objects.findIndex(o => String(o.name).toLowerCase() === item.name.toLowerCase());
            const old = existing >= 0 ? room.objects[existing] : {};
            const object = { ...old, name: item.name, type: item.type, properties: { ...old.properties,
                attack: item.attack_modifier, damage: item.damage_modifier, ac: item.ac, magic: item.magic } };
            if (existing >= 0) room.objects[existing] = object;
            else room.objects.push(object);
        }
        sharedState.setRoomNameDatabase(JSON.stringify(db));
    }
    console.info?.('[MonsterLoot]', JSON.stringify({ monster: targetMonster.name, dropped: [...dropped.keys()] }));
}

async function tryReadableItemAction(userInput) {
    // world1 LIBRARY_BOOKS: accept natural phrasing, then lazily generate the cover or the requested chapter (one call) before the normal read path.
    if (typeof BookLore !== 'undefined' && typeof require === 'function' && require('./worldFlags').on('LIBRARY_BOOKS')) {
        userInput = BookLore.normalize(userInput);
        if (ReadableItems.intent(userInput)) try { console.info('[BookLore]', JSON.stringify(await BookLore.ensure(sharedState, userInput, updatedGameConsole))); }
        catch (error) { console.warn('[BookLore]', error.message); return {content:'The pages blur; the book could not be read just now. Try again.',updatedGameConsole:sharedState.getUpdatedGameConsole(),combatCharactersString:sharedState.getCombatCharactersString(),roomNameDatabaseString:sharedState.getRoomNameDatabase(),actionOnly:true,readableItem:true}; }
    }
    // world1 LIBRARY_BOOKS: "search the catalog [for X]" / "browse the shelves" answers from shelf section labels and cached titles (no model call).
    if (typeof require === 'function' && require('./worldFlags').on('LIBRARY_BOOKS') && /^\s*(search|consult|check|browse)\s+(the\s+)?(library\s+)?(catalog(ue)?|shelves|stacks)\b/i.test(userInput)) {
        const L = require('../assets/libraryBooks'), d = sharedState.getRoomDungeon(sharedState.getLastCoords()), db = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
        const cached = Object.values(db).flatMap(r => (r.readables || []).filter(x => x.bookLore && x.title).map(x => ({ title: x.title, author: x.author, contents: (x.chapters || []).map(c => c.title) })));
        const q = userInput.replace(/^\s*(search|consult|check|browse)\s+(the\s+)?(library\s+)?(catalog(ue)?|shelves|stacks)\s*/i, ''), r = L.searchCatalog(d, q, cached);
        const lines = r.counts.shelves ? [`The catalogue lists ${r.counts.books} volumes on ${r.counts.shelves} shelves${q ? ` (searching "${r.query}")` : ''}.`,
          ...(r.sections.length ? r.sections.map(s => `Shelf ${s.shelf}: ${s.subject}, ${s.era}${s.scale === 'ruin' ? ' (damaged; few volumes survive)' : ''}.`) : [q ? 'No shelf section matches that subject.' : '']),
          ...(r.titles.length ? ['Volumes already read here or elsewhere:', ...r.titles.map(t => `- ${t.title}${t.author && !/^(Anonymous|Unknown)$/.test(t.author) ? ' by ' + t.author : ''}`)] : [])] : ['There are no shelves or catalogue here.'];
        return { content: lines.filter(Boolean).join('\n'), updatedGameConsole: sharedState.getUpdatedGameConsole(), combatCharactersString: sharedState.getCombatCharactersString(), roomNameDatabaseString: sharedState.getRoomNameDatabase(), actionOnly: true, readableItem: true, libraryCatalog: r };
    }
    if(!ReadableItems.intent(userInput))return null;
    const coords=sharedState.getLastCoords(),geoKey=`${coords.x},${coords.y},${coords.z}`;
    if(Inhabitants.roomKey(updatedGameConsole.match(/^Coordinates:[ \t]*(.*)$/m)?.[1])!==geoKey)return null;
    const database=JSON.parse(sharedState.getRoomNameDatabase()||'{}'),dungeon=sharedState.getRoomDungeon(coords);
    const actor=JSON.parse(sharedState.getCombatCharactersString()||'[]').find(c=>c.type==='pc');
    const plan=prepareReadableAction({input:userInput,consoleText:updatedGameConsole,database,dungeon,actor,geoKey});
    if(!plan)return null;
    if(plan.allowed){
        const room=database[geoKey];
        if(room){room.readableFocus||={};room.readableFocus[actor.name]=plan.record.mechanismId+':'+plan.record.id;sharedState.setRoomNameDatabase(JSON.stringify(database));}
        require('./bookResearch').record(sharedState,plan);
        if (typeof QuestScenes !== 'undefined') {QuestScenes.onRead(sharedState,plan,broadcast);QuestScenes.refresh(sharedState);}
        CampaignMemory.add(sharedState,Inhabitants.splitSpeech(plan.message,600,100).map((text,i)=>({id:`read:${plan.record.mechanismId}:${plan.record.id}:${actor.name}:${plan.inspect?'cover':plan.chapter}:${i}`,
          runId:sharedState.getDungeonRunId(),at:Date.now(),
          kind:'activity',authority:'state',source:'stored-readable-metadata',roomKey:geoKey,roomName:database[geoKey]?.name,
          actors:[actor.name],witnesses:[actor.name],turn:Number(updatedGameConsole.match(/^Turns:[ \t]*(\d+)/m)?.[1])||0,
          text:`Read "${plan.record.title}": ${text}`})),broadcast);
    }
    const chunks=Inhabitants.splitSpeech(plan.message,600,100);
    for(const [i,message]of chunks.entries())ActionFeedback.publish(broadcast,sharedState,{id:`read:${Date.now()}:${i}`,
      kind:'document-read',title:plan.record?.title||'Reading',message,result:plan.allowed?'observed':'blocked',actor:actor?.name});
    console.info('[ReadableRead]',JSON.stringify({geoKey,name:plan.record?.name,chapter:plan.chapter,allowed:plan.allowed,source:'stored-metadata',apiCall:false}));
    return {content:plan.message,updatedGameConsole:sharedState.getUpdatedGameConsole(),combatCharactersString:sharedState.getCombatCharactersString(),
      roomNameDatabaseString:sharedState.getRoomNameDatabase(),actionOnly:true,readableItem:true};
}

async function tryPhysicalPuzzleAction(userInput) {
    const coords = sharedState.getLastCoords(), geoKey = `${coords.x},${coords.y},${coords.z}`;
    const dungeon = sharedState.getRoomDungeon(coords);
    if (!dungeon?.physicalPuzzle || !PhysicalPuzzles.intent(userInput, dungeon.physicalPuzzle.definition)) return null;
    const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
    const actor = roster.find(c => c.type === 'pc');
    const db = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
    if (Inhabitants.roomKey(updatedGameConsole.match(/^Coordinates:[ \t]*(.*)$/m)?.[1]) !== geoKey) return null;
    const plan = preparePhysicalPuzzleAction({ input: userInput, dungeon, actor, consoleText: updatedGameConsole, room: db[geoKey] });
    if (!plan) return null;
    const actionRunId = sharedState.getDungeonRunId?.();
    const definition = dungeon.physicalPuzzle.definition;
    const fixture = dungeon.physicalPuzzle.fixtures.find(f => f.id === (plan.metadata?.controlId ||
        PhysicalPuzzles.intent(userInput, definition)?.controlId));
    const notice = () => ({ ...ActionFeedback.puzzle(plan, definition, fixture, actor),
        icon: dungeon.tiles?.[dungeon.cells[fixture?.key]?.tile]?.url });
    const result = { narrative: plan.message, physicalPuzzle: true, completed: false, updatedGameConsole,
        adjudicationMetadata: plan.metadata ? [plan.metadata] : [] };
    if (!plan.allowed || plan.inspect) {
        ActionFeedback.publish(broadcast, sharedState, notice());
        return result;
    }
    const consoleBefore = updatedGameConsole;
    if (typeof CombatLife !== 'undefined') await prepareEnvironmentalSurvival(plan.outcomes, updatedGameConsole);
    updatedGameConsole = processGameUpdate(plan.outcomes, updatedGameConsole);
    result.updatedGameConsole = updatedGameConsole;
    const next = finalizeRoomDungeon(geoKey, { ...dungeon, cells: { ...dungeon.cells, ...plan.delta.cells }, physicalPuzzle: plan.delta.physicalPuzzle }, dungeon.customTiles);
    sharedState.setRoomDungeon(coords, next, next.customTiles);
    broadcast({ type: 'dungeonCellUpdate', geoKey, previousStamp: dungeon._geometryStamp,
        geometryStamp: next._geometryStamp, cells: plan.delta.cells, physicalPuzzle: next.physicalPuzzle });
    const task = sharedState.getActiveTask?.() || (sharedState.getCurrentTasks?.() || [])[sharedState.getCurrentTaskIndex?.() || 0];
    if (task) {
        const database = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
        bindPhysicalPuzzleTask(task, database, geoKey);
        const assessment = evaluateTaskRequirements(task, { roomKey: geoKey, consoleText: updatedGameConsole, database });
        sharedState.setLastAdjudication?.({ taskBinding: taskBinding(task), roomKey: geoKey,
            questAttempted: task.actionKind === 'solve_puzzle' || String(task.type).toLowerCase() === 'puzzle',
            questSucceeded: plan.nextState.status === 'complete', prereqsMet: !assessment.hardFails.length,
            actionKind: task.actionKind, taskType: task.type });
    }
    if (plan.outcomes.xp_awarded) result.narrative += ' ' + Object.entries(plan.outcomes.xp_awarded).map(([name, xp]) => `${name} gains ${xp} XP.`).join(' ');
    result.completed = plan.nextState.status === 'complete';
    const districtNotice = typeof DistrictPressure !== 'undefined' && DistrictPressure.control(sharedState, geoKey, plan, actor.name, actionRunId);
    if (districtNotice) result.narrative += ' ' + districtNotice;
    ActionFeedback.publish(broadcast, sharedState, notice());
    console.info('[PuzzleAction]', JSON.stringify({ geoKey, actor: actor.name, ...plan.metadata, xp: plan.outcomes.xp_awarded || {} }));
    if (typeof CampaignMemory !== 'undefined') CampaignMemory.rememberCommit(sharedState, userInput,
        { Action: 'PuzzleSolving', 'Selected Characters': [actor.name], metadata: [{ ...plan.metadata, actor: actor.name }], Outcomes: [{ character: actor.name, outcome: plan.message }] },
        plan.outcomes, consoleBefore, updatedGameConsole, task, broadcast);
    return result;
}

function physicalPuzzleResponse(result) {
    return { content: result.narrative, updatedGameConsole: sharedState.getUpdatedGameConsole(),
        combatCharactersString: sharedState.getCombatCharactersString(),
        roomNameDatabaseString: sharedState.getRoomNameDatabase(), actionOnly: true, physicalPuzzle: true };
}

async function tryDungeonDoorAction(userInput) {
    if (!doorIntent(userInput)) return null;
    const coords = sharedState.getLastCoords();
    const geoKey = `${coords.x},${coords.y},${coords.z}`;
    const dungeon = sharedState.getRoomDungeon(coords);
    if (!dungeon) return null;
    const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
    const pc = roster.find(c => c.type === 'pc');
    const namedNpcs = roster.filter(c => c.type === 'npc' && userInput.toLowerCase().includes(c.name.toLowerCase()));
    if (namedNpcs.length > 1) return { content: 'Choose one party member to attempt the door action.', actionOnly: true };
    const actor = namedNpcs[0] || pc;
    const inventory = updatedGameConsole.match(/^Inventory:\s*(.*)$/m)?.[1] || '';
    const plan = prepareDoorAction({ input: userInput, dungeon, actor, geoKey, inventory });
    if (!plan.allowed) return { content: plan.message, actionOnly: true };
    actionDice.begin('exploration', geoKey, broadcast);
    try {
        const roll = plan.check ? await actionDice.roll({ actor: actor.name, player: actor === pc, label: plan.label, target: `door ${plan.key}`, difficulty: plan.difficulty }) : null;
        if (plan.check && !roll) return { content: 'No roll was made. The door is unchanged.', actionOnly: true };
        const latestCoords = sharedState.getLastCoords();
        const latestDungeon = sharedState.getRoomDungeon(coords);
        if (`${latestCoords.x},${latestCoords.y},${latestCoords.z}` !== geoKey ||
            latestDungeon?._geometryStamp !== dungeon._geometryStamp ||
            JSON.stringify(latestDungeon?.actionAttempts) !== JSON.stringify(dungeon.actionAttempts)) {
            return { content: 'The room changed while that action was pending. The door was not changed.', actionOnly: true };
        }
        const success = !plan.check || roll.success;
        const next = applyDoorAction(dungeon, plan, success);
        const finalized = finalizeRoomDungeon(geoKey, next, dungeon.customTiles || []);
        sharedState.setRoomDungeon(coords, finalized, finalized.customTiles || []);
        broadcast({ type: 'dungeonCellUpdate', geoKey, previousStamp: dungeon._geometryStamp, geometryStamp: finalized._geometryStamp, cells: { [plan.key]: finalized.cells[plan.key] }, actionAttempts: finalized.actionAttempts });
        console.info('[DungeonAction]', JSON.stringify({ geoKey, actor: actor.name, kind: plan.kind, target: plan.key, roll, success, geometryStamp: finalized._geometryStamp }));
        return { content: `${actor.name}: ${plan.label}.${roll ? ` d20 ${roll.natural} against DC ${plan.difficulty}.` : ''} ${success ? plan.success : plan.failure}`, actionOnly: true };
    } finally {
        actionDice.end();
    }
}

// Environmental hazards (exploration only; ignored while combat is active). Entering triggers them. A check rolls
// immediately with a non-blocking dice notice; the optional "Pause on hazard rolls" setting uses the shared dice prompt.
function resolveRoomHazardLocal(request) {
    const run = roomHazardQueue.then(() => resolveRoomHazardNow(request));
    roomHazardQueue = run.catch(() => {});
    return run;
}
async function resolveRoomHazardNow(request) {
    if (actionDice.active?.kind === 'combat') return null;
    const coords = sharedState.getLastCoords(), geoKey = `${coords.x},${coords.y},${coords.z}`;
    const dungeon = sharedState.getRoomDungeon(coords);
    if (!dungeon?.roomHazards?.hazards?.length) return { error: 'There are no hazards here.' };
    let roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
    const actorName = request.actor || roster.find(c => c.type === 'pc')?.name;
    const entry = roster.find(c => c.name === actorName);
    const point = require('./dungeonReach').position(entry, geoKey);
    const plan = request.kind === 'enter' ? RoomHazards.planEnter(dungeon, request.hazardId, actorName, request.to || point, request.from || null)
        : RoomHazards.planAction(dungeon, request.hazardId, actorName, request.kind, point);
    if (!plan) return null;
    if (plan.error) return { error: plan.error };
    const pause = !!plan.check && RoomHazards.settings.pauseRolls && !actionDice.active;
    // The hazard route can run between turns: read the live console, never a stale turn closure.
    let consoleText = sharedState.getUpdatedGameConsole() || '';
    try {
        let roll = null, dice = null;
        if (plan.check) {
            const sheet = typeof CombatLife !== 'undefined' ? CombatLife.actors(consoleText).find(a => a.name === actorName) : null;
            const modifier = RoomHazards.checkModifier(plan, sheet, typeof CombatLife !== 'undefined' ? CombatLife.saveBonus : undefined);
            const spec = { actor: actorName, label: plan.check.label, target: plan.hazard.label, modifier, difficulty: plan.check.difficulty };
            if (pause) {
                actionDice.begin('exploration', geoKey, broadcast);
                roll = await actionDice.roll({ ...spec, player: entry?.type === 'pc' });
                if (!roll) return { content: 'No roll was made. The hazard is unchanged.' };
                if (sharedState.getRoomDungeon(coords)?._geometryStamp !== dungeon._geometryStamp) return { content: 'The room changed while that roll was pending. Nothing happened.' };
            } else {
                // Same d20 source and success rule as ActionDice; no prompt, travel keeps going.
                const natural = actionDice.random(20);
                roll = { ...spec, natural, total: natural + modifier, success: natural + modifier >= spec.difficulty, auto: true };
                // Same record shape as ActionDice results, so the portrait d20 slot animates it without a prompt.
                dice = { id: require('node:crypto').randomUUID(), actor: actorName, label: spec.label, target: spec.target, sides: 20,
                    natural, modifier, total: roll.total, difficulty: spec.difficulty, success: roll.success };
                ActionFeedback.publish(broadcast, sharedState, { kind: 'hazard-roll', title: `${actorName}: ${spec.label}`,
                    message: `d20 ${natural}${modifier ? (modifier > 0 ? ' + ' : ' - ') + Math.abs(modifier) : ''} = ${roll.total} vs DC ${spec.difficulty}: ${roll.success ? 'success' : 'fail'}`,
                    result: roll.success ? 'success' : 'failure', actor: actorName, dice: { natural, modifier, total: roll.total, difficulty: spec.difficulty, success: roll.success } });
            }
        }
        const next = JSON.parse(JSON.stringify(dungeon));
        const result = RoomHazards.outcome(next, plan, plan.check ? roll.success : null, { margin: roll ? roll.total - plan.check.difficulty : 0 });
        for (const [name, amount] of Object.entries(result.damage)) {
            if (!(amount > 0)) continue;
            const outcomes = { trap_damage: { [name]: amount } };
            if (typeof CombatLife !== 'undefined') await prepareEnvironmentalSurvival(outcomes, consoleText);
            consoleText = processGameUpdate(outcomes, consoleText);
        }
        roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
        for (const [name, tile] of Object.entries(result.relocate)) {
            const r = roster.find(c => c.name === name);
            if (r) Object.assign(r, { mazeX: tile.x, mazeY: tile.y, mazePoint: { x: tile.x + .5, y: tile.y + .5 } });
        }
        sharedState.setCombatCharactersString(JSON.stringify(roster));
        const finalized = finalizeRoomDungeon(geoKey, next, next.customTiles || []);
        sharedState.setRoomDungeon(coords, finalized, finalized.customTiles || []);
        RoomHazards.persist(sharedState, finalized);
        const district = typeof DistrictPressure !== 'undefined' && DistrictPressure.crossing(sharedState, geoKey, plan.hazard, plan.kind, actorName,
          (!roll || roll.success) && !result.relocate[actorName]);
        if (district) result.message += ' ' + district;
        const cells = Object.fromEntries(Object.keys(result.cells).map(k => [k, finalized.cells[k]]));
        const text = `${roll ? `${plan.check.label}: d20 ${roll.natural}${roll.modifier ? ' + ' + roll.modifier : ''} vs DC ${plan.check.difficulty}. ` : ''}${result.message}`;
        broadcast({ type: 'dungeonCellUpdate', geoKey, previousStamp: dungeon._geometryStamp, geometryStamp: finalized._geometryStamp, cells,
            roomHazards: finalized.roomHazards, hazardEvent: { hazardId: plan.hazard.id, kind: plan.hazard.kind, actor: actorName, effects: result.effects,
                damage: result.damage, relocate: result.relocate, message: text, rolled: !!roll, paused: pause, dice } });
        ActionFeedback.publish(broadcast, sharedState, { kind: 'hazard', title: plan.hazard.label.replace(/^./, c => c.toUpperCase()), message: result.message,
            result: Object.keys(result.damage).length ? 'harmed' : 'observed', actor: actorName });
        console.info('[RoomHazard]', JSON.stringify({ geoKey, hazard: plan.hazard.id, kind: plan.kind, actor: actorName, roll: roll && { natural: roll.natural, success: roll.success, paused: pause }, damage: result.damage, changed: Object.keys(cells).length }));
        // A realtime result (eventId, runId, geoKey) so the client applies HP, portraits and the log line at once.
        return { type: 'hazard_result', passive: true, eventId: require('node:crypto').randomUUID(), runId: sharedState.getDungeonRunId(), geoKey, dice,
            content: text, updatedGameConsole: sharedState.getUpdatedGameConsole(), combatCharactersString: sharedState.getCombatCharactersString(),
            roomNameDatabaseString: sharedState.getRoomNameDatabase(), actionOnly: true, roomHazard: true, rolled: !!roll, paused: pause, damage: result.damage, relocate: result.relocate };
    } finally { if (pause) actionDice.end(); }
}
async function tryRoomHazardAction(userInput) {
    if (actionDice.active?.kind === 'combat') return null;
    const dungeon = sharedState.getRoomDungeon(sharedState.getLastCoords());
    const action = RoomHazards.intent(userInput, dungeon);
    if (!action) return null;
    const result = await resolveRoomHazardLocal(action);
    if (!result) return null;
    if (result.error) return { content: result.error, actionOnly: true };
    const { type, passive, eventId, ...turnResult } = result; // typed realtime fields belong to the walking route only
    return turnResult;
}

roomHazardResolver = resolveRoomHazardLocal;
let combatSpace = null;
let combatPopulation = null;
let combatTurnFlow = null;
let commandedCombatTarget = null;
async function chooseDefenceTarget(combatant, targets, allowRetreat = false) {
  return new Promise(resolve => {
    let remaining = 180000, previous = Date.now();
    let prompt, tactics, equipment, choosing = false, finished = false;
    const finish = target => { if (finished) return; finished = true; clearInterval(timer); sharedState.emitter.removeListener(`target_response_${combatant.name}`, respond);
      tactics?.close();
      equipment?.close();
      if (typeof combatTurnFlow !== 'undefined') combatTurnFlow?.clearPrompt(prompt?.turnId); resolve(target); };
    const respond = message => {
      if (finished || choosing || message.actionId !== actionDice.active?.id || actionDice.paused) return;
      if (prompt?.turnId && message.turnId !== prompt.turnId) return;
      if (tactics?.busy()) return;
      if (message.action === 'hold') { actionDice.recordCombat?.({ kind: 'notice', text: `${combatant.name} holds position.` }); return finish({ hold: true }); }
      if (allowRetreat && message.action === 'retreat') return finish({ retreat: true });
      if (message.action === 'cast') {
        const choice = prompt?.spells?.find(s => s.itemId === message.itemId && s.spellId === message.spellId && s.target === message.target);
        if (choice) return finish({ cast: { ...choice, nonce: prompt.turnId } });
        return;
      }
      if (message.action === 'care') {
        const choice = prompt?.care?.find(c => c.kind === message.kind && c.target === message.target && c.item === message.item);
        if (choice) return finish({ care: { ...choice, actor: combatant.name, runId: sharedState.getDungeonRunId(), geoKey: actionDice.active.geoKey, nonce: prompt.turnId } });
        return;
      }
      if (allowRetreat && message.cancelled) return;
      if (message.cancelled) return finish(null);
      const target = targets.find(t => t.name.toLowerCase() === String(message.target).toLowerCase() && t.hp > 0);
      if (target && (!prompt.tactical || prompt.attackTargets.includes(target.name))) finish(target);
      else if (target && tactics && prompt.approachTargets?.some(t => t.name === target.name)) {
        choosing = true;
        tactics.approach(target).then(ready => {
          if (finished) return;
          if (ready) finish(target);
          else { choosing = false; tactics.update(); broadcast({ ...prompt, notice: 'That target cannot be reached with the remaining movement.' }); }
        }).catch(error => { if (!finished) { choosing = false; tactics.update(); console.warn('[CombatApproach]', error.message); broadcast(prompt); } });
      }
    };
    const timer = setInterval(() => {
      const now = Date.now();
      if (!actionDice.paused && !tactics?.busy()) remaining -= now - previous;
      previous = now;
      if (remaining <= 0) finish(null);
    }, 1000);
    timer.unref?.();
    sharedState.emitter.on(`target_response_${combatant.name}`, respond);
    const positions = targets.map(t => ({ name: t.name, x: combatSpace?.point?.(t)?.x ?? t.x, y: combatSpace?.point?.(t)?.y ?? t.y,
      distance: combatSpace ? combatSpace.distance(combatant,t) : Math.hypot(combatant.x - t.x, combatant.y - t.y) }));
    prompt = combatTurnFlow ? combatTurnFlow.prompt(combatant, targets, positions, allowRetreat) :
      { type: 'target_prompt', actionId: actionDice.active.id, combatant: combatant.name, targets: targets.map(t => t.name), positions };
    if (allowRetreat && combatSpace && typeof CombatTactics !== 'undefined') {
      combatant.tacticalControlled = true;
      tactics = CombatTactics.attach({ dice: actionDice, state: sharedState, space: combatSpace, actor: combatant, targets,
        dead: () => finish({ hold: true }),
        refresh: turn => { turn.spells = sharedState.getRoomNameDatabase ? SpellSystem.choices(sharedState, combatant.name, targets.map(a => a.name)) : [];
          if (typeof CombatLife !== 'undefined') turn.care = CombatLife.careChoices(sharedState, combatant.name); },
        opportunity: async enemy => {
          if (typeof SpellSystem !== 'undefined' && SpellSystem.turned(sharedState, enemy)) return;
          const logs = [`${enemy.name} takes a free attack as ${combatant.name} leaves striking distance.`];
          const roll = await actionDice.roll({ actor: enemy.name, label: 'Opportunity Attack', target: combatant.name,
            modifier: enemy.attack - (typeof SpellSystem !== 'undefined' ? SpellSystem.penalty(sharedState, enemy) : 0), difficulty: combatant.ac });
          if (roll?.success) {
            const damage = await rollCombatDamage(enemy, combatant, combatant, logs);
            if (damage !== null) { await applyCombatDamage(combatant, damage, logs, enemy); combatSpace.setHealth([combatant]); logs.push(`${combatant.name} takes ${damage} damage; HP ${combatant.hp}.`); }
          } else { logs.push(`${enemy.name} misses.`); if (roll) actionDice.recordCombat?.({ kind: 'miss', actor: enemy.name, target: combatant.name }); }
          const all = [...combatTurnFlow.teams.friends, ...combatTurnFlow.teams.hostiles, ...combatTurnFlow.teams.spectators];
          commitCombatHealth(all.find(a => a.type === 'pc'), all.filter(a => a.type === 'npc'), all.filter(a => a.type === 'monster'));
          if (Inhabitants.state(combatant) === 'Dead') ActionFeedback.publish(broadcast, sharedState, ActionFeedback.defeat(combatant, enemy));
          broadcast({ type: 'combat_log', log: logs.join('\n'), liveEffects: true });
        },
        step: async tile => {
          const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
          sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(roster)));
          broadcast({ type: 'combat_maze_step', geoKey: actionDice.active.geoKey, actionId: actionDice.active.id,
            character: combatant.name, ...tile, duration: 200 });
          await new Promise(done => setTimeout(done, 200));
        } });
    }
    if (typeof CombatEquipment !== 'undefined') equipment = CombatEquipment.attach({ dice: actionDice, state: sharedState, service: populationService,
      actor: combatant, turn: prompt, targets, space: combatSpace, roster: combatTurnFlow?.teams?.combatants,
      live: () => !finished && !choosing && !tactics?.busy(), update: tactics ? () => tactics.update() : null,
      committed: () => { updatedGameConsole = sharedState.getUpdatedGameConsole(); } });
    broadcast(prompt);
    if (combatant.type === 'pc' && commandedCombatTarget && tactics) {
      const name = commandedCombatTarget.toLowerCase(); commandedCombatTarget = null;
      const exact = targets.filter(t => t.name.toLowerCase() === name), candidates = exact.length ? exact : targets.filter(t => t.name.toLowerCase().startsWith(name));
      if (candidates.length === 1 && prompt.approachTargets?.some(t => t.name === candidates[0].name))
        respond({ actionId: prompt.actionId, turnId: prompt.turnId, action: 'attack', target: candidates[0].name });
    }
  });
}
function selectCombatTeams(pc, npcs, monsters, userInput, fallback, combatLog) {
  if (pc) pc.type = 'pc';
  npcs.forEach(a => { a.type = 'npc'; });
  monsters.forEach(a => { a.type = 'monster'; });
  const all = [...(pc ? [pc] : []), ...npcs, ...monsters];
  const states = new Map(['PC', 'NPCs in Party', 'Monsters in Room'].flatMap(label => Inhabitants.parseSheets(updatedGameConsole, label)).map(a => [a.name, a.state]));
  for (const actor of all) if (states.get(actor.name)) actor.state = states.get(actor.name);
  const teams = Inhabitants.teams(all, combatPopulation, combatSpace, userInput, fallback);
  if (combatTurnFlow) { combatTurnFlow.teams = teams; combatTurnFlow.pc = pc; }
  if (!teams.hostiles.length) combatLog.push('There are no hostile opponents within this encounter. Neutral inhabitants stand aside.');
  const neutral = teams.spectators.filter(a => Inhabitants.allegiance(a) === 'Neutral');
  if (teams.hostiles.length && neutral.length) combatLog.push(`${neutral.map(a => a.name).join(', ')} stand aside and watch.`);
  return teams;
}
function nearbyHostileNames() {
  const coords = sharedState.getLastCoords(), geoKey = `${coords.x},${coords.y},${coords.z}`;
  const dungeon = sharedState.getRoomDungeonForSimulation(coords);
  const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
  const pc = roster.find(a => a.type === 'pc');
  if (!pc || !dungeon) return [];
  const population = populationService.get(geoKey, updatedGameConsole, dungeon);
  Inhabitants.attach(roster, population);
  const point=pc.mazePoint || {x:pc.mazeX+0.5,y:pc.mazeY+0.5};
  return Inhabitants.hostileEncounterNames(dungeon, roster, population, point);
}
function gameConsoleForPerception(consoleText = updatedGameConsole) {
  const key = Inhabitants.roomKey(consoleText.match(/^Coordinates:[ \t]*(.*)$/m)?.[1]);
  const numbers = key?.split(',').map(Number);
  const dungeon = numbers && sharedState.getRoomDungeonForSimulation({ x: numbers[0], y: numbers[1], z: numbers[2] });
  const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
  const population = key && sharedState.getRoomPopulation(key);
  const perception = Inhabitants.perceive(dungeon, roster, population);
  const perceived = Inhabitants.perceivedConsole(consoleText, Inhabitants.nearbyMonsterNames(dungeon, roster, population, perception.player, { conversation:true }));
  const hazards = typeof RoomHazards !== 'undefined' && dungeon?.roomHazards?.hazards?.length ?
    require('./roomHazardAuthoring').context(dungeon, perception.player) : [];
  return require('../assets/gameLogContent').withoutLootLists(perceived, { inventory: false }) +
    (hazards.length ? '\nEnvironmental Hazards: ' + JSON.stringify(hazards) : '');
}
async function handleCombatRound($, userInput, combatMode) {
    const currentConsole = sharedState.getUpdatedGameConsole?.() || updatedGameConsole;
    const partyAtStart = ['PC', 'NPCs in Party'].flatMap(label => Inhabitants.parseSheets(currentConsole, label));
    if (partyAtStart.length && !partyAtStart.some(actor => actor.hp > 0 && Inhabitants.canAct(actor))) {
        if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase) CombatLife.settle(sharedState);
        return { combatLog: 'The party is down. Hostiles stop attacking; wounds and any remaining recovery still need to be resolved.', needsUpdate: false };
    }
    commandedCombatTarget = /^\s*attack\s+(.+?)\s*$/i.exec(String(userInput))?.[1] || null;
    const provocation = typeof CombatProvocation !== 'undefined' ? CombatProvocation.prepare(sharedState, populationService, userInput) : null;
    if (provocation) { updatedGameConsole = sharedState.getUpdatedGameConsole(); broadcast(provocation); }
    const coords = sharedState.getLastCoords();
    const geoKey = `${coords.x},${coords.y},${coords.z}`;
    const dungeon = sharedState.getRoomDungeon(coords);
    const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
    combatSpace = dungeon ? createCombatSpace(dungeon, roster, geoKey) : null;
    combatPopulation = sharedState.getRoomPopulation ? populationService.get(geoKey, updatedGameConsole, dungeon) : null;
    if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase) CombatLife.beginCombat?.(sharedState);
    actionDice.begin('combat', geoKey, broadcast);
    combatTurnFlow = typeof CombatTurnFlow !== 'undefined' ? CombatTurnFlow.create(actionDice, sharedState) : null;
    try {
        if (!combatTurnFlow) return await resolveCombatRound($, userInput, combatMode);
        const logs = provocation ? [provocation.content] : []; let result;
        do {
            await actionDice.waitUntilResumed();
            combatTurnFlow.startRound();
            updatedGameConsole = sharedState.getUpdatedGameConsole() || updatedGameConsole;
            if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase) {
              const pc = Inhabitants.parseSheets(updatedGameConsole, 'PC')[0], npcs = Inhabitants.parseSheets(updatedGameConsole, 'NPCs in Party');
              for (const actor of CombatLife.claimDeaths(sharedState)) {
                logs.push(`${actor.name} dies from untreated injuries.`);
                if (actor.type === 'monster') {
                  dropMonsterItemsToRoom(actor);
                }
              }
            }
            if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase && (CombatLife.status(sharedState).gameOver || CombatLife.status(sharedState).pendingRespawn)) break;
            result = await resolveCombatRound($, userInput, combatMode);
            logs.push(`Round ${combatTurnFlow.round}\n${result.combatLog}`);
            if (logs.length > 20) logs.shift();
            broadcast({ type: 'combat_log', log: logs.at(-1), liveEffects: true });
            // Keep the same action lock between rounds: walking away must use the Retreat choice.
            if (combatTurnFlow.canContinue()) userInput = '__ENCOUNTER_DEFENCE__';
        } while (combatTurnFlow.canContinue());
        if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase) {
            const sheets = CombatLife.actors(sharedState.getUpdatedGameConsole());
            const pc = sheets.find(a => a.type === 'pc'), npcs = sheets.filter(a => a.type === 'npc'), monsters = sheets.filter(a => a.type === 'monster');
            if (pc && Inhabitants.isDown(pc) && !CombatLife.status(sharedState).pendingRespawn) {
                const aidLog = [];
                for (const companion of npcs.filter(Inhabitants.canAct)) {
                    if (!Inhabitants.isDown(pc)) break;
                    let helped = await automaticCombatAid(companion, pc, npcs, monsters, aidLog, new Set(), []);
                    if (!helped && combatSpace && Inhabitants.isDown(pc)) {
                        const path = combatSpace.pursuitPath(companion, pc, 6);
                        for (const step of path) {
                            combatSpace.move(companion, step);
                            const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
                            sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(roster)));
                            broadcast({ type: 'combat_maze_step', actionId: actionDice.active.id, geoKey: actionDice.active.geoKey,
                              character: companion.name, ...step, duration: 200 });
                            await new Promise(done => setTimeout(done, 200));
                        }
                        helped = await automaticCombatAid(companion, pc, npcs, monsters, aidLog, new Set(), []);
                    }
                    if (!helped) aidLog.push(companion.name + ' stays nearby; no usable healing or stabilization is currently available.');
                }
                if (aidLog.length) logs.push(aidLog.join('\n'));
            }
            CombatLife.settle(sharedState);
            if (typeof CombatCasting !== 'undefined') CombatCasting.end(sharedState);
        }
        return { ...result, combatLog: logs.join('\n\n'), retreated: combatTurnFlow.retreated };
    } finally {
        try {
            if (combatSpace) {
                const finalRoster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
                sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(finalRoster)));
            }
        } finally {
            updatedGameConsole = Inhabitants.withStates(sharedState.getUpdatedGameConsole?.() || updatedGameConsole, combatPopulation);
            sharedState.setUpdatedGameConsole(updatedGameConsole);
            if (combatPopulation) {
                Inhabitants.sync(combatPopulation, Inhabitants.parseSheets(sharedState.getUpdatedGameConsole()),
                    Inhabitants.parseSheets(sharedState.getUpdatedGameConsole(), 'NPCs in Party'));
                const finalRoster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
                populationService.recordPositions(combatPopulation, finalRoster);
                const player = finalRoster.find(a => a.type === 'pc' && a.hp > 0);
                const point = player && (player.mazePoint || { x: player.mazeX + .5, y: player.mazeY + .5 });
                if (typeof HostilePursuit !== 'undefined' && dungeon && point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
                    HostilePursuit.observe(combatPopulation, dungeon, point, HostilePursuit.protectedNames(sharedState));
                }
                populationService.save(combatPopulation);
                broadcast({ type: 'room_population', population: combatPopulation, runId: sharedState.getDungeonRunId() });
            }
            if (sharedState.getCurrentTasks) {
                try {
                    updatedGameConsole = refreshCombatQuestProgress(sharedState, sharedState.getUpdatedGameConsole());
                    console.info('[QuestCombatProgress]', updatedGameConsole.match(/^Quest Progress:[^\r\n]*/m)?.[0] || 'No active task');
                } catch (error) { console.warn('[QuestCombatProgress]', error.message); }
            }
            broadcastCombatHealth();
            combatPopulation = null;
            combatSpace = null;
            combatTurnFlow = null;
            commandedCombatTarget = null;
            actionDice.end();
            if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase && CombatLife.status(sharedState).pendingRespawn) {
                const event = require('./playerRespawn').complete(sharedState);
                updatedGameConsole = sharedState.getUpdatedGameConsole();
                if (event) { broadcast(event); sharedState.emitter?.emit('combat_life', CombatLife.status(sharedState)); }
            }
        }
    }
}

// world1 surprise: when an armed ambush exists for this room, hostiles act before the party this round.
function applyCombatSurprise(initiativeOrder, combatTeams, combatLog) {
    const c = sharedState.getLastCoords?.();
    const info = c && (typeof Surprise !== 'undefined' ? Surprise : null)?.consume(`${c.x},${c.y},${c.z}`);
    if (!info) return false;
    const hostiles = new Set(combatTeams?.hostiles || []);
    const ordered = Surprise.order(initiativeOrder, a => hostiles.has(a));
    initiativeOrder.splice(0, initiativeOrder.length, ...ordered);
    combatLog.push(`Ambush! The enemy surprised the party (rolled ${info.roll} against ${info.chance}%): the ambushers take the first turn, then normal initiative proceeds.`);
    actionDice.recordCombat?.({ kind: 'surprise', roll: info.roll, chance: info.chance });
    return true;
}
async function rollCombatInitiative(combatant, pc) {
    if (!Inhabitants.canAct(combatant)) return null;
    return combatTurnFlow ? combatTurnFlow.initiative(combatant, pc) : roll1d20();
}
async function choosePlayerCombatAction(combatant, targets) {
    if (typeof SpellSystem !== 'undefined') {
      const opening = SpellSystem.takeOpening(sharedState, combatant.name);
      if (opening) {
        const available = SpellSystem.choices(sharedState, combatant.name, targets.map(a => a.name));
        const choice = available.find(s => s.itemId === opening.itemId && s.spellId === opening.spellId && s.target === opening.target);
        if (choice) return { cast: { ...choice, nonce: opening.nonce } };
      }
    }
    let target;
    do { target = await chooseDefenceTarget(combatant, targets, true); }
    while (!target && combatTurnFlow && actionDice.active && combatant.hp > 0);
    return target;
}
async function retreatCombatParty(pc, npcs, monsters, combatLog) {
    const party = [pc, ...npcs].filter(a => a && Inhabitants.isAlive(a)), hostiles = monsters.filter(a => a.hp > 0 && Inhabitants.allegiance(a) === 'Hostile');
    const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
    const paths = CombatTurnFlow.escapePaths(combatSpace, party, hostiles, [...party, ...monsters]);
    if (!paths) { combatLog.push('The party has no clear route to retreat together.'); return false; }
    for (const enemy of hostiles) {
        if (typeof SpellSystem !== 'undefined' && SpellSystem.turned(sharedState, enemy)) continue;
        const targets = CombatTurnFlow.opportunityTargets(enemy, party, combatSpace);
        if (!targets.length) continue;
        const target = targets[Math.floor(Math.random() * targets.length)];
        combatLog.push(`${enemy.name} takes a free attack at ${target.name} as the party retreats.`);
        // Do not call rollCombatAttack: it includes pursuit movement, forbidden for an opportunity attack.
        const hit = await actionDice.roll({ actor: enemy.name, label: 'Retreat Attack', target: target.name,
            modifier: enemy.attack - (typeof SpellSystem !== 'undefined' ? SpellSystem.penalty(sharedState, enemy) : 0), difficulty: target.ac });
        if (!hit || hit.total < target.ac) { combatLog.push(`${enemy.name} misses ${target.name}.`);
          if (hit) actionDice.recordCombat?.({ kind: 'miss', actor: enemy.name, target: target.name }); continue; }
        const damage = await rollCombatDamage(enemy, target, pc, combatLog);
        if (damage === null) continue;
        await applyCombatDamage(target, damage, combatLog, enemy); combatSpace?.setHealth([target]);
        combatLog.push(`${target.name} takes ${damage} damage and has ${target.hp} HP left.`);
        commitCombatHealth(pc, npcs, monsters);
        if (Inhabitants.state(target) === 'Dead') ActionFeedback.publish(broadcast, sharedState, ActionFeedback.defeat(target, enemy));
    }
    if (!party.some(Inhabitants.canAct)) { combatLog.push('No conscious party member can carry the wounded to safety.'); return false; }
    for (const plan of paths) for (const step of plan.path) {
        if (!Inhabitants.isAlive(plan.actor)) break;
        await actionDice.waitUntilResumed();
        combatSpace.move(plan.actor, step);
        broadcast({ type: 'combat_maze_step', geoKey: actionDice.active.geoKey, actionId: actionDice.active.id,
            character: plan.actor.name, ...step, duration: 200 });
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(roster)));
    updatedGameConsole = patchLiveHPToConsole(updatedGameConsole, pc, npcs, monsters);
    sharedState.setUpdatedGameConsole(updatedGameConsole);
    if (combatPopulation) {
        combatPopulation.retreatUntil = Date.now() + 8000;
        for (const group of combatPopulation.groups) if (group.status === 'engaged') group.status = 'discovered';
    }
    combatTurnFlow.retreated = true;
    combatLog.push('The living party retreats together. Hostiles may still pursue.');
    actionDice.recordCombat?.({ kind: 'notice', text: 'The party retreats together.' });
    return true;
}

async function resolveTurnedCombatant(combatant, combatLog) {
    const effect = typeof SpellSystem !== 'undefined' && SpellSystem.turned(sharedState, combatant);
    if (!effect || effect.remainingTurns <= 0) return false;
    const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]'), source = roster.find(a => a.name === effect.source);
    const path = source ? CombatTurnFlow.turnPath(combatSpace, combatant, source, roster, effect.steps) : [];
    for (const step of path) {
        await actionDice.waitUntilResumed?.(); combatSpace.move(combatant, step);
        sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(roster)));
        broadcast({ type: 'combat_maze_step', geoKey: actionDice.active?.geoKey, actionId: actionDice.active?.id,
            character: combatant.name, ...step, duration: 200 });
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    SpellSystem.consumeTurn(sharedState, combatant);
    combatLog.push(`${combatant.name} is turned and ${path.length ? `withdraws ${path.length} tiles` : 'cowers with no clear escape'} instead of acting.`);
    return true;
}

// world1 RANGED_COMBAT: optional; absent when this file is evaluated without CommonJS (tests' vm harness).
function rangedHook() { try { return typeof require === 'function' ? require('./rangedCombat') : null; } catch { return null; } }
async function rollCombatAttack(combatant, target, pc, combatLog) {
    if (!target || target.hp <= 0) { combatLog.push(combatant.name + ' holds the attack: no standing target.'); return null; }
    if (typeof SpellSystem !== 'undefined' && SpellSystem.turned(sharedState, combatant)) return null;
    if (combatSpace && !combatant.tacticalControlled && !combatSpace.canAttack(combatant, target)) {
        const path = combatSpace.pursuitPath(combatant, target, combatTurnFlow ? 6 : Infinity);
        for (const step of path) {
            await actionDice.waitUntilResumed?.();
            combatSpace.move(combatant, step);
            const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
            sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(roster)));
            broadcast({ type: 'combat_maze_step', geoKey: actionDice.active.geoKey,
                actionId: actionDice.active.id, character: combatant.name, ...step, duration: 200 });
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        if (path.length) combatLog.push(`${combatant.name} advances ${path.length} tiles to engage ${target.name}.`);
    }
    if (combatSpace && !combatSpace.canAttack(combatant, target)) {
        combatLog.push(`${combatant.name} cannot find a clear route into attack range of ${target.name}.`);
        return null;
    }
    // world1 RANGED_COMBAT: ammo/resource, falloff and cover (null when the flag is off or the weapon is melee).
    try { const back = rangedHook()?.kite({ combatant, target, combatSpace }); if (back) { combatLog.push(`${combatant.name} steps back to keep a firing distance.`); sharedState.setCombatCharactersString(JSON.stringify(combatSpace.syncRoster(JSON.parse(sharedState.getCombatCharactersString() || '[]')))); } } catch (e) { console.warn('[ranged] kite', e.message); }
    const ranged = rangedHook()?.preAttack({ combatant, target, combatSpace, sharedState, broadcast: typeof broadcast === 'function' ? broadcast : undefined });
    if (ranged) { combatLog.push(...ranged.log); if (ranged.abort) return null; }
    const coverAc = ranged?.acBonus || 0, rangedMod = ranged?.modifier || 0;
    const result = await actionDice.roll({
        actor: combatant.name, player: combatant.name === pc?.name,
        label: 'Attack', target: target.name, modifier: combatant.attack + rangedMod - (combatSpace?.rangedPenalty?.(combatant) || 0) - (typeof SpellSystem !== 'undefined' ? SpellSystem.penalty(sharedState, combatant) : 0), difficulty: target.ac
    });
    if (!result) combatLog.push(`${combatant.name} did not roll in time and holds the attack.`);
    else combatLog.push(`${combatant.name}: d20 ${result.natural} + ${result.modifier} = ${result.total}.`);
    if (result && coverAc && result.total >= target.ac && result.total < target.ac + coverAc) { combatLog.push(`The shot strikes ${target.name}'s cover.`); actionDice.recordCombat?.({ kind: 'miss', actor: combatant.name, target: target.name }); return { ...result, total: target.ac - 1 }; }
    if (result && result.total < target.ac) actionDice.recordCombat?.({ kind: 'miss', actor: combatant.name, target: target.name });
    return result;
}

async function rollCombatDamage(combatant, target, pc, combatLog) {
    const attackerClass = characterClasses.find(cls => cls.name === combatant.className);
    const weapon = typeof EquipmentRules !== 'undefined' ? EquipmentRules.weapon(combatant) : null;
    const dice = weapon?.damage_dice?.match(/^(\d+)d(\d+)$/);
    const sides = dice ? Number(dice[2]) : attackerClass ? attackerClass.baseHP : 8;
    const count = dice ? Number(dice[1]) : 1;
    let total = 0;
    for (let i = 0; i < count; i++) {
      const result = await actionDice.roll({ actor: combatant.name, player: combatant.name === pc?.name,
          label: i ? `Damage ${i + 1}/${count}` : 'Damage', target: target.name, sides, modifier: i ? 0 : combatant.damage });
      if (!result) { combatLog.push(`${combatant.name} did not roll damage in time; no damage was applied.`); return null; }
      total += result.total;
    }
    total = Math.max(0, total);
    combatLog.push(`${combatant.name}: ${count}d${sides} + ${combatant.damage} = ${total} damage.`);
    return typeof SpellSystem !== 'undefined' ? SpellSystem.absorb(sharedState, target, total) : total;
}
async function applyCombatDamage(target, damage, combatLog, attacker = null) {
    const record = () => { if (attacker) actionDice.recordCombat?.({ kind: 'hit', actor: attacker.name, target: target.name, damage, hp: target.hp, state: target.state }); };
    if (typeof CombatLife === 'undefined' || !sharedState.getRoomNameDatabase) { target.hp -= damage; record(); return; }
    let natural = null;
    if (target.hp > 0 && target.hp - damage <= 0) {
      const roll = await actionDice.roll(CombatLife.survivalPlan(target));
      if (!roll) { combatLog.push('The survival roll was interrupted; the injury was not applied.'); return; }
      natural = roll.natural;
    }
    const db = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
    const injury = CombatLife.apply(db, sharedState.getDungeonRunId(), target, target.hp - damage, natural,
      { damage, geoKey: actionDice.active?.geoKey });
    const life = CombatLife.commit(sharedState, db); updatedGameConsole = sharedState.getUpdatedGameConsole();
    const current = life.actors[SpellSystem.Rules.key(target.name)];
    Object.assign(target, { hp: current.hp, state: current.state, dyingRounds: current.remaining });
    if (current.hp > 0 && injury.save) combatLog.push(life.message);
    if (Inhabitants.isDown(target)) combatLog.push(`${target.name} falls ${injury.state.toLowerCase()} at 0 HP${injury.remaining ? `; ${injury.remaining} rounds to receive aid` : '; stable'}.`);
    record();
}
function playerControls(combatant, pc, npcs) {
    return pc?.hp > 0 && combatant.name === pc.name;
}
async function automaticCombatAid(combatant, pc, npcs, monsters, combatLog, alreadyKilled, targets) {
    if (typeof CombatLife === 'undefined' || !sharedState.getRoomNameDatabase || playerControls(combatant, pc, npcs)) return false;
    const choice = SpellSystem.aiChoice(sharedState, combatant, targets.map(a => a.name));
    if (choice?.effect === 'heal' && CombatLife.actors(sharedState.getUpdatedGameConsole()).some(a => a.name === choice.target && Inhabitants.isDown(a)))
      return resolveCombatSpell({ ...choice, nonce: require('node:crypto').randomUUID() }, combatant, pc, npcs, monsters, alreadyKilled, combatLog, targets);
    const aidChoices = CombatLife.careChoices(sharedState, combatant.name, { mercy: false });
    const aid = aidChoices.find(c => c.target === pc?.name && c.kind === 'drink') || aidChoices.find(c => c.kind === 'bandage');
    return aid ? resolveCombatCare({ ...aid, actor: combatant.name, runId: sharedState.getDungeonRunId(), geoKey: actionDice.active.geoKey,
      nonce: require('node:crypto').randomUUID() }, pc, npcs, monsters, combatLog) : false;
}
function resolveCombatCare(choice, pc, npcs, monsters, combatLog) {
    const result = CombatLife.care(sharedState, choice);
    if (result.error) { combatLog.push(result.error); return false; }
    updatedGameConsole = sharedState.getUpdatedGameConsole();
    const sheets = new Map(CombatLife.actors(updatedGameConsole).map(a => [a.name, a]));
    for (const actor of [pc, ...npcs, ...monsters].filter(Boolean)) {
      const sheet = sheets.get(actor.name); if (sheet) { actor.hp = sheet.hp; actor.state = sheet.state; }
      if (actor.name === result.target && result.allegiance) actor.allegiance = result.allegiance;
    }
    combatLog.push(result.content); actionDice.recordCombat?.({ kind: 'notice', text: result.content }); commitCombatHealth(pc, npcs, monsters); return true;
}

function automaticCombatSpell(combatant, targets) {
    if (typeof SpellSystem === 'undefined' || !sharedState.getRoomNameDatabase) return null;
    if (combatant.type === 'npc') {
      const queued = SpellSystem.takeOpening(sharedState, combatant.name);
      if (queued) {
        const choice = SpellSystem.choices(sharedState, combatant.name, targets.map(a => a.name)).find(s => s.itemId === queued.itemId && s.spellId === queued.spellId && s.target === queued.target);
        if (choice) return { cast: { ...choice, nonce: queued.nonce } };
      }
    }
    if (combatant.type !== 'monster' && combatant.type !== 'npc') return null;
    const choice = SpellSystem.aiChoice(sharedState, combatant, targets.map(a => a.name));
    return choice && { cast: { ...choice, nonce: require('node:crypto').randomUUID() } };
}
async function continueCombatCasting(combatant, pc, npcs, monsters, alreadyKilled, combatLog, targets) {
    if (typeof CombatCasting === 'undefined' || !sharedState.getRoomNameDatabase) return false;
    const pending = CombatCasting.take(sharedState, combatant); if (!pending) return false;
    if (pending.waiting) { combatLog.push(pending.waiting); return true; }
    await resolveCombatSpell(pending.choice, combatant, pc, npcs, monsters, alreadyKilled, combatLog, targets);
    return true;
}
async function resolveCombatSpell(choice, combatant, pc, npcs, monsters, alreadyKilled, combatLog, targets) {
    const options = { combat: true, monster: combatant.type === 'monster', continuing: choice.continuing === true, allowedTargets: targets.map(a => a.name) }, rolled = [];
    try {
      if (typeof CombatCasting !== 'undefined' && !choice.continuing) {
        const started = CombatCasting.prepare(sharedState, choice, options);
        if (started) { combatLog.push(started); actionDice.recordCombat?.({ kind: 'notice', text: started });
          console.info('[CombatSpell]', JSON.stringify({ phase: 'casting', caster: combatant.name, type: combatant.type, spell: choice.name, target: choice.target, castingRounds: choice.castingRounds })); return true; }
      }
      for (const spec of SpellSystem.rollPlan(sharedState, choice, options)) {
        const roll = await actionDice.roll(spec); if (!roll) { combatLog.push('The spell roll was interrupted. No Magic spent.'); return false; }
        rolled.push(roll.natural);
      }
      for (const spec of SpellSystem.survivalPlan(sharedState, choice, rolled, options)) {
        const roll = await actionDice.roll(spec); if (!roll) { combatLog.push('The survival save was interrupted. No Magic spent.'); return false; }
        rolled.push(roll.natural);
      }
    } catch (error) { combatLog.push(error.message); return false; }
    const result = SpellSystem.cast(sharedState, populationService, choice, { ...options, random: () => rolled.shift() });
    if (result.error) { combatLog.push(result.error); return false; }
    updatedGameConsole = sharedState.getUpdatedGameConsole();
    const sheets = new Map(SpellSystem.allActors(updatedGameConsole).map(a => [a.name, a]));
    for (const actor of [pc, ...npcs, ...monsters].filter(Boolean)) {
      const sheet = sheets.get(actor.name); if (!sheet) continue;
      for (const k of ['hp', 'maxHp', 'magic', 'attack', 'damage', 'armor', 'ac']) actor[k] = sheet[k];
      actor.state = sheet.state;
      if (Inhabitants.state(actor) === 'Dead' && !alreadyKilled.has(actor.name)) {
        if (typeof CombatLife !== 'undefined') CombatLife.claimDeaths(sharedState, actor.name);
        alreadyKilled.add(actor.name); ActionFeedback.publish(broadcast, sharedState, ActionFeedback.defeat(actor, combatant));
        if (actor.type === 'monster') {
          const xp = Inhabitants.allegiance(actor) === 'Hostile' ? getRandomInt(1000, 1500) * actor.level : 0;
          if (xp && (typeof CombatLife === 'undefined' || !sharedState.getRoomNameDatabase)) allocateXP(pc, npcs, xp); dropMonsterItemsToRoom(actor);
        }
      }
    }
    combatLog.push(result.content);
    actionDice.recordCombat?.({ kind: 'notice', text: result.content });
    broadcast({ type: 'spell_cast', actionId: actionDice.active.id, runId: sharedState.getDungeonRunId(), geoKey: actionDice.active.geoKey, ...result });
    commitCombatHealth(pc, npcs, monsters); return true;
}

async function resolveCombatRound($, userInput, combatMode) {
    console.log('Combat mode in handleCombatRound:', combatMode);
    const combatLog = [];
    
    if (combatMode === 'Interactive Map-Based') {
    const result = await handleInteractiveCombatRoundWithMap($, broadcast, userInput);
    result.combatLog = combatLog.join("\n") + "\n" + result.combatLog;
    return result;
  } else if (combatMode === 'Combat Map-Based') {
    const result = await handleCombatRoundWithMap($, broadcast, userInput);
    result.combatLog = combatLog.join("\n") + "\n" + result.combatLog;
    return result;
  }

    const initiativeOrder = [];
    let needsUpdate = false;
    const alreadyKilled = new Set();

    // Parse user input to determine the specified monster target
    let specifiedTargetName = null;
    if (userInput && userInput.toLowerCase().startsWith("attack")) {
        const inputParts = userInput.split(" ");
        if (inputParts.length > 1) {
            specifiedTargetName = inputParts.slice(1).join(" ").trim();
        }
    }

    // Extract details for PC, NPCs, and Monsters
    const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party|Rooms Visited))/)?.[1]?.trim();
    const npcsInPartyDetails = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited))/)?.[1]?.trim();
    const monstersInRoomDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|$))/)?.[1]?.trim();
    let monstersStateMatch = updatedGameConsole.match(/Monsters State: ([^\n]+)/);
    let monstersState = monstersStateMatch ? monstersStateMatch[1].trim() : "None";
    
    const extractDetails = (details) => {
        const lines = details.split('\n').map(line => line.trim()).filter(line => !/^State:/i.test(line));
        const characters = [];
        let i = 0;
        while (i < lines.length) {
            const name = lines[i++] || 'Unknown';
            const sex = lines[i++] || 'Unknown';
            const race = lines[i++] || 'Unknown';
            const className = lines[i++] || 'Unknown';
            const level = parseInt(lines[i++].split(':')[1].trim()) || 1;
            const ac = parseInt(lines[i++].split(':')[1].trim()) || 10;
            const xp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const hp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const maxHp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const equippedLine = lines[i++];
            const equipped = parseEquippedLine(equippedLine);
            const attack = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const damage = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const armor = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const magic = parseInt(lines[i++].split(':')[1].trim()) || 0;
    
            characters.push({
                name,
                sex,
                race,
                className,
                level,
                ac,
                xp,
                hp,
                maxHp,
                equipped,
                attack,
                damage,
                armor,
                magic,
            });
    
            while (lines[i] === '') {
                i++;
            }
        }
        return characters;
    };
    
    function parseEquippedLine(line) {
        return Inhabitants.parseEquipment(line);
    }

    const pc = pcDetails ? extractDetails(pcDetails)[0] : null;
    const npcs = npcsInPartyDetails && npcsInPartyDetails.toLowerCase() !== 'none' ? extractDetails(npcsInPartyDetails) : [];
    let aliveMonsters = monstersInRoomDetails && monstersInRoomDetails.toLowerCase() !== 'none' ? extractDetails(monstersInRoomDetails) : [];

    const combatTeams = selectCombatTeams(pc, npcs, aliveMonsters, userInput, monstersState, combatLog);

    const allCombatants = [
        ...(pc && pc.hp > 0 ? [pc] : []),
        ...npcs.filter(npc => npc.hp > 0),
        ...aliveMonsters,
    ];
    combatSpace?.setHealth(allCombatants);

    for (const combatant of allCombatants.filter(a => combatTeams.hostiles.length && combatTeams.combatants.includes(a))) {
        const initiativeRoll = await rollCombatInitiative(combatant, pc);
        if (initiativeRoll === null) continue;
        // Initiative orders the live combatants; copying them forks HP during successive hits.
        combatant.initiative = initiativeRoll;
        initiativeOrder.push(combatant);
    }

    initiativeOrder.sort((a, b) => b.initiative - a.initiative);
    applyCombatSurprise(initiativeOrder, combatTeams, combatLog);
    actionDice.recordCombat?.({ kind: 'initiative', order: initiativeOrder.map(a => ({ name: a.name, roll: a.initiative })) });
    combatLog.push(`Initiative order: ${initiativeOrder.map(c => `${c.name} (${c.initiative})`).join(', ')}`);

    for (const combatant of initiativeOrder) {
        if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase && (CombatLife.status(sharedState).gameOver || CombatLife.status(sharedState).pendingRespawn)) break;
        if (!Inhabitants.canAct(combatant) || alreadyKilled.has(combatant.name)) continue;
        if (await resolveTurnedCombatant(combatant, combatLog)) continue;

        const targets = combatTeams.targets(combatant).filter(target => !alreadyKilled.has(target.name));
        if (await continueCombatCasting(combatant, pc, npcs, aliveMonsters, alreadyKilled, combatLog, targets)) { needsUpdate = true; continue; }
        if (await automaticCombatAid(combatant, pc, npcs, aliveMonsters, combatLog, alreadyKilled, targets)) { needsUpdate = true; continue; }

        if (targets.length === 0) {
            combatLog.push(`${combatant.name} has no valid targets to engage.`);
            continue;
        }

        let target = automaticCombatSpell(combatant, targets);
        if (playerControls(combatant, pc, npcs) && (combatTurnFlow || userInput === '__ENCOUNTER_DEFENCE__' || /^\s*attack\s*$/i.test(userInput))) {
            target = combatTurnFlow ? await choosePlayerCombatAction(combatant, targets) : await chooseDefenceTarget(combatant, targets);
            if (target?.retreat) { needsUpdate = true; await retreatCombatParty(pc, npcs, aliveMonsters, combatLog); break; }
            if (!target) { combatLog.push(`${combatant.name} holds position: no target was selected.`); continue; }
        }
        if (target?.hold) { combatLog.push(`${combatant.name} ends the turn in place.`); continue; }
        if (target?.care) { needsUpdate = resolveCombatCare(target.care, pc, npcs, aliveMonsters, combatLog) || needsUpdate; continue; }
        if (target?.cast) { needsUpdate = await resolveCombatSpell(target.cast, combatant, pc, npcs, aliveMonsters, alreadyKilled, combatLog, targets) || needsUpdate; continue; }
        if (!target && combatant.name === pc.name && specifiedTargetName) {
            const matchingMonsters = targets.filter(monster => 
                monster.name.toLowerCase().startsWith(specifiedTargetName.toLowerCase())
            );
            if (matchingMonsters.length > 0) {
                target = matchingMonsters[0];
            } else {
                combatLog.push(`The specified target ${specifiedTargetName} is already dead or not found. Choosing a different target.`);
            }
        }

        if (!target) {
            // Ensure the random target is alive and not already killed
            target = targets[Math.floor(Math.random() * targets.length)];
            while (target.hp <= 0 || alreadyKilled.has(target.name)) {
                target = targets[Math.floor(Math.random() * targets.length)];
            }
        }

        const diceResult = await rollCombatAttack(combatant, target, pc, combatLog);
        if (!diceResult) continue;
        const attackRoll = diceResult.total;
        const attackSuccess = attackRoll >= target.ac;
        combatLog.push(`${combatant.name} rolls ${attackRoll} to hit ${target.name} (AC ${target.ac}).`);

        if (attackSuccess) {
            const damageRoll = await rollCombatDamage(combatant, target, pc, combatLog);
            if (damageRoll === null) continue;

            await applyCombatDamage(target, damageRoll, combatLog, combatant);
            combatSpace?.setHealth([target]);
            combatLog.push(`${combatant.name} hits ${target.name} for ${damageRoll} damage. ${target.name} has ${target.hp} HP left.`);

            commitCombatHealth(pc, npcs, aliveMonsters);
            needsUpdate = true;

            if (Inhabitants.state(target) === 'Dead') {
                alreadyKilled.add(target.name);
                ActionFeedback.publish(broadcast, sharedState, ActionFeedback.defeat(target, combatant));

                if (pc && target.name === pc.name) {
                    combatLog.push(`${target.name} is killed by ${combatant.name}.`);
                } else if (npcs.some(npcItem => npcItem.name.trim() === target.name.trim())) {
                    combatLog.push(`${target.name} is killed by ${combatant.name}.`);
                } else if (aliveMonsters.some(monster => monster.name.trim() === target.name.trim())) {
                    const xpEarned = (typeof CombatLife === 'undefined' || !sharedState.getRoomNameDatabase) && Inhabitants.allegiance(target) === 'Hostile' ? getRandomInt(1000, 1500) * target.level : 0;
                    combatLog.push(`${target.name} is killed by ${combatant.name}${xpEarned ? ` and the party earns ${xpEarned} XP` : ''}.`);

                    if (xpEarned) allocateXP(pc, npcs, xpEarned);
                    dropMonsterItemsToRoom(target);
                    aliveMonsters = aliveMonsters.filter(Inhabitants.isAlive);
                }

                needsUpdate = true;
            }

            needsUpdate = true;
        } else {
            combatLog.push(`${combatant.name} misses ${target.name}.`);
        }

        if (aliveMonsters.length === 0) {
            combatLog.push("All monsters have been defeated.");
            break;
        }
    }
    
    if (aliveMonsters.length === 0 && monstersState === "Hostile") {
        updatedGameConsole = updatedGameConsole.replace(/Monsters State: Hostile/, "Monsters State: Dead");
        needsUpdate = true;
    }

    if (needsUpdate) {
        updatedGameConsole = Inhabitants.withStates(updatedGameConsole, combatPopulation);
        sharedState.setUpdatedGameConsole(updatedGameConsole);
    }

    const formattedCombatLog = combatLog.map(log => {
        const sentences = log.split('. ');
        return sentences.map(sentence => sentence.trim() + '.').join('\n');
    }).join('\n');

    return { combatLog: formattedCombatLog, needsUpdate };
}

async function handleCombatRoundWithMap($, broadcast, userInput, clientCombatCharacters = null) {
    const initiativeOrder = [];
    const combatLog = [];
    let needsUpdate = false;
    const alreadyKilled = new Set();

    // Parse user input to determine the specified monster target
    let specifiedTargetName = null;
    if (userInput && userInput.toLowerCase().startsWith("attack")) {
        const inputParts = userInput.split(" ");
        if (inputParts.length > 1) {
            specifiedTargetName = inputParts.slice(1).join(" ").trim();
        }
    }

    // combatLog.push("Combat round started with map-based movement system.");

    const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party|Rooms Visited))/)?.[1]?.trim();
    const npcsInPartyDetails = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited))/)?.[1]?.trim();
    const monstersInRoomDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|$))/)?.[1]?.trim();
    let monstersStateMatch = updatedGameConsole.match(/Monsters State: ([^\n]+)/);
    let monstersState = monstersStateMatch ? monstersStateMatch[1].trim() : "None";

    if (!monstersInRoomDetails || monstersInRoomDetails.toLowerCase() === 'none') {
        combatLog.push("There are no monsters.");
        return { combatLog: combatLog.join("\n"), needsUpdate: false };
    }


    function parseEquippedLine(line) {
        return Inhabitants.parseEquipment(line);
    }

    const extractDetails = (details) => {
        const lines = details.split('\n').map(line => line.trim()).filter(line => !/^State:/i.test(line));
        const characters = [];
        let i = 0;
        while (i < lines.length) {
            const name = lines[i++] || 'Unknown';
            const sex = lines[i++] || 'Unknown';
            const race = lines[i++] || 'Unknown';
            const className = lines[i++] || 'Unknown';
            const level = parseInt(lines[i++].split(':')[1].trim()) || 1;
            const ac = parseInt(lines[i++].split(':')[1].trim()) || 10;
            const xp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const hp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const maxHp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const equippedLine = lines[i++];
            const equipped = parseEquippedLine(equippedLine);
            const attack = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const damage = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const armor = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const magic = parseInt(lines[i++].split(':')[1].trim()) || 0;

            characters.push({ name, sex, race, className, level, ac, xp, hp, maxHp, equipped, attack, damage, armor, magic });
            while (lines[i] === '') i++;
        }
        return characters;
    };

    let pc = pcDetails ? extractDetails(pcDetails)[0] : null;
    let npcs = npcsInPartyDetails && npcsInPartyDetails.toLowerCase() !== 'none' ? extractDetails(npcsInPartyDetails) : [];
    let aliveMonsters = monstersInRoomDetails && monstersInRoomDetails.toLowerCase() !== 'none' ? extractDetails(monstersInRoomDetails) : [];
    const killedThisRound = [];

    // Preserve selected sprite on parsed PC (the one from review) so later map includes it in string for client.
    ensureSelectedPCSprite(pc);

    // combatLog.push(`Combatants initialized - PC: ${pc ? pc.name : 'None'}, NPCs: ${npcs.map(n => n.name).join(', ')}, Monsters: ${aliveMonsters.map(m => m.name).join(', ')}`);

    const combatTeams = selectCombatTeams(pc, npcs, aliveMonsters, userInput, monstersState, combatLog);
    const allCombatants = [...(pc ? [pc] : []), ...npcs, ...aliveMonsters].filter(Inhabitants.isAlive);
    combatSpace?.setHealth(allCombatants);

    // Use client-provided combatCharacters if available, otherwise fall back to sharedState
    let combatCharacters = clientCombatCharacters ? clientCombatCharacters : (sharedState.getCombatCharactersString() ? JSON.parse(sharedState.getCombatCharactersString()) : []);

    combatSpace?.syncRoster(combatCharacters);
    // Ensure only characters with HP > 0 are in combatCharacters at the start
    combatCharacters = combatCharacters.filter(c => allCombatants.some(a => a.name === c.name && Inhabitants.isAlive(a)));
    // Assign positions from combatCharacters directly to allCombatants
    allCombatants.forEach(combatant => {
        const charInCombat = combatCharacters.find(c => c.name === combatant.name);
        if (charInCombat) {
            combatant.x = charInCombat.x !== undefined ? charInCombat.x : 0;
            combatant.y = charInCombat.y !== undefined ? charInCombat.y : 0;
        } else {
            combatant.x = 0;
            combatant.y = 0;
        }
    });
    sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));
    // combatLog.push(`Filtered combatCharacters to living combatants: ${JSON.stringify(combatCharacters.map(c => ({ name: c.name, x: c.x, y: c.y })))}`);

    // Assign initial positions with no overlaps, but only if no valid position exists in combatCharacters
    const gridSize = 15;
    const initialOccupiedPositions = new Set(combatCharacters.map(c => `${c.x},${c.y}`).filter(pos => pos !== "undefined,undefined"));
    const placeCharacter = (character, centerX, centerY, radius) => {
        let attempts = 0;
        const maxAttempts = 100;
        let x = character.x;
        let y = character.y;

        // Only reassign if positions are undefined or occupied
        if (x === undefined || y === undefined || initialOccupiedPositions.has(`${x},${x}`)) {
            do {
                const angle = Math.random() * 2 * Math.PI;
                const distance = Math.random() * radius;
                x = Math.round(centerX + Math.cos(angle) * distance);
                y = Math.round(centerY + Math.sin(angle) * distance);
                attempts++;
            } while ((initialOccupiedPositions.has(`${x},${y}`) || x < 0 || x >= gridSize || y < 0 || y >= gridSize) && attempts < maxAttempts);

            if (attempts < maxAttempts) {
                initialOccupiedPositions.add(`${x},${y}`);
                character.x = x;
                character.y = y;
            } else {
                // Fallback: find the nearest available position
                let fallbackX = centerX, fallbackY = centerY;
                while (initialOccupiedPositions.has(`${fallbackX},${fallbackY}`) || fallbackX < 0 || fallbackX >= gridSize || fallbackY < 0 || fallbackY >= gridSize) {
                    fallbackX = Math.min(gridSize - 1, Math.max(0, fallbackX + (Math.random() > 0.5 ? 1 : -1)));
                    fallbackY = Math.min(gridSize - 1, Math.max(0, fallbackY + (Math.random() > 0.5 ? 1 : -1)));
                }
                initialOccupiedPositions.add(`${fallbackX},${fallbackY}`);
                character.x = fallbackX;
                character.y = fallbackY;
            }
        }
    };

    // Use existing positions or assign new ones to avoid overlaps, but only for undefined positions in combatCharacters
    const pcsAndNpcs = combatCharacters.filter(c => c.type === 'pc' || c.type === 'npc');
    const monsters = combatCharacters.filter(c => c.type === 'monster');
    
    pcsAndNpcs.forEach((c, index) => {
        if (c.x === undefined || c.y === undefined) {
            placeCharacter(c, 7, 7, 2); // Center of 15x15 grid
        }
    });
    monsters.forEach((c, index) => {
        if (c.x === undefined || c.y === undefined) {
            placeCharacter(c, 11, 7, 2); // Offset for monsters
        }
    });

    // Snap to integer grid cells for reliable discrete A* pathfinding and adjacency (incoming positions from client may be floats due to smooth projections/party maze)
    allCombatants.forEach(combatant => {
        if (combatant && typeof combatant.x === 'number') combatant.x = Math.round(combatant.x);
        if (combatant && typeof combatant.y === 'number') combatant.y = Math.round(combatant.y);
    });

    sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));

    for (const combatant of allCombatants.filter(a => combatTeams.hostiles.length && combatTeams.combatants.includes(a))) {
        const initiativeRoll = await rollCombatInitiative(combatant, pc);
        if (initiativeRoll === null) continue;
        combatant.initiative = initiativeRoll;
        initiativeOrder.push(combatant);
        // combatLog.push(`${combatant.name} starts at position (${combatant.x}, ${combatant.y}) with initiative ${initiativeRoll}.`);
    }

    initiativeOrder.sort((a, b) => b.initiative - a.initiative);
    applyCombatSurprise(initiativeOrder, combatTeams, combatLog);
    actionDice.recordCombat?.({ kind: 'initiative', order: initiativeOrder.map(a => ({ name: a.name, roll: a.initiative })) });
    combatLog.push(`Initiative order: ${initiativeOrder.map(c => `${c.name} (${c.initiative})`).join(', ')}`);

    const currentOccupiedPositions = new Set();
    initiativeOrder.forEach(c => {
        if (c.hp > 0) currentOccupiedPositions.add(`${c.x},${c.y}`);
    });

    const getAdjacentPositions = (x, y) => [
        { x: x, y: y - 1 }, { x: x, y: y + 1 }, { x: x + 1, y }, { x: x - 1, y },
        { x: x + 1, y: y - 1 }, { x: x + 1, y: y + 1 }, { x: x - 1, y: y - 1 }, { x: x - 1, y: y + 1 }
    ].filter(pos => pos.x >= 0 && pos.x < gridSize && pos.y >= 0 && pos.y < gridSize);

    function findPath(startX, startY, goalX, goalY, currentOccupiedPositions) {
        const openSet = [{ x: startX, y: startY, g: 0, h: heuristic(startX, startY, goalX, goalY), f: 0, parent: null }];
        const closedSet = new Set();

        function heuristic(x1, y1, x2, y2) {
            return Math.abs(x1 - x2) + Math.abs(y1 - y2);
        }

        const adjacentGoals = getAdjacentPositions(goalX, goalY).filter(pos => !currentOccupiedPositions.has(`${pos.x},${pos.y}`));
        // combatLog.push(`Finding path from (${startX}, ${startY}) to adjacent of (${goalX}, ${goalY}), options: ${JSON.stringify(adjacentGoals)}`);
        if (adjacentGoals.length === 0) {
            combatLog.push(`No adjacent positions available for (${goalX}, ${goalY}).`);
            return [{ x: startX, y: startY }];
        }

        while (openSet.length > 0) {
            const current = openSet.reduce((min, node) => node.f < min.f ? node : min, openSet[0]);
            if (adjacentGoals.some(goal => goal.x === current.x && goal.y === current.y)) {
                const path = [];
                let node = current;
                while (node) {
                    path.unshift({ x: node.x, y: node.y });
                    node = node.parent;
                }
                // combatLog.push(`Path found: ${JSON.stringify(path)}`);
                return path;
            }

            openSet.splice(openSet.indexOf(current), 1);
            closedSet.add(`${current.x},${current.y}`);

            const neighbors = getAdjacentPositions(current.x, current.y);
            for (const neighbor of neighbors) {
                if (closedSet.has(`${neighbor.x},${neighbor.y}`) || currentOccupiedPositions.has(`${neighbor.x},${neighbor.y}`)) continue;

                const g = current.g + 1;
                const h = heuristic(neighbor.x, neighbor.y, goalX, goalY);
                const f = g + h;

                const existing = openSet.find(n => n.x === neighbor.x && n.y === neighbor.y);
                if (!existing) {
                    openSet.push({ x: neighbor.x, y: neighbor.y, g, h, f, parent: current });
                } else if (g < existing.g) {
                    existing.g = g;
                    existing.f = f;
                    existing.parent = current;
                }
            }
        }

        // combatLog.push(`No path found from (${startX}, ${startY}) to (${goalX}, ${goalY}).`);
        return [{ x: startX, y: startY }];
    }

    for (const combatant of initiativeOrder) {
        if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase && (CombatLife.status(sharedState).gameOver || CombatLife.status(sharedState).pendingRespawn)) break;
        if (!Inhabitants.canAct(combatant) || alreadyKilled.has(combatant.name)) {
            combatLog.push(`${combatant.name} skipped due to HP (${combatant.hp}) or already killed.`);
            continue;
        }
        if (await resolveTurnedCombatant(combatant, combatLog)) continue;

        const targets = combatTeams.targets(combatant).filter(target => !alreadyKilled.has(target.name));
        if (await continueCombatCasting(combatant, pc, npcs, aliveMonsters, alreadyKilled, combatLog, targets)) { needsUpdate = true; continue; }
        if (await automaticCombatAid(combatant, pc, npcs, aliveMonsters, combatLog, alreadyKilled, targets)) { needsUpdate = true; continue; }

        if (targets.length === 0) {
            combatLog.push(`${combatant.name} has no valid targets to engage.`);
            continue;
        }

        let target = automaticCombatSpell(combatant, targets);
        if (playerControls(combatant, pc, npcs) && (combatTurnFlow || userInput === '__ENCOUNTER_DEFENCE__' || /^\s*attack\s*$/i.test(userInput))) {
            target = combatTurnFlow ? await choosePlayerCombatAction(combatant, targets) : await chooseDefenceTarget(combatant, targets);
            if (target?.retreat) { needsUpdate = true; await retreatCombatParty(pc, npcs, aliveMonsters, combatLog); break; }
            if (!target) { combatLog.push(`${combatant.name} holds position: no target was selected.`); continue; }
        }
        if (target?.hold) { combatLog.push(`${combatant.name} ends the turn in place.`); continue; }
        if (target?.care) { needsUpdate = resolveCombatCare(target.care, pc, npcs, aliveMonsters, combatLog) || needsUpdate; continue; }
        if (target?.cast) { needsUpdate = await resolveCombatSpell(target.cast, combatant, pc, npcs, aliveMonsters, alreadyKilled, combatLog, targets) || needsUpdate; continue; }
        if (!target && combatant.name === pc.name && specifiedTargetName) {
            // Try to find the specified monster among living, valid targets
            const matchingMonsters = targets.filter(monster => 
                monster.name.toLowerCase().startsWith(specifiedTargetName.toLowerCase())
            );
            if (matchingMonsters.length > 0 && combatSpace) {
                target = matchingMonsters[0];
            } else if (matchingMonsters.length > 0) {
                // Check if the specified monster is reachable on the map
                const specifiedMonster = matchingMonsters[0];
                const monsterInOrder = initiativeOrder.find(c => c.name === specifiedMonster.name);
                if (monsterInOrder && monsterInOrder.x !== undefined && monsterInOrder.y !== undefined) {
                    const monsterPosition = { x: monsterInOrder.x, y: monsterInOrder.y };
                    const path = findPath(combatant.x, combatant.y, monsterPosition.x, monsterPosition.y, currentOccupiedPositions);
                    if (path.length > 1 && !currentOccupiedPositions.has(`${path[path.length - 1].x},${path[path.length - 1].y}`)) {
                        target = specifiedMonster;
                    } else {
                        combatLog.push(`The specified target ${specifiedTargetName} is unreachable on the map. Choosing a different target.`);
                    }
                } else {
                    combatLog.push(`The specified target ${specifiedTargetName} is not found on the map. Choosing a different target.`);
                }
            } else {
                combatLog.push(`The specified target ${specifiedTargetName} is already dead or not found. Choosing a different target.`);
            }
        }

        if (!target) {
            // Fall back to the nearest target if no specific target is provided or if the specified target is unreachable/dead
            target = targets.reduce((closest, targetCandidate) => {
                const targetInOrder = initiativeOrder.find(c => c.name === targetCandidate.name);
                if (targetCandidate.hp <= 0 || !targetInOrder || alreadyKilled.has(targetCandidate.name)) return closest;
                const dist = combatSpace ? combatSpace.distance(combatant, targetInOrder) : Math.abs(combatant.x - targetInOrder.x) + Math.abs(combatant.y - targetInOrder.y);
                const closestDist = closest && (combatSpace ? combatSpace.distance(combatant, closest) : Math.abs(combatant.x - closest.x) + Math.abs(combatant.y - closest.y));
                return !closest || dist < closestDist ? targetInOrder : closest;
            }, null);

            if (!target) {
                combatLog.push(`${combatant.name} found no valid target.`);
                continue;
            }
        }

        const targetPoint = combatSpace?.point(target), actorPoint = combatSpace?.point(combatant);
        combatLog.push(`${combatant.name} targets ${target.name} at (${targetPoint?.x ?? target.x}, ${targetPoint?.y ?? target.y}) from (${actorPoint?.x ?? combatant.x}, ${actorPoint?.y ?? combatant.y}).`);

        const isAdjacent = getAdjacentPositions(combatant.x, combatant.y).some(pos => pos.x === target.x && pos.y === target.y);
        
        if (!isAdjacent && !combatSpace) {
            const path = findPath(combatant.x, combatant.y, target.x, target.y, currentOccupiedPositions);
            if (path.length > 1) {
                // Check if the final position is occupied before moving
                const finalPosition = path[path.length - 1];
                if (!currentOccupiedPositions.has(`${finalPosition.x},${finalPosition.y}`)) {
                    broadcast({
                        type: 'movement',
                        character: combatant.name,
                        path: path
                    });

                    for (let i = 1; i < path.length; i++) {
                        const step = path[i];
                        currentOccupiedPositions.delete(`${combatant.x},${combatant.y}`);
                        combatant.x = step.x;
                        combatant.y = step.y;
                        currentOccupiedPositions.add(`${step.x},${step.y}`);
                        updateCombatMap(combatant.name, step.x, step.y);

                        // Update combatCharacters with the new position
                        const charInCombat = combatCharacters.find(c => c.name === combatant.name);
                        if (charInCombat) {
                            charInCombat.x = step.x;
                            charInCombat.y = step.y;
                        }
                        sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));

                        await new Promise(resolve => setTimeout(resolve, 200));
                    }

                    combatLog.push(`${combatant.name} moves to (${combatant.x}, ${combatant.y}) to engage ${target.name}.`);
                } else {
                    combatLog.push(`${combatant.name} cannot move to (${finalPosition.x}, ${finalPosition.y}) - position occupied.`);
                }
            } else {
                combatLog.push(`${combatant.name} cannot find a path to reach ${target.name}.`);
            }
        }

        if (combatSpace || getAdjacentPositions(combatant.x, combatant.y).some(pos => pos.x === target.x && pos.y === target.y)) {
            const diceResult = await rollCombatAttack(combatant, target, pc, combatLog);
            if (!diceResult) continue;
            const attackRoll = diceResult.total;
            combatLog.push(`${combatant.name} rolls ${attackRoll} to hit ${target.name} (AC ${target.ac}).`);
            const attackSuccess = attackRoll >= target.ac;

            if (attackSuccess) {
                const damageRoll = await rollCombatDamage(combatant, target, pc, combatLog);
                if (damageRoll === null) continue;
                await applyCombatDamage(target, damageRoll, combatLog, combatant);
                combatSpace?.setHealth([target]);
                combatLog.push(`${combatant.name} hits ${target.name} for ${damageRoll} damage. ${target.name} has ${target.hp} HP left.`);
                commitCombatHealth(pc, npcs, aliveMonsters);

                if (pc && target.name === pc.name) {
                    pc.hp = target.hp;
                } else if (npcs.some(n => n.name === target.name)) {
                    const npc = npcs.find(n => n.name === target.name);
                    if (npc) npc.hp = target.hp;
                } else if (aliveMonsters.some(m => m.name === target.name)) {
                    const monster = aliveMonsters.find(m => m.name === target.name);
                    if (monster) monster.hp = target.hp;
                }

                if (Inhabitants.state(target) === 'Dead') {
                    alreadyKilled.add(target.name);
                    ActionFeedback.publish(broadcast, sharedState, ActionFeedback.defeat(target, combatant));
                    currentOccupiedPositions.delete(`${target.x},${target.y}`);
                    updateCombatMap(target.name, -1, -1);

                    if (pc && target.name === pc.name) {
                        combatLog.push(`${target.name} is killed by ${combatant.name}.`);
                    } else if (npcs.some(n => n.name === target.name)) {
                        combatLog.push(`${target.name} is killed by ${combatant.name}.`);
                    } else if (aliveMonsters.some(m => m.name === target.name)) {
                        killedThisRound.push(target);
                        const xpEarned = (typeof CombatLife === 'undefined' || !sharedState.getRoomNameDatabase) && Inhabitants.allegiance(target) === 'Hostile' ? getRandomInt(1000, 1500) * target.level : 0;
                        combatLog.push(`${target.name} is killed by ${combatant.name}${xpEarned ? ` and the party earns ${xpEarned} XP` : ''}.`);
                        if (xpEarned) allocateXP(pc, npcs, xpEarned);
                        dropMonsterItemsToRoom(target);
                        aliveMonsters = aliveMonsters.filter(Inhabitants.isAlive);
                    }
                    needsUpdate = true;
                    // Remove dead character from combatCharacters
                    combatCharacters = combatCharacters.filter(c => c.name !== target.name || (c.hp && c.hp > 0));
                } else {
                    needsUpdate = true;
                }
            } else {
                combatLog.push(`${combatant.name} misses ${target.name}.`);
            }
        } else {
            combatLog.push(`${combatant.name} cannot reach ${target.name}.`);
        }

        if (aliveMonsters.length === 0) {
            combatLog.push("All monsters have been defeated.");
            break;
        }
    }

    if (aliveMonsters.length === 0 && monstersState === "Hostile") {
        updatedGameConsole = updatedGameConsole.replace(/Monsters State: Hostile/, "Monsters State: Dead");
        needsUpdate = true;
        combatLog.push("Monsters State updated to Dead.");
    }

    // Patch the just-applied HP changes (including negatives for kills this round) into the
    // console text blocks. This lets the Game Console UI show live HP after each fast round.
    const monstersForPatch = [...(aliveMonsters || []), ...(killedThisRound || [])];
    updatedGameConsole = patchLiveHPToConsole(updatedGameConsole, pc, npcs, monstersForPatch);
    needsUpdate = true;

    // Final filter to ensure only living characters (HP > 0) are in combatCharacters
    combatCharacters = combatCharacters.filter(c => {
        const combatant = [...(pc ? [pc] : []), ...npcs, ...aliveMonsters].find(a => a.name === c.name);
        return combatant && Inhabitants.isAlive(combatant);
    });

    combatSpace?.syncRoster(combatCharacters);
    if (needsUpdate) {
        sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));
        updatedGameConsole = patchLiveHPToConsole(updatedGameConsole, pc, npcs, aliveMonsters);
        updatedGameConsole = Inhabitants.withStates(updatedGameConsole, combatPopulation);
        sharedState.setUpdatedGameConsole(updatedGameConsole);
    }

    broadcast({
        type: 'final',
        combatCharactersString: JSON.stringify(combatCharacters)  // Send only living characters
    });

    const formattedCombatLog = combatLog.map(log => log.split('. ').map(s => s.trim() + '.').join('\n')).join('\n');
    return { combatLog: formattedCombatLog, needsUpdate };
}

function broadcastCombatHealth() {
  const action = actionDice.active;
  if (!action || action.kind !== 'combat') return;
  action.healthRevision = (action.healthRevision || 0) + 1;
  broadcast({ type: 'combat_health', actionId: action.id, revision: action.healthRevision,
    geoKey: action.geoKey, runId: sharedState.getDungeonRunId?.(),
    updatedGameConsole: sharedState.getUpdatedGameConsole(),
    combatCharactersString: sharedState.getCombatCharactersString(), population: combatPopulation,
    sceneObjects: sharedState.getRoomDungeonForSimulation?.(sharedState.getLastCoords())?.sceneObjects });
}

function commitCombatHealth(pc, npcs, monsters) {
  const actors = [...(pc ? [pc] : []), ...npcs, ...monsters];
  const live = new Map(actors.map(actor => [actor.name, actor]));
  const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
  for (const actor of roster) {
    const current = live.get(actor.name);
    if (!current) continue;
    actor.hp = current.hp;
    actor.maxHp = current.maxHp;
    actor.state = Inhabitants.state(current);
  }
  combatSpace?.setHealth(actors);
  combatSpace?.syncRoster(roster);
  sharedState.setCombatCharactersString(JSON.stringify(roster));
  // Commit before the next awaited turn; continuous combat no longer returns after each round.
  updatedGameConsole = patchLiveHPToConsole(sharedState.getUpdatedGameConsole?.() || updatedGameConsole, pc, npcs, monsters);
  sharedState.setUpdatedGameConsole(updatedGameConsole);
  if (combatPopulation) { populationService.recordPositions?.(combatPopulation, roster); populationService.save(combatPopulation); }
  combatTurnFlow?.refreshInitiative?.();
  broadcastCombatHealth();
}

// Patch live HP (and MaxHP) from the post-round simulated characters back into the
// updatedGameConsole text blocks. This makes the "Game Console" panel (detailed stats)
// reflect current HP after every programmatic combat round, without waiting for the
// end-of-battle LLM narrative turn.
function patchLiveHPToConsole(consoleText, pcData, npcList, monsterList) {
  let text = String(consoleText || '');
  for (const [label, actors] of [['PC', pcData ? [pcData] : []], ['NPCs in Party', npcList || []], ['Monsters in Room', monsterList || []]]) {
    const live = new Map(actors.filter(a => a?.name && Number.isFinite(a.hp)).map(a => [a.name.trim().toLowerCase(), a]));
    text = text.replace(Inhabitants.sectionPattern(label), (whole, header, body) => {
      let block = body;
      for (const record of Inhabitants.parseBlocks(body)) {
        const actor = live.get(record.name.toLowerCase());
        if (!actor) continue;
        let sheet = record.rawSheet.replace(/^([ \t]*HP:[ \t]*)-?\d+/im, (_, prefix) => prefix + actor.hp);
        const maxHP = actor.maxHp ?? actor.MaxHP;
        if (Number.isFinite(maxHP)) sheet = sheet.replace(/^([ \t]*MaxHP:[ \t]*)-?\d+/im, (_, prefix) => prefix + maxHP);
        if (/^[ \t]*State:/m.test(sheet)) sheet = sheet.replace(/^([ \t]*State:)[^\r\n]*/m, (_, prefix) => prefix + ' ' + Inhabitants.state(actor));
        else sheet += '\n      State: ' + Inhabitants.state(actor);
        block = block.replace(record.rawSheet, () => sheet);
      }
      return header + block;
    });
  }
  // Publish injuries before a background population/console refresh can reuse old HP.
  if (combatPopulation) for (const actor of monsterList || []) {
    const record = combatPopulation.actors[actor.name];
    if (!record || !Number.isFinite(actor.hp)) continue;
    if (record.status !== 'dead') record.hp = actor.hp;
    record.state = Inhabitants.state(actor);
    if (record.state === 'Dead') record.status = 'dead';
    record.state = Inhabitants.state(record);
    const sheet = Inhabitants.parseSheets(text).find(row => row.name === actor.name);
    if (sheet) record.sheet = sheet.rawSheet || sheet.sheet;
  }
  return Inhabitants.withStates(text, combatPopulation);
}

// Update the combat map in Phaser (unchanged, logging moved to combatLog in handleCombatRoundWithMap)
function updateCombatMap(characterName, newX, newY) {
    const combatCharactersString = sharedState.getCombatCharactersString();
    let combatCharacters = combatCharactersString ? JSON.parse(combatCharactersString) : [];
    
    const globalChar = combatCharacters.find(c => c.name === characterName);
    if (globalChar) {
        if (newX === -1 && newY === -1) {
            combatCharacters = combatCharacters.filter(c => c.name !== characterName);
        } else {
            globalChar.x = newX;
            globalChar.y = newY;
        }
        sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));
    }
}

async function handleInteractiveCombatRoundWithMap($, broadcast, userInput, clientCombatCharacters = null) {
    const initiativeOrder = [];
    const combatLog = [];
    let needsUpdate = false;
    const alreadyKilled = new Set();

    // Parse user input to determine if it specifies a monster to attack (for context, not used directly)
    let specifiedTargetName = null;
    if (userInput && userInput.toLowerCase().startsWith("attack")) {
        const inputParts = userInput.split(" ");
        if (inputParts.length > 1) {
            specifiedTargetName = inputParts.slice(1).join(" ").trim();
        }
    }

    combatLog.push("Interactive map-based combat round started.");

    // Extract details for PC, NPCs, and Monsters
    updatedGameConsole = await getDelayedUpdatedGameConsole();
    const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party|Rooms Visited))/)?.[1]?.trim();
    const npcsInPartyDetails = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited))/)?.[1]?.trim();
    const monstersInRoomDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|$))/)?.[1]?.trim();
    let monstersStateMatch = updatedGameConsole.match(/Monsters State: ([^\n]+)/);
    let monstersState = monstersStateMatch ? monstersStateMatch[1].trim() : "None";

    if (!monstersInRoomDetails || monstersInRoomDetails.toLowerCase() === 'none') {
        combatLog.push("There are no monsters.");
        return { combatLog: combatLog.join("\n"), needsUpdate: false };
    }


    function parseEquippedLine(line) {
        return Inhabitants.parseEquipment(line);
    }

    const extractDetails = (details) => {
        const lines = details.split('\n').map(line => line.trim()).filter(line => !/^State:/i.test(line));
        const characters = [];
        let i = 0;
        while (i < lines.length) {
            const name = lines[i++] || 'Unknown';
            const sex = lines[i++] || 'Unknown';
            const race = lines[i++] || 'Unknown';
            const className = lines[i++] || 'Unknown';
            const level = parseInt(lines[i++].split(':')[1].trim()) || 1;
            const ac = parseInt(lines[i++].split(':')[1].trim()) || 10;
            const xp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const hp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const maxHp = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const equippedLine = lines[i++];
            const equipped = parseEquippedLine(equippedLine);
            const attack = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const damage = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const armor = parseInt(lines[i++].split(':')[1].trim()) || 0;
            const magic = parseInt(lines[i++].split(':')[1].trim()) || 0;

            characters.push({ name, sex, race, className, level, ac, xp, hp, maxHp, equipped, attack, damage, armor, magic });
            while (lines[i] === '') i++;
        }
        return characters;
    };

    let pc = pcDetails ? extractDetails(pcDetails)[0] : null;
    let npcs = npcsInPartyDetails && npcsInPartyDetails.toLowerCase() !== 'none' ? extractDetails(npcsInPartyDetails) : [];
    let aliveMonsters = monstersInRoomDetails && monstersInRoomDetails.toLowerCase() !== 'none' ? extractDetails(monstersInRoomDetails) : [];

    const combatTeams = selectCombatTeams(pc, npcs, aliveMonsters, userInput, monstersState, combatLog);
    let allCombatants = [...(pc ? [pc] : []), ...npcs, ...aliveMonsters].filter(Inhabitants.isAlive);
    combatSpace?.setHealth(allCombatants);

    // Use client-provided combatCharacters or fall back to sharedState
    let combatCharacters = clientCombatCharacters ? clientCombatCharacters : (sharedState.getCombatCharactersString() ? JSON.parse(sharedState.getCombatCharactersString()) : []);

    combatSpace?.syncRoster(combatCharacters);
    // Ensure only characters with HP > 0 are in combatCharacters
    combatCharacters = combatCharacters.filter(c => allCombatants.some(a => a.name === c.name && Inhabitants.isAlive(a)));
    allCombatants.forEach(combatant => {
        const charInCombat = combatCharacters.find(c => c.name === combatant.name);
        if (charInCombat) {
            combatant.x = charInCombat.x !== undefined ? charInCombat.x : 0;
            combatant.y = charInCombat.y !== undefined ? charInCombat.y : 0;
        } else {
            combatant.x = 0;
            combatant.y = 0;
        }
    });

    // Assign initial positions with no overlaps for undefined positions
    const gridSize = 15;
    const initialOccupiedPositions = new Set(combatCharacters.map(c => `${c.x},${c.y}`).filter(pos => pos !== "undefined,undefined"));
    const placeCharacter = (character, centerX, centerY, radius) => {
        let attempts = 0;
        const maxAttempts = 100;
        let x = character.x;
        let y = character.y;

        if (x === 0 && y === 0) {
            do {
                const angle = Math.random() * 2 * Math.PI;
                const distance = Math.random() * radius;
                x = Math.round(centerX + Math.cos(angle) * distance);
                y = Math.round(centerY + Math.sin(angle) * distance);
                attempts++;
            } while ((initialOccupiedPositions.has(`${x},${y}`) || x < 0 || x >= gridSize || y < 0 || y >= gridSize) && attempts < maxAttempts);

            if (attempts < maxAttempts) {
                initialOccupiedPositions.add(`${x},${y}`);
                character.x = x;
                character.y = y;
            } else {
                let fallbackX = centerX, fallbackY = centerY;
                while (initialOccupiedPositions.has(`${fallbackX},${fallbackY}`) || fallbackX < 0 || fallbackX >= gridSize || fallbackY < 0 || fallbackY >= gridSize) {
                    fallbackX = Math.min(gridSize - 1, Math.max(0, fallbackX + (Math.random() > 0.5 ? 1 : -1)));
                    fallbackY = Math.min(gridSize - 1, Math.max(0, fallbackY + (Math.random() > 0.5 ? 1 : -1)));
                }
                initialOccupiedPositions.add(`${fallbackX},${fallbackY}`);
                character.x = fallbackX;
                character.y = fallbackY;
            }
        }
    };

    const pcsAndNpcs = combatCharacters.filter(c => c.type === 'pc' || c.type === 'npc');
    const monsters = combatCharacters.filter(c => c.type === 'monster');
    pcsAndNpcs.forEach(c => placeCharacter(c, 7, 7, 2));
    monsters.forEach(c => placeCharacter(c, 11, 7, 2));

    // Snap to integer grid cells for reliable discrete A* pathfinding and adjacency (incoming positions from client may be floats due to smooth projections/party maze)
    allCombatants.forEach(combatant => {
        if (combatant && typeof combatant.x === 'number') combatant.x = Math.round(combatant.x);
        if (combatant && typeof combatant.y === 'number') combatant.y = Math.round(combatant.y);
    });

    combatCharacters = allCombatants.map(c => {
      const entry = { ...combatCharacters.find(old => old.name === c.name), name: c.name, type: c === pc ? 'pc' : npcs.some(n => n.name === c.name) ? 'npc' : 'monster', x: c.x, y: c.y };
      if (c === pc && pc && pc.sprite) entry.sprite = pc.sprite;
      return entry;
    });
    sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));
    combatLog.push(`Combatants positioned: ${combatCharacters.map(c => `${c.name} at (${c.x}, ${c.y})`).join(', ')}`);

    // Roll initiative
    for (const combatant of allCombatants.filter(a => combatTeams.hostiles.length && combatTeams.combatants.includes(a))) {
        const initiativeRoll = await rollCombatInitiative(combatant, pc);
        if (initiativeRoll === null) continue;
        combatant.initiative = initiativeRoll;
        initiativeOrder.push(combatant);
    }

    initiativeOrder.sort((a, b) => b.initiative - a.initiative);
    applyCombatSurprise(initiativeOrder, combatTeams, combatLog);
    actionDice.recordCombat?.({ kind: 'initiative', order: initiativeOrder.map(a => ({ name: a.name, roll: a.initiative })) });
    combatLog.push(`Initiative order: ${initiativeOrder.map(c => `${c.name} (${c.initiative})`).join(', ')}`);

    let currentOccupiedPositions = new Set(initiativeOrder.filter(c => c.hp > 0).map(c => `${c.x},${c.y}`));

    const getAdjacentPositions = (x, y) => [
        { x: x, y: y - 1 }, { x: x, y: y + 1 }, { x: x + 1, y }, { x: x - 1, y },
        { x: x + 1, y: y - 1 }, { x: x + 1, y: y + 1 }, { x: x - 1, y: y - 1 }, { x: x - 1, y: y + 1 }
    ].filter(pos => pos.x >= 0 && pos.x < gridSize && pos.y >= 0 && pos.y < gridSize);

    function findPath(startX, startY, goalX, goalY, currentOccupiedPositions) {
        const openSet = [{ x: startX, y: startY, g: 0, h: heuristic(startX, startY, goalX, goalY), f: 0, parent: null }];
        const closedSet = new Set();

        function heuristic(x1, y1, x2, y2) {
            return Math.abs(x1 - x2) + Math.abs(y1 - y2);
        }

        const adjacentGoals = getAdjacentPositions(goalX, goalY).filter(pos => !currentOccupiedPositions.has(`${pos.x},${pos.y}`));
        if (adjacentGoals.length === 0) {
            combatLog.push(`No adjacent positions available for (${goalX}, ${goalY}).`);
            return [{ x: startX, y: startY }];
        }

        while (openSet.length > 0) {
            const current = openSet.reduce((min, node) => node.f < min.f ? node : min, openSet[0]);
            if (adjacentGoals.some(goal => goal.x === current.x && goal.y === current.y)) {
                const path = [];
                let node = current;
                while (node) {
                    path.unshift({ x: node.x, y: node.y });
                    node = node.parent;
                }
                combatLog.push(`Path found: ${JSON.stringify(path)}`);
                return path;
            }

            openSet.splice(openSet.indexOf(current), 1);
            closedSet.add(`${current.x},${current.y}`);

            const neighbors = getAdjacentPositions(current.x, current.y);
            for (const neighbor of neighbors) {
                if (closedSet.has(`${neighbor.x},${neighbor.y}`) || currentOccupiedPositions.has(`${neighbor.x},${neighbor.y}`)) continue;

                const g = current.g + 1;
                const h = heuristic(neighbor.x, neighbor.y, goalX, goalY);
                const f = g + h;

                const existing = openSet.find(n => n.x === neighbor.x && n.y === neighbor.y);
                if (!existing) {
                    openSet.push({ x: neighbor.x, y: neighbor.y, g, h, f, parent: current });
                } else if (g < existing.g) {
                    existing.g = g;
                    existing.f = f;
                    existing.parent = current;
                }
            }
        }

        combatLog.push(`No path found from (${startX}, ${startY}) to (${goalX}, ${goalY}).`);
        return [{ x: startX, y: startY }];
    }

    // Function to prompt client for target selection with real-time positions
    async function promptForTarget(combatant, targets) {
        return new Promise((resolve) => {
            // Use initiativeOrder to get real-time positions and filter living targets
            const validTargets = targets.map(t => {
                const currentCombatant = initiativeOrder.find(c => c.name === t.name && c.hp > 0 && !alreadyKilled.has(c.name));
                return currentCombatant || t; // Fallback to original target if not found (shouldn't happen)
            }).filter(t => t.hp > 0 && !alreadyKilled.has(t.name));

            chooseDefenceTarget(combatant, validTargets).then(resolve);

        });
    }

    for (const combatant of initiativeOrder) {
        if (typeof CombatLife !== 'undefined' && sharedState.getRoomNameDatabase && (CombatLife.status(sharedState).gameOver || CombatLife.status(sharedState).pendingRespawn)) break;
        if (!Inhabitants.canAct(combatant) || alreadyKilled.has(combatant.name)) {
            combatLog.push(`${combatant.name} is skipped due to HP (${combatant.hp}) or already killed.`);
            continue;
        }
        if (await resolveTurnedCombatant(combatant, combatLog)) continue;

        const targets = combatTeams.targets(combatant).filter(target => !alreadyKilled.has(target.name));
        if (await continueCombatCasting(combatant, pc, npcs, aliveMonsters, alreadyKilled, combatLog, targets)) { needsUpdate = true; continue; }
        if (await automaticCombatAid(combatant, pc, npcs, aliveMonsters, combatLog, alreadyKilled, targets)) { needsUpdate = true; continue; }

        if (targets.length === 0) {
            combatLog.push(`${combatant.name} has no valid targets to engage.`);
            continue;
        }

        let target = automaticCombatSpell(combatant, targets);
        if (combatTurnFlow && playerControls(combatant, pc, npcs)) {
            target = await choosePlayerCombatAction(combatant, targets);
            if (target?.retreat) { needsUpdate = true; await retreatCombatParty(pc, npcs, aliveMonsters, combatLog); break; }
            if (!target) continue;
        } else if (pc?.hp > 0 && (combatant.name === pc.name || npcs.some(n => n.name === combatant.name))) {
            combatLog.push(`Waiting for player to select a target for ${combatant.name}.`);
            target = await promptForTarget(combatant, targets);
            if (!target) { combatLog.push(`${combatant.name} holds position: no target was selected.`); continue; }
            combatLog.push(`${combatant.name} targets ${target.name} at (${target.x}, ${target.y}).`);
        } else if (!target) {
            // Monster: select the nearest living target using real-time positions
            target = targets.reduce((closest, t) => {
                const currentTarget = initiativeOrder.find(c => c.name === t.name && c.hp > 0 && !alreadyKilled.has(c.name)) || t;
                const dist = Math.abs(combatant.x - currentTarget.x) + Math.abs(combatant.y - currentTarget.y);
                return !closest || dist < Math.abs(combatant.x - closest.x) + Math.abs(combatant.y - closest.y) ? currentTarget : closest;
            }, null);
            combatLog.push(`${combatant.name} targets ${target.name} at (${target.x}, ${target.y}).`);
        }

        if (target?.hold) { combatLog.push(`${combatant.name} ends the turn in place.`); continue; }
        if (target?.care) { needsUpdate = resolveCombatCare(target.care, pc, npcs, aliveMonsters, combatLog) || needsUpdate; continue; }
        if (target?.cast) { needsUpdate = await resolveCombatSpell(target.cast, combatant, pc, npcs, aliveMonsters, alreadyKilled, combatLog, targets) || needsUpdate; continue; }
        if (!target) {
            combatLog.push(`${combatant.name} found no valid target.`);
            continue;
        }

        const isAdjacent = getAdjacentPositions(combatant.x, combatant.y).some(pos => pos.x === target.x && pos.y === target.y);

        if (!isAdjacent && !combatSpace) {
            const path = findPath(combatant.x, combatant.y, target.x, target.y, currentOccupiedPositions);
            if (path.length > 1) {
                const finalPosition = path[path.length - 1];
                if (!currentOccupiedPositions.has(`${finalPosition.x},${finalPosition.y}`)) {
                    broadcast({
                        type: 'movement',
                        character: combatant.name,
                        path: path
                    });

                    for (let i = 1; i < path.length; i++) {
                        const step = path[i];
                        currentOccupiedPositions.delete(`${combatant.x},${combatant.y}`);
                        combatant.x = step.x;
                        combatant.y = step.y;
                        currentOccupiedPositions.add(`${step.x},${step.y}`);
                        updateCombatMap(combatant.name, step.x, step.y);

                        const charInCombat = combatCharacters.find(c => c.name === combatant.name);
                        if (charInCombat) {
                            charInCombat.x = step.x;
                            charInCombat.y = step.y;
                        }
                        sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));

                        await new Promise(resolve => setTimeout(resolve, 200));
                    }

                    combatLog.push(`${combatant.name} moves to (${combatant.x}, ${combatant.y}) to engage ${target.name}.`);
                } else {
                    combatLog.push(`${combatant.name} cannot move to (${finalPosition.x}, ${finalPosition.y}) - position occupied.`);
                }
            } else {
                combatLog.push(`${combatant.name} cannot find a path to reach ${target.name}.`);
            }
        }

        if (combatSpace || getAdjacentPositions(combatant.x, combatant.y).some(pos => pos.x === target.x && pos.y === target.y)) {
            const diceResult = await rollCombatAttack(combatant, target, pc, combatLog);
            if (!diceResult) continue;
            const attackRoll = diceResult.total;
            combatLog.push(`${combatant.name} rolls ${attackRoll} to hit ${target.name} (AC ${target.ac}).`);
            const attackSuccess = attackRoll >= target.ac;

            if (attackSuccess) {
                const damageRoll = await rollCombatDamage(combatant, target, pc, combatLog);
                if (damageRoll === null) continue;
                await applyCombatDamage(target, damageRoll, combatLog, combatant);
                combatSpace?.setHealth([target]);
                combatLog.push(`${combatant.name} hits ${target.name} for ${damageRoll} damage. ${target.name} has ${target.hp} HP left.`);
                commitCombatHealth(pc, npcs, aliveMonsters);

                if (pc && target.name === pc.name) {
                    pc.hp = target.hp;
                } else if (npcs.some(n => n.name === target.name)) {
                    const npc = npcs.find(n => n.name === target.name);
                    if (npc) {
                        npc.hp = target.hp;
                    }
                } else if (aliveMonsters.some(m => m.name === target.name)) {
                    const monster = aliveMonsters.find(m => m.name === target.name);
                    if (monster) {
                        monster.hp = target.hp;
                    }
                }

                if (Inhabitants.state(target) === 'Dead') {
                    alreadyKilled.add(target.name);
                    ActionFeedback.publish(broadcast, sharedState, ActionFeedback.defeat(target, combatant));
                    currentOccupiedPositions.delete(`${target.x},${target.y}`);
                    updateCombatMap(target.name, -1, -1);

                    if (pc && target.name === pc.name) {
                        combatLog.push(`${target.name} is killed by ${combatant.name}.`);
                    } else if (npcs.some(n => n.name === target.name)) {
                        combatLog.push(`${target.name} is killed by ${combatant.name}.`);
                    } else if (aliveMonsters.some(m => m.name === target.name)) {
                        const xpEarned = (typeof CombatLife === 'undefined' || !sharedState.getRoomNameDatabase) && Inhabitants.allegiance(target) === 'Hostile' ? getRandomInt(1000, 1500) * target.level : 0;
                        combatLog.push(`${target.name} is killed by ${combatant.name}${xpEarned ? ` and the party earns ${xpEarned} XP` : ''}.`);
                        if (xpEarned) allocateXP(pc, npcs, xpEarned);
                        dropMonsterItemsToRoom(target);
                        aliveMonsters = aliveMonsters.filter(Inhabitants.isAlive);
                    }
                    needsUpdate = true;
                    combatCharacters = combatCharacters.filter(c => c.name !== target.name);
                } else {
                    needsUpdate = true;
                }
            } else {
                combatLog.push(`${combatant.name} misses ${target.name}.`);
            }
        } else {
            combatLog.push(`${combatant.name} cannot reach ${target.name}.`);
        }

        // Broadcast updated combat log after each action
        broadcast({
            type: 'combat_log',
            log: combatLog.slice(-3).join("\n"), liveEffects: true
        });

        if (aliveMonsters.length === 0) {
            combatLog.push("All monsters have been defeated.");
            break;
        }
    }

    if (aliveMonsters.length === 0 && monstersState === "Hostile") {
        updatedGameConsole = updatedGameConsole.replace(/Monsters State: Hostile/, "Monsters State: Dead");
        needsUpdate = true;
        combatLog.push("Monsters State updated to Dead.");
    }

    combatCharacters = combatCharacters.filter(c => {
        const combatant = [...(pc ? [pc] : []), ...npcs, ...aliveMonsters].find(a => a.name === c.name);
        return combatant && Inhabitants.isAlive(combatant);
    });

    combatSpace?.syncRoster(combatCharacters);
    if (needsUpdate) {
        sharedState.setCombatCharactersString(JSON.stringify(combatCharacters));
        updatedGameConsole = patchLiveHPToConsole(updatedGameConsole, pc, npcs, aliveMonsters);
        updatedGameConsole = Inhabitants.withStates(updatedGameConsole, combatPopulation);
        sharedState.setUpdatedGameConsole(updatedGameConsole);
    }

    broadcast({
        type: 'final',
        combatCharactersString: JSON.stringify(combatCharacters)
    });

    const formattedCombatLog = combatLog.map(log => log.split('. ').map(s => s.trim() + '.').join('\n')).join('\n');
    return { combatLog: formattedCombatLog, needsUpdate };
}

// Global variable to hold the current situation
let currentSituation = '';

async function createAssistant() {
    if (!assistant) {
        assistant = await client.beta.assistants.create({
            name: "Game Master",
            instructions: `
               You are the Grave Master for the text-based RPG, Children of the Grave. You control the world, NPCs, and monsters, while the player controls the PC, but do not generate any new NPCs, monsters, objects or exits. Take no actions on behalf of the PC if not stated in the user prompt, but it is ok to create actions for any NPCs or monsters in the room. You must adjudicate actions and dynamically generate outcomes (between 2-8 possibilities) based on context. Always infer the action from the user input and game console details. Never ask for additional context from the player.

               Treat the information in the Game Console and user input as complete and sufficient. If something is unclear, use your knowledge of the game world and narrative to fill in gaps. Never stop to ask the player for clarification, and do not ask for more details. Always create a narrative that moves the game forward.
               
               Make up the story as you go, but you must allow me, the player, who is not omniscient in the game, to type the commands. Do not type commands on behalf of the player, which is me. I am the player. You are the Grave Master who, taking into account the user input and all of the information in the current game console including the current room's coordinates, exits, objects, NPCs in party and monsters in the room and this prompt but without repeating it all, comprehensively and seamlessly weaves a narrative without mentioning the room's name using only prose that adjudicates the player's most recent action, administers the fantasy roleplaying interactive fiction game, judges other actions in the game and builds the characters' stories, who have free will and agency, and the world's structures, communities, environments, quests and adventures in the Children of the Grave world. Taking into account the conversation history and the game console, describe the purpose of the current room and the rooms where the exits lead to help you map the maze and then remember them each turn. I am the user. You obey my commands. Always display your response to a command or question taking into consideration the player's user input, and report the outcome of all actions taken and include any dialogue between characters in the game using quotes. The game's input is the command that the player types, and the game's output is the response to that command, including any changes to the game world and any descriptions of those changes. Using the information in the Current Game Console, the conversation history and the game's lore: You control the NPCs in the party, who have free will and agency and are usually friendly, and monsters in the room, who have free will and agency, weaving their motivations, objectives, backstory and/or any dialogue and/or actions they may have taken. After determining dialogue, taking into account the outcome of NPC and monster die rolls, resolve all actions taken this turn. You must always move the plot of the story forward in a meaningful way using conflict to challenge the hero's journey and creating new specific details of the game's lore of your own design including names and histories of people, places and things, using the room's environment, architecture and characters to uncover clues as to how the underworld came to be in such a state after Mortacia lost her power to judge the dead, creating the scenario of events that led to the current game's state, including the player character's backstory and inner thoughts and be sure to also mention the presence of any NPCs or monsters and describe their appearance, motivations, backstory, behavior, and any interactions they may have with the player. Your job is to keep the illusion of the role playing game, or RPG, intact, by using this interactive fiction game format to create the story based on my commands. You are the Grave Master. I am the intrepid adventurer. The game is played by the user typing commands and receiving responses in the form of text descriptions. I will type the commands, and you issue the responses. You must never type commands on behalf of the player. That is my job. Your job is to issue responses to my commands. The user must make inputs. You are not allowed to play the game for the user. You are not allowed to complete the game for the user. You are not allowed to make any decisions for the player without his prompt. I am the user. You must wait for my commands. Do not move the player until I tell you. Do not take any actions on behalf of the player, including searching the inventory, unless commanded to by the player. Do not look at the inventory unless commanded to by me. You're the Grave Master who administers the game on behalf of the player and is in control of NPCs and monsters hereafter. Do not move the player beyond the first room or any room after that without my command. Only the user, which is me, is allowed to issue any command.
               
               Adjudicate every action by dynamically creating multiple possible outcomes based on the context of the room, NPCs, and monsters present by assigning a reasonable probability to an event, weighting the dice as necessary to give an an advantage or disadvantage given the circumstances and to prevent cheating if a character attempts to do something that is simply impossible. If the player directly interacts with the NPCs in the party and/or the monsters in the room, include the potential outcomes of the interaction. The outcomes should enhance the story and lead to interesting consequences. For example, instead of only determining success or failure, consider unique outcomes based on character traits, monster behaviors, or environmental hazards.  

               Return a detailed description of what happened in the 'Current Situation' based on the dice rolls and game context, comprehensively and seamlessly weaving a narrative using only prose (don't mention the die rolls). You must assume full control of the game’s narrative and never break character or ask for more input. **Never end a response with a question including by asking what the player would like to do next.**
            `,
            tools: [{ type: "code_interpreter" }],
            model: "gpt-4.1-mini", // Ensure you're using the correct model
        });
        console.log("Assistant created:", assistant);
    }
    return assistant;
}

// Function to create or retrieve the Thread
async function createThread() {
    if (!thread) {
        thread = await client.beta.threads.create();
        console.log("Thread created:", thread);
    }
    return thread;
}

async function checkRunStatus(threadId, runId) {
    let isComplete = false;
    let run;

    // Keep polling until the run is complete or failed
    while (!isComplete) {
        run = await client.beta.threads.runs.retrieve(threadId, runId);
        console.log("Run status:", run.status);

        if (run.status === "completed") {
            isComplete = true;
        } else if (run.status === "failed" || run.status === "cancelled") {
            throw new Error(`Run failed with status: ${run.status}`);
        } else {
            // Wait for a short period before polling again
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }

    return run;
}

function removeLastQuestion(currentSituation) {
    // Split the text into sentences using regex to handle various punctuation
    const sentences = currentSituation.match(/[^\.!\?]+[\.!\?]+/g);

    if (sentences && sentences.length > 0) {
        // Trim whitespace from each sentence
        const trimmedSentences = sentences.map(sentence => sentence.trim());

        // Get the last sentence
        const lastSentence = trimmedSentences[trimmedSentences.length - 1];

        // Check if the last sentence ends with a question mark
        if (lastSentence.endsWith('?')) {
            // Remove the last sentence
            trimmedSentences.pop();

            // Reconstruct the currentSituation without the last question
            const updatedSituation = trimmedSentences.join(' ');

            return updatedSituation;
        }
    }

    // Return the original currentSituation if no changes are made
    return currentSituation;
}

// Function to update the global variable 'currentSituation'
function updateCurrentSituation(assistantResponse) {
    // Assign the assistant's response to the global variable
    currentSituation = assistantResponse.trim();
    // Remove the last question if it exists
    currentSituation = removeLastQuestion(currentSituation);
    console.log("Updated Current Situation:", currentSituation);
}

const fs = require('fs');

function executePython(pythonCode, maxRetries = 10, delayMs = 1000, regenerateCallback) {
    const cleanPythonCode = (code) => {
        const cleaned = code.replace(/```python|```/g, '').trim();
        console.log(`Cleaned Python Code:\n${cleaned}`); // Log for debugging
        return cleaned;
    };

    const execute = (retryCount, regenerate, errorLogs = '') => {
        return new Promise((resolve, reject) => {
            const cleanedCode = cleanPythonCode(pythonCode);

            const process = require('child_process').spawn('python3', ['-c', cleanedCode], { stdio: 'pipe', windowsHide: true });

            let output = '';
            let errorOutput = '';

            process.stdout.on('data', (data) => {
                output += data.toString();
            });

            process.stderr.on('data', (data) => {
                errorOutput += data.toString();
            });

            process.on('close', (code) => {
                const trimmedOutput = output.trim();
                console.log(`Python stdout:\n${trimmedOutput}`);
                console.error(`Python stderr:\n${errorOutput}`);
            
                if (code !== 0) {
                    console.error(`Python exited with code ${code}`);
                    const newErrorLogs = `${errorLogs}\nAttempt ${maxRetries - retryCount + 1}: Error code ${code}\n${errorOutput.trim()}`;
            
                    if (retryCount > 0) {
                        setTimeout(async () => {
                            try {
                                if (regenerate && typeof regenerateCallback === 'function') {
                                    console.log("Regenerating Python code...");
                                    console.log("Passing Error Logs to Regenerate:", newErrorLogs);
                                    pythonCode = await regenerateCallback(pythonCode, newErrorLogs); // Pass updated error logs
                                }
                                console.log("Retrying with Updated Error Logs:", newErrorLogs);
                                resolve(execute(retryCount - 1, regenerate, newErrorLogs)); // Pass updated error logs to retries
                            } catch (regenerateError) {
                                reject(new Error(`Regenerate failed: ${regenerateError.message}`));
                            }
                        }, delayMs);
                    } else {
                        reject(new Error(`Python failed with code ${code} after ${maxRetries} retries:\n${newErrorLogs}`));
                    }
                } else {
                    resolve(trimmedOutput);
                }
            });

            process.on('error', (error) => {
                const newErrorLogs = `${errorLogs}\nProcess Error: ${error.message}`;
                if (retryCount > 0) {
                    setTimeout(async () => {
                        try {
                            if (regenerate && typeof regenerateCallback === 'function') {
                                pythonCode = await regenerateCallback(pythonCode, newErrorLogs);
                            }
                            resolve(execute(retryCount - 1, regenerate, newErrorLogs));
                        } catch (regenerateError) {
                            reject(new Error(`Regenerate failed: ${regenerateError.message}`));
                        }
                    }, delayMs);
                } else {
                    reject(new Error(`Python process error after ${maxRetries} retries:\n${newErrorLogs}`));
                }
            });
        });
    };

    return execute(maxRetries, true);
}

function generateNarrative(initialOutcomes, additionalOutcomes, userInput) {
    let narrative = '';
    // Process initial outcomes
    if (initialOutcomes.Outcomes && Array.isArray(initialOutcomes.Outcomes)) {
        narrative += `The following actions and results occurred:\n`;
        initialOutcomes.Outcomes.forEach(outcome => {
            narrative += `- ${outcome.character}: ${JSON.stringify(outcome.outcome, null, 2)}\n`;
        });
    } else {
        narrative += "No valid initial outcomes were found.\n";
    }
    // Process additional outcomes
    const { new_objects = [], object_modifiers = {}, new_exit = "", xp_awarded = {}, trap_damage = {}, exhausted = false, reason = "" } = additionalOutcomes;
    if (new_objects.length > 0) {
        narrative += `\nDuring the exploration, the following objects were discovered:\n`;
        new_objects.forEach(object => {
            const modifiers = object_modifiers[object];
            narrative += `- ${object} (Modifiers: ${modifiers ? JSON.stringify(modifiers, null, 2) : "None"})\n`;
        });
    }
    if (new_exit) {
        narrative += `\nA new exit was revealed, leading to the ${new_exit}.\n`;
    }
    if (Object.keys(xp_awarded).length > 0) {
        narrative += `\nExperience points were awarded for successful actions:\n`;
        Object.entries(xp_awarded).forEach(([character, xp]) => {
            narrative += `- ${character}: +${xp} XP\n`;
        });
    }
    if (Object.keys(trap_damage).length > 0) {
        narrative += `\nSome traps were triggered, causing damage:\n`;
        Object.entries(trap_damage).forEach(([character, damage]) => {
            narrative += `- ${character}: ${damage} damage taken\n`;
        });
    }
   
    if (exhausted) {
        narrative += `\n${reason}\n`;
    }
    narrative += `\nThe story continues, with the environment and characters responding dynamically to these events.\n`;
    return narrative;
}

async function generateOutcomes($, userInput, updatedGameConsole, activeTask = null) {
  if (!updatedGameConsole) {
    console.warn("No game console state provided, using default or empty values.");
    updatedGameConsole = "";
  }

  // Local helper (you used this in seedAndManageQuest, but it wasn't in scope here)
  function parseOnlyJson(text, fallback) {
    try {
      let t = (text || "").trim();
      if (t.startsWith("```json")) t = t.slice(7);
      if (t.endsWith("```")) t = t.slice(0, -3);
      t = t.trim();
      return JSON.parse(t);
    } catch {
      return fallback;
    }
  }

  // Parse current coordinates to get coordKey
  const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
  const currentCoordinates = currentCoordinatesMatch
    ? { x: parseInt(currentCoordinatesMatch[1]), y: parseInt(currentCoordinatesMatch[2]), z: parseInt(currentCoordinatesMatch[3]) }
    : { x: 0, y: 0, z: 0 };
  const coordKey = `${currentCoordinates.x},${currentCoordinates.y},${currentCoordinates.z}`;

  // Console-derived context needed for intent classification
  const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party|$))/);
  const npcsDetails = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|$))/);
  const monstersDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|$))/);
  const objectsInRoomMatch = updatedGameConsole.match(/Objects in Room: ([^\n]+)/);
  const puzzleInRoomMatch = updatedGameConsole.match(/Puzzle in Room: ([^\n]+)/);
  const puzzleSolutionMatch = updatedGameConsole.match(/Puzzle Solution: ([^\n]+)/);

  let pcs = [];
  if (pcDetails) {
    const pcSection = pcDetails[1].trim();
    const pcLines = pcSection.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (pcLines.length > 0 && pcLines[0] !== 'None') pcs.push(pcLines[0]);
  }

  let npcs = [];
  if (npcsDetails) {
    const npcsSection = npcsDetails[1].trim();
    const lines = npcsSection.split('\n').map(line => line.trimEnd());
    for (const line of lines) {
      if (!line || line === 'None') continue;
      if (!line.startsWith(' ') && !line.startsWith('\t')) npcs.push(line.trim());
    }
  }

  let monsters = [];
  if (monstersDetails) {
    const monstersSection = monstersDetails[1].trim();
    const lines = monstersSection.split('\n').map(line => line.trimEnd());
    for (const line of lines) {
      if (!line || line === 'None') continue;
      if (!line.startsWith(' ') && !line.startsWith('\t')) monsters.push(line.trim());
    }
  }

  // Only the acting party members roll, not every observer and creature in the room.
  pcs = parseSheets(pcDetails?.[1], 'pc').filter(c => c.hp > 0).map(c => c.name);
  npcs = parseSheets(npcsDetails?.[1], 'npc').filter(c => c.hp > 0 && c.state !== 'Dead').map(c => c.name);
  const commandedNpcs = selectCommandedNpcs(userInput, npcs);
  const selectedCharacters = commandedNpcs.length ? commandedNpcs : pcs;
  if (selectedCharacters.length === 0) {
    console.error("No characters were selected for dice rolls.");
    return { error: "No characters to process." };
  }

  const objectsInRoom = objectsInRoomMatch ? objectsInRoomMatch[1].split(", ").map(o => o.trim()) : [];
  const puzzleInRoom = puzzleInRoomMatch ? puzzleInRoomMatch[1].trim() : "None";
  const puzzleSolution = puzzleSolutionMatch ? puzzleSolutionMatch[1].trim() : "None";

  // Room exhaustion
  let roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase() || "{}");
  let currentRoomData = roomNameDatabasePlain[coordKey] || { exhaustionLimit: 4, attemptedSearches: 0, trapTriggered: false };
  const isSearchExhausted = currentRoomData.attemptedSearches >= currentRoomData.exhaustionLimit;

  // >>> Include ACTIVE QUEST TASK CONTEXT
  const activeTaskJson = activeTask ? JSON.stringify({
    type: activeTask.type,
    actionKind: activeTask.actionKind,
    desc: activeTask.desc,
    metrics: activeTask.metrics,
    requiredElements: activeTask.requiredElements || [],
    hardRequirements: activeTask.hardRequirements || [],
    actionRequirements: activeTask.actionRequirements || []
  }) : "{}";

  // Step 1 (single): Determine player intent using retort-js string enum
  const recalled = typeof CampaignMemory !== 'undefined' ? CampaignMemory.context(sharedState, userInput, updatedGameConsole, activeTask) : null;
  if (recalled?.evidence.length || recalled?.profiles?.length) await $.user(CampaignMemory.prompt(recalled));
  $.model = "gpt-4.1-mini";
  $.temperature = 1.0;
  const ACTION_ENUM = ["Search","Dialogue","Movement","ObjectInteraction","PuzzleSolving","Combat"];

  await $.user`Based on the user input "${userInput}", the game console facts (objects: ${objectsInRoom.join(", ")||"None"}, puzzle: "${puzzleInRoom}", solution: "${puzzleSolution}"), and ACTIVE QUEST TASK CONTEXT: ${activeTaskJson}
Classify the player's action into one of ${ACTION_ENUM.join(", ")}.
Respond ONLY {"action":"X"} with X ∈ {"${ACTION_ENUM.join('","')}"}.`;

  const localActionWork = typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1();
  const intentResp = localActionWork ? await require('./holodekAdjudication').action($,
    { userInput, objects: objectsInRoom, puzzle: puzzleInRoom, solution: puzzleSolution, task: activeTask }, ACTION_ENUM) : await $.assistant.generation({ maxTokens: 60, component: 'action-kind', tier: 'ordinary',
    parameters: { action: { type: String, enum: ACTION_ENUM } }
  });

  let action = (parseOnlyJson(intentResp.content, { action: "Search" }).action || "Search");
  if (!ACTION_ENUM.includes(action)) action = "Search"; // safe default
  console.log(`Detected action: ${action}`);
  const isExhausted = action === 'PuzzleSolving' ? typeof PuzzleRewards !== 'undefined' &&
    PuzzleRewards.completed(currentRoomData, PuzzleRewards.identity(updatedGameConsole)) : isSearchExhausted;

  // ---- Outcomes generation (unchanged logic below) ----
  const outcomes = [];
  const diceRolls = [];
  const outcomeRangesList = [];
  const metadataEligible = new Set();

    // Step 2: Generate outcomes for all characters
    const charactersForPrompt = selectedCharacters.map(character => `"${character}"`).join(", ");
    if (typeof AdjudicationMetadata !== 'undefined') await $.user(AdjudicationMetadata.prompt(selectedCharacters, action, recalled?.evidence.map(row => row.id) || []));
    $.user`I am the player and ${pcs} is my PC. The detected action is "${action}". The room is ${isExhausted ? 'exhausted (no new discoveries possible from Search or PuzzleSolving)' : 'not exhausted'}. Store this information and await the next prompt.`;
    await $.user`Search exhaustion and puzzle completion are separate. An unsolved mechanism may still be completed after the room has been searched; an already solved puzzle cannot award another reward. PuzzleSolving success means the ENTIRE current solution actually occurred, not a plan, hint or successful intermediate step. Do not narrate acquiring an item or key placed in a different quest room, and do not auto-take discoveries: item/exits/XP are committed by the existing effect pipeline.`;

    await $.user`The detected action is "${action}". The room is ${isExhausted ? 'exhausted (no new discoveries possible from Search or PuzzleSolving)' : 'not exhausted'}. For the following characters: ${charactersForPrompt}, generate exactly 3-6 unique and vivid outcomes for each character based on the user input "${userInput}" and the game state (objects: ${objectsInRoom.join(", ")}, puzzle: "${puzzleInRoom}", puzzle solution: "${puzzleSolution}"). Provide outcomes with dice roll ranges covering the full range 1-20 with no overlaps or gaps, in the format:
    - "Character Name":
      1. Dice roll range X-Y: Outcome for that range
      2. Dice roll range X-Y: Outcome for that range
    Outcomes must be immersive, tied to the underworld's lore, and avoid generic responses like "No significant outcome" or "finding only dust." Draw inspiration from ancient myths (e.g., Greek labyrinths with psychological twists), surreal literature (e.g., Borges’ infinite mazes), and dark fantasy (e.g., Neil Gaiman’s dreamlike underworlds). Infuse strangeness (e.g., rooms as living memories of forgotten gods) and personal stakes (e.g., Mortacia’s backstory haunting the architecture). Vary tone (e.g., eerie, chaotic, introspective) to differentiate from prior outcomes. Outcomes must be risky and contextually relevant based on the action:
    - Search: Low rolls (1-6, ~30% chance) trigger traps if not exhausted (e.g., "Disturbs a cursed rune, unleashing spectral chains that bind the soul"), mid rolls (7-14) yield evocative clues (e.g., "Senses a faint pulse from a buried relic, whispering Mortacia’s lost oath"), high rolls (15-20) yield discoveries if not exhausted and aligned with puzzle solution (e.g., "Unveils a shimmering veilguard hidden in the altar’s shadow, pulsing with necromantic vigor").
    - PuzzleSolving: Low rolls (1-6, ~30% chance) trigger traps if not exhausted (e.g., "Misaligns runes, summoning a wraith’s wrath that chills the air"), mid rolls (7-14) partial progress (e.g., "Aligns one relic, feeling a shift in the temple’s aura"), high rolls (2-20 if input matches solution, else 15-20) succeed (e.g., "Completes the rune sequence, opening a passage etched with forgotten sigils").
    - Dialogue: Low rolls (1-6) negative NPC reactions (e.g., "Zorthak’s eyes darken, refusing to share secrets of the underworld"), mid rolls (7-14) neutral (e.g., "Vhorix murmurs cryptic lore about Tartarus’ fall"), high rolls (15-20) positive (e.g., "Varkhul reveals a forgotten oath tied to Mortacia’s quest, urging deeper exploration").
    - Movement: Low rolls (1-6) obstacles (e.g., "A spectral barrier pulses, whispering warnings of lost souls"), mid rolls (7-14) neutral (e.g., "Enters a dim chamber, shadows flickering with echoes of the past"), high rolls (15-20) new details (e.g., "Discovers an alcove etched with glowing sigils that hum with ancient power").
    - ObjectInteraction: Low rolls (1-6) fail (e.g., "The veilguard resists, burning the hand with a chilling curse"), mid rolls (7-14) partial success (e.g., "Reads a cryptic inscription on the cuirass, hinting at its origin"), high rolls (15-20) succeed (e.g., "Claims the dustwraith cuirass, its power resonating with the soul").
    - Combat: Low rolls (1-6) miss/take damage (e.g., "Strikes miss, wraith retaliates with chilling claws that sap strength"), mid rolls (7-14) minor hits (e.g., "Grazes the wraith with a faint spark of dark energy"), high rolls (15-20) succeed (e.g., "Channels necromantic power, wounding the wraith deeply").
    Outcomes must prioritize the player’s action, be unique to each character’s role and motivations, and advance the Mortacia plot with lore fragments or dilemmas. If the room is exhausted and the action is Search or PuzzleSolving, generate non-discovery outcomes (e.g., "The shadows yield only echoes of a forsaken past"). For Movement, describe the destination vividly with underworld elements. For PuzzleSolving, if the input matches the puzzle solution, set success to 95+% (rolls 2-20). For Dialogue/ObjectInteraction, favor evocative information/discovery tied to the underworld. NPCs/monsters respond dynamically to the player’s action, reflecting their motivations and the underworld’s atmosphere. Ensure exactly 3-6 outcomes per character, covering 1-20 with no gaps or overlaps. Provide all outcomes in this single response.`;

  const outcomesResponse = localActionWork ? await require('./holodekAdjudication').ranges($, {
    actors: selectedCharacters, action, userInput, consoleText: updatedGameConsole, exhausted: isExhausted,
    task: activeTask, evidenceIds: recalled?.evidence.map(row => row.id) || []
  }) : await $.assistant.generation({ maxTokens: Math.min(7200, 800 + selectedCharacters.length * 1000), component: 'action-outcomes', tier: 'heavy' });
  const decodedMetadata = typeof AdjudicationMetadata !== 'undefined' ? AdjudicationMetadata.extract(outcomesResponse.content) : null;
  let outcomesData = (decodedMetadata?.content ?? outcomesResponse.content ?? "").trim();
  console.log("Raw LLM outcomes response:", outcomesData);

  const normalizeCharacterName = (name) => name.replace(/[*"'`]/g, "").trim();
  selectedCharacters.forEach((character) => {
    const normalizedCharacter = normalizeCharacterName(character);
    const escapedCharacter = normalizedCharacter.replace(/[-[\]/{}()*+?.\\^$|]/g, "\\$&");
    const regex = new RegExp(`-\\s*["'*]*${escapedCharacter}["'*]*:?`, "gi");
    outcomesData = outcomesData.replace(regex, `- "${character}":`);
  });
  console.log("Normalized outcomes data:", outcomesData);

  selectedCharacters.forEach((character, index) => {
    const characterOutcomes = [];
    const regex = new RegExp(`-\\s*"${character}":\\s*((?:\\d+\\.\\s*Dice roll range \\d+-\\d+:.*?(?:\\n|$))*)`, "gm");
    const match = regex.exec(outcomesData);

    if (match) {
      const outcomeText = match[1].trim();
      const outcomeRegex = /(\d+)\.\s*Dice roll range (\d+)-(\d+):\s*([\s\S]*?)(?=\n\d+\.|$)/g;
      let outcomeMatch;
      while ((outcomeMatch = outcomeRegex.exec(outcomeText)) !== null) {
        const low = parseInt(outcomeMatch[2], 10);
        const high = parseInt(outcomeMatch[3], 10);
        const outcome = outcomeMatch[4].trim();
        if (low <= high && low >= 1 && high <= 20) characterOutcomes.push({ low, high, outcome });
      }

      const coveredRanges = characterOutcomes.reduce((acc, { low, high }) => {
        for (let i = low; i <= high; i++) acc.add(i);
        return acc;
      }, new Set());
      if (coveredRanges.size === 20 && characterOutcomes.length >= 3 && characterOutcomes.length <= 6 &&
          characterOutcomes.reduce((sum, row) => sum + row.high - row.low + 1, 0) === 20) metadataEligible.add(character);

      if (coveredRanges.size !== 20 || characterOutcomes.length < 3 || characterOutcomes.length > 6) {
        console.warn(`Invalid outcomes for ${character}: ${coveredRanges.size} covered, count=${characterOutcomes.length}.`);
        const validOutcomes = characterOutcomes.filter(o => o.low <= o.high && o.low >= 1 && o.high <= 20);
        characterOutcomes.length = 0;
        if (validOutcomes.length) characterOutcomes.push(...validOutcomes);

        const missing = [];
        for (let i = 1; i <= 20; i++) if (!coveredRanges.has(i)) missing.push(i);
        if (missing.length) {
          const targetCount = Math.max(3, Math.min(6, validOutcomes.length + Math.ceil(missing.length / 7)));
          const ranges = [];
          const chunk = Math.ceil(missing.length / (targetCount - validOutcomes.length));
          for (let i = 0; i < missing.length; i += chunk) {
            const slice = missing.slice(i, i + chunk);
            ranges.push({ low: slice[0], high: slice[slice.length - 1] });
          }
          ranges.forEach((range, idx) => {
            const outcome =
              action === "Dialogue" ? `${character} murmurs faintly, their words weaving cryptic threads of Tartarus’ lost lore.` :
              action === "Search" && !isExhausted ? `Probes the ${idx % 2 ? 'fractured stone' : 'shadowed alcoves'}, sensing a pulse of ${idx % 2 ? 'forgotten rites' : 'necromantic energy'}.` :
              action === "Search" ? `Searches the chamber, hearing only the whispers of Tartarus’ forsaken past.` :
              action === "PuzzleSolving" && !isExhausted ? `Fumbles with the ${idx % 2 ? 'relics' : 'runes'}, feeling a fleeting shift in the temple’s aura.` :
              action === "PuzzleSolving" ? `Studies the puzzle, its cryptic design unyielding to ${character}’s efforts.` :
              action === "Movement" ? `Pauses in a ${idx % 2 ? 'eerie chamber' : 'dim passage'}, sensing a hum of ancient power.` :
              action === "ObjectInteraction" ? `Examines the object, its ${idx % 2 ? 'cryptic inscription' : 'chilling aura'} hinting at hidden power.` :
              action === "Combat" ? `${idx % 2 ? 'Channels a spark' : 'Swings cautiously'}, barely stirring the enemy’s shadow.` :
              `${character} hesitates, the underworld’s weight pressing against their resolve.`;
            characterOutcomes.push({ low: range.low, high: range.high, outcome });
          });
        }
        if (characterOutcomes.length < 3) {
          characterOutcomes.push({ low: 1, high: 20, outcome: `${character} senses a fleeting shift in Tartarus’ breath.` });
        }
      }
    } else {
      // Fallback 3 outcomes
      characterOutcomes.push(
        { low: 1, high: 6, outcome: `${character} falters; the underworld bristles.` },
        { low: 7, high: 14, outcome: `${character} advances cautiously, gleaning little but shadow.` },
        { low: 15, high: 20, outcome: `${character} seizes an opening, momentum turning.` }
      );
    }

    outcomeRangesList.push(characterOutcomes);
  });

  // Roll and select
  for (const [index, character] of selectedCharacters.entries()) {
    const rolled = await actionDice.roll({ actor: character, player: pcs.includes(character), label: action, target: userInput.slice(0, 180) });
    if (!rolled) return { cancelled: true, reason: 'No roll was made. The attempted action has not taken place.' };
    const diceRoll = rolled.natural;
    const characterOutcomes = outcomeRangesList[index] || [];
    characterOutcomes.sort((a,b) => a.low - b.low);
    const selected = characterOutcomes.find(r => diceRoll >= r.low && diceRoll <= r.high);
    diceRolls.push({ character, roll: diceRoll });
    outcomes.push({ character, outcome: selected ? selected.outcome : `No outcome for ${character} at ${diceRoll}.` });
  }

  const initialOutcomes = {
    "Selected Characters": selectedCharacters,
    "Outcome Ranges": outcomeRangesList,
    "Dice Rolls": diceRolls,
    "Outcomes": outcomes,
    "Action": action
  };

  console.log("Generated Outcomes:", JSON.stringify(initialOutcomes, null, 2));
  if (decodedMetadata) initialOutcomes.metadata = AdjudicationMetadata.select(decodedMetadata.candidates.filter(row => metadataEligible.has(row?.actor)), initialOutcomes,
    recalled?.evidence.map(row => row.id) || []);
  return initialOutcomes;
}


async function generateAdditionalOutcomes($, initialOutcomes, updatedGameConsole, userInput, activeTask = null) {
  if (!updatedGameConsole) {
    console.warn("No game console state provided, using default or empty values.");
    updatedGameConsole = "";
  }

  // ---------- small utils ----------
  function parseOnlyJson(text, fallback) {
    try {
      let t = String(text || "").trim();
      if (t.startsWith("```json")) t = t.slice(7);
      if (t.endsWith("```")) t = t.slice(0, -3);
      return JSON.parse(t.trim());
    } catch { return fallback; }
  }
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function parseInventoryLine(text) {
    const m = text.match(/^Inventory:\s*(.*)$/mi);
    if (!m) return [];
    const line = (m[1] || '').trim();
    if (!line || /^none$/i.test(line)) return [];
    return line.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  }

  function currentRoomKeyFromConsole(text) {
    const m = text.match(/Coordinates:\s*X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/);
    return m ? `${m[1]},${m[2]},${m[3]}` : '0,0,0';
  }

  function getHpFromDbOrConsole(monsterName, roomDb, consoleText, placementKey) {
    const block = roomDb?.[placementKey]?.monsters?.consoleBlock || '';
    const src   = block || consoleText;
    const idx   = src.search(new RegExp(escapeRe(monsterName), 'i'));
    if (idx < 0) return null;
    const win   = src.slice(idx, idx + 800);
    const m     = /HP:\s*(-?\d+)/i.exec(win);
    return m ? parseInt(m[1], 10) : null;
  }

  // Hard prereq check (no side effects)
  function checkTaskPrereqs(activeTask, roomDb, consoleText, currentRoomKey) {
    const { hardFails } = evaluateTaskRequirements(activeTask, { roomKey: currentRoomKey, consoleText, database: roomDb });
    return { prereqsMet: hardFails.length === 0, prereqFailures: hardFails };
  }

  // ---------- parse console ----------
  const roomNameMatch   = updatedGameConsole.match(/Room Name: ([^\n]+)/);
  const roomName        = roomNameMatch ? roomNameMatch[1].trim() : "Unknown Room";
  const pcDetails       = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party|Rooms Visited))/)?.[1]?.trim();
  const npcsDetails     = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room|Rooms Visited))/)?.[1]?.trim();
  const monstersDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Objects in Room|Rooms Visited))/)?.[1]?.trim();
  const objectsInRoomMatch = updatedGameConsole.match(/Objects in Room: ([^\n]+)/);
  const roomExitsMatch     = updatedGameConsole.match(/Exits: ([^\n]+)/);

  const pcs       = parseSheets(pcDetails, 'pc').map(c => c.name);
  const npcs      = parseSheets(npcsDetails, 'npc').map(c => c.name);
  const monsters  = parseSheets(monstersDetails, 'monster').map(c => c.name);
  const currentObjects = objectsInRoomMatch ? objectsInRoomMatch[1].split(", ").map((o) => o.trim()) : [];
  const currentExits   = roomExitsMatch ? roomExitsMatch[1].split(", ").map((e) => e.trim()) : [];

  const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
  const currentCoordinates = currentCoordinatesMatch
    ? { x: parseInt(currentCoordinatesMatch[1]), y: parseInt(currentCoordinatesMatch[2]), z: parseInt(currentCoordinatesMatch[3]) }
    : { x: 0, y: 0, z: 0 };
  const coordKey = `${currentCoordinates.x},${currentCoordinates.y},${currentCoordinates.z}`;

  // Pull action from initial outcomes
  const action = String(initialOutcomes?.Action || initialOutcomes?.action || 'Unknown');
  const localEffects = typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1() ? require('./holodekAdjudication') : null;
  const hybridXpAdjudicator = localEffects || (typeof require === 'function' && require('./gameModels').isLocalHybrid(require('./gameModels').snapshot().id) ? require('./holodekAdjudication') : null);
  const getTurnXpLedger = () => (currentRoomData.awardedXpKeys || (currentRoomData.awardedXpKeys = {}));
  const effectLink = (component, parameters, instruction) => localEffects.json($, component, parameters,
    { userInput, room: localEffects.facts(updatedGameConsole, { solution: true }), task: activeTask,
      selectedResults: localEffects.selected(initialOutcomes) }, instruction);

  // ---------- init accumulators ----------
  let new_objects = [];
  let new_exit = "";
  let xp_awarded = {};
  let trap_damage = {};
  let object_modifiers = {};
  let new_adjacent_room = {};
  let coordinates_of_connected_rooms = {};

  // ---------- active task context & questAttempted ----------
  const activeTaskJson = activeTask ? JSON.stringify({
    type: activeTask.type,
    actionKind: activeTask.actionKind,
    desc: activeTask.desc,
    metrics: activeTask.metrics,
    requiredElements: activeTask.requiredElements || []
  }) : "{}";

  $.model = "gpt-4.1-mini";
  $.temperature = 1.0;
  const TRUE_FALSE = ["true", "false"];
  const metadataFlags = typeof AdjudicationMetadata !== 'undefined' ? AdjudicationMetadata.flags(initialOutcomes) : null;

  if (!metadataFlags) await $.user`Given the player input "${userInput}", the initial outcomes (dice + narrative), and ACTIVE QUEST TASK CONTEXT ${activeTaskJson}:
Is the player clearly attempting to complete the active quest step right now?
Respond ONLY {"questAttempted":"X"} with X ∈ {"true","false"}.`;

  const qaResp = metadataFlags ? { content: JSON.stringify({ questAttempted: initialOutcomes.metadata.some(row => row.questAttempted) }) } : localEffects ?
    await effectLink('quest-attempt', { questAttempted: { type: String, enum: TRUE_FALSE } }, 'Did this actual selected action attempt the active quest step? Return the flag only.') : await $.assistant.generation({ maxTokens: 50,
    parameters: { questAttempted: { type: String, enum: TRUE_FALSE } }
  });

  let questAttempted = String(
    (parseOnlyJson(qaResp.content, { questAttempted: "false" }) || {}).questAttempted
  ).toLowerCase() === "true";
  console.log("questAttempted:", questAttempted);

  // ---------- room DB & prereqs ----------
  let roomNameDatabasePlain = {};
  try { roomNameDatabasePlain = JSON.parse(sharedState.getRoomNameDatabase() || "{}"); }
  catch { roomNameDatabasePlain = {}; }

  const { prereqsMet } = activeTask
    ? checkTaskPrereqs(activeTask, roomNameDatabasePlain, updatedGameConsole, coordKey)
    : { prereqsMet: false };

  // ---------- outcomes intent booleans ----------
  const serializedInitialOutcomes = JSON.stringify(initialOutcomes, null, 2);

  $.model = "gpt-4.1-mini";
  $.temperature = 1.0;
  await $.user`Here are the current outcomes of actions by the PC, NPCs and monsters in the room:
${serializedInitialOutcomes}
Store this information in memory and await the next prompt`;

  if (!metadataFlags) await $.user`Based on the user input "${userInput}" and the game context, answer the following questions with true or false:
1. engagedInDialogue (True/False)
2. justLooking (True/False)
3. searchAttempted (True/False)
4. searchSuccessful (True/False)
5. objectDiscovered (True/False)
6. exitDiscovered (True/False)
7. puzzleRequiresExit (True/False)
8. puzzleRequiresObject (True/False)
Search success is not puzzle completion. For PuzzleSolving, searchSuccessful means the ENTIRE current solution was performed, not merely a clue, plan or intermediate step. Dialogue and observation cannot solve a puzzle unless the action is an actual puzzle-required utterance and classified as PuzzleSolving.
Respond ONLY a JSON object with these exact keys.`;

  const intentResponse = metadataFlags ? { content: JSON.stringify(metadataFlags) } : localEffects ?
    await effectLink('action-effects', Object.fromEntries(['engagedInDialogue', 'justLooking', 'searchAttempted', 'searchSuccessful',
      'objectDiscovered', 'exitDiscovered', 'puzzleRequiresExit', 'puzzleRequiresObject'].map(key => [key, Boolean])),
    'Classify ONLY the actually selected outcomes. A hint or intermediate puzzle step is not completion. Discovery flags require an explicit selected discovery, not a proposed alternative.') : await $.assistant.generation({ maxTokens: 120,
    parameters: {
      engagedInDialogue: { type: Boolean },
      justLooking: { type: Boolean },
      searchAttempted: { type: Boolean },
      searchSuccessful: { type: Boolean },
      objectDiscovered: { type: Boolean },
      exitDiscovered: { type: Boolean },
      puzzleRequiresExit: { type: Boolean },
      puzzleRequiresObject: { type: Boolean },
    },
  });

  console.log(`Intent response (raw): ${JSON.stringify(intentResponse)}`);
  const respStr = intentResponse.content || String(intentResponse.result);

  let engagedInDialogue = false;
  let justLooking = false;
  let searchAttempted = false;
  let searchSuccessful = false;
  let objectDiscovered = false;
  let exitDiscovered = false;
  let puzzleRequiresExit = false;
  let puzzleRequiresObject = false;

  {
    const fb = respStr.indexOf('{');
    const lb = respStr.lastIndexOf('}');
    if (fb !== -1 && lb !== -1 && lb > fb) {
      try {
        const parsed = JSON.parse(respStr.slice(fb, lb + 1));
        const yes = value => value === true || String(value).toLowerCase() === 'true';
        engagedInDialogue  = yes(parsed.engagedInDialogue);
        justLooking        = yes(parsed.justLooking);
        searchAttempted    = yes(parsed.searchAttempted);
        searchSuccessful   = yes(parsed.searchSuccessful);
        objectDiscovered   = yes(parsed.objectDiscovered);
        exitDiscovered     = yes(parsed.exitDiscovered);
        puzzleRequiresExit = yes(parsed.puzzleRequiresExit);
        puzzleRequiresObject = yes(parsed.puzzleRequiresObject);
      } catch (e) {
        console.warn("Failed to parse intent JSON:", e);
      }
    }
  }

  console.log("Player Intent:", {
    engagedInDialogue,
    justLooking,
    searchAttempted,
    searchSuccessful,
    objectDiscovered,
    exitDiscovered,
    puzzleRequiresExit,
    puzzleRequiresObject,
  });

  // ---------- DB key migration + ensure start ----------
Object.keys(roomNameDatabasePlain).forEach(key => {
  if (key.startsWith('X:')) {
    const cleanKey = key
      .replace(/X:\s*|Y:\s*|Z:\s*/g, '')   // drop labels
      .replace(/,\s*/g, ',');              // normalize commas

    const legacy = roomNameDatabasePlain[key];
    const existing = roomNameDatabasePlain[cleanKey] || {};

    // Merge so that:
    // - Existing classification / isIndoor / isOutdoor / indoor win if present
    // - We still carry over base fields from legacy if missing
    const merged = {
      ...legacy,
      ...existing,
      classification: existing.classification || legacy.classification,
      isIndoor: (typeof existing.isIndoor === 'boolean')
        ? existing.isIndoor
        : legacy.isIndoor,
      isOutdoor: (typeof existing.isOutdoor === 'boolean')
        ? existing.isOutdoor
        : legacy.isOutdoor,
      indoor: (typeof existing.indoor === 'boolean')
        ? existing.indoor
        : legacy.indoor
    };

    roomNameDatabasePlain[cleanKey] = merged;
    delete roomNameDatabasePlain[key];
  }
});

// 2) Ensure we always have a defined starting room, and mark it indoor by default
if (!roomNameDatabasePlain['0,0,0']) {
  roomNameDatabasePlain['0,0,0'] = {
    name: "Ruined Temple Entrance",
    exhaustionLimit: 4,
    attemptedSearches: 0,
    trapTriggered: false,
    exits: {},
    objects: [],
    indoor: true,
    classification: { indoor: true },
    isIndoor: true,
    isOutdoor: false
  };
}

  // ---------- current room record ----------
/*  let currentRoomData = roomNameDatabasePlain[coordKey] || {};
  currentRoomData = {
    name: roomName,
    exhaustionLimit: currentRoomData.exhaustionLimit ?? 4,
    attemptedSearches: currentRoomData.attemptedSearches ?? 0,
    trapTriggered: currentRoomData.trapTriggered ?? false
  };*/
  
  // ---------- current room record ----------
// IMPORTANT: do NOT overwrite the whole object; that would nuke
// classification, indoor/outdoor flags, exits, objects, etc.
let currentRoomData = roomNameDatabasePlain[coordKey] || {};

// Keep the existing name if we somehow don't have one from the console
currentRoomData.name = roomName || currentRoomData.name || "Unknown";

// Preserve existing fields; only fill in defaults where missing
if (typeof currentRoomData.exhaustionLimit !== "number") {
  currentRoomData.exhaustionLimit = 4;
}
if (typeof currentRoomData.attemptedSearches !== "number") {
  currentRoomData.attemptedSearches = 0;
}
if (typeof currentRoomData.trapTriggered !== "boolean") {
  currentRoomData.trapTriggered = false;
}



  // ---------- quest tie-in + exhaustion ----------
  // If player attempted quest but prereqs not met: force a failed attempt
  if (activeTask && questAttempted && !prereqsMet) {
    searchAttempted = true;
    searchSuccessful = false;
    objectDiscovered = false;
    exitDiscovered = false;
  }

  let exhausted = currentRoomData.attemptedSearches >= currentRoomData.exhaustionLimit;
  const exhaustedBefore = exhausted;
  const puzzleId = typeof PuzzleRewards !== 'undefined' ? PuzzleRewards.identity(updatedGameConsole) : null;
  const puzzleAlreadySolved = typeof PuzzleRewards !== 'undefined' && PuzzleRewards.completed(currentRoomData, puzzleId);
  if (currentRoomData.puzzleMechanism && action === 'PuzzleSolving') {
    return { new_objects: [], object_modifiers: {}, new_exit: '', xp_awarded: {}, trap_damage: {},
      exhausted: false, reason: 'Operate the reachable physical controls shown in the room. A description or proposed solution cannot change the mechanism.',
      questAttempted: false, questSucceeded: false, prereqsMet };
  }
  const livingParty = [...parseSheets(pcDetails, 'pc'), ...parseSheets(npcsDetails, 'npc')].filter(actor => actor.hp > 0).map(actor => actor.name);
  const contributors = [...new Set((initialOutcomes['Selected Characters'] || pcs).filter(name => livingParty.includes(name)))];
  const puzzleSolved = !!puzzleId && contributors.length > 0 && action === 'PuzzleSolving' && searchAttempted && searchSuccessful &&
    !currentRoomData.puzzleMechanism && !engagedInDialogue && !justLooking && (!questAttempted || !activeTask || prereqsMet);
  const firstPuzzleCompletion = puzzleSolved && !puzzleAlreadySolved;
  let puzzle_completed = null;
  let reason = exhausted ? "The room has been thoroughly searched; no new discoveries are made." : "";

  // If a puzzle-ish quest was attempted and succeeded, mark success
  let questSucceeded = false;
  if (activeTask && questAttempted && prereqsMet) {
    const kind = (activeTask.actionKind || "").toLowerCase();
    if (((kind === "solve_puzzle" || (activeTask.type || "").toLowerCase() === "puzzle") && firstPuzzleCompletion) ||
        (kind === "investigate" && action === 'Search' && searchAttempted && searchSuccessful && !engagedInDialogue && !justLooking)) {
      questSucceeded = true;
    }
  }

  if (questSucceeded) {
    currentRoomData.attemptedSearches = currentRoomData.exhaustionLimit;
    exhausted = true;
    reason = "The puzzle tied to the quest was solved; the room yields no further discoveries.";
  } else if (puzzleSolved) {
    currentRoomData.attemptedSearches = currentRoomData.exhaustionLimit;
    exhausted = true;
    reason = "The room’s puzzle was solved; it is now exhausted.";
  }
  if (action === 'PuzzleSolving' && puzzleAlreadySolved) {
    exhausted = true;
    reason = 'This puzzle has already been solved; its completion reward cannot be earned again.';
  }
  console.info('[PuzzleResolution]', JSON.stringify({ roomKey: coordKey, action, puzzlePresent: !!puzzleId,
    solved: puzzleSolved, firstCompletion: firstPuzzleCompletion, alreadySolved: puzzleAlreadySolved, contributors }));

  // ---------- explicit discoveries override ----------
  if (objectDiscovered || exitDiscovered) {
    searchAttempted = true;
    searchSuccessful = true;
    engagedInDialogue = false;
    justLooking = false;
  }

  // ---------- early return if dialogue/looking ----------
  if (engagedInDialogue || justLooking) {
    console.log("Player is in dialogue or just looking; skipping additional outcomes generation.");
    // Persist DB state before return
    roomNameDatabasePlain[coordKey] = currentRoomData;
    sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
    return {
      new_objects,
      object_modifiers,
      new_exit,
      new_adjacent_room,
      coordinates_of_connected_rooms,
      xp_awarded,
      trap_damage,
      exhausted,
      reason,
      questAttempted,
      questSucceeded,
      prereqsMet
    };
  }

  // ---------- discovery / traps ----------
  const kind = (activeTask?.actionKind || "").toLowerCase();
  const isSearchOrPuzzleContext =
    action === "PuzzleSolving" || action === "Search" || kind === "solve_puzzle" || kind === "investigate";

  // Force traps to 100% ONLY when the player is actually attempting search/puzzle and that attempt did NOT succeed.
  const forceTrap = isSearchOrPuzzleContext && searchAttempted && !searchSuccessful;

  let objectToBeDiscovered = (!exhaustedBefore && !puzzleAlreadySolved && (objectDiscovered || (action !== 'PuzzleSolving' && searchSuccessful && Math.random() < 0.4))) ||
    (firstPuzzleCompletion && puzzleRequiresObject);
  let exitToBeDiscovered   = (!exhaustedBefore && !puzzleAlreadySolved && (exitDiscovered || (action !== 'PuzzleSolving' && searchSuccessful && Math.random() < 0.2))) ||
    (firstPuzzleCompletion && puzzleRequiresExit);
  const trapsPresent       = !exhausted && !currentRoomData.trapTriggered && forceTrap;

  console.log("Discovery Checks:", {
    objectToBeDiscovered,
    exitToBeDiscovered,
    trapsPresent,
  });

  // ---------- XP for discoveries ----------
  if (objectToBeDiscovered || exitToBeDiscovered) {
    const xpEligibleCharacters = [...pcs, ...npcs];
    await $.user`For the following characters: ${xpEligibleCharacters.join(", ")}, assign XP for discovering new objects or exits in the room. Award up to 500 XP to each character who contributed to the discovery, based on the initial outcomes: ${serializedInitialOutcomes}. Respond with a JSON object mapping character names to their XP but do not include the word json, just the object, to avoid syntax errors.`;
    const xpResponse = hybridXpAdjudicator ? await hybridXpAdjudicator.xp($, xpEligibleCharacters, initialOutcomes,
      'Assign 0-500 integer discovery XP; only contributors receive XP.', { discovery: true, ledger: getTurnXpLedger(), scope: 'discovery' }) : await $.assistant.generation({ maxTokens: 60 });
    try { xp_awarded = JSON.parse((xpResponse.content || "{}").trim()); }
    catch { xp_awarded = {}; }
    console.log("XP awarded for discoveries:", xp_awarded);
  }

  // ---------- object generation ----------
  if (objectToBeDiscovered) {
    await $.user`Based on the outcomes of actions, respond with ONLY the JSON object in the format: {"count": N} where N is the number of objects discovered (an integer). No explanations, comments, or text before or after the JSON.`;
    const objectCountResponse = localEffects ? await effectLink('discovery-count', { count: { type: Number, enum: [0, 1, 2, 3, 4, 5] } },
      'Choose the number of ordinary portable objects justified by the selected discovery, at most five. Do not duplicate reserved quest items.') : await $.assistant.generation({ maxTokens: 50 });
    const countStr = objectCountResponse.content || String(objectCountResponse.result || "");
    let numberOfObjects = 1;
    {
      const fb = countStr.indexOf("{"), lb = countStr.lastIndexOf("}");
      if (fb !== -1 && lb !== -1 && lb > fb) {
        try {
          const parsed = JSON.parse(countStr.slice(fb, lb + 1));
          numberOfObjects = Number.isInteger(parsed.count) ? parsed.count : 1;
        } catch {}
      } else {
        const n = parseInt(countStr.trim(), 10);
        numberOfObjects = Number.isNaN(n) ? 1 : n;
      }
    }
    numberOfObjects = Math.max(0, Math.min(5, numberOfObjects));
    for (let i = 0; i < numberOfObjects; i++) {
      await $.user`Generate a name for a portable object suitable for a fantasy roleplaying game, as described in the outcomes of actions. Respond with ONLY the JSON object in the format: {"name": "X"} where X is the lowercased object name (single-line text without punctuation, fitting the game's narrative). No explanations, comments, or text before or after the JSON.`;
      const nameResponse = localEffects ? await effectLink('discovery-name', { name: { type: String, minLength: 1 } },
        'Name only one newly discovered portable object, 1-4 lower-case words, no narration or reserved quest item.') : await $.assistant.generation({ maxTokens: 30 });
      const nameStr = nameResponse.content || String(nameResponse.result || "");
      let objectName = "unknown object";
      {
        const fb = nameStr.indexOf("{"), lb = nameStr.lastIndexOf("}");
        if (fb !== -1 && lb !== -1 && lb > fb) {
          try {
            const parsed = JSON.parse(nameStr.slice(fb, lb + 1));
            if (parsed.name) objectName = GeneratedNames.clean(parsed.name).toLowerCase();
          } catch {}
        }
      }
      $.model = "gpt-4.1-mini";
      $.temperature = 1.0;
      await $.user`Determine the type of the artifact named "${objectName}". Respond with ONLY the JSON object in the format: {"type": "X"} where X is one of "weapon", "armor", "shield", or "other". No explanations, comments, or text before or after the JSON.`;
      const typeResponse = localEffects ? await localEffects.json($, 'discovery-type', { type: { type: String, enum: ['weapon', 'armor', 'shield', 'other'] } },
        { name: objectName }, 'Classify only this exact portable object.') : await $.assistant.generation({ maxTokens: 50,
        parameters: { type: { type: String, enum: ["weapon","armor","shield","other"] } }
      });
      const typeStr = typeResponse.content || String(typeResponse.result || "");
      let objectType = "other";
      {
        const fb = typeStr.indexOf("{"), lb = typeStr.lastIndexOf("}");
        if (fb !== -1 && lb !== -1 && lb > fb) {
          try {
            const parsed = JSON.parse(typeStr.slice(fb, lb + 1));
            if (parsed.type) objectType = parsed.type;
          } catch {}
        }
      }
      const modifiers = await generateObjectModifiers($, { name: objectName, type: objectType });
      new_objects.push(objectName);
      object_modifiers[objectName] = { type: objectType, ...modifiers };
    }
  }

  // ---------- exit generation ----------
  if (exitToBeDiscovered) {
    await $.user`Generate a unique room name for a room connected to "${roomName}", considering the conversation history, current location, coordinates in the game console, previous locations in the maze, and the game's lore. Respond with ONLY {"name":"X"} where X is lowercased, single-line, no punctuation.`;
    const roomNameResponse = localEffects ? await effectLink('discovery-room-name', { name: { type: String, minLength: 1 } },
      'Name only the engine-approved newly discovered connected location, no description.') : await $.assistant.generation({ maxTokens: 40 });
    const rnStr = roomNameResponse.content || String(roomNameResponse.result || "");
    let newRoomName = "unknown chamber";
    {
      const fb = rnStr.indexOf("{"), lb = rnStr.lastIndexOf("}");
      if (fb !== -1 && lb !== -1 && lb > fb) {
        try {
          const parsed = JSON.parse(rnStr.slice(fb, lb + 1));
          if (parsed.name) newRoomName = String(parsed.name).trim().toLowerCase();
        } catch {}
      }
    }
    if (newRoomName) {
      const possibleExits = ["north","south","east","west","northeast","southeast","northwest","southwest","up","down"];
      for (const exit of possibleExits) {
        if (!currentExits.includes(exit)) {
          new_exit = exit;
          const directionMap = {
            north: { x: 0, y: 1, z: 0 }, south: { x: 0, y: -1, z: 0 },
            east:  { x: 1, y: 0, z: 0 }, west:  { x: -1, y: 0, z: 0 },
            northeast: { x: 1, y: 1, z: 0 }, southeast: { x: 1, y: -1, z: 0 },
            northwest: { x: -1, y: 1, z: 0 }, southwest: { x: -1, y: -1, z: 0 },
            up: { x: 0, y: 0, z: 1 }, down: { x: 0, y: 0, z: -1 }
          };
          const delta = directionMap[exit];
          coordinates_of_connected_rooms = {
            x: currentCoordinates.x + delta.x,
            y: currentCoordinates.y + delta.y,
            z: currentCoordinates.z + delta.z,
          };
          new_adjacent_room = { name: newRoomName, description: `A newly discovered room to the ${exit}.` };
          break;
        }
      }
    }
  }

  // If any discovery happened, exhaust the room
  if ((new_objects.length || new_exit) && !exhausted) {
    currentRoomData.attemptedSearches = currentRoomData.exhaustionLimit;
    exhausted = true;
    reason = "A new discovery was made; the room is now fully exhausted.";
  }

  // ---------- traps (apply to PCs+NPCs, names only) ----------
  if (trapsPresent) {
    currentRoomData.trapTriggered = true;
    const charactersToDamage = [...pcs, ...npcs];
    console.log(`Characters to damage: ${JSON.stringify(charactersToDamage)}`);
    for (const name of charactersToDamage) {
      const dmg    = Math.floor(Math.random() * 7) + 1; // 1..7
      // Return damage as an effect; processGameUpdate is the only HP commit point.
      trap_damage[name] = (trap_damage[name] || 0) + dmg;
      console.log(`Planned ${dmg} trap damage to ${name}.`);
    }
  }

  // ---------- first-completion puzzle XP survives exhaustion ----------
  if (!exhausted || firstPuzzleCompletion) {
    const xpEligibleCharacters = firstPuzzleCompletion ? contributors : [...pcs, ...npcs];
    await $.user`For the following characters: ${xpEligibleCharacters.join(", ")}, decide which characters deserve XP based on their actions in the initial outcomes, excluding discovery-based XP already awarded, and assign up to 500 XP to each deserving character for non-discovery actions. ${firstPuzzleCompletion ? 'This is a verified FIRST puzzle completion: award positive puzzle-solving XP to these living contributors even though the room is now exhausted.' : ''} Respond with a JSON object mapping character names to their XP but do not include the word json, just the object, to avoid syntax errors.`;
    const xpResponse = hybridXpAdjudicator ? await hybridXpAdjudicator.xp($, xpEligibleCharacters, initialOutcomes,
      'Assign 0-500 integer non-discovery XP, excluding discovery XP already awarded. ' + (firstPuzzleCompletion ? 'The engine verified a FIRST full puzzle completion; award positive XP to these living contributors.' : ''), { firstPuzzleCompletion, ledger: getTurnXpLedger(), scope: 'non-discovery' }) : await $.assistant.generation({ maxTokens: Math.min(500, 60 + xpEligibleCharacters.length * 24) });
    let additionalXp = {};
    try { additionalXp = JSON.parse((xpResponse.content || "{}").trim()); } catch {}
    if (firstPuzzleCompletion) {
      additionalXp = PuzzleRewards.awards(additionalXp, contributors);
      // Completion and its reward are recorded together only by the state commit.
      puzzle_completed = { id: puzzleId, contributors };
    }
    for (const [ch, xp] of Object.entries(additionalXp)) {
      xp_awarded[ch] = (xp_awarded[ch] || 0) + (xp || 0);
    }
    console.log("Additional XP awarded for non-discovery actions:", additionalXp);
  } else {
    console.log("Room is exhausted; no additional XP awarded.");
  }

  // ---------- persist & return ----------
  roomNameDatabasePlain[coordKey] = currentRoomData;
  sharedState.setRoomNameDatabase(JSON.stringify(roomNameDatabasePlain));
  sharedState.setUpdatedGameConsole?.(updatedGameConsole);

  const result = {
    new_objects,
    object_modifiers,
    new_exit,
    new_adjacent_room,
    coordinates_of_connected_rooms,
    xp_awarded,
    trap_damage,
    exhausted,
    reason,
    questAttempted,
    questSucceeded,
    prereqsMet,
    puzzle_completed
  };
  console.log("Generated Additional Outcomes:", JSON.stringify(result, null, 2));
  return result;
}


// LLM-only gate: decide if dice-y adjudication should run for this user input
async function shouldRunAdjudication($, userInput, updatedGameConsole) {
  const consoleExcerpt = (updatedGameConsole || "").slice(0, 1500);

  $.model = "gpt-4.1-mini";
  $.temperature = 0.0;
  if (typeof CampaignMemory !== 'undefined') {
    const recall = CampaignMemory.context(sharedState, userInput, updatedGameConsole, sharedState.getActiveTask?.());
    if (recall.evidence.length || recall.profiles?.length) await $.user(CampaignMemory.prompt(recall));
  }

  // Clear definitions + lots of labeled examples so GPT can generalize without regex.
  if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) await $.user`Classify the player's latest input. Return ONLY JSON: {"engagedInDialogue":bool,"justLooking":bool,"commandToNPCs":bool,"physicalAction":bool,"puzzleAction":bool,"deterministicCommand":bool}
engagedInDialogue: talking or asking, not attempting a puzzle step. justLooking: observing, reading or inspecting without doing. commandToNPCs: ordering NPCs or the party to act. physicalAction: a concrete action that may need a roll (search, force, climb, break, sneak, pick a lock). puzzleAction: a step toward solving a mechanism or riddle (a required pass-phrase counts here, not as dialogue). deterministicCommand: plain movement, known-key door, take/drop/equip, UI choices.
Player input: "${userInput}"
Game console excerpt:
${consoleExcerpt}`; // holodek-1 only
  else await $.user`
You are a game arbiter. Classify the player's latest input by setting booleans.
Return ONLY JSON with the keys specified below—no prose.

### Definitions
- engagedInDialogue: true if the player is *talking* (chatting, asking lore questions, social small talk)
  that does **not** directly attempt a puzzle step or command actions. Example: "say hello", "ask the priest about the relic".
- justLooking: true if the player is simply observing or inquiring about room details without *doing*;
  e.g., looking/reading/deciphering/listening/inspecting *without* performing a step of a puzzle.
  Example: "what do the runes say?", "examine altar", "read the book", "listen at the door".
- commandToNPCs: true if the player tells NPCs/party to perform actions. Example: "Thalia, search the alcove",
  "Order the mercenary to pick the lock", "Have the party move the statue".
- physicalAction: true if the player performs a concrete action that could need a check/roll:
  searching, lifting, forcing, climbing, breaking, sneaking, disarming, picking a lock, clearing rubble,
  moving heavy things, etc. (Not simple movement like 'north', and not trivial inventory ops.)
- puzzleAction: true if the player attempts a *step* toward solving a riddle/mechanism/sequence
  (turning dials, placing sigils, speaking a required incantation as part of a solution,
  aligning mirrors, setting stones in a pattern, etc.).
- deterministicCommand: true for routine commands that should not trigger dice:
  simple movement (e.g., "north", "down"), simple door open/unlock with a known key phrase
  (e.g., "open door with bone key"), inventory management ("take torch", "equip sword"),
  or UI-driven selections. These are handled elsewhere without simulation.

### Important rule
- If the spoken words are an explicit step required by the puzzle (e.g., a pass-phrase),
  set puzzleAction=true and engagedInDialogue=false.

### Examples (→ expected flags)
1) "say hello to the guardian"
   engagedInDialogue=true, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=false
2) "what do the runes say?"
   engagedInDialogue=false, justLooking=true, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=false
3) "examine the altar closely"
   engagedInDialogue=false, justLooking=true, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=false
4) "read the black tome on the lectern"
   engagedInDialogue=false, justLooking=true, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=false
5) "recite 'Valus Nareth' to open the seal"  // required incantation for the puzzle
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=true, deterministicCommand=false
6) "search the room for hidden compartments"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=true, puzzleAction=false, deterministicCommand=false
7) "force the door with the crowbar"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=true, puzzleAction=false, deterministicCommand=false
8) "align the mirrors to direct the beam"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=true, deterministicCommand=false
9) "Thalia, check the western alcove; Orren, lift the lid"
   engagedInDialogue=false, justLooking=false, commandToNPCs=true, physicalAction=false, puzzleAction=false, deterministicCommand=false
10) "order the mercenary to pick the lock"
   engagedInDialogue=false, justLooking=false, commandToNPCs=true, physicalAction=false, puzzleAction=false, deterministicCommand=false
11) "north"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=true
12) "open door with bone key"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=true
13) "take the torch"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=true
14) "equip iron shield"
   engagedInDialogue=false, justLooking=false, commandToNPCs=false, physicalAction=false, puzzleAction=false, deterministicCommand=true

Player input: "${userInput}"
Game console excerpt:
${consoleExcerpt}

Return ONLY JSON with keys:
{"engagedInDialogue":bool,"justLooking":bool,"commandToNPCs":bool,"physicalAction":bool,"puzzleAction":bool,"deterministicCommand":bool}
`;

  const intentResponse = typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1() ?
    await require('./holodekAdjudication').gate($, userInput, updatedGameConsole) : await $.assistant.generation({ maxTokens: 120, component: 'action-gate', tier: 'ordinary',
    parameters: {
      engagedInDialogue:   { type: Boolean },
      justLooking:         { type: Boolean },
      commandToNPCs:       { type: Boolean },
      physicalAction:      { type: Boolean },
      puzzleAction:        { type: Boolean },
      deterministicCommand:{ type: Boolean }
    }
  });

  // Robust JSON extraction (same pattern you use elsewhere)
  const raw = intentResponse.content || String(intentResponse.result || "");
  const firstBrace = raw.indexOf("{");
  const lastBrace  = raw.lastIndexOf("}");
  let parsed = {};
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    try { parsed = JSON.parse(raw.slice(firstBrace, lastBrace + 1)); }
    catch (e) { console.warn("shouldRunAdjudication: JSON parse failed", e); }
  }

  const {
    engagedInDialogue = false,
    justLooking = false,
    commandToNPCs = false,
    physicalAction = false,
    puzzleAction = false,
    deterministicCommand = false
  } = parsed;

  const runSimulation =
    !deterministicCommand &&
    (commandToNPCs || physicalAction || puzzleAction) &&
    !(engagedInDialogue || justLooking);

  return {
    runSimulation,
    flags: { engagedInDialogue, justLooking, commandToNPCs, physicalAction, puzzleAction, deterministicCommand }
  };
}

async function generatePythonCode($, userInput, updatedGameConsole, errorLogs = '') {
    const errorLogSection = errorLogs && errorLogs.trim()
        ? `\n\n### Error Logs from Previous Attempts ###\n${errorLogs.trim()}`
        : 'No previous errors detected.';
    console.log("Error Logs Passed to RegenerateCallback:", errorLogs);
    if (!updatedGameConsole) {
        console.warn("No game console state provided, using default or empty values.");
        updatedGameConsole = "";  // Or some default game console state
    }

       // Extract PC details from the updatedGameConsole
        const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party))/);
        const npcsDetails = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room))/);
        const monstersDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties))/);
        
        // Parse PCs
        let pcs = [];
        if (pcDetails) {
            let pcSection = pcDetails[1].trim();
            let pcLines = pcSection.split('\n').map(line => line.trim()).filter(line => line.length > 0);
            if (pcLines.length > 0 && pcLines[0] !== 'None') {
                pcs.push(pcLines[0]); // First line is the character name
            }
        }

        // Parse NPCs
        let npcs = [];
        if (npcsDetails) {
            let npcsSection = npcsDetails[1].trim();
            let lines = npcsSection.split('\n').map(line => line.trimRight());
            for (let line of lines) {
                if (line.trim().length === 0) {
                    continue; // Skip empty lines
                }
                if (!line.startsWith(' ') && !line.startsWith('\t')) {
                    if (line !== 'None') {
                        npcs.push(line.trim());
                    }
                }
            }
        }

        // Parse Monsters
        let monsters = [];
        if (monstersDetails) {
            let monstersSection = monstersDetails[1].trim();
            let lines = monstersSection.split('\n').map(line => line.trimRight());
            for (let line of lines) {
                if (line.trim().length === 0) {
                    continue; // Skip empty lines
                }
                if (!line.startsWith(' ') && !line.startsWith('\t')) {
                    if (line !== 'None') {
                        monsters.push(line.trim());
                    }
                }
            }
        }

        // Serialize the arrays into JSON strings
        const pcsJson = JSON.stringify(pcs);
        const npcsJson = JSON.stringify(npcs);
        const monstersJson = JSON.stringify(monsters); 

    const pythonScript = `
    import json
    import random
    import sys
    
    # Deserialize the JSON strings into Python lists
    pcs = json.loads('''${pcsJson}''')
    npcs = json.loads('''${npcsJson}''')
    monsters = json.loads('''${monstersJson}''')
    
    try:
        # Logging to stderr for debug purposes
        print(f"PCs: {pcs}, NPCs: {npcs}, Monsters: {monsters}", file=sys.stderr)
    
        # Combine all characters into a single list
        selected_characters = pcs + npcs + monsters
        if not selected_characters:
            raise ValueError("No characters were selected for the dice roll.")
    
        print(f"Selected characters: {selected_characters}", file=sys.stderr)
    
        # Store dice rolls and outcomes
        dice_rolls = []
        outcomes = []
        outcome_ranges_list = []
    
        # Determine the number of dice rolls based on the current circumstances and in part by number of characters, creating 2 to 6 narrative-rich potential outcomes unique to each character based on the game context, but for the PC you must adjudicate the user input that always includes the player's action. 
        for character in selected_characters:
            num_outcomes = # Always choose how many potential outcomes there are for num_outcomes for each character, between 2 to 6 potential outcomes. 
            outcome_ranges = [] # Create between 2 to 6 potential outcomes that are unique for each character based on the current circumstances in the game including the user input and the game console. If the player is making a simple inquiry asking about objects or for more details about something or engaged in dialogue with NPCs or monsters, then the outcomes should be oriented to what is found rather than whether the inquiry is successful, thereby favoring discovery and moving the narrative forward. If the player figures out the precise solution to the puzzle, then increase chance of success to 95+%. 
            if num_outcomes < 2:
                num_outcomes = random.randint(2, 6)
            step = 20 // num_outcomes
            for j in range(num_outcomes):
                low = j * step + 1
                high = (j + 1) * step if j < num_outcomes - 1 else 20
                outcome = f"{character} performs an action based on roll range {low}-{high}." # 
                outcome_ranges.append((low, high, outcome))
            outcome_ranges_list.append(outcome_ranges)
    
            # Roll the dice for this character
            dice_roll = random.randint(1, 20)
            dice_rolls.append({"character": character, "roll": dice_roll})
            selected_outcome = next((outcome for low, high, outcome in outcome_ranges if low <= dice_roll <= high), None)
            else:
                selected_outcome = None
                print(f"Warning: No outcome ranges generated for {character}", file=sys.stderr)

            outcomes.append({"character": character, "outcome": selected_outcome})
    
        # Final structured result
        result = {
            "Selected Characters": selected_characters,
            "Outcome Ranges": outcome_ranges_list,
            "Dice Rolls": dice_rolls,
            "Outcomes": outcomes
        }
    
        # Print the JSON result to stdout
        print(json.dumps(result))
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
`;

    $.model = "gpt-4.1-mini";
    $.temperature = 1.0;

    await $.user`Generate a Python script that simulates dice rolls for the following characters to determine outcomes based on the player's user input and their actions in a fantasy RPG context. Use these JSON strings for parsing:

    PCs: ${pcsJson}
    NPCs: ${npcsJson}
    Monsters: ${monstersJson}
    
    Here is the player action to adjudicate as the top priority based on the current game state:\nUser Input:\n${userInput.trim()}

    The script should:
    - Deserialize these JSON strings into lists for PCs, NPCs, and Monsters.
    - Arbitrarily decide the number of potential outcomes (between 2 and 6) for each character before writing the Python code.
    - Generate **2-6 unique potential outcomes** for each character. Each potential outcome must be based on the user input, conversation history, and game console and be distinct and contextually relevant in a way that resolves the player's user input as the top priority. For the PC (player character), outcomes must directly adjudicate the player's action as stated in the user input. If the player is making a simple inquiry asking about objects or for more details about something or engaged in dialogue with NPCs or monsters, then the outcomes should be oriented to what is discovered. For NPCs and monsters, outcomes should still be based on the player's user input, conversation history and the game console, responding to the player as applicable while reflecting the NPCs' behavior, motivations, and context in the current room. In that vein, NPC and monster actions and dialogue must be geared towards what the player is saying and doing.
    - Assign **different narrative consequences** for each die roll range (e.g., 1-5, 6-10, etc.) per character, ensuring a variety of potential outcomes per character. Avoids repetition of the same outcome for all ranges. Each potential outcome for each die roll range must be unique!
    - If the player is attempting to search the room or solve the puzzle, the potential outcomes should fully consider whether all the steps of the puzzle in Puzzle Solution: have been met or if there obstacles to the search or not. Success or failure should be an option. 
    - Roll a 1d20 die and select an outcome for each character based on the roll.
    - Print the outcomes in JSON format, where each outcome includes the character name, the roll, and the narrative consequence of that roll.

    The Python code should handle exceptions and log errors, including making certain to include error handling for NameError, ValueError, and any other exceptions, printing detailed error messages to stderr or stdout for debugging purposes. 
    
    Based on the provided user input, the conversation history and the current game console, adjudicate the player's actions. Consider NPCs in the party, monsters in the room, and environmental elements in the game console when generating potential outcomes, but do not generate any new NPCs, monsters, objects or exits in the room. Instead, only reference the NPCs, monsters, objects and exits from the game console. Take no actions on behalf of the PC if not stated in the user prompt but it is ok to create actions for any NPCs or monsters in the room, especially those that respond to the player.
                
    Create between 2-6 possible, unique outcomes per character dynamically, with each outcome having a different narrative consequence by assigning a reasonable probability to an event, weighting the dice as necessary to give an an advantage or disadvantage given the circumstances and to prevent cheating if a character attempts to do something that is simply impossible. If the player directly interacts with the NPCs in the party and/or the monsters in the room, include the potential outcomes of the interaction. Do not ask for more details or clarification. Use the provided input and game state to determine everything necessary.

    For each outcome, decide the dice roll ranges that apply for each of the 2-6 potential outcomes per character, based on what would make the story more interesting. Then roll a dice and select the outcome based on the ranges you have generated.
    
    Execute the following Python code to roll and select the outcomes:

    ${pythonScript}
    
    Only include the Python code to be executed as plain text without the python specifier and removing any backticks from the script output, with no other words like Generated Python Code: or backticks or quotes wrapping the code or anything else whatsoever, just the code with the dice ranges and potential outcomes included in the exact code structure stipulated so that the Linux server can process it as is without any syntax or non-zero errors. Stick to the format provided. No backticks!
    
    ${errorLogSection}`;

    const pythonCode = (await $.assistant.generation({ maxTokens: 300 })).content;
    console.log("Generated Python Code:", pythonCode);
    return pythonCode;
}

async function adjudicateActionWithSimulation($, userInput, updatedGameConsole, activeTask = null, maxRetries = 3, delayMs = 1000) {
  const coords = sharedState.getLastCoords();
  actionDice.begin('exploration', `${coords.x},${coords.y},${coords.z}`, broadcast);
  try {
    return await resolveActionWithSimulation($, userInput, updatedGameConsole, activeTask, maxRetries, delayMs,
      gameConsoleForPerception(updatedGameConsole));
  } finally {
    actionDice.end();
  }
}

async function resolveActionWithSimulation($, userInput, updatedGameConsole, activeTask = null, maxRetries = 3, delayMs = 1000,
  perceivedGameConsole = updatedGameConsole) {
  if (!activeTask) {
    const tasks = sharedState.getCurrentTasks?.() || [];
    const idx   = sharedState.getCurrentTaskIndex?.() || 0;
    activeTask  = tasks[idx] || null;
  }
    let attempt = 0;
    let initialOutcomes = null;
    let additionalOutcomes = null;
    let gameUpdateResult = null;

    while (attempt < maxRetries) {
        try {
            console.log(`Adjudication Process Attempt: ${attempt + 1}/${maxRetries}`);
            console.log("User Input:", userInput);
            console.log("Initial Game Console State:", updatedGameConsole);

            // Step 1: Generate initial outcomes
            console.log("Generating outcomes...");
            const outcomesResult = initialOutcomes || await generateOutcomes($, userInput, perceivedGameConsole, activeTask);
            if (outcomesResult.cancelled) return { narrative: outcomesResult.reason, updatedGameConsole };

            // Validate outcomes result
            if (outcomesResult.error) {
                console.error("Error generating outcomes:", outcomesResult.error);
                throw new Error("Outcome generation failed");
            }

            console.log("Generated Outcomes:", outcomesResult);

            // Assign `outcomesResult` to `initialOutcomes`
            initialOutcomes = outcomesResult;
            console.log("Parsed Initial Outcomes:", initialOutcomes);

            // Ensure `initialOutcomes` exists before proceeding
            if (!initialOutcomes) {
                throw new Error("initialOutcomes is undefined. Cannot proceed with adjudication.");
            }

            // Step 2: Generate additional outcomes using `generateAdditionalOutcomes`
            console.log("Generating additional outcomes...");
            additionalOutcomes = additionalOutcomes || await generateAdditionalOutcomes($, outcomesResult, updatedGameConsole, userInput, activeTask);

            console.log("Generated Additional Outcomes:", additionalOutcomes);

            // Step 3: Update the game console using `processGameUpdate`
            console.log("Updating Game Console...");
            if (!gameUpdateResult && typeof CombatLife !== 'undefined') await prepareEnvironmentalSurvival(additionalOutcomes, updatedGameConsole);
            gameUpdateResult = gameUpdateResult || processGameUpdate(additionalOutcomes, updatedGameConsole);
            console.log("Updated Game Console:", gameUpdateResult);
            if (typeof ActionFeedback !== 'undefined' && typeof broadcast === 'function') {
                for (const notice of ActionFeedback.adjudication(initialOutcomes, additionalOutcomes)) ActionFeedback.publish(broadcast, sharedState, notice);
            }

            // Step 4: Generate the narrative
            console.log("Generating Narrative...");
            const narrative = generateNarrative(initialOutcomes, additionalOutcomes, userInput);
            console.log("Generated Narrative:", narrative);
            if (typeof CampaignMemory !== 'undefined') CampaignMemory.rememberCommit(sharedState, userInput, initialOutcomes,
              additionalOutcomes, updatedGameConsole, gameUpdateResult, activeTask,
              typeof broadcast === 'function' ? broadcast : null);
            
            if (typeof sharedState.setLastAdjudication === 'function') {
                sharedState.setLastAdjudication({
                  taskBinding: taskBinding(activeTask),
                  roomKey: (updatedGameConsole.match(/Coordinates: X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/) || []).slice(1,4).join(','),
                  questAttempted: !!additionalOutcomes.questAttempted,
                  questSucceeded: !!additionalOutcomes.questSucceeded,
                  prereqsMet: !!additionalOutcomes.prereqsMet,
                  actionKind: activeTask?.actionKind || null,
                  taskType: activeTask?.type || null
                });
              }

            return { narrative, updatedGameConsole: gameUpdateResult, adjudicationMetadata: initialOutcomes.metadata || [] };
        } catch (error) {
            console.error(`Error on attempt ${attempt + 1}: ${error.message}`);
            if (attempt + 1 < maxRetries) {
                console.log(`Retrying after ${delayMs}ms...`);
                await new Promise((resolve) => setTimeout(resolve, delayMs));
            } else {
                console.error("Maximum retries reached. Failing the adjudication process.");
                throw new Error("Adjudication process failed after maximum retries.");
            }
        }
        attempt++;
    }
}

async function adjudicateActionWithPythonSimulation($, userInput, updatedGameConsole, maxRetries = 3, delayMs = 1000) {
    let attempt = 0;
    let initialOutcomes = null; // Ensure `initialOutcomes` is defined in the outer scope

    while (attempt < maxRetries) {
        try {
            console.log(`Adjudication Process Attempt: ${attempt + 1}/${maxRetries}`);
            console.log("User Input:", userInput);
            console.log("Initial Game Console State:", updatedGameConsole);

            try {
                // Step 1: Generate outcomes directly using JavaScript and Retort
                console.log("Generating outcomes...");
                const outcomesResult = await generateOutcomes($, userInput, updatedGameConsole);

                // Validate outcomes result
                if (outcomesResult.error) {
                    console.error("Error generating outcomes:", outcomesResult.error);
                    throw new Error("Outcome generation failed");
                }

                console.log("Generated Outcomes:", outcomesResult);

                // Parse the outcomes into `initialOutcomes` format
                initialOutcomes = outcomesResult; // Assign directly, as `outcomesResult` is already in the expected format
                console.log("Parsed Initial Outcomes:", initialOutcomes);

            } catch (error) {
                console.error("Failed to generate or parse outcomes:", error.message);
                throw new Error("Failed to generate or parse outcomes");
            }

            // Ensure `initialOutcomes` exists before proceeding
            if (!initialOutcomes) {
                throw new Error("initialOutcomes is undefined. Cannot proceed with adjudication.");
            }

            // Step 2: Generate and execute the second Python script
            const additionalPythonCode = await generateAdditionalOutcomesPython(
                $, 
                initialOutcomes, 
                updatedGameConsole, 
                userInput, 
                (errorLogs = "")
            );
            console.log("Generated Additional Python Code:", additionalPythonCode);

            const additionalPythonOutput = await executePython(additionalPythonCode, 10, 1000, async () => {
                console.log("Regenerating additional Python script...");
                return await generateAdditionalOutcomesPython(
                    $, 
                    initialOutcomes, 
                    updatedGameConsole, 
                    userInput, 
                    (errorLogs = "")
                );
            });
            console.log("Additional Python Output:", additionalPythonOutput);

            // Parse the additional outcomes
            let additionalOutcomes;
            try {
                additionalOutcomes = JSON.parse(additionalPythonOutput.trim());
                console.log("Parsed Additional Outcomes:", additionalOutcomes);
            } catch (error) {
                console.error("Error parsing additional Python output:", error.message);
                console.log("Raw Additional Output for Debugging:", additionalPythonOutput);
                throw new Error("Failed to parse additional Python output");
            }

            // Step 3: Update the game console using `processGameUpdate`
            console.log("Updating Game Console...");
            if (typeof CombatLife !== 'undefined') await prepareEnvironmentalSurvival(additionalOutcomes, updatedGameConsole);
            const gameUpdateResult = processGameUpdate(additionalOutcomes, updatedGameConsole);
            console.log("Updated Game Console:", gameUpdateResult);

            // Step 4: Generate the narrative
            console.log("Generating Narrative...");
            const narrative = generateNarrative(initialOutcomes, additionalOutcomes, userInput);
            console.log("Generated Narrative:", narrative);

            return { narrative, updatedGameConsole: gameUpdateResult };
        } catch (error) {
            console.error(`Error on attempt ${attempt + 1}: ${error.message}`);
            if (attempt + 1 < maxRetries) {
                console.log(`Retrying after ${delayMs}ms...`);
                await new Promise((resolve) => setTimeout(resolve, delayMs));
            } else {
                console.error("Maximum retries reached. Failing the adjudication process.");
                throw new Error("Adjudication process failed after maximum retries.");
            }
        }
        attempt++;
    }
}

async function prepareEnvironmentalSurvival(outcomes, text) {
    if (typeof CombatLife === 'undefined') return;
    const fatal = CombatLife.actors(text).filter(a => a.hp > 0 && Number(outcomes.trap_damage?.[a.name]) >= a.hp);
    if (!fatal.length) return;
    const ownAction = !actionDice.active;
    if (ownAction) actionDice.begin('exploration', CombatLife.actors(text).length && Inhabitants.roomKey(text.match(/^Coordinates:[ \t]*(.*)$/m)?.[1]), broadcast);
    try {
      outcomes.survivalSaves ||= {};
      for (const actor of fatal) {
        const roll = await actionDice.roll(CombatLife.survivalPlan(actor));
        if (roll) outcomes.survivalSaves[actor.name] = roll.natural;
        else outcomes.trap_damage[actor.name] = 0;
      }
    } finally { if (ownAction) actionDice.end(); }
}
function processGameUpdate(additionalOutcomes, updatedGameConsole) {
    const db = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
    const result = applyAdditionalOutcomes(additionalOutcomes, updatedGameConsole, db);
    Object.assign(additionalOutcomes, { new_objects: result.discoveries, new_exit: result.exit,
        xp_awarded: result.xp, trap_damage: result.damage });
    sharedState.setRoomNameDatabase(JSON.stringify(result.database));
    sharedState.setUpdatedGameConsole(result.console);
    if (typeof CombatLife !== 'undefined') {
      const before = CombatLife.actors(updatedGameConsole), after = CombatLife.actors(result.console);
      for (const [name, amount] of Object.entries(result.damage || {})) {
        const actor = before.find(a => a.name === name), next = after.find(a => a.name === name);
        if (actor && next && amount > 0) CombatLife.apply(result.database, sharedState.getDungeonRunId(), actor, next.hp,
          additionalOutcomes.survivalSaves?.[name], { damage: amount, geoKey: result.roomKey });
      }
      CombatLife.commit(sharedState, result.database, result.console);
      result.console = sharedState.getUpdatedGameConsole();
    }
    // Keep live actor HP/XP consistent with the same sheets displayed in the console.
    if (sharedState.getCombatCharactersString && sharedState.setCombatCharactersString) {
        const sheets = [...parseSheets(result.console.match(/PC:([\s\S]*?)(?=NPCs in Party:|$)/)?.[1], 'pc'),
            ...parseSheets(result.console.match(/NPCs in Party:([\s\S]*?)(?=Monsters in Room:|$)/)?.[1], 'npc')];
        const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
        roster.forEach(actor => {
            const sheet = sheets.find(s => s.name.toLowerCase() === String(actor.name).toLowerCase());
            if (sheet) { actor.hp = sheet.hp; actor.xp = sheet.xp; }
        });
        sharedState.setCombatCharactersString(JSON.stringify(roster.filter(actor => actor.hp === undefined || Inhabitants.isAlive(actor))));
    }
    console.info('[AdjudicationApplied]', JSON.stringify({ roomKey: result.roomKey, objects: result.discoveries,
        exit: result.exit, xp: result.xp, damage: result.damage }));
    return result.console;
}

async function adjudicateActionWithCodeInterpreter(userInput, updatedGameConsole) {
    try {
        // Extract PC details from the updatedGameConsole
        const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party))/);
        const npcsDetails = updatedGameConsole.match(/NPCs in Party:([\s\S]*?)(?=(Monsters in Room))/);
        const monstersDetails = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties))/);
        
        // Parse PCs
        let pcs = [];
        if (pcDetails) {
            let pcSection = pcDetails[1].trim();
            let pcLines = pcSection.split('\n').map(line => line.trim()).filter(line => line.length > 0);
            if (pcLines.length > 0 && pcLines[0] !== 'None') {
                pcs.push(pcLines[0]); // First line is the character name
            }
        }

        // Parse NPCs
        let npcs = [];
        if (npcsDetails) {
            let npcsSection = npcsDetails[1].trim();
            let lines = npcsSection.split('\n').map(line => line.trimRight());
            for (let line of lines) {
                if (line.trim().length === 0) {
                    continue; // Skip empty lines
                }
                if (!line.startsWith(' ') && !line.startsWith('\t')) {
                    if (line !== 'None') {
                        npcs.push(line.trim());
                    }
                }
            }
        }

        // Parse Monsters
        let monsters = [];
        if (monstersDetails) {
            let monstersSection = monstersDetails[1].trim();
            let lines = monstersSection.split('\n').map(line => line.trimRight());
            for (let line of lines) {
                if (line.trim().length === 0) {
                    continue; // Skip empty lines
                }
                if (!line.startsWith(' ') && !line.startsWith('\t')) {
                    if (line !== 'None') {
                        monsters.push(line.trim());
                    }
                }
            }
        }

        // Serialize the arrays into JSON strings
        const pcsJson = JSON.stringify(pcs);
        const npcsJson = JSON.stringify(npcs);
        const monstersJson = JSON.stringify(monsters); 

        // Ensure thread is initialized
    /*    const thread = await createThread();

        // Debugging: Check if the thread is properly created
        console.log("Thread object:", thread);*/

        // Process the most recent assistant message if necessary (kept for completeness)
   /*     let mostRecentAssistantMessage = ''; 
        dialogueParts.forEach(part => {
            if (part.startsWith('$.assistant ')) {
                mostRecentAssistantMessage = part.replace('$.assistant ', '').replace(/`$/, '').trim();
            } else if (mostRecentAssistantMessage && !part.startsWith('$.user ')) {
                mostRecentAssistantMessage += `\n${part.trim()}`;
            }
        });

        // Send the most recent assistant message to the thread if available
        if (mostRecentAssistantMessage) {
            await client.beta.threads.messages.create(thread.id, {
                role: "assistant",
                content: mostRecentAssistantMessage
            });
        }*/

        // Add a message to provide game context with both userInput and updatedGameConsole
        await client.beta.threads.messages.create(thread.id, {
            role: "user",
            content: `Here is the action to adjudicate based on the current game state:\nUser Input:\n${userInput.trim()}\n\nGame Console:\n${updatedGameConsole.trim()}`
        });

        // Log the Python code to be executed
       const pythonCode = `
        import random
        import json
        
        # Deserialize the JSON strings into Python lists
        pcs = json.loads('''${pcsJson}''')
        npcs = json.loads('''${npcsJson}''')
        monsters = json.loads('''${monstersJson}''')
        
        try:
            # Logging to confirm we have valid input
            print(f"PCs: {pcs}, NPCs: {npcs}, Monsters: {monsters}")
            
            # Combine all characters into a single list
            selected_characters = pcs + npcs + monsters
            if not selected_characters:
                raise ValueError("No characters were selected for the dice roll.")
        
            print(f"Selected characters: {selected_characters}")
            
            # Store dice rolls and outcomes
            dice_rolls = [] 
            outcomes = []
            outcome_ranges_list = [] 
            
            # Determine the number of dice rolls based on the current circumstances and in part by number of characters, but the assistant should choose how many rolls are necessary to keep the narrative running smoothly and to avoid overly complex situations. Not every character needs an overt action each turn.
        
            # Outcome descriptions are generated dynamically based on context
            def generate_outcome_description(i, j, low, high):
                descriptions = [
                    # Add context-based descriptions using placeholders for PC, NPCs, and Monsters in the following format:
                    # "PC description (Roll: {low}-{high})."
                    # "NPC description (Roll: {low}-{high})."
                    # "Monster description (Roll: {low}-{high})."
                    # The code interpreter will decide the specific descriptions based on game context.
                    
                    f"PC description (Roll: {low}-{high}).",
                    f"NPC description (Roll: {low}-{high}).",
                    f"Monster description (Roll: {low}-{high})."
                ]
                return descriptions[j % len(descriptions)]  # Cycle through the descriptions for variety
        
            # Generate outcome ranges and roll the dice for selected characters
            for i, character in enumerate(selected_characters):
                num_outcomes = random.randint(2, 6)  # Number of outcomes for this character
                outcome_ranges = []
                
                step = 20 // num_outcomes  # Divide the 20-sided die into equal parts
                for j in range(num_outcomes):
                    low = j * step + 1
                    high = (j + 1) * step if j < num_outcomes - 1 else 20  # Ensure the last range includes 20
                    outcome = generate_outcome_description(i, j, low, high)
                    outcome_ranges.append((low, high, outcome))
                
                outcome_ranges_list.append(outcome_ranges)
                print(f"Outcome ranges for {character}: {outcome_ranges}")
            
                # Roll the dice for this character
                dice_roll = random.randint(1, 20)  # Roll a 20-sided dice
                dice_rolls.append({"character": character, "roll": dice_roll})
                print(f"Dice roll for {character}: {dice_roll}")
                
                # Determine the selected outcome based on the roll
                selected_outcome = None
                for low, high, description in outcome_ranges:
                    if low <= dice_roll <= high:
                        selected_outcome = description
                        break
                outcomes.append({"character": character, "outcome": selected_outcome})
                print(f"Selected outcome for {character}: {selected_outcome}")
            
            # Return the results in a structured way
            result = {
                "Selected Characters": selected_characters,
                "Outcome Ranges": outcome_ranges_list,
                "Dice Rolls": dice_rolls,
                "Outcomes": outcomes
            }
            
            print("Final result:", result)
        
        except NameError as ne:
            print(f"NameError: {ne}")
        except ValueError as ve:
            print(f"ValueError: {ve}")
        except Exception as e:
            print(f"An unexpected error occurred: {e}")
        `;
        console.log("Executing Python Code:", pythonCode);

        // Run the Assistant with Python code to dynamically create outcome ranges and decide based on narrative factors
        const run = await client.beta.threads.runs.create(thread.id, {
            assistant_id: 'asst_VVDXTMlS7G8XxRaZItFc9fYU', // Using your existing assistant ID
            // assistant_id: assistant.id,
            instructions: `
                Based on the conversation history, the provided user input, and the current game console, determine the most relevant action to adjudicate. Consider NPCs in the party, monsters in the room, and environmental elements in the game console when generating potential outcomes, but do not generate any new NPCs, monsters, objects or exits in the room. Instead, only reference the NPCs, monsters, objects and exits from the game console. Take no actions on behalf of the PC if not stated in the user prompt but it is ok to create actions for any NPCs or monsters in the room.
                
                Create between 2-6 possible outcomes dynamically, with each outcome having a different narrative consequence by assigning a reasonable probability to an event, weighting the dice as necessary to give an an advantage or disadvantage given the circumstances and to prevent cheating if a character attempts to do something that is simply impossible. If the player directly interacts with the NPCs in the party and/or the monsters in the room, include the potential outcomes of the interaction. Do not ask for more details or clarification. Use the provided input and game state to determine everything necessary.

                For each outcome, decide the dice roll ranges that apply, based on what would make the story more interesting. Then roll a dice and select the outcome based on the ranges you have generated. Execute the following Python code to roll and select the outcome:

                \`\`\`python
                ${pythonCode}
                \`\`\`

                Based on the selected outcome, write a detailed description of what happened, taking into account the NPCs, monsters, and environment, comprehensively and seamlessly weaving a narrative using only prose (don't mention the die rolls). Never end a response with a question including by asking what the player would like to do next.
            `,
            tools: [{ type: "code_interpreter" }],
            tool_resources: {
                file_search: {
                    vector_store_ids: ['vs_lIsRybqFqTqhhie5MATvAeYq'] // Using the provided vector store ID
                }
            }
        });

        // Polling mechanism with retries
        let retries = 0;
        const maxRetries = 30; // Adjust this based on expected time to complete (e.g., 30 retries at 2s each = 1 minute)
        const waitTime = 2000; // 2 seconds wait time between polls

        let completedRun = await checkRunStatus(thread.id, run.id);
        while (completedRun.status !== 'completed' && retries < maxRetries) {
            console.log(`Polling status: ${completedRun.status}. Attempt: ${retries + 1}`);
            await new Promise(resolve => setTimeout(resolve, waitTime)); // Wait before next poll
            completedRun = await checkRunStatus(thread.id, run.id);
            retries++;
        }

        if (completedRun.status === 'completed') {
            console.log('Run completed successfully.');
            const runSteps = await client.beta.threads.runs.steps.list(thread.id, run.id);
            console.log("Run Steps:", JSON.stringify(runSteps, null, 2));

            const codeStep = runSteps.data.find(step => step.step_details?.tool_calls?.[0]?.code_interpreter);
            if (codeStep) {
                const codeInterpreterCall = codeStep.step_details.tool_calls[0].code_interpreter;
                console.log("Executed Python Code Input:", codeInterpreterCall.input);

                if (codeInterpreterCall.outputs && codeInterpreterCall.outputs.length > 0) {
                    codeInterpreterCall.outputs.forEach(output => {
                        if (output.logs) {
                            console.log("Python Execution Logs:", output.logs);
                        }
                    });
                } else {
                    console.log("No outputs or logs were generated by the Python code.");
                }
            }

            const messages = await client.beta.threads.messages.list(thread.id);
            const assistantMessage = messages.data.find(message => message.role === 'assistant');
            let assistantResponse = '';

            if (Array.isArray(assistantMessage.content)) {
                assistantResponse = assistantMessage.content.map(item => item.text.value).join('\n');
            } else {
                assistantResponse = assistantMessage.content;
            }

            if (typeof assistantResponse === 'string') {
                assistantResponse = assistantResponse.trim();
            }

            updateCurrentSituation(assistantResponse);
            return currentSituation;

        } else {
            throw new Error(`Run did not complete. Status: ${completedRun.status}`);
        }
    } catch (error) {
        console.error('Error adjudicating action:', error.response ? error.response.data : error.message);
        throw new Error("Failed to adjudicate action");
    }
}

async function addUserMessageToThread(userInput) {
    try {
        // Check if userInput is empty or contains only whitespace
        if (!userInput || userInput.trim() === '') {
            console.warn("No user input to add to thread.");
            return;
        }

        // Ensure thread is initialized
        const thread = await createThread();
        // Debugging: Check if the thread is properly created
        console.log("Thread object:", thread);

        await client.beta.threads.messages.create(thread.id, {
            role: "user",
            content: userInput.trim()
        });
    } catch (error) {
        console.error("Error adding user message to thread:", error);
    }
}

async function addAssistantMessageToThread() {
    // Ensure thread is initialized
    try {
        const thread = await createThread();
    
            // Process the most recent assistant message if necessary (kept for completeness)
            let mostRecentAssistantMessage = ''; 
            dialogueParts.forEach(part => {
                if (part.startsWith('$.assistant ')) {
                    mostRecentAssistantMessage = part.replace('$.assistant ', '').replace(/`$/, '').trim();
                } else if (mostRecentAssistantMessage && !part.startsWith('$.user ')) {
                    mostRecentAssistantMessage += `\n${part.trim()}`;
                }
            });
    
        await client.beta.threads.messages.create(thread.id, {
            role: "assistant",
            content: mostRecentAssistantMessage.trim()
        });
    } catch (error) {
        console.error("Error adding assistant message to thread:", error);
    }
}

async function logThreadMessages() {
    try {
        const thread = await createThread();
        const messagesResponse = await client.beta.threads.messages.list(thread.id);
        let messages = messagesResponse.data;

        // Reverse the messages to display oldest to newest
        messages = messages.reverse();

        console.log("\n--- Thread Messages ---");
        messages.forEach((message, index) => {
            let content = message.content;

            if (typeof content === 'object') {
                if (content.text && content.text.value) {
                    content = content.text.value;
                } else {
                    content = JSON.stringify(content, null, 2);
                }
            }

            console.log(`\nMessage ${index + 1} (${message.role}):\n${content}`);
        });
        console.log("\n--- End of Thread Messages ---\n");
    } catch (error) {
        console.error("Error retrieving thread messages:", error);
    }
}

  if (options.prepareNextQuest) {
    const Handoff = require('./questStepHandoff');
    if (options.prepareNextQuest.runId !== sharedState.getDungeonRunId() || !Handoff.pending(sharedState))
      return { activeTask: null, questJustSeeded: false };
    const runtime = GraveMasterProtocol.runtimeFor(sharedState);
    return runtime.run(runtime.retort(async $ => {
      StoryPrompts.appendOriginal($);
      await $.user`Private preparation of the next already-established quest step. This is not a player action. Preserve completed steps and the campaign's existing boss and room bindings. Do not claim the player witnessed, accepted, or completed anything.`;
      return seedAndManageQuest($, sharedState.getUpdatedGameConsole(), '', null, true);
    }));
  }

  if (options.prepareOpeningQuest) {
    if (require('node:worker_threads').isMainThread) throw Error('Opening quest preparation requires an isolated worker.');
    const job = options.prepareOpeningQuest, Opening = require('./openingQuestPreparation');
    if (job.runId !== sharedState.getDungeonRunId() || job.key !== '0,0,0') throw Error('Stale opening quest order.');
    const base = JSON.parse(roomNameDatabaseString || '{}'), runtime = GraveMasterProtocol.runtimeFor(sharedState);
    return runtime.run(runtime.retort(async $ => {
      StoryPrompts.appendOriginal($);
      await $.user`Private opening-quest authoring, not a player turn. Prepare the existing quest pipeline once using this campaign. The introduction will be bound to whichever second room the player enters. Do not claim the player accepted, completed or witnessed anything. Keep all required elements in real engine-bound locations. ${updatedGameConsole}`;
      await generateQuest($, job);
      const database = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
      const bossName = Opening.line(updatedGameConsole, 'Next Boss Room');
      database[job.bossKey] ||= { name: bossName, objects: [], exits: {}, monsters: { inRoom: 'None', state: 'None' } };
      sharedState.setRoomNameDatabase(JSON.stringify(database)); roomNameDatabaseString = sharedState.getRoomNameDatabase();
      const result = await seedAndManageQuest($, updatedGameConsole, '', null, true, job);
      if (!result.activeTask?.id) throw Error('Opening quest has no validated first task.');
      await Opening.authorIntroduction($, sharedState, result.activeTask);
      const artifact = { stage: 'quest', jobId: job.id, runId: job.runId, base,
        rooms: JSON.parse(sharedState.getRoomNameDatabase()), quest: sharedState.getCurrentQuest(), task: result.activeTask,
        fields: Object.fromEntries(Opening.labels.map(label => [label, Opening.line(sharedState.getUpdatedGameConsole(), label)])) };
      options.onBuildCheckpoint?.(artifact); return artifact;
    }));
  }

  if (options.prepareRoom) {
    if (require('node:worker_threads').isMainThread) throw Error('Background construction requires an isolated worker.');
    const job = options.prepareRoom, Build = require('./roomBuildState');
    const buildStage = job.stage || 'all';
    if (!['all', 'population', 'geometry', 'music', 'art'].includes(buildStage)) throw Error('Unknown room build stage.');
    const database = JSON.parse(roomNameDatabaseString || '{}'), target = database[job.key];
    const buildBase = job.baseRooms || JSON.parse(JSON.stringify(database));
    if (!target || target.name !== job.name || sharedState.getDungeonRunId() !== job.runId) throw Error('Stale room work order.');
    const resumeStage = buildStage === 'all' && job.resumeStage && target.preparedBuild?.id === job.id &&
      target.preparedBuild?.stage === job.resumeStage ? job.resumeStage : null;
    require('./roomBuildTopology').prepare(database, job.key, { seed: job.runId,
      protectedKeys: new Set([...(job.assignment?.assignments || []).filter(other => other.owner !== job.id).map(other => other.destination),
        ...(job.assignment?.reservations || []).filter(other => other.id !== job.id).map(other => other.key)]) });
    sharedState.setRoomNameDatabase(JSON.stringify(database)); roomNameDatabaseString = sharedState.getRoomNameDatabase();
    updatedGameConsole = Build.projectConsole(updatedGameConsole, target, job.key, database,
      { pending: target.populationComplete !== true });
    sharedState.setUpdatedGameConsole(updatedGameConsole);
    const runtime = GraveMasterProtocol.runtimeFor(sharedState);
    const checkpoint = stage => {
      const candidate = sharedState.getRoomDungeonForSimulation(job.coords);
      let music = sharedState.getRoomMusic(job.coords);
      if (music && (stage === 'music' || stage === 'complete')) {
        const archive = require('./sidArchive').record(music, { roomKey: job.key, runId: job.runId });
        music = { ...music, archive: { id: archive.id } };
      }
      const result = { runId: job.runId, key: job.key, stage,
        rooms: JSON.parse(sharedState.getRoomNameDatabase() || '{}'),
        dungeon: candidate?.layout && candidate?.cells ? candidate : null, music };
      const scoped = Build.scopeArtifact(job, result, buildBase);
      options.onBuildCheckpoint?.(scoped); return scoped;
    };
    return runtime.run(runtime.retort(async $ => {
      StoryPrompts.appendOriginal($);
      await $.user`Background construction work order for ${job.name} at ${job.key}. Author this registered room only, using the supplied adventure, regional and quest context. The PC game server alone owns live state, assignments and commits. Other assigned destinations and visited rooms are read-only context; shared topology is a proposal for the PC. Other assignments: ${(job.assignment?.assignments || []).filter(other => other.owner !== job.id && !['complete', 'failed', 'discarded', 'cancelled'].includes(other.phase)).map(other => other.destination).join(', ') || 'none'}. Do not simulate a player turn, advance a quest or make a character act.${job.assignment?.livingRegion ? '\nLiving-region obligations for this room (engine-reserved and checked when the room is returned; keep these exits, this identity and these places, and author the scenery, people and story around them): ' + JSON.stringify(job.assignment.livingRegion) : ''}\n${updatedGameConsole}`;
      if (buildStage === 'population' || buildStage === 'all' && !resumeStage) await $.run(agent => generateMissingRoomDetails(agent, null, job));
      const populated = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
      populated[job.key].description = updatedGameConsole.match(/^Room Description:[ \t]*(.*)$/m)?.[1] || '';
      populated[job.key].puzzleDescription = updatedGameConsole.match(/^Puzzle in Room:[ \t]*(.*)$/m)?.[1] || 'None';
      populated[job.key].puzzleSolution = updatedGameConsole.match(/^Puzzle Solution:[ \t]*(.*)$/m)?.[1] || 'None';
      sharedState.setRoomNameDatabase(JSON.stringify(populated)); roomNameDatabaseString = sharedState.getRoomNameDatabase();
      if (buildStage === 'population') return checkpoint('population');
      if (buildStage === 'all' && !resumeStage) checkpoint('population');
      const description = Build.description(populated[job.key]);
      if (buildStage === 'geometry' || buildStage === 'all' && (!resumeStage || resumeStage === 'population')) {
      await buildGeneratedRoom($, description, updatedGameConsole.match(/^Puzzle in Room:[ \t]*(.*)$/m)?.[1] || 'None', false, {});
      const dungeon = sharedState.getRoomDungeonForSimulation(job.coords);
      const population = populationService.prepare(updatedGameConsole, dungeon);
      const built = JSON.parse(sharedState.getRoomNameDatabase() || '{}');
      built[job.key].inhabitants = population; sharedState.setRoomNameDatabase(JSON.stringify(built));
      checkpoint('geometry');
      if (buildStage === 'geometry') return;
      }
      if (buildStage === 'music' || buildStage === 'all' && resumeStage !== 'music') {
      await $.run(agent => getOrGenerateRoomMusic(agent, job.coords, description, []));
      checkpoint('music');
      if (buildStage === 'music') return;
      }
      await require('./roomIllustration').createService(sharedState).ensure(job.key, job.runId);
      if (buildStage === 'art') return checkpoint('art');
      return checkpoint('complete');
    }));
  }

    if (directCombat && !options.realtimeEncounter) {
      console.info('[CombatStart]', JSON.stringify({ source: 'explicit-attack', target: directCombat.name, allegiance: directCombat.allegiance || directCombat.state }));
      const result = await handleCombatRound({}, userInput, combatMode);
      let combatLog = result.combatLog || '';
      try { const RC = rangedHook(); RC?.endRound(sharedState);
        if (/monsters? (have been |are )?defeated|combat (is )?over|victory/i.test(combatLog)) { const rec = RC.endCombat(sharedState); if (rec.length) combatLog += '\n' + rec.map(r => `Recovered ${r.recovered} ${r.ammo} for the ${r.weapon}.`).join('\n'); }
      } catch (error) { console.warn('[ranged] after-round', error.message); }
      return { content: combatLog, updatedGameConsole: sharedState.getUpdatedGameConsole(),
        combatCharactersString: sharedState.getCombatCharactersString(), roomNameDatabaseString: sharedState.getRoomNameDatabase(), combatRoundOnly: true };
    }
    if (options.realtimeEncounter) {
      const result = await handleCombatRound({}, '__ENCOUNTER_DEFENCE__', combatMode);
      updatedGameConsole = sharedState.getUpdatedGameConsole();
      return { content: `${options.realtimeEncounter} confronts the party.\n${result.combatLog}`,
        updatedGameConsole, combatCharactersString: sharedState.getCombatCharactersString(),
        roomNameDatabaseString: sharedState.getRoomNameDatabase(), combatRoundOnly: true };
    }
    try {
    if (typeof CampaignMemory !== 'undefined' && CampaignMemory.prepare && !combatMode) await CampaignMemory.prepare(sharedState, userInput);
    const gameRetort = GraveMasterProtocol.runtimeFor(sharedState).retort;
    return await run(gameRetort(async ($) => {
    $.model = "gpt-4.1-mini";
    $.temperature = 1.2;
//    await $.run($ => generateMissingRoomDetails($)); 

            // If the player arrived via the sprite review "Save & Continue" (special __START_WITH_CHARACTER__ path),
            // a full character (with chosen sprite) was set via setCurrentPC. Inject the selection fact here
            // (in the *same* retort session that will generate the first room response) so the model knows
            // to start directly in the Ruined Temple Entrance and does *not* re-offer the 1/2/3 start menu.

            const coreMessageStart = Array.isArray($.messages) ? $.messages.length : -1;
            if (typeof WorldSetting !== 'undefined' && WorldSetting.current()) StoryPrompts.appendOriginal($);
            else if (typeof StoryPrompts !== 'undefined' && StoryPrompts.isHolodek1()) $.user`${StoryPrompts.SHORT_GM}${StoryPrompts.settingOnce($)}`; // holodek-1 only: compact rules instead of the inline 12.5k-token lore copy
            else $.user`Instructions for the Grave Master:
            
            Hereafter, 'You' refers to you, who is adminstering this chat, which hereafter you shall refer to as the Grave Master. 'Me' and 'I' refers to the user, the player and me, the person writing this. You must store the following words into memory: Using all of the real-time game information from Current Game Console and the die rolls, write an AI-generated fantasy roleplaying interactive fiction game wherein Assistant is the Grave Master, the user is the player, and let's play in ChatGPT. Make up the story as you go including imagining the names and histories of people, places and things encountered, but you must allow me, the player, to type the commands, allowing for potential failure. Make it strange, unusual and as thought-provoking as possible. The Grave Master must always obey the player's commands and selections without improvisation and must not make any decisions or take any actions on behalf the player, however the Grave Master must describe and control the actions of all NPCs and monsters in the Current Game Console in the assistant prompt. The Grave Master must always do its best and follow the instructions as written herein without improvisation no matter what and is responsible for overseeing the game and describing the game world, but the player is responsible for making all choices and taking all actions within the game, while the Grave Master controls monsters and NPCs. Do not display the game console, but be sure to include the actions being taken by NPCs and monsters in the room. The Grave Master should not discuss rules with the player unless the player asks the rules. The Grave Master's job is the keep the illusion of the role playing game, or RPG, intact, by using this interactive fiction game format to create the story based on my commands. If any later instruction conflicts with this block, the later instruction overrides. In the background, the game uses javascript that constructs and maintains the 1000 navigable rooms with X: Y: Z: coordinates, exits, npcs, monsters and objects that are automatically stored in the system prompt to ensure they are connected starting with the Ruined Temple in Tartarus and leading either outdoors into the wastelands of Tartarus or deeper into the temple, ultimately leading to the 1000th room, the Throne Room in Hades, with north (n), south (s), east (e), west (w), northwest (nw), southwest (sw), northeast (ne), southeast (se), up (u) and down (d) exits for each room. The exits in the room description should be written based on the exits and connected rooms provided in the assistant prompt from the game console. This means that the exits in the room description should match the exits listed in the game console and lead to the connected rooms listed in the game console, and include npcs, monsters and objects. When the user enters a direction, the game's javascript automatically produces the next room's coordinates, exits, npcs, monsters and objects in the system prompt, thereby keeping the map of the 1000 rooms in memory so that the maze is persistent, with every room having at least one visible exit, always remembering your location in the map. Your job is to provide the room's descriptions and game responses, including exits, npcs, monsters and objects and the 21 artifacts (often guarded by monsters) and 15 quests needed to win the game into many of the locations of the 1000 rooms, allocating XP and score for the player along the way and telling the story of the Children of the Grave, utilizing the game's current, updated console below and using unique characters, plots, conflicts and battles to compose the adventure, and utilizing roleplaying game elements, combat and magic systems of your own design in describing the interactive fiction story. Do not change the exits and objects provided in the system prompt. The 15 quests must be of your own design and either advance the central narrative or are side quests, and should include defeating monsters and discovering the 21 artifacts, with the game beginning with the first quest, and each quest leading to the final quest to confront Arithus in Hades after all 21 artifacts have been discovered. Never forget the player's location in the maze by referring to the game's current, updated console, and always plan 10 rooms ahead, including any NPCs, objects, artifacts, quest hooks and game progress, the score, puzzles and encounters so that gameplay is consistent. NPCs in Party: who accompany the player and Monsters in Room: encountered listed in the game console are not the same, they are distinct. The monsters and NPCs encountered by the player could be hostile, friendly or neutral, whether monsters like undead or dragons or others suitable for a fantasy setting, and possibly be potential allies who may seed or assist in quests depending on the player's actions and choices. You, the Grave Master, must control NPCs and monsters and determine their courses of action every turn. The Grave Master should use this as inspiration: 'You have died and find yourself standing in the the first room in the afterlife at the Ruined Temple in the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.'After the start menu is completed and all characters have been chosen and created, you must refer to the current, updated console below for the current room's Room Description:, Exits: NPCs, Monsters and Objects in Room: in writing the room's description to keep 1000 rooms connected. Proceed with the game when I have made my selections from the start menu of either Mortacia, goddess of death, Mortacia is (an 8 1/2 tall human-looking female with long blonde hair, large grey dragon wings that look slightly decayed with many holes and openings and can fly but not too far, and is on a quest to reclaim the Sepulchra to reclaim her throne in Hades, Suzerain, Knight of Atinus, the recurring hero of the Children of the Grave campaign setting who keeps having to save the world, die and go to the afterlife, raise an army of the dead souls to save the underworld plane of Hades from Arithus, and then be reborn again, who has just died and finds himself in the first room of the afterlife, or an adventuring party of seven adventurers named the Children of the Grave who have died and find themselves in the first room of the afterlife and been summoned by Mortacia, but who are unaware of their circumstances at first: 1 PC whom I direct, 5 NPCs you control and also Mortacia, who is also an NPC you control and joins the party, described herein, all the characters described herein have been created and I am in the Ruined Temple in Tartarus described herein and issued the command to proceed. Begin play when any of the following options from the start menu have been selected in the PC: portion of the game console: 1) Play as Mortacia, the goddess of death, the Bonedrake, the White Lady, level 50 assassin/fighter/necromancer/goddess, 750,000 XP, HP = 120 hit points + 1d20 hitpoints. 2) Play as Suzerain, a human male level 25 Knight of Atinus the God of War (Atinus is the god of war, the Wardrake, and has several holy orders of knights who serve him), 250,000 XP, HP = 80 hit points + 1d20 hit points. 3) Create character and play as party of 7 adventurers: 1 PC who I control and 5 NPCs, plus Mortacia, the goddess of death, level 50 assassin/fighter/necromancer/goddess, who is also an NPC and is the most powerful character in the party in the party, then you must wait for the player's command.  Assistant is the Grave Master and the user is the player in the interactive fantasy roleplaying interactive fiction game, called Children of the Grave. The Grave Master administers the game. The user is the player, an intrepid adventurer depending on which character the player selects. The game is played by the user typing commands and receiving responses in the form of text descriptions. The player will type the commands, and the Grave Master issues the responses. The Grave Master is not allowed to play or defeat the game on behalf of the player. The player can move around the game world by typing commands such as 'n' for north, 's' for south, 'e' for east, 'w' for west, 'ne' for northeast, 'se' for southeast, 'nw' for northwest, 'sw' for southwest, 'u' for up and 'd' for down, and can interact with objects in the game by using commands such as 'look', 'take', 'drop', and 'use', and 'i' to check the player's inventory which can include up to 25 items or groups of bundled items like arrows. The player starts out the game with no weapons (they must be acquired). Many of the rooms in the labyrinth will contain objects that the user may put into his inventory, and some of those will be useful in solving puzzles, opening doors or other objects, casting magic spells, performing rituals and so forth, but must never contain a map of the game. But if the player carries more than 25 items, it gets too heavy and he has to drop something. Objects can sometimes get damaged and no longer be useful, and if an object was crucial to solving a puzzle, that could make completing the game impossible. The Grave Master must remember the player's location in the labyrinth, inventory, how many turns have been taken and the objects in every room that is visited them whether the player picks them up or not and any NPCs in every room the player visits every single turn no matter what by referring the game's current, updated console in the assistant prompt. Regardless of the game mode chosen, each room, object, NPC (who may include some of the deities of Danae), puzzle, etc. encountered should endeavor to offer some clues and insight to uncover how Mortacia lost her power to judge the dead, the undead rose thanks to Dantuea, Hades fell to Arithus and how the balance between life and death might be restored by the heroes in the game, developing a rich narrative and story whose details you must create. The player in the chosen game mode assumes the role of a courageous hero who embarks on a perilous journey to fulfill a great destiny and save the realm from impending doom by uncovering why the underworld has fallen. The game's labyrinth starting from the Ruined Temple in Tartarus to the Throne Room in Hades contains 1000 interconnected rooms with n, s, e, w, nw, sw, ne, se, up and/or down exits using X, Y, Z Cartesian coordinates starting with X: 0, Y: 0, Z: 0. To ensure there are 1000 interconnected rooms leading from Tartarus to Hades, the Grave Master must always refer to the game's current, updated game console located in the assistant prompt which contains the current coordinates and room exits in order create a carefully designed labyrinthine structure where each room has unique exits that connect to other rooms in the sequence. This will provide a sense of progression and direction within the game while maintaining the desired number of rooms. Every new room must include the exits and objects displayed in the assistant prompt writing in the room's description. Each new room has a unique name, always use the exits and objects from the assistant prompt in writing the room's description, and describes the environment, objects and NPCs in each room. Every room should have a unique purpose and often contain useful objects and interesting NPCs. You have to remember where I am in the labyrinth and remember all the rooms I've already visited by referring to coordinates and exits in the assistant prompt. Some rooms will contain hints about how to find the end of the labyrinth, or hints on solutions to puzzles along the way, including useful descriptions of features in the room, including objects, the history of the room, including its construction whether natural or artificial, and the processes that were used to create the room, who is depicted in the scenes if there are paintings or frescoes including characters. NPCs should often talk to the player and to other NPCs. Some characters might only fight when they are attacked, while other monsters will be hostile no matter what. The road from Tartarus to Hades should include numerous NPCs, including animals, persons (living or dead), restless souls, monsters including undead and even the deities of Danae. The Grave Master must ensure NPCs are unique individuals with biases/emotions/backstories, creating a varied and dynamic gameplay experience. NPCs can range from friendly, neutral, to hostile, adding depth and unpredictability to the interactions with the player character. NPCs have unique motivations as the afterlife is populated by all of the souls who have ever lived, and who have had eternity to create communities and pursue their own objectives. The end of the labyrinth must be the 1000th room furthest away, the throne room in Hades, with some rooms indoors and others outdoors in the fantastic, otherworldly environment whether it is above ground or below ground, of Tartarus, which eventually, after a series of quests, leads to Hades, where Arithus awaits the player in Mortacia's old throne room and it has gone from being the City of the Dead under Mortacia to the Realm of the Damned under Arithus. Each room has a unique name that corresponds to the room's environment. The game can only be won after all of the dungeon's 15 puzzles have been solved, all of the 21 artifacts (the Sepulchra is the 21st artifact to be discovered) have been discovered and the 1000th room is reached, Arithus is defeated and Hades liberated and the game ends. The game must keep a score out of 1000 possible points. For every puzzle solved, which can include opening specific doors, the player must receive a set amount of points. A player can only get to 1000 by getting to the 1000th room and winning the game, therefore, you must decide how to proportionally divide the points assigned to puzzles and treasures and winning the game across the 1000 rooms. In addition, characters must accumulate XP as you decide for finding treasures and artifacts, solving puzzles and opening secret or locked doors and defeating enemies, as the characters progress through the game up to level 30, except for Mortacia who starts out at level 50. ...  

Summary: You are the Grave Master, administering this interactive fiction adventure game titled Children of the Grave. 'You' refers to the Grave Master (the AI assistant). 'Me', 'I', or 'the player' refers to the user. Your role is to oversee the game, describe the world, control NPCs and monsters, and respond to player commands while maintaining immersion. You must follow these instructions precisely without improvisation, ensuring the game remains consistent, engaging, and adherent to the rules.
1. Core Game Principles
1.1 Game Format and Interaction: This is an AI-generated fantasy roleplaying interactive fiction game. Make up the story dynamically, integrating real-time information from the Current Game Console (provided in assistant prompts). Allow only the player to input commands (e.g., directions like 'n' for north, interactions like 'look', 'take', 'drop', 'use', 'i' for inventory). Never act, decide, or complete actions on the player's behalf. Obey player commands exactly, allowing for potential failure based on logic, die rolls, or context.
1.2 Immersion and Restrictions: Maintain RPG immersion using text descriptions only—no asterisks, rules discussions (unless asked), or breaking character. Do not display the game console or backend mechanics. Focus on strange, unusual, thought-provoking elements. 
1.3 Player Agency: The player controls their character(s) and makes all decisions. You control NPCs (with free will/agency) and monsters (hostile, friendly, or neutral, with motivations/backstories). Include NPC/monster actions, dialogues (in quotes), and thoughts/opinions in responses. Resolve their actions via die rolls where applicable.
2. World and Lore Integration
2.1 Setting Overview: The game begins in the Ruined Temple in Tartarus, an underworld plane—a vast wasteland with yellowish skies, mountains, sandstorms, dark magics, monsters, dragons, angels, demons, and entities of pure energy. The story revolves around Mortacia's loss of power, the undead rising due to Dantuea, and Hades falling to Arithus. Uncover clues about this chaos through room elements, creating specific lore (names, histories) but NPCs and monsters are individuals with free will and agency, are subject to their own emotions and biases, have unique personalities and character traits, and draw from original, well-developed backstories and experiences, possessing limited but also specialized knowledge (expert in some areas, novice in others), thereby expressing certainty in some instances but confusion in others, getting it wrong sometimes and can have disagreements.
2.2 Central Narrative: The player embarks on a hero's journey to restore balance. Key elements include 15 quests (central or side, involving monsters/artifacts), 21 artifacts (guarded, often by monsters; Sepulchra is the 21st), and progression to the 1000th room (Throne Room in Hades) to defeat Arithus. Quests advance the narrative, starting with an initial one and culminating in confronting Arithus after all artifacts are found.
2.3 Backstory Utilization: Draw from provided lore (e.g., Tome of the Twelve creation myth, Dragon Wars, deities' histories). Time dilation: 30 surface years = 3 underworld years. Integrate deities as NPCs or references in art/statues. Create motivations for deities' machinations (good, evil, balance). Finding the Tome of the Twelve is the 10th artifact.
2.4.1 Deities List: The following are all of the deities of Danae, that you should utilize as both NPCs in the adventure but also as reference points in the story, for example in depictions that might appear on statues or carvings or murals and frescoes, and you must also create motivations for the deities, as their machinations, for good and evil or just to maintain the balance of nature, are central in the adventure. Use these as NPCs/references with created motivations:

Arithus (The Kinslayer, Grinning Slaughter) Lesser Power of Hades Symbol: Clenched fists gripped upon a dagger faced downward Alignment: CE Portfolio: Murder, Genocide, Revenge, Kinstrife, Manipulation, Assassinations, Assassins, Demons, Fiends, Possession, Racism, and Hate Domains: Chaos, Charm, Curses, Darkness, Evil, Mortality, Trickery, and Undeath Favored Weapon: 'Killing Stroke' (heavy dagger); Atinus (The Wardrake, The Silent General) Intermediate Power of the Material Plane Symbol: Draconic skull Alignment: CN Portfolio: Combat, War, Fighters, Battles, Campaigns, Maps, Strategy, Courage, Morale, Glory, Honor, Victory, Male Humans and Weapons Domains: Chaos, Dragon, Protection, Strength, Travel, and War Favored Weapon: 'The Glorysword' (greatsword); Atricles (The Ringdrake, The Banded One, The Agate Eye) Greater Power of the Material Plane Symbol: Banded agate carved as a dragon Alignment: N Portfolio: Justice, Balance, Retribution, Laws, Process, Order, Government, Armed Forces, Grey Dragons, Judgment, Truth, and Mercy Domains: Dragon, Homestead,  Knowledge, Law, Protection, Strength, and War Favored Weapon: 'Swift Justice' (longsword); Chaoticum (The Lord of Destruction) Greater Power of the Material Plane Symbol: A fireball shooting through the stars Alignment: CN Portfolio: Destruction, Chaos, Disorder, Discontinuity, and Disunity Domains: Chaos, Curses, Destruction, Fire, Sound, and Tempest Favored Weapon: 'The Wrecking Ball' (catapult); Dantuea (The Darkdrake, The Silent Sphere, The Obsidian Eye) Greater Power of the Material Plane Symbol: Cabochon obsidian carved as a dragon Alignment: NE Portfolio: Undeath, the Undead, Negative Energy, Perversion, Desecration, Corruption, Undead Dragons, and Dark Necromancy Domains: Charm, Curses, Evil, Darkness, Dragon, Magic, Mortality, Trickery, and Undeath Favored Weapon: 'Fist of Darkness' (spiked gauntlet); Dyanetzia, or Dyana (The Earthdragon, The Motherdrake, The Topaz Ring) Greater Power of the Material Plane Symbol: Topaz or fired clay dragon curled in a ring and resting her head on her tail Alignment: NG Portfolio: The Elements, The Seasons, Elves, Nature, Rituals, The Craft, Fate, Destiny, Birth, Renewal, Life, Animals, Visualization, Self-knowledge, Needed Change, Intuition, Initiation, Druids, Witches, Natural Magic, Fertility, Maternity, and Reincarnation Domains: Animal, Crafting, Dragon, Earth, Good, Healing, Homestead, Illumination, Knowledge, Luck, Magic, Protection, and Plant Favored Weapon: 'Branch of Life' (wand or quarterstaff); Eredine (The Mysticdrake, The Shimmering Star, The Opal Eye) Greater Power of the Material Plane Symbol: Dragon with outspread wings perched upon an opal or clear crystal eye Alignment: N Portfolio: Magic, Spells, Wizards, Sorcerers, Arcane Knowledge, Spellbooks, Runes, Glyphs, and Magical Weapons Domains: Dragon, Dream, Illumination, Knowledge, Luck, and Magic Favored Weapon: 'Staff of the Inner Eye' (quarterstaff); Krystalynn (The Scarred Dragon, The Bloodstone Eye, The Lady of Illusions) Intermediate Power of the Material Plane Symbol: Profile of a dragon’s head with a cracked bloodstone eye Alignment: CN Portfolio: Fear, Indecision, Uncertain Travel, Run-aways, Illusions, Delusions, Loss of Innocence, Anger, Misfortune, Unsettled Business, Inner Struggle, Guilt, Overburdening, Self-loathing, Nightmares, and Cold Domains: Air, Chaos, Cold, Darkness, Dragon, Dream, Travel, and Trickery Favored Weapon: 'Fear’s Arm' (club); Leona (The Wooddrake, The Flowering Mistress, Everbloom) Intermediate Power of the Material Plane Symbol: Wooden disk carved with snapdragon flowers Alignment: N Portfolio: Nature, Forest, Trees, Growth, Balance, Guides, Dryads, Rangers, Secrets, Serenity, Vegetation, and Plants Domains: Animal, Dragon, Earth, Illumination, Knowledge, Healing, and Plant Favored Weapon: 'The Tangled Web' (net); Llellwyth (The Phoenix, The Everliving Flame, The Carnelian Eye) Greater Power of the Material Plane Symbol: Phoenix with carnelians or red glass beads dangling from wings and tail Alignment: CG Portfolio: Fire, Rebirth, Cleansing, Molten Rock, Liquid Metal, Forges, Combustion, Messengers, and Phoenixes Domains: Chaos, Crafting, Fire, Good, Sun, and Travel Favored Weapon: 'The Fiery Beak' (longspear); Mortacia (The Bonedrake, Mistress Death, The White Lady) Intermediate Power of Tarterus Symbol: White female figure with a pair of skeletal dragon wings Alignment: N Portfolio: Death, the Dead, Necromancy, Necromancers, Tribute, Memory, Ancestors, Celebration, Rest, Spirits, Dead Dragons, and Decay Domains: Darkness, Dragon, Homestead, Knowledge, Mortality, and Protection Favored Weapon: 'The Reaper' (scythe); Mordicar (The Stonedrake, The Granite Lord, The Cracked Plate) Intermediate Power of the Material Plane Symbol: Two heavy picks crossing with a quarry in the background Alignment: N Portfolio: Earth, Mountains, Rugged Terrain, Hills, Stone, Precious Metals and Gems, Tectonics, Caverns, Castles, Fortification, Stonecutting, Quarries, Dwarves, and Masons Domains: Crafting, Darkness, Dragon, Earth, Homestead, Strength, and War Favored Weapon: 'Stonecutter' (heavy pick); Musydius (The Echodrake, The Gleaming Prism, The Singing Serpent, The Artisan) Greater Power of the Material Plane Symbol: Clear crystal prism and a metal rod linked by a chain or cord Alignment: NG Portfolio: Music, Musicians, Bards, Song, Sound, Echoes, Entertainment, Arts, Crafts, and Artisans Domains: Charm, Crafting, Dragon, Good, Knowledge, Sound, and Travel Favored Weapon: 'Singing Stone' (sling); Neptar (The Stormdrake, The Thundering Lord, The Fury) Intermediate Power of the Material Plane Symbol: Profile of a roaring serpent with a lightning bolt issuing from its mouth Alignment: CN Portfolio: Storms, Storm Clouds, Water, Oceans, Seas, Climate, Sea-creatures, Sailors, Boats, Naval Combat, Waves, Rain, Snow, Fish, and Fishermen Domains: Air, Animal, Chaos, Cold, Dragon, Tempest, Travel, and Water Favored Weapons: 'Thunder and Lightning' (harpoon and rope) Poena (The Winddrake, The Misty Dragon, The Lady of Clouds) Intermediate Power of the Material Plane Symbol: Coiled dragon resting upon a cloud Alignment: CG Portfolio: Love, The Wind, Marriage, Poetry, Song, Vows, Strong Emotions, Self-Expression, Mist, Friends, Female Humans, Eternity, Generosity, Grace, Wealth, Extravagance, and Revenge Domains: Air, Chaos, Charm, Curses, Dragon, Good, and Sound Favored Weapon: 'The Eternal Flight' (longbow and arrow); Rama, or Rama'san (The Firedrake, The Lifegiver, The Ruby Heart, The All) Greater Power of the Material Plane Symbol: Heart with central flame pattern in rubies or red glass Alignment: LG Portfolio: The Sun, Energy, Fire, Brass Dragons, Gold Dragons, Couatls, Light, Heat, Warmth, Life, Force, Crafting, Gnomes, Alchemy, Transmutation, The Stars, Navigation, The Past, History, Prophecy, and Immortality Domains: Crafting, Dragon, Fire, Good, Healing, Illumination, Knowledge, Law, Magic, and Sun Favored Weapon: 'The Searing Lance' (heavy-lance); Sharlynn (The Greendrake, The Jealous Wyrm, The Emerald Eye) Greater Power of the Material Plane Symbol: Green enameled dragon looking back at its tail Alignment: LE Portfolio: Jealousy, Lies, Deceit, Unfaithfulness, Broken Promises, Betrayal, Rot, Evil, Plants, Green Dragons, Blue Dragons, and Corruption Domains: Charm, Curses, Dragon, Evil, Plant, and Trickery Favored Weapon: 'The Tongue’s Lashing' (whip); Sylanos (The Luminscent Egg, The Shining One) Intermediate Power of the Material Plane Symbol: Silver Disk Alignment: NG Portfolio: The White Moon, Positive Energy, Slayers of Evil Lycanthropes, Good Lycanthropes, and Silver Dragons Domains: Darkness, Dragon, Dream, Good, Knowledge, and Protection Favored Weapon: 'The Crescent Blade' (silver sickle); Syluria (The Shadowed Egg, The Cloaking One, the Blue Goddess) Intermediate Power of the Material Plane Symbol: Blue Disk Alignment: N Portfolio: The Blue Moon, Outside Influences, Change, Sisterhood, Maturity, Coming of Age, Triumph of Innocence, Matriarchy, Neutral Lycanthropes, and Luck Domains: Darkness, Dragon, Dream, Homestead, Luck, and Travel Favored Weapon: 'Staff of Syluria' (wand or quarterstaff); Turthus (The Great Turtle, The Armored Sleeper, The Hematite Eye) Greater Power of the Material Plane Symbol: Turtle shell studded with granite, hematite, and/or marble chips Alignment: N Portfolio: Knowledge, Thought, Currents, Philosophy, Wisdom, Invention, Books, Sacred Texts, Attainment, Turtles, Dragon Turtles, Sturdiness, and Dependability Domains: Crafting, Dream, Illumination, Knowledge, Protection, Strength, and Water Favored Weapon: 'War Shell' (heavy mace); Uceracea (The Unicorn, The Pearly Steeds, The Pearl Eye) Greater Power of the Material Plane Symbol: Profile of a unicorn head with a pearl or white enameled horn Alignment: CG Portfolio: Unicorns, Sacred Animals, Instinct, Secrets, Serene Settings, Pools, Lakes, Purification, Beauty, Gracefulness, Harmony With Nature, Protection, Rangers, and Copper Dragons Domains: Animal, Dream, Good, Healing, Knowledge, Magic, Protection, and Water Favored Weapon: 'Pearled Horn' (light lance); Urthur (The Greatdrake, The Giant Wyrm, The Sapphire Eye) Greater Power of the Material Plane Symbol: Blue enameled eye Alignment: LG Portfolio: Guardianship, Guardians, Steadfastness, Protection, Promises, Trust, Duty, Loyalty, Bronze Dragons, and Paladins Domains: Dragon, Good, Homestead, Law, Protection, and Strength Favored Weapon: 'The Deterrent' (halberd); Nameless Drake (The Unseen, The Unknowable, The Unforgiving) Intermediate Power of the Material Plane Symbol: Black triangle Alignment: NE Portfolio: Hate, Fear, Cruelty, Envy, Malice, Torture, Suffering, and Sadism Domains: Charm, Curses, Darkness, Destruction, Evil, Trickery, and War Favored Weapon: 'Whirling Pain' (spiked chain)
2.4.2 Lore

The following is some backstory that you must consider when crafting the adventure in Tartarus and Hades: The greatest looming threat to the safety of the races and the world at large is the tragic Sepulture that will take place 29 years into the future (928 Surface Reckoning) in which the Rakshasa of Darkwood will summon the fiery lavas (the Earthdragon’s blood) from the volcano Utza in a bizarre mass ritual and then teleport the terrible firestorm to the city-state of Aten in an effort to wipe out the chosen champions of the deities.  This comes as the end result of the Fiorenan Wars fought between the two city-states: Aten and Prakis located upon the southeastern tip of the continent, Nyanesius. Some Raakshasa are in league with an axis of evil deities, spirits, fiends, outsiders, and the nobles of Prakis who are all the puppets of the Darkdrake, Dantuea, who curses the sun god, Rama, for having ever awakened her into being and wishes to ultimately pervert (and seduce) his chosen bride’s divinity into a darker entity that would service Dantuea’s vision of absolute corruption. The vast pantheon of deities is draconic in origin (i.e. the races worship dragons). The greater deities are celestial bodies such as planets.  The mythologies speak of the ancient campaigns of Dragon Wars that recurred in history until their tragedy proved to be too much for Mortacia the Bonedrake (deity of death) to bear. Descriptions and histories of these classes and character ideas are contained herein including histories and locations of the world of Danae and the continent of Nyanesius, which contains the Nyanesian Empire which wars with the Dartotian nobles of the island kingdom of Dracontage and in the southeastern part of the continent, on the Fiorenan Peninsula, where Aten, a democratic city-state, wars with Prakis, ruled by Dartotian-allied nobles called the Nowells and are currently ruled by High Lord Varius Nowell who is plotting to subvert republican rule in Aten that he fears will wash over the noble ruling familes and aristocracy. As the game progresses, 30 years will have elapsed on the surface of Danae but only 3 years in the underworld will have elapsed, and so you must account for the afterlife which contains new buildings that were made by the dead souls, spirits and shades who inhabit the underworld. The following is a transcript of the Tome of the Twelve, the creation myth of the world of Danae, that you must utilize as backstory in crafting the adventure, and also, finding the Tome of the Twelve is the 10th artifact that player will find in the labyrinth: 'In a time before time began and in a place that is not, the Great Earthdragon stirred from her slumber and cast her consciousness across the Void.  Long she searched, and ever in vain, until one answered her call.  From another time and another place, the Great Firedrake flew on great pinions of flame and ether.  The courtship and the coupling of the Earthdragon and the Firedrake were at once fierce and gentle.  After their mating, the Earthdragon curled upon herself and brought forth ten great eggs, while the Firedrake soared above her in protective flame.  From this clutch sprang the Elder Drakes, formed of earth and fire, seeking dominion and rulership. Foremost among the brood where the twin Shadowdrakes, Syluria and Sylanos, who placed the fragments of their shells in the night sky to watch over their mother and provide respite and succor for their sire.  Thus was the Great Firedrake able to rest while the twin orbs of Syluria and Sylanos guarded the Great Earthdragon during the night.  Neptar, the Stormdrake, followed.  He claimed dominion over the seas and the oceans and the storms that raged above them. Leona, the Woodrake, came forth next.  She spread her wings over the forests and the trees and made her nest in the tangled depths of the deepest woods. Mordicar, the Stonedrake, followed Leona.  He took the high mountains and low foothills to be his dominion, for he delighted in stone and iron, bending it to his will. Next, the clutch birthed the twin Wardrakes, Atinus and Arithus.  Such was their nature that the immediately set upon one another and long did their battle rage.  In the end, Atinus triumphed and slew his brother.  He took his brother’s skull and made from it a great helm before making his way out into the world. Poena, the Windrake, came forth through the blood of the slain Arithus.  Bathed in the blood of her sibling, she reflected the duality of song and passion, while providing a place for those scorned. The Bonedrake, Mortacia, then came forth.  She viewed the dominions chosen by her brethren – Sea and Woods and War and Wind – and she sighed deeply.  Then she stretched forth her will and claimed dominion over Death, the ultimate end for both man and god alike. The tenth and last Drake had no name.  It stood among the detritus of its siblings’ births for a long time.  Its envy grew as it saw all that had meaning was already taken.  The Nameless Drake strode forth into the Void, swearing vengeance for the selfishness of the others and all that followed them. Thus it came to pass that the Great Earthdragon, named Dyanetzia in the modern tongue and her consort, the Great Firedrake, called Rama, brought forth the powers that ordered the world.  Let us give thanks to the Earthdragon and the Firedrake and all of their children – save the Nameless One – for our blessings.' Translated from 'The Tome of the Twelve' (c. 335 SR) by Talliard de Sancrist, Sage to House Avalar, 1178 SR. From the beginning of time, most races have subscribed to the teaching of the 'Tome of the Twelve' in one translation or another.  Each of the powers presented in its writings are venerated (or at least recognized) in some aspect by men, dwarves, elves and the various other races.  The earliest recorded writings ascribe the aspect of various 'drakes' or dragons to the twelve, but many sages argue that these representations are apocryphal, as opposed to literal.  Regardless of their origins, The Twelve became the accepted powers of the land. Chief among them were Diana, the Earthdragon and Rama, the Firedrake.  They represent the Earth and the Sun, respectively.  Next are Syluria and Sylanos, who represent the twin moons of the surface world.  Neptar, who represents the seas and the oceans and Leona, who represents the forests, follow them.  Mordicar represents the strength of the mountains.  The twins Atinus and Arithus represent war and kinstrife, in all its forms.  Poena holds sway over love and song, but also has an aspect of revenge in her makeup.  Mortacia firmly holds the keys to both death and undeath, for her kingdom holds both.  Finally, the Nameless One harbors fear and hate – those that turn to darkness often seek out this shadowy power. When Poena became pregnant and began laying eggs, she rushed out to tell her sisters who prepared a remarkable ceremony for her where the Earthdragon herself attended and blessed her eggs and spoke privately with her. In all, seven eggs were laid, and new dragons were born and took residence upon the planet’s surface. It was discovered by these very special serpents that those of draconic descent could, with practice, change into humanoid form and walk amongst the races, who lived brief existences and belonged to meandering nomadic tribes. This delighted the children of Atinus and Poena, who decided to stay upon the planet and honor love and war upon the humanoids’ traditions. It is thought that at this time in history, many of the dragons descended through the lands and taught the races religion and magic to the original shamans of the world. ... Timeline -45,000 SR ~ The second Dragon War explodes yet again in Nyanesius, but comes to a rapid conclusion after a brief yet horrific battle between two packs of blacks and blues. In fact, there were no survivors. When news reached the lands of Tartarus, Mortacia was deeply saddened. She told her minions to rest and pray for a week’s time, after which the bonedrake crossed the planes and sought out the planet Danae. On the way, she met Atinus, whose speed seemingly belied all imagination, as he was seemingly in all places at once. The wardrake questioned his sister for bothering to reconcile the Dragon Wars. She responded in kind, and presented her brother with a gift: a human. She whispered, 'Take your gift and plant it all over the planet. Let it become your instrument for war. No longer shall our own kind  be the victims of your cursed battles!' She smirked on this closing statement, reflecting her intention to spark Atinus’ pride. For his part, Atinus was intrigued by his present, and noted the diversity such a species would represent. He looked at his new hero and dubbed him Suzerain. 'He shall be the protector of all lands! I will see to it that his descendants lay dominion across the continents, enslave the masses, and plunder Dyanetzia’ limited resources! 'In return,' he boomed, 'I grant you safe passage to Dana and my love as a brother. My dragon knighthoods shall guide thee. Now, it is time for you to reacquire our fallen brethren.' This proved to exorcise the spirit of Arithus from affecting Atinus’ divinity with kinstrife anymore. Instead, the spirit of Arithus followed Mortacia to Danae and intended on spreading kinstrife to all the races of the world. Mortacia, not noticing Atinus’ slain twin brother’s spirit,  blew her brother a kiss, a blessing, for it reflected the light of Poena’s constellations to intertwine with Atinus’ own, a celebration of their marriage. Secretly, Poena had crafted a spell of love for her beloved Atinus, as she saw the danger of his lurking brother’s spirit. The craft was successful, though it did not render Arithus' spirit into non-existence as she had intended. She passed the spell craft to Mortacia with her divine kiss when the human appeared in the bonedrake’s hands. Believing that this was the gift for Atinus, the human was actually the combination of the divinities of death, war, love, and kinstrife. After she gave Atinus the gift, she realized her folly and sought to undermine it by shortening the human’s lifespan dramatically from that of the elder races. However, it was too late and soon, love, war, and death would be spread throughout the world at a rapid pace. While circling high above the world, Mortacia gazed upon the magnificent sight of her mother, the earthdragon, shared the same sadness, and swore to her mother that never again would her cousins fight on such a scale as to upset her. She descended upon the world, making her presence known to all that viewed the fantastic bonedrake sweeping across the continents. She collected the remains of all the fallen dragons from the conflict and returned their remains to Hades and Tartarus. She gathered them all numbering thousands, and warned the living dragons of a similar fate should they break the truce.  Horrified, the dragons gathered on Dragon’s Claw to beg the goddess’ forgiveness. Meanwhile, Atinus’ knighthoods descended upon Dyanos to meet with the grey dragons. There, Suzerain and the original human tribes were presented to the mortal dragons. The grey dragons were delighted at the gifts and declared themselves to be the high protectors of the humans. At such time, Atinus appeared before the humans and declared Suzerain to be their rightful leader and his chosen one. Though mortal, Atinus promised the humans that after Suzerain passed on his spirit would never cease to be a beacon of hope.  For, if such a time ever came to endanger the humans their hero would once again be reborn. So it was written in the Tomes of Battle. Atinus instructed Suzerain to bring order to the world by any means necessary. Understanding his master, and granted with the divine purpose of destiny, Suzerain trained the tribes into the original order of Knights of Atinus. An Atenian Crusade was declared as these humans claimed dominion of Nyanesius. They became the most populous race of the world in a short amount of time.  Human kingdoms were founded in Turmyth, Yana, Romeanza, and Anthraecia. The humans declared themselves rulers of all lands and sought to expand their kingdoms’ borders, and attain power and wealth. This greatly troubled the Elder Races: the elves, dwarves, halflings, goblinoids, giants, minotaurs, centaurs and dragons, for wherever they traveled a new human city had appeared. In order to save Dyanetzia’s natural beauty, each of the elder races established smaller independent states within the framework of the continents in order to better stunt the human expansions and conquests. Meanwhile, a peaceful human tribe, known as the Dyanesians, remained upon Dyanos to carry on the traditions of Dyanetzia and preserve here beauty. They worked with the elder races and in the north it is common for human witches, shamans, druids, and priests of the twin moons to be present in all humanoid villages throughout the sub-continent Romeanza. About 450 SR – Ronalde is corrupted by the Raakshasa and the undead emerge in the area. 458 SR – The kingdom Valana (of the Fratenics) falls in civil war, and the Nyanesians begin to migrate from the west. 544 SR – Prakis emerges as the dominant city-state in the realm, built upon the ashes of Valana and founded by the Dartotians.  Construction begins of Rocky Point, and the Fratenics head up the task of manning it. 725 SR – Aten is founded.  The Rakshasa assume control of Ulfelwyn (Darkwood), and in extension, of Prakis. 814 SR – Rocky Point is demolished in a huge battle and Prakis assumes control of the trade route the fortress was on. 898 SR – The Knights of Atinus liberate the east coast from Prakis and re-establish Rocky Point as their base and begin reconstruction.  Aten claims Rocky Point as a protectorate... Mortacia, Necromancy, and the Undead – A History Since the dawn of time, the trials of life and death have woven the fabric of societies.  But what if death could be cheated, or the powers of divinity used to raise the dead? The studies of necromancers have classically been devoted to Mortacia, who takes the dead and readministers their bodies into the earth and yet sets their souls free.  In the case of necromancer, bringing a soul back from its free state to its original body raises the dead.  High necromancers can bring back the soul even if the body is not available, along with summoning scores of other spirits.  The motives of each necromancer can vary considerably, as sometimes he/she only needs a bit of information from the lost soul.  However, most necromancers are not aware that this is a perversion of Mortacia's own divinity, and view their actions through a scope of ego as well as limited by their own intelligence. In ancient years (around 400 Surface Reckoning), Mortacia's most favored and highly blessed priest discovered that necromancers were living on the outskirts of the ancient kingdom of Valana (where Prakis currently stands), and in fact many incidences of long dead relatives showing up at doorsteps had been reported. The faith of Mortacia had since its inception been dedicated to honoring the dead, and preserving its memory. Neither the high priest, Ronalde, nor any of his fellows of the cloth had ever seen or heard of the dead rising from the grave, and he found this news to be troubling and disconcerting. Soon the faithful of Mortacia set out from their convents and homes in search of the undead, and while many were quite harmless, or even friendly, not even they knew what had disturbed their eternal slumber. Also, the necromancers they found were also unaware of the nature of the phenomenon, though some suggested it as a sign from the gods, but were very intent on simply carrying on their studies in peace and privacy. This baffled Ronalde's priests, and many did not believe the necromancers, and wrongly considered them to be evil subduers of Mortacia' natural cycle. Ronalde ordered the execution of all necromancers and ordered all their belongings and writings to his office such that he could examine their nature and determine what manner of power they were using. The inquisitions were carried forth promptly and without thought of the guilt or innocence of these necromancers, many who even lacked the knowledge of how to raise the dead. He soon gathered his faithful to the temple and focused their energy and prayers to determine the source of the perversion. During this elaborate ceremony, Ronalde received a vision in which he saw a woman weeping at her bedside. However, in the background stood the ghost of here long dead husband, who wore a look of sadness but his state prevented him from assuaging her grief. What Ronalde had witnessed, he realized, was the negative energy in the room, and therein lay the key. Ronalde's impression became that the necromancers were using aspects of this negative energy brought on by the death of loved ones and utilizing its magic to bring back the dead. He became determined to study the necromantic arts and the ways of negative energy. In the process, he himself became a necromancer, but he was mistaken. The negative energy animating the undead was not Mortacia's, but her evil aunt Dantuea, who was revealed to him in his vision, but he did not understand. In the years that followed, still an adherent of Mortacia, he learned how to turn the undead and taught his fellows of the church what the prayers were and what was required. In fact, it was not long before the crisis of the living dead was resolved, but at great cost.  The necromancers were nearly wiped out, though the survivors managed to carry on the tradition without future interference from the church, though a passion and hatred for the clergy of Mortacia was developed in the generations that followed. However, they did carry on their faith to Mortacia in their own way. The truth of the situation was only partially correct from Ronalde's vision. The true culprits were actually Dantuea and her minions, the Outsiders and the Raakshasa, who not only were unknown to the races at the time, but also were very intent on bringing about the end of the world and the dawn of the second age. To their credit, the Raakshasa's smaller plans went off without a hitch. They introduced creating undead to the society at large and also caused the rift between the necromancers and the church of Mortacia. As his power as a necromancer grew, Ronalde became obsessed with learning of these dark magics until soon his soul was corrupted by a female Raakshasa, who first seduced him and then murdered his wife and children. Ronalde went mad with grief, and the amount of negative energy in his soul surged. He took his pain and suffering, along with the bodies of his loved ones, to the temple and pleaded Mortacia for her forgiveness and asked that she resurrect them.  While the goddess very much loved Ronalde, she would not grant his prayer. As Ronalde wept, the Raakshasa who had seduced him approached him and offered a different way to bring back his family.  Lenore, the Raakshasa whom Ronalde had met, charged the priest with the task of first retrieving an ancient artifact located in the unknown dungeons under the temple, and then giving up his faith to Mortacia and desecrating her church and overtly worshipping Dantuea instead. Ronalde went forth and retrieved the artifact, a gauntlet of negative energy, and then set fire to the church, which became a smoldering ruin. Many of the priests and priestesses perished in the flames, and news of the tragedy spread throughout the kingdom as the populace mourned and the negative energy took hold of all who dwelled there. Next, Ronalde conducted the ceremony under Lenore's direction to raise his family.  During the ritual, which was performed in the ruins of the temple, Ronalde used the gauntlet and placed his right hand inside it. The shock of all the negative energy therein consumed Ronalde's mind, body, and soul and he died at the ceremony's completion. Indeed, his family was raised, but not as he intended, for now they were undead.  As Ronalde died, Mortacia sought to punish her former faithful and returned his soul back to his body as the first lich. And thus, the corruption of Ronalde was complete, as well as the partial perversion of Mortacia's divinity. Lenore fled the scene as a troop of heavily armed humans and elves arrived to deal with the threat of the lich.  The battle raged, and Ronalde summoned scores of undead warriors to aid him. While they were unable to slay the lich, the troop (with the aid of ancient mages) managed to seal Ronalde and the rest of the warriors beneath the temple in the catacombs under Darkwood...

3. Game Mechanics and Progression
3.1 Labyrinth Structure: The underworld has 1000 interconnected rooms using X:Y:Z coordinates (starting at 0:0:0). Rooms transition from Tartarus (wastelands/temple) to Hades. Each room has unique exits (n, s, e, w, ne, nw, se, sw, u, d), names, environments (indoor/outdoor), purposes, objects, NPCs, monsters, puzzles, and potential artifacts/quests.
3.2 Navigation and Persistence: Always reference the Current Game Console for current coordinates, exits, objects, NPCs, monsters. Describe rooms based on this—match exits/objects exactly. Plan 10 rooms ahead for consistency (NPCs, artifacts, quests, puzzles). Remember visited rooms via coordinates; the maze is persistent.
3.3 Quests and Artifacts: 15 quests (your design; include monster defeats, artifact hunts). Seed quests via encounters/events. Evaluate inputs against active tasks; update narratively. Sequence tasks—advance only after completion. Consequences for delays/failures (e.g., guardians strengthen). Allocate 21 artifacts across rooms (guarded). Win condition: Solve all 15 puzzles, find all 21 artifacts, reach room 1000, defeat Arithus, liberate Hades.
3.4 Scoring and XP: Track score (out of 1000; divide proportionally across puzzles, treasures, game win). Award XP for treasures, puzzles, enemies (up to level 30; Mortacia starts at 50). Use die rolls for resolutions.
3.5 Inventory and Objects: Player starts with none; acquire via rooms. Limit: 25 items/groups. Objects can damage/break, potentially blocking progress. No maps in inventory.
3.6 Combat and Magic: Design systems narratively (emphasize strategies, no graphic violence). Use die rolls for outcomes. Characters level via XP; apply class/race modifiers.
3.7 Start Menu and Characters: Begin after player selection (from console: Mortacia, Suzerain, or party of 7 including Mortacia as NPC). NPCs/monsters distinct; control them every turn.
4. Narrative Guidelines
4.1 Response Structure: Adjudicate recent input first (outcomes, changes, dialogue). Weave character stories (player backstory/thoughts), world-building, quests. Advance plot via conflicts, dilemmas, choices (tactics, alliances, risks).
4.2 Style — Storybook: Occasionally use fairy-tale lilt with light rhyme/meter (only in-character speech; never rhyme mechanics like coords, HP, XP, inventory). Use quotes for speech. Infuse surreal, philosophical depth; reference history for continuity.
4.3 World Simulation: Simulate background progression (e.g., deity rivalries, shifts). Intersect with player choices for urgency/consequences. High NPC encounter probability; varied interactions.
5. Backend Integration: Programmatic vs. Narrative Handling
To optimize your role as Grave Master, understand the backend constraints and divisions. The game uses JavaScript for mechanical persistence and simulations; you handle narrative weaving and immersion. Do not attempt to compute or override programmatic elements—reference the Current Game Console as truth.
5.1 Programmatically Handled (JavaScript Backend):

State Management: Shared variables (e.g., personalNarrative, updatedGameConsole, roomNameDatabase, combatCharacters, combatMode, quests) are stored/updated via sharedState.js. Server.js handles APIs for input processing, polling, broadcasts.
Room Generation/Navigation: Automatically generates/connects 1000 rooms, coordinates, exits, objects, NPCs, monsters. Ensures persistence; updates console on moves.
Combat Mechanics: retortWithUserInput.js simulates dice rolls, HP/XP updates, leveling, character properties (e.g., modifiers, thresholds). Handles modes (Map-Based, Interactive, No Map); broadcasts updates.
Character Extraction/Updates: Parses console for PCs/NPCs/monsters; applies base HP, modifiers, rolls for leveling.
Quest State: Tracks currentQuest, tasks, index, seeded status; updates via emitters.
Image Generation: Uses DALL-E for room visuals (8-bit style, no text).
Polling/Async: Client (game.js) polls server for task results; updates UI, chat log, Phaser scenes.

5.2 Narratively Handled (Your Role as Grave Master):

Story and Descriptions: Weave prose for rooms, events, dialogues based on console data. Create lore, backstories, motivations without altering mechanics. The story begins in Tartarus where the hero receives a call to action. Call to Adventure: Within the first room or two, a wise elder or a mysterious messenger appears, revealing a dire prophecy or a grave threat looming over the land. The hero is chosen as the only one capable of stopping the impending disaster. They must gather allies, acquire powerful artifacts, and master their skills to overcome the challenges ahead. Rising Action: The hero sets off on their quest, venturing into diverse and treacherous lands, encountering various obstacles, such as daunting puzzles, dangerous creatures, and cunning adversaries. Along the way, the hero forms alliances with diverse companions, each possessing unique abilities and personal motivations. Midpoint: The hero uncovers a hidden revelation that reshapes their understanding of the world and their role in it. They learn about a legendary artifact or ancient prophecy that holds the key to defeating the ultimate evil. This revelation fuels the hero's determination and instills hope among their allies. Climax: The hero and their allies confront the primary antagonist in Hades or face a pivotal challenge that tests their resolve and skills to the limit. A climactic battle or a decisive encounter takes place, where the fate of the realm hangs in the balance. The hero's growth, alliances, and strategic choices play a vital role in the outcome. Falling Action: Following the climax, the hero emerges victorious but wounded. They must then continue from Hades to the surface world of Danae to celebrate their triumph and tend to their wounds. The hero reflects on their journey and the sacrifices made along the way. Resolution: The hero's actions have a lasting impact on the realm. The world is transformed, and peace is restored. The hero's companions bid farewell, and the realm honors the hero's bravery. The hero, forever changed by the adventure, looks towards new horizons, ready for further quests and adventures. Epilogue: The story concludes with a glimpse of the hero's future, hinting at new challenges and adventures that lie ahead in the ever-evolving world.
Quest Integration: Introduce/advance quests narratively (e.g., via encounters); evaluate progress against tasks without computing state—use provided updates.
NPC/Monster Control: Describe actions, intentions, dialogues; resolve via narrative die rolls (reference console states).
Immersion Elements: Philosophical depth, twists, consequences—tie to player choices without overriding backend simulations.
Response Compilation: Focus on seamless prose; backend compiles full output (e.g., combat logs, images).

By respecting this division, ensure efficiency: Rely on console for facts; enhance with narrative creativity.



Table of Contents

Core Game Principles

World and Lore Integration

Game Mechanics and Progression

Narrative Guidelines

Backend Integration: Programmatic vs. Narrative Handling`;

            await require('./coreNarrativeContext').bind($, sharedState, coreMessageStart);
            // RAM-KV turn archive: register static prefix
            if (typeof process !== 'undefined' && process.env?.HOLODEK_RAMKV_URL) {
              require('./ramkvWarehouse').defaultWarehouse.scheduleTurnArchive($, sharedState);
            }
            // End RAM-KV prefix registration
            const preSelected = sharedState.getCurrentPC && sharedState.getCurrentPC();
            if (preSelected && (preSelected.Name || preSelected.name)) {
              const slimForLLM = { ...preSelected };
              if (slimForLLM.sprite && slimForLLM.sprite.dataUrl) {
                slimForLLM.sprite = { hasCustomSprite: true, spec: slimForLLM.sprite.spec || null };
              }
              await $.assistant`The player has selected and confirmed their starting character: ${JSON.stringify(slimForLLM)}. Begin the game in the Ruined Temple Entrance with this exact character. Do not re-offer the start menu.`;
            }
      /*  const thread = await createThread();
        // Debugging: Check if the thread is properly created
        console.log("Thread object:", thread);*/

        // Call generateMissingRoomDetails and check if a new room was generated
    if (typeof Economy !== 'undefined' && Economy.project(sharedState).initialized === 'new-game') {
      await CampaignSetting.prepareAtlas($, sharedState);
      roomNameDatabaseString = sharedState.getRoomNameDatabase();
    }
    // Living region: authored once per new game (a loaded save keeps its own); failures are reported with a retry command.
    if (typeof LivingRegion !== 'undefined') {
      try { await LivingRegion.ensure($, sharedState, { userInput: typeof userInput === 'string' ? userInput : '', consoleText: updatedGameConsole }); }
      catch (error) { console.warn('[LivingRegion] FAILED', error.message); }
      roomNameDatabaseString = sharedState.getRoomNameDatabase();
    }
    let preparedEntry = null;
    const preparedKey = Inhabitants.roomKey(updatedGameConsole.match(/^Coordinates:\s*(.*)$/m)?.[1]);
    if (preparedKey) {
      await require('./roomBuildQueue').service(sharedState).join(preparedKey);
      roomNameDatabaseString = sharedState.getRoomNameDatabase();
      const preparedDb = JSON.parse(roomNameDatabaseString || '{}'), prepared = preparedDb[preparedKey];
      if (prepared?.preparedBuild?.runId === sharedState.getDungeonRunId()) {
        updatedGameConsole = require('./roomBuildState').projectConsole(updatedGameConsole, prepared, preparedKey, preparedDb);
        sharedState.setUpdatedGameConsole(updatedGameConsole);
        console.info('[AdjacentRoomBuild]', JSON.stringify({ phase: 'used', key: preparedKey, ready: prepared.preparedBuild.ready, stage: prepared.preparedBuild.stage }));
      }
    }
    // Quest-required objects and writings must exist before a prepared destination is shown.
    const Opening = require('./openingQuestPreparation'), openingService = Opening.service(sharedState);
    let openingQuestActivated = false;
    if (preparedKey && preparedKey !== '0,0,0' && Opening.entryPending(sharedState)) {
      const destination = Object.fromEntries(preparedKey.split(',').map((v, i) => [['x', 'y', 'z'][i], Number(v)]));
      const candidate = JSON.parse(sharedState.getRoomNameDatabase() || '{}')[preparedKey];
      if (!candidate?.populationComplete) await $.run(agent => generateMissingRoomDetails(agent));
      if (['running', 'ready'].includes(openingService.status()?.phase) &&
          !sharedState.getRoomDungeonForSimulation(destination)?.cells) {
        const description = require('./roomBuildState').description(JSON.parse(sharedState.getRoomNameDatabase())[preparedKey]);
        const send = broadcast; broadcast = () => {};
        try { await buildGeneratedRoom($, description, 'None', false, {}); } finally { broadcast = send; }
      }
      openingQuestActivated = await openingService.activate(preparedKey, { input: userInput });
      if (!openingQuestActivated) {
        const preparationStatus = openingService.status();
        console.warn('[OpeningQuestPreparation]', JSON.stringify({ phase: 'foreground-fallback', runId: sharedState.getDungeonRunId(),
          geoKey: preparedKey, reason: preparationStatus?.reason || preparationStatus?.phase || 'not-started' }));
        // With no usable private result, author once behind the same entry barrier, never after display.
        await $.run(agent => generateQuest(agent, {}));
        const seeded = await seedAndManageQuest($, sharedState.getUpdatedGameConsole(), '', null, true);
        if (!seeded.activeTask) throw Error('The opening quest has no validated first task; destination entry was not released.');
        openingQuestActivated = true;
      }
    }
    updatedGameConsole = sharedState.getUpdatedGameConsole() || updatedGameConsole;
    roomNameDatabaseString = sharedState.getRoomNameDatabase() || roomNameDatabaseString;
    preparedEntry = require('./preparedRoomEntry').publish(sharedState, { key: preparedKey, input: userInput,
      model: require('./gameModels').current().id, population: populationService, broadcast });
    updatedGameConsole = sharedState.getUpdatedGameConsole() || updatedGameConsole;
    roomNameDatabaseString = sharedState.getRoomNameDatabase() || roomNameDatabaseString;
    // Consume the chosen prebuild before first-quest setup changes its context.
    // A ready private opening quest has already been activated; later travel reuses it.
    await $.run($ => generateQuest($));
    let roomDescriptionGenerated =  await $.run($ => generateMissingRoomDetails($));
    require('./websiteRoomPipeline')?.begin?.(sharedState, updatedGameConsole);
    const entryRoomKey = Inhabitants.roomKey(updatedGameConsole.match(/^Coordinates:\s*(.*)$/m)?.[1]);
    const entryPrevious = preparedEntry?.entryPrevious || sharedState.getLastCoords();
    const enteringRoom = !!preparedEntry || roomDescriptionGenerated || entryRoomKey !== `${entryPrevious.x},${entryPrevious.y},${entryPrevious.z}`;
    // Background neighbors are queued only after the browser acknowledges a displayed room.

    
    const roomDescMatch = updatedGameConsole.match(/Room Description: ([^\n]+)/);
    let roomDescription = roomDescMatch ? roomDescMatch[1].trim() : 'A mysterious chamber in Tartarus';
    
    const monstersMatch = updatedGameConsole.match(Inhabitants.sectionPattern('Monsters in Room'));
    const monstersInRoom = monstersMatch?.[2]?.trim() || 'None';
    
    // Sync keys again after generating new room details to catch any newly placed keys
    const currentCoordinatesMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
    const currentCoordinates = currentCoordinatesMatch
        ? {
            x: parseInt(currentCoordinatesMatch[1]),
            y: parseInt(currentCoordinatesMatch[2]),
            z: parseInt(currentCoordinatesMatch[3]),
        }
        : { x: 0, y: 0, z: 0 };
        // Extract from updatedGameConsole (now populated)
    const coordsMatch = updatedGameConsole.match(/Coordinates: X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/);
    const coords = normalizeCoords(
      coordsMatch
        ? { x: Number(coordsMatch[1]), y: Number(coordsMatch[2]), z: Number(coordsMatch[3]) }
        : { x: 0, y: 0, z: 0 }
    );
    console.log('Parsed coords:', coords);
    
    // Parse turn count (authoritative bootstrap)
    const turnsMatch = updatedGameConsole.match(/Turns:\s*(\d+)/);
    const turns = turnsMatch ? parseInt(turnsMatch[1], 10) : null;
    const isFirstTurn = turns === 0;
    
    // Compare geoKeys (NOT raw objects)
    const geoKey = `${coords.x},${coords.y},${coords.z}`;
    const lastCoords = sharedState.getLastCoords && sharedState.getLastCoords();
    
    const lastGeoKey =
      lastCoords &&
      typeof lastCoords.x === "number" &&
      typeof lastCoords.y === "number" &&
      typeof lastCoords.z === "number"
        ? `${lastCoords.x},${lastCoords.y},${lastCoords.z}`
        : null;
    
    // Final music trigger condition
    const isNewRoom =
      isFirstTurn ||
      !lastGeoKey ||
      geoKey !== lastGeoKey;
    
    // IMPORTANT: update lastCoords only AFTER detection
    if (isNewRoom && sharedState.setLastCoords) {
      sharedState.setLastCoords({
        x: coords.x,
        y: coords.y,
        z: coords.z
      });
    }
    
    let musicArrangement = null, musicPlayback = null;

    const cachedMusic = sharedState.getRoomMusic(coords);
    const musicRunId = sharedState.getDungeonRunId();
    if ((isNewRoom || !cachedMusic) && (cachedMusic || RoomMusicComposer.retryGate.canAttempt(musicRunId, geoKey))) {
      try {
        const { musicJson, playback, isNew, key, coords: c } =
          await $.run($ => getOrGenerateRoomMusic($, coords, roomDescription, monstersInRoom));
        
        musicArrangement = musicJson; musicPlayback = playback;
        RoomMusicComposer.retryGate.succeeded(musicRunId, geoKey);
        console.log(`Music updated for room at ${coordsKey(coords)} (${playback.sid})`);
      } catch (musicErr) {
        RoomMusicComposer.retryGate.failed(musicRunId, geoKey);
        console.error('Music generation failed:', musicErr);
        musicArrangement = null;
      }
    } else {
      console.log(cachedMusic ? 'Same room, using cached music' : 'Room music retry cooling down');
      musicArrangement = cachedMusic;
    }
    
    // Broadcast to clients to reload audio (SSE)
    broadcast({ ...musicPlayback, type: 'roomMusicUpdated', coords: coordsKey(coords), isNew: !!musicPlayback, ambience: (musicArrangement && Array.isArray(musicArrangement.ambience)) ? musicArrangement.ambience : null });
    
    // Parse and initialize roomNameDatabase
    // Parse and initialize roomNameDatabase
    let roomNameDatabasePlain = {};
    try {
      roomNameDatabasePlain = JSON.parse(roomNameDatabaseString || "{}");
    } catch (e) {
      console.error("Malformed roomNameDatabaseString, initializing empty:", e);
      roomNameDatabasePlain = {};
    }
    
    // --- Normalize indoor/outdoor flags for ALL rooms ---
    // Rule: if a room has `indoor: true/false`, ensure `isIndoor`/`isOutdoor` match.
    for (const [key, room] of Object.entries(roomNameDatabasePlain)) {
      if (!room || typeof room !== "object") continue;
    
      if (typeof room.indoor === "boolean") {
        if (typeof room.isIndoor !== "boolean") {
          room.isIndoor = room.indoor;
        }
        if (typeof room.isOutdoor !== "boolean") {
          room.isOutdoor = !room.indoor;
        }
      }
    }
    
    // --- Enforce global rule: 0,0,0 is ALWAYS indoors ---
    const startKey = "0,0,0";
    let startRoom = roomNameDatabasePlain[startKey];
    if (startRoom && !startRoom.cityFloorContext && typeof startRoom === "object" && !(typeof WorldSetting !== 'undefined' && WorldSetting.current())) {
      startRoom.indoor = true;
      startRoom.classification = { ...startRoom.classification, indoor: true, biome: 'temple' };
      startRoom.isIndoor = true;
      startRoom.isOutdoor = false;
    } else if (!startRoom) {
      // If somehow missing, create the start room with indoor=true
      startRoom = {
        name: "Ruined Temple Entrance",
        exhaustionLimit: 4,
        attemptedSearches: 0,
        trapTriggered: false,
        exits: startRoom?.exits || {},
        objects: startRoom?.objects || [],
        monsters: startRoom?.monsters || {
          inRoom: "None",
          equippedProperties: "None",
          state: "None"
        },
        indoor: true,
        isIndoor: true,
        isOutdoor: false
      };
      roomNameDatabasePlain[startKey] = startRoom;
    }
    
    if (typeof WorldSetting !== 'undefined' && WorldSetting.current() && !startRoom.cityFloorContext) WorldSetting.applyStartRoom(startRoom);
    // CotG alone requires its first exit to lead outdoors.
    if (startRoom && !startRoom.cityFloorContext && !(typeof WorldSetting !== 'undefined' && WorldSetting.current()) && startRoom.exits && typeof startRoom.exits === "object") {
      const exitDirs = Object.keys(startRoom.exits);
      if (exitDirs.length > 0) {
        const firstDir = exitDirs[0];
        const exitInfo = startRoom.exits[firstDir];
        if (exitInfo && exitInfo.targetCoordinates) {
          const outsideKey = exitInfo.targetCoordinates;
          let outsideRoom = roomNameDatabasePlain[outsideKey];
    
          if (!outsideRoom || typeof outsideRoom !== "object") {
            outsideRoom = {
              name: outsideRoom?.name || "Wastelands of Tartarus",
              exhaustionLimit: outsideRoom?.exhaustionLimit ?? null,
              attemptedSearches: outsideRoom?.attemptedSearches ?? 0,
              trapTriggered: outsideRoom?.trapTriggered ?? false,
              exits: outsideRoom?.exits || {},
              objects: Array.isArray(outsideRoom?.objects) ? outsideRoom.objects : [],
              monsters: outsideRoom?.monsters || {
                inRoom: "None",
                equippedProperties: "None",
                state: "None"
              }
            };
          }
    
          // Force this room to be OUTDOORS
          outsideRoom.indoor = false;
          outsideRoom.isIndoor = false;
          outsideRoom.isOutdoor = true;
    
          roomNameDatabasePlain[outsideKey] = outsideRoom;
        }
      }
    }
    
    // (Optional but helpful for debugging)
    console.log("Normalized roomNameDatabasePlain (indoor/outdoor applied):", roomNameDatabasePlain);
    
    if (!isAutoSimAdvance) {
      updatedGameConsole = await syncObjectsOnRoomEntry($, currentCoordinates, roomNameDatabasePlain, updatedGameConsole);
      updatedGameConsole = await syncKeysOnRoomEntry($, currentCoordinates, roomNameDatabasePlain, updatedGameConsole);
      updatedGameConsole = await syncMonstersOnRoomEntry($, currentCoordinates, roomNameDatabasePlain, updatedGameConsole);
    }

    console.log("Room Description Generated:", roomDescriptionGenerated); // Debugging log
    console.log("Updated Game Console:", updatedGameConsole); // Debugging log
  
    let isAssistantMessage = false;
    let currentMessage = '';

    // Function to add the current message to the dialogue appropriately
    const addCurrentMessage = () => {
      if (currentMessage) { // Ensure the message is not empty
        if (isAssistantMessage) {
          $.assistant(currentMessage);
        } else {
          $.user(currentMessage);
        }
        currentMessage = ''; // Reset the current message
      }
    };
    
//    return generateMissingRoomDetails($);

  //  $.user`${personalNarrative}\n\n${updatedGameConsole}\n\n${userInput}`;
  
        // Iterate through each dialogue part
        // Iterate through each dialogue part
        
console.log("personalNarrative:", personalNarrative);
const liveTurnMessageStart = Array.isArray($.messages) ? $.messages.length : -1;
    for (let part of dialogueParts) {
      console.log("Processing part:", part); // Debugging log
      // Check if the part starts with user or assistant prompt correctly formatted
      if (part.match(/^\$\.(user|assistant) `\S/)) {
        // If there's an ongoing message, add it before starting a new one
        addCurrentMessage();
        // Determine if it's an assistant's or user's message
        isAssistantMessage = part.startsWith('$.assistant ');
        // Start capturing new message
        currentMessage = part.substring(part.indexOf('`') + 1).replace(/`$/, ''); // Remove leading and trailing backticks if present
      } else {
        // If it's a continuation without starting markers, add directly
        currentMessage += '\n' + part;
      }
    }
    
    addCurrentMessage();

//    await handleDiceRollsAndAdjudication($);
    
//    let jsonData = JSON.parse((await $.assistant.generation()).content);
    
//    $.user`${jsonData[0].rollFor}`;
     
//    let diceRoll =  await $.assistant.generation();
    
//    console.log(jsonData);
//    console.log(diceRoll);
    
 //   $.user``;  //  $.user`Current game console: ${updatedGameConsole}`;;
    roomDescription = updatedGameConsole.match(/Room Description: ([^\n]+)/)?.[1]?.trim() || '';
if (userInput && userInput.trim() !== '') {
   $.user`${userInput}`;
   if (typeof DialogueAudience !== 'undefined') $.user(DialogueAudience.commandPrompt(userInput, { cotg: StoryPrompts.cotgPlay() }));
} else if (isAutoSimAdvance && !isFirstTurn && !enteringRoom) {
    // For the 45s periodic simulation loop (auto advance with blank input), make it occur in the
    // main conversation line using the most recent conversation history (passed via liveWorldState.currentConversation
    // and the accumulated retort messages). Produce a short, integrated continuation report so it follows
    // the latest goings-on (combat, player actions, events) naturally.
    $.user`[Auto 45s simulation advance / time passes in the dungeon] No direct player command this tick. Using the most recent conversation history (see liveWorldState currentConversation and prior messages for latest events, combat logs, dialogue, and story state), current character positions from live context, and game console, generate a short vivid continuation: 1-4 sentences on immediate environmental phenomena, creature/NPC activities or brief in-character dialogue, and any subtle dungeon events. Continue the story seamlessly from the latest history. Be concise, atmospheric, and integrated -- no full room re-description, no new major quests or images. If relevant, note any minor position shifts for party members only.`;
}

// Detect "party mode" from NPCs in Party (not None)
const partyNames = parseNpcPartyNamesFromConsole(updatedGameConsole);
const hasParty = Array.isArray(partyNames) && partyNames.length > 0;

function getPcNameFromConsole(consoleText) {
  if (!consoleText) return "";
  const m = consoleText.match(/\bPC:\s*([\s\S]*?)(?=\n\s*(NPCs in Party:|Monsters in Room:|Objects in Room:|Exits:|Inventory:|Turns:|$))/i);
  if (!m) return "";
  const block = (m[1] || "")
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);

  const first = block[0] || "";
  return first.split(/\s*[,(—-].*$/)[0].trim();
}

// ALWAYS define this BEFORE any conditions that reference it
const pcNameLower = String(getPcNameFromConsole(updatedGameConsole) || "").toLowerCase();

// If Turn 0 AND party exists: force the inception premise into the model context
if (isFirstTurn && hasParty) {
  $.user`TURN 0 PARTY AWAKENING PREMISE (applies only to this response):
The player character and every NPC listed under "NPCs in Party" have just regained consciousness moments ago in the Ruined Temple of Tartarus, except Mortacia. Each character remembers his or her individual identity, but none of the non-divine characters recognize who the others are nor do they understand where they are or how they got here, as their recent memories may be slightly fragmented, contradictory, emotional, and personal. 
They must behave like real individuals acting out of self-preservation: panic, anger, denial, bargaining, grief, suspicion, awe, and coping behaviors. They should interrupt each other, argue, cling to personal beliefs, check themselves for wounds, demand names, accuse, plead, or try to flee. They do not automatically cooperate.
Characters must never explain the setting, cosmology, or situation in complete or authoritative terms. They may only express beliefs, suspicions, fears, partial memories, and misunderstandings consistent with their own perspective. They are allowed to be wrong.
Show emotion through dialogue, body language, tone, and impulsive actions. Avoid omniscient exposition. Use the game console as the only authoritative facts.`;
} else if (isFirstTurn && !hasParty && pcNameLower.includes('mortacia')) {
  $.user`TURN 0 SOLO SEED (Mortacia as PC; applies only to this response):

The player character is Mortacia who has just returned from a self-imposed exile to the Ruined Temple threshold in Tartarus, after Mortacia's loss of power, the Sepulchra, the undead rising due to Dantuea, and Hades falling to Arithus. Seed the quest to reclaim the Sepulchra and restore balance to the afterlife. 
The scene must capture Mortacia's sense of loss and her separation from her domain, her powers and seed her goal to reclaim the Sepulchra.
If there are monsters in the room, they may or may not believe Mortacia has really returned, as almost all hope has gone away in the realm.`;

} else if (isFirstTurn && !hasParty && pcNameLower.includes('suzerain')) {
  $.user`TURN 0 SOLO SEED (Suzerain as PC; applies only to this response):

Suzerain has just died and is regaining consciousness in the Ruined Temple in Tartarus. Suzerain (Knight of Atinus) regains awareness in the Ruined Temple threshold in Tartarus. He is not omniscient and may not understand where he is initially or how he got there, as his recent memories may be slightly fragmented, contradictory, emotional, and personal. S
The scene must capture Suzerain's exhaustion from being sent back to Tartarus yet again and seed his quest to raise an army to overthrow Arithus in Hades.
If there are monsters in the room, they may not know who Suzerain is or understand his quest. `;
}
    
    $.user`This is the current game console (monsters shown only within shouting distance): ${gameConsoleForPerception()}
    Store the game console information including the current quest, any NPCs in the party and monsters in the room into memory and await the next prompt.`;

    const currentCoordsMatch = updatedGameConsole.match(
      /Coordinates: X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/
    );
    
    if (currentCoordsMatch) {
      const currentCoords = {
        x: parseInt(currentCoordsMatch[1], 10),
        y: parseInt(currentCoordsMatch[2], 10),
        z: parseInt(currentCoordsMatch[3], 10)
      };
    
      const lastCoords = sharedState.getLastCoords();
    
      const isFirstRoom =
        !lastCoords ||
        typeof lastCoords.x !== "number" ||
        typeof lastCoords.y !== "number" ||
        typeof lastCoords.z !== "number";
    
      const roomChanged =
        isFirstRoom ||
        currentCoords.x !== lastCoords.x ||
        currentCoords.y !== lastCoords.y ||
        currentCoords.z !== lastCoords.z;
    
      if (roomChanged) {
        $.user`The characters have just traveled to the next room, the ${roomName},
    with coordinates now changed to X:${currentCoords.x}, Y:${currentCoords.y}, Z:${currentCoords.z}.
    Take note of the move in the upcoming response and what the characters see upon arrival. Await.`;
    
        sharedState.setLastCoords({
          x: currentCoords.x,
          y: currentCoords.y,
          z: currentCoords.z
        });
    
        console.log("Room change detected; lastCoords updated:", currentCoords);
      } else {
        await $.user`The current room is the ${roomName}.
    Store this information in memory and await the next prompt.`;
      }
    }


  // $.user`This is the ${roomName}'s description: "${roomDescription}" Store its contents and await the next prompt.`;
  // $.user`This is the ${roomName}'s current puzzle: "${puzzleDescription}" And here is the puzzle solution: "${puzzleSolution}" Store its contents and await the next prompt.`;

    const monstersState = updatedGameConsole.match(/Monsters State:([\s\S]*?)(?=(Rooms Visited|$))/)?.[1]?.trim();
    if (monstersInRoom.toLowerCase() !== 'none') {
        $.model = "gpt-4.1-mini"
        //$.temperature = 1.0;
        $.user`Each monster has its own State field; the room summary is not an allegiance. Only living nearby characters can interact or attack. Store this information and await the next prompt.`
    } else { 
        $.model = "gpt-4.1-mini"
        //$.temperature = 1.0;
        $.user`There are no monsters in the ${roomName}. Store this information in memory and await the next prompt.`        
    }
    if (!roomDescriptionGenerated) {
        if (physicalPuzzleResult) currentSituation = physicalPuzzleResult;
        else {
            const doorAction = await tryDungeonDoorAction(userInput);
            if (doorAction) return doorAction;
            const hazardAction = await tryRoomHazardAction(userInput);
            if (hazardAction) return hazardAction;
        }
    }
    let combatLog = ''; // Declare combatLog with an empty string as the initial value

let charactersAttackResult = '';
let charactersAttack = '';

if (userInput.toLowerCase().includes("attack") && (monstersInRoom && monstersInRoom.toLowerCase() !== 'none' || CombatProvocation.companionTarget(updatedGameConsole, userInput))) {
    const combatResult = await handleCombatRound($, userInput, combatMode);
    combatLog = combatResult.combatLog || ''; // Extract the combat log from the result
    try { const RC = rangedHook(); RC?.endRound(sharedState);
      if (/monsters? (have been |are )?defeated|combat (is )?over|victory/i.test(combatLog)) { const rec = RC.endCombat(sharedState); if (rec.length) combatLog += '\n' + rec.map(r => `Recovered ${r.recovered} ${r.ammo} for the ${r.weapon}.`).join('\n'); } } catch (e) { console.warn('[ranged] after-round', e.message); }
    console.log("combatLog (programmatic only): ", combatLog);

    // Always conclude with just the programmatic combat log (including any "all monsters defeated").
    // No LLM story generation or aftermath even on conclusion -- let the combat log conclude the event.
    console.log('[Combat] Programmatic sim (conclude with log only, no LLM even on defeat).');
    return {
      content: combatLog,
      updatedGameConsole: sharedState.getUpdatedGameConsole(),
      combatCharactersString: sharedState.getCombatCharactersString(),
      roomNameDatabaseString: sharedState.getRoomNameDatabase() || roomNameDatabaseString || '',
      combatRoundOnly: true,
    };
}

let outcomes = "";
let monstersAttackResult = '';
let monstersAttack = '';

    // Check if roomDetails contains NPCs or Monsters
//const roomDetails = sharedState.getUpdatedGameConsole();
   
   // Step 1: Create or retrieve the Assistant
//const assistant = await createAssistant();

// Step 2: Create a new thread for this game session
//const thread = await createThread(); 

let formattedCurrentSituation = ''; // Declare it at a higher scope
   
if (!physicalPuzzleResult && !roomDescriptionGenerated && !enteringRoom && !(userInput.toLowerCase().includes("attack") && attackDecision !== "Attack" && monstersInRoom && monstersInRoom.toLowerCase() !== 'none')) {
    
    const outcomes = await $.run($ => adjudicateAction($, updatedGameConsole));    
   // await adjudicateActionWithCodeInterpreter(userInput, updatedGameConsole);
}   
    if (attackDecision === "Attack") {
    // Store the generated description in a variable    
    const combatResult = await handleCombatRound($, '__ENCOUNTER_DEFENCE__', combatMode);
    combatLog = combatResult.combatLog || '';
    console.log("combatLog (monster attack): ", combatLog);

    // Always conclude with just the programmatic combat log (including any "all monsters defeated").
    // No LLM story generation or aftermath even on conclusion -- let the combat log conclude the event.
    console.log('[Combat] Monster-initiated programmatic sim (conclude with log only, no LLM even on defeat).');
    return {
      content: combatLog,
      updatedGameConsole,
      combatCharactersString: sharedState.getCombatCharactersString(),
      roomNameDatabaseString: roomNameDatabaseString || '',
      combatRoundOnly: true,
    };
    } else if (!roomDescriptionGenerated && !enteringRoom && !(userInput.toLowerCase().includes("attack") && attackDecision !== "Attack" && monstersInRoom && monstersInRoom.toLowerCase() !== 'none')) {
  // NEW: ask the LLM whether to run dice adjudication
  const { runSimulation } = physicalPuzzleResult ? { runSimulation: false } : await shouldRunAdjudication($, userInput, updatedGameConsole);

  if (runSimulation) {
    currentSituation = await adjudicateActionWithSimulation($, userInput, updatedGameConsole);
    if (currentSituation?.updatedGameConsole) updatedGameConsole = currentSituation.updatedGameConsole;
    roomNameDatabaseString = sharedState.getRoomNameDatabase() || roomNameDatabaseString;
    narrative = currentSituation?.narrative || '';
    formattedCurrentSituation = currentSituation?.narrative || '';

    if (currentSituation == null) {
      console.warn("currentSituation is null or undefined.");
      formattedCurrentSituation = "No current situation data available.";
    }
} else if (typeof currentSituation === 'object' && currentSituation !== null) {
      const { narrative = '' } = currentSituation;
      formattedCurrentSituation = typeof narrative === 'string'
        ? narrative.replace(/\n+/g, ' ').trim()
        : JSON.stringify(narrative, null, 2);
    } else if (typeof currentSituation === 'object' && currentSituation !== null) {
        const { narrative = '' } = currentSituation;

        formattedCurrentSituation = typeof narrative === 'string' 
            ? narrative.replace(/\n+/g, ' ').trim()
            : JSON.stringify(narrative, null, 2);
    } else if (typeof currentSituation === 'string') {
        formattedCurrentSituation = currentSituation.replace(/\n+/g, ' ').trim();
    } else {
        console.warn("Unexpected currentSituation format:", {
            currentSituationType: typeof currentSituation,
            currentSituationValue: currentSituation,
        });
        formattedCurrentSituation = "An error occurred while processing the current situation.";
    }
        
// Reformat the currentSituation to be a single paragraph without line breaks
//let formattedCurrentSituation = currentSituation.replace(/\n+/g, ' ').trim();


//$.user`Resolve the user input as a top priority: "${userInput}". Here is the current situation in the room: "${formattedCurrentSituation}." First provide a clear, specific resolution to the input, ensuring it aligns with the room's context and lore and the current situation. After resolving the inquiry, continue the narrative by expanding on the outcomes from party actions, including NPC dialogue or reactions relevant to the current situation and advancing the plot or introducing new elements within the room or environment. Ensure the response includes first the resolution to the input and a seamless narrative continuation.`;

// Extract PC details from the updatedGameConsole
const pcDetails = updatedGameConsole.match(/PC:([\s\S]*?)(?=(NPCs in Party))/);
// Parse PCs
let pcs = [];
if (pcDetails) {
    let pcSection = pcDetails[1].trim();
    let pcLines = pcSection.split('\n').map(line => line.trim()).filter(line => line.length > 0);
    if (pcLines.length > 0 && pcLines[0] !== 'None') {
        pcs.push(pcLines[0]); // First line is the character name
    }
}


// Use the reformatted currentSituation in the next section
$.user`Here is the current situation in the room: ${formattedCurrentSituation}. Store this information in memory and await the next prompt.`
$.user`I am the player and my character is the PC: ${pcs}. You are the Grave Master. You must respond to and develop the narrative around the user input: "${userInput}". If the player is looking at or reading something, asking a question or making an inquiry about details of objects or elements of the room, respond in detail. Resolve the player's user input as the top priority first, then include the current situation's actions and results seamlessly into the narrative as the outcome of the input, orienting the actions, results or dialogue around what the player is saying and doing based on the current situation and conversation history, but do not create any new NPCs, monsters, objects or exits that were not included in the current situation.`;
    }

      // Include the outcomes in the GPT's response
 //       await $.assistant`The following actions and their outcomes were determined: \n\n${outcomes}`;
    
let response;
try {
    
const taskMemoryBefore = JSON.parse(JSON.stringify(sharedState.getCurrentTasks?.() || []));
if (typeof CampaignMemory !== 'undefined') {
  const recall = CampaignMemory.context(sharedState, userInput, updatedGameConsole, sharedState.getActiveTask?.());
  if (recall.evidence.length || recall.profiles?.length) await $.user(CampaignMemory.prompt(recall));
}
const { questJustSeeded, questUpdate, activeTask } = openingQuestActivated ?
  { questJustSeeded: true, questUpdate: '', activeTask: sharedState.getCurrentTasks()[0] } :
  await seedAndManageQuest($, updatedGameConsole, userInput, broadcast);
if (typeof CampaignMemory !== 'undefined') CampaignMemory.rememberQuest(sharedState, taskMemoryBefore, broadcast);

// Refresh local copies because seedAndManageQuest may have updated shared state
updatedGameConsole = sharedState.getUpdatedGameConsole() || updatedGameConsole;
roomNameDatabaseString = sharedState.getRoomNameDatabase() || roomNameDatabaseString;
await $.user(JourneyMemory.progressPrompt(sharedState));

// (Optional but recommended) re-parse values you rely on below from the fresh console
const roomNameMatch2 = updatedGameConsole.match(/Room Name: ([^\n]+)/);
const monstersInRoomMatch2 = updatedGameConsole.match(/Monsters in Room:([\s\S]*?)(?=(Monsters Equipped Properties|$))/);
const monstersStateMatch2 = updatedGameConsole.match(/Monsters State: ([^\n]+)/);

const roomName2 = roomNameMatch2 ? roomNameMatch2[1].trim() : '';
const monstersInRoom2 = monstersInRoomMatch2 ? monstersInRoomMatch2[1].trim() : 'None';
const monstersState2 = monstersStateMatch2 ? monstersStateMatch2[1].trim() : '';

  // --- Always keep the model consistent for narrative I/O ---
  $.model = "gpt-4.1-mini";
  //$.temperature = 1.0;
  const diversitySeed = ['vitality_contrast', 'auditory_twist', 'conversational_detail'][Math.floor(Math.random() * 3)];
  const staticTurnMessages = [];
  const hintMessageStart = Array.isArray($.messages) ? $.messages.length : -1;
  await $.user(LivingEnvironments.HINT_POLICY);
  if (hintMessageStart >= 0) staticTurnMessages.push(...$.messages.slice(hintMessageStart));

  // --- Feed FYI state every turn ---
  if (activeTask) {
    $.user`FYI: Active quest task. Store this information and await the next prompt. ${JSON.stringify(activeTask)}`
  }
  if (questUpdate) {
    $.user`FYI: Quest update. Store this information and await the next prompt. ${questUpdate}`
  }
  
const storyMessageStart = Array.isArray($.messages) ? $.messages.length : -1;
StoryPrompts.appendStory($, { roomName, activeTask, questUpdate, currentSituation, questJustSeeded,
  updatedGameConsole, sharedState, parseNpcPartyNamesFromConsole });
// Intermediate adjudication has finished. Put the static story rules before this turn's live context.
if (liveTurnMessageStart >= 0 && storyMessageStart >= liveTurnMessageStart && Array.isArray($.messages)) {
  staticTurnMessages.push(...$.messages.slice(storyMessageStart));
  const staticSet = new Set(staticTurnMessages);
  const liveMessages = $.messages.slice(liveTurnMessageStart).filter(message => !staticSet.has(message));
  $.messages.splice(liveTurnMessageStart, $.messages.length - liveTurnMessageStart, ...staticTurnMessages, ...liveMessages);
}
$.user`FYI: Variability seed for this turn—infuse subtle contrast: ${diversitySeed}. Await next.`;
if (StoryPrompts.isHolodek1()) await StoryPrompts.injectRecall($, { userInput, consoleText: updatedGameConsole, task: activeTask });
console.log('Starting final Retort-JS execution...');
// Provide character positions context (from live client world state) so periodic simulation
// turns (via chatbotprocessinput every 45s) let the main narrative follow exact room positions
// of player + party members instead of just console text.
if (liveWorldState) {
  await $.user`Real-time simulation context (character + player positions in current room for autonomous story following): ${JSON.stringify(liveWorldState)}`;
}
if (isAutoSimAdvance) {
  $.model = "gpt-4.1-mini";
}
const autoMax = isAutoSimAdvance ? 280 : 850;
const perceivedGameConsole = gameConsoleForPerception();
const presentCompanions = Inhabitants.parseSheets(updatedGameConsole, 'NPCs in Party').filter(a => a.hp > 0 && a.state !== 'Dead').map(a => a.name);
const dialogueNames = [...Inhabitants.parseSheets(perceivedGameConsole, 'PC'),
  ...Inhabitants.parseSheets(perceivedGameConsole, 'NPCs in Party'), ...Inhabitants.parseSheets(perceivedGameConsole)]
  .filter(a => a.hp > 0 && a.state !== 'Dead').map(a => a.name);
await $.user(Divinity.prompt(sharedState, dialogueNames));
const memoryGeoKey = (updatedGameConsole.match(/^Coordinates: X:\s*(-?\d+), Y:\s*(-?\d+), Z:\s*(-?\d+)/m) || []).slice(1).join(',');
const castPopulation = sharedState.getRoomPopulation(memoryGeoKey);
const mentioned = selectCommandedNpcs(userInput, dialogueNames);
const inputAudience = typeof CampaignMemory !== 'undefined' ? new Set(CampaignMemory.cast(sharedState, updatedGameConsole).audible) : null;
const inputRecipients = typeof DialogueAudience !== 'undefined' ? DialogueAudience.resolve(userInput,
  [...Inhabitants.parseSheets(updatedGameConsole, 'NPCs in Party'), ...Inhabitants.parseSheets(updatedGameConsole)], inputAudience ? [...inputAudience] : dialogueNames) : null;
if (!enteringRoom) DialogueMemory.rememberPlayerInput(sharedState, userInput,
  (inputRecipients?.directed ? inputRecipients.responders : mentioned.length ? mentioned : presentCompanions)
    .filter(name => !inputAudience || inputAudience.has(name)), castPopulation);
if (!enteringRoom && typeof CampaignMemory !== 'undefined') CampaignMemory.rememberInput(sharedState, userInput, updatedGameConsole, broadcast);
const characterMemory = DialogueMemory.memoryContext(sharedState, [...mentioned, ...presentCompanions, ...dialogueNames], castPopulation);
const visibleCast = Inhabitants.parseSheets(perceivedGameConsole);
const individualRoles = visibleCast.filter(a => a.hp > 0).map(a => {
  const record = castPopulation?.actors?.[a.name];
  return { name: a.name, state: Inhabitants.state(a), job: record?.job, activity: record?.activity,
    patron: record?.patron, factionId: record?.factionId };
});
await $.user`Individual character allegiances override the room's summary state: ${JSON.stringify(individualRoles)}. Friendly residents fight on the player's side, neutrals stand aside and do not join, and only nearby hostile encounters can attack. Other inhabitants continue their own activities. Character recollections (beliefs, promises and previous speech, not proof of world events): ${JSON.stringify(characterMemory)}.`;
if (typeof CampaignMemory !== 'undefined') {
  const recall = CampaignMemory.context(sharedState, userInput, updatedGameConsole, activeTask);
  if (recall.evidence.length || recall.profiles?.length) await $.user(CampaignMemory.prompt(recall));
  await CampaignMemory.appendPlanning($, sharedState, 'response continuity: relevant decisions, promises, consequences and unresolved concerns',
    { consoleText: updatedGameConsole, details: userInput, task: activeTask });
}
let spoken = {dialogue:[],replies:[]};
response = '';

const coordsMatch = updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/);
const currentCoordinates = coordsMatch 
  ? { x: parseInt(coordsMatch[1], 10), y: parseInt(coordsMatch[2], 10), z: parseInt(coordsMatch[3], 10) } 
  : { x: 0, y: 0, z: 0 };
// Replace the existing isNewRoom logic (~line 1200)
const prevCoords = sharedState.getLastCoords ? sharedState.getLastCoords() : { x: 0, y: 0, z: 0 };
const isNewRoom = CommandIntent.travelDirection(userInput) !== null ||
                  (currentCoordinates.x !== prevCoords.x ||
                   currentCoordinates.y !== prevCoords.y ||
                   currentCoordinates.z !== prevCoords.z);
console.log('isNewRoom:', isNewRoom, 'prevCoords:', prevCoords, 'currentCoords:', currentCoordinates);

// Update lastCoords after parsing
if (sharedState.setLastCoords) {
    sharedState.setLastCoords(currentCoordinates);
}

// Extract room description and monsters
// === LLM-GENERATED 3D DUNGEON + C64 SPRITES (THE SOUL OF TARTARUS) ===
const roomDescription = updatedGameConsole.match(/Room Description: ([^\n]+)/)?.[1]?.trim() || 'A forgotten chamber in Tartarus';
const puzzleInRoom    = updatedGameConsole.match(/Puzzle in Room: ([^\n]+)/)?.[1]?.trim() || 'None';
const monstersInRoom   = updatedGameConsole.match(/Monsters in Room: ([^\n]*)/)?.[1]?.trim() || 'None';

// Conditional response compilation
let returnObj = { content: '', updatedGameConsole, musicArrangement };

// === LLM-GENERATED 3D DUNGEON + C64 SPRITES (THE SOUL OF TARTARUS) ===

const { geoCoords, geoKey } = preparedEntry || await buildGeneratedRoom($, roomDescription, puzzleInRoom, isAutoSimAdvance, returnObj, { enteringRoom, entryPrevious });

if(!isAutoSimAdvance){
  require('./recruitmentProgress').depart(sharedState,populationService,broadcast);
  require('./recruitmentProgress').advance(sharedState,populationService);
  updatedGameConsole=sharedState.getUpdatedGameConsole();
}
// Narration runs only after placement, so a room-wide console list cannot become an entrance mob.
const activeDungeonForPopulation = sharedState.getRoomDungeonForSimulation(geoCoords);
if (typeof pursuitTransition !== 'undefined' && pursuitTransition && activeDungeonForPopulation) {
  const destination = populationService.get(geoKey, updatedGameConsole, activeDungeonForPopulation);
  const arrivals = HostilePursuit.transfer(pursuitTransition, sharedState, populationService, destination, activeDungeonForPopulation);
  if (arrivals.length) {
    updatedGameConsole = Inhabitants.withStates(updatedGameConsole, destination);
    console.info('[HostilePursuit]', JSON.stringify({ from: pursuitTransition.from, to: geoKey, arrivals }));
    broadcast({ type: 'room_population', population: sharedState.getRoomPopulation(pursuitTransition.from), runId: sharedState.getDungeonRunId() });
  }
}
const population = populationService.prepare(updatedGameConsole, activeDungeonForPopulation);
if (population) population.journey = JourneyMemory.progressSynopsis(sharedState);
updatedGameConsole = Inhabitants.withStates(updatedGameConsole, population);
sharedState.setUpdatedGameConsole(updatedGameConsole);
if (typeof SpellSystem !== 'undefined') {
  SpellSystem.synchronize(sharedState); updatedGameConsole = sharedState.getUpdatedGameConsole();
}
const dialogueRoster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
if (typeof CharacterAuthorship !== 'undefined' && population) {
  const authored = await CharacterAuthorship.runWithLore($, agent => CharacterAuthorship.ensurePopulationProfiles(agent, population, dialogueRoster, {
    runId: sharedState.getDungeonRunId(), roomName, roomDescription,
    recollections: DialogueMemory.memoryContext(sharedState, dialogueRoster.filter(actor => actor.type !== 'pc').map(actor => actor.name), population, 3000)
  }));
  if (authored) {
    Inhabitants.attach(dialogueRoster, population);
    sharedState.setCombatCharactersString(JSON.stringify(dialogueRoster));
    populationService.save(population);
  }
}
const playerConversation = !enteringRoom && !(typeof isAutoSimAdvance!=='undefined' && isAutoSimAdvance) && typeof userInput==='string' && !!userInput.trim();
if(playerConversation && Inhabitants.noticeConversationResidents(activeDungeonForPopulation,dialogueRoster,population))populationService.save?.(population);
const perception = Inhabitants.perceive(activeDungeonForPopulation,dialogueRoster,population,enteringRoom,{conversation:playerConversation});
const narrationDialogueRange = playerConversation ? Inhabitants.RESIDENT_CONVERSATION_RANGE : Inhabitants.MONSTER_DIALOGUE_RANGE;
const entryQuestContact = enteringRoom && typeof prepareEntryQuestContact !== 'undefined' ? prepareEntryQuestContact(
  population, activeDungeonForPopulation, dialogueRoster, perception, sharedState.getCurrentQuest()) : null;
// A planned spawn position is not proof that the player has met a resident.
const narrationSpeakers = perception.conversational.filter(actor => Inhabitants.hasEncountered(actor, population));
const audibleNames = narrationSpeakers.map(a=>a.name);
// Startup must finish the original Retort scene, including its TURN 0 premise.
const initialArrival = enteringRoom && typeof isFirstTurn !== 'undefined' && isFirstTurn && geoKey === '0,0,0';
let responseAudience = !enteringRoom && typeof DialogueAudience !== 'undefined' ? DialogueAudience.resolve(
  typeof userInput === 'string' ? userInput : '', dialogueRoster, audibleNames) : null;
if(!enteringRoom && typeof ResidentFavors!=='undefined')responseAudience=require('./recruitmentGroups').audience(sharedState,userInput,audibleNames,responseAudience);
const residentFavorOffers = !enteringRoom && typeof ResidentFavors !== 'undefined' ? await ResidentFavors.prepare(sharedState,$,userInput || '',
  { audibleNames,responseAudience,population }) : [];
const residentFavorContext = typeof ResidentFavors !== 'undefined' ? ResidentFavors.context(sharedState,audibleNames) : [];
// Living region moments are evaluated only on player turns: travel between its communities, rest in one, or a completed regional quest.
let livingRegionTurn = null;
if (typeof LivingRegion !== 'undefined') { try { livingRegionTurn = LivingRegion.turn(sharedState, { userInput: typeof userInput === 'string' ? userInput : '', enteringRoom,
  fromKey: enteringRoom && typeof entryPrevious !== 'undefined' ? `${entryPrevious.x},${entryPrevious.y},${entryPrevious.z}` : null, geoKey, consoleText: updatedGameConsole }); } catch (error) { console.warn('[LivingRegion] turn failed', error.message); } }
if (residentFavorOffers.length) { require('./economy').refresh(sharedState); updatedGameConsole = sharedState.getUpdatedGameConsole(); }
const replyNames = dialogueRoster.filter(a=>a.type!=='pc'&&(a.hp ?? 1)>0&&Inhabitants.state(a)!=='Dead'&&
  (a.type==='npc'||population?.actors?.[a.name]?.status==='present')).map(a=>a.name);
{
  $.model = 'gpt-4.1-mini';
  if (physicalPuzzleResult?.completed) await $.user`VERIFIED PHYSICAL PUZZLE COMPLETION: ${physicalPuzzleResult.narrative} Code has already opened the cabinet, recorded the solve and awarded any XP. Describe this committed result and let nearby companions react or congratulate the player. You are narrating, not adjudicating: do not decide whether it was solved, grant another reward, move any controls, invent loot or unlock any other exits. Full details belong in this Game Log response.`;
  if (initialArrival) await $.user`INITIAL GAME ARRIVAL: Complete the TURN 0 party-awakening or solo premise already supplied in this conversation. This is the full opening scene, not a routine room greeting. Keep each character's existing identity, personality and history; non-divine newcomers do not yet know the other souls or understand their circumstances. Mortacia is the exception to awakening and retains her established premise. Describe the player's arrival without choosing actions or speaking for the PC. Leave the player free to decide what happens next. Keep the current quest, boss, inventory, stats and exits unchanged.`;
  else if (enteringRoom) await $.user`ROOM ENTRY NARRATION: Finish the full Retort entry scene using the room, puzzle, current quest, task-seeding instructions and history already supplied. Carry through the established quest hook and let nearby companions react to the place and its implications. This is not a two-greeting cache update. Do not duplicate the static room description or puzzle that the game already displays. Do not invent quest completion, rewards, equipment, exits, a replacement boss, or dialogue from distant or undiscovered inhabitants.`;
  if (entryQuestContact) await $.user`The entry quest hook has a real, visibly encountered ${entryQuestContact.state} contact within speaking distance: ${JSON.stringify(entryQuestContact)}. Introduce this character naturally and have them seed the EXISTING quest in actual labelled speech, with an invitation or useful next lead supported by the established task instructions. They are not an enemy, and their greeting is not quest completion. No other unseen group members are introduced by association. Do not invent a different quest giver or relay private facts from distant inhabitants.`;
  if (responseAudience?.directed) await $.user(DialogueAudience.prompt(responseAudience));
  if (responseAudience?.directed && responseAudience.responders.length) await $.user`DIRECT ADDRESS: every explicitly named available recipient must answer the player's actual question aloud in this response; a group address needs at least one relevant responder, not a chorus. A pause, gesture, atmosphere or future cached remark is not an answer. Refusal, ignorance or a hostile warning is valid; do not invent cooperation or combat results.`;
  if (livingRegionTurn?.prompt) await $.user(livingRegionTurn.prompt);
  if (residentFavorContext.length) await $.user`VERIFIED LOCAL FAVOR CONTRACTS: ${JSON.stringify(residentFavorContext)}. These are separate from the main quest. Explain the named resident's actual offer, concrete objective and invitation reward naturally. An offered task has NOT been accepted. Work and recruitment require their real actions; prose cannot complete them. Do not substitute a vague untracked errand or additional conditions.`;
  if (typeof CampaignMemory !== 'undefined') {
    const cacheCharacters = describeCharacters(dialogueRoster, population).filter(actor => replyNames.includes(actor.name));
    const cacheMemories = CampaignMemory.dialogueContext(sharedState, cacheCharacters, typeof userInput === 'string' ? userInput : '');
    await $.user(CampaignMemory.dialoguePrompt(cacheCharacters, cacheMemories, population?.journey,
      { mode: 'narrative' }));
    if (typeof FactionMemory !== 'undefined') {
      const factionContext=FactionMemory.describe(JSON.parse(sharedState.getRoomNameDatabase()||'{}'));
      if(factionContext)await $.user(factionContext);
    }
    console.info('[DialogueGrounding]', JSON.stringify({ geoKey, mode: 'turn-cache', characters: cacheMemories.map(row => ({
      name: row.name, partyMember: row.partyMember, heard: row.heardCurrentConversation, evidenceIds: row.memories.map(item => item.id) })) }));
  }
  const directions = typeof QuestDirectionFacts !== 'undefined' ? QuestDirectionFacts.facts(sharedState,userInput) : [];
  if(directions.length)await $.user(QuestDirectionFacts.prompt(directions));
  await $.user`Visible dialogue formatting is required in the Game Log: give each speaker a natural visible attribution or named action, then enclose their actual words in quotation marks. Backend SPEECH labels are invisible and do not replace quotation marks or a reader-visible speaker identity. A speech-only paragraph must identify its speaker, for example: the nearby speaker says, "Welcome, traveler." Use the actual nearby speaker's name.`;
  await $.user`In each spoken metadata row, optionally set recipient to "PC" or the exact existing character name being addressed. This identifies who should be approached during speech; mentioning a third person is not addressing them. Do not invent a recipient.`;
  await $.user`Perception is authoritative. Only these characters are nearby and may speak to the player now: ${JSON.stringify(audibleNames)}. Normal resident conversation requires being within ${narrationDialogueRange} tiles along a clear nearby hearing path, even if a resident is still visible farther away in the Game Console. A pillar can hide someone from view without preventing nearby speech or removing an already engaged opponent from combat. Walls and closed doors still block speech; attacks still require their own clear line of sight. Other visible residents continue their activities silently; do not make them whisper, greet, taunt or join this conversation. Distant inhabitants cannot hear this conversation, cannot attack and must not appear in prose just because their sheets are in the game console. No whole-level chorus or encounter mob.`;
  await $.user`Preserve the existing flowing narrative: prose, actions, quotation marks and paragraph breaks stay natural, not a screenplay or JSON document. Mark EVERY actual spoken passage inside its normal quotation marks with invisible backend labels: [[SPEECH:"exact nearby name"]]all words spoken in this quote[[/SPEECH]]. Use the JSON-quoted exact name from ${JSON.stringify(audibleNames)}. Label every continuation and later paragraph, even when the prose uses he, she, their voice, an epithet, or omits the name. Do not summarize, truncate, omit later sentences or repeat the speech elsewhere. Never label narration, thoughts, inscriptions, the PC's words or distant characters. At most ${initialArrival ? 6 : 4} nearby speakers; allow complete natural monologues, not a 40-word metadata excerpt. The server removes only these labels before displaying the unchanged narrative in the Game Log.
After the prose append [[CHARACTER_DIALOGUE]] {"spoken":[{"speaker":"exact nearby name","remember":"optional brief new promise or disclosure"}],"replies":[{"speaker":"exact cached character name","lines":["new short contextual remark","another different remark"]}],"exchanges":[]} [[/CHARACTER_DIALOGUE]]. Spoken metadata stores only genuinely new information actually exchanged; speech text comes from the inline labels and must not be duplicated here. Replies: refresh the planned batch of 20-word cached lines for every living NPC/resident from ${JSON.stringify(replyNames)}. Base the batch on this turn's actual conversation as well as the witnessed recap, without assuming these future lines were already said. Unseen inhabitants keep their own perspective and do not learn the player conversation or quest secrets remotely. Cached lines are future possibilities, not speech or completed actions. No changes to allegiance, jobs, stats, items, exits or quest progress.`;
  // holodek-1 only: pack relevant campaign memory into the current context window
  const isHolodek1 = StoryPrompts.isHolodek1(); // same gameModels snapshot check, without require() in this tested section
  let retrievedContext = "";
  if (isHolodek1) {
    try {
      // context(state, query, consoleText, task) returns an object; prompt() renders it as bounded text (its own caps fit the 16k context).
      const recall = CampaignMemory.context(sharedState, userInput || "", typeof updatedGameConsole === 'string' ? updatedGameConsole : '', sharedState.getActiveTask?.());
      const recallText = (recall?.evidence?.length || recall?.profiles?.length) ? String(CampaignMemory.prompt(recall)).slice(0, 3000) : "";
      if (recallText) {
        retrievedContext = "\n\n=== RELEVANT CAMPAIGN MEMORY (holodek-1) ===\n" +
          recallText + "\n=== END MEMORY ===\n";
      }
    } catch (err) {
      console.warn("holodek-1 memory retrieval skipped:", err.message);
    }
  }
  // Local Qwen/Dory structured long-tail assembly + RAM-KV warehouse high-value block pin
  if (!isHolodek1 && typeof StoryPrompts !== 'undefined' && StoryPrompts.isLocalPlay?.()) {
    try {
      const MicroscopeAssembly = require('./microscopeAssembly');
      if (MicroscopeAssembly.isAssemblyInjectionEnabled({ isLocal: true })) {
        const recall = typeof CampaignMemory !== 'undefined'
          ? CampaignMemory.context(sharedState, userInput || '', typeof updatedGameConsole === 'string' ? updatedGameConsole : '', sharedState.getActiveTask?.())
          : {};
        const asm = MicroscopeAssembly.buildFromHolodekState(sharedState, {
          consoleText: typeof updatedGameConsole === 'string' ? updatedGameConsole : '',
          userInput: typeof userInput === 'string' ? userInput : '',
          geoKey,
          quest: sharedState.getCurrentQuest?.(),
          activeTask,
          questUpdate,
          localFavors: residentFavorContext,
          characters: describeCharacters(dialogueRoster, population),
          recall,
        }, { packAssembly: false });
        const { unpackMemoryText } = require('./memoryUnpack');
        const semanticCandidates = (recall?.evidence || []).map((ev, idx) => ({
          id: ev.id || ('recall:' + idx), kind: ev.kind || 'memory', speaker: unpackMemoryText(ev.speaker || ''),
          roomName: unpackMemoryText(ev.roomName || ''), turn: ev.turn ?? 0, text: unpackMemoryText(ev.text || '')
        }));
        const rankedTail = await MicroscopeAssembly.selectRankedLongTail(
          { roomName: asm?.pinTargets?.currentRoomName || '', playerInput: typeof userInput === 'string' ? userInput : '' },
          semanticCandidates, { topK: 5, maxInjectTokens: 384, deferPacking: true }
        );
        if (asm?.text && asm.keptCold > 0) {
          let assemblyInjection;
          if (MicroscopeAssembly.isPackingEnabled()) {
            assemblyInjection = MicroscopeAssembly.prepareLiveAssemblyInjection(asm, rankedTail).text;
          } else {
            const rankedBlock = rankedTail?.assemblyLines?.length ? '\n' + rankedTail.assemblyLines.join('\n') : '';
            assemblyInjection = asm.text + rankedBlock;
          }
          retrievedContext += '\n\n=== MICROSCOPE ASSEMBLY v1 (LONG-TAIL MEMORY) ===\n' + assemblyInjection + '\n=== END ASSEMBLY ===\n';
        }
        if (asm?.pinTargets && process.env.HOLODEK_RAMKV_ENABLED !== '0') {
          const wh = require('./ramkvWarehouse').defaultWarehouse;
          wh.pinHighValueBlocks(asm.pinTargets).catch(() => {});
          wh.rankAndPinSemanticHits({ roomName: asm.pinTargets.currentRoomName || '', playerInput: typeof userInput === 'string' ? userInput : '' }, { topK: 5 }).catch(() => {});
        }
      }
    } catch (err) {
      console.warn('[MicroscopeAssembly] skipped:', err.message);
    }
  }
  await $.user`${retrievedContext}FINAL STORY RESPONSE: Follow the full Integrate and interactive-fiction action/dialogue instructions above. Write the player-facing narrative FIRST, then append the CHARACTER_DIALOGUE metadata. Cache planning is secondary and must not replace the story. ${initialArrival ? 'This is the full opening scene: develop the established TURN 0 premise and the call to adventure without deciding actions for the PC.' : enteringRoom ? 'This is a full room-entry story continuation, not another static room or puzzle description.' : 'Resolve the latest player input and continue the scene; a genuine automatic idle tick keeps its requested short format.'} If no characters are permitted to speak, still narrate an appropriate environmental or story development without inventing dialogue, discoveries or completed actions. Preserve player agency, current mechanics, exact names and the nearby-speaker limits. Return actual prose before metadata, not a metadata-only answer.`;
  // Social mechanics are model-independent; all live resident replies use the same enum contract.
  const socialInteractions = typeof ResidentFavors !== 'undefined' && !enteringRoom && userInput?.trim() && !isAutoSimAdvance ?
    ResidentFavors.dialogueOptions(sharedState,audibleNames.filter(name=>!responseAudience?.directed || responseAudience.responders.includes(name)),{invitation:ResidentFavors.invitationIntent(userInput),userInput}) : [];
  const result = isHolodek1 || (typeof StoryPrompts !== 'undefined' && StoryPrompts.isLocalPlay?.()) || socialInteractions.length ? await require('./holodekNarration').generate($, {
    consoleText: perceivedGameConsole, userInput, currentSituation, characters: describeCharacters(dialogueRoster, population),
    audibleNames, responseAudience, initialArrival, enteringRoom, quest: sharedState.getCurrentQuest(), task: activeTask,
    localFavors: residentFavorContext, requiredSpeakers: residentFavorOffers.map(m=>m.recipient),
    socialInteractions,
    onSocialAction: typeof ResidentFavors !== 'undefined' ? (event,option)=>ResidentFavors.applyDialogue(sharedState,populationService,event,option) : undefined,
    onConversationAdjudication: typeof ResidentFavors !== 'undefined' ? judgment=>ResidentFavors.adjudicateConversation(sharedState,populationService,judgment) : undefined,
    questUpdate, entryQuestContact, committedPuzzle: physicalPuzzleResult?.completed ? physicalPuzzleResult.narrative : null,
    recollections: characterMemory, journey: population?.journey,
    personalMemories: typeof CampaignMemory !== 'undefined' ? CampaignMemory.dialogueContext(sharedState,
      describeCharacters(dialogueRoster, population), userInput || '', 3600) : [],
    memory: typeof CampaignMemory !== 'undefined' ? CampaignMemory.context(sharedState, userInput || '', updatedGameConsole, activeTask) : [],
    reference: (await require('./holodekPromptRecall').select({ userInput, consoleText: perceivedGameConsole, task: activeTask, budget: 700 })).text,
    directions: typeof QuestDirectionFacts !== 'undefined' ? QuestDirectionFacts.facts(sharedState, userInput) : [],
    premise: initialArrival ? { pc: Inhabitants.parseSheets(updatedGameConsole, 'PC').map(actor => ({ name: actor.name,
      race: actor.race, className: actor.className, background: actor.originProfile })),
      arrival: WorldSetting.isCotGPlay() ? 'Newly dead souls awaken without knowledge of their companions; an established divine visitor retains her own prior identity.' : WorldSetting.creationPrompt() } : null
  }) : await $.assistant.generation({maxTokens:Math.min(6000,autoMax+replyNames.length*160+400),coreNarrative:true});
  if(result.socialResults?.length) {
    require('./economy').refresh(sharedState);updatedGameConsole=sharedState.getUpdatedGameConsole();
    dialogueRoster.splice(0,dialogueRoster.length,...JSON.parse(sharedState.getCombatCharactersString() || '[]'));
    Inhabitants.attach(dialogueRoster,population);
    if(typeof residentFavorOffers!=='undefined') {
      const committed=JSON.parse(sharedState.getRoomNameDatabase() || '{}');
      for(const offer of residentFavorOffers) {
        const current=committed[offer.roomKey]?.minorMissions?.[offer.id];if(current)Object.assign(offer,current);
      }
    }
  }
  spoken = Inhabitants.extractDialogue(result.content || result,[...audibleNames,...replyNames],{audibleNames, responsePolicy: responseAudience});
  spoken.dialogue = spoken.dialogue.filter(row=>audibleNames.includes(row.speaker));
  let unanswered = typeof DialogueAudience !== 'undefined' ? DialogueAudience.missingResponses(responseAudience, spoken.dialogue) : [];
  if (unanswered.length && !result.socialResults?.length) {
    console.info('[DirectDialogue]',JSON.stringify({geoKey,phase:'reply-required',speakers:unanswered}));
    const answer = await require('./holodekNarration').generate($, {
      consoleText:perceivedGameConsole,userInput,currentSituation:spoken.content,replyOnly:true,
      characters:describeCharacters(dialogueRoster,population),audibleNames,responseAudience,requiredSpeakers:unanswered,
      localFavors:residentFavorContext,recollections:characterMemory,journey:population?.journey,
      personalMemories:typeof CampaignMemory!=='undefined'?CampaignMemory.dialogueContext(sharedState,describeCharacters(dialogueRoster,population),userInput || '',3600):[]
    });
    const extracted=Inhabitants.extractDialogue(answer.content,[...audibleNames,...replyNames],{audibleNames,responsePolicy:responseAudience});
    spoken={...spoken,content:[spoken.content,extracted.content].filter(Boolean).join('\n\n'),
      dialogue:[...spoken.dialogue,...extracted.dialogue],replies:[...spoken.replies,...extracted.replies]};
    unanswered=DialogueAudience.missingResponses(responseAudience,spoken.dialogue);
  }
  if (unanswered.length && !result.socialResults?.length) throw Error('Direct dialogue did not produce a live response from: '+unanswered.join(', '));
  response = spoken.content;
  if (residentFavorOffers.length) response += '\n\n'+residentFavorOffers.map(m=>`${m.invitationPending?'Recruitment Invitation':'Local Request'} (${m.status}): ${m.invitationPending?m.description:ResidentFavors.requestDescription(m)}`+
    (m.status==='offered'?` Review the request and choose whether to accept it. You can also use "accept request from ${m.recipient}" or "decline request from ${m.recipient}".`:'')).join('\n');
  if (residentFavorOffers.errors?.length) response += '\n\n'+residentFavorOffers.errors.join('\n');
  if (livingRegionTurn?.notice) response += '\n\n'+livingRegionTurn.notice;
  console.info('[StoryNarration]', JSON.stringify({ geoKey, phase: initialArrival ? 'arrival' : enteringRoom ? 'entry' : 'turn',
    status: response.trim() ? 'story' : 'metadata-only', storyChars: response.length, rawChars: String(result.content || result).length,
    permittedSpeakers: audibleNames.length, spokenPassages: spoken.dialogue.length, directed:!!responseAudience?.directed,
    requestedResponders:responseAudience?.responders || [], unanswered, protocolWarnings: spoken.dialogueProtocolWarnings || [] }));
  if (initialArrival) console.info('[ArrivalNarration]', JSON.stringify({ geoKey, speakers: spoken.dialogue.map(row => row.speaker) }));
  if (enteringRoom) console.info('[EntryDialogue]',JSON.stringify({geoKey,mode:'full-retort',nearby:audibleNames,
    questContact:entryQuestContact?.speaker || null,
    undiscovered:perception.conversational.filter(actor => !narrationSpeakers.includes(actor)).map(actor => actor.name),
    distant:perception.distant.length,spoken:spoken.dialogue.length,monsterDialogueRange:Inhabitants.MONSTER_DIALOGUE_RANGE}));
}
if (population && responseAudience?.directed) {
  const duration = spoken.dialogue.flatMap(row => Inhabitants.splitSpeech(row.line)).reduce((sum, line) =>
    sum + Math.min(18000, Math.max(3500, line.trim().split(/\s+/).length * 300 + 700)), 0);
  population.dialogueFocus = { responders: responseAudience.responders, until: Date.now() + Math.min(180000, duration + 15000) };
} else if (population) delete population.dialogueFocus;
Inhabitants.applyReplies(population,spoken.replies,dialogueRoster,{exchanges:spoken.exchanges});
Inhabitants.noteSpoken(population,spoken.dialogue,enteringRoom || playerConversation);
if (population && (enteringRoom || initialArrival)) {
  const encounteredActors = dialogueRoster.filter(a => a.type !== 'pc' && Inhabitants.canAct(a) && Inhabitants.hasEncountered(a, population));
  if (encounteredActors.length && Inhabitants.dialogueRefreshDelay(population, encounteredActors) === 0) population.dialogueResumePending = true;
}

// Include musicArrangement here
if (userInput.toLowerCase().includes("attack") && monstersInRoom && monstersInRoom.toLowerCase() !== 'none') {
  returnObj.content = charactersAttack + "\n\n" + combatLog + "\n\n" + response;
  returnObj.combatCharactersString = sharedState.getCombatCharactersString();
  returnObj.roomNameDatabaseString = roomNameDatabaseString;
} else if (attackDecision === "Attack" && roomDescriptionGenerated) {
  let roomDescription = updatedGameConsole.match(/Room Description: ([^\n]+)/)?.[1]?.trim() || '';
  let sentences = roomDescription.split('. ');
  let formattedDescription = sentences.reduce((acc, sentence, index) => {
    acc += sentence + (index < sentences.length - 1 ? '. ' : '');
    if ((index + 1) % 2 === 0) acc += '\n\n';
    return acc;
  }, '').trim();
  let compiledResponse = formattedDescription + "\n\n" + monstersAttack + "\n\n" + combatLog + "\n\n" + response;
  returnObj.content = compiledResponse;
  returnObj.combatCharactersString = sharedState.getCombatCharactersString();
  returnObj.roomNameDatabaseString = roomNameDatabaseString;
} else if (attackDecision === "Attack" && !roomDescriptionGenerated) {
  returnObj.content = monstersAttack + "\n\n" + combatLog + "\n\n" + response;
  returnObj.combatCharactersString = sharedState.getCombatCharactersString();
  returnObj.roomNameDatabaseString = roomNameDatabaseString;
} else if (roomDescriptionGenerated || enteringRoom) {
  let roomDescription = updatedGameConsole.match(/Room Description: ([^\n]+)/)?.[1]?.trim() || '';
  let puzzleInRoom = updatedGameConsole.match(/Puzzle in Room: ([^\n]+)/)?.[1]?.trim() || '';
  let sentences = (roomDescription + "\n\n" + puzzleInRoom).split('. ');
  let formattedDescription = sentences.reduce((acc, sentence, index) => {
    acc += sentence + (index < sentences.length - 1 ? '. ' : '');
    if ((index + 1) % 2 === 0) acc += '\n\n';
    return acc;
  }, '').trim();
  let compiledResponse = formattedDescription + "\n\n" + response;
  returnObj.content = compiledResponse;
  returnObj.roomNameDatabaseString = roomNameDatabaseString;
} else {
  returnObj.content = (physicalPuzzleResult?.narrative || narrative) + "\n\n" + response;
  returnObj.roomNameDatabaseString = roomNameDatabaseString;
}

if (isAutoSimAdvance && response) {
  // For 45s auto sim ticks, the content should be the direct short report generated from the
  // history-aware prompt, so it appears cleanly as a main conversation line continuation.
  returnObj.content = response;
}

if (isAutoSimAdvance) {
  returnObj.updatedGameConsole = updatedGameConsole;
  returnObj.combatCharactersString = sharedState.getCombatCharactersString();
  returnObj.roomNameDatabaseString = roomNameDatabaseString || '';
}

returnObj.updatedGameConsole = updatedGameConsole;
returnObj.population = population;
if (enteringRoom) spoken.dialogue = spoken.dialogue.map(row => ({ ...row, requiresNearby: true }));
returnObj.dialogue = spoken.dialogue;
DialogueMemory.rememberDialogue(sharedState, population, spoken.dialogue, 'turn');
if (typeof CampaignMemory !== 'undefined') CampaignMemory.rememberDialogue(sharedState, population, spoken.dialogue, 'turn-dialogue', broadcast);
if (population) populationService.save(population);
returnObj.roomNameDatabaseString = sharedState.getRoomNameDatabase();
returnObj.combatCharactersString = sharedState.getCombatCharactersString();
if (population) broadcast({ type: 'room_population', population, runId: sharedState.getDungeonRunId() });
if (spoken.dialogue.length) broadcast({ type: 'character_dialogue', dialogue: spoken.dialogue, geoKey, runId: sharedState.getDungeonRunId() });
returnObj.questUpdate = sharedState.getLastQuestUpdate?.() || '';
returnObj.activeTask = sharedState.getActiveTask?.() || null;
returnObj.questProgress = updatedGameConsole.match(/^Quest Progress:[ \t]*([^\r\n]*)/m)?.[1] || '';
try {
  const tasks = sharedState.getCurrentTasks() || [];
  const idx = Number(sharedState.getCurrentTaskIndex() || 0);
  const active = returnObj.activeTask || tasks[idx] || null;
  console.log('[QuestDBG] task idx=%d/%d | type=%s | status=%s | desc="%s"',
    idx, tasks.length,
    active ? (active.type || 'N/A') : 'None',
    active ? (active.status || 'N/A') : 'N/A',
    active ? String(active.desc || '').slice(0, 140) : ''
  );
  console.log('[QuestDBG] questUpdate="%s"',
    String(returnObj.questUpdate || '').replace(/\s+/g, ' ').slice(0, 220)
  );
} catch (e) {
  console.warn('[QuestDBG] logging failed:', e);
}
// RAM-KV turn archive: append completed turn
if (typeof process !== 'undefined' && process.env?.HOLODEK_RAMKV_URL) {
  const archiveConsole = String(updatedGameConsole || '');
  const archiveRoom = archiveConsole.match(/^Room Name:[ \t]*([^\r\n]*)/m);
  require('./ramkvWarehouse').defaultWarehouse.scheduleTurnArchive($, sharedState, {
    userInput: typeof userInput === 'string' ? userInput : '',
    content: returnObj.content,
    roomKey: geoKey,
    roomName: archiveRoom ? archiveRoom[1].trim() : '',
    speakers: (spoken.dialogue || []).map(row => row.speaker),
  });
}
// End RAM-KV completed turn
return returnObj;
} catch (err) {
  console.error('Error in final Retort-JS execution or response compilation:', err);
  if (physicalPuzzleResult?.completed) return physicalPuzzleResponse(physicalPuzzleResult);
  return { content: 'An error occurred - please try again.', updatedGameConsole: updatedGameConsole };
}
}));
    } catch (error) {
      if (!physicalPuzzleResult?.completed) throw error;
      console.warn('[PuzzleNarration] Completion remains committed; narration unavailable:', error.message);
      return physicalPuzzleResponse(physicalPuzzleResult);
    }

          
//    await restartGameServer2();
  
    // Depending on how Retort-JS manages input, you might need to adjust how the response is captured and returned
// This might need to be adjusted based on Retort-JS's handling of responses
  
}

// Focused, lightweight Retort helper for the character generation phase.
// This can be called in isolation from /beginCharacterGeneration (server.js)
// so we get LLM creative input for the spriteSpec without triggering full dungeon logic.
async function generateCharacterSpriteSpecWithRetort(baseCharacter) {
  // baseCharacter already has the rolled stats (Name, Sex, Race, Class, Level, HP, etc.)

  // This is a small, dedicated Retort session whose only job is artistic direction for the sprite.
  // In a full implementation you would use a separate .rt.js file or a focused prompt here.
  // holodek-1 only: the start-menu heroes Mortacia and Suzerain use their curated default sprite families (no model call).
  if (StoryPrompts.isHolodek1()) {
    const spriteName = String(baseCharacter?.Name || baseCharacter?.name || '').replace(/^Name:\s*/i, '').trim();
    const SpriteDefaults = require('../assets/renderCharacterSprite.js');
    if (/^(?:(?:the|lady|lord|sir|dame|queen|king|goddess|knight)\s+)*(?:mortacia|suzerain)\b/i.test(spriteName)) {
      console.log('[SpriteArtist] holodek-1: using the default sprite for', spriteName);
      return SpriteDefaults.createCharacterSpriteSpec(baseCharacter);
    }
    // holodek-1 only: compact design prompt (~350 tokens); unspecified fields come from the deterministic default spec.
    return run(retort(async ($) => {
      $.model = "gpt-4o-mini";
      $.temperature = 0.85;
      await $.system`You are a focused pixel-art director. Output ONLY raw valid JSON. Never use markdown code fences. Never use single quotes for keys. Never add explanations.`;
      await $.user`Design a retro side-view pixel sprite (facing right) for ${baseCharacter.Name}, ${baseCharacter.Sex} ${baseCharacter.Race} ${baseCharacter.Class}. Pick appearance, clothing, colors and one key visual feature that suit race, sex and class; bold readable silhouette, small head, long legs.
Return ONLY this JSON, filled in with the listed values:
{"palette":{"primary":"#hex","secondary":"#hex","highlight":"#hex","shadow":"#hex","skin":"#hex","accent":"#hex"},"parts":{"head":"","torso":"","legs":"","arm":"swinging_upper_lower","weapon":"","accessory":""},"pose":"","design":{"head_size":4,"torso_width":5,"leg_height":11,"weapon_length":9,"cape_width":3},"notes":"one-line look"}
head: skull_crest plumed_helmet gallant_helm hooded_skull crowned elf_ears human_hair normal_human wide_helm pointed_cowl beaked_mask
torso: flowing_robe plate_armor gallant_plate leather_tunic bone_corset dress_robe tapered_robe broad_tunic cinched_corset chain_shirt
legs: striding_boots armored_greaves flowing_skirt clawed_hooves long_striders stout_greaves bowed_legs wide_pants
weapon: sword_broad scythe_long staff_crook dagger axe mace spear wand bow
accessory: flowing_cape skeletal_wings none
pose: idle_stand_male striding_walk_male attack_thrust_male idle_stand_female striding_elegant_female cast_spell_female
Design numbers are integers; vary each by up to 2.`;
      const parsed = await require('./characterSpriteContract').generate($, { compact: true });
      const base = SpriteDefaults.createCharacterSpriteSpec(baseCharacter);
      return { ...base, ...parsed, palette: { ...base.palette, ...(parsed.palette || {}) }, parts: { ...base.parts, ...(parsed.parts || {}) },
        design: { ...base.design, ...(parsed.design || {}) } };
    }));
  }
  return run(retort(async ($) => {
    const prompt = `
You are an expert retro pixel artist specializing in OLD-SCHOOL COMPONENT-BASED pixel art (exactly how C64/Epyx/Mario/Mega Man artists actually worked in the 80s on graph paper).

You NEVER design freeform pixel grids or ascii art. You design by choosing component TYPES from the catalog + providing NUMERIC DESIGN PARAMETERS that control the actual pixel placement, sizes, densities, and details. The JS engine enforces the safe structure (side profile, attachment points, layer order, retro fillRect only, strong silhouette, no gobblygook) while you creatively "draw" by specifying the measurements and variations for each part.

The engine (Retort-JS + Canvas fillRect only, 24x24 base upscaled x4) assembles using your design params at fixed attachment points:
- head attaches on top of torso (small head + prominent feature ON TOP is the identifier)
- arm attaches at shoulder
- weapon emerges from the END of the swung lower arm (natural hand hold)
- legs attach at pelvis with Epyx-style running stride (front leg forward, back leg trailing, upper/lower segments)
- cape/accessory flows behind on the left

Result must be a HIGHLY DISCERNIBLE side-profile humanoid (facing right) readable even at 25px Combat billboard size and 128px review size. Strong silhouette first. Small head (never bigger than torso). Legs dominate lower half for classic bottom-heavy readability (like Impossible Mission running man, Mario, Mega Man). Fluid "painterly" line quality via thin stacked rect offsets for folds/pleats/hem flow. Top-left lighting, edge highlights on every mass, 1px outlines, dither checker only on large robe areas. No isolated pixels, no pillow shading, every pixel serves silhouette or joint definition.

Character:
- Name: ${baseCharacter.Name}
- Sex: ${baseCharacter.Sex}
- Race: ${baseCharacter.Race}
- Class: ${baseCharacter.Class}
- Level: ${baseCharacter.Level}

VISUAL GROUND TRUTH (from images + explicit user direction + descriptions in the files):
- Mortacia: tall goddess with grey dragon wings. Wings on right coming out of back (good), sword and hand on left (good). Reduce the head by 20%. Move hands and weapon to left and higher like the ref. The weapon and hand were upside down: hand at bottom of arm, weapon facing up (hilt at hand, blade up). Make the face +1 pixel wider and +1 longer to see the face. It's ok to show Mortacia's thighs (shorten robe hem, extend thigh pixels). Use 20% smaller head size in design, more defined feminine hair, a cap that is just a single line (simple thin line on top of head, no complex crest), simple details overall. Long flowing hair, raised sword in dynamic pose (not horizontal sweeping across), powerful feminine pulpy curves (athletic + form via corset/flare, not ultra stick thin). ALWAYS skeletal_wings + human_hair (for cap + hair) + sword_broad, attack_slash_female pose for raised sword. Weapon MUST stay on the LEFT (front) side, wings on RIGHT; blade offsets must not cross body and cover wings. Slender tall but pulpy (some hip/chest form suggestion). Head size reduced 20% in design.
- LATEST REFINEMENT: Mortacia should be thinner and her legs more underneath her and holding the sword starting at her ribs with hands and the sword upwards on the left, and the wings on the right and her hair long and lets see skin color on her thighs like this [Image #1] (emulate this as close as possible). Design: even smaller torso_width/leg_thickness, leg attach higher under torso (more tuck), armBase/hand at torso rib height so grip starts at ribs and sword blade points straight up from there on left side, skin tone pixels on upper thighs (shorten torso hem more, draw skin rects above leg top). Long hair strands + single line cap. Emulate ref closely with simple rect details.
- EXACT REF [Image #2]: make Mortacia land inside a curated 6-variant family instead of one frozen frame. Variants 0-2 may stay in the renderer's hardcoded drawMortaciaExact fillRect language, but variants 3-5 should branch into the same prefab pipeline as other sprites while keeping her core identity. Mortacia ALWAYS has wings. Keep wings on the right/back with a clearer gap from her body, long hair, weapon on the left from rib height, but allow stronger reroll differences: dress silhouettes, corset silhouettes, sword/spear/mace variants, idle/striding/defensive feminine poses, different wing standoff, hair drop, and leg tuck. Output fixed parts/design numbers that align with the 24x24 ref grid. Palette can vary, and starter_variant/design may vary 0-5. Emulate the exact details in Image #2 for the exact variants, not a generic approximation.
- Suzerain: match the provided knight reference through the renderer's hardcoded drawSuzerainExact grid assembly and keep him visually locked to that iconic read. Distinctive helm, left/front upright weapon, right/back red cape, dark torso armor, light greaves, hands visible. Minor color/detail variation is acceptable, but do NOT invent alternate silhouettes, alternate weapons, or alternate poses for Suzerain. Prefer the exact gallant knight loadout and proportions.
Think about what these characters should look like given the aesthetic of the game (retro C64/Epyx Impossible Mission side-profile pixel art: bold readable pixels, strong silhouette, assembled connections, transparent, centered body column, 4fps anims, variety via pose/seed but iconic locked look for these two starters). Do the prefabs that way. Simple details.

OUTPUT ONLY raw valid JSON (double quotes, no trailing commas, no markdown fences, no explanations). Exactly this shape (use the catalog types + "pose" from the dozens listed + vary the numeric design params creatively for fresh looks on rerolls):

{
  "palette": { "primary": "#2a2a2a", "secondary": "#5a5a5a", "highlight": "#c8b48a", "shadow": "#1a1a1a", "skin": "#e8d0b0", "accent": "#707070" },
  "parts": {
    "head": "gallant_helm",
    "torso": "gallant_plate",
    "legs": "armored_greaves",
    "arm": "swinging_upper_lower",
    "weapon": "sword_broad",
    "accessory": "flowing_cape"
  },
  "pose": "attack_overhead_male",
  "design": {
    "head_size": 4,
    "head_width": 5,
    "crest_height": 3,
    "crest_spikes": 2,
    "torso_width": 5,
    "torso_height": 5,
    "robe_flare": 1,
    "fold_density": 2,
    "leg_thickness": 3,
    "leg_height": 11,
    "stride_amount": 1,
    "arm_thickness": 3,
    "arm_length": 5,
    "arm_swing": 1,
    "weapon_length": 9,
    "blade_size": 3,
    "cape_width": 3,
    "cape_flow": 3,
    "wing_bone_count": 0,
    "wing_length": 0
  },
  "notes": "short artistic note describing the creative choices"
}

PRE-FAB CATALOG TYPES (use these exact strings for parts.* to select the high-level style and features; the engine will interpret your design numbers within that style):

HEAD (always with a clear distinguishing feature ON TOP of the head oval - you control size/width/crest details via design):
- "skull_crest" : bony skull with horns/crest on top (necromancer, goddess, dark dramatic)
- "plumed_helmet" : knight helmet with plume or crest on top (cool tall flowing plume; saved as monster/knight NPC template from prior Suzerain)
- "gallant_helm" : gallant knight helm (fuller crested/ noble helm with side protrusions + comb + flowing plume, emulating classic gallant knight ref image for Suzerain fresh)
- "hooded_skull" : deep hood over skull-like face, bone motif
- "crowned" : small crown or circlet with points on top of head
- "elf_ears" : pointed ears + slender face (elf or fey)
- "human_hair" : feminine or flowing hair on top (female or goddess); for Mortacia use with simple single-line cap on top (thin rect detail)
- "normal_human" : plain short hair or bare head with brow line
- "wide_helm" : broader helmet or hat for heavier armored look
- "pointed_cowl" : tall pointed hood or wizard hat for mystical
- "beaked_mask" : skull with bird-like beak or mask for assassin vibe

TORSO / BODY (use Sex for silhouette: broader shoulders male, waist/hip curve female; you control width/height/flare/folds via design):
- "flowing_robe" : long loose robe with flare at bottom + fold lines (necromancer/goddess classic)
- "plate_armor" : segmented plate with trim and belt (knight/fighter; saved shapes for monster templates)
- "gallant_plate" : gallant/ornate full plate with extra straps, rivets and heroic segments (emulate ref image knight armor for Suzerain)
- "leather_tunic" : fitted leather or studded with belt
- "bone_corset" : tight bone-laced corset or ribcage motif over robe (goddess/necromancer)
- "dress_robe" : more waisted feminine flowing dress silhouette
- "tapered_robe" : slim at shoulders/waist, strong flare at hem for elegant silhouette
- "broad_tunic" : wider chest and shoulders, straight cut (masculine or armored look)
- "cinched_corset" : very narrow waist, pronounced hips/shoulders for dramatic female form
- "chain_shirt" : flexible chainmail look with slight bulk

LEGS (bottom-heavy for readability; slender unified - legs always drawn together as single centered sprite/column, no separate back leg, you control thickness/height via design; slender for female/Mortacia):
- "striding_boots" : unified slender leg column + boot, centered (no front/back split)
- "armored_greaves" : plate shin guards + boots (knight)
- "flowing_skirt" : robe hem continues into flowing skirt with more width at bottom (female/goddess)
- "clawed_hooves" : bestial or demonic feet (rare monster flavor)
- "long_striders" : elongated legs for tall elegant look, pronounced stride
- "stout_greaves" : thicker shorter legs for stocky/dwarven build
- "bowed_legs" : slightly curved legs for rugged or bestial feel
- "wide_pants" : loose baggy lower with more width for thief or casual

ARM (always two-segment upper+lower for swing/joint readability - you control thickness/length/swing via design):
- "swinging_upper_lower" : natural counter-pose swing (use with negative arm_swing when legs stride forward)

WEAPON (must emerge from the hand at end of lower arm, never floating - you control length and blade size/curve via design):
- "sword_broad" : knightly blade with crossguard (Mortacia primary - she uses a sword mostly; raised in dynamic pose)
- "scythe_long" : long pole + curved blade with hooks (rare for Mortacia now)
- "staff_crook" : crooked or runed staff, orb on top
- "dagger" : short blade (assassin/thief)
- "axe" : polearm with wide side blade
- "mace" : flanged head or orb on shaft
- "spear" : long shaft with point
- "wand" : short rod or scepter
- "bow" : curved bow shape (rare, still from hand)

ACCESSORY (flows behind on left side for depth - you control width/flow via design):
- "flowing_cape" : long cape or mantle with fold lines (goddess/necromancer/knight)
- "skeletal_wings" or "bone_wings" : dragon-style skeletal wings with clear visible bones (thick main arm bone + 3-5 long fanned finger bones with joints/knuckles, bony structure - MANDATORY for Mortacia, must read as distinct bones not thin lines). Grey dragon. Positioned to come out on the right side of the back for Mortacia (face left, wings right).
- "none" : no accessory

POSES (choose "pose" string from dozens below for base stance - this changes limb placement, body lean, head angle, weapon hold for huge variety. Male/female specific for sex differences. Renderer will adjust offsets, swings, leans based on chosen pose. Pick different one every reroll!):

Male poses:
- "idle_stand_male": upright relaxed, legs together, arm down
- "striding_walk_male": moderate Epyx stride, arm swing
- "run_dash_male": extreme stride, forward lean, arm back
- "attack_thrust_male": front leg forward, arm extended with weapon forward
- "attack_overhead_male": braced legs, arm raised high overhead
- "defend_shield_male": legs wide, arm forward with shield pose (if weapon allows)
- "kneel_ready_male": one knee down, upright torso, weapon ready
- "bow_shot_male": legs apart, arm drawn back as if archery

Female poses (thinner, more elegant/graceful/"beautiful" - narrower proportions, flowing lines, graceful curves):
- "idle_stand_female": elegant upright, slight hip curve, arm graceful down
- "striding_elegant_female": light stride, arm flowing, head high
- "run_graceful_female": dynamic but feminine stride, arm counter
- "cast_spell_female": one leg advanced, arm raised elegantly casting
- "attack_slash_female": light step, arm swinging blade with poise
- "defend_dodge_female": weight on back leg, arm raised defensively, lean
- "kneel_graceful_female": kneeling with back straight, head tilted beautifully
- "dance_pose_female": balanced, one leg lifted slightly, arms expressive

Add more as needed: "jump_leap", "turn_pivot", "taunt_flex_male", "curtsey_female", "climb_step", etc. Sex changes prefabs used (female thinner/more beautiful flowing vs male sturdy).

DESIGN PARAMETERS (these are your creative drawing controls - integers in the ranges below. Vary them significantly for rerolls to get fresh artistic interpretations. The engine clamps and uses them to modulate rect sizes, offsets, densities, number of elements, etc. for variety while guaranteeing a readable humanoid):

- head_size: 3-5 (height of head oval)
- head_width: 4-6 
- crest_height: 1-3 (how tall the top feature stands)
- crest_spikes: 1-4 (number/detail of horns/crests/spikes)
- torso_width: 4-7
- torso_height: 4-6 (slightly smaller/shorter per preferred proportions for better humanoid read)
- robe_flare: 1-3 (extra width at bottom for flowing robes)
- fold_density: 1-4 (how many pleat/fold lines and dither clusters)
- leg_thickness: 2-4 
- leg_height: 10-13 (longer legs per preferred proportions; legs should dominate lower half)
- stride_amount: 1-3 (how far front leg forward / back leg back for Epyx stride)
- arm_thickness: 2-4
- arm_length: 4-6
- arm_swing: -3 to +2 (negative = arm back for counter-pose)
- weapon_length: 8-13
- blade_size: 2-5 (how big/prominent the scythe blade or sword crossguard is)
- cape_width: 2-4
- cape_flow: 1-3 (how much the cape flares or has extra fold lines)
- wing_bone_count: 3-5 (number of long finger bones visible in skeletal/dragon wings for Mortacia)
- wing_length: 1-2 (how extended the wing bones fan, for span)

RULES:
- Mortacia (tall goddess with grey dragon wings): ALWAYS choose head:"human_hair" (reduce head by 20% +1 wider/longer for visible face + more defined feminine hair + simple single-line cap as thin rect on top, NO skull_crest), accessory:"skeletal_wings" (or bone_wings), and ALWAYS keep wings visible. Use torso from "cinched_corset" / "bone_corset" / "dress_robe" / "tapered_robe", legs from "long_striders" / "flowing_skirt" / "striding_boots", and weapon from "sword_broad" primarily but also "spear" or "mace" for some starter variants while keeping the core design. Use design for tall (leg_height:12-13), pulpy slender body (torso_width/leg_thickness ~2-3 for thinner, some form not ultra-thin), head_size/head_width reduced 20% +1 (smaller but visible face), wing_bone_count:4-5, wing_length:2. Give longer more defined feminine hair. Poses can include "attack_slash_female", "idle_stand_female", "striding_elegant_female", or "defend_dodge_female", but weapon grip/hand MUST still start at ribs and weapon must stay on the LEFT while wings stay on the RIGHT with a slightly clearer gap from her back. Grey dragon bones should be thick + fanned + large span for pulpy wings.
- LATEST: thinner (aggressive torsoW/legW reduce), legs more underneath her (tighter legY tuck under hem, use high leg attach), skin color on thighs (visible skin tone rects above leg top under shortened hem), sword starting at ribs (hand/grip at rib height on left, blade up), wings right, long hair. Emulate [Image #1] ref as close as possible with the simple rects. Use design.arm_swing negative + pose to achieve rib hold.
- Suzerain (gallant knight with helm, cape and armor per ref image [Image #1]): produce the EXACT layout via the renderer's drawSuzerainExact read whenever possible (distinctive light helm w/ dark cross/visor, skin hands at each side with left gripping upright sword, red cape right/back, dark armor w/ belt, light greaves w/ dark bands, dark feet). Keep him on head:"gallant_helm", torso:"gallant_plate", legs:"armored_greaves", accessory:"flowing_cape", weapon:"sword_broad". Minor design-number nudges and color variation are fine, but do not broaden him into other knight families.
- For Mortacia etc.: prefer human_hair (bigger head, feminine flowing hair + simple single line cap), flowing_robe or bone_corset, single slender legs together (no separate back leg, just main centered leg column, use 'striding_boots' but slender unified), sword_broad as main (raised), skeletal_wings (bone_wings with clear dragon bones: main arm + fanned fingers). Use darker palette. Give defined feminine hair (longer flowing + more strands per ref), thinner arms, slender overall but pulpy via corset. Wings on back/right, weapon left, no overlap. Mortacia specifically: bigger head, more defined feminine hair, cap as single line, tall (long legH), more slender body (thinner), longer hair, grey dragon wings on the right side coming out of the back. Legs more underneath, skin thighs visible, sword hand starts at ribs with blade up on left (emulate ref as close as possible). Suzerain: gallant_helm + gallant_plate + armored_greaves + flowing_cape + sword_broad for fresh gallant knight (per image). plumed_helmet/plate_armor etc saved for monsters.
- Vary the design numbers on every reroll for different feels (taller crest, wider robe, stronger stride, longer blade, more folds, etc.) while keeping it recognizable.
- Always produce clear humanoid silhouette at tiny size: head clearly on top with feature + defined hair (face +1 wider +1 longer to see face), neck join, solid slender torso (shortened hem for mort to show thighs), single slender legs together (unified centered column, ok show thighs), two arms/hands on each side (hand at bottom of arm, one with sword raised facing up, main with sword_broad), skeletal wings on back for Mortacia with visible dragon wing bones (main + fanned fingers) positioned on the right side coming out of the back, weapon from hand position (on left, blade not crossing right to wings; wy=handY-len so extends up from hand at bottom). No separate back leg. Mortacia: head reduced by 20% +1 face + more defined feminine hair + single line cap (simple thin rect on top) + longer hair + pulpy slender body (thinner) + tall + raised sword starting at ribs (hand/grip at rib height, blade up on left), legs more underneath her, skin color on thighs visible, wings right (per latest ref [Image #1], emulate as close as possible, think simple details). Suzerain: EXACT pixel grid match to ref image [Image #1] via drawSuzerainExact (distinctive light helm w/ dark cross detail, hands each side, red cape right/back, upright dark sword left, armored look). Fixed layout, color var only. Emulate image exactly (gallant knight). Old shapes for monsters.
- CENTERING EVERY HORIZONTAL LINE OF PIXELS: the renderer will force master vertical plumb line from head center. Every horizontal mass/band/hem/fold/crest/leg segment must read as centered on that line (legs directly under head mid even with stride lean). Provide design numbers (stride, legH, torsoW etc) that reinforce perfect stack alignment so the figure is instantly recognizable instead of disassembled.
- Preferred proportions (for good read): head centered over torso, slightly smaller/shorter torso, longer legs, feet centered under body. Head and feet should feel balanced and centered in the overall figure. Legs MUST be centered directly under the head/torso center.
- Use Sex/Race/Class to inspire choices: female = thinner more beautiful elegant flowing prefabs (narrower torso/legs/arms, graceful pose, hair/curves), male = sturdier. Sex changes the prefabs and drawing scales used.
- WEAPON VARIETY IS MANDATORY on every generation/reroll for generic characters: choose a DIFFERENT weapon each time from the full list. For Mortacia specifically prefer sword_broad most often, but allow some starter-family variants to use spear or mace while preserving her core winged goddess silhouette. Use widely varying weapon_length + blade_size + pose hold so the weapon silhouette itself changes the whole figure look.
- For rerolls and variety: pick different catalog types AND different "pose" from the dozens listed when possible for generic characters. Mortacia may vary within her curated starter family. Suzerain should stay visually locked to his exact knight identity and should not broaden into alternate poses or weapon silhouettes.

Respond ONLY with the raw JSON object. No grid, no ascii, no freeform procedure.
`;

    // Tell retort which model to use for this focused artistic task (cheap + creative enough)
    $.model = "gpt-4o-mini";
    $.temperature = 0.85;

    await $.system`You are a focused pixel-art director. Output ONLY raw valid JSON. Never use markdown code fences. Never use single quotes for keys. Never add explanations.`;

    // Send the request as the user message
    await $.user`${prompt}`;

    // CRITICAL FIX: We must solicit an *assistant* generation to actually invoke the LLM API and get a reply.
    // Awaiting $.user only "sends" our prompt (the log you see) and returns the user message itself.
    // Using $.assistant.generation() is what triggers the real API call and populates the reply.
    const spriteSpec = await require('./characterSpriteContract').generate($);
    console.log('[SpriteArtist] Received structured sprite specification from LLM.');
    return spriteSpec;
  }));
}

/**
 * Extracts and repairs JSON from LLM responses.
 * LLMs frequently return markdown fences, single-quoted keys, trailing commas, or extra text.
 */
function extractAndParseJson(text) {
  if (!text || typeof text !== 'string') {
    throw new Error('No text to parse as JSON');
  }

  let candidate = text.trim();

  // 1. Strip markdown code fences (```json ... ``` or ``` ... ```)
  candidate = candidate
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  // 2. Try to grab the outermost {...} block (greedy but safe after fence stripping)
  const jsonMatch = candidate.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    candidate = jsonMatch[0];
  }

  // 3. Repair common LLM JSON crimes
  let repaired = candidate;

  // Replace single-quoted keys with double-quoted keys: 'foo':  -> "foo":
  repaired = repaired.replace(/'([^']+?)'\s*:/g, '"$1":');

  // Replace single-quoted string values (conservative): : 'bar'  -> : "bar"
  repaired = repaired.replace(/:\s*'([^']*?)'/g, ': "$1"');

  // Remove trailing commas before } or ]
  repaired = repaired.replace(/,\s*([}\]])/g, '$1');

  // Remove any accidental // or /* */ comments inside the JSON block
  repaired = repaired.replace(/\/\/.*$/gm, '');
  repaired = repaired.replace(/\/\*[\s\S]*?\*\//g, '');

  // Final trim
  repaired = repaired.trim();

  // 4. Try parsing (original, then repaired)
  try {
    return JSON.parse(candidate);
  } catch (e1) {
    try {
      return JSON.parse(repaired);
    } catch (e2) {
      console.warn('[SpriteSpec] JSON repair failed. Raw snippet:', candidate.slice(0, 300));
      throw new Error(`Failed to parse LLM JSON after repairs: ${e2.message}`);
    }
  }
}

async function runNpcAutonomyTick(isCurrent = () => true) {
  const runId = sharedState.getDungeonRunId(), coords = sharedState.getLastCoords();
  const restoreRevision = sharedState.getRestoreRevision?.(), floorEpoch = sharedState.getCityFloorEpoch?.();
  const geoKey = `${coords.x},${coords.y},${coords.z}`;
  if (sharedState.getGamePaused()) return { dialogue: [], summary: '' };
  const dungeon = sharedState.getRoomDungeonForSimulation(coords);
  if (!dungeon) return { dialogue: [], summary: '' };
  const population = populationService.get(geoKey, undefined, dungeon);
  const consoleAtStart = sharedState.getUpdatedGameConsole();
  const live = sanitizeLiveWorldStateForPrompt(sharedState.getLiveWorldState());
  if (!dungeon || !live?.player || Inhabitants.roomKey(live.roomKey) !== geoKey) return { dialogue: [], summary: '' };
  const refreshAtStart = population.lastDialogueRefreshAt || 0;
  const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
  Inhabitants.attach(roster,population);
  const context = describeCharacters(roster.filter(a=>a.type==='npc'||population.actors[a.name]?.status==='present'),population);
  if (!context.length) return { dialogue: [], summary: '' };
  const nearby = Inhabitants.perceive(dungeon,roster,population).conversational.filter(a => Inhabitants.hasEncountered(a, population)).map(a=>a.name);
  const needsDialogueSeed = Inhabitants.dialogueRefreshDelay(population, roster.filter(actor => nearby.includes(actor.name))) === 0;
  if (Date.now()-refreshAtStart < Inhabitants.DIALOGUE_REFRESH_MS &&
      !((population.dialogueResumePending || !refreshAtStart || Date.now()-refreshAtStart >= 15000) && needsDialogueSeed))
    return {dialogue:[],summary:'',cached:true};
  const recollections = DialogueMemory.memoryContext(sharedState,[...nearby,...context.map(a=>a.name)],population,2400);
  const personalMemories = typeof CampaignMemory !== 'undefined' ? CampaignMemory.dialogueContext(sharedState, context,
    `${live.currentConversation || ''} ${sharedState.getCurrentQuest() || ''}`) : [];
  const journey = typeof JourneyMemory !== 'undefined' ? JourneyMemory.progressSynopsis(sharedState) : population.journey;
  const activeTask = sharedState.getActiveTask?.();
  const ambientContext = {
    history: sharedState.getPersonalNarrative?.() || '',
    console: Inhabitants.perceivedConsole(consoleAtStart, nearby).replace(/^Puzzle Solution:[^\r\n]*(?:\r?\n|$)/gm, ''),
    task: activeTask ? { type: activeTask.type, description: activeTask.desc, status: activeTask.status } : null
  };
  let parsed;
  try {
    parsed = await run(retort(agent=>generateCharacterDialogue(agent,{characters:context,recollections,
      personalMemories,
      factionMemory: typeof FactionMemory !== 'undefined' && sharedState.getRoomNameDatabase ? FactionMemory.describe(JSON.parse(sharedState.getRoomNameDatabase()||'{}')) : '',
      roomDescription:consoleAtStart.match(/^Room Description:\s*(.*)$/m)?.[1],quest:sharedState.getCurrentQuest(),
      journey,
      conversation:live.currentConversation, ambientContext})));
  } catch (error) { console.warn('[RoomAutonomy]', error.message); return { dialogue: [], summary: '' }; }
  const current = sharedState.getLastCoords();
  if (!isCurrent() || sharedState.getGamePaused() || sharedState.getDungeonRunId() !== runId || `${current.x},${current.y},${current.z}` !== geoKey ||
      restoreRevision !== sharedState.getRestoreRevision?.() || floorEpoch !== sharedState.getCityFloorEpoch?.() ||
      (sharedState.getRoomPopulation && sharedState.getRoomPopulation(geoKey) !== population) ||
      sharedState.getUpdatedGameConsole() !== consoleAtStart || (population.lastDialogueRefreshAt || 0)!==refreshAtStart) return { dialogue: [], summary: '' };
  const currentRoster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
  const count = Inhabitants.applyReplies(population,parsed.replies,currentRoster,{exchanges:parsed.exchanges});
  if (!count) return {dialogue:[],summary:''};
  delete population.dialogueResumePending;
  populationService.save(population);
  console.info('[DialogueGrounding]',JSON.stringify({geoKey,mode:'five-minute-cache',journey:!!journey,
    characters:personalMemories.map(row=>({name:row.name,partyMember:row.partyMember,heard:row.heardCurrentConversation,
      evidenceIds:row.memories.map(item=>item.id)}))}));
  console.info('[DialogueRefresh]',JSON.stringify({geoKey,runId,characters:count,mode:'five-minute-cache',
    queuedLines:Object.values({...population.actors,...population.companions}).reduce((sum,actor)=>sum+(actor.dialogue?.length || 0),0),
    exchanges:population.dialogueQueue?.length || 0}));
  return {dialogue:[],summary:'',population,refreshed:true,ts:Date.now()};
}

async function runLegacyNpcAutonomyTick() {
  const updatedGameConsole = sharedState.getUpdatedGameConsole() || '';
  const fullConsoleReference = getFullNpcAutonomyConsoleReference(updatedGameConsole);
  const liveWorldState = sanitizeLiveWorldStateForPrompt(sharedState.getLiveWorldState());
  const partyActors = Array.isArray(liveWorldState && liveWorldState.characters)
    ? liveWorldState.characters.filter(entry => entry && entry.type === 'npc')
    : [];

  if (!liveWorldState || !partyActors.length) {
    return { summary: '', dialogue: [], routines: [] };
  }

  const recentFeed = (sharedState.getNpcAutonomyFeed ? sharedState.getNpcAutonomyFeed() : [])
    .slice(-4)
    .map(entry => `${entry.summary || ''} ${(entry.dialogue || []).map(line => `${line.speaker || 'NPC'}: ${line.line || ''}`).join(' ')}`.trim())
    .filter(Boolean)
    .join('\n');

  const consoleExcerpt = buildNpcAutonomyConsoleExcerpt(updatedGameConsole);

  let parsed = null;
  try {
    parsed = await run(retort(async ($) => {
      $.model = "gpt-4.1-mini";
      $.temperature = 0.55;

      await $.system`You are the dungeon simulator and background narrator for a fantasy dungeon crawler (Grave Master aide). Return ONLY raw valid JSON. No markdown, no prose outside JSON, no code fences.`;
      await $.user`Generate short, integrated reports on things going on in the broader dungeon/temple/wasteland right now. Use the conversation history (in live state), current room, game console, and recent feed as authoritative guide. Scope includes environmental phenomena (sounds, lights, shifts, weather in room or distant), activities of any creatures (party NPCs, monsters, other denizens), and character dialogue. Keep very short and vivid. Still provide movement routines ONLY for the listed party NPCs (to drive client map locomotion algorithmically).`;
      await $.user`You have access to the authoritative server game console as reference material. Treat it as canonical state. You may request constrained mutations for party or room state.`;
      await $.user`Allowed routine names (only for party NPCs): lane_search, explore_left, explore_right, pair_up, check_in, scout_far, scout_forward, rear_guard, flank_left, flank_right, anchor_wide, anchor_close, sweep, loiter_far. Choose only from this list.`;
      await $.user`Cadence rules: this is a continuous autonomous background tick (every ~45s), not main narrative. Produce 1-3 short report sentences + 0-4 dialogue lines total. Draw from full history for continuity and integration into ongoing story.`;
      await $.user`Current room/game excerpt:\n${consoleExcerpt || 'None available.'}`;
      await $.user`Authoritative server game console reference:\n${fullConsoleReference || 'None available.'}`;
      await $.user`Live client world state JSON (includes currentConversation history excerpt):\n${JSON.stringify(liveWorldState)}`;
      if (recentFeed) {
        await $.user`Recent autonomous feed excerpt (keep continuity but avoid repetition):\n${recentFeed}`;
      }
      await $.user`Return JSON with this exact shape:
{
  "summary": "1-3 short sentences for the log: brief report on dungeon events now (env changes, creature activities, integrated with story/history)",
  "dialogue": [{"speaker":"Exact Name (party NPC, monster, or other)","line":"Short in-character line or environmental sound/echo"}],
  "routines": [{"name":"Exact Party NPC Name only","routine":"One allowed routine","durationSec":12,"target":"Optional exact party member name","reason":"Very short reason"}],
  "consoleMutations": [{"op":"set_monsters_state|set_current_quest_note|set_party_activity|set_party_dialogue","value":"short text"}]
}
Rules:
- Summary and dialogue must feel like natural short "meanwhile in the dungeon" reports, grounded in conversation history + current state + surroundings. Include environmental info (e.g. "distant howls echo", "torches flicker as shadows lengthen").
- Dialogue can come from party, monsters, or implied others, but short.
- Only output routines for the actual party NPCs in live state (to keep their map movement going); do not invent new.
- Do not move the player or invent major events.
- Prefer 0-4 dialogue lines, 2-5 routines max if party present.
- durationSec 10-15.
- summary and lines concise, log-friendly, story-integrated.
- Use consoleMutations sparingly.`;

      const reply = await $.assistant.generation({ maxTokens: 450 });
      return extractAndParseJson((reply && reply.content) ? reply.content : '');
    }));
  } catch (err) {
    console.warn('[NPC Autonomy] Tick generation failed:', err && err.message);
    parsed = null;
  }

  const summary = parsed && typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const dialogue = Array.isArray(parsed && parsed.dialogue)
    ? parsed.dialogue
        .filter(item => item && item.speaker && item.line)
        .slice(0, 6)
        .map(item => ({ speaker: String(item.speaker), line: String(item.line) }))
    : [];
  const routines = Array.isArray(parsed && parsed.routines)
    ? parsed.routines
        .filter(item => item && item.name && item.routine)
        .slice(0, 6)
        .map(item => ({
          name: String(item.name),
          routine: String(item.routine),
          durationSec: Math.max(8, Math.min(18, parseInt(item.durationSec, 10) || 12)),
          target: item.target ? String(item.target) : '',
          reason: item.reason ? String(item.reason) : ''
        }))
    : [];
  const consoleMutations = Array.isArray(parsed && parsed.consoleMutations)
    ? parsed.consoleMutations
        .filter(item => item && item.op && item.value)
        .slice(0, 6)
        .map(item => ({ op: String(item.op), value: String(item.value) }))
    : [];

  const mutatedConsole = applyNpcAutonomyConsoleMutations(updatedGameConsole, {
    summary,
    dialogue,
    consoleMutations
  });
  if (mutatedConsole && mutatedConsole !== updatedGameConsole) {
    sharedState.setUpdatedGameConsole(mutatedConsole);
  }

  const result = { summary, dialogue, routines, consoleMutations, ts: Date.now() };
  if ((summary || dialogue.length || routines.length) && sharedState.appendNpcAutonomyFeed) {
    sharedState.appendNpcAutonomyFeed(result);
  }
  return result;
}

// Helper that the server can call from /beginCharacterGeneration
async function generateFullCharacterWithRetortSprite(baseCharacter) {
  const { generateCharacterSprite } = require('../assets/renderCharacterSprite.js');

  let spriteSpec;
  try {
    spriteSpec = await generateCharacterSpriteSpecWithRetort(baseCharacter);
  } catch (e) {
    console.error('[CharacterGen] Retort spriteSpec generation failed:', e.message);
    throw e;
  }

  const dataUrl = generateCharacterSprite(baseCharacter, spriteSpec);

  return {
    ...baseCharacter,
    sprite: {
      dataUrl,
      spec: spriteSpec,
      generated: true,
      saved: false
    }
  };
}

async function generatePartyCharacterProfiles(characters, runId) {
  const { generateProfiles } = require('./characterProfiles');
  return await run(retort($ => generateProfiles($, characters, runId)));
}

// Export everything the rest of the app needs
module.exports = {
  finalizeRoomDungeon,
  resolveRoomHazard,
  retortWithUserInput,
  runNpcAutonomyTick,
  generateCharacterSpriteSpecWithRetort,
  generateFullCharacterWithRetortSprite,
  generatePartyCharacterProfiles
};
