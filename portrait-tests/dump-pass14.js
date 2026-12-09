const fs=require('fs');
const recs=JSON.parse(fs.readFileSync('C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/pass14-logs/session-raw.json','utf8'));
const out='C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/pass14-logs';
function keepPlan(p){
  if(!p) return p;
  return {
    archetype:p.archetype, genre:p.genre, description:p.description, indoor:p.indoor,
    camera:p.camera, light:p.light, lights:p.lights, palette:p.palette, terrain:p.terrain, room:p.room,
    parts:p.parts, title:p.title, selected:p.selected
  };
}
const rooms=[];
for (const r of recs) {
  const interesting=['thumbnails_ready','drawing_ready','review_ready','review_repair','drawing_started','thumbnails_started'];
  if (!interesting.includes(r.phase)) continue;
  const file=`${r.phase}-${(r.request||'x').slice(0,8)}-${r.genre||'none'}.json`;
  const slim={
    ts:r.ts, phase:r.phase, request:r.request, session:r.session, model:r.model, genre:r.genre, indoor:r.indoor,
    description:r.description|| (r.target&&r.target.description), name:r.name|| (r.target&&r.target.name),
    title:r.title, critique:r.critique, readability:r.readability, notes:r.notes, edits:r.edits,
    studies:r.studies, selected:r.selected, reason:r.reason,
    plan: keepPlan(r.plan),
    target:r.target
  };
  // also copy any nested plan-like fields
  for (const k of Object.keys(r)) {
    if (['ts','phase','request','session','model','genre','indoor','tool','layers','message'].includes(k)) continue;
    if (!(k in slim) && r[k] && typeof r[k]==='object') {
      if (r[k].parts || r[k].camera || r[k].plan) slim[k]=r[k];
    }
  }
  fs.writeFileSync(out+'/'+file, JSON.stringify(slim,null,2));
  const parts=(slim.plan&&slim.plan.parts)|| (r.plan&&r.plan.parts) || (r.drawing&&r.drawing.parts);
  console.log('wrote', file, 'keys', Object.keys(r).filter(k=>!['tool'].includes(k)).join(','), 'parts', parts?parts.length:'none', 'bytes', fs.statSync(out+'/'+file).size);
}
// list keys of a drawing_ready
const dr=recs.find(r=>r.phase==='drawing_ready');
console.log('drawing_ready keys', dr&&Object.keys(dr));
const rr=recs.find(r=>r.phase==='review_ready');
console.log('review_ready keys', rr&&Object.keys(rr));
