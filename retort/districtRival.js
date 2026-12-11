'use strict';
// The district's antagonist (flag DISTRICT_RIVAL, on top of DISTRICT_AGENDA): the quest's own boss when the game console
// names one (`Next Boss`), otherwise the antagonist the model wrote for this district (never a preset). It moves between the district's rooms on each committed step (a host room crossing or downtime at the board) and
// leaves a readable sign in each room it passes. Deterministic: its position is a pure function of the clock count,
// so it is the same on every host and after save/load. Host only: helpers never call it, and its saved form is the
// optional district.rival record { step, at, trail: { [roomKey]: { step, cause } } }.
const Flags = require('./worldFlags');
const enabled = () => Flags.on('DISTRICT_RIVAL') && require('./districtAgenda').enabled();
const cap = s => s[0].toUpperCase() + s.slice(1);
// The rival walks source -> direct -> home and back toward the source; when the clock runs out it holds the board.
function route(b) { return [b.source, b.direct, b.home, b.direct]; }
function positionAt(b, count, limit) { return count >= limit ? b.home : route(b)[(count - 1) % 4]; }
// The quest's boss as written in the game console's own `Next Boss` line (a host fact, parsed by label only).
function bossName(state) {
  const text = String(state?.getUpdatedGameConsole?.() || '');
  const m = text.match(/^[ \t]*Next Boss[ \t]*:[ \t]*(.+?)[ \t]*$/mi);
  return m && m[1] && !/^(none|n\/a|unknown|tbd|-)$/i.test(m[1]) ? m[1] : null;
}
// Remember the boss as the antagonist the first time a committed step sees one.
function adopt(b, state) {
  if (!enabled() || !b?.p || b.p.bossName) return b?.p?.bossName || null;
  const name = bossName(state);
  if (name) b.p.bossName = name;
  return name;
}
// The antagonist: the quest's boss when the console names one, else the name the model wrote for this district. None otherwise.
function actor(b) { return b?.p?.bossName || require('./districtAgenda').say(b, 'rivalName') || null; }
const name = b => enabled() ? actor(b) : null;
function line(b, count, limit) {
  const who = enabled() && actor(b);
  if (!who || count < 1) return '';
  const at = positionAt(b, count, limit);
  return at === b.home ? ` ${cap(who)} has been at the district board in ${b.c.name}.` : ` ${cap(who)} is rumoured to be moving through ${at === b.source ? 'the archive road' : 'the district'}.`;
}
// Called once per committed step, after the receipt is recorded. Returns the room the antagonist marked.
function tick(b, count, limit, cause) {
  if (!enabled() || !actor(b) || count < 1) return null;
  const at = positionAt(b, count, limit), r = b.p.rival ||= { step: 0, at: null, trail: {} };
  if (r.step >= count) return null;
  r.step = count; r.at = at; r.trail[at] = { step: count, cause: cause === 'downtime' || cause === 'lodging' ? cause : 'crossing' };
  return at;
}
function signText(b, key) {
  const who = actor(b), t = b.p.rival?.trail?.[key];
  if (!who || !t) return null;
  const A = require('./districtAgenda'), settled = b.p.first !== null, trace = A.say(b, 'rivalTrace'), line = A.say(b, 'agenda', 'pressing');
  return `${cap(who)} has passed through here${trace ? ': ' + trace : ''}.` +
    (settled ? ' The marks are old now; the district has made its decision.' : key === b.home && line ? ' ' + line : '');
}
function signs(b, key, sign) {
  if (!enabled()) return [];
  const text = signText(b, key);
  return text ? [sign(b, 'rival-' + key.replace(/,/g, '_'), 'rival sign', text)] : [];
}
function project(b) {
  const who = enabled() && actor(b), r = b?.p?.rival;
  if (!who || !r?.at) return null;
  return { name: who, boss: !!b.p.bossName, at: r.at, step: r.step, trace: require('./districtAgenda').say(b, 'rivalTrace'), rooms: Object.keys(r.trail) };
}
module.exports = { enabled, bossName, adopt, actor, name, route, positionAt, line, tick, signText, signs, project };
