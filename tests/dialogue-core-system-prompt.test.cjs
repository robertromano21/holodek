'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Core=require('../retort/coreNarrativeContext');
const Runtime=require('../retort/gameRetort');
const Work=require('../retort/holodekRoomWork');
const N=require('../retort/holodekNarration');
const Transport=require('../retort/modelTransport');
const Delta=require('../retort/deltaContext');
const Setting=require('../retort/settingLayer');
const Prompts=require('../retort/graveMasterStoryPrompts');
const shared=require('../sharedState');
const {createModelService}=require('../retort/gameModels');

function sheet(name,race='Human',className='Traveler'){
  return ['Room Name: Test Hall','Room Description: A quiet hall.','PC: '+name,'      Female','      '+race,'      '+className,
    '      Level: 1','      AC: 10','      XP: 0','      HP: 10','      MaxHP: 10','      Equipped: Weapon: None, Armor: None, Shield: None, Other: None',
    '      Attack: 0','      Damage: 0','      Armor: 0','      Magic: 0','      State: Alive','NPCs in Party: None',''].join('\n');
}

async function fixture(fn,{name='Mortacia',pc=null,world=null}={}){
  const before={console:shared.getUpdatedGameConsole(),pc:shared.getCurrentPC(),roster:shared.getCombatCharactersString(),world:Setting.current()};
  try{
    Setting.setActive(world);
    shared.setUpdatedGameConsole(sheet(name,name==='Mortacia'?'Goddess':'Human',name==='Mortacia'?'Necromancer':'Traveler'));
    shared.setCurrentPC(pc||{Name:name});
    shared.setCombatCharactersString('[]');
    await fn();
  }finally{
    Setting.setActive(before.world);
    shared.setUpdatedGameConsole(before.console);
    shared.setCurrentPC(before.pc);
    shared.setCombatCharactersString(before.roster||'[]');
  }
}

function fullOriginal(){
  const parts=[];
  const add=(s,...v)=>{parts.push(Array.isArray(s)?require('retort-js/dist/message').templateContent(s,...v):String(s));};
  Prompts.appendOriginal({user:add,system:add},{full:true});
  return parts;
}

test('every isolated story, encounter and NPC dialogue request carries the complete captured core prompt',async()=>{
  await fixture(async()=>{
    const requests=[];
    const client={chat:{completions:{create:async body=>{
      requests.push(JSON.parse(JSON.stringify(body)));
      return (async function*(){
        const structured=!!(body.tools||body.response_format);
        const content=JSON.stringify({answer:'The hall is quiet.'});
        yield {choices:[{index:0,delta:structured?{tool_calls:[{index:0,id:'call_1',type:'function',function:{name:'answer',arguments:content}}]}:{content},finish_reason:null}]};
        yield {choices:[{index:0,delta:{},finish_reason:structured?'tool_calls':'stop'}]};
      })();
    }}}};
    const models=createModelService({initial:'gpt-6-luna',clientFor:()=>client});
    const runtime=Runtime.createRuntime({models,client,log(){}});
    const original=fullOriginal();
    await runtime.run(async $=>{
      $.model='gpt-4.1-mini';
      const start=$.messages.length;
      $.user(original[1]);
      await Core.bind($,shared,start);
      for(let turn=0;turn<2;turn++){
        for(const component of ['story-scene','npc-encounter','npc-live-speech','npc-reply-cache']){
          await Work.request($,component,{answer:String},'Current task '+component+' turn '+turn);
        }
        $.user('Direct story turn '+turn);
        await $.assistant.generation({coreNarrative:true});
      }
      await Work.request($,'room-description',{answer:String},'Describe a room.');
    },null,{shouldSaveToLog:false});

    assert.equal(requests.length,11);
    const narrative=requests.slice(0,10);
    for(const body of narrative){
      const system=body.messages[0];
      assert.equal(system.role,'system');
      assert.ok(system.content.includes(original[1].trim()),'complete original core prompt');
      for(const part of original)assert.ok(system.content.includes(part.trim()));
      assert.match(system.content,/"name":"Mortacia"/);
      assert.match(system.content,/Goddess of death/);
      assert.match(system.content,/"domain":"Tartarus"/);
      assert.match(system.content,/self-imposed exile/);
      assert.equal(system.content,narrative[0].messages[0].content,'stable prefix across turns and components');
      assert.equal(body.coreNarrative,undefined);
    }
    assert.equal(requests[10].messages.some(m=>typeof m.content==='string'&&m.content.includes(Core.START)),false);
  });
});

