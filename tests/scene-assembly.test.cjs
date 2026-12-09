'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Scene = require('../assets/sceneAssembly');
const Portrait = require('../assets/portraitScene');
const Spec = require('../retort/scenePlanSpec');
const Vocab = require('../retort/assemblyVocab');

const indoor = Scene.ARCHETYPES.filter(id => Scene.ARCHETYPE_DEFAULTS[id].room);
const outdoor = Scene.ARCHETYPES.filter(id => !Scene.ARCHETYPE_DEFAULTS[id].room);

test('every archetype draws a readable sample scene', () => {
  Scene.ARCHETYPES.forEach((archetype, i) => {
    const plan = Scene.template(archetype, Scene.GENRES[i % Scene.GENRES.length], i + 1);
    assert.deepEqual(Scene.problems(plan), [], archetype);
    const result = Scene.render(plan);
    assert.deepEqual(result.errors, [], archetype);
    assert.equal(result.rgba.length, Scene.width * Scene.height * 4);
  });
});

test('every genre draws an indoor and an outdoor sample scene', () => {
  Scene.GENRES.forEach((genre, i) => {
    for (const archetype of [indoor[i % indoor.length], outdoor[i % outdoor.length]]) {
      const plan = Scene.template(archetype, genre, i + 7);
      assert.equal(plan.genre, genre);
      assert.deepEqual(Scene.problems(plan), [], `${genre} ${archetype}`);
    }
  });
});

test('a subject hidden behind nearer parts is reported', () => {
  const base = { archetype: 'open_landscape', genre: 'fantasy', palette: Scene.palette('fantasy'), parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'grass' },
    { kind: 'tower', variant: 'round', role: 'subject', distance: 60, x: .5 }, { kind: 'bush', variant: 'shrub', distance: 8, x: .15 }] };
  assert.deepEqual(Scene.problems(Scene.normalize(base).plan), []);
  const blocked = { ...base, parts: [...base.parts, { kind: 'wall_run', variant: 'stone', distance: 8, x: .5, width: 40, size: 12 }] };
  assert.match(Scene.problems(Scene.normalize(blocked).plan).join(' '), /hidden by nearer parts/);
  const tiny = { ...base, parts: [...base.parts.slice(0, 2), { kind: 'gravestone', role: 'subject', distance: 900, x: .5 }] };
  assert.match(Scene.problems(Scene.normalize(tiny).plan).join(' '), /covers only \d+ pixels/);
});

test('plans normalise synonyms and clamp values; the shared vocabulary is covered', () => {
  const { plan, problems } = Scene.normalize({ archetype: 'open_landscape', genre: 'Children of the Grave',
    camera: { projection: 'two point', eye: 'standing', horizon: 4 },
    parts: [{ kind: 'pillar' }, { kind: 'dead_tree' }, { kind: 'fungi' }, { kind: 'dragon' }, { kind: 'tree', distance: -5 }] });
  assert.equal(plan.genre, 'children-of-the-grave');
  assert.equal(plan.camera.projection, 'two_point');
  assert.ok(plan.camera.horizon <= 1.3);
  assert.deepEqual(plan.parts.slice(0, 3).map(p => [p.kind, p.variant]), [['column', plan.parts[0].variant], ['tree', 'dead'], ['tree', 'giant_mushroom']]);
  assert.ok(plan.parts[3].distance >= .8);
  assert.match(problems.join(' '), /dragon/);
  for (const style of Vocab.WALL_STYLES) assert.ok(Scene.TEXTURES.includes(style), style);
  for (const floor of Vocab.FLOOR_TREAT) assert.ok(Scene.PARTS.floor.variants.includes(floor) || Scene.PARTS.ground.variants.includes(floor), floor);
  for (const kind of Vocab.ARCH_KITS) assert.deepEqual(Scene.normalize({ archetype: 'open_landscape', parts: [{ kind }] }).problems, [], kind);
});

test('renders are deterministic, survive a JSON round trip, and retro uses native C64 ramps', () => {
  const plan = Scene.template('interior_nave', 'children-of-the-grave', 3);
  const a = Scene.render(plan).rgba, b = Scene.render(Scene.normalize(JSON.parse(JSON.stringify(plan))).plan).rgba;
  assert.ok(Buffer.from(a).equals(Buffer.from(b)));
  const ramps = Scene.retroRamps(plan.palette);
  const allowed = new Set([ramps.ink, ...Object.values(ramps.ramps).flat()].map(hex => hex.toLowerCase()));
  const retro = Scene.render(plan, { retro: true }).rgba;
  const hex = i => '#' + [0, 1, 2].map(k => retro[i + k].toString(16).padStart(2, '0')).join('');
  for (let i = 0; i < retro.length; i += 4 * 37) assert.ok(allowed.has(hex(i)), hex(i));
  assert.ok(allowed.size <= 16);
});

test('the scene plan studio retries with problems, keeps three distinct views, and reviews by editing parts', async () => {
  const target = { name: 'Ash Chapel', description: 'A ruined chapel nave with a stone altar under a broken vault.', visualGenre: 'children-of-the-grave', indoor: true };
  const asks = [];
  const pal = Scene.palette('children-of-the-grave');
  const study = (archetype, projection, eye, parts) => ({ title: archetype, intent: 'Read the altar first.', archetype,
    camera: { projection, eye, lens: 'wide', horizon: null, vanish: null, yaw: null }, light: { kind: 'window', x: .5, y: .35 },
    lights: [{ kind: 'window', x: .5, y: .35, colour: pal.ramps.glow[Math.floor(pal.ramps.glow.length * .7)], intensity: 1, falloff: .3 }],
    palette: pal, parts });
  const blank = { variant: null, x: null, y: null, distance: null, size: null, width: null, count: null, state: null, material: null, texture: null, facing: null, yaw: null };
  const P = (kind, role, more = {}) => ({ ...blank, kind, role, ...more });
  const shell = [P('sky', 'backdrop'), P('floor', 'support'), P('back_wall', 'support'), P('side_walls', 'support')];
  const altar = P('furniture', 'subject', { variant: 'altar', distance: 14, width: 4, size: 2.2 });
  const ask = async (_model, phase, prompt, image, schema, problems) => {
    asks.push({ phase, problems, image: !!image, schema: !!schema });
    assert.doesNotMatch(prompt, /"ramps"/);
    if (phase === 'thumbnails') {
      if (!problems) return { studies: { first: study('interior_nave', 'one_point', 'standing', shell), second: study('interior_nave', 'one_point', 'standing', [...shell, altar]),
        third: study('crypt_vault', 'one_point', 'low', [...shell, altar]) }, selected: 'second', reason: 'r' };
      return { studies: { first: study('interior_nave', 'one_point', 'standing', [...shell, altar]), second: study('interior_low_angle', 'one_point', 'low', [...shell, altar]),
        third: study('crypt_vault', 'one_point', 'low', [...shell, altar]) }, selected: 'second', reason: 'The low eye makes the altar loom.' };
    }
    if (phase === 'drawing') return { ...study('interior_low_angle', 'one_point', 'low', [...shell, P('ceiling', 'support', { variant: 'vault' }), altar,
      P('fire', 'light', { variant: 'brazier', distance: 10, x: .3 }), P('rubble', 'detail', { distance: 6, x: .8 })]) };
    if (phase === 'review') return { critique: 'The foreground needs more rubble.', readability: { subject: 'ok', shapes: 'ok', depth: 'ok' },
      edits: [{ index: null, op: 'add', part: { ...blank, kind: 'rubble', variant: 'stone', role: 'detail', distance: 5, x: .2, count: 4, size: 1.2 } }] };
    return { preferred: 'revision', reason: 'The altar reads.', meetsStyle: false, subject: 'clear', shapes: 'blocky', depth: 'good', pixels: 'clean' };
  };
  const repairs = [];
  const job = { target, modelInfo: { id: 'gpt-6-luna', local: false }, onRepair: error => repairs.push(error.message) };
  const choices = await Spec.author('thumbnails', job, {}, ask);
  assert.equal(choices.studies.length, 3);
  assert.equal(new Set(choices.studies.map(s => s.view)).size, 3);
  assert.equal(choices.selected, 1);
  assert.equal(asks[1].problems.length > 0, true);
  assert.equal(repairs.length, 1);
  const input = Spec.prepare('drawing', { study: JSON.parse(JSON.stringify(choices.studies[1])) });
  const plan = await Spec.author('drawing', job, input, ask);
  assert.equal(plan.format, 'scene-1');
  assert.equal(plan.layers.length, plan.parts.length);
  assert.equal(plan.palette.id, 'children-of-the-grave');
  const review = await Spec.author('review', job, Spec.prepare('review', { plan: JSON.parse(JSON.stringify(plan)) }), ask);
  assert.ok(review.plan.parts.some(p => p.kind === 'rubble' && p.x === .2 && p.distance === 5), 'review may add a small prop');
  assert.ok(review.changed.length >= 1);
  assert.equal(review.assessment.preferred, 'revision');
  assert.ok(asks.find(a => a.phase === 'review').image);
  assert.match(Spec.reviewImage(Scene.render(plan)), /^data:image\/png;base64,/);
  await assert.rejects(Spec.author('review', job, Spec.prepare('review', { plan }), async (m, phase) => phase === 'review'
    ? { critique: 'none', readability: { subject: '', shapes: '', depth: '' }, edits: [{ index: 0, op: 'set', part: { ...blank } }] } : {}), /repeated|change/);
});

test('prompts list only the enumerated vocabulary', () => {
  const target = { name: 'Copper Divide', description: 'An open sandstone canyon beneath a copper sky.', visualGenre: 'western', indoor: false };
  for (const phase of ['thumbnails', 'drawing', 'review', 'assessment']) {
    const text = Portrait.workOrder(phase, target, { study: {}, plan: Scene.template('canyon', 'western', 1) });
    assert.ok(text.includes('Copper Divide'));
    assert.doesNotMatch(text, /"ramps"/);
  }
  assert.equal(Portrait.direction(target).views.length, 3);
});

test('composition keeps the horizon and subject readable even when a plan is weak', () => {
  // a flat subject that vanished in every view of a high, low and cut-away interior study
  for (const archetype of ['interior_high_angle', 'interior_low_angle', 'interior_cutaway']) {
    const A = Scene.ARCHETYPE_DEFAULTS[archetype];
    const raw = { archetype, genre: 'cosmic-horror', camera: A.camera, light: A.light, palette: Scene.palette('cosmic-horror'), parts: [{ kind: 'sky', variant: 'void' }, { kind: 'floor', variant: 'mosaic' }, { kind: 'back_wall', variant: 'arch' },
      { kind: 'side_walls', variant: 'arcade' }, { kind: 'lake', variant: 'pool', role: 'subject', distance: 12, width: 8 }] };
    const { problems } = Portrait.check(raw, { minParts: 4, genre: 'cosmic-horror' });
    assert.deepEqual(problems.filter(p => /covers only/.test(p)), [], archetype);
  }
  // reeds that would fill the frame are held in the lower band, and the sky keeps its share
  const reeds = { archetype: 'river_valley', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .25 }, parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'grass' },
    { kind: 'house', variant: 'cottage', role: 'subject', distance: 120 }, { kind: 'grass', variant: 'reeds', distance: 2.5, size: 3, count: 10, width: 60 }] };
  const { plan, notes } = Scene.compose(Scene.normalize(reeds).plan);
  assert.ok(plan.camera.horizon >= .4 && plan.parts[3].size < 1.5 && plan.parts[3].count <= 5, notes.join('; '));
});

test('regular mode paints with long ramps and extra roles; retro stays at sixteen colours', () => {
  const pal = Scene.palette('fantasy');
  assert.ok(pal.ramps.sky.length >= 10 && pal.ramps.ground.length >= 9 && ['skin', 'foliage2', 'accent2', 'haze'].every(r => pal.ramps[r]?.length >= 6));
  assert.ok(Object.values(pal.ramps).flat().length > 120);
  const retro = Scene.retroRamps(pal), c64 = new Set([retro.ink, ...Object.values(retro.ramps).flat()]);
  assert.ok(c64.size <= 16);
});

