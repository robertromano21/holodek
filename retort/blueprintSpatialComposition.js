'use strict';

const { makeNavigation, reachable } = require('./sceneArchitecture');
const { isNaturalUnderground } = require('./undergroundEnvironments');

const VERSION = 1;
const DISTINCTIVE_ROOFS = new Set([
  'ribbed', 'domed', 'fan', 'pendentive', 'squinch', 'groin', 'coffered', 'gold-coffered', 'hammerbeam'
]);
const DESTINATION_ROLES = new Set(['sanctum', 'shrine', 'rotunda', 'keep']);
const MAX_APPROACH_TURNS = 5;
const maxApproachLength = (grid = 64) => Math.max(54, Math.round((Number(grid) || 64) * 0.85));

const centerOf = (r) => r.walkableCenter || ({
  x: r.x + Math.floor(r.w / 2),
  y: r.y + Math.floor(r.h / 2)
});

const insideRoom = (r, p) => !!r && !!p &&
  p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;

const isWalkable = (cell) => !!cell && !cell.blocked && !cell.obstacle &&
  (cell.tile === 'floor' || cell.tile === 'door' || !!cell.door || !!cell.exit);

function isRoofedInterior(dungeon, options = {}) {
  const indoor = options.indoor ?? (dungeon?.classification?.indoor !== false && dungeon?.sceneSpec?.indoor !== false);
  if (!indoor) return false;
  const roofPolicy = options.roofPolicy || dungeon?.blueprint?.indoorPlan?.roofPolicy || dungeon?.blueprint?.spatialComposition?.roofPolicy;
  if (roofPolicy === 'open') return false;
  const architecture = options.architecture || dungeon?.sceneSpec?.architecture;
  const biome = options.biome || dungeon?.classification?.biome || dungeon?.sceneSpec?.biome;
  if (isNaturalUnderground({ indoor: true, architecture, biome })) return false;
  return true;
}

function promptGuidance({ indoor, biome, architecture, roofPolicy, venue, authoredRoute=false } = {}) {
  if (venue) return '';
  if (indoor) {
    const natural = isNaturalUnderground({ indoor: true, architecture, biome });
    const roofLine = roofPolicy === 'open' || natural
      ? 'Let natural ceiling height, terrain elevation, or sky openings distinguish the focal destination without forcing masonry vaults.'
      : 'Give the destination chamber taller clearance and/or a distinctive roof or vault style so the main route ends in a visible architectural climax.';
    return [
      'SPATIAL COMPOSITION:',
      authoredRoute?'1) Primary route & circulation: Choose a purposeful ordered progression through your rooms (direct or via 1-2 intermediate rooms, at most 4-5 turns — dramatic delayed reveals without overly winding mazes). Use wider main passages (3-4 tiles) and narrower side passages (2 tiles). Attach secondary spaces to the actual rooms they serve.':
      '1) Primary route & circulation: Establish one legible main progression from the entrance through a primary approach/main space toward a focal destination chamber (for example: entrance -> main hall/nave/passage -> destination/sanctum/focal chamber). Attach secondary spaces (chapels, crypts, alcoves, galleries, guardrooms, side chambers) to the intermediate or focal spaces they logically serve rather than radiating nearly all corridors directly off the entrance. Make main spine corridors (entrance -> approach -> destination) wider (3-4 tiles) than side passages (2 tiles).',
      '2) Footprint & shape variety with deliberate symmetry: Vary room widths, heights, shapes (hall, round, irregular), and floor elevations according to each space\'s purpose instead of repeating identical rectangles. Deliberate architectural symmetry (such as paired flanking chapels or twin alcoves on opposite sides of the main axis) is encouraged.',
      (natural ? '3) Natural framing & vertical hierarchy: Frame the main subterranean route with organic rock formations, ledges, or irregular cavern chambers while keeping '+(authoredRoute?'the chosen reveal and walking lane clear':'the center sightline clear')+' — skip classical colonnades. ' : '3) Rhythmic supports & vertical hierarchy: Frame the main approach toward the destination threshold with matched structural supports (columns, pillars, arch piers, or biome-fitting supports — e.g. an approach colonnade module in monumental/classical spaces) while keeping '+(authoredRoute?'the chosen reveal and walking lane clear':'the center sightline clear')+'; use broken or ruined supports as accents rather than the only supports. Repeat matched intact supports as pairs on both sides of the approach. ') + roofLine,
      '4) Shared threshold: Keep the transition from the main approach into the destination open and legible so architecture and any physical puzzle mechanism share that same threshold sightline.'
    ].join(' ');
  }
  return [
    'SPATIAL COMPOSITION (OUTDOOR):',
    '1) Primary approach & vista: Establish a legible main approach from arrival (0.5, 0.75) toward a primary focal landmark, ruin, or building via connected paths.',
    '2) Variety without templates: Vary landform rises, proportions, and building footprints so every site feels distinct.',
    '3) Shared approach threshold: Frame the focal approach with biome-fitting landmarks or supports while keeping the center trail clear so architecture and any physical puzzle mechanism share the same visible approach threshold.'
  ].join(' ');
}

function inferRoomIndices(rooms, corridors = []) {
  if (!Array.isArray(rooms) || !rooms.length) {
    return { entranceIndex: -1, approachIndex: -1, destinationIndex: -1 };
  }
  const entranceIndex = Math.max(0, rooms.findIndex(r => r?.role === 'entrance'));
  if (rooms.length === 1) {
    return { entranceIndex, approachIndex: entranceIndex, destinationIndex: entranceIndex };
  }

  // Build adjacency from authored or repacked corridors.
  const adj = rooms.map(() => new Set());
  for (const c of corridors) {
    const a = Number.isInteger(c?.fromRoom) ? c.fromRoom : findRoomIndexForPoint(rooms, c?.from);
    const b = Number.isInteger(c?.toRoom) ? c.toRoom : findRoomIndexForPoint(rooms, c?.to);
    if (a >= 0 && b >= 0 && a !== b && a < rooms.length && b < rooms.length) {
      adj[a].add(b);
      adj[b].add(a);
    }
  }

  // Pick approach room: prefer a 'hall' connected to entrance (or largest non-entrance hall).
  let approachIndex = -1;
  const hallCandidates = rooms
    .map((r, i) => ({ r, i, area: (r.w || 0) * (r.h || 0), linkedToEntry: adj[entranceIndex]?.has(i) ? 1 : 0 }))
    .filter(x => x.i !== entranceIndex && x.r?.role === 'hall');
  if (hallCandidates.length) {
    hallCandidates.sort((a, b) => b.linkedToEntry - a.linkedToEntry || b.area - a.area || a.i - b.i);
    approachIndex = hallCandidates[0].i;
  } else {
    const entryNeighbors = [...(adj[entranceIndex] || [])].filter(i => i !== entranceIndex);
    if (entryNeighbors.length) {
      entryNeighbors.sort((a, b) => ((rooms[b].w || 0) * (rooms[b].h || 0)) - ((rooms[a].w || 0) * (rooms[a].h || 0)) || a - b);
      approachIndex = entryNeighbors[0];
    } else {
      approachIndex = entranceIndex === 0 ? 1 : 0;
    }
  }

  // Pick destination room: prefer sanctum/shrine/rotunda/keep connected to approach (or highest clearance / farthest from entrance).
  const destCandidates = rooms
    .map((r, i) => {
      const roleScore = r?.role === 'sanctum' ? 4 : DESTINATION_ROLES.has(r?.role) ? 3 : 0;
      const linkedToApproach = adj[approachIndex]?.has(i) ? 2 : 0;
      const dist = Math.hypot((r.x || 0) - (rooms[entranceIndex].x || 0), (r.y || 0) - (rooms[entranceIndex].y || 0));
      return { r, i, roleScore, linkedToApproach, clearance: Number(r?.clearance || 0), dist };
    })
    .filter(x => x.i !== entranceIndex && x.i !== approachIndex);

  let destinationIndex = approachIndex;
  if (destCandidates.length) {
    destCandidates.sort((a, b) =>
      b.roleScore - a.roleScore ||
      b.linkedToApproach - a.linkedToApproach ||
      b.clearance - a.clearance ||
      b.dist - a.dist ||
      a.i - b.i
    );
    destinationIndex = destCandidates[0].i;
  }

  return { entranceIndex, approachIndex, destinationIndex };
}

