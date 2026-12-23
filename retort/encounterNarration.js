'use strict';
const I = require('../assets/dungeonInhabitants');
const Prompts = require('./graveMasterStoryPrompts');
const Protocol = require('./graveMasterProtocol');
const Memory = require('./dialogueMemory');
const Campaign = require('./campaignMemory');
const { describeCharacters } = require('./characterDialogue');

function replayHistory($, history) {
  let role = 'user', content = '';
  const flush = () => { if (content.trim()) $[role](content.trim()); content = ''; };
  for (const line of String(history || '').split(/\r?\n/)) {
    const match = line.match(/^\$\.(user|assistant) `([^\s].*)/);
    if (match) { flush(); role = match[1]; content = match[2].replace(/`$/, ''); }
    else content += '\n' + line;
  }
  flush();
}

async function narrateEncounter({ state, service, visit, isCurrent = () => true, runtime = Protocol.runtimeFor(state) }) {
  if (!visit.encounters?.length) return visit;
  const population = visit.population, geoKey = population.geoKey, runId = state.getDungeonRunId();
  const before = state.getUpdatedGameConsole(), coords = state.getLastCoords();
  const dungeon = state.getRoomDungeonForSimulation(coords);
  const roster = JSON.parse(state.getCombatCharactersString() || '[]');
  const names = I.perceive(dungeon, roster, population).conversational.filter(a => I.hasEncountered(a, population)).map(a => a.name);
  const targets = visit.encounters.flatMap(group => group.names).filter(name => names.includes(name));
  if (!targets.length) return visit;
  const characters = describeCharacters(roster.filter(a => names.includes(a.name)), population);
  const history = state.getPersonalNarrative?.() || '';
  const records = Campaign.exportRecords(state).filter(row => row.kind !== 'biography').slice(Prompts.isHolodek1() ? -6 : -24);
  const sequence = state.getCampaignMemory?.()?.sequence;
  const Favors = require('./residentFavors');
  const socialInteractions = Favors.dialogueOptions(state, targets,{userInput:'Approach '+targets.join(', ')}).map(option => ({ ...option,
    actions: option.actions.filter(action => ['none','offer-favor','discuss-favor'].includes(action)) })), socialActions = [];
  console.info('[EncounterNarration]', JSON.stringify({ status: 'requested', runId, geoKey, targets, historyChars: history.length, records: records.length }));
  const parsed = await runtime.run(runtime.retort(async $ => {
    $.model = 'gpt-4.1-mini'; $.temperature = .75;
    const recentStory=records.filter(row=>row.roomKey===geoKey&&row.kind==='room-history').slice(-2).map(row=>String(row.text||'').slice(0,320));
    const result = await require('./holodekNarration').generate($, { consoleText: I.perceivedConsole(before, names),
      userInput: 'Approach ' + targets.join(', '), characters, audibleNames: names, requiredSpeakers: targets.slice(0, 4),
      encounter: true, encounterContext:{groups:visit.encounters.map(group=>(group.present||group.names).filter(name=>names.includes(name))),
        storyContinuity:recentStory.length?recentStory:history?[history.slice(-600)]:[]}, quest: state.getCurrentQuest?.(), task: state.getActiveTask?.(),
      localFavors: Favors.context(state, targets), socialInteractions,
      // Generate proposals only. Never commit a favor until the encounter passes its stale-result checks.
      onSocialAction: (event, option) => { socialActions.push({ event, option }); },
      memory: records.filter(row => targets.includes(row.speaker)).slice(-4),
      recollections: Memory.memoryContext(state, names, population, 2400),
      personalMemories: Campaign.dialogueContext(state, characters, 'Approach ' + targets.join(', '), 3000), journey: population.journey });
    const extracted = I.extractDialogue(result.content, names, { audibleNames: names });
    if (!extracted.content?.trim() || !extracted.dialogue.some(row => targets.includes(row.speaker)))
      throw Error('First encounter returned no narrative or no speech from the approached residents.');
    return extracted;
  }));
  const current = state.getLastCoords();
  if (!isCurrent() || state.getGamePaused() || runId !== state.getDungeonRunId() ||
      geoKey !== `${current.x},${current.y},${current.z}` || before !== state.getUpdatedGameConsole() ||
      sequence !== state.getCampaignMemory?.()?.sequence || state.getRoomPopulation(geoKey) !== population)
    return { ...visit, dialogue: [], encounters: [], stale: true };
  const currentRoster = JSON.parse(state.getCombatCharactersString() || '[]');
  const allowed = new Set(I.perceive(dungeon, currentRoster, population).conversational
    .filter(a => I.hasEncountered(a, population)).map(a => a.name));
  if (parsed.dialogue.some(row => !allowed.has(row.speaker))) return { ...visit, dialogue: [], stale: true };
  for (const { event, option } of socialActions) {
    if (!parsed.dialogue.some(row => row.speaker === event.speaker && row.line === event.line)) continue;
    // An approach is not a player invitation or agreement to undertake work.
    if (!['offer-favor', 'discuss-favor'].includes(event.socialAction) || event.playerInvited) continue;
    const outcome = Favors.applyDialogue(state, service, event, option);
    if (outcome?.content) parsed.content += '\n\n' + outcome.content;
  }
  I.applyReplies(population, parsed.replies, currentRoster, { exchanges: parsed.exchanges });
  I.noteSpoken(population, parsed.dialogue, true);
  Memory.rememberDialogue(state, population, parsed.dialogue, 'encounter');
  Campaign.rememberDialogue(state, population, parsed.dialogue, 'encounter-dialogue');
  Campaign.rememberRoomHistory(state, '', parsed.content, before);
  service.save(population);
  const recruitmentRequests=Favors.presentation(state);
  console.info('[EncounterNarration]', JSON.stringify({ status: 'delivered', runId, geoKey, speakers: parsed.dialogue.map(row => row.speaker), storyChars: parsed.content.length }));
  return { ...visit, recruitmentRequests, dialogue: parsed.dialogue, story: { content: parsed.content, dialogue: parsed.dialogue,recruitmentRequests,
    geoKey, runId, eventId: require('node:crypto').randomUUID(), population, consoleText: state.getUpdatedGameConsole() } };
}
module.exports = { narrateEncounter, replayHistory };