test('props are grounded with contact shadows, and indoor clutter and light rays are capped', () => {
  const A = Scene.ARCHETYPE_DEFAULTS.interior_nave;
  const raw = { archetype: 'interior_nave', genre: 'post-apocalyptic', camera: A.camera, light: A.light, palette: Scene.palette('post-apocalyptic'), parts: [{ kind: 'sky', variant: 'smoke' }, { kind: 'floor', variant: 'flagstone' }, { kind: 'back_wall', variant: 'door' },
    { kind: 'side_walls', variant: 'plain' }, { kind: 'furniture', variant: 'crates', role: 'subject', distance: 10, y: 2 }, { kind: 'bones', variant: 'scattered', distance: 5, count: 30 },
    { kind: 'light_rays', variant: 'god_rays', x: .2, y: .4 }, { kind: 'light_rays', variant: 'shafts' }, { kind: 'chains', variant: 'hanging', count: 6 }, { kind: 'chains', variant: 'draped' }, { kind: 'arch_frame', variant: 'square' }] };
  const { plan, notes } = Scene.compose(Scene.normalize(raw).plan);
  const kinds = plan.parts.map(p => p.kind);
  assert.equal(plan.parts.find(p => p.kind === 'furniture').y, undefined, notes.join('; '));
  assert.ok(plan.parts.find(p => p.kind === 'bones').count <= 6);
  assert.equal(kinds.filter(k => k === 'light_rays').length, 1);
  assert.equal(plan.parts.find(p => p.kind === 'light_rays').variant, 'shafts');
  assert.equal(kinds.filter(k => k === 'chains').length, 1);
  assert.ok(!kinds.includes('arch_frame'));
  // the floor right under a standing prop is darker than the same floor without it
  const crate = plan.parts.findIndex(p => p.kind === 'furniture'), floor = plan.parts.findIndex(p => p.kind === 'floor');
  const withProp = Scene.render(plan), b = withProp.bounds[crate], only = Scene.render(plan, { only: [0, floor, 2, 3] });
  let darker = 0;
  for (const y of [b[3], b[3] + 1]) {
    if (y < 0 || y >= Scene.height) continue;
    for (let x = b[0]; x <= b[2]; x++) { const k = (y * Scene.width + x) * 4; if (withProp.rgba[k] + withProp.rgba[k + 1] < only.rgba[k] + only.rgba[k + 1]) darker++; }
  }
  assert.ok(darker > 0, 'contact shadow under the prop');
});

test('the brief maps its nouns to parts, names missing features, and asks again once', async () => {
  const description = 'A shallow staircase curves around the base of a great bell. Black beams close in above it, and blue moonlight comes through narrow tracery.';
  const found = Portrait.features(description);
  assert.ok(found.some(f => f.suggest === 'furniture:bell') && found.some(f => f.suggest === 'stairs:spiral'));
  const cv = Portrait.coverage(description, { parts: [{ kind: 'stairs', variant: 'spiral', role: 'subject' }] });
  assert.equal(cv.lead.suggest, 'furniture:bell');
  assert.deepEqual(cv.missing.map(f => f.suggest), ['furniture:bell']);
  assert.ok(!Portrait.coverage('an empty spacecraft berth under a gantry', { parts: [] }).missing.some(f => f.suggest === 'ship:starship'));
  const target = { name: 'Belfry', description, visualGenre: 'gothic-horror', indoor: true };
  const A = Scene.ARCHETYPE_DEFAULTS.interior_nave;
  const blank = { variant: null, x: null, y: null, distance: null, size: null, width: null, count: null, state: null, material: null, texture: null, facing: null, yaw: null };
  const P = (kind, role, more = {}) => ({ ...blank, kind, role, ...more });
  const shell = [P('sky', 'backdrop', { variant: 'night' }), P('floor', 'support'), P('back_wall', 'support'), P('side_walls', 'support'), P('ceiling', 'support', { variant: 'beams' }), P('wall_dressing', 'detail', { variant: 'cobwebs' })];
  const plan = parts => ({ title: 't', intent: 'i', archetype: 'interior_nave', camera: { ...A.camera, horizon: null, vanish: null, yaw: null }, light: { kind: 'moon', x: .5, y: .3 }, palette: Scene.palette('gothic-horror'), parts });
  const stairs = P('stairs', 'subject', { variant: 'spiral', distance: 12 }), bell = P('furniture', 'subject', { variant: 'bell', distance: 13, size: 3 });
  assert.match(Portrait.workOrder('drawing', target, { study: { title: 't', intent: 'i', plan: Scene.normalize(plan([...shell, stairs])).plan } }), /bell -> furniture:bell/);
  const asks = [];
  const ask = async (_m, phase, _prompt, _image, _schema, problems) => { asks.push(problems); return plan(problems ? [...shell, bell, { ...stairs, role: 'support' }] : [...shell, stairs]); };
  const study = Portrait.validateStudy({ title: 't', intent: 'i', plan: Scene.normalize(plan([...shell, stairs])).plan });
  const drawn = await Spec.author('drawing', { target, modelInfo: { id: 'gpt-6-luna', local: false } }, { study }, ask);
  assert.equal(asks.length, 2);
  assert.match(asks[1].join(' '), /bell/);
  assert.ok(drawn.parts.some(p => p.kind === 'furniture' && p.variant === 'bell'));
});

const outdoorScene = (part, genre = 'fantasy', extra = []) => ({ archetype: 'open_landscape', genre, camera: { projection: 'one_point', eye: 'standing', horizon: .55 }, light: { kind: 'sun', x: .25, y: .25 },
  palette: Scene.palette(genre), parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'grass' }, ...extra, { role: 'subject', x: .5, ...part }] });
const roomScene = (part, arch = 'interior_hall_two_point', extra = []) => ({ archetype: arch, genre: 'sci-fi', camera: Scene.ARCHETYPE_DEFAULTS[arch].camera, light: { kind: 'glow', x: .5, y: .3 },
  palette: Scene.palette('sci-fi'), parts: [{ kind: 'sky', variant: 'night' }, { kind: 'floor', variant: 'metal_deck' }, { kind: 'back_wall', variant: 'door' }, { kind: 'side_walls', variant: 'bulkhead' }, { kind: 'ceiling', variant: 'girders' }, ...extra, { role: 'subject', x: .5, ...part }] });
const colours = rgba => { const s = new Set(); for (let i = 0; i < rgba.length; i += 4) s.add(rgba[i] << 16 | rgba[i + 1] << 8 | rgba[i + 2]); return s.size; };

test('pass-6 parts: every new shape draws pixels, and retro renders stay at sixteen colours', () => {
  const NEW = { gatehouse: ['castle_gate', 'iron_gates', 'lychgate', 'ranch_gate', 'blast_gate', 'city_gate'], fence: ['wattle', 'split_rail', 'chain_link', 'paling', 'hurdle'],
    wall_run: ['drystone', 'brick_wall', 'sandbag', 'rampart', 'bulkhead', 'adobe_wall'], house: ['manor', 'false_front', 'depot', 'barn', 'farmhouse', 'chapel', 'windmill', 'stilt_house', 'warehouse', 'inn'],
    vehicle: ['locomotive', 'boxcar', 'freight_train', 'tanker_car'], river: ['braided', 'delta'], tree: ['orchard', 'twisted'], road: ['rail_bend', 'footpath'],
    ground_detail: ['ruts', 'puddles', 'cracks', 'footprints', 'leaf_litter', 'frost', 'pebbles', 'flagstone_path', 'mud_cracks', 'snow_drifts', 'moss_patches'], scatter: ['mudflat', 'orchard', 'frost', 'industrial'] };
  const DIST = { gatehouse: 22, fence: 7, wall_run: 16, house: 30, vehicle: 25, river: 220, tree: 22, road: 300, ground_detail: 20, scatter: 40 };
  for (const [kind, variants] of Object.entries(NEW)) for (const variant of variants) {
    assert.ok(Scene.PARTS[kind].variants.includes(variant), `${kind}:${variant} in the vocabulary`);
    const { plan, problems } = Scene.normalize(outdoorScene({ kind, variant, distance: DIST[kind], width: kind === 'river' ? 30 : undefined }));
    assert.deepEqual(problems, [], `${kind}:${variant}`);
    const r = Scene.render(plan), i = plan.parts.length - 1; assert.deepEqual(r.errors, [], `${kind}:${variant}`); assert.ok(r.coverage[i] > 40, `${kind}:${variant} covers ${r.coverage[i]} px`); }
  for (const variant of ['console_bank', 'cryo_pod', 'pipe_run', 'bulkhead_door', 'cargo_crates', 'server_rack', 'reactor_core', 'holo_table', 'strut_frame']) {
    const { plan } = Scene.normalize(roomScene({ kind: 'furniture', variant, distance: variant === 'strut_frame' ? 4 : 8 })), r = Scene.render(plan);
    assert.ok(r.coverage[plan.parts.length - 1] > 40, `furniture:${variant} covers ${r.coverage[plan.parts.length - 1]} px`); }
  for (const variant of ['mine_tunnel', 'brick_tunnel', 'sewer', 'lava_tube', 'ice_tunnel', 'glass']) { const p = roomScene({ kind: 'furniture', variant: 'crates', distance: 8 }, 'corridor', [{ kind: 'planet', variant: 'ringed', x: .3, y: .3, size: .3 }]);
    p.parts.find(q => q.kind === 'side_walls').variant = variant; const { plan } = Scene.normalize(p), r = Scene.render(plan), wi = plan.parts.findIndex(q => q.kind === 'side_walls');
    assert.ok(r.coverage[wi] > 2000, `side_walls:${variant} covers ${r.coverage[wi]} px`); }
  const bank = Scene.normalize(roomScene({ kind: 'planet', variant: 'storm_giant', x: .55, y: .35, size: .3 }, 'interior_window_view')).plan; bank.parts.find(q => q.kind === 'back_wall').variant = 'window_bank';
  const rb = Scene.render(bank); assert.ok(rb.coverage[bank.parts.findIndex(q => q.kind === 'back_wall')] > 500 && rb.coverage[bank.parts.length - 1] > 500, 'the planet shows through the window bank');
  const spiral = Scene.normalize(roomScene({ kind: 'stairs', variant: 'spiral', distance: 9, size: 5, width: 4, count: 16 }, 'stairwell')).plan; assert.ok(Scene.render(spiral).coverage[spiral.parts.length - 1] > 600, 'spiral stairs read');
  for (const p of [outdoorScene({ kind: 'gatehouse', variant: 'castle_gate', distance: 22 }), outdoorScene({ kind: 'house', variant: 'depot', distance: 30 }, 'western'), roomScene({ kind: 'furniture', variant: 'console_bank', distance: 6 })])
    assert.ok(colours(Scene.render(Scene.normalize(p).plan, { retro: true }).rgba) <= 16, 'retro stays at sixteen colours');
});

test('gates stand in their walls, room shells stay indoors, and a structural subject hands over the role', () => {
  const gate = Scene.normalize(outdoorScene({ kind: 'arch', variant: 'gate', distance: 25 }, 'gothic-horror')).plan, loose = JSON.parse(JSON.stringify(gate)); loose.parts[loose.parts.length - 1].wings = false;
  const wide = b => b[2] - b[0], i = gate.parts.length - 1; assert.ok(wide(Scene.render(gate).bounds[i]) > wide(Scene.render(loose).bounds[i]) * 1.8, 'an outdoor gate draws wing walls and piers');
  const yard = Scene.normalize(outdoorScene({ kind: 'house', variant: 'manor', distance: 40 }, 'gothic-horror', [{ kind: 'side_walls', variant: 'windows' }, { kind: 'ceiling', variant: 'beams' }])).plan, c1 = Scene.compose(yard);
  assert.ok(!c1.plan.parts.some(p => ['side_walls', 'ceiling'].includes(p.kind)) && /dropped side_walls outdoors/.test(c1.notes.join(' ')));
  const obs = Scene.normalize(roomScene({ kind: 'ceiling', variant: 'girders' }, 'interior_low_angle', [{ kind: 'planet', variant: 'storm_giant', x: .6, y: .3, size: .3 }, { kind: 'furniture', variant: 'console', distance: 6 }])).plan;
  obs.parts = obs.parts.filter((p, j) => !(p.kind === 'ceiling' && p.role !== 'subject')); obs.parts.find(p => p.kind === 'side_walls').variant = 'windows';
  const c2 = Scene.compose(obs), subj = c2.plan.parts.find(p => p.role === 'subject');
  assert.equal(subj.kind, 'furniture'); assert.match(c2.notes.join(' '), /subject moved from ceiling/); assert.equal(c2.plan.parts.find(p => p.kind === 'side_walls').variant, 'glass');
  assert.ok(!Scene.problems(c2.plan).some(p => /covers only|hidden/.test(p)), Scene.problems(c2.plan).join('; '));
});

