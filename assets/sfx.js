// Holodek-1 SID sound effects and room ambience (see CHANGES-SFX.txt).
// Music, speech, effects and ambience play register scores through live SID workers.
// Effects overlay the music with gentle ducking. Ambience is 1-3 looping SID layers, chosen by the music LLM
// (arrangement.ambience) or, for older cached rooms, by keywords in the room description.
(function () {
  'use strict';
  const SFX_DIRS = { '1x': '/assets/sfx/', '2x': '/assets/sfx-enh/', '4x': '/assets/sfx-4x/' }; // Enhanced SID set: same designs rendered at 2x SID clock
  // Per-layer trim that brings each loop to about -28 dBFS mean (the music sits near -26), measured from the OGG files.
  const AMB_TRIM = { wind: 1.0, sandstorm: 1.0, drips: 2.4, fire: 1.7, howls: 1.8, chant: 0.9, rumble: 0.8, water: 0.9 };
  const AMB_TAGS = ['wind', 'sandstorm', 'drips', 'fire', 'howls', 'chant', 'rumble', 'water'];
  const KEY = 'holodekAudioSettings';
  // Defaults = the owner's tuned ♫ panel (Oct 2026): Music 0.20, Effects 0.80, Voices 0.85, Ambience 0.10, Stereo width 1.0, Swap off, SID 2x, Mute off.
  const DEF = { muted: false, sfx: 0.8, amb: 0.1, music: 0.2, width: 1, swapLR: false, voice: 0.85, sidMode: '2x', voiceChip: '10582', voiceNotch: false, voiceDetail: true, voiceTimbre: 'soft', compositionChip: '8580' };
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } })();
  const settings = Object.assign({}, DEF, saved || {}, saved ? {} : { v: 4, touched: {} });
  if (saved) {
    // v2: ambience was ~20 dB under the music; values saved with the old quiet default are reset.
    if ((settings.v || 1) < 2) { if (!(Number(settings.amb) > 1)) settings.amb = 1; settings.v = 2; }
    // v3: separate Voices volume (SID speech + combat cries); older saves get the old 1.0 default
    if (settings.v < 3) { settings.voice = 1; settings.v = 3; }
    // v4: new defaults for players who never moved these sliders (still at the old defaults); customised values are kept
    if (settings.v < 4) { const OLD = { music: 1, amb: 1, voice: 1, sfx: 0.8, width: 1 }; settings.touched = settings.touched || {};
      for (const k in OLD) if (!settings.touched[k] && Number(settings[k]) === OLD[k]) settings[k] = DEF[k];
      settings.v = 4; }
  }
  if (!['original','continuous','soft'].includes(settings.voiceTimbre)) settings.voiceTimbre = DEF.voiceTimbre;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {} };
  const sidMode = () => { const m = settings.sidMode; return m === '1x' || m === 'stock' ? '1x' : m === '4x' ? '4x' : '2x'; }; // default 2x (best voice mode) unless a saved choice says otherwise
  // tell the server (voices + music renders) which SID clock this player chose; persisted on both sides
  const postSidMode = () => fetch('/sid-mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: sidMode() }) })
    .then(r => r.json()).then(j => console.info('[SidMode]', j)).catch(e => console.warn('[SidMode] server switch failed', e && e.message));
  postSidMode();
  const voiceChip = () => settings.voiceChip === '8580' ? '8580' : '10582', voiceNotch = () => voiceChip() === '10582' && !!settings.voiceNotch;
  const timbrePreference = () => ['original','continuous','soft'].includes(settings.voiceTimbre) ? settings.voiceTimbre : 'soft';
  const voiceTimbre = () => voiceChip() === '10582' ? timbrePreference() : 'original';
  const compositionChip = () => settings.compositionChip === '10582' ? '10582' : '8580';
  const postVoiceChip = () => fetch('/voice/chip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chip: voiceChip(), notch: voiceNotch(), detail: settings.voiceDetail !== false, timbre:timbrePreference() }) })
    .then(r => r.json()).then(j => { console.info('[VoiceChip]', j); if(j.timbre==null)console.warn('[VoiceChip] Restart the server to enable the new voice styles.'); return j; }).catch(e => console.warn('[VoiceChip] server switch failed', e && e.message));
  postVoiceChip();
  function syncVoiceTimbreUi() {
    document.querySelectorAll('select[data-k="voiceTimbre"]').forEach(sel => { sel.value = timbrePreference(); sel.disabled = voiceChip() !== '10582'; });
  }
  function setVoiceTimbre(value) {
    if (!['original','continuous','soft'].includes(value)) throw Error('Voice style must be original, continuous or soft.');
    settings.voiceTimbre = value; save(); speechBufs.clear(); syncVoiceTimbreUi(); return postVoiceChip();
  }

  let ctx = null, sfxBus = null, ambBus = null, voiceBus = null, master = null, swapG = null;
  const buffers = new Map(), loading = new Map(), lastPlayed = new Map();
  let voices = 0;
  function audio() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    ctx = new AC();
    sfxBus = ctx.createGain(); ambBus = ctx.createGain();
    // ambience runs through a limiter so the louder levels (slider up to 2x) never clip
    const ambLimit = ctx.createDynamicsCompressor();
    ambLimit.threshold.value = -4; ambLimit.knee.value = 2; ambLimit.ratio.value = 20; ambLimit.attack.value = 0.003; ambLimit.release.value = 0.25;
    // stereo master: everything -> master -> 2x2 matrix (width fold-down to mono, L/R swap) -> destination
    master = ctx.createGain(); master.channelCount = 2; master.channelCountMode = 'explicit'; master.channelInterpretation = 'speakers';
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    swapG = { LL: ctx.createGain(), LR: ctx.createGain(), RL: ctx.createGain(), RR: ctx.createGain() }; // XY: input X -> output Y
    master.connect(split); split.connect(swapG.LL, 0); split.connect(swapG.LR, 0); split.connect(swapG.RL, 1); split.connect(swapG.RR, 1);
    swapG.LL.connect(merge, 0, 0); swapG.RL.connect(merge, 0, 0); swapG.LR.connect(merge, 0, 1); swapG.RR.connect(merge, 0, 1);
    merge.connect(ctx.destination);
    sfxBus.connect(master); ambBus.connect(ambLimit); ambLimit.connect(master);
    // voices (SID speech + character cries) have their own bus; a soft limiter keeps the 1.5x setting from clipping
    voiceBus = ctx.createGain(); const voiceLimit = ctx.createDynamicsCompressor();
    voiceLimit.threshold.value = -3; voiceLimit.knee.value = 3; voiceLimit.ratio.value = 12; voiceLimit.attack.value = 0.003; voiceLimit.release.value = 0.2;
    voiceBus.connect(voiceLimit); voiceLimit.connect(master);
    applyVolumes();
    return ctx;
  }
  function load(name) {
    const clock = sidMode(), chip = compositionChip(), key = clock + '|' + chip + '|' + name;
    if (buffers.has(key)) return Promise.resolve(buffers.get(key));
    if (loading.has(key)) return loading.get(key);
    const p=fetch('/audio/registers/'+encodeURIComponent(name)+'.sidregs?clock='+clock+'&chip='+chip).then(async r=>{
        if(!r.ok)throw Error('SID effect '+r.status);const duration=Number(r.headers.get('X-SID-Duration'));
        if(!Number.isFinite(duration)||duration<=0||duration>30)throw Error('Invalid SID effect duration');
        return{name,bytes:await r.arrayBuffer(),duration,loop:r.headers.get('X-SID-Loop')==='true'};
      })
      .then(score=>{buffers.set(key,score);loading.delete(key);while(buffers.size>96)buffers.delete(buffers.keys().next().value);return score;})
      .catch(e => { loading.delete(key); console.warn('[sfx] load failed', name, e && e.message); return null; });
    loading.set(key, p); return p;
  }
  const effectPlayers=new Set();let effectEpoch=0;
  let effectCache=null,effectCachePromise=null,effectBufferEpoch=0,effectWarmPromise=null;
  const shortEffectNodes=new Set(),effectLog=[];
  const logEffect=row=>{effectLog.push(row);if(effectLog.length>40)effectLog.shift();};
  async function prepareEffect(name,score){
    if(!score||score.loop||score.duration>8)return null;
    const epoch=effectBufferEpoch,key=sidMode()+'|'+compositionChip()+'|'+name;
    if(!effectCachePromise){const pending=workerSource().then(source=>{
        if(epoch!==effectBufferEpoch)throw new DOMException('SID effect preparation cancelled','AbortError');
        return effectCache=new window.HolodekSidPlayer.EffectCache(ctx,source);
      });effectCachePromise=pending;pending.catch(()=>{if(effectCachePromise===pending)effectCachePromise=null;});}
    const cache=await effectCachePromise;if(epoch!==effectBufferEpoch)throw new DOMException('SID effect preparation cancelled','AbortError');return cache.get(key,score.bytes);
  }
  function warmEffects(){
    if(!ctx||effectWarmPromise)return effectWarmPromise;
    const epoch=effectBufferEpoch;
    const pending=(async()=>{for(const name of Object.keys(SPEC)){if(epoch!==effectBufferEpoch)return;const score=await load(name);if(epoch!==effectBufferEpoch)return;await prepareEffect(name,score);}})();
    effectWarmPromise=pending;pending.catch(error=>{if(error.name!=='AbortError')console.warn('[SIDEffect] preparation failed:',error.message);if(effectWarmPromise===pending)effectWarmPromise=null;});return pending;
  }
  function resetShortEffects(){
    effectBufferEpoch++;effectWarmPromise=null;effectCachePromise=null;effectCache?.dispose();effectCache=null;
    for(const node of [...shortEffectNodes]){node.onended?.();node.dispose();}shortEffectNodes.clear();
  }
  async function sidSource(score,destination,{loop=false,rate=1,time=0}={}){
    let player;player=await window.HolodekSidPlayer.open(score.bytes,{context:ctx,destination,source:await workerSource(),seconds:score.duration,loop,time,
      onError:error=>{player?.onended?.();player?.dispose();console.warn('[SIDEffect]',error.message);}});
    effectPlayers.add(player);player.effectName=score.name;const dispose=player.dispose.bind(player);player.dispose=()=>{effectPlayers.delete(player);dispose();};player.playbackRate.value=rate;return player;
  }
  // --- music ducking: lower live SID (or legacy media) while effects sound ---
  let duckUntil = 0, duckLevel = 1, duckTimer = null;
  let menuMusicActive = false;
  // Legacy media players remain supported for old servers and tools.
  function musicEls() { return Array.from(document.querySelectorAll('audio, video')); }
  function setMusicVolume() {
    const v = settings.muted || menuMusicActive ? 0 : Math.max(0, Math.min(1, settings.music * duckLevel));
    for (const a of musicEls()) {
      const fv = v * (a.__fade ?? 1); // per-element crossfade multiplier
      if (Math.abs(a.volume - fv) > 0.005) a.volume = fv;
      if (a.muted !== !!settings.muted) a.muted = !!settings.muted;
    }
    for(const a of sidPlayers)a.volume=v*(a.__fade??1);
  }
  function duck(seconds, depth = 0.7) {
    duckUntil = Math.max(duckUntil, performance.now() + seconds * 1000);
    if (duckTimer) return;
    duckTimer = setInterval(() => {
      const target = performance.now() < duckUntil ? depth : 1;
      duckLevel += (target - duckLevel) * 0.35; // ~150 ms glide in and out
      if (target === 1 && duckLevel > 0.995) { duckLevel = 1; clearInterval(duckTimer); duckTimer = null; }
      setMusicVolume();
    }, 40);
  }
  const SPEC = { // name: [volume, min gap ms, duck]
    step1: [0.55, 150, false], step2: [0.55, 150, false], notice: [0.5, 300, false], dice: [0.7, 120, false],
    hit: [0.8, 70, true], crit: [0.9, 100, true], miss: [0.7, 70, true], hurt: [0.8, 120, true],
    monster_death: [0.85, 250, true], death: [0.9, 2000, true], levelup: [0.85, 2000, true], combat_start: [0.85, 3000, true],
    door: [0.8, 600, true], pickup: [0.75, 200, true], coins: [0.75, 200, true], spell: [0.8, 300, true],
    fireball: [0.85, 300, true], heal: [0.8, 400, true], quest: [0.8, 1500, true], room_enter: [0.6, 1200, false],
    secret_door: [0.9, 1500, true], secret_reveal: [0.6, 800, false], equip: [0.75, 150, false], unequip: [0.7, 150, false], drop: [0.75, 150, false],
    puzzle_click: [0.7, 90, false], puzzle_reset: [0.7, 400, false], puzzle_solve: [0.9, 2000, true], quest_accept: [0.8, 1500, true], quest_fanfare: [0.9, 2500, true], potion: [0.7, 400, false] };
  async function play(name, opts = {}) {
    if (settings.muted || settings.sfx <= 0) return;
    const spec = SPEC[name] || [0.7, 100, true], now = performance.now();
    if (lastPlayed.has(name)&&now-lastPlayed.get(name)<spec[1] || voices>=8) return;
    lastPlayed.set(name, now);
    if (!audio() || ctx.state !== 'running') return; // before the first click browsers keep audio locked
    voices++;const epoch=effectEpoch;let src,g,sp,finished=false;
    const done=()=>{if(finished)return;finished=true;voices--;src?.dispose();g?.disconnect();sp?.done();};
    try{const bufferEpoch=effectBufferEpoch,config=sidMode()+'|'+compositionChip(),score=await load(name);if(!score||epoch!==effectEpoch||bufferEpoch!==effectBufferEpoch||config!==sidMode()+'|'+compositionChip()){done();return;}
      const buffer=await prepareEffect(name,score);
      if(bufferEpoch!==effectBufferEpoch||config!==sidMode()+'|'+compositionChip()||epoch!==effectEpoch){done();return;}
      if(/^step[12]$/.test(name)&&!opts.delay&&performance.now()-now>120){logEffect({name,dropped:'late footstep',waitMs:performance.now()-now});done();return;}
      g=ctx.createGain();g.gain.value=spec[0]*(opts.vol??1);sp=spatialOut(opts.at,opts.pan,score.duration/(opts.rate||1)+(opts.delay||0)+.2);g.connect(sp.node);
      if(buffer){const rate=opts.rate||1;if(!Number.isFinite(rate)||rate<.25||rate>4)throw Error('SID effect rate must be 0.25-4');
        src=ctx.createBufferSource();src.buffer=buffer;src.playbackRate.value=rate;src.connect(g);shortEffectNodes.add(src);
        src.dispose=()=>{shortEffectNodes.delete(src);try{src.stop();}catch{}src.disconnect();};src.play=at=>src.start(at);
      }else src=await sidSource(score,g,{rate:opts.rate||1});
      if(epoch!==effectEpoch){done();return;}src.onended=done;await src.play(ctx.currentTime+(opts.delay||0));
      logEffect({name,transport:buffer?'cached-sid-frames':'live-sid-registers',rate:opts.rate||1,waitMs:performance.now()-now});
      if(spec[2])duck(score.duration/(opts.rate||1)+(opts.delay||0),name==='death'||name==='levelup'?0.45:0.7);
    }catch(error){done();if(error.name!=='AbortError')console.warn('[SIDEffect] unavailable:',name,error.message);}
  }
  function sequence(names, gap = 0.22) { names.slice(0, 4).forEach((n, i) => setTimeout(() => Array.isArray(n) ? play(n[0], n[1] || {}) : play(n), i * gap * 1000)); }

  // --- stereo: Pink-Floyd-style placement around the player's 3D view ---
  // Listener = game.js top-level globals playerPosX/playerPosY/playerAngle (forward = (cos a, sin a), right = a + 90deg).
  // Actors (getDungeonLifeContext().actors) sit at mazeX/mazeY + 0.5 in the same space. Unknown position -> centre.
  const W = () => Math.max(0, Math.min(1.5, Number(settings.width ?? 1)));
  function listener() {
    let x, y, a; try { x = playerPosX; y = playerPosY; a = playerAngle; } catch { x = window.playerPosX; y = window.playerPosY; a = window.playerAngle; }
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(a) ? { x, y, a } : null;
  }
  function actorPos(who) {
    const a = typeof who === 'object' && who ? who : actorByName(who); if (!a) return null;
    const x = Number.isFinite(a.renderMazeX) ? a.renderMazeX : a.mazeX, y = Number.isFinite(a.renderMazeY) ? a.renderMazeY : a.mazeY;
    return Number.isFinite(x) && Number.isFinite(y) ? { x: x + 0.5, y: y + 0.5 } : null;
  }
  function placeOf(at) { // at: actor name | actor | {x,y} | {angle} (world bearing, distant)
    if (!at) return null; if (typeof at === 'object' && Number.isFinite(at.x) && Number.isFinite(at.y) && !('name' in at)) return at;
    return actorPos(at);
  }
  function spatial(at) { // -> { pan -1..1 before width, gain, az (rad, 0 = ahead, + = right), d }
    const L = listener(), p = placeOf(at); if (!L || !p) return { pan: 0, gain: 1, known: false };
    const dx = p.x - L.x, dy = p.y - L.y, d = Math.hypot(dx, dy); if (d < 0.25) return { pan: 0, gain: 1, known: true, az: 0, d };
    const fwd = dx * Math.cos(L.a) + dy * Math.sin(L.a), right = dx * Math.cos(L.a + Math.PI / 2) + dy * Math.sin(L.a + Math.PI / 2);
    const az = Math.atan2(right, fwd), near = Math.min(1, d / 1.2); // very close sources collapse gently toward centre
    let gain = Math.max(0.35, 1 / (1 + Math.max(0, d - 1) / 6)); if (fwd < 0) gain *= 0.88; // behind: slightly duller/quieter
    return { pan: Math.sin(az) * near, gain, known: true, az, d };
  }
  const panVal = p => Math.max(-1, Math.min(1, p * Math.max(1, W())));
  const live = new Set(); // moving sources: re-panned every 50 ms while they sound
  function spatialOut(at, fixedPan, dur, bus) {
    bus = bus || sfxBus;
    if (!ctx || !ctx.createStereoPanner) return { node: bus, done() {} };
    const sp = ctx.createStereoPanner(), g = ctx.createGain(); sp.connect(g); g.connect(bus);
    const s = at ? spatial(at) : { pan: fixedPan || 0, gain: 1 };
    sp.pan.value = panVal(s.pan); g.gain.value = s.gain;
    const rec = { sp, g, at, label: typeof at === 'string' ? at : (at && at.name) || null, pan: s.pan, gain: s.gain, until: ctx.currentTime + (dur || 3) };
    if (at) live.add(rec);
    rec.done = () => { live.delete(rec); setTimeout(() => { try { g.disconnect(); } catch {} }, 300); };
    if (dur) setTimeout(() => rec.done(), (dur + 0.6) * 1000);
    rec.node = sp; return rec;
  }
  // ambience: each layer gets a stable world bearing (per room); turning rotates the image. Subtle (max ~0.6 pan).
  const AMB_PLACE = { wind: [225, 0.6], drip: [80, 0.55], water: [110, 0.45], fire: [320, 0.4], howl: [20, 0.6, 'drift'], wolves: [20, 0.6, 'drift'],
    chant: [0, 0, 'wide'], rumble: [180, 0.15, 'wide'], sand: [270, 0.3, 'wide'], crowd: [0, 0.2, 'wide'], insects: [140, 0.5], birds: [60, 0.5] };
  function ambPlace(tag) { const k = Object.keys(AMB_PLACE).find(k => String(tag).includes(k)); return AMB_PLACE[k] || [hash(String(tag)) % 360, 0.4]; }
  function makeWide(input, dest) { // mid/side: L = M + S, R = M - S, S = HP(delay(M)). L+R = 2M exactly -> mono-safe, no comb
    const merge = ctx.createChannelMerger(2), mid = ctx.createGain(), dl = ctx.createDelay(0.05), hp = ctx.createBiquadFilter(), side = ctx.createGain(), neg = ctx.createGain();
    mid.channelCount = 1; mid.channelCountMode = 'explicit'; dl.delayTime.value = 0.0137; hp.type = 'highpass'; hp.frequency.value = 320; hp.Q.value = 0.5;
    neg.gain.value = -1; side.gain.value = 0;
    input.connect(mid); mid.connect(merge, 0, 0); mid.connect(merge, 0, 1); mid.connect(dl); dl.connect(hp); hp.connect(side);
    side.connect(merge, 0, 0); side.connect(neg); neg.connect(merge, 0, 1); merge.connect(dest);
    return side;
  }
  function ambOut(tag, roomKey) {
    const pl = ambPlace(tag), sp = ctx.createStereoPanner(); sp.connect(ambBus);
    const base = (pl[0] + (hash(roomKey + tag) % 50) - 25) * Math.PI / 180; // world bearing, varies a little per room
    const wideIn = ctx.createGain(); let side = null; if (pl[2] === 'wide') { side = makeWide(wideIn, sp); } else wideIn.connect(sp);
    return { node: wideIn, place: { sp, side, base, depth: pl[1], drift: pl[2] === 'drift', wide: pl[2] === 'wide', phase: Math.random() * 6 } };
  }
  function ambPanOf(pl, L, t) {
    let b = pl.base; if (pl.drift) b += Math.sin(t * 0.07 + pl.phase) * 1.1; // howls wander slowly in the distance
    return L ? Math.sin(b - L.a) * pl.depth : Math.sin(b) * pl.depth * 0.5;
  }
  const musicWide = new Map(); // element -> side gain
  function attachMusic() {
    if (!ctx || ctx.state !== 'running' || !master) return;
    for (const el of musicEls()) {
      if (el.__hxSrc) continue;
      try { const src = ctx.createMediaElementSource(el); el.__hxSrc = src; musicWide.set(el, makeWide(src, master)); } catch (e) { el.__hxSrc = 'failed'; }
    }
  }
  let lastStereo = 0;
  function stereoTick() {
    if (!ctx || !master) return; const t = ctx.currentTime, L = listener(), w = W();
    attachMusic();
    for (const r of live) { if (t > r.until) { live.delete(r); continue; } const s = spatial(r.at); r.pan = s.pan; r.gain = s.gain;
      r.sp.pan.setTargetAtTime(panVal(s.pan), t, 0.06); r.g.gain.setTargetAtTime(s.gain, t, 0.08); }
    for (const l of ambLayers) { const pl = l.place; if (!pl || l.dead) continue;
      l.pan = ambPanOf(pl, L, t); pl.sp.pan.setTargetAtTime(panVal(l.pan), t, 0.25);
      if (pl.side) pl.side.gain.setTargetAtTime(0.45 * Math.min(1, w), t, 0.2); }
    for (const [el, side] of musicWide) { if (!el.isConnected) { musicWide.delete(el); continue; } side.gain.setTargetAtTime(0.28 * w, t, 0.2); }
    if (swapG) { const m = Math.min(1, w), a = (1 + m) / 2, b = (1 - m) / 2, sw = !!settings.swapLR;
      swapG.LL.gain.setTargetAtTime(sw ? b : a, t, 0.05); swapG.RR.gain.setTargetAtTime(sw ? b : a, t, 0.05);
      swapG.LR.gain.setTargetAtTime(sw ? a : b, t, 0.05); swapG.RL.gain.setTargetAtTime(sw ? a : b, t, 0.05); }
    lastStereo = t;
  }
  setInterval(stereoTick, 50);
  function stereoInfo() {
    return { listener: listener(), width: W(), swapLR: !!settings.swapLR, live: [...live].map(r => ({ who: r.label, pan: +panVal(r.pan).toFixed(3), gain: +r.gain.toFixed(3) })),
      amb: ambLayers.filter(l => l.place).map(l => ({ tag: l.tag, pan: +panVal(l.pan || 0).toFixed(3), wide: l.place.wide })), music: [...musicWide.keys()].map(e => e.id || e.src),
      matrix: swapG && { LL: +swapG.LL.gain.value.toFixed(3), LR: +swapG.LR.gain.value.toFixed(3) } };
  }

  // --- ambience ---
  let ambLayers = [], ambKey = '';
  const ambByRoom = new Map();
  function hash(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
  function keywordAmbience(text) {
    const t = String(text || '').toLowerCase(), out = [];
    const add = (tag, level) => { if (!out.some(o => o.tag === tag)) out.push({ tag, level }); };
    if (/sandstorm|sand|dust|desert|wasteland|tartarus/.test(t)) add('sandstorm', 0.6);
    if (/wind|gust|mountain|cliff|ledge|open sky|peak|howling/.test(t)) add('wind', 0.6);
    if (/torch|fire|flame|brazier|hearth|forge|lava|ember|burning/.test(t)) add('fire', 0.6);
    if (/chant|choir|prayer|temple|shrine|altar|monk|ritual|chapel/.test(t)) add('chant', 0.5);
    if (/drip|cave|cavern|damp|wet|well|grotto|sewer/.test(t)) add('drips', 0.7);
    if (/river|stream|water|fountain|waterfall|lake|pool|styx/.test(t)) add('water', 0.6);
    if (/wolf|wolves|hound|howl|beast|wild|forest|undead|ghoul|banshee/.test(t)) add('howls', 0.5);
    if (/rumble|tremor|deep|abyss|chasm|lava|volcan|throne|hades|crypt|tomb/.test(t)) add('rumble', 0.55);
    if (!out.length) add('rumble', 0.4), add('drips', 0.4);
    return out.slice(0, 3);
  }
  function normalizeAmb(list) {
    return (Array.isArray(list) ? list : []).map(x => typeof x === 'string' ? { tag: x, level: 0.6 } : x)
      .filter(x => x && AMB_TAGS.includes(x.tag)).slice(0, 3)
      .map(x => {
        const level = x.level == null ? NaN : Number(x.level);
        return { tag: x.tag, level: Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0.6 };
      });
  }
  // --- key-aware pitched ambience ---
  // With the room's song JSON known, the pitched layers follow the music: chant becomes a tonic+fifth drone (amb_drone_A)
  // and drips/howls become single notes (amb_drip_A, amb_howl_A) picked from the song's scale. All stems are in A and are
  // transposed with playbackRate by at most +-6 semitones; key changes between movements glide smoothly. The key is read
  // from structured movement bars/keys (or legacy plan.form) synced to the playing music's currentTime, so
  // rewind/fast-forward/pause follow. Without song data the original pitched loops play.
  const MODES = { major: [0, 2, 4, 5, 7, 9, 11], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10], minor: [0, 2, 3, 5, 7, 8, 10], phrygian: [0, 1, 3, 5, 7, 8, 10] };
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const KEYED = { chant: 'amb_drone_A', drips: 'amb_drip_A', howls: 'amb_howl_A' };
  const pcOf = k => { const m = String(k || '').match(/^([A-G])([#b]?)/); return m ? (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12 : null; };
  const wrap = n => { n = ((n % 12) + 12) % 12; return n > 5 ? n - 12 : n; }; // -6..+5 semitones from A
  let cachedGrid;
  let lastGridTime;
  function scoreGrid(plan, duration) {
    if (cachedGrid?.plan === plan && cachedGrid.duration === duration) return cachedGrid;
    const { bars, tempo } = plan, units = bars * 16;
    let ticks;
    if (Array.isArray(tempo) && tempo[0]?.[0] === 0 && bars <= 4000) {
      const grid = [];
      let frame = 0;
      for (const [i, entry] of tempo.entries()) {
        if (!Array.isArray(entry)) break;
        const [start, frames] = entry, end = tempo[i + 1]?.[0] ?? bars;
        if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || end > bars ||
            !Number.isInteger(frames) || frames < 60 || frames > 200) break;
        for (let bar = start; bar < end; bar++) {
          for (let beat = 0; beat < 16; beat++) grid.push(frame + Math.round(frames * beat / 16));
          frame += frames;
        }
      }
      if (grid.length === units) ticks = [...grid, frame];
    }
    const at = unit => ticks ? ticks[unit] / ticks[units] * duration : unit / units * duration;
    const after = time => {
      let lo = 0, hi = units;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (at(mid) <= time + 1e-9) lo = mid + 1; else hi = mid;
      }
      return lo;
    };
    cachedGrid = { plan, duration, units, at, after };
    return cachedGrid;
  }
  function structuredSegments(plan, dur) {
    const themes = plan.themes, bars = plan.bars, out = [];
    const names = { room: 'Room theme', reflective: 'Reflection', danger: 'Danger', mortacia: 'Mortacia', return: 'Room theme returns' };
    const episodes = { departure: 'Departure', development: 'Development', climax: 'Climax', release: 'Release' };
    if (!Number.isInteger(bars) || bars <= 0 || !Array.isArray(themes) || !themes.length) return [];
    const grid = scoreGrid(plan, dur);
    let endBar = 0;
    for (const t of themes) {
      if (!t || !names[t.role] || !Number.isInteger(t.startBar) || !Number.isInteger(t.bars) || t.bars <= 0 ||
          t.startBar < endBar || t.startBar + t.bars > bars || pcOf(t.key) === null || !MODES[t.scale]) return [];
      const role = t.role === 'reflective' ? 'reflect' : t.role === 'return' ? 'room' : t.role;
      const add = (start, end, role, name, tonal = t) => {
        if (start < end) out.push({ start: grid.at(start * 16), end: grid.at(end * 16),
          startBar: start, endBar: end, role, name, pc: pcOf(tonal.key), scale: tonal.scale });
      };
      // The arranger's two-bar bridges prepare the incoming movement's tonic.
      if (t.startBar > endBar) add(endBar, t.startBar, 'transition', 'Transition');
      let cursor = t.startBar;
      const end = t.startBar + t.bars;
      for (const episode of t.episodes || []) {
        const entry = episode.startBar - (episode.transitionBars || 0), stop = episode.startBar + episode.bars;
        if (!episodes[episode.role] || !Number.isInteger(episode.startBar) || !Number.isInteger(episode.bars) ||
            ![0, 2].includes(episode.transitionBars) || episode.bars <= 0 || entry < cursor ||
            stop > end || pcOf(episode.key) === null || !MODES[episode.scale]) return [];
        add(cursor, entry, role, names[t.role]);
        add(entry, episode.startBar, 'transition', 'Transition', episode);
        add(episode.startBar, stop, role, episodes[episode.role], episode);
        cursor = stop;
      }
      add(cursor, end, role, t.episodes?.length && themes.length === 1 ? names.return : names[t.role]);
      endBar = t.startBar + t.bars;
    }
    return themes[0].startBar === 0 && endBar === bars ? out : [];
  }
  function keySegments(dur) {
    if (!Number.isFinite(dur) || dur <= 0) return [];
    const plan = song && song.plan;
    if (plan && plan.compositionVersion === 3) return structuredSegments(plan, dur);
    const form = plan && plan.form, bars = plan && plan.bars;
    if (!form || !bars || !dur) return [];
    let bar = 0; const out = [];
    for (const seg of String(form).split('||').map(x => x.trim())) {
      const t = seg.match(/^transition\s*->\s*([A-G][#b]?)\s+(\w+)/i), m = seg.match(/^.*?\[\s*([A-G][#b]?)\s+(\w+)[^\]]*?(\d+)\s*bars/);
      const n = t ? 2 : m ? Number(m[3]) : 0; if (!n) continue;
      const k = t || m, name = t ? 'transition' : seg.split('[')[0];
      const role = t ? 'transition' : /danger/i.test(name) ? 'danger' : /reflect/i.test(name) ? 'reflect' : /mortacia/i.test(name) ? 'mortacia' : 'room';
      out.push({ start: bar / bars * dur, end: (bar + n) / bars * dur, startBar: bar, endBar: bar + n, role, pc: pcOf(k[1]), scale: MODES[k[2].toLowerCase()] ? k[2].toLowerCase() : 'minor' });
      bar += n;
    }
    return out.filter(x => x.pc !== null);
  }
  function songKeyNow() {
    const a = music(); if (!song) return null;
    const dur = a && Number.isFinite(a.duration) && a.duration > 0 ? a.duration : song.plan && song.plan.seconds;
    const segs = keySegments(dur); if (!segs.length) { const pc = pcOf(song.key); return pc === null ? null : { pc, scale: MODES[song.scale] ? song.scale : 'minor' }; }
    const t = a ? a.currentTime : 0;
    return segs.find(x => t >= x.start && t < x.end) || segs[0];
  }
  let keyNow = null, lastMusicT = 0;
  function ambKeyTick() {
    if (!ctx || !ambLayers.some(l => l.keyed)) return;
    const k = songKeyNow(); if (!k) return;
    const a = music(), t = a ? a.currentTime : 0, jumped = Math.abs(t - lastMusicT) > 2; lastMusicT = t;
    if (!keyNow || keyNow.pc !== k.pc) {
      const rate = Math.pow(2, wrap(k.pc - 9) / 12), now = ctx.currentTime, glide = !keyNow || jumped ? 0.6 : 4; // movement change: slow glide
      for (const l of ambLayers) if (l.keyed === 'drone' && l.src) {
        const p = l.src.playbackRate; p.cancelScheduledValues(now); p.setValueAtTime(p.value, now); p.linearRampToValueAtTime(rate, now + glide);
      }
    }
    keyNow = k;
  }
  const pendingNotes = []; // notes scheduled ahead; cancelled on seek / mode switch so nothing lands off-grid
  async function fireNote(l, k, when, deg, gain) {
    const scale = MODES[k && k.scale] || MODES.minor, semis = wrap((k ? k.pc : 9) + scale[deg % 7] - 9);
    const g=ctx.createGain();g.gain.value=gain*l.level;g.connect(l.g);const rec={src:null,at:Math.max(when,ctx.currentTime)},epoch=effectEpoch;pendingNotes.push(rec);
    const done=()=>{rec.src?.dispose();g.disconnect();const i=pendingNotes.indexOf(rec);if(i>=0)pendingNotes.splice(i,1);};
    try{rec.src=await sidSource(l.buf,g,{rate:Math.pow(2,semis/12)});if(rec.cancelled||l.dead||epoch!==effectEpoch){done();return;}
      rec.src.onended=done;await rec.src.play(rec.at);
    }catch(error){done();console.warn('[SIDAmbience] note unavailable:',error.message);}
  }

  // --- ambience rhythm ---
  // Ambience follows the score's sixteenth grid through tempo changes, synced to
  // the player's currentTime through a smoothed audio-clock offset.
  // Events are scheduled 0.7 s ahead on the WebAudio clock:
  //   drips:    offbeat/syncopated sixteenth patterns per movement (dense in Danger, sparse in Reflection);
  //   howls:    on the downbeat of each phrase (8 bars, 4 in Danger);
  //   chant:    a swell on every bar (one chord per bar in these progressions);
  //   noise layers: gain + low-pass swells shaped to the phrase (rise over 3 bars, hold, recede over the last 2),
  //             with intensity by movement (Danger strong, Reflection gentle).
  // When the music is paused, or there is no song data, a free-running formula plays instead: random gusts and
  // random event timing.
  const DRIP_PATTERNS = { room: [[2, 6, 10, 14], [2, 7, 10, 14], [6, 14], [2, 6, 11, 14]],
    danger: [[2, 3, 6, 7, 10, 11, 14], [2, 6, 7, 10, 14, 15], [1, 2, 6, 10, 11, 14], [2, 5, 6, 10, 13, 14]],
    reflect: [[6], [14], [], [10]], mortacia: [[6, 14], [2, 14], [6, 11], [14]], transition: [[2, 6, 10, 14]] };
  const INTENSITY = { danger: 1.35, room: 1, mortacia: 0.9, reflect: 0.6, transition: 0.8 };
  const phraseEnv = x => x < 0.375 ? 0.35 + 0.65 * x / 0.375 : x < 0.75 ? 1 : 1 - 0.65 * (x - 0.75) / 0.25;
  let clkOff = null, schedTo = null, rhythmMode = '', gridSig = '', dripCount = 0;
  const evLog = [];
  function rampTo(param, v0, v1, t0, t1) { param.linearRampToValueAtTime(v1, t1); } // consecutive ramps are continuous (v1 of one bar = v0 of next), so no setValueAtTime: after a mode switch/seek the first ramp glides from the held value, no jump
  function resetAutomation(now) {
    for (const r of pendingNotes.slice()) if (r.at > now + 0.005) { r.cancelled=true;try { r.src?.stop(); } catch {} }
    for (let i = evLog.length - 1; i >= 0 && evLog[i].when > now + 0.005; i--) evLog[i].cancelled = true;
    for (const l of ambLayers) for (const p of [l.mod && l.mod.gain, l.filt && l.filt.frequency]) if (p) { p.cancelScheduledValues(now); p.setValueAtTime(p.value, now); }
  }
  function gridEvents(n, when, segs, spb, k) {
    const bar = Math.floor(n / 16), pos = n % 16, seg = segs.find(x => bar >= x.startBar && bar < x.endBar) || segs[0];
    const rel = bar - seg.startBar, role = seg.role, phraseLen = role === 'danger' ? 4 : 8;
    for (const l of ambLayers) {
      if (l.dead) continue;
      if (l.tag === 'drips' && l.keyed === 'note') {
        const pats = DRIP_PATTERNS[role] || DRIP_PATTERNS.room, pat = pats[rel % pats.length];
        if (pat.includes(pos)) { fireNote(l, seg, when, [4, 2, 0, 2, 4, 6, 4, 2][dripCount++ % 8], pos % 4 === 2 ? 0.55 : 0.4); evLog.push({ kind: 'drip', when, n }); }
      } else if (l.tag === 'howls' && l.keyed === 'note' && pos === 0 && rel % phraseLen === 0) {
        fireNote(l, seg, when, [0, 4, 0, 2][(rel / phraseLen) % 4], 0.75); evLog.push({ kind: 'howl', when, n });
      } else if (l.keyed === 'drone' && l.mod && pos === 0) {
        const p = l.mod.gain; p.linearRampToValueAtTime(0.6, when); p.linearRampToValueAtTime(1, when + spb * 0.35); p.linearRampToValueAtTime(0.6, when + spb * 0.95);
        evLog.push({ kind: 'swell', when, n });
      } else if (l.cont && pos === 0) {
        const I = INTENSITY[role] || 1, x0 = (rel % phraseLen) / phraseLen, x1 = (rel % phraseLen + 1) / phraseLen;
        const e0 = phraseEnv(x0) * I, e1 = phraseEnv(x1) * I;
        rampTo(l.mod.gain, e0, e1, when, when + spb);
        rampTo(l.filt.frequency, 500 + 3000 * Math.min(1, e0), 500 + 3000 * Math.min(1, e1), when, when + spb);
        if (l === ambLayers.find(x => x.cont)) evLog.push({ kind: 'phrase', when, n, x0: +x0.toFixed(3), e0: +e0.toFixed(2) });
      }
    }
    if (evLog.length > 400) evLog.splice(0, evLog.length - 300);
  }
  function rhythmTick() {
    if (!ctx || !ambLayers.length) return;
    const a = music(), now = ctx.currentTime, k = songKeyNow();
    const dur = a && Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
    const segs = song && dur ? keySegments(dur) : [], bars = song && song.plan && song.plan.bars;
    const audible = !settings.muted && Number(settings.music) > 0.02 && a && !a.muted; // muted/silent music -> ambience runs its own free rhythm
    const playing = audible && !a.paused && !a.seeking && segs.length && bars && !crossfading;
    const mode = playing ? 'grid' : 'free';
    if (mode !== rhythmMode) { resetAutomation(now); rhythmMode = mode; schedTo = null; clkOff = null; lastGridTime = undefined; }
    if (playing) {
      const grid = scoreGrid(song.plan, dur), tm = a.currentTime, off = now - tm, sig = (a.currentSrc || '') + '|' + dur;
      const wrapped = sig === gridSig && schedTo >= dur && lastGridTime >= dur - .7 && tm < .7;
      if (wrapped) schedTo -= dur;
      lastGridTime = tm;
      if (clkOff === null || Math.abs(off - clkOff) > 0.08) clkOff = off; else clkOff += (off - clkOff) * 0.2; // smoothed music->audio clock
      if (sig !== gridSig || schedTo === null || schedTo < tm - 0.15 || schedTo > tm + 1) { // new song, seek, rewind, FF
        if (schedTo !== null) resetAutomation(now);
        gridSig = sig; schedTo = tm;
      }
      const to = tm + 0.7;
      const emit = (t0, t1, add) => {
        for (let n = grid.after(t0); n < grid.units && grid.at(n) <= t1 + 1e-9; n++) {
          const when = clkOff + grid.at(n) + add, bar = Math.floor(n / 16) * 16;
          if (when >= now - 0.01) gridEvents(n, when, segs, grid.at(bar + 16) - grid.at(bar), k);
        }
      };
      if (to > dur) {
        emit(schedTo, dur, 0);
        emit(schedTo < dur ? -1 : schedTo - dur, to - dur, dur);
      } else emit(schedTo, to, 0);
      schedTo = to;
      return;
    }
    // free-running: organic gusts and random events (paused music or no song data)
    for (const l of ambLayers) {
      if (l.dead) continue;
      if (l.cont && now >= (l.gustAt || 0)) {
        const v = 0.35 + Math.random() * 0.9, d = 2 + Math.random() * 4;
        l.mod.gain.cancelScheduledValues(now); l.mod.gain.setValueAtTime(l.mod.gain.value, now); l.mod.gain.linearRampToValueAtTime(v, now + d);
        l.filt.frequency.cancelScheduledValues(now); l.filt.frequency.setValueAtTime(l.filt.frequency.value, now); l.filt.frequency.linearRampToValueAtTime(500 + 2800 * Math.min(1, v), now + d);
        l.gustAt = now + d + Math.random() * 3;
      } else if (l.keyed === 'drone' && l.mod && now >= (l.gustAt || 0)) {
        const d = 3 + Math.random() * 4; l.mod.gain.setValueAtTime(l.mod.gain.value, now); l.mod.gain.linearRampToValueAtTime(0.6 + Math.random() * 0.4, now + d); l.gustAt = now + d;
      } else if (l.keyed === 'note' && now >= (l.nextAt || 0)) {
        fireNote(l, k, now, l.tag === 'howls' ? [0, 4, 0, 2][Math.floor(Math.random() * 4)] : Math.floor(Math.random() * 7), l.tag === 'howls' ? 0.75 : 0.55 * (0.5 + Math.random() * 0.5));
        l.nextAt = now + (l.tag === 'howls' ? 7 + Math.random() * 9 : 0.8 + Math.random() * 2.7);
      }
    }
  }
  setInterval(() => { ambKeyTick(); rhythmTick(); }, 100);

  async function setAmbience(list, roomKey) {
    const keyed = !!songKeyNow();
    const layers = normalizeAmb(list), sig = roomKey + '|' + layers.map(l => l.tag + l.level).join(',') + '|' + (keyed ? 'k:' + (song.title || '') : '') + '|' + sidMode() + '|' + compositionChip();
    if (sig === ambKey) return; ambKey = sig;
    if (!audio()) return;
    // Keep the old ambience alive while an extended palette is being prepared.
    await Promise.all(layers.map(l => load(keyed && KEYED[l.tag] ? KEYED[l.tag] : 'amb_' + l.tag)));
    if (ambKey !== sig) return;
    const t = ctx.currentTime, old = ambLayers; ambLayers = [];
    old.forEach(l => { l.dead = true; try { l.g.gain.cancelScheduledValues(t); l.g.gain.setValueAtTime(l.g.gain.value, t); l.g.gain.linearRampToValueAtTime(0, t + 2.5); if (l.src) l.src.stop(t + 2.6); setTimeout(() => { try { l.g.disconnect(); } catch {} }, 3000); } catch {} });
    keyNow = null;
    const h = hash(roomKey);
    for (const [i, l] of layers.entries()) {
      if (keyed && KEYED[l.tag]) {
        const kb = await load(KEYED[l.tag]); if (!kb || ambKey !== sig) continue;
        const g = ctx.createGain(), mod = ctx.createGain(), ao = ambOut(l.tag, roomKey); g.gain.value = 0; g.connect(mod); mod.connect(ao.node);
        g.gain.linearRampToValueAtTime((l.tag === 'chant' ? AMB_TRIM.chant : 1) * l.level, ctx.currentTime + 3);
        if (l.tag === 'chant') {
          const k = songKeyNow(),src=await sidSource(kb,g,{loop:true,rate:k?Math.pow(2,wrap(k.pc-9)/12):1,time:((h>>>3)%997)/997*kb.duration});
          if(ambKey!==sig){src.dispose();g.disconnect();return;}await src.play();
          mod.gain.value = 0.8; ambLayers.push({ src, g, mod, keyed: 'drone', tag: l.tag, place: ao.place });
        } else ambLayers.push({ g, mod, keyed: 'note', tag: l.tag, place: ao.place, buf: kb, level: l.level, nextAt: ctx.currentTime + 0.5 + Math.random() * 2 });
        continue;
      }
      const buf = await load('amb_' + l.tag); if (!buf || ambKey !== sig) continue;
      const g = ctx.createGain();
      // continuous layer: src -> g (fade/level) -> mod (phrase swells / gusts) -> low-pass (brightens with the swell)
      const mod = ctx.createGain(), filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 2500; filt.Q.value = 0.7; mod.gain.value = 0.8;
      const ao = ambOut(l.tag, roomKey); g.gain.value = 0;g.connect(mod); mod.connect(filt); filt.connect(ao.node);
      const src=await sidSource(buf,g,{loop:true,rate:.9+((h>>(i*5))&31)/155,time:((h>>>3)%997)/997*buf.duration});
      if(ambKey!==sig){src.dispose();g.disconnect();return;}await src.play();
      g.gain.linearRampToValueAtTime((AMB_TRIM[l.tag] || 1) * l.level, ctx.currentTime + 3);
      ambLayers.push({ src, g, mod, filt, cont: true, tag: l.tag, place: ao.place });
    }
  }
  function roomText() { return window.lastServerGameConsole || window.latestUpdatedData?.roomDescription || ''; }
  function applyRoomAmbience(roomKey) {
    const tags = ambByRoom.get(roomKey) || keywordAmbience(roomText());
    setAmbience(tags, roomKey);
  }

  function setBus(bus, v) {
    if (!bus || !ctx) return;
    const t = ctx.currentTime; bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(v, t); bus.gain.value = v;
  }
  function applyVolumes() {
    setBus(sfxBus, settings.muted ? 0 : Number(settings.sfx) || 0);
    setBus(ambBus, settings.muted ? 0 : Number(settings.amb) || 0);
    setBus(voiceBus, settings.muted ? 0 : Number(settings.voice ?? 1));
    menuMusic?.syncVolume();
    setMusicVolume();
  }

  // --- text classification (combat log lines and narrative) ---
  const recentLines = new Map();
  function fresh(line) {
    const now = Date.now(); for (const [k, t] of recentLines) if (now - t > 5000) recentLines.delete(k);
    if (recentLines.has(line)) return false; recentLines.set(line, now); return true;
  }
  function combatSounds(text) {
    const out = [];
    for (const raw of String(text || '').split(/\n|<br\s*\/?>/i)) {
      const line = raw.replace(/<[^>]+>/g, '').trim(); if (!line || !fresh(line)) continue;
      try { combatVoices(line); } catch (e) {}
      try { window.CharacterMotion3D?.cueFromCombatLine?.(line, namesIn(line), performance.now()); } catch (e) {}
      try { window.CombatMapPoses?.observe?.(line,namesIn(line),performance.now()); } catch (e) {}
      const who = namesIn(line), tgt = /is killed by|is slain|dies\b|falls before|is destroyed|has been defeated|takes \d+ damage/i.test(line) ? who[0] : (who[1] || who[0]);
      const n0 = out.length;
      if (/is killed by|is slain|dies\b|falls before|is destroyed|has been defeated/i.test(line)) out.push('monster_death');
      else if (/critical/i.test(line)) out.push('crit');
      else if (/\bhits\b.*\bfor \d+|takes \d+ damage/i.test(line)) out.push(/fire|flame|burn|lightning/i.test(line) ? 'fireball' : 'hit');
      else if (/\bmisses\b|\bdodges\b|\bparries\b/i.test(line)) out.push('miss');
      else if (/\bcasts?\b|\bspell\b|\bmagic missile\b/i.test(line)) out.push(/fire|flame|burn|lightning|blast/i.test(line) ? 'fireball' : 'spell');
      else if (/\bheal(s|ed)?\b|\bcure[sd]?\b|\brestores?\b/i.test(line)) out.push('heal');
      else if (/all monsters have been defeated|victory/i.test(line)) out.push('quest');
      if (out.length > n0 && tgt && out[n0] !== 'quest') out[n0] = [out[n0], { at: tgt }];
    }
    if (out.length) sequence(out);
  }
  // Combat outcomes arrive when the engine commits each action. Play the
  // exact actors' existing poses and sounds once, even if the later round log
  // repeats the same hit or miss.
  let effectsActionId = '', effectsSequence = 0;
  function combatActionEffects(event) {
    const active = window.actionDiceState?.active, entry = event.entry;
    if (active?.id !== event.actionId || active.geoKey !== event.geoKey || !entry?.id) return;
    const sequence = Number(entry.id.slice(event.actionId.length + 1));
    if (!entry.id.startsWith(event.actionId + ':') || !Number.isSafeInteger(sequence) || sequence <= 0) return;
    if (effectsActionId !== event.actionId) { effectsActionId = event.actionId; effectsSequence = 0; }
    if (sequence <= effectsSequence) return;
    effectsSequence = sequence;
    if (entry.kind === 'notice') { combatSounds(entry.text); return; }
    if (entry.kind !== 'hit' && entry.kind !== 'miss') return;
    const now = performance.now(), hit = entry.kind === 'hit', dead = hit && entry.state === 'Dead';
    window.CombatMapPoses?.cue(entry.actor, entry.target, now);
    window.CharacterMotion3D?.cueAction(entry.actor, 'attack', now);
    if (hit) window.CharacterMotion3D?.cueAction(entry.target, dead ? 'death' : 'pain', now + 180);
    voiceSound(entry.actor, 'attack');
    if (hit) setTimeout(() => voiceSound(entry.target, dead ? 'death' : 'pain'), 180);
    play(hit ? 'hit' : 'miss', { at: entry.target, delay: 0.18 });
  }
  function narrativeSounds(text) {
    const t = String(text || '').slice(-1500);
    if (/\b(door|gate|portcullis|hatch|lid)\b[^.]{0,40}\b(open|opens|opened|creaks|swings|unlock)|\b(open|opens|opened|unlock|unlocks|unlocked|push|pushes)\b[^.]{0,30}\b(door|gate|portcullis|hatch|chest|lid)\b/i.test(t)) play('door', { pan: (Math.random() - 0.5) * 0.3 });
    if (/\b(gold|coins?|gems?|jewels?|treasure)\b/i.test(t) && /\b(take|takes|took|pick|picks|picked|pocket|collect|loot|find|found)\b/i.test(t)) play('coins', { pan: (Math.random() - 0.5) * 0.3 });
    else if (/\b(you|she|he|mortacia)\b[^.]{0,20}\b(pick(s|ed)? up|take(s)?|took|grab(s|bed)?|pocket(s|ed)?|obtain(s|ed)?)\b/i.test(t)) play('pickup', { pan: (Math.random() - 0.5) * 0.3 });
    if (/\b(cast|casts|incantation|spell|arcane|conjure|summon)/i.test(t)) play(/fire|flame|burn|lightning/i.test(t) ? 'fireball' : 'spell');
    if (/\b(heal|healed|heals|healing|restored|cured)\b/i.test(t)) play('heal');
    if (/\b(level up|levels up|gains? a level|reached level)\b/i.test(t)) play('levelup');
  }
  let chatLen = 0, chatTimer = null;
  function watchChat() {
    const el = document.getElementById('chatlog'); if (!el) return setTimeout(watchChat, 1000);
    chatLen = el.textContent.length;
    new MutationObserver(() => { clearTimeout(chatTimer); chatTimer = setTimeout(() => {
      const txt = el.textContent; if (txt.length <= chatLen) { chatLen = txt.length; return; }
      const added = txt.slice(chatLen); chatLen = txt.length;
      if (added.length < 4000) { narrativeSounds(added); chatVoices(added); } // ignore wholesale log restores
    }, 120); }).observe(el, { childList: true, subtree: true, characterData: true });
  }

  // --- character voices v2: per-character SID-style voice synthesis (WebAudio) ---
  // Each character gets a voice "suite" derived from their data (getDungeonLifeContext().actors: sprite.spec race/class/sex/
  // level/traits, personality/voice/history/motivation/job). One continuous SID-like voice per utterance (pulse/saw/tri
  // oscillators sharing one pitch control, sub-octave rasp AM, noise breath, two resonant formant band-passes, small room
  // tail). Every gain/pitch/formant move is a setTargetAtTime glide, so there are no clicks. Doom-style sets per character:
  // sight, pain, death, attack, plus signature sounds (laugh, sigh, grunt, hiss); every play is pitch-varied.
  const VOWELS = { a: [730, 1090], e: [530, 1840], i: [300, 2200], o: [570, 840], u: [330, 870], ae: [660, 1720], uh: [520, 1190] };
  const actorByName = name => (window.getDungeonLifeContext?.()?.actors || []).find(x => x && x.name === name);
  // round3 voice spec: assigned once at character creation (game.js ensureCharacterSpriteData) and stored on the actor
  // (character.voiceSpec, also kept in the party registry), so a character sounds the same in every room even when the room's
  // actor data lacks personality/traits. Seeded deterministically from name + race + personality.
  const specOf = a => (a && a.voiceSpec) || (window._partyCharacterRegistry && a && window._partyCharacterRegistry[a.name] && window._partyCharacterRegistry[a.name].voiceSpec) || null;
  function accentFor(P, a) { const sp = (a && a.sprite && a.sprite.spec) || {}, s = [P.name, sp.race || a.race || a.Race, sp.class || a.class || a.Class, P.kind].join(' ').toLowerCase();
    if (/mortacia/.test(s)) return 'midatl'; if (P.kind === 'undead' || /necro|wraith|shade|ghost|lich/.test(s)) return 'shade'; if (/\b(orc|ogre|troll|brute)/.test(s)) return 'orc';
    if (/goblin|kobold|snake|lizard|naga|serpent/.test(s)) return 'hiss'; if (/elf|elven|fae|fey|sylph/.test(s)) return 'elf'; if (/dwar|giant|north/.test(s)) return 'northern';
    if (P.kind === 'regal') return 'regal'; if (/\b(old|farmer|peasant|innkeep)/.test(s)) return 'rural'; return 'party'; }
  function voiceSpecOf(actor) { const a = actor || {}, base = voiceProfileRaw(a), sp = (a.sprite && a.sprite.spec) || {};
    const seed = hash([base.name, sp.race || a.race || a.Race || '', a.personality || a.Personality || ''].join('|')), j = i => (((seed >>> (i * 4)) & 15) / 15 - 0.5);
    return { v: 2, accent: accentFor(base, a), kind: base.kind, f0: +(base.f0 * (1 + 0.06 * j(0))).toFixed(1), fs: +base.fs.toFixed(3), range: +(base.range * (1 + 0.1 * j(1))).toFixed(2),
      rate: +(base.rate * (1 + 0.06 * j(2))).toFixed(2), breath: +base.breath.toFixed(3), rasp: +base.rasp.toFixed(3),
      ...voiceDetails(base.name), pauses: base.pauses, race: String(sp.race || a.race || a.Race || '') }; }
  function voiceDetails(name) { const r = i => (hash(name + '#detail' + i) % 1000) / 1000;
    return { warm: +(0.05 + r(1) * 0.3).toFixed(3), bright: +(0.85 + r(2) * 0.3).toFixed(3),
      vibAmt: +(0.45 + r(3) * 0.85).toFixed(3), vibRate: +(4.1 + r(4) * 2.3).toFixed(3),
      fineKeep: +(0.7 + r(5) * 0.25).toFixed(3), decl: +(1.3 + r(6) * 1.4).toFixed(3) }; }
  function voiceProfile(nameOrActor) { const a = typeof nameOrActor === 'object' && nameOrActor ? nameOrActor : (actorByName(nameOrActor) || { name: nameOrActor }), P = voiceProfileRaw(a), S = specOf(a);
    Object.assign(P, voiceDetails(P.name));
    if (S) for (const key of ['kind', 'f0', 'fs', 'range', 'rate', 'breath', 'rasp', 'accent', 'warm', 'bright', 'vibAmt', 'vibRate', 'fineKeep', 'decl', 'pauses', 'race']) if (S[key] != null) P[key] = S[key];
    if (S && S.v !== 2) { P.pauses = S.pauses ?? 1; P.race = S.race ?? ''; }
    Object.assign(P, window.PantheonCharacters?.canon(P.name)?.voiceProfile || {});
    if (!P.accent) P.accent = accentFor(P, a);
    return P; }
  function voiceWireProfile(actor) { const P = voiceProfile(actor), out = { name: P.name };
    for (const key of ['kind', 'f0', 'fs', 'range', 'rate', 'breath', 'rasp', 'accent', 'warm', 'bright', 'vibAmt', 'vibRate', 'fineKeep', 'decl', 'pauses', 'race']) if (P[key] != null) out[key] = P[key];
    return out; }
  function voiceProfileRaw(nameOrActor) {
    const a = typeof nameOrActor === 'object' && nameOrActor ? nameOrActor : (actorByName(nameOrActor) || { name: nameOrActor });
    const name = String(a.name || ''), sp = a.sprite?.spec || {}, tr = sp.traits || {};
    const canon = window.PantheonCharacters?.canon(name);
    const race = sp.race || a.race || '', cls = sp.class || a.class || '', sex = canon?.sex || sp.sex || a.sex || '';
    const desc = [name, race, cls, a.job, a.activity].filter(Boolean).join(' '), pers = [a.personality, a.voice, a.motivation, a.history].filter(Boolean).join(' ');
    const all = desc + ' ' + pers, hr = i => (hash(name + '#' + i) % 1000) / 1000, has = rx => rx.test(all);
    let kind = 'humanoid';
    if (canon?.voiceProfile?.kind) kind = canon.voiceProfile.kind;
    else if (/mortacia|suzerain|\bking\b|\bqueen\b|\blord\b|emperor|empress|overlord|archon|goddess|\bgod\b|monarch|tyrant/i.test(desc) || (sp.level || 0) >= 18) kind = 'regal';
    else if (/wraith|ghost|spirit|spectr|shade|lich|skelet|zombie|revenant|banshee|undead|vampir|ghoul|wight|phantom|bonecaller|necro|mummy/i.test(desc) || tr.bodyPlan === 'spectral' || (tr.translucency || 0) >= 0.35) kind = 'undead';
    else if (/wolf|bear|beast|hound|jackal|drake|dragon|wyrm|serpent|spider|scorpion|\brat\b|boar|lion|hyena|vulture|\bbat\b|worm|basilisk|hydra|chimera|manticore/i.test(desc) && (a.type === 'monster' || sp.isMonster || tr.head === 'beast')) kind = 'beast';
    const fem = /^f/i.test(sex), male = /^m/i.test(sex);
    const size = { tiny: 1.45, small: 1.2, medium: 1, large: 0.78, huge: 0.62, giant: 0.55 }[tr.size] || 1;
    const build = /heavy|stocky|massive|bulky/i.test(tr.build || '') ? 0.92 : /slender|thin|wiry/i.test(tr.build || '') ? 1.06 : 1;
    let f0 = (fem ? 200 : male ? 112 : 145) * size * build * (0.88 + hr(1) * 0.24) * (kind === 'regal' ? 0.8 : kind === 'beast' ? 0.62 : 1);
    if (has(/\b(old|elder|ancient|aged)\b/i)) f0 *= 0.93;
    const fs = (fem ? 1.12 : 1) * Math.sqrt(size) * (0.94 + hr(2) * 0.12) * (kind === 'beast' ? 0.8 : 1);
    const mix = kind === 'regal' ? { pulse: 0.45, saw: 0.55, tri: 0.35 } : kind === 'undead' ? { pulse: 0.12, saw: 0.05, tri: 0.35 }
      : kind === 'beast' ? { pulse: 0.3, saw: 0.8, tri: 0.2 } : { pulse: 0.7, saw: 0.15 + hr(3) * 0.3, tri: 0.25 };
    const breath = Math.min(1, (kind === 'undead' ? 0.75 : 0.06 + hr(5) * 0.12) + (has(/\b(old|elder|weary|frail|tired|wounded|dying)\b/i) ? 0.15 : 0) + (tr.translucency || 0) * 0.4);
    const rasp = Math.min(0.9, (kind === 'beast' ? 0.65 : 0) + (tr.fangs || tr.tusks ? 0.2 : 0) + hr(6) * 0.08
      + (has(/\b(orc|ogre|troll|goblin|gnoll|dwarf|brute|barbarian|gruff|harsh|growl|rough|gravel|smok)/i) ? 0.25 : 0) + (kind === 'regal' ? 0.08 : 0));
    const nervous = has(/nervous|anxious|skittish|jittery|frighten|timid/i);
    const vib = (kind === 'regal' ? 14 : 4 + hr(7) * 6) + (has(/\b(old|elder|ancient|frail)\b/i) ? 10 : 0) + (nervous ? 6 : 0); // cents
    let rate = kind === 'regal' ? 3.3 : kind === 'undead' ? 3.8 : kind === 'beast' ? 3.6 : 4.6 + hr(9) * 1.1;
    if (has(/clipped|practical|terse|curt|brisk|quick|eager|excit|chatter/i) || nervous) rate += 0.9;
    if (has(/slow|deliberate|calm|weary|grave|ponderous|measured|solemn/i)) rate -= 0.8;
    const range = Math.max(1.2, 3.2 + (has(/cheer|playful|warm|generous|jovial|excit|curious|bright|merry/i) ? 2 : 0) - (has(/cold|bleak|stern|grim|flat|weary|monoton|aloof/i) ? 1.2 : 0) + (kind === 'regal' ? -0.6 : 0));
    const pauses = has(/clipped|terse|curt|brisk/i) ? 0.75 : has(/deliberate|measured|solemn|grave|ponderous/i) ? 1.4 : 1;
    const vset = kind === 'regal' ? ['o', 'a', 'uh', 'u'] : kind === 'undead' ? ['e', 'i', 'uh'] : kind === 'beast' ? ['a', 'uh', 'o']
      : [['a', 'e', 'o', 'uh'], ['i', 'e', 'a', 'ae'], ['o', 'u', 'a', 'uh'], ['ae', 'e', 'i', 'o'], ['a', 'o', 'e', 'i']][hash(name) % 5];
    const sig = [];
    if (has(/humor|jest|laugh|cheer|playful|jovial|bard|merry|wit\b/i)) sig.push('laugh');
    if (has(/regret|weary|sorrow|bleak|melanch|grief|loss|mourn|tired/i)) sig.push('sigh');
    if (kind === 'beast' || has(/warrior|fighter|guard|brute|soldier|barbarian|knight/i)) sig.push('grunt');
    if (kind === 'undead' || has(/serpent|snake|naga|lizard|viper/i)) sig.push('hiss');
    return { name, kind, race, f0, fs, mix, pw: 0.15 + hr(4) * 0.35, breath, rasp, vib, vibRate: 4.5 + hr(8) * 2 + (nervous ? 2 : 0), rate, range, pauses, vset, sig: sig.slice(0, 2), ...canon?.voiceProfile };
  }
  // text -> syllable events {t, dur, semis, semis2, v, v2, amp | br (breath only)}. Long lines: each sentence voices its
  // first ~8-11 words then trails off softly; breaths/pauses at commas and sentence ends; ? rises, ! stresses, . falls.
  function planSpeech(P, text, maxSec = 14) {
    const ev = [], sents = String(text).replace(/["\u201c\u201d]/g, '').match(/[^.!?\u2026;:]+[.!?\u2026;:]*/g) || [];
    let t = 0.05, r = hash(P.name + '|' + text) || 1; const rnd = () => ((r = Math.imul(r ^ (r >>> 15), 2246822519) ^ 0x9e3779b9) >>> 0) / 4294967296;
    const syl = 1 / P.rate, cap = 8 + (hash(P.name) % 4);
    for (const s of sents) {
      if (t > maxSec) break;
      const words = s.trim().split(/\s+/).filter(Boolean); if (!words.length) continue;
      const end = (s.trim().match(/[.!?\u2026;:]+$/) || [''])[0], q = end.includes('?'), ex = end.includes('!');
      const nVoiced = Math.min(words.length, cap), trunc = words.length > cap;
      const sylls = []; words.slice(0, nVoiced).forEach(w => { const n = Math.max(1, Math.min(3, (w.toLowerCase().match(/[aeiouy]+/g) || []).length));
        for (let k = 0; k < n; k++) sylls.push({ last: k === n - 1, comma: k === n - 1 && /[,\u2014-]$/.test(w) }); });
      if (trunc) sylls.push({ last: true, trail: 1 }, { last: true, trail: 2 }); // trail-off murmur
      const N = sylls.length, stress = ex ? Math.floor(rnd() * Math.min(3, N)) : -1;
      sylls.forEach((x, i) => {
        const pos = i / Math.max(1, N - 1); let semis = P.range * (0.45 - 0.7 * pos) + (rnd() - 0.5) * P.range * 0.5, amp = 0.55 + rnd() * 0.25;
        if (q && i >= N - 3) semis += P.range * (0.5 + (i - (N - 3)) * 0.45);
        if (!q && i === N - 1) semis -= P.range * 0.5;
        if (i === stress) { semis += P.range * 0.7; amp = 1; }
        if (x.trail) amp *= x.trail === 1 ? 0.45 : 0.25; else if (trunc && pos > 0.7) amp *= 1 - (pos - 0.7);
        const d = syl * (0.75 + rnd() * 0.5) * (x.trail ? 1.3 : 1) * (i === N - 1 ? 1.5 : 1);
        const v = P.vset[Math.floor(rnd() * P.vset.length)], v2 = P.vset[Math.floor(rnd() * P.vset.length)];
        ev.push({ t, dur: d, semis, semis2: semis + (i === N - 1 ? (q ? 1.5 : -1.5) : (rnd() - 0.5)), v, v2, amp });
        t += d + (x.last ? 0.035 * P.pauses : 0.005);
        if (x.comma) { if (rnd() < 0.5 + P.breath) ev.push({ t: t + 0.04, dur: 0.18, br: 0.45, v: 'uh' }); t += 0.24 * P.pauses; }
      });
      t += (0.38 + rnd() * 0.15) * P.pauses * (trunc ? 1.2 : 1);
      if (rnd() < 0.35 + P.breath) ev.push({ t: t - 0.3 * P.pauses, dur: 0.24, br: 0.6, v: 'uh' });
    }
    return ev;
  }
  const SOUNDSETS = { // Doom-style per-character sets; semis relative to the speaker's f0, varied per play
    sight: [{ t: 0, dur: 0.75, semis: -3, semis2: 4, v: 'a', v2: 'o', amp: 1, att: 0.06 }],
    pain: [{ t: 0, dur: 0.32, semis: 8, semis2: 1, v: 'ae', v2: 'uh', amp: 1, att: 0.012, rasp: 0.3 }, { t: 0.3, dur: 0.18, br: 0.5, v: 'uh' }],
    death: [{ t: 0, dur: 0.5, semis: 6, semis2: 2, v: 'a', v2: 'o', amp: 1, att: 0.02, rasp: 0.25 }, { t: 0.45, dur: 1.1, semis: 2, semis2: -12, v: 'o', v2: 'u', amp: 0.75, rasp: 0.4 }, { t: 1.4, dur: 0.6, br: 0.4, v: 'u' }],
    attack: [{ t: 0, dur: 0.26, semis: -2, semis2: -5, v: 'uh', v2: 'a', amp: 0.95, att: 0.015, rasp: 0.35 }],
    laugh: [0, 1, 2, 3].map(i => ({ t: i * 0.17, dur: 0.12, semis: 5 - i * 1.2, semis2: 4 - i * 1.2, v: 'a', v2: 'a', amp: 0.8 - i * 0.12, breathy: 0.4 })),
    sigh: [{ t: 0, dur: 0.95, br: 0.85, v: 'a', v2: 'u' }, { t: 0.15, dur: 0.6, semis: 0, semis2: -4, v: 'uh', v2: 'u', amp: 0.25 }],
    grunt: [{ t: 0, dur: 0.22, semis: -5, semis2: -7, v: 'u', v2: 'uh', amp: 0.9, att: 0.015, rasp: 0.3 }],
    hiss: [{ t: 0, dur: 0.8, br: 1, v: 'i', v2: 'e', hiss: true }],
  };
  const evLen = ev => ev.reduce((m, e) => Math.max(m, e.t + e.dur), 0);
  const vAssets = new WeakMap();
  function voiceAssets(ac) {
    let A = vAssets.get(ac); if (A) return A;
    const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ir = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.7), ac.sampleRate), q = ir.getChannelData(0);
    for (let i = 0; i < q.length; i++) { const x = i / ac.sampleRate; q[i] = (Math.random() * 2 - 1) * Math.exp(-x * 7) * Math.min(1, x / 0.004) * 0.5; }
    A = { nb, ir }; vAssets.set(ac, A); return A;
  }
  function pulseWave(ac, pw) { const n = 32, re = new Float32Array(n), im = new Float32Array(n); for (let k = 1; k < n; k++) im[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * pw); return ac.createPeriodicWave(re, im); }
  // render one utterance (event list) for profile P into dest at t0
  function synthVoice(ac, dest, P, ev, t0, o = {}) {
    const { nb, ir } = voiceAssets(ac), vary = o.vary || 0, k = o.keySnap || null;
    const endT = t0 + evLen(ev) + 0.15;
    const out = ac.createGain(); out.gain.value = 0; out.gain.setTargetAtTime(o.vol ?? 0.7, t0, 0.01); out.gain.setTargetAtTime(0, endT, 0.05);
    const wet = ac.createConvolver(); wet.buffer = ir; const wg = ac.createGain(); wg.gain.value = 0.22; out.connect(dest); out.connect(wet); wet.connect(wg); wg.connect(dest);
    const pitch = ac.createConstantSource(); pitch.offset.value = 0; const oscs = [];
    const lfo = ac.createOscillator(); lfo.frequency.value = P.vibRate; const lg = ac.createGain(); lg.gain.value = P.vib; lfo.connect(lg);
    const mk = (type, g, mult = 1) => { if (g <= 0) return null; const os = ac.createOscillator(); if (type === 'pulse') os.setPeriodicWave(pulseWave(ac, P.pw)); else os.type = type === 'saw' ? 'sawtooth' : 'triangle';
      os.frequency.value = P.f0 * mult; pitch.connect(os.detune); lg.connect(os.detune); const gg = ac.createGain(); gg.gain.value = g; os.connect(gg); oscs.push(os); return gg; };
    const bus = ac.createGain(); [mk('pulse', P.mix.pulse), mk('saw', P.mix.saw), mk('tri', P.mix.tri)].forEach(g => g && g.connect(bus));
    const am = ac.createGain(); am.gain.value = 1 - P.rasp * 0.5; bus.connect(am); // rasp: sub-octave amplitude modulation (growl)
    const sub = mk('pulse', 1, 0.5), subAmt = ac.createGain(); subAmt.gain.value = P.rasp * 0.5; sub.connect(subAmt); subAmt.connect(am.gain);
    const F1 = ac.createBiquadFilter(), F2 = ac.createBiquadFilter(), lp = ac.createBiquadFilter(); F1.type = F2.type = 'bandpass'; F1.Q.value = 5; F2.Q.value = 8; lp.type = 'lowpass'; lp.frequency.value = 900 * P.fs; lp.Q.value = 0.5;
    const g1 = ac.createGain(), g2 = ac.createGain(), g3 = ac.createGain(); g1.gain.value = 1.6; g2.gain.value = 1.1; g3.gain.value = 0.25;
    am.connect(F1); am.connect(F2); am.connect(lp); F1.connect(g1); F2.connect(g2); lp.connect(g3);
    const vAmp = ac.createGain(); vAmp.gain.value = 0; [g1, g2, g3].forEach(g => g.connect(vAmp)); vAmp.connect(out);
    const nz = ac.createBufferSource(); nz.buffer = nb; nz.loop = true; const nf = ac.createBiquadFilter(); nf.type = 'bandpass'; nf.Q.value = 1.2; nf.frequency.value = 2000 * P.fs;
    const bAmp = ac.createGain(); bAmp.gain.value = 0; nz.connect(nf); nf.connect(bAmp); bAmp.connect(out);
    const a0 = 12 * Math.log2(P.f0 / 220);
    const snap = s => { if (!k) return s; const sc = MODES[k.scale] || MODES.minor; let best = s, bd = 99;
      for (let oc = -3; oc <= 2; oc++) for (const d of sc) { const n = k.pc - 9 + d + oc * 12 - a0, dd = Math.abs(n - s); if (dd < bd) { bd = dd; best = n; } } return best; };
    for (const e of ev) {
      const t = t0 + e.t, v1 = VOWELS[e.v] || VOWELS.a, v2 = VOWELS[e.v2 || e.v] || v1, att = e.att || 0.025;
      if (e.br) { // breath / hiss: noise only
        nf.frequency.setTargetAtTime((e.hiss ? 4200 : v1[1] * 1.3) * P.fs, t, 0.03); nf.frequency.setTargetAtTime((e.hiss ? 3600 : v2[1]) * P.fs, t + e.dur * 0.5, e.dur * 0.3);
        bAmp.gain.setTargetAtTime(e.br * (0.25 + P.breath * 0.35), t, e.dur * 0.18); bAmp.gain.setTargetAtTime(0, t + e.dur * 0.55, e.dur * 0.2);
      }
      if (e.semis === undefined) continue;
      const s1 = snap(e.semis + vary), s2 = k ? snap((e.semis2 ?? e.semis) + vary) : (e.semis2 ?? e.semis) + vary;
      pitch.offset.setTargetAtTime(s1 * 100, Math.max(t0, t - 0.01), 0.025); pitch.offset.setTargetAtTime(s2 * 100, t + e.dur * 0.35, e.dur * 0.35);
      F1.frequency.setTargetAtTime(v1[0] * P.fs, t, 0.025); F2.frequency.setTargetAtTime(v1[1] * P.fs, t, 0.025);
      F1.frequency.setTargetAtTime(v2[0] * P.fs, t + e.dur * 0.4, e.dur * 0.25); F2.frequency.setTargetAtTime(v2[1] * P.fs, t + e.dur * 0.4, e.dur * 0.25);
      const amp = e.amp * (1 - P.breath * 0.5);
      vAmp.gain.setTargetAtTime(amp, t, att); vAmp.gain.setTargetAtTime(amp * 0.8, t + att * 3, e.dur * 0.3); vAmp.gain.setTargetAtTime(0, t + e.dur * 0.72, e.dur * 0.13);
      const br = (P.breath + (e.breathy || 0)) * e.amp * 0.3; if (br > 0.01) { bAmp.gain.setTargetAtTime(br, t, att); bAmp.gain.setTargetAtTime(0, t + e.dur * 0.7, e.dur * 0.15); }
      if (e.rasp) { subAmt.gain.setTargetAtTime(Math.min(0.5, (P.rasp + e.rasp) * 0.5), t, 0.02); subAmt.gain.setTargetAtTime(P.rasp * 0.5, t + e.dur, 0.05); }
    }
    const stopAt = endT + 0.9; for (const n of [pitch, nz, lfo, ...oscs]) { n.start(t0); n.stop(stopAt); }
    return { end: endT, stop: at => { out.gain.cancelScheduledValues(at); out.gain.setTargetAtTime(0, at, 0.03); } };
  }
  const voiceLog = [], speaking = new Map(); let lastSubtitle = '', lastSubtitleAt = 0;
  const voiceOk = () => !(settings.muted || Number(settings.voice ?? 1) <= 0) && audio() && ctx.state === 'running';
  const keyForVoice = P => rhythmMode === 'grid' && P.kind !== 'undead' && P.kind !== 'beast' ? songKeyNow() : null; // key-snap only while music is audible
  function utterance(P, line) { // speech plus an occasional signature sound (laugh/sigh/grunt/hiss)
    const ev = planSpeech(P, line), sig = P.sig.length && hash(line) % 4 === 0 ? P.sig[hash(line + 's') % P.sig.length] : null;
    return { ev: sig ? ev.concat(SOUNDSETS[sig].map(e => ({ ...e, t: e.t + evLen(ev) + 0.25 }))) : ev, sig, syl: ev.filter(e => e.semis !== undefined).length };
  }
  function speakVoice(name, line, opts = {}) {
    if(!name||!line||!voiceOk())return null;
    return speakLine(name,line,opts).catch(error=>{console.warn('[SidVoice]',error.message);return null;});
  }
  const lastCry = new Map();
  async function voiceSound(name, what) { // Doom-style per-character cries, synthesized by SID registers too.
    if (!name || !SOUNDSETS[what] || !voiceOk()) return null;
    const now = ctx.currentTime, key = name + what; if (lastCry.has(key)&&now-lastCry.get(key)<(what==='pain'?.6:1.2))return null;lastCry.set(key,now);
    const P=voiceProfile(name),ticket=speechGeneration,voiceToken={};let player,sp;
    const done=()=>{player?.dispose();sp?.done();speaking.delete(voiceToken);};
    try{const score=await fetchSpeech(name,what,true);if(!voiceOk()||speaking.size>=2)return null;
      if(ticket!==speechGeneration)return null;speaking.set(voiceToken,{stop:done});
      sp=spatialOut(name,0,score.duration+.5,voiceBus);player=await window.HolodekSidPlayer.open(score.bytes,{context:ctx,destination:sp.node,source:await workerSource(),loop:false,onError:error=>{done();console.warn('[SidVoice] vocalization:',error.message);}});
      if(ticket!==speechGeneration){done();return null;}player.onended=done;await player.play();
      if(what==='death'||what==='sight')duck(player.duration,.75);
      voiceLog.push({speaker:P.name,kind:P.kind,cry:what,transport:'live-sid-registers'});if(voiceLog.length>30)voiceLog.shift();return player.duration;
    }catch(error){done();console.warn('[SidVoice] vocalization unavailable:',error.message);return null;}
  }
  const namesIn = line => (window.getDungeonLifeContext?.()?.actors || []).filter(a => a && a.name && line.includes(a.name)).sort((x, y) => line.indexOf(x.name) - line.indexOf(y.name)).map(a => a.name);
  function combatVoices(line) { // hooks on the existing combat log lines: "<A> hits <B> for N", "<B> is killed by <A>", misses
    const who = namesIn(line); if (!who.length) return;
    if (/is killed by|is slain|dies\b|falls before|is destroyed|has been defeated/i.test(line)) return voiceSound(who[0], 'death');
    if (/\bhits\b.*\bfor \d+|takes \d+ damage|critical/i.test(line)) { if (/takes \d+ damage/i.test(line) && who.length === 1) return voiceSound(who[0], 'pain');
      voiceSound(who[0], 'attack'); if (who[1]) setTimeout(() => voiceSound(who[1], 'pain'), 180); return; }
    if (/\bmisses\b|\battacks\b|\bswings\b|\blunges\b/i.test(line)) voiceSound(who[0], 'attack');
  }
  function sightVoices() { // combat starts: visible hostile monsters call out (max two, staggered)
    const hostile = (window.getDungeonLifeContext?.()?.actors || []).filter(a => a && a.type === 'monster' && (a.hp ?? 1) > 0 && /hostile/i.test(a.allegiance || a.state || ''));
    hostile.slice(0, 2).forEach((a, i) => setTimeout(() => voiceSound(a.name, 'sight'), 150 + i * 450));
  }
  function watchVoices() {
    const w = document.getElementById('dungeon-dialogue-words'), c = document.getElementById('dungeon-dialogue-caption');
    if (!w || !c) return setTimeout(watchVoices, 1500);
    const fire = () => { const line = w.textContent.trim(), who = c.textContent.trim(), key = who + '|' + line;
      if (!line || w.closest('[hidden]') || key === lastSubtitle) return;
      lastSubtitle = key; lastSubtitleAt = performance.now(); }; // dialogue speech is driven by dungeonLifeUi -> speakLine (SID voices)
    new MutationObserver(() => setTimeout(fire, 30)).observe(w, { childList: true, characterData: true, subtree: true });
  }
  function chatVoices(text) {
    return; // only lines shown in the dialogue panel are voiced (SID speech); chat-log quotes stay silent
    if (performance.now() - lastSubtitleAt < 1500) return;
    const actors = (window.getDungeonLifeContext?.()?.actors || []).filter(a => a && a.name && a.type !== 'pc');
    const re = /["\u201c]([^"\u201c\u201d]{3,600})["\u201d]/g; let m;
    while ((m = re.exec(text))) {
      const around = text.slice(Math.max(0, m.index - 80), m.index) + ' ' + text.slice(re.lastIndex, re.lastIndex + 80);
      const who = actors.find(a => around.includes(a.name) || around.includes(String(a.name).split(/\s+/)[0]));
      if (who) { speakVoice(who.name, m[1]); break; }
    }
  }
  // --- SID speech: register scores drive the same live worker/worklet as music. ---
  const speechBufs = new Map(); let speechNow = null, profileSig = '', profilePending = null;
  function speechKey(who, text, profile, timbre = voiceTimbre()) { return sidMode() + '|' + voiceChip() + (voiceNotch() ? 'n' : '') + '|timbre' + timbre + '|detail' + (settings.voiceDetail !== false) + '|' + JSON.stringify(profile) + '|' + who + '|' + text; }
  function fetchSpeech(who, text, cry=false) {
    const actor = actorByName(who), saved = window._partyCharacterRegistry?.[who];
    const profile = actor || saved ? voiceWireProfile(actor || { ...saved, name: who }) : null;
    const timbre = cry ? 'original' : voiceTimbre(), k = speechKey(who, text, profile, timbre)+(cry?'|cry':''); if (speechBufs.has(k)) return speechBufs.get(k);
    const t0 = performance.now();
    const p = fetch(cry?'/voice/cry.sidvoice':'/voice/line.sidvoice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speaker: who, text, profile, clock: sidMode(), chip: voiceChip(), notch: voiceNotch(), detail: settings.voiceDetail !== false, timbre }) })
      .then(async r => { if (!r.ok) {const detail=await r.json().catch(()=>null);throw new Error('voice '+r.status+(detail?.error?': '+String(detail.error):''));}const duration=Number(r.headers.get('X-Voice-Dur'));
        if(!Number.isFinite(duration)||duration<.05||duration>120)throw Error('Invalid SID voice duration');
        const bytes=await r.arrayBuffer();if(bytes.byteLength>24*1024*1024)throw Error('SID voice score too large');return{bytes,duration}; })
      .then(score => { p.bytes=score.bytes.byteLength;
        speechLog.push({ who, text: text.slice(0, 50), timbre, transport:'live-sid-registers',chips:cry?3:64,bytes:p.bytes,fetchMs: Math.round(performance.now() - t0), dur: +score.duration.toFixed(2) }); if (speechLog.length > 30) speechLog.shift();
        let size=0;for(const entry of speechBufs.values())size+=entry.bytes||0;
        while(size>12*1024*1024&&speechBufs.size){const key=speechBufs.keys().next().value;size-=speechBufs.get(key).bytes||0;speechBufs.delete(key);}return score; });
    p.catch(() => speechBufs.delete(k)); speechBufs.set(k, p);
    while (speechBufs.size > 40) speechBufs.delete(speechBufs.keys().next().value);
    return p;
  }
  const speechLog = [];
  const cleanSpeech = t => String(t || '').replace(/([^.!?,;:\s])\s*\n+/g, '$1.\n').replace(/(\w)\s+["\u201c](?=\w)/g, '$1, ').replace(/(\w)["\u201d]\s+(?=\w)/g, '$1, ').replace(/["\u201c\u201d]/g, '').replace(/\s+/g, ' ').trim();
  const sentencesOf = t => cleanSpeech(t).split(/(?<=[.!?]['\u2019)\]]*)\s+(?=\S)/).map(cleanSpeech).filter(Boolean); // same splitter as retort/sidVoice
  function voicePrefetch(who, chunks) { if (!audio()) return; let n = 0; for (const c of chunks || []) for (const s of sentencesOf(c)) if (n++ < 12) fetchSpeech(who, s).catch(() => {}); }
  let speechGeneration=0;
  function stopSpeech() { speechGeneration++;for(const cry of speaking.values())cry.stop();speaking.clear();if (!speechNow) return; const cur = speechNow, t = ctx.currentTime; speechNow = null; cur.cancelled = true;cur.wake?.();
    for (const part of cur.parts) {try{part.g.gain.cancelScheduledValues(t);part.g.gain.setValueAtTime(part.g.gain.value,t);part.g.gain.linearRampToValueAtTime(0,t+.08);}catch{}setTimeout(part.done,100);} }
  // Speaks one subtitle chunk sentence by sentence (gapless: sentence n+1 is fetched/pre-synthesized while n plays).
  // Resolves { dur } when the first sentence starts; opts.onSchedule(remainingMs, more) reports how long the scheduled audio
  // still runs and whether sentences are still coming, so the subtitle can hold exactly as long as the voice.
  // Rejects if audio is locked or the first sentence fails, so the caller keeps its text timing.
  async function speakLine(who, text, opts = {}) {
    const sents = sentencesOf(text); if (!who || !sents.length) throw new Error('empty');
    if (!audio() || ctx.state !== 'running') throw new Error('audio locked');
    const ticket=++speechGeneration,bufs = sents.map(s => fetchSpeech(who, s));for(const p of bufs)p.catch(()=>{});const first = await bufs[0];
    if(ticket!==speechGeneration||opts.stillWanted&&!opts.stillWanted())throw new Error('stale');
    stopSpeech();
    const cur = { who, parts: [] }; speechNow = cur;
    let end=ctx.currentTime+.03;
    const sched=async score=>{
      const sp=spatialOut(who,0,Math.max(0,end-ctx.currentTime)+score.duration+.5,voiceBus),g=ctx.createGain();g.gain.value=.95*(opts.vol??1);g.connect(sp.node);
      let player;
      const done=()=>{player?.dispose();g.disconnect();sp.done();const at=cur.parts.findIndex(p=>p.src===player);if(at>=0)cur.parts.splice(at,1);};
      try{player=await window.HolodekSidPlayer.open(score.bytes,{context:ctx,destination:g,source:await workerSource(),loop:false,
        onError:error=>{console.warn('[SidVoice] live synthesis failed:',error.message);done();}});
        if(cur.cancelled||opts.stillWanted&&!opts.stillWanted()){done();throw Error('stale');}
        cur.parts.push({src:player,g,done});player.onended=done;end=Math.max(end,ctx.currentTime+.03);await player.play(end);
        end+=player.duration;duck(end-ctx.currentTime,.72);
      }catch(error){done();throw error;}
    };
    try{await sched(first);}catch(error){cur.cancelled=true;if(speechNow===cur)speechNow=null;throw error;}
    opts.onSchedule?.((end-ctx.currentTime)*1000,sents.length>1);
    (async()=>{try{for(let i=1;i<bufs.length;i++){
        // Only the current and next sentence have running chip banks.
        while(!cur.cancelled&&end-ctx.currentTime>1)await new Promise(resolve=>{const timer=setTimeout(resolve,Math.min(500,(end-ctx.currentTime-1)*1000));cur.wake=()=>{clearTimeout(timer);resolve();};});
        if(cur.cancelled)return;const score=await bufs[i];if(cur.cancelled)return;
        end=Math.max(end+.12,ctx.currentTime+.03);await sched(score);opts.onSchedule?.((end-ctx.currentTime)*1000,i+1<bufs.length);
      }}catch(error){if(!cur.cancelled)console.warn('[SidVoice] next sentence unavailable:',error.message);}
      if(!cur.cancelled)opts.onSchedule?.(Math.max(0,end-ctx.currentTime)*1000,false);
    })();
    return { dur: first.duration, sentences: sents.length };
  }
  function postProfiles() { // room entered / roster changed: send voice mappings so the server can pre-synthesize in character
    const profiles = (window.getDungeonLifeContext?.()?.actors || []).filter(a => a && a.name).map(voiceWireProfile).sort((a, b) => a.name.localeCompare(b.name));
    const sig = currentRoomKey() + '|' + JSON.stringify(profiles); if (!profiles.length || sig === profileSig || profilePending) return;
    profilePending = fetch('/voice/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profiles }) })
      .then(r => { if (r.ok) profileSig = sig; }).catch(() => {}).finally(() => { profilePending = null; });
  }
  setInterval(() => { try { postProfiles(); } catch {} }, 1000);

  // offline render (demos/tests) using exactly the in-game path (utterance + synthVoice): items [{actor, line?, cries?}]
  async function renderVoiceDemo(items, sr = 22050) {
    const plan = []; let t = 0.3;
    for (const it of items) { const P = voiceProfile(it.actor);
      if (it.line) { const U = utterance(P, it.line); plan.push({ P, ev: U.ev, t, what: 'line', sig: U.sig }); t += evLen(U.ev) + 1.2; }
      for (const c of it.cries || []) { plan.push({ P, ev: SOUNDSETS[c], t, vary: (Math.random() - 0.5) * 3, what: c }); t += evLen(SOUNDSETS[c]) + 1.0; }
      t += 1.0; }
    const oc = new OfflineAudioContext(1, Math.ceil((t + 1.5) * sr), sr);
    for (const p of plan) synthVoice(oc, oc.destination, p.P, p.ev, p.t, { vary: p.vary || 0 });
    const buf = await oc.startRendering();
    return { data: Array.from(buf.getChannelData(0)), sr, marks: plan.map(p => ({ who: p.P.name, kind: p.P.kind, what: p.what, sig: p.sig || null, t: +p.t.toFixed(2), len: +(evLen(p.ev) + 0.15).toFixed(2) })),
      profiles: items.map(it => { const P = voiceProfile(it.actor); return { name: P.name, kind: P.kind, f0: +P.f0.toFixed(0), rate: +P.rate.toFixed(1), rasp: +P.rasp.toFixed(2), breath: +P.breath.toFixed(2), vib: +P.vib.toFixed(0), range: +P.range.toFixed(1), vowels: P.vset.join('/'), sig: P.sig }; }) };
  }

  // --- server events (called from the existing SSE handler in game.js; no extra connection) ---
  let lastDiceActive = '', seenRolls = new Set();
  function onServerEvent(d) {
    if (!d || typeof d !== 'object') return;
    try {
      switch (d.type) {
        case 'dungeonRun':
          if (d.runId && songRunId && d.runId !== songRunId) { songRunId = d.runId; songRoom = ''; palettePairs.clear(); paletteGeneration++; }
          break;
        case 'roomMusicUpdated':
        case 'roomMusicReady':
          paletteGeneration++; palettePairs.clear(); // a replacement score at the same coordinates must not reuse an old pair
          songRoom = ''; // the room's song JSON may be new; refetch it for movement names
          if (d.sid || d.wav) queueRoomMusic(d);
          if (d.coords && d.ambience) { ambByRoom.set(d.coords, d.ambience); if (d.coords === currentRoomKey()) applyRoomAmbience(d.coords); }
          break;
        case 'combat_action': combatActionEffects(d); break;
        case 'combat_log':
          if (!d.liveEffects) combatSounds(d.log);
          else if (/\ball monsters have been defeated\b/i.test(d.log) && fresh('victory:' + effectsActionId)) play('quest');
          break;
        case 'realtime_combat_result': if (!d.liveEffects) combatSounds(d.content || d.combatLog); break;
        case 'dice_state': {
          const id = d.active?.id || '';
          if (id && id !== lastDiceActive && d.active.kind === 'combat') { play('combat_start'); sightVoices(); }
          lastDiceActive = id;
          for (const r of d.results || []) if (r && r.id && !seenRolls.has(r.id)) { seenRolls.add(r.id); play('dice'); }
          if (seenRolls.size > 200) seenRolls = new Set([...seenRolls].slice(-50));
          break;
        }
        case 'action_notice': noticeSound(d); break;
      }
    } catch (e) { console.warn('[sfx]', e.message); }
  }
  function noticeSound(n) {
    const words = `${n.activity || ''} ${n.title || ''} ${n.message || ''}`;
    if (n.kind === 'level-up') return play('levelup');
    if (n.kind === 'defeat') return play('monster_death');
    if (n.kind === 'puzzle-complete') return play('quest', { delay: 1.6 }); // after the mechanism's own solve cue
    if (n.kind === 'quest-seeded') return play('quest_accept');
    if (n.kind === 'quest-complete') return play('quest_fanfare');
    if (n.kind === 'door' && /concealed passage/i.test(n.title || '')) return play('puzzle_reset', { vol: 0.6 });
    if (n.kind === 'item-taken') return play(/gold|coin|gem|jewel/i.test(words) ? 'coins' : 'pickup');
    if (n.kind === 'object-discovered') return play('quest', { vol: 0.6 });
    if (n.kind === 'pursuit') return play('combat_start');
    if (/door|gate|lever|unlock|portcullis|chest/i.test(words)) return play('door', { pan: (Math.random() - 0.5) * 0.3 });
    if (/cast|spell|magic|arcane/i.test(words)) return play(/fire|flame|lightning/i.test(words) ? 'fireball' : 'spell');
    if (/heal|cure|restor/i.test(words)) return play('heal');
    if (n.result === 'failure' || n.result === 'blocked') return play('miss', { vol: 0.6 });
    play('notice');
  }

  // --- state watchers: room change, footsteps, PC hit points and level ---
  function currentRoomKey() { try { return (typeof currentDungeon !== 'undefined' && currentDungeon && currentDungeon.geoKey) || ''; } catch { return ''; } }
  let lastRoom = '', lastX = null, lastY = null, walked = 0, stepAlt = false, pcHp = null, pcLevel = null, pcName = '';
  let walkingRoom='',lastMotion=-Infinity;
  function walkTick() {
    const room=currentRoomKey();if(room!==walkingRoom){walkingRoom=room;lastX=null;walked=0;lastMotion=-Infinity;}
    let x, y; try { x = playerPosX; y = playerPosY; } catch { x = window.playerPosX; y = window.playerPosY; }
    if (Number.isFinite(x) && Number.isFinite(y)) {
      let starting=false;
      if (lastX !== null) { const d = Math.hypot(x - lastX, y - lastY);if(d>=3){walked=0;lastMotion=-Infinity;}else if(d>.001){starting=performance.now()-lastMotion>180;walked+=d;lastMotion=performance.now();} }
      lastX = x; lastY = y;
      if (starting||walked >= 0.85) { walked = starting?0:walked%.85; stepAlt = !stepAlt; play(stepAlt ? 'step1' : 'step2', { rate: 0.94 + Math.random() * 0.12, pan: (stepAlt ? -0.06 : 0.06) }); }
    }
  }
  function tick() {
    const room = currentRoomKey();
    if (room && room !== lastRoom) { if (lastRoom) play('room_enter'); lastRoom = room; applyRoomAmbience(room); }
    const pc = Array.isArray(window.combatCharacters) ? window.combatCharacters.find(c => c && c.type === 'pc') : null;
    if (pc) {
      const hp = Number(pc.hp ?? pc.HP), lvl = Number(pc.level ?? pc.Level);
      if (pc.name !== pcName) { pcName = pc.name; pcHp = hp; pcLevel = lvl; }
      if (Number.isFinite(hp) && Number.isFinite(pcHp)) {
        if (hp <= 0 && pcHp > 0) play('death'); else if (hp < pcHp) play('hurt'); else if (hp > pcHp + 2 && pcHp > 0) play('heal', { vol: 0.6 });
      }
      if (Number.isFinite(hp)) pcHp = hp; if (Number.isFinite(lvl)) pcLevel = lvl;
    }
  }

  // --- room music transport: play/pause, rewind, fast-forward, time and movement ---
  // Live SID uses the same transport interface as the legacy media players.
  let activeMusic = null, internalPlay = false, song = null, songRoom = '', songRunId = '', lastRew = 0, lastFf = 0;
  let activeSid=null,workerSourcePromise=null;
  const sidPlayers=new Set();
  const workerSource=()=>workerSourcePromise||(workerSourcePromise=fetch('/music/sid-worker.js').then(r=>{if(!r.ok)throw Error('SID worker unavailable: '+r.status);return r.text();}).catch(error=>{workerSourcePromise=null;throw error;}));
  function disposeSid(player){if(!player)return;player.isConnected=false;player.dispose();sidPlayers.delete(player);musicWide.delete(player);if(activeSid===player)activeSid=null;}
  const palettePairs = new Map();
  let paletteGeneration = 0;
  function paletteStatus(text) { const el = document.querySelector('#holodek-audio-panel .hx-palette'); if (el) el.textContent = text; }
  async function preparePalette(room, apply = false) {
    const clock = sidMode(), runId = songRunId, generation = paletteGeneration, key = runId + '|' + room + '|' + clock;
    try {
      if (!palettePairs.has(key)) {
        paletteStatus('Preparing both SID versions...');
        const p = fetch('/music/palette', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({coords:room,clock,runId}) })
          .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
        palettePairs.set(key,p); p.catch(() => palettePairs.delete(key));
        while (palettePairs.size > 6) palettePairs.delete(palettePairs.keys().next().value);
      }
      const pair = await palettePairs.get(key);
      if (clock !== sidMode() || runId !== songRunId || room !== currentRoomKey() || generation !== paletteGeneration) return;
      paletteStatus('Both versions ready: ' + compositionChip());
      if (apply) queueRoomMusic({ ...pair, coords:room, palette:true, preserveTime:room === shownRoom });
      return pair;
    } catch (e) { paletteStatus('A/B unavailable: ' + e.message); console.warn('[AudioPalette]', e.message); }
  }
  function changeComposition() {
    resetShortEffects();warmEffects();
    save(); ambKey = ''; if (lastRoom) applyRoomAmbience(lastRoom);
    const room = currentRoomKey(); if (room) preparePalette(room,true);
  }
  function playable(a) { return a && (a.currentSrc || a.getAttribute('src')); }
  function music() {
    if(activeSid&&!activeSid.disposed)return activeSid;
    if (activeMusic && document.contains(activeMusic) && playable(activeMusic)) return activeMusic;
    const els = musicEls().filter(playable);
    return els.find(a => !a.paused) || els.find(a => a.id === 'room-music') || els[0] || null;
  }
  function onMediaPlay(e) {
    const a = e.target; if (!a || !/^(AUDIO|VIDEO)$/.test(a.tagName)) return;
    if (settings.userPaused && !internalPlay) { a.pause(); return; } // user pause survives room changes
    if (crossfading) return;
    activeMusic = a;
    for (const o of musicEls()) if (o !== a && !o.paused) o.pause();
  }
  function musicPlay() {
    settings.userPaused = false; save();
    const a = music(); if (!a) return;
    internalPlay = true; a.loop = true;
    const p = a.play(); (p && p.finally ? p.finally(() => { internalPlay = false; }) : (internalPlay = false));
    if (p && p.catch) p.catch(() => {});
  }
  function musicPause() { settings.userPaused = true; save(); for (const a of [...musicEls(),...sidPlayers]) if (!a.paused) a.pause(); }
  // Movement boundaries use structured bars/keys, with the old text form retained for cached scores.
  // plan.bars is the loop length; boundaries are scaled to the real audio length.
  function movements(dur) {
    if (song && song.plan && song.plan.compositionVersion === 3)
      return keySegments(dur).filter(s => s.role !== 'transition').map(s => ({ name: s.name, start: s.start }));
    const form = song && song.plan && song.plan.form, bars = song && song.plan && song.plan.bars;
    if (!form || !bars || !dur) return [];
    let bar = 0; const out = [];
    for (const seg of String(form).split('||').map(x => x.trim())) {
      if (!seg || /^\(loop\)$/.test(seg)) continue;
      const t = seg.match(/^transition/i), m = seg.match(/^(.*?)\s*\[[^\]]*?(\d+)\s*bars/);
      const n = t ? 2 : m ? Number(m[2]) : 0; if (!n) continue;
      if (!t) out.push({ name: m[1].trim(), start: bar / bars * dur });
      bar += n;
    }
    return out;
  }
  function currentMovement(a) {
    const mv = movements(a.duration); let i = -1;
    mv.forEach((m, k) => { if (a.currentTime >= m.start - 0.05) i = k; });
    return { mv, i };
  }
  function seek(a, t) { const d = a.duration; if (!Number.isFinite(d) || d <= 0) return; a.currentTime = ((t % d) + d) % d; }
  function rewind() {
    const a = music(); if (!a) return; const now = performance.now(), dbl = now - lastRew < 1200; lastRew = now;
    const { mv, i } = currentMovement(a);
    if (mv.length && (dbl || (i >= 0 && a.currentTime - mv[i].start < 3))) {
      const into = i >= 0 ? a.currentTime - mv[i].start : 0;
      const target = into < 3 || dbl ? (i - 1 + mv.length) % mv.length : i; // near the start: previous movement
      return seek(a, mv[target].start);
    }
    seek(a, a.currentTime - 10);
  }
  function fastForward() {
    const a = music(); if (!a) return; const now = performance.now(), dbl = now - lastFf < 1200; lastFf = now;
    const { mv, i } = currentMovement(a);
    if (dbl && mv.length) return seek(a, mv[(i + 1) % mv.length].start); // wraps to the first movement at the loop
    seek(a, a.currentTime + 10);
  }
  function loadSong(room) {
    if (!room || room === songRoom) return; songRoom = room; song = null;
    fetch('/get-room-music?coords=' + encodeURIComponent(room)).then(r => r.ok ? r.json() : null)
      .then(j => { if (songRoom === room) { song = j && j.music; songRunId = j && j.runId || ''; if (song && lastRoom) applyRoomAmbience(lastRoom);
        if (song && !playingUrl && !pendingSong && !crossfading) preparePalette(room,true); } }).catch(() => {});
  }
  const fmt = s => !Number.isFinite(s) ? '0:00' : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  function transportUi(box) {
    const q = sel => box.querySelector(sel), pp = q('[data-t=play]'), time = q('.hx-time'), mvt = q('.hx-mvt');
    pp.onclick = () => { const a = music(); (a && !a.paused) ? musicPause() : musicPlay(); render(); };
    q('[data-t=rew]').onclick = () => { rewind(); render(); };
    q('[data-t=ff]').onclick = () => { fastForward(); render(); };
    const render = () => {
      const a = music(), playing = a && !a.paused;
      pp.innerHTML = playing ? '&#10074;&#10074;' : '&#9654;'; pp.title = playing ? 'Pause room music' : 'Play room music';
      time.textContent = a ? fmt(a.currentTime) + ' / ' + fmt(a.duration) : '-:-- / -:--';
      const { mv, i } = a ? currentMovement(a) : { mv: [] };
      const title = song && song.title ? song.title : '';
      mvt.textContent = mv.length && i >= 0 ? `${i + 1}/${mv.length} ${mv[i].name}${title ? ' - ' + title : ''}` : (title || (settings.userPaused ? 'Paused' : '\u00a0'));
    };
    setInterval(() => { const r = currentRoomKey(); if (r) loadSong(r); if (!box.querySelector('div').hidden) render(); }, 250);
    render();
  }

  // Hold the next SID selection until its room is drawn, then crossfade.
  let crossfading = false, pendingSong = null, shownRoom = '', playingUrl = '', cancelTransition = null, transitionUrl='';
  const slotOf = url => (String(url).match(/room_([AB])\.(?:wav|sid)/) || [])[1] || null;
  function reportSlot(url) {
    const slot = slotOf(url); if (!slot) return;
    fetch('/music/now-playing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slot }) }).catch(() => {});
  }
  function queueRoomMusic(d) {
    if (!d || !(d.sid||d.wav)) return;
    if(d.runId&&songRunId&&d.runId!==songRunId)return;
    if (!d.sid && !d.palette && compositionChip() === '10582' && d.coords === currentRoomKey()) { preparePalette(d.coords,true); return; }
    const url = d.sid ? (d.variants?.[compositionChip()]||d.sid)+'?clock='+sidMode() : d.wav;
    if (url === playingUrl || url === transitionUrl || (pendingSong && pendingSong.url === url)) return;
    pendingSong = { ...d, url, coords: d.coords || '', preserveTime:!!d.preserveTime, startTime: d.startTime };
    if (!pendingSong.coords || pendingSong.coords === shownRoom) startPending(); // the room is already on screen
  }
  function roomShown(geoKey) {
    shownRoom = geoKey || '';
    if (shownRoom) menuMusic?.stop('launch');
    if (pendingSong && pendingSong.coords === shownRoom) startPending();
  }
  function musicPlayer(id) {
    let a = document.getElementById(id);
    if (!a) { a = document.createElement('audio'); a.id = id; a.preload = 'auto'; document.body.appendChild(a); }
    return a;
  }
  function startPending() {
    if (crossfading) return;
    const selection = pendingSong; pendingSong = null; if (!selection) return;
    if(selection.sid){startPendingSid(selection);return;}
    const old = music(), next = old && old.id === 'room-music' ? musicPlayer('room-audio') : musicPlayer('room-music');
    let settled = false;
    crossfading = true;
    const clear = () => { clearTimeout(timer); next.removeEventListener('canplay', begin); next.removeEventListener('error', failed); };
    const finish = () => {
      if (settled) return; settled = true; clear();
      if (old && old !== next) { old.pause(); old.__fade = 1; old.removeAttribute('src'); try { old.load(); } catch {} } // release the old slot file
      playingUrl = selection.url; songRoom = ''; next.__fade = 1; crossfading = false; activeMusic = next; setMusicVolume();
      cancelTransition = null;
      if (pendingSong && (!pendingSong.coords || pendingSong.coords === shownRoom)) startPending(); // rapid room changes: newest wins
    };
    const failed = () => {
      if (settled) return; settled = true; clear(); next.pause(); next.__fade = 0;
      crossfading = false; activeMusic = old; if (old) old.__fade = 1; setMusicVolume();
      cancelTransition = null;
      paletteStatus('New audio unavailable; previous track retained');
      if (pendingSong && (!pendingSong.coords || pendingSong.coords === shownRoom)) startPending();
    };
    const begin = async () => {
      if (settled) return; clearTimeout(timer); next.removeEventListener('canplay', begin);
      if ((pendingSong && pendingSong.url !== selection.url) || (selection.coords && selection.coords !== shownRoom)) return failed();
      if (selection.preserveTime && old && Number.isFinite(next.duration) && next.duration > 0)
        try { next.currentTime = (old.currentTime || 0) % next.duration; } catch { return failed(); }
      if (Number.isFinite(selection.startTime) && Number.isFinite(next.duration) && next.duration > 0)
        try { next.currentTime = Math.max(0, selection.startTime) % next.duration; } catch { return failed(); }
      if (settings.userPaused) return finish();
      internalPlay = true;
      try { await next.play(); } catch { internalPlay = false; return failed(); }
      internalPlay = false;
      if (!old || old.paused) return finish();
      const t0 = performance.now(), dur = 1500;
      const step = () => {
        if (settled) return;
        const x = Math.min(1, (performance.now() - t0) / dur);
        next.__fade = x; old.__fade = 1 - x; setMusicVolume();
        if (x < 1 && !settings.userPaused) setTimeout(step, 50); else finish();
      };
      step();
    };
    const timer = setTimeout(failed, 30000);
    cancelTransition = () => { settled = true; clear(); next.pause(); };
    next.addEventListener('canplay', begin); next.addEventListener('error', failed, { once:true });
    next.loop = true; next.__fade = 0; next.src = selection.url; next.load();
    reportSlot(selection.url);
  }
  async function startPendingSid(selection){
    const old=music();let next=null,cancelled=false;
    crossfading=true;transitionUrl=selection.url;
    cancelTransition=()=>{cancelled=true;transitionUrl='';if(next)disposeSid(next);};
    const stale=()=>cancelled||(selection.coords&&selection.coords!==shownRoom)||(pendingSong&&pendingSong.url!==selection.url);
    try{
      const [bytes,source]=await Promise.all([fetch(selection.url).then(r=>{if(!r.ok)throw Error('SID file unavailable: '+r.status);return r.arrayBuffer();}),workerSource()]);
      if(stale())return;
      audio();const input=ctx.createGain(),side=makeWide(input,master);side.gain.value=.28*W();
      next=await window.HolodekSidPlayer.open(bytes,{context:ctx,destination:input,source,seconds:selection.seconds,
        clock:sidMode(),loop:true,time:Number.isFinite(selection.startTime)?selection.startTime:selection.preserveTime?(old?.currentTime||0):0,
        onError:error=>paletteStatus('SID playback error: '+error.message)});
      next.id='sid-room-music';next.isConnected=true;next.__fade=0;sidPlayers.add(next);musicWide.set(next,side);
      next.sidBytes=bytes.slice(0);next.sidUrl=selection.url;next.sidTitle=selection.title||null;next.sidSeconds=Number(selection.seconds)||null;next.sidArchiveId=selection.archiveId||null;
      const dispose=next.dispose.bind(next);next.dispose=()=>{dispose();input.disconnect();};
      if(stale()){disposeSid(next);return;}
      if(!settings.userPaused)await next.play();
      const start=performance.now();
      await new Promise(resolve=>{
        const step=()=>{
          if(stale()){disposeSid(next);resolve();return;}
          const x=!old||old.paused||settings.userPaused?1:Math.min(1,(performance.now()-start)/1500);
          next.__fade=x;if(old)old.__fade=1-x;setMusicVolume();
          if(x<1)setTimeout(step,40);else resolve();
        };step();
      });
      if(stale())return;
      if(old?.dispose)disposeSid(old);else if(old){old.pause();old.removeAttribute('src');old.load();}
      activeSid=next;activeMusic=null;playingUrl=selection.url;songRoom='';
      next.__fade=1;setMusicVolume();paletteStatus('Live '+compositionChip()+' SID - no room WAV');
      if(selection.slot)fetch('/music/now-playing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slot:selection.slot})}).catch(()=>{});
    }catch(error){
      if(next)disposeSid(next);
      if(!cancelled){paletteStatus('SID unavailable: '+error.message);console.error('[LiveSid]',error);}
    }finally{
      if(old&&!old.disposed){old.__fade=1;setMusicVolume();}
      if(!cancelled){crossfading=false;transitionUrl='';cancelTransition=null;if(pendingSong&&(!pendingSong.coords||pendingSong.coords===shownRoom))startPending();}
    }
  }
  function loadLatestSong() { // Reload the newest selection after its room is shown.
    fetch('/music/latest').then(r => r.ok ? r.json() : null).then(j => {
      if (!j || !j.url || playingUrl || pendingSong || crossfading) return;
      if(j.sid){queueRoomMusic(j);return;}
      const a = musicPlayer('room-music'); playingUrl = j.url; a.loop = true; a.src = j.url; activeMusic = a; reportSlot(j.url);
      if (!settings.userPaused) { internalPlay = true; const p = a.play(); if (p && p.finally) p.finally(() => { internalPlay = false; }).catch(() => {}); else internalPlay = false; }
    }).catch(() => {});
  }

  function checkpoint() { const a = music(); return { time: Number.isFinite(a?.currentTime) ? a.currentTime : 0, paused: !!settings.userPaused }; }
  async function restoreCheckpoint(saved, preferences, rendered, room, runId) {
    resetShortEffects();walkingRoom='';lastMotion=-Infinity;
    effectEpoch++;for(const player of effectPlayers){player.onended?.();player.dispose();}effectPlayers.clear();
    cancelTransition?.(); cancelTransition = null; stopSpeech();
    crossfading = false; pendingSong = null; playingUrl = ''; activeMusic = null;
    for(const player of [...sidPlayers])disposeSid(player);
    paletteGeneration++; palettePairs.clear(); ambByRoom.clear(); ambKey = ''; lastRoom = '';
    song = null; songRoom = ''; songRunId = runId; shownRoom = room; profileSig = '';
    pcName = ''; pcHp = pcLevel = lastX = lastY = null; walked = 0;
    for (const a of musicEls()) { a.pause(); a.removeAttribute('src'); a.__fade = 1; try { a.load(); } catch {} }
    for (const k of Object.keys(DEF)) if (preferences && Object.hasOwn(preferences, k)) settings[k] = preferences[k];
    settings.voiceTimbre = timbrePreference(); syncVoiceTimbreUi();
    settings.userPaused = !!saved?.paused; save(); applyVolumes();
    await postVoiceChip();await postSidMode();
    warmEffects();
    if (rendered?.url) queueRoomMusic({ ...rendered, coords: room, wav:rendered.sid?null:rendered.url, palette: true, startTime: Number(saved?.time) || 0 });
    loadSong(room); applyRoomAmbience(room);
  }

  // --- tiny volume / mute panel ---
  function panel() {
    const box = document.createElement('div'); box.id = 'holodek-audio-panel';
    box.innerHTML = '<button type="button" title="Sound settings" aria-label="Sound settings">&#9835;</button>' +
      '<div hidden><div class="hx-transport">' +
      '<button type="button" data-t="rew" title="Back 10 s (press twice, or near a movement start: previous movement)">&#9664;&#9664;</button>' +
      '<button type="button" data-t="play" title="Play / pause room music">&#9654;</button>' +
      '<button type="button" data-t="ff" title="Ahead 10 s (press twice: next movement)">&#9654;&#9654;</button>' +
      '<span class="hx-time">0:00 / 0:00</span></div><div class="hx-mvt">&nbsp;</div><div class="hx-palette" role="status" aria-live="polite"></div>' +
      '<label>Music <input type="range" min="0" max="1" step="0.05" data-k="music"></label>' +
      '<label>Effects <input type="range" min="0" max="1" step="0.05" data-k="sfx"></label>' +
      '<label>Voices <input type="range" min="0" max="1.5" step="0.05" data-k="voice"></label>' +
      '<label>Ambience <input type="range" min="0" max="2" step="0.05" data-k="amb"></label>' +
      '<label>Stereo width <input type="range" min="0" max="1.5" step="0.05" data-k="width"></label>' +
      '<label><input type="checkbox" data-k="swapLR"> Swap L/R</label>' +
      '<label>SID clock <select data-k="sidMode" title="Stock = real C64 SID clock; 2x/4x = same SID clocked 2x/4x (oscillators to ~7.8/15.6 kHz) for voices, music, ambience and effects"><option value="1x">1x (1 MHz stock)</option><option value="2x">2x (2 MHz)</option><option value="4x">4x (4 MHz)</option></select></label>' +
      '<label>Composition <select data-k="compositionChip" title="Same song and playback position. 10582 adds custom emulated registers to music, ambience and effects; voices have their own selector."><option value="8580">8580: traditional SID</option><option value="10582">10582: extended registers</option></select></label>' +
      '<label>Voice chip <select data-k="voiceChip" title="Speech only: 10582 is the default; 8580 remains available."><option value="10582">10582</option><option value="8580">8580</option></select></label>' +
      '<label>Voice style <select data-k="voiceTimbre" title="10582 only. Soft preserves unvoiced consonant gaps; Original and Continuous retain legacy bridging. All styles remain pure SID."><option value="soft">Soft (preserved gaps)</option><option value="continuous">Continuous levels</option><option value="original">Original</option></select></label>' +
      '<label>Voice articulation <select data-k="voiceDetail" title="10582 only. Both paths are pure synthesis; no sampled speech."><option value="detail">10582: detailed consonants</option><option value="legacy">Legacy articulation (compare)</option></select></label>' +
      '<label><input type="checkbox" data-k="voiceNotch"> 10582 /l/ notch</label>' +
      '<label><input type="checkbox" data-k="muted"> Mute all</label></div>';
    const st = document.createElement('style');
    st.textContent = '#holodek-audio-panel{position:fixed;left:8px;bottom:8px;z-index:1300;pointer-events:auto;font:12px Georgia,serif;color:#ead29d}#holodek-audio-panel>button{width:30px;height:30px;border-radius:15px;border:1px solid #a48d62;background:#141210e6;color:#ead29d;cursor:pointer;font-size:15px}#holodek-audio-panel>div{margin-bottom:4px;padding:8px 10px;background:#141210f2;border:1px solid #a48d62;border-radius:6px;position:absolute;bottom:34px;left:0;white-space:nowrap}#holodek-audio-panel>div[hidden]{display:none}#holodek-audio-panel label{display:block;margin:3px 0}#holodek-audio-panel input[type=range]{width:110px;vertical-align:middle;margin-left:6px}' +
      '#holodek-audio-panel .hx-transport{display:flex;align-items:center;gap:4px;margin:0 0 4px;padding:4px;background:#40318d;border:2px solid #7869c4;font:bold 12px/1 \'Courier New\',monospace;color:#a59bff}' +
      '#holodek-audio-panel .hx-transport button{min-width:30px;height:22px;padding:0 4px;background:#352879;color:#a59bff;border:2px solid #7869c4;border-radius:0;font:bold 11px/1 \'Courier New\',monospace;cursor:pointer}' +
      '#holodek-audio-panel .hx-transport button:hover{background:#7869c4;color:#fff}#holodek-audio-panel .hx-time{margin-left:4px;min-width:92px;text-align:right}' +
      '#holodek-audio-panel .hx-mvt{font:11px \'Courier New\',monospace;color:#a59bff;margin:0 0 6px;max-width:250px;overflow:hidden;text-overflow:ellipsis}' +
      '#holodek-audio-panel .hx-palette{font:11px Georgia,serif;color:#ead29d;max-width:280px;white-space:normal}';
    document.head.appendChild(st); document.body.appendChild(box);
    const menu = box.querySelector('div'), btn = box.querySelector('button');
    // keep game key/mouse handlers (movement keys, drag, canvas focus) from eating slider input
    ['pointerdown', 'mousedown', 'touchstart', 'click', 'wheel', 'keydown', 'keyup'].forEach(ev => box.addEventListener(ev, e => e.stopPropagation()));
    const paint = () => { btn.style.opacity = settings.muted ? 0.45 : 1; };
    transportUi(box);
    btn.onclick = () => { menu.hidden = !menu.hidden; };
    box.querySelectorAll('input').forEach(inp => {
      const k = inp.dataset.k;
      if (inp.type === 'checkbox') inp.checked = !!settings[k]; else inp.value = settings[k] ?? 1;
      const onChange = () => {
        settings[k] = inp.type === 'checkbox' ? inp.checked : Number(inp.value); (settings.touched = settings.touched || {})[k] = true; save();
        unlock(); applyVolumes(); stereoTick(); paint();
        if (k === 'sfx') play('notice');
      };
      inp.addEventListener('input', onChange); inp.addEventListener('change', onChange);
    });
    box.querySelectorAll('select[data-k="sidMode"]').forEach(sel => { sel.value = sidMode();
      sel.addEventListener('change', () => { settings.sidMode = ['1x', '2x', '4x'].includes(sel.value) ? sel.value : '1x'; save();
        buffers.clear(); loading.clear(); speechBufs.clear(); postSidMode(); changeComposition(); unlock(); play('notice'); }); });
    box.querySelectorAll('select[data-k="compositionChip"]').forEach(sel => { sel.value = compositionChip();
      sel.addEventListener('change', () => { settings.compositionChip = sel.value === '10582' ? '10582' : '8580'; changeComposition(); }); });
    box.querySelectorAll('select[data-k="voiceChip"]').forEach(sel => { sel.value = voiceChip();
      sel.addEventListener('change', () => { settings.voiceChip = sel.value === '10582' ? '10582' : '8580'; (settings.touched = settings.touched || {})['voiceChip'] = true; save(); speechBufs.clear(); syncVoiceTimbreUi(); postVoiceChip(); unlock(); play('notice'); }); });
    box.querySelectorAll('select[data-k="voiceTimbre"]').forEach(sel => sel.addEventListener('change', () => { setVoiceTimbre(sel.value); }));
    syncVoiceTimbreUi();
    box.querySelectorAll('select[data-k="voiceDetail"]').forEach(sel => { sel.value = settings.voiceDetail === false ? 'legacy' : 'detail';
      sel.addEventListener('change', () => { settings.voiceDetail = sel.value === 'detail'; save(); speechBufs.clear(); postVoiceChip(); }); });
    box.querySelectorAll('input[data-k="voiceNotch"]').forEach(inp => inp.addEventListener('change', () => { speechBufs.clear(); postVoiceChip(); }));
    paint();
    // Anchor the button just right of the compass and above the command prompt; reposition on any layout change.
    const place = () => {
      const comp = document.getElementById('dungeon-compass'), cmd = document.getElementById('chatbotcontainer');
      const c = comp && comp.getBoundingClientRect(), p = cmd && cmd.getBoundingClientRect();
      const b = btn.getBoundingClientRect(), scale = btn.offsetWidth ? b.width / btn.offsetWidth : 1, H = window.innerHeight, Wd = window.innerWidth;
      if (c && c.width > 0) {
        let topPx = c.bottom - b.height;                            // bottom-aligned with the compass...
        if (p && p.height > 0 && c.right + 6 + b.width > p.left && c.right + 6 < p.right) topPx = Math.min(topPx, p.top - 6 - b.height); // ...but never over the prompt
        const leftPx = Math.min(Wd - b.width - 4, c.right + 6);
        box.style.left = Math.max(4, leftPx) / scale + 'px';
        box.style.bottom = Math.max(4, H - topPx - b.height) / scale + 'px';
      } else { box.style.left = '8px'; box.style.bottom = '8px'; }
      if (!menu.hidden) fitMenu();
    };
    // Open the slider panel upward from the button, shifted so it stays fully on screen.
    const fitMenu = () => {
      menu.style.left = '0px'; menu.style.right = 'auto'; menu.style.bottom = '34px'; menu.style.top = 'auto';
      const r = menu.getBoundingClientRect();
      if (r.right > window.innerWidth - 4) menu.style.left = (window.innerWidth - 4 - r.right) + 'px';
      if (r.left < 4) menu.style.left = (4 - r.left) + 'px';
      if (r.top < 4) { menu.style.bottom = 'auto'; menu.style.top = '34px'; }
      // still too tall for the window either way (small screens): pin to the top edge and scroll inside
      menu.style.maxHeight = ''; menu.style.overflowY = '';
      const r2 = menu.getBoundingClientRect(), bb = box.getBoundingClientRect(), k = (bb.height / (box.offsetHeight || bb.height)) || 1; // page zoom/scale
      if (r2.bottom > window.innerHeight - 4 || r2.top < 4) { menu.style.bottom = 'auto'; menu.style.top = (4 - bb.top) / k + 'px';
        menu.style.maxHeight = (window.innerHeight - 8) / k - 20 + 'px'; menu.style.overflowY = 'auto'; }
    };
    btn.addEventListener('click', () => { if (!menu.hidden) fitMenu(); });
    document.addEventListener('pointerdown', e => { if (!menu.hidden && !box.contains(e.target)) menu.hidden = true; });
    window.addEventListener('resize', place);
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(place);
      const watch = () => ['dungeon-compass', 'chatbotcontainer'].forEach(id => { const el = document.getElementById(id); if (el && !el.__sfxWatched) { el.__sfxWatched = true; ro.observe(el); } });
      watch(); setTimeout(watch, 1500);
    }
    setInterval(place, 1000); // the compass re-positions itself on its own observers; follow it
    place();
  }

  // --- Audio Settings stereo: WAV download, music-archive playlist, 10-minute same-level composer ---
  function stereoSnapshot() {
    const menu = menuMusic && menuMusic.current ? menuMusic.current() : null;
    const sid = activeSid && !activeSid.disposed ? activeSid : null;
    const media = !sid && activeMusic && document.contains(activeMusic) && playable(activeMusic) ? activeMusic : null;
    return {
      menu: menu ? { active: !!menuMusicActive, title: menu.title, kind: menu.kind, hasBuffer: !!menu.buffer } : null,
      sid: sid ? { url: sid.sidUrl || playingUrl || null, title: sid.sidTitle || null, seconds: sid.sidSeconds || sid.duration || null, hasBytes: !!sid.sidBytes } : null,
      media: media ? { url: media.currentSrc || media.getAttribute('src'), title: null } : null,
      playingUrl, songTitle: song && song.title ? song.title : ''
    };
  }
  function mountStereo() {
    const panelBox = document.getElementById('holodek-audio-panel');
    if (!panelBox || !window.HolodekAudioStereoMount || !window.HolodekSidWavExport) return;
    window.HolodekAudioStereoMount(panelBox, {
      activeTrack: () => window.HolodekSidWavExport.resolveActiveTrack(stereoSnapshot()),
      sidBytes: () => activeSid && !activeSid.disposed && activeSid.sidBytes ? activeSid.sidBytes.slice(0) : null,
      menuBuffer: () => { const m = menuMusic && menuMusic.current ? menuMusic.current() : null; return m && m.buffer || null; },
      decodeAudio: data => audio().decodeAudioData(data),
      workerSource,
      compositionChip,
      playSid: d => { unlock(); queueRoomMusic(d); },
      currentLevel: () => (menuMusicActive ? '' : (shownRoom || '')),
      runId: () => songRunId || ''
    });
  }
  function unlock() {
    if (!audio()) return;
    applyVolumes();
    if (ctx.state !== 'running') ctx.resume().then(() => { ambKey = ''; if (lastRoom) applyRoomAmbience(lastRoom); }).catch(() => {});
    if(activeSid&&!settings.userPaused&&activeSid.paused)activeSid.play().catch(()=>{});
    warmEffects();
  }
  function init() {
    try { panel(); } catch (e) { console.warn('[sfx] panel', e.message); }
    try { mountStereo(); } catch (e) { console.warn('[sfx] stereo', e.message); }
    watchChat();
    watchVoices();
    Object.keys(SPEC).forEach(load);
    const footsteps=()=>{walkTick();requestAnimationFrame(footsteps);};requestAnimationFrame(footsteps);
    window.addEventListener('pagehide',resetShortEffects);
    window.addEventListener('pagehide', () => menuMusic?.stop());
    setInterval(tick, 100);
    setInterval(setMusicVolume, 250); // music elements are created/replaced per room; keep their volume in line
    // apply the saved volume the moment any music element starts or reloads (media events don't bubble: use capture)
    ['play', 'playing', 'loadstart', 'loadedmetadata'].forEach(ev => document.addEventListener(ev, setMusicVolume, true));
    document.addEventListener('play', onMediaPlay, true);
    document.addEventListener('playing', onMediaPlay, true);
    if (settings.userPaused) setTimeout(() => musicEls().forEach(a => a.pause()), 0); // autoplay on load respects the pause
    loadLatestSong();
    if (!shownRoom && !currentRoomKey() && !window.HolodekFlags?.HOMEBREW_ACTIVE) menuMusic?.launch();
    setInterval(() => { if (playingUrl) reportSlot(playingUrl); }, 10000); // re-tell the server after restarts/reconnects
    new MutationObserver(setMusicVolume).observe(document.documentElement, { childList: true, subtree: true });
    setMusicVolume();
    ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { passive: true }));
    if (window.DungeonActionNotices?.observeItems && !window.DungeonActionNotices.__sfx) {
      const orig = window.DungeonActionNotices.observeItems; window.DungeonActionNotices.__sfx = true;
      // local pickups go through observeItems and its private receive(); sound them here
      window.DungeonActionNotices.observeItems = function (...a) { const taken = orig.apply(this, a); if (taken?.length) play(taken.some(i => /gold|coin|gem|jewel/i.test(i.name || '')) ? 'coins' : 'pickup'); return taken; };
    }
  }
  const state = () => ({ pending: pendingSong && pendingSong.url, playingUrl, shownRoom, crossfading, userPaused: !!settings.userPaused, compositionChip: compositionChip(), voiceChip: voiceChip(), clock: sidMode(), active: music() && music().id, ctx: ctx && ctx.state, sfxGain: sfxBus && sfxBus.gain.value, ambGain: ambBus && ambBus.gain.value, ambLayers: ambLayers.length, liveEffects:effectPlayers.size+shortEffectNodes.size,effectCache:effectCache?.stats()||null,
    sid:window.HolodekSidPlayer?.stats?.()||null,
    music: [...musicEls(),...sidPlayers].map(a => ({ id: a.id, volume: +a.volume.toFixed(2), muted: a.muted, paused: a.paused, format:a.dispose?'sid':'media',time:a.currentTime,failed:!!a.failed,error:a.error||null })) });
  // --- world interaction cues: concealed doors and puzzle mechanisms (called before the dungeon delta is applied) ---
  function worldDelta(dungeon, data) {
    if (!dungeon || !data) return;
    const oldDoors = dungeon.secretDoors?.doors || [];
    for (const d of data.secretDoors?.doors || []) {
      const old = oldDoors.find(o => o.id === d.id); if (!old) continue;
      const at = { name: 'secret:' + d.id, mazeX: d.x, mazeY: d.y };
      if (d.open && !old.open) play('secret_door', { at });
      else if (d.discovered && !old.discovered) play('secret_reveal', { at });
    }
    const was = dungeon.physicalPuzzle?.state, now = data.physicalPuzzle?.state;
    if (was && now && now.revision > was.revision) {
      if (now.status === 'complete' && was.status !== 'complete') play('puzzle_solve');
      else if ((was.progress || []).length > 0 && (now.progress || []).length <= (was.progress || []).length && (now.progress || []).length < 2) play('puzzle_reset');
      else play('puzzle_click', { rate: 0.9 + Math.min(0.5, (now.progress || []).length * 0.08) });
    }
  }
  function gear(kind) {
    const name = { equip: 'equip', unequip: 'unequip', drop: 'drop', 'drop-all': 'drop', drink: 'potion' }[kind];
    if (name) play(name);
  }
  const menuMusic = window.HolodekMenuMusic?.create({
    audio, destination: () => master,
    volume: () => settings.muted ? 0 : Math.max(0, Math.min(1, Number(settings.music) || 0)),
    onActive: active => { menuMusicActive = active; setMusicVolume(); },
    onStatus: (kind, source) => {
      const note = document.getElementById('review-theme-status');
      if (note) note.textContent = kind !== 'review' ? '' : source === 'composing' ? 'Composing theme…' :
        source === 'procedural-recovery' ? 'Playing local theme' : '';
    },
    launchScore: async signal => {
      const response = await fetch('/music/launch-theme', { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(50000)]) });
      if (response.status === 204) return null;
      if (!response.ok) throw Error('Launch theme unavailable (' + response.status + ').');
      return response.json();
    },
    reviewScore: async (character, signal) => {
      const spec = character.sprite?.spec;
      const appearance = {};
      for (const key of ['bodyPlan', 'silhouette', 'armor', 'garb', 'weapon', 'head', 'aura']) {
        const value = spec?.traits?.[key] ?? spec?.[key];
        if (typeof value === 'string') appearance[key] = value;
      }
      const response = await fetch('/music/character-theme', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
        body: JSON.stringify({ name: character.Name || character.name || 'Adventurer', race: character.Race || character.race,
          class: character.Class || character.class, appearance })
      });
      if (!response.ok) throw Error('Character theme unavailable (' + response.status + ').');
      return response.json();
    },
    OfflineAudio: window.OfflineAudioContext || window.webkitOfflineAudioContext
  });
  window.HolodekSfx = { voiceSpecOf, speakLine, stopSpeech, voicePrefetch, speechLog: () => speechLog.slice(), stereo: stereoInfo, listener, ctxNow: () => ctx && ctx.currentTime, speakVoice, voiceSound, voiceProfile, renderVoiceDemo, voices: () => voiceLog.slice(), play, onServerEvent, setAmbience, keywordAmbience, settings, applyVolumes, state, musicPlay, musicPause, rewind, fastForward, queueRoomMusic, roomShown, songKeyNow, rhythm: () => ({ mode: rhythmMode, clkOff, evLog: evLog.slice(-200) }), ambLayersInfo: () => ambLayers.map(l => ({ tag: l.tag, keyed: l.keyed || null, rate: l.src ? +l.src.playbackRate.value.toFixed(4) : null })) };
  Object.assign(window.HolodekSfx, { worldDelta, gear, checkpoint, restoreCheckpoint, setVoiceTimbre, voiceTimbre, menuMusic, effectsLog:()=>effectLog.slice() });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
