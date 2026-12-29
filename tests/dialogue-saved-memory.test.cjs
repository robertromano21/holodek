'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const N=require('../retort/holodekNarration'),Work=require('../retort/holodekRoomWork');
const C=require('../retort/generationContracts');
const Memory=require('../retort/dialogueMemory');

const name='Sera Luthia';
const input='say "What news from hades?"';
const bad={action:'none',focus:'I have not heard you.',line:'I have not heard you.',remember:'I have not heard you.',recipient:'PC',attention:'question'};
const good={action:'none',focus:'I know little about Hades.',line:'I do not know the latest news from Hades.',remember:'',recipient:'PC',attention:'addressing'};

function savedMemory(){
  const ledger={characters:{},recent:[]};
  const state={getDialogueMemory:()=>ledger};
  Memory.rememberDialogue(state,null,[
    {speaker:name,line:'The western gate was sealed yesterday.',remember:'I promised to keep the silver key.'},
    {speaker:name,line:'I am recording what I can before the door closes. I have not heard you.',remember:'I have not heard you.'},
    {speaker:name,line:'I have not heard you.'}
  ],'turn');
  Memory.rememberPlayerInput(state,input,[name],null);
  return JSON.parse(JSON.stringify({characters:ledger.characters,recent:ledger.recent}));
}

async function capture({saved=savedMemory(),social,playerInput=input}={}){
  const recollections=Memory.memoryContext({getDialogueMemory:()=>saved},[name],null,3000);
  const personalMemories=[{name,memories:[
    {id:'profile:1',kind:'biography',authority:'background',turn:0,excerpt:'Sera transcribes the echoes of the dead.'},
    {id:'speech:3',kind:'dialogue',authority:'statement',turn:3,speaker:name,excerpt:'I have not heard you.'},
    {id:'speech:4',kind:'dialogue',authority:'statement',turn:4,speaker:name,excerpt:'I have heard nothing from the city itself.'},
    {id:'input:4',kind:'player-input',authority:'statement',turn:4,speaker:'Mortacia',excerpt:'say "I have not heard you mention Hades."'}
  ]}];
  const before=JSON.stringify({saved,recollections,personalMemories});
  const original=Work.request;
  let live;
  Work.request=async(_$,component,parameters,brief,validate)=>{
    if(component!=='npc-live-speech')throw Error('Unexpected component '+component);
    live={brief,validate};
    return validate({...good,...(social?{socialAction:'none',playerInvited:false}:{})});
  };
  try{
    await N.generate({},{consoleText:'Room Name: Ruined Temple Entrance\nRoom Description: A roofed chamber.',
      userInput:playerInput,characters:[{name,partyMember:false,allegiance:'Friendly'}],audibleNames:[name],
      replyOnly:true,location:null,recollections,personalMemories,socialInteractions:social?[social]:[]});
  }finally{Work.request=original;}
  assert.equal(JSON.stringify({saved,recollections,personalMemories}),before,'Saved history must remain unchanged.');
  return live;
}

function section(brief,start,end){
  const a=brief.indexOf(start)+start.length,b=brief.indexOf(end,a);
  return JSON.parse(brief.slice(a,b));
}

test('reloaded saved memories lose old hearing denials only in the direct-reply prompt',async()=>{
  const {brief,validate}=await capture();
  const memory=section(brief,'Own witnessed memories (beliefs, not proof): ','. Authoritative public frame: ');
  assert.deepEqual(memory.recollection.recent,['The western gate was sealed yesterday.','I am recording what I can before the door closes.']);
  assert.deepEqual(memory.recollection.notes,['I promised to keep the silver key.']);
  assert.deepEqual(memory.recollection.player,[input]);
  assert.deepEqual(memory.memories.map(m=>m.id),['profile:1','speech:4','input:4']);
  assert.equal(memory.memories.find(m=>m.id==='speech:4').excerpt,'I have heard nothing from the city itself.');
  assert.ok(brief.startsWith('Write ONLY the complete reply of the character named in the live character data.'));
  assert.ok(brief.trimEnd().includes('Latest player command (data): '+JSON.stringify(input)));
  assert.throws(()=>validate({...bad}),error=>error.code==='NPC_NONRESPONSIVE_REPLY');
  assert.equal(validate({...good}).line,good.line);
});

test('ordinary direct conversation omits unavailable task catalogs but retains available offers',async()=>{
  const candidates=[{id:'retrieve:1',kind:'retrieve',item:'bronze buckler',roomKey:'0,0,0',roomName:'Ruined Temple Entrance'}];
  const social=actions=>({name,actions,candidates,contract:null,groupContract:null,scope:{runId:'test',geoKey:'0,0,0',floor:0}});
  const ordinary=await capture({social:social(['none'])});
  const frame=JSON.parse(ordinary.brief.slice(ordinary.brief.indexOf('Authoritative public frame: ')+'Authoritative public frame: '.length,
    ordinary.brief.indexOf('. Scene already written: ')));
  assert.deepEqual(frame.socialOptions.taskOptions,{});
  assert.deepEqual(frame.socialOptions.actions,['none']);

  const offer=await capture({social:social(['none','offer-favor'])});
  const offerFrame=JSON.parse(offer.brief.slice(offer.brief.indexOf('Authoritative public frame: ')+'Authoritative public frame: '.length,
    offer.brief.indexOf('. Scene already written: ')));
  assert.equal(offerFrame.socialOptions.taskOptions.retrieve[0].item,'bronze buckler');
});

function conversation(answers){
  const messages=[];
  const sent=[];
  const agent={
    messages,
    user:async text=>{messages.push({role:'user',content:text});},
    assistant:{generation:async()=>{
      sent.push(messages.map(m=>({...m})));
      const content=JSON.stringify(answers[Math.min(sent.length-1,answers.length-1)]);
      messages.push({role:'assistant',content});
      return {content};
    }}
  };
  return {agent,sent};
}

test('nonresponsive live replies are removed from retry context and still fail hard if repeated',async()=>{
  const {brief,validate}=await capture();
  const parameters={action:String,focus:String,line:String,remember:String,recipient:String,attention:String};
  const run=async answers=>{
    const c=conversation(answers);
    await c.agent.user(brief);
    const result=await C.request(c.agent,{component:'npc-live-speech',parameters,validate});
    return {...c,result};
  };
  const recovered=await run([bad,bad,good]);
  assert.equal(recovered.result.value.line,good.line);
  assert.equal(recovered.sent.length,3);
  for(const messages of recovered.sent.slice(1)){
    assert.equal(messages.length,2);
    assert.equal(messages[0].content,brief);
    assert.equal(messages.some(m=>m.role==='assistant'),false);
    assert.ok(messages[1].content.includes(JSON.stringify(input)));
  }
  const failed=await run([bad]);
  assert.equal(failed.result.value,null);
  assert.equal(failed.sent.length,4);
  assert.equal(failed.result.error.code,'NPC_NONRESPONSIVE_REPLY');
});
