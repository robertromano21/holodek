'use strict';
// Stereo additions for Audio Settings: list music-archive songs and compose a fresh level song after long stays.
const fs = require('node:fs'), path = require('node:path');
const Archive = require('./sidArchive');
const ID = /^[a-z0-9-]{1,80}-[a-f0-9]{16}$/;
const COORDS = /^(-?\d+),(-?\d+),(-?\d+)$/;

function localRequest(req) {
  const address = req.socket?.remoteAddress;
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return false;
  try {
    const host = req.headers?.host || '', base = new URL('http://' + host);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) return false;
    if (req.headers.origin && new URL(req.headers.origin).host !== base.host) return false;
  } catch { return false; }
  return true;
}

function listArchive(directory = Archive.DIRECTORY) {
  let catalog = [];
  try { catalog = JSON.parse(fs.readFileSync(path.join(directory, 'catalog.json'), 'utf8')); } catch { catalog = []; }
  const out = [];
  for (const row of Array.isArray(catalog) ? catalog : []) {
    const id = String(row?.id || '');
    if (!ID.test(id)) continue;
    const dir = path.join(directory, id);
    if (path.dirname(dir) !== path.resolve(directory) && path.dirname(dir) !== directory) continue;
    if (!fs.existsSync(path.join(dir, '8580.sid'))) continue;
    let manifest = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch {}
    const base = '/music-archive/' + id + '/';
    out.push({ id, title: row.title || manifest.title || id, createdAt: row.createdAt || manifest.createdAt || null,
      seconds: Number.isFinite(manifest.seconds) ? manifest.seconds : null, roomKey: manifest.context?.roomKey || null,
      variants: { '8580': base + '8580.sid', '10582': base + '10582.sid' } });
  }
  return out;
}

function roomInputs(state, key) {
  let db = {};
  try { db = JSON.parse(state.getRoomNameDatabase?.() || '{}'); } catch { db = {}; }
  const room = db[key] || {};
  const [x, y, z] = key.split(',').map(Number);
  const song = state.getRoomMusic?.({ x, y, z });
  let consoleText = '';
  try { consoleText = String(state.getUpdatedGameConsole?.() || ''); } catch {}
  const last = state.getLastCoords?.();
  const here = last && `${last.x},${last.y},${last.z}` === key;
  const fromConsole = here ? consoleText.match(/Room Description: ([^\n]+)/)?.[1]?.trim() : '';
  const description = fromConsole || [room.description, room.roomDescription, room.desc].find(v => typeof v === 'string' && v.trim()) ||
    song?.composition?.description || room.name || room.roomName || '';
  const population = state.getRoomPopulation?.(key);
  const monsters = Array.isArray(population) ? population : Array.isArray(population?.monsters) ? population.monsters :
    Array.isArray(room.monsters) ? room.monsters : [];
  return { description: String(description), monsters, roomName: room.name || room.roomName || song?.title || null };
}

function createComposer({ state, compose, describe } = {}) {
  let inFlight = null;
  return async function composeLevel(coords, runId) {
    if (inFlight) { const error = Error('A level song is already being composed.'); error.status = 409; throw error; }
    const current = state.getDungeonRunId?.();
    if (runId && current && runId !== current) { const error = Error('Adventure changed; level song skipped.'); error.status = 409; throw error; }
    const input = roomInputs(state, coords);
    inFlight = coords;
    try {
      const song = await compose({ description: input.description, monsters: input.monsters, roomKey: coords });
      if (!song || song.voices?.length !== 3) throw Error('Level song composition returned no complete score.');
      if (current && state.getDungeonRunId?.() !== current) { const error = Error('Adventure changed during composition.'); error.status = 409; throw error; }
      // Archive only: the room's own song, slots and live playback broadcasts are left untouched.
      const saved = song.archive?.id && ID.test(song.archive.id) ? { id: song.archive.id } : Archive.record(song, { roomKey: coords, runId: current, roomName: input.roomName, source: 'level-variation' });
      const playback = describe(song, { coords, runId: current });
      return { ...playback, archiveId: saved.id, title: song.title || input.roomName || saved.id, coords, levelVariation: true,
        compositionSource: song.composition?.source || null };
    } finally { inFlight = null; }
  };
}

function install(app, express, state, deps = {}) {
  const compose = deps.compose || (async ({ description, monsters, roomKey }) => {
    const runtime = require('./gameRetort').createRuntime({ background: true, log() {} });
    return runtime.run(runtime.retort($ => require('./roomMusicComposer').generate($, state, description, { roomDescription: description, monstersInRoom: monsters }, roomKey)),
      null, { shouldSaveToLog: false });
  });
  const describe = deps.describe || ((song, context) => require('./liveRoomMusic').describe(song, context));
  const composeLevel = createComposer({ state, compose, describe });
  app.get('/music/archive-list', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ tracks: listArchive(deps.directory) }); } catch (error) { res.status(500).json({ error: error.message }); }
  });
  app.get('/music/archive-track/:id', (req, res) => {
    const id = String(req.params.id || '');
    if (!ID.test(id)) return res.status(400).json({ error: 'Invalid archive id' });
    const track = listArchive(deps.directory).find(t => t.id === id);
    if (!track) return res.status(404).json({ error: 'Archive track not found' });
    res.json(track);
  });
  app.post('/music/level-variation', express.json({ limit: '2kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!localRequest(req)) return res.status(403).json({ error: 'Level songs are composed for the local game.' });
    const coords = String(req.body?.coords || '');
    if (!COORDS.test(coords)) return res.status(400).json({ error: 'Valid coords required' });
    try {
      const result = await composeLevel(coords, req.body?.runId ? String(req.body.runId) : '');
      console.info('[LevelVariation]', JSON.stringify({ coords, archiveId: result.archiveId, title: result.title, source: result.compositionSource }));
      res.json(result);
    } catch (error) {
      console.warn('[LevelVariation]', JSON.stringify({ coords, reason: error.message }));
      res.status(error.status || 503).json({ error: error.message });
    }
  });
  return { composeLevel };
}

module.exports = { install, listArchive, createComposer, roomInputs };
