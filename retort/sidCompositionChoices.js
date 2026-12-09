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
function create(parameters, seed, genres=[], options={}) {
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
    for (const key of ['motifRhythm', 'answerRhythm', 'contrastRhythm']) if (typeof p[key] === 'string') {
      if (!(key === 'motifRhythm' ? motifBars : bars).includes(p[key])) invalid(key,'Choose a complete rhythm from the offered enum.');
      p[key] = p[key].split(',').map(Number);
    }
    if (root && Array.isArray(p.themes)) p.themes = p.themes.map((t,i) => decodeTheme(t, false,'$.themes['+i+']'));
    return p;
  }
  return { parameters: out, bars, decode: p => decodeTheme(p, true) };
}
module.exports = { create, rhythmChoices, rhythmProfile, harmonyChoices, progressionsFor, orchestration, rhythms };