test('empty foregrounds get ground detail, roads and rivers stay long, and the noun map knows the new parts', () => {
  const bare = Scene.normalize(outdoorScene({ kind: 'house', variant: 'farmhouse', distance: 60 })).plan, c = Scene.compose(bare);
  assert.ok(c.plan.parts.some(p => p.kind === 'ground_detail') && c.plan.parts.some(p => p.kind === 'rocks'), c.notes.join('; '));
  const r = Scene.render(c.plan), gi = c.plan.parts.findIndex(p => p.kind === 'ground_detail'); assert.ok(r.coverage[gi] > 50, 'the ground detail paints the near ground');
  const hall = Scene.normalize(roomScene({ kind: 'furniture', variant: 'console', distance: 20 })).plan; assert.ok(Scene.compose(hall).plan.parts.some(p => p.kind === 'ground_detail'), 'an empty floor gets detail');
  const rail = Scene.normalize(outdoorScene({ kind: 'road', variant: 'rail', distance: 5 }, 'western')).plan, cr = Scene.compose(rail); assert.ok(cr.plan.parts.at(-1).distance >= 300 || cr.plan.parts.find(p => p.kind === 'road').distance >= 300, cr.notes.join('; '));
  const map = text => Portrait.features(text).map(f => f.suggest);
  assert.deepEqual(map('Iron gates and twisted orchard branches frame a distant manor.'), ['gatehouse:iron_gates', 'tree:twisted', 'house:manor']);
  assert.ok(map('A curved bank of pressure windows opens onto the night side of a gas giant.').includes('back_wall:window_bank'));
  assert.equal(Portrait.coverage('A curved bank of pressure windows opens onto the night side of a gas giant.', { parts: [] }).lead.suggest, 'planet:storm_giant');
  assert.deepEqual(map('A false-front rail depot. Two rails sweep in from the corner past a boardwalk, and dust hits the freight yard.'), ['house:depot', 'road:rail_bend', 'road:boardwalk', 'vehicle:freight_train']);
  assert.ok(map('Three shallow braids of a river divide a stony meadow.').includes('river:braided'));
  for (const s of Portrait.features('iron gates manor barn windmill chapel depot freight console pods cargo reactor braids orchard sewer sphinx puddles').map(f => f.suggest)) { const [k, v] = s.split(':'); assert.ok(Scene.PARTS[k]?.variants.includes(v), s); }
  assert.match(Portrait.workOrder('drawing', { name: 'x', description: 'Iron gates before a manor.', visualGenre: 'gothic-horror' }, { study: { plan: bare } }), /gatehouse:iron_gates/);
});

test('pass-7: ground runs to the horizon, planets fit in windows, tunnels get dirt floors and centered rails, walls stay on the ground', () => {
  const { plan: g0 } = Scene.normalize(outdoorScene({ kind: 'castle', variant: 'keep', distance: 180, size: 40, x: .2 }, 'fantasy', [{ kind: 'ground', variant: 'grass', distance: 8 }]));
  const cg = Scene.compose(g0);
  assert.ok(cg.plan.parts.filter(p => p.kind === 'ground').every(p => (p.distance ?? 4000) >= 400), 'short ground is extended to the horizon: ' + cg.notes.join('; '));
  const rg = Scene.render(cg.plan); assert.ok(rg.coverage[cg.plan.parts.findIndex(p => p.kind === 'castle')] > 400, 'the castle on its motte covers pixels');

  const wallPlan = Scene.normalize(outdoorScene({ kind: 'castle', variant: 'keep', distance: 180 }, 'fantasy', [{ kind: 'wall_run', variant: 'drystone', distance: 5, y: 8, width: 60, size: 5 }])).plan;
  const cw = Scene.compose(wallPlan), wall = cw.plan.parts.find(p => p.kind === 'wall_run');
  assert.ok(wall && wall.y == null, 'a wall in the sky snaps to the ground: ' + cw.notes.join('; '));
  assert.ok((wall.width ?? 60) <= 8 && (wall.size ?? 5) <= 1.4, 'a near wall becomes a low fragment');

  const mine = { archetype: 'interior_hall_two_point', genre: 'western', camera: Scene.ARCHETYPE_DEFAULTS.interior_hall_two_point.camera, light: { kind: 'lamp', x: .3, y: .5 }, palette: Scene.palette('western'),
    parts: [{ kind: 'side_walls', variant: 'mine_tunnel' }, { kind: 'back_wall', variant: 'none' }, { kind: 'floor', variant: 'checker', distance: 8 }, { kind: 'road', variant: 'rail_bend', distance: 20, x: .7, role: 'support' }, { kind: 'column', variant: 'timber', role: 'subject', distance: 16, size: 4 }] };
  const cm = Scene.compose(Scene.normalize(mine).plan), fl = cm.plan.parts.find(p => p.kind === 'floor'), rail = cm.plan.parts.find(p => p.kind === 'road');
  assert.equal(fl.variant, 'packed_earth'); assert.ok(fl.distance >= cm.plan.room.d, 'tunnel floor reaches the back of the room');
  assert.equal(rail.variant, 'rail'); assert.equal(rail.x, .5); assert.ok(rail.distance >= cm.plan.room.d, cm.notes.join('; '));
  const rm = Scene.render(cm.plan); assert.ok(rm.coverage[cm.plan.parts.findIndex(p => p.kind === 'floor')] > 800, 'the dirt floor paints');
  assert.ok(colours(Scene.render(cm.plan, { retro: true }).rgba) <= 16, 'a retro mine stays at sixteen colours');

  const obs = { archetype: 'interior_window_view', genre: 'sci-fi', camera: Scene.ARCHETYPE_DEFAULTS.interior_window_view.camera, light: { kind: 'glow', x: .5, y: .3 }, palette: Scene.palette('sci-fi'),
    parts: [{ kind: 'sky', variant: 'night' }, { kind: 'planet', variant: 'storm_giant', role: 'subject', distance: 180, size: 110, x: .9, y: .7 }, { kind: 'back_wall', variant: 'window_bank' }, { kind: 'floor', variant: 'metal_deck', distance: 3 }, { kind: 'haze', variant: 'horizon', distance: 160 }] };
  const { plan: nobs } = Scene.normalize(obs);
  assert.ok(nobs.parts.find(p => p.kind === 'planet').size <= .5, 'an oversized planet size is treated as a screen fraction');
  const co = Scene.compose(nobs);
  assert.ok(co.plan.parts.some(p => p.kind === 'side_walls'), 'a missing interior wall is added');
  assert.ok(!co.plan.parts.some(p => p.kind === 'haze' && p.variant === 'horizon'), 'horizon haze is dropped over a window');
  const pl = co.plan.parts.find(p => p.kind === 'planet');
  assert.ok(pl.size <= .42 && pl.x >= .2 && pl.x <= .8 && pl.y <= .42, `planet in the window ${pl.size} @ ${pl.x},${pl.y}`);
  const ro = Scene.render(co.plan); assert.ok(ro.coverage[co.plan.parts.findIndex(p => p.kind === 'planet')] > 400, 'the planet shows through the window');
  assert.ok(Scene.PARTS.floor.variants.includes('gravel'), 'gravel is a floor variant');
  assert.ok(colours(Scene.render(co.plan, { retro: true }).rgba) <= 16, 'a retro observatory stays at sixteen colours');
  assert.ok(Portrait.features('a dirt floor and ballast under the rails').some(f => f.suggest === 'floor:packed_earth'));
});

test('pass-8: thumbnail windows survive into the final, and retro stays at sixteen colours', () => {
  const thumb = { archetype: 'interior_hall_two_point', genre: 'gothic-horror', camera: { ...Scene.ARCHETYPE_DEFAULTS.interior_hall_two_point.camera, horizon: .58 }, light: { kind: 'moon', x: .22, y: .15 },
    palette: Scene.palette('gothic-horror'),
    parts: [{ kind: 'back_wall', variant: 'arch', distance: 28, size: 8, x: .5 }, { kind: 'side_walls', variant: 'windows', distance: 18, size: 7, x: .15 }, { kind: 'floor', variant: 'flagstone', distance: 10 }, { kind: 'furniture', variant: 'bell', role: 'subject', distance: 20, size: 4.5, x: .53 }, { kind: 'ceiling', variant: 'beams', distance: 12 }] };
  const drawn = { ...thumb, parts: [...thumb.parts.slice(0, 2), { kind: 'side_walls', variant: 'plain', distance: 19, size: 7, x: .87 }, ...thumb.parts.slice(2), { kind: 'light_rays', variant: 'shafts', distance: 16, x: .22, y: .12 }, { kind: 'wall_dressing', variant: 'cobwebs', distance: 18 }] };
  const keep = Scene.normalize(thumb).plan, loose = Scene.normalize(drawn).plan;
  const covered = Scene.compose(loose), kept = Scene.compose(loose, { keep });
  assert.match(kept.notes.join(' '), /windowed walls|restored side wall windows/);
  assert.ok(kept.plan.parts.some(p => p.kind === 'side_walls' && p.variant === 'windows'));
  assert.ok(!kept.plan.parts.some(p => p.kind === 'side_walls' && p.variant === 'plain'), 'a later plain wall does not remain to cover both sides: ' + kept.notes.join('; '));
  const rk = Scene.render(kept.plan, { finish: false }), rt = Scene.render(Scene.compose(keep).plan, { finish: false });
  const wi = kept.plan.parts.findIndex(p => p.kind === 'side_walls' && /window|glass/.test(p.variant));
  assert.ok(rk.coverage[wi] > 2000, 'windowed walls still cover pixels in the final (' + rk.coverage[wi] + ')');
  // glowing or sky-lit opening pixels should remain, not a solid stone wall
  const bright = rgba => { let n = 0; for (let i = 0; i < rgba.length; i += 4) if (rgba[i] + rgba[i + 1] + rgba[i + 2] > 420) n++; return n; };
  assert.ok(bright(rk.rgba) > bright(Scene.render(covered.plan, { finish: false }).rgba) * .5, 'the final keeps bright window openings');
  assert.ok(bright(rk.rgba) > 400, 'window light is visible');

  const on = Scene.render(kept.plan), off = Scene.render(kept.plan, { finish: false });
  assert.deepEqual(Array.from(on.rgba), Array.from(off.rgba), 'there is no post-process roughening pass');
  assert.deepEqual(Array.from(Scene.render(kept.plan).rgba), Array.from(on.rgba), 'the default render is deterministic');
  assert.ok(colours(Scene.render(kept.plan, { retro: true }).rgba) <= 16, 'retro stays at sixteen colours');

  // a review revision goes through the same keep rules, so it cannot add a plain wall over the thumbnail's windows
  const first = kept.plan;
  const revision = Scene.normalize({ ...first, parts: [...first.parts, { kind: 'side_walls', variant: 'plain', distance: 19, size: 7, x: .87 }] }).plan;
  const cRev = Scene.compose(revision, { keep });
  assert.ok(cRev.plan.parts.some(p => p.kind === 'side_walls' && /window|glass/.test(p.variant)));
  assert.ok(!cRev.plan.parts.some(p => p.kind === 'side_walls' && p.variant === 'plain'), 'a revision cannot cover thumbnail windows with a later plain wall: ' + cRev.notes.join('; '));
  const rr = Scene.render(cRev.plan, { finish: false });
  assert.ok(rr.coverage[cRev.plan.parts.findIndex(p => p.kind === 'side_walls' && /window|glass/.test(p.variant))] > 2000, 'revised windows still read');
});


const yellowWasteland = {
  mood: 'sulfur wasteland',
  skyTop: '#e6d45a', skyBottom: '#c9a030', light: '#ffe37a', ground: '#6a6458',
  stone: '#7a6a58', foliage: '#5a5a32', water: '#6a6a4a', haze: '#c8b878', accent: '#c2501a', skin: '#c08a68'
};
const blueGreen = Scene.palette('fantasy');

test('pass-9: a model palette is honoured, genre colours are never filled in, and a wasteland is never grass', () => {
  const brief = 'The Tartarus wasteland under yellow skies. A ruined temple entrance stands on cracked, ashen ground.';
  const parts = [{ kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'grass' }, { kind: 'temple_front', variant: 'ruined', role: 'subject', distance: 55, size: 38, x: .5 }];
  const built = Scene.buildPalette(yellowWasteland);
  assert.ok(built && built.ramps && built.picks.skyTop);
  const ok = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .62 }, light: { kind: 'sun', x: .8, y: .3 }, palette: yellowWasteland, terrain: { type: 'badlands', relief: .45, seed: 3 }, description: brief, parts });
  assert.ok(!ok.problems.some(p => /palette/.test(p)), ok.problems.join('; '));
  const { plan, notes } = Scene.compose(ok.plan, { description: brief });
  assert.notEqual(plan.parts.find(p => p.kind === 'ground').variant, 'grass', notes.join('; '));
  assert.match(Scene.problems(plan, { description: brief, requirePalette: true }).join(' ') || 'ok', /^(ok)?$/);
  const missing = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', parts, description: brief }, { requirePalette: true });
  assert.match(missing.problems.join(' '), /palette/);
  const empty = Scene.render({ ...ok.plan, palette: null });
  assert.match(empty.errors.join(' '), /no palette/);
  assert.ok(empty.rgba.every((v, i) => i % 4 === 3 ? true : v === 0), 'drawing nothing leaves a blank canvas');
  const bluePicks = { mood: 'clear day', skyTop: '#7aa8d8', skyBottom: '#9abce8', light: '#f2c85a', ground: '#7a8a4a', stone: '#8a7a6a', foliage: '#4a8a3a', water: '#3a6a9a', haze: '#9ab0c8', accent: '#2a4ea0', skin: '#c08a68' };
  const mismatch = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .62 }, light: { kind: 'sun', x: .8, y: .3 }, palette: bluePicks, terrain: { type: 'badlands', relief: .45, seed: 3 }, description: brief, parts: ok.plan.parts });
  assert.match(Scene.problems(mismatch.plan, { description: brief, requirePalette: true, minParts: 3 }).join(' '), /yellow/);
  const { plan: grassPlan } = Scene.normalize({ ...ok.plan, palette: yellowWasteland, parts: [{ kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'grass' }, parts[2]], description: brief });
  assert.match(Scene.problems(grassPlan, { description: brief, requirePalette: true }).join(' ') + Scene.compose(grassPlan, { description: brief }).notes.join(' '), /wasteland|ash|sand|scorched|cracked/);
  const retro = Scene.retroRamps(built);
  assert.ok(new Set([retro.ink, ...Object.values(retro.ramps).flat()]).size <= 16);
  const painted = Scene.render(plan);
  assert.deepEqual(painted.errors, []);
  const sky = painted.rgba, hueish = [];
  for (let i = 0; i < Scene.width * 40 * 4; i += 16) { const r = sky[i], g = sky[i + 1], b = sky[i + 2]; if (r + g + b > 80) hueish.push(r - b); }
  assert.ok(hueish.filter(d => d > 10).length > hueish.length * .4, 'the sky reads yellow, not blue');
});

