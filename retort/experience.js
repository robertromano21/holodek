'use strict';
const I = require('../assets/dungeonInhabitants');
const Rules = require('../assets/spellRules');

const thresholds = {
  'Knight of Atinus': 1750, 'Knight of Atricles': 2000, Wizard: 2500, Witch: 2500,
  Necromancer: 2500, Warlock: 3000, Sorcerer: 3000, Thief: 1500,
  Assassin: 1500, Barbarian: 2000
};
const hitDice = {
  'Knight of Atinus': 10, 'Knight of Atricles': 12, Thief: 8, Assassin: 8,
  Barbarian: 12, 'Assassin-Fighter-Necromancer-Goddess': 11
};
function cost(className, level) {
  const base = thresholds[className] || 3500;
  if (className === 'Assassin-Fighter-Necromancer-Goddess' && level >= 50 && level < 58)
    return 3500 * 2 ** (level - 50);
  return base * 2 ** Math.min(7, level - 2);
}
function levelFor(xp, className) {
  let level = 1, remaining = Math.max(0, Number(xp) || 0);
  while (level < 1000 && Number.isFinite(cost(className, level)) && remaining >= cost(className, level)) {
    remaining -= cost(className, level++);
  }
  return level;
}
function field(sheet, label, value) {
  return sheet.replace(new RegExp('^([ \\t]*' + label + ':)[^\\r\\n]*', 'm'), (_, head) => `${head} ${value}`);
}
function advance(consoleText, roll = sides => Math.floor(Math.random() * sides) + 1, isManaged = () => false) {
  let text = String(consoleText || '');
  const advancements = [];
  for (const label of ['PC', 'NPCs in Party']) for (const actor of I.parseSheets(text, label)) {
    const rulesClass = Rules.resolveClass(actor.className) || actor.className;
    const nextLevel = levelFor(actor.xp, rulesClass);
    if (nextLevel <= actor.level || actor.level < 1) continue;
    const die = hitDice[rulesClass] || Rules.nativeHp[rulesClass] || 8;
    let hpGain = 0;
    for (let level = actor.level; level < nextLevel; level++) hpGain += roll(die);
    let sheet = field(actor.rawSheet, 'Level', nextLevel);
    sheet = field(sheet, 'HP', actor.hp > 0 ? actor.hp + hpGain : actor.hp);
    sheet = field(sheet, 'MaxHP', actor.maxHp + hpGain);
    sheet = field(sheet, 'Attack', actor.attack + Math.floor(nextLevel / 5) - Math.floor(actor.level / 5));
    sheet = field(sheet, 'Damage', actor.damage + Math.floor(nextLevel / 7) - Math.floor(actor.level / 7));
    sheet = field(sheet, 'Armor', actor.armor + Math.floor(nextLevel / 10) - Math.floor(actor.level / 10));
    sheet = field(sheet, 'AC', actor.ac + Math.floor(nextLevel / 10) - Math.floor(actor.level / 10));
    if (rulesClass !== 'Fighter' && !isManaged(actor.name))
      sheet = field(sheet, 'Magic', actor.magic + 2 * (nextLevel - actor.level));
    text = text.replace(actor.rawSheet, () => sheet);
    advancements.push({ name: actor.name, type: actor.type, from: actor.level, level: nextLevel, hpGain });
  }
  return { text, advancements };
}
function syncRoster(rosterText, consoleText) {
  let roster;
  try { roster = JSON.parse(rosterText || '[]'); } catch { return rosterText; }
  if (!Array.isArray(roster)) return rosterText;
  const sheets = [...I.parseSheets(consoleText, 'PC'), ...I.parseSheets(consoleText, 'NPCs in Party')];
  let changed = false;
  for (const actor of roster) {
    const sheet = sheets.find(row => row.name === actor.name && row.type === actor.type);
    if (!sheet || sheet.level <= Number(actor.level ?? actor.Level ?? 0)) continue;
    Object.assign(actor, { level: sheet.level, xp: sheet.xp, hp: sheet.hp, maxHp: sheet.maxHp, maxHP: sheet.maxHp,
      attack: sheet.attack, damage: sheet.damage, armor: sheet.armor, magic: sheet.magic, ac: sheet.ac });
    changed = true;
  }
  return changed ? JSON.stringify(roster) : rosterText;
}
function syncBrowser(browser, consoleText) {
  const sheets = [...I.parseSheets(consoleText, 'PC'), ...I.parseSheets(consoleText, 'NPCs in Party')];
  const fields = { level: 'Level', xp: 'XP', hp: 'HP', maxHp: 'MaxHP', attack: 'Attack', damage: 'Damage', armor: 'Armor', magic: 'Magic', ac: 'AC' };
  const data = { ...browser.data };
  for (const list of ['characters', 'npcs']) if (Array.isArray(data[list])) data[list] = data[list].map(character => {
    const sheet = sheets.find(row => row.name === (character.Name || character.name));
    if (!sheet || sheet.level <= Number(character.Level ?? character.level ?? 0)) return character;
    const next = { ...character };
    for (const [source, target] of Object.entries(fields)) next[target] = sheet[source];
    return next;
  });
  return { ...browser, data };
}
module.exports = { advance, levelFor, syncRoster, syncBrowser };
