'use strict';
// Custom obstacle tiles: a typed list, converted to the tile1..tileN object the existing parser stores.
const C = require('./generationContracts');

const num = (minimum, maximum, optional = false) => ({ type: Number, minimum, maximum, ...(optional ? { optional: true } : {}) });
const choice = (values, optional = false) => ({ type: String, enum: values, ...(optional ? { optional: true } : {}) });
const color = () => ({ type: String, optional: true, description: 'A six-digit hex color such as #C9B27A, or primary, or secondary.' });
const op = (name, fields) => ({ op: choice([name]), ...fields });

function parameters(requiredTypes = []) {
  const required = [...new Set(requiredTypes.map(t => String(t)).filter(Boolean))];
  const count = Math.max(4, required.length);
  const minimum = Math.max(2, required.length);
  const branches = [
    op('background', { style: choice(['flat', 'dark_radial', 'horizon_glow']), color: color() }),
    op('tile_grid', { size: choice(['small', 'medium', 'large']), jitter: num(0, 1), color: color() }),
    op('column', { width: num(0.2, 0.9), height: num(0.5, 0.9), top_cap: { type: Boolean, optional: true },
      xOffset: num(-0.5, 0.5, true), solidBase: { type: Boolean, optional: true } }),
    op('block', { width: num(0.2, 0.95), height: num(0.2, 0.95), y: num(0, 1, true), color: color() }),
    op('archway', { width: num(0.3, 0.9), height: num(0.4, 0.95), thickness: num(0.08, 0.3, true) }),
    op('spire', { width: num(0.08, 0.5), height: num(0.4, 0.98) }),
    op('ruin_wall', { width: num(0.3, 0.98), height: num(0.2, 0.8) }),
    op('rubble', { count: num(2, 16) }),
    op('stairs', { steps: num(3, 12), width: num(0.3, 0.95), height: num(0.2, 0.6) }),
    op('crystal_cluster', { count: num(2, 10) }),
    op('ribcage', { count: num(3, 12), span: num(0.3, 0.9, true) }),
    op('totem', { width: num(0.12, 0.45), height: num(0.4, 0.9) }),
    op('branches', { count: num(2, 7), spread: num(0, 1), length: num(0.2, 0.6, true) }),
    op('mound', { width: num(0.4, 1), height: num(0.2, 0.5) }),
    op('slabs', { count: num(2, 6), stagger: num(0, 1) }),
    op('cracks', { density: num(0, 1) }),
    op('rim_light', { side: choice(['left', 'right']) }),
    op('vignette', { strength: num(0, 1) })
  ];
  const program = require('./structuredSchema').alternatives(branches[0], branches);
  const unit = () => num(0, 1);
  const tile = { type: {
    type: C.nonblankText(undefined, 'Distinct lowercase snake_case tile type. Required types must be copied exactly.'),
    spriteSpec: { type: {
      profile: choice(['flat', 'cylinder', 'slab', 'arch', 'block']),
      depth: num(0, 1), heightRatio: num(0.4, 1.2), baseWidth: num(0.2, 1), gridWidth: num(0.2, 1),
      detail: { type: {
        bandCount: num(0, 8), grooveCount: num(0, 12), grooveDepth: num(0, 1), taper: num(0, 0.3),
        baseHeight: num(0, 0.3), capHeight: num(0, 0.3), baseFlare: num(0, 0.3), capFlare: num(0, 0.3),
        wear: unit(), chips: unit(), cracks: unit(), noise: unit(),
        skin: choice(['none', 'mosaic', 'zigzag', 'circuit', 'marble', 'plaid', 'grid', 'banded', 'tiles']),
        skinStrength: unit(),
        carving: choice(['none', 'chevrons', 'spiral', 'runes', 'glyphs', 'vines']),
        accentColor: { type: String, pattern: '^#[0-9a-fA-F]{6}$' },
        accentStrength: unit()
      } }
    } },
    procedure: { type: {
      material: choice(['stone', 'obsidian', 'ash', 'bone', 'rust', 'crystal', 'marble', 'metal', 'wood']),
      program: { type: [program], minItems: 1 }
    } }
  } };
  return { tiles: { type: [tile], minItems: minimum, maxItems: count,
    description: 'One complete tile object per entry. Include every required type exactly: ' + JSON.stringify(required) } };
}

function decode(value, requiredTypes = []) {
  if (!value || !Array.isArray(value.tiles) || !value.tiles.length) throw Error('Return tiles as a nonempty array of complete tile objects.');
  const types = value.tiles.map(t => String(t?.type || '').toLowerCase());
  const missing = [...new Set(requiredTypes.map(t => String(t)))].filter(t => t && !types.includes(t.toLowerCase()));
  if (missing.length) throw Error('Include one tile for every required type, copied exactly. Missing: ' + missing.join(', ') + '.');
  if (new Set(types).size !== types.length) throw Error('Every tile must have a distinct type.');
  return value;
}

async function generate($, requiredTypes = []) {
  const p = parameters(requiredTypes);
  await $.user('FINAL OUTPUT FORMAT: Return one JSON object whose "tiles" field is an ARRAY of ' + p.tiles.minItems + ' to ' +
    p.tiles.maxItems + ' complete tile objects. ' +
    'Every array entry has type, spriteSpec and procedure; procedure contains material and an ordered program. ' +
    'Include every required type exactly as written: ' + JSON.stringify([...new Set(requiredTypes)]) +
    '. Use each drawing operation only with the fields allowed for that operation.');
  const result = await C.request($, { component: 'custom-tiles', parameters: p, strictAnswer: true,
    validate: value => decode(value, requiredTypes) });
  if (!result.value) throw result.error || Error('No valid custom tiles were generated.');
  const tiles = Object.fromEntries(result.value.tiles.map((tile, i) => ['tile' + (i + 1), tile]));
  return { content: JSON.stringify({ tiles }) };
}

module.exports = { parameters, decode, generate };
