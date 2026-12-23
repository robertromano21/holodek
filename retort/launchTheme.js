'use strict';

const { randomUUID } = require('node:crypto');
const Composition = require('./sidComposition');
const Theory = require('./sidMusicTheory');
const Grammar = require('./sidMusicGrammar');
const MenuTheme = require('./menuThemeAuthor');
const { keys } = Theory.planPromptSpec();

// Four bars per idiom, followed by a four-bar reprise. The motif carries
// through the changes in harmony, rhythm, register and instrumentation.
const styles = {
  modal_procession: ['minor', 'dark_cadence', 'held_rush', 'pedal', 'drone', 'triangle'],
  medieval_organum: ['dorian', 'dorian_vamp', 'straight', 'sustained', 'counterpoint', 'triangle'],
  renaissance_polyphony: ['dorian', 'dorian_rise', 'offbeat', 'answering', 'counterpoint', 'sine'],
  chamber_counterpoint: ['minor', 'minor_fifths', 'straight', 'broken_tenths', 'counterpoint', 'triangle'],
  folk_dance: ['mixolydian', 'mixo_march', 'tresillo', 'oom_pah', 'arpeggios', 'square'],
  western_campfire: ['major', 'major_plagal', 'offbeat', 'root_fifth', 'arpeggios', 'triangle'],
  western_vista: ['mixolydian', 'western_horizon', 'held_rush', 'sustained', 'counterpoint', 'triangle'],
  western_duel: ['phrygian', 'western_border', 'tresillo', 'gallop', 'sparse', 'square'],
  sparse_lament: ['minor', 'stately_minor', 'held_rush', 'lament', 'sparse', 'sine'],
  crystal_arpeggio: ['lydian', 'lydian_wonder', 'motor', 'broken_tenths', 'arpeggios', 'triangle'],
  scifi_orbit: ['lydian', 'scifi_orbit', 'held_rush', 'sustained', 'arpeggios', 'sine'],
  scifi_alien: ['minor', 'scifi_octatonic', 'clave', 'pedal', 'drone', 'triangle'],
  cyberpunk_noir: ['minor', 'cyberpunk_noir', 'offbeat', 'syncopated', 'counterpoint', 'sawtooth'],
  shadow_groove: ['dorian', 'dorian_vamp', 'tresillo', 'walking', 'arpeggios', 'triangle'],
  cyberpunk_chase: ['phrygian', 'cyberpunk_chase', 'motor', 'octave_pump', 'arpeggios', 'square'],
  driving_ostinato: ['minor', 'quest_minor', 'motor', 'gallop', 'arpeggios', 'square'],
  dark_metal: ['phrygian', 'phrygian_march', 'motor', 'driven_sixteenths', 'counterpoint', 'sawtooth']
};

const motifRhythm = [8, 8, 4, 8, 8, 4];

const beat = 60 / 96;

function writePhrase(notes, index, seed, plan, waves, reprise) {
  const raw = Composition.develop(plan, Grammar.AUTHORED_RHYTHM_REVISION);
  const { p, r } = Theory.normalizePlan(raw, '', seed + '|' + index);
  const phrase = Theory.themeBody(p, r, { intro: false, coda: reprise, targetBars: 16, raw: true });
  const voices = [phrase.leadBars, phrase.bassBars, phrase.arpBars];
  const levels = [.24, .23, .14];
  for (let voice = 0; voice < voices.length; voice++) {
    let beatAt = index * 16;
    const bars = reprise ? voices[voice].slice(-4) : voices[voice].slice(0, 4);
    for (const bar of bars) for (const step of bar) {
      const beats = 4 / step.duration;
      if (step.note !== 'REST') {
        const midi = 12 * (step.octave + 1) + keys.indexOf(step.note);
        const percussion = step.wave === 'NOISE';
        notes.push([beatAt * beat, beats * beat, percussion ? 45 : midi,
          percussion ? 'sine' : waves[voice], percussion ? .19 : levels[voice], percussion]);
      }
      beatAt += beats;
    }
  }
}

function compose(seed = randomUUID(), direction) {
  const catalog = Composition.styleGuide({ campaign: 'cotg' }).styles;
  const order = direction ? direction.styles.slice() : [...Object.keys(styles).filter(style => catalog.includes(style)),
    ...catalog.filter(style => !Object.hasOwn(styles, style))];
  order.push(order[0]);
  const tonic = direction ? keys.indexOf(direction.key) : Theory.hash32(seed + '|key') % keys.length;
  const motif = direction?.motifContour ?? [0, 4, 2, -1, Theory.hash32(seed + '|tail') % 5, 0];
  const rhythm = direction?.motifRhythm ?? motifRhythm;
  const notes = [];
  for (let index = 0; index < order.length; index++) {
    const style = order[index];
    const reprise = index === order.length - 1;
    const [scale, progression, groove, bassStyle, texture, lead] = styles[style] || styles.modal_procession;
    const key = keys[(tonic + (reprise ? 0 : [0, 0, 5, 5, 7, 7][index % 6])) % keys.length];
    const contrast = index % 4 === 3 && !reprise;
    const contour = contrast ? direction?.contrastContour ?? motif.map(degree => -degree) : motif;
    const phraseRhythm = contrast ? direction?.contrastRhythm ?? rhythm : rhythm;
    const plan = { style, scale, key, bpm: 96, mood: direction?.mood ?? 'underworld', leitmotif: 'none',
      progression, contrastProgression: progression, texture, bassStyle, arpStyle: 'updown',
      motifRhythm: phraseRhythm, motifContour: contour, answerRhythm: phraseRhythm,
      contrastRhythm: direction?.contrastRhythm ?? rhythm, contrastContour: direction?.contrastContour,
      answerTransform: direction?.answerTransform ?? 'tail_answer', contrastTransform: 'invert', developmentPath: ['fragment_sequence'],
      sequenceStep: 1, phraseForm: 'period', arrangementArc: 'gradual_reveal', register: 'middle',
      performance: { ...Grammar.DEFAULT, groove }, frameArp: false, picardy: false,
      percussion: groove === 'motor' ? 'driving' : 'none' };
    if (direction && (index === 0 || reprise)) {
      for (const field of ['scale', 'progression', 'contrastProgression', 'texture', 'bassStyle', 'arpStyle', 'phraseForm', 'percussion']) {
        plan[field] = direction[field];
      }
      plan.performance.groove = direction.groove;
    }
    writePhrase(notes, index, seed, plan, [index === 0 || reprise ? direction?.leadWave ?? lead : lead,
      direction?.bassWave ?? 'triangle', direction?.harmonyWave ?? 'sine'], reprise);
  }
  return { title: direction?.title ?? 'Children of the Grave', seconds: order.length * 16 * beat, styles: order, notes,
    source: direction ? 'llm-validated-plan' : 'procedural-recovery' };
}

