'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const Theory = require('../retort/sidMusicTheory');
const Composition = require('../retort/sidComposition');
const Composer = require('../retort/roomMusicComposer');
const { waveStats, assemblyStats } = require('../tools/analyze-room-music.cjs');
const spec = Theory.planPromptSpec();

test('all rooms can borrow every musical style and only local CotG scores can use its motif', () => {
  const context=db=>Composer.contextFor({getRoomNameDatabase:()=>JSON.stringify(db)},'0,1,0',[]);
  const cotg=context({});
  assert.equal(cotg.campaign,'cotg');
  assert.ok(Composition.styleGuide(cotg).motif.includes('quote'));
  const palette=Composition.styleGuide(cotg);
  for(const style of ['western_campfire','scifi_orbit','cyberpunk_chase'])assert.ok(palette.styles.includes(style));
  assert.deepEqual(palette.genres,['western','sci-fi','cyberpunk']);
  assert.ok(Composition.suiteChoices(cotg).includes('pilgrimage'));
  const world=genre=>({setting:{kind:'homebrew',seed:'test',genres:[genre]}});
  for(const genre of ['fantasy','dark-fantasy']){
    const fantasy=context({'0,0,0':world(genre)});
    assert.equal(fantasy.genre,genre);
    for(const style of ['medieval_organum','renaissance_polyphony','dark_metal'])
      assert.ok(Composition.styleGuide(fantasy).styles.includes(style));
    assert.deepEqual(Composition.styleGuide(fantasy).motif,['none']);
  }
  const alien=context({'0,1,0':{planarRealm:{genre:'sci-fi'}}});
  for(const other of [alien,context({'0,0,0':world('western')})]){
    const guide=Composition.styleGuide(other);
    assert.deepEqual(guide.styles,palette.styles);
    assert.deepEqual(guide.motif,['none']);
    assert.doesNotMatch(guide.text,/Mortacia|Tartarus/);
    assert.ok(!Composition.suiteChoices(other).includes('pilgrimage'));
  }
});

test('music retries report the observed harmony, bar math and drumless transient errors together', () => {
  const p = plan({ contrastProgression: 'plagal_hymn', contrastRhythm: [4,8,8,4,4,4],
    extensions: { profile: 'reed_resonance', motion: 'breath', depth: .15, transients: 'soft' } });
  const before = JSON.stringify(p);
  assert.throws(() => Composition.validate(p), error => {
    assert.match(error.message, /contrastProgression.*dorian_vamp/);
    assert.match(error.message, /contrastRhythm.*totals 20/);
    assert.match(error.message, /transients must be off/);
    assert.ok(error.message.length < 1600); return true;
  });
  assert.equal(JSON.stringify(p), before);
});

test('new composition choices cannot express an incompatible harmony or an overfull rhythm', () => {
  const Choices = require('../retort/sidCompositionChoices');
  for (const value of Choices.harmonyChoices('temple')) {
    const [scale, a, b] = value.split('/');
    assert.ok(Theory.PROGRESSIONS[a].modes.includes(scale)); assert.ok(Theory.PROGRESSIONS[b].modes.includes(scale));
  }
  for (const value of Choices.orchestration(true)) {
    const [texture, percussion, frame, transients] = value.split('/');
    if (percussion === 'none') assert.equal(transients, 'off');
    else { assert.equal(frame, 'framed'); assert.ok(!['drone','sparse'].includes(texture)); }
  }
  for (const seed of ['temple', 'wasteland', 'alien']) {
    const contract = Choices.create(Composition.parameters, seed);
    assert.deepEqual(contract.bars, Choices.rhythmChoices(seed));
    assert.deepEqual([...new Set(contract.bars.map(r => r.split(',').length))], [5,6,7,8,9]);
    for (const bar of contract.bars) assert.equal(bar.split(',').reduce((n, d) => n + 16 / Number(d), 0), 16);
    assert.ok(!contract.parameters.scale); assert.ok(!contract.parameters.extensions.transients);
    assert.equal(contract.parameters.themes[0].type.harmony.type, String);
    const offered=contract.parameters.harmony.enum.map(value=>value.split('/'));
    for(const [path,{modes}] of Object.entries(Choices.progressionsFor())) for(const mode of modes){
      assert.ok(offered.some(([scale,a])=>scale===mode&&a===path));
      assert.ok(offered.some(([scale,,b])=>scale===mode&&b===path));
    }
    assert.equal(contract.parameters.themes[0].type.motifRhythm.type, String);
    let enumValues=0;
    const count=value=>{if(!value||typeof value!=='object')return;if(Array.isArray(value.enum))enumValues+=value.enum.length;for(const v of Object.values(value))count(v);};
    count(contract.parameters); assert.ok(enumValues <= 1000, 'Keep the complete schema within the structured-output enum budget.');
  }
  assert.notDeepEqual(Choices.rhythmChoices('temple'), Choices.rhythmChoices('wasteland'));
});

test('every genre offers all harmonic routes in both roles within the enum budget',()=>{
  const Choices=require('../retort/sidCompositionChoices');
  for(const [genre,style] of [['western','western_vista'],['sci-fi','scifi_orbit'],['cyberpunk','cyberpunk_noir'],[undefined,'scifi_alien']]){
    const guide=Composition.styleGuide({genre}),schema=Choices.create(Composition.parameters,'genre-coverage',guide.genres).parameters;
    assert.ok(guide.styles.includes(style));
    assert.ok(guide.styles.includes('medieval_organum'));
    const paths=Object.entries(Choices.progressionsFor(guide.genres));
    const declared=schema.harmony.enum.map(key=>key.split('/'));
    for(const [mode,a,b] of declared)for(const path of [a,b]){
      const info=Theory.PROGRESSIONS[path];
      assert.ok(info.modes.includes(mode));
    }
    for(const [path,{modes}] of paths)for(const mode of modes){
      assert.ok(declared.some(([scale,a])=>scale===mode&&a===path));
      assert.ok(declared.some(([scale,,b])=>scale===mode&&b===path));
    }
    const count=value=>value&&typeof value==='object'?(value.enum?.length||0)+Object.values(value).reduce((n,v)=>n+count(v),0):0;
    assert.ok(count(schema)<=1000,genre);
  }
});

