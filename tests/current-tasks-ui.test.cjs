'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');

function fixture(ready = true) {
  const nodes = new Map(), events = {}, stored = new Map(), requests = [];
  const bounds = { consoleBottom: 300, logTop: 620, panelLeft: 900 };
  class Element {
    constructor(id = '') { this.id = id; this.children = []; this.textContent = ''; this.style = {}; this.dataset = {};
      this.attrs = {}; this.listeners = {}; this.hidden = false; this.open = false; }
    get offsetWidth() { return Number.parseFloat(this.style.width) || 260; }
    get offsetHeight() { return this.mockHeight ?? ({ summary: 82, 'current-tasks-journal': 32, li: 70 }[this.id] || 0); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    setAttribute(name, value) { this.attrs[name] = value; }
    removeAttribute(name) { delete this.attrs[name]; }
    getBoundingClientRect() {
      if (this.id === 'current-tasks-console') {
        const width = this.offsetWidth, height = Number.parseFloat(this.style.height) || 316;
        const left = Number.parseFloat(this.style.left) || bounds.panelLeft;
        const top = Number.parseFloat(this.style.top) || 302;
        return { left, top, right: left + width, bottom: top + height, width, height };
      }
      return { width: 260, top: this.id === 'game-log-popup' ? bounds.logTop : 0,
        bottom: this.id === 'phaser-popup' ? bounds.consoleBottom : 0 };
    }
    querySelectorAll() { return nodes.get('current-tasks-list').children.map(item => item.children[0]); }
    querySelector(selector) { return selector === 'summary' ? nodes.get('summary') : null; }
  }
  for (const id of ['current-tasks-console', 'current-tasks-heading', 'current-tasks-toggle', 'current-tasks-count', 'current-tasks-teaser', 'current-tasks-next',
    'current-tasks-body', 'current-tasks-list', 'current-tasks-journal', 'summary', 'phaser-popup', 'game-log-popup']) nodes.set(id, new Element(id));
  nodes.get('current-tasks-console').hidden = true;
  const data = { runId: 'run', step: 1, quest: 'The Ash Ledger', objective: { title: 'Find the ledger',
    nextAction: 'Read the carved tablet', room: 'Vault', roomKey: '2,0,0', status: 'Pending' }, contracts: [
      { id: 'job', title: 'Deliver supplies', recipient: 'Mara', request: 'Carry the packet to Mara.',
        status: 'accepted', room: 'Market', roomKey: '0,0,0' },
      { id: 'ready', title: 'Repair the gate', recipient: 'Iri', request: 'Fix the gate.',
        readyToReport: true, status: 'accepted', room: 'Market', roomKey: '0,0,0' },
      { id: 'done', status: 'completed', description: 'Old work.' }] };
  let fetchImpl = async () => ({ ok: true, json: async () => data });
  const root = { dungeonRunId: 'run', innerWidth: 1280, innerHeight: 900,
    getDungeonLifeContext: () => ({ dungeon: { geoKey: '0,0,0' } }),
    getComputedStyle: node => ({ display: 'block', paddingTop: node.id === 'current-tasks-body' ? '4px' : '0px',
      paddingBottom: node.id === 'current-tasks-body' ? '4px' : '0px',
      marginTop: node.id === 'current-tasks-journal' ? '5px' : '0px',
      borderTopWidth: node.id === 'current-tasks-console' ? '1px' : '0px',
      borderBottomWidth: node.id === 'current-tasks-console' ? '1px' : '0px' }),
    setTimeout, clearTimeout, setInterval() {}, addEventListener() {},
    sessionStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) } };
  const document = { getElementById: id => nodes.get(id), createElement: tag => new Element(tag),
    addEventListener: (name, callback) => { events[name] = callback; } };
  vm.runInNewContext(fs.readFileSync('assets/currentTasksUi.js', 'utf8'), { window: root, document,
    fetch: (path, options) => { requests.push({ path, body: JSON.parse(options.body) }); return fetchImpl(); } });
  events.DOMContentLoaded();
  if (ready) root.CurrentTasksUi.onDungeonReady({ cells: {}, layout: {}, _meta: { runId: 'run' } });
  return { root, nodes, data, requests, stored, bounds, events, fetch: impl => { fetchImpl = impl; } };
}

