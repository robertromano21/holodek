'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Models = require('../retort/gameModels');
const Adjudication = require('../retort/holodekAdjudication');
const Narration = require('../retort/holodekNarration');
const Favors = require('../retort/residentFavors');

function fakeAgent(modelId, responders) {
  const calls = [];
  let idx = 0;
  const makeConv = () => {
    const conv = {
      model: modelId,
      temperature: 0.7,
      messages: [],
      user: async (...args) => { conv.messages.push({ role: 'user', content: String(args[0]) }); },
      assistant: {
        generation: async (settings) => {
          const profile = Models.profile(conv.model);
          const route = Models.resolveHybridModel(profile, { component: settings.component, tier: settings.tier });
          calls.push({ component: settings.component, tier: settings.tier, resolvedModel: route.model, resolvedTier: route.tier, parameters: settings.parameters });
          const fn = typeof responders === 'function' ? responders : responders[idx++];
          if (!fn) throw new Error('Unexpected LLM call #' + calls.length + ' component=' + settings.component);
          const payload = typeof fn === 'function' ? fn(settings, route, calls.length) : fn;
          return { content: typeof payload === 'string' ? payload : JSON.stringify(payload) };
        }
      },
      run: async (work) => work(makeConv())
    };
    return conv;
  };
  return { $: makeConv(), calls };
}

test('call-site routing on qwen3.5-hybrid sends hard adjudication/XP to 4B, routine classification/speech to 2B, and leaves API routes untouched', () => {
  const hybrid = Models.catalog.find(r => r.id === 'qwen3.5-hybrid');
  for (const comp of ['action-xp', 'action-range-plan', 'action-range-outcome', 'action-outcomes', 'npc-recruitment-ruling', 'conversation-adjudication']) {
    const r = Models.resolveHybridModel(hybrid, { component: comp });
    assert.equal(r.model, 'qwen3.5-4b', comp + ' should route to 4B');
    assert.equal(r.tier, 'heavy', comp + ' should be heavy tier');
  }
  for (const comp of ['action-kind', 'action-gate', 'npc-live-speech', 'environment-intent']) {
    const r = Models.resolveHybridModel(hybrid, { component: comp });
    assert.equal(r.model, 'qwen3.5-2b', comp + ' should route to 2B');
    assert.equal(r.tier, 'ordinary', comp + ' should be ordinary tier');
  }
  // API routes are completely untouched regardless of component or tier
  for (const apiId of ['gpt-6-luna', 'gpt-4.1-mini']) {
    const apiProfile = Models.catalog.find(r => r.id === apiId);
    const r1 = Models.resolveHybridModel(apiProfile, { component: 'action-xp', tier: 'heavy' });
    const r2 = Models.resolveHybridModel(apiProfile, { component: 'action-kind', tier: 'ordinary' });
    assert.equal(r1.model, apiId);
    assert.equal(r1.tier, null);
    assert.equal(r2.model, apiId);
    assert.equal(r2.tier, null);
  }
});

