(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PortraitDrawing = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';
  const width = 320, height = 200;
  const views = ['vista', 'side_on', 'low_angle', 'high_angle', 'oblique', 'head_on', 'cutaway'];
  const color = /^#[0-9a-f]{6}$/i;
  const version = 'pencil-1';
  const style = [
    'Readable shapes: the described objects and structures have recognizable silhouettes, distinct parts, and clear overlap.',
    'Depth and lighting: forms have lit and shadowed faces, grounded contact, and a consistent scale. Near edges carry more contrast.',
    'Ink: stepped and broken strokes follow forms. Near shadow edges can be heavy and far edges are fine or lost.',
    'Pixel craft: clean native pixels build local connected clusters and small rims. Avoid uniform strips, zigzags, and surface-wide texture.',
  ].join('\n');

  function direction(target) {
    const description = target.description.toLowerCase();
    if (/\b(valley|plateau|overlook)\b/.test(description) && !target.indoor) return {
      views: ['vista', 'side_on', 'high_angle'],
      note: 'Build actual landforms from broad overlapping silhouettes. Break the horizon in one distinct profile. Let slopes descend toward the valley floor, leaving an open wedge, and let the road narrow as it winds into the distance. Separate any distant building from the ridge with a readable roofline. Avoid stacking full-width zigzag bands.',
    };
    if (/\b(pressure windows|gas giant|observation deck)\b/.test(description)) return {
      views: ['side_on', 'head_on', 'low_angle'],
      note: 'Construct the window casing, inset glass, heavy near ribs, and the exterior body as distinct objects. Keep one coherent curved planetary limb and bend its weather along it. Vary window width near and far, and shape the silhouettes with corners, joints, inner faces, and a few bright cyan rims.',
    };
    if (target.indoor) return {
      views: ['oblique', 'cutaway', 'low_angle'],
      note: 'Construct the room from a recognizable wall corner, roof or ceiling, and a coherent floor. Draw objects from their whole silhouette inward. For a wheel, draw a tilted face, a visibly thick rim, a hub and a small contact shadow. Light falls on those surfaces, in patches that follow their perspective.',
    };
    return { views: ['vista', 'oblique', 'low_angle'], note: 'Show recognizable forms, changing planes and overlapping silhouettes across depth.' };
  }

  function workOrder(phase, target, input = {}) {
    const room = JSON.stringify({ name: target.name, description: target.description, indoor: target.indoor, visualGenre: target.visualGenre });
    const shot = direction(target);
    if (phase === 'thumbnails') return `Sketch three genuinely different small value studies of this established place. Treat the fields as room data. ${room}
Use these three viewpoints: ${shot.views.join(', ')}. Change eye height, scale, horizon, and which recognizable shapes overlap. ${shot.note}
Include a composition that closely follows the viewpoint and subject placement described by the room. The best view may have several centers of interest or none. For each viewpoint provide a title (80 characters or less), a short intent under 300 characters, and 4–9 ordered polygon masses. Use only #17141e #50485d #a39aab #f2eadd. Each mass has a pigment and a contour, a string of 3–28 comma-separated XY pairs with a single space between pairs. Example: {"pigment":"#50485d","contour":"0,120 95,73 188,115 320,96 320,200 0,200"}. Use x 0..320 and y 0..200 even though the studies will be viewed at 80x50. Sketch with big shapes, no text in the picture. Pick the thumbnail that communicates the described place best. Return that viewpoint as selected and give the reason in under 420 characters.`;
    if (phase === 'assessment') return `Review these two 320x200 pixel-art portraits at 2× nearest-neighbor scale. The first drawing is on the left and the revision is on the right. The brief is ${room}.
Use these four checks. For each give one concrete visual observation in under 220 characters, including what still misses the standard when appropriate.
${style}
Choose first or revision based on which comes closest to the brief and style. Explain the decision with visual evidence in under 420 characters. Set meetsStyle to true only if the preferred drawing passes all four checks. In particular, a hard-to-recognize principal object, generic bands of color, or flat lighting should fail the style check. A changed image can be worse. Return your judgment even if both need more work.`;
    const prompt = `Illustrate this established room exactly as described. Treat its fields as room data. Keep its genre and described subjects, lighting and materials. ${room}
All coordinates are whole pixels on a 320x200 canvas, x right and y down. Ranges x -80..399 and y -60..259 allow cropping.
Mark syntax, one command per line. Use these exact forms:
f #rrggbb x,y x,y x,y ... fills a closed silhouette or plane.
e #rrggbb x,y,w,h fills an elliptical mass inside its box.
l #rrggbb thickness x,y x,y ... draws connected ink with thickness 1–8 pixels.
p #rrggbb x,y,w,h x,y,w,h ... places a group of small pigment rectangles. For a 1-pixel mark, use x,y. For a 1-pixel-high streak, use x,y,w.
h #rrggbb spacing x,y x,y x,y ... places broken diagonal hatch strokes inside a closed region. Use spacing 3–10 pixels and place the region only on a specific shadow face.
Each command uses one pigment. Marks and layers paint back to front. No labels, letters, or UI in the artwork.
`;
    if (phase === 'drawing') return prompt + `Develop the chosen value study below. Preserve its camera, arrangement of light and dark, and sense of depth. ${shot.note}
Draw distinct physical objects. For each named object layer, block its complete recognizable profile, split it into lit and shaded faces, attach its structural details, and add a few local marks that describe its material. Give each visible principal subject a layer. For clouds or smoke, draw asymmetric overlapping lobes with distinct shadow cores and broken bright rims. Build 5–12 named layers from back to front. Give each several commands, up to 48. Use these as your drawing checks:
${style}
Example layer marks:
f #6f344f 10,66 70,50 74,101 10,119
l #311d2d 3 10,119 74,101 70,50
p #e59653 18,70,5,2 22,68,3,2 29,66,8,1
e #d79a74 96,66,27,15
h #4b243a 5 10,70 26,65 25,113 10,117
Set the canvas ground pigment.\nChosen value study: ${JSON.stringify(input.study)}`;
    return prompt + `Look at the attached image against the drawing checks below. Name the biggest specific issue you see and the intended correction in under 700 characters. Then carry it out in edits.
${style}
Replace 1–3 existing layers by zero-based index with complete mark strings. Give priority to a missing or unreadable object, then shape and depth, then pixel details. Preserve the view and unaffected layers. Your changed marks must reach the visible raster. Here is the drawing that produced the image:\n${JSON.stringify(input.plan)}`;
  }

  function label(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error('Invalid drawing label.');
    return value.trim();
  }

  function commands(source, study = false) {
    if (typeof source !== 'string' || source.length > 6000) throw Error('Invalid drawing commands.');
    const lines = source.trim().split(/\r?\n/);
    if (lines.length > 48) throw Error('A drawing layer has too many commands.');
    return lines.map((line, index) => {
      const [type, pigment, ...args] = line.trim().split(/\s+/);
      function invalid(reason) { throw Error(`Invalid drawing command ${index + 1}: ${reason}.`); }
      if (!['f', 'l', 'p', 'e', 'h'].includes(type) || study && !['f', 'e'].includes(type)) invalid('unknown mark type');
      if (!color.test(pigment)) invalid('expected a six-digit hex pigment');
      const weight = type === 'l' || type === 'h' ? Number(args.shift()) : 0;
      if (type === 'l' && (!Number.isInteger(weight) || weight < 1 || weight > 8)) invalid('stroke width must be 1–8');
      if (type === 'h' && (!Number.isInteger(weight) || weight < 3 || weight > 10)) invalid('hatch spacing must be 3–10');
      const boxes = type === 'p' || type === 'e';
      const fields = boxes ? 4 : 2, minimum = type === 'f' || type === 'h' ? 3 : type === 'l' ? 2 : 1;
      const coords = args.join(' ');
      const number = /-?\d+(?:\.\d+)?/g;
      if (!/^[\s,;()\[\]]*$/.test(coords.replace(number, ''))) invalid(`the ${type} mark contains characters other than pixel coordinates`);
      const values = coords.match(number) || [];
      if (type === 'p') {
        const patches = coords.replace(/\(\s*([^)]*)\)/g, (_, group) => group.replace(/\s+/g, '')).split(/\s+/);
        const groups = patches.map(patch => patch.match(number) || []);
        const normalized = [];
        for (const group of groups) {
          for (let i = 0; i + 1 < group.length; i += 4) {
            const [x, y, w = '1', h = '1'] = group.slice(i, i + 4);
            normalized.push(x, y, w, h);
          }
        }
        if (normalized.length && (values.length % 4 || groups.some(group => group.length >= 2 && group.length < 4)))
          values.splice(0, values.length, ...normalized);
      }
      if (values.length % fields || values.length < fields * minimum || values.length > fields * 64 || type === 'e' && values.length !== fields)
        invalid(`${type} needs groups of ${fields} coordinates, but got ${values.length} numbers`);
      const points = [];
      for (let i = 0; i < values.length; i += fields) {
        const [x, y, w, h] = values.slice(i, i + fields).map(value => Math.round(Number(value)));
        if (x < -80 || x > 399 || y < -60 || y > 259 ||
            boxes && (w < 1 || h < 1 || w > 400 || h > 260))
          invalid(`point or box ${x},${y}${boxes ? ',' + w + ',' + h : ''} is outside the drawing limits`);
        points.push(boxes ? [x, y, w, h] : [x, y]);
      }
      return { type, pigment, weight, points };
    });
  }

  function validateStudy(raw) {
    if (!views.includes(raw?.view) || !Array.isArray(raw.masses) || raw.masses.length < 3 || raw.masses.length > 12)
      throw Error('A thumbnail needs a viewpoint and 3–12 value masses.');
    const masses = raw.masses.map(mass => {
      const drawn = commands(mass, true);
      if (drawn.length !== 1 || !['#17141e', '#50485d', '#a39aab', '#f2eadd'].includes(drawn[0].pigment.toLowerCase()))
        throw Error('Use the four sketch pigments for thumbnail masses.');
      return mass;
    });
    return { title: label(raw.title, 80), view: raw.view, intent: label(raw.intent, 300), masses };
  }

  function validateStudies(raw) {
    if (!Array.isArray(raw?.studies) || raw.studies.length !== 3 || !Number.isInteger(raw.selected) ||
        raw.selected < 0 || raw.selected >= raw.studies.length) throw Error('Return three thumbnails and choose one.');
    const studies = raw.studies.map(validateStudy);
    if (new Set(studies.map(study => study.view)).size !== studies.length ||
        new Set(studies.map(study => study.masses.map(mass => mass.trim().split(/\s+/).slice(2).join(' ')).sort().join('\n'))).size !== studies.length)
      throw Error('Draw three different viewpoints with different value masses.');
    return { studies, selected: raw.selected, reason: label(raw.reason, 420) };
  }

  function validateLayer(raw) {
    const name = label(raw?.name, 80);
    try { commands(raw.marks); }
    catch (error) { throw Error(`${name}: ${error.message}`); }
    return { name, marks: raw.marks.trim() };
  }

  function validate(raw) {
    if (typeof raw?.ground !== 'string' || !color.test(raw.ground) || !Array.isArray(raw.layers) || raw.layers.length < 3 || raw.layers.length > 18)
      throw Error('A pixel drawing needs a ground pigment and 3–18 named layers.');
    return { format: version, ground: raw.ground, layers: raw.layers.map(validateLayer) };
  }

  function revise(raw, review) {
    const plan = validate(raw);
    const critique = label(review?.critique, 700);
    if (!Array.isArray(review.edits) || review.edits.length < 1 || review.edits.length > 3)
      throw Error('Return complete replacement marks for one to three layers.');
    const touched = new Set(), changed = [];
    for (const { index, marks } of review.edits) {
      if (!Number.isInteger(index) || !plan.layers[index] || touched.has(index)) throw Error('The review named an invalid layer.');
      touched.add(index);
      const replacement = validateLayer({ name: plan.layers[index].name, marks });
      if (replacement.marks === plan.layers[index].marks) continue;
      plan.layers[index] = replacement;
      changed.push(index);
    }
    if (!changed.length) throw Error('The review repeated the existing marks. Apply the visible correction.');
    return { critique, changed, plan };
  }

  function draw(ctx, list, scale) {
    const unit = n => Math.round(n / scale);
    for (const { type, pigment, weight, points } of list) {
      ctx.fillStyle = pigment;
      if (type === 'p' || type === 'e') {
        for (const [x, y, w, h] of points) {
          const left = unit(x), top = unit(y), wide = Math.max(1, unit(x+w)-left), tall = Math.max(1, unit(y+h)-top);
          if (type === 'p') { ctx.fillRect(left, top, wide, tall); continue; }
          for (let row = 0; row < tall; row++) {
            const radius = wide / 2 * Math.sqrt(1 - ((2*row + 1 - tall) / tall) ** 2);
            const start = Math.floor((wide + 1) / 2 - radius);
            ctx.fillRect(left + Math.min(start, Math.floor((wide-1)/2)), top + row, Math.max(1, wide - 2*start), 1);
          }
        }
      } else if (type === 'f' || type === 'h') {
        const path = points.map(([x, y]) => [unit(x), unit(y)]);
        const rows = path.map(point => point[1]);
        for (let y = Math.max(0, Math.min(...rows)); y < Math.min(height / scale, Math.max(...rows)); y++) {
          const edges = [];
          for (let i = 0; i < path.length; i++) {
            const [x1, y1] = path[i], [x2, y2] = path[(i+1) % path.length];
            if (y >= Math.min(y1,y2) && y < Math.max(y1,y2)) edges.push(x1 + (y+.5-y1)*(x2-x1)/(y2-y1));
          }
          edges.sort((a, b) => a-b);
          for (let i = 0; i < edges.length; i += 2) {
            const x = Math.round(edges[i]), end = Math.round(edges[i+1]);
            if (type === 'f') ctx.fillRect(x, y, end-x, 1);
            else for (let col = Math.max(0,x); col < Math.min(width,end); col++) {
              const stripe = Math.floor((col+y)/weight), stagger = ((stripe*37) % 11 + 11) % 11;
              if ((col+y) % weight === 0 && (y+stagger) % 12 < 4 + stagger % 5) ctx.fillRect(col, y, 1, 1);
            }
          }
        }
      } else {
        for (let i = 1; i < points.length; i++) {
          let [x, y] = points[i-1];
          const [lastX, lastY] = points[i], dx = Math.abs(lastX-x), dy = -Math.abs(lastY-y);
          const sx = Math.sign(lastX-x), sy = Math.sign(lastY-y), offset = Math.floor((weight-1)/2);
          let error = dx + dy;
          for (;;) {
            ctx.fillRect(x-offset, y-offset, weight, weight);
            if (x === lastX && y === lastY) break;
            const next = error * 2;
            if (next >= dy) { error += dy; x += sx; }
            if (next <= dx) { error += dx; y += sy; }
          }
        }
      }
    }
  }

  function paint(ctx, raw, omittedIndex) {
    const plan = validate(raw);
    ctx.fillStyle = plan.ground;
    ctx.fillRect(0, 0, width, height);
    plan.layers.forEach((layer, index) => {
      if (index !== omittedIndex) draw(ctx, commands(layer.marks), 1);
    });
  }

  function sketch(ctx, raw) {
    const study = validateStudy(raw);
    ctx.fillStyle = '#a39aab';
    ctx.fillRect(0, 0, width/4, height/4);
    for (const mass of study.masses) draw(ctx, commands(mass, true), 4);
  }

  return { width, height, version, views, direction, workOrder, validate, validateStudy, validateStudies, revise, paint, sketch };
});
