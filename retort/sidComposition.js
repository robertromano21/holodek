'use strict';
const Theory = require('./sidMusicTheory');
const Contracts = require('./generationContracts');
const Extended = require('./sid10582');
const Grammar = require('./sidMusicGrammar');
const Diversity = require('./sidMusicDiversity');
const Choices = require('./sidCompositionChoices');
const Expression = require('./sidMusicExpression');
const Episodes = require('./sidMusicEpisodes');
const Direction = require('./sidMusicDirection');
const Recovery = require('./sidMusicRecovery');
const LocalWork = require('./sidLocalWork');
const Repair = require('./generationRepair');
const { createHash } = require('node:crypto');
const VERSION = 10, spec = Theory.planPromptSpec();
const TRANSFORMS = spec.developmentTransforms;
const PERCUSSION = ['none','sparse','backbeat','driving'];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const enumField = values => ({ type:String, enum:values });
const numbers = values => [{ type:Number, enum:values }];
// Rhythm bars hold 5-9 events, so every authored contour holds 5-9 degrees (exact length is validated).
const contourNumbers = values => ({ type:numbers(values), minItems:5, maxItems:9 });
const BASE_STYLES=['modal_procession','chamber_counterpoint','folk_dance','sparse_lament','driving_ostinato','crystal_arpeggio','shadow_groove'];
const ALL_STYLES=[...BASE_STYLES,...Grammar.PROFILE_STYLES];
const HARMONY_GENRES=[...new Set(Object.values(Theory.PROGRESSIONS).map(path=>path.genre).filter(Boolean))];
const STYLE_LANGUAGE='Any room can borrow medieval open fifths, Renaissance imitative replies, dark metal low riffs, Western pentatonic twang or suspended open horizons, sci-fi quartal, whole-tone or octatonic color, and cyberpunk octave rhythms or noir add9/sevenths. Modal processions, chamber counterpoint, folk dance, lament, driving ostinato, crystalline arpeggios and shadow grooves are also available. Use complementary idioms and harmony as the scene suggests.';
function styleGuide(context={}){
  const cotg=context.campaign==='cotg'&&!context.plane;
  const houseLore=cotg
    ? 'This is Children of the Grave. Score the local place and its stakes; reserve the established Mortacia motif for an appropriate lore moment.'
    : 'Use only the supplied setting and local lore. Choose leitmotif none.';
  return { styles:ALL_STYLES, genres:HARMONY_GENRES,
    motif:cotg?['none','vary','quote']:['none'],
    text:houseLore+' '+STYLE_LANGUAGE };
}
const motifFields = {
  mood:enumField(spec.moods), scale:enumField(spec.scales),
  progression:enumField(Object.keys(spec.progressions)), contrastProgression:enumField(Object.keys(spec.progressions)),
  bassStyle:enumField(spec.bassStyles), arpStyle:enumField(spec.arpStyles),
  phraseForm:enumField(spec.phraseForms), texture:enumField(spec.textures), percussion:enumField(PERCUSSION),
  register:enumField(['middle','high']), sequenceStep:{ type:Number, enum:[-2,-1,1,2] },
  frameArp:{type:Boolean}, picardy:{type:Boolean}, leitmotif:enumField(['none','vary','quote']),
  motifRhythm:numbers([4,8,16]), motifContour:contourNumbers(Array.from({length:12},(_,i)=>i-4)),
  answerRhythm:numbers([4,8,16]), contrastRhythm:numbers([4,8,16]),
  contrastContour:contourNumbers(Array.from({length:12},(_,i)=>i-4)),
  answerTransform:enumField(TRANSFORMS), contrastTransform:enumField(TRANSFORMS),
  developmentPath:{type:[enumField(TRANSFORMS)],minItems:2,maxItems:6}, arrangementArc:enumField(spec.arrangementArcs)
};
const performanceField = {
  groove:enumField(Grammar.GROOVES), harmonicRhythm:enumField(['bar','two_bars']),
  bassVariation:enumField(['steady','answering','interlock']), rhythmicDevelopment:{type:[enumField(Grammar.RHYTHMIC_OPS)],minItems:2,maxItems:4}
};
const parameters = {
  title:Contracts.nonblankText(), rationale:Contracts.nonblankText(), style:enumField(ALL_STYLES),
  key:enumField(spec.keys), bpm:{type:Number,enum:spec.bpm}, suiteForm:enumField(Object.keys(spec.suiteForms)),
  leadPatch:enumField(spec.leadPatches), bassPatch:enumField(spec.bassPatches), arpPatch:enumField(spec.arpPatches),
  ...motifFields,
  performance:performanceField,
  expression:Object.fromEntries(Object.entries(Expression.choices).map(([field, options])=>[field,enumField(options)])),
  extensions:{ profile:enumField(Object.keys(Extended.PROFILES)), motion:enumField(Extended.MOTION),
    depth:{type:Number,enum:Extended.DEPTHS}, transients:enumField(Extended.TRANSIENTS) },
  themes:Contracts.list({role:enumField(['reflective','danger','mortacia']),keyShift:{type:Number,enum:Array.from({length:14},(_,i)=>i-6)},...motifFields,performance:performanceField}),
  ambience:Contracts.list({tag:enumField(['wind','sandstorm','drips','fire','howls','chant','rumble','water']),level:{type:Number,minimum:0,maximum:1}})
};
const DIRECTION_FIELDS = ['style','mood','bpm','phraseForm','bassStyle','arpStyle','texture','percussion','arrangementArc'];
const DIRECTION_PARAMETERS = {
  ...Object.fromEntries(DIRECTION_FIELDS.map(field => [field, parameters[field]])),
  contrastStyle: parameters.style
};
function rhythm(value,label){
  const legal=Array.isArray(value)&&value.every(n=>[4,8,16].includes(n));
  const total=legal?value.reduce((n,d)=>n+16/d,0):null;
  if(legal&&value.length>=5&&value.length<=9&&total===16&&new Set(value).size>=2)return;
  const count=Array.isArray(value)&&value.length>=5&&value.length<=9?value.length:6, examples=[];
  function collect(cell,units){
    const left=count-cell.length;
    if(units+left>16||units+left*4<16)return;
    if(!left){if(units===16&&new Set(cell).size>=2)examples.push(cell);return;}
    for(const duration of[4,8,16])collect([...cell,duration],units+16/duration);
  }
  collect([],0);
  const difference=cell=>cell.reduce((n,d,i)=>n+(d===value?.[i]?0:1),0);
  examples.sort((a,b)=>difference(a)-difference(b));
  throw Error(`${label}: ${JSON.stringify(value)} totals ${total??'invalid'} units; exactly 16 required. 4=4 units, 8=2, 16=1. Use 5-9 events and two durations. Valid ${count}-event choices: ${examples.slice(0,2).map(v=>JSON.stringify(v)).join(' or ')}. Keep the matching contour length.`);
}
function choice(value,choices,label){if(!choices.includes(value))throw Error(label+': choose exactly '+choices.join(', '));}
function validateEpisodes(theme, path) {
  const rows=theme.episodes;
  const count=path==='$'?Episodes.PATHS_PER_EPISODE:Episodes.SIDE_PATHS_PER_EPISODE;
  // Collect every episode issue so one surgical repair can fix all episodes at once instead of one episode per attempt.
  const found=[];
  const fail=(suffix,message,extra={})=>{found.push({path:path+'.episodes'+suffix,message,...extra});};
  if(!Array.isArray(rows)||rows.length!==Episodes.ROLES.length||rows.some((row,i)=>row?.role!==Episodes.ROLES[i]))
    throw Repair.invalid([{path:path+'.episodes',message:'Author departure, development, climax and release in that order.'}]);
  let previous=theme;
  let previousPaths=[Theory.PROGRESSIONS[theme.progression].A,Theory.PROGRESSIONS[theme.contrastProgression].B].map(path=>path.join(','));
  for(const [i,row] of rows.entries()){
    const rowPath='['+i+']';
    for(const [field,allowed] of Object.entries({scale:spec.scales, keyShift:row.role==='release'?[0]:Episodes.KEY_SHIFTS,
      weight:Episodes.WEIGHTS, groove:Grammar.GROOVES, bassStyle:spec.bassStyles, texture:spec.textures})){
      if(!allowed.includes(row[field]))fail(rowPath+'.'+field,'Choose '+allowed.join(', ')+'.');
    }
    const signatures=Array.isArray(row.paths)?row.paths.map(value=>{
      const [name,part,...extra]=String(value).split('/');
      const path=Theory.PROGRESSIONS[name];
      return typeof value==='string'&&!extra.length&&['A','B'].includes(part)&&path?.modes?.includes(row.scale)?path[part].join(','):null;
    }):[];
    if(signatures.length!==count||signatures.includes(null)||new Set(signatures).size!==signatures.length)
      fail(rowPath+'.paths','Choose '+count+' different compatible paths in '+row.scale+' and put them in musical order. Paths compatible with '+row.scale+': '+(Array.isArray(row.paths)?JSON.stringify(row.paths)+' was rejected; ':'')+Object.keys(Theory.PROGRESSIONS).filter(k=>Theory.PROGRESSIONS[k].modes.includes(row.scale)).flatMap(k=>[k+'/A',k+'/B']).join(', ')+'.', {length:count,choices:Object.keys(Theory.PROGRESSIONS).filter(k=>Theory.PROGRESSIONS[k].modes.includes(row.scale)).flatMap(k=>[k+'/A',k+'/B'])});
    if(previous.scale===row.scale && (previous.keyShift??0)===row.keyShift &&
      signatures.every(value=>previousPaths.includes(value)))
      fail(rowPath+'.paths','Give this episode at least one new harmonic path.');
    try { rhythm(row.motifRhythm,'motifRhythm'); }
    catch (error) { fail(rowPath+'.motifRhythm',error.message); }
    const c=row.motifContour;
    if(!Array.isArray(c)||c.length!==row.motifRhythm.length||c[0]!==0||new Set(c).size<3||
      c.some((n,j)=>!Number.isInteger(n)||n < -4||n>7||j>0&&Math.abs(n-c[j-1])>5)||Math.max(...c)-Math.min(...c)>8)
      fail(rowPath+'.motifContour','Write a singable contour with exactly '+(Array.isArray(row.motifRhythm)?row.motifRhythm.length:'one')+' integer degrees, one per motifRhythm event'+(Array.isArray(row.motifRhythm)?' ('+row.motifRhythm.join(',')+')':'')+'; the first degree is 0; use at least three different degree values within -4..7 and no leap wider than five.', Array.isArray(row.motifRhythm) ? { length: row.motifRhythm.length } : {});
    if(i>0&&i<3&&[previous,theme].some(other=>motifSignature(other)===motifSignature(row)))
      fail(rowPath+'.motifContour','Write a distinct melodic shape for this episode.');
    previous=row;
    previousPaths=signatures;
  }
  if(found.length)throw Repair.invalid(found);
}
function validateTheme(p,label,revision){
  const errors=[];
  const fail=message=>errors.push(message);
  const check=(value,choices,name)=>{try{choice(value,choices,name);}catch(error){fail(error.message);}};
  if(!p||typeof p!=='object')throw Error(label+': a theme object is required.');
  if(p.performance){
    for(const [field,choices]of Object.entries({groove:Grammar.GROOVES,harmonicRhythm:['bar','two_bars'],bassVariation:['steady','answering','interlock']}))
      check(p.performance[field],choices,label+'.performance.'+field);
    const ops=p.performance.rhythmicDevelopment;
    if(!Array.isArray(ops)||ops.length<2||ops.length>4||new Set(ops).size!==ops.length||ops.some(op=>!Grammar.RHYTHMIC_OPS.includes(op)))
      fail(label+'.performance.rhythmicDevelopment: 2-4 distinct executable rhythm operations required. Choose 2, 3 or 4 DIFFERENT operations from '+Grammar.RHYTHMIC_OPS.join(', ')+'; never repeat one and never return an empty list.');
    if(Array.isArray(ops)&&ops.includes('diminish_repeat')&&p.motifRhythm?.includes(16))fail(label+'.performance.rhythmicDevelopment: diminish_repeat needs a motif without sixteenths; replace diminish_repeat with another rhythm operation, or choose a motifRhythm without 16.');
  }
  for(const [field,choices]of Object.entries({mood:spec.moods,scale:spec.scales,progression:Object.keys(spec.progressions),bassStyle:spec.bassStyles,
    arpStyle:spec.arpStyles,phraseForm:spec.phraseForms,texture:spec.textures,percussion:PERCUSSION,register:['middle','high'],
    answerTransform:TRANSFORMS,contrastTransform:TRANSFORMS,leitmotif:['none','vary','quote']}))check(p[field],choices,label+'.'+field);
  for(const field of['progression','contrastProgression']){
    const path=Theory.PROGRESSIONS[p[field]];
    if(!path?.modes.includes(p.scale))fail(label+'.'+field+': for '+p.scale+' choose '+Object.keys(Theory.PROGRESSIONS).filter(k=>Theory.PROGRESSIONS[k].modes.includes(p.scale)).join(', ')+'.');
  }
  if(![-2,-1,1,2].includes(p.sequenceStep))fail(label+'.sequenceStep: exact signed scale step required.');
  check(p.arrangementArc,spec.arrangementArcs,label+'.arrangementArc');
  const minTransforms=revision>=Grammar.VERSION?2:3;
  if(!Array.isArray(p.developmentPath)||p.developmentPath.length<minTransforms||p.developmentPath.length>6||
    !p.developmentPath.every((op,i)=>TRANSFORMS.includes(op)&&(i===0||op!==p.developmentPath[i-1])))fail(label+'.developmentPath: '+minTransforms+'–6 exact transform enums, without adjacent repeats.');
  for(const field of['frameArp','picardy'])if(typeof p[field]!=='boolean')fail(label+'.'+field+': boolean required.');
  if(!(revision>=Grammar.AUTHORED_RHYTHM_REVISION)&&p.percussion!=='none'&&(!p.frameArp||['drone','sparse'].includes(p.texture)))fail(label+': percussion needs frameArp and arpeggios/counterpoint texture.');
  const rhythmErrors=[];
  for(const field of['motifRhythm','answerRhythm','contrastRhythm']){
    try{rhythm(p[field],label+'.'+field);}catch(error){rhythmErrors.push(error.message);}
  }
  errors.push(...rhythmErrors);
  const c=p.motifContour;
  if(!Array.isArray(c)||c.length!==p.motifRhythm?.length||!c.every(n=>Number.isInteger(n)&&n>=-4&&n<=7)||c[0]!==0||new Set(c).size<3)
    fail(label+'.motifContour: write exactly '+(Array.isArray(p.motifRhythm)?p.motifRhythm.length:'one')+' integer degrees, one per motifRhythm event'+(Array.isArray(p.motifRhythm)?' ('+p.motifRhythm.join(',')+')':'')+'; the first degree is 0; use at least three different degree values within -4..7.');
  const intervals=Array.isArray(c)?c.slice(1).map((n,i)=>Math.abs(n-c[i])):[];
  if(intervals.some(n=>n>5)||intervals.filter(n=>n>=3).length>2)fail(label+'.motifContour: mostly steps, optionally one or two expressive leaps of 3-5 scale steps. Your contour '+JSON.stringify(c)+' has '+intervals.filter(n=>n>=3).length+' leaps of 3 or more (moves: '+c.slice(1).map((v,i)=>v-c[i]).join(',')+'). Keep exactly '+(Array.isArray(p.motifRhythm)?p.motifRhythm.length:'the rhythm')+' degrees.'+" Build it as a walk from 0: each next degree is the previous degree plus -2, -1, 0, 1 or 2, and at most two moves may be a leap of 3, 4 or 5.");
  if(Array.isArray(c)&&(Math.max(...c)-Math.min(...c)>8||intervals.filter(n=>n===0).length>Math.floor(intervals.length/2)))fail(label+'.motifContour: keep within eight scale steps and avoid excessive repeated notes.');
  if(p.contrastContour!==undefined){
    const b=p.contrastContour;
    if(!Array.isArray(b)||b.length!==p.contrastRhythm?.length||b[0]!==0||new Set(b).size<3||
      b.some((n,i)=>!Number.isInteger(n)||n < -4||n>7||i>0&&Math.abs(n-b[i-1])>5)||Math.max(...b)-Math.min(...b)>8)
      fail(label+'.contrastContour: write exactly '+(Array.isArray(p.contrastRhythm)?p.contrastRhythm.length:'one')+' integer degrees, one per contrastRhythm event'+(Array.isArray(p.contrastRhythm)?' ('+p.contrastRhythm.join(',')+')':'')+', a singable second cell whose first degree is 0, using at least three different degree values within -4..7 and no leap wider than five.');
  }
  if(errors.length)throw Error(errors.join('\n'));
}
function motifOf(song){
  if(song.composition?.acceptedPlan)return song.composition.acceptedPlan;
  const p=song.plan||song,legacy=p.themes?.find(t=>t.role==='room');
  if(legacy?.motif){const[r,c]=legacy.motif.split('/');return{motifRhythm:r.split(',').map(Number),motifContour:c.split(',').map(Number)};}
  return p;
}
function motifSignature(p){
  const c=p.motifContour||[],r=p.motifRhythm||[];
  return digest([r,c.map(n=>n-(c[0]||0))]);
}
function recentSummaries(songs){
  return (songs||[]).slice(-8).map(s=>{
    const song=s.song||s,p=motifOf(song);
    return{roomKey:s.roomKey,title:song.title,key:song.key,scale:song.scale,bpm:song.bpm,
      style:p.style,motifRhythm:p.motifRhythm,motifContour:p.motifContour,phraseForm:p.phraseForm,texture:p.texture,suiteForm:p.suiteForm,
      leadPatch:p.leadPatch,bassPatch:p.bassPatch,arpPatch:p.arpPatch,bassStyle:p.bassStyle,arpStyle:p.arpStyle,
      progression:p.progression,contrastProgression:p.contrastProgression,performance:p.performance};
  });
}
function statementOf(song, startBar=4){
  let units=0;const statement=[];
  for(const s of Theory.expandVoice(song.voices[0])){
    if(s.cmd)continue;
    if(units>=startBar*16&&units<(startBar+1)*16)statement.push({pitch:s.note==='REST'?null:12*(s.octave+1)+spec.keys.indexOf(s.note),duration:s.duration});
    units+=16/s.duration;if(units>=(startBar+1)*16)break;
  }
  return statement;
}
function realizedMotifSignature(song){
  const cell=statementOf(song),first=cell.find(s=>s.pitch!==null)?.pitch||0;
  return digest(cell.map(s=>[s.pitch===null?null:s.pitch-first,s.duration]));
}
function validate(raw,recent=[],revision){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('A complete structured music plan is required.');
  const invalid=[];
  for(const field of ['title','rationale'])if(typeof raw[field]!=='string'||!raw[field].trim())invalid.push({path:'$.'+field,message:'Supply nonblank text.'});
  for(const[field,choices]of Object.entries({key:spec.keys,bpm:spec.bpm,suiteForm:Object.keys(spec.suiteForms),leadPatch:spec.leadPatches,bassPatch:spec.bassPatches,arpPatch:spec.arpPatches,style:parameters.style.enum}))
    if(!choices.includes(raw[field]))invalid.push({path:'$.'+field,message:'Choose '+choices.join(', ')+'.'});
  if(invalid.length)throw Repair.invalid(invalid);
  const errors=[];
  const check=fn=>{try{fn();}catch(error){errors.push(error.message);}};
  check(()=>validateTheme(raw,'room',revision));
  if(raw.expression!==undefined)check(()=>Expression.validate(raw.expression));
  // Archived plans predate this optional palette; strict new generations include it.
  if(raw.extensions !== undefined)check(()=>Extended.validate(raw.extensions));
  if(raw.percussion === 'none' && raw.extensions && raw.extensions.transients !== 'off')errors.push('extensions.transients must be off for a drumless score.');
  const wanted=spec.suiteForms[raw.suiteForm];
  if(!Array.isArray(raw.themes)||raw.themes.length!==wanted.length||new Set(raw.themes.map(t=>t?.role)).size!==wanted.length||raw.themes.some(t=>!wanted.includes(t?.role)))
    throw Repair.invalid([{path:'$.themes',length:wanted.length,message:'Supply exactly the roles required by suiteForm, with no duplicates. Required roles: '+JSON.stringify(wanted)}]);
  for(const t of raw.themes){
    check(()=>validateTheme(t,t.role,revision));
    if(t.style!==undefined)check(()=>choice(t.style,parameters.style.enum,t.role+'.style'));
    if(!Number.isInteger(t.keyShift)||t.keyShift < -6||t.keyShift>7)errors.push(t.role+'.keyShift: -6..7 required.');
  }
  const ambienceIssue=()=>(!Array.isArray(raw.ambience)||raw.ambience.length<1||raw.ambience.length>3||new Set(raw.ambience.map(a=>a.tag)).size!==raw.ambience.length||
    raw.ambience.some(a=>!parameters.ambience[0].type.tag.enum.includes(a.tag)||typeof a.level!=='number'||!Number.isFinite(a.level)||a.level<0||a.level>1))?[{path:'$.ambience',message:'ambience: 1-3 distinct valid tags with level 0..1. Quiet layers such as 0.1 are valid.',minItems:1,maxItems:3}]:[];
  if(errors.length) {
    const issues=errors.flatMap(error=>error.split('\n')).map(message=>{
      const field=/^(\w+)\.([\w.]+): (.*)$/.exec(message);
      const need=/exactly (\d+) (?:integer )?degrees/.exec(message);
      const sized=need?{length:Number(need[1])}:{};
      if(!field)return {path:'$.'+message.split(':')[0],message,...sized};
      const index=Array.isArray(raw.themes)?raw.themes.findIndex(theme=>theme.role===field[1]):-1;
      // 'room.<field>' names the root theme; any other root object prefix (expression, extensions) keeps its own path.
      if(index<0&&field[1]!=='room'&&raw[field[1]]!==undefined&&typeof raw[field[1]]==='object')
        return {path:'$.'+field[1]+'.'+field[2],message:field[3],...sized};
      return {path:(index<0?'$':'$.themes['+index+']')+'.'+field[2],message:field[3],...sized};
    });
    // Report invalid episode rhythms in the same repair instead of discovering them on the next attempt.
    const earlyEpisodeIssues=[];
    if(revision>=Grammar.VERSION){
      for(const [index,theme] of [raw,...raw.themes].entries()){
        if(!Array.isArray(theme?.episodes))continue;
        const prefix=index===0?'$':'$.themes['+(index-1)+']';
        theme.episodes.forEach((row,i)=>{
          try{rhythm(row?.motifRhythm,'motifRhythm');}
          catch(error){earlyEpisodeIssues.push({path:prefix+'.episodes['+i+'].motifRhythm',message:error.message});}
        });
      }
    }
    throw Repair.invalid([...issues,...earlyEpisodeIssues,...ambienceIssue()]);
  }
  if(revision>=Grammar.VERSION){
    const episodeIssues=[];
    for(const [index,theme] of [raw,...raw.themes].entries()){
      try{validateEpisodes(theme,index===0?'$':'$.themes['+(index-1)+']');}
      catch(error){if(!Array.isArray(error?.issues))throw error;episodeIssues.push(...error.issues);}
    }
    if(episodeIssues.length)throw Repair.invalid([...episodeIssues,...ambienceIssue()]);
  }
  if(!Array.isArray(raw.ambience)||raw.ambience.length<1||raw.ambience.length>3||new Set(raw.ambience.map(a=>a.tag)).size!==raw.ambience.length||
    raw.ambience.some(a=>!parameters.ambience[0].type.tag.enum.includes(a.tag)||typeof a.level!=='number'||!Number.isFinite(a.level)||a.level<0||a.level>1))throw Repair.invalid([{path:'$.ambience',message:'ambience: 1-3 distinct valid tags with level 0..1. Quiet layers such as 0.1 are valid.',minItems:1,maxItems:3}]);
  for(const p of recent)if(motifSignature(raw)===motifSignature(motifOf(p.song||p)))throw Error('The room motif repeats a recent song, even ignoring transposition. Compose a different rhythmic/interval cell, not just a new key or title.');
  Diversity.check(raw,recent);
  if(motifSignature(raw)===motifSignature({motifRhythm:Theory.LEITMOTIF.rhythm,motifContour:Theory.LEITMOTIF.contour}))throw Error('Do not replace this room\'s identity with the shared Mortacia motif. Use a new motif; a lore quote can appear separately.');
  return raw;
}
function transform(contour,operation,count,step){
  choice(operation,TRANSFORMS,'development operation');
  return Theory.developContour(contour,operation,count,step);
}
function develop(raw, revision){
  const p={...raw,compositionVersion:3,preserveContourExtrema:true,...(revision?{arrangementRevision:revision}:{})};
  if(revision || raw.performance || raw.expression || Grammar.EXPRESSION_BASS.includes(raw.bassStyle) || Grammar.PROFILE_STYLES.includes(raw.style) || [raw.progression,raw.contrastProgression].some(path=>Theory.PROGRESSIONS[path].genre) ||
    !['sentence','period','arch','call_response','ostinato'].includes(raw.phraseForm))
    p.performance=structuredClone(raw.performance||Grammar.DEFAULT);
  // Select complete harmonic paths, not independent random chord roots.
  p.harmonyA=Theory.PROGRESSIONS[p.progression].A.map(String);
  p.harmonyB=Theory.PROGRESSIONS[p.contrastProgression].B.map(String);
  p.answerContour=transform(p.motifContour,p.answerTransform,p.answerRhythm.length,p.sequenceStep);
  p.contrastContour=p.performance&&raw.contrastContour?raw.contrastContour.slice():transform(p.motifContour,p.contrastTransform,p.contrastRhythm.length,-p.sequenceStep);
  if(p.performance&&raw.contrastContour)p.authoredContrastContour=raw.contrastContour.slice();
  p.themes=(raw.themes||[]).map(t=>develop({...t,themes:[]},revision));
  return p;
}
function assertScore(song){
  if(song.voices.length!==3)throw Error('Exactly three SID voices required.');
  const lengths=[];
  for(const v of song.voices){
    if((!(song.plan.grammarVersion>=Grammar.VERSION)&&v.patterns.length>250)||v.order.length>4000)throw Error('SID pattern/order memory exceeded.');
    let units=0;
    for(const index of v.order){
      const b=v.patterns[index];if(!b?.length||b.length>60)throw Error('Invalid tracker pattern.');
      let n=0;
      for(const s of b){if(s.cmd)continue;if(![1,2,4,8,16].includes(s.duration)||!['REST',...spec.keys].includes(s.note)||
        s.note!=='REST'&&(!Number.isInteger(s.octave)||s.octave<2||s.octave>5))throw Error('Invalid SID note, duration or voice range.');n+=16/s.duration;}
      if(n!==0&&n!==16)throw Error('Every musical pattern must fill one shared 16-unit bar.');units+=n;
    }
    lengths.push(units);
  }
  if(!lengths[0]||new Set(lengths).size!==1||lengths[0]!==song.plan.bars*16)throw Error('SID voices drift: unequal musical lengths.');
  // Judge the realized statement after chord snapping, not just its requested contour.
  for(const [index,theme] of song.plan.themes.entries()){
    const statement=statementOf(song,theme.startBar+(theme.sections[0]==='intro'?4:0)).filter(s=>s.pitch!==null).map(s=>s.pitch);
    const distinct = new Set(statement).size, span = statement.length ? Math.max(...statement)-Math.min(...statement) : 0;
    if(distinct<3||span<5) throw require('./generationRepair').invalid([{ path: index ? '$.themes['+(index-1)+'].motifContour' : '$.motifContour',
      message: 'Realized '+theme.role+' motif flattened after chord anchoring: pitches '+JSON.stringify(statement)+', intervals '+JSON.stringify(statement.slice(1).map((n,i)=>n-statement[i]))+', '+distinct+' distinct notes, span '+span+' semitones. Author only this contour for at least 3 distinct notes and 5 semitones; retain accepted harmony, rhythm, instruments and other movements.' }]);
  }
  return song;
}
function suiteChoices(context = {}) {
  const cotg = context.campaign === 'cotg' && !context.plane;
  return Object.keys(spec.suiteForms).filter(form => (cotg || form !== 'pilgrimage') &&
    (!(context.plane || context.portal) || spec.suiteForms[form].length > 0));
}
async function generate($, options={}) {
  const state={};
  try { return await author($,options,state); }
  catch(error) {
    const cause=error?.cause??error;
    if(cause?.name==='AbortError'||/CANCEL|ABORT|STALE/.test(cause?.code||''))throw error;
    return recover(options,state,error);
  }
}
function recover({description='',roomKey='',runId='',context={},recent=[]},{direction},error) {
  description=String(description);
  const seed=`${runId}|${roomKey}|${description}`;
  const offered=Choices.progressionsFor(styleGuide(context).genres);
  const diversity=Diversity.brief(seed,spec,recent);
  const suiteForm=context.plane||context.portal?'room_reflection':'single_theme';
  let last;
  for(let i=0;i<12;i++){
    const variant=seed+'|recovery|'+i;
    const selected=i<6&&direction?direction:Recovery.directionFor(description,variant);
    try {
      const accepted=validate(Recovery.plan({description,context,seed:variant,direction:selected,offered,
        suiteForm,roles:spec.suiteForms[suiteForm],palette:diversity.allowed}),[],Grammar.VERSION);
      const song=assertScore(Theory.arrangeSuite(develop({...accepted,contrastStyle:selected.contrastStyle},Grammar.VERSION),description,variant));
      if(i<6&&recent.some(row=>(row.song||row).composition?.realizedMotifSignature===realizedMotifSignature(song)))continue;
      const reason=require('./privateDiagnostics').clean(error?.message||error,650);
      console.warn('[SidCompositionRecovery]',JSON.stringify({runId,roomKey,stage:direction?'composition':'direction',reason}));
      return finish(song,accepted,{roomKey,runId,seed:variant,direction:selected,diversity,
        source:'procedural-recovery',recovery:{stage:direction?'composition':'direction',reason}});
    } catch(failure) { last=failure; }
  }
  throw Error('The SID recovery arrangement could not be built.',{cause:last??error});
}
async function author($,{description='',roomKey='',runId='',context={},recent=[]},state){
  description=String(description);
  const seed=`${runId}|${roomKey}|${description}`;
  const diversity=Diversity.brief(seed,spec,recent);
  const guide=styleGuide(context);
  const offered=Choices.progressionsFor(guide.genres);
  const roomHistory=recentSummaries(recent);
  const local=!!require('./gameModels').profile($.model || 'gpt-4.1-mini').local;
  const forms=suiteChoices(context);
  const localSetting=JSON.stringify({campaign:context.campaign,genre:context.genre,roomName:context.roomName,
    plane:context.plane?.name,portal:context.portal?.kind,
    aspiration:String(context.aspiration||'').slice(0,220),task:String(context.task||'').slice(0,120)});
  const direction=state.direction=await Direction.generate($,{description,context,localSetting,roomKey,runId,guide,
    parameters:local?{...DIRECTION_PARAMETERS,suiteForm:enumField(forms)}:DIRECTION_PARAMETERS,recent:roomHistory});
  if (context.plane || context.portal) await $.user`PORTAL / PLANAR SUITE WORK ORDER. This room must receive a complete, original multi-movement SID exploration suite. Choose suiteForm only from ${suiteChoices(context).join(', ')}. Use the three-voice 8580 core and optional 10582 layer.
Score the actual supplied room and realm: an arch may suggest a threshold gesture, while local terrain, inhabitants and concerns determine the body, contrast and return. Choose mode, timbres, rhythm, themes and arc; do not make every portal an identical crystalline arpeggio. Plane data takes precedence over the originating campaign's lore. For an approach room without plane data, score only the established local setting.`;
  await $.system`Compose original, coherent Commodore-64-style room music, not imitations of an existing tune. ${guide.text} Score this place and the current aspiration. A portal/planar suite work order requires a multi-movement form from its narrowed enum; ordinary rooms keep every form choice.
The proven arranger owns chord-tone anchoring, voice ranges, synchronized tracker cells, gate articulation, bass/arp execution and motif development. You compose the room's short rhythmic/scale-degree cell, harmony and explicit development enums. NEVER write assembly, every note of a ten-minute song, or prose instructions for the arranger to interpret. Rationale is display/log metadata, never executable music.
Use the nostalgic range of SID writing: modal processions, chamber counterpoint, folk dances, spare lament, driving ostinato, crystalline arpeggios and syncopated shadow grooves. Original melodies only; do not borrow a game's tune. Use the pulse and triangle patches for distinct tonal roles. Build a memorable statement, an answer and contrast from it, not random unrelated bars. A rest still occupies the shared grid.
Durations are denominators: 4=quarter=4 units, 8=eighth=2, 16=sixteenth=1. EACH rhythm totals exactly 16, 5-9 events, with at least two lengths. Contour starts at zero, mostly steps, optionally one or two leaps of 3-5 scale steps, offsets -4..7. Build it as a walk from 0: each next degree is the previous degree plus -2, -1, 0, 1 or 2, and at most two moves may be a leap of 3, 4 or 5. Each contour has exactly as many degrees as its rhythm has events. Make the first bar singable and recognizable after one hearing: a weak-beat anticipation carried across the next beat, a clear contour high point, and a landing note. Give that displaced note a distinct pitch rather than doubling the bass's pulse. The answer may return to the beat for contrast. Use a well-placed leap and stepwise recovery when the room's character calls for it; a strong stepwise cell is also valid. Let the answer echo the hook while the contrast changes its direction or rhythmic weight. Choose answer/contrast transforms ONLY from the enumerated set. They are executed directly, never parsed as sentences.
Modes: minor sorrow/resolve; Dorian noble/modal; Phrygian menace; Lydian wonder; Mixolydian communal/folk; major warmth or triumph. Key and tempo choices are honored. Choose a vetted A path and B contrast in the mode. Use the cadence to shape the story: V can leave a phrase open, V to vi can defer the answer, ii-V-I makes a decisive arrival, and IV-I or a modal turn can close without a dominant. The arranger keeps the selected phrase endings until the movement returns home. Match the chord motion to the room rather than defaulting to the same four-chord loop. Keep the motif mostly stepwise with a recognizable rhythm. Use a close transformation for the answer; reserve inversion/retrograde or fragmentation for stronger contrast.
Noise accents use short slots on voice 3 in any texture. Honor the direction's percussion choice for the room theme and decide independently how much each additional movement needs. Sparse hits mark turns and crests. Counterpoint is a delayed, harmonically re-anchored imitation. Keep the chosen bass figure recognizable across the accompaniment grooves.
Arrangement can carry a fantasy score with a simple timbral palette: a clear foreground, interlocking rhythmic parts, articulated short notes and strategically changing density. Shape the harmonic contrast toward an audible crest, then let the original hook return as a resolution. Choose the two harmonic paths for tension and release, not merely compatible chords. Do not confuse constant fast arpeggios, extra noise hits or complicated contours with better composition. Give the foreground space to be heard, and make the contrast lead somewhere before returning home. Do not reproduce melodies from reference games.
Music and environmental ambience are independently switchable layers. Compose a complete three-voice song that works without ambience, and choose 1-3 distinct ambience tags with levels from 0 to 1 (quiet layers such as 0.1 are valid). Ambience should evoke this place on its own without carrying an essential missing musical part. While both play, the ambience engine follows the song's key and movement timing; use restrained layers that leave space for the foreground.
Also choose an extensions palette for players who enable our custom emulated 10582: reed_resonance adds a woody resonator; spectral_choir a breath-shaped sacred halo; glass_halo a crystalline resonance; ember_air a restrained noisy resonance. motion is still, breath or phrase; depth is 0.15, 0.25 or 0.4; transients is off, soft or crisp. These enums drive actual 10582 registers for 8-bit levels, mute, fast burst envelopes, formant resonance and a soft output notch. This optional companion layer never replaces your melody, harmony, rhythm or the complete traditional SID arrangement. It is not stock C64 hardware. Select restraint for quiet rooms; do not add percussion via transients to a drumless score.
Choose a suiteForm appropriate to this room; it controls which extra themes are required. A single_theme score still develops for roughly ten minutes. Extra movements each have their own motif and choices; per-room SID instruments are shared across movements. Instrument palette: hollow/bright pulses and saw for urgency; flute/reed for modal or lyrical writing; plucked pulse and triangle for dance; bell/chime triangles for wonder. Do not default every song to the same key, rhythm, patch trio and suite. Return the strict Retort answer fields, no prose outside them.`;
  const expressionBrief='Choose expression for any genre. pace breathing gives gentle lifts and cadential easing, surging gives quick launches and a driving crest, elastic gives larger contrasts and slow threshold bridges. color clear_pulse uses clean triangle and pulse patches with gentle PWM, metallic_accents adds SID triangle ring against the bass at cue points, swept_pulse broadens pulse-width motion and brings a pulse forward at the crest. articulation staccato emphasizes fast attack, fast decay, low sustain and short bass/harmony gates, mixed uses that touch in contrasts, flowing preserves longer phrasing. tuning centered holds equal temperament, warm and bright apply small per-oscillator cents offsets. Choose oom_pah for alternating root/fifth and upper answers, driven_sixteenths for aggressive root/fifth/octave riffs with small gaps, or another bass pattern when the scene calls for it. Use pure triangle and pulse for melody and harmony where they suit the scene. Give short cues an opening, an answer, a rise and a clean landing.';
  await $.user`Shape ten minutes of exploration as a forward sequence. Give every movement four episodes in order: departure, development, climax, release. Each episode has its own melodic cell, groove, texture, bass rhythm, mode and key shift. Release uses keyShift 0 to reestablish the movement tonic. Stay in the same key where appropriate and choose genuinely different harmonic paths. Give each episode four ordered paths in the room theme and three in a side theme, using progressionName/A or progressionName/B. A and B refer to the four-chord paths in the harmony catalog. The arranger visits them once in order, prolonging and developing each before moving onward. Choose weight 1, 2 or 3 for the episode's relative duration. Build tension across phrases and specify a landing: the climax can be intimate or forceful, and release prepares the home motif. Use development transforms for variation and write new cells for development and climax. The first statement and final theme return remain identifiable. ${expressionBrief}`;
  await $.user`The expanded arranger executes performance choices literally. groove: straight=eighth-note flow; offbeat=spaces on downbeats; tresillo=3+3+2 accents in 4/4; clave=spacious syncopation; held_rush=held opening then faster tail; motor=sixteenth ostinato. These are NOT changes to a 6/8 time signature. harmonicRhythm two_bars holds the opening chord where there is room before the cadence; bar gives each bar its own chord slot. bassVariation answering leaves response gaps; interlock leaves weak lead onsets free. Rhythmic development: rotate moves the first event to the tail; augment_fragment doubles the first half-bar into a whole bar; diminish_repeat halves the whole cell and repeats it (only if the motif contains no sixteenths); displace delays it by an eighth; fragment_rest answers half a cell with half a bar of silence. Choose 2-4 distinct rhythm ops, not sentences. Original motif, answer and contrast still anchor the work.
Phrase cycles now differ in length: sentence/period/call_response/binary 8 bars; processional 6; asymmetric 10 (3+3+4); ostinato/rounded_binary 12; arch/rondo 16. All remain on a shared 4/4 grid. Pick a form that fits the setting, not arch in every dark room. Each extra movement also needs its own performance object. Instruments are still shared across movements. Include the required performance fields; archived plans without them use the old renderer.
This room's instrument shortlist is a deterministic rotation away from recent rooms, not a procedural replacement song. Choose leadPatch/bassPatch/arpPatch ONLY from these shortlists: ${JSON.stringify(diversity.allowed)}. The rest of the full patch list describes available sounds, not permission to ignore this rotation. Avoid simply repeating this last recipe: ${JSON.stringify(diversity.avoidLastRecipe)}. Change actual foreground, rhythm, harmonic route and phrase behavior, not merely title/key.`;
  await $.user`ROOM ${roomKey}: ${description}
Read-only setting and aspiration: ${JSON.stringify(context)}
Musical direction for this room: ${JSON.stringify(direction)}
Follow the musical direction when turning the scene into notes. The room-theme enums are fixed and the optional notes add musical nuance. The arranger applies contrastStyle in the contrasting sections. Blend the musical ideas across the remaining harmony, orchestration and motion choices.
Supported choices and suite roles: ${JSON.stringify({...spec,progressions:Object.fromEntries(Object.keys(offered).map(path=>[path,spec.progressions[path]])),style:guide.styles,leitmotif:guide.motif})}
Recent room identities to contrast with, without merely transposing: ${JSON.stringify(roomHistory)}
Provide title and a concise rationale tied to THIS room. All musical choices must use the provided enums. themes must contain exactly suiteForm's required roles (zero for single_theme).`;
  await $.user`Author contrastContour as a real second, singable cell matching contrastRhythm, starting at zero and using the same degree/leap bounds as the room motif. Keep both identities recognizable. The early-music styles use modal voice leading and give cadences breathing space. Reserve Picardy colour mainly for an appropriate Renaissance close. Rationale never changes the notes.`;
  const fixed=Object.fromEntries(DIRECTION_FIELDS.map(field=>[field,{...parameters[field],enum:[direction[field]]}]));
  const themedParameters={...parameters,...fixed,leitmotif:enumField(guide.motif),
    themes:parameters.themes.map(row=>({...row,type:{...row.type,leitmotif:enumField(guide.motif),style:enumField(guide.styles)}}))};
  const contract=Choices.create(themedParameters,seed,guide.genres,{direction},suiteChoices(context));
  const episodePaths=Object.keys(offered).flatMap(name=>['A','B'].map(part=>name+'/'+part));
  const offeredProgressionNames=Object.keys(offered);
  const episodeRhythm={type:[{type:Number,enum:[4,8,16]}],minItems:5,maxItems:9};
  const episodeSchema=count=>({type:Contracts.list({
    role:enumField(Episodes.ROLES), weight:{type:Number,enum:Episodes.WEIGHTS}, scale:enumField(spec.scales),
    keyShift:{type:Number,enum:Episodes.KEY_SHIFTS},
    paths:{type:Contracts.list({progression:enumField(offeredProgressionNames),part:enumField(['A','B'])}),minItems:count,maxItems:count},
    motifRhythm:episodeRhythm,motifContour:contourNumbers(Array.from({length:12},(_,i)=>i-4)),
    groove:enumField(Grammar.GROOVES),bassStyle:enumField(spec.bassStyles),texture:enumField(spec.textures)
  }),minItems:Episodes.ROLES.length,maxItems:Episodes.ROLES.length});
  await $.user`STRUCTURED CHOICES: Choose scale, progression, and contrastProgression as separate short enums (both progressions must support the chosen scale). Choose texture, percussion, frameArp (boolean), and extensions.transients as separate short fields (when percussion is none, extensions.transients must be off). Write motifRhythm, answerRhythm, contrastRhythm, and each episode motifRhythm as arrays of 5-9 durations from [4, 8, 16] summing to one 4/4 bar (4=4 units, 8=2 units, 16=1 unit, total=16 units, at least two distinct durations; valid examples: [4,8,8,4,4], [8,8,4,8,8,4], [4,8,8,4,8,8], [8,16,16,8,8,4,4], [4,8,16,16,8,8,4]). Match each contour array length to its rhythm array length. Write each episode's paths as distinct { progression, part } entries (no duplicates within an episode) where every progression supports that episode's scale and part is A or B.`;
  const themeRows=contract.parameters.themes.map(row=>({...row,type:{...row.type,episodes:episodeSchema(Episodes.SIDE_PATHS_PER_EPISODE)}}));
  const chosenRoles=local?spec.suiteForms[direction.suiteForm]:null;
  const roomParameters={...contract.parameters,episodes:episodeSchema(Episodes.PATHS_PER_EPISODE),
    themes:chosenRoles?{type:themeRows,minItems:chosenRoles.length,maxItems:chosenRoles.length}:themeRows,
    suiteForm:enumField(local?[direction.suiteForm]:forms),...Object.fromEntries(Object.entries(diversity.allowed).map(([field,choices])=>[field,enumField(choices)]))};
  const harmonyTable=spec.scales.map(scale=>scale+': '+Object.keys(offered).filter(name=>offered[name].modes.includes(scale)).join(', ')).join('; ');
  const harmonyGuide='HARMONY COMPATIBILITY (authoritative list for every theme, side theme and episode): '+harmonyTable+'. '+
    'For the room theme and each side theme, first choose scale, then choose BOTH progression and contrastProgression from that same scale row. '+
    'For each episode, independently choose its scale, then choose every path progression only from that episode scale row. '+
    'Each episode needs exactly '+Episodes.PATHS_PER_EPISODE+' distinct paths in the room theme and '+Episodes.SIDE_PATHS_PER_EPISODE+
    ' in a side theme; the same progression and part pair may not appear twice in one episode. '+
    'In mixolydian, mixo_march/A and western_horizon/A are the same chords; do not use both in one episode. '+
    'Each episode must introduce at least one path not used immediately before it: the first episode differs from the theme progression/A and contrastProgression/B, and later episodes differ from the previous episode. '+
    'Release episodes use keyShift 0. Before answering, check every harmony field against this table.';
  await $.user(harmonyGuide);
  const rhythmCombinations=[];
  for(let n=5;n<=9;n++)for(let q=0;q<=4;q++)for(let e=0;e<=8;e++){
    const s=n-q-e;
    if(s>=0&&4*q+2*e+s===16&&[q,e,s].filter(v=>v>0).length>=2)
      rhythmCombinations.push(n+' events: '+[q?[q+' quarter notes (4)']:null,e?[e+' eighth notes (8)']:null,s?[s+' sixteenth notes (16)']:null].filter(Boolean).join(' + '));
  }
  const rhythmRule='One 4/4 bar is exactly 16 sixteenth-note units. The values are note denominators: 4 lasts 4 units, 8 lasts 2 units, 16 lasts 1 unit. '+
    'Choose exactly one of these complete combinations, then arrange its notes in any original order: '+rhythmCombinations.join('; ')+'. '+
    'Do not add, remove or change any note after choosing the combination. The matching contour must have the same number of entries.';
  await $.user('RHYTHM COMPOSITION (applies to motifRhythm, answerRhythm, contrastRhythm and every episode motifRhythm, in the room theme and all side themes): '+rhythmRule);
  const describe=(field,description)=>({...field,description});
  roomParameters.progression=describe(roomParameters.progression,'Choose a progression compatible with this theme scale. '+harmonyTable+'.');
  roomParameters.contrastProgression=describe(roomParameters.contrastProgression,'Choose a contrast progression compatible with this theme scale. '+harmonyTable+'.');
  const describeEpisodes=episodes=>{
    const item=episodes.type[0];
    const body={...item.type,
      paths:{...item.type.paths,description:'Distinct harmonic paths, all compatible with this episode scale. '+harmonyTable+'.'},
      motifRhythm:describe(item.type.motifRhythm,rhythmRule),
      keyShift:{...item.type.keyShift,description:'Use 0 for the release episode.'}};
    return {...episodes,type:[{...item,type:body}]};
  };
  roomParameters.episodes=describeEpisodes(roomParameters.episodes);
  const rhythmFields=['motifRhythm','answerRhythm','contrastRhythm'];
  for(const field of rhythmFields)roomParameters[field]=describe(roomParameters[field],rhythmRule);
  const describeTheme=row=>({...row,type:{...row.type,
    ...Object.fromEntries(rhythmFields.map(field=>[field,describe(row.type[field],rhythmRule)])),
    progression:describe(row.type.progression,'Choose a progression compatible with this side theme scale. '+harmonyTable+'.'),
    contrastProgression:describe(row.type.contrastProgression,'Choose a contrast progression compatible with this side theme scale. '+harmonyTable+'.'),
    episodes:describeEpisodes(row.type.episodes)}});
  roomParameters.themes=Array.isArray(roomParameters.themes)?roomParameters.themes.map(describeTheme):
    {...roomParameters.themes,type:roomParameters.themes.type.map(describeTheme)};
  if(!local){
    // Every offered string is a complete 16-unit bar, matching the rhythms offered to local models.
    const cloudRhythmRule='Return one complete rhythm string from this field enum. Each string is a comma-separated list of note denominators totaling exactly 16 units. '+
      'The matching contour must have exactly one degree per note in the chosen string.';
    const motifBars=contract.bars.filter(bar=>Choices.rhythmProfile(bar).anticipations>0);
    const cloudRhythm=key=>({type:String,enum:(key==='motifRhythm'?motifBars:contract.bars).slice(),
      description:cloudRhythmRule+(key==='motifRhythm'?' Each offered motif rhythm contains an anticipation across a beat.':'')});
    const episodeRhythmChoice={type:String,enum:contract.bars.slice(),description:cloudRhythmRule};
    const constrainEpisodes=episodes=>{
      const item=episodes.type[0];
      return {...episodes,type:[{...item,type:{...item.type,motifRhythm:episodeRhythmChoice}}]};
    };
    const constrainTheme=body=>({...body,
      ...Object.fromEntries(rhythmFields.map(field=>[field,cloudRhythm(field)])),
      episodes:constrainEpisodes(body.episodes)});
    Object.assign(roomParameters,constrainTheme(roomParameters));
    const constrainRow=row=>({...row,type:constrainTheme(row.type)});
    roomParameters.themes=Array.isArray(roomParameters.themes)?roomParameters.themes.map(constrainRow):
      {...roomParameters.themes,type:roomParameters.themes.type.map(constrainRow)};
    await $.user('RHYTHM OUTPUT FORMAT: Write every motifRhythm, answerRhythm, contrastRhythm and episode motifRhythm as a single comma-separated string selected exactly from that field schema enum, not as an array. All offered rhythms are complete 16-unit bars.');
  }
  const contourRule='Start at 0 and write exactly one degree per note of the matching rhythm. The arranger moves strong beats and long notes to chord tones, which compresses narrow melodies. '+
    'Make this motif span 5 to 7 scale degrees between its lowest and highest degree, and use at least four different degrees. '+
    'Include at least one chord tone away from the tonic, such as 2, 4 or 7, or -3 or -5. Move mostly by 1 or 2 scale steps, with at most two leaps of 3 to 5. '+
    'Do not keep the whole melody within three scale degrees of its start, as in [0,1,2,1,-1]. '+
    'Examples by length: 5 notes [0,2,4,5,2]; 6 notes [0,2,4,5,3,1]; 7 notes [0,1,2,4,5,3,2]; 8 notes [0,1,2,4,5,4,2,0]; 9 notes [0,1,2,4,5,4,3,2,0]. Compose an original contour of similar breadth.';
  const describeContour=body=>({...body,motifContour:{...body.motifContour,description:contourRule}});
  if(!local){
    Object.assign(roomParameters,describeContour(roomParameters));
    const row=r=>({...r,type:describeContour(r.type)});
    roomParameters.themes=Array.isArray(roomParameters.themes)?roomParameters.themes.map(row):
      {...roomParameters.themes,type:roomParameters.themes.type.map(row)};
  }
  await $.user('MOTIF CONTOUR (room theme and every side theme): '+contourRule);
  const result=await Contracts.request($,{component:'sid-composition',context:{geoKey:roomKey,runId},parameters:local?Choices.constrainLocalTheme(roomParameters,offered,contract.bars):roomParameters,maxTokens:6400,attempts:3,
    localWork:{...LocalWork.rules(episodePaths),leading:['title','rationale','style','key','bpm','suiteForm','leadPatch','bassPatch','arpPatch','harmony','orchestration','motifRhythm','motifContour','answerRhythm','contrastRhythm','contrastContour'],
      brief:`Compose original SID music for ${roomKey}. Room: ${LocalWork.roomBrief(description)}. Setting: ${localSetting}.
Use the room's own lore. The schema gives the permitted leitmotifs and suite forms.
Musical direction: ${JSON.stringify(direction)}. The room-theme enums are fixed, and the optional notes add musical nuance. Contrast sections use contrastStyle. Each other movement can choose its own style, rhythm, harmony and percussion.
Choose exact enums from the schema. A main hook leads to departure, development, climax and release in each movement. Write each episode's motif and choose different compatible harmonic paths in the order they will sound, four for the main movement and three for side movements. Paths are progressionName/A or progressionName/B. Use weight 1, 2 or 3 for relative duration and keyShift 0 for release. Choose episode texture, groove and bass to support its role. Each contour starts at zero, degrees -4..7, with one entry per event of its 16-unit rhythm enum. Give development and climax fresh shapes. Keep accepted choices. Orchestration combines texture, percussion, framing and transients. Sparse noise accents share voice 3 in any texture. Drumless themes use transients off. developmentPath uses 2-6 transforms with no adjacent repeats. rhythmicDevelopment uses 2-4 distinct ops; diminish_repeat requires a motif without sixteenths. Suite roles: ${JSON.stringify(spec.suiteForms)}. Instruments follow the shortlist and are shared. Add 1-3 distinct ambience tags.`,
      },
    validate:value=>{
      const forms=suiteChoices(context);
      if(!forms.includes(value?.suiteForm))throw Repair.invalid([{path:'$.suiteForm',message:'Choose '+forms.join(', ')+'.'}]);
      const decoded=contract.decode(value.suiteForm==='single_theme'?{...value,themes:[]}:value);
      for(const theme of [decoded,...(Array.isArray(decoded.themes)?decoded.themes:[])]){
        if(!Array.isArray(theme.episodes))continue;
        theme.episodes=theme.episodes.map((row,i)=>{
          if(typeof row?.motifRhythm!=='string')return row;
          if(!contract.bars.includes(row.motifRhythm)){
            const prefix=theme===decoded?'$':'$.themes['+decoded.themes.indexOf(theme)+']';
            throw Repair.invalid([{path:prefix+'.episodes['+i+'].motifRhythm',message:'Choose an offered 16-unit rhythm.'}]);
          }
          return {...row,motifRhythm:row.motifRhythm.split(',').map(Number)};
        });
      }
      contract.tidyEpisodes(decoded);
      if (local) {
        for (const theme of [decoded, ...(decoded.themes || [])]) Choices.fitLocalEpisodeHarmony(theme, offered);
      }
      const accepted=validate(decoded,recent,Grammar.VERSION);
      const mismatches=DIRECTION_FIELDS.filter(field=>accepted[field]!==direction[field]);
      if(mismatches.length)throw Repair.invalid(mismatches.map(field=>({path:'$.'+field,message:field+' from musical direction: choose exactly '+direction[field]})));
      for(const theme of [accepted,...accepted.themes]){
        if(theme.style!==undefined)choice(theme.style,guide.styles,'style');
        choice(theme.leitmotif,guide.motif,'leitmotif');
        if([theme.progression,theme.contrastProgression].some(path=>!Object.hasOwn(offered,path)))throw Error('Choose harmony from the offered paths.');
        if(theme.episodes.some(episode=>episode.paths.some(path=>!episodePaths.includes(path))))throw Error('Choose episode harmony from the offered paths.');
      }
      Diversity.check(accepted,recent,diversity.allowed);
      const song=assertScore(Theory.arrangeSuite(develop({...accepted,contrastStyle:direction.contrastStyle},Grammar.VERSION),description,seed));
      if(recent.some(row=>(row.song||row).composition?.realizedMotifSignature===realizedMotifSignature(song)))
        throw Error('After chord anchoring, the melody still repeats a recent room. Change the rhythmic/interval cell, not just title or key.');
      return{accepted,song};
    }});
  if(!result.value)throw result.error??Error('No accepted SID plan was returned.');
  const {accepted,song}=result.value;
  return finish(song,accepted,{roomKey,runId,seed,direction,diversity,source:'llm-validated-plan',attempt:result.attempt});
}
function finish(song,accepted,{roomKey,runId,seed,direction,diversity,source,attempt,recovery}){
  song.ambience=structuredClone(accepted.ambience);
  song.composition={version:VERSION,source,roomKey,runId,seed,...(attempt?{attempt}:{}),...(recovery?{recovery}:{}),
    musicDirection:direction,acceptedPlan:structuredClone(accepted),diversityBrief:diversity,motifSignature:motifSignature(accepted),realizedMotifSignature:realizedMotifSignature(song),
    scoreSignature:digest(song.plan.tempo?[song.voices,song.plan.tempo]:song.voices),
    responsibilities:{...(recovery?{recovery:'seeded motif, harmonic episodes and instruments'}:
      {ai:'room motif, rhythm, modal harmony, patches, phrase form, texture, expression and development'}),
      arranger:'derived answer/contrast, voice leading, accompaniment, synchronization, articulation and tracker compilation'}};
  console.info('[SidComposition]',JSON.stringify({roomKey,title:song.title,style:accepted.style,form:accepted.suiteForm,
    motif:song.composition.motifSignature.slice(0,12),score:song.composition.scoreSignature.slice(0,12),analysis:song.analysis}));
  return song;
}
module.exports={VERSION,TRANSFORMS,parameters,validate,develop,transform,assertScore,generate,motifSignature,realizedMotifSignature,recentSummaries,suiteChoices,styleGuide};
