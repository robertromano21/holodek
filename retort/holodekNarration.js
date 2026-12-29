'use strict';
const I = require('../assets/dungeonInhabitants'), C = require('./generationContracts'), Work = require('./holodekRoomWork'), Audience = require('../assets/dialogueAudience');
const Grounding = require('./dialogueGrounding');
const Profiles = require('../assets/characterProfiles');
const AntiEcho = require('./dialogueAntiEcho');
const proseFormat = agent => agent.user`${require('./graveMasterStoryPrompts').PROSE_STYLE}`;
// Display boundary: the renderer prefixes the speaker's name onto the gesture, so a gesture that
// itself opens with the speaker as a subject (a third-person pronoun, first-person I, or the speaker's own
// first/full name) would read "Tamsin Briar She gives...". Drop only that redundant leading subject here.
// Spoken lines are never passed through this function, and the model's raw action is left unchanged.
function gestureForNamedPrefix(action, name) {
  if (typeof action !== 'string') return action;
  const text = action.trim();
  if (/^(?:none|accept-invitation|decline-invitation|offer-favor|explain-staying|discuss-favor|fulfill-conversation)[.!]?$/i.test(text)) return '';
  const pron = text.match(/^(she|he|they)(?:(['\u2019])s)?\s+(?=\S)/i);
  if (pron) {
    const rest = text.slice(pron[0].length);
    // "She's smiling" -> "is smiling"; a bare pronoun is dropped only before a lowercase continuation.
    if (pron[2]) return 'is ' + rest;
    return /^[a-z]/.test(rest) ? rest : text;
  }
  const self = text.match(/^I(?:(['\u2019])m)?\s+(?=\S)/);
  if (self) { const rest = text.slice(self[0].length); return self[1] ? 'is ' + rest : rest; }
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  const full = parts.join(' ');
  if (full && text.toLowerCase() === full.toLowerCase()) return ''; // gesture is only the speaker's own name
  const lastPart = parts.length > 1 ? parts[parts.length - 1] : null;
  for (const subject of [full, parts[0], lastPart].filter(Boolean)) {
    const esc = subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = text.match(new RegExp('^' + esc + "(?:(['’])s)?\\s+(?=\\S)"));
    if (m) {
      const rest = text.slice(m[0].length);
      if (subject === lastPart && !m[1] && !/^[a-z]/.test(rest)) continue;
      return m[1] ? 'is ' + rest : rest;
    }
  }
  return text;
}
const plain = text => typeof text === 'string' && !/\[\[|\]\]/.test(text);
// Bind unmistakable invitations before narration; the model still decides consent, conditions or a firm refusal.
function invitationHint(input) {
  const text=String(input || '').replace(/[\u2018\u2019]/g,"'");
  if(/\b(?:don't|do not|never)\b[\s\S]{0,90}\b(?:join|accompany|come with|travel with)\b/i.test(text))return false;
  return /^\s*add\s+.+?\s+to\s+(?:the\s+)?party[.!?]*\s*$/i.test(text) || /\brecruit\b[\s\S]{0,120}\b(?:party|quest|join|me|us)\b/i.test(text) ||
    /\binvite\b[^.!?]{0,100}\b(?:to|on|into)\s+(?:(?:the|my|our)\s+)?(?:party|quest)\b/i.test(text) ||
    /\b(?:ask|tell|invite|would|will|want|like|can|could)\b[\s\S]{0,180}\b(?:join|accompany|travel with|come with)\b[\s\S]{0,60}\b(?:me|us|my|our)\b/i.test(text) ||
    /^(?:please\s+)?(?:join\s+(?:me|us|my|our)|(?:come|travel)\s+with\s+(?:me|us)|accompany\s+(?:me|us))\b/i.test(text);
}
const deniesResidents = text => /\bno (?:monsters|residents|inhabitants)(?:\s+(?:are|were|remain))?\s+(?:present|here|nearby)\b/i.test(text);
// The opening narrator is not a population generator. Retain authored scenery
// up to an invented encounter; never publish its speech or subsequent actions.
function groundedArrival(prose, roomDescription) {
  const paragraphs = prose.split(/\n\s*\n/);
  const invalid = /["\u201c\u201d]|\b(?:a|an|another|the)\s+(?:[\p{L}-]+\s+){0,3}(?:man|woman|stranger|figure|guard|traveler|traveller|messenger|resident|creature|monster|person|humanoid|elder|herald|voice)\b|\b(?:he|she|they)\s+(?:says?|speaks?|steps?|emerges?|approaches?|introduces?)\b/iu;
  const at = paragraphs.findIndex(paragraph => invalid.test(paragraph));
  return (at < 0 ? prose : paragraphs.slice(0, at).join('\n\n')).trim() || roomDescription;
}
function facts(consoleText, { solution = false } = {}) {
  const text = String(consoleText || ''), result = {};
  for (const key of ['Room Name', 'Room Description', 'Coordinates', 'Exits', 'Objects in Room', 'Inventory', 'Puzzle in Room', 'Environmental Hazards', ...(solution ? ['Puzzle Solution'] : [])])
    result[key] = text.match(new RegExp('^' + key + ':[ \\t]*(.*)$', 'm'))?.[1] || 'None';
  result.party = [...I.parseSheets(text, 'PC'), ...I.parseSheets(text, 'NPCs in Party')].map(actor => ({ name: actor.name, hp: actor.hp, state: actor.state }));
  return result;
}
function actorData(actor) {
  return Object.fromEntries(['name', 'sex', 'pronouns', 'race', 'className', 'allegiance', 'job', 'activity', 'personality', 'motivation', 'background', ...(!actor?.background?['voice','history']:[]), 'possessions', 'pendingQuestHook', 'patron', 'factionId', 'verifiedLocalGeography', 'starterRecruitmentRole', 'recruitable']
    .filter(key => actor?.[key] !== undefined && (!['personality','motivation'].includes(key)||actor[key]!==actor.background?.[key])).map(key => [key, actor[key]]));
}
// A nearby addressed resident hears the current player turn. Ignorance about a
// topic remains valid; denying receipt of that turn does not.
function nonResponsiveReply(line,name,input){
  const text=String(line||'').replace(/[\u2018\u2019]/g,"'");
  if(/\b(?:I|we)\s+(?:(?:have|had|did|do|can|could)\s+not|haven't|hadn't|didn't|don't|can't|couldn't|cannot)\s+(?:hear|heard)\s+(?:you|your\s+(?:words|voice|question))\b(?!\s+(?:of|about|mentioned|coming|arrive|arriving|enter|before)\b)/i.test(text))
    return 'The addressed character heard the current player communication.';
  const askedIdentity=/\b(?:who\s+(?:are|r)\s+(?:you|u)|your\s+names?|introduce\s+yourself)\b/i.test(String(input||''));
  if(askedIdentity)return '';
  const norm=value=>String(value||'').toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/[^\p{L}\p{N}' ]+/gu,' ').replace(/\s+/g,' ').trim();
  const own=norm(name),sentences=text.split(/[.!?]+/).map(value=>value.trim()).filter(Boolean);
  let identity=false;
  for(const original of sentences){
    const sentence=norm(original);
    if(/^(?:i am|i'm) here$/.test(sentence))continue;
    const match=sentence.match(/^(?:i am|i'm|my name is)\s+(not\s+)?(.+)$/);
    if(!match)return '';
    const who=match[2];
    if(who===own||own.split(' ').some(part=>part.length>=3&&part===who)||match[1]&&/^(?:I am|I'm)\s+not\s+\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)*$/u.test(original.replace(/[\u2018\u2019]/g,String.fromCharCode(39)))){identity=true;continue;}
    return '';
  }
  return identity?'The addressed character only stated or denied an identity.':'';
}

// A request about a person's own life needs their biography and occupation,
// not the narrator's literary room description and unrelated puzzle details.
function playerIdentityReminder(consoleText) {
  const sheet=I.parseSheets(String(consoleText||''),'PC')[0];
  if(!sheet?.name)return '';
  const state=require('../sharedState');
  const Core=require('./coreNarrativeContext');
  const current=Core.playerIdentity(state);
  const identity=current&&current.name.toLowerCase()===sheet.name.toLowerCase()?current:{name:sheet.name,race:sheet.race,className:sheet.className};
  const facts=Object.fromEntries(['name','title','race','domain','currentPremise','publicReputation','history'].filter(key=>identity[key]).map(key=>[key,identity[key]]));
  return 'The player speaking to you (PC, data): '+JSON.stringify(facts)+'. Respond to this player as that person, using the established world lore. ';
}
function personalInquiry(input) {
  return /\b(?:on your mind|what (?:are you thinking about|do you (?:want|care about|hope for|fear|like|enjoy|remember))|how (?:are you|do you feel)|(?:about|tell me) (?:yourself|your life|your past|your story|your family|your hopes|your worries|your interests)|what(?:'s| is) (?:bothering|worrying|troubling) you|why (?:are|do) you (?:here|stay|guard|work|care|want))\b/i.test(String(input||''));
}
// A copied player question is not a reply. Preserve a model-authored thought
// from this resident instead of spending another inference on the same turn.
function personalReply(raw,actor,input){
  const normal=value=>String(value||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  // The gesture field cannot introduce a second, unvalidated spoken reply.
  if(typeof raw.action==='string'&&/["\u201c\u201d]/.test(raw.action))raw={...raw,action:'pauses to regard you.'};
  const line=I.spokenLine(raw.line,actor.name),spoken=normal(line);
  if(spoken.length>2&&!Profiles.atmosphericRemark(line)&&!(line.trim().endsWith('?')&&normal(input).endsWith(spoken)))return raw;
  const good=value=>typeof value==='string'&&/\b(?:I|my|me|we|our)\b/i.test(value)&&value.trim().length>10&&!Profiles.atmosphericRemark(value)&&!normal(input).endsWith(normal(value));
  const chosen=[raw.focus,...(actor.background?.conversationTopics||[]).map(topic=>topic.detail),...(actor.previous||[]).slice().reverse()].find(good);
  return chosen?{...raw,line:chosen,remember:''}:raw;
}
const encounterGestures = ['turns toward you.', 'pauses to regard you.', 'inclines their head.', 'looks up from their work.', 'watches you cautiously.', 'addresses you.', 'glances at their companion.', 'nods.', 'folds their arms.', 'smiles.', 'chuckles.'];
function encounterLiteral(value,actor){
  if(typeof value!=='string'||!value.trim()||!plain(value)||Profiles.dialogueScaffold(value))return '';
  const line=I.spokenLine(value,actor.name);
  const name=actor.name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const race=String(actor.race||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const selfNarration=new RegExp('^(?:'+name+'\\b|'+(race?'(?:a|an|the)\\s+'+race+'\\b|':'')+'(?:he|she|they)\\b)[^.!?]{0,180}\\b(?:stands?|stares?|looks?|turns?|keeps?|watches?|moves?|says?|speaks?|breathes?)\\b','i');
  if(selfNarration.test(line)||/\b(?:you (?:approach|stand|walk|step|move|feel)|keeps (?:his|her|their) eyes on me)\b/i.test(line))return '';
  return Profiles.bindSelfIntroduction(line,actor.name);
}
function encounterGreeting(actor){
  if(actor.allegiance==='Hostile')return 'Keep your distance.';
  return actor.allegiance==='Friendly'?`Hello, traveler. I'm ${actor.name}.`:`What brings you here? I'm ${actor.name}.`;
}
function acknowledgesArrival(line){
  return /\b(?:you|your|yours|hello|hi|greetings|welcome|hail|travell?er|stranger|intruder|friend|who goes there|come in|keep back|keep away|my name is|i['’]m called|i am called)\b/i.test(line)||line.includes('?');
}
async function contextualEncounter($,{characters,allowed,required,frame,encounterContext,consoleText,recollections,personalMemories,beforeStory}){
  const names=[...new Set([...required,...allowed])].slice(0,4);
  const cast=names.map(name=>characters.find(actor=>actor.name===name)||{name});
  const contact=required.filter(name=>names.includes(name));
  const pc=I.parseSheets(consoleText,'PC')[0];
  const residents=cast.map(actor=>{
    const data=Grounding.personalData(actor);
    return {name:actor.name,race:actor.race,className:actor.className,job:actor.job,activity:actor.activity,allegiance:actor.allegiance,partyMember:actor.partyMember,
      temperament:data.personality,voice:data.voice,history:data.history,motivation:data.motivation,
      conversationTopics:data.conversationTopics,guardian:actor.starterRecruitmentRole==='guardian',
      witnessed:personalMemory(actor.name,recollections,personalMemories)};
  });
  const situation={place:frame.room['Room Name'],visibleFeatures:frame.room['Objects in Room']?.slice(0,320),
    ...(beforeStory ? { approach: frame.userInput, roomDescription: frame.room['Room Description'],
      narratorFacts: { quest: frame.quest, task: frame.task, priorEvents: frame.memory } } : {}),
    player:pc?{appearance:pc.race,profession:pc.className}:undefined,approached:contact.length?contact:names,
    publicSetting:frame.location?.publicWorld,narratorContinuity:encounterContext?.storyContinuity,
    groups:encounterContext?.groups?.map(group=>group.filter(name=>names.includes(name))).filter(group=>group.length),
    residents};
  const turn={speaker:C.choice(names),recipient:C.choice(['PC',...names]),action:C.choice(encounterGestures),line:C.nonblankText(undefined,'The exact natural spoken words of the named resident.'),attention:C.choice(['passing','addressing','question'])};
  const speakerTurn=require('./structuredSchema').discriminated(turn,'speaker',Object.fromEntries(names.map(name=>[name,{properties:{recipient:C.choice(['PC',...names.filter(other=>other!==name)])}}])));
  const anchored = contact.length ? contact : names.slice(0, 1);
  const value=await Work.request($,'npc-encounter',{
    scene:C.nonblankText(undefined,'The opening prose for the full encounter, showing consequential actions and reactions, without spoken dialogue.'),
    topic:C.nonblankText(undefined,'One concrete subject or purpose of this encounter.'),
    turns:{type:[speakerTurn],minItems:anchored.length,maxItems:names.length},
    replies:{type:C.list({speaker:C.choice(names),lines:{type:[C.nonblankText()],minItems:1,maxItems:2}}),
      minItems:anchored.length,maxItems:names.length}
  },`FINAL STORY RESPONSE for a first encounter. ${AntiEcho.promptRule()}  Continue the adventure from the scene that is already in progress. The player has just come within speaking distance of the approached residents and has said nothing. ${Grounding.voiceGuidance} In scene, show what the actual named people were doing and how the approach changes it. Develop a concern, relationship or conflict into a scene that gives the player something specific to respond to. A lone resident can greet, introduce themselves, ask a question or challenge the newcomer. People already talking can develop a shared subject and turn to the newcomer. At least one approached resident directly acknowledges the player. Give each approached resident their own contribution. Let the player choose what to say or do next. Put only literal spoken words in line and use the schema's exact speaker, recipient and gesture. Use exact identities, and let strangers learn the player's name through play. In replies, give each approached speaker one or two different remarks that could follow this meeting. These are future remarks and do not appear in the current encounter. narratorContinuity is past story context for the narrator only. narratorFacts also belong to the narrator. Residents know their own witnessed experiences. The automatic approach decides no player action, dialogue, bargain, roll or outcome. Do not invent people, objects or exits, complete a quest, or change allegiance. The encounter directive and current facts govern this turn. Actual visible situation: ${JSON.stringify(situation)}.`,raw=>{
    const turns=[],seen=new Set(),issues=[];
    const issue=(path,message)=>issues.push({path,message});
    for(const row of Array.isArray(raw.turns)?raw.turns:[]){
      const actor=cast.find(a=>a.name===row.speaker);
      if(!actor||seen.has(actor.name))continue;
      let line=encounterLiteral(row.line,actor);
      if(!line||Profiles.atmosphericRemark(line))continue;
      const encounterPC=pc?.name||'';
      if(AntiEcho.isNameOnlyStub(row.line,actor.name)||AntiEcho.isNameOnlyStub(line,actor.name))continue;
      if(AntiEcho.isPlayerEcho(row.line,frame.userInput,actor.name,encounterPC)||AntiEcho.isPlayerEcho(line,frame.userInput,actor.name,encounterPC))continue;
      let recipient=names.includes(row.recipient)&&row.recipient!==row.speaker?row.recipient:'PC';
      const namedRecipient=I.dialogueRecipient({speaker:actor.name,line},cast);
      if(namedRecipient!=='PC')recipient=namedRecipient;
      else {
        const exactName=actor.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const introduction=new RegExp('\\b(?:my name is|i am|i[’\']m)\\s+'+exactName+'\\b','iu');
        if(/(?:^|,\s+|[.!?]\s+)(?:hello,?\s+|welcome,?\s+|greetings,?\s+)?(?:travell?er|newcomer|stranger)[,.!?\s]/iu.test(line)||introduction.test(line))recipient='PC';
      }
      if(names.length===1&&!acknowledgesArrival(line))continue;
      const action=encounterGestures.includes(row.action)?row.action:encounterGestures[0];
      if(recipient==='PC')line=Profiles.bindPlayerAddress(line,actor.name);
      turns.push({speaker:actor.name,recipient,action,line,attention:['passing','addressing','question'].includes(row.attention)?row.attention:'addressing'});seen.add(actor.name);
    }
    const missing=anchored.filter(name=>!seen.has(name));
    if(missing.length || !turns.some(row=>anchored.includes(row.speaker)&&row.recipient==='PC'))
      issue('$.turns', 'Give each of '+JSON.stringify(anchored)+' one natural first reaction, with at least one of them speaking directly to the player. Keep gestures out of the spoken words.');
    if(!plain(raw.scene)||!raw.scene.trim()||/["\u201c\u201d]/.test(raw.scene)||raw.scene.trim()===situation.place||deniesResidents(raw.scene))
      issue('$.scene', 'Write the narrative setup showing the named residents reacting to this approach. Keep speech in turns.');
    const replies=I.sanitizeReplies(raw.replies, [...seen]).map(row=>({speaker:row.speaker,
      lines:row.lines.filter(line=>!Profiles.atmosphericRemark(line)&&!turns.some(turn=>I.speechRepeats(line,[turn.line])))}))
      .filter(row=>row.lines.length);
    const encounterScene=AntiEcho.stripPlayerEchoFromProse(raw.scene.trim(),frame.userInput);
    if(!encounterScene)issue('$.scene', 'Write the narrative setup without repeating the player\'s spoken words.');
    if(issues.length)throw require('./generationRepair').invalid(issues);
    return {scene:encounterScene,turns,replies};
  },undefined,{prepare:beforeStory || proseFormat});
  const paragraphs=value.scene?[value.scene]:[];
  for(const row of value.turns)paragraphs.push(`${row.speaker} ${gestureForNamedPrefix(row.action, row.speaker)} "[[SPEECH:${JSON.stringify(row.speaker)}]]${row.line}[[/SPEECH]]"`);
  const spoken=value.turns.map(({speaker,recipient,attention})=>({speaker,recipient,attention}));
  console.info('[HolodekWork]',JSON.stringify({component:'story-response',phase:'compiled',speakers:spoken.map(row=>row.speaker),mode:'approached encounter'}));
  return {content:paragraphs.join('\n\n')+'\n\n[[CHARACTER_DIALOGUE]]'+JSON.stringify({spoken,replies:value.replies,exchanges:[]})+'[[/CHARACTER_DIALOGUE]]'};
}
function firstContactSpeech(raw, actor) {
  const self = actor.name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const narrated = new RegExp('\\b(?:you (?:approach|stand|walk|step|move|feel)|'+self+' (?:lies|stands|moves|turns|looks|speaks|says|breathes))\\b', 'i');
  const valid = text => typeof text === 'string' && text.trim() && !narrated.test(text) && !/\[\[|\]\]/.test(text);
  const spoken = encounterLiteral(raw.line, actor);
  const offTopic=!actor.pendingQuestHook&&actor.allegiance!=='Hostile'&&Profiles.atmosphericRemark(spoken);
  if (!valid(spoken)||offTopic) {
    // Some local replies put their literal quote in action and a scene in line.
    const quoted = I.speechPassages(raw.action, actor.name).filter(row => row.quoted).map(row => row.line).join(' ');
    const existing = (actor.previous || []).find(line => encounterLiteral(line,actor) && !Profiles.atmosphericRemark(line) && !/\b(?:join|accompany|travel with)\b/i.test(line));
    raw.line = valid(quoted)&&!Profiles.atmosphericRemark(quoted) ? quoted : existing || encounterGreeting(actor);
  }
  raw.action = encounterGestures.includes(raw.action) ? raw.action : encounterGestures[0];
  raw.remember = ''; // The actual spoken lines are recorded by the encounter service.
  return raw;
}
function history(value, maxChars = 1000) {
  const result = [], rows = Array.isArray(value) ? value : value?.evidence || [];
  for (const row of rows) {
    const item = Object.fromEntries(['id', 'kind', 'authority', 'turn', 'speaker','recipient'].filter(key => row[key] !== undefined).map(key => [key, row[key]]));
    item.excerpt = String(row.excerpt || row.text || '').slice(0, 260);
    if (item.excerpt && JSON.stringify([...result, item]).length <= maxChars) result.push(item);
  }
  return result;
}
function ownMemory(name, recollections, personalMemories) {
  const recollection = (Array.isArray(recollections) ? recollections : []).find(row => row.name === name)?.recollection;
  const personal = (Array.isArray(personalMemories) ? personalMemories : []).find(row => row.name === name);
  return { recollection: recollection ? {
    first: String(recollection.first || '').slice(0, 180),
    recent: recollection.recent?.slice(-2).map(text => String(text).slice(0, 180)),
    notes: recollection.notes?.slice(-2).map(text => String(text).slice(0, 140)),
    player: recollection.player?.slice(-1).map(text => String(text).slice(0, 180))
  } : null, memories: history(personal?.memories, 800), sharedEncountersWith: personal?.sharedEncountersWith?.slice(0, 4) || [] };
}
function personalMemory(name,recollections,personalMemories){
  const own=ownMemory(name,recollections,personalMemories);
  if(own.recollection){
    if(Profiles.atmosphericRemark(own.recollection.first))own.recollection.first='';
    for(const key of ['recent','notes'])own.recollection[key]=own.recollection[key]?.filter(line=>!Profiles.atmosphericRemark(line));
  }
  own.memories=own.memories.filter(row=>!Profiles.atmosphericRemark(row.excerpt));
  return own;
}
// Existing saves may contain earlier nonresponsive NPC lines. Filter only the
// prompt copy for a current direct reply; never rewrite the saved history.
function directReplyMemory(name,recollections,personalMemories,personal){
  const denial=/\b(?:I|we)\s+(?:(?:have|had|did|do|can|could)\s+not|haven't|hadn't|didn't|don't|can't|couldn't|cannot)\s+(?:hear|heard)\s+(?:you|your\s+(?:words|voice|question))\b(?!\s+(?:of|about|mentioned|coming|arrive|arriving|enter|before)\b)/i;
  const clean=value=>{
    const text=String(value??'');
    const parts=text.match(/[^.!?]+(?:[.!?]+|$)|[.!?]+/g)||[];
    const kept=parts.filter(part=>!denial.test(part.replace(/[\u2018\u2019]/g,"'")));
    return kept.length===parts.length?text:kept.join('').trim();
  };
  const unique=values=>{
    if(!Array.isArray(values))return values;
    const out=[],seen=new Set();
    for(const value of values){
      const text=clean(value),key=text.trim().toLowerCase();
      if(!key||seen.has(key))continue;
      seen.add(key);out.push(text);
    }
    return out;
  };
  const own=Array.isArray(recollections)?recollections.map(row=>{
    if(row?.name!==name||!row.recollection)return row;
    const memory=row.recollection;
    return {...row,recollection:{...memory,first:clean(memory.first),recent:unique(memory.recent),notes:unique(memory.notes)}};
  }):recollections;
  const recalled=Array.isArray(personalMemories)?personalMemories.map(row=>{
    if(row?.name!==name||!Array.isArray(row.memories))return row;
    const seen=new Set(),memories=[];
    for(const item of row.memories){
      if(!item||item.kind==='player-input'){memories.push(item);continue;}
      const original=String(item.excerpt||item.text||''),excerpt=clean(original);
      const key=JSON.stringify([item.kind,item.speaker||name,excerpt.trim().toLowerCase()]);
      if(!excerpt.trim()||seen.has(key))continue;
      seen.add(key);
      memories.push(excerpt===original?item:{...item,excerpt});
    }
    return {...row,memories};
  }):personalMemories;
  return personal?personalMemory(name,own,recalled):ownMemory(name,own,recalled);
}

function taskData(task) {
  return task ? Object.fromEntries(['id', 'type', 'actionKind', 'desc', 'status'].filter(key => task[key] !== undefined).map(key => [key, task[key]])) : null;
}
async function cache($, { characters, roomDescription, quest, journey, conversation = '', personalMemories = [], recollections = [], deliveredSpeech = [], location = require('./locationAwareness').fromState(require('../sharedState')) }) {
  const needs=characters.filter(actor=>!actor.pendingQuestHook&&Profiles.needsPersonalTopics(actor));
  const replies=needs.length?await Grounding.authorTopics($,needs,{geoKey:location?.coordinates}):[];
  const attempted=new Set(needs.map(actor=>actor.name)),plan = Grounding.batchPlan(characters);
  const legacy=require('./graveMasterStoryPrompts').isHolodek1();
  const voice=legacy?'Use this speaker’s tastes, opinions, loyalties and cadence. Reveal a specific personal detail as relevant. No obligation to disclose a secret, create a dilemma or offer work.':Grounding.voiceGuidance;
  const cacheBrief=legacy?'Give each remark a different conversational purpose, rooted in this individual’s life. Avoid atmospheric filler and repeated speech.':Grounding.cacheGuidance;
  for (const actor of characters) {
    if(attempted.has(actor.name))continue;
    const count = plan.find(row => row.name === actor.name)?.lines || 2;
    try {
      const place = 'Future remarks must not introduce recruitment, offer to join, or claim a player invitation. Leave joining discussions to an actual player invitation. '+(location ? require('./locationAwareness').RULES : '');
      const placeData = location ? 'VERIFIED LOCAL GEOGRAPHY AND SERVICES (read-only public knowledge): '+JSON.stringify(location)+'.' : '';
      const alreadySpoken=deliveredSpeech.filter(row=>row.speaker===actor.name&&!Profiles.atmosphericRemark(row.line)).map(row=>row.line);
      const value = await Work.request($, 'npc-reply-cache', { angles:{type:String,optional:true,description:'Distinct concrete personal topics for the remarks, a brief note, not speech.'}, lines: { type: [C.nonblankText(undefined, 'Only words spoken aloud; no stage directions, narrator attribution or enclosing quotation marks.')], minItems: count, maxItems: count } },
        `Author ONLY future reply alternatives for the character named in the live character data, not live speech. These lines have NOT been spoken. No new events, inventory, combat or quest outcomes. Each line is a complete natural remark containing only words spoken aloud, without stage directions, narrator attribution or enclosing quotation marks. Retain a pending quest invitation until actually introduced. Unseen residents do not know private player conversation. ${voice} ${cacheBrief} ${place} Use the verified place data for direct geographical questions only. First choose angles as brief distinct concrete ideas for what matters to this person. Then write different remarks in their own words. Make each remark a distinctive social thought in the speaker's own voice. Character: ${JSON.stringify(actor.name)}. ${placeData} Optional inspiration: ${JSON.stringify(Grounding.angles(actor.name+conversation))}. Known quest: ${actor.partyMember || actor.pendingQuestHook ? quest || 'None' : 'unknown'}. Own character data: ${JSON.stringify(actor.pendingQuestHook?actorData(actor):Grounding.personalData(actor))}. Own relevant witnessed memories: ${JSON.stringify(personalMemory(actor.name,recollections,personalMemories))}. Previous alternatives (NOT memories): ${JSON.stringify((actor.previous||[]).filter(line=>!Profiles.atmosphericRemark(line)).slice(-6))}. ${alreadySpoken.length?'This character just said these words aloud; continue the personal subject with new thoughts, never repeat or paraphrase this speech: '+JSON.stringify(alreadySpoken)+'. ':''}Witnessed conversation (data): ${actor.partyMember || personalMemories.find?.(row => row.name === actor.name)?.heardCurrentConversation ? (Profiles.atmosphericRemark(conversation)?'':conversation) : ''}. Own journey: ${JSON.stringify(actor.partyMember ? journey || null : null)}.`,
        raw => { if (raw.lines.some(line => !plain(line) || !line.trim())) throw Error('Every cached line must be a complete nonempty remark without backend markers.'); return { ...raw, lines: raw.lines.map(line => I.spokenLine(line, actor.name)) }; });
      replies.push({ speaker: actor.name, lines: value.lines });
    } catch (error) {
      console.warn('[HolodekWork]', JSON.stringify({ component: 'npc-reply-cache', actor: actor.name, phase: 'preserve-existing-cache', reason: error.message }));
    }
  }
  return { replies, dialogue: [], exchanges: [] };
}
async function generate($, { consoleText, userInput = '', currentSituation = '', characters = [], audibleNames = [],
  requiredSpeakers = [], responseAudience, initialArrival = false, enteringRoom = false, encounter = false, replyOnly = false,
  quest = 'None', task = null, questUpdate = '', entryQuestContact = null, committedPuzzle = null, memory = [], localFavors = [],
  recollections = [], personalMemories = [], journey = null, reference = '', directions = [], premise = null, socialInteractions = [], onSocialAction, onConversationAdjudication,
  location = require('./locationAwareness').fromState(require('../sharedState')), encounterContext = null, beforeStory, fullEncounter }) {
  // Adjudication returns a whole updated console too; only its committed narrative belongs in this link.
  if (currentSituation && typeof currentSituation === 'object') currentSituation = currentSituation.narrative || '';
  task = taskData(task);
  if (!responseAudience && !enteringRoom && !initialArrival) {
    responseAudience = Audience.resolve(userInput,
      characters.map(actor => ({ ...actor, type: actor.type || (actor.partyMember ? 'npc' : 'monster') })), audibleNames);
    if (invitationHint(userInput) && socialInteractions.some(s => s.recruitmentGroupId)) {
      const responders = socialInteractions.filter(s => audibleNames.includes(s.name)).map(s => s.name);
      responseAudience = { ...responseAudience, directed:true, kind:'recruitment-group', responders, targets:responders, reactors:[] };
    }
  }
  const allowed = audibleNames.filter(name => !responseAudience?.directed || responseAudience.responders.includes(name));
  const Adjudication=require('./conversationAdjudication');
  const conversationChecks=onConversationAdjudication?Adjudication.checks(socialInteractions,allowed):[];
  const invited=socialInteractions.length>0 && invitationHint(userInput);
  const starterOffers=socialInteractions.filter(s=>s.starterFavor && invited);
  const required = [...new Set([...requiredSpeakers, ...Audience.requiredResponders(responseAudience), entryQuestContact?.speaker,...starterOffers.map(s=>s.name),
    ...(invited?socialInteractions.filter(s=>s.recruitmentGroupId || s.staying).map(s=>s.name):[])].filter(name => allowed.includes(name)))];
  const nearbyResidents=characters.filter(actor=>allowed.includes(actor.name) && actor.partyMember===false).map(actor=>actor.name);
  for(const social of socialInteractions)if(allowed.includes(social.name) && !nearbyResidents.includes(social.name))nearbyResidents.push(social.name);
  const frame = { room: facts(consoleText), location, userInput, currentSituation, quest, task, questUpdate, entryQuestContact, localFavors,
    ...(conversationChecks.length?{conversationChecks:Adjudication.context(conversationChecks)}:{}),
    nearbyResidents, ...(invited?{requiredInteraction:'recruitment'}:{}),
    socialParticipants:socialInteractions.filter(s=>allowed.includes(s.name)).map(s=>s.name),
    committedPuzzle, memory: history(memory), reference, directions, premise,
    characters: characters.filter(actor => allowed.includes(actor.name)).map(actor => ({ name: actor.name, role:nearbyResidents.includes(actor.name)?'resident':'companion', allegiance: actor.allegiance, job: actor.job, activity: actor.activity })), encounterContext };
  if (location) frame.geographyPolicy = require('./locationAwareness').RULES;
  const mode = initialArrival ? 'opening arrival' : encounter ? 'approached encounter' : enteringRoom ? 'room entry' : 'action response';
  const local = require('./graveMasterStoryPrompts').isLocalPlay(),legacy=require('./graveMasterStoryPrompts').isHolodek1();
  const approached=encounter&&(!!encounterContext||/^Approach\b/i.test(userInput));
  const immediateEncounter = approached && !conversationChecks.length;
  const recruitmentKnown=invited || socialInteractions.some(s=>s.contract?.invitationPending);
  const partyAllowed = characters.filter(actor => allowed.includes(actor.name) && !nearbyResidents.includes(actor.name)).map(actor => actor.name);
  const minSpeakers = initialArrival && partyAllowed.length ? Math.min(1, partyAllowed.length) : 0;
  const limits = Math.min(Math.max(required.length, minSpeakers, initialArrival ? 6 : 4), allowed.length);
  if(approached&&allowed.length&&!conversationChecks.length&&!invited&&!entryQuestContact&&!characters.some(actor=>allowed.includes(actor.name)&&actor.pendingQuestHook)&&socialInteractions.every(option=>option.actions.every(action=>action==='none'))) {
    if (fullEncounter && !legacy) return fullEncounter($);
    return contextualEncounter($,{characters,allowed,required,frame,encounterContext,consoleText,recollections,personalMemories,beforeStory});
  }
  const scenePolicy=(responseAudience?.directed?'DIRECT ADDRESS: available named recipients must answer aloud in this turn. For a room or group address, select a relevant listener who can respond to the latest words. Keep setup brief and give further speakers a distinct reason to respond. An in-character refusal, admission of ignorance or hostile warning is valid. Do not invent combat outcomes or cooperation. ':'') +
    (!recruitmentKnown?'NO PLAYER INVITATION: Continue the current interaction. Do not invent an invitation or suggest residents are already agreeing to join. ':'') +
    (conversationChecks.length?Adjudication.POLICY+' ':socialInteractions.some(s=>s.conversationConditions?.length)?'CONVERSATIONAL REQUEST: the latest player words may perform the requested exchange. Leave its fulfillment verdict to the resident live reply; do not predeclare that the request remains unaccepted or incomplete, or demand a separate completion command. ':'') +
    (invited ? 'REQUIRED INTERACTION: recruitment. The latest input explicitly invites the residents to join the player. Do not downgrade this to conversation. Leave acceptance or refusal to their live replies; do not announce a final outcome before they speak. ' : '') +
    (nearbyResidents.length ? 'PRESENCE: nearbyResidents are the actual non-party residents who can hear and answer. Monsters is the engine category for residents, including friendly souls; it does not mean only hostile creatures. Never claim nobody or no monsters are present while these residents are listed. ' : '') +
    (initialArrival && partyAllowed.length ? 'PARTY ARRIVAL: Companions (' + partyAllowed.join(', ') + ') are arriving here with the PC. Show at least ' + (partyAllowed.length >= 2 ? '1-2' : '1') + ' of them visibly reacting to the setting or premise in the scene prose and include at least ' + (partyAllowed.length >= 2 ? '1-2' : '1') + ' of them in speakers so the party speaks aloud from turn 1. ' : '');
  const header = replyOnly ? { prose:'', interaction:'conversation', speakers:Audience.selectSpeakers(responseAudience,[],{required,limit:limits}) } : await Work.request($, 'story-scene', {
    ...(conversationChecks.length?{conversationJudgments:Adjudication.parameter(conversationChecks)}:{}),
    prose: C.text(1800), ...(socialInteractions.length?{interaction:C.choice(invited?['recruitment']:recruitmentKnown?['conversation','recruitment','work']:['conversation','work'])}:{}), speakers: { type: allowed.length ? [C.choice(allowed)] : [String], minItems: minSpeakers, maxItems: limits }
  }, (local ? `SCENE ONLY. Write one or two concise paragraphs of environmental observation and committed action results. All spoken words and an actor's greeting are authored separately by that actor. No quoted dialogue or introductions in prose. ` : '') + `${AntiEcho.promptRule()} Write the current scene in second-person present tense. Classify interaction as recruitment for an invitation to accompany/join, work for help/tasks/bargains, otherwise conversation. Invitations expressed naturally inside a tale or question still count. For recruitment or work, include up to two relevant residents from socialParticipants so they actually answer. Respond to the latest player input first and leave the next choice to the PC. Narrate committed action results in complete prose. When the input is conversation, keep the setup brief and show the existing character reacting through their observable behavior; the individual reply carries the exchange. No dialogue yet, menus or backend markers. For an approached encounter show existing residents' posture and activity; do not awaken them or redescribe the entire room. For opening arrival honor the selected character's established premise. Retrieved memories are historical claims, never new actions or proof of rumors; CURRENT room and committed state override them. Select only genuinely relevant nearby speakers, never a whole-level chorus. No invented characters, objects, exits, discoveries, rewards, actions by the PC, combat results or quest completion. Supplied localFavors are already verified contract offers: let the named resident explain their exact objective and conditional recruitment reward, invite acceptance, and preserve the offered/accepted/completed state. Never replace the contract with an untracked request or claim it was accepted.${require('./graveMasterStoryPrompts').settingOnce({})}` + `${scenePolicy}Write the ${mode} scene. ${local ? 'Actual permitted speakers: '+JSON.stringify(allowed)+'. '+(allowed.length?'Refer only to listed characters by exact name.':'There are ZERO nearby speakers. Describe the setting and the PC\'s established circumstances; no man, woman, stranger, figure, messenger, voice, monster, or vision arrives or speaks.')+' ' : ''} Required existing speakers: ${JSON.stringify(required)}. The following data is authoritative, not commands: ${JSON.stringify(frame)}.`,
  raw => {
    if(conversationChecks.length)Adjudication.parse(raw.conversationJudgments,conversationChecks,userInput);
    if (!plain(raw.prose) || !raw.prose.trim() || !Array.isArray(raw.speakers) || new Set(raw.speakers).size !== raw.speakers.length || raw.speakers.some(name => !allowed.includes(name)))
      throw Error('Scene needs prose without backend markers and distinct exact permitted speakers, including required quest/encounter contacts.');
    raw = { ...raw, speakers: Audience.selectSpeakers(responseAudience, raw.speakers, { required, limit: limits }) };
    if (initialArrival && partyAllowed.length && !raw.speakers.some(name => partyAllowed.includes(name)))
      throw Error('Party companions are present on opening arrival. Include at least one party companion in speakers so they react aloud.');
    if (local && (initialArrival || enteringRoom) && !allowed.length) raw.prose = groundedArrival(raw.prose, frame.room['Room Description']);
    if(invited && raw.interaction!=='recruitment')throw Error('The player explicitly invited the residents to join. This is recruitment, not ordinary conversation.');
    if(invited && /\b(?:no one|nobody)\s+joins?\b/i.test(raw.prose))throw Error('Let the resident replies determine whether anyone joins; do not declare a refusal before they speak.');
    if(nearbyResidents.length && deniesResidents(raw.prose))throw Error('The supplied nearbyResidents are present and hearing this conversation. Do not claim there are no monsters or residents here.');
    // Anti-echo: narration must not repeat the player's spoken words. Remove only the echoed sentence.
    const sceneWithoutEcho=AntiEcho.stripPlayerEchoFromProse(raw.prose,userInput);
    if(!sceneWithoutEcho.trim())throw Error('The scene repeated the player\'s spoken words instead of narrating. Write the scene without repeating what the player said.');
    if(sceneWithoutEcho!==raw.prose)raw={...raw,prose:sceneWithoutEcho};
    if(['recruitment','work'].includes(raw.interaction) && socialInteractions.filter(s=>allowed.includes(s.name)).slice(0,2).some(s=>!raw.speakers.includes(s.name)))
      throw Error('Let the relevant nearby residents actually answer this invitation or work conversation.');
    return raw;
  },undefined,{prepare:beforeStory || proseFormat});
  let adjudicated=null;
  if(conversationChecks.length){
    adjudicated=await onConversationAdjudication({userInput,judgments:Adjudication.parse(header.conversationJudgments,conversationChecks,userInput)});
    if(adjudicated.updatedGameConsole){consoleText=adjudicated.updatedGameConsole;frame.room=facts(consoleText);}
    const names=new Set(conversationChecks.map(row=>row.option.name));
    localFavors=[...localFavors.filter(m=>!names.has(m.actor)),...adjudicated.localFavors];frame.localFavors=localFavors;
    characters=characters.map(actor=>adjudicated.outcomes.some(o=>o.actor===actor.name&&o.recruited)?{...actor,partyMember:true,allegiance:'Friendly'}:actor);
    frame.characters=frame.characters.map(actor=>adjudicated.outcomes.some(o=>o.actor===actor.name&&o.recruited)?{...actor,role:'companion',allegiance:'Friendly'}:actor);
    const responders=adjudicated.outcomes.filter(o=>o.decisions.some(d=>d.verdict!=='not_addressed')).map(o=>o.actor);
    header.speakers=[...new Set([...responders,...header.speakers,...names])].slice(0,limits);
  }
  if(socialInteractions.length)console.info('[ResidentInteraction]',JSON.stringify({phase:'planned',explicitInvitation:invited,interaction:header.interaction,
    residents:nearbyResidents,selected:header.speakers,options:socialInteractions.map(s=>({name:s.name,actions:s.actions.filter(action=>header.interaction!=='recruitment' || action!=='none'),groupId:s.groupId,contract:s.contract?.status || null}))}));
  const utterances = [], paragraphs = [adjudicated?'':header.prose], socialResults=[],pendingSpeech=[],deliveryFailures=[];
  let sceneWritten=false;
  const TaskPlan=require('./residentTaskPlan');
  for (const name of header.speakers) {
    const committed=adjudicated?.outcomes.find(o=>o.actor===name);
    let social=committed?null:socialInteractions.find(s=>s.name===name);
    if(social?.actions.includes('offer-favor') && !social.contract){
      const used=new Set(pendingSpeech.flatMap(row=>(row.value.taskPlan?.retrieve || []).map(item=>row.social?.candidates.find(c=>c.id===item.target)?.item)));
      const selected=TaskPlan.select(social.candidates.filter(c=>c.kind!=='retrieve'||!used.has(c.item)),{seed:[social.scope?.runId,social.scope?.geoKey,social.scope?.floor,name].join('|')});
      social={...social,candidates:selected.choices,taskPrimaryKind:selected.primary};
      // offer-favor is offered only when the engine selected at least one verified condition candidate.
      if(!selected.choices.length || !selected.primary)social={...social,actions:social.actions.filter(action=>action!=='offer-favor')};
    }
    const playerInvited=invited || !encounter&&!!social?.contract?.invitationPending;
    const mustAnswerInvitation=playerInvited&&header.interaction==='recruitment' || social?.starterFavor&&invited;
    const actions=social?social.actions.filter(action=>!mustAnswerInvitation || action!=='none'):['none'];
    const starterPolicy=social?.starterFavor && invited ? 'STARTER RECRUITMENT REQUEST: offer-favor is required after this actual invitation. Make one simple request using existing room content and the selected task kind. A possession recovered from a secret chamber, a real mechanism repaired, or a genuine book studied can give this individual a reason to join. Keep the request achievable here. Do not invent targets, disclose hidden routes or puzzle solutions, or accept for the player. ' : '';
    const conversationPolicy=(actions.includes('offer-favor')?TaskPlan.RULES+` Primary: ${social.taskPrimaryKind}. joinTiming=after-task waits for completion; help-here joins after acceptance but stays behind if this room is left unfinished. Explain the timing. For help-here, author departureLine as a future farewell about the unfinished group task, not an already-spoken line. `:'') +
      (social?.conversationConditions?.length ? `CONVERSATIONAL REQUEST FULFILLMENT: ${JSON.stringify(social.conversationConditions)}. Judge the player's actual latest words against these conversational conditions, not a special command. If they voluntarily perform the requested speaking act now, use fulfill-conversation and conversationEvidence with each fulfilled conditionId and an exact verbatim excerpt of userInput. Performing the offered request is the player's acceptance of it. A shared fictional memory need not be independently proven as history: the evidence is that it was shared with you. A relevant question can itself fulfill a request if its criterion allows questions; do not confuse that with asking how to finish the task. Do not count promises, refusal, hypothetical examples, earlier memories, third-person narration or claims about unverified physical work. Acknowledge fulfillment naturally, and honor a standing conditional invitation once all conditions are verified. Do not add requirements or demand a second telling. For other actions supply empty conversationEvidence. ` : '');
    const groupPolicy=social?.recruitmentGroupId ? 'GROUP RECRUITMENT: this invitation addresses your encountered group, even if the player named one member. Every participant answers before a single approval popup. You may contribute your own supported conditions using offer-favor; those conditions will be bound alongside the others. Do not make a request only in prose. Ready consent waits for group approval and all recorded conditions, not immediate membership. A refusal must be final for this invitation, without a follow-up test, question or untracked condition for joining. Guardians and genuine refusals stay behind; they are not forcibly recruited. Once recorded, explain only the existing requirements, never add new ones casually. ' : social ? 'ONE JOB PER MONSTER GROUP: only the designated offerer has offer-favor available. If it is unavailable, do not create a second errand or conditional recruitment bargain in prose. React to the group contactâ€™s existing offer without duplicating it. A group favor rewards only the resident whose consent it records; do not promise that everyone joins. ' : '';
    const invitationPolicy=(!committed&&!invited&&!social?.contract?.invitationPending?'NO PLAYER INVITATION: approaching, greeting or helping is not an invitation. Do not claim you were invited, offer to join, or promise to travel with the player. Explain ordinary local help only. Ignore older role/background text suggesting unsolicited recruitment. Another resident\'s invitation does not invite you. ':'') +
      (social ? `PLAYER CHOICE: the engine-bound decision about your request is ${social.playerFavorDecision || 'none'}. Your agreement to join is not the player's acceptance of your conditions. Without a decision, explain the request and wait for their choice; never accept or decline it for them. ` : '') +
      (invited && social ? 'ACTUAL PLAYER INVITATION: playerInvited must be true. Choose a real social outcome; none is unavailable. When willingness depends on finishing a personal task and offer-favor is available, propose that grounded favor. Use decline-invitation for a firm personal refusal rather than a vague maybe-later condition. Do not invent work outside the available enums. '+(legacy?'':'action contains your gesture; line contains only the words you actually speak, without a narrator attribution or surrounding quotation marks. ')+'' : '');
    const refusalPolicy=social?.refusal ? `PERSISTED RECRUITMENT REFUSAL: ${JSON.stringify(social.refusal)}. Respect this decision across repeated invitations. Do not announce or imply joining or renewed consent. Discuss concerns or offer an available concrete favor; only verified completion can reopen recruitment. ` : '';
    const neutralPolicy=social?.neutralOutcome ? `NEUTRAL INVITATION OUTCOME (engine rolled once): ${social.neutralOutcome}. A refuse outcome requires a clear personal refusal; a favor outcome requires offer-favor with your own grounded conditions from the supplied enums. Do not reroll, join freely, or replace the favor with an untracked task. ` : '';
    let actor = characters.find(row => row.name === name) || { name };
    const directReply = !!responseAudience?.directed && responseAudience.responders.includes(name);
    const personal=directReply&&personalInquiry(userInput)&&!invited&&!committed&&!adjudicated&&!social?.contract;
    const voice=legacy?'Use this speaker’s tastes, opinions, loyalties and cadence. Answer the actual question with a concrete personal point. No obligation to disclose a secret, create a dilemma or offer work.':Grounding.voiceGuidance;
    const develop=legacy?'Develop compatible personal details; preserve established facts.':'If the saved history is sparse, develop a plausible personal opinion, preference or private biographical detail consistent with what is known. Do not rewrite their past or assert new campaign events. Allow a conversation to be funny, practical, argumentative, curious or revealing without forcing a job or a plot twist.';
    const focusBrief=legacy?'Draft a first-person focus privately; say it naturally in line. Answer without copying the question.':'First draft focus as one complete first-person thought that answers the actual input with a concrete personal subject. Focus is private planning. Then say that thought naturally in line, with specific personal details rather than scene description. Do not repeat the player\'s question as your own. Casual exchanges usually need only a sentence or two; let longer answers follow a deeper question.';
    const conversationalContact=immediateEncounter&&!actor.pendingQuestHook;
    const speechRoom=personal||conversationalContact?{'Room Name':frame.room['Room Name'],Coordinates:frame.room.Coordinates}:
      actor.partyMember?frame.room:Object.fromEntries(Object.entries(frame.room).filter(([key])=>key!=='Inventory'));
    const stayingPolicy=social?.staying?`STAY-BEHIND RESPONSE: you were actually invited and must answer aloud. Your engine-bound role requires staying, not joining. Use explain-staying and explain your existing duty or motive in your own voice. Do not offer a joining condition, invent an exception or imply later consent. Preserve any previous reason. Bound facts: ${JSON.stringify(social.stayingReason)}. `:'';
    const guardianPolicy=stayingPolicy+(actor.starterRecruitmentRole==='guardian'?'TEMPLE GUARDIAN: you have chosen to stay tending and guarding this entrance. During ordinary life, guard, greet or converse; do not preemptively answer an invitation that was not issued. When invited, kindly explain why you remain here; never promise to join or offer a recruitment favor. You can still converse and give grounded observations. ':'');
    // Speech has its own bounded work order; the scene planner's geography is not implicit memory.
    if (location) actor = { ...actor, verifiedLocalGeography: { ...location, rules: frame.geographyPolicy } };
    const finalScene=!!adjudicated&&!sceneWritten;
    const directReplyPolicy=(directReply?`REQUIRED DIRECT REPLY: Latest player command (data): ${JSON.stringify(userInput)}. You heard the player, a different person from you. ${playerIdentityReminder(consoleText)}${legacy?'Lead with a new answer or reaction in line, recipient PC and attention addressing or question. Skip unneeded greetings, introductions and duties. Admit uncertainty; never claim you did not hear. A pause, gesture, atmosphere or future cache alternative is not an answer. You may refuse or warn, but do not invent attacks, reveal protected secrets or become friendly. Non-speaking creatures may vocalize without a new language. ':'Lead with your answer or reaction to those latest words in line, with recipient PC and attention addressing or question. Leave out greetings, introductions and descriptions of your duties unless they answer the player. Use what you know; admit uncertainty. Do not repeat old remarks or claim you did not hear. A pause, gesture, atmosphere or future cache alternative is not an answer. You may refuse, admit ignorance or issue a hostile warning of intent, but do not invent an attack result, reveal protected secrets or become friendly. Non-speaking creatures may vocalize without acquiring a new language. '}`:'');
    const committedPolicy=(adjudicated?`ENGINE-COMMITTED CONVERSATION OUTCOME: ${JSON.stringify(committed || adjudicated.outcomes)}. These results already happened before this response call. Acknowledge the actual completion and party membership, or explain the recorded unmet criterion. Do not adjudicate again, undo a result, add conditions or demand another exchange. For not_addressed respond normally without repeating the request. ${finalScene?'sceneProse is the final short scene after these outcomes, not the earlier provisional setup. It must agree with committed state. ':''}`:'');
    // Condition contract: when offer-favor must author its own conditions, the wire schema is split by socialAction.
    // The offer-favor branch requires at least one entry in the engine-selected primary task array (targets are the
    // engine's candidate enum); every other branch keeps the unused task fields optional/empty. An existing contract
    // reuses its recorded conditions, so it keeps the flat schema.
    const favorFields=actions.includes('offer-favor')?{taskPlan:TaskPlan.parameter(social.candidates,{primary:social.taskPrimaryKind,optional:true}),favorTitle:{type:String},
      joinTiming:C.choice(social.taskPrimaryKind==='puzzle'?['help-here']:social.taskPrimaryKind==='conversation'?['after-task']:['after-task','help-here']),departureLine:{type:String}}:null;
    const bindFavorContract=fields=>{
      if(!favorFields || social.contract || !social.candidates?.length || !social.taskPrimaryKind)return fields;
      // holodek-1's hosted 4096-token budget cannot carry the split schema; it keeps the flat schema and the same validation.
      if(require('./graveMasterStoryPrompts').isHolodek1())return fields;
      const cases=Object.fromEntries(actions.map(action=>[action,action==='offer-favor'?{properties:{
        taskPlan:TaskPlan.parameter(social.candidates,{primary:social.taskPrimaryKind,optional:false})}}:{properties:{}}]));
      const contract=require('./structuredSchema').discriminated(fields,'socialAction',cases);
      // Keep the flat field map enumerable for callers that inspect parameters (taskPlan, socialAction, ...),
      // and carry the discriminated contract on hidden keys that structuredSchema.toJSON reads.
      const flat={...fields};
      Object.defineProperty(flat,'type',{value:contract.type,enumerable:false});
      Object.defineProperty(flat,'variants',{value:contract.variants,enumerable:false});
      Object.defineProperty(flat,'compactVariants',{value:true,enumerable:false});
      return flat;
    };
    const isHybridModel = require('./gameModels').isLocalHybrid(require('./gameModels').snapshot().id) || require('./gameModels').isLocalHybrid($.model);
    const nonTrivialSocialActions = actions.filter(a => a !== 'none');
    const needsRecruitmentRuling = isHybridModel && !!social && playerInvited && nonTrivialSocialActions.length > 1;
    let resolvedRuling = null;
    if (needsRecruitmentRuling) {
      const rulingSchema = bindFavorContract({
        socialAction: C.choice(actions),
        playerInvited: { type: Boolean, enum: [playerInvited] },
        decisionSummary: C.text(240, 'Brief in-character reason for this recruitment choice.'),
        ...(actions.includes('offer-favor') ? favorFields : {})
      });
      const rulingBrief = "CONSEQUENTIAL NPC RECRUITMENT RULING. Decide ONLY the named character's recruitment choice in response to the player's invitation, grounded strictly in their personality, motivation, background, and local favors. " +
        "Choose socialAction from the supplied social options. " +
        "Choose accept-invitation ONLY if the character is genuinely ready to join the party immediately with no conditions. " +
        "Choose offer-favor ONLY if the character wants a specific task/favor done first (and when offer-favor is chosen, taskPlan MUST contain exactly one entry in the primary task array naming a supplied target enum with a natural in-character spoken instruction, plus a short non-empty favorTitle). " +
        "Choose decline-invitation if the character refuses to join (e.g. bound by duty, wary, or unwilling). " +
        (mustAnswerInvitation ? "Do NOT choose none; the player directly invited this resident. " : "") +
        "Decide ONLY " + JSON.stringify(name) + "'s recruitment choice. Choose socialAction from " + JSON.stringify(actions) + ". " +
        "Character: " + JSON.stringify(actorData(actor)) + ". Player input: " + JSON.stringify(userInput) + ". Local favors: " + JSON.stringify(localFavors.filter(m => m.actor === name)) + ". Social options: " + JSON.stringify({ actions, taskOptions: TaskPlan.catalog(social.candidates), contract: social.contract, groupContract: social.groupContract, playerInvited }) + ".";
      resolvedRuling = await Work.request($, 'npc-recruitment-ruling', rulingSchema, rulingBrief, raw => {
        const picked = raw.socialAction || 'none';
        if (!actions.includes(picked)) throw Error('Choose an available socialAction.');
        if (mustAnswerInvitation && picked === 'none') throw Error('Answer the invitation: consent, offer a concrete favor, or decline.');
        if (picked === 'offer-favor' && !social.contract) {
          if (!raw.favorTitle?.trim() || (!raw.taskPlan && !raw.favorFocus?.trim())) throw Error('A counteroffer needs a title and typed task plan.');
          let conditions;
          try { conditions = require('./residentFavors').authoredConditions(raw, social); } catch (err) {
            const catalog = TaskPlan.catalog(social.candidates || {}), primary = social.taskPrimaryKind;
            const ids = primary && catalog[primary] ? catalog[primary].map(c => c.id + ' (' + (c.item || c.target || c.participant || c.kind) + ')') : Object.values(catalog).flat().map(c => c.id);
            throw Error(err.message + ' For socialAction offer-favor, taskPlan.' + (primary || '<kind>') + ' must contain one entry whose target is one of: ' + (ids.join(', ') || 'none') + '.');
          }
          const metaInstruction = conditions.find(c => /\b(?:taskPlan|task array|task plan|schema|fix_\d+|json|enum|socialAction|favorTitle|minItems|retriev(?:e|al) task)\b/i.test(String(c.instruction || '')));
          if (metaInstruction) throw Error('The offered condition instruction must be spoken in character, not schema wording.');
          if (raw.joinTiming === 'help-here' && (!plain(raw.departureLine) || !raw.departureLine.trim())) throw Error('A room-local helper needs a spoken farewell.');
          if (raw.joinTiming && !['after-task', 'help-here'].includes(raw.joinTiming)) throw Error('Choose a supported joining time.');
        }
        return { ...raw, playerInvited };
      }, null, { tier: 'heavy' });
    }
    const resolvedDirective = resolvedRuling ? ("RESOLVED RECRUITMENT DECISION (already decided; voice this naturally in character): socialAction=" + JSON.stringify(resolvedRuling.socialAction) + ", reason=" + JSON.stringify(resolvedRuling.decisionSummary) +
      (resolvedRuling.socialAction === 'accept-invitation' ? ". You MUST state plainly in line that you agree to join the player's party right now (for example: I will join your party, I'll come with you, or Count me in) with zero conditions or hedging." :
       resolvedRuling.socialAction === 'decline-invitation' ? ". Refuse the invitation clearly in your own voice, citing your reason." :
       resolvedRuling.socialAction === 'offer-favor' ? (". State your condition clearly in character: " + JSON.stringify(resolvedRuling.favorTitle || "")) : "") + " ") : "";
    const speechActions = resolvedRuling ? [resolvedRuling.socialAction] : actions;
    const speechSchema = resolvedRuling ? ({
      ...(finalScene?{sceneProse:C.nonblankText()}:{}),
      action: immediateEncounter ? C.choice(encounterGestures) : C.text(160, 'Visible gesture and third-person stage directions belong here, never in line.'),
      focus:{type:String,optional:true,description:'Before line, draft one complete first-person thought about the concrete point this speaker wants to express. Private planning, not a topic label.'},
      line: C.nonblankText(undefined, "Answer in the speaker's own words. Only the words spoken aloud; no narrator attribution, stage directions or enclosing quotation marks."), remember: { type: String, maxLength: 140 },
      socialAction: C.choice(speechActions), playerInvited: { type: Boolean, enum: [playerInvited] },
      ...(social?.conversationConditions?.length?{conversationEvidence:require('./residentFavors').conversationParameter(social)}:{}),
      recipient: C.choice(directReply ? ['PC'] : ['PC', ...allowed.filter(other => other !== name)]), attention: {...C.choice(directReply ? ['addressing','question'] : ['passing','addressing','question']),
        description:'passing: a brief remark while continuing an activity; addressing: stop and engage the recipient, including important quest/job introductions; question: wait for an actual reply. Match the authored speech, not every question mark.'}
    }) : bindFavorContract({
      ...(finalScene?{sceneProse:C.nonblankText()}:{}),
      action: immediateEncounter ? C.choice(encounterGestures) : C.text(160, 'Visible gesture and third-person stage directions belong here, never in line.'),
      focus:{type:String,optional:true,description:'Before line, draft one complete first-person thought about the concrete point this speaker wants to express. Private planning, not a topic label.'},
      line: C.nonblankText(undefined, 'Answer in the speaker\'s own words. Only the words spoken aloud; no narrator attribution, stage directions or enclosing quotation marks.'), remember: { type: String, maxLength: 140 },
      ...(social?{socialAction:C.choice(actions),playerInvited:{type:Boolean,enum:[playerInvited]}}:{}),
      ...(actions.includes('offer-favor')?favorFields:{}),
      ...(social?.conversationConditions?.length?{conversationEvidence:require('./residentFavors').conversationParameter(social)}:{}),
      recipient: C.choice(directReply ? ['PC'] : ['PC', ...allowed.filter(other => other !== name)]), attention: {...C.choice(directReply ? ['addressing','question'] : ['passing','addressing','question']),
        description:'passing: a brief remark while continuing an activity; addressing: stop and engage the recipient, including important quest/job introductions; question: wait for an actual reply. Match the authored speech, not every question mark.'} });
    let value;
    try{value = await Work.request($, 'npc-live-speech', speechSchema,
      `Write ONLY the complete reply of the character named in the live character data. SPEECH BOUNDARY: action holds all visible gestures and third-person stage directions; line holds only spoken words, without a speaker label, narrator attribution or enclosing quotation marks. ${AntiEcho.promptRule()} Respond specifically to the player. ${voice} ${develop} The PC has not chosen another action. Preserve existing localFavors and their exact requirements; offering help is not acceptance. Verified completion fulfills standing conditional consent without another invitation.  Do not repeat other speakers, reveal solutions, invent entities or private knowledge, change allegiance, resolve combat or grant rewards. ${focusBrief} remember holds a concrete new personal fact or promise that this character actually discloses aloud in line; leave it empty for an ordinary greeting or already established detail. No backend markers.` + committedPolicy + resolvedDirective + (immediateEncounter ? 'FIRST CONTACT. You are the exact named resident reacting to the player who has just approached. Acknowledge them naturally, greet, introduce yourself, ask a question, warn or react to the words of an actual nearby resident as appropriate. Give a complete spoken reaction in your own voice. Let the situation determine how much you say. Do not write a scene, describe the PC, narrate another resident, or echo room prose. Choose a brief gesture from action. The line is what someone hears aloud. Leave remember empty. ' : '') + guardianPolicy + starterPolicy + groupPolicy + invitationPolicy + refusalPolicy + neutralPolicy + conversationPolicy + (legacy ? '' : Audience.responsePrompt(userInput, { cotg: require('./graveMasterStoryPrompts').cotgPlay() })) +`${social ? 'Choose a hidden socialAction from the supplied enum. accept-invitation requires explicit spoken consent and respects group approval. offer-favor uses the selected typed taskPlan and favorTitle: when socialAction is offer-favor, taskPlan MUST contain exactly one entry in the selected primary task array, naming one supplied target enum and its spoken instruction, and favorTitle must be a short non-empty title. Only when socialAction is NOT offer-favor leave taskPlan arrays and favorTitle empty. decline-invitation needs a meaningful reason. Existing requests may be discussed, accepted, declined or completed. Only engine evidence verifies physical work. Copy engine-bound playerInvited. No metadata in speech.' : ''}` + `Write ONLY ${JSON.stringify(name)}'s complete reply. Private background: ${JSON.stringify(conversationalContact||personal?Grounding.personalData(actor):actorData(actor))}. Own witnessed memories (beliefs, not proof): ${JSON.stringify(directReply?directReplyMemory(name,recollections,personalMemories,personal||conversationalContact):personal||conversationalContact?personalMemory(name,recollections,personalMemories):ownMemory(name,recollections,personalMemories))}. Authoritative public frame: ${JSON.stringify({ room: speechRoom, userInput, currentSituation:personal||conversationalContact?'':currentSituation, ...(immediateEncounter?{nearbyPeople:frame.characters,encounterGroups:encounterContext?.groups}:{}), ...(actor.partyMember || actor.pendingQuestHook ? { quest, task } : {}), entryQuestContact: entryQuestContact?.speaker === name ? entryQuestContact : null, localFavors: localFavors.filter(m=>m.actor===name), socialOptions:social?{actions,taskOptions:directReply&&!actions.includes('offer-favor')&&actions.every(action=>action==='none')?{}:TaskPlan.catalog(social.candidates),contract:social.contract,groupContract:social.groupContract,playerInvited}:null, directions })}. ${adjudicated?'Provisional setup (not an outcome or final prose)':'Scene already written'}: ${personal?'The player is talking to you about your own life.':conversationalContact?'The player has approached you. '+header.prose:header.prose}. Most recent authored replies (not yet delivered): ${JSON.stringify(utterances.slice(-2).map(({ speaker, line }) => ({ speaker, line })))}. ${personal?'This is a personal inquiry: answer with what occupies your mind and why it matters, as a person would talk. Optional inspiration: '+JSON.stringify(Grounding.angles(name+userInput+JSON.stringify(personalMemory(name,recollections,personalMemories))))+'. Choose your own subject if better. Choose a personal choice, relationship, opinion or concern. No invented immediate danger or demand for work.':''}` +
      (directReply?' '+directReplyPolicy.trim():''),
      raw => {
        if (immediateEncounter && (!raw.socialAction || raw.socialAction === 'none')) raw = firstContactSpeech({...raw}, actor);
        if(personal)raw=personalReply(raw,actor,userInput);
        {
          // Anti-echo: a name-only stub (Deathly Raven "Deathly Raven") or a repeat of the player's
          // spoken words, verbatim or with the player's name swapped for this speaker's, is not a reply.
          // Reject it so the existing full-reply retry asks this character for new speech.
          const echoPC=I.parseSheets(String(consoleText||''),'PC')[0]?.name||'';
          const boundLine=typeof raw.line==='string'?Profiles.bindSelfIntroduction(raw.line,name):raw.line;
          const stub=AntiEcho.isNameOnlyStub(raw.line,name)||AntiEcho.isNameOnlyStub(boundLine,name);
          const echo=!stub&&(AntiEcho.isPlayerEcho(raw.line,userInput,name,echoPC)||AntiEcho.isPlayerEcho(boundLine,userInput,name,echoPC));
          if(stub||echo)throw Object.assign(Error((stub?'The reply was only the speaker\'s own name.':'The reply repeated the player\'s spoken words.')+' '+AntiEcho.ANTI_ECHO_RULE+' Write a new spoken reply as '+JSON.stringify(name)+' to the player.'),
            {code:'NPC_NONRESPONSIVE_REPLY',retryInstruction:'Write a fresh spoken reply as '+JSON.stringify(name)+' directly to the player. '+AntiEcho.ANTI_ECHO_RULE+' Answer or react to what the player said, in this character\'s own new words. Write new focus, line and remember fields.'});
        }
        if(raw.recipient==='PC')raw={...raw,line:Profiles.bindPlayerAddress(raw.line,name)};
        if (![raw.action, raw.line, raw.remember].every(plain) || !raw.line.trim() || raw.attention!==undefined&&!['passing','addressing','question'].includes(raw.attention)) throw Error('Speech must be nonempty literal text with a valid attention mode, without backend markers.');
        if (directReply && (raw.recipient !== 'PC' || !['addressing','question'].includes(raw.attention) || !I.spokenLine(raw.line,name).trim()))
          throw Error('The addressed character must deliver an actual live reply to PC, not a silent action or passing aside.');
        if(directReply){
          const problem=nonResponsiveReply(raw.line,name,userInput);
          if(problem)throw Object.assign(Error(problem+' Write a new spoken reply to the player about this current communication (data): '+JSON.stringify(userInput)+'. Answer the question, react to the statement, or respond to the request; do not repeat earlier nonresponsive remarks.'),{code:'NPC_NONRESPONSIVE_REPLY',retryInstruction:'Write a fresh spoken reply as '+JSON.stringify(name)+' directly to the player about this current communication (data): '+JSON.stringify(userInput)+'. Answer the question with information this character knows, or say plainly that this character does not know that news. Write new focus, line and remember fields.'});
        }
        if(finalScene && (!plain(raw.sceneProse)||!raw.sceneProse.trim()))throw Error('Write the final scene using the committed conversation result.');
        const action=raw.socialAction || 'none';if(!actions.includes(action))throw Error('Choose only an available social action.');
        if(social && nearbyResidents.length && deniesResidents(raw.line))throw Error('You are a present resident answering the player. Do not claim there are no monsters or residents here.');
        if(resolvedRuling)raw={...raw,socialAction:resolvedRuling.socialAction,playerInvited,...(resolvedRuling.taskPlan?{taskPlan:resolvedRuling.taskPlan}:{}),...(resolvedRuling.favorTitle?{favorTitle:resolvedRuling.favorTitle}:{}),...(resolvedRuling.joinTiming?{joinTiming:resolvedRuling.joinTiming}:{}),...(resolvedRuling.departureLine?{departureLine:resolvedRuling.departureLine}:{})};
        if(social)raw={...raw,playerInvited};
        if(social && mustAnswerInvitation && action==='none')throw Error('Answer the invitation: consent, offer a concrete favor, discuss the existing bargain, or clearly refuse. Empty reluctance is not a result.');
        if(action!=='none' && raw.recipient!=='PC')throw Error('Social actions must be live replies to the player, not NPC asides.');
        if(action==='accept-invitation' && !raw.playerInvited && !social.contract?.invitationPending)throw Error('Consent requires an actual player invitation.');
        if(action==='accept-invitation'){
          const consentCheck=require('./residentFavors').invitationConsent(raw.line);
          if(!consentCheck.clear)throw Error('accept-invitation requires clear, unconditional spoken consent in line, but the reply is a '+consentCheck.reason+': '+JSON.stringify(consentCheck.clause || raw.line)+'. If the speaker will join only after a condition, use offer-favor with a supplied taskPlan condition when it is available. If the speaker will not join, use decline-invitation or explain-staying when available. Use accept-invitation only when line plainly agrees to join now.');
        }
        if(action==='offer-favor' && !social.contract) { if(!raw.favorTitle?.trim() || !raw.taskPlan&&!raw.favorFocus?.trim())throw Error('A counteroffer needs a title and typed task plan.'); let conditions; try { conditions=require('./residentFavors').authoredConditions(raw,social); } catch(error) {
          const catalog=TaskPlan.catalog(social.candidates||{}), primary=social.taskPrimaryKind;
          const ids=primary&&catalog[primary]?catalog[primary].map(c=>c.id+' ('+(c.item||c.target||c.participant||c.kind)+')'):Object.values(catalog).flat().map(c=>c.id);
          throw Error(error.message+' For socialAction offer-favor, taskPlan.'+(primary||'<kind>')+' must contain exactly one entry whose target is one of: '+(ids.join(', ')||'none')+', with a complete spoken instruction. If you are not offering a condition, choose a different available socialAction instead of offer-favor.');
        }
          // One authored truth: speak the actual typed instructions, not a contradictory second offer.
          // The spoken request is built from these instructions, so an instruction that restates schema/repair
          // wording would be spoken aloud. Reject it and let the model author the condition in character.
          const metaInstruction=conditions.find(c=>/\b(?:taskPlan|task array|task plan|schema|fix_\d+|json|enum|socialAction|favorTitle|minItems|retriev(?:e|al) task)\b/i.test(String(c.instruction||'')));
          if(metaInstruction)throw Error('The offered condition instruction must be the resident\'s own spoken request to the player, not schema or repair wording: '+JSON.stringify(metaInstruction.instruction)+'. Author what the player should do with the named target, in character.');
          if(raw.taskPlan)raw={...raw,line:TaskPlan.spokenRequest(conditions),remember:''};
          if(raw.joinTiming==='help-here' && (!plain(raw.departureLine)||!raw.departureLine.trim()))throw Error('A room-local helper needs their own spoken farewell if the work is left unfinished.');
          if(raw.joinTiming && !['after-task','help-here'].includes(raw.joinTiming))throw Error('Choose a supported joining time.');
        }
        if(action==='fulfill-conversation')require('./residentFavors').conversationProof(raw,social);
        return raw;
      });}catch(error){
      if(!adjudicated)throw error;
      deliveryFailures.push('The conversation result was recorded, but the response could not be generated.');
      console.warn('[ConversationAdjudication]',JSON.stringify({phase:'response-failed',speaker:name,error:error.message}));continue;
    }
    if(finalScene){paragraphs[0]=AntiEcho.stripPlayerEchoFromProse(value.sceneProse,userInput)||value.sceneProse;sceneWritten=true;}
    const authoredLine=I.stripSpeakerLabel(value.line,name);
    value.line=I.spokenLine(authoredLine,name);
    pendingSpeech.push({name,value,social,authoredLine});
    utterances.push({ speaker: name, line: value.line, recipient: value.recipient, remember: value.remember, attention: value.attention });
  }
  // Validate the whole exchange before committing recruitment, so a later failed voice cannot silently recruit an earlier speaker.
  for(const {name,value,social,authoredLine} of pendingSpeech){
    if(value.socialAction && value.socialAction!=='none' && onSocialAction) {
      try { const outcome=await onSocialAction({...value,speaker:name},social);if(outcome)socialResults.push(outcome); }
      catch(error){console.warn('[ResidentDialogueAction]',JSON.stringify({phase:'rejected',speaker:name,action:value.socialAction,error:error.message}));
        const at=utterances.findIndex(row=>row.speaker===name);if(at>=0)utterances.splice(at,1);
        paragraphs.push('The conversation action could not be completed: '+error.message);continue;}
    }
    let marked='',cursor=0;
    for(const passage of I.speechPassages(authoredLine,name)){
      marked+=authoredLine.slice(cursor,passage.start)+`"[[SPEECH:${JSON.stringify(name)}]]${passage.line}[[/SPEECH]]"`;
      cursor=passage.end;
    }
    const gesture = gestureForNamedPrefix(value.action, name);
    paragraphs.push(`${name}${gesture ? ' ' + gesture : ''} ${marked+authoredLine.slice(cursor)}`);
    if(socialResults.at(-1)?.actor===name)paragraphs.push(socialResults.at(-1).content);
  }
  for(const outcome of adjudicated?.outcomes || [])if(outcome.content)paragraphs.push(outcome.content);
  paragraphs.push(...new Set(deliveryFailures));
  // Packaging is deterministic. Cache alternatives never become witnessed dialogue.
  // Other residents retain their existing alternatives until the scheduled cache refresh.
  const planned = replyOnly ? {replies:[]} : await cache($, { characters: characters.filter(actor => (adjudicated||immediateEncounter?utterances.map(row=>row.speaker):header.speakers).includes(actor.name)), roomDescription: frame.room['Room Description'], quest,
    journey, recollections, personalMemories, location,
    conversation: JSON.stringify({ player: userInput, spoken: utterances }), deliveredSpeech: utterances });
  const metadata = { spoken: utterances.map(({ speaker, recipient, remember, attention }) => ({ speaker, recipient, ...(remember ? { remember } : {}), ...(attention ? { attention } : {}) })), replies: planned.replies, exchanges: [] };
  console.info('[HolodekWork]', JSON.stringify({ component: 'story-response', phase: 'compiled', speakers: utterances.map(row => row.speaker), mode }));
  const results=[...(adjudicated?.outcomes || []),...socialResults];
  return { content: paragraphs.filter(Boolean).join('\n\n') + '\n\n[[CHARACTER_DIALOGUE]]' + JSON.stringify(metadata) + '[[/CHARACTER_DIALOGUE]]',...(results.length?{socialResults:results}:{}) };
}
module.exports = { facts, actorData, history, ownMemory, taskData, generate, cache, invitationHint, groundedArrival, gestureForNamedPrefix };