test('current tasks stay hidden until a playable room opens the game consoles', async () => {
  const f = fixture(false), panel = f.nodes.get('current-tasks-console');
  await f.root.CurrentTasksUi.refresh();
  assert.equal(panel.hidden, true);
  assert.equal(f.requests.length, 0);
  f.root.CurrentTasksUi.onServerEvent({ type: 'dungeonRun', runId: 'run' });
  f.root.CurrentTasksUi.onDungeonReady({ cells: {}, layout: null });
  assert.equal(panel.hidden, true);
  f.root.CurrentTasksUi.onDungeonReady({ cells: {}, layout: {}, _meta: { runId: 'run' } });
  await f.root.CurrentTasksUi.refresh();
  assert.equal(panel.hidden, false);
});

test('task console prioritizes ready work, shows the current action, and preserves the selected task', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.requests[0].path, '/journal/view');
  assert.deepEqual(f.requests[0].body, { runId: 'run' });
  assert.equal(f.nodes.get('current-tasks-count').textContent, '3');
  assert.equal(f.nodes.get('current-tasks-teaser').textContent, 'Job');
  assert.match(f.nodes.get('current-tasks-next').textContent, /Return to Iri/);
  const options = f.nodes.get('current-tasks-list').children.map(item => item.children[0]);
  assert.match(options[0].children[0].textContent, /Repair the gate/);
  options[1].listeners.click();
  assert.equal(f.nodes.get('current-tasks-teaser').textContent, 'Job');
  assert.equal(f.nodes.get('current-tasks-next').textContent, 'Carry the packet to Mara.');
  assert.equal(f.nodes.get('current-tasks-console').open, false);
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.nodes.get('current-tasks-next').textContent, 'Carry the packet to Mara.');
  assert.equal(f.nodes.get('current-tasks-console').style.top, '302px');
  assert.equal(f.nodes.get('current-tasks-console').style.height, '316px');
  assert.equal(f.nodes.get('current-tasks-console').style.maxHeight, '');
  assert.equal(f.nodes.get('current-tasks-console').style.width, '200px');
});

test('task console keeps two-pixel clearance when surrounding consoles resize', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  f.bounds.consoleBottom = 410;
  f.bounds.logTop = 580;
  f.root.CurrentTasksUi.place();
  const panel = f.nodes.get('current-tasks-console');
  assert.equal(panel.style.top, '412px');
  assert.equal(panel.style.height, '166px');
  assert.equal(Number.parseInt(panel.style.top) - f.bounds.consoleBottom, 2);
  assert.equal(f.bounds.logTop - Number.parseInt(panel.style.top) - Number.parseInt(panel.style.height), 2);
  panel.open = true;
  f.root.CurrentTasksUi.place();
  assert.equal(panel.style.width, '260px');
});

test('task arrow expands and collapses without dragging the console', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  const panel = f.nodes.get('current-tasks-console'), heading = f.nodes.get('current-tasks-heading');
  const arrow = f.nodes.get('current-tasks-toggle');
  heading.listeners.pointerdown({ button: 0, target: { closest: () => arrow }, pointerId: 3, clientX: 920, clientY: 320 });
  f.events.pointermove({ pointerId: 3, clientX: 820, clientY: 400 });
  assert.equal(panel.style.left, undefined);
  let prevented = false, stopped = false;
  const click = { preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } };
  arrow.listeners.click(click);
  assert.equal(panel.open, true);
  assert.equal(panel.style.width, '260px');
  assert.equal(panel.style.height, '269px');
  assert.equal(arrow.attrs['aria-expanded'], 'true');
  assert.equal(arrow.attrs['aria-label'], 'Collapse current tasks');
  assert.equal(prevented && stopped, true);
  arrow.listeners.click(click);
  assert.equal(panel.open, false);
  assert.equal(panel.style.height, '316px');
  assert.equal(arrow.attrs['aria-expanded'], 'false');
  assert.equal(arrow.attrs['aria-label'], 'Expand current tasks');
});

test('expanded task list escapes a manually resized panel and restores its size', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  const panel = f.nodes.get('current-tasks-console'), arrow = f.nodes.get('current-tasks-toggle');
  const rect = panel.getBoundingClientRect();
  panel.listeners.pointerdown({ button: 0, pointerId: 4, clientX: rect.right - 5, clientY: rect.bottom - 5 });
  panel.style.width = '230px';
  panel.style.height = '240px';
  f.events.pointerup({ pointerId: 4 });
  arrow.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(panel.style.height, '269px');
  assert.equal(panel.style.width, '230px');
  arrow.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(panel.style.height, '240px');
  await f.root.CurrentTasksUi.refresh();
  assert.equal(panel.style.height, '240px');
});

test('expanded task list stays inside a short viewport', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  f.root.innerHeight = 500;
  f.nodes.get('current-tasks-toggle').listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(f.nodes.get('current-tasks-console').style.height, '193px');
});

