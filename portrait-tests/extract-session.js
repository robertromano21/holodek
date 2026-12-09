const fs=require('fs');
const p='C:/Users/rober/Documents/holodek/holodek-1/logs/server.log';
const out='C:/Users/rober/Documents/holodek/holodek-1/portrait-tests/live-fail-session.txt';
const keys=['8c0da689-1bf9-45a9-a557-06c86354da88','99fccd88-6930-4bcc-bedb-0286fde62b09'];
const rs=fs.createReadStream(p,{encoding:'utf8',highWaterMark:8*1024*1024});
let buf='', hits=[];
function handle(line){
  if(keys.some(k=>line.includes(k))) hits.push(line);
}
rs.on('data', chunk=>{
  buf+=chunk;
  let i;
  while((i=buf.indexOf('\n'))>=0){ handle(buf.slice(0,i)); buf=buf.slice(i+1); }
});
rs.on('end', ()=>{
  if(buf) handle(buf);
  fs.writeFileSync(out, hits.join('\n')+'\n');
  console.log('hits',hits.length,'bytes',fs.statSync(out).size);
  for(const line of hits){
    const ts=(line.match(/^\[([^\]]+)\]/)||[])[1];
    const ph=line.match(/"phase":"([^"]+)"/);
    const msg=line.match(/"message":"([^"]{0,180})"/);
    console.log((ts||'?'), 'len='+line.length, 'phase='+((ph&&ph[1])||'?'), ((msg&&msg[1])||'').slice(0,160));
  }
});
