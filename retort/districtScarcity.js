'use strict';
// Genre scarcity as a market fact. While a district agenda is pressing or missed, the good its pressure drains
// (water, air, power, oil -> consumables; records, permits, charts -> scrolls; decay -> other goods) costs more at
// the district's anchor room and sells for more there. Settling the agenda returns prices to the baseline.
// Host-only and deterministic: nothing new is saved; the factor is read from the saved district stage.
// Flag-gated by DISTRICT_AGENDA; with the flag off every price passes through unchanged.
const Agenda = require('./districtAgenda');
const GOODS = { drain:'potion', surge:'potion', decay:'other', closure:'scroll', departure:'scroll', drift:'scroll' };
const FACTOR = { pressing: 1.25, last: 1.25, missed: 1.5 };
function category(item) { return require('./market').category(item); }
function read(db, geoKey) {
  if (!Agenda.enabled()) return null;
  const region = db?.['0,0,0']?.livingRegion, b = require('./districtPressure').binding(region);
  if (!b || geoKey !== b.home) return null;
  const pr = Agenda.PROFILES[b.p.genre];
  if (!pr) return null;
  const stage = Agenda.stage(b), factor = FACTOR[stage] || 1;
  return { stage, factor, goods: GOODS[pr.pressure] || 'other', scarcity: Agenda.say(b, 'scarcityName'), unit: Agenda.say(b, 'scarcityUnit') };
}
// Quest, mission and boss-key items are never repriced: scarcity only touches ordinary stock.
const questItem = i => !!(i && (i.minor_mission_id || i.minorMissionId || i.livingRegionGoal || i.openingQuestId || i.questStoryId || i.questId || i.bossKey || i.quest));
function factor(db, geoKey, item) {
  const s = read(db, geoKey);
  return s && s.factor > 1 && !questItem(item) && category(item) === s.goods ? s.factor : 1;
}
// Composed pressure constraints can also move ordinary prices (reveal: prices), anywhere in the world.
function composed(db, item, geoKey = null) {
  const PC = require('./pressureConstraints'), run = db?.['0,0,0']?.pressureConstraints?.runId;
  return PC.enabled() && run ? PC.priceFactor(db, run, item, category(item), geoKey) : 1;
}
const price = (db, geoKey, item, base) => { const f = factor(db, geoKey, item) * composed(db, item, geoKey); return f > 1 ? Math.max(1, Math.round(base * f)) : base; };
const sale = (db, geoKey, item, base) => { const f = factor(db, geoKey, item) * composed(db, item, geoKey); return f > 1 ? Math.max(1, Math.round(base * f)) : base; };
function note(db, geoKey) {
  const s = read(db, geoKey);
  return s && s.scarcity && s.factor > 1 ? `${s.scarcity[0].toUpperCase() + s.scarcity.slice(1)} is short here, and the shopkeeper is asking more for ${s.goods === 'other' ? 'supplies' : s.goods + 's'} than last week.` : '';
}
module.exports = { questItem, GOODS, FACTOR, read, factor, price, sale, note };
