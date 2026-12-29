'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const A=require('../assets/dialogueAudience'),I=require('../assets/dungeonInhabitants'),N=require('../retort/holodekNarration'),Work=require('../retort/holodekRoomWork');
const cast=[{name:'Ivrin Sablewing',partyMember:false,allegiance:'Friendly',race:'Ash-moth spirit',activity:'Recites remembered names.'},
  {name:'Tavren Oruul',partyMember:false,allegiance:'Neutral'},
  {name:'Keshta Vell',partyMember:true,allegiance:'Friendly'},
  {name:'Ashfang',partyMember:false,allegiance:'Hostile'}];
const roster=cast.map(a=>({...a,type:a.partyMember?'npc':'monster',hp:20}));
async function generate({input='Ask Ivrin about the name carried for centuries',speakers=[],audible=cast.map(a=>a.name),line,personalMemories=[],
  speech={},policy,characters=cast,replyOnly=false,prose='Ivrin pauses his recitation and turns toward you.'}={}){
  const calls=[],before=Work.request;
  Work.request=async(_$,component,parameters,brief,validate)=>{
    calls.push({component,parameters,brief});
    if(component==='story-scene')return validate({prose,speakers:[...speakers]});
    if(component==='npc-live-speech'){
      const name=JSON.parse(brief.match(/Write ONLY ("(?:[^"\\]|\\.)*")'s complete reply/)[1]);
      return validate({action:'looks toward you.',line:typeof line==='function'?line(name):line||'The name is Elreth. I have carried it since the storm took my roost.',
        remember:'',recipient:'PC',attention:'addressing',...speech});
    }
    return validate({lines:['A future alternative, not a reply now.','Another future alternative, not a reply now.']});
  };
  try{
    const result=await N.generate({},{consoleText:'Room Name: Ruined Temple Entrance\nRoom Description: A roofed chamber.',
      userInput:input,characters,audibleNames:audible,responseAudience:policy,replyOnly,personalMemories,location:null});
    const effective=policy||A.resolve(input,roster,audible);
    return{result,calls,parsed:I.extractDialogue(result.content,cast.map(a=>a.name),{audibleNames:audible,responsePolicy:effective})};
  }finally{Work.request=before;}
}
test('the exact Ivrin question gets actual speech even when the scene planner selects nobody',async()=>{
  const policy=A.resolve('Ask Ivrin about the name carried for centuries',roster,cast.map(a=>a.name));
  assert.deepEqual(policy.responders,['Ivrin Sablewing']);
  const {parsed,calls}=await generate({policy});
  assert.equal(parsed.dialogue.length,1);assert.equal(parsed.dialogue[0].speaker,'Ivrin Sablewing');
  assert.match(parsed.dialogue[0].line,/Elreth/);assert.match(parsed.content,/Ivrin Sablewing.*"The name is Elreth/s);
  assert.deepEqual(calls.map(c=>c.component),['story-scene','npc-live-speech','npc-reply-cache']);
  const live=calls.find(c=>c.component==='npc-live-speech');assert.match(live.brief,/REQUIRED DIRECT REPLY/);
  assert.deepEqual(live.parameters.recipient.enum,['PC']);assert.deepEqual(live.parameters.attention.enum,['addressing','question']);
  assert.equal(A.missingResponses(policy,parsed.dialogue).length,0);
});

test('the logged room question leads the live reply even when no listener was selected', async () => {
  const input = 'Ask, "What news of Hades?"';
  const reply = 'A ferryman says the lower crossing has closed. I have heard nothing from the city itself.';
  const { parsed, calls } = await generate({ input, line: reply, audible: ['Tavren Oruul'] });
  assert.deepEqual(parsed.dialogue.map(({ speaker, line }) => ({ speaker, line })), [{ speaker: 'Tavren Oruul', line: reply }]);
  assert.deepEqual(calls.map(call => call.component), ['story-scene', 'npc-live-speech', 'npc-reply-cache']);
  assert.match(calls[0].brief, /For a room or group address, select a relevant listener/);
  assert.doesNotMatch(calls[0].brief, /Show greetings/);
  const live = calls[1].brief;
  assert.ok(live.includes(`REQUIRED DIRECT REPLY: Latest player command (data): ${JSON.stringify(input)}.`));
  assert.ok(live.indexOf('SPEECH BOUNDARY:') < live.indexOf('REQUIRED DIRECT REPLY:'));
  assert.match(live, /Leave out greetings, introductions and descriptions of your duties unless they answer the player/);
});

test('local speech and future replies use the older voice direction and the speaker’s witnessed exchange',async t=>{
  const models=require('../retort/gameModels'),prior=models.current().id;
  t.after(()=>models.restore(prior));
  models.restore('dory2.0-4b');
  const personalMemories=[
    {name:'Ivrin Sablewing',memories:[{id:'shared-promise',excerpt:'Keshta asked me to return Elreth’s token.'}]},
    {name:'Tavren Oruul',memories:[{id:'private-fact',excerpt:'I hid the copper ledger.'}]}
  ];
  const {calls}=await generate({personalMemories});
  const live=calls.find(call=>call.component==='npc-live-speech').brief;
  const cache=calls.find(call=>call.component==='npc-reply-cache').brief;
  assert.match(live,/develop their response to the party over time/);
  assert.match(cache,/Write afterthoughts, concerns, questions or practical observations/);
  for(const prompt of [live,cache]){
    assert.match(prompt,/asked me to return Elreth/);
    assert.doesNotMatch(prompt,/copper ledger/);
  }
});
test('direct-address enforcement also works for a companion without social or recruitment options',async()=>{
  const {parsed}=await generate({input:'Ask Keshta about the carving',line:'The carving preserves a promise, not a command.'});
  assert.deepEqual(parsed.dialogue.map(r=>r.speaker),['Keshta Vell']);
});
test('a hostile answers in character without gaining consent, dealing damage or changing the saved cast',async()=>{
  const before=JSON.stringify(cast),{parsed,calls}=await generate({input:'Tell Ashfang to stand aside',line:'No. Come closer and I will tear you apart.'});
  assert.deepEqual(parsed.dialogue.map(r=>r.speaker),['Ashfang']);assert.match(parsed.dialogue[0].line,/tear you apart/);
  assert.equal(JSON.stringify(cast),before);assert.match(calls.find(c=>c.component==='npc-live-speech').brief,/do not invent an attack result/);
});
test('a non-speaking creature can make an audible warning, not acquire invented language',async()=>{
  const {parsed}=await generate({input:'Speak to Ashfang',line:'Hrrrr!'});assert.equal(parsed.dialogue[0].line,'Hrrrr!');
});
test('an addressed group gets one responder rather than a whole-room chorus',async()=>{
  const {parsed}=await generate({input:'Ask the residents about the names'});
  assert.equal(parsed.dialogue.length,1);assert.equal(parsed.dialogue[0].speaker,'Ivrin Sablewing');
  const selected=await generate({input:'Ask the residents about the names',speakers:['Tavren Oruul']});
  assert.deepEqual(selected.parsed.dialogue.map(r=>r.speaker),['Tavren Oruul']);
});
test('every explicitly named reachable recipient answers and unrelated companions stay quiet',async()=>{
  const {parsed}=await generate({input:'Ask Ivrin and Tavren about the carving'});
  assert.deepEqual(parsed.dialogue.map(r=>r.speaker),['Ivrin Sablewing','Tavren Oruul']);
});
test('an unavailable addressee never becomes a distant reply or a substitute companion',async()=>{
  const {parsed,calls}=await generate({audible:['Keshta Vell'],prose:'Ivrin cannot hear you from here.'});
  assert.deepEqual(parsed.dialogue,[]);assert.deepEqual(calls.map(c=>c.component),['story-scene']);
});
test('ordinary exploration is still permitted to have no dialogue',async()=>{
  const {parsed,calls}=await generate({input:'Look at the carving'});
  assert.deepEqual(parsed.dialogue,[]);assert.equal(calls.length,1);
});
test('a personal question echoed by the model uses its authored first-person thought in the same response',async()=>{
  const focus='I miss the arguments I used to have with my aunt about bell designs.';
  const {parsed,calls}=await generate({input:'Ask Ivrin, "What is on your mind?"',line:'What is on your mind?',speech:{focus,remember:'not actually spoken'}});
  assert.equal(parsed.dialogue[0].line,focus);
  assert.equal(parsed.dialogue[0].remember,undefined);
  assert.deepEqual(calls.map(c=>c.component),['story-scene','npc-live-speech','npc-reply-cache']);
});
test('a malformed gesture cannot introduce sensory filler after a personal reply',async()=>{
  const thought='My sister taught me to choose honesty over an easy excuse.';
  const characters=cast.map(actor=>actor.name==='Ivrin Sablewing'?{...actor,background:{conversationTopics:[{topic:'relationship',subject:'His sister’s lesson',detail:thought}]},previous:[thought]}:actor);
  const {parsed}=await generate({characters,replyOnly:true,input:'Ask Ivrin what is on your mind',line:'The noise is too loud. I can hear the wind.',speech:{action:'looks away. "The smell of rust is getting worse."',focus:'personal planning'}});
  assert.deepEqual(parsed.dialogue.map(r=>r.line),[thought]);
  assert.doesNotMatch(parsed.content,/smell of rust|noise is too loud/);
});
test('every model receives the same personal voice direction and a cache can carry forward a just-spoken concern',async t=>{
  const Models=require('../retort/gameModels'),prior=Models.current().id;
  t.after(()=>Models.restore(prior));
  const characters=cast.map(actor=>actor.name==='Ivrin Sablewing'?{...actor,background:{history:'His aunt taught him to mend cracked bells.',motivation:'Choose whether to return the bell to its rightful keeper.',voice:'Dry humor; short questions.'},previous:['I never could tune the third bell.']}:
    actor.name==='Tavren Oruul'?{...actor,background:{history:'A private childhood on a floating barge.',motivation:'Learn to cook for her own enjoyment.',voice:'Cheerful exaggeration.'}}:actor);
  const reply='I promised my aunt I would return the bell. I am still arguing with myself.';
  for(const model of ['qwen3.5-2b','qwen3.5-4b','qwen3.5-9b','qwen3.5-hybrid','gpt-6-luna','grok-4.20-0309-non-reasoning','holodek-1']){
    Models.restore(model);
    const {calls,parsed}=await generate({input:'Ask Ivrin what is on your mind',characters,line:reply});
    assert.deepEqual(parsed.dialogue.map(row=>row.speaker),['Ivrin Sablewing']);
    assert.deepEqual(calls.map(row=>row.component),['story-scene','npc-live-speech','npc-reply-cache']);
    const live=calls[1].brief,cache=calls[2].brief;
    assert.ok(calls[1].parameters.focus);assert.ok(calls[2].parameters.angles);
    assert.doesNotMatch(live,/A roofed chamber/);assert.match(live,/This is a personal inquiry/);
    for(const brief of [live,cache]){
      assert.match(brief,/Dry humor; short questions/);assert.match(brief,/rightful keeper/);
      assert.match(brief,/tastes, opinions, loyalties/);assert.match(brief,/No obligation to disclose a secret, create a dilemma or offer work/);
      assert.doesNotMatch(brief,/private childhood on a floating barge/);
    }
    assert.match(cache,/I promised my aunt I would return the bell/);
    assert.match(cache,/I never could tune the third bell/);
    assert.match(cache,/different conversational purpose/);
  }
});
test('local opening cannot publish unspawned Kaelen or Elara when the permitted cast is empty',async t=>{
  const models=require('../retort/gameModels'),prior=models.current().id,before=Work.request;
  t.after(()=>{models.restore(prior);Work.request=before;});
  const calls=[];
  Work.request=async(_$,component,parameters,brief,validate)=>{
    calls.push(component);
    assert.match(brief,/ZERO nearby speakers/);
    return validate({prose:'Ash drifts across the stone floor.\n\nA man steps into your periphery. "My name is Kaelen."\n\nBeside him Elara holds a shard.',speakers:[]});
  };
  for(const id of ['qwen3.5-9b','qwen3.5-4b','qwen3.5-2b','qwen3.5-hybrid']){
    models.restore(id);
    const result=await N.generate({},{consoleText:'Room Name: Ruined Temple Entrance\nRoom Description: A roofed chamber.',initialArrival:true,enteringRoom:true,characters:cast,audibleNames:[],location:null});
    assert.match(result.content,/Ash drifts/);assert.doesNotMatch(result.content,/Kaelen|Elara|shard/);
  }
  assert.deepEqual(calls,Array(4).fill('story-scene'));
});
test('local approaching residents authors a contextual exchange in one request',async t=>{
  const models=require('../retort/gameModels'),prior=models.current().id,before=Work.request;
  t.after(()=>{models.restore(prior);Work.request=before;});
  models.restore('qwen3.5-hybrid');
  const calls=[];
  const characters=[{...cast[0],background:{voice:'Dry understatement.',history:'I taught my sister to write names in brass.',
    motivation:'Keep the last promise to my sister.',conversationTopics:[{topic:'relationship',subject:'My sister'}]}},...cast.slice(1)];
  Work.request=async(_$,component,parameters,brief,validate)=>{
    calls.push(component);assert.equal(component,'npc-encounter');
    assert.match(brief,/player has just come within speaking distance/);assert.match(brief,/Ivrin Sablewing.*Tavren Oruul/);
    assert.match(brief,/Recites remembered names/);assert.doesNotMatch(brief,/A roofed chamber/);
    assert.match(brief,/Dry understatement/);assert.match(brief,/taught my sister to write names in brass/);
    return validate({scene:'The two residents pause their conversation.',turns:[{speaker:'Ivrin Sablewing',recipient:'Tavren Oruul',action:'turns to Tavren.',line:'You still owe me an answer about that name.',attention:'passing'},{speaker:'Tavren Oruul',recipient:'PC',action:'looks toward you.',line:'Later, Ivrin. Hello, traveler. Can we help you?',attention:'question'}],
      replies:[{speaker:'Ivrin Sablewing',lines:['My sister taught me to recognize the old brass signatures.']},{speaker:'Tavren Oruul',lines:['She usually made me carry the tools. I never learned the lettering.']}]});
  };
  const result=await N.generate({},{consoleText:'Room Name: Ruined Temple Entrance\nRoom Description: A roofed chamber.',userInput:'Approach Ivrin Sablewing, Tavren Oruul',encounter:true,
    characters,audibleNames:['Ivrin Sablewing','Tavren Oruul'],requiredSpeakers:['Ivrin Sablewing','Tavren Oruul'],location:null});
  const parsed=I.extractDialogue(result.content,cast.map(a=>a.name),{audibleNames:['Ivrin Sablewing','Tavren Oruul']});
  assert.deepEqual(parsed.dialogue.map(x=>x.speaker),['Ivrin Sablewing','Tavren Oruul']);
  assert.deepEqual(parsed.dialogue.map(x=>x.recipient),['Tavren Oruul','PC']);
  assert.match(parsed.content,/two residents pause their conversation/);
  assert.deepEqual(calls,['npc-encounter']);
});
test('a malformed first contact cannot deliver the logged troll monologue',async t=>{
  const models=require('../retort/gameModels'),prior=models.current().id,before=Work.request;
  t.after(()=>{models.restore(prior);Work.request=before;});
  models.restore('qwen3.5-hybrid');
  const actor={name:'Lunael Kolur',race:'Troll',allegiance:'Friendly',job:'Guardian',activity:'Guarding the entrance',partyMember:false};
  Work.request=async(_$,component,parameters,brief,validate)=>{
    assert.equal(component,'npc-encounter');assert.match(brief,/Guardian/);
    return validate({scene:'Lunael turns toward you.',turns:[{speaker:actor.name,recipient:'PC',action:'turns toward you.',attention:'passing',line:"A troll of ash and stone, though the cold stone of the gully doesn't feel quite right for a guardian, keeps her eyes on me. I've seen things worse, and worse still than what the fire of the furnace does sometimes, but a sudden, steady flicker is worth a damn more than a hundred years of cold stone without a spark."}]});
  };
  await assert.rejects(N.generate({},{consoleText:'Room Name: Ruined Temple Entrance',userInput:'Approach Lunael Kolur',encounter:true,
    characters:[actor],audibleNames:[actor.name],requiredSpeakers:[actor.name],location:null}), /Give each of.*one natural first reaction/);
});
test('contextual encounters remove a generated speaker label and enclosing quotes for every resident',async t=>{
  const models=require('../retort/gameModels'),prior=models.current().id,before=Work.request;
  t.after(()=>{models.restore(prior);Work.request=before;});
  models.restore('qwen3.5-hybrid');
  const characters=[{name:'Gieaen Rekrag',allegiance:'Friendly',partyMember:false},{name:'Arthus',allegiance:'Friendly',partyMember:false},{name:'Arthos',allegiance:'Hostile',partyMember:false}];
  const names=characters.map(row=>row.name),words=['Hello, traveler. I am Gieaen.','I am Arthus. What brings you here?','The path is closed. I am Arthos.'];
  Work.request=async(_$,component,parameters,brief,validate)=>{
    assert.equal(component,'npc-encounter');
    return validate({scene:'The three pause their work.',topic:'visitor arrival',
      turns:names.map((speaker,index)=>({speaker,recipient:'PC',action:'turns toward you.',attention:'addressing',line:`${speaker}: "${words[index]}"`})),
      replies:names.map(speaker=>({speaker,lines:['I promised the old keeper I would finish his list.']}))});
  };
  const result=await N.generate({},{consoleText:'Room Name: Ruined Temple Entrance',userInput:'Approach '+names.join(', '),encounter:true,characters,audibleNames:names,requiredSpeakers:names,location:null});
  const parsed=I.extractDialogue(result.content,names,{audibleNames:names});
  assert.deepEqual(parsed.dialogue.map(row=>[row.speaker,row.line]),names.map((name,index)=>[name,words[index]]));
  assert.doesNotMatch(parsed.content,/Gieaen Rekrag:|Arthus:|Arthos:|""/);
});
for(const speech of[{line:' '},{recipient:'Tavren Oruul'},{attention:'passing'}])test('a direct reply cannot be replaced by '+JSON.stringify(speech),async()=>{
  await assert.rejects(generate({speech}),/nonempty|actual live reply/);
});
test('the post-extraction guard ignores cached future lines when checking live replies',()=>{
  const policy=A.resolve('Ask Ivrin about the names',roster,cast.map(a=>a.name));
  assert.deepEqual(A.missingResponses(policy,[]),['Ivrin Sablewing']);
  assert.deepEqual(A.missingResponses(policy,[{speaker:'Keshta Vell',recipient:'PC',line:'A substitute answer.'}]),['Ivrin Sablewing']);
  assert.deepEqual(A.missingResponses(policy,[{speaker:'Ivrin Sablewing',recipient:'Tavren Oruul',line:'An aside.'}]),['Ivrin Sablewing']);
  assert.deepEqual(A.missingResponses(policy,[{speaker:'Ivrin Sablewing',recipient:'PC',line:'I cannot tell you that.'}]),[]);
});
test('an omitted non-local reply can be supplied without rewriting its scene or refreshing the cache again',async()=>{
  const {parsed,calls}=await generate({replyOnly:true});
  assert.deepEqual(calls.map(c=>c.component),['npc-live-speech']);
  assert.equal(parsed.dialogue[0].speaker,'Ivrin Sablewing');assert.doesNotMatch(parsed.content,/pauses his recitation/);
});
test('the production final-story route checks and supplies missing replies for every model without replacing valid narration',()=>{
  const source=fs.readFileSync('retort/retortWithUserInput.js','utf8');
  assert.ok(source.includes('DialogueAudience.missingResponses(responseAudience, spoken.dialogue)'));
  assert.ok(source.includes('replyOnly:true'));
  assert.ok(source.includes('requiredSpeakers:unanswered'));
  assert.ok(source.includes('requestedResponders:responseAudience?.responders'));
});
