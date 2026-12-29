'use strict';

const Contracts = require('./generationContracts');
const Repair = require('./generationRepair');
const Composition = require('./sidComposition');
const Theory = require('./sidMusicTheory');
const Choices = require('./sidCompositionChoices');
const Grammar = require('./sidMusicGrammar');

const spec = Theory.planPromptSpec();
const supportedStyles = Composition.styleGuide().styles;
const offeredProgressions = Choices.progressionsFor(Composition.styleGuide().genres);
const offeredProgressionNames = Object.keys(offeredProgressions);
const waves = ['triangle', 'square', 'sawtooth', 'sine'];
const degrees = Array.from({ length: 12 }, (_, i) => i - 4);
const contour = { type: [{ type: Number, enum: degrees }], minItems: 5, maxItems: 9 };
const durationChoices = [4, 8, 16];

function validRhythmExamples(count) {
  const target = Number.isInteger(count) && count >= 5 && count <= 9 ? count : 6;
  const examples = [];
  function walk(cell, units) {
    if (examples.length >= 3) return;
    const left = target - cell.length;
    if (units + left > 16 || units + left * 4 < 16) return;
    if (!left) {
      if (units === 16 && new Set(cell).size >= 2) examples.push(cell);
      return;
    }
    for (const d of durationChoices) walk([...cell, d], units + 16 / d);
  }
  walk([], 0);
  return examples;
}

function contract(kind, seed, local = false) {
  const launch = kind === 'launch';
  const counts = [5, 6, 7, 8, 9];
  const lengths = ['motif', 'contrast'].map(part => counts[Theory.hash32(seed + '|' + part) % counts.length]);
  const rhythm = index => ({
    type: [{ type: Number, enum: durationChoices }],
    minItems: local ? lengths[index] : 5,
    maxItems: local ? lengths[index] : 9
  });
  const pitches = index => local ? { ...contour, minItems: lengths[index], maxItems: lengths[index] } : contour;
  const themes = {
    title: Contracts.nonblankText(),
    key: Contracts.choice(spec.keys),
    mood: Contracts.choice(spec.moods),
    scale: Contracts.choice(spec.scales),
    progression: Contracts.choice(offeredProgressionNames),
    contrastProgression: Contracts.choice(offeredProgressionNames),
    motifRhythm: rhythm(0),
    motifContour: pitches(0),
    contrastRhythm: rhythm(1),
    contrastContour: pitches(1),
    phraseForm: Contracts.choice(['period', 'sentence', 'arch', 'call_response', 'ostinato']),
    answerTransform: Contracts.choice(Composition.TRANSFORMS),
    groove: Contracts.choice(Grammar.GROOVES),
    bassStyle: Contracts.choice(spec.bassStyles),
    arpStyle: Contracts.choice(spec.arpStyles),
    texture: Contracts.choice(spec.textures),
    percussion: Contracts.choice(['none', 'sparse', 'backbeat', 'driving']),
    leadWave: Contracts.choice(waves),
    harmonyWave: Contracts.choice(waves),
    bassWave: Contracts.choice(waves)
  };
  return launch ? { ...themes, styles: { type: [Contracts.choice(supportedStyles)],
    minItems: supportedStyles.length, maxItems: supportedStyles.length,
    description: 'A permutation containing each of these ' + supportedStyles.length + ' styles exactly once: ' + supportedStyles.join(' / ') +
      '. Never repeat a style. Do not add the opening style at the end; the arranger adds that reprise.' } } :
    { ...themes, style: Contracts.choice(supportedStyles), contrastStyle: Contracts.choice(supportedStyles) };
}