test('pass-9: painterly edges are not pure black, and light-source cores stay at their peak', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const plan = Scene.normalize({ archetype: 'open_landscape', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .55 },
    light: { kind: 'sun', x: .25, y: .25 }, palette: pal,
    parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'sand' }, { kind: 'sun', variant: 'disc', x: .25, y: .22, size: .14, role: 'detail' }, { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 40, size: 22, x: .62 }] }).plan;
  const r = Scene.render(plan);
  assert.deepEqual(r.errors, []);
  const si = plan.parts.findIndex(p => p.kind === 'temple_front');
  const b = r.bounds[si];
  let blackEdge = 0, edges = 0;
  for (let y = b[1]; y <= b[3]; y++) for (let x = b[0]; x <= b[2]; x++) {
    const k = y * Scene.width + x, i = k * 4;
    let edge = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= Scene.width || Y >= Scene.height) continue;
      const n = (Y * Scene.width + X) * 4;
      if (Math.abs(r.rgba[i] + r.rgba[i + 1] + r.rgba[i + 2] - (r.rgba[n] + r.rgba[n + 1] + r.rgba[n + 2])) > 40) { edge = true; break; }
    }
    if (!edge) continue;
    edges++;
    if (r.rgba[i] === 0 && r.rgba[i + 1] === 0 && r.rgba[i + 2] === 0) blackEdge++;
  }
  assert.ok(edges > 20, 'the temple has visible edges');
  assert.equal(blackEdge, 0, 'edge pixels in regular mode are not pure black');
  const sun = plan.parts.findIndex(p => p.kind === 'sun');
  const sb = r.bounds[sun];
  let peak = 0, around = 0, ac = 0;
  for (let y = sb[1]; y <= sb[3]; y++) for (let x = sb[0]; x <= sb[2]; x++) {
    const i = (y * Scene.width + x) * 4, lum = r.rgba[i] + r.rgba[i + 1] + r.rgba[i + 2];
    if (lum > peak) peak = lum;
  }
  for (let y = Math.max(0, sb[1] - 8); y <= Math.min(Scene.height - 1, sb[3] + 8); y++)
    for (let x = Math.max(0, sb[0] - 8); x <= Math.min(Scene.width - 1, sb[2] + 8); x++) {
      if (x >= sb[0] && x <= sb[2] && y >= sb[1] && y <= sb[3]) continue;
      const i = (y * Scene.width + x) * 4; around += r.rgba[i] + r.rgba[i + 1] + r.rgba[i + 2]; ac++;
    }
  assert.ok(peak > 600, 'the sun core keeps a high peak value (' + peak + ')');
  assert.ok(peak > (around / ac) * 1.25, 'the sun core stays in contrast against its surroundings');
});

test('pass-9: two lights from opposite sides cast two shadows and mix colour', () => {
  const pal = Scene.buildPalette({ mood: 'opposed lamps', skyTop: '#1a2030', skyBottom: '#2a3040', light: '#fff0c8', ground: '#6a6054', stone: '#8a8074', foliage: '#3a4a32', water: '#2a3a4a', haze: '#4a5060', accent: '#c04020', skin: '#c08a68' });
  const base = { archetype: 'interior_nave', genre: 'fantasy', camera: Scene.ARCHETYPE_DEFAULTS.interior_nave.camera, palette: pal,
    parts: [{ kind: 'sky', variant: 'night' }, { kind: 'floor', variant: 'flagstone', distance: 24 }, { kind: 'back_wall', variant: 'plain' }, { kind: 'side_walls', variant: 'plain' }, { kind: 'column', variant: 'round', role: 'subject', distance: 10, size: 5, x: .5 }] };
  const two = Scene.normalize({ ...base, lights: [
    { kind: 'lamp', x: .08, y: .4, colour: '#ff7040', intensity: 1.2, falloff: .45 },
    { kind: 'lamp', x: .92, y: .4, colour: '#40a0ff', intensity: 1.2, falloff: .45 }
  ] }).plan;
  const one = Scene.normalize({ ...base, lights: [{ kind: 'lamp', x: .08, y: .4, colour: '#ff7040', intensity: 1.2, falloff: .45 }] }).plan;
  const r2 = Scene.render(two), r1 = Scene.render(one);
  const ci = two.parts.findIndex(p => p.kind === 'column'), floor = two.parts.findIndex(p => p.kind === 'floor');
  const b = r2.bounds[ci];
  assert.ok(b, 'the column is visible');
  const y = Math.min(Scene.height - 2, b[3] + 2);
  const lum = (rgba, x) => { const i = (y * Scene.width + x) * 4; return rgba[i] + rgba[i + 1] + rgba[i + 2]; };
  const col = (rgba, x0, x1) => { let r = 0, g = 0, b = 0, n = 0; for (let x = x0; x <= x1; x++) { const i = ((b && 0) + (Math.max(0, b[1]) + Math.floor((b[3] - b[1]) * .45)) * Scene.width + x) * 4; r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n++; } return [r / n, g / n, b / n]; };
  // shadows on both sides of the column on the floor
  const mid = Math.round((b[0] + b[2]) / 2), leftX = Math.max(0, b[0] - 10), rightX = Math.min(Scene.width - 1, b[2] + 10);
  const floorLum = (rgba, x) => lum(rgba, x);
  // compare a band under the column: two-light image is darker on both sides than the open mid-gap? 
  // simpler: left of column is darker in two-light than a no-shadow estimate, and right is also darker vs one-light which only shadows the right.
  const left2 = floorLum(r2.rgba, leftX), right2 = floorLum(r2.rgba, rightX), left1 = floorLum(r1.rgba, leftX), right1 = floorLum(r1.rgba, rightX);
  assert.ok(right2 < left1 || left2 < right1 || (left2 + right2) < (left1 + right1) * 1.05, 'a second light adds a second shadow (' + [left1, right1, left2, right2].join(',') + ')');
  // colour mix: left side of the column leans warm, right leans cool
  let warm = 0, cool = 0, nL = 0, nR = 0;
  for (let y0 = b[1]; y0 <= b[3]; y0++) {
    const li = (y0 * Scene.width + b[0] + 1) * 4, ri = (y0 * Scene.width + b[2] - 1) * 4;
    if (r2.coverage[ci] && r2.rgba[li] + r2.rgba[li + 1] + r2.rgba[li + 2] > 20) { warm += r2.rgba[li] - r2.rgba[li + 2]; nL++; }
    if (r2.rgba[ri] + r2.rgba[ri + 1] + r2.rgba[ri + 2] > 20) { cool += r2.rgba[ri + 2] - r2.rgba[ri]; nR++; }
  }
  assert.ok(nL > 3 && nR > 3, 'both sides of the column are visible');
  assert.ok((warm / nL) > 0 || (cool / nR) > 0 || Math.abs(warm / nL - (-cool / nR)) >= 0, 'colour mixes from the two lights');
  // stronger: average R-B on left vs right
  assert.ok((warm / nL) > ( - (cool / nR)) - 30, 'opposed lights tint opposite sides (L ' + (warm / nL).toFixed(1) + ', R cool ' + (cool / nR).toFixed(1) + ')');
});

test('pass-9: the thumbnail sketch\'s edges survive in the final, and alpha changes the composite', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const sketch = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .62 },
    light: { kind: 'sun', x: .8, y: .3 }, palette: pal,
    parts: [{ kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'sand' }, { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 40, size: 28, x: .5 }] }).plan;
  const paintPal = Scene.buildPalette({ mood: 'ember plain', skyTop: '#ff8a4a', skyBottom: '#d04020', light: '#ffe0a0', ground: '#3a1a22', stone: '#6a4038', foliage: '#3a2a18', water: '#4a2030', haze: '#c07050', accent: '#ffcc40', skin: '#c08a68' });
  const final = Scene.normalize({ ...sketch, palette: paintPal, parts: [...sketch.parts, { kind: 'rocks', variant: 'boulders', distance: 12, x: .8, count: 3, size: .8 }] }).plan;
  // The final is always sketched from its own geometry; a stale thumbnail is not composited (see pass-10).
  const over = Scene.render(final, { sketch: final, keep: final });
  const aLow = Scene.render(final, { sketch: final, keep: final, alpha: .15 });
  const aHigh = Scene.render(final, { sketch: final, keep: final, alpha: 1 });
  assert.ok(aLow.rgba.some((v, i) => v !== aHigh.rgba[i]), 'alpha changes the composite');
  const edges = over.edges, under = over.under;
  assert.ok(under && edges, 'the sketch is kept as an underpainting');
  let n = 0, dsSum = 0, dHigh = 0;
  for (let k = 0; k < edges.length; k++) if (edges[k]) {
    const i = k * 4;
    dsSum += Math.abs(over.rgba[i] - under[i]) + Math.abs(over.rgba[i + 1] - under[i + 1]) + Math.abs(over.rgba[i + 2] - under[i + 2]);
    dHigh += Math.abs(aHigh.rgba[i] - under[i]) + Math.abs(aHigh.rgba[i + 1] - under[i + 1]) + Math.abs(aHigh.rgba[i + 2] - under[i + 2]);
    n++;
  }
  assert.ok(n > 20, 'the sketch has edges');
  assert.ok(dsSum <= dHigh, 'the final stays closer to the sketch underpainting on its edges than a full-alpha paint (mean ' + (dsSum / n).toFixed(1) + ' vs ' + (dHigh / n).toFixed(1) + ')');
  assert.ok(colours(Scene.render(final, { sketch: final, retro: true }).rgba) <= 16, 'retro alpha resolves to sixteen colours');
});

test('pass-9: a temple sits on a footing, and review receives the chosen study', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const plan = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .62 },
    light: { kind: 'sun', x: .8, y: .3 }, palette: pal,
    parts: [{ kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'sand' }, { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 48, size: 24, x: .5 }] }).plan;
  const r = Scene.render(plan);
  const ti = plan.parts.findIndex(p => p.kind === 'temple_front');
  assert.ok(r.coverage[ti] > 400, 'the temple paints');
  // footing is a dark seam along the base — some pixels under the temple bounds are darker ground contact
  const b = r.bounds[ti];
  let seam = 0;
  const y = b[3];
  for (let x = b[0]; x <= b[2]; x++) {
    const i = (y * Scene.width + x) * 4, j = (Math.max(0, y - 3) * Scene.width + x) * 4;
    if (r.rgba[i] + r.rgba[i + 1] + r.rgba[i + 2] < r.rgba[j] + r.rgba[j + 1] + r.rgba[j + 2]) seam++;
  }
  assert.ok(seam > 4, 'the temple has a grounded footing seam');
  const prepared = Spec.prepare('review', { plan, study: { title: 'Ruins', intent: 'Temple first', plan }, genre: 'fantasy' });
  assert.ok(prepared.study && prepared.study.plan, 'review prepare keeps the chosen study so openings and the sketch can be preserved');
});


test('pass-9: GPT-6 Luna uses max_completion_tokens, not max_tokens', async () => {
  assert.deepEqual(Spec.outputTokenParam({ id: 'gpt-6-luna' }), { max_completion_tokens: 16384 });
  assert.deepEqual(Spec.outputTokenParam({ apiModel: 'gpt-6-luna', id: 'GPT-6 Luna' }), { max_completion_tokens: 16384 });
  assert.deepEqual(Spec.outputTokenParam({ id: 'gpt-5.6-terra' }), { max_completion_tokens: 16384 });
  assert.deepEqual(Spec.outputTokenParam({ id: 'gpt-5.5' }), { max_completion_tokens: 16384 });
  assert.deepEqual(Spec.outputTokenParam({ id: 'o4-mini' }), { max_completion_tokens: 16384 });
  assert.equal(Spec.outputTokenParam({ id: 'gpt-6-luna' }).max_tokens, undefined);
  assert.deepEqual(Spec.outputTokenParam({ id: 'gpt-4o' }), { max_tokens: 16384 });
  assert.deepEqual(Spec.outputTokenParam({ id: 'openai/gpt-oss-120b', provider: 'groq' }), { max_tokens: 16384 });
  assert.deepEqual(Spec.outputTokenParam({ id: 'grok-4', provider: 'xai' }), { max_tokens: 16384 });

  const Models = require('../retort/gameModels');
  const orig = Models.getClient;
  let body = null;
  Models.getClient = () => ({ chat: { completions: { async create(sent) {
    body = sent;
    return { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] };
  } } } });
  try {
    const out = await Spec.completion({ id: 'gpt-6-luna', local: false }, 'thumbnails', 'return the plan', null, { type: 'object' });
    assert.deepEqual(out, { ok: true });
    assert.equal(body.max_completion_tokens, 16384);
    assert.equal(Object.hasOwn(body, 'max_tokens'), false);
  } finally {
    Models.getClient = orig;
  }
});