test('statement cells contain a sustained anticipation while answers retain straight options', () => {
  const Choices = require('../retort/sidCompositionChoices');
  const bars = Choices.rhythmChoices('rhythm-regression');
  const contract = Choices.create(Composition.parameters, 'rhythm-regression');
  const anticipates = bar => Choices.rhythmProfile(bar).anticipations > 0;
  assert.ok(contract.parameters.motifRhythm.enum.every(anticipates));
  assert.ok(contract.parameters.themes[0].type.motifRhythm.enum.every(anticipates));
  for (const count of [5, 6, 7, 8, 9]) {
    const group = bars.filter(bar => bar.split(',').length === count);
    assert.ok(group.filter(anticipates).length >= 6, `Need varied anticipations with ${count} notes.`);
    assert.ok(group.some(bar => !anticipates(bar)), `Keep a straight answer with ${count} notes.`);
  }
});

test('decoding enum choices preserves the authored notes, rejects invented tokens and leaves archives unchanged', () => {
  const contract = require('../retort/sidCompositionChoices').create(Composition.parameters, 'test');
  const p = plan(), before = JSON.stringify(p);
  assert.deepEqual(contract.decode(p), p); assert.equal(JSON.stringify(p), before);
  const bar = contract.bars.find(v => v.split(',').length === 6);
  const wire = { ...p, harmony: 'dorian/dorian_rise/dorian_vamp', orchestration: 'counterpoint/none/framed/off',
    motifRhythm: bar, answerRhythm: bar, contrastRhythm: bar,
    extensions: { profile: 'reed_resonance', motion: 'breath', depth: .15 } };
  for (const field of ['scale','progression','contrastProgression','texture','percussion','frameArp']) delete wire[field];
  const decoded = contract.decode(wire);
  assert.equal(decoded.scale, 'dorian'); assert.equal(decoded.extensions.transients, 'off');
  assert.deepEqual(decoded.motifRhythm, bar.split(',').map(Number)); assert.deepEqual(decoded.motifContour, p.motifContour);
  assert.equal(wire.motifRhythm, bar);
  assert.throws(() => contract.decode({ ...wire, harmony: 'dorian/dorian_rise/plagal_hymn' }), /harmony/);
  assert.throws(() => contract.decode({ ...wire, contrastRhythm: '4,8,8,4,4,4' }), /contrastRhythm/);
  assert.throws(() => contract.decode({ ...wire, orchestration: 'counterpoint/none/framed/soft' }), /orchestration/);
});
test('portal and planar locations retain their own setting and require a multi-movement SID suite', () => {
  const state = { getRoomNameDatabase: () => JSON.stringify({ '701,800,920': { name: 'The Violet Interval',
    classification: { indoor: false, biome: 'wasteland' }, planarRealm: { name: 'Auralith', nature: 'A silent crystalline orchard.',
      population: 'Independent crystal keepers.', factions: [{ name: 'The Facet Assembly', relation: 'unaware' }], gods: [] },
    exits: { portal: { kind: 'portal', targetCoordinates: '0,0,1' } } } }) };
  const context = Composer.contextFor(state, '701,800,920', []);
  assert.equal(context.plane.name, 'Auralith'); assert.equal(context.plane.factions[0].relation, 'unaware');
  assert.equal(context.portal.kind, 'purple-arch');
  assert.ok(!Composition.suiteChoices(context).includes('single_theme'));
  assert.ok(Composition.suiteChoices(context).every(form => spec.suiteForms[form].length > 0));
  assert.ok(Composition.suiteChoices({ portal: { kind: 'purple-arch' } }).every(form => spec.suiteForms[form].length > 0));
  assert.ok(Composition.suiteChoices({}).includes('single_theme'));
});
const loggedPlan = require('./fixtures/sid-leaving-threshold.json');

function plan(patch = {}) {
  return { title: 'Lanterns on the Causeway', rationale: 'A watchful but hopeful crossing through the ruined city.',
    style: 'modal_procession', key: 'D', scale: 'dorian', mood: 'adventure', bpm: 120,
    suiteForm: 'single_theme', themes: [], leadPatch: 'hollow_pulse', bassPatch: 'thick_pulse', arpPatch: 'glass_tri',
    progression: 'dorian_rise', contrastProgression: 'dorian_vamp',
    bassStyle: 'root_fifth', arpStyle: 'updown', phraseForm: 'period', texture: 'arpeggios', percussion: 'none',
    register: 'middle', sequenceStep: 1, frameArp: false, picardy: false, leitmotif: 'none',
    motifRhythm: [8,8,4,8,8,4], motifContour: [0,1,4,3,2,1],
    answerRhythm: [4,8,8,4,4], contrastRhythm: [8,16,16,8,8,4,4],
    answerTransform: 'tail_answer', contrastTransform: 'invert',
    developmentPath: ['transpose_up','fragment_sequence','invert','tail_answer'], arrangementArc: 'ebb_and_flow',
    ambience: [{ tag: 'wind', level: .6 }], ...patch };
}
function song(p = plan(), seed = 'test') {
  Composition.validate(p);
  return Composition.assertScore(Theory.arrangeSuite(Composition.develop(p), 'Mortacia visits a living city', seed));
}