test('expanded height follows only the first two task rows', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  const panel = f.nodes.get('current-tasks-console'), rows = f.nodes.get('current-tasks-list').children;
  rows[0].mockHeight = 140;
  rows[1].mockHeight = 90;
  rows[2].mockHeight = 300;
  f.nodes.get('current-tasks-toggle').listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(panel.style.height, '359px');
  rows[2].mockHeight = 600;
  f.root.CurrentTasksUi.place();
  assert.equal(panel.style.height, '359px');
});

test('task console drags from its title without toggling and keeps its manual position', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  const panel = f.nodes.get('current-tasks-console'), heading = f.nodes.get('current-tasks-heading');
  heading.listeners.pointerdown({ button: 0, pointerId: 1, clientX: 920, clientY: 320 });
  f.events.pointermove({ pointerId: 1, clientX: 820, clientY: 400 });
  assert.equal(panel.style.left, '800px');
  assert.equal(panel.style.top, '382px');
  assert.equal(panel.style.right, 'auto');
  let blocked = false;
  heading.listeners.click({ preventDefault() { blocked = true; }, stopPropagation() {} });
  assert.equal(blocked, true);
  f.events.pointerup({ pointerId: 1 });
  f.bounds.consoleBottom = 410;
  await f.root.CurrentTasksUi.refresh();
  assert.equal(panel.style.top, '382px');
  assert.equal(panel.style.left, '800px');
});

test('task console retains a user-resized width and height after refresh', async () => {
  const f = fixture();
  await f.root.CurrentTasksUi.refresh();
  const panel = f.nodes.get('current-tasks-console');
  const rect = panel.getBoundingClientRect();
  panel.listeners.pointerdown({ button: 0, pointerId: 2, clientX: rect.right - 5, clientY: rect.bottom - 5 });
  panel.style.width = '230px';
  panel.style.height = '260px';
  f.events.pointerup({ pointerId: 2 });
  f.bounds.logTop = 550;
  await f.root.CurrentTasksUi.refresh();
  assert.equal(panel.style.width, '230px');
  assert.equal(panel.style.height, '260px');
  assert.equal(panel.style.top, '302px');
});

test('later quest stages remain selectable but are marked locked', async () => {
  const f = fixture();
  f.data.route = [{ stage: 'hook', status: 'Current', action: 'Read the notice' },
    { stage: 'vault', status: 'Planned', action: 'Open the sealed vault', room: 'Old vault', roomKey: '2,0,0' },
    { stage: 'done', status: 'Visited', action: 'Old action' }];
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.nodes.get('current-tasks-count').textContent, '4');
  const options = f.nodes.get('current-tasks-list').children.map(item => item.children[0]);
  const locked = options.at(-1);
  assert.match(locked.children[0].textContent, /Quest \(locked\): Open the sealed vault/);
  assert.equal(locked.children[1].textContent, 'Finish the earlier quest step to unlock.');
  locked.listeners.click();
  assert.equal(f.nodes.get('current-tasks-teaser').textContent, 'Locked quest step');
  assert.equal(f.nodes.get('current-tasks-next').textContent, 'Open the sealed vault');
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.nodes.get('current-tasks-next').textContent, 'Open the sealed vault');
});

test('task console excludes unfinished offers and old completions and renders authored text safely', async () => {
  const f = fixture();
  f.data.contracts = [{ id: 'offer', status: 'offered', description: 'Not accepted.' },
    { id: 'active', status: 'accepted', recipient: 'Mara', description: '<img onerror="fail()">' }];
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.nodes.get('current-tasks-count').textContent, '2');
  const option = f.nodes.get('current-tasks-list').children.map(item => item.children[0])
    .find(button => button.dataset.taskKey === 'contract:active');
  assert.equal(option.children[1].textContent, '<img onerror="fail()">');
  assert.equal(option.children[1].innerHTML, undefined);
  f.root.dungeonRunId = null;
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.nodes.get('current-tasks-console').hidden, true);
});

test('late journal replies cannot overwrite a different game', async () => {
  const f = fixture(); let release;
  f.fetch(() => new Promise(resolve => { release = resolve; }));
  const pending = f.root.CurrentTasksUi.refresh();
  f.root.CurrentTasksUi.onServerEvent({ type: 'dungeonRun', runId: 'next-run' });
  f.root.dungeonRunId = 'next-run';
  release({ ok: true, json: async () => f.data });
  await pending;
  assert.equal(f.nodes.get('current-tasks-console').hidden, true);
});

