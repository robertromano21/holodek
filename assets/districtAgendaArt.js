// District agenda art: pixel icons and a dithered pressure gauge in the game's 16-colour retro palette.
// Shared by the journal (browser canvas) and headless previews (node canvas). Draws only; no game state.
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.DistrictAgendaArt = api;
})(typeof window === 'object' ? window : globalThis, function() {
  'use strict';
  // Same 16 colours as retroDetails.js, in the same order.
  const PALETTE = [[0,0,0],[255,255,255],[150,40,46],[91,214,206],[159,45,173],[65,185,54],[39,36,196],[239,243,71],
    [159,72,21],[94,53,0],[218,95,102],[71,71,71],[120,120,120],[145,255,132],[104,100,255],[174,174,174]];
  const css = i => 'rgb(' + PALETTE[i].join(',') + ')';
  // 8x8 icons: hex digit = palette index, '.' = transparent.
  const ICONS = {
    eye:    ['........','..ffff..','.f1111f.','f11ee11f','f11e0e1f','.f1111f.','..ffff..','........'],
    drop:   ['...3....','...3....','..333...','..3133..','.33133..','.333333.','..3333..','...33...'],
    candle: ['...7....','..777...','...a....','..fff...','..f1f...','..fff...','..fff...','.cccccc.'],
    scroll: ['.88888..','8f1111f8','.f1cc1f.','.f1111f.','.f1cc1f.','.f1111f.','8f1111f8','.88888..'],
    ward:   ['...44...','..4ee4..','.4e44e4.','4e4ee4e4','4e4ee4e4','.4e44e4.','..4ee4..','...44...'],
    hearth: ['...7....','..7a7...','.7aa27..','.7a2a7..','..a22a..','cccccccc','c9c9c9cc','cccccccc'],
    cell:   ['..cccc..','.c5555c.','.c5555c.','.c5555c.','.cbbbbc.','.cbbbbc.','.cbbbbc.','..cccc..'],
    key:    ['.777....','7..7....','7..7777.','.777.7.7','.....7..','........','........','........'],
    ration: ['.999999.','98888889','98777789','98888889','98777789','98888889','.999999.','........'],
    gear:   ['..c..c..','.cccccc.','cccbbccc','.cb00bc.','.cb00bc.','cccbbccc','.cccccc.','..c..c..'],
    sun:    ['7..7..7.','.7.7.7..','..777...','7777777.','..777...','.7.7.7..','7..7..7.','........'],
    crate:  ['99999999','98988989','99899899','98988989','99899899','98988989','99999999','........'],
    wave:   ['........','.33.....','3..3..3.','....33..','.33.....','3..3..3.','....33..','........'],
    star:   ['...1....','...e....','.1eee1..','eee1eee.','.1eee1..','...e....','...1....','........'],
    book:   ['.222222.','2f11112.','2f1cc12.','2f11112.','2f1cc12.','2f11112.','.222222.','........'],
    bolt:   ['....77..','...77...','..77....','.777777.','....77..','...77...','..77....','.7......'],
    bubble: ['..eee...','.e1..e..','.e....e.','..eee...','.....ee.','....e1.e','.....ee.','........'],
    moon:   ['..fff...','.ff.....','ff......','ff......','ff......','.ff.....','..fff...','........'],
    flask:  ['...cc...','...cc...','..c33c..','.c3333c.','.c3113c.','.c3333c.','..cccc..','........']
  };
  const ACCENT = { departure:14, drain:3, decay:4, closure:8, drift:6, surge:10 };
  function drawIcon(ctx, name, x, y, scale) {
    const rows = ICONS[name] || ICONS.eye;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const ch = rows[r][c];
      if (ch === '.') continue;
      ctx.fillStyle = css(parseInt(ch, 16)); ctx.fillRect(x + c * scale, y + r * scale, scale, scale);
    }
  }
  // A segmented clock: remaining segments in the pressure accent, spent segments dithered dark red on black,
  // settled pressure in green. Checkerboard dither matches the portrait and retro styles.
  function drawGauge(ctx, pressure, x, y, scale) {
    const limit = pressure.clock.limit, spent = pressure.clock.spent, settled = ['resolved','recovered','settled'].includes(pressure.stage);
    const accent = settled ? 5 : ACCENT[pressure.pressure] ?? 7, segW = 6, segH = 5;
    ctx.fillStyle = css(11); ctx.fillRect(x, y, (limit * (segW + 1) + 1) * scale, (segH + 2) * scale);
    for (let i = 0; i < limit; i++) {
      const sx = x + (1 + i * (segW + 1)) * scale, sy = y + scale, used = i < spent;
      for (let py = 0; py < segH; py++) for (let px = 0; px < segW; px++) {
        const odd = (px + py) % 2 === 1;
        ctx.fillStyle = css(used ? (odd ? 2 : 0) : (py === 0 ? 1 : odd && py === segH - 1 ? 0 : accent));
        ctx.fillRect(sx + px * scale, sy + py * scale, scale, scale);
      }
    }
    return { width: (limit * (segW + 1) + 1) * scale, height: (segH + 2) * scale };
  }
  // Icon + gauge on one canvas, the journal header for a pressure entry.
  function drawBadge(ctx, pressure, scale) {
    drawIcon(ctx, pressure.icon, 0, 0, scale);
    return drawGauge(ctx, pressure, 10 * scale, scale / 2, scale);
  }
  function badgeSize(pressure, scale) { return { width: (10 + pressure.clock.limit * 7 + 1) * scale, height: 8 * scale }; }
  return { PALETTE, ICONS, ACCENT, drawIcon, drawGauge, drawBadge, badgeSize };
});
