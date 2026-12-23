'use strict';
const Mosaics=require('../assets/mosaicDesigns');

function insideRoom(room,x,y){
  return !!room&&x>=room.x&&y>=room.y&&x<room.x+room.w&&y<room.y+room.h;
}

function roomCenter(room){
  if(!room)return null;
  if(room.walkableCenter)return room.walkableCenter;
  return{x:room.x+Math.floor(room.w/2),y:room.y+Math.floor(room.h/2)};
}

function wallFaces(dungeon,candidates){
  const faces=[],map=new Map();
  for(const c of candidates)for(const[dx,dy]of[[1,0],[-1,0],[0,1],[0,-1]]){
    const key=`${c.x+dx},${c.y+dy}`,wall=dungeon.cells[key];
    if(wall?.tile!=='wall'||wall.exit||wall.door||wall.exteriorRole||wall.navigationReserved)continue;
    const floor=dungeon.cells[c.key],base=wall.floorHeight||0,z=floor.floorHeight||0;
    const top=Math.min(base+(wall.structureHeight??Math.max(0,(wall.ceilHeight??base+2)-base)),floor.roof?.height??Infinity,floor.ceilHeight??Infinity);
    if(base>z+.25||top<z+1.3)continue;
    const axis=dx?'x':'y',sign=dx?-dx:-dy,plane=axis==='x'?c.x+dx:c.y+dy,along=axis==='x'?c.y:c.x;
    const group=`${axis}:${plane}:${sign}`,face={key,axis,sign,plane,along,group,z,base,top,d:c.d,floorX:c.x,floorY:c.y};
    map.set(`${group}:${along}`,face);faces.push(face);
  }
  return{faces,map,dungeon,viewKeys:new Set(candidates.map(c=>c.key))};
}

function roomWallFaces(walls,room,targetPoint=null){
  if(!walls||!room)return walls;
  const faces=walls.faces
    .filter(f=>insideRoom(room,f.floorX,f.floorY))
    .map(f=>targetPoint?{...f,d:Math.hypot(f.floorX-targetPoint.x,f.floorY-targetPoint.y)}:f);
  const map=new Map();
  for(const f of faces)map.set(`${f.group}:${f.along}`,f);
  return{...walls,faces,map};
}