test('Dory transport and delta processing preserve the full core system prefix',async()=>{
  await fixture(async()=>{
    const models=createModelService({initial:'dory2.0-4b'});
    const history=[];
    for(let i=0;i<30;i++)history.push({role:i%2?'assistant':'user',content:'Historical message '+i});
    const messages=[{role:'user',content:'PROSE FORMATTING'},...history,{role:'user',content:'Latest player question'}];
    const before=JSON.stringify(messages);
    const body=Transport.requestBody({model:'dory2.0-4b',messages},{models,component:'npc-live-speech'});
    assert.equal(body.messages[0].role,'system');
    assert.equal(body.messages.filter(m=>m.role==='system').length,1);
    const core=body.messages[0].content;
    assert.ok(core.includes(fullOriginal()[1].trim()));
    const delta=Delta.applyDeltaAppend(body.messages,{recentTurns:2,assemblyInjection:false});
    assert.equal(delta.messages[0].content,core);
    assert.ok(delta.stats.evictedTurns>0);
    assert.equal(delta.messages.at(-1).content,'Latest player question');
    assert.equal(JSON.stringify(messages),before);

    const standalone=Delta.applyDeltaAppend([{role:'user',content:core},...history,{role:'user',content:'Latest'}],{recentTurns:2,assemblyInjection:false});
    assert.equal(standalone.messages.filter(m=>m.content===core).length,1);
    const later=Delta.applyDeltaAppend([{role:'system',content:'Guide'},{role:'user',content:core},...history],{recentTurns:2,assemblyInjection:false});
    assert.equal(later.messages.filter(m=>m.content===core).length,1);
  });
});

test('NPC live speech receives the selected player identity beside the latest question',async()=>{
  await fixture(async()=>{
    const original=Work.request;
    let brief='';
    Work.request=async(_$,component,parameters,text,validate)=>{
      if(component!=='npc-live-speech')throw Error('Unexpected component '+component);
      brief=text;
      return validate({action:'none',focus:'The western gate closed yesterday.',line:'The western gate closed yesterday.',remember:'',recipient:'PC',attention:'addressing'});
    };
    try{
      await N.generate({},{consoleText:shared.getUpdatedGameConsole(),userInput:'say "I am Mortacia. What news do you have?"',
        characters:[{name:'Gate Keeper',partyMember:false,allegiance:'Friendly'}],audibleNames:['Gate Keeper'],replyOnly:true,location:null});
    }finally{Work.request=original;}
    const tail=brief.slice(brief.indexOf('REQUIRED DIRECT REPLY:'));
    assert.match(tail,/The player speaking to you \(PC, data\):/);
    assert.match(tail,/"name":"Mortacia"/);
    assert.match(tail,/self-imposed exile/);
  });
});

test('custom worlds and created characters use only their own world and profile',async()=>{
  const world=Setting.localBible('science fiction');
  await fixture(async()=>{
    const core=Core.build();
    assert.ok(core.content.includes(world.name));
    assert.match(core.content,/"name":"Iven Marr"/);
    assert.match(core.content,/Iven left the northern station/);
    assert.doesNotMatch(core.content,/Mortacia|Tartarus|Children of the Grave/);
    assert.doesNotMatch(core.content,/must-not-be-sent/);
  },{name:'Iven Marr',world,pc:{Name:'Iven Marr',title:'Navigator',domain:'Northern station',backstory:'Iven left the northern station after a storm.',sprite:{dataUrl:'must-not-be-sent'}}});
});

test('main turn binds its constructed core prompt for nested requests',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../retort/retortWithUserInput.js'),'utf8');
  assert.match(source,/const coreMessageStart = Array\.isArray\(\$\.messages\)/);
  assert.match(source,/await require\('\.\/coreNarrativeContext'\)\.bind\(\$, sharedState, coreMessageStart\)/);
});
