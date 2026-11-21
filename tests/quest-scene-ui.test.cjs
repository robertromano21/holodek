'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture() {
  const nodes=[],requests=[],applied=[],commands=[],timers=[];
  class Element {
    constructor(tag){this.tag=tag;this.style={};this.children=[];this.listeners={};nodes.push(this);}
    append(...children){children.forEach(c=>this.appendChild(c));}
    appendChild(c){c.parent=this;this.children.push(c);return c;}
    insertBefore(c,before){c.parent=this;const index=this.children.indexOf(before);this.children.splice(index<0?this.children.length:index,0,c);return c;}
    setAttribute(k,v){this[k]=v;}
    addEventListener(k,cb){this.listeners[k]=cb;}
    remove(){this.removed=true;}
    click(){return this.listeners.click?.();}
  }
  const body=new Element('body'),input=new Element('textarea');input.value='unfinished draft';
  const document={body,createElement:t=>new Element(t),createTextNode:text=>({textContent:text}),getElementById:()=>input,
    querySelectorAll:()=>nodes.filter(n=>n.className?.includes('popup-container')&&!n.removed)};
  const dungeon={geoKey:'1,0,0'},window={dungeonRunId:'run',currentDungeon:dungeon,
    getDungeonLifeContext:()=>({dungeon,player:{x:2.5,y:2.5},actors:[{name:'Edrin',mazeX:3,mazeY:2}]}),
    getQuestSceneParticipants:()=>['Edrin'],applyRealtimeCombatResult:async e=>applied.push(e),chatbotprocessinput:()=>commands.push(input.value)};
  let fetchHook;
  const fetch=async(path,options)=> {
    const request={path,body:JSON.parse(options.body)};requests.push(request);
    if(fetchHook)return fetchHook(request);
    const result=path.endsWith('view')?{scene:{storyId:'s1',stageId:'hook',revision:0,title:'A debt',description:'Real requirements',
      text:'Edrin asks for the iron sigil.',options:[{id:'accept',label:'Accept the obligation',action:'continue'}]}}:
      {type:'quest_scene_result',eventId:'e1',runId:'run',geoKey:dungeon.geoKey,content:'Accepted.'};
    return{ok:true,json:async()=>result};
  };
  vm.runInNewContext(fs.readFileSync('assets/questSceneUi.js','utf8'),{window,document,fetch,console,setTimeout:fn=>timers.push(fn)});
  return {window,input,requests,applied,commands,body,nodes,hook:v=>fetchHook=v,
    tick:async()=>{timers.shift()?.();await new Promise(setImmediate);},
    popup:()=>document.querySelectorAll()[0],button:()=>document.querySelectorAll()[0].children.find(n=>n.textContent==='Accept the obligation')};
}
test('quest popups use stored text, centered positioning and exact revision tokens while preserving a command draft',async()=>{
  const f=fixture();assert.equal(await f.window.QuestSceneUi.open('Edrin'),true);
  assert.equal(f.popup().style.cssText.includes('left:50%;top:50%'),true);
  await f.button().click();
  const request=f.requests.find(r=>r.path.endsWith('choose')).body;
  assert.equal(request.storyId,'s1');assert.equal(request.optionId,'accept');assert.equal(request.revision,0);
  assert.equal(request.actor,undefined);assert.equal(request.effect,undefined);
  assert.equal(f.input.value,'unfinished draft');assert.equal(f.applied.length,1);assert.deepEqual(f.commands,[]);
});
test('busy or paused games cannot open dialogues and only participating characters get the extra action',async()=>{
  const f=fixture();f.window.gamePaused=true;assert.equal(await f.window.QuestSceneUi.open('Edrin'),false);
  f.window.gamePaused=false;f.window.actionDiceState={active:true};assert.equal(await f.window.QuestSceneUi.open('Edrin'),false);
  f.window.actionDiceState=null;assert.equal(f.window.QuestSceneUi.addAction(f.body,'Ghost'),null);
  assert.ok(f.window.QuestSceneUi.addAction(f.body,'Edrin'));assert.equal(f.requests.length,0);
});
test('double clicks cannot duplicate a handoff and stale server choices retain the popup without applying state',async()=>{
  const f=fixture();await f.window.QuestSceneUi.open('Edrin');
  let resolve;f.hook(()=>new Promise(r=>resolve=r));
  const first=f.button().click();await f.button().click();assert.equal(f.requests.filter(r=>r.path.endsWith('choose')).length,1);
  resolve({ok:false,json:async()=>({error:'That choice is stale.'})});await first;
  assert.equal(f.applied.length,0);assert.ok(f.popup());assert.ok(f.popup().children.some(n=>n.textContent==='That choice is stale.'));
});
test('inventory overflow offers an exact selectable drop before retrying the same quest choice',async()=>{
  const f=fixture();await f.window.QuestSceneUi.open('Edrin');
  f.hook(async request=>request.body.dropItems?
    {ok:true,json:async()=>({type:'quest_scene_result',eventId:'e2',runId:'run',geoKey:'1,0,0',content:'Edrin joins.'})}:
    {ok:false,json:async()=>({error:'Make room for 2 loose items.',code:'inventory_capacity',required:2,limit:25,
      eligible:[{name:'loose token a',index:1},{name:'loose token b',index:2},{name:'loose token c',index:3}]})});
  await f.button().click();
  const picker=f.popup().children.find(n=>n.className==='quest-scene-drop-picker');assert.ok(picker);
  const checks=picker.children.flatMap(n=>n.children||[]).filter(n=>n.tag==='input');
  const confirm=picker.children.find(n=>n.tag==='button');assert.equal(confirm.disabled,true);
  checks[0].checked=true;checks[2].checked=true;picker.listeners.change();assert.equal(confirm.disabled,false);
  await confirm.click();
  assert.deepEqual(Array.from(f.requests.at(-1).body.dropItems),[{index:1,name:'loose token a'},{index:3,name:'loose token c'}]);
  assert.equal(f.applied.length,1);
});
test('an old room response cannot open a dialogue over a newly entered room',async()=>{
  const f=fixture();let resolve;f.hook(()=>new Promise(r=>resolve=r));
  const opening=f.window.QuestSceneUi.open('Edrin');f.window.currentDungeon={geoKey:'2,0,0'};
  resolve({ok:true,json:async()=>({scene:{title:'Old room'}})});assert.equal(await opening,false);assert.equal(f.popup(),undefined);
});
test('an answered dialogue offer waits for command completion and stays in its room',async()=>{
  const f=fixture(),offer={runId:'run',geoKey:'1,0,0',actor:'Edrin',storyId:'s1',stageId:'hook',revision:0};
  f.window.GameCommandGate={busy:()=>true};
  assert.equal(f.window.QuestSceneUi.offer(offer),true);
  await f.tick();assert.equal(f.requests.length,0);
  f.window.GameCommandGate={busy:()=>false};
  await f.tick();assert.equal(f.requests[0].body.actor,'Edrin');assert.ok(f.popup());
  const stale=fixture();stale.window.currentDungeon={geoKey:'2,0,0'};
  stale.window.lastServerGameConsole='Coordinates: X: 2, Y: 0, Z: 0';
  stale.window.QuestSceneUi.offer(offer);await stale.tick();assert.equal(stale.requests.length,0);
  const advanced=fixture();
  advanced.hook(async()=>({ok:true,json:async()=>({scene:{storyId:'s1',stageId:'resolution',revision:1}})}));
  advanced.window.QuestSceneUi.offer(offer);await advanced.tick();
  assert.equal(advanced.requests.length,1);assert.equal(advanced.popup(),undefined);
});

