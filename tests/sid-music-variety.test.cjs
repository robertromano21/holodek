'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const Theory=require('../retort/sidMusicTheory'),Composition=require('../retort/sidComposition');
const Grammar=require('../retort/sidMusicGrammar'),Diversity=require('../retort/sidMusicDiversity');
const archived=require('./fixtures/sid-leaving-threshold.json');
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
function plan(patch={}){return {...archived,phraseForm:'period',texture:'arpeggios',percussion:'none',frameArp:true,
  motifRhythm:[8,8,4,8,8,4],motifContour:[0,1,4,3,2,1],
  performance:structuredClone(Grammar.DEFAULT),...patch};}
function song(p,revision){return Composition.assertScore(Theory.arrangeSuite(Composition.develop(Composition.validate(p,[],revision),revision),'audition','variety-test'));}
test('every expanded form, groove, tempo and suite fits the player and ten-minute budget',()=>{
  for(const phraseForm of Object.keys(Grammar.FORMS))for(const groove of Grammar.GROOVES){
    const s=song(plan({phraseForm,performance:{...Grammar.DEFAULT,groove}}));
    assert.equal(s.plan.grammarVersion,5);assert.ok(s.plan.seconds>=570&&s.plan.seconds<=630,s.plan.seconds);
    assert.equal(new Set(s.analysis.voiceLengths16ths).size,1);
  }
  for(const bpm of Theory.planPromptSpec().bpm)for(const [suiteForm,roles]of Object.entries(Theory.planPromptSpec().suiteForms)){
    const s=song(plan({bpm,suiteForm,themes:roles.map((role,i)=>({...plan(),role,keyShift:i+2}))}));
    assert.ok(s.plan.seconds>=570&&s.plan.seconds<=630,`${bpm} ${suiteForm} ${s.plan.seconds}`);
  }
});
test('phrase lengths are genuinely different, including three-bar subphrases',()=>{
  const lengths=new Set(),signatures=new Set();
  for(const phraseForm of Object.keys(Grammar.FORMS)){
    const s=song(plan({phraseForm})),t=s.plan.themes[0];signatures.add(hash(s.voices));lengths.add(t.phraseBars.reduce((a,b)=>a+b,0));
    if(phraseForm==='asymmetric')assert.deepEqual(t.phraseBars,[3,3,4]);
  }
  assert.deepEqual([...lengths].sort((a,b)=>a-b),[6,8,10,12,16]);
  assert.equal(signatures.size,Object.keys(Grammar.FORMS).length);
});
test('authored second melodies and bass response choices are executed rather than metadata-only',()=>{
  const a=song(plan({contrastContour:[0,-1,1,3,2,1]})),b=song(plan({contrastContour:[0,1,2,4,3,1]}));
  assert.notDeepEqual(a.voices[0],b.voices[0]);
  const variants=['steady','answering','interlock'].map(bassVariation=>hash(song(plan({performance:{...Grammar.DEFAULT,bassVariation}})).voices[1]));
  assert.equal(new Set(variants).size,3);
});
test('frame arpeggios execute every selected style instead of collapsing to root-position eighths',()=>{
  for(const frameArp of [true,false]){
    const signatures=Theory.planPromptSpec().arpStyles.map(arpStyle=>hash(song(plan({arpStyle,frameArp})).voices[2]));
    assert.equal(new Set(signatures).size,signatures.length);
  }
});
test('grooves, harmonic turnover and every bass cell produce distinct scores',()=>{
  assert.equal(new Set(Grammar.GROOVES.map(groove=>hash(song(plan({performance:{...Grammar.DEFAULT,groove}})).voices))).size,Grammar.GROOVES.length);
  const styles=Theory.planPromptSpec().bassStyles;
  assert.equal(new Set(styles.map(bassStyle=>hash(song(plan({bassStyle})).voices[1]))).size,styles.length);
  const a=song(plan()),b=song(plan({performance:{...Grammar.DEFAULT,harmonicRhythm:'two_bars'}}));assert.notDeepEqual(a.voices,b.voices);
});
const pitchNames=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const midi=step=>12*(step.octave+1)+pitchNames.indexOf(step.note);
const voiceBar=(score,voice,bar)=>{
  const {order,patterns}=score.voices[voice];
  return order.map(i=>patterns[i]).filter(pattern=>pattern.some(step=>!step.cmd))[bar];
};
test('a metal contrast and descending figure share a processional drone with its pedal and sparse drums',()=>{
  const temple=plan({phraseForm:'processional',texture:'drone',arpStyle:'descending',bassStyle:'pedal',
    contrastStyle:'dark_metal',percussion:'sparse',leitmotif:'none',arrangementArc:'gradual_reveal'});
  const arrange=patch=>song({...temple,...patch},Grammar.LAYERED_HARMONY_REVISION);
  const score=arrange(),noMetal=arrange({contrastStyle:temple.style}),ascending=arrange({arpStyle:'up'});
  for(const other of [noMetal,ascending]){
    assert.deepEqual(other.voices.slice(0,2),score.voices.slice(0,2));
    assert.deepEqual(voiceBar(other,2,0),voiceBar(score,2,0));
    assert.equal(other.plan.themes[0].percussionHits,score.plan.themes[0].percussionHits);
  }
  const theme=score.plan.themes[0];
  const contrast=theme.sections.findIndex((name,i)=>
    (name.endsWith(' 2')||name.startsWith('link '))&&theme.orchestration[i]!=='thin');
  const start=theme.sectionBars.slice(0,contrast).reduce((sum,bars)=>sum+bars,0);
  const last=start+theme.sectionBars[contrast]-1;
  const events=voiceBar(score,2,last).filter(step=>!step.cmd);
  const otherEvents=voiceBar(ascending,2,last).filter(step=>!step.cmd);
  assert.equal(events[0].duration,2,'the pedal occupies the first half of the harmony bar');
  const figure=events.slice(1,5), pitches=figure.map(midi);
  assert.ok(figure.every(step=>step.duration===16));
  assert.ok(pitches.every((pitch,i)=>!i||pitch<pitches[i-1]),'the four audible pitches descend');
  assert.deepEqual(otherEvents.slice(1,5).map(midi),pitches.toReversed());
  assert.equal(events[5].wave,'NOISE','the sparse drum still has its own beat');
  assert.equal(midi(events.at(-1))-midi(events.at(-2)),7,'the metal answer hits a root and fifth');
  assert.notDeepEqual(events.slice(5),voiceBar(noMetal,2,last).slice(5));
});
test('every contrast style has a distinct harmony part and genre profiles play the selected arpeggio',()=>{
  const styles=Composition.styleGuide().styles;
  const room=plan({texture:'drone',leitmotif:'none',arpStyle:'descending'});
  const arrange=patch=>song({...room,...patch},Grammar.LAYERED_HARMONY_REVISION);
  assert.equal(new Set(styles.map(contrastStyle=>hash(arrange({contrastStyle}).voices[2]))).size,styles.length);
  for(const contrastStyle of [Grammar.EARLY_STYLES[0],Grammar.WESTERN_STYLES[0],Grammar.TECH_STYLES[0]]){
    const arps=Theory.planPromptSpec().arpStyles;
    const figures=arps.map(arpStyle=>{
      const score=arrange({contrastStyle,arpStyle}), theme=score.plan.themes[0];
      const contrast=theme.sections.indexOf('theme return 2');
      const end=theme.sectionBars.slice(0,contrast+1).reduce((sum,bars)=>sum+bars,0);
      return hash(voiceBar(score,2,end-1).slice(1,5));
    });
    assert.equal(new Set(figures).size,arps.length,contrastStyle);
  }
});
test('medieval, Renaissance and metal profiles change the performed parts without injecting noise',()=>{
  const parts=Object.fromEntries([...Grammar.EARLY_STYLES,'dark_metal'].map(style=>[style,song(plan({style,key:'A',picardy:false,
    leitmotif:'none',performance:{...Grammar.DEFAULT,bassVariation:'steady'}}))]));
  const medieval=parts.medieval_organum,renaissance=parts.renaissance_polyphony,metal=parts.dark_metal;
  for(const [style,s] of Object.entries(parts)){
    assert.equal(s.plan.style,style);
    assert.equal(s.plan.grammarVersion,6);
    assert.ok(Theory.expandVoice(s.voices[2]).every(step=>step.wave!=='NOISE'));
  }
  assert.equal(voiceBar(medieval,2,medieval.plan.bars-1)[0].note,'E');
  assert.equal(voiceBar(renaissance,2,renaissance.plan.bars-1)[0].note,'C');
  assert.equal(voiceBar(renaissance,2,4)[0].note,'REST');
  assert.equal(voiceBar(renaissance,2,4).filter(step=>step.note!=='REST').length,3);
  assert.equal(voiceBar(medieval,1,4)[0].duration,1);
  assert.ok(voiceBar(metal,1,4).every(step=>step.duration===16));
  assert.equal(new Set(Object.values(parts).map(s=>hash(s.voices))).size,3);
});

