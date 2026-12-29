'use strict';

const START = '[CORE NARRATIVE CONTEXT]';
const END = '[/CORE NARRATIVE CONTEXT]';
const COMPONENTS = new Set([
  'story-scene', 'story-response', 'npc-encounter', 'npc-live-speech',
  'npc-reply-cache', 'npc-recruitment-ruling', 'dialogue-cache', 'npc-item-request'
]);
const bound = new WeakMap();

function isNarrative(component, messages = []) {
  if (component) return COMPONENTS.has(String(component).replace(/-part$/, ''));
  return Array.isArray(messages) && messages.some(message =>
    message && typeof message.content === 'string' &&
    message.content.includes('FINAL STORY RESPONSE: Follow the full Integrate and interactive-fiction action/dialogue instructions above.'));
}

function render(strings, values) {
  const Setting = require('./settingLayer');
  if (!Array.isArray(strings) || !Array.isArray(strings.raw)) return Setting.roleGm(String(strings ?? ''));
  // Render exactly as the main Retort conversation does, preserving the complete prompt.
  const parts = strings.map(Setting.promptGm);
  Object.defineProperty(parts, 'raw', { value: strings.raw.map(Setting.promptGm) });
  return require('retort-js/dist/message').templateContent(parts, ...values);
}

function capture(fill) {
  const parts = [];
  const add = (strings, ...values) => {
    parts.push(render(strings, values));
    return Promise.resolve();
  };
  fill({ user: add, system: add, assistant: add });
  return parts;
}

function find(conversations) {
  for (let i = conversations.length - 1; i >= 0; i--) {
    const conversation = conversations[i];
    if (conversation && (typeof conversation === 'object' || typeof conversation === 'function') && bound.has(conversation))
      return bound.get(conversation);
  }
  return null;
}

async function bind(conversation, state, start) {
  if (!conversation || !['object', 'function'].includes(typeof conversation)) throw Error('Cannot bind core narrative context without a conversation.');
  const initial = [];
  if (start >= 0 && Array.isArray(conversation.messages)) {
    for (const message of conversation.messages.slice(start)) {
      const resolved = message.promise ? await message.promise : message;
      if (resolved && typeof resolved.content === 'string' && resolved.content.trim()) initial.push(resolved.content);
    }
  }
  const Setting = require('./settingLayer');
  const context = { state, initial, world: Setting.current() };
  bound.set(conversation, context);
  return context;
}

function inherit(parent, child) {
  const context = find([parent]);
  if (context && child && ['object', 'function'].includes(typeof child)) bound.set(child, context);
}

const text = (...values) => {
  for (const value of values) if (typeof value === 'string' && value.trim()) return value.trim();
  return '';
};
const same = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

function playerIdentity(state) {
  const consoleText = String(state.getUpdatedGameConsole?.() || '');
  const sheet = require('../assets/dungeonInhabitants').parseSheets(consoleText, 'PC')[0] || null;
  const saved = state.getCurrentPC?.() || null;
  const sheetName = text(sheet?.name, consoleText.match(/^PC:[ \t]*(?:\r?\n)?[ \t]*([^\r\n]+)/m)?.[1]?.replace(/^Name:\s*/i, ''));
  const validSheetName = sheetName && !/^(?:none|unknown|undefined|null|NPCs(?: in Party)?:.*)$/i.test(sheetName) ? sheetName : '';
  const name = validSheetName || text(saved?.Name, saved?.name);
  if (!name) return null;

  const selected = saved && same(text(saved.Name, saved.name), name) ? saved : {};
  let roster = [];
  const rosterText = state.getCombatCharactersString?.();
  if (rosterText) {
    const parsed = JSON.parse(rosterText);
    if (Array.isArray(parsed)) roster = parsed;
  }
  const actor = roster.find(row => row && row.type === 'pc' && same(text(row.name, row.Name), name)) || {};
  const Setting = require('./settingLayer');
  const world = Setting.current();
  const lore = Setting.isCotGPlay() ? require('./underworldLore').PLAYER_LORE : {};
  const canonical = Object.hasOwn(lore, name.toLowerCase()) ? lore[name.toLowerCase()] : {};
  const profiles = [selected.originProfile, selected.profile, actor.originProfile, actor.profile, canonical]
    .filter(value => value && typeof value === 'object');
  const profileText = (...keys) => {
    for (const profile of profiles) for (const key of keys) {
      const value = text(profile[key]);
      if (value) return value;
    }
    return '';
  };

  const identity = {
    name,
    title: text(selected.Title, selected.title, actor.title, canonical.title),
    race: text(sheet?.race, selected.Race, selected.race, actor.race),
    className: text(sheet?.className, selected.Class, selected.className, selected.class, actor.className),
    domain: text(selected.Domain, selected.domain, actor.domain, profileText('domain'), canonical.domain),
    history: profileText('history') || text(selected.Backstory, selected.backstory, selected.history, selected.Background, selected.background, actor.history, actor.backstory),
    currentPremise: text(selected.premise, actor.premise, canonical.currentPremise),
    publicReputation: text(selected.publicReputation, actor.publicReputation, canonical.publicReputation)
  };
  if (world && typeof world.protagonist === 'string' && world.protagonist.trim())
    identity.worldPlayerRole = world.protagonist.trim();
  return Object.fromEntries(Object.entries(identity).filter(([, value]) => value !== ''));
}

