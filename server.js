const processOwner = require('./gameProcessOwner').install();
const serverLog = require('./serverLogger').installServerLogger();
console.info('[GameProcesses]', JSON.stringify(processOwner));
// world1 expansion (each feature behind its own flag; see retort/worldFlags.js).
const Surprise = require('./retort/surprise');
const WorldFlags = require('./retort/worldFlags');

const express = require('express');
const { createGameJsonParser, gameJsonErrorHandler, createRoomDatabaseReceiver } = require('./gameStateTransport');
const cors = require('cors');
const desktopToken = process.connected && process.env.HOLODEK_DESKTOP_TOKEN;
if (desktopToken && !process.env.OPENAI_API_KEY) {
  require('./retort/gameModels'); // Load an installed user's key before constructing legacy clients.
  if (!process.env.OPENAI_API_KEY) {
    process.env.OPENAI_API_KEY = 'sk-none-desktop-launch';
    process.env.HOLODEK_OPENAI_KEY_PLACEHOLDER = '1';
  }
}
const { retortWithUserInput, runNpcAutonomyTick, generatePartyCharacterProfiles } = require('./retort/retortWithUserInput.js');
const sharedState = require('./sharedState');
const Inhabitants = require('./assets/dungeonInhabitants');
const PhysicalPuzzles = require('./assets/physicalPuzzles');
const QuestScenes = require('./retort/questScenes');
const Economy = require('./retort/economy');
const AdventureJournal = require('./retort/adventureJournal');
const SpellSystem = require('./retort/spellSystem');
const ClassMagic = require('./retort/classMagic');
const CombatLife = require('./retort/combatLife');
const PartySpellbook = require('./retort/partySpellbook');
const GameLogContent = require('./assets/gameLogContent');
const CampaignMemory = require('./retort/campaignMemory');
const DialogueTurns = require('./retort/dialogueTurns');
const { createPopulationService } = require('./retort/roomPopulation');
const { narrateEncounter } = require('./retort/encounterNarration');
const RandomEncounters = require('./retort/randomEncounters');
const populationService = createPopulationService(sharedState);
DialogueTurns.install(sharedState, Inhabitants);
const fs = require('fs');
const path = require('path');
const LiveRoomMusic = require('./retort/liveRoomMusic');
const MusicSlots = require('./retort/musicSlots');
const SidVoice = require('./retort/sidVoice'); // 64-SID speech (Piper analysis -> SID vocoder), pre-synthesized at dialogue creation
const characterTraits = require('./retort/characterTraitSpec');
const { summarizeDungeon } = require('./dungeonDiagnostics');
const { actionDice } = require('./retort/actionDice');
const { finalizeRoomDungeon, resolveRoomHazard } = require('./retort/retortWithUserInput');
const RoomHazards = require('./retort/roomHazards');
const SecretDoors = require('./retort/secretDoors');
const { buildEnvironmentLab, descriptions: environmentLabKinds } = require('./retort/environmentLab');
const { buildInitialWorldConsole, buildInitialGameConsole } = require('./retort/initialGameState');
const app = express();
const port = desktopToken ? Number(process.env.HOLODEK_DESKTOP_PORT) :
  Number(process.env.HOLODEK_PORT || process.env.PORT) || 3000; // world1: test copies may run beside the live server
const host = desktopToken ? '127.0.0.1' : undefined;
const roomDatabaseReceiver = createRoomDatabaseReceiver();

// Middleware
if (desktopToken) {
  app.use((req, res, next) => {
    if (req.get('X-Holodek-Desktop') !== desktopToken) return res.sendStatus(403);
    next();
  });
}
app.use(createGameJsonParser());
if (!desktopToken) app.use(cors());
app.use((req,res,next)=>{
  const token=require('./retort/hostLocalFloors').token(sharedState);
  res.set('X-Holodek-Floor',token);
  const guarded=/^\/(?:processInput7|room-population\/|city\/|economy\/action|recruit\/|quest-scenes?\/|spell|combat|exits\/traversed|quest\/objective)/.test(req.path);
  if(req.method==='POST'&&guarded&&(sharedState.getActiveCityFloor()||req.get('X-Holodek-Floor'))&&req.get('X-Holodek-Floor')!==token)
    return res.status(409).json({error:'This request belongs to a previous building floor. Refresh the game window.'});
  next();
});
require('./retort/roomIllustration').install(app, sharedState);
require('./retort/commandAssist').install(app);
require('./retort/partyRecruitInvite').install(app, sharedState, { populationService, busy: () => inputTaskInFlight });
require('./retort/gameModels').install(app);
require('./retort/websiteAi').install(app, { onChange: () => require('./retort/gameModels').invalidate() });
require('./retort/roomPrefetchRoutes').install(app, sharedState, { isBusy: () => inputTaskInFlight });
SidVoice.install(app, express); // /voice/profiles, /voice/line.wav, /voice/status
require('./retort/audioPalette').install(app, sharedState); // same-score SID variants; effects rendered off-thread
require('./retort/sidArchive').install(app, express);
require('./retort/musicArchiveStereo').install(app, express, sharedState); // Audio Settings stereo: archive list + 10-minute level songs
require('./retort/launchTheme').install(app);
// Stock / Enhanced SID switch (â™« panel): one global clock mode for voices, music renders and the effects set (retort/sidMode.js)
const SidMode = require('./retort/sidMode');
app.get('/sid-mode', (req, res) => res.json({ mode: SidMode.get() }));
app.get('/world1-flags', (req, res) => res.json({ ...WorldFlags.snapshot(), ...(require('./retort/devSandbox').enabled(port) ? { DEV_SANDBOX: true } : {}), ...(require('./retort/campaignBuilderRoutes').enabled(port) ? { CAMPAIGN_BUILDER: true } : { CAMPAIGN_BUILDER: false }), GM_NAME: (() => { try { return require('./retort/settingLayer').gmName(); } catch { return 'Grave Master'; } })(),
  HOMEBREW_ACTIVE: (() => { try { return WorldFlags.on('HOMEBREW') && !!require('./retort/settingLayer').current(); } catch { return false; } })(),
  RESOURCE_NAME: (() => { try { const b = require('./retort/settingLayer').current(); return b ? (b.resourceName || 'Luck') : 'Magic'; } catch { return 'Magic'; } })(),
  CURRENCY: require('./assets/currencyLanguage').forWorld(require('./retort/settingLayer').current()) }));
// world1 RANGED_COMBAT: ammo readouts for the party's equipped ranged weapons (separate from the Magic/Tech/Luck stat).
app.get('/ranged/readouts', (req, res) => { try { if (!WorldFlags.on('RANGED_COMBAT')) return res.json({ rows: [] }); const sharedState = require('./sharedState'), Spells = require('./retort/spellSystem');
  const actors = Spells.allActors(sharedState.getUpdatedGameConsole() || '').filter(a => a.type !== 'monster').map(a => ({ name: a.name, equipped: require('./assets/dungeonInhabitants').parseEquipment(a.lines?.[9] || '') || {} }));
  res.json({ rows: require('./retort/rangedCombat').readouts(sharedState, actors) }); } catch (e) { res.json({ rows: [], error: e.message }); } });
// Playtest-only live room editor (HOLODEK_DEV_SANDBOX=1 on a test port; never on 3000).
require('./retort/devSandbox').install(app, express, port);
// Campaign Builder (CAMPAIGN_BUILDER flag, test servers only; never on 3000).
require('./retort/campaignBuilderRoutes').install(app, express, port, sharedState, { broadcast, busy: () => typeof inputTaskInFlight !== 'undefined' && inputTaskInFlight });
// world1 FOOT_EXITS / QUEST_LOCAL: exits walked on foot and local quest spots reached are saved in the room database.
const World1Db = { read: () => JSON.parse(sharedState.getRoomNameDatabase() || '{}'), write: db => { const text = JSON.stringify(db); sharedState.setRoomNameDatabase(text); return text; } };
app.post('/exits/traversed', express.json({ limit: '2kb' }), (req, res) => {
  const { geoKey, direction } = req.body || {};
  if (!WorldFlags.on('FOOT_EXITS') || typeof geoKey !== 'string' || typeof direction !== 'string') return res.status(400).json({ error: 'Bad exit.' });
  const db = World1Db.read(), room = db[geoKey];
  if (!room?.exits || !Object.hasOwn(room.exits, direction)) return res.status(404).json({ error: 'No such exit.' });
  const back = require('./assets/questMap').markTraversed(db, geoKey, direction); // also the return exit of the next room
  res.json({ ok: true, footExits: room.footExits, returnExit: back, roomNameDatabaseString: World1Db.write(db) });
});
app.post('/quest/objective', express.json({ limit: '2kb' }), (req, res) => {
  const { geoKey, missionId } = req.body || {};
  const db = World1Db.read(), objective = require('./retort/roomCast').reachObjective(db, geoKey, missionId);
  if (!objective) return res.status(409).json({ error: 'Nothing to do here yet.' });
  res.json({ ok: true, objective, roomNameDatabaseString: World1Db.write(db) });
});

