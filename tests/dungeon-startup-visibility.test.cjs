'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const game = fs.readFileSync(require.resolve('../assets/game'), 'utf8');
const index = fs.readFileSync(require.resolve('../assets/index.html'), 'utf8');
const renderer = fs.readFileSync(require.resolve('../assets/rendererWebGL'), 'utf8');
const dispatcher = game.slice(game.indexOf('function renderDungeonView() {'), game.indexOf('// --- Poller for the dedicated character generation task'));

test('early GPU render callbacks cannot open the empty dungeon over the opening screen', () => {
  const popup = { style: { display: 'none' } }; let queries = 0, fullscreen = 0;
  const context = { window: { currentDungeon: null, dungeonTextures: {}, setDungeonFullscreenUiState() { fullscreen++; } },
    document: { getElementById() { queries++; return popup; } }, performance, console };
  vm.runInNewContext(renderer, context);
  context.window.webglDungeonRenderer.renderScene();
  assert.equal(popup.style.display, 'none'); assert.equal(fullscreen, 0); assert.equal(queries, 0);
  context.window.currentDungeon = { cells: {} }; context.window.dungeonTextures = null;
  context.window.webglDungeonRenderer.renderScene();
  assert.equal(popup.style.display, 'none'); assert.equal(queries, 0);
});

test('the main render dispatcher does not initialize a GPU or canvas viewport before a room exists', () => {
  let renders = 0, queries = 0;
  const context = { currentDungeon: null, window: { useWebGLRenderer: true, webglDungeonRenderer: {
    init() { renders++; }, renderScene() { renders++; } } }, syncDungeonExitNavigation() {},
    getVisibleSceneObjects: () => [], playerPosX: 0, playerPosY: 0, playerAngle: 0, playerZ: 0,
    playerDungeonX: 0, playerDungeonY: 0, PLAYER_EYE_HEIGHT: .65, dungeonTextures: {}, dungeonTexturesMeta: {},
    document: { getElementById() { queries++; return {}; } } };
  vm.runInNewContext(dispatcher, context);
  context.renderDungeonView(); assert.equal(renders, 0); assert.equal(queries, 0);
  assert.equal(context.window.currentDungeon, null);
});

test('the dungeon toggle stays closed before startup and remains reversible once a room exists', () => {
  const popup = { style: { display: 'none' } }, changes = []; let renders = 0;
  const context = { window: {}, document: { getElementById: () => popup },
    setDungeonFullscreenUiState: value => changes.push(value), renderDungeonView() { renders++; } };
  vm.runInNewContext(index.slice(index.indexOf('function toggleDungeonPopup()'), index.indexOf('function toggleGameLogPopup()')), context);
  context.toggleDungeonPopup(); assert.equal(popup.style.display, 'none'); assert.equal(renders, 0);
  context.window.currentDungeon = { cells: {} };
  context.toggleDungeonPopup(); assert.equal(popup.style.display, 'block'); assert.equal(renders, 1);
  context.closeDungeonPopup(); assert.equal(popup.style.display, 'none'); assert.deepEqual(changes, [true, false]);
});

