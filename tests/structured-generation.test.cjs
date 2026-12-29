'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Models=require('../retort/gameModels');
const T=require('../retort/modelTransport');
const C=require('../retort/generationContracts');
const S=require('../retort/structuredSchema');
const G=require('../retort/localGrammar');
const MP3=require('../retort/microscopeMP3');
const Repair=require('../retort/generationRepair');
const O=require('../retort/roomPlanOrnamentPass');
const {createRuntime}=require('../retort/gameRetort');

function fixture(id,reply){
 const sent=[];
 const create=async body=>{
   sent.push(body);
   const value=reply(body,sent.length);
   const output=typeof value==='string'?value:JSON.stringify(value);
   if(!body.stream)return {choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:output}}]};
   return (async function*(){
     if(body.tools?.length)yield {choices:[{index:0,delta:{tool_calls:[{index:0,function:{name:body.tools[0].function.name,arguments:output}}]},finish_reason:'tool_calls'}]};
     else yield {choices:[{index:0,delta:{content:output},finish_reason:'stop'}]};
   })();
 };
 const client={chat:{completions:{create}}};
 const service=Models.createModelService({clientFor:()=>({...client,models:{list:async()=>({data:[{id:'gpt-6-luna'}]})}}),localProbe:async()=>Models.catalog.filter(row=>row.local)});
 const models={...service,getLocalClient:()=>client,getClient:()=>client,getXaiClient:()=>client,getGroqClient:()=>client};
 const runtime=createRuntime({models,client,log(){}});
 service.restore(id);
 async function scoped(fn){
   const original=Models.profile,snapshot=Models.snapshot;
   Models.profile=requested=>service.profile(requested);
   Models.snapshot=()=>service.snapshot();
   try{return await service.withSnapshot(fn);}
   finally{Models.profile=original;Models.snapshot=snapshot;}
 }
 const run=fn=>scoped(()=>runtime.run(runtime.retort(async $=>{$.model=id;await $.user('Write the requested answer.');return fn($);}),null,{shouldSaveToLog:false}));
 const stream=parameters=>scoped(async()=>{
   let out='';
   for await(const chunk of T.stream({model:id,parameters,strictParameters:true,strictAnswer:true},[{role:'user',content:'Write the requested answer.'}],{models,client}))out+=chunk.contentDelta||'';
   return out;
 });
 const complete=schema=>scoped(()=>T.complete(client,{model:id,messages:[{role:'user',content:'Write the requested answer.'}],
   tools:[{type:'function',function:{name:'answer',parameters:schema}}],tool_choice:{type:'function',function:{name:'answer'}}},{models}));
 return {sent,run,stream,complete};
}
const schemaOf=body=>body.response_format?.json_schema?.schema||body.tools?.[0]?.function?.parameters;
const convert=p=>T.strictSchema(S.toJSON(C.authoringParameters(p)));
function resolve(root,node){
 if(Array.isArray(node))return node.map(n=>resolve(root,n));
 if(!node||typeof node!=='object')return node;
 if(node.$ref)return resolve(root,root.$defs[node.$ref.split('/').pop()]);
 return Object.fromEntries(Object.entries(node).filter(([k])=>k!=='$defs').map(([k,v])=>[k,k==='properties'?Object.fromEntries(Object.entries(v).map(([name,ch])=>[name,resolve(root,ch)])):resolve(root,v)]));
}

