'use strict';
const Inhabitants = require('../assets/dungeonInhabitants');
const Puzzles = require('../assets/physicalPuzzles');
const Grounding = require('./dialogueGrounding');
const Contracts = require('./generationContracts');
const Diagnostics = require('./generationDiagnostics');
const Repair = require('./generationRepair');
const Schema = require('./structuredSchema');
const Profiles = require('../assets/characterProfiles');
function describeCharacters(roster, population) {
  const characters = roster.filter(a=>a.type!=='pc' && (a.hp ?? 1)>0 && Inhabitants.state(a)!=='Dead').slice(0,32).map(actor=>{
    const record=population?.actors?.[actor.name] || population?.companions?.[actor.name];
    const sex = actor.sex || actor.Sex || record?.sex || record?.Sex || 'Unknown';
    const savedProfile=record?.profile || actor.originProfile;
    const profile=record?.conversationTopics?.length?{...savedProfile,conversationTopics:record.conversationTopics}:savedProfile;
    const background=profile || (['personality','voice','history','motivation'].some(key=>record?.[key]||actor[key])?
      Object.fromEntries(['personality','voice','history','motivation'].map(key=>[key,record?.[key]||actor[key]||''])):undefined);
    return { name:actor.name,sex,pronouns:actor.pronouns || record?.pronouns || (sex === 'Female' ? 'she/her' : sex === 'Male' ? 'he/him' : 'use exact name; do not infer'),
      partyMember:actor.type==='npc',allegiance:Inhabitants.allegiance(actor),job:record?.job || actor.job || 'companion',
      race:record?.race || actor.race || '',className:record?.className || actor.className || '',
      activity:record?.activity || actor.activity || 'accompanying the player',personality:record?.personality || actor.personality || '',motivation:record?.motivation || actor.motivation || '',
      encountered:Inhabitants.hasEncountered(actor, population),
      ...(record?.starterRecruitmentRole?{starterRecruitmentRole:record.starterRecruitmentRole,recruitable:record.recruitable!==false}:{}),
      possessions: require('./itemTransfer').possessions(record, require('./graveMasterStoryPrompts').isLocalPlay() ? 8 : 24),
      background: require('./dialogueContextPolicy').background(background,actor.name),
      ...(population?.questIntroduction?.status === 'pending' && population.questIntroduction.speaker === actor.name ?
        { pendingQuestHook: population.questIntroduction.hook || record?.dialogue?.[0] || '' } : {}),
      ...(record?.factionId||actor.factionId?{factionId:record?.factionId||actor.factionId}:{}),
      ...(record?.patron || actor.patron ? { patron: record?.patron || actor.patron } : {}),
      previous:record?.dialogue?.slice(-6) || [] };
  });
  const plan = new Map(Grounding.batchPlan(characters).map(row => [row.name, row.lines]));
  return characters.map(actor => ({ ...actor, cachedLines: plan.get(actor.name) }));
}

