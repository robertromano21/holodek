'use strict';

const ROLES = ['departure', 'development', 'climax', 'release'];
const KEY_SHIFTS = [-5, -3, -2, 0, 2, 3, 5, 7];
const WEIGHTS = [1, 2, 3];
const PATHS_PER_EPISODE = 4;
const SIDE_PATHS_PER_EPISODE = 3;
const CELLS = ['SSAA', 'SAVC', 'CVSA', 'SVAS', 'SCSA', 'VCSA'];

function divide(total, weights, minimum) {
  const extra = Math.max(0, total - minimum * weights.length);
  const sum = weights.reduce((a, b) => a + b, 0);
  let used = 0, soFar = 0;
  return weights.map(weight => {
    soFar += weight;
    const next = Math.round(extra * soFar / sum);
    const size = minimum + next - used;
    used = next;
    return size;
  });
}

function orchestration(role, index, count, arc) {
  if (role === 'release') return index < count / 3 ? 'counterpoint' : 'thin';
  if (role === 'departure' && arc === 'gradual_reveal' && index < count / 3) return 'thin';
  if (role === 'climax') return index < count / 3 ? 'counterpoint' : index < count / 2 ? 'full' : 'crest';
  if (role === 'development') {
    if (arc === 'long_journey' && index >= Math.ceil(count * .75)) return 'crest';
    return arc === 'ebb_and_flow' && index % 3 === 1 ? 'thin' : 'counterpoint';
  }
  return 'full';
}

// Delay a cadence, explore its interior, then play the authored path intact.
function expandPath([a, b, c, d], index, count) {
  if (index === count - 1) return [a, b, c, d];
  const continuations = [[a,a,b,c], [b,c,b,d], [a,c,a,d], [a,b,c,c], [b,a,c,d]];
  return continuations[index % continuations.length];
}

function transition(previous, next, sections, engine) {
  const approach = next.scale === 'phrygian' ? 1 : 'V';
  const chords = [approach, 0].map(degree => engine.arrangedChord(degree, next.key, next.scale));
  const last = sections.at(-1).lead.at(-1).findLast(step => step.note !== 'REST');
  const pitch = last ? engine.stepMidi(last) : 65;
  const shared = chords[0].pcs.filter(pc => engine.scalePcs(previous.key, previous.scale).includes(pc));
  const pivot = engine.inRange(engine.nearestPc(pitch, shared.length ? shared : chords[0].pcs), 60, 78);
  const tonic = engine.inRange(engine.nearestPc(pivot, [chords[1].root]), 60, 78);
  return { name:'transition to '+next.key+' '+next.scale, part:'bridge', orchestration:'thin', cue:'bridge', plan:next, chords,
    lead:[[engine.midiToStep(pivot,2),engine.REST(4),engine.midiToStep(engine.nearestPc(tonic,chords[0].pcs),4)],
      [engine.midiToStep(tonic,2),engine.REST(2)]] };
}

function appendEpisodes(p, r, sections, budget, reprise, engine) {
  const local = p.episodes.map(episode => ({
    ...p, ...episode, style:episode.role==='climax' ? p.contrastStyle ?? p.style : p.style,
    key:engine.keys[(engine.keys.indexOf(p.key)+episode.keyShift+12)%12],
    performance:{...p.performance,groove:episode.groove,harmonicRhythm:'bar'},
    answerContour:engine.developContour(episode.motifContour,p.answerTransform,p.answerRhythm.length,p.sequenceStep)
  }));
  const changedKey = (a,b) => a.key!==b.key || a.scale!==b.scale;
  const transfers = local.filter((plan,i)=>changedKey(local[i-1]??p,plan)).length +
    Number(reprise && changedKey(local.at(-1),p));
  const lengths = divide(Math.round((budget-2*transfers)/4),local.map(e=>e.weight),local[0].paths.length);
  let previous = p;
  const episodes = [];
  for (const [i,plan] of local.entries()) {
    const transitionBars = changedKey(previous,plan)?2:0;
    if (transitionBars) sections.push(transition(previous,plan,sections,engine));
    const start = sections.reduce((sum,section)=>sum+section.chords.length,0);
    const groups = [];
    const spans = divide(lengths[i],plan.paths.map(()=>1),1);
    for (const [j,path] of plan.paths.entries()) {
      const degrees = engine.progressions[path.split('/')[0]][path.at(-1)];
      for (let index=0;index<spans[j];index++) {
        const k=groups.length;
        const op=plan.developmentPath[k%plan.developmentPath.length];
        const motion=plan.performance.rhythmicDevelopment[k%plan.performance.rhythmicDevelopment.length];
        const range=engine.developContour(plan.motifContour,op,plan.motifRhythm.length,plan.sequenceStep);
        const variant=engine.developCell(plan.motifRhythm,range,
          motion==='diminish_repeat'&&plan.motifRhythm.includes(16)?'rotate':motion);
        groups.push({ start:k*4, part:plan.role==='climax'?'B':'A',
          cells:[...CELLS[k%CELLS.length]], variant, degrees:expandPath(degrees,index,spans[j]) });
      }
    }
    const cycle = engine.buildCycle(plan,r,null,{groups,startHigh:plan.register==='high'});
    const phrases = groups.map(({start,part},j)=>{
      const chords=cycle.chords.slice(start,start+4);
      const stage=orchestration(plan.role,j,groups.length,p.arrangementArc);
      const cue=stage==='crest'?'crest':plan.role==='climax'&&stage==='full'?'build':
        plan.role==='release'?'release':plan.role==='departure'&&stage==='thin'?'intro':'statement';
      sections.push({name:plan.role+' '+(j+1),part,plan,orchestration:stage,cue,
        chords,lead:cycle.lead.slice(start,start+4)});
      return chords.map(engine.chordSymbol);
    });
    episodes.push({role:plan.role,start,transitionBars,bars:groups.length*4,key:plan.key,scale:plan.scale,bassStyle:plan.bassStyle,paths:plan.paths,phrases});
    previous = plan;
  }
  if (reprise && changedKey(previous,p)) sections.push(transition(previous,p,sections,engine));
  return episodes;
}

module.exports = { ROLES, KEY_SHIFTS, WEIGHTS, PATHS_PER_EPISODE, SIDE_PATHS_PER_EPISODE, appendEpisodes };
