'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Limits = require('../retort/partyLimits');

const sheet = name => `${name}\nFemale\nHuman\nArchivist\nLevel: 1\nAC: 10\nXP: 0\nHP: 10\nMaxHP: 10\nEquipped: Weapon: None, Armor: None, Shield: None, Other: None\nAttack: 0\nDamage: 0\nArmor: 0\nMagic: 0\nState: Friendly`;
const consoleFor = count => `PC:\n${sheet('Hero')}\nNPCs in Party:\n${count ? Array.from({ length: count }, (_, i) => sheet('Companion '+i)).join('\n') : 'None'}\nMonsters in Room:\nNone`;

test('party inventory has a 25-item floor and six slots per member above that', () => {
  assert.equal(Limits.inventoryLimit(consoleFor(0)), 25);
  assert.equal(Limits.inventoryLimit(consoleFor(3)), 25);
  assert.equal(Limits.inventoryLimit(consoleFor(3), 1), 30);
  assert.equal(Limits.inventoryLimit(consoleFor(6)), 42);
  assert.equal(Limits.inventoryLimit(consoleFor(7)), 48);
});

test('party cap is eight total including the player', () => {
  assert.equal(Limits.canRecruit(consoleFor(6)), true);
  assert.equal(Limits.canRecruit(consoleFor(6), 2), false);
  assert.equal(Limits.canRecruit(consoleFor(7)), false);
});
