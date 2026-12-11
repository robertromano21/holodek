'use strict';
// These suites test their own feature with the newer district features at their former off default (they are on by default in play).
for (const f of ["DISTRICT_COMPACTS", "DISTRICT_AGENDA", "DISTRICT_RIVAL", "PRESSURE_CONSTRAINTS", "NPC_MEMORY", "DISTRICT_SITUATIONS"]) if (process.env['HOLODEK_' + f] === undefined) process.env['HOLODEK_' + f] = '0';
const test = require('node:test');
const assert = require('node:assert/strict');
const District = require('../retort/districtPressure');
const Ledger = require('../retort/livingRegionLedger');
const Journal = require('../retort/adventureJournal');
const Venues = require('../retort/cityVenueServices');
const Fixtures = require('../retort/livingRegionFixture');
const Hazards = require('../retort/roomHazards');
const flags = require('../retort/worldFlags');

process.env.HOLODEK_DISTRICT_PRESSURE = '1';
const { campaign, correctControls, home, direct, archive } = require('./fixtures/district-campaign.cjs');
function expectDecision(w,index,method) {
  w.near('district board');
  const label=District.binding(w.reg()).labels[index], cmd=method+' '+label;
  assert.match(w.act(cmd),/received priority/);
  const after=w.snapshot(), saved=campaign(w.data.db['0,0,0'].setting.genres,w.state.getDungeonRunId().endsWith('41')?41:74,after);
  assert.equal(saved.reg().district.first,index);
  assert.equal(Fixtures.read(saved.data.floors[home],'district-service-'+index).state,'restored');
  assert.equal(Fixtures.read(saved.data.floors[home],'district-service-'+(1-index)),null);
  assert.equal(Venues.describe(saved.data.db[home],saved.people[index]).capabilities.includes('lodging'),index===0);
  assert.equal(Venues.describe(saved.data.db[home],saved.people[1-index]),null);
  assert.match(saved.act(cmd),/is open/);assert.equal(saved.snapshot(),after);
  assert.ok(Ledger.verify(saved.reg().ledger).ok);
  assert.equal(Journal.project(saved.state).facts.at(-1).id,saved.reg().district.facts.resolution);
}
test('Noir direct crossing and testimony, or two reachable archive records after losing the shift',()=>{
  const start=campaign(['noir'],41);assert.match(start.go(home),/After 3 committed/);
  const checkpoint=start.snapshot();
  const fast=campaign(['noir'],41,checkpoint);
  fast.near('district board'); assert.match(fast.act('send the evidence to night shelter'),/Bring both/);
  fast.data.x=4;fast.data.y=4;
  assert.match(fast.act('ask Vale Finch about the missed dispatch'),/I saw/);
  fast.go(direct);
  const h=fast.data.floors[direct].roomHazards.hazards[0];
  const cell=h.keys[0].split(',').map(Number), hp=Hazards.planEnter(fast.data.floors[direct],h.id,'Rin',{x:cell[0]+.5,y:cell[1]+.5});
  assert.ok(hp?.hazard);Hazards.outcome(fast.data.floors[direct],hp,true);
  assert.match(District.crossing(fast.state,direct,h,'enter','Rin',true),/corroborates/);
  fast.go(home);expectDecision(fast,0,'send the evidence to');
  const late=campaign(['noir'],41,checkpoint);
  late.go(direct);late.go(archive);late.near('dispatch tally');late.act('check the dispatch tally');
  late.near('signed shift copy');late.act('read signed shift copy');
  assert.match(late.go(direct),/interview window has closed/);late.go(home);
  assert.match(late.act('ask Vale Finch about the missed dispatch'),/account is closed/);
  assert.equal(Fixtures.read(late.data.floors[home],'district-window').rubble,true);
  expectDecision(late,1,'report the dispatch to');
});
test('Solarpunk and a Solarpunk blend use actual controls and a late schedule, with different services',()=>{
  for(const genres of [['solarpunk'],['solarpunk','noir']]){
    const start=campaign(genres,74);start.go(home);const checkpoint=start.snapshot();
    for(const late of [false,true]){
      const w=campaign(genres,74,checkpoint);
      w.near('district board');assert.match(w.act('divert water to the moon'),/Which desk/);
      assert.match(w.act('divert water to cooling shelter'),/Work the installed control/);
      w.go(direct);
      if(late){w.go(archive);w.go(direct);}
      correctControls(w);
      assert.ok(w.reg().district.facts.control);w.go(home);
      if(late){w.near('district board');assert.match(w.act('route water to growers exchange'),/reserve is empty/);
        w.go(direct);w.go(archive);w.near('distribution schedule');w.act('read distribution schedule');w.go(direct);w.go(home);}
      expectDecision(w,late?1:0,'divert water to');
    }
  }
});
test('a consumed repair-part receipt restores one branch, and independent control proof permits the second',()=>{
  const w=campaign(['solarpunk'],74);w.go(home);w.near('district board');
  const reg=w.reg(), b=District.binding(reg), resident=b.people[0], goal=resident.goal;
  const mission={id:'repair-order',roomKey:home,source:'engine-resident-favor-v1',runId:reg.runId,status:'completed',
    rewardReceiptId:'delivery-paid-once',livingRegionGoal:{goalId:goal.id},completionEvidence:[{kind:'retrieve'}],
    conditions:[{id:'recover',kind:'retrieve',item:goal.item}]};
  const quest={id:'district-test-repair',roomKey:home,residentId:resident.id,goalId:goal.id,missionId:mission.id,
    binding:{objective:mission.conditions,requirements:{item:goal.item}}};
  w.data.db[home].minorMissions={[mission.id]:mission};reg.quests.push(quest);
  const LR=require('../retort/livingRegion'), events=LR.observe(w.data.db,reg,{turn:1,geoKey:home,notices:[]});
  assert.equal(events.length,1);
  LR.complete(w.data.db,reg,events[0],{turn:1,notices:[],state:w.state});
  assert.match(w.act('route water to cooling shelter'),/received priority/);
  assert.match(w.act('route water to growers exchange'),/Finish both/);
  w.go(direct);correctControls(w);w.go(home);w.near('district board');
  assert.match(w.act('route water to growers exchange'),/now has service as well/);
  assert.equal(w.reg().district.first,0);assert.ok(w.reg().district.both);
  const receipt=Journal.project(w.state).facts.at(-1).id;
  assert.equal(receipt,w.reg().district.facts['second-service']);
  assert.ok(Venues.describe(w.data.db[home],w.people[1]).capabilities.includes('commission'));
  const before=w.snapshot();assert.match(w.act('route water to growers exchange'),/Both services/);assert.equal(w.snapshot(),before);
});
test('off, other settings, missed host events, client snapshots and invalid choices cannot advance the shift',()=>{
  assert.equal(flags.DEFAULTS.DISTRICT_PRESSURE,true);
  const w=campaign(['noir'],41);
  const before=w.snapshot();assert.equal(w.act('I delivered the dispatch'),undefined);
  assert.equal(w.snapshot(),before);
  w.go(home);const partial=w.snapshot();
  assert.equal(w.act('read signed shift copy'),'That district record is unavailable here.');
  assert.equal(w.snapshot(),partial);
  const fake=structuredClone(w.data.db);fake['0,0,0'].livingRegion.district.first=1;
  const protectedDb=JSON.parse(require('../retort/economy').preserve(w.state.getRoomNameDatabase(),JSON.stringify(fake)));
  assert.equal(protectedDb['0,0,0'].livingRegion.district.first,null);
  assert.equal(District.guidance({homebrew:false,setting:{genres:['noir']}}),'');
  assert.equal(District.guidance({homebrew:true,setting:{genres:['western']}}),'');
  process.env.HOLODEK_DISTRICT_PRESSURE='0';
  try {assert.equal(w.act('read district board'),undefined);assert.equal(w.snapshot(),partial);}
  finally {process.env.HOLODEK_DISTRICT_PRESSURE='1';}
});

