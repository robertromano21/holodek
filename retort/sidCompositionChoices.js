'use strict';
const { createHash } = require('node:crypto');
const Theory = require('./sidMusicTheory');
const Extended = require('./sid10582');
const Repair = require('./generationRepair');
const enumField = enumValues => ({ type: String, enum: enumValues });
const rhythms = [];
function collect(cell, units) {
  if (units > 16 || cell.length > 9) return;
  if (units === 16) {
    if (cell.length >= 5 && new Set(cell).size > 1) rhythms.push(cell.join(','));
    return;
  }
  for (const d of [4, 8, 16]) collect([...cell, d], units + 16 / d);
}
collect([], 0);
const spec = Theory.planPromptSpec();
function progressionsFor(genres=[]) {
  return Object.fromEntries(Object.entries(Theory.PROGRESSIONS).filter(([,path])=>!path.genre||genres.includes(path.genre)));
}
function harmonyChoices(seed, genres=[]) {
  const offered=progressionsFor(genres),limit=genres.length>1?3:genres.length?4:5;
  return spec.scales.flatMap(scale => {
    const paths = Object.keys(offered).filter(p => offered[p].modes.includes(scale));
    if (paths.length <= limit) return paths.flatMap(a => paths.map(b => [scale, a, b].join('/')));
    // Bound the cross product while retaining every path in both roles.
    const rank = path => createHash('sha256').update(seed + '|' + scale + '|' + path).digest('hex');
    paths.sort((a, b) => Number(!offered[a].genre)-Number(!offered[b].genre)||rank(a).localeCompare(rank(b)));
    return paths.flatMap((a, i) => paths.concat(paths).slice(i, i + limit).map(b => [scale, a, b].join('/')));
  });
}
function orchestration(root, options={}) {
  const modes = root && options.direction ? [options.direction.percussion] : ['none', 'sparse', 'backbeat', 'driving'];
  const textures = root && options.direction ? [options.direction.texture] : spec.textures;
  return textures.flatMap(texture => [false, true].flatMap(frame =>
    modes.flatMap(percussion => {
      if (!options.direction && percussion !== 'none' && (!frame || ['drone', 'sparse'].includes(texture))) return [];
      return (root ? percussion === 'none' ? ['off'] : Extended.TRANSIENTS : [''])
        .map(transients => [texture, percussion, frame ? 'framed' : 'free', ...(root ? [transients] : [])].join('/'));
    })));
}
function rhythmProfile(rhythm) {
  let position = 0, anticipations = 0, offbeats = 0;
  const durations = Array.isArray(rhythm) ? rhythm : String(rhythm).split(',').map(Number);
  for (const duration of durations) {
    const length = 16 / duration;
    if (position % 4 !== 0) {
      offbeats++;
      if (position % 4 + length > 4) anticipations++;
    }
    position += length;
  }
  return { anticipations, offbeats };
}
function rhythmChoices(seed) {
  const rank = value => createHash('sha256').update(seed + '|' + value).digest('hex');
  // A weak onset sustained through the following beat is an anticipation, not just an offbeat eighth.
  return [5, 6, 7, 8, 9].flatMap(count => {
    const candidates = rhythms.filter(r => r.split(',').length === count)
      .sort((a, b) => rank(a).localeCompare(rank(b)));
    return [...candidates.filter(r => rhythmProfile(r).anticipations > 0).slice(0, 8),
      ...candidates.filter(r => rhythmProfile(r).anticipations === 0).slice(0, 4)];
  });
}
// Local work orders choose a mode and individual catalog paths independently. Resolve
// those choices to distinct playable chord paths in the selected mode, preserving
// compatible authored choices and choosing the closest voicing for invalid ones.
function fitLocalEpisodeHarmony(theme, offered) {
  if (!Array.isArray(theme.episodes)) return;
  const chords = token => {
    const [name, part] = String(token).split('/');
    return offered[name]?.[part];
  };
  const signature = token => chords(token)?.join(',');
  let previous = theme;
  let previousPaths = [signature(theme.progression + '/A'), signature(theme.contrastProgression + '/B')];
  for (const row of theme.episodes) {
    if (!Array.isArray(row.paths)) continue;
    if (row.role === 'release') row.keyShift = 0;
    const palette = Object.entries(offered).filter(([, path]) => path.modes.includes(row.scale))
      .flatMap(([name]) => [name + '/A', name + '/B']);
    const distinct = new Set(), paths = row.paths.slice();
    for (let i = 0; i < paths.length; i++) {
      const sig = signature(paths[i]);
      if (!palette.includes(paths[i]) || distinct.has(sig)) paths[i] = null;
      else distinct.add(sig);
    }
    function closest(token, excludePrevious = false) {
      const target = chords(token) || [];
      const score = choice => chords(choice).reduce((n, chord, i) => n + Number(chord === target[i]), 0);
      const choices = palette.filter(choice => !distinct.has(signature(choice)) &&
        (!excludePrevious || !previousPaths.includes(signature(choice))));
      choices.sort((a, b) => score(b) - score(a));
      return choices[0];
    }
    for (let i = 0; i < paths.length; i++) {
      if (paths[i] !== null) continue;
      paths[i] = closest(row.paths[i]) || row.paths[i];
      distinct.add(signature(paths[i]));
    }
    if (previous.scale === row.scale && (previous.keyShift ?? 0) === row.keyShift &&
      paths.every(path => previousPaths.includes(signature(path)))) {
      const alternate = closest(paths.at(-1), true);
      if (alternate) paths[paths.length - 1] = alternate;
    }
    row.paths = paths;
    previous = row;
    previousPaths = paths.map(signature);
  }
}
function create(parameters, seed, genres=[], options={}, forms=Object.keys(Theory.planPromptSpec().suiteForms)) {
  const offered = progressionsFor(genres);
  const offeredNames = Object.keys(offered);
  const harmony = harmonyChoices(seed, genres);
  const bars = rhythmChoices(seed);
  const motifBars = bars.filter(r => rhythmProfile(r).anticipations > 0);
  const rhythmArray = { type: [{ type: Number, enum: [4, 8, 16] }], minItems: 5, maxItems: 9 };
  function theme(fields, root) {
    const allowedTextures = root && options.direction ? [options.direction.texture] : spec.textures;
    const allowedPercussion = root && options.direction ? [options.direction.percussion] : ['none', 'sparse', 'backbeat', 'driving'];
    const out = {
      ...fields,
      scale: enumField(spec.scales),
      progression: enumField(offeredNames),
      contrastProgression: enumField(offeredNames),
      texture: enumField(allowedTextures),
      percussion: enumField(allowedPercussion),
      frameArp: { type: Boolean },
      motifRhythm: rhythmArray,
      answerRhythm: rhythmArray,
      contrastRhythm: rhythmArray
    };
    delete out.harmony;
    delete out.orchestration;
    return out;
  }
  const out = theme(parameters, true);
  out.extensions = {
    ...parameters.extensions,
    transients: enumField(options.direction?.percussion === 'none' ? ['off'] : Extended.TRANSIENTS)
  };
  out.themes = parameters.themes.map(item => ({ ...item, type: theme(item.type, false) }));
  function decodeEpisodePath(entry, prefix, idx, pIdx) {
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object' && typeof entry.progression === 'string' && typeof entry.part === 'string') {
      return entry.progression + '/' + entry.part;
    }
    throw Repair.invalid([{ path: prefix + '.episodes[' + idx + '].paths[' + pIdx + ']', message: 'Choose a valid { progression, part } episode path.' }]);
  }
  function decodeTheme(value, root, prefix='$') {
    if (!value || typeof value !== 'object') throw Error('A structured theme is required.');
    const p = { ...value };
    const invalid = (field, message, choices) => {
      throw Repair.invalid([{ path: prefix + '.' + field, message, ...(choices ? { choices } : {}) }]);
    };
    // Backwards compatibility: legacy compound strings still decode cleanly.
    if (p.harmony !== undefined) {
      if (!harmony.includes(p.harmony)) invalid('harmony', 'Choose an offered mode/progression/contrast choice.');
      [p.scale, p.progression, p.contrastProgression] = p.harmony.split('/');
      delete p.harmony;
    } else if (spec.scales.includes(p.scale)) {
      const compatible = offeredNames.filter(name => offered[name].modes.includes(p.scale));
      for (const field of ['progression', 'contrastProgression']) {
        if (typeof p[field] === 'string' && (!offered[p[field]] || !offered[p[field]].modes.includes(p.scale))) {
          invalid(field, 'For scale ' + p.scale + ', choose one of: ' + compatible.join(', ') + '.', compatible);
        }
      }
    }
    if (p.orchestration !== undefined) {
      if (!orchestration(root, options).includes(p.orchestration)) invalid('orchestration', 'Choose an offered complete choice.');
      const [texture, percussion, frame, transients] = p.orchestration.split('/');
      Object.assign(p, { texture, percussion, frameArp: frame === 'framed' });
      if (root) p.extensions = { ...p.extensions, transients };
      delete p.orchestration;
    } else {
      if (root && p.percussion === 'none' && p.extensions && p.extensions.transients !== undefined && p.extensions.transients !== 'off') {
        invalid('extensions.transients', 'When percussion is none, extensions.transients must be off.', ['off']);
      }
      if (!options.direction && p.percussion && p.percussion !== 'none') {
        if (p.frameArp === false) invalid('frameArp', 'When percussion is active, frameArp must be true.');
        if (['drone', 'sparse'].includes(p.texture)) invalid('texture', 'Percussion requires arpeggios or counterpoint texture.', spec.textures.filter(t => !['drone', 'sparse'].includes(t)));
      }
    }
    const anchor = c => {
      if (!Array.isArray(c) || !c.length || c[0] === 0 || !c.every(Number.isInteger)) return c;
      const shifted = c.map(n => n - c[0]);
      return shifted.every(n => n >= -4 && n <= 7) ? shifted : c;
    };
    for (const key of ['motifContour', 'contrastContour']) if (p[key] !== undefined) p[key] = anchor(p[key]);
    if (Array.isArray(p.episodes)) p.episodes = p.episodes.map((row, idx) => {
      if (!row || typeof row !== 'object') return row;
      const next = { ...row };
      if (next.motifContour !== undefined) next.motifContour = anchor(next.motifContour);
      if (Array.isArray(next.paths)) next.paths = next.paths.map((entry, pIdx) => decodeEpisodePath(entry, prefix, idx, pIdx));
      return next;
    });
    for (const key of ['motifRhythm', 'answerRhythm', 'contrastRhythm']) if (typeof p[key] === 'string') {
      if (!(key === 'motifRhythm' ? motifBars : bars).includes(p[key])) invalid(key, 'Choose a complete rhythm from the offered enum.');
      p[key] = p[key].split(',').map(Number);
    }
    if (root && Array.isArray(p.themes) && typeof p.suiteForm === 'string' && Theory.planPromptSpec().suiteForms[p.suiteForm]) {
      const roles = p.themes.map(t => t?.role), key = JSON.stringify(roles);
      const wanted = Theory.planPromptSpec().suiteForms[p.suiteForm];
      if (key !== JSON.stringify(wanted)) {
        const match = forms.find(name => JSON.stringify(Theory.planPromptSpec().suiteForms[name]) === key);
        if (match) p.suiteForm = match;
      }
    }
    if (root && Array.isArray(p.themes)) p.themes = p.themes.map((item, i) => decodeTheme(item, false, '$.themes[' + i + ']'));
    return p;
  }
  function tidyTheme(p) {
    if (!p || typeof p !== 'object') return p;
    const fitContour = (contour, rhythm, isMotif) => {
      if (!Array.isArray(contour) || !Array.isArray(rhythm) || !contour.length || !contour.every(Number.isInteger)) return contour;
      const notes = contour.slice(0, rhythm.length);
      if (notes.length < rhythm.length) {
        while (notes.length < rhythm.length) {
          const prev = notes.at(-1);
          const choices = [-2, -1, 1, 2].map(d => prev + d).filter(n => n >= -4 && n <= 7 && Math.max(...notes, n) - Math.min(...notes, n) <= 8);
          notes.push(choices.find(n => !notes.includes(n)) ?? choices[0] ?? (prev > -4 ? prev - 1 : prev + 1));
        }
      }
      if (notes[0] !== 0) {
        const shifted = notes.map(n => n - notes[0]);
        if (shifted.every(n => n >= -4 && n <= 7)) for (let i = 0; i < notes.length; i++) notes[i] = shifted[i];
      }
      if (isMotif) {
        const maxRepeats = Math.floor((notes.length - 1) / 2);
        let leaps = 0, repeats = 0;
        for (let i = 1; i < notes.length; i++) {
          const diff = notes[i] - notes[i - 1], abs = Math.abs(diff);
          if (abs > 5 || (abs >= 3 && leaps >= 2)) notes[i] = notes[i - 1] + (diff > 0 ? 2 : -2);
          else if (abs >= 3) leaps++;
          if (notes[i] === notes[i - 1]) {
            if (repeats >= maxRepeats) {
              const cand = [1, -1, 2, -2].map(d => notes[i - 1] + d).find(n => n >= -4 && n <= 7 && Math.max(...notes.slice(0, i), n) - Math.min(...notes.slice(0, i), n) <= 8);
              if (cand !== undefined) notes[i] = cand;
            } else repeats++;
          }
          notes[i] = Math.max(-4, Math.min(7, notes[i]));
        }
      }
      return notes;
    };
    if (Array.isArray(p.motifRhythm) && Array.isArray(p.motifContour)) p.motifContour = fitContour(p.motifContour, p.motifRhythm, true);
    if (Array.isArray(p.contrastRhythm) && Array.isArray(p.contrastContour)) p.contrastContour = fitContour(p.contrastContour, p.contrastRhythm, false);
    if (Array.isArray(p.episodes)) p.episodes = p.episodes.map(row => {
      if (!row || typeof row !== 'object') return row;
      if (Array.isArray(row.motifRhythm) && Array.isArray(row.motifContour)) row = { ...row, motifContour: fitContour(row.motifContour, row.motifRhythm, true) };
      if (!Array.isArray(row.paths) || !row.paths.every(v => typeof v === 'string')) return row;
      const sig = v => { const [name, part, ...extra] = v.split('/'); const pr = Theory.PROGRESSIONS[name];
        return !extra.length && ['A','B'].includes(part) && pr?.modes?.includes(row.scale) ? pr[part].join(',') : null; };
      const paths = [...row.paths], seen = new Set();
      for (let i = 0; i < paths.length; i++) {
        const here = sig(paths[i]);
        if (here !== null && seen.has(here)) {
          const [name, part] = paths[i].split('/');
          const other = name + '/' + (part === 'A' ? 'B' : 'A'), alt = sig(other);
          if (alt !== null && !seen.has(alt) && !paths.includes(other)) paths[i] = other;
        }
        const now = sig(paths[i]); if (now !== null) seen.add(now);
      }
      return { ...row, paths };
    });
    if (Array.isArray(p.developmentPath) && p.developmentPath.every(op => typeof op === 'string')) {
      const kept = p.developmentPath.filter((op, i) => i === 0 || op !== p.developmentPath[i - 1]);
      if (kept.length >= 2) p.developmentPath = kept;
    }
    if (Array.isArray(p.themes)) p.themes = p.themes.map(tidyTheme);
    return p;
  }
  const tidyEpisodes = value => {
    if (!value || typeof value !== 'object') return value;
    tidyTheme(value);
    if (Array.isArray(value.themes)) value.themes.forEach(t => t && typeof t === 'object' && tidyTheme(t));
    return value;
  };
  return { parameters: out, bars, decode: p => decodeTheme(p, true), tidyEpisodes };
}

