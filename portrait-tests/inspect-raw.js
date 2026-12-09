const fs=require('fs');
const recs=JSON.parse(fs.readFileSync('C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/pass14-logs/session-raw.json','utf8'));
for (const r of recs) {
  if (!['thumbnails_started','thumbnails_ready','drawing_ready','review_ready'].includes(r.phase)) continue;
  console.log('\n====', r.phase, r.genre||'none', '====');
  for (const k of Object.keys(r)) {
    const v=r[k];
    const t=v&&typeof v;
    let sum;
    if (t==='string') sum=v.slice(0,180);
    else if (t==='object') sum=JSON.stringify(v).slice(0,300);
    else sum=String(v);
    console.log(' ',k, t, sum);
  }
}
