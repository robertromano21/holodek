'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Campaign = require('../retort/campaignContext');
const Contracts = require('../retort/generationContracts');
const Repair = require('../retort/generationRepair');

test('district tie repair constrains the kind while retaining the NPC and authored connection', async () => {
  const campaign = { quest: { 'Current Quest': 'Restore the gate' }, npcs: [{ name: 'Veyra Saltwake' }] };
  const candidate = {
    sign: 'The watch closes the gate.',
    ties: [{ kind: 'follows-quest', ref: 'quest', how: 'The gate leads to the road.' },
      { kind: 'escalates-thread', ref: 'npc:Veyra Saltwake', how: 'Veyra names the watch captain.' }]
  };
  const schemas = [];
  const agent = { user: async () => {}, assistant: { generation: async ({ parameters }) => {
    schemas.push(parameters);
    if (schemas.length === 2) {
      const error = Object.assign(Error('Outside enum.'), { code: 'MODEL_SCHEMA',
        rejectedAnswer: { fix_0: 'escalates-thread' }, issues: [{ path: '$.fix_0' }] });
      throw error;
    }
    return { content: JSON.stringify(schemas.length === 1 ? candidate : { fix_0: 'involves-npc' }) };
  } } };
  const result = await Contracts.request(agent, { component: 'district-situation',
    parameters: { sign: String, ties: Campaign.tieParameters(campaign) }, validate: value => {
      const issues = Campaign.checkTies(value.ties, campaign, '$.ties', Repair.issue);
      if (issues.length) throw Repair.invalid(issues);
      return value;
    } });
  assert.deepEqual(schemas[1].fix_0.enum, ['involves-npc']);
  assert.deepEqual(schemas[2].fix_0.enum, ['involves-npc']);
  assert.deepEqual(result.value, { ...candidate, ties: [candidate.ties[0], { ...candidate.ties[1], kind: 'involves-npc' }] });
});
