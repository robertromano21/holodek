'use strict';

const instructions = 'For NEW character, creature and item names, separate ordinary words and epithets with spaces. Do not join a phrase into CamelCase, a hyphen chain or an underscore identifier. A single invented proper name is fine. Use readable names, not code identifiers. Vary first names, surnames, sound patterns and epithets against the supplied existing names; changing only one part is not a fresh identity. Culture and species inform names, not a fixed fantasy name list. Copy every EXISTING canonical name exactly; never respell or rename a saved character or item.';

// Creation-time cleanup only. Never apply this to saved identity keys or lookups.
function clean(value) {
  return String(value ?? '').replace(/[-_\u2010-\u2015\u2212/\\]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s']/gu, '').replace(/\s+/g, ' ').trim();
}

// Legacy free-form naming sometimes echoed the next room's prompt after the
// actual name. Only strip these recognized blocks, preserving the saved name.
const roomPrompt = /\s*\[(?:CHILDREN-OF-THE-GRAVE|CAMPAIGN-SETTING|ENVIRONMENT-INTENT)\]/;
function roomName(value) {
  if (typeof value !== 'string') return value;
  const at = value.search(roomPrompt);
  return at < 0 ? value : value.slice(0, at).trim();
}
function validRoomName(value) {
  return typeof value==='string' && !!value.trim() && !/[\r\n\x00-\x1f]|\[(?:CHILDREN-OF-THE-GRAVE|CAMPAIGN-SETTING|ENVIRONMENT-INTENT)\]/.test(value) && !/^(?:none|null|undefined|empty)$/i.test(value.trim());
}
function repairRoomDatabase(text) {
  if (typeof text !== 'string' || !/\[(?:CHILDREN-OF-THE-GRAVE|CAMPAIGN-SETTING|ENVIRONMENT-INTENT)\]/.test(text)) return text;
  const db = JSON.parse(text);
  let changed = false;
  for (const room of Object.values(db)) {
    const name = roomName(room?.name);
    if (room && name !== room.name) { room.name = name; changed = true; }
  }
  return changed ? JSON.stringify(db) : text;
}
function repairRoomConsole(text) {
  if (typeof text !== 'string' || !/\[(?:CHILDREN-OF-THE-GRAVE|CAMPAIGN-SETTING|ENVIRONMENT-INTENT)\]/.test(text)) return text;
  return text.replace(/[ \t]*(?:\r?\n[ \t]*)*\[(CHILDREN-OF-THE-GRAVE|CAMPAIGN-SETTING|ENVIRONMENT-INTENT)\][\s\S]*?\[\/\1\]/g, '');
}

const Procedural = require('../assets/proceduralNames');
module.exports = { instructions, clean, roomName, validRoomName, repairRoomConsole, repairRoomDatabase, generate: Procedural.generate };
