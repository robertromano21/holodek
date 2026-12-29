'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../assets/dialogueAudience'),N=require('../retort/holodekNarration'),Work=require('../retort/holodekRoomWork');
const cast=[
  {name:'Sera Luthia',partyMember:false,allegiance:'Friendly'},
  {name:'Cinder Ghost',partyMember:false,allegiance:'Friendly'},
  {name:'Shadow Walker',partyMember:false,allegiance:'Friendly'}
];
const roster=cast.map(a=>({...a,type:'monster',hp:20}));
const names=cast.map(a=>a.name);

async function generate(input,{speaker=names[0],line='Welcome back. The western passage has been quiet since you left.',audible=names}={}){
  const calls=[],before=Work.request;
  Work.request=async(_$,component,parameters,brief,validate)=>{
    calls.push({component,parameters,brief});
    if(component==='story-scene')return validate({prose:'The residents turn toward you.',speakers:audible.includes(speaker)?[speaker]:[]});
    if(component==='npc-live-speech')return validate({action:'none',line,remember:'',recipient:'PC',attention:'addressing'});
    return validate({lines:['A future alternative.','Another future alternative.']});
  };
  try{
    const result=await N.generate({},{consoleText:'Room Name: Ruined Temple Entrance\nRoom Description: A roofed chamber.',
      userInput:input,characters:cast,audibleNames:audible,responseAudience:A.resolve(input,roster,audible),location:null,
      recollections:[{name:speaker,recollection:{first:'',recent:['I have not heard you.'],notes:[],player:[]}}]});
    return {result,calls};
  }finally{Work.request=before;}
}

const inputs=[
  'say "I am Mortacia."',
  'Say "greetings... it is an honor to be in the presence of the temple guardians.... tell me of new from Tartarus. I am the goddess of death back from long exile. Tartarus is my domain. I seek shelter."',
  'ask for help'
];

test('current player speech and unquoted requests for help end the live NPC prompt',async()=>{
  for(const input of inputs){
    const policy=A.resolve(input,roster,names);
    assert.equal(policy.directed,true,input);
    assert.deepEqual(policy.responders,names);
    const {calls}=await generate(input);
    const live=calls.find(c=>c.component==='npc-live-speech');
    assert.ok(live,input);
    const at=live.brief.lastIndexOf('REQUIRED DIRECT REPLY:');
    assert.ok(at>live.brief.indexOf('Most recent authored replies'),input);
    const tail=live.brief.slice(at);
    assert.ok(tail.includes('You heard the player, a different person from you.'));
    assert.ok(tail.includes('Latest player command (data): '+JSON.stringify(input)));
    assert.equal(live.brief.split('REQUIRED DIRECT REPLY:').length,2);
    assert.ok(live.brief.startsWith('Write ONLY the complete reply of the character named in the live character data. SPEECH BOUNDARY:'));
    assert.deepEqual(live.parameters.recipient.enum,['PC']);
    assert.deepEqual(live.parameters.attention.enum,['addressing','question']);
  }
});

test('logged claims of not hearing and bare self-identifications are rejected for retry',async()=>{
  for(const input of inputs){
    await assert.rejects(generate(input,{line:'I have not heard you.'}),/heard the current player communication/);
    await assert.rejects(generate(input,{line:'I am recording what I can before the door closes. I have not heard you.'}),/heard the current player communication/);
  }
  await assert.rejects(generate(inputs[0],{speaker:'Cinder Ghost',line:'I am Cinder Ghost. I am not Mortacia.'}),/only stated or denied an identity/);
  await assert.rejects(generate(inputs[2],{speaker:'Cinder Ghost',line:'I am Cinder Ghost. I am not Mortacia. I am Cinder Ghost.'}),/only stated or denied an identity/);
});

test('valid refusals, unknown information, requested introductions and exploration remain unchanged',async()=>{
  for(const line of [
    'I have heard nothing from the city itself, but you may rest here.',
    'I have not heard of you before. What brings you to this entrance?',
    'I will not help you. Leave this entrance.',
    'I am sorry. I cannot offer you shelter.'
  ]){
    const {result}=await generate(inputs[1],{line});
    assert.ok(result.content.includes(line),line);
  }
  const intro=await generate('ask "Who are you?"',{speaker:'Cinder Ghost',line:'I am Cinder Ghost.'});
  assert.ok(intro.result.content.includes('I am Cinder Ghost.'));
  const look=await generate('Look at the carving');
  assert.doesNotMatch(look.calls.find(c=>c.component==='npc-live-speech').brief,/REQUIRED DIRECT REPLY:/);
  assert.equal(A.resolve('Look at the carving',roster,names).directed,false);
  const distant=await generate('ask for help',{audible:[]});
  assert.equal(distant.calls.some(c=>c.component==='npc-live-speech'),false);
  assert.equal(A.resolve('ask to Unknown about help',roster,names).kind,'unavailable');
});
