'use strict';

const GUIDANCE = `[CHILDREN-OF-THE-GRAVE]
Every region and depth along the Tartarus-to-Hades journey belongs to the inhabited underworld of Children of the Grave, not an interchangeable living-world medieval kingdom. Tartarus has ash wastes, a yellow sky, vast mountains and infernal weather; underground places retain real rock ceilings, never a painted surface sky. Hades is the occupied City of the Dead under Arithus. Mortacia, the White Lady/Bonedrake, seeks her lost Sepulchra and throne; Suzerain is the recurring Knight of Atinus. Dantuea's corruption of death and the undead, and the Outsiders and Raakshasa, belong to the established lore. EXCEPTION: an engine-authored PLANAR-REALM beyond Tartarus has its own saved ecology, colors, native beings, factions and optional local gods; do not impose Tartarus scenery or war knowledge on those worlds. Local gods never replace the canonical pantheon or automatically spawn as actors.
Let occupation and siege pressure affect ordinary existence: shelter, displaced souls, contested burial customs, shortages, levies, divided loyalties and resistance. These are possibilities to choose and vary, NOT a mandatory incident or fixed sequence. Quiet work, humor, kindness and strange commerce still exist. Do not claim a new attack, death, quest outcome or change of control without engine evidence.
Choose inhabitants individually from shades and other souls of the dead, spirits, undead, demons, angels, dragons, stranger native beings AND humanoid residents such as humans, elves and compact races. Mix them as the place warrants; neither all generic humanoids nor an obligatory monster checklist. Frightened shades, pushy demon watch guards, spectral artisans and humanoid refugees are examples, not a cast to repeat. Appearance does not determine allegiance: a demon can be neutral, a humanoid hostile, a spirit kind or cruel. The LLM chooses identities, occupations, temperaments, local relationships and appropriate sites; the engine validates mechanics and safe placement.
Reinforce a relevant piece of existing lore through architecture, customs, personal stakes or a witnessed recollection rather than repeating a lore lecture in every response. Distinguish rumors, beliefs and verified events. Do not grant every resident knowledge of Mortacia's private history or the party's remote deeds. New gods are permitted only in an engine-authored PLANAR-REALM cosmology; never duplicate canonical divine visitors, relocate bound actors, promise unsupported mechanics or advance quests in prose. Arithus himself remains exclusive to the final throne encounter. Current state, locks, inventory and quest bindings outrank all atmosphere and recalled history.
[/CHILDREN-OF-THE-GRAVE]`;

const BUILDINGS = [
  ['shade_refuge', true, 'palace', 'domus', 'Inside a shade refuge, roofed sleeping alcoves and a common hearth shelter displaced souls around a protected hall.', 'Name a refuge or shelter for the dead.'],
  ['soul_registry', true, 'palace', 'warehouse', 'Inside a soul registry, a roofed records hall, petition benches and memorial archive serve the dead and their disputed identities.', 'Name a soul registry or memorial archive.'],
  ['watch_house', true, 'fortress', 'gatehouse', 'Inside a working watch house, a roofed guardroom, inspection desk, stores and holding alcoves serve the local watch.', 'Name a watch house, not an automatic battle or prison quest.'],
  ['cinder_forge', true, 'fortress', 'warehouse', 'Inside a cinder forge, a stone-roofed workshop has a furnace bay, smithing benches and ventilated service passages.', 'Name a forge or repair workshop serving an underworld community.']
];

// Setting layer: GUIDANCE resolves at call time, so an active homebrew bible replaces this block everywhere it is used.
// Established identities of this world's selectable player characters.
const PLAYER_LORE = {
  mortacia: {
    title: 'Goddess of death, the White Lady, the Bonedrake',
    domain: 'Tartarus',
    history: 'Mortacia is the goddess of death. Her throne in Hades was usurped, and she seeks the Sepulchra to reclaim her rule and restore the proper order of death.',
    currentPremise: 'Mortacia has returned from a self-imposed exile to Tartarus after losing her power. The undead are rising due to Dantuea, and Hades has fallen to Arithus.',
    publicReputation: 'In Tartarus, Mortacia is known by name and reputation as the goddess of death and the power of Tartarus.'
  },
  suzerain: {
    title: 'Knight of Atinus',
    history: 'Suzerain is a Knight of Atinus and the recurring hero of Children of the Grave. He has faced death and returned before.'
  }
};
module.exports = { BUILDINGS, DEFAULT_GUIDANCE: GUIDANCE, PLAYER_LORE };
// holodek-1 only: a compact CotG setting line (fresh check on every read); homebrew bibles and other models are unchanged.
function shortGuidance() { try { const P = require('./graveMasterStoryPrompts'); return P.isHolodek1() && P.cotgPlay(); } catch { return false; } }
Object.defineProperty(module.exports, 'GUIDANCE', { enumerable: true, get: () => shortGuidance() ? require('./graveMasterStoryPrompts').SHORT_SETTING : require('./settingLayer').guidance(GUIDANCE) });