test('next quest preparation and failure are visible without issuing another command', async () => {
  const f = fixture();
  f.data.objective = null;
  f.data.contracts = [];
  f.data.pendingNextStep = true;
  await f.root.CurrentTasksUi.refresh();
  assert.match(f.nodes.get('current-tasks-next').textContent, /Preparing your next quest step/);
  f.root.CurrentTasksUi.onServerEvent({ type: 'quest_step_failed', runId: 'run' });
  await f.root.CurrentTasksUi.refresh();
  assert.match(f.nodes.get('current-tasks-next').textContent, /Quest preparation failed/);
  f.root.CurrentTasksUi.onServerEvent({ type: 'quest_step_ready', runId: 'run' });
  await f.root.CurrentTasksUi.refresh();
  assert.match(f.nodes.get('current-tasks-next').textContent, /Preparing your next quest step/);
});

test('journal projects the next quest action and accepted mission identity without changing state', () => {
  const Journal = require('../retort/adventureJournal');
  const database = { '0,0,0': {}, '1,0,0': { name: 'Vault', minorMissions: {
    a: { id: 'a', title: 'Find the seal', status: 'accepted', recipient: 'Sera', roomKey: '1,0,0',
      description: 'Long description.', requestDescription: 'Bring the seal.', readyToReport: false } } } };
  const task = { type: 'retrieve', desc: 'Retrieve the seal.', status: 'Pending',
    story: { id: 'story', title: 'The Seal', hook: { roomKey: '1,0,0' },
      stages: [{ id: 'hook', kind: 'read', name: 'Vault notice', roomKey: '1,0,0' }] } };
  const state = { getRoomNameDatabase: () => JSON.stringify(database), getCurrentTasks: () => [task],
    getCurrentTaskIndex: () => 0, getDungeonRunId: () => 'run', getCurrentQuest: () => 'The Seal' };
  const view = Journal.project(state);
  assert.equal(view.objective.nextAction, 'Read "Vault notice"');
  assert.equal(view.objective.room, 'Vault');
  assert.equal(view.contracts[0].id, 'a');
  assert.equal(view.contracts[0].request, 'Bring the seal.');
  assert.equal(view.contracts[0].readyToReport, false);
  assert.equal(state.getRoomNameDatabase(), JSON.stringify(database));
});

test('saved resident requests display the recipient required by the actual handoff', async () => {
  const Journal = require('../retort/adventureJournal'), Favors = require('../retort/residentFavors');
  const roomKey = '0,0,0', roomName = 'Ruined Temple Entrance';
  const floor = require('../retort/hostLocalFloors').identity();
  const missions = [
    { id: 'knife', title: 'The Knife’s Welcome', item: 'temple entry bone knife', recipient: 'Tavren Pell', invitationPending: true, status: 'accepted' },
    { id: 'mantle', title: 'The Mantle That Carried Grief', item: 'storm worn burial mantle', recipient: 'Vaskel Emberjaw', status: 'completed' }
  ].map(({ item, ...mission }) => {
    const instruction = mission.id === 'knife' ? `Find the ${item} and give it to Vezra Cleftwing.` : `Bring the ${item} to me so I can study it.`;
    return { ...mission, roomKey, roomName, floor, type: 'resident-favor', source: Favors.SOURCE, runId: 'run', acceptedAt: 1,
      requestDescription: instruction, description: instruction, offer: instruction,
      objective: { kind: 'retrieve', planVersion: 1, item, instruction },
      progress: mission.status === 'accepted' ? `0/1 conditions verified. ${instruction}` : 'Request complete. The work is verified.',
      ...(mission.invitationPending ? { reward: { type: 'recruitment' } } : {}) };
  });
  const saved = JSON.stringify({ [roomKey]: { name: roomName, minorMissions: { knife: missions[0], mantle: missions[1] } } });
  const state = { getRoomNameDatabase: () => saved, getDungeonRunId: () => 'run', getLastCoords: () => ({ x: 0, y: 0, z: 0 }) };
  const data = Journal.project(state);
  const [knife, mantle] = data.contracts;
  assert.match(knife.description, /Give temple entry bone knife to Tavren Pell\./);
  assert.doesNotMatch(JSON.stringify(knife), /Vezra Cleftwing|Completion:/);
  assert.equal(knife.progress, '0/1 conditions verified.');
  assert.match(mantle.description, /Give storm worn burial mantle to Vaskel Emberjaw\./);
  assert.doesNotMatch(JSON.stringify(data.contracts), /\bme\b/i);
  assert.match(JSON.parse(saved)[roomKey].minorMissions.knife.offer, /Vezra Cleftwing/);
  const invitation = Favors.presentation(state).find(m => m.id === 'knife');
  assert.equal(invitation.description, knife.description);
  assert.equal(invitation.progress, knife.progress);
  const receipt = { id: 'give', source: 'engine-give-item-v1', item: missions[0].objective.item, at: 2 };
  for (const recipient of ['Vezra Cleftwing', 'Tavren Pell']) {
    assert.equal(Favors.assess(missions[0], { [roomKey]: { itemTransfers: [{ ...receipt, recipient }] } }).passed,
      recipient === 'Tavren Pell');
  }
  const f = fixture();
  f.fetch(async () => ({ ok: true, json: async () => data }));
  await f.root.CurrentTasksUi.refresh();
  assert.equal(f.nodes.get('current-tasks-count').textContent, '1');
  const action = f.nodes.get('current-tasks-next').textContent;
  assert.match(action, /Give temple entry bone knife to Tavren Pell\./);
  assert.doesNotMatch(action, /Vezra Cleftwing/);
  const conversation = Favors.taskPresentation({ ...missions[0],
    objective: { kind: 'conversation', planVersion: 1, instruction: 'Tell me what draws you beyond this entrance.' } });
  assert.match(conversation.request, /Tell Tavren Pell what draws you beyond this entrance\./);
});

