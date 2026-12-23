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
  for (const duration of rhythm.split(',').map(Number)) {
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
  const harmony = harmonyChoices(seed, genres);
  const bars = rhythmChoices(seed);
  const motifBars = bars.filter(r => rhythmProfile(r).anticipations > 0);
  function theme(fields, root) {
    const out = { ...fields, harmony: enumField(harmony), orchestration: enumField(orchestration(root,options)) };
    for (const key of ['scale', 'progression', 'contrastProgression', 'texture', 'percussion', 'frameArp']) delete out[key];
    out.motifRhythm = enumField(motifBars);
    for (const key of ['answerRhythm', 'contrastRhythm']) out[key] = enumField(bars);
    return out;
  }
  const out = theme(parameters, true);
  out.extensions = { ...parameters.extensions }; delete out.extensions.transients;
  out.themes = parameters.themes.map(item => ({ ...item, type: theme(item.type, false) }));
  function decodeTheme(value, root, prefix='$') {
    if (!value || typeof value !== 'object') throw Error('A structured theme is required.');
    const p = { ...value };
    const invalid = (field,message) => { throw Repair.invalid([{path:prefix+'.'+field,message}]); };
    // Arrays remain readable for archived plans and existing callers, never repaired.
    if (p.harmony !== undefined) {
      if (!harmony.includes(p.harmony)) invalid('harmony','Choose an offered mode/progression/contrast choice.');
      [p.scale, p.progression, p.contrastProgression] = p.harmony.split('/'); delete p.harmony;
    }
    if (p.orchestration !== undefined) {
      if (!orchestration(root,options).includes(p.orchestration)) invalid('orchestration','Choose an offered complete choice.');
      const [texture, percussion, frame, transients] = p.orchestration.split('/');
      Object.assign(p, { texture, percussion, frameArp: frame === 'framed' });
      if (root) p.extensions = { ...p.extensions, transients };
      delete p.orchestration;
    }
    // Degrees are relative to the opening note, so a contour that starts away from 0 is the same
    // melody written from another origin: shift it to start at 0 when every degree stays within -4..7.
    const anchor = c => {
      if (!Array.isArray(c) || !c.length || c[0] === 0 || !c.every(Number.isInteger)) return c;
      const shifted = c.map(n => n - c[0]);
      return shifted.every(n => n >= -4 && n <= 7) ? shifted : c;
    };
    for (const key of ['motifContour', 'contrastContour']) if (p[key] !== undefined) p[key] = anchor(p[key]);
    if (Array.isArray(p.episodes)) p.episodes = p.episodes.map(row => row && typeof row === 'object' && row.motifContour !== undefined ? { ...row, motifContour: anchor(row.motifContour) } : row);
    for (const key of ['motifRhythm', 'answerRhythm', 'contrastRhythm']) if (typeof p[key] === 'string') {
      if (!(key === 'motifRhythm' ? motifBars : bars).includes(p[key])) invalid(key,'Choose a complete rhythm from the offered enum.');
      p[key] = p[key].split(',').map(Number);
    }
    // A suite form names exactly which extra movements follow the room theme. When the authored extra
    // movements (possibly none) are exactly the roles of another allowed form, that form is what was written.
    if (root && Array.isArray(p.themes) && typeof p.suiteForm === 'string' && Theory.planPromptSpec().suiteForms[p.suiteForm]) {
      const roles = p.themes.map(t => t?.role), key = JSON.stringify(roles);
      const wanted = Theory.planPromptSpec().suiteForms[p.suiteForm];
      // Side-movement roles are positional labels of the chosen suite form: when the authored movement count
      // equals the form's movement count, keep the authored movements and set their positional role labels.
      if (JSON.stringify(wanted) !== key && wanted.length > 0 && p.themes.length === wanted.length && p.themes.every(t => t && typeof t === 'object')) {
        p.themes = p.themes.map((t, i) => t.role === wanted[i] ? t : { ...t, role: wanted[i] });
      }
      if (JSON.stringify(wanted) !== JSON.stringify(p.themes.map(t => t?.role))) {
        const match = forms.find(form => JSON.stringify(Theory.planPromptSpec().suiteForms[form]) === key);
        if (match) p.suiteForm = match;
      }
    }
    if (root && Array.isArray(p.themes)) p.themes = p.themes.map((t,i) => decodeTheme(t, false,'$.themes['+i+']'));
    return tidyTheme(p);
  }
  // Deterministic meaning-preserving normalisation of small-model slips: only operations that cannot change the
  // authored material are applied; anything still invalid is rejected with its exact path for surgical repair.
  const contourOk = (c, r, leapsLimited) => {
    if (!Array.isArray(c) || !Array.isArray(r) || c.length !== r.length || c[0] !== 0 || new Set(c).size < 3) return false;
    if (!c.every((n,i) => Number.isInteger(n) && n >= -4 && n <= 7 && (i === 0 || Math.abs(n - c[i-1]) <= 5))) return false;
    if (Math.max(...c) - Math.min(...c) > 8) return false;
    if (leapsLimited) {
      const iv = c.slice(1).map((n,i) => Math.abs(n - c[i]));
      if (iv.filter(n => n >= 3).length > 2 || iv.filter(n => n === 0).length > Math.floor(iv.length / 2)) return false;
    }
    return true;
  };
  const stepsOk = (c, maxRepeated) => c.slice(1).map((n,i) => n - c[i]).every(d => Math.abs(d) <= 2) &&
    c.slice(1).filter((n,i) => n === c[i]).length <= maxRepeated;
  function fitContour(c, r, leapsLimited) {
    if (!Array.isArray(c) || !Array.isArray(r) || !c.length || !c.every(Number.isInteger)) return c;
    if (contourOk(c, r, leapsLimited)) return c;
    const n = r.length;
    if (n < 5 || n > 9) return c;
    // Too many degrees: keep n evenly spaced authored degrees (the melodic outline), anchored at the opening note.
    // Too few: carry each authored degree across the rhythm's longer notes (held notes), never inventing pitches.
    let out = c;
    if (c.length > n) out = Array.from({ length: n }, (_, i) => c[Math.round(i * (c.length - 1) / (n - 1))]);
    else if (c.length < n && c.length >= 3) out = Array.from({ length: n }, (_, i) => c[Math.floor(i * c.length / n)]);
    if (out[0] !== 0) out = out.map(v => v - out[0]);
    if (!contourOk(out, r, leapsLimited)) return c;
    const maxRepeated = leapsLimited ? Math.floor((n - 1) / 2) : n;
    const ties = stepsOk(c, maxRepeated), steps = stepsOk(out, maxRepeated);
    return leapsLimited && ties && !steps ? c : out;
  }
  function tidyTheme(p) {
    if (!p || typeof p !== 'object') return p;
    if (p.motifContour !== undefined) p.motifContour = fitContour(p.motifContour, p.motifRhythm, true);
    if (p.contrastContour !== undefined) p.contrastContour = fitContour(p.contrastContour, p.contrastRhythm, false);
    if (Array.isArray(p.episodes)) p.episodes = p.episodes.map(row => row && typeof row === 'object' && row.motifContour !== undefined
      ? { ...row, motifContour: fitContour(row.motifContour, row.motifRhythm, false) } : row);
    const ops = p.performance?.rhythmicDevelopment;
    if (Array.isArray(ops) && ops.every(op => typeof op === 'string')) {
      let kept = [...new Set(ops)];
      if (Array.isArray(p.motifRhythm) && p.motifRhythm.includes(16)) kept = kept.filter(op => op !== 'diminish_repeat');
      if (kept.length === 1 && ops.includes('diminish_repeat')) {
        // Only one usable operation remains: replace the inexecutable diminish_repeat with the next operation
        // in the fixed operation order that is not already chosen, keeping the authored operation.
        const replacement = ['rotate','augment_fragment','displace','fragment_rest'].find(op => !kept.includes(op));
        kept = ops.includes(replacement) ? kept : [...kept, replacement];
      }
      if (kept.length >= 2 && kept.length <= 4) p.performance = { ...p.performance, rhythmicDevelopment: kept };
    }
    // An episode lists its harmonic paths as progression/A|B. A path repeated verbatim sounds the same chords
    // again; use that progression's other voicing (A<->B) for the repeat when it is compatible and unused.
    // Episode roles are positional labels: departure, development, climax, release in that order.
    // Four authored episodes with a mislabelled role keep their music; only the position label is set.
    if (Array.isArray(p.episodes) && p.episodes.length === 4 && p.episodes.every(row => row && typeof row === 'object')) {
      const order = ['departure','development','climax','release'];
      p.episodes = p.episodes.map((row, i) => row.role === order[i] ? row : { ...row, role: order[i] });
    }
    if (Array.isArray(p.episodes)) p.episodes = p.episodes.map(row => {
      if (!row || typeof row !== 'object' || !Array.isArray(row.paths) || !row.paths.every(v => typeof v === 'string')) return row;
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
  // Episode rhythms are decoded by the caller; tidy again once they are arrays so episode contours can be fitted.
  const tidyEpisodes = value => {
    if (!value || typeof value !== 'object') return value;
    tidyTheme(value);
    if (Array.isArray(value.themes)) value.themes.forEach(t => t && typeof t === 'object' && tidyTheme(t));
    return value;
  };
  return { parameters: out, bars, decode: p => decodeTheme(p, true), tidyEpisodes };
}
module.exports = { create, rhythmChoices, rhythmProfile, harmonyChoices, progressionsFor, orchestration, rhythms, fitLocalEpisodeHarmony };
