// Audio Settings stereo: Download SID as WAV, music-archive playlist with Prev/Next, and the 10-minute same-level composer.
(function () {
  'use strict';
  const X = window.HolodekSidWavExport;
  if (!X) return;
  const POLL_MS = 5000, REFRESH_MS = 30000, WINDOW = 7;

  function mount(panel, hooks) {
    const menu = panel.querySelector('div');
    if (!menu || menu.querySelector('.hx-stereo')) return;
    const style = document.createElement('style');
    style.textContent = '#holodek-audio-panel .hx-stereo{margin:6px 0 2px;padding:4px;background:#40318d;border:2px solid #7869c4;font:bold 11px/1.3 \'Courier New\',monospace;color:#a59bff;max-width:280px}' +
      '#holodek-audio-panel .hx-stereo .hx-row{display:flex;align-items:center;gap:4px;margin:2px 0}' +
      '#holodek-audio-panel .hx-stereo button{min-width:30px;height:22px;padding:0 6px;background:#352879;color:#a59bff;border:2px solid #7869c4;border-radius:0;font:bold 11px/1 \'Courier New\',monospace;cursor:pointer}' +
      '#holodek-audio-panel .hx-stereo button:hover{background:#7869c4;color:#fff}#holodek-audio-panel .hx-stereo button[disabled]{opacity:.5;cursor:default}' +
      '#holodek-audio-panel .hx-stereo .hx-wav{flex:1}' +
      '#holodek-audio-panel .hx-stereo .hx-now{white-space:normal;margin:3px 0;color:#ead29d;font-weight:normal}' +
      '#holodek-audio-panel .hx-stereo ol{list-style:none;margin:3px 0 0;padding:0;max-height:132px;overflow-y:auto;white-space:normal}' +
      '#holodek-audio-panel .hx-stereo li{padding:2px 4px;cursor:pointer;border-left:3px solid transparent;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#holodek-audio-panel .hx-stereo li:hover{background:#352879;color:#fff}' +
      '#holodek-audio-panel .hx-stereo li.hx-active{border-left-color:#ead29d;color:#ead29d;background:#352879}' +
      '#holodek-audio-panel .hx-stereo li .hx-new{color:#ead29d;margin-right:3px}' +
      '#holodek-audio-panel .hx-stereo .hx-stereo-status{white-space:normal;margin-top:3px;font-weight:normal;min-height:12px}';
    document.head.appendChild(style);

    const box = document.createElement('div'); box.className = 'hx-stereo';
    box.innerHTML = '<div class="hx-row hx-transport-stereo">' +
      '<button type="button" data-s="prev" title="Previous song in the music archive">&#9198; Prev</button>' +
      '<button type="button" data-s="next" title="Next song in the music archive">Next &#9197;</button>' +
      '<button type="button" data-s="wav" class="hx-wav" title="Download the song playing now as a WAV file">Download SID as WAV</button></div>' +
      '<div class="hx-now"></div><ol class="hx-playlist" aria-label="Music archive playlist"></ol>' +
      '<div class="hx-stereo-status" role="status" aria-live="polite"></div>';
    menu.appendChild(box);
    const q = sel => box.querySelector(sel);
    const status = text => { q('.hx-stereo-status').textContent = text || ''; };

    let catalog = [], session = [], playlist = [], selectedId = null, lastFetch = 0, fetching = null;
    const sessionIds = new Set();

    async function refreshCatalog(force = false) {
      if (fetching) return fetching;
      if (!force && Date.now() - lastFetch < REFRESH_MS) return;
      fetching = fetch('/music-archive/catalog.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : [])
        .then(rows => { catalog = X.normalizeCatalog(rows); lastFetch = Date.now(); rebuild(); })
        .catch(() => {}).finally(() => { fetching = null; });
      return fetching;
    }
    function rebuild() { playlist = X.mergePlaylist(session, catalog); paint(); }

    function currentId() {
      const track = hooks.activeTrack();
      if (track?.kind === 'sid' && track.archiveId) return track.archiveId;
      return selectedId && (!track || track.kind !== 'rendered') ? selectedId : null;
    }

    function paint() {
      const track = hooks.activeTrack();
      const id = currentId();
      const known = playlist.find(t => t.id === id);
      q('.hx-now').textContent = track ? 'Now: ' + (known?.title || track.title) + (track.kind === 'rendered' ? ' (menu theme)' : '') : 'Now: no song playing';
      const ol = q('.hx-playlist'); ol.textContent = '';
      for (const row of X.playlistWindow(playlist, id, WINDOW)) {
        const li = document.createElement('li');
        li.dataset.id = row.id; li.title = row.title + (row.createdAt ? ' - ' + new Date(row.createdAt).toLocaleString() : '');
        if (row.active) li.className = 'hx-active';
        if (sessionIds.has(row.id)) { const tag = document.createElement('span'); tag.className = 'hx-new'; tag.textContent = '\u2605'; li.appendChild(tag); }
        li.appendChild(document.createTextNode((row.index + 1) + '. ' + row.title));
        ol.appendChild(li);
      }
      if (!playlist.length) { const li = document.createElement('li'); li.textContent = 'Archive is empty'; ol.appendChild(li); }
    }

    function chip() { return hooks.compositionChip() === '10582' ? '10582' : '8580'; }
    function playArchive(track) {
      if (!track) { status('No songs in the music archive'); return; }
      const base = '/music-archive/' + encodeURIComponent(track.id) + '/';
      selectedId = track.id;
      hooks.playSid({ sid: base + '8580.sid', url: base + '8580.sid', variants: { '8580': base + '8580.sid', '10582': base + '10582.sid' },
        archiveId: track.id, title: track.title, stereoPick: true });
      status('Playing ' + track.title);
      paint();
    }

    async function downloadWav() {
      const button = q('[data-s=wav]');
      const track = hooks.activeTrack();
      if (!track) { status('No SID song playing'); return; }
      button.disabled = true; status('Rendering WAV...');
      try {
        let wav, seconds;
        if (track.kind === 'sid') {
          let bytes = hooks.sidBytes(track.url);
          if (!bytes) {
            if (!track.url) throw Error('SID data unavailable');
            const r = await fetch(track.url, { cache: 'no-store' });
            if (!r.ok) throw Error('SID file unavailable: ' + r.status);
            bytes = await r.arrayBuffer();
          }
          const result = await renderSid(bytes, track.seconds);
          wav = result.wav; seconds = result.report?.seconds;
        } else if (track.kind === 'rendered') {
          const buffer = hooks.menuBuffer();
          if (!buffer) throw Error('Menu theme audio unavailable');
          const channels = []; for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
          wav = X.encodeWav(channels, buffer.sampleRate); seconds = buffer.duration;
        } else {
          const r = await fetch(track.url, { cache: 'no-store' });
          if (!r.ok) throw Error('Audio file unavailable: ' + r.status);
          const data = await r.arrayBuffer();
          if (X.readWavHeader(data).riff === 'RIFF') wav = data;
          else { const decoded = await hooks.decodeAudio(data); const channels = []; for (let c = 0; c < decoded.numberOfChannels; c++) channels.push(decoded.getChannelData(c)); wav = X.encodeWav(channels, decoded.sampleRate); }
        }
        const header = X.readWavHeader(wav);
        if (header.riff !== 'RIFF' || header.wave !== 'WAVE' || !header.dataBytes) throw Error('WAV render produced no audio');
        const stats = X.pcmStats(wav);
        if (!stats.peak) throw Error('The song rendered silence');
        const blob = new Blob([wav], { type: 'audio/wav' }), href = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = href; a.download = track.filename; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 30000);
        status('Downloaded ' + track.filename + (seconds ? ' (' + Math.round(seconds) + ' s, ' + header.sampleRate + ' Hz)' : ''));
      } catch (error) {
        status('WAV export failed: ' + (error?.message || error));
      } finally { button.disabled = false; }
    }

    async function renderSid(bytes, seconds) {
      const source = await hooks.workerSource();
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      const worker = new Worker(url);
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('WAV render timed out')), 240000);
          worker.onmessage = ({ data }) => {
            if (data.progress !== undefined && !data.wav) { status('Rendering WAV... ' + Math.round(data.progress * 100) + '%'); return; }
            clearTimeout(timer);
            if (data.error) reject(Error(data.error)); else if (data.wav) resolve(data); else reject(Error('WAV render returned nothing'));
          };
          worker.onerror = e => { clearTimeout(timer); reject(Error(e.message || 'SID worker failed')); };
          const secs = Number(seconds) > 0 ? Math.min(1200, Math.max(1, Number(seconds))) : undefined;
          worker.postMessage({ action: 'render', bytes, sampleRate: 44100, model: chip(), ...(secs ? { seconds: secs } : {}) });
        });
      } finally { worker.terminate(); URL.revokeObjectURL(url); }
    }

    q('[data-s=wav]').onclick = () => { downloadWav(); };
    q('[data-s=prev]').onclick = async () => { await refreshCatalog(); playArchive(X.stepTrack(playlist, currentId(), -1)); };
    q('[data-s=next]').onclick = async () => { await refreshCatalog(); playArchive(X.stepTrack(playlist, currentId(), 1)); };
    q('.hx-playlist').onclick = e => { const li = e.target.closest('li[data-id]'); if (li) playArchive(playlist.find(t => t.id === li.dataset.id)); };

    // --- 10-minute same-level auto-composer ---
    const timer = X.createLevelTimer({ intervalMs: 600000, compose: async room => {
      status('Composing a new song for this level...');
      const r = await fetch('/music/level-variation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coords: room, runId: hooks.runId() || undefined }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.archiveId) throw Error(j.error || ('HTTP ' + r.status));
      return j;
    } });
    async function pollLevel() {
      const room = hooks.currentLevel();
      const outcome = await timer.tick(room, !!room);
      if (outcome && outcome.status === 'composed') {
        const j = outcome.result;
        session.unshift({ id: j.archiveId, title: j.title || j.archiveId, createdAt: new Date().toISOString() }); sessionIds.add(j.archiveId);
        await refreshCatalog(true); rebuild();
        status('New song added to the playlist: ' + (j.title || j.archiveId));
      } else if (outcome && outcome.status === 'failed') {
        status('Level song not composed: ' + outcome.error);
      }
    }
    setInterval(() => { pollLevel().catch(() => {}); }, POLL_MS);
    setInterval(() => { if (!menu.hidden) { refreshCatalog(); paint(); } }, 1000);
    refreshCatalog(true);
    window.HolodekAudioStereo = { state: () => ({ playlist: playlist.length, session: session.slice(), selectedId, timer: timer.state(), active: hooks.activeTrack() }) };
  }
  window.HolodekAudioStereoMount = mount;
})();
