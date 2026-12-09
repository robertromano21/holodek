'use strict';
// Versioned, shared-grid development. Archived scores do not enter this path.
const Episodes = require('./sidMusicEpisodes');
const VERSION = 11;
const LAYERED_HARMONY_REVISION = 10;
const AUTHORED_RHYTHM_REVISION = 9;
const GROOVES = ['straight','offbeat','tresillo','clave','held_rush','motor'];
const EARLY_STYLES = ['medieval_organum','renaissance_polyphony'];
const WESTERN_STYLES = ['western_vista','western_campfire','western_duel'];
const SCIFI_STYLES = ['scifi_orbit','scifi_alien'];
const CYBERPUNK_STYLES = ['cyberpunk_noir','cyberpunk_chase'];
const TECH_STYLES = [...SCIFI_STYLES,...CYBERPUNK_STYLES];
const PROFILE_STYLES = [...EARLY_STYLES,'dark_metal',...WESTERN_STYLES,...TECH_STYLES];
const RHYTHMIC_OPS = ['rotate','augment_fragment','diminish_repeat','displace','fragment_rest'];
const FORMS = {
  sentence: [['A','SSSA'],['B','ACAA']],
  period: [['A','SASA'],['B','CASA']],
  arch: [['A','SSAA'],['B','CCAA'],['B','CCAA'],['A','SSAA']],
  call_response: [['A','S-A-'],['B','SACA']],
  ostinato: [['A','SSSA'],['A','SSCA'],['B','CCSA']],
  binary: [['A','SSAA'],['B','CCAA']],
  rounded_binary: [['A','SSAA'],['B','CCAA'],['A','SASA']],
  rondo: [['A','SASA'],['B','CCAA'],['A','SASA'],['B','CSCA']],
  asymmetric: [['A','SSA'],['B','CCA'],['A','SACA']],
  processional: [['A','SSA'],['B','CCA']]
};
const DEFAULT = { groove:'straight', harmonicRhythm:'bar', bassVariation:'steady', rhythmicDevelopment:['rotate','augment_fragment','fragment_rest'] };
const units = d => 16 / d;
const lengths = [16,8,4,2,1];
function cut(events, start, length) {
  const out = []; let at = 0;
  for (const ev of events) {
    let n = Math.max(0, Math.min(at + units(ev.d), start + length) - Math.max(at, start));
    for (const size of lengths) while (n >= size) { out.push({...ev,d:16/size}); n -= size; }
    at += units(ev.d);
  }
  return out;
}
function developCell(rhythm, contour, operation) {
  if (!RHYTHMIC_OPS.includes(operation)) throw Error('Unknown rhythmic development operation.');
  let events = rhythm.map((d,i)=>({d,c:contour[i % contour.length]}));
  if (operation === 'rotate') events = [...events.slice(1),events[0]];
  if (operation === 'augment_fragment') events = cut(events,0,8).map(e=>({...e,d:e.d/2}));
  if (operation === 'diminish_repeat') {
    if (rhythm.includes(16)) throw Error('diminish_repeat needs a motif without sixteenths: the player has no thirty-seconds.');
    const half = events.map(e=>({...e,d:e.d*2})); events = [...half,...half];
  }
  if (operation === 'displace') events = [{d:8,rest:true,c:0},...cut(events,0,14)];
  if (operation === 'fragment_rest') events = [...cut(events,0,8),{d:2,rest:true,c:0}];
  return { rhythm:events.map(e=>e.d), contour:events.map(e=>e.c), rests:events.map(e=>!!e.rest) };
}
function layout(p) {
  let at = 0;
  return FORMS[p.phraseForm].map(([part,cells])=>{ const s = {part,cells:[...cells],start:at}; at += cells.length; return s; });
}
const HOME_PREPARATION = {major:4,minor:'V',dorian:3,phrygian:1,lydian:4,mixolydian:6};
const progressionDegrees=path=>path.map(d=>/^[0-6]$/.test(String(d))?Number(d):d);
function phraseHarmony(path, bars, scale, harmonicRhythm, final) {
  // Fit the opening and the cadence to the phrase. Slower turnover never drops the chosen ending.
  const degrees=bars===3?[path[0],path[2],path[3]]:path.slice();
  if(harmonicRhythm==='two_bars'&&bars===4)degrees[1]=degrees[0];
  if(final&&![0,'iAdd9','iMaj7'].includes(path[3])){
    const preparation=degree=>degree===3||degree===4||['V','bII','Isus2','Isus4','V7sus4'].includes(degree)||
      (degree===1&&['phrygian','lydian'].includes(scale))||(degree===6&&scale==='mixolydian');
    degrees[bars-2]=[path[3],path[2]].find(preparation)??HOME_PREPARATION[scale];
    degrees[bars-1]=0;
  }
  return degrees;
}
function hookFragment(bar, REST) {
  const pitched=bar.map((step,i)=>step.note==='REST'?-1:i).filter(i=>i>=0);
  if(pitched.length<=3)return bar;
  const middle=pitched[Math.floor(pitched.length/2)];
  const keep=new Set([pitched[0],middle,pitched[pitched.length-1]]);
  return bar.map((step,i)=>keep.has(i)?step:REST(step.duration));
}