function distinctOperations(ops) {
  const out = [];
  function walk(row) {
    if (row.length >= 2) out.push(row);
    if (row.length === 4) return;
    for (const op of ops) if (!row.includes(op)) walk([...row, op]);
  }
  walk([]);
  return out;
}

// Local grammars enforce relationships that independent field enums cannot express.
function constrainLocal(fields, offered = progressionsFor(require('./sidComposition').styleGuide().genres), bars = rhythmChoices('local')) {
  const G = require('./localGrammar');
  const cases = spec.scales.map(scale => {
    const compatible = Object.keys(offered).filter(name => offered[name].modes.includes(scale));
    return { values: [scale], fields: {
      progression: { enum: compatible },
      contrastProgression: { enum: compatible },
      paths: { itemField: 'progression', enum: compatible }
    } };
  }).filter(branch => branch.fields.progression.enum.length);
  return G.attach(fields, G.dependent('scale', cases));
}

function localRhythm(field, bars) {
  const G = require('./localGrammar');
  return G.attach(field, G.tuples(bars.map(bar => Array.isArray(bar) ? bar : bar.split(',').map(Number))));
}

function constrainLocalTheme(fields, offered, bars) {
  const G = require('./localGrammar');
  const out = { ...fields };
  for (const key of ['motifRhythm', 'answerRhythm', 'contrastRhythm'])
    if (out[key]) out[key] = localRhythm(out[key], bars);
  if (out.performance) {
    const Grammar = require('./sidMusicGrammar');
    const wrapped = Object.hasOwn(out.performance, 'type');
    const perf = wrapped ? out.performance.type : out.performance;
    const next = {
      ...perf,
      harmonicRhythm: { ...perf.harmonicRhythm, description: 'Exactly one of: bar, two_bars.' },
      rhythmicDevelopment: G.attach({ ...perf.rhythmicDevelopment,
        description: 'Choose 2 to 4 different rhythm operations. Never repeat an operation.' },
        G.tuples(distinctOperations(Grammar.RHYTHMIC_OPS)))
    };
    out.performance = wrapped ? { ...out.performance, type: next } : next;
  }
  if (out.episodes) {
    const episodes = out.episodes;
    const item = Array.isArray(episodes) ? episodes[0] : episodes.type?.[0];
    if (item) {
      const wrapped = Object.hasOwn(item, 'type') && item.type && typeof item.type === 'object';
      const body = wrapped ? item.type : item;
      const nextBody = constrainLocal({ ...body, motifRhythm: localRhythm(body.motifRhythm, bars) }, offered, bars);
      const nextItem = wrapped ? { ...item, type: nextBody } : nextBody;
      out.episodes = Array.isArray(episodes) ? [nextItem] : { ...episodes, type: [nextItem] };
    }
  }
  if (out.ambience) {
    const amb = out.ambience;
    const item = Array.isArray(amb) ? amb[0] : amb.type?.[0];
    if (item) {
      const description = 'One to three ambience layers, each with a different tag. Never repeat a tag.';
      out.ambience = Array.isArray(amb) ? { type: amb, minItems: 1, maxItems: 3, description } : { ...amb, minItems: 1, maxItems: 3, description };
    }
  }
  if (out.themes) {
    const themes = out.themes;
    const item = Array.isArray(themes) ? themes[0] : themes.type?.[0];
    if (item) {
      const wrapped = Object.hasOwn(item, 'type') && item.type && typeof item.type === 'object';
      const next = constrainLocalTheme(wrapped ? item.type : item, offered, bars);
      const nextItem = wrapped ? { ...item, type: next } : next;
      out.themes = Array.isArray(themes) ? [nextItem] : { ...themes, type: [nextItem] };
    }
  }
  return constrainLocal(out, offered, bars);
}

module.exports = { create, rhythmChoices, rhythmProfile, harmonyChoices, progressionsFor, orchestration, rhythms, fitLocalEpisodeHarmony, constrainLocalTheme, localRhythm };