test('engine XP eligibility skips routine and failed actions with 0 LLM calls and applies fixed awards directly', async () => {
  const prev = Models.snapshot().id;
  Models.restore('qwen3.5-hybrid');
  const routeEvents = [];
  const off = Models.onDecisionRoute(ev => routeEvents.push(ev));
  try {
    const { $, calls } = fakeAgent('qwen3.5-hybrid', () => { throw new Error('LLM should not be called'); });

    const failedInitial = {
      Action: 'Search',
      'Dice Rolls': [{ character: 'Robert', roll: 3 }],
      Outcomes: [{ character: 'Robert', outcome: 'Robert slips on the wet ledge and gains nothing.' }],
      metadata: [{ actor: 'Robert', result: 'failure', activity: 'Search', outcome: 'Robert slips.' }]
    };
    const rFail = await Adjudication.xp($, ['Robert'], failedInitial, 'Award XP.');
    assert.equal(rFail.result.Robert, 0);
    assert.equal(calls.length, 0);
    assert.equal(rFail.decisions[0].mode, 'engine-skip');
    assert.equal(rFail.decisions[0].reason, 'failed-outcome');

    const trivialInitial = {
      Action: 'Dialogue',
      'Dice Rolls': [{ character: 'Robert', roll: 11 }],
      Outcomes: [{ character: 'Robert', outcome: 'Robert asks a passing porter about the weather.' }],
      metadata: [{ actor: 'Robert', result: 'information', activity: 'Dialogue', outcome: 'Weather chat.' }]
    };
    const rTriv = await Adjudication.xp($, ['Robert'], trivialInitial, 'Award XP.');
    assert.equal(rTriv.result.Robert, 0);
    assert.equal(calls.length, 0);
    assert.equal(rTriv.decisions[0].mode, 'engine-skip');

    const fixedRes = await Adjudication.xp($, ['Robert'], trivialInitial, 'Fixed reward.', { fixedAward: 150, fixedReason: 'combat-defeat' });
    assert.equal(fixedRes.result.Robert, 150);
    assert.equal(calls.length, 0);
    assert.equal(fixedRes.decisions[0].mode, 'engine-fixed');
    assert.ok(routeEvents.some(e => e.resolvedModel === 'engine-skip' && e.skippedByEngine === true));
  } finally {
    off();
    Models.restore(prev);
  }
});

test('discretionary XP routes to 4B, validates allowed range, and blocks double-awarding the same accomplishment', async () => {
  const prev = Models.snapshot().id;
  Models.restore('qwen3.5-hybrid');
  try {
    let attempts = 0;
    const { $, calls } = fakeAgent('qwen3.5-hybrid', () => {
      attempts++;
      if (attempts === 1) return { xp: 999 }; // out of range -> rejected and retried
      return { xp: 225 };
    });
    const successInitial = {
      Action: 'PuzzleSolving',
      'Dice Rolls': [{ character: 'Robert', roll: 18 }],
      Outcomes: [{ character: 'Robert', outcome: 'Robert unlocks the inner sanctuary vault for the first time.' }],
      metadata: [{ actor: 'Robert', result: 'success', activity: 'PuzzleSolving', outcome: 'Vault unlocked.' }]
    };
    const ledger = {};
    const first = await Adjudication.xp($, ['Robert'], successInitial, 'Award puzzle XP.', { ledger });
    assert.equal(first.result.Robert, 225);
    assert.equal(calls.length, 2); // 1 rejected + 1 accepted
    assert.ok(calls.every(c => c.resolvedModel === 'qwen3.5-4b' && c.component === 'action-xp'));

    // Second call for the EXACT same committed accomplishment -> 0 with 0 LLM calls!
    const callsBefore = calls.length;
    const second = await Adjudication.xp($, ['Robert'], successInitial, 'Award puzzle XP.', { ledger });
    assert.equal(second.result.Robert, 0);
    assert.equal(calls.length, callsBefore);
    assert.equal(second.decisions[0].reason, 'duplicate-award-guard');
  } finally {
    Models.restore(prev);
  }
});

test('action-kind and action-gate route to 2B while ranges routes to 4B on qwen3.5-hybrid', async () => {
  const prev = Models.snapshot().id;
  Models.restore('qwen3.5-hybrid');
  try {
    const { $, calls } = fakeAgent('qwen3.5-hybrid', [
      { action: 'Search' },
      { engagedInDialogue: false, justLooking: false, commandToNPCs: false, physicalAction: false, puzzleAction: true, deterministicCommand: false },
      { upperBounds: [6, 13, 20] },
      { outcome: 'Robert slips.', result: 'failure', target: '', questAttempted: false, puzzleSteps: [], puzzleRequiresExit: false, puzzleRequiresObject: false },
      { outcome: 'Robert spots a seam.', result: 'partial', target: '', questAttempted: false, puzzleSteps: [], puzzleRequiresExit: false, puzzleRequiresObject: false },
      { outcome: 'Robert opens the hidden latch.', result: 'success', target: '', questAttempted: false, puzzleSteps: [], puzzleRequiresExit: false, puzzleRequiresObject: false }
    ]);
    const ak = await Adjudication.action($, { userInput: 'search the altar' }, ['Search', 'Dialogue', 'PuzzleSolving']);
    assert.equal(ak.result.action, 'Search');
    const ag = await Adjudication.gate($, 'turn the brass dial', 'Room Name: Shrine\nPuzzle in Room: Brass dial');
    assert.equal(ag.result.puzzleAction, true);
    const rg = await Adjudication.ranges($, { actors: ['Robert'], action: 'Search', userInput: 'search the altar', consoleText: 'Room Name: Shrine', exhausted: false });
    assert.match(rg.content, /Dice roll range 1-6/);
    assert.equal(calls[0].resolvedModel, 'qwen3.5-2b');
    assert.equal(calls[1].resolvedModel, 'qwen3.5-2b');
    assert.equal(calls[2].resolvedModel, 'qwen3.5-4b');
    assert.equal(calls[3].resolvedModel, 'qwen3.5-4b');
    assert.equal(calls[4].resolvedModel, 'qwen3.5-4b');
    assert.equal(calls[5].resolvedModel, 'qwen3.5-4b');
  } finally {
    Models.restore(prev);
  }
});