function melodicPickup(bar, p, engine) {
  const { stepMidi, midiToStep, melodyPcs } = engine;
  const at = bar.findLastIndex(step => step.note !== 'REST' && step.duration === 4);
  if (at < 0) return bar;
  const note = bar[at], pitch = stepMidi(note), collection = melodyPcs(p);
  const intervals = p.expression.pace === 'surging' ? [1,2,3,-1,-2,-3] : [-1,-2,-3,1,2,3];
  const turn = intervals.map(interval => pitch + interval)
    .find(midi => midi >= 60 && midi <= 83 && collection.includes(midi % 12));
  if (turn === undefined) return bar;
  return [...bar.slice(0,at), { ...note, duration:8 }, midiToStep(turn,16),
    { ...note, duration:16 }, ...bar.slice(at+1)];
}
// Durations and rests, not micro-timing: all parts keep the same sixteenth clock.
const CELLS = {
  straight: [[8,0],[8,1],[8,2],[8,1],[8,3],[8,1],[8,2],[8,0]],
  offbeat: [[8,null],[8,0],[8,null],[8,2],[8,null],[8,1],[8,3],[8,2]],
  tresillo: [[8,0],[16,null],[8,1],[16,null],[8,2],[8,0],[16,null],[8,3],[16,null],[8,2]],
  clave: [[4,0],[8,null],[8,2],[4,null],[8,1],[8,3]],
  held_rush: [[2,0],[8,1],[16,2],[16,1],[8,3],[16,2],[16,1]],
  motor: Array.from({length:16},(_,i)=>[16,[0,2,1,3][i%4]])
};
const BASS_CELLS = {
  syncopated: [[8,0],[16,null],[16,0],[8,2],[8,null],[8,3],[8,0],[8,null],[8,2]],
  march: [[4,0],[8,2],[8,0],[4,3],[8,2],[8,null]],
  broken_tenths: [[4,0],[8,1],[8,3],[4,2],[8,1],[8,null]],
  sustained: [[2,0],[4,2],[4,null]],
  tresillo: CELLS.tresillo,
  answering: [[4,0],[4,null],[8,2],[8,3],[4,0]],
  oom_pah: [[8,0],[8,null],[8,3],[8,null],[8,2],[8,null],[8,3],[8,null]],
  driven_sixteenths: [[16,0],[16,0],[16,null],[16,0],[8,2],[16,0],[16,null],
    [16,0],[16,0],[16,3],[16,null],[8,2],[16,0],[16,null]]
};
const EXPRESSION_BASS = ['oom_pah', 'driven_sixteenths'];
const GALLOP = [[8,0],[16,0],[16,0],[8,3],[8,null],[8,2],[16,0],[16,0],[8,0],[8,null]];
const ARP_SEQUENCES = {
  up:[0,1,2,3], updown:[0,1,2,3,2,1], alberti:[0,2,1,2], broken_octave:[0,3,1,3,2,3],
  rolling:[0,1,2,3,1,2], descending:[3,2,1,0], pendulum:[0,2,3,1], offbeat:[2,0,3,1], harp:[0,1,3,2,1,2]
};
// One beat of characteristic accompaniment, indexed by root, third, fifth and octave.
const STYLE_ACCENTS = {
  modal_procession:[[4,0]],
  chamber_counterpoint:[[8,null],[16,1],[16,2]],
  folk_dance:[[8,0],[8,3]],
  sparse_lament:[[16,null],[16,1],[8,null]],
  driving_ostinato:[[16,0],[16,0],[8,0]],
  crystal_arpeggio:[[16,3],[16,2],[16,1],[16,2]],
  shadow_groove:[[16,null],[8,2],[16,0]],
  cyberpunk_chase:[[16,0],[16,3],[16,null],[16,0]],
  dark_metal:[[16,0],[16,null],[16,0],[16,2]]
};