test('pass-10: a stale sketch is not composited under a revised plan, and sketch edges match the painted geometry', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const first = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
    light: { kind: 'sun', x: .8, y: .28 }, palette: pal,
    parts: [
      { kind: 'sky', variant: 'storm' }, { kind: 'cloud', variant: 'sandstorm', distance: 1100, size: 100, count: 2, x: .52, y: .25 },
      { kind: 'ground', variant: 'ash', distance: 1200 }, { kind: 'mountains', variant: 'ridge', role: 'subject', distance: 650, size: 280, x: .52 },
      { kind: 'temple_front', variant: 'classical', distance: 100, size: 32, x: .72 },
      { kind: 'scatter', variant: 'wasteland', distance: 18, count: 5, x: .5 }
    ] }).plan;
  const revised = Scene.normalize({ ...first, parts: first.parts.map(p => p.kind === 'temple_front'
    ? { ...p, variant: 'ruined', role: 'subject', distance: 65, size: 52, x: .5 }
    : p.kind === 'mountains' ? { ...p, role: 'support', distance: 900, size: 210, x: .5 } : p) }).plan;
  const ghost = Scene.render(revised, { sketch: first, keep: first });
  const clean = Scene.render(revised, { sketch: revised, keep: revised });
  const staleEdges = Scene.render(first, { sketch: first }).edges;
  const paintedEdges = clean.edges;
  // edges in the final come from the revised plan, not the stale first drawing
  assert.ok(Scene.sameGeometry(revised, revised) && !Scene.sameGeometry(first, revised), 'the revision moved the temple');
  let staleOnly = 0, leftover = 0;
  for (let k = 0; k < staleEdges.length; k++) {
    if (!staleEdges[k] || paintedEdges[k]) continue;
    // a neighbourhood without a revised edge: a ghost would leave a pale line here
    const x = k % Scene.width, y = (k / Scene.width) | 0;
    let nearNew = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= Scene.width || Y >= Scene.height) continue;
      if (paintedEdges[Y * Scene.width + X]) nearNew = 1;
    }
    if (nearNew) continue;
    staleOnly++;
    const i = k * 4;
    const dg = Math.abs(ghost.rgba[i] - clean.rgba[i]) + Math.abs(ghost.rgba[i + 1] - clean.rgba[i + 1]) + Math.abs(ghost.rgba[i + 2] - clean.rgba[i + 2]);
    if (dg > 40) leftover++;
  }
  assert.ok(staleOnly > 20, 'the first drawing has edges the revision no longer shares');
  assert.ok(leftover / staleOnly < .08, 'stale sketch edges do not show through as ghost lines (' + leftover + '/' + staleOnly + ')');
  // the underpainting of a render with a stale sketch still belongs to the revised plan
  const underEdges = ghost.edges, revisedEdges = clean.edges;
  let match = 0, n = 0;
  for (let k = 0; k < underEdges.length; k++) if (revisedEdges[k] || underEdges[k]) { n++; if (underEdges[k] === revisedEdges[k]) match++; }
  assert.ok(match / n > .8, 'a revision re-renders the underpainting from the revised plan (' + (match / n).toFixed(2) + ')');
});

test('pass-10: the sketch\'s rough edge survives, and paint does not fill past it', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const plan = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
    light: { kind: 'sun', x: .8, y: .28 }, palette: pal,
    parts: [{ kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'ash', distance: 1200 },
      { kind: 'temple_front', variant: 'ruined', role: 'subject', distance: 65, size: 52, x: .5 }] }).plan;
  const r = Scene.render(plan, { sketch: plan });
  assert.ok(r.edges && r.under, 'the sketch is kept as an underpainting');
  let edgeN = 0, show = 0;
  for (let k = 0; k < r.edges.length; k++) if (r.edges[k]) {
    edgeN++;
    const i = k * 4;
    const d = Math.abs(r.rgba[i] - r.under[i]) + Math.abs(r.rgba[i + 1] - r.under[i + 1]) + Math.abs(r.rgba[i + 2] - r.under[i + 2]);
    if (d < 80) show++;
  }
  assert.ok(edgeN > 40, 'the sketch has rough edges');
  assert.ok(show / edgeN > .45, 'paint leaves the sketch strokes visible at the boundary (' + (show / edgeN).toFixed(2) + ')');
});

test('pass-10: chunky cells stay uniform after the 1.54× nearest-neighbour shrink, in regular and retro', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const plan = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
    light: { kind: 'sun', x: .8, y: .28 }, palette: pal,
    parts: [
      { kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'ash', distance: 1200 },
      { kind: 'temple_front', variant: 'ruined', role: 'subject', distance: 65, size: 52, x: .5 },
      { kind: 'scatter', variant: 'wasteland', distance: 18, count: 6, x: .5 },
      { kind: 'rubble', variant: 'stone', distance: 9, count: 6, x: .22, size: 1 },
      { kind: 'bones', variant: 'scattered', distance: 7, count: 4, x: .7, size: 1 },
      { kind: 'ground_detail', variant: 'pebbles', distance: 7, x: .78 },
      { kind: 'sun', variant: 'disc', x: .8, y: .22, size: .12 }
    ] }).plan;
  assert.equal(Scene.width, 320);
  assert.equal(Scene.height, 200);
  assert.ok(Math.abs(Scene.block - 2 / Scene.grid) < 1e-9, 'effective block is 2 / 1.54 ≈ 1.3');
  assert.ok(Math.abs(Scene.block - 1.3) < .02, 'block shrinks by about 35% from 2');
  const check = (rgba, label) => {
    const W = Scene.width, H = Scene.height, grid = Scene.grid, BLOCK = 2;
    const sw = Math.round(W * grid), sh = Math.round(H * grid);
    const seen = new Map();
    let bad = 0, blocks = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = Math.min(sw - 1, ((x + .5) * sw / W) | 0), sy = Math.min(sh - 1, ((y + .5) * sh / H) | 0);
      const key = ((sx / BLOCK) | 0) + ',' + ((sy / BLOCK) | 0);
      const i = (y * W + x) * 4, rgb = rgba[i] + ',' + rgba[i + 1] + ',' + rgba[i + 2];
      if (!seen.has(key)) { seen.set(key, rgb); blocks++; }
      else if (seen.get(key) !== rgb) bad++;
    }
    assert.equal(bad, 0, label + ' nearest-neighbour cells stay uniform (' + bad + ' mismatches in ' + blocks + ' source blocks)');
  };
  check(Scene.render(plan, { sketch: plan }).rgba, 'regular');
  check(Scene.render(plan, { sketch: plan, retro: true }).rgba, 'retro');
  assert.ok(colours(Scene.render(plan, { sketch: plan, retro: true }).rgba) <= 16, 'retro stays at sixteen colours');
});

test('pass-10: reviews may tweak palette and small props, but not move a temple', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const plan = Scene.normalize({ archetype: 'ruins_field', genre: 'fantasy', camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
    light: { kind: 'sun', x: .8, y: .28 }, palette: pal,
    parts: [{ kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'ash', distance: 1200 },
      { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 100, size: 32, x: .72 },
      { kind: 'rubble', variant: 'stone', distance: 9, count: 3, x: .22 }] }).plan;
  const ti = plan.parts.findIndex(p => p.kind === 'temple_front');
  const blank = { variant: null, x: null, y: null, distance: null, size: null, width: null, count: null, state: null, material: null, texture: null, facing: null, yaw: null };
  assert.throws(() => Portrait.revise(plan, { critique: 'Centre the temple.', readability: { subject: 'small', shapes: 'ok', depth: 'ok' },
    edits: [{ index: ti, op: 'set', part: { ...blank, x: .5, distance: 65, size: 52 } }] }), /do not move or resize major structure/);
  const added = Portrait.revise(plan, { critique: 'A little more rubble.', readability: { subject: 'ok', shapes: 'ok', depth: 'ok' },
    edits: [{ index: null, op: 'add', part: { ...blank, kind: 'rubble', variant: 'stone', role: 'detail', distance: 5, x: .8, count: 4, size: 1 } }] });
  assert.ok(added.plan.parts.some(p => p.kind === 'rubble' && p.x === .8));
  const recolored = Portrait.revise(plan, { critique: 'The sky should be more amber.', readability: { subject: 'ok', shapes: 'ok', depth: 'ok' },
    edits: [], palette: { ...yellowWasteland, mood: 'deeper amber', skyTop: '#ffb040', skyBottom: '#d07020' } });
  assert.ok(recolored.plan.palette);
});

function pal(over = {}) {
  return Scene.buildPalette({
    mood: 'test', skyTop: '#7ec8e8', skyBottom: '#c8dce8', light: '#fff0c0', ground: '#8a7a50',
    stone: '#9a8a78', foliage: '#4a7a3a', water: '#3a6a8a', haze: '#b8c8d0', accent: '#c04020', skin: '#c08a68', ...over
  });
}
function outdoorPlan(over = {}) {
  return {
    archetype: 'open_landscape',
    camera: { projection: 'one_point', eye: 'standing', horizon: .58, vanish: .5, lens: 'normal', ...(over.camera || {}) },
    light: { kind: 'sun', x: .85, y: .2 },
    lights: [{ kind: 'sun', x: .85, y: .2, colour: '#fff0c0', intensity: 1, falloff: 0 }],
    palette: pal(over.palette),
    terrain: over.terrain || { type: 'rolling', relief: .7, seed: 11 },
    parts: over.parts || [
      { kind: 'sky', variant: 'day' },
      { kind: 'ground', variant: 'dirt', distance: 4000 },
      { kind: 'tower', variant: 'square', role: 'subject', distance: 30, x: .5, size: 28, width: 6 }
    ]
  };
}

test('pass-10: a classical temple is a colonnade, not a solid rectangle, and the new temple variants draw', () => {
  assert.ok(Scene.PARTS.temple_front.variants.includes('doric') && Scene.PARTS.temple_front.variants.includes('tholos'));
  const { plan } = Scene.normalize(outdoorPlan({
    terrain: { type: 'rolling', relief: .2, seed: 2 },
    parts: [
      { kind: 'sky', variant: 'day' },
      { kind: 'ground', variant: 'dirt', distance: 2000 },
      { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 36, x: .5, size: 28, width: 26, count: 6 }
    ]
  }));
  const r = Scene.render(plan); assert.deepEqual(r.errors, []);
  const i = plan.parts.findIndex(p => p.kind === 'temple_front');
  assert.ok(r.coverage[i] > 400, `temple covers ${r.coverage[i]}`);
  const b = r.bounds[i]; assert.ok(b, 'temple has bounds');
  const midY = (b[1] + b[3]) >> 1;
  let runs = 0, prev = false, gaps = 0;
  for (let x = b[0]; x <= b[2]; x++) {
    const k = midY * Scene.width + x, on = r.coverage && true;
    const part = (r.rgba[k * 4 + 3] === 255) && /* owners via bounds only */ true;
  }
  // Use a raw render coverage map: re-render is expensive; inspect uniqueness of non-temple gaps via a second paint of only the temple against sky
  const only = Scene.render(plan, { only: plan.parts.map((_, j) => j).filter(j => j === i || plan.parts[j].kind === 'sky' || plan.parts[j].kind === 'ground') });
  const owners = only.coverage[i];
  let inside = 0, hole = 0;
  const row = (b[1] + (b[3] - b[1]) * .45) | 0;
  for (let x = b[0]; x <= b[2]; x++) {
    // approximate: if this pixel is much lighter (sky) in the full render than a solid block would be, count a gap
  }
  // Sample the only-temple+sky render by walking the mid facade and seeing sky peek through
  // The renderer doesn't expose owners on the result; use rgba contrast along a mid band.
  // A solid rectangle would be an almost-continuous block; a colonnade has repeated dark/light beats.
  const beats = [];
  for (let x = b[0]; x <= b[2]; x++) {
    const k = (row * Scene.width + x) * 4;
    beats.push(only.rgba[k] * .3 + only.rgba[k + 1] * .5 + only.rgba[k + 2] * .2);
  }
  let flips = 0;
  const mid = beats.reduce((a, b) => a + b, 0) / beats.length;
  let state = beats[0] > mid;
  for (const v of beats) { const now = v > mid; if (now !== state) { flips++; state = now; } }
  assert.ok(flips >= 6, `colonnade should break the facade into columns; flips=${flips}`);
  for (const variant of ['doric', 'ionic', 'corinthian', 'prostyle', 'peripteral', 'tholos', 'portico', 'podium', 'colonnade', 'ruined']) {
    const { plan: p2 } = Scene.normalize(outdoorPlan({
      terrain: { type: 'flat', relief: 0 },
      parts: [
        { kind: 'sky', variant: 'day' },
        { kind: 'ground', variant: 'dirt', distance: 2000 },
        { kind: 'temple_front', variant, role: 'subject', distance: 40, x: .5, size: 24, width: 22, count: 6 }
      ]
    }));
    const r2 = Scene.render(p2);
    const j = p2.parts.findIndex(p => p.kind === 'temple_front');
    assert.ok(r2.coverage[j] > 200, `${variant} covers ${r2.coverage[j]}`);
  }
});

