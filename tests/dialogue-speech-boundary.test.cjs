'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const I=require('../assets/dungeonInhabitants'),Narration=require('../retort/holodekNarration'),Work=require('../retort/holodekRoomWork');
const name='Orvek Flintwake';
const mixed='\u201cThat last name you recited\u2014\u201d Orvek\u2019s voice comes softly, with a pause as the stone\u2019s answer dies away. '+
  '\u201cI know the cadence around it, not the soul behind it. The funeral rhythm breaks just before the name, as if later voices were laid over the original.\u201d '+
  'He withdraws his hand from the pillar. \u201cI can compare it with the next section of the wall, if you\u2019d like. I won\u2019t claim the rhythm tells us who had the right to mourn.\u201d';
const expected='That last name you recited\u2014 I know the cadence around it, not the soul behind it. The funeral rhythm breaks just before the name, '+
  'as if later voices were laid over the original. I can compare it with the next section of the wall, if you\u2019d like. I won\u2019t claim the rhythm tells us who had the right to mourn.';

test('the logged Orvek reply separates all three spoken passages without losing their order',()=>{
  const passages=I.speechPassages(mixed,name);
  assert.equal(passages.length,3);assert.ok(passages.every(p=>p.quoted));
  assert.equal(I.spokenLine(mixed,name),expected);
  for(const p of passages)assert.equal(mixed.slice(p.start+1,p.end-1).trim(),p.line);
});
for(const raw of [
  'I can compare the next section of the wall.',
  'I call that mark "the gate". Follow me.',
  '"Borrowed Silence" is just the name of the hall.',
  'They called it "unfinished", but I disagree.',
  '"No." I can give no other answer.',
  '"No." It is too late.',
  '"Wait." They will be here soon.',
  '"Never." He must stay here.',
  'He said "wait", but I chose to leave.',
  '"I call it "the gate". Follow me."',
  '\u201cWait. He withdraws his hand from the pillar.',
  '"Wait." He withdraws his hand. "An unfinished reply',
  'Don\u2019t mistake the pillars\u2019 marks for names.'
])test('ambiguous or ordinary speech remains intact: '+raw,()=>{
  assert.equal(I.spokenLine(raw,name),raw);
});
for(const raw of ['"I can help."',' \u201cI can help.\u201d '])test('a complete speech envelope is unwrapped: '+raw,()=>{
  assert.equal(I.spokenLine(raw,name),'I can help.');
});
test('straight quotes and explicit speaker attribution separate narration',()=>{
  assert.equal(I.spokenLine('Orvek says, "Wait here." He points to the door. "I will return."',name),'Wait here. I will return.');
  assert.equal(I.spokenLine('"Wait here," he says.',name),'Wait here,');
});
test('a bound speech label is removed without changing the character’s spoken introduction',()=>{
  const words='Hello, traveler. I am Arthus.';
  for(const raw of [`Arthus: "${words}"`,`Arthus: ${words}`,`"Arthus: "${words}""`,`\u201cArthus: ${words}\u201d`])
    assert.equal(I.spokenLine(raw,'Arthus'),words);
  assert.equal(I.spokenLine('Arthos: "I am Arthos."','Arthus'),'Arthos: "I am Arthos."');
  assert.equal(I.spokenLine('I know Arthus: he is a trader.','Arthus'),'I know Arthus: he is a trader.');
  const replies=I.sanitizeReplies([{speaker:'Arthus',lines:[`Arthus: "${words}"`]}],['Arthus']);
  assert.deepEqual(replies,[{speaker:'Arthus',lines:[words]}]);
});
test('a redundant label inside tagged or attributed speech does not survive in prose or subtitles',()=>{
  const words='The path is closed. I am Arthos.';
  const tagged=`Arthos folds their arms. "[[SPEECH:"Arthos"]]Arthos: "${words}"[[/SPEECH]]"`;
  const parsed=I.extractDialogue(tagged,['Arthos','Arthus']);
  assert.equal(parsed.content,`Arthos folds their arms. "${words}"`);
  assert.deepEqual(parsed.dialogue.map(row=>[row.speaker,row.line]),[['Arthos',words]]);
  const attributed=I.extractDialogue(`Arthos says, "Arthos: ${words}"`,['Arthos']);
  assert.equal(attributed.content,`Arthos says, "${words}"`);
  assert.equal(attributed.dialogue[0].line,words);
});
test('misspelled speech tags from the encounter log become attributed, quoted dialogue', () => {
  const lines = [
    ['Aetherian Voidwing', 'Look, the thread is thin.'],
    ['Veyra Moonwraith', 'I wish I could remember the color of the sky when I was not here.'],
    ['Marauder Storm Soul Anchor', 'If I were a bird, I would already have left.']
  ];
  const names = lines.map(([speaker]) => speaker);
  const raw = 'The three residents look up.\n\n' +
    lines.map(([speaker, line]) => `[[SPECH:${JSON.stringify(speaker)}]]${line}[[/SPECH]]`).join('\n\n') +
    '\n\n[[CHARACTER_DIALOGUE]]{"spoken":[],"replies":[],"exchanges":[]}[[/CHARACTER_DIALOGUE]]';
  const result = I.extractDialogue(raw, names, { audibleNames: names });
  assert.deepEqual(result.dialogue.map(({ speaker, line }) => [speaker, line]), lines);
  assert.equal(result.content, 'The three residents look up.\n\n' +
    lines.map(([speaker, line]) => `${speaker} says, "${line}"`).join('\n\n'));
  assert.deepEqual(result.dialogueProtocolWarnings, ['misspelled-speech-marker']);
});
test('repairing a speech marker still requires a known, audible speaker', () => {
  const raw = 'The room falls still.\n\n' +
    '[[SPECH:"Unlisted Voice"]]Unknown line.[[/SPECH]]\n\n' +
    '[[SPEECH:"Sella Venn"]]Inaudible line.[[/SPECH]]\n\n' +
    `[[SPECH:${JSON.stringify(name)}]]I can hear you.[[/SPEECH]]`;
  const result = I.extractDialogue(raw, [name, 'Sella Venn'], { audibleNames: [name] });
  assert.deepEqual(result.dialogue.map(({ speaker, line }) => [speaker, line]), [[name, 'I can hear you.']]);
  assert.equal(result.content, `The room falls still.\n\n${name} says, "I can hear you."`);
});
test('nested and escaped quotations inside spoken passages survive extraction',()=>{
  const nested='\u201cShe called it \u201cthe gate\u201d yesterday.\u201d He points. \u201cI agree.\u201d';
  assert.equal(I.spokenLine(nested,name),'She called it \u201cthe gate\u201d yesterday. I agree.');
  assert.equal(I.spokenLine('"She called it \\"the gate\\" yesterday." He points. "I agree."',name),
    'She called it \\"the gate\\" yesterday. I agree.');
});
test('legacy labelled mixed speech keeps narration in the log but not in subtitle/SID input',()=>{
  const raw=`${name} taps the stone. "[[SPEECH:${JSON.stringify(name)}]]${mixed}[[/SPEECH]]"`+
    '\n\n[[CHARACTER_DIALOGUE]]'+JSON.stringify({spoken:[{speaker:name,recipient:'PC',attention:'addressing',remember:'The cadence is familiar.'}]})+'[[/CHARACTER_DIALOGUE]]';
  const result=I.extractDialogue(raw,[name]);
  assert.match(result.content,/He withdraws his hand from the pillar/);
  assert.match(result.content,/voice comes softly/);assert.doesNotMatch(result.content,/\[\[/);
  assert.equal(result.dialogue.length,1);assert.equal(result.dialogue[0].line,expected);
  assert.equal(result.dialogue[0].attention,'addressing');assert.equal(result.dialogue[0].recipient,'PC');
  assert.equal(result.dialogue[0].remember,'The cadence is familiar.');
  assert.doesNotMatch(I.splitSpeech(result.dialogue[0].line).join(' '),/withdraws|voice comes/);
});
test('unknown speakers do not gain speech attribution through quoted extraction',()=>{
  const result=I.extractDialogue(`[[SPEECH:"Unknown"]]${mixed}[[/SPEECH]]`,[name]);
  assert.equal(result.dialogue.length,0);assert.match(result.content,/withdraws/);
});
test('silent scene hides dialogue metadata fused to the opening marker',()=>{
  const result=I.extractDialogue('She turns away.\n\n[[CHARACTER_DIALOGUE{"spoken":[],"replies":[],"exchanges":[]}]]',[name]);
  assert.equal(result.content,'She turns away.');
  assert.equal(result.dialogue.length,0);
});
test('reply alternatives, exchanges and legacy dialogue metadata receive the same speech-only treatment',()=>{
  assert.equal(I.sanitizeReplies([{speaker:name,lines:[mixed]}],[name])[0].lines[0],expected);
  const exchanges=I.sanitizeExchanges([{lines:[{speaker:name,line:mixed},{speaker:'Sella Venn',line:'I agree.'}]}],[name,'Sella Venn']);
  assert.equal(exchanges[0].lines[0].line,expected);
  const parsed=I.extractDialogue('[[CHARACTER_DIALOGUE]]'+JSON.stringify({spoken:[{speaker:name,line:mixed}]})+'[[/CHARACTER_DIALOGUE]]',[name]);
  assert.equal(parsed.dialogue[0].line,expected);
  assert.deepEqual(I.sanitizeReplies([{speaker:name,lines:[42,null]}],[name]),[]);
});
async function generate(line,{invite=false}={}){
  const original=Work.request,calls=[],commits=[];
  Work.request=async(_$,component,parameters,brief,validate)=>{
    calls.push({component,parameters,brief});
    const raw=component==='story-scene'?{prose:'The resident turns to listen.',speakers:[name],...(invite?{interaction:'recruitment'}:{})}:
      component==='npc-live-speech'?{action:'taps the stone.',line,remember:'',recipient:'PC',attention:'addressing',
        ...(invite?{socialAction:'accept-invitation',playerInvited:true,conditions:[],favorTitle:'',favorFocus:''}:{})}:
      {lines:[mixed,mixed]};
    return validate(raw);
  };
  try{
    const result=await Narration.generate({},{consoleText:'Room Name: Ruined Temple Entrance\nRoom Description: A roofed hall.',
      userInput:invite?'Please join us.':'What do you hear?',encounter:!invite,location:null,
      characters:[{name,partyMember:true}],audibleNames:[name],
      socialInteractions:invite?[{name,actions:['none','accept-invitation'],candidates:[]}]:[],
      onSocialAction:async value=>{commits.push(value);return null;}});
    return{result,calls,commits};
  }finally{Work.request=original;}
}
test('ordinary encounters get a universal speech boundary and compile mixed lines without another model call',async()=>{
  const {result,calls}=await generate(mixed);
  assert.equal(calls.length,3);
  const live=calls.find(c=>c.component==='npc-live-speech'),cache=calls.find(c=>c.component==='npc-reply-cache');
  assert.match(live.brief,/SPEECH BOUNDARY/);assert.match(live.parameters.line.description,/Only the words spoken aloud/);
  assert.match(live.parameters.action.description,/third-person stage directions/);
  assert.match(cache.brief,/without stage directions/);
  assert.doesNotMatch(cache.brief,/withdraws his hand|voice comes softly/);
  const parsed=I.extractDialogue(result.content,[name]);
  assert.equal(parsed.dialogue[0].line,expected);assert.match(parsed.content,/He withdraws his hand/);
  assert.equal((result.content.match(/\[\[SPEECH:/g)||[]).length,3);
  assert.equal(parsed.replies[0].lines[0],expected);
});
test('social actions receive only actual spoken consent while gestures stay visible',async()=>{
  const {result,commits}=await generate('"Yes, I will join you." He lowers his hand.',{invite:true});
  assert.equal(commits.length,1);assert.equal(commits[0].line,'Yes, I will join you.');
  assert.equal(commits[0].playerInvited,true);assert.equal(commits[0].socialAction,'accept-invitation');
  const parsed=I.extractDialogue(result.content,[name]);
  assert.equal(parsed.dialogue[0].line,'Yes, I will join you.');assert.match(parsed.content,/He lowers his hand/);
});
test('correct unquoted live speech still follows the normal labelled pipeline',async()=>{
  const {result}=await generate('I can compare the next section of the wall.');
  assert.equal(I.extractDialogue(result.content,[name]).dialogue[0].line,'I can compare the next section of the wall.');
});
test('the normal live speech compiler removes the redundant speaker label before packaging',async()=>{
  const {result}=await generate(`${name}: "I can help you."`);
  const parsed=I.extractDialogue(result.content,[name]);
  assert.equal(parsed.dialogue[0].line,'I can help you.');
  assert.match(parsed.content,/Orvek Flintwake taps the stone\. "I can help you\."/);
  assert.doesNotMatch(parsed.content,/Orvek Flintwake:/);
});
test('long authored speech is preserved without a length rejection, truncation or extra model request',async()=>{
  const long='I can help you compare the inscriptions. '.repeat(150).trim();
  const {result,calls}=await generate('"'+long+'" He lowers his hand.');
  assert.equal(calls.length,3);assert.equal(I.extractDialogue(result.content,[name]).dialogue[0].line,long);
});