function authoredBass(chord, p, section, i, next, engine) {
  const {midiToStep:note, REST, inRange, toBars, buildBass, scalePcs} = engine;
  const cell = p.bassStyle === 'gallop' ? GALLOP : BASS_CELLS[p.bassStyle];
  const root = inRange(36 + chord.root, 36, 47);
  const third = (chord.pcs[1] - chord.root + 12) % 12, fifth = (chord.pcs[2] - chord.root + 12) % 12;
  const tones = [root, root + third + (p.bassStyle === 'broken_tenths' ? 12 : 0), root + fifth, root + 12];
  const bar = cell ? cell.map(([duration, degree]) => degree === null ? REST(duration) : note(tones[degree], duration)) :
    toBars(buildBass([chord],p.bassStyle,null,scalePcs(p.key,p.scale),next))[0];
  if (p.performance.bassVariation === 'answering' && i % 2 === 1 && bar.length > 2) {
    // Move the first pulse into the answer while retaining the riff's durations and pitches.
    return [...bar.slice(1),bar[0]];
  }
  if (p.performance.bassVariation !== 'interlock') return bar;
  let leadAt = 0, bassAt = 0;
  const leadOnsets = new Set();
  for (const step of section.lead[i]) {
    if (step.note !== 'REST') leadOnsets.add(leadAt);
    leadAt += units(step.duration);
  }
  const reply = bar.map(step => {
    const gap = bassAt % 4 !== 0 && leadOnsets.has(bassAt);
    bassAt += units(step.duration);
    return gap ? REST(step.duration) : step;
  });
  return reply.some(step=>step.note!=='REST') ? reply : bar;
}

