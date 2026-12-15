(function () {
  'use strict';
  const Art = window.RoomIllustration;
  // Scene plans (scene-1) are the default; the PORTRAIT_PENCIL switch restores pencil-1 mark drawings.
  const Drawing = window.HolodekFlags?.PORTRAIT_PENCIL ? window.PortraitDrawing : window.PortraitScene;
  const painters = [window.PortraitScene, window.PortraitDrawing].filter(Boolean);
  const pencilKeys = { shapes: 'Shapes', depth: 'Depth and light', ink: 'Ink', pixels: 'Pixels' };
  const RoomBrief = window.PortraitRoomBrief;
  const element = id => document.getElementById(id);
  const canvas = element('preview'), ctx = canvas.getContext('2d');
  const form = element('room-form'), recipe = element('recipe'), prompt = element('prompt');
  const model = element('model'), generate = element('generate'), genre = element('genre');
  const generatorLink = element('generator-link');
  const connected = location.protocol !== 'file:';
  let painting, modernPixels, available = false, busy = false;
  let models = [];
  let studies, selectedStudy, firstDrawing, revisedDrawing, drawingBrief;
  let session = globalThis.crypto?.randomUUID?.();

  const example = {
    name: 'Stormlight Gallery',
    description: 'A roofless gallery of weathered basalt faces amber storm light. Two rows of fluted columns recede toward a broken arch. Cracked paving leads between them, while uneven cloud banks gather above the far wall.',
    plan: {
      view: 'courtyard', projection: 'one_point', layout: 'auto', composition: 'symmetrical_nave', lighting: 'backlit_silhouette', detailLevel: 'rich',
      framing: { emphasis: 'landmark', distance: 'middle' }, horizon: 125, vanishing: 160, groundPattern: 'tiles',
      sky: '#eaf58c', ground: '#a05b24', shadow: '#140e23', stone: '#633d30', accent: '#ed831c', light: '#faff9b',
      layers: [
        { kind: 'cloud', x: -47, y: -31, w: 298, h: 89, color: '#a64815', shade: '#1d1021', detail: '#ffa526', depth: 'far', role: 'sky', brush: 'cluster', count: 6, pattern: 'plain' },
        { kind: 'cloud', x: 159, y: -28, w: 205, h: 82, color: '#a8541c', shade: '#231225', detail: '#ffab32', depth: 'far', role: 'sky', brush: 'cluster', count: 5, pattern: 'plain' },
        { kind: 'cloud', x: -67, y: -2, w: 159, h: 75, color: '#8f3c16', shade: '#180e23', detail: '#ffb23b', depth: 'far', role: 'sky', brush: 'cluster', count: 5, pattern: 'plain' },
        { kind: 'cloud', x: 244, y: 1, w: 131, h: 60, color: '#ac4716', shade: '#241127', detail: '#ff9d24', depth: 'far', role: 'sky', brush: 'cluster', count: 4, pattern: 'plain' },
        ...[[0, 21, 113, 100], [218, 27, 111, 94]].map(([x, y, w, h]) => ({ kind: 'wall', x, y, w, h,
          color: '#713b29', shade: '#251024', detail: '#d97829', depth: 'mid', role: 'backdrop', brush: 'hatch', count: 4, pattern: 'cracked' })),
        { kind: 'arch', x: 116, y: 51, w: 88, h: 78, color: '#a35b29', shade: '#281225', detail: '#ffe36c', depth: 'mid', role: 'hero', brush: 'cluster', count: 4, pattern: 'stone' },
        ...[[15, 31, 26, 150], [67, 52, 18, 101], [106, 74, 13, 61], [201, 74, 13, 61], [235, 52, 18, 101], [279, 31, 26, 150]].map(([x, y, w, h]) => ({ kind: 'pillar', x, y, w, h,
          color: '#b47034', shade: '#231225', detail: '#fff681', depth: w > 20 ? 'foreground' : 'mid', role: 'framing', brush: w > 20 ? 'hatch' : 'cluster', count: 3, pattern: 'stone' })),
        ...[[4, 165, 82, 34], [242, 169, 78, 30]].map(([x, y, w, h]) => ({ kind: 'rubble', x, y, w, h,
          color: '#9b4d22', shade: '#291326', detail: '#ffb744', depth: 'foreground', role: 'ground', brush: 'cluster', count: 5, pattern: 'cracked' })),
      ],
    },
  };

  function status(message, error = false) {
    const line = element('status');
    line.textContent = message;
    line.toggleAttribute('data-error', error);
  }

  function workshopEvent(phase, detail = {}) {
    const event = { phase, session, ...detail };
    if (connected && session) void fetch('/api/workshop-event', { method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) }).catch(() => {});
    else console.info('[PortraitWorkshop]', event);
  }

  function setBusy(value) {
    busy = value;
    form.setAttribute('aria-busy', String(value));
    for (const id of ['room-name', 'description', 'environment', 'genre', 'sample', 'build-room', 'build-prompt', 'example', 'render-recipe', 'import-recipe'])
      element(id).disabled = value;
    model.disabled = value || !connected || !available;
    generate.disabled = value || !available;
    element('sketch').disabled = value || !available;
    element('draw').disabled = value || !available || !studies;
    element('compare').disabled = value;
    element('review').disabled = value || !models.find(row => row.id === model.value)?.vision;
    for (const button of element('studies').children) button.disabled = value;
  }

  function clearPrompt() {
    prompt.value = '';
    element('copy-prompt').disabled = true;
  }

  function showPrompt(text, reveal = false) {
    prompt.value = text;
    element('copy-prompt').disabled = false;
    element('prompt-panel').open = true;
    if (reveal) element('prompt-panel').scrollIntoView({ block: 'nearest' });
  }

  function renderPalette() {
    if (!modernPixels) return;
    if (element('palette').value === 'modern') { ctx.putImageData(modernPixels, 0, 0); return; }
    if (painting?.plan?.format === window.PortraitScene?.version) {
      // Scene plans repaint with native C64 ramps instead of remapping the modern pixels.
      window.PortraitScene.paint(ctx, painting.plan, painting.name, { retro: true, sketch: painting.sketch, keep: painting.sketch });
      return;
    }
    const retro = ctx.createImageData(Art.width, Art.height);
    retro.data.set(window.RetroGraphics.palettePixels(modernPixels.data, Art.width, Art.height));
    ctx.putImageData(retro, 0, 0);
  }

  function showRecipe(record) {
    const painter = painters.find(row => record.plan?.format === row.version) || Art;
    const plan = painter.validate(record.plan);
    const name = typeof record.name === 'string' ? record.name.trim() || 'Untitled room' : 'Untitled room';
    const description = typeof record.description === 'string' ? record.description : '';
    const source = typeof record.source === 'string' && /^[a-f0-9]{64}$/.test(record.source) ? record.source : undefined;
    const paper = document.createElement('canvas');
    paper.width = Art.width; paper.height = Art.height;
    const brush = paper.getContext('2d');
    const sketch = plan;
    painter.paint(brush, plan, source || name, { sketch, keep: sketch });
    modernPixels = brush.getImageData(0, 0, Art.width, Art.height);
    painting = { version: 1, name, description, ...(source ? { source } : {}), plan, sketch };
    recipe.value = JSON.stringify(plan, null, 2);
    element('caption').textContent = name;
    canvas.setAttribute('aria-label', 'Room portrait of ' + name);
    renderPalette();
  }

  function loadExample() {
    fillBrief({ ...example, environment: 'outdoor', genre: 'fantasy' });
    clearPrompt();
    showRecipe(example);
    status('Example recipe loaded.');
  }

  function clearStudies() {
    studies = undefined;
    element('studies-panel').hidden = true;
    element('studies').replaceChildren();
    element('draw').disabled = true;
  }

  function clearComparison() {
    firstDrawing = revisedDrawing = drawingBrief = undefined;
    for (const id of ['compare', 'review', 'critique', 'assessment-panel']) element(id).hidden = true;
  }

  function selectStudy(index) {
    selectedStudy = index;
    const recommended = studies.studies[studies.selected].title;
    element('study-note').textContent = index === studies.selected
      ? `Recommended: ${recommended}. ${studies.reason}` : `Selected: ${studies.studies[index].title}. Recommended: ${recommended}.`;
    Array.from(element('studies').children).forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  }

  function showStudies(result) {
    studies = Drawing.validateStudies(result);
    element('studies').replaceChildren(...studies.studies.map((study, index) => {
      const button = document.createElement('button');
      const sketch = document.createElement('canvas');
      const name = document.createElement('strong');
      const intent = document.createElement('span');
      button.type = 'button';
      button.className = 'study';
      sketch.width = 80;
      sketch.height = 50;
      sketch.setAttribute('aria-hidden', 'true');
      Drawing.sketch(sketch.getContext('2d'), study);
      name.textContent = study.title;
      intent.textContent = study.intent;
      button.addEventListener('click', () => selectStudy(index));
      button.append(sketch, name, intent);
      return button;
    }));
    element('studies-panel').hidden = false;
    selectStudy(studies.selected);
  }

  async function request(url, body) {
    const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.error || 'The workshop request failed.'), { code: data.code });
    return data;
  }

  function readBrief() {
    return { name: element('room-name').value, description: element('description').value,
      environment: element('environment').value, genre: genre.value, model: model.value };
  }

  function fillBrief(brief) {
    clearStudies();
    element('room-name').value = brief.name;
    element('description').value = brief.description;
    element('environment').value = brief.environment;
    genre.value = brief.genre;
  }

  function openGenerator(event) {
    if (!form.reportValidity()) { event.preventDefault(); return; }
    try {
      const { model: _model, ...brief } = readBrief();
      RoomBrief.targetFrom(brief);
      const generator = new URL(generatorLink.href);
      generator.hash = new URLSearchParams({ brief: JSON.stringify({ ...brief, session }) }).toString();
      generatorLink.href = generator.href;
      status('Opening the local workshop with your room brief.');
    } catch (error) { event.preventDefault(); status(error.message, true); }
  }

  function restoreBrief() {
    if (!location.hash.startsWith('#brief=')) return;
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    try {
      const brief = JSON.parse(params.get('brief'));
      const target = RoomBrief.targetFrom(brief);
      if (typeof brief.session === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(brief.session)) session = brief.session;
      fillBrief({ name: target.name, description: target.description, genre: target.visualGenre || '',
        environment: target.indoor === null ? 'auto' : target.indoor ? 'indoor' : 'outdoor' });
      status('Room brief imported. Choose a planning model and click Generate portrait.');
    } catch { status('The imported room brief could not be read.', true); }
  }

  function buildPrompt(message = 'Planning prompt is ready.') {
    const brief = readBrief();
    try {
      showPrompt(Drawing.workOrder('thumbnails', RoomBrief.targetFrom(brief)), true);
      status(message);
    } catch (error) { status(error.message, true); }
  }

  function buildRoom() {
    try {
      fillBrief(RoomBrief.buildRoom(genre.value, element('room-name').value));
      element('sample').value = '';
      buildPrompt('Room brief and planning prompt are ready.');
    } catch (error) { status(error.message, true); genre.focus(); }
  }

  async function runStudio(action) {
    if (!available || busy || (action === 'review' ? !firstDrawing : !form.reportValidity())) return;
    const brief = { ...(action === 'review' ? drawingBrief : readBrief()), model: model.value, session };
    const selected = models.find(row => row.id === brief.model);
    if (!selected) { status('Choose an available planning model.', true); return; }
    const local = models.find(row => row.id === 'gpt-oss-20b' && row.local);
    let current = selected;
    async function stage(phase, data = {}) {
      try { return await request('/api/studio/' + phase, { ...brief, ...data, model: current.id }); }
      catch (error) {
        if (phase === 'review' || current.local || !local || error.code !== 'provider_unavailable') throw error;
        workshopEvent('retry_local', { message: `${current.id} → ${local.id}` });
        current = local;
        status(`${error.message} Continuing with ${local.name}…`);
        return request('/api/studio/' + phase, { ...brief, ...data, model: current.id });
      }
    }
    setBusy(true);
    try {
      if (action === 'sketch' || action === 'generate' && !studies) {
        status(`Sketching three viewpoints with ${current.name}…`);
        const result = await stage('thumbnails');
        showPrompt(result.prompt);
        showStudies(result);
        setBusy(true);
        if (action === 'sketch') {
          status('Thumbnails ready. Choose one to draw.');
          element('studies-panel').scrollIntoView({ block: 'nearest' });
          return;
        }
      }
      if (action !== 'review') {
        const study = studies.studies[selectedStudy];
        status(`Drawing ${study.title} with ${current.name}…`);
        const result = await stage('drawing', { study });
        showRecipe(result.portrait);
        clearComparison();
        firstDrawing = painting;
        drawingBrief = brief;
        element('review').hidden = false;
        showPrompt(result.prompt);
        workshopEvent('rendered', { message: current.id, metrics: { layers: firstDrawing.plan.layers.length } });
        if (!current.vision) {
          status(`Drawing rendered with ${current.name}. Select a vision-capable API model to review it.`);
          return;
        }
      }
      status(`Reviewing the first drawing with ${current.name}…`);
      const result = await stage('review', { plan: firstDrawing.plan, study: studies?.studies?.[selectedStudy] });
      revisedDrawing = result.portrait;
      const assessment = result.assessment;
      const preferRevision = assessment?.preferred === 'revision';
      showRecipe(preferRevision ? revisedDrawing : firstDrawing);
      element('critique').textContent = result.critique;
      element('critique').hidden = false;
      element('assessment-panel').hidden = !assessment;
      if (assessment) {
        element('assessment-panel').open = true;
        element('assessment').textContent = assessment.reason;
        const keys = firstDrawing.plan?.format === window.PortraitScene?.version ? window.PortraitScene.assessmentKeys : pencilKeys;
        element('style-notes').replaceChildren(...Object.entries(keys).filter(([key]) => assessment[key]).map(([key, title]) => {
          const item = document.createElement('li');
          item.textContent = title + ' · ' + assessment[key];
          return item;
        }));
      }
      element('compare').textContent = preferRevision ? 'Show first drawing' : 'Show revision';
      element('compare').hidden = false;
      if (assessment) {
        const verdict = preferRevision ? 'The review preferred the revision.' : 'The review preferred the first drawing.';
        status(assessment.meetsStyle ? verdict : verdict + ' The style target still needs work.');
      } else status('The revision is ready to compare. The style assessment did not complete.');
    } catch (error) {
      workshopEvent('render_failed', { message: error.message });
      status(error.message, true);
    }
    finally { setBusy(false); }
  }

  function renderJson(text) {
    const parsed = JSON.parse(text);
    const record = parsed?.plan ? parsed : { ...painting, plan: parsed };
    showRecipe(record);
    clearComparison();
    status('JSON recipe rendered.');
  }

  function download(blob, suffix) {
    if (!painting || !blob) { status('There is no portrait ready to download.', true); return; }
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url;
    link.download = (painting.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'room') + suffix;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  form.addEventListener('submit', event => { event.preventDefault(); buildPrompt(); });
  element('build-room').addEventListener('click', buildRoom);
  generate.addEventListener('click', () => void runStudio('generate'));
  element('sketch').addEventListener('click', () => void runStudio('sketch'));
  element('draw').addEventListener('click', () => void runStudio('draw'));
  element('review').addEventListener('click', () => void runStudio('review'));
  element('compare').addEventListener('click', () => {
    const showingFirst = element('compare').textContent === 'Show first drawing';
    showRecipe(showingFirst ? firstDrawing : revisedDrawing);
    element('compare').textContent = showingFirst ? 'Show revision' : 'Show first drawing';
    status(showingFirst ? 'Showing the first drawing.' : 'Showing the revision.');
  });
  generatorLink.addEventListener('click', openGenerator);
  for (const id of ['room-name', 'description', 'environment', 'genre']) element(id).addEventListener('input', () => {
    element('sample').value = '';
    clearPrompt();
    clearStudies();
  });
  model.addEventListener('change', () => setBusy(busy));
  element('example').addEventListener('click', () => {
    element('sample').value = '';
    clearComparison();
    loadExample();
  });
  element('palette').addEventListener('change', renderPalette);
  element('render-recipe').addEventListener('click', () => {
    try { renderJson(recipe.value); } catch (error) { status(error.message, true); }
  });
  element('import-recipe').addEventListener('change', async event => {
    const file = event.target.files[0];
    try {
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) throw Error('Choose a JSON recipe smaller than 2 MB.');
      renderJson(await file.text());
    } catch (error) { status(error.message, true); }
    finally { event.target.value = ''; }
  });
  element('copy-prompt').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(prompt.value); status('Planning prompt copied.'); }
    catch { prompt.focus(); prompt.select(); status('Planning prompt selected. Press Ctrl+C to copy.'); }
  });
  element('download-png').addEventListener('click', () => canvas.toBlob(blob => download(blob, '.png'), 'image/png'));
  element('download-recipe').addEventListener('click', () => download(new Blob([JSON.stringify(painting, null, 2)], { type: 'application/json' }), '.json'));

  genre.append(...RoomBrief.genres.map(id => new Option(RoomBrief.genreLabel(id), id)));
  element('sample').append(...window.PortraitSamples.map((sample, i) => new Option(sample.name, String(i))));
  element('sample').addEventListener('change', event => {
    if (event.target.value === '') return;
    fillBrief(window.PortraitSamples[Number(event.target.value)]);
    buildPrompt('Sample brief loaded.');
  });
  loadExample();
  setBusy(false);
  if (connected) {
    restoreBrief();
    element('model-status').textContent = 'Checking configured models…';
    request('/api/models').then(result => {
      models = result.options;
      if (result.options.length) {
        model.replaceChildren(...result.options.map(row => new Option(row.name + (row.local ? '' : ' · API'), row.id)));
        model.value = result.selected;
        available = true;
      }
      element('model-status').textContent = available ? 'API models use your configured provider account.' : result.hostedOnly ?
        'Save an OpenAI, xAI, or Groq API key in Holodek Utilities, then reopen this workshop.' :
        'Start Ollama or configure a provider key to generate a recipe.';
      setBusy(busy);
    }).catch(error => { element('model-status').textContent = error.message; });
  } else {
    element('model-field').hidden = true;
    generate.hidden = true;
    element('sketch').hidden = true;
    generatorLink.hidden = false;
    element('model-status').textContent = 'Open the portrait generator to carry this brief into the local workshop.';
  }
  workshopEvent('session_opened');
})();
