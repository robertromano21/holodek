'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const RoomDescription = require('../retort/roomDescription');
const target = { name: 'The Spring of Unburied Green', coordinates: '1,1,0', classification: { indoor: false, biome: 'ashland' } };

test('the creation order authorizes descriptive worldbuilding without replacing the Grave Master or mechanical state', () => {
  const prompt = RoomDescription.creationPrompt(target);
  assert.match(prompt, /The Spring of Unburied Green/);
  assert.match(prompt, /"coordinates":"1,1,0"/);
  assert.match(prompt, /"indoor":false/);
  assert.match(prompt, /complete Grave Master lore/);
  assert.match(prompt, /uninhabited placeholder.*not.*forbids creating/);
  assert.match(prompt, /do not invent portable objects, characters, exits/);
  assert.match(prompt, /historical or figurative/);
  assert.match(prompt, /do not verify whether its name was established/);
  assert.throws(() => RoomDescription.creationPrompt({ name: target.name }), /engine-registered/);
});

test('generation keeps existing prompt context and appends one scoped creation order', async () => {
  const messages = ['The original Grave Master lore.', 'The original creative room guidance.'], requests = [];
  const prose = 'Beneath the yellow sky, green seepage stains the ashland basalt. The old name recalls a spring long buried.';
  const agent = { user: async prompt => { messages.push(prompt); }, assistant: { generation: async options => {
    requests.push(options); return { content: prose };
  } } };
  assert.equal(await RoomDescription.generate(agent, target), prose);
  assert.deepEqual(messages.slice(0, 2), ['The original Grave Master lore.', 'The original creative room guidance.']);
  assert.equal(messages.length, 3); assert.match(messages[2], /^ROOM DESCRIPTION CREATION WORK ORDER/);
  assert.equal(requests.length, 1);
  const source = fs.readFileSync(require.resolve('../retort/retortWithUserInput'), 'utf8');
  const creation = source.indexOf('roomDescription = await RoomDescription.generate(');
  assert.ok(creation > 0);
  assert.ok(source.indexOf('roomDescriptionGenerated = true', creation) > creation);
});

test('meta-responses cannot silently become persistent room descriptions', () => {
  for (const content of ['', 'I cannot establish that room.', 'I can\u2019t describe this place.',
    "I can't establish that location.", 'As an AI, I cannot verify that.', 'Please choose your character.']) {
    assert.throws(() => RoomDescription.validate(content), /No description was committed/);
  }
  assert.equal(RoomDescription.validate('An inscription reads, "I cannot forget."\n\nThe basalt is green.'),
    'An inscription reads, "I cannot forget." The basalt is green.');
});

test('Qwen room descriptions receive a compact isolated work order with the authoritative interior constraint', async t => {
  const models=require('../retort/gameModels'),prior=models.current().id,Work=require('../retort/holodekRoomWork'),old=Work.request;
  t.after(()=>{models.restore(prior);Work.request=old;});
  const calls=[];
  Work.request=async(_$,component,parameters,prompt,validate)=>{
    calls.push(component);assert.match(prompt,/INDOOR: the observer is INSIDE a roofed enclosed space/);
    assert.match(prompt,/No people, dialogue, items, new exits or rewards/);
    return validate({description:'A stone vault covers the chamber.'});
  };
  for(const id of ['qwen3.5-9b','qwen3.5-4b','qwen3.5-2b','qwen3.5-hybrid']){
    models.restore(id);
    assert.equal(await RoomDescription.generate({},{name:'Ruined Temple Entrance',coordinates:'0,0,0',classification:{indoor:true,biome:'temple'}}),'A stone vault covers the chamber.');
  }
  assert.equal(calls.length,4);
});

test('all real branch-capable models receive the shared room prose contract',async()=>{
  const M=require('../retort/gameModels'),previous=M.current().id,Work=require('../retort/holodekRoomWork');
  try{
    for(const id of ['gpt-6-luna','grok-4.20-0309-non-reasoning','qwen3.5-2b']){
      M.restore(id);
      let calls=0;const agent={user(){},run:async fn=>fn(agent),assistant:{generation:async opts=>{
        calls++;assert.ok(opts.parameters.description);
        return {content:JSON.stringify({description:'The roofed chapel contains a basalt vault and a worn relief of its old funerary procession.'})};
      }}};
      assert.match(await RoomDescription.generate(agent,{...target,classification:{indoor:true,biome:'temple'}}),/vault/);
      assert.equal(calls,1);
    }
    assert.throws(()=>RoomDescription.validate('ADJUDICATION WORK ORDER. Generate room.'),/No description was committed/);
    assert.match(Work.creativeGuidance('quest'),/meaningful reason/);
  }finally{M.restore(previous);}
});

test('4B and 2B local models receive Luna full vivid room-description formula instead of a stripped stub', t => {
  const models = require('../retort/gameModels'), prior = models.current().id;
  t.after(() => models.restore(prior));
  for (const id of ['qwen3.5-4b', 'qwen3.5-2b', 'qwen3.5-hybrid']) {
    models.restore(id);
    const prompt = RoomDescription.creationPrompt({ name: 'Ruined Temple Entrance', coordinates: '0,0,0', classification: { indoor: true, biome: 'temple' } });
    assert.match(prompt, /complete Grave Master lore/);
    assert.match(prompt, /INDOOR: the observer is INSIDE a roofed enclosed space/);
    assert.match(prompt, /sculptural, and surface-ornament detail/);
  }
});
