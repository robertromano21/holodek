(function(root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./designCatalog') : root.DesignCatalog);
  if (node) module.exports = api; else root.SceneAssembly = api;
})(typeof window === 'object' ? window : globalThis, function(Catalog) {
'use strict';
// Scene assembly: a room portrait is a scene graph of parametric parts chosen from fixed vocabularies.
// The planner chooses archetype, camera, light, palette and parts; this module projects them through one camera
// and paints every part procedurally on a 1.54x grid, then nearest-neighbour to 320x200. Techniques are blended per depth in the same picture:
// sky and far layers use raster bands with ordered-dither seams, atmosphere uses full ordered dither,
// middle distance uses tile/metatile textures with checker mixes, and near objects get outlines and full ramps.
const VIEW_W = 320, VIEW_H = 200, GRID = 1.54; // output size; paint is ~1.54x finer, then nearest-neighbour
const W = Math.round(VIEW_W * GRID), H = Math.round(VIEW_H * GRID); // 493 x 308
const BLOCK = 2, VERSION = 'scene-1'; // 2px cells on the fine grid ≈ 1.3px on the 320x200 output
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + .5) / 16);
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);
function hash2(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
function vnoise(x, y, s = 1) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = smooth(fx), v = smooth(fy);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, s = 1, o = 4) { let t = 0, a = .5, f = 1, n = 0; for (let i = 0; i < o; i++) { t += a * vnoise(x * f, y * f, s + i * 17); n += a; a *= .5; f *= 2; } return t / n; }
function ridged(x, y, s = 1, o = 4) { let t = 0, a = .5, f = 1, n = 0; for (let i = 0; i < o; i++) { t += a * (1 - Math.abs(vnoise(x * f, y * f, s + i * 31) * 2 - 1)); n += a; a *= .5; f *= 2.1; } return t / n; }

// ---------- color ----------
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgbHex = c => '#' + c.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
function rgbHsl([r, g, b]) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
  if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; } return [h, s, l]; }
function hslRgb([h, s, l]) { h = ((h % 360) + 360) % 360 / 360; if (!s) return [l * 255, l * 255, l * 255];
  const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]; }
const luma = c => .299 * c[0] + .587 * c[1] + .114 * c[2];
// A hue-shifted ramp: shadows lean cool and saturated, lights lean warm, like hand-built pixel ramps.
function ramp(base, steps = 6) {
  const [h, s, l] = rgbHsl(hexRgb(base)), out = [];
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1), lit = lerp(Math.max(.035, l * .16), Math.min(.95, l + (1 - l) * .72), t);
    const toward = (from, to, amt) => { let d = ((to - from + 540) % 360) - 180; return from + clamp(amt, 0, 1) * d; };
    const hue = t < .5 ? toward(h, 245, (.5 - t) * 2 * .16) : toward(h, 48, (t - .5) * 2 * .12);   // cool shadows, warm lights
    out.push(rgbHex(hslRgb([hue, clamp(t < .5 ? Math.max(s * 1.12, .16 * (.5 - t) * 2) : s * lerp(1.05, .72, (t - .5) * 2)), lit])));
  }
  return out;
}
// Cloud ramp: shadows borrow the sky's hue (cool grey-blue under a day sky, plum under dusk), lights run to warm white.
function cloudRamp(cloud, sky, steps = 7) {
  const c = hexRgb(cloud), k = hexRgb(sky), lc = luma(c), out = [];
  const shadow = k.map((v, i) => (v * .62 + c[i] * .18) * Math.min(1, (lc * .45 + 40) / Math.max(30, luma(k) * .8))), light = c.map(v => v + (255 - v) * .7);
  for (let i = 0; i < steps; i++) { const t = (i / (steps - 1)) ** .9; out.push(rgbHex(shadow.map((v, j) => lerp(v * .55, light[j], t) + (t > .3 && t < .8 ? (c[j] - lerp(v * .55, light[j], t)) * .15 : 0)))); }
  return out;
}
const ROLES = ['sky', 'cloud', 'far', 'ground', 'stone', 'wood', 'metal', 'foliage', 'water', 'glow', 'accent', 'cloth', 'skin', 'foliage2', 'accent2', 'haze'];
// Regular mode is a painted palette, not a console palette: long hue-shifted ramps (sky 10, ground, stone and foliage 9, the rest 8),
// extra roles for skin, a second foliage, a second accent and the haze that tints far layers. Retro mode still maps to 16 fixed colours.
const RAMP_STEPS = { sky: 10, cloud: 9, ground: 9, stone: 9, foliage: 9, foliage2: 8, haze: 6 };
const FALLBACK_ROLE = { skin: 'cloth', foliage2: 'foliage', accent2: 'accent', haze: 'far' };
function shiftHue(hex, dh, ds = 1, dl = 0) { const [h, s, l] = rgbHsl(hexRgb(hex)); return rgbHex(hslRgb([(h + dh + 360) % 360, clamp(s * ds), clamp(l + dl)])); }
function mixHex(a, b, t) { const A = hexRgb(a), B = hexRgb(b); return rgbHex(A.map((v, i) => lerp(v, B[i], t))); }
function resample(list, n) { if (list.length === n) return list; const out = []; for (let i = 0; i < n; i++) { const t = i / (n - 1) * (list.length - 1), k = Math.min(list.length - 2, Math.floor(t)); out.push(mixHex(list[k], list[k + 1], t - k)); } return out; }
// Base pigments per genre and role. Server-side planning can overlay the game's genre kit pigments.
const GENRE_BASES = {
  'children-of-the-grave': { sky: '#d89a3a', cloud: '#c8743a', far: '#4f8478', ground: '#b07a32', stone: '#8a5a2a', wood: '#5e3a1c', metal: '#7a6a4a', foliage: '#6a7a3a', water: '#3a6a6a', glow: '#f6e27a', accent: '#c2501a', cloth: '#8a2a1a', ink: '#120804' },
  fantasy: { sky: '#7aa8d8', cloud: '#e8e4dc', far: '#6a8aa8', ground: '#7a8a4a', stone: '#8a7a6a', wood: '#7a5230', metal: '#8a8a9a', foliage: '#4a8a3a', water: '#3a6a9a', glow: '#f2c85a', accent: '#2a4ea0', cloth: '#a03030', ink: '#100c10' },
  'dark-fantasy': { sky: '#4a3a5a', cloud: '#6a5a7a', far: '#3a3a52', ground: '#3e3a36', stone: '#545a61', wood: '#3a2a22', metal: '#6a6a78', foliage: '#2e4a32', water: '#24343e', glow: '#d8c87a', accent: '#a04060', cloth: '#5a1f3a', ink: '#08060c' },
  mythic: { sky: '#8ab8e0', cloud: '#f4eee0', far: '#7aa0c9', ground: '#c9b48e', stone: '#e6dcc4', wood: '#8a5a32', metal: '#c79a52', foliage: '#5a8a4a', water: '#3a7aa8', glow: '#ffe8a0', accent: '#2a4ea0', cloth: '#f1e7d0', ink: '#1c140c' },
  western: { sky: '#e8b070', cloud: '#f4dcb0', far: '#a86a4a', ground: '#c8945a', stone: '#b07a52', wood: '#7a4a28', metal: '#7a7068', foliage: '#7a8a4a', water: '#4a7a8a', glow: '#ffd890', accent: '#a83a22', cloth: '#8a5a32', ink: '#1a0c06' },
  'sci-fi': { sky: '#0e1224', cloud: '#5a6a8a', far: '#3a4a6a', ground: '#545a61', stone: '#7a8496', wood: '#4a4a52', metal: '#8a96a8', foliage: '#3a7a6a', water: '#2a5a7a', glow: '#90d0ff', accent: '#e0542a', cloth: '#3a4a6a', ink: '#04060a' },
  cyberpunk: { sky: '#2a123e', cloud: '#5a2a5a', far: '#2e2250', ground: '#2a2a32', stone: '#3c3460', wood: '#3a2a2a', metal: '#5a5a6a', foliage: '#2a5a4a', water: '#1a2a4a', glow: '#5ad0e8', accent: '#ff4aa0', cloth: '#6a2a7a', ink: '#020206' },
  'post-apocalyptic': { sky: '#c89a5a', cloud: '#8a6a4a', far: '#7a6a52', ground: '#8b6331', stone: '#7a6a5a', wood: '#5a3a22', metal: '#8a5a3a', foliage: '#5a5a2a', water: '#4a5a3a', glow: '#e0c37a', accent: '#c26a2a', cloth: '#6a5a3a', ink: '#100a06' },
  steampunk: { sky: '#c8a878', cloud: '#e0d0b0', far: '#7a7a6a', ground: '#6a4a2e', stone: '#8a6a4a', wood: '#6a4418', metal: '#b07a32', foliage: '#4a6a3a', water: '#3a5a5a', glow: '#ffd070', accent: '#5a9a88', cloth: '#6a2a2a', ink: '#140a04' },
  modern: { sky: '#8ab8e8', cloud: '#f0f0f0', far: '#7a8aa0', ground: '#6a6a6a', stone: '#a8a8a0', wood: '#7a5a3a', metal: '#9aa0a8', foliage: '#4a8a4a', water: '#3a6a9a', glow: '#fff0b0', accent: '#3a7aa0', cloth: '#a04040', ink: '#0c0c0e' },
  noir: { sky: '#3a3a42', cloud: '#5a5a62', far: '#4a4a52', ground: '#2e2e32', stone: '#545a61', wood: '#3a3028', metal: '#6a6a70', foliage: '#2e3a2e', water: '#22262e', glow: '#e8d8a0', accent: '#a83a22', cloth: '#2a2a30', ink: '#040404' },
  nautical: { sky: '#8ac0e0', cloud: '#f4f0e8', far: '#5a8aa8', ground: '#d8c08a', stone: '#8a8a82', wood: '#8a5a32', metal: '#7a8088', foliage: '#4a8a4a', water: '#2a5a9a', glow: '#ffe8a0', accent: '#a83a22', cloth: '#f0e8d8', ink: '#081018' },
  'cosmic-horror': { sky: '#1c3a3a', cloud: '#2f5a58', far: '#1c4746', ground: '#2a3a36', stone: '#3a4a48', wood: '#2a2a22', metal: '#4a5a5a', foliage: '#2a5a42', water: '#0e2a2a', glow: '#7fd3c6', accent: '#6a4a8a', cloth: '#3a2a4a', ink: '#020808' },
  'gothic-horror': { sky: '#5a5a72', cloud: '#7a7a8a', far: '#4a4a5c', ground: '#3a3842', stone: '#655b6c', wood: '#3a2a26', metal: '#6a6a72', foliage: '#2e3e32', water: '#262a36', glow: '#e8dcb0', accent: '#a45864', cloth: '#4a1f2a', ink: '#08080c' },
  solarpunk: { sky: '#9ad0e8', cloud: '#f4f4e8', far: '#7ab0a0', ground: '#a8b06a', stone: '#d5c8a4', wood: '#8a6a3a', metal: '#c79a52', foliage: '#5b9b5a', water: '#4ab0c0', glow: '#fff0a0', accent: '#71bdc5', cloth: '#e0a860', ink: '#0c1612' },
  dieselpunk: { sky: '#a89a7a', cloud: '#8a8478', far: '#6a6e6a', ground: '#4a4a46', stone: '#7c837c', wood: '#5a4030', metal: '#6a7276', foliage: '#4a5a3a', water: '#3a4a52', glow: '#d6b16a', accent: '#ad553d', cloth: '#5a4a3a', ink: '#0a0c0e' },
  underwater: { sky: '#2a7a9a', cloud: '#4ab0b0', far: '#2a5a7a', ground: '#a89a6a', stone: '#5a8a88', wood: '#5a4a3a', metal: '#6a8a8a', foliage: '#3a8a5a', water: '#1a5a7a', glow: '#a1e2d2', accent: '#d98e9c', cloth: '#a85a6a', ink: '#04121c' },
  prehistoric: { sky: '#e0b880', cloud: '#f0e0c0', far: '#7a8a6a', ground: '#8a7a4a', stone: '#9a784a', wood: '#65513a', foliage: '#5a8a3a', metal: '#7a6a5a', water: '#3a7a7a', glow: '#ffd890', accent: '#c2501a', cloth: '#8a5a32', ink: '#120c06' },
  'desert-fantasy': { sky: '#e8b868', cloud: '#f8e0b0', far: '#4f9d9b', ground: '#d6ae7c', stone: '#c89a62', wood: '#8a5a32', metal: '#c79a52', foliage: '#5a8a4a', water: '#3a8aa0', glow: '#fff0a0', accent: '#4f9d9b', cloth: '#a83a4a', ink: '#1a0e10' },
};
const GENRES = Object.keys(GENRE_BASES);
// Hand-tuned ramps where a generated ramp is not enough (the game's own underworld palette).
const TUNED = {
  'children-of-the-grave': { sky: ['#5a2208', '#8a3a10', '#c2601e', '#e8962e', '#f6c454', '#fce88e', '#fffbd8'],
    cloud: ['#140806', '#3a1208', '#6a240c', '#a8441a', '#e07a2c', '#ffb048', '#ffe48a'], far: ['#1c3434', '#2f5a56', '#4f8478', '#7fb0a0', '#b8d8b8'],
    glow: ['#c8a838', '#e8d860', '#f2f4a0', '#fbffd8', '#ffffff'] },
};
function palette(genre, hint, overrides) {
  const bases = { ...(GENRE_BASES[genre] || GENRE_BASES.fantasy) };
  const named = hint && Catalog?.PALETTES?.[hint];
  if (named) { // designCatalog palettes: [light, mid, dark, deep, highlight, accent]
    Object.assign(bases, { stone: named[1], ground: named[0], wood: named[2], ink: rgbHex(hexRgb(named[3]).map(v => v * .45)), glow: named[4], accent: named[5] });
  }
  bases.skin ??= mixHex('#c08a68', bases.cloth, .15); bases.foliage2 ??= shiftHue(bases.foliage, 28, .95, .06); bases.accent2 ??= shiftHue(bases.accent, 150, .8, .04); bases.haze ??= mixHex(bases.sky, bases.far, .45);
  if (overrides) for (const [k, v] of Object.entries(overrides)) if (/^#[0-9a-f]{6}$/i.test(v)) bases[k] = v;
  const ramps = {};
  for (const role of ROLES) { const n = RAMP_STEPS[role] || 8, tuned = !named && TUNED[genre]?.[role];
    ramps[role] = tuned ? resample(tuned, Math.max(tuned.length, n - 1)) : role === 'cloud' ? cloudRamp(bases.cloud, bases.sky, n) : ramp(bases[role], n); }
  return { id: hint || genre, ink: bases.ink || '#08080a', ramps };
}
// Native C64-style ramps: each ramp is rebuilt from the 16 fixed console colours, ordered by brightness.
const C64 = ['#000000', '#ffffff', '#883932', '#67b6bd', '#8b3f96', '#55a049', '#40318d', '#d6cf6a', '#a86432', '#68451d', '#bf6c78', '#424242', '#777777', '#a0cf83', '#7869c4', '#aaaaaa'];
function retroRamps(pal) {
  const pick = hex => { const c = hexRgb(hex); let best = C64[0], bd = Infinity; for (const k of C64) { const d = hexRgb(k).reduce((s, v, i) => s + (v - c[i]) ** 2 * [.3, .59, .11][i], 0) + Math.abs(rgbHsl(hexRgb(k))[0] - rgbHsl(c)[0]) * .4 * rgbHsl(c)[1]; if (d < bd) { bd = d; best = k; } } return best; };
  const out = {};
  for (const [role, list] of Object.entries(pal.ramps)) {
    const mapped = []; for (const hex of list) { const k = pick(hex); if (mapped[mapped.length - 1] !== k) mapped.push(k); }
    mapped.sort((a, b) => luma(hexRgb(a)) - luma(hexRgb(b)));
    out[role] = mapped.length > 1 ? mapped : ['#000000', mapped[0]];
  }
  return { id: pal.id + '-retro', ink: '#424242', ramps: out, retro: true };
}

const PALETTE_ROLES = ['skyTop', 'skyBottom', 'light', 'ground', 'stone', 'foliage', 'water', 'haze', 'accent', 'skin'];
function hsvRgb(h, s, v) {
  h = ((h % 360) + 360) % 360; if (s > 1) s /= 100; if (v > 1) v /= 100;
  s = clamp(s); v = clamp(v);
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
function parseColor(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string') {
    const s = value.trim();
    let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (m) { const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1]; const hex = '#' + h.toLowerCase(); return { hex, rgb: hexRgb(hex) }; }
    m = s.match(/^(?:hsv|hsl)\(\s*([0-9.+-]+)\s*[, ]\s*([0-9.]+)%?\s*[, ]\s*([0-9.]+)%?\s*\)$/i) || s.match(/^([0-9.+-]+)\s*[, ]\s*([0-9.]+)%?\s*[, ]\s*([0-9.]+)%?$/);
    if (m) { const rgb = /hsl/i.test(s) ? hslRgb([+m[1], +m[2] > 1 ? +m[2] / 100 : +m[2], +m[3] > 1 ? +m[3] / 100 : +m[3]]) : hsvRgb(+m[1], +m[2], +m[3]); return { hex: rgbHex(rgb), rgb }; }
    return null;
  }
  if (typeof value === 'object') {
    if (value.hex && parseColor(value.hex)) return parseColor(value.hex);
    const h = value.h ?? value.hue, s = value.s ?? value.saturation, v = value.v ?? value.value ?? value.l ?? value.lightness;
    if (h == null || s == null || v == null) return null;
    const rgb = (value.l != null || value.lightness != null) ? hslRgb([+h, +s > 1 ? +s / 100 : +s, +v > 1 ? +v / 100 : +v]) : hsvRgb(+h, +s, +v);
    return { hex: rgbHex(rgb), rgb };
  }
  return null;
}
function setLuma(hex, target) {
  const rgb = hexRgb(hex), [h, s, l] = rgbHsl(rgb), cur = luma(rgb) / 255;
  if (cur < 1e-4) return rgbHex(hslRgb([h, s, clamp(target)]));
  const t = clamp(target) * 255 / Math.max(1, luma(rgb));
  return rgbHex(rgb.map(v => v * t));
}
function cooler(hex, amt = .2) {
  const [h, s, l] = rgbHsl(hexRgb(hex));
  return rgbHex(hslRgb([h + 18 * amt, clamp(s * .92), clamp(l - .06 * amt)]));
}
// Build 132-shade ramps from the model's required picks only. Companion roles are derived from those picks.
function isBuiltPalette(spec) {
  return !!(spec && spec.ramps && ROLES.every(role => Array.isArray(spec.ramps[role]) && spec.ramps[role].length));
}
function buildPalette(spec, problems = []) {
  if (isBuiltPalette(spec)) return spec;
  if (!spec || typeof spec !== 'object') {
    problems.push('the plan has no palette; return a palette with mood and colours for ' + PALETTE_ROLES.join(', ') + ' as #rrggbb or hue/saturation/value');
    return null;
  }
  const src = spec.picks && !spec.skyTop ? { mood: spec.mood || spec.picks.mood, ...spec.picks } : spec;
  const mood = typeof src.mood === 'string' && src.mood.trim() ? src.mood.trim() : '';
  if (!mood) problems.push('the palette needs a mood: a short phrase describing the colour scheme');
  const picks = {}, rgb = {};
  for (const role of PALETTE_ROLES) {
    const parsed = parseColor(src[role] ?? src.colors?.[role]);
    if (!parsed) problems.push(`palette.${role} is missing or not a colour; give a #rrggbb hex or hue/saturation/value`);
    else { picks[role] = parsed.hex; rgb[role] = parsed.rgb; }
  }
  if (problems.length) return null;
  // Clamp values so layers stay readable: sky stays lighter than the ground, the light stays among the brightest. Hue is never invented.
  const skyAvg = (luma(rgb.skyTop) + luma(rgb.skyBottom)) / 2, gL = luma(rgb.ground);
  if (skyAvg < gL + 12) { picks.skyTop = setLuma(picks.skyTop, Math.min(.92, luma(rgb.skyTop) / 255 + .12)); picks.skyBottom = setLuma(picks.skyBottom, Math.min(.88, luma(rgb.skyBottom) / 255 + .1)); rgb.skyTop = hexRgb(picks.skyTop); rgb.skyBottom = hexRgb(picks.skyBottom); }
  if (luma(rgb.light) < Math.max(luma(rgb.skyTop), gL)) { picks.light = setLuma(picks.light, Math.min(.95, Math.max(luma(rgb.skyTop), gL) / 255 + .08)); rgb.light = hexRgb(picks.light); }
  const bases = {
    sky: picks.skyTop, cloud: mixHex(picks.skyTop, picks.light, .45), far: mixHex(picks.skyBottom, picks.ground, .4),
    ground: picks.ground, stone: picks.stone, wood: mixHex(picks.ground, picks.stone, .45), metal: shiftHue(picks.stone, 8, .35, .04),
    foliage: picks.foliage, water: picks.water, glow: picks.light, accent: picks.accent, cloth: mixHex(picks.accent, picks.skin, .25),
    skin: picks.skin, foliage2: shiftHue(picks.foliage, 28, .95, .06), accent2: shiftHue(picks.accent, 150, .8, .04),
    haze: picks.haze, ink: rgbHex(hslRgb([rgbHsl(rgb.haze)[0], clamp(rgbHsl(rgb.haze)[1] * .45), .07]))
  };
  const ramps = {};
  for (const role of ROLES) {
    const n = RAMP_STEPS[role] || 8;
    if (role === 'sky') {
      const lo = ramp(picks.skyBottom, n), hi = ramp(picks.skyTop, n);
      ramps.sky = lo.map((hex, i) => mixHex(hex, hi[i], i / Math.max(1, n - 1)));
    } else if (role === 'cloud') ramps.cloud = cloudRamp(bases.cloud, picks.skyTop, n);
    else ramps[role] = ramp(bases[role], n);
  }
  return { id: mood, mood, ink: bases.ink, ramps, picks: { mood, ...picks } };
}
function hueOf(hex) { return rgbHsl(hexRgb(hex))[0]; }
function hueDist(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
function hueIn(h, lo, hi) { return lo <= hi ? h >= lo && h <= hi : h >= lo || h <= hi; }
const COLOR_CUES = [
  { re: /\b(?:yellow|sulfur(?:ous|ic)?|sulphur(?:ous|ic)?|golden|amber)\b/i, roles: ['skyTop', 'skyBottom'], lo: 28, hi: 75, name: 'yellow' },
  { re: /\b(?:crimson|scarlet|blood[- ]red|ruby)\b/i, roles: ['skyTop', 'skyBottom', 'accent'], lo: 345, hi: 20, name: 'crimson' },
  { re: /\b(?:orange|ochre|ocher|rust)\b/i, roles: ['skyTop', 'skyBottom', 'ground'], lo: 18, hi: 48, name: 'orange' },
  { re: /\b(?:peach|salmon|apricot)\b/i, roles: ['light', 'skyBottom'], lo: 12, hi: 45, name: 'peach' },
  { re: /\b(?:cyan|teal|turquoise|aquamarine)\b/i, roles: ['skyTop', 'water', 'light'], lo: 160, hi: 200, name: 'cyan' },
  { re: /\b(?:violet|purple|lilac|magenta)\b/i, roles: ['skyTop', 'skyBottom', 'accent'], lo: 260, hi: 320, name: 'violet' },
  { re: /\b(?:green|verdant|emerald)\s+(?:sky|skies|light|haze|water)\b/i, roles: ['skyTop', 'skyBottom'], lo: 80, hi: 160, name: 'green' },
  { re: /\b(?:blue|azure|cerulean)\s+(?:sky|skies)\b/i, roles: ['skyTop', 'skyBottom'], lo: 190, hi: 250, name: 'blue' },
  { re: /\b(?:ashen|cinder|ash-colou?red)\s+(?:ground|earth|plain|waste|sky|skies)\b/i, roles: ['ground'], lo: 0, hi: 360, name: 'ashen', chroma: .28 },
];
const WASTELAND_RE = /\b(?:wasteland|barren|blasted|scorched|desolate|ashen plain|bone[- ]white waste|sulfur(?:ous)? waste|tartarus)\b/i;
function colorProblems(description, plan) {
  const out = [];
  const pal = plan?.palette;
  const picks = pal?.picks || (pal && !pal.ramps ? pal : null);
  if (!isBuiltPalette(pal) && (!picks || PALETTE_ROLES.some(k => !parseColor(picks[k])))) {
    out.push('the plan has no complete palette; return mood and colours for ' + PALETTE_ROLES.join(', ') + ' as #rrggbb or hue/saturation/value, consistent with the description');
    return out;
  }
  if (!picks) return out;
  const text = String(description || plan.description || '');
  if (!text) return out;
  for (const cue of COLOR_CUES) {
    if (!cue.re.test(text)) continue;
    const bad = cue.roles.filter(role => {
      const parsed = parseColor(picks[role]); if (!parsed) return true;
      const [h, s] = rgbHsl(parsed.rgb);
      if (cue.chroma != null) return s > cue.chroma && luma(parsed.rgb) / 255 > .35 && luma(parsed.rgb) / 255 < .85;
      return !hueIn(h, cue.lo, cue.hi);
    });
    if (bad.length) {
      const got = bad.map(role => { const p = parseColor(picks[role]); return p ? `${role} is hue ${Math.round(hueOf(p.hex))}` : `${role} is missing`; }).join(', ');
      out.push(`the brief names a ${cue.name} colour but ${got}; pick ${cue.name} for ${cue.roles.join(' and ')} (hue about ${cue.lo}–${cue.hi})`);
    }
  }
  if (WASTELAND_RE.test(text)) {
    const g = (plan.parts || []).find(p => p.kind === 'ground');
    if (g && (g.variant === 'grass' || g.variant === 'moss'))
      out.push('the brief is a wasteland but the ground variant is ' + g.variant + '; use ash, sand, scorched or cracked, never grass');
    const gp = parseColor(picks.ground);
    if (gp) { const [h, s] = rgbHsl(gp.rgb); if (s > .28 && hueIn(h, 70, 150))
      out.push('the brief is a wasteland but palette.ground is a green (hue ' + Math.round(h) + '); pick ash, sand, sulfur or scorched earth, not a green plain'); }
  }
  return out;
}
// ---------- canvas: every pixel keeps a ramp, a value, an owner and a technique ----------
const TECH = { band: 0, dither: 1, tile: 2, near: 3 };
const BAYER2 = [.125, .625, .875, .375];
function snapC64(rgb) {
  let best = C64[0], bd = 1e9;
  for (const hex of C64) { const c = hexRgb(hex), d = (rgb[0] - c[0]) ** 2 * .3 + (rgb[1] - c[1]) ** 2 * .59 + (rgb[2] - c[2]) ** 2 * .11; if (d < bd) { bd = d; best = c; } }
  return best;
}
class Canvas {
  constructor(pal) {
    this.roles = Object.keys(pal.ramps); this.rampRgb = this.roles.map(r => pal.ramps[r].map(hexRgb)); this.ink = hexRgb(pal.ink || '#121018');
    this.retro = !!pal.retro; this.shadowHue = this.ink[0] + this.ink[1] + this.ink[2] < 12 ? [18, 14, 24] : this.ink;
    const n = W * H; this.ramp = new Uint8Array(n); this.val = new Float32Array(n); this.id = new Int32Array(n); this.depth = new Float32Array(n).fill(1e9); this.tech = new Uint8Array(n);
    this.shade = new Float32Array(n); this.shadeR = new Float32Array(n); this.shadeG = new Float32Array(n); this.shadeB = new Float32Array(n);
    this.core = new Uint8Array(n);
    this.owners = [{ outline: 0 }]; this.part = -1; this.lights = null;
    const hz = !pal.retro && pal.ramps.haze; this.hazeRgb = hz ? hexRgb(hz[Math.floor(hz.length * .6)]) : null;  // atmospheric tint for far layers (regular mode only)
    this.noTint = new Set(['sky', 'cloud', 'haze', 'glow'].map(r => this.roles.indexOf(r)));
  }
  r(role) { let i = this.roles.indexOf(role); if (i < 0 && FALLBACK_ROLE[role]) i = this.roles.indexOf(FALLBACK_ROLE[role]); return i < 0 ? 0 : i; }
  owner(depth, outline, tech) { this.owners.push({ depth, outline, tech, part: this.part, flat: this.flat }); return this.owners.length - 1; }
  put(x, y, ramp, v, id) {
    x |= 0; y |= 0; if (x < 0 || y < 0 || x >= W || y >= H) return;
    const k = y * W + x, o = this.owners[id] || this.owners[0];
    this.ramp[k] = ramp; this.val[k] = v < 0 ? 0 : v > 1 ? 1 : v; this.id[k] = id; this.depth[k] = o.depth ?? 1e9; this.tech[k] = o.tech ?? 1;
    if (v >= .82 && this.roles[ramp] === 'glow') this.core[k] = 1;
  }
  read(x, y) { x = clamp(x | 0, 0, W - 1); y = clamp(y | 0, 0, H - 1); const k = y * W + x; return { ramp: this.ramp[k], v: this.val[k], id: this.id[k] }; }
  // Shader over a rectangle: fn(x, y) returns a value (current ramp) or [ramp, value] or null.
  rect(x0, y0, x1, y1, ramp, id, fn) {
    if (typeof fn !== 'function') { const k = fn; fn = () => k; }
    const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H, Math.ceil(y1)), xa = Math.max(0, Math.floor(x0)), xb = Math.min(W, Math.ceil(x1));
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { const r = fn(x, y); if (r == null) continue; if (typeof r === 'number') this.put(x, y, ramp, r, id); else this.put(x, y, r[0], r[1], r[2] ?? id); }
  }
  poly(pts, ramp, id, fn) {
    if (pts.length < 3) return;
    const ys = pts.map(p => p[1]), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H, Math.ceil(Math.max(...ys)));
    for (let y = y0; y < y1; y++) {
      const xs = [];
      for (let i = 0; i < pts.length; i++) { const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length]; if (y + .5 >= Math.min(ay, by) && y + .5 < Math.max(ay, by)) xs.push(ax + (y + .5 - ay) * (bx - ax) / (by - ay)); }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.round(xs[i])); x < Math.min(W, Math.round(xs[i + 1])); x++) {
        const r = typeof fn === 'function' ? fn(x, y) : fn; if (r == null) continue; if (typeof r === 'number') this.put(x, y, ramp, r, id); else this.put(x, y, r[0], r[1], r[2] ?? id);
      }
    }
  }
  ellipse(cx, cy, rx, ry, ramp, id, fn) { this.rect(cx - rx - 1, cy - ry - 1, cx + rx + 1, cy + ry + 1, ramp, id, (x, y) => { const u = (x + .5 - cx) / rx, v = (y + .5 - cy) / ry; return u * u + v * v <= 1 ? (typeof fn === 'function' ? fn(u, v, x, y) : fn) : null; }); }
  line(x0, y0, x1, y1, wd, ramp, id, fn) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
    for (let i = 0; i <= n; i++) { const t = i / n, x = lerp(x0, x1, t), y = lerp(y0, y1, t), w = typeof wd === 'function' ? wd(t) : wd, r = w / 2;
      for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) if (dx * dx + dy * dy <= r * r + .35) { const v = typeof fn === 'function' ? fn(t, dx / Math.max(r, .5), x + dx, y + dy) : fn; if (v != null) this.put(x + dx, y + dy, ramp, v, id); } }
  }
  // Quantize: ramps x technique, then painterly edges (value and hue, never a black outline).
  rgba(out = new Uint8ClampedArray(W * H * 4), opts = {}) {
    const ink = new Uint8Array(W * H), neigh = new Int16Array(W * H).fill(-1);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x, o = this.owners[this.id[k]]; if (!o || !o.outline) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const n = Y * W + X; if (this.id[n] !== this.id[k] && this.depth[n] > this.depth[k] + 1e-4 && this.owners[this.id[n]]?.part !== o.part) { ink[k] = o.outline; neigh[k] = n; break; } }
      if (ink[k]) { const same = (X, Y) => X >= 0 && Y >= 0 && X < W && Y < H && this.id[Y * W + X] === this.id[k]; if ((!same(x - 1, y) && !same(x + 1, y)) || (!same(x, y - 1) && !same(x, y + 1))) ink[k] = 0; }
    }
    const dither = opts.dither !== false;
    const sample = (rampI, val, tech, x, y) => {
      const rr = this.rampRgb[rampI] || this.rampRgb[0], n = rr.length, t = clamp(val) * (n - 1); let i = Math.floor(t); const f = t - i;
      if (!dither) {
        const a = rr[Math.min(n - 1, i)], b = rr[Math.min(n - 1, i + 1)];
        return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
      }
      if (tech === 0) i += f > .62 ? 1 : f > .38 ? ((x + y) & 1) : 0;
      else if (tech === 2) i += f > BAYER2[(y & 1) * 2 + (x & 1)] ? 1 : 0;
      else i += f > BAYER[(y & 3) * 4 + (x & 3)] ? 1 : 0;
      return rr[Math.min(n - 1, i)].slice();
    };
    const shadeOf = (rampI, val) => {
      const rr = this.rampRgb[rampI] || this.rampRgb[0];
      const ev = Math.max(0, val * .42 - .04);
      let rgb = rr[Math.min(rr.length - 1, Math.max(0, Math.round(ev * (rr.length - 1))))].slice();
      // cooler, slightly greyer step of the same ramp — never drop to pure black
      rgb = [rgb[0] * .78 + 18, rgb[1] * .8 + 16, rgb[2] * .92 + 22];
      if (this.retro) {
        const dark = rr.find(c => c[0] + c[1] + c[2] >= 24) || rr[Math.min(1, rr.length - 1)];
        rgb = (dark[0] + dark[1] + dark[2] < 24) ? [0x42, 0x42, 0x42] : dark.slice();
      }
      if (rgb[0] + rgb[1] + rgb[2] < 24) rgb = this.retro ? [0x42, 0x42, 0x42] : [Math.max(16, this.shadowHue[0] * .7), Math.max(14, this.shadowHue[1] * .65), Math.max(20, this.shadowHue[2] * .85)];
      return rgb;
    };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x;
      let rgb = sample(this.ramp[k], this.val[k], this.tech[k], x, y);
      // lost-and-found edges: a darker or cooler shade of the object's own ramp, dithered into the neighbour; no black stroke
      // light-source cores stay sharp and uncontested
      if (ink[k] && !this.core[k] && this.val[k] < .9 && hash2(x, y, 11) > (ink[k] === 2 ? .2 : .38)) {
        const edge = shadeOf(this.ramp[k], this.val[k]);
        const b = BAYER[(y & 3) * 4 + (x & 3)];
        let other = rgb;
        if (neigh[k] >= 0) other = sample(this.ramp[neigh[k]], this.val[neigh[k]], this.tech[neigh[k]], neigh[k] % W, (neigh[k] / W) | 0);
        const mixA = b > .55 ? .45 : .2;
        const src = b > .7 ? other : edge;
        rgb = [lerp(rgb[0], src[0], .55 + mixA * .2), lerp(rgb[1], src[1], .55 + mixA * .2), lerp(rgb[2], src[2], .55 + mixA * .2)];
      }
      // contributions of every light add up with colour mixing
      const lights = this.lights;
      if (lights && lights.length && !this.noTint.has(this.ramp[k])) {
        let lr = 0, lg = 0, lb = 0, lw = 0;
        for (const L of lights) {
          let att = L.intensity;
          const lx = L.x * W, ly = L.y * H;
          if (L.type === 'point' || L.type === 'area' || L.type === 'glow') {
            const dist = Math.hypot(x + .5 - lx, y + .5 - ly) / (Math.hypot(W, H) * .75);
            att *= clamp(1 - dist * (.35 + L.falloff));
          } else att *= .7 + .3 * clamp(1 - Math.hypot(x + .5 - lx, (y + .5 - ly) * .6) / (Math.hypot(W, H) * .9));
          const col = L.colour || [255, 255, 255];
          lr += col[0] * att; lg += col[1] * att; lb += col[2] * att; lw += att;
        }
        if (lw > 0) {
          const tl = Math.max(40, (lr + lg + lb) / 3 / lw);
          const amt = this.retro ? .12 : lights.length > 1 ? .34 : .18;
          rgb = [lerp(rgb[0], rgb[0] * (lr / lw / tl), amt), lerp(rgb[1], rgb[1] * (lg / lw / tl), amt), lerp(rgb[2], rgb[2] * (lb / lw / tl), amt)];
        }
      }
      // overlapping contact shadows: darker and tinted where more than one light is occluded
      if (this.shade[k] > 0 && !this.core[k]) {
        const a = clamp(this.shade[k]);
        const sr = this.shadeR[k] / Math.max(1e-3, this.shade[k]), sg = this.shadeG[k] / Math.max(1e-3, this.shade[k]), sb = this.shadeB[k] / Math.max(1e-3, this.shade[k]);
        const dim = 1 - a * (this.retro ? .45 : .5);
        rgb = [rgb[0] * dim * (1 - a * .25) + sr * a * .2, rgb[1] * dim * (1 - a * .25) + sg * a * .2, rgb[2] * dim * (1 - a * .25) + sb * a * .2];
      }
      const dp = this.depth[k];
      if (this.hazeRgb && !this.core[k] && dp > 220 && dp < 1e8 && !this.noTint.has(this.ramp[k])) {
        const flat = this.owners[this.id[k]]?.flat ? .45 : 1;
        const amt = Math.min(this.hazeAmt != null ? this.hazeAmt : .35, .35) * flat;
        const lv = Math.log(dp / 220) / Math.log(7), b = BAYER[(y & 3) * 4 + (x & 3)], step = Math.min(4, Math.floor(lv) + (lv % 1 > b ? 1 : 0));
        const a = [0, .03, .08, .16, .28][step] * amt / .35;
        if (a) {
          const lum = rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114;
          rgb = [lerp(rgb[0], lum, a * .16), lerp(rgb[1], lum, a * .16), lerp(rgb[2], lum, a * .16)];
          rgb = [lerp(rgb[0], this.hazeRgb[0], a), lerp(rgb[1], this.hazeRgb[1], a), lerp(rgb[2], this.hazeRgb[2], a)];
        } }
      // near-black only in the deepest crevices, and even then tinted toward the scene's shadow hue
      const lum = rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114;
      if (this.retro) {
        if (lum < 8 && this.val[k] >= .04) rgb = [0x42, 0x42, 0x42];
      } else if (lum < 10 || (this.val[k] < .05 && lum < 18)) {
        const sh = this.shadowHue;
        rgb = [Math.max(8, rgb[0] * .4 + sh[0] * .45), Math.max(7, rgb[1] * .4 + sh[1] * .4), Math.max(10, rgb[2] * .4 + sh[2] * .5)];
      }
      if (this.retro) rgb = snapC64(rgb);
      out[k * 4] = rgb[0]; out[k * 4 + 1] = rgb[1]; out[k * 4 + 2] = rgb[2]; out[k * 4 + 3] = 255;
    }
    return out;
  }
  // A value-mass and line map of this drawing: 1 on silhouettes and strong value breaks (the sketch's edges).
  edgeMap() {
    const e = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x, id = this.id[k], v = this.val[k], d = this.depth[k];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const n = Y * W + X;
        const part = this.owners[id]?.part, nPart = this.owners[this.id[n]]?.part;
        if ((this.id[n] !== id && part !== nPart) || Math.abs(this.val[n] - v) > .38 || (d < 1e8 && this.depth[n] < 1e8 && Math.abs(this.depth[n] - d) > Math.max(2, d * .25))) { e[k] = 1; break; }
      }
    }
    return e;
  }
  markCores(plan) {
    const kinds = { sun: 1, moon: 1, fire: 1, lamp_post: 1 };
    const glowI = this.roles.indexOf('glow'), skyI = this.roles.indexOf('sky');
    for (let k = 0; k < W * H; k++) {
      if (this.core[k] || this.val[k] < .78) continue;
      const o = this.owners[this.id[k]], p = plan && o && o.part >= 0 ? plan.parts[o.part] : null;
      const litKind = p && (kinds[p.kind] || /window|glass|viewport|holo|screen|neon|lantern|brazier|torch|campfire/.test(p.variant || ''));
      if (this.ramp[k] === glowI || (litKind && this.val[k] >= .8) || (litKind && (this.ramp[k] === skyI) && this.val[k] >= .85)) this.core[k] = 1;
    }
  }
}

// ---------- camera ----------
const EYE_ALIAS = { worm: 'low', worms_eye: 'low', 'worms-eye': 'low', ground: 'low', aerial: 'standing', birds_eye: 'standing', 'birds-eye': 'standing', overhead: 'standing', birds_eye_view: 'standing' };
const EYES = { low: .9, standing: 1.7, raised: 6, high: 18 };
const LENSES = { ultra_wide: 110, wide: 150, normal: 210, tele: 330 };
class Camera {
  constructor(c = {}) {
    this.projection = c.projection || 'one_point'; this.f = (LENSES[c.lens] || LENSES.normal) * GRID;
    this.hy = Math.round(clamp(c.horizon ?? .5, -.5, 1.5) * H); this.vx = Math.round(clamp(c.vanish ?? .5, -.2, 1.2) * W);
    const eyeKey = EYE_ALIAS[c.eye] || c.eye;
    this.eye = typeof c.eyeHeight === 'number' ? clamp(c.eyeHeight, .1, 400) : EYES[eyeKey] ?? EYES.standing;
    let tilt = clamp(c.tilt ?? 0, -.8, .8);
    if (this.projection === 'three_point' && (c.tilt == null || c.tilt === 0)) {
      const e = eyeKey; tilt = (e === 'low') ? -.35 : (e === 'high') ? .35 : -.2;
    }
    this.tilt = tilt; this.pitch = this.projection === 'three_point' ? -tilt : 0; // tilt < 0 looks up; pitch is nose-up
    this.iso = false; this.parallel = false; this.curve = false; this.k = this.f / 60;
    const needYaw = this.projection === 'two_point' || this.projection === 'three_point';
    this.yaw = needYaw ? (c.yaw ?? (this.projection === 'two_point' ? 38 : 0)) * Math.PI / 180 : (c.yaw ?? 0) * Math.PI / 180;
  }
  depth(x, y, z) {
    if (!this.pitch) return Math.max(.05, z);
    const Yc = y - this.eye, cs = Math.cos(this.pitch), sn = Math.sin(this.pitch);
    return Math.max(.05, Yc * sn + z * cs);
  }
  scale(z) { return this.f / Math.max(.05, z); }
  scaleAt(x, y, z) { return this.f / this.depth(x, y, z); }
  project(x, y, z) {
    const zz = this.depth(x, y, z);
    if (this.pitch) {
      const Yc = y - this.eye, Yp = Yc * Math.cos(this.pitch) - z * Math.sin(this.pitch);
      return [this.vx + this.f * x / zz, this.hy - this.f * Yp / zz, zz];
    }
    return [this.vx + this.f * x / Math.max(.05, z), this.hy + this.f * (this.eye - y) / Math.max(.05, z), zz];
  }
  sx(x, z) { return this.project(x, 0, z)[0]; } sy(y, z) { return this.project(0, y, z)[1]; }
  ground(sx, sy) {
    if (this.pitch) {
      const d = (this.hy - sy) / this.f, cs = Math.cos(this.pitch), sn = Math.sin(this.pitch);
      const den = d * cs + sn; if (Math.abs(den) < 1e-8) return null;
      const z = this.eye * (d * sn - cs) / den;
      if (z < .4) return null;
      const Zp = -this.eye * sn + z * cs;
      return { x: (sx - this.vx) * Zp / this.f, z, y: 0 };
    }
    if (sy <= this.hy + .01) return null;
    const z = this.f * this.eye / (sy - this.hy);
    return { z, x: (sx - this.vx) * z / this.f, y: 0 };
  }
  worldX(frac, z, y = 0) {
    const sx = frac * W;
    if (this.pitch) return (sx - this.vx) * this.depth(0, y, z) / this.f;
    return (sx - this.vx) * z / this.f;
  }
  rotate(px, pz, cx, cz, yaw) { if (!yaw) return [px, pz]; const dx = px - cx, dz = pz - cz, c = Math.cos(yaw), s = Math.sin(yaw); return [cx + dx * c - dz * s, cz + dx * s + dz * c]; }
}

// Forward-mapped face: walks the face's own (u,v) grid so bricks, planks and tiles follow perspective exactly.
function face(c, cam, corner, U, V, ramp, id, shade, u0 = 0, v0 = 0, su = 1, sv = 1, depth = 0) { // corner + u*U + v*V, u,v in [0,1]
  const at = (u, v) => cam.project(corner[0] + U[0] * u + V[0] * v, corner[1] + U[1] * u + V[1] * v, corner[2] + U[2] * u + V[2] * v);
  const p00 = at(u0, v0), p10 = at(u0 + su, v0), p01 = at(u0, v0 + sv), p11 = at(u0 + su, v0 + sv), q = [p00, p10, p01, p11];
  if (q.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) { if (depth < 8) for (const [a, b] of [[0, 0], [.5, 0], [0, .5], [.5, .5]]) face(c, cam, corner, U, V, ramp, id, shade, u0 + a * su, v0 + b * sv, su / 2, sv / 2, depth + 1); return; }
  if (Math.max(...q.map(p => p[0])) < -2 || Math.min(...q.map(p => p[0])) > W + 2 || Math.max(...q.map(p => p[1])) < -2 || Math.min(...q.map(p => p[1])) > H + 2) return; // off screen
  const dens = 1.6;
  const nu = Math.ceil(Math.max(Math.hypot(p10[0] - p00[0], p10[1] - p00[1]), Math.hypot(p11[0] - p01[0], p11[1] - p01[1])) * dens) + 1;
  const nv = Math.ceil(Math.max(Math.hypot(p01[0] - p00[0], p01[1] - p00[1]), Math.hypot(p11[0] - p10[0], p11[1] - p10[1])) * dens) + 1;
  if (nu * nv > 120000 && depth < 8) { for (const [a, b] of [[0, 0], [.5, 0], [0, .5], [.5, .5]]) face(c, cam, corner, U, V, ramp, id, shade, u0 + a * su, v0 + b * sv, su / 2, sv / 2, depth + 1); return; }
  if (nu * nv > 400000) return;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const u = u0 + (i + .5) / nu * su, v = v0 + (j + .5) / nv * sv;
    const P = at(u, v);
    if (P[0] < -1 || P[0] > W + 1 || P[1] < -1 || P[1] > H + 1) continue;
    const r = shade(u, v, P[0], P[1]); if (r == null) continue;
    if (typeof r === 'number') c.put(P[0], P[1], ramp, r, id); else c.put(P[0], P[1], r[0], r[1], id);
  }
}
// ---------- shared shading, textures and 3D primitives ----------
function norm3(v) { const l = Math.hypot(...v) || 1; return v.map(a => a / l); }
const LIGHT_TYPE = { sun: 'directional', moon: 'directional', backlight: 'directional', overcast: 'directional',
  torch: 'point', lamp: 'point', fire: 'point', window: 'area', area: 'area', glow: 'glow' };
function defaultLightColour(kind, pal) {
  const picks = pal?.picks, ramp = pal?.ramps;
  const hex = role => picks?.[role] || (ramp?.[role] ? ramp[role][Math.floor(ramp[role].length * .7)] : null);
  if (kind === 'moon') return parseColor(hex('haze') || hex('water') || hex('sky') || '#c8d0dc')?.rgb || [200, 208, 220];
  if (kind === 'torch' || kind === 'fire') return parseColor(hex('glow') || hex('accent') || hex('light') || '#f0a050')?.rgb || [240, 160, 80];
  if (kind === 'lamp') return parseColor(hex('glow') || hex('light') || '#f2d89a')?.rgb || [242, 216, 154];
  if (kind === 'glow') return parseColor(hex('glow') || hex('light') || '#90d0ff')?.rgb || [144, 208, 255];
  if (kind === 'overcast') return parseColor(hex('haze') || hex('cloud') || hex('sky') || '#c0c4c8')?.rgb || [192, 196, 200];
  return parseColor(hex('light') || hex('glow') || '#fff0c8')?.rgb || [255, 240, 200];
}
function lightOf(light = {}, pal) {
  const kind = light.kind || light.type || 'sun';
  const type = LIGHT_TYPE[kind] || (kind === 'area' ? 'area' : 'directional');
  const x = clamp(light.x ?? .3, -.5, 1.5), y = clamp(light.y ?? .25, -.5, 1.5);
  const z = light.z == null ? undefined : clamp(light.z, .1, 8000);
  const intensity = clamp(light.intensity ?? (kind === 'overcast' ? .55 : kind === 'moon' ? .75 : 1), 0, 3);
  const falloff = clamp(light.falloff ?? (type === 'directional' ? 0 : type === 'area' ? .35 : type === 'glow' ? .5 : .7), 0, 2);
  const back = kind === 'backlight';
  const L = light.dx != null || light.dir ? norm3(light.dir || [light.dx || 0, light.dy || .8, light.dz || -.55])
    : norm3([(x - .5) * 1.8, clamp(1.15 - y * 1.6, .12, 1.2), back ? 1.1 : (kind === 'window' || type === 'area') ? -.2 : -.55]);
  const parsed = parseColor(light.colour || light.color);
  const colour = parsed ? parsed.rgb : defaultLightColour(kind, pal);
  const significant = intensity >= .35 && kind !== 'overcast' && type !== 'glow';
  return { kind, type, x, y, z, intensity, falloff, colour, back, L, significant };
}
function collectLights(plan, pal) {
  const raw = Array.isArray(plan.lights) && plan.lights.length ? plan.lights
    : plan.light ? (Array.isArray(plan.light) ? plan.light : [plan.light]) : [];
  return raw.map(item => lightOf(item, pal));
}
// value from a surface normal (x right, y up, z away from camera); every light contributes and the terms add
function lambert(env, n, lo = .16, hi = .9) {
  const lights = env.lights && env.lights.length ? env.lights : (env.L ? [{ L: env.L, intensity: 1 }] : []);
  let acc = 0;
  for (const L of lights) {
    const d = n[0] * L.L[0] + n[1] * L.L[1] + n[2] * L.L[2];
    acc += clamp(d * .85 + .2) * (L.intensity ?? 1);
  }
  const v = clamp(acc);
  return lerp(lo, env.night ? lo + (hi - lo) * .5 : hi, v);
}
// Surface textures in metres along a face; return a value delta (negative for joints and cracks).
const TEXTURES = {
  ashlar: (u, v, s) => { const bh = .95, row = Math.floor(v / bh), bw = 1.9, o = row % 2 ? bw / 2 : 0, col = Math.floor((u + o) / bw);
    const fu = (u + o) / bw - col, fv = v / bh - row, j = fv < .18 || fu < .1; return j ? -.2 : (fv > .82 ? .06 : 0) + (hash2(col, row, s) - .5) * .12; },
  sandstone_block: (u, v, s) => TEXTURES.ashlar(u * .8, v * .9, s) + (vnoise(u * 3, v * 9, s) - .5) * .1,
  cyclopean: (u, v, s) => { const g = fbm(u * .7, v * .7, s, 2), e = Math.abs(((g * 5) % 1) - .5) < .06; return e ? -.24 : (hash2(Math.floor(g * 5), 1, s) - .5) * .14; },
  rough_hewn: (u, v, s) => (fbm(u * 2, v * 2, s, 3) - .5) * .3 - (Math.abs(fbm(u * .9, v * 1.3, s + 9, 3) - .5) < .02 ? .2 : 0),
  brick: (u, v, s) => { const bh = .5, row = Math.floor(v / bh), bw = 1.1, o = row % 2 ? .55 : 0, col = Math.floor((u + o) / bw); const fu = (u + o) / bw - col, fv = v / bh - row;
    return fu < .14 || fv < .22 ? -.22 : (hash2(col, row, s) - .5) * .16; },
  plaster: (u, v, s) => (vnoise(u * 2.5, v * 2.5, s) - .5) * .1 - (fbm(u * 1.5, v * 1.5, s + 3, 3) > .72 ? .12 : 0),
  timber: (u, v, s) => { const beam = (u % 1.8) < .18 || (v % 2.4) < .16 || Math.abs(((u % 1.8) / 1.8) - ((v % 2.4) / 2.4)) < .05; return beam ? -.38 : TEXTURES.plaster(u, v, s) + .12; },
  wood: (u, v, s) => { const p = Math.floor(u / .28), f = u / .28 - p; return f < .1 ? -.22 : (hash2(p, 3, s) - .5) * .12 + (vnoise(u * 3, v * 14, s) - .5) * .1; },
  adobe: (u, v, s) => (vnoise(u * 1.2, v * 1.2, s) - .5) * .12 + (vnoise(u * 7, v * 7, s + 1) > .8 ? -.06 : 0),
  metal_plate: (u, v, s) => { const fu = (u % 1.5) / 1.5, fv = (v % 1) / 1; if (fu < .03 || fv < .04) return -.22; if ((fu < .08 || fu > .92) && Math.abs(((v * 4) % 1) - .5) < .1) return .2; return (hash2(Math.floor(u / 1.5), Math.floor(v), s) - .5) * .08 + (fv > .9 ? .06 : 0); },
  glass: (u, v, s) => { const fu = (u % 1.4) / 1.4, fv = (v % 1.1) / 1.1; return fu < .08 || fv < .1 ? -.25 : .15 + (fu + fv > 1.3 ? .2 : 0); },
  ice_block: (u, v, s) => TEXTURES.ashlar(u, v, s) * .7 + (Math.abs(((u - v) * 1.3) % 1) < .04 ? .25 : 0),
  crystal_facet: (u, v, s) => { const a = Math.floor(u * 1.2 + v * .6), b = Math.floor(u * .6 - v * 1.2); return (hash2(a, b, s) - .5) * .4; },
  bone_stack: (u, v, s) => { const row = Math.floor(v / .3), f = (v / .3) % 1; const skull = hash2(Math.floor(u / .4), row, s) > .8; return skull ? (Math.abs(((u / .4) % 1) - .5) < .15 && f > .3 && f < .6 ? -.35 : .2) : f < .2 ? -.3 : .1 - Math.abs(f - .6) * .3; },
  root_woven: (u, v, s) => { const a = Math.sin(u * 4 + Math.sin(v * 2) * 2), b = Math.sin(v * 5 + u); return a * b > .3 ? .12 : a * b < -.4 ? -.25 : 0; },
  glyph: (u, v, s) => { const cu = Math.floor(u / .45), cv = Math.floor(v / .55), fu = u / .45 - cu, fv = v / .55 - cv; return hash2(cu, cv, s) > .45 && fu > .2 && fu < .8 && fv > .2 && fv < .8 && hash2(Math.floor(fu * 3), Math.floor(fv * 3) + cu * 7, s + cv) > .55 ? -.22 : (vnoise(u * 3, v * 3, s) - .5) * .06; },
  thatch: (u, v, s) => (hash2(Math.floor(u * 9), Math.floor(v * 3), s) - .5) * .22 - (((v * 3) % 1) < .15 ? .14 : 0),
  marble: (u, v, s) => (Math.abs(fbm(u * .8, v * .8, s, 4) - .5) < .025 ? -.18 : 0) + (vnoise(u * 2, v * 2, s) - .5) * .06,
};
const WALL_STYLES = Object.keys(TEXTURES);
// Box with yaw; visible faces are forward-mapped with a texture and lit by the scene light.
function box(env, o) {
  const { c, cam } = env, yaw = o.yaw || 0, cx = o.x, cz = o.z, hw = o.w / 2, hd = o.d / 2, y0 = o.y0 || 0, y1 = o.y1;
  const tex = TEXTURES[o.tex] || TEXTURES.ashlar, seed = o.seed || 1, ramp = c.r(o.ramp || 'stone'), id = o.id;
  const P = (dx, dz) => { const cs = Math.cos(yaw), sn = Math.sin(yaw); return [cx + dx * cs - dz * sn, cz + dx * sn + dz * cs]; };
  const faces = [];
  const corners = [P(-hw, -hd), P(hw, -hd), P(hw, hd), P(-hw, hd)];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4], ex = b[0] - a[0], ez = b[1] - a[1], n = norm3([ez, 0, -ex]);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], toCam = cam.iso ? [-1, 0, -1] : [-mid[0], 0, -mid[1]];
    if (n[0] * toCam[0] + n[2] * toCam[2] <= 0) continue;
    faces.push({ a, ex, ez, n, len: Math.hypot(ex, ez), dist: Math.hypot(mid[0], mid[1]) });
  }
  faces.sort((p, q) => q.dist - p.dist);
  const showTop = !cam.iso ? cam.eye > y1 : true;
  if (showTop && !o.noTop) face(c, cam, [corners[0][0], y1, corners[0][1]], [corners[1][0] - corners[0][0], 0, corners[1][1] - corners[0][1]], [corners[3][0] - corners[0][0], 0, corners[3][1] - corners[0][1]], ramp, id,
    (u, v) => env.haze(lambert(env, [0, 1, 0], .2, .95) + (o.topTex ? tex(u * o.w, v * o.d, seed + 7) * .6 : 0), cz));
  for (const f of faces) {
    const base = lambert(env, f.n, o.lo ?? .14, o.hi ?? .88);
    face(c, cam, [f.a[0], y0, f.a[1]], [f.ex, 0, f.ez], [0, y1 - y0, 0], ramp, id, (u, v) => {
      const mu = u * f.len, mv = v * (y1 - y0);
      if (o.ruin && mv > (y1 - y0) - o.ruin(u * f.len + f.dist * 3)) return null;
      if (o.crenel && mv > (y1 - y0) - o.crenel && Math.floor(mu / (o.crenel * 1.4)) % 2) return null;
      if (o.windows) { const wn = o.windows, col = Math.floor(mu / wn.every), fu = mu / wn.every - col, row = Math.floor((mv - (wn.start ?? 1)) / wn.rowEvery), fv = (mv - (wn.start ?? 1)) / wn.rowEvery - row;
        if (mv > (wn.start ?? 1) && mv < (y1 - y0) - (wn.top ?? .6) && Math.abs(fu - .5) < wn.w / 2 && fv > .25 && fv < .25 + wn.h) {
          const lit = wn.lit && hash2(col, row, seed + f.dist | 0) < wn.lit; return lit ? [c.r(wn.ramp || 'glow'), .55 + .4 * hash2(col, row, 4)] : env.haze(.05 + (fv > .25 + wn.h * .8 ? .08 : 0), cz); } }
      if (o.door && Math.abs(u - .5) * f.len < o.door.w / 2 && mv < o.door.h && f === faces[faces.length - 1]) return env.haze(.06, cz);
      const edge = (u < .02 || u > .98) && f.len > 1 ? .08 : 0;
      return env.haze(base + tex(mu, mv, seed) + edge - (1 - v) * .06, cz);
    });
  }
}
// Vertical cylinder in screen space with per-column normals (towers, columns, tanks, trunks).
function cylinder(env, o) {
  const { c, cam } = env, z = o.z, y0 = o.y0 || 0, y1 = o.y1, s0 = cam.scaleAt(o.x, y0, z), s1 = cam.scaleAt(o.x, y1, z);
  const [cx0, yb] = cam.project(o.x, y0, z), [cx1, yt] = cam.project(o.x, y1, z);
  const r0 = o.r * s0, r1 = o.r * s1, pad = Math.max(r0, r1) + 2, ramp = c.r(o.ramp || 'stone');
  const tex = TEXTURES[o.tex] || null, flutes = o.flutes || 0, seed = o.seed || 3, ent = o.entasis || 0;
  const xL = Math.min(cx0, cx1) - pad, xR = Math.max(cx0, cx1) + pad;
  c.rect(xL, Math.min(yt, yb) - 1, xR, Math.max(yt, yb) + 1, ramp, o.id, (x, y) => {
    const t = (yb - y) / Math.max(1e-3, yb - yt); if (t < -0.02 || t > 1.08) return null;
    const wy = lerp(y0, y1, clamp(t)), cx = lerp(cx0, cx1, t), s = lerp(s0, s1, t);
    const bulge = ent ? 1 + ent * (4 * clamp(t) * (1 - clamp(t)) * .28 - clamp(t) * clamp(t) * .12) : 1;
    const rad = o.r * s * bulge; if (rad < .15) return null;
    const u = (x + .5 - cx) / rad; if (Math.abs(u) > 1) return null;
    if (o.cut && y < o.cut(x, u)) return null;
    const n = [u, 0, -Math.sqrt(1 - u * u)];
    let v = lambert(env, n, o.lo ?? .12, o.hi ?? .9);
    if (env.back && u * Math.sign(env.lightX - cx || 1) > .8) v = .62 + .3 * (Math.abs(u) - .8) / .2;
    if (flutes && rad > 2.5) { const ph = (Math.asin(clamp(u)) / Math.PI + .5) * flutes; if (Math.abs(ph - Math.round(ph)) < .2) v -= .1; }
    if (tex) v += tex((Math.asin(clamp(u)) + 1.6) * o.r, (yb - y) / Math.max(.001, s0), seed) * .8;
    if (o.bands) for (const b of o.bands) if (Math.abs((yb - y) / Math.max(.001, s0) - b) < .12) v -= .15;
    if (o.windows && Math.abs(u) < .6 && ((yb - y) / Math.max(.001, s0)) % o.windows < .7 && ((yb - y) / Math.max(.001, s0)) % o.windows > .2 && hash2(Math.floor((yb - y) / Math.max(.001, s0) / o.windows), Math.floor(u * 3), seed) > .55) return [c.r('glow'), .7];
    return env.haze(v, z);
  });
}
function cone(env, o) { // conical roof or spire
  const { c, cam } = env, z = o.z, s = cam.scale(z), [cx, yb] = cam.project(o.x, o.y0, z), yt = cam.project(o.x, o.y0 + o.h, z)[1], r = o.r * s, ramp = c.r(o.ramp || 'stone');
  c.poly([[cx - r - .5, yb], [cx, yt], [cx + r + .5, yb]], ramp, o.id, (x, y) => { const t = (yb - y) / Math.max(1, yb - yt), u = (x + .5 - cx) / Math.max(.5, r * (1 - t)); const n = [clamp(u) * .8, .5, -Math.sqrt(Math.max(0, 1 - u * u)) * .6];
    return env.haze(lambert(env, n, .12, .88) + ((y % 3) === 0 && o.shingles ? -.08 : 0), z); });
}
function dome(env, o) {
  const { c, cam } = env, z = o.z, s = cam.scale(z), [cx, yb] = cam.project(o.x, o.y0, z), r = o.r * s, h = o.h * s, ramp = c.r(o.ramp || 'stone');
  c.rect(cx - r - 1, yb - h * (o.onion ? 1.5 : 1) - 2, cx + r + 1, yb + 1, ramp, o.id, (x, y) => {
    const u = (x + .5 - cx) / r, t = (yb - y) / h; if (t < 0) return null;
    const prof = o.onion ? (t < 1 ? Math.sin(Math.PI * Math.min(1, t * .9 + .1)) * 1.12 : Math.max(0, 1.5 - t) * .5) : Math.sqrt(Math.max(0, 1 - t * t));
    if (Math.abs(u) > prof) return null; const nu = u / Math.max(.05, prof), n = [nu * .9, t * .8, -Math.sqrt(Math.max(0, 1 - nu * nu)) * .7];
    return env.haze(lambert(env, norm3(n), .12, .95) + (o.ribs && Math.abs(((nu + 1) * 4) % 1 - .5) < .08 ? -.1 : 0), z); });
}
function gable(env, o) { // pitched roof prism over a w x d footprint with yaw; tight sits flush with no eave overshoot
  const { c, cam } = env, yaw = o.yaw || 0, pad = o.tight ? 0 : .2, hw = o.w / 2 + pad, hd = o.d / 2 + pad, P = (dx, dz) => { const cs = Math.cos(yaw), sn = Math.sin(yaw); return [o.x + dx * cs - dz * sn, o.z + dx * sn + dz * cs]; };
  const ramp = c.r(o.ramp || 'wood'), y0 = o.y0, y1 = o.y0 + o.h;
  const A = P(-hw, -hd), B = P(hw, -hd), C = P(hw, hd), D = P(-hw, hd), R0 = P(-hw, 0), R1 = P(hw, 0);
  const slope = (p, q, r2, n) => face(c, cam, [p[0], y0, p[1]], [q[0] - p[0], 0, q[1] - p[1]], [r2[0] - p[0], y1 - y0, r2[1] - p[1]], ramp, o.id, (u, v) => env.haze(lambert(env, n, .1, .9) + (((v * 6) % 1) < .18 ? -.12 : 0) + (hash2(Math.floor(u * 9), Math.floor(v * 6), 5) - .5) * .06, o.z));
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  slope(D, C, R0, norm3([-sn * .7, .7, cs * .7]));
  slope(A, B, R0, norm3([sn * .7, .7, -cs * .7]));
  for (const [p, q, r2, side] of [[A, D, R0, -1], [B, C, R1, 1]]) { const n = [side * cs, 0, side * sn];
    if (n[0] * -(p[0] + q[0]) / 2 + n[2] * -(p[1] + q[1]) / 2 > 0) c.poly([cam.project(p[0], y0, p[1]), cam.project(q[0], y0, q[1]), cam.project(r2[0], y1, r2[1])], ramp, o.id, () => env.haze(lambert(env, n, .12, .85), o.z)); }
}
// ---------- sky, celestial and atmosphere parts (screen space) ----------
const PARTS = {};
function def(kind, spec) { PARTS[kind] = { space: 'ground', variants: ['default'], material: 'stone', role: 'detail', ...spec, kind }; }
const SKY = { day: [.62, .92], dawn: [.3, .95], dusk: [.18, .96], night: [.02, .3], storm: [.12, .45], overcast: [.5, .75], smoke: [.06, .8], underwater: [.85, .2], void: [.0, .12], twilight: [.08, .7], vignette: [.32, .04] };
def('sky', { space: 'sky', order: 0, variants: Object.keys(SKY), material: 'sky', role: 'backdrop',
  draw(env, p) { const { c, cam } = env, [top, bot] = SKY[p.variant] || SKY.day, id = c.owner(2e6, 0, TECH.band), hz = clamp(cam.hy / H, .15, 1.05);
    const gx = env.lightX, gy = env.lightY, glowR = p.variant === 'night' || p.variant === 'void' || p.variant === 'vignette' ? 0 : W * (p.variant === 'dusk' || p.variant === 'dawn' || p.variant === 'smoke' ? .5 : .32);
    c.rect(0, 0, W, H, c.r(p.material), id, (x, y) => {
      let v = lerp(top, bot, clamp(y / (hz * H)) ** (p.variant === 'underwater' ? .8 : 1.15));
      if (p.variant === 'vignette') { const d = Math.hypot((x - W * .5) / W, (y - H * .5) / H * .8) * 1.9; return clamp(Math.floor(lerp(.34, .02, clamp(d)) * 12) / 12 + (hash2(x >> 2, y >> 2, 3) > .97 ? .05 : 0)); }
      if (y > hz * H && p.variant !== 'underwater') v = lerp(bot, bot * .9, clamp((y - hz * H) / 40));
      if (glowR) { const d = Math.hypot(x - gx, (y - gy) * 1.5) / glowR; v = lerp(v, Math.max(v, .99), clamp(1 - d) ** 1.8); }
      if (p.variant === 'underwater') v += Math.sin(x * .09 + Math.sin(y * .05) * 2) * Math.sin(y * .11 + x * .02) > .55 && y < H * .5 ? .1 : 0;
      if (p.variant === 'storm' || p.variant === 'overcast') v += (fbm(x / 60, y / 18, 7, 4) - .5) * .25;
      return v; }); } });
def('stars', { space: 'sky', order: 1, material: 'cloud', role: 'atmosphere', variants: ['field', 'milky_way'],
  draw(env, p) { const { c } = env, r = rng(p.seed || 7), id = c.owner(1.9e6, 0, TECH.dither), ramp = c.r(p.material), n = p.count || 140, maxY = (p.y ?? .7) * H;
    for (let i = 0; i < n; i++) { let x = r() * W, y = r() * maxY; if (p.variant === 'milky_way') { const t = r(); x = t * W; y = maxY * (.15 + .5 * t) + (r() - .5) * 40 * r(); }
      const cur = c.read(x, y); if (cur.v > .55) continue; const b = .6 + r() * .4; c.put(x, y, ramp, b, id); if (r() < .07) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) c.put(x + dx, y + dy, ramp, b * .7, id); } } });
def('sun', { space: 'sky', order: 3, material: 'glow', role: 'detail', variants: ['disc', 'eclipse', 'binary', 'setting'],
  draw(env, p) { const { c } = env, cx = (p.x ?? .5) * W, cy = (p.y ?? .3) * H, R = clamp(p.size ?? (p.role === 'subject' ? .12 : .08), .02, .45) * H, halo = R * (p.role === 'subject' ? 2.8 : 2.3), id = c.owner(1.8e6, 0, TECH.dither), sky = c.r('sky'), g = c.r(p.material);
    const disc = (ox, oy, rr) => c.rect(ox - halo, oy - halo, ox + halo, oy + halo, g, id, (x, y) => { const d = Math.hypot(x + .5 - ox, y + .5 - oy);
      if (d < rr) return p.variant === 'eclipse' && d < rr * .86 ? [c.r('far'), .05] : (d > rr - 1.5 ? .82 : 1);
      if (d < halo) { const cur = c.read(x, y); if (cur.ramp !== sky) return null; const t = 1 - (d - rr) / (halo - rr), ring = Math.ceil(t * 6) / 6; return [sky, Math.max(cur.v, lerp(cur.v, 1, ring * ring * .95))]; } return null; });
    if (p.variant !== 'eclipse' && p.rays !== false && !env.night) { const reach = R * (p.role === 'subject' ? 7 : 5), n = 9 + (p.seed || 3) % 5, rid = c.owner(1.81e6, 0, TECH.dither);   // dithered spokes fanning out of the halo
      c.rect(cx - reach, cy - reach, cx + reach, cy + reach, sky, rid, (x, y) => { const d = Math.hypot(x + .5 - cx, (y + .5 - cy) * 1.1); if (d < R * 1.2 || d > reach) return null; const cur = c.read(x, y); if (cur.ramp !== sky) return null;
        const a = Math.atan2(y - cy, x - cx), band = Math.sin(a * n + (p.seed || 3)) * .6 + Math.sin(a * n * 2.3 + 1) * .4; if (band < .45) return null; const add = (1 - d / reach) ** 1.6 * (band - .45) * .55; return add < .025 ? null : [sky, Math.min(1, cur.v + add)]; }); }
    disc(cx, cy, R); if (p.variant === 'binary') disc(cx + R * 2.4, cy + R * .6, R * .45);
    if (p.variant === 'setting') { const hz = env.cam.hy; c.rect(cx - R - 1, hz, cx + R + 1, hz + 1, sky, id, () => .7); } } });
def('moon', { space: 'sky', order: 3, material: 'cloud', role: 'detail', variants: ['full', 'crescent', 'half', 'blood'],
  draw(env, p) { const { c } = env, cx = (p.x ?? .75) * W, cy = (p.y ?? .2) * H, R = clamp(p.size ?? .06, .015, .3) * H, id = c.owner(1.8e6, 0, TECH.dither), ramp = c.r(p.variant === 'blood' ? 'accent' : p.material);
    const off = { full: 0, half: R, crescent: R * 1.35, blood: 0 }[p.variant] ?? 0;
    c.ellipse(cx, cy, R * 2.2, R * 2.2, c.r('sky'), id, (u, v, x, y) => { const cur = c.read(x, y); const d = Math.hypot(u, v); return d > .45 && cur.ramp === c.r('sky') ? [cur.ramp, cur.v + (1 - d) * .25] : null; });
    c.ellipse(cx, cy, R, R, ramp, id, (u, v, x, y) => { if (off && Math.hypot(u * R + off, v * R) < R * .98) return null; const cr = vnoise(x * .5, y * .5, 9) > .68 ? -.18 : 0; return .78 + cr - (u + v) * .06; }); } });
def('planet', { space: 'sky', order: 2, material: 'far', role: 'detail', variants: ['banded', 'rocky', 'ringed', 'storm_giant', 'ice'],
  draw(env, p) { const { c } = env, cx = (p.x ?? .2) * W, cy = (p.y ?? .2) * H, R = clamp(p.size ?? .1, .02, 1.2) * H, id = c.owner(1.7e6, 0, TECH.dither), ramp = c.r(p.material), storm = c.r('accent'), air = c.r('glow');
    const lx = clamp((env.lightX - cx) / W * 3, -.9, .9), ly = clamp((env.lightY - cy) / H * 2, -.8, .8), lz = Math.sqrt(Math.max(.05, 1 - lx * lx - ly * ly)), tilt = .25 + (p.seed || 0) % 3 * .08;
    const banded = p.variant !== 'rocky' && p.variant !== 'ice', bandsN = 5 + (p.seed || 3) % 4;
    if (p.variant === 'ringed') c.rect(cx - R * 2.1, cy - R, cx + R * 2.1, cy + R, ramp, id, (x, y) => { const u = (x - cx) / (R * 2), v = (y - cy) / (R * .45); const d = Math.hypot(u, v); return d > .62 && d < 1 && (v < 0) && !(Math.abs(((d * 9) % 1) - .5) < .1) ? .55 : null; });
    c.rect(cx - R - 3, cy - R - 3, cx + R + 3, cy + R + 3, ramp, id, (x, y) => {
      const nx = (x + .5 - cx) / R, ny = (y + .5 - cy) / R, rr = nx * nx + ny * ny;
      if (rr > 1) { if (rr < (1 + 2.5 / R) ** 2 && (nx * lx + ny * ly) > -.05) return [air, .55 + .4 * clamp(nx * lx + ny * ly)]; return null; }
      const nz = Math.sqrt(1 - rr), lam = nx * lx + ny * ly + nz * lz, lat = ny * Math.cos(tilt) - nx * Math.sin(tilt);
      let base = .6, rmp = ramp;
      if (banded) { const turb = (fbm(nx * 3 + 9, lat * 12, p.seed || 3, 3) - .5) * .12, b = Math.floor((lat + turb + 1) * bandsN); base = .42 + hash2(b, 2, p.seed || 1) * .45; if (hash2(b, 5, p.seed || 1) > .82) rmp = storm;
        base += (vnoise(nx * 10, (lat + turb) * 50, 5) - .5) * .14; }
      else { base = .5 + (fbm(nx * 4, ny * 4, p.seed || 2, 4) - .5) * .5; if (vnoise(nx * 7, ny * 7, 9) > .74) base -= .2; if (p.variant === 'ice' && Math.abs(lat) > .65) base = .95; }
      if (p.variant === 'storm_giant' && Math.hypot(nx + .3, (lat + .25) * 2.2) < .16) { rmp = storm; base = .75 + (vnoise(x * .4, y * .4, 2) - .5) * .3; }
      let v = base * clamp(lam * 1.3 + .08, 0, 1.15); if (lam < .02) v = .03; if (lam > 0 && rr > .92) v += .08;
      return [rmp, v]; }); } });
def('nebula', { space: 'sky', order: 1, material: 'accent', role: 'atmosphere', variants: ['veil', 'spiral'],
  draw(env, p) { const { c } = env, id = c.owner(1.95e6, 0, TECH.dither), cx = (p.x ?? .5) * W, cy = (p.y ?? .3) * H, w = (p.width ?? .7) * W;
    c.rect(0, 0, W, H * .8, c.r(p.material), id, (x, y) => { const d = Math.hypot((x - cx) / w, (y - cy) / (w * .35)); const n = fbm(x / 40, y / 30, p.seed || 5, 5); const t = n * (1 - d) * 1.6; if (t < .32) return null; const cur = c.read(x, y); return cur.v > .6 ? null : clamp((t - .32) * 1.4); }); } });
def('aurora', { space: 'sky', order: 1, material: 'foliage', role: 'atmosphere', variants: ['curtain'],
  draw(env, p) { const { c } = env, id = c.owner(1.95e6, 0, TECH.dither), base = (p.y ?? .35) * H;
    c.rect(0, 0, W, base + 4, c.r(p.material), id, (x, y) => { const wave = base - 25 * Math.sin(x / 45 + (p.seed || 1)) - 10 * Math.sin(x / 13); const t = (y - (wave - 40)) / 40; if (t < 0 || t > 1.05) return null;
      const streak = vnoise(x / 2.5, 1, 3); const v = t * (.4 + streak * .6); return v > .25 ? clamp(v) : null; }); } });
// Clouds: stacked lobes over a flat base, light from the scene light, broken rims and wisps.
const CLOUDS = ['cumulus', 'towering', 'stratus', 'wisp', 'storm', 'smoke', 'sandstorm', 'ash'];
def('cloud', { space: 'sky', order: 2, variants: CLOUDS, material: 'cloud', role: 'atmosphere',
  draw(env, p) {
    const { c } = env, r = rng((p.seed || 11) * 7 + 1), n = clamp(p.count ?? 1, 1, 8);
    for (let k = 0; k < n; k++) {
      const sc = n > 1 ? .55 + r() * .7 : 1, cx = ((p.x ?? .5) + (n > 1 ? (k - (n - 1) / 2) * (p.width ?? .35) * 1.35 + (r() - .5) * .12 : 0)) * W, base = ((p.y ?? .35) + (n > 1 ? (r() - .5) * .1 + (1 - sc) * .06 : 0)) * H;
      const w = clamp((p.width ?? .35) * sc, .05, 1.5) * W, h = clamp(p.size ?? (p.width ?? .35) * .5, .02, .8) * H * sc * (p.variant === 'towering' ? 1.8 : p.variant === 'stratus' || p.variant === 'wisp' ? .4 : 1);
      drawCloud(env, p, cx, base, w, h, (p.seed || 11) + k * 13, r);
    }
  } });
function drawCloud(env, p, cx, base, w, h, seed, r) {
  const { c, cam } = env, v = p.variant, dark = v === 'smoke' || v === 'ash' || v === 'storm' || v === 'sandstorm';
  const id = c.owner(1.6e6 - base, 0, TECH.dither), cloudRamp = c.r(p.material), glowRamp = c.r('glow');
  // flatter, stretched, layered forms — not round cauliflower puffs
  const layers = [];
  const nLay = v === 'wisp' || v === 'stratus' ? 3 : v === 'towering' ? 4 : 3;
  for (let i = 0; i < nLay; i++) {
    const t = i / Math.max(1, nLay - 1);
    const lw = w * (1.15 - t * .22) * (.88 + r() * .2);
    const lh = h * (v === 'towering' ? (.22 + t * .16) : v === 'wisp' || v === 'stratus' ? .22 : (.16 + r() * .08));
    const lx = cx + (r() - .5) * w * .2 * (1 - t * .35);
    const ly = base - t * h * (v === 'towering' ? .5 : .28) - r() * h * .03;
    layers.push([lx, ly, lw, Math.max(2, lh), t]);
  }
  if (v === 'towering') layers.push([cx + (r() - .5) * w * .1, base - h * .82, w * .4, h * .18, 1]);
  const hz = cam ? cam.hy : H * .55;
  const nearHorizon = clamp((hz - base) / Math.max(12, hz), 0, 1);
  const fade = .25 + .75 * nearHorizon;   // thin and fade toward the horizon
  const minY = Math.min(...layers.map(l => l[1] - l[3])) - 4, maxY = Math.max(...layers.map(l => l[1] + l[3] * .4)) + 3;
  const minX = Math.min(...layers.map(l => l[0] - l[2])) - 4, maxX = Math.max(...layers.map(l => l[0] + l[2])) + 4;
  const Lx = clamp((env.lightX - cx) / W * 2.2, -1, 1), Ly = clamp((env.lightY - base) / H * 2.2, -1, 1);
  c.rect(minX, minY, maxX, maxY, cloudRamp, id, (x, y) => {
    const cur = c.read(x, y);
    const own = c.owners[cur.id], part = own && env.plan && env.plan.parts[own.part];
    // leave sun and moon cores crisp
    if (part && (part.kind === 'sun' || part.kind === 'moon') && (cur.v > .7 || cur.ramp === glowRamp)) return null;
    let dens = 0, litAcc = 0;
    for (const [lx, ly, lw, lh, t] of layers) {
      const nx = (x + .5 - lx) / Math.max(1, lw), ny = (y + .5 - ly) / Math.max(1, lh);
      const ragged = (fbm(x / 22 + seed, y / 11, seed, 3) - .5) * .45 + (fbm(x / 8, y / 6, seed + 3, 2) - .5) * .16;
      const e = 1 - (nx * nx + ny * ny * 1.35) + ragged * .3;
      if (e > 0) { const k = clamp(e * 1.35); dens = Math.max(dens, k * (.7 + t * .2)); litAcc = Math.max(litAcc, k * (.5 + Lx * nx * .4 - ny * .45 + Ly * .2)); }
    }
    if (dens <= 0) return null;
    const yFade = fade * clamp(1.05 - y / Math.max(10, hz) * .55);
    const alpha = clamp(dens * .8 * yFade * (dark ? .65 : .5));
    if (alpha < .05) return null;
    const belly = clamp((y - (base - h * .5)) / Math.max(1, h * .5));
    let cloudV = dark ? lerp(.12, .48, clamp(litAcc)) : lerp(.48, .94, clamp(.4 + litAcc * .55 - belly * .22));
    if (belly > .3) cloudV = lerp(cloudV, lerp(cur.v, env.hazeV ?? .55, .5), (belly - .3) * .75);  // shaded belly toward skyBottom / haze
    if (y < base - h * .22 && litAcc > .4) cloudV = Math.max(cloudV, lerp(cloudV, .96, .4));     // lit top
    const val = lerp(cur.v, cloudV, alpha);
    const ramp = (alpha > .7 && !dark && belly < .55) ? cloudRamp : cur.ramp;                  // soft edges keep the sky gradient
    return [ramp, clamp(val)];
  });
}
def('haze', { space: 'sky', order: 5, variants: ['fog_bank', 'mist', 'dust', 'smog', 'horizon'], material: 'sky', role: 'atmosphere',
  draw(env, p) { const { c } = env, hh = clamp(p.size ?? .1, .02, .45) * H, y0 = p.variant === 'horizon' ? env.cam.hy - hh * .3 : (p.y ?? .58) * H, id = c.owner(p.distance ?? 1e5, 0, TECH.dither), amt = clamp(p.count ?? 3, 1, 8) / 16;
    c.rect(0, y0 - hh, W, y0 + hh, c.r(p.material), id, (x, y) => { const t = 1 - Math.abs(y - y0) / hh, n = fbm(x / 50, y / 9, p.seed || 3, 3); const a = t * (.18 + n * .35) * amt * (p.variant === 'dust' || p.variant === 'horizon' ? .65 : 1); if (a < .18) return null; const cur = c.read(x, y);
      return [cur.ramp, lerp(cur.v, env.hazeV, clamp(a * .32))]; }); } });
def('light_rays', { space: 'overlay', order: 90, variants: ['shafts', 'god_rays', 'spot', 'beam'], material: 'glow', role: 'atmosphere',
  draw(env, p) { const { c } = env, ox = (p.x ?? env.light.x) * W, oy = (p.y ?? env.light.y) * H, n = clamp(p.count || 5, 1, 9), reach = clamp(p.size ?? (p.variant === 'god_rays' ? .6 : .8), .1, 1.2) * W, seed = p.seed || 3;
    if (p.variant === 'beam') { // one soft cone from a high source to a lit shape on the floor, tinted by the glow ramp at its core
      const bx = (p.x ?? .5) * W, top = (p.y ?? .05) * H, foot = H * .78, hw0 = Math.max(2, (p.width ?? .05) * W), hw1 = Math.max(hw0 * 2, (p.width ?? .05) * W * 3.2), g = c.r(p.material || 'glow');
      c.rect(bx - hw1 * 1.3, top, bx + hw1 * 1.3, H, 0, 0, (x, y) => { const t = (y - top) / (foot - top); if (t < 0) return null; const k = y * W + x;
        if (t <= 1) { const half = lerp(hw0, hw1, t), u = Math.abs(x + .5 - bx) / half; if (u > 1) return null; const add = (1 - u) * .2 * (.5 + t * .5); if (BAYER[(y & 3) * 4 + (x & 3)] < (1 - u) * .3) { c.ramp[k] = g; c.val[k] = clamp(.45 + (1 - u) * .4); } else c.val[k] = clamp(c.val[k] + add); c.tech[k] = TECH.dither; return null; }
        const du = Math.abs(x + .5 - bx) / (hw1 * 1.25), dv = Math.abs(y - foot) / (hw1 * .4); if (du + dv > 1) return null; c.val[k] = clamp(c.val[k] + .28 * (1 - (du + dv) * .6)); if (du + dv < .5 && ((x + y) & 1)) { c.ramp[k] = g; c.val[k] = .7; } c.tech[k] = TECH.dither; return null; });
      return; }
    c.rect(0, Math.max(0, oy - reach), W, H, 0, 0, (x, y) => { const a = Math.atan2(x - ox, y - oy); if (y < oy && p.variant !== 'spot') return null;
      const band = Math.sin(a * n * 2 + seed) * .5 + .5 + (vnoise(a * 20, 1, seed) - .5) * .5; if (band < .7) return null; const d = Math.hypot(x - ox, y - oy) / reach; if (d > 1) return null;
      if (BAYER[(y & 3) * 4 + (x & 3)] > (1 - d) * .85) return null; const cur = c.read(x, y), add = (1 - d) * (band - .7) * .28; if (add < .025) return null; const k = y * W + x; c.val[k] = clamp(cur.v + add); c.tech[k] = TECH.dither; return null; }); } });
def('rain', { space: 'overlay', order: 95, variants: ['rain', 'snow', 'ash_fall', 'embers', 'bubbles'], material: 'cloud', role: 'atmosphere',
  draw(env, p) { const { c } = env, r = rng(p.seed || 9), id = c.owner(.2, 0, TECH.dither), n = (p.count || 5) * 60, ramp = c.r(p.variant === 'embers' ? 'glow' : p.material);
    for (let i = 0; i < n; i++) { const x = r() * W, y = r() * H; if (p.variant === 'rain') { const len = 3 + (r() * 3 | 0), lift = .1 + r() * .12; for (let j = 0; j < len; j++) { const px = Math.round(x - j * .3), py = Math.round(y + j); if (px < 0 || px >= W || py < 0 || py >= H) continue; const k = py * W + px, cur = c.read(px, py); c.val[k] = clamp(cur.v + lift * (1 - j / len)); c.tech[k] = TECH.dither; } } else if (p.variant === 'bubbles') { c.put(x, y, ramp, .85, id); if (r() < .3) { c.put(x + 1, y, ramp, .6, id); c.put(x, y - 1, ramp, .6, id); } } else { c.put(x, y, ramp, .7 + r() * .3, id); if (r() < .3) c.put(x + 1, y, ramp, .6, id); } } } });
// Flying silhouettes: dark shapes against a bright sky, with a thin lit rim on the side toward the light.
def('flyers', { space: 'sky', order: 6, variants: ['birds', 'dragons', 'bats', 'drones', 'gulls'], material: 'stone', role: 'detail',
  draw(env, p) { const { c } = env, r = rng(p.seed || 23), v = p.variant || 'birds', n = clamp(p.count ?? (v === 'dragons' ? 2 : 7), 1, 30), ramp = c.r(v === 'drones' ? 'metal' : p.material), id = c.owner(1.5e6, 1, TECH.near);
    const S = clamp(p.size ?? (v === 'dragons' ? .16 : .03), .01, .6) * H, X = (p.x ?? .6) * W, Y = (p.y ?? .22) * H, spread = (p.width ?? .4) * W;
    for (let i = 0; i < n; i++) { const s = S * (i === 0 ? 1 : .35 + r() * .5), cx = X + (i === 0 ? 0 : (r() - .5) * spread), cy = Y + (i === 0 ? 0 : (r() - .5) * spread * .35), dir = r() > .5 ? 1 : -1, flap = r();
      const dark = (xx, yy) => { const rim = (yy < cy - s * .02 && (xx - cx) * Math.sign(env.lightX - cx) > 0) ? .18 : 0; return .06 + rim; };
      if (v === 'dragons') { const b = s * .5;
        c.ellipse(cx, cy, b * .34, b * .09, ramp, id, (u, vv, xx, yy) => dark(xx, yy));
        const neck = []; for (let k = 0; k <= 8; k++) { const t = k / 8; neck.push([cx + dir * (b * .3 + t * b * .45), cy - Math.sin(t * 2.2) * b * .22]); }
        for (let k = 0; k < 8; k++) c.line(neck[k][0], neck[k][1], neck[k + 1][0], neck[k + 1][1], Math.max(1, b * (.09 - k * .007)), ramp, id, .08);
        const hd = neck[8]; c.poly([[hd[0] - dir * b * .03, hd[1] - b * .05], [hd[0] + dir * b * .16, hd[1] + b * .02], [hd[0], hd[1] + b * .05]], ramp, id, .08);
        c.line(hd[0], hd[1] - b * .04, hd[0] - dir * b * .08, hd[1] - b * .12, 1, ramp, id, .1);
        let tx = cx - dir * b * .3, ty = cy; for (let k = 1; k <= 12; k++) { const t = k / 12, nx = cx - dir * (b * .3 + t * b * .9), ny = cy + Math.sin(t * 4 + flap * 3) * b * .08 + t * b * .05; c.line(tx, ty, nx, ny, Math.max(1, b * .07 * (1 - t)), ramp, id, .08); tx = nx; ty = ny; }
        c.poly([[tx, ty], [tx - dir * b * .08, ty - b * .05], [tx - dir * b * .06, ty + b * .04]], ramp, id, .08);
        for (const side of [-1, 1]) { const up = (side < 0 ? 1 : .55) * (.6 + flap * .5), sx0 = cx + dir * b * .08, tipX = sx0 + dir * side * b * .25 + side * b * .55 * .2, tipY = cy - b * .9 * up, mid = [sx0 - dir * b * .15 + side * b * .1, cy - b * .45 * up];
          const pts = [[sx0 + dir * b * .1, cy - b * .02], [mid[0] + dir * b * .2, mid[1] - b * .1], [tipX, tipY]];
          for (let k = 1; k <= 4; k++) { const t = k / 4; pts.push([lerp(tipX, sx0 - dir * b * .25, t) + dir * b * .05 * Math.sin(t * 9), lerp(tipY, cy, t) - b * .1 * (1 - Math.abs(t - .5) * 2) + b * .06]); }
          c.poly(pts, ramp, id, (xx, yy) => dark(xx, yy) + (side > 0 ? .04 : 0)); } }
      else if (v === 'drones') { c.rect(cx - s * .5, cy - s * .12, cx + s * .5, cy + s * .12, ramp, id, .2); c.put(cx, cy + s * .2, c.r('glow'), .95, id); c.line(cx - s * .9, cy - s * .2, cx + s * .9, cy - s * .2, 1, ramp, id, .3); }
      else { const w = s * (v === 'bats' ? .8 : 1), up = (flap - .5) * s * .6;
        if (v === 'bats') c.poly([[cx - w, cy - up], [cx - w * .4, cy + s * .1], [cx, cy - s * .1], [cx + w * .4, cy + s * .1], [cx + w, cy - up], [cx + w * .5, cy + s * .25], [cx, cy + s * .2], [cx - w * .5, cy + s * .25]], ramp, id, .06);
        else { const lw = Math.max(1, s * .12), val = v === 'gulls' ? .85 : .08; c.line(cx - w, cy - up, cx - w * .35, cy - s * .05, lw, ramp, id, val); c.line(cx - w * .35, cy - s * .05, cx, cy + s * .12, lw, ramp, id, val); c.line(cx, cy + s * .12, cx + w * .35, cy - s * .05, lw, ramp, id, val); c.line(cx + w * .35, cy - s * .05, cx + w, cy - up, lw, ramp, id, val); } } } } });
// ---------- terrain and water ----------
function depthTech(z) { return z > 160 ? TECH.band : z > 70 ? TECH.dither : z > 14 ? TECH.tile : TECH.near; }
function depthOutline(z) { return z > 70 ? 0 : z > 14 ? 1 : 2; }
function bandOwners(c, part) { return { far: c.owner(1e5, 0, TECH.dither), mid: c.owner(5e4, 0, TECH.tile), near: c.owner(4e4, 0, TECH.near) }; }
const pickOwner = (o, z) => z > 70 ? o.far : z > 14 ? o.mid : o.near;
const TERRAIN_TYPES = ['flat', 'rolling', 'hilly', 'mountainous', 'plateau', 'valley', 'coastal_cliffs', 'dunes', 'badlands', 'terraced'];
const FLAT_TERRAIN_RE = /\b(?:plains?|flat(?:lands?)?|salt[- ]?flats?|steppes?|prairies?|level ground|open prairie)\b/i;
const RELIEF_TERRAIN_RE = /\b(?:hills?|hilly|rolling|ridges?|mountains?|mountainous|valley|valleys|cliffs?|dunes?|badlands|terraced|terraces|plateau|mesa|foothills|switchbacks?|hill[- ]?towns?|slopes?|undulating)\b/i;
const TERRAIN_AMP = { rolling: 38, hilly: 54, mountainous: 66, plateau: 26, valley: 32, coastal_cliffs: 36, dunes: 16, badlands: 30, terraced: 24 };
function townRidgeHeight(plan, x, z) {
  if (!plan) return 0;
  if (!plan._ridgeCache) {
    const rows = [];
    for (const p of plan.parts || []) {
      if (p.kind !== 'hill_town') continue;
      const z0 = clamp(p.distance ?? 50, 6, 4000);
      let x0 = p.wx;
      if (x0 == null || !isFinite(x0)) {
        try { x0 = new Camera(plan.camera || {}).worldX(p.x ?? .5, z0); } catch (e) { x0 = 0; }
      }
      const size = p.size ?? 28, span = p.width ?? Math.max(size * 2.3, 56);
      rows.push({ x0, z0, rise: Math.max(size * .7, 16), span, depth: Math.max(16, size * .55) });
    }
    plan._ridgeCache = rows;
  }
  let h = 0;
  for (const r of plan._ridgeCache) {
    const dx = (x - r.x0) / (r.span * .52), dz = (z - r.z0) / (r.depth * .9);
    if (dx * dx + dz * dz > 8) continue;
    const profile = Math.exp(-dx * dx * 1.35) * Math.exp(-Math.pow(Math.max(-.15, dz), 2) * 2.1);
    const climb = clamp((z - (r.z0 - r.depth)) / (r.depth * 1.2));
    h = Math.max(h, r.rise * profile * (.28 + .72 * climb));
  }
  return h;
}
function hillLobes(x, z, seed, A) {
  // overlapping near, mid and far masses. Mid/near masses stay off the view centre
  // so a road can crest a modest fold and a distant subject is not buried.
  const lobes = [
    { x: -36, z: 22, rx: 20, rz: 14, a: .45 }, { x: 42, z: 28, rx: 22, rz: 16, a: .4 },
    { x: -62, z: 96, rx: 36, rz: 28, a: 1.05 }, { x: 70, z: 88, rx: 34, rz: 26, a: .95 },
    { x: -48, z: 150, rx: 32, rz: 26, a: .7 }, { x: 80, z: 160, rx: 36, rz: 28, a: .65 },
    { x: -40, z: 255, rx: 70, rz: 48, a: 1.4 }, { x: 62, z: 310, rx: 80, rz: 54, a: 1.3 },
    { x: 8, z: 420, rx: 90, rz: 60, a: 1.15 }
  ];
  let h = 0;
  for (let i = 0; i < lobes.length; i++) {
    const lx = lobes[i].x + (hash2(i, 1, seed) - .5) * 14, lz = lobes[i].z + (hash2(i, 2, seed) - .5) * 8;
    const dx = (x - lx) / lobes[i].rx, dz = (z - lz) / lobes[i].rz;
    h += A * lobes[i].a * Math.exp(-(dx * dx + dz * dz));
  }
  return h;
}
function terrainHeight(plan, x, z) {
  const t = plan && plan.terrain; if (!t || t.type === 'flat' || !(t.relief > 0)) return townRidgeHeight(plan, x, z);
  const rel = clamp(t.relief, 0, 1), seed = t.seed || 7, type = t.type, A = (TERRAIN_AMP[type] || 16) * rel;
  const near = fbm(x / 22, z / 18, seed, 3), mid = fbm(x / 70, z / 58, seed + 2, 3), far = fbm(x / 150, z / 130, seed + 4, 3);
  const eNear = Math.exp(-Math.pow((z - 16) / 32, 2));
  const eMid = Math.exp(-Math.pow((z - 95) / 85, 2));
  const eFar = .4 + .6 * clamp((z - 30) / 180) * (z < 1100 ? 1 : Math.exp(-(z - 1100) / 700));
  let h = A * (.08
    + .45 * (near - .4) * eNear
    + .55 * (mid - .36) * (.35 + eMid)
    + .7 * Math.max(0, far - .38) * eFar);
  h += A * .18 * (fbm(x / 8, z / 9, seed + 6, 2) - .5) * clamp(1.15 - z / 80);
  if (type === 'rolling' || type === 'hilly' || type === 'mountainous' || type === 'valley' || type === 'terraced') {
    h += hillLobes(x, z, seed, A) * (type === 'hilly' || type === 'mountainous' ? 1 : .9);
  }
  // a modest fold the road can crest (~8-12 m at full relief), then a lower mid rise behind it
  h += A * .28 * Math.exp(-Math.pow((z - 46) / 14, 2)) * Math.exp(-Math.pow(x / 26, 2)) * (.6 + .4 * fbm(x / 36, z / 30, seed + 9, 2));
  h += A * .22 * Math.exp(-Math.pow((z - 110) / 28, 2)) * (.45 + .55 * Math.min(1, Math.abs(x) / 50));
  h += A * .16 * Math.exp(-Math.pow((z - 16) / 10, 2)) * Math.min(1, Math.abs(x) / 28);
  if (type === 'valley') h -= A * .75 * Math.exp(-Math.pow(x / 80, 2) * 1.4);
  if (type === 'plateau') { const raw = clamp((fbm(x / 140, z / 140, seed, 2) - .32) / .68); h = A * .45 + A * .7 * raw * raw + A * .15 * (near - .5) * eNear; }
  if (type === 'coastal_cliffs') { const scarp = clamp((fbm(x / 60, z / 90, seed, 2) - .38) * 3); h = A * .2 + A * scarp + A * .18 * (fbm(x / 20, z / 20, seed + 3, 2) - .5); }
  if (type === 'dunes') h = A * .4 + A * .55 * Math.sin(x / 14 + fbm(x / 40, z / 40, seed, 2) * 2) * Math.sin(z / 28 + .4) + A * .2 * (fbm(x / 10, z / 10, seed, 2) - .5);
  if (type === 'badlands') h += A * .45 * Math.abs(fbm(x / 12, z / 12, seed + 1, 2) - .5) * 2 + A * .35 * Math.abs(fbm(x / 28, z / 22, seed + 3, 2) - .5);
  if (type === 'terraced') { const raw = h + A * .35; const step = 2.8; h = Math.floor(raw / step) * step + (raw % step) * .12; }
  if (type === 'mountainous') h += A * .55 * Math.pow(Math.max(0, fbm(x / 100, z / 120, seed + 8, 3) - .48), 1.15) * 2.4;
  const ridge = townRidgeHeight(plan, x, z);
  if (ridge > 0) h = Math.max(h, ridge);
  // a shallow saddle at the viewpoint so the camera sits in the land, not inside a wall of near earth
  h *= 1 - .7 * Math.exp(-(x * x + Math.max(0, z) * z) / (16 * 16));
  if (type !== 'valley') h = Math.max(0, h);
  return Math.max(-2, Math.min(h, Math.max(A * 2.4, ridge)));
}
function terrainNormal(plan, x, z, eps = 1.4) {
  const h = terrainHeight(plan, x, z);
  return norm3([-(terrainHeight(plan, x + eps, z) - h) / eps, 1, -(terrainHeight(plan, x, z + eps) - h) / eps]);
}
function hasRelief(plan) { const t = plan && plan.terrain; return !!(t && t.type && t.type !== 'flat' && t.relief > 0); }
function ensureTerrainMap(env) {
  if (env._tmap) return env._tmap;
  const { cam, plan } = env, zs = new Float32Array(W * H), xs = new Float32Array(W * H), ys = new Float32Array(W * H);
  zs.fill(NaN); xs.fill(NaN); ys.fill(NaN);
  if (!hasRelief(plan)) { env._tmap = { zs, xs, ys, flat: true }; return env._tmap; }
  const zNear = .8, zFar = 5000, steps = 80;
  for (let sx = 0; sx < W; sx++) {
    let prevSy = 0, prevZ = zFar, prevX = 0, prevY = 0;
    for (let i = steps; i >= 0; i--) {
      const z = zNear * Math.pow(zFar / zNear, i / steps);
      const wx = cam.worldX((sx + .5) / W, z, terrainHeight(plan, cam.worldX((sx + .5) / W, z), z));
      const wy = terrainHeight(plan, wx, z), pr = cam.project(wx, wy, z), sy = pr[1];
      if (i === steps) { prevSy = sy; prevZ = z; prevX = wx; prevY = wy; continue; }
      const y0 = Math.max(0, Math.floor(Math.min(sy, prevSy))), y1 = Math.min(H - 1, Math.ceil(Math.max(sy, prevSy)));
      const span = prevSy - sy || 1e-6;
      for (let y = y0; y <= y1; y++) {
        const t = clamp((y - sy) / span), k = y * W + sx;
        zs[k] = lerp(z, prevZ, t); xs[k] = lerp(wx, prevX, t); ys[k] = lerp(wy, prevY, t);
      }
      prevSy = sy; prevZ = z; prevX = wx; prevY = wy;
    }
    // the nearest ground continues to the bottom of the frame
    const yFill = Math.max(0, Math.min(H - 1, Math.ceil(prevSy)));
    for (let y = yFill; y < H; y++) {
      const k = y * W + sx;
      if (!Number.isFinite(zs[k])) { zs[k] = prevZ; xs[k] = prevX; ys[k] = prevY; }
    }
  }
  env._tmap = { zs, xs, ys, flat: false }; return env._tmap;
}
function hitTerrain(env, sx, sy) {
  const { cam, plan } = env;
  if (!hasRelief(plan)) {
    const g = cam.ground(sx, sy); if (!g) return null; g.y = 0; g.n = [0, 1, 0]; return g;
  }
  const map = ensureTerrainMap(env), x = Math.max(0, Math.min(W - 1, sx | 0)), y = Math.max(0, Math.min(H - 1, sy | 0)), k = y * W + x;
  if (!Number.isFinite(map.zs[k])) return null;
  const wx = map.xs[k], z = map.zs[k], wy = map.ys[k];
  return { x: wx, z, y: wy, n: terrainNormal(plan, wx, z) };
}
function terrainProblems(desc, plan) {
  if (plan.room || (plan.archetype || '').startsWith('orbit') || plan.archetype === 'underwater_wreck' || plan.archetype === 'underwater_reef' || plan.archetype === 'underwater_trench') return [];
  const t = plan.terrain, text = desc || plan.description || '';
  if (!t || !t.type) return ['the plan has no terrain; return terrain with type (rolling|hilly|mountainous|plateau|valley|coastal_cliffs|dunes|badlands|terraced|flat) and relief (0-1). Use flat only when the description is a plain, a flat, a salt flat or a steppe'];
  if (!TERRAIN_TYPES.includes(t.type)) return [`terrain type "${t.type}" is not a known type; use one of ${TERRAIN_TYPES.join(', ')}`];
  if (RELIEF_TERRAIN_RE.test(text) && t.type === 'flat') return ['the description calls for relief, but terrain.type is flat; pick rolling, hilly, mountainous or another non-flat type'];
  if (FLAT_TERRAIN_RE.test(text) && !RELIEF_TERRAIN_RE.test(text) && t.type !== 'flat') return ['the description is a flat landscape; set terrain.type to flat'];
  return [];
}

// Mountains are a union of noisy cones: each peak owns the faces under it, faces turn toward or away from the light,
// erosion gullies radiate down the fall lines, and snow sits in the upper gullies.
def('mountains', { variants: ['peaks', 'ridge', 'mesa', 'hills', 'volcano', 'spires'], material: 'far', role: 'backdrop',
  draw(env, p) {
    const { c, cam } = env, z = clamp(p.distance ?? 1500, 30, 20000), s = cam.scale(z);
    const terrainBase = (x) => { if (!env.hasRelief) return Math.min(H + 20, cam.sy(0, z)); const wx = cam.worldX((x + .5) / W, z); return Math.min(H + 20, cam.project(wx, env.height(wx, z), z)[1]); };
    const baseY = terrainBase((p.x ?? .5) * W), amp = clamp((p.size ?? 600) * s, 6, H * 1.2);
    const seed = p.seed || 5, v = p.variant, ramp = c.r(p.material), id = c.owner(z, z < 300 ? 1 : 0, z > 600 ? TECH.band : TECH.dither), cxp = (p.x ?? .5) * W, span = clamp(p.width ?? 1.4, .2, 3) * W;
    const r = rng(seed * 3 + 1), lx = Math.sign(env.lightX - W / 2) || 1, cones = [];
    const nPeaks = { peaks: 7, ridge: 11, hills: 6, spires: 16, volcano: 1, mesa: 3 }[v] ?? 7;
    for (let i = 0; i < nPeaks; i++) { const px = v === 'volcano' ? cxp : cxp - span / 2 + span * (i + .2 + r() * .6) / nPeaks, main = v === 'peaks' && i === Math.floor(nPeaks / 2);
      const hgt = amp * (v === 'volcano' ? 1 : v === 'ridge' ? .45 + r() * .4 : v === 'hills' ? .4 + r() * .45 : v === 'spires' ? .4 + r() * .6 : main ? 1 : .45 + r() * .45);
      const slope = v === 'spires' ? 2.4 + r() * 2 : v === 'hills' ? .35 + r() * .2 : v === 'volcano' ? .55 : v === 'ridge' ? .5 + r() * .4 : .75 + r() * .5;
      cones.push({ x: px, top: baseY - hgt, slope, sl: slope * (.75 + r() * .5), sr: slope * (.75 + r() * .5), hgt, k: i }); }
    const coneY = (cn, x) => { const d = Math.abs(x - cn.x); if (v === 'hills') return cn.top + cn.hgt * (1 - Math.exp(-((d * cn.slope / cn.hgt) ** 2) * 2.2)) * 1.05;
      if (v === 'volcano') { const rim = cn.hgt * .12; return d < rim ? cn.top + (rim - d) * .35 : cn.top + (d - rim) * cn.slope * (1 + (d - rim) / (span * .6)); }
      if (v === 'mesa') { const half = cn.hgt * (1 + hash2(cn.k, 4, seed) * 1.4), d2 = d - half; return d2 < 0 ? cn.top + fbm(x / 9, cn.k, seed, 2) * 2 : cn.top + Math.min(d2 * 3.5, cn.hgt * .65) + Math.max(0, d2 * 3.5 - cn.hgt * .65) * .2; }
      const sl = x < cn.x ? cn.sl : cn.sr, wob = 1 + (fbm(d / Math.max(4, cn.hgt * .5), cn.k, seed + 2, 2) - .5) * .7; return cn.top + d * sl * wob; };
    const crest = new Float32Array(W), owner = new Int16Array(W);
    for (let x = 0; x < W; x++) { let best = 1e9, bk = 0; for (let k = 0; k < cones.length; k++) { const y = coneY(cones[k], x); if (y < best) { best = y; bk = k; } }
      const detail = v === 'hills' ? (fbm(x / 14, 0, seed, 2) - .5) * amp * .05 : (fbm(x / 6, 0, seed, 3) - .5) * Math.min(12, amp * .14) + (ridged(x / 3, 1, seed, 2) - .5) * Math.min(3, amp * .03);
      crest[x] = Math.min(baseY, best + detail); owner[x] = bk; }
    const snowLine = v === 'peaks' || v === 'spires' || v === 'ridge' ? (p.state === 'snowy' ? .42 : p.state === 'bare' ? 0 : .22) : 0;
    c.rect(0, Math.min(...crest) - 1, W, Math.min(H, baseY + 1), ramp, id, (x, y) => {
      const top = crest[x]; if (y < top) return null;
      let k = owner[x], best = -1e9; for (let j = 0; j < cones.length; j++) { const cy = coneY(cones[j], x); if (cy <= y + 1) { const sc = v === 'hills' || v === 'mesa' ? -cy - Math.abs(x - cones[j].x) * .02 : cones[j].top + (cy <= y - 1 ? 0 : -1e3); if (sc > best) { best = sc; k = j; } } }  // lower peaks stand in front, so face seams follow the slopes
      const cn = cones[k], dx = x - cn.x - (y - cn.top) * (hash2(cn.k, 9, seed) - .5) * .7, side = Math.sign(dx) || 1, depth = (y - cn.top) / Math.max(4, cn.hgt);
      const theta = Math.atan2(Math.max(.5, y - cn.top), Math.abs(dx) + .5), gul = ridged(theta * (v === 'hills' ? 3 : 9) + cn.k * 3.1, depth * 2, seed + 3, 3);
      let face = side * lx < 0 ? .78 : .3;                                            // face toward the light or away
      if (v === 'hills') face = lerp(.62, .3, clamp(.5 + side * lx * -.5 * clamp(Math.abs(dx) / (cn.hgt * 1.5)) + (y - top) / amp * .5));
      if (v === 'mesa') { const strata = Math.floor((y - cn.top) / Math.max(2, amp * .09)) % 2 ? -.06 : .04; face = (y - top < 2 ? .85 : .55) + strata + (side * lx < 0 ? .08 : -.12); }
      let val = face + (gul > .82 ? -.14 : gul < .3 ? .05 : 0) - clamp(depth - .2) * .22 + (fbm(x / 4, y / 4, seed + 7, 2) - .5) * .1;
      if (y - top < 1.5 && side * lx < 0) val += .12;                                     // rim light on the crest
      if (snowLine && depth < snowLine * (.45 + gul * .9) && (gul > .45 || depth < snowLine * .5)) val = side * lx < 0 ? .97 : .7;
      if (v === 'volcano' && Math.abs(dx) < cn.hgt * .12 && y - top < 3) return [c.r('glow'), .9];
      if (v === 'volcano' && gul > .9 && depth > .15 && hash2(k, Math.floor(theta * 9), seed) > .6) return [c.r('glow'), .7];
      return env.haze(clamp(val), z);
    });
    if (v === 'volcano') { const cn = cones[0], sid = c.owner(z - 1, 0, TECH.dither); for (let i = 0; i < 9; i++) { const t = i / 8; c.ellipse(cn.x + Math.sin(t * 3 + seed) * amp * .15 * t, cn.top - amp * (.08 + t * .55), amp * (.06 + t * .14), amp * (.04 + t * .08), c.r('cloud'), sid, (u, vv) => clamp(.25 + (u * -lx) * .15 - vv * .12 + t * .1)); } }
  } });
// Dunes: a long gentle windward rise and a short steep slip face, with a crisp crest line and wind ripples.
def('dunes', { variants: ['rolling', 'crescent', 'rippled'], material: 'ground', role: 'support',
  draw(env, p) {
    const { c, cam } = env, rows = clamp(p.count ?? 4, 2, 7), seed = p.seed || 9, lx = Math.sign(env.lightX - W / 2) || 1, ramp = c.r(p.material);
    const zFar = clamp(p.distance ?? 400, 20, 5000);
    for (let i = 0; i < rows; i++) {
      const t = i / (rows - 1), z = lerp(zFar, Math.max(6, zFar * .04), Math.pow(t, .8)), base = Math.min(H + 30, cam.sy(0, z)), amp = clamp((p.size ?? 5) * cam.scale(z), 2, 34) * (.7 + hash2(i, 1, seed) * .6);
      const period = W * (.5 + .3 * hash2(i, 3, seed)) * (p.variant === 'crescent' ? .7 : 1), off = hash2(i, 2, seed) * period, id = c.owner(z, depthOutline(z) ? 1 : 0, depthTech(z));
      const phase = x => { const q = (x + off + fbm(x / 70, i, seed, 2) * period * .35) / period; return q - Math.floor(q); };
      const prof = f => { const g = lx > 0 ? f : 1 - f; return g < .66 ? smooth(clamp(g / .66)) : 1 - smooth(clamp((g - .66) / .34)); };
      const crest = x => base - amp * (.25 + .75 * prof(phase(x)) * (p.variant === 'rolling' ? .8 : 1));
      c.rect(0, base - amp - 1, W, H, ramp, id, (x, y) => {
        const top = crest(x); if (y < top) return null; const below = y - top, xs = x - below * .45 * lx, sd = (crest(xs + 1.5) - crest(xs - 1.5)) / 3, f = phase(xs), g = lx > 0 ? f : 1 - f, lee = sd * lx < -.05;
        const k = Math.exp(-below / Math.max(2, amp * .8)), facing = clamp(sd * lx * 1.4, -1, 1);
        const ripAll = Math.sin(x * .3 + y * (1.6 + t) + fbm(x / 30, y / 6, seed + i, 2) * 7) > .62 ? (lee ? .04 : -.06) : 0, grain = (hash2(x, y, seed + i) > .93 ? .06 : 0) - (hash2(x + 7, y, seed) > .96 ? .06 : 0);
        const swell = (fbm(x / 45, y / 12, seed + i * 3, 3) - .5) * .2;
        let v = lerp(.42, .72, t) + facing * .38 * k + (1 - k) * (facing < 0 ? -.04 : .02) - clamp(below / (amp * 3)) * .1 + ripAll + swell + grain;
        if (lee && k > .5) v = Math.min(v, lerp(.22, .36, t) + (1 - k) * .3 + ripAll * .5);
        if (!lee && below < 1.2) v += .12;                                                    // bright crest edge
        return env.haze(clamp(v), z);
      });
    }
  } });
const GROUNDS = ['sand', 'grass', 'rock', 'snow', 'ash', 'mud', 'dirt', 'moss', 'salt_flat', 'lava_field', 'seabed', 'metal_deck', 'scorched', 'cracked'];
def('ground', { variants: GROUNDS, material: 'ground', role: 'support',
  draw(env, p) {
    const { c, cam } = env, o = bandOwners(c), seed = p.seed || 4, v = p.variant, ramp = c.r(v === 'grass' || v === 'moss' ? 'foliage' : v === 'snow' || v === 'salt_flat' ? 'cloud' : v === 'metal_deck' ? 'metal' : v === 'rock' ? 'stone' : p.material);
    const glow = c.r('glow'), zMax = clamp(p.distance ?? 4000, 5, 1e5), relief = hasRelief(env.plan);
    c.rect(0, relief ? 0 : cam.hy + 1, W, H, ramp, 0, (x, y) => {
      const g = env.hit(x + .5, y + .5); if (!g || g.z > zMax) return null;
      const cur = c.read(x, y); if (cur && cur.id && c.depth[y * W + x] < g.z - .5) return null;
      const px = 1 / cam.scale(g.z); let val = .5 + (fbm(g.x / 6, g.z / 6, seed, 3) - .5) * .3 - clamp(1 - g.z / 25) * .08;
      if (g.n && relief) val = lambert(env, g.n, .12, .96) + (fbm(g.x / 6, g.z / 6, seed, 3) - .5) * .18;
      const tt = env.plan.terrain && env.plan.terrain.type;
      if (g.z < 16 && v === 'dirt' && tt !== 'rolling' && tt !== 'hilly') {
        const furrow = Math.sin(g.x * 2.4 + (g.y || 0) * .4 + fbm(g.x / 8, g.z / 8, seed, 2));
        if (furrow > .45) val -= .08; else if (furrow < -.55) val += .04;
      }
      if ((v === 'sand' || v === 'dirt' || v === 'ash') && g.z < 240) {
        const near = clamp(1 - g.z / 240);
        val = val * (1 - .22 * near) - near * .06 + (fbm(g.x / 5, g.z / 5, seed, 2) - .5) * .14 * near;
      }
      if (v === 'grass' || v === 'moss') { const patch = fbm(g.x / 9, g.z / 9, seed, 4), tuft = hash2(Math.floor(g.x / .3), Math.floor(g.z / .3), seed); val = .42 + (patch - .5) * .38 + (fbm(g.x / 2.2, g.z / 2.2, seed + 2, 3) - .5) * .16; if (tuft > .82 && px < .18) val += .14; else if (tuft < .1) val -= .18; if (v === 'grass' && tuft > .93 && px < .1) return [c.r(tuft > .97 ? 'accent' : 'accent2'), env.haze(.7, g.z), pickOwner(o, g.z)]; }
      else if (v === 'rock') { const cr = Math.abs(fbm(g.x / 2, g.z / 2, seed + 1, 3) - .5) < .02 + px * .5; if (cr) val -= .22; }
      else if (v === 'sand' || v === 'seabed') { if (Math.sin(g.z * 3 + fbm(g.x / 3, g.z / 3, seed, 2) * 8) > .7 && px < .2) val -= .08; }
      else if (v === 'ash' || v === 'scorched') { const cr = Math.abs(fbm(g.x / 2.4, g.z / 2.4, seed + 2, 3) - .5) < .025 + px * .4; val = (v === 'scorched' ? .28 : .4) + (val - .5) * .5; if (cr) val -= .22; if (v === 'scorched' && hash2(Math.floor(g.x / .4), Math.floor(g.z / .4), seed) > .88) return [c.r('glow'), env.haze(.2, g.z), pickOwner(o, g.z)]; }
      else if (v === 'cracked') { const cr = Math.abs(fbm(g.x / 1.8, g.z / 1.8, seed + 1, 3) - .5) < .02 + px * .5; if (cr) val -= .28; }
      else if (v === 'lava_field') { const crack = Math.abs(fbm(g.x / 3, g.z / 3, seed, 3) - .5) < .03 + px * .4; if (crack) return [glow, .8, pickOwner(o, g.z)]; val -= .25; }
      else if (v === 'metal_deck') { const fu = (g.x / 2) % 1, fw = (g.z / 2) % 1; if (Math.abs(fu) < px * 1.2 || Math.abs(fw) < px * 1.2) val -= .2; }
      else if (v === 'snow') val = .78 + (val - .5) * .4;
      return [ramp, env.haze(val, g.z), pickOwner(o, g.z)];
    });
  } });
const FLOORS = ['flagstone', 'marble_tile', 'checker', 'mosaic', 'planks', 'cobble', 'grate', 'carpet', 'packed_earth', 'sand', 'ice', 'bone_dust', 'ash', 'leaf_litter', 'mud', 'metal_deck', 'water', 'gravel'];
def('floor', { variants: FLOORS, material: 'stone', role: 'support',
  draw(env, p) {
    const { c, cam } = env, o = bandOwners(c), seed = p.seed || 13, v = p.variant, tile = clamp(p.size ?? (v === 'planks' ? .3 : v === 'cobble' ? .45 : 1.2), .15, 6), zMax = clamp(p.distance ?? 60, 2, 2000);
    const ramp = c.r(v === 'planks' ? 'wood' : v === 'carpet' ? 'cloth' : v === 'metal_deck' || v === 'grate' ? 'metal' : v === 'water' ? 'water' : p.material), acc = c.r('accent');
    const yaw = cam.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const pools = (env.lights && env.lights.length ? env.lights : [env.light]).filter(L => L && L.kind !== 'overcast' && (L.intensity ?? 1) > .2);
    if (cam.iso && env.room) { const R = env.room, x0 = R.cx - R.w / 2, z0 = 20 - R.d / 2, dep = 1.6, gr = c.r('ground'), bid = c.owner(3e4, 1, TECH.near), ss = seed;   // the room sits on a cut block of earth, like a diorama
      const strata = (u, vv, side) => { const yy = (1 - vv) * dep, n = fbm(u * 6, yy * 3, ss + side, 2); if (yy < .14) return [ramp, clamp(.62 - yy * 2)]; let val = (side ? .34 : .22) + (Math.floor(yy * 3 + n * .8) % 2 ? .06 : -.04) - yy * .06;
        if (hash2(Math.floor(u * 40), Math.floor(yy * 12), ss + side) > .9) val += .2; return [gr, clamp(val)]; };
      face(c, cam, [x0, -dep, z0 + R.d], [R.w, 0, 0], [0, dep, 0], gr, bid, (u, vv) => strata(u, vv, 0)); face(c, cam, [x0 + R.w, -dep, z0], [0, 0, R.d], [0, dep, 0], gr, bid, (u, vv) => strata(u, vv, 1)); }
    c.rect(0, cam.hy + 1, W, H, ramp, 0, (x, y) => {
      const g = cam.ground(x + .5, y + .5); if (!g || g.z > zMax) return null;
      if (cam.iso && env.room && (Math.abs(g.x - env.room.cx) > env.room.w / 2 || Math.abs(g.z - 20) > env.room.d / 2)) return null;
      const gx = g.x * cs + g.z * sn, gz = -g.x * sn + g.z * cs, px = 1 / cam.scale(g.z) / tile;
      let u = gx / tile, w = gz / tile;
      if (v === 'planks') { w = gz / (tile * 6) + (Math.floor(u) % 3) * .33; }
      const iu = Math.floor(u), iw = Math.floor(w), fu = u - iu, fw = w - iw, n = hash2(iu, iw, seed);
      const loose = v === 'carpet' || v === 'sand' || v === 'packed_earth' || v === 'ash' || v === 'mud' || v === 'water' || v === 'gravel' || v === 'bone_dust' || v === 'leaf_litter';
      const joint = loose ? false : fu < px * 1.3 || fw < px * 1.3;
      let val = .34 + (n - .5) * (v === 'marble_tile' ? .06 : .14);
      if (v === 'packed_earth' || v === 'sand' || v === 'ash' || v === 'mud' || v === 'gravel' || v === 'bone_dust' || v === 'leaf_litter') {
        const dirt = fbm(gx * .55, gz * .55, seed, 4), grit = vnoise(gx * 3.2, gz * 3.2, seed + 3);
        val = (v === 'ash' || v === 'bone_dust' ? .42 : .3) + (dirt - .5) * .28 + (grit - .5) * .12;
        if (v === 'gravel' && grit > .72) return [c.r('stone'), env.haze(.25 + grit * .4, g.z), pickOwner(o, g.z)];
        if (v === 'leaf_litter' && hash2(Math.floor(gx / .2), Math.floor(gz / .2), seed) > .88) return [c.r(grit > .5 ? 'foliage' : 'wood'), env.haze(.35 + grit * .3, g.z), pickOwner(o, g.z)];
      }
      if (v === 'checker') val = (iu + iw) % 2 ? .22 : .62;
      if (v === 'mosaic') { const ring = Math.max(Math.abs(gx), Math.abs(gz - 12)) / tile; if (Math.floor(ring) % 3 === 0) return [acc, env.haze(.45 + n * .2, g.z), pickOwner(o, g.z)]; }
      if (v === 'grate' && ((u * 4) % 1 < .35 || (w * 4) % 1 < .35)) val = .05;
      if (v === 'cobble') { const d = Math.hypot(fu - .5, fw - .5); val = d > .42 ? .1 : .4 + (.42 - d) * .5; }
      if (v === 'carpet') val = .3 + (Math.abs(fu - .5) > .42 || Math.abs(((gz / tile) % 4) / 4 - .5) > .46 ? .25 : 0);
      if (v === 'water') { const r = Math.sin(g.z * 2 + Math.sin(g.x) * 1.5); val = .3 + (r > .85 ? .3 : 0); }
      if (v === 'marble_tile') val += Math.abs(fbm(gx * .8, gz * .8, seed, 4) - .5) < .02 ? -.12 : 0;
      if (p.state === 'cracked' || p.state === 'ruined') { if (Math.abs(fbm(gx * .6, gz * .6, seed + 2, 3) - .5) < .01 + px * .5 && n > .3) val -= .2; if (p.state === 'ruined' && n > .9) val -= .15; }
      if (joint) val *= .45; else if (!loose && (fu < px * 2.5 || fw < px * 2.5)) val += .07;
      for (const L of pools) { const poolX = cam.worldX(L.x, 20); const pool = clamp(1 - Math.hypot((g.x - poolX) / 3.5, (g.z - (L.back || env.back ? zMax * .7 : 8)) / (L.back || env.back ? zMax * .6 : 6))) * (L.intensity ?? 1); val += pool * .45; }
      return [ramp, env.haze(clamp(val), g.z), pickOwner(o, g.z)];
    });
  } });
// Water surfaces mirror whatever was painted above their far edge, broken by ripples and light glints.
function waterRegion(env, p, inside, mirrorY, seed) {
  const { c, cam } = env, water = c.r(p.material || 'water'), o = bandOwners(c), glintX = env.lightX;
  const snap = { ramp: c.ramp.slice(), val: c.val.slice() };
  const y0 = hasRelief(env.plan) ? 0 : cam.hy;
  c.rect(0, y0, W, H, water, 0, (x, y) => {
    const g = env.hit(x + .5, y + .5), zz = g ? g.z : 1e5; if (!inside(x, y, g)) return null;
    const cur = c.read(x, y); if (cur && cur.id && c.depth[y * W + x] < zz - .5) return null;
    const ripple = Math.sin(y * 1.7 + Math.sin(x * .15 + y * .3) * 1.4 + seed) * (1.2 + (y - cam.hy) * .03);
    const my = Math.round(2 * mirrorY(x) - y - 1), mx = Math.round(x + ripple);
    let r = water, v = .3;
    if (my >= 0 && my < H && mx >= 0 && mx < W) { const k = my * W + mx; if (snap.ramp[k] !== water) { r = snap.ramp[k]; v = snap.val[k] * .72; } else v = snap.val[k] * .85; }
    const line = Math.sin(y * 2.3 + x * .02 + seed) > .82, gw = (1.5 + (y - cam.hy) * .16) * (.3 + vnoise(y * .45, 2, seed) * 1.1), glint = env.light.kind !== 'overcast' && Math.abs(x - glintX + Math.sin(y * .9) * 2) < gw && (y + (seed | 0)) % 3 === 0 && hash2(x >> 1, y, seed) > .35;
    if (glint) return [c.r('glow'), .9, pickOwner(o, zz)];
    if (line) return [water, .62 + hash2(x, y, 1) * .2, pickOwner(o, zz)];
    if ((x + y) % 2 === 0 && r !== water) return [water, clamp(v * .9 + .1), pickOwner(o, zz)]; // checker blend into the water ramp
    return [r, clamp(v), pickOwner(o, zz)];
  });
}
def('sea', { variants: ['calm', 'waves', 'stormy', 'frozen'], material: 'water', role: 'support',
  draw(env, p) { const { c, cam } = env, seed = p.seed || 2;
    const near = clamp(p.distance ?? 0, 0, 1e5); waterRegion(env, p, (x, y, g) => !!g && g.z >= near, () => cam.hy, seed);
    if (p.variant === 'waves' || p.variant === 'stormy') { const id = c.owner(40, 0, TECH.tile), water = c.r('water');
      c.rect(0, cam.hy + 1, W, H, water, id, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g) return null; const crest = Math.sin(g.z * 1.1 + fbm(g.x / 8, g.z / 8, seed, 2) * 6 + g.x * .05); return crest > (p.variant === 'stormy' ? .8 : .9) && vnoise(g.x / 3, g.z / 1.5, seed) > (p.variant === 'stormy' ? .4 : .55) ? [c.r('cloud'), .7 + (crest - .9) * 2] : null; }); } } });
def('lake', { variants: ['pool', 'lake', 'pond', 'lava_pool', 'oasis'], material: 'water', role: 'detail',
  draw(env, p) { const { c, cam } = env, z = clamp(p.distance ?? 12, 2, 3000), wx = cam.worldX(p.x ?? .5, z), hw = clamp(p.width ?? 8, .5, 3000) / 2, hd = hw * .6, seed = p.seed || 7;
    if (p.variant === 'lava_pool') { const id = c.owner(z, 1, depthTech(z)); c.rect(0, cam.hy, W, H, c.r('glow'), id, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g) return null; const d = Math.hypot((g.x - wx) / hw, (g.z - z) / hd) + (fbm(g.x, g.z, seed, 2) - .5) * .3; return d < 1 ? .5 + fbm(g.x * 2, g.z * 2, seed, 3) * .5 : null; }); return; }
    const farY = cam.sy(0, z + hd);
    waterRegion(env, p, (x, y, g) => g && Math.hypot((g.x - wx) / hw, (g.z - z) / hd) + (fbm(g.x / 2, g.z / 2, seed, 2) - .5) * .25 < 1, () => farY, seed);
    const id = c.owner(z - hd, 1, depthTech(z)); c.rect(0, cam.hy, W, H, c.r('stone'), id, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g) return null; const d = Math.hypot((g.x - wx) / hw, (g.z - z) / hd) + (fbm(g.x / 2, g.z / 2, seed, 2) - .5) * .25; return d >= 1 && d < 1.06 ? .55 : null; }); } });
def('river', { variants: ['river', 'stream', 'canal', 'lava_river'], material: 'water', role: 'detail',
  draw(env, p) { const { c, cam } = env, seed = p.seed || 3, hw = clamp(p.width ?? 6, .4, 400) / 2, far = clamp(p.distance ?? 400, 10, 5e4), x0 = cam.worldX(p.x ?? .5, 6);
    const center = z => x0 * (1 - z / far) + Math.sin(z / 18 + seed) * hw * 2.2 * (p.variant === 'canal' ? 0 : 1);
    waterRegion(env, p, (x, y, g) => g && g.z < far && Math.abs(g.x - center(g.z)) < hw * (p.variant === 'canal' ? 1 : .85 + .3 * vnoise(g.z / 7, 1, seed)), x => cam.hy, seed); } });
def('waterfall', { variants: ['single', 'cascade', 'curtain'], material: 'water', role: 'subject',
  draw(env, p) { const { c, cam } = env, z = clamp(p.distance ?? 40, 3, 5000), s = cam.scale(z), cx = (p.x ?? .5) * W, w = clamp(p.width ?? 6, .5, 400) * s * (p.variant === 'curtain' ? 2.5 : 1), hgt = clamp(p.size ?? 25, 1, 1500) * s, yb = cam.sy(0, z), yt = yb - hgt, seed = p.seed || 4;
    const id = c.owner(z, depthOutline(z) ? 1 : 0, depthTech(z)), wid = c.owner(z - .01, 0, TECH.dither), water = c.r(p.material), foam = c.r('cloud'), stone = c.r('stone'), side = Math.sign(env.lightX - cx) || 1;
    const lip = x => yt + (fbm(x * .05, 1, seed, 2) - .5) * hgt * .12;
    const cw = w * 1.3 + hgt * .5;
    c.rect(cx - cw * 1.6, yt - hgt * .15, cx + cw * 1.6, yb + 1, stone, id, (x, y) => { const t = clamp((y - yt) / hgt), half = cw * (.55 + .9 * t ** .8) * (1 + (fbm(y * .08, 3, seed, 3) - .5) * .5), dx = x - cx;
      const top = lip(x) - hgt * .06 * (1 - Math.abs(dx) / (cw * 1.6)) + Math.max(0, Math.abs(dx) - cw * .5) * .5; if (y < top || Math.abs(dx) > half) return null;
      const rock = TEXTURES.rough_hewn(x * .12, y * .12, seed); let v = .32 + rock + (Math.abs(dx) / half) * (dx * side > 0 ? .25 : -.12) + (Math.abs(((y - yt) / Math.max(3, hgt * .14)) % 1) < .1 ? .14 : 0);
      if (y - top < 1.5) v += .25; if (vnoise(x * .2, y * .2, seed + 2) > .74) return [c.r('foliage'), .35 + (dx * side > 0 ? .15 : 0)]; return env.haze(clamp(v), z); });
    const steps = p.variant === 'cascade' ? 3 : 1;
    c.rect(cx - w / 2 - 2, yt - 1, cx + w / 2 + 2, yb, water, wid, (x, y) => { const t = (y - yt) / hgt, half = w / 2 * (1 + t * .18), dx = x - cx + Math.sin(t * 5 + seed) * w * .04; if (Math.abs(dx) > half || y < lip(x)) return null;
      const st = (t * steps) % 1; if (steps > 1 && st < .08) return [foam, .95];
      const streak = vnoise(dx * .7, y * .06 - st * 4, seed), sh = Math.abs(dx) / half; return clamp(.4 + streak * .5 - sh * .2 * (dx * side < 0 ? 1 : .3) + (y - lip(x) < 2 ? .3 : 0)); });
    c.rect(cx - w * 1.4, yb - hgt * .16, cx + w * 1.4, yb + 2, foam, wid, (x, y) => { const d = Math.hypot((x - cx) / (w * 1.4), (y - yb) / (hgt * .16)); return d < 1 && vnoise(x * .35, y * .35, seed) + (1 - d) * .4 > .55 ? clamp(.6 + (1 - d) * .4) : null; });
    glowHalo(env, cx, yb - hgt * .1, w * 1.6, z, .22, false); } });
// Boulders: a lumpy outline cut into chunky planes; each plane is lit by its own normal, with a contact shadow.
// Silhouettes vary by seed: rounded, angular (straight facets), slab (wide and low), tall (upright), stacked (one on another).
const BOULDER_SHAPES = ['round', 'angular', 'slab', 'angular', 'tall', 'stacked', 'round', 'slab', 'angular'];
function boulder(env, cx, cy, R, ramp, id, seed, moss, shape) {
  shape = shape || BOULDER_SHAPES[(hash2(seed, 7, 3) * BOULDER_SHAPES.length) | 0];
  if (shape === 'stacked' && R > 2.5) { boulder(env, cx, cy, R, ramp, id, seed + 1, moss, 'slab'); boulder(env, cx + (hash2(seed, 2, 9) - .5) * R * .6, cy - R * .62, R * .6, ramp, id, seed + 2, moss, 'angular'); return; }
  if (shape === 'stacked') shape = 'angular';
  const sx = shape === 'slab' ? 1.45 : shape === 'tall' ? .72 : 1, sy = shape === 'slab' ? .55 : shape === 'tall' ? 1.6 : 1;
  R *= sx; const { c } = env, rot = hash2(seed, 1, 2) * 6.28, ry = R / sx * sy * .78, ccy = cy - ry * .82;
  let sectors = 6 + (seed % 3), rad = a => 1 + (vnoise(Math.cos(a) * 1.5 + 3, Math.sin(a) * 1.5 + 3, seed) - .5) * .5;
  if (shape !== 'round') { const nv = 5 + (seed % 3), pts = []; for (let i = 0; i < nv; i++) { const a = (i + (hash2(seed, i, 4) - .5) * .5) / nv * Math.PI * 2, rr = .72 + hash2(seed, i, 5) * .3; pts.push([Math.cos(a) * rr, Math.sin(a) * rr]); }
    sectors = nv; rad = a => { const dx = Math.cos(a), dy = Math.sin(a); let best = 1; for (let i = 0; i < nv; i++) { const P = pts[i], Q = pts[(i + 1) % nv], ex = Q[0] - P[0], ey = Q[1] - P[1], den = dx * ey - dy * ex; if (Math.abs(den) < 1e-9) continue;
      const t = (P[0] * ey - P[1] * ex) / den, u = (P[0] * dy - P[1] * dx) / den; if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) best = t; } return best; }; }
  c.ellipse(cx + R * .15, cy, R * 1.25, Math.max(1, R * .18), ramp, id, (u) => .06);
  c.rect(cx - R * 1.4, ccy - ry * 1.4, cx + R * 1.4, cy + 1, ramp, id, (x, y) => {
    const u = (x + .5 - cx) / R, v = (y + .5 - ccy) / ry, a = Math.atan2(v, u), d = Math.hypot(u, v) / rad(a);
    if (d > 1 || y > cy) return null;
    const sec = Math.floor(((a + rot + Math.PI * 4) % (Math.PI * 2)) / (Math.PI * 2) * sectors), ac = (sec + .5) / sectors * Math.PI * 2 - rot, ring = d > .58 ? 1 : 0;
    const tilt = ring ? .85 : .35, n = norm3([Math.cos(ac) * tilt, -Math.sin(ac) * tilt + (ring ? 0 : .55), -(1 - tilt * .6)]);
    let val = lambert(env, n, .1, .92) + (hash2(sec, ring, seed) - .5) * .1;
    const edge = Math.abs(d - .58) < .05 || Math.abs((((a + rot + Math.PI * 4) % (Math.PI * 2)) / (Math.PI * 2) * sectors) % 1 - .5) > .46; if (edge) val -= .1;
    if (Math.abs(fbm(x * .35, y * .35, seed, 2) - .5) < .025) val -= .15;                // cracks
    if (moss && n[1] > .3 && vnoise(x * .4, y * .4, seed) > .35) return [c.r('foliage'), clamp(val * .9)];
    return env.haze(clamp(val), c.owners[id]?.depth ?? 10);
  });
}
def('rocks', { variants: ['boulders', 'scree', 'standing_stones', 'mossy', 'crystal_rocks', 'stalagmites'], material: 'stone', role: 'detail',
  draw(env, p) { const { c, cam } = env, r = rng(p.seed || 21), n = clamp(p.count ?? 5, 1, 30), z0 = clamp(p.distance ?? 10, 1.5, 2000), wx = cam.worldX(p.x ?? .5, z0), spread = clamp(p.width ?? 4, .2, 300);
    const items = []; for (let i = 0; i < n; i++) items.push({ x: wx + (r() - .5) * spread, z: Math.max(1.2, z0 + (r() - .5) * spread * .5), s: clamp(p.size ?? .8, .05, 40) * (.35 + r() ** 2 * 1.5), k: (r() * 1e6) | 0 });
    items.sort((a, b) => b.z - a.z);
    for (const it of items) { const [sx, sy] = cam.project(it.x, 0, it.z), R = Math.max(1.2, it.s * cam.scale(it.z) * .5), id = c.owner(it.z, depthOutline(it.z), depthTech(it.z)), ramp = c.r(p.material);
      if (p.variant === 'standing_stones') { const w = R * .6, hgt = R * 2.6; c.poly([[sx - w, sy], [sx - w * .8, sy - hgt], [sx + w * .7, sy - hgt * 1.05], [sx + w, sy]], ramp, id, (x, y) => env.haze(lambert(env, [((x - sx) / w) * .8, .2, -.6], .15, .85) + (vnoise(x * .4, y * .2, it.k) - .5) * .15, it.z)); continue; }
      if (p.variant === 'stalagmites') { const w = R * .55, hgt = R * (2 + hash2(it.k, 1, 2) * 2.5), lean = (hash2(it.k, 2, 3) - .5) * w * .8, sd = Math.sign(env.lightX - sx) || 1;
        c.poly([[sx - w, sy], [sx - w * .45 + lean * .5, sy - hgt * .55], [sx + lean, sy - hgt], [sx + w * .5 + lean * .5, sy - hgt * .5], [sx + w, sy]], ramp, id, (x, y) => { const t = (sy - y) / hgt, u = (x - sx - lean * t) / Math.max(1, w * (1 - t * .9));
          return env.haze(clamp(lambert(env, [clamp(u) * .9, .15, -.5], .08, .8) + (Math.floor((sy - y) / 2.5) % 2 ? .04 : -.03) + (u * sd > .55 ? .12 : 0)), it.z); }); continue; }
      if (p.variant === 'crystal_rocks') { crystalCluster(env, sx, sy, R * 1.6, c.r('glow'), id, it.k); continue; }
      boulder(env, sx, sy, R, ramp, id, it.k, p.variant === 'mossy'); } } });
def('rubble', { variants: ['stone', 'brick', 'scrap', 'wood', 'heap'], material: 'stone', role: 'detail',
  draw(env, p) { const { c, cam } = env, r = rng(p.seed || 31), n = clamp(p.count ?? 6, 1, 16), z0 = clamp(p.distance ?? 6, 1.2, 1000), wx = cam.worldX(p.x ?? .5, z0), spread = clamp(p.width ?? 3, .2, 100), ramp = c.r(p.variant === 'wood' ? 'wood' : p.variant === 'scrap' ? 'metal' : p.material);
    if (p.variant === 'heap') { const [sx, sy] = cam.project(wx, 0, z0), R = clamp(p.size ?? 1.2, .2, 20) * cam.scale(z0) * 1.4, Hh = R * .55, id = c.owner(z0, depthOutline(z0), depthTech(z0)), side = Math.sign(env.lightX - sx) || 1, seed = p.seed || 31;
      c.rect(sx - R - 1, sy - Hh - 2, sx + R + 1, sy + 1, ramp, id, (x, y) => { const u = (x + .5 - sx) / R; if (Math.abs(u) > 1) return null; const top = sy - Hh * (1 - u * u) ** .8 * (1 + (vnoise(x * .3, 1, seed) - .5) * .35); if (y < top) return null;
        const t = (y - top) / Math.max(1, sy - top); return env.haze(clamp(.3 + u * side * .3 - t * .12 + (hash2(x >> 1, y >> 1, seed) > .8 ? .14 : hash2(x, y, seed) < .12 ? -.12 : 0)), z0); });
      const rr = rng(seed); for (let i = 0; i < Math.min(16, 4 + R / 2); i++) { const u = (rr() - .5) * 1.7, bx = sx + u * R, by = sy - Hh * Math.max(0, 1 - u * u) * rr() * .9; boulder(env, bx, by, Math.max(1, R * (.06 + rr() * .07)), ramp, id, (seed * 7 + i) | 0, false); }
      return; }
    const items = []; for (let i = 0; i < n; i++) items.push({ x: wx + (r() - .5) * spread, z: Math.max(1, z0 + (r() - .5) * spread * .6), s: clamp(p.size ?? .8, .25, 8) * (.55 + r()), k: (r() * 1e6) | 0, block: r() < .45 });
    items.sort((a, b) => b.z - a.z);
    for (const it of items) { const [sx, sy] = cam.project(it.x, 0, it.z), R = Math.max(BLOCK, it.s * cam.scale(it.z) * .5), id = c.owner(it.z, depthOutline(it.z), depthTech(it.z));
      if (it.block || p.variant === 'brick') { const w = R * 1.3, h = R * .8, sk = (hash2(it.k, 1, 1) - .5) * R * .6; c.poly([[sx - w, sy], [sx - w + sk, sy - h], [sx + w + sk, sy - h], [sx + w, sy]], ramp, id, (x, y) => y < sy - h + Math.max(1, h * .35) ? .72 : (x - sx) * Math.sign(env.lightX - sx) > 0 ? .46 : .3); }
      else boulder(env, sx, sy, R, ramp, id, it.k, false); } } });
def('bones', { variants: ['scattered', 'pile', 'skulls', 'ribcage'], material: 'cloud', role: 'detail',
  draw(env, p) { const { c, cam } = env, r = rng(p.seed || 41), n = clamp(p.count ?? (p.variant === 'ribcage' ? 1 : 5), 1, 12), z0 = clamp(p.distance ?? 5, 1, 300), wx = cam.worldX(p.x ?? .5, z0), spread = clamp(p.width ?? 2, .2, 40), ramp = c.r(p.material);
    for (let i = 0; i < n; i++) { const z = Math.max(1, z0 + (r() - .5) * spread * .5), [sx, sy] = cam.project(wx + (r() - .5) * spread, 0, z), s = Math.max(BLOCK * 1.5, clamp(p.size ?? .8, .3, 8) * cam.scale(z)), id = c.owner(z, depthOutline(z), depthTech(z));
      if (p.variant === 'skulls' || r() < .3) { c.ellipse(sx, sy - s * .3, s * .32, s * .28, ramp, id, (u, v) => (Math.hypot(u + .35, v + .05) < .28 || Math.hypot(u - .35, v + .05) < .28) && v > -.3 ? .05 : .78 - v * .2); c.rect(sx - s * .2, sy - s * .08, sx + s * .2, sy, ramp, id, (x) => (x % 2 ? .6 : .2)); }
      else if (p.variant === 'ribcage') { // a beast's skeleton: arched spine, curved ribs to the sand, horned skull
        const L = s * 1.3, top = sy - s * .62, sp = t => [sx - L / 2 + t * L, top + Math.sin(t * Math.PI) * -s * .1 + t * s * .18], lw = Math.max(1, s * .06);
        for (let k = 0; k < 16; k++) { const a = sp(k / 16), b = sp((k + 1) / 16); c.line(a[0], a[1], b[0], b[1], lw * 1.2, ramp, id, (t, d) => .78 - d * .2 + (k % 2 ? -.05 : .05)); }
        for (let k = 1; k <= 7; k++) { const [rx, ry] = sp(k / 9), len = sy - ry, back = k / 9; let px = rx, py = ry;
          for (let j = 1; j <= 8; j++) { const t = j / 8, nx = rx + Math.sin(t * Math.PI * .9) * s * (.16 - back * .06) - t * s * .05, ny = ry + len * t * (1 - (1 - t) * .15); c.line(px, py, nx, ny, Math.max(1, lw * (1 - t * .4)), ramp, id, (u, d) => .72 - d * .25 - t * .15); px = nx; py = ny; } }
        const [hx, hy] = sp(1); c.ellipse(hx + s * .12, hy + s * .12, s * .16, s * .1, ramp, id, (u, vv) => Math.hypot(u + .2, vv + .1) < .25 ? .05 : .8 - vv * .2);
        c.line(hx + s * .05, hy + s * .05, hx - s * .05, hy - s * .18, Math.max(1, lw), ramp, id, .85); c.line(hx + s * .26, hy + s * .16, hx + s * .38, hy + s * .26, Math.max(1, lw * .7), ramp, id, .7); }
      else { const a = r() * Math.PI, l = s * .5; c.line(sx - Math.cos(a) * l, sy - Math.sin(a) * l * .3, sx + Math.cos(a) * l, sy + Math.sin(a) * l * .3, Math.max(1, s * .08), ramp, id, (t) => t < .1 || t > .9 ? .9 : .7); } } } });
// Ground clutter: hundreds of small things spread over the ground plane, denser and larger toward the viewer,
// each only painted where whatever is already there lies farther away (so they sit on ground, not on buildings).
const SCATTER = { desert: ['pebble', 'pebble', 'ripple', 'ripple', 'scrub', 'stones', 'bone'], meadow: ['tuft', 'tuft', 'tuft', 'flower', 'flower', 'pebble', 'tuft'], wasteland: ['pebble', 'scrap', 'crater', 'crack', 'crack', 'bone', 'stake', 'scrub', 'pebble'],
  shore: ['pebble', 'shell', 'foam', 'ripple', 'stones'], rocky: ['pebble', 'stones', 'crack', 'scrub', 'pebble'], snow: ['pebble', 'stones', 'ripple', 'scrub'], swamp: ['tuft', 'puddle', 'scrub', 'tuft', 'pebble'], cave: ['pebble', 'pebble', 'stones', 'crack', 'pebble', 'crack', 'stones', 'pebble', 'crack', 'pebble', 'pebble', 'puddle'], alien: ['pebble', 'crystal', 'crack', 'stones'] };
def('scatter', { variants: Object.keys(SCATTER), material: 'ground', role: 'detail',
  draw(env, p) { const { c, cam } = env, r = rng((p.seed || 41) * 13 + 7), v = SCATTER[p.variant] ? p.variant : 'desert', kinds = SCATTER[v], zFar = clamp(p.distance ?? 160, 3, 5000), zNear = clamp(p.near ?? 1.2, .5, zFar * .9);
    const yTop = cam.iso ? 0 : cam.sy(0, zFar), yBot = cam.iso ? H : Math.min(H + 6, cam.sy(0, zNear)), n = clamp(p.count ?? 6, 1, 12) * 4, stone = c.r('stone'), fol = c.r('foliage'), side = Math.sign(env.lightX - W / 2) || 1, ruin = p.state === 'ruined';
    const items = [];
    for (let i = 0; i < n; i++) { const sy = lerp(yTop, yBot, r() ** .7), sx = r() * W, g = cam.ground(sx, sy); if (!g || g.z < zNear || g.z > zFar) continue; items.push({ sx, sy, z: g.z, k: kinds[(r() * kinds.length) | 0], a: r(), b: r(), c2: r() }); }
    if (v === 'desert' || v === 'snow' || v === 'shore') { const lane = (r() - .5) * .6; for (let z = zNear + 1; z < Math.min(zFar, 60); z *= 1.12) for (const fs of [-1, 1]) { const wx = cam.worldX(.5 + lane, 30) * .3 + Math.sin(z * .12) * 2.5 + fs * .18, [sx, sy] = cam.project(wx, 0, z); items.push({ sx, sy, z, k: 'print', a: fs, b: 0, c2: 0 }); } }
    if (ruin) for (let i = 0; i < n * .05; i++) { const sy = lerp(yTop, yBot, r() ** .6), sx = r() * W, g = cam.ground(sx, sy); if (g && g.z > zNear && g.z < zFar) items.push({ sx, sy, z: g.z, k: r() < .5 ? 'block' : 'drum', a: r(), b: r(), c2: r() }); }
    items.sort((a, b) => b.z - a.z);
    for (const it of items) { const sc = Math.min(cam.scale(it.z), 26), id = c.owner(it.z, it.z < 14 ? 1 : 0, depthTech(it.z)), under = c.read(it.sx, it.sy), uo = c.owners[under.id];
      if (!uo || (uo.depth ?? 1e9) < it.z || under.ramp === c.r('sky')) continue;
      const gr = under.ramp, hz = val => env.haze(clamp(val), it.z), { sx, sy } = it;
      const blob = (x0, y0, rr, ramp, lo, hi) => c.ellipse(x0, y0 - rr * .55, rr, Math.max(.6, rr * .7), ramp, id, (u, vv) => hz(lerp(hi, lo, clamp(.5 + vv * .6 - u * side * .45))));
      const shadow = (x0, y0, rr) => c.rect(x0 - rr - side, y0 - .5, x0 + rr * 1.6 - side, y0 + Math.max(1, rr * .3), gr, id, (x) => { const cur = c.read(x, y0); return cur.ramp === gr ? hz(Math.max(0, cur.v - .22)) : null; });
      switch (it.k) {
        case 'pebble': { const rr = Math.max(BLOCK, (.22 + it.a * .35) * sc); if (rr < BLOCK) break; shadow(sx, sy, rr); blob(sx, sy, rr, stone, .15, .8); break; }
        case 'stones': { for (let j = 0; j < 3; j++) { const rr = Math.max(BLOCK, (.18 + it.a * .28) * sc * (1 - j * .25)), ox = (j - 1) * rr * 1.3 + it.b * rr; shadow(sx + ox, sy + j * .4, rr); blob(sx + ox, sy + j * .4, rr, stone, .12, .82); } break; }
        case 'block': { const w = Math.max(BLOCK, (.28 + it.a * .4) * sc), h = w * (.45 + it.b * .3), sk = (it.c2 - .5) * w * .4; shadow(sx, sy, w); c.poly([[sx - w, sy], [sx - w + sk, sy - h], [sx + w + sk, sy - h], [sx + w, sy]], stone, id, (x, y) => hz(y < sy - h + Math.max(1, h * .3) ? .78 : (x - sx) * side > 0 ? .52 : .3)); break; }
        case 'drum': { const rw = Math.max(BLOCK, (.28 + it.a * .3) * sc), h = rw * .9; shadow(sx, sy, rw); c.rect(sx - rw, sy - h, sx + rw, sy, stone, id, (x) => hz(.3 + .45 * clamp(.5 + (x - sx) / rw * side * .5) + ((x | 0) % 3 ? 0 : -.08))); c.ellipse(sx, sy - h, rw, Math.max(.7, rw * .3), stone, id, .8); break; }
        case 'ripple': { const len = Math.max(BLOCK * 2, (.8 + it.a * 1.5) * sc), y0 = sy; for (let j = 0; j < 3; j++) { const yy = y0 + j * Math.max(BLOCK, sc * .16); c.line(sx - len, yy, sx + len, yy - len * .08, BLOCK, gr, id, (t) => { const cur = c.read(lerp(sx - len, sx + len, t), yy); return cur.ramp === gr ? hz(cur.v + (t > .5 ? -.1 : .09)) : null; }); } break; }
        case 'scrub': { const h = Math.max(1.5, (.25 + it.a * .4) * sc), ramp = v === 'desert' || v === 'wasteland' ? c.r('wood') : fol; shadow(sx, sy, h * .6);
          for (let j = 0; j < 6; j++) { const ang = (j / 5 - .5) * 2.2 + (it.b - .5) * .4, ex = sx + Math.sin(ang) * h * .9, ey = sy - Math.cos(ang) * h * (.7 + .3 * ((j * 7 + it.c2 * 10) % 3) / 2); c.line(sx, sy, ex, ey, 1, ramp, id, (t) => hz(.12 + t * .25 + (ex - sx) * side > 0 ? .2 : 0)); if (ramp === fol) c.put(ex, ey, fol, hz(.6), id); } break; }
        case 'tuft': { const h = Math.max(1, (.15 + it.a * .25) * sc); for (let j = 0; j < 4; j++) { const ox = (j - 1.5) * Math.max(.6, h * .3); c.line(sx + ox, sy, sx + ox * 1.8 + (it.b - .5) * h * .4, sy - h * (.6 + ((j + it.c2 * 4) % 2) * .4), 1, fol, id, (t) => hz(.25 + t * .5)); } break; }
        case 'flower': { const h = Math.max(1, (.15 + it.a * .2) * sc), ramp = it.b < .35 ? c.r('accent') : it.b < .55 ? c.r('accent2') : it.b < .8 ? c.r('glow') : c.r('cloth'); c.line(sx, sy, sx, sy - h, 1, fol, id, .3); c.put(sx, sy - h - .5, ramp, hz(.8), id); if (h > 2.5) for (const [dx, dy] of [[1, 0], [-1, 0], [0, -1]]) c.put(sx + dx, sy - h - .5 + dy, ramp, hz(.65), id); break; }
        case 'bone': { const l = Math.max(1.5, (.2 + it.a * .3) * sc), an = it.b * Math.PI; c.line(sx - Math.cos(an) * l, sy - Math.sin(an) * l * .3, sx + Math.cos(an) * l, sy + Math.sin(an) * l * .3, Math.max(1, l * .18), c.r('cloud'), id, (t) => hz(t < .15 || t > .85 ? .95 : .78)); break; }
        case 'scrap': { const w = Math.max(1, (.2 + it.a * .5) * sc), h = Math.max(1, w * (.3 + it.b * .5)), m = c.r(it.c2 < .5 ? 'metal' : 'accent'); shadow(sx, sy, w); c.poly([[sx - w, sy], [sx - w * .7, sy - h], [sx + w * (.4 + it.b * .6), sy - h * .6], [sx + w, sy]], m, id, (x, y) => hz((x - sx) * side > 0 ? .55 : .25 + (hash2(x, y, 7) > .8 ? .2 : 0))); break; }
        case 'crater': { const rw = Math.max(2, (.4 + it.a * .6) * sc), rh = Math.max(1, rw * (sc > 0 ? .28 : .3)); c.ellipse(sx, sy, rw, rh, gr, id, (u, vv) => { const d = Math.hypot(u, vv); return hz(d > .78 ? (vv < 0 ? .3 : .62) : .14 + (vv + 1) * .06); }); break; }
        case 'crack': { let x = sx, y = sy; const segs = 4 + ((it.a * 4) | 0), step = Math.max(1.5, .5 * sc); for (let j = 0; j < segs; j++) { const nx = x + (hash2(j, 1, it.b * 999 | 0) - .5) * step * 2, ny = y + (hash2(j, 2, it.b * 999 | 0) - .5) * step * .5; c.line(x, y, nx, ny, 1, gr, id, (t) => { const cur = c.read(lerp(x, nx, t), lerp(y, ny, t)); return cur.ramp === gr ? hz(cur.v * .45) : null; }); x = nx; y = ny; } break; }
        case 'stake': { const h = Math.max(2, (.4 + it.a * .5) * sc), lean = (it.b - .5) * h * .5; c.line(sx, sy, sx + lean, sy - h, Math.max(1, sc * .06), c.r('wood'), id, (t, d) => hz(.2 + d * side * .15 + t * .1)); break; }
        case 'shell': { c.put(sx, sy, c.r('cloud'), hz(.95), id); if (sc > 8) c.put(sx + 1, sy, c.r('accent'), hz(.7), id); break; }
        case 'foam': { const len = Math.max(2, (.6 + it.a) * sc); c.line(sx - len, sy, sx + len, sy, 1, c.r('cloud'), id, (t) => hash2((sx + t * len) | 0, sy | 0, 3) > .35 ? hz(.9) : null); break; }
        case 'puddle': { const rw = Math.max(2, Math.min(14, (.25 + it.a * .35) * sc)); c.ellipse(sx, sy, rw, Math.max(.8, rw * .22), c.r('water'), id, (u, vv) => hz(vv < -.3 ? .75 : .35)); break; }
        case 'crystal': { const h = Math.max(2, (.2 + it.a * .4) * sc); c.poly([[sx - h * .25, sy], [sx, sy - h], [sx + h * .25, sy]], c.r('glow'), id, (x) => hz((x - sx) * side > 0 ? .9 : .55)); break; }
        case 'print': { if (sc < 6) break; const rw = Math.max(.6, .08 * sc), rh = Math.max(.6, .12 * sc * .3); c.ellipse(sx, sy, rw, rh, gr, id, (u, vv) => { const cur = c.read(sx + u * rw, sy + vv * rh); return cur.ramp === gr ? hz(cur.v - (vv < 0 ? .2 : .08)) : null; }); break; }
      } } } });
def('road', { variants: ['dirt', 'cobble', 'paved', 'rail', 'boardwalk', 'sand_track'], material: 'ground', role: 'support',
  draw(env, p) { const { c, cam } = env, o = bandOwners(c), hw = clamp(p.width ?? 4, .5, 60) / 2, far = clamp(p.distance ?? 400, 10, 1e5), x1 = cam.worldX(p.x ?? .5, far), seed = p.seed || 6, v = p.variant;
    const ramp = c.r(v === 'boardwalk' ? 'wood' : v === 'paved' || v === 'rail' ? 'metal' : p.material);
    const relief = hasRelief(env.plan);
    c.rect(0, relief ? 0 : cam.hy + 1, W, H, ramp, 0, (x, y) => { const g = env.hit(x + .5, y + .5); if (!g || g.z > far) return null; const cur = c.read(x, y); if (cur && cur.id && c.depth[y * W + x] < g.z - .5) return null; const t = g.z / far, center = x1 * t + Math.sin(t * 5 + seed) * hw * (v === 'rail' || v === 'paved' ? 0 : 1.5), d = Math.abs(g.x - center) / hw; if (d > 1 + (vnoise(g.z, 1, seed) - .5) * .15) return null;
      const px = 1 / cam.scale(g.z); let val = .42 + (fbm(g.x * 2, g.z * 2, seed, 2) - .5) * .2 - d * .08;
      if (v === 'cobble') { const fu = (g.x / .4) % 1, fw = (g.z / .4 + Math.floor(g.x / .4) * .5) % 1; if (fu < px * 3 || fw < px * 3) val -= .2; }
      if (v === 'paved' && Math.abs(g.x - center) < .1 + px && (g.z % 4) < 2) return [c.r('glow'), .7, pickOwner(o, g.z)];
      if (v === 'rail') { const bed = Math.abs(g.x - center); if (bed < hw + .35) { const grit = vnoise(g.x * 4, g.z * 4, seed); if (bed > .85 && hash2(x, y, seed) > .55) return [c.r('stone'), env.haze(.28 + grit * .35, g.z), pickOwner(o, g.z)]; } if (Math.abs(Math.abs(g.x - center) - .75) < .06 + px) return [ramp, .85, pickOwner(o, g.z)]; if ((g.z % .9) < .25) return [c.r('wood'), .35, pickOwner(o, g.z)]; val = .22 + vnoise(g.x * 3, g.z * 3, seed) * .12; }
      if (v === 'boardwalk' && (g.z % .35) < px * 1.5) val -= .25;
      if (v === 'dirt' || v === 'sand_track') { if (Math.abs(Math.abs(g.x - center) - hw * .45) < .15 + px) val -= .1; }
      return [ramp, env.haze(val, g.z), pickOwner(o, g.z)]; }); } });
// ---------- trees and foliage ----------
function trunk(env, cx, yb, h, w0, w1, lean, ramp, id, seed) { // tapered trunk with root flare and bark streaks
  const { c } = env, side = Math.sign(env.lightX - cx) || 1;
  c.rect(cx - w0 * 1.6 - 2 + Math.min(0, lean), yb - h - 1, cx + w0 * 1.6 + 2 + Math.max(0, lean), yb + 1, ramp, id, (x, y) => {
    const t = (yb - y) / h; if (t < 0 || t > 1) return null; const mid = cx + lean * t * t, half = lerp(w0 * (1 + .6 * Math.max(0, .12 - t) / .12), w1, t) / 2 + .5;
    const u = (x + .5 - mid) / half; if (Math.abs(u) > 1) return null; const streak = vnoise(x * .9, y * .18, seed) > .62 ? -.14 : 0;
    return clamp(.3 + .4 * clamp(u * side) + streak + (u * side > .55 ? .12 : 0));
  });
}
function leafClump(env, c, ramp, id, cx, cy, r, crown, seed, opts = {}) { // broken-edged leaf mass shaded by clump and crown
  const L = [clamp((env.lightX - crown.x) / W * 3, -1, 1), clamp((env.lightY - crown.y) / H * 3, -1, .2)], ll = Math.hypot(...L) || 1;
  c.rect(cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2, ramp, id, (x, y) => {
    const dx = (x + .5 - cx) / r, dy = (y + .5 - cy) / (r * .86), d = Math.hypot(dx, dy);
    const edge = (vnoise(x * .42, y * .42, seed) - .5) * .55 + (vnoise(x * 1.1, y * 1.1, seed + 3) - .5) * .18;
    if (d + edge > 1) return null;
    if (opts.holes && d > .45 && d < .92 && vnoise(x * .3, y * .3, seed + 9) > .8) return null; // sky holes
    const gx = (x - crown.x) / crown.rx, gy = (y - crown.y) / crown.ry;
    const local = (dx * L[0] + dy * L[1]) / ll, global = (gx * L[0] + gy * L[1]) / ll;
    let v = .36 + .3 * local + .26 * global - clamp(gy) * .16 + (opts.back ? -.18 : 0) - clamp(d - .75) * .3 * (local < 0 ? 1 : 0);
    const row = Math.floor(y / 3), lx = (x + (row & 1) * 1.5) / 3, fu = lx - Math.floor(lx) - .5, fv = y / 3 - row - .5, k = fu * L[0] + fv * L[1];
    v += k > .18 ? .1 : k < -.22 ? -.1 : 0;                                              // little leaf clusters lit on one side
    return clamp(v);
  });
}
function crownOf(cx, cy, rx, ry) { return { x: cx, y: cy, rx, ry }; }
function branch(env, c, x0, y0, len, ang, wd, depth, ramp, id, seed, leaves) {
  const x1 = x0 + Math.cos(ang) * len, y1 = y0 - Math.sin(ang) * len, side = Math.sign(env.lightX - x0) || 1;
  c.line(x0, y0, x1, y1, t => Math.max(1, wd * (1 - t * .45)), ramp, id, (t, edge) => clamp(.3 + edge * side * .25));
  if (depth <= 0) { if (leaves) leaves.push([x1, y1]); return; }
  const n = 2 + (hash2(depth, seed, 3) > .6 ? 1 : 0);
  for (let i = 0; i < n; i++) { const spread = (i / (n - 1) - .5) * 1.1 + (hash2(i, depth, seed) - .5) * .5; branch(env, c, x1, y1, len * (.62 + hash2(i, 9, seed + depth) * .2), ang + spread, wd * .62, depth - 1, ramp, id, seed * 3 + i + 1, leaves); }
}
const TREES = ['conifer', 'broadleaf', 'palm', 'dead', 'willow', 'birch', 'giant_mushroom', 'kelp', 'coral', 'cypress', 'baobab', 'cactus', 'olive'];
def('tree', { variants: TREES, material: 'foliage', role: 'detail',
  draw(env, p) {
    const { c, cam } = env, n = clamp(p.count ?? 1, 1, 40), r = rng((p.seed || 5) * 13 + 7), z0 = clamp(p.distance ?? 15, 1.2, 4000), spread = clamp(p.width ?? 10, 0, 2000), wx = cam.worldX(p.x ?? .5, z0);
    const items = []; for (let i = 0; i < n; i++) items.push({ x: wx + (n > 1 ? (r() - .5) * spread : 0), z: Math.max(1.2, z0 + (n > 1 ? (r() - .5) * spread * .5 : 0)), s: clamp(p.size ?? 9, .3, 120) * (n > 1 ? .75 + r() * .5 : 1), k: ((p.seed || 5) * 101 + i * 7) | 0 });
    items.sort((a, b) => b.z - a.z);
    for (const it of items) { const [sx, sy] = cam.project(it.x, 0, it.z); const hpx = it.s * cam.scale(it.z); if (hpx < 2 || sx < -hpx || sx > W + hpx) continue;
      drawTree(env, p.variant, sx, sy, hpx, it.z, it.k, p); }
  } });
function drawTree(env, v, cx, yb, h, z, seed, p) {
  const { c } = env, id = c.owner(z, depthOutline(z), depthTech(z)); let leaf = c.r(p.material === 'stone' ? 'foliage' : p.material === 'foliage' && hash2(seed, 3, 11) > .62 ? 'foliage2' : p.material);
  const bark = c.r('wood'), side = Math.sign(env.lightX - cx) || 1;
  const hz = v2 => env.haze(v2, z);
  if (v === 'conifer' || v === 'cypress') {
    const tiers = clamp(Math.round(h / 7), 3, 8), trunkH = h * .16, top = yb - h, slim = v === 'cypress' ? .16 : .36;
    trunk(env, cx, yb, trunkH + 2, h * .06, h * .045, 0, bark, id, seed);
    for (let i = 0; i < tiers; i++) {
      const t = (i + 1) / tiers, yTop = top + (i / tiers) * (h - trunkH) * .82, yBot = top + t * (h - trunkH) * .98, hw = h * slim * (.3 + .7 * t) * (.9 + hash2(i, 1, seed) * .2);
      const tips = 4 + Math.round(hw / 2.6), th = yBot - yTop, lean = (hash2(i, 5, seed) - .5) * hw * .15;
      const right = [], left = [];                                                         // drooping bough tips, irregular teeth
      for (let k = 0; k <= tips; k++) { const u = k / tips, jitter = (hash2(i, k, seed) - .5) * .5 / tips;
        const yy = (uu) => yBot + th * .08 * uu * uu - th * .05;
        right.push([cx + lean + hw * (u + jitter), yy(u) + (k % 2 ? -th * (.07 + hash2(k, i, seed + 1) * .12) : th * .05 * hash2(k, 2, seed))]);
        left.push([cx + lean - hw * (u + jitter), yy(u) + (k % 2 ? -th * (.07 + hash2(k, i, seed + 2) * .12) : th * .05 * hash2(k, 3, seed))]); }
      const ordered = [[cx, yTop], [cx + lean * .5 + hw * .45, lerp(yTop, yBot, .55) - th * .04], [cx + lean + hw * (1 + .06), yBot + th * .12], ...right.reverse(), ...left, [cx + lean - hw * 1.06, yBot + th * .12], [cx + lean * .5 - hw * .45, lerp(yTop, yBot, .55) - th * .04]];
      c.poly(ordered, leaf, id, (x, y) => { const u = (x + .5 - cx - lean * ((y - yTop) / th)) / hw, tt = (y - yTop) / th;
        const stroke = ((x * side + y * 2) & 3) === 0, tuft = vnoise(x * .5, y * .7, seed + i);
        let val = .3 + .36 * clamp(u * side * .9 + .3) - clamp(1 - tt / .32) * .2 - clamp(1 - Math.abs(u) * 3) * clamp(tt - .3) * .14 + (stroke ? -.07 : 0) + (tuft > .68 ? .1 : tuft < .3 ? -.08 : 0);
        if (u * side > .55 && tt > .25) val += .1;                                          // lit bough tips
        if (p.state === 'snowy' && (tt < .3 || (tt > .55 && tuft > .62 && u * side > -.2)) && hash2(x, y, 3) > .25) return [c.r('cloud'), .88 + (u * side > 0 ? .1 : -.1)];
        return hz(clamp(val)); });
    }
    c.line(cx, top - h * .05, cx, top + h * .08, 1, leaf, id, hz(.5));
    return;
  }
  if (v === 'broadleaf' || v === 'birch' || v === 'baobab' || v === 'willow' || v === 'olive') {
    const olive = v === 'olive'; if (olive) { h *= .75; leaf = c.r('foliage2'); }
    const birch = v === 'birch', baobab = v === 'baobab', forkT = birch ? .55 : baobab ? .6 : .4, tw = h * (baobab ? .2 : birch ? .045 : .08), forkY = yb - h * forkT;
    const crown = crownOf(cx + (hash2(1, 2, seed) - .5) * h * .1, yb - h * (birch ? .74 : baobab ? .84 : v === 'willow' ? .72 : .68), h * (birch ? .26 : baobab ? .36 : v === 'willow' ? .5 : .44), h * (birch ? .3 : baobab ? .14 : v === 'willow' ? .24 : .32));
    const r = rng(seed * 7 + 3), clumps = [];
    // canopy as a few lobes of tight sub-clumps with gaps between them, so branches and sky show through and the edge varies
    const lobes = birch ? 4 : baobab ? 4 : v === 'willow' ? 5 : olive ? 6 : 5 + (seed % 2), base = r() * Math.PI * 2;
    clumps.push({ x: crown.x, y: crown.y + crown.ry * .1, r: h * .1, back: true });
    for (let L = 0; L < lobes; L++) { const a = base + (L / lobes) * Math.PI * 2 + (r() - .5) * .5, dd = .42 + r() * .34, lx = crown.x + Math.cos(a) * dd * crown.rx, ly = crown.y + Math.sin(a) * dd * crown.ry * .85 - crown.ry * .08, lr = h * (birch ? .07 : baobab ? .09 : olive ? .075 : .1) * (.7 + r() * .6), subs = 2 + (r() * 3 | 0);
      for (let k = 0; k < subs; k++) clumps.push({ x: lx + (r() - .5) * lr * 1.3, y: ly + (r() - .5) * lr * .9, r: lr * (.6 + r() * .55), back: k === 0 && r() < .6 }); }
    clumps.sort((a, b) => (a.back === b.back ? a.y - b.y : a.back ? -1 : 1));
    for (const cl of clumps.filter(k => k.back)) leafClump(env, c, leaf, id, cl.x, cl.y, cl.r, crown, seed + 11, { back: true, holes: true });
    const trunkRamp = birch ? c.r('cloud') : bark;
    trunk(env, cx, yb, h * forkT + 2, tw * (baobab ? 1.2 : olive ? 1.7 : 1.3), tw * (baobab ? .85 : .7), (hash2(4, 4, seed) - .5) * h * (olive ? .2 : .06), trunkRamp, id, seed);
    if (birch) c.rect(cx - tw, forkY, cx + tw, yb, trunkRamp, id, (x, y) => hash2(x >> 1, y >> 1, seed) > .86 ? .05 : null);
    const limbs = birch ? 3 : baobab ? 5 : 4, tips = [];
    for (let i = 0; i < limbs; i++) { const ang = Math.PI / 2 + (i / (limbs - 1) - .5) * (baobab ? 2.2 : 1.5) + (hash2(i, 7, seed) - .5) * .3;
      branch(env, c, cx, forkY + 1, h * (baobab ? .16 : .17), ang, tw * .55, birch ? 1 : 2, trunkRamp, id, seed + i * 17, tips); }
    const front = clumps.filter(k => !k.back); for (const [tx, ty] of tips) if (hash2(tx | 0, ty | 0, seed) > .3) front.push({ x: tx, y: ty - h * .03, r: h * (birch ? .07 : .1) * (.8 + hash2(ty | 0, 1, seed) * .4) });
    front.sort((a, b) => a.y - b.y);
    for (const cl of front) leafClump(env, c, leaf, id, cl.x, cl.y, cl.r, crown, seed + 23, { holes: true });
    if (v === 'willow') { const r2 = rng(seed), sid = c.owner(z - .001, depthOutline(z) ? 1 : 0, depthTech(z)), n = Math.round(clamp(h * .75, 10, 44));
      for (let i = 0; i < n; i++) { const u = (i / (n - 1)) * 2 - 1 + (r2() - .5) * .06, x0 = crown.x + u * crown.rx * 1.08, y0 = crown.y - crown.ry * Math.sqrt(Math.max(0, 1 - u * u)) * .1, len = (yb - y0) * (.35 + r2() * .5) * (1 - Math.abs(u) * .35), sw = (r2() - .5) * 3 + u * 4;
        const lit = u * side; let px = x0, py = y0; for (let k = 1; k <= 10; k++) { const t = k / 10, x = x0 + sw * t * t, y = y0 + len * t; c.line(px, py, x, y, h > 30 && i % 3 === 0 ? 2 : 1, leaf, sid, () => hz(clamp(.34 + lit * .28 - t * .12 + (hash2(i, k, seed) > .72 ? .14 : 0)))); px = x; py = y; } } }
    return;
  }
  if (v === 'palm') {
    const lean = (hash2(1, 1, seed) - .5) * h * .5, topX = cx + lean, topY = yb - h;
    for (let i = 0; i <= 40; i++) { const t = i / 40, x = cx + lean * t * t, y = yb - h * t, w = Math.max(1.5, h * .05 * (1 - t * .4)); c.line(x, y, x, y - h / 40 - .5, w * 2, bark, id, (_t, e) => hz(clamp(.3 + e * side * .3 + (i % 3 === 0 ? -.15 : 0)))); }
    for (let f = 0; f < 9; f++) { const a = (f / 9) * Math.PI * 2 + hash2(f, 2, seed) * .4, len = h * (.38 + hash2(f, 3, seed) * .14), dx = Math.cos(a) * len, up = Math.sin(a) > 0 ? .35 : .05;
      let px = topX, py = topY; for (let k = 1; k <= 12; k++) { const t = k / 12, x = topX + dx * t, y = topY - len * up * t + len * .55 * t * t; c.line(px, py, x, y, Math.max(1, h * .012), leaf, id, hz(.45));
        const perp = Math.atan2(y - py, x - px) + Math.PI / 2, ll = h * .1 * (1 - t * .6); for (const sgn of [-1, 1]) c.line(x, y, x + Math.cos(perp) * ll * sgn * .7, y + Math.abs(Math.sin(perp)) * ll * .8 + ll * .25, 1, leaf, id, hz(clamp(.35 + (Math.cos(a) * side > 0 ? .3 : 0) + (sgn > 0 ? .05 : -.05))));
        px = x; py = y; } }
    c.ellipse(topX, topY + 2, h * .04, h * .035, bark, id, .3);
    return;
  }
  if (v === 'dead' || v === 'coral') {
    const ramp = v === 'coral' ? c.r('accent') : bark, tw = h * (v === 'coral' ? .07 : .05);
    trunk(env, cx, yb, h * .45, tw * 1.5, tw, (hash2(2, 2, seed) - .5) * h * .1, ramp, id, seed);
    for (let i = 0; i < 3; i++) branch(env, c, cx + (hash2(2, 2, seed) - .5) * h * .1, yb - h * .44, h * .24, Math.PI / 2 + (i - 1) * .7, tw * .8, 3, ramp, id, seed + i * 5, null);
    return;
  }
  if (v === 'giant_mushroom') {
    const stemW = h * .12, capR = h * .48, capY = yb - h * .78; trunk(env, cx, yb, h * .8, stemW * 1.3, stemW, h * .06, c.r('cloud'), id, seed);
    c.rect(cx - capR - 1, capY - capR * .7, cx + capR + 1, capY + capR * .25, c.r('accent'), id, (x, y) => { const u = (x + .5 - cx) / capR, vv = (y + .5 - capY) / (capR * .62); if (u * u + vv * vv > 1 || vv > .38) return null;
      if (vv > .18) { const ang = Math.atan2(vv, u); return ((ang * 30) | 0) % 2 ? .1 : .22; } const spot = vnoise(x * .3, y * .3, seed) > .72; return spot ? [c.r('cloud'), .9] : hz(clamp(.35 + (u * side) * .3 - vv * .3)); });
    return;
  }
  if (v === 'kelp') { const r2 = rng(seed); for (let s2 = 0; s2 < 3; s2++) { const x0 = cx + (s2 - 1) * h * .06; let px = x0, py = yb; for (let k = 1; k <= 24; k++) { const t = k / 24, x = x0 + Math.sin(t * 6 + s2) * h * .05, y = yb - h * t; c.line(px, py, x, y, Math.max(1.5, h * .025), leaf, id, hz(clamp(.35 + Math.sin(t * 6 + s2) * side * .2))); if (k % 4 === 0) c.ellipse(x + h * .03, y, h * .025, h * .04, leaf, id, hz(.6)); px = x; py = y; } } return; }
  if (v === 'cactus') { const w = h * .12; c.rect(cx - w, yb - h, cx + w, yb, leaf, id, (x, y) => { const u = (x + .5 - cx) / w; if (Math.abs(u) > 1 || (y < yb - h + w && Math.hypot(u, (y - (yb - h + w)) / w) > 1)) return null; return hz(clamp(.35 + u * side * .35 + (Math.abs(((u + 1) * 3) % 1 - .5) < .12 ? -.12 : 0))); });
    for (const [sgn, at, len] of [[-1, .45, .3], [1, .6, .22]]) { const ax = cx + sgn * w * 2.2, ay = yb - h * at; c.rect(Math.min(cx, ax) - w * .5, ay - 1, Math.max(cx, ax) + w * .5, ay + w * .9, leaf, id, hz(.4)); c.rect(ax - w * .7, ay - h * len, ax + w * .7, ay + w * .5, leaf, id, (x) => hz(clamp(.4 + (x - ax) / w * side * .3))); } return; }
}
def('bush', { variants: ['shrub', 'hedge', 'fern', 'flowering', 'thorn'], material: 'foliage', role: 'detail',
  draw(env, p) { const { c, cam } = env, r = rng(p.seed || 3), n = clamp(p.count ?? 3, 1, 30), z0 = clamp(p.distance ?? 6, 1, 500), wx = cam.worldX(p.x ?? .5, z0), spread = clamp(p.width ?? 4, 0, 200);
    for (let i = 0; i < n; i++) { const z = Math.max(1, z0 + (r() - .5) * spread * .4), [sx, sy] = cam.project(wx + (r() - .5) * spread, 0, z), h = clamp(p.size ?? 1.2, .2, 10) * cam.scale(z) * (.7 + r() * .5), id = c.owner(z, depthOutline(z), depthTech(z)), leaf = c.r(p.material);
      if (p.variant === 'fern') { for (let f = 0; f < 7; f++) { const a = Math.PI * (.15 + .7 * f / 6); let px = sx, py = sy; for (let k = 1; k <= 8; k++) { const t = k / 8, x = sx + Math.cos(a) * h * t * 1.2, y = sy - Math.sin(a) * h * t + h * .4 * t * t; c.line(px, py, x, y, 1, leaf, id, .45 + (Math.cos(a) * (env.lightX - sx) > 0 ? .2 : 0)); c.put(x, y + 1, leaf, .6, id); px = x; py = y; } } continue; }
      const crown = crownOf(sx, sy - h * .45, h * .7, h * .5), k = 5 + (r() * 3 | 0);
      for (let j = 0; j < k; j++) { const a = r() * Math.PI, d = r() * .6; leafClump(env, c, leaf, id, sx + Math.cos(a) * d * crown.rx, sy - h * .35 - Math.sin(a) * d * crown.ry, h * (.3 + r() * .15), crown, (p.seed || 3) + j, { holes: false }); }
      if (p.variant === 'flowering') for (let j = 0; j < 8; j++) c.put(sx + (r() - .5) * h * 1.2, sy - r() * h * .8, c.r('accent'), .8, id); } } });
def('grass', { variants: ['tufts', 'tall_grass', 'reeds', 'flowers', 'dry'], material: 'foliage', role: 'detail',
  draw(env, p) { const { c, cam } = env, r = rng(p.seed || 8), z0 = clamp(p.distance ?? 6, 1, 300), z1 = z0 * 3, n = clamp(p.count ?? 6, 1, 10) * 60, leaf = c.r(p.variant === 'dry' ? 'ground' : p.material), wx = cam.worldX(p.x ?? .5, z0), spread = clamp(p.width ?? 30, 1, 500);
    const blades = []; for (let i = 0; i < n; i++) blades.push({ x: wx + (r() - .5) * spread, z: lerp(z0, z1, r() * r()), k: r() }); blades.sort((a, b) => b.z - a.z);
    for (const b of blades) { const [sx, sy] = cam.project(b.x, 0, b.z), h = clamp(p.size ?? .5, .05, 4) * cam.scale(b.z) * (.6 + b.k * .7); if (h < 1.5 || sy > H + 2) continue; const id = c.owner(b.z, 0, depthTech(b.z)), bend = (b.k - .5) * h * .5;
      c.line(sx, sy, sx + bend, sy - h, 1, leaf, id, t => env.haze(clamp(.3 + t * .45 + (bend * (env.lightX - sx) > 0 ? .1 : 0)), b.z));
      if (p.variant === 'flowers' && b.k > .8) c.put(sx + bend, sy - h, c.r('accent'), .8, id); if (p.variant === 'reeds' && b.k > .7) c.line(sx + bend, sy - h, sx + bend, sy - h - 2, 2, c.r('wood'), id, .4); } } });
def('vines', { space: 'frame', variants: ['hanging', 'ivy_wall', 'roots'], material: 'foliage', role: 'framing',
  draw(env, p) { const { c } = env, r = rng(p.seed || 5), n = clamp(p.count ?? 8, 1, 40), id = c.owner(.8, 2, TECH.near), leaf = c.r(p.variant === 'roots' ? 'wood' : p.material), x0 = (p.x ?? .5) * W, span = clamp(p.width ?? .5, .05, 1.2) * W, len = clamp(p.size ?? .5, .05, 1) * H;
    for (let i = 0; i < n; i++) { const x = x0 + (r() - .5) * span, l = len * (.4 + r() * .6), sw = r() * 6; let px = x, py = 0; for (let k = 1; k <= 20; k++) { const t = k / 20, nx = x + Math.sin(t * 5 + sw) * 3, ny = l * t; c.line(px, py, nx, ny, p.variant === 'roots' ? 2 : 1, leaf, id, .35);
      if (p.variant !== 'roots' && k % 2 === 0) { const s2 = (k % 4 ? 1 : -1); c.ellipse(nx + s2 * 2, ny, 2, 1.4, leaf, id, (u) => clamp(.45 + u * s2 * .25)); } px = nx; py = ny; } } } });
// ---------- buildings and large structures (world metres, projected) ----------
const MAT_TEX = { stone: 'ashlar', wood: 'wood', metal: 'metal_plate', foliage: 'root_woven', cloth: 'plaster', glow: 'crystal_facet', accent: 'plaster', ground: 'adobe', far: 'ashlar', cloud: 'marble', water: 'glass', sky: 'glass' };
function footingY(env, x, z, w, d, yaw) {
  const h = (xx, zz) => env.height ? env.height(xx, zz) : 0;
  let y = h(x, z);
  const hw = (w || 0) / 2, hd = (d || 0) / 2;
  if (hw < .15 && hd < .15) return y;
  const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
  for (const [lx, lz] of [[hw, hd], [hw, -hd], [-hw, hd], [-hw, -hd], [hw, 0], [-hw, 0], [0, hd], [0, -hd]]) {
    y = Math.min(y, h(x + lx * c - lz * s, z + lx * s + lz * c));
  }
  return y;
}
function place(env, p, dz, ds, dw) {
  const { c, cam } = env, R = env.room;
  let z, x;
  if (R && !cam.iso && p.wx == null) { // indoor parts live in room space so they sit with the walls, not in world +z
    const localX = (R.cx || 0) + ((p.x ?? .5) - .5) * R.w, localZ = clamp(p.distance ?? dz, .4, Math.max(.8, (R.d || 20) - .3));
    const wr = fromRoom(env, localX, localZ); x = wr[0]; z = wr[1];
  } else {
    z = clamp(p.distance ?? dz, 1, 6000); x = p.wx != null && isFinite(p.wx) ? p.wx : cam.worldX(p.x ?? .5, z);   // wx: a world x set by a parent part (gate wings)
    if (cam.iso && R) { z = clamp(z, 20 - R.d / 2 + .6, 20 + R.d / 2 - .6); x = clamp(x, R.cx - R.w / 2 + .6, R.cx + R.w / 2 - .6); }
  }
  const s = clamp(p.size ?? ds, .1, 3000), w = clamp(p.width ?? dw ?? ds * .4, .1, 6000), yaw = (cam.yaw || 0) + (p.yaw || 0) * Math.PI / 180;
  const groundY = footingY(env, x, z, w, Math.max(w * .65, 1), yaw);
  return { x, z, y: clamp(p.y ?? groundY, -50, 3000), s, w, yaw, groundY,
    id: c.owner(z, depthOutline(z), depthTech(z)), seed: p.seed || 1, ramp: p.material, tex: p.texture && TEXTURES[p.texture] ? p.texture : MAT_TEX[p.material] || 'ashlar', ruined: p.state === 'ruined' || p.state === 'broken' };
}
function ruinProfile(seed, depth) { return u => depth * (.35 + .65 * fbm(u * .35, 1, seed, 3)) + (hash2(Math.floor(u * 1.5), 2, seed) > .7 ? depth * .4 : 0); }
function overgrow(env, q, x0, x1, ytop, ybot) { // ivy and moss creeping over a structure's lower part
  const { c } = env, leaf = c.r('foliage');
  c.rect(x0, ytop, x1, ybot, leaf, q.id, (x, y) => { const cur = c.read(x, y); if (cur.id !== q.id) return null; const t = (y - ytop) / Math.max(1, ybot - ytop), n = fbm(x * .12, y * .12, q.seed + 5, 3);
    return n + t * .35 > .78 ? clamp(.3 + (hash2(x, y, 3) > .6 ? .25 : 0) + (n - .7)) : null; });
}
function glowHalo(env, cx, cy, R, z, strength = .5, warm = true) { // ordered-dither halo on whatever is already drawn: warm light, not a grey lift
  R = Math.min(R, 36); const { c } = env, id = c.owner(z - .01, 0, TECH.dither), g = c.r('glow');
  c.rect(cx - R, cy - R, cx + R, cy + R, 0, id, (x, y) => { const d = Math.hypot(x + .5 - cx, y + .5 - cy) / R; if (d >= 1) return null; const cur = c.read(x, y); const k = Math.ceil((1 - d) * 4) / 4 * strength;
    if (warm && cur.ramp !== g) { const bay = ((x & 1) + 2 * (y & 1) + ((x >> 1 & 1) ^ (y >> 1 & 1)) * .5) / 4; // ordered threshold
      if (bay < k * .95) return [g, clamp(.12 + k * .8 + cur.v * .3, 0, 1), cur.id]; }
    return [cur.ramp, Math.min(1, cur.v + k * .6 * (1 - cur.v)), cur.id]; });
}

function classicalColumn(env, o) {
  const { c, cam } = env, y0 = o.y0, y1 = o.y1 || y0 + o.h, h = y1 - y0, r = o.r, order = o.order || 'doric', broken = o.broken;
  const capH = h * (order === 'corinthian' ? .14 : order === 'ionic' ? .1 : .08);
  const shaftTop = broken ? y0 + h * (.28 + (o.frac || .4) * .35) : y1 - capH;
  if (order !== 'doric') { // base torus
    cylinder(env, { x: o.x, z: o.z, y0, y1: y0 + h * .06, r: r * 1.25, ramp: o.ramp, id: o.id, seed: o.seed, lo: .15, hi: .7 });
  }
  cylinder(env, { x: o.x, z: o.z, y0: y0 + (order === 'doric' ? 0 : h * .05), y1: shaftTop, r, ramp: o.ramp, id: o.id, seed: o.seed, flutes: o.flutes ?? 8, entasis: o.entasis ?? .55, lo: .12, hi: .9 });
  if (broken) { // toppled drum beside the stump
    const [dx, dz] = cam.rotate(o.x + r * 2.4, o.z + r * .6, o.x, o.z, o.yaw || 0);
    cylinder(env, { x: dx, z: dz, y0: o.baseY ?? y0 - .05, y1: (o.baseY ?? y0 - .05) + r * 1.1, r: r * .95, ramp: o.ramp, id: o.id, seed: o.seed + 3, flutes: 6 });
    return;
  }
  const capY = shaftTop;
  if (order === 'ionic') {
    cylinder(env, { x: o.x, z: o.z, y0: capY, y1: capY + capH * .4, r: r * 1.15, ramp: o.ramp, id: o.id, seed: o.seed });
    const [sx, sy] = cam.project(o.x, capY + capH * .65, o.z), sc = cam.scaleAt(o.x, capY, o.z), rr = c.r(o.ramp);
    c.ellipse(sx - r * 1.15 * sc, sy, Math.max(1.2, r * .55 * sc), Math.max(1, r * .4 * sc), rr, o.id, (u, v) => env.haze(lambert(env, [u, .2, -1], .2, .85), o.z));
    c.ellipse(sx + r * 1.15 * sc, sy, Math.max(1.2, r * .55 * sc), Math.max(1, r * .4 * sc), rr, o.id, (u, v) => env.haze(lambert(env, [u, .2, -1], .2, .85), o.z));
    box(env, { x: o.x, z: o.z, w: r * 2.6, d: r * 2.2, y0: capY + capH * .7, y1: capY + capH, tex: o.tex, ramp: o.ramp, id: o.id, seed: o.seed, yaw: o.yaw || 0 });
  } else if (order === 'corinthian') {
    cylinder(env, { x: o.x, z: o.z, y0: capY, y1: capY + capH * .7, r: r * 1.2, ramp: 'foliage', id: o.id, seed: o.seed, flutes: 0 });
    box(env, { x: o.x, z: o.z, w: r * 2.8, d: r * 2.4, y0: capY + capH * .65, y1: capY + capH, tex: o.tex, ramp: o.ramp, id: o.id, seed: o.seed, yaw: o.yaw || 0 });
  } else { // doric echinus + abacus
    cylinder(env, { x: o.x, z: o.z, y0: capY, y1: capY + capH * .55, r: r * 1.2, ramp: o.ramp, id: o.id, seed: o.seed });
    box(env, { x: o.x, z: o.z, w: r * 2.6, d: r * 2.2, y0: capY + capH * .5, y1: capY + capH, tex: o.tex, ramp: o.ramp, id: o.id, seed: o.seed, yaw: o.yaw || 0 });
  }
}

def('tower', { variants: ['round', 'square', 'spire', 'lighthouse', 'minaret', 'pylon', 'wizard', 'windcatcher'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 60, 30), { c, cam } = env, v = p.variant || 'round', r = q.w / 2, ramp = q.ramp;
    if (v === 'windcatcher') {
      box(env, { x: q.x, z: q.z, w: q.w, d: q.w, y0: q.y, y1: q.y + q.s * .82, tex: 'adobe', ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, windows: { every: q.w * .7, rowEvery: q.s * .22, w: .35, h: .18, start: q.s * .3, top: .2 } });
      const vent = q.s * .18;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, z] = cam.rotate(q.x + dx * q.w * .35, q.z + dz * q.w * .35, q.x, q.z, q.yaw);
        box(env, { x, z, w: q.w * .28, d: q.w * .12, y0: q.y + q.s * .82, y1: q.y + q.s * .82 + vent, tex: 'adobe', ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw });
      }
      return;
    }
    if (v === 'pylon') { const [bx, by] = cam.project(q.x, q.y, q.z), [, ty] = cam.project(q.x, q.y + q.s, q.z), hw = r * cam.scale(q.z), rr = c.r('metal');
      for (const sg of [-1, 1]) c.line(bx + sg * hw, by, bx + sg * hw * .15, ty, 1, rr, q.id, .35);
      for (let i = 0; i < 10; i++) { const t0 = i / 10, t1 = (i + 1) / 10, w0 = lerp(hw, hw * .15, t0), w1 = lerp(hw, hw * .15, t1), y0 = lerp(by, ty, t0), y1 = lerp(by, ty, t1); c.line(bx - w0, y0, bx + w1, y1, 1, rr, q.id, .3); c.line(bx + w0, y0, bx - w1, y1, 1, rr, q.id, .3); c.line(bx - w0, y0, bx + w0, y0, 1, rr, q.id, .3); }
      c.put(bx, ty - 1, c.r('glow'), 1, q.id); glowHalo(env, bx, ty - 1, 4, q.z); return; }
    const bodyH = v === 'spire' || v === 'wizard' ? q.s * .7 : v === 'minaret' ? q.s * .78 : q.s, ruin = q.ruined ? ruinProfile(q.seed, bodyH * .35) : null;
    if (v === 'square') box(env, { x: q.x, z: q.z, w: q.w, d: q.w, y0: q.y, y1: q.y + bodyH, tex: q.tex, ramp, id: q.id, seed: q.seed, yaw: q.yaw, crenel: ruin ? 0 : Math.max(.5, q.w * .12), ruin, windows: { every: q.w / 2, rowEvery: 4, w: .18, h: .35, start: 3, lit: p.state === 'lit' ? .6 : 0 } });
    else { const [cx] = cam.project(q.x, q.y + bodyH, q.z), ty = cam.project(q.x, q.y + bodyH, q.z)[1], mh = Math.max(1.5, r * .3 * cam.scale(q.z)), mw = Math.max(1.5, r * .35 * cam.scale(q.z));
      cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + bodyH, r: v === 'minaret' ? r * .55 : r, tex: q.tex, ramp, id: q.id, seed: q.seed, bands: v === 'lighthouse' ? [bodyH * .3, bodyH * .6] : null, windows: v === 'lighthouse' ? 0 : 5,
        cut: ruin ? (x) => ty + ruin(x * .5) * cam.scale(q.z) : (v === 'round' ? (x) => ty + (Math.floor((x - cx) / mw) % 2 ? mh : 0) : null) }); }
    const topY = q.y + bodyH, [tx, tyy] = cam.project(q.x, topY, q.z);
    if (q.ruined) return;
    if (v === 'spire' || v === 'wizard') { cone(env, { x: q.x, z: q.z, y0: topY, h: q.s * (v === 'wizard' ? .45 : .3), r: r * (v === 'wizard' ? 1.35 : 1.1), ramp: v === 'wizard' ? 'accent' : 'wood', id: q.id, shingles: true }); if (v === 'wizard') { c.put(tx, tyy - q.s * .45 * cam.scale(q.z) - 1, c.r('glow'), 1, q.id); glowHalo(env, tx, tyy - q.s * .45 * cam.scale(q.z), 6, q.z, .6); } }
    if (v === 'lighthouse') { cylinder(env, { x: q.x, z: q.z, y0: topY, y1: topY + r * 1.2, r: r * .6, ramp: 'glow', id: q.id, lo: .7, hi: 1 }); dome(env, { x: q.x, z: q.z, y0: topY + r * 1.2, r: r * .7, h: r * .6, ramp: 'metal', id: q.id }); glowHalo(env, tx, tyy - r * .6 * cam.scale(q.z), r * 5 * cam.scale(q.z), q.z, .55); }
    if (v === 'minaret') { cylinder(env, { x: q.x, z: q.z, y0: topY - q.s * .03, y1: topY, r: r * .85, ramp, id: q.id, lo: .3 }); cylinder(env, { x: q.x, z: q.z, y0: topY, y1: topY + q.s * .1, r: r * .42, ramp, id: q.id, windows: 1.5 }); dome(env, { x: q.x, z: q.z, y0: topY + q.s * .1, r: r * .55, h: q.s * .09, onion: true, ramp: 'accent', id: q.id }); }
    if (p.state === 'overgrown') { const [bx, by] = cam.project(q.x, q.y, q.z); const hw = r * cam.scale(q.z) + 2; overgrow(env, q, bx - hw, bx + hw, tyy, by); }
  } });
def('castle', { variants: ['keep', 'fortress', 'ruined_keep', 'citadel'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 120, 22, 50), { cam } = env, w = q.w, d = w * .5, ruin = q.ruined || p.variant === 'ruined_keep';
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => { const [x, z] = cam.rotate(q.x + a * w / 2, q.z + b * d / 2, q.x, q.z, q.yaw); return { x, z }; }).sort((a, b) => b.z - a.z);
    const towerH = q.s * 1.3, tr = w * .09;
    for (const k of corners.slice(0, 2)) { cylinder(env, { x: k.x, z: k.z, y0: q.y, y1: q.y + towerH, r: tr, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 1 }); if (!ruin) cone(env, { x: k.x, z: k.z, y0: q.y + towerH, h: tr * 2.4, r: tr * 1.2, ramp: 'accent', id: q.id, shingles: true }); }
    box(env, { x: q.x, z: q.z, w, d, y0: q.y, y1: q.y + q.s * .55, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, crenel: ruin ? 0 : .8, ruin: ruin ? ruinProfile(q.seed, q.s * .2) : null, door: { w: w * .1, h: q.s * .3 } });
    box(env, { x: q.x, z: q.z + d * .1, w: w * .32, d: d * .5, y0: q.y, y1: q.y + q.s * (ruin ? .9 : 1.1), tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 3, yaw: q.yaw, crenel: ruin ? 0 : .7, ruin: ruin ? ruinProfile(q.seed + 4, q.s * .3) : null, windows: { every: 2.4, rowEvery: 4, w: .25, h: .4, start: q.s * .6, lit: .4 } });
    for (const k of corners.slice(2)) { cylinder(env, { x: k.x, z: k.z, y0: q.y, y1: q.y + towerH, r: tr, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 2, windows: 4, cut: ruin ? (x) => cam.project(0, q.y + towerH, k.z)[1] + ruinProfile(q.seed + 7, towerH * .3)(x * .4) * cam.scale(k.z) : null }); if (!ruin) cone(env, { x: k.x, z: k.z, y0: q.y + towerH, h: tr * 2.4, r: tr * 1.2, ramp: 'accent', id: q.id, shingles: true }); }
    if (p.state === 'overgrown' || ruin) { const [bx, by] = cam.project(q.x, q.y, q.z), hw = w * cam.scale(q.z); overgrow(env, q, bx - hw, bx + hw, by - q.s * .5 * cam.scale(q.z), by + 2); }
  } });
def('ziggurat', { variants: ['stepped', 'citadel', 'temple_mount', 'arcology'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 200, 40, 120), { c, cam } = env, tiers = p.variant === 'arcology' ? 7 : 5, th = q.s / tiers;
    for (let i = 0; i < tiers; i++) { const t = i / tiers, w = q.w * (1 - t * .72);
      box(env, { x: q.x, z: q.z, w, d: w * .8, y0: q.y + i * th, y1: q.y + (i + 1) * th, tex: p.variant === 'arcology' ? 'glass' : q.tex, ramp: q.ramp, id: q.id, seed: q.seed + i, yaw: q.yaw, ruin: q.ruined && i === tiers - 1 ? ruinProfile(q.seed, th * .8) : null,
        windows: p.variant === 'arcology' || p.variant === 'citadel' ? { every: 3, rowEvery: Math.max(2.5, th / 2), w: .3, h: .3, start: 1, lit: p.variant === 'arcology' ? .5 : .15, top: .5 } : null }); }
    if (!q.ruined) { const topY = q.y + q.s, w = q.w * .22; box(env, { x: q.x, z: q.z, w, d: w * .8, y0: topY, y1: topY + th * 1.2, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 9, yaw: q.yaw, door: { w: w * .25, h: th * .8 } });
      if (p.variant !== 'arcology') { const [sx, sy] = cam.project(q.x, q.y, q.z - q.w * .4), [, ty] = cam.project(q.x, topY, q.z - q.w * .1), sw = q.w * .08 * cam.scale(q.z);
        c.poly([[sx - sw, sy], [sx + sw, sy], [sx + sw * .6, ty], [sx - sw * .6, ty]], c.r(q.ramp), q.id, (x, y) => env.haze(((y | 0) % 2 ? .62 : .32), q.z)); } }
  } });
def('pyramid', { variants: ['smooth', 'stepped', 'ruined', 'capped'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 300, 60, 100), { c, cam } = env, hw = q.w / 2, ramp = c.r(q.ramp), cs = Math.cos(q.yaw), sn = Math.sin(q.yaw);
    const P = (dx, dz) => [q.x + dx * cs - dz * sn, q.z + dx * sn + dz * cs], base = [P(-hw, -hw), P(hw, -hw), P(hw, hw), P(-hw, hw)], apex = [q.x, q.y + q.s, q.z];
    const faces = []; for (let i = 0; i < 4; i++) { const a = base[i], b = base[(i + 1) % 4], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ex = b[0] - a[0], ez = b[1] - a[1], out = norm3([ez, 0, -ex]);
      if (out[0] * -mid[0] + out[2] * -mid[1] <= 0) continue; const n = norm3([out[0], hw / q.s, out[2]]); faces.push({ a, b, mid, n, dist: Math.hypot(...mid) }); }
    faces.sort((x, y) => y.dist - x.dist);
    for (const f of faces) { const base0 = lambert(env, f.n, .12, .92), courses = p.variant === 'stepped' ? 6 : 10;
      face(c, cam, [f.a[0], q.y, f.a[1]], [f.b[0] - f.a[0], 0, f.b[1] - f.a[1]], [apex[0] - f.mid[0], apex[1] - q.y, apex[2] - f.mid[1]], ramp, q.id, (u, v) => {
        if (Math.abs(u - .5) > .5 * (1 - v)) return null; if (p.variant === 'ruined' && v > .82) return null;
        if (p.variant === 'capped' && v > .9) return [c.r('glow'), .9];
        const course = (v * courses) % 1, joint = course < (p.variant === 'stepped' ? .28 : .2) ? -.14 : 0, worn = p.variant === 'ruined' ? (fbm(u * 3, v * 3, q.seed, 3) > .66 ? -.15 : 0) : 0;
        return env.haze(base0 + joint + worn + (hash2(Math.floor(u * 12), Math.floor(v * courses), q.seed) - .5) * .06, q.z); }); }
  } });
function templeLayout(p = {}) {
  const size = p.size ?? 16, width = Math.max(p.width ?? size * 1.7, size);
  const v = p.variant || 'classical';
  const ruined = v === 'ruined' || v === 'jungle' || p.state === 'ruined';
  const gothic = v === 'gothic', tholos = v === 'tholos';
  const portico = v === 'portico' || v === 'prostyle' || v === 'colonnade';
  const peristyle = !tholos && !portico;
  const steps = v === 'podium' ? 5 : 3, stepH = v === 'podium' ? .55 : .32, stylobateH = steps * stepH;
  const colH = size * .56;
  const nFront = clamp(p.count ?? (tholos ? 10 : Math.round(6 * width / 24)), 4, 16);
  const rCol = Math.max(.2, width / Math.max(nFront, 4) * .16);
  const inset = Math.max(rCol * 2.4, width * .06);
  const xL = -width / 2 + inset, xR = width / 2 - inset, span = xR - xL;
  const spacing = nFront <= 1 ? span : span / (nFront - 1);
  const footD = tholos ? width : (peristyle ? Math.max(width * .7, spacing * 4) : Math.max(width * .38, spacing * 2.4));
  const frontZ = -footD * .48, backZ = footD * .48;
  const pronaosD = Math.max(spacing * 1.05, rCol * 7);
  const cellaW = span - (peristyle || !portico ? spacing * 2 : spacing * .5);
  const cellaFrontZ = frontZ + pronaosD;
  const cellaBackZ = peristyle ? backZ - Math.max(spacing * .7, rCol * 5) : cellaFrontZ + Math.max(footD * .42, pronaosD * 1.4);
  const abacus = rCol * 1.3, entX0 = xL - abacus, entX1 = xR + abacus, entW = entX1 - entX0;
  const entH = size * (gothic ? .08 : .1), entD = rCol * 2.8, pedH = entW * (gothic ? .28 : .21);
  const columns = [];
  if (tholos) {
    const rad = span / 2;
    for (let i = 0; i < nFront; i++) { const a = (i / nFront) * Math.PI * 2; columns.push({ x: Math.cos(a) * rad, z: Math.sin(a) * rad, row: 'ring', i, end: false }); }
  } else {
    for (let i = 0; i < nFront; i++) {
      const cx = xL + i * spacing;
      columns.push({ x: cx, z: frontZ, row: 'front', i, end: i === 0 || i === nFront - 1 });
      if (peristyle) columns.push({ x: cx, z: backZ, row: 'back', i, end: i === 0 || i === nFront - 1 });
    }
    if (peristyle) {
      const nSide = Math.max(3, Math.round(footD / spacing) + 1);
      for (let i = 1; i < nSide - 1; i++) {
        const zz = frontZ + (backZ - frontZ) * (i / (nSide - 1));
        columns.push({ x: xL, z: zz, row: 'left', i, end: false });
        columns.push({ x: xR, z: zz, row: 'right', i, end: false });
      }
    }
    if (!portico && v !== 'colonnade' && nFront >= 4) {
      const pz = (frontZ + cellaFrontZ) * .5;
      columns.push({ x: xL + spacing, z: pz, row: 'pronaos', i: 0, end: false });
      columns.push({ x: xR - spacing, z: pz, row: 'pronaos', i: 1, end: false });
    }
  }
  return { size, width, variant: v, ruined, gothic, tholos, peristyle, portico, stylobateH, stepH, steps, colH, rCol, spacing, nFront, xL, xR, span, frontZ, backZ, footD, pronaosD,
    cella: { w: Math.max(2, cellaW), frontZ: cellaFrontZ, backZ: cellaBackZ, z: (cellaFrontZ + cellaBackZ) / 2, d: Math.max(2, cellaBackZ - cellaFrontZ), wall: Math.max(.45, rCol * 1.6) },
    entablature: { x0: entX0, x1: entX1, w: entW, h: entH, d: entD }, pediment: { w: entW, h: pedH }, columns };
}

def('temple_front', { variants: ['classical', 'doric', 'ionic', 'corinthian', 'prostyle', 'peripteral', 'tholos', 'portico', 'podium', 'colonnade', 'ruined', 'jungle', 'gothic', 'pagoda'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 16, Math.max((p.size ?? 16) * 1.7, 24), 10), { c, cam } = env, v = p.variant || 'classical', ruined = v === 'ruined' || v === 'jungle' || p.state === 'ruined';
    if (v === 'pagoda') { const n = 4, w0 = q.w; let y = q.y; for (let i = 0; i < n; i++) { const t = i / (n - 1), tw = w0 * (1 - t * .55), th = q.s * (.32 - t * .05), ew = tw * 1.28, eh = th * .28;
      box(env, { x: q.x, z: q.z, w: tw, d: tw * .85, y0: y, y1: y + th, tex: 'wood', ramp: q.ramp, id: q.id, seed: q.seed + i, yaw: q.yaw, door: i === 0 ? { w: tw * .3, h: th * .7 } : null });
      box(env, { x: q.x, z: q.z, w: ew, d: tw * .95, y0: y + th, y1: y + th + eh * .35, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed + i, yaw: q.yaw });
      cone(env, { x: q.x, z: q.z, y0: y + th + eh * .3, h: eh, r: ew / 2, ramp: 'wood', id: q.id }); y += th + eh * .55; }
      box(env, { x: q.x, z: q.z, w: 1.1, d: 1.1, y0: y, y1: y + q.s * .14, tex: 'metal', ramp: 'metal', id: q.id, seed: q.seed, yaw: q.yaw }); return; }
    const L = templeLayout({ size: q.s, width: q.w, variant: v, count: p.count, state: p.state }), order = v === 'ionic' ? 'ionic' : v === 'corinthian' ? 'corinthian' : 'doric';
    const rot = (lx, lz) => cam.rotate(q.x + lx, q.z + lz, q.x, q.z, q.yaw), at = (lx, lz) => { const [x, z] = rot(lx, lz); return { x, z }; };
    const yBase = q.y + L.stylobateH, yCap = yBase + L.colH, entH = L.entablature.h, lintelY = yCap;
    const stand = col => { if (!ruined) return true; if (col.row === 'front' && col.end) return true; if (col.row === 'pronaos') return hash2(col.i, 9, q.seed) > .35; return hash2(col.i + (col.row || '').length, 3, q.seed) > .42; };
    const bits = [];
    const add = (lx, lz, ord, fn) => { const w = at(lx, lz); bits.push({ d: cam.depth(w.x, yBase + L.colH * .5, w.z), ord, fn }); };
    const bx = (o) => box(env, { tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, ...o });
    if (L.tholos) cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: yBase, r: L.width / 2, ramp: q.ramp, id: q.id, seed: q.seed, flutes: 0 });
    else bx({ x: q.x, z: q.z, w: L.width, d: L.footD + L.rCol * 3, y0: q.y, y1: yBase });
    const drawCol = col => { if (!stand(col)) return; const w = at(col.x, col.z), broken = ruined && !col.end && hash2(col.i, 5, q.seed) > .72;
      classicalColumn(env, { x: w.x, z: w.z, y0: yBase, y1: yCap, r: L.rCol, order: v === 'gothic' ? 'doric' : order, flutes: v === 'gothic' ? 0 : 8, ramp: q.ramp, id: q.id, seed: q.seed + col.i + (col.row || '').length, yaw: q.yaw, broken, frac: hash2(col.i, 3, q.seed), tex: q.tex, baseY: q.y }); };
    for (const col of L.columns) add(col.x, col.z, col.row === 'back' || (col.row === 'ring' && col.z > 0) ? 0 : col.row === 'pronaos' ? 4 : col.row === 'front' || (col.row === 'ring' && col.z <= 0) ? 5 : 2, () => drawCol(col));
    if (!L.tholos) {
      const C = L.cella, wall = C.wall;
      add(0, C.backZ, 1, () => { const w = at(0, C.backZ); bx({ x: w.x, z: w.z, w: C.w, d: wall, y0: yBase, y1: yCap, seed: q.seed + 2 }); });
      add(-C.w / 2, C.z, 2, () => { const w = at(-C.w / 2, C.z); bx({ x: w.x, z: w.z, w: wall, d: C.d, y0: yBase, y1: yCap, seed: q.seed + 3 }); });
      add(C.w / 2, C.z, 2, () => { const w = at(C.w / 2, C.z); bx({ x: w.x, z: w.z, w: wall, d: C.d, y0: yBase, y1: yCap, seed: q.seed + 4 }); });
      add(0, C.frontZ, 3, () => {
        const doorW = Math.min(C.w * .28, L.spacing * 1.1), jambW = (C.w - doorW) / 2, doorH = L.colH * .72;
        const left = at(-(doorW + jambW) / 2, C.frontZ), right = at((doorW + jambW) / 2, C.frontZ), mid = at(0, C.frontZ);
        bx({ x: left.x, z: left.z, w: jambW, d: wall, y0: yBase, y1: yCap, seed: q.seed + 5 });
        bx({ x: right.x, z: right.z, w: jambW, d: wall, y0: yBase, y1: yCap, seed: q.seed + 6 });
        bx({ x: mid.x, z: mid.z, w: C.w, d: wall, y0: yBase + doorH, y1: yCap, seed: q.seed + 7 });
        bx({ x: mid.x, z: mid.z, w: doorW * .92, d: wall * .4, y0: yBase, y1: yBase + doorH, tex: 'wood', ramp: 'wood', seed: q.seed + 8 });
      });
    } else {
      add(0, 0, 1, () => cylinder(env, { x: q.x, z: q.z, y0: yBase, y1: yCap, r: L.span * .28, ramp: q.ramp, id: q.id, seed: q.seed + 2 }));
    }
    const drawnLintel = L.entablature.w; // lintel always bears on the end abaci; ruin is a mid-span crack or a fallen fragment, never a short hovering beam
    const drawEnt = (lx, lz, wdt, deep, seed) => {
      const w = at(lx, lz);
      bx({ x: w.x, z: w.z, w: wdt, d: deep, y0: lintelY, y1: lintelY + entH * .4, seed });
      bx({ x: w.x, z: w.z, w: wdt * .98, d: deep * .95, y0: lintelY + entH * .4, y1: lintelY + entH * .75, ramp: 'accent', seed: seed + 1 });
      bx({ x: w.x, z: w.z, w: wdt + L.rCol * .35, d: deep * 1.05, y0: lintelY + entH * .75, y1: lintelY + entH, seed: seed + 2 });
    };
    add(0, L.frontZ, 6, () => drawEnt(0, L.frontZ, drawnLintel, L.entablature.d, q.seed + 10));
    if (L.peristyle) {
      add(0, L.backZ, 1, () => drawEnt(0, L.backZ, L.entablature.w, L.entablature.d, q.seed + 13));
      add(0, (L.frontZ + L.backZ) / 2, 2, () => {
        const midZ = (L.frontZ + L.backZ) / 2, left = at(L.xL, midZ), right = at(L.xR, midZ);
        bx({ x: left.x, z: left.z, w: L.entablature.d, d: L.footD, y0: lintelY, y1: lintelY + entH, seed: q.seed + 16 });
        bx({ x: right.x, z: right.z, w: L.entablature.d, d: L.footD, y0: lintelY, y1: lintelY + entH, seed: q.seed + 17 });
      });
    }
    if (L.tholos) add(0, 0, 6, () => {
      const R = L.span / 2 + L.rCol * 1.15;
      cylinder(env, { x: q.x, z: q.z, y0: lintelY, y1: lintelY + entH, r: R, ramp: q.ramp, id: q.id, seed: q.seed + 5, flutes: 0 });
      cone(env, { x: q.x, z: q.z, y0: lintelY + entH, h: L.colH * .55, r: R, ramp: q.ramp, id: q.id });
    });
    if (ruined) add(L.xL * .55, L.frontZ + L.rCol * 4.2, 8, () => { // fallen entablature chunk rests on the stylobate, not mid-air
      const drop = at(L.xL * .55, L.frontZ + L.rCol * 4.2);
      bx({ x: drop.x, z: drop.z, w: L.entablature.w * .2, d: L.entablature.d * 1.15, y0: q.y, y1: q.y + entH * .85, yaw: q.yaw + .85, seed: q.seed + 40 });
    });
    if (!L.tholos) add(0, L.frontZ, 7, () => {
      const front = at(0, L.frontZ);
      const [ax, ay] = (() => { const [x, z] = rot(-drawnLintel / 2, L.frontZ); return cam.project(x, lintelY + entH, z); })();
      const [bx2] = (() => { const [x, z] = rot(drawnLintel / 2, L.frontZ); return cam.project(x, lintelY + entH, z); })();
      const ey = (() => { const [x, z] = rot(0, L.frontZ); return cam.project(x, lintelY + entH, z)[1]; })();
      let pedH = L.pediment.h, peak = ey - pedH * cam.scaleAt(front.x, lintelY + entH, front.z);
      for (let k = 0; k < 6; k++) {
        const [, py] = cam.project(front.x, lintelY + entH + pedH, front.z);
        if (!Number.isFinite(py) || py >= 8) { if (Number.isFinite(py)) peak = py; break; }
        const [, py0] = cam.project(front.x, lintelY + entH, front.z);
        if (!Number.isFinite(py0) || py0 <= 9) { pedH = Math.max(.4, pedH * .25); peak = 8; break; }
        pedH *= Math.max(.25, (py0 - 8) / Math.max(.5, py0 - py));
        peak = py0 - pedH * cam.scaleAt(front.x, lintelY + entH, front.z);
      }
      const pedD = Math.max(.28, L.entablature.d * .4), ped = at(0, L.frontZ - L.entablature.d * .5 + pedD * .5);
      gable(env, { x: ped.x, z: ped.z, w: drawnLintel, d: pedD, y0: lintelY + entH, h: pedH, ramp: q.ramp, id: q.id, yaw: q.yaw, tight: true });
      const cracked = ruined && hash2(4, 1, q.seed) > .4;
      c.poly([[ax, ey], [(ax + bx2) / 2, peak], [bx2, ey]], c.r(q.ramp), q.id, (x, y) => {
        const t = (ey - y) / Math.max(1, ey - peak); if (cracked && t > .62 && x > (ax + bx2) / 2) return null;
        const inner = Math.abs(x - (ax + bx2) / 2) < (bx2 - ax) / 2 * (1 - t) - 2 && t > .12;
        return env.haze(inner ? lambert(env, [0, 0, -1], .1, .6) + (hash2(x >> 1, y >> 1, 4) > .85 ? .1 : 0) : lambert(env, [0, .3, -1], .2, .9), front.z);
      });
      if (order === 'doric' || v === 'classical' || v === 'peripteral' || v === 'podium') for (let i = 0; i < L.nFront; i++) {
        const t = at(L.xL + i * L.spacing, L.frontZ - L.entablature.d * .35);
        bx({ x: t.x, z: t.z, w: L.rCol * .5, d: L.rCol * .3, y0: lintelY + entH * .42, y1: lintelY + entH * .72, seed: q.seed + 20 + i });
      }
    });
    add(0, L.frontZ - L.rCol * 2 - L.steps * L.rCol, 8, () => {
      for (let i = L.steps - 1; i >= 0; i--) { const t = (i + 1) / L.steps, sw = L.width * (.88 + t * .12), sd = L.rCol * 1.6, w = at(0, L.frontZ - L.rCol * 1.2 - i * sd);
        bx({ x: w.x, z: w.z, w: sw, d: sd, y0: q.y, y1: q.y + L.stepH * (i + 1), seed: q.seed + 30 + i }); }
    });
    bits.sort((a, b) => b.d - a.d || a.ord - b.ord);
    for (const b of bits) b.fn();
    if (v === 'jungle' || p.state === 'overgrown') { const [ax] = cam.project(...(() => { const p2 = at(-L.width / 2, L.frontZ); return [p2.x, yCap, p2.z]; })()), [bx2] = cam.project(...(() => { const p2 = at(L.width / 2, L.frontZ); return [p2.x, yCap, p2.z]; })());
      overgrow(env, q, Math.min(ax, bx2) - 4, Math.max(ax, bx2) + 4, cam.project(q.x, yCap + entH + L.pediment.h, q.z)[1], cam.project(q.x, q.y, q.z)[1] + 2); }
  } });

def('balustrade', { variants: ['rail', 'stone', 'terrace', 'broken'], material: 'stone', role: 'support',
  draw(env, p) { const q = place(env, p, 18, 1.2, 10), { c, cam } = env, v = p.variant || 'stone', n = clamp(p.count ?? Math.max(4, Math.round(q.w / .7)), 3, 24), h = v === 'terrace' ? Math.max(q.s, 1.1) : Math.max(q.s * .55, .85);
    const bits = [];
    for (let i = 0; i < n; i++) { const t = n === 1 ? .5 : i / (n - 1), [x, z] = cam.rotate(q.x - q.w / 2 + t * q.w, q.z, q.x, q.z, q.yaw);
      if (v === 'broken' && hash2(i, 2, q.seed) > .62) continue;
      bits.push({ x, z, i, end: i === 0 || i === n - 1 }); }
    bits.sort((a, b) => b.z - a.z);
    const rw = Math.max(.1, q.w / n * .35);
    for (const b of bits) { const ph = b.end ? h : h * .85; box(env, { x: b.x, z: b.z, w: rw, d: rw * 1.1, y0: q.y, y1: q.y + ph, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + b.i, yaw: q.yaw }); }
    const railY = q.y + h * .92;
    box(env, { x: q.x, z: q.z, w: q.w, d: rw * 1.2, y0: railY, y1: railY + .12, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw });
    if (v === 'terrace') box(env, { x: q.x, z: q.z + rw, w: q.w, d: rw * 2, y0: q.y, y1: q.y + .18, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 9, yaw: q.yaw }); } });
def('buttress', { variants: ['pier', 'flying', 'stepped'], material: 'stone', role: 'support',
  draw(env, p) { const q = place(env, p, 28, 14, 4), { c, cam } = env, v = p.variant || 'flying', n = clamp(p.count ?? 3, 1, 8);
    const bits = [];
    for (let i = 0; i < n; i++) { const t = n === 1 ? .5 : i / (n - 1), [x, z] = cam.rotate(q.x - q.w / 2 + t * q.w, q.z, q.x, q.z, q.yaw); bits.push({ x, z, i }); }
    bits.sort((a, b) => b.z - a.z);
    for (const b of bits) {
      const pierW = Math.max(.6, q.w / Math.max(n, 2) * .35), pierD = Math.max(1.2, pierW * 1.8);
      box(env, { x: b.x, z: b.z, w: pierW, d: pierD, y0: q.y, y1: q.y + q.s * (v === 'flying' ? .45 : .85), tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + b.i, yaw: q.yaw });
      if (v === 'stepped' || v === 'pier') { box(env, { x: b.x, z: b.z + pierD * .15, w: pierW * .75, d: pierD * .7, y0: q.y + q.s * .4, y1: q.y + q.s * .7, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + b.i, yaw: q.yaw });
        box(env, { x: b.x, z: b.z + pierD * .25, w: pierW * .55, d: pierD * .5, y0: q.y + q.s * .7, y1: q.y + q.s, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + b.i, yaw: q.yaw }); }
      if (v === 'flying') { const [ax, az] = cam.rotate(0, pierD * .9, 0, 0, q.yaw), tx = b.x + ax, tz = b.z + az, midY = q.y + q.s * .45, topY = q.y + q.s * .92;
        const A = cam.project(b.x, midY, b.z), B = cam.project(tx, topY, tz), C = cam.project(tx, topY - q.s * .08, tz), D = cam.project(b.x, midY + q.s * .08, b.z);
        c.poly([A, B, C, D], c.r(q.ramp), q.id, (x, y) => env.haze(lambert(env, [0, .4, -1], .2, .85), b.z)); } } } });
def('dome', { variants: ['round', 'onion', 'observatory', 'habitat', 'ribbed', 'rotunda'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 70, 16, 18), { c, cam } = env, r = q.w / 2, v = p.variant || 'round';
    const drumH = v === 'habitat' ? 0 : q.s * .45;
    if (v === 'rotunda') {
      const n = clamp(p.count ?? 8, 6, 14), colR = r * 1.32, drumR = r * .7, colRad = Math.max(.18, r * .08);
      const cols = Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2; return { x: q.x + Math.cos(a) * colR, z: q.z + Math.sin(a) * colR, i }; }).sort((a, b) => b.z - a.z);
      const drawCol = col => classicalColumn(env, { x: col.x, z: col.z, y0: q.y, y1: q.y + drumH, r: colRad, order: 'corinthian', flutes: 8, ramp: q.ramp, id: q.id, seed: q.seed + col.i, tex: q.tex, baseY: q.y });
      for (const col of cols) if (col.z >= q.z) drawCol(col);
      cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + drumH, r: drumR, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, windows: 3.5, flutes: 10 });
      cylinder(env, { x: q.x, z: q.z, y0: q.y + drumH, y1: q.y + drumH * 1.16, r: colR + colRad * 1.3, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 5, flutes: 0 });
      dome(env, { x: q.x, z: q.z, y0: q.y + drumH, r: drumR * 1.08, h: q.s * .5, ramp: q.ramp, id: q.id });
      for (const col of cols) if (col.z < q.z) drawCol(col);
      return;
    }
    if (drumH) cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + drumH, r, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, windows: v === 'observatory' ? 0 : 3.5, flutes: 10 });
    dome(env, { x: q.x, z: q.z, y0: q.y + drumH, r: r * (v === 'onion' ? .9 : 1), h: q.s * (v === 'onion' ? .45 : .5), onion: v === 'onion', ribs: v === 'ribbed' || v === 'round', ramp: v === 'habitat' ? 'metal' : v === 'onion' ? 'accent' : v === 'observatory' ? 'metal' : q.ramp, id: q.id });
    const [cx, cy] = cam.project(q.x, q.y + drumH, q.z), s = cam.scale(q.z);
    if (v === 'observatory') { const sw = r * .22 * s, top = cy - q.s * .5 * s; c.rect(cx - sw, top, cx + sw, cy - 1, c.r('sky'), q.id, (x, y) => { const u = (x + .5 - cx) / (r * s), t = (cy - y) / (q.s * .5 * s); return Math.abs(u) <= Math.sqrt(Math.max(0, 1 - t * t)) ? .08 : null; });
      c.line(cx, cy - q.s * .2 * s, cx + sw * 3, top - sw * 2.5, Math.max(2, sw * .9), c.r('metal'), q.id, (t, e) => .35 + e * .25); }
    if (v === 'habitat') c.rect(cx - r * s, cy - q.s * .5 * s, cx + r * s, cy, c.r('glow'), q.id, (x, y) => { const cur = c.read(x, y); return cur.id === q.id && hash2(x >> 1, y >> 1, q.seed) > .93 ? .8 : null; });
    if (v === 'round' || v === 'onion' || v === 'ribbed') { const tip = cy - q.s * (v === 'onion' ? .68 : .5) * s; c.line(cx, tip, cx, tip - q.s * .12 * s, Math.max(1, r * .08 * s), c.r('metal'), q.id, .7); }
  } });
def('obelisk', { variants: ['plain', 'glyphs', 'monolith', 'rune_stone', 'broken'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 30, 14, 2), { c, cam } = env, broken = p.variant === 'broken' || q.ruined, h = broken ? q.s * .55 : q.s;
    box(env, { x: q.x, z: q.z, w: q.w * 1.8, d: q.w * 1.8, y0: q.y, y1: q.y + q.w * .5, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 1, yaw: q.yaw });
    box(env, { x: q.x, z: q.z, w: q.w, d: q.w * (p.variant === 'monolith' ? .35 : 1), y0: q.y + q.w * .5, y1: q.y + h, tex: p.variant === 'plain' || p.variant === 'monolith' ? 'marble' : 'glyph', ramp: p.variant === 'monolith' ? 'far' : q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, ruin: broken ? ruinProfile(q.seed, h * .15) : null });
    if (!broken && p.variant !== 'monolith') { const [cx, cy] = cam.project(q.x, q.y + h, q.z), s = cam.scale(q.z), hw = q.w * .5 * s, tip = cy - q.w * 1.1 * s;
      c.poly([[cx - hw, cy], [cx, tip], [cx + hw, cy]], c.r(p.variant === 'glyphs' ? 'glow' : q.ramp), q.id, (x) => env.haze(x < cx === env.lightX < cx ? .85 : .35, q.z)); }
    if (p.variant === 'rune_stone') { const [cx, cy] = cam.project(q.x, q.y + h * .6, q.z); glowHalo(env, cx, cy, q.w * 2 * cam.scale(q.z), q.z, .45); }
  } });
// Figure silhouettes for statues: a mask of body parts, shaded per row like a turned form, with rim light.
function figureMask(v, seed, broken) {
  const N = 64, M = new Uint8Array(N * N), fill = (fn) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (fn((x + .5) / N * 2 - 1, 1 - (y + .5) / N)) M[y * N + x] = 1; };
  const ell = (cx, cy, rx, ry) => fill((x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1);
  const trap = (y0, y1, w0, w1, cx = 0) => fill((x, y) => y >= y0 && y <= y1 && Math.abs(x - cx) <= lerp(w0, w1, (y - y0) / (y1 - y0)));
  const limb = (x0, y0, x1, y1, w) => fill((x, y) => { const dx = x1 - x0, dy = y1 - y0, t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)); return Math.hypot(x - x0 - dx * t, y - y0 - dy * t) <= w; });
  // codes: 1 surface, 2 deep recess, 3 raised ridge, 4 carved stripe
  const paint = (code, fn) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (M[y * N + x] && fn((x + .5) / N * 2 - 1, 1 - (y + .5) / N)) M[y * N + x] = code; };
  const inE = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  if (v === 'colossus_head') { // a half-buried giant head in a striped headcloth with side lappets
    ell(0, .56, .34, .4); trap(.04, .26, .5, .3); trap(.58, .97, .6, .36); trap(.1, .6, .62, .58); ell(0, .9, .38, .1);
    paint(4, (x, y) => !inE(0, .52, .3, .36)(x, y) && y > .12 && Math.floor(y * 22) % 2 === 0);
    paint(3, (x, y) => Math.abs(y - .68) < .022 && Math.abs(x) < .26 && Math.abs(x) > .02); // brow
    paint(2, (x, y) => inE(-.13, .615, .075, .035)(x, y) || inE(.13, .615, .075, .035)(x, y)); // eyes
    paint(3, (x, y) => y > .42 && y < .62 && Math.abs(x) < .025 + (.62 - y) * .25); // nose
    paint(2, (x, y) => Math.abs(y - .41) < .015 && Math.abs(x) < .07 && Math.abs(x) > .02); // nostrils
    paint(2, (x, y) => Math.abs(y - .31 + x * x * .6) < .014 && Math.abs(x) < .12); // mouth
    paint(3, (x, y) => Math.abs(y - .26) < .02 && Math.abs(x) < .09); // lower lip / chin
    if (broken) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const X = (x + .5) / N * 2 - 1, Y = 1 - (y + .5) / N; if (X > .18 && Y > .74 - (X - .18) * .8 + Math.sin(X * 30) * .03) M[y * N + x] = 0; }
    return { M, N }; }
  if (v === 'beast' || v === 'lion' || v === 'sphinx') { // a couchant guardian in profile: long low body, forepaws laid forward on the plinth, raised head
    ell(-.12, .22, .55, .17); ell(-.52, .27, .26, .23); ell(.28, .3, .22, .22); ell(-.3, .06, .18, .06);
    limb(.3, .12, .72, .07, .09); ell(.77, .07, .12, .065); limb(.22, .08, .62, .045, .07); ell(.66, .045, .1, .045);
    for (let k = 0; k < 12; k++) { const t = k / 11, t2 = (k + 1) / 11, P = tt => [-.74 + tt * .5, .16 - tt * .13 + Math.sin(tt * 3.1) * .04]; const [x0, y0] = P(t), [x1, y1] = P(t2); limb(x0, y0, x1, y1, .028 + (k > 9 ? .02 : 0)); }
    if (v === 'sphinx') { // upright chest, a striped headcloth sloping back and down to the shoulders, a lappet in front, a clear profile face
      trap(.25, .5, .2, .15, .42); ell(.5, .88, .13, .09);
      const cloth = (x, y) => y > .45 && y < .93 && x < .63 && x > lerp(.16, .4, (y - .45) / .48), lappet = (x, y) => y > .32 && y < .62 && x > .55 && x < .64;
      fill(cloth); fill(lappet); const face = inE(.7, .72, .09, .14); ell(.7, .72, .09, .14); limb(.74, .77, .8, .68, .028); ell(.705, .585, .06, .04); limb(.69, .56, .695, .5, .022);
      paint(4, (x, y) => (cloth(x, y) || lappet(x, y) || inE(.5, .88, .13, .09)(x, y)) && !face(x, y) && Math.floor(y * 30) % 2 === 0);
      paint(3, (x, y) => Math.abs(y - .83) < .018 && x > .45 && x < .76); // headband across the brow
      paint(2, (x, y) => (Math.abs(x - .625) < .014 && y > .58 && y < .82) || inE(.735, .745, .03, .018)(x, y) || (Math.abs(y - .63) < .011 && x > .71 && x < .77)); // cloth edge, eye, mouth
      paint(3, (x, y) => Math.abs(y - .785) < .012 && x > .69 && x < .78); // brow
      limb(.735, .6, .745, .5, .018); ell(.715, .875, .018, .03); } // plaited beard and a rearing cobra at the brow
    else { ell(.42, .55, .3, .33); ell(.6, .6, .17, .17); ell(.74, .54, .1, .085); ell(.53, .8, .05, .05);
      paint(4, (x, y) => inE(.42, .55, .3, .33)(x, y) && !inE(.62, .58, .16, .16)(x, y) && Math.floor(Math.atan2(y - .55, x - .42) * 6) % 2 === 0);
      paint(2, (x, y) => inE(.66, .65, .028, .018)(x, y) || (Math.abs(y - .5 + (x - .7) * .3) < .012 && x > .68 && x < .82) || inE(.81, .58, .015, .015)(x, y));
      paint(3, (x, y) => Math.abs(y - .63) < .015 && x > .62 && x < .72); }
    paint(3, (x, y) => (Math.abs(y - .3 + Math.abs(x + .1) * .1) < .015 && x > -.5 && x < .15) || (Math.abs(Math.hypot(x + .52, (y - .27) * 1.1) - .2) < .015 && y > .2));
    paint(2, (x, y) => y < .12 && y > .02 && Math.abs(((x - .84) * 30) % 1) < .12 && x > .76);
    return { M, N }; }
  if (v === 'griffin') { // seated: lion haunch, upright chest, eagle head with hooked beak, wings raised behind
    const wing = (x, y) => { if (x > .14 || x < -.82) return false; const d = .14 - x, top = .62 + d * 1.0 - d * d * .62, bot = .5 + d * .05 + d * d * .55 - Math.abs(Math.sin(d * 16)) * .07 * Math.min(1, d * 2.5); return y < top && y > bot; };
    fill(wing);
    ell(-.32, .25, .32, .24); ell(.12, .46, .2, .3); limb(.22, .3, .24, .03, .06); limb(.08, .3, .06, .03, .055); ell(.27, .03, .08, .035); ell(.05, .03, .08, .035); ell(-.26, .05, .2, .055);
    ell(.24, .78, .13, .12); limb(.32, .8, .47, .73, .045); limb(.47, .73, .45, .66, .03); ell(.18, .9, .03, .07);
    for (let k = 0; k < 10; k++) { const t = k / 9, t2 = (k + 1) / 9, P = tt => [-.6 - tt * .25, .2 + tt * .45 - tt * tt * .3]; const [x0, y0] = P(t), [x1, y1] = P(t2); limb(x0, y0, x1, y1, .025 + (k > 7 ? .03 : 0)); }
    paint(4, (x, y) => wing(x, y) && !inE(.12, .46, .2, .3)(x, y) && Math.hypot(x - .1, y - .55) > .3 && Math.floor(Math.atan2(y - .5, x - .14) * 14) % 2 === 0); // primaries
    paint(3, (x, y) => { if (!wing(x, y) || inE(.12, .46, .2, .3)(x, y)) return false; const d = .14 - x, top = .62 + d - d * d * .62; return (top - y) < .05 || (Math.abs(Math.hypot(x - .1, y - .55) - .3) < .018); }); // leading edge, covert row
    paint(2, (x, y) => inE(.29, .81, .025, .02)(x, y) || (Math.abs(y - .75) < .01 && x > .34 && x < .46));
    paint(4, (x, y) => inE(.12, .5, .18, .24)(x, y) && Math.floor(y * 30 + Math.abs(x - .12) * 12) % 3 === 0);
    return { M, N }; }
  if (v === 'idol') { ell(0, .7, .45, .28); trap(.1, .5, .55, .35); trap(0, .12, .6, .62); limb(-.4, .45, -.55, .2, .1); limb(.4, .45, .55, .2, .1); return { M, N }; }
  const robed = v === 'robed' || v === 'winged';
  if (!broken) ell(0, .88, .1, .09);
  trap(.6, .8, .2, .16); // torso
  if (robed) trap(.02, .62, .34, .19); else { trap(.38, .62, .16, .19); limb(-.1, .4, -.14, .02, .07); limb(.1, .4, .16, .02, .07); }
  limb(-.18, .77, -.3, .5, .055); if (v === 'warrior') { limb(.18, .77, .42, .95, .055); limb(.42, .9, .42, 1, .03); } else if (!broken) limb(.18, .77, .28, .5, .055);
  if (v === 'winged') { fill((x, y) => { const ax = Math.abs(x); return ax > .18 && ax < .85 && y > .45 && y < .95 - (ax - .18) * .35 && y > .95 - (ax - .18) * 1.1 && (Math.floor((y * 20 + ax * 6)) % 3 || ax < .7); }); }
  if (v === 'warrior') limb(-.3, .5, -.3, .1, .04);
  trap(0, .05, .3, .3); return { M, N };
}
def('statue', { variants: ['robed', 'warrior', 'winged', 'idol', 'colossus_head', 'beast', 'lion', 'sphinx', 'griffin'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 18, 5, 2.5), { c, cam } = env, { M, N } = figureMask(p.variant || 'robed', q.seed, q.ruined), ramp = c.r(q.ramp);
    const pedH = p.variant === 'colossus_head' ? 0 : q.s * .22; if (pedH) box(env, { x: q.x, z: q.z, w: q.s * (['beast', 'lion', 'sphinx'].includes(p.variant) ? 1.3 : p.variant === 'griffin' ? .7 : .45), d: q.s * .45, y0: q.y, y1: q.y + pedH, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw });
    const [cx, by] = cam.project(q.x, q.y + pedH, q.z), hpx = (q.s - pedH) * cam.scale(q.z), wpx = hpx * (p.variant === 'beast' || p.variant === 'lion' || p.variant === 'sphinx' ? 1.8 : p.variant === 'griffin' ? 1.15 : p.variant === 'colossus_head' ? 1.05 : .9), side = Math.sign(env.lightX - cx) || 1, flip = ['beast', 'lion', 'sphinx', 'griffin'].includes(p.variant) && (p.yaw ?? 0) < 0 ? -1 : 1;
    const codeAt = (x, y) => { const mx = Math.floor(((x + .5 - cx) / (wpx / 2) * flip + 1) / 2 * N), my = Math.floor((1 - (by - y - .5) / hpx) * N); return mx >= 0 && my >= 0 && mx < N && my < N ? M[my * N + mx] : 0; }, at = (x, y) => codeAt(x, y) > 0;
    c.rect(cx - wpx / 2 - 1, by - hpx - 1, cx + wpx / 2 + 1, by, ramp, q.id, (x, y) => { if (!at(x, y)) return null;
      let l = x, rr = x; while (at(l - 1, y) && l > cx - wpx) l--; while (at(rr + 1, y) && rr < cx + wpx) rr++;
      const u = (rr === l) ? 0 : ((x - l) / (rr - l)) * 2 - 1; let v = lambert(env, [u * .9, .25, -Math.sqrt(Math.max(0, 1 - u * u))], .14, .92);
      if (env.back && u * side > .6) v = .85; if (!at(x, y - 1)) v += .1; if (!at(x, y + 1)) v -= .08;
      const code = codeAt(x, y); if (code === 2) v = v * .25; else if (code === 3) v += .16; else if (code === 4) v -= .12; if (code !== 2 && codeAt(x, y - 1) === 2) v -= .1; if (code !== 2 && codeAt(x, y + 1) === 2) v += .08;
      v += TEXTURES.rough_hewn((x - cx) / cam.scale(q.z), (by - y) / cam.scale(q.z), q.seed) * .35;
      if (p.state === 'cracked' && Math.abs(fbm(x * .2, y * .2, q.seed, 2) - .5) < .02) v -= .25; return env.haze(v, q.z); });
    if (p.state === 'overgrown') overgrow(env, q, cx - wpx, cx + wpx, by - hpx * .5, by + pedH * cam.scale(q.z));
  } });
def('arch', { variants: ['round', 'pointed', 'gate', 'portal', 'torii', 'broken', 'triumphal', 'aqueduct'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 25, 9, 7), { c, cam } = env, w = q.w, h = q.s, t = Math.max(.6, w * .16), depth = Math.max(.6, w * .2), v = p.variant || 'round', ramp = c.r(v === 'torii' ? 'accent' : q.ramp);
    if (v === 'aqueduct') {
      const piers = clamp(p.count ?? 5, 3, 10), span = w / piers;
      for (let i = 0; i < piers; i++) {
        const [x, z] = cam.rotate(q.x - w / 2 + span * (i + .5), q.z, q.x, q.z, q.yaw);
        box(env, { x, z, w: span * .35, d: depth * 2, y0: q.y, y1: q.y + h * .62, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + i, yaw: q.yaw });
        // arch ring between this pier and the next is suggested by a curved lintel
        if (i < piers - 1) {
          const [x2, z2] = cam.rotate(q.x - w / 2 + span * (i + 1), q.z, q.x, q.z, q.yaw);
          box(env, { x: (x + x2) / 2, z: (z + z2) / 2, w: span * .85, d: depth * 2, y0: q.y + h * .55, y1: q.y + h * .78, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw });
        }
      }
      box(env, { x: q.x, z: q.z, w: w + .4, d: depth * 2.2, y0: q.y + h * .75, y1: q.y + h, tex: q.tex, ramp: q.ramp, id: q.id, yaw: q.yaw });
      return;
    }
    if (v === 'triumphal') {
      box(env, { x: q.x, z: q.z, w: w + t * 2.4, d: depth * 2.4, y0: q.y + h, y1: q.y + h + h * .22, tex: q.tex, ramp: 'accent', id: q.id, seed: q.seed, yaw: q.yaw });
    }
    const inner = (u, y) => { const ix = w / 2 - t, sp = v === 'torii' ? h - t * 1.6 : h - t - ix; if (Math.abs(u) > ix) return false; if (y < sp) return true; if (v === 'torii') return y < h - t * 1.6;
      if (v === 'pointed') { const R = ix * 1.6; return Math.hypot(Math.abs(u) + (R - ix), y - sp) < R && y < sp + R * .9; } return Math.hypot(u, y - sp) < ix; };
    const solid = (u, y) => { if (v === 'torii') { if (y > h - t * .7) return Math.abs(u) < w / 2 + t * .8 - (y - (h - t * .7)) * .3; if (y > h - t * 1.8 && y < h - t * 1.2) return Math.abs(u) < w / 2 + t * .3; return Math.abs(Math.abs(u) - (w / 2 - t * .7)) < t * .45; }
      if (v === 'broken' && u > w * .1 && y > h * (.55 + .3 * hash2(Math.floor(u * 2), 1, q.seed))) return false; return y < h && !inner(u, y); };
    for (const [dz, back] of [[depth, true], [0, false]]) face(c, cam, [q.x - w / 2 - t, q.y, q.z + dz], [w + t * 2, 0, 0], [0, h + t, 0], ramp, q.id, (uu, vv) => {
      const u = uu * (w + t * 2) - w / 2 - t, y = vv * (h + t); if (!solid(u, y)) { if (!back && v === 'portal' && inner(u, y)) { const d = Math.hypot(u / (w / 2), (y - h * .45) / (h * .55)); return [c.r('glow'), clamp(1 - d * .6 + (hash2(Math.floor(uu * 30), Math.floor(vv * 30), 2) - .5) * .2)]; } return null; }
      if (back) return env.haze(.12, q.z);
      const voussoir = y > h - t - (w / 2 - t) && v !== 'torii' ? (Math.floor(Math.atan2(y - (h - t - (w / 2 - t)), u) * 6) % 2 ? .05 : -.05) : 0;
      return env.haze(lambert(env, [0, 0, -1], .25, .9) + (v === 'torii' ? 0 : TEXTURES[q.tex](u + 5, y, q.seed) * .8) + voussoir + (inner(u, y + .25) || inner(u + .25, y) || inner(u - .25, y) ? -.18 : 0), q.z); });
    if (v === 'portal') { const [cx, cy] = cam.project(q.x, q.y + h * .45, q.z); glowHalo(env, cx, cy, w * cam.scale(q.z), q.z, .5); }
    if (v === 'gate') { const ix = w / 2 - t; face(c, cam, [q.x - ix, q.y, q.z + depth * .5], [ix * 2, 0, 0], [0, h - t - ix, 0], c.r('metal'), q.id, (u, vv) => (Math.abs(((u * 9) % 1) - .5) < .12 || ((vv * 7) % 1) < .12) ? .3 : null); }
  } });
def('bridge', { variants: ['stone_arch', 'rope', 'iron_truss', 'wooden', 'ruined_span'], material: 'stone', role: 'support',
  draw(env, p) { const q = place(env, p, 60, 8, 80), { c, cam } = env, v = p.variant || 'stone_arch', x0 = q.x - q.w / 2, deck = q.y + q.s, ramp = c.r(v === 'iron_truss' ? 'metal' : v === 'wooden' || v === 'rope' ? 'wood' : q.ramp);
    if (v === 'rope') { const [ax, ay] = cam.project(x0, deck, q.z), [bx, by] = cam.project(x0 + q.w, deck, q.z), sag = q.w * .08 * cam.scale(q.z);
      for (let i = 0; i <= 60; i++) { const t = i / 60, x = lerp(ax, bx, t), y = lerp(ay, by, t) + Math.sin(Math.PI * t) * sag; c.line(x, y, x + (bx - ax) / 60, y, 2, ramp, q.id, (i % 3) ? .45 : .25);
        if (i % 3 === 0) c.line(x, y, x, y - 1.4 * cam.scale(q.z), 1, c.r('wood'), q.id, .35); }
      for (const off of [1.4]) c.line(ax, ay - off * cam.scale(q.z), bx, by - off * cam.scale(q.z), 1, ramp, q.id, .3); return; }
    const spans = clamp(p.count ?? 3, 1, 9), sw = q.w / spans;
    face(c, cam, [x0, q.y - 20, q.z], [q.w, 0, 0], [0, q.s + 20 + 1.2, 0], ramp, q.id, (u, vv) => { const X = u * q.w, Y = vv * (q.s + 21.2) - 20 + q.y, local = (X % sw) - sw / 2, span = Math.floor(X / sw);
      if (v === 'ruined_span' && span === Math.floor(spans / 2) && Y > deck - q.s * .6 * hash2(Math.floor(X), 1, q.seed)) return null;
      if (Y > deck + .2) { if (v === 'iron_truss') return null; return Math.floor(X / .6) % 2 ? null : env.haze(.55, q.z); }
      if (Y > deck - 1) return env.haze(lambert(env, [0, 0, -1], .25, .85) + (Y > deck - .3 ? .1 : 0), q.z);
      if (v === 'iron_truss') { const ph = (X / 4) % 1, yy = (deck - Y) / 4; return Y > deck - 4 && (Math.abs(ph - yy) < .06 || Math.abs(1 - ph - yy) < .06 || yy > .95) ? env.haze(.4, q.z) : (Math.abs(local) < .4 ? env.haze(.3, q.z) : null); }
      if (v === 'wooden') return Math.abs(local) < .4 || (Math.abs(((deck - Y) % 3) - 1.5) < .2 && Math.abs(Math.abs(local) - ((deck - Y) % 3) * .5) < .3) ? env.haze(.35, q.z) : null;
      const ar = sw / 2 - Math.max(.8, sw * .1), spring = deck - 1 - ar * .9; if (Math.abs(local) < ar && (Y < spring || Math.hypot(local, (Y - spring) * 1.1) < ar)) return null;
      return env.haze(lambert(env, [0, 0, -1], .2, .8) + TEXTURES.ashlar(X, Y, q.seed) + (Math.abs(local) < ar + .3 && Y < spring + ar * 1.05 ? -.12 : 0), q.z); });
  } });
def('wall_run', { variants: ['curtain', 'ruin_wall', 'palisade', 'city_wall', 'hedge', 'terrace'], material: 'stone', role: 'support',
  draw(env, p) {
    if (p.variant === 'terrace') { // broken terrace walls stepping down a slope: three short, offset runs with gaps, nearest lowest
      const z0 = clamp(p.distance ?? 30, 3, 3000), w0 = clamp(p.width ?? 30, 2, 2000), x0 = p.x ?? .5;
      for (let k = 2; k >= 0; k--) PARTS.wall_run.draw(env, { ...p, variant: 'ruin_wall', gaps: true, distance: z0 * (1 + k * .55), width: w0 * (.55 + k * .18), x: clamp(x0 + (k % 2 ? .14 : -.1) * (k ? 1 : 0), 0, 1), size: (p.size ?? 1.6) * (1 + k * .25), seed: (p.seed || 1) + k * 13 });
      return; } const q = place(env, p, 40, 5, 60), { c, cam } = env, v = p.variant || 'curtain', ramp = c.r(v === 'palisade' ? 'wood' : v === 'hedge' ? 'foliage' : q.ramp);
    face(c, cam, [q.x - q.w / 2, q.y, q.z], [q.w, 0, 0], [0, q.s * 1.15, 0], ramp, q.id, (u, vv) => { const X = u * q.w, Y = vv * q.s * 1.15;
      if (v === 'palisade') { const k = Math.floor(X / .35), f = (X / .35) % 1, top = q.s * (.92 + hash2(k, 1, q.seed) * .12) - Math.abs(f - .5) * .5; return Y > top ? null : env.haze(.25 + (f - .5) * Math.sign(env.lightX - W / 2) * .4 + (f < .1 ? -.15 : 0), q.z); }
      if (v === 'hedge') { const top = q.s * (1 + (fbm(X * .7, 1, q.seed, 3) - .5) * .25); return Y > top ? null : env.haze(.32 + (hash2(Math.floor(X * 4), Math.floor(Y * 4), q.seed) > .7 ? .15 : 0) + (Y / q.s) * .2, q.z); }
      let top = q.s; if (v === 'curtain' || v === 'city_wall') { if (Y > q.s && Math.floor(X / (q.s * .18)) % 2) return null; top = q.s * 1.15; } else top = q.s * (.45 + .6 * fbm(X * .15, 1, q.seed, 3));
      if (p.gaps && fbm(X * .09, 3, q.seed + 5, 2) > .6) return null;
      if (Y > top) return null; return env.haze(lambert(env, [0, 0, -1], .2, .85) + TEXTURES[q.tex](X, Y, q.seed) + (Y > top - .25 ? .1 : 0) - (Y < .4 ? .1 : 0), q.z); });
    if (v === 'city_wall') for (let i = 0; i <= 2; i++) cylinder(env, { x: q.x - q.w / 2 + q.w * i / 2, z: q.z - .5, y0: q.y, y1: q.y + q.s * 1.5, r: q.s * .25, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + i });
    if (p.state === 'overgrown' || v === 'ruin_wall') { const [ax, ay] = cam.project(q.x - q.w / 2, q.y, q.z), [bx] = cam.project(q.x + q.w / 2, q.y, q.z); overgrow(env, q, ax, bx, ay - q.s * cam.scale(q.z), ay + 1); }
  } });
def('fence', { variants: ['picket', 'rail', 'iron', 'barbed', 'stake'], material: 'wood', role: 'detail',
  draw(env, p) { const q = place(env, p, 8, 1.2, 12), { c, cam } = env, v = p.variant || 'rail', ramp = c.r(v === 'iron' || v === 'barbed' ? 'metal' : 'wood'), along = p.facing === 'along';
    const pt = t => along ? [q.x, q.z + t * q.w] : [q.x - q.w / 2 + t * q.w, q.z], step = v === 'picket' ? .32 : v === 'iron' ? .25 : 1.6, n = Math.ceil(q.w / step / (v === 'picket' ? 1 : 1));
    const posts = []; for (let i = 0; i <= n; i++) { const [x, z] = pt(i / n); posts.push([x, z]); } if (along) posts.reverse();
    const railYs = v === 'picket' ? [.35, .8] : v === 'iron' ? [.15, .9] : v === 'barbed' ? [.4, .7, 1] : [.4, .8];
    for (const ry of railYs) for (let i = 0; i + 1 < posts.length; i++) { const [a, b] = [posts[i], posts[i + 1]], A = cam.project(a[0], q.y + q.s * ry, a[1]), B = cam.project(b[0], q.y + q.s * ry, b[1]); c.line(A[0], A[1], B[0], B[1], Math.max(1, .08 * cam.scale(Math.min(a[1], b[1]))), ramp, c.owner(Math.min(a[1], b[1]), depthOutline(a[1]), depthTech(a[1])), v === 'barbed' ? (t) => ((t * 12) % 1 < .2 ? .7 : .35) : .45); }
    for (const [x, z] of posts) { const [px, py] = cam.project(x, q.y, z), [, ty] = cam.project(x, q.y + q.s * (v === 'stake' ? 1.2 : 1), z), wd = Math.max(1, (v === 'picket' ? .08 : v === 'iron' ? .03 : .12) * cam.scale(z)), id = c.owner(z, depthOutline(z), depthTech(z));
      c.rect(px - wd / 2, ty, px + wd / 2 + .5, py, ramp, id, (xx) => env.haze(clamp(.35 + ((xx + .5 - px) / wd) * Math.sign(env.lightX - px) * .4), z));
      if (v === 'picket' || v === 'iron' || v === 'stake') c.poly([[px - wd / 2, ty], [px + .25, ty - wd], [px + wd / 2 + .5, ty]], ramp, id, v === 'iron' ? .6 : .5); }
  } });
def('house', { variants: ['cottage', 'adobe', 'hut', 'tent', 'townhouse', 'hab', 'shack', 'longhouse', 'palazzo', 'loggia', 'false_front', 'courtyard', 'basilica'], material: 'wood', role: 'detail',
  draw(env, p) { const q = place(env, p, 30, 5, 7), { c, cam } = env, v = p.variant || 'cottage', lit = { every: 1.6, rowEvery: 2.6, w: .35, h: .4, start: .9, lit: p.state === 'dark' ? 0 : .5, top: .4 };
    if (v === 'hut') { cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + q.s * .5, r: q.w / 2, tex: 'adobe', ramp: 'ground', id: q.id }); cone(env, { x: q.x, z: q.z, y0: q.y + q.s * .45, h: q.s * .6, r: q.w * .62, ramp: 'foliage', id: q.id, shingles: true }); return; }
    if (v === 'tent') { gable(env, { x: q.x, z: q.z, w: q.w, d: q.w * 1.3, y0: q.y, h: q.s, ramp: 'cloth', id: q.id, yaw: q.yaw }); return; }
    if (v === 'hab') { dome(env, { x: q.x, z: q.z, y0: q.y, r: q.w / 2, h: q.s, ramp: 'metal', id: q.id, ribs: true }); return; }
    if (v === 'loggia') {
      const wallH = q.s * .7;
      box(env, { x: q.x, z: q.z + q.w * .15, w: q.w, d: q.w * .55, y0: q.y, y1: q.y + wallH, tex: 'plaster', ramp: 'stone', id: q.id, seed: q.seed, yaw: q.yaw, windows: lit });
      const n = 3; for (let i = 0; i < n; i++) {
        const [x, z] = cam.rotate(q.x - q.w / 2 + q.w * (i + .5) / n, q.z - q.w * .2, q.x, q.z, q.yaw);
        classicalColumn(env, { x, z, y0: q.y, y1: q.y + wallH * .55, r: q.w * .05, order: 'doric', flutes: 6, ramp: q.ramp, id: q.id, seed: q.seed + i, yaw: q.yaw, tex: 'ashlar', baseY: q.y });
      }
      box(env, { x: q.x, z: q.z, w: q.w + .3, d: q.w * .9, y0: q.y + wallH * .55, y1: q.y + wallH * .7, tex: 'ashlar', ramp: 'stone', id: q.id, yaw: q.yaw });
      gable(env, { x: q.x, z: q.z, w: q.w, d: q.w * .8, y0: q.y + wallH, h: q.s * .3, ramp: 'wood', id: q.id, yaw: q.yaw });
      return;
    }
    if (v === 'courtyard') {
      const wallH = q.s * .7, d = q.w * 1.1, wing = q.w * .28;
      box(env, { x: q.x, z: q.z + d * .25, w: q.w, d: d * .35, y0: q.y, y1: q.y + wallH, tex: 'plaster', ramp: 'stone', id: q.id, seed: q.seed, yaw: q.yaw, windows: lit });
      const [xl, zl] = cam.rotate(q.x - q.w / 2 + wing / 2, q.z - d * .1, q.x, q.z, q.yaw);
      const [xr, zr] = cam.rotate(q.x + q.w / 2 - wing / 2, q.z - d * .1, q.x, q.z, q.yaw);
      box(env, { x: xl, z: zl, w: wing, d: d * .8, y0: q.y, y1: q.y + wallH * .85, tex: 'plaster', ramp: 'stone', id: q.id, seed: q.seed, yaw: q.yaw, windows: lit });
      box(env, { x: xr, z: zr, w: wing, d: d * .8, y0: q.y, y1: q.y + wallH * .85, tex: 'plaster', ramp: 'stone', id: q.id, seed: q.seed, yaw: q.yaw, windows: lit });
      gable(env, { x: q.x, z: q.z + d * .25, w: q.w, d: d * .35, y0: q.y + wallH, h: q.s * .28, ramp: 'wood', id: q.id, yaw: q.yaw });
      return;
    }
    if (v === 'basilica') {
      const wallH = q.s * .7, nave = q.w * 1.6;
      box(env, { x: q.x, z: q.z, w: q.w, d: nave, y0: q.y, y1: q.y + wallH, tex: 'ashlar', ramp: 'stone', id: q.id, seed: q.seed, yaw: q.yaw, windows: { every: 2.2, rowEvery: 3, w: .4, h: .9, start: 1.4, lit: .4, top: .5 }, door: { w: 1.2, h: 2.4 } });
      gable(env, { x: q.x, z: q.z, w: q.w, d: nave, y0: q.y + wallH, h: q.s * .4, ramp: 'stone', id: q.id, yaw: q.yaw });
      const [ax, az] = cam.rotate(q.x, q.z + nave * .45, q.x, q.z, q.yaw);
      cylinder(env, { x: ax, z: az, y0: q.y, y1: q.y + wallH, r: q.w * .28, ramp: 'stone', id: q.id, seed: q.seed, flutes: 0 });
      dome(env, { x: ax, z: az, y0: q.y + wallH, r: q.w * .3, h: q.s * .35, ramp: 'stone', id: q.id });
      return;
    }
    const wallH = v === 'townhouse' || v === 'palazzo' || v === 'false_front' ? q.s * .8 : v === 'adobe' ? q.s : q.s * .55;
    const tex = v === 'cottage' ? 'timber' : v === 'adobe' ? 'adobe' : v === 'townhouse' || v === 'palazzo' ? 'brick' : v === 'shack' || v === 'false_front' ? 'wood' : 'wood';
    const depth = v === 'longhouse' ? q.w * 2 : q.w * .8;
    const palazzoWin = v === 'palazzo' ? { every: 1.4, rowEvery: 2.1, w: .38, h: .55, start: .8, lit: p.state === 'dark' ? 0 : .45, top: .35 } : lit;
    box(env, { x: q.x, z: q.z, w: q.w, d: depth, y0: q.y, y1: q.y + wallH, tex, ramp: v === 'adobe' ? (/desert|grave|western|prehistoric/.test(env.plan?.genre || '') ? 'ground' : 'stone') : v === 'townhouse' || v === 'palazzo' ? 'stone' : v === 'cottage' ? 'cloud' : q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, windows: palazzoWin, door: { w: .9, h: 1.9 } });
    if (v === 'palazzo') box(env, { x: q.x, z: q.z, w: q.w + .35, d: depth + .25, y0: q.y + wallH, y1: q.y + wallH + q.s * .12, tex: 'ashlar', ramp: 'stone', id: q.id, yaw: q.yaw });
    if (v === 'false_front') {
      box(env, { x: q.x, z: q.z - depth * .42, w: q.w + .3, d: .35, y0: q.y, y1: q.y + q.s * 1.15, tex: 'wood', ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, windows: lit, door: { w: .9, h: 1.9 } });
    }
    if (v === 'adobe') { box(env, { x: q.x, z: q.z, w: q.w + .2, d: q.w * .8 + .2, y0: q.y + wallH, y1: q.y + wallH + .3, tex: 'adobe', ramp: 'ground', id: q.id, yaw: q.yaw }); return; }
    if (v !== 'palazzo') gable(env, { x: q.x, z: q.z, w: q.w, d: depth, y0: q.y + wallH, h: q.s - wallH + (v === 'townhouse' || v === 'false_front' ? q.s * .3 : 0), ramp: v === 'shack' ? 'metal' : 'wood', id: q.id, yaw: q.yaw });
    if (v === 'cottage' || v === 'townhouse') { const [x, z] = cam.rotate(q.x + q.w * .25, q.z, q.x, q.z, q.yaw); box(env, { x, z, w: .6, d: .6, y0: q.y + wallH, y1: q.y + q.s * 1.05, tex: 'brick', ramp: 'stone', id: q.id, yaw: q.yaw }); }
  } });

def('hill_town', { variants: ['ridge', 'cliff', 'slope', 'walled'], material: 'stone', role: 'subject',
  draw(env, p) {
    const size = p.size ?? 28, width = p.width ?? Math.max(size * 2.3, 56);
    const q = place(env, { ...p, size, width }, 42, size, width), { c, cam } = env, v = p.variant || 'ridge';
    const n = clamp(p.count ?? 22, 8, 36), span = q.w, crestX = q.x, crestZ = q.z;
    const rows = v === 'cliff' ? 5 : 4, depth = Math.max(18, q.s * .7);
    const land = (x, z, ww, dd) => footingY(env, x, z, ww || 0, dd || 0, q.yaw);
    // houses climb the drawn ridge (the same height function as the ground), footings down to the surface
    let k = 0;
    for (let row = 0; row < rows; row++) {
      const tRow = row / (rows - 1);
      const z = v === 'cliff' ? crestZ + (1 - tRow) * depth * .45 : crestZ - (1 - tRow) * depth;
      const nRow = Math.max(3, Math.round((n / rows) * (row === rows - 1 ? .75 : 1.15)));
      for (let i = 0; i < nRow; i++, k++) {
        const u = nRow <= 1 ? .5 : i / (nRow - 1), jitter = hash2(k, 1, q.seed) - .5;
        if (row === rows - 1 && Math.abs(u - .5) < .16) continue; // leave the crest for the church and tower
        const x = crestX + (u - .5) * span * (.72 + tRow * .26) + jitter * span * .05;
        const hw = (3.4 + hash2(k, 3, q.seed) * 3.0) * Math.max(.85, q.w / 56);
        const hh = (6.2 + hash2(k, 4, q.seed) * 7.0) * Math.max(.85, q.s / 28);
        const gy = land(x, z, hw, hw * .85);
        const tex = hash2(k, 5, q.seed) > .65 ? 'plaster' : 'ashlar';
        box(env, { x, z, w: hw, d: hw * .85, y0: gy, y1: gy + hh * .72, tex, ramp: 'stone', id: q.id, seed: q.seed + k, yaw: q.yaw, windows: { every: 1.4, rowEvery: 1.7, w: .32, h: .38, start: .55, lit: .45, top: .22 } });
        gable(env, { x, z, w: hw, d: hw * .85, y0: gy + hh * .72, h: hh * .38, ramp: hash2(k, 6, q.seed) > .5 ? 'wood' : 'cloth', id: q.id, yaw: q.yaw });
      }
    }
    const id = q.id, crestY = land(crestX, crestZ, 6, 7);
    if (v === 'walled') {
      const segs = 6, ww = span * .85 / segs;
      for (let i = 0; i < segs; i++) {
        const u = (i + .5) / segs - .5;
        const [wx, wz] = cam.rotate(crestX + u * span * .85, crestZ + 3, crestX, crestZ, q.yaw);
        const wy = land(wx, wz, ww, 1.6);
        box(env, { x: wx, z: wz, w: ww * 1.08, d: 1.6, y0: wy, y1: wy + Math.max(5, q.s * .4), tex: 'ashlar', ramp: 'stone', id, seed: q.seed + i, yaw: q.yaw, crenel: 1.1 });
      }
    }
    const chW = 5.6 * Math.max(.85, q.s / 28), chH = q.s * .72, chY = land(crestX, crestZ, chW, chW * 1.15);
    box(env, { x: crestX, z: crestZ, w: chW, d: chW * 1.15, y0: chY, y1: chY + chH, tex: 'ashlar', ramp: 'stone', id, seed: q.seed + 40, yaw: q.yaw, windows: { every: 1.8, rowEvery: 2.2, w: .4, h: .55, start: .9, lit: .55, top: .3 }, door: { w: 1.1, h: 2.4 } });
    gable(env, { x: crestX, z: crestZ, w: chW * 1.08, d: chW * 1.15, y0: chY + chH, h: chW * .7, ramp: 'stone', id, yaw: q.yaw });
    const [tx, tz] = cam.rotate(crestX + chW * .55, crestZ - .6, crestX, crestZ, q.yaw);
    const twH = q.s * 1.15, twY = land(tx, tz, chW * .42, chW * .42);
    box(env, { x: tx, z: tz, w: chW * .42, d: chW * .42, y0: twY, y1: twY + twH, tex: 'ashlar', ramp: 'stone', id, seed: q.seed + 41, yaw: q.yaw, windows: { every: 1.2, rowEvery: 2.4, w: .28, h: .4, start: 1.2, lit: .5, top: .25 } });
    box(env, { x: tx, z: tz, w: chW * .55, d: chW * .55, y0: twY + twH, y1: twY + twH + chW * .22, tex: 'ashlar', ramp: 'accent', id, yaw: q.yaw });
    box(env, { x: tx, z: tz, w: .45, d: .45, y0: twY + twH + chW * .22, y1: twY + twH + chW * .7, tex: 'ashlar', ramp: 'accent', id, yaw: q.yaw });
  } });
const SKYLINES = ['classical', 'medieval', 'modern', 'future', 'industrial', 'ruined', 'organic', 'desert_town'];
def('skyline', { variants: SKYLINES, material: 'far', role: 'backdrop',
  draw(env, p) { const { c, cam } = env, v = p.variant || 'modern', z0 = clamp(p.distance ?? 400, 30, 6000), n = clamp(p.count ?? 24, 3, 80), span = clamp(p.width ?? z0 * 1.6, 10, 20000), hMax = clamp(p.size ?? z0 * (v === 'modern' || v === 'future' || v === 'industrial' ? .25 : v === 'desert_town' ? .2 : .16), 2, 3000), r = rng(p.seed || 4), cx = cam.worldX(p.x ?? .5, z0);
    const blds = []; if (v === 'organic') for (let i = 0; i < n; i++) blds.push({ x: cx + (r() - .5) * span, z: z0 * (.8 + r() * .5), h: hMax * (.25 + r() ** 1.6 * .75), w: hMax * (.12 + r() * .18), k: i });
    else { // a continuous city wall: buildings packed edge to edge in two staggered rows, a few tall towers breaking the line
      let k = 0; for (const row of [0, 1]) { let x = cx - span / 2; const wMul = row ? .8 : 1; while (x < cx + span / 2 && k < 140) { const w = hMax * (.1 + r() * .16) * wMul, tall = r() < .14 ? 1 : 0;
        blds.push({ x: x + w / 2, z: z0 * (row ? 1.12 + r() * .1 : .92 + r() * .1), h: hMax * (tall ? .75 + r() * .25 : (row ? .45 : .25) + r() ** 1.5 * .45) * (v === 'medieval' ? (tall ? .7 : .42) : 1), w: v === 'medieval' ? (tall ? w * .6 : w * 1.25) : w, tall: !!tall, k: k++ }); x += w * (.7 + r() * .45); } } }
    if (v === 'desert_town') { // low flat-roofed houses, clustered domes and slender minarets
      const ramp = p.material && p.material !== 'far' ? p.material : 'stone', list = blds.splice(0).filter(b => b.h > 0).map(b => ({ ...b, h: b.h * (.45 + hash2(b.k, 9, 3) * .4) }));
      list.sort((a, b) => b.z - a.z);
      for (const b of list) { const id = c.owner(b.z, depthOutline(b.z), depthTech(b.z)), seed = (p.seed || 4) * 31 + b.k, kind = b.k % 13 === 5 ? 'minaret' : b.k % 2 === 0 ? 'dome' : 'house';
        const gy = footingY(env, b.x, b.z, b.w, b.w * .8, 0);
        if (kind === 'minaret') { const r0 = Math.max(b.w * .2, 1.6 / cam.scale(b.z)), H1 = hMax * (.75 + hash2(b.k, 2, 1) * .4); cylinder(env, { x: b.x, z: b.z, y0: gy, y1: gy + H1, r: r0, ramp, id }); box(env, { x: b.x, z: b.z, w: r0 * 3.2, d: r0 * 3.2, y0: gy + H1 * .78, y1: gy + H1 * .8, tex: 'plaster', ramp, id, seed });
          cylinder(env, { x: b.x, z: b.z, y0: gy + H1, y1: gy + H1 * 1.08, r: r0 * .8, ramp, id }); dome(env, { x: b.x, z: b.z, y0: gy + H1 * 1.08, r: r0 * 1.1, h: r0 * 1.2, ramp: hash2(b.k, 4, 2) > .5 ? 'accent' : ramp, id, onion: true }); continue; }
        box(env, { x: b.x, z: b.z, w: b.w, d: b.w * .8, y0: gy, y1: gy + b.h, tex: 'adobe', ramp, id, seed, yaw: cam.yaw || 0, crenel: b.k % 4 === 1 ? b.w * .08 : 0, windows: { every: Math.max(1.5, b.w / 3), rowEvery: Math.max(2.5, b.h / 2.5), w: .35, h: .5, start: 1, lit: p.state === 'dark' ? .05 : .2, top: .4, ramp: 'glow' } });
        if (kind === 'dome') { const big = hash2(b.k, 5, 3) > .6; if (big) cylinder(env, { x: b.x, z: b.z, y0: gy + b.h, y1: gy + b.h + b.w * .12, r: b.w * .34, ramp, id }); dome(env, { x: b.x, z: b.z, y0: gy + b.h + (big ? b.w * .12 : 0), r: b.w * (big ? .5 : .38), h: b.w * (big ? .62 : .4), ramp: hash2(b.k, 6, 1) > .55 ? 'accent' : ramp, id, onion: big && hash2(b.k, 7, 1) > .4, ribs: big }); } }
      return; }
    blds.sort((a, b) => b.z - a.z);
    for (const b of blds) { const id = c.owner(b.z, depthOutline(b.z), depthTech(b.z)), seed = (p.seed || 4) * 31 + b.k, tex = v === 'modern' || v === 'future' ? 'glass' : v === 'industrial' ? 'brick' : v === 'organic' ? 'root_woven' : v === 'medieval' ? ['ashlar', 'timber', 'plaster'][b.k % 3] : 'ashlar';
      const ramp = p.material || (v === 'medieval' && z0 < 900 ? 'stone' : 'far'), ruin = v === 'ruined' ? ruinProfile(seed, b.h * .3) : null;
      const gy = footingY(env, b.x, b.z, b.w, b.w * .8, 0);
      if (v === 'future' && b.k % 3 === 0) { cylinder(env, { x: b.x, z: b.z, y0: gy, y1: gy + b.h * .8, r: b.w * .35, ramp, id, windows: 3 }); cone(env, { x: b.x, z: b.z, y0: gy + b.h * .8, h: b.h * .4, r: b.w * .35, ramp, id }); continue; }
      box(env, { x: b.x, z: b.z, w: b.w, d: b.w * .8, y0: gy, y1: gy + b.h, tex, ramp, id, seed, yaw: v === 'medieval' ? (cam.yaw || 0) : (cam.yaw || 0) + (hash2(b.k, 1, seed) > .5 ? .2 : 0), ruin, crenel: 0, windows: { every: Math.max(1.2, b.w / 6), rowEvery: Math.max(2, b.h / 14), w: .4, h: .45, start: 1, lit: v === 'ruined' ? 0 : p.state === 'dark' ? .05 : v === 'future' ? .55 : v === 'medieval' ? .08 : .35, top: .4, ramp: v === 'future' ? 'accent' : 'glow', ...(v === 'medieval' ? { every: Math.max(1.8, b.w / 3), rowEvery: Math.max(3, b.h / 4), w: .3, h: .4 } : {}) } });
      const [tx, ty] = cam.project(b.x, gy + b.h, b.z), s = cam.scale(b.z);
      if (v === 'classical' && b.k % 3 === 0) dome(env, { x: b.x, z: b.z, y0: gy + b.h, r: b.w * .35, h: b.w * .35, ramp, id, ribs: true });
      if (v === 'medieval' && !b.tall) gable(env, { x: b.x, z: b.z, w: b.w, d: b.w * .8, y0: gy + b.h, h: b.w * (.7 + hash2(b.k, 3, 5) * .5), ramp: b.k % 3 === 0 ? 'wood' : 'cloth', id, yaw: cam.yaw || 0 });
      if (v === 'medieval' && b.tall) cone(env, { x: b.x, z: b.z, y0: gy + b.h, h: b.w * 2.6, r: b.w * .55, ramp: 'metal', id, shingles: true });
      if ((v === 'modern' || v === 'future') && b.k % 4 === 0) { c.line(tx, ty, tx, ty - b.h * .2 * s, 1, c.r('metal'), id, .4); c.put(tx, ty - b.h * .2 * s - 1, c.r('accent'), 1, id); }
      if (v === 'industrial' && b.k % 3 === 0) { const ch = b.h * .5 * s; c.rect(tx - Math.max(1, b.w * .06 * s), ty - ch, tx + Math.max(1, b.w * .06 * s), ty, c.r(ramp), id, .3); for (let k = 0; k < 6; k++) c.ellipse(tx + k * 3 * s / s + k * 2, ty - ch - k * 4, 3 + k, 2 + k * .6, c.r('cloud'), c.owner(b.z - 1, 0, TECH.dither), (u, vv) => .45 - vv * .1 - k * .03); }
      if (v === 'organic' && b.k % 2 === 0) dome(env, { x: b.x, z: b.z, y0: gy + b.h, r: b.w * .6, h: b.w * .5, ramp: 'foliage', id }); } } });
// ---------- vehicles, ships, props, light sources ----------
function flame(env, cx, cy, h, id, seed) { // outer tongues in the accent ramp, a hot core in the glow ramp
  const { c } = env, g = c.r('glow'), a = c.r('accent'), w = h * .42;
  c.rect(cx - w - 2, cy - h * 1.2 - 1, cx + w + 2, cy + 1, g, id, (x, y) => { const t = (cy - y) / h; if (t < 0 || t > 1.2) return null;
    const dx = x + .5 - cx - Math.sin(t * 5 + seed) * w * .18 * t, tongue = Math.sin(dx / Math.max(1, w) * 7 + seed + t * 3) * .5 + .5;
    const half = w * Math.sin(Math.PI * clamp(t * .85 + .12)) ** .8 * (1 - t * .55) * (t > .55 ? .55 + tongue * .6 : 1) + (vnoise(x * .7, y * .5 + seed, seed) - .5) * 1.2;
    const u = Math.abs(dx) / Math.max(.6, half); if (u > 1) return null;
    if (u < .45 && t < .55) return [g, 1]; if (u < .75 && t < .8) return [g, .78 - t * .15]; return [a, clamp(.85 - t * .3)]; }); }
function crystalCluster(env, sx, sy, R, ramp, id, seed) { const { c } = env, r = rng(seed * 5 + 1), n = 3 + (r() * 4 | 0), side = Math.sign(env.lightX - sx) || 1;
  const shards = []; for (let i = 0; i < n; i++) shards.push({ a: (r() - .5) * 1.3, h: R * (.5 + r() * .9), w: R * (.14 + r() * .12), o: (r() - .5) * R * .7 }); shards.sort((a, b) => a.h - b.h);
  for (const s of shards) { const bx = sx + s.o, ca = Math.sin(s.a), sa = Math.cos(s.a), tipx = bx + ca * s.h, tipy = sy - sa * s.h, nx = sa * s.w, ny = ca * s.w * .4;
    const shoulder = .78, mx = bx + ca * s.h * shoulder, my = sy - sa * s.h * shoulder;
    c.poly([[bx - nx, sy + ny], [mx - nx, my + ny], [tipx, tipy], [bx, sy]], ramp, id, (x, y) => side < 0 ? .78 + (hash2(x, y, 1) > .9 ? .2 : 0) : .4);
    c.poly([[bx, sy], [tipx, tipy], [mx + nx, my - ny], [bx + nx, sy - ny]], ramp, id, (x, y) => side > 0 ? .78 + (hash2(x, y, 1) > .9 ? .2 : 0) : .4);
    c.line(bx, sy, tipx, tipy, 1, ramp, id, .97); }
  glowHalo(env, sx, sy - R * .4, R * 1.5, c.owners[id]?.depth ?? 10, .35); }
def('crystal', { variants: ['cluster', 'spire', 'floating', 'geode'], material: 'glow', role: 'detail',
  draw(env, p) { const q = place(env, p, 8, 1.5, 1), { c, cam } = env, n = clamp(p.count ?? 1, 1, 20), r = rng(q.seed);
    for (let i = 0; i < n; i++) { const z = Math.max(1, q.z + (n > 1 ? (r() - .5) * q.w : 0)), x = q.x + (n > 1 ? (r() - .5) * q.w * 2 : 0), [sx, sy] = cam.project(x, q.y + (p.variant === 'floating' ? q.s * (1 + r()) : 0), z);
      crystalCluster(env, sx, sy, q.s * (p.variant === 'spire' ? 2 : 1) * cam.scale(z) * (.7 + r() * .6), c.r(q.ramp), c.owner(z, depthOutline(z), depthTech(z)), q.seed + i); } } });
// Sailing ships in broadside profile: stepped hull with wales and gunports, stacked square sails on yards,
// a lateen mizzen, jibs to the bowsprit, shrouds and stays, pennants. Longships get a striped sail, shields and oars.
function sailingShip(env, q, v, cx, wl, s, L, dir) {
  const { c } = env, wood = c.r('wood'), cloth = c.r('cloth'), acc = c.r('accent'), glow = c.r('glow'), id = q.id, side = Math.sign(env.lightX - cx) || 1, hz = val => env.haze(clamp(val), q.z);
  const X = u => cx + u * L / 2 * dir, long = v === 'longship', row = v === 'rowboat', wreck = v === 'wreck';
  const hh = Math.max(2, L * (long ? .08 : row ? .14 : .125)), rail = Math.max(1, Math.round(hh * .12));
  // hull outline (u from stern -1 to bow +1)
  let top;
  if (long) top = [[-1.08, wl - hh * 2.4], [-1, wl - hh * 1.7], [-.8, wl - hh * 1.05], [.8, wl - hh * 1.05], [1, wl - hh * 1.7], [1.08, wl - hh * 2.4], [1.02, wl - hh * 2.5]];
  else if (row) top = [[-1, wl - hh * 1.2], [0, wl - hh * .9], [1.05, wl - hh * 1.4]];
  else top = [[-1, wl - hh * 2.05], [-.72, wl - hh * 2.05], [-.72, wl - hh * 1.6], [-.36, wl - hh * 1.6], [-.36, wl - hh * 1.05], [.56, wl - hh * 1.05], [.56, wl - hh * 1.38], [.92, wl - hh * 1.38], [1.08, wl - hh * 1.2]];
  const bot = long ? [[.92, wl + .5], [-.92, wl + .5]] : row ? [[.85, wl + .5], [-.92, wl + .5]] : [[1.02, wl - hh * .2], [.86, wl + .5], [-.88, wl + .5], [-1.03, wl - hh * .5]];
  const hullPts = [...top, ...bot].map(([u, y]) => [X(u), y]);
  const topAt = x => { const u = (x - cx) / (L / 2) * dir; let y = top[0][1]; for (let i = 0; i < top.length - 1; i++) { const [a, ya] = top[i], [b, yb] = top[i + 1]; if (u >= Math.min(a, b) && u <= Math.max(a, b)) { y = b === a ? Math.min(ya, yb) : lerp(ya, yb, (u - a) / (b - a)); break; } } return y; };
  const waist = wl - hh * 1.05, wale1 = wl - hh * .5, ports = wl - hh * .82;
  c.poly(hullPts, wood, id, (x, y) => {
    if (wreck && fbm(x * .25, y * .25, q.seed, 2) > .66 && y > waist) return [wood, .03];
    const u = (x - cx) / (L / 2) * dir, t = clamp((y - waist) / (wl - waist)), ty = topAt(x);
    let val = .5 - t * .28 + (((y - ty) | 0) % 2 ? .03 : -.03) + (u * side * dir > 0 ? .04 : -.02);
    if (y - ty < rail) return [acc, hz(.62 - (y - ty) * .1)];
    if (!long && !row && Math.abs(y - wale1) < Math.max(.6, hh * .07)) val = .12;
    if (!long && !row && Math.abs(y - waist - 1) < Math.max(.6, hh * .06) && u > -.36) return [acc, hz(.55)];
    if (!long && !row && Math.abs(y - ports) < hh * .1 && u > -.8 && u < .86) { const cell = (Math.abs(x - cx) / Math.max(3, L * .06)) % 1; if (cell > .35 && cell < .65) return [wood, hz(.05)]; }
    if (!long && !row && u < -.86 && y < wl - hh * 1.15 && y > wl - hh * 1.9 && ((y | 0) % 3) && ((x | 0) % 3)) return [glow, hz(.7)];
    if (long && y - ty < hh * .5 && Math.abs(u) < .76) { const cell = ((x - cx) / Math.max(2.5, hh * .55)) % 1, k = Math.floor((x - cx) / Math.max(2.5, hh * .55)); if (Math.abs(cell - .5) < .42) return [k % 2 ? acc : cloth, hz(.55 - Math.abs(cell - .5))]; }
    if (y > wl - 1.2) val = .1;
    return hz(val); });
  if (long) { for (const e of [-1, 1]) { const tx = X(1.06 * e), ty = wl - hh * 2.5; c.ellipse(tx + e * dir * hh * .2, ty, hh * .35, hh * .22, wood, id, (u2, v2) => hz(.5 - v2 * .2)); }
    for (let i = 0; i < 9; i++) { const ox = X(-.65 + i * .16); c.line(ox, wl - hh * .9, ox - dir * hh * .9, wl + hh * .6, 1, wood, id, .3); } }
  // foam at the waterline and a broken reflection
  c.rect(X(-1) - 2 * dir, wl, X(1.1) + 2 * dir, wl + 2, c.r('water'), c.owner(q.z - .2, 0, TECH.dither), (x, y) => { const lo = Math.min(X(-1.02), X(1.1)), hi = Math.max(X(-1.02), X(1.1)); if (x < lo || x > hi) return null; return hash2(x, y, 4) > .45 ? .95 : null; });
  c.rect(Math.min(X(-1), X(1)), wl + 2, Math.max(X(-1), X(1)), wl + hh * 2, wood, c.owner(q.z + .5, 0, TECH.dither), (x, y) => { const cur = c.read(x, y); if (cur.ramp !== c.r('water')) return null; return ((y - wl) | 0) % 2 && hash2(x >> 1, y, 5) > .45 ? .12 : null; });
  if (row) { c.line(X(.1), wl - hh * .9, X(.1) + dir * hh * 2.2, wl + hh * .5, 1, wood, id, .35); return; }
  // masts, yards and sails
  const H0 = q.s * s, masts = long ? [[0, 1]] : [[.45, .86], [0, 1], [-.55, .7]], lit = (u) => .62 + Math.cos(u * 1.4) * .22 * (1 - Math.abs(u)) + u * side * dir * .1;
  const sail = (mx, yTop, yBot, half, tear) => { const bel = (yBot - yTop) * .14, sh = half * .9;
    c.rect(mx - half - 2, yTop, mx + half + 2, yBot + bel + 1, cloth, id, (x, y) => { const tt = (y - yTop) / (yBot - yTop), w = lerp(sh, half, clamp(tt)), u = (x - mx) / w; if (Math.abs(u) > 1) return null;
      const bottom = yBot + bel * (1 - u * u); if (y > bottom) return null; if (tear && fbm(x * .3, y * .3, q.seed + 3, 2) > .6) return null;
      let val = lit(u) - Math.abs(tt - .45) * .25 + ((Math.round(x - mx) % 3) ? 0 : -.06) + (y > bottom - 1.3 ? -.18 : 0) + (y < yTop + 1.2 ? -.12 : 0);
      if (long && Math.floor((u + 1) * 3.5) % 2) return [acc, hz(val - .1)];
      return hz(val); });
    c.line(mx - half - 1, yTop, mx + half + 1, yTop, Math.max(1, s * .22), wood, id, .18); };
  for (const [mu, hk] of masts) { const mx = X(mu), base = topAt(mx), Hm = H0 * hk * (wreck ? .55 + hash2(mu * 9, 1, q.seed) * .3 : 1), mtop = base - Hm;
    c.line(mx, base, mx, mtop, Math.max(1, s * .32), wood, id, (t, d) => .28 + d * side * .12);
    if (!long && !wreck) for (const k of [-1, 1]) for (let j = 0; j < 3; j++) c.line(mx, base - Hm * .58, mx + k * L * (.03 + j * .025), base, 1, wood, id, .12); // shrouds
    if (mu === -.55) { const yA = base - Hm * .78, pts = [[mx, yA], [mx - dir * L * .2, base - Hm * .25], [mx - dir * L * .02, base - Hm * .12], [mx, base - Hm * .14]];
      if (!wreck) c.poly(pts, cloth, id, (x, y) => hz(.58 + (x - mx) * dir * -.004 * L / L - (y - yA) / Hm * .2)); c.line(mx + dir * L * .05, yA - Hm * .1, mx - dir * L * .22, base - Hm * .22, 1, wood, id, .18); continue; }
    const tiers = long ? [[.92, .2, .24]] : [[.36, .07, .17], [.64, .38, .14], [.86, .66, .1]];
    for (const [a, b, hw] of tiers) { if (base - Hm * a < mtop - 1) continue; sail(mx, base - Hm * a, base - Hm * b - (long ? 0 : Hm * .02), L * hw * hk, wreck); }
    c.rect(mx, mtop - Math.max(2, Hm * .06), mx + dir * Math.max(3, Hm * .14), mtop - Math.max(1, Hm * .03) + 1, acc, id, (x, y) => (x - mx) * dir / Math.max(3, Hm * .14) < 1 - Math.abs(y - (mtop - Hm * .045)) * .3 ? hz(.6) : null); // pennant
  }
  if (!long) { // bowsprit, jibs, stays
    const bx = X(1.06), by = wl - hh * 1.3, tx = X(1.42), ty = wl - hh * 2.4, fm = X(.45), fb = topAt(fm), Hf = H0 * .86 * (wreck ? .6 : 1);
    c.line(bx, by, tx, ty, Math.max(1, s * .25), wood, id, .3);
    if (!wreck) { c.poly([[fm + dir, fb - Hf * .8], [tx, ty], [fm + dir * L * .06, fb - Hf * .12]], cloth, id, (x, y) => hz(.7 - (y - (fb - Hf * .8)) / Hf * .25)); c.poly([[fm + dir, fb - Hf * .55], [lerp(fm, tx, .65), lerp(fb - Hf * .3, ty, .65)], [fm + dir * L * .04, fb - Hf * .1]], cloth, id, () => hz(.5)); }
    const mm = X(0), mt = topAt(mm) - H0 * (wreck ? .6 : 1); c.line(mm, mt, fm, fb - Hf, 1, wood, id, .15); c.line(fm, fb - Hf, tx, ty, 1, wood, id, .15); c.line(mm, mt, X(-.55), topAt(X(-.55)) - H0 * .7, 1, wood, id, .15); c.line(X(-.55), topAt(X(-.55)) - H0 * .7, X(-1), wl - hh * 2.05, 1, wood, id, .15);
  }
}
def('ship', { variants: ['galleon', 'longship', 'rowboat', 'steamship', 'wreck', 'starship', 'submarine'], material: 'wood', role: 'detail',
  draw(env, p) { const q = place(env, p, 120, 14, 30), { c, cam } = env, v = p.variant || 'galleon', [cx, wl] = cam.project(q.x, q.y, q.z), s = cam.scale(q.z), L = q.w * s, hh = q.s * .25 * s, dir = (p.seed || 1) % 2 ? 1 : -1, hull = c.r(v === 'steamship' || v === 'starship' || v === 'submarine' ? 'metal' : 'wood');
    if (v === 'starship') { // a docked shuttle in three-quarter profile: fuselage, swept wings, tail fin, canopy, engine glow, landing struts
      const len = (p.width != null ? q.w : Math.max(q.s * 3, 9)) * s, bh = len * .2, gear = q.y > .5 || !env.room ? 0 : bh * .45, by = wl - gear - bh * .25, side = Math.sign(env.lightX - cx) || 1, X = u => cx + u * len / 2 * dir, hz = v2 => env.haze(clamp(v2), q.z);
      if (gear) for (const u of [-.45, .35]) { c.line(X(u), by + bh * .15, X(u) - dir, wl, Math.max(1, bh * .09), hull, q.id, .22); c.rect(X(u) - bh * .16, wl - 1, X(u) + bh * .16, wl + 1, hull, q.id, .3); }
      c.poly([[X(.15), by - bh * .2], [X(-.55), by - bh * .95], [X(-.75), by - bh * .95], [X(-.5), by - bh * .2]], hull, q.id, hz(.2));            // far wing
      c.rect(Math.min(X(-1), X(1)) - 1, by - bh * .7, Math.max(X(-1), X(1)) + 1, by + bh * .4, hull, q.id, (x, y) => { const u = (x + .5 - cx) / (len / 2) * dir; if (Math.abs(u) > 1) return null;
        const prof = u > .55 ? Math.sqrt(Math.max(0, 1 - ((u - .55) / .45) ** 2)) : u < -.9 ? .85 : 1, top = by - bh * .55 * prof, bot = by + bh * .3 * (u > .55 ? prof : 1); if (y < top || y > bot) return null;
        const t = (y - top) / Math.max(1, bot - top); let val = .62 - t * .4 + (t < .15 ? .15 : 0); if (Math.abs(((u + 1) * 4) % 1) < .06) val -= .12; if (Math.abs(t - .55) < .05) val -= .1; return hz(val); });
      c.ellipse(X(.62), by - bh * .38, len * .09, Math.max(1, bh * .17), c.r('water'), q.id, (u2, vv) => clamp(.55 - vv * .3 + (u2 * dir > .2 && vv < 0 ? .3 : 0)));   // canopy
      c.poly([[X(.25), by + bh * .05], [X(-.45), by + bh * .7], [X(-.72), by + bh * .7], [X(-.5), by + bh * .05]], hull, q.id, (x, y) => hz(.4 + (y < by + bh * .15 ? .2 : 0)));  // near wing
      c.poly([[X(-.7), by - bh * .45], [X(-.92), by - bh * 1.25], [X(-1.02), by - bh * 1.25], [X(-.95), by - bh * .4]], hull, q.id, (x) => hz(.35 + (x - cx) * side * .002));  // tail fin
      c.ellipse(X(-1) - dir, by - bh * .1, Math.max(1, bh * .12), Math.max(1, bh * .2), c.r('glow'), q.id, .95); glowHalo(env, X(-1) - dir * 2, by - bh * .1, Math.max(4, bh * .5), q.z, .35);
      return; }
    if (['galleon', 'longship', 'rowboat', 'wreck'].includes(v)) return sailingShip(env, q, v, cx, wl, s, v === 'rowboat' && p.width == null ? q.s * 2.4 * s : v === 'longship' && p.width == null ? q.s * 2.2 * s : L, dir);
    const keel = (x) => { const u = (x - cx) / (L / 2) * dir; return Math.abs(u) > 1 ? null : wl + hh * (v === 'submarine' ? .2 : .55) * Math.sqrt(Math.max(0, 1 - u * u)) ** .5; };
    const deckY = (x) => { const u = (x - cx) / (L / 2) * dir; return wl - hh * (v === 'galleon' ? (u < -.5 ? 1.2 : u > .6 ? .9 : .55) : v === 'longship' ? .4 + Math.abs(u) ** 4 * 1.2 : v === 'submarine' ? .5 * Math.sqrt(Math.max(0, 1 - u * u)) : .5); };
    c.rect(cx - L / 2 - 1, wl - hh * 2, cx + L / 2 + 1, wl + hh, hull, q.id, (x, y) => { const kb = keel(x); if (kb == null || y > kb || y < deckY(x)) return null; if (v === 'wreck' && fbm(x * .2, y * .2, q.seed, 2) > .62) return null;
      const t = (y - deckY(x)) / Math.max(1, kb - deckY(x)); return env.haze(clamp(.55 - t * .4 + (((y - deckY(x)) | 0) % 3 === 0 ? -.1 : 0) + (v === 'galleon' && t < .25 && (x | 0) % 5 === 0 ? -.3 : 0)), q.z); });
    // reflection streak below the waterline
    c.rect(cx - L / 2, wl + 1, cx + L / 2, wl + hh * .9, hull, c.owner(q.z + .5, 0, TECH.dither), (x, y) => { const cur = c.read(x, y); if (cur.ramp !== c.r('water')) return null; return ((x + y) & 1) && hash2(x, y >> 1, 5) > .35 ? [hull, .15, c.owner(q.z + .5, 0, TECH.dither)] : null; });
    if (v === 'steamship') { const fx = cx - L * .1 * dir; c.rect(fx - L * .04, deckY(fx) - hh * 1.6, fx + L * .04, deckY(fx), c.r('accent'), q.id, .45); for (let k = 0; k < 7; k++) c.ellipse(fx - k * 3 * dir, deckY(fx) - hh * 1.6 - k * 3, 2 + k * .8, 1.5 + k * .5, c.r('cloud'), c.owner(q.z - .1, 0, TECH.dither), .55 - k * .04); return; }
    if (v === 'rowboat' || v === 'submarine' || v === 'wreck' && hash2(1, 1, q.seed) > .5) return;
    const masts = v === 'galleon' ? 3 : 1;
    for (let m = 0; m < masts; m++) { const mx = cx + (masts === 1 ? 0 : (m - 1) * L * .3), top = deckY(mx) - q.s * s * (m === 1 || masts === 1 ? 1 : .8); c.line(mx, deckY(mx), mx, top, Math.max(1, s * .3), c.r('wood'), q.id, .3);
      if (v === 'wreck') continue;
      for (let k = 0; k < (v === 'galleon' ? 3 : 1); k++) { const sy0 = top + (deckY(mx) - top) * (k * .3 + .05), sy1 = sy0 + (deckY(mx) - top) * (v === 'longship' ? .6 : .25), sw = L * (v === 'longship' ? .22 : .15) * (1 - k * .15), billow = sw * .25 * dir;
        c.rect(mx - sw - 2, sy0, mx + sw + Math.abs(billow) + 2, sy1, c.r('cloth'), q.id, (x, y) => { const t = (y - sy0) / (sy1 - sy0), bow = Math.sin(Math.PI * t) * billow, u = (x - mx - bow) / sw; if (Math.abs(u) > 1) return null;
          return env.haze(clamp(.5 + u * dir * .3 * Math.sign(env.lightX - mx) + Math.sin(Math.PI * t) * .2 + (v === 'longship' && Math.floor(u * 4) % 2 ? -.2 : 0)), q.z); }); }
      c.line(mx, top, cx + L / 2 * dir, deckY(cx + L / 2 * dir), 1, c.r('wood'), q.id, .25); }
    if (v === 'galleon') c.line(cx, deckY(cx) - q.s * s, cx, deckY(cx) - q.s * s - 3, 1, c.r('accent'), q.id, .7);
  } });
def('vehicle', { variants: ['car', 'truck', 'hover', 'rover', 'tram', 'mech'], material: 'metal', role: 'detail',
  draw(env, p) { const q = place(env, p, 12, 1.5, 4.5), { c, cam } = env, v = p.variant || 'car', y = q.y + (v === 'hover' ? q.s * .6 : 0);
    if (v === 'mech') { const [cx, by] = cam.project(q.x, q.y, q.z), s = cam.scale(q.z), h = q.s * 3 * s, ramp = c.r(q.ramp);
      for (const sg of [-1, 1]) { c.line(cx + sg * h * .12, by - h * .5, cx + sg * h * .2, by - h * .25, Math.max(2, h * .07), ramp, q.id, .35); c.line(cx + sg * h * .2, by - h * .25, cx + sg * h * .14, by, Math.max(2, h * .07), ramp, q.id, .3); }
      box(env, { x: q.x, z: q.z, w: q.s * 1.2, d: q.s, y0: q.y + q.s * 1.5, y1: q.y + q.s * 2.4, tex: 'metal_plate', ramp: q.ramp, id: q.id, yaw: q.yaw }); c.rect(cx - h * .06, by - h * .74, cx + h * .06, by - h * .7, c.r('glow'), q.id, .9); return; }
    if (v === 'car' || v === 'truck' || v === 'hover') { // side profiles: shaped body, glass, arches and wheels, lit from above
      const L = v === 'truck' ? q.w * 1.5 : q.w, Hh = q.s * (v === 'truck' ? 1.5 : 1), dir = hash2(q.seed, 3, 1) > .5 ? 1 : -1, s = cam.scale(q.z), [cx, by] = cam.project(q.x, y, q.z), P = (u, h) => [cx + dir * u * L * s, by - h * Hh * s];
      const body = c.r(q.ramp === 'metal' ? 'accent' : q.ramp), glass = c.r('sky'), metal = c.r('metal'), shade = (x, yy, top, bot) => clamp(.62 - (yy - top) / Math.max(1, bot - top) * .45 + (Math.abs(yy - (top + (bot - top) * .3)) < .6 ? .18 : 0));
      const ground = c.owner(q.z + .2, 0, TECH.dither); c.ellipse(cx, by + 1, L * s * .55, Math.max(1, .12 * s), 0, ground, (u, vv, x, yy) => { const cur = c.read(x, yy); return [cur.ramp, cur.v * .55]; });
      let prof, cab, wheels;
      if (v === 'car') { prof = [[-.5, .18], [-.5, .38], [-.44, .45], [-.2, .5], [-.1, .78], [.18, .8], [.32, .52], [.48, .46], [.5, .3], [.5, .18]]; cab = [[-.12, .52], [-.05, .74], [.15, .76], [.27, .52]]; wheels = [-.3, .32]; }
      else if (v === 'truck') { prof = [[-.5, .12], [-.5, .5], [-.12, .5], [-.12, .55], [.12, .55], [.14, .92], [.36, .92], [.46, .6], [.5, .55], [.5, .12]]; cab = [[.18, .62], [.2, .86], [.34, .86], [.42, .62]]; wheels = [-.33, -.17, .33]; }
      else { prof = [[-.5, .42], [-.46, .6], [-.1, .68], [.08, .9], [.3, .86], [.5, .56], [.44, .42], [.1, .34], [-.3, .36]]; cab = [[.05, .7], [.12, .86], [.28, .83], [.36, .66]]; wheels = []; }
      const pts = prof.map(([u, h]) => P(u, h)), top = Math.min(...pts.map(p => p[1])), bot = Math.max(...pts.map(p => p[1]));
      c.poly(pts, body, q.id, (x, yy) => shade(x, yy, top, bot) - ((x | 0) % Math.max(4, L * s * .3 | 0) === 0 && v !== 'hover' ? .1 : 0));
      if (v === 'truck') c.poly([P(-.5, .5), P(-.5, .58), P(-.14, .58), P(-.14, .5)], metal, q.id, .3);
      c.poly(cab.map(([u, h]) => P(u, h)), glass, q.id, (x, yy) => clamp(.75 - (yy - top) / Math.max(1, bot - top) * .6 + (((x + yy) | 0) % 7 === 0 ? .2 : 0)));
      const [lx, ly] = P(.49, v === 'hover' ? .5 : .36); c.rect(lx - 1, ly - 1, lx + 1, ly, c.r('glow'), q.id, .98); glowHalo(env, lx, ly, Math.max(4, .6 * s), q.z, .35);
      const [tx, ty] = P(-.49, v === 'hover' ? .5 : .36); c.rect(tx - 1, ty - 1, tx + 1, ty, c.r('accent'), q.id, .9);
      for (const u of wheels) { const [wx, wy] = P(u, .18), wr = Math.max(1.5, .2 * Hh * s * (v === 'truck' ? .7 : 1)), wid = c.owner(q.z - .3, depthOutline(q.z), depthTech(q.z));
        c.ellipse(wx, wy - wr * .9, wr * 1.25, wr * 1.1, body, wid, (uu, vv) => vv < .1 ? .06 : null);
        c.ellipse(wx, wy, wr, wr, metal, wid, (uu, vv) => { const d = Math.hypot(uu, vv); return d < .38 ? .62 - vv * .2 : d < .5 ? .3 : .07 + (vv < -.6 ? .08 : 0); }); }
      if (v === 'hover') { const [hx, hy] = P(0, .3); for (const u of [-.3, .2]) { const [ex, ey] = P(u, .36); c.ellipse(ex, ey + 1, Math.max(2, .3 * s), Math.max(1, .1 * s), c.r('glow'), q.id, .95); }
        glowHalo(env, hx, hy + .3 * s, L * .45 * s, q.z, .5); const hid = c.owner(q.z + .1, 0, TECH.dither), [gx, gy] = cam.project(q.x, q.y, q.z); c.ellipse(gx, gy, L * s * .45, Math.max(1, .15 * s), 0, hid, (u, vv, x, yy) => { const cur = c.read(x, yy); return [cur.ramp, clamp(cur.v + .2 * (1 - Math.hypot(u, vv)))]; }); }
      return; }
    const len = v === 'tram' ? q.w * 1.6 : q.w, body = v === 'tram' ? q.s * 1.8 : q.s * .55;
    box(env, { x: q.x, z: q.z, w: len, d: q.s * 1.2, y0: y + q.s * .25, y1: y + q.s * .25 + body, tex: v === 'tram' ? 'glass' : 'metal_plate', ramp: q.ramp === 'metal' ? 'accent' : q.ramp, id: q.id, yaw: q.yaw, seed: q.seed, windows: v === 'tram' ? { every: 1.2, rowEvery: 3, w: .6, h: .5, start: .5, lit: .7, top: .2 } : null });
    const s = cam.scale(q.z); for (const dx of [-len * .32, len * .32]) { const [x, z] = cam.rotate(q.x + dx, q.z - q.s * .62, q.x, q.z, q.yaw), [wx, wy] = cam.project(x, y + q.s * .25, z), wr = q.s * .25 * cam.scale(z) * (v === 'rover' ? 1.4 : 1);
      c.ellipse(wx, wy, wr, wr, c.r('metal'), c.owner(z - .01, depthOutline(z), depthTech(z)), (u, vv) => Math.hypot(u, vv) < .45 ? .55 : .08); }
  } });
def('cart', { variants: ['cart', 'wagon', 'mine_cart', 'barrow'], material: 'wood', role: 'detail',
  draw(env, p) { const q = place(env, p, 9, 1.1, 2.4), { c, cam } = env, v = p.variant || 'cart', ramp = v === 'mine_cart' ? 'metal' : 'wood';
    box(env, { x: q.x, z: q.z, w: q.w, d: q.s, y0: q.y + q.s * .45, y1: q.y + q.s * (v === 'mine_cart' ? 1.1 : .85), tex: v === 'mine_cart' ? 'metal_plate' : 'wood', ramp, id: q.id, yaw: q.yaw, seed: q.seed });
    if (v === 'wagon') { const [cx, cy] = cam.project(q.x, q.y + q.s * .85, q.z), s = cam.scale(q.z), hw = q.w * .5 * s, hh = q.s * 1.1 * s;
      c.rect(cx - hw, cy - hh, cx + hw, cy, c.r('cloth'), q.id, (x, y) => { const u = (x + .5 - cx) / hw, t = (cy - y) / hh; if (t > Math.sqrt(Math.max(0, 1 - u * u))) return null; return env.haze(clamp(.4 + u * Math.sign(env.lightX - cx) * .3 + (Math.abs(((u + 1) * 3) % 1 - .5) < .08 ? -.15 : 0)), q.z); }); }
    if (v !== 'mine_cart') { const [sx, sy] = cam.project(q.x + q.w / 2, q.y + q.s * .5, q.z), s = cam.scale(q.z); c.line(sx, sy, sx + q.w * .5 * s, sy + q.s * .3 * s, Math.max(1, .08 * s), c.r('wood'), q.id, .35); }
    const wheels = v === 'barrow' ? [0] : [-q.w * .3, q.w * .3]; for (const dx of wheels) { const [x, z] = cam.rotate(q.x + dx, q.z - q.s * .52, q.x, q.z, q.yaw), [wx, wy] = cam.project(x, q.y + q.s * .4, z), wr = q.s * .4 * cam.scale(z), id = c.owner(z - .01, depthOutline(z), depthTech(z));
      c.ellipse(wx, wy, wr, wr, c.r(ramp), id, (u, vv, X, Y) => { const d = Math.hypot(u, vv), a = Math.atan2(vv, u); return d > .78 ? .42 + u * .1 : d < .2 ? .5 : (Math.abs(((a / Math.PI * 4) % 1 + 1) % 1 - .5) > .4 ? .3 : null); }); }
  } });
def('market_stall', { variants: ['awning', 'canopy', 'cart_stall', 'tent_stall'], material: 'cloth', role: 'detail',
  draw(env, p) { const q = place(env, p, 12, 2.6, 3), { c, cam } = env, r = rng(q.seed), s = cam.scale(q.z);
    box(env, { x: q.x, z: q.z, w: q.w, d: 1.2, y0: q.y, y1: q.y + .9, tex: 'wood', ramp: 'wood', id: q.id, yaw: q.yaw, seed: q.seed });
    for (let i = 0; i < 14; i++) { const [gx, gy] = cam.project(q.x + (r() - .5) * q.w * .85, q.y + .95, q.z - .4 + r() * .4); c.ellipse(gx, gy - .12 * s, Math.max(1, .14 * s), Math.max(1, .12 * s), c.r(['accent', 'foliage', 'glow', 'cloth'][i % 4]), q.id, (u, vv) => .55 - (u + vv) * .2); }
    for (const sg of [-1, 1]) { const [px, py] = cam.project(q.x + sg * q.w / 2, q.y, q.z - .6), [, ty] = cam.project(q.x, q.y + q.s, q.z - .6); c.line(px, py, px, ty, Math.max(1, .07 * s), c.r('wood'), q.id, .35); }
    const [ax, ay] = cam.project(q.x - q.w / 2 - .2, q.y + q.s, q.z - .8), [bx] = cam.project(q.x + q.w / 2 + .2, q.y + q.s, q.z - .8), [, by] = cam.project(q.x, q.y + q.s + .6, q.z + .4), dep = Math.max(3, .45 * s);
    c.rect(ax, by, bx, ay + dep, c.r(q.ramp), q.id, (x, y) => { const u = (x - ax) / (bx - ax), stripe = Math.floor(u * 10) % 2; if (y > ay) { const sc = ((x - ax) % (dep * 1.4)) / (dep * 1.4); if (y - ay > dep * (1 - Math.abs(sc - .5) * 1.6)) return null; }
      return stripe ? [c.r('cloud'), env.haze(.75 - (y > ay ? .2 : 0), q.z)] : env.haze(.5 - (y > ay ? .15 : 0) + (y < by + 1 ? .1 : 0), q.z); }); } });
def('lamp_post', { variants: ['gas_lamp', 'street_light', 'lantern_pole', 'torch_pole', 'neon_pole'], material: 'metal', role: 'light',
  draw(env, p) { const { c, cam } = env, n = clamp(p.count ?? 1, 1, 12), z0 = clamp(p.distance ?? 10, 1, 800), step = clamp(p.width ?? 8, 1, 200), x0 = cam.worldX(p.x ?? .5, z0), h = clamp(p.size ?? 4, .5, 30), v = p.variant || 'gas_lamp';
    for (let i = n - 1; i >= 0; i--) { const z = z0 + i * step, [px, py] = cam.project(x0, 0, z), [, ty] = cam.project(x0, h, z), s = cam.scale(z), id = c.owner(z, depthOutline(z), depthTech(z));
      const rr = c.r(v === 'torch_pole' || v === 'lantern_pole' ? 'wood' : 'metal'), arm = v === 'street_light' ? .9 * s : 0;
      c.rect(px - Math.max(.5, .06 * s), ty, px + Math.max(1, .06 * s), py, rr, id, (x) => .3 + (x > px === env.lightX > px ? .3 : 0));
      if (arm) c.line(px, ty, px + arm, ty + 1, Math.max(1, .05 * s), rr, id, .3);
      const lx = px + arm, ly = ty + (arm ? 2 : -Math.max(1.5, .25 * s));
      if (v === 'torch_pole') flame(env, lx, ty, Math.max(2, .5 * s), id, i);
      else { c.rect(lx - Math.max(1, .14 * s), ly - Math.max(1, .2 * s), lx + Math.max(1, .14 * s), ly + Math.max(1, .1 * s), c.r(v === 'neon_pole' ? 'accent' : 'glow'), id, .95);
        if (v === 'gas_lamp' || v === 'lantern_pole') c.poly([[lx - .2 * s, ly - .2 * s], [lx, ly - .45 * s], [lx + .2 * s, ly - .2 * s]], rr, id, .3); }
      glowHalo(env, lx, ly, clamp(2.2 * s, 5, 20), z, .5);
      c.rect(px - Math.min(1.8 * s, 40), py - Math.min(.4 * s, 9), px + Math.min(1.8 * s, 40), py + Math.min(.4 * s, 9), 0, c.owner(z + .2, 0, TECH.dither), (x, y) => { const d = Math.hypot((x - px) / (1.8 * s), (y - py) / (.4 * s)); if (d > 1) return null; const cur = c.read(x, y); return [cur.ramp, Math.min(1, cur.v + (1 - d) * .3), cur.id]; }); } } });
def('sign', { variants: ['hanging_sign', 'neon_sign', 'billboard', 'signpost', 'holo_sign'], material: 'wood', role: 'detail',
  draw(env, p) { const q = place(env, p, 10, 1, 1.4), { c, cam } = env, v = p.variant || 'hanging_sign', [cx, cy] = cam.project(q.x, q.y + q.s * (v === 'signpost' ? 1.4 : 1), q.z), s = cam.scale(q.z), w = q.w * s, h = q.w * (v === 'billboard' ? .5 : .4) * s;
    const glyphs = (x0, y0, x1, y1, ramp, val, id) => { const n = Math.max(2, Math.floor((x1 - x0) / 4)); for (let i = 0; i < n; i++) if (hash2(i, 1, q.seed) > .25) c.rect(x0 + 2 + i * (x1 - x0 - 4) / n, y0 + (y1 - y0) * .3, x0 + 2 + i * (x1 - x0 - 4) / n + Math.max(1, (x1 - x0) / n * .6), y1 - (y1 - y0) * .3, ramp, id, (x, y) => hash2(x, y, i + q.seed) > .3 ? val : null); };
    if (v === 'signpost') { c.rect(cx - Math.max(.5, .05 * s), cy - 2, cx + Math.max(1, .05 * s), cam.project(q.x, q.y, q.z)[1], c.r('wood'), q.id, .35);
      for (const [dy, d] of [[0, 1], [h * 1.3, -1]]) c.poly([[cx, cy + dy], [cx + d * w * .8, cy + dy], [cx + d * w, cy + dy + h / 2], [cx + d * w * .8, cy + dy + h], [cx, cy + dy + h]], c.r('wood'), q.id, (x, y) => .45 + ((y | 0) % 3 ? 0 : -.1)); return; }
    if (v === 'billboard') for (const sg of [-.35, .35]) c.rect(cx + sg * w - 1, cy, cx + sg * w + 1, cam.project(q.x, q.y, q.z)[1], c.r('metal'), q.id, .3);
    if (v === 'hanging_sign') { c.line(cx - w * .6, cy - h * .5, cx + w * .2, cy - h * .5, Math.max(1, .05 * s), c.r('metal'), q.id, .3); c.line(cx - w * .3, cy - h * .5, cx - w * .3, cy, 1, c.r('metal'), q.id, .5); c.line(cx + w * .1, cy - h * .5, cx + w * .1, cy, 1, c.r('metal'), q.id, .5); }
    const neon = v === 'neon_sign' || v === 'holo_sign', board = neon ? c.r('accent') : c.r(v === 'billboard' ? 'cloth' : 'wood'), bx0 = cx - w / 2, by0 = cy;
    c.rect(bx0, by0, bx0 + w, by0 + h, board, q.id, (x, y) => neon ? ((x - bx0 < 1 || bx0 + w - x < 1.5 || y - by0 < 1 || by0 + h - y < 1.5) ? .95 : v === 'holo_sign' ? (((y | 0) % 2) ? .35 : null) : .08) : .45 + ((x - bx0 < 1 || y - by0 < 1) ? .2 : 0));
    glyphs(bx0, by0, bx0 + w, by0 + h, neon ? c.r('glow') : c.r('wood'), neon ? .95 : .1, q.id);
    if (neon) glowHalo(env, cx, by0 + h / 2, Math.max(w, h) * .9, q.z, .45); } });
def('banner', { variants: ['flag', 'hanging', 'pennant', 'tattered', 'standard'], material: 'cloth', role: 'detail',
  draw(env, p) { const q = place(env, p, 12, 3, 1), { c, cam } = env, n = clamp(p.count ?? 1, 1, 12), v = p.variant || 'hanging', step = clamp(p.width ?? 3, .5, 50);
    for (let i = 0; i < n; i++) { const x = q.x - (n - 1) * step / 2 + i * step, [px, py] = cam.project(x, q.y, q.z), s = cam.scale(q.z), cl = c.r(q.ramp), ac = c.r('accent');
      if (v === 'hanging' || v === 'tattered') { const top = py - q.s * s - (q.y ? 0 : 0), w = Math.max(3, q.s * .32 * s), hh = q.s * .85 * s, bx = px;
        c.line(bx - w * .65, top, bx + w * .65, top, Math.max(1, .06 * s), c.r('wood'), q.id, .35);
        c.rect(bx - w / 2, top, bx + w / 2, top + hh + w * .5, cl, q.id, (X, Y) => { const u = (X + .5 - bx) / (w / 2), t = (Y - top) / hh, fold = Math.sin(u * Math.PI * 2 + i) * .12;
          const bottom = v === 'tattered' ? 1 - Math.abs(fbm(X * .4, 1, q.seed + i, 2) - .5) * .7 - (hash2(X, 1, i) > .8 ? .2 : 0) : 1 + (.5 - Math.abs(u) * .5) * (w / hh);
          if (t > bottom) return null; const emblem = Math.hypot(u, (t - .4) * hh / (w / 2)) < .45; if (Math.abs(u) > .78 && t < 1) return [ac, .55 + fold];
          return emblem ? [ac, .8 + fold] : env.haze(clamp(.45 + fold + u * Math.sign(env.lightX - bx) * .15 - (t > .9 ? .1 : 0)), q.z); }); continue; }
      const top = py - q.s * s; c.line(px, py, px, top - 1, Math.max(1, .06 * s), c.r('wood'), q.id, .35); c.put(px, top - 2, c.r('metal'), .9, q.id);
      const fw = q.s * (v === 'pennant' ? .6 : .45) * s, fh = q.s * .28 * s, dir = env.wind ?? 1;
      c.rect(px - fw - 1, top - 1, px + fw + 1, top + fh * 1.4, cl, q.id, (X, Y) => { const u = (X - px) * dir / fw; if (u < 0 || u > 1) return null; const wave = Math.sin(u * 5 + i) * fh * .12 * u, t = (Y - top - wave) / fh;
        if (v === 'pennant' ? (t < u * .5 || t > 1 - u * .5) : (t < 0 || t > 1)) return null; if (v === 'standard' && u > .7 && Math.abs(t - .5) < (u - .7)) return null; return env.haze(clamp(.5 + Math.cos(u * 5 + i) * .2 + (Math.abs(t - .5) < .15 && v === 'flag' ? .25 : 0)), q.z); }); } } });
def('chains', { space: 'frame', variants: ['hanging', 'draped', 'shackles', 'cage'], material: 'metal', role: 'framing',
  draw(env, p) { const { c } = env, n = clamp(p.count ?? 3, 1, 12), id = c.owner(1.5, 2, TECH.near), ramp = c.r(p.material), x0 = (p.x ?? .5) * W, span = clamp(p.width ?? .4, .02, 1.2) * W, len = clamp(p.size ?? .45, .05, 1) * H, r = rng(p.seed || 2), v = p.variant || 'hanging';
    const link = (x, y, vert, k) => c.ellipse(x, y, vert ? 1.6 : 2.4, vert ? 2.4 : 1.6, ramp, id, (u, vv) => Math.hypot(u, vv) < .45 ? null : clamp(.4 + (u * Math.sign(env.lightX - x)) * .35 + (k % 2 ? .05 : -.05)));
    if (v === 'draped') { for (let i = 0; i < n; i++) { const ax = x0 - span / 2 + i * span / n, bx = ax + span / n, sag = len * (.3 + r() * .4), ay = r() * 6; for (let k = 0, steps = Math.ceil((bx - ax) / 3); k <= steps; k++) { const t = k / steps; link(lerp(ax, bx, t), ay + Math.sin(Math.PI * t) * sag, k % 2, k); } } return; }
    for (let i = 0; i < n; i++) { const x = x0 + (n > 1 ? (i / (n - 1) - .5) * span : 0), l = len * (.5 + r() * .5), steps = Math.floor(l / 3.4); for (let k = 0; k < steps; k++) link(x + Math.sin(k * .3 + i) * .6, k * 3.4, k % 2, k);
      if (v === 'shackles') c.ellipse(x, l + 3, 4, 3, ramp, id, (u, vv) => Math.hypot(u, vv) < .6 ? null : .5);
      if (v === 'cage') { const cw = 14, ch = 20, cy = l; for (let b = 0; b <= 4; b++) c.line(x - cw / 2 + b * cw / 4, cy + 3, x - cw / 2 + b * cw / 4, cy + ch, 1, ramp, id, .45); c.ellipse(x, cy + 3, cw / 2, 3, ramp, id, (u, vv) => Math.hypot(u, vv) > .7 ? .5 : null); c.line(x - cw / 2, cy + ch, x + cw / 2, cy + ch, 2, ramp, id, .35); } } } });
def('fire', { variants: ['brazier', 'torch', 'campfire', 'candles', 'pyre', 'forge'], material: 'glow', role: 'light',
  draw(env, p) { const { c, cam } = env, n = clamp(p.count ?? 1, 1, 16), z0 = clamp(p.distance ?? 8, 1, 400), step = clamp(p.width ?? 5, .3, 100), x0 = cam.worldX(p.x ?? .5, z0), v = p.variant || 'brazier', h = clamp(p.size ?? (v === 'candles' ? .3 : v === 'torch' ? 1.8 : 1), .05, 20), y = clamp(p.y ?? (v === 'torch' ? 1.8 : 0), 0, 100);
    for (let i = n - 1; i >= 0; i--) { const z = z0 + (v === 'candles' ? (i % 3) * .2 : i * step), x = x0 + (v === 'candles' ? (i - n / 2) * .15 : 0), [px, py] = cam.project(x, y, z), s = cam.scale(z), id = c.owner(z, depthOutline(z), depthTech(z));
      let fy = py;
      if (v === 'brazier') { const bw = .45 * h * s; c.line(px, py, px, py - h * .6 * s, Math.max(1, .08 * s), c.r('metal'), id, .3); c.poly([[px - bw, py - h * .6 * s], [px + bw, py - h * .6 * s], [px + bw * .6, py - h * .35 * s], [px - bw * .6, py - h * .35 * s]], c.r('metal'), id, (xx) => .3 + (xx > px === env.lightX > px ? .25 : 0)); fy = py - h * .6 * s; }
      if (v === 'torch') { c.line(px, py, px - .1 * s, py + .5 * s, Math.max(1, .07 * s), c.r('wood'), id, .35); c.rect(px - .1 * s, py - .1 * s, px + .1 * s, py + .05 * s, c.r('metal'), id, .4); }
      if (v === 'campfire' || v === 'pyre') { for (let k = 0; k < (v === 'pyre' ? 6 : 3); k++) c.line(px - h * .5 * s, py - k * h * .12 * s, px + h * .5 * s, py - (k + 1) * h * .05 * s, Math.max(1, .12 * s), c.r('wood'), id, .3); }
      if (v === 'candles') { c.rect(px - Math.max(.5, .03 * s), py - h * s, px + Math.max(.5, .03 * s), py, c.r('cloud'), id, .85); fy = py - h * s; }
      if (v === 'forge') { box(env, { x, z, w: h * 1.6, d: h, y0: y, y1: y + h, tex: 'brick', ramp: 'stone', id, yaw: cam.yaw || 0 }); fy = py - h * s * .6; }
      const fh = Math.max(2, (v === 'candles' ? .08 : v === 'torch' ? .38 : v === 'pyre' ? h * 1.4 : h * .7) * s); flame(env, px, fy, fh, id, i + (p.seed || 1)); glowHalo(env, px, fy - fh * .4, Math.max(6, fh * 3.2), z, .55);
      if (v !== 'candles') for (let k = 0; k < 4; k++) c.put(px + (hash2(i, k, 3) - .5) * fh, fy - fh - k * fh * .4, c.r('glow'), .9, c.owner(z - .02, 0, TECH.dither)); } } });
def('gravestone', { variants: ['headstone', 'cross', 'tomb', 'broken', 'cairn', 'mixed'], material: 'stone', role: 'detail',
  draw(env, p) { const { c, cam } = env, n = clamp(p.count ?? 6, 1, 60), z0 = clamp(p.distance ?? 10, 1, 500), area = clamp(p.width ?? 12, 1, 300), r = rng(p.seed || 9), cx = cam.worldX(p.x ?? .5, z0), size = clamp(p.size ?? 1, .2, 8), v = p.variant || 'headstone';
    const items = []; for (let i = 0; i < n; i++) items.push({ x: cx + (r() - .5) * area, z: Math.max(1, z0 + (r() - .5) * area * .6), lean: (r() - .5) * .3, k: i }); items.sort((a, b) => b.z - a.z);
    for (const g of items) { const [px, py] = cam.project(g.x, 0, g.z), s = cam.scale(g.z), h = size * s * (.8 + hash2(g.k, 1, 3) * .4), w = h * .55, id = c.owner(g.z, depthOutline(g.z), depthTech(g.z)), ramp = c.r(p.material), kind = v === 'mixed' ? ['headstone', 'cross', 'broken'][g.k % 3] : v;
      const side = Math.sign(env.lightX - px) || 1, sh = (x) => env.haze(clamp(.35 + ((x + .5 - px) / w) * side * .5), g.z);
      if (kind === 'cross') { c.line(px, py, px + g.lean * h, py - h, Math.max(1, w * .3), ramp, id, (t, e) => env.haze(.4 + e * side * .25, g.z)); c.line(px - w * .45 + g.lean * h * .7, py - h * .7, px + w * .45 + g.lean * h * .7, py - h * .7, Math.max(1, w * .28), ramp, id, .5); continue; }
      if (kind === 'tomb') { const gy = footingY(env, g.x, g.z, size * 2, size, cam.yaw || 0); box(env, { x: g.x, z: g.z, w: size * 2, d: size, y0: gy, y1: gy + size * .6, tex: 'ashlar', ramp: p.material, id, yaw: cam.yaw || 0 }); continue; }
      if (kind === 'cairn') { for (let k = 0; k < 4; k++) c.ellipse(px + (hash2(k, g.k, 2) - .5) * w * .4, py - h * (k * .22 + .1), w * (.5 - k * .09), h * .14, ramp, id, (u, vv) => clamp(.4 + u * side * .3 - vv * .2)); continue; }
      c.rect(px - w / 2 - 2, py - h - 2, px + w / 2 + 2, py + 1, ramp, id, (x, y) => { const lx = x + .5 - px - g.lean * (py - y), t = (py - y) / h; if (Math.abs(lx) > w / 2 || t < 0) return null; const capT = 1 - (w / 2) / h; if (t > capT && Math.hypot(lx / (w / 2), (t - capT) * h / (w / 2)) > 1) return null;
        if (kind === 'broken' && t > .55 + (lx / w) * .4) return null; const moss = fbm(x * .3, y * .3, g.k, 2) > .68 ? [c.r('foliage'), .35] : null; return moss || sh(x - g.lean * (py - y)); }); } } });
def('airship', { variants: ['dirigible', 'sky_galleon', 'blimp', 'warship', 'saucer'], material: 'cloth', role: 'detail',
  draw(env, p) { const q = place(env, p, 150, 12, 40), { c, cam } = env, v = p.variant || 'dirigible', alt = p.y ?? q.s * 4, [cx, cy] = cam.project(q.x, alt, q.z), s = cam.scale(q.z), L = q.w * s / 2, R = q.s * s / 2, side = Math.sign(env.lightX - cx) || 1, dir = (q.seed % 2) ? 1 : -1;
    if (v === 'saucer') { c.ellipse(cx, cy, L, R * .35, c.r('metal'), q.id, (u, vv) => clamp(.45 + u * side * .3 - vv * .3 + (Math.abs(vv) < .12 ? .2 : 0))); c.ellipse(cx, cy - R * .3, L * .35, R * .3, c.r('glow'), q.id, (u, vv) => vv < .3 ? .75 + u * .2 : null); glowHalo(env, cx, cy + R * .4, L * .8, q.z, .4); return; }
    if (v === 'sky_galleon') { const hull = c.r('wood'); c.rect(cx - L, cy, cx + L, cy + R * .9, hull, q.id, (x, y) => { const u = (x - cx) / L * dir, t = (y - cy) / (R * .9); if (Math.abs(u) > 1 - t * .3 || (u > .7 && t > .5)) return null; return env.haze(clamp(.5 - t * .35 + ((y | 0) % 3 ? 0 : -.1)), q.z); });
      c.ellipse(cx, cy - R * 1.1, L * .8, R * .7, c.r('cloth'), q.id, (u, vv) => env.haze(clamp(.5 + u * side * .3 - vv * .2 + (Math.abs(((u + 1) * 4) % 1 - .5) < .06 ? -.15 : 0)), q.z)); for (const sg of [-.5, .5]) c.line(cx + sg * L * .6, cy - R * .5, cx + sg * L * .6, cy, 1, c.r('wood'), q.id, .3); return; }
    const env2 = v === 'warship' ? c.r('metal') : c.r(q.ramp); c.ellipse(cx, cy, L, R * (v === 'blimp' ? .55 : .45), env2, q.id, (u, vv, x) => { const ribs = Math.abs(((u + 1) * (v === 'blimp' ? 3 : 7)) % 1 - .5) < .05 ? -.12 : 0; return env.haze(clamp(.48 + u * side * .22 - vv * .32 + ribs + (vv < -.6 ? .1 : 0)), q.z); });
    const tail = cx - L * .85 * dir; c.poly([[tail, cy], [tail - L * .2 * dir, cy - R * .6], [tail - L * .25 * dir, cy - R * .55], [tail - L * .05 * dir, cy]], env2, q.id, .35); c.poly([[tail, cy], [tail - L * .2 * dir, cy + R * .45], [tail - L * .25 * dir, cy + R * .4], [tail - L * .05 * dir, cy]], env2, q.id, .25);
    const gw = L * .35, gy = cy + R * .45; c.rect(cx - gw, gy, cx + gw, gy + Math.max(2, R * .22), c.r('wood'), q.id, (x, y) => ((x | 0) % 4 === 0 && y < gy + R * .12) ? [c.r('glow'), .85] : env.haze(.35, q.z));
    for (const sg of [-1, 1]) c.line(cx + sg * gw * .8, gy, cx + sg * gw * .5, cy + R * .3, 1, c.r('metal'), q.id, .3);
    const px = cx + gw * 1.2 * -dir; c.line(px, gy - R * .25, px, gy + R * .25, 1, c.r('metal'), q.id, .55);
    if (v === 'warship') for (let k = 0; k < 5; k++) c.put(cx - L * .5 + k * L * .25, cy + R * .2, c.r('metal'), .1, q.id); } });
// ---------- interiors: walls, vaults and openings by per-pixel ray casting; furniture ----------
function roomOf(env) { return env.room || { w: 12, h: 8, d: 30, cx: 0 }; }
// Ray through a pixel in the room's frame (the room turns with a two-point camera, like the floor tiles).
function roomRay(env, sx, sy) { const [dx, dy] = ray(env.cam, sx, sy), a = env.cam.yaw || 0, cs = Math.cos(a), sn = Math.sin(a); return [dx * cs + sn, dy, -dx * sn + cs]; }
function ray(cam, sx, sy) { let x = sx; if (cam.tilt) x = cam.vx + (sx - cam.vx) / Math.max(.2, 1 - cam.tilt * (cam.hy - sy) / H); return [(x + .5 - cam.vx) / cam.f, (cam.hy - sy - .5) / cam.f]; }
function roomLight(env) { const R = roomOf(env); if (env.roomLightPos) return env.roomLightPos; const { cam } = env, z = env.light.kind === 'window' || env.light.kind === 'backlight' ? R.d : R.d * .55;
  const [dx, dy] = ray(cam, env.lightX, env.lightY); return (env.roomLightPos = { x: clamp(dx * z, R.cx - R.w / 2 + .5, R.cx + R.w / 2 - .5), y: clamp(cam.eye + dy * z, .5, R.h - .3), z }); }
function fromRoom(env, x, z) { const a = env.cam.yaw || 0, cs = Math.cos(a), sn = Math.sin(a); return [x * cs - z * sn, x * sn + z * cs]; }
function isoWall(env, p, which) { const { c, cam } = env, R = roomOf(env), z0 = 20 - R.d / 2, x0 = R.cx - R.w / 2, tex = TEXTURES[p.texture] || TEXTURES[MAT_TEX[p.material] || 'ashlar'], ramp = c.r(p.material), id = c.owner(1e4, 1, TECH.tile), seed = p.seed || 3;
  if (which === 'back') face(c, cam, [x0, 0, z0], [R.w, 0, 0], [0, R.h, 0], ramp, id, (u, v) => clamp(.55 + tex(u * R.w, v * R.h, seed) * .9 - (1 - v) * .08 + (v > .97 ? .2 : 0)));
  else face(c, cam, [x0, 0, z0], [0, 0, R.d], [0, R.h, 0], ramp, id, (u, v) => clamp(.36 + tex(u * R.d, v * R.h, seed + 5) * .9 - (1 - v) * .08 + (v > .97 ? .2 : 0)));
  if (which === 'back' && p.variant && p.variant !== 'none') { const ow = Math.min(R.w * .3, 3); face(c, cam, [R.cx - ow / 2, R.h * .3, z0 + .01], [ow, 0, 0], [0, R.h * .4, 0], c.r(p.variant === 'portal' ? 'glow' : 'sky'), id, (u, v) => (Math.abs(u - .5) < .03 || Math.abs(v - .5) < .04) && p.variant !== 'portal' ? [ramp, .2] : .8 - v * .2); } }
function lightPosOf(env, L) {
  const R = roomOf(env), { cam } = env, z = L.z != null ? L.z : (L.kind === 'window' || L.kind === 'backlight' || L.type === 'area' ? R.d : R.d * .55);
  const [dx, dy] = ray(cam, L.x * W, L.y * H);
  return { x: clamp(dx * z, R.cx - R.w / 2 + .5, R.cx + R.w / 2 - .5), y: clamp(cam.eye + dy * z, .5, R.h - .3), z };
}
function litAt(env, P, n, lo = .1, hi = .85) {
  const R = roomOf(env), list = env.lights && env.lights.length ? env.lights : [env.light];
  let acc = 0;
  for (const L of list) {
    const Lp = L.type === 'directional' && L.kind !== 'window' ? { x: P[0] + L.L[0] * 8, y: P[1] + L.L[1] * 8, z: P[2] + L.L[2] * 8 } : lightPosOf(env, L);
    const v = [Lp.x - P[0], Lp.y - P[1], Lp.z - P[2]], d = Math.hypot(...v) || 1, nd = (v[0] * n[0] + v[1] * n[1] + v[2] * n[2]) / d;
    const reach = Math.max(8, R.d * (.85 + (1 - (L.falloff ?? .35)) * .4));
    const f = clamp((.25 + .75 * Math.max(0, nd)) * clamp(1.3 - d / reach) + .04);
    acc += f * (L.intensity ?? 1);
  }
  const warm = list.some(L => L.kind === 'torch' || L.kind === 'lamp' || L.kind === 'fire');
  return lerp(lo * .45, hi * (warm ? .95 : 1.08), clamp(acc) ** (warm ? 2.1 : 1.45));
}
const WALL_FEATURES = ['plain', 'pilasters', 'arcade', 'windows', 'shelves', 'pipes', 'cave', 'bulkhead', 'panels', 'torn', 'mine_tunnel', 'brick_tunnel', 'sewer', 'lava_tube', 'ice_tunnel'];
// Tunnel bores: the rough cave plus timbered mine drifts, ribbed brick tunnels, sewers with a water channel, lava tubes and ice tunnels.
const TUNNELS = { cave: {}, mine_tunnel: { timber: true }, brick_tunnel: { smooth: true, tex: 'brick', ribs: 2.4 }, sewer: { smooth: true, tex: 'brick', ribs: 3.2, water: true }, lava_tube: { lava: true }, ice_tunnel: { tex: 'ice_block', smooth: true, ice: true } };
// A rough rock tunnel replaces the box room when the walls are a cave: a noisy elliptical bore with hanging stalactites, cut by the floor plane.
function caveBore(env, p, opt = {}) { const { c, cam } = env, R = roomOf(env), seed = p.seed || 3, ramp = c.r(opt.ice ? 'cloud' : p.material), tex = TEXTURES[opt.tex] || TEXTURES[p.texture] || TEXTURES.rough_hewn, ids = {};
  const idAt = z => { const k = z > 70 ? 0 : z > 14 ? 1 : 2; return ids[k] ?? (ids[k] = c.owner(z, k === 2 ? 1 : 0, depthTech(z))); };
  const cx = R.cx, cy = R.h * .42, rx0 = R.w / 2, ry0 = R.h * .58, eye = cam.eye;
  const stal = (th, z) => { if (Math.sin(th) < .35) return 0; const a = (th - Math.PI / 2) / .5, zi = Math.floor(z / 1.7), ai = Math.floor(a * 4); let best = 0;
    for (const dz of [0, 1]) for (const da of [0, 1]) { const zc = (zi + dz - .5 + hash2(zi + dz, ai + da, seed) * .6) * 1.7, ac = (ai + da - .5 + hash2(ai + da, zi + dz, seed + 1) * .6) / 4, h = hash2(zi + dz, ai + da, seed + 2);
      if (h < .45) continue; const w = .55 + h * .5, d = Math.hypot((z - zc) / w, (a - ac) * 3.2); if (d < 1) best = Math.max(best, (1 - d) * (.18 + h * .3)); } return best; };
  const mod = (th, z) => 1 + (fbm(th * 1.6 + 7, z * .12, seed, 4) - .5) * .5 + Math.sin(z * .35 + th * 2 + seed) * .06;
  const stal0 = stal, mod0 = mod, stalF = opt.smooth ? () => 0 : stal0, modF = opt.smooth ? (th, z) => 1 + (fbm(th * 2 + 7, z * .2, seed, 2) - .5) * .04 : mod0;
  c.rect(0, 0, W, H, ramp, 0, (x, y) => { const [dx, dy, dz] = roomRay(env, x, y); let rx = rx0, ry = ry0, tt = 0, th = 0, sl = 0;
    for (let it = 0; it < 5; it++) { const a = (dx / rx) ** 2 + (dy / ry) ** 2, b = 2 * (dx * -cx / (rx * rx) + dy * (eye - cy) / (ry * ry)), cc = (cx / rx) ** 2 + ((eye - cy) / ry) ** 2 - 1, disc = b * b - 4 * a * cc; if (disc < 0) return null;
      tt = (-b + Math.sqrt(disc)) / (2 * a); const X = dx * tt, Y = eye + dy * tt; th = Math.atan2((Y - cy) / ry, (X - cx) / rx); sl = stalF(th, tt * dz); const m = modF(th, tt * dz) - sl; rx = rx0 * m; ry = ry0 * m; }
    const t = tt * dz, X = dx * tt, Y = eye + dy * tt; if (t <= 0 || t > R.d) return null; if (Y < .02) return null;
    const n = norm3([-(X - cx) / (rx * rx), -(Y - cy) / (ry * ry), -.25 + (fbm(th * 3, t * .3, seed + 5, 2) - .5) * .8]);
    let val = litAt(env, [X, Y, t], n, .05, .8) + tex(th * R.w * .35, t * .6, seed) * .5 + (fbm(th * 4, t * .25, seed + 9, 3) - .5) * .3 + (sl > .05 ? (Math.cos(th) * Math.sign(env.lightX - W / 2) > 0 ? .1 : -.08) + (sl > .25 ? .06 : 0) : 0);
    if (opt.ribs) { const rb = (t % opt.ribs) / opt.ribs; if (rb < .08) val += .14; else if (rb < .11) val -= .12; }
    if (opt.lava && Math.abs(fbm(th * 7 + 2, t * .6, seed + 4, 3) - .5) < .007 + (Y < 1.2 ? .006 : 0)) return [c.r('glow'), .75 + hash2(x, y, 3) * .2, idAt(t)];
    if (Y < .6) val -= .06; return [ramp, clamp(val), idAt(t)]; });
  if (opt.timber) { const hh = R.h * .68, half = R.w * .38, post = .3, yaw = cam.yaw || 0;
    const subj = (env.plan.parts.find(q => q.kind === 'column' && q.variant === 'timber') || {}).distance;
    for (let z = 5.2; z < R.d - .6; z += 4.2) { if (subj != null && Math.abs(z - subj) < 2.2) continue; // the subject itself is the frame at that depth
      const id = c.owner(z, depthOutline(z), depthTech(z)), [cx, cz] = fromRoom(env, R.cx, z);
      for (const sg of [-1, 1]) { const [x, zz] = fromRoom(env, R.cx + sg * half, z); box(env, { x, z: zz, w: post, d: post, y0: 0, y1: hh, tex: 'wood', ramp: 'wood', id, seed: z | 0 }); }
      box(env, { x: cx, z: cz, w: half * 2 + post, d: post * 1.1, y0: hh - post, y1: hh, tex: 'wood', ramp: 'wood', id, seed: (z | 0) + 1, yaw }); }
}
  if (opt.water) { const water = c.r('water'); c.rect(0, cam.hy, W, H, water, 0, (x, y) => { const k = y * W + x, ow = c.owners[c.id[k]]; if (!ow || !ow.flat) return null; const [dx, dy, dz] = roomRay(env, x, y); if (dy >= 0) return null; const tt = -cam.eye / dy, X = dx * tt - cx, t = tt * dz; if (t > R.d || Math.abs(X) > R.w * .2) return null;
    return [water, clamp(.3 + (vnoise(X * 2, t * .4, seed) > .7 ? .3 : 0) + (Math.abs(Math.abs(X) - R.w * .2) < .08 ? .3 : 0)), c.id[k]]; }); } }
def('side_walls', { variants: WALL_FEATURES, material: 'stone', role: 'support', order: 1,
  draw(env, p) { if (env.cam.iso) return isoWall(env, p, 'side'); if (TUNNELS[p.variant]) return caveBore(env, p, TUNNELS[p.variant]); const { c, cam } = env, R = roomOf(env), v = p.variant || 'plain', tex = TEXTURES[p.texture] || TEXTURES[v === 'cave' ? 'rough_hewn' : v === 'bulkhead' ? 'metal_plate' : v === 'panels' ? 'wood' : MAT_TEX[p.material] || 'ashlar'], seed = p.seed || 3, ramp = c.r(p.material), bay = clamp(p.width ?? R.d / 6, 1, 40);
    const top = R.vault ? R.h - R.w / 2 : R.h, ids = {};
    const idAt = z => { const k = z > 70 ? 0 : z > 14 ? 1 : 2; return ids[k] ?? (ids[k] = c.owner(z, 0, depthTech(z))); };
    // a lone side_walls part coats both walls; when several are present, x or side picks left (-1) or right (+1)
    const mates = env.plan.parts.filter(q => q.kind === 'side_walls' && !TUNNELS[q.variant]), sideOnly = p.side || (mates.length > 1 && p.x != null && p.x < .42 ? -1 : mates.length > 1 && p.x != null && p.x > .58 ? 1 : 0);
    c.rect(0, 0, W, H, ramp, 0, (x, y) => { const [dx, dy, dz] = roomRay(env, x, y); if (Math.abs(dx) < 1e-5) return null; const side = dx < 0 ? -1 : 1; if (sideOnly && side !== sideOnly) return null; const plane = R.cx + side * R.w / 2; if (plane * side <= 0) return null; const tt = plane / dx, t = tt * dz; if (t > R.d || t <= 0) return null;
      let wy = cam.eye + dy * tt; const rough = v === 'cave' ? (fbm(t * .25, wy * .25, seed, 3) - .5) * R.w * .35 : 0; if (wy < 0 || wy > top + rough * .5) return null;
      const u = t, n = [-side, 0, 0]; let val = litAt(env, [plane, wy, t], n) + tex(u, wy, seed + (side > 0 ? 7 : 0)) * .9;
      const b = (u % bay) / bay;
      if (v === 'pilasters' || v === 'arcade' || v === 'windows') { if (b < .12) val += b < .03 ? -.14 : .12; }
      if (v === 'arcade' && b > .2 && b < .92) { const half = (.72 / 2) * bay, mid = (.56) * bay, sp = top * .6; const lu = (u % bay) - mid; if (wy < sp || Math.hypot(lu, (wy - sp) * 1.2) < half) return [ramp, clamp(.04 + (Math.abs(lu) > half - .3 ? .1 : 0)), idAt(t)]; }
      if (v === 'windows') { const mid = .5 * bay, half = .3 * bay, lu = (u % bay) - mid, sill = top * .16, sp = top * .62, peak = top * .9;
        const inArch = Math.abs(lu) < half && wy > sill && wy < peak && (wy < sp || Math.hypot(lu, (wy - sp) * 1.05) < half);
        if (inArch) { const mull = Math.abs(lu) < .07 || Math.abs(wy - (sill + sp) * .5) < .06 || Math.abs(wy - sp) < .05;
          if (mull) return [ramp, .2, idAt(t)];
          const cur = c.read(x, y), moon = env.light.kind === 'moon' || env.light.kind === 'window';
          if (cur && cur.v > .12) return [cur.ramp, clamp(Math.max(cur.v, .45) * .7 + (moon ? .32 : .42)), idAt(t)];
          return [c.r(moon ? 'sky' : 'glow'), clamp((moon ? .68 : .8) + (wy - sill) / top * .22), idAt(t)]; } }
      if (v === 'shelves') { const sh = (wy % .45) / .45, lb = Math.floor(u / .09); if (wy < top * .85 && wy > .3) { if (sh < .12) return [c.r('wood'), clamp(val - .05), idAt(t)]; const hb = .45 * (.55 + hash2(lb, Math.floor(wy / .45), seed) * .4); if ((wy % .45) < hb + .05) return [c.r(['accent', 'cloth', 'wood', 'foliage'][hash2(lb, 7, Math.floor(wy / .45)) * 4 | 0]), clamp(val * .8 + (hash2(lb, 3, 1) > .7 ? .1 : -.05)), idAt(t)]; return [ramp, .04, idAt(t)]; } }
      if (v === 'pipes') { const pr = (wy % 1.1) / 1.1; if (wy > top * .55 && pr < .3) return [c.r('metal'), clamp(.3 + (pr - .15) * 2.4 * (dy > 0 ? -1 : 1) * .4 + ((u % 3) < .1 ? .2 : 0)), idAt(t)]; }
      if (v === 'bulkhead' && b < .06) return [c.r('accent'), .85, idAt(t)];
      if (v === 'torn' && fbm(u * .3, wy * .3, seed, 3) > .62) val -= .2;
      return [ramp, clamp(val - (wy < .25 ? .08 : 0)), idAt(t)]; });
    // soft, dithered light pools on the floor, falling off from each windowed wall
    if (v === 'windows' || v === 'glass') { const glow = c.r('glow');
      c.rect(0, cam.hy + 1, W, H, 0, 0, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g || g.z > R.d || g.z < .4) return null;
        const sides = sideOnly ? [sideOnly] : [-1, 1]; let add = 0;
        for (const sg of sides) { const wall = R.cx + sg * R.w / 2, dist = Math.abs(g.x - wall), fall = clamp(1 - dist / (R.w * .7)); if (fall <= 0) continue;
          const bayU = (g.z % bay) / bay, inBay = bayU > .22 && bayU < .78, along = 1 - Math.abs(bayU - .5) / .28;
          add = Math.max(add, fall * (inBay ? .22 + along * .16 : .06) * (1 - clamp((g.z - 2) / (R.d * 1.1))) ); }
        if (add < .03) return null; const k = y * W + x; if (BAYER[(y & 3) * 4 + (x & 3)] < add * 1.6) { if (c.val[k] > .2) { c.ramp[k] = glow; } c.val[k] = clamp(c.val[k] + add); c.tech[k] = TECH.dither; }
        else c.val[k] = clamp(c.val[k] + add * .45); return null; }); }
  } });
def('ceiling', { variants: ['flat', 'beams', 'vault', 'coffered', 'pipes', 'rock', 'dome_oculus', 'girders', 'broken', 'barrel', 'ribbed', 'groin', 'hammerbeam', 'pendentive'], material: 'stone', role: 'support', order: 2,
  draw(env, p) { if (env.cam.iso || env.plan.parts.some(q => q.kind === 'side_walls' && TUNNELS[q.variant])) return; const { c, cam } = env, R = roomOf(env), v = p.variant || 'beams', seed = p.seed || 4, ramp = c.r(v === 'beams' || v === 'coffered' || v === 'hammerbeam' ? 'wood' : v === 'pipes' || v === 'girders' ? 'metal' : p.material), id = c.owner(R.d * .5, 0, TECH.tile), bay = clamp(p.width ?? R.d / 6, .8, 40);
    c.rect(0, 0, W, cam.hy, ramp, id, (x, y) => { const [dx, dy, dz] = roomRay(env, x, y); if (dy <= 0) return null; let t, tt, wx, wy, n = [0, -1, 0];
      if (v === 'vault' || v === 'dome_oculus' || v === 'barrel' || v === 'ribbed' || v === 'groin' || v === 'pendentive') { const r = R.w / 2, hs = R.h - r, a = dx * dx + dy * dy, b = 2 * (-dx * R.cx + dy * (cam.eye - hs)), cc = R.cx * R.cx + (cam.eye - hs) ** 2 - r * r, disc = b * b - 4 * a * cc; if (disc < 0) return null; tt = (-b + Math.sqrt(disc)) / (2 * a); wx = dx * tt - R.cx; wy = cam.eye + dy * tt; if (wy < hs) return null; n = norm3([-wx, -(wy - hs), 0]); }
      else { tt = (R.h - cam.eye) / dy; wx = dx * tt - R.cx; wy = R.h; if (Math.abs(wx) > R.w / 2) return null; }
      t = tt * dz; if (t <= 0) return null;
      if (t > R.d) return null; let val = litAt(env, [wx + R.cx, wy, t], n, .06, .7);
      if (v === 'vault' || v === 'barrel') { const rib = (t % bay) / bay; if (rib < .08) val += .14; else if (rib < .12) val -= .1; val += TEXTURES.ashlar(Math.atan2(wy, wx) * 4, t, seed) * .6; if (Math.abs(wx) < .15) val += .1; }
      if (v === 'ribbed') { const rib = (t % (bay * .55)) / (bay * .55); if (rib < .1) val += .16; else if (rib < .16) val -= .1; val += TEXTURES.ashlar(Math.atan2(wy, wx) * 6, t, seed) * .55; if (Math.abs(wx) < .12) val += .12; }
      if (v === 'groin') { const rib = (t % bay) / bay, cross = Math.abs((wx / (R.w / 2)) - (t / R.d * 2 - 1)); if (rib < .08 || cross < .06) val += .16; else if (rib < .12) val -= .08; val += TEXTURES.ashlar(wx * 3, t, seed) * .5; }
      if (v === 'pendentive') { const d = Math.hypot(wx, t - R.d * .5) / (R.w / 2); val += d < .35 ? .08 : d < .55 ? -.06 : .02; val += TEXTURES.ashlar(wx * 2, t, seed) * .45; }
      if (v === 'hammerbeam') { const bb = (t % 2.2) / 2.2; if (bb < .18) val += .12 - (bb > .14 ? .2 : 0); else val -= .08; if (Math.abs(Math.abs(wx) - R.w * .42) < .16 && bb < .5) val += .1; }
      if (v === 'dome_oculus') { const d = Math.hypot(wx, t - R.d * .5); if (d < R.w * .12) return [c.r('sky'), .95]; val += Math.floor(d / (R.w * .08)) % 2 ? .05 : -.05; }
      if (v === 'beams') { const bb = (t % 1.6) / 1.6; if (bb < .22) val += .1 - (bb > .17 ? .2 : 0); else val -= .1; if (Math.abs(Math.abs(wx) - R.w * .3) < .12) val += .08; }
      if (v === 'coffered') { const cu = ((wx + 50) % 1.4) / 1.4, cv = (t % 1.4) / 1.4, edge = Math.min(cu, cv, 1 - cu, 1 - cv); val += edge < .1 ? .1 : edge < .16 ? -.12 : -.04; }
      if (v === 'pipes') { const pr = ((wx + 50) % .9) / .9; if (pr < .35) val += .1 - Math.abs(pr - .17) * .6; if ((t % 4) < .2) val += .1; }
      if (v === 'girders') { const g = (t % bay) / bay; if (g < .06 || Math.abs(Math.abs(wx) / (R.w / 2) - g) < .04) val += .15; else if (g < .5 && (((wx + 50) * 3) % 1) < .2) return null; }
      if (v === 'rock') val += (fbm(wx * .4, t * .4, seed, 4) - .5) * .4;
      if (v === 'broken') { const hole = fbm(wx * .22 + 3, t * .07, seed, 4) + clamp(t / R.d) * .25 - Math.abs(wx) / R.w * .5, rafter = (t % bay) / bay < .07 && hash2(Math.floor(t / bay), 1, seed) > .35 && Math.abs(wx) < R.w * (.2 + hash2(Math.floor(t / bay), 2, seed) * .35);
        if (hole > .4 && !rafter) return null; if (rafter) return clamp(.06 + (t % bay) / bay); val = val * .55 + TEXTURES.ashlar(wx * 2, t, seed) * .6 - (hole > .34 ? .14 : 0); }
      return clamp(val); }); } });
const OPENINGS = ['none', 'arch', 'door', 'window', 'great_window', 'portal', 'viewport', 'cave_mouth', 'throne_alcove'];
def('back_wall', { variants: OPENINGS, material: 'stone', role: 'support',
  draw(env, p) { if (env.cam.iso) return isoWall(env, p, 'back'); const { c, cam } = env, R = roomOf(env), v = p.variant || 'arch', tex = TEXTURES[p.texture] || TEXTURES[MAT_TEX[p.material] || 'ashlar'], seed = p.seed || 5, ramp = c.r(p.material), id = c.owner(R.d, depthOutline(R.d) ? 1 : 0, depthTech(R.d)), ow = clamp(p.size ?? R.w * .4, .3, R.w), oh = R.h * .72;
    const top = R.vault ? R.h - R.w / 2 : R.h;
    const inOpen = (wx, wy) => { const ax = Math.abs(wx); if (v === 'none') return 0;
      if (v === 'door') return ax < ow * .25 && wy < Math.min(2.4, oh * .5) ? 1 : 0;
      if (v === 'cave_mouth') return fbm(wx * .3, wy * .3, seed, 3) * .6 + (1 - Math.hypot(wx / ow, (wy - oh * .4) / (oh * .55))) > .55 ? 1 : 0;
      if (v === 'viewport') { const vw = Math.max(ow, R.w * .46), fx = Math.abs(((wx / (vw / 2)) % 1 + 1) % 1 - .5), lo = R.h * .14 + Math.abs(wx) / vw * R.h * .08, hi = R.h * .9 - Math.abs(wx) / vw * R.h * .1; return ax < vw && wy > lo && wy < hi && fx < .475 ? 1 : 0; }
      if (v === 'great_window') { const cy = top * .62, rr = ow * .5; if (Math.hypot(wx, wy - cy) < rr) { const a = Math.atan2(wy - cy, wx), d = Math.hypot(wx, wy - cy) / rr; return (Math.abs(((a / Math.PI * 6) % 1 + 1) % 1 - .5) < .07 || Math.abs(d - .5) < .04) ? 2 : 1; } if (ax < ow * .4 && wy > top * .12 && wy < cy - rr * .9) return Math.abs(((wx / (ow * .2)) % 1 + 1) % 1 - .5) < .1 ? 2 : 1; return 0; }
      const half = v === 'window' ? ow * .3 : ow / 2, spring = v === 'window' ? oh * .75 : oh - half, base = v === 'window' ? oh * .3 : 0;
      if (ax < half && wy > base && (wy < spring || Math.hypot(wx, wy - spring) < half)) return v === 'window' && (Math.abs(wx) < .06 * half * 3 || Math.abs(wy - spring * .8) < .08) ? 2 : 1;
      if (v === 'throne_alcove' && ax < half * 1.2) return 0; return 0; };
    c.rect(0, 0, W, H, ramp, id, (x, y) => { const [dx, dy, dz] = roomRay(env, x, y); if (dz <= 1e-4) return null; const tt = R.d / dz, wx = dx * tt - R.cx, wy = cam.eye + dy * tt; if (Math.abs(wx) > R.w / 2 + .01 || wy < 0) return null;
      if (wy > top) { if (!R.vault) return null; const r = R.w / 2; if (Math.hypot(wx, wy - top) > r) return null; }
      const o = inOpen(wx, wy); if (o === 2) return [c.r('metal'), .2]; if (o === 1) return v === 'portal' ? [c.r('glow'), clamp(1 - Math.hypot(wx / ow, (wy - oh * .45) / oh) + (hash2(x >> 1, y >> 1, 3) - .5) * .2)] : null;
      let val = litAt(env, [wx + R.cx, wy, R.d], [0, 0, -1]) + tex(wx + 50, wy, seed) * .9; const near = inOpen(wx * .94, wy * .97) || inOpen(wx * 1.06, wy * 1.02) || inOpen(wx, wy - .25);
      if (near && v !== 'none') val += (v === 'cave_mouth' ? .2 : .14) * (Math.sign(wx) === Math.sign(env.lightX - cam.vx) ? 1 : -.4);
      if (v === 'portal') { const d = Math.hypot(wx / ow, (wy - oh * .45) / oh); if (d < .55) return [c.r('glow'), clamp(1 - d * 1.2 + (hash2(x >> 1, y >> 1, 3) - .5) * .25)]; if (d < .65) return [ramp, .9]; }
      if (v === 'throne_alcove' && Math.abs(wx) < ow * .6 && wy < oh) val -= .25;
      return clamp(val); }); } });
def('colonnade', { variants: ['round', 'square', 'twisted', 'bone', 'metal', 'broken', 'arcade'], material: 'stone', role: 'support',
  draw(env, p) { const { c, cam } = env, R = roomOf(env), v = p.variant || 'round', bay = clamp(p.width ?? R.d / 6, 1.2, 40), r = clamp(p.size ?? R.w * .045, .1, 4), inset = r * 2.5, top = R.vault ? R.h - R.w / 2 : R.h, n = clamp(Math.floor(R.d / bay), 1, 24);
    const items = []; for (let i = 1; i <= n; i++) for (const sg of [-1, 1]) { const [x, z] = env.cam.iso ? [R.cx + sg * (R.w / 2 - inset), 20 - R.d / 2 + i * bay - bay * .3] : fromRoom(env, R.cx + sg * (R.w / 2 - inset), i * bay - bay * .3); items.push({ x, z, i, sg }); } items.sort((a, b) => b.z - a.z);
    for (const it of items) { if (it.z < .6) continue; const id = c.owner(it.z, depthOutline(it.z), depthTech(it.z)), broken = (v === 'broken' || p.state === 'ruined') && hash2(it.i, it.sg, p.seed || 1) > .55, hh = broken ? top * (.25 + hash2(it.i, it.sg + 3, 2) * .45) : top;
      if (v === 'square' || v === 'metal') box(env, { x: it.x, z: it.z, w: r * 2, d: r * 2, y0: 0, y1: hh, tex: v === 'metal' ? 'metal_plate' : MAT_TEX[p.material] || 'ashlar', ramp: v === 'metal' ? 'metal' : p.material, id, seed: it.i });
      else cylinder(env, { x: it.x, z: it.z, y0: 0, y1: hh, r, ramp: v === 'bone' ? 'cloud' : p.material, id, flutes: v === 'round' ? 10 : 0, tex: v === 'bone' ? 'bone_stack' : null, bands: v === 'twisted' ? Array.from({ length: Math.ceil(hh / .5) }, (_, k) => k * .5) : null, seed: it.i,
        cut: broken ? (x) => cam.project(it.x, hh, it.z)[1] + (hash2(x, it.i, 3) * 2.5 * cam.scale(it.z) * .1) : null });
      if (!broken) { box(env, { x: it.x, z: it.z, w: r * 3, d: r * 3, y0: hh - r * .9, y1: hh, tex: MAT_TEX[p.material] || 'ashlar', ramp: p.material, id }); box(env, { x: it.x, z: it.z, w: r * 2.8, d: r * 2.8, y0: 0, y1: r * .8, tex: MAT_TEX[p.material] || 'ashlar', ramp: p.material, id }); } } } });
def('column', { variants: ['round', 'square', 'twisted', 'broken', 'pillar_of_light', 'timber', 'doric', 'ionic', 'corinthian', 'fluted'], material: 'stone', role: 'detail',
  draw(env, p) { const q = place(env, p, 6, 6, 1), { c, cam } = env, v = p.variant || 'round';
    if (v === 'doric' || v === 'ionic' || v === 'corinthian' || v === 'fluted') { classicalColumn(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + q.s, r: Math.max(q.w / 2, .12), order: v === 'fluted' ? 'doric' : v, flutes: 8, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, tex: q.tex, baseY: q.y, broken: v === 'broken' || q.ruined }); return; }
    if (v === 'pillar_of_light') { const [cx, by] = cam.project(q.x, 0, q.z), hw = q.w / 2 * cam.scale(q.z); c.rect(cx - hw * 2, 0, cx + hw * 2, by, c.r('glow'), c.owner(q.z, 0, TECH.dither), (x) => { const u = Math.abs(x + .5 - cx) / hw; return u < 1 ? 1 - u * .2 : u < 2 ? null : null; }); glowHalo(env, cx, by - 4, hw * 6, q.z, .5); return; }
    if (v === 'timber') { // a thick mine prop: square post, cap beam and two braces
      const h = q.s, w = Math.max(q.w, .45); box(env, { x: q.x, z: q.z, w, d: w, y0: 0, y1: h, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed, yaw: q.yaw }); box(env, { x: q.x, z: q.z, w: w * 6, d: w * 1.1, y0: h - w * .9, y1: h, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed + 1, yaw: q.yaw });
      for (const sg of [-1, 1]) { const [ax, ay] = cam.project(q.x + sg * w * .5, h - w * 2.6, q.z - w * .6), [bx, by] = cam.project(q.x + sg * w * 2.4, h - w * .9, q.z - w * .6); c.line(ax, ay, bx, by, Math.max(1, w * .5 * cam.scale(q.z)), c.r('wood'), q.id, (t, e) => .28 + e * .16); } return; }
    const h = v === 'broken' || q.ruined ? q.s * .55 : q.s; if (v === 'square') box(env, { x: q.x, z: q.z, w: q.w, d: q.w, y0: 0, y1: h, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw });
    else cylinder(env, { x: q.x, z: q.z, y0: 0, y1: h, r: q.w / 2, ramp: q.ramp, id: q.id, flutes: 10, bands: v === 'twisted' ? Array.from({ length: Math.ceil(h / .5) }, (_, k) => k * .5) : null, cut: v === 'broken' || q.ruined ? (x) => cam.project(q.x, h, q.z)[1] + hash2(x, 1, q.seed) * 3 : null });
    if (v !== 'broken' && !q.ruined) box(env, { x: q.x, z: q.z, w: q.w * 1.4, d: q.w * 1.4, y0: h - q.w * .4, y1: h, tex: q.tex, ramp: q.ramp, id: q.id, yaw: q.yaw }); } });
def('stairs', { variants: ['straight', 'grand', 'ruined', 'spiral', 'dais'], material: 'stone', role: 'support',
  draw(env, p) { const q = place(env, p, 10, 3, 6), { c, cam } = env, R = env.room, v = p.variant || 'straight', steps = clamp(p.count ?? (v === 'dais' ? 3 : 10), 2, 40), y0 = q.y, rise = q.s / steps;
    let run = v === 'dais' ? .6 : rise * 1.6, w = v === 'grand' ? q.w * 1.5 : q.w;
    if (R) { w = Math.min(w, R.w * (v === 'spiral' ? .4 : .55)); if (v !== 'spiral') { const remain = Math.max(1.1, R.d - .5 - (p.distance ?? 10)); if (steps * run > remain) run = remain / steps; } }
    const along = (k) => { if (R && !cam.iso && p.wx == null) return fromRoom(env, (R.cx || 0) + ((p.x ?? .5) - .5) * R.w, (p.distance ?? 10) + k * run); return [q.x, q.z + k * run]; };
    if (v === 'spiral') { // wedge treads winding round a central newel, risers lit by their facing, an outer handrail; base on the floor
      const ro = w / 2, ri = ro * .16, da = .45, a0 = (q.seed % 6) * .5, P = (a, r, y) => cam.project(q.x + Math.cos(a) * r, y, q.z + Math.sin(a) * r * .8), ramp = c.r(q.ramp), Ldir = Math.atan2(-(env.lightY - H / 2), env.lightX - W / 2);
      const treads = Array.from({ length: steps }, (_, k) => ({ k, a: a0 + k * da, y: y0 + (k + 1) * rise })).sort((A, Bq) => Math.sin(Bq.a + da / 2) - Math.sin(A.a + da / 2));
      let newel = false; const drawNewel = () => { cylinder(env, { x: q.x, z: q.z, y0, y1: y0 + q.s + 1, r: Math.max(.08, ri), ramp: q.ramp, id: q.id }); newel = true; };
      for (const t of treads) { if (!newel && Math.sin(t.a + da / 2) < 0) drawNewel(); const a1 = t.a + da * 1.02, face = Math.cos(t.a + da / 2 - Ldir);
        c.poly([P(t.a, ri, t.y), P(t.a, ro, t.y), P(a1, ro, t.y), P(a1, ri, t.y)], ramp, q.id, (x, y) => env.haze(.62 + face * .12 + (hash2(x, y, t.k) > .85 ? -.06 : 0), q.z));
        c.poly([P(t.a, ro, t.y), P(a1, ro, t.y), P(a1, ro, t.y - rise), P(t.a, ro, t.y - rise)], ramp, q.id, env.haze(.3 + face * .15, q.z));
        const [hx, hy] = P(t.a, ro, t.y + .9), [gx, gy] = P(a1, ro, t.y + rise + .9), [bx, by] = P(t.a, ro, t.y); c.line(hx, hy, gx, gy, 1, c.r('metal'), q.id, .55); if (t.k % 2 === 0) c.line(bx, by, hx, hy, 1, c.r('metal'), q.id, .35); }
      if (!newel) drawNewel(); return; }
    for (let k = steps - 1; k >= 0; k--) { const mid = along(k + .5), id = c.owner(mid[1], depthOutline(mid[1]), depthTech(mid[1])), ww = v === 'dais' ? w + (steps - k) * 1.2 : w;
      box(env, { x: mid[0], z: mid[1], w: ww, d: run, y0: y0 + k * rise, y1: y0 + (k + 1) * rise, yaw: q.yaw, tex: q.tex, ramp: q.ramp, id, seed: k, topTex: true, ruin: v === 'ruined' && hash2(k, 1, q.seed) > .6 ? (u) => rise * .8 * hash2(Math.floor(u * 2), k, 1) : null, noTop: false, lo: .1, hi: .75 }); }
    if (v === 'grand') for (const sg of [-1, 1]) { const Aat = along(0), Bat = along(steps), A = cam.project(Aat[0] + sg * w / 2, y0 + rise + .9, Aat[1]), B = cam.project(Bat[0] + sg * w / 2, y0 + q.s + .9, Bat[1]); c.line(A[0], A[1], B[0], B[1], Math.max(1, .15 * cam.scale(q.z)), c.r(q.ramp), q.id, .65);
      for (let k = 0; k <= steps; k += 2) { const at = along(k), a = cam.project(at[0] + sg * w / 2, y0 + k * rise, at[1]), b = cam.project(at[0] + sg * w / 2, y0 + k * rise + .9, at[1]); c.line(a[0], a[1], b[0], b[1], Math.max(1, .1 * cam.scale(at[1])), c.r(q.ramp), c.owner(at[1] - .01, depthOutline(at[1]), depthTech(at[1])), .5); } } } });
def('moulding', { variants: ['cornice', 'dado', 'skirting', 'baseboard', 'frieze'], material: 'stone', role: 'detail', order: 3,
  draw(env, p) { if (!env.room || env.cam.iso) return; const { c, cam } = env, R = roomOf(env), v = p.variant || 'cornice';
    const top = R.vault ? R.h - R.w / 2 : R.h, y = v === 'cornice' || v === 'frieze' ? top - (v === 'frieze' ? .85 : .35) : v === 'dado' ? Math.max(.8, R.h * .32) : .06;
    const h = v === 'frieze' ? .7 : v === 'dado' ? .45 : v === 'cornice' ? .32 : .16, tex = p.texture && TEXTURES[p.texture] ? p.texture : 'ashlar', ramp = v === 'frieze' ? 'accent' : (p.material || 'stone');
    const runs = [{ xr: 0, zr: R.d - .25, w: R.w - .3, d: .14 }, { xr: -R.w / 2 + .08, zr: R.d / 2, w: .14, d: R.d - .6 }, { xr: R.w / 2 - .08, zr: R.d / 2, w: .14, d: R.d - .6 }];
    runs.sort((a, b) => b.zr - a.zr);
    for (const run of runs) { const [x, z] = fromRoom(env, run.xr, run.zr); box(env, { x, z, w: run.w, d: run.d, y0: y, y1: y + h, tex, ramp, id: c.owner(z, depthOutline(z), depthTech(z)), seed: p.seed || 3, yaw: cam.yaw || 0 }); } } });
const FURNITURE = ['table', 'throne', 'bookshelf', 'altar', 'sarcophagus', 'chest', 'bed', 'bench', 'bar_counter', 'workbench', 'console', 'machinery', 'barrels', 'crates', 'telescope', 'cauldron', 'globe',
  'chandelier', 'lectern', 'stool', 'book_stack', 'fireplace', 'rug', 'hanging_lamp', 'bell', 'tank', 'funnel', 'landing_pad'];
// A pool of light on the floor around a lamp: brightens floor pixels only, with dithered steps.
function floorPool(env, x, z, R, amt = .35) { const { c, cam } = env, kinds = env.plan.parts, [sx, sy] = cam.project(x, 0, z), rx = R * cam.scale(z) * 1.3;
  c.rect(sx - rx, sy - rx * .6, sx + rx, sy + rx * .6, 0, 0, (px, py) => { const g = cam.ground(px + .5, py + .5); if (!g) return null; const d = Math.hypot(g.x - x, g.z - z) / R; if (d >= 1) return null;
    const k = py * W + px, o = c.owners[c.id[k]]; if (!o || o.part < 0 || !['floor', 'ground', 'rug'].includes(kinds[o.part]?.kind) && !(kinds[o.part]?.kind === 'furniture' && kinds[o.part]?.variant === 'rug')) return null;
    const step = Math.ceil((1 - d) * 4) / 4, dith = ((px + py) & 1) && step < 1 ? .5 : 1; c.val[k] = clamp(c.val[k] + amt * step * dith * (1 - c.val[k] * .6)); return null; }); }
def('furniture', { variants: FURNITURE, material: 'wood', role: 'detail',
  draw(env, p) { const q = place(env, p, 8, 1, 1.6), { c, cam } = env, v = p.variant || 'table', n = clamp(p.count ?? 1, 1, 20), r = rng(q.seed), s = cam.scale(q.z), B = (o) => box(env, { yaw: q.yaw, id: q.id, seed: q.seed, ...o, y0: (o.y0 || 0) + q.y, y1: o.y1 + q.y });
    const mat = q.ramp, sc = q.s, metalRamp = c.r(p.material && p.material !== 'wood' ? p.material : 'metal'), R0 = env.room;
    if (v === 'bell') { // a great bell on a timber headstock hooked to the ceiling: flared waist, lip, clapper, specular streak, ropes
      let bh = Math.max(sc, q.w * .9) * 1.15; const hook = R0 ? clamp(p.y ?? (R0.h - .45), Math.min(R0.h - .2, .8), R0.h - .2) : clamp(p.y ?? 3, .8, 60);
      if (bh > hook - .4) bh = Math.max(.6, hook - .4); const hang = hook - bh, [cx, top] = cam.project(q.x, hang + bh, q.z), [, lip] = cam.project(q.x, hang, q.z), hpx = Math.max(3, lip - top), wpx = bh * .5 * s, side = Math.sign(env.lightX - cx) || 1, wood = c.r('wood');
      const beamY = top - Math.max(2, hpx * .1); c.rect(cx - wpx * 1.6, beamY - Math.max(2, hpx * .12), cx + wpx * 1.6, beamY, wood, q.id, (x, y) => .2 + ((x * 3 + y) % 7 === 0 ? .1 : 0));
      if (R0) { const [, ceil] = cam.project(q.x, R0.h, q.z); for (const sg of [-1, 1]) c.line(cx + sg * wpx * 1.4, ceil, cx + sg * wpx * 1.4, beamY, Math.max(1, wpx * .14), wood, q.id, (t, e) => .2 + e * .1); }
      c.rect(cx - wpx * .22, top - Math.max(1, hpx * .06), cx + wpx * .22, top + 1, metalRamp, q.id, .32);
      c.rect(cx - wpx * 1.1, top, cx + wpx * 1.1, lip + Math.max(1, hpx * .07), metalRamp, q.id, (x, y) => { const t = (y - top) / hpx; if (t > 1.07) return null; const half = wpx * (.42 + .16 * t + .44 * Math.min(1, t) ** 5), u = (x + .5 - cx) / half; if (Math.abs(u) > 1) return null;
        let val = .32 + u * side * .3 + (1 - Math.abs(u)) * .1; if (Math.abs(u * side - .5) < .09) val += .32; if (Math.abs(t - .18) < .025 || Math.abs(t - .84) < .03) val -= .14; if (t > 1) val = .5 - Math.abs(u) * .25; return clamp(val); });
      const [kx, ky] = cam.project(q.x, hang - bh * .18, q.z); c.line(cx, lip - hpx * .4, kx, ky, 1, metalRamp, q.id, .2); c.ellipse(kx, ky, Math.max(1, wpx * .12), Math.max(1, wpx * .14), metalRamp, q.id, .3);
      for (const sg of [-1, 1]) { const rx = cx + sg * wpx * 1.25, len = hpx * (1.1 + hash2(sg + 2, 3, q.seed) * .9); for (let k = 0; k < len; k++) c.put(rx + Math.sin(k * .18 + sg) * .8, beamY + k, wood, .42 + (k % 3 ? 0 : .12), q.id);
        for (let k = 0; k < 3; k++) c.put(rx + k - 1, beamY + len + (k === 1 ? 1 : 0), wood, .5, q.id); } // frayed end
      return; }
    if (v === 'tank') { const items = []; for (let i = 0; i < n; i++) items.push({ x: q.x + (i - (n - 1) / 2) * q.w * 1.35, z: q.z + (i % 2) * q.w * .5 }); items.sort((a, b) => b.z - a.z);
      for (const it of items) { const id = c.owner(it.z, depthOutline(it.z), depthTech(it.z)), hh = sc * 2.2, rr = q.w * .5, rp = p.material && p.material !== 'wood' ? p.material : 'metal';
        cylinder(env, { x: it.x, z: it.z, y0: q.y, y1: q.y + hh, r: rr, ramp: rp, id, tex: 'metal_plate', bands: [hh * .2, hh * .55, hh * .85] }); dome(env, { x: it.x, z: it.z, y0: q.y + hh, r: rr, h: rr * .4, ramp: rp, id }); } return; }
    if (v === 'funnel') { for (let i = 0; i < n; i++) { const fx = q.x + (i - (n - 1) / 2) * q.w * 1.7, hang = clamp(p.y ?? (R0 ? R0.h * .6 : 3), .5, 60), [cx, cy] = cam.project(fx, hang, q.z), [, ty] = cam.project(fx, hang + sc * 1.1, q.z), [, sy] = cam.project(fx, hang - sc * .45, q.z), rw = q.w * .55 * s, side = Math.sign(env.lightX - cx) || 1;
        if (R0) { const [, ceil] = cam.project(fx, R0.h, q.z); c.line(cx - rw * .7, ceil, cx - rw * .85, ty, 1, metalRamp, q.id, .25); c.line(cx + rw * .7, ceil, cx + rw * .85, ty, 1, metalRamp, q.id, .25); }
        c.poly([[cx - rw, ty], [cx + rw, ty], [cx + rw * .13, cy], [cx + rw * .11, sy], [cx - rw * .11, sy], [cx - rw * .13, cy]], metalRamp, q.id, (x, y) => { const half = y < cy ? lerp(rw, rw * .13, (y - ty) / Math.max(1, cy - ty)) : rw * .12, u = (x + .5 - cx) / Math.max(.5, half);
          return clamp(.28 + u * side * .3 + (Math.floor((y - ty) / Math.max(2, (cy - ty) / 4)) % 2 ? .05 : -.04) + (hash2(x >> 1, y >> 1, i + q.seed) > .9 ? -.14 : 0)); });
        c.ellipse(cx, ty, rw, Math.max(1, rw * .2), metalRamp, q.id, (u, vv) => vv < 0 ? .55 : .1);
        const did = c.owner(q.z - .01, 0, TECH.dither); for (let k = 0; k < 4; k++) c.put(cx + (hash2(k, i, 3) - .5) * 2, sy + 3 + k * Math.max(3, (sy - ty) * .45), c.r('water'), .9, did); } return; }
    if (v === 'landing_pad') { const id = c.owner(q.z + q.w * 2, 0, TECH.tile), Wd = q.w * 2.4;
      face(c, cam, [q.x - Wd / 2, .02, q.z - Wd / 2], [Wd, 0, 0], [0, 0, Wd], metalRamp, id, (u, vv) => { const du = Math.abs(u - .5), dv = Math.abs(vv - .5), dd = du + dv; if (dd > .5) return null;
        if (dd > .45) return [c.r('accent'), .62]; if (Math.abs(dd - .3) < .02) return [c.r('glow'), .78]; return clamp(.4 + ((Math.floor(u * 10) + Math.floor(vv * 10)) % 2) * .05); });
      for (const [a, b] of [[0, .5], [1, .5], [.5, 0], [.5, 1]]) { const [lx, ly] = cam.project(q.x - Wd / 2 + a * Wd, .05, q.z - Wd / 2 + b * Wd); c.put(lx, ly, c.r('glow'), 1, q.id); }
      return; }
    if (v === 'chandelier' || v === 'hanging_lamp') { const hang = clamp(p.y ?? (env.room ? env.room.h * .7 : 3), .5, 40), [tx, ty] = cam.project(q.x, env.room ? env.room.h : hang + 2, q.z), [cx, cy] = cam.project(q.x, hang, q.z), m = c.r('metal');
      c.line(tx, ty, cx, cy, 1, m, q.id, .2); const R = (v === 'chandelier' ? q.w * .5 : Math.max(.32, q.w * .26)) * s;
      if (v === 'chandelier') { // two iron hoops on a central stem, curled arms and candles on both tiers
        const stem = Math.max(2, R * .5); c.line(cx, cy - stem, cx, cy + stem * .5, Math.max(1, R * .06), m, q.id, .3);
        for (const [rr, yy, k0] of [[R, cy, 0], [R * .55, cy - stem * .7, 7]]) { c.ellipse(cx, yy, rr, Math.max(1, rr * .2), m, q.id, (u, vv) => Math.hypot(u, vv) < .72 ? null : .3 + u * .15);
          const nArm = rr > 6 ? 6 : 4; for (let k = 0; k < nArm; k++) { const a = (k / nArm) * Math.PI * 2, fx = cx + Math.cos(a) * rr, fy = yy + Math.sin(a) * rr * .2; c.line(cx, yy + stem * .3, fx, fy, 1, m, q.id, .28);
            c.line(fx, fy, fx, fy - Math.max(1, .08 * s), 1, c.r('cloud'), q.id, .8); flame(env, fx, fy - Math.max(1, .1 * s), Math.max(2, .1 * s), q.id, k + k0); } } }
      else { const g = c.r('glow'), lw = R * .55, lh = R * 1.2, top0 = cy;   // a framed lantern: cap, glowing panes split by bars, base
        glowHalo(env, cx, cy + lh * .5, Math.max(14, 3.2 * s), q.z + .5, .55);
        c.poly([[cx - lw * 1.2, top0 + lh * .18], [cx, top0 - lh * .12], [cx + lw * 1.2, top0 + lh * .18]], m, q.id, (x) => .25 + (x > cx ? .12 : 0));
        c.rect(cx - lw, top0 + lh * .18, cx + lw, top0 + lh, g, q.id, (x, y) => { const u = (x + .5 - cx) / lw; if (Math.abs(u) > .86 || Math.abs(u) < .1 && lw > 3) return [m, .2]; return [g, clamp(1 - Math.abs(u) * .35 - ((y - top0) / lh) * .15)]; });
        c.rect(cx - lw * 1.1, top0 + lh, cx + lw * 1.1, top0 + lh + Math.max(1, lh * .12), m, q.id, .3); flame(env, cx, top0 + lh * .8, Math.max(2, lh * .45), q.id, 3); }
      if (v === 'chandelier') glowHalo(env, cx, cy, Math.max(8, q.w * 1.1 * s), q.z, .3); floorPool(env, q.x, q.z, Math.max(2.2, q.w * 1.8), .45); return; }
    if (v === 'rug') { const id = c.owner(q.z + q.w, 0, TECH.tile); face(c, cam, [q.x - q.w / 2, .01, q.z - q.w * .35], [q.w, 0, 0], [0, 0, q.w * .7], c.r('cloth'), id, (u, vv) => { const e = Math.min(u, vv, 1 - u, 1 - vv); return clamp(e < .06 ? .62 : e < .1 ? .2 : .38 + (Math.floor(Math.hypot(u - .5, vv - .5) * 10) % 2 ? .1 : 0)); }); return; }
    if (v === 'stool') { for (let i = 0; i < n; i++) { const x = q.x + (r() - .5) * q.w * 2, z = q.z + (r() - .5) * q.w, id = c.owner(z, depthOutline(z), depthTech(z)); cylinder(env, { x, z, y0: q.y + sc * .42, y1: q.y + sc * .5, r: .2, ramp: 'wood', id }); for (const sg of [-1, 1]) cylinder(env, { x: x + sg * .12, z, y0: q.y, y1: q.y + sc * .42, r: .03, ramp: 'wood', id }); } return; }
    if (v === 'book_stack') { for (let i = 0; i < n; i++) { const x = q.x + (r() - .5) * q.w * 2, z = q.z + (r() - .5) * q.w, id = c.owner(z, depthOutline(z), depthTech(z)); let y = q.y; const k = 3 + (r() * 5 | 0);
        for (let j = 0; j < k; j++) { const t = .05 + r() * .05, w = .3 + r() * .12; box(env, { x: x + (r() - .5) * .06, z, w, d: .22, y0: y, y1: y + t, tex: 'plaster', ramp: ['accent', 'cloth', 'foliage', 'wood'][r() * 4 | 0], id, yaw: (r() - .5) * .5 }); y += t; } } return; }
    if (v === 'lectern') { B({ x: q.x, z: q.z, w: .12, d: .12, y0: 0, y1: sc * 1, tex: 'wood', ramp: 'wood' }); B({ x: q.x, z: q.z, w: .6, d: .4, y0: 0, y1: .08, tex: 'wood', ramp: 'wood' });
      face(c, cam, [q.x - .32, q.y + sc, q.z - .2], [.64, 0, 0], [0, .18, .4], c.r('wood'), q.id, (u, vv) => .4 + vv * .2); face(c, cam, [q.x - .28, q.y + sc + .02, q.z - .17], [.56, 0, 0], [0, .15, .34], c.r('cloud'), q.id, (u, vv) => Math.abs(u - .5) < .03 ? .45 : (vv * 12 | 0) % 2 && Math.abs(u - .5) > .08 ? .62 : .85); return; }
    if (v === 'fireplace') { const fw = q.w * 1.4, fh = sc * 1.3; B({ x: q.x, z: q.z, w: fw, d: .6, y0: 0, y1: fh, tex: 'ashlar', ramp: 'stone', lo: .1, hi: .7 }); B({ x: q.x, z: q.z - .05, w: fw * 1.15, d: .75, y0: fh, y1: fh + .12, tex: 'wood', ramp: 'wood' });
      const [cx, cy] = cam.project(q.x, q.y, q.z - .31), hw = fw * .33 * s, hh = fh * .62 * s; c.rect(cx - hw, cy - hh, cx + hw, cy, c.r('stone'), q.id, (x, y) => { const t = (cy - y) / hh, a = Math.abs(x + .5 - cx) / hw; return t > 1 - (a * a) * .4 ? null : .02 + (1 - t) * .05; });
      flame(env, cx - hw * .3, cy - 1, hh * .55, q.id, 1); flame(env, cx + hw * .25, cy - 1, hh * .45, q.id, 2); flame(env, cx, cy - 1, hh * .7, q.id, 3); c.rect(cx - hw * .7, cy - 2, cx + hw * .7, cy, c.r('wood'), q.id, (x) => x % 3 ? .2 : .35);
      glowHalo(env, cx, cy - hh * .4, Math.max(14, fw * 1.4 * s), q.z, .5); floorPool(env, q.x, q.z - 1.5, fw * 1.4, .45); return; }
    if (v === 'barrels' || v === 'crates') { const items = []; for (let i = 0; i < n; i++) items.push({ x: q.x + (r() - .5) * q.w * 2, z: q.z + (r() - .5) * q.w, stack: i > 2 && r() > .6 }); items.sort((a, b) => b.z - a.z);
      for (const it of items) { const id = c.owner(it.z, depthOutline(it.z), depthTech(it.z)), y0 = it.stack ? sc : 0;
        if (v === 'barrels') cylinder(env, { x: it.x, z: it.z, y0, y1: y0 + sc, r: sc * .33, ramp: 'wood', id, tex: 'wood', bands: [sc * .15 + y0 * 0, sc * .5, sc * .85].map(b => b), seed: it.x | 0 });
        else box(env, { x: it.x, z: it.z, w: sc * .8, d: sc * .8, y0, y1: y0 + sc * .8, tex: 'wood', ramp: 'wood', id, yaw: q.yaw + (r() - .5) * .4, seed: it.z | 0 }); } return; }
    if (v === 'table' || v === 'workbench' || v === 'bar_counter') { const h = sc * (v === 'bar_counter' ? 1.1 : .78); if (v === 'bar_counter') B({ x: q.x, z: q.z, w: q.w * 2, d: .6, y0: 0, y1: h, tex: 'wood', ramp: mat });
      else { for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const [x, z] = cam.rotate(q.x + a * q.w * .42, q.z + b * q.w * .25, q.x, q.z, q.yaw); B({ x, z, w: .08 * sc, d: .08 * sc, y0: 0, y1: h, tex: 'wood', ramp: mat }); } B({ x: q.x, z: q.z, w: q.w, d: q.w * .6, y0: h - .07, y1: h, tex: 'wood', ramp: mat, topTex: true }); }
      for (let i = 0; i < 4; i++) { const [gx, gy] = cam.project(q.x + (r() - .5) * q.w * .7, h, q.z - .1 + (r() - .3) * .3); const kind = r(); if (kind < .4) { c.rect(gx - .05 * s, gy - .25 * s, gx + .05 * s + .5, gy, c.r(['glow', 'accent', 'foliage'][i % 3]), q.id, (x) => .5 + (x > gx ? .3 : 0)); } else if (kind < .7) c.rect(gx - .15 * s, gy - .05 * s - 1, gx + .15 * s, gy, c.r('cloth'), q.id, .7); else c.ellipse(gx, gy - .06 * s, .12 * s, .06 * s + .5, c.r('metal'), q.id, .6); } return; }
    if (v === 'throne') { B({ x: q.x, z: q.z, w: q.w, d: q.w * .8, y0: 0, y1: sc * .45, tex: 'marble', ramp: mat === 'wood' ? 'accent' : mat }); const [x, z] = cam.rotate(q.x, q.z + q.w * .35, q.x, q.z, q.yaw); B({ x, z, w: q.w, d: q.w * .15, y0: sc * .45, y1: sc * 1.6, tex: 'marble', ramp: mat === 'wood' ? 'accent' : mat });
      for (const sg of [-1, 1]) { const [ax, az] = cam.rotate(q.x + sg * q.w * .45, q.z, q.x, q.z, q.yaw); B({ x: ax, z: az, w: q.w * .12, d: q.w * .8, y0: sc * .45, y1: sc * .8, tex: 'marble', ramp: 'metal' }); }
      const [tx, ty] = cam.project(x, q.y + sc * 1.6, z); c.poly([[tx - q.w * .45 * s, ty], [tx, ty - sc * .35 * s], [tx + q.w * .45 * s, ty]], c.r('metal'), q.id, .7); return; }
    if (v === 'bookshelf') { B({ x: q.x, z: q.z, w: q.w, d: .45, y0: 0, y1: sc * 2.2, tex: 'wood', ramp: 'wood' }); const [cx, by] = cam.project(q.x, 0, q.z - .23), hw = q.w / 2 * cam.scale(q.z - .23), hh = sc * 2.2 * cam.scale(q.z - .23);
      c.rect(cx - hw + 1, by - hh + 1, cx + hw - 1, by - 1, c.r('accent'), q.id, (x, y) => { const sh = ((by - y) / hh * 5) % 1, k = Math.floor((x - cx + hw) / Math.max(1, hw * .08)); if (sh < .12) return [c.r('wood'), .5]; return sh < .2 + hash2(k, Math.floor((by - y) / hh * 5), 3) * .25 ? [c.r('wood'), .08] : [c.r(['accent', 'cloth', 'foliage', 'wood'][k % 4]), .35 + hash2(k, 2, 1) * .3]; }); return; }
    if (v === 'altar' || v === 'sarcophagus' || v === 'chest') { const h = v === 'chest' ? sc * .5 : sc * .9, len = v === 'sarcophagus' ? q.w * 1.3 : q.w; B({ x: q.x, z: q.z, w: len, d: v === 'sarcophagus' ? q.w * .55 : q.w * .6, y0: 0, y1: h, tex: v === 'chest' ? 'wood' : 'marble', ramp: v === 'chest' ? 'wood' : mat === 'wood' ? 'stone' : mat, topTex: true });
      if (v === 'sarcophagus') { const [cx, cy] = cam.project(q.x, h, q.z), lw = len * .4 * s; c.ellipse(cx, cy - .1 * s, lw, Math.max(1.5, .14 * s), c.r('stone'), q.id, (u) => .55 + u * .2); c.ellipse(cx - lw * .85, cy - .15 * s, Math.max(1.5, .14 * s), Math.max(1.5, .14 * s), c.r('stone'), q.id, .7); }
      if (v === 'altar') { const [cx, cy] = cam.project(q.x, h, q.z); flame(env, cx - q.w * .3 * s, cy - .25 * s, Math.max(2, .25 * s), q.id, 1); flame(env, cx + q.w * .3 * s, cy - .25 * s, Math.max(2, .25 * s), q.id, 2); glowHalo(env, cx, cy - .3 * s, Math.max(8, q.w * s), q.z, .45); }
      if (v === 'chest') { const [cx, cy] = cam.project(q.x, h * .7, q.z - q.w * .3); c.rect(cx - 1, cy - 1, cx + 1, cy + 1, c.r('glow'), q.id, .95); } return; }
    if (v === 'bed') { B({ x: q.x, z: q.z, w: q.w * 1.3, d: q.w * .9, y0: 0, y1: sc * .5, tex: 'wood', ramp: 'cloth', topTex: true }); const [x, z] = cam.rotate(q.x - q.w * .6, q.z, q.x, q.z, q.yaw); B({ x, z, w: .12, d: q.w * .9, y0: 0, y1: sc * 1.1, tex: 'wood', ramp: 'wood' }); return; }
    if (v === 'bench') { B({ x: q.x, z: q.z, w: q.w * 1.6, d: .4, y0: sc * .4, y1: sc * .48, tex: 'wood', ramp: mat }); for (const sg of [-1, 1]) { const [x, z] = cam.rotate(q.x + sg * q.w * .7, q.z, q.x, q.z, q.yaw); B({ x, z, w: .1, d: .4, y0: 0, y1: sc * .4, tex: 'wood', ramp: mat }); } return; }
    if (v === 'console') { // a bridge station: dark cabinet, sloped key panel, upright screens and a crew chair
      const h = sc * .72, d = .8, w2 = q.w * 1.5, x0 = q.x - w2 / 2, top = q.y + h, glow = c.r('glow'), acc = c.r('accent'), metal = c.r('metal');
      B({ x: q.x, z: q.z, w: w2, d, y0: 0, y1: h, tex: 'metal_plate', ramp: 'metal', lo: .06, hi: .5, noTop: true });
      face(c, cam, [x0, top, q.z - d / 2], [w2, 0, 0], [0, sc * .2, d * .85], metal, q.id, (u, vv) => { const gu = u * w2 / .11, gv = vv * 5, ku = Math.floor(gu), kv = Math.floor(gv);
        if (gu % 1 < .5 && gv % 1 < .45 && hash2(ku, kv, q.seed) > .4) { const hk = hash2(ku, kv, q.seed + 3); return [hk < .3 ? acc : hk < .6 ? glow : metal, hk < .6 ? .78 + hk * .3 : .55]; }
        return clamp(.22 + vv * .12 + (u < .01 || u > .99 ? .15 : 0)); });
      const ns = Math.max(1, Math.min(3, Math.round(w2 / .9))), sw = w2 / ns * .86;
      for (let k = 0; k < ns; k++) { const sx0 = x0 + (k + .07) * w2 / ns, kind = hash2(k, 2, q.seed) * 3 | 0;
        face(c, cam, [sx0, top + sc * .2, q.z + d * .38], [sw, 0, 0], [0, sc * .48, 0], glow, q.id, (u, vv) => { if (u < .06 || u > .94 || vv < .08 || vv > .92) return [metal, .12];
          const sl = (vv * 40 | 0) % 2 ? -.06 : 0;
          if (kind === 0) { const dd = Math.hypot(u - .5, (vv - .5) * .7); return clamp((Math.abs(dd - .3) < .02 || Math.abs(dd - .16) < .02 || Math.abs(u - .5) < .012 ? .85 : .32) + sl); }
          if (kind === 1) { const bar = Math.floor(u * 8); return clamp((vv < .15 + hash2(bar, 1, q.seed) * .7 && (u * 8) % 1 < .7 ? .8 : .3) + sl); }
          return clamp((Math.abs(vv - .5 - Math.sin(u * 14 + k) * .22) < .05 ? .9 : .3) + sl); });
        const [gx, gy] = cam.project(sx0 + sw / 2, top + sc * .45, q.z + d * .38); glowHalo(env, gx, gy, Math.max(6, sw * s * .9), q.z, .3); }
      const cz = q.z - d * 1.15, chair = c.owner(cz, depthOutline(cz), depthTech(cz));
      box(env, { x: q.x, z: cz, w: .55, d: .5, y0: q.y + sc * .42, y1: q.y + sc * .52, tex: 'metal_plate', ramp: 'cloth', id: chair, lo: .05, hi: .55 });
      box(env, { x: q.x, z: cz - .25, w: .55, d: .1, y0: q.y + sc * .52, y1: q.y + sc * 1.05, tex: 'metal_plate', ramp: 'cloth', id: chair, lo: .04, hi: .5 });
      box(env, { x: q.x, z: cz, w: .1, d: .1, y0: q.y, y1: q.y + sc * .42, tex: 'metal_plate', ramp: 'metal', id: chair, lo: .05, hi: .4 }); return; }
    if (v === 'machinery') { B({ x: q.x, z: q.z, w: q.w * 1.6, d: q.w, y0: 0, y1: sc * 1.4, tex: 'metal_plate', ramp: 'metal' }); cylinder(env, { x: q.x + q.w * .5, z: q.z - q.w * .6, y0: 0, y1: sc * 2.2, r: q.w * .25, ramp: 'metal', id: q.id, bands: [sc * .5, sc * 1.2, sc * 1.9] });
      const [gx, gy] = cam.project(q.x - q.w * .3, sc * 1, q.z - q.w * .52), gr = q.w * .4 * s; c.ellipse(gx, gy, gr, gr, c.r('accent'), q.id, (u, vv) => { const a = Math.atan2(vv, u), d = Math.hypot(u, vv); return d > .82 && Math.floor((a / Math.PI + 1) * 6) % 2 ? null : d < .25 ? .2 : clamp(.4 + u * .25 - vv * .2); }); return; }
    if (v === 'telescope') { const [bx, by] = cam.project(q.x, 0, q.z); for (const sg of [-1, 0, 1]) c.line(bx, by - sc * .9 * s, bx + sg * sc * .35 * s, by, Math.max(1, .05 * s), c.r('wood'), q.id, .35); c.line(bx - sc * .3 * s, by - sc * .7 * s, bx + sc * .7 * s, by - sc * 1.4 * s, (t) => Math.max(1.5, (.12 + t * .08) * s), c.r('metal'), q.id, (t, e) => .45 + e * .3); return; }
    if (v === 'cauldron') { const [cx, cy] = cam.project(q.x, sc * .5, q.z), R = q.w * .45 * s; c.ellipse(cx, cy, R, R * .85, c.r('metal'), q.id, (u, vv) => clamp(.25 + u * Math.sign(env.lightX - cx) * .25 - vv * .1)); c.ellipse(cx, cy - R * .7, R * .85, R * .2, c.r('foliage'), q.id, (u) => .7 + u * .2); glowHalo(env, cx, cy - R, R * 2, q.z, .5); return; }
    if (v === 'globe') { const [cx, cy] = cam.project(q.x, sc * .9, q.z), R = q.w * .3 * s; c.line(cx, cy + R, cx, cy + R + sc * .6 * s, Math.max(1, .06 * s), c.r('wood'), q.id, .35); c.ellipse(cx, cy, R, R, c.r('water'), q.id, (u, vv, x, y) => fbm(x * .3, y * .3, 4, 2) > .55 ? [c.r('foliage'), .5 + u * .2] : clamp(.45 + u * .3 - vv * .2)); }
  } });
// ---------- frame parts: foreground silhouettes drawn over everything else ----------
// Wall dressing: torches with glow and light pools, banners and tapestries hung flat on the side walls,
// cobwebs in the upper corners, hanging chains and floor debris along the wall foot. Items follow the room's bays.
const DRESSING = ['mixed', 'torches', 'banners', 'tapestries', 'cobwebs', 'chains', 'debris', 'tech'];
def('wall_dressing', { variants: DRESSING, material: 'cloth', role: 'detail',
  draw(env, p) { const { c, cam } = env; if (cam.iso || !env.room) return; const R = roomOf(env), v = p.variant || 'mixed', r = rng((p.seed || 5) * 7 + 3), bay = clamp(p.width ?? Math.max(3, R.d / 6), 1.5, 30), z0 = clamp(p.near ?? 2.5, 1, R.d), cave = env.plan.parts.some(q => q.kind === 'side_walls' && TUNNELS[q.variant]);
    const W2 = R.w / 2 - .05, top = R.vault ? R.h - R.w / 2 : R.h, cloth = c.r(p.material === 'cloth' ? 'cloth' : p.material), acc = c.r('accent'), metal = c.r('metal'), wood = c.r('wood'), stone = c.r('stone');
    const P = (xr, y, zr) => { const [wx, wz] = fromRoom(env, xr, zr); return cam.project(wx, y, wz); }, W3 = (xr, zr) => fromRoom(env, xr, zr);
    const plan = v === 'mixed' ? (cave ? ['debris', 'torches', 'cobwebs'] : ['torches', 'banners', 'torches', 'tapestries', 'torches', 'cobwebs']) : v === 'tech' ? ['tech'] : [v];
    const items = []; let k = 0;
    for (let z = z0; z < R.d - 1; z += bay, k++) for (const sd of [-1, 1]) items.push({ z: z + (sd > 0 ? bay * .5 : 0), sd, kind: plan[(k + (sd > 0 ? 3 : 0)) % plan.length] });
    if (v === 'mixed' || v === 'debris') for (let i = 0; i < (v === 'debris' ? 8 : 4); i++) items.push({ z: z0 + r() * (R.d * .7), sd: r() < .5 ? -1 : 1, kind: 'debris' });
    if (v === 'mixed' && !cave) for (const sd of [-1, 1]) items.push({ z: R.d - .5, sd, kind: 'cobwebs' });
    items.sort((a, b) => b.z - a.z);
    for (const it of items) { const { z, sd } = it, xw = R.cx + sd * W2, s = cam.scale(z), id = c.owner(z - .02, z < 14 ? 1 : 0, depthTech(z)), hz = val => env.haze(clamp(val), z);
      const wallFace = (zA, zB, y0, y1, ramp, shade) => { const [ax, az] = W3(xw - sd * .02, zA), [bx, bz] = W3(xw - sd * .02, zB); face(c, cam, [ax, y0, az], [bx - ax, 0, bz - az], [0, y1 - y0, 0], ramp, id, shade); };
      if (it.kind === 'torches') { const y = Math.min(top * .55, 2.3), [sx, sy] = P(xw - sd * .25, y, z), [bx, by] = P(xw, y - .2, z); if (sy < -10 || sy > H + 10) continue;
        c.line(bx, by, sx, sy, Math.max(1, .06 * s), metal, id, .3); c.ellipse(sx, sy, Math.max(1, .08 * s), Math.max(1, .05 * s), metal, id, .25);
        glowHalo(env, sx, sy - .25 * s, clamp(1.1 * s, 7, 30), z + .5, .42); c.poly([[sx - .07 * s, sy - .12 * s], [sx + .07 * s, sy - .12 * s], [sx + .03 * s, sy + .12 * s], [sx - .03 * s, sy + .12 * s]], wood, id, (x) => .25 + (x > sx ? .12 : 0)); flame(env, sx, sy - .1 * s, Math.max(4, .45 * s), id, (z * 7) | 0);
        const [fx, fz] = W3(xw - sd * .9, z); floorPool(env, fx, fz, 1.8, .32); continue; }
      if (it.kind === 'banners' || it.kind === 'tapestries') { const tap = it.kind === 'tapestries', bw = tap ? Math.min(bay * .55, 3.2) : Math.min(bay * .3, 1.2), y1 = top * (tap ? .78 : .86), y0 = y1 - (tap ? top * .45 : top * .55), za = z - bw / 2, zb = z + bw / 2, ramp = tap ? cloth : (k % 2 ? acc : cloth), seed = (z * 13) | 0;
        wallFace(za, zb, y0, y1, ramp, (u, vv) => { const t = 1 - vv; if (!tap) { const tip = t > .82 && Math.abs(u - .5) * 2 > (1 - (t - .82) / .18); if (tip || ((p.state === 'tattered' || p.state === 'ruined') && fbm(u * 6, t * 4, seed, 2) > .62 && t > .5)) return null; }
          const lit = litAt(env, [xw, lerp(y0, y1, vv), z], [-sd, 0, 0], .1, .85), fold = Math.sin(u * Math.PI * (tap ? 6 : 3)) * .06, edge = Math.min(u, 1 - u, vv, 1 - vv);
          if (tap) { if (edge < .06) return [acc, hz(lit + .1)]; if (edge < .1) return [ramp, hz(lit * .5)]; const pat = Math.abs(Math.sin(u * 9) * Math.sin(vv * 7)) > .6 ? .12 : 0, med = Math.hypot(u - .5, (vv - .5) * 1.2) < .18 ? [acc, hz(lit + .15 + fold)] : null; return med || [ramp, hz(lit + pat + fold - .05)]; }
          const emb = Math.hypot(u - .5, (t - .38) * 1.6) < .2; return emb ? [c.r('glow'), hz(lit + .1)] : (Math.abs(u - .5) > .38 ? [c.r('glow'), hz(lit * .8)] : [ramp, hz(lit + fold)]); });
        const [rx0, ry0] = P(xw - sd * .05, y1 + .05, za - .15), [rx1, ry1] = P(xw - sd * .05, y1 + .05, zb + .15); c.line(rx0, ry0, rx1, ry1, Math.max(1, .05 * s), wood, id, .35); continue; }
      if (it.kind === 'cobwebs') { const [cx, cy] = P(xw, top - .02, z), rad = Math.max(4, Math.min(1.6, bay * .4) * s), web = c.r('cloud'), wid = c.owner(z - .05, 0, TECH.dither);
        for (let a = 0; a < 6; a++) { const ang = (a / 5) * Math.PI * .5, dx = -sd * Math.cos(ang) * rad * (env.cam.vx < cx ? 1 : 1), dy = Math.sin(ang) * rad; c.line(cx, cy, cx + dx * (sd < 0 ? -1 : 1) * -1, cy + dy, 1, web, wid, (t) => hash2((t * 99) | 0, a, 3) > .25 ? .6 + t * .1 : null); }
        for (let ring = 1; ring <= 3; ring++) { const rr = rad * ring / 3.2; for (let a = 0; a < 5; a++) { const a0 = a / 5 * Math.PI * .5, a1 = (a + 1) / 5 * Math.PI * .5, sg = sd; c.line(cx + sg * Math.cos(a0) * rr, cy + Math.sin(a0) * rr * .9 + rr * .1 * Math.sin(a0 * 2), cx + sg * Math.cos(a1) * rr, cy + Math.sin(a1) * rr * .9, 1, web, wid, .55); } } continue; }
      if (it.kind === 'chains') { const [ax, ay] = P(xw - sd * 1.2, top, z), len = Math.min(top * .3, 1.6) * s; let py = ay; for (let j = 0; py < ay + len; j++) { c.ellipse(ax + Math.sin(j * .5) * .5, py, Math.max(1, (j % 2 ? .05 : .1) * s), Math.max(1.4, .12 * s), metal, id, (u, vv) => Math.hypot(u, vv) < .45 && s > 25 ? null : hz(.35 + u * .25)); py += Math.max(2.5, .19 * s); }
        if (hash2(z | 0, 2, 3) > .5) c.ellipse(ax, py + .1 * s, Math.max(2, .16 * s), Math.max(1.5, .12 * s), metal, id, (u, vv) => Math.hypot(u, vv) < .55 ? null : hz(.4)); continue; }
      if (it.kind === 'tech') { const y = top * .4, [sx, sy] = P(xw - sd * .02, y, z), wpx = .6 * s; wallFace(z - .5, z + .5, y - .4, y + .4, metal, (u, vv) => Math.min(u, 1 - u, vv, 1 - vv) < .1 ? hz(.25) : (vv > .55 && vv < .8 && u > .2 && u < .8 ? [c.r('glow'), hz(.6 + (hash2(u * 20 | 0, vv * 9 | 0, 1) > .6 ? .3 : 0))] : hz(.45)));
        glowHalo(env, sx, sy, Math.max(4, wpx), z + .4, .3); continue; }
      if (it.kind === 'debris') { const [gx, gz] = W3(xw - sd * (.3 + r() * .9), z), [sx, sy] = cam.project(gx, 0, gz), n = 3 + (r() * 4 | 0);
        for (let j = 0; j < n; j++) { const rr = Math.max(1, (.08 + r() * .22) * s), ox = (r() - .5) * .9 * s, oy = (r() - .3) * .15 * s, pick = r();
          if (pick < .5) boulder(env, sx + ox, sy + oy, rr, stone, id, (z * 31 + j) | 0, false);
          else if (pick < .75) { const w = rr * 1.3, h = rr * .7; c.poly([[sx + ox - w, sy + oy], [sx + ox - w * .8, sy + oy - h], [sx + ox + w, sy + oy - h * .8], [sx + ox + w, sy + oy]], stone, id, (x, y) => hz(y < sy + oy - h * .6 ? .7 : .35)); }
          else if (pick < .88) c.line(sx + ox - rr, sy + oy, sx + ox + rr, sy + oy - rr * .3, Math.max(1, rr * .25), c.r('cloud'), id, (t) => hz(t < .15 || t > .85 ? .9 : .7));
          else { c.ellipse(sx + ox, sy + oy - rr * .5, rr * .7, rr * .6, wood, id, (u, vv) => hz(.3 + u * .2 - vv * .1)); } } }
    } } });
def('cave_frame', { space: 'frame', variants: ['cave', 'ice_cave', 'crystal_cave', 'root_tunnel'], material: 'stone', role: 'framing',
  draw(env, p) { const { c } = env, v = p.variant || 'cave', ramp = c.r(v === 'root_tunnel' ? 'wood' : p.material), id = c.owner(.6, 2, TECH.near), cx = (p.x ?? .5) * W, cy = (p.y ?? .5) * H, rx = clamp(p.width ?? .42, .1, 1) * W, ry = clamp(p.size ?? .42, .1, 1) * H, seed = p.seed || 6;
    c.rect(0, 0, W, H, ramp, id, (x, y) => { const d = Math.hypot((x - cx) / rx, (y - cy) / ry) + (fbm(x * .03, y * .03, seed, 4) - .5) * .7 + (y > cy ? (y - cy) / H * .3 : 0); if (d < 1) return null;
      const inner = d < 1.08, lightSide = (x - cx) * (env.lightX - cx) + (y - cy) * (env.lightY - cy) > 0;
      if (v === 'crystal_cave' && inner && hash2(x >> 2, y >> 2, seed) > .6) return [c.r('glow'), .85];
      if (v === 'ice_cave') return clamp((inner ? .7 : .3) + (fbm(x * .1, y * .1, seed, 3) - .5) * .3);
      if (v === 'root_tunnel' && Math.sin(x * .2 + fbm(x * .05, y * .05, seed, 2) * 8) > .6) return .35;
      return clamp((inner ? (lightSide ? .55 : .28) : .06) + (fbm(x * .12, y * .12, seed + 1, 3) - .5) * .18 + (d < 1.2 && hash2(x, y, 2) > .7 ? .08 : 0)); });
    if (p.state === 'overgrown') for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2, x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry; if (y < cy) c.line(x, y, x + Math.sin(i) * 3, y + 8 + hash2(i, 1, 1) * 18, 1, c.r('foliage'), id, .4); } } });
def('arch_frame', { space: 'frame', variants: ['round', 'pointed', 'square', 'window_frame', 'porthole'], material: 'stone', role: 'framing',
  draw(env, p) { const { c } = env, v = p.variant || 'round', ramp = c.r(p.material), id = c.owner(.6, 2, TECH.near), cx = (p.x ?? .5) * W, hw = clamp(p.width ?? .38, .1, .5) * W, top = clamp(p.y ?? .12, -.2, .6) * H, seed = p.seed || 2;
    c.rect(0, 0, W, H, ramp, id, (x, y) => { const ax = Math.abs(x + .5 - cx); let open;
      if (v === 'porthole') open = Math.hypot(ax, y - H * .5) < hw * .9; else if (v === 'square' || v === 'window_frame') open = ax < hw && y > top;
      else { const spring = top + hw; open = ax < hw && (y > spring || (v === 'pointed' ? Math.hypot(ax + hw * .6, y - spring) < hw * 1.6 : Math.hypot(ax, y - spring) < hw)); }
      if (v === 'window_frame' && open && (ax < 1.5 || Math.abs(y - (top + H) / 2) < 1)) return .3;
      if (open) return null; const edge = !(v === 'porthole' ? Math.hypot(ax, y - H * .5) < hw * .9 + 3 : ax < hw + 3 && y > top - 3);
      return clamp((edge ? .08 : (x < cx) === (env.lightX < cx) ? .55 : .25) + TEXTURES[MAT_TEX[p.material] || 'ashlar'](x / 12, y / 12, seed) * .6); }); } });
def('curtain', { space: 'frame', variants: ['drapes', 'tattered', 'beads', 'tarp'], material: 'cloth', role: 'framing',
  draw(env, p) { const { c } = env, ramp = c.r(p.material), id = c.owner(.7, 2, TECH.near), wfrac = clamp(p.width ?? .18, .04, .45), v = p.variant || 'drapes', seed = p.seed || 3;
    for (const side of [-1, 1]) { const x0 = side < 0 ? 0 : W * (1 - wfrac), x1 = side < 0 ? W * wfrac : W;
      c.rect(x0, 0, x1, H, ramp, id, (x, y) => { const u = side < 0 ? x / (W * wfrac) : (W - x) / (W * wfrac), tie = y / H; const edge = 1 - .45 * Math.sin(Math.PI * clamp((tie - .35) / .5)) ** 2; if (u > edge) return null;
        if (v === 'tattered' && tie > .7 && fbm(x * .2, 1, seed, 2) + (tie - .7) * 2 > 1) return null; if (v === 'beads') return ((x | 0) % 4 === 0 && (y | 0) % 3) ? .7 : null;
        const fold = Math.sin(u * 22 / (1 + tie * .5)), val = .4 + fold * .2 - (1 - u) * .05 + (y < 6 ? .2 : 0); return clamp(val); }); } } });
// ---------- pass 6: more parametric parts on top of the base set ----------
// Gates fixed into walls and towers, fences and walls, more building types, freight rolling stock, sci-fi furniture,
// window banks, braided rivers, orchard rows, a rail that sweeps in from a corner, and ground detail for empty foregrounds.
function extend(kind, variants, draw) { // add variants to an existing kind without touching the ones already there
  const P = PARTS[kind], prev = P.draw; for (const v of variants) if (!P.variants.includes(v)) P.variants.push(v);
  P.draw = function (env, p) { return variants.includes(p.variant) ? draw(env, p, prev) : prev.call(this, env, p); }; }
const ownerAt = (c, z) => c.owner(z, depthOutline(z), depthTech(z));
function footing(env, q, halfW) { // a building's base meets the ground: a dark seam, tufts and pebbles along the foot
  const { c, cam } = env; if (env.room || cam.iso) return; const [cx, by] = cam.project(q.x, q.y, q.z), s = cam.scale(q.z), hw = halfW * s; if (hw < 2 || by >= H) return;
  const id = c.owner(q.z - .05, 0, depthTech(q.z)), fol = c.r('foliage'), st = c.r('stone'), n = clamp(Math.round(hw / 3), 3, 40);
  c.rect(cx - hw - 1, by, cx + hw + 1, by + Math.max(1, s * .08), 0, 0, (x, y) => { const cur = c.read(x, y); return c.owners[cur.id]?.flat ? [cur.ramp, cur.v * .7, cur.id] : null; });
  for (let i = 0; i < n; i++) { const x = cx - hw * 1.1 + (i + hash2(i, 1, q.seed)) / n * hw * 2.2, h = Math.max(1, s * (.12 + hash2(i, 2, q.seed) * .25));
    if (hash2(i, 3, q.seed) > .45) for (let j = 0; j < 3; j++) c.line(x + j - 1, by + .5, x + (j - 1) * 1.6, by - h * (.6 + j % 2 * .4), 1, fol, id, (t) => env.haze(.22 + t * .4, q.z));
    else c.ellipse(x, by, Math.max(.8, h * .5), Math.max(.6, h * .3), st, id, (u, v) => env.haze(v < 0 ? .7 : .35, q.z)); } }
// --- fences and walls: more styles ---
extend('fence', ['wattle', 'split_rail', 'chain_link', 'paling', 'hurdle'], (env, p) => { const q = place(env, p, 8, 1.2, 12), { c, cam } = env, v = p.variant, wood = c.r('wood'), metal = c.r('metal'), along = p.facing === 'along';
  if (v === 'split_rail') { const n = Math.max(2, Math.ceil(q.w / 3)), pts = []; for (let i = 0; i <= n; i++) { const t = i / n, zz = (i % 2 ? .6 : -.6); pts.push(along ? [q.x + zz, q.z + t * q.w] : [q.x - q.w / 2 + t * q.w, q.z + zz]); } if (along) pts.reverse();
    for (let i = 0; i + 1 < pts.length; i++) for (const ry of [.3, .62, .95]) { const A = cam.project(pts[i][0], q.y + q.s * ry, pts[i][1]), B = cam.project(pts[i + 1][0], q.y + q.s * ry, pts[i + 1][1]), zmin = Math.min(pts[i][1], pts[i + 1][1]);
      c.line(A[0], A[1], B[0], B[1], Math.max(1, .1 * cam.scale(zmin)), wood, ownerAt(c, zmin), (t, e) => env.haze(.3 + e * -.12 + (hash2(i, ry * 9 | 0, 3) - .5) * .1, zmin)); } return; }
  const z = q.z, x0 = q.x - q.w / 2, hgt = q.s * (v === 'paling' ? 1.5 : v === 'hurdle' ? .9 : 1);
  face(c, cam, [x0, q.y, z], [q.w, 0, 0], [0, hgt, 0], v === 'chain_link' ? metal : wood, q.id, (u, vv) => { const X = u * q.w, Y = vv * hgt, px = 1 / Math.max(.3, cam.scale(z));
    const post = (X % (v === 'chain_link' ? 2.5 : 1.8)) < Math.max(.1, px * 1.2);
    if (v === 'chain_link') { if (post || Y > hgt - Math.max(.06, px)) return [metal, env.haze(.6, z)]; const d1 = ((X + Y) / .18) % 1, d2 = ((X - Y + 50) / .18) % 1; return (d1 < .18 || d2 < .18) && hash2(X * 9 | 0, Y * 9 | 0, 2) > .25 ? [metal, env.haze(.5, z)] : null; }
    if (v === 'paling') { const k = Math.floor(X / .22), f = (X / .22) % 1, top = hgt * (.92 + hash2(k, 1, q.seed) * .08) - Math.abs(f - .5) * .5; if (Y > top || f > .8) return null; return env.haze(.28 + (f - .4) * .4 * Math.sign(env.lightX - W / 2), z); }
    if (post) return env.haze(.22, z);
    if (v === 'wattle') { const row = Math.floor(Y / .12), wv = Math.sin((X + row * .35) * 9) * .5 + .5; if (Y > hgt * (.92 + fbm(X, 1, q.seed, 2) * .1)) return null; return env.haze(.2 + wv * .35 + (row % 2 ? -.04 : .04), z); }
    const bar = (Y / hgt * 4) % 1; return bar < .35 || Math.abs((X % 1.8) / 1.8 - .5) < .03 ? env.haze(.32 + bar * .3, z) : null; }); });
extend('wall_run', ['drystone', 'brick_wall', 'sandbag', 'rampart', 'bulkhead', 'adobe_wall'], (env, p) => { const q = place(env, p, 40, v6(p) === 'rampart' ? 7 : 1.4, 60), { c, cam } = env, v = p.variant;
  const ramp = c.r(v === 'sandbag' ? 'cloth' : v === 'bulkhead' ? 'metal' : v === 'adobe_wall' ? 'ground' : v === 'brick_wall' ? 'accent' : q.ramp), hgt = q.s * (v === 'rampart' ? 1.15 : 1);
  face(c, cam, [q.x - q.w / 2, q.y, q.z], [q.w, 0, 0], [0, hgt, 0], ramp, q.id, (u, vv) => { const X = u * q.w, Y = vv * hgt, lit = lambert(env, [0, 0, -1], .2, .85);
    if (p.gaps && fbm(X * .09, 3, q.seed + 5, 2) > .62) return null;
    if (v === 'drystone') { const top = hgt * (.88 + fbm(X * .4, 2, q.seed, 2) * .2); if (Y > top) return null; const row = Math.floor(Y / .28), off = hash2(row, 1, q.seed) * .5, cell = Math.floor((X + off) / (.35 + hash2(row, 2, q.seed) * .3)), f = ((X + off) / .45) % 1, g = (Y / .28) % 1;
      return env.haze(lit - .1 + hash2(cell, row, q.seed) * .3 + (g < .14 || f < .08 ? -.22 : 0) + (Y > top - .12 ? .12 : 0), q.z); }
    if (v === 'sandbag') { const row = Math.floor(Y / .3), f = ((X + (row % 2) * .35) / .7) % 1, g = (Y / .3) % 1; if (Y > hgt) return null; return env.haze(.3 + (1 - Math.abs(g - .5) * 2) * .35 - (f < .06 || f > .94 ? .2 : 0) - (g < .12 ? .12 : 0), q.z); }
    if (v === 'brick_wall' || v === 'adobe_wall') { if (Y > hgt - (v === 'adobe_wall' ? .25 * (1 - Math.abs(((X / 2) % 1) - .5) * 2) : 0)) return null; return env.haze(lit + TEXTURES[v === 'adobe_wall' ? 'adobe' : 'brick'](X, Y, q.seed) * .9 + (Y > hgt - .2 ? .1 : 0), q.z); }
    if (v === 'bulkhead') { const panel = (X % 3) / 3; if (Y > hgt) return null; if (panel < .04) return [c.r('accent'), .75]; if (Y < .5 && Math.floor(X / .5) % 2) return [c.r('accent2'), .55]; return env.haze(lit + (Math.abs(Y - hgt * .6) < .05 ? -.15 : 0) + (panel > .5 ? .04 : -.02), q.z); }
    // rampart: a high curtain with a parapet walk, merlons and arrow slits
    if (Y > hgt) return null; if (Y > hgt - .9 && Math.floor(X / 1.1) % 2) return null; if (Math.abs(Y - (hgt - .9)) < .12) return env.haze(lit + .15, q.z);
    if (Math.abs((X % 6) - 3) < .12 && Y > hgt * .45 && Y < hgt * .7) return env.haze(.06, q.z); return env.haze(lit + TEXTURES[q.tex](X, Y, q.seed) * .9 - (Y < .5 ? .08 : 0), q.z); });
  if (v === 'rampart') { const n = clamp(Math.round(q.w / 24), 1, 6); for (let i = 0; i <= n; i++) { const x = q.x - q.w / 2 + q.w * i / n; box(env, { x, z: q.z - .6, w: q.s * .55, d: q.s * .55, y0: q.y, y1: q.y + hgt * 1.35, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + i, crenel: q.s * .1, windows: { every: q.s * .4, rowEvery: 3, w: .12, h: .35, start: hgt * .7, lit: 0 } }); } } });
function v6(p) { return p.variant; }
// --- gates are fixed into something: wing walls, piers or towers ---
function wing(env, q, h, span, variant, material) { if (env.room) return; for (const sg of [-1, 1]) PARTS.wall_run.draw(env, { kind: 'wall_run', variant, wx: q.x + sg * (q.w / 2 + span / 2), distance: q.z + .35, size: h, width: span, seed: q.seed + (sg > 0 ? 5 : 0), material }); }
{ const archDraw = PARTS.arch.draw; PARTS.arch.draw = function (env, p) { // an outdoor gate arch stands in a stretch of curtain wall between two square piers
  if (p.variant === 'gate' && !env.room && p.wings !== false) { const q = place(env, p, 25, 9, 7), t = Math.max(.6, q.w * .16);
    wing(env, q, q.s * .78, Math.max(q.w * 1.6, 6), 'curtain', p.material);
    for (const sg of [-1, 1]) box(env, { x: q.x + sg * (q.w / 2 + t * .6), z: q.z - .15, w: t * 2.2, d: Math.max(.8, q.w * .3), y0: q.y, y1: q.y + q.s * 1.18, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + sg, crenel: Math.max(.3, q.w * .05) }); }
  return archDraw.call(this, env, p); }; }
def('gatehouse', { variants: ['castle_gate', 'iron_gates', 'lychgate', 'ranch_gate', 'blast_gate', 'city_gate'], material: 'stone', role: 'subject',
  draw(env, p) { const q = place(env, p, 25, 8, 5), { c, cam } = env, v = p.variant || 'castle_gate', s = cam.scale(q.z), metal = c.r('metal'), wood = c.r('wood');
    if (v === 'castle_gate' || v === 'city_gate') { const tr = q.w * (v === 'city_gate' ? .45 : .36);
      wing(env, q, q.s * .9, Math.max(q.w * 2.2, 10), v === 'city_gate' ? 'rampart' : 'curtain', p.material);
      box(env, { x: q.x, z: q.z, w: q.w + tr, d: q.w * .8, y0: q.y + q.s * .72, y1: q.y + q.s * 1.2, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed, crenel: Math.max(.3, q.s * .07), windows: { every: q.w / 3, rowEvery: 9, w: .12, h: .4, start: q.s * .15, lit: p.state === 'lit' ? .7 : 0 } });
      PARTS.arch.draw(env, { ...p, kind: 'arch', variant: 'gate', wings: false, size: q.s * .8, width: q.w, wx: q.x, distance: q.z - .2 });
      for (const sg of [-1, 1]) { const x = q.x + sg * (q.w / 2 + tr * .55); if (v === 'city_gate') box(env, { x, z: q.z - .6, w: tr * 1.6, d: tr * 1.6, y0: q.y, y1: q.y + q.s * 1.55, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + sg, crenel: q.s * .08, windows: { every: tr * .8, rowEvery: 3, w: .12, h: .4, start: q.s * .5, lit: 0 } });
        else { cylinder(env, { x, z: q.z - .6, y0: q.y, y1: q.y + q.s * 1.45, r: tr, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + sg }); cylinder(env, { x, z: q.z - .62, y0: q.y + q.s * 1.45, y1: q.y + q.s * 1.6, r: tr * 1.12, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + 2, cut: (xx, u) => cam.project(x, q.y + q.s * 1.6, q.z)[1] + ((Math.floor((u + 1) * 4) % 2) ? Math.max(1, q.s * .1 * s) : 0) }); } }
      return; }
    if (v === 'iron_gates') { const pier = Math.max(.5, q.w * .14), ph = q.s * .85;
      const span = Math.max(q.w * 1.2, 4); wing(env, q, q.s * .32, span, 'drystone', p.material);
      for (const sg of [-1, 1]) PARTS.fence.draw(env, { kind: 'fence', variant: 'iron', wx: q.x + sg * (q.w / 2 + span / 2), distance: q.z + .3, y: q.s * .32, size: q.s * .36, width: span, seed: q.seed });
      for (const sg of [-1, 1]) { const x = q.x + sg * (q.w / 2 + pier / 2); box(env, { x, z: q.z, w: pier, d: pier, y0: q.y, y1: q.y + ph, tex: q.tex, ramp: q.ramp, id: q.id, seed: q.seed + sg }); box(env, { x, z: q.z, w: pier * 1.3, d: pier * 1.3, y0: q.y + ph, y1: q.y + ph + pier * .25, tex: q.tex, ramp: q.ramp, id: q.id });
        const [bx, by] = cam.project(x, q.y + ph + pier * .25, q.z), br = Math.max(1, pier * .4 * s); c.ellipse(bx, by - br, br, br, c.r(q.ramp), q.id, (u, vv) => env.haze(.45 + (u * Math.sign(env.lightX - bx) - vv) * .25, q.z)); }
      const ajar = p.state === 'broken' ? .22 : 0, [lx, ly] = cam.project(q.x - q.w / 2, q.y, q.z), [rx] = cam.project(q.x + q.w / 2, q.y, q.z), top = ly - q.s * .78 * s, arc = q.s * .16 * s;
      c.rect(lx, top - arc - 1, rx, ly, metal, q.id, (x, y) => { const u = (x + .5 - lx) / Math.max(1, rx - lx), leaf = u < .5 ? u * 2 : (u - .5) * 2, crown = top - arc * Math.sin(Math.PI * u), bar = ((x - lx) % Math.max(2, Math.round(.18 * s))) < 1;
        if (u > .5 - ajar && u < .5 + ajar) return null; if (y < crown) return null; const rail = Math.abs(y - (crown + 1)) < 1 || Math.abs(y - (ly - q.s * .1 * s)) < 1 || Math.abs(y - lerp(crown, ly, .45)) < .8;
        const scroll = y < lerp(crown, ly, .3) && Math.abs(Math.hypot((leaf % .25) - .125, (y - crown) / Math.max(2, s) - .12) - .08) < .025;
        if (bar || rail || scroll) return env.haze(.3 + (y < crown + 2 ? .25 : 0), q.z); if (y < crown + 3 && bar) return env.haze(.6, q.z); return null; }); return; }
    if (v === 'lychgate') { const post = Math.max(.25, q.w * .07), ph = q.s * .55;
      wing(env, q, q.s * .3, Math.max(q.w * 1.6, 6), 'drystone', p.material);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(env, { x: q.x + sx * q.w / 2, z: q.z + sz * q.w * .3, w: post, d: post, y0: q.y, y1: q.y + ph, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed });
      box(env, { x: q.x, z: q.z, w: q.w + post * 2, d: q.w * .7, y0: q.y + ph - post, y1: q.y + ph, tex: 'wood', ramp: 'wood', id: q.id }); gable(env, { x: q.x, z: q.z, w: q.w * 1.25, d: q.w * .95, y0: q.y + ph, h: q.s * .45, ramp: 'stone', id: q.id, yaw: q.yaw }); return; }
    if (v === 'ranch_gate') { const post = Math.max(.25, q.w * .06), ph = q.s;
      for (const sg of [-1, 1]) PARTS.fence.draw(env, { kind: 'fence', variant: 'rail', wx: q.x + sg * (q.w / 2 + Math.max(q.w * 2, 10) / 2), distance: q.z + .2, size: q.s * .22, width: Math.max(q.w * 2, 10), seed: q.seed });
      for (const sg of [-1, 1]) box(env, { x: q.x + sg * q.w / 2, z: q.z, w: post, d: post, y0: q.y, y1: q.y + ph, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed + sg });
      box(env, { x: q.x, z: q.z, w: q.w + post * 3, d: post, y0: q.y + ph - post * 1.2, y1: q.y + ph, tex: 'wood', ramp: 'wood', id: q.id });
      const [a, b] = [cam.project(q.x - q.w * .3, q.y + ph - post * 1.3, q.z - .05), cam.project(q.x + q.w * .3, q.y + ph - post * 1.3 - q.s * .14, q.z - .05)];
      c.rect(a[0], b[1], b[0], a[1], wood, q.id, (x, y) => env.haze(.42 + ((y | 0) % 3 ? 0 : -.1) + (Math.abs(y - (a[1] + b[1]) / 2) < 1 && Math.abs(x - (a[0] + b[0]) / 2) < (b[0] - a[0]) * .3 ? -.3 : 0), q.z));
      const rl = cam.project(q.x - q.w * .4, q.y + q.s * .5, q.z), rr = cam.project(q.x + q.w * .4, q.y + q.s * .5, q.z); for (const yy of [0, .25 * s]) c.line(rl[0], rl[1] + yy, rr[0], rr[1] + yy, Math.max(1, .1 * s), wood, q.id, .3); return; }
    // blast_gate: a sci-fi barrier: heavy frame, chevron edge, two leaves parted on a lit gap, bulkhead wings
    wing(env, q, q.s * .8, Math.max(q.w * 1.6, 8), 'bulkhead', 'metal');
    box(env, { x: q.x, z: q.z, w: q.w * 1.3, d: q.w * .3, y0: q.y + q.s * .95, y1: q.y + q.s * 1.15, tex: 'metal_plate', ramp: 'metal', id: q.id });
    for (const sg of [-1, 1]) box(env, { x: q.x + sg * q.w * .58, z: q.z, w: q.w * .16, d: q.w * .3, y0: q.y, y1: q.y + q.s * 1.15, tex: 'metal_plate', ramp: 'metal', id: q.id });
    const [lx, ly] = cam.project(q.x - q.w / 2, q.y, q.z), [rx, ty] = cam.project(q.x + q.w / 2, q.y + q.s * .95, q.z), gap = p.state === 'broken' || p.state === 'lit' ? .12 : .02;
    c.rect(lx, ty, rx, ly, metal, q.id, (x, y) => { const u = (x + .5 - lx) / Math.max(1, rx - lx); if (Math.abs(u - .5) < gap) return [c.r('glow'), .85]; const yy = (y - ty) / Math.max(1, ly - ty), chev = ((yy * 8 + Math.abs(u - .5) * 6) % 1) < .45;
      if (yy > .82) return chev ? [c.r('accent2'), .7] : .2; if (Math.abs(u - .5) < gap + .03) return [c.r('accent'), .8]; return env.haze(.32 + (u < .5 ? .08 : -.04) + (Math.abs(yy - .4) < .02 ? -.15 : 0), q.z); }); } });
// --- more building types ---
extend('house', ['manor', 'false_front', 'depot', 'barn', 'farmhouse', 'chapel', 'windmill', 'stilt_house', 'warehouse', 'inn'], (env, p) => {
  const q = place(env, p, 30, 6, 8), { c, cam } = env, v = p.variant, lit = (k = .5) => ({ every: 1.6, rowEvery: 2.8, w: .4, h: .45, start: .9, lit: p.state === 'dark' ? 0 : k, top: .5 });
  const B = (o) => box(env, { tex: 'wood', ramp: q.ramp, id: q.id, seed: q.seed, yaw: q.yaw, ...o }), G = (o) => gable(env, { id: q.id, yaw: q.yaw, ramp: 'wood', ...o });
  const at = (dx, dz) => cam.rotate(q.x + dx, q.z + dz, q.x, q.z, q.yaw); let half = q.w / 2;
  if (v === 'manor') { // a central block with two lower wings, many lit windows, chimneys and front steps
    const wh = q.s * .62, ww = q.w * .55; for (const sg of [-1, 1]) { const [x, z] = at(sg * (q.w / 2 + ww / 2), .3); B({ x, z, w: ww, d: q.w * .55, y0: q.y, y1: q.y + wh * .75, tex: 'ashlar', ramp: 'stone', windows: lit(.55) }); G({ x, z, w: ww, d: q.w * .55, y0: q.y + wh * .75, h: q.s * .22, ramp: 'metal' }); }
    B({ x: q.x, z: q.z, w: q.w, d: q.w * .7, y0: q.y, y1: q.y + wh, tex: 'ashlar', ramp: 'stone', windows: lit(.6), door: { w: 1.2, h: 2.2 } }); G({ x: q.x, z: q.z, w: q.w, d: q.w * .7, y0: q.y + wh, h: q.s * .35, ramp: 'metal' });
    for (const sg of [-1, 1]) { const [x, z] = at(sg * q.w * .32, 0); B({ x, z, w: .7, d: .7, y0: q.y + wh, y1: q.y + q.s * 1.05, tex: 'brick', ramp: 'stone' }); }
    B({ x: q.x, z: q.z - q.w * .35 - .6, w: 3, d: 1.2, y0: q.y, y1: q.y + .45, tex: 'ashlar', ramp: 'stone' }); half = q.w / 2 + ww; }
  else if (v === 'false_front' || v === 'inn') { // a tall square front hiding a gabled body, a porch roof on posts and a boardwalk
    const bodyH = q.s * .6, d = q.w * 1.3; B({ x: q.x, z: q.z + d * .5, w: q.w, d, y0: q.y, y1: q.y + bodyH, tex: 'wood' }); G({ x: q.x, z: q.z + d * .5, w: q.w, d, y0: q.y + bodyH, h: q.s * .22 });
    B({ x: q.x, z: q.z - .05, w: q.w * 1.04, d: .25, y0: q.y, y1: q.y + q.s, tex: 'wood', ramp: 'wood', windows: { ...lit(.45), start: bodyH * .55, rowEvery: v === 'inn' ? 2.4 : 9 }, door: { w: 1.1, h: 2.1 } });
    B({ x: q.x, z: q.z - .1, w: q.w * 1.06, d: .3, y0: q.y + q.s * .88, y1: q.y + q.s * .98, tex: 'plaster', ramp: 'cloth' });
    B({ x: q.x, z: q.z - 1.1, w: q.w, d: 2, y0: q.y + bodyH * .55, y1: q.y + bodyH * .55 + .15, tex: 'wood', ramp: 'wood', noTop: false });
    for (const sg of [-1, 1]) B({ x: q.x + sg * q.w * .46, z: q.z - 2, w: .18, d: .18, y0: q.y, y1: q.y + bodyH * .55, ramp: 'wood' });
    B({ x: q.x, z: q.z - 1.1, w: q.w * 1.1, d: 2.2, y0: q.y, y1: q.y + .3, tex: 'wood', ramp: 'wood', topTex: true });
    if (v === 'inn') B({ x: q.x, z: q.z - .9, w: q.w * .9, d: 1.4, y0: q.y + bodyH * .95, y1: q.y + bodyH * .95 + .12, ramp: 'wood' }); }
  else if (v === 'depot') { // a long low station: deep eaves on posts, a platform, a bay window and a name board
    const L = q.w * 2.2, wh = q.s * .5; B({ x: q.x, z: q.z, w: L, d: q.w * .7, y0: q.y + .5, y1: q.y + .5 + wh, tex: 'timber', ramp: 'cloud', windows: lit(.4), door: { w: 1.2, h: 2.1 } });
    G({ x: q.x, z: q.z, w: L * 1.08, d: q.w * 1.3, y0: q.y + .5 + wh, h: q.s * .28, ramp: 'accent' });
    for (let i = 0; i < 5; i++) B({ x: q.x - L * .5 + L * i / 4, z: q.z - q.w * .62, w: .16, d: .16, y0: q.y + .5, y1: q.y + .5 + wh, ramp: 'wood' });
    B({ x: q.x, z: q.z - q.w * .45, w: L * 1.15, d: q.w * .55, y0: q.y, y1: q.y + .5, tex: 'wood', ramp: 'wood', topTex: true });
    const [x, z] = at(L * .15, -q.w * .36); B({ x, z, w: q.w * .4, d: q.w * .2, y0: q.y + .5, y1: q.y + .5 + wh * .8, tex: 'wood', ramp: 'cloud', windows: lit(.7) });
    B({ x: q.x, z: q.z - q.w * .37, w: L * .3, d: .1, y0: q.y + .5 + wh * .82, y1: q.y + .5 + wh * .98, tex: 'plaster', ramp: 'cloth' }); half = L * .58; }
  else if (v === 'barn') { const wh = q.s * .45, d = q.w * 1.5; B({ x: q.x, z: q.z, w: q.w, d, y0: q.y, y1: q.y + wh, tex: 'wood', ramp: p.material && p.material !== 'wood' ? p.material : 'wood', door: { w: q.w * .4, h: wh * .8 } });
    G({ x: q.x, z: q.z, w: q.w, d, y0: q.y + wh, h: q.s * .3, ramp: 'metal' }); G({ x: q.x, z: q.z, w: q.w * .62, d: d * .98, y0: q.y + wh + q.s * .24, h: q.s * .3, ramp: 'metal' });
    const [cx, by] = cam.project(q.x, q.y + wh * .45, q.z - d / 2), s = cam.scale(q.z - d / 2), hw = q.w * .2 * s; c.line(cx - hw, by - hw, cx + hw, by + hw, 1, c.r('cloud'), q.id, .8); c.line(cx + hw, by - hw, cx - hw, by + hw, 1, c.r('cloud'), q.id, .8); }
  else if (v === 'farmhouse') { const wh = q.s * .55; B({ x: q.x, z: q.z, w: q.w, d: q.w * .75, y0: q.y, y1: q.y + wh, tex: 'wood', ramp: 'cloud', windows: lit(.5), door: { w: .9, h: 2 } }); G({ x: q.x, z: q.z, w: q.w, d: q.w * .75, y0: q.y + wh, h: q.s * .4 });
    B({ x: q.x, z: q.z - q.w * .5, w: q.w * 1.02, d: 1.6, y0: q.y + wh * .6, y1: q.y + wh * .6 + .12, ramp: 'wood' }); for (const t of [-.48, -.16, .16, .48]) B({ x: q.x + t * q.w, z: q.z - q.w * .5 - .7, w: .14, d: .14, y0: q.y, y1: q.y + wh * .6, ramp: 'wood' });
    const [x, z] = at(-q.w * .3, 0); B({ x, z, w: .6, d: .6, y0: q.y + wh, y1: q.y + q.s * 1.08, tex: 'brick', ramp: 'stone' }); }
  else if (v === 'chapel') { const wh = q.s * .45, d = q.w * 1.6; B({ x: q.x, z: q.z + d * .3, w: q.w, d, y0: q.y, y1: q.y + wh, tex: 'ashlar', ramp: 'stone', windows: { ...lit(.5), every: 2, h: .7, w: .3 } }); G({ x: q.x, z: q.z + d * .3, w: q.w, d, y0: q.y + wh, h: q.s * .35, ramp: 'metal' });
    const tw = q.w * .4; B({ x: q.x, z: q.z - d * .2, w: tw, d: tw, y0: q.y, y1: q.y + q.s * .9, tex: 'ashlar', ramp: 'stone', door: { w: .9, h: 2.2 }, windows: { every: tw, rowEvery: 3, w: .25, h: .5, start: q.s * .65, lit: 0 } });
    cone(env, { x: q.x, z: q.z - d * .2, y0: q.y + q.s * .9, h: q.s * .7, r: tw * .62, ramp: 'metal', id: q.id, shingles: true }); }
  else if (v === 'windmill') { const r0 = q.w * .42, Ht = q.s * .8; cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + Ht * .5, r: r0, tex: 'plaster', ramp: 'cloud', id: q.id }); cylinder(env, { x: q.x, z: q.z, y0: q.y + Ht * .5, y1: q.y + Ht, r: r0 * .78, tex: 'plaster', ramp: 'cloud', id: q.id, windows: 3 });
    cone(env, { x: q.x, z: q.z, y0: q.y + Ht, h: q.s * .22, r: r0 * .9, ramp: 'wood', id: q.id, shingles: true });
    const [hx, hy] = cam.project(q.x, q.y + Ht * .95, q.z - r0), s = cam.scale(q.z), L = q.s * .62 * s, a0 = (q.seed % 7) * .3 + .4, wood = c.r('wood'), cloth = c.r('cloth');
    for (let k = 0; k < 4; k++) { const a = a0 + k * Math.PI / 2, ex = hx + Math.cos(a) * L, ey = hy + Math.sin(a) * L; c.line(hx, hy, ex, ey, Math.max(1, .15 * s), wood, q.id, .3);
      for (let j = 3; j <= 10; j++) { const t = j / 10, px = hx + Math.cos(a) * L * t, py = hy + Math.sin(a) * L * t, ox = Math.cos(a + Math.PI / 2) * L * .16, oy = Math.sin(a + Math.PI / 2) * L * .16; c.line(px, py, px + ox, py + oy, 1, j % 3 ? cloth : wood, q.id, j % 3 ? .7 : .3); } }
    c.ellipse(hx, hy, Math.max(1, .3 * s), Math.max(1, .3 * s), wood, q.id, .2); half = r0; }
  else if (v === 'stilt_house') { const lift = q.s * .38, wh = q.s * .35, d = q.w * .8, wood = c.r('wood');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const [px, py] = cam.project(q.x + sx * q.w * .42, q.y - .4, q.z + sz * d * .4), [, ty] = cam.project(q.x, q.y + lift, q.z + sz * d * .4), w = Math.max(1, .18 * cam.scale(q.z)); c.line(px, py, px, ty, w, wood, q.id, (t, e) => env.haze(.22 + e * .1, q.z)); }
    B({ x: q.x, z: q.z, w: q.w * 1.15, d: d * 1.2, y0: q.y + lift - .2, y1: q.y + lift, tex: 'wood', ramp: 'wood', topTex: true });
    B({ x: q.x, z: q.z, w: q.w, d, y0: q.y + lift, y1: q.y + lift + wh, tex: 'wood', ramp: 'wood', windows: lit(.45), door: { w: .8, h: 1.8 } }); G({ x: q.x, z: q.z, w: q.w * 1.1, d: d * 1.1, y0: q.y + lift + wh, h: q.s * .3, ramp: 'foliage2' });
    const [lx, ly] = cam.project(q.x + q.w * .2, q.y, q.z - d * .7), [, lt] = cam.project(q.x + q.w * .2, q.y + lift, q.z - d * .6); for (const off of [0, Math.max(2, .5 * cam.scale(q.z))]) c.line(lx + off, ly, lx + off, lt, 1, wood, q.id, .35); for (let y = lt; y < ly; y += Math.max(2, .35 * cam.scale(q.z))) c.line(lx, y, lx + Math.max(2, .5 * cam.scale(q.z)), y, 1, wood, q.id, .45); }
  else if (v === 'warehouse') { const L = q.w * 1.8, wh = q.s * .55; B({ x: q.x, z: q.z, w: L, d: q.w, y0: q.y, y1: q.y + wh, tex: 'metal_plate', ramp: 'metal', windows: { ...lit(.25), start: wh * .7, rowEvery: 9 } });
    G({ x: q.x, z: q.z, w: L, d: q.w, y0: q.y + wh, h: q.s * .18, ramp: 'metal' }); for (const t of [-.3, 0, .3]) B({ x: q.x + t * L, z: q.z - q.w / 2 - .05, w: L * .18, d: .1, y0: q.y, y1: q.y + wh * .55, tex: 'metal_plate', ramp: 'accent' }); half = L / 2; }
  footing(env, q, half); });
{ const hd = PARTS.house.draw, mine = ['manor', 'false_front', 'depot', 'barn', 'farmhouse', 'chapel', 'windmill', 'stilt_house', 'warehouse', 'inn']; // the base house types get the same footing
  PARTS.house.draw = function (env, p) { hd.call(this, env, p); if (!mine.includes(p.variant)) { const q = place(env, p, 30, 5, 7); footing(env, q, q.w / 2 * (p.variant === 'longhouse' ? 1.1 : 1)); } }; }
{ const td = PARTS.temple_front.draw;
  PARTS.temple_front.draw = function (env, p) { td.call(this, env, p); const q = place(env, p, 50, 14, 24); footing(env, q, q.w / 2); }; }
// --- rolling stock: a locomotive, boxcars and a short freight train ---
extend('vehicle', ['locomotive', 'boxcar', 'freight_train', 'tanker_car'], (env, p) => {
  const q = place(env, p, 30, 3.6, 12), { c, cam } = env, v = p.variant, s = cam.scale(q.z), dir = (p.yaw ?? 0) < 0 ? -1 : 1, metal = c.r('metal'), dark = c.r('far');
  const car = (x0, kind, L) => { const [cx, by] = cam.project(x0, q.y, q.z), P = (u, h) => [cx + dir * u * L * s, by - h * q.s * s], sh = (y, t, b) => clamp(.6 - (y - t) / Math.max(1, b - t) * .45);
    const wheels = kind === 'loco' ? [-.32, -.12, .12, .3] : [-.36, -.24, .24, .36];
    c.rect(cx - L * s * .5, by - Math.max(1, .25 * q.s * s), cx + L * s * .5, by - Math.max(1, .18 * q.s * s), dark, q.id, .15);
    if (kind === 'loco') { const boiler = [P(-.5, .3), P(-.5, .7), P(.28, .7), P(.28, .3)]; c.poly(boiler, metal, q.id, (x, y) => env.haze(.25 + (Math.abs(y - (by - .62 * q.s * s)) < 1 ? .3 : 0) + ((x | 0) % Math.max(3, L * s * .12 | 0) === 0 ? -.08 : 0), q.z));
      c.poly([P(.18, .25), P(.18, 1.02), P(.5, 1.02), P(.5, .25)], c.r('accent'), q.id, (x, y) => env.haze(sh(y, by - q.s * s, by) - .1, q.z)); c.poly([P(.24, .62), P(.24, .9), P(.42, .9), P(.42, .62)], c.r('glow'), q.id, .7);
      c.poly([P(.14, 1.06), P(.14, 1.1), P(.54, 1.1), P(.54, 1.06)], metal, q.id, .2); c.poly([P(-.38, .7), P(-.36, 1.05), P(-.26, 1.05), P(-.28, .7)], metal, q.id, .22); c.poly([P(-.42, 1.05), P(-.4, 1.12), P(-.22, 1.12), P(-.24, 1.05)], metal, q.id, .3);
      c.poly([P(-.5, .1), P(-.62, .02), P(-.5, .3)], metal, q.id, .35); const [lx, ly] = P(-.5, .58); c.put(lx, ly, c.r('glow'), 1, q.id); glowHalo(env, lx, ly, Math.max(3, q.s * s * .3), q.z, .35); }
    else if (kind === 'tank') { c.poly([P(-.5, .22), P(-.5, .32), P(.5, .32), P(.5, .22)], dark, q.id, .2); for (const u of [-.3, .3]) c.poly([P(u - .04, .3), P(u - .04, .4), P(u + .04, .4), P(u + .04, .3)], dark, q.id, .25); c.ellipse(cx, by - .62 * q.s * s, L * s * .5, .3 * q.s * s, metal, q.id, (u, vv) => env.haze(.5 - vv * .3 + (Math.abs(u) > .96 ? -.15 : 0), q.z)); c.poly([P(-.04, .95), P(-.04, 1.02), P(.04, 1.02), P(.04, .95)], metal, q.id, .3); }
    else { c.poly([P(-.5, .28), P(-.5, 1), P(.5, 1), P(.5, .28)], c.r(hash2(x0 | 0, 2, q.seed) > .5 ? 'accent' : 'wood'), q.id, (x, y) => env.haze(sh(y, by - q.s * s, by) + ((x | 0) % Math.max(2, L * s * .06 | 0) === 0 ? -.1 : 0), q.z));
      c.poly([P(-.14, .34), P(-.14, .92), P(.14, .92), P(.14, .34)], dark, q.id, (x) => Math.abs(x - cx) < 1 ? .3 : .12); c.poly([P(-.52, .98), P(-.52, 1.04), P(.52, 1.04), P(.52, .98)], metal, q.id, .3); }
    for (const u of wheels) { const [wx, wy] = P(u, .14), wr = Math.max(1, .14 * q.s * s); c.ellipse(wx, wy, wr, wr, dark, q.id, (a, b) => Math.hypot(a, b) > .6 ? .32 : .08); } };
  const L = q.w; if (v === 'locomotive') car(q.x, 'loco', L); else if (v === 'boxcar') car(q.x, 'box', L); else if (v === 'tanker_car') car(q.x, 'tank', L);
  else { const n = clamp(p.count ?? 4, 2, 8); for (let i = n - 1; i >= 0; i--) car(q.x + dir * (i - (n - 1) / 2) * L * 1.04 * -1, i === 0 ? 'loco' : i % 3 === 2 ? 'tank' : 'box', L); } });
// --- sci-fi furniture: console banks, pods, pipe runs, bulkhead doors, cargo, racks, reactor, holo table, struts ---
extend('furniture', ['console_bank', 'cryo_pod', 'pipe_run', 'bulkhead_door', 'cargo_crates', 'server_rack', 'reactor_core', 'holo_table', 'strut_frame'], (env, p) => {
  const q = place(env, p, 8, 1, 1.6), { c, cam } = env, v = p.variant, n = clamp(p.count ?? (v === 'console_bank' ? 5 : v === 'cryo_pod' || v === 'server_rack' ? 3 : 1), 1, 12), sc = q.s, glow = c.r('glow'), metal = c.r('metal'), accent = c.r('accent'), R0 = env.room;
  const B = (o) => box(env, { tex: 'metal_plate', ramp: 'metal', id: q.id, seed: q.seed, ...o, y0: (o.y0 || 0) + q.y, y1: o.y1 + q.y });
  if (v === 'console_bank') { const Ra = q.w * 1.6 * Math.max(1, n / 4), segs = [];
    for (let i = 0; i < n; i++) { const a = (n === 1 ? 0 : (i / (n - 1) - .5)) * 1.6, x = q.x + Math.sin(a) * Ra, z = q.z + Ra - Math.cos(a) * Ra; segs.push({ a, x, z }); } segs.sort((A, Bq) => Bq.z - A.z);
    for (const g of segs) { const w = Ra * 1.6 / Math.max(1, n) * .95, cs = Math.cos(g.a), sn = Math.sin(g.a), id = ownerAt(c, g.z);
      box(env, { x: g.x, z: g.z, w, d: .8, y0: q.y, y1: q.y + .85 * sc, tex: 'metal_plate', ramp: 'metal', id, seed: q.seed, yaw: g.a + (cam.yaw || 0) });
      const corner = [g.x - cs * w * .46 + sn * .38, q.y + .85 * sc, g.z - sn * w * .46 - cs * .38];
      face(c, cam, corner, [cs * w * .92, 0, sn * w * .92], [-sn * .45, .32 * sc, cs * .45], glow, id, (u, vv) => { const row = Math.floor(vv * 6), lit = hash2(Math.floor(u * 8), row, q.seed + (g.x * 9 | 0));
        return u < .05 || u > .95 || vv < .08 || vv > .92 ? [metal, .2] : lit > .55 ? [glow, .62 + lit * .35] : [c.r('sky'), .25 + (row % 2) * .1]; }); } return; }
  if (v === 'cryo_pod') { for (let i = n - 1; i >= 0; i--) { const x = q.x + (i - (n - 1) / 2) * q.w * 1.1, id = ownerAt(c, q.z), h = 2.1 * sc, r = .48 * Math.max(.6, q.w / 1.6);
      box(env, { x, z: q.z, w: r * 2.6, d: r * 2.6, y0: q.y, y1: q.y + .25, tex: 'metal_plate', ramp: 'metal', id }); cylinder(env, { x, z: q.z, y0: q.y + .25, y1: q.y + h, r, ramp: 'metal', id, bands: [.4, h - .5] }); dome(env, { x, z: q.z, y0: q.y + h, r, h: r * .5, ramp: 'metal', id });
      const [cx, by] = cam.project(x, q.y + .6, q.z - r), [, ty] = cam.project(x, q.y + h - .3, q.z - r), rw = r * .55 * cam.scale(q.z); c.rect(cx - rw, ty, cx + rw, by, glow, id, (xx, yy) => { const u = (xx + .5 - cx) / rw, t = (yy - ty) / Math.max(1, by - ty); return Math.abs(u) > 1 - (t < .1 ? (.1 - t) * 4 : 0) ? null : [c.r(Math.abs(u) > .8 ? 'metal' : 'sky'), Math.abs(u) > .8 ? .3 : .55 + (1 - Math.abs(u)) * .3 + (((yy | 0) % 3) ? 0 : .08)]; });
      c.put(cx, by + 2, accent, .9, id); } return; }
  if (v === 'pipe_run') { const L = q.w * 4, hs = [.25, .5, .78].slice(0, clamp(n, 1, 3) + (n > 3 ? 0 : 0)); for (const [k, hy] of hs.entries()) { const r = (.16 - k * .03) * sc, [ax, ay] = cam.project(q.x - L / 2, q.y + hy * sc, q.z), [bx, byy] = cam.project(q.x + L / 2, q.y + hy * sc, q.z), wpx = Math.max(1, r * 2 * cam.scale(q.z)), id = ownerAt(c, q.z - k * .05);
      c.line(ax, ay, bx, byy, wpx, k === 1 ? accent : metal, id, (t, e) => env.haze(.42 - e * .25 + (((t * L) % 2) < .12 ? .25 : 0), q.z)); }
    const [vx, vy] = cam.project(q.x + L * .2, q.y + .5 * sc + .25, q.z - .1), vr = Math.max(1.5, .18 * cam.scale(q.z)); c.ellipse(vx, vy, vr, vr, accent, q.id, (u, vv) => Math.hypot(u, vv) > .6 || Math.abs(u) < .15 || Math.abs(vv) < .15 ? .7 : null);
    for (const sg of [-1, 1]) B({ x: q.x + sg * L * .35, z: q.z, w: .2, d: .5, y0: 0, y1: .95 * sc }); return; }
  if (v === 'bulkhead_door') { const w = q.w * 1.4, h = 2.4 * sc; for (const sg of [-1, 1]) B({ x: q.x + sg * (w / 2 + .2), z: q.z, w: .4, d: .6, y0: 0, y1: h + .4 }); B({ x: q.x, z: q.z, w: w + .8, d: .6, y0: h, y1: h + .45 });
    const [lx, ly] = cam.project(q.x - w / 2, q.y, q.z - .25), [rx, ty] = cam.project(q.x + w / 2, q.y + h, q.z - .25), open = p.state === 'broken' || p.state === 'lit' ? .1 : 0;
    c.rect(lx, ty, rx, ly, metal, q.id, (x, y) => { const u = (x + .5 - lx) / Math.max(1, rx - lx), t = (y - ty) / Math.max(1, ly - ty); if (Math.abs(u - .5) < open) return [glow, .8]; if (t > .86 || t < .06) return ((x + y) >> 1) % 4 < 2 ? [c.r('accent2'), .75] : [c.r('far'), .15];
      if (Math.abs(u - .5) < .012 + open) return [c.r('far'), .1]; return env.haze(.34 + (u < .5 ? .06 : -.02) + (Math.abs(t - .45) < .015 ? -.12 : 0), q.z); });
    const [sx, sy] = cam.project(q.x + w / 2 + .2, q.y + h * .55, q.z - .32); c.rect(sx - 1, sy - 1, sx + 1, sy + 1, glow, q.id, .95); return; }
  if (v === 'cargo_crates') { const r = rng(q.seed * 7 + 3), items = []; for (let i = 0; i < n + 2; i++) { const lvl = i < n ? 0 : 1; items.push({ x: q.x + (lvl ? (i - n - .5) * q.w * .9 : (i - (n - 1) / 2) * q.w * 1.05) + (r() - .5) * .2, z: q.z + (r() - .5) * .4, lvl }); }
    items.sort((a, b) => b.z - a.z || a.lvl - b.lvl); for (const it of items) { const w = q.w, h = w * .75 * sc, ramp = ['metal', 'accent', 'cloth', 'accent2'][(hash2(it.x * 9 | 0, it.lvl, q.seed) * 4) | 0];
      box(env, { x: it.x, z: it.z, w, d: w * .8, y0: q.y + it.lvl * h, y1: q.y + (it.lvl + 1) * h, tex: 'metal_plate', ramp, id: ownerAt(c, it.z), seed: q.seed + it.lvl, windows: { every: w, rowEvery: h, w: .9, h: .12, start: h * .45, lit: 0, top: .1 } }); } return; }
  if (v === 'server_rack') { for (let i = n - 1; i >= 0; i--) { const x = q.x + (i - (n - 1) / 2) * q.w * .75, h = 2.2 * sc, id = ownerAt(c, q.z); box(env, { x, z: q.z, w: q.w * .7, d: q.w * .8, y0: q.y, y1: q.y + h, tex: 'metal_plate', ramp: 'metal', id, seed: i, lo: .08, hi: .5 });
      const [lx, by] = cam.project(x - q.w * .3, q.y + .2, q.z - q.w * .4), [rx, ty] = cam.project(x + q.w * .3, q.y + h - .15, q.z - q.w * .4); for (let y = ty | 0; y < by; y += 2) for (let xx = lx | 0; xx < rx; xx += 2) if (hash2(xx, y, i + q.seed) > .7) c.put(xx, y, hash2(xx, y, 3) > .7 ? accent : glow, .85, id); } return; }
  if (v === 'reactor_core') { const r = q.w * .6, h = (R0 ? R0.h * .8 : 6) * Math.min(1, sc), id = q.id; box(env, { x: q.x, z: q.z, w: r * 3, d: r * 3, y0: q.y, y1: q.y + .5, tex: 'metal_plate', ramp: 'metal', id });
    cylinder(env, { x: q.x, z: q.z, y0: q.y + .5, y1: q.y + h, r, ramp: 'glow', id, bands: Array.from({ length: Math.ceil(h / .8) }, (_, k) => k * .8 + .4), lo: .55, hi: 1 });
    for (const sg of [-1, 1]) cylinder(env, { x: q.x + sg * r * 1.25, z: q.z - .2, y0: q.y + .5, y1: q.y + h, r: r * .18, ramp: 'metal', id });
    const [cx, cy] = cam.project(q.x, q.y + h * .5, q.z); glowHalo(env, cx, cy, Math.max(6, r * 3 * cam.scale(q.z)), q.z, .35, false); return; }
  if (v === 'holo_table') { const r = q.w * .6; cylinder(env, { x: q.x, z: q.z, y0: q.y, y1: q.y + .75, r: r * .35, ramp: 'metal', id: q.id }); cylinder(env, { x: q.x, z: q.z, y0: q.y + .75, y1: q.y + .92, r, ramp: 'metal', id: q.id });
    const [cx, ty] = cam.project(q.x, q.y + .95, q.z), s = cam.scale(q.z), hh = 1.2 * s * sc, rw = r * s, id = c.owner(q.z - .1, 0, TECH.dither);
    c.rect(cx - rw, ty - hh, cx + rw, ty, glow, id, (x, y) => { const t = (ty - y) / hh, u = (x + .5 - cx) / (rw * (1 - t * .3)); if (Math.abs(u) > 1) return null; const sph = Math.hypot(u * 1.5, (t - .6) * 3.2) < .7;
      if (sph) return (((x + y) & 1) || Math.abs(Math.sin(u * 6)) < .2) ? [glow, .8] : null; return BAYER[(y & 3) * 4 + (x & 3)] < .18 * (1 - t) ? [glow, .6] : null; }); return; }
  // strut_frame: heavy diagonal struts crossing near the viewer, floor to ceiling, with bolted plates
  const top = R0 ? R0.h : 6, wid = Math.max(.2, q.w * .2), id = q.id; for (const sg of [-1, 1]) { const A = cam.project(q.x - sg * q.w, q.y, q.z), Bp = cam.project(q.x + sg * q.w, top, q.z + .3), w = Math.max(1, wid * cam.scale(q.z));
    c.line(A[0], A[1], Bp[0], Bp[1], w, metal, id, (t, e) => env.haze(.16 + e * Math.sign(env.lightX - A[0]) * .1 + ((t * 12) % 1 < .08 ? .2 : 0), q.z)); }
  const [mx, my] = cam.project(q.x, top * .5, q.z), pr = Math.max(1.5, wid * 1.2 * cam.scale(q.z)); c.rect(mx - pr, my - pr, mx + pr, my + pr, metal, id, (x, y) => ((x + y) % 3 === 0 ? .5 : .28)); });
// --- window banks: a curved run of tall pressure windows; the sky and any planet show through the panes ---
extend('back_wall', ['window_bank'], (env, p, prev) => { if (env.cam.iso) return prev(env, { ...p, variant: 'viewport' }); const { c, cam } = env, R = roomOf(env), seed = p.seed || 5, ramp = c.r(p.material || 'metal'), id = c.owner(R.d, 1, depthTech(R.d)), panes = clamp(p.count ?? 7, 3, 14);
  c.rect(0, 0, W, H, ramp, id, (x, y) => { const [dx, dy, dz] = roomRay(env, x, y); if (dz <= 1e-4) return null; const tt = R.d / dz, wx = dx * tt - R.cx, wy = cam.eye + dy * tt; if (Math.abs(wx) > R.w / 2 + .01 || wy < 0 || wy > R.h) return null;
    const u = wx / (R.w / 2), bow = (1 - u * u), lo = R.h * (.16 - bow * .05), hi = R.h * (.86 + bow * .08), f = (((u + 1) / 2 * panes) % 1 + 1) % 1, strut = f < .07 || f > .93, rail = Math.abs(wy - lerp(lo, hi, .62)) < .06;
    if (wy > lo && wy < hi && !strut && !rail) return null;
    let v = litAt(env, [wx + R.cx, wy, R.d], [0, 0, -1]) * .7 + TEXTURES.metal_plate(wx + 50, wy, seed) * .5; if (Math.abs(wy - lo) < .12 || Math.abs(wy - hi) < .12) v += .15; if (strut && Math.abs(f - .5) > .47) v += .12;
    if (wy < lo && wy > lo - .35) return [c.r('glow'), .45 + hash2(x >> 1, 1, seed) * .3]; return clamp(v); }); });
extend('side_walls', ['glass'], (env, p, prev) => { prev(env, { ...p, variant: 'bulkhead' }); const { c, cam } = env, R = roomOf(env), top = R.h, bay = clamp(p.width ?? R.d / 6, 1, 40);
  // cut tall panes into both walls so the sky behind reads through them: restore the sky colour where the pane is
  const sky = env.plan.parts.find(q => q.kind === 'sky'), skyRamp = c.r('sky'); if (!sky) return;
  const order = env.plan.parts.map((q, i) => i).filter(i => ['sky', 'stars', 'planet', 'moon', 'nebula', 'sun'].includes(env.plan.parts[i].kind));
  const back = render(env.plan, { only: order, retro: env.retro });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [dx, dy, dz] = roomRay(env, x, y); if (Math.abs(dx) < 1e-5) continue; const side = dx < 0 ? -1 : 1, plane = R.cx + side * R.w / 2; if (plane * side <= 0) continue; const tt = plane / dx, t = tt * dz; if (t > R.d || t <= 0) continue;
    const wy = cam.eye + dy * tt, b = (t % bay) / bay; if (wy > top * .18 && wy < top * .88 && b > .12 && b < .9 && Math.abs(wy - top * .55) > .07) { const k = y * W + x, cur = c.id[k]; if (c.owners[cur]?.part !== c.part) continue; c.ramp[k] = back.canvas.ramp[k]; c.val[k] = back.canvas.val[k]; } } });
// --- water and land: braided channels, orchard rows, a rail that sweeps in from a near corner ---
extend('river', ['braided', 'delta'], (env, p) => { const { cam } = env, seed = p.seed || 3, hw = clamp(p.width ?? 10, .8, 600) / 2, far = clamp(p.distance ?? 400, 10, 5e4), near = clamp(p.near ?? 0, 0, far * .5), x0 = cam.worldX(p.x ?? .5, 6), ch = clamp(p.count ?? 3, 2, 6);
  const center = z => x0 * (1 - z / far) + Math.sin(z / 22 + seed) * hw * 1.4;
  waterRegion(env, p, (x, y, g) => { if (!g || g.z > far || g.z < near) return false; const d = (g.x - center(g.z)) / hw; if (Math.abs(d) > 1.05) return false;
    for (let k = 0; k < ch; k++) { const off = (k / (ch - 1) - .5) * 1.6 + Math.sin(g.z / (9 + k * 3) + seed + k * 2) * (p.variant === 'delta' ? .35 : .22); if (Math.abs(d - off) < (.16 + .06 * vnoise(g.z / 6, k, seed)) * (p.variant === 'delta' ? 1 + g.z / far : 1)) return true; } return false; }, x => cam.hy, seed);
  const { c } = env, gravel = c.r('stone'), o = bandOwners(c); // pale gravel bars between the braids
  c.rect(0, cam.hy + 1, W, H, gravel, 0, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g || g.z > far || g.z < near) return null; const d = Math.abs((g.x - center(g.z)) / hw); if (d > 1.02) return null; const cur = c.read(x, y); if (cur.ramp === c.r('water')) return null;
    return hash2(x, y, seed) > .45 ? [gravel, env.haze(.5 + hash2(x >> 1, y, 2) * .3 - d * .15, g.z), pickOwner(o, g.z)] : null; }); });
extend('tree', ['orchard', 'twisted'], (env, p) => { const { c, cam } = env, n = clamp(p.count ?? 6, 1, 40), z0 = clamp(p.distance ?? 15, 1.2, 4000), spread = clamp(p.width ?? 24, 0, 2000), wx = cam.worldX(p.x ?? .5, z0), rows = n >= 4 ? clamp(Math.round(Math.sqrt(n / 2)), 2, 5) : 1, cols = Math.ceil(n / rows), r = rng((p.seed || 5) * 17 + 3);
  const items = []; for (let i = 0; i < n; i++) { const row = i % rows, col = Math.floor(i / rows); items.push({ x: wx + (cols > 1 ? (col / (cols - 1) - .5) * spread : 0) + (r() - .5) * .8, z: Math.max(1.2, z0 + row * Math.max(4, spread / cols * 1.3) + (r() - .5)), s: clamp(p.size ?? 5, .3, 60) * (.8 + r() * .35), k: ((p.seed || 5) * 131 + i * 11) | 0 }); }
  items.sort((a, b) => b.z - a.z); const bare = p.variant === 'twisted' || ['gothic-horror', 'dark-fantasy', 'post-apocalyptic'].includes(env.plan.genre) && p.state !== 'overgrown';
  for (const it of items) { const [sx, sy] = cam.project(it.x, 0, it.z), h = it.s * cam.scale(it.z); if (h < 2 || sx < -h || sx > W + h) continue; const id = ownerAt(c, it.z), bark = c.r('wood'), side = Math.sign(env.lightX - sx) || 1;
    const limb = (x0, y0, a, L, w, d) => { const x1 = x0 + Math.cos(a) * L, y1 = y0 + Math.sin(a) * L; c.line(x0, y0, x1, y1, Math.max(1, w), bark, id, (t, e) => env.haze(.16 + e * side * .1 + (1 - t) * .04, it.z));
      if (d > 0) for (const s2 of [-1, 1]) limb(x1, y1, a + s2 * (.45 + hash2(it.k, d * 3 + s2, 2) * .5) + (hash2(it.k, d, 5) - .5) * .5, L * (.62 + hash2(it.k, d + s2, 3) * .2), w * .62, d - 1); else if (!bare) c.ellipse(x1, y1, Math.max(1.2, h * .09), Math.max(1, h * .07), c.r('foliage'), id, (u, vv) => env.haze(.35 + (u * side - vv) * .2 + (hash2(x1 | 0, y1 | 0, it.k) - .5) * .2, it.z)); };
    const lean = (hash2(it.k, 1, 1) - .5) * .5, trunkTop = [sx + Math.sin(lean) * h * .35, sy - h * .38]; c.line(sx, sy, trunkTop[0], trunkTop[1], Math.max(1, h * .09), bark, id, (t, e) => env.haze(.14 + e * side * .12, it.z));
    for (let b = 0; b < 3; b++) limb(trunkTop[0], trunkTop[1], -Math.PI / 2 + (b - 1) * .75 + (hash2(it.k, b, 7) - .5) * .4, h * (.3 + hash2(it.k, b, 9) * .12), h * .06, bare ? 3 : 2); } });
extend('road', ['rail_bend', 'footpath'], (env, p) => { const { c, cam } = env, o = bandOwners(c), far = clamp(p.distance ?? 300, 10, 1e5), x1 = cam.worldX(p.x ?? .5, far), seed = p.seed || 6, v = p.variant;
  const startFrac = (p.x ?? .5) < .5 ? 1.05 : -.05, zs = Math.max(1.5, (groundBand(cam) || [2])[0] * 1.05), xs = cam.worldX(startFrac, zs);
  const center = z => { const t = clamp((z - zs) / (far - zs)), e = 1 - (1 - t) ** 2.2; return lerp(xs, x1, e) + (v === 'footpath' ? Math.sin(z * .25 + seed) * .6 : 0); };
  const hw = v === 'footpath' ? clamp(p.width ?? 1.4, .4, 6) / 2 : 1.25, ramp = c.r(v === 'footpath' ? p.material || 'ground' : 'metal');
  c.rect(0, cam.hy + 1, W, H, ramp, 0, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g || g.z > far) return null; const dx = g.x - center(g.z), px = 1 / cam.scale(g.z);
    if (v === 'footpath') { if (Math.abs(dx) > hw * (1 + (vnoise(g.z * 2, 1, seed) - .5) * .4)) return null; const stone = vnoise(g.x * 2.4, g.z * 2.4, seed) > .62; return [stone ? c.r('stone') : ramp, env.haze(stone ? .62 : .4 - Math.abs(dx) / hw * .1, g.z), pickOwner(o, g.z)]; }
    if (Math.abs(dx) > hw + .3) return null; if (Math.abs(dx) > hw) return [c.r('stone'), env.haze(.35 + hash2(x, y, 3) * .25, g.z), pickOwner(o, g.z)];
    if (Math.abs(Math.abs(dx) - .72) < .05 + px * .8) return [ramp, env.haze(Math.abs(dx) - .72 < 0 ? .95 : .7, g.z), pickOwner(o, g.z)];
    if ((g.z % .75) < .2 + px * .5) return [c.r('wood'), env.haze(.3 + (g.z % .75 < px ? .1 : 0), g.z), pickOwner(o, g.z)]; return [c.r('stone'), env.haze(.28 + hash2(x, y, 5) * .2, g.z), pickOwner(o, g.z)]; }); });
// --- ground detail: texture and small features that break up a big empty floor or foreground ---
const DETAILS = ['ruts', 'puddles', 'cracks', 'footprints', 'leaf_litter', 'frost', 'pebbles', 'flagstone_path', 'cables', 'worn_tiles', 'mud_cracks', 'snow_drifts', 'moss_patches', 'grates'];
def('ground_detail', { variants: DETAILS, material: 'ground', role: 'detail',
  draw(env, p) { const { c, cam } = env, v = p.variant || 'pebbles', o = bandOwners(c), zFar = clamp(p.distance ?? 16, 2, 400), zNear = clamp(p.near ?? .8, .3, zFar * .9), seed = p.seed || 9, cxw = cam.worldX(p.x ?? .5, 8), spread = clamp(p.width ?? 999, .5, 999);
    c.rect(0, cam.iso ? 0 : cam.hy + 1, W, H, 0, 0, (x, y) => { const g = cam.ground(x + .5, y + .5); if (!g || g.z > zFar || g.z < zNear) return null; const cur = c.read(x, y), ow = c.owners[cur.id]; if (!ow || !ow.flat || cur.ramp === c.r('water') || cur.ramp === c.r('sky')) return null;
      const X = g.x, Z = g.z, px = 1 / Math.max(.5, cam.scale(Z)), id = pickOwner(o, Z), val = cur.v, gr = cur.ramp, fade = clamp(1 - (Z - zNear) / (zFar - zNear)) ** .5, out = (r, vv) => [r, env.haze(clamp(vv), Z), id];
      if (Math.abs(X - cxw) > spread / 2 + (spread < 900 ? fbm(Z * .3, 1, seed, 2) * spread * .2 : 0)) return null;
      switch (v) {
        case 'ruts': { const lane = cxw + Math.sin(Z * .08 + seed) * 1.2; for (const sg of [-1, 1]) if (Math.abs(X - lane - sg * .8) < .16 + px * .5) return out(gr, val * .62 + (Math.abs(X - lane - sg * .8) > .1 ? .06 : 0)); if (Math.abs(X - lane) < .3 && hash2(x, y, 3) > .7) return out(gr, val + .06); return null; }
        case 'puddles': { const n = fbm(X * .35, Z * .5, seed, 3); if (n > .66 - fade * .02) return out(c.r('water'), .3 + (n > .7 ? .35 : 0) + (hash2(x, y >> 1, 2) > .9 ? .3 : 0)); if (n > .62) return out(gr, val * .7); return null; }
        case 'cracks': case 'mud_cracks': { const sc = v === 'mud_cracks' ? 1.6 : .6, a = X * sc, b = Z * sc * 1.3, ia = Math.floor(a + vnoise(b, 1, seed) * .6), ib = Math.floor(b + vnoise(a, 2, seed) * .6), fa = a + vnoise(b, 1, seed) * .6 - ia, fb = b + vnoise(a, 2, seed) * .6 - ib;
          const edge = Math.min(fa, 1 - fa, fb, 1 - fb) < .04 + px * sc * .6; if (v === 'cracks' && hash2(ia, ib, seed) > .4) return null; return edge ? out(gr, val * .45) : v === 'mud_cracks' ? out(gr, val + (fa + fb > 1.2 ? .05 : -.02)) : null; }
        case 'footprints': { const lane = cxw + Math.sin(Z * .15 + seed) * 1.5, step = Math.floor(Z / .7), side = step % 2 ? 1 : -1, fz = (Z / .7) % 1, fx = X - lane - side * .18; return Math.hypot(fx / .09, (fz - .5) / .22) < 1 ? out(gr, val * .65) : null; }
        case 'leaf_litter': { const h = hash2(Math.floor(X / .7), Math.floor(Z / .55), seed); if (h > .78) return out(c.r(h > .95 ? 'accent' : h > .9 ? 'foliage2' : 'wood'), .35 + h * .4); return null; }
        case 'frost': return hash2(x, y, seed) > .8 + Z / zFar * .15 - (fbm(X * .5, Z * .5, seed, 2) - .5) * .3 ? out(c.r('cloud'), .7 + hash2(x, y, 2) * .25) : null;
        case 'snow_drifts': { const d = fbm(X * .2, Z * .25, seed, 3); return d > .55 ? out(c.r('cloud'), .6 + (d - .55) * 1.4 + (hash2(x, y, 3) > .85 ? .1 : 0)) : null; }
        case 'moss_patches': { const d = fbm(X * .4, Z * .4, seed, 3); return d > .6 ? out(c.r('foliage'), .3 + (d - .6) * 1.6 + (hash2(x, y, 4) > .8 ? .1 : 0)) : null; }
        case 'pebbles': { const cell = hash2(Math.floor(X / 1.0), Math.floor(Z / 1.0), seed), fx = (X / 1.0) % 1, fz = (Z / 1.0) % 1; if (cell > .72 && Math.hypot(fx - .5, fz - .5) < .38 + px) return out(c.r('stone'), fz < .5 ? .75 : .35); return null; }
        case 'flagstone_path': { const lane = cxw + Math.sin(Z * .1 + seed) * .8; if (Math.abs(X - lane) > 1.1) return null; const row = Math.floor(Z / .7), f = ((X - lane + 2 + hash2(row, 1, seed) * .5) / .7) % 1, g2 = (Z / .7) % 1; return f < .08 || g2 < .1 ? out(gr, val * .5) : out(c.r('stone'), .45 + hash2(row, Math.floor((X - lane) / .7), seed) * .25); }
        case 'cables': { for (let k = 0; k < 3; k++) { const lane = cxw + (k - 1) * 1.1 + Math.sin(Z * (.3 + k * .1) + seed + k) * .5; if (Math.abs(X - lane) < .06 + px * .6) return out(c.r(k === 1 ? 'accent' : 'metal'), k === 1 ? .55 : .2); } return null; }
        case 'worn_tiles': { const ti = Math.floor(X / .6), tj = Math.floor(Z / .6), h = hash2(ti, tj, seed); if (h > .9) return out(gr, val * .55); if (h > .78) return out(gr, val + .08); if (h < .05 && ((X / .6) % 1) < .5) return out(gr, val * .4); return null; }
        case 'grates': { const gi = Math.floor((X + 50) / 2.2), gj = Math.floor(Z / 3); if (hash2(gi, gj, seed) < .75) return null; const fx = ((X + 50) / 2.2) % 1, fz = (Z / 3) % 1; if (fx > .7 || fz > .45) return null; return out(c.r('metal'), ((Z * 12) % 1) < .5 ? .1 : .4); }
      } return null; }); } });
SCATTER.mudflat = ['puddle', 'crack', 'tuft', 'pebble', 'stake', 'crack', 'puddle']; SCATTER.orchard = ['tuft', 'flower', 'tuft', 'pebble', 'scrub']; SCATTER.frost = ['pebble', 'stones', 'scrub', 'ripple']; SCATTER.industrial = ['scrap', 'pebble', 'crack', 'scrap', 'stake'];
for (const k of ['mudflat', 'orchard', 'frost', 'industrial']) if (!PARTS.scatter.variants.includes(k)) PARTS.scatter.variants.push(k);
// --- pass 7: a castle sits on a motte, walls have thickness and a footing, consoles stand on legs ---
{ const prev = PARTS.castle.draw;
  PARTS.castle.draw = function (env, p) {
    if (!env.room) { const q = place(env, p, 120, 22, 50), { c, cam } = env, hillH = Math.max(1.2, q.s * .18), hw = q.w * .7, hd = q.w * .4, ground = c.r('ground'), stone = c.r('stone'), id = c.owner(q.z + hw * .2, depthOutline(q.z), depthTech(q.z));
      const [cx, by] = cam.project(q.x, q.y, q.z), s = cam.scale(q.z), Rx = hw * s, Ry = Math.max(2, hillH * s * 1.15);
      c.ellipse(cx, by - Ry * .15, Rx * 1.15, Ry, ground, id, (u, v) => { const d = Math.hypot(u, v); if (d > 1) return null; return env.haze(.28 + (1 - d) * .3 + (v < -.2 ? .12 : 0) - (u * Math.sign(env.lightX - cx) < 0 ? .1 : 0), q.z); });
      box(env, { x: q.x, z: q.z, w: q.w * 1.08, d: q.w * .58, y0: q.y, y1: q.y + hillH * .45, tex: 'ashlar', ramp: 'stone', id: q.id, seed: q.seed, yaw: q.yaw });
      footing(env, q, q.w * .65);
      return prev.call(this, env, { ...p, y: (p.y || 0) + hillH * .4 }); }
    return prev.call(this, env, p);
  }; }
{ const prev = PARTS.wall_run.draw;
  PARTS.wall_run.draw = function (env, p) {
    if (p.variant !== 'terrace' && !env.room) { const q = place(env, p, 40, 5, 60), { c, cam } = env;
      // a near face gives the wall thickness, and a footing keeps it on the ground
      const t = Math.max(.35, (p.size ?? 5) * .12);
      face(c, cam, [q.x - q.w / 2, q.y, q.z + t], [q.w, 0, 0], [0, Math.min(.45, q.s * .15), 0], c.r('ground'), q.id, (u, vv) => env.haze(.18 + vv * .1, q.z));
      footing(env, q, q.w / 2); }
    return prev.call(this, env, p);
  }; }
{ const prev = PARTS.furniture.draw, desks = ['console_bank', 'console'];
  PARTS.furniture.draw = function (env, p) {
    if (p.variant === 'console_bank') { const q = place(env, p, 8, 1, 1.6), { c, cam } = env, n = clamp(p.count ?? 5, 1, 12), sc = q.s, glow = c.r('glow'), metal = c.r('metal'), acc = c.r('accent');
      const Ra = q.w * 1.4 * Math.max(1, n / 4), segs = [];
      for (let i = 0; i < n; i++) { const a = (n === 1 ? 0 : (i / (n - 1) - .5)) * 1.4, x = q.x + Math.sin(a) * Ra, z = q.z + Ra - Math.cos(a) * Ra; segs.push({ a, x, z }); } segs.sort((A, B) => B.z - A.z);
      for (const g of segs) { const w = Ra * 1.6 / Math.max(1, n) * .92, d = .7, desk = .72 * sc, id = ownerAt(c, g.z);
        for (const sg of [-1, 1]) box(env, { x: g.x + Math.cos(g.a) * sg * w * .42, z: g.z + Math.sin(g.a) * sg * .05, w: .12, d: d * .7, y0: q.y, y1: q.y + desk - .04, tex: 'metal_plate', ramp: 'metal', id, yaw: g.a + (cam.yaw || 0) });
        box(env, { x: g.x, z: g.z, w, d, y0: q.y + desk - .08, y1: q.y + desk, tex: 'metal_plate', ramp: 'metal', id, yaw: g.a + (cam.yaw || 0) });
        const cs = Math.cos(g.a), sn = Math.sin(g.a), corner = [g.x - cs * w * .46 + sn * .32, q.y + desk, g.z - sn * w * .46 - cs * .32];
        face(c, cam, corner, [cs * w * .92, 0, sn * w * .92], [-sn * .4, .28 * sc, cs * .4], glow, id, (u, vv) => { const row = Math.floor(vv * 6), lit = hash2(Math.floor(u * 8), row, q.seed + (g.x * 9 | 0));
          return u < .05 || u > .95 || vv < .08 || vv > .92 ? [metal, .2] : lit > .5 ? [glow, .65 + lit * .3] : [c.r('sky'), .22 + (row % 2) * .1]; });
        const [sx, sy] = cam.project(g.x, q.y + desk + .2 * sc, g.z - .15); glowHalo(env, sx, sy, Math.max(4, w * cam.scale(g.z) * .35), g.z, .25, false); }
      return; }
    if (p.variant === 'console') { const q = place(env, p, 8, 1, 1.6), { c, cam } = env, sc = q.s, w2 = q.w * 1.5, d = .8, h = sc * .72, metal = c.r('metal'), glow = c.r('glow');
      for (const sg of [-1, 1]) box(env, { x: q.x + sg * w2 * .4, z: q.z, w: .14, d: d * .7, y0: q.y, y1: q.y + h - .06, tex: 'metal_plate', ramp: 'metal', id: q.id, yaw: q.yaw });
      box(env, { x: q.x, z: q.z, w: w2, d, y0: q.y + h - .1, y1: q.y + h, tex: 'metal_plate', ramp: 'metal', id: q.id, yaw: q.yaw });
      const x0 = q.x - w2 / 2, top = q.y + h;
      face(c, cam, [x0, top, q.z - d / 2], [w2, 0, 0], [0, sc * .2, d * .85], metal, q.id, (u, vv) => { const ku = Math.floor(u * w2 / .11), kv = Math.floor(vv * 5), hk = hash2(ku, kv, q.seed + 3);
        if ((u * w2 / .11) % 1 < .5 && (vv * 5) % 1 < .45 && hash2(ku, kv, q.seed) > .4) return [hk < .3 ? c.r('accent') : hk < .6 ? glow : metal, hk < .6 ? .78 + hk * .3 : .55];
        return clamp(.22 + vv * .12); });
      const ns = Math.max(1, Math.min(3, Math.round(w2 / .9))), sw = w2 / ns * .86;
      for (let k = 0; k < ns; k++) { const sx0 = x0 + (k + .07) * w2 / ns;
        face(c, cam, [sx0, top + sc * .2, q.z + d * .38], [sw, 0, 0], [0, sc * .48, 0], glow, q.id, (u, vv) => { if (u < .06 || u > .94 || vv < .08 || vv > .92) return [metal, .12]; return clamp(.32 + (Math.abs(vv - .5 - Math.sin(u * 14 + k) * .22) < .05 ? .55 : 0)); });
        const [gx, gy] = cam.project(sx0 + sw / 2, top + sc * .45, q.z + d * .38); glowHalo(env, gx, gy, Math.max(6, sw * cam.scale(q.z) * .9), q.z, .3, false); }
      const cz = q.z - d * 1.15, chair = ownerAt(c, cz);
      box(env, { x: q.x, z: cz, w: .55, d: .5, y0: q.y + sc * .42, y1: q.y + sc * .52, tex: 'metal_plate', ramp: 'cloth', id: chair });
      box(env, { x: q.x, z: cz - .25, w: .55, d: .1, y0: q.y + sc * .52, y1: q.y + sc * 1.05, tex: 'metal_plate', ramp: 'cloth', id: chair });
      box(env, { x: q.x, z: cz, w: .1, d: .1, y0: q.y, y1: q.y + sc * .42, tex: 'metal_plate', ramp: 'metal', id: chair }); return; }
    return prev.call(this, env, p);
  }; }
// A lone timber post in a tunnel is a complete frame (two posts, cap and sill), not a floating cap beam
{ const prev = PARTS.column.draw;
  PARTS.column.draw = function (env, p) {
    if (p.variant === 'timber' && env.room && env.plan.parts.some(q => q.kind === 'side_walls' && /tunnel|cave/.test(q.variant || ''))) {
      const q = place(env, p, 6, 6, 1), { cam } = env, h = Math.min(q.s, env.room.h * .7), half = env.room.w * .38, post = Math.max(.4, q.w * .35), yaw = cam.yaw || 0;
      for (const sg of [-1, 1]) box(env, { x: q.x + sg * half, z: q.z, w: post, d: post, y0: q.y, y1: q.y + h, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed });
      box(env, { x: q.x, z: q.z, w: half * 2 + post, d: post * 1.1, y0: q.y + h - post, y1: q.y + h, tex: 'wood', ramp: 'wood', id: q.id, seed: q.seed + 1, yaw });
      return; }
    return prev.call(this, env, p);
  }; }
// ---------- genre kits: which variants and materials each genre reaches for ----------
const K = (o) => o;
const KITS = {
  'children-of-the-grave': K({ sky: 'dusk', cel: ['sun', 'eclipse'], tree: 'dead', tree2: 'palm', ground: 'sand', floor: 'flagstone', tex: 'sandstone_block', feat: 'pilasters', ceil: 'vault', open: 'arch', hero: ['ziggurat', 'citadel'], skyline: 'ruined', house: 'adobe', light: ['fire', 'brazier'], props: ['altar', 'sarcophagus'], mtn: 'mesa', deco: ['banner', 'tattered'], ride: ['cart', 'cart'], colon: 'broken', weather: null, ruin: true }),
  fantasy: K({ sky: 'day', cel: ['sun', 'disc'], tree: 'broadleaf', tree2: 'conifer', ground: 'grass', floor: 'flagstone', tex: 'ashlar', feat: 'windows', ceil: 'beams', open: 'great_window', hero: ['castle', 'keep'], skyline: 'medieval', house: 'cottage', light: ['fire', 'torch'], props: ['table', 'chest'], mtn: 'peaks', deco: ['banner', 'hanging'], ride: ['cart', 'wagon'], colon: 'round' }),
  'dark-fantasy': K({ sky: 'storm', cel: ['moon', 'blood'], tree: 'dead', tree2: 'conifer', ground: 'mud', floor: 'cobble', tex: 'rough_hewn', feat: 'pilasters', ceil: 'vault', open: 'arch', hero: ['tower', 'spire'], skyline: 'ruined', house: 'cottage', light: ['fire', 'brazier'], props: ['altar', 'sarcophagus'], mtn: 'spires', deco: ['banner', 'tattered'], ride: ['cart', 'cart'], colon: 'square', weather: 'rain' }),
  mythic: K({ sky: 'day', cel: ['sun', 'disc'], tree: 'cypress', tree2: 'broadleaf', ground: 'grass', floor: 'marble_tile', tex: 'marble', feat: 'arcade', ceil: 'coffered', open: 'door', hero: ['temple_front', 'classical'], skyline: 'classical', house: 'adobe', light: ['fire', 'brazier'], props: ['altar', 'throne'], mtn: 'peaks', deco: ['statue', 'robed'], ride: ['cart', 'cart'], colon: 'round' }),
  western: K({ sky: 'dusk', cel: ['sun', 'setting'], tree: 'cactus', tree2: 'dead', ground: 'dirt', floor: 'planks', tex: 'wood', feat: 'panels', ceil: 'beams', open: 'door', hero: ['house', 'townhouse'], skyline: 'industrial', house: 'shack', light: ['fire', 'campfire'], props: ['bar_counter', 'barrels'], mtn: 'mesa', deco: ['sign', 'hanging_sign'], ride: ['cart', 'wagon'], colon: 'square' }),
  'sci-fi': K({ sky: 'night', cel: ['planet', 'ringed'], tree: 'giant_mushroom', tree2: 'cactus', ground: 'rock', floor: 'grate', tex: 'metal_plate', feat: 'bulkhead', ceil: 'girders', open: 'viewport', hero: ['dome', 'habitat'], skyline: 'future', house: 'hab', light: ['lamp_post', 'neon_pole'], props: ['console', 'machinery'], mtn: 'spires', deco: ['tower', 'pylon'], ride: ['vehicle', 'hover'], colon: 'metal' }),
  cyberpunk: K({ sky: 'night', cel: ['moon', 'half'], tree: 'palm', tree2: 'dead', ground: 'dirt', floor: 'metal_deck', tex: 'glass', feat: 'pipes', ceil: 'pipes', open: 'window', hero: ['skyline', 'future'], skyline: 'future', house: 'townhouse', light: ['lamp_post', 'neon_pole'], props: ['console', 'crates'], mtn: 'ridge', deco: ['sign', 'neon_sign'], ride: ['vehicle', 'hover'], colon: 'metal', weather: 'rain' }),
  'post-apocalyptic': K({ sky: 'smoke', cel: ['sun', 'disc'], tree: 'dead', tree2: 'cactus', ground: 'ash', floor: 'packed_earth', tex: 'brick', feat: 'torn', ceil: 'girders', open: 'window', hero: ['skyline', 'ruined'], skyline: 'ruined', house: 'shack', light: ['fire', 'campfire'], props: ['barrels', 'crates'], mtn: 'hills', deco: ['sign', 'billboard'], ride: ['vehicle', 'truck'], colon: 'broken', weather: 'ash_fall', ruin: true }),
  steampunk: K({ sky: 'dusk', cel: ['sun', 'disc'], tree: 'broadleaf', tree2: 'conifer', ground: 'dirt', floor: 'planks', tex: 'brick', feat: 'pipes', ceil: 'girders', open: 'great_window', hero: ['airship', 'dirigible'], skyline: 'industrial', house: 'townhouse', light: ['lamp_post', 'gas_lamp'], props: ['machinery', 'workbench'], mtn: 'hills', deco: ['sign', 'hanging_sign'], ride: ['vehicle', 'tram'], colon: 'metal' }),
  modern: K({ sky: 'day', cel: ['sun', 'disc'], tree: 'broadleaf', tree2: 'birch', ground: 'grass', floor: 'carpet', tex: 'plaster', feat: 'windows', ceil: 'flat', open: 'window', hero: ['skyline', 'modern'], skyline: 'modern', house: 'townhouse', light: ['lamp_post', 'street_light'], props: ['table', 'bench'], mtn: 'hills', deco: ['sign', 'billboard'], ride: ['vehicle', 'car'], colon: 'square' }),
  noir: K({ sky: 'overcast', cel: ['moon', 'full'], tree: 'dead', tree2: 'broadleaf', ground: 'mud', floor: 'planks', tex: 'brick', feat: 'windows', ceil: 'flat', open: 'window', hero: ['skyline', 'modern'], skyline: 'modern', house: 'townhouse', light: ['lamp_post', 'street_light'], props: ['table', 'bookshelf'], mtn: 'hills', deco: ['sign', 'neon_sign'], ride: ['vehicle', 'car'], colon: 'square', weather: 'rain' }),
  nautical: K({ sky: 'day', cel: ['sun', 'disc'], tree: 'palm', tree2: 'broadleaf', ground: 'sand', floor: 'planks', tex: 'wood', feat: 'panels', ceil: 'beams', open: 'window', hero: ['ship', 'galleon'], skyline: 'medieval', house: 'cottage', light: ['lamp_post', 'lantern_pole'], props: ['barrels', 'chest'], mtn: 'hills', deco: ['banner', 'flag'], ride: ['ship', 'rowboat'], colon: 'round' }),
  'cosmic-horror': K({ sky: 'twilight', cel: ['planet', 'storm_giant'], tree: 'dead', tree2: 'kelp', ground: 'mud', floor: 'mosaic', tex: 'cyclopean', feat: 'arcade', ceil: 'rock', open: 'portal', hero: ['obelisk', 'monolith'], skyline: 'organic', house: 'hut', light: ['crystal', 'cluster'], props: ['altar', 'cauldron'], mtn: 'spires', deco: ['statue', 'idol'], ride: ['chains', 'hanging'], colon: 'twisted' }),
  'gothic-horror': K({ sky: 'night', cel: ['moon', 'full'], tree: 'dead', tree2: 'conifer', ground: 'mud', floor: 'flagstone', tex: 'ashlar', feat: 'windows', ceil: 'vault', open: 'great_window', hero: ['castle', 'fortress'], skyline: 'medieval', house: 'townhouse', light: ['fire', 'candles'], props: ['sarcophagus', 'bookshelf'], mtn: 'ridge', deco: ['gravestone', 'mixed'], ride: ['cart', 'wagon'], colon: 'square' }),
  solarpunk: K({ sky: 'day', cel: ['sun', 'disc'], tree: 'broadleaf', tree2: 'willow', ground: 'grass', floor: 'planks', tex: 'root_woven', feat: 'windows', ceil: 'dome_oculus', open: 'great_window', hero: ['dome', 'habitat'], skyline: 'organic', house: 'hab', light: ['lamp_post', 'lantern_pole'], props: ['workbench', 'table'], mtn: 'hills', deco: ['tower', 'pylon'], ride: ['vehicle', 'tram'], colon: 'round' }),
  dieselpunk: K({ sky: 'overcast', cel: ['sun', 'disc'], tree: 'dead', tree2: 'conifer', ground: 'dirt', floor: 'metal_deck', tex: 'metal_plate', feat: 'pipes', ceil: 'girders', open: 'window', hero: ['tower', 'square'], skyline: 'industrial', house: 'townhouse', light: ['lamp_post', 'street_light'], props: ['machinery', 'console'], mtn: 'ridge', deco: ['banner', 'hanging'], ride: ['vehicle', 'truck'], colon: 'metal' }),
  underwater: K({ sky: 'underwater', cel: ['sun', 'disc'], tree: 'kelp', tree2: 'coral', ground: 'seabed', floor: 'sand', tex: 'sandstone_block', feat: 'arcade', ceil: 'rock', open: 'viewport', hero: ['dome', 'habitat'], skyline: 'organic', house: 'hab', light: ['crystal', 'cluster'], props: ['chest', 'globe'], mtn: 'ridge', deco: ['ship', 'wreck'], ride: ['ship', 'submarine'], colon: 'round', weather: 'bubbles' }),
  prehistoric: K({ sky: 'dawn', cel: ['sun', 'disc'], tree: 'baobab', tree2: 'palm', ground: 'grass', floor: 'packed_earth', tex: 'rough_hewn', feat: 'cave', ceil: 'rock', open: 'cave_mouth', hero: ['rocks', 'standing_stones'], skyline: 'organic', house: 'hut', light: ['fire', 'campfire'], props: ['cauldron', 'chest'], mtn: 'volcano', deco: ['bones', 'skulls'], ride: ['cart', 'barrow'], colon: 'bone' }),
  'desert-fantasy': K({ sky: 'day', cel: ['sun', 'disc'], tree: 'palm', tree2: 'cypress', ground: 'sand', floor: 'mosaic', tex: 'sandstone_block', feat: 'arcade', ceil: 'dome_oculus', open: 'arch', hero: ['dome', 'onion'], skyline: 'desert_town', house: 'adobe', light: ['fire', 'brazier'], props: ['chest', 'table'], mtn: 'mesa', deco: ['tower', 'minaret'], ride: ['market_stall', 'awning'], colon: 'round' }),
};
// ---------- archetypes: default camera, light, room and a part recipe built from the genre kit ----------
const pt = (kind, variant, o = {}) => ({ kind, variant, ...o });
const NEAR_HERO = { rocks: 14, boulder: 18, crystal: 26, statue: 45, gravestone: 18, ship: 110, vehicle: 30, cart: 24, market_stall: 30, lamp_post: 18, fire: 16, furniture: 14, house: 95, obelisk: 60 };
const hero = (k, o = {}) => pt(k.hero[0], k.hero[1], { role: 'subject', ...o, ...(NEAR_HERO[k.hero[0]] && (o.distance ?? 0) > NEAR_HERO[k.hero[0]] ? { distance: NEAR_HERO[k.hero[0]] } : {}) });
const room = (k, R, extra = []) => [pt('floor', R.floor ?? k.floor, { distance: R.d + 2, ...(R.floorState ? { state: R.floorState } : {}) }), pt('back_wall', R.open ?? k.open, { material: 'stone', texture: R.tex ?? k.tex, ...(R.subject ? { role: 'subject', size: R.size ?? 2 } : {}) }), pt('side_walls', R.feat ?? k.feat, { material: 'stone', texture: R.tex ?? k.tex }), pt('ceiling', R.ceil ?? k.ceil, { material: 'stone' }), ...extra];
const outdoor = (k, o = {}) => [pt('sky', o.sky ?? k.sky), ...(o.stars ? [pt('stars', 'field')] : []), pt(k.cel[0], k.cel[1], { x: o.celX ?? .72, y: o.celY ?? .2, role: 'detail' }), pt('cloud', o.cloud ?? 'cumulus', { x: .3, y: .22, width: .5, count: 3 }), pt('mountains', k.mtn, { distance: 2500, size: 300 }), pt('haze', 'horizon', { distance: 1900, size: .06, count: 5 }), pt('mountains', k.mtn === 'mesa' || k.mtn === 'volcano' ? 'mesa' : 'hills', { distance: 1000, size: 70, x: .35, width: 1.3, material: 'far' }), pt('haze', 'horizon', { distance: 700, size: .035, count: 4 }), pt('ground', o.ground ?? k.ground)];
const ARCHETYPES = {
  interior_nave: { camera: { projection: 'one_point', eye: 'standing', horizon: .56, vanish: .5, lens: 'wide' }, light: { kind: 'backlight', x: .5, y: .42 }, room: { w: 12, h: 14, d: 36 },
    parts: k => [pt('sky', k.ruin ? 'dusk' : k.sky), ...(k.ruin ? [pt('cloud', 'smoke', { x: .55, y: .2, width: .8, count: 4 }), pt('cloud', 'smoke', { x: .3, y: .06, width: .7, count: 3, seed: 9 })] : []),
      ...room(k, { ceil: k.ruin ? 'broken' : undefined, floorState: k.ruin ? 'cracked' : undefined }, [pt('colonnade', k.colon, { width: 3.8, size: .8, ...(k.ruin ? { state: 'ruined' } : {}) }), pt('stairs', 'dais', { distance: 28, size: 1.2, width: 5 }),
        pt('furniture', k.props[0], { role: 'subject', distance: 24, width: 5.5, size: 3, y: 1.2 }), pt('light_rays', 'shafts', { x: .5, y: .42, count: 5, size: .7 }), pt('fire', k.light[0] === 'fire' ? k.light[1] : 'brazier', { distance: 14, x: .32, count: 2, width: 12 }),
        pt('rubble', 'stone', { distance: 5, x: .2, width: 4, size: .6, count: k.ruin ? 18 : 6 }), ...(k.ruin ? [pt('rubble', 'stone', { distance: 8, x: .8, width: 4, size: .5, count: 12 }), pt('column', 'broken', { distance: 3.5, x: .05, size: 3.5 }), pt('rain', 'embers', { count: 2 })] : [])])] },
  interior_hall_two_point: { camera: { projection: 'two_point', eye: 'standing', horizon: .55, vanish: .45, lens: 'wide', yaw: 32 }, light: { kind: 'window', x: .7, y: .35 }, room: { w: 16, h: 9, d: 28 },
    parts: k => [pt('sky', k.sky), ...room(k, {}, [pt('furniture', k.props[0], { role: 'subject', distance: 10, x: .55, width: 3, size: 1.8 }), pt('furniture', k.props[1], { distance: 8, x: .3, width: 1.5 }), pt(k.light[0], k.light[1], { distance: 9, x: .75 })])] },
  interior_corner: { camera: { projection: 'two_point', eye: 'standing', horizon: .52, vanish: .55, lens: 'normal', yaw: 40 }, light: { kind: 'torch', x: .3, y: .45 }, room: { w: 10, h: 7, d: 14, cx: 2 },
    parts: k => [pt('sky', k.sky), ...room(k, { open: 'window' }, [pt('furniture', k.props[0], { role: 'subject', distance: 7, x: .5, width: 2 }), pt('furniture', 'crates', { distance: 6, x: .2, count: 3, size: .8 }), pt('fire', 'torch', { distance: 6, x: .25, y: 1.8 })])] },
  interior_low_angle: { camera: { projection: 'three_point', eye: 'low', horizon: .78, vanish: .5, lens: 'ultra_wide', tilt: -.25 }, light: { kind: 'window', x: .5, y: .2 }, room: { w: 14, h: 18, d: 26 },
    parts: k => [pt('sky', k.sky), ...room(k, { ceil: 'vault' }, [pt('colonnade', k.colon, { width: 5, size: .7 }), pt('statue', 'robed', { role: 'subject', distance: 16, size: 7 }), pt('light_rays', 'shafts', { x: .5, y: .1 })])] },
  interior_high_angle: { camera: { projection: 'three_point', eye: 'high', horizon: .12, vanish: .5, lens: 'wide', tilt: .25 }, light: { kind: 'lamp', x: .5, y: .3 }, room: { w: 14, h: 24, d: 22 },
    parts: k => [pt('sky', k.sky), ...room(k, { ceil: 'flat' }, [pt('furniture', k.props[0], { role: 'subject', distance: 17, width: 4, size: 2, count: 5 }), pt('furniture', k.props[1], { distance: 18, x: .3, width: 2 }), pt(k.light[0], k.light[1], { distance: 22, x: .7, count: 2 })])] },
  interior_window_view: { camera: { projection: 'one_point', eye: 'standing', horizon: .5, vanish: .5, lens: 'normal' }, light: { kind: 'window', x: .5, y: .4 }, room: { w: 8, h: 6, d: 7, open: 'great_window' },
    parts: k => k.open === 'viewport' ? [pt('sky', 'void'), pt('stars', 'milky_way'), pt('nebula', 'veil'), pt('planet', 'banded', { role: 'subject', x: .56, y: .5, size: .34 }), pt('moon', 'crescent', { x: .2, y: .25, size: .04 }),
        ...room(k, { open: 'viewport', feat: 'bulkhead', ceil: 'girders' }, [pt('furniture', 'console', { distance: 3.2, x: .38, width: 1.2, size: .8 }), pt('furniture', 'telescope', { distance: 4.5, x: .82, size: 1.6 })])]
      : [...outdoor(k, { celX: .5, celY: .3 }).filter(q => q.kind !== 'ground'), pt('skyline', k.skyline, { distance: 600, count: 18 }), ...room(k, { open: 'great_window', subject: true, size: 5.4, tex: k.tex === 'glass' ? 'metal_plate' : undefined }, [pt('furniture', k.props[0], { distance: 3.4, x: .22, width: 1.1, size: .9 }), pt('curtain', 'drapes', { width: .14 })])] },
  interior_cutaway: { camera: { projection: 'two_point', eye: 'standing', horizon: .62, vanish: .48, lens: 'wide', yaw: 22 }, light: { kind: 'lamp', x: .35, y: .3 }, room: { w: 7, h: 3.6, d: 7 },
    parts: k => [pt('sky', 'vignette'), ...room(k, {}, [pt('furniture', 'rug', { distance: 4.2, width: 3.2 }), pt('furniture', 'bookshelf', { distance: 5.2, x: .62, width: 1.8, size: 1.1 }), pt('furniture', ['barrels', 'crates'].includes(k.props[0]) ? 'workbench' : k.props[0], { role: 'subject', distance: 3.6, x: .5, width: 2.4, size: 1.6 }),
      pt('furniture', k.props[1], { distance: 4.5, x: .36, width: 1.3 }), pt('furniture', 'barrels', { distance: 5.4, x: .3, count: 3, size: .9 }), pt('furniture', 'stool', { distance: 3.2, x: .62, width: .6, count: 2 }), pt('furniture', 'hanging_lamp', { distance: 3.8, x: .5, width: .7, y: 3 })])] },
  corridor: { camera: { projection: 'one_point', eye: 'standing', horizon: .5, vanish: .5, lens: 'wide' }, light: { kind: 'torch', x: .5, y: .45 }, room: { w: 4, h: 5, d: 40, open: 'door' },
    parts: k => [pt('sky', k.sky), ...room(k, { ceil: k.ceil === 'vault' ? 'vault' : 'beams', open: 'door', subject: true }, [pt('fire', 'torch', { distance: 6, x: .2, count: 4, width: 7, y: 2.2 }), pt('chains', 'hanging', { count: 2, x: .8, width: .1 })])] },
  stairwell: { camera: { projection: 'three_point', eye: 'low', horizon: .7, vanish: .5, lens: 'wide', tilt: -.2 }, light: { kind: 'window', x: .5, y: .25 }, room: { w: 7, h: 16, d: 18 },
    parts: k => [pt('sky', k.sky), ...room(k, { open: 'window' }, [pt('stairs', 'grand', { role: 'subject', distance: 4, size: 6, width: 3.5, count: 14 })])] },
  crypt_vault: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'torch', x: .5, y: .5 }, room: { w: 8, h: 5, d: 22 },
    parts: k => [pt('sky', 'night'), ...room(k, { ceil: 'vault', feat: 'pilasters', open: 'none' }, [pt('furniture', 'sarcophagus', { role: 'subject', distance: 12, width: 2.2 }), pt('fire', 'candles', { distance: 11, count: 6 }), pt('bones', 'scattered', { distance: 5, width: 6 }), pt('chains', 'draped', { width: .9, size: .2 })])] },
  throne_room: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'window', x: .5, y: .3 }, room: { w: 14, h: 12, d: 30, open: 'throne_alcove' },
    parts: k => [pt('sky', k.sky), ...room(k, {}, [pt('colonnade', k.colon, { width: 5 }), pt('stairs', 'dais', { distance: 23, size: 1.5, width: 6, count: 3 }), pt('furniture', 'throne', { role: 'subject', distance: 25.6, y: 1.5, width: 2.4, size: 1.7 }), pt('banner', 'hanging', { distance: 29, count: 2, width: 7, y: 9, size: 5 }), pt('fire', 'brazier', { distance: 21, x: .36 }), pt('fire', 'brazier', { distance: 21, x: .64 })])] },
  workshop: { camera: { projection: 'two_point', eye: 'standing', horizon: .52, vanish: .5, lens: 'wide', yaw: 25 }, light: { kind: 'lamp', x: .55, y: .35 }, room: { w: 12, h: 6, d: 14 },
    parts: k => [pt('sky', k.sky), ...room(k, { feat: 'shelves', ceil: 'beams' }, [pt('furniture', 'workbench', { role: 'subject', distance: 7, width: 2.6 }), pt('furniture', 'machinery', { distance: 11, x: .7, width: 1.6 }), pt('furniture', 'crates', { distance: 6, x: .2, count: 4 })])] },
  library: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'window', x: .5, y: .35 }, room: { w: 10, h: 9, d: 24, open: 'great_window' },
    parts: k => [pt('sky', k.sky), ...room(k, { feat: 'shelves' }, [pt('furniture', 'rug', { distance: 9, width: 4 }), pt('furniture', 'bookshelf', { distance: 17, x: .3, width: 2.2, size: 1.3, yaw: 90 }), pt('furniture', 'bookshelf', { distance: 17, x: .7, width: 2.2, size: 1.3, yaw: -90 }),
      pt('furniture', 'table', { distance: 13, width: 2.8 }), pt('furniture', 'table', { distance: 8, x: .38, width: 2.2 }), pt('furniture', 'lectern', { distance: 11, x: .66, size: 1.1 }),
      pt('furniture', 'chandelier', { distance: 12, width: 1.6, y: 6.2 }), pt('furniture', 'chandelier', { distance: 7, x: .5, width: 1.2, y: 6.6 }),
      pt('furniture', 'globe', { role: 'subject', distance: 5, x: .7, width: 1.6, size: 1.2 }), pt('furniture', 'book_stack', { distance: 4, x: .25, width: .6, count: 3 }), pt('furniture', 'stool', { distance: 7, x: .3, width: .7, count: 2 }), pt('fire', 'candles', { distance: 13, count: 4 })])] },
  tavern: { camera: { projection: 'two_point', eye: 'standing', horizon: .53, vanish: .5, lens: 'wide', yaw: 22 }, light: { kind: 'torch', x: .32, y: .62 }, room: { w: 12, h: 5, d: 16, open: 'door' },
    parts: k => [pt('sky', 'night'), ...room(k, { feat: 'panels', ceil: 'beams', open: 'door' }, [pt('furniture', 'fireplace', { distance: 14, x: .3, width: 2.4, size: 1.6 }), pt('furniture', 'bar_counter', { role: 'subject', distance: 10, x: .62, width: 3 }), pt('furniture', 'barrels', { distance: 12, x: .86, count: 5 }),
      pt('furniture', 'stool', { distance: 9, x: .6, width: 1.4, count: 3 }), pt('furniture', 'table', { distance: 7, x: .3, width: 1.6 }), pt('furniture', 'stool', { distance: 6.4, x: .3, width: .8, count: 2 }), pt('furniture', 'table', { distance: 4.5, x: .72, width: 1.4 }),
      pt('furniture', 'hanging_lamp', { distance: 8, x: .45, width: 1.2, y: 3.4 }), pt('furniture', 'hanging_lamp', { distance: 5, x: .7, width: 1.2, y: 3.6 }), pt('furniture', 'crates', { distance: 13, x: .95, count: 2 }), pt('fire', 'candles', { distance: 7, x: .3, count: 3 })])] },
  ship_deck: { camera: { projection: 'one_point', eye: 'standing', horizon: .48, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .7, y: .25 },
    parts: k => [pt('sky', k.sky === 'underwater' ? 'day' : k.sky), pt('cloud', 'cumulus', { count: 4, y: .2 }), pt('sea', 'waves'), pt('floor', 'planks', { distance: 26 }), pt('ship', 'galleon', { distance: 160, x: .8, size: 14 }), pt('furniture', 'barrels', { distance: 6, x: .2, count: 3 }), pt('tower', 'round', { role: 'subject', distance: 14, x: .5, size: 20, width: .6, material: 'wood', texture: 'wood' }), pt('banner', 'flag', { distance: 14, x: .5, size: 21, y: 0 }), pt('fence', 'rail', { distance: 3, width: 14, facing: 'along', x: .05 }), pt('fence', 'rail', { distance: 3, width: 14, facing: 'along', x: .95 })] },
  cockpit_bridge: { camera: { projection: 'one_point', eye: 'standing', horizon: .5, vanish: .5, lens: 'wide' }, light: { kind: 'backlight', x: .58, y: .45 }, room: { w: 10, h: 5, d: 6, open: 'viewport' },
    parts: k => [pt('sky', 'night'), pt('stars', 'milky_way'), pt('planet', 'banded', { x: .58, y: .5, size: .42, role: 'subject' }), pt('moon', 'crescent', { x: .22, y: .3, size: .03 }), ...room(k, { open: 'viewport', feat: 'bulkhead', ceil: 'pipes' }, [pt('furniture', 'console', { distance: 6, x: .5, width: 1.6, size: 1.1 }), pt('furniture', 'console', { distance: 3.6, x: .14, width: .9, size: 1 }), pt('furniture', 'console', { distance: 3.6, x: .86, width: .9, size: 1 })])] },
  open_landscape: { camera: { projection: 'one_point', eye: 'standing', horizon: .6, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .7, y: .25 },
    parts: k => [...outdoor(k), pt('mountains', 'hills', { distance: 600, size: 60 }), pt('tree', k.tree2, { distance: 120, count: 9, width: 160, size: 14 }), pt('road', 'dirt', { x: .5 }), pt('tree', k.tree, { role: 'subject', distance: 14, x: .3, size: 9 }), pt('grass', 'tufts', { distance: 3, width: 18 }), pt('rocks', 'boulders', { distance: 6, x: .75, count: 3 })] },
  landscape_hero_building: { camera: { projection: 'two_point', eye: 'low', horizon: .66, vanish: .5, lens: 'normal', yaw: 30 }, light: { kind: 'sun', x: .25, y: .25 },
    parts: k => [...outdoor(k, { celX: .25 }), pt('tree', k.tree2, { distance: 260, count: 10, width: 300, size: 16 }), hero(k, { distance: 140, x: .55 }), pt('road', 'cobble', { x: .5 }), pt('tree', k.tree, { distance: 18, x: .12, size: 10 }), pt('bush', 'shrub', { distance: 8, x: .85, count: 3 })] },
  ruins_field: { camera: { projection: 'one_point', eye: 'standing', horizon: .62, vanish: .45, lens: 'normal' }, light: { kind: 'sun', x: .8, y: .3 },
    parts: k => [...outdoor(k), pt('temple_front', 'ruined', { role: 'subject', distance: 60, x: .45 }), pt('column', 'broken', { distance: 16, x: .2, size: 6 }), pt('column', 'round', { distance: 22, x: .78, size: 7 }), pt('rubble', 'stone', { distance: 10, width: 16, count: 30 }), pt('statue', 'colossus_head', { distance: 9, x: .82, size: 3 }), pt('statue', k.ruin ? 'sphinx' : 'lion', { distance: 26, x: .14, size: 3.2 }), pt('grass', 'dry', { distance: 3, width: 20 })] },
  desert_dunes: { camera: { projection: 'one_point', eye: 'standing', horizon: .58, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .3, y: .2 },
    parts: k => [...outdoor(k, { ground: 'sand', cloud: 'cumulus', celX: .84, celY: .24 }), ...(k.ruin ? [pt('planet', 'rocky', { x: .1, y: .16, size: .09 }), pt('flyers', 'dragons', { x: .3, y: .14, count: 3, width: .6, size: .22 })] : [pt('flyers', 'birds', { x: .35, y: .2, count: 5 })]),
      pt('mountains', 'peaks', { distance: 1400, size: 420, width: 5000, material: 'far' }), pt('dunes', 'crescent', { distance: 320, size: 2.5 }),
      pt(k.hero[0] === 'ziggurat' ? 'ziggurat' : 'pyramid', k.hero[0] === 'ziggurat' ? 'citadel' : 'stepped', { role: 'subject', distance: 175, x: .5, size: 46, width: 120 }), pt('dunes', 'rippled', { distance: 60, size: 1.1, count: 5 }),
      pt('column', 'broken', { distance: 22, x: .16, size: 7 }), pt('column', 'broken', { distance: 30, x: .78, size: 6 }), pt('column', 'broken', { distance: 16, x: .9, size: 5 }),
      pt('bones', 'ribcage', { distance: 11, x: .3, size: 2.4 }), ...(k.ruin ? [pt('rubble', 'stone', { distance: 7, x: .7, width: 5, count: 8 })] : [pt('tree', 'palm', { distance: 30, x: .85, count: 3, width: 8 })])] },
  mountain_pass: { camera: { projection: 'one_point', eye: 'raised', horizon: .5, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .6, y: .2 },
    parts: k => [...outdoor(k, { ground: 'rock' }), pt('mountains', 'peaks', { distance: 900, size: 500, state: 'snowy' }), pt('mountains', 'ridge', { distance: 220, size: 90, x: .15 }), pt('road', 'dirt', { x: .5 }), pt('tower', 'square', { role: 'subject', distance: 80, x: .62, size: 22, width: 7 }), pt('tree', 'conifer', { distance: 40, x: .2, count: 8, width: 30, size: 12, state: 'snowy' }), pt('rocks', 'scree', { distance: 8, x: .8, count: 6 })] },
  coast_sea: { camera: { projection: 'one_point', eye: 'standing', horizon: .5, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .62, y: .3 },
    parts: k => [pt('sky', k.sky === 'underwater' ? 'day' : k.sky), pt(k.cel[0], k.cel[1], { x: .62, y: .3 }), pt('cloud', 'cumulus', { count: 4, y: .2 }), pt('sea', 'waves', { distance: 25 }), pt('ground', 'sand', { distance: 25 }), pt('tower', 'lighthouse', { role: 'subject', distance: 120, x: .78, size: 26, width: 5 }), pt('ship', 'galleon', { distance: 300, x: .35, size: 18 }), pt('rocks', 'boulders', { distance: 12, x: .15, count: 4 }), pt('tree', 'palm', { distance: 10, x: .9, size: 7 })] },
  open_ocean: { camera: { projection: 'one_point', eye: 'low', horizon: .52, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .4, y: .35 },
    parts: k => [pt('sky', k.sky === 'underwater' ? 'storm' : k.sky), pt('sun', 'disc', { x: .2, y: .3, size: .06 }), pt('cloud', 'towering', { x: .84, y: .33, count: 1, width: .28 }), pt('cloud', 'stratus', { x: .3, y: .12, width: .4 }), pt('flyers', 'gulls', { x: .32, y: .3, count: 6, width: .3 }), pt('mountains', 'hills', { distance: 4000, size: 45, x: .82, width: .35 }), pt('sea', 'stormy'), pt('ship', 'galleon', { distance: 700, x: .12, size: 18, width: 34, seed: 2 }), pt('ship', k.hero[0] === 'ship' ? k.hero[1] : 'galleon', { role: 'subject', distance: 90, x: .5, size: 18, width: 34 }), pt('rain', k.weather === 'rain' ? 'rain' : 'rain', { count: 2 })] },
  river_valley: { camera: { projection: 'one_point', eye: 'raised', horizon: .45, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .5, y: .2 },
    parts: k => [...outdoor(k, { celX: .5 }), pt('mountains', 'hills', { distance: 500, size: 80 }), pt('river', 'river', { x: .5 }), pt('bridge', 'stone_arch', { role: 'subject', distance: 90, x: .5, width: 50, size: 8 }), pt('tree', k.tree, { distance: 40, x: .08, count: 5, width: 14 }), pt('tree', k.tree2, { distance: 34, x: .92, count: 4, width: 14 }), pt('house', k.house, { distance: 150, x: .65 })] },
  forest_edge: { camera: { projection: 'one_point', eye: 'standing', horizon: .6, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .65, y: .22 },
    parts: k => [...outdoor(k), pt('tree', 'conifer', { distance: 180, count: 22, width: 260, size: 16 }), pt('tree', k.tree, { distance: 60, x: .3, count: 7, width: 60, size: 13 }), pt('house', k.house, { role: 'subject', distance: 40, x: .62 }), pt('fence', 'rail', { distance: 22, x: .62, width: 16 }), pt('bush', 'flowering', { distance: 8, x: .2, count: 4 }), pt('grass', 'flowers', { distance: 3, width: 20 })] },
  forest_interior: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'backlight', x: .5, y: .35 },
    parts: k => [pt('sky', 'dawn'), pt('haze', 'mist', { y: .55 }), pt('ground', 'moss'), pt('tree', 'conifer', { distance: 70, count: 30, width: 90, size: 20 }), pt('tree', k.tree === 'palm' ? 'broadleaf' : k.tree, { distance: 25, count: 10, width: 30, size: 15 }), pt('tree', 'broadleaf', { role: 'subject', distance: 12, x: .5, size: 13 }), pt('light_rays', 'god_rays', { x: .5, y: .1 }), pt('bush', 'fern', { distance: 4, x: .2, count: 5 }), pt('vines', 'hanging', { x: .1, width: .2 })] },
  jungle: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .5, y: .2 },
    parts: k => [pt('sky', 'day'), pt('haze', 'mist'), pt('ground', 'moss'), pt('temple_front', 'jungle', { role: 'subject', distance: 50, x: .5, state: 'overgrown' }), pt('tree', 'palm', { distance: 30, count: 9, width: 50, size: 14 }), pt('tree', 'broadleaf', { distance: 14, x: .1, size: 14 }), pt('bush', 'fern', { distance: 5, count: 8, width: 12 }), pt('vines', 'hanging', { count: 14, width: 1 })] },
  swamp: { camera: { projection: 'one_point', eye: 'low', horizon: .55, vanish: .5, lens: 'normal' }, light: { kind: 'moon', x: .7, y: .2 },
    parts: k => [pt('sky', 'twilight'), pt('moon', 'full', { x: .7, y: .2 }), pt('haze', 'fog_bank', { y: .55 }), pt('ground', 'mud'), pt('lake', 'pond', { distance: 12, width: 60 }), pt('tree', 'willow', { role: 'subject', distance: 30, x: .4, size: 12 }), pt('tree', 'dead', { distance: 50, x: .75, count: 4, width: 30 }), pt('house', 'hut', { distance: 60, x: .8 }), pt('grass', 'reeds', { distance: 4, width: 16 })] },
  tundra: { camera: { projection: 'one_point', eye: 'standing', horizon: .6, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .3, y: .45 },
    parts: k => [pt('sky', 'twilight'), pt('aurora', 'curtain'), pt('mountains', 'peaks', { distance: 2000, size: 300, state: 'snowy' }), pt('ground', 'snow'), pt('lake', 'lake', { variant: 'lake', distance: 200, width: 400, state: 'frozen' }), pt('tree', 'conifer', { distance: 60, x: .7, count: 6, width: 30, state: 'snowy' }), pt('house', 'longhouse', { role: 'subject', distance: 30, x: .35 }), pt('rain', 'snow')] },
  volcanic: { camera: { projection: 'one_point', eye: 'standing', horizon: .58, vanish: .5, lens: 'wide' }, light: { kind: 'glow', x: .5, y: .3 },
    parts: k => [pt('sky', 'smoke'), pt('cloud', 'ash', { count: 3 }), pt('mountains', 'volcano', { role: 'subject', distance: 1500, size: 400 }), pt('ground', 'lava_field'), pt('river', 'lava_river', { x: .5 }), pt('rocks', 'crystal_rocks', { distance: 10, x: .2, count: 3 }), pt('rain', 'embers')] },
  cave_mouth_view: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'backlight', x: .5, y: .4 },
    parts: k => [...outdoor(k, { celX: .5, celY: .35 }), hero(k, { distance: 110, x: .5, size: k.hero[0] === 'rocks' ? 3.2 : undefined }), pt('tree', k.tree, { distance: 60, x: .3, count: 4, width: 30 }), pt('cave_frame', 'cave', { width: .4, size: .42 }), pt('rocks', 'mossy', { distance: 4, x: .2, count: 3 })] },
  cavern_interior: { camera: { projection: 'one_point', eye: 'standing', horizon: .5, vanish: .5, lens: 'wide' }, light: { kind: 'glow', x: .5, y: .45 }, room: { w: 26, h: 18, d: 50 },
    parts: k => [pt('sky', 'void'), ...room(k, { open: 'cave_mouth', feat: 'cave', ceil: 'rock', floor: 'packed_earth' }).map(q => ({ ...q, texture: 'rough_hewn' })), pt('lake', 'pool', { distance: 24, width: 14 }), pt('rocks', 'stalagmites', { distance: 14, x: .2, width: 8, count: 6, size: 1.6 }), pt('rocks', 'stalagmites', { distance: 12, x: .82, width: 8, count: 5, size: 1.8 }), pt('rocks', 'stalagmites', { distance: 34, x: .5, width: 20, count: 9, size: 2.4 }), pt('crystal', 'cluster', { role: 'subject', distance: 18, x: .5, size: 3 }), pt('rocks', 'crystal_rocks', { distance: 9, x: .2, count: 3 }), pt('rocks', 'boulders', { distance: 7, x: .8, count: 3 }), pt('cave_frame', 'cave', { width: .62, size: .62 })] },
  underground_lake: { camera: { projection: 'one_point', eye: 'low', horizon: .52, vanish: .5, lens: 'wide' }, light: { kind: 'glow', x: .5, y: .4 }, room: { w: 40, h: 22, d: 80 },
    parts: k => [pt('sky', 'void'), ...room(k, { open: 'none', feat: 'cave', ceil: 'rock' }).map(q => ({ ...q, texture: 'rough_hewn' })), pt('lake', 'lake', { distance: 4, width: 80 }), pt('crystal', 'spire', { role: 'subject', distance: 45, x: .5, size: 6 }), pt('ship', 'rowboat', { distance: 16, x: .35, size: 2, width: 3 }), pt('cave_frame', 'crystal_cave', { width: .5, size: .5 })] },
  underwater_reef: { camera: { projection: 'one_point', eye: 'low', horizon: .5, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .5, y: .05 },
    parts: k => [pt('sky', 'underwater'), pt('light_rays', 'shafts', { x: .5, y: 0 }), pt('ground', 'seabed'), pt('tree', 'coral', { distance: 30, count: 8, width: 40, size: 3 }), pt('ship', 'wreck', { role: 'subject', distance: 45, x: .55, size: 10, width: 30 }), pt('tree', 'kelp', { distance: 10, x: .15, count: 4, width: 4, size: 8 }), pt('rocks', 'mossy', { distance: 8, x: .8, count: 3 }), pt('rain', 'bubbles')] },
  underwater_trench: { camera: { projection: 'three_point', eye: 'raised', horizon: .4, vanish: .5, lens: 'wide', tilt: .15 }, light: { kind: 'glow', x: .5, y: .55 },
    parts: k => [pt('sky', 'underwater'), pt('light_rays', 'shafts', { x: .5, y: 0 }), pt('ground', 'seabed'), pt('mountains', 'spires', { distance: 60, size: 60, x: .08, width: .4 }), pt('mountains', 'spires', { distance: 60, size: 60, x: .92, width: .4 }), pt('dome', 'habitat', { role: 'subject', distance: 50, x: .5, size: 9, width: 18 }), pt('crystal', 'cluster', { distance: 40, x: .3, count: 3, width: 6 }), pt('rain', 'bubbles')] },
  city_skyline: { camera: { projection: 'one_point', eye: 'raised', horizon: .6, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .5, y: .45 },
    parts: k => [pt('sky', k.sky === 'day' ? 'dusk' : k.sky), ...(k.sky === 'night' ? [pt('stars', 'field')] : []), pt(k.cel[0], k.cel[1], { x: .72, y: .22 }), pt('cloud', 'stratus', { y: .3, count: 3 }), pt('haze', 'smog', { y: .55 }),
      pt('skyline', k.skyline, { distance: 2200, size: 260, width: 4200, seed: 3 }), pt('skyline', k.skyline, { distance: 1100, size: 200, width: 2200, seed: 5 }), pt('skyline', k.skyline, { role: 'subject', distance: 480, size: 150, width: 1000, seed: 7 }),
      pt('sea', 'calm', { distance: 0 }), ...(k.ride[0] === 'vehicle' ? [pt('flyers', 'drones', { x: .4, y: .3, count: 5, width: .6 })] : [])] },
  city_street: { camera: { projection: 'two_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide', yaw: 0 }, light: { kind: 'sun', x: .5, y: .3 },
    parts: k => [pt('sky', k.sky), pt('road', 'cobble', { x: .5 }), pt('ground', k.ground), pt('skyline', k.skyline, { distance: 400, count: 20 }), pt('house', k.house, { distance: 30, x: .1, size: 12, width: 10 }), pt('house', k.house, { distance: 50, x: .18, size: 11, width: 10 }), pt('house', 'townhouse', { distance: 30, x: .9, size: 13, width: 10 }), pt('house', 'townhouse', { distance: 50, x: .82, size: 12, width: 10 }), pt(k.light[0] === 'lamp_post' ? 'lamp_post' : 'lamp_post', k.light[0] === 'lamp_post' ? k.light[1] : 'gas_lamp', { distance: 8, x: .3, count: 4, width: 10 }), pt(k.ride[0], k.ride[1], { role: 'subject', distance: 14, x: .5 }), pt(k.deco[0] === 'sign' ? 'sign' : 'sign', k.deco[0] === 'sign' ? k.deco[1] : 'hanging_sign', { distance: 12, x: .72, y: 3 })] },
  city_square: { camera: { projection: 'one_point', eye: 'raised', horizon: .45, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .7, y: .2 },
    parts: k => [pt('sky', k.sky), pt(k.cel[0], k.cel[1], { x: .78, y: .16, size: .07 }), pt('cloud', 'cumulus', { x: .3, y: .16, width: .3, count: 2 }), pt('flyers', 'birds', { x: .6, y: .2, count: 5 }), pt('floor', 'cobble', { distance: 300 }), pt('skyline', k.skyline, { distance: 250, count: 22 }), pt('dome', k.hero[0] === 'dome' ? k.hero[1] : 'round', { distance: 120, x: .5, size: 26, width: 30 }), pt('statue', 'warrior', { role: 'subject', distance: 30, x: .5, size: 7 }), pt('lake', 'pool', { distance: 26, width: 12 }), pt('banner', 'flag', { distance: 40, count: 4, width: 14 }), pt('lamp_post', 'gas_lamp', { distance: 12, x: .15, count: 3, width: 10 })] },
  market: { camera: { projection: 'one_point', eye: 'standing', horizon: .55, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .65, y: .25 },
    parts: k => [pt('sky', k.sky), pt(k.cel[0], k.cel[1], { x: .82, y: .14, size: .07 }), pt('cloud', 'cumulus', { x: .25, y: .14, width: .3, count: 2 }), pt('floor', 'cobble', { distance: 200 }), pt('skyline', k.skyline, { distance: 300, count: 16 }), pt('house', k.house, { distance: 60, x: .2, width: 9, size: 9 }), pt('house', k.house, { distance: 60, x: .8, width: 9, size: 9 }), pt('market_stall', 'awning', { distance: 26, x: .3, width: 3 }), pt('market_stall', 'awning', { distance: 26, x: .7, width: 3, material: 'accent' }), pt('market_stall', 'canopy', { role: 'subject', distance: 12, x: .5, width: 3.5 }), pt('cart', 'cart', { distance: 7, x: .2 }), pt('furniture', 'crates', { distance: 6, x: .82, count: 4 }), pt('banner', 'pennant', { distance: 20, count: 5, width: 4, y: 0 })] },
  rooftops_high_vista: { camera: { projection: 'three_point', eye: 'high', horizon: .32, vanish: .5, lens: 'wide', tilt: .15 }, light: { kind: 'sun', x: .7, y: .2 },
    parts: k => [pt('sky', k.sky), pt('cloud', 'cumulus', { y: .15, count: 3 }), pt('ground', k.ground), pt('skyline', k.skyline, { distance: 400, count: 34 }), pt('skyline', k.skyline, { distance: 90, count: 30, size: 30, width: 260, seed: 5 }), pt('tower', k.deco[0] === 'tower' ? k.deco[1] : 'spire', { role: 'subject', distance: 70, x: .62, size: 36, width: 7 }), pt('house', 'townhouse', { distance: 24, x: .2, size: 10, width: 10, y: -10 })] },
  harbor: { camera: { projection: 'two_point', eye: 'raised', horizon: .48, vanish: .5, lens: 'wide', yaw: 20 }, light: { kind: 'sun', x: .3, y: .3 },
    parts: k => [pt('sky', k.sky === 'underwater' ? 'day' : k.sky), pt('cloud', 'cumulus', { count: 3 }), pt('sea', 'calm', { distance: 10 }), pt('skyline', k.skyline, { distance: 700, count: 18 }), pt('tower', 'lighthouse', { distance: 300, x: .85, size: 24 }), pt('ship', 'galleon', { role: 'subject', distance: 60, x: .45, size: 16, width: 30 }), pt('ship', 'rowboat', { distance: 20, x: .7, size: 2, width: 4 }), pt('floor', 'planks', { distance: 10 }), pt('furniture', 'barrels', { distance: 6, x: .2, count: 4 })] },
  bridge_crossing: { camera: { projection: 'one_point', eye: 'raised', horizon: .45, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .5, y: .25 },
    parts: k => [...outdoor(k, { celX: .5 }), pt('mountains', 'ridge', { distance: 300, size: 120 }), pt('river', 'river', { x: .5 }), pt('bridge', k.ride[0] === 'vehicle' ? 'iron_truss' : 'stone_arch', { role: 'subject', distance: 40, width: 70, size: 12, count: 4 }), pt('tree', k.tree, { distance: 22, x: .1, count: 3 })] },
  graveyard: { camera: { projection: 'one_point', eye: 'standing', horizon: .58, vanish: .5, lens: 'wide' }, light: { kind: 'moon', x: .65, y: .2 },
    parts: k => [pt('sky', 'night'), pt('stars', 'field'), pt('moon', 'full', { x: .65, y: .2, size: .09 }), pt('haze', 'fog_bank', { y: .6 }), pt('ground', 'grass'), pt('castle', 'ruined_keep', { distance: 200, x: .7 }), pt('tree', 'dead', { distance: 30, x: .2, size: 10 }), pt('gravestone', 'mixed', { role: 'subject', distance: 12, count: 14, width: 14 }), pt('fence', 'iron', { distance: 24, width: 40 })] },
  battlefield: { camera: { projection: 'one_point', eye: 'standing', horizon: .6, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .5, y: .45 },
    parts: k => [pt('sky', 'smoke'), pt('cloud', 'smoke', { count: 4 }), pt('ground', 'mud'), pt('castle', 'fortress', { role: 'subject', distance: 220, x: .6, state: 'burnt' }), pt('banner', 'tattered', { distance: 30, x: .3, count: 3, width: 8, y: 0 }), pt('rubble', 'stone', { distance: 12, width: 30, count: 30 }), pt('bones', 'scattered', { distance: 8, width: 12 }), pt('rain', 'embers')] },
  orbit_view: { camera: { projection: 'one_point', eye: 'standing', horizon: 1.2, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .15, y: .2 },
    parts: k => [pt('sky', 'void'), pt('stars', 'milky_way'), pt('nebula', 'veil'), pt('sun', 'disc', { x: .12, y: .18, size: .05 }), pt('planet', 'banded', { role: 'subject', x: .62, y: .62, size: .55 }), pt('moon', 'crescent', { x: .25, y: .4, size: .05 }), pt('airship', 'saucer', { distance: 300, x: .35, y: 260, size: 8, width: 30 })] },
  alien_plain: { camera: { projection: 'one_point', eye: 'standing', horizon: .62, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .3, y: .3 },
    parts: k => [pt('sky', 'twilight'), pt('planet', 'ringed', { x: .7, y: .25, size: .3 }), pt('sun', 'binary', { x: .25, y: .3, size: .05 }), pt('mountains', 'spires', { distance: 1500, size: 300 }), pt('ground', 'salt_flat'), pt('tree', 'giant_mushroom', { role: 'subject', distance: 30, x: .4, size: 12 }), pt('crystal', 'cluster', { distance: 12, x: .78, count: 3, width: 4 }), pt('obelisk', 'rune_stone', { distance: 60, x: .65, size: 9 })] },
  void_plane: { camera: { projection: 'one_point', eye: 'standing', horizon: .6, vanish: .5, lens: 'wide' }, light: { kind: 'glow', x: .5, y: .45 },
    parts: k => [pt('sky', 'void'), pt('stars', 'field'), pt('nebula', 'spiral'), pt('floor', 'checker', { distance: 120 }), pt('arch', 'portal', { role: 'subject', distance: 40, x: .5, size: 12, width: 8 }), pt('obelisk', 'monolith', { distance: 25, x: .2, size: 8 }), pt('obelisk', 'monolith', { distance: 25, x: .8, size: 8 })] },

  rolling_hills: { camera: { projection: 'one_point', eye: 'standing', horizon: .58, vanish: .5, lens: 'normal' }, light: { kind: 'sun', x: .78, y: .22 },
    terrain: { type: 'rolling', relief: .85, seed: 11 },
    parts: k => [...outdoor(k, { ground: k.ground === 'salt_flat' ? 'dirt' : k.ground, celX: .8, celY: .18 }), pt('mountains', 'hills', { distance: 900, size: 90, x: .4, width: 1.6, material: 'far' }), pt('road', 'dirt', { role: 'subject', x: .5, distance: 280, width: 5 }), pt('tree', k.tree, { distance: 18, x: .82, count: 3, size: 5 }), pt('scatter', 'meadow', { distance: 10, count: 5 })] },
  hill_town_vista: { camera: { projection: 'one_point', eye: 'standing', horizon: .52, vanish: .5, lens: 'wide' }, light: { kind: 'sun', x: .7, y: .2 },
    terrain: { type: 'hilly', relief: .85, seed: 13 },
    parts: k => [pt('sky', k.sky), pt('cloud', 'cumulus', { x: .35, y: .18, width: .6, count: 4 }), pt('mountains', 'ridge', { distance: 1400, size: 180, x: .5, width: 1.6 }), pt('ground', k.ground === 'salt_flat' ? 'grass' : k.ground), pt('hill_town', 'ridge', { role: 'subject', distance: 42, x: .55, size: 30, width: 64, count: 24 }), pt('tree', k.tree, { distance: 16, x: .18, count: 4, size: 7 }), pt('road', 'dirt', { x: .4, distance: 200, width: 4 })] },
  worms_eye_tower: { camera: { projection: 'three_point', eye: 'low', horizon: .78, vanish: .5, lens: 'ultra_wide', tilt: -.28 }, light: { kind: 'sun', x: .3, y: .15 },
    terrain: { type: 'rolling', relief: .3, seed: 5 },
    parts: k => [pt('sky', k.sky), pt('cloud', 'cumulus', { x: .4, y: .2, count: 2 }), pt('ground', k.ground), pt('tower', k.deco && k.deco[0] === 'tower' ? k.deco[1] : 'spire', { role: 'subject', distance: 28, x: .52, size: 48, width: 9 }), pt('house', 'townhouse', { distance: 18, x: .18, size: 8, width: 8 }), pt('house', 'townhouse', { distance: 22, x: .85, size: 7, width: 7 })] },
  birds_eye_town: { camera: { projection: 'two_point', eye: 'standing', horizon: .52, vanish: .45, lens: 'wide', yaw: 28 }, light: { kind: 'sun', x: .7, y: .2 },
    terrain: { type: 'hilly', relief: .75, seed: 8 },
    parts: k => [pt('sky', k.sky), pt('cloud', 'cumulus', { x: .4, y: .22, width: .7, count: 3 }), pt('ground', k.ground), pt('hill_town', 'ridge', { role: 'subject', distance: 52, x: .55, size: 26, width: 54, count: 20 }), pt('road', 'dirt', { x: .4, distance: 200, width: 4 }), pt('tree', k.tree, { distance: 16, x: .16, count: 4, size: 7 })] },
  curvilinear_cavern: { camera: { projection: 'one_point', eye: 'standing', horizon: .5, vanish: .5, lens: 'ultra_wide' }, light: { kind: 'glow', x: .5, y: .45 }, room: { w: 28, h: 16, d: 40 },
    parts: k => [pt('back_wall', 'cave', { distance: 40 }), pt('side_walls', 'cave', { distance: 40 }), pt('ceiling', 'cave', { distance: 40 }), pt('floor', 'packed_earth', { distance: 40 }), pt('column', 'round', { role: 'subject', distance: 16, x: .5, size: 10, width: 3 }), pt('rocks', 'stalagmite', { distance: 8, x: .22, count: 4, size: 3 }), pt('fire', 'brazier', { distance: 10, x: .7 })] },
  cavalier_map: { camera: { projection: 'three_point', eye: 'high', horizon: .4, vanish: .5, lens: 'wide', tilt: .16 }, light: { kind: 'sun', x: .3, y: .25 },
    terrain: { type: 'hilly', relief: .45, seed: 4 },
    parts: k => [pt('sky', k.sky), pt('ground', k.ground), pt('hill_town', 'walled', { role: 'subject', distance: 40, x: .45, size: 14, width: 28, count: 8 }), pt('tree', k.tree, { distance: 18, x: .8, count: 3 }), pt('road', 'dirt', { x: .5, distance: 80, width: 4 })] },
};
const ARCHETYPE_IDS = Object.keys(ARCHETYPES);
// ---------- plan vocabulary, normalisation, rendering and checks ----------
const KINDS = Object.keys(PARTS);
const PROJECTIONS = ['one_point', 'two_point', 'three_point'];
const LIGHTS = ['sun', 'moon', 'backlight', 'window', 'torch', 'lamp', 'glow', 'overcast', 'fire', 'area'];
const STATES = ['intact', 'cracked', 'broken', 'ruined', 'overgrown', 'burnt', 'flooded', 'snowy', 'frozen', 'lit', 'dark'];
const PART_ROLES = ['subject', 'support', 'detail', 'backdrop', 'atmosphere', 'framing', 'light'];
const FIELDS = ['kind', 'variant', 'role', 'x', 'y', 'distance', 'size', 'width', 'count', 'state', 'material', 'texture', 'facing', 'yaw', 'seed'];
const SYNONYMS = {
  kind: { building: 'house', cottage: 'house', hut: 'house', tent: 'house', keep: 'castle', fortress: 'castle', temple: 'temple_front', rotunda: 'dome', buttress: 'buttress', flying_buttress: 'buttress', flyingbuttress: 'buttress', balustrade: 'balustrade', baluster: 'balustrade', railing: 'balustrade', cornice: 'moulding', molding: 'moulding', moulding: 'moulding', dado: 'moulding', skirting: 'moulding', baseboard: 'moulding', vault: 'ceiling', coffered_ceiling: 'ceiling', ribbed_vault: 'ceiling', groin_vault: 'ceiling', barrel_vault: 'ceiling', hammerbeam: 'ceiling', pediment: 'temple_front', entablature: 'temple_front', pillar: 'column', pillars: 'colonnade', barrel: 'furniture', barrels: 'furniture', columns: 'colonnade', wall: 'wall_run', walls: 'side_walls', ceiling_vault: 'ceiling', door: 'back_wall', window: 'back_wall', doorway: 'back_wall', fog: 'haze', mist: 'haze', smoke: 'cloud', clouds: 'cloud', trees: 'tree', forest: 'tree', palm: 'tree', bushes: 'bush', shrub: 'bush', vine: 'vines', flowers: 'grass', reeds: 'grass', boulder: 'rocks', stones: 'rocks', crystals: 'crystal', torch: 'fire', brazier: 'fire', candles: 'fire', campfire: 'fire', lamp: 'lamp_post', lantern: 'lamp_post', streetlight: 'lamp_post', flag: 'banner', tapestry: 'banner', chain: 'chains', boat: 'ship', wreck: 'ship', car: 'vehicle', truck: 'vehicle', wagon: 'cart', stall: 'market_stall', city: 'skyline', buildings: 'skyline', grave: 'gravestone', graves: 'gravestone', tombstone: 'gravestone', idol: 'statue', monolith: 'obelisk', gate: 'arch', portal: 'arch', table: 'furniture', throne: 'furniture', altar: 'furniture', bookshelf: 'furniture', console: 'furniture', machinery: 'furniture', barrels: 'furniture', crates: 'furniture', sarcophagus: 'furniture', chest: 'furniture', ocean: 'sea', pool: 'lake', pond: 'lake', stream: 'river', lava: 'river', hills: 'mountains', mountain: 'mountains', ridge: 'mountains', hill_town: 'hill_town', hilltown: 'hill_town', volcano: 'mountains', planet: 'planet', star: 'stars', cave: 'cave_frame', cave_mouth: 'cave_frame', broken_pillar: 'column', dead_tree: 'tree', fungi: 'tree', stalagmite: 'rocks', fountain: 'lake', chest_tomb: 'furniture', stone_tablet: 'obelisk', generic: 'rocks', frame: 'arch_frame', drapes: 'curtain', stair: 'stairs', steps: 'stairs', zeppelin: 'airship', dirigible: 'airship', blimp: 'airship', pyramid_stepped: 'ziggurat', spire: 'tower', lighthouse: 'tower', minaret: 'tower', skull: 'bones', skulls: 'bones', snow: 'rain', embers: 'rain', dust: 'haze', rays: 'light_rays', god_rays: 'light_rays', sunbeams: 'light_rays' },
  projection: { 'one-point': 'one_point', 'single_point': 'one_point', central: 'one_point', 'two-point': 'two_point', corner: 'two_point', 'three-point': 'three_point', vertical: 'three_point', worms_eye: 'three_point', birds_eye: 'three_point', flat_parallax: 'one_point', flat: 'one_point', side: 'one_point', parallax: 'one_point' },
  eye: { worm: 'low', ground: 'low', worms_eye: 'low', 'worms-eye': 'low', worms_eye_view: 'low', low_angle: 'low', eye_level: 'standing', normal: 'standing', high_angle: 'high', aerial: 'standing', birds_eye: 'standing', 'birds-eye': 'standing', overhead: 'standing', birds_eye_view: 'standing' },
  lens: { wide_angle: 'wide', fisheye: 'ultra_wide', telephoto: 'tele', zoom: 'tele', standard: 'normal' },
  light: { sunlight: 'sun', daylight: 'sun', moonlight: 'moon', rim: 'backlight', silhouette: 'backlight', firelight: 'fire', fire: 'fire', candle: 'torch', lantern: 'lamp', neon: 'glow', magic: 'glow', lava: 'glow', cloudy: 'overcast', screen: 'glow', area_light: 'area', skylight: 'area' },
  material: { rock: 'stone', marble: 'stone', brick: 'stone', iron: 'metal', steel: 'metal', bronze: 'metal', gold: 'metal', timber: 'wood', leaves: 'foliage', plant: 'foliage', fabric: 'cloth', silk: 'cloth', sand: 'ground', earth: 'ground', dirt: 'ground', light: 'glow', fire: 'glow', crystal: 'glow', ice: 'cloud', bone: 'cloud', snow: 'cloud' },
};
const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
function pickEnum(v, list, syn = {}, fallback = null) { const s = norm(v); if (!s) return fallback; if (list.includes(s)) return s; if (syn[s] && list.includes(syn[s])) return syn[s];
  const pre = list.find(x => x.startsWith(s) || s.startsWith(x)); if (pre) return pre; const part = list.find(x => s.includes(x) || x.includes(s)); return part || fallback; }
const num = (v, lo, hi, d) => { const n = typeof v === 'string' ? parseFloat(v) : v; return typeof n === 'number' && isFinite(n) ? clamp(n, lo, hi) : d; };
const GENRE_SYN = { horror: 'gothic-horror', gothic: 'gothic-horror', lovecraftian: 'cosmic-horror', eldritch: 'cosmic-horror', scifi: 'sci-fi', space: 'sci-fi', 'science-fiction': 'sci-fi', cyber: 'cyberpunk', wasteland: 'post-apocalyptic', apocalypse: 'post-apocalyptic', victorian: 'steampunk', pirate: 'nautical', sea: 'nautical', ocean: 'underwater', grave: 'children-of-the-grave', cotg: 'children-of-the-grave', underworld: 'children-of-the-grave', greek: 'mythic', myth: 'mythic', 'stone-age': 'prehistoric', arabian: 'desert-fantasy', desert: 'desert-fantasy', cowboy: 'western', detective: 'noir', contemporary: 'modern', eco: 'solarpunk', diesel: 'dieselpunk' };
function pickGenre(g) { const s = String(g || '').toLowerCase().trim().replace(/[\s_]+/g, '-'); if (GENRES.includes(s)) return s; if (GENRE_SYN[s]) return GENRE_SYN[s]; return GENRES.find(x => s.includes(x) || x.includes(s)) || 'fantasy'; }
// Normalise any model output into a renderable plan. Unknown values become null and are reported as problems.
function normalize(input = {}, opts = {}) {
  const src = typeof input === 'string' ? JSON.parse(input) : input || {}, problems = [];
  const archetype = pickEnum(src.archetype, ARCHETYPE_IDS, {}, null) || (problems.push(`archetype "${src.archetype}" is not one of the listed archetypes`), opts.archetype || 'open_landscape');
  const genre = pickGenre(src.genre || opts.genre), A = ARCHETYPES[archetype], cam0 = { ...A.camera }, c = src.camera || {};
  const camera = { projection: pickEnum(c.projection, PROJECTIONS, SYNONYMS.projection, cam0.projection), eye: pickEnum(c.eye, Object.keys(EYES), SYNONYMS.eye, cam0.eye || 'standing'),
    horizon: num(c.horizon, -.3, 1.3, cam0.horizon ?? .55), vanish: num(c.vanish, 0, 1, cam0.vanish ?? .5), lens: pickEnum(c.lens, Object.keys(LENSES), SYNONYMS.lens, cam0.lens || 'normal'), tilt: num(c.tilt, -.8, .8, cam0.tilt ?? 0), yaw: num(c.yaw, -60, 60, cam0.yaw ?? (cam0.projection === 'two_point' ? 32 : 0)) };
  const oneLight = (l, fb) => { const item = l || {}; return {
    kind: pickEnum(item.kind || item.type, LIGHTS, SYNONYMS.light, fb.kind || 'sun'),
    x: num(item.x, -.5, 1.5, fb.x ?? .3), y: num(item.y, -.5, 1.5, fb.y ?? .25),
    ...(item.z != null ? { z: num(item.z, .1, 8000, undefined) } : {}),
    ...(item.intensity != null ? { intensity: num(item.intensity, 0, 3, 1) } : {}),
    ...(item.falloff != null ? { falloff: num(item.falloff, 0, 2, 0) } : {}),
    ...(parseColor(item.colour || item.color) ? { colour: parseColor(item.colour || item.color).hex } : {})
  }; };
  const rawLights = Array.isArray(src.lights) && src.lights.length ? src.lights : (src.light ? [src.light] : (A.light ? [A.light] : []));
  const lights = rawLights.map((item, i) => oneLight(item, i === 0 && A.light ? A.light : {}));
  const light = lights[0] || oneLight({}, A.light || { kind: 'sun', x: .3, y: .25 });
  const r0 = A.room, rs = src.room || {}, roomDims = r0 || rs.width || rs.w ? { w: num(rs.width ?? rs.w, 2, 80, r0?.w ?? 12), h: num(rs.height ?? rs.h, 2, 60, r0?.h ?? 8), d: num(rs.depth ?? rs.d, 3, 200, r0?.d ?? 24), cx: num(rs.offset ?? rs.cx, -30, 30, r0?.cx ?? 0) } : null;
  const parts = [];
  (Array.isArray(src.parts) ? src.parts : []).slice(0, 40).forEach((p, i) => { if (!p || typeof p !== 'object') return; const kind = pickEnum(p.kind, KINDS, SYNONYMS.kind, null);
    if (!kind) { problems.push(`part ${i}: kind "${p.kind}" is not a known part kind`); return; } const spec = PARTS[kind];
    const KV = { broken_pillar: 'broken', dead_tree: 'dead', fungi: 'giant_mushroom', stalagmite: 'standing_stones', fountain: 'pool', chest_tomb: 'sarcophagus', stone_tablet: 'monolith', torch: 'torch', brazier: 'brazier', candles: 'candles', campfire: 'campfire', lighthouse: 'lighthouse', minaret: 'minaret', spire: 'spire', palm: 'palm', wreck: 'wreck', car: 'car', truck: 'truck', wagon: 'wagon', table: 'table', throne: 'throne', altar: 'altar', bookshelf: 'bookshelf', console: 'console', machinery: 'machinery', barrels: 'barrels', crates: 'crates', sarcophagus: 'sarcophagus', chest: 'chest', volcano: 'volcano', hills: 'hills', ridge: 'ridge', snow: 'snow', embers: 'embers', portal: 'portal', gate: 'gate', monolith: 'monolith', idol: 'idol', drapes: 'drapes', pool: 'pool', pond: 'pond', lava: 'lava_river', stream: 'stream' }[norm(p.kind)];
    let variant = pickEnum(p.variant, spec.variants, {}, null) || (p.variant == null && KV && spec.variants.includes(KV) ? KV : null); if (!variant) { variant = pickEnum(p.kind, spec.variants, {}, null) || spec.variants[0]; if (p.variant != null) problems.push(`part ${i} (${kind}): variant "${p.variant}" is not one of ${spec.variants.join(', ')}`); }
    const q = { kind, variant, role: pickEnum(p.role, PART_ROLES, {}, spec.role) };
    const sky = spec.space !== 'ground';
    if (p.x != null) q.x = num(p.x, -.3, 1.3, .5); if (p.y != null) q.y = sky ? num(p.y, -.3, 1.3, .3) : num(p.y, -50, 3000, 0);
    if (p.distance != null) q.distance = num(p.distance, .8, 6000, undefined); if (p.size != null) q.size = num(p.size, .02, 3000, undefined); if (p.width != null) q.width = num(p.width, .02, 20000, undefined);
    if (sky && ['planet', 'moon', 'sun'].includes(kind) && q.size > 1.2) q.size = clamp(q.size > 8 ? q.size / 250 : q.size / 8, .08, .5);
    if (p.count != null) q.count = Math.round(num(p.count, 1, 80, 1)); if (p.yaw != null) q.yaw = num(p.yaw, -90, 90, 0); if (p.seed != null) q.seed = Math.round(num(p.seed, 1, 1e6, 1));
    if (p.state != null) q.state = pickEnum(p.state, STATES, {}, undefined); if (p.material != null) q.material = pickEnum(p.material, ROLES, SYNONYMS.material, spec.material); if (p.texture != null) q.texture = pickEnum(p.texture, WALL_STYLES, {}, undefined);
    if (p.facing != null) q.facing = pickEnum(p.facing, ['across', 'along'], {}, undefined);
    for (const k of Object.keys(q)) if (q[k] === undefined) delete q[k]; parts.push(q); });
  const palProblems = [];
  const pal = buildPalette(src.palette || src.colors, palProblems);
  if (src.palette || src.colors || opts.requirePalette) palProblems.forEach(msg => problems.push(msg));
  const plan = { format: VERSION, archetype, genre, camera, light, lights, palette: pal, parts };
  if (roomDims) plan.room = roomDims; if (src.name) plan.name = String(src.name); if (src.description) plan.description = String(src.description);
  if (src.haze) plan.haze = { amount: num(src.haze.amount, 0, 1, .5), near: num(src.haze.near, 1, 5000, 40), far: num(src.haze.far, 10, 20000, 2500) };
  if (src.terrain && typeof src.terrain === 'object') {
    const typ = pickEnum(src.terrain.type || src.terrain.kind, TERRAIN_TYPES, {}, null);
    if (typ) plan.terrain = { type: typ, relief: num(src.terrain.relief, 0, 1, typ === 'flat' ? 0 : .55), seed: src.terrain.seed };
  }
  Object.defineProperty(plan, 'layers', { value: plan.parts, enumerable: false }); // older callers count plan.layers
  return { plan, problems };
}
function defaultTerrain(archetype) {
  const map = { desert_dunes: ['dunes', .7], mountain_pass: ['rolling', .22], river_valley: ['valley', .65], coast_sea: ['coastal_cliffs', .5],
    tundra: ['rolling', .35], volcanic: ['badlands', .12], swamp: ['flat', 0], open_ocean: ['flat', 0], forest_interior: ['rolling', .35],
    battlefield: ['rolling', .4], ruins_field: ['rolling', .35], alien_plain: ['flat', 0], rooftops_high_vista: ['hilly', .5],
    landscape_hero_building: ['rolling', .4], open_landscape: ['rolling', .7], rolling_hills: ['rolling', .85], hill_town_vista: ['hilly', .85],
    worms_eye_tower: ['rolling', .3], birds_eye_town: ['hilly', .7], curvilinear_cavern: ['flat', 0] };
  const row = map[archetype] || ['rolling', .5];
  return { type: row[0], relief: row[1], seed: 9 };
}
function template(archetype, genre, seed = 1) { // a complete plan from an archetype recipe and a genre kit
  const a = pickEnum(archetype, ARCHETYPE_IDS, {}, 'open_landscape'), g = pickGenre(genre), A = ARCHETYPES[a], k = KITS[g] || KITS.fantasy;
  const parts = A.parts(k).map((p, i) => ({ ...p, role: p.role ?? (PARTS[p.kind]?.role === 'subject' ? 'detail' : PARTS[p.kind]?.role), seed: p.seed ?? seed * 17 + i * 5 }));
  if (k.weather && !parts.some(p => p.kind === 'rain') && !A.room) parts.push({ kind: 'rain', variant: k.weather, seed });
  if (A.room && !['cockpit_bridge', 'interior_window_view'].includes(a) && !parts.some(p => p.kind === 'wall_dressing'))
    parts.push({ kind: 'wall_dressing', variant: ['sci-fi', 'cyberpunk', 'modern', 'dieselpunk'].includes(g) ? 'tech' : 'mixed', distance: A.room.d - .5, state: k.ruin ? 'ruined' : undefined, seed: seed * 5 + 3 });
  const fl = parts.find(p => p.kind === 'floor');
  if (A.room && fl && ['packed_earth', 'sand', 'ash', 'bone_dust', 'mud', 'leaf_litter'].includes(fl.variant) && !parts.some(p => p.kind === 'scatter'))
    parts.push({ kind: 'scatter', variant: fl.variant === 'leaf_litter' || fl.variant === 'mud' ? 'swamp' : 'cave', distance: A.room.d * .9, near: 1.2, count: 3, seed: seed * 3 + 5 });
  if (!A.room && !parts.some(p => p.kind === 'scatter')) { const gp = parts.find(p => p.kind === 'ground' || p.kind === 'dunes'), gv = gp ? (gp.kind === 'dunes' ? 'sand' : gp.variant) : null;
    const sv = { sand: g === 'post-apocalyptic' ? 'wasteland' : 'desert', grass: 'meadow', moss: 'meadow', mud: a === 'battlefield' || g === 'post-apocalyptic' ? 'wasteland' : /swamp|marsh|bog/.test(a) ? 'swamp' : 'rocky', ash: 'wasteland', rock: 'rocky', dirt: k.ruin || g === 'post-apocalyptic' ? 'wasteland' : 'rocky', snow: 'snow', salt_flat: 'alien', lava_field: 'rocky' }[gv];
    if (sv) { const st = k.ruin || /ruins|battlefield/.test(a) ? 'ruined' : undefined; parts.push({ kind: 'scatter', variant: sv, distance: 200, near: 14, count: 7, state: st, seed: seed * 3 + 1 }, { kind: 'scatter', variant: sv, distance: 14, near: 1.2, count: a === 'battlefield' ? 3 : 5, state: st, seed: seed * 3 + 2 }); } }
  const terrain = A.room || a.startsWith('orbit') || a.startsWith('underwater') ? undefined : (A.terrain || defaultTerrain(a));
  return normalize({ archetype: a, genre: g, camera: A.camera, light: A.light, parts, palette: palette(g), terrain }, { genre: g }).plan;
}
function env0(plan, c, cam) {
  if (hasRelief(plan)) {
    // EYES are clearance above local ground; add the terrain height at the viewpoint so the camera is never buried
    let base = 0;
    for (const z of [1, 2, 4]) for (const x of [0, -2, 2]) base = Math.max(base, terrainHeight(plan, x, z));
    cam.eye = cam.eye + base;
  }
  const lights = collectLights(plan, plan.palette);
  const L = lights[0] || lightOf(plan.light || {}, plan.palette);
  c.lights = lights;
  const key = plan.light || L;
  const hz = plan.haze || { amount: plan.room ? (L.kind === 'backlight' ? .4 : .15) : .35, near: plan.room ? (L.kind === 'backlight' ? 8 : 20) : 200, far: plan.room ? (L.kind === 'backlight' ? 60 : 200) : 3200 };
  const sky = plan.parts.find(p => p.kind === 'sky'), skyV = sky ? (SKY[sky.variant] || SKY.day)[1] * .85 : .7;
  c.hazeAmt = hz.amount;
  return { c, cam, plan, L: L.L, light: L, lights, back: L.back, lightX: L.x * W, lightY: L.y * H, hazeV: skyV, wind: 1, night: !plan.room && !!sky && ['night', 'void', 'twilight'].includes(sky.variant), room: plan.room ? { ...plan.room, vault: plan.parts.some(p => p.kind === 'ceiling' && /^(vault|barrel|ribbed|groin|pendentive)$/.test(p.variant || '')) } : null,
    hasRelief: hasRelief(plan), height(x, z) { return terrainHeight(plan, x, z); }, hit(sx, sy) { return hitTerrain(this, sx, sy); },
    haze(v, z) { const near = Math.max(hz.near, 200), far = Math.max(hz.far, 3000), amt = Math.min(hz.amount, .38); const t = clamp((z - near) / Math.max(1, far - near)) ** 1.2 * amt; const mid = this.hazeV; const crushed = mid + (v - mid) * (1 - t * .25); return lerp(crushed, lerp(mid, .75, .12), t * .2); } };
}
const FAR_FIRST = ['mountains', 'skyline', 'castle', 'tower', 'ziggurat', 'pyramid', 'dome', 'temple_front', 'tree', 'house', 'obelisk', 'statue', 'wall_run', 'hill_town'];
function sortKey(p, env) { const s = PARTS[p.kind]; if (p.kind === 'haze' && p.distance != null && !env.room) return [0.5, -p.distance]; if (s.space === 'sky') return [0, s.order ?? 5]; if (s.space === 'frame') return [3, 0]; if (s.space === 'overlay') return [4, s.order ?? 90];
  if (p.kind === 'ground' || p.kind === 'floor' || p.kind === 'sea') return [1, -1e9 + (p.kind === 'sea' ? 1 : p.kind === 'floor' ? 2 : 0)];
  if (p.kind === 'ground_detail') return [1, -1e9 + 3];
  const R = env.room; if (p.kind === 'back_wall') return [2, -(R ? R.d + .003 : 1e5)]; if (p.kind === 'side_walls') { const open = /window|glass|arcade/.test(p.variant || ''); return [2, -(R ? R.d + (open ? .0018 : .0024) : 1e5)]; } if (p.kind === 'ceiling') return [2, -(R ? R.d + .001 : 1e5)];
  if ((p.distance ?? 0) >= 600 && FAR_FIRST.includes(p.kind)) return [0.5, -p.distance];      // only the far skyline goes down before the water that mirrors it
  return [2, -(p.distance ?? (s.space === 'ground' ? 30 : 0))]; }
// Render a normalised plan into a value buffer and RGBA pixels; returns per-part pixel coverage.
const PLANES = ['ground', 'sea', 'floor', 'dunes', 'river', 'lake', 'road', 'scatter', 'ground_detail'];  // ground planes carry their own distance falloff; only standing far layers take the haze tint
const CORE_KINDS = { sun: 1, moon: 1, fire: 1, lamp_post: 1 };
function emptyRender(plan, message) {
  return { width: VIEW_W, height: VIEW_H, rgba: new Uint8ClampedArray(VIEW_W * VIEW_H * 4), coverage: new Array((plan.parts || []).length).fill(0), bounds: (plan.parts || []).map(() => null), errors: [message] };
}
// Draw a plan's parts into a canvas: lighting and colour, no post-process roughening and no dither yet.
function paintScene(plan, opts = {}) {
  const pal = opts.pal || (opts.retro ? retroRamps(plan.palette) : plan.palette);
  const c = new Canvas(pal), cam = new Camera(plan.camera), env = env0(plan, c, cam);
  const order = plan.parts.map((p, i) => ({ p, i, k: sortKey(p, env) })).filter(o => !opts.only || opts.only.includes(o.i)).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i);
  const errors = [];
  for (const { p, i } of order) { c.part = i; c.flat = PLANES.includes(p.kind); const id0 = c.owners.length;
    try { PARTS[p.kind].draw(env, { ...p, material: p.material || PARTS[p.kind].material }); if (grounded(p) && !cam.iso && !cam.parallel) contactShadow(env, i, id0); } catch (e) { errors.push(`part ${i} (${p.kind}): ${e.message}`); } }
  const si = plan.parts.findIndex(p => p.role === 'subject');
  if (si >= 0 && (!opts.only || opts.only.includes(si))) for (let k = 0; k < W * H; k++) if (c.owners[c.id[k]]?.part === si && !c.core[k]) c.val[k] = clamp(c.val[k] + .07 * (1 - c.val[k]));
  c.markCores(plan);
  const coverage = new Array(plan.parts.length).fill(0), bounds = plan.parts.map(() => null);
  for (let k = 0; k < W * H; k++) { const o = c.owners[c.id[k]]; if (!o || o.part < 0) continue; coverage[o.part]++; const x = k % W, y = (k / W) | 0, b = bounds[o.part]; if (!b) bounds[o.part] = [x, y, x, y]; else { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; } }
  return { canvas: c, env, coverage, bounds, errors, pal };
}
function tintSketchLines(rgba, edges, pal, retro) {
  const ink = hexRgb(pal.ink || '#121018');
  const tint = (ink[0] + ink[1] + ink[2] < 16) ? [18, 14, 24] : ink;
  for (let k = 0; k < W * H; k++) if (edges[k]) {
    const i = k * 4, lum = rgba[i] * .299 + rgba[i + 1] * .587 + rgba[i + 2] * .114;
    if (lum < 22 || (rgba[i] + rgba[i + 1] + rgba[i + 2] < 24)) {
      if (retro) { rgba[i] = 0x42; rgba[i + 1] = 0x42; rgba[i + 2] = 0x42; }
      else { rgba[i] = Math.max(10, tint[0] * .85 + rgba[i] * .2); rgba[i + 1] = Math.max(9, tint[1] * .8 + rgba[i + 1] * .2); rgba[i + 2] = Math.max(12, tint[2] * .9 + rgba[i + 2] * .2); }
    }
  }
  return rgba;
}
// A provided sketch is only used when it is the same geometry as the plan being painted.
// A stale thumbnail or first-draw sketch is never composited under a revised plan.
function sameGeometry(a, b) {
  if (!a || !b || !a.parts || !b.parts || a.parts.length !== b.parts.length) return false;
  const cam = p => [p.archetype, p.camera?.projection, p.camera?.eye, +(p.camera?.horizon || 0).toFixed(3),
    +(p.camera?.vanish || 0).toFixed(3), +(p.camera?.yaw || 0).toFixed(2), +(p.camera?.tilt || 0).toFixed(3),
    p.terrain?.type || '', +(p.terrain?.relief || 0).toFixed(2)].join(':');
  if (cam(a) !== cam(b)) return false;
  const key = p => [p.kind, p.variant || '', p.role || '', +(p.x || 0).toFixed(3), +(p.y || 0).toFixed(3),
    +(p.distance || 0).toFixed(1), +(p.size || 0).toFixed(2), +(p.width || 0).toFixed(2), p.count || 0].join(':');
  return a.parts.every((p, i) => key(p) === key(b.parts[i]));
}
// Nibble and grow silhouette edges so the underpainting has broken, irregular strokes, not clean rectangles.
function roughenSketch(c, seed = 1) {
  const { id, val, ramp, depth, tech, core, shade, shadeR, shadeG, shadeB } = c;
  const snap = k => ({ id: id[k], val: val[k], ramp: ramp[k], depth: depth[k], tech: tech[k], core: core[k], shade: shade[k], sR: shadeR[k], sG: shadeG[k], sB: shadeB[k] });
  const write = (k, s) => { id[k] = s.id; val[k] = s.val; ramp[k] = s.ramp; depth[k] = s.depth; tech[k] = s.tech; core[k] = s.core; shade[k] = s.shade; shadeR[k] = s.sR; shadeG[k] = s.sG; shadeB[k] = s.sB; };
  const edges = c.edgeMap(), copies = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x; if (!edges[k] || core[k]) continue;
    const h = hash2(x, y, seed); if (h >= .48) continue;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1]];
    const [dx, dy] = dirs[(h * 12 | 0) % dirs.length], n = (y + dy) * W + (x + dx);
    if (core[n] || n < 0 || n >= W * H) continue;
    if (h < .24) copies.push([k, snap(n)]); else copies.push([n, snap(k)]);
  }
  for (const [k, s] of copies) write(k, s);
}
function samePartAt(under, paint, k) {
  if (!under) return true;
  const po = paint.canvas.owners[paint.canvas.id[k]], so = under.canvas.owners[under.canvas.id[k]];
  const pp = po && po.part >= 0 ? po.part : -1, sp = so && so.part >= 0 ? so.part : -1;
  return pp < 0 || pp === sp;
}
// Alpha for the paint layer over the sketch: high on lit colour fills and light cores, low on the sketch's
// lines so they survive. Paint is held back where it would fill past the sketch's rough strokes.
function paintAlpha(paint, k, edge, scale) {
  if (paint.canvas.core[k]) return 1;
  if (paint.under && !samePartAt(paint.under, paint, k)) return 0;
  const v = paint.canvas.val[k], o = paint.canvas.owners[paint.canvas.id[k]], part = o && o.part >= 0 ? o.part : -1;
  const perPart = (paint.plan.parts[part]?.alpha) ?? (o && o.flat ? .78 : .86);
  let a = perPart * (scale ?? 1);
  if (v > .75) a = Math.max(a, .9);
  if (edge) a *= .12 + v * .08;
  return clamp(a);
}
function ditherTouch(out, sketch, edges, paint, retro) {
  const bw = BLOCK, bh = BLOCK;
  for (let y = 0; y < H; y += bh) for (let x = 0; x < W; x += bw) {
    const k = y * W + x, i = k * 4;
    let coreK = -1, coreV = -1;
    for (let dy = 0; dy < bh && y + dy < H; dy++) for (let dx = 0; dx < bw && x + dx < W; dx++) {
      const ck = (y + dy) * W + (x + dx);
      if (paint.canvas.core[ck] && paint.canvas.val[ck] >= coreV) { coreV = paint.canvas.val[ck]; coreK = ck; }
    }
    if (coreK >= 0) continue;                                          // cores are flattened to a chunky peak in chunkyFinish
    if (retro) continue;
    const rr = paint.canvas.rampRgb[paint.canvas.ramp[k]] || paint.canvas.rampRgb[0], n = rr.length;
    let best = 0, bd = 1e9;
    for (let s = 0; s < n; s++) { const d = (out[i] - rr[s][0]) ** 2 * .3 + (out[i + 1] - rr[s][1]) ** 2 * .59 + (out[i + 2] - rr[s][2]) ** 2 * .11; if (d < bd) { bd = d; best = s; } }
    const t = paint.canvas.val[k] * (n - 1), f = t - Math.floor(t), bayer = BAYER[((y / bh) & 3) * 4 + ((x / bw) & 3)];
    const pick = rr[clamp(best + (f > bayer ? (best < n - 1 ? 1 : 0) : 0), 0, n - 1)];
    const w = edges[k] ? .1 : .62;
    let r, g, b;
    if (edges[k] && sketch) { r = lerp(sketch[i], pick[0], w); g = lerp(sketch[i + 1], pick[1], w); b = lerp(sketch[i + 2], pick[2], w); }
    else { r = lerp(out[i], pick[0], w); g = lerp(out[i + 1], pick[1], w); b = lerp(out[i + 2], pick[2], w); }
    for (let dy = 0; dy < bh && y + dy < H; dy++) for (let dx = 0; dx < bw && x + dx < W; dx++) {
      const j = ((y + dy) * W + (x + dx)) * 4; out[j] = r; out[j + 1] = g; out[j + 2] = b;
    }
  }
  return out;
}
// Flatten every BLOCK×BLOCK cell to one colour so the final has no sub-block detail.
// Light-source cores stay a sharp peak, painted as a solid chunky block.
function chunkyFinish(rgba, paint, retro) {
  const bw = BLOCK, bh = BLOCK, val = paint.canvas.val, core = paint.canvas.core;
  for (let y = 0; y < H; y += bh) for (let x = 0; x < W; x += bw) {
    let src = (y * W + x) * 4, bestV = -1, hasCore = 0;
    for (let dy = 0; dy < bh && y + dy < H; dy++) for (let dx = 0; dx < bw && x + dx < W; dx++) {
      const k = (y + dy) * W + (x + dx);
      if (core[k]) { hasCore = 1; if (val[k] >= bestV) { bestV = val[k]; src = k * 4; } }
    }
    let r = rgba[src], g = rgba[src + 1], b = rgba[src + 2];
    if (retro) { const s = snapC64([r, g, b]); r = s[0]; g = s[1]; b = s[2]; }
    for (let dy = 0; dy < bh && y + dy < H; dy++) for (let dx = 0; dx < bw && x + dx < W; dx++) {
      const j = ((y + dy) * W + (x + dx)) * 4; rgba[j] = r; rgba[j + 1] = g; rgba[j + 2] = b; rgba[j + 3] = 255;
    }
  }
  return rgba;
}
function compositeSketch(sketchRgba, edges, paint, pal, opts) {
  const out = opts.out || new Uint8ClampedArray(W * H * 4);
  const scale = opts.alpha == null ? 1 : +opts.alpha;
  const paintRgba = paint.canvas.rgba(undefined, { dither: false });
  const retro = !!opts.retro;
  if (!sketchRgba) {
    paint.canvas.rgba(out, { dither: false });
    return chunkyFinish(ditherTouch(out, null, edges, paint, retro), paint, retro);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = y * W + x, i = k * 4, a = paintAlpha(paint, k, edges[k], scale);
    if (retro) {
      const bayer = BAYER[(((y / BLOCK) | 0) & 3) * 4 + (((x / BLOCK) | 0) & 3)];
      const src = (paint.canvas.core[k] || bayer < a) ? paintRgba : sketchRgba;
      out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = 255;
    } else {
      out[i] = lerp(sketchRgba[i], paintRgba[i], a);
      out[i + 1] = lerp(sketchRgba[i + 1], paintRgba[i + 1], a);
      out[i + 2] = lerp(sketchRgba[i + 2], paintRgba[i + 2], a);
      out[i + 3] = 255;
    }
  }
  return chunkyFinish(ditherTouch(out, sketchRgba, edges, paint, retro), paint, retro);
}
function sketchSource(opts) {
  const s = opts.sketch?.plan || opts.sketch || opts.study?.plan || opts.keep;
  return s && s.parts && s.parts.length ? s : null;
}
// Pipeline: the rough sketch is the underpainting (composition, value masses, line work), the final
// paints over it with lighting and colour, and the pixel/dither treatment is the last touch-up.

function downsampleNN(src, sw, sh, dw, dh) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const sx = Math.min(sw - 1, ((x + .5) * sw / dw) | 0), sy = Math.min(sh - 1, ((y + .5) * sh / dh) | 0);
    const si = (sy * sw + sx) * 4, di = (y * dw + x) * 4;
    out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = 255;
  }
  return out;
}
function downsampleMask(src, sw, sh, dw, dh) {
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    const sx = Math.min(sw - 1, ((x + .5) * sw / dw) | 0), sy = Math.min(sh - 1, ((y + .5) * sh / dh) | 0);
    out[y * dw + x] = src[sy * sw + sx];
  }
  return out;
}
function packView(r) {
  if (r.rgba) r.rgba = downsampleNN(r.rgba, W, H, VIEW_W, VIEW_H);
  if (r.under) r.under = downsampleNN(r.under, W, H, VIEW_W, VIEW_H);
  if (r.edges) r.edges = downsampleMask(r.edges, W, H, VIEW_W, VIEW_H);
  if (r.bounds) r.bounds = r.bounds.map(b => !b ? b : [
    Math.max(0, Math.floor(b[0] * VIEW_W / W)), Math.max(0, Math.floor(b[1] * VIEW_H / H)),
    Math.min(VIEW_W - 1, Math.ceil(b[2] * VIEW_W / W)), Math.min(VIEW_H - 1, Math.ceil(b[3] * VIEW_H / H))
  ]);
  r.width = VIEW_W; r.height = VIEW_H;
  return r;
}
function render(plan, opts = {}) {
  if (!plan || plan.format !== VERSION) plan = normalize(plan).plan;
  if (!plan.palette || !plan.palette.ramps) return emptyRender(plan, 'no palette: the plan has no complete colour scheme; draw nothing');
  const pal = opts.retro ? retroRamps(plan.palette) : plan.palette;
  let under = null, edges = new Uint8Array(W * H), sketchRgba = null;
  // Always underpaint from the plan being painted. A provided sketch is used only when its
  // geometry matches; otherwise a fresh rough sketch of this plan is drawn (never a stale one).
  if (!opts.stage) {
    const provided = sketchSource(opts);
    const src = (provided && sameGeometry(provided, plan)) ? provided : plan;
    const sp0 = src.format === VERSION ? src : normalize(src, { genre: plan.genre }).plan;
    const sp = (sp0.palette && sp0.palette.ramps) ? sp0 : { ...sp0, palette: pal };
    if (sp.palette && sp.palette.ramps) {
      under = paintScene(sp, { ...opts, pal, stage: 'sketch', sketch: null, study: null, keep: null });
      roughenSketch(under.canvas, (plan.parts?.length || 1) * 17 + (plan.archetype || '').length);
      edges = under.canvas.edgeMap();
      sketchRgba = tintSketchLines(under.canvas.rgba(undefined, { dither: false }), edges, pal, !!opts.retro);
    }
  }
  const paint = paintScene(plan, { ...opts, pal });
  paint.plan = plan;
  paint.under = under;
  const rgba = compositeSketch(sketchRgba, edges, paint, pal, opts);
  return packView({ width: VIEW_W, height: VIEW_H, rgba, coverage: paint.coverage, bounds: paint.bounds, errors: paint.errors, canvas: paint.canvas, edges, under: sketchRgba });
}
// Contact shadows: every standing prop gets a soft dithered shadow on the floor or ground right under its footprint.
const GROUNDED = ['furniture', 'statue', 'cart', 'vehicle', 'lamp_post', 'fire', 'column', 'obelisk', 'crystal', 'market_stall', 'gravestone', 'ship', 'tower', 'house', 'arch', 'temple_front', 'sign', 'gatehouse', 'castle', 'wall_run', 'fence', 'ziggurat', 'pyramid', 'dome', 'stairs', 'rubble', 'rocks'];
const HANGING = { furniture: ['chandelier', 'hanging_lamp', 'bell', 'funnel', 'rug', 'landing_pad'], fire: ['torch', 'candles'], crystal: ['floating'], sign: ['hanging_sign', 'neon_sign', 'holo_sign', 'billboard'], ship: null };
function grounded(p) { return GROUNDED.includes(p.kind) && !(HANGING[p.kind] === null || (HANGING[p.kind] || []).includes(p.variant)) && !(p.y > .05); }
function contactShadow(env, part, id0) {
  const { c } = env, n = c.owners.length; if (n <= id0) return; let x0 = W, x1 = -1, y1 = -1, yTop = H;
  for (let k = 0; k < W * H; k++) { const id = c.id[k]; if (id < id0 || id >= n) continue; const y = (k / W) | 0; if (y > y1) y1 = y; if (y < yTop) yTop = y; }
  if (y1 < 0 || y1 >= H - 1) return; const band = Math.max(1, Math.round((y1 - yTop) * .12));
  for (let y = y1 - band; y <= y1; y++) for (let x = 0; x < W; x++) { const id = c.id[y * W + x]; if (id >= id0 && id < n) { if (x < x0) x0 = x; if (x > x1) x1 = x; } }
  if (x1 < x0) return;
  const lights = (env.lights && env.lights.length ? env.lights : [{ x: env.lightX / W, intensity: 1, colour: env.light?.colour || [20, 16, 24], significant: true }]).filter(L => L.significant);
  const casters = lights.length ? lights : [{ x: env.lightX / W, intensity: 1, colour: [20, 16, 24], significant: true }];
  const rx0 = (x1 - x0) * .62 + 1.5, ry0 = Math.max(1, rx0 * .2), mid = (x0 + x1) / 2, cy = y1 + .5;
  for (const L of casters) {
    const lx = (L.x ?? .3) * W, rx = rx0, ry = ry0;
    const cx = mid - Math.sign(lx - mid) * rx * .28, col = L.colour || [24, 18, 22], amt = .85 * (L.intensity ?? 1);
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = y * W + x, id = c.id[k]; if (id >= id0 && id < n) continue;
      const od = c.owners[id]?.depth ?? 1e9; if (od >= 1e8 || (!c.owners[id]?.flat && od <= c.owners[id0].depth + .3)) continue;
      const dd = Math.hypot((x + .5 - cx) / rx, (y + .5 - cy) / ry); if (dd >= 1) continue;
      if (dd > .65 && ((x + y) & 1)) continue;
      const w = (dd < .65 ? .55 : .32) * amt;
      c.val[k] *= 1 - w * .5;
      c.shade[k] += w; c.shadeR[k] += col[0] * w; c.shadeG[k] += col[1] * w; c.shadeB[k] += col[2] * w;
    }
  }
}
// When two side_walls parts share a sort key, the later one paints over the earlier one. Each part also
// used to coat both walls, so a trailing plain wall buried the windows. Keep openings from the chosen view,
// and never let a later plain wall cover them.
const OPEN_WALL = v => /window|glass|arcade|viewport|window_bank|great_window/.test(v || '');
const TUNNEL_WALL = v => /cave|tunnel|sewer|lava_tube/.test(v || '');
function preserveOpenings(plan, keep, notes) {
  if (!plan.room) return;
  if (keep && Array.isArray(keep.parts)) {
    const kWin = keep.parts.filter(p => p.kind === 'side_walls' && OPEN_WALL(p.variant));
    const kPlain = keep.parts.filter(p => p.kind === 'side_walls' && !OPEN_WALL(p.variant) && !TUNNEL_WALL(p.variant));
    if (kWin.length && !kPlain.length) { // the chosen view had windowed walls on both sides
      const drop = []; plan.parts.forEach((p, j) => { if (p.kind === 'side_walls' && !OPEN_WALL(p.variant) && !TUNNEL_WALL(p.variant)) drop.push(j); });
      for (const j of drop.reverse()) plan.parts.splice(j, 1);
      if (drop.length) notes.push('kept the chosen view\'s windowed walls (dropped a later plain wall that would have covered them)');
      if (!plan.parts.some(p => p.kind === 'side_walls' && OPEN_WALL(p.variant))) {
        const src = kWin[0]; plan.parts.push({ kind: 'side_walls', variant: src.variant, role: 'support', material: src.material, distance: src.distance, size: src.size });
        notes.push('restored side wall windows from the chosen view'); }
      for (const p of plan.parts) if (p.kind === 'side_walls' && OPEN_WALL(p.variant)) { delete p.side; }
    }
    const kb = keep.parts.find(p => p.kind === 'back_wall' && (OPEN_WALL(p.variant) || p.variant === 'arch')), pb = plan.parts.find(p => p.kind === 'back_wall');
    if (kb && pb && pb.variant !== kb.variant && /^(none|plain)?$/.test(pb.variant || '')) { notes.push(`restored back wall ${kb.variant} from the chosen view`); pb.variant = kb.variant; }
  }
}
// Composition bands, enforced on any plan: the sky keeps its share, the foreground stays low and sparse,
// and the subject is fitted (distance, size, occluders) until it reads. Returns the adjusted plan and notes.
const FOREGROUND = ['grass', 'bush', 'rocks', 'rubble', 'bones', 'fence', 'scatter', 'crystal', 'gravestone', 'cart', 'vines'];
const LINEAR = ['road', 'river'];
const FLAT = ['lake', 'river', 'road', 'stairs', 'floor', 'dunes', 'scatter', 'ground_detail'];
function groundBand(cam) { // distances where the ground plane shows in the lower two thirds of the frame
  if (cam.iso) return [14, 26]; const g = y => cam.ground(W / 2, y)?.z, top = cam.hy + Math.max(4, (H - cam.hy) * .2);
  if (cam.hy >= H - 4) return null; return [Math.max(1, g(H - 2) || 1), Math.max(2, g(Math.min(H - 3, top)) || 60)];
}
const STRUCTURAL = ['sky', 'ground', 'floor', 'ceiling', 'side_walls', 'back_wall', 'wall_dressing', 'haze', 'light_rays', 'cave_frame', 'arch_frame', 'curtain', 'stars', 'cloud', 'rain', 'scatter', 'ground_detail', 'sea', 'dunes', 'nebula', 'aurora'];
// Foreground interest: a big empty floor or ground in the near band gets texture and a few features.
const DETAIL_FOR = { grass: 'pebbles', mud: 'puddles', dirt: 'ruts', sand: 'footprints', snow: 'snow_drifts', rock: 'cracks', ash: 'cracks', scorched: 'cracks', cracked: 'cracks', moss: 'moss_patches', salt_flat: 'mud_cracks', lava_field: 'cracks', seabed: 'pebbles', metal_deck: 'grates',
  flagstone: 'worn_tiles', marble_tile: 'worn_tiles', checker: 'worn_tiles', mosaic: 'worn_tiles', planks: 'worn_tiles', cobble: 'worn_tiles', grate: 'cables', carpet: 'footprints', packed_earth: 'cracks', ice: 'frost', bone_dust: 'cracks', leaf_litter: 'leaf_litter' };
function foregroundInterest(plan, cam, notes) {
  if (cam.iso || plan.parts.some(p => p.kind === 'ground_detail')) return; const R = plan.room, seed = (plan.seed || 7) * 5 + 3, add = q => plan.parts.push({ material: PARTS[q.kind].material, ...q });
  if (!R) { if (['high'].includes(plan.camera.eye) || cam.hy >= H - 8) return; const g = plan.parts.find(p => p.kind === 'ground'); if (!g) return; const band = groundBand(cam), near = band ? lerp(band[0], band[1], .45) : 10;
    const props = plan.parts.filter(p => PARTS[p.kind].space === 'ground' && !['ground', 'sea', 'dunes', 'scatter', 'mountains', 'skyline'].includes(p.kind) && (p.distance ?? 30) < near);
    if (props.length >= 2) return; const snowy = g.variant === 'snow' || plan.parts.some(p => p.state === 'snowy' || p.state === 'frozen'), dv = snowy ? 'frost' : DETAIL_FOR[g.variant] || 'pebbles';
    add({ kind: 'ground_detail', variant: dv, role: 'detail', distance: +(near * 1.4).toFixed(1), seed }); notes.push(`foreground interest: ground_detail ${dv} on an empty near ground`);
    if (!props.length) { const sx = plan.parts.find(p => p.role === 'subject')?.x ?? .5, x = sx < .5 ? .84 : .16, rv = ['grass', 'moss', 'mud'].includes(g.variant) ? 'mossy' : 'boulders';
      add({ kind: 'rocks', variant: rv, role: 'detail', distance: +(band ? lerp(band[0], band[1], .22) : 5).toFixed(1), x, count: 3, size: .55, width: 3, seed: seed + 1 }); notes.push(`foreground interest: ${rv} rocks at x ${x}`); }
    if (!plan.parts.some(p => p.kind === 'scatter' && (p.near ?? 1.2) < 4)) { const sv = { grass: 'meadow', moss: 'meadow', mud: 'mudflat', sand: 'desert', dirt: 'rocky', snow: 'snow', rock: 'rocky', ash: 'wasteland', salt_flat: 'alien' }[g.variant] || 'rocky';
      add({ kind: 'scatter', variant: sv, role: 'detail', distance: 14, near: 1.2, count: 4, seed: seed + 2 }); notes.push(`foreground interest: ${sv} scatter near`); }
    return; }
  const fl = plan.parts.find(p => p.kind === 'floor'); if (!fl || fl.variant === 'water') return;
  const props = plan.parts.filter(p => PARTS[p.kind].space === 'ground' && !['floor', 'back_wall', 'side_walls', 'ceiling', 'wall_dressing', 'colonnade', 'scatter'].includes(p.kind) && (p.distance ?? R.d) < R.d * .4);
  if (props.length >= 2) return; const dv = DETAIL_FOR[fl.variant] || 'worn_tiles';
  add({ kind: 'ground_detail', variant: dv, role: 'detail', distance: +(R.d * .55).toFixed(1), seed }); notes.push(`foreground interest: ground_detail ${dv} on an empty floor`);
  if (!props.length && R.d >= 14 && ['sci-fi', 'cyberpunk'].includes(plan.genre)) { add({ kind: 'furniture', variant: 'cargo_crates', role: 'detail', distance: +(R.d * .3).toFixed(1), x: .16, count: 2, size: 1, width: 1.2, seed: seed + 3 }); notes.push('foreground interest: cargo crates near the camera'); }
}
function attachSupport(plan, notes) { // snap or correct floating parts onto a support; never silently drop them
  const R = plan.room;
  const hookKinds = { furniture: ['chandelier', 'hanging_lamp', 'bell'], chains: ['hanging'] };
  for (const p of plan.parts) {
    if (p.kind === 'stairs') {
      if (p.y > .05) { notes.push(`stairs snapped to the floor (y ${p.y} -> 0)`); delete p.y; }
      if (R) {
        const v = p.variant || 'straight', steps = clamp(p.count ?? (v === 'dais' ? 3 : 10), 2, 40), size = p.size ?? 3;
        const maxW = Math.max(1.1, R.w * (v === 'spiral' ? .4 : .55));
        if ((p.width ?? 6) > maxW + .02) { notes.push(`stairs width ${p.width ?? 6} -> ${maxW} (kept on the floor, off the wall)`); p.width = +maxW.toFixed(2); }
        const margin = .5, z0 = p.distance ?? 10;
        if (v === 'spiral') {
          const ro = (p.width ?? Math.min(6, maxW)) / 2, lo = ro + .4, hi = R.d - margin - ro;
          const z1 = clamp(z0, lo, Math.max(lo, hi));
          if (Math.abs(z1 - z0) > .04) { notes.push(`stairs kept on the floor (distance ${p.distance} -> ${z1})`); p.distance = +z1.toFixed(2); }
        } else {
          const rise = size / steps, run = v === 'dais' ? .6 : rise * 1.6; let total = steps * run, z1 = z0, newSize = size;
          if (z0 + total > R.d - margin) {
            z1 = Math.max(.8, R.d - margin - total);
            if (z1 + total > R.d - margin) { newSize = Math.max(.8, (R.d - margin - Math.max(.8, z0)) / (v === 'dais' ? (steps * .6 / size) : 1.6)); total = v === 'dais' ? steps * .6 : newSize * 1.6; z1 = Math.max(.8, Math.min(z0, R.d - margin - total)); }
            if (newSize < size - .05) { notes.push(`stairs size ${size} -> ${+newSize.toFixed(2)} (run kept on the floor)`); p.size = +newSize.toFixed(2); }
            if (Math.abs(z1 - z0) > .04) { notes.push(`stairs kept on the floor (distance ${p.distance} -> ${z1})`); p.distance = +z1.toFixed(2); }
          }
        }
      }
    }
    const hooks = hookKinds[p.kind] || [];
    if (R && hooks.includes(p.variant)) {
      if (p.variant === 'bell') {
        const hook = +(R.h - .45).toFixed(2);
        if (p.y == null || p.y < hook * .85 || p.y > R.h + .2) { notes.push(`bell hung from the ceiling (y ${p.y ?? 'default'} -> ${hook})`); p.y = hook; }
      } else if (p.y != null && (p.y > R.h + .05 || p.y < .3)) {
        const hang = +(R.h * .7).toFixed(2);
        notes.push(`${p.variant} hung from the ceiling (y ${p.y} -> ${hang})`);
        p.y = hang;
      }
    }
  }
}
function compose(input, opts = {}) {
  const plan = { ...input, camera: { ...input.camera }, parts: input.parts.map(p => ({ ...p })) }; Object.defineProperty(plan, 'layers', { value: plan.parts, enumerable: false });
  const notes = [], outdoor = !plan.room, cam0 = plan.camera;
  const brief0 = String(opts.description || plan.description || '');
  const temple = plan.parts.find(p => p.kind === 'temple_front');
  if (temple && /\btemples?\b/.test(brief0.toLowerCase())) {
    for (const p of plan.parts) {
      if (p === temple) { if (p.role !== 'subject') { p.role = 'subject'; notes.push('temple_front is the subject named by the brief'); } }
      else if (p.role === 'subject' && (p.kind === 'mountains' || p.kind === 'tower' || p.kind === 'house' || p.kind === 'hill_town')) {
        p.role = p.kind === 'mountains' ? 'backdrop' : 'support'; notes.push(`${p.kind} demoted; the brief names a temple`);
      }
    }
    if (temple.width == null && (temple.size ?? 0) >= 8) { temple.width = +((temple.size) * 1.7).toFixed(1); notes.push(`temple width set to ${temple.width} (wide colonnade)`); }
  }
  const skyP = plan.parts.find(p => p.kind === 'sky');
  if (skyP && /^(storm|overcast|smoke|streaked|banded)$/.test(skyP.variant || '')) {
    const nCloud = plan.parts.filter(p => p.kind === 'cloud').length;
    if (nCloud) { plan.parts = plan.parts.filter(p => p.kind !== 'cloud'); notes.push('cloud parts merged into the sky treatment (sky already paints weather)'); }
  }
  if (outdoor && cam0.projection !== 'three_point' && !['high'].includes(cam0.eye) && !plan.archetype.startsWith('orbit')) {
    const hz = clamp(cam0.horizon ?? .5, .4, .68); if (hz !== cam0.horizon) { notes.push(`horizon ${cam0.horizon} -> ${hz} (sky share)`); plan.camera.horizon = hz; } }
  const cam = new Camera(plan.camera);
  if (outdoor && !cam.iso && !['high'].includes(plan.camera.eye) && cam.hy < H - 8) {
    for (const p of plan.parts) { if (p.role === 'subject' || !FOREGROUND.includes(p.kind)) continue; const z = p.distance ?? (p.kind === 'grass' ? 6 : 8); if (z > 30) continue;
      const yLim = cam.hy + (H - cam.hy) * (p.kind === 'grass' ? .45 : .3);  // foreground tops stay in the lower part of the ground band; reeds lower still
      const def = { grass: .5, bush: 1, rocks: 1.2, rubble: .35, bones: .4, fence: 1.2, crystal: 1.5, gravestone: 1.2, cart: 2, scatter: 0, vines: 0 }[p.kind];
      if (def) { const cap = Math.max(.12, cam.eye - (yLim - cam.hy) * Math.max(1, z) / cam.f), s = p.size ?? def; if (s > cap) { p.size = +cap.toFixed(2); notes.push(`${p.kind} size ${s} -> ${p.size} (foreground band)`); } }
      const maxCount = { grass: z < 8 ? 4 : 7, scatter: 8, rocks: 8, rubble: 22, bones: 10, crystal: 6, gravestone: 16 }[p.kind]; if (maxCount && (p.count ?? 0) > maxCount) { notes.push(`${p.kind} count ${p.count} -> ${maxCount}`); p.count = maxCount; }
      if (p.kind === 'grass' && (p.width ?? 30) > 40) p.width = 40; } }
  for (const p of plan.parts) if (p.kind === 'chains' && (p.count ?? 0) > 3) { notes.push(`chains count ${p.count} -> 3`); p.count = 3; }
  if (plan.room) for (const p of plan.parts) if (p.kind === 'fence' && p.role !== 'subject' && (p.width ?? 10) > 5) { notes.push(`indoor fence width ${p.width ?? 'default'} -> 5`); p.width = 5; }
  // description colour and terrain words always win: a wasteland is never a grassy plain
  const brief = String(opts.description || plan.description || '');
  if (WASTELAND_RE.test(brief)) {
    const want = /\b(?:sand|desert|dune)/i.test(brief) ? 'sand' : /\b(?:scorch|burnt|cinder)/i.test(brief) ? 'scorched' : /\b(?:crack)/i.test(brief) ? 'cracked' : 'ash';
    for (const p of plan.parts) if (p.kind === 'ground' && (p.variant === 'grass' || p.variant === 'moss')) { notes.push(`wasteland ground ${p.variant} -> ${want}`); p.variant = want; }
    if (!plan.parts.some(p => p.kind === 'scatter' && p.variant === 'wasteland') && plan.parts.some(p => p.kind === 'ground')) {
      const g = plan.parts.find(p => p.kind === 'ground');
      plan.parts.push({ kind: 'scatter', variant: 'wasteland', role: 'detail', distance: 14, near: 1.2, count: 5, seed: 19 });
      notes.push('wasteland scatter added on a barren ground');
    }
  }
  // grounding: standing props sit on the floor or ground, and indoor props stay inside the room
  for (const p of plan.parts) { const hangs = HANGING[p.kind] === null || (HANGING[p.kind] || []).includes(p.variant);
    if (GROUNDED.includes(p.kind) && !hangs && p.y > .05 && !(p.kind === 'ship' && !plan.room)) { notes.push(`${p.kind} snapped to the floor (y ${p.y} -> 0)`); delete p.y; }
    if (plan.room && !cam.iso && PARTS[p.kind].space === 'ground' && !['floor', 'back_wall', 'side_walls', 'ceiling', 'wall_dressing', 'scatter', 'colonnade'].includes(p.kind) && (p.distance ?? 0) > plan.room.d - .8) { notes.push(`${p.kind} pulled inside the room (distance ${p.distance} -> ${plan.room.d - .8})`); p.distance = plan.room.d - .8; } }
  attachSupport(plan, notes);
  // clutter and light: few bones and rubble indoors, one chains group, one light-ray source, no box frame over an interior
  const drop = new Set(); let rays = 0, chainsSeen = 0;
  plan.parts.forEach((p, j) => { if (p.role === 'subject') return;
    if (plan.room && p.kind === 'bones' && ((p.count ?? 8) > 6 || (p.width ?? 2) > 4)) { notes.push(`indoor bones count ${p.count ?? 8} -> 6`); p.count = Math.min(6, p.count ?? 8); p.width = Math.min(4, p.width ?? 2); }
    if (plan.room && p.kind === 'rubble' && p.variant !== 'heap' && (p.count ?? 10) > 10) { notes.push(`indoor rubble count ${p.count} -> 10`); p.count = 10; }
    if (plan.room && p.kind === 'scatter' && (p.count ?? 8) > 4) { p.count = 4; }
    if (p.kind === 'chains' && plan.room && chainsSeen++ > 0) { drop.add(j); notes.push(`dropped extra chains (part ${j})`); }
    if (p.kind === 'chains' && (p.count ?? 3) > 2 && plan.room) p.count = 2;
    if (p.kind === 'light_rays') { if (rays++ > 0) { drop.add(j); notes.push(`dropped extra light_rays (part ${j})`); } else if (plan.room) { if (p.variant === 'god_rays') { p.variant = 'shafts'; notes.push('indoor god_rays -> shafts'); } if (p.variant !== 'spot' && (p.y ?? .3) > .15) { p.y = .02; notes.push('indoor light rays fall from the top of the frame'); } } }
    if (p.kind === 'arch_frame' && plan.room && !['interior_window_view', 'cockpit_bridge'].includes(plan.archetype)) { drop.add(j); notes.push(`dropped arch_frame over an interior (part ${j})`); } });
  if (plan.parts.some(p => p.kind === 'chains')) for (const p of plan.parts) if (p.kind === 'wall_dressing' && p.variant === 'chains') { p.variant = 'cobwebs'; notes.push('wall_dressing chains -> cobwebs (a chains part exists)'); }
  // ground and floor distance is the far extent: a value under 80 m leaves a hole of sky under distant buildings
  for (const p of plan.parts) {
    if ((p.kind === 'ground' || p.kind === 'dunes' || p.kind === 'sea') && (p.distance ?? 4000) < 400) { notes.push(`${p.kind} distance ${p.distance} -> 4000 (it is the far edge of the ground)`); p.distance = 4000; }
    if (p.kind === 'floor' && plan.room && (p.distance ?? 60) < plan.room.d) { notes.push(`floor distance ${p.distance} -> ${plan.room.d}`); p.distance = plan.room.d; } }
  // rails and rivers run to a vanishing point, not a short near band (even when they are not the subject)
  for (const p of plan.parts) {
    if (p.kind === 'road' && ['rail', 'rail_bend'].includes(p.variant)) {
      if (plan.room) { if (p.variant === 'rail_bend') { p.variant = 'rail'; notes.push('indoor rail_bend -> rail, centered under the tunnel'); } p.x = .5; const far = Math.max(plan.room.d * 1.05, p.distance ?? 0, 20); if ((p.distance ?? 0) < far) { notes.push(`indoor rail distance ${p.distance ?? 'default'} -> ${+far.toFixed(1)}`); p.distance = +far.toFixed(1); } }
      else if ((p.distance ?? 400) < 80) { notes.push(`rail distance ${p.distance} -> 300 (it is the far end of the track)`); p.distance = 300; } }
    if (p.kind === 'river' && (p.distance ?? 400) < 40) { notes.push(`river distance ${p.distance} -> 400 (it is the far end of the river)`); p.distance = 400; } }
  // a mine or cave floor is dirt or gravel, never tiles; add ballast under the rails
  const tunnel = plan.parts.find(p => p.kind === 'side_walls' && /cave|tunnel|sewer|lava_tube/.test(p.variant || ''));
  if (plan.room && tunnel) { const TILE = ['flagstone', 'marble_tile', 'checker', 'mosaic', 'planks', 'cobble', 'carpet'];
    for (const p of plan.parts) if (p.kind === 'floor' && TILE.includes(p.variant)) { notes.push(`tunnel floor ${p.variant} -> packed_earth`); p.variant = 'packed_earth'; p.material = 'ground'; }
    if (!plan.parts.some(p => p.kind === 'floor')) { plan.parts.push({ kind: 'floor', variant: 'packed_earth', role: 'support', material: 'ground', distance: plan.room.d }); notes.push('tunnel floor: packed_earth'); } }
  // an interior that is missing its shell gets walls and a ceiling, so a planet cannot show through a missing wall
  if (plan.room && !cam.iso) {
    const has = k => plan.parts.some(p => p.kind === k), kit = KITS[plan.genre] || {};
    if (!has('side_walls')) { plan.parts.push({ kind: 'side_walls', variant: kit.feat || 'plain', role: 'support', material: 'stone' }); notes.push('added missing side_walls'); }
    if (!has('ceiling') && !tunnel) { plan.parts.push({ kind: 'ceiling', variant: kit.ceil || 'flat', role: 'support', material: 'stone' }); notes.push('added missing ceiling'); }
    if (!has('floor')) { plan.parts.push({ kind: 'floor', variant: kit.floor || 'flagstone', role: 'support' }); notes.push('added missing floor'); } }
  // sky bodies behind windows: keep a visible disc and limb, and do not wash them with haze
  const windows = plan.parts.some(p => (p.kind === 'back_wall' && /window|viewport|window_bank/.test(p.variant || '')) || (p.kind === 'side_walls' && /windows|glass/.test(p.variant || '')));
  if (plan.room && windows) {
    const bw = plan.parts.find(p => p.kind === 'back_wall' && /window|viewport|window_bank/.test(p.variant || ''));
    if (bw) { const z = plan.room.d, vx = (plan.camera.vanish ?? .5) * W; let best = { x: .5, y: .3, score: -1 };
      const mid = cam.project(cam.worldX(bw.x ?? .5, z), plan.room.h * .62, z);
      if (plan.camera.projection === 'one_point') best = { x: mid[0] / W, y: mid[1] / H, score: 1 };
      else for (const t of [.12, .22, .32, .5, .68, .78, .88]) { const [sx, sy] = cam.project(cam.worldX(t, z), plan.room.h * .62, z); if (sx < 10 || sx > W - 10 || sy < 8 || sy > H * .62) continue; const score = Math.abs(sx - vx); if (score > best.score) best = { x: sx / W, y: sy / H, score }; }
      for (const p of plan.parts) if (['planet', 'moon', 'sun'].includes(p.kind)) { const nx = clamp(best.x, .18, .82), ny = clamp(best.y, .2, .38); if (Math.abs((p.x ?? .5) - nx) > .06 || Math.abs((p.y ?? .3) - ny) > .06) notes.push(`${p.kind} moved into the window (${p.x},${p.y} -> ${nx.toFixed(2)},${ny.toFixed(2)})`); p.x = +nx.toFixed(2); p.y = +ny.toFixed(2); if ((p.size ?? .1) < .28) p.size = .32; } }
    for (const p of plan.parts) if (['planet', 'moon', 'sun'].includes(p.kind) && (p.size ?? .1) > .42) { notes.push(`${p.kind} size ${p.size} -> .34 (so its limb reads through the windows)`); p.size = .34; }
    plan.parts.forEach((p, j) => { if (p.kind === 'haze' && p.variant === 'horizon') { drop.add(j); notes.push(`dropped indoor horizon haze over a window (part ${j})`); } }); }
  // a wall or fence with a height above the ground was meant to be standing on it; a close wall stays a low field wall, never a slab in the sky
  for (const p of plan.parts) if ((p.kind === 'wall_run' || p.kind === 'fence') && p.y > .05) { notes.push(`${p.kind} snapped to the ground (y ${p.y} -> 0)`); delete p.y; }
  if (outdoor) for (const p of plan.parts) if (p.kind === 'wall_run' && p.role !== 'subject' && (p.distance ?? 40) < 14) { const h0 = p.size ?? 5, w0 = p.width ?? 60; if (h0 > 1.4) { p.size = 1.2; notes.push(`near field wall height ${h0} -> 1.2`); } if (w0 > 8) { p.width = 6; notes.push(`near field wall width ${w0} -> 6 (a broken fragment, not a barrier)`); } if (!p.gaps) p.gaps = true; }
    // room shells only belong in rooms: outdoors, side walls, ceilings and back walls turn a landscape into a corridor
  if (outdoor) plan.parts.forEach((p, j) => { if (['side_walls', 'ceiling', 'back_wall', 'wall_dressing'].includes(p.kind)) { drop.add(j); notes.push(`dropped ${p.kind} outdoors (part ${j})`); } });
  for (const j of [...drop].sort((a, b) => b - a)) plan.parts.splice(j, 1);
  // a structural part cannot be the subject: hand the role to the best drawable part
  const si = plan.parts.findIndex(p => p.role === 'subject');
  if (si >= 0 && STRUCTURAL.includes(plan.parts[si].kind)) { const rank = q => STRUCTURAL.includes(q.kind) ? 0 : PARTS[q.kind].role === 'subject' ? 4 : PARTS[q.kind].space === 'ground' && !FOREGROUND.includes(q.kind) ? 3 : ['planet', 'moon'].includes(q.kind) ? 2 : PARTS[q.kind].space === 'ground' ? 1 : 0;
    let bj = -1; plan.parts.forEach((q, j) => { if (rank(q) > (bj < 0 ? 0 : rank(plan.parts[bj]))) bj = j; });
    if (bj >= 0) { notes.push(`subject moved from ${plan.parts[si].kind} (structural) to ${plan.parts[bj].kind}`); plan.parts[si].role = PARTS[plan.parts[si].kind].role === 'subject' ? 'support' : PARTS[plan.parts[si].kind].role; plan.parts[bj].role = 'subject'; } }
  // haze must not swallow the mountains behind it
  if (outdoor && plan.parts.some(p => p.kind === 'mountains')) for (const p of plan.parts) if (p.kind === 'haze' && ['horizon', 'dust'].includes(p.variant) && ((p.count ?? 6) > 4 || (p.size ?? .12) > .1)) { notes.push(`haze ${p.variant} thinned so the mountains read`); p.count = Math.min(4, p.count ?? 6); p.size = Math.min(.1, p.size ?? .12); }
  // windows in a room that has a planet, moon or stars in its sky look out onto it
  if (plan.room && plan.parts.some(p => ['planet', 'moon', 'stars', 'nebula'].includes(p.kind))) for (const p of plan.parts) if (p.kind === 'side_walls' && p.variant === 'windows') { p.variant = 'glass'; notes.push('side_walls windows -> glass (the sky outside has a planet, moon or stars)'); }
  preserveOpenings(plan, opts.keep, notes);
  foregroundInterest(plan, cam, notes);
  if (opts.fit === false) return { plan, notes };
  const skyIdx = plan.parts.map((q, j) => j).filter(j => plan.parts[j].kind === 'sky'), band = groundBand(cam);
  const alone = (i) => render(plan, { only: [...skyIdx, i] }).coverage[i];
  plan.parts.forEach((p, i) => { if (p.role !== 'subject' || PARTS[p.kind].space !== 'ground') return;
    if (LINEAR.includes(p.kind)) { // a road or river subject runs away from the viewer: keep it long, and narrow it when it floods the frame
      const far0 = p.distance ?? 400; if (far0 < 40) { p.distance = p.kind === 'road' ? 300 : 400; notes.push(`${p.kind} distance ${far0} -> ${p.distance} (it is the far end of a ${p.kind})`); }
      for (let k = 0, a0 = alone(i); k < 3 && a0 > 14000; k++) { const w0 = p.width ?? (p.kind === 'road' ? 4 : 6); p.width = +Math.max(1.5, w0 * .6).toFixed(1); a0 = alone(i); notes.push(`${p.kind} width ${w0} -> ${p.width} (${a0} px)`); } return; }
    let a = alone(i);
    if (a < 400 || (a > 14000 && FLAT.includes(p.kind) && !(p.kind === 'stairs' && plan.room))) { const orig = { distance: p.distance, size: p.size, width: p.width, x: p.x }, d0 = p.distance ?? 30, flat = FLAT.includes(p.kind);
      const ds = [d0 * .6, d0 * .4, d0 * 1.6, d0 * 2.5]; if (band) ds.unshift(lerp(band[0], band[1], .35), lerp(band[0], band[1], .6)); if (cam.iso) ds.unshift(20);
      let best = { a, set: orig };
      outer: for (const mul of [1, 1.6, 2.5]) for (const d of ds) { p.distance = clamp(d, 1, 6000);
        if (p.kind === 'stairs' && plan.room) { const tot = (p.variant === 'spiral' ? (p.width ?? 6) / 2 : ((mul !== 1 ? (orig.size ?? 3) * mul : (orig.size ?? 3)) * (p.variant === 'dais' ? .6 / Math.max(.1, orig.size ?? 3) * (orig.count ?? 3) : 1.6))); if (p.distance + tot > plan.room.d - .5) continue; } if (mul !== 1) { if (p.size != null || !flat) p.size = (orig.size ?? (PARTS[p.kind].defaultSize || 4)) * mul; if (flat || p.width != null) p.width = (orig.width ?? 8) * mul; }
        if (p.x != null && (p.x < .1 || p.x > .9)) p.x = .5; const k = alone(i), score = v => v <= 6000 ? v : 6000 - (v - 6000) * .5; if (score(k) > score(best.a)) best = { a: k, set: { distance: p.distance, size: p.size, width: p.width, x: p.x } }; if (k >= 400 && k <= 6000) break outer; }
      Object.assign(p, best.set); for (const key of ['distance', 'size', 'width', 'x']) if (p[key] === undefined) delete p[key];
      if (best.a !== a) notes.push(`subject ${p.kind} refitted: distance ${orig.distance ?? 'default'} -> ${+(+p.distance).toFixed(1)} (${a} -> ${best.a} px)`); a = best.a; }
    if (a >= 120) for (let pass = 0; pass < 2; pass++) { const full = render(plan); if (full.coverage[i] >= a * .55) break; const sb = full.bounds[i] || render(plan, { only: [...skyIdx, i] }).bounds[i]; if (!sb) break;
      const alonePlan = render(plan, { only: [...skyIdx, i] }), solo = alonePlan.bounds[i]; if (!solo) break; const sd = p.distance ?? 30, sx = p.x ?? .5;
      plan.parts.forEach((q, j) => { if (j === i || PARTS[q.kind].space !== 'ground' || ['ground', 'floor', 'sea', 'dunes', 'back_wall', 'side_walls', 'ceiling', 'wall_dressing', 'scatter', 'road', 'river', 'lake', 'ground_detail'].includes(q.kind)) return; if ((q.distance ?? 30) >= sd) return;
        const b = full.bounds[j]; if (!b || b[2] < solo[0] || b[0] > solo[2] || b[3] < solo[1] || b[1] > solo[3]) return;
        if (FOREGROUND.includes(q.kind) && q.kind !== 'cart') { q.size = +((q.size ?? .8) * .6).toFixed(2); q.x = (q.x ?? .5) < sx ? Math.max(.02, (q.x ?? .5) - .2) : Math.min(.98, (q.x ?? .5) + .2); }
        else if (q.kind === 'wall_run' || q.kind === 'fence') { q.size = +((q.size ?? 5) * .5).toFixed(2); q.width = Math.min(q.width ?? 60, 40); q.x = (q.x ?? .5) <= sx ? Math.max(.04, sx - .4) : Math.min(.96, sx + .4); }
        else q.x = (q.x ?? .5) <= sx ? Math.max(.04, sx - .34) : Math.min(.96, sx + .34);
        notes.push(`moved ${q.kind} (part ${j}) off the subject`); }); } });
  attachSupport(plan, notes);
  return { plan, notes };
}
// Plan checks a model can act on. The subject must exist, read at thumbnail size and not be hidden by nearer parts.
function problems(plan, opts = {}) {
  const out = [], n = plan.parts.length; if (n < (opts.minParts ?? 4)) out.push(`only ${n} parts; use at least ${opts.minParts ?? 4} (sky or walls, ground or floor, a subject, and supporting detail)`);
  const subj = plan.parts.map((p, i) => [p, i]).filter(([p]) => p.role === 'subject'); if (!subj.length) out.push('no part has role "subject"; mark exactly one part as the subject');
  if (subj.length > 2) out.push(`${subj.length} parts are marked subject; keep one (two at most)`);
  if (!plan.parts.some(p => p.kind === 'sky' || p.kind === 'side_walls' || p.kind === 'back_wall' || p.kind === 'cave_frame')) out.push('nothing covers the background; add a sky part, or back_wall and side_walls for interiors');
  if (!plan.parts.some(p => ['ground', 'floor', 'sea', 'dunes'].includes(p.kind)) && !plan.archetype.startsWith('orbit')) out.push('no ground; add a ground, floor or sea part');
  if (opts.render !== false && subj.length && plan.palette && plan.palette.ramps) { const full = render(plan); for (const e of full.errors) out.push(e);
    for (const [p, i] of subj) { if (STRUCTURAL.includes(p.kind)) continue; const vis = full.coverage[i], alone = render(plan, { only: plan.parts.map((q, j) => j).filter(j => j === i || PARTS[plan.parts[j].kind].space === 'sky' && plan.parts[j].kind === 'sky') }).coverage[i];
      const cam = new Camera(plan.camera), band = groundBand(cam), hint = band ? `; in this camera the ground shows between about ${Math.round(band[0])} and ${Math.round(band[1])} m, so place it near ${Math.round(lerp(band[0], band[1], .4))} m` : '';
      const flatHint = FLAT.includes(p.kind) ? ` (${p.kind} lies flat on the ground; in high, low or three-point views prefer an upright subject such as a statue, crystal, furniture, fire or column)` : '';
      const minVis = Math.round(120 * W * H / (VIEW_W * VIEW_H));
      if (alone < minVis) out.push(`the subject (part ${i}, ${p.kind}) covers only ${alone} pixels; make it bigger or move it to an honest distance${hint}${flatHint}`);
      else if (vis < alone * .45) out.push(`the subject (part ${i}, ${p.kind}) is ${Math.round(100 - vis / alone * 100)}% hidden by nearer parts; move occluders aside or bring the subject forward`); } }
  if (opts.requirePalette || opts.description || plan.description) out.push(...colorProblems(opts.description || plan.description, plan));
  if ((opts.requirePalette || opts.description) && !(plan.lights && plan.lights.length) && !plan.light)
    out.push('the plan has no lights; return a lights array of the sources that fit the description, each with kind, x, y, colour, intensity and falloff');
  if (opts.requireCamera || opts.requirePalette || opts.description) {
    if (!plan.camera || !plan.camera.projection) out.push(`the plan has no camera.projection; choose one of ${PROJECTIONS.join(', ')} to fit the description and the scene`);
    else if (!PROJECTIONS.includes(plan.camera.projection)) out.push(`camera.projection "${plan.camera.projection}" is not a known projection; use one of ${PROJECTIONS.join(', ')}`);
  }
  if (opts.requireTerrain || opts.requirePalette || opts.description) out.push(...terrainProblems(opts.description || plan.description, plan));
  return out;
}
function validate(input, opts = {}) { const { plan, problems: p0 } = normalize(input, opts); const p1 = problems(plan, opts); return { ok: !p0.length && !p1.length, plan, problems: [...p0, ...p1] }; }
function vocabulary() { const kinds = {}; for (const k of KINDS) kinds[k] = { space: PARTS[k].space, role: PARTS[k].role, variants: PARTS[k].variants }; return { archetypes: ARCHETYPE_IDS, genres: GENRES, projections: PROJECTIONS, eyes: Object.keys(EYES), lenses: Object.keys(LENSES), lights: LIGHTS, states: STATES, roles: PART_ROLES, materials: ROLES, textures: WALL_STYLES, terrainTypes: TERRAIN_TYPES, kinds, fields: FIELDS }; }
function paint(ctx, plan, opts = {}) { const r = render(plan, opts), img = ctx.createImageData(VIEW_W, VIEW_H); img.data.set(r.rgba); ctx.putImageData(img, 0, 0); return r; }
return { version: VERSION, width: VIEW_W, height: VIEW_H, block: BLOCK / GRID, grid: GRID, PARTS, KINDS, ARCHETYPES: ARCHETYPE_IDS, ARCHETYPE_DEFAULTS: ARCHETYPES, KITS, GENRES, ROLES, PALETTE_ROLES, TEXTURES: WALL_STYLES, vocabulary, palette, retroRamps, buildPalette, parseColor, colorProblems, collectLights, sameGeometry, normalize, validate, problems, compose, template, render, paint, pickEnum, pickGenre, Camera, PROJECTIONS, TERRAIN_TYPES, terrainHeight, hasRelief, templeLayout };
});
