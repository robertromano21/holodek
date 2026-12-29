'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../assets/dialogueAudience'),N=require('../retort/holodekNarration'),Work=require('../retort/holodekRoomWork');
const AntiEcho=require('../retort/dialogueAntiEcho');

const RULE="Do not repeat the player's spoken words. Do not echo names as dialogue. Output only new NPC speech and action.";
const input='say to monsters, "Greetings. I am Mortacia. Tartarus is my domain. Tell me what has transpired in my absence."';
const cast=[
  {name:'Deathly Raven',partyMember:false,allegiance:'Friendly'},
  {name:'Desert Stalker Wind Wraith',partyMember:false,allegiance:'Friendly'}
];
const roster=cast.map(a=>({...a,type:'monster',hp:20}));
const names=cast.map(a=>a.name);
const consoleText='Room Name: Ruined Temple Entrance\nRoom Description: A shattered marble archway.\nPC:\n  Mortacia\n  Female\n  Goddess';

const sceneProse='You stand in the shattered marble archway of the Ruined Temple Entrance. He pauses, his sweeping arm lifting a cloud of dust. You speak to monsters, "Greetings. I am Mortacia. Tartarus is my domain. Tell me what has transpired in my absence." Deathly Raven turns his head, his voice a low rasp, "The undead stir in the lower levels. Dantuea\'s corruption spreads."';
const ravenLine="The undead stir in the lower levels. Dantuea's corruption spreads. Arithus claims the throne.";
const stalkerLine='The temple holds what it holds. The fallen star\'s sigil still burns.';

// answers: per speaker, a queue of live-speech answers (last one repeats).
async function generate({prose=sceneProse,answers={},userInput=input}={}){
  const calls=[],before=Work.request;
  const queues=Object.fromEntries(Object.entries(answers).map(([k,v])=>[k,v.slice()]));
  Work.request=async(_$,component,parameters,brief,validate)=>{
    calls.push({component,brief});
    if(component==='story-scene')return validate({prose,interaction:'conversation',speakers:names.slice()});
    if(component==='npc-live-speech'){
      const speaker=names.find(n=>brief.includes('Write ONLY '+JSON.stringify(n)+"'s complete reply."));
      const queue=queues[speaker]||[{line:speaker===names[0]?ravenLine:stalkerLine}];
      const next=queue.length>1?queue.shift():queue[0];
      if(next instanceof Error)throw next;
      return validate({action:'none',remember:'',recipient:'PC',attention:'addressing',...next});
    }
    if(component==='npc-reply-cache')return validate({lines:['A future alternative.','Another future alternative.']});
    throw Error('Unexpected component '+component);
  };
  try{
    const result=await N.generate({},{consoleText,userInput,characters:cast,audibleNames:names,
      responseAudience:A.resolve(userInput,roster,names),location:null});
    return {result,calls};
  }finally{Work.request=before;}
}

test('anti-echo rule is present in the scene and live NPC dialogue prompts',async()=>{
  const {calls}=await generate();
  const scene=calls.find(c=>c.component==='story-scene');
  assert.ok(scene.brief.includes(RULE),'scene prompt carries the anti-echo rule');
  const live=calls.filter(c=>c.component==='npc-live-speech');
  assert.equal(live.length,2);
  for(const call of live){
    assert.ok(call.brief.includes(RULE),'live speech prompt carries the anti-echo rule');
    assert.ok(call.brief.startsWith('Write ONLY the complete reply of the character named in the live character data. SPEECH BOUNDARY:'));
  }
});

test('player spoken line repeated inside scene narration is removed, other narration kept',async()=>{
  const {result}=await generate();
  assert.ok(!result.content.includes('You speak to monsters'),'player echo sentence removed from narration');
  assert.ok(!result.content.includes('Greetings. I am Mortacia. Tartarus is my domain.'),'player words not repeated in narration');
  assert.ok(result.content.includes('You stand in the shattered marble archway of the Ruined Temple Entrance.'));
  assert.ok(result.content.includes('his sweeping arm lifting a cloud of dust.'));
  assert.ok(result.content.includes('The undead stir in the lower levels.'),'genuine scene dialogue preserved');
});

test('the NPC live prompt no longer carries the echoed player line from the scene',async()=>{
  const {calls}=await generate();
  for(const call of calls.filter(c=>c.component==='npc-live-speech')){
    const scene=call.brief.slice(call.brief.indexOf('Scene already written'));
    assert.ok(!scene.slice(0,scene.indexOf('Most recent authored replies')).includes('You speak to monsters'));
  }
});

test('name-only stub Deathly Raven "Deathly Raven" is rejected for retry',async()=>{
  await assert.rejects(generate({answers:{'Deathly Raven':[{line:'Deathly Raven'}]}}),
    error=>error.code==='NPC_NONRESPONSIVE_REPLY'&&/own name/.test(error.message));
  assert.equal(AntiEcho.isNameOnlyStub('Deathly Raven','Deathly Raven'),true);
  assert.equal(AntiEcho.isNameOnlyStub('"Deathly Raven."','Deathly Raven'),true);
});

test('verbatim and name-swapped player speech echoes are rejected for retry',async()=>{
  await assert.rejects(generate({answers:{'Desert Stalker Wind Wraith':[{line:'I am Mortacia. Tartarus is my domain. Tell me what has transpired in my absence.'}]}}),
    error=>error.code==='NPC_NONRESPONSIVE_REPLY'&&/repeated the player's spoken words/.test(error.message));
  await assert.rejects(generate({answers:{'Desert Stalker Wind Wraith':[{line:'I am Desert Stalker Wind Wraith. Tartarus is my domain. Tell me what has transpired in my absence.'}]}}),
    error=>error.code==='NPC_NONRESPONSIVE_REPLY'&&/repeated the player's spoken words/.test(error.message));
});

test('genuine new NPC speech and actions are preserved untouched',async()=>{
  const {result}=await generate();
  assert.ok(result.content.includes(ravenLine));
  assert.ok(result.content.includes(stalkerLine));
  assert.ok(!result.content.includes('Deathly Raven "Deathly Raven"'));
  for(const line of [
    'Tartarus is a hard domain, traveler. The undead stir below.',
    'I am Deathly Raven, keeper of this gate. What news do you bring?',
    'Mortacia? If you are truly the goddess, then tell me why the Sepulchra was taken.',
    'You say Tartarus is your domain. I have heard such claims before.'
  ]){
    assert.equal(AntiEcho.isPlayerEcho(line,input,'Deathly Raven','Mortacia'),false,line);
    assert.equal(AntiEcho.isNameOnlyStub(line,'Deathly Raven'),false,line);
  }
  const clean='The residents turn toward you. Dust hangs in the stagnant air.';
  assert.equal(AntiEcho.stripPlayerEchoFromProse(clean,input),clean);
});