function build(context = null) {
  const state = context?.state || require('../sharedState');
  const Setting = require('./settingLayer');
  const Prompts = require('./graveMasterStoryPrompts');
  const world = Setting.current();
  const parts = [];
  const add = value => {
    if (typeof value === 'string' && value.trim() && !parts.some(part => part.trim() === value.trim())) parts.push(value);
  };

  // The exact core prompt constructed by the current main turn comes first.
  if (context && context.world === world) for (const part of context.initial || []) add(part);

  // Independent encounters use the same active-world builders. Always include the
  // complete world and standing story instructions, even when a local turn used a short form.
  const original = capture($ => Prompts.appendOriginal($, { full: true }));
  if (Setting.isCotGPlay()) {
    add(require('./underworldLore').DEFAULT_GUIDANCE);
    for (const part of original.slice(1)) add(part);
  } else {
    for (const part of original) add(part);
  }
  const standingState = {
    getRoomNameDatabase: () => '{}',
    getCurrentQuest: () => '',
    getCurrentTasks: () => [],
    getCurrentTaskIndex: () => 0
  };
  const standing = capture($ => Prompts.appendStory($, {
    roomName: '', activeTask: null, questUpdate: '', currentSituation: '', questJustSeeded: false,
    updatedGameConsole: '', sharedState: standingState, parseNpcPartyNamesFromConsole: () => [], full: true
  }));
  for (const part of standing) {
    if (/^\s*Current quest integration:/.test(part)) continue;
    add(part);
  }
  add(Prompts.CHARACTER_AGENCY);

  const identity = playerIdentity(state);
  if (identity) {
    add('CONFIRMED PLAYER CHARACTER (data): ' + JSON.stringify(identity) + '\n' +
      'The player character named above is the person identified as PC. This identity and the active world lore are established facts on every story, encounter and dialogue turn. ' +
      'Each non-player character speaks as itself to this separate player character. When the player character introduces themselves or refers to their established identity, domain or past, ' +
      'respond in character to that player character and answer their actual question or request. Do not deny being the player character or substitute a self-introduction or an old remark for an answer. ' +
      'Use the established public reputation of the player character. Preserve each character\'s allegiance, free will and limited knowledge; do not reveal protected secrets or force friendliness.');
  }

  const content = START + '\n' + parts.join('\n\n') + '\n' +
    'The following task determines the current speaker and required output format. Use this complete context as established knowledge while completing only that task.\n' + END;
  return { content, parts };
}

function attach(messages, component, context = null, profile = {}) {
  if (!Array.isArray(messages) || !isNarrative(component, messages)) return messages;
  // The legacy holodek-1 model has a 4,096-token context and uses its own compact
  // Grave Master rules and guide. Keep those existing messages unchanged.
  // All other models, including Dory, Qwen and Luna, receive the complete core.
  if (profile && profile.id === 'holodek-1') return messages;
  const core = build(context);
  let index = 0;
  const leading = [];
  while (index < messages.length && messages[index]?.role === 'system' && typeof messages[index].content === 'string') {
    leading.push(messages[index++]);
  }
  const exact = new Set(core.parts.map(part => part.trim()));
  const rest = messages.slice(index).filter(message =>
    !(message && message.role === 'user' && typeof message.content === 'string' && exact.has(message.content.trim())));

  const existing = leading.map(message => message.content).filter(Boolean);
  if (existing.some(content => content.includes(core.content))) return messages;
  // The complete core context leads every narrative request so these requests share a stable prefix.
  const remaining = existing.map(content => {
    const start = content.indexOf(START), end = content.indexOf(END);
    return start >= 0 && end > start ? (content.slice(0, start) + content.slice(end + END.length)).trim() : content;
  }).filter(content => content && !exact.has(content.trim()));
  if (profile.singleLeadingSystem || leading.length) {
    return [{ role: 'system', content: [core.content, ...remaining].join('\n\n') }, ...rest];
  }
  return [{ role: 'system', content: core.content }, ...rest];
}

module.exports = { START, END, COMPONENTS, isNarrative, bind, find, inherit, build, attach, playerIdentity };
