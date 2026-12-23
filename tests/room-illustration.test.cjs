'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), fsSync = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { createCanvas } = require('canvas');
const Art = require('../assets/roomIllustration'), Service = require('../retort/roomIllustration');
const Grammar = require('../assets/sceneryGrammar'), Pieces = require('../assets/sceneryPieces');
const F = require('./fixtures/room-art.cjs');
function state() {
  let run = 'test-run', coords = { x: 0, y: 0, z: 0 }, db = { '0,0,0': { name: 'The Remembered Portico',
    description: 'A fluted stone portico frames a dark doorway, with red and blue frescoes on the masonry.',
    classification: { indoor: true, biome: 'temple' }, objects: [], exits: {}, hp: 10 } };
  return { getDungeonRunId: () => run, setRun: r => { run = r; }, getLastCoords: () => coords, setCoords: c => { coords = c; },
    getRoomNameDatabase: () => JSON.stringify(db), setRoomNameDatabase: v => { db = JSON.parse(v); },
    getUpdatedGameConsole: () => 'Room Description: A second description must never override the saved prose.', db: () => db };
}
async function service(t, s, author) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holodek-room-art-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, value: Service.createService(s, { cacheDirectory: dir, author, logger: { info() {}, warn() {} } }) };
}
function render(plan, seed = 'test') { const c = createCanvas(320, 200); Art.paint(c.getContext('2d'), plan, seed); return c; }
function framedTemple(kind = 'rubble') {
  const plan = { ...F.temple(), framing: { emphasis: 'landmark', distance: 'middle' } };
  plan.layers.push({ ...F.layer(kind, 92, 42, 27, 25), ink: { outline: '0,5 90,0 100,100 0,100', texture: 'stipple' } });
  return plan;
}
test('three room compositions are distinct, deterministic, opaque and strictly sixteen-color pixel art', () => {
  const allowed = new Set(Art.palette.map(c => [1, 3, 5].map(n => parseInt(c.slice(n, n + 2), 16)).join(',')));
  const images = new Set();
  for (const plan of [F.temple(), F.spring(), F.alien()]) {
    const c = render(plan), pixels = c.getContext('2d').getImageData(0, 0, 320, 200).data;
    assert.deepEqual(c.toBuffer(), render(plan).toBuffer());
    const colors = new Set();
    for (let i = 0; i < pixels.length; i += 4) { const color = [...pixels.slice(i, i + 3)].join(',');
      assert.equal(pixels[i + 3], 255); assert.ok(allowed.has(color), color); colors.add(color); }
    assert.ok(colors.size >= 7); images.add(c.toBuffer().toString('base64'));
  }
  assert.equal(images.size, 3);
  assert.notDeepEqual(render(F.spring(), 'one').toBuffer(), render(F.spring(), 'two').toBuffer());
});
test('every component renders within a bounded canvas; unknown commands, colors and excessive plans are rejected', () => {
  const plan = F.temple(); plan.layers = Art.kinds.map((kind, i) => F.layer(kind, (i % 8) * 40, Math.floor(i / 8) * 45, 40, 45));
  assert.ok(render(plan).toBuffer().length > 500);
  for (const change of [p => { p.layers[0].kind = '<script>'; }, p => { p.sky = 16; }, p => { p.layers[0].x = Infinity; },
    p => { p.layers[0].w = 100000; }, p => { p.layers[0].x = .5; }, p => { p.layers = Array(37).fill(p.layers[0]); },
    p => { p.light = p.shadow; }]) { const p = F.temple(); change(p); assert.throws(() => Art.validate(p)); }
  const clean = Art.validate({ ...F.temple(), code: 'bad', layers: F.temple().layers.map(p => ({ ...p, label: '<bad>' })) });
  assert.equal(clean.code, undefined); assert.equal(clean.layers[0].label, undefined);
});
test('browser scenery bundle renders invented components with the same grammar as Node', () => {
  const root = { HolodekFlags: {} }; root.window = root; root.globalThis = root;
  const asset = name => fsSync.readFileSync(path.join(__dirname, '..', 'assets', name), 'utf8');
  vm.runInNewContext(asset('sceneryGrammar.browser.js'), root);
  vm.runInNewContext(asset('roomIllustration.js'), root);
  assert.equal(typeof root.SceneryGrammar.applyLayout, 'function');
  const plan = F.temple();
  plan.layers[0] = { ...plan.layers[0], kind: 'memory_tower', parts: { profile: 'taper', body: 'shaft', cap: 'cone' } };
  const browser = createCanvas(320, 200);
  root.RoomIllustration.paint(browser.getContext('2d'), plan, 'same');
  assert.deepEqual(browser.toBuffer(), render(plan, 'same').toBuffer());
  const html = fsSync.readFileSync(path.join(__dirname, '..', 'assets', 'index.html'), 'utf8');
  assert.ok(html.indexOf('/assets/sceneryGrammar.browser.js') < html.indexOf('/assets/roomIllustration.js'));
});
test('Modern paintings use unrestricted colors and richer landscape tools; only Retro quantizes them', () => {
  const Retro = require('../assets/retroGraphics'), p = F.vista(), before = JSON.stringify(p), c = render(p);
  const pixels = c.getContext('2d').getImageData(0, 0, 320, 200).data;
  const colors = new Set(); for (let i = 0; i < pixels.length; i += 4) colors.add([...pixels.slice(i, i + 3)].join(','));
  assert.ok(colors.size > 16); assert.ok(colors.has('22,63,77')); assert.equal(JSON.stringify(p), before);
  const copy = new Uint8ClampedArray(pixels), retro = Retro.palettePixels(copy, 320, 200);
  const legal = new Set(Retro.palette.map(row => row.join(',')));
  for (let i = 0; i < retro.length; i += 4) assert.ok(legal.has([...retro.slice(i, i + 3)].join(',')));
  assert.deepEqual(copy, pixels); assert.deepEqual(render(p).toBuffer(), c.toBuffer());
  const prompt = Service.prompt(Service.context(state(), '0,0,0'));
  assert.ok(prompt.includes('unrestricted #RRGGBB') && prompt.includes('description carries the day'));
});
test('Modern framed portraits use C64 pixel proportions with full color, and Retro maps them to C64 pigments', () => {
  const plan = { ...F.vista(), framing: { emphasis: 'landmark', distance: 'middle' }, lighting: 'golden_hour', palette: 'tartarus_noon' };
  plan.layers.push({ ...F.layer('fresco', 24, 108, 36, 29, '#19c5e6', '#123454', '#e933aa'), depth: 'mid' });
  const pixels = render(plan, 'console-ink').getContext('2d').getImageData(0, 0, 320, 200).data;
  const packed = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4);
  let verticalDetail = 0;
  for (let i = 0; i < packed.length; i += 2) {
    assert.equal(packed[i], packed[i + 1], `wide pixel at ${i % Art.width},${Math.floor(i / Art.width)}`);
    if (i % (2 * Art.width) < Art.width && packed[i] !== packed[i + Art.width]) verticalDetail++;
  }
  assert.ok(verticalDetail > 100, 'horizontal pairs retain independent detail on adjacent scanlines');
  const colors = new Set();
  let dark = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    assert.equal(pixels[i + 3], 255);
    colors.add(pixels[i] + ',' + pixels[i + 1] + ',' + pixels[i + 2]);
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 48) dark++;
  }
  assert.ok(colors.has('25,197,230'), 'the painted cyan stays distinct from the base terrain colors');
  assert.ok(colors.has('233,51,170'), 'the smaller magenta marks retain their local pigment');
  assert.ok(colors.size > 16, 'Modern is free to use the full RGB range');
  assert.ok(dark > 400, 'contours and shadow inks should stay near black');
  const Retro = require('../assets/retroGraphics');
  const retro = Retro.palettePixels(pixels, Art.width, Art.height);
  const legal = new Set(Retro.palette.map(rgb => rgb.join(',')));
  for (let i = 0; i < retro.length; i += 4) assert.ok(legal.has(retro.slice(i, i + 3).join(',')));
  assert.deepEqual(render(plan, 'console-ink').toBuffer(), render(plan, 'console-ink').toBuffer());
});
test('room framing keeps vistas open, places distant landmarks without centering, and sets a receding nave', () => {
  const vista = { ...F.vista(), composition: 'high_vista', layout: 'auto', framing: { emphasis: 'vista', distance: 'distant' } };
  assert.deepEqual(Grammar.applyLayout(Art.validate(vista)).layers, vista.layers);
  assert.deepEqual(Grammar.applyLayout(Art.validate({ ...vista, framing: { emphasis: 'distributed', distance: 'middle' } })).layers, vista.layers);
  const layers = vista.layers.map(p => p.kind === 'citadel' ? { ...p, x: 201, y: 49, role: 'hero' } : p);
  const castle = { ...vista, composition: 'off_center_landmark', layers, framing: { emphasis: 'landmark', distance: 'distant' } };
  const far = Grammar.applyLayout(Art.validate(castle)).layers.find(p => p.kind === 'citadel');
  assert.equal(far.depth, 'far'); assert.ok(far.h <= 44);
  assert.ok(Math.abs(far.x + far.w / 2 - (201 + 91 / 2)) <= .5);
  assert.deepEqual(Grammar.applyLayout(Art.validate({ ...castle, layout: 'manual' })).layers, layers);

  const nave = { ...F.temple(), composition: 'symmetrical_nave', layout: 'auto', framing: { emphasis: 'landmark', distance: 'middle' } };
  nave.layers = nave.layers.map(p => p.kind === 'pillar' ? { ...p, role: 'framing' } : p);
  nave.layers.push({ ...F.layer('pillar', 90, 10, 22, 165), role: 'framing' }, { ...F.layer('pillar', 214, 10, 22, 165), role: 'framing' });
  const [left, right, innerLeft, innerRight] = Grammar.applyLayout(Art.validate(nave)).layers.filter(p => p.kind === 'pillar');
  assert.ok(innerLeft.h < left.h && innerRight.h < right.h);
  assert.ok(innerLeft.y + innerLeft.h < left.y + left.h && innerRight.y + innerRight.h < right.y + right.h);
  assert.equal(nave.layers.at(-1).h, 165);
  assert.throws(() => Art.validate({ ...nave, framing: { emphasis: 'center-everything', distance: 'near' } }), /framing/);
});
test('the framed painter draws planned marks natively before widening them in Node and the browser', () => {
  const raw = { ...F.vista(), framing: { emphasis: 'vista', distance: 'distant' }, composition: 'high_vista',
    layout: 'auto', lighting: 'golden_hour', palette: 'tartarus_noon' };
  raw.layers[3].ink = { outline: '0,92 19,45 45,57 74,8 100,64 100,100 0,100', texture: 'hatch' };
  const node = render(raw, 'shared');
  const altered = { ...raw, layers: raw.layers.map(p => p.ink ? { ...p, ink: { ...p.ink, texture: 'crosshatch' } } : p) };
  assert.notDeepEqual(node.toBuffer(), render(altered, 'shared').toBuffer());
  for (const outline of ['0,0 3,3 9,9', '0,0 50,70 101,100', '0,0 100,18 20,100;']) {
    const invalid = { ...raw, layers: raw.layers.map(p => p.ink ? { ...p, ink: { ...p.ink, outline } } : p) };
    assert.throws(() => Art.validate(invalid), /ink outline/);
  }
  const inked = { ...raw, layers: raw.layers.map(p => p.kind === 'mountain' && !p.ink ? { ...p, brush: 'hatch' } : p) };
  assert.notDeepEqual(node.toBuffer(), render(inked, 'shared').toBuffer());
  const quiet = createCanvas(320, 200), canvasContext = quiet.getContext('2d');
  const putImageData = canvasContext.putImageData.bind(canvasContext);
  let writes = 0;
  canvasContext.putImageData = (image, x, y) => {
    assert.equal(++writes, 1, 'only the final pixel widening writes a raster');
    const original = canvasContext.getImageData(0, 0, Art.width, Art.height).data;
    for (let i = 0; i < original.length; i += 8) {
      for (let channel = 0; channel < 4; channel++) {
        assert.equal(image.data[i + channel], original[i + 4 + channel]);
        assert.equal(image.data[i + 4 + channel], original[i + 4 + channel]);
      }
    }
    putImageData(image, x, y);
  };
  Art.paint(canvasContext, raw, 'shared');
  assert.equal(writes, 1);
  assert.deepEqual(quiet.toBuffer(), node.toBuffer());
  const root = { HolodekFlags: { ART_CATALOG: true, ROOM_PIXEL: true } }; root.window = root;
  for (const file of ['designCatalog.js', 'sceneryGrammar.browser.js', 'roomIllustration.js'])
    vm.runInNewContext(fsSync.readFileSync(path.join(__dirname, '../assets', file), 'utf8'), root);
  const browser = createCanvas(320, 200);
  root.RoomIllustration.paint(browser.getContext('2d'), raw, 'shared');
  assert.deepEqual(browser.toBuffer(), node.toBuffer());
});

