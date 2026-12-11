'use strict';
// These suites test their own feature with the newer district features at their former off default (they are on by default in play).
for (const f of ["DISTRICT_COMPACTS", "DISTRICT_AGENDA", "DISTRICT_RIVAL", "PRESSURE_CONSTRAINTS", "NPC_MEMORY", "DISTRICT_SITUATIONS"]) if (process.env['HOLODEK_' + f] === undefined) process.env['HOLODEK_' + f] = '0';
const test = require('node:test'), assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
process.env.HOLODEK_DISTRICT_PRESSURE='1';
process.env.OPENAI_API_KEY='offline-test-not-a-credential';
const {campaign,home,direct,archive}=require('./fixtures/district-campaign.cjs');
const State=require('../sharedState'), Shape=require('../saveGameState');
const Models=require('../retort/modelTransport');
let calls=0;
Models.complete=async()=>{calls++;throw Error('Offline verification');};
Models.stream=async function*(){calls++;throw Error('Offline verification');};
const {retortWithUserInput}=require('../retort/retortWithUserInput');

test('normal Retort entry uses the saved board immediately, survives a lost response, and returns the earlier branch after restore',async()=>{
  const w=campaign(['noir'],41);
  w.go(home);w.go(direct);w.go(archive);
  for (const name of ['dispatch tally','signed shift copy']) {w.near(name);w.act('read '+name);}
  w.go(direct);w.go(home);w.near('district board');
  const runId=w.state.getDungeonRunId(), checkpoint=State.exportSaveState();
  Object.assign(checkpoint,{dungeonRunId:runId,roomNameDatabaseString:w.state.getRoomNameDatabase(),lastCoords:w.state.getLastCoords(),
    roomDungeonDatabase:w.data.floors,gamePaused:false,characterGenerationInProgress:false,dungeonTestingMode:false,
    updatedGameConsole:w.state.getUpdatedGameConsole(),combatCharactersString:w.state.getCombatCharactersString(),campaignMemory:{version:1,runId,records:[],sequence:0}});
  function restore(snapshot){State.importSaveState(Shape.clone(snapshot),{graphicsReady:[home,direct,archive]});}
  const district=()=>JSON.parse(State.getRoomNameDatabase())['0,0,0'].livingRegion.district;
  for(const [choice,index] of [['night shelter',0],['dispatch office',1]]){
    restore(checkpoint);
    const denied=await retortWithUserInput('send the evidence to the moon',()=>{},false);
    assert.match(denied.content,/no district connection/);
    assert.equal(district().first,null);
    const started=performance.now();
    // Drop the delivery event once, after the host commit.
    const delivered = await retortWithUserInput('send the evidence to '+choice,()=>{throw Error('client disconnected');},false);
    assert.match(delivered.content,/decision is saved/);
    const elapsed=performance.now()-started, receipt=district().facts.resolution;
    assert.equal(district().first,index);assert.ok(receipt);
    const save=Shape.validate(State.exportSaveState());restore(save);
    const replay=await retortWithUserInput('send the evidence to '+choice,()=>{},false);
    assert.match(replay.content,/is open/);assert.equal(district().facts.resolution,receipt);
    assert.equal(calls,0);
    console.info('[DistrictVerification]',JSON.stringify({choice,receipt,modelCalls:calls,hostCommitMs:+elapsed.toFixed(2)}));
  }
});