function characterScore(seed, theme) {
  const notes = [];
  const order = [theme.style, theme.style, theme.contrastStyle, theme.contrastStyle, theme.style, theme.style];
  for (let index = 0; index < order.length; index++) {
    const contrast = index === 2 || index === 3;
    const rhythm = contrast ? theme.contrastRhythm : theme.motifRhythm;
    writePhrase(notes, index, seed, { ...theme, style: order[index], bpm: 96, leitmotif: 'none',
      motifRhythm: rhythm, motifContour: contrast ? theme.contrastContour : theme.motifContour, answerRhythm: rhythm,
      progression: contrast ? theme.contrastProgression : theme.progression,
      performance: { ...Grammar.DEFAULT, groove: theme.groove }, contrastTransform: 'invert',
      developmentPath: ['fragment_sequence'], sequenceStep: index % 2 ? -1 : 1,
      frameArp: false, picardy: false, register: 'middle', arrangementArc: 'ebb_and_flow'
    }, [theme.leadWave, theme.bassWave, theme.harmonyWave], index === order.length - 1);
  }
  return { title: theme.title, seconds: 60, styles: order, notes, source: 'llm-validated-plan' };
}

const text = (value, limit = 100) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

function characterContext(body, setting) {
  const world = setting.current();
  const cotg = setting.isCotGPlay();
  const character = { name: text(body?.name), race: text(body?.race), class: text(body?.class), appearance: {} };
  if (!character.name) return null;
  for (const field of ['bodyPlan', 'silhouette', 'armor', 'garb', 'weapon', 'head', 'aura']) {
    const value = text(body.appearance?.[field]);
    if (value) character.appearance[field] = value;
  }
  const name = character.name.toLowerCase();
  if (cotg && name === 'mortacia' && /goddess/i.test(character.race)) character.role = 'The White Lady, goddess of death and the Bonedrake, seeking her lost Sepulchra.';
  if (cotg && name === 'suzerain' && /knight of atinus/i.test(character.class)) character.role = 'A recurring knight of Atinus, loyal to his oath in the underworld.';
  return { campaign: cotg ? 'Children of the Grave' : text(world?.name), genres: world?.genres ?? ['dark-fantasy'],
    ...(world ? { premise: text(world.premise || world.history || world.arc, 800) } : {}), character };
}

function install(app, { setting = require('./settingLayer'), localRequest = require('./websiteAi').localRequest,
  createRuntime = require('./gameRetort').createRuntime, author = MenuTheme.author } = {}) {
  const recent = [];
  const route = kind => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!localRequest(req)) return res.status(403).json({ error: 'Menu music is available to the local game.' });
    const launch = kind === 'launch';
    if (launch && !setting.isCotGPlay()) return res.status(204).end();
    const context = launch ? { campaign: 'Children of the Grave' } : characterContext(req.body, setting);
    if (!context) return res.status(400).json({ error: 'Select a character for the theme.' });
    const seed = randomUUID();
    const controller = new AbortController();
    const disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(launch ? 45000 : 30000)]);
    try {
      const runtime = createRuntime({ signal, background: true, log() {} });
      const plan = await runtime.run(runtime.retort($ => author($, { kind, seed, context, recent: launch ? recent.slice() : [] })),
        null, { shouldSaveToLog: false });
      signal.throwIfAborted();
      const score = launch ? compose(seed, plan) : characterScore(seed, plan);
      if (launch) {
        recent.push({ title: plan.title, key: plan.key, motifRhythm: plan.motifRhythm, motifContour: plan.motifContour, opening: plan.styles[0] });
        if (recent.length > 3) recent.shift();
      }
      return res.json(score);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('[MenuMusicRecovery]', JSON.stringify({ kind, reason: require('./privateDiagnostics').clean(error?.message || error, 250) }));
      if (launch) return res.json(compose(seed));
      return res.status(503).json({ error: 'Character theme authoring is unavailable.' });
    } finally { res.off('close', disconnected); }
  };
  app.get('/music/launch-theme', route('launch'));
  app.post('/music/character-theme', route('character'));
}

module.exports = { compose, install, characterScore };