test('western vistas play their suspended and borrowed colours and land on an open fifth',()=>{
  const s=song(plan({style:'western_vista',key:'C',scale:'mixolydian',progression:'western_mediant',contrastProgression:'western_horizon',leitmotif:'none'}));
  const theme=s.plan.themes[0];
  assert.deepEqual(theme.harmonicPhrases,[['C','D#','F','C'],['Csus2','A#','F','C']]);
  const pitched=bar=>bar.filter(step=>step.note!=='REST').map(step=>step.note);
  assert.ok(pitched(voiceBar(s,2,5)).includes('G'),'A borrowed Eb chord must voice its major third.');
  assert.ok(pitched(voiceBar(s,2,8)).includes('D'),'The suspended second must actually be played.');
  assert.deepEqual(pitched(voiceBar(s,2,s.plan.bars-1)),['G']);
});
test('campfire melodies stay pentatonic through development while a western duel falls by a semitone',()=>{
  const common={key:'C',leitmotif:'none'};
  const camp=song(plan({...common,style:'western_campfire',scale:'major',progression:'western_mediant',contrastProgression:'major_fifths'}));
  assert.deepEqual(new Set(Theory.expandVoice(camp.voices[0]).filter(step=>step.note&&step.note!=='REST').map(step=>step.note)),new Set(['C','D','E','G','A']));
  const duel=song(plan({...common,style:'western_duel',scale:'minor',progression:'western_border',contrastProgression:'western_border'}));
  const before=voiceBar(duel,0,10).findLast(step=>step.note!=='REST'),arrival=voiceBar(duel,0,11).find(step=>step.note!=='REST');
  assert.equal(before.note,'C#');assert.equal(arrival.note,'C');assert.equal(midi(arrival)-midi(before),-1);
  assert.deepEqual(duel.plan.themes[0].codaHarmony.slice(-2),['C#','Cm']);
});
test('sci-fi collections stay whole-tone or octatonic and keep chromatic mediants at the end',()=>{
  const common={key:'C',leitmotif:'none'};
  for(const [progression,scale,expected] of [
    ['scifi_whole_tone','major',['C','D','E','F#','G#','A#']],
    ['scifi_octatonic','minor',['C','C#','D#','E','F#','G','A','A#']]
  ]){
    const score=song(plan({...common,style:'scifi_alien',scale,progression,contrastProgression:progression}));
    const pitches=new Set(Theory.expandVoice(score.voices[0]).filter(step=>step.note&&step.note!=='REST').map(step=>step.note));
    assert.ok(pitches.size>=5);
    assert.ok([...pitches].every(pc=>expected.includes(pc)));
  }
  const distant=song(plan({...common,style:'scifi_alien',scale:'minor',progression:'scifi_chromatic',contrastProgression:'scifi_chromatic'}));
  assert.equal(distant.plan.themes[0].codaHarmony.at(-1),'Em');
  assert.equal(voiceBar(distant,0,distant.plan.bars-1)[0].note,'G');
});
test('cyberpunk uses a bass pedal under audible extensions; chase leaves room for syncopation',()=>{
  const common={key:'C',scale:'minor',leitmotif:'none'};
  const noir=song(plan({...common,style:'cyberpunk_noir',progression:'cyberpunk_noir',contrastProgression:'cyberpunk_noir'}));
  const theme=noir.plan.themes[0];
  assert.deepEqual(theme.harmonicPhrases[0],['Cm(add9)','G#maj7','Fm7','G7sus4']);
  const colour=voiceBar(noir,2,4).find(step=>step.chord);
  assert.equal(colour.note,'D#');
  assert.deepEqual(colour.chord,[0,4,11],'The frame cycle must include the ninth without exceeding the player range.');
  assert.ok(Theory.expandVoice(noir.voices[1]).every(step=>!step.note||['C','REST'].includes(step.note)));
  const chase=song(plan({...common,style:'cyberpunk_chase',progression:'cyberpunk_chase',contrastProgression:'cyberpunk_chase'}));
  assert.deepEqual(chase.plan.themes[0].harmonicPhrases[0],['Cm','C#','Cm','A#m']);
  assert.ok(voiceBar(chase,1,4).some(step=>step.duration===16&&step.note==='C'));
  assert.ok([noir,chase].every(s=>Theory.expandVoice(s.voices[2]).every(step=>step.wave!=='NOISE')));
});
test('Phrygian organum falls a semitone into the final and leaves room for the next phrase',()=>{
  const s=song(plan({style:'medieval_organum',key:'E',scale:'phrygian',progression:'phrygian_vamp',
    contrastProgression:'phrygian_march',picardy:false}));
  const theme=s.plan.themes[0],end=theme.sectionBars.slice(0,3).reduce((n,b)=>n+b,0)-1;
  assert.deepEqual(theme.harmonicPhrases.at(-1).slice(-2),['F','Em']);
  const before=voiceBar(s,0,end-1).findLast(step=>step.note!=='REST'),arrival=voiceBar(s,0,end);
  assert.equal(midi(arrival[0])-midi(before),-1);
  assert.deepEqual(arrival.at(-1),{note:'REST',octave:0,duration:4});
});
test('the penned deceptive answer plays V to vi, then the contrast and coda resolve ii-V-I',()=>{
  const s=song(plan({key:'C',scale:'major',progression:'major_deceptive',contrastProgression:'major_fifths'}));
  const room=s.plan.themes[0],first=room.sectionBars[0];
  assert.deepEqual(room.harmonicPhrases,[['C','F','G','Am'],['Am','Dm','G','C']]);
  assert.deepEqual(room.codaHarmony,['Am','Dm','G','C']);
  assert.deepEqual(Array.from({length:8},(_,i)=>voiceBar(s,1,first+i)[0].note),['C','F','G','A','A','D','G','C']);
  for(const [before,after] of [[first+2,first+3],[first+6,first+7]]){
    const approach=voiceBar(s,0,before).findLast(step=>step.note!=='REST');
    const resolution=voiceBar(s,0,after).find(step=>step.note!=='REST');
    assert.equal(approach.note,'B'); assert.equal(resolution.note,'C');
    assert.equal(midi(resolution)-midi(approach),1);
  }
});
test('slow openings and three-bar phrases retain their closing pair, including modal and plagal alternatives',()=>{
  assert.deepEqual(Grammar.phraseHarmony([0,5,3,0],4,'major','two_bars',true),[0,0,3,0]);
  assert.deepEqual(Grammar.phraseHarmony([0,5,3,0],3,'major','two_bars',true),[0,3,0]);
  assert.deepEqual(Grammar.phraseHarmony([6,5,1,0],3,'phrygian','two_bars',true),[6,1,0]);
  const dorian=song(plan({key:'D',scale:'dorian',progression:'dorian_vamp',contrastProgression:'dorian_vamp',phraseForm:'rounded_binary'}));
  assert.deepEqual(dorian.plan.themes[0].codaHarmony.slice(-2),['G','Dm']);
});
test('the diminished fifth and raised dominant are played by the SID voices, not just listed in the plan',()=>{
  for(const frameArp of [false,true]){
    const s=song(plan({key:'C',scale:'minor',progression:'minor_fifths',contrastProgression:'minor_fifths',
      bassStyle:'walking',frameArp,picardy:true}));
    const theme=s.plan.themes[0],first=theme.sectionBars[0];
    assert.deepEqual(theme.harmonicPhrases[0],['Cm','Ddim','G','Cm']);
    assert.deepEqual(theme.codaHarmony.slice(-2),['G','C']);
    const tones=bar=>new Set(bar.filter(step=>step.note!=='REST').flatMap(step=>(step.chord||[0]).map(n=>pitchNames[(midi(step)+n)%12])));
    assert.ok(tones(voiceBar(s,1,first+1)).has('G#'));
    assert.deepEqual(tones(voiceBar(s,2,first+1)),new Set(['D','F','G#']));
    assert.deepEqual(tones(voiceBar(s,2,first+2)),new Set(['G','B','D']));
    assert.equal(voiceBar(s,2,s.plan.bars-1)[0].note,'E');
  }
});
test('restrained arrangements retain their groove without percussion',()=>{
  const sparseGrooves=Grammar.GROOVES.map(groove=>song(plan({texture:'sparse',percussion:'none',
    performance:{...Grammar.DEFAULT,groove}})));
  const signatures=sparseGrooves.map(s=>hash(s.voices[2]));
  assert.equal(new Set(signatures).size,Grammar.GROOVES.length);
  const s=sparseGrooves[0],theme=s.plan.themes[0],voice=s.voices[2];
  const first=1+theme.sectionBars.slice(0,theme.sections.indexOf('A')).reduce((sum,n)=>sum+n,0);
  const intro=Array.from({length:theme.sectionBars[0]},(_,i)=>voice.patterns[voice.order[1+i]]);
  const statement=Array.from({length:theme.sectionBars[theme.sections.indexOf('A')]},(_,i)=>voice.patterns[voice.order[first+i]]);
  assert.ok(intro.every(bar=>bar.every(step=>step.wave!=='NOISE')));
  assert.ok(statement.every(bar=>bar.every(step=>step.wave!=='NOISE')));
  for(const bar of statement){
    assert.equal(bar.reduce((sum,step)=>sum+16/step.duration,0),16);
  }
  const counter=song(plan({texture:'counterpoint',percussion:'backbeat'}));
  const counterTheme=counter.plan.themes[0];
  const counterAt=1+counterTheme.sectionBars.slice(0,counterTheme.sections.indexOf('A')).reduce((sum,n)=>sum+n,0)+1;
  assert.ok(counter.voices[2].patterns[counter.voices[2].order[counterAt]].every(step=>step.wave!=='NOISE'),
    'An imitative response should not be interrupted by a drum hit.');
});
test('expanded songs introduce the hook, intensify the crest, and restore the original theme',()=>{
  const s=song(plan()),theme=s.plan.themes[0],lead=s.voices[0];
  const barsAt=index=>{
    const start=1+theme.sectionBars.slice(0,index).reduce((sum,n)=>sum+n,0);
    return Array.from({length:theme.sectionBars[index]},(_,offset)=>lead.patterns[lead.order[start+offset]]);
  };
  const pitched=bar=>bar.filter(step=>step.note!=='REST');
  assert.ok(barsAt(0).every(bar=>pitched(bar).length>0),'The intro must not start with empty lead bars.');
  const crest=theme.orchestration.findIndex(value=>value==='crest');
  assert.ok(crest>0,'The arrangement must reach a crest.');
  assert.ok(barsAt(crest).some(bar=>pitched(bar).some(step=>step.duration===16)),
    'The crest should gain rhythmic activity, not just a higher register.');
  const original=theme.sections.indexOf('A'),returnIndex=theme.sections.indexOf('theme return');
  assert.ok(original>=0&&returnIndex>original);
  assert.equal(theme.orchestration[returnIndex],'full');
  assert.deepEqual(barsAt(returnIndex),barsAt(original));
});
test('long forms restate the original hook between developments and reserve brief crests',()=>{
  const s=song(plan({arrangementArc:'long_journey'})),theme=s.plan.themes[0],lead=s.voices[0];
  const start=index=>1+theme.sectionBars.slice(0,index).reduce((sum,n)=>sum+n,0);
  const barsAt=index=>Array.from({length:theme.sectionBars[index]},(_,offset)=>lead.patterns[lead.order[start(index)+offset]]);
  const original=theme.sections.indexOf('A');
  const refrains=theme.sections.map((name,i)=>name==='refrain'?i:-1).filter(i=>i>=0);
  assert.ok(refrains.length>=3,'The original hook must return during a long development.');
  for(const index of refrains)assert.deepEqual(barsAt(index),barsAt(original));
  const returns=[original,...refrains,theme.sections.indexOf('theme return')].map(start);
  assert.ok(returns.every((at,i)=>!i||at-returns[i-1]<=50),'The hook must not disappear for an extended passage.');
  const crests=theme.orchestration.map((kind,i)=>kind==='crest'?i:-1).filter(i=>i>=0);
  assert.equal(crests.length,2,'A long journey should have two distinct high points.');
  assert.ok(crests[1]-crests[0]>3);
  assert.ok(crests.every(i=>theme.sectionBars[i]<=4),'A high point should last a phrase, not a plateau.');
});
test('phrase cadences hold their destination while the lead leaves room for a syncopated entrance',()=>{
  const s=song(plan()),theme=s.plan.themes[0],lead=s.voices[0];
  const original=theme.sections.indexOf('A');
  const first=1+theme.sectionBars.slice(0,original).reduce((sum,n)=>sum+n,0);
  const cadence=lead.patterns[lead.order[first+theme.sectionBars[original]-1]];
  let at=0,held=false;
  for(const step of cadence){if(at===8&&step.note!=='REST'&&step.duration===2)held=true;at+=16/step.duration;}
  assert.equal(at,16);assert.ok(held,'The end of a phrase should settle into a two-beat note.');
});
test('a syncopated statement keeps its anticipation and sparse phrases retain their landing',()=>{
  const Choices=require('../retort/sidCompositionChoices');
  const rhythm=Choices.rhythmChoices('audition').find(value=>value.split(',').length===6&&Choices.rhythmProfile(value).anticipations);
  const s=song(plan({motifRhythm:rhythm.split(',').map(Number),motifContour:[0,1,3,4,2,1]}));
  const theme=s.plan.themes[0],lead=s.voices[0];
  const barAt=(section,bar)=>{
    const start=1+theme.sectionBars.slice(0,section).reduce((n,k)=>n+k,0);
    return lead.patterns[lead.order[start+bar]];
  };
  const original=theme.sections.indexOf('A'),statement=barAt(original,0);
  let position=0,anticipations=0;
  for(const step of statement){const length=16/step.duration;
    if(step.note!=='REST'&&position%4!==0&&position%4+length>4)anticipations++;
    position+=length;
  }
  assert.ok(anticipations>0,'The lead must actually play the authored anticipation.');
  const pitched=bar=>bar.filter(step=>step.note!=='REST');
  assert.equal(pitched(barAt(0,1)).length,3);
  assert.deepEqual(pitched(barAt(0,1)).at(-1),pitched(barAt(original,1)).at(-1),
    'A reduced statement still needs its melodic landing.');
});
test('arpeggios leave the lead anticipation exposed instead of doubling its accent',()=>{
  const Choices=require('../retort/sidCompositionChoices');
  const rhythm=Choices.rhythmChoices('audition').find(value=>Choices.rhythmProfile(value).anticipations);
  const s=song(plan({motifRhythm:rhythm.split(',').map(Number),motifContour:[0,1,3,4,2,1,0,1].slice(0,rhythm.split(',').length),
    performance:{...Grammar.DEFAULT,groove:'motor'}}));
  const theme=s.plan.themes[0],index=1+theme.sectionBars.slice(0,theme.sections.indexOf('A')).reduce((n,k)=>n+k,0);
  const onsets=voice=>{let at=0;return voice.patterns[voice.order[index]].flatMap(step=>{
    const now=at;at+=16/step.duration;return step.note==='REST'?[]:[{at,now,length:16/step.duration}];
  });};
  const anticipations=onsets(s.voices[0]).filter(({now,length})=>now%4!==0&&now%4+length>4).map(({now})=>now);
  const arp=new Set(onsets(s.voices[2]).map(({now})=>now));
  assert.ok(anticipations.length>0);
  assert.ok(anticipations.every(at=>!arp.has(at)),'The backing voice should leave those crossings to the melody.');
});
test('counterpoint answers after the lead rather than doubling its downbeat',()=>{
  const s=song(plan({texture:'counterpoint'})),theme=s.plan.themes[0];
  const section=theme.sections.indexOf('A');
  const index=1+theme.sectionBars.slice(0,section).reduce((n,k)=>n+k,0)+1;
  const lead=s.voices[0].patterns[s.voices[0].order[index]];
  const counter=s.voices[2].patterns[s.voices[2].order[index]];
  const firstOnset=bar=>{let at=0;for(const step of bar){if(step.note!=='REST')return at;at+=16/step.duration;}return null;};
  assert.equal(firstOnset(lead),0);
  assert.ok([4,6].includes(firstOnset(counter)));
  assert.equal(counter.reduce((n,step)=>n+16/step.duration,0),16);
  const onsets=bar=>{let at=0;return bar.flatMap(step=>{const now=at;at+=16/step.duration;return step.note==='REST'?[]:[now];});};
  const leadOnsets=new Set(onsets(lead));
  const answers=onsets(counter);
  assert.equal(answers.length,2);
  assert.ok([10,12].includes(answers[1]));
  for(const onset of answers)assert.ok(!leadOnsets.has(onset)||
    (onset===4&&leadOnsets.has(6))||(onset===6&&leadOnsets.has(4))||
    (onset===10&&leadOnsets.has(12))||(onset===12&&leadOnsets.has(10)));
});
test('contrast counterpoint answers and the coda resolves on the home chord',()=>{
  const s=song(plan({texture:'counterpoint'})),theme=s.plan.themes[0];
  const start=index=>1+theme.sectionBars.slice(0,index).reduce((sum,n)=>sum+n,0);
  const contrast=theme.sections.indexOf('A 2');
  assert.ok(contrast>0);
  const response=s.voices[2].patterns[s.voices[2].order[start(contrast)+1]];
  let at=0;
  const onsets=response.flatMap(step=>{const now=at;at+=16/step.duration;return step.note==='REST'?[]:[now];});
  assert.ok([4,6].includes(onsets[0]));
  assert.ok([10,12].includes(onsets[1]));
  const ending=theme.sections.indexOf('coda');
  assert.ok(ending>contrast);
  const last=start(ending)+theme.sectionBars[ending]-1;
  const final=s.voices.map(voice=>voice.patterns[voice.order[last]]);
  assert.ok(final.every(bar=>bar.length===1&&bar[0].duration===1));
  assert.equal(final[0][0].note,s.key);
  assert.equal(final[1][0].note,s.key);
  assert.notEqual(final[2][0].note,s.key,'The third voice completes the harmony rather than tripling the root.');
});
test('rhythm operators conserve a bar, retain contour order, and do not invent unsupported thirty-seconds',()=>{
  const rhythm=[8,8,4,8,8,4],contour=[0,1,4,3,2,1],signatures=new Set();
  for(const operation of Grammar.RHYTHMIC_OPS){
    const c=Grammar.developCell(rhythm,contour,operation);signatures.add(hash(c));
    assert.equal(c.rhythm.reduce((u,d)=>u+16/d,0),16);assert.equal(c.rhythm.length,c.contour.length);
    assert.ok(c.rhythm.every(d=>[1,2,4,8,16].includes(d)));
  }
  assert.equal(signatures.size,Grammar.RHYTHMIC_OPS.length);
  assert.deepEqual(Grammar.developCell(rhythm,contour,'augment_fragment').rhythm,[4,4,2]);
  assert.ok(Grammar.developCell(rhythm,contour,'fragment_rest').rests.at(-1));
  assert.throws(()=>song(plan({motifRhythm:[8,16,16,8,8,4,4],motifContour:[0,1,2,4,3,2,1],
    performance:{...Grammar.DEFAULT,rhythmicDevelopment:['rotate','diminish_repeat']}})),/sixteenths/);
});
test('room instrument shortlists are deterministic, exclude the last palette and include the full library over seeds',()=>{
  const spec=Theory.planPromptSpec(),seen={leadPatch:new Set(),bassPatch:new Set(),arpPatch:new Set()};
  for(let i=0;i<80;i++){
    const a=Diversity.brief('room'+i,spec,[{song:{composition:{acceptedPlan:archived}}}]);
    assert.deepEqual(a,Diversity.brief('room'+i,spec,[{song:{composition:{acceptedPlan:archived}}}]));
    for(const [field,choices]of Object.entries(a.allowed)){assert.equal(choices.length,3);assert.ok(!choices.includes(archived[field]));choices.forEach(p=>seen[field].add(p));}
    a.startingRhythms.forEach(r=>assert.equal(r.reduce((n,d)=>n+16/d,0),16));
  }
  for(const [field,all]of Object.entries({leadPatch:spec.leadPatches,bassPatch:spec.bassPatches,arpPatch:spec.arpPatches}))
    assert.equal(seen[field].size,all.length-1);
});
test('near-repeated timbre, recipe and melody are reported, not silently replaced',()=>{
  const p=plan(),old={song:{composition:{acceptedPlan:p}}};
  assert.throws(()=>Diversity.check({...p,motifContour:[0,1,3,3,2,1]},[old]),/lead\/bass/);
  assert.throws(()=>Diversity.check({...p,leadPatch:'nasal_pulse'},[old]),/recipe/);
  assert.throws(()=>Diversity.check({...p,leadPatch:'nasal_pulse',phraseForm:'rondo',bassStyle:'march'},[old]),/melody/);
  assert.doesNotThrow(()=>Diversity.check({...p,leadPatch:'nasal_pulse',phraseForm:'rondo',bassStyle:'march',motifRhythm:[4,8,8,4,4],motifContour:[0,-1,0,3,2]},[old]));
});
test('archived v3 notes and timbres remain byte-identical',()=>{
  const original=execFileSync('git',['show','HEAD:retort/sidMusicTheory.js'],{encoding:'utf8',maxBuffer:1024*1024});
  const sandbox={module:{exports:{}},console,require:id=>require(path.resolve('retort',id))};vm.runInNewContext(original,sandbox);
  const p=Composition.develop(archived),old=sandbox.module.exports.arrangeSuite(p,'temple','archive');
  assert.equal(JSON.stringify(Theory.arrangeSuite(p,'temple','archive').voices),JSON.stringify(old.voices));
});
module.exports={plan,song};
