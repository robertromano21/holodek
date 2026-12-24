'use strict';

const { random } = require('./dungeonGeneration');
const { makeNavigation, reachable, moduleDimensions, moduleSite } = require('./sceneArchitecture');
const { isNaturalUnderground } = require('./undergroundEnvironments');
const ROLES = new Set(['entrance', 'hall', 'chapel', 'sanctum', 'shrine', 'rotunda', 'courtyard', 'chamber', 'gallery', 'crypt', 'keep']);
const ROOFS = new Set(['panel', 'stone', 'barrel', 'groin', 'ribbed', 'fan', 'timber', 'hammerbeam', 'boarded', 'coffered', 'gold-coffered', 'pendentive', 'squinch', 'domed', 'pitched']);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v, fallback) => Number.isFinite(v) ? v : fallback;
const center = r => r.walkableCenter || ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });
const inside = (r, p) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
const overlaps = (a,b,gap=0) => a.x < b.x+b.w+gap && a.x+a.w+gap > b.x && a.y < b.y+b.h+gap && a.y+a.h+gap > b.y;
function distinctRooms(rooms) {
  return rooms.every((room,i)=>rooms.slice(0,i).every(other=>!overlaps(room,other)));
}
// A local model can describe good individual chambers yet place them all on top
// of one another. Keep the authored roles, roofs, floors and proportions; fit
// the footprint to the available grid with an actual passage between rooms.
function fitRequirements(rooms,plan,width,height,architecture) {
  const requirements=rooms.map(()=>({w:3,h:3,desiredW:3,desiredH:3,full:false}));
  for(const request of plan.modules||[]){
    const dims=moduleDimensions(request),r=requirements[request?.room];
    if(!dims||!r)continue;
    const margin=dims.section?2:4;
    r.w=Math.max(r.w,dims.minimum[0]+margin);r.h=Math.max(r.h,dims.minimum[1]+margin);
    r.desiredW=Math.max(r.desiredW,dims.width+margin,r.w);r.desiredH=Math.max(r.desiredH,dims.height+margin,r.h);
    r.full ||= !dims.section;
  }
  if(architecture==='temple'){
    const main=rooms.findIndex(r=>r.role==='hall'),scale=Math.min(width,height)/64;
    for(let i=0;i<rooms.length;i++){
      const room=rooms[i],r=requirements[i];
      const [w,h]=i===main?[21,12]:room.role==='sanctum'?[15,10]:room.role==='entrance'?[10,9]:[5,5];
      r.w=Math.max(r.w,Math.round(w*scale));r.h=Math.max(r.h,Math.round(h*scale));
    }
  }
  return requirements;
}
function packDistinct(rooms,width,height,start,requirements,architecture,authoredRoute=false) {
  if (distinctRooms(rooms)&&rooms.every((r,i)=>r.w>=requirements[i].w&&r.h>=requirements[i].h&&
    (!authoredRoute||rooms.slice(0,i).every(other=>!overlaps(r,other,1))))) return false;
  const main=rooms.findIndex(r=>r.role==='hall');
  const desired=rooms.map((room,i)=>{
    const r=requirements[i],scale=Math.min(width,height)/64;
    const role=architecture==='temple'?(i===main?[28,18]:room.role==='sanctum'?[21,16]:room.role==='entrance'?[16,14]:[13,12]):[width,height];
    const caps=architecture==='temple'?role.map(n=>Math.round(n*scale)):role;
    return {w:Math.max(r.w,Math.min(room.w,caps[0]),r.desiredW),h:Math.max(r.h,Math.min(room.h,caps[1]),r.desiredH)};
  });
  const area=desired.reduce((n,r)=>n+r.w*r.h,0);
  let scale=Math.min(1,Math.sqrt((width-2)*(height-2)*.58/area));
  const entrance=rooms.findIndex(r=>r.role==='entrance');
  const order=rooms.map((_,i)=>i).sort((a,b)=>Number(requirements[b].full)-Number(requirements[a].full)||
    (a===entrance?-1:b===entrance?1:requirements[b].w*requirements[b].h-requirements[a].w*requirements[a].h||desired[b].w*desired[b].h-desired[a].w*desired[a].h||a-b));
  for(let attempt=0;attempt<12;attempt++,scale*=.82){
    const placed=[];
    for(const i of order){
      const room=rooms[i],required=requirements[i],w=Math.max(required.w,Math.floor(desired[i].w*scale)),h=Math.max(required.h,Math.floor(desired[i].h*scale));
      const preferred=i===entrance?start:center(room);
      let best=null, distance=Infinity;
      for(let y=1;y+h<height;y++)for(let x=1;x+w<width;x++){
        const candidate={x,y,w,h};
        if(placed.some(p=>overlaps(candidate,p,1)))continue;
        const score=(x+w/2-preferred.x)**2+(y+h/2-preferred.y)**2;
        if(score<distance){best=candidate;distance=score;}
      }
      if(!best)break;
      placed.push({...best,index:i});
    }
    if(placed.length===rooms.length){
      for(const {index,x,y,w,h} of placed)Object.assign(rooms[index],{x,y,w,h});
      return true;
    }
  }
  throw Error('The indoor blueprint cannot fit its distinct authored rooms into the grid.');
}
function assertDistinctLayout(dungeon) {
  const rooms=dungeon.indoorRooms||[],layout=dungeon.indoorLayout;
  if(!rooms.length || !distinctRooms(rooms))throw Error('Indoor blueprint has overlapping or duplicate room footprints.');
  if(layout.corridors.some(c=>c.from.x===c.to.x&&c.from.y===c.to.y))throw Error('Indoor blueprint has a zero-length corridor.');
  const nav=makeNavigation(dungeon),connected=reachable(nav,dungeon.start);
  for(const r of rooms){
    let seen=false;
    for(let y=r.y;y<r.y+r.h&&!seen;y++)for(let x=r.x;x<r.x+r.w;x++)if(connected.seen[y*nav.width+x]){seen=true;break;}
    if(!seen)throw Error('Indoor blueprint contains a room with no reachable floor.');
  }
  return true;
}