test('room projections change architecture and authored window light reaches the floor', () => {
  const plan = { ...F.vista(), view: 'interior', groundPattern: 'tiles', layout: 'manual',
    framing: { emphasis: 'distributed', distance: 'near' }, composition: 'corridor_depth' };
  const p = F.layer;
  plan.layers = [
    p('window', 66, 37, 44, 54, '#dfbe87', '#3c2741', '#fff0b3'),
    p('bookshelf', 183, 46, 112, 109, '#7b453d', '#271c31', '#edb67e'),
    p('table', 75, 126, 109, 41, '#966346', '#2c2034', '#e4bf7e'),
    p('pillar', 18, 9, 19, 177, '#947663', '#352336', '#d5ab80'),
    p('pillar', 306, 12, 18, 171, '#746671', '#36233b', '#caa582'),
    p('rubble', 23, 181, 27, 16, '#79544b', '#332438', '#a77a57'),
  ].map(layer => ({ ...layer, depth: 'mid', brush: 'cluster' }));
  assert.throws(() => Art.validate({ ...plan, projection: 'oblique' }), /projection/);
  assert.equal(new Set(Art.projections.map(projection => render({ ...plan, projection }).toBuffer().toString('base64'))).size, 4);
  const withWindow = render({ ...plan, projection: 'one_point' }).getContext('2d');
  const shut = { ...plan, projection: 'one_point', layers: [{ ...plan.layers[0], kind: 'wall' }, ...plan.layers.slice(1)] };
  const withoutWindow = render(shut).getContext('2d');
  const sample = ctx => [...ctx.getImageData(148, 179, 68, 17).data].reduce((sum, value, i) => i % 4 === 3 ? sum : sum + value, 0);
  assert.ok(sample(withWindow) > sample(withoutWindow) * 1.05);
});
test('a described pair of colonnades locks the camera and supports both rows', async () => {
  const target = { geoKey: '0,0,0', name: 'Storm Gallery', indoor: false,
    description: 'A roofless gallery faces amber storm light. Two rows of fluted columns recede toward a broken arch. Uneven cloud banks gather overhead.' };
  const plan = { ...F.vista(), view: 'courtyard', framing: { emphasis: 'landmark', distance: 'middle' } };
  plan.layers[10] = { ...plan.layers[10], kind: 'pillar' };
  plan.layers.push(F.layer('shadow', 0, 0, 320, 200, '#251526', '#251526', '#251526'));
  const $ = { user() {}, assistant: { async generation({ parameters }) {
    assert.deepEqual(parameters.view.enum, ['courtyard']);
    assert.deepEqual(parameters.projection.enum, ['one_point']);
    assert.ok(parameters.layers.type[0].type.kind.enum.includes('pillar'));
    return { content: JSON.stringify(plan) };
  } } };
  const drawn = await Service.generate($, target);
  const columns = drawn.layers.filter(layer => layer.role === 'framing');
  assert.equal(drawn.composition, 'symmetrical_nave');
  assert.equal(drawn.lighting, 'backlit_silhouette');
  assert.ok(!drawn.layers.some(p => p.kind === 'shadow'));
  assert.equal(columns.filter(layer => layer.x + layer.w / 2 < drawn.vanishing).length, 2);
  assert.equal(columns.filter(layer => layer.x + layer.w / 2 > drawn.vanishing).length, 2);
  assert.ok(columns.every(layer => layer.kind === 'pillar' && Art.brushes.includes(layer.brush)));
});
test('default framing upgrades art once and accepts an older saved recipe until a new plan is ready', async t => {
  const Flags = require('../retort/worldFlags');
  assert.equal(Flags.DEFAULTS.ROOM_ART_COMPOSITION, true);
  const flag = Flags.on;
  let enabled = false;
  t.mock.method(Flags, 'on', name => name === 'ROOM_ART_COMPOSITION' ? enabled : flag(name));
  const s = state(), target = Service.context(s, '0,0,0');
  const plan = framedTemple();
  let calls = 0;
  const { value, dir } = await service(t, s, async () => ++calls === 1 ? F.temple() : plan);
  const legacy = await value.ensure('0,0,0', 'test-run');
  enabled = true;
  assert.deepEqual(Service.accepted(legacy, Service.fingerprint(target)), legacy);
  assert.deepEqual(await value.ensure('0,0,0', 'test-run'), legacy);
  const upgraded = await value.ensure('0,0,0', 'test-run', { upgradeLegacy: true });
  assert.deepEqual(upgraded.plan.framing, plan.framing);
  assert.equal(legacy.source, upgraded.source);
  assert.ok((await fs.readdir(dir)).includes(upgraded.source + '.framed.json'));
  assert.deepEqual(await value.ensure('0,0,0', 'test-run'), upgraded);
  assert.equal(calls, 2);
  const prompt = Service.prompt(target);
  assert.match(prompt, /A far castle can be a small off-center silhouette/);
  assert.match(prompt, /A vista can have no hero/);
  assert.match(prompt, /Draw this like pixelated pen and ink/);
  assert.match(prompt, /cartoony adventure-game style/);
  assert.match(prompt, /rounded overlapping billows with dark cores and lit rims/);
  await Service.generate({ user() {}, assistant: { generation: async ({ parameters }) => {
    assert.deepEqual(parameters.framing.type.emphasis.enum, Art.framingEmphases);
    assert.deepEqual(parameters.framing.type.distance.enum, Art.subjectDistances);
    assert.deepEqual(parameters.projection.enum, Art.projections);
    assert.deepEqual(parameters.layers.type[0].type.brush.enum, Art.brushes);
    assert.equal(parameters.layers.type[0].type.ink.pattern, Art.inkPlanPattern);
    assert.equal(parameters.layers.type[0].type.depth.required, true);
    return { content: JSON.stringify({ ...plan, layers: [...plan.layers.slice(0, -1), { ...plan.layers.at(-1), ink: 'stipple 0,5 90,0 100,100 0,100' }] }) };
  } } }, target);
});
test('old framed and legacy palette rasters are repainted from their saved recipes', () => {
  for (const [plan, version] of [[framedTemple('broken_relief'), 10], [F.temple(), 1]]) {
    const source = 'a'.repeat(64), png = render(plan).toDataURL();
    const record = { version: 1, source, plan, rasters: { version, source, modern: png, retro: png } };
    const saved = Service.accepted(record, source);
    assert.deepEqual(saved.plan, plan);
    assert.equal(saved.rasters, undefined);
    record.rasters.version = Art.rasterVersion(plan);
    assert.deepEqual(Service.accepted(record, source).rasters, record.rasters);
  }
});
test('framed portraits paint surfaces, dust and farther objects behind nearer silhouettes', () => {
  const vista = F.vista();
  const backdrop = vista.layers.slice(0, 6);
  const plan = { ...vista, framing: { emphasis: 'vista', distance: 'middle' } };
  const near = { ...F.layer('obelisk', 122, 87, 52, 107, '#9d6341', '#251823', '#efb963'), depth: 'foreground' };
  const far = { ...F.layer('pillar', 139, 57, 44, 122, '#a2aebf', '#274a68', '#e9f6ef'), depth: 'foreground', variant: 'base' };
  const channel = { ...F.layer('channel', 0, 146, 320, 22, '#3c5c73', '#132c5c', '#a1d8ed'), depth: 'foreground', role: 'ground' };
  const dust = { ...F.layer('mist', 0, 100, 320, 88, '#f2983c', '#552611', '#fbd275', 10), depth: 'foreground', role: 'backdrop' };
  const paint = (...layers) => render({ ...plan, layers: [...backdrop, ...layers] });
  const overlapped = paint(near, far, dust, channel);
  assert.deepEqual(overlapped.toBuffer(), paint(channel, dust, far, near).toBuffer());
  const pixel = (image, x, y) => [...image.getContext('2d').getImageData(x, y, 1, 1).data];
  const nearOnly = paint(near);
  for (const [x, y] of [[148, 155], [155, 176], [158, 112]]) {
    assert.deepEqual(pixel(overlapped, x, y), pixel(nearOnly, x, y), `near object at ${x},${y}`);
  }
  assert.notDeepEqual(pixel(overlapped, 202, 162), pixel(nearOnly, 202, 162), 'channel outside the silhouette');
  assert.notDeepEqual(pixel(overlapped, 161, 74), pixel(nearOnly, 161, 74), 'farther pillar above the silhouette');
});
test('close contours carry heavier pressure on the shadow side than distant or lit edges', () => {
  const plan = { ...framedTemple(), view: 'landscape', horizon: 108, vanishing: 160, groundPattern: 'plain',
    ground: '#c59972', sky: '#c59972', shadow: '#151122', light: '#ffe8ab',
    layers: Array.from({ length: 6 }, (_, i) => F.layer('wall', 245 + i * 4, 170, 3, 3, '#c59972', '#3e2835', '#fff7cc')) };
  const shape = { ...F.layer('ink_test_panel', 64, 100, 40, 94, '#b97846', '#151122', '#ffe8ab'),
    ink: { outline: '0,0 100,0 100,100 0,100', texture: 'solid' } };
  const pixels = depth => render({ ...plan, layers: [...plan.layers, { ...shape, depth }] }).getContext('2d').getImageData(0, 0, 320, 200).data;
  const near = pixels('foreground'), far = pixels('far');
  const dark = (data, x) => Array.from({ length: 56 }, (_, i) => data[((122 + i) * 320 + x) * 4] < 65).filter(Boolean).length;
  assert.ok(dark(near, 63) > dark(far, 63) + 10);
  assert.ok(dark(near, 63) > dark(near, 105) + 10);
});
test('a saved nave keeps its structural painters and projected floor despite excessive custom ink', () => {
  const plan = { ...framedTemple(), composition: 'symmetrical_nave', layout: 'manual', groundPattern: 'cracked' };
  const box = { outline: '0,0 100,0 100,100 0,100', texture: 'hatch' };
  const pillar = (x, w) => ({ ...F.layer('pillar', x, 40, w, 138), role: 'framing', ink: box, assembly: { preset: 'column_ruin' } });
  const floor = { ...F.layer('floor', 0, 128, 320, 72, '#ff003c'), role: 'ground', depth: 'foreground', ink: box };
  plan.layers.push(pillar(18, 30), pillar(75, 17), pillar(224, 17), pillar(272, 30), floor);
  for (let i = 0; i < 9; i++) plan.layers.push({ ...F.layer('broken_relief', i * 10, 42, 8, 8), ink: plan.layers[11].ink });
  const repaired = Art.validate(plan);
  assert.equal(repaired.layout, 'auto');
  assert.equal(repaired.layers.filter(p => p.ink).length, 6);
  assert.ok(repaired.layers.filter(p => p.kind === 'pillar').every(p => !p.ink && !p.assembly));
  assert.ok(!repaired.layers.find(p => p.kind === 'floor').ink);
  assert.deepEqual(Art.validate(repaired), repaired);
  assert.deepEqual(render(repaired).toBuffer(), render({ ...repaired, layers: repaired.layers.filter(p => p.kind !== 'floor') }).toBuffer());
});
test('smoke rises in widening billows through the same renderer as cloud banks', () => {
  const background = { ...framedTemple(), view: 'landscape', horizon: 139, sky: '#f9d490', shadow: '#1c1226',
    ground: '#7d4a38', stone: '#533243', light: '#ffe7a2', accent: '#bc5e32', groundPattern: 'plain',
    lighting: 'backlit_silhouette', layers: Array.from({ length: 6 }, (_, i) => F.layer('wall', 0, 180 + i, 3, 3, '#7d4a38', '#1c1226', '#bc5e32')) };
  const p = F.layer('smoke', 105, 12, 105, 125, '#bc5e32', '#1c1226', '#ffe7a2', 6);
  const pixels = plan => render(plan, 'billows').getContext('2d').getImageData(0, 0, 320, 200).data;
  const clear = pixels(background), smoke = pixels({ ...background, layers: [...background.layers, p] });
  const difference = (y0, y1) => {
    let count = 0;
    for (let y = y0; y < y1; y++) for (let x = 99; x < 223; x++) {
      const k = (y * 320 + x) * 4;
      if (clear[k] - smoke[k] > 75) count++;
    }
    return count;
  };
  const lower = difference(102, 132);
  assert.ok(lower > 120 && difference(22, 52) > lower * 1.4);
  const cloud = pixels({ ...background, layers: [...background.layers, { ...p, kind: 'cloud' }] });
  assert.notDeepEqual(cloud, smoke);
});
test('Grave Master receives saved identity, enum tools and physical constraints, never private puzzle/actor state', async () => {
  const s = state(); s.db()['0,0,0'].solution = 'hidden secret'; s.db()['0,0,0'].inhabitants = { actors: { unseen: 'spy' } };
  const target = Service.context(s, '0,0,0'), prompts = [];
  const $ = { user: text => { prompts.push(text); }, assistant: { generation: async options => {
    assert.equal(options.strictParameters, true); assert.deepEqual(options.parameters.layers.type[0].type.kind.enum, Art.allKinds);
    assert.equal(options.parameters.layers.minItems, 6);
    assert.equal(options.parameters.layers.maxItems, 36);
    assert.ok(new RegExp(options.parameters.sky.pattern).test('#20202A'));
    const layer = options.parameters.layers.type[0].type;
    assert.ok(!new RegExp(layer.detail.pattern).test('soot-dark ceiling'));
    for (const [slot, variants] of Object.entries(Grammar.PART_VARIANTS))
      assert.deepEqual(layer.parts.type[slot].enum, variants);
    assert.deepEqual(layer.assembly.type.preset.enum, Grammar.presetNames());
    assert.deepEqual(layer.assembly.type.condition.enum, Grammar.CONDITIONS);
    assert.deepEqual(layer.assembly.type.roof.enum, Pieces.ROOFS);
    assert.deepEqual(layer.assembly.type.windows.enum, Pieces.WINDOWS);
    assert.deepEqual(layer.assembly.type.material.enum, Pieces.MATERIALS);
    for (const field of ['stack', 'attach', 'repeat']) {
      const refs = layer.assembly.type[field][0].enum;
      assert.ok(refs.includes('wall_seg:stone') && refs.includes('roof:onion') && refs.includes('window:arched'));
      for (const ref of refs) assert.doesNotThrow(() => Grammar.validateAssembly({ [field]: [ref] }));
    }
    return { content: JSON.stringify(framedTemple()) };
  } } };
  assert.deepEqual(await Service.generate($, target), Art.validate(framedTemple()));
  const prompt = prompts.join(''); assert.ok(prompt.includes(target.name) && prompt.includes(target.description));
  assert.ok(prompt.includes('320x200') && prompt.includes('Room name AND saved description'));
  assert.ok(prompt.includes('exact symbolic enum values, not descriptive prose'));
  assert.ok(!prompt.includes('hidden secret') && !prompt.includes('spy') && !prompt.includes('second description'));
});
test('malformed structured plans are retried, never substituted with an unrelated procedural room', async () => {
  let calls = 0;
  const $ = { user() {}, assistant: { generation: async () => ({ content: JSON.stringify(++calls === 1 ? { view: 'bad' } : framedTemple()) }) } };
  assert.deepEqual(await Service.generate($, Service.context(state(), '0,0,0')), Art.validate(framedTemple())); assert.equal(calls, 2);
  $.assistant.generation = async () => ({ content: '{}' });
  await assert.rejects(Service.generate($, Service.context(state(), '0,0,0')), /not generated/);
});
test('a Grok-style enclosed room with separate ceiling and light layers renders on its first attempt', async () => {
  const plan = framedTemple();
  plan.layers.unshift({ ...F.layer('ceiling', 0, 0, 320, 32), depth: 'far', role: 'backdrop' },
    { ...F.layer('light_rays', 126, 5, 47, 72), depth: 'mid' });
  let calls = 0;
  const target = Service.context(state(), '0,0,0');
  const result = await Service.generate({ user() {}, assistant: { generation: async () => {
    calls++;
    return { content: JSON.stringify(plan) };
  } } }, target);
  assert.equal(calls, 1);
  assert.match(Service.prompt(target), /Use ceiling with a far or backdrop role/);
  assert.equal(result.layers[0].kind, 'ceiling');
  assert.equal(result.layers[1].kind, 'light_rays');
  assert.notDeepEqual(render(result).toBuffer(), render({ ...result, layers: result.layers.slice(1) }).toBuffer());
});
test('unsupported component names and prose pigments repair only the invalid fields', async () => {
  const plan = framedTemple();
  plan.layers.unshift({ ...F.layer('sky', 0, 0, 320, 85) },
    F.layer('unknown_overhead_vault', 0, 0, 320, 32), F.layer('unknown_bone_debris', 19, 147, 48, 25));
  const detail = plan.layers[1].detail;
  plan.layers[1].detail = 'soot-dark ceiling';
  const prompts = [], requests = [];
  const user = (strings, ...values) => prompts.push(Array.isArray(strings) ? String.raw({ raw: strings }, ...values) : strings);
  const result = await Service.generate({ user, assistant: { generation: async ({ parameters }) => {
    requests.push(Object.keys(parameters));
    return { content: JSON.stringify(requests.length === 1 ? plan : { fix_0: 'ceiling', fix_1: detail, fix_2: 'rubble' }) };
  } } }, Service.context(state(), '0,0,0'));
  assert.deepEqual(requests[1], ['fix_0', 'fix_1', 'fix_2']);
  assert.match(prompts.at(-1), /unknown_overhead_vault/);
  assert.match(prompts.at(-1), /\$\.layers\[1\]\.kind/);
  assert.deepEqual(result, Art.validate({ ...plan, layers: [
    { ...plan.layers[1], kind: 'ceiling', detail }, { ...plan.layers[2], kind: 'rubble' }, ...plan.layers.slice(3),
  ] }));
});
test('generation is deduplicated, saved with its room, and persists through a missing local cache', async t => {
  const s = state(); let calls = 0, release;
  const { value } = await service(t, s, async target => { calls++; assert.equal(target.name, s.db()['0,0,0'].name); await new Promise(r => { release = r; }); return framedTemple(); });
  const first = value.ensure('0,0,0', 'test-run'), second = value.ensure('0,0,0', 'test-run');
  while (!release) await new Promise(r => setImmediate(r));
  s.db()['0,0,0'].hp = 3; s.db()['0,0,0'].objects.push('new discovery'); release();
  const record = await first; assert.deepEqual(await second, record); assert.equal(calls, 1);
  assert.equal(s.db()['0,0,0'].hp, 3); assert.deepEqual(s.db()['0,0,0'].objects, ['new discovery']);
  assert.deepEqual(s.db()['0,0,0'].illustration, record);
  const restarted = (await service(t, s, () => { throw Error('Must not call model on revisit.'); })).value;
  assert.deepEqual(await restarted.ensure('0,0,0', 'test-run'), record);
  const loaded = state(); loaded.setRoomNameDatabase(s.getRoomNameDatabase());
  assert.deepEqual(await (await service(t, loaded, () => { throw Error('Must not repaint loaded save.'); })).value.ensure('0,0,0', 'test-run'), record);
});
test('disk recipes restore a room without an API call; changed descriptions invalidate art', async t => {
  const s = state(); let calls = 0;
  const { value, dir } = await service(t, s, async () => { calls++; return framedTemple(); });
  const record = await value.ensure('0,0,0', 'test-run'); delete s.db()['0,0,0'].illustration;
  const restarted = Service.createService(s, { cacheDirectory: dir, author: () => { throw Error('No call'); } });
  assert.deepEqual(await restarted.ensure('0,0,0', 'test-run'), record);
  s.db()['0,0,0'].description += ' The roof is now broken.';
  assert.notEqual((await value.ensure('0,0,0', 'test-run')).source, record.source); assert.equal(calls, 2);
});
test('late work cannot overwrite a changed room or another campaign; failures back off', async t => {
  for (const change of [s => { s.db()['0,0,0'].name = 'A Different Room'; }, s => { s.setRun('other-run'); }]) {
    const s = state(); let release, calls = 0;
    const { value } = await service(t, s, async () => { calls++; await new Promise(r => { release = r; }); return F.temple(); });
    const work = value.ensure('0,0,0', 'test-run'); while (!release) await new Promise(r => setImmediate(r));
    change(s); release(); await assert.rejects(work, /changed/); assert.equal(s.db()['0,0,0'].illustration, undefined); assert.equal(calls, 1);
  }
  const s = state(); let calls = 0;
  const { value } = await service(t, s, async () => { calls++; throw Error('Provider unavailable'); });
  await assert.rejects(value.ensure('0,0,0', 'test-run'), /unavailable/);
  await assert.rejects(value.ensure('0,0,0', 'test-run'), /cooling down/); assert.equal(calls, 1);
  await assert.rejects(value.ensure('../outside', 'test-run'), /coordinates/);
});
test('room-art route rejects stale runs and undiscovered distant rooms', async () => {
  const s = state(), routes = {};
  Service.install({ post: (url, fn) => { routes[url] = fn; } }, s, { author: async () => F.temple() });
  for (const body of [{ runId: 'old', geoKey: '0,0,0' }, { runId: 'test-run', geoKey: '10,10,10' }]) {
    let code, result; const res = { status: n => { code = n; return res; }, json: v => { result = v; } };
    await routes['/room-illustration']({ body }, res); assert.equal(code, 409); assert.ok(result.error);
  }
});
test('older scene-based saves retain their actual room prose after leaving the room', () => {
  const s = state(), room = s.db()['0,0,0'], prose = room.description;
  room.sceneSpec = { source: { description: prose } }; room.description = 'A newly discovered room to the north.';
  s.setCoords({ x: 1, y: 0, z: 0 });
  assert.equal(Service.context(s, '0,0,0').description, prose);
  assert.equal(Art.description(room, 'Unrelated console description.'), prose);
});
test('room-image console and scenery clicks share the unlit viewer; disabled DALL-E work is removed', async () => {
  const game = await fs.readFile(path.join(__dirname, '../assets/game.js'), 'utf8');
  const world = await fs.readFile(path.join(__dirname, '../assets/worldInteractionUi.js'), 'utf8');
  const viewer = await fs.readFile(path.join(__dirname, '../assets/artViewerUi.js'), 'utf8');
  const retort = await fs.readFile(path.join(__dirname, '../retort/retortWithUserInput.js'), 'utf8');
  assert.ok(game.includes('RoomArtUi?.visit') && game.includes('room.illustration = illustration'));
  assert.ok(world.includes('ArtViewerUi?.surface(target.art)'));
  assert.ok(viewer.includes('SurfaceArt.paint') && !viewer.includes('rendererWebGL'));
  assert.ok(!retort.includes('sanitizeImage') && !retort.includes('images/generations'));
});

