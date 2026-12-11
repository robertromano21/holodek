'use strict';
// Headless preview of the district agenda graphics for every genre: the journal badge (icon + dithered clock)
// and the kit pieces the host places for the situation's own object and the notice board in each state. There are no clock
// lamps and no per-genre situation text: the sheet shows only graphics.
// Fixture states are approximated from their saved spriteSpec (height ratio, mark band, rubble); the in-game
// look comes from the production voxel renderer.
process.env.HOLODEK_GENRE_EXPANSION = '1';
process.env.HOLODEK_DISTRICT_PRESSURE = '1';
process.env.HOLODEK_DISTRICT_AGENDA = '1';
const fs = require('node:fs'), path = require('node:path');
const { createCanvas } = require('canvas');
const K = require('../../assets/genreKits'), Art = require('../../assets/districtAgendaArt'), Agenda = require('../../retort/districtAgenda');
const genres = Object.keys(Agenda.PROFILES), rowHeight = 120, width = 1180;
const canvas = createCanvas(width, rowHeight * genres.length + 30), ctx = canvas.getContext('2d');
const css = i => 'rgb(' + Art.PALETTE[i].join(',') + ')';
ctx.imageSmoothingEnabled = false;
ctx.fillStyle = '#111b22'; ctx.fillRect(0, 0, canvas.width, canvas.height);
ctx.font = '11px monospace'; ctx.fillStyle = '#b5c6ce';
['genre / journal badge', 'cue degraded', 'cue damaged', 'cue restored', 'notice board', 'notice torn'].forEach((t, i) => ctx.fillText(t, i ? 260 + (i - 1) * 124 : 12, 18));
function band(x, y, w, color) { for (let px = 0; px < w; px += 2) for (let py = 0; py < 6; py += 2) { ctx.fillStyle = css((px + py) % 4 ? color : 11); ctx.fillRect(x + px, y + py, 2, 2); } }
function rubble(x, y) { for (const [dx, dy, s] of [[0, 8, 14], [12, 4, 18], [28, 10, 12]]) { for (let px = 0; px < s; px += 2) for (let py = 0; py < s * .6; py += 2) { ctx.fillStyle = css((px + py) % 4 ? 12 : 11); ctx.fillRect(x + dx + px, y + dy + py, 2, 2); } } }
function piece(shape, x, y, state) {
  const h = 84, ratio = state === 'restored' ? 1 : state === 'degraded' ? .72 : .45;
  K.paint(ctx, shape, x + 8, y + (h - h * ratio), 96, h * ratio);
  if (state === 'degraded') band(x + 8, y + h - 4, 96, 3);
  if (state === 'damaged') rubble(x + 60, y + h - 18);
}
for (const [row, genre] of genres.entries()) {
  const p = Agenda.PROFILES[genre], y = 30 + row * rowHeight;
  ctx.fillStyle = row % 2 ? '#19242c' : '#111b22'; ctx.fillRect(0, y, width, rowHeight);
  ctx.font = '13px monospace'; ctx.fillStyle = '#e8deca'; ctx.fillText(genre, 12, y + 20);
  ctx.font = '10px monospace'; ctx.fillStyle = '#b5c6ce';
  ctx.fillText('kit role: ' + p.cue.role + ' / pressure: ' + p.pressure, 12, y + 36);
  ctx.save(); ctx.translate(12, y + 62); Art.drawBadge(ctx, { icon: p.icon, pressure: p.pressure, stage: 'pressing', clock: { limit: 3, spent: 1 } }, 4); ctx.restore();
  const cue = Agenda.kitShape(p.artGenre, p.cue.role), board = Agenda.piece(p.artGenre);
  [[cue, 'degraded'], [cue, 'damaged'], [cue, 'restored'], [board, 'restored'], [board, 'damaged']]
    .forEach(([shape, state], i) => piece(shape, 248 + i * 124, y + 10, state));
}
const directory = path.resolve('.retort-data/district-agenda'); fs.mkdirSync(directory, { recursive: true });
const file = path.join(directory, 'district-agenda-sheet.png'); fs.writeFileSync(file, canvas.toBuffer('image/png'));
console.log(JSON.stringify({ file, genres: genres.length }));
