'use strict';
const { unit } = require('./encounterPolicy');
const Ecology = require('./settingEcology'), Catalog = require('../assets/monsterRaces');
const Contracts = require('./generationContracts');
const Pantheon = require('../assets/pantheonCharacters');
const UNRESTRICTED = .65, INFORMED = .35;

function foundation(roomName, {resident=false}={}) {
  return `CHILDREN OF THE GRAVE: ORIGINAL CREATURE AUTHORING FOUNDATION.
Generate a fantasy race and class for an intelligent or unintelligent animal, monster, spirit or other NPC in ${roomName} from ${resident?'the inhabited underworld plane Tartarus, home to souls, monsters, dragons, spirits, angels, demons, magical entities and native peoples. Their everyday lives and cultures are individual; authorship is about the inhabitants rather than describing the landscape.':'the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons.'}
Author race and custom class in JSON. CotG lore governs; references are inspiration, never a replacement setting or closed roster. Invent individual names and lives. Import no SRD mechanics. Saved planar identities and engine constraints remain authoritative.`;
}

const raceClassPrompt = roomName => `Generate a fantasy race and class for an intelligent or unintelligent animal, monster, spirit or other NPC in ${roomName} from the underworld plane, Tartarus, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons. Put the two titles in the separate race and class fields.`;
const namePrompt = (randomSex, generatedRace, generatedClass) => `Generate only a name for a ${randomSex} monster of the race ${generatedRace} and class ${generatedClass}. Separate name parts and words in an epithet with spaces, never hyphens, underscores or CamelCase. No label, explanation or punctuation.`;

async function authorFields($, { prompt, notes = [], ...request }) {
  const work = async agent => {
    agent.model = 'gpt-4.1-mini';
    agent.temperature = 0.95;
    for (const note of notes) await agent.user(note);
    await agent.user(prompt);
    const result = await Contracts.request(agent, { ...request, outputTokenLimit: 96, stopAfterJSON: true });
    if (!result.value) throw result.error;
    return result.value;
  };
  return typeof $?.run === 'function' ? $.run(work, null, { shouldSaveToLog: false }) : work($);
}

async function identity($, { roomName, geoKey, slot, sex, previous, reservedNames }) {
  const context = { geoKey, slot: slot.slot };
  const notes = [];
  if (slot.cotgAuthorship?.reference) notes.push('Optional in-world inspiration for this character: ' + JSON.stringify(slot.cotgAuthorship.reference));
  if (previous.length) notes.push('Already authored for this room: ' + JSON.stringify(previous.slice(-5).map(({ race, className }) => ({ race, class: className }))) +
    '. Invent a different individual. Use a different creature kind or way of life where it fits.');
  const { race, className } = await authorFields($, {
    component: 'inhabitant-race-class', context, tier: 'heavy', prompt: raceClassPrompt(roomName), notes,
    parameters: {
      race: Contracts.nonblankText(undefined, 'An original fantasy creature kind. Use only its title.'),
      class: Contracts.nonblankText(undefined, 'An original fantasy vocation or class. Use only its title.')
    },
    validate(value) {
      const race = typeof value?.race === 'string' ? value.race.trim() : '';
      const className = typeof value?.class === 'string' ? value.class.trim() : '';
      if (!race || !className || /[\[\]{}<>`":\r\n]/.test(race + className))
        throw Error('Give one plain title in race and one in class, without labels or line breaks.');
      return { race, className };
    }
  });
  const name = slot.regionalIdentity?.name || await authorFields($, {
    component: 'inhabitant-name', context, tier: 'fast', prompt: namePrompt(sex, race, className),
    parameters: { name: require('./localGrammar').attach(Contracts.nonblankText(undefined, 'The personal name alone: one to three short words separated by spaces. Do not repeat words or include instructions.'), { kind: 'name' }) },
    validate(value) {
      // Preserve the authored words when the model joins an epithet with punctuation.
      const name = typeof value?.name === 'string'
        ? value.name.trim().replace(/[-_\u2010-\u2015\u2212]+/g, ' ').replace(/ +/g, ' ')
        : '';
      if (name.length > 70 || !/^[\p{L}\p{M}\p{N}]+(?: [\p{L}\p{M}\p{N}]+)*$/u.test(name) || /\p{Ll}\p{Lu}/u.test(name) ||
          /^(?:none|null|undefined|unknown|unnamed|constructor|prototype)$/i.test(name))
        throw Error('Return only the personal name, with spaces between words.');
      if (Pantheon.name(name) || reservedNames.has(name.toLowerCase())) throw Error(`The name "${name}" is reserved or already present here. Invent another name.`);
      return name;
    }
  });
  reservedNames.add(name.toLowerCase());
  return { name, race, className, sex };
}

function select({ seed, group, table, mix, roll = unit(seed + ':authorship') }) {
  if (!Number.isFinite(roll) || roll < 0 || roll >= 1) throw Error('Invalid CotG authoring-source roll.');
  if (roll < UNRESTRICTED) return { version: 1, group, mode: 'unrestricted' };
  let index = 0;
  const draw = () => unit(seed + ':reference:' + index++);
  const selected = table?.canonical ? Ecology.choose(table, mix, draw) :
    { ...Catalog[Math.floor(draw() * Catalog.length)], source: 'original-cotg' };
  return { version: 1, group, mode: 'informed', reference: {
    name: selected.name, description: selected.description, source: selected.source
  } };
}

function apply(slots, { seed, table, mix, starting, questSeed, room = {} }) {
  const groups = new Map();
  for (const slot of slots) {
    const protectedSlot = starting || slot.serviceRole || slot.encounterId === 'quest-contact' || questSeed && slot.slot === 0 ||
      room.bossGate || room.regionalSite?.actors?.length || room.builder?.mode === 'hand' || room.campaignSetting?.planarRealm;
    if (protectedSlot) { slot.cotgAuthorship = { version: 1, group: 'protected:' + slot.slot, mode: 'protected' }; continue; }
    const group = slot.cohort || slot.encounterId || 'resident:' + slot.slot;
    if (!groups.has(group)) groups.set(group, select({ seed: seed + ':' + group, group, table, mix }));
    slot.cotgAuthorship = groups.get(group);
  }
}

function guidance(slots) {
  const plans = [...new Map(slots.filter(slot => slot.cotgAuthorship).map(slot =>
    [slot.cotgAuthorship.group, slot.cotgAuthorship])).values()];
  return `COTG SECONDARY INFLUENCE: 65% unrestricted CotG / 35% ecology-or-SRD-informed, once per group. Plans (read-only): ${JSON.stringify(plans)}.
Unrestricted: invent races/classes from CotG, without a lineage or catalog restriction. Informed: use or adapt the reference within CotG; author individual identities. References grant no powers or allegiance changes. Protected roles/identities stay fixed. Never replace an authored or visible creature.`;
}

function record(population, descriptors) {
  for (const group of population.groups) {
    const plans = [...new Map(descriptors.filter(row => group.members.includes(row.name) && row.cotgAuthorship)
      .map(row => [row.cotgAuthorship.group, row.cotgAuthorship])).values()];
    if (plans.length) group.cotgAuthorship = plans;
  }
  population.cotgAuthorship = { version: 1, unrestricted: UNRESTRICTED, informed: INFORMED,
    groups: population.groups.filter(group => group.cotgAuthorship).map(group => ({ id: group.id, plans: group.cotgAuthorship })) };
}

module.exports = { UNRESTRICTED, INFORMED, foundation, identity, select, apply, guidance, record };
