'use strict';
const Timing = require('./sidMusicTiming');

const choices = {
  pace: ['breathing', 'surging', 'elastic'],
  color: ['clear_pulse', 'metallic_accents', 'swept_pulse'],
  articulation: ['mixed', 'staccato', 'flowing'],
  tuning: ['centered', 'warm', 'bright']
};
const TUNING = { centered: [0, 0, 0], warm: [3, -2, -5], bright: [5, 0, -3] };
const TEMPO = {
  breathing: { intro: .94, contrast: 1.05, build: 1.04, crest: 1.08, bridge: .90, release: .96, coda: .89 },
  surging: { intro: .94, contrast: 1.11, build: 1.10, crest: 1.22, bridge: 1.13, release: .97, coda: .91 },
  elastic: { intro: .88, contrast: .91, build: 1.07, crest: 1.15, bridge: .85, release: .93, coda: .86 }
};
const STACCATO = [null, { attack: 0, decay: 3, sustain: 4, release: 2 }, { attack: 0, decay: 3, sustain: 2, release: 2 }];

function validate(expression) {
  for (const [field, options] of Object.entries(choices)) {
    if (!options.includes(expression?.[field])) throw Error('expression.' + field + ': choose ' + options.join(', '));
  }
}

function frames(p, cue) {
  return Timing.framesPerBar(p.bpm * (TEMPO[p.expression.pace][cue] ?? 1));
}

function patchFor(patch, expression, voice) {
  const cents = TUNING[expression.tuning][voice];
  const boost = expression.color === 'swept_pulse' ? 32 : 8;
  return { ...patch, cents, pwmSpeed: patch.waveform === 'PULSE' || voice === 2 ? (patch.pwmSpeed || 0) + boost : 0 };
}

function decorate(rows, sections, p, patches, setTempo) {
  let offset = 0;
  let instruments = patches;
  let contrasted = false;
  const motion = p.expression;
  for (const section of sections) {
    const count = section.chords.length;
    const crest = section.orchestration === 'crest';
    const thin = section.orchestration === 'thin';
    const cue = section.cue ?? (section.part === 'intro' || section.part === 'coda' ? section.part : crest ? 'crest' : 'statement');
    setTempo(offset, frames(p, cue));
    if (!contrasted && section.part === 'B' && !thin && count >= 2) {
      setTempo(offset + count - 2, frames(p, 'contrast'));
      contrasted = true;
    }
    const short = motion.articulation !== 'flowing' && !thin &&
      (motion.articulation === 'staccato' || crest || section.part === 'B');
    const desired = patches.map((patch, voice) => {
      if (voice === 0) return patch;
      const swept = voice === 2 && motion.color === 'swept_pulse' && crest;
      const waveform = swept ? 'PULSE' : patch.waveform;
      const adsr = short ? STACCATO[voice] : patch.adsr;
      return { waveform, adsr };
    });
    for (let voice = 1; voice < rows.length; voice++) {
      const current = desired[voice];
      if (current.waveform !== instruments[voice].waveform || current.adsr !== instruments[voice].adsr) {
        rows[voice][offset] = [{ cmd: 'inst', ...current }, ...rows[voice][offset]];
      }
      if (short) for (let i = offset; i < offset + count; i++) {
        rows[voice][i] = rows[voice][i].map(note => note.cmd || note.note === 'REST' || note.duration === 16 || note.wave === 'NOISE'
          ? note : { ...note, staccato: true });
      }
    }
    instruments = desired;
    const ring = motion.color === 'metallic_accents' && (crest || section.part === 'intro' || section.part === 'B' && !thin);
    if (ring) {
      const last = rows[2][offset + count - 1];
      const bass = rows[1][offset + count - 1];
      let bassStart = 0;
      for (const step of bass) {
        if (step.cmd) continue;
        if (step.note !== 'REST') break;
        bassStart += 16 / step.duration;
      }
      // A released bass oscillator keeps running and can still modulate the triangle.
      let onset = 0;
      for (let i = 0; i < last.length; i++) {
        if (last[i].cmd) continue;
        if (onset >= bassStart && last[i].note !== 'REST' && !last[i].wave) {
          const base = last[i], accent = { ...base, ring: true };
          // Give sustained counterpoint and pad voices a short bell attack.
          if (base.duration < 4) {
            const tail = base.duration === 1 ? [4, 2] : [4];
            last.splice(i, 1, { ...accent, duration: 4 }, ...tail.map(duration => ({ ...base, duration })));
          } else last[i] = accent;
          break;
        }
        onset += 16 / last[i].duration;
      }
    }
    offset += count;
  }
}

module.exports = { choices, validate, frames, patchFor, decorate };