test('grounded portrait harness gives every model a clear roofed room with actual architecture and three depth bands', async () => {
  const target={geoKey:'0,0,0',name:'The Vault of the Vigil',description:'A roofed temple with paired columns, a high dome and inner threshold.',
    builtVisuals:{ roofed:true,natural:false,architecture:'temple',roofStyle:'domed',roomShape:'round',columns:4,modules:['colonnade','rotunda'],
      hasThreshold:true,hasDoor:true,windows:false,channel:false,lightShaft:true,ruined:true,breach:false,
      stone:'#67585b',ground:'#302c30',highlight:'#c2ad8e',light:'#d0b476',lightSource:'sun',floorTreatment:'flagstone',
      features:[{id:'feature_0',kind:'statue',label:'A deity statue',color:'#aabbcc'}],ornaments:[{kind:'fresco',surface:'wall',pigment:'#b58d4b'}]}};
  const Models=require('../retort/gameModels'),previous=Models.current().id;
  try{
    for(const model of ['qwen3.5-2b','qwen3.5-4b','qwen3.5-9b','qwen3.5-hybrid','gpt-6-luna','grok-4.20-0309-non-reasoning']){
      Models.restore(model);let calls=0;
      const plan=await Service.generate({user(){},assistant:{generation:async options=>{
        calls++;assert.ok(options.parameters.camera.enum.includes('rotunda'));
        return {content:JSON.stringify({camera:'axial_nave',focus:'threshold',lightSide:'left',accent:'#b58d4b'})};
      }}},target);
      assert.equal(calls,1);assert.equal(plan.view,'interior');
      assert.ok(plan.layers.some(l=>l.kind==='dome'));assert.ok(plan.layers.some(l=>l.kind==='arch'));
      assert.ok(plan.layers.filter(l=>l.kind==='pillar').length>=4);
      assert.deepEqual(new Set(plan.layers.map(l=>l.depth)),new Set(['far','mid','foreground']));
      assert.ok(plan.layers.every(l=>!['pyramid_stepped','dunes','palm','statue','fresco'].includes(l.kind)));
      assert.ok(render(plan).toBuffer().length>1000);
    }
    const axial=Service.composeInterior(target,{camera:'axial_nave',focus:'threshold'}),oblique=Service.composeInterior(target,{camera:'oblique_nave',focus:'architecture'});
    assert.notDeepEqual(render(axial).toBuffer(),render(oblique).toBuffer());
  }finally{Models.restore(previous);}
});
test('grounded portrait evidence excludes puzzle clues and distinguishes natural caverns from roofed architecture',()=>{
  const dungeon={layout:{width:16,height:16},cells:{'1,1':{tile:'floor'}},tiles:{},classification:{indoor:true,biome:'cave'},
    sceneSpec:{indoor:true,architecture:'cave',source:{description:'A cavern with stalactites.'},palette:{primary:'#526478'}},
    sceneRoof:{coveredCells:90,style:'rock'},surfaceArt:[{kind:'mosaic',surface:'floor',key:'1,1',label:'Clue',puzzleClue:true}]};
  const built=Service.builtVisuals(dungeon);
  assert.equal(built.roofed,true);assert.equal(built.natural,true);assert.equal(built.ornaments.length,0);
  const plan=Service.composeInterior({builtVisuals:built},{camera:'cavern_passage',focus:'cavern_depth'});
  assert.equal(plan.view,'cavern');assert.ok(plan.layers.some(l=>l.kind==='ceiling'&&l.ink));assert.ok(plan.layers.some(l=>l.kind==='ridge'));assert.ok(!plan.layers.some(l=>l.kind==='arch'));
});