test('journal exposes known future quest actions as planned without advancing them', () => {
  const Journal = require('../retort/adventureJournal'), Q = require('../retort/questProgress');
  const task = { type: 'retrieve', desc: 'Recover the seal.', status: 'Pending',
    story: { id: 'story', title: 'The Seal', hook: { roomKey: '0,0,0' }, stages: [
      { id: 'hook', kind: 'read', name: 'Notice', roomKey: '0,0,0' },
      { id: 'objective', kind: 'objective', text: 'Recover the seal.', roomKey: '1,0,0' },
      { id: 'resolution', kind: 'dialogue', actor: 'Sera', roomKey: '1,0,0' }] } };
  const database = { '0,0,0': { name: 'Entry', questScenes: { story: {
    source: 'engine-quest-scene-v1', taskBinding: Q.taskBinding(task), stage: 'objective',
    history: [{ from: 'hook', to: 'objective', evidence: { kind: 'read' } }] } } },
  '1,0,0': { name: 'Vault' } };
  const before = JSON.stringify(database);
  const view = Journal.project({ getRoomNameDatabase: () => JSON.stringify(database),
    getCurrentTasks: () => [task], getCurrentTaskIndex: () => 0, getDungeonRunId: () => 'run' });
  assert.equal(view.route.find(stage => stage.stage === 'objective').status, 'Current');
  assert.deepEqual(view.route.find(stage => stage.stage === 'resolution'), {
    stage: 'resolution', room: 'Vault', roomKey: '1,0,0', actor: 'Sera',
    action: 'Speak with Sera', status: 'Planned' });
  assert.equal(JSON.stringify(database), before);
});

test('current task panel is mounted between the two right-side consoles', () => {
  const html = fs.readFileSync('assets/index.html', 'utf8');
  assert.ok(html.indexOf('id="phaser-popup"') < html.indexOf('id="current-tasks-console"'));
  assert.ok(html.indexOf('id="current-tasks-console"') < html.indexOf('id="game-log-popup"'));
  assert.match(html, /currentTasksUi\.js\?v=current-tasks-8/);
  assert.match(html, /id="current-tasks-toggle"[^>]*aria-controls="current-tasks-body"/);
  const css = html.slice(html.indexOf('#current-tasks-console {'), html.indexOf('#party-icon-dock'));
  assert.match(css, /font-size: 5\.5pt/);
  assert.match(css, /resize: both/);
  assert.match(css, /#current-tasks-list\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /\.current-tasks-heading\s*\{[^}]*background:\s*#333/);
  assert.match(css, /\.current-tasks-heading\s*\{[^}]*cursor:\s*grab/);
  assert.match(css, /#current-tasks-console summary\s*\{[^}]*background:\s*#000/);
  assert.match(html, /<span>Current Task<\/span>/);
  assert.doesNotMatch(css, /text-overflow:\s*ellipsis/);
  const fonts = fs.readFileSync('assets/gameUiFonts.css', 'utf8');
  const pixels = fs.readFileSync('assets/gameUiPixels.css', 'utf8');
  assert.match(fonts, /#phaser-header, #game-log-header, #current-tasks-heading/);
  assert.match(pixels, /#phaser-header, #game-log-header, #current-tasks-heading/);
});