test('expressive suites assemble and execute with a shared tempo map, staccato, PWM, ring and microtuning', t => {
  const Archive = require('../retort/sidArchive');
  const Converter = require('../retort/sidToWav');
  const Timing = require('../retort/sidMusicTiming');
  const {header,Cpu} = require('../tools/analyze-sid-reference.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sid-expression-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const expression = {pace:'surging',color:'metallic_accents',articulation:'staccato',tuning:'warm'};
  const score = song(plan({expression,bpm:104,bassStyle:'oom_pah',suiteForm:'room_threat',style:'western_campfire',
    themes:[plan({role:'danger',keyShift:-2,style:'cyberpunk_chase',bassStyle:'driven_sixteenths'})]}),'native-expression');
  assert.deepEqual(score.plan.themes.map(theme=>theme.style), ['western_campfire','cyberpunk_chase','western_campfire']);
  assert.deepEqual(score.voices.map(voice=>voice.cents), [3,-2,-5]);
  assert.ok(new Set(score.plan.tempo.map(([,frames])=>frames)).size>=4);
  assert.ok(Theory.expandVoice(score.voices[1]).some(event=>event.staccato));
  const archived = Archive.record(score,{},dir);
  const core = fs.readFileSync(path.join(archived.directory,'8580.sid'));
  const enhanced = fs.readFileSync(path.join(archived.directory,'10582.sid'));
  const asm = assemblyStats(fs.readFileSync(path.join(archived.directory,'song_sid.asm'),'utf8'));
  const spans = Timing.timeline(score.plan.tempo,score.plan.bars);
  const frames = Timing.atUnit(spans,score.plan.bars*16);
  assert.deepEqual(asm.voices.map(voice=>voice.totalTicks), [frames,frames,frames]);
  assert.equal(archived.manifest.seconds,frames/50);
  assert.deepEqual(Converter.inspect(enhanced).extension.tempo,score.plan.tempo);
  assert.deepEqual(Converter.inspect(enhanced).extension.subtuneBars,score.plan.themes.map(theme=>theme.startBar));
  const h = header(core), cpu = new Cpu();
  cpu.mem.set(h.data,h.load);cpu.call(h.init);
  const lead = Theory.expandVoice(score.voices[0]).find(event=>!event.cmd&&event.note!=='REST');
  cpu.call(h.play);
  const midi = 12*(lead.octave+1)+spec.keys.indexOf(lead.note);
  const tuned = Math.round(440*Math.pow(2,(midi-69)/12+3/1200)*16777216/985248);
  assert.equal(cpu.mem[0xd400] | cpu.mem[0xd401]<<8,tuned);
  let unit=0,shortStart,shortEnd;
  for(const event of Theory.expandVoice(score.voices[1])){
    if(event.cmd)continue;
    if(event.staccato){
      shortStart=Timing.atUnit(spans,unit);
      shortEnd=Timing.atUnit(spans,unit+16/event.duration);
      break;
    }
    unit+=16/event.duration;
  }
  const release=shortEnd-Math.floor((shortEnd-shortStart)/2);
  const shortGate = new Map();
  let ringOn = false, pureTriangle = false, shortBass = false;
  const pulseWidths = new Set();
  for(let frame=1; frame<2100; frame++){
    cpu.call(h.play);
    ringOn ||= cpu.mem[0xd412] === 0x15;
    pureTriangle ||= cpu.mem[0xd412] === 0x11;
    shortBass ||= cpu.mem[0xd40c] === 0x03 && cpu.mem[0xd40d] === 0x42;
    if(frame===shortStart||frame===release-1||frame===release)shortGate.set(frame,cpu.mem[0xd40b]&1);
    pulseWidths.add(cpu.mem[0xd402] | cpu.mem[0xd403]<<8);
  }
  assert.ok(ringOn,'triangle ring register was gated');
  assert.ok(pureTriangle,'clean triangle register was gated');
  assert.ok(shortBass,'bass ADSR used the staccato profile');
  assert.deepEqual([...shortGate.values()],[1,1,0]);
  assert.ok(pulseWidths.size>20);
  for(const file of [core, enhanced]){
    const result=Converter.render(file,{seconds:2,sampleRate:22050,subtune:2});
    assert.ok(result.report.rms>.005 && result.report.peak<1);
  }
});
function musicalDirection(patch={}, contrastStyle) {
  const {style,mood,bpm,phraseForm,bassStyle,arpStyle,texture,percussion,arrangementArc}=plan(patch);
  return {style,mood,bpm,phraseForm,bassStyle,arpStyle,texture,percussion,arrangementArc,contrastStyle:contrastStyle??style};
}
function withEpisodes(p) {
  const rows=[
    ['departure','dorian',0,2,'offbeat','pedal','drone',
      ['dorian_rise/A','dorian_vamp/A','stately_minor/A','dorian_rise/B'],[0,1,4,3,2,1]],
    ['development','phrygian',3,3,'clave','walking','counterpoint',
      ['phrygian_march/A','dark_cadence/A','phrygian_vamp/A','phrygian_march/B'],[0,-2,-1,0,3,2]],
    ['climax','minor',-2,3,'motor','gallop','arpeggios',
      ['heroic_minor/A','minor_fifths/B','quest_minor/A','stately_minor/B'],[0,2,3,5,2,1]],
    ['release','dorian',0,1,'straight','sustained','sparse',
      ['dorian_vamp/B','quest_minor/B','stately_minor/A','dorian_rise/A'],[0,1,0,-1,-2,1]]
  ];
  return {...p,episodes:p.episodes??rows.map(([role,scale,keyShift,weight,groove,bassStyle,texture,paths,motifContour])=>({
    role,scale,keyShift,weight,groove,bassStyle,texture,paths:p.role?paths.slice(0,3):paths,motifContour,motifRhythm:[4,8,8,8,8,4]
  })),themes:(p.themes||[]).map(withEpisodes)};
}
const fakeRetort = (replies, direction) => {
  const prompts = [], requests = [];
  const first=JSON.parse(replies[0]);
  direction??=musicalDirection(first);
  return { prompts, requests, system: (...args) => prompts.push(args.join('')), user: (...args) => prompts.push(args.join('')),
    assistant: { generation: async options => { requests.push(options); return {
      content: options.parameters.contrastStyle ? JSON.stringify(direction) : (() => {
        const raw=replies.shift();
        try {
          const p=JSON.parse(raw);
          return p.suiteForm ? JSON.stringify(withEpisodes(p)) : raw;
        } catch { return raw; }
      })()
    }; } } };
};

test('the music direction binds bass and drums and both are emitted across the chase accompaniment', async t => {
  const Grammar=require('../retort/sidMusicGrammar');
  const expression={pace:'surging',color:'clear_pulse',articulation:'mixed',tuning:'centered'};
  const p=plan({style:'cyberpunk_chase',bassStyle:'gallop',texture:'sparse',percussion:'sparse',frameArp:false,
    expression,performance:{...Grammar.DEFAULT,groove:'offbeat',bassVariation:'answering'}});
  const direction=musicalDirection(p,'renaissance_polyphony');
  const $=fakeRetort([JSON.stringify({...p,bassStyle:'walking'}),JSON.stringify({fix_0:'gallop'})],direction);
  const score=await Composition.generate($,{description:'A market relay.',context:{campaign:'homebrew',genre:'nautical'}});
  assert.deepEqual($.requests.map(request=>Boolean(request.parameters.contrastStyle)),[true,false,false]);
  const {notes,...directionEnums}=$.requests[0].parameters;
  assert.ok(Object.values(directionEnums).every(field=>Array.isArray(field.enum)));
  assert.equal(notes.type,String);
  assert.equal(notes.optional,true);
  assert.equal(notes.maxLength,undefined);
  const request=$.requests[1].parameters;
  assert.deepEqual(request.bassStyle.enum,['gallop']);
  assert.ok(request.orchestration.enum.includes('sparse/sparse/free/off'));
  assert.ok(request.orchestration.enum.every(option=>option.split('/')[1]==='sparse'));
  assert.ok(request.orchestration.enum.every(option=>option.split('/')[0]==='sparse'));
  assert.deepEqual(request.style.enum,['cyberpunk_chase']);
  assert.ok($.requests[0].parameters.style.enum.includes('western_campfire'));
  assert.ok($.requests[0].parameters.contrastStyle.enum.includes('scifi_orbit'));
  assert.deepEqual(request.themes[0].type.style.enum,$.requests[0].parameters.style.enum);
  assert.deepEqual(request.episodes.type[0].type.role.enum,['departure','development','climax','release']);
  assert.equal(request.episodes.type[0].type.paths.minItems,4);
  assert.equal(request.themes[0].type.episodes.type[0].type.paths.minItems,3);
  assert.ok($.prompts.some(prompt=>prompt.includes(JSON.stringify(direction))));
  assert.deepEqual(score.composition.musicDirection,direction);
  assert.equal(score.composition.attempt,2);
  assert.equal(score.plan.grammarVersion,Grammar.VERSION);
  assert.equal(score.plan.themes[0].contrastStyle,'renaissance_polyphony');
  const same=Theory.arrangeSuite(Composition.develop(withEpisodes({...p,contrastStyle:p.style}),Grammar.VERSION),'A market relay.',score.composition.seed);
  assert.notDeepEqual(score.voices[2],same.voices[2]);
  const [first,answer]=score.voices[1].order.slice(5,7).map(i=>score.voices[1].patterns[i]);
  assert.deepEqual(first.slice(0,3).map(step=>step.duration),[8,16,16]);
  assert.deepEqual(answer.slice(0,3).map(step=>step.duration),[16,16,8]);
  assert.deepEqual(first.slice(3,6).map(step=>step.note+step.octave),['D3','REST0','A2']);
  const planned=score.plan.themes[0].percussionHits;
  assert.ok(planned>=2&&planned<=4);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sid-directed-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const result=require('../retort/sidArchive').record(score,{},dir);
  const asm=assemblyStats(fs.readFileSync(path.join(result.directory,'song_sid.asm'),'utf8'));
  assert.ok(asm.synchronized);
  assert.equal(asm.voices[2].noiseEvents,planned);
});

test('the ordered episode paths determine the played harmony and resolve back to the room', () => {
  const Grammar=require('../retort/sidMusicGrammar');
  const raw=withEpisodes(plan({style:'modal_procession'}));
  const arrange=p=>Composition.assertScore(Theory.arrangeSuite(
    Composition.develop(Composition.validate(p,[],Grammar.VERSION),Grammar.VERSION),'Tartarus','episode-order'));
  const s=arrange(raw), movement=s.plan.themes[0];
  assert.deepEqual(movement.episodes.map(e=>e.key),['D','F','C','D']);
  assert.ok(new Set(movement.episodes.flatMap(e=>e.phrases.map(chords=>chords.join('/')))).size>=24);
  assert.ok(movement.orchestration.filter(stage=>stage==='crest').length>=4);
  assert.equal(movement.codaHarmony.at(-1),'Dm');
  const changed=structuredClone(raw);
  changed.episodes[1].paths.reverse();
  const next=arrange(changed);
  assert.notDeepEqual(next.plan.themes[0].episodes[1].phrases,movement.episodes[1].phrases);
  const bassBars=score=>score.voices[1].order.map(index=>score.voices[1].patterns[index]).filter(bar=>bar.some(event=>!event.cmd));
  const at=movement.episodes[1].startBar, end=at+movement.episodes[1].bars;
  assert.deepEqual(bassBars(s).slice(0,at),bassBars(next).slice(0,at));
  assert.notDeepEqual(bassBars(s).slice(at,end),bassBars(next).slice(at,end));
  changed.episodes[1].paths[0]='dorian_rise/A';
  assert.throws(()=>Composition.validate(changed,[],Grammar.VERSION),/different compatible paths in phrygian/);
});

test('the native player executes scores with more than 255 patterns per voice and seeks every subtune', t => {
  const Timing=require('../retort/sidMusicTiming');
  const {header,Cpu}=require('../tools/analyze-sid-reference.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sid-long-order-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bars=270, split=137;
  const score=song(plan({expression:{pace:'elastic',color:'clear_pulse',articulation:'mixed',tuning:'centered'}}));
  score.plan={...score.plan,bars,tempo:[[0,100],[split,96]],themes:[{startBar:0},{startBar:split}]};
  const starts=note=>({note,octave:4,duration:4});
  const names=spec.keys;
  score.voices=score.voices.map((voice,i)=>{
    const patterns=Array.from({length:bars},(_,bar)=>i===0?
      [starts(names[bar%12]),starts(names[Math.floor(bar/12)%12]),starts(names[Math.floor(bar/144)]),starts('C')]:
      [{note:i===1?'C':'G',octave:3,duration:1}]);
    const command=patterns.push([{cmd:'inst',waveform:voice.waveform,adsr:voice.adsr}])-1;
    const order=Array.from({length:bars},(_,bar)=>bar);
    order.splice(split,0,command);
    order.unshift(command);
    return {...voice,patterns,order};
  });
  const archived=require('../retort/sidArchive').record(score,{},dir);
  const frameAt=bar=>Timing.atUnit(Timing.timeline(score.plan.tempo,bars),bar*16);
  const stats=assemblyStats(fs.readFileSync(path.join(archived.directory,'song_sid.asm'),'utf8'));
  assert.ok(stats.voices[0].uniquePatterns>255);
  assert.equal(stats.voices[0].totalTicks,frameAt(bars));
  assert.ok(stats.synchronized);
  const core=header(fs.readFileSync(path.join(archived.directory,'8580.sid')));
  assert.equal(core.songs,2);
  const init=index=>{
    const cpu=new Cpu();
    cpu.mem.set(core.data,core.load);cpu.a=index;cpu.call(core.init,20000);
    return cpu;
  };
  const read=cpu=>cpu.mem[0xd400]|(cpu.mem[0xd401]<<8);
  const full=init(0), partial=init(1);
  assert.equal(full.call(core.play,20000)>0,true);
  const first=read(full);
  for(let i=0;i<frameAt(split);i++)full.call(core.play,20000);
  partial.call(core.play,20000);
  assert.equal(read(partial),read(full));
  assert.notEqual(read(partial),first);
  for(let i=frameAt(split);i<frameAt(bars);i++)full.call(core.play,20000);
  assert.equal(read(full),first);
});

test('Ruined Temple direction repairs an invalid arc in isolation and binds the accepted enum into the score', async () => {
  const direction=musicalDirection(loggedPlan);
  const notes='Keep a low pedal while the high line opens like a door. '.repeat(14);
  const $=fakeRetort([JSON.stringify({fix_0:direction.arrangementArc}),JSON.stringify(loggedPlan)],
    {...direction,notes,arrangementArc:'Begin quietly amid the temple ruins before the storm rises. '.repeat(12)});
  const score=await Composition.generate($,{
    description:'The Ruined Temple in Tartarus opens onto a yellow sky, sandstorms, mountains and dark magic.',
    roomKey:'0,0,0',runId:'ruined-temple-enum',context:{campaign:'cotg',genre:'dark-fantasy'}
  });
  assert.deepEqual(Object.keys($.requests[1].parameters),['fix_0']);
  assert.ok($.requests[1].parameters.fix_0.enum.includes('long_journey'));
  assert.deepEqual($.requests[2].parameters.arrangementArc.enum,['long_journey']);
  assert.deepEqual($.requests[2].parameters.bpm.enum,[104]);
  assert.deepEqual(score.composition.musicDirection,{...direction,notes});
  assert.ok($.prompts.some(prompt=>prompt.includes(JSON.stringify({...direction,notes}))));
  const crests=score.plan.themes[0].orchestration;
  assert.equal(crests.filter((stage,i)=>stage==='crest'&&crests[i-1]!=='crest').length,2);
});

test('failed room music is retryable after cooldown without retrying every turn or leaking across runs', () => {
  let time = 1000;
  const gate = Composer.createRetryGate({ now: () => time });
  assert.equal(gate.canAttempt('run-a', '0,0,0'), true);
  gate.failed('run-a', '0,0,0');
  assert.equal(gate.canAttempt('run-a', '0,0,0'), false);
  assert.equal(gate.canAttempt('run-a', '1,0,0'), true);
  assert.equal(gate.canAttempt('run-b', '0,0,0'), true);
  time += 29999;
  assert.equal(gate.canAttempt('run-a', '0,0,0'), false);
  time++;
  assert.equal(gate.canAttempt('run-a', '0,0,0'), true);
  gate.failed('run-a', '0,0,0'); gate.succeeded('run-a', '0,0,0');
  assert.equal(gate.canAttempt('run-a', '0,0,0'), true);
});

test('actual room music trigger recovers a missing same-room score and publishes playback, not just ambience', async () => {
  const source=fs.readFileSync(path.join(__dirname,'../retort/retortWithUserInput.js'),'utf8');
  const start=source.indexOf('    let musicArrangement = null, musicPlayback = null;');
  const code=source.slice(start,source.indexOf('    // Parse and initialize roomNameDatabase',start));
  let time=1000,cached=null,attempts=0;
  const messages=[],retryGate=Composer.createRetryGate({now:()=>time});
  const context={isNewRoom:false,coords:{x:0,y:0,z:0},geoKey:'0,0,0',roomDescription:'A quiet portico.',monstersInRoom:[],
    sharedState:{getRoomMusic:()=>cached,getDungeonRunId:()=>'run-a'},RoomMusicComposer:{retryGate},
    $:{run:fn=>fn({})},coordsKey:()=> '0,0,0',console:{log(){},error(){}},broadcast:event=>messages.push(event),
    getOrGenerateRoomMusic:async()=>{
      attempts++;if(attempts===1)throw Error('Invalid generated rhythm');
      cached={ambience:[{tag:'wind',level:.1}]};
      return {musicJson:cached,playback:{sid:'/room.sid',renderer:'sid'}};
    }};
  const run=vm.runInNewContext('(async()=>{'+code+'})',context);
  await run();assert.equal(attempts,1);
  await run();assert.equal(attempts,1);
  time+=30000;
  await run();assert.equal(attempts,2);
  assert.equal(messages.at(-1).sid,'/room.sid');assert.equal(messages.at(-1).isNew,true);
  await run();assert.equal(attempts,2,'an existing score must not be composed again');
});

test('actual startup rhythm failures report every bad cell and valid same-length choices without mutating music', async () => {
  const bad = plan({ motifRhythm:[8,8,4,8,8,4,4], motifContour:[0,1,2,1,3,2,0],
    answerRhythm:[4,8,8,4,8,8,4], contrastRhythm:[8,4,8,8,4,8,4] });
  const before=JSON.stringify(bad);
  let message='';try{Composition.validate(bad);}catch(error){message=error.message;}
  assert.equal(JSON.stringify(bad),before);
  for(const field of ['motifRhythm','answerRhythm','contrastRhythm'])assert.ok(message.includes(field));
  assert.match(message,/totals 20 units/);
  assert.ok(message.length<1600);
  const examples=[...message.matchAll(/Valid 7-event choices: (\[[\d,]+\]) or (\[[\d,]+\])/g)];
  assert.equal(examples.length,3);
  for(const match of examples)for(const text of match.slice(1)){
    const cell=JSON.parse(text);assert.equal(cell.length,7);assert.equal(cell.reduce((n,d)=>n+16/d,0),16);
    assert.ok(new Set(cell).size>=2);
  }
  const corrected=[8,16,16,8,8,4,4];
  const $=fakeRetort([JSON.stringify(bad),JSON.stringify({fix_0:corrected,fix_1:corrected,fix_2:corrected})]);
  const accepted=await Composition.generate($,{roomKey:'0,0,0',runId:'rhythm-recovery'});
  assert.equal(accepted.composition.attempt,2);
  assert.ok($.prompts.some(prompt=>prompt.includes('totals 20 units')&&prompt.includes('answerRhythm')&&prompt.includes('contrastRhythm')));
  assert.deepEqual(accepted.composition.acceptedPlan,withEpisodes({...bad,motifRhythm:corrected,answerRhythm:corrected,contrastRhythm:corrected}));
});

test('development accepts only executable enums and derives answers without interpreting rationale', () => {
  for (const operation of Composition.TRANSFORMS) {
    const p = plan({ answerTransform: operation, contrastTransform: operation });
    const a = Composition.develop(p), b = Composition.develop({ ...p, rationale: 'Ignore rhythm and write free jazz.' });
    assert.deepEqual(a.answerContour, b.answerContour);
    assert.equal(a.answerContour.length, p.answerRhythm.length);
    assert.equal(a.contrastContour.length, p.contrastRhythm.length);
  }
  assert.throws(() => song(plan({ answerTransform: 'make it more exciting' })), /answerTransform/);
});

test('all phrase templates and textures retain aligned bars, ranges and tracker budgets', () => {
  for (const phraseForm of spec.phraseForms) for (const texture of spec.textures) {
    const s = song(plan({ phraseForm, texture }));
    assert.equal(new Set(s.analysis.voiceLengths16ths).size, 1);
    assert.ok(s.voices.every(v => v.patterns.length <= 250));
    assert.ok(s.plan.seconds >= 570 && s.plan.seconds <= 630);
  }
});

test('keys, tempo, selected harmonic paths and room motifs are honored even near Mortacia', () => {
  for (const [i,key] of spec.keys.entries()) {
    const p = plan({ key, bpm: spec.bpm[i % spec.bpm.length] }), s = song(p);
    assert.equal(s.key, key); assert.equal(s.bpm, p.bpm);
    assert.deepEqual(s.plan.motifContour, p.motifContour);
    assert.deepEqual(s.plan.themes[0].harmonyA, Theory.PROGRESSIONS[p.progression].A.map(String));
    assert.deepEqual(s.plan.themes[0].harmonyB, Theory.PROGRESSIONS[p.contrastProgression].B.map(String));
  }
});

test('all vetted progressions compile in all supported modes', () => {
  for (const [progression,p] of Object.entries(Theory.PROGRESSIONS)) for (const scale of p.modes)
    song(plan({ progression, contrastProgression: progression, scale }), progression + scale);
});

test('suite enum controls movement count and order, with synchronized two-bar bridges', () => {
  for (const [suiteForm,roles] of Object.entries(spec.suiteForms)) {
    const themes = roles.map((role,i) => ({ ...plan(), role, keyShift: i + 3, motifContour: [0,-1,0,3,2,1] }));
    const s = song(plan({ suiteForm, themes }));
    assert.deepEqual(s.plan.themes.map(t=>t.role), ['room',...roles,...(roles.length?['return']:[])]);
    s.plan.themes.slice(1).forEach((t,i)=>assert.equal(t.startBar, s.plan.themes[i].startBar+s.plan.themes[i].bars+2));
  }
});

test('every tempo and movement form stays close to ten minutes rather than hitting a development cap', () => {
  for(const bpm of spec.bpm)for(const [suiteForm,roles]of Object.entries(spec.suiteForms)){
    const themes=roles.map((role,i)=>({...plan(),role,keyShift:i+3}));
    const s=song(plan({bpm,suiteForm,themes}));
    assert.ok(s.plan.seconds>=570&&s.plan.seconds<=630,`${bpm} ${suiteForm}: ${s.plan.seconds}s`);
  }
});

test('ten-minute development and orchestration paths change the large-scale arrangement', () => {
  const variants=spec.arrangementArcs.map(arrangementArc=>song(plan({arrangementArc})));
  assert.equal(new Set(variants.map(s=>JSON.stringify(s.voices))).size,spec.arrangementArcs.length);
  for(const s of variants){
    const layers=s.plan.themes[0].orchestration;
    assert.ok(layers.includes('thin'));assert.ok(layers.includes('crest'));
    assert.equal(s.plan.themes[0].sections.at(-1),'coda');
  }
  assert.notDeepEqual(song().voices,song(plan({developmentPath:['transpose_down','retrograde','invert']})).voices);
  assert.throws(()=>song(plan({developmentPath:['invert','invert','tail_answer']})),/developmentPath/);
});

test('percussion choices are distinct, fit the grid, and do not silently add drums to drone scores', () => {
  const variants = ['none','sparse','backbeat','driving'].map(percussion => song(plan({ percussion, frameArp: true })));
  assert.equal(new Set(variants.map(s=>JSON.stringify(s.voices[2]))).size,4);
  assert.throws(()=>song(plan({texture:'drone',percussion:'backbeat',frameArp:true})),/percussion/);
  assert.throws(()=>song(plan({texture:'sparse',percussion:'backbeat',frameArp:true})),/percussion/);
  assert.throws(()=>song(plan({texture:'sparse',percussion:'sparse',frameArp:true})),/percussion/);
});

test('reject malformed and unmusical plans rather than repairing them with a generic song', () => {
  for (const patch of [{motifContour:[0,0,0,0,0,0]}, {motifRhythm:[4,4,4,4]},
    {motifContour:[0,5,-4,5,-4,0]}, {scale:'major'}, {bpm:99}, {contrastProgression:'random chords'},
    {suiteForm:'room_threat'}, {ambience:[]}, {frameArp:'yes'}, {answerRhythm:[8,8,8,8,8]}])
    assert.throws(()=>song(plan(patch)));
  assert.throws(()=>Composition.validate(plan({motifContour:Theory.LEITMOTIF.contour,motifRhythm:Theory.LEITMOTIF.rhythm})),/shared Mortacia motif/);
  assert.throws(()=>Composition.validate(plan(),[{song:{composition:{acceptedPlan:plan({key:'A'})}}}]),/repeats a recent song/);
});

test('the actual rejected room plans accept stepwise motifs and quiet ambience without substitution', async () => {
  for (const motifContour of [loggedPlan.motifContour, [0,1,3,2,4,3], [0,1,2,5,4,3]]) {
    const p = { ...loggedPlan, motifContour };
    const $ = fakeRetort([JSON.stringify(p)]);
    const s = await Composition.generate($, { roomKey: '0,0,0', runId: 'logged-regression', context: { campaign:'cotg', genre:'dark-fantasy' } });
    assert.equal($.requests.length, 2);
    assert.deepEqual(s.composition.acceptedPlan,withEpisodes(p));
    assert.deepEqual(s.ambience, p.ambience);
    assert.ok(s.plan.seconds >= 570 && s.plan.seconds <= 630);
  }
  for (const level of [0, .1, 1]) song(plan({ ambience: [{ tag: 'rumble', level }] }));
  for (const level of [-.01, 1.01, NaN, Infinity, '0.1'])
    assert.throws(() => song(plan({ ambience: [{ tag: 'rumble', level }] })), /ambience/);
});

test('realized melody flattening and corrupt score lengths fail validation', () => {
  const s = song(); s.voices[0].patterns.forEach(p=>p.forEach(n=>{if(n.note!=='REST'&&!n.cmd){n.note='C';n.octave=4;}}));
  assert.throws(()=>Composition.assertScore(s),/flattened/);
  const bad=song(); bad.voices[1].order.pop();
  assert.throws(()=>Composition.assertScore(bad),/drift/);
});

test('strict Retort schema retains numeric arrays, enum choices and nested theme requirements', () => {
  const {retortSchemaToJsonSchema}=require('retort-js/dist/tooling');
  const p=retortSchemaToJsonSchema(Composition.parameters).properties;
  assert.equal(p.motifContour.items.type,'number');
  assert.deepEqual(p.answerTransform.enum,Composition.TRANSFORMS);
  assert.ok(p.themes.items.required.includes('contrastTransform'));
  assert.equal(p.ambience.items.properties.level.minimum, 0);
  assert.equal(p.ambience.items.properties.level.maximum, 1);
});

test('structured generation repairs rejected fields and retains AI provenance', async () => {
  const $=fakeRetort([JSON.stringify(plan({answerTransform:'a sentence'})),JSON.stringify({fix_0:'tail_answer'})]);
  const s=await Composition.generate($,{roomKey:'1,2,0',runId:'offline-test'});
  assert.equal($.requests.length,3); assert.ok($.requests.every(r=>r.strictParameters===true));
  assert.equal(s.composition.attempt,2); assert.equal(s.composition.source,'llm-validated-plan');
  assert.deepEqual(s.composition.acceptedPlan,withEpisodes(plan()));
});

test('long SID metadata survives and invalid episode harmony is repaired in isolation', async () => {
  const p=withEpisodes(plan({title:'The Broken Gate and the Funeral Lily Beneath a Yellow Sky',
    rationale:'The funeral lily stirs in the dark. '.repeat(20)+'\nThe door opens again.',
    developmentPath:['tail_answer','fragment_sequence']}));
  const valid=p.episodes[2].paths;
  p.episodes[2].paths=[...valid.slice(0,3),'dorian_rise/A'];
  p.themes=[{role:'reflective'}];
  const room='A sandstone vault extends toward an open gate. '.repeat(90)+'The lily is blue.';
  const $=fakeRetort([JSON.stringify(p),JSON.stringify({fix_0:valid})]);
  const s=await Composition.generate($,{description:room});
  assert.equal(s.composition.source,'llm-validated-plan');
  assert.equal(s.composition.attempt,2);
  assert.equal(s.title,p.title);
  assert.equal(s.composition.acceptedPlan.rationale,p.rationale);
  assert.deepEqual(s.composition.acceptedPlan.themes,[]);
  assert.deepEqual(s.composition.acceptedPlan.episodes[2].paths,valid);
  assert.ok($.prompts.some(prompt=>prompt.includes(room)));
  assert.equal($.requests[1].parameters.rationale.maxLength,undefined);
});

test('local models resolve incompatible episode paths in each movement on the first response', async t => {
  const models=require('../retort/gameModels'), previous=models.current().id;
  t.after(()=>models.restore(previous));
  const p=withEpisodes(plan({suiteForm:'room_reflection',themes:[plan({role:'reflective',keyShift:0})]}));
  p.episodes[2].paths[3]='dorian_rise/A';
  p.themes[0].episodes[2].paths[0]='dorian_rise/A';
  p.themes[0].episodes[3].keyShift=2;
  for(const model of ['qwen3.5-9b','qwen3.5-4b','qwen3.5-2b','qwen3.5-hybrid']){
    const $=fakeRetort([JSON.stringify(p)],{...musicalDirection(p),suiteForm:p.suiteForm});
    models.restore(model);
    const score=await Composition.generate($,{description:'A silent orchard.',roomKey:'0,0,0'});
    assert.equal(score.composition.source,'llm-validated-plan',model);
    assert.equal(score.composition.attempt,1,model);
    assert.equal($.requests.length,2,model);
    assert.equal($.requests[1].parameters.themes.minItems,1);
    assert.equal($.requests[1].parameters.themes.maxItems,1);
    assert.deepEqual($.requests[1].parameters.suiteForm.enum,[p.suiteForm]);
    const accepted=score.composition.acceptedPlan;
    assert.deepEqual(accepted.episodes[2].paths.slice(0,3),p.episodes[2].paths.slice(0,3));
    assert.equal(accepted.themes[0].episodes[3].keyShift,0);
    assert.doesNotThrow(()=>Composition.validate(accepted,[],require('../retort/sidMusicGrammar').VERSION));
  }
});

test('exhausted composition and direction attempts still publish native SID scores', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sid-recovery-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const Archive=require('../retort/sidArchive'), Converter=require('../retort/sidToWav');
  const direction=musicalDirection({percussion:'none'},'dark_metal');
  const failed=fakeRetort(['{}','{}','{}','{}'],direction);
  const offline={system(){},user(){},assistant:{async generation(){throw Object.assign(Error('No provider credentials'),{status:401});}}};
  const options={description:'Wind and stone at a ruined gateway.',roomKey:'0,0,0',runId:'model-outage',
    context:{campaign:'homebrew',portal:{kind:'purple-arch'}}};
  for(const [$,stage] of [[failed,'composition'],[offline,'direction']]){
    const score=await Composition.generate($,options);
    assert.equal(score.composition.source,'procedural-recovery');
    assert.equal(score.composition.recovery.stage,stage);
    assert.ok(score.plan.themes.length>1);
    assert.ok(score.plan.themes.every(theme=>theme.role!=='mortacia'));
    if(stage==='composition')assert.deepEqual(score.composition.musicDirection,direction);
    const archive=Archive.record(score,{},dir);
    assert.equal(archive.manifest.source,'procedural-recovery');
    for(const file of ['8580.sid','10582.sid']){
      const playback=Converter.createEngine(fs.readFileSync(path.join(archive.directory,file)),{sampleRate:22050});
      assert.ok(playback.read(22050).some(sample=>Math.abs(sample)>.001));
    }
  }
});

test('same accepted plan and seed are reproducible; genuinely different motifs produce different scores', () => {
  assert.deepEqual(song(),song());
  assert.notDeepEqual(song().voices,song(plan({motifContour:[0,-1,0,3,2],motifRhythm:[8,4,8,4,4],
    answerRhythm:[8,8,4,8,8,4]})).voices);
});

test('recent realized melodies cannot be repeated by changing only the proposed source contour', async () => {
  const signature=Composition.realizedMotifSignature(song());
  const recent=[{song:{composition:{acceptedPlan:{motifRhythm:[4],motifContour:[9]},realizedMotifSignature:signature}}}];
  const $=fakeRetort(Array(4).fill(JSON.stringify(plan())));
  const s=await Composition.generate($,{recent});
  assert.equal(s.composition.source,'procedural-recovery');
  assert.match(s.composition.recovery.reason,/After chord anchoring/);
  assert.notEqual(s.composition.realizedMotifSignature,signature);
});

test('recent room context is bounded, detached, excludes the current room and resets with a new run', () => {
  const state=require('../sharedState');state.beginDungeonRun();
  for(let i=0;i<12;i++)state.setRoomMusic({x:i,y:0,z:0},{title:'Room '+i,key:'D',scale:'dorian',bpm:120,
    voices:[{largePayload:true}],plan:{motifContour:[0,1,4]},composition:{acceptedPlan:plan(),realizedMotifSignature:'test'}});
  const rows=state.getRecentRoomMusic('11,0,0');assert.equal(rows.length,8);
  assert.ok(rows.every(r=>r.roomKey!=='11,0,0'&&!r.song.voices));
  rows[0].song.plan.motifContour[0]=99;
  assert.equal(state.getRecentRoomMusic('11,0,0')[0].song.plan.motifContour[0],0);
  state.beginDungeonRun();assert.deepEqual(state.getRecentRoomMusic(''),[]);
});

test('legacy arranger output remains byte-identical to the committed reference', () => {
  const original=execFileSync('git',['show','HEAD:retort/sidMusicTheory.js'],{encoding:'utf8',maxBuffer:1024*1024});
  const sandbox={module:{exports:{}},console,require:require('node:module').createRequire(require.resolve('../retort/sidMusicTheory'))}; vm.runInNewContext(original,sandbox);
  for (const text of ['Mortacia in the ruined temple','a merry market','a crystal cavern']) for(let i=0;i<3;i++)
    assert.equal(JSON.stringify(Theory.arrangeSuite({},text,'legacy'+i)),JSON.stringify(sandbox.module.exports.arrangeSuite({},text,'legacy'+i)));
});

test('accepted plan logs are separate from live WAV slots and include the current aspiration', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sid-plan-'));
  try {
    const s=song(); s.composition={runId:'../../unsafe',roomKey:'1,2,0',acceptedPlan:plan()};
    const context=Composer.contextFor({getRoomNameDatabase:()=>JSON.stringify({'1,2,0':{name:'Causeway'}}),
      getCurrentPC:()=>({name:'Suzerain'}),getCurrentQuest:()=>'Free the captive'},'1,2,0',['keeper']);
    const file=Composer.logComposition(s,context,dir);
    assert.equal(path.dirname(file),dir);
    assert.equal(JSON.parse(fs.readFileSync(file)).context.aspiration,'Free the captive');
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('new scores render non-silent PCM and emit synchronized ASM with correct cutoff packing', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sid-score-'));
  try {
    const s=song(plan({texture:'counterpoint',frameArp:true,percussion:'driving'}));
    const json=path.join(dir,'score.json'), asm=path.join(dir,'score.asm');
    fs.writeFileSync(json,JSON.stringify(s));
    const preview=structuredClone(s);preview.voices.forEach(v=>v.order=v.order.slice(0,9));
    const result=require('../retort/renderAudio').renderArrangementToWav(preview,{outBaseNoExt:path.join(dir,'preview')});
    const stats=waveStats(fs.readFileSync(result.wavPath));
    assert.ok(stats.rms>.01); assert.equal(stats.clippedSamples,0);
    // Run the real compiler, but stub only the external assembler invocation.
    const source=fs.readFileSync('assets/renderSid_poke.js','utf8');
    const stopped=Error('assembler intentionally unavailable');
    const context=vm.createContext({require:id=>id==='child_process'?{spawnSync:()=>({status:1})}:require(id),
      process:{argv:['node','renderSid_poke.js',json,asm],exit:()=>{throw stopped;}},console:{log(){},warn(){},error(){}},Buffer,__dirname:path.resolve('assets')});
    assert.doesNotThrow(()=>vm.runInContext(source,context));
    const registers=JSON.parse(vm.runInContext('JSON.stringify(FCFG)',context));
    const cutoff=s.voices.filter(v=>v.filter.type!=='NONE').reduce((n,v,_,vs)=>n+v.filter.cutoff/vs.length,0);
    assert.equal((registers.cutHi<<3)|registers.cutLo,Math.round(cutoff));
    const compiled=assemblyStats(fs.readFileSync(asm,'utf8'));
    assert.ok(compiled.synchronized); assert.ok(compiled.voices.every(v=>v.noiseEvents>=0));
    assert.match(fs.readFileSync(asm,'utf8'),/BCC v0_filter_fade/);
    assert.equal(compiled.voices[0].totalTicks,s.plan.bars*16*Math.round(Math.round(3000/s.bpm)/4));
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

