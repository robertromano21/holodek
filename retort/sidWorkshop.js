'use strict';
const { randomUUID } = require('node:crypto');
const { BASE_GENRES, GENRES } = require('./settingLayer');
const Diagnostics = require('./workshopDiagnostics');
const auditionGenres=(genres=GENRES)=>['cotg',...genres];

function genreOptions() {
  return auditionGenres(BASE_GENRES).map(genre => {
    const label = genre === 'cotg' ? 'Children of the Grave' :
      genre.replace(/(^|-)([a-z])/g, (_, separator, letter) => separator + letter.toUpperCase());
    return `<option value="${genre}">${label}</option>`;
  }).join('');
}

function localRequest(req) {
  const address = req.socket?.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return false;
  const origin = req.get('Origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.get('Host'); }
  catch { return false; }
}

function createHandler({ compose, archive }) {
  let generating = false;
  const recent = [];
  return async (req, res) => {
    if (!localRequest(req)) return res.status(403).json({ error: 'SID generation is available only from the local workshop.' });
    const description = String(req.body?.description || '').trim();
    const genre = req.body?.genre ?? '';
    if (genre !== '' && !auditionGenres().includes(genre)) return res.status(400).json({ error: 'Choose a supported genre.' });
    if (!description) return res.status(400).json({ error: 'Enter a room description.' });
    if (generating) return res.status(409).json({ error: 'A SID composition is already being generated. Wait for it to finish.' });
    const runId = randomUUID(), start = Date.now(), trace = { request: runId, genre, session: Diagnostics.sessionId(req.body?.session) };
    generating = true;
    Diagnostics.write('sid', { ...trace, phase: 'composition_started', descriptionChars: description.length });
    try {
      const context=genre==='cotg'?{campaign:'cotg',genre:'dark-fantasy'}:genre?{campaign:'homebrew',genre}:{};
      const song = await compose({ description, context, roomKey: 'workshop-' + runId.slice(0, 8), runId, recent: recent.slice() });
      const saved = archive(song, { source: 'sid-workshop', description, ...context });
      recent.push({ roomKey: runId, song });
      if (recent.length > 8) recent.shift();
      const room = song.plan?.themes?.find(theme => theme.role === 'room');
      const ending = song.plan?.themes?.at(-1)?.codaHarmony;
      Diagnostics.write('sid', { ...trace, phase: 'composition_ready', elapsedMs: Date.now() - start,
        archive: saved.id, seconds: saved.manifest.seconds, composerVersion: song.composition?.version });
      return res.json({ id: saved.id, title: song.title, seconds: saved.manifest.seconds, style: song.composition?.acceptedPlan?.style,
        composerVersion: song.composition?.version, compositionSource: song.composition?.source,
        ...(song.composition?.musicDirection ? { musicDirection: song.composition.musicDirection } : {}),
        ...(room?.harmonicPhrases ? { harmony: { phrases: room.harmonicPhrases, ending } } : {}) });
    } catch (error) {
      Diagnostics.write('sid', { ...trace, phase: 'composition_failed', elapsedMs: Date.now() - start,
        causes: Diagnostics.summarizeError(error) }, true);
      return res.status(500).json({ error: error.message || 'SID generation failed.' });
    } finally {
      generating = false;
    }
  };
}

function install(app, express, { record }) {
  const runtime = require('./gameRetort').createRuntime({ log: () => {} });
  const composition = require('./sidComposition');
  const compose = options => runtime.run(runtime.retort($ => composition.generate($, options)), null, { shouldSaveToLog: false });
  app.get('/music/workshop-genres', (req,res) => res.json(auditionGenres()));
  app.post('/music/workshop-event', express.json({ limit: '1kb' }), Diagnostics.browserHandler('sid'));
  app.post('/music/generate-audition', express.json(), createHandler({ compose, archive: record }));
}

module.exports = { createHandler, install, genreOptions };
