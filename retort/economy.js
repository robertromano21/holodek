'use strict';
const Market = require('./market');
const Npc = require('./npcMemory');
const Scarce = require('./districtScarcity');
const { randomUUID } = require('node:crypto');
const R = require('../assets/economyRules');
const Stock = require('./merchantStock');
const SpellRules = require('./genreAbilities').rules;
const I = require('../assets/dungeonInhabitants');
const Inventory = require('../assets/inventoryUi');
const Reach = require('./dungeonReach');
const { isReservedBossKeyName } = require('./bossGate');
const { formatStartingCharacterSheet } = require('./initialGameState');
const Campaign = require('./campaignSetting');
const Objects = require('../assets/sceneObjectSync');
const World = require('../assets/worldInteractionUi');
const Discovery = require('../assets/outdoorDiscovery');
const Divinity = require('./divineEncounters');
const Pantheon = require('../assets/pantheonCharacters');
const Limits = require('./partyLimits');
const field = (text, label) => String(text).match(new RegExp('^' + label + ':[ \\t]*([^\\r\\n]*)', 'm'))?.[1]?.trim() || '';
function write(text, label, value) {
  const pattern = new RegExp('^' + label + ':[^\\r\\n]*', 'm');
  return pattern.test(text) ? text.replace(pattern, () => label + ': ' + value) : label + ': ' + value + '\n' + text;
}
const databaseOf = state => JSON.parse(state.getRoomNameDatabase() || '{}');
const namesOf = text => field(text, 'Inventory').split(/,\s*/).filter(n => n && !/^(empty|none)$/i.test(n));
const propertiesOf = text => Inventory.parseProperties(field(text, 'Inventory Properties'));
const flatItem = item => Object.fromEntries(Object.entries(item).filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value)));
const roomKey = state => I.roomKey(field(state.getUpdatedGameConsole(), 'Coordinates'));
const paymentLabel = mission => mission.rewardItem ? `${mission.rewardItem.name} (Magic ${mission.rewardItem.magic})` : `${mission.rewardSilver} silver pieces`;
const itemLabel = name => String(name).replace(/[,|:"<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
function ledger(state, db) {
  db['0,0,0'] ||= {};
  const runId = state.getDungeonRunId();
  if (db['0,0,0'].economy?.runId !== runId) db['0,0,0'].economy = {
    version: 1, runId, silver: 0, revision: 0, receipts: [], source: 'engine-economy-v1', initialized: 'legacy-zero' };
  return db['0,0,0'].economy;
}
function commit(state, db, text = state.getUpdatedGameConsole()) {
  const book = ledger(state, db);
  state.setRoomNameDatabase(JSON.stringify(db));
  state.setUpdatedGameConsole(write(text, 'Silver Pieces', book.silver));
  return book;
}
function start(state, pc, party) {
  const db = databaseOf(state), book = ledger(state, db);
  if (book.initialized === 'new-game') return book;
  book.silver = R.startingSilver(pc, party); book.initialized = 'new-game';
  book.initialContributors = [...new Set([pc, ...(party || [])].map(a => a.Name || a.name))].filter(n => R.key(n) !== 'mortacia');
  return commit(state, db);
}
function project(state) {
  const db = databaseOf(state), book = ledger(state, db);
  const text = write(state.getUpdatedGameConsole(), 'Silver Pieces', book.silver);
  commit(state, db, text);
  return book;
}
function inventoryText(text, names, props) {
  return write(write(text, 'Inventory', names.join(', ') || 'Empty'), 'Inventory Properties',
    props.filter(p => names.some(n => R.key(n) === R.key(p.name))).map(p => JSON.stringify(flatItem(p))).join(', ') || 'None');
}
function addItem(text, item) {
  if (R.isHealingPotion(item)) item = { ...item, consumable_kind: 'healing' };
  item = { ...item, attack_modifier: item.attack_modifier ?? item.attack ?? 0, damage_modifier: item.damage_modifier ?? item.damage ?? 0 };
  delete item.economyItemId; delete item.quantity;
  const names = namesOf(text), props = propertiesOf(text);
  if (names.length >= Limits.inventoryLimit(text)) throw Error('The party inventory is full.');
  names.push(item.name);
  if (!props.some(p => R.key(p.name) === R.key(item.name))) props.push({ ...item });
  return inventoryText(text, names, props);
}
function removeItem(text, name) {
  const names = namesOf(text), props = propertiesOf(text), index = names.findIndex(n => R.key(n) === R.key(name));
  if (index < 0) throw Error('That item is not in the party inventory. Unequip it first if it is being used.');
  names.splice(index, 1); return inventoryText(text, names, props);
}
function syncGround(text, room) {
  return write(write(text, 'Objects in Room', (room.objects || []).map(o => o.name).join(', ') || 'None'),
    'Objects in Room Properties', (room.objects || []).map(o => JSON.stringify(flatItem({ ...o.properties, ...o, properties: undefined }))).join(', ') || 'None');
}
function registerGround(room, text, geoKey, excluded = new Set()) {
  if (!room || I.roomKey(field(text, 'Coordinates')) !== geoKey || !/^Objects in Room:/m.test(text)) return false;
  const names = field(text, 'Objects in Room').split(/,\s*/).filter(n => n && !/^(none|empty|nothing)\.?$/i.test(n));
  const props = Inventory.parseProperties(field(text, 'Objects in Room Properties'));
  room.objects ||= [];
  let changed = room.groundInventoryVersion !== 1;
  for (const name of names) {
    if (excluded.has(R.key(name)) || room.objects.some(o => R.key(o.name) === R.key(name))) continue;
    const item = props.find(o => R.key(o.name) === R.key(name));
    if (!item || item.currency_kind || !['weapon', 'armor', 'shield', 'other', 'key', 'artifact'].includes(item.type)) continue;
    room.objects.push({ ...item, name, quantity: names.filter(n => R.key(n) === R.key(name)).length });
    changed = true;
  }
  room.groundInventoryVersion = 1;
  return changed;
}
const scrollsForLevel = level => SpellRules.scrollIds.filter(id => !SpellRules.templates[id].castMinLevel || level >= SpellRules.templates[id].castMinLevel);
function seedRoom(db, geoKey, population, seed = '', consoleText = '', { deferCommunity = false } = {}) {
  const room = db[geoKey]; if (!room || room.economySeeded) return;
  room.economySeeded = true;
  const originalWorld = !!db['0,0,0']?.setting;
  const partyLevel = Math.max(1, ...[...I.parseSheets(consoleText, 'PC'), ...I.parseSheets(consoleText, 'NPCs in Party')].map(a => SpellRules.casterLevel(a.className, a.level)));
  const roomScrolls = scrollsForLevel(partyLevel);
  const actors = Object.values(population.actors || {});
  for (const actor of actors) {
    actor.wallet = { ...R.wallet(actor, `${seed}:${geoKey}`), source: 'engine-birth-purse-v1', id: `birth:${seed}:${geoKey}:${actor.name}`, looted: false };
    if (actor.wallet.origin === 'uncrossed-fare') actor.fareHistory = 'Died ready for a crossing, but never reached the boat; the fare remains in hand.';
    const potionSeed = R.hash(`${seed}:${geoKey}:potion:${actor.name}`);
    if (!originalWorld && potionSeed % 13 === 0) { actor.inventory ||= []; actor.inventory.push(R.healingPotion(3 + potionSeed % 8)); }
    if (potionSeed % 11 === 0) {
      const own = SpellRules.catalog(actor.className).filter(id => scrollsForLevel(SpellRules.casterLevel(actor.className, actor.level)).includes(id)), ids = own.length ? own : roomScrolls;
      actor.inventory ||= []; actor.inventory.push(SpellRules.scroll(ids[potionSeed % ids.length], R.hash(actor.name).toString(36)));
    }
  }
  const n = R.hash(`${seed}:${geoKey}:services`), setting = room.campaignSetting;
  const kind = R.isStarterRoom(geoKey, room) || Campaign.hostileTemple(setting, room.name) ? null : room.cityRoom?.establishmentType ? require('./serviceRoles').kind(room) : require('./serviceRoles').market(room,setting) ? 'shop' : require('./cityCompletion').serviceKind(room) || (/temple|basilica|sanctuary|shrine|chapel/i.test(room.name) ? 'temple' :
    ['market', 'inn', 'guildhall'].includes(setting?.siteKind) || n % 7 === 0 ? 'shop' : n % 17 === 0 ? 'temple' : null);
  const bound = actors.find(a => a.serviceRole === kind && ['Friendly','Neutral'].includes(a.allegiance));
  const operator = bound || actors.find((a, index) => index > 0 && a.allegiance === 'Neutral');
  if (kind && operator) {
    const id = `service:${geoKey}:${kind}`;
    operator.serviceId = id; operator.routine = 'work';
    if (!bound) operator.job = kind === 'temple' ? 'neutral temple healer' : 'neutral equipment merchant';
    const currency = require('../assets/currencyLanguage').forWorld(require('./settingLayer').current()).plural;
    operator.dialogue ||= [];
    operator.dialogue.unshift(kind === 'temple' ? `Healing, resurrection and healing potions are available here for ${currency}.` : `We buy and sell useful equipment for ${currency}. Ask to trade.`);
    room.services ||= {}; room.services[id] = { id, kind, operator: operator.name, originalOperator: operator.name,
      name: room.cityRoom?.establishmentType ? room.name : kind === 'temple' ? `${setting?.community || room.name} Healing Shrine` : `${setting?.community || room.name} Outfitters`,
      ...Stock.pending(), till: kind === 'shop' ? 12 : 0, revision: 0 };
  }
  if (!originalWorld && R.hash(`${seed}:${geoKey}:ground-potion`) % 5 === 0) {
    room.objects ||= [];
    const item = { ...R.healingPotion(3 + n % 8), economyItemId: `potion:${geoKey}`, quantity: 1 };
    const existing = room.objects.find(o => o.name === item.name && o.magic === item.magic);
    if (existing) { existing.quantity = Math.max(1, existing.quantity || 1) + 1; existing.economyItemId ||= item.economyItemId; }
    else room.objects.push(item);
  }
  Campaign.seedResidents(population, setting);
  const scrollSeed = R.hash(`${seed}:${geoKey}:spell-scroll`);
  if (geoKey === '0,0,0' || scrollSeed % 4 === 0) {
    const id = roomScrolls[scrollSeed % roomScrolls.length];
    const scroll = SpellRules.scroll(id, scrollSeed.toString(36));
    room.objects ||= []; room.objects.push(scroll);
  }
  room.inhabitants = population;
  require('./cityVenueServices').seed(room, population, geoKey);
  const scrolls = [...(room.objects || []), ...actors.flatMap(a => a.inventory || []), ...Object.values(room.services || {}).flatMap(s => s.stock || [])].filter(o => SpellRules.templates[o.spell_scroll]);
  for (const scroll of scrolls) {
    room.readables ||= [];
    if (!room.readables.some(r => r.name === scroll.name)) room.readables.push({ id: 'spell-scroll:' + R.hash(scroll.name), name: scroll.name,
      kind: 'scroll', title: scroll.name, chapters: [{ title: 'Spell Formula', text: SpellRules.templates[scroll.spell_scroll].description +
        `\nMagic: ${scroll.magic}. That is the exact casting cost. ` + SpellRules.scroll(scroll.spell_scroll)?.description }] });
  }
  if (!R.isStarterRoom(geoKey, room) && room.services && Object.values(room.services).some(x => x.kind === 'shop')) Market.seed(room, geoKey, seed);
  require('./tradeRoutes').connect(db,geoKey);
  if (deferCommunity) room.pendingCommunityActivation = { version: 1 };
  else activateRoom(db, geoKey, population, seed, consoleText);
}
function activateRoom(db, geoKey, population, seed, consoleText) {
  if (R.isStarterRoom(geoKey, db[geoKey])) { delete db[geoKey].pendingCommunityActivation; return; }
  // City desks author their commission only when the player asks; no eager job call per resident/floor.
  if (!db[geoKey].venueDesk) {
    seedMission(db, geoKey, population, seed);
    require('./deliveryMissions').seed(db,geoKey,population,seed);
  }
  Divinity.seedRoom(db, geoKey, population, seed, consoleText);
  delete db[geoKey].pendingCommunityActivation;
}
function seedMission(db, geoKey, population, seed) {
  const room = db[geoKey], setting = room.campaignSetting;
  if (!setting?.inhabited || geoKey === '0,0,0' || R.hash(seed + geoKey + ':mission') % 3 !== 0) return;
  const giver = Object.values(population.actors).find(a => a.allegiance === 'Neutral' && !a.serviceId);
  const source = Object.entries(db).find(([key, r]) => key !== geoKey && r?.campaignSetting?.communityId === setting.communityId &&
    r.populationComplete && !r.bossGate);
  if (!giver || !source) return;
  const id = `mission:${geoKey}`, name = `sealed ${itemLabel(setting.faction.name)} packet ${R.hash(id).toString(36)}`;
  const item = { name, type: 'other', attack_modifier: 0, damage_modifier: 0, ac: 0, magic: 0,
    minor_mission_id: id, description: `A sealed supply record. Deliver it to ${giver.name} in ${room.name}.` };
  source[1].objects ||= []; source[1].objects.push(item);
  const rewardItem = R.hash(seed + id + ':payment') % 2 ? R.healingPotion(3 + R.hash(seed + id) % 8) : null;
  room.minorMissions ||= {}; room.minorMissions[id] = { id, source: 'engine-local-contract-v1', status: 'offered',
    recipient: giver.name, originalRecipient: giver.name, item: name, sourceRoomKey: source[0], sourceRoomName: source[1].name,
    roomKey: geoKey, roomName: room.name, faction: setting.faction.name, rewardSilver: rewardItem ? 0 : 2, escrowSilver: rewardItem ? 0 : 2,
    rewardItem, escrowItems: rewardItem ? [rewardItem] : [] };
  const mission = room.minorMissions[id];
  mission.description = `Recover ${name} from ${source[1].name} and give it to ${giver.name} in ${room.name}. Payment: ${paymentLabel(mission)}.`;
  giver.minorMissionId = id;
  giver.dialogue.unshift(`Our guild has a paid delivery contract. Ask me about local work.`);
}
function ensureSuccessors(state, db, roomKey, text) {
  const room = db[roomKey], population = state.getRoomPopulation?.(roomKey) || room?.inhabitants;
  if (!population || !room) return text;
  const contracts = [...Object.values(room.services || {}).map(service => ({ contract: service, field: 'operator', idField: 'serviceId' })),
    ...Object.values(db).flatMap(r=>Object.values(r?.minorMissions||{})).filter(m => m.source!=='engine-resident-favor-v1'&&m.status !== 'completed'&&m.roomKey===roomKey).map(m => ({ contract: m, field: 'recipient', idField: 'minorMissionId' }))];
  for (const { contract, field: actorField, idField } of contracts) {
    const oldName = contract[actorField], old = population.actors[oldName];
    if (!old || old.status === 'present' && I.isAlive(old)) continue;
    // The counter/contract owns its stock and escrow. A successor does not create a new purse or reward.
    let index = (contract.successorCount || 0) + 1, name = `${contract.originalOperator || contract.originalRecipient} assistant ${index}`;
    const taken = new Set(Object.values(db).flatMap(r => Object.keys(r?.inhabitants?.actors || {})));
    while (taken.has(name)) name = `${contract.originalOperator || contract.originalRecipient} assistant ${++index}`;
    const extra = I.createPopulation(roomKey, [{ name, race: old.race || 'Human', className: old.className || 'Cleric',
      allegiance: 'Neutral', encounterId: `assistant:${contract.id}`, routine: 'work',
      job: old.job, dialogue: [`I have taken over ${oldName}'s work. The existing terms still apply.`] }], { indoor: population.indoor });
    const actor = extra.actors[name]; Object.assign(actor, { hp: 12, maxHp: 12, [idField]: contract.id,
      patron: old.patron, factionId: old.factionId, communityId: old.communityId,
      wallet: { silver: 0, origin: 'no-recorded-coins', source: 'engine-birth-purse-v1', looted: false } });
    Object.assign(population.actors, extra.actors); population.groups.push(...extra.groups); delete population.placementStamp;
    const sheet = formatStartingCharacterSheet({ Name: name, Race: actor.race, Class: actor.className, Sex: 'Unknown',
      Level: 2, AC: 10, HP: 12, MaxHP: 12, State: 'Neutral' }, 6, 'npc').replace('State: Friendly', 'State: Neutral');
    population.initialSheets = [population.initialSheets, sheet].filter(Boolean).join('\n');
    room.monsters ||= {}; room.monsters.inRoom = [room.monsters.inRoom && !/^none$/i.test(room.monsters.inRoom) ? room.monsters.inRoom : '', sheet].filter(Boolean).join('\n');
    room.monsters.consoleBlock = room.monsters.inRoom;
    contract.successorCount = index; contract[actorField] = name;
    contract.assistants ||= []; contract.assistants.push(name);
    if (idField === 'minorMissionId') contract.description = contract.type === 'raid' ?
      `${contract.patron} commissions a raid on ${contract.sourceRoomName}. Defeat ${contract.targets.join(', ')} (each HP <= 0). Payment: ${paymentLabel(contract)}, held by ${name} in ${room.name}.` :
      `Recover ${contract.item} from ${contract.sourceRoomName} and give it to ${name} in ${room.name}. Payment: ${paymentLabel(contract)}.`;
    if (roomKey === I.roomKey(field(text, 'Coordinates'))) text = text.replace(I.sectionPattern('Monsters in Room'), (_, header, body) =>
      header + (body.trim() === 'None' ? '\n' : body) + '\n' + sheet + '\n');
  }
  room.inhabitants = population; state.setRoomPopulation?.(roomKey, population); return text;
}
function releaseEquipment(text, actor, propertiesLabel) {
  const slots = I.parseEquipment(actor.lines[9]), props = Inventory.parseProperties(field(text, propertiesLabel));
  const removed = new Set(), items = [], modifiers = { Attack: 0, Damage: 0, Armor: 0, AC: 0, Magic: 0 };
  for (const slot of I.EQUIPMENT_SLOTS) {
    const name = I.equipmentName(slots[slot]); if (!name) continue;
    const item = props.find(p => R.key(p.name) === R.key(name) && (!p.owner || R.key(p.owner) === R.key(actor.name)) && (!p.slot || p.slot === slot));
    const loose = { ...(item || { name, type: slot.toLowerCase() }) }; delete loose.owner; delete loose.slot;
    items.push(loose); slots[slot] = 'None';
    if (item) {
      removed.add(item);
      for (const [stat, value] of Object.entries({ Attack: item.attack_modifier ?? item.attack, Damage: item.damage_modifier ?? item.damage,
        Armor: item.ac, AC: item.ac, Magic: item.magic })) if (Number.isFinite(Number(value))) modifiers[stat] += Number(value);
    }
  }
  const others = new Set(I.parseSheets(text).filter(a => a.name !== actor.name).flatMap(a => Object.values(I.parseEquipment(a.lines[9]))).map(R.key));
  text = write(text, propertiesLabel, props.filter(p => !removed.has(p) || !p.owner && others.has(R.key(p.name))).map(p => JSON.stringify(flatItem(p))).join(', ') || 'None');
  let sheet = actor.rawSheet.replace(/^([ \t]*Equipped:)[^\r\n]*/m,
    (_, h) => h + ' ' + Object.entries(slots).map(([s, n]) => s + ': ' + n).join(', '));
  for (const [stat, modifier] of Object.entries(modifiers)) if (modifier) sheet = sheet.replace(
    new RegExp('^([ \\t]*' + stat + ':)[ \\t]*(-?\\d+)[^\\r\\n]*', 'm'), (_, h, value) => h + ' ' + (Number(value) - modifier));
  return { text: text.replace(actor.rawSheet, () => sheet), sheet, items, slots };
}
function placeDroppedItems(state, room, items, actorName, point) {
  room.objects ||= [];
  const dungeon = state.getRoomDungeonForSimulation?.(state.getLastCoords());
  for (const item of items) {
    const loose = { ...item, economyItemId: item.economyItemId || 'defeat:' + randomUUID() };
    delete loose.owner; delete loose.slot;
    const existing = room.objects.find(o => R.key(o.name) === R.key(loose.name));
    if (existing) existing.quantity = Math.max(1, Number(existing.quantity) || 1) + Math.max(1, Number(loose.quantity) || 1);
    else room.objects.push(loose);
    if (dungeon && point && I.walkable(dungeon, Math.floor(point.x), Math.floor(point.y))) {
      dungeon.sceneObjects ||= [];
      if (!dungeon.sceneObjects.some(o => R.key(o.name) === R.key(loose.name))) dungeon.sceneObjects.push({
        id: loose.economyItemId, name: loose.name, type: loose.type, magic: loose.magic || 0, x: Math.floor(point.x), y: Math.floor(point.y) });
    }
  }
}
function paintUnequippedRoster(state, actorName, text, slots) {
  const roster = JSON.parse(state.getCombatCharactersString() || '[]'), sheet = I.parseSheets(text).find(a => a.name === actorName);
  const actor = roster.find(a => a.name === actorName);
  if (actor && sheet) {
    Object.assign(actor, { equipped: slots, Equipped: slots });
    for (const stat of ['attack', 'damage', 'armor', 'ac', 'magic']) if (Number.isFinite(sheet[stat])) actor[stat] = sheet[stat];
    state.setCombatCharactersString(JSON.stringify(roster));
  }
}
function playerDeathDrops(state, recoveryId) {
  const db = databaseOf(state), geoKey = roomKey(state), room = db[geoKey], life = db['0,0,0']?.combatLife;
  if (!room || !life || life.respawn?.id !== recoveryId || life.lastEquipmentLoss === recoveryId) return false;
  let text = state.getUpdatedGameConsole();
  const pc = I.parseSheets(text, 'PC')[0]; if (!pc) return false;
  const gear = releaseEquipment(text, pc, 'Party Equipped Properties');
  const props = propertiesOf(text), items = namesOf(text).map(name => ({ ...(props.find(p => R.key(p.name) === R.key(name)) || { type: 'other' }), name }));
  const actor = JSON.parse(state.getCombatCharactersString() || '[]').find(a => a.type === 'pc');
  placeDroppedItems(state, room, [...items, ...gear.items], pc.name, Reach.position(actor, geoKey));
  text = inventoryText(gear.text, [], []);
  life.lastEquipmentLoss = recoveryId;
  life.respawn.droppedItems = [...items, ...gear.items].map(item => item.name);
  const book = ledger(state, db); book.revision++;
  book.receipts.push({ id: recoveryId, kind: 'death-drop', items: life.respawn.droppedItems, equipmentOwner: pc.name,
    roomKey: geoKey, source: 'engine-economy-v1', at: Date.now() });
  life.message += ' Your carried items and equipment remain where you fell. Your companions keep their belongings.';
  commit(state, db, syncGround(text, room)); paintUnequippedRoster(state, pc.name, text, gear.slots);
  return true;
}
function corpseDrops(state, actorName) {
  const db = databaseOf(state), geoKey = roomKey(state), room = db[geoKey]; if (!room) return false;
  const population = state.getRoomPopulation?.(geoKey) || room.inhabitants;
  const record = population?.actors?.[actorName];
  let text = state.getUpdatedGameConsole();
  const sheet = I.parseSheets(text).find(a => a.name === actorName);
  if (!record || record.corpseInventoryDropped || !(I.state(sheet || record) === 'Dead' || record.status === 'dead' || I.isDown(sheet || record))) return false;
  record.corpseInventoryDropped = true;
  room.objects ||= [];
  const drops = [];
  const purse = record.wallet;
  if (purse && !purse.looted && Number.isSafeInteger(purse.silver) && purse.silver > 0) {
    const baseName = `silver ${purse.origin === 'uncrossed-fare' ? 'fare' : 'purse'} of ${itemLabel(actorName)}`;
    drops.push({ name: room.objects.some(o => o.name === baseName) ? baseName + ' ' + R.hash(purse.id || actorName).toString(36) : baseName,
      type: 'other', currency_kind: 'silver', silver: purse.silver, economyItemId: `purse:${purse.id || geoKey + ':' + actorName}`,
      description: `Recorded ${purse.origin.replace(/-/g, ' ')}; ${purse.silver} silver pieces.`,
      attack_modifier: 0, damage_modifier: 0, ac: 0, magic: 0 });
    purse.silver = 0; purse.looted = true;
  }
  drops.push(...(record.inventory || []));
  let gear;
  if (sheet) {
    gear = releaseEquipment(text, sheet, 'Monsters Equipped Properties');
    text = gear.text; record.sheet = gear.sheet; drops.push(...gear.items);
    if (room.monsters?.inRoom) room.monsters.inRoom = room.monsters.inRoom.replace(sheet.rawSheet, () => gear.sheet);
    if (room.monsters?.consoleBlock) room.monsters.consoleBlock = room.monsters.consoleBlock.replace(sheet.rawSheet, () => gear.sheet);
    room.monsters ||= {}; room.monsters.equippedProperties = field(text, 'Monsters Equipped Properties');
  }
  const dead = JSON.parse(state.getCombatCharactersString() || '[]').find(a => a.name === actorName && a.type === 'monster');
  const point = Reach.position(dead, geoKey) || record.position;
  placeDroppedItems(state, room, drops, actorName, point);
  record.inventory = []; room.inhabitants = population;
  const book = ledger(state, db); book.revision++;
  book.receipts.push({ id: randomUUID(), kind: 'defeat-drop', items: drops.map(item => item.name), actor: actorName,
    roomKey: geoKey, source: 'engine-economy-v1', at: Date.now() });
  state.setRoomPopulation?.(geoKey, population);
  commit(state, db, syncGround(text, room));
  if (gear) paintUnequippedRoster(state, actorName, text, gear.slots);
  if (drops.length) state.emitter?.emit('combat_life_action', { kind: 'defeat-loot', title: actorName, subject: actorName,
    activity: 'Belongings Dropped', result: 'defeated', message: `${actorName} is defeated and drops ${drops.map(item => item.name).join(', ')}. Healing will not restore dropped items.` });
  return true;
}
function protectedItem(state, db, item) {
  return item.type === 'key' || item.type === 'artifact' || item.minor_mission_id || item.unlocks || isReservedBossKeyName(db, item.name) ||
    (state.getCurrentTasks?.() || []).some(t => t.status !== 'Completed' && t.requiredElements?.some(e => R.key(e.name) === R.key(item.name)));
}
function context(state) {
  const text = state.getUpdatedGameConsole(), db = databaseOf(state), geoKey = roomKey(state);
  const coords = state.getLastCoords();
  if (geoKey !== `${coords.x},${coords.y},${coords.z}` || !db[geoKey]) throw Error('The current room is not ready.');
  const roster = JSON.parse(state.getCombatCharactersString() || '[]'), room = db[geoKey];
  const pc = roster.find(a => a.type === 'pc' && a.hp > 0) ||
    roster.find(a => a.type === 'npc' && a.hp > 0 && Reach.position(a, geoKey));
  const dungeon = state.getRoomDungeonForSimulation?.(coords);
  const player = Reach.position(pc, geoKey);
  if (dungeon && player) Objects.sync(dungeon, syncGround(text, room), { player });
  return { text, db, geoKey, roster, room, pc, dungeon, player, book: ledger(state, db) };
}
function operatorReach(ctx, name, counterId) {
  const actor = ctx.roster.find(a => a.name === name && a.type === 'monster');
  const record = ctx.room.inhabitants?.actors?.[name];
  if (!actor || !record || !I.canAct(actor) || !I.canAct(record) || !I.isPresent(actor,ctx.room.inhabitants) || record.status !== 'present' || actor.discoveryState === 'pending' ||
      I.allegiance(actor) === 'Hostile' || record.allegiance === 'Hostile') throw Error('That resident is not available for peaceful business.');
  const introduced=I.hasEncountered(actor,ctx.room.inhabitants) || !!record.servicesAcceptedAt;
  const reach = !introduced && I.dialogueReach(ctx.dungeon, actor, ctx.player);
  const atCounter=counterId&&require('./serviceCounters').allows(ctx.dungeon,ctx.room,record,counterId,ctx.player);
  if(counterId&&!atCounter)throw Error('That service counter is not available here.');
  if (!ctx.pc || !ctx.player || !introduced && (!reach.canSpeak || !reach.lineOfSight) && !atCounter) throw Error(`Approach ${name} for the first introduction.`);
  return record;
}
function health(text, name, hp) {
  for (const label of ['PC', 'NPCs in Party']) text = text.replace(I.sectionPattern(label), (match, header, body) => {
    const a = I.parseBlocks(body, label === 'PC' ? 'pc' : 'npc').find(a => a.name === name);
    if (!a) return match;
    const next = a.rawSheet.replace(/^(\s*HP:)[^\r\n]*/m, (_, prefix) => prefix + ' ' + hp)
      .replace(/^(\s*State:)[^\r\n]*/m, (_, prefix) => prefix + ' ' + (label === 'PC' ? 'Alive' : 'Friendly'));
    return header + body.replace(a.rawSheet, () => next);
  });
  return text;
}
function changeEquipment(text, input) {
  const party = [...I.parseSheets(text, 'PC'), ...I.parseSheets(text, 'NPCs in Party')];
  const name = input.target && R.key(input.target);
  const exact = name && party.find(a => R.key(a.name) === name);
  const matches = name ? party.filter(a => R.key(a.name).startsWith(name + ' ')) : [];
  if (!exact && matches.length > 1) throw Error('Which party member do you mean? ' + matches.map(a => a.name).join(', '));
  const actor = name ? exact || matches[0] : party.find(a => a.type === 'pc');
  if (!actor || !I.canAct(actor)) throw Error('Choose a conscious party member to change equipment.');
  const slots = I.parseEquipment(actor.lines[9]);
  const props = Inventory.parseProperties(field(text, 'Party Equipped Properties'));
  let item, slot, direction;
  if (input.kind === 'equip') {
    if (!namesOf(text).some(n => R.key(n) === R.key(input.item))) throw Error('That item is not in the party inventory.');
    item = propertiesOf(text).find(p => R.key(p.name) === R.key(input.item));
    if (!item) throw Error('That item has no verified equipment properties. Nothing was moved.');
    if (R.isHealingPotion(item)) throw Error('Use Drink for healing potions; they cannot be equipped.');
    slot = { weapon: 'Weapon', armor: 'Armor', shield: 'Shield' }[R.key(item.type)] || 'Other';
    if (slots[slot] && slots[slot] !== 'None') throw Error(`Unequip ${slots[slot]} from ${actor.name} before equipping ${item.name}.`);
    direction = 1;
    text = removeItem(text, item.name);
    props.push({ ...flatItem(item), owner: actor.name, slot });
    slots[slot] = item.name;
  } else {
    slot = Object.keys(slots).find(s => R.key(slots[s]) === R.key(input.item));
    if (!slot) throw Error(`${actor.name} does not have ${input.item} equipped.`);
    item = props.find(p => R.key(p.owner) === R.key(actor.name) && p.slot === slot && R.key(p.name) === R.key(slots[slot]));
    if (!item) throw Error('That equipped item has no verified properties. Nothing was moved.');
    direction = -1;
    const loose = { ...item }; delete loose.owner; delete loose.slot;
    text = addItem(text, loose);
    props.splice(props.indexOf(item), 1); slots[slot] = 'None';
  }
  const modifiers = { Attack: item.attack_modifier, Damage: item.damage_modifier, Armor: item.ac, AC: item.ac, Magic: item.magic };
  if (Object.values(modifiers).some(value => value !== undefined && !Number.isFinite(Number(value))))
    throw Error('That item has invalid modifiers. Nothing was moved.');
  let sheet = actor.rawSheet.replace(/^([ \t]*Equipped:)[^\r\n]*/m,
    (_, h) => h + ' ' + Object.entries(slots).map(([s, n]) => s + ': ' + n).join(', '));
  for (const [stat, modifier] of Object.entries(modifiers)) if (Number(modifier)) sheet = sheet.replace(
    new RegExp('^([ \\t]*' + stat + ':)[^\\r\\n]*', 'm'),
    (_, h) => h + ' ' + (Number(actor.lines.find(line => line.startsWith(stat + ':'))?.split(':')[1]) + direction * Number(modifier)));
  text = text.replace(actor.rawSheet, () => sheet);
  text = write(text, 'Party Equipped Properties', props.map(p => JSON.stringify(flatItem(p))).join(', ') || 'None');
  return { text, actor: actor.name, item: item.name, slot };
}
function view(state, actorName, counterId) {
  try {
    const ctx = context(state);
    const starter=R.isStarterRoom(ctx.geoKey,ctx.room),starterFavor=m=>require('./cotgStarterRecruitment').favor(ctx.room,m,state.getDungeonRunId());
    if (starter && !Object.values(ctx.room.minorMissions || {}).some(m=>starterFavor(m)&&m.recipient===actorName)) throw Error('Services and local work are unavailable in the starter room.');
    const resident = operatorReach(ctx, actorName, counterId);
    const service = !starter && Object.values(ctx.room.services || {}).find(s => require('../assets/cityEstablishments').operators(s).includes(actorName));
    const venue = !starter && require('./cityVenueServices').describe(ctx.room, actorName);
    const missions = Object.values(ctx.db).flatMap(r => Object.values(r?.minorMissions || {}))
      .filter(m => (!starter || starterFavor(m)) && m.status!=='withdrawn' && (m.patron === actorName&&(!m.originRoomKey||m.originRoomKey===ctx.geoKey) || m.recipient === actorName && m.roomKey === ctx.geoKey))
      .map(m=>({...m,...(m.recruitmentGroupId?{recruitmentGroup:require('./recruitmentGroups').describe(state,m,ctx.db)}:{})}));
    const recruitmentCondition=missions.find(m=>m.source==='engine-resident-favor-v1' && m.type==='resident-favor' && m.runId===state.getDungeonRunId() && m.recipient===actorName && ['offered','accepted'].includes(m.status));
    const deity = !starter && resident.deityId && Pantheon.canon(actorName);
    if (!service && !venue && !missions.length && !deity) throw Error('This resident has no shop, temple or local contract.');
    const storedProperties = propertiesOf(ctx.text);
    return { silver: ctx.book.silver, revision: ctx.book.revision, service: service ? { ...service,
      stock: service.stock.filter(i => i.quantity > 0).map(i => ({ ...i, price: Npc.price(ctx.db, state.getDungeonRunId(), actorName, Scarce.price(ctx.db, ctx.geoKey, i, Market.price(ctx.room, i, R.price(i)))) })),
      ...(Npc.attitude(ctx.db, state.getDungeonRunId(), actorName) ? { attitude: Npc.mood(Npc.attitude(ctx.db, state.getDungeonRunId(), actorName)) } : {}),
      ...(Scarce.note(ctx.db, ctx.geoKey) ? { scarcity: Scarce.note(ctx.db, ctx.geoKey) } : {}) } : null,
      venue:venue || null, market: starter?null:Market.view(ctx.room),
      divine: deity ? { name: deity.name, domain: deity.domain, interest: resident.motivation,
        visits: ctx.db['0,0,0']?.divineCourt?.actors?.[deity.name]?.visits || 1,
        completedCommissions: ctx.db['0,0,0']?.divineCourt?.actors?.[deity.name]?.completedCommissions || [],
        possessions: (resident.inventory || []).map(o => ({ name: o.name, type: o.type, magic: o.magic || 0 })) } : null,
      missions, recruitmentCondition:recruitmentCondition?{missionId:recruitmentCondition.id,description:recruitmentCondition.description}:null,
      sceneObjects: ctx.dungeon?.sceneObjects, saleItems: Inventory.inventoryItems(namesOf(ctx.text), storedProperties)
        .filter(i => !protectedItem(state, ctx.db, storedProperties.find(p => R.key(p.name) === R.key(i.name)) || i))
        .map(i => ({ ...i, salePrice: Scarce.sale(ctx.db, ctx.geoKey, i, service ? Npc.sale(ctx.db, state.getDungeonRunId(), actorName, Market.salePrice(ctx.room, i, R.price(i))) : Market.salePrice(ctx.room, i, R.price(i))) })),
      party: [...I.parseSheets(ctx.text, 'PC'), ...I.parseSheets(ctx.text, 'NPCs in Party')].map(a => ({ name: a.name, hp: a.hp, state: I.state(a),
        maxHp: a.maxHp, healPrice: Math.ceil(Math.max(0, a.maxHp - a.hp) / R.PRICES.healingHP), resurrectPrice: R.resurrectionPrice(a.level) })) };
  } catch (error) { return { error: error.message }; }
}
function action(state, service, input) {
  try {
    if (input.runId !== state.getDungeonRunId() || input.geoKey !== roomKey(state)) throw Error('That action belongs to another room or game.');
    if (state.getGamePaused?.()) throw Error('Resume the game first.');
    if (!/^[\w:-]{8,100}$/.test(input.nonce || '')) throw Error('A transaction identifier is required.');
    const ctx = context(state), { db, room, book, geoKey, roster } = ctx;
    const starterFavor=require('./cotgStarterRecruitment').favor(room,room.minorMissions?.[input.missionId],state.getDungeonRunId());
    if (R.isStarterRoom(geoKey, room) && (['buy','sell','heal','resurrect','lodge'].includes(input.kind) || input.kind==='accept-mission'&&!starterFavor))
      throw Error('Services and local work are unavailable in the starter room.');
    const old = book.receipts.find(r => r.nonce === input.nonce);
    if (old) {
      if (old.roomKey !== geoKey || old.kind !== input.kind || old.actor !== input.actor || old.item !== input.item || old.target !== input.target||old.missionId!==input.missionId)
        throw Error('That transaction identifier was already used for a different action.');
      return { content: old.content, duplicate: true,...(old.recruitmentHandoff?{recruitmentHandoff:old.recruitmentHandoff}:{}) };
    }
    if (input.revision !== book.revision) throw Error('The balance changed. Reopen the menu and try again.');
    let text = ctx.text, content, amount = 0, business, equipmentOwner, handoffMissionId;
    if (['buy', 'sell', 'heal', 'resurrect'].includes(input.kind)) {
      operatorReach(ctx, input.actor, input.counterId);
      business = Object.values(room.services || {}).find(s => require('../assets/cityEstablishments').operators(s).includes(input.actor));
      if (!business) throw Error('No business is registered for that resident.');
    }
    if (['equip', 'unequip'].includes(input.kind)) {
      const changed = changeEquipment(text, input);
      text = changed.text; equipmentOwner = changed.actor;
      content = `${changed.item} has been ${input.kind === 'equip' ? 'equipped to' : 'unequipped from'} ${changed.slot} of ${changed.actor}.`;
    } else if (input.kind === 'lodge') {
      operatorReach(ctx, input.actor, input.counterId);
      const venue = require('./cityVenueServices').describe(room, input.actor);
      if (!venue?.capabilities.includes('lodging')) throw Error('This resident does not operate lodging here.');
      if (roster.some(a => a.type === 'monster' && I.canAct(a) && I.allegiance(a) === 'Hostile' &&
          room.inhabitants?.actors?.[a.name]?.status === 'present')) throw Error('Resolve the danger here before resting.');
      const targets = [...I.parseSheets(text, 'PC'), ...I.parseSheets(text, 'NPCs in Party')]
        .filter(a => I.canAct(a) && a.hp < a.maxHp);
      if (!targets.length) throw Error('No conscious party member needs rest. Rest does not revive dying, unconscious or dead characters.');
      amount = -venue.lodgingPrice;
      if (!Number.isSafeInteger(amount) || amount >= 0 || book.silver + amount < 0) throw Error('Not enough currency for this lodging.');
      const Life = require('./combatLife');
      for (const target of targets) {
        text = health(text, target.name, target.maxHp);
        if (db['0,0,0']?.combatLife) Life.apply(db, state.getDungeonRunId(), target, target.maxHp, null, { geoKey });
        const actor = roster.find(a => a.name === target.name && a.type === target.type);
        if (actor) { actor.hp = target.maxHp; actor.state = target.type === 'pc' ? 'Alive' : 'Friendly'; }
      }
      const desk = require('./cityVenueServices').forActor(room,input.actor);
      desk.stays.push({ nonce: input.nonce, at: Date.now(), members: targets.map(a => a.name), paid: -amount });
      if (desk.stays.length > 64) desk.stays.shift();
      desk.revision++;
      const currency = require('../assets/currencyLanguage').forWorld(db['0,0,0']?.setting).plural;
      content = `You rest at ${room.name} for ${-amount} ${currency}. ${targets.map(a => a.name).join(', ')} recover to full HP. Abilities and equipment are unchanged.`;
      const night = require('./districtPressure').lodging(state, db, geoKey, targets.map(a => a.name));
      if (night) content += ' ' + night;
      const rested = require('./pressureConstraints').event(db, state.getDungeonRunId(), 'rest', { state, at: { key: geoKey } }).lines.join(' ');
      if (rested) content += ' ' + rested;
      state.setCombatCharactersString(JSON.stringify(roster));
    } else if (input.kind === 'buy') {
      if (business.stockAuthorship?.status === 'pending') throw Error('This shop is still authoring its stock. Reopen its services.');
      const item = business.stock.find(i => R.key(i.name) === R.key(input.item) && i.quantity > 0);
      if (!item) throw Error('That item is out of stock.');
      if (Stock.needed(business) && ['engine-srd-basic-v1', 'world1-ranged'].includes(item.equipment_source)) throw Error('This legacy stock must be authored with the room item rules. Reopen the shop.');
      amount = -Scarce.price(db, geoKey, item, Npc.price(db, state.getDungeonRunId(), input.actor, Market.price(room, item, R.price(item)))); if (book.silver + amount < 0) throw Error('Not enough silver pieces.');
      Market.trade(room, 'buy', item);
      const copy = { ...item }; delete copy.quantity;
      text = addItem(text, copy); item.quantity--; business.till -= amount;
      content = `You buy ${item.name} from ${input.actor} for ${-amount} silver pieces.`;
      { const shown = require('./pressureConstraints').event(db, state.getDungeonRunId(), 'spending', { state, at: { key: geoKey, item: item.name } }).lines.join(' '); if (shown) content += ' ' + shown; }
    } else if (input.kind === 'sell') {
      if (business.kind !== 'shop') throw Error('Temples do not buy equipment.');
      const item = propertiesOf(text).find(i => R.key(i.name) === R.key(input.item));
      if (!item || protectedItem(state, db, item)) throw Error('Quest items, keys and artifacts cannot be sold.');
      amount = Scarce.sale(db, geoKey, item, Npc.sale(db, state.getDungeonRunId(), input.actor, Market.salePrice(room, item, R.price(item))));
      Market.trade(room, 'sell', item);
      if (business.till < amount) throw Error('The merchant has insufficient silver to buy that item.');
      if (business.stock.length >= 100 && !business.stock.some(i => R.key(i.name) === R.key(item.name))) throw Error('The shop cannot store more stock.');
      text = removeItem(text, item.name); business.till -= amount;
      const existing = business.stock.find(i => R.key(i.name) === R.key(item.name));
      if (existing) existing.quantity++; else business.stock.push({ ...item, quantity: 1 });
      content = `You sell ${item.name} to ${input.actor} for ${amount} silver pieces.`;
    } else if (['drink', 'heal', 'resurrect'].includes(input.kind)) {
      const target = [...I.parseSheets(text, 'PC'), ...I.parseSheets(text, 'NPCs in Party')].find(a => a.name === input.target);
      if (!target || target.maxHp <= 0) throw Error('Choose an actual party member.');
      const revive = input.kind === 'resurrect';
      if (revive ? I.isAlive(target) : !I.isAlive(target)) throw Error(revive ? 'That character is still alive.' : 'The dead need resurrection, not healing.');
      if (!revive && target.hp >= target.maxHp) throw Error('That character is already at full health.');
      let nextHP;
      if (input.kind === 'drink') {
        const potion = propertiesOf(text).find(i => R.key(i.name) === R.key(input.item) && R.isHealingPotion(i));
        if (!potion || !Number.isSafeInteger(potion.magic) || potion.magic < 3 || potion.magic > 10) throw Error('That item is not a drinkable healing potion.');
        text = removeItem(text, potion.name); nextHP = Math.min(target.maxHp, target.hp + potion.magic);
      } else {
        if (business.kind !== 'temple') throw Error('Only temples perform healing or resurrection.');
        amount = -(revive ? R.resurrectionPrice(target.level) : Math.ceil((target.maxHp - target.hp) / R.PRICES.healingHP));
        if (book.silver + amount < 0) throw Error('Not enough silver pieces.');
        business.till -= amount; nextHP = revive ? 1 : target.maxHp;
      }
      text = health(text, target.name, nextHP);
      const Life = require('./combatLife');
      if (db['0,0,0']?.combatLife) Life.apply(db, state.getDungeonRunId(), target, nextHP, null, { geoKey, resurrect: revive });
      let actor = roster.find(a => a.name === target.name && a.type === target.type);
      if (!actor) {
        const p = ctx.player || ctx.dungeon?.start;
        if (!p) throw Error('The party position is not ready.');
        actor = { name: target.name, type: target.type, race: target.race, class: target.className,
          mazeX: Math.floor(p.x), mazeY: Math.floor(p.y), mazeRoomKey: geoKey, hp: nextHP, maxHP: target.maxHp };
        roster.push(actor);
      }
      actor.hp = nextHP; actor.state = target.type === 'pc' ? 'Alive' : 'Friendly';
      state.setCombatCharactersString(JSON.stringify(roster));
      content = input.kind === 'drink' ? `${target.name} drinks ${input.item}, restoring ${nextHP - target.hp} HP.` :
        revive ? `${input.actor} resurrects ${target.name} at 1 HP for ${-amount} silver pieces.` :
          `${input.actor} restores ${target.name} to ${nextHP} HP for ${-amount} silver pieces.`;
    } else if (input.kind === 'receive') {
      const god = operatorReach(ctx, input.actor);
      if (!god.deityId || !Pantheon.canon(god.name)) throw Error('Only the divine audience supports this item exchange.');
      const item = god.inventory?.find(o => R.key(o.name) === R.key(input.item));
      if (!item) throw Error('That item is not in this deity\'s inventory.');
      text = addItem(text, item); god.inventory.splice(god.inventory.indexOf(item), 1);
      content = `${god.name} gives you ${item.name}.`;
    } else if (input.kind === 'take') {
      const item = room.objects?.find(i => R.key(i.name) === R.key(input.item));
      const original = ctx.dungeon?.sceneObjects?.find(i => R.key(i.name) === R.key(input.item));
      const population = state.getRoomPopulation?.(geoKey) || room.inhabitants;
      // Travel encounters project loot away from its initial seed; validate the same placement the browser renders.
      const physical = Discovery.objects(original ? [original] : [], population)[0];
      if (!item || !physical || !ctx.pc || !ctx.player) throw Error('That object is not present here.');
      if (!World.itemInView(ctx.dungeon, ctx.player, physical, input.objectView)) throw Error('That object is not currently in view. Turn toward it before taking it.');
      const p = { x: physical.x + .5, y: physical.y + .5 };
      if (Math.hypot(ctx.player.x - p.x, ctx.player.y - p.y) > 2.5 || !Reach.lineClear(ctx.dungeon, ctx.player, p)) throw Error('Move closer to the object with a clear path.');
      if (item.currency_kind === 'silver') {
        if (!Number.isSafeInteger(item.silver) || item.silver < 1 || item.silver > 1000) throw Error('The recorded purse is invalid.');
        amount = item.silver; content = `You collect ${amount} silver pieces from ${item.name}.`;
      } else { text = addItem(text, { ...item.properties, ...item, properties: undefined }); content = `You take ${item.name}.`; }
      const quantity = Math.max(1, Number(item.quantity) || 1);
      if (quantity > 1 && !item.currency_kind) item.quantity = quantity - 1;
      else { room.objects.splice(room.objects.indexOf(item), 1); ctx.dungeon.sceneObjects.splice(ctx.dungeon.sceneObjects.indexOf(original), 1); }
      text = syncGround(text, room);
    } else if (['drop', 'drop-all'].includes(input.kind)) {
      const names = input.kind === 'drop-all' ? namesOf(text) : [input.item];
      const items = names.map(name => propertiesOf(text).find(i => R.key(i.name) === R.key(name)));
      if (!items.length || items.some(item => !item) || !ctx.pc || !ctx.player) throw Error('That carried item cannot be dropped here.');
      room.objects ||= [];
      for (const item of items) {
        text = removeItem(text, item.name);
        const existing = room.objects.find(i => R.key(i.name) === R.key(item.name));
        if (existing) existing.quantity = Math.max(1, existing.quantity || 1) + 1;
        else room.objects.push({ ...item, economyItemId: 'drop:' + randomUUID() });
      }
      text = syncGround(text, room); content = input.kind === 'drop-all' ? 'You drop all unequipped inventory items.' : `You drop ${items[0].name}.`;
    } else if (input.kind === 'accept-mission') {
      operatorReach(ctx, input.actor, input.counterId);
      const mission = room.minorMissions?.[input.missionId] || Object.values(db).flatMap(r => Object.values(r?.minorMissions || {}))
        .find(m => m.id === input.missionId && m.patron === input.actor);
      if (!mission || ![mission.recipient, mission.patron].includes(input.actor) || mission.status !== 'offered') throw Error('That local contract is unavailable.');
      if(mission.type==='delivery'){
        if(mission.patron!==input.actor||mission.originRoomKey!==geoKey||!mission.dispatchItem||mission.dispatchItem.minor_mission_id!==mission.id)throw Error('Accept this dispatch from its sender at the origin.');
        text=addItem(text,mission.dispatchItem);mission.issuedAt=Date.now();mission.issued=true;
      }
      if(mission.source===require('./residentFavors').SOURCE && !require('./recruitmentGroups').accept(state,db,mission)) require('./residentFavors').accept(state,mission);
      mission.status = 'accepted'; content = `${mission.source===require('./residentFavors').SOURCE?'Request accepted':'Local contract accepted'}: ${mission.description}`;
      if (mission.source === 'world1-room-arc') { const line = require('./roomCast').onAccepted(db, mission); if (line) content += ` ${line}`; }
    } else if (['report-favor','decline-favor','complete-recruitment'].includes(input.kind)) {
      operatorReach(ctx,input.actor,input.counterId);
      const mission=room.minorMissions?.[input.missionId];
      if(!mission || mission.recipient!==input.actor) throw Error('That resident did not make this request.');
      const previous=mission.status;
      if(input.kind==='complete-recruitment' && mission.recruitmentGroupId){
        const outcome=require('./recruitmentGroups').complete(state,db,mission);content=outcome.content;handoffMissionId=outcome.missionId;
      }else{
        content=require('./residentFavors').transact(state,db,mission,input.kind);
        if(['report-favor','complete-recruitment'].includes(input.kind) && previous!=='completed' && mission.status==='completed')handoffMissionId=mission.id;
      }
    } else throw Error('Unsupported economy action.');
    book.silver += amount; book.revision++;
    const receipt = { id: randomUUID(), nonce: input.nonce, kind: input.kind, amount, roomKey: geoKey, actor: input.actor,
      item: input.item, target: input.target, missionId:input.missionId,equipmentOwner, ...(input.kind === 'drop-all' ? { items: namesOf(ctx.text) } : {}),
      at: Date.now(), content, source: 'engine-economy-v1' };
    if(handoffMissionId)receipt.recruitmentHandoff={missionId:handoffMissionId,completionId:room.minorMissions[handoffMissionId].rewardReceiptId};
    book.receipts.push(receipt); if (book.receipts.length > 2048) book.receipts.shift();
    if (business) business.revision++;
    if (['buy','sell'].includes(input.kind)) require('./tradeRoutes').balance(db,geoKey);
    commit(state, db, text);
    if (['drink', 'heal', 'resurrect', 'lodge'].includes(input.kind) && db['0,0,0']?.combatLife) require('./combatLife').commit(state, db, text);
    if (ctx.dungeon && ctx.player) Objects.sync(ctx.dungeon, syncGround(text, room), { player: ctx.player });
    if (room.inhabitants) { state.setRoomPopulation?.(geoKey, room.inhabitants); service?.save(room.inhabitants); }
    refresh(state);
    if(['report-favor','complete-recruitment'].includes(input.kind) || input.kind==='accept-mission' && room.minorMissions?.[input.missionId]?.source===require('./residentFavors').SOURCE) {
      const joined=require('./residentFavors').settleConsent(state,service,handoffMissionId || input.missionId);
      if(joined){content+='\n'+joined;receipt.content=content;
        const latest=databaseOf(state),saved=latest['0,0,0']?.economy?.receipts.find(r=>r.id===receipt.id);if(saved)saved.content=content;state.setRoomNameDatabase(JSON.stringify(latest));}
    }
    if (input.kind === 'accept-mission') state.emitter?.emit('quest:minorMission');
    const completed=handoffMissionId&&databaseOf(state)[geoKey]?.minorMissions?.[handoffMissionId];
    return { content, sceneObjects: ctx.dungeon?.sceneObjects,
      ...(completed?{recruitmentHandoff:{missionId:completed.id,completionId:completed.rewardReceiptId}}:{}) };
  } catch (error) { return { error: error.message }; }
}
function refresh(state) {
  const db = databaseOf(state), book = ledger(state, db); let text = state.getUpdatedGameConsole(), changed = false;
  const favorNotices=require('./residentFavors').refresh(state,db);
  changed ||= favorNotices.length > 0;
  const notices = [...favorNotices], completions = []; let missionCompleted = false;
  const geoKey = roomKey(state), active = db[geoKey], coords = state.getLastCoords();
  // Older room generation saved the console loot but overwrote the database with its puzzle-only snapshot.
  // Import that saved metadata once; receipts prevent spent or collected items from being recreated.
  if (active && geoKey === `${coords.x},${coords.y},${coords.z}` && active.groundInventoryVersion !== 1) {
    const excluded = new Set([...namesOf(text), ...book.receipts.filter(r => r.kind === 'take' && r.roomKey === geoKey).map(r => r.item)].map(R.key));
    changed = registerGround(active, text, geoKey, excluded) || changed;
  }
  const partyNames = new Set([...I.parseSheets(text, 'PC'), ...I.parseSheets(text, 'NPCs in Party')].map(a => R.key(a.name)));
  for (const [key, room] of Object.entries(db)) {
    text = ensureSuccessors(state, db, key, text);
    const population = state.getRoomPopulation?.(key) || room?.inhabitants;
    for (const a of Object.values(population?.actors || {})) if (partyNames.has(R.key(a.name)) && !['dead', 'departed'].includes(a.status) &&
        (!a.possessionsPooled || a.inventory?.length)) {
      const oldSilver = book.silver, oldInventoryCount = namesOf(text).length, wasPooled = a.possessionsPooled;
      book.pooledPurses ||= [];
      const purseId = a.wallet?.id || `${key}:${a.name}`;
      if (a.wallet?.source === 'engine-birth-purse-v1' && !a.wallet.looted) {
        if (!book.pooledPurses.includes(purseId)) { book.silver += a.wallet.silver; book.pooledPurses.push(purseId); }
        a.wallet.silver = 0; a.wallet.looted = true;
      }
      const items = a.inventory || [];
      while (items.length && namesOf(text).length < Limits.inventoryLimit(text)) text = addItem(text, items.shift());
      a.possessionsPooled = !items.length; room.inhabitants = population;
      changed ||= book.silver !== oldSilver || namesOf(text).length !== oldInventoryCount || a.possessionsPooled !== wasPooled;
      if (book.silver > oldSilver) notices.push(`${a.name}'s ${book.silver - oldSilver} silver pieces are added to the party balance.`);
      if (namesOf(text).length > oldInventoryCount) notices.push(`${a.name}'s unequipped belongings are added to the party inventory.`);
    }
    for (const mission of Object.values(room?.minorMissions || {})) {
      if (mission.status !== 'accepted' || !(mission.escrowSilver > 0 || mission.escrowItems?.length)) continue;
      const assessment = mission.type === 'raid' ? require('./questProgress').evaluateTaskRequirements(mission,
        { roomKey: roomKey(state), consoleText: text, database: db }) : null;
      const receipt = assessment ? null : (db[mission.roomKey]||room).itemTransfers?.find(r => r.source === 'engine-give-item-v1' && r.roomKey === mission.roomKey &&
        R.key(r.item) === R.key(mission.item) && [mission.recipient, mission.originalRecipient, ...(mission.assistants || [])].some(n => R.key(r.recipient) === R.key(n))&&
        (mission.type!=='delivery'||mission.issued&&r.minorMissionId===mission.id&&r.at>=mission.issuedAt));
      if (assessment ? !mission.targets?.length || !assessment.progress.eligible : !receipt) continue;
      if (namesOf(text).length + (mission.escrowItems?.length || 0) > Limits.inventoryLimit(text)) { mission.pendingReward = true; continue; }
      const PC = require('./pressureConstraints'), owed = mission.escrowSilver || 0, paidSilver = PC.pay(db, state.getDungeonRunId(), mission.id, owed), paidItems = (mission.escrowItems || []).map(item => item.name);
      for (const item of mission.escrowItems || []) text = addItem(text, item);
      mission.escrowItems = []; delete mission.pendingReward;
      book.silver += paidSilver; mission.escrowSilver = 0; mission.status = 'completed'; PC.settle(db, state.getDungeonRunId(), mission.id, { client: mission.patron || mission.recipient || null });
      if (receipt) mission.deliveryReceiptId = receipt.id;
      if (assessment) {
        mission.completionEvidence = assessment.checks;
        if (db[mission.sourceRoomKey]) db[mission.sourceRoomKey].templeSuppression = { source: 'engine-temple-raid-v1',
          missionId: mission.id, patron: mission.enemyPatron, defenders: mission.targets, evidence: assessment.checks };
      }
      mission.rewardReceiptId = randomUUID(); changed = true;
      const patron = db['0,0,0']?.divineCourt?.actors?.[mission.patron];
      if (patron) { patron.completedCommissions ||= []; if (!patron.completedCommissions.includes(mission.id)) patron.completedCommissions.push(mission.id); }
      const currency = require('../assets/currencyLanguage').forWorld(db['0,0,0']?.setting);
      const reward = [paidSilver ? `${paidSilver} ${paidSilver === 1 ? currency.singular : currency.plural}` : '', ...paidItems].filter(Boolean).join(', ');
      notices.push(`Local contract completed: payment of ${reward} received.`);
      completions.push({ kind: 'contract-complete', title: 'Contract Completed', activity: mission.patron || mission.recipient,
        result: 'success', message: `${mission.description || mission.id} Contract completed. You received ${reward}.` });
      missionCompleted = true;
    }
  }
  if (active?.groundInventoryVersion === 1) {
    const nextText = syncGround(text, active);
    changed ||= nextText !== text; text = nextText;
    if (geoKey === `${coords.x},${coords.y},${coords.z}`) {
      const dungeon = state.getRoomDungeonForSimulation?.(coords);
      const roster = JSON.parse(state.getCombatCharactersString() || '[]');
      const player = Reach.position(roster.find(a => a.type === 'pc' && a.hp > 0), geoKey) || dungeon?.start;
      if (dungeon && player) {
        const sync = Objects.sync(dungeon, text, { player });
        changed ||= sync.changed;
      }
    }
  }
  if (changed) book.revision++;
  const missions = Object.values(active?.minorMissions || {}).filter(m=>!m.retiredTask);
  if (missions.length) text = write(text, 'Local Missions', missions.map(m => `${m.status}: ${m.description}`).join(' | '));
  else text = write(text, 'Local Missions', 'None');
  const setting = require('./genreAbilities').region(db, geoKey) || active?.campaignSetting;
  text = write(text, 'Region', setting?.region || 'Tartarus');
  text = write(text, 'Patronage', setting?.religion?.patron ? `${setting.faction.name}: ${setting.faction.patron || setting.religion.patron}; local shrine: ${setting.religion.patron}` : 'None recorded');
  text = write(text, 'Community', setting?.inhabited ? `${setting.community}; ${setting.authority}; ${setting.faction.name}` : 'None nearby');
  commit(state, db, text);
  for (const notice of completions) state.emitter?.emit('game_action_notice', notice);
  if (missionCompleted) state.emitter?.emit('quest:minorMission');
  return { changed, silver: book.silver, notices };
}
function preserve(oldJSON, incomingJSON, options = {}) {
  const old = JSON.parse(oldJSON || '{}'), next = JSON.parse(incomingJSON || '{}');
  const favorRecruits=require('./residentFavors').recruitedNames(old);
  const raidRooms = new Set(Object.values(old).flatMap(r => Object.values(r?.minorMissions || {}))
    .filter(m => m.type === 'raid').map(m => m.sourceRoomKey));
  const fields = ['recruitmentDecisions', 'economy', 'services', 'minorMissions', 'economySeeded', 'groundInventoryVersion', 'campaignSetting', 'campaignAtlas', 'itemTransfers', 'divineCourt', 'divineVisitChecked', 'templeSuppression', 'spellSystem', 'questFailures',
    'factionMemory', 'adventureJournal', 'regionalAdventure', 'regionalAdventureAttempt', 'regionalSite', 'questStories', 'questScenes', 'combatLife',
    'fortifiedSite', 'fortifiedFloor', 'fortifiedApproaches', 'fortifiedSiteScan', 'villagePlan', 'villageBuilding', 'villageScan', 'planarRealm', 'portalScan', 'cityRoom', 'citySites', 'market',
    'deliveryMissionId','venueDesk','venueDesks','bookReadings','bookFacts','cityArchitecture','cityInteriors','cityFloors','cityFloorContext'];
  // A client room snapshot can echo the district, but only the host publishes its ledger and bindings.
  if (!options.trustedNewFields) {
    const root = old['0,0,0'], incoming = next['0,0,0'];
    if (root?.livingRegion?.district || incoming?.livingRegion?.district) {
      next['0,0,0'] ||= {};
      if (root?.livingRegion) next['0,0,0'].livingRegion = root.livingRegion;
      else delete next['0,0,0'].livingRegion;
    }
  }
  for (const [key, room] of Object.entries(next)) {
    if (!room || typeof room !== 'object') continue;
    if (!options.trustedNewFields) {
      for (const name of fields) if (old[key]?.[name] === undefined) delete room[name];
      if (room.exits?.portal && !old[key]?.exits?.portal) delete room.exits.portal;
      for (const actor of Object.values(room.inhabitants?.actors || {})) for (const name of ['wallet', 'inventory', 'receivedItems', 'corpseInventoryDropped', 'possessionsPooled', 'serviceId', 'minorMissionId', 'combatRole', 'combatArchetype', 'spellPreferences', 'regionalStoryId'])
        if (old[key]?.inhabitants?.actors?.[actor.name]?.[name] === undefined) delete actor[name];
      room.objects = (room.objects || []).filter(o => !o.currency_kind && !o.economyItemId && !o.minor_mission_id);
    }
  }
  for (const [key, room] of Object.entries(old)) {
    if (!room) continue;
    if (!next[key] && (key === '0,0,0' || room.cityRoom || room.citySites || room.cityArchitecture || room.villagePlan || room.villageBuilding || room.planarRealm || room.exits?.portal || room.fortifiedFloor || room.fortifiedApproaches || room.groundInventoryVersion === 1 || room.services || room.minorMissions || room.recruitmentDecisions || room.templeSuppression || room.regionalSite || room.questStories || raidRooms.has(key) || room.objects?.some(o => o.currency_kind || o.minor_mission_id) ||
        Object.values(room.inhabitants?.actors || {}).some(a => a.deityId))) next[key] = room;
    if (!next[key]) continue;
    if(room.readables?.length){
      const names=new Set(room.readables.map(r=>R.key(r.name)));
      next[key].readables=[...(options.trustedNewFields?next[key].readables||[]:[]).filter(r=>!names.has(R.key(r.name))),...structuredClone(room.readables)];
    }
    for (const field of fields)
      if (room[field] !== undefined) next[key][field] = room[field];
    if(room.cityRoom&&!options.trustedNewFields)for(const field of ['name','exits','environmentIntent','indoor','isIndoor','isOutdoor','classification','complexId'])next[key][field]=room[field];
    if(room.citySites&&!options.trustedNewFields){next[key].exits||={};const direction=room.citySites.gateDirection;if(direction)next[key].exits[direction]=room.exits[direction];}
    if (room.regionalSite) {
      for (const field of ['name', 'exits', 'environmentIntent', 'campaignSetting', 'indoor']) next[key][field] = room[field];
    }
    if (room.fortifiedFloor && !options.trustedNewFields) {
      for (const field of ['name', 'exits', 'environmentIntent', 'indoor', 'isIndoor', 'isOutdoor', 'classification', 'complexId']) next[key][field] = room[field];
    }
    if ((room.villageBuilding || room.planarRealm) && !options.trustedNewFields) {
      for (const field of ['name', 'environmentIntent', 'indoor', 'isIndoor', 'isOutdoor', 'classification', 'complexId']) next[key][field] = room[field];
    }
    if (!options.trustedNewFields && (room.villagePlan || room.exits?.portal)) {
      next[key].exits ||= {};
      for (const b of room.villagePlan?.buildings || []) next[key].exits[b.direction] = room.exits[b.direction];
      if (room.exits?.portal) next[key].exits.portal = room.exits.portal;
    }
    if (room.fortifiedApproaches && !options.trustedNewFields) {
      next[key].exits ||= {};
      for (const a of room.fortifiedApproaches) next[key].exits[a.direction] = room.exits[a.direction];
    }
    if (room.inscriptions?.some(r => r.questStoryId)) next[key].inscriptions = [
      ...(next[key].inscriptions || []).filter(r => !r.questStoryId), ...room.inscriptions.filter(r => r.questStoryId)];
    const protectedObjects = (room.objects || []).filter(o => o.currency_kind || o.economyItemId || o.minor_mission_id);
    next[key].objects = [...(next[key].objects || []).filter(o => !o.currency_kind && !o.economyItemId && !o.minor_mission_id), ...protectedObjects];
    if (room.groundInventoryVersion === 1 && !options.trustedNewFields) next[key].objects = structuredClone(room.objects || []);
    for (const [name, actor] of Object.entries(room.inhabitants?.actors || {})) {
      if (actor.deityId || actor.regionalStoryId || favorRecruits.has(R.key(name))) {
        next[key].inhabitants ||= structuredClone(room.inhabitants);
        next[key].inhabitants.actors ||= {};
        next[key].inhabitants.actors[name] ||= structuredClone(actor);
        next[key].inhabitants.groups ||= [];
        for (const group of room.inhabitants.groups.filter(g => g.members.includes(name))) {
          const index = next[key].inhabitants.groups.findIndex(g => g.id === group.id);
          if (index < 0) next[key].inhabitants.groups.push(structuredClone(group));
          else next[key].inhabitants.groups[index] = structuredClone(group);
        }
      }
      const a = next[key].inhabitants?.actors?.[name]; if (!a) continue;
      for (const field of ['wallet', 'inventory', 'receivedItems', 'corpseInventoryDropped', 'possessionsPooled', 'serviceId', 'minorMissionId', 'recruitable', 'patron', 'factionId', 'combatRole', 'combatArchetype', 'spellPreferences'])
        if (actor[field] !== undefined) a[field] = actor[field];
      if (actor.corpseInventoryDropped && actor.sheet) {
        a.sheet = actor.sheet;
        const monsters = next[key].monsters;
        if (monsters) {
          for (const label of ['inRoom', 'consoleBlock']) if (typeof monsters[label] === 'string') {
            const stale = I.parseBlocks(monsters[label], 'monster').find(row => row.name === name);
            if (stale) monsters[label] = monsters[label].replace(stale.rawSheet, () => actor.sheet);
          }
          monsters.equippedProperties = room.monsters?.equippedProperties || 'None';
        }
      }
      if (actor.combatArchetype) a.className = actor.className;
      if (actor.deityId) for (const field of ['deityId', 'recruitable', 'hp', 'maxHp', 'sheet', 'status', 'allegiance', 'divineMissionId', 'profile', 'memory', 'history', 'personality', 'motivation', 'dialogue']) a[field] = actor[field];
      if (actor.regionalStoryId) for (const field of ['regionalStoryId', 'hp', 'maxHp', 'sheet', 'status', 'allegiance', 'profile', 'history', 'personality']) a[field] = actor[field];
      if (favorRecruits.has(R.key(name))) for (const field of ['status','allegiance']) a[field]=actor[field];
    }
  }
  return JSON.stringify(next);
}
function preserveInventory(oldText, incomingText, databaseJSON = '{}') {
  incomingText=require('./residentFavors').preserveConsole(oldText,incomingText,JSON.parse(databaseJSON || '{}'));
  Divinity.validateParty(incomingText);
  if (roomKeyFromText(oldText) === roomKeyFromText(incomingText)) {
    const oldGods = new Map(I.parseSheets(oldText).filter(a => !Pantheon.canRecruit(a)).map(a => [a.name, a]));
    for (const actor of I.parseSheets(incomingText)) if (oldGods.has(actor.name))
      incomingText = incomingText.replace(actor.rawSheet, () => oldGods.get(actor.name).rawSheet);
  }
  const transfers = JSON.parse(databaseJSON || '{}')['0,0,0']?.economy?.receipts || [];
  const gear = transfers.filter(r => ['equip', 'unequip', 'death-drop'].includes(r.kind));
  // Gear transactions are server-owned. Late browser snapshots cannot undo a slot change or duplicate its item.
  const equippedProps = Inventory.parseProperties(field(oldText, 'Party Equipped Properties'));
  const currentParty = [...I.parseSheets(oldText, 'PC'), ...I.parseSheets(oldText, 'NPCs in Party')];
  const protectedActors = new Set(gear.map(r => R.key(r.equipmentOwner || r.target || currentParty.find(a => a.type === 'pc')?.name)));
  for (const actor of [...I.parseSheets(incomingText, 'PC'), ...I.parseSheets(incomingText, 'NPCs in Party')]) {
    if (!protectedActors.has(R.key(actor.name))) continue;
    const current = currentParty.find(a => a.name === actor.name); if (!current) continue;
    const sheet = actor.rawSheet.replace(/^([ \t]*)(Equipped|Attack|Damage|Armor|Magic|AC):[^\r\n]*/gm,
      (line, indent, label) => indent + current.lines.find(l => l.startsWith(label + ':')));
    incomingText = incomingText.replace(actor.rawSheet, () => sheet);
  }
  if (gear.length) {
    const incomingProps = Inventory.parseProperties(field(incomingText, 'Party Equipped Properties'))
      .filter(p => !protectedActors.has(R.key(p.owner)));
    incomingText = write(incomingText, 'Party Equipped Properties', [...incomingProps,
      ...equippedProps.filter(p => protectedActors.has(R.key(p.owner)))].map(p => JSON.stringify(flatItem(p))).join(', ') || 'None');
  }
  const names = namesOf(incomingText), props = propertiesOf(incomingText);
  const db = JSON.parse(databaseJSON || '{}');
  const recorded = new Set(transfers.filter(r => ['take', 'buy', 'receive', 'drop', 'drop-all', 'drink', 'sell', 'equip', 'unequip', 'death-drop', 'defeat-drop'].includes(r.kind))
    .flatMap(r => r.items || [r.item]).filter(Boolean).map(R.key));
  for (const c of Object.values(db['0,0,0']?.spellSystem?.casters || {})) if (c.settings?.spellbook) recorded.add(R.key(c.bookName));
  for (const room of Object.values(db)) for (const receipt of room?.itemTransfers || []) recorded.add(R.key(receipt.item));
  for (const receipt of db['0,0,0']?.combatLife?.receipts || []) if (receipt.item) recorded.add(R.key(receipt.item));
  if (roomKeyFromText(oldText) === roomKeyFromText(incomingText)) {
    const dropped = new Set(Object.values(db[roomKeyFromText(oldText)]?.inhabitants?.actors || {}).filter(a => a.corpseInventoryDropped).map(a => a.name));
    const current = new Map(I.parseSheets(oldText).map(a => [a.name, a]));
    for (const actor of I.parseSheets(incomingText)) if (dropped.has(actor.name) && current.has(actor.name)) {
      const latest = current.get(actor.name);
      const sheet = actor.rawSheet.replace(/^([ \t]*)(Equipped|Attack|Damage|Armor|Magic|AC):[^\r\n]*/gm,
        (line, indent, label) => indent + latest.lines.find(l => l.startsWith(label + ':')));
      incomingText = incomingText.replace(actor.rawSheet, () => sheet);
    }
    if (dropped.size) incomingText = write(incomingText, 'Monsters Equipped Properties', field(oldText, 'Monsters Equipped Properties') || 'None');
  }
  const equipmentCounts = text => {
    const counts = new Map();
    for (const label of ['PC', 'NPCs in Party']) for (const sheet of I.parseSheets(text, label))
      for (const name of Object.values(I.parseEquipment(sheet.lines[9]))) if (name !== 'None')
        counts.set(R.key(name), (counts.get(R.key(name)) || 0) + 1);
    return counts;
  };
  const equippedBefore = equipmentCounts(oldText), equippedAfter = equipmentCounts(incomingText);
  // Protect both additions and removals: stale pre-drop, sale and handoff snapshots must not recreate spent copies.
  for (const name of recorded) {
    const oldNames = namesOf(oldText).filter(n => R.key(n) === name);
    const count = Math.max(0, oldNames.length + (equippedBefore.get(name) || 0) - (equippedAfter.get(name) || 0));
    const spelling = oldNames[0] || names.find(n => R.key(n) === name) || name;
    for (let i = names.length - 1; i >= 0; i--) if (R.key(names[i]) === name) names.splice(i, 1);
    for (let i = 0; i < count; i++) names.push(spelling);
  }
  for (const item of propertiesOf(oldText)) if ((item.consumable_kind || item.minor_mission_id || item.equipment_source === 'engine-srd-basic-v1') && names.some(n => R.key(n) === R.key(item.name))) {
    const index = props.findIndex(i => R.key(i.name) === R.key(item.name));
    if (index >= 0) props[index] = item; else props.push(item);
  }
  for (const item of propertiesOf(oldText)) if (recorded.has(R.key(item.name)) && names.some(n => R.key(n) === R.key(item.name))) {
    const index = props.findIndex(i => R.key(i.name) === R.key(item.name));
    if (index >= 0) props[index] = item; else props.push(item);
  }
  return inventoryText(incomingText, names, props);
}
function venueContext(state, actorName, counterId) {
  const ctx = context(state);
  if (R.isStarterRoom(ctx.geoKey, ctx.room)) throw Error('Services and local work are unavailable in the starter room.');
  operatorReach(ctx, actorName, counterId);
  const venue = require('./cityVenueServices').describe(ctx.room, actorName);
  if (!venue?.capabilities.includes('commission')) throw Error('This resident does not offer local work here.');
  ctx.venueDesk=require('./cityVenueServices').forActor(ctx.room,actorName);
  return ctx;
}
function roomKeyFromText(text) { return I.roomKey(field(text, 'Coordinates')); }
function bindVenueTrader(db,key,actor,occupation,consoleText='') {
  if(R.isStarterRoom(key,db[key]))return null;
  if(occupation?.mode!=='work'||!occupation.venueId||!['Friendly','Neutral'].includes(I.allegiance(actor)))return null;
  const kind=require('../assets/cityEstablishments').servicePlan({type:occupation.venueType})?.kind;
  if(!['shop','temple'].includes(kind))return null;
  const room=db[key],id=`service:${key}:venue:${occupation.venueId}`;
  room.services||={};
  if(room.services[id]){
    const service=room.services[id];
    if(!require('../assets/cityEstablishments').operators(service).includes(actor.name))
      service.attendants=[...(service.attendants||[]),actor.name];
    actor.serviceId=id;actor.routine='work';actor.serviceRole=kind;return service;
  }
  const service={id,kind,venueId:occupation.venueId,operator:actor.name,originalOperator:actor.name,
    name:actor.name,...Stock.pending(),till:kind==='shop'?12:0,revision:0};
  room.services[id]=service;actor.serviceId=id;actor.routine='work';actor.serviceRole=kind;
  return service;
}
module.exports = { start, project, seedRoom, activateRoom, corpseDrops, playerDeathDrops, refresh, view, action, preserve, preserveInventory, field, write, syncGround, registerGround, protectedItem,
  venueContext,bindVenueTrader, prepareStocks: Stock.prepare, needsStock: Stock.needed, validateDivineRoster: Divinity.validateRoster,
  preserveFavorRoster:(state,roster)=>require('./residentFavors').preserveRoster(state,roster) };
