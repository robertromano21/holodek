'use strict';
const assert = require('node:assert/strict');
const District = require('../../retort/districtPressure');
const Region = require('../../retort/livingRegion');
const Mechanisms = require('../../assets/physicalPuzzles');
const Actions = require('../../retort/physicalPuzzleActions');
const Hazards = require('../../retort/roomHazards');
const I = require('../../assets/dungeonInhabitants');

const home = '0,3,0', direct = '0,2,0', archive = '0,1,0';
const xyz = k => Object.fromEntries(k.split(',').map((n,i) => [['x','y','z'][i],Number(n)]));
function floor(key,seed) {
  const d = {geoKey:key,generation:{seed},layout:{width:32,height:32},start:{x:4,y:4},
    classification:{indoor:true},tiles:{},cells:{},customTiles:[],sceneObjects:[]};
  for(let y=0;y<32;y++) for(let x=0;x<32;x++)
    d.cells[x+','+y]={tile:x&&y&&x<31&&y<31?'floor':'wall',floorHeight:0,ceilHeight:4};
  return d;
}
function campaign(genres,seed,snapshot,{ plan = true } = {}) {
  const runId = 'district-test-' + seed, people = seed === 41 ? ['Vale Finch','Ada Bell'] : ['Sola Reed','Dara Lake'];
  const cotg = genres[0] === 'children-of-the-grave';
  const ctx = {runId,homebrew:!cotg,setting:cotg?{kind:'children-of-the-grave'}:{kind:'original-world',genres}};
  const accepted = {communities:[{id:'c1',name:'Upper Basin',need:'Two shifts dispute the missing supply.',fixtureName:'Canopy gate',
    fixtureForm:'frame',purpose:'The gate supplies the settlement.',damage:'Its channels have split.'}],
    residents:people.map((name,i) => ({id:'r'+(i+1),community:'c1',name,history:i?'The route counter recorded two loads.':'I saw a single load handed over.',
      goalItem:i?'winding key':'seal sleeve',itemUse:'service the gate',effect:i?'earn-trust':'restore-fixture',obstacle:i?'mechanism':'hidden-chamber'}))};
  const region = Region.compile(accepted,ctx);
  // The district's plan is model-authored in play; tests install a retired fixed plan as if the model had written it.
  if (region.district && plan) District.install(region, require('./legacy-district-plans.cjs').plan(genres[0]), { origin: 'test-fixture' });
  region.communities[0].anchor={key:home,status:'reachable'};
  region.routes=[{anchor:home,communityId:'c1',status:'traversable',footprint:{objectives:{r1:{key:archive},r2:{key:direct}}}}];
  const db={'0,0,0':{livingRegion:region,...(cotg?{}:{setting:{kind:'homebrew',genres}})}}, floors={};
  for(const [i,k] of [archive,direct,home].entries()) {
    db[k]={name:['Records Walk','Crossing','Upper Basin'][i],exits:{},inhabitants:{actors:{},groups:[]}};
    floors[k]=floor(k,seed);
    if(i) { const prior=[archive,direct][i-1]; db[k].exits.south={status:'open',targetCoordinates:prior}; db[prior].exits.north={status:'open',targetCoordinates:k}; }
  }
  for(const r of region.residents) db[home].inhabitants.actors[r.name] = {name:r.name,hp:15,status:'present',allegiance:'Neutral',
    livingRegion:{source:Region.SOURCE,residentId:r.id,runId}};
  const m=Mechanisms.fallback(seed+'-relay','Crossing');
  db[direct].puzzleMechanism={...m,state:Mechanisms.initialState(m)};
  assert.equal(Mechanisms.install(floors[direct],db[direct]).status,'built');
  Object.assign(region.residents[1].goal.objective,{cacheKey:direct,mechanismId:m.id,status:'bound'});
  Hazards.install(floors[direct],{text:'A narrow plank bridge spans a chasm.',genre:genres[0]});
  for(const k of [home,direct,archive]) District.applyScene(floors[k],k,region);
  let data=snapshot?JSON.parse(snapshot):{db,floors,key:direct,x:4,y:4,turn:0};
  const player=()=>({name:'Rin',type:'pc',hp:18,mazeX:data.x,mazeY:data.y,mazeRoomKey:data.key});
  const state={getDungeonRunId:()=>runId,getLastCoords:()=>xyz(data.key),getRoomNameDatabase:()=>JSON.stringify(data.db),
    setRoomNameDatabase:s=>{data.db=JSON.parse(s);},getRoomDungeon:c=>structuredClone(data.floors[[c.x,c.y,c.z].join(',')]),
    setRoomDungeon:(c,d)=>{data.floors[[c.x,c.y,c.z].join(',')]=d;},
    getUpdatedGameConsole:()=>`Coordinates: X: 0, Y: ${xyz(data.key).y}, Z: 0\nTurns: ${data.turn}\n`+
      'Puzzle in Room: '+Mechanisms.prose(m).description+'\nPuzzle Solution: '+Mechanisms.prose(m).solution,
    getCombatCharactersString:()=>JSON.stringify([player(),...Object.values(data.db[data.key].inhabitants.actors).map(a=>({...a,type:'monster',mazeX:5,mazeY:4,mazeRoomKey:data.key}))])};
  const reg=()=>data.db['0,0,0'].livingRegion;
  function go(key) {
    const from=data.key; data.key=key; data.turn++; data.x=4; data.y=4;
    const notices=[];
    District.arrive(state,data.db,reg(),{key,from,turn:data.turn,actors:['Rin'],notices});
    return notices.join('\n');
  }
  function near(name) {
    const w=data.floors[data.key].questWritings.find(w=>w.name===name);
    assert.ok(w,name);data.x=w.x;data.y=w.y;
  }
  const act=s=>District.command(state,s)?.content;
  return {state,data,reg,go,near,act,people,player,snapshot:()=>JSON.stringify(data),m};
}
function correctControls(w) {
  const d=w.data.floors[direct], stored=w.data.db[direct].puzzleMechanism;
  assert.ok(Mechanisms.verify(d).valid);
  for(const move of Mechanisms.findSolution(stored,stored.state)) {
    const f=d.physicalPuzzle.fixtures.find(f=>f.id===move.controlId),[x,y]=f.key.split(',').map(Number);
    const site=[[1,0],[-1,0],[0,1],[0,-1]].find(([dx,dy])=>I.walkable(d,x+dx,y+dy));
    w.data.x=x+site[0];w.data.y=y+site[1];
    const plan=Actions.prepare({input:Mechanisms.command(stored,f),actor:w.player(),dungeon:d,room:w.data.db[direct],consoleText:w.state.getUpdatedGameConsole()});
    assert.equal(plan.allowed,true,plan.message);stored.state=plan.nextState;
    w.data.db[direct].puzzleMechanism.state=plan.nextState;
    Object.assign(d.cells,plan.delta.cells);d.physicalPuzzle=plan.delta.physicalPuzzle;
    const message = District.control(w.state,direct,plan,'Rin',w.state.getDungeonRunId());
    if(plan.nextState.status === 'complete') assert.match(message,/district control/,JSON.stringify({outcome:plan.metadata,match:Mechanisms.matchesDefinition(stored,d.physicalPuzzle.definition),stored:stored.state,built:d.physicalPuzzle.state}));

  }
  assert.equal(stored.state.status,'complete',JSON.stringify({kind:stored.kind,state:stored.state}));
}
module.exports = { campaign, correctControls, home, direct, archive };