function startupHarness({ search = '', adapter = 'ANGLE (NVIDIA, GeForce RTX, Vulkan)', fail = [] } = {}) {
  const frames = [], tiers = [], inserted = [];
  let roomsShown = 0, upgrades = 0;
  const popup = { style: {} };
  const container = {
    get firstElementChild() { return inserted[0]; },
    appendChild(node) { inserted.push(node); node.parentNode = this; },
    replaceChildren(...children) { inserted.length = 0; children.forEach(node => this.appendChild(node)); }
  };
  const nodes = new Map([['dungeon-popup', popup], ['dungeon-container', container]]);
  const gl = new Proxy({
    createShader: () => ({}),
    createProgram: () => ({}),
    shaderSource(shader, source) { shader.source = source; },
    attachShader(program, shader) {
      const limit = shader.source.match(/#define WORLD_TORCH_LIMIT (\d+)/);
      if (limit) {
        program.tier = Number(limit[1]);
        tiers.push(program.tier);
      }
    },
    isContextLost: () => false,
    getShaderParameter: () => true,
    getProgramParameter: program => !fail.includes(program.tier),
    getExtension: name => name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 1 } : null,
    getParameter: () => adapter
  }, {
    get(target, key) {
      return key in target ? target[key] : /^[A-Z_0-9]+$/.test(key) ? key : () => ({});
    }
  });
  const context = {
    window: {
      location: { search }, requestAnimationFrame: job => frames.push(job),
      WebsiteRoomReady: { shown() { roomsShown++; } }
    },
    currentDungeon: null, dungeonTextures: {}, dungeonTexturesMeta: {},
    playerDungeonX: 0, playerDungeonY: 0, playerPosX: 0, playerPosY: 0, playerAngle: 0, playerZ: 0, PLAYER_EYE_HEIGHT: .65,
    document: {
      getElementById: id => nodes.get(id) || inserted.find(node => node.id === id),
      createElement: () => ({ style: {}, setAttribute() {}, getContext: () => gl })
    },
    URLSearchParams, performance, setTimeout, console: { info() {}, warn() {}, error() {} },
    syncDungeonExitNavigation() {}, getVisibleSceneObjects: () => [],
    renderDungeonViewCanvas() { assert.fail('A GPU startup failure must never run the software renderer'); },
    logDungeonCombatSync() {}, scheduleDungeonRenderingDiagnostic() {}
  };
  const scripts = [...index.matchAll(/<script src="\/assets\/(game|rendererWebGL|rendererWebGPU)\.js\?v=[^"]+"><\/script>/g)]
    .map(match => match[1]);
  assert.deepEqual(scripts, ['game', 'rendererWebGL', 'rendererWebGPU']);
  for (const name of scripts) {
    vm.runInNewContext(name === 'game' ? dispatcher : fs.readFileSync(require.resolve('../assets/' + name), 'utf8'), context);
  }
  const { webglDungeonRenderer: wrapper, webglDungeonRendererLegacy: legacy } = context.window;
  legacy.renderScene = () => {
    assert.ok(legacy.program && legacy.spriteProgram, 'A context alone cannot render');
    assert.equal(inserted[0].id, 'dungeon-renderer-loading');
    legacy.pendingViewport.replaceChildren(legacy.canvas, legacy.miniCanvas);
    legacy.pendingViewport = null;
    return true;
  };
  wrapper._upgradeToWebGPU = async () => { upgrades++; };
  return {
    wrapper, legacy, tiers, inserted, counts: () => [roomsShown, upgrades],
    async start() {
      context.currentDungeon = { geoKey: '0,0,0' };
      context.renderDungeonView();
      context.renderDungeonView();
      assert.equal(wrapper.startupState, 'pending');
      assert.equal(wrapper.gl, null);
      assert.equal(inserted[0].id, 'dungeon-renderer-loading');
      assert.deepEqual([roomsShown, upgrades, frames.length], [0, 0, 1]);
      frames.shift()();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  };
}

test('the standard shader presents its first WebGL frame before upgrading to WebGPU', async () => {
  const h = startupHarness();
  await h.start();
  assert.deepEqual(h.tiers, [64]);
  assert.equal(h.wrapper.startupState, 'ready');
  assert.equal(h.inserted[0], h.legacy.canvas);
  assert.deepEqual(h.counts(), [1, 1]);
});

test('a failed standard link and the compatibility setting both use the smaller WebGL shader', async () => {
  for (const [config, expected] of [
    [{ fail: [64] }, [64, 8]],
    [{ search: '?graphics=compat' }, [8]],
    [{ adapter: 'ANGLE (Intel, Intel(R) Graphics, D3D11)' }, [8]],
    [{ adapter: 'ANGLE (NVIDIA, GeForce RTX, D3D11)' }, [8]]
  ]) {
    const h = startupHarness(config);
    await h.start();
    assert.deepEqual(h.tiers, expected);
    assert.equal(h.wrapper.startupState, 'ready');
    assert.equal(h.inserted[0], h.legacy.canvas);
    assert.deepEqual(h.counts(), [1, 0]);
  }
});

test('failure of both WebGL shader tiers shows a graphics error and never draws the Canvas view', async () => {
  const h = startupHarness({ fail: [64, 8] });
  await h.start();
  assert.deepEqual(h.tiers, [64, 8]);
  assert.equal(h.wrapper.startupState, 'failed');
  assert.equal(h.wrapper.gl, null);
  assert.deepEqual(h.counts(), [0, 0]);
  assert.equal(h.inserted[0].id, 'dungeon-renderer-error');
  assert.match(h.inserted[0].textContent, /3D renderer/);
});