test('parallel portrait and geometry helpers share stable room identity and the architecture-first contract', async () => {
  const fixture=state();fixture.db()['0,0,0'].populationComplete=true;
  let dungeon=null;fixture.getRoomDungeonForSimulation=()=>dungeon;
  const before=Service.context(fixture,'0,0,0');
  assert.equal(before.builtVisuals.roofed,true);
  const direction={camera:'vaulted_hall',focus:'architecture',lightSide:'center',accent:before.builtVisuals.light};
  const plan=await Service.generate({user(){},assistant:{generation:async()=>({content:JSON.stringify(direction)})}},before);
  assert.equal(plan.view,'interior');assert.ok(plan.layers.some(l=>l.kind==='ceiling'));
  dungeon={layout:{width:16,height:16},cells:{'1,1':{tile:'floor'}},tiles:{},classification:{indoor:true,biome:'temple'},
    sceneSpec:{indoor:true,architecture:'temple',source:{description:'A different installed vault.'}},sceneRoof:{coveredCells:96,style:'domed'}};
  const after=Service.context(fixture,'0,0,0');
  assert.equal(after.builtVisuals.roofStyle,'domed');
  assert.equal(Service.fingerprint(before),Service.fingerprint(after));
  assert.ok(Service.accepted({version:1,source:Service.fingerprint(before),plan},Service.fingerprint(after)));
});