function visible(dungeon,a,b){
  const distance=Math.hypot(b.x-a.x,b.y-a.y),steps=Math.ceil(distance*8);
  for(let i=0;i<steps;i++){
    const t=i/steps,x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t,key=`${Math.floor(x)},${Math.floor(y)}`,c=dungeon.cells[key];
    if(!c||c.tile==='wall'||c.tile==='torch'||c.tile==='door'&&!c.open)return false;
    const s=dungeon.tiles?.[c.tile]?.spriteSpec;
    if(c.tile!=='floor'&&c.tile!=='door'){
      const width=s?.baseWidth||.8,dx=x-(Math.floor(x)+.5),dy=y-(Math.floor(y)+.5);
      if(Math.abs(dx)<width*.5+.08&&Math.abs(dy)<width*.5+.08)return false;
    }
  }
  return true;
}
function viewingPoint(dungeon,mount,viewKeys){
  const p=mount.position,s=mount.size,along=mount.axis==='x'?'y':'x',axis=mount.axis,width=s[along],center={x:p.x+s.x/2,y:p.y+s.y/2};
  for(const distance of[Math.max(1.5,width*.9),Math.max(2.5,width*1.1),Math.max(.75,width*.87)])for(const offset of[0,-.2,.2]){
    const point={...center};point[axis]+=mount.sign*distance;point[along]+=width*offset;
    const key=`${Math.floor(point.x)},${Math.floor(point.y)}`,c=dungeon.cells[key];
    if(viewKeys&&!viewKeys.has(key)||c?.tile!=='floor'||c.feature||c.exit||c.interactable||Math.abs((c.floorHeight||0)-(mount.floorZ??p.z-.35))>.8)continue;
    if([.05,.25,.5,.75,.95].every(t=>{
      const target={...center};target[along]=p[along]+width*t;target[axis]+=mount.sign*.08;
      return visible(dungeon,point,target);
    }))return point;
  }
  return null;
}
function mountWall({faces,map,dungeon,viewKeys},row,used,groups=new Map(),centers=[]){
  let best=null;
  for(const face of faces){
    if(used.has(face.key)||row.puzzleClue&&face.d>8)continue;
    const mural=(row.kind==='fresco'||row.kind==='mosaic')&&row.format!=='panel'&&!row.puzzleClue;
    const ratio=row.kind==='mosaic'?Mosaics.aspectRatio(row):row.kind==='fresco'?(row.aspectRatio||1.5):1.5;
    const frieze=!!(row.carvingStyle||row.moldingStyle)&&row.format==='mural'&&!row.puzzleClue;
    const desired=frieze?(['skirting','baseboard'].includes(row.stoneworkRole)?5:6):mural?Math.max(1,Math.min(8,Math.ceil((face.top-Math.max(face.z+.35,face.base+.08)-.12)*ratio+.2))):1;
    for(let span=desired;span>=1;span--){
      const start=face.along-Math.floor((span-1)/2),strip=[];
      for(let i=0;i<span;i++){
        const f=map.get(`${face.group}:${start+i}`);
        if(!f||used.has(f.key)||row.puzzleClue&&f.d>8)break;
        strip.push(f);
      }
      if(strip.length!==span)continue;
      const ceiling=Math.min(...strip.map(f=>f.top))-.12;
      const floorZ=Math.max(...strip.map(f=>f.z)),cornice=frieze&&row.stoneworkRole==='cornice'&&ceiling-floorZ>=2.5;
      const bottom=frieze?cornice?ceiling-.65:Math.max(...strip.map(f=>Math.max(f.z+(row.stoneworkRole==='baseboard'?.02:row.stoneworkRole==='skirting'?.18:.55),f.base+.08))):
        mural?Math.max(...strip.map(f=>Math.max(f.z+.35,f.base+.08))):face.z+.65;
      const height=frieze?Math.min(row.stoneworkRole==='baseboard'?.3:row.stoneworkRole==='skirting'?.45:row.molding&&row.stoneworkRole==='cornice'?.4:.65,ceiling-bottom):mural?Math.min(5.2,ceiling-bottom,(span-.2)/ratio):.6;
      if(height<(frieze?(row.stoneworkRole==='baseboard'||row.molding?.25:.35):mural?.5:.6))continue;
      const width=frieze?span-.2:mural?height*ratio:.8,offset=start+(span-width)/2;
      const plane=face.plane+(face.sign===1?1.01:-.01);
      const position={x:face.axis==='x'?plane:offset,y:face.axis==='y'?plane:offset,z:bottom};
      const size={x:face.axis==='x'?.02:width,y:face.axis==='y'?.02:width,z:height};
      const center={x:position.x+size.x/2,y:position.y+size.y/2};
      const viewPoint=dungeon?viewingPoint(dungeon,{position,size,axis:face.axis,sign:face.sign,...(frieze?{floorZ}:{})},viewKeys):null;
      if(dungeon&&!viewPoint)continue;
      const separated=centers.length?Math.min(...centers.map(p=>Math.hypot(p.x-center.x,p.y-center.y))):0;
      const score=width*8-(groups.get(face.group)||0)*30+Math.min(12,separated)-face.d*.04;
      if(!best||score>best.score)best={key:face.key,keys:strip.map(f=>f.key),axis:face.axis,sign:face.sign,surface:'wall',position,size,...(viewPoint?{viewPoint}:{}),group:face.group,center,score};
      break;
    }
  }
  if(!best)return null;
  const{score,group,center,...mount}=best;
  groups.set(group,(groups.get(group)||0)+1);centers.push(center);
  return mount;
}

function mountWallInRoom(walls,row,used,groups=new Map(),centers=[],room=null,targetPoint=null){
  if(room){
    const scoped=roomWallFaces(walls,room,targetPoint);
    if(scoped.faces.length){
      const hit=mountWall(scoped,row,used,groups,centers);
      if(hit)return hit;
    }
  }
  return mountWall(walls,row,used,groups,centers);
}

function tryFloorMosaicInOptions(dungeon,options,used,maxSpan=6,minSpan=2,room=null){
  for(let span=maxSpan;span>=minSpan;span--)for(const c of options){
    const z=dungeon.cells[c.key]?.floorHeight||0,keys=[];
    let ok=true;
    for(let dy=0;dy<span&&ok;dy++)for(let dx=0;dx<span&&ok;dx++){
      const x=c.x+dx,y=c.y+dy;
      if(room&&!insideRoom(room,x,y)){ok=false;break;}
      const key=`${x},${y}`,cell=dungeon.cells[key];
      if(cell?.tile!=='floor'||used.has(key)||cell.feature||cell.exit||cell.complexExit||cell.interactable||cell.navigationReserved||
        cell.blocked||cell.obstacle||cell.secretChamber||Math.abs((cell.floorHeight||0)-z)>.01){ok=false;break;}
      keys.push(key);
    }
    if(ok&&keys.length===span*span)return{key:c.key,keys,axis:'y',sign:-1,surface:'floor',
      position:{x:c.x+.05,y:c.y+.05,z:z+.01},size:{x:span-.1,y:span-.1,z:.02}};
  }
  return null;
}

