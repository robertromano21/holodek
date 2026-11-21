(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./dungeonInhabitants'));
  else root.OutdoorDiscovery = factory(root.DungeonInhabitants);
})(typeof window === 'undefined' ? globalThis : window, function(I) {
  'use strict';
  const VERSION = 1, MAX_SEARCH = 3600, QUIET_MOVING_MS = 45000, MIN_MOVING_MS = 8000;
  const SPAWN_MIN = 14, SPAWN_MAX = 20, ABANDON_RANGE = 36;
  const norm = value => String(value || '').trim().toLowerCase();
  const point = value => Number.isFinite(value?.x) && Number.isFinite(value?.y);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const nextDistance = id => 48 + I.hash(id) % 25;
  function resetPacing(travel) {
    travel.distance = 0; travel.movingMs = 0; travel.walkedDistance = 0; travel.excursion = 0; delete travel.cycleOrigin;
  }
  function city(d) {
    return !d?.cityFloorContext && !!(Array.isArray(d?.cityBlocks) ? d.cityBlocks.length : d?.cityBlocks?.buildings);
  }
  function publicPoint(d, p) {
    if (!point(p) || !I.pointWalkable(d, p.x, p.y)) return false;
    const parcel = d.cells[`${Math.floor(p.x)},${Math.floor(p.y)}`]?.cityParcel;
    return !city(d) || !parcel || (d.cityBlocks.parks || []).some(park => park.id === parcel);
  }
  function eligible(d) {
    if (city(d)) return d.geoKey !== '0,0,0' && Math.min(d.layout?.width || 0, d.layout?.height || 0) >= 64;
    return d?.classification?.indoor === false && d.geoKey !== '0,0,0' &&
      Math.max(d.layout?.width || 0, d.layout?.height || 0) >= 192 && (d.layout?.width || 0) * (d.layout?.height || 0) >= 32768;
  }
  function itemNames(consoleText) {
    const line = String(consoleText || '').match(/^Objects in Room:[ \t]*([^\r\n]*)/m)?.[1];
    return line === undefined ? null : new Set(/^(?:none|empty|nothing)\.?$/i.test(line.trim()) ? [] : line.split(',').map(norm).filter(Boolean));
  }
  function known(group, records) {
    return group.status !== 'unseen' || group.introPlayed || records.length !== group.members.length || records.some(a =>
      a.status !== 'present' || a.encounteredAt > 0 || a.lastSpokeAt > 0 || a.pursuit?.lastSeenAt > 0 || (a.hp ?? 1) <= 0);
  }
  function siteBound(d, p, group, records, protect) {
    const serviceSite = records.some(a => a.serviceRole || a.unitId || p.serviceProviders?.includes(a.name));
    // An unvisited wilderness encounter is discovered on the route, even if a quest
    // or its authored activity mentions a particular site in this large room.
    if (!city(d) && !p.settlement?.hub) return false;
    if (city(d) && !serviceSite && (group.setEncounter || group.questBound || records.some(a =>
      a.questBound || a.name === p.questIntroduction?.speaker))) return false;
    // A quest can name an ordinary patrol without binding it to an arbitrary tile in this room.
    const roaming = group.setEncounter && records.length === group.members.length &&
      records.every(a => ['wander', 'patrol', 'forage'].includes(a.routine));
    return !city(d) && p.settlement?.hub && !roaming || group.fixed || group.questBound || records.some(a =>
      a.fixed || a.questBound || a.deityId || a.regionalStoryId || a.deliverySuccessorId ||
      protect.has(norm(a.name)) && !roaming || a.name === p.questIntroduction?.speaker || a.serviceRole || a.unitId ||
      p.serviceProviders?.includes(a.name) || a.homeSite && a.homeSite !== 'commons' || a.occupation?.mode === 'work' ||
      city(d) && ['work', 'rest', 'guard'].includes(a.routine)) ||
      records.every(a => ['guard', 'work', 'rest'].includes(a.routine)) && (d.sceneLandmarks || []).some(lm =>
        /ruin|tower|altar|shrine|gate|fort|keep|tomb|cave|camp/i.test(lm.type || '') && point(group.site) && distance(lm, group.site) < 14);
  }
  function linkLandmark(d, group) {
    if (group.encounterLandmark || !point(group.site)) return;
    const nearby = (d.sceneLandmarks || []).filter(lm => point(lm) &&
      /ruin|tower|altar|shrine|gate|fort|keep|tomb|cave|camp|monolith|obelisk|statue/i.test(lm.type || '') &&
      distance(lm, group.site) < 14).sort((a, b) => distance(a, group.site) - distance(b, group.site))[0];
    if (nearby) group.encounterLandmark = { type: nearby.type, tile: nearby.tile,
      label: nearby.label || nearby.name || nearby.type };
  }
  function defer(p, group, records) {
    group.discoveryState = 'pending'; group.site = null;
    if (group.encounterLandmark) delete group.encounterLandmark.position;
    for (const record of records) { record.discoveryState = 'pending'; record.position = null; record.home = null; }
    if (p.travelDiscovery.active?.groupId === group.id) { delete p.travelDiscovery.active; resetPacing(p.travelDiscovery); }
  }
  function setup(d, p, { protectedNames = [], fresh = false, player = d?.start, bossRoom = false } = {}) {
    if (!eligible(d) || !p || p.starting || bossRoom) return false;
    const protect = new Set(protectedNames.map(norm));
    let changed = false;
    if (!p.travelDiscovery || p.travelDiscovery.version !== VERSION) {
      p.travelDiscovery = { version: VERSION, objects: {}, explored: '', distance: 0, movingMs: 0,
        sequence: 0, nextDistance: nextDistance(p.geoKey), nextKind: 'people', nextAllegiance: 'Neutral' };
      changed = true;
    }
    const travel = p.travelDiscovery;
    if (travel.nextDistance > 72) { travel.nextDistance = nextDistance(`${p.geoKey}:${travel.sequence}`); changed = true; }
    if (!travel.nextAllegiance) {
      const latest = p.groups.filter(g => g.discoveryState === 'placed').sort((a, b) =>
        (p.actors[b.members[0]]?.discoveryRevision || 0) - (p.actors[a.members[0]]?.discoveryRevision || 0))[0];
      travel.nextAllegiance = latest && p.actors[latest.members[0]]?.allegiance !== 'Hostile' ? 'Hostile' : 'Neutral';
      changed = true;
    }
    for (const group of p.groups || []) {
      const records = group.members.map(name => p.actors[name]).filter(Boolean);
      if (!known(group, records) && !siteBound(d, p, group, records, protect)) linkLandmark(d, group);
      if (siteBound(d, p, group, records, protect) || known(group, records)) {
        if (group.discoveryState === 'pending') { group.discoveryState = 'fixed'; changed = true; }
      } else if (!group.discoveryState) {
        const observed = point(player) && records.some(a => point(a.position) && distance(player, a.position) <= 24 &&
          I.lineClear(d, player, { x: a.position.x + .5, y: a.position.y + .5 }));
        if (observed) group.discoveryState = 'fixed';
        else defer(p, group, records);
        changed = true;
      } else if (group.discoveryState === 'fixed' && point(player) && records.every(a =>
          !point(a.position) || distance(player, a.position) >= ABANDON_RANGE)) {
        defer(p, group, records); changed = true;
      }
      for (const record of records) record.discoveryState = group.discoveryState || 'fixed';
    }
    for (const item of (d.sceneObjects || []).slice(0, 64)) {
      const key = norm(item.name);
      if (!key) continue;
      const anchored = city(d) || protect.has(key) || /key|artifact/i.test(item.type || '') || item.fixed || item.questBound;
      if (travel.objects[key]) {
        if (anchored && travel.objects[key].status === 'pending') { travel.objects[key].status = 'fixed'; changed = true; }
        continue;
      }
      // Existing saved loot may have been seen without being picked up; only new room loot is deferred.
      const observed = !fresh;
      travel.objects[key] = { name: item.name, id: item.id, status: anchored || observed ? 'fixed' : 'pending',
        ...(point(item) ? { x: item.x, y: item.y } : {}) };
      changed = true;
    }
    return changed;
  }
  function sample(travel, d, player, now) {
    const previous = travel.sample;
    travel.sample = { x: player.x, y: player.y, at: now };
    if (!previous || now <= previous.at || now - previous.at > 6500) return false;
    if (city(d) && (!publicPoint(d, player) || !publicPoint(d, previous) || !I.lineClear(d, previous, player))) return false;
    const delta = distance(previous, player);
    if (delta < 0.3 || delta > 48) return false;
    if (city(d)) for (let n=1,steps=Math.ceil(delta);n<steps;n++) {
      if (!publicPoint(d,{x:previous.x+(player.x-previous.x)*n/steps,y:previous.y+(player.y-previous.y)*n/steps})) return false;
    }
    travel.heading = Math.atan2(player.y - previous.y, player.x - previous.x);
    travel.movingMs += Math.min(3500, now - previous.at);
    travel.cycleOrigin ||= { x: previous.x, y: previous.y };
    travel.walkedDistance = (travel.walkedDistance || 0) + delta;
    travel.excursion = Math.max(travel.excursion || 0, distance(travel.cycleOrigin, player));
    const columns = Math.ceil(d.layout.width / 4), length = Math.ceil(columns * Math.ceil(d.layout.height / 4) / 4);
    let explored = travel.explored.padEnd(length, '0');
    let fresh = 0;
    const steps = Math.max(1, Math.ceil(delta));
    for (let n = 1; n <= steps; n++) {
      const x = previous.x + (player.x - previous.x) * n / steps, y = previous.y + (player.y - previous.y) * n / steps;
      if (!I.pointWalkable(d, x, y)) continue;
      const index = Math.floor(y / 4) * columns + Math.floor(x / 4), slot = index >> 2, mask = 1 << (index & 3);
      const byte = parseInt(explored[slot] || '0', 16);
      if (byte & mask) continue;
      explored = explored.slice(0, slot) + (byte | mask).toString(16) + explored.slice(slot + 1); fresh++;
    }
    travel.explored = explored;
    travel.distance += Math.min(delta, fresh * 4);
    return true;
  }
  function candidates(d, player, heading, occupied) {
    const first = { x: Math.floor(player.x), y: Math.floor(player.y) }, queue = [first], seen = new Set([`${first.x},${first.y}`]), pool = [];
    for (let n = 0; n < queue.length && n < MAX_SEARCH; n++) {
      const p = queue[n], cell = d.cells[`${p.x},${p.y}`], range = Math.hypot(p.x + .5 - player.x, p.y + .5 - player.y);
      const key = `${p.x},${p.y}`;
      if (range >= SPAWN_MIN && range <= SPAWN_MAX && publicPoint(d, {x:p.x+.5,y:p.y+.5}) && cell?.tile === 'floor' && !cell.object && !cell.exitMarker && !cell.complexExit &&
          !cell.feature && !cell.door && !occupied.has(key)) {
        const alignment = Math.cos(Math.atan2(p.y + .5 - player.y, p.x + .5 - player.x) - heading);
        if (alignment > .65 && I.lineClear(d, player, { x: p.x + .5, y: p.y + .5 }))
          pool.push({ ...p, score: alignment * 12 - Math.abs(range - 16) });
      }
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const next = { x: p.x + dx, y: p.y + dy }, key = `${next.x},${next.y}`;
        if (seen.has(key) || seen.size >= MAX_SEARCH || Math.hypot(next.x + .5 - player.x, next.y + .5 - player.y) > SPAWN_MAX + 2 ||
            !I.canTraverse(d, p, next) || city(d) && !publicPoint(d, {x:next.x+.5,y:next.y+.5})) continue;
        seen.add(key); queue.push(next);
      }
    }
    return pool.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
  }
  function groupSpaces(d, candidate, count, occupied, player) {
    const spaces = [], queue = [candidate], seen = new Set([`${candidate.x},${candidate.y}`]);
    for (let index = 0; index < queue.length && spaces.length < count && index < 64; index++) {
      const from = queue[index], key = `${from.x},${from.y}`, cell = d.cells[key];
      if (occupied.has(key) || !publicPoint(d, {x:from.x+.5,y:from.y+.5}) || cell?.tile !== 'floor' || cell.feature || cell.object || cell.door || cell.exitMarker || cell.complexExit ||
          player && !I.lineClear(d, player, { x: from.x + .5, y: from.y + .5 })) continue;
      spaces.push({ x: from.x, y: from.y });
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = { x: from.x + dx, y: from.y + dy }, id = `${next.x},${next.y}`;
        if (seen.has(id) || Math.hypot(next.x - candidate.x, next.y - candidate.y) > 3 || !I.canTraverse(d, from, next)) continue;
        seen.add(id); queue.push(next);
      }
    }
    return spaces;
  }
  function tick(d, p, roster, player, { now = Date.now(), consoleText = '', protectedNames = [] } = {}) {
    const travel = p?.travelDiscovery;
    if (!eligible(d) || !travel || !point(player)) return { changed: false, discoveries: [] };
    const wanted = itemNames(consoleText), protectedSet = new Set(protectedNames.map(norm));
    let changed = false;
    const finish = (waitReason, discoveries = []) => ({ changed, discoveries, waitReason });
    if (city(d) && !publicPoint(d, player)) { travel.sample = {...player,at:now}; return finish('inside-building'); }
    for (const [key, item] of Object.entries(travel.objects)) if (wanted && !wanted.has(key) && item.status !== 'exhausted') {
      item.status = 'exhausted'; changed = true;
    }
    if (travel.active?.objectKey && travel.objects[travel.active.objectKey]?.status === 'exhausted') {
      delete travel.active; resetPacing(travel);
    }
    if (!sample(travel, d, player, now)) return finish('not-moving');
    // A missed opportunity is not an exhausted encounter. Reuse only wholly unseen, unbound groups offscreen.
    for (const group of p.groups) {
      const records = group.members.map(name => p.actors[name]).filter(Boolean);
      if (!['placed', 'fixed'].includes(group.discoveryState) || known(group, records) || siteBound(d, p, group, records, protectedSet) ||
          records.some(a => point(a.position) && distance(player, a.position) < ABANDON_RANGE)) continue;
      linkLandmark(d, group);
      defer(p, group, records);
      changed = true;
    }
    // Discovery opportunities cannot overlap a nearby hostile encounter or an unresolved arrival.
    const danger = roster.some(a => a.type === 'monster' && a.discoveryState !== 'pending' && (a.hp ?? 1) > 0 &&
      I.state(a) !== 'Dead' && I.allegiance(a) === 'Hostile' && point({ x: a.mazeX, y: a.mazeY }) &&
      I.roomKey(a.mazeRoomKey) === p.geoKey && distance(player, { x: a.mazeX + .5, y: a.mazeY + .5 }) < 36);
    if (danger) { resetPacing(travel); return finish('nearby-hostile'); }
    if (travel.active && distance(player, travel.active) < ABANDON_RANGE) return finish('active-opportunity');
    if (travel.active) { delete travel.active; resetPacing(travel); changed = true; return finish('left-opportunity'); }
    if (travel.movingMs < MIN_MOVING_MS || (travel.distance < travel.nextDistance &&
        !(travel.movingMs >= QUIET_MOVING_MS && travel.walkedDistance >= 24 && travel.excursion >= 8))) return finish('insufficient-travel');
    const groups = p.groups.filter(g => {
      const records = g.members.map(name => p.actors[name]).filter(Boolean);
      return g.discoveryState === 'pending' && g.members.length <= 6 && !known(g, records) && !siteBound(d, p, g, records, protectedSet);
    });
    const objects = Object.entries(travel.objects).filter(([key, item]) => item.status === 'pending' &&
      wanted?.has(key) && !protectedSet.has(key));
    const kinds = travel.nextKind === 'people' ? ['people', 'object'] : ['object', 'people'];
    const kind = kinds.find(value => value === 'people' ? groups.length : objects.length);
    if (!kind) return finish('no-pending-content');
    const occupied = new Set(roster.filter(a => Number.isFinite(a.mazeX) && Number.isFinite(a.mazeY)).map(a => `${a.mazeX},${a.mazeY}`));
    if(city(d))for(const a of Object.values(d.cityCrowd?.actors || {}))if(a.status==='ambient'&&point(a.position))occupied.add(`${a.position.x},${a.position.y}`);
    for (const item of d.sceneObjects || []) if (point(item)) occupied.add(`${item.x},${item.y}`);
    const pool = candidates(d, player, travel.heading || 0, occupied);
    let site, group, spaces, objectKey;
    if (kind === 'people') {
      const rank = g => p.actors[g.members[0]]?.allegiance === travel.nextAllegiance ? 0 : 1;
      const introduction = g => g.members.includes(p.questIntroduction?.speaker) ? 0 : 1;
      group = groups.sort((a, b) => introduction(a) - introduction(b) || rank(a) - rank(b) || I.hash(a.id) - I.hash(b.id))[0];
      for (const candidate of pool.slice(0, 48)) {
        spaces = groupSpaces(d, candidate, group.members.length, occupied, player);
        if (spaces.length >= group.members.length) { site = candidate; break; }
      }
    } else site = pool[0];
    if (!site) return finish('no-safe-visible-site');
    const id = `${p.geoKey}:travel:${++travel.sequence}`;
    if (group) {
      group.discoveryState = 'placed'; group.site = { x: site.x, y: site.y };
      group.members.forEach((name, i) => {
        const record = p.actors[name];
        record.position = record.home = { x: spaces[i].x, y: spaces[i].y };
        record.discoveryState = 'placed'; record.discoveryRevision = travel.sequence;
      });
      if (group.encounterLandmark) {
        const nearby = groupSpaces(d, site, group.members.length + 1, occupied, player);
        const marker = nearby.find(space => !spaces.some(member => member.x === space.x && member.y === space.y));
        group.encounterLandmark.position = marker || { x: site.x, y: site.y };
      }
      I.attach(roster, p);
      travel.nextAllegiance = p.actors[group.members[0]]?.allegiance === 'Hostile' ? 'Neutral' : 'Hostile';
    } else {
      const selected = objects[I.hash(id) % objects.length], item = selected[1]; objectKey = selected[0];
      Object.assign(item, { status: 'placed', x: site.x, y: site.y });
    }
    const bearing = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'][(Math.round(Math.atan2(site.y - player.y, site.x - player.x) / (Math.PI / 4)) + 8) % 8];
    travel.active = { x: site.x + .5, y: site.y + .5, kind, groupId: group?.id, objectKey };
    travel.nextKind = kind === 'people' ? 'object' : 'people'; travel.nextDistance = nextDistance(id);
    resetPacing(travel); changed = true;
    return finish('placed', [{ id, kind, groupId: group?.id, x: site.x, y: site.y,
      text: `${kind === 'people' ? city(d) ? 'Figures are moving along the street' : 'Figures are moving through the wastes' : 'Something glints on the ground'} ahead (${bearing}).` }]);
  }
  function release(p, groupId) {
    if (p?.travelDiscovery?.active?.groupId === groupId) {
      delete p.travelDiscovery.active; resetPacing(p.travelDiscovery);
    }
  }
  function objects(items, population) {
    const placements = population?.travelDiscovery?.objects;
    if (!placements) return items;
    return (items || []).flatMap(item => {
      const placement = placements[norm(item.name)];
      if (placement?.status === 'pending' || placement?.status === 'exhausted') return [];
      return [placement?.status === 'placed' ? { ...item, x: placement.x, y: placement.y } : item];
    });
  }
  function landmarkMarkers(p) {
    return (p?.groups || []).flatMap(group => {
      const lm = group.encounterLandmark;
      return group.discoveryState === 'placed' && point(lm?.position) ? [{ id: `encounter-site:${group.id}`,
        x: lm.position.x + .5, y: lm.position.y + .5, label: lm.label, kind: lm.type,
        glyph: '*', color: '#e2c27f' }] : [];
    });
  }
  function landmarkParts(d, p) {
    if (!d || p?.geoKey !== d.geoKey) return [];
    return (p.groups || []).flatMap(group => {
      const lm = group.encounterLandmark;
      if (group.discoveryState !== 'placed' || !point(lm?.position) || !lm.tile || !d.tiles?.[lm.tile]) return [];
      const cell = d.cells?.[`${lm.position.x},${lm.position.y}`];
      if (!cell || cell.tile !== 'floor') return [];
      return [{ tile: lm.tile, position: { x: lm.position.x, y: lm.position.y, z: cell.floorHeight || 0 },
        size: { x: 1, y: 1, z: Math.min(2.5, Math.max(1, (cell.ceilHeight || 3) - (cell.floorHeight || 0))) },
        role: 'encounter-landmark' }];
    });
  }
  return { eligible, city, publicPoint, sample, resetPacing, setup, tick, release, objects, candidates, groupSpaces,
    landmarkMarkers, landmarkParts, MAX_SEARCH, QUIET_MOVING_MS, SPAWN_MIN, SPAWN_MAX };
});