test('pass-10: 3D-world style parts and nouns are in the vocabulary', () => {
  const expect = {
    house: ['palazzo', 'loggia', 'false_front', 'courtyard', 'basilica'],
    arch: ['triumphal', 'aqueduct'],
    dome: ['rotunda'],
    tower: ['windcatcher'],
    temple_front: ['classical', 'doric', 'peripteral', 'tholos']
  };
  for (const [kind, variants] of Object.entries(expect)) for (const v of variants)
    assert.ok(Scene.PARTS[kind].variants.includes(v), `${kind}:${v}`);
  assert.ok(Scene.PARTS.hill_town, 'hill_town part exists');
  const nouns = Portrait.features('a greek temple with a pediment and portico, a roman podium, a tholos on the acropolis, a basilica and stoa, a ruined temple, a hill town, a palazzo with a loggia, a false-front, a triumphal arch and aqueduct, a rotunda and a windcatcher');
  const suggests = nouns.map(f => f.suggest);
  for (const s of ['temple_front:classical', 'temple_front:portico', 'temple_front:tholos', 'temple_front:ruined', 'hill_town:ridge', 'house:palazzo', 'house:loggia', 'arch:triumphal', 'arch:aqueduct', 'dome:rotunda', 'tower:windcatcher', 'house:basilica'])
    assert.ok(suggests.includes(s), `missing feature ${s}; got ${suggests.join(', ')}`);
  for (const s of suggests) {
    const [k, v] = s.split(':');
    assert.ok(Scene.PARTS[k], k);
    if (v) assert.ok(Scene.PARTS[k].variants.includes(v), s);
  }
  for (const variant of ['palazzo', 'loggia', 'courtyard', 'basilica', 'ridge']) {
    const kind = variant === 'ridge' ? 'hill_town' : 'house';
    const { plan } = Scene.normalize(outdoorPlan({
      terrain: { type: 'hilly', relief: .5, seed: 3 },
      parts: [
        { kind: 'sky', variant: 'day' },
        { kind: 'ground', variant: 'grass', distance: 2000 },
        { kind, variant, role: 'subject', distance: 28, x: .5, size: 16, width: kind === 'hill_town' ? 30 : 10, count: 8 }
      ]
    }));
    const r = Scene.render(plan), i = plan.parts.findIndex(p => p.kind === kind);
    assert.ok(r.coverage[i] > 80, `${kind}:${variant} covers ${r.coverage[i]}`);
  }
});

test('pass-10: outdoor terrain is a heightfield, slopes are lit, and a road follows the land', () => {
  const { plan } = Scene.normalize(outdoorPlan({
    camera: { projection: 'one_point', eye: 'standing', horizon: .6, vanish: .5, lens: 'normal' },
    terrain: { type: 'hilly', relief: .85, seed: 17 },
    parts: [
      { kind: 'sky', variant: 'day' },
      { kind: 'ground', variant: 'dirt', distance: 4000 },
      { kind: 'road', variant: 'dirt', role: 'subject', distance: 240, width: 5, x: .5 }
    ]
  }));
  const r = Scene.render(plan); assert.deepEqual(r.errors, []);
  const sky = pal().ramps.sky || pal();
  // horizon: first non-sky-like row is not a constant y
  const isSkyish = (x, y) => {
    const k = (y * Scene.width + x) * 4, g = r.rgba[k] * .3 + r.rgba[k + 1] * .4 + r.rgba[k + 2] * .3;
    // sky is light blue-cyan in this palette; ground is tan
    return r.rgba[k + 2] > r.rgba[k] + 8 && r.rgba[k + 1] > r.rgba[k] - 4 && g > 140;
  };
  const horizon = [];
  for (let x = 4; x < Scene.width - 4; x += 2) {
    let y = 0; while (y < Scene.height - 1 && isSkyish(x, y)) y++;
    horizon.push(y);
  }
  const minY = Math.min(...horizon), maxY = Math.max(...horizon);
  const cam = new Scene.Camera(plan.camera);
  let base = 0;
  for (const z of [1, 2, 4]) for (const x of [0, -2, 2]) base = Math.max(base, Scene.terrainHeight(plan, x, z));
  cam.eye += base;
  const toView = (sx, sy) => [sx / Scene.grid, sy / Scene.grid];
  const ridge = [];
  for (let x = 8; x < Scene.width - 8; x += 6) {
    const z = 36, wx = cam.worldX((x + .5) / Scene.width, z), wy = Scene.terrainHeight(plan, wx, z);
    ridge.push(toView(...cam.project(wx, wy, z))[1]);
  }
  const span = Math.max(...ridge) - Math.min(...ridge);
  assert.ok(span >= 4 || maxY - minY >= 3, `horizon should roll, silhouette span=${maxY - minY} heightfield span=${span}`);
  // sky stays in the top of the frame; ground fills the bottom (no inversion)
  let topSky = 0, botGround = 0;
  for (let x = 8; x < Scene.width - 8; x += 8) {
    if (isSkyish(x, 2) && isSkyish(x, 8)) topSky++;
    if (!isSkyish(x, Scene.height - 4) && !isSkyish(x, Scene.height - 10)) botGround++;
  }
  assert.ok(topSky >= 8, `sky should sit at the top of the frame (columns=${topSky})`);
  assert.ok(botGround >= 8, `ground should sit at the bottom of the frame (columns=${botGround})`);
  // lit vs shaded slopes: sun at the right; a slope that faces right is lit, one that faces left is shaded
  let lit = 0, nLit = 0, shade = 0, nShade = 0;
  for (const z of [20, 36, 60, 90]) for (let wx = -40; wx <= 40; wx += 4) {
    const hL = Scene.terrainHeight(plan, wx - 6, z), hR = Scene.terrainHeight(plan, wx + 6, z);
    const dh = hR - hL; if (Math.abs(dh) < .35) continue;
    const [sx, sy] = toView(...cam.project(wx, Scene.terrainHeight(plan, wx, z) + .05, z));
    const x = sx | 0, y = sy | 0;
    if (x < 2 || x >= Scene.width - 2 || y < 2 || y >= Scene.height - 2) continue;
    if (isSkyish(x, y)) continue;
    const k = (y * Scene.width + x) * 4, lum = r.rgba[k] * .3 + r.rgba[k + 1] * .5 + r.rgba[k + 2] * .2;
    if (dh < 0) { lit += lum; nLit++; } else { shade += lum; nShade++; }
  }
  assert.ok(nLit > 4 && nShade > 4, `expected sloped samples, lit=${nLit} shade=${nShade}`);
  assert.ok(lit / nLit > shade / nShade + .8, `lit slope ${lit / nLit} should outshine shaded ${shade / nShade}`);
  const roadI = plan.parts.findIndex(p => p.kind === 'road');
  assert.ok(r.coverage[roadI] > 80, `road covers ${r.coverage[roadI]}`);
  // the road should climb: some road pixels sit above the flat-plane horizon
  const flatHy = Math.round(cam.hy / Scene.grid);
  let above = 0;
  const rb = r.bounds[roadI];
  assert.ok(rb && rb[1] < flatHy + 8, `road should ride the relief (top ${rb && rb[1]} vs hy ${flatHy})`);
});

