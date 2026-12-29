'use strict';
// SID-to-WAV export, music-archive stereo playlist navigation, and the 10-minute same-level composer.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.join(__dirname, '..');
const X = require('../assets/sidWavExport.js');
const Converter = require('../retort/sidToWav');
const Stereo = require('../retort/musicArchiveStereo');
const Archive = require('../retort/sidArchive');

function archiveSong(chip = '10582') {
  const catalog = JSON.parse(fs.readFileSync(path.join(Archive.DIRECTORY, 'catalog.json'), 'utf8'));
  for (const row of catalog) {
    const file = path.join(Archive.DIRECTORY, row.id, chip + '.sid');
    if (fs.existsSync(file)) return { row, bytes: fs.readFileSync(file) };
  }
  throw Error('No archived SID found');
}

test('SID from music-archive renders to a valid, non-silent 16-bit PCM WAV', () => {
  const { bytes } = archiveSong('10582');
  const rendered = Converter.render(bytes, { seconds: 3, sampleRate: 44100, model: '10582' });
  const wav = Converter.wav(rendered.samples, rendered.sampleRate);
  const h = X.readWavHeader(wav);
  assert.equal(h.riff, 'RIFF'); assert.equal(h.wave, 'WAVE'); assert.equal(h.fmt, 'fmt '); assert.equal(h.data, 'data');
  assert.equal(h.format, 1); assert.equal(h.bitsPerSample, 16); assert.equal(h.channels, 1);
  assert.equal(h.sampleRate, 44100); assert.equal(h.blockAlign, 2); assert.equal(h.byteRate, 88200);
  assert.equal(h.dataBytes, rendered.samples.length * 2); assert.equal(h.riffSize, 36 + h.dataBytes);
  assert.equal(h.byteLength, 44 + h.dataBytes); assert.equal(rendered.samples.length, 3 * 44100);
  const stats = X.pcmStats(wav);
  assert.ok(stats.peak > 500, 'peak ' + stats.peak); assert.ok(stats.rms > 50, 'rms ' + stats.rms);
  assert.ok(rendered.samples.every(Number.isFinite));
  assert.ok(stats.peak <= 32767);
});

test('classic archive SID and browser encoder produce matching WAV layout', () => {
  const { bytes } = archiveSong('8580');
  const rendered = Converter.render(bytes, { seconds: 2, sampleRate: 44100, model: '8580' });
  const server = Buffer.from(Converter.wav(rendered.samples, rendered.sampleRate));
  const browser = Buffer.from(X.encodeWav([rendered.samples], rendered.sampleRate));
  assert.ok(server.equals(browser), 'browser encoder matches the server WAV encoder');
  const stereo = X.readWavHeader(X.encodeWav([rendered.samples, rendered.samples], 22050));
  assert.equal(stereo.channels, 2); assert.equal(stereo.blockAlign, 4); assert.equal(stereo.sampleRate, 22050);
  assert.equal(stereo.dataBytes, rendered.samples.length * 4);
});

test('filenames are sanitized from song titles and room names', () => {
  assert.equal(X.sanitizeFilename("Mordicar's Shroud Crypt"), 'mordicar-s-shroud-crypt.wav');
  assert.equal(X.sanitizeFilename('Eileithyia\u2019s Passage'), 'eileithyia-s-passage.wav');
  assert.equal(X.sanitizeFilename('Ruined Temple Entrance'), 'ruined-temple-entrance.wav');
  assert.equal(X.sanitizeFilename('../../etc/passwd'), 'etc-passwd.wav');
  assert.equal(X.sanitizeFilename(''), 'holodek-song.wav');
  assert.equal(X.sanitizeFilename('CON'), 'holodek-song.wav');
});

test('active track lookup covers archive SID, room SID, menu themes and nothing playing', () => {
  const archive = X.resolveActiveTrack({ sid: { url: '/music-archive/mordicar-s-shroud-crypt-175ef6d1fcded3a1/10582.sid?clock=2x', hasBytes: true, seconds: 607.48 } });
  assert.equal(archive.kind, 'sid'); assert.equal(archive.source, 'music-archive');
  assert.equal(archive.archiveId, 'mordicar-s-shroud-crypt-175ef6d1fcded3a1');
  assert.equal(archive.filename, 'mordicar-s-shroud-crypt.wav');
  const room = X.resolveActiveTrack({ sid: { url: '/music-archive/ruined-temple-entrance-0123456789abcdef/8580.sid', hasBytes: true, title: 'Ruined Temple Entrance' } });
  assert.equal(room.filename, 'ruined-temple-entrance.wav');
  const launch = X.resolveActiveTrack({ menu: { active: true, kind: 'launch', title: 'Launch Overture', hasBuffer: true }, sid: { url: '/music-archive/x-0123456789abcdef/8580.sid', hasBytes: true } });
  assert.equal(launch.kind, 'rendered'); assert.equal(launch.source, 'launch-theme'); assert.equal(launch.filename, 'launch-overture.wav');
  const review = X.resolveActiveTrack({ menu: { active: true, kind: 'review', title: null, hasBuffer: true } });
  assert.equal(review.source, 'character-theme'); assert.equal(review.filename, 'character-theme.wav');
  const legacy = X.resolveActiveTrack({ media: { url: '/sid/room_A.wav' }, songTitle: 'Grave Whisper' });
  assert.equal(legacy.kind, 'media'); assert.equal(legacy.filename, 'grave-whisper.wav');
  assert.equal(X.resolveActiveTrack({ menu: { active: false, hasBuffer: true } }), null);
});