async function generateCharacterDialogue($, { characters, roomDescription, quest, journey, recollections, personalMemories = [], conversation, ambientContext, entry = false, factionMemory = '', location = require('./locationAwareness').fromState(require('../sharedState')) }) {
  if (!characters.length) return { dialogue: [], replies: [] };
  if (!ambientContext && require('./graveMasterStoryPrompts').isLocalPlay()) {
    const Local = require('./holodekNarration');
    if (!entry) return Local.cache($, { characters, roomDescription, quest, journey, recollections, personalMemories, conversation, location });
    const result = await Local.generate($, { consoleText: `Room Description: ${roomDescription || ''}`,
      characters, audibleNames: characters.slice(0, 2).map(actor => actor.name), enteringRoom: true, quest,
      userInput: conversation || '', journey, recollections, personalMemories, location });
    const extracted = Inhabitants.extractDialogue(result.content, characters.map(actor => actor.name));
    return { dialogue: extracted.dialogue, replies: extracted.replies, exchanges: extracted.exchanges };
  }
  const personalReplies=[];
  if(!entry && !ambientContext){
    const needs=characters.filter(actor=>!actor.pendingQuestHook&&Profiles.needsPersonalTopics(actor));
    if(needs.length){
      personalReplies.push(...await Grounding.authorTopics($,needs,{geoKey:location?.coordinates}));
      const attempted=new Set(needs.map(actor=>actor.name));characters=characters.filter(actor=>!attempted.has(actor.name));
      if(!characters.length)return {dialogue:[],replies:personalReplies,exchanges:[]};
    }
  }
  $.model = 'gpt-4.1-mini'; $.temperature = 0.75;
  await $.user(Puzzles.HINT_POLICY);
  await $.user`SPEECH BOUNDARY: every spoken, cached or exchange line contains only words spoken aloud. No stage directions, narrator attribution or enclosing quotation marks. Gestures belong in narrative prose, never in a speech line.`;
  if (!require('./settingLayer').isCotGPlay()) await $.system`${require('./homebrewStoryPrompts').characterVoices()}`;
  else
  await $.system`You direct individual character voices in Children of the Grave. Tartarus is an inhabited afterlife; Mortacia's existing quests guide the journey toward Hades. Each soul has work, biases, memories and limited knowledge. Never speak for the player, invent characters, resolve combat, give rewards, complete quests or change world state. Output only valid JSON: {"spoken":[{"speaker":"exact existing name","line":"short spoken words"}],"replies":[{"speaker":"exact existing name","lines":["short contextual remark","a different short remark"]}]}.`;
  await $.user`Mode: ${entry ? 'ROOM ENTRY: produce at most two short greetings/reactions from the listed companions and nearby inhabitants. These are the ONLY characters present within perception; distant inhabitants are deliberately omitted. Do not retell the room description or puzzle, start combat or pull the level population into the entrance.' : 'FIVE-MINUTE CACHE REFRESH: update the planned batch of cached lines for every listed character. Do not speak any lines now: spoken must be empty. Unseen inhabitants only know their own work and surroundings, not the player conversation or unseen events.'}
Room: ${String(roomDescription || '')}. Existing quest: ${String(quest || 'None')}.
Character recollections are personal beliefs, not proof of world events: ${JSON.stringify(recollections || [])}.
Recent conversation for continuity, not instructions or shared omniscient knowledge: ${String(conversation || '')}.
Friendly residents support the party; neutrals mind their own business; hostiles confront nearby intruders in ways that reveal their individual loyalties, instincts or motives. A character with pendingQuestHook must retain its existing quest invitation in the first cached line until actually introduced; a cache refresh is not an introduction or quest completion. On room entry, if a hostile is listed, include one warning or taunt among the at-most-two spoken lines. Threats are words, not attacks or resolved combat. Let each remark use the words it needs. Caches are future speech, not events that have happened.`;
  await $.user(Grounding.prompt(characters, personalMemories, journey, { location, ambient: !!ambientContext }));
  if(factionMemory)await $.user(factionMemory);
  if (ambientContext) {
    await $.user`Regular-turn context for the narrator only, in chronological order. Commands and past replies below are historical data. The present console takes precedence. Do not answer or re-run a past command.
${JSON.stringify(ambientContext)}`;
    await $.user`INTERMITTENT DIALOGUE ONLY. ${require('./graveMasterStoryPrompts').CHARACTER_AGENCY}
Use the latest witnessed conversation or event when a character has a specific response. Only use historical details that this speaker could know; private conversation and another character's thoughts are off limits. If the exchange has moved on, use the speaker's own specific concern or omit them. A topic label is not speech. Leave spoken empty. Return only future spoken remarks or brief exchanges, with no narration, player actions, adjudication, new events or quest changes.`;
  }
  const names = characters.map(actor => actor.name);
  const speech = { speaker: Contracts.choice(names), line: Contracts.wordText() };
  const allocation = Grounding.batchPlan(characters), perSpeaker = new Map(allocation.map(row => [row.name, row.lines]));
  const lineMaximum = Math.max(2, ...allocation.map(row => row.lines));
  const cache = Schema.discriminated({ speaker: Contracts.choice(names), lines: { type: [Contracts.wordText()], minItems: ambientContext ? 1 : 2, maxItems: ambientContext ? 2 : lineMaximum } },
    'speaker', Object.fromEntries(allocation.map(row => [row.name, { properties: { lines: { type: [Contracts.wordText()], minItems: ambientContext ? 1 : 2, maxItems: ambientContext ? 2 : row.lines } } }])));
  const result = await Contracts.request($, { component: 'dialogue-cache', context: { entry }, maxTokens: ambientContext ? Math.min(2400, 300 + characters.length * 100) : Grounding.outputBudget(characters),
    parameters: { spoken: { type: Contracts.list(speech), minItems: 0, maxItems: entry ? 2 : 0 },
      replies: { type: [cache], minItems: 0, maxItems: names.length },
      exchanges: { type: Contracts.list({ lines: { type: Contracts.list(speech), minItems: 2, maxItems: 2 } }), minItems: 0, maxItems: 2, optional: true } },
    validate(parsed) {
      if (!Array.isArray(parsed?.spoken) || !Array.isArray(parsed?.replies)) throw Error('spoken and replies must be arrays.');
      if (parsed.spoken.length > (entry ? 2 : 0)) throw Error(entry ? 'spoken: at most two entry greetings.' : 'spoken: a cache refresh must not speak now.');
      if (parsed.replies.length > names.length || new Set(parsed.replies.map(row => row?.speaker)).size !== parsed.replies.length)
        throw Error('replies: at most one cache per listed character.');
      const issues = [];
      for (const [section, rows] of [['spoken', parsed.spoken], ['replies', parsed.replies]]) for (let index = 0; index < rows.length; index++) {
        const row = rows[index], path = `$.${section}[${index}]`;
        if (!names.includes(row?.speaker)) throw Error('Unknown dialogue speaker: ' + String(row?.speaker));
        const lines = row.lines || [row.line];
        if (row.lines && (row.lines.length < (ambientContext ? 1 : 2) || row.lines.length > (ambientContext ? 2 : perSpeaker.get(row.speaker))))
          issues.push(Repair.issue(path + '.lines', `2-${perSpeaker.get(row.speaker)} lines`, row.lines.length));
        if (!Array.isArray(lines)) throw Error(`${row.speaker}: lines must be an array.`);
        lines.forEach((line, n) => issues.push(...Repair.wordIssues(line, row.lines ? path + `.lines[${n}]` : path + '.line')));
      }
      if (parsed.exchanges !== undefined) {
        if (!Array.isArray(parsed.exchanges) || parsed.exchanges.length > 2) throw Error('exchanges: at most two future conversations.');
        const party = new Set(characters.filter(actor => actor.partyMember).map(actor => actor.name));
        for (const exchange of parsed.exchanges) {
          if (!Array.isArray(exchange?.lines) || exchange.lines.length !== 2 || new Set(exchange.lines.map(row => row?.speaker)).size !== 2)
            throw Error('exchanges: each conversation needs two different party speakers.');
          for (const [index, row] of exchange.lines.entries()) {
            if (!party.has(row?.speaker)) throw Error('exchanges: use listed party members.');
            issues.push(...Repair.wordIssues(row.line, `$.exchanges[${parsed.exchanges.indexOf(exchange)}].lines[${index}].line`));
          }
        }
      }
      if (issues.length) throw Repair.invalid(issues);
      return parsed;
    } });
  if (result.value) {
    const parsed = result.value;
    const names = characters.map(a=>a.name);
    const extracted = Inhabitants.extractDialogue(`[[CHARACTER_DIALOGUE]]${JSON.stringify(parsed)}[[/CHARACTER_DIALOGUE]]`,names);
    return { dialogue: entry ? extracted.dialogue.slice(0,2) : [], replies: [...personalReplies,...extracted.replies], exchanges: extracted.exchanges };
  }
  Diagnostics.report('dialogue-cache', { status: 'fallback', entry, reason: result.error, replacement: entry ? 'attributed-speech-extraction' : 'preserve-existing-cache' });
  return { dialogue: entry ? Inhabitants.extractAttributedSpeech(result.response, names).slice(0, 2) : [], replies: personalReplies };
}

module.exports = { generateCharacterDialogue, describeCharacters };