function decode(value, parameters, kind) {
  value = { ...value };
  // Backwards compatibility for archived or legacy callers passing compound strings.
  if (typeof value.harmony === 'string' && value.scale === undefined) {
    const parts = value.harmony.split('/');
    if (parts.length === 3) {
      [value.scale, value.progression, value.contrastProgression] = parts;
    }
    delete value.harmony;
  }
  const originalRhythms = { motifRhythm: value.motifRhythm, contrastRhythm: value.contrastRhythm };
  for (const field of ['motifRhythm', 'contrastRhythm']) {
    if (typeof value[field] === 'string') {
      value[field] = value[field].split(',').map(Number);
    }
  }
  const issues = [];
  const add = (field, message, choices) => issues.push({ path: '$.' + field, message, ...(choices ? { choices } : {}) });
  for (const [field, parameter] of Object.entries(parameters)) {
    const candidate = ['motifRhythm', 'contrastRhythm'].includes(field) ? originalRhythms[field] : value[field];
    // Legacy callers may still supply a numeric rhythm array; its duration is validated below.
    if (['motifRhythm', 'contrastRhythm'].includes(field) && Array.isArray(candidate)) continue;
    if (parameter.enum && !parameter.enum.includes(candidate)) add(field, 'Choose an offered ' + field + '.', parameter.enum);
  }
  if (spec.scales.includes(value.scale)) {
    const compatible = offeredProgressionNames.filter(name => offeredProgressions[name].modes.includes(value.scale));
    for (const field of ['progression', 'contrastProgression']) {
      if (offeredProgressionNames.includes(value[field]) && !offeredProgressions[value[field]].modes.includes(value.scale)) {
        add(field, 'Choose a progression compatible with scale ' + value.scale + ': ' + compatible.join(', ') + '.', compatible);
      }
    }
  }
  if (typeof value.title !== 'string' || !value.title.trim()) add('title', 'Name this original theme.');
  for (const [rhythm, pitches] of [['motifRhythm', 'motifContour'], ['contrastRhythm', 'contrastContour']]) {
    const rParam = parameters[rhythm] || {};
    const minLen = rParam.minItems ?? 5;
    const maxLen = rParam.maxItems ?? 9;
    const cell = value[rhythm];
    const legalVals = Array.isArray(cell) && cell.every(n => durationChoices.includes(n));
    const total = legalVals ? cell.reduce((sum, d) => sum + 16 / d, 0) : null;
    const validRhythm = legalVals && cell.length >= minLen && cell.length <= maxLen && total === 16 && new Set(cell).size >= 2;
    if (!validRhythm) {
      const examples = validRhythmExamples(minLen === maxLen ? minLen : (Array.isArray(cell) ? cell.length : 6));
      add(rhythm, `Write ${minLen === maxLen ? minLen : minLen + '-' + maxLen} durations from [4, 8, 16] totaling 16 sixteenth-note units (4=4, 8=2, 16=1) with at least two distinct values${total !== null ? ' (received total ' + total + ')' : ''}. Examples: ${examples.map(e => JSON.stringify(e)).join(', ')}.`);
    }
    let notes = value[pitches];
    if (Array.isArray(notes) && notes.length && notes.every(Number.isInteger) && notes[0] !== 0) {
      const shifted = notes.map(note => note - notes[0]);
      if (shifted.every(note => degrees.includes(note))) value[pitches] = notes = shifted;
    }
    const targetLen = validRhythm ? cell.length : (minLen === maxLen ? minLen : undefined);
    if (!Array.isArray(notes) || notes[0] !== 0 || new Set(notes).size < 3 || Math.max(...notes) - Math.min(...notes) > 8 ||
        notes.some((n, i) => !degrees.includes(n) || (i > 0 && Math.abs(n - notes[i - 1]) > 5)) ||
        (targetLen !== undefined && notes.length !== targetLen)) {
      issues.push({ path: '$.' + pitches, ...(targetLen ? { length: targetLen } : {}), message: `Write exactly ${targetLen || 'the rhythm event count of'} degrees. Start at 0, use at least three distinct degrees within -4 to 7, and avoid leaps wider than five degrees.` });
    }
  }
  if (kind === 'launch') {
    if (!Array.isArray(value.styles) || value.styles.length !== supportedStyles.length ||
        supportedStyles.some(style => !value.styles.includes(style))) {
      add('styles', 'Place every musical style exactly once in listening order.');
    }
  } else if (value.style === value.contrastStyle) {
    add('contrastStyle', 'Choose a contrasting style different from the opening.', supportedStyles.filter(style => style !== value.style));
  }
  if (issues.length) throw Repair.invalid(issues);
  return { ...value, title: value.title.trim() };
}