test('consequential recruitment on qwen3.5-hybrid splits 4B ruling -> 2B voice, while no-invitation stays 2B only', async () => {
  const prev = Models.snapshot().id;
  Models.restore('qwen3.5-hybrid');
  try {
    const npc = { name: 'Kestrel Vale', allegiance: 'Friendly', partyMember: false, job: 'scout', activity: 'checking her pack', personality: 'eager', motivation: 'explore', background: 'free to travel' };
    const ct = 'Room Name: Cedar Shelf\nRoom Description: Mossy terrace.\nCoordinates: 21,5,0\nExits: south\nObjects in Room: lantern\nInventory: rope\nPuzzle in Room: None\nEnvironmental Hazards: None';

    // 1. Consequential recruitment (multiple legal social actions + player invitation) -> 4B ruling + 2B voice
    const { $: $1, calls: calls1 } = fakeAgent('qwen3.5-hybrid', [
      { socialAction: 'accept-invitation', playerInvited: true, decisionSummary: 'Eager to join and free to travel.' },
      { action: 'slings her travel pack over one shoulder', line: 'I will join your party right now — lead the way!', remember: '', socialAction: 'accept-invitation', playerInvited: true, recipient: 'PC', attention: 'addressing' }
    ]);
    const socialMulti = [{ name: 'Kestrel Vale', actions: ['accept-invitation', 'decline-invitation', 'none'], candidates: [], invitationRequested: true }];
    const out1 = await Narration.generate($1, { consoleText: ct, userInput: 'Kestrel, would you join my party?', characters: [npc], audibleNames: ['Kestrel Vale'], replyOnly: true, socialInteractions: socialMulti });
    assert.match(out1.content, /I will join your party right now/);
    assert.equal(calls1.length, 2);
    assert.equal(calls1[0].component, 'npc-recruitment-ruling');
    assert.equal(calls1[0].resolvedModel, 'qwen3.5-4b');
    assert.equal(calls1[1].component, 'npc-live-speech');
    assert.equal(calls1[1].resolvedModel, 'qwen3.5-2b');

    // 2. Routine non-invitation dialogue -> 2B only (1 call)
    const { $: $2, calls: calls2 } = fakeAgent('qwen3.5-hybrid', [
      { action: 'glances up from her map', line: 'The north ridge is clear today.', remember: '', socialAction: 'none', playerInvited: false, recipient: 'PC', attention: 'addressing' }
    ]);
    const socialNone = [{ name: 'Kestrel Vale', actions: ['none'], candidates: [], invitationRequested: false }];
    const out2 = await Narration.generate($2, { consoleText: ct, userInput: 'Kestrel, how is the trail north?', characters: [npc], audibleNames: ['Kestrel Vale'], requiredSpeakers: ['Kestrel Vale'], replyOnly: true, socialInteractions: socialNone });
    assert.match(out2.content, /north ridge is clear/);
    assert.equal(calls2.length, 1);
    assert.equal(calls2[0].component, 'npc-live-speech');
    assert.equal(calls2[0].resolvedModel, 'qwen3.5-2b');
  } finally {
    Models.restore(prev);
  }
});
