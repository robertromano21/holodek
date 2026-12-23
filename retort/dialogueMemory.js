'use strict';
const trim = value => String(value || '').replace(/[\r\n]/g, ' ').trim();
const Profiles = require('../assets/characterProfiles');
function entryFor(state, name, population) {
  const ledger = state.getDialogueMemory(), record = population?.actors?.[name] || population?.companions?.[name];
  const saved = Object.hasOwn(ledger.characters, name) ? ledger.characters[name] : record?.memory;
  const list = (values, count) => (Array.isArray(values) ? values : []).slice(-count).map(trim).filter(Boolean);
  const entry = { first: trim(saved?.first), recent: list(saved?.recent, 3),
    notes: list(saved?.notes, 3), player: list(saved?.player, 2),
    ...(record?.profile || saved?.profile ? { profile: record?.profile || saved.profile } : {}) };
  delete ledger.characters[name];
  Object.defineProperty(ledger.characters, name, { value: entry, enumerable: true, configurable: true, writable: true });
  const names = Object.keys(ledger.characters);
  for (const old of names.slice(0, Math.max(0, names.length - 64))) delete ledger.characters[old];
  if (record) record.memory = entry;
  return entry;
}
function rememberDialogue(state, population, rows, kind = 'ambient') {
  const ledger = state.getDialogueMemory();
  for (const row of rows || []) {
    if (!row?.speaker || !row.line) continue;
    const entry = entryFor(state, row.speaker, population);
    const line = trim(row.line);
    if (!entry.first) entry.first = line;
    entry.recent = [...entry.recent.filter(s => s !== line), line].slice(-3);
    if (row.remember) {
      const note = trim(row.remember);
      entry.notes = [...entry.notes.filter(s => s !== note), note].slice(-3);
    }
    const record = population?.actors?.[row.speaker] || population?.companions?.[row.speaker];
    if (record) record.memory = entry;
    ledger.recent = [...ledger.recent, { speaker: row.speaker, line: trim(line), kind, ...(row.recipient?{recipient:row.recipient}:{}) }].slice(-6);
  }
}
function rememberPlayerInput(state, input, names, population) {
  const value = trim(input);
  if (!value) return;
  // Talking with a resident or NPC is a named host event for composed pressure (flag PRESSURE_CONSTRAINTS).
  if (names?.length) require('./pressureConstraints').fire(state, 'npc-talk', { at: { names } });
  for (const name of names) {
    const entry = entryFor(state, name, population);
    entry.player = [...entry.player.filter(s => s !== value), value].slice(-2);
  }
}
function memoryContext(state, names, population, maxChars) {
  const policy=require('./dialogueContextPolicy'),limits=policy.limits();maxChars ??= limits.ledgerChars;
  const ledger = state.getDialogueMemory(), result = [];
  const fits = row => JSON.stringify([...result, row]).length <= maxChars;
  const Npc = require('./npcMemory'), npcDb = Npc.enabled() || require('./pressureConstraints').enabled() ? JSON.parse(state.getRoomNameDatabase?.() || '{}') : null, run = npcDb && state.getDungeonRunId?.();
  const choices = name => npcDb && Npc.enabled() ? Npc.recollection(npcDb, run, name) : null;
  for (const name of [...new Set(names)].slice(0, limits.people)) {
    const record = population?.actors?.[name] || population?.companions?.[name];
    const saved = Object.hasOwn(ledger.characters, name) ? ledger.characters[name] : record?.memory, past = choices(name);
    if (!saved && !past) continue;
    const memory = saved || { first: '', recent: [], notes: [], player: [] };
    const row = { name, recollection: { first: memory.first, recent: memory.recent, notes: memory.notes, player: memory.player,
      ...(memory.profile || record?.profile ? { profile: policy.background(memory.profile || record.profile) } : {}),
      ...(past ? { choices: past } : {}) } };
    // What the world is doing under pressure (resident behaviour) rides along only when the quest memory already fits.
    const world = npcDb ? require('./pressureConstraints').behaviour(npcDb, run) : [];
    const shown = world.length ? { ...row, recollection: { ...row.recollection, pressure: world } } : row;
    if (fits(shown)) {
      result.push(shown);
      continue;
    }
    if (fits(row)) {
      result.push(row);
      continue;
    }
    // Quest and conversation memory fill the budget first; district choices only take what is left.
    const reduced = { name, recollection: { first: '', recent: [], notes: [], player: [] } };
    for (const field of ['recent', 'player', 'notes']) {
      for (const value of [...(memory[field] || [])].reverse()) {
        reduced.recollection[field].unshift(value);
        if (!fits(reduced)) reduced.recollection[field].shift();
      }
    }
    if (past) { reduced.recollection.choices = past; if (!fits(reduced)) delete reduced.recollection.choices; }
    if (reduced.recollection.recent.length || reduced.recollection.player.length || reduced.recollection.notes.length || reduced.recollection.choices) result.push(reduced);
  }
  return result;
}
module.exports = { rememberDialogue, rememberPlayerInput, memoryContext };
