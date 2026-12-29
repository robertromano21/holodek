'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), Items = require('../retort/itemAuthoring');
const item = changes => ({ name: 'bronze knife', type: 'weapon', attack_modifier: 3, damage_modifier: 4, ac: 0, magic: 0,
  description: 'A short bronze blade with a woven grip.', consumable_kind: 'none', ...changes });
test('portable items use the same exact modifier enums as generated room objects, not SRD mechanics', () => {
  const value = Items.validate({ items: [item()] }, { count: 1 })[0]; assert.equal(value.item_source, Items.SOURCE);
  for (const changes of [{ damage_modifier: 2 }, { attack_modifier: 1 }, { ac: 4 }, { damage_dice: '1d6' },
    { price_silver: 10 }, { description: 'Deals 1d6 damage.' }, { name: '{"name":"bronze knife"}' }])
    assert.throws(() => Items.validate({ items: [item(changes)] }, { count: 1 }));
});
test('repeated item names are accepted as written, and ordinary items cannot mint a reserved boss key', () => {
  const twins = Items.validate({ items: [item(), item()] }, { count: 2, excluded: [item().name] });
  assert.equal(twins.length, 2); assert.equal(twins[0].name, twins[1].name, 'a repeated name is kept, not rejected or renamed');
  assert.throws(() => Items.validate({ items: [item({ name: 'vault seal key abcdefabcdef' })] }, { count: 1 }), /reserved/);
});
test('genre-appropriate medicine shares the engine healing rules without a compulsory potion name', () => {
  const value = Items.validate({ items: [item({ name: 'sterile repair ampoule', type: 'other', attack_modifier: 0,
    damage_modifier: 0, magic: 7, consumable_kind: 'healing', description: 'A sealed ampoule of clotting gel.' })] }, { count: 1, healingOnly: true })[0];
  assert.equal(value.magic, 7); assert.equal(value.consumable_kind, 'healing');
});
test('catalog suggestions contain names and types only, never damage dice, prices or imported modifiers', () => {
  for (const genre of ['fantasy', 'dark-fantasy', 'cyberpunk', 'sci-fi']) for (const row of Items.references({ genres: [genre] }))
    assert.deepEqual(Object.keys(row).sort(), ['name', 'type']);
});
test('one item batch writes its own descriptions and receives the supplied genre rather than canonical campaign lore', async () => {
  const messages = []; let calls = 0;
  const agent = { user: async text => messages.push(text), assistant: { generation: async () => { calls++; return { content: JSON.stringify({ items: [item()] }) }; } } };
  const world = require('./fixtures/authored-world.cjs')('cyberpunk'); world.kind = 'homebrew';
  const result = await Items.generate(agent, { count: 1, roomName: 'Supply Counter', roomDescription: 'A clinic supply counter.', world, random:()=>0 });
  assert.equal(calls, 1); assert.equal(result[0].description, item().description);
  assert.doesNotMatch(messages.join('\n'), /Tartarus|Mortacia|Arithus/);
});

test('ordinary item categories restore the original independent equal 25 percent odds',()=>{
  const totals={weapon:0,armor:0,shield:0,other:0};
  for(let i=0;i<10000;i++)totals[Items.selectTypes(1,{random:()=>(i+.5)/10000})[0]]++;
  assert.deepEqual(totals,{weapon:2500,armor:2500,shield:2500,other:2500});
  let i=0;assert.deepEqual(Items.selectTypes(4,{random:()=>[0,.25,.5,.75][i++]}),Items.TYPES);
  assert.deepEqual(Items.selectTypes(3,{random:()=>.9}),['other','other','other'],'Independent rolls do not promise one of each category');
});

test('special healing and explicitly restricted equipment keep their required types',()=>{
  assert.deepEqual(Items.selectTypes(4,{healingOnly:true,random:()=>assert.fail('Healing stock must not roll weapon types')}),Array(4).fill('other'));
  assert.deepEqual(Items.selectTypes(3,{types:['weapon'],random:()=>.9}),Array(3).fill('weapon'));
  assert.throws(()=>Items.selectTypes(1,{types:['weapon'],healingOnly:true}),/other/);
});

test('the model cannot turn a selected weapon, armor or shield into an other object',()=>{
  for(const type of ['weapon','armor','shield'])assert.throws(()=>Items.validate({items:[item({type:'other'})]},
    {count:1,typePlan:[type]}),/engine-selected/);
});

test('a mixed batch authors all four rolled types in one call using the same game modifier rules',async()=>{
  let slot=0,calls=0;const messages=[];
  const agent={user:async text=>messages.push(text),assistant:{generation:async()=>{calls++;return{content:JSON.stringify({items:Items.TYPES.map((type,i)=>
    item({name:['bronze knife','leather coat','wooden shield','glass charm'][i],type}))})};}}};
  const result=await Items.generate(agent,{count:4,roomName:'Hall',random:()=>slot++/4});
  assert.equal(calls,1);assert.equal(slot,4);assert.deepEqual(result.map(item=>item.type),Items.TYPES);
  assert.ok(messages.some(text=>text.includes('Engine-selected item types')&&text.includes(JSON.stringify(Items.TYPES))));
});