function findRoomIndexForPoint(rooms, point) {
  if (!Array.isArray(rooms) || !rooms.length || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return -1;
  const direct = rooms.findIndex(r => insideRoom(r, point));
  if (direct >= 0) return direct;
  let best = -1, bestDist = Infinity;
  for (let i = 0; i < rooms.length; i++) {
    const c = centerOf(rooms[i]);
    const d = Math.hypot(c.x - point.x, c.y - point.y);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

function buildContract(blueprint, { indoor, biome, architecture, roofPolicy, size } = {}) {
  const isIndoor = indoor === true;
  if (isIndoor && Array.isArray(blueprint?.indoorPlan?.rooms) && blueprint.indoorPlan.rooms.length) {
    const rooms = blueprint.indoorPlan.rooms;
    const corridors = Array.isArray(blueprint.indoorPlan.corridors) ? blueprint.indoorPlan.corridors : [];
    const mainRoute=blueprint.indoorPlan.mainRoute;
    const indices=mainRoute?.roomIndices;
    const authored=Array.isArray(indices)&&indices.length>=2&&indices.every(i=>Number.isInteger(i)&&rooms[i])&&new Set(indices).size===indices.length&&rooms[indices[0]].role==='entrance';
    const { entranceIndex, approachIndex, destinationIndex } = authored?{entranceIndex:indices[0],approachIndex:indices.at(-2),destinationIndex:indices.at(-1)}:inferRoomIndices(rooms, corridors);
    const dest = rooms[destinationIndex] || rooms[approachIndex] || rooms[entranceIndex];
    const approach = rooms[approachIndex] || rooms[entranceIndex];
    const roofed = roofPolicy !== 'open' && !isNaturalUnderground({ indoor: true, architecture, biome });
    return {
      version: VERSION,
      indoor: true,
      biome: biome || null,
      architecture: architecture || null,
      roofPolicy: roofPolicy || (roofed ? 'covered' : 'open'),
      primaryRoute: { entranceIndex, approachIndex, destinationIndex,...(authored?{roomIndices:indices.slice(),focalFeature:mainRoute.focalFeature,reveal:mainRoute.reveal}: {}) },
      sharedThreshold: {
        anchorKind: 'threshold',
        fromRoom: approachIndex,
        toRoom: destinationIndex
      },
      supports: {
        flankApproach: true,
        clearCenterAisle: true,
        columnOrder: approach?.columnOrder || dest?.columnOrder || null
      },
      verticalHierarchy: {
        roofed,
        approachClearance: Number.isFinite(approach?.clearance) ? approach.clearance : null,
        destinationClearance: Number.isFinite(dest?.clearance) ? dest.clearance : null,
        destinationRoofStyle: dest?.roofStyle || null
      }
    };
  }

  // Outdoor contract from LLM's authored buildings/paths/landforms.
  const buildings = Array.isArray(blueprint?.buildings) ? blueprint.buildings : [];
  const paths = Array.isArray(blueprint?.paths) ? blueprint.paths : [];
  let focalBuildingIndex = -1;
  let focalPoint = [0.5, 0.35];
  if (buildings.length) {
    let bestArea = -1;
    buildings.forEach((b, i) => {
      const area = (b?.w || 0) * (b?.h || 0);
      if (area > bestArea) { bestArea = area; focalBuildingIndex = i; }
    });
    const b = buildings[focalBuildingIndex];
    focalPoint = [
      Math.max(0.05, Math.min(0.95, (b.x || 0.5) + (b.w || 0.1) * 0.5)),
      Math.max(0.05, Math.min(0.95, (b.y || 0.35) + (b.h || 0.1)))
    ];
  } else if (paths.length && Array.isArray(paths[0]?.to) && paths[0].to.length === 2) {
    focalPoint = [paths[0].to[0], paths[0].to[1]];
  }
  return {
    version: VERSION,
    indoor: false,
    biome: biome || null,
    architecture: architecture || null,
    roofPolicy: 'open',
    primaryRoute: { entry: [0.5, 0.75], focalBuildingIndex, focalPoint },
    sharedThreshold: {
      anchorKind: 'approach-landmark',
      approachPoint: [0.5, 0.75],
      thresholdPoint: focalPoint
    },
    supports: { flankApproach: true, clearCenterAisle: true },
    verticalHierarchy: { roofed: false }
  };
}

function snapWalkable(dungeon, target, reach) {
  const { width: w, height: h } = dungeon.layout || {};
  if (!w || !h) return null;
  const tx = Math.max(1, Math.min(w - 2, Math.round(target.x)));
  const ty = Math.max(1, Math.min(h - 2, Math.round(target.y)));
  const direct = dungeon.cells?.[`${tx},${ty}`];
  if (isWalkable(direct) && (!reach || reach.seen[ty * w + tx])) return { x: tx, y: ty };
  let best = null, bestDist = Infinity;
  const maxR = Math.min(14, Math.max(6, Math.floor(Math.min(w, h) / 4)));
  for (let r = 1; r <= maxR && !best; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const x = tx + dx, y = ty + dy;
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        if (reach && !reach.seen[y * w + x]) continue;
        if (!isWalkable(dungeon.cells?.[`${x},${y}`])) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) { bestDist = d; best = { x, y }; }
      }
    }
  }
  return best;
}