test('local and cloud structured requests preserve declared schema constraints',async()=>{
 const parameters={
   title:C.nonblankText(),
   group:{
     count:{type:Number,minimum:1,maximum:4},
     tags:{type:[String],minItems:2,maxItems:3},
     mood:C.choice(['calm','bright'])
   },
   scale:G.attach({type:Number,minimum:0.5,maximum:1.4},{kind:'numbers',values:[0.5,1,1.4]})
 };
 const answer={title:'Bell tower',group:{count:2,tags:['bell','river'],mood:'calm'},scale:1};
 for(const id of ['dory2.0-4b','dory2.0-4b-mp3-struct','qwen3.5-4b','gpt-6-luna']){
   const f=fixture(id,()=>answer);
   const result=await f.run($=>C.request($,{component:'test-constraints-'+id,parameters,strictAnswer:true}));
   assert.deepEqual(result.value,answer,id+' '+(result.error?.message||''));
   const wire=schemaOf(f.sent[0]),s=resolve(wire,wire);
   assert.equal(s.additionalProperties,false);
   assert.deepEqual(s.required,['title','group','scale']);
   if(id==='gpt-6-luna')assert.equal(s.properties.title.minLength,1);
   else assert.equal(s.properties.title.pattern,G.PATTERNS.plainText);
   const g=s.properties.group;
   assert.deepEqual(g.required,['count','tags','mood']);
   assert.equal(g.additionalProperties,false);
   assert.equal(g.properties.count.minimum,1);
   assert.equal(g.properties.count.maximum,4);
   assert.equal(g.properties.tags.minItems,2);
   assert.equal(g.properties.tags.maxItems,3);
   assert.deepEqual(g.properties.mood.enum,['calm','bright']);
   if(id==='gpt-6-luna')assert.equal(s.properties.scale.enum,undefined);
   else assert.deepEqual(s.properties.scale.enum,[0.5,1,1.4]);
 }
 const nested=T.strictSchema({type:'object',properties:{optional:{type:['object','null'],properties:{a:{type:'string'}},required:['a']}},required:['optional']});
 assert.equal(nested.properties.optional.additionalProperties,false);
 assert.deepEqual(nested.properties.optional.required,['a']);
});

test('local structured streams and completions reject leaked compression glyphs and retry in plain English',async()=>{
 for(const id of ['dory2.0-4b','dory2.0-4b-mp3-struct']){
   const f=fixture(id,(body,n)=>n===1?{caption:'A band of stone世 north wallụ entrance.',title:'Entrance'}:{fix_0:'A band of stone on the north wall of the entrance.'});
   const result=await f.run($=>C.request($,{component:'test-glyph-'+id,parameters:{caption:C.nonblankText(),title:C.nonblankText()},strictAnswer:true}));
   assert.equal(result.value?.caption,'A band of stone on the north wall of the entrance.',id+' '+(result.error?.message||''));
   assert.equal(f.sent.length,2);
   assert.match(JSON.stringify(f.sent[0].messages),/Output standard plain English UTF-8 text/);
   assert.match(JSON.stringify(f.sent[1].messages),/leaked compression glyphs/);
 }
 const parameters={caption:C.nonblankText()};
 const schema=convert(parameters);
 for(const mode of ['stream','complete']){
   const f=fixture('dory2.0-4b',()=>({caption:'A friezeっ carved hands.'}));
   await assert.rejects(()=>mode==='stream'?f.stream(parameters):f.complete(schema),e=>e.code==='MODEL_SCHEMA'&&e.issues?.[0]?.path==='$.caption');
   assert.match(JSON.stringify(f.sent[0].messages),/NEVER emit ~MP3 shorthand symbols/);
 }
 assert.deepEqual(MP3.leakedGlyphIssues({text:'The keeper’s café — a quiet “sanctuary”.'}),[]);
 assert.deepEqual(MP3.leakedGlyphIssues({symbol:'Ω'},{type:'object',properties:{symbol:{type:'string',enum:['Ω']}}}),[]);
 assert.equal(MP3.leakedGlyphIssues({text:'Below ử the ceiling and ~MP3.'}).length,1);
 const body=MP3.appendPlainInstruction({messages:[{role:'user',content:'Write.'}]});
 assert.deepEqual(MP3.appendPlainInstruction(body),body);
 const cloud=fixture('gpt-6-luna',()=>({caption:'A quiet sanctuary.'}));
 await cloud.run($=>C.request($,{component:'test-cloud-plain',parameters,strictAnswer:true}));
 assert.ok(!JSON.stringify(cloud.sent[0].messages).includes(MP3.PLAIN_TEXT_INSTRUCTION));
});

