(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HolodekSidWavExport = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  // Download name from a song title / room name: lowercase, ASCII, hyphenated, always ".wav".
  function sanitizeFilename(name, fallback = 'holodek-song') {
    let base = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\.(wav|sid)$/i, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
    if (!base || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(base)) base = fallback;
    return base + '.wav';
  }

  function archiveIdFromUrl(url) {
    const m = String(url || '').match(/\/music-archive\/([a-z0-9-]+-[a-f0-9]{16})\/(?:8580|10582)\.sid/i);
    return m ? m[1] : null;
  }

  // channels: array of Float32Array (1 = mono, 2 = stereo). Returns a 16-bit PCM RIFF/WAVE ArrayBuffer.
  function encodeWav(channels, sampleRate) {
    const list = Array.isArray(channels) ? channels : [channels];
    if (!list.length || list.length > 2) throw Error('WAV export supports mono or stereo.');
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw Error('Unsupported WAV sample rate.');
    const frames = list[0].length, count = list.length;
    for (const ch of list) if (ch.length !== frames) throw Error('WAV channels must have equal length.');
    const dataBytes = frames * count * 2, blockAlign = count * 2;
    const buffer = new ArrayBuffer(44 + dataBytes), v = new DataView(buffer);
    const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); text(8, 'WAVE');
    text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, count, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * blockAlign, true);
    v.setUint16(32, blockAlign, true); v.setUint16(34, 16, true);
    text(36, 'data'); v.setUint32(40, dataBytes, true);
    let at = 44;
    for (let i = 0; i < frames; i++) for (let c = 0; c < count; c++) {
      const x = list[c][i], y = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
      v.setInt16(at, Math.round(y * 32767), true); at += 2;
    }
    return buffer;
  }

  function readWavHeader(buffer) {
    const v = new DataView(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength);
    const text = (at, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(v.getUint8(at + i)); return s; };
    return { riff: text(0, 4), riffSize: v.getUint32(4, true), wave: text(8, 4), fmt: text(12, 4), fmtSize: v.getUint32(16, true),
      format: v.getUint16(20, true), channels: v.getUint16(22, true), sampleRate: v.getUint32(24, true), byteRate: v.getUint32(28, true),
      blockAlign: v.getUint16(32, true), bitsPerSample: v.getUint16(34, true), data: text(36, 4), dataBytes: v.getUint32(40, true),
      byteLength: v.byteLength };
  }

  function pcmStats(buffer) {
    const v = new DataView(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength);
    let peak = 0, sum = 0, n = 0;
    for (let at = 44; at + 1 < v.byteLength; at += 2) { const s = v.getInt16(at, true); peak = Math.max(peak, Math.abs(s)); sum += s * s; n++; }
    return { samples: n, peak, rms: n ? Math.sqrt(sum / n) : 0 };
  }

  // Decide what "the song playing now" is, from a snapshot supplied by the audio panel.
  // snapshot: { menu: {active, title, kind, hasBuffer}|null, sid: {url, title, seconds, hasBytes}|null,
  //             media: {url, title}|null, playingUrl, songTitle }
  function resolveActiveTrack(snapshot = {}) {
    const menu = snapshot.menu;
    if (menu && menu.active && menu.hasBuffer) {
      const label = menu.title || (menu.kind === 'review' ? 'Character theme' : 'Launch theme');
      return { kind: 'rendered', source: menu.kind === 'review' ? 'character-theme' : 'launch-theme', title: label, filename: sanitizeFilename(label) };
    }
    const sid = snapshot.sid;
    if (sid && (sid.hasBytes || sid.url)) {
      const id = archiveIdFromUrl(sid.url);
      const title = sid.title || (id ? id.replace(/-[a-f0-9]{16}$/, '') : '') || snapshot.songTitle || 'sid-song';
      return { kind: 'sid', source: id ? 'music-archive' : 'sid', archiveId: id, url: sid.url || null, seconds: sid.seconds || null,
        title, filename: sanitizeFilename(title) };
    }
    const media = snapshot.media;
    if (media && media.url) {
      const title = media.title || snapshot.songTitle || 'room-music';
      return { kind: 'media', source: 'media', url: media.url, title, filename: sanitizeFilename(title) };
    }
    return null;
  }

  // Archive catalog is newest first. Normalize and drop malformed / duplicate rows.
  function normalizeCatalog(rows) {
    const out = [], seen = new Set();
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = String(row?.id || '');
      if (!/^[a-z0-9-]{1,80}-[a-f0-9]{16}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, title: String(row.title || id.replace(/-[a-f0-9]{16}$/, '')), createdAt: row.createdAt || null });
    }
    return out;
  }

  function indexOfTrack(list, id) { return id ? list.findIndex(t => t.id === id) : -1; }

  // Next moves down the (newest-first) list, Prev moves up; both wrap. With no current track, Next picks the newest, Prev the oldest.
  function stepTrack(list, currentId, delta) {
    if (!Array.isArray(list) || !list.length) return null;
    const i = indexOfTrack(list, currentId);
    if (i < 0) return delta < 0 ? list[list.length - 1] : list[0];
    return list[((i + delta) % list.length + list.length) % list.length];
  }

  // Short window of tracks around the current one (or the newest tracks when the current song is not archived).
  function playlistWindow(list, currentId, size = 7) {
    if (!Array.isArray(list) || !list.length) return [];
    size = Math.max(1, Math.min(size, list.length));
    const i = indexOfTrack(list, currentId);
    let start = i < 0 ? 0 : i - Math.floor(size / 2);
    start = Math.max(0, Math.min(start, list.length - size));
    return list.slice(start, start + size).map((t, k) => ({ ...t, index: start + k, active: t.id === currentId }));
  }

  // Merge freshly composed session tracks (newest first) ahead of the archive catalog.
  function mergePlaylist(session, catalog) {
    return normalizeCatalog([...(Array.isArray(session) ? session : []), ...(Array.isArray(catalog) ? catalog : [])]);
  }

  // 10-minute same-level timer. tick() is polled; it calls compose(room) once per full interval spent in one room.
  function createLevelTimer({ intervalMs = 600000, now = () => Date.now(), compose, onError = () => {} } = {}) {
    let room = '', since = 0, inFlight = false, completed = 0, lastError = null;
    function reset() { room = ''; since = 0; }
    async function tick(currentRoom, inGame = true) {
      const key = inGame && currentRoom ? String(currentRoom) : '';
      if (!key) { reset(); return 'idle'; }
      const t = now();
      if (key !== room) { room = key; since = t; return 'reset'; }
      if (inFlight) return 'busy';
      if (t - since < intervalMs) return 'waiting';
      inFlight = true;
      const startedRoom = key;
      try {
        const result = await compose(startedRoom);
        completed++;
        lastError = null;
        if (room === startedRoom) since = now();
        return { status: 'composed', room: startedRoom, stillHere: room === startedRoom, result };
      } catch (error) {
        lastError = error?.message || String(error);
        onError(error);
        if (room === startedRoom) since = now();
        return { status: 'failed', room: startedRoom, error: lastError };
      } finally { inFlight = false; }
    }
    return { tick, reset, state: () => ({ room, since, inFlight, completed, lastError, intervalMs }) };
  }

  return { sanitizeFilename, archiveIdFromUrl, encodeWav, readWavHeader, pcmStats, resolveActiveTrack, normalizeCatalog,
    indexOfTrack, stepTrack, playlistWindow, mergePlaylist, createLevelTimer };
});