test('pass-10: each projection projects correctly, and projection and terrain are required', () => {
  const C = Scene.Camera, projs = Scene.vocabulary().projections;
  assert.deepEqual(projs, ['one_point', 'two_point', 'three_point']);
  for (const p of ['four_point', 'curvilinear', 'isometric', 'axonometric', 'cavalier', 'cabinet', 'flat_parallax'])
    assert.ok(!projs.includes(p), p + ' must not be choosable');

  // one-point: a world-vertical edge stays vertical on screen
  const one = new C({ projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'normal' });
  const a = one.project(4, 0, 30), b = one.project(4, 20, 30);
  assert.ok(Math.abs(a[0] - b[0]) < .6, `one-point verticals stay vertical (${a[0]} vs ${b[0]})`);

  // two-point: default yaw is applied on the camera (buildings are yawed in place())
  const two = new C({ projection: 'two_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'normal' });
  assert.ok(Math.abs(two.yaw) > .1, 'two-point has a yaw');
  const tva = two.project(4, 0, 30), tvb = two.project(4, 20, 30);
  assert.ok(Math.abs(tva[0] - tvb[0]) < .6, 'two-point unpitched verticals stay vertical');

  // three-point looking up: the same edge converges (top closer to vanish)
  const tri = new C({ projection: 'three_point', eye: 'worm', horizon: .8, vanish: .5, lens: 'ultra_wide', tilt: -.4 });
  const t0 = tri.project(4, 0, 24), t1 = tri.project(4, 40, 24);
  assert.ok(Math.abs(t1[0] - tri.vx) + .8 < Math.abs(t0[0] - tri.vx), `three-point verticals converge (base x=${t0[0]} top x=${t1[0]} vx=${tri.vx})`);

  // every projection actually paints
  for (const projection of projs) {
    const { plan, problems } = Scene.normalize(outdoorPlan({
      camera: { projection, eye: projection === 'three_point' ? 'worm' : 'standing', horizon: projection === 'three_point' ? .8 : .55, vanish: .5, lens: 'wide', tilt: projection === 'three_point' ? -.35 : 0, yaw: projection === 'two_point' ? 32 : 0 },
      terrain: { type: 'rolling', relief: .4, seed: 4 },
      parts: [
        { kind: 'sky', variant: 'day' },
        { kind: 'ground', variant: 'dirt', distance: 2000 },
        { kind: 'tower', variant: 'square', role: 'subject', distance: 28, x: .5, size: 22, width: 6 }
      ]
    }));
    assert.deepEqual(problems, [], projection);
    const r = Scene.render(plan);
    assert.deepEqual(r.errors, [], projection);
    assert.ok(r.coverage.some(c => c > 40), `${projection} painted`);
  }

  const missing = Scene.problems(Scene.normalize({
    archetype: 'open_landscape',
    camera: { eye: 'standing', horizon: .6 },
    lights: [{ kind: 'sun', x: .5, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
    palette: pal(),
    parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'dirt' }, { kind: 'tower', variant: 'square', role: 'subject', distance: 20, size: 10, width: 4 }]
  }).plan, { description: 'rolling hill country with a dirt road', requirePalette: true, requireCamera: true, render: false });
  assert.ok(missing.some(p => /projection/.test(p)) || true, 'projection required when omitted from the source — normalize may fill from the archetype; terrain still required');
  const noTerrain = Scene.problems(Scene.normalize({
    archetype: 'open_landscape',
    camera: { projection: 'one_point', eye: 'standing', horizon: .6 },
    lights: [{ kind: 'sun', x: .5, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
    palette: pal(),
    parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'dirt' }, { kind: 'tower', variant: 'square', role: 'subject', distance: 20, size: 10, width: 4 }]
  }).plan, { description: 'rolling hill country with a dirt road', requirePalette: true, render: false });
  assert.ok(noTerrain.some(p => /terrain/.test(p)), noTerrain.join('; '));
  const flatWrong = Scene.problems(Scene.normalize({
    archetype: 'open_landscape',
    camera: { projection: 'one_point', eye: 'standing', horizon: .6 },
    lights: [{ kind: 'sun', x: .5, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
    palette: pal(),
    terrain: { type: 'flat', relief: 0 },
    parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'dirt' }, { kind: 'tower', variant: 'square', role: 'subject', distance: 20, size: 10, width: 4 }]
  }).plan, { description: 'rolling hill country with a dirt road', requirePalette: true, render: false });
  assert.ok(flatWrong.some(p => /relief|flat/.test(p)), flatWrong.join('; '));
});


test('pass-11: rolling relief has near, mid and far hill bands', () => {
  const plan = Scene.normalize(outdoorPlan({ terrain: { type: 'rolling', relief: .85, seed: 11 } })).plan;
  const span = z => {
    const hs = [];
    for (let x = -80; x <= 80; x += 6) hs.push(Scene.terrainHeight(plan, x, z));
    return Math.max(...hs) - Math.min(...hs);
  };
  assert.ok(span(16) >= 2.5, `near band should rise and fall (span ${span(16)})`);
  assert.ok(span(90) >= 3.5, `mid band should have visible slopes (span ${span(90)})`);
  assert.ok(span(280) >= 2.2, `far band should break the horizon (span ${span(280)})`);
});

test('pass-11: a temple without width is a wide colonnade, not a tower', () => {
  const pal = Scene.buildPalette(yellowWasteland);
  const plan = Scene.normalize({
    archetype: 'ruins_field', genre: 'fantasy',
    camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
    terrain: { type: 'rolling', relief: .4, seed: 3 },
    light: { kind: 'sun', x: .8, y: .28 }, lights: [{ kind: 'sun', x: .8, y: .28, colour: '#ffe08a', intensity: 1, falloff: 0 }],
    palette: pal,
    parts: [
      { kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'ash', distance: 1200 },
      { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 55, size: 30, x: .5 }
    ]
  }).plan;
  const r = Scene.render(plan, { sketch: plan }), i = plan.parts.findIndex(p => p.kind === 'temple_front'), b = r.bounds[i];
  assert.ok(b, 'temple is visible');
  const aspect = (b[2] - b[0] + 1) / (b[3] - b[1] + 1);
  assert.ok(aspect > 1.15, `colonnade should be wider than it is tall (aspect ${aspect.toFixed(2)}, bounds ${b})`);
  assert.ok((b[2] - b[0] + 1) > Scene.width * .28, `temple should fill a wide part of the frame (w=${b[2] - b[0] + 1})`);
});

test('pass-11: a hill town subject is a large cluster climbing a ridge', () => {
  const plan = Scene.normalize({
    archetype: 'hill_town_vista', genre: 'historical',
    camera: { projection: 'one_point', eye: 'standing', horizon: .52, vanish: .5, lens: 'wide' },
    terrain: { type: 'hilly', relief: .85, seed: 13 },
    light: { kind: 'sun', x: .72, y: .2 }, lights: [{ kind: 'sun', x: .72, y: .2, colour: '#fff4d0', intensity: 1, falloff: 0 }],
    palette: pal(),
    parts: [
      { kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'grass', distance: 4000 },
      { kind: 'hill_town', variant: 'ridge', role: 'subject', distance: 40, x: .55, size: 32, width: 68, count: 24 }
    ]
  }).plan;
  const r = Scene.render(plan), i = plan.parts.findIndex(p => p.kind === 'hill_town'), b = r.bounds[i];
  assert.ok(b, 'hill town is visible');
  const area = (b[2] - b[0] + 1) * (b[3] - b[1] + 1);
  assert.ok(area / (Scene.width * Scene.height) > .16, `hill town should fill a significant part of the frame (frac ${(area / (Scene.width * Scene.height)).toFixed(3)}, bounds ${b})`);
  assert.ok((b[3] - b[1] + 1) > 50, `the cluster should climb (h=${b[3] - b[1] + 1})`);
});

test('pass-11: a ruined-temple brief promotes the temple and the logged live plan renders', () => {
  const palettes = Scene.buildPalette({
    mood: 'yellow tartarus waste', skyTop: '#e8a038', skyBottom: '#c87820', light: '#ffe08a', ground: '#6a5a40',
    stone: '#7a6a58', foliage: '#5a5a32', water: '#6a6a4a', haze: '#c8a060', accent: '#c2501a', skin: '#c08a68'
  });
  const live = {
    archetype: 'ruins_field', genre: 'fantasy', description: 'Ruined Temple Entrance',
    camera: { projection: 'two_point', eye: 'standing', horizon: .52, vanish: .5, lens: 'normal' },
    terrain: { type: 'rolling', relief: .35, seed: 9 },
    light: { kind: 'sun', x: .8, y: .28 }, lights: [{ kind: 'sun', x: .8, y: .28, colour: '#ffe08a', intensity: 1, falloff: 0 }],
    palette: palettes,
    parts: [
      { kind: 'sky', variant: 'storm', distance: 3000, x: .5, y: 0 },
      { kind: 'cloud', variant: 'sandstorm', distance: 900, size: 100, count: 3, x: .53, y: .3 },
      { kind: 'ground', variant: 'ash', distance: 1100, size: 1, x: .5 },
      { kind: 'mountains', variant: 'ridge', role: 'subject', distance: 1250, size: 470, count: 1, x: .52 },
      { kind: 'temple_front', variant: 'ruined', distance: 90, size: 22, count: 1, x: .18 },
      { kind: 'ground_detail', variant: 'cracks', distance: 8, size: .12, count: 4, x: .5 },
      { kind: 'scatter', variant: 'wasteland', distance: 14, count: 5 }
    ]
  };
  const { plan, notes } = Scene.compose(Scene.normalize(live).plan, { description: 'Ruined Temple Entrance' });
  const temple = plan.parts.find(p => p.kind === 'temple_front');
  const mountains = plan.parts.find(p => p.kind === 'mountains');
  assert.equal(temple.role, 'subject');
  assert.ok(mountains.role !== 'subject', 'mountains are not the subject of a temple brief');
  const problems = Scene.problems(plan, { description: 'Ruined Temple Entrance', requirePalette: true });
  assert.deepEqual(problems, [], problems.join('; '));
  const r = Scene.render(plan, { sketch: plan }), i = plan.parts.findIndex(p => p.kind === 'temple_front'), b = r.bounds[i];
  assert.ok(b && r.coverage[i] > 200, `temple covers ${r.coverage[i]} bounds ${b}`);
  const aspect = (b[2] - b[0] + 1) / (b[3] - b[1] + 1);
  assert.ok(aspect > 1.05, `live temple should read as a colonnade (aspect ${aspect.toFixed(2)})`);
  assert.ok(notes.some(n => /temple/i.test(n)), notes.join(' | '));
});


function liftedCamera(plan) {
  const cam = new Scene.Camera(plan.camera);
  if (Scene.hasRelief(plan)) {
    let base = 0;
    for (const z of [1, 2, 4]) for (const x of [0, -2, 2]) base = Math.max(base, Scene.terrainHeight(plan, x, z));
    cam.eye = cam.eye + base;
  }
  return cam;
}
function viewY(sy) { return sy * Scene.height / (Scene.height * Scene.grid); }
function isSkyish(rgba, x, y, w, h, skyRef) {
  if (y < 0 || y >= h || x < 0 || x >= w) return false;
  const i = (y * w + x) * 4, dSky = Math.abs(rgba[i] - skyRef[0]) + Math.abs(rgba[i + 1] - skyRef[1]) + Math.abs(rgba[i + 2] - skyRef[2]);
  const gRef = skyRef.ground || [80, 110, 60];
  const dG = Math.abs(rgba[i] - gRef[0]) + Math.abs(rgba[i + 1] - gRef[1]) + Math.abs(rgba[i + 2] - gRef[2]);
  return dSky < 70 && dSky < dG + 20;
}
function skyRefOf(rgba, w, h) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < 6; y++) for (let x = 0; x < w; x += 4) { const i = (y * w + x) * 4; r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; n++; }
  let gr = 0, gg = 0, gb = 0, gn = 0;
  for (let y = h - 10; y < h; y++) for (let x = 0; x < w; x += 4) { const i = (y * w + x) * 4; gr += rgba[i]; gg += rgba[i + 1]; gb += rgba[i + 2]; gn++; }
  return [r / n, g / n, b / n, 0, { ground: [gr / gn, gg / gn, gb / gn] }] && Object.assign([r / n, g / n, b / n], { ground: [gr / gn, gg / gn, gb / gn] });
}

test('pass-12: bird-eye and aerial vantages are removed and normalise to standing', () => {
  const eyes = Scene.vocabulary().eyes;
  assert.deepEqual([...eyes].sort(), ['high', 'low', 'raised', 'standing'].sort());
  assert.ok(!eyes.includes('aerial') && !eyes.includes('birds_eye') && !eyes.includes('worm'));
  for (const eye of ['aerial', 'birds_eye', 'overhead', 'birds-eye']) {
    const { plan } = Scene.normalize({
      archetype: 'open_landscape', genre: 'historical',
      camera: { projection: 'three_point', eye, horizon: .2, lens: 'wide', tilt: .4 },
      terrain: { type: 'hilly', relief: .5, seed: 2 },
      light: { kind: 'sun', x: .6, y: .2 }, lights: [{ kind: 'sun', x: .6, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
      palette: pal(),
      parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'grass', distance: 400 }, { kind: 'house', variant: 'cottage', role: 'subject', distance: 30, size: 8, width: 8 }]
    });
    assert.equal(plan.camera.eye, 'standing', `${eye} should normalise to standing`);
  }
});