function withPercussion(bar, strikes) {
  if (!strikes.length) return bar;
  const events = bar.map(({duration,...step})=>({...step,d:duration}));
  const out = [];
  let cursor = 0;
  for (const strike of strikes) {
    out.push(...cut(events,cursor,strike-cursor),{note:'C',octave:5,d:16,wave:'NOISE'});
    cursor = strike + 1;
  }
  out.push(...cut(events,cursor,16-cursor));
  return out.map(({d,...step})=>({...step,duration:d}));
}
function takeHarmony(bar, start, span) {
  const events = bar.map(({duration,...step})=>({...step,d:duration}));
  return cut(events,start,span).map(({d,...step})=>({...step,duration:d}));
}
function mixHarmony(bar, chord, p, section, index, engine) {
  if (['intro','coda'].includes(section.part) || section.orchestration==='thin') return bar;
  const {midiToStep:note, REST, inRange}=engine;
  const root=inRange(48+chord.root,48,59);
  const pitches=[...chord.pcs.slice(0,3).map(pc=>root+(pc-chord.root+12)%12),root+12];
  const last=index===section.chords.length-1, crest=section.orchestration==='crest';
  const drone=p.texture==='drone', sparse=p.texture==='sparse';
  const accent=STYLE_ACCENTS[p.style], profile=PROFILE_STYLES.includes(p.style);
  // A drone holds its pedal through the first half. The other half has room
  // for a brief harmonic figure and an answer without giving up the drone.
  if (drone) bar=[note(root,2),...takeHarmony(bar,8,8)];
  if (sparse && !crest && profile) bar=[...takeHarmony(bar,0,8),REST(2)];
  if (accent && (['dark_metal','cyberpunk_chase'].includes(p.style) || index===0)) {
    const steps=accent.map(([duration, degree])=>degree===null?REST(duration):note(pitches[degree],duration));
    bar=drone?[...takeHarmony(bar,0,12),...steps]:[...steps,...takeHarmony(bar,4,12)];
  }
  // The profile parts and long-note textures leave a beat for the selected
  // figure. Crescendos repeat it, and phrase endings use its closing turn.
  if ((last || crest) && (p.texture!=='arpeggios' || profile || section.orchestration==='counterpoint')) {
    const seq=ARP_SEQUENCES[p.arpStyle];
    const fill=(last?seq.slice(-4):seq.slice(0,4)).map(degree=>note(pitches[degree],16));
    bar=[...takeHarmony(bar,0,8),...fill,...takeHarmony(bar,12,4)];
  }
  return bar;
}
const SPARSE_ONSETS = {
  straight:[0,8], offbeat:[2,10], tresillo:[0,6,10],
  clave:[0,7,12], held_rush:[0,10,13], motor:[0,3,8,11]
};
function sparseCell(groove) {
  const onsets=SPARSE_ONSETS[groove], out=[];
  let pos=0;
  const gap=target=>{while(pos<target){const span=lengths.find(size=>size<=target-pos);out.push([16/span,null]);pos+=span;}};
  onsets.forEach((at,i)=>{gap(at);const span=Math.min(2,(onsets[i+1]??16)-at);out.push([16/span,i%4]);pos+=span;});
  gap(16);
  return out;
}
function earlyAccompaniment(ch,p,section,i,engine,state) {
  const {midiToStep:note,REST,nearestPc,inRange,stepMidi}=engine;
  const organum=p.style==='medieval_organum',final=section.part==='coda'&&i===section.chords.length-1;
  const third=(ch.pcs[1]-ch.root+12)%12,fifth=(ch.pcs[2]-ch.root+12)%12;
  const bass=inRange(36+ch.root+(!organum&&fifth===6?third:0),36,47);
  const openFifth=inRange(48+ch.root+(fifth===6?0:fifth),48,59);
  if(final)return {bass:[note(bass,1)],arp:[note(organum&&!p.picardy?openFifth:inRange(48+ch.root+third,55,66),1)]};
  if(organum){
    const middleRoot=inRange(48+ch.root,48,59);
    const response=section.orchestration==='thin'?[REST(2),note(openFifth,2)]:
      i%2||openFifth===middleRoot?[note(openFifth,1)]:[note(openFifth,2),note(middleRoot,2)];
    return {bass:[note(bass,1)],arp:response};
  }
  const lead=section.lead[i],source=section.lead[i-1]||lead;
  const theme=source.filter(step=>step.note!=='REST').map(stepMidi);
  const pulse=section.orchestration==='thin'?[[8,null],[4,0],[2,null],[8,1]]:[[8,null],[4,0],[4,1],[4,2],[8,null]];
  const consonances=[0,3,4,7,8,9],sweet=[3,4,8,9];
  let at=0;
  const arp=pulse.map(([duration,index])=>{
    const onset=at;at+=units(duration);
    if(index===null)return REST(duration);
    let time=0,melody;
    for(const step of lead){time+=units(step.duration);if(time>onset){melody=step.note==='REST'?null:stepMidi(step);break;}}
    const echo=(theme[Math.min(index,theme.length-1)]??(60+ch.root))-12;
    const previous=state.counterLine??55;
    const register=Array.from({length:16},(_,n)=>48+n);
    const candidates=register.filter(m=>ch.pcs.includes(m%12)&&(!melody||m<melody));
    const cost=m=>{
      const interval=melody==null?null:(melody-m)%12;
      return 2*Math.abs(m-previous)+Math.abs(m-echo)+(m===previous?3:0)+
        (interval===null?0:sweet.includes(interval)?-2:consonances.includes(interval)?0:8);
    };
    const chosen=candidates.reduce((best,m)=>cost(m)<cost(best)?m:best,candidates[0]??nearestPc(54,ch.pcs));
    state.counterLine=chosen;
    return note(chosen,duration);
  });
  const bassBar=section.orchestration==='thin'||p.performance.bassVariation==='steady'?[note(bass,1)]:
    [note(bass,2),note(inRange(nearestPc(bass+2,ch.pcs),36,47),4),REST(4)];
  return {bass:bassBar,arp};
}
function westernAccompaniment(ch,p,section,i,engine){
  const {midiToStep:note,REST,inRange}=engine;
  const root=inRange(36+ch.root,36,47),mid=root+12,colour=(ch.pcs[1]-ch.root+12)%12;
  const fifth=(ch.pcs[2]-ch.root+12)%12, final=section.part==='coda'&&i===section.chords.length-1;
  const thin=section.orchestration==='thin',crest=section.orchestration==='crest';
  if(final)return {bass:[note(root,1)],arp:[note(mid+(p.style==='western_vista'?fifth:colour),1)]};
  if(p.style==='western_vista'){
    const tone=ch.degLabel==='bIII'||ch.degLabel.startsWith('Isus')?colour:fifth;
    return {bass:crest?[note(root,2),note(root+12,2)]:[note(root,1)],arp:thin?[REST(2),note(mid+tone,2)]:
      [note(mid+fifth,4),REST(4),note(mid+tone,2)]};
  }
  if(p.style==='western_campfire')return {
    bass:[note(root,4),REST(4),note(root+fifth,4),REST(4)],
    arp:[REST(4),note(mid+colour,8),thin?REST(8):note(mid+fifth,8),REST(4),note(mid+colour,4)]
  };
  return {bass:thin?[note(root,2),REST(2)]:[note(root,8),note(root,16),REST(16),note(root+fifth,4),note(root,8),REST(8),REST(4)],
    arp:crest?[REST(4),note(mid+colour,4),note(mid+fifth,4),REST(4)]:[REST(2),note(mid+colour,4),REST(4)]};
}
function electronicAccompaniment(ch,p,section,i,engine){
  const {midiToStep:note,REST,inRange,scalePcs}=engine;
  const cyber=CYBERPUNK_STYLES.includes(p.style),chase=p.style==='cyberpunk_chase',alien=p.style==='scifi_alien';
  const pedal=cyber?scalePcs(p.key,p.scale)[0]:ch.root;
  const bass=inRange(36+pedal,36,47),root=inRange(48+ch.root,48,59);
  const intervals=ch.intervals||ch.pcs.map(pc=>(pc-ch.root+12)%12);
  // Bass handles the root; multiplex the upper three notes inside one octave on voice 3.
  const voicing=(intervals.length===4?intervals.slice(1):intervals).map(d=>root+d);
  const pad=duration=>({...note(voicing[0],duration),chord:voicing.map(m=>m-voicing[0])});
  const thin=section.orchestration==='thin',crest=section.orchestration==='crest';
  if(section.part==='coda'&&i===section.chords.length-1){
    return {bass:[note(bass,1)],arp:p.frameArp?[pad(1)]:[note(voicing[1],2),note(voicing[2],2)]};
  }
  const arp=p.frameArp&&(cyber||crest)?[REST(4),pad(2),REST(4)]:
    alien?[REST(2),note(voicing[2],4),note(voicing[0],4)]:
      [note(voicing[0],4),REST(4),note(voicing[1],4),note(voicing[2],4)];
  if(chase&&!thin)return {bass:[note(bass,8),note(bass,16),REST(16),note(bass,8),REST(8),note(bass+12,8),note(bass,8),REST(4)],arp};
  return {bass:alien&&i%2?[REST(2),note(bass,2)]:[note(bass,1)],arp};
}
function accompaniment(chords,p,section,engine,followingChord,voicingState) {
  const {midiToStep:note,REST,nearestPc,inRange,stepMidi} = engine, perf=p.performance;
  const bass=[],arp=[];
  const seq=ARP_SEQUENCES[p.arpStyle];
  chords.forEach((ch,i)=>{
    const active = !['intro', 'coda'].includes(section.part) && section.orchestration !== 'thin';
    const named = active && p.arrangementRevision >= AUTHORED_RHYTHM_REVISION ?
      authoredBass(ch,p,section,i,chords[i+1]||followingChord,engine) : null;
    const bassCell = active && EXPRESSION_BASS.includes(p.bassStyle) ? BASS_CELLS[p.bassStyle] : null;
    const bassWithCell = fallback => {
      if (!bassCell) return fallback;
      const root = inRange(36 + ch.root, 36, 47), fifth = (ch.pcs[2] - ch.root + 12) % 12;
      const tones = [root, root, root + fifth, root + 12];
      return bassCell.map(([duration, degree]) => degree === null ? REST(duration) : note(tones[degree], duration));
    };
    if(TECH_STYLES.includes(p.style)){
      const parts=electronicAccompaniment(ch,p,section,i,engine);
      bass.push(named||bassWithCell(parts.bass));arp.push(parts.arp);return;
    }
    if(WESTERN_STYLES.includes(p.style)){
      const parts=westernAccompaniment(ch,p,section,i,engine);
      bass.push(named||bassWithCell(parts.bass));arp.push(parts.arp);return;
    }
    if(EARLY_STYLES.includes(p.style)){
      const parts=earlyAccompaniment(ch,p,section,i,engine,voicingState);
      bass.push(named||bassWithCell(parts.bass));arp.push(parts.arp);return;
    }
    let leadPos=0;
    const leadAnticipations=new Set();
    for(const step of section.lead[i]) {
      const span=units(step.duration);
      if(step.note!=='REST' && leadPos%4!==0 && leadPos%4+span>4)leadAnticipations.add(leadPos);
      leadPos+=span;
    }
    const root=inRange(36+ch.root,36,47),third=(ch.pcs[1]-ch.root+12)%12,fifth=(ch.pcs[2]-ch.root+12)%12;
    const tones=[root,root+third+(p.bassStyle==='broken_tenths'?12:0),root+fifth,root+12];
    const rootMid=inRange(48+ch.root,48,59);
    // Keep the middle voice in a close inversion instead of jumping with every bass root.
    const voicings=ch.pcs.map(pc=>{
      const low=inRange(48+pc,48,59);
      return ch.pcs.map(tone=>low+(tone-pc+12)%12).sort((a,b)=>a-b);
    });
    const previous=voicingState.pitches||[52,56,60];
    const cost=voicing=>voicing.reduce((n,pitch,i)=>n+Math.abs(pitch-(previous[i]??previous.at(-1))),0);
    const voicing=voicings.reduce((best,candidate)=>cost(candidate)<cost(best)?candidate:best);
    voicingState.pitches=voicing;
    const low=voicing[0],pitches=[...voicing,low+12];
    if(section.part==='coda'&&i===chords.length-1){
      bass.push([note(root,1)]);
      arp.push([note(inRange(rootMid+third,55,66),1)]);
      return;
    }
    let bc = EXPRESSION_BASS.includes(p.bassStyle) ? bassCell : BASS_CELLS[p.bassStyle];
    if (!bc && perf.groove!=='straight') bc=CELLS[perf.groove];
    const applyGaps=bar=>{
      let pos=0;
      const onsets=new Set(); let t=0;
      for (const s of section.lead[i]) { if(s.note!=='REST')onsets.add(t); t+=units(s.duration); }
      return bar.map((s,n)=>{
        const interlock=perf.bassVariation==='interlock'&&pos%4!==0&&onsets.has(pos);
        const answering=perf.bassVariation==='answering'&&i%2===1&&n%3===1;
        pos+=units(s.duration);return interlock||answering?REST(s.duration):s;
      });
    };
    const riff=p.style==='dark_metal'&&section.orchestration!=='thin'&&!bassCell;
    const bassBar=riff?(perf.groove==='straight'?CELLS.motor:CELLS[perf.groove]).map(([d,k])=>
      k===null?REST(d):note(tones[k===1?0:k],d)):bc?bc.map(([d,k])=>k===null?REST(d):note(tones[k],d)):
      engine.toBars(engine.buildBass([ch],p.bassStyle,null,engine.scalePcs(p.key,p.scale),chords[i+1]||followingChord))[0];
    bass.push(named||applyGaps(bassBar));
    if (p.texture==='drone') {
      arp.push(section.orchestration==='crest'
        ? [[4,0],[8,1],[8,2],[4,3],[4,2]].map(([d,k])=>note(pitches[k],d))
        : [note(rootMid,2),note(rootMid+(i===chords.length-1?third:fifth),2)]);
      return;
    }
    const answerA=section.part==='A'&&(p.texture==='counterpoint'||p.texture==='arpeggios'&&section.orchestration==='counterpoint');
    const answerB=section.part==='B'&&i%2===1&&(p.texture==='counterpoint'||section.orchestration==='counterpoint');
    if (i>0&&(answerA||answerB)) {
      let at=0;
      const leadOnsets=new Set();
      for(const step of section.lead[i]) {
        if(step.note!=='REST')leadOnsets.add(at);
        at+=units(step.duration);
      }
      const previous=section.lead[i-1].filter(step=>step.note!=='REST');
      const response=[];
      let pos=0;
      const restTo=target=>{
        while(pos<target){const span=lengths.find(size=>size<=target-pos);response.push(REST(16/span));pos+=span;}
      };
      const slots=[leadOnsets.has(4)&&!leadOnsets.has(6)?6:4,
        leadOnsets.has(10)&&!leadOnsets.has(12)?12:10];
      slots.forEach((slot,n)=>{
        restTo(slot);
        const source=previous[n?previous.length-1:0];
        response.push(note(inRange(nearestPc(source?stepMidi(source)-12:pitches[n],ch.pcs),48,69),4));
        pos+=4;
      });
      restTo(16);
      arp.push(response);
      return;
    }
    const thin=section.orchestration==='thin'||p.texture==='sparse'&&section.orchestration!=='crest';
    const pattern=thin?sparseCell(perf.groove):CELLS[perf.groove];
    let pos=0;
    const arpBar=pattern.map(([d,k],n)=>{
      const at=pos;pos+=units(d);
      if(k===null)return REST(d);
      if(leadAnticipations.has(at))return REST(d);
      const drums=!(p.arrangementRevision>=AUTHORED_RHYTHM_REVISION)&&p.percussion!=='none'&&!thin&&!['intro','coda'].includes(section.part)&&
        (p.percussion!=='sparse'||section.part==='B'&&i%2===1);
      if(drums&&(at===4||at===12||p.percussion==='driving'&&i%4===3&&at===15))
        return {note:'C',octave:5,duration:d,wave:'NOISE'};
      if(p.frameArp&&!thin){
        const offsets=pitches.map(pitch=>pitch-low),index=seq[n%seq.length];
        const shape=[index,seq[(n+1)%seq.length],seq[(n+2)%seq.length]].map(k=>offsets[k]);
        return {...note(low,d),chord:shape};
      }
      return note(pitches[seq[n%seq.length]],d);
    });
    arp.push(arpBar);
  });
  return {bass,arp};
}
function themeBody(p,r,opts,engine) {
  const {buildCycle,developContour,REST,scalePcs,octaveUp,ornament,stepMidi}=engine;
  const episodic=p.arrangementRevision>=VERSION&&p.episodes;
  const prog={A:progressionDegrees(p.harmonyA),B:progressionDegrees(p.harmonyB)};
  const main=buildCycle(p,r,prog,{startHigh:p.register==='high',seqStep:p.sequenceStep}),sections=[];
  const add=(name,chords,lead,part)=>sections.push({name,chords,lead,part});
  const append=(cycle,label)=>layout(p).forEach((group,i)=>add(label+(i?' '+(i+1):''),cycle.chords.slice(group.start,group.start+group.cells.length),
    cycle.lead.slice(group.start,group.start+group.cells.length),group.part));
  const cycleLength=main.chords.length, used=()=>sections.reduce((n,s)=>n+s.chords.length,0);
  const introCount=opts.intro===false?0:4,codaCount=opts.coda===false?0:4;
  const target=Math.max(introCount+cycleLength*2+codaCount,Math.round((opts.targetBars||64)/2)*2);
  if(introCount)add('intro',main.chords.slice(0,4),main.lead.slice(0,4).map((b,i)=>i%2?hookFragment(b,REST):b),'intro');
  append(main,episodic&&opts.repriseOnly?'theme return':'A');
  if(!opts.repriseOnly&&(p.leitmotif==='quote'||p.leitmotif==='vary')){
    const quote=engine.loreQuote();add('Mortacia remembrance',quote.chords,quote.lead,'B');
  }
  const reprise=opts.reprise!==false&&!opts.repriseOnly;
  const episodes=episodic&&!opts.repriseOnly
    ? Episodes.appendEpisodes(p,r,sections,target-used()-codaCount-(reprise?cycleLength:0),reprise,{...engine,developCell}) : [];
  let k=0;
  while(!episodic&&used()+cycleLength+codaCount<target){
    if(k>0 && k%5===4 && target-used()-codaCount>=cycleLength*2){append(main,'refrain');k++;continue;}
    const index=k%p.developmentPath.length,op=p.performance.rhythmicDevelopment[k%p.performance.rhythmicDevelopment.length];
    const cell=developCell(p.motifRhythm,developContour(p.motifContour,p.developmentPath[index],p.motifRhythm.length,p.sequenceStep),op);
    const dev={...p,motifRhythm:cell.rhythm,motifContour:cell.contour,motifRests:cell.rests,
      answerContour:developContour(cell.contour,p.answerTransform,p.answerRhythm.length,p.sequenceStep),
      contrastContour:developContour(p.authoredContrastContour||cell.contour,p.contrastTransform,p.contrastRhythm.length,-p.sequenceStep)};
    const cycle=buildCycle(dev,r,prog,{startHigh:k%2?p.register==='high':p.register!=='high',seqStep:p.sequenceStep});
    const remain=target-used()-cycleLength-codaCount;
    if(remain<cycleLength){add('link '+op,cycle.chords.slice(0,remain),cycle.lead.slice(0,remain),'B');break;}
    append(cycle,'development '+p.developmentPath[index]+' / '+op);k++;
  }
  if(!episodic||reprise)append(main,'theme return');
  if(codaCount){
    const ch=main.chords.slice(-4);
    const lastPhrase=main.lead.slice(-4),previous=lastPhrase[2].findLast(s=>s.note!=='REST');
    const floating=SCIFI_STYLES.includes(p.style)||p.style==='cyberpunk_noir';
    const lastNote=lastPhrase[3].findLast(s=>s.note!=='REST');
    const finalPc=floating&&lastNote?stepMidi(lastNote)%12:ch[3].root;
    const landing=engine.inRange(engine.nearestPc(previous?stepMidi(previous):72,[finalPc]),60,82);
    add('coda',ch,lastPhrase.map((b,i)=>i===3?[engine.midiToStep(landing,1)]:hookFragment(b,REST)),'coda');
  }
  const arc=engine.arcs[p.arrangementArc];
  const arcSlot=i=>Math.min(7,Math.floor(i/sections.length*8));
  const crestCenters=episodic?[]:arc.flatMap((value,slot)=>{
    if(value!=='crest')return[];
    const indices=sections.map((section,i)=>({section,i})).filter(({section,i})=>
      arcSlot(i)===slot && section.name!=='A' && !section.name.startsWith('theme return') && !section.name.startsWith('refrain'));
    if(!indices.length)return[];
    const midpoint=(indices[0].i+indices[indices.length-1].i)/2;
    return [indices.reduce((best,item)=>Math.abs(item.i-midpoint)<Math.abs(best.i-midpoint)?item:best).i];
  });
  sections.forEach((s,i)=>{
    if(!s.orchestration){
      const opening=['intro','coda'].includes(s.part), statement=episodic||s.name==='A'||s.name.startsWith('theme return')||s.name.startsWith('refrain');
      if(opening)s.orchestration='thin';
      else if(statement)s.orchestration='full';
      else if(crestCenters.includes(i))s.orchestration='crest';
      else if(crestCenters.some(center=>Math.abs(center-i)===1))s.orchestration='counterpoint';
      else s.orchestration=arc[arcSlot(i)]==='crest'?'full':arc[arcSlot(i)];
    }
    if(s.orchestration==='thin'&&!['intro','coda'].includes(s.part))s.lead=s.lead.map(b=>hookFragment(b,REST));
    if(s.orchestration==='crest')s.lead=s.lead.map((bar,j)=>{
      const lifted=octaveUp(bar);
      const pitches=lifted.map(stepMidi).filter(m=>m!=null);
      return j%2===0&&pitches.length&&Math.max(...pitches)<82?ornament(lifted,engine.melodyPcs(s.plan??p)):lifted;
    });
  });
  if (p.expression) {
    const contrast = sections.find(s => s.part === 'B' && s.orchestration !== 'thin' && s.lead.length >= 2);
    if (contrast) {
      const pickupBar = contrast.lead.length - 2;
      contrast.lead[pickupBar] = melodicPickup(contrast.lead[pickupBar],contrast.plan??p,engine);
    }
    for (const section of sections.filter((s,i) => s.orchestration === 'crest' && s !== contrast &&
      (!episodic || sections[i-1]?.orchestration!=='crest'))) {
      section.lead[0] = melodicPickup(section.lead[0],section.plan??p,engine);
    }
  }
  const bassBars=[],arpBars=[],voicingState={};
  const active=sections.filter(section=>!['intro','coda'].includes(section.part)&&section.orchestration!=='thin');
  const cueSections=new Set([active.find(section=>section.part==='B')||active[0],
    ...active.filter((section,i)=>section.orchestration==='crest'&&(!episodic||active[i-1]?.orchestration!=='crest')),active.at(-1)]);
  const body=new Set(active);
  for(const [i,section] of sections.entries()){
    const next=sections[(i+1)%sections.length].chords[0];
    const partPlan=section.plan??(section.part==='B'&&p.contrastStyle ? {...p,style:p.contrastStyle} : p);
    const acc=accompaniment(section.chords,partPlan,section,engine,next,voicingState);
    if(p.arrangementRevision>=LAYERED_HARMONY_REVISION){
      acc.arp=acc.arp.map((bar,j)=>mixHarmony(bar,section.chords[j],partPlan,section,j,engine));
    }
    if(p.arrangementRevision>=AUTHORED_RHYTHM_REVISION && p.percussion!=='none' && body.has(section)){
      acc.arp=acc.arp.map((bar,j)=>{
        if(p.percussion==='sparse')return withPercussion(bar,cueSections.has(section)&&j===acc.arp.length-1?[12]:[]);
        return withPercussion(bar,p.percussion==='driving'&&j===acc.arp.length-1?[4,12,15]:[4,12]);
      });
    }
    bassBars.push(...acc.bass);arpBars.push(...acc.arp);
  }
  return {sections,leadBars:sections.flatMap(s=>s.lead),bassBars,arpBars,prog,main,episodes,sc:scalePcs(p.key,p.scale)};
}
module.exports={VERSION,LAYERED_HARMONY_REVISION,AUTHORED_RHYTHM_REVISION,GROOVES,EARLY_STYLES,WESTERN_STYLES,SCIFI_STYLES,CYBERPUNK_STYLES,TECH_STYLES,PROFILE_STYLES,
  RHYTHMIC_OPS,EXPRESSION_BASS,FORMS,DEFAULT,layout,phraseHarmony,progressionDegrees,developCell,themeBody};