function ornamentFixture(){
 const suite=require('../retort/genreAssetPolicy').architecturalSuite({architecture:'temple',source:{roomName:'Sanctum'}},null);
 const v=suite.ornamentVocabulary;
 const rooms=[{role:'entrance'},{role:'hall'},{role:'sanctuary'}];
 const molding=(label,description)=>({roomIndex:0,placementRole:'cornice_band',kind:'molding',surface:'wall',format:'mural',carvingStyle:v.carvingStyles[0],pigments:'ochre',label,description,motifs:['bells']});
 const items=[
   molding('The Plinth Hands','A carved band shows hands holding a white plinth.'),
   molding('>','A carved band shows pilgrims carrying bronze bells.'),
   {roomIndex:2,placementRole:'focal_medallion',kind:'mosaic',surface:'floor',format:'mural',mosaicPattern:v.mosaicPatterns[0],mosaicShape:v.mosaicShapes[0],pigments:'lapis',label:'Moonlit River',description:'Blue tiles trace the river beneath the sanctuary.',motifs:['river']},
   molding('>','A carved band shows moonlight beneath the vaulted ceiling.'),
   {roomIndex:2,placementRole:'shrine_backdrop',kind:'fresco',surface:'wall',format:'mural',aspectRatio:2,pigments:'vermilion',label:'Keepers at Dawn',description:'Three bell keepers watch the dawn through a narrow sanctuary window.',motifs:['dawn']}
 ];
 const parameters={ornaments:{type:C.list(O.itemParameters(v,rooms.length)),minItems:1,maxItems:8}};
 return {items,parameters,rooms};
}

test('ornament repair names taken titles and requires distinct contextual corrections',async()=>{
 const {items,parameters,rooms}=ornamentFixture();
 const s=convert(parameters).properties.ornaments.items;
 assert.equal(s.properties.label.minLength,1);
 assert.equal(s.properties.description.minLength,1);
 assert.equal(s.properties.motifs.items.minLength,1);
 assert.match(s.properties.label.description,/unique/i);
 const g=fixture('dory2.0-4b',(body,n)=>{
   if(n===1)return {ornaments:items.map(item=>Object.fromEntries(Object.keys(s.properties).map(k=>[k,item[k]??null])))};
   if(n===2)return {fix_0:'The Plinth Hands',fix_1:'The Plinth Hands'};
   return {fix_0:'Pilgrim Bells',fix_1:'Moonlight Under the Vault'};
 });
 const result=await g.run($=>C.request($,{component:'test-ornament-repair',parameters,validate:value=>{O.validateAuthoredOrnaments(value.ornaments,{rooms});return value;}}));
 assert.ok(result.value,result.error?.message);
 assert.equal(result.value.ornaments[0].label,'The Plinth Hands');
 assert.deepEqual(result.value.ornaments.map(x=>x.label),['The Plinth Hands','Pilgrim Bells','Moonlit River','Moonlight Under the Vault','Keepers at Dawn']);
 assert.equal(g.sent.length,3);
 const prompt=JSON.stringify(g.sent[1].messages);
 assert.match(prompt,/UNIQUENESS/);
 assert.match(prompt,/Every fix_N key/);
 assert.match(prompt,/alreadyAccepted/);
 assert.match(prompt,/Moonlit River/);
 assert.match(prompt,/pilgrims carrying bronze bells/);
 const repair=schemaOf(g.sent[1]);
 assert.deepEqual(Object.keys(repair.properties),['fix_0','fix_1']);
 assert.match(repair.properties.fix_0.description,/distinct/i);
 assert.equal(g.sent.length,3);
});