test('playlist prev/next navigation wraps and the window follows the active track', () => {
  const rows = X.normalizeCatalog(JSON.parse(fs.readFileSync(path.join(Archive.DIRECTORY, 'catalog.json'), 'utf8')));
  assert.ok(rows.length > 10);
  const mid = rows[5].id;
  assert.equal(X.stepTrack(rows, mid, 1).id, rows[6].id);
  assert.equal(X.stepTrack(rows, mid, -1).id, rows[4].id);
  assert.equal(X.stepTrack(rows, rows[rows.length - 1].id, 1).id, rows[0].id);
  assert.equal(X.stepTrack(rows, rows[0].id, -1).id, rows[rows.length - 1].id);
  assert.equal(X.stepTrack(rows, null, 1).id, rows[0].id);
  assert.equal(X.stepTrack([], null, 1), null);
  const win = X.playlistWindow(rows, mid, 7);
  assert.equal(win.length, 7); assert.equal(win.filter(r => r.active).length, 1); assert.equal(win.find(r => r.active).id, mid);
  const merged = X.mergePlaylist([{ id: 'fresh-level-song-aaaaaaaaaaaaaaaa', title: 'Fresh' }, { id: '../evil', title: 'bad' }], rows);
  assert.equal(merged[0].id, 'fresh-level-song-aaaaaaaaaaaaaaaa'); assert.equal(merged.length, rows.length + 1);
});

test('music-archive listing returns playable tracks and rejects traversal ids', async () => {
  const tracks = Stereo.listArchive();
  assert.ok(tracks.length > 10);
  for (const t of tracks.slice(0, 20)) {
    assert.match(t.id, /^[a-z0-9-]+-[a-f0-9]{16}$/);
    assert.equal(t.variants['8580'], '/music-archive/' + t.id + '/8580.sid');
    assert.ok(fs.existsSync(path.join(Archive.DIRECTORY, t.id, '8580.sid')));
  }
  const express = require('express');
  const app = express();
  Stereo.install(app, express, { getDungeonRunId: () => 'run' }, { compose: async () => null });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const list = await (await fetch(base + '/music/archive-list')).json();
    assert.equal(list.tracks.length, tracks.length);
    const one = await fetch(base + '/music/archive-track/' + tracks[0].id);
    assert.equal(one.status, 200); assert.equal((await one.json()).id, tracks[0].id);
    assert.equal((await fetch(base + '/music/archive-track/' + encodeURIComponent('..\\catalog'))).status, 400);
    assert.equal((await fetch(base + '/music/archive-track/not-a-real-track-0000000000000000')).status, 404);
    assert.equal((await fetch(base + '/music/level-variation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coords: 'bad' }) })).status, 400);
  } finally { server.close(); }
});

test('level composer archives a new song without touching room slots, and blocks concurrent runs', async () => {
  let release, calls = 0;
  const archived = [];
  const song = { title: 'Test Level Song', voices: [{}, {}, {}], archive: { id: 'test-level-song-bbbbbbbbbbbbbbbb' } };
  const compose = () => { calls++; return new Promise(r => { release = () => r(song); }); };
  const state = { getDungeonRunId: () => 'run-1', getRoomNameDatabase: () => '{}', getRoomMusic: () => null, getUpdatedGameConsole: () => '' };
  const composeLevel = Stereo.createComposer({ state, compose, describe: (s, c) => { archived.push(c.coords); return { sid: '/music-archive/' + s.archive.id + '/8580.sid', archiveId: s.archive.id }; } });
  const first = composeLevel('0,0,0', 'run-1');
  await assert.rejects(composeLevel('0,0,0', 'run-1'), /already being composed/);
  release();
  const result = await first;
  assert.equal(result.archiveId, 'test-level-song-bbbbbbbbbbbbbbbb'); assert.equal(result.levelVariation, true);
  assert.equal(calls, 1); assert.deepEqual(archived, ['0,0,0']);
  await assert.rejects(composeLevel('0,0,0', 'other-run'), /Adventure changed/);
});

test('10-minute same-level timer fires once per interval and resets on room change or leaving the game', async () => {
  let clock = 0; const calls = [];
  const timer = X.createLevelTimer({ intervalMs: 600000, now: () => clock, compose: async room => { calls.push(room); return { archiveId: 'a' }; } });
  assert.equal(await timer.tick('0,0,0'), 'reset');
  clock = 599000; assert.equal(await timer.tick('0,0,0'), 'waiting');
  clock = 600000; const done = await timer.tick('0,0,0'); assert.equal(done.status, 'composed'); assert.equal(done.stillHere, true);
  clock = 900000; assert.equal(await timer.tick('0,0,0'), 'waiting');
  clock = 1000000; assert.equal(await timer.tick('1,0,0'), 'reset'); // left the level: timer restarts
  clock = 1500000; assert.equal(await timer.tick('1,0,0'), 'waiting');
  clock = 1600000; assert.equal((await timer.tick('1,0,0')).status, 'composed');
  clock = 1700000; assert.equal(await timer.tick('', false), 'idle'); // title screen
  clock = 3000000; assert.equal(await timer.tick('1,0,0'), 'reset');
  assert.deepEqual(calls, ['0,0,0', '1,0,0']);
});

test('level timer never overlaps an in-flight composition', async () => {
  let clock = 0, release, calls = 0;
  const timer = X.createLevelTimer({ intervalMs: 600000, now: () => clock, compose: () => { calls++; return new Promise(r => { release = r; }); } });
  await timer.tick('2,2,0');
  clock = 600000; const pending = timer.tick('2,2,0');
  clock = 1300000; assert.equal(await timer.tick('2,2,0'), 'busy');
  release({ archiveId: 'b' }); assert.equal((await pending).status, 'composed');
  assert.equal(calls, 1);
});