test('cached encounter stages retain known contact buttons, without exposing unvisited contacts or completed quests',async()=>{
  const f=fixture(),source=fs.readFileSync('assets/game.js','utf8');
  const getter=source.slice(source.indexOf('window.getQuestSceneParticipants ='),source.indexOf('window.persistDungeonObjectDiscoveries ='));
  const record={stage:'encounter',completed:false,history:[{from:'hook',to:'objective'},{from:'objective',to:'encounter'}]};
  const room={questScenes:{story:record},questStories:{story:{stages:[{id:'hook',actor:'Edrin'},
    {id:'objective',actor:'Edrin'},{id:'encounter'},{id:'resolution',actor:'Unmet Contact'}]}},
    deliverySuccessors:[{recipient:'Edrin',name:'Edrin Assistant'}]};
  vm.runInNewContext(getter,{window:f.window,roomNameDatabase:new Map([['1,0,0',room]])});
  assert.deepEqual(Array.from(f.window.getQuestSceneParticipants()),['Edrin','Edrin Assistant']);
  assert.equal(f.window.QuestSceneUi.addAction(f.body,'Edrin Junior'),null);
  assert.equal(f.window.QuestSceneUi.addAction(f.body,'Unmet Contact'),null);
  const button=f.window.QuestSceneUi.addAction(f.body,'Edrin');assert.ok(button);
  await button.click();assert.equal(f.requests[0].body.actor,'Edrin');assert.ok(f.popup());
  record.completed=true;assert.deepEqual(Array.from(f.window.getQuestSceneParticipants()),[]);
});