test('living-region resident repairs list retained goal objects and resident context',()=>{
 const L=require('../retort/livingRegionAuthoring');
 const stage={id:'residents',slots:[{community:'north'},{community:'south'},{community:'east'}],collections:{}};
 const raw={residents:[
   {name:'Mara',goalItem:'bronze bell',residentAction:'ring the morning bell'},
   {name:'Iven',goalItem:'bronze bell',residentAction:'repair the river lock'},
   {name:'Sela',goalItem:'bronze bell',residentAction:'light the eastern watchtower'}
 ]};
 const text=L.repairPrompt(stage,{setting:{}},{communities:[],residents:[]},raw,[
   {collection:'residents',index:1,field:'goalItem',problem:'Duplicate goalItem'},
   {collection:'residents',index:2,field:'goalItem',problem:'Duplicate goalItem'}
 ]);
 assert.match(text,/Already taken goalItem values \(DATA\): \["bronze bell"\]/);
 assert.match(text,/Iven/);assert.match(text,/Sela/);
 assert.match(text,/different from every other goalItem returned in this repair response/);
 const plan=Repair.prepare({residents:C.list({name:String,goalItem:String}),title:String},
   {residents:raw.residents,title:'Region'},[
     {path:'$.residents[1].goalItem',message:'Duplicate goalItem.'},
     {path:'$.residents[2].goalItem',message:'Duplicate goalItem.'}
   ]);
 const info=JSON.parse(JSON.stringify(Repair.instructions(plan)));
 assert.deepEqual(info.uniqueness.taken.goalItem.alreadyAccepted,['bronze bell']);
 assert.equal(info.uniqueness.fields[0].context.name,'Iven');
});

test('SpriteSpec uses a complete native structured schema',async()=>{
 const Sprite=require('../retort/characterSpriteContract');
 for(const compact of [false,true]){
   const s=convert(Sprite.parameters(compact));
   assert.deepEqual(s.required,['palette','parts','pose','design','notes']);
   for(const key of ['palette','parts','design']){
     assert.equal(s.properties[key].additionalProperties,false);
     assert.deepEqual(s.properties[key].required,Object.keys(s.properties[key].properties));
   }
   const answer={
     palette:Object.fromEntries(Object.keys(s.properties.palette.properties).map(k=>[k,'#334455'])),
     parts:Object.fromEntries(Object.entries(s.properties.parts.properties).map(([k,v])=>[k,v.enum[0]])),
     pose:s.properties.pose.enum[0],
     design:Object.fromEntries(Object.entries(s.properties.design.properties).map(([k,v])=>[k,v.minimum])),
     notes:'A hooded ranger carries a long bow.'
   };
   const f=fixture('dory2.0-4b',(body,n)=>n===1?{...answer,design:{...answer.design,head_size:99}}:{fix_0:answer.design.head_size});
   const result=await f.run($=>Sprite.generate($,{compact}));
   assert.deepEqual(result,answer);
   assert.equal(f.sent.length,2);
   assert.equal(f.sent[0].response_format.type,'json_schema');
 }
 const source=require('fs').readFileSync(require.resolve('../retort/retortWithUserInput'),'utf8');
 const start=source.indexOf('async function generateCharacterSpriteSpecWithRetort');
 const end=source.indexOf('function extractAndParseJson',start);
 const fn=source.slice(start,end);
 assert.equal((fn.match(/characterSpriteContract/g)||[]).length,2);
 assert.ok(!fn.includes('maxTokens: 600'));
});

