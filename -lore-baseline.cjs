
const fs=require('fs'),path=require('path'),Module=require('module');
const root=process.cwd();
const backup='C:\\Users\\rober\\holodek\\retort-wiring-backups\\pc-lore-fix-20261227-014516\\retort';
const read=fs.readFileSync;
function mapped(p){
 try{
  const abs=path.resolve(p instanceof URL?require('url').fileURLToPath(p):String(p));
  if(path.dirname(abs).toLowerCase()===path.join(root,'retort').toLowerCase()){
   const b=path.join(backup,path.basename(abs));
   if(fs.existsSync(b))return b;
  }
 }catch{}
 return p;
}
fs.readFileSync=function(p,...args){return read.call(fs,typeof p==='number'?p:mapped(p),...args);};
const orig=Module._extensions['.js'];
Module._extensions['.js']=function(module,filename){
 const m=mapped(filename);
 if(m!==filename){module._compile(read(m,'utf8'),filename);return;}
 return orig(module,filename);
};

