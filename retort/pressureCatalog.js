'use strict';
// The option space for pressure constraints (flag PRESSURE_CONSTRAINTS). A constraint is composed by the model from enum
// axes, then the host checks that the combination is coherent and applies it deterministically. Every value carries a
// description so the model can reason about the build; descriptions are guidance for the model, never limits on its prose.
//
// Axes: kind, source, advancers, pushbacks, length, shape, reveals, consequence, goods, link; per subject: fulfillment, reaction.
// There are no ready-made pressures or situations. Every pressure is built fresh by the model from these axes, which are
// mechanical building blocks (never whole recipes); every name, sign, resident line and consequence is written by the model.

const KINDS = {
  time:     { about: 'a deadline that the story itself imposes',
              advancers: ['travel', 'rest', 'downtime', 'failed-check'], pushbacks: [], reveals: ['narration', 'npc-behaviour', 'rumour', 'object-change'], opponent: false },
  heat:     { about: 'attention from an opponent or authority that grows with trouble',
              advancers: ['failed-check', 'spending', 'travel', 'noise', 'npc-talk'], pushbacks: ['downtime', 'spending'], reveals: ['narration', 'npc-behaviour', 'rumour', 'object-change'], opponent: true },
  supplies: { about: 'something consumed that the district or party needs',
              advancers: ['travel', 'rest', 'downtime', 'spending'], pushbacks: ['travel', 'spending'], reveals: ['narration', 'prices', 'npc-behaviour', 'object-change'], opponent: false },
  trust:    { about: 'how far a person or group still believes the party',
              advancers: ['failed-check', 'downtime', 'travel', 'noise'], pushbacks: ['spending', 'rest', 'npc-talk'], reveals: ['npc-behaviour', 'prices', 'rumour', 'narration'], opponent: false },
  secrecy:  { about: 'a cover or secret that can be blown',
              advancers: ['failed-check', 'travel', 'spending', 'noise', 'npc-talk'], pushbacks: ['downtime'], reveals: ['npc-behaviour', 'rumour', 'narration', 'object-change'], opponent: true },
  loyalty:  { about: 'an ally or crew whose commitment frays under strain',
              advancers: ['rest', 'downtime', 'failed-check', 'travel'], pushbacks: ['spending', 'npc-talk'], reveals: ['npc-behaviour', 'rumour', 'narration'], opponent: false },
  exposure: { about: 'the environment wearing on people and places',
              advancers: ['travel', 'rest', 'downtime'], pushbacks: ['spending'], reveals: ['narration', 'object-change', 'npc-behaviour'], opponent: false },
  debt:     { about: 'money or favours owed that compound',
              advancers: ['rest', 'downtime', 'spending', 'travel'], pushbacks: ['spending'], reveals: ['prices', 'npc-behaviour', 'rumour', 'narration'], opponent: false },
  evidence: { about: 'proof that decays or is tampered with',
              advancers: ['travel', 'rest', 'downtime', 'failed-check'], pushbacks: [], reveals: ['narration', 'object-change', 'rumour', 'npc-behaviour'], opponent: false },
  territory:{ about: 'ground or influence another party is taking',
              advancers: ['travel', 'rest', 'downtime', 'failed-check', 'noise'], pushbacks: ['spending'], reveals: ['object-change', 'narration', 'prices', 'rumour'], opponent: true },
  fatigue:  { about: 'strain on the party or the things they depend on',
              advancers: ['travel', 'failed-check', 'spending'], pushbacks: ['rest', 'downtime'], reveals: ['narration', 'npc-behaviour', 'object-change'], opponent: false }
};
const SOURCES = {
  antagonist:  'the quest\'s boss or a named opponent drives it; needs an opponent',
  faction:     'a group with its own agenda drives it; needs an opponent',
  environment: 'weather, terrain, machinery or the passing of time drives it',
  client:      'the person who gave the job drives it; jobs only',
  community:   'ordinary residents drive it through gossip, fear or need',
  party:       'the party\'s own conduct drives it'
};
const ADVANCERS = {
  travel:         'a committed move between rooms',
  rest:           'a night of paid lodging or rest',
  downtime:       'time spent idling at the district board',
  spending:       'silver spent in a shop',
  'failed-check': 'a failed approach or hazard check',
  noise:          'a fight breaks out (word of it carries)',
  'npc-talk':     'the party talks with a resident or NPC (word gets around)'
};
const PUSHBACKS = {
  travel: 'moving on or fetching more eases it',
  rest: 'rest eases it',
  downtime: 'lying low eases it',
  spending: 'paying (bribes, repairs, restocking) eases it',
  'npc-talk': 'talking things through with residents eases it'
};
const REVEALS = {
  narration:      'the room descriptions escalate',
  'npc-behaviour':'residents change what they are doing and saying',
  prices:         'shopkeepers raise prices on the affected goods; ordinary stock only, never quest items',
  rumour:         'rumours and notices carry word of it',
  'object-change':'the situation\'s own object (shutter, basin, altar, gate) changes'
};
const CONSEQUENCES = {
  'harder-terms':   'the quest or job gets harder: a job pays less on new terms; a quest gets a new hazard (write it in obstacle) or, with an opponent, one more guard in the lair; never unwinnable',
  'new-obstacle':   'a new physical hazard stands between the party and the goal (write it in obstacle); it can always be crossed, disarmed or gone around',
  'lead-only':      'the direct result is lost but a lead to an alternative remains',
  'cost-rise':      'goods and services cost more from now on',
  'soured-contact': 'a contact turns cold: worse prices and terser dialogue; needs a contact',
  'lost-ally':      'a named helper withdraws their goodwill (it shows in their dealings and memory); needs the kind loyalty or trust and a named contact',
  'boss-gains-ground': 'the antagonist advances its own plan one step: one more guard joins its lair; needs an opponent',
  'reduced-reward': 'the payment is reduced but still paid; jobs only',
  'damaged-goods':  'a partial or damaged delivery still counts; jobs only'
};
const GOODS = { potion: 'potions and consumables', scroll: 'scrolls, records and papers', weapon: 'weapons', armor: 'armor', other: 'general supplies', none: 'nothing is repriced' };
const SHAPES = {
  steady: 'every advancing event adds one step',
  accelerating: 'the second half of the track moves faster: each event after the midpoint adds two',
  bursts: 'only every second advancing event counts, but it adds two',
  stalling: 'the first advancing event is free; steps follow after that'
};
const LINKS = {
  none: 'independent of the other constraint (the only valid value for the first constraint or a single one)',
  feeds: 'when the first constraint reaches its last stretch, this one advances a step',
  'trade-off': 'every time the party pushes the first constraint back, this one advances a step'
};
const FULFILLMENTS = {
  delivery: 'carry something to a recipient', escort: 'bring a person or party safely through',
  rescue: 'free or recover someone', retrieval: 'recover an object', 'boss-agenda': 'a quest answered by a named antagonist\'s own plan; needs an opponent',
  'rival-bid': 'another party competes for the same prize; needs an opponent', 'open-ended': 'no constraint at all; the story is simply open (must have zero constraints)'
};
const REACTIONS = {
  ignores: 'the antagonist does not respond to how the party plays',
  'punishes-failure': 'every failed check gives the antagonist-driven constraints one extra step',
  'punishes-haste': 'travelling once an antagonist-driven constraint is past its midpoint gives it one extra step',
  'rewards-patience': 'downtime pushes antagonist-driven constraints back one step (unless downtime already advances them)'
};
const EVENTS = Object.keys(ADVANCERS);
const MIN_LENGTH = 3, MAX_LENGTH = 6, MAX_CONSTRAINTS = 2;
// Which pushback pairs with which advancing event: the same event may not both advance and ease one constraint.
const SIGNS = ['early', 'mid', 'late', 'missed'];
const SUBJECTS = ['quest', 'job'];
module.exports = { KINDS, SOURCES, ADVANCERS, PUSHBACKS, REVEALS, CONSEQUENCES, GOODS, SHAPES, LINKS, FULFILLMENTS, REACTIONS, EVENTS, SIGNS, SUBJECTS, MIN_LENGTH, MAX_LENGTH, MAX_CONSTRAINTS };