test('local SID grammar ties progressions to scales and restricts rhythms and developments',async()=>{
 const Choices=require('../retort/sidCompositionChoices');
 const Sid=require('../retort/sidComposition');
 const offered=Choices.progressionsFor(Sid.styleGuide().genres);
 const scales=[...new Set(Object.values(offered).flatMap(p=>p.modes))];
 const names=Object.keys(offered);
 const bars=Choices.rhythmChoices('test');
 const ops=require('../retort/sidMusicGrammar').RHYTHMIC_OPS;
 const fields=Choices.constrainLocalTheme({
   scale:C.choice(scales),progression:C.choice(names),contrastProgression:C.choice(names),
   motifRhythm:{type:[{type:Number,enum:[4,8,16]}],minItems:5,maxItems:9},
   performance:{harmonicRhythm:C.choice(['bar','two_bars']),rhythmicDevelopment:{type:[C.choice(ops)],minItems:2,maxItems:4}},
   episodes:C.list({scale:C.choice(scales),motifRhythm:{type:[{type:Number,enum:[4,8,16]}],minItems:5,maxItems:9},
     paths:C.list({progression:C.choice(names),part:C.choice(['A','B'])})})
 },offered,bars);
 const cloud=convert(fields);
 assert.equal(cloud.anyOf,undefined);
 assert.deepEqual(cloud.properties.performance.required,['harmonicRhythm','rhythmicDevelopment']);
 const f=fixture('dory2.0-4b',()=>'{}');
 await assert.rejects(()=>f.stream(fields));
 const wire=schemaOf(f.sent[0]);
 const expanded=resolve(wire,wire);
 assert.ok(expanded.anyOf?.length>1);
 for(const branch of expanded.anyOf){
   const scale=branch.properties.scale.enum[0];
   const compatible=names.filter(n=>offered[n].modes.includes(scale));
   assert.deepEqual(branch.properties.progression.enum,compatible);
   assert.deepEqual(branch.properties.contrastProgression.enum,compatible);
   const episode=branch.properties.episodes.items;
   assert.ok(episode.anyOf?.length>1);
   for(const e of episode.anyOf){
     const es=e.properties.scale.enum[0];
     assert.deepEqual(e.properties.paths.items.properties.progression.enum,names.filter(n=>offered[n].modes.includes(es)));
   }
   assert.equal(branch.additionalProperties,false);
   const rhythms=branch.properties.motifRhythm.enum;
   assert.ok(rhythms.length>0);
   for(const row of rhythms)assert.equal(row.reduce((sum,n)=>sum+16/n,0),16);
   assert.deepEqual(branch.properties.performance.properties.harmonicRhythm.enum,['bar','two_bars']);
   for(const row of branch.properties.performance.properties.rhythmicDevelopment.enum){
     assert.ok(row.length>=2&&row.length<=4);
     assert.equal(new Set(row).size,row.length);
   }
 }
});

test('room descriptions request concise prose without adding a token cap on retry',async()=>{
 const Room=require('../retort/roomDescription');
 const prompt=Room.creationPrompt({name:'Sanctum',coordinates:'1,0,0',description:'A stone sanctuary.'},'',true);
 assert.match(prompt,/3–5 short paragraphs/i);
 let calls=0;const prompts=[];
 const $= {user:async(parts,...values)=>{prompts.push(Array.isArray(parts)?parts.map((p,i)=>p+(values[i]??'')).join(''):String(parts));},
   assistant:{generation:async options=>{
     calls++;
     if(calls===1)throw Object.assign(Error('Output limit reached.'),{code:'MODEL_OUTPUT_LIMIT'});
     assert.equal(options.maxTokens,undefined);
     return {content:JSON.stringify({description:'A quiet sanctuary stands beside the river.'})};
   }}};
 const result=await C.request($,{component:'test-room-concise',parameters:{description:C.nonblankText()}});
 assert.ok(result.value,result.error?.message);
 assert.match(prompts.join('\n'),/previous answer did not finish/);
 assert.doesNotMatch(prompts.join('\n'),/no character-count or word-count limit/);
});

test('local wire grammar prevents compression glyphs and enforces sprite numeric ranges',async()=>{
 const Sprite=require('../retort/characterSpriteContract');
 const f=fixture('dory2.0-4b',()=>'{}');
 await assert.rejects(()=>f.stream(Sprite.parameters()));
 const wire=schemaOf(f.sent[0]);
 const expanded=resolve(wire,wire);
 assert.deepEqual(expanded.properties.design.properties.torso_width.enum,[2,3,4,5,6,7,8]);
 assert.equal(expanded.properties.notes.pattern,G.PATTERNS.plainText);
 assert.equal(expanded.properties.palette.properties.primary.pattern,'^#[0-9a-fA-F]{6}$');
 assert.ok(expanded.properties.pose.enum.length>0);

 const {parameters}=ornamentFixture();
 const cloud=fixture('gpt-6-luna',()=>'{}');
 await assert.rejects(()=>cloud.stream(parameters));
 assert.ok(!JSON.stringify(schemaOf(cloud.sent[0])).includes('plainTitle'));
 const local=G.plainText(G.expand(convert(parameters)));
 assert.equal(resolve(local,local).properties.ornaments.items.properties.label.pattern,G.PATTERNS.plainTitle);
 assert.equal(resolve(local,local).properties.ornaments.items.properties.text.anyOf[1].type,'null');
});
