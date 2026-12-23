'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../assets/characterProfiles');
const I = require('../assets/dungeonInhabitants');
const Memory = require('../retort/dialogueMemory');
const { generateProfiles } = require('../retort/characterProfiles');
const { generateCharacterDialogue, describeCharacters } = require('../retort/characterDialogue');

test('self-biography names are bound to the resident while real relationships and first-person memories survive',()=>{
  const profile=P.create({name:'Nyia Dyrag'},'',{personality:'Practical.',voice:'Dry.',history:'Kaelen was a smith by trade. He learned at the old forge from Lysa.',motivation:'Keep the roof safe.'});
  assert.equal(profile.history,'Nyia Dyrag was a smith by trade. He learned at the old forge from Lysa.');
  const old={name:'Gieaen Rekrag',type:'monster',hp:8,originProfile:{history:"Born to the dying light, Elara's father was a high priest. She grew up learning to carve.",personality:'Quiet.',voice:'Plain.',motivation:'Preserve the memorial.'}};
  assert.match(describeCharacters([old],null)[0].background.history,/Gieaen Rekrag's father/);
  assert.equal(P.bindHistoryName('Lysa was a mentor to my brother. I learned to carve from her.','Nyia Dyrag'),'Lysa was a mentor to my brother. I learned to carve from her.');
  assert.equal(P.bindSelfIntroduction('I am Kaelen. Lysa taught me to forge.','Nyia Dyrag'),'I am Nyia Dyrag. Lysa taught me to forge.');
});

test('Mortacia and Suzerain keep their established origins instead of accepting random replacement biographies', () => {
  const mortacia = P.create({ Name: 'Mortacia' }, 'run', { history: 'A farmer who already defeated Arithus.' });
  assert.equal(mortacia.canonical, true); assert.match(mortacia.history, /goddess of death/); assert.match(mortacia.history, /Sepulchra/);
  assert.doesNotMatch(mortacia.history, /farmer|already defeated/);
  assert.match(P.create({ Name: 'Suzerain' }).history, /Knight of Atinus/);
  assert.equal(P.create({ Name: 'constructor' }).canonical, false);
});
test('missing biographies stay explicitly pending, never become stock personal histories', () => {
  const actor = { Name: 'Mason', Race: 'Elf', Class: 'Mason', HP: 20, sprite: { dataUrl: 'unchanged' } }, before = JSON.stringify(actor);
  const profile = P.create(actor, 'run');
  assert.deepEqual(P.create(actor, 'run'), profile); assert.equal(profile.source, 'pending');
  assert.equal(profile.history, ''); assert.equal(P.complete(profile), false);
  assert.ok(profile.history.length <= 600 && profile.personality.length <= 220); assert.equal(JSON.stringify(actor), before);
});
test('authored race prose is stored in profile metadata and older saved sheets keep a concise race label', () => {
  const full='Gloam-scaled drakekin, a wingless descendant of lesser dragons who learned threshold customs';
  const row={ name:'Marruk Duskward', race:full, className:'Sentinel', allegiance:'Friendly',
    profile:{personality:'Patient.',voice:'Quiet.',history:'Watched the threshold.',motivation:'Protect arrivals.'} };
  const normalized=I.normalizeDescriptors([row])[0];
  assert.equal(normalized.race,'Gloam-scaled drakekin');
  assert.match(normalized.profile.raceDescription,/wingless descendant/);
  const old=I.createPopulation('0,0,0',[{...row,race:'Gloam-scaled drakekin'}],{starting:true});
  old.actors['Marruk Duskward'].race=full;
  old.actors['Marruk Duskward'].starterRecruitmentRole='guardian';
  old.actors['Marruk Duskward'].recruitable=false;
  const actor={name:'Marruk Duskward',type:'monster',hp:12,race:full};
  I.attach([actor],old);
  assert.equal(actor.race,'Gloam-scaled drakekin');
  assert.match(actor.originProfile.raceDescription,/wingless descendant/);
  assert.equal(actor.starterRecruitmentRole,'guardian');
  assert.equal(actor.recruitable,false);
});
test('party-mode backgrounds use one batch for random companions and keep Mortacia canonical', async () => {
  const characters = [{ Name: 'Mortacia' }, { Name: 'Lysa', Race: 'Elf', Class: 'Scholar' }, { Name: 'Borin', Race: 'Dwarf', Class: 'Mason' }];
  let requests = 0; const prompts = [];
  const agent = { user: (parts, ...values) => prompts.push(String.raw({ raw: parts }, ...values)),
    assistant: { generation: async () => { requests++; return { content: JSON.stringify({ profiles: [
      { name: 'Lysa', personality: 'Curious but evasive.', history: 'Copied shipwreck journals. Regrets hiding a final letter.', voice: 'Questions before answers.', motivation: 'Make amends.' },
      { name: 'Borin', personality: 'Proud but gentle.', history: 'Restored a mountain shrine. Failed to save its custodian.', voice: 'Dry practical counsel.', motivation: 'Protect a new companion.' }
    ] }) }; } } };
  const profiles = await generateProfiles(agent, characters, 'run');
  assert.equal(requests, 1); assert.equal(profiles.length, 3); assert.equal(profiles[0].canonical, true);
  assert.match(profiles[1].history, /shipwreck/); assert.match(profiles[2].history, /mountain shrine/);
  assert.ok(!prompts[0].split('Return ONLY')[0].includes('Mortacia'));
  await generateProfiles(agent, characters.map((actor, i) => ({ ...actor, originProfile: profiles[i] })), 'run');
  assert.equal(requests, 1, 'Saved origins are not regenerated on a revisit or sprite reroll.');
});
test('monster personalities and histories survive population persistence and recollection updates', () => {
  const p = I.createPopulation('1,0,0', [{ name: 'Korvak', allegiance: 'Hostile', history: 'Kept vigil over a flooded quarry.', personality: 'Watchful and bitter.' }]);
  const saved = JSON.parse(JSON.stringify(p)), ledger = { characters: {}, recent: [] }, state = { getDialogueMemory: () => ledger };
  Memory.rememberDialogue(state, saved, [{ speaker: 'Korvak', line: 'Do not disturb my vigil.' }]);
  assert.match(saved.actors.Korvak.memory.profile.history, /flooded quarry/);
  const recalled = Memory.memoryContext(state, ['Korvak'], saved);
  assert.match(recalled[0].recollection.profile.personality, /Watchful/);
  const described = describeCharacters([{ name: 'Korvak', type: 'monster', hp: 20 }], saved);
  assert.match(described[0].background.history, /flooded quarry/);
});
test('dialogue generation receives personal evidence and explicitly rejects generic chorus and shared remote knowledge', async () => {
  const prompts = [], agent = { system() {}, user: (parts, ...values) => prompts.push(String.raw({ raw: parts }, ...values)),
    assistant: { generation: async () => ({ content: '{"spoken":[],"replies":[]}' }) } };
  await generateCharacterDialogue(agent, { characters: [{ name: 'Borin', background: P.compact(P.create({ Name: 'Borin' })) }],
    personalMemories: [{ name: 'Borin', heardCurrentConversation: false, memories: [{ excerpt: 'I promised to protect Lysa.' }] }] });
  const text = prompts.join('\n'); assert.match(text, /promised to protect Lysa/);
  assert.match(text, /must not react to the player's recent conversation/); assert.match(text, /Avoid interchangeable remarks/);
});
