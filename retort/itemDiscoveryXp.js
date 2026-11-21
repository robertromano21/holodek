'use strict';
const { randomInt } = require('node:crypto');
const I = require('../assets/dungeonInhabitants');
const World = require('../assets/worldInteractionUi');
const Discovery = require('../assets/outdoorDiscovery');

const key = name => String(name || '').trim().toLowerCase();
function award(state, { geoKey, player, objectView }) {
  const requested = [...new Set((objectView?.fresh || []).map(key))].slice(0, 20);
  if (!requested.length) return [];
  const coords = state.getLastCoords();
  if (geoKey !== `${coords.x},${coords.y},${coords.z}` || state.getGamePaused()) return [];
  const dungeon = state.getRoomDungeonForSimulation?.(coords) || state.getRoomDungeon(coords);
  const db = JSON.parse(state.getRoomNameDatabase() || '{}'), room = db[geoKey];
  if (!room || !dungeon || !Array.isArray(objectView?.names)) return [];
  const population = state.getRoomPopulation?.(geoKey) || room.inhabitants;
  const physical = Discovery.objects(dungeon.sceneObjects || [], population);
  const ledger = room.itemDiscoveryXp ||= { version: 1, runId: state.getDungeonRunId(), receipts: {} };
  if (ledger.runId !== state.getDungeonRunId()) Object.assign(ledger, { runId: state.getDungeonRunId(), receipts: {} });
  ledger.receipts ||= {};
  const party = [...I.parseSheets(state.getUpdatedGameConsole(), 'PC'), ...I.parseSheets(state.getUpdatedGameConsole(), 'NPCs in Party')].filter(a => a.hp > 0);
  const results = [];
  const gains = new Map();
  for (const name of requested) {
    const item = room.objects?.find(row => key(row.name) === name && !String(row.economyItemId || '').startsWith('drop:'));
    const seen = physical.find(row => key(row.name) === name);
    if (!item || !seen || !World.itemInView(dungeon, player, seen, objectView)) continue;
    let receipt = ledger.receipts[name];
    const newlyAwarded = !receipt;
    if (!receipt) {
      const total = party.length ? randomInt(500, 1500) : 0;
      const share = party.length ? Math.floor(total / party.length) : 0;
      receipt = ledger.receipts[name] = { xp: share, members: party.length };
      if (share) for (const member of party) gains.set(member.name, (gains.get(member.name) || 0) + share);
    }
    results.push({ name: item.name, ...receipt, newlyAwarded });
  }
  if (results.length) {
    let text = state.getUpdatedGameConsole();
    for (const member of party) if (gains.has(member.name)) text = text.replace(member.rawSheet,
      sheet => sheet.replace(/^([ \t]*XP:)[^\r\n]*/m, (_, head) => `${head} ${member.xp + gains.get(member.name)}`));
    state.setRoomNameDatabase(JSON.stringify(db));
    if (text !== state.getUpdatedGameConsole()) state.setUpdatedGameConsole(text);
  }
  return results;
}
module.exports = { award };
