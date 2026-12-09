'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Composition = require('./sidComposition');
const bounded = (value, limit) => (typeof value === 'string' ? value : JSON.stringify(value ?? '')).slice(0, limit);

function createRetryGate({ now = Date.now, cooldown = 30000 } = {}) {
  const failures = new Map(), key = (runId, roomKey) => `${runId}:${roomKey}`;
  return {
    canAttempt: (runId, roomKey) => (failures.get(key(runId, roomKey)) || 0) <= now(),
    failed(runId, roomKey) {
      failures.set(key(runId, roomKey), now() + cooldown);
      if (failures.size > 128) failures.delete(failures.keys().next().value);
    },
    succeeded: (runId, roomKey) => failures.delete(key(runId, roomKey))
  };
}
const retryGate = createRetryGate();

function contextFor(state, roomKey, monsters) {
  let db = state.getRoomNameDatabase?.() || {};
  try { if (typeof db === 'string') db = JSON.parse(db); } catch { db = {}; }
  const room = db[roomKey] || {}, pc = state.getCurrentPC?.();
  return {
    ...require('./settingLayer').roomMusicSetting(room, db['0,0,0']?.setting),
    roomName: room.name || room.roomName,
    ...(room.planarRealm ? { plane: { name: room.planarRealm.name, nature: bounded(room.planarRealm.nature, 700),
      population: bounded(room.planarRealm.population, 400),
      factions: (room.planarRealm.factions || []).map(f => ({ name: f.name, relation: f.relation })).slice(0, 3),
      gods: (room.planarRealm.gods || []).map(g => ({ name: g.name, relation: g.relation })).slice(0, 2) } } : {}),
    ...(Object.values(room.exits || {}).some(e => e?.kind === 'portal') ? { portal: { kind: 'purple-arch', returnable: true } } : {}),
    setting: bounded(room.campaignSetting || room.classification || {}, 1300),
    protagonist: pc ? { name: pc.name || pc.Name, class: pc.class || pc.Class } :
      bounded(String(state.getUpdatedGameConsole?.() || '').match(/(?:^|\n)PC:\s*\n([\s\S]*?)(?:\n\s*\n|$)/)?.[1] || 'Current selected party', 400),
    aspiration: bounded(state.getCurrentQuest?.() || state.getPersonalNarrative?.() || '', 1000),
    task: bounded(state.getActiveTask?.()?.description || state.getActiveTask?.()?.objective || '', 400),
    inhabitants: monsters.map(m => typeof m === 'string' ? m : m?.name || m?.Name || m?.type).filter(Boolean).slice(0, 8)
  };
}

function logComposition(song, context, directory = path.join(__dirname, '..', 'logs', 'music')) {
  const id = createHash('sha256').update(`${song.composition.runId}|${song.composition.roomKey}`).digest('hex').slice(0, 24);
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ recordedAt: new Date().toISOString(), title: song.title,
    context, composition: song.composition, arrangedPlan: song.plan, analysis: song.analysis }, null, 2));
  return file;
}

async function generate($, state, descriptionOrToken, monstersOrContext = {}, roomKey = '') {
  const input = monstersOrContext && !Array.isArray(monstersOrContext) ? monstersOrContext : {};
  const description = input.roomDescription || descriptionOrToken || '';
  const monsters = Array.isArray(monstersOrContext) ? monstersOrContext : input.monstersInRoom || [];
  const context = contextFor(state, roomKey, Array.isArray(monsters) ? monsters : []);
  const song = await Composition.generate($, { description, roomKey, context,
    runId: state.getDungeonRunId(), recent: state.getRecentRoomMusic?.(roomKey) || [] });
  try { logComposition(song, context); }
  catch (error) { console.warn('[SidCompositionLog]', JSON.stringify({ roomKey, reason: error.message })); }
  try {
    const saved=require('./sidArchive').record(song,{roomKey,runId:state.getDungeonRunId(),roomName:context.roomName});
    song.archive={id:saved.id,url:'/music-archive/'+saved.id+'/',variants:['8580.sid','10582.sid']};
  } catch(error) {
    song.archive={error:error.message};
    console.error('[SidArchiveFailure]',JSON.stringify({roomKey,reason:error.message}));
  }
  return song;
}
module.exports = { generate, contextFor, logComposition, createRetryGate, retryGate };
