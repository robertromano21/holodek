const fs=require('fs');
const text=fs.readFileSync('C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/server-tail-12mb.txt','utf8');
const keys=['crater','snow','tunnel','bell','temple','stairs','stair','pediment','entablature','vane','habitat'];
const lines=text.split(/\r?\n/);
const hits=[];
for (const line of lines) {
  const ts=(line.match(/^\[([^\]]+)\]/)||[])[1]||'';
  if (!ts.startsWith('2026-12-01')) continue;
  if (!line.includes('WorkshopSession') && !line.includes('portrait')) continue;
  const i=line.indexOf('{');
  let phase='?', desc='', genre='', indoor='', session='';
  if (i>=0) {
    try {
      const j=JSON.parse(line.slice(i));
      phase=j.phase||'?';
      desc=(j.description||j.message||(j.target&&j.target.description)||j.critique||'')+'';
      genre=j.genre||''; indoor=j.indoor; session=j.session||'';
    } catch(e) {}
  }
  const blob=(desc+' '+line.slice(0,500)).toLowerCase();
  if (keys.some(k=>blob.includes(k))) {
    hits.push({ts,phase,genre,indoor,session:String(session).slice(0,8),desc:desc.slice(0,240)});
  }
}
console.log('hits',hits.length);
for (const h of hits) console.log(h.ts, h.phase, h.genre, 'in='+h.indoor, h.session, JSON.stringify(h.desc).slice(0,220));
const sess=new Map();
for (const line of lines) {
  const ts=(line.match(/^\[([^\]]+)\]/)||[])[1]||'';
  if (ts < '2026-12-01T17:') continue;
  if (!line.includes('WorkshopSession')) continue;
  const m=line.match(/"session":"([^"]+)"/);
  const ph=(line.match(/"phase":"([^"]+)"/)||[])[1]||'?';
  if (m) {
    const k=m[1];
    if (!sess.has(k)) sess.set(k, {first:ts, last:ts, phases:[]});
    const s=sess.get(k); s.last=ts; s.phases.push(ph);
  }
}
console.log('sessions after 17Z', sess.size);
for (const [id,s] of sess) console.log(s.first, s.last, id, s.phases.filter((p,i,a)=>a.indexOf(p)===i).join(','));