function build(dungeon, plan = {}, base = {}) {
  if (!plan || typeof plan !== 'object') plan = {};
  const { width, height } = dungeon.layout;
  if (base.cavernVillage) {
    // The settlement lives beneath one continuous cave roof, not in a house-sized room maze.
    plan = { rooms: [{ x: .03, y: .03, w: .94, h: .94, shape: 'irregular', role: 'entrance', clearance: 14 }], corridors: [] };
    base = { ...base, ceil: 14 };
  }
  // world1 GENRE_ARCH: when the designer authored no rooms, a homebrew genre room shape (main street, storefront,
  // timber church nave, mine tunnel, corridor grid, ship deck...) supplies the plan; the carving/repair below is unchanged.
  if (!(Array.isArray(plan.rooms) && plan.rooms.length) && !base.cavernVillage) {
    try { const a = dungeon.genreArch || require('./genreLayer').archFor({ name: dungeon.sceneSpec?.roomName || dungeon.roomName || '', roomKey: dungeon.generation?.roomKey || '', seed: dungeon.generation?.seed || '' });
      const shaped = a && require('../assets/genreArchitecture').roomPlan(a.shape, dungeon.generation?.seed || a.zone);
      if (shaped) { plan = { ...plan, ...shaped }; dungeon.genreShape = a.shape; } } catch { /* keep the default plan */ }
  }
  const venue=dungeon.sceneSpec?.city?.venue;
  const strictDistinct=plan.strictDistinctRooms===true&&!venue&&!base.cavernVillage;
  if(venue&&!base.cavernVillage)plan=require('./cityVenueLayout').fit(plan,venue,width,height,dungeon.sceneSpec?.city?.architecture);
  if(plan.venueBounds)dungeon.cityVenueBounds=plan.venueBounds;
  const envelope=plan.venueBounds,outline=envelope?.outline,Footprints=require('../assets/cityBuildingFootprints');
  const insideEnvelope=(x,y)=>!outline||Footprints.contains(outline,(x-envelope.left+.5)/envelope.width,(y-envelope.top+.5)/envelope.depth);
  const rng = random(`${dungeon.generation?.seed || dungeon.blueprint?.seed || 'indoor'}:blueprint`);
  const minimumClearance=dungeon.sceneSpec?.city?.architecture?.plan?1.2:2;
  const floor = finite(base.floor, 0), clearance = clamp(finite(base.ceil, 2.5), minimumClearance, 14);
  const cells = dungeon.cells;
  const architecture = base.architecture || dungeon.sceneSpec?.architecture;
  const underground = isNaturalUnderground({ indoor: true, architecture, biome: dungeon.classification?.biome });
  const defaultShape = underground && architecture !== 'mine' ? 'irregular' : 'hall';
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) cells[`${x},${y}`] = {
    tile: 'wall', feature: null, floorHeight: floor, ceilHeight: floor + clearance
  };
  const rooms = [];
  const authored = Array.isArray(plan.rooms) ? plan.rooms : [];
  const levels = Array.isArray(plan.heightLevels) ? plan.heightLevels : [];
  for (const r of authored.slice(0, 16)) {
    if (!r || ![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0) continue;
    const w = clamp(Math.floor(r.w * width), 3, width - 2), h = clamp(Math.floor(r.h * height), 3, height - 2);
    rooms.push({ x: clamp(Math.floor(r.x * (width - 1)), 1, width - w - 1),
      y: clamp(Math.floor(r.y * (height - 1)), 1, height - h - 1), w, h,
      role: ROLES.has(r.role) ? r.role : 'chamber',...(r.venueUse?{venueUse:r.venueUse}:{}),
      shape: ['hall', 'round', 'irregular'].includes(r.shape) ? r.shape : defaultShape,
      ...(ROOFS.has(r.roofStyle) ? { roofStyle: r.roofStyle } : {}),
      ...(['plain', 'doric', 'ionic', 'corinthian'].includes(r.columnOrder) ? { columnOrder: r.columnOrder } : {}),
      floor: floor + clamp(finite(r.floor, finite(levels[rooms.length % (levels.length || 1)], 0)), -8, 12),
      clearance: clamp(finite(r.clearance, clearance), minimumClearance, 14) });
  }
  if (!rooms.length) {
    const count = clamp(Math.floor(finite(plan.roomCount, 8)), 4, 12);
    const scale = clamp(Math.min(width, height) / 32, 1, 3);
    for (let attempt = 0; rooms.length < count && attempt < count * 40; attempt++) {
      const w = clamp(Math.floor((4 + rng() * 6) * scale), 3, width - 2);
      const h = clamp(Math.floor((4 + rng() * 6) * scale), 3, height - 2);
      const r = { x: rooms.length ? 1 + Math.floor(rng() * (width - w - 2)) :
        clamp(dungeon.start.x - Math.floor(w / 2), 1, width - w - 1),
      y: rooms.length ? 1 + Math.floor(rng() * (height - h - 2)) :
        clamp(dungeon.start.y - Math.floor(h / 2), 1, height - h - 1), w, h,
      role: rooms.length ? 'chamber' : 'entrance', shape: defaultShape, clearance,
      floor: floor + finite(levels[rooms.length % (levels.length || 1)], rooms.length ? Math.floor(rng() * 5) * 0.5 - 1 : 0) };
      if (rooms.some(a => r.x <= a.x + a.w && r.x + r.w >= a.x && r.y <= a.y + a.h && r.y + r.h >= a.y)) continue;
      rooms.push(r);
    }
  }
  const requirements=strictDistinct?fitRequirements(rooms,plan,width,height,architecture):null;
  const authoredRoute=strictDistinct&&Array.isArray(plan.mainRoute?.roomIndices)&&plan.mainRoute.roomIndices.length>=2;
  const repacked=strictDistinct&&packDistinct(rooms,width,height,dungeon.start,requirements,architecture,authoredRoute);
  if(requirements)for(let i=0;i<rooms.length;i++)if(requirements[i].full)rooms[i].shape='hall';
  const reservedModules=new Uint8Array(width*height);
  const moduleSites=[];
  if(strictDistinct)for(const request of plan.modules||[]){
    const site=moduleSite(request,rooms[request?.room],true);
    if(!site)throw Error('Indoor architecture module has no valid chamber footprint.');
    rooms[request.room].shape='hall';
    moduleSites.push({...site,room:request.room});
    for(let y=site.y;y<site.y+site.height;y++)for(let x=site.x;x<site.x+site.width;x++)reservedModules[y*width+x]=1;
  }
  for (const r of rooms) {
    if ((underground || base.coveredStorey) && r.role === 'courtyard') r.role = 'chamber';
    const phase = r.shape === 'irregular' ? rng() * Math.PI * 2 : 0;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const dx = (x + .5 - r.x - r.w / 2) / (r.w / 2), dy = (y + .5 - r.y - r.h / 2) / (r.h / 2);
      const edge = r.shape === 'irregular' ? .88 + .08 * Math.sin(Math.atan2(dy, dx) * 5 + phase) : 1;
      if (r.shape !== 'hall' && Math.hypot(dx, dy) > edge) continue;
      Object.assign(cells[`${x},${y}`], { tile: 'floor', floorHeight: r.floor, ceilHeight: r.floor + r.clearance });
    }
  }
  if(moduleSites.length)for(const site of moduleSites)for(let y=site.y;y<site.y+site.height;y++)for(let x=site.x;x<site.x+site.width;x++)
    cells[`${x},${y}`].architectureModuleReserved=true;
  // Keep corridor ramps and spawn clearance out of architectural module sites.
  // The room remains connected through its surrounding walkable perimeter.
  if(moduleSites.length)for(const room of rooms){
    const nominal=center(room);
    if(!reservedModules[nominal.y*width+nominal.x])continue;
    let best=null,distance=Infinity;
    for(let y=room.y;y<room.y+room.h;y++)for(let x=room.x;x<room.x+room.w;x++){
      if(reservedModules[y*width+x]||cells[`${x},${y}`].tile!=='floor')continue;
      const score=(x-nominal.x)**2+(y-nominal.y)**2;
      if(score<distance){distance=score;best={x,y};}
    }
    if(!best)throw Error('Architecture module leaves no accessible approach within its chamber.');
    room.walkableCenter=best;
  }
  const entrance = rooms.find(r => r.role === 'entrance') || rooms.find(r => inside(r, dungeon.start)) || rooms[0];
  if (authoredRoute&&!inside(entrance,dungeon.start)||!rooms.some(r => inside(r, dungeon.start)) || cells[`${dungeon.start.x},${dungeon.start.y}`]?.tile !== 'floor' ||
    reservedModules[dungeon.start.y*width+dungeon.start.x]) dungeon.start = center(entrance);
  // Corridors on an authored route must not cut through unrelated chambers.
  // Room ownership is bounded build-time scratch storage, never a frame cost.
  const owners=authoredRoute?new Int16Array(width*height).fill(-1):null;
  if(owners)for(const [i,r] of rooms.entries())for(let y=r.y;y<r.y+r.h;y++)for(let x=r.x;x<r.x+r.w;x++)owners[y*width+x]=i;
  const corridors = [];
  const endpoint = (value, index) => {
    if (Number.isInteger(index) && rooms[index]) return center(rooms[index]);
    if (Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)) return {
      x: clamp(Math.floor(value[0] * (width - 1)), 1, width - 2),
      y: clamp(Math.floor(value[1] * (height - 1)), 1, height - 2) };
    return null;
  };
  function connect(from, to, request = {}, repaired = false) {
    if(strictDistinct&&from.x===to.x&&from.y===to.y)return;
    const prior=strictDistinct?corridors.find(c=>(c.from.x===from.x&&c.from.y===from.y&&c.to.x===to.x&&c.to.y===to.y)||(c.from.x===to.x&&c.from.y===to.y&&c.to.x===from.x&&c.to.y===from.y)):null;
    if(prior&&!repaired)return;
    if(prior?.mainRoute&&repaired)request={...request,width:prior.width,mainRoute:true,fromRoom:prior.fromRoom,toRoom:prior.toRoom,style:prior.style};
    const fromIndex=Number.isInteger(request.fromRoom)?request.fromRoom:rooms.findIndex(r=>inside(r,from));
    const toIndex=Number.isInteger(request.toRoom)?request.toRoom:rooms.findIndex(r=>inside(r,to));
    const permitted=i=>!owners||owners[i]<0||owners[i]===fromIndex||owners[i]===toIndex;
    let points = [{ ...from }];
    const horizontal = request.style === 'H' || request.style !== 'V' && rng() < 0.5;
    let { x, y } = from;
    if(moduleSites.length||authoredRoute){
      const parent=new Int32Array(width*height).fill(-1),queue=new Int32Array(width*height);
      const first=from.y*width+from.x,last=to.y*width+to.x;
      parent[first]=first;queue[0]=first;let head=0,tail=1;
      const directions=horizontal?[[1,0],[-1,0],[0,1],[0,-1]]:[[0,1],[0,-1],[1,0],[-1,0]];
      while(head<tail&&parent[last]<0){
        const i=queue[head++],x=i%width,y=Math.floor(i/width);
        for(const [dx,dy] of directions){
          const nx=x+dx,ny=y+dy,j=ny*width+nx;
          if(nx<1||ny<1||nx>=width-1||ny>=height-1||reservedModules[j]||parent[j]>=0||!permitted(j))continue;
          parent[j]=i;queue[tail++]=j;
        }
      }
      if(parent[last]<0)throw Error('No corridor route around the reserved architecture modules.');
      points=[];for(let i=last;;i=parent[i]){points.push({x:i%width,y:Math.floor(i/width)});if(i===first)break;}
      points.reverse();x=to.x;y=to.y;
    }else if(outline&&repaired){
      const mid=envelope.left+Math.floor(envelope.width/2);
      while(x!==mid){x+=Math.sign(mid-x);points.push({x,y});}
      while(y!==to.y){y+=Math.sign(to.y-y);points.push({x,y});}
      while(x!==to.x){x+=Math.sign(to.x-x);points.push({x,y});}
    }
    while (x !== to.x || y !== to.y) {
      if (horizontal ? x !== to.x : y === to.y) x += Math.sign(to.x - x);
      else y += Math.sign(to.y - y);
      points.push({ x, y });
    }
    const a = cells[`${from.x},${from.y}`].floorHeight, b = cells[`${to.x},${to.y}`].floorHeight;
    const passage = points.map((p, i) => cells[`${p.x},${p.y}`].tile !== 'floor' ? i : -1).filter(i => i >= 0);
    const begin = repaired ? 0 : passage.length ? passage[0] - 1 : 0;
    const end = repaired ? points.length - 1 : passage.length ? passage[passage.length - 1] + 1 : points.length - 1;
    const span = clamp(Math.round(finite(request.width, 2)), 1, 4);
    points.forEach((p, i) => {
      const z = a + (b - a) * clamp((i - begin) / Math.max(1, end - begin), 0, 1);
      for (let dy = -Math.floor(span / 2); dy < Math.ceil(span / 2); dy++) {
        for (let dx = -Math.floor(span / 2); dx < Math.ceil(span / 2); dx++) {
          const px = p.x + dx, py = p.y + dy;
          if (px < 1 || py < 1 || px >= width - 1 || py >= height - 1 || reservedModules[py*width+px] || !insideEnvelope(px,py)||!permitted(py*width+px)) continue;
          const c = cells[`${px},${py}`];
          // A repaired link may cross existing floors at incompatible heights, especially
          // overlapping chambers. Ramp that narrow path too, retaining its headroom.
          if (c.tile !== 'floor' || repaired) {
            const headroom=c.tile==='floor'?finite(c.ceilHeight-c.floorHeight,clearance):clearance;
            Object.assign(c,{tile:'floor',floorHeight:z,ceilHeight:z+headroom});
          }
          c.navigationReserved = true;
        }
      }
    });
    const roomMeta = { ...(Number.isInteger(request.fromRoom) ? { fromRoom: request.fromRoom } : {}), ...(Number.isInteger(request.toRoom) ? { toRoom: request.toRoom } : {}),
      ...(request.mainRoute?{mainRoute:true,path:points,style:request.style}: {}) };
    if(prior)Object.assign(prior,{width:span,repaired:true,...roomMeta});
    else corridors.push({ from, to, width: span, repaired, ...roomMeta });
  }
  for (const c of (Array.isArray(plan.corridors) ? plan.corridors : []).slice(0, 32)) {
    const from = endpoint(c?.from, c?.fromRoom), to = endpoint(c?.to, c?.toRoom);
    if (from && to) connect(from, to, c);
  }
  // Repair only missing links, rather than replacing the designer's corridor network.
  if(outline){
    for(const [key,c]of Object.entries(cells)){const [x,y]=key.split(',').map(Number);if(!insideEnvelope(x,y)){c.tile='wall';delete c.navigationReserved;}}
    for(const r of rooms){
      const nominal=center(r),points=[];
      for(let y=r.y;y<r.y+r.h;y++)for(let x=r.x;x<r.x+r.w;x++)if(cells[`${x},${y}`]?.tile==='floor')points.push({x,y});
      points.sort((a,b)=>Math.hypot(a.x-nominal.x,a.y-nominal.y)-Math.hypot(b.x-nominal.x,b.y-nominal.y));
      if(points[0])r.walkableCenter=points[0];
    }
    if(!insideEnvelope(dungeon.start.x,dungeon.start.y)||cells[`${dungeon.start.x},${dungeon.start.y}`]?.tile!=='floor')dungeon.start={...center(entrance)};
  }
  let connected = reachable(makeNavigation(dungeon), dungeon.start);
  for (const r of rooms) {
    const to = center(r);
    if (connected.seen[to.y * width + to.x]) continue;
    const linked = rooms.map(center).filter(p => connected.seen[p.y * width + p.x]);
    linked.sort((a, b) => Math.hypot(a.x - to.x, a.y - to.y) - Math.hypot(b.x - to.x, b.y - to.y));
    connect(linked[0] || dungeon.start, to, {}, true);
    connected = reachable(makeNavigation(dungeon), dungeon.start);
  }
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const c = cells[`${x},${y}`];
    if (c.tile !== 'wall') continue;
    const adjacent = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => cells[`${x + dx},${y + dy}`]).filter(n => n.tile === 'floor');
    if (!adjacent.length) continue;
    c.floorHeight = Math.min(floor, ...adjacent.map(n => n.floorHeight));
    c.ceilHeight = Math.max(floor + clearance, ...adjacent.map(n => n.ceilHeight));
  }
  dungeon.indoorRooms = rooms;
  dungeon.indoorHeightLevels = rooms.map(r => r.floor - floor);
  dungeon.indoorLayout = { version: 1, source: rooms.length && authored.length ? 'llm-blueprint' : 'seeded-fallback',
    rooms: rooms.length, corridors, repairedLinks: corridors.filter(c => c.repaired).length,
    reachableCells: connected.count, disconnectedRooms: rooms.filter(r => { const p = center(r); return !connected.seen[p.y * width + p.x]; }).length };
  if(strictDistinct){
    dungeon.indoorLayout.strictDistinct=true;
    dungeon.indoorLayout.repacked=repacked;
    assertDistinctLayout(dungeon);
  }
  if (plan.designProfile) {
    dungeon.indoorLayout.source = 'genre-designed';
    dungeon.indoorLayout.designProfile = plan.designProfile;
  }
  if(venue&&!base.deferCityFurnishings)require('./cityVenueLayout').furnish(dungeon,venue);
  try { require('./blueprintSpatialComposition').resolveSpatialAnchors(dungeon); } catch {}
  return dungeon.indoorLayout;
}

function validatePostRepack(dungeon, options) { return require('./blueprintSpatialComposition').validatePostRepack(dungeon, options); }
module.exports = { build, assertDistinctLayout, validatePostRepack, ROLES, ROOFS };
