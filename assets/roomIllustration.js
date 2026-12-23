(function(root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./designCatalog') : root.DesignCatalog,
    name => node ? require('../retort/worldFlags').on(name) : root.HolodekFlags?.[name] === true,
    node ? require('./genreExpansion') : root.GenreExpansion,
    node ? require('./sceneryGrammar') : root.SceneryGrammar);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoomIllustration = api;
})(typeof window === 'object' ? window : globalThis, function(Catalog, flagFn, Expansion, Grammar) {
  'use strict';
  if (!Grammar) throw Error('Scenery grammar must load before room illustrations.');
  const flag = flagFn || (() => false);
  const width = 320, height = 200;
  const palette = ['#000000', '#ffffff', '#883932', '#67b6bd', '#8b3f96', '#55a049', '#40318d', '#d6cf6a',
    '#a86432', '#68451d', '#bf6c78', '#424242', '#777777', '#a0cf83', '#7869c4', '#aaaaaa'];
  const kinds = ['ridge', 'wall', 'pillar', 'arch', 'portico', 'stairs', 'door', 'building', 'bridge',
    'tree', 'roots', 'pool', 'river', 'crystal', 'stalactite', 'statue', 'grave', 'obelisk', 'brazier',
    'fresco', 'mosaic', 'rubble', 'grass', 'mist', 'sun', 'moon', 'cloud', 'mountain', 'dunes', 'tower', 'citadel', 'road', 'stars'];
  const framedKinds = ['smoke', 'floor', 'channel', 'light_rays', 'window', 'table', 'ceiling', 'flame'];
  const contourKinds = new Set(['ridge', 'mountain', 'dunes', 'cliff', 'cloud', 'smoke', 'ceiling', 'pool', 'river', 'lava', 'flame']);
  const skylineKinds = new Set(['building', 'tower', 'citadel']);
  const maxCustomInk = 6;
  const patterns = ['plain', 'stone', 'sand', 'tiles', 'cracked', 'ripples', 'stipple'];
  // Legacy catalog pictures keep their larger pixel blocks. Retro color mapping is separate.
  const catalogOn = !!Catalog && flag('ART_CATALOG'), pixelOn = !!Catalog && flag('ROOM_PIXEL');
  const rasterVersion = plan => plan?.framing?.density === 'fine' ? 12 : plan?.framing ? 11 : 2;
  const catalogKinds = catalogOn ? Catalog.ILLUSTRATION_KINDS.filter(k => !kinds.includes(k)) : [], allKinds = [...new Set([...kinds, ...framedKinds, ...catalogKinds,
    ...(Expansion && flag('ARCHITECTURE_EXPANSION') ? Object.keys(Expansion.SHAPES) : [])])];
  const color = c => /^#[0-9a-f]{6}$/i.test(c) || Number.isInteger(c) && c >= 0 && c < palette.length;
  const materialNames = ['stone', 'masonry', 'cloth', 'metal', 'crystal', 'water', 'sky', 'sand', 'wood', 'foliage', 'earth'];
  const detailLevels = ['sparse', 'moderate', 'rich'];
  const rampSteps = ['highlight', 'light', 'mid', 'shade', 'shadow', 'deepShadow'];
  const accentUsages = ['sky', 'ground', 'crystal', 'masonry', 'glow', 'water', 'vegetation', 'metal', 'light'];
  const depthBands = ['far', 'mid', 'foreground'];
  const stampTypes = ['crack', 'carving', 'tuft', 'silhouette', 'gravel', 'moss', 'ripples', 'tiles'];
  const variantNames = ['fluting', 'cracks', 'weathering', 'base', 'capital', 'ridges', 'snowcap', 'scree', 'pinnacle', 'jagged', 'stones', 'moss', 'erosion', 'dense', 'wisp'];
  const colorRoles = ['sky', 'ground', 'shadow', 'stone', 'accent', 'light'];
  const framingEmphases = ['landmark', 'distributed', 'vista'];
  const subjectDistances = ['near', 'middle', 'distant'];
  const projections = ['one_point', 'two_point', 'three_point', 'isometric'];
  const brushes = ['solid', 'cluster', 'hatch'];
  const inkTextures = ['solid', 'stipple', 'hatch', 'crosshatch'];
  const inkDirections = ['rising', 'falling', 'horizontal', 'vertical'];
  const inkPoint = '(?:100|[1-9]?[0-9])';
  const inkPair = `${inkPoint},${inkPoint}`;
  const inkCoordinates = `${inkPair}(?: ${inkPair}){2,17}`;
  const inkOutline = new RegExp(`^${inkCoordinates}$`);
  const inkPlanPattern = `^(?:${inkTextures.join('|')})(?:-(?:${inkDirections.join('|')}))? ${inkCoordinates}$`;
  const inkPlan = new RegExp(inkPlanPattern);
  const MATERIAL_PRESETS = {
    stone: { contrast: 1, lift: 0.02, tint: [2, 1, 0] }, masonry: { contrast: 1.08, lift: 0, tint: [4, 2, 0] },
    cloth: { contrast: 0.68, lift: 0.08, tint: [6, -2, 4] }, metal: { contrast: 1.48, lift: 0.04, tint: [-2, -2, 2] },
    crystal: { contrast: 1.28, lift: 0.12, tint: [4, 8, 16] }, water: { contrast: 1.12, lift: 0.06, tint: [-6, 4, 12] },
    sky: { contrast: 0.62, lift: 0.1, tint: [2, 4, 12] }, sand: { contrast: 0.85, lift: 0.08, tint: [12, 4, -6] },
    wood: { contrast: 0.95, lift: 0.02, tint: [8, 2, -6] }, foliage: { contrast: 0.9, lift: 0.04, tint: [-6, 10, -4] },
    earth: { contrast: 0.9, lift: 0, tint: [6, 2, -2] }
  };
  const BAYER4 = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const STAMPS8 = {
    crack: ['........','...#....','..#.....','..##....','.#..#...','.#......','#..#....','........'],
    carving: ['...++...','..+##+..','.+#..#+.','+#....#+','+#....#+','.+#..#+.','..+##+..','...++...'],
    tuft: ['...#....','..#.#...','.#.#.#..','...#....','..#.#...','.#..#.#.','...#....','....#...'],
    silhouette: ['...##...','..#..#..','..#..#..','...##...','..#..#..','..#..#..','.##..#..','##....#.'],
    gravel: ['.#...#..','...#..#.','#.#....#','..#.#...','.#...#.#','...#....','#..#.#..','.#....#.'],
    moss: ['..#.#...','.#.###..','..###.#.','.###.#..','#.#..#..','.###.#..','..#.#.#.','...#....'],
    ripples: ['........','..+++...','......+.','++++....','......+.','...+++..','.+......','........'],
    tiles: ['#######.','#.....#.','#.....#.','#.....#.','#.....#.','#.....#.','#######.','........']
  };
  const STAMPS16 = {
    crack: ['................','......#.........','.....#..........','....##..........','...#..#.........','...#....#.......','..#......#......','..#.#...........','.#...#..........','.#..............','#.....#.........','......#.........','.....#..........','....#...........','...#............','................'],
    carving: ['.......++.......','......+##+......','....++#..#++....','...+#......#+...','..+#........#+..','.+#..........#+.','+#....####....#+','+#...#....#...#+','+#...#....#...#+','+#....####....#+','.+#..........#+.','..+#........#+..','...+#......#+...','....++#..#++....','......+##+......','.......++.......']
  };
  function hexOf(c) { return typeof c === 'number' ? palette[c] : c; }
  function rgbOf(c) { c = hexOf(c); return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); }
  function hexFromRgb(rgb) { return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
  function mixHex(a, b, t) { const A = rgbOf(a), B = rgbOf(b); return hexFromRgb(A.map((v, i) => v * (1 - t) + B[i] * t)); }
  function shadeRamp(pigment, preset) {
    const contrast = Math.max(1.15, preset?.contrast ?? 1.2), lift = Math.min(preset?.lift ?? 0, 0.04), tint = (preset?.tint ?? [0, 0, 0]).map(v => v * 0.35);
    const base = rgbOf(pigment);
    const luma = base[0] * .3 + base[1] * .59 + base[2] * .11;
    const chroma = base.map(v => v - luma);
    const tone = (lumaTarget) => {
      const l = Math.max(0, Math.min(255, luma + (lumaTarget - luma) * contrast + lift * 255));
      return hexFromRgb(chroma.map((c, i) => l + c * 1.08 + tint[i]));
    };
    const mid = hexFromRgb(base.map((v, i) => v + tint[i]));
    return { highlight: tone(Math.min(245, luma + 78)), light: tone(Math.min(230, luma + 44)), mid,
      shade: tone(Math.max(18, luma - 32)), shadow: tone(Math.max(12, luma - 68)), deepShadow: tone(Math.max(8, luma - 104)) };
  }
  function rampFromCustom(colors) {
    if (colors.length === 6) return Object.fromEntries(rampSteps.map((s, i) => [s, colors[i]]));
    const out = {};
    for (let i = 0; i < rampSteps.length; i++) {
      const f = i / (rampSteps.length - 1) * (colors.length - 1), lo = Math.floor(f), hi = Math.min(colors.length - 1, lo + 1);
      out[rampSteps[i]] = lo === hi ? colors[lo] : mixHex(colors[lo], colors[hi], f - lo);
    }
    return out;
  }
  function parseMaterialSpec(value) {
    if (value === 'none' || value == null) return null;
    if (typeof value === 'string') {
      if (!materialNames.includes(value)) throw Error('Invalid material name.');
      return { name: value };
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid material specification.');
    const out = {};
    const n = value.name || value.material;
    if (n !== undefined && n !== 'none') {
      if (!materialNames.includes(n)) throw Error('Invalid material name.');
      out.name = n;
    }
    if (value.steps !== undefined) {
      if (!Array.isArray(value.steps) || !value.steps.length || value.steps.length > 6 || value.steps.some(s => !rampSteps.includes(s))) throw Error('Invalid material steps.');
      out.steps = [...value.steps];
    }
    if (value.ramp !== undefined && value.ramp !== "none" && value.ramp !== "") {
      const ramp = Array.isArray(value.ramp) ? value.ramp : String(value.ramp).split(',').map(s => s.trim()).filter(Boolean);
      if (ramp.length < 2 || ramp.length > 8 || ramp.some(c => typeof c !== 'string' || !color(c))) throw Error('Invalid custom material ramp.');
      out.ramp = [...ramp];
    }
    if (!out.name && !out.ramp) throw Error('Material needs a name or custom ramp.');
    return out;
  }
  function validateMaterials(raw) {
    const map = {}, targets = new Set([...colorRoles, ...allKinds]);
    const add = (kind, spec) => { if (!targets.has(kind)) throw Error('Invalid materials kind ' + kind + '.'); if (spec) map[kind] = spec.name && !spec.ramp && !spec.steps ? spec.name : spec; };
    if (Array.isArray(raw)) {
      if (raw.length > 40) throw Error('Invalid materials list.');
      for (const item of raw) {
        if (!item || typeof item !== 'object') throw Error('Invalid materials entry.');
        add(item.kind, parseMaterialSpec(item.ramp || item.steps || (item.material && item.material !== 'none') || item.name ? item : item.material));
      }
    } else if (raw && typeof raw === 'object') {
      for (const [kind, value] of Object.entries(raw)) add(kind, parseMaterialSpec(value));
    } else throw Error('Invalid materials.');
    return map;
  }
  function validateAccents(raw) {
    if (raw.length > 2) throw Error('Room art allows at most two accent pigments.');
    return raw.map((a, i) => {
      if (!a || !color(a.color) || !accentUsages.includes(a.usage)) throw Error('Invalid accent ' + i + '.');
      return { color: a.color, usage: a.usage };
    });
  }
  function validateDetails(raw) {
    if (raw.length > 48) throw Error('Invalid details list.');
    const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
    return raw.map((d, i) => {
      const x = d?.x ?? d?.position?.x, y = d?.y ?? d?.position?.y;
      if (!d || !stampTypes.includes(d.type) || !integer(x, -80, 319) || !integer(y, -60, 199)) throw Error('Invalid detail stamp ' + i + '.');
      const out = { type: d.type, x, y };
      if (d.variant !== undefined) {
        if (typeof d.variant !== 'string' || !d.variant || d.variant.length > 24) throw Error('Invalid detail variant ' + i + '.');
        if (d.variant !== 'none' && d.variant !== 'plain') out.variant = d.variant;
      }
      if (d.w !== undefined) { if (!integer(d.w, 8, 32)) throw Error('Invalid detail size ' + i + '.'); out.w = d.w; }
      if (d.h !== undefined) { if (!integer(d.h, 8, 32)) throw Error('Invalid detail size ' + i + '.'); out.h = d.h; }
      if (d.depth !== undefined) {
        if (!depthBands.includes(d.depth)) throw Error('Invalid detail depth ' + i + '.');
        if (d.depth !== 'mid') out.depth = d.depth;
      }
      return out;
    });
  }
  function validateDither(raw) {
    if (raw === false || raw === 'off') return null;
    if (raw === 'sky' || raw === 'water' || raw === 'both' || raw === 'sky-water')
      return { pattern: 'bayer', bits: 1, targets: raw === 'both' || raw === 'sky-water' ? ['sky', 'water'] : [raw] };
    if (raw && typeof raw === 'object') {
      const pattern = raw.pattern === undefined ? 'bayer' : raw.pattern;
      if (pattern !== 'bayer') throw Error('Invalid dither pattern.');
      const bits = raw.bits === undefined ? 1 : raw.bits;
      if (bits !== 1 && bits !== 2) throw Error('Invalid dither bits.');
      const targets = raw.targets === undefined ? ['sky'] : raw.targets;
      if (!Array.isArray(targets) || !targets.length || targets.some(t => t !== 'sky' && t !== 'water')) throw Error('Invalid dither targets.');
      return { pattern, bits, targets: [...new Set(targets)] };
    }
    throw Error('Invalid dither setting.');
  }
  function optionalPlan(raw) {
    const extra = {};
    if (raw.framing !== undefined) {
      const { emphasis, distance, density } = raw.framing || {};
      if (!framingEmphases.includes(emphasis) || !subjectDistances.includes(distance)) throw Error('Invalid room art framing.');
      extra.framing = { emphasis, distance, ...(density==='fine'?{density}:{}) };
    }
    if (raw.projection !== undefined) {
      if (!projections.includes(raw.projection)) throw Error('Invalid room art projection.');
      extra.projection = raw.projection;
    }
    if (raw.detailLevel !== undefined) {
      if (!detailLevels.includes(raw.detailLevel)) throw Error('Invalid detailLevel.');
      extra.detailLevel = raw.detailLevel;
    }
    if (raw.materials !== undefined) {
      const m = validateMaterials(raw.materials);
      if (Object.keys(m).length) extra.materials = m;
    }
    if (raw.accents !== undefined) {
      if (!Array.isArray(raw.accents)) throw Error('Invalid accents.');
      if (raw.accents.length) extra.accents = validateAccents(raw.accents);
    }
    if (raw.details !== undefined) {
      if (!Array.isArray(raw.details)) throw Error('Invalid details.');
      if (raw.details.length) extra.details = validateDetails(raw.details);
    }
    if (raw.dither !== undefined) {
      const d = validateDither(raw.dither);
      if (d) extra.dither = d;
    }
    if (raw.layout !== undefined) {
      if (raw.layout === 'auto' || raw.layout === 'manual') extra.layout = raw.layout;
      else if (raw.layout && typeof raw.layout === 'object') {
        const mode = raw.layout.mode === 'manual' ? 'manual' : 'auto';
        const out = { mode };
        if (raw.layout.symmetry === 'center' || raw.layout.symmetry === 'mirror' || raw.layout.symmetry === 'none') out.symmetry = raw.layout.symmetry;
        if (typeof raw.layout.hero === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(raw.layout.hero)) out.hero = raw.layout.hero;
        if (typeof raw.layout.heroScale === 'number' && raw.layout.heroScale >= 0.3 && raw.layout.heroScale <= 0.6) out.heroScale = raw.layout.heroScale;
        extra.layout = out;
      } else throw Error('Invalid layout.');
    }
    return extra;
  }
  function layerFields(p, framed) {
    const layer = Object.fromEntries(['kind', 'x', 'y', 'w', 'h', 'color', 'shade', 'detail', 'count', 'pattern'].map(k => [k, p[k]]));
    if (p.ink !== undefined) {
      let drawing = p.ink;
      if (typeof drawing === 'string' && inkPlan.test(drawing)) {
        const space = drawing.indexOf(' '), [texture, direction] = drawing.slice(0, space).split('-');
        drawing = { outline: drawing.slice(space + 1), texture, direction };
      }
      const { outline, texture, direction } = drawing || {};
      if (typeof outline !== 'string' || outline.length > 143 || !inkOutline.test(outline) ||
          !inkTextures.includes(texture) || direction !== undefined && !inkDirections.includes(direction)) throw Error('Invalid room art ink outline or texture.');
      const points = outline.split(' ').map(pair => pair.split(',').map(Number));
      const area = points.reduce((sum, [x, y], i) => {
        const [nextX, nextY] = points[(i + 1) % points.length];
        return sum + x * nextY - nextX * y;
      }, 0);
      if (Math.abs(area) < 4) throw Error('Room art ink outline needs an enclosed shape.');
      layer.ink = { outline, texture };
      if (direction) layer.ink.direction = direction;
    }
    if (p.material !== undefined && p.material !== 'none') {
      const spec = parseMaterialSpec(p.material);
      if (spec) layer.material = spec.name && !spec.ramp && !spec.steps ? spec.name : spec;
    }
    if (p.variant !== undefined) {
      const list = Array.isArray(p.variant) ? p.variant : [p.variant];
      if (!list.length || list.length > 6 || list.some(v => v !== 'none' && !variantNames.includes(v))) throw Error('Invalid component variant.');
      const clean = list.filter(v => v && v !== 'none');
      if (clean.length) layer.variant = clean.length === 1 ? clean[0] : clean;
    }
    if (p.depth !== undefined) {
      if (!depthBands.includes(p.depth) && p.depth !== 'none') throw Error('Invalid component depth.');
      if (p.depth === 'far' || p.depth === 'foreground' || framed && p.depth === 'mid') layer.depth = p.depth;
    }
    if (p.brush !== undefined) {
      if (!brushes.includes(p.brush)) throw Error('Invalid room art pencil brush.');
      if (framed) layer.brush = p.brush;
    }
    if (p.steps !== undefined) {
      if (!Array.isArray(p.steps) || !p.steps.length || p.steps.length > 6 || p.steps.some(s => !rampSteps.includes(s))) throw Error('Invalid component ramp steps.');
      layer.steps = [...p.steps];
    }
    if (p.parts !== undefined) {
      const parts = Grammar.validateParts(p.parts);
      if (parts) layer.parts = parts;
    }
    if (p.role !== undefined) {
      const roles = ['hero', 'framing', 'backdrop', 'skyline', 'prop', 'ground', 'sky'];
      if (!roles.includes(p.role)) throw Error('Invalid component role.');
      if (p.role !== 'prop') layer.role = p.role;
    }
    if (p.assembly !== undefined) {
      const assembly = Grammar.validateAssembly(p.assembly);
      if (assembly) layer.assembly = assembly;
    }
    return layer;
  }
  function orderLayers(layers) {
    if (!layers.some(p => p.depth)) return layers;
    const rank = { far: 0, mid: 1, foreground: 2 };
    return layers.map((p, i) => ({ p, i })).sort((a, b) => (rank[a.p.depth || 'mid'] - rank[b.p.depth || 'mid']) || (a.i - b.i)).map(x => x.p);
  }
  const skyKinds = new Set(['sun', 'moon', 'stars', 'cloud']);
  const terrainKinds = new Set(['mountain', 'ridge', 'cliff', 'ceiling']);
  const surfaceKinds = new Set(['road', 'channel', 'river', 'pool', 'lava', 'chasm']);
  const airKinds = new Set(['mist', 'fog_bank', 'sandstorm', 'smoke']);
  const PAINT_PASS = { sky: 0, backdrop: 1, terrain: 2, surface: 3, atmosphere: 4, object: 5 };
  function paintPass(layer, enclosed) {
    const { kind, role } = layer;
    if (role === 'sky' || skyKinds.has(kind)) return PAINT_PASS.sky;
    if (airKinds.has(kind)) return PAINT_PASS.atmosphere;
    if (role === 'backdrop' || terrainKinds.has(kind) || enclosed && kind === 'wall' && !role) return PAINT_PASS.backdrop;
    if (kind === 'floor' || kind === 'dunes') return PAINT_PASS.terrain;
    if (role === 'ground' || surfaceKinds.has(kind)) return PAINT_PASS.surface;
    return PAINT_PASS.object;
  }
  function accentKind(usage, kind) {
    return usage === 'crystal' && kind === 'crystal' || usage === 'water' && (kind === 'pool' || kind === 'river')
      || usage === 'masonry' && ['wall', 'pillar', 'arch', 'portico', 'tower', 'citadel', 'building', 'door', 'bridge', 'stairs', 'rubble'].includes(kind)
      || usage === 'glow' && ['brazier', 'sun', 'crystal', 'stars', 'lantern'].includes(kind)
      || usage === 'vegetation' && ['grass', 'tree', 'roots'].includes(kind)
      || usage === 'metal' && ['obelisk', 'door', 'gate'].includes(kind)
      || usage === 'light' && ['brazier', 'sun', 'moon', 'stars', 'lantern'].includes(kind);
  }
  function resolveRamp(spec, base) {
    if (spec.ramp) return rampFromCustom(spec.ramp);
    return shadeRamp(base, MATERIAL_PRESETS[spec.name] || MATERIAL_PRESETS.stone);
  }
  function description(room, fallback = '') {
    return [room?.description, room?.roomDescription, room?.sceneSpec?.source?.description, fallback].find(value =>
      typeof value === 'string' && value.trim().length >= 20 && !/^(?:none|undefined|null)$|^A newly discovered room to the\b/i.test(value.trim()))?.trim() || '';
  }
  function validate(raw) {
    const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
    if (!raw || !['interior', 'landscape', 'cavern', 'courtyard'].includes(raw.view) ||
        !integer(raw.horizon, 45, 150) || !integer(raw.vanishing, 40, 280) ||
        !patterns.includes(raw.groundPattern)) throw Error('Invalid room illustration perspective or ground pattern.');
    const colors = ['sky', 'ground', 'shadow', 'stone', 'accent', 'light'];
    for (const c of colors) if (!color(raw[c])) throw Error(`Invalid ${c} color (expected #RRGGBB).`);
    if (raw.ground === raw.shadow || raw.stone === raw.shadow || raw.light === raw.shadow) throw Error('Room art needs distinct material, light and shadow colors.');
    if (!Array.isArray(raw.layers) || raw.layers.length < 6 || raw.layers.length > 36) throw Error('Room art needs 6..36 component layers.');
    let inkUsed = 0;
    const unknown = [];
    const layers = raw.layers.flatMap((p, i) => {
      if (!p || typeof p.kind !== 'string' || (!allKinds.includes(p.kind) && !Grammar.isKindName(p.kind)) || !integer(p.x, -80, 319) || !integer(p.y, -60, 199) ||
          !integer(p.w, 3, 400) || !integer(p.h, 3, 260) || p.x + p.w <= 0 || p.y + p.h <= 0 ||
          !color(p.color) || !color(p.shade) || !color(p.detail) ||
          !integer(p.count, 1, 10) || !patterns.includes(p.pattern)) throw Error(`Invalid room art component ${i}.`);
      const layer = layerFields(p, !!raw.framing);
      if (raw.framing) {
        layer.kind = layer.kind === 'stair' ? 'stairs' : layer.kind === 'shaft_from_above' ? 'light_rays' : layer.kind;
        const stock = allKinds.includes(layer.kind), named = stock || Grammar.isLibraryKind(layer.kind);
        if (stock) { delete layer.parts; delete layer.assembly; }
        const skyline = layer.depth === 'far' && skylineKinds.has(layer.kind) && ['hero', 'skyline'].includes(layer.role);
        if (layer.ink) {
          const box = layer.ink.outline.split(' ').length === 4 &&
            ['0,0', '100,0', '100,100', '0,100'].every(point => layer.ink.outline.split(' ').includes(point));
          if (!named || !box && (contourKinds.has(layer.kind) || skyline)) {
            if (inkUsed < maxCustomInk) inkUsed++;
            else if (!named && !layer.parts && !layer.assembly) return [];
            else delete layer.ink;
          } else delete layer.ink;
        }
      }
      if (!allKinds.includes(layer.kind) && !Grammar.isLibraryKind(layer.kind) && !layer.parts && !layer.assembly && !(raw.framing && layer.ink)) {
        unknown.push({ index: i, kind: layer.kind });
        return [];
      }
      return [layer];
    });
    if (unknown.length) {
      const names = unknown.map(({ index, kind }) => `${index} "${kind}"`).join(', ');
      throw Object.assign(Error(`Invalid room art component: unknown kind needs a drawing recipe (${names}).`),
        { code: 'ROOM_ART_UNKNOWN_KIND', unknown });
    }
    const picks = catalogOn ? Object.fromEntries([['palette', Object.keys(Catalog.PALETTES)], ['lighting', Catalog.LIGHTING], ['composition', Catalog.COMPOSITIONS], ['motif', Catalog.ORNAMENTS]]
      .map(([k, list]) => [k, Catalog.sanitizeChoice(raw[k], list)]).filter(([, v]) => v)) : {};
    if (raw.framing && Catalog && !catalogOn) {
      for (const [key, choices] of [['composition', Catalog.COMPOSITIONS], ['lighting', Catalog.LIGHTING]]) {
        if (choices.includes(raw[key])) picks[key] = raw[key];
      }
    }
    const options = optionalPlan(raw);
    if (options.framing && (!options.projection || options.projection === 'one_point') &&
        raw.view === 'interior' && ['symmetrical_nave', 'corridor_depth'].includes(picks.composition) &&
        layers.filter(p => p.kind === 'pillar' && p.role === 'framing').length >= 4) options.layout = 'auto';
    return { view: raw.view, horizon: raw.horizon, vanishing: raw.vanishing,
      ...Object.fromEntries(colors.map(k => [k, raw[k]])), groundPattern: raw.groundPattern, layers, ...picks, ...options };
  }
  function hash(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
  function pixelate(ctx, blockHeight, sampleX = 0) {
    if (!ctx.getImageData || !ctx.putImageData) return;
    const image = ctx.getImageData(0, 0, width, height);
    const pixels = new Uint32Array(image.data.buffer, image.data.byteOffset, width * height);
    for (let y = 0; y < height; y += blockHeight) {
      const row = y * width;
      for (let i = row; i < row + width; i += 2) pixels[i + (1 - sampleX)] = pixels[i + sampleX];
      if (blockHeight === 2) pixels.copyWithin(row + width, row, row + width);
    }
    ctx.putImageData(image, 0, 0);
  }
  function finePortraitValues(ctx) {
    if (!ctx.getImageData || !ctx.putImageData) return;
    const image=ctx.getImageData(0,0,width,height),data=image.data,histogram=new Uint32Array(256);
    const luma=(r,g,b)=>(r*54+g*183+b*19)>>8;
    for(let i=0;i<data.length;i+=4)histogram[luma(data[i],data[i+1],data[i+2])]++;
    // Set value anchors from this portrait's own tonal masses. Soft shoulders
    // retain detail inside highlight and shadow instead of clipping them flat.
    let sum=0,lower=0,upper=255;
    for(let i=0;i<256;i++){
      sum+=histogram[i];
      if(sum<=width*height*.12)lower=i;
      if(sum>=width*height*.91){upper=i;break;}
    }
    lower=Math.max(8,Math.min(82,lower));upper=Math.max(lower+64,Math.min(245,upper));
    const value=new Float32Array(256);
    for(let i=0;i<256;i++){
      let mapped;
      if(i<lower)mapped=10+20*i/lower;
      else if(i>upper)mapped=218+33*(i-upper)/Math.max(1,255-upper);
      else{
        const t=(i-lower)/(upper-lower),curve=t<.5?.5*(2*t)**1.18:1-.5*(2*(1-t))**1.18;
        mapped=30+188*curve;
      }
      value[i]=i*.32+mapped*.68;
    }
    for(let i=0;i<data.length;i+=4){
      const old=luma(data[i],data[i+1],data[i+2]),next=value[old];
      // Keep each pigment's hue while widening its chroma around the new
      // luminance. Fit the whole color into gamut together, without whitening
      // bright colors or clipping individual RGB channels.
      const r=data[i]-old,g=data[i+1]-old,b=data[i+2]-old;
      const high=Math.max(r,g,b),low=Math.min(r,g,b);
      const saturation=Math.min(1.45,high>0?(255-next)/high:1.45,low<0?next/-low:1.45);
      data[i]=next+r*saturation;data[i+1]=next+g*saturation;data[i+2]=next+b*saturation;
    }
    ctx.putImageData(image,0,0);
  }
  function paint(ctx, raw, seed = 1) {
    const plan = Grammar.applyLayout(validate(raw));
    const fine=plan.framing?.density==='fine';
    const enclosed = plan.framing && ['interior', 'cavern'].includes(plan.view);
    const projection = plan.projection || 'one_point';
    const cornerView = projection === 'two_point' || projection === 'three_point';
    const iso = projection === 'isometric';
    const projectedGround = plan.framing && (plan.groundPattern === 'tiles' || enclosed && ['stone', 'cracked'].includes(plan.groundPattern));
    const sunLayer = plan.layers.find(q => q.kind === 'sun' || q.kind === 'moon');
    const framedLight = plan.framing ? roomLight(plan, sunLayer) : null;
    const [leftVP, rightVP] = [[plan.vanishing - 470, plan.horizon], [plan.vanishing + 470, plan.horizon]];
    const backEdge = enclosed ? Math.round(plan.horizon + (height - plan.horizon) * .28) : plan.horizon;
    const wallDepth = (backEdge - plan.horizon) / Math.max(1, height - 12 - plan.horizon);
    const farWall = {
      x: Math.round(plan.vanishing * (1 - wallDepth)),
      y: Math.round(plan.horizon * (1 - wallDepth)),
      w: Math.round(width * wallDepth),
    };
    farWall.h = backEdge - farWall.y;
    const point = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    const intersect = (a, b, c, d) => {
      const [ux, uy] = [b[0] - a[0], b[1] - a[1]], [vx, vy] = [d[0] - c[0], d[1] - c[1]];
      const det = ux * vy - uy * vx;
      return Math.abs(det) < .001 ? null : point(a, b, ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / det);
    };
    const facePoint = (q, u, v) => point(point(q[0], q[1], u), point(q[3], q[2], u), v);
    const subface = (q, l, t, r, b) => [facePoint(q, l, t), facePoint(q, r, t), facePoint(q, r, b), facePoint(q, l, b)];
    let state = hash(seed);
    let activeInk;
    const crests = new Int16Array(width).fill(-1);
    const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
    const rect = (x, y, w, h, c) => {
      const l = Math.max(0, Math.round(x)), t = Math.max(0, Math.round(y));
      const r = Math.min(width, Math.round(x + w)), b = Math.min(height, Math.round(y + h));
      if (r <= l || b <= t) return;
      ctx.fillStyle = typeof c === 'number' ? palette[c] : c;
      ctx.fillRect(l, t, r - l, b - t);
    };
    const line = (x0, y0, x1, y1, c, pressure = 0) => {
      x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
      const length = Math.max(1, dx, -dy), horizontal = dx >= -dy, phase = (x0 * .41 + y0 * .53) % 7;
      let err = dx + dy;
      for (let step = 0;; step++) {
        const weight = pressure ? 1 + Math.floor(pressure * (.33 + .60 * Math.sin(Math.PI * step / length) + .19 * Math.sin(step * .31 + phase))) : 1;
        const inset = Math.floor((weight - 1) / 2);
        rect(x0 - (horizontal ? 0 : inset), y0 - (horizontal ? inset : 0), horizontal ? 1 : weight, horizontal ? weight : 1, c);
        if (x0 === x1 && y0 === y1) break;
        const e = err * 2; if (e >= dy) { err += dy; x0 += sx; } if (e <= dx) { err += dx; y0 += sy; }
      }
    };
    const poly = (points, c, outline, texture, ink = activeInk) => {
      const lo = Math.max(0, Math.floor(Math.min(...points.map(p => p[1]))));
      const hi = Math.min(height - 1, Math.ceil(Math.max(...points.map(p => p[1]))));
      for (let y = lo; y <= hi; y++) {
        const crossings = [];
        for (let j = 0; j < points.length; j++) { const a = points[j], b = points[(j + 1) % points.length];
          if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) crossings.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
        }
        crossings.sort((a, b) => a - b);
        for (let j = 0; j + 1 < crossings.length; j += 2) {
          const left = Math.ceil(crossings[j]), right = Math.floor(crossings[j + 1]);
          if (!texture) rect(left, y, right - left + 1, 1, c);
          else for (let x = Math.max(0, left); x <= Math.min(width - 1, right); x++) rect(x, y, 1, 1, texture(x, y, left, right));
        }
      }
      if (outline !== undefined) {
        let stroke = ink?.fade ? mix(outline, c, ink.fade) : outline;
        // Near forms take a near-black contour. Distant edges stay thinner and lighter so depth still reads.
        if (plan.framing) stroke = mix('#000000', stroke, ink && ink.pressure > .4 ? Math.min(.22, .08 + ink.fade) : .72);
        for (let j = 0; j < points.length; j++) {
          const from = points[j], to = points[(j + 1) % points.length];
          const shaded = ink && ((from[0] + to[0]) / 2 - ink.centerX) * ink.side > 0;
          const underside = ink && (from[1] + to[1]) / 2 >= ink.centerY && Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]);
          line(...from, ...to, stroke, ink ? ink.pressure * (.23 + (shaded ? .57 : 0) + (underside ? .29 : 0)) : 0);
        }
      }
    };
    const ellipse = (x, y, w, h, c) => {
      for (let yy = Math.max(0, Math.round(y)); yy < Math.min(height, y + h); yy++) {
        const v = (yy + .5 - y - h / 2) / (h / 2), span = Math.sqrt(Math.max(0, 1 - v * v)) * w / 2;
        rect(x + w / 2 - span, yy, span * 2, 1, c);
      }
    };
    const mix = (a, b, t) => {
      a = typeof a === 'number' ? palette[a] : a; b = typeof b === 'number' ? palette[b] : b;
      return '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
    };
    function inkFor(p, lightX = plan.vanishing) {
      const base = Math.max(0, Math.min(1, (p.y + p.h - plan.horizon) / (height - plan.horizon)));
      const size = Math.min(1, p.w / 29, p.h / 36);
      const centerX = p.x + p.w / 2, centerY = p.y + p.h / 2;
      const distance = p.depth || (p.role === 'skyline' || base < .14 ? 'far' : base > .71 ? 'foreground' : 'mid');
      const brush = p.brush || (distance === 'far' ? 'solid' : 'cluster');
      if (distance === 'far') return { centerX, centerY, side: 1, pressure: 0, fade: .50, brush, pixel: 1 };
      const foreground = distance === 'foreground';
      const pressure = size * (foreground ? 1.28 + 2.50 * base : .66 + .92 * base);
      return { centerX, centerY, side: centerX >= lightX ? 1 : -1, pressure, fade: foreground ? .035 : .20, brush,
        pixel: fine ? foreground?2:1 : foreground ? 3 : 2 };
    }
    function pencilGrain(x, y, pixel) {
      return (BAYER4[Math.floor(y / pixel) & 3][Math.floor(x / pixel) & 3] + .5) / 16 - .5;
    }
    function planeMarks(face, pigment, shade, light, brush, spacing, phase) {
      if (brush === 'solid') return;
      const rise = Math.max(1, Math.abs(face[2][1] - face[1][1])), step = (rise > 80 ? 2 : 1) / rise;
      for (let row = 0; row < spacing; row++) for (let col = 0; col < spacing; col++) {
        const mark = hash(`${seed}:${phase}:${row}:${col}`) >>> 0;
        if (mark % 7 > 2 || (row + col) % 6 === 0) continue;
        const u = (col + .15 + (mark % 13) / 42) / spacing, v = (row + .19 + (mark % 17) / 29) / spacing;
        const end = Math.min(.97, u + (.25 + (mark % 23) / 43) / spacing);
        const tone = mark % 5 ? mix(pigment, shade, .43) : mix(pigment, light, .33);
        line(...facePoint(face, u, v), ...facePoint(face, end, v), tone);
        if (brush === 'hatch' || mark % 6 === 0)
          line(...facePoint(face, u, Math.min(.98, v + step)), ...facePoint(face, end - (end - u) * .28, Math.min(.98, v + step)), tone);
      }
    }
    function texture(x, y, w, h, pattern, c, d) {
      if (pattern === 'plain') return;
      if (pattern === 'stone' || pattern === 'tiles') {
        const bh = Math.max(4, Math.min(9, h / 7)), bw = bh * 2.5;
        for (let row = 1; row * bh < h; row++) {
          line(x, y + row * bh, x + w - 1, y + row * bh, c);
          for (let col = 0; col * bw < w; col++) {
            const xx = x + col * bw + (row % 2 ? bw / 2 : 0);
            if (xx < x + w) line(xx, y + (row - 1) * bh, xx, y + row * bh, c);
          }
        }
      } else if (plan.framing) {
        if (activeInk?.brush === 'solid') return;
        const far = activeInk?.pressure === 0 && activeInk.fade > .40;
        const rate = fine?far?74:24:far?98:48, maxWidth = fine?far?3:6:far?4:9;
        for (let i = 0, n = Math.min(fine?500:250, w * h / rate); i < n; i++) {
          const xx = x + random() * Math.max(0, w - maxWidth), yy = y + random() * h;
          const length = Math.min(w, 2 + random() * (pattern === 'ripples' ? maxWidth * 1.7 : maxWidth));
          const color = i % 4 ? c : d;
          if (activeInk?.brush === 'hatch' && pattern !== 'ripples') {
            if (yy + length * .55 < y + h) line(xx, yy, xx + length, yy + length * .55, color, activeInk.pressure * .32);
          } else {
            rect(xx, yy, length, 1, color);
            if (!far && pattern !== 'ripples' && i % 3 === 0) rect(xx + length * .29, yy + 1, length * .56, 1, color);
          }
          if (pattern === 'cracked' && i % 5 === 0) line(xx, yy, xx + length * .45, yy + 3, color);
        }
      } else for (let i = 0, n = Math.min(1500, w * h / (pattern === 'stipple' ? 8 : 22)); i < n; i++) {
        const xx = x + random() * w, yy = y + random() * h;
        rect(xx, yy, pattern === 'ripples' ? 2 + random() * 8 : 1 + random() * 3, 1, i % 4 ? c : d);
        if (pattern === 'cracked') line(xx, yy, xx + 2, yy + 3, c);
      }
    }
    function column(x, y, w, h, c, s, d) {
      rect(x, y, w, h, 0); rect(x + 2, y + 3, w - 4, h - 6, c);
      rect(x + 2, y + 4, Math.max(1, w * .22), h - 8, d);
      rect(x + w * .7, y + 3, Math.max(1, w * .2), h - 5, s);
      for (let f = x + 5; f < x + w - 3; f += 4) line(f, y + 6, f, y + h - 5, s);
      rect(x - 2, y, w + 4, 3, s); rect(x - 2, y + 1, w + 3, 1, d);
      rect(x - 2, y + h - 3, w + 4, 3, s); rect(x - 2, y + h - 3, w + 3, 1, d);
    }
    function arch(x, y, w, h, c, s, d) {
      const thick = Math.max(2, w * .12), top = Math.min(h * .45, w * .5);
      const outline = [[x, y + h], [x, y + top], [x + w * .12, y + top * .35], [x + w * .35, y],
        [x + w * .65, y], [x + w * .88, y + top * .35], [x + w, y + top], [x + w, y + h],
        [x + w - thick, y + h], [x + w - thick, y + top + 1], [x + w * .7, y + thick],
        [x + w * .3, y + thick], [x + thick, y + top + 1], [x + thick, y + h]];
      poly(outline, c, s);
      for (let f = 1; f <= 5; f++) {
        const a = Math.PI + f * Math.PI / 6;
        line(x + w / 2 + Math.cos(a) * w / 2, y + top + Math.sin(a) * top,
          x + w / 2 + Math.cos(a) * (w / 2 - thick), y + top + Math.sin(a) * Math.max(1, top - thick), s);
      }
      line(x + 1, y + top, x + 1, y + h - 1, d);
    }
    function tower(x, y, w, h, c, s, d, count) {
      rect(x, y + 3, w, h - 3, 0); rect(x + 1, y + 3, w - 2, h - 4, c);
      rect(x + w * .68, y + 3, w * .3, h - 4, s);
      texture(x + 2, y + 5, w * .64, h - 8, 'stone', mix(c, s, .28), d);
      for (let i = 0; i < count + 2; i++) rect(x + i * w / (count + 2), y, Math.max(1, w / (count + 2) * .55), 5, c);
      line(x + 1, y + 5, x + 1, y + h - 2, d);
      for (let floor = y + 12; floor < y + h - 8; floor += Math.max(8, h / (count + 1))) {
        line(x, floor + 5, x + w - 1, floor + 5, s);
        for (let xx = x + 4; xx < x + w - 3; xx += Math.max(5, w / 4)) {
          rect(xx, floor, 3, 5, s); rect(xx, floor + 1, 2, 3, 0); rect(xx - 1, floor + 5, 5, 1, d);
        }
      }
      rect(x - 1, y + h - 4, w + 2, 4, s); line(x - 1, y + h - 4, x + w, y + h - 4, d);
    }
    function perspectiveTiles(backEdge = plan.horizon + 2) {
      const worn = plan.groundPattern === 'cracked' || plan.layers.some(p => p.kind === 'rubble' || p.kind === 'wall' && p.pattern === 'cracked');
      const project = (edge, y) => plan.vanishing + (edge - plan.vanishing) * (y - plan.horizon) / (height - plan.horizon);
      let back = backEdge;
      for (let step = Math.max(3, (back - plan.horizon) * .30); back < height; step = Math.min(step * 1.42, 45)) {
        const front = Math.min(height, back + step);
        for (let edge = -320; edge < 640; edge += 40) {
          const a = project(edge, back), b = project(edge + 40, back), c = project(edge + 40, front), d = project(edge, front);
          if (Math.max(b, c) < 0 || Math.min(a, d) >= width) continue;
          const variation = random();
          const across = Math.max(0, 1 - Math.abs((c + d) / 2 - plan.vanishing) / 125);
          const hot = plan.lighting === 'backlit_silhouette' || plan.lighting === 'storm_flash';
          const light = hot ? variation * (.23 + across * .48)
            : (plan.groundPattern === 'tiles' ? 1 : across * .77 + .23) * variation * .19;
          const pigment = variation < .18 ? mix(plan.ground, plan.shadow, .33) : mix(plan.ground, plan.light, light);
          const depth = front > plan.horizon + (height - plan.horizon) * .66 ? 'foreground' : step > 6 ? 'mid' : 'far';
          const ink = inkFor({ x: a, y: back, w: c - d, h: step * 2, depth });
          poly([[a, back], [b, back], [c, front], [d, front]], pigment, mix(plan.shadow, pigment, depth === 'far' ? .64 : .32), litFloor(pigment), ink);
          if (step >= 8) line(a + 2, back + 1, b - 1, back + 1, mix(pigment, plan.light, .24));
          if (worn && variation > .62 && step > 8) {
            const x = (a + b) * .5, y = (back + front) * .5;
            line(x, back, x + 2, y, plan.shadow, ink.pressure * .72);
            line(x + 2, y, (c + d) * .5 - 1, front, plan.shadow, ink.pressure * .47);
          }
        }
        back = front;
      }
    }
    function architectureFloor(backEdge) {
      const origin = [plan.vanishing, height + 55];
      const marks = Array.from({ length: 13 }, (_, i) => 1 - 1 / (1 + i * .24));
      const vertices = marks.map(u => marks.map(v =>
        intersect(leftVP, point(origin, rightVP, v), rightVP, point(origin, leftVP, u))));
      for (let i = 11; i >= 0; i--) for (let j = 11; j >= 0; j--) {
        const cell = [vertices[i][j], vertices[i + 1][j], vertices[i + 1][j + 1], vertices[i][j + 1]];
        if (cell.some(p => !p || p[1] < backEdge)) continue;
        const variation = random();
        const pigment = variation > .68 ? mix(plan.ground, plan.light, .12) : mix(plan.ground, plan.stone, variation * .34);
        poly(cell, pigment, mix(pigment, plan.shadow, .48), litFloor(pigment));
      }
    }
    function litFloor(pigment) {
      const beam = framedLight?.beam, pool = framedLight?.pool;
      if (!beam && !pool) return;
      const rim = mix(pigment, plan.light, .20), center = mix(pigment, plan.light, .40);
      if (pool) return (x, y) => {
        const distance = ((x - pool.x) / pool.radius) ** 2 + ((y - pool.y) / (pool.radius * .48)) ** 2;
        return distance < .31 ? center : distance < .89 ? rim : pigment;
      };
      return (x, y) => {
        if (y < beam.y) return pigment;
        const down = (y - beam.y) / Math.max(22, height - beam.y);
        const edge = Math.abs(x - beam.x - beam.drift * down * 100) / (beam.spread + down * 27);
        return edge < .72 ? center : edge < 1 ? rim : pigment;
      };
    }
    function isometricRoom() {
      const center = plan.vanishing * .2 + width * .4, near = 193, span = 252, side = span / 2;
      const front = [center, near], left = [center - side, near - side / 2], right = [center + side, near - side / 2];
      const back = [center, near - side], deck = [back, right, front, left];
      if (enclosed) {
        const rise = ([x, y]) => [x, y - 48];
        poly([rise(left), rise(back), back, left], mix(plan.stone, plan.light, .11), plan.shadow);
        poly([rise(back), rise(right), right, back], mix(plan.stone, plan.shadow, .49), plan.shadow);
      }
      poly([left, front, [front[0], front[1] + 6], [left[0], left[1] + 6]], plan.stone, plan.shadow);
      poly([front, right, [right[0], right[1] + 6], [front[0], front[1] + 6]], plan.shadow);
      poly(deck, plan.ground, plan.shadow, litFloor(plan.ground));
      if (projectedGround) for (let i = 1; i < 9; i++) {
        line(...facePoint(deck, i / 9, 0), ...facePoint(deck, i / 9, 1), mix(plan.ground, plan.shadow, .62));
        line(...facePoint(deck, 0, i / 9), ...facePoint(deck, 1, i / 9), mix(plan.ground, plan.shadow, .62));
      }
    }
    function roomEnvelope(foot) {
      const cx = plan.vanishing, { x, y, w } = farWall;
      const leftLit = framedLight.x <= cx;
      let leftWall, rightWall;
      const ceiling = mix(plan.stone, plan.shadow, .72);
      rect(0, 0, width, foot, ceiling);
      const wallLayer = plan.layers.find(p => p.kind === 'wall' && p.role === 'backdrop' && p.w > width * .78);
      const stone = wallLayer?.color || plan.stone;
      const lightWall = mix(stone, plan.light, .19), darkWall = mix(stone, plan.shadow, .54);
      if (cornerView) {
        const corner = [cx, foot], cap = [cx, Math.max(10, y - 24)];
        const toX = (p, vp, x) => point(p, vp, (x - p[0]) / (vp[0] - p[0]));
        leftWall = [toX(cap, rightVP, 0), cap, corner, toX(corner, rightVP, 0)];
        rightWall = [toX(cap, leftVP, width), cap, corner, toX(corner, leftVP, width)];
      } else {
        leftWall = [[0, 0], [x, y], [x, foot], [0, height - 12]];
        rightWall = [[width, 0], [x + w, y], [x + w, foot], [width, height - 12]];
        poly([[x, y], [x + w, y], [x + w, foot], [x, foot]], mix(stone, plan.shadow, .29), plan.shadow);
      }
      poly(leftWall, leftLit ? lightWall : darkWall, plan.shadow);
      poly(rightWall, leftLit ? darkWall : lightWall, plan.shadow);
      for (const wall of [leftWall, rightWall]) {
        const pigment = wall === leftWall && leftLit || wall === rightWall && !leftLit ? lightWall : darkWall;
        poly(subface(wall, 0, .84, 1, .96), mix(pigment, plan.shadow, .44), undefined);
        line(...facePoint(wall, 0, .84), ...facePoint(wall, 1, .84), mix(pigment, plan.light, .25));
        line(...facePoint(wall, 0, .29), ...facePoint(wall, 1, .29), mix(pigment, plan.shadow, .41));
        line(...facePoint(wall, 0, .55), ...facePoint(wall, 1, .55), mix(pigment, plan.shadow, .32));
        planeMarks(wall, pigment, plan.shadow, plan.light, wallLayer?.brush === 'solid' ? 'cluster' : 'hatch', 11, wall[0][0]);
      }
    }
    function naturalGround() {
      const span = height - plan.horizon, phase = (hash(seed + ':ground') % 31) * .16;
      const haze = mix(plan.sky, plan.ground, .49);
      const base = mix(plan.ground, plan.shadow, .42);
      const heights = Array.from({ length: width }, (_, x) => plan.horizon + Math.round(3 * Math.sin(x * .022 + phase) + 2 * Math.sin(x * .063 - phase)));
      for (let x = 0; x < width; x++) {
        const first = heights[x];
        rect(x, first, 1, height - first, base);
        rect(x, first, 1, span * .74 + 6 * Math.sin(x * .037), plan.ground);
        rect(x, first, 1, span * .23 + 3 * Math.sin(x * .053 + phase), mix(haze, plan.ground, .51));
        rect(x, first, 1, span * .075, haze);
      }
      if (plan.groundPattern === 'plain') return;
      for (let i = 0; i < 132; i++) {
        const x = Math.floor(random() * width), t = random() ** .62, y = plan.horizon + 7 + t * (span - 7);
        if (y < heights[x] + 3) continue;
        const w = 1 + t * (3 + random() * 10), h = t > .67 ? 2 : 1;
        const middle = y > plan.horizon + span * .73 ? base : plan.ground;
        const pigment = mix(middle, i % 4 ? plan.shadow : plan.light, .11 + t * .26);
        rect(x, y, w, h, pigment);
        if (h > 1) rect(x + w * .24, y - 1, w * .46, 1, pigment);
      }
    }
    ctx.imageSmoothingEnabled = false;
    if ((plan.dither && plan.dither.targets || []).includes('sky')) {
      const skySpec = plan.materials && plan.materials.sky, skyAccent = (plan.accents || []).find(a => a.usage === 'sky');
      const skyRamp = skySpec && skySpec.ramp ? rampFromCustom(skySpec.ramp) : shadeRamp(plan.sky, MATERIAL_PRESETS[(skySpec && skySpec.name) || 'sky']);
      const bits = plan.dither.bits || 1;
      const cols = bits === 2 ? [skyRamp.highlight, skyRamp.light, skyRamp.mid, skyRamp.shade] : [skyRamp.mid, skyAccent ? skyAccent.color : skyRamp.light];
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const t = BAYER4[y & 3][x & 3];
        rect(x, y, 1, 1, cols[bits === 2 ? (t >> 2) : (t >= 8 ? 1 : 0)]);
      }
    } else if (plan.framing && plan.view !== 'interior' && plan.view !== 'cavern') {
      const openSky = plan.view === 'courtyard' && plan.lighting === 'backlit_silhouette' ? mix(plan.sky, plan.light, .82) : plan.sky;
      for (let y = 0; y < height; y++) {
        const heightFraction = Math.min(1, Math.floor(y * 10 / plan.horizon) / 10);
        const pigment = heightFraction < .48 ? mix(openSky, plan.shadow, .26 * (1 - heightFraction / .48))
          : mix(openSky, plan.light, (heightFraction - .48) * .48);
        rect(0, y, width, 1, pigment);
      }
    } else rect(0, 0, width, height, plan.sky);
    if (plan.framing && iso) isometricRoom();
    else if (plan.framing && plan.view === 'landscape' && !projectedGround) naturalGround();
    else {
      rect(0, backEdge, width, height - backEdge, plan.ground);
      if (framedLight?.beam || framedLight?.pool)
        poly([[0, backEdge], [width, backEdge], [width, height], [0, height]], plan.ground, undefined, litFloor(plan.ground));
      if (projectedGround) {
        if (cornerView) architectureFloor(backEdge);
        else perspectiveTiles(backEdge + 2);
      } else if (plan.groundPattern !== 'tiles') texture(0, backEdge, width, height - backEdge, plan.groundPattern, plan.shadow, plan.stone);
    }
    if (plan.framing && plan.view === 'interior' && !iso) roomEnvelope(backEdge);
    if (!plan.framing && plan.groundPattern === 'tiles') {
      for (let x = -320; x <= 640; x += 40) line(plan.vanishing, plan.horizon, x, 199, plan.shadow);
      for (let y = plan.horizon + 3, step = 3; y < 200; step *= 1.45, y += step) line(0, y, 319, y, plan.shadow);
    }
    if (!plan.framing && plan.view === 'interior') {
      poly([[0, 0], [320, 0], [260, plan.horizon], [60, plan.horizon]], plan.stone);
      poly([[0, 0], [60, plan.horizon], [0, 170]], plan.shadow);
      poly([[320, 0], [260, plan.horizon], [320, 170]], plan.shadow);
    }
    // ---- world1 ART_CATALOG painters (built from the same primitives) ----
    const band = (x, y, w, h, motif, c, s, d) => { rect(x, y, w, h, s); if (!Catalog) return;
      const m = Catalog.ORNAMENTS.includes(motif) ? motif : plan.motif || 'meander_field';
      for (let yy = 1; yy < h - 1; yy++) for (let xx = 0; xx < w; xx++) { const v = Catalog.field(m, xx, yy * 64 / h, 12); if (v) rect(x + xx, y + yy, 1, 1, v === 2 ? d : c); }
      line(x, y, x + w - 1, y, d); line(x, y + h - 1, x + w - 1, y + h - 1, 0); };
    function extraKind(p) {
      const { x, y, w, h, color: c, shade: s, detail: d, count, pattern } = p, cx = x + w / 2;
      switch (p.kind) {
        case 'pyramid_stepped': case 'ziggurat': { const n = Math.max(3, count + 2);
          for (let i = 0; i < n; i++) { const f = 1 - i / n, ww = w * f, hh = h / n; rect(cx - ww / 2, y + h - (i + 1) * hh, ww, hh + 1, i % 2 ? c : s);
            rect(cx + ww * .1, y + h - (i + 1) * hh, ww * .4, hh, s); line(cx - ww / 2, y + h - (i + 1) * hh, cx + ww / 2, y + h - (i + 1) * hh, d); }
          rect(cx - w * .05, y + h * .12, w * .1, h * .88, d); for (let yy = y + h * .14; yy < y + h; yy += 3) line(cx - w * .05, yy, cx + w * .05, yy, s);
          if (p.kind === 'ziggurat') rect(cx - w * .08, y, w * .16, h / n, c); break; }
        case 'pyramid_smooth': poly([[x, y + h], [cx, y], [x + w, y + h]], c, 0); poly([[cx, y], [x + w, y + h], [cx + w * .1, y + h]], s);
          for (let i = 1; i < 10; i++) { const f = i / 10; line(cx - w / 2 * f, y + h * f, cx + w * .1 * f, y + h * f, s); }
          rect(cx - 3, y + h * .62, 6, 8, 0); line(cx - 1, y, cx + 1, y + 3, d); break;
        case 'colonnade': for (let i = 0; i < Math.max(3, count + 2); i++) column(x + i * (w - 8) / Math.max(2, count + 1), y + 6, 8, h - 6, c, s, d); rect(x - 2, y, w + 4, 6, s); line(x - 2, y, x + w + 2, y, d); break;
        case 'cornice_band': case 'dado_band': case 'frieze_band': band(x, y, w, Math.max(4, h), plan.motif, c, s, d); break;
        case 'coffered_ceiling': for (let j = 0; j < 3; j++) for (let i = 0; i < Math.max(3, count + 2); i++) { const cw = w / Math.max(3, count + 2), ch = h / 3;
          rect(x + i * cw, y + j * ch, cw - 1, ch - 1, s); rect(x + i * cw + 2, y + j * ch + 2, cw - 5, ch - 5, c); rect(x + i * cw + cw / 2 - 1, y + j * ch + ch / 2 - 1, 2, 2, d); } break;
        case 'vault': case 'dome': for (let i = 0; i < 6; i++) ellipse(x + i * 2, y + i * 2, w - i * 4, h * 2 - i * 4, i % 2 ? c : s); rect(x, y + h, w, h, plan.sky === undefined ? s : 0); rect(x - 1, y + h - 2, w + 2, 3, d); break;
        case 'tracery_window': arch(x, y, w, h, c, s, d); rect(x + w * .15, y + h * .45, w * .7, h * .5, plan.light); line(cx, y + h * .2, cx, y + h, s);
          for (const [a, b] of [[.35, .3], [.65, .3], [.5, .18]]) ellipse(x + w * a - 3, y + h * b, 6, 6, plan.light); break;
        case 'lattice_screen': rect(x, y, w, h, s); for (let i = 0; i < w; i += 5) line(x + i, y, x + i, y + h - 1, c); for (let j = 0; j < h; j += 5) line(x, y + j, x + w - 1, y + j, c);
          for (let i = 0; i < w; i += 10) line(x + i, y, x + i + 10, y + h, d); break;
        case 'tiered_roof': for (let i = 0; i < Math.max(2, count); i++) { const f = 1 - i * .22, yy = y + h - (i + 1) * h / Math.max(2, count);
          poly([[cx - w / 2 * f - 4, yy + 6], [cx, yy - 4], [cx + w / 2 * f + 4, yy + 6], [cx + w / 2 * f, yy + 10], [cx - w / 2 * f, yy + 10]], c, s); rect(cx - w * f * .35, yy + 10, w * f * .7, h / Math.max(2, count) - 10, s); } break;
        case 'terrace_steps': for (let i = 0; i < count + 3; i++) { const yy = y + i * h / (count + 3); rect(x + i * 3, yy, w - i * 6, h / (count + 3) + 1, i % 2 ? c : s); line(x + i * 3, yy, x + w - i * 3, yy, d); } break;
        case 'aqueduct': for (let i = 0; i < Math.max(2, count); i++) arch(x + i * w / Math.max(2, count), y + h * .2, w / Math.max(2, count) + 1, h * .8, c, s, d); rect(x, y, w, h * .2, s); line(x, y + 2, x + w, y + 2, plan.accent); break;
        case 'guardian_beast': case 'sphinx_like': rect(x, y + h * .75, w, h * .25, s); poly([[x + w * .1, y + h * .75], [x + w * .2, y + h * .4], [x + w * .7, y + h * .4], [x + w * .9, y + h * .75]], c, s);
          poly([[x + w * .6, y + h * .45], [x + w * .65, y], [x + w * .9, y + h * .1], [x + w * .88, y + h * .45]], c, s); rect(x + w * .72, y + h * .12, 2, 2, d); break;
        case 'banner': rect(x, y, 2, h, s); poly([[x + 2, y + 2], [x + w, y + 2], [x + w, y + h * .8], [x + w / 2 + 1, y + h * .65], [x + 2, y + h * .8]], c, s); rect(x + w * .4, y + h * .25, w * .3, h * .2, d); break;
        case 'lantern': for (let i = 0; i < 14; i++) rect(cx - w + random() * w * 2, y + random() * h * 1.2, 1, 1, plan.light); line(cx, y, cx, y + h * .3, s); rect(x, y + h * .3, w, h * .6, s); rect(x + 1, y + h * .35, w - 2, h * .5, plan.light); break;
        case 'bookshelf': rect(x, y, w, h, s); for (let j = 0; j < Math.max(3, count); j++) { const yy = y + 2 + j * (h - 4) / Math.max(3, count), sh = (h - 4) / Math.max(3, count) - 2;
          for (let xx = x + 2; xx < x + w - 2; xx += 3) rect(xx, yy + (hash(xx + ':' + j) % 3), 2, sh - (hash(xx + ':' + j) % 3), [c, d, plan.accent][hash(j + ':' + xx) % 3]); line(x, yy + sh, x + w, yy + sh, 0); } break;
        case 'sarcophagus': case 'altar': rect(x, y + h * .3, w, h * .7, c); rect(x - 2, y + h * .2, w + 4, h * .15, s); band(x + 3, y + h * .45, w - 6, h * .3, plan.motif, s, c, d); break;
        case 'fountain': case 'well': ellipse(x, y + h * .6, w, h * .4, s); ellipse(x + 3, y + h * .62, w - 6, h * .28, plan.accent); rect(cx - 2, y + h * .1, 4, h * .55, c);
          if (p.kind === 'fountain') for (let i = 0; i < 12; i++) rect(cx - w * .3 + random() * w * .6, y + random() * h * .6, 1, 2, plan.light); else rect(x + 2, y, w - 4, 3, s); break;
        case 'gate': rect(x, y, w * .18, h, c); rect(x + w * .82, y, w * .18, h, c); rect(x, y, w, h * .15, s); for (let i = x + w * .2; i < x + w * .8; i += 4) line(i, y + h * .15, i, y + h, s); break;
        case 'canopy': case 'tent': poly([[x, y + h * .5], [cx, y], [x + w, y + h * .5]], c, s); for (let i = 0; i < 4; i++) line(x + i * w / 3, y + h * .5, x + i * w / 3, y + h, s); break;
        case 'dragon_skull': ellipse(x, y, w * .6, h * .6, c); poly([[x + w * .5, y + h * .2], [x + w, y + h * .45], [x + w * .5, y + h * .6]], c, s); rect(x + w * .2, y + h * .2, w * .12, h * .12, 0);
          for (let i = 0; i < 5; i++) line(x + w * (.55 + i * .08), y + h * .5, x + w * (.55 + i * .08), y + h * .62, d); line(x + w * .2, y, x - w * .1, y - h * .3, s); break;
        case 'bones': for (let i = 0; i < count * 3; i++) { const xx = x + random() * w, yy = y + random() * h; line(xx, yy, xx + 4 + random() * 6, yy + (random() - .5) * 4, i % 2 ? c : d); } break;
        case 'sandstorm': case 'fog_bank': for (let i = 0; i < 40 + count * 20; i++) { const yy = y + random() * h; rect(x + random() * w, yy, 4 + random() * 22, 1, i % 3 ? c : d); } break;
        case 'light_rays': for (let i = 0; i < count + 3; i++) { const xx = x + i * w / (count + 3); for (let yy = 0; yy < h; yy += 2) rect(xx + yy * .35, y + yy, 2, 1, i % 2 ? c : d); } break;
        case 'chasm': poly([[x, y], [x + w, y], [x + w * .8, y + h], [x + w * .2, y + h]], 0, s); for (let i = 0; i < 6; i++) line(x + w * .1 + i * w * .14, y, x + w * .25 + i * w * .1, y + h, s); break;
        case 'lava': rect(x, y, w, h, s); for (let i = 0; i < w * h / 12; i++) rect(x + random() * w, y + random() * h, 3, 1, i % 3 ? c : d); break;
        case 'waterfall': rect(x, y, w, h, s); for (let i = 0; i < w; i += 2) line(x + i, y, x + i, y + h, i % 4 ? c : d); ellipse(x - 4, y + h - 4, w + 8, 8, d); break;
        case 'palm': line(cx, y + h, cx + w * .1, y + h * .2, s); line(cx + 1, y + h, cx + w * .1 + 1, y + h * .2, s); for (let i = 0; i < 6; i++) { const a = Math.PI + i * Math.PI / 5; line(cx + w * .1, y + h * .2, cx + w * .1 + Math.cos(a) * w * .5, y + h * .2 + Math.sin(a) * -h * .15 + h * .1, c); } break;
        case 'cypress': ellipse(x, y, w, h, s); ellipse(x + 2, y + 2, w - 5, h - 4, c); line(cx, y + h * .2, cx, y + h, d); break;
        case 'balustrade': rect(x, y, w, 3, s); rect(x, y + h - 3, w, 3, s); for (let i = x + 2; i < x + w - 2; i += 5) { ellipse(i, y + 3, 4, h - 6, c); } break;
        case 'throne': rect(x + w * .1, y, w * .8, h * .6, s); rect(x, y + h * .5, w, h * .2, c); rect(x + w * .1, y + h * .7, w * .2, h * .3, c); rect(x + w * .7, y + h * .7, w * .2, h * .3, c); rect(cx - 3, y + h * .15, 6, 6, plan.accent); break;
        case 'scaffold': for (let i = 0; i <= count; i++) line(x + i * w / Math.max(1, count), y, x + i * w / Math.max(1, count), y + h, c); for (let j = 0; j < 4; j++) line(x, y + j * h / 4, x + w, y + j * h / 4, s); line(x, y, x + w, y + h, d); break;
        case 'campfire': for (let i = 0; i < 4; i++) line(x + i * w / 4, y + h, x + w - i * w / 4, y + h - 3, s); for (let i = 0; i < count + 4; i++) poly([[cx - w * .25 + random() * w * .5, y + h - 2], [cx + (random() - .5) * w * .3, y + random() * h * .6], [cx + w * .1, y + h - 2]], i % 2 ? c : d); break;
      }
    }
    const ditherTargetsOn = plan.dither && plan.dither.targets || [];
    const ditherBits = plan.dither && plan.dither.bits || 1;
    function lumaOf(col) { const [r, g, b] = rgbOf(col); return r * .3 + g * .59 + b * .11; }
    function lockHue(src, ref) {
      const A = rgbOf(src), B = rgbOf(ref);
      const lA = A[0] * .3 + A[1] * .59 + A[2] * .11;
      const lB = B[0] * .3 + B[1] * .59 + B[2] * .11;
      return hexFromRgb(B.map(v => lA + (v - lB)));
    }
    function punchHex(hex, sat, lift) {
      const rgb = rgbOf(hex), l = rgb[0] * .3 + rgb[1] * .59 + rgb[2] * .11;
      let r = (l + (rgb[0] - l) * sat) * lift, g = (l + (rgb[1] - l) * sat) * lift, b = (l + (rgb[2] - l) * sat) * lift;
      const mx = Math.max(r, g, b);
      if (mx > 255) { const k = 255 / mx; r *= k; g *= k; b *= k; }
      return hexFromRgb([r, g, b]);
    }
    function layerColors(p) {
      let c = p.color, s = p.shade, d = p.detail;
      const raw = p.material || plan.materials && plan.materials[p.kind], spec = raw ? parseMaterialSpec(raw) : null;
      let ramp = null;
      if (spec) {
        ramp = resolveRamp(spec, c);
        const steps = p.steps || spec.steps;
        if (steps && steps.length) {
          d = ramp[steps[0]] || d;
          c = ramp[steps[Math.floor((steps.length - 1) / 2)]] || c;
          s = ramp[steps[steps.length - 1]] || s;
        } else { d = ramp.highlight; c = ramp.mid; s = ramp.shadow; }
        if (lumaOf(c) < lumaOf(p.color)) c = p.color;
        if (lumaOf(d) < lumaOf(p.detail)) d = p.detail;
      }
      const hit = (plan.accents || []).find(a => accentKind(a.usage, p.kind));
      if (hit) d = punchHex(typeof hit.color === 'number' ? palette[hit.color] : hit.color, 1.4, 1.18);
      const depth = p.depth || 'mid';
      const backlit = plan.lighting === 'backlit_silhouette' || plan.lighting === 'storm_flash';
      if (plan.framing && depth === 'far' && !['sun', 'moon', 'stars', 'smoke'].includes(p.kind)) {
        const landscape = plan.view === 'landscape' || plan.view === 'courtyard';
        const haze = landscape ? mix(plan.sky, plan.light, .15) : mix(plan.stone, plan.sky, .26);
        let amount = landscape ? .38 : .24;
        if (p.kind === 'cloud') amount *= p.y + p.h < plan.horizon * .55 ? .26 : .54;
        if (p.role === 'hero') amount *= .68;
        c = mix(c, haze, amount);
        s = mix(s, haze, amount * 1.17);
        d = mix(d, haze, amount * .93);
      } else if (depth === 'far') {
        const haze = plan.sky;
        c = mixHex(c, haze, .12); s = mixHex(s, haze, .08); d = mixHex(d, plan.light, .06);
      } else if (depth === 'foreground') {
        d = punchHex(d, 1.06, 1.06); s = lumaOf(s) > 40 ? mixHex(s, '#000000', .1) : s;
        if (plan.framing) {
          c = punchHex(c, 1.18, 1);
          s = mix(s, plan.shadow, lumaOf(c) - lumaOf(s) < 23 ? .68 : .34);
          d = mix(d, plan.light, backlit ? .52 : lumaOf(d) - lumaOf(c) < 22 ? .36 : .18);
        }
      } else if (plan.framing && backlit && p.role !== 'sky') {
        s = mix(s, plan.shadow, .33);
        d = mix(d, plan.light, .26);
      }
      if (plan.framing && backlit && p.kind === 'cloud') {
        c = mix(c, plan.accent, .41);
        s = mix(s, plan.shadow, .52);
        d = mix(d, plan.light, .68);
      }
      if(fine&&depth!=='far'&&p.role!=='sky'&&!['flame','light_rays'].includes(p.kind)){
        s=mix(s,plan.shadow,.33);
        d=mix(d,plan.light,.20);
      }
      if (!plan.framing && (['dunes', 'road', 'sandstorm'].includes(p.kind) || raw === 'sand')) {
        c = lockHue(c, p.color); s = lockHue(s, p.shade); d = lockHue(d, p.detail);
      }
      return { c, s, d, ramp };
    }
    function drawStamp(type, x, y, c, s, large) {
      const cells = large && STAMPS16[type] || STAMPS8[type];
      if (!cells) return;
      for (let j = 0; j < cells.length; j++) for (let i = 0; i < cells[j].length; i++) {
        const ch = cells[j][i];
        if (ch !== '.') rect(x + i, y + j, 1, 1, ch === '+' ? s : c);
      }
    }
    function ditherWaterLayer(p, c, s, d) {
      const bits = ditherBits, cols = bits === 2 ? [d, c, mixHex(c, s, .4), s] : [c, d];
      const inside = (px, py) => {
        if (p.kind === 'pool') {
          const cx = p.x + p.w / 2, cy = p.y + p.h / 2, dx = (px + .5 - cx) / (p.w / 2), dy = (py + .5 - cy) / (p.h / 2);
          return dx * dx + dy * dy <= 1;
        }
        const f = (py - p.y) / Math.max(1, p.h), cx = p.x + p.w * (.5 + f * .05), half = p.w * (.08 + f * .42);
        return py >= p.y && py < p.y + p.h && Math.abs(px - cx) <= half;
      };
      const x0 = Math.max(0, p.x | 0), y0 = Math.max(0, p.y | 0), x1 = Math.min(width, (p.x + p.w) | 0), y1 = Math.min(height, (p.y + p.h) | 0);
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        if (!inside(xx, yy)) continue;
        const t = BAYER4[yy & 3][xx & 3];
        rect(xx, yy, 1, 1, cols[bits === 2 ? (t >> 2) : (t >= 8 ? 1 : 0)]);
      }
    }
    let snapshot = null;
    const outlineAt = (x, y) => {
      if (!snapshot || x < 0 || y < 0 || x >= width || y >= height) return false;
      const k = (Math.round(y) * width + Math.round(x)) * 4, d = snapshot.data;
      return d[k] + d[k + 1] + d[k + 2] <= 24;
    };
    const safeRect = (x, y, w, h, c) => {
      const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
      const x1 = Math.min(width, Math.round(x + w)), y1 = Math.min(height, Math.round(y + h));
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) if (!outlineAt(xx, yy)) rect(xx, yy, 1, 1, c);
    };
    const prevDrawStamp = drawStamp;
    drawStamp = (type, x, y, c, s, large) => {
      const cells = large && STAMPS16[type] || STAMPS8[type];
      if (!cells) return;
      for (let j = 0; j < cells.length; j++) for (let i = 0; i < cells[j].length; i++) {
        const ch = cells[j][i];
        if (ch !== '.' && !outlineAt(x + i, y + j)) rect(x + i, y + j, 1, 1, ch === '+' ? s : c);
      }
    };
    const detailDensity = plan.detailLevel ? ({ sparse: .4, moderate: .75, rich: 1 }[plan.detailLevel]) : 1;
    const inBand = (depth, band) => !band || (depth || 'mid') === band;
    const detailRandom = key => { let state = hash('detail:' + key + ':' + seed) >>> 0; return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; }; };
    function snapshotDetails() {
      activeInk = undefined;
      snapshot = ctx.getImageData ? ctx.getImageData(0, 0, width, height) : null;
    }
    function paintDetailStamps(band) {
      if (plan.details) {
        const cap = plan.detailLevel === 'sparse' ? 4 : plan.detailLevel === 'moderate' ? 8 : 12;
        const list = plan.details.filter(d => inBand(d.depth, band));
        const n = list.length ? Math.min(cap, Math.max(1, Math.round(list.length * detailDensity))) : 0;
        for (const item of list.slice(0, n)) drawStamp(item.type, item.x, item.y, plan.stone, plan.shadow, (item.w || 8) >= 12 || item.variant === 'large');
      }
    }
    function detailVariants(p) {
      const variants = new Set([].concat(p.variant || []));
      if (plan.detailLevel === 'rich' && ['wall', 'pillar', 'portico', 'tower', 'citadel', 'building', 'arch'].includes(p.kind) &&
          (!plan.framing || p.pattern === 'cracked' && p.kind !== 'wall')) variants.add('cracks');
      if (!plan.framing && plan.detailLevel && plan.detailLevel !== 'sparse' && (p.kind === 'mountain' || p.kind === 'ridge')) variants.add('ridges');
      return variants;
    }
    function paintLayerDetails(p, variants) {
      const { c, s, d, ramp } = layerColors(p);
      const r = detailRandom(p.kind + ':' + p.x + ',' + p.y), deep = ramp && ramp.deepShadow || s, hi = ramp && ramp.highlight || d, mid = ramp && ramp.shade || mixHex(c, s, .4);
      for (const v of variants) {
        if (v === 'cracks' || v === 'erosion') {
          const count = v === 'erosion' ? (plan.detailLevel === 'rich' ? 3 : 2) : (plan.detailLevel === 'rich' ? 3 : 1);
          for (let i = 0; i < count; i++) drawStamp('crack', p.x + Math.floor(r() * Math.max(1, p.w - 8)), p.y + Math.floor(r() * Math.max(1, p.h - 8)), s, deep, plan.detailLevel === 'rich' && r() > .8);
        }
        if (v === 'weathering') {
          for (let i = 0, n = plan.detailLevel === 'rich' ? 8 : 4; i < n; i++) {
            const xx = p.x + 2 + r() * Math.max(1, p.w - 4), yy = p.y + 2 + r() * Math.max(1, p.h - 4);
            if (!outlineAt(xx, yy)) safeRect(xx, yy, 1, 1, r() > .5 ? s : mid);
          }
        }
        if (v === 'base' && (p.kind === 'pillar' || p.kind === 'portico')) { rect(p.x - 3, p.y + p.h - 6, p.w + 6, 6, s); rect(p.x - 2, p.y + p.h - 5, p.w + 4, 1, hi); }
        if (v === 'capital' && (p.kind === 'pillar' || p.kind === 'portico')) { rect(p.x - 3, p.y, p.w + 6, 5, s); rect(p.x - 2, p.y + 1, p.w + 4, 1, hi); rect(p.x + 1, p.y + 5, p.w - 2, 2, c); }
        if (v === 'fluting' && p.kind === 'pillar') for (let f = p.x + 6; f < p.x + p.w - 3; f += 4) line(f + 2, p.y + 7, f + 2, p.y + p.h - 6, mid);
        if (v === 'snowcap' && !richerDraw && (p.kind === 'mountain' || p.kind === 'ridge')) {
          const peakX = p.x + p.w * .5, peakY = p.y + p.h * .08;
          poly([[peakX - p.w * .12, p.y + p.h * .32], [peakX, peakY], [peakX + p.w * .1, p.y + p.h * .3]], hi);
          poly([[peakX - p.w * .06, p.y + p.h * .28], [peakX, peakY + 2], [peakX + p.w * .08, p.y + p.h * .26]], d);
        }
        if ((v === 'scree' || v === 'ridges' || v === 'jagged' || v === 'pinnacle') && (p.kind === 'mountain' || p.kind === 'ridge')) {
          if (v === 'scree') for (let i = 0, n = plan.detailLevel === 'rich' ? 8 : 4; i < n; i++) { const xx = p.x + r() * p.w, yy = p.y + p.h * (.7 + r() * .28); if (!outlineAt(xx, yy)) safeRect(xx, yy, 1 + r() * 3, 1, r() > .5 ? s : mid); }
          if (v === 'ridges' || v === 'jagged') for (let i = 1; i <= 2; i++) line(p.x + p.w * (0.3 + i * 0.15), p.y + p.h * .2, p.x + p.w * (.35 + i * .15), p.y + p.h, deep);
          if (v === 'pinnacle') line(p.x + p.w / 2, p.y, p.x + p.w / 2 + 1, p.y + p.h * .45, deep);
        }
        if ((v === 'stones' || v === 'moss') && ['wall', 'building', 'tower', 'citadel'].includes(p.kind)) {
          if (v === 'stones') {
            for (let i = 0, n = plan.detailLevel === 'rich' ? 6 : 3; i < n; i++) {
              const xx = p.x + 2 + r() * Math.max(1, p.w - 10), yy = p.y + 2 + r() * Math.max(1, p.h - 6);
              if (!outlineAt(xx, yy)) safeRect(xx, yy, 6, 3, r() > .5 ? mid : s);
            }
          }
          if (v === 'moss') {
            const mossC = (plan.accents || []).find(a => a.usage === 'vegetation')?.color || plan.accent;
            for (let i = 0, n = plan.detailLevel === 'rich' ? 6 : 3; i < n; i++) {
              const xx = p.x + r() * p.w, yy = p.y + p.h * (.72 + r() * .25);
              if (!outlineAt(xx, yy)) safeRect(xx, yy, 2, 1, mossC);
            }
          }
        }
        if ((v === 'dense' || v === 'wisp') && p.kind === 'cloud') {
          const n = v === 'dense' ? 10 : 5;
          for (let i = 0; i < n; i++) if (!outlineAt(p.x + r() * p.w, p.y + r() * p.h)) safeRect(p.x + r() * p.w, p.y + r() * p.h, 2, 1, v === 'dense' ? d : hi);
        }
      }
    }
    function paintGravel(band) {
      if (plan.detailLevel === 'rich' && inBand('mid', band)) {
        const r = detailRandom('ground');
        for (let i = 0; i < 2; i++) drawStamp('gravel', 8 + Math.floor(r() * 40) + i * 250, plan.horizon + 16 + Math.floor(r() * 20), plan.shadow, plan.stone, false);
      }
    }
    function applyDetails(band) {
      if (!plan.detailLevel && !plan.details && !plan.layers.some(p => p.variant)) return;
      snapshotDetails();
      paintDetailStamps(band);
      for (const p of plan.layers) {
        if (!inBand(p.depth, band)) continue;
        const variants = detailVariants(p);
        if (variants.size) paintLayerDetails(p, variants);
      }
      paintGravel(band);
    }
    const richerDraw = !!(plan.framing || plan.detailLevel || plan.materials || plan.accents || plan.details || plan.dither
      || plan.layout || plan.layers.some(q => q.material || q.variant || q.depth || q.steps || q.parts || q.role || q.assembly || Grammar.isLibraryKind(q.kind)));
    const lightAt = sunLayer
      ? { x: sunLayer.x + sunLayer.w / 2, y: sunLayer.y + sunLayer.h / 2 }
      : ({ golden_hour: [300, plan.horizon], moonlit: [60, 20], shaft_from_above: [160, 8], chandelier_glow: [160, 24],
          candle_pools: [80, 150], twin_braziers: [60, 140], torch_flicker: [50, 100], lamp_reading: [120, 110],
          crystal_glow: [160, 140], backlit_silhouette: [160, plan.horizon] }[plan.lighting] || [90, 28]);
    if (Array.isArray(lightAt)) { lightAt.x = lightAt[0]; lightAt.y = lightAt[1]; }
    const litLeft = cx => (framedLight || lightAt).x <= cx;
    function drawInkShape(p, c, s, d) {
      const points = p.ink.outline.split(' ').map(pair => {
        const [x, y] = pair.split(',').map(Number);
        return [p.x + p.w * x / 100, p.y + p.h * y / 100];
      });
      if (p.depth === 'far' && ['mountain', 'ridge', 'dunes'].includes(p.kind)) {
        for (let x = Math.max(0, p.x); x < Math.min(width, p.x + p.w); x++) {
          let top = Infinity;
          for (let i = 0; i < points.length; i++) {
            const a = points[i], b = points[(i + 1) % points.length];
            if ((a[0] <= x) === (b[0] <= x)) continue;
            top = Math.min(top, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
          }
          if (Number.isFinite(top) && top >= 0 && top < height) crests[x] = Math.round(top);
        }
      }
      if (p.ink.texture === 'solid') { poly(points, c, s); return; }
      if (p.kind === 'flame') {
        const hot=mix(d,'#fff5a5',.65),ember=mix(c,'#e9581b',.45);
        poly(points,c,undefined,(x,y,left,right)=>{
          const down=(y-p.y)/p.h,edge=Math.min(x-left,right-x)/Math.max(1,right-left);
          const grain=pencilGrain(x,y,activeInk.pixel),heat=down*.55+edge*1.3+grain*.24;
          return heat>.76?hot:heat>.48?d:heat>.22?c:ember;
        });
        return;
      }
      const isSky = p.role === 'sky', fromBelow = isSky && plan.lighting === 'backlit_silhouette';
      const fromLeft = litLeft(p.x + p.w / 2), mid = mix(c, s, .48), rim = mix(c, d, .68);
      const strokePigment = mix(s, c, activeInk.fade);
      const directions = { rising: [1, 1], falling: [1, -1], horizontal: [0, 1], vertical: [1, 0] };
      const [dx, dy] = directions[p.ink.direction || (fromLeft ? 'rising' : 'falling')];
      poly(points, c, s, (x, y, left, right) => {
        const across = (fromLeft ? x - left : right - x) / Math.max(1, right - left);
        const down = (y - p.y) / p.h;
        const tone = isSky ? (fromBelow ? 1 - down : down) * .95 + across * .16
          : across * .67 + down * .37;
        const bayer = .5 + pencilGrain(x, y, activeInk.pixel);
        if (tone < .24) return tone < .07 + bayer * .17 ? d : rim;
        if (p.ink.texture === 'stipple') return tone > .54 + bayer * .26 ? s : tone > .31 + bayer * .23 ? mid : c;
        const along = dy * x - dx * y;
        const acrossStroke = dx * x + dy * y + Math.round(Math.sin(along * .09) * 1.35);
        const weight = activeInk.pressure > 1.85 && tone > .54 && Math.sin(along * .13 + acrossStroke) > -.28 ? 2 : 1;
        const hatch = Math.abs(acrossStroke) % (p.depth === 'far' ? 6 : 5) < weight;
        const cross = p.ink.texture === 'crosshatch' && tone > .56 && Math.abs(along) % 7 === 0;
        const stroke = (hatch || cross) && tone > .30 + bayer * .12 + Math.max(0, Math.sin(along * .3 + acrossStroke * .13)) * .17;
        return stroke ? strokePigment : tone > .65 + bayer * .12 ? mid : c;
      });
    }
    function billows(p, c, s, d) {
      const { x, y, w, h, kind, count } = p;
      const smoke = kind === 'smoke', backlit = plan.lighting === 'backlit_silhouette';
      const n = smoke ? Math.min(9, Math.max(6, count + 1)) : Math.min(10, Math.max(3, Math.ceil(count * .65 + w / h * .38)));
      const phase = random() * Math.PI * 2, drift = Math.cos(phase) > 0 ? 1 : -1;
      const mid = mix(s, c, .52), rim = mix(c, d, .52);
      const lightX = litLeft(x + w / 2) ? -.48 : .48, lightY = backlit ? .86 : -.86;
      const outline = p.ink?.outline.split(' ').map(pair => pair.split(',').map(value => Number(value) / 100));
      const profile = (position, axis) => {
        if (!outline) return null;
        const edges = [];
        for (const [i, a] of outline.entries()) {
          const b = outline[(i + 1) % outline.length];
          if ((a[axis] <= position) === (b[axis] <= position)) continue;
          const t = (position - a[axis]) / (b[axis] - a[axis]);
          edges.push(a[1 - axis] + (b[1 - axis] - a[1 - axis]) * t);
        }
        return edges.length ? [Math.min(...edges), Math.max(...edges)] : null;
      };
      const lobes = [];
      for (let i = 0; i < n; i++) {
        const t = (i + .5 + (random() - .5) * .40) / n;
        const authored = smoke ? profile(1 - t, 1) : profile(t, 0);
        let cx, cy, rx, ry;
        if (smoke) {
          const center = authored ? (authored[0] + authored[1]) / 2 : .49;
          const bend = drift * t * t * .24 + Math.sin(t * 10 + phase) * t * .14;
          cx = x + w * (center + bend);
          cy = y + h * (1 - t);
          rx = w * (.055 + (t ** 1.35) * (.23 + random() * .16));
          ry = h / n * (.85 + t * .6 + random() * .25);
        } else {
          const swell = Math.sin(t * Math.PI) * .12;
          const dome = swell + .13 + random() * .16;
          cx = x + w * t;
          ry = h * (authored ? (authored[1] - authored[0]) * .50 : dome);
          cy = y + h * (authored ? (authored[0] + authored[1]) * .5 : .78 - dome * .81);
          rx = w / n * (.68 + random() * .37);
        }
        lobes.push({ cx, cy, rx: Math.max(1.5, rx), ry: Math.max(2, ry), density: smoke ? 1 - t * .23 : 1 });
        if (smoke && t < .24) continue;
        const roll = smoke ? Math.PI * (i % 2) + (random() - .5) * 1.45 : (backlit ? .3 : -.89) + random() * .9;
        for (let k = 0; k < 3; k++) {
          const angle = roll + k * 1.12, size = .26 + random() * .37;
          lobes.push({ cx: cx + Math.cos(angle) * rx * (.64 + k * .13), cy: cy + Math.sin(angle) * ry * (.67 + k * .09),
            rx: Math.max(1.5, rx * size), ry: Math.max(1.5, ry * (size + .07)), density: smoke ? .54 + random() * .30 : .87 });
        }
      }
      // Join the puffs before lighting so adjoining folds share volume instead of tracing each ellipse.
      const mass = new Float32Array(width * height), strongest = new Float32Array(mass.length), facing = new Float32Array(mass.length);
      let left = width, top = height, right = -1, bottom = -1;
      for (const [i, { cx, cy, rx, ry, density }] of lobes.entries()) {
        const l = Math.max(0, Math.floor(cx - rx * 1.08)), r = Math.min(width - 1, Math.ceil(cx + rx * 1.08));
        const t = Math.max(0, Math.floor(cy - ry * 1.08)), b = Math.min(height - 1, Math.ceil(cy + ry * 1.08));
        left = Math.min(left, l); right = Math.max(right, r); top = Math.min(top, t); bottom = Math.max(bottom, b);
        for (let yy = t; yy <= b; yy++) {
          const v = (yy - cy) / ry, roughness = Math.sin(yy * .29 + phase + i) * .055;
          for (let xx = l; xx <= r; xx++) {
            const u = (xx - cx) / rx;
            const volume = (1 - u * u - v * v + roughness + Math.sin(xx * .24 + i) * .045) * density;
            if (volume <= 0) continue;
            const at = yy * width + xx;
            mass[at] = Math.max(mass[at], volume) + Math.min(mass[at], volume) * .18;
            if (volume > strongest[at]) { strongest[at] = volume; facing[at] = u * lightX + v * lightY; }
          }
        }
      }
      for (let yy = top; yy <= bottom; yy++) for (let xx = left; xx <= right; xx++) {
        const at = yy * width + xx, density = mass[at];
        const activeBrush = activeInk?.brush || 'cluster';
        const pencilSize = Math.max(2, activeInk?.pixel || 2);
        const grain = activeBrush === 'solid' ? .5
          : .5 + Math.sin(xx * .26 + yy * .19 + phase) * .15 + Math.sin(xx * .16 - yy * .43) * .09
            + pencilGrain(xx, yy, pencilSize) * .76;
        const thinning = smoke ? Math.max(0, Math.min(1, 1 - (yy - y) / h)) : 0;
        if (density < (smoke ? .065 + grain * (.09 + thinning * .22) : .09)) continue;
        const nx = (mass[at - (xx > 0 ? 1 : 0)] || 0) - (mass[at + (xx < width - 1 ? 1 : 0)] || 0);
        const ny = (mass[at - width] || 0) - (mass[at + width] || 0);
        const litEdge = Math.max(0, (nx * lightX + ny * lightY) / Math.max(.18, Math.hypot(nx, ny)));
        const edge = Math.max(0, 1 - density / .8);
        const lit = .36 + facing[at] * .49 + litEdge * (.22 + edge * .42) - Math.min(1, density) * .17;
        const pigment = lit > .84 + grain * .10 ? d : lit > .60 + grain * .12 ? rim
          : lit > .30 + grain * .20 ? c : lit > .18 + grain * .19 ? mid : s;
        rect(xx, yy, 1, 1, pigment);
      }
    }
    function ruinedWall(x, y, w, h, c, s, d) {
      const brickW = Math.max(5, Math.min(18, Math.round(w / 6))), brickH = Math.max(4, Math.round(brickW * .56));
      const top = Array.from({ length: w }, (_, xx) => y + (hash(`${seed}:${x}:${y}:${Math.floor(xx / 4)}`) % 7) * Math.min(3, Math.floor(h / 9)));
      const litL = litLeft(x + w / 2), shade = mix(c, s, .52), ink = mix(s, c, activeInk.fade);
      for (let row = 0; row * brickH < h; row++) {
        for (let start = row % 2 ? -Math.ceil(brickW / 2) : 0; start < w; start += brickW) {
          const face = mix(c, s, random() * .48);
          const joint = activeInk.pressure > 2 && (row + start) % 3 === 0 ? 2 : 1;
          for (let xx = Math.max(start, 0); xx < Math.min(start + brickW, w); xx++) {
            const mortar = xx - start < joint || xx === w - 1, chip = xx === start + joint && row % 3 === 2;
            const yy = Math.max(top[xx], y + row * brickH), bottom = Math.min(y + h, y + (row + 1) * brickH);
            if (yy >= bottom) continue;
            rect(x + xx, yy, 1, bottom - yy, mortar ? ink : chip ? shade : face);
            if (!mortar) rect(x + xx, yy, 1, 1, yy === top[xx] || (litL ? xx - start < 5 : start + brickW - xx < 5) ? d : shade);
            if (!mortar && bottom - yy > 4 && random() < .4) rect(x + xx, bottom - 2 - (xx % 2), 1, 1, shade);
            const jointY = Math.max(yy, bottom - joint);
            rect(x + xx, jointY, 1, bottom - jointY, ink);
          }
        }
      }
    }
    function terrainFramed(p, c, s, d) {
      const { x, y, w, h, count } = p;
      const mountain = p.kind === 'mountain', nodes = Math.max(5, Math.min(20, count * 3));
      const phase = random() * Math.PI * 2, relief = mountain ? .52 : .31;
      const profile = Array.from({ length: nodes + 1 }, (_, i) => {
        const t = i / nodes, ridge = Math.sin(t * Math.PI * (mountain ? 2.7 : 1.9) + phase);
        return y + h * (.31 + ridge * relief * .42 + (random() - .5) * relief);
      });
      const shade = mix(s, c, .39), light = mix(c, d, .55), haze = mix(c, plan.sky, .32);
      const tones = [s, shade, c, light, d];
      const direction = litLeft(x + w / 2) ? -1 : 1;
      for (let xx = 0; xx < w; xx++) {
        const position = xx * nodes / w, i = Math.floor(position), offset = position - i;
        const slope = profile[i + 1] - profile[i];
        const top = Math.round(profile[i] + slope * offset + Math.sin(xx * .7 + phase));
        if (p.depth === 'far' && x + xx >= 0 && x + xx < width && top >= 0 && top < height) crests[x + xx] = top;
        const sunlit = Math.max(-1.05, Math.min(1.05, slope * direction * nodes / w));
        for (let yy = top; yy < y + h; yy++) {
          const fromRim = yy - top, along = xx + direction * fromRim * .57;
          const folds = Math.sin(along * .12 + phase) * .69 + Math.sin(along * .38 + yy * .11) * .28;
          const strata = Math.sin((yy + xx * .17) * .28 + phase) * .30;
          const value = 2 + sunlit + folds + strata + (fromRim < 2 && sunlit > 0 ? .64 : 0) - fromRim / h * .40;
          const shadeBreak = value + .38 - Math.round(value + .38);
          const cluster = Math.abs(shadeBreak) < .24 && Math.sin(along * .17 + phase) > -.53;
          const threshold = .38 + (activeInk.brush !== 'solid' && cluster ? pencilGrain(x + xx, yy, activeInk.pixel) * .98 : 0);
          if (activeInk.brush === 'hatch' && value < 2.2 && (xx + direction * yy + Math.round(folds * 3)) % 7 === 0) {
            rect(x + xx, yy, 1, 1, shade);
            continue;
          }
          const tone = tones[Math.max(0, Math.min(4, Math.floor(value + threshold)))];
          rect(x + xx, yy, 1, 1, p.depth === 'far' && yy > y + h * (.91 + Math.sin(xx * .08) * .08) ? haze : tone);
        }
      }
    }
    function columnRich(x, y, w, h, c, s, d) {
      const litL = litLeft(x + w / 2);
      const ink = activeInk?.fade ? mix(0, c, activeInk.fade) : 0;
      const capH = Math.max(3, Math.round(Math.min(8, h * .08 + w * .25)));
      const baseH = Math.max(3, Math.round(Math.min(8, h * .07 + w * .22)));
      const shaftY = y + capH, shaftH = Math.max(4, h - capH - baseH);
      rect(x - 3, y, w + 6, capH, ink);
      rect(x - 2, y + 1, w + 4, capH - 2, c);
      rect(litL ? x - 2 : x + w, y + 1, Math.max(2, Math.round(w * .28)), capH - 2, d);
      rect(litL ? x + w - 1 : x - 2, y + 1, Math.max(2, Math.round(w * .2)), capH - 2, s);
      line(x - 3, y, x + w + 2, y, d);
      rect(x - 1, y + capH - 2, w + 2, 2, mixHex(c, d, .35));
      for (let i = 0; i < shaftH; i++) {
        const t = i / Math.max(1, shaftH - 1), mid = .62;
        const wf = t < mid ? .86 + .14 * (t / mid) : 1 - .08 * ((t - mid) / (1 - mid));
        const ww = Math.max(3, Math.round(w * wf)), xx = Math.round(x + (w - ww) / 2), yy = shaftY + i;
        const press = activeInk ? activeInk.pressure * (.55 + .22 * Math.sin(t * 9) + .19 * Math.sin(t * 29 + x)) : 0;
        const dark = Math.min(ww - 2, 1 + Math.floor(press)), left = litL ? 1 : dark, right = litL ? dark : 1;
        rect(xx, yy, left, 1, ink); rect(xx + ww - right, yy, right, 1, ink);
        rect(xx + left, yy, ww - left - right, 1, c);
        const edge = Math.min(ww - left - right, Math.max(1, Math.round(ww * .28)));
        if (litL) { rect(xx + left, yy, edge, 1, d); rect(xx + ww - right - edge, yy, edge, 1, s); }
        else { rect(xx + ww - right - edge, yy, edge, 1, d); rect(xx + left, yy, edge, 1, s); }
        if (activeInk?.brush !== 'solid' && ww > 9 && i % 6 < 3) {
          const border = litL ? xx + left + edge : xx + ww - right - edge - 1;
          if (pencilGrain(border, yy, activeInk?.pixel || 1) > -.07) rect(border, yy, 1, 1, mix(c, d, .48));
        }
      }
      if (w > 7) for (let f = x + 4; f < x + w - 3; f += 4)
        line(f, shaftY + 2, f, shaftY + shaftH - 2, activeInk ? mix(s, c, activeInk.fade) : s, activeInk ? activeInk.pressure * .36 : 0);
      rect(x - 3, y + h - baseH, w + 6, baseH, ink);
      rect(x - 2, y + h - baseH + 1, w + 4, baseH - 2, c);
      rect(litL ? x - 2 : x + w, y + h - baseH + 1, Math.max(2, Math.round(w * .28)), baseH - 2, d);
      line(x - 3, y + h - 1, x + w + 2, y + h - 1, s);
    }
    function mountainRich(x, y, w, h, c, s, d, count, variants) {
      const n = Math.max(1, Math.min(count || 1, 6));
      const litL = litLeft(x + w / 2);
      const vars = [].concat(variants || []);
      const snow = vars.includes('snowcap');
      const ridges = vars.includes('ridges');
      const pyramid = h / Math.max(1, w) <= 0.62 && n <= 4;
      for (let i = 0; i < n; i++) {
        const span = w / Math.max(1, n) * (pyramid ? 1.22 : 1.65);
        const xx = x + (i - (pyramid ? 0.06 : 0.25)) * w / n;
        const peakT = pyramid ? 0.46 + (hash('pt' + i + x) % 9) / 100 : 0.35 + (hash('pt' + i + x) % 30) / 100;
        const peak = xx + span * peakT;
        const drop = (hash('pk' + i + x) % (pyramid ? 10 : 25)) / 100;
        const edge = Math.abs(i - (n - 1) / 2) / Math.max(1, n / 2);
        const yy = y + h * (drop + edge * (pyramid ? 0.05 : 0.12));
        const baseY = y + h;
        const body = Grammar.midShadow(c, s, mixHex, lumaOf);
        poly([[xx, baseY], [peak, yy], [xx + span, baseY]], body, mixHex(s, '#000000', .4));
        const litW = Math.max(3, span * (pyramid ? 0.28 : 0.16));
        if (litL) poly([[peak - litW, baseY], [peak, yy], [peak + 1, baseY]], c);
        else poly([[peak - 1, baseY], [peak, yy], [peak + litW, baseY]], c);
        const dir = litL ? -1 : 1;
        if (pyramid) line(peak, yy, peak + dir * 2, yy + h * 0.3, d);
        else poly([[peak, yy], [peak + dir * span * .15, yy + h * .32], [peak + dir * span * .03, yy + h * .25], [peak - dir * span * .05, yy + h * .44], [peak - dir * span * .12, yy + h * .22]], d);
        if (ridges) {
          for (let k = 1; k <= 2; k++) {
            const t = 0.28 * k, fy = yy + (baseY - yy) * t;
            line(peak + (xx - peak) * t + 1, fy, peak + (xx + span - peak) * t - 1, fy, mixHex(c, s, .45));
          }
        }
        const hatches = Math.min(pyramid ? 8 : 14, Math.floor(span * h / (pyramid ? 120 : 80)));
        for (let j = 0; j < hatches; j++) {
          const f = 0.2 + (hash('h' + i + j + x) % 65) / 100;
          const px = Math.round(peak + dir * (2 + (hash('hx' + i + j) % 8)));
          const py = yy + f * (baseY - yy);
          line(px, py, px + 2, Math.min(baseY - 1, py + 3), j % 3 ? mixHex(c, s, .4) : d);
        }
        if (snow) {
          const sh = h * (pyramid ? 0.07 : 0.14);
          poly([[peak - span * .06, yy + sh], [peak, yy], [peak + span * .05, yy + sh * .85]], d);
        }
      }
    }
    function buildingRich(x, y, w, h, c, s, d, count, light) {
      const litL = litLeft(x + w / 2), eaves = y + h * .32, peakX = x + w * .45, bodyH = y + h - eaves;
      poly([[x - 3, eaves], [peakX, y], [x + w + 3, eaves]], s, 0);
      if (litL) poly([[x - 3, eaves], [peakX, y], [peakX, eaves]], mixHex(c, d, .55));
      else poly([[peakX, y], [x + w + 3, eaves], [peakX, eaves]], mixHex(c, d, .55));
      line(x - 3, eaves, peakX, y, 0); line(peakX, y, x + w + 3, eaves, 0);
      rect(x, eaves, w, bodyH, 0);
      rect(x + 1, eaves + 1, w - 2, bodyH - 2, c);
      const band = Math.max(2, Math.round(w * .18));
      rect(litL ? x + 1 : x + w - 1 - band, eaves + 1, band, bodyH - 2, mixHex(c, d, .4));
      rect(litL ? x + w - 1 - band : x + 1, eaves + 1, band, bodyH - 2, s);
      const dw = Math.max(3, Math.round(w * .2)), dh = Math.max(7, Math.round(h * .34));
      const dx = Math.round(x + w / 2 - dw / 2), dy = y + h - dh;
      rect(dx, dy, dw, dh, 0); rect(dx + 1, dy + 1, dw - 2, dh - 2, s);
      const nw = Math.min(3, Math.max(1, count));
      for (let i = 1; i <= nw; i++) {
        const wx = Math.round(x + i * w / (nw + 1) - 2), wy = Math.round(eaves + bodyH * .16);
        if (wx + 4 > dx && wx < dx + dw) continue;
        rect(wx, wy, 4, 5, 0); rect(wx + 1, wy + 1, 2, 3, d);
      }
      line(x, y + h - 1, x + w, y + h - 1, 0);
    }
    function projectedVolume(p) {
      const { x, y, w, h } = p;
      const center = x + w * (iso ? .5 : .44 + (hash(seed + ':' + x) % 17) / 100);
      const bottom = [center, y + h - 1], top = [center, y];
      const leftSpan = center - x, rightSpan = x + w - center;
      let lt, lb, rt, rb, back;
      if (iso) {
        lt = [x, y - leftSpan / 2]; lb = [x, bottom[1] - leftSpan / 2];
        rt = [x + w, y - rightSpan / 2]; rb = [x + w, bottom[1] - rightSpan / 2];
        back = [lt[0] + rt[0] - top[0], lt[1] + rt[1] - top[1]];
      } else if (cornerView) {
        const fl = Math.min(.78, leftSpan / (center - leftVP[0])), fr = Math.min(.78, rightSpan / (rightVP[0] - center));
        lb = point(bottom, leftVP, fl); rb = point(bottom, rightVP, fr);
        lt = point(top, leftVP, fl); rt = point(top, rightVP, fr);
        if (projection === 'three_point') {
          const vertical = [plan.vanishing, plan.composition === 'high_vista' ? 490 : -290];
          top[0] = center + (vertical[0] - center) * (top[1] - bottom[1]) / (vertical[1] - bottom[1]);
          lt = intersect(top, leftVP, lb, vertical) || lt;
          rt = intersect(top, rightVP, rb, vertical) || rt;
        }
        if (top[1] > plan.horizon + 1) back = intersect(lt, rightVP, rt, leftVP);
      } else {
        const vp = [plan.vanishing, plan.horizon], rightSide = center < vp[0];
        const dx = Math.max(4, Math.abs(vp[0] - center));
        const scale = Math.min(.34, (rightSide ? rightSpan : leftSpan) / dx);
        lt = rightSide ? [x, y] : point(top, vp, scale);
        lb = rightSide ? [x, bottom[1]] : point(bottom, vp, scale);
        rt = rightSide ? point(top, vp, scale) : [x + w, y];
        rb = rightSide ? point(bottom, vp, scale) : [x + w, bottom[1]];
        if (y > plan.horizon) back = point(rightSide ? lt : rt, vp, scale);
      }
      return { left: [lt, top, bottom, lb], right: [top, rt, rb, bottom], roof: back && [lt, back, rt, top], foot: bottom };
    }
    function paintProjectedProp(p, c, s, d) {
      const table = ['table', 'banquet_table', 'workbench'].includes(p.kind), shelf = p.kind === 'bookshelf';
      const { left, right, roof, foot } = projectedVolume(p);
      const lit = litLeft(foot[0]), litFace = lit ? left : right;
      const roofTone = mix(c, d, .62), edgeInk = mix(s, plan.shadow, .54);
      if (p.depth !== 'far' && (table || shelf)) {
        const cast = lit ? 1 : -1;
        const shadowPoint = ([x, y]) => [x + cast * Math.max(3, p.h * .22), y + Math.max(2, p.w * .075)];
        poly([left[3], foot, right[2], shadowPoint(right[2]), shadowPoint(foot), shadowPoint(left[3])],
          mix(plan.ground, s, .65));
      }
      const faces = [left, right];
      for (const face of faces) {
        const bright = face === litFace;
        const pigment = bright ? mix(c, d, .23) : mix(c, s, .71);
        if (table) {
          const rail = subface(face, 0, 0, 1, .20);
          for (const t of [.06, .90]) {
            const leg = subface(face, t, .17, t + .065, .98);
            poly(leg, pigment, edgeInk);
          }
          poly(rail, pigment, edgeInk);
          line(...rail[0], ...rail[1], roofTone);
          continue;
        }
        poly(face, pigment, edgeInk);
        planeMarks(face, pigment, s, d, activeInk.brush, p.depth === 'foreground' ? 9 : 5, Math.round(face[0][0]));
        const widthAtFoot = Math.abs(face[2][0] - face[3][0]);
        const rows = Math.max(1, Math.min(p.count + 1, Math.floor(p.h / (p.depth === 'far' ? 12 : 8)), 8));
        const cols = Math.max(1, Math.min(6, Math.floor(widthAtFoot / (shelf ? 5 : 10))));
        const sill = mix(pigment, d, bright ? .52 : .25), recess = mix(pigment, s, .74);
        if (widthAtFoot >= 5 && p.h >= 9) for (let i = 0; i < rows; i++) {
          const top = .12 + .79 * i / rows, lower = top + .57 / rows;
          if (shelf) {
            poly(subface(face, .08, top, .92, lower), recess);
            for (let k = 0; k < cols; k++) {
              const start = .11 + .76 * k / cols;
              poly(subface(face, start, top + (lower - top) * (.1 + random() * .45), start + .55 / cols, lower), k % 3 ? sill : plan.accent);
            }
          } else for (let k = 0; k < cols; k++) {
            const start = (k + .23) / cols, end = (k + .70) / cols;
            const inset = subface(face, start, top, end, lower);
            poly(inset, i % 3 !== 1 && k % 3 === 1 ? mix(sill, d, .46) : recess);
            if (p.depth !== 'far') line(...inset[3], ...inset[2], sill);
          }
          if (shelf || !i || i === rows - 1) line(...facePoint(face, 0, lower), ...facePoint(face, 1, lower), sill);
        }
        if (bright) line(...face[0], ...face[1], sill);
      }
      if (roof) poly(roof, roofTone, edgeInk);
      const near = left[1];
      line(...near, ...foot, mix(c, d, table ? .27 : .49), activeInk.pressure * .28);
    }
    function paintWindow(p, c, s, d) {
      const { x, y, w, h } = p, bevel = Math.max(1, Math.round(w * .09));
      rect(x, y, w, h, s);
      rect(x + bevel, y + bevel, w - bevel * 2, h - bevel * 2, mix(c, d, .63));
      line(x + w / 2, y + bevel, x + w / 2, y + h - bevel, s);
      line(x + bevel, y + h * .47, x + w - bevel, y + h * .47, s);
      line(x - 2, y + h, x + w + 1, y + h, d);
    }
    function roadRich(x, y, w, h, c, s, d) {
      const farL = x + w * .46, farR = x + w * .54;
      poly([[farL, y], [farR, y], [x + w, y + h], [x, y + h]], c, s);
      for (let i = 0; i < 3; i++) {
        const f = .78 + i * .06;
        rect(x + w / 2 + (i % 2 ? 1 : -1) * w * .16 * f, y + f * h, 2 + f * 2, 1, s);
      }
    }
    function ribbonFramed(x, y, w, h, c, s, d, water) {
      const far = Math.max(x + 2, Math.min(x + w - 2, plan.vanishing)), near = x + w / 2;
      const edgeTone = mix(c, s, .64), grit = mix(c, d, .5), bend = (random() - .5) * w * (water ? .64 : .38);
      for (let yy = 0; yy < h; yy++) {
        const t = yy / Math.max(1, h - 1);
        const center = far + (near - far) * t + Math.sin(t * Math.PI * 1.5) * bend * (1 - t);
        const half = 1 + t ** (water ? 1.48 : 1.82) * w * .49;
        const left = Math.max(x, Math.round(center - half)), right = Math.min(x + w - 1, Math.round(center + half));
        rect(left, y + yy, right - left + 1, 1, c);
        rect(left, y + yy, 1, 1, edgeTone); rect(right, y + yy, 1, 1, edgeTone);
        const space = right - left - 2;
        if (activeInk?.brush !== 'solid' && space > 2 && yy % (water ? 3 : 5) === 0) {
          const length = Math.min(space, 2 + t * (water ? 17 : 8));
          rect(left + 1 + random() * (space - length), y + yy, length, 1, water && random() > .68 ? d : grit);
        }
      }
    }
    function ridgeRich(x, y, w, h, c, s, d, count, hang) {
      const n = (count || 1) + 2, litL = litLeft(x + w / 2);
      const pts = [[x, y + h]];
      for (let i = 0; i <= n; i++) pts.push([x + i * w / n, hang ? y + h - random() * h * .6 : y + random() * h * .6]);
      pts.push([x + w, y + h]);
      poly(pts, c, s);
      for (let i = 1; i + 1 < pts.length; i++) {
        const face = (pts[i][0] < x + w / 2) === litL ? d : s;
        line(...pts[i], pts[i][0] + w * .06, hang ? y : y + h, i % 2 ? s : face);
      }
    }
    function obeliskRich(x, y, w, h, c, s, d) {
      const litL = litLeft(x + w / 2), mid = x + w / 2;
      poly([[x, y + h], [x + w * .2, y + h * .14], [mid, y], [x + w * .8, y + h * .14], [x + w, y + h]], c, 0);
      if (litL) {
        poly([[x, y + h], [x + w * .2, y + h * .14], [mid, y], [mid, y + h]], mixHex(c, d, .45));
        poly([[mid, y], [x + w * .8, y + h * .14], [x + w, y + h], [mid, y + h]], s);
      } else {
        poly([[mid, y], [x + w * .8, y + h * .14], [x + w, y + h], [mid, y + h]], mixHex(c, d, .45));
        poly([[x, y + h], [x + w * .2, y + h * .14], [mid, y], [mid, y + h]], s);
      }
      line(mid, y, mid, y + h, 0);
      for (let i = 1; i <= 3; i++) rect(x + w * .35, y + h * i / 5, 2, 2, d);
    }
    function porticoRich(x, y, w, h, c, s, d, count) {
      const top = h * .27, litL = litLeft(x + w / 2), cw = Math.max(5, w / (Math.max(2, count) * 3));
      poly([[x - 2, y + top], [x + w / 2, y], [x + w + 2, y + top]], litL ? c : s, 0);
      poly([[x + w / 2, y], [x + w + 2, y + top], [x + w / 2, y + top]], litL ? s : c);
      line(x - 2, y + top, x + w / 2, y, 0); line(x + w / 2, y, x + w + 2, y + top, 0);
      line(x + 5, y + top - 2, x + w - 5, y + top - 2, d);
      rect(x, y + top, w, 5, s); rect(x, y + top, w, 1, d);
      const n = Math.max(2, count);
      for (let i = 0; i < n; i++) columnRich(x + i * (w - cw) / (n - 1), y + top + 5, cw, h - top - 9, c, s, d);
      rect(x - 3, y + h - 4, w + 6, 4, s); rect(x - 3, y + h - 4, w + 6, 1, d);
    }
    function paintLayer(layer) {
      const broadBackWall = plan.framing && plan.view === 'interior' && layer.kind === 'wall' && layer.role === 'backdrop' &&
        layer.w >= width * .78 && layer.y < plan.horizon;
      if (broadBackWall && (cornerView || iso)) return false;
      let p = broadBackWall ? { ...layer, ...farWall } : layer;
      if (plan.framing?.distance === 'distant' && (plan.layout === 'auto' || plan.layout?.mode === 'auto') &&
          p.depth === 'far' && p.role === 'hero' && skylineKinds.has(p.kind)) {
        const center = Math.max(0, Math.min(width - 1, Math.round(p.x + p.w / 2)));
        const crest = crests[center], foot = p.y + p.h;
        if (crest >= 0 && Math.abs(crest - foot) <= 26) p = { ...p, y: crest - p.h + 4 };
      }
      const { x, y, w, count, pattern } = p;
      const { h } = p;
      activeInk = plan.framing ? inkFor(p, framedLight.x) : undefined;
      const { c, s, d } = layerColors(p);
      if (plan.framing && (p.kind === 'floor' || p.kind === 'light_rays')) return false;
      if (plan.framing && (p.kind === 'cloud' || p.kind === 'smoke')) { billows(p, c, s, d); return; }
      if (plan.framing && p.ink) { drawInkShape(p, c, s, d); return; }
      if (p.kind === 'flame') {
        const hot=mix(d,'#fff5a5',.65),ember=mix(c,'#d54b13',.52),base=y+h;
        // Interleaving flame tongues form a bright core and broken ember edges.
        // A supplied contour takes precedence and uses the same pigment treatment.
        for(let i=0;i<5;i++){
          const center=x+w*(.12+i*.19),tw=w*(.28+(i%3)*.055),th=h*[.46,.78,1,.64,.86][i],lean=(i%2?1:-1)*tw*.37;
          const points=[[center-tw*.62,base],[center-tw*.55,base-th*.36],[center-tw*.25,base-th*.56],
            [center+lean,base-th],[center+tw*.17,base-th*.68],[center+tw*.38,base-th*.46],[center+tw*.62,base]];
          poly(points,c,undefined,(xx,yy,left,right)=>{
            const inset=Math.min(xx-left,right-xx)/Math.max(1,right-left),heat=(yy-(base-th))/th*.52+inset*1.26+pencilGrain(xx,yy,activeInk?.pixel||1)*.27;
            return heat>.78?hot:heat>.51?d:heat>.24?c:ember;
          });
        }
        return;
      }
      if (plan.framing && p.kind === 'window') { paintWindow(p, c, s, d); return; }
      if (plan.framing && (['table', 'workbench', 'banquet_table', 'bookshelf'].includes(p.kind) ||
          (cornerView || iso || plan.projection && (p.role === 'skyline' || plan.composition === 'corridor_depth')) &&
          ['building', 'tower', 'arcology_block', 'shopfront', 'keep_tower', 'rust_tower', 'clock_tower'].includes(p.kind))) {
        paintProjectedProp(p, c, s, d);
        return;
      }
      if (richerDraw && Grammar.shouldPaint(p, richerDraw, allKinds)) {
        Grammar.paintScenery(p, { c, s, d, accent: plan.accent, light: plan.light, foliage: ((plan.accents || []).find(a => a.usage === 'vegetation') || {}).color || mixHex(plan.accent || d, '#3a7a38', .45), lighting: plan.lighting }, { rect, line, poly, ellipse, mixHex, lumaOf, hash, litLeft, ctx, width, height });
        return;
      }
      if (plan.framing && (p.kind === 'mountain' || p.kind === 'ridge')) {
        terrainFramed(p, c, s, d);
        return;
      }
      if (plan.framing && (p.kind === 'road' || p.kind === 'river' && !ditherTargetsOn.includes('water'))) {
        ribbonFramed(x, y, w, h, c, s, d, p.kind === 'river');
        return;
      }
      if (richerDraw) {
        if (p.kind === 'pillar') { columnRich(x, y, w, h, c, s, d); return; }
        if (p.kind === 'mountain') {
          for (let i = 0; i < count; i++) {
            const span = w / Math.max(1, count) * 1.65;
            random(); random();
            for (let j = 0; j < span * h / 20; j++) { random(); random(); random(); }
          }
          mountainRich(x, y, w, h, c, s, d, count, p.variant); return;
        }
        if (p.kind === 'building') { buildingRich(x, y, w, h, c, s, d, count); return; }
        if (p.kind === 'road') {
          for (let i = 0; i < count * 8; i++) { random(); random(); }
          roadRich(x, y, w, h, c, s, d); return;
        }
        if (p.kind === 'ridge' || p.kind === 'stalactite') { ridgeRich(x, y, w, h, c, s, d, count, p.kind === 'stalactite'); return; }
        if (p.kind === 'obelisk') { obeliskRich(x, y, w, h, c, s, d); return; }
        if (p.kind === 'portico') { porticoRich(x, y, w, h, c, s, d, count); return; }
      }
      if (flag('ARCHITECTURE_EXPANSION') && Expansion?.has(p.kind)) {
        Expansion.paint(ctx,p.kind,x,y,w,h,[typeof c==='number'?palette[c]:c,typeof s==='number'?palette[s]:s,typeof d==='number'?palette[d]:d]);
        return;
      }
      switch (p.kind) {
        case 'ceiling': {
          const center = Math.min(x + w * .78, Math.max(x + w * .22, plan.vanishing));
          const vault = [[x, y], [x+w, y], [x+w, y+h],
            [x+w*.84, y+h*.82], [center, y+h*.53], [x+w*.16, y+h*.82], [x, y+h]];
          poly(vault, s, plan.shadow);
          const inset = vault.slice(2).map(([xx, yy]) => [xx, yy - h * .17]);
          const face = [[x, y], [x+w, y], ...inset];
          poly(face, c);
          for (let i = 1; i < inset.length; i++) line(...inset[i-1], ...inset[i], mix(c, d, .25));
          break;
        }
        case 'smoke': billows(p, c, s, d); break;
        case 'cloud': {
          const lobes = [];
          for (let i = 0; i < count + 3; i++) lobes.push({ x: x + i * w / (count + 3) - w / (count + 3),
            y: y + h * (.15 + random() * .35), w: w / (count + 3) * (1.8 + random()), h: h * (.5 + random() * .35) });
          for (const l of lobes) {
            ellipse(l.x, l.y, l.w, l.h, s);
            ellipse(l.x, l.y, l.w * .84, l.h * .76, c);
            ellipse(l.x + l.w * .08, l.y + 1, l.w * .55, l.h * .39, mix(c, d, .5));
            for (let i = 0; i < l.w * l.h / 18; i++) {
              const xx = random(), yy = random(), dx = (xx - .5) * 2, dy = (yy - .5) * 2;
              if (dx * dx + dy * dy < 1 && yy > .45) rect(l.x + xx * l.w, l.y + yy * l.h, 1, 1, random() > yy ? c : mix(c, s, .55));
            }
          } break;
        }
        case 'mountain': {
          for (let i = 0; i < count; i++) {
            const span = w / Math.max(1, count) * 1.65, xx = x + (i - .25) * w / count, peak = xx + span * (.35 + random() * .3), yy = y + random() * h * .25;
            poly([[xx, y + h], [peak, yy], [xx + span, y + h]], s, 0);
            poly([[xx, y + h], [peak, yy], [peak + span * .04, y + h]], c);
            poly([[peak, yy], [peak - span * .15, yy + h * .32], [peak - span * .03, yy + h * .25], [peak + span * .05, yy + h * .44], [peak + span * .12, yy + h * .22]], d);
            for (let j = 0; j < span * h / 20; j++) {
              const f = .15 + random() * .82, left = peak + (xx - peak) * f, right = peak + span * .04;
              const px = left + random() * Math.max(1, right - left), py = yy + f * (y + h - yy);
              line(px, py, px + 2, Math.min(y + h, py + 3 + random() * 6), j % 4 ? mix(c, s, .4) : d);
            }
          } break;
        }
        case 'dunes': {
          for (let band = 0; band < count + 2; band++) {
            const yy = y + band * h / (count + 2), amp = 2 + band * 1.5, phase = random() * Math.PI * 2;
            const points = [[x, y + h]];
            for (let xx = 0; xx <= w; xx += 3) points.push([x + xx, yy + Math.sin(xx / Math.max(12, w / 5) + phase) * amp]);
            points.push([x + w, y + h]); poly(points, band % 2 ? c : mix(c, s, .22));
            for (let xx = 0; xx < w; xx++) { const ridge = yy + Math.sin(xx / Math.max(12, w / 5) + phase) * amp;
              rect(x + xx, ridge, 1, 1, d);
              if (xx % 3 === 0) rect(x + xx, ridge + 2 + random() * (band + 2), 1, 1, mix(c, s, .5));
            }
          } break;
        }
        case 'tower': tower(x, y, w, h, c, s, d, count); break;
        case 'citadel': {
          for (let i = 0; i < Math.max(3, count); i++) {
            const n = Math.max(3, count), ww = w / (n + 1), xx = x + i * (w - ww) / (n - 1), hh = h * (.6 + .35 * (1 - Math.abs(i - (n - 1) / 2) / (n / 2)));
            tower(xx, y + h - hh, ww, hh, c, s, d, 4);
          }
          rect(x - 3, y + h * .73, w + 6, h * .27, s);
          for (let i = 0; i < Math.max(3, count); i++) arch(x + i * w / Math.max(3, count) + 2, y + h * .76, w / Math.max(3, count) - 4, h * .21, c, 0, d);
          line(x - 3, y + h * .73, x + w + 2, y + h * .73, d); break;
        }
        case 'road':
          poly([[x + w * .46, y], [x + w * .54, y], [x + w, y + h], [x, y + h]], c, s);
          for (let i = 0; i < count * 8; i++) { const f = random(); rect(x + w / 2 + (random() - .5) * w * f, y + f * h, 1 + f * 5, 1, i % 2 ? s : d); } break;
        case 'stars':
          for (let i = 0; i < count * 8; i++) { const xx = x + random() * w, yy = y + random() * h; rect(xx, yy, 1, 1, i % 3 ? c : d); if (i % 17 === 0) { line(xx - 2, yy, xx + 2, yy, d); line(xx, yy - 2, xx, yy + 2, d); } } break;
        case 'wall':
          if (plan.framing && pattern === 'cracked') { ruinedWall(x, y, w, h, c, s, d); break; }
          rect(x, y, w, h, 0); rect(x + 1, y + 1, w - 2, h - 2, c);
          texture(x + 2, y + 2, w - 4, h - 4, pattern, s, d);
          line(x, y, x + w - 1, y, d); line(x, y + h - 1, x + w - 1, y + h - 1, s); break;
        case 'pillar': column(x, y, w, h, c, s, d); break;
        case 'arch': arch(x, y, w, h, c, s, d); break;
        case 'portico': {
          const top = h * .27, cw = Math.max(4, w / (Math.max(2, count) * 3));
          poly([[x - 2, y + top], [x + w / 2, y], [x + w + 2, y + top]], c, 0);
          poly([[x + 5, y + top - 3], [x + w / 2, y + 6], [x + w - 5, y + top - 3]], s);
          line(x + 5, y + top - 2, x + w - 5, y + top - 2, d);
          rect(x, y + top, w, 5, s); rect(x, y + top, w, 1, d);
          for (let i = 0; i < Math.max(2, count); i++) column(x + i * (w - cw) / (Math.max(2, count) - 1), y + top + 5, cw, h - top - 9, c, s, d);
          rect(x - 3, y + h - 4, w + 6, 4, s); rect(x - 3, y + h - 4, w + 6, 1, d); break;
        }
        case 'door':
          rect(x, y, w, h, s); arch(x - 2, y - 3, w + 4, h + 3, c, 0, d);
          for (let i = 3; i < w - 2; i += 4) line(x + i, y + 4, x + i, y + h - 1, c);
          rect(x + w * .72, y + h * .6, 2, 2, d); break;
        case 'building':
          rect(x, y + h * .32, w, h * .68, c);
          texture(x + 1, y + h * .34, w - 2, h * .64, pattern, s, d);
          poly([[x - 2, y + h * .35], [x + w * .4, y], [x + w + 2, y + h * .35]], s, 0);
          rect(x + w * .4, y + h * .6, w * .2, h * .4, 0);
          for (let i = 1; i <= Math.min(4, count); i++) { const xx = x + i * w / (Math.min(4, count) + 1); rect(xx - 1, y + h * .43, 4, 6, 0); rect(xx, y + h * .44, 2, 3, d); }
          line(x, y + h - 1, x + w, y + h - 1, 0); break;
        case 'bridge':
          for (let i = 0; i < count; i++) arch(x + i * w / count, y + h * .25, w / count + 1, h * .75, c, s, d);
          rect(x, y, w, h * .23, c); texture(x, y, w, h * .22, pattern, s, d); line(x, y, x + w, y, d); break;
        case 'stairs':
          for (let i = 0; i < count + 2; i++) { const f = (i + 1) / (count + 2); rect(x + w * (1 - f) / 2, y + h * i / (count + 2), w * f, h / (count + 2) + 1, i % 2 ? c : s); line(x + w * (1 - f) / 2, y + h * i / (count + 2), x + w * (1 + f) / 2, y + h * i / (count + 2), d); } break;
        case 'ridge':
        case 'stalactite': {
          const pts = [[x, y + h]];
          for (let i = 0; i <= count + 2; i++) pts.push([x + i * w / (count + 2), y + random() * h * .6]);
          pts.push([x + w, y + h]);
          if (p.kind === 'stalactite') for (const pt of pts) pt[1] = y + h - (pt[1] - y);
          poly(pts, c, s);
          for (let i = 1; i + 1 < pts.length; i++) line(...pts[i], pts[i][0] + w * .06, p.kind === 'ridge' ? y + h : y, i % 2 ? s : d); break;
        }
        case 'tree':
        case 'roots': {
          const cx = x + w / 2;
          poly([[cx - w * .1, y + h], [cx - w * .05, y + h * .25], [cx + w * .08, y + h * .2], [cx + w * .12, y + h]], s, 0);
          line(cx, y + h * .3, cx + 1, y + h, d);
          for (let i = 0; i < count + 2; i++) { const f = i / (count + 2), xx = x + (i % 2 ? .8 : .15) * w, yy = y + h * (.1 + f * .65);
            line(cx, y + h * (.55 + f * .25), xx, yy, s);
            if (p.kind === 'tree') { ellipse(xx - w * .19, yy - h * .09, w * .4, h * .28, c); texture(xx - w * .13, yy, w * .23, h * .12, 'stipple', s, d); }
          } break;
        }
        case 'pool':
          ellipse(x - 2, y - 1, w + 4, h + 3, 0); ellipse(x, y, w, h, s); ellipse(x + 2, y + 1, w - 4, h - 3, c);
          for (let i = 0; i < 18; i++) { const yy = y + h * (.25 + random() * .5); rect(x + w * .22 + random() * w * .45, yy, 2 + random() * w * .1, 1, d); } break;
        case 'river':
          poly([[x + w * .45, y], [x + w * .55, y], [x + w * .65, y + h * .45], [x + w, y + h], [x, y + h], [x + w * .35, y + h * .5]], c, s);
          for (let i = 0; i < 20; i++) { const f = random(); rect(x + w / 2 + (random() - .5) * w * f, y + f * h, 2 + f * 8, 1, d); } break;
        case 'crystal':
          for (let i = 0; i < count; i++) { const ww = w / Math.max(2, count), xx = x + i * (w - ww) / Math.max(1, count - 1), hh = h * (.6 + random() * .4);
            poly([[xx, y + h], [xx + 1, y + h - hh + 5], [xx + ww * .5, y + h - hh], [xx + ww, y + h - hh + 6], [xx + ww, y + h]], c, 0);
            poly([[xx + ww * .5, y + h - hh], [xx + ww, y + h - hh + 6], [xx + ww, y + h], [xx + ww * .5, y + h]], s);
            line(xx + 2, y + h - hh + 6, xx + ww * .5, y + h - hh + 2, d);
          } break;
        case 'statue':
          rect(x + w * .1, y + h * .86, w * .8, h * .14, s); line(x + w * .1, y + h * .86, x + w * .9, y + h * .86, d);
          ellipse(x + w * .35, y, w * .3, h * .19, c);
          poly([[x + w * .35, y + h * .18], [x + w * .63, y + h * .18], [x + w * .85, y + h * .83], [x + w * .15, y + h * .83]], c, s);
          for (let i = 2; i < 7; i++) line(x + w * .5, y + h * .3, x + w * i / 8, y + h * .8, s);
          line(x + w * .4, y + h * .22, x + w * .3, y + h * .8, d); break;
        case 'grave':
          rect(x, y + h * .86, w, h * .14, s); rect(x + w * .2, y + h * .2, w * .6, h * .7, c);
          ellipse(x + w * .2, y, w * .6, h * .4, c);
          for (let i = 0; i < 3; i++) rect(x + w * .32, y + h * (.4 + i * .1), w * .35, 1, s); break;
        case 'obelisk':
          poly([[x, y + h], [x + w * .2, y + h * .14], [x + w / 2, y], [x + w * .8, y + h * .14], [x + w, y + h]], c, 0);
          poly([[x + w / 2, y], [x + w * .8, y + h * .14], [x + w, y + h], [x + w / 2, y + h]], s);
          for (let i = 1; i <= count + 2; i++) rect(x + w * .35, y + h * i / (count + 4), 2, 2, d); break;
        case 'brazier':
          rect(x + w * .4, y + h * .5, w * .2, h * .5, s);
          poly([[x, y + h * .4], [x + w, y + h * .4], [x + w * .7, y + h * .65], [x + w * .3, y + h * .65]], s, 0);
          for (let i = 0; i < count + 2; i++) { const xx = x + w * (.1 + random() * .65); poly([[xx, y + h * .45], [xx + 2, y + random() * h * .3], [xx + w * .2, y + h * .45]], c); }
          rect(x + w * .4, y + h * .25, w * .2, h * .2, d); break;
        case 'fresco':
        case 'mosaic':
          if (plan.framing && p.kind === 'mosaic' && p.role === 'ground') {
            const scale = Math.max(.16, Math.min(1, (y - plan.horizon + 2) / Math.max(1, y + h - plan.horizon)));
            const project = edge => plan.vanishing + (edge - plan.vanishing) * scale;
            const points = [[project(x), y], [project(x + w), y], [x + w, y + h], [x, y + h]];
            const tessera = mix(c, d, .38);
            poly(points, c, s, (xx, yy, left, right) => {
              const edge = Math.min(xx - left, right - xx, yy - y, y + h - yy);
              return edge < 2 ? d : ((xx + yy * 2) % 7 < 3 && (yy - y) % 4 < 2 ? tessera : c);
            });
            break;
          }
          rect(x, y, w, h, s); rect(x + 2, y + 2, w - 4, h - 4, c);
          for (let i = 1; i <= count; i++) { const xx = x + i * w / (count + 1); ellipse(xx - 2, y + h * .22, 4, 4, d); poly([[xx - 2, y + h * .4], [xx + 2, y + h * .4], [xx + 5, y + h * .8], [xx - 5, y + h * .8]], d, s); }
          if (p.kind === 'mosaic') for (let xx = x + 2; xx < x + w - 2; xx += 3) for (let yy = y + 2; yy < y + h - 2; yy += 3) rect(xx, yy, 1, 1, s); break;
        case 'channel': {
          const near = x + w * .5, far = plan.vanishing + (near - plan.vanishing) * .24;
          poly([[far - w * .1, y], [far + w * .1, y], [x + w, y + h], [x, y + h]], s);
          line(far + w * .1, y, x + w, y + h, d, activeInk?.pressure * .25);
          break;
        }
        case 'sun': case 'moon': ellipse(x, y, w, h, c); if (p.kind === 'moon') ellipse(x + w * .3, y - 1, w, h, s); break;
        case 'mist':
          for (let i = 0; i < count + 3; i++) rect(x + random() * w * .25, y + random() * h, w * (.5 + random() * .5), 1, i % 2 ? c : d); break;
        case 'grass':
          for (let i = 0; i < count * 8; i++) { const xx = x + random() * w, yy = y + random() * h; line(xx, yy, xx + (random() - .5) * 5, yy - 2 - random() * 4, i % 3 ? c : d); } break;
        case 'rubble':
          for (let i = 0; i < count * 3; i++) { const xx = x + random() * w, yy = y + random() * h, ww = 2 + random() * Math.min(10, w / 3); poly([[xx, yy], [xx + ww, yy - 2], [xx + ww + 2, yy + 3], [xx - 1, yy + 3]], i % 2 ? c : s, 0); rect(xx + 1, yy, ww - 1, 1, d); } break;
        default: if (catalogOn) extraKind(p); break;
      }
      if (ditherTargetsOn.includes('water') && (p.kind === 'pool' || p.kind === 'river')) ditherWaterLayer(p, c, s, d);
    }
    function paintFramedLayer(p) {
      if (paintLayer(p) === false || p.ink) return;
      const variants = detailVariants(p);
      if (variants.size) {
        snapshotDetails();
        paintLayerDetails(p, variants);
        snapshot = null;
      }
    }
    if (plan.framing) {
      for (const band of depthBands) {
        const layers = plan.layers.filter(p => inBand(p.depth, band)).map(p => ({ p, pass: paintPass(p, enclosed) }));
        // In a depth band, lay down surfaces and atmosphere first. A prop's foot is its depth cue.
        layers.sort((a, b) => a.pass - b.pass || (a.pass === PAINT_PASS.object ? a.p.y + a.p.h - b.p.y - b.p.h : 0));
        for (const { p, pass } of layers) {
          if (pass < PAINT_PASS.atmosphere) paintFramedLayer(p);
        }
        if (plan.details || plan.detailLevel === 'rich' && band === 'mid') {
          snapshotDetails();
          paintDetailStamps(band);
          paintGravel(band);
          snapshot = null;
        }
        for (const { p, pass } of layers) {
          if (pass >= PAINT_PASS.atmosphere) paintFramedLayer(p);
        }
      }
      // Fine portraits retain every native pixel; older framed art keeps its
      // original multicolor proportions when re-rendered from saved plans.
      if(fine)finePortraitValues(ctx);else pixelate(ctx, 1, 1);
      return ctx.canvas;
    }
    const ordered = orderLayers(plan.layers);
    const banded = ordered.some(p => p.depth) || (plan.details || []).some(d => d.depth);
    if (!banded) { for (const p of ordered) paintLayer(p); applyDetails(null); }
    else for (const band of depthBands) {
      for (const p of ordered) if ((p.depth || 'mid') === band) paintLayer(p);
      applyDetails(band);
    }
    const richer = !!(plan.detailLevel || plan.materials || plan.accents || plan.details || plan.dither
      || plan.layers.some(p => p.material || p.variant || p.depth || p.steps));
    const preLight = richer && ctx.getImageData ? ctx.getImageData(0, 0, width, height) : null;
    if (catalogOn && plan.lighting) lightingPass(ctx, plan);
    if (richer && preLight && ctx.getImageData) {
      const post = ctx.getImageData(0, 0, width, height), A = preLight.data, B = post.data, lit = new Uint8ClampedArray(B);
      let sumA = 0, sumB = 0, n = width * height;
      for (let i = 0; i < A.length; i += 4) { sumA += A[i] * .3 + A[i + 1] * .59 + A[i + 2] * .11; sumB += B[i] * .3 + B[i + 1] * .59 + B[i + 2] * .11; }
      const preMean = sumA / n, litMean = sumB / n;
      const gain = Math.min(1.08, 1 + 0.4 * Math.max(0, preMean / Math.max(1, litMean) - 1));
      for (let i = 0; i < B.length; i += 4) {
        const preL = A[i] * .3 + A[i + 1] * .59 + A[i + 2] * .11, postL = B[i] * .3 + B[i + 1] * .59 + B[i + 2] * .11;
        let g = gain;
        if (preL > 170 && postL < preL * .92) g = Math.max(g, Math.min(1.18, preL / Math.max(1, postL)));
        if (g > 1) {
          let rr = B[i] * g, gg = B[i + 1] * g, bb = B[i + 2] * g;
          const mx = Math.max(rr, gg, bb);
          if (mx > 250) { const k = 250 / mx; rr *= k; gg *= k; bb *= k; }
          B[i] = rr; B[i + 1] = gg; B[i + 2] = bb;
        }
      }
      let sumC = 0;
      for (let i = 0; i < B.length; i += 4) sumC += B[i] * .3 + B[i + 1] * .59 + B[i + 2] * .11;
      const nowMean = sumC / n, headroom = plan.view === 'interior' ? 3 : 10;
      let capMean = litMean + headroom;
      if (plan.view === 'interior' && nowMean > 82) capMean = Math.min(capMean, 82);
      if (nowMean > capMean) {
        let midSum = 0, midN = 0;
        const Lof = (arr, i) => arr[i] * .3 + arr[i + 1] * .59 + arr[i + 2] * .11;
        for (let i = 0; i < B.length; i += 4) { const L = Lof(B, i); if (L < 170 && Lof(A, i) <= 170) { midSum += L; midN++; } }
        const need = nowMean - capMean;
        const midMean = midN ? midSum / midN : 0;
        const drop = midN && midMean > 8 ? Math.min(0.22, need / (midMean * (midN / n))) : 0;
        if (drop > 0) {
          for (let i = 0; i < B.length; i += 4) {
            if (Lof(B, i) >= 170 || Lof(A, i) > 170) continue;
            B[i] = B[i] * (1 - drop) + lit[i] * drop;
            B[i + 1] = B[i + 1] * (1 - drop) + lit[i + 1] * drop;
            B[i + 2] = B[i + 2] * (1 - drop) + lit[i + 2] * drop;
          }
        }
      }
      if (plan.view === 'interior') {
        const Lof2 = (arr, i) => arr[i] * .3 + arr[i + 1] * .59 + arr[i + 2] * .11;
        let sumF = 0;
        for (let i = 0; i < B.length; i += 4) sumF += Lof2(B, i);
        const target = 82;
        if (sumF / n > target + 0.2) {
          let midSum = 0, hiSum = 0;
          for (let i = 0; i < B.length; i += 4) {
            const L = Lof2(B, i);
            if (L >= 170 || Lof2(A, i) > 170) hiSum += L; else midSum += L;
          }
          if (midSum > 0) {
            const k = Math.max(0.75, Math.min(1, (target * n - hiSum) / midSum));
            for (let i = 0; i < B.length; i += 4) {
              if (Lof2(B, i) >= 170 || Lof2(A, i) > 170) continue;
              B[i] *= k; B[i + 1] *= k; B[i + 2] *= k;
            }
          }
        }
      }
      ctx.putImageData(post, 0, 0);
    }
    if (pixelOn && plan.palette) pixelate(ctx, 2);
    return ctx.canvas;
  }
  function roomLight(plan, skyLight) {
    const window = ['interior', 'cavern'].includes(plan.view) && plan.layers.find(p => ['window', 'tracery_window', 'light_rays'].includes(p.kind));
    if (window) {
      const x = window.x + window.w / 2;
      return { x, beam: { x, y: Math.min(172, Math.max(plan.horizon + 15, window.y + window.h + 8)),
        spread: Math.max(7, Math.min(34, window.w * .46)), drift: x <= plan.vanishing ? 1 : -1 } };
    }
    if (skyLight) return { x: skyLight.x + skyLight.w / 2 };
    if (['candle_pools', 'torch_flicker', 'lamp_reading', 'crystal_glow', 'lava_underglow', 'twin_braziers', 'chandelier_glow'].includes(plan.lighting)) {
      const source = plan.layers.find(p => ['brazier', 'lantern', 'campfire', 'crystal', 'lava', 'chandelier'].includes(p.kind));
      if (source) {
        const x = source.x + source.w / 2;
        return { x, pool: { x, y: Math.max(plan.horizon + 18, Math.min(183, source.y + source.h + 7)),
          radius: Math.max(34, Math.min(72, source.w + 27)) } };
      }
    }
    if (plan.lighting === 'golden_hour' || plan.lighting === 'moonlit') return { x: plan.lighting === 'golden_hour' ? 295 : 60 };
    return { x: plan.vanishing };
  }
  function lightingPass(ctx, plan) {
    const img = ctx.getImageData(0, 0, width, height), d = img.data, L = plan.lighting;
    const source = { shaft_from_above: [160, 0], golden_hour: [300, plan.horizon], moonlit: [60, 20], backlit_silhouette: [160, plan.horizon], lava_underglow: [160, 200],
      crystal_glow: [160, 150], candle_pools: [80, 160], twin_braziers: [60, 150], torch_flicker: [40, 110], chandelier_glow: [160, 30], lamp_reading: [120, 120] }[L] || [160, 90];
    const tint = { golden_hour: [1.12, 1, .82], moonlit: [.8, .88, 1.15], lava_underglow: [1.2, .85, .7], crystal_glow: [.85, 1.05, 1.15], sandstorm_haze: [1.08, 1, .8],
      storm_flash: [.9, .95, 1.1], aurora_veil: [.85, 1.1, 1.05], dappled_canopy: [.92, 1.08, .88], fog_bank: [.95, .97, 1] }[L] || [1.06, 1, .92];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 4, dist = Math.hypot(x - source[0], (y - source[1]) * 1.3) / 260;
      let f = Math.max(.55, 1.25 - dist);
      if (L === 'dappled_canopy') f *= (hash(`${x >> 3},${y >> 3}`) % 5) ? 1 : .8;
      if (L === 'twin_braziers') f = Math.max(f, 1.25 - Math.hypot(x - 260, (y - 150) * 1.3) / 260);
      if (L === 'fog_bank' || L === 'sandstorm_haze') { const m = Math.min(.45, (y - plan.horizon + 40) / 220); if (m > 0) for (let i = 0; i < 3; i++) d[k + i] = d[k + i] * (1 - m) + 200 * m; }
      for (let i = 0; i < 3; i++) d[k + i] = Math.min(255, d[k + i] * f * tint[i]);
    }
    ctx.putImageData(img, 0, 0);
  }
  return { width, height, palette, kinds, framedKinds, catalogKinds, allKinds, patterns, materialNames, detailLevels, rampSteps, accentUsages, depthBands, rasterVersion,
    framingEmphases, subjectDistances, projections, brushes, inkPlanPattern, stampTypes, variantNames, shadeRamp, validate, hash, paint, description, grammar: Grammar };
});
