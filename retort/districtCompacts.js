'use strict';

// A compact binds one archival record, two residents and two competing services to the
// accepted regional footprint. Proof types below are engine receipts, never model output.
const profiles = Object.create(null);
function compact(genre, issue, record, refuge, work, proof, artGenre = genre) {
  profiles[genre] = { issue, record, services:[refuge,work], proof, artGenre };
}
compact('children-of-the-grave','the broken vigil','roll of the unburied','vigil refuge','sexton chapter','vigil','dark-fantasy');
compact('fantasy','the disputed oath','oath roll','pilgrim hostel','oath court','witness');
compact('dark-fantasy','the failing ward','ward inventory','warded refuge','ward keepers','repair');
compact('mythic','the hospitality claim','pledge tablet','guest hearth','assembly of hosts','witness');
compact('sci-fi','the station reserve','telemetry log','recovery berth','systems desk','control');
compact('cyberpunk','the identity dispute','identity audit','private shelter','identity clinic','witness');
compact('post-apocalyptic','the salvage allotment','salvage manifest','relay camp','salvage exchange','repair');
compact('steampunk','the idle pressure main','governor diagram','boiler hostel','fitters guild','control');
compact('western','the contested crossing','crossing tally','trail hostel','crossing office','survey');
compact('modern','the missing relief consignment','intake register','relief hostel','neighborhood office','witness');
compact('nautical','the harbor closure','pilotage chart','storm berth','pilots office','survey');
compact('cosmic-horror','the incompatible sightings','observation log','quiet refuge','observatory desk','survey');
compact('gothic-horror','the disputed inheritance','estate inventory','almshouse','probate desk','witness');
compact('dieselpunk','the conflicting convoy orders','signal log','convoy hostel','dispatch bureau','control');
compact('underwater','the habitat pressure loss','pressure chart','dry refuge','habitat works','control');
compact('prehistoric','the seasonal passage','carved trail marks','winter shelter','gathering circle','survey');
compact('desert-fantasy','the lost caravan bearings','star bearings','guest court','caravan exchange','survey');

function select(ctx) {
  if (!require('./worldFlags').on('DISTRICT_COMPACTS')) return null;
  if (ctx.setting?.kind === 'children-of-the-grave' && !ctx.homebrew && require('./settingLayer').isCotGPlay()) return 'children-of-the-grave';
  const id = ctx.homebrew && ctx.setting?.genres?.[0];
  return id && id !== 'children-of-the-grave' && Object.hasOwn(profiles,id) ? id : null;
}
function instruction(b) {
  const {profile,people,source,direct} = b;
  const witness = 'Ask ' + people[0].name + ' about ' + profile.issue + ' before the audience ends, or read the signed deposition at ' + source + '.';
  const control = 'Set the installed control at ' + direct;
  const item = 'complete the regional repair delivery for ' + people[0].name;
  const survey = 'Verify the marked crossing at ' + direct + ' or read the independent survey at ' + source + '.';
  const requirements = {
    witness, survey, repair:'Recover the missing part and ' + item + ', or ' + control.toLowerCase() + ' and obtain the archive countersign.',
    control:control + ' for immediate certification, or ' + item + ' and obtain the archive countersign.', vigil:witness + ' ' + control + ', or ' + item + '. Before leaving you may pledge the vigil to either desk for one extra crossing. A broken pledge leaves only the public register at the other desk.'
  };
  return 'Read the ' + profile.record + ' at ' + direct + '. ' + requirements[profile.proof] +
    ' After '+(b.p.facts.pledge?'four':'three')+' crossings the first audience closes and the reserve is committed elsewhere. A late settlement needs the countersign at ' + source + '. ' +
    'At the district board, type “support ' + b.labels[0] + '” or “support ' + b.labels[1] + '”. The first desk offers shelter, the second local work.';
}
function evidence(b,repair) {
  const f=b.p.facts, mode=b.profile.proof;
  if (!f.charter) return {missing:'Read the ' + b.profile.record + ' at ' + b.direct + '.'};
  if (f.missed && !f.countersign) return {missing:'The first audience has closed. Read the countersign at ' + b.source + '.'};
  const testimony=f.interview || f.deposition, survey=f.tally || f.survey;
  if ((mode==='witness' || mode==='vigil') && !testimony) return {missing:'Seek testimony from ' + b.people[0].name + ' or read the signed deposition at ' + b.source + '.'};
  if (mode==='survey' && !survey) return {missing:'Verify the marked crossing or read the independent survey at ' + b.source + '.'};
  if (['repair','control','vigil'].includes(mode) && !f.control && !repair) return {missing:'Complete the installed control or finish the repair delivery for ' + b.people[0].name + '.'};
  if (mode==='repair' && !repair && !f.countersign) return {missing:'The control bypass needs the archive countersign. The regional repair delivery is accepted directly.'};
  if (mode==='control' && !f.control && !f.countersign) return {missing:'The parts delivery needs the archive countersign. A verified control setting is accepted directly.'};
  return { proof:{record:f.charter, ...(testimony?{testimony}:{}), ...(survey?{survey}:{}),
    ...(f.control?{control:f.control}:{}), ...(repair?{repair:repair.receipt}:{}), ...(f.countersign?{countersign:f.countersign}:{})} };
}
function writings(b,key,sign) {
  if (key===b.direct) return [sign(b,'charter',b.profile.record,b.c.damage + ' ' + b.people[1].history),
    sign(b,'marker','district route marker',instruction(b))];
  if (key!==b.source) return [];
  return [sign(b,'countersign','countersign',b.c.purpose + ' ' + b.people[1].history),
    ...(['witness','vigil'].includes(b.profile.proof)?[sign(b,'deposition','signed deposition',b.people[0].name + ': ' + b.people[0].history)]:[]),
    ...(b.profile.proof==='survey'?[sign(b,'survey','independent survey',b.people[1].name + ': ' + b.people[1].history)]:[])];
}
function shape(b,index) {
  const kits=require('../assets/genreKits'), kit=kits.GENRES[b.profile.artGenre];
  if (!kit) return null;
  const candidates=(index===null?kit.building:kit.props).filter(s=>kits.OWNER[s]?.includes(b.profile.artGenre));
  return candidates[index===null?0:index] || candidates[0];
}
const reads=new Set(['signed deposition','independent survey','countersign']);
const commands=new Set();
for(const p of Object.values(profiles)){
  reads.add(p.record);
  for(const s of p.services)reads.add(s+' register');
  commands.add(p.issue);
}
function matches(input){
  const read=/^(?:read|inspect|examine|check|consult) (?:the )?(.+)$/.exec(input);
  if(read)return reads.has(read[1]);
  if (/^(?:pledge the vigil to|give priority to)(?: |$)/.test(input) || input==='support') return true;
  if (input.startsWith('support ')) return reads.has(input.slice(8).replace(/^the /,'')+' register');
  const issue=/^(?:ask|interview|question) .+ about (.+)$/.exec(input)?.[1];
  return commands.has(issue);
}
module.exports={profiles,select,instruction,evidence,writings,shape,matches};

