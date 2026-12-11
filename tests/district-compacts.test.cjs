'use strict';
// These suites test their own feature with the newer district features at their former off default (they are on by default in play).
for (const f of ["DISTRICT_AGENDA", "DISTRICT_RIVAL", "PRESSURE_CONSTRAINTS", "NPC_MEMORY", "DISTRICT_SITUATIONS"]) if (process.env['HOLODEK_' + f] === undefined) process.env['HOLODEK_' + f] = '0';
const test=require('node:test'), assert=require('node:assert/strict');
process.env.HOLODEK_DISTRICT_PRESSURE='1';
process.env.HOLODEK_DISTRICT_COMPACTS='1';
process.env.HOLODEK_GENRE_EXPANSION='1';
const {select}=require('../retort/districtCompacts');
// The retired fixed compacts, as test fixtures only: each is installed as the district's model-authored plan.
const Legacy=require('./fixtures/legacy-district-plans.cjs'), Agenda=require('../retort/districtAgenda');
const profiles=Object.fromEntries(Object.entries(Legacy.COMPACTS).map(([g,c])=>[g,{...c,artGenre:Agenda.PROFILES[g].artGenre}]));
const {PALETTES}=require('../retort/genreStoryPalette');
const D=require('../retort/districtPressure'), F=require('../retort/livingRegionFixture');
const {campaign,correctControls,home,direct,archive}=require('./fixtures/district-campaign.cjs');
const Kits=require('../assets/genreKits'), Venues=require('../retort/cityVenueServices');
const homebrew='original-world', cotg='children-of-the-grave';
test('every story genre is covered and campaign routing cannot inject the vigil into a builder draft',()=>{
  assert.deepEqual([...Object.keys(profiles).filter(g=>g!==cotg),'noir','solarpunk'].sort(),Object.keys(PALETTES).sort());
  assert.equal(require('../retort/worldFlags').DEFAULTS.DISTRICT_COMPACTS,true);
  assert.equal(select({homebrew:true,setting:{kind:homebrew,genres:[cotg]}}),null);
  assert.equal(require('../retort/settingLayer').withDraft({kind:'homebrew'},()=>select({homebrew:false,setting:{kind:cotg}})),null);
});
for(const [index,[genre,profile]] of Object.entries(profiles).entries()) {
  test(genre+' recovers the late allocation from genuine evidence and preserves different services from one save',()=>{
    const seed=41+index, start=campaign([genre],seed);
    assert.match(start.go(home),new RegExp(profile.record));
    start.near('district board');
    assert.match(start.act('support '+profile.services[0]),new RegExp(profile.record));
    assert.match(start.act('give priority to the moon'),/Which desk/);
    const initial=start.snapshot();
    for(const [branch,label] of profile.services.entries()) {
      const w=campaign([genre],seed,initial);
      w.go(direct);w.near(profile.record);w.act('read '+profile.record);
      if(['vigil','control','repair'].includes(profile.proof))correctControls(w);
      w.go(archive);
      if (['vigil','witness'].includes(profile.proof)){w.near('signed deposition');w.act('read signed deposition');}
      if (profile.proof==='survey'){w.near('independent survey');w.act('read independent survey');}
      w.go(direct);w.go(home);w.near('district board');
      assert.ok(F.read(w.data.floors[home],'district-window').rubble);
      assert.match(w.act('support '+label),/countersign/);
      w.go(direct);w.go(archive);w.near('countersign');w.act('read countersign');w.go(direct);w.go(home);w.near('district board');
      assert.match(w.act('give priority to '+label),/received priority/);
      const restored=campaign([genre],seed,w.snapshot()), region=restored.reg(), b=D.binding(region);
      const fixture=F.read(restored.data.floors[home],'district-service-'+branch);
      assert.ok(fixture);assert.equal(region.district.first,branch);
      const shape=restored.data.floors[home].tiles[fixture.tile].spriteSpec.voxelShape;
      assert.ok(Kits.OWNER[shape]?.includes(profile.artGenre),genre+' '+shape);
      assert.ok(Venues.describe(restored.data.db[home],b.people[branch].name).capabilities.includes(branch?'commission':'lodging'));
      const receipt=region.ledger.facts.find(f=>f.id===b.p.facts.resolution);
      assert.equal(receipt.evidence[0].record,b.p.facts.charter);
      assert.equal(receipt.evidence[0].countersign,b.p.facts.countersign);
      const same=restored.snapshot();assert.match(restored.act('support '+label),/is open/);assert.equal(restored.snapshot(),same);
    }
  });
}
test('a helper cannot publish a forged fixture or replace the wording or coordinates of a host sign',()=>{
  const w=campaign(['steampunk'],41),homeRoom=w.data.floors[home];
  assert.ok(D.validHelperGeometry(homeRoom,structuredClone(homeRoom)));
  assert.ok(D.validHelperGeometry(homeRoom,{}));
  assert.equal(D.validHelperGeometry(null,homeRoom),false);
  for(const edit of [d=>d.questWritings[0].name='counterfeit',d=>d.questWritings.push(d.questWritings[0]),d=>{d.sceneStructures.find(s=>s.id.startsWith('living-fixture:district-')).position.x++;}]){
    const proposal=structuredClone(homeRoom);edit(proposal);assert.equal(D.validHelperGeometry(homeRoom,proposal),false);
  }
});
test('an active companion can voice their own authored stake at the board once',()=>{
  const w=campaign(['fantasy'],41),region=w.reg(), text=w.state.getUpdatedGameConsole;
  const sheet=require('../retort/initialGameState').formatStartingCharacterSheet({Name:'Rook',Sex:'Female',Race:'Human',Class:'Cleric',Level:2,AC:10,HP:12,MaxHP:20},6,'npc');
  w.state.getUpdatedGameConsole=()=>text()+'\nNPCs in Party:\n'+sheet+'\nMonsters in Room: None\n';
  region.companionThreads=[{id:'known-vow',communityId:'c1',companion:'Rook',stake:'My sister still keeps the pilgrim beds.'}];
  assert.match(w.go(home),/My sister still keeps the pilgrim beds/);w.go(direct);assert.doesNotMatch(w.go(home),/My sister/);
  assert.ok(region.ledger.facts.find(f=>f.id===region.district.facts.companion).actors.includes('Rook'));
});
test('only a present district writing shortcuts the command UI and combat defers a filing',()=>{
  const ui=require('../assets/questWritings'), w=campaign(['western'],41);w.go(home);
  const d=w.data.floors[home];
  assert.ok(ui.districtCommand(d,'support trail hostel'));
  assert.ok(ui.districtCommand(d,'read district board'));
  assert.equal(ui.districtCommand(d,'support a wounded friend'),false);
  assert.equal(ui.districtCommand({},'support trail hostel'),false);
  w.near('district board');w.data.db['0,0,0'].combatLife={runId:w.reg().runId,inCombat:true};
  const unchanged=w.snapshot();assert.match(w.act('support trail hostel'),/resume exploration/);assert.equal(w.snapshot(),unchanged);
});
test('the vigil remembers a kept or broken pledge and changes personal service without blocking the public resolution',()=>{
  const w=campaign([cotg],80);w.go(home);w.near('district board');
  assert.match(w.act('pledge the vigil to vigil refuge'),/extra crossing/);
  w.data.x=4;w.data.y=4;w.act('ask '+w.people[0]+' about the broken vigil');
  w.go(direct);w.near('roll of the unburied');w.act('read roll of the unburied');correctControls(w);
  w.go(home);w.near('district board');const snapshot=w.snapshot();
  for(const [i,label] of profiles[cotg].services.entries()){
    const branch=campaign([cotg],80,snapshot), reply=branch.act('support '+label);
    assert.match(reply,i?/broke your pledge/:/paid lodging/);
    const p=branch.reg().district, fact=branch.reg().ledger.facts.find(f=>f.id===p.facts.resolution);
    assert.equal(fact.evidence[0].vow.kept,!i);assert.equal(fact.evidence[0].vow.pledge,p.facts.pledge);
    assert.ok(i?!fact.evidence[0].desk:fact.evidence[0].desk);
  }
});