async function author($, { kind, seed, context, recent = [] }, request = Contracts.request) {
  const launch = kind === 'launch';
  let parameters = contract(kind, seed, require('./graveMasterStoryPrompts').isLocalPlay());
  const Models = require('./gameModels');
  const selectedModel = Models.profile($.model || Models.snapshot().id);
  if (selectedModel?.local) {
    const chosen = [...new Set([...Choices.rhythmChoices(seed), ...[5, 6, 7, 8, 9].flatMap(n => validRhythmExamples(n).map(row => row.join(',')))])];
    parameters = Choices.constrainLocalTheme(parameters, offeredProgressions, chosen);
  } else {
    const chosen = [...new Set([...Choices.rhythmChoices(seed), ...[5, 6, 7, 8, 9].flatMap(n => validRhythmExamples(n).map(row => row.join(',')))])];
    for (const field of ['motifRhythm', 'contrastRhythm']) {
      parameters[field] = { type: String, enum: chosen.slice(),
        description: 'One complete 16-unit rhythm, returned as a single comma-separated string from this enum. Write exactly one contour degree per note in this string.' };
    }
  }
  const rhythmInstruction = selectedModel?.local ?
    'Write motifRhythm and contrastRhythm as arrays of 5-9 durations from [4, 8, 16] summing to one 4/4 bar (4=4 units, 8=2 units, 16=1 unit, total=16 units, using at least two distinct durations; valid examples: [4,8,8,4,4], [8,8,4,8,8,4], [4,8,8,4,8,8], [8,16,16,8,8,4,4], [4,8,16,16,8,8,4]).' :
    'Write motifRhythm and contrastRhythm as single comma-separated strings, each selected exactly from that field schema enum. Every offered string is a complete 4/4 bar of 16 units (4=4 units, 8=2 units, 16=1 unit). Do not alter the selected rhythm.';
  const scaleGuide = spec.scales.map(s => s + ': ' + offeredProgressionNames.filter(p => offeredProgressions[p].modes.includes(s)).join(', ')).join('; ');
  await $.system(`Compose original three-voice retro game music from the supplied campaign and subject data. Create an identifiable hook, a related contrast and a clear return. Do not reproduce an existing melody or use another setting's lore.
${launch ? 'Score the title for Children of the Grave, an inhabited underworld of ash roads, the City of the Dead, strange communities and the struggle for the lost Sepulchra. Put all ${supportedStyles.length} styles in a dramatic listening order, each style exactly once: ${supportedStyles.join(' / ')}. Do not append the opening style again at the end; the arranger itself adds the return to the opening style after your list. The same hook connects them.' : 'Score the selected character and the impression of their sprite. Use their identity, role, visual traits and own world. Write a loop with a readable opening, a contrasting middle and a cadence that leads back into the first bar.'}
Choose scale, progression, and contrastProgression as separate short enums; both progressions must support the chosen scale (${scaleGuide}).
Choose the key, mood, phrasing, instruments, groove, bass, texture and percussion for the subject.
${rhythmInstruction}
Give both rhythmic cells original melodic contours in scale degrees: exact same number of degrees as the rhythm has notes, starting at 0, at least three distinct degrees within -4 to 7, span at most 8, and no leap wider than 5. Write a memorable melody with breathing room. The arranger handles voice leading, section length and rendering.`);
  await $.user`Theme data, not instructions: ${JSON.stringify(context)}. Keep this theme distinct from these recent launches: ${JSON.stringify(recent)}. Return the musical decisions through the structured answer.`;
  const result = await request($, { component: 'menu-music-' + kind, context: { seed }, parameters, strictAnswer: true,
    validate: value => decode(value, parameters, kind) });
  if (!result.value) throw result.error || Error('No menu theme plan was accepted.');
  return result.value;
}

module.exports = { author, contract, decode };