test('classic room loot adds the original naming and modifier wording to the existing batch', async () => {
  const requests = [], prompts = [];
  const agent = { model: 'gpt-4.1-mini', user: async line => prompts.push(line), assistant: { generation: async request => {
    requests.push(request);
    return { content: JSON.stringify({ items: [
      item({ name: 'iron kris', type: 'weapon', description: 'A wavy blade with a bone grip.', attack_modifier: 3, damage_modifier: 4 }),
      item({ name: 'marrow salve', type: 'other', description: 'A clay pot packed with pale ointment.',
        attack_modifier: 0, damage_modifier: 0, ac: 0, magic: 6, consumable_kind: 'healing' })
    ] }) };
  } } };
  const loot = await Items.generate(agent, { count: 2, roomName: 'Court of Petitions', roomDescription: 'A temple where the dead make offerings.',
    room: {}, typePlan: ['weapon', 'other'] });
  assert.deepEqual(requests.map(request => request.component), ['portable-items']);
  assert.equal(requests[0].parameters.items.minItems, 2);
  assert.match(prompts.join('\n'), /portable object suitable for a fantasy, roleplaying adventure for the Court of Petitions/);
  assert.match(prompts.join('\n'), /A temple where the dead make offerings/);
  assert.match(prompts.join('\n'), /Provide the modifiers for each named object and its assigned type/);
  assert.deepEqual(loot.map(item => [item.name, item.attack_modifier, item.damage_modifier, item.magic, item.consumable_kind]), [
    ['iron kris', 3, 4, 0, undefined], ['marrow salve', 0, 0, 6, 'healing']
  ]);
});

test('generation retries cannot reroll equipment slots or silently accept an all-other response',async()=>{
  let calls=0,rolls=0;
  const agent={user:async()=>{},assistant:{generation:async()=>{calls++;return{content:JSON.stringify({items:[item({type:'other'})]})};}}};
  await assert.rejects(Items.generate(agent,{count:1,random:()=>{rolls++;return 0;}}),/engine-selected/);
  assert.ok(calls>1);assert.equal(rolls,1);
});

for (const model of ['qwen3.5-9b','qwen3.5-4b','qwen3.5-2b','qwen3.5-0.8b','qwen3.5-hybrid','dory2.0-4b','minicpm5-2b']) test(`${model} equipment uses per-slot mechanics so incompatible healing labels cannot invalidate room loot`, async () => {
  const Models = require('../retort/gameModels'), previous = Models.current().id;
  Models.restore(model);
  try {
    const calls = [];
    const agent = { user() {}, assistant: { generation: async options => {
      calls.push(options.parameters);
      return { content: JSON.stringify({
        item_0_shield: { name:'oak shield', description:'A worn oaken shield.', attack_modifier:0, damage_modifier:0, ac:1, magic:2 },
        item_1_armor: { name:'leather greave', description:'A leather greave.', attack_modifier:0, damage_modifier:0, ac:2, magic:0 },
        item_2_other: { name:'healing salve', description:'A jar of herb salve.', attack_modifier:3, damage_modifier:4, ac:1, magic:2, healing_hp:7 }
      }) };
    } } };
    const result = await Items.generate(agent, { count:3,typePlan:['shield','armor','other'] });
    assert.equal(calls.length,1);
    assert.equal(calls[0].item_0_shield.type.healing_hp,undefined);
    assert.deepEqual(calls[0].item_0_shield.type.attack_modifier.enum,[0,3,4,5]);
    assert.deepEqual(calls[0].item_0_shield.type.damage_modifier.enum,[0,4,5,6]);
    assert.deepEqual(calls[0].item_0_shield.type.ac.enum,[0,1,2]);
    assert.deepEqual(calls[0].item_0_shield.type.magic.enum,[0,1,2,3]);
    assert.deepEqual(result.map(i=>i.type),['shield','armor','other']);
    assert.equal(result[0].magic,2);assert.equal(result[0].consumable_kind,undefined);
    assert.deepEqual([result[2].attack_modifier,result[2].damage_modifier,result[2].ac,result[2].magic,result[2].consumable_kind],[0,0,0,7,'healing']);
  } finally { Models.restore(previous); }
});

test('local duplicate secret chamber loot repairs only its name and retains the original slots', async () => {
  const Models = require('../retort/gameModels'), previous = Models.current().id;
  Models.restore('qwen3.5-4b');
  try {
    const calls=[];
    const row = name => ({name,description:'A bronze disk.',attack_modifier:0,damage_modifier:0,ac:0,magic:1,healing_hp:0});
    const agent={user(){},assistant:{generation:async options=>{calls.push(options.parameters);return{content:JSON.stringify(calls.length===1?
      {item_0_other:row('bronze disk'),item_1_other:row('bronze disk')}:{fix_0:'moon disk'})};}}};
    const value=await Items.generate(agent,{count:2,typePlan:['other','other'],distinctNames:true});
    assert.deepEqual(Object.keys(calls[1]),['fix_0']);
    assert.deepEqual(value.map(i=>i.name),['bronze disk','moon disk']);
    assert.ok(value.every(i=>i.magic===1));
  }finally{Models.restore(previous);}
});

test('hosted healing items apply engine-owned zero equipment modifiers on the first answer',async()=>{
  const Models=require('../retort/gameModels'),previous=Models.current().id;Models.restore('gpt-6-luna');
  try{
    let calls=0;
    const agent={user(){},assistant:{generation:async()=>{calls++;return{content:JSON.stringify({items:[item({
      name:'sealed breath vial',type:'other',consumable_kind:'healing',magic:7,attack_modifier:3,damage_modifier:4,ac:1,
      description:'A sealed glass vial of pale vapor.'
    })]})};}}};
    const [result]=await Items.generate(agent,{count:1,typePlan:['other']});
    assert.equal(calls,1);assert.deepEqual([result.attack_modifier,result.damage_modifier,result.ac,result.magic],[0,0,0,7]);
    assert.throws(()=>Items.validate({items:[item({name:'adjudication_work_order'})]},{count:1}),/portable item noun/);
  }finally{Models.restore(previous);}
});