function traceSightline(dungeon, from, to, room) {
  const cells = dungeon.cells || {};
  const dx = to.x - from.x, dy = to.y - from.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
  const aisleCells = [];
  const blockedCells = [];
  const seen = new Set();
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(from.x + (dx * i) / steps);
    const y = Math.round(from.y + (dy * i) / steps);
    const key = `${x},${y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (room && !insideRoom(room, { x, y })) continue;
    aisleCells.push(key);
    const c = cells[key];
    if (!c || c.tile === 'pillar' || (!isWalkable(c) && !c.puzzleFixture)) {
      blockedCells.push({ x, y, key, tile: c?.tile || 'missing' });
    }
  }
  return {
    from,
    to,
    length: +Math.hypot(dx, dy).toFixed(2),
    clear: blockedCells.length === 0,
    blockedCells,
    aisleCells
  };
}

function featureSightline(dungeon,from,to){
  const view=traceSightline(dungeon,from,to,null),target=`${to.x},${to.y}`;
  view.blockedCells=view.blockedCells.filter(cell=>cell.key!==target);
  view.clear=view.blockedCells.length===0;
  return view;
}

function firstVisibleIndex(dungeon,points,target,reach){
  const {width}=dungeon.layout,cells=dungeon.cells;
  for(let i=0;i<points.length;i++){
    const from=points[i],dx=target.x-from.x,dy=target.y-from.y,steps=Math.ceil(Math.hypot(dx,dy));
    if(!steps||!reach.seen[from.y*width+from.x])continue;
    let clear=true;
    for(let j=0;j<steps;j++){
      const x=Math.round(from.x+dx*j/steps),y=Math.round(from.y+dy*j/steps),cell=cells[`${x},${y}`];
      if(x===target.x&&y===target.y)continue;
      if(!cell||cell.tile==='pillar'||!isWalkable(cell)&&!cell.puzzleFixture){clear=false;break;}
    }
    if(clear)return i;
  }
  return -1;
}

// Resolve the authored route against the corridor center paths actually carved
// on the grid. A vista is independent of the walking lane; the player may turn
// several corners before seeing a focal chamber.
function authoredAnchors(dungeon, rooms, corridors, route) {
  const indices=route.roomIndices;
  const entranceIndex=indices[0],approachIndex=indices.at(-2),destinationIndex=indices.at(-1);
  const entranceCenter=centerOf(rooms[entranceIndex]),approachCenter=centerOf(rooms[approachIndex]),destinationCenter=centerOf(rooms[destinationIndex]);
  const points=[],missingLinks=[],legs=[];
  for(let i=1;i<indices.length;i++){
    const from=indices[i-1],to=indices[i];
    const link=corridors.find(c=>c.mainRoute&&linksRooms(corridorRoomPair(c,rooms),from,to));
    if(!link||!Array.isArray(link.path)||link.path.length<2){missingLinks.push([from,to]);continue;}
    const start=centerOf(rooms[from]);
    const segment=link.path[0].x===start.x&&link.path[0].y===start.y?link.path:link.path.slice().reverse();
    legs.push(segment);
    for(const p of segment)if(!points.length||points.at(-1).x!==p.x||points.at(-1).y!==p.y)points.push(p);
  }
  if(!points.length)points.push(entranceCenter);
  const nav=makeNavigation(dungeon),reach=reachable(nav,dungeon.start);
  const first=points[0],firstIndex=first.y*nav.width+first.x;
  if(reach.seen[firstIndex]&&(first.x!==dungeon.start.x||first.y!==dungeon.start.y)){
    const lead=[];
    for(let i=reach.parent[firstIndex];i>=0;i=reach.parent[i])lead.push({x:i%nav.width,y:Math.floor(i/nav.width)});
    points.unshift(...lead.reverse());
  }
  const finalLeg=legs.at(-1)||points;
  const destinationRoom=rooms[destinationIndex],approachRoom=rooms[approachIndex];
  const entry=finalLeg.findIndex(p=>insideRoom(destinationRoom,p));
  const threshold=entry>=0?finalLeg[entry]:destinationCenter;
  const before=finalLeg[Math.max(0,entry-1)]||approachCenter;
  const dx=threshold.x-before.x,dy=threshold.y-before.y,len=Math.max(1,Math.hypot(dx,dy));
  const approachPoints=finalLeg.filter(p=>insideRoom(approachRoom,p));
  const approachEnd=approachPoints.at(-1)||approachCenter;
  // Use the final straight portion inside the approach for support placement.
  let approachStart=approachPoints[0]||approachCenter;
  for(let i=approachPoints.length-2;i>0;i--){
    const a=approachPoints[i-1],b=approachPoints[i],c=approachPoints[i+1];
    if(b.x-a.x!==c.x-b.x||b.y-a.y!==c.y-b.y){approachStart=b;break;}
  }
  const approachSightline=traceSightline(dungeon,approachStart,approachEnd,approachRoom);

  const request=route.reveal||{},kind=request.kind||'threshold';
  let requestedRoom=indices.includes(request.roomIndex)?request.roomIndex:
    kind==='arrival'?entranceIndex:kind==='gallery'?indices.find(i=>rooms[i].role==='gallery')??approachIndex:approachIndex;
  const inRequested=points.map((point,i)=>({point,i})).filter(row=>insideRoom(rooms[requestedRoom],row.point));
  const center=centerOf(rooms[requestedRoom]);
  let desired=request.position==='entry'?inRequested[0]:request.position==='exit'?inRequested.at(-1):
    inRequested.slice().sort((a,b)=>Math.hypot(a.point.x-center.x,a.point.y-center.y)-Math.hypot(b.point.x-center.x,b.point.y-center.y))[0];
  if(kind==='turn'&&inRequested.length){
    const turns=inRequested.filter(({i})=>i>0&&i<points.length-1&&(points[i].x-points[i-1].x!==points[i+1].x-points[i].x||points[i].y-points[i-1].y!==points[i+1].y-points[i].y));
    if(turns.length)desired=turns.sort((a,b)=>Math.abs(a.i-(desired?.i||0))-Math.abs(b.i-(desired?.i||0)))[0];
  }
  desired ||= {point:approachCenter,i:Math.max(0,points.length-2)};
  const previous=dungeon.spatialAnchors;
  const sameRoute=previous?.mainRoute?.join(',')===indices.join(',');
  // Keep the resolved reveal fixed after architecture and scenery are added so
  // the final check detects an obstructed view rather than moving its camera.
  let target=sameRoute&&previous.reveal?.target?previous.reveal.target:destinationCenter;
  const previousFeature=sameRoute?previous.reveal?.featurePoint:null;
  const targetIsFeature=previousFeature&&previousFeature.x===target.x&&previousFeature.y===target.y;
  let view=sameRoute&&previous.reveal?.point?(targetIsFeature?featureSightline(dungeon,previous.reveal.point,target):traceSightline(dungeon,previous.reveal.point,target,null)):null;
  if(!view){
    // Find a focal site inside the authored destination whose first actual
    // visibility best fulfills the selected reveal. Sample bounded positions
    // within the room; the model's geometry and route are never replaced.
    const r=destinationRoom,samples=[destinationCenter],sampleKeys=new Set([`${destinationCenter.x},${destinationCenter.y}`]);
    for(const fx of [.15,.3,.5,.7,.85])for(const fy of [.15,.3,.5,.7,.85]){
      const p={x:r.x+Math.floor((r.w-1)*fx),y:r.y+Math.floor((r.h-1)*fy)},key=`${p.x},${p.y}`,cell=dungeon.cells[key];
      if(sampleKeys.has(key)||!isWalkable(cell)||!reach.seen[p.y*nav.width+p.x]||cell.architectureModuleReserved)continue;
      samples.push(p);sampleKeys.add(key);
    }
    const isFeature=route.focalFeature&&route.focalFeature!=='architecture';
    let best=null,bestScore=Infinity;
    for(const site of samples){
      const first=firstVisibleIndex(dungeon,points,site,reach);
      if(first<0)continue;
      const cost=Math.abs(first-desired.i)*3+Math.hypot(site.x-destinationCenter.x,site.y-destinationCenter.y)*.25+
        (isFeature&&dungeon.cells[`${site.x},${site.y}`]?.navigationReserved?12:0);
      if(cost<bestScore){bestScore=cost;best={site,first};}
    }
    if(best){target=best.site;view=traceSightline(dungeon,points[best.first],target,null);}
    else view=traceSightline(dungeon,desired.point,target,null);
  }
  const mainRouteKeys=[...new Set(points.map(p=>`${p.x},${p.y}`))];
  const featureView=previousFeature?featureSightline(dungeon,view.from,previousFeature):null;
  const featureKeys=featureView?featureView.aisleCells.slice(0,-1):[];
  const protectedAisle=new Set([...mainRouteKeys,...view.aisleCells,...approachSightline.aisleCells,...featureKeys]);
  // A chosen focal prop may occupy its own visible site, but no walking cell.
  if(route.focalFeature&&route.focalFeature!=='architecture'&&!mainRouteKeys.includes(`${target.x},${target.y}`))protectedAisle.delete(`${target.x},${target.y}`);
  const firstVisibleStep=firstVisibleIndex(dungeon,points,previousFeature||target,reach);
  for(const key of approachSightline.aisleCells){
    const [x,y]=key.split(',').map(Number),horizontal=Math.abs(approachEnd.x-approachStart.x)>=Math.abs(approachEnd.y-approachStart.y);
    for(const s of [-1,1]){const p={x:x+(horizontal?0:s),y:y+(horizontal?s:0)};if(insideRoom(approachRoom,p))protectedAisle.add(`${p.x},${p.y}`);}
  }
  return {version:VERSION,indoor:true,entranceIndex,approachIndex,destinationIndex,entranceCenter,approachCenter,destinationCenter,
    mainRoute:indices.slice(),mainRouteKeys,mainRoutePoints:points,missingRouteLinks:missingLinks,
    focalFeature:route.focalFeature||'architecture',threshold:{...threshold,direction:{dx:dx/len,dy:dy/len}},
    reveal:{kind,requestedRoom,requestedPosition:request.position||'center',requestedPoint:desired.point,
      roomIndex:rooms.findIndex(r=>insideRoom(r,view.from)),point:view.from,target,clear:view.clear,
      firstVisiblePoint:firstVisibleStep>=0?points[firstVisibleStep]:null,firstVisibleStep,
      ...(featureView?{featurePoint:previousFeature,featureSightline:featureKeys,featureVisible:featureView.clear}:{}),
      adjusted:view.from.x!==desired.point.x||view.from.y!==desired.point.y},
    sightline:view,approachSightline,centerAisleKeys:[...protectedAisle]};
}

function resolveSpatialAnchors(dungeon) {
  if (!dungeon || !dungeon.layout || !dungeon.cells) return null;
  const { width: w, height: h } = dungeon.layout;
  const rooms = Array.isArray(dungeon.indoorRooms) ? dungeon.indoorRooms : [];
  const corridors = Array.isArray(dungeon.indoorLayout?.corridors) ? dungeon.indoorLayout.corridors : [];
  const contract = dungeon.blueprint?.spatialComposition || null;

  if (rooms.length) {
    const authored=contract?.primaryRoute;
    if(Array.isArray(authored?.roomIndices)&&authored.roomIndices.length>=2&&authored.roomIndices.every(i=>rooms[i])){
      const anchors=authoredAnchors(dungeon,rooms,corridors,authored);
      dungeon.spatialAnchors=anchors;return anchors;
    }
    const inferred = inferRoomIndices(rooms, corridors);
    const validIdx = (idx) => Number.isInteger(idx) && idx >= 0 && idx < rooms.length;
    const entranceIndex = validIdx(contract?.primaryRoute?.entranceIndex) ? contract.primaryRoute.entranceIndex : inferred.entranceIndex;
    const approachIndex = validIdx(contract?.primaryRoute?.approachIndex) ? contract.primaryRoute.approachIndex : inferred.approachIndex;
    const destinationIndex = validIdx(contract?.primaryRoute?.destinationIndex) ? contract.primaryRoute.destinationIndex : inferred.destinationIndex;

    const entranceRoom = rooms[entranceIndex];
    const approachRoom = rooms[approachIndex] || entranceRoom;
    const destinationRoom = rooms[destinationIndex] || approachRoom;
    const approachCenter = centerOf(approachRoom);
    const destCenter = centerOf(destinationRoom);

    // Find the concrete threshold point where approachRoom faces destinationRoom.
    const dx = destCenter.x - approachCenter.x;
    const dy = destCenter.y - approachCenter.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len, uy = dy / len;

    let threshold = null;
    if (approachIndex !== destinationIndex) {
      // Pick the walkable cell inside approachRoom closest to destinationRoom's center
      // along the facing boundary (1 tile inside the wall so it is reachable & visible).
      let bestDist = Infinity;
      for (let y = approachRoom.y; y < approachRoom.y + approachRoom.h; y++) {
        for (let x = approachRoom.x; x < approachRoom.x + approachRoom.w; x++) {
          const onEdge = x === approachRoom.x || x === approachRoom.x + approachRoom.w - 1 ||
            y === approachRoom.y || y === approachRoom.y + approachRoom.h - 1;
          if (!onEdge) continue;
          const cell = dungeon.cells[`${x},${y}`];
          if (!isWalkable(cell)) continue;
          const d = Math.hypot(x - destCenter.x, y - destCenter.y);
          if (d < bestDist) { bestDist = d; threshold = { x, y }; }
        }
      }
    }
    if (!threshold) {
      // Single-room or fallback: pick far end of approachRoom along facing direction from start.
      const sx = dungeon.start?.x ?? approachCenter.x, sy = dungeon.start?.y ?? approachCenter.y;
      const fx = Math.abs(approachCenter.x - sx) >= Math.abs(approachCenter.y - sy) ? Math.sign(approachCenter.x - sx) || 0 : 0;
      const fy = fx === 0 ? (Math.sign(approachCenter.y - sy) || -1) : 0;
      threshold = snapWalkable(dungeon, {
        x: approachCenter.x + fx * Math.max(1, Math.floor(approachRoom.w / 2) - 1),
        y: approachCenter.y + fy * Math.max(1, Math.floor(approachRoom.h / 2) - 1)
      }) || approachCenter;
    }

    const sightline = traceSightline(dungeon, approachCenter, threshold, approachRoom);
    const aisleSet = new Set(sightline.aisleCells);
    // Reserve a 1-tile half-width center aisle around the sightline inside approachRoom.
    const perpX = Math.abs(ux) >= Math.abs(uy) ? 0 : 1;
    const perpY = Math.abs(ux) >= Math.abs(uy) ? 1 : 0;
    const protectedAisle = new Set();
    for (const key of aisleSet) {
      const [x, y] = key.split(',').map(Number);
      protectedAisle.add(key);
      for (const s of [-1, 1]) {
        const nx = x + perpX * s, ny = y + perpY * s;
        if (insideRoom(approachRoom, { x: nx, y: ny })) protectedAisle.add(`${nx},${ny}`);
      }
    }

    const anchors = {
      version: VERSION,
      indoor: true,
      entranceIndex,
      approachIndex,
      destinationIndex,
      entranceCenter: centerOf(entranceRoom),
      approachCenter,
      destinationCenter: destCenter,
      threshold: { ...threshold, direction: { dx: +ux.toFixed(3), dy: +uy.toFixed(3) } },
      sightline,
      centerAisleKeys: [...protectedAisle]
    };
    dungeon.spatialAnchors = anchors;
    return anchors;
  }

  // Outdoor anchor resolution: only bind a remote threshold when the blueprint authored a focal site/path.
  const reach = dungeon.start ? reachable(makeNavigation(dungeon), dungeon.start) : null;
  const start = dungeon.start || { x: Math.floor(w / 2), y: Math.floor(h * 0.75) };
  const rawFocal = contract?.sharedThreshold?.thresholdPoint || null;
  if (!rawFocal) {
    const anchors = { version: VERSION, indoor: false, entranceCenter: start, approachCenter: start, destinationCenter: start, threshold: null, sightline: { from: start, to: start, length: 0, clear: true, blockedCells: [], aisleCells: [] }, centerAisleKeys: [] };
    dungeon.spatialAnchors = anchors;
    return anchors;
  }
  const rawTarget = { x: Math.floor(rawFocal[0] * (w - 1)), y: Math.floor(rawFocal[1] * (h - 1)) };
  const threshold = snapWalkable(dungeon, rawTarget, reach) || snapWalkable(dungeon, start, reach) || start;
  const dx = threshold.x - start.x, dy = threshold.y - start.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const anchors = {
    version: VERSION,
    indoor: false,
    entranceCenter: start,
    approachCenter: start,
    destinationCenter: threshold,
    threshold: { ...threshold, direction: { dx: +(dx / len).toFixed(3), dy: +(dy / len).toFixed(3) } },
    sightline: { from: start, to: threshold, length: +len.toFixed(2), clear: true, blockedCells: [], aisleCells: [] },
    centerAisleKeys: []
  };
  dungeon.spatialAnchors = anchors;
  return anchors;
}


function corridorRoomPair(c, rooms) {
  const a = Number.isInteger(c?.fromRoom) ? c.fromRoom : findRoomIndexForPoint(rooms, c?.from);
  const b = Number.isInteger(c?.toRoom) ? c.toRoom : findRoomIndexForPoint(rooms, c?.to);
  return [a, b];
}

function linksRooms(pair, i, j) {
  const [a, b] = pair;
  return i !== j && ((a === i && b === j) || (a === j && b === i));
}

// Processional spine: every consecutive authored route leg must be wider than
// secondary passages. Legacy blueprints retain their inferred two-leg check.
function checkSpineCorridorWidths(dungeon, rooms, corridors, anchors, issues, metrics) {
  metrics.spineCorridorWidths = [];
  metrics.sideCorridorWidths = [];
  if (!anchors || rooms.length < 3 || !corridors.length) return;
  const { entranceIndex, approachIndex, destinationIndex } = anchors;
  if (approachIndex === entranceIndex && destinationIndex === entranceIndex) return;
  const route=anchors.mainRoute||[entranceIndex,approachIndex,destinationIndex];
  const spine = [], side = [];
  for (const c of corridors) {
    if (!c || c.repaired&&!c.mainRoute) continue;
    const pair = corridorRoomPair(c, rooms);
    if (pair[0] < 0 || pair[1] < 0 || pair[0] === pair[1]) continue;
    const width = Number.isFinite(Number(c.width)) ? Number(c.width) : 2;
    if (route.some((room,i)=>i>0&&linksRooms(pair,route[i-1],room))) spine.push(width);
    else side.push(width);
  }
  metrics.spineCorridorWidths = spine;
  metrics.sideCorridorWidths = side;
  if (!spine.length || !side.length) return;
  const minSpine = Math.min(...spine);
  const maxSide = Math.max(...side);
  metrics.minSpineCorridorWidth = minSpine;
  metrics.maxSideCorridorWidth = maxSide;
  if (minSpine < 3 || minSpine <= maxSide) {
    issues.push({
      code: 'spine-corridor-not-processional',
      stage: 'connections',
      severity: 'error',
      message: 'Main spine corridors are not wider than the side passages after repacking: spine widths [' + spine.join(', ') + '] (rooms '+route.join(' -> ')+') vs side passage widths [' + side.join(', ') + ']. Make the main spine corridors wider (3-4 tiles) than the side passages (2 tiles) so the processional axis reads immediately; keep side passages narrower.',
      detail: { spineCorridorWidths: spine, sideCorridorWidths: side, minSpine, maxSide }
    });
  }
}

function isSupportCell(cell) {
  if (!cell) return false;
  if (cell.tile === 'pillar' || cell.feature === 'pillar' || cell.architectureRole === 'roof-support') return true;
  return typeof cell.tile === 'string' && cell.tile.startsWith('custom_') && /pillar|column/.test(cell.tile) && !/drum|rubble|fragment/.test(cell.tile);
}

function authoredSupportIntent(dungeon) {
  const modules = dungeon?.blueprint?.indoorPlan?.modules;
  if (Array.isArray(modules) && modules.some(m => m && ['colonnade', 'cloister'].includes(m.type))) return 'colonnade-module';
  if (Array.isArray(dungeon?.pillarVolumes) && dungeon.pillarVolumes.some(v => v && v.count > 0)) return 'pillar-volume';
  if (Array.isArray(dungeon?.blueprint?.volumes) && dungeon.blueprint.volumes.some(v => v && v.tile === 'pillar')) return 'pillar-volume';
  const landmarks = dungeon?.sceneSpec?.landmarks;
  if (Array.isArray(landmarks) && landmarks.some(l => l && (/pillar|column/.test(String(l.type || '')) || l.prim?.shape === 'column'))) return 'column-landmark';
  return null;
}

// Final-grid flanking colonnade check: matched supports on both sides of the approach sightline.
function validateFlankingColonnade(dungeon, options = {}) {
  const metrics = { flankingChecked: false, flankingPairs: 0, leftSupports: 0, rightSupports: 0, approachSupports: 0, supportIntent: null };
  const issues = [];
  const rooms = Array.isArray(dungeon?.indoorRooms) ? dungeon.indoorRooms : [];
  if (!rooms.length || !dungeon?.cells || !dungeon?.layout) return { issues, metrics };
  if (!isRoofedInterior(dungeon, options)) { metrics.flankingSkipped = 'not-roofed-built-interior'; return { issues, metrics }; }
  const anchors = dungeon.spatialAnchors?.indoor ? dungeon.spatialAnchors : resolveSpatialAnchors(dungeon);
  if (!anchors?.indoor || !anchors.sightline) return { issues, metrics };
  const { entranceIndex, approachIndex, destinationIndex } = anchors;
  const approachRoom = rooms[approachIndex];
  if (!approachRoom || (approachIndex === entranceIndex && destinationIndex === entranceIndex)) { metrics.flankingSkipped = 'no-approach-room'; return { issues, metrics }; }
  metrics.flankingChecked = true;
  const line=anchors.approachSightline||anchors.sightline;
  const from = line.from || anchors.approachCenter;
  const to = line.to || anchors.threshold;
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / len, uy = dy / len;
  const left = [], right = [];
  for (let y = approachRoom.y; y < approachRoom.y + approachRoom.h; y++) {
    for (let x = approachRoom.x; x < approachRoom.x + approachRoom.w; x++) {
      const cell = dungeon.cells[x + ',' + y];
      if (!isSupportCell(cell)) continue;
      metrics.approachSupports++;
      const vx = x - from.x, vy = y - from.y;
      const along = vx * ux + vy * uy;
      const lat = vx * -uy + vy * ux;
      if (along < -2 || along > len + 2) continue;
      if (Math.abs(lat) < 1.5 || Math.abs(lat) > 8) continue;
      (lat > 0 ? left : right).push({ x, y, along, lat: Math.abs(lat) });
    }
  }
  metrics.leftSupports = left.length;
  metrics.rightSupports = right.length;
  const used = new Set();
  const pairs = [];
  for (const l of left) {
    let best = -1, bestScore = Infinity;
    right.forEach((r, i) => {
      if (used.has(i)) return;
      const dAlong = Math.abs(l.along - r.along), dLat = Math.abs(l.lat - r.lat);
      if (dAlong > 2 || dLat > 2.5) return;
      const score = dAlong + dLat;
      if (score < bestScore) { bestScore = score; best = i; }
    });
    if (best >= 0) { used.add(best); pairs.push([l.x + ',' + l.y, right[best].x + ',' + right[best].y]); }
  }
  metrics.flankingPairs = pairs.length;
  metrics.flankingPairCells = pairs;
  metrics.supportIntent = authoredSupportIntent(dungeon);
  if (pairs.length === 0 && metrics.supportIntent) {
    issues.push({
      code: 'missing-flanking-colonnade',
      stage: 'supports',
      severity: 'warning',
      message: 'No matched pair of supports flanks the main approach sightline on the final grid in approach room ' + approachIndex + ' (left ' + left.length + ', right ' + right.length + ', authored supports: ' + metrics.supportIntent + '). Place matched intact supports in repeated pairs on both sides of the approach sightline toward the threshold, leaving the center aisle clear; broken supports are accents only.',
      detail: { approachIndex, leftSupports: left.length, rightSupports: right.length, approachSupports: metrics.approachSupports, supportIntent: metrics.supportIntent }
    });
  }
  return { issues, metrics };
}

function validatePostRepack(dungeon, options = {}) {
  const issues = [];
  const rooms = Array.isArray(dungeon?.indoorRooms) ? dungeon.indoorRooms : [];
  const corridors = Array.isArray(dungeon?.indoorLayout?.corridors) ? dungeon.indoorLayout.corridors : [];
  const anchors = resolveSpatialAnchors(dungeon);
  const indoor = options.indoor ?? (dungeon?.classification?.indoor !== false && rooms.length > 0);
  const roofed = isRoofedInterior(dungeon, options);

  const metrics = {
    indoor,
    roofed,
    roomCount: rooms.length,
    entranceDegree: 0,
    entranceFanoutRatio: 0,
    siblingCount: 0,
    uniqueSiblingFootprints: 0,
    maxRectangularCloneCount: 0,
    symmetricPairs: 0,
    sightlineClear: anchors?.sightline?.clear ?? true
  };

  if (!indoor || rooms.length < 3) {
    return { valid: true, issues, metrics, anchors };
  }

  const { entranceIndex, approachIndex, destinationIndex } = anchors;
  if(anchors.mainRoute){
    const nav=makeNavigation(dungeon),blocked=[],points=anchors.mainRoutePoints;
    let turns=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],at=p.y*nav.width+p.x,prior=points[i-1];
      if(!nav.passable[at]||prior&&(Math.abs(p.x-prior.x)+Math.abs(p.y-prior.y)!==1||Math.abs(nav.floors[at]-nav.floors[prior.y*nav.width+prior.x])>1.5))blocked.push(`${p.x},${p.y}`);
      if(i>1&&prior.x-points[i-2].x!==p.x-prior.x||i>1&&prior.y-points[i-2].y!==p.y-prior.y)turns++;
    }
    metrics.mainRoute=anchors.mainRoute.slice();metrics.routeLength=points.length;metrics.routeTurns=turns;
    metrics.routeClear=blocked.length===0&&!anchors.missingRouteLinks.length;
    metrics.reveal=anchors.reveal;
    if(!metrics.routeClear)issues.push({code:'authored-route-blocked',stage:'connections',severity:'error',
      message:`Authored main route ${anchors.mainRoute.join(' -> ')} is missing physical links or has impassable steps: ${JSON.stringify({missing:anchors.missingRouteLinks,blocked:blocked.slice(0,8)})}. Preserve each wide link and a traversable floor transition.`,detail:{blocked,missing:anchors.missingRouteLinks}});
    const maxLen = maxApproachLength(dungeon?.layout?.width || 64);
    metrics.approachPacingOk = turns <= MAX_APPROACH_TURNS && points.length <= maxLen;
    if (!metrics.approachPacingOk) {
      issues.push({
        code: 'approach-too-winding',
        stage: 'connections',
        severity: 'error',
        message: 'Main approach route ' + anchors.mainRoute.join(' -> ') + ' is overly winding (' + points.length + ' tiles, ' + turns + ' turns; keep within ' + maxLen + ' tiles and ' + MAX_APPROACH_TURNS + ' turns). Keep delayed reveals purposeful with 1-2 intermediate rooms and direct or single-bend corridors rather than a zig-zagging maze.',
        detail: { routeLength: points.length, routeTurns: turns, maxRouteLength: maxLen, maxRouteTurns: MAX_APPROACH_TURNS }
      });
    }
  }

  // 1) Excessive entrance fan-out check (on final repacked corridors).
  if (rooms.length >= 5 && corridors.length) {
    const entryNeighbors = new Set();
    for (const c of corridors) {
      const a = Number.isInteger(c?.fromRoom) ? c.fromRoom : findRoomIndexForPoint(rooms, c?.from);
      const b = Number.isInteger(c?.toRoom) ? c.toRoom : findRoomIndexForPoint(rooms, c?.to);
      if (a === entranceIndex && b >= 0 && b !== entranceIndex) entryNeighbors.add(b);
      else if (b === entranceIndex && a >= 0 && a !== entranceIndex) entryNeighbors.add(a);
    }
    const nonEntranceCount = rooms.length - 1;
    const ratio = nonEntranceCount > 0 ? entryNeighbors.size / nonEntranceCount : 0;
    metrics.entranceDegree = entryNeighbors.size;
    metrics.entranceFanoutRatio = +ratio.toFixed(3);
    if (entryNeighbors.size >= 4 && ratio > 0.55) {
      issues.push({
        code: 'excessive-entrance-fanout',
        stage: 'connections',
        severity: 'error',
        message: `Excessive entrance fan-out: ${entryNeighbors.size} of ${nonEntranceCount} non-entrance rooms connect directly to the entrance (room ${entranceIndex}). Route secondary chambers off the main approach hall (room ${approachIndex}) or destination (room ${destinationIndex}) instead of radiating most corridors from the entrance.`,
        detail: { entranceIndex, entranceDegree: entryNeighbors.size, nonEntranceCount, ratio: metrics.entranceFanoutRatio }
      });
    }
  }

  // 2) Repeated footprint check after repacking (explicitly allowing deliberate symmetric pairs).
  const coreIndices = new Set(anchors.mainRoute||[entranceIndex, approachIndex, destinationIndex]);
  const siblings = rooms.map((r, i) => ({ r, i })).filter(x => !coreIndices.has(x.i));
  metrics.siblingCount = siblings.length;
  if (siblings.length >= 4) {
    const groups = new Map();
    for (const { r, i } of siblings) {
      const sig = `${r.w}x${r.h}:${r.shape || 'hall'}`;
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig).push({ r, i });
    }
    metrics.uniqueSiblingFootprints = groups.size;
    let maxRectClone = 0;
    let maxGroupSize = 0;
    let symmetricPairs = 0;
    let worstSig = null;
    for (const [sig, list] of groups.entries()) {
      if (list.length === 2) symmetricPairs++;
      if (list.length > maxGroupSize) { maxGroupSize = list.length; worstSig = sig; }
      if (sig.endsWith(':hall') && list.length > maxRectClone) maxRectClone = list.length;
    }
    metrics.maxRectangularCloneCount = maxRectClone;
    metrics.symmetricPairs = symmetricPairs;

    const tooManyRectClones = maxRectClone >= 4;
    const tooUniformOverall = siblings.length >= 5 && groups.size <= 2 && maxGroupSize >= 3;
    if (tooManyRectClones || tooUniformOverall) {
      issues.push({
        code: 'repeated-footprints',
        stage: 'spaces',
        severity: 'error',
        message: `Repeated room footprints after repacking: ${maxGroupSize} of ${siblings.length} side chambers collapsed to identical ${worstSig} footprints. Vary chamber widths, heights, and shapes (hall, round, irregular) by purpose; paired symmetric chambers (2 matching) are allowed, but avoid cloning 3-4+ identical rectangles.`,
        detail: { siblingCount: siblings.length, uniqueFootprints: groups.size, maxGroupSize, maxRectClone, symmetricPairs, worstSig }
      });
    }
  }

  // 2b) Processional spine corridor width (main route wider than side passages).
  if (!isNaturalUnderground({ indoor: true, architecture: options.architecture || dungeon?.sceneSpec?.architecture, biome: options.biome || dungeon?.classification?.biome })) {
    checkSpineCorridorWidths(dungeon, rooms, corridors, anchors, issues, metrics);
  } else {
    metrics.spineCorridorWidths = [];
    metrics.sideCorridorWidths = [];
  }

  // 3) Approach sightline clarity check.
  if (anchors?.sightline && !anchors.sightline.clear) {
    issues.push({
      code: 'blocked-approach-sightline',
      stage: 'spaces',
      severity: 'error',
      message: anchors.mainRoute?`The selected reveal from (${anchors.sightline.from.x},${anchors.sightline.from.y}) toward the focal space (${anchors.sightline.to.x},${anchors.sightline.to.y}) is obstructed at ${anchors.sightline.blockedCells.map(c=>c.key).slice(0,4).join(', ')}.`:`The main approach sightline from room ${approachIndex} toward the destination threshold (${anchors.threshold.x},${anchors.threshold.y}) is obstructed at ${anchors.sightline.blockedCells.map(c => c.key).slice(0, 4).join(', ')}. Keep the center aisle clear and flank it with matched supports.`,
      detail: { blockedCells: anchors.sightline.blockedCells.slice(0, 6) }
    });
  }

  // 4) Vertical hierarchy check for roofed/enclosed built interiors with a distinct destination.
  if (roofed && destinationIndex !== entranceIndex && destinationIndex !== approachIndex) {
    const entry = rooms[entranceIndex];
    const approach = rooms[approachIndex];
    const dest = rooms[destinationIndex];
    const entryClear = Number(entry?.clearance || 0);
    const approachClear = Number(approach?.clearance || 0);
    const destClear = Number(dest?.clearance || 0);
    const hasDistinctRoof = !!(dest?.roofStyle && (dest.roofStyle !== approach?.roofStyle || DISTINCTIVE_ROOFS.has(dest.roofStyle)));
    const shorterThanApproach = destClear < approachClear;
    const flatVsEntry = destClear <= entryClear;
    if ((shorterThanApproach && !hasDistinctRoof) || (flatVsEntry && !hasDistinctRoof)) {
      issues.push({
        code: 'missing-destination-hierarchy',
        stage: 'spaces',
        severity: 'error',
        message: `Destination chamber (room ${destinationIndex}, role: ${dest.role}) lacks vertical hierarchy after repacking: clearance ${destClear} vs approach ${approachClear} / entrance ${entryClear}, roofStyle ${dest.roofStyle || 'none'}. Give the destination taller clearance and/or a distinctive vault or roof form so the route has a visible climax.`,
        detail: { destinationIndex, role: dest.role, destClear, approachClear, entryClear, destRoof: dest.roofStyle || null, approachRoof: approach?.roofStyle || null }
      });
    }
  }

  return { valid: issues.length === 0, issues, metrics, anchors };
}

function validatePuzzleThreshold(dungeon) {
  const issues = [];
  const puzzle = dungeon?.physicalPuzzle;
  if (!puzzle || !Array.isArray(puzzle.fixtures) || !puzzle.fixtures.length) {
    return { valid: true, issues, metrics: { hasPuzzle: false } };
  }
  const anchors = dungeon.spatialAnchors || resolveSpatialAnchors(dungeon);
  const { width: w, height: h } = dungeon.layout || {};
  const nav = makeNavigation(dungeon);
  const reachFromStart = dungeon.start ? reachable(nav, dungeon.start) : null;
  const reachFromApproach = anchors?.approachCenter ? reachable(nav, anchors.approachCenter) : reachFromStart;

  const parseKey = (k) => {
    const [x, y] = String(k || '').split(',').map(Number);
    return { x, y };
  };
  const adjacentReachable = (key, reach) => {
    if (!reach) return true;
    const { x, y } = parseKey(key);
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < w && ny < h && reach.seen[ny * w + nx];
    });
  };

  const receiver = puzzle.fixtures.find(f => f.id === 'receiver');
  const plaque = puzzle.fixtures.find(f => f.id === 'plaque');
  const controls = puzzle.fixtures.filter(f => f.id !== 'receiver' && f.id !== 'plaque');

  for (const f of puzzle.fixtures) {
    if (!adjacentReachable(f.key, reachFromApproach)) {
      issues.push({
        code: 'puzzle-unreachable-from-approach',
        stage: 'puzzle',
        severity: 'error',
        message: `Puzzle fixture "${f.id}" at ${f.key} is not reachable from the main approach.`,
        detail: { fixtureId: f.id, key: f.key }
      });
    }
  }

  const threshold = anchors?.threshold;
  const rooms = Array.isArray(dungeon.indoorRooms) ? dungeon.indoorRooms : [];
  const approachRoom = anchors?.indoor ? rooms[anchors.approachIndex] : null;
  const destRoom = anchors?.indoor ? rooms[anchors.destinationIndex] : null;
  const entryRoom = anchors?.indoor ? rooms[anchors.entranceIndex] : null;

  let receiverDist = 0, plaqueDist = 0, maxSpread = 0;
  if (threshold && receiver) {
    const rp = parseKey(receiver.key);
    receiverDist = +Math.hypot(rp.x - threshold.x, rp.y - threshold.y).toFixed(2);
    const maxBudget = Math.max(14, Math.round(Math.min(w || 64, h || 64) * 0.30));
    const inPrimarySpace = !anchors?.indoor || (anchors.mainRoute?anchors.mainRoute.some(i=>insideRoom(rooms[i],rp)):
      insideRoom(approachRoom, rp) || insideRoom(destRoom, rp) || insideRoom(entryRoom, rp));
    if (receiverDist > maxBudget && !inPrimarySpace) {
      issues.push({
        code: 'puzzle-detached-from-threshold',
        stage: 'puzzle',
        severity: 'error',
        message: `Puzzle receiver/gate at ${receiver.key} is ${receiverDist} tiles from the shared threshold (${threshold.x},${threshold.y}) and outside the primary route.`,
        detail: { receiverKey: receiver.key, threshold, receiverDist, maxBudget }
      });
    }
    if (plaque) {
      const pp = parseKey(plaque.key);
      plaqueDist = +Math.hypot(pp.x - threshold.x, pp.y - threshold.y).toFixed(2);
      const spread = +Math.hypot(pp.x - rp.x, pp.y - rp.y).toFixed(2);
      maxSpread = Math.max(maxSpread, spread);
      if (spread > 14) {
        issues.push({
          code: 'puzzle-clue-separated',
          stage: 'puzzle',
          severity: 'error',
          message: `Puzzle clue plaque at ${plaque.key} is ${spread} tiles away from the receiver/gate at ${receiver.key}.`,
          detail: { plaqueKey: plaque.key, receiverKey: receiver.key, spread }
        });
      }
    }
    for (const c of controls) {
      const cp = parseKey(c.key);
      const spread = +Math.hypot(cp.x - rp.x, cp.y - rp.y).toFixed(2);
      maxSpread = Math.max(maxSpread, spread);
      if (spread > 14) {
        issues.push({
          code: 'puzzle-control-separated',
          stage: 'puzzle',
          severity: 'error',
          message: `Puzzle control "${c.id}" at ${c.key} is ${spread} tiles away from the receiver/gate at ${receiver.key}.`,
          detail: { controlId: c.id, key: c.key, receiverKey: receiver.key, spread }
        });
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    metrics: {
      hasPuzzle: true,
      fixtureCount: puzzle.fixtures.length,
      receiverDist,
      plaqueDist,
      maxSpread,
      threshold: threshold || null
    }
  };
}


function describeBlocker(cell) {
  if (!cell) return 'missing';
  const role = cell.architectureRole ? ' (' + cell.architectureRole + ')' : '';
  return String(cell.tile) + role;
}

function approachColonnadeAuthored(dungeon, approachIndex, approachRoom) {
  const modules = dungeon?.blueprint?.indoorPlan?.modules;
  if (!Array.isArray(modules)) return false;
  const built = dungeon?.sceneArchitecture?.modules;
  return modules.some((m, i) => {
    if (!m || m.type !== 'colonnade') return false;
    if (m.room === approachIndex) return true;
    const b = Array.isArray(built) ? built.find(x => x && x.type === 'colonnade' && x.room === m.room) : null;
    return !!(b && approachRoom && Number.isFinite(b.x) && b.x < approachRoom.x + approachRoom.w && b.x + b.width > approachRoom.x &&
      b.y < approachRoom.y + approachRoom.h && b.y + b.height > approachRoom.y);
  });
}

// Finished-grid verification of BOTH the walkable path and the view from the approach/hall
// center to the destination threshold, plus matched colonnade pairs when authored.
function validateApproachClearance(dungeon, options = {}) {
  const metrics = { approachClearanceChecked: false, pathClear: true, viewClear: true, pathBlockers: [], viewBlockers: [],
    approachColonnadeAuthored: false, colonnadePairColumns: 0 };
  const issues = [];
  const rooms = Array.isArray(dungeon?.indoorRooms) ? dungeon.indoorRooms : [];
  if (!rooms.length || !dungeon?.cells || !dungeon?.layout) return { issues, metrics };
  const anchors = dungeon.spatialAnchors?.indoor ? dungeon.spatialAnchors : resolveSpatialAnchors(dungeon);
  if (!anchors?.indoor || !anchors.sightline) return { issues, metrics };
  const { entranceIndex, approachIndex, destinationIndex } = anchors;
  if (approachIndex === entranceIndex && destinationIndex === entranceIndex) return { issues, metrics };
  metrics.approachClearanceChecked = true;
  const from = anchors.sightline.from || anchors.approachCenter;
  const to = anchors.sightline.to || anchors.threshold;

  // View: straight line of sight from the hall/approach center to the threshold.
  const feature=anchors.reveal?.featurePoint;
  const view=feature&&feature.x===to.x&&feature.y===to.y?featureSightline(dungeon,from,to):traceSightline(dungeon,from,to,null);
  metrics.viewBlockers = view.blockedCells.map(b => ({ x: b.x, y: b.y, key: b.key, tile: b.tile, object: describeBlocker(dungeon.cells[b.key]) }));
  metrics.viewClear = metrics.viewBlockers.length === 0;

  // Path: every center-aisle cell along the approach is walkable, and the threshold is reachable from the approach center.
  const aisleKeys = anchors.mainRouteKeys||(Array.isArray(anchors.centerAisleKeys) && anchors.centerAisleKeys.length ? anchors.centerAisleKeys : view.aisleCells);
  const lineKeys = new Set(anchors.mainRouteKeys||view.aisleCells);
  for (const key of aisleKeys) {
    if (!lineKeys.has(key)) continue; // the walk route itself; side aisle margins may hold nothing blocking the route
    const c = dungeon.cells[key];
    if (!isWalkable(c)) {
      const [x, y] = key.split(',').map(Number);
      metrics.pathBlockers.push({ x, y, key, tile: c?.tile || 'missing', object: describeBlocker(c) });
    }
  }
  try {
    const nav = makeNavigation(dungeon);
    const startCell = dungeon.cells[from.x + ',' + from.y];
    const reach = isWalkable(startCell) ? reachable(nav, from) : null;
    const { width } = dungeon.layout;
    const thresholdReachable = !!reach && (!!reach.seen[to.y * width + to.x] ||
      [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => reach.seen[(to.y + oy) * width + (to.x + ox)]));
    metrics.thresholdReachableFromApproach = thresholdReachable;
    if (!thresholdReachable) metrics.pathBlockers.push({ x: to.x, y: to.y, key: to.x + ',' + to.y, tile: dungeon.cells[to.x + ',' + to.y]?.tile || 'missing', object: 'threshold not reachable from approach center' });
  } catch {}
  metrics.pathClear = metrics.pathBlockers.length === 0;

  if (!metrics.viewClear) {
    issues.push({
      code: 'approach-view-blocked', stage: 'supports', severity: 'error',
      message: 'View from the approach center (' + from.x + ',' + from.y + ') to the destination threshold (' + to.x + ',' + to.y + ') is blocked at ' +
        metrics.viewBlockers.map(b => '(' + b.x + ', ' + b.y + ') ' + b.object).slice(0, 4).join('; ') + '.',
      detail: { blockers: metrics.viewBlockers.slice(0, 8) }
    });
  }
  if (!metrics.pathClear) {
    issues.push({
      code: 'approach-path-blocked', stage: 'supports', severity: 'error',
      message: 'Walkable path from the approach center (' + from.x + ',' + from.y + ') through the center aisle to the threshold (' + to.x + ',' + to.y + ') is obstructed at ' +
        metrics.pathBlockers.map(b => '(' + b.x + ', ' + b.y + ') ' + b.object).slice(0, 4).join('; ') + '.',
      detail: { blockers: metrics.pathBlockers.slice(0, 8) }
    });
  }

  const approachRoom = rooms[approachIndex];
  metrics.approachColonnadeAuthored = approachColonnadeAuthored(dungeon, approachIndex, approachRoom);
  if (approachRoom) for (let y = approachRoom.y; y < approachRoom.y + approachRoom.h; y++) for (let x = approachRoom.x; x < approachRoom.x + approachRoom.w; x++) {
    const pc = dungeon.cells[x + ',' + y]; if (pc && (pc.architectureRole === 'approach-colonnade' || pc.colonnadePair !== undefined)) metrics.colonnadePairColumns++;
  }
  return { issues, metrics };
}

function validateFinalGrid(dungeon, options = {}) {
  const postRepack = validatePostRepack(dungeon, options);
  const puzzleThreshold = dungeon?.physicalPuzzle ? validatePuzzleThreshold(dungeon) : { valid: true, issues: [], metrics: { hasPuzzle: false } };
  const flanking = validateFlankingColonnade(dungeon, options);
  const clearance = validateApproachClearance(dungeon, options);
  Object.assign(postRepack.metrics, flanking.metrics, clearance.metrics, {
    sightlineClear: clearance.metrics.approachClearanceChecked ? clearance.metrics.viewClear : postRepack.metrics.sightlineClear });
  // The finished-grid view check supersedes the post-repack sightline issue (it reports blocker types).
  const baseIssues = clearance.metrics.approachClearanceChecked ? postRepack.issues.filter(i => i.code !== 'blocked-approach-sightline') : postRepack.issues;
  const issues = [...baseIssues, ...puzzleThreshold.issues, ...flanking.issues, ...clearance.issues];
  const anchors=postRepack.anchors;
  if(anchors?.mainRoute&&anchors.focalFeature!=='architecture'&&Array.isArray(dungeon.sceneLandmarks)){
    const feature=anchors.reveal.featurePoint,actual=feature&&dungeon.sceneLandmarks.some(l=>l.type===anchors.focalFeature&&l.x===feature.x&&l.y===feature.y);
    postRepack.metrics.focalFeatureVisible=!!actual&&anchors.reveal.featureVisible===true;
    if(!postRepack.metrics.focalFeatureVisible)issues.push({code:'focal-feature-reveal-unresolved',stage:'scenery',severity:actual?'error':'warning',message:`The selected ${anchors.focalFeature} was not verified in view of the authored reveal point.`,detail:{feature:anchors.focalFeature,point:anchors.reveal.point,target:feature||null}});
  }
  if (clearance.metrics.approachColonnadeAuthored && flanking.metrics.flankingChecked && flanking.metrics.flankingPairs < 1 &&
      !flanking.issues.some(i => i.code === 'missing-flanking-colonnade')) {
    issues.push({ code: 'missing-flanking-colonnade', stage: 'supports', severity: 'warning',
      message: 'A colonnade was authored for the main approach but no matched flanking pair exists on the finished grid.', detail: { approachIndex: postRepack.anchors?.approachIndex } });
  }
  if (clearance.metrics.approachColonnadeAuthored && flanking.metrics.flankingChecked && flanking.metrics.flankingPairs < 1) {
    for (const i of issues) if (i.code === 'missing-flanking-colonnade') i.severity = 'error';
  }
  return {
    valid: issues.every(i => i.severity !== 'error'),
    issues,
    postRepack,
    puzzleThreshold,
    flankingColonnade: flanking,
    approachClearance: clearance,
    anchors: postRepack.anchors
  };
}

module.exports = {
  VERSION,
  DISTINCTIVE_ROOFS,
  MAX_APPROACH_TURNS,
  maxApproachLength,
  promptGuidance,
  buildContract,
  inferRoomIndices,
  resolveSpatialAnchors,
  featureSightline,
  validatePostRepack,
  validatePuzzleThreshold,
  validateFinalGrid,
  validateFlankingColonnade,
  validateApproachClearance
};