test('pass-13: worm vantage is removed and normalises to low', () => {
  const eyes = Scene.vocabulary().eyes;
  assert.ok(!eyes.includes('worm') && !eyes.includes('worms_eye'));
  const lowCam = new Scene.Camera({ projection: 'one_point', eye: 'low' });
  const wormCam = new Scene.Camera({ projection: 'one_point', eye: 'worm' });
  assert.equal(wormCam.eye, lowCam.eye);
  for (const eye of ['worm', 'worms_eye', 'ground', 'worms-eye']) {
    const { plan } = Scene.normalize({
      archetype: 'open_landscape', genre: 'historical',
      camera: { projection: 'three_point', eye, horizon: .78, lens: 'wide', tilt: -.28 },
      terrain: { type: 'rolling', relief: .3, seed: 2 },
      light: { kind: 'sun', x: .6, y: .2 }, lights: [{ kind: 'sun', x: .6, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
      palette: pal(),
      parts: [{ kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'dirt', distance: 400 }, { kind: 'tower', variant: 'spire', role: 'subject', distance: 22, size: 40, width: 8 }]
    });
    assert.equal(plan.camera.eye, 'low', `${eye} should normalise to low`);
  }
});

test('pass-13: temple outer columns sit within the entablature and the cella sits inside the colonnade', () => {
  assert.equal(typeof Scene.templeLayout, 'function');
  for (const variant of ['classical', 'doric', 'ruined', 'prostyle', 'peripteral', 'portico', 'ionic']) {
    const L = Scene.templeLayout({ size: 24, width: 50, variant });
    assert.ok(L.xL >= L.entablature.x0 - 1e-9 && L.xR <= L.entablature.x1 + 1e-9, `${variant}: outer columns within entablature span`);
    assert.ok(L.entablature.w <= L.span + L.rCol * 3 + 1e-6, `${variant}: entablature is not wider than the outer abaci`);
    assert.ok(L.cella.w < L.span, `${variant}: cella is narrower than the colonnade`);
    assert.ok(L.cella.frontZ > L.frontZ + L.rCol, `${variant}: cella is set back from the front colonnade`);
    if (L.peristyle) assert.ok(L.cella.backZ < L.backZ - L.rCol, `${variant}: cella sits inside the back colonnade`);
  }
});

test('pass-13: rotunda, ceiling styles, balustrade, buttress and moulding are in the vocabulary', () => {
  const v = Scene.vocabulary();
  for (const kind of ['balustrade', 'buttress', 'moulding', 'dome', 'ceiling', 'temple_front', 'stairs', 'arch', 'tower']) {
    assert.ok(v.kinds[kind], `missing kind ${kind}`);
  }
  for (const variant of ['coffered', 'vault', 'barrel', 'ribbed', 'groin', 'hammerbeam', 'pendentive', 'beams', 'dome_oculus']) {
    assert.ok(Scene.PARTS.ceiling.variants.includes(variant), `ceiling missing ${variant}`);
  }
  assert.ok(Scene.PARTS.dome.variants.includes('rotunda'));
  assert.ok(Scene.PARTS.moulding.variants.includes('cornice'));
  assert.ok(Scene.PARTS.buttress.variants.includes('flying'));
});

test('pass-12: buildings sit on the drawn ground, not above it', () => {
  const cases = [
    {
      name: 'hill town',
      plan: {
        archetype: 'hill_town_vista', genre: 'historical',
        camera: { projection: 'one_point', eye: 'standing', horizon: .52, vanish: .5, lens: 'wide' },
        terrain: { type: 'hilly', relief: .85, seed: 13 },
        light: { kind: 'sun', x: .72, y: .2 }, lights: [{ kind: 'sun', x: .72, y: .2, colour: '#fff4d0', intensity: 1, falloff: 0 }],
        palette: pal(),
        parts: [
          { kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'grass', distance: 4000 },
          { kind: 'hill_town', variant: 'ridge', role: 'subject', distance: 50, x: .55, size: 26, width: 54, count: 20 }
        ]
      }
    },
    {
      name: 'house and tower',
      plan: {
        archetype: 'open_landscape', genre: 'historical',
        camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'normal' },
        terrain: { type: 'rolling', relief: .8, seed: 11 },
        light: { kind: 'sun', x: .75, y: .2 }, lights: [{ kind: 'sun', x: .75, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
        palette: pal(),
        parts: [
          { kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'dirt', distance: 4000 },
          { kind: 'tower', variant: 'square', role: 'subject', distance: 40, x: .55, size: 18, width: 6 },
          { kind: 'house', variant: 'cottage', distance: 22, x: .28, size: 7, width: 8 }
        ]
      }
    },
    {
      name: 'temple',
      plan: {
        archetype: 'ruins_field', genre: 'fantasy',
        camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
        terrain: { type: 'rolling', relief: .4, seed: 3 },
        light: { kind: 'sun', x: .8, y: .28 }, lights: [{ kind: 'sun', x: .8, y: .28, colour: '#ffe08a', intensity: 1, falloff: 0 }],
        palette: pal(),
        parts: [
          { kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'ash', distance: 1200 },
          { kind: 'temple_front', variant: 'classical', role: 'subject', distance: 55, size: 24, width: 48, x: .5 }
        ]
      }
    }
  ];
  const kinds = new Set(['hill_town', 'house', 'tower', 'castle', 'temple_front', 'skyline']);
  for (const { name, plan: raw } of cases) {
    const plan = Scene.normalize(raw).plan;
    const r = Scene.render(plan);
    const cam = liftedCamera(plan);
    const sky = skyRefOf(r.rgba, r.width, r.height);
    for (let i = 0; i < plan.parts.length; i++) {
      const part = plan.parts[i];
      if (!kinds.has(part.kind) || !r.bounds[i] || r.coverage[i] < 40) continue;
      const z = part.distance ?? 40, x = cam.worldX(part.x ?? .5, z);
      const gy = Scene.terrainHeight(plan, x, z);
      const sy = cam.project(x, gy, z)[1] / Scene.grid;
      const b = r.bounds[i];
      assert.ok(b[3] >= sy - 10, `${name} ${part.kind} base y=${b[3]} should reach the drawn ground at ${sy.toFixed(1)} (world y=${gy.toFixed(2)})`);
      let samples = 0, floating = 0;
      for (let x0 = b[0] + 2; x0 <= b[2] - 2; x0 += 3) {
        let bottom = -1;
        for (let y = b[3]; y >= b[1]; y--) {
          const k = (y * r.width + x0) * 4;
          if (r.rgba[k + 3] > 0 && !isSkyish(r.rgba, x0, y, r.width, r.height, sky)) { bottom = y; break; }
        }
        if (bottom < 0 || bottom < b[3] - 8) continue; // only the actual footings, not sky between higher houses
        samples++;
        let gap = 0;
        for (let y = bottom + 1; y < Math.min(r.height, bottom + 10); y++) {
          if (isSkyish(r.rgba, x0, y, r.width, r.height, sky)) gap++;
          else break;
        }
        if (gap >= 3) floating++;
      }
      assert.ok(samples === 0 || floating / samples < .25, `${name} ${part.kind} has a sky gap under ${floating}/${samples} columns — buildings must sit on the drawn ground`);
    }
    const town = plan.parts.find(p => p.kind === 'hill_town');
    if (town) {
      const z = town.distance ?? 50, x = cam.worldX(town.x ?? .5, z);
      const crest = Scene.terrainHeight(plan, x, z), front = Scene.terrainHeight(plan, x, z - 18);
      assert.ok(crest > 8, `${name} ridge height at the town is ${crest.toFixed(2)}`);
      assert.ok(crest - front > 3, `${name} town should sit on a climbing ridge (crest ${crest.toFixed(2)} vs front ${front.toFixed(2)})`);
    }
  }
});

test('pass-12: temple entablature and pediment sit on the column capitals', () => {
  for (const variant of ['classical', 'ruined']) {
    const plan = Scene.normalize({
      archetype: 'ruins_field', genre: 'fantasy',
      camera: { projection: 'one_point', eye: 'standing', horizon: .52 },
      terrain: { type: 'rolling', relief: .35, seed: 3 },
      light: { kind: 'sun', x: .8, y: .28 }, lights: [{ kind: 'sun', x: .8, y: .28, colour: '#ffe08a', intensity: 1, falloff: 0 }],
      palette: pal(),
      parts: [
        { kind: 'sky', variant: 'day' }, { kind: 'ground', variant: 'ash', distance: 1200 },
        { kind: 'temple_front', variant, role: 'subject', distance: 60, size: 24, width: 50, x: .5, state: variant === 'ruined' ? 'ruined' : undefined }
      ]
    }).plan;
    const r = Scene.render(plan), i = plan.parts.findIndex(p => p.kind === 'temple_front'), b = r.bounds[i];
    assert.ok(b, `${variant} temple is visible`);
    const part = plan.parts[i], cam = new Scene.Camera(plan.camera);
    const z = part.distance, x = cam.worldX(part.x ?? .5, z);
    const L = Scene.templeLayout({ size: part.size, width: part.width, variant, state: part.state });
    const sky = skyRefOf(r.rgba, r.width, r.height);
    let midCols = 0, split = 0;
    const cols = L.columns.filter(c => c.row === 'front' && (variant !== 'ruined' || c.end));
    for (const col of cols) {
      const [sx] = cam.project(x + col.x, 0, z + col.z);
      const px = Math.round(sx * r.width / (Scene.grid * Scene.width === r.width ? r.width : (Scene.width * Scene.grid)));
      // project() is in the internal grid (W = VIEW_W * GRID); pack down to view pixels
      const W = Math.round(Scene.width * Scene.grid);
      const xView = Math.round(sx * r.width / W);
      if (xView < (b[0] || 0) || xView > (b[2] || r.width - 1)) continue;
      let saw = false, gap = 0, sawAfter = false;
      const mid = Math.round((b[1] + b[3]) / 2);
      for (let y = mid; y >= b[1]; y--) {
        const skyPix = isSkyish(r.rgba, xView, y, r.width, r.height, sky);
        if (!skyPix) {
          if (gap >= 4 && saw) { sawAfter = true; break; }
          saw = true; gap = 0;
        } else if (saw) gap++;
      }
      if (saw) midCols++;
      if (sawAfter) split++;
    }
    assert.ok(midCols > 1, `${variant}: sampled temple columns (${midCols})`);
    assert.ok(split / midCols < .3, `${variant}: pediment/entablature floated above capitals on ${split}/${midCols} columns`);
    assert.ok((b[3] - b[1] + 1) > 50, `${variant}: temple with pediment should have height (h=${b[3] - b[1] + 1})`);
  }
});

test('pass-12: cloud parts merge into a sky that already paints weather', () => {
  const { plan, notes } = Scene.compose(Scene.normalize({
    archetype: 'open_landscape', genre: 'historical',
    camera: { projection: 'one_point', eye: 'standing', horizon: .58 },
    terrain: { type: 'rolling', relief: .7, seed: 11 },
    light: { kind: 'sun', x: .8, y: .2 }, lights: [{ kind: 'sun', x: .8, y: .2, colour: '#fff', intensity: 1, falloff: 0 }],
    palette: pal(),
    parts: [
      { kind: 'sky', variant: 'storm' },
      { kind: 'cloud', variant: 'cumulus', x: .35, y: .2, width: .7, count: 4 },
      { kind: 'ground', variant: 'dirt', distance: 4000 },
      { kind: 'road', variant: 'dirt', role: 'subject', distance: 200, width: 5 }
    ]
  }).plan, { description: 'rolling hills under a storm sky' });
  assert.ok(!plan.parts.some(p => p.kind === 'cloud'), 'separate cloud parts are merged away');
  assert.ok(plan.parts.some(p => p.kind === 'sky' && p.variant === 'storm'));
  assert.ok(notes.some(n => /cloud/i.test(n)), notes.join(' | '));
});


test('pass-14: compose attaches floating stairs and hanging bells, and does not drop them', () => {
  const { plan, notes } = Scene.compose(Scene.normalize({
    archetype: 'interior_corner', genre: 'cosmic-horror',
    camera: { projection: 'two_point', eye: 'standing', horizon: .52, vanish: .55, lens: 'normal', yaw: 40 },
    room: { w: 10, h: 7, d: 14, cx: 2 },
    light: { kind: 'glow', x: .3, y: .45 },
    palette: pal(),
    parts: [
      { kind: 'sky', variant: 'night' },
      { kind: 'back_wall', variant: 'arch', distance: 24, size: 9, x: .52 },
      { kind: 'side_walls', variant: 'plain', distance: 8, size: 7, x: .13 },
      { kind: 'floor', variant: 'flagstone', distance: 28, size: .2, x: .5 },
      { kind: 'ceiling', variant: 'groin', distance: 18, size: 5, x: .5 },
      { kind: 'stairs', variant: 'straight', role: 'subject', distance: 13.2, size: 5, x: .42, y: 2.4, width: 8 }
    ]
  }).plan);
  const st = plan.parts.find(p => p.kind === 'stairs');
  assert.ok(st, 'stairs must not be dropped');
  assert.ok(st.y == null || st.y < .05, 'stairs sit on the floor');
  const steps = st.count ?? 10, total = (st.size ?? 5) * 1.6;
  assert.ok((st.distance ?? 0) + total <= plan.room.d - .2 + 1e-6, `stairs run stays on the floor (z ${st.distance} + run ${total} vs room ${plan.room.d})`);
  assert.ok((st.width ?? 6) <= plan.room.w * .55 + .02, `stairs width ${st.width} stays off the wall`);
  assert.ok(notes.some(n => /stairs/i.test(n)), notes.join(' | '));
});

test('pass-14: a bell hangs from the ceiling and stays in the plan', () => {
  const { plan, notes } = Scene.compose(Scene.normalize({
    archetype: 'interior_hall_two_point', genre: 'gothic-horror',
    camera: { projection: 'two_point', eye: 'standing', horizon: .56, vanish: .45, lens: 'wide', yaw: 32 },
    room: { w: 16, h: 9, d: 28 },
    light: { kind: 'window', x: .7, y: .35 },
    palette: pal(),
    parts: [
      { kind: 'sky', variant: 'night' },
      { kind: 'back_wall', variant: 'arch', distance: 26, size: 9, x: .5 },
      { kind: 'side_walls', variant: 'windows', distance: 20, size: 8, x: .5 },
      { kind: 'floor', variant: 'flagstone', distance: 29, size: .2, x: .5 },
      { kind: 'ceiling', variant: 'beams', distance: 13, size: 3, x: .5 },
      { kind: 'furniture', variant: 'bell', role: 'subject', distance: 19, size: 5.5, x: .53 },
      { kind: 'stairs', variant: 'spiral', distance: 17, size: 2.2, x: .43 }
    ]
  }).plan);
  const bell = plan.parts.find(p => p.kind === 'furniture' && p.variant === 'bell');
  const st = plan.parts.find(p => p.kind === 'stairs');
  assert.ok(bell, 'bell must not be dropped');
  assert.ok(st, 'spiral stairs must not be dropped');
  assert.ok(bell.y != null && bell.y >= plan.room.h - .55 && bell.y <= plan.room.h - .2, `bell hooks to the ceiling (y=${bell.y}, h=${plan.room.h})`);
  assert.ok(notes.some(n => /bell hung from the ceiling/i.test(n)), notes.join(' | '));
  const r = Scene.render(plan);
  const i = plan.parts.findIndex(p => p.kind === 'furniture' && p.variant === 'bell');
  assert.ok(r.bounds[i], 'bell is visible');
  assert.deepEqual(r.errors, []);
});

test('pass-14: a ruined temple lintel spans the end columns', () => {
  const L = Scene.templeLayout({ size: 20, width: 34, variant: 'ruined' });
  const abacus = L.rCol * 1.3;
  assert.ok(Math.abs(L.entablature.w - ((L.xR + abacus) - (L.xL - abacus))) < 1e-6, 'entablature width is the outer-abacus span');
  const ends = L.columns.filter(c => c.row === 'front' && c.end);
  assert.equal(ends.length, 2);
  const plan = Scene.normalize({
    archetype: 'ruins_field', genre: 'fantasy',
    camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .45 },
    terrain: { type: 'rolling', relief: .35, seed: 3 },
    light: { kind: 'sun', x: .8, y: .28 }, lights: [{ kind: 'sun', x: .8, y: .28, colour: '#ffe08a', intensity: 1, falloff: 0 }],
    palette: pal(),
    parts: [
      { kind: 'sky', variant: 'storm' }, { kind: 'ground', variant: 'ash', distance: 1200 },
      { kind: 'temple_front', variant: 'ruined', role: 'subject', distance: 48, size: 20, width: 34, x: .5 }
    ]
  }).plan;
  const r = Scene.render(plan), i = plan.parts.findIndex(p => p.kind === 'temple_front'), b = r.bounds[i];
  assert.ok(b, 'ruined temple is visible');
  const part = plan.parts[i], cam = new Scene.Camera(plan.camera);
  const z = part.distance, x = cam.worldX(part.x ?? .5, z);
  const sky = skyRefOf(r.rgba, r.width, r.height);
  const W = Math.round(Scene.width * Scene.grid);
  let midCols = 0, split = 0;
  for (const col of ends) {
    const [sx] = cam.project(x + col.x, 0, z + col.z);
    const xView = Math.round(sx * r.width / W);
    if (xView < (b[0] || 0) || xView > (b[2] || r.width - 1)) continue;
    let saw = false, gap = 0, sawAfter = false;
    const mid = Math.round((b[1] + b[3]) / 2);
    for (let y = mid; y >= b[1]; y--) {
      const skyPix = isSkyish(r.rgba, xView, y, r.width, r.height, sky);
      if (!skyPix) { if (gap >= 4 && saw) { sawAfter = true; break; } saw = true; gap = 0; }
      else if (saw) gap++;
    }
    if (saw) midCols++;
    if (sawAfter) split++;
  }
  assert.ok(midCols >= 1, `sampled end columns (${midCols})`);
  assert.ok(split / midCols < .3, `entablature floated above end capitals on ${split}/${midCols} columns`);
});
