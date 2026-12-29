'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Tiles = require('../retort/customTileContract');
const S = require('../retort/structuredSchema'), T = require('../retort/modelTransport');

function tile(type) {
  return { type, spriteSpec: { profile: 'cylinder', depth: .7, heightRatio: .9, baseWidth: .4, gridWidth: .4,
    detail: { bandCount: 3, grooveCount: 6, grooveDepth: .2, taper: .1, baseHeight: .1, capHeight: .1,
      baseFlare: .1, capFlare: .1, wear: .3, chips: .1, cracks: .2, noise: .1, skin: 'none', skinStrength: 0,
      carving: 'none', accentColor: '#C9B27A', accentStrength: .35 } },
    procedure: { material: 'stone', program: [{ op: 'background', style: 'dark_radial' },
      { op: 'column', width: .35, height: .9, solidBase: true }] } };
}

test('custom tile schema exposes complete tiles and drawing operations', () => {
  const schema = T.strictSchema(S.toJSON(Tiles.parameters(['ash_pillar', 'bone_arch'])));
  assert.equal(schema.properties.tiles.type, 'array');
  const item = schema.properties.tiles.items;
  assert.deepEqual(Object.keys(item.properties), ['type', 'spriteSpec', 'procedure']);
  assert.ok(item.properties.spriteSpec.properties.detail.properties.accentColor);
  const program = item.properties.procedure.properties.program;
  assert.equal(program.type, 'array');
  assert.equal(program.items.anyOf.length, 18);
});

test('custom tiles preserve every required type and the existing stored shape', async () => {
  const required = ['ash_pillar', 'bone_arch', 'glass_spire', 'iron_gate', 'stone_steps'];
  const p = Tiles.parameters(required);
  assert.equal(p.tiles.minItems, 5);
  assert.equal(p.tiles.maxItems, 5);
  let calls = 0;
  const $ = { user: async () => {}, assistant: { generation: async options => {
    calls++;
    assert.equal(options.component, 'custom-tiles');
    assert.equal(options.strictParameters, true);
    return { content: JSON.stringify({ tiles: required.map(tile) }) };
  } } };
  const result = await Tiles.generate($, required);
  assert.equal(calls, 1);
  const stored = JSON.parse(result.content).tiles;
  assert.deepEqual(Object.keys(stored), ['tile1', 'tile2', 'tile3', 'tile4', 'tile5']);
  assert.deepEqual(Object.values(stored).map(t => t.type), required);
  assert.throws(() => Tiles.decode({ tiles: [tile('ash_pillar')] }, required), /Missing/);
  assert.throws(() => Tiles.decode({ tiles: [tile('ash_pillar'), tile('ash_pillar')] }, []), /distinct/);
});