test('terrain and building profiles choose different native portrait compositions and keep open sky open',async()=>{
  const base={roofed:false,natural:false,architecture:'ruins',genre:'fantasy',metal:false,roofStyle:'stone',roomShape:'open',
    columns:0,modules:[],hasThreshold:false,hasDoor:false,windows:false,channel:false,ruined:true,breach:false,
    stone:'#6e5c4e',ground:'#886b4e',highlight:'#d8c99e',light:'#d5b37b',sky:'#b39f78',lightSource:'sun',floorTreatment:'stone',
    features:[],ornaments:[]};
  const baseTerrain={profile:'wasteland',landforms:[],city:false,court:false,buildings:[],forest:false,fertile:false,sand:false,
    water:false,river:false,lava:false,road:false,weather:null,sun:false,moon:false};
  const fixtures=[
    {camera:'ridge_view',terrain:{profile:'badlands',landforms:['mesa','canyon','cliff'],road:true},expected:'landscape',kind:'ridge'},
    {camera:'volcanic_basin',terrain:{profile:'volcanic',landforms:['caldera','terraces'],lava:true,weather:'smoke'},expected:'landscape',kind:'lava'},
    {camera:'wooded_path',terrain:{profile:'forest',landforms:['hill','ridge'],forest:true,fertile:true,road:true},expected:'landscape',kind:'tree'},
    {camera:'riverbank',terrain:{profile:'garden',water:true,river:true,fertile:true,forest:true},expected:'landscape',kind:'river'},
    {camera:'court_axis',terrain:{city:true,court:true,buildings:['temple']},extra:{columns:3,hasThreshold:true},expected:'courtyard',kind:'pillar'},
    {camera:'street_corner',terrain:{profile:'urban',city:true,road:true,buildings:['warehouse','tower','shop']},expected:'landscape',kind:'granary'}
  ];
  const hashes=new Set();
  for(const entry of fixtures){
    const scene={...base,...entry.extra,terrain:{...baseTerrain,...entry.terrain}};
    const target={geoKey:'1,0,0',name:'Authored site',description:'An established open place.',builtVisuals:scene};
    let calls=0;
    const plan=await Service.generate({user(){},assistant:{generation:async o=>{
      calls++;assert.ok(o.parameters.camera.enum.includes(entry.camera));
      return{content:JSON.stringify({camera:entry.camera,focus:'terrain',lightSide:'left',accent:base.highlight})};
    }}},target);
    assert.equal(calls,1);assert.equal(plan.view,entry.expected);
    assert.ok(plan.layers.some(l=>l.kind===entry.kind),JSON.stringify(plan.layers.map(l=>l.kind)));
    assert.ok(!plan.layers.some(l=>['ceiling','vault','coffered_ceiling'].includes(l.kind)));
    if(entry.kind==='lava')assert.ok(plan.layers.find(l=>l.kind==='lava').ink);
    assert.deepEqual(new Set(plan.layers.map(l=>l.depth)),new Set(['far','mid','foreground']));
    hashes.add(render(plan).toBuffer().toString('base64'));
  }
  assert.equal(hashes.size,fixtures.length);
  const industrial=Service.composeInterior({builtVisuals:{...base,roofed:true,metal:true,architecture:'ship',genre:'sci-fi',use:'service',
    features:[{id:'console',kind:'machine_console',label:'pressure console'}],hasDoor:true}},{camera:'industrial_axis',focus:'architecture'});
  assert.equal(industrial.view,'interior');assert.ok(industrial.layers.some(l=>l.kind==='screen_panel'));
  assert.ok(!industrial.layers.some(l=>l.kind==='pillar'||l.kind==='dome'));
});