function mountFloorMosaic(dungeon,row,candidates,used=new Set(),options={}){
  if(row.kind!=='mosaic'||row.surface!=='floor'||row.puzzleClue||row.format!=='mural')return null;
  const maxSpan=Math.max(2,Math.min(6,options.maxSpan||6));
  const minSpan=Math.max(2,Math.min(maxSpan,options.minSpan||2));

  // Room-scoped placement: place inside the authored room near targetPoint (or room center).
  if(options.room){
    const target=options.targetPoint||roomCenter(options.room)||dungeon.start;
    const roomMax=Math.max(minSpan,Math.min(maxSpan,Math.min(options.room.w||maxSpan,options.room.h||maxSpan)-1));
    const roomOpts=candidates
      .filter(c=>insideRoom(options.room,c.x,c.y))
      .slice()
      .sort((a,b)=>Math.hypot(a.x+1-target.x,a.y+1-target.y)-Math.hypot(b.x+1-target.x,b.y+1-target.y));
    const mounted=tryFloorMosaicInOptions(dungeon,roomOpts,used,roomMax,minSpan,options.room);
    if(mounted)return mounted;
    if(options.strictRoom)return null;
  }

  // Default behavior: prefer within 12 tiles of start first (preserves legacy behavior & tests).
  const nearStart=candidates.filter(c=>Math.hypot(c.x-dungeon.start.x,c.y-dungeon.start.y)<=12);
  const nearHit=tryFloorMosaicInOptions(dungeon,nearStart,used,maxSpan,minSpan,null);
  if(nearHit)return nearHit;

  // Cross-room search: if the entrance chamber is too crowded, search the remaining repacked rooms
  // so authored floor mosaics are not silently dropped.
  const rooms=Array.isArray(dungeon.indoorRooms)?dungeon.indoorRooms:[];
  if(rooms.length){
    const roleRank={hall:0,sanctum:1,rotunda:2,shrine:3,entrance:4,chapel:5,gallery:6,chamber:7,crypt:8};
    const ordered=rooms.slice().sort((a,b)=>(roleRank[a.role]??9)-(roleRank[b.role]??9)||((b.w*b.h)-(a.w*a.h)));
    for(const room of ordered){
      const center=roomCenter(room)||dungeon.start;
      const roomOpts=candidates
        .filter(c=>insideRoom(room,c.x,c.y))
        .slice()
        .sort((a,b)=>Math.hypot(a.x+1-center.x,a.y+1-center.y)-Math.hypot(b.x+1-center.x,b.y+1-center.y));
      const hit=tryFloorMosaicInOptions(dungeon,roomOpts,used,maxSpan,minSpan,room);
      if(hit)return hit;
    }
  }
  return null;
}
function restoreFloorMosaics(dungeon){
  if(!dungeon?.surfaceArt||dungeon.floorMosaicScaleVersion===1||!dungeon.start||!dungeon.layout)return false;
  const mosaics=dungeon.surfaceArt.filter(art=>art.kind==='mosaic'&&art.surface==='floor'&&art.format==='mural'&&!art.puzzleClue);
  if(!mosaics.length){dungeon.floorMosaicScaleVersion=1;return false;}
  const {makeNavigation,reachable}=require('./sceneArchitecture'),reach=reachable(makeNavigation(dungeon),dungeon.start),candidates=[];
  for(const [key,cell] of Object.entries(dungeon.cells)){
    const [x,y]=key.split(',').map(Number);
    if(cell.tile==='floor'&&reach.seen[y*dungeon.layout.width+x])candidates.push({key,x,y});
  }
  candidates.sort((a,b)=>Math.hypot(a.x-dungeon.start.x,a.y-dungeon.start.y)-Math.hypot(b.x-dungeon.start.x,b.y-dungeon.start.y));
  const used=new Set(dungeon.surfaceArt.flatMap(art=>art.keys||[art.key]));let changed=false;
  dungeon.surfaceArt=dungeon.surfaceArt.map(art=>{
    if(!mosaics.includes(art))return art;
    for(const key of art.keys||[art.key])used.delete(key);
    const mount=mountFloorMosaic(dungeon,art,candidates,used);
    const next=mount&&mount.size.x>art.size.x+.01?{...art,...mount}:art;
    for(const key of next.keys||[next.key])used.add(key);
    changed ||=next!==art;return next;
  });
  dungeon.floorMosaicScaleVersion=1;return changed;
}
module.exports={wallFaces,roomWallFaces,mountWall,mountWallInRoom,viewingPoint,visible,mountFloorMosaic,restoreFloorMosaics,insideRoom,roomCenter};
