const fs=require('fs');
const raw=fs.readFileSync('C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/live-fail-session.txt','utf8');
const lines=raw.split(/\n/).filter(Boolean);
for(const line of lines){
  const i=line.indexOf('{');
  if(i<0){ console.log(line); continue; }
  const ts=line.slice(0, i);
  let obj;
  try{ obj=JSON.parse(line.slice(line.indexOf('{', line.indexOf('WorkshopSession'))>=0?line.indexOf('{', line.indexOf('WorkshopSession')):i)); }
  catch(e){
    // find last json object
    const j=line.lastIndexOf('{');
    try{ obj=JSON.parse(line.slice(j)); }catch(e2){ console.log(ts,'PARSE FAIL',e2.message, line.slice(0,400)); continue; }
  }
  console.log('\n=======', ts.trim(), '=======');
  console.log(JSON.stringify(obj,null,2));
}
