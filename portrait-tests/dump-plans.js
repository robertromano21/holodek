const fs=require('fs');
const recs=JSON.parse(fs.readFileSync('C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/pass14-logs/session-raw.json','utf8'));
const out={};
let room='';
for (const r of recs) {
  if (r.room) room=r.room;
  if (!['thumbnails_started','thumbnails_ready','drawing_ready','review_ready'].includes(r.phase)) continue;
  const key=(room||r.genre||'x')+' / '+r.phase;
  out[key]={
    room: room||r.room, genre:r.genre, indoor:r.indoor, phase:r.phase, selected:r.selected,
    views:r.views, studies:r.studies, plan:r.plan, critique:r.critique,
    assessment:r.assessment, preferred:r.preferred, changed:r.changed, meetsStyle:r.meetsStyle
  };
}
fs.writeFileSync('C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/pass14-logs/plans-full.json', JSON.stringify(out,null,2));
console.log('rooms:', [...new Set(Object.values(out).map(o=>o.room))]);
for (const [k,v] of Object.entries(out)) {
  console.log('\n====', k, '====');
  if (v.plan) console.log('PLAN:', v.plan);
  if (v.studies) console.log('STUDIES:', JSON.stringify(v.studies,null,2));
  if (v.critique) console.log('CRITIQUE:', v.critique);
  if (v.assessment) console.log('ASSESS:', v.assessment);
  if (v.changed) console.log('changed', v.changed);
}
