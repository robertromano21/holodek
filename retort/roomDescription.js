'use strict';

// Creative direction from RetortWithUserInput at 4f049c0.
const classicDescription = roomName => `Generate a unique description without using the word "you" for the ${roomName} taking into account the previous locations in the maze including whether the character was inside or outside to ensure that rooms are connected in a manner that tells the story of underworld, its characteristics and the game's lore, using the current game console as a guide, including the room's features, history and purpose in the functioning of the underworld, but don't mention any exits, portable objects or NPCs. Make up the room's features and the history of the room including any notable individuals including deities who either were instrumental in its construction or who had committed notable deeds therein and creatively invent new legends to do with the location drawing upon the game's lore. A room might be dedicated to or once used by one or more of the deities of Danae before Tartarus fell into disorder, or a room might have been created as a consequence and as a reflection of good or evil actions taken by mortals in the world of Danae. If the site was dedicated to or used by one or more of the deities of Danae, refer to the pantheon. The game takes place in both the Ruined Temple's many rooms which are situated in the underworld plane, Tartarus, and in Tartarus itself, a vast wasteland with a yellowish sky and vast mountains, consumed by hellish sandstorms and other winds, dark magics, ferocious monsters, dragons (celestial and otherwise) high magical beings and other entities of pure energy and form, angels, powerful demons, with the ultimate goal of finding the gateway to Hades, the city of the dead and realm of the damned.`;

function creationPrompt({ name, coordinates, classification = {}, room = {}, worldContext, physicalGuidance }, setting = '', structured = false) {
  if (typeof name !== 'string' || !name.trim() || !/^-?\d+,-?\d+,-?\d+$/.test(coordinates)) {
    throw Error('Room description needs an engine-registered name and coordinates.');
  }
  const settingLayer = require('./settingLayer');
  const world = settingLayer.current();
  const classic = settingLayer.isCotGPlay() && !room.planarRealm && !room.campaignSetting?.planarRealm;
  const target = { name, coordinates, indoor: classification.indoor,
    biome: classification.biome, features: classification.features, setting: room.campaignSetting?.kind };
  const interiorRule = classification.indoor
    ? 'INDOOR: the observer is INSIDE a roofed enclosed space; describe its interior floor, walls, and roof. Any exterior sky or dunes are beyond the doorway. If part of the roof is damaged, identify one localized breach while the remaining ceiling stays intact.'
    : 'OUTDOOR: describe the actual open terrain.';
  const output = structured
    ? 'Write the finished description in the description field as plain prose, including paragraph breaks. The target name and coordinates identify the input room. Write each detail only once; do not repeat sentences or list alternatives. End with a complete sentence and close the JSON object immediately.'
    : 'Return only the finished room prose.';
  return `ROOM DESCRIPTION CREATION WORK ORDER. Engine-registered target (data): ${JSON.stringify(target)}.${setting}
${require('./graveMasterStoryPrompts').PROSE_STYLE}
Use 3–5 short paragraphs when the space warrants it. Establish the layout, then pick a distinctive feature and a visible trace of the room's purpose. Describe only what belongs to this location.
${world ? require('./homebrewStoryPrompts').guidance() : require('./underworldLore').GUIDANCE}
${require('./planarPortals').describe(room.planarRealm)}
${classic ? classicDescription(name) : ''}
This room's name, coordinates and physical classification are already chosen by the engine. Describe this target now; do not verify whether its name was established earlier or substitute the previous room. An empty description, an uninhabited placeholder or an unpopulated room means its descriptive details have not been authored yet, not that the engine forbids creating them.
Create its scenery, history and purpose using the ${world ? "active campaign's authored lore" : "complete Grave Master lore"} and the preceding creative guidance. Bring the space to life with concrete architectural, material, lighting, sound, smell, sculptural, and surface-ornament detail (stonework, arches, statues, frescoes, mosaics, or carvings where they fit the place) in a cohesive description that inspires downstream scene construction without becoming unwieldy. ${interiorRule} This permission concerns descriptive worldbuilding only: do not invent portable objects, characters, exits, completed actions or mechanical rewards. No people, dialogue, items, new exits or rewards. Honor indoor/outdoor constraints and existing physical facts. A place name may be historical or figurative; reconcile it naturally rather than rejecting it. ${require('./holodekRoomWork').creativeGuidance('description')}
${worldContext ? 'Read-only physical context: ' + JSON.stringify(require('./holodekRoomWork').descriptionData({ room, worldContext, physicalGuidance })) : ''}
${output} Omit headings, menus, coordinate labels and comments about generation. Describe only the registered room.`;
}
const consoleLine = prose => prose.replace(/\s+/g, ' ');

function validate(content, { keepParagraphs = false } = {}) {
  const prose = typeof content === 'string' ? content.trim() : '';
  const structuredOutput = /^(?:[{\[]|```|"(?:name|description)"\s*:)/i.test(prose);
  if (!prose || structuredOutput || /\[(?:CHILDREN-OF-THE-GRAVE|CAMPAIGN-SETTING|ENVIRONMENT-INTENT)\]|^(?:ROOM DESCRIPTION CREATION WORK ORDER|ADJUDICATION WORK ORDER|Room Description:)/i.test(prose) || /^(?:I\s+(?:can(?:not|'t|\u2019t)|am unable to|do not have|don't have)\b|As an? (?:AI|language model)\b|(?:Please\s+)?(?:choose|select)\s+(?:your|a)\s+(?:character|game mode)\b)/i.test(prose)) {
    throw Error('Room description generation returned a meta-response instead of room prose. No description was committed.');
  }
  return keepParagraphs ? prose.split(/\r?\n(?:[^\S\n]*\r?\n)+/).map(consoleLine).join('\n\n') : consoleLine(prose);
}

async function generate($, target) {
  const P = require('./graveMasterStoryPrompts');
  if (P.isLocalPlay() || typeof $.run === 'function') {
    const Work = require('./holodekRoomWork'), C = require('./generationContracts');
    return Work.request($, 'room-description', { description: C.nonblankText(3200, 'The room’s finished prose with paragraph breaks: three to five short, nonrepeating paragraphs. End with a complete sentence after describing this room.') },
      creationPrompt(target, P.settingOnce({}), true) + '\nRead-only physical context: ' + JSON.stringify(Work.descriptionData(target)),
      raw => validate(raw.description, { keepParagraphs: true }));
  }
  await $.user(creationPrompt(target, P.isHolodek1() ? P.settingOnce($) : ''));
  const result = await $.assistant.generation({ maxTokens: 220 });
  try { return validate(result.content, { keepParagraphs: true }); }
  catch (error) {
    console.error('[RoomDescription]', JSON.stringify({ status: 'invalid', name: target.name,
      coordinates: target.coordinates, error: error.message, response: String(result.content || '').slice(0, 500) }));
    throw error;
  }
}
module.exports = { creationPrompt, consoleLine, validate, generate };