test('grounded portrait lets the artist draw original off-axis silhouettes and choose its tonal palette',async()=>{
  const scene={roofed:false,natural:false,architecture:'ruins',genre:'fantasy',columns:3,modules:['colonnade'],hasThreshold:true,hasDoor:false,ruined:true,
    stone:'#725947',ground:'#675440',highlight:'#dbc08c',light:'#e3b878',sky:'#b58b5a',features:[],ornaments:[],
    terrain:{profile:'badlands',landforms:['canyon'],court:true,city:false,buildings:[],colonnade:true,weather:'cloud'}};
  const target={geoKey:'2,1,0',name:'The Burning Colonnade',description:'A roofless colonnade overlooks a canyon where great flames rise beneath rolling clouds.',builtVisuals:scene};
  const brief={camera:'court_corner',focus:'monument',lightSide:'right',palette:'custom',accent:scene.light,vanishing:70.625,horizon:44.5,
    pigments:{sky:'#e9ad39',shadow:'#160c24',stone:'#a16430',light:'#fff2a0'},draw:[
      {kind:'flame',x:56.25,y:11,w:23,h:56,depth:'mid',color:'#ef7623',ink:'stipple 0,100 12,70 31,43 39,69 57,2 73,46 100,100'},
      {kind:'cloud',x:-12.5,y:-10,w:70,h:41,depth:'far',color:'#80322b'},
      {kind:'grave',x:1,y:75,w:9,h:24,depth:'foreground',color:'#a99a84'}]};
  let calls=0;
  const plan=await Service.generate({user(){},assistant:{generation:async o=>{
    calls++;assert.ok(o.parameters.draw.type[0].type.kind.enum.includes('flame'));
    assert.ok(!o.parameters.draw.type[0].type.kind.enum.includes('grave'));
    assert.ok(o.parameters.palette.enum.includes('crimson_amber')&&o.parameters.palette.enum.includes('custom'));
    return{content:JSON.stringify(brief)};
  }}},target);
  assert.equal(calls,1);assert.equal(plan.vanishing,226);assert.equal(plan.horizon,89);assert.equal(plan.shadow,'#160c24');
  assert.ok(plan.layers.some(l=>l.kind==='flame'&&l.x===180&&l.ink));
  assert.ok(plan.layers.some(l=>l.kind==='cloud'&&l.x===-40));assert.ok(!plan.layers.some(l=>l.kind==='grave'||l.kind==='ceiling'));
  const fallback=Service.composeExterior(target);
  assert.ok(fallback.layers.some(l=>l.kind==='flame'&&l.h>=60));
  assert.notDeepEqual(render(plan).toBuffer(),render(fallback).toBuffer());
  assert.equal(Art.rasterVersion(plan),12);
  const oldDensity={...plan,framing:{emphasis:plan.framing.emphasis,distance:plan.framing.distance}};
  const tonalStats=painting=>{
    const data=render(painting).getContext('2d').getImageData(0,0,320,200).data;
    let shadow=0,light=0,different=0,chroma=0;
    for(let i=0;i<data.length;i+=4){
      const luma=(data[i]*54+data[i+1]*183+data[i+2]*19)>>8;
      if(luma<40)shadow++;if(luma>205)light++;
      chroma+=Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2]);
      if(i%8===0&&(data[i]!==data[i+4]||data[i+1]!==data[i+5]||data[i+2]!==data[i+6]))different++;
    }
    return{shadow,light,different,chroma};
  };
  const fine=tonalStats(plan),coarse=tonalStats(oldDensity);
  assert.ok(fine.shadow+fine.light>coarse.shadow+coarse.light&&fine.light>=coarse.light*.75,JSON.stringify({fine,coarse}));
  assert.ok(fine.different>1000&&coarse.different===0,JSON.stringify({fine,coarse}));
  assert.ok(fine.chroma>coarse.chroma,JSON.stringify({fine,coarse}));
  const cemetery={...target,name:'The Forgotten Cemetery',description:'Gravestones rise along a misty canyon path under a lavender sky.',builtVisuals:{...scene,columns:0,modules:[],terrain:{...scene.terrain,court:false,colonnade:false,graveyard:true,road:true,weather:'mist'}}};
  const graves=Service.composeExterior(cemetery,{camera:'valley_view',vanishing:86});
  assert.equal(graves.vanishing,86);assert.equal(graves.sky,'#a58bc9');assert.ok(graves.layers.filter(l=>l.kind==='grave').length>=4);
  const blue=Service.composeExterior(cemetery,{camera:'valley_view',vanishing:86,palette:'cobalt_moon'});
  assert.equal(blue.sky,graves.sky);assert.notEqual(blue.stone,graves.stone);assert.notEqual(blue.accent,graves.accent);
  assert.notDeepEqual(render(graves).toBuffer(),render(plan).toBuffer());
});
