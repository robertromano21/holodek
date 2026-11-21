'use strict';
const Inhabitants = require('../assets/dungeonInhabitants');

const MAX_PARTY_MEMBERS = 8;

function partySize(consoleText, incoming = 0) {
  return Math.max(1, Inhabitants.parseSheets(consoleText, 'PC').length +
    Inhabitants.parseSheets(consoleText, 'NPCs in Party').length + incoming);
}

function inventoryLimit(consoleText, incoming = 0) {
  return Math.max(25, 6 * partySize(consoleText, incoming));
}

function canRecruit(consoleText, incoming = 1) {
  return partySize(consoleText, incoming) <= MAX_PARTY_MEMBERS;
}

module.exports = { MAX_PARTY_MEMBERS, partySize, inventoryLimit, canRecruit };
