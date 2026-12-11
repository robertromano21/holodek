'use strict';
// The retired fixed district situations, kept ONLY as test fixtures. Production code never reads these: every new
// district's plan is authored by the model (retort/districtPlan.js). Tests install them as if a model had written them,
// so the mechanics (proofs, route, stages, saves) can be exercised against known text.
const COMPACTS = Object.create(null);
function compact(genre, issue, record, refuge, work, proof) { COMPACTS[genre] = { issue, record, services: [refuge, work], proof }; }
compact('children-of-the-grave','the broken vigil','roll of the unburied','vigil refuge','sexton chapter','vigil');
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
const SPECIAL = {
  noir: { proof: 'dispatch', issue: 'the missed dispatch', topics: ['the dispatch'], record: 'dispatch ledger', refuge: 'night shelter', desk: 'dispatch office',
    testimony: 'signed shift copy', survey: 'dispatch tally', countersign: 'shift archive', closure: 'shift closure notice', closureText: 'The interview window has closed.',
    window: 'Shift window', lateEnd: 'the shift witness stops taking interviews', routeMark: 'route tally', actions: ['report the dispatch to', 'send the evidence to', 'submit the evidence to'],
    lead: 'The signed shift copy still names who took the handoff.' },
  solarpunk: { proof: 'supply', issue: 'the canopy water supply', topics: [], record: 'canopy record', refuge: 'cooling shelter', desk: 'growers exchange',
    testimony: 'grower account', survey: 'flow survey', countersign: 'distribution schedule', closure: 'shift closure notice', closureText: 'The reserve is empty.',
    window: 'Reserve headgate', lateEnd: 'the reserve drains and the archived distribution schedule becomes necessary', routeMark: 'flow mark',
    actions: ['route water to', 'divert water to', 'send water to'], lead: 'The distribution schedule shows where the reserve went.' }
};
function plan(genre) {
  if (SPECIAL[genre]) return { ...structuredClone(SPECIAL[genre]), ties: [] };
  const c = COMPACTS[genre];
  if (!c) throw Error('No legacy district plan for ' + genre);
  return { proof: c.proof, issue: c.issue, topics: [], record: c.record, refuge: c.services[0], desk: c.services[1], testimony: 'signed deposition', survey: 'independent survey',
    countersign: 'countersign', closure: 'shift closure notice', closureText: 'The early allocation is gone.', window: c.issue, lateEnd: 'the first audience closes',
    routeMark: 'route mark', actions: ['hand the allocation to'], lead: 'The countersign at the archive can still reopen an audience.', ties: [] };
}
const GENRES = [...Object.keys(COMPACTS), ...Object.keys(SPECIAL)];
module.exports = { COMPACTS, SPECIAL, plan, GENRES };
