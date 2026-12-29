'use strict';
const C = require('./generationContracts'), Names = require('./generatedNames'), Repair = require('./generationRepair');
const VERSION = 1, SOURCE = 'authored-room-object-v1';
const TYPES = ['weapon', 'armor', 'shield', 'other'];
const MODIFIERS = Object.freeze({ attack_modifier: [0, 3, 4, 5], damage_modifier: [0, 4, 5, 6], ac: [0, 1, 2], magic: [0, 1, 2, 3] });
const parameters = () => Object.fromEntries(Object.entries(MODIFIERS).map(([key, values]) => [key, { type: Number, enum: values }]));
const itemName = 'A short lowercase item noun phrase with spaces between words.';
// RetortWithUserInput at 4f049c0, with the current schemas and modifier enums.
const classicItemPrompt = (roomName, roomDescription, typePlan) => `Generate a name for each assigned type as a portable object suitable for a fantasy, roleplaying adventure for the ${roomName}, with the object all lower case on a single line with no punctuation, dashes, bullets, numbering or capitalization whatsoever, just the object as a noun. Object Types: ${JSON.stringify(typePlan)} Room Description: ${JSON.stringify(String(roomDescription || ''))} The underworld plane, Tartarus, is a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.`;
const classicModifierPrompt = ({ name, type }) => `Provide the modifiers for "${name}" which is a ${type}.`;
const classicModifierGuide = 'Provide the modifiers for each named object and its assigned type using the exact values in the schema. A serviceable weapon should have attack and damage modifiers suited to its construction. Use zero where the named item provides no benefit.';
function selectTypes(count,{types=TYPES,healingOnly=false,random=Math.random}={}){
  if(!Number.isInteger(count)||count<1||count>8)throw Error('Item authoring count must be 1-8.');
  if(!types.length||types.some(type=>!TYPES.includes(type))||new Set(types).size!==types.length)throw Error('Unsupported portable item type.');
  if(healingOnly){if(!types.includes('other'))throw Error('Healing supplies require the other item type.');return Array(count).fill('other');}
  return Array.from({length:count},()=>{
    const roll=random();if(!Number.isFinite(roll)||roll<0||roll>=1)throw Error('Invalid item type roll.');
    return types[Math.floor(roll*types.length)];
  });
}
function validateModifiers(value) {
  const result = {};
  for (const [key, values] of Object.entries(MODIFIERS)) {
    if (!values.includes(value?.[key])) throw Error(key + ': choose an exact value from ' + values.join(', ') + '.');
    result[key] = value[key];
  }
  return result;
}
function facts(world) {
  return world ? require('./homebrewStoryPrompts').constructionFacts(world) : require('./graveMasterStoryPrompts').settingOnce({});
}
// The category is already rolled by the engine. A slot-specific local contract
// gives small models one physical object to describe per field and makes a
// healing effect a single legal HP choice, independent of equipment modifiers.
function localSlots(typePlan, { healingOnly, allowHealing }) {
  const slots = typePlan.map((type, index) => ({ key: `item_${index}_${type}`, type }));
  const fields = Object.fromEntries(slots.map(({ key, type }) => [key, C.object({
    name: C.text(undefined, itemName),
    description: C.nonblankText(undefined, 'One concise physical description of this item.'),
    ...(healingOnly ? { healing_hp: { type: Number, enum: [3, 4, 5, 6, 7, 8, 9, 10] } } : {
      ...parameters(), ...(type === 'other' && allowHealing ? { healing_hp: { type: Number, enum: [0, 3, 4, 5, 6, 7, 8, 9, 10],
        description: '0 for an ordinary accessory; 3–10 for a healing supply.' } } : {})
    })
  })]));
  const assemble = raw => ({ items: slots.map(({ key, type }) => {
    const item = raw?.[key];
    if (!item || typeof item !== 'object') return null;
    const { healing_hp: hp, ...rest } = item;
    if (hp !== undefined && (!Number.isInteger(hp) || hp !== 0 && (hp < 3 || hp > 10) || type !== 'other' || !allowHealing))
      throw Repair.invalid([{ path: `$.${key}.healing_hp`, message: 'Choose an exact permitted healing HP value.' }]);
    const healing = healingOnly || hp > 0;
    if (healing && !(hp >= 3 && hp <= 10)) throw Repair.invalid([{ path: `$.${key}.healing_hp`, message: 'Choose 3–10 HP.' }]);
    return { ...rest, type, consumable_kind: healing ? 'healing' : 'none',
      ...(healing ? { attack_modifier: 0, damage_modifier: 0, ac: 0, magic: hp } : {}) };
  }) });
  function mapIssues(error) {
    if (!error.issues) throw error;
    throw Repair.invalid(error.issues.map(issue => ({ ...issue, path: issue.path.replace(/^\$\.items\[(\d+)\]/, (_, i) => '$.' + slots[Number(i)].key) })));
  }
  return { fields, assemble, mapIssues };
}
function validate(raw, { count, database = {}, excluded = [], healingOnly = false, allowHealing = true, types = TYPES, typePlan, distinctNames = false }) {
  if (!Array.isArray(raw?.items) || raw.items.length !== count) throw Error('items: author exactly ' + count + ' complete portable items.');
  const issues = [];
  const validated = raw.items.map((item, index) => {
    const base = '$.items[' + index + ']';
    const itemIssues = [];
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).some(key => !['name', 'type', 'description', 'consumable_kind', ...Object.keys(MODIFIERS)].includes(key))) {
      issues.push({ path: base, message: 'Use only the existing item modifier fields; no weapon dice, range, prices or invented mechanics.' });
      return null;
    }
    let name = null;
    if (require('./bossGate').isReservedBossKeyName(database, item?.name)) {
      itemIssues.push({ path: base + '.name', message: 'Ordinary items cannot mint a reserved quest key.' });
    } else {
      try { name = require('./holodekObjectName').validate(item); }
      catch (err) { itemIssues.push({ path: base + '.name', message: err.message }); }
    }
    if (!types.includes(item.type)) itemIssues.push({ path: base + '.type', message: 'type: choose ' + types.join(', ') + '.' });
    else if (typePlan && item.type !== typePlan[index]) itemIssues.push({ path: base + '.type', message: 'items[' + index + '].type: preserve the engine-selected ' + typePlan[index] + ' type.' });
    if (typeof item.description !== 'string' || !item.description.trim() ||
      /\b\d+d\d+\b|\b(?:attack|damage|armor|magic|tech|luck)\s*[:+]\s*\d+/i.test(item.description))
      itemIssues.push({ path: base + '.description', message: 'description: author concise physical fiction, not dice, stat bonuses or an invented effect.' });
    const healing = item.consumable_kind === 'healing';
    if (healing && !allowHealing) itemIssues.push({ path: base + '.consumable_kind', message: 'Equipped items must be reusable equipment, not healing consumables.' });
    else if (!['none', 'healing'].includes(item.consumable_kind) || healingOnly && !healing) itemIssues.push({ path: base + '.consumable_kind', message: 'consumable_kind: choose none or the supported healing effect.' });
    let mods = null;
    if (healing) {
      const badHealing = item.type !== 'other' || !Number.isInteger(item.magic) || item.magic < 3 || item.magic > 10 ||
        ['attack_modifier', 'damage_modifier', 'ac'].some(key => item[key] !== 0);
      if (badHealing) {
        if (itemIssues.length) {
          issues.push({ path: base, message: 'Healing supplies must be other, restore 3-10 HP using magic, and have zero equipment modifiers.' });
          return null;
        }
        itemIssues.push({ path: base, message: 'Healing supplies must be other, restore 3-10 HP using magic, and have zero equipment modifiers.' });
      } else {
        mods = { attack_modifier: 0, damage_modifier: 0, ac: 0, magic: item.magic };
      }
    } else if (['none', 'healing'].includes(item.consumable_kind) && !(healingOnly && !healing)) {
      const result = {};
      for (const [key, values] of Object.entries(MODIFIERS)) {
        if (!values.includes(item?.[key])) itemIssues.push({ path: base + '.' + key, message: key + ': choose an exact value from ' + values.join(', ') + '.' });
        else result[key] = item[key];
      }
      mods = result;
    }
    if (itemIssues.length) {
      issues.push(...itemIssues);
      return null;
    }
    return { name, type: item.type, ...mods, description: item.description.trim(), item_source: SOURCE,
      ...(healing ? { consumable_kind: 'healing' } : {}) };
  });
  // Callers that require distinct names (secret chamber rewards, re-checked by secretRoomLoot after
  // authoring, outside any retry loop) reject duplicates here so only the duplicate name is repaired.
  const taken = new Set((excluded || []).map(n => String(n ?? '').trim().toLowerCase()).filter(Boolean));
  if (distinctNames) validated.forEach((item, index) => {
    if (!item || typeof item.name !== 'string') return;
    const key = item.name.trim().toLowerCase();
    if (taken.has(key)) issues.push({ path: '$.items[' + index + '].name', message: 'Item name "' + item.name + '" is already used. Author a different lowercase name for this ' + item.type + ', distinct from every other item in this batch and from existing objects.' });
    else taken.add(key);
  });
  if (issues.length) throw Repair.invalid(issues);
  return validated;
}
async function generate($, { count = 4, roomName, roomDescription, database = {}, excluded = [], purpose = 'room objects',
  operator, healingOnly = false, allowHealing = true, distinctNames = false, types = TYPES, typePlan: suppliedPlan, room,
  equipmentContext, world = require('./settingLayer').current(), random = Math.random, budget } = {}) {
  // Preserve the original independent 25% category roll; retries must reuse the same slots.
  const typePlan=suppliedPlan ? [...suppliedPlan] : selectTypes(count,{types,healingOnly,random});
  if(!Number.isInteger(count)||count<1||count>8||typePlan.length!==count||typePlan.some(type=>!TYPES.includes(type)||!types.includes(type)))
    throw Error('Invalid engine-selected item type plan.');
  const work = async agent => {
    agent.model = $.model || 'gpt-4.1-mini'; agent.temperature = 1;
    const local = !!require('./gameModels').profile(agent.model).local;
    const slotContract = local ? localSlots(typePlan, { healingOnly, allowHealing }) : null;
    if (slotContract) await agent.user(`Author ${count} portable ${purpose}. The fixed category is in each slot field name. Write a lowercase concrete item noun and one physical sentence suited to this setting. Choose legal modifiers from the schema. Never assign a healing effect to a weapon, armor or shield. An other slot with healing_hp chooses 0 for an ordinary item or 3–10 for a healing supply; the engine applies the healing mechanics. ${healingOnly ? 'Every slot is a healing supply.' : ''} ${distinctNames ? 'All item names must be distinct and must avoid the excluded names.' : ''} World facts (data): ${facts(world)}. Location and purpose (data): ${JSON.stringify({ roomName, roomDescription, operator, purpose, excluded: excluded.slice(-40) })}.`);
    else await agent.user(`Author ${count} ordinary portable ${purpose} using the SAME rules as room objects. All names and physical descriptions are yours to write from the campaign and actual location. Never select a prefab stock list or import another world's names or technology. Respect the supplied genre blend, era, materials, livelihoods and special-ability rules; nonmagical settings need plausible equipment, not fantasy reskins. No new quest, currency, stats, weapon damage dice, ranges or prices. The engine owns these mechanics. Names are lowercase item nouns. Descriptions are authored physical fiction, with no promised bonuses or unsupported effects. Ordinary equipment uses EXACT modifier enums ${JSON.stringify(MODIFIERS)}. The only consumable effect allowed here is healing: type other, magic 3-10 HP, all other modifiers zero; name its physical form appropriately for this world. ${healingOnly ? 'Every item is a distinct healing supply for this service.' : 'Include a varied, useful mix appropriate to the location, not identical maximum bonuses.'} ${distinctNames ? ' Every item name must be distinct: never repeat a name within this batch or reuse any excluded name listed in the location data.' : ''} World facts (data): ${facts(world)}. Location and purpose (data): ${JSON.stringify({ roomName, roomDescription, operator, purpose, excluded: excluded.slice(-40) })}.`);
    if (!slotContract) await agent.user('Optional catalog NAME/TYPE references only (not mandatory, never a source of mechanics): ' + JSON.stringify(references(world)) +
      '. You may use a suitable name or invent one. Translate every chosen item to the supplied game modifier schema, never copy SRD dice, bonuses or prices. Campaign facts override catalog suggestions.');
    await agent.user('Engine-selected item types in output order (data): '+JSON.stringify(typePlan)+
      '. Author exactly one item for each slot, preserving its type. Do not replace equipment with other objects. The engine rolled these independently; names, materials and physical descriptions remain yours to author for this setting.');
    await agent.user(require('./holodekRoomWork').creativeGuidance('item'));
    if (room && !world && !room.planarRealm && !room.campaignSetting?.planarRealm && require('./settingLayer').isCotGPlay()) {
      await agent.user(classicItemPrompt(roomName, roomDescription, typePlan));
      await agent.user(classicModifierGuide);
    }
    await agent.user('Category semantics: a weapon is an offensive implement; armor is protective body wear; a shield is a shield or buckler (or a setting-appropriate defensive counterpart); other is an accessory or supply. Name and describe the selected category, never rename a shield into a weapon or substitute clothing for a shield.');
    if(equipmentContext)await agent.user('Personal equipment assignments in output order and current party loadouts (data): '+JSON.stringify(equipmentContext)+
      '. Fit each owner\'s anatomy, race, role and actual setting: wearable or mounted implements for non-humanoid creatures, not identical human quarterstaffs. Consider the party\'s existing protection and weapons when choosing legal modifiers for a credible challenge. Do not copy their names or mint bonuses outside the schema.');
    if(!allowHealing)await agent.user(slotContract ? 'Every item is reusable equipment; no healing supplies.' : 'These items occupy equipment slots. Every consumable_kind must be none; no potions or consumable healing effects.');
    if (slotContract) await agent.user('Return the named slot fields in the schema. Each field name specifies its fixed equipment category. Write a short physical description, not a stat explanation. Only a slot with healing_hp can be a healing supply: choose 0 for a non-healing accessory or 3–10 for healing. For healing the engine sets the other modifiers to zero. Do not include type or consumable_kind in the answer.');
    const fields = healingOnly
      ? { name: C.text(40, itemName), magic: { type: Number, enum: [3, 4, 5, 6, 7, 8, 9, 10] }, description: C.nonblankText(320) }
      : { name: C.text(40, itemName), ...parameters(), magic: { type: Number, enum: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
          consumable_kind: C.choice(allowHealing ? ['none', 'healing'] : ['none']), description: C.nonblankText(320) };
    const assembleOwned = raw => {
      if (!raw || !Array.isArray(raw.items)) return raw;
      return { ...raw, items: raw.items.map((item, i) => {
        if (!item || typeof item !== 'object') return item;
        if (healingOnly) return { ...item, type: 'other', consumable_kind: 'healing', attack_modifier: 0, damage_modifier: 0, ac: 0 };
        // Qwen sometimes writes snake_case/hyphenated names and marks ordinary equipment as
        // consumable_kind healing with magic 0 (which can never be a healing supply: those restore 3-10 HP).
        const name = typeof item.name === 'string' ? item.name.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() : item.name;
        const mislabeledHealing = item.consumable_kind === 'healing' && item.magic === 0;
        const type = item.type !== undefined ? item.type : typePlan[i];
        const validHealing = allowHealing && type === 'other' && typePlan[i] === 'other' && item.consumable_kind === 'healing' &&
          Number.isInteger(item.magic) && item.magic >= 3 && item.magic <= 10;
        return { ...item, name, ...(mislabeledHealing ? { consumable_kind: 'none' } : {}), type,
          ...(validHealing ? { attack_modifier: 0, damage_modifier: 0, ac: 0 } : {}) };
      }) };
    };
    const result = await C.request(agent, { component: 'portable-items', maxTokens: 240 * count + 300,
      parameters: slotContract?.fields || { items: { type: C.list(fields), minItems: count, maxItems: count } }, ...(budget ? { budget } : {}), validate: raw => {
        const assembled = slotContract ? slotContract.assemble(raw) : raw;
        try { return validate(assembleOwned(assembled), { count, database, excluded, healingOnly, allowHealing, types, typePlan, distinctNames }); }
        catch (error) { if (slotContract) slotContract.mapIssues(error); throw error; }
      } });
    if (!result.value) throw result.error || Error('Portable item authoring failed; no stock fallback was installed.');
    return result.value;
  };
  return typeof $.run === 'function' ? $.run(work, null, { shouldSaveToLog: false }) : work($);
}
function references(world) {
  const genres = world?.genres || ['fantasy', 'dark-fantasy', 'mythic'];
  const medieval = genres.some(genre => ['fantasy', 'dark-fantasy', 'mythic'].includes(genre));
  const names = medieval ? Object.values(require('../assets/equipmentRules').catalog).map(({ name, type }) => ({ name, type })) : [];
  for (const genre of genres) for (const item of require('../assets/rangedRules').forGenre(genre))
    if (!item.rare && !item.move && !names.some(row => row.name === item.name)) names.push({ name: item.name, type: 'weapon' });
  return names;
}
async function modifiers($, item) {
  if (!item?.name || !item.type) throw Error('Item modifiers require an authored name and type.');
  const world = require('./settingLayer').current();
  const named = { name: Names.clean(item.name), type: item.type };
  const classic = require('./settingLayer').isCotGPlay() ? classicModifierPrompt(named) + ' ' : '';
  return require('./holodekRoomWork').request($, 'object-modifiers', parameters(),
    classic + `Choose attack_modifier, damage_modifier, ac and magic for this named item and its category (data): ${JSON.stringify(named)}. Return the four numeric values from their Retort enums. World facts (data): ${facts(world)}.`, validateModifiers);
}
module.exports = { VERSION, SOURCE, TYPES, MODIFIERS, parameters, selectTypes, validateModifiers, validate, generate, modifiers, references };