app.post('/sid-mode', express.json({ limit: '1kb' }), (req, res) => {
  const want = SidMode.norm(req.body && req.body.mode); if (!want) return res.status(400).json({ error: 'mode must be 1x, 2x or 4x' });
  res.json({ mode: SidMode.set(want), music: 'next room song renders in this mode' });
});
app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.use('/node_modules', express.static(path.join(__dirname, 'node_modules')));
app.use('/sid', express.static(path.join(__dirname, 'sid'), {
  etag: false,
  lastModified: false,
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

// SSE broadcaster
const clients = [];

app.get('/combat-updates2', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // Send initial connection confirmation
    res.write(`data: connected at ${new Date().toISOString()}\n\n`);

    // Heartbeat every 15 seconds to keep the stream alive
    const keepAlive = setInterval(() => {
        res.write(`data: ping ${Date.now()}\n\n`);
    }, 15000);

    const client = {
        res,
        send: (data) => {
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        }
    };
    clients.push(client);
    client.send({ type: 'dungeonRun', runId: sharedState.getDungeonRunId(),floorToken:require('./retort/hostLocalFloors').token(sharedState),floorContext:sharedState.getActiveCityFloor() });
    client.send({ type: 'campaign_memory', runId: sharedState.getDungeonRunId(), records: CampaignMemory.exportRecords(sharedState).slice(-128) });
    client.send(actionDice.snapshot());
    client.send({ type: 'game_pause', paused: sharedState.getGamePaused(), runId: sharedState.getDungeonRunId() });
    client.send({ type: 'life_status', ...CombatLife.status(sharedState) });
    const coords = sharedState.getLastCoords();
    const population = coords && sharedState.getRoomPopulation(`${coords.x},${coords.y},${coords.z}`);
    if (population) client.send({ type: 'room_population', population, runId: sharedState.getDungeonRunId() });
    if (actionDice.active?.kind === 'combat') client.send({ type: 'combat_health',
      actionId: actionDice.active.id, revision: actionDice.active.healthRevision || 0,
      geoKey: actionDice.active.geoKey, runId: sharedState.getDungeonRunId(),
      updatedGameConsole: sharedState.getUpdatedGameConsole(),
      combatCharactersString: sharedState.getCombatCharactersString(), population,
      sceneObjects: sharedState.getRoomDungeonForSimulation(coords)?.sceneObjects });

    req.on('close', () => {
        clearInterval(keepAlive);
        const index = clients.indexOf(client);
        if (index !== -1) clients.splice(index, 1);
    });
});

// Function to broadcast to all connected clients
function broadcast(data) {
    if(data&&typeof data==='object')data={...data,floorToken:require('./retort/hostLocalFloors').token(sharedState),floorContext:sharedState.getActiveCityFloor()};
    if (data && data.type === 'character_dialogue') SidVoice.prefetch(data.dialogue);
    if (data.type === 'dungeonLoaded' && data.dungeon) {
        console.info('[DungeonDelivered]', JSON.stringify(summarizeDungeon(data.dungeon)));
    }
    clients.forEach(client => client.send(data));
    try { QuestScenes.onDialogue(sharedState,data,broadcast); }
    catch(error) { console.warn('[QuestNotice]',error.message); }
}
sharedState.emitter.on('combat_life', status => broadcast({ type: 'life_status', ...status }));
sharedState.emitter.on('level_advancement', row => broadcast({ type: 'action_notice', kind: 'level-up',
  id: `${row.runId}:level:${row.name}:${row.level}`, runId: row.runId, geoKey: row.geoKey,
  title: `${row.name} reaches level ${row.level}`, message: `${row.name} advanced from level ${row.from} to ${row.level}. Maximum HP +${row.hpGain}.` }));
sharedState.emitter.on('combat_life_action', notice => {
  console.info('[CombatLifeAction]', JSON.stringify(notice));
  const safe = notice.message.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  broadcast({ type: 'combat_log', log: safe });
  require('./assets/actionFeedback').publish(broadcast, sharedState, notice);
});
sharedState.emitter.on('game_action_notice', notice => {
  if (typeof notice?.message !== 'string' || typeof notice.title !== 'string') return;
  console.info('[GameActionNotice]', JSON.stringify(notice));
  const safe = notice.message.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  broadcast({ type: 'combat_log', log: safe });
  require('./assets/actionFeedback').publish(broadcast, sharedState, notice);
});
require('./retort/campaignPlanningLog').watch(sharedState);

app.post('/debug/dungeon-rendering', (req, res) => {
    const report = req.body;
    if (!report || typeof report.geoKey !== 'string' || !/^-?\d+,-?\d+,-?\d+$/.test(report.geoKey) ||
        !Array.isArray(report.samples) || report.samples.length > 100 ||
        report.samples.some(sample => !sample || typeof sample.key !== 'string') ||
        (report.combatMap?.samples && (!Array.isArray(report.combatMap.samples) ||
            report.combatMap.samples.length > 100 || report.combatMap.samples.some(sample => !sample || typeof sample.key !== 'string')))) {
        return res.status(400).json({ error: 'Invalid dungeon diagnostic report' });
    }
    const [x, y, z] = report.geoKey.split(',').map(Number);
    const dungeon = sharedState.getRoomDungeon({ x, y, z });
    const mismatches = [];
    for (const sample of report.samples) {
        const cell = dungeon?.cells?.[sample.key];
        const source = sample.source;
        if (!source || !cell || source.tile !== cell.tile ||
            source.floor !== (Number.isFinite(cell.floorHeight) ? cell.floorHeight : 0) ||
            source.ceil !== (Number.isFinite(cell.ceilHeight) ? cell.ceilHeight : (cell.floorHeight || 0) + 2)) {
            mismatches.push({ key: sample.key, browser: source, server: cell || null });
        }
    }
    const comparison = {
        serverPid: process.pid,
        serverDungeonPresent: !!dungeon,
        serverGeometryStamp: dungeon?._geometryStamp || null,
        matchingGeometryStamp: !!dungeon && dungeon._geometryStamp === report.geometryStamp,
        serverToBrowserMismatches: mismatches
    };
    comparison.serverToCombatMapMismatches = (report.combatMap?.samples || []).filter(sample => {
        const cell = dungeon?.cells?.[sample.key];
        return !cell || sample.tile !== cell.tile ||
            sample.floor !== (Number.isFinite(cell.floorHeight) ? cell.floorHeight : 0) ||
            sample.ceil !== (Number.isFinite(cell.ceilHeight) ? cell.ceilHeight : (cell.floorHeight || 0) + 2);
    }).map(sample => ({ key: sample.key, combatMap: sample, server: dungeon?.cells?.[sample.key] || null }));
    console.info('[DungeonRendering]', JSON.stringify({ ...report, comparison }));
    res.json({ recorded: true, comparison });
});

app.post('/debug/recruitment-ui', (req,res) => {
  const report=require('./retort/recruitmentDiagnostics').record(sharedState,req.body);
  if(!report)return res.status(409).json({error:'Invalid or stale recruitment diagnostic.'});
  console.info('[RecruitmentUi]',JSON.stringify(report));res.json({recorded:true});
});
app.post('/debug/dialogue-subtitles', (req, res) => {
  const { runId, reports } = req.body || {};
  const stages = ['queued', 'displayed', 'skipped', 'deferred', 'duplicate', 'dismissed'];
  if (typeof runId !== 'string' || !Array.isArray(reports) || reports.length > 32 || reports.some(row =>
      !row || row.runId !== runId || typeof row.geoKey !== 'string' || !/^-?\d+,-?\d+,-?\d+$/.test(row.geoKey) || !stages.includes(row.stage) ||
      typeof row.speaker !== 'string' || typeof row.line !== 'string' ||
      !Number.isFinite(row.at) || !Number.isInteger(row.queueDepth) || row.queueDepth < 0 || row.queueDepth > 32 ||
      ['reason', 'source', 'kind'].some(key => row[key] !== undefined && (typeof row[key] !== 'string' || row[key].length > 80)) ||
      ['distance', 'range'].some(key => row[key] !== undefined && row[key] !== null && (!Number.isFinite(row[key]) || row[key] < 0)) ||
      ['part', 'parts'].some(key => row[key] !== undefined && (!Number.isInteger(row[key]) || row[key] < 1 || row[key] > 1000)))) {
    return res.status(400).json({ error: 'Invalid subtitle diagnostic report.' });
  }
  if (runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That game is no longer active.' });
  for (const row of reports) console.info('[DialogueSubtitle]', JSON.stringify({
    runId, geoKey: row.geoKey, stage: row.stage, speaker: row.speaker, line: row.line, source: row.source, kind: row.kind,
    at: row.at, queueDepth: row.queueDepth, reason: row.reason, distance: row.distance, range: row.range,
    lineOfSight: row.lineOfSight === true, canHear: row.canHear === true, part: row.part, parts: row.parts,
    mood: SidVoice.moodOf(row.speaker, row.line), cadence: SidVoice.cadenceOf(row.line), confidence: SidVoice.confidenceOf(row.speaker, row.line)
  }));
  const memoryRoom = typeof CampaignMemory !== 'undefined' ? CampaignMemory.cast(sharedState).geo : null;
  for (const row of reports) if (row.stage === 'displayed' && row.geoKey === memoryRoom) CampaignMemory.rememberDialogue(sharedState, null,
    [{ speaker: row.speaker, line: row.line }], 'subtitle-displayed', broadcast);
  res.json({ recorded: reports.length });
});

app.post('/campaign-memory/recall', (req, res) => {
  if (req.body?.runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That campaign is no longer active.' });
  try {
    const records = CampaignMemory.restore(sharedState, req.body.records, req.body.runId);
    res.json({ indexed: records.length });
  } catch (error) { res.status(400).json({ error: error.message }); }
});

// Procedural character sprites: structured visual trait specs (one cheap LLM call per new character, cached by name).
// Body: { sheets: [{name, sex, race, class, level, equipped, isMonster}], wait?: boolean, reroll?: boolean }
// Returns cached entries immediately (source 'llm' | 'pending'); finished specs are also broadcast as
// { type: 'characterTraits', traits: { [name]: entry } } over /combat-updates2.
app.post('/character-traits', async (req, res) => {
  try {
    const sheets = req.body && Array.isArray(req.body.sheets) ? req.body.sheets : [];
    const traits = await characterTraits.requestTraitSpecs(sheets, { broadcast, wait: !!(req.body && req.body.wait), reroll: !!(req.body && req.body.reroll) });
    res.json({ traits });
  } catch (err) {
    console.error('[traits] endpoint error:', err && err.message);
    res.status(500).json({ error: 'trait generation failed', traits: {} });
  }
});
app.get('/character-traits', (req, res) => {
  const names = String(req.query.names || '').split('|').map((n) => n.trim()).filter(Boolean);
  res.json({ traits: characterTraits.getCachedTraitSpecs(names) });
});

// Get current combat mode
app.get('/get-combat-mode2', (req, res) => {
    const mode = sharedState.getCombatMode();
    res.json({ mode });
});

// Set combat mode
app.post('/set-combat-mode2', (req, res) => {
    const { mode } = req.body;
    if (['Combat Map-Based', 'Interactive Map-Based', 'No Combat Map'].includes(mode)) {
        sharedState.setCombatMode(mode);
        console.log(`Combat mode set to ${mode} via /set-combat-mode`);
        res.json({ status: 'success' });
    } else {
        res.status(400).json({ error: 'Invalid combat mode' });
    }
});

// Get dungeon testing mode
app.get('/get-dungeon-testing-mode', (req, res) => {
    const enabled = sharedState.getDungeonTestingMode();
    res.json({ enabled });
});

// Set dungeon testing mode
app.post('/set-dungeon-testing-mode', (req, res) => {
    const { enabled } = req.body;
    sharedState.setDungeonTestingMode(!!enabled);
    console.log(`Dungeon testing mode set to ${!!enabled} via /set-dungeon-testing-mode`);
    res.json({ status: 'success', enabled: !!enabled });
});

app.post('/submit-target2', (req, res) => {
    if (sharedState.getGamePaused()) return res.status(409).json({ error: 'Resume the game before choosing a target.' });
    const { combatant, target, cancelled, actionId, turnId, action, itemId, spellId, kind, item } = req.body;
    if (!actionDice.active || actionDice.active.kind !== 'combat' || actionDice.active.id !== actionId) {
      return res.status(409).json({ error: 'That combat turn is no longer active.' });
    }
    const turn = actionDice.active.turn;
    const validAction = turn && (action === 'attack' && !cancelled && turn.targets.includes(target) ||
      action === 'retreat' && turn.allowRetreat && !cancelled ||
      action === 'cast' && !cancelled && turn.spells?.some(s => s.itemId === itemId && s.spellId === spellId && s.target === target) ||
      action === 'care' && !cancelled && turn.care?.some(c => c.kind === kind && c.item === item && c.target === target) ||
      action === 'hold' && cancelled === true);
    if (!turn || turn.turnId !== turnId || turn.combatant !== combatant || !validAction) {
      return res.status(409).json({ error: 'That player turn or target is no longer available.' });
    }
    if (turn.movement?.busy || turn.tactical && action === 'attack' && !turn.attackTargets.includes(target) && !turn.approachTargets?.some(t => t.name === target))
      return res.status(409).json({ error: 'Movement is resolving or that enemy is out of range or sight.' });
    console.log(`Received target selection: ${combatant} targets ${target}`);
    sharedState.emitter.emit(`target_response_${combatant}`, { target, cancelled: cancelled === true, actionId, turnId, action, itemId, spellId, kind, item });
    res.json({ status: 'success' });
});

app.post('/combat/move', async (req, res) => {
  if (sharedState.getGamePaused() || !actionDice.moveCombatant) return res.status(409).json({ error: 'No player movement is available.' });
  try { res.json(await actionDice.moveCombatant(req.body || {})); }
  catch (error) { res.status(409).json({ error: error.message }); }
});
app.post('/combat/equipment', (req, res) => {
  if (!actionDice.changeEquipment) return res.status(409).json({ error: 'Wait for your turn before changing equipment.' });
  try {
    const result = actionDice.changeEquipment(req.body || {});
    const event = { ...result, type: 'economy_result', eventId: require('node:crypto').randomUUID(), runId: sharedState.getDungeonRunId(),
      geoKey: req.body.geoKey, updatedGameConsole: sharedState.getUpdatedGameConsole(), roomNameDatabaseString: sharedState.getRoomNameDatabase(),
      combatCharactersString: sharedState.getCombatCharactersString(), population: sharedState.getRoomPopulation(req.body.geoKey) };
    broadcast(event); res.json(event);
  } catch (error) { res.status(409).json({ error: error.message }); }
});

const tasks = new Map();  // { taskId: { status: 'processing', result: null } }
const pendingCommandReceipts = new Set();
const startupTasks = require('./retort/startupTasks').create({ tasks, scope: () => ({
  model: require('./retort/gameModels').current().id, world: require('./retort/settingLayer').current()
}) });
let inputTaskInFlight = false;
const QuestStepHandoff = require('./retort/questStepHandoff');
let questStepHandoffInFlight = false;
let questStepHandoffQueued = false;
let questStepAttemptKey = null;
let questStepAttemptCount = 0;
let questStepRetryAfter = 0;
function scheduleQuestStepHandoff() {
  if (!QuestStepHandoff.pending(sharedState) || pendingCommandReceipts.size || questStepHandoffInFlight || questStepHandoffQueued ||
      CombatLife.status(sharedState).gameOver) return;
  questStepHandoffQueued = true;
  setImmediate(async () => {
    questStepHandoffQueued = false;
    if (!QuestStepHandoff.pending(sharedState) || pendingCommandReceipts.size) return;
    if (inputTaskInFlight || actionDice.active) {
      setTimeout(scheduleQuestStepHandoff, 250).unref();
      return;
    }
    const runId = sharedState.getDungeonRunId(), index = sharedState.getCurrentTaskIndex();
    const attempt = `${runId}:${index}:${sharedState.getCurrentQuest?.() || ''}`;
    if (questStepAttemptKey !== attempt) {
      questStepAttemptKey = attempt;
      questStepAttemptCount = 0;
      questStepRetryAfter = 0;
    }
    if (questStepAttemptCount >= 2) return;
    if (Date.now() < questStepRetryAfter) return;
    questStepAttemptCount++;
    questStepHandoffInFlight = true;
    inputTaskInFlight = true;
    broadcast({ type: 'quest_step_preparing', runId });
    try {
      const result = await retortWithUserInput('', broadcast, sharedState.getCombatMode(), { prepareNextQuest: { runId } });
      if (result?.questJustSeeded && runId === sharedState.getDungeonRunId()) {
        questStepAttemptKey = null;
        questStepAttemptCount = 0;
        questStepRetryAfter = 0;
        const coords = sharedState.getLastCoords();
        broadcast({ type: 'quest_step_ready', runId, geoKey: `${coords.x},${coords.y},${coords.z}`,
          updatedGameConsole: sharedState.getUpdatedGameConsole(), roomNameDatabaseString: sharedState.getRoomNameDatabase() });
      } else if (QuestStepHandoff.pending(sharedState)) console.warn('[QuestStepHandoff] Existing quest binding is not ready yet.');
    } catch (error) { console.error('[QuestStepHandoff]', error); }
    finally {
      questStepHandoffInFlight = false;
      inputTaskInFlight = false;
      if (runId === sharedState.getDungeonRunId() && QuestStepHandoff.pending(sharedState)) {
        if (questStepAttemptCount < 2) {
          questStepRetryAfter = Date.now() + 3000;
          setTimeout(scheduleQuestStepHandoff, 3000).unref();
        } else broadcast({ type: 'quest_step_failed', runId });
      }
    }
  });
}
function finishPendingRespawn() {
  if (inputTaskInFlight || actionDice.active || !CombatLife.status(sharedState).pendingRespawn) return;
  try {
    const event = require('./retort/playerRespawn').complete(sharedState);
    if (event) { broadcast(event); broadcast({ type: 'life_status', ...CombatLife.status(sharedState) }); }
  } catch (error) { console.error('[PlayerRespawn]', error.message); }
}
app.use((req, res, next) => { res.once('finish', () => setImmediate(() => {
  finishPendingRespawn();
  scheduleQuestStepHandoff();
})); next(); });

// Isolated exhibits use the production builder/renderer but never touch campaign state.
const environmentLabCache = new Map();
app.get('/environment-lab/:kind', (req, res) => {
  const kind = req.params.kind;
  if (!Object.hasOwn(environmentLabKinds, kind)) return res.status(404).json({ error: 'Unknown exhibit' });
  const seed = req.query?.seed;
  if (seed !== undefined && (typeof seed !== 'string' || !seed.length)) return res.status(400).json({ error: 'Lab seed must be nonempty.' });
  try {
    const cacheKey = JSON.stringify([kind, seed ?? null]);
    if (!environmentLabCache.has(cacheKey)) environmentLabCache.set(cacheKey, buildEnvironmentLab(kind, { seed }));
    const dungeon = environmentLabCache.get(cacheKey);
    environmentLabCache.delete(cacheKey); environmentLabCache.set(cacheKey, dungeon);
    while (environmentLabCache.size > 12) environmentLabCache.delete(environmentLabCache.keys().next().value);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ dungeon });
  } catch (error) {
    console.error('[EnvironmentLab]', error);
    res.status(500).json({ error: 'Exhibit construction failed; see server log.' });
  }
});

app.post('/living-environment/interact', (req, res) => {
  res.status(410).json({ error: 'The old seal minigame has been retired. Operate room mechanisms through the normal text-command pipeline.' });
});

app.post('/action-dice/roll', (req, res) => {
  try {
    const { id, actionId, geoKey } = req.body || {};
    const result = actionDice.submit(id, actionId, geoKey);
    res.json({ result, state: actionDice.snapshot() });
  } catch (error) {
    res.status(409).json({ error: error.message });
  }
});
const NPC_AUTONOMY_TICK_MS = Inhabitants.DIALOGUE_REFRESH_MS;
let npcAutonomyTickInFlight = false;
let pendingEncounterNarration = null;
let lastAutonomyAt = 0;

app.post('/game/pause', (req, res) => {
  if (req.body?.runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That game is no longer active.' });
  if (typeof CombatLife !== 'undefined' && CombatLife.status(sharedState).gameOver) return res.status(409).json({ error: 'This adventure has ended. Start a new game.' });
  if (typeof req.body.paused !== 'boolean') return res.status(400).json({ error: 'A pause setting is required.' });
  sharedState.setGamePaused(req.body.paused);
  actionDice.setPaused(req.body.paused);
  const event = { type: 'game_pause', paused: req.body.paused, runId: sharedState.getDungeonRunId() };
  broadcast(event); res.json(event);
});

function prepareQuestScene(req) {
  if (typeof CombatLife !== 'undefined' && CombatLife.status(sharedState).gameOver) return { error: 'This adventure has ended. Start a new game.', status: 409 };
  if (inputTaskInFlight || actionDice.active || sharedState.getGamePaused())
    return {error:'The current action is resolving or the game is paused.',status:409};
  return populationService.observe(req.body || {});
}
app.post('/journal/view', (req, res) => {
  if (req.body?.runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That journal belongs to another game.' });
  try { res.json(AdventureJournal.project(sharedState)); }
  catch (error) { console.warn('[AdventureJournal]', error.message); res.status(503).json({ error: 'The journal could not be read.' }); }
});
app.post('/spellbook/view', (req, res) => {
  if (req.body?.runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That spellbook belongs to another game.' });
  try { res.json(PartySpellbook.project(sharedState)); }
  catch (error) { console.warn('[PartySpellbook]', error.message); res.status(503).json({ error: 'The spellbook could not be read.' }); }
});
app.post('/quest-scenes/view', (req,res) => {
  const ready=prepareQuestScene(req); if(ready.error)return res.status(ready.status).json({error:ready.error});
  const result=QuestScenes.view(sharedState,req.body.actor,broadcast);
  if(result.error)return res.status(409).json(result);
  res.json(result);
});
app.post('/quest-scenes/choose', (req,res) => {
  const ready=prepareQuestScene(req); if(ready.error)return res.status(ready.status).json({error:ready.error});
  inputTaskInFlight=true;
  try {
    const result=QuestScenes.choose(sharedState,populationService,req.body,broadcast);
    if(result.error)return res.status(result.status||409).json(result);
    const coords=sharedState.getLastCoords(),geoKey=`${coords.x},${coords.y},${coords.z}`;
    const event={...result,type:'quest_scene_result',eventId:require('node:crypto').randomUUID(),runId:sharedState.getDungeonRunId(),geoKey,
      updatedGameConsole:sharedState.getUpdatedGameConsole(),roomNameDatabaseString:sharedState.getRoomNameDatabase(),
      combatCharactersString:sharedState.getCombatCharactersString(),population:sharedState.getRoomPopulation(geoKey)};
    if(!result.command)broadcast(event);
    console.info('[QuestScene]',JSON.stringify({storyId:req.body.storyId,stageId:req.body.stageId,optionId:req.body.optionId,geoKey}));
    res.json(event);
  } catch(error) {console.warn('[QuestScene]',error.message);res.status(503).json({error:'The scene could not resolve.'});}
  finally {inputTaskInFlight=false;}
});

function economyStateEvent(geoKey, update) {
  return { type: 'economy_result', passive: true, eventId: require('node:crypto').randomUUID(), runId: sharedState.getDungeonRunId(), geoKey,
    content: update?.notices?.join('\n') || 'Party inventory and currency synchronized.',
    updatedGameConsole: sharedState.getUpdatedGameConsole(), roomNameDatabaseString: sharedState.getRoomNameDatabase(),
    combatCharactersString: sharedState.getCombatCharactersString(), population: sharedState.getRoomPopulation(geoKey),
    sceneObjects: sharedState.getRoomDungeonForSimulation(sharedState.getLastCoords())?.sceneObjects };
}
function spellStateEvent(geoKey, result = {}, passive = false) {
  return { ...result, type: 'spell_result', passive, eventId: require('node:crypto').randomUUID(), runId: sharedState.getDungeonRunId(), geoKey,
    updatedGameConsole: sharedState.getUpdatedGameConsole(), roomNameDatabaseString: sharedState.getRoomNameDatabase(),
    combatCharactersString: sharedState.getCombatCharactersString(), population: sharedState.getRoomPopulation(geoKey),
    sceneObjects: sharedState.getRoomDungeonForSimulation(sharedState.getLastCoords())?.sceneObjects };
}
app.post('/spells/view', (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  try {
    const data = SpellSystem.view(sharedState, req.body.caster), text = sharedState.getUpdatedGameConsole();
    const targets = SpellSystem.allActors(text).filter(a => Inhabitants.allegiance(a) === 'Hostile' && a.hp > 0).map(a => a.name);
    for (const caster of data.casters) caster.choices = SpellSystem.choices(sharedState, caster.name, targets);
    const names = SpellSystem.field(text, 'Inventory').split(/,\s*/);
    data.scrolls = require('./assets/inventoryUi').parseProperties(SpellSystem.field(text, 'Inventory Properties')).filter(p => names.includes(p.name) && SpellSystem.Rules.templates[p.spell_scroll] && p.magic > 0);
    res.json({ ...data, spellResult: spellStateEvent(req.body.geoKey, { content: '' }, true) });
  }
  catch (error) { console.warn('[Spells]', error.message); res.status(503).json({ error: 'Spell records could not be read.' }); }
});
app.post('/spells/prepare', (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  inputTaskInFlight = true;
  try {
    if (!/^[\w:-]{8,100}$/.test(req.body.nonce || '')) return res.status(400).json({ error: 'A spell preparation transaction ID is required.' });
    const result = ClassMagic.action(sharedState, req.body); if (result.error) return res.status(409).json(result);
    const event = spellStateEvent(req.body.geoKey, result); broadcast(event); res.json(event);
  } catch (error) { console.warn('[Spells]', error.message); res.status(503).json({ error: 'Spell preparation could not resolve.' }); }
  finally { inputTaskInFlight = false; }
});
app.post('/spells/cast', async (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  inputTaskInFlight = true;
  try {
    SpellSystem.synchronize(sharedState);
    const previous = JSON.parse(sharedState.getRoomNameDatabase())['0,0,0'].spellSystem.receipts.find(r => r.nonce === req.body.nonce);
    if (previous) {
      if (JSON.stringify(previous.request) !== JSON.stringify([req.body.runId, req.body.geoKey, req.body.caster, req.body.itemId, req.body.spellId, req.body.target])) return res.status(409).json({ error: 'That spell transaction was already used.' });
      return res.json(spellStateEvent(req.body.geoKey, { ...previous.result, duplicate: true }));
    }
    const c = SpellSystem.context(sharedState, req.body, { combat: true });
    if (req.body.revision !== c.pool.revision || !/^[\w:-]{8,100}$/.test(req.body.nonce || '')) return res.status(409).json({ error: 'That spell selection is stale.' });
    let result;
    if (!['heal', 'ward'].includes(c.spell.effect)) {
      SpellSystem.queue(sharedState, req.body);
      result = await retortWithUserInput('attack ' + c.target.name, broadcast, sharedState.getCombatMode(), { spellOpening: true });
    } else {
      result = SpellSystem.cast(sharedState, populationService, req.body);
      if (result.error) return res.status(409).json(result);
      if (!result.duplicate) SpellSystem.advance(sharedState);
    }
    const event = spellStateEvent(req.body.geoKey, result); broadcast(event); res.json(event);
  } catch (error) { console.warn('[Spells]', error.message); res.status(409).json({ error: error.message }); }
  finally { SpellSystem.clearOpening(sharedState); inputTaskInFlight = false; }
});
app.post('/combat/care/view', (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  const care = SpellSystem.party(sharedState.getUpdatedGameConsole()).flatMap(a => CombatLife.careChoices(sharedState, a.name).map(c => ({ ...c, actor: a.name })));
  res.json({ care, injuries: CombatLife.status(sharedState).injuries });
});
app.post('/secret-doors/action', (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  inputTaskInFlight = true;
  try {
    const result = SecretDoors.act(sharedState, req.body);
    if (result.error) return res.status(409).json(result);
    if (!result.duplicate) {
      const dungeon = finalizeRoomDungeon(req.body.geoKey, result.dungeon, result.dungeon.customTiles);
      sharedState.setRoomDungeon(sharedState.getLastCoords(), dungeon, dungeon.customTiles); SecretDoors.persist(sharedState, dungeon);
      broadcast({ type: 'dungeonCellUpdate', geoKey: req.body.geoKey, previousStamp: result.previousStamp,
        geometryStamp: dungeon._geometryStamp, cells: result.cells, secretDoors: dungeon.secretDoors });
      if (req.body.kind === 'search') SpellSystem.advance(sharedState);
    }
    const { dungeon, cells, previousStamp, ...message } = result;
    const event = spellStateEvent(req.body.geoKey, message); broadcast(event); res.json(event);
  } finally { inputTaskInFlight = false; }
});
// Walking into a hazard zone (exploration). The server re-checks the actor's synced position; a check pauses only for its roll.
app.post('/room-hazards/enter', async (req, res) => {
  const coords = sharedState.getLastCoords(), geoKey = `${coords.x},${coords.y},${coords.z}`;
  if (req.body?.runId !== sharedState.getDungeonRunId() || req.body?.geoKey !== geoKey) return res.status(409).json({ error: 'That hazard belongs to another room.' });
  const ready = prepareQuestScene(req); if (ready?.error) return res.status(ready.status).json({ error: ready.error });
  if (typeof req.body.hazardId !== 'string' || typeof req.body.actor !== 'string') return res.status(400).json({ error: 'Invalid hazard trigger.' });
  inputTaskInFlight = true;
  try {
    const roster = JSON.parse(sharedState.getCombatCharactersString() || '[]'), entry = roster.find(c => c.name === req.body.actor);
    if (!entry || !['pc', 'npc'].includes(entry.type)) return res.status(409).json({ error: 'Only party members trigger hazards from exploration.' });
    const to = require('./retort/dungeonReach').position(entry, geoKey);
    const from = req.body.from && Number.isInteger(req.body.from.x) && Number.isInteger(req.body.from.y) ? req.body.from : null;
    if (typeof resolveRoomHazard !== 'function') return res.status(503).json({ error: 'Hazards are unavailable.' });
    const result = await resolveRoomHazard({ kind: 'enter', hazardId: req.body.hazardId, actor: entry.name, to, from });
    if (!result) return res.json({ ignored: true });
    if (result.error) return res.status(409).json(result);
    res.json(result);
  } catch (error) { console.warn('[RoomHazard]', error.message); res.status(500).json({ error: error.message }); }
  finally { inputTaskInFlight = false; }
});
app.post('/room-hazards/settings', (req, res) => {
  if (req.body?.runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That setting belongs to another game.' });
  if (typeof RoomHazards === 'undefined') return res.json({ pauseRolls: false });
  RoomHazards.settings.pauseRolls = req.body.pauseRolls === true; res.json({ pauseRolls: RoomHazards.settings.pauseRolls });
});
app.post('/combat/wait', (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  const result = CombatLife.wait(sharedState, req.body); if (result.error) return res.status(409).json(result);
  if (!result.duplicate) { SpellSystem.advance(sharedState); CombatLife.settle(sharedState); }
  const event = spellStateEvent(req.body.geoKey, result); broadcast(event); res.json(event);
});
app.post('/combat/care', (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) return res.status(ready.status).json({ error: ready.error });
  inputTaskInFlight = true;
  try {
    const result = CombatLife.care(sharedState, req.body);
    if (result.error) return res.status(409).json(result);
    if (!result.duplicate) SpellSystem.advance(sharedState);
    const event = spellStateEvent(req.body.geoKey, result); broadcast(event); res.json(event);
  } finally { inputTaskInFlight = false; }
});
app.post('/economy/view', async (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) {
    console.warn('[CommerceRejected]', JSON.stringify({ route: 'view', geoKey: req.body?.geoKey, reason: ready.error }));
    return res.status(ready.status).json({ error: ready.error });
  }
  try {
    const update = Economy.refresh(sharedState);
    const book = Economy.project(sharedState);
    let result = req.body.actor ? Economy.view(sharedState, req.body.actor, req.body.counterId) : { silver: book.silver, revision: book.revision };
    if (result.error) { console.warn('[CommerceRejected]', JSON.stringify({ route: 'view', geoKey: req.body.geoKey, actor: req.body.actor, reason: result.error })); return res.status(409).json(result); }
    if (result.service && Economy.needsStock(result.service)) {
      const runtime = require('./graveMasterProtocol').runtimeFor(sharedState);
      await runtime.run(runtime.retort($ => Economy.prepareStocks($, sharedState, req.body.geoKey, { serviceId: result.service.id })));
      const current = prepareQuestScene(req); if (current.error) return res.status(current.status).json({ error: current.error });
      result = Economy.view(sharedState, req.body.actor, req.body.counterId);
      if (result.error) return res.status(409).json(result);
    }
    res.json({ ...result, sceneObjects: sharedState.getRoomDungeonForSimulation(sharedState.getLastCoords())?.sceneObjects,
      ...(update.changed ? { economyResult: economyStateEvent(req.body.geoKey, update) } : {}) });
  } catch (error) { console.warn('[Economy]', error.message); res.status(503).json({ error: 'The shop stock could not be authored or read. No substitute catalog was installed. Try opening services again.' }); }
});
app.post('/economy/action', async (req, res) => {
  const ready = prepareQuestScene(req); if (ready.error) {
    console.warn('[CommerceRejected]', JSON.stringify({ route: 'action', kind: req.body?.kind, geoKey: req.body?.geoKey, reason: ready.error }));
    return res.status(ready.status).json({ error: ready.error });
  }
  inputTaskInFlight = true;
  try {
    if (req.body.currentRevision === true) {
      if (!['equip', 'unequip'].includes(req.body.kind)) return res.status(400).json({ error: 'This action requires the selected transaction revision.' });
      const update = Economy.refresh(sharedState);
      req.body.revision = Economy.project(sharedState).revision;
      if (update.changed) broadcast(economyStateEvent(req.body.geoKey, update));
    }
    let itemExperience = [];
    if (req.body.kind === 'take') {
      try { itemExperience = require('./retort/itemDiscoveryXp').award(sharedState, req.body); }
      catch (error) { console.warn('[ItemDiscoveryXP]', error.message); }
    }
    let result = Economy.action(sharedState, populationService, req.body);
    if (result.error) {
      if (req.body.kind === 'take') console.warn('[PickupRejected]', JSON.stringify({ geoKey: req.body.geoKey,
        item: req.body.item, player: req.body.player, reason: result.error }));
      else console.warn('[CommerceRejected]', JSON.stringify({ route: 'action', kind: req.body.kind, geoKey: req.body.geoKey, actor: req.body.actor, item: req.body.item, reason: result.error }));
      return res.status(409).json(result);
    }
    if(result.recruitmentHandoff)result=await require('./retort/recruitmentHandoff').complete({state:sharedState,service:populationService,result,broadcast});
    if(req.body.kind==='accept-mission')result=await require('./retort/recruitmentProgress').response(sharedState,populationService,result,broadcast);
    if (['equip', 'unequip'].includes(req.body.kind) && typeof SpellSystem !== 'undefined') SpellSystem.synchronize(sharedState);
    const event = { ...result, itemExperience, type: 'economy_result', eventId: require('node:crypto').randomUUID(), runId: sharedState.getDungeonRunId(),
      geoKey: req.body.geoKey, updatedGameConsole: sharedState.getUpdatedGameConsole(), roomNameDatabaseString: sharedState.getRoomNameDatabase(),
      combatCharactersString: sharedState.getCombatCharactersString(), population: sharedState.getRoomPopulation(req.body.geoKey) };
    broadcast(event); res.json(event);
  } catch (error) { console.warn('[Economy]', error.message); res.status(503).json({ error: 'The transaction could not resolve.' }); }
  finally { inputTaskInFlight = false; }
});

app.post('/room-population/visit', async (req, res) => {
  if (inputTaskInFlight || actionDice.active) return res.status(409).json({ error: 'The current action is resolving.' });
  let result = populationService.visit({ ...req.body, deferIntroductions: true });
  if (result.error) return res.status(result.status).json({ error: result.error });
  let itemExperience = [];
  try {
    itemExperience = require('./retort/itemDiscoveryXp').award(sharedState, req.body);
    if (itemExperience.some(row => row.newlyAwarded && row.xp > 0)) broadcast({ type: 'economy_result', passive: true,
      eventId: require('node:crypto').randomUUID(), runId: sharedState.getDungeonRunId(), geoKey: req.body.geoKey,
      updatedGameConsole: sharedState.getUpdatedGameConsole(), combatCharactersString: sharedState.getCombatCharactersString(),
      roomNameDatabaseString: sharedState.getRoomNameDatabase() });
  } catch (error) { console.warn('[ItemDiscoveryXP]', error.message); }
  let cityStream=null;
  try {
    cityStream=require('./retort/cityStreaming').advance(sharedState,req.body,{finalize:finalizeRoomDungeon});
    if(cityStream)broadcast(cityStream);
  } catch(error) { console.warn('[CityStream]',error.message); }
  let crowd=null;
  try {crowd=require('./retort/cityCrowds').synchronize(sharedState,req.body);}catch(error){console.warn('[CityCrowd]',error.message);}
  // The existing visit has already validated the observer, run and room. Additional generation owns the same action lock.
  inputTaskInFlight = true;
  try {
    result = await RandomEncounters.maybeGenerate({ state: sharedState, service: populationService, visit: result, player: req.body.player,
      isCurrent: () => !actionDice.active });
  } catch (error) {
    console.warn('[RandomEncounter]', JSON.stringify({ status: 'not-installed', error: error.message }));
  } finally { inputTaskInFlight = false; }
  if (result.encounters?.length && !pendingEncounterNarration && !npcAutonomyTickInFlight) {
    const runId = sharedState.getDungeonRunId(), restore = sharedState.getRestoreRevision?.(), floor = sharedState.getCityFloorEpoch?.();
    const isCurrent = () => !inputTaskInFlight && !actionDice.active && runId === sharedState.getDungeonRunId() &&
      restore === sharedState.getRestoreRevision?.() && floor === sharedState.getCityFloorEpoch?.();
    // Send the observed room state immediately. A first meeting is creative
    // work; the verified encounter pipeline already rejects stale proposals.
    // One outstanding introduction is enough; an unspoken one remains eligible.
    pendingEncounterNarration = Promise.resolve().then(() => narrateEncounter({ state: sharedState, service: populationService, visit: result, isCurrent }))
      .then(narrated => {
        if (!narrated.story || !isCurrent()) return;
        broadcast({ type: 'encounter_story', ...narrated.story });
        broadcast({ type: 'campaign_memory', runId, records: CampaignMemory.exportRecords(sharedState).slice(-32) });
      }).catch(error => console.warn('[EncounterNarration]', error.message))
      .finally(() => { pendingEncounterNarration = null; });
  }
  if (result.dialogue.length) console.info('[RoomPopulation]', JSON.stringify({ phase: 'speech', geoKey: req.body.geoKey,
    speakers: result.dialogue.map(row => row.speaker), player: req.body.player, speech: result.speech, nearby: true }));
  if (result.story) {
    broadcast({ type: 'encounter_story', ...result.story });
    broadcast({ type: 'campaign_memory', runId: sharedState.getDungeonRunId(), records: CampaignMemory.exportRecords(sharedState).slice(-32) });
  } else if (result.dialogue.length) broadcast({ type: 'character_dialogue', dialogue: result.dialogue,
    geoKey: req.body.geoKey, runId: sharedState.getDungeonRunId() });
  res.json({...result,itemExperience,...(cityStream?{cityStream}:{}),...(crowd?{crowd}:{})});
});

app.post('/city/buildings/prepare',async(req,res)=>{
  if(inputTaskInFlight||actionDice.active||sharedState.getGamePaused())return res.status(409).json({error:'The current action is resolving or the game is paused.'});
  if(CombatLife.status(sharedState).gameOver)return res.status(409).json({error:'This adventure has ended.'});
  inputTaskInFlight=true;
  try{
    let result=await require('./retort/cityInteriors').prepare(sharedState,{...req.body,floorToken:req.get('X-Holodek-Floor')},
      {describe:require('./retort/cityFloorTravel').authorContent});
    result=await require('./retort/recruitmentProgress').response(sharedState,populationService,result,broadcast);
    roomDatabaseReceiver.reset();broadcast(result);
    console.info('[CityInterior]',JSON.stringify({geoKey:result.geoKey,buildingId:result.buildingId,targetKey:result.targetKey}));
    res.json(result);
  }catch(error){res.status(409).json({error:error.message});}finally{inputTaskInFlight=false;}
});

app.post('/city/buildings/travel',async(req,res)=>{
  if(inputTaskInFlight||actionDice.active||sharedState.getGamePaused())return res.status(409).json({error:'Finish the current action first.'});
  if(CombatLife.status(sharedState).gameOver)return res.status(409).json({error:'This adventure has ended.'});
  inputTaskInFlight=true;
  try{
    let result=await require('./retort/cityCirculation').travel(sharedState,{...req.body,floorToken:req.get('X-Holodek-Floor')},
      {describe:require('./retort/cityFloorTravel').authorContent});
    result=await require('./retort/recruitmentProgress').response(sharedState,populationService,result,broadcast);
    roomDatabaseReceiver.reset();broadcast(result);
    console.info('[CityCirculation]',JSON.stringify({geoKey:result.geoKey,targetKey:result.targetKey,controlId:result.controlId,direction:result.direction}));
    res.json(result);
  }catch(error){res.status(409).json({error:error.message});}finally{inputTaskInFlight=false;}
});

app.post('/city/commissions/request',async(req,res)=>{
  const ready=prepareQuestScene(req);if(ready.error)return res.status(ready.status).json({error:ready.error});
  inputTaskInFlight=true;
  try{
    const result=await require('./retort/cityCommissions').request(sharedState,populationService,req.body,
      {isCurrent:()=>!actionDice.active&&!sharedState.getGamePaused()});
    const event={...result,type:'economy_result',passive:true,eventId:require('node:crypto').randomUUID(),runId:sharedState.getDungeonRunId(),geoKey:req.body.geoKey,
      updatedGameConsole:sharedState.getUpdatedGameConsole(),roomNameDatabaseString:sharedState.getRoomNameDatabase(),
      combatCharactersString:sharedState.getCombatCharactersString(),population:sharedState.getRoomPopulation(req.body.geoKey)};
    broadcast(event);res.json(event);
  }catch(error){res.status(409).json({error:error.message});}finally{inputTaskInFlight=false;}
});

app.post('/city/services/counter',(req,res)=>{
  const ready=prepareQuestScene(req);if(ready.error)return res.status(ready.status).json({error:ready.error});
  try{res.json(require('./retort/serviceCounters').resolve(sharedState,req.body));}
  catch(error){res.status(409).json({error:error.message});}
});

app.post('/city/services/encounter',async(req,res)=>{
  const ready=prepareQuestScene(req);if(ready.error)return res.status(ready.status).json({error:ready.error});
  inputTaskInFlight=true;
  try{
    const result=await require('./retort/serviceEncounters').accept(sharedState,populationService,req.body,
      {visit:ready,isCurrent:()=>!actionDice.active&&!sharedState.getGamePaused()});
    const event={...result,type:'economy_result',passive:true,eventId:require('node:crypto').randomUUID(),runId:sharedState.getDungeonRunId(),geoKey:req.body.geoKey,
      updatedGameConsole:sharedState.getUpdatedGameConsole(),roomNameDatabaseString:sharedState.getRoomNameDatabase(),combatCharactersString:sharedState.getCombatCharactersString()};
    if(result.story)broadcast({type:'encounter_story',...result.story});
    broadcast(event);res.json(event);
  }catch(error){res.status(409).json({error:error.message});}finally{inputTaskInFlight=false;}
});

app.post('/city/residents/meet',async(req,res)=>{
  const ready=prepareQuestScene(req);if(ready.error)return res.status(ready.status).json({error:ready.error});
  inputTaskInFlight=true;
  try{
    const result=await require('./retort/cityCrowds').meet(sharedState,populationService,req.body,{isCurrent:()=>!actionDice.active&&!sharedState.getGamePaused()});
    const event={...result,type:'economy_result',passive:true,eventId:require('node:crypto').randomUUID(),runId:sharedState.getDungeonRunId(),geoKey:req.body.geoKey,
      updatedGameConsole:sharedState.getUpdatedGameConsole(),roomNameDatabaseString:sharedState.getRoomNameDatabase(),combatCharactersString:sharedState.getCombatCharactersString()};
    broadcast(event);res.json(event);
  }catch(error){res.status(409).json({error:error.message});}finally{inputTaskInFlight=false;}
});

app.post('/room-population/engage', async (req, res) => {
  if (inputTaskInFlight || actionDice.active || sharedState.getGamePaused() || sharedState.getDungeonTestingMode()) return res.status(409).json({ error: 'The simulation is busy or paused.' });
  const visit = populationService.observe(req.body || {});
  if (visit.error) return res.status(visit.status).json({ error: visit.error });
  const record = visit.population.actors[req.body.target], coords = sharedState.getLastCoords();
  const ambushGroup = visit.population.groups?.find(g => g.members?.includes(req.body.target) && g.ambush?.party && !g.ambushSpent);
  const reachLimit = ambushGroup ? 8.5 : 3.5;
  const dungeon = sharedState.getRoomDungeonForSimulation(coords);
  const livingPc=JSON.parse(sharedState.getCombatCharactersString() || '[]').some(a=>a.type==='pc'&&(a.hp ?? 1)>0);
  if (!livingPc || visit.population.starting && !record?.pursuit?.arrivedThrough || !record?.position || record.status !== 'present' || record.allegiance !== 'Hostile' ||
      Math.hypot(record.position.x + 0.5 - req.body.player.x, record.position.y + 0.5 - req.body.player.y) > reachLimit ||
      !Inhabitants.lineClear(dungeon, req.body.player, { x: record.position.x + 0.5, y: record.position.y + 0.5 })) return res.status(409).json({ error: 'There is no nearby hostile encounter.' });
  inputTaskInFlight = true;
  const runId = sharedState.getDungeonRunId(), eventId = require('node:crypto').randomUUID();
  try {
    if (ambushGroup) { ambushGroup.ambushSpent = true; if (typeof Surprise !== 'undefined') Surprise.arm(req.body.geoKey, ambushGroup.ambush); }
    const result = await retortWithUserInput('', broadcast, sharedState.getCombatMode(), { realtimeEncounter: record.name, surprise: ambushGroup?.ambush || null });
    const event = { type: 'realtime_combat_result', runId, geoKey: req.body.geoKey, eventId,
      ...result, liveEffects: true, updatedGameConsole: sharedState.getUpdatedGameConsole(), population: sharedState.getRoomPopulation(req.body.geoKey),
      sceneObjects: sharedState.getRoomDungeonForSimulation(sharedState.getLastCoords())?.sceneObjects };
    broadcast(event); res.json(event);
  } catch (error) { console.warn('[EncounterCombat]', error.message); res.status(503).json({ error: 'The encounter could not resolve.' }); }
  finally { actionDice.end(); inputTaskInFlight = false; }
});

app.post('/room-population/autonomy', async (req, res) => {
  if (req.body?.runId !== sharedState.getDungeonRunId()) return res.status(409).json({ error: 'That game is no longer active.' });
  const coords = sharedState.getLastCoords(), geoKey = `${coords.x},${coords.y},${coords.z}`;
  if (req.body.geoKey !== geoKey) return res.status(409).json({ error: 'That room is no longer active.' });
  if (sharedState.getGamePaused() || inputTaskInFlight || actionDice.active || npcAutonomyTickInFlight || pendingEncounterNarration) return res.status(409).json({ error: 'The simulation is busy or paused.' });
  const live=req.body.liveWorldState,dungeon=sharedState.getRoomDungeonForSimulation(coords);
  if(Inhabitants.roomKey(live?.roomKey)!==geoKey || !Inhabitants.pointWalkable(dungeon,live?.player?.x,live?.player?.y))
    return res.status(400).json({error:'A valid current-room observer is required.'});
  const autonomyPop = sharedState.getRoomPopulation(geoKey);
  const needsInitialDialogueSeed = !!(autonomyPop && (!autonomyPop.lastDialogueRefreshAt || autonomyPop.dialogueResumePending));
  if (Date.now() - lastAutonomyAt < (needsInitialDialogueSeed ? 5000 : NPC_AUTONOMY_TICK_MS)) return res.json({ dialogue: [], summary: '' });
  npcAutonomyTickInFlight = true; lastAutonomyAt = Date.now();
  const runId = sharedState.getDungeonRunId();
  try {
    sharedState.setLiveWorldState(req.body.liveWorldState);
    const result = await runNpcAutonomyTick(() => !inputTaskInFlight && !actionDice.active);
    if (sharedState.getGamePaused() || runId !== sharedState.getDungeonRunId() ||
        geoKey !== `${sharedState.getLastCoords().x},${sharedState.getLastCoords().y},${sharedState.getLastCoords().z}` || inputTaskInFlight || actionDice.active) return res.json({ dialogue: [], summary: '' });
    if (result.population) broadcast({type:'room_population',population:result.population,runId});
    broadcast({ type: 'character_dialogue', dialogue: result.dialogue, summary: result.summary, geoKey, runId, eventId: String(result.ts) });
    res.json(result);
  } catch (error) { console.warn('[RoomAutonomy]', error.message); res.status(503).json({ error: 'The inhabitants are quiet for now.' }); }
  finally { npcAutonomyTickInFlight = false; }
});

app.use('/processInput7', (req, res, next) => DialogueTurns.run(req.body?.userInput, next));
app.post('/processInput7', async (req, res) => {
  if (typeof CombatLife !== 'undefined' && CombatLife.status(sharedState).gameOver) return res.status(409).json({ error: 'This adventure has ended. Start a new game.' });
  if (sharedState.getGamePaused()) return res.status(409).json({ error: 'Resume the game before issuing a command.' });
  if (inputTaskInFlight) return res.status(409).json({ error: 'The previous action is still resolving.' });
  // Pickup is mechanical and view-validated by /economy/action, never adjudicated by narration.
  if (/^\s*(?:take|pick\s+up|collect)\b/i.test(req.body?.userInput || ''))
    return res.status(409).json({ error: 'Take only objects currently shown in Objects in Room. Refresh the page to use the current pickup controls.' });
  if (/^\s*(?:buy|purchase|sell|trade|shop)\b/i.test(req.body?.userInput || ''))
    return res.status(409).json({ error: 'Trading uses verified stock and prices. Refresh the page, then use Trade or buy [item] from [name].' });
  if (/^\s*(?:cast|scribe|prepare\s+spells)\b/i.test(req.body?.userInput || ''))
    return res.status(409).json({ error: 'Use Spells or the scroll Scribe option; spell effects are engine-verified, not narrated.' });
  // If we're still in the character generation / review phase, don't let the main Retort flow
  // (which triggers full dungeon creation) run yet. The client should be showing the Save/Reroll menu.
  if (sharedState.isCharacterGenerationInProgress && sharedState.isCharacterGenerationInProgress()) {
    console.log('[Server] Blocked /processInput7 â€” still in character generation phase.');
    // We can still return a polite message so the client knows what's happening.
    const taskId = Date.now().toString();
    tasks.set(taskId, {
      status: 'complete',
      result: {
        response: "Please finish reviewing and saving your starting character before the game begins.",
        characterGenerationPhase: true
      }
    });
    return res.status(202).json({ taskId });
  }

  const taskId = Date.now().toString();
  tasks.set(taskId, { status: 'processing', result: null });
  pendingCommandReceipts.add(taskId);
  inputTaskInFlight = true;
  const travelAttempt = require('./retort/roomTravelRecovery').capture(sharedState);
  // world1: whatever the player types during character creation (their character/party names) is player text: exempt from homebrew renaming.
  try { if (sharedState.getCharacterGenerationInProgress?.() && typeof req.body.userInput === 'string') { const CB = require('./retort/campaignBuilder'); CB.__creation = ((CB.__creation || '') + ' ' + req.body.userInput).slice(-2000); CB.setPlayerText('creation', CB.__creation); } } catch {}
  const currentRoom = sharedState.getRoomDungeon(sharedState.getLastCoords());
  const puzzleDefinition = currentRoom?.physicalPuzzle?.definition;
  const physicalPuzzleCommand = puzzleDefinition && PhysicalPuzzles.intent(req.body.userInput, puzzleDefinition);
  const districtCommand = currentRoom?.questWritings?.length && require('./retort/districtPressure').enabled() &&
    require('./assets/questWritings').districtCommand(currentRoom,req.body.userInput);
  let resolvePuzzleNarration;
  const puzzleNeedsNarration = new Promise(resolve => { resolvePuzzleNarration = resolve; });

  // Background process
  const task = (async () => {
    try {
      if (req.body && req.body.liveWorldState !== undefined) {
        sharedState.setLiveWorldState(req.body.liveWorldState);
      }
      const combatMode = sharedState.getCombatMode();
      console.log(`Starting retortWithUserInput for taskId ${taskId}`);
      let result = await retortWithUserInput(req.body.userInput, broadcast, combatMode, physicalPuzzleCommand ? {
        onPhysicalPuzzlePrepared: result => resolvePuzzleNarration(!result || result.completed)
      } : {});
      result=await require('./retort/recruitmentProgress').response(sharedState,populationService,result,broadcast);
      console.log(`retortWithUserInput completed for taskId ${taskId}:`, {
        responseChars: result.content?.length || 0, dialogue: (result.dialogue || []).map(row => row.speaker), actionOnly: !!result.actionOnly });
      Economy.refresh(sharedState);
      const questSceneOffer = QuestScenes.dialogueOffer(sharedState, req.body.userInput, result.dialogue);
      let updatedGameConsole = sharedState.getUpdatedGameConsole();
        if (!updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/)) {
            console.log('No coordinates in updatedGameConsole, adding default');
            updatedGameConsole = `Coordinates: X: 0, Y: 0, Z: 0\n${updatedGameConsole}`;
            sharedState.setUpdatedGameConsole(updatedGameConsole);
        }
      const combatCharactersString = sharedState.getCombatCharactersString();
      CampaignMemory.rememberRoomHistory(sharedState, req.body.userInput, result.content, updatedGameConsole, broadcast);
      if (!result.actionOnly) characterTraits.ensureTraitSpecsForConsole(updatedGameConsole, broadcast); // new actors only on narrative turns
      const roomNameDatabaseString = sharedState.getRoomNameDatabase(); // Add this
      const currentQuest = sharedState.getCurrentQuest(); // New: Include current quest
      const puzzleDungeon = physicalPuzzleCommand && sharedState.getRoomDungeon(sharedState.getLastCoords());
      const puzzleDelta = puzzleDungeon?.physicalPuzzle && currentRoom?.physicalPuzzle &&
        puzzleDungeon.physicalPuzzle.state?.revision > currentRoom.physicalPuzzle.state?.revision
        ? { runId: sharedState.getDungeonRunId(), geoKey: puzzleDungeon.geoKey, previousStamp: currentRoom._geometryStamp,
          geometryStamp: puzzleDungeon._geometryStamp, physicalPuzzle: puzzleDungeon.physicalPuzzle,
          cells: Object.fromEntries(puzzleDungeon.physicalPuzzle.fixtures.map(f => [f.key, puzzleDungeon.cells[f.key]])) } : null;
      const finalResult = { 
        ...(puzzleDelta ? { puzzleDelta } : {}),
        response: GameLogContent.withoutLootLists(result.content),
        updatedGameConsole, 
        combatCharactersString,
        roomNameDatabaseString, // Include in response
        currentQuest, // New
        imageUrl: result.imageUrl,
        musicArrangement: result.musicArrangement || null,
        npcDirectives: Array.isArray(result.npcDirectives) ? result.npcDirectives : [],
        population: result.population || null,
        dialogue: SidVoice.prefetch(result.dialogue || []),
        questSceneOffer,
        combatRoundOnly: !!(result.combatRoundOnly || result.actionOnly)
      };
      tasks.set(taskId, { 
        status: 'complete', 
        result: finalResult 
      });
      console.log(`Task ${taskId} completed:`, { responseChars: finalResult.response?.length || 0,
        consoleChars: updatedGameConsole.length, rosterChars: combatCharactersString?.length || 0, roomDatabaseChars: roomNameDatabaseString?.length || 0 });
    } catch (err) {
      console.error('Background task error for taskId ' + taskId + ':', err);
      let recovery = null;
      try { recovery = require('./retort/roomTravelRecovery').recover(sharedState, travelAttempt); }
      catch (error) { console.error('[RoomTravelRecovery]', error.message); }
      if (recovery) console.info('[RoomTravelRecovery]', JSON.stringify({ runId: recovery.runId, geoKey: recovery.geoKey, reason: err.code || 'entry-failed' }));
      tasks.set(taskId, { status: 'error', result: err.message, ...(recovery ? { recovery } : {}) });
    } finally {
      actionDice.end();
      inputTaskInFlight = false;
      resolvePuzzleNarration(false);
      // The stream is a wake-up signal; the existing task receipt remains the
      // source of the result, including recoveries and errors.
      broadcast({ type: 'command_ready', taskId, runId: sharedState.getDungeonRunId() });
      scheduleQuestStepHandoff();
    }
  })();

  // Reuse the client's existing inline-result handler only for recognized physical controls.
  // Room generation and all other commands retain the long-running background/polling path.
  if (districtCommand || physicalPuzzleCommand && !await puzzleNeedsNarration) {
    await task;
    const completed = tasks.get(taskId);
    if (completed.status === 'complete') {
      pendingCommandReceipts.delete(taskId);
      tasks.delete(taskId);
      return res.json({ completedStartResult: completed.result });
    }
  }
  res.status(202).json({ taskId }); // Immediate return
});

// New endpoint: Client calls this after the user clicks "Save" on the character sprite review menu.
// This tells the Retort session "the player has finalized their starting character (with sprite) â€” now proceed with dungeon generation".
app.post('/startGameWithCharacter', async (req, res) => {
  if (!req.body?.character || typeof req.body.character !== 'object' || Array.isArray(req.body.character))
    return res.status(400).json({ error: 'Missing starting character.' });
  try {
    // A finalized character after permanent game over starts a new run, not the old startup receipt.
    if (!inputTaskInFlight && CombatLife.status(sharedState).gameOver) startupTasks.clear();
    const existing = startupTasks.find(req.body, sharedState.getDungeonRunId());
    if (existing) return res.status(202).json({ taskId: existing.taskId, joined: true });
  } catch (error) { return res.status(409).json({ error: error.message }); }
  // world1 HOMEBREW: a homebrew world never loads the Children of the Grave PREMADE menu choices (1/2). Names the player types are never
  // filtered, renamed or rejected (a player may call their character Mortacia); they are registered as player text so translation leaves them alone.
  try { if (typeof require === 'function' && WorldFlags.on('HOMEBREW') && require('./retort/settingLayer').current()) { const b = req.body || {};
    if (b.choice === '1' || b.choice === '2') return res.status(409).json({ error: `homebrew world: Children of the Grave premades are disabled (choice ${b.choice}); create a party (3)` });
    require('./retort/campaignBuilder').setPlayerText('party', [b.character?.Name, b.character?.name, ...(Array.isArray(b.npcs) ? b.npcs.flatMap(n => [n?.Name, n?.name]) : [])]); } } catch {}
  if (inputTaskInFlight) return res.status(409).json({ error: 'Finish the pending action before starting another game.' });
  if (!req.body?.character || typeof req.body.character !== 'object') return res.status(400).json({ error: 'Missing starting character.' });
  const { taskId } = startupTasks.begin(req.body);
  inputTaskInFlight = true;

  (async () => {
    try {
      const combatMode = sharedState.getCombatMode();
      const characterData = req.body.character; // The finalized PC with sprite.dataUrl etc.
      const partyNpcData = Array.isArray(req.body.npcs) ? req.body.npcs : [];
      const incomingCombatCharacters = Array.isArray(req.body.combatCharacters) ? req.body.combatCharacters : null;

      console.log(`[Server] Starting game with finalized character:`, characterData?.Name || characterData?.name);
      const runId = sharedState.beginDungeonRun();
      startupTasks.bind(taskId, runId);
      actionDice.setPaused(false);
      roomDatabaseReceiver.reset();
      broadcast({ type: 'dungeonRun', runId });

      // Store the finalized character (with sprite) so the Retort flow and client can access it
      sharedState.setCurrentPC(characterData);

      // CRITICAL: clear the character generation phase guard so /processInput7 and normal flow unblock
      // (prevents "Blocked /processInput7 â€” still in character generation phase" after Save).
      sharedState.setCharacterGenerationInProgress(false);
      sharedState.setPendingCharacterForReview(null);

      // Seed combatCharactersString (and thus per-room party/combat slots) from the saved PC right now.
      // Combat already supports sprite.dataUrl billboards (25px) + add/remove party functions; this
      // puts the starting character into the same slots the later dungeon/combat code expects instead of [].
      const pcForCombat = {
        name: characterData.Name || characterData.name || 'Player',
        type: 'pc',
        sprite: characterData.sprite || null
      };
      const seededCombatRoster = incomingCombatCharacters && incomingCombatCharacters.length
        ? incomingCombatCharacters
        : [
            pcForCombat,
            ...partyNpcData.map(npc => ({
              name: npc.Name || npc.name || 'Party NPC',
              type: 'npc',
              sprite: npc.sprite || null
            }))
          ];
      sharedState.setCombatCharactersString(JSON.stringify(seededCombatRoster));
      console.log('[Server] Seeded combatCharactersString from saved starting character (prevents empty [] after Save)');

      // Broadcast that the character has been finalized (client can react if needed)
      broadcast({ type: 'characterFinalized', character: characterData });

      // Format the PC stats exactly like the original client-side createMortacia / createSuzerain flow
      // so they appear in the "game console" (above the prompt) using the original methodology.
      // Seed the updatedGameConsole with the PC stats so the main console display (and the LLM prompt)
      // includes them above the prompt, exactly as the last-known-good 1/2 path in chatbotprocessinput did.
      const startupSetting = typeof require === 'function' && WorldFlags.on('HOMEBREW') ? require('./retort/settingLayer').current() : null;
      const initialWorld = buildInitialWorldConsole(req.body.initialState, startupSetting);
      { const Setting = typeof require === 'function' ? require('./retort/settingLayer') : null, b = Setting && WorldFlags.on('HOMEBREW') ? Setting.current() : null;
        if (b) { // world1 HOMEBREW: the first room comes from the world's bible, never the Children of the Grave Ruined Temple Entrance.
          const room = Setting.firstRoom(b), db = JSON.parse(initialWorld.roomNameDatabaseString); const cell = db['0,0,0'] ||= {};
          Object.assign(cell, { name: room.name, description: room.description, setting: b }); delete cell.complexId;
          Setting.applyStartRoom(cell,b);
          initialWorld.roomNameDatabaseString = JSON.stringify(db);
          initialWorld.console = initialWorld.console.replace(/^Room Name:.*$/m, `Room Name: ${room.name}`).replace(/^Room Description:.*$/m, `Room Description: None`);
          console.log(`[Server] Homebrew start: ${b.name} -> first room "${room.name}"`); } }
      sharedState.setRoomNameDatabase(initialWorld.roomNameDatabaseString);
      sharedState.setPersonalNarrative('');
      sharedState.setUpdatedGameConsole(buildInitialGameConsole(initialWorld.console, characterData, partyNpcData));
      if (typeof require === 'function') await require('./retort/genreAbilities').ensure(sharedState);
      Economy.start(sharedState, characterData, partyNpcData);
      tasks.get(taskId).phase = 'party-profiles';
      const profiles = typeof generatePartyCharacterProfiles === 'function' ? await startupTasks.track(taskId,
        () => generatePartyCharacterProfiles([characterData, ...partyNpcData], runId)) : [];
      if (profiles.length) CampaignMemory.rememberProfiles(sharedState, profiles, broadcast);
      if (profiles.length) {
        const profileRoster = JSON.parse(sharedState.getCombatCharactersString() || '[]');
        for (const actor of profileRoster) actor.originProfile = profiles.find(profile => profile.name === actor.name);
        sharedState.setCombatCharactersString(JSON.stringify(profileRoster));
      }

      // We send a special internal command to retortWithUserInput so it knows to skip the normal start menu
      // and use the provided character directly, then begin dungeon generation.
      const specialInput = `__START_WITH_CHARACTER__${JSON.stringify(characterData)}`;

      tasks.get(taskId).phase = 'first-room';
      const result = await startupTasks.track(taskId, () => retortWithUserInput(specialInput, broadcast, combatMode));
      CampaignMemory.rememberRoomHistory(sharedState, '', result.content, sharedState.getUpdatedGameConsole(), broadcast);
      Economy.refresh(sharedState);

      let updatedGameConsole = sharedState.getUpdatedGameConsole();
      if (!updatedGameConsole.match(/Coordinates: X: (-?\d+), Y: (-?\d+), Z: (-?\d+)/)) {
        updatedGameConsole = `Coordinates: X: 0, Y: 0, Z: 0\n${updatedGameConsole}`;
        sharedState.setUpdatedGameConsole(updatedGameConsole);
      }

      const combatCharactersString = sharedState.getCombatCharactersString();
      const roomNameDatabaseString = sharedState.getRoomNameDatabase();
      const currentQuest = sharedState.getCurrentQuest();

      const finalResult = {
        response: (result && result.content) || `The game begins in the ${(/^Room Name: (.*)$/m.exec(updatedGameConsole) || [])[1] || 'first room'}...`,
        updatedGameConsole,
        combatCharactersString,
        roomNameDatabaseString,
        currentQuest,
        imageUrl: (result && result.imageUrl) || null,
        musicArrangement: (result && result.musicArrangement) || null,
        population: result.population || null,
        dialogue: SidVoice.prefetch(result.dialogue || []),
        characterConfirmed: true
      };

      tasks.set(taskId, { ...tasks.get(taskId), status: 'complete', phase: 'complete', result: finalResult });
    } catch (err) {
      console.error('startGameWithCharacter error:', err);
      tasks.set(taskId, { ...tasks.get(taskId), status: 'error', result: err.message, canResume: false });
    } finally {
      actionDice.end();
      inputTaskInFlight = false;
    }
  })();

  res.status(202).json({ taskId });
});

// Dedicated endpoint to begin the isolated character generation phase.
// This triggers a *focused* Retort-assisted character + sprite generation
// BEFORE the main dungeon creation logic ever runs.
app.post('/beginCharacterGeneration', async (req, res) => {
  if (inputTaskInFlight) return res.status(409).json({ error: 'Finish the pending action before creating another character.' });
  startupTasks.clear();
  const taskId = Date.now().toString();
  tasks.set(taskId, { status: 'processing', result: null });

  (async () => {
    try {
      const choice = req.body.choice; // "1", "2", or "3"
      console.log(`[Server] Beginning isolated character generation phase for choice: ${choice}`);

      sharedState.setCharacterGenerationInProgress(true);

      // === 1. Roll the base character stats first ===
      // Prefer the exact character rolled by client createMortacia/createSuzerain (verbatim from game.js)
      // so that HP roll, Attack etc match what was shown immediately on 1/2 press. Pass via {choice, character}.
      let baseCharacter;
      const passedChar = req.body && req.body.character;
      if (passedChar && passedChar.Name) {
        baseCharacter = { ...passedChar };
        delete baseCharacter.sprite; // fresh sprite will be attached by generateFull
      } else if (choice === '1') {
        const initialHP = 120 + Math.floor(Math.random() * 20) + 1;
        baseCharacter = {
          Name: 'Mortacia',
          Sex: 'Female',
          Race: 'Goddess',
          Class: 'Assassin-Fighter-Necromancer-Goddess',
          Level: 50,
          XP: 18816000,
          AC: 13,
          HP: initialHP,
          MaxHP: initialHP,
          Equipped: { Weapon: null, Armor: null, Shield: null, Other: null },
          Attack: 12,
          Damage: '2d6+8',
          Armor: 0,
          Magic: 15
        };
      } else if (choice === '2') {
        const initialHP = 80 + Math.floor(Math.random() * 20) + 1;
        baseCharacter = {
          Name: 'Suzerain',
          Sex: 'Male',
          Race: 'Human',
          Class: 'Knight of Atinus',
          Level: 15,
          AC: 11,
          XP: 168000,
          HP: initialHP,
          MaxHP: initialHP,
          Equipped: { Weapon: null, Armor: null, Shield: null, Other: null },
          Attack: 4,
          Damage: '1d10+3',
          Armor: 0,
          Magic: 2
        };
      } else {
        baseCharacter = {
          Name: 'Adventurer',
          Sex: 'Male',
          Race: 'Human',
          Class: 'Fighter',
          Level: 1,
          HP: 10 + Math.floor(Math.random() * 10) + 1,
          MaxHP: 10,
          AC: 10,
          Equipped: { Weapon: null, Armor: null, Shield: null, Other: null }
        };
      }

      // === 2. Use the dedicated focused Retort helper (defined in retortWithUserInput.js)
      // to let the LLM act as the "prefab component artist".
      // LLM only chooses body types/poses from the documented catalog (skull_crest, flowing_robe, striding_boots, scythe_long, flowing_cape etc).
      // Renderer assembles pre-mapped old-school components (Epyx stride, small head+feature, fluid folds).
      // It takes the rolled baseCharacter and returns a full character object
      // with a creative LLM-influenced spriteSpec + rendered dataUrl. Never grid/ASCII.
      const { generateFullCharacterWithRetortSprite } = require('./retort/retortWithUserInput.js');
      const fullCharacter = await generateFullCharacterWithRetortSprite(baseCharacter);

      // fullCharacter now comes from the dedicated Retort helper (LLM-influenced spriteSpec + rendered sprite)
      sharedState.setPendingCharacterForReview(fullCharacter);

      // Broadcast via the existing SSE so the client can show the review menu immediately
      broadcast({
        type: 'characterGenerationStarted',
        choice,
        character: fullCharacter,
        message: 'Character stats rolled and sprite generated by server. Review and Save or Reroll.'
      });

      const result = {
        status: 'character-ready-for-review',
        character: fullCharacter,
        taskId
      };

      tasks.set(taskId, { status: 'complete', result });
    } catch (err) {
      console.error('beginCharacterGeneration error:', err);
      sharedState.setCharacterGenerationInProgress(false);
      sharedState.setPendingCharacterForReview(null);
      tasks.set(taskId, { status: 'error', result: err.message });
    }
  })();

  res.status(202).json({ taskId });
});

// Lightweight reroll for the review menu: keep the same stats, ask the LLM artist for a fresh creative spriteSpec.
app.post('/rerollCharacterSprite', async (req, res) => {
  try {
    const base = req.body && req.body.character ? req.body.character : req.body;
    if (!base || !base.Name) {
      return res.status(400).json({ error: 'character with Name etc. required' });
    }

    // Strip any previous sprite so we get a brand new one
    const cleanBase = { ...base };
    delete cleanBase.sprite;

    const { generateFullCharacterWithRetortSprite } = require('./retort/retortWithUserInput.js');
    const updated = await generateFullCharacterWithRetortSprite(cleanBase);

    // Broadcast so any listeners (if needed) can react, though the review menu will use the direct response
    broadcast({
      type: 'characterSpriteRerolled',
      character: updated
    });

    res.json({ character: updated });
  } catch (err) {
    console.error('rerollCharacterSprite error:', err);
    res.status(500).json({ error: err.message || 'reroll failed' });
  }
});

app.post('/clearCharacterGenerationPhase', (req, res) => {
  try {
    sharedState.setCharacterGenerationInProgress(false);
    sharedState.setPendingCharacterForReview(null);
    console.log('[Server] Cleared character generation phase by request.');
    res.json({ ok: true });
  } catch (err) {
    console.error('clearCharacterGenerationPhase error:', err);
    res.status(500).json({ ok: false, error: err.message || 'clear failed' });
  }
});

// Poll endpoint

app.get('/poll-task2/:taskId', (req, res) => {
  const task = tasks.get(req.params.taskId);
  if (!task) {
    console.log(`Task not found for taskId ${req.params.taskId}`);
    return res.status(404).json({ error: 'Task not found' });
  }
  if (task.status === 'complete' || task.status === 'error') {
    console.log(`Returning task ${req.params.taskId} with status ${task.status}`);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(task);
    if (!task.startup) {
      tasks.delete(req.params.taskId); // Startup receipts survive a dropped completion poll/reconnect.
      pendingCommandReceipts.delete(req.params.taskId);
    }
  } else {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({ status: 'processing' });
  }
});

app.post('/updateState7', async (req, res) => {
    if (inputTaskInFlight || (typeof actionDice !== 'undefined' && actionDice.active)) {
      const activeDice = !!(typeof actionDice !== 'undefined' && actionDice.active);
      const code = activeDice ? 'STATE_SYNC_ACTION_ACTIVE' : 'STATE_SYNC_BUSY';
      console.warn('[StateSyncRejected]', JSON.stringify({ status: 409, reason: code, retryable: !activeDice || !!req.body.localExitUnlock }));
      return res.status(409).json({ error: 'Cannot replace state during an action.', code, retryable: !activeDice || !!req.body.localExitUnlock });
    }
    if (req.body.localExitUnlock) {
      try {
        const receipt = require('./retort/adjudicationState').applyLocalExitUnlock(sharedState, req.body.localExitUnlock);
        console.info('[LocalStateSync]', JSON.stringify({ type: 'exit-unlocked', ...receipt }));
        return res.json({ localExitUnlock: receipt });
      } catch (error) {
        return res.status(error.code === 'LOCAL_UNLOCK_STALE' ? 409 : 400)
          .json({ error: error.message, code: error.code || 'LOCAL_UNLOCK_REJECTED', retryable: false });
      }
    }
    const { personalNarrative, updatedGameConsole, roomNameDatabaseString, combatCharactersString, combatMode, dungeonTestingMode, currentQuest, liveWorldState } = req.body; // New: currentQuest
    let roomSync;
    try {
      roomSync = roomDatabaseReceiver.apply(req.body, sharedState.getRoomNameDatabase());
    } catch (error) {
      const status = error.code === 'ROOM_DATABASE_SYNC_REQUIRED' ? 409 : 400;
      console.warn('[StateSyncRejected]', JSON.stringify({ status, reason: error.code || 'invalid-room-database' }));
      return res.status(status).json({ error: error.message, code: error.code });
    }

    let consoleSnapshot, roomSnapshot, rosterSnapshot = combatCharactersString;
    try {
      if (updatedGameConsole !== undefined && typeof updatedGameConsole !== 'string') throw Error('The game console must be text.');
      if (updatedGameConsole !== undefined) consoleSnapshot = Economy.preserveInventory(sharedState.getUpdatedGameConsole(), updatedGameConsole, sharedState.getRoomNameDatabase());
      if (roomSync?.json !== undefined) roomSnapshot = Economy.preserve(sharedState.getRoomNameDatabase(), roomSync.json);
      if (roomSnapshot !== undefined && typeof SecretDoors !== 'undefined') roomSnapshot = SecretDoors.preserve(sharedState.getRoomNameDatabase(), roomSnapshot);
  if (roomSnapshot !== undefined && typeof RoomHazards !== 'undefined') roomSnapshot = RoomHazards.preserve(sharedState.getRoomNameDatabase(), roomSnapshot);
      if (typeof SpellSystem !== 'undefined') {
        const protectedSpells = SpellSystem.preserve(sharedState, consoleSnapshot, roomSnapshot);
        consoleSnapshot = protectedSpells.text; roomSnapshot = protectedSpells.database;
      }
      if (typeof CombatLife !== 'undefined') {
        const life = CombatLife.preserve(sharedState, consoleSnapshot, roomSnapshot, rosterSnapshot);
        consoleSnapshot = life.text; roomSnapshot = life.database; rosterSnapshot = life.roster;
      }
      if (combatCharactersString !== undefined) {
        rosterSnapshot = Economy.preserveFavorRoster?.(sharedState,rosterSnapshot) ?? rosterSnapshot;
        Economy.validateDivineRoster?.(rosterSnapshot);
      }
    } catch (error) { return res.status(400).json({ error: 'Invalid economy state: ' + error.message }); }
    if (personalNarrative !== undefined) sharedState.setPersonalNarrative(personalNarrative);
    if (consoleSnapshot !== undefined) sharedState.setUpdatedGameConsole(consoleSnapshot);
    if (roomSnapshot !== undefined) sharedState.setRoomNameDatabase(roomSnapshot);
    if (combatCharactersString !== undefined) {
        sharedState.setCombatCharactersString(rosterSnapshot);
        console.log('Combat roster synchronized:', { payloadChars: combatCharactersString?.length || 0 });
    }
    if (combatMode !== undefined) {
        sharedState.setCombatMode(combatMode); // Update combatMode
        console.log("Updated combatMode:", combatMode); // Debug log
    }
    if (dungeonTestingMode !== undefined) {
        sharedState.setDungeonTestingMode(dungeonTestingMode);
        console.log("Updated dungeonTestingMode:", dungeonTestingMode);
    }
    if (currentQuest !== undefined) {
        sharedState.setCurrentQuest(currentQuest); // New: Update currentQuest
        console.log("Updated currentQuest:", currentQuest); // Debug log
    }
    if (liveWorldState !== undefined) {
        sharedState.setLiveWorldState(liveWorldState);
    }
    const economyUpdate = Economy.refresh(sharedState);
    const spellUpdate = typeof SpellSystem !== 'undefined' ? SpellSystem.synchronize(sharedState) : null;

    const coordinates = String(updatedGameConsole || '').match(/Coordinates:\s*X:\s*(-?\d+),\s*Y:\s*(-?\d+),\s*Z:\s*(-?\d+)/);
    const geoKey = coordinates ? `${coordinates[1]},${coordinates[2]},${coordinates[3]}` : null;
    console.info('[StateSyncAccepted]', JSON.stringify({ geoKey, bytes: Number(req.get('Content-Length')) || null,
      roomDatabaseMode: roomSync?.mode || 'unchanged', changedRooms: roomSync?.changedRooms || 0 }));
    res.json({ message: 'State updated successfully', geoKey, roomDatabaseSyncToken: roomSync?.token,
      ...(economyUpdate?.changed ? { economyResult: economyStateEvent(geoKey, economyUpdate) } : {}),
      ...(spellUpdate?.changed ? { spellResult: spellStateEvent(geoKey, { content: '' }, true) } : {}) });
    // Revisit pre-render: the client syncs the new room's coordinates before the turn runs. If that room already has a
    // saved song (no LLM needed) and it is not in a slot, render it into the free slot now and announce it; the browser
    // queues it and switches when the room is on screen. The turn's own render then reuses the slot.
    if (geoKey) setImmediate(() => prepareRoomSong(geoKey));
});

// NEW: Endpoint to get room music JSON by coordinates
app.get('/get-room-music', (req, res) => {
  const { coords } = req.query; // Expect ?coords=x,y,z
  if (!coords) return res.status(400).json({ error: 'Missing coords' });
  const [x, y, z] = coords.split(',').map(n => parseInt(n) || 0);
  const coordsObj = { x, y, z };
  const music = sharedState.getRoomMusic(coordsObj);
  // runId lets the browser ignore songs cached in IndexedDB by an earlier run (every run composes fresh music)
  res.json({ music, runId: sharedState.getDungeonRunId() });
});

// NEW: Endpoint to set room music JSON by coordinates
app.post('/set-room-music', (req, res) => {
  const { coords, musicJson } = req.body;
  if (!coords || !musicJson) return res.status(400).json({ error: 'Missing coords or musicJson' });
  const [x, y, z] = coords.split(',').map(n => parseInt(n) || 0);
  const coordsObj = { x, y, z };
  sharedState.setRoomMusic(coordsObj, musicJson);
  res.json({ status: 'success' });
});

app.post('/music/commit', async (req, res) => {
  try {
    const { coords, musicJson } = req.body || {};
    if (!coords) return res.status(400).json({ error: 'Missing coords' });

    const [x, y, z] = String(coords).split(',').map(n => parseInt(n) || 0);
    const coordsObj = { x, y, z };
    const key = `${x},${y},${z}`;

    // Prefer provided JSON; else load from sharedState
    const arrangement = musicJson || sharedState.getRoomMusic(coordsObj);
    if (!arrangement) return res.status(404).json({ error: `No music JSON for ${key}` });

    const playback = LiveRoomMusic.prepare(arrangement,{coords:key,runId:sharedState.getDungeonRunId()});
    // The browser executes the SID; preparing music no longer creates a room WAV.
    const token = Date.now();
    // SFX pass: the LLM's ambience tags ride along so the browser can start the room's ambient loops.
    const ambience = Array.isArray(arrangement.ambience) ? arrangement.ambience : null;
    broadcast({ ...playback, type: 'roomMusicReady', coords: key, token, ambience });

    return res.json({ ...playback, ok: true, coords: key, ambience });
  } catch (err) {
    console.error('POST /music/commit error:', err);
    res.status(500).json({ error: String(err && err.message || err) });
  }
});

function prepareRoomSong(geoKey) {
  try {
    const [x, y, z] = geoKey.split(',').map(Number);
    const song = sharedState.getRoomMusic({ x, y, z });
    if (!song || MusicSlots.find(geoKey)) return;
    if (MusicSlots.latest().playing && MusicSlots.state.holds[MusicSlots.state.playing] === geoKey) return;
    const playback=LiveRoomMusic.prepare(song,{coords:geoKey,runId:sharedState.getDungeonRunId()});
    console.log(`[music] prepared saved SID for revisit ${geoKey}`);
    broadcast({ ...playback, type: 'roomMusicUpdated', coords: geoKey, isNew: true, ambience: Array.isArray(song.ambience) ? song.ambience : null });
  } catch (err) { console.warn('[music] revisit SID preparation failed:', err && err.message); }
}

// Two-slot room music: the browser reports which slot it is playing, and asks for the latest song on page load.
app.post('/music/now-playing', (req, res) => {
  MusicSlots.setPlaying(String((req.body && req.body.slot) || ''));
  res.json({ ok: true, ...MusicSlots.latest() });
});
app.get('/music/latest', (req, res) => res.json(MusicSlots.latest()));

app.get('/get-room-dungeon', (req, res) => {
  const { coords } = req.query; // ?coords=x,y,z
  if (!coords) return res.status(400).json({ error: 'Missing coords' });
  const [x, y, z] = coords.split(',').map(n => parseInt(n) || 0);
  const busy = inputTaskInFlight || npcAutonomyTickInFlight || actionDice.active || [...tasks.values()].some(t => t.status === 'processing');
  const dungeon = busy ? sharedState.getRoomDungeon({ x, y, z }) :
    require('./retort/porticoUpgrade').prepareRoom(sharedState, `${x},${y},${z}`, { finalize: finalizeRoomDungeon });
  res.json({ dungeon: dungeon || null,floorToken:require('./retort/hostLocalFloors').token(sharedState),floorContext:sharedState.getActiveCityFloor() });
});

// DISABLED: the 45s "space weather" / dungeon sim reports (runNpcAutonomyTick + broadcast) were causing Objects in Room to respawn after equipping/taking items (despite guards in retort).
// The client-driven 45s via chatbotprocessinput('') was also disabled for the same reason.
// Re-enable only if autonomous background narrative + NPC movement routines are desired again.
// setInterval(async () => {
//   if (npcAutonomyTickInFlight) return;
//   if (sharedState.isCharacterGenerationInProgress && sharedState.isCharacterGenerationInProgress()) return;
//   if (!sharedState.getLiveWorldState || !sharedState.getLiveWorldState()) return;

//   npcAutonomyTickInFlight = true;
//   try {
//     const update = await runNpcAutonomyTick();
//     if (update && (update.summary || (Array.isArray(update.dialogue) && update.dialogue.length) || (Array.isArray(update.routines) && update.routines.length))) {
//       broadcast({ type: 'npcAutonomyUpdate', update });
//     }
//   } catch (err) {
//     console.error('[NPC Autonomy] Loop tick failed:', err);
//   } finally {
//     npcAutonomyTickInFlight = false;
//   }
// }, NPC_AUTONOMY_TICK_MS);

app.use(gameJsonErrorHandler);

require('./saveGames').install(app, { state: sharedState,
  isBusy: () => inputTaskInFlight || npcAutonomyTickInFlight || [...tasks.values()].some(t => t.status === 'processing'),
  onRestored: checkpoint => { roomDatabaseReceiver.reset(); tasks.clear(); pendingCommandReceipts.clear(); MusicSlots.reset(); lastAutonomyAt = 0;
    require('./retort/porticoUpgrade').prepareRoom(sharedState, checkpoint.roomKey, { finalize: finalizeRoomDungeon,
      player: checkpoint.browser.position, actors: checkpoint.browser.data.combatCharacters });
    const population = sharedState.getRoomPopulation(checkpoint.roomKey);
    if (population) population.dialogueResumePending = true;
    SidMode.set(checkpoint.settings.sidMode);
    prepareRoomSong(checkpoint.roomKey);
    const audio = MusicSlots.latest();
    if (sharedState.getRoomMusic(sharedState.getLastCoords()) && !audio.sid) throw Error('Room music compiler did not produce a SID.');
    return audio; }
});

const lifecycle = require('./serverLifecycle').install(app, { port, host, state: sharedState, dice: actionDice, ownership: processOwner,
  isBusy: () => inputTaskInFlight || npcAutonomyTickInFlight || [...tasks.values()].some(t => t.status === 'processing'),
  beforeClose: async () => {
    for (const client of clients.slice()) client.res.end();
    const cleanup = await Promise.allSettled([
      require('./retort/roomBuildQueue').close(sharedState), require('./retort/websiteAi').service().close(),
      require('./retort/pcModelHost').close(), SidVoice.close(),
      require('./retort/audioPalette').close(), require('./retort/memorySemantic').close()
    ]);
    for (const result of cleanup) if (result.status === 'rejected') console.error('[ServerShutdown]', result.reason?.message);
    console.info('[GameProcesses]', JSON.stringify({ phase: 'work-cancelled', ownerPid: process.pid }));
  },
  flush: () => serverLog?.close()
});
if (desktopToken) process.once('disconnect', () => lifecycle.shutdown('desktop-disconnected'));
lifecycle.listen();

module.exports = { broadcast };
