(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HolodekMenuMusic = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  const beat = .625;
  const motifs = {
    arcane: { scale: [0, 1, 3, 5, 7, 8, 10], roots: [0, 3, 1, 0], notes: [0, 4, 1, 2, -1], rhythm: [0, 3, 4, 6, 7], wave: 'triangle' },
    heroic: { scale: [0, 2, 4, 5, 7, 9, 10], roots: [0, 5, 3, 4], notes: [0, 4, 7, 6, 4], rhythm: [0, 2, 3, 4, 6], wave: 'square' },
    stealth: { scale: [0, 2, 3, 5, 7, 9, 10], roots: [0, 5, 3, 1], notes: [0, -1, 2, 4, 1], rhythm: [0, 1, 3, 6, 7], wave: 'triangle' },
    wander: { scale: [0, 2, 4, 5, 7, 9, 11], roots: [0, 3, 5, 4], notes: [0, 2, 1, 4, 3], rhythm: [0, 2, 4, 5, 7], wave: 'triangle' }
  };

  function identity(character, cotg) {
    const name = String(character.Name || character.name || 'Adventurer').trim().toLowerCase();
    const race = String(character.Race || character.race || '').trim().toLowerCase();
    const type = String(character.Class || character.class || '').trim().toLowerCase();
    const key = JSON.stringify([cotg, name, race, type]);
    let seed = 2166136261;
    for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619);
    const preset = cotg && ((name === 'mortacia' && race === 'goddess') || (name === 'suzerain' && type === 'knight of atinus'));
    const style = /necromanc|mage|wizard|sorcer|witch|cleric|mystic|psion/.test(type) ? 'arcane' :
      /rogue|thief|assassin|scout|ranger|smuggler/.test(type) ? 'stealth' :
      /knight|fighter|warrior|paladin|soldier|guardian/.test(type) ? 'heroic' : 'wander';
    return { key, seed: seed >>> 0, preset, style };
  }

  function characterScore({ seed, preset, style }) {
    const motif = motifs[style];
    const tonic = 60 + (preset ? (style === 'arcane' ? 2 : 7) : seed % 9);
    const contour = motif.notes.slice();
    if (!preset) {
      contour[1] += (seed >>> 8) % 3 - 1;
      contour[2] += (seed >>> 12) % 3 - 1;
      contour[3] += (seed >>> 16) % 3 - 1;
    }
    const notes = [];
    const pitch = degree => tonic + motif.scale[(degree % 7 + 7) % 7] + 12 * Math.floor(degree / 7);
    for (let bar = 0; bar < 24; bar++) {
      const time = bar * 4 * beat;
      const middle = bar >= 8 && bar < 16;
      const root = bar === 23 ? 0 : motif.roots[bar % 4];
      const melody = bar === 23 ? [root + 2, root] : contour;
      const rhythm = bar === 23 ? [0, 2] : motif.rhythm;
      for (let i = 0; i < melody.length; i++) {
        const degree = root + (middle ? -melody[i] : melody[i]);
        const span = (rhythm[i + 1] ?? 8) - rhythm[i];
        notes.push([time + rhythm[i] * beat / 2, span * beat / 2, pitch(degree), motif.wave, .28]);
      }
      notes.push([time, 2 * beat, pitch(root) - 24, 'triangle', .25]);
      notes.push([time + 2 * beat, 2 * beat, pitch(root + (bar === 23 ? 0 : 4)) - 24, 'triangle', .20]);
      for (let i = 0; i < 4; i++) {
        const degree = root + (middle ? [4, 2, 4, 0][i] : [0, 4, 2, 4][i]);
        notes.push([time + (i + .5) * beat, beat / 2, pitch(degree) - 12, 'sine', .15]);
      }
    }
    return { seconds: 60, notes };
  }

  function render(OfflineAudio, score) {
    const sampleRate = 22050;
    const context = new OfflineAudio(1, Math.round(score.seconds * sampleRate), sampleRate);
    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3100;
    tone.Q.value = .1;
    tone.connect(context.destination);
    for (const [at, length, midi, wave, level, percussion] of score.notes) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const end = at + length;
      const startRelease = at + length * (percussion ? .10 : .62);
      const attack = Math.min(percussion ? .004 : .018, length * .09);
      oscillator.type = wave;
      oscillator.frequency.setValueAtTime(440 * 2 ** ((midi - 69) / 12), at);
      if (percussion) oscillator.frequency.exponentialRampToValueAtTime(44, end);
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(level, at + attack);
      envelope.gain.exponentialRampToValueAtTime(level * .56, startRelease);
      envelope.gain.linearRampToValueAtTime(0, end - .005);
      oscillator.connect(envelope);
      envelope.connect(tone);
      oscillator.start(at);
      oscillator.stop(end);
    }
    return context.startRendering();
  }

  function create({ audio, destination, volume, onActive, onStatus = () => {}, launchScore, reviewScore, OfflineAudio }) {
    let selected = null, rendering = false, playing = null;
    const savedReviews = new Map();

    function syncVolume() {
      if (playing) playing.gain.gain.setTargetAtTime(volume(), playing.context.currentTime, .018);
    }

    function release() {
      if (!playing) return;
      const { source, gain, context } = playing;
      playing = null;
      const now = context.currentTime;
      if (context.state === 'running') {
        const level = gain.gain.value;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(level, now);
        gain.gain.linearRampToValueAtTime(0, now + .04);
        source.stop(now + .04);
      } else {
        source.onended = null;
        source.stop();
        source.disconnect();
        gain.disconnect();
      }
      onActive(false);
    }

    function stop(kind) {
      if (kind && selected?.kind !== kind) return;
      selected?.controller.abort();
      selected = null;
      release();
      onStatus(null);
    }

    async function prepare() {
      if (!selected || rendering || playing) return;
      const request = selected;
      rendering = true;
      try {
        const context = audio();
        if (!context) { selected = null; onStatus(null); return; }
        if (context.state !== 'running') context.resume().catch(() => {});
        const score = await request.score(request.controller.signal);
        if (selected !== request) return;
        if (!score) { selected = null; return; }
        const buffer = await render(OfflineAudio, score);
        if (selected !== request) return;
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = buffer;
        source.loop = request.kind === 'review';
        source.connect(gain);
        gain.connect(destination());
        source.onended = () => {
          source.disconnect();
          gain.disconnect();
          if (playing?.source === source) {
            playing = null;
            selected = null;
            onActive(false);
          }
        };
        gain.gain.value = 0;
        source.start();
        playing = { source, gain, context, composition: score.source, title: score.title };
        syncVolume();
        onActive(true);
        onStatus(request.kind, score.source);
      } catch (error) {
        if (selected === request) {
          selected = null;
          onStatus(null);
          console.warn('[MenuMusic]', error.message);
        }
      } finally {
        rendering = false;
        if (selected !== request) prepare();
      }
    }

    function review(character, cotg, ready = true) {
      const theme = identity(character, cotg);
      if (selected?.key === theme.key) return;
      stop();
      if (!ready || !OfflineAudio) return;
      selected = { kind: 'review', key: theme.key, controller: new AbortController(), score: async signal => {
        const saved = savedReviews.get(theme.key);
        if (saved) return saved;
        try {
          const score = await reviewScore(character, signal);
          signal.throwIfAborted();
          savedReviews.set(theme.key, score);
          if (savedReviews.size > 8) savedReviews.delete(savedReviews.keys().next().value);
          return score;
        } catch (error) {
          signal.throwIfAborted();
          console.warn('[MenuMusic] Character theme:', error.message);
          return { ...characterScore(theme), source: 'procedural-recovery' };
        }
      } };
      onStatus('review', 'composing');
      prepare();
    }

    function launch() {
      if (selected || !OfflineAudio) return;
      selected = { kind: 'launch', controller: new AbortController(), score: launchScore };
      prepare();
    }

    const state = () => ({ kind: selected?.kind, composing: !!selected && !playing, source: playing?.composition, title: playing?.title });
    const current = () => playing ? { kind: selected?.kind || null, title: playing.title || null, buffer: playing.source.buffer || null } : null;
    return { launch, review, stop, syncVolume, state, current };
  }

  return { create, identity, characterScore };
});
