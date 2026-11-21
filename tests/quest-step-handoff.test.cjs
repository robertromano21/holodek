'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pending } = require('../retort/questStepHandoff');

function state({ index = 1, seeded = false, status = 'Completed', quest = 'The Ash Ledger' } = {}) {
  return {
    getCurrentTaskIndex: () => index,
    getCurrentTasks: () => [{ status }, { status: 'Pending' }, { status: 'Pending' }],
    getQuestSeeded: () => seeded,
    getCurrentQuest: () => quest,
  };
}

test('completed multi-step quest stages request the next step without a player command', () => {
  assert.equal(pending(state()), true);
  assert.equal(pending(state({ index: 2 })), false);
  assert.equal(pending({ ...state({ index: 2 }), getCurrentTasks: () => [
    { status: 'Completed' }, { status: 'Completed' }, { status: 'Pending' }] }), true);
  assert.equal(pending(state({ index: 3 })), false);
});

test('handoff skips uncompleted, already-seeded, and absent quests', () => {
  assert.equal(pending(state({ status: 'Pending' })), false);
  assert.equal(pending(state({ seeded: true })), false);
  assert.equal(pending(state({ quest: 'None' })), false);
});
