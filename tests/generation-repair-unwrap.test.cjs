
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../retort/generationRepair');
const S = { type: String };
const params = { signName: S, leadName: S, count: { type: Number }, tags: [S], detail: { type: { note: S, field_value: S } }, ink: { type: S, optional: true }, other: S };
function plan(candidate, paths) { return R.prepare(params, candidate, paths.map(path => ({ path, message: 'bad' }))); }

test('stringified envelope unwraps to the field value', () => {
  const p = plan({ signName: 'x!', leadName: 'y', other: 'o' }, ['$.signName', '$.leadName']);
  const out = R.apply(p, {
    fix_0: '{"field_path":"$.signName","field_value":"The Waning Anchor"}',
    fix_1: '{"field_path":"$.leadName","field_value":"Obsidian Shard"}',
  });
  assert.equal(out.signName, 'The Waning Anchor');
  assert.equal(out.leadName, 'Obsidian Shard');
});

test('malformed envelope fragments unwrap to the field value', () => {
  const p = plan({ signName: 'x!', leadName: 'y!', other: 'o' }, ['$.signName', '$.leadName']);
  const out = R.apply(p, {
    fix_0: 'field_path\":\"$.signName\", \"field_value\":\"The Waning Anchor\", \"fix_1\":... <placeholder>...</placeholder>',
    fix_1: 'field_path\":\"$.leadName\", field_value:\"Obsidian Shard Shard\"}',
  });
  assert.equal(out.signName, 'The Waning Anchor');
  assert.equal(out.leadName, 'Obsidian Shard Shard');
});

test('object envelopes unwrap for scalar targets', () => {
  const p = plan({ signName: 'x!', count: 0, other: 'o' }, ['$.signName', '$.count']);
  const out = R.apply(p, { fix_0: { path: '$.signName', value: 'The Waning Anchor' }, fix_1: { field: 'count', value: 4 } });
  assert.equal(out.signName, 'The Waning Anchor');
  assert.equal(out.count, 4);
});

test('normal values, objects, arrays and optional removal are unchanged', () => {
  const p = plan({ signName: 'x!', tags: ['a'], detail: { note: 'n', field_value: 'v' }, ink: 'i', other: 'o' }, ['$.signName', '$.tags', '$.detail', '$.ink']);
  const out = R.apply(p, { fix_0: 'Plain Name', fix_1: ['b', 'c'], fix_2: { note: 'm', field_value: 'w' } });
  assert.deepEqual(out, { signName: 'Plain Name', tags: ['b', 'c'], detail: { note: 'm', field_value: 'w' }, other: 'o' });
  const q = plan({ signName: 'x!', tags: ['a'], other: 'o' }, ['$.tags']);
  assert.deepEqual(R.apply(q, { fix_0: ['b'] }).tags, ['b']);
});

test('JSON-stringified object or array is parsed only when the schema expects it', () => {
  const p = plan({ tags: ['a'], signName: 'x', other: 'o' }, ['$.tags']);
  assert.deepEqual(R.apply(p, { fix_0: '["b","c"]' }).tags, ['b', 'c']);
  const q = plan({ tags: ['a'], signName: 'x', other: 'o' }, ['$.signName']);
  assert.equal(R.apply(q, { fix_0: '["b","c"]' }).signName, '["b","c"]');
});

test('a correction envelope containing an array is unwrapped while the target stays fixed', () => {
  const p = plan({ tags: ['a'], signName: 'keep', other: 'o' }, ['$.tags']);
  assert.deepEqual(R.apply(p, { fix_0: { path: '$.tags', value: ['b','c'] } }), {tags:['b','c'],signName:'keep',other:'o'});
});

test('huge rejected values are shortened only in the repair prompt echo', () => {
  const huge = 'z'.repeat(10477);
  const p = plan({ signName: huge, other: 'o' }, ['$.signName']);
  const text = JSON.stringify(R.instructions(p));
  assert.ok(text.length < 1500, 'prompt echo length ' + text.length);
  assert.match(text, /\[truncated \d+ chars\]/);
  assert.match(text, /Each fix_N property must hold ONLY the raw replacement value/);
  assert.equal(p.candidate.signName, huge);
  const small = plan({ signName: 'short', other: 'o' }, ['$.signName']);
  assert.equal(JSON.parse(JSON.stringify(R.instructions(small))).fixes[0].rejectedValue, '"short"');
});
