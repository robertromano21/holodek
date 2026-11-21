'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Experience = require('../retort/experience');
const Discovery = require('../retort/itemDiscoveryXp');
const I = require('../assets/dungeonInhabitants');

function sheet(name, xp = 0, level = 1) {
  return `${name}\nFemale\nHuman\nFighter\nLevel: ${level}\nAC: 10\nXP: ${xp}\nHP: 10\nMaxHP: 10\nEquipped: Weapon: None, Armor: None, Shield: None, Other: None\nAttack: 0\nDamage: 0\nArmor: 0\nMagic: 0\nState: Alive`;
}
const consoleWith = (xp = 0) => `Room Name: Archive\nCoordinates: X: 0, Y: 0, Z: 0\nPC:\n${sheet('Hero', xp)}\nNPCs in Party: None\nMonsters in Room: None\nRooms Visited: 1`;

test('XP threshold crossing advances once and synchronizes roster and browser saves', () => {
  const first = Experience.advance(consoleWith(1800), () => 4);
  assert.equal(first.advancements.length, 1);
  assert.deepEqual(first.advancements[0], { name: 'Hero', type: 'pc', from: 1, level: 2, hpGain: 4 });
  assert.equal(I.parseSheets(first.text, 'PC')[0].level, 2);
  assert.equal(I.parseSheets(first.text, 'PC')[0].maxHp, 14);
  assert.equal(Experience.advance(first.text).advancements.length, 0);
  const roster = JSON.parse(Experience.syncRoster(JSON.stringify([{name:'Hero',type:'pc',level:1,hp:10}]), first.text));
  assert.equal(roster[0].level, 2);
  assert.equal(roster[0].maxHP, 14);
  const browser = Experience.syncBrowser({data:{characters:[{Name:'Hero',Level:1}]}}, first.text);
  assert.equal(browser.data.characters[0].Level, 2);
  assert.equal(browser.data.characters[0].MaxHP, 14);
});

test('unmanaged casters gain Magic without refilling an existing class pool', () => {
  const text=consoleWith(1800).replace('\nFighter\n','\nWizard\n').replace('XP: 1800','XP: 1300');
  const free=Experience.advance(text,()=>3);
  assert.equal(I.parseSheets(free.text,'PC')[0].magic,2);
  const managed=Experience.advance(text,()=>3,()=>true);
  assert.equal(I.parseSheets(managed.text,'PC')[0].magic,0);
});

test('load reconciles unadvanced XP before returning the character roster', () => {
  const state = require('../sharedState');
  const saved = state.exportSaveState();
  saved.updatedGameConsole = consoleWith(1800);
  saved.roomNameDatabaseString = JSON.stringify({'0,0,0':{name:'Archive'}});
  saved.roomDungeonDatabase = {'0,0,0':{geoKey:'0,0,0'}};
  saved.characterGenerationInProgress = false;
  saved.combatCharactersString = JSON.stringify([{name:'Hero',type:'pc',level:1,hp:10}]);
  state.importSaveState(saved);
  assert.equal(I.parseSheets(state.getUpdatedGameConsole(), 'PC')[0].level, 2);
  assert.equal(JSON.parse(state.getCombatCharactersString())[0].level, 2);
  assert.equal(state.takeLevelAdvancements().length, 1);
  assert.equal(state.takeLevelAdvancements().length, 0);
});

function world() {
  const dungeon = {geoKey:'0,0,0',cells:{},tiles:{},sceneObjects:[{name:'bronze sword',type:'weapon',x:4,y:4},{name:'old scroll',type:'other',x:5,y:4}]};
  for(let y=0;y<8;y++)for(let x=0;x<8;x++)dungeon.cells[`${x},${y}`]={tile:'floor',floorHeight:0};
  const room={objects:dungeon.sceneObjects.map(({name,type})=>({name,type}))};
  let db=JSON.stringify({'0,0,0':room}), text=consoleWith();
  const state={getLastCoords:()=>({x:0,y:0,z:0}),getGamePaused:()=>false,getDungeonRunId:()=> 'run-1',
    getRoomDungeonForSimulation:()=>dungeon,getRoomNameDatabase:()=>db,setRoomNameDatabase:value=>{db=value;},
    getRoomPopulation:()=>null,getUpdatedGameConsole:()=>text,setUpdatedGameConsole:value=>{text=value;}};
  const player={x:2.5,y:4.5},camera={...player,eyeZ:.65,dirX:1,dirY:0,planeScale:.577,verticalScale:1.73,aspect:1.8,viewShift:0};
  return{state,player,db:()=>JSON.parse(db),xp:()=>I.parseSheets(text,'PC')[0].xp,
    request:names=>({geoKey:'0,0,0',player,objectView:{camera,names,fresh:names}})};
}

test('visible room items award XP only once, keep the receipt and handle multiple discoveries', () => {
  const f=world(), first=Discovery.award(f.state,f.request(['bronze sword']));
  assert.equal(first.length,1);assert.ok(first[0].xp>=500&&first[0].xp<=1499);
  assert.equal(f.xp(),first[0].xp);
  assert.deepEqual(Discovery.award(f.state,f.request(['bronze sword'])),[{...first[0],newlyAwarded:false}]);
  assert.equal(f.xp(),first[0].xp);
  const second=Discovery.award(f.state,f.request(['bronze sword','old scroll']));
  assert.equal(second.length,2);assert.equal(second[0].xp,first[0].xp);
  assert.equal(f.xp(),first[0].xp+second[1].xp);
  assert.equal(Object.keys(f.db()['0,0,0'].itemDiscoveryXp.receipts).length,2);
});

test('false or occluded discovery claims cannot award XP',()=>{
  const f=world(),request=f.request(['bronze sword']);
  request.objectView.names=[];assert.deepEqual(Discovery.award(f.state,request),[]);
  request.objectView.names=['bronze sword'];f.state.getRoomDungeonForSimulation().cells['3,4']={tile:'wall',ceilHeight:3};
  assert.deepEqual(Discovery.award(f.state,request),[]);assert.equal(f.xp(),0);
});
