(function () {
  const seamPad = (typeof window !== 'undefined' && Number.isFinite(window.VOXEL_SEAM_PAD)) ? window.VOXEL_SEAM_PAD : 0.08;
  function* nearbyRenderableCells(dungeon, x, y, radius) {
    const indexed = window.DungeonPerformance?.query(dungeon, x, y, radius);
    if (indexed) { yield* indexed; return; }
    for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
      const wx = x + dx, wy = y + dy;
      yield [wx, wy, dungeon.cells?.[`${wx},${wy}`]];
    }
  }
  function formatShaderSource(source) {
    return String(source)
      .split('\n')
      .map((line, idx) => `${String(idx + 1).padStart(4, ' ')} | ${line}`)
      .join('\n');
  }

  function createShader(gl, type, source, progress, parallel) {
    const shader = gl.createShader(type);
    if (type === gl.FRAGMENT_SHADER && (source.includes('retroPaint(') || source.includes('retroTrace('))) {
      source = window.RetroDetails?.shader(source) || source.replace('void main() {', 'vec3 retroPalette(int i) { return vec3(1.0,0.7,0.2); }\nvec3 retroTrace(vec3 c, vec3 p, vec3 n) { return c; }\nvec2 retroLighting(vec3 p, vec3 n) { return vec2(1.0); }\nvec3 retroPaint(vec3 base, vec3 p, vec3 n) { return base; }\nvoid main() {');
    }
    gl.shaderSource(shader, source);
    const kind = type === gl.VERTEX_SHADER ? 'vertex' : 'fragment';
    progress?.(`${kind}-compile-start`);
    gl.compileShader(shader);
    progress?.(`${kind}-compile-submitted`);
    if (!parallel && !gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('WebGL shader compile error:', gl.getShaderInfoLog(shader));
      console.error('Shader source:\n' + formatShaderSource(source));
      gl.deleteShader(shader);
      return null;
    }
    if (!parallel) progress?.(`${kind}-compile-ready`);
    return shader;
  }

  function createProgram(gl, vsSource, fsSource, progress, parallel) {
    const vs = createShader(gl, gl.VERTEX_SHADER, vsSource, progress, parallel);
    const fs = createShader(gl, gl.FRAGMENT_SHADER, fsSource, progress, parallel);
    if (!vs || !fs) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    progress?.('link-start');
    gl.linkProgram(program);
    progress?.('link-submitted');
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    function finish() {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        progress?.('link-failed');
        console.warn('WebGL program link error:', gl.getProgramInfoLog(program)
          || gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || '(no driver log)');
        gl.deleteProgram(program);
        return null;
      }
      progress?.('link-ready');
      return program;
    }
    if (!parallel) return finish();
    return new Promise(resolve => {
      const deadline = performance.now() + 5000;
      function poll() {
        if (gl.isContextLost() || performance.now() >= deadline) {
          progress?.(gl.isContextLost() ? 'context-lost' : 'link-timeout');
          gl.deleteProgram(program);
          resolve(null);
        } else if (gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
          resolve(finish());
        } else {
          setTimeout(poll, 25);
        }
      }
      poll();
    });
  }

(function () {
  function normalizeLight(light) {
    const fallback = {
      dirX: -0.7,
      dirY: -0.7,
      elevation: 0.6,
      intensity: 0.6,
      color: '#FFFFFF'
    };
    if (!light) return fallback;
    let dirX = null;
    let dirY = null;
    if (typeof light.dir === 'string') {
      const d = light.dir.trim().toUpperCase();
      const map = {
        N:  [0, -1],
        NE: [0.7, -0.7],
        E:  [1, 0],
        SE: [0.7, 0.7],
        S:  [0, 1],
        SW: [-0.7, 0.7],
        W:  [-1, 0],
        NW: [-0.7, -0.7]
      };
      if (map[d]) {
        dirX = map[d][0];
        dirY = map[d][1];
      }
    } else if (Number.isFinite(light.dirX) && Number.isFinite(light.dirY)) {
      dirX = light.dirX;
      dirY = light.dirY;
    } else if (Number.isFinite(light.x) && Number.isFinite(light.y)) {
      dirX = light.x;
      dirY = light.y;
    } else if (Number.isFinite(light.angle)) {
      const a = light.angle * (Math.PI / 180);
      dirX = Math.cos(a);
      dirY = Math.sin(a);
    }
    if (!Number.isFinite(dirX) || !Number.isFinite(dirY)) {
      dirX = fallback.dirX;
      dirY = fallback.dirY;
    }
    const len = Math.hypot(dirX, dirY) || 1;
    dirX /= len;
    dirY /= len;
    const elevation = Number.isFinite(light.elevation) ? Math.max(0.05, Math.min(0.95, light.elevation)) : fallback.elevation;
    const intensity = Number.isFinite(light.intensity) ? Math.max(0, Math.min(1, light.intensity)) : fallback.intensity;
    const color = /^#[0-9a-fA-F]{6}$/.test(light.color || '') ? String(light.color).toUpperCase() : fallback.color;
    return { dirX, dirY, elevation, intensity, color };
  }

  const MAX_TORCH_LIGHTS = 64;
  const COMPAT_TORCH_LIGHTS = 8;
      const TORCH_LIGHT_RADIUS_FLOOR = 6.0;
      const TORCH_LIGHT_RADIUS_VOXEL_SCALE = 6.0;
  const TORCH_LIGHT_FALLOFF = 0.6;
  const TORCH_LIGHT_COLOR = { r: 255, g: 190, b: 130 };

  // Bump when character voxel assembly changes (invalidates mesh caches).
  if (typeof window !== 'undefined') {
    window.CHARACTER_VOXEL_MESH_REV = Math.max(Number(window.CHARACTER_VOXEL_MESH_REV) || 0, 5);
    window.CHARACTER_BILLBOARD_REV = Math.max(Number(window.CHARACTER_BILLBOARD_REV) || 0, 5);
  }

  function isTextureReady(img) {
    return !!(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
  }

  function getObstacleCollisionRadius(tileName, spec) {
    if (Number.isFinite(spec?.collisionRadius)) {
      return Math.max(0.05, Math.min(0.48, spec.collisionRadius));
    }
    const baseWidth = Number.isFinite(spec?.baseWidth)
      ? spec.baseWidth
      : (Number.isFinite(spec?.gridWidth) ? spec.gridWidth : 0.6);
    const nameLower = String(tileName || '').toLowerCase();
    const profile = String(spec?.profile || '').toLowerCase();
    if (
      nameLower === 'pillar' ||
      nameLower.includes('pillar') ||
      nameLower.includes('column') ||
      profile === 'cylinder'
    ) {
      return Math.max(0.08, Math.min(0.18, baseWidth * 0.18));
    }
    return Math.max(0.12, Math.min(0.48, (baseWidth * 0.5) - 0.02));
  }

  const TORCH_FLICKER_SPEED = 0.6;

  // Keep area illumination steady; animate only the shader's local ridge highlights.
  const retroPhaseLocations = new WeakMap();
  function setRetroPhase(gl, program, timeMs) {
    if (!window.RetroGraphics?.fullbright?.() || !program || typeof program !== 'object') return;
    if (!retroPhaseLocations.has(program)) retroPhaseLocations.set(program, gl.getUniformLocation(program, 'u_retroPhase'));
    const location = retroPhaseLocations.get(program);
    if (location != null) gl.uniform1f(location, Math.floor(timeMs / 240));
  }
  function torchFlicker(seed, timeMs) {
    if (window.RetroGraphics?.fullbright?.()) return 0.85;
    const t = timeMs * 0.001 * TORCH_FLICKER_SPEED;
    const speedMod = 0.65
      + 0.25 * Math.sin(t * (0.35 + seed * 0.12) + seed * 5.1)
      + 0.1 * Math.sin(t * (0.07 + seed * 0.03) + seed * 17.3);
    const tt = t * speedMod;
    const base = 0.72 + 0.08 * Math.sin(tt * (1.1 + seed * 0.4) + seed * 9.7);
    const pulse = Math.pow(Math.max(0, Math.sin(tt * (3.6 + seed * 1.4) + seed * 13.3)), 2) * 0.22;
    const crackle = Math.pow(Math.max(0, Math.sin(tt * (9.5 + seed * 3.1) + seed * 27.1)), 3) * 0.12;
    const jitter = Math.sin(tt * (17.0 + seed * 5.7) + seed * 41.0) * 0.04;
    return base + pulse + crackle + jitter;
  }

  function isVoxelPrewarmEnabled() {
    return window.WEBGPU_VOXEL_PREWARM !== false;
  }

  function getVoxelPrewarmBudgetMs() {
    const raw = Number(window.WEBGPU_VOXEL_PREWARM_BUDGET_MS);
    if (!Number.isFinite(raw)) return 4.0;
    return Math.max(1.0, Math.min(12.0, raw));
  }

  function getVoxelPrewarmBatchSize() {
    const raw = Number(window.WEBGPU_VOXEL_PREWARM_BATCH);
    if (!Number.isFinite(raw)) return 2;
    return Math.max(1, Math.min(16, Math.floor(raw)));
  }

  const VOXEL_MESH_PENDING = { __voxelMeshPending: true };

  function isGpuVoxelMeshingEnabled() {
    return window.WEBGPU_GPU_VOXEL_MESHING !== false;
  }

  function buildAtlas(textures) {
    const keys = Object.keys(textures || {}).filter((name) => {
      if (name === 'floor') return false;
      if (name.startsWith('custom_')) return false;
      if (name === 'torch') return false;
      if (name === 'pillar') return false;
      const img = textures[name];
      return img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
    });
    if (!keys.length) return null;
    // Surface indices occupy one cell byte; reserve low atlas slots even in prop-heavy cities.
    keys.sort((a,b)=>Number(/^city_(?:(road|sidewalk|interior|park)_surface$|wall_surface_)/.test(b))-Number(/^city_(?:(road|sidewalk|interior|park)_surface$|wall_surface_)/.test(a)));

    let maxW = 1;
    let maxH = 1;
    for (const name of keys) {
      const img = textures[name];
      maxW = Math.max(maxW, img.naturalWidth);
      maxH = Math.max(maxH, img.naturalHeight);
    }

    const cols = Math.ceil(Math.sqrt(keys.length));
    const rows = Math.ceil(keys.length / cols);
    const canvas = document.createElement('canvas');
    canvas.width = cols * maxW;
    canvas.height = rows * maxH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    const map = {};
    keys.forEach((name, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const img = textures[name];
      ctx.drawImage(img, col * maxW, row * maxH, maxW, maxH);
      map[name] = idx;
    });

    return { canvas, cols, rows, tileW: maxW, tileH: maxH, map };
  }

  const renderer = {
    gl: null,
    canvas: null,
    miniCanvas: null,
    miniCtx: null,
    program: null,
    startupState: 'idle',
    pendingViewport: null,
    worldTorchLimit: MAX_TORCH_LIGHTS,
    compatibilityMode: false,
    posBuffer: null,
    uniformLocations: {},
    cellTex: null,
    wallAtlasTex: null,
    floorTex: null,
    atlasInfo: null,
    atlasKey: '',
    dungeonKey: null,
    dungeonObject: null,
    dungeonGeometryStamp: null,
    sceneObjectRevision: 0,
    heightMin: 0,
    heightRange: 1,
    gridW: 0,
    gridH: 0,
    atlasReady: false,
    floorTexReady: false,
    spriteProgram: null,
    spriteBuffer: null,
    spriteAttribs: {},
    spriteUniforms: {},
    spriteTexCache: {},
    voxelProgram: null,
    voxelAttribs: {},
    voxelUniforms: {},
    voxelMeshes: {},
    characterVoxelFrames: {},
    characterVoxelMeshes: {},
    _actorShadowPatches: null,
    voxelPaletteKey: null,
    sceneResourceVersion: '',
    sceneCellData: null,
    sceneWallAtlasSource: null,
    sceneFloorSource: null,
    sceneWallFallback: null,
    sceneFloorFallback: null,
    haloTex: null,
    flameTex: null,
    customPadCache: {},
    _voxelPrewarmHandle: null,
    _voxelPrewarmQueue: [],
    _voxelPrewarmToken: 0,
    _voxelPrewarmKey: null,

    reportStartupStage(stage) {
      const dungeon = window.currentDungeon;
      const report = { reason: 'renderer-startup', stage,
        elapsedMs: Date.now() - (this.startupStartedAt || Date.now()),
        geoKey: dungeon?.geoKey, geometryStamp: dungeon?._geometryStamp,
        runId: dungeon?._meta?.runId, shaderBaseline: 'legacy-284bd86', voxelProjection: 'homogeneous-near-clip',
        samples: [], backend: 'webgl', roofCells: dungeon?.sceneRoof?.coveredCells || 0,
        structuralParts: dungeon?.sceneStructures?.length || 0 };
      this.startupEvents ||= [];
      this.startupEvents.push(report);
      if (this.startupEvents.length > 24) this.startupEvents.shift();
      console.info('[RendererStartup]', JSON.stringify(report));
      // CPU-only progress records can reach the server before a driver/compiler stalls.
      if (!/^-?\d+,-?\d+,-?\d+$/.test(report.geoKey || '') ||
          !/^https?:$/.test(window.location?.protocol || '')) return;
      try {
        const body = JSON.stringify(report);
        if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
          navigator.sendBeacon('/debug/dungeon-rendering', new Blob([body], { type: 'application/json' }));
        } else if (typeof fetch === 'function') {
          fetch('/debug/dungeon-rendering', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
        }
      } catch (_) { /* Diagnostics must never interrupt rendering. */ }
    },

    reportFramePerformance(report, now = performance.now()) {
      if (!report || now - (this._lastPerformanceReportAt ?? -Infinity) < 5000) return;
      if (window.DEBUG_DUNGEON_PERF !== true && report.cpuMs < 40 && report.voxelDrawCalls < 900) return;
      this._lastPerformanceReportAt = now;
      const diagnostic = { reason: 'renderer-performance', geoKey: report.geoKey,
        geometryStamp: report.geometryStamp, runId: window.currentDungeon?._meta?.runId,
        backend: 'webgl', samples: [], performance: report };
      console.info('[RendererPerformance]', JSON.stringify(diagnostic));
      if (!/^-?\d+,-?\d+,-?\d+$/.test(report.geoKey || '') || !/^https?:$/.test(window.location?.protocol || '')) return;
      // Submission counters only: no synchronous GPU queries or pixel readback.
      try {
        const body = JSON.stringify(diagnostic);
        if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
          navigator.sendBeacon('/debug/dungeon-rendering', new Blob([body], { type: 'application/json' }));
        } else if (typeof fetch === 'function') {
          fetch('/debug/dungeon-rendering', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
        }
      } catch (_) { /* Performance reporting cannot interrupt a frame. */ }
    },

    getCustomTypeFromName(name) {
      const match = /^custom_(.+)_\d+$/.exec(String(name || ''));
      return match ? match[1] : null;
    },

    getCustomTileMeta(tileName, dungeon) {
      if (!tileName || !dungeon || !Array.isArray(dungeon.customTiles)) return null;
      const type = this.getCustomTypeFromName(tileName);
      if (!type) return null;
      return dungeon.customTiles.find((t) => t && t.type === type) || null;
    },

    getSceneResourceSnapshot() {
      if (!this.sceneCellData) return null;
      return {
        version: this.sceneResourceVersion || '',
        gridW: this.gridW,
        gridH: this.gridH,
        heightMin: this.heightMin,
        heightRange: this.heightRange,
        atlasCols: this.atlasInfo?.cols || 1,
        atlasRows: this.atlasInfo?.rows || 1,
        cellData: this.sceneCellData,
        wallAtlasSource: this.sceneWallAtlasSource,
        floorSource: this.sceneFloorSource,
        wallFallback: this.sceneWallFallback,
        floorFallback: this.sceneFloorFallback
      };
    },

    getRenderingDiagnostics(dungeon = window.currentDungeon, { gpuReadback = true } = {}) {
      const gl = this.gl;
      if (!gl || !this.sceneCellData || !dungeon) return { error: 'No uploaded dungeon texture' };
      const flipY = gpuReadback && this.program ? gl.getUniform(this.program, this.uniformLocations.flipY) : null;
      const report = {
        geoKey: dungeon.geoKey,
        geometryStamp: dungeon._geometryStamp,
        rendererGeoKey: this.dungeonKey,
        rendererGeometryStamp: this.dungeonGeometryStamp,
        sameDungeonObject: this.dungeonObject === dungeon,
        resourceVersion: this.sceneResourceVersion,
        layout: dungeon.layout,
        grid: { width: this.gridW, height: this.gridH },
        flipY,
        voxelFlipY: gpuReadback && this.voxelProgram ? gl.getUniform(this.voxelProgram, this.voxelUniforms.flipY) : null,
        heightMin: this.heightMin,
        heightRange: this.heightRange,
        unpackFlipY: gpuReadback ? gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL) : this.cellUploadState?.unpackFlipY,
        gpuReadback,
        uploadState: this.cellUploadState,
        cpuToPackedMismatches: 0,
        gpuUploadByteMismatches: null,
        gpuMirroredByteMismatches: null,
        samples: []
      };
      // Read the actual GPU texture on demand, preserving the render framebuffer.
      let gpuCells = null;
      if (gpuReadback) {
        const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
        const framebuffer = gl.createFramebuffer();
        try {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.cellTex, 0);
          if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
            const errorsBeforeRead = [];
            for (let i = 0, error; i < 8 && (error = gl.getError()) !== gl.NO_ERROR; i++) errorsBeforeRead.push(error);
            report.errorsBeforeRead = errorsBeforeRead;
            const pixels = new Uint8Array(this.sceneCellData.length);
            gl.readPixels(0, 0, this.gridW, this.gridH, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            const error = gl.getError();
            if (error === gl.NO_ERROR) gpuCells = pixels;
            else report.readbackError = error;
          } else report.readbackError = 'Incomplete cell-texture framebuffer';
        } finally {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
          gl.deleteFramebuffer(framebuffer);
        }
      }
      if (gpuCells) {
        let same = 0, mirrored = 0;
        for (let y = 0; y < this.gridH; y++) {
          for (let x = 0; x < this.gridW * 4; x++) {
            const index = y * this.gridW * 4 + x;
            if (gpuCells[index] !== this.sceneCellData[index]) same++;
            if (gpuCells[index] !== this.sceneCellData[(this.gridH - 1 - y) * this.gridW * 4 + x]) mirrored++;
          }
        }
        report.gpuUploadByteMismatches = same;
        report.gpuMirroredByteMismatches = mirrored;
      }
      const playerX = Math.floor(window.playerPosX ?? window.playerDungeonX ?? 0);
      const playerY = Math.floor(window.playerPosY ?? window.playerDungeonY ?? 0);
      const sampleKeys = new Set();
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) sampleKeys.add(`${playerX + dx},${playerY + dy}`);
      const nearestTorches = Object.keys(dungeon.cells).filter(key => dungeon.cells[key]?.tile === 'torch')
        .sort((a, b) => {
          const distance = key => { const [x, y] = key.split(',').map(Number); return (x - playerX) ** 2 + (y - playerY) ** 2; };
          return distance(a) - distance(b);
        }).slice(0, 16);
      for (const key of nearestTorches) sampleKeys.add(key);
      const decode = (bytes, index) => bytes ? {
        solid: bytes[index + 3] === 255,
        floor: this.heightMin + bytes[index + 1] / 255 * this.heightRange,
        ceil: this.heightMin + bytes[index + 2] / 255 * this.heightRange,
        rgba: Array.from(bytes.slice(index, index + 4))
      } : null;
      for (const [key, cell] of Object.entries(dungeon.cells)) {
        const [x, y] = key.split(',').map(Number);
        const index = (y * this.gridW + x) * 4;
        const floor = Number.isFinite(cell.floorHeight) ? cell.floorHeight : 0;
        const ceil = Number.isFinite(cell.ceilHeight) ? cell.ceilHeight : floor + 2;
        const solid = cell.tile === 'wall' || cell.tile === 'torch' || (cell.tile === 'door' && cell.door?.isOpen === false);
        const packed = x >= 0 && y >= 0 && x < this.gridW && y < this.gridH
          ? decode(this.sceneCellData, index) : null;
        const mismatch = !packed || packed.solid !== solid ||
          Math.abs(packed.floor - floor) > this.heightRange / 255 + 1e-6 ||
          Math.abs(packed.ceil - ceil) > this.heightRange / 255 + 1e-6;
        if (mismatch) report.cpuToPackedMismatches++;
        if (sampleKeys.has(key) || (mismatch && report.samples.length < 12)) {
          const sampledY = flipY === 1 ? this.gridH - 1 - y : y;
          report.samples.push({
            key, source: { tile: cell.tile, solid, floor, ceil, torchFacing: cell.torchFacing || null },
            packed, gpu: decode(gpuCells, (sampledY * this.gridW + x) * 4),
            shaderSampleKey: `${x},${sampledY}`
          });
        }
      }
      return report;
    },

    // Spec that drives the 3D world figure. Built-in presets (Mortacia, Suzerain) keep their original hand-made
    // 2D sprite on entry.sprite, but in the 3D world they use a fixed hand-authored detailed spec
    // (ProceduralCharacters.getPresetProceduralSpec). Everyone else: their own sprite spec.
    _getActorWorldSpec(character) {
      if (!character) return null;
      const api = window.ProceduralCharacters;
      if (api && typeof api.getPresetProceduralSpec === 'function') {
        const preset = api.getPresetProceduralSpec(character.name || character.Name);
        if (preset) return preset;
      }
      return character.sprite && character.sprite.spec ? character.sprite.spec : null;
    },

    _getCharacterVoxelCacheKey(character, facing, frameIndex, opts = {}) {
      const spec = this._getActorWorldSpec(character);
      const spriteKey = character && character.sprite && character.sprite.dataUrl ? character.sprite.dataUrl.length : 0;
      const seed = Number.isFinite(character && character._rerollSeed) ? character._rerollSeed : 0;
      const specKey = spec ? ((spec.kind === 'procedural' && spec.key) ? spec.key : JSON.stringify(spec)) : '';
      const meshRev = Number.isFinite(window.CHARACTER_VOXEL_MESH_REV) ? window.CHARACTER_VOXEL_MESH_REV : 0;
      return [
        character && character.name ? character.name : 'actor',
        facing || 'front',
        frameIndex | 0,
        opts.voxelSize || 48,
        opts.depth || 14,
        opts.view || '',
        spriteKey,
        seed,
        meshRev,
        specKey
      ].join('|');
    },

    _getCurrentRoomKey() {
      return (typeof window.currentCoordinates === 'string' && window.currentCoordinates)
        ? window.currentCoordinates
        : 'X: 0, Y: 0, Z: 0';
    },

    _getVisibleCharacterVoxelActors() {
      const list = (Array.isArray(window.combatCharacters) ? window.combatCharacters : []).filter(entry =>
        typeof window.isDungeonActorPresent === 'function' ? window.isDungeonActorPresent(entry) :
        window.DungeonInhabitants?.isPresent ? window.DungeonInhabitants.isPresent(entry, window.DungeonLife?.population()) :
        entry && (entry.hp ?? entry.HP ?? 1) > 0 && String(entry.state ?? entry.State ?? '').trim().toLowerCase() !== 'dead');
      if (typeof window.ensureKnownSpritesInCombatList === 'function' && list.length) {
        try {
          window.ensureKnownSpritesInCombatList(list);
        } catch (e) {}
      }
      list.push(...(window.CityCrowdUi?.actors(window.currentDungeon,{x:window.playerPosX,y:window.playerPosY})||[]));
      const roomKey = this._getCurrentRoomKey();
      return list.filter((entry) => (
        entry
        && entry.type !== 'pc'
        && entry.discoveryState !== 'pending'
        && entry.sprite
        && this._getActorWorldSpec(entry)
        && this._getActorWorldSpec(entry).kind !== 'placeholder' // trait spec still pending: nothing in 3D
        && Number.isFinite(entry.mazeX)
        && Number.isFinite(entry.mazeY)
        && (!entry.mazeRoomKey || (window.DungeonInhabitants?.roomKey?.(entry.mazeRoomKey) || entry.mazeRoomKey) ===
          (window.DungeonInhabitants?.roomKey?.(roomKey) || roomKey))
      ));
    },

    _getCharacterMazeRenderPosition(actor, now = Date.now()) {
      if (!actor) return null;
      if (typeof window.getPartyEntryRenderMazePosition === 'function') {
        // Maze tweens store epoch timestamps; renderScene's performance clock is unrelated.
        const pos = window.getPartyEntryRenderMazePosition(actor, Date.now());
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) return pos;
      }
      if (Number.isFinite(actor.renderMazeX) && Number.isFinite(actor.renderMazeY)) {
        return { x: actor.renderMazeX, y: actor.renderMazeY };
      }
      if (Number.isFinite(actor.mazeX) && Number.isFinite(actor.mazeY)) {
        return { x: actor.mazeX, y: actor.mazeY };
      }
      return null;
    },

    hasDynamicCharacterVoxels() {
      return this._getVisibleCharacterVoxelActors().length > 0;
    },

    uploadDungeonCells(data, width, height, stage = 'dynamic') {
      const gl = this.gl;
      if (stage === 'room') {
        this.cellUploadState = {
          previousUnpackFlipY: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
          previousUnpackPremultiplyAlpha: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
          unpackFlipY: false,
          unpackPremultiplyAlpha: false
        };
      }
      // Sprite/image uploads share this state. Cell rows and encoded bytes must stay unchanged.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.bindTexture(gl.TEXTURE_2D, this.cellTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    },

    // Temporarily mark floor cells under visible actors as soft casters (same path as pillars)
    // so torch floor/wall shadows pick up character silhouettes. a≈0.16 < 0.5 so camera rays stay clear.
    _syncActorShadowCasters(actors) {
      const gl = this.gl;
      if (!gl || !this.cellTex || !this.sceneCellData || !this.gridW || !this.gridH) return;
      // Restore previous frame patches first
      if (Array.isArray(this._actorShadowPatches) && this._actorShadowPatches.length) {
        for (const p of this._actorShadowPatches) {
          this.sceneCellData[p.idx] = p.prev;
        }
        this._actorShadowPatches = null;
      }
      const list = Array.isArray(actors) ? actors : [];
      if (!list.length) {
        // Still re-upload if we restored patches
        this.uploadDungeonCells(this.sceneCellData, this.gridW, this.gridH);
        return;
      }
      const patches = [];
      const data = this.sceneCellData;
      const W = this.gridW;
      const H = this.gridH;
      const radiusByte = Math.max(1, Math.min(200, Math.round(0.16 * 255))); // ~slim pillar
      for (const actor of list) {
        const pos = this._getCharacterMazeRenderPosition(actor, Date.now()) || { x: actor.mazeX, y: actor.mazeY };
        if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue;
        const cx = Math.floor(pos.x + 0.5);
        const cy = Math.floor(pos.y + 0.5);
        if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
        const idx = (cy * W + cx) * 4;
        const aIdx = idx + 3;
        const prev = data[aIdx];
        if (prev >= 250) continue; // solid wall / door — leave alone
        if (prev >= radiusByte) continue; // already a stronger obstacle
        patches.push({ idx: aIdx, prev });
        data[aIdx] = radiusByte;
      }
      this._actorShadowPatches = patches;
      this.uploadDungeonCells(data, W, H);
    },

    _clearCharacterVoxelCaches() {
      this.characterVoxelFrames = {};
      const gl = this.gl;
      if (gl && this.characterVoxelMeshes) {
        for (const key of Object.keys(this.characterVoxelMeshes)) {
          const rec = this.characterVoxelMeshes[key];
          const passes = (rec && rec.passes) || (rec ? [rec] : []);
          for (const pass of passes) {
            try { if (pass.vbo) gl.deleteBuffer(pass.vbo); } catch (e) {}
            try { if (pass.ibo) gl.deleteBuffer(pass.ibo); } catch (e) {}
          }
        }
      }
      this.characterVoxelMeshes = {};
    },

    _getCharacterVoxelFrameSet(character, facing, opts = {}) {
      if (typeof window.createCharacterVoxelFrames !== 'function' || !character) return null;
      const spec = this._getActorWorldSpec(character);
      const view = (opts.view || facing || 'front').toLowerCase() === 'back' ? 'back' : 'front';
      const frameSetKey = this._getCharacterVoxelCacheKey(character, view, -1, Object.assign({}, opts, { view }));
      if (!this.characterVoxelFrames[frameSetKey]) {
        // Extrude the approved procedural BILLBOARD sprites (Mortacia v12 / Suzerain / LLM traits).
        const grid = (spec && spec.grid) ? Math.min(64, spec.grid) : 48;
        const frames = window.createCharacterVoxelFrames(character, spec, {
          frameCount: Math.max(1, Math.min(8, Math.floor(opts.frameCount || 4))),
          voxelSize: opts.voxelSize || grid,
          depth: opts.depth || 14,
          view,
          solid: opts.solid !== false,
          taper: true,
          mirror: !!opts.mirror
        });
        this.characterVoxelFrames[frameSetKey] = Array.isArray(frames) ? frames : null;
      }
      return this.characterVoxelFrames[frameSetKey];
    },

    // Front/back view pick (same motion heuristic as the old billboard path).
    _getActorBillboardView(actor, wx, wy, camX, camY, now) {
      this._actorMotion = this._actorMotion || {};
      const key = actor && actor.name ? actor.name : 'actor';
      const m = this._actorMotion[key] || { x: wx, y: wy, view: 'front', movedAt: 0 };
      const mvx = wx - m.x, mvy = wy - m.y;
      const moved = mvx * mvx + mvy * mvy;
      if (moved > 1e-5) {
        const toCamX = camX - wx, toCamY = camY - wy;
        m.view = (mvx * toCamX + mvy * toCamY) < 0 ? 'back' : 'front';
        m.movedAt = now;
      } else if (now - m.movedAt > 900) {
        m.view = 'front';
      }
      m.x = wx; m.y = wy;
      this._actorMotion[key] = m;
      const api = window.ProceduralCharacters;
      const spec = this._getActorWorldSpec(actor);
      if (api && api.supportsBackView && spec && !api.supportsBackView(spec)) return 'front';
      return m.view;
    },

    _createCharacterGpuMeshRecord(mesh, toneShadow, toneMid, toneHighlight, hints = {}) {
      const gl = this.gl;
      const vbo = gl.createBuffer();
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.vertices), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.indices), gl.STATIC_DRAW);
      return {
        vbo,
        ibo,
        count: mesh.indices.length,
        toneShadow,
        toneMid,
        toneHighlight,
        unlit: hints && Number.isFinite(hints.unlit) ? hints.unlit : 0,
        toonSteps: hints && Number.isFinite(hints.toonSteps) ? hints.toonSteps : 4,
        depthOnly: !!(hints && hints.depthOnly),
        depthTestOnly: !!(hints && hints.depthTestOnly),
        depthBias: hints && Number.isFinite(hints.depthBias) ? hints.depthBias : 0.0
      };
    },

    clearCitySkylineMeshes() {
      for(const record of this.citySkylineMeshes?.values()||[])for(const pass of record.passes){this.gl.deleteBuffer(pass.vbo);this.gl.deleteBuffer(pass.ibo);}
      this.citySkylineMeshes=new Map();
    },

    getCitySkylineMesh(batch) {
      this.citySkylineMeshes ||= new Map();
      const old=this.citySkylineMeshes.get(batch.id);if(old?.key===batch.key){this.citySkylineMeshes.delete(batch.id);this.citySkylineMeshes.set(batch.id,old);return old;}
      if(old)for(const pass of old.passes){this.gl.deleteBuffer(pass.vbo);this.gl.deleteBuffer(pass.ibo);}
      const passes=batch.meshes.map(mesh=>this._createCharacterGpuMeshRecord(mesh,[1,1,1],[1,1,1],[1,1,1],{unlit:1}));
      const record={key:batch.key,passes,torchLimit:0,lightingScope:'skyline',skylineGlow:batch.id.startsWith('glow:')};
      this.citySkylineMeshes.set(batch.id,record);
      return record;
    },

    pruneCitySkylineMeshes(active=new Set()) {
      // A wide view can need more than 96 batches. Never evict buffers still used by this frame.
      const limit=Math.max(96,active.size);
      for(const [id,record]of this.citySkylineMeshes||[]){
        if(this.citySkylineMeshes.size<=limit)break;
        if(active.has(id))continue;
        for(const pass of record.passes){this.gl.deleteBuffer(pass.vbo);this.gl.deleteBuffer(pass.ibo);}
        this.citySkylineMeshes.delete(id);
      }
    },

    getSurfaceArtMesh(art,textures,dungeon) {
      const img=textures[art.tile];
      if(!window.SurfaceArt||!isTextureReady(img))return null;
      this.surfaceArtMeshes ||= new Map();
      let palette=null;
      if((art.carvingStyle||art.moldingStyle)&&!art.puzzleClue&&window.StoneCarvings){
        const backing=textures[art.surface==='floor'?'floor':'wall'];
        this.stoneworkSamples ||= new WeakMap();let sample=backing&&this.stoneworkSamples.get(backing);
        if(backing&&isTextureReady(backing)&&!sample){
          const canvas=document.createElement('canvas');canvas.width=canvas.height=24;
          const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(backing,0,0,24,24);
          sample=ctx.getImageData(0,0,24,24);this.stoneworkSamples.set(backing,sample);
        }
        palette=window.StoneCarvings.palette((art.surface==='floor'?dungeon?.visualStyle?.floorPalette:null)||dungeon?.visualStyle?.palette,sample);
      }
      const native=window.SurfaceArt.rasterSize(art);
      const retro=!!window.RetroGraphics?.fullbright?.()&&art.kind==='fresco'&&!art.puzzleClue;
      const key=[art.tile,art.axis,art.surface,art.sign,art.carvingStyle||art.moldingStyle,art.carvingDepth,art.puzzleClue,art.segmentRole,art.aspectRatio,JSON.stringify(palette),retro].join('|');
      if(this.surfaceArtMeshes.has(key))return this.surfaceArtMeshes.get(key);
      const canvas=document.createElement('canvas');canvas.width=native.width;canvas.height=native.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=false;
      const repaintLetteredArt=art.text&&(art.kind==='mosaic'||art.kind==='fresco');
      if(palette||retro||repaintLetteredArt)window.SurfaceArt.paint(ctx,(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;},art,
        palette||(repaintLetteredArt?dungeon?.visualStyle?.palette||dungeon?.sceneSpec?.palette:null)||{},
        repaintLetteredArt?dungeon?.sceneSpec?.puzzleMechanism?.glyphs||[]:[],{retro});
      else ctx.drawImage(img,0,0,native.width,native.height);
      const pixels=ctx.getImageData(0,0,native.width,native.height);
      // Preserve source artwork pigments; the final Retro display applies its selected palette.
      const mesh=window.SurfaceArt.mesh(pixels,art.axis,art.surface,art.sign,art);
      const record=this._createCharacterGpuMeshRecord(mesh,[.2,.2,.2],[.8,.8,.8],[1,1,1],{toonSteps:5});
      // Painted pigments need local illumination, not the long-range fill used by large pillars.
      record.torchRadiusScale=art.surface==='object'?6:1.5;record.torchLimit=4;record.shadowStrength=.2;
      record.lightingScope='art';
      this.surfaceArtMeshes.set(key,record);return record;
    },
    getArtLampMesh(lamp,flame=false){
      if(!window.ArtPresentation)return null;
      this.surfaceArtMeshes ||= new Map();
      const key=`art-lamp:${lamp.mount||'wall'}:${lamp.axis}:${lamp.sign}:${flame}:${lamp.electric?1:0}`;
      if(this.surfaceArtMeshes.has(key))return this.surfaceArtMeshes.get(key);
      const mesh=window.ArtPresentation.mesh(flame,lamp.axis,lamp.sign,lamp.mount,lamp.electric);
      const record=this._createCharacterGpuMeshRecord(mesh,[.25,.25,.25],[1,1,1],[1,1,1],{unlit:flame?1:0,toonSteps:5});
      record.lightingScope='art';
      this.surfaceArtMeshes.set(key,record);return record;
    },

    getCharacterVoxelMesh(character, frameIndex = 0, facing = 'left', opts = {}) {
      const worldSpec = this._getActorWorldSpec(character);
      if (!character || !character.sprite || !worldSpec || !this.gl) return null;
      const cacheKey = this._getCharacterVoxelCacheKey(character, facing, frameIndex, opts);
      if (this.characterVoxelMeshes[cacheKey]) return this.characterVoxelMeshes[cacheKey];
      const frames = this._getCharacterVoxelFrameSet(character, facing, opts);
      if (!frames || frames.length < 1) return null;
      const frame = frames[Math.abs(frameIndex | 0) % frames.length];
      if (!frame || !frame.voxels || !frame.colors) return null;
      const size = frame.size || 24;
      // ROOT CAUSE FIX (beige cardboard): procedural specs store colors in traits.palette, not
      // spec.palette. Empty palette → beige/brown tone uniforms (skin/accent fallbacks) that
      // multiply away sprite albedos in the voxel shader (v_color * ramp). Use NEUTRAL tones so
      // sprite pixel colors stay intact; only modulate brightness.
      // Also: colorFn used `frame.colors[i] || 0.35` which turned legitimate 0.0 channels + empty
      // greedy-face centers into grey. Sample floored coords and nearest solid voxel instead.
      const toneShadow = [0.45, 0.45, 0.45];
      const toneMid = [1.0, 1.0, 1.0];
      const toneHighlight = [1.25, 1.25, 1.25];
      const colorFn = (x, y, z, normal) => {
        const clampi = (v) => Math.max(0, Math.min(size - 1, Math.floor(v)));
        let xi = clampi(x), yi = clampi(y), zi = clampi(z);
        let idx = xi + yi * size + zi * size * size;
        if (!frame.voxels[idx]) {
          let found = false;
          for (let r = 1; r <= 2 && !found; r++) {
            for (let dz = -r; dz <= r && !found; dz++) {
              for (let dy = -r; dy <= r && !found; dy++) {
                for (let dx = -r; dx <= r && !found; dx++) {
                  const xx = xi + dx, yy = yi + dy, zz = zi + dz;
                  if (xx < 0 || yy < 0 || zz < 0 || xx >= size || yy >= size || zz >= size) continue;
                  const j = xx + yy * size + zz * size * size;
                  if (frame.voxels[j]) { idx = j; found = true; }
                }
              }
            }
          }
          if (!found) return [0.55, 0.55, 0.55];
        }
        const base = idx * 3;
        let r = frame.colors[base];
        let g = frame.colors[base + 1];
        let b = frame.colors[base + 2];
        // Mild normal shading only — no palette hue injection
        if (normal && normal[2] > 0.5) {
          r = Math.min(1, r * 1.06); g = Math.min(1, g * 1.06); b = Math.min(1, b * 1.06);
        } else if (normal && normal[2] < -0.5) {
          r = Math.max(0, r * 0.92); g = Math.max(0, g * 0.92); b = Math.max(0, b * 0.92);
        } else if (normal && normal[0] !== 0) {
          const sideLift = normal[0] > 0 ? 1.03 : 0.97;
          r = Math.min(1, Math.max(0, r * sideLift));
          g = Math.min(1, Math.max(0, g * sideLift));
          b = Math.min(1, Math.max(0, b * sideLift));
        } else if (normal && normal[1] !== 0) {
          const lateralLift = normal[1] > 0 ? 1.04 : 0.96;
          r = Math.min(1, Math.max(0, r * lateralLift));
          g = Math.min(1, Math.max(0, g * lateralLift));
          b = Math.min(1, Math.max(0, b * lateralLift));
        }
        return [r, g, b];
      };
      const detailMesh = this.greedyMesh(frame.voxels, size, colorFn, { seamPad: 0.04 });
      const shellMesh = this.meshVoxelsSimple(frame.voxels, size, colorFn, { seamPad: 0.04 });
      const occlusionMesh = this.meshVoxelsSimple(frame.voxels, size, () => [0.18, 0.18, 0.18], { seamPad: 0.04 });
      const record = {
        passes: [
          this._createCharacterGpuMeshRecord(occlusionMesh, toneShadow, toneMid, toneHighlight, { unlit: 1, depthOnly: true, toonSteps: 3 }),
          this._createCharacterGpuMeshRecord(shellMesh, toneShadow, toneMid, toneHighlight, { toonSteps: 3, depthTestOnly: true }),
          this._createCharacterGpuMeshRecord(detailMesh, toneShadow, toneMid, toneHighlight, { toonSteps: 4, depthTestOnly: true, depthBias: -0.00012 })
        ],
        _characterKey: cacheKey
      };
      this.characterVoxelMeshes[cacheKey] = record;
      return record;
    },

    _requestGpuSimpleVoxelMesh(cacheKey, voxels, size, seamPadValue, color, cylindricalStrength = 0.0) {
      if (!isGpuVoxelMeshingEnabled()) return null;
      const webgpuRenderer = window.webgpuDungeonRenderer;
      if (!webgpuRenderer || webgpuRenderer === this) return null;
      if (typeof webgpuRenderer.requestSimpleVoxelMesh !== 'function') return null;
      if (webgpuRenderer.mode === 'upgrading') {
        return { status: 'pending' };
      }
      try {
        const result = webgpuRenderer.requestSimpleVoxelMesh({
          cacheKey,
          voxels,
          size,
          seamPad: seamPadValue,
          color,
          cylindricalStrength
        });
        if (result && result.status === 'unavailable' && webgpuRenderer.mode === 'upgrading') {
          return { status: 'pending' };
        }
        return result;
      } catch (_) {
        return null;
      }
    },

    _cancelVoxelPrewarmJob() {
      const handle = this._voxelPrewarmHandle;
      if (handle !== null) {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(handle);
        } else {
          clearTimeout(handle);
        }
      }
      this._voxelPrewarmHandle = null;
      this._voxelPrewarmQueue = [];
      this._voxelPrewarmToken++;
    },

    _adjacentSignature(dungeon) {
      return JSON.stringify([dungeon._geometryStamp||dungeon._meta?.geometryStamp,dungeon.visualStyle?.palette,
        window.ARCHITECTURAL_CARVINGS,window.STONEWORK_SURFACE_CLOSURE,window.VOXEL_MESH_REV,
        window.VOXEL_MATERIAL_TEXTURES,!!window.RetroGraphics?.fullbright?.()]);
    },
    releaseAdjacentRoom(id) {
      const record=this._adjacentRooms?.get(id);if(!record)return;
      for(const mesh of Object.values(record.meshes))for(const pass of mesh.passes||[mesh]){this.gl?.deleteBuffer(pass.vbo);this.gl?.deleteBuffer(pass.ibo);}
      this._adjacentRooms.delete(id);
    },
    async prewarmAdjacentRoom(dungeon,id,valid=()=>true) {
      if(!this.gl||!dungeon?.cells)return;
      this._adjacentRooms ||= new Map();const signature=this._adjacentSignature(dungeon);
      if(this._adjacentRooms.get(id)?.signature===signature)return;
      this.releaseAdjacentRoom(id);
      while(this._adjacentRooms.size>=2)this.releaseAdjacentRoom(this._adjacentRooms.keys().next().value);
      const record={signature,geoKey:dungeon.geoKey,stamp:dungeon._geometryStamp||dungeon._meta?.geometryStamp,meshes:{}};
      this._adjacentRooms.set(id,record);
      const names=[...new Set(Object.values(dungeon.cells).map(c=>c.tile).concat((dungeon.sceneStructures||[]).map(p=>p.tile)))]
        .filter(name=>name&&(name==='pillar'||name.startsWith('custom_')||dungeon.tiles?.[name]?.spriteSpec)).slice(0,6);
      const started=performance.now();
      for(const name of names){
        await new Promise(resolve=>{if(window.requestIdleCallback)window.requestIdleCallback(resolve,{timeout:500});else setTimeout(resolve,16);});
        if(!valid()||this._adjacentRooms.get(id)!==record||performance.now()-started>8000)break;
        const active=this.voxelMeshes;
        try{this.voxelMeshes=record.meshes;this.getVoxelMesh(name,dungeon,{allowCpuFallback:false});}
        finally{this.voxelMeshes=active;}
      }
      if(!valid()){this.releaseAdjacentRoom(id);return;}
      for(const item of (dungeon.sceneObjects||[]).slice(0,16))this._getItemBillboard(item);
    },
    _adoptAdjacentRoom(dungeon) {
      const signature=this._adjacentSignature(dungeon);
      for(const[id,record]of this._adjacentRooms||[]){
        if(record.geoKey===dungeon.geoKey&&record.stamp===(dungeon._geometryStamp||dungeon._meta?.geometryStamp)&&record.signature===signature){
          this.voxelMeshes=record.meshes;this._adjacentRooms.delete(id);return Object.keys(record.meshes).length;
        }
      }
      return 0;
    },
    _scheduleVoxelPrewarm(dungeon, cacheKey) {
      if (!isVoxelPrewarmEnabled() || !dungeon || !dungeon.cells) return;
      const names = new Set();
      for (const cell of Object.values(dungeon.cells)) {
        if (!cell) continue;
        const tile = cell.tile;
        if (typeof tile !== 'string' || !tile) continue;
        const hasSpec = !!dungeon.tiles?.[tile]?.spriteSpec;
        if (tile === 'pillar' || tile.startsWith('custom_') || hasSpec) {
          names.add(tile);
        }
      }
      if (!names.size) return;

      this._cancelVoxelPrewarmJob();
      this._voxelPrewarmQueue = Array.from(names);
      this._voxelPrewarmKey = cacheKey || null;
      const token = this._voxelPrewarmToken;

      const scheduleNext = () => {
        if (token !== this._voxelPrewarmToken) return;
        const run = (deadline) => {
          if (token !== this._voxelPrewarmToken) return;
          const batch = getVoxelPrewarmBatchSize();
          const budgetMs = getVoxelPrewarmBudgetMs();
          const start = performance.now();
          let built = 0;
          while (this._voxelPrewarmQueue.length > 0) {
            const tileName = this._voxelPrewarmQueue.shift();
            if (!this.voxelMeshes[tileName]) {
              const mesh = this.getVoxelMesh(tileName, dungeon, {
                allowCpuFallback: false
              });
              if (mesh === VOXEL_MESH_PENDING) {
                this._voxelPrewarmQueue.push(tileName);
              }
            }
            built++;
            const elapsed = performance.now() - start;
            const idleLeft = deadline && typeof deadline.timeRemaining === 'function'
              ? deadline.timeRemaining()
              : Infinity;
            if (built >= batch || elapsed >= budgetMs || idleLeft <= 0.25) break;
          }
          if (this._voxelPrewarmQueue.length > 0 && token === this._voxelPrewarmToken) {
            scheduleNext();
          } else if (token === this._voxelPrewarmToken) {
            this._voxelPrewarmHandle = null;
            this._voxelPrewarmQueue = [];
          }
        };

        if (typeof window.requestIdleCallback === 'function') {
          this._voxelPrewarmHandle = window.requestIdleCallback(run, { timeout: 32 });
        } else {
          this._voxelPrewarmHandle = setTimeout(() => run(null), 0);
        }
      };

      scheduleNext();
    },

    getMaterialPalette(material, basePalette) {
      if (!material) return basePalette || { primary: '#777777' };
      switch (material) {
        case 'stone':
          return basePalette || { primary: '#7a7a7a', secondary: '#4a4a4a', highlight: '#9c9c9c', shadow: '#2b2b2b' };
        case 'obsidian':
          return { primary: '#1a1a1a', secondary: '#050505', highlight: '#4a4a4a', shadow: '#000000' };
        case 'ash':
          return { primary: '#6a6350', secondary: '#322d22', highlight: '#938b6a', shadow: '#15130f' };
        case 'bone':
          return { primary: '#e1d6c4', secondary: '#b9aa92', highlight: '#fff5e3', shadow: '#8b7c62' };
        case 'rust':
          return { primary: '#c45a25', secondary: '#5a2312', highlight: '#ff7b3a', shadow: '#3a140b' };
        case 'crystal':
          return { primary: '#6363c7', secondary: '#242453', highlight: '#a4a4ff', shadow: '#151533' };
        case 'marble':
          return { primary: '#d8d2c8', secondary: '#a5a09a', highlight: '#f1ece4', shadow: '#7a756f' };
        case 'metal':
          return { primary: '#8a8f96', secondary: '#4e5257', highlight: '#c6cbd2', shadow: '#2c2f33' };
        case 'gold':
          return { primary: '#d6a83e', secondary: '#997027', highlight: '#ffe59a', shadow: '#654821' };
        case 'ice':
          return { primary: '#a5dae6', secondary: '#579aaa', highlight: '#effcff', shadow: '#36596b' };
        case 'wood':
          return { primary: '#8a5b36', secondary: '#5a3a22', highlight: '#b07a4a', shadow: '#3a2416' };
        default:
          return basePalette || { primary: '#777777' };
      }
    },

    buildVoxelGrid(tileName, dungeon, size = 16, opts = {}) {
      const spec = window.PhysicalPuzzles?.visualSpec(dungeon, tileName) || dungeon.tiles?.[tileName]?.spriteSpec;
      const shape = spec?.voxelShape;
      if (shape === 'secret_wall') return new Uint8Array(size ** 3).fill(1);
      const stoneCarving=window.ARCHITECTURAL_CARVINGS===false||opts.carveArchitecture===false?null:window.StoneCarvings?.resolveVoxelDescriptor(spec,tileName);
      const rawSculpture=spec?.sculpture||spec?.puzzleFace?.sculpture||(['statue','puzzle_statue'].includes(shape)?{}:undefined);
      const sculpture=window.SculptureForms?.visualSpec(rawSculpture,window.ARCHITECTURAL_CARVINGS!==false,tileName)||rawSculpture;
      const shaped = shape && window.ScenePropVoxels?.build(shape, size, spec.voxelSeed || 0, {...spec.puzzleFace,sculpture,shrine:spec.shrine,stoneCarving,cityFootprint:spec.cityFootprint,cityArchitecture:spec.cityArchitecture,cityArcade:spec.cityArcade});
      if (shaped) return shaped;
      const voxels = new Uint8Array(size * size * size);
      const setVoxel = (x, y, z) => {
        if (x < 0 || y < 0 || z < 0 || x >= size || y >= size || z >= size) return;
        voxels[x + y * size + z * size * size] = 1;
      };
      const getVoxel = (x, y, z) => {
        if (x < 0 || y < 0 || z < 0 || x >= size || y >= size || z >= size) return 0;
        return voxels[x + y * size + z * size * size];
      };

      const meta = dungeon.tiles?.[tileName]?.spriteSpec || {};
      const heightRatio = typeof meta.heightRatio === 'number' ? meta.heightRatio : 1.0;
      const gridWidth = typeof meta.gridWidth === 'number'
        ? meta.gridWidth
        : (typeof meta.baseWidth === 'number' ? meta.baseWidth : 0.6);
      const height = Math.min(size, Math.max(2, Math.floor(size * heightRatio)));
      const width = Math.min(size, Math.max(2, Math.floor(size * gridWidth)));
      const cx = (size - 1) / 2;
      const cy = (size - 1) / 2;
      const name = String(tileName || '');
      const typeHint = this.getCustomTypeFromName(name) || name;
      const type = tileName === 'pillar' ? 'pillar' : typeHint;
      const nameLower = name.toLowerCase();
      const typeLower = String(type || '').toLowerCase();
      const detail = meta.detail || {};
      const clamp = (value, min, max, fallback) => {
        const v = Number.isFinite(value) ? value : fallback;
        return Math.max(min, Math.min(max, v));
      };

      const fillBox = (x0, y0, z0, x1, y1, z1) => {
        for (let z = z0; z < z1; z++) {
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              setVoxel(x, y, z);
            }
          }
        }
      };

      const isColumnLike =
        tileName === 'pillar' ||
        nameLower.includes('pillar') ||
        nameLower.includes('column') ||
        typeLower.includes('pillar') ||
        typeLower.includes('column') ||
        meta.profile === 'cylinder';

      if (isColumnLike) {
        const radius = width / 2;
        const maxRadius = Math.max(1, (size - 2) / 2);
        const baseHeight = Math.max(1, Math.floor(height * clamp(detail.baseHeight, 0, 0.3, 0.18)));
        const capHeight = Math.max(1, Math.floor(height * clamp(detail.capHeight, 0, 0.3, 0.12)));
        const baseFlare = clamp(detail.baseFlare, 0, 0.3, 0.12);
        const capFlare = clamp(detail.capFlare, 0, 0.3, 0.1);
        const taper = clamp(detail.taper, 0, 0.3, 0.06);
        const globalCoreFill = Number.isFinite(window.PILLAR_CORE_FILL)
          ? window.PILLAR_CORE_FILL
          : 1.00;
        const coreFill = clamp(detail.coreFill, 0.4, 1.0, globalCoreFill);
        for (let z = 0; z < height; z++) {
          const t = height > 1 ? z / (height - 1) : 0;
          let radiusZ = radius * (1 - taper * t);
          if (z < baseHeight) radiusZ = radius * (1 + baseFlare);
          if (z >= height - capHeight) radiusZ = radius * (1 + capFlare);
          radiusZ = Math.max(1, Math.min(maxRadius, radiusZ));
          const fillRadius = Math.min(maxRadius, radiusZ + 0.35);
          const coreRadius = Math.max(1, Math.min(maxRadius, radiusZ * coreFill));
          for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
              const dx = x - cx;
              const dy = y - cy;
              if (dx * dx + dy * dy <= fillRadius * fillRadius) {
                setVoxel(x, y, z);
              }
            }
          }
          for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
              const dx = x - cx;
              const dy = y - cy;
              if (dx * dx + dy * dy <= coreRadius * coreRadius) {
                setVoxel(x, y, z);
              }
            }
          }
          // Close any remaining micro-gaps with a single dilation pass.
          for (let y = 1; y < size - 1; y++) {
            for (let x = 1; x < size - 1; x++) {
              if (getVoxel(x, y, z)) continue;
              const dx = x - cx;
              const dy = y - cy;
              if (dx * dx + dy * dy > fillRadius * fillRadius) continue;
              const neighbors =
                getVoxel(x - 1, y, z) +
                getVoxel(x + 1, y, z) +
                getVoxel(x, y - 1, z) +
                getVoxel(x, y + 1, z);
              if (neighbors >= 1) {
                setVoxel(x, y, z);
              }
            }
          }
          // Fill any interior gaps on this slice so pillars stay solid without a hard shape.
          for (let y = 0; y < size; y++) {
            let minX = -1;
            let maxX = -1;
            for (let x = 0; x < size; x++) {
              if (getVoxel(x, y, z)) {
                minX = x;
                break;
              }
            }
            for (let x = size - 1; x >= 0; x--) {
              if (getVoxel(x, y, z)) {
                maxX = x;
                break;
              }
            }
            if (minX >= 0 && maxX >= 0 && maxX > minX) {
              for (let x = minX; x <= maxX; x++) {
                setVoxel(x, y, z);
              }
            }
          }
          // Second pass: fill along columns to close corner gaps.
          for (let x = 0; x < size; x++) {
            let minY = -1;
            let maxY = -1;
            for (let y = 0; y < size; y++) {
              if (getVoxel(x, y, z)) {
                minY = y;
                break;
              }
            }
            for (let y = size - 1; y >= 0; y--) {
              if (getVoxel(x, y, z)) {
                maxY = y;
                break;
              }
            }
            if (minY >= 0 && maxY >= 0 && maxY > minY) {
              for (let y = minY; y <= maxY; y++) {
                setVoxel(x, y, z);
              }
            }
          }
          // Final pass: fill tiny interior slits without squaring the silhouette.
          for (let y = 1; y < size - 1; y++) {
            for (let x = 1; x < size - 1; x++) {
              if (getVoxel(x, y, z)) continue;
              const dx = x - cx;
              const dy = y - cy;
              if (dx * dx + dy * dy > radiusZ * radiusZ) continue;
              const neighbors =
                getVoxel(x - 1, y, z) +
                getVoxel(x + 1, y, z) +
                getVoxel(x, y - 1, z) +
                getVoxel(x, y + 1, z);
              if (neighbors >= 3) {
                setVoxel(x, y, z);
              }
            }
          }
          // Flood-fill any remaining enclosed voids inside the slice mask.
          const sliceVisited = new Uint8Array(size * size);
          const queueX = [];
          const queueY = [];
          const inside = (x, y) => {
            const dx = x - cx;
            const dy = y - cy;
            return (dx * dx + dy * dy) <= fillRadius * fillRadius;
          };
          const pushIfOutside = (x, y) => {
            const idx = y * size + x;
            if (sliceVisited[idx]) return;
            if (!inside(x, y)) return;
            if (getVoxel(x, y, z)) return;
            sliceVisited[idx] = 1;
            queueX.push(x);
            queueY.push(y);
          };
          for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
              if (!inside(x, y)) continue;
              if (getVoxel(x, y, z)) continue;
              const edge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
              const nearOutside =
                !inside(x - 1, y) ||
                !inside(x + 1, y) ||
                !inside(x, y - 1) ||
                !inside(x, y + 1);
              if (edge || nearOutside) {
                pushIfOutside(x, y);
              }
            }
          }
          while (queueX.length) {
            const x = queueX.pop();
            const y = queueY.pop();
            const nx = x - 1;
            const px = x + 1;
            const ny = y - 1;
            const py = y + 1;
            if (nx >= 0) pushIfOutside(nx, y);
            if (px < size) pushIfOutside(px, y);
            if (ny >= 0) pushIfOutside(x, ny);
            if (py < size) pushIfOutside(x, py);
          }
          for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
              if (!inside(x, y)) continue;
              if (getVoxel(x, y, z)) continue;
              const idx = y * size + x;
              if (!sliceVisited[idx]) {
                setVoxel(x, y, z);
              }
            }
          }
        }
      } else if (type.includes('arch')) {
        const colW = Math.max(2, Math.floor(width * 0.3));
        const colH = Math.max(2, Math.floor(height * 0.8));
        const xLeft = Math.floor(cx - width / 2);
        const xRight = Math.floor(cx + width / 2) - colW;
        const y0 = Math.floor(cy - colW / 2);
        const y1 = y0 + colW;
        fillBox(xLeft, y0, 0, xLeft + colW, y1, colH);
        fillBox(xRight, y0, 0, xRight + colW, y1, colH);
        const beamH = Math.max(1, Math.floor(height * 0.2));
        fillBox(xLeft, y0, colH - beamH, xRight + colW, y1, colH);
      } else if (type.includes('altar')) {
        const baseH = Math.max(2, Math.floor(height * 0.35));
        const topH = Math.max(1, Math.floor(height * 0.2));
        const baseX = Math.floor(cx - width / 2);
        const baseY = Math.floor(cy - width / 2);
        fillBox(baseX, baseY, 0, baseX + width, baseY + width, baseH);
        const topW = Math.max(2, Math.floor(width * 0.6));
        const topX = Math.floor(cx - topW / 2);
        const topY = Math.floor(cy - topW / 2);
        fillBox(topX, topY, baseH, topX + topW, topY + topW, baseH + topH);
      } else {
        const x0 = Math.floor(cx - width / 2);
        const y0 = Math.floor(cy - width / 2);
        fillBox(x0, y0, 0, x0 + width, y0 + width, height);
      }

      return window.StoneCarvings?.carveVoxels(voxels,size,stoneCarving,shape||'pillar')||voxels;
    },

    meshVoxelsSimple(voxels, size, colorFn, opts = {}) {
      const vertices = [];
      const indices = [];
      let index = 0;

      const seamPad = Number.isFinite(opts.seamPad) ? opts.seamPad : 0;

      const get = (x, y, z) => {
        if (x < 0 || y < 0 || z < 0 || x >= size || y >= size || z >= size) return 0;
        return voxels[x + y * size + z * size * size];
      };

      const pushQuad = (p0, p1, p2, p3, n, c) => {
        // optional pad in plane (helps cover tiny cracks)
        if (seamPad) {
          // expand in the two axes not aligned with the normal
          const ax = Math.abs(n[0]) > 0.5 ? 1 : 0;
          const ay = Math.abs(n[1]) > 0.5 ? 1 : 0;
          const az = Math.abs(n[2]) > 0.5 ? 1 : 0;

          const pad = (p) => {
            if (!ax) p[0] += (p[0] === Math.floor(p[0]) ? -seamPad : seamPad);
            if (!ay) p[1] += (p[1] === Math.floor(p[1]) ? -seamPad : seamPad);
            if (!az) p[2] += (p[2] === Math.floor(p[2]) ? -seamPad : seamPad);
            // clamp
            p[0] = Math.max(0, Math.min(size, p[0]));
            p[1] = Math.max(0, Math.min(size, p[1]));
            p[2] = Math.max(0, Math.min(size, p[2]));
            return p;
          };

          p0 = pad(p0); p1 = pad(p1); p2 = pad(p2); p3 = pad(p3);
        }

        const pushV = (p) => {
          vertices.push(
            p[0] / size, p[1] / size, p[2] / size,
            n[0], n[1], n[2],
            c[0], c[1], c[2]
          );
        };

        pushV(p0); pushV(p1); pushV(p2); pushV(p3);
        indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
        index += 4;
      };

      for (let z = 0; z < size; z++) {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (!get(x, y, z)) continue;

            // +X
            if (!get(x + 1, y, z)) {
              const n = [1, 0, 0];
              const c = colorFn(x + 1, y + 0.5, z + 0.5, n);
              pushQuad([x + 1, y, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1], [x + 1, y, z + 1], n, c);
            }
            // -X
            if (!get(x - 1, y, z)) {
              const n = [-1, 0, 0];
              const c = colorFn(x, y + 0.5, z + 0.5, n);
              pushQuad([x, y, z + 1], [x, y + 1, z + 1], [x, y + 1, z], [x, y, z], n, c);
            }

            // +Y
            if (!get(x, y + 1, z)) {
              const n = [0, 1, 0];
              const c = colorFn(x + 0.5, y + 1, z + 0.5, n);
              pushQuad([x, y + 1, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1], [x, y + 1, z + 1], n, c);
            }
            // -Y
            if (!get(x, y - 1, z)) {
              const n = [0, -1, 0];
              const c = colorFn(x + 0.5, y, z + 0.5, n);
              pushQuad([x, y, z + 1], [x + 1, y, z + 1], [x + 1, y, z], [x, y, z], n, c);
            }

            // +Z (top)
            if (!get(x, y, z + 1)) {
              const n = [0, 0, 1];
              const c = colorFn(x + 0.5, y + 0.5, z + 1, n);
              pushQuad([x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z + 1], n, c);
            }
            // -Z (bottom)
            if (!get(x, y, z - 1)) {
              const n = [0, 0, -1];
              const c = colorFn(x + 0.5, y + 0.5, z, n);
              pushQuad([x, y + 1, z], [x + 1, y + 1, z], [x + 1, y, z], [x, y, z], n, c);
            }
          }
        }
      }

      return { vertices, indices };
    },

    greedyMesh(voxels, size, colorFn, opts = {}) {
      const vertices = [];
      const indices = [];
      let index = 0;
      const surfaceClosure = opts.closedSurface === true ? 1 :
        Number.isFinite(opts.closedSurface) ? Math.max(0, Math.min(1, opts.closedSurface)) : 0;
      const dims = [size, size, size];
      const get = (x, y, z) => {
        if (x < 0 || y < 0 || z < 0 || x >= size || y >= size || z >= size) return 0;
        return voxels[x + y * size + z * size * size];
      };
      const defaultColor = Array.isArray(colorFn) ? colorFn : [1, 1, 1];
      for (let d = 0; d < 3; d++) {
        const u = (d + 1) % 3;
        const v = (d + 2) % 3;
        const q = [0, 0, 0];
        q[d] = 1;
        const mask = new Int8Array(dims[u] * dims[v]);
        const x = [0, 0, 0];
        for (x[d] = 0; x[d] <= dims[d]; x[d]++) {
          let n = 0;
          for (x[v] = 0; x[v] < dims[v]; x[v]++) {
            for (x[u] = 0; x[u] < dims[u]; x[u]++) {
              const a = (x[d] < dims[d]) ? get(x[0], x[1], x[2]) : 0;
              const b = (x[d] > 0) ? get(x[0] - q[0], x[1] - q[1], x[2] - q[2]) : 0;
              mask[n++] = a ? (b ? 0 : 1) : (b ? -1 : 0);
            }
          }
          n = 0;
          for (let j = 0; j < dims[v]; j++) {
            for (let i = 0; i < dims[u];) {
              const c = mask[n];
              if (!c) {
                i++;
                n++;
                continue;
              }
              let w = 1;
              while (i + w < dims[u] && mask[n + w] === c) w++;
              let h = 1;
              while (j + h < dims[v]) {
                let k = 0;
                while (k < w && mask[n + k + h * dims[u]] === c) k++;
                if (k < w) break;
                h++;
              }
              const x0 = [0, 0, 0];
              x0[u] = i;
              x0[v] = j;
              x0[d] = x[d];
              const du = [0, 0, 0];
              du[u] = w;
              const dv = [0, 0, 0];
              dv[v] = h;
              const normal = [0, 0, 0];
              normal[d] = c > 0 ? -1 : 1;
              // Blend only face placement: 0 is the old inset, 1 is the sealed boundary.
              if (c < 0) {
                x0[d] -= 1 - surfaceClosure;
              }
              if(surfaceClosure > 0){
                // Subpixel overlap seals rasterization T-junctions without filling carved recesses.
                const pad=Math.min(.02,Math.max(0,Number(opts.seamPad)||.008))*surfaceClosure;
                for(const axis of[u,v]){
                  const extent=axis===u?du:dv,low=Math.max(0,x0[axis]-pad),high=Math.min(size,x0[axis]+extent[axis]+pad);
                  x0[axis]=low;extent[axis]=high-low;
                }
              }
              const cx = x0[0] + (du[0] + dv[0]) * 0.5;
              const cy = x0[1] + (du[1] + dv[1]) * 0.5;
              const cz = x0[2] + (du[2] + dv[2]) * 0.5;
              const faceColor = (typeof colorFn === 'function')
                ? colorFn(cx, cy, cz, normal)
                : defaultColor;
              const pushVert = (vx, vy, vz) => {
                vertices.push(
                  vx / size, vy / size, vz / size,
                  normal[0], normal[1], normal[2],
                  faceColor[0], faceColor[1], faceColor[2]
                );
              };
              pushVert(x0[0], x0[1], x0[2]);
              pushVert(x0[0] + du[0], x0[1] + du[1], x0[2] + du[2]);
              pushVert(x0[0] + du[0] + dv[0], x0[1] + du[1] + dv[1], x0[2] + du[2] + dv[2]);
              pushVert(x0[0] + dv[0], x0[1] + dv[1], x0[2] + dv[2]);
              indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
              index += 4;
              for (let y = 0; y < h; y++) {
                for (let xw = 0; xw < w; xw++) {
                  mask[n + xw + y * dims[u]] = 0;
                }
              }
              i += w;
              n += w;
            }
          }
        }
      }
      return { vertices, indices };
    },


    applyCylindricalNormals(mesh, opts) {
      if (!mesh || !mesh.vertices || mesh.vertices.length < 9) return;
      const verts = mesh.vertices;
      const strength = opts && Number.isFinite(opts.strength) ? opts.strength : 0.88;
      for (let i = 0; i < verts.length; i += 9) {
        const px = verts[i + 0];
        const py = verts[i + 1];
        const pz = verts[i + 2];
        const nx = verts[i + 3];
        const ny = verts[i + 4];
        const nz = verts[i + 5];

        // Only adjust side faces (avoid wrecking top/bottom lighting)
        if (Math.abs(nz) > 0.5) continue;

        const dx = px - 0.5;
        const dy = py - 0.5;
        const r2 = dx * dx + dy * dy;
        if (r2 < 1e-5) continue;

        const invR = 1.0 / Math.sqrt(r2);
        const rx = dx * invR;
        const ry = dy * invR;

        // Blend original axis normal toward a radial (cylindrical) normal
        let mx = nx * (1.0 - strength) + rx * strength;
        let my = ny * (1.0 - strength) + ry * strength;
        let mz = nz * (1.0 - strength); // keep near 0 for sides

        const mlen = Math.sqrt(mx * mx + my * my + mz * mz);
        if (mlen > 1e-6) {
          mx /= mlen; my /= mlen; mz /= mlen;
          verts[i + 3] = mx;
          verts[i + 4] = my;
          verts[i + 5] = mz;
        }
      }
    },

    applyFaceColors(mesh, size, colorFn) {
      if (!mesh || !mesh.vertices || mesh.vertices.length < 36) return;
      if (typeof colorFn !== 'function') return;
      const verts = mesh.vertices;
      const stride = 9;
      const faceStride = stride * 4;
      for (let i = 0; i + faceStride <= verts.length; i += faceStride) {
        const cx = ((verts[i + 0] + verts[i + 9] + verts[i + 18] + verts[i + 27]) * 0.25) * size;
        const cy = ((verts[i + 1] + verts[i + 10] + verts[i + 19] + verts[i + 28]) * 0.25) * size;
        const cz = ((verts[i + 2] + verts[i + 11] + verts[i + 20] + verts[i + 29]) * 0.25) * size;
        const normal = [verts[i + 3], verts[i + 4], verts[i + 5]];
        const color = colorFn(cx, cy, cz, normal) || [1, 1, 1];
        const r = Number.isFinite(color[0]) ? color[0] : 1.0;
        const g = Number.isFinite(color[1]) ? color[1] : 1.0;
        const b = Number.isFinite(color[2]) ? color[2] : 1.0;
        for (let v = 0; v < 4; v++) {
          const base = i + v * stride;
          verts[base + 6] = r;
          verts[base + 7] = g;
          verts[base + 8] = b;
        }
      }
    },

    getVoxelMesh(tileName, dungeon, opts = {}) {
      if (!dungeon || !dungeon.tiles || !tileName) return null;
      const allowCpuFallback = opts.allowCpuFallback !== false;

      const hasSpec = !!dungeon.tiles[tileName]?.spriteSpec;
      if (!(hasSpec || tileName === 'pillar' || tileName.startsWith('custom_'))) return null;

      // IMPORTANT: voxel meshes are cached; rebuild when debug flags / revisions change.
      const debugSolid = (tileName === 'pillar' && !!window.DEBUG_SOLID_PILLAR);
      const meshRev = Number.isFinite(window.VOXEL_MESH_REV) ? window.VOXEL_MESH_REV : 0;
      const voxelTextures = window.VOXEL_MATERIAL_TEXTURES !== false;
      const spec = window.PhysicalPuzzles?.visualSpec(dungeon, tileName) || dungeon.tiles[tileName]?.spriteSpec || {};
      const engravedPlaque=spec.voxelShape==='puzzle_plaque'&&!!window.AncientScripts;
      const engraving=engravedPlaque?window.AncientScripts.describe(spec.puzzleFace?.engraving||{seed:tileName,
        text:(spec.puzzleFace?.clue||[]).map(p=>p.mark+' '+p.option).join(' ')}):null;
      const geometricCarving=window.ARCHITECTURAL_CARVINGS!==false&&window.StoneCarvings?.resolveVoxelDescriptor(spec,tileName);
      const stoneClosure=geometricCarving ? (Number.isFinite(window.STONEWORK_SURFACE_CLOSURE) ?
        Math.max(0,Math.min(5,window.STONEWORK_SURFACE_CLOSURE)) : 3) : null;
      // Above 100%, the structure stays sealed; only the bounded carving field gets extra relief.
      const stoneBaseClosure=stoneClosure==null?null:Math.min(1,stoneClosure),
        stoneRidgeExtension=stoneClosure==null?0:Math.max(0,stoneClosure-1);
      const rawSculpture=spec.sculpture||spec.puzzleFace?.sculpture||(['statue','puzzle_statue'].includes(spec.voxelShape)?{}:undefined);
      const sculpture=window.SculptureForms?.visualSpec(rawSculpture,window.ARCHITECTURAL_CARVINGS!==false,tileName)||rawSculpture;
      const carvedStatue=sculpture?.workmanship==='carved',ornamentedInscription=!!spec.inscription&&(!!spec.inscription.carvingStyle||spec.voxelShape==='obelisk'),
        voxelResolution=carvedStatue||geometricCarving?64:engravedPlaque?32:ornamentedInscription?24:16;
      const debugKey = `${meshRev}|appearance:10|city:${JSON.stringify([spec.cityFootprint,spec.cityArchitecture,spec.cityArcade,spec.palette])}|size:${voxelResolution}|stonework:${JSON.stringify(geometricCarving||null)}|closure:${stoneClosure}|sculpture:${JSON.stringify(sculpture||null)}|face:${JSON.stringify(spec.puzzleFace || null)}|script:${engraving?.key||'none'}|solid:${debugSolid ? 1 : 0}|textures:${voxelTextures ? 1 : 0}`;

      const cached = this.voxelMeshes[tileName];
      if (cached && cached._debugKey === debugKey) return cached;

      // If debug key changed, drop the old cached mesh so we actually rebuild it.
      if (cached) {
        for (const part of cached.passes || [cached]) { this.gl.deleteBuffer(part.vbo); this.gl.deleteBuffer(part.ibo); }
        delete this.voxelMeshes[tileName];
      }

      const detail = spec.detail || {};
      const tileMeta = this.getCustomTileMeta(tileName, dungeon);
      const material = (spec.voxelShape && spec.material) || tileMeta?.procedure?.material || spec.material || null;
      const palette = dungeon.visualStyle?.palette || {};
      const materialPalette = this.getMaterialPalette(material, palette);
      const matPalette = spec.cityFootprint ? {...materialPalette,...spec.palette} : window.ScenePropVoxels?.usesRoomPalette?.(spec.voxelShape) && window.VoxelMaterials?.tintPalette ?
        window.VoxelMaterials.tintPalette(materialPalette, palette, material, spec.palette) :
        { ...materialPalette, ...(spec.palette || {}) };

      const hexToRgb = (hex) => {
        const m = String(hex || '').match(/^#?([0-9a-fA-F]{6})$/);
        if (!m) return [0.45, 0.45, 0.45];
        const v = parseInt(m[1], 16);
        return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
      };
      const mix = (a, b, t) => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t
      ];
      const clampRange = (v, min, max, fallback) => {
        const n = Number.isFinite(v) ? v : fallback;
        return Math.max(min, Math.min(max, n));
      };
      const hash = (x, y, z) => {
        const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
        return n - Math.floor(n);
      };

      const primary = hexToRgb(matPalette.primary || '#777777');
      const secondary = hexToRgb(matPalette.secondary || '#555555');
      const highlight = hexToRgb(matPalette.highlight || '#aaaaaa');
      const shadow = hexToRgb(matPalette.shadow || '#222222');
      const shapePalette = { primary, secondary, highlight, shadow };
      const accentColor = detail.accentColor ? hexToRgb(detail.accentColor) : highlight;
      const accentStrength = clampRange(detail.accentStrength, 0, 1, detail.accentColor ? 0.3 : 0);
      const bandCount = Math.max(0, Math.round(clampRange(detail.bandCount, 0, 8, 0)));
      const wear = clampRange(detail.wear, 0, 1, 0.25);
      const chips = clampRange(detail.chips, 0, 1, 0.2);
      const cracks = clampRange(detail.cracks, 0, 1, 0.2);
      const noise = clampRange(detail.noise, 0, 1, 0.3);
      const skin = String(detail.skin || '').toLowerCase();
      const skinStrength = clampRange(detail.skinStrength, 0, 1, skin ? 0.35 : 0);

      const tileNameLower = String(tileName || '').toLowerCase();
      const metaTypeLower = tileMeta?.type ? String(tileMeta.type).toLowerCase() : '';
      const isColumn =
        tileName === 'pillar' ||
        tileNameLower.includes('pillar') ||
        tileNameLower.includes('column') ||
        metaTypeLower.includes('pillar') ||
        metaTypeLower.includes('column');

      // Columns look terrible with per-voxel speckle — tame it.
      let useNoise = noise;
      let useChips = chips;
      let useCracks = cracks;
      let useSkinStrength = skinStrength;

      if (isColumn) {
        useNoise = noise * 0.06;      // keep a *hint* of variation, not checkerboard
        useChips = 0.0;               // chips at voxel scale read like holes/tiles
        useCracks = 0.0;              // same deal
        useSkinStrength = 0.0;        // skins often create grid/patch patterns
      }

      const heightRatio = typeof spec.heightRatio === 'number' ? spec.heightRatio : 1.0;
      const height = Math.min(16, Math.max(2, Math.floor(16 * heightRatio)));
      const grooveCount = Math.max(0, Math.round(clampRange(detail.grooveCount, 0, 12, 6)));
      let grooveStrength = clampRange(detail.grooveDepth, 0, 1, 0.2) * 0.45;

      // Pillars/columns: grooves should read as carving, not voids.
      if (isColumn) {
        grooveStrength *= 0.18;
      }

      const baseFrac = clampRange(detail.baseHeight, 0, 0.3, 0.18);
      const capFrac = clampRange(detail.capHeight, 0, 0.3, 0.12);

      const colorFn = (x, y, z, normal) => {
        // Debug: prove the "slits" are lighting, not holes (shader will optionally bypass lighting too)
        if (debugSolid) return [1.0, 0.0, 1.0];
        if(spec.cityArchitecture&&window.CityArchitectureStyles)return window.CityArchitectureStyles.color(spec.cityArchitecture,
          x/voxelResolution,y/voxelResolution,z/voxelResolution,normal,spec.palette);
        if (spec.voxelShape && !spec.cityFootprint && window.ScenePropVoxels?.color) {
          const color=window.ScenePropVoxels.color(spec.voxelShape, x / voxelResolution, y / voxelResolution, z / voxelResolution, normal, primary, material,
            { textures: voxelTextures, palette: shapePalette, puzzleFace: spec.puzzleFace,sculpture:spec.sculpture,shrine:spec.shrine,inscription:spec.inscription,cityKit:spec.cityKit });
          if(!carvedStatue)return color;
          // Local cavity shading reveals eye sockets, fingers and robe folds without painting fake features.
          const p=[x,y,z].map((v,i)=>Math.floor(v-normal[i]*.5)),axis=normal.findIndex(v=>v!==0),u=(axis+1)%3,v=(axis+2)%3;
          let occluded=0;
          for(const[tangent,sign]of[[u,-1],[u,1],[v,-1],[v,1]]){
            const q=p.map((value,i)=>value+normal[i]);q[tangent]+=sign;
            if(q.every(value=>value>=0&&value<voxelResolution)&&voxels[q[0]+q[1]*voxelResolution+q[2]*voxelResolution**2])occluded++;
          }
          return color.map(value=>value*(1-.12*occluded));
        }

      const n = isColumn
        ? hash(0.0, 0.0, Math.floor(z / 2))     // vertical-only variation (no checkerboard)
        : hash(x * 1.7, y * 2.1, z * 3.3);

      let c = mix(primary, secondary, useNoise * n);

        if (bandCount > 0) {
          const band = Math.floor((z / Math.max(1, height)) * bandCount);
          if (band % 2 === 0) c = mix(c, accentColor, accentStrength);
        }

        if (grooveCount > 0) {
          const zFrac = z / Math.max(1, height);
          if (zFrac >= baseFrac && zFrac <= (1.0 - capFrac)) {
            const dx = x - 8;
            const dy = y - 8;
            const angle = Math.atan2(dy, dx);
            const groove = 0.5 + 0.5 * Math.sin(angle * grooveCount);
            c = mix(c, shadow, grooveStrength * groove);
          }
        }

        const carving = String(detail.carving || '').toLowerCase();
        if (carving) {
          let carveMask = 0.0;
          if (carving.includes('chevron')) {
            const t = Math.abs(((x + y) / 3) % 2 - 1);
            carveMask = t < 0.35 ? 1.0 : 0.0;
          } else if (carving.includes('spiral')) {
            const dx = x - 8;
            const dy = y - 8;
            const angle = Math.atan2(dy, dx);
            const radius = Math.sqrt(dx * dx + dy * dy);
            const t = Math.abs(Math.sin(angle * 2.0 + radius * 0.7));
            carveMask = t > 0.7 ? 1.0 : 0.0;
          } else if (carving.includes('rune') || carving.includes('glyph')) {
            carveMask = hash(x * 9.7, y * 6.1, z * 3.3) > 0.82 ? 1.0 : 0.0;
          } else if (carving.includes('vines')) {
            const t = Math.abs(Math.sin((x * 0.6) + (z * 0.35)));
            carveMask = t > 0.8 ? 1.0 : 0.0;
          }
          if (carveMask > 0.0) {
            c = mix(c, accentColor, Math.max(accentStrength, 0.35));
          }
        }

        if (skin && useSkinStrength > 0) {
          let skinMask = 0.0;
          if (skin.includes('mosaic') || skin.includes('tile')) {
            skinMask = ((Math.floor(x / 2) + Math.floor(y / 2) + Math.floor(z / 2)) % 2) ? 1.0 : 0.0;
          } else if (skin.includes('zigzag') || skin.includes('chevron')) {
            const t = Math.abs(((x * 0.5 + z * 0.35) % 2) - 1);
            skinMask = t < 0.35 ? 1.0 : 0.0;
          } else if (skin.includes('circuit')) {
            skinMask = (hash(x * 5.7, y * 2.3, z * 1.9) > 0.8) ? 1.0 : 0.0;
          } else if (skin.includes('marble')) {
            skinMask = Math.abs(Math.sin((x + y) * 0.6 + z * 0.4)) > 0.7 ? 1.0 : 0.0;
          } else if (skin.includes('plaid') || skin.includes('grid')) {
            skinMask = (x % 3 === 0 || y % 3 === 0) ? 1.0 : 0.0;
          } else if (skin.includes('band')) {
            skinMask = (Math.floor((z / Math.max(1, height)) * 6) % 2) ? 1.0 : 0.0;
          }
          if (skinMask > 0.0) c = mix(c, highlight, useSkinStrength);
        }

        if (cracks > 0 && hash(x * 7.1, y * 11.3, z * 13.7) < useCracks * 0.15) {
          c = mix(c, shadow, 0.7);
        }
        if (chips > 0 && hash(x * 9.2, y * 5.7, z * 4.1) < useChips * 0.1) {
          c = mix(c, highlight, 0.6);
        }

        // Mild material response by face orientation
        if (normal[2] > 0.5) {
          c = mix(c, highlight, wear * 0.4);
        } else if (normal[2] < -0.5) {
          c = mix(c, shadow, 0.25);
        } else if (normal[0] != 0.0 || normal[1] != 0.0) {
          c = mix(c, secondary, 0.08);
        }

        return c;
      };

      const voxels = this.buildVoxelGrid(tileName, dungeon, voxelResolution);

      if (window.DEBUG_VOXEL_SOLID) {
        this._voxelDebugged = this._voxelDebugged || {};
        if (!this._voxelDebugged[tileName]) {
          this._voxelDebugged[tileName] = true;
          try {
            let holeCount = 0;
            let minFill = 1;
            let maxFill = 0;
            let totalFill = 0;
            let slicesWithHoles = 0;
            for (let z = 0; z < 16; z++) {
              let filled = 0;
              let minX = -1;
              let maxX = -1;
              let minY = -1;
              let maxY = -1;
              for (let y = 0; y < 16; y++) {
                for (let x = 0; x < 16; x++) {
                  const v = voxels[x + y * 16 + z * 16 * 16];
                  if (!v) continue;
                  filled++;
                  if (minX === -1 || x < minX) minX = x;
                  if (maxX === -1 || x > maxX) maxX = x;
                  if (minY === -1 || y < minY) minY = y;
                  if (maxY === -1 || y > maxY) maxY = y;
                }
              }
              const fillRatio = filled / (16 * 16);
              minFill = Math.min(minFill, fillRatio);
              maxFill = Math.max(maxFill, fillRatio);
              totalFill += fillRatio;

              if (minX >= 0 && maxX >= 0 && minY >= 0 && maxY >= 0) {
                let maxR2 = 0;
                for (let y = minY; y <= maxY; y++) {
                  for (let x = minX; x <= maxX; x++) {
                    if (!voxels[x + y * 16 + z * 16 * 16]) continue;
                    const dx = x - 7.5;
                    const dy = y - 7.5;
                    const r2 = dx * dx + dy * dy;
                    if (r2 > maxR2) maxR2 = r2;
                  }
                }
                const insideR2 = maxR2 + 0.75;

                let sliceHoles = 0;
                for (let y = minY; y <= maxY; y++) {
                  for (let x = minX; x <= maxX; x++) {
                    const dx = x - 7.5;
                    const dy = y - 7.5;
                    if (dx * dx + dy * dy > insideR2) continue;
                    if (voxels[x + y * 16 + z * 16 * 16]) continue;
                    sliceHoles++;
                  }
                }

                if (sliceHoles > 0) {
                  slicesWithHoles++;
                  holeCount += sliceHoles;
                }
              }
            }

            console.log('[VoxelDebug]', {
              tileName,
              size: 16,
              minFill: Number(minFill.toFixed(3)),
              maxFill: Number(maxFill.toFixed(3)),
              avgFill: Number((totalFill / 16).toFixed(3)),
              slicesWithHoles,
              holeCount
            });
          } catch (err) {
            console.warn('[VoxelDebug] detailed stats failed', err);
          }
        }
        if (typeof window.debugVoxel === 'function') {
          window.debugVoxel(tileName, voxels, 16);
        }
      }

      const isColumnLike = isColumn&&!geometricCarving;

      const gl = this.gl;
      const createGpuMesh = (mesh, hints) => {
        const vbo = gl.createBuffer();
        const ibo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.vertices), gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.indices), gl.STATIC_DRAW);
        return {
          vbo,
          ibo,
          count: mesh.indices.length,
          // Vertex colors already contain the material. Tinting again muddies every prop.
          toneShadow: [0.3, 0.3, 0.32],
          toneMid: [1, 1, 1],
          toneHighlight: [1.12, 1.12, 1.12],
          unlit: hints && Number.isFinite(hints.unlit) ? hints.unlit : 0,
          toonSteps: hints && Number.isFinite(hints.toonSteps) ? hints.toonSteps : 3,
          depthOnly: !!(hints && hints.depthOnly),
          depthTestOnly: !!(hints && hints.depthTestOnly),
          depthBias: hints && Number.isFinite(hints.depthBias) ? hints.depthBias : 0.0
        };
      };

      let record;
      if (isColumnLike) {
        const columnNormalStrength = 0.92;
        const solidColor = mix(primary, secondary, 0.25);
        const solidColorFn = () => solidColor;
        let solidMesh = null;
        let solidFromGpu = false;
        const solidGpuCacheKey = [
          tileName,
          debugKey,
          'solid',
          solidColor.map((v) => Number.isFinite(v) ? v.toFixed(6) : '0.000000').join(','),
          `cyl:${columnNormalStrength.toFixed(3)}`
        ].join('|');
        const gpuSolid = this._requestGpuSimpleVoxelMesh(
          solidGpuCacheKey,
          voxels,
          16,
          0.08,
          solidColor,
          columnNormalStrength
        );
        if (gpuSolid && gpuSolid.status === 'ready' && gpuSolid.mesh) {
          solidMesh = {
            vertices: new Float32Array(gpuSolid.mesh.vertices),
            indices: new Uint16Array(gpuSolid.mesh.indices)
          };
          solidFromGpu = true;
        } else if (gpuSolid && gpuSolid.status === 'pending' && !allowCpuFallback) {
          return VOXEL_MESH_PENDING;
        }
        if (!solidMesh) {
          solidMesh = this.meshVoxelsSimple(voxels, 16, solidColorFn, { seamPad: 0.08 });
        }
        let detailMesh = null;
        let detailFromGpu = false;
        const detailGpuCacheKey = [
          tileName,
          debugKey,
          'detail',
          `seam:${Number(seamPad).toFixed(4)}`,
          `cyl:${columnNormalStrength.toFixed(3)}`
        ].join('|');
        const gpuDetail = this._requestGpuSimpleVoxelMesh(
          detailGpuCacheKey,
          voxels,
          16,
          seamPad,
          primary,
          columnNormalStrength
        );
        if (gpuDetail && gpuDetail.status === 'ready' && gpuDetail.mesh) {
          detailMesh = {
            vertices: new Float32Array(gpuDetail.mesh.vertices),
            indices: new Uint16Array(gpuDetail.mesh.indices)
          };
          detailFromGpu = true;
          this.applyFaceColors(detailMesh, 16, colorFn);
        } else if (gpuDetail && gpuDetail.status === 'pending' && !allowCpuFallback) {
          return VOXEL_MESH_PENDING;
        }
        if (!detailMesh) {
          detailMesh = this.greedyMesh(voxels, 16, colorFn, { seamPad });
        }

        // Critical fix: smooth normals on cylindrical shapes so voxel steps don't read as "see-through slits".
        if (!solidFromGpu) this.applyCylindricalNormals(solidMesh, { strength: columnNormalStrength });
        if (!detailFromGpu) this.applyCylindricalNormals(detailMesh, { strength: columnNormalStrength });

        record = {
          passes: [
            // Pass 1: depth-only seal for occlusion and solidity.
            createGpuMesh(solidMesh, { unlit: 1, toonSteps: 3, depthOnly: true }),
            // Pass 2: base color fill (no depth writes).
            createGpuMesh(solidMesh, { unlit: 0, toonSteps: 3, depthTestOnly: true }),
            // Pass 3: detail lighting on top (no depth writes).
            createGpuMesh(detailMesh, { unlit: debugSolid ? 1 : 0, toonSteps: 3, depthTestOnly: true, depthBias: -0.0006 })
          ],
          _debugKey: debugKey
        };
      } else {
        // Small engraved control faces need per-voxel colors; greedy quads erase their symbols.
        const mesh = spec.voxelShape?.startsWith('puzzle_')&&!carvedStatue&&!engravedPlaque||ornamentedInscription
          ? this.meshVoxelsSimple(voxels, voxelResolution, colorFn, { seamPad })
          : this.greedyMesh(voxels, voxelResolution, colorFn, { seamPad,closedSurface:stoneBaseClosure ?? !!sculpture?.sculptureStyle });
        let ridgeGeometry=null;
        if(stoneRidgeExtension>0&&window.StoneCarvings?.ridgeMesh){
          const original=this.buildVoxelGrid(tileName,dungeon,voxelResolution,{carveArchitecture:false});
          ridgeGeometry=window.StoneCarvings.ridgeMesh(original,voxels,voxelResolution,stoneRidgeExtension,colorFn,
            {shape:spec.voxelShape||'pillar',carving:geometricCarving});
          if((ridgeGeometry.parts||[ridgeGeometry]).some(part=>part.vertices.length/9>=65536))throw Error('Architectural ridge draw exceeds index budget.');
        }
        const gpu = createGpuMesh(mesh, {
          unlit: debugSolid ? 1 : 0,
          toonSteps: 3
        });
        const ridgeParts=ridgeGeometry?.indices.length?(ridgeGeometry.parts||[ridgeGeometry]):[];
        record = {
          ...gpu,
          _debugKey: debugKey,
          ...(ridgeParts.length?{passes:[gpu,...ridgeParts.map(part=>createGpuMesh(part,{unlit:gpu.unlit,toonSteps:gpu.toonSteps}))]}:{})
        };
      }

      if(carvedStatue){
        record.toneShadow=[.25,.25,.25];record.toneMid=[.8,.8,.8];record.toneHighlight=[1,1,1];
        record.torchRadiusScale=2;record.torchLimit=4;record.shadowStrength=.25;
      }
      if(engravedPlaque){
        const fieldPalette={...shapePalette,primary:primary.map(v=>Math.min(.85,v*.7+.22))};
        const hints={lightingScope:'art',torchRadiusScale:6,torchLimit:4,shadowStrength:.2,toneShadow:[.3,.3,.3],toneMid:[.85,.85,.85],toneHighlight:[1,1,1]};
        const panels=[-1,1].map(sign=>{
          const panel=window.AncientScripts.mesh(engraving,fieldPalette,spec.puzzleFace?.engravingPairs||spec.puzzleFace?.clue||[],
            spec.puzzleFace?.glyphs||[],spec.puzzleFace?.axis||'x',sign);
          return{...createGpuMesh(panel,{unlit:0,toonSteps:5}),...hints};
        });
        record={passes:[{...record,...hints},...panels],_debugKey:debugKey,lightingScope:'art',torchRadiusScale:6,torchLimit:4};
      }
      this.voxelMeshes[tileName] = record;
      return record;
    },

    getBottomPadRatio(img) {
      if (!img || !isTextureReady(img)) return 0;
      const key = img.src || `${img.naturalWidth}x${img.naturalHeight}`;
      if (this.customPadCache[key] !== undefined) return this.customPadCache[key];
      let ratio = 0;
      try {
        const temp = document.createElement('canvas');
        temp.width = img.naturalWidth;
        temp.height = img.naturalHeight;
        const tctx = temp.getContext('2d');
        tctx.drawImage(img, 0, 0);
        const data = tctx.getImageData(0, 0, temp.width, temp.height).data;
        const w = temp.width;
        const h = temp.height;
        if (h <= 0) return 0;
        let bottomOpaqueY = -1;
        for (let y = h - 1; y >= 0; y--) {
          let opaque = false;
          for (let x = 0; x < w; x++) {
            if (data[(y * w + x) * 4 + 3] > 10) {
              opaque = true;
              break;
            }
          }
          if (opaque) {
            bottomOpaqueY = y;
            break;
          }
        }
        const padRows = (bottomOpaqueY >= 0) ? h - bottomOpaqueY - 1 : h;
        ratio = padRows / h;
      } catch (e) {
        console.warn('Error computing pad ratio', e);
      }
      this.customPadCache[key] = ratio;
      return ratio;
    },

    init(container, onStartupComplete) {
      if (!container) return false;
      if (this.startupState === 'pending' || this.startupState === 'ready') return true;
      if (this.startupState === 'failed') return false;
      if (!onStartupComplete) {
        return this.completeStartup(this.initialize(container, false));
      }
      this.startupState = 'pending';
      // Give the browser a chance to paint the loading UI before a driver call.
      const start = async () => {
        let ready = false;
        try {
          ready = await this.initialize(container, true);
        } catch (error) {
          console.error('WebGL startup failed:', error);
        }
        this.completeStartup(ready);
        onStartupComplete();
      };
      window.requestAnimationFrame(() => setTimeout(start, 0));
      return true;
    },

    completeStartup(ready) {
      this.startupState = ready ? 'ready' : 'failed';
      if (!ready) {
        if (this.program) this.gl.deleteProgram(this.program);
        this.program = null;
        this.pendingViewport = null;
        this.reportStartupStage('initialization-failed');
      }
      return ready;
    },

    initialize(container, asynchronous) {
      this.startupStartedAt = Date.now();
      this.startupEvents = [];
      this.reportStartupStage('context-request');
      const displayW = 640;
      const displayH = 480;
      const pixelScale = 4;
      const lowResW = Math.max(1, Math.floor(displayW / pixelScale));
      const lowResH = Math.max(1, Math.floor(displayH / pixelScale));
      if (!this.canvas) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = lowResW;
        this.canvas.height = lowResH;
        this.canvas.style.width = `${displayW}px`;
        this.canvas.style.height = `${displayH}px`;
        this.canvas.style.imageRendering = 'pixelated';
        this.canvas.style.imageRendering = 'crisp-edges';
        this.pendingViewport = container;
      }

      const gl = this.canvas.getContext('webgl2', { alpha: false, depth: true });
      if (!gl) {
        console.warn('WebGL2 not available.');
        return false;
      }
      if(this.gl===gl)this.clearCitySkylineMeshes();else this.citySkylineMeshes=new Map();
      this.gl = gl;
      this.reportStartupStage('context-ready');
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);

      const vsSource = [
        '#version 300 es',
        'in vec2 a_pos;',
        'out vec2 v_uv;',
        'void main() {',
        '  v_uv = (a_pos + 1.0) * 0.5;',
        '  gl_Position = vec4(a_pos, 0.0, 1.0);',
        '}'
      ].join('\n');

      const fsSource = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_uv;
out vec4 outColor;

uniform vec2 u_resolution;
uniform vec2 u_camPos;
uniform vec2 u_camDir;
uniform vec2 u_plane;
uniform float u_focalLength;
uniform float u_eyeZ;
uniform float u_viewShift;
uniform float u_playerFloor;
uniform sampler2D u_cells;
uniform sampler2D u_wallAtlas;
uniform sampler2D u_floorTex;
uniform ivec2 u_gridSize;
uniform ivec2 u_playerTile;
uniform int u_skipBackCell;
uniform int u_flipY;
uniform float u_heightMin;
uniform float u_heightRange;
uniform float u_minFloor;
uniform float u_wallUScale;
uniform vec2 u_lightDir;
uniform float u_lightElev;
uniform float u_lightIntensity;
uniform float u_fullbright;
uniform float u_retroWasteland;
uniform int u_maxSteps;
uniform int u_atlasCols;
uniform int u_atlasRows;
uniform vec3 u_skyTop;
uniform vec3 u_skyBot;
uniform float u_depthFar;
uniform float u_depthFarDepth;
uniform float u_shadowStrength;
uniform int u_torchCount;
#define WORLD_TORCH_LIMIT ${MAX_TORCH_LIGHTS}
uniform vec3 u_torchPos[WORLD_TORCH_LIMIT];
uniform float u_torchRadius[WORLD_TORCH_LIMIT];
uniform float u_torchIntensity[WORLD_TORCH_LIMIT];
uniform vec3 u_torchColor[WORLD_TORCH_LIMIT];
uniform float u_torchRadiusScale;

const int MAX_STEPS = 400;
const int MAX_TORCH = WORLD_TORCH_LIMIT;
#define WORLD_TORCH_SHADOWS 1
const float TORCH_FALLOFF = 0.45;
const vec3 TORCH_COLOR = vec3(1.0, 190.0 / 255.0, 130.0 / 255.0);
vec3 torchChromatic;
// Per-surface torch tuning knobs (1.0 = default).
const float TORCH_WALL_BOOST = 1.3;
const float TORCH_SIDE_BOOST = 1.1;
const float TORCH_FLOOR_BOOST = 1.4;
const float TORCH_LIGHT_SCALE = 0.7;
const float TORCH_ONLY = 0.0;
const float TORCH_LIGHT_FADE_START = 1.35;
const float TORCH_LIGHT_FADE_END = 2.35;
const float TORCH_SHADOW_FADE_START = 1.45;
const float TORCH_SHADOW_FADE_END = 2.7;
const int SHADOW_TORCH_LIMIT = MAX_TORCH;
const int SHADOW_DDA_STEPS = 160;
const float OBSTACLE_SHADOW_RADIUS = 0.35;
const float OBSTACLE_SHADOW_SOFT = 0.14;
const float OBSTACLE_SHADOW_SPREAD = 0.12;
const float SHADOW_DIFFUSION = 0.022;
const float SHADOW_REFRACTION = 0.0;
const float SHADOW_REFRACTION_FREQ = 3.2;
const float SHADOW_DARKEN = 0.75;
const float SHADOW_RADIUS_SCALE = 1.6;
const float SHADOW_OCCLUSION_RADIUS_SCALE = 2.4;
const float SHADOW_DECAY_SCALE = 1.4;
const float SHADOW_VIEW_FADE_START = 0.28;
const float SHADOW_VIEW_FADE_END = 0.72;
const float STEP_SHADOW_EPS = 0.05;
const bool ENABLE_FLOOR_STEP_SHADOWS = true;
const float STEP_SHADOW_MIN_HEIGHT = 0.03;
const float TORCH_SHADOW_MIX = 0.7;

vec4 fetchCell(int x, int y) {
  int yy = u_flipY == 1 ? (u_gridSize.y - 1 - y) : y;
  if (x < 0 || yy < 0 || x >= u_gridSize.x || yy >= u_gridSize.y) {
    return vec4(0.0, 0.0, 0.0, 1.0);
  }
  return texelFetch(u_cells, ivec2(x, yy), 0);
}

bool inBounds(int x, int y) {
  return x >= 0 && y >= 0 && x < u_gridSize.x && y < u_gridSize.y;
}

bool isObstacleCell(vec4 cell) {
  return cell.a > 0.001 && cell.a < 0.999;
}

bool isCasterCell(vec4 cell) {
  return cell.a > 0.001;
}

float casterRadiusFromCell(vec4 cell) {
  return (cell.a >= 0.999) ? 0.5 : max(0.05, cell.a);
}

float floorHeightFromCell(vec4 cell) {
  return u_heightMin + cell.g * 255.0 * (u_heightRange / 255.0);
}

float ceilHeightFromCell(vec4 cell) {
  return u_heightMin + cell.b * 255.0 * (u_heightRange / 255.0);
}

vec2 casterHalfExtFromCell(vec4 cell) {
  if (cell.a >= 0.999) return vec2(0.5);
  float r = casterRadiusFromCell(cell);
  float halfExt = clamp(r * 0.6, 0.06, 0.4);
  return vec2(halfExt);
}

bool rayIntersectsBox2D(vec2 origin, vec2 dir, vec2 center, vec2 halfExt, float maxT) {
  vec2 bMin = center - halfExt;
  vec2 bMax = center + halfExt;
  if (abs(dir.x) < 1e-5 && (origin.x < bMin.x || origin.x > bMax.x)) return false;
  if (abs(dir.y) < 1e-5 && (origin.y < bMin.y || origin.y > bMax.y)) return false;
  float tx1 = (abs(dir.x) < 1e-5) ? -1e9 : ((bMin.x - origin.x) / dir.x);
  float tx2 = (abs(dir.x) < 1e-5) ?  1e9 : ((bMax.x - origin.x) / dir.x);
  float ty1 = (abs(dir.y) < 1e-5) ? -1e9 : ((bMin.y - origin.y) / dir.y);
  float ty2 = (abs(dir.y) < 1e-5) ?  1e9 : ((bMax.y - origin.y) / dir.y);
  float tEntry = max(min(tx1, tx2), min(ty1, ty2));
  float tExit = min(max(tx1, tx2), max(ty1, ty2));
  if (tExit <= max(0.0, tEntry)) return false;
  if (tEntry >= maxT) return false;
  return tExit > 0.0;
}

bool segmentIntersectsPrism(
  vec3 startPos,
  vec3 endPos,
  vec2 center,
  vec2 halfExt,
  float minZ,
  float maxZ,
  float maxT
) {
  vec3 dir = endPos - startPos;
  vec3 bMin = vec3(center - halfExt, minZ);
  vec3 bMax = vec3(center + halfExt, maxZ);
  float tMin = 0.0;
  float tMax = maxT;

  if (abs(dir.x) < 1e-6) {
    if (startPos.x < bMin.x || startPos.x > bMax.x) return false;
  } else {
    float tx1 = (bMin.x - startPos.x) / dir.x;
    float tx2 = (bMax.x - startPos.x) / dir.x;
    tMin = max(tMin, min(tx1, tx2));
    tMax = min(tMax, max(tx1, tx2));
    if (tMax <= tMin) return false;
  }

  if (abs(dir.y) < 1e-6) {
    if (startPos.y < bMin.y || startPos.y > bMax.y) return false;
  } else {
    float ty1 = (bMin.y - startPos.y) / dir.y;
    float ty2 = (bMax.y - startPos.y) / dir.y;
    tMin = max(tMin, min(ty1, ty2));
    tMax = min(tMax, max(ty1, ty2));
    if (tMax <= tMin) return false;
  }

  if (abs(dir.z) < 1e-6) {
    if (startPos.z < bMin.z || startPos.z > bMax.z) return false;
  } else {
    float tz1 = (bMin.z - startPos.z) / dir.z;
    float tz2 = (bMax.z - startPos.z) / dir.z;
    tMin = max(tMin, min(tz1, tz2));
    tMax = min(tMax, max(tz1, tz2));
    if (tMax <= tMin) return false;
  }

  return tMax > max(tMin, 0.0);
}

bool cellOccludesSegment(
  vec4 cell,
  int cellX,
  int cellY,
  vec2 enterNormal,
  vec3 startPos,
  vec3 endPos
) {
  if (!isCasterCell(cell)) return false;
  bool isWall = cell.a >= 0.999;
  vec2 center = vec2(float(cellX) + 0.5, float(cellY) + 0.5);
  vec2 halfExt = casterHalfExtFromCell(cell);
  if (isWall && (abs(enterNormal.x) > 0.5 || abs(enterNormal.y) > 0.5)) {
    // For walls, occlude using the actual entered face slab so corners anchor correctly.
    float t = 0.03;
    if (abs(enterNormal.x) > 0.5) {
      halfExt.x = min(halfExt.x, t);
      center.x += enterNormal.x * (0.5 - halfExt.x);
    }
    if (abs(enterNormal.y) > 0.5) {
      halfExt.y = min(halfExt.y, t);
      center.y += enterNormal.y * (0.5 - halfExt.y);
    }
  }
  float zMin = floorHeightFromCell(cell);
  if (isWall) {
    // Match wall rendering: walls are visually extended down to u_minFloor.
    zMin = min(zMin, u_minFloor);
  }
  float zMax = ceilHeightFromCell(cell);
  if (zMax <= zMin + 0.01) return false;
  return segmentIntersectsPrism(startPos, endPos, center, halfExt, zMin, zMax, 0.9995);
}

bool stepBoundaryOccludesSegment(
  vec4 cellA,
  vec4 cellB,
  int ax,
  int ay,
  int bx,
  int by,
  vec3 startPos,
  vec3 endPos
) {
  if (!ENABLE_FLOOR_STEP_SHADOWS) return false;
  if (cellA.a >= 0.5 || cellB.a >= 0.5) return false;
  float hA = floorHeightFromCell(cellA);
  float hB = floorHeightFromCell(cellB);
  float dh = hB - hA;
  if (abs(dh) <= max(STEP_SHADOW_EPS, STEP_SHADOW_MIN_HEIGHT)) return false;
  float zMin = min(hA, hB);
  float zMax = max(hA, hB);
  if (zMax <= zMin + 0.01) return false;

  vec2 center;
  vec2 halfExt;
  const float riserThickness = 0.03;
  if (ax != bx) {
    float edgeX = float(max(ax, bx));
    center = vec2(edgeX, float(ay) + 0.5);
    halfExt = vec2(riserThickness, 0.5);
  } else {
    float edgeY = float(max(ay, by));
    center = vec2(float(ax) + 0.5, edgeY);
    halfExt = vec2(0.5, riserThickness);
  }
  return segmentIntersectsPrism(startPos, endPos, center, halfExt, zMin, zMax, 0.9995);
}

float wrapSignedAngle(float a) {
  const float PI = 3.141592653589793;
  const float TAU = 6.283185307179586;
  return mod(a + PI, TAU) - PI;
}

float torchLightFalloff(float normDist) {
  float body = exp(-1.35 * normDist * normDist);
  float fade = 1.0 - smoothstep(TORCH_LIGHT_FADE_START, TORCH_LIGHT_FADE_END, normDist);
  return body * fade;
}

float torchShadowDrive(float normDist) {
  float body = exp(-1.05 * normDist * normDist);
  float fade = 1.0 - smoothstep(TORCH_SHADOW_FADE_START, TORCH_SHADOW_FADE_END, normDist);
  return body * fade;
}

void expandAngleSpan(vec2 ray, float baseAngle, inout float minDelta, inout float maxDelta) {
  if (dot(ray, ray) < 1e-8) return;
  float delta = wrapSignedAngle(atan(ray.y, ray.x) - baseAngle);
  minDelta = min(minDelta, delta);
  maxDelta = max(maxDelta, delta);
}

float edgeDiffusion(float proj, float distHit, vec2 hitXY) {
  float contact = smoothstep(0.04, 0.32, max(0.0, proj));
  float baseNear = 0.008;
  float baseFar = max(0.05, OBSTACLE_SHADOW_SOFT * 0.5);
  float diffused = mix(baseNear, baseFar, contact) + max(0.0, proj) * SHADOW_DIFFUSION;
  // Tiny atmospheric/thermal refraction jitter on the penumbra only.
  float ripple = 1.0 + SHADOW_REFRACTION * sin(hitXY.x * 11.73 + hitXY.y * 7.91 + distHit * SHADOW_REFRACTION_FREQ);
  return max(0.006, diffused * ripple);
}

float shadowHeightMask(float distHit, float distCaster, float torchZ, float hitZ, float casterTop) {
  if (distHit < 1e-4) return 0.0;
  float zAtCaster = torchZ + (hitZ - torchZ) * (distCaster / distHit);
  float soft = 0.03 + min(0.18, distCaster * 0.02);
  return 1.0 - smoothstep(casterTop - soft, casterTop + soft, zAtCaster);
}

float shadowStrengthFromBox(
  vec2 hitXY,
  vec2 casterCenter,
  vec2 casterHalfExt,
  vec2 torchPos,
  float intensity
) {
  vec2 toHit = hitXY - torchPos;
  float distHit = length(toHit);
  if (distHit < 0.05) return 0.0;
  vec2 dir = toHit / max(distHit, 1e-4);
  if (!rayIntersectsBox2D(torchPos, dir, casterCenter, casterHalfExt, distHit + 0.02)) return 0.0;

  vec2 toCaster = casterCenter - torchPos;
  float casterDist = length(toCaster);
  if (casterDist < 1e-4 || casterDist >= distHit - 0.01) return 0.0;

  float baseAngle = atan(toCaster.y, toCaster.x);
  float minDelta = 1e9;
  float maxDelta = -1e9;
  expandAngleSpan(casterCenter + vec2(-casterHalfExt.x, -casterHalfExt.y) - torchPos, baseAngle, minDelta, maxDelta);
  expandAngleSpan(casterCenter + vec2(-casterHalfExt.x,  casterHalfExt.y) - torchPos, baseAngle, minDelta, maxDelta);
  expandAngleSpan(casterCenter + vec2( casterHalfExt.x, -casterHalfExt.y) - torchPos, baseAngle, minDelta, maxDelta);
  expandAngleSpan(casterCenter + vec2( casterHalfExt.x,  casterHalfExt.y) - torchPos, baseAngle, minDelta, maxDelta);
  if (maxDelta <= minDelta) return 0.0;

  float hitDelta = wrapSignedAngle(atan(toHit.y, toHit.x) - baseAngle);
  float proj = distHit - casterDist;
  if (proj <= 0.0) return 0.0;

  float angularSoft = edgeDiffusion(proj, distHit, hitXY) / max(distHit, 1e-4);
  angularSoft = clamp(angularSoft * 0.4, 0.0005, 0.008);
  float insideMin = smoothstep(minDelta - angularSoft, minDelta + angularSoft, hitDelta);
  float insideMax = 1.0 - smoothstep(maxDelta - angularSoft, maxDelta + angularSoft, hitDelta);
  float core = insideMin * insideMax;
  float front = smoothstep(0.0, 0.12, proj);
  float decayLen = max(2.0, distHit * 0.9);
  float back = exp(-max(0.0, proj) / decayLen);
  float strength = core * front * back * intensity;
  return strength;
}

float accumulateShadowFromCell(
  float currentShadow,
  vec4 cell,
  int cellX,
  int cellY,
  vec2 enterNormal,
  vec3 startPos,
  vec3 endPos,
  vec2 hitXY,
  float hitZ,
  vec2 torchPos,
  float torchZ,
  float rad,
  float intensity,
  bool binaryOcclusion
) {
  if (!cellOccludesSegment(cell, cellX, cellY, enterNormal, startPos, endPos)) return currentShadow;
  if (cell.a >= 0.999 || binaryOcclusion) return 1.0;

  vec2 center = vec2(float(cellX) + 0.5, float(cellY) + 0.5);
  vec2 halfExt = casterHalfExtFromCell(cell);
  float distHit = length(hitXY - torchPos);
  float distCaster = length(center - torchPos);
  if (distHit < 0.05 || distCaster < 1e-4 || distCaster >= distHit - 0.01) return currentShadow;

  float shape = shadowStrengthFromBox(hitXY, center, halfExt, torchPos, intensity);
  if (shape <= 1e-4) return currentShadow;
  float height = shadowHeightMask(distHit, distCaster, torchZ, hitZ, ceilHeightFromCell(cell));
  float local = clamp(shape * height, 0.0, 1.0);
  return currentShadow + local * (1.0 - currentShadow);
}

float computeShadowForTorch(
  vec2 hitXY,
  float hitZ,
  int targetX,
  int targetY,
  vec2 surfaceNormal2D,
  vec2 torchPos,
  float torchZ,
  float rad,
  float intensity
) {
  vec4 targetCell = fetchCell(targetX, targetY);
  bool surfaceIsFloor = (abs(surfaceNormal2D.x) < 0.1 && abs(surfaceNormal2D.y) < 0.1);
  bool binaryOcclusion = !surfaceIsFloor;
  bool allowTargetCaster = surfaceIsFloor && isObstacleCell(targetCell);
  vec3 startPos = vec3(torchPos, torchZ);
  vec3 endPos = vec3(hitXY, hitZ);

  vec2 toHit = hitXY - torchPos;
  float distXY = length(toHit);
  if (distXY < 0.01) return 0.0;
  vec2 dir = toHit / distXY;
  float shadow = 0.0;

  int mapX = int(floor(torchPos.x));
  int mapY = int(floor(torchPos.y));
  int torchCellX = mapX;
  int torchCellY = mapY;
  int endX = int(floor(hitXY.x));
  int endY = int(floor(hitXY.y));
  float invDx = abs(dir.x) < 1e-4 ? 1e4 : abs(1.0 / dir.x);
  float invDy = abs(dir.y) < 1e-4 ? 1e4 : abs(1.0 / dir.y);
  int stepX = dir.x < 0.0 ? -1 : 1;
  int stepY = dir.y < 0.0 ? -1 : 1;
  float sideDistX = (stepX == -1 ? (torchPos.x - float(mapX)) : (float(mapX + 1) - torchPos.x)) * invDx;
  float sideDistY = (stepY == -1 ? (torchPos.y - float(mapY)) : (float(mapY + 1) - torchPos.y)) * invDy;

  for (int s = 0; s < SHADOW_DDA_STEPS; s++) {
    if (mapX == endX && mapY == endY) break;
    float edgeDelta = abs(sideDistX - sideDistY);
    bool cornerStep = edgeDelta <= 1e-4;

    if (sideDistX < sideDistY && !cornerStep) {
      int prevX = mapX;
      int prevY = mapY;
      mapX += stepX;
      sideDistX += invDx;
      if (!inBounds(mapX, mapY)) break;
      vec4 prevCell = fetchCell(prevX, prevY);
      vec4 currCell = fetchCell(mapX, mapY);
      if (stepBoundaryOccludesSegment(prevCell, currCell, prevX, prevY, mapX, mapY, startPos, endPos)) return 1.0;
      bool isTargetCell = (mapX == targetX && mapY == targetY);
      if (!(mapX == torchCellX && mapY == torchCellY) && (!isTargetCell || allowTargetCaster)) {
        shadow = accumulateShadowFromCell(
          shadow,
          currCell,
          mapX,
          mapY,
          vec2(-float(stepX), 0.0),
          startPos,
          endPos,
          hitXY,
          hitZ,
          torchPos,
          torchZ,
          rad,
          intensity,
          binaryOcclusion
        );
        if (shadow >= 0.995) return shadow;
      }
      if (isTargetCell) break;
    } else if (sideDistY < sideDistX && !cornerStep) {
      int prevX = mapX;
      int prevY = mapY;
      mapY += stepY;
      sideDistY += invDy;
      if (!inBounds(mapX, mapY)) break;
      vec4 prevCell = fetchCell(prevX, prevY);
      vec4 currCell = fetchCell(mapX, mapY);
      if (stepBoundaryOccludesSegment(prevCell, currCell, prevX, prevY, mapX, mapY, startPos, endPos)) return 1.0;
      bool isTargetCell = (mapX == targetX && mapY == targetY);
      if (!(mapX == torchCellX && mapY == torchCellY) && (!isTargetCell || allowTargetCaster)) {
        shadow = accumulateShadowFromCell(
          shadow,
          currCell,
          mapX,
          mapY,
          vec2(0.0, -float(stepY)),
          startPos,
          endPos,
          hitXY,
          hitZ,
          torchPos,
          torchZ,
          rad,
          intensity,
          binaryOcclusion
        );
        if (shadow >= 0.995) return shadow;
      }
      if (isTargetCell) break;
    } else {
      int prevX = mapX;
      int prevY = mapY;
      int sideAX = mapX + stepX;
      int sideAY = mapY;
      int sideBX = mapX;
      int sideBY = mapY + stepY;
      sideDistX += invDx;
      sideDistY += invDy;
      mapX += stepX;
      mapY += stepY;

      vec4 prevCell = fetchCell(prevX, prevY);
      if (inBounds(sideAX, sideAY)) {
        vec4 cellA = fetchCell(sideAX, sideAY);
        if (stepBoundaryOccludesSegment(prevCell, cellA, prevX, prevY, sideAX, sideAY, startPos, endPos)) return 1.0;
        bool isTargetA = (sideAX == targetX && sideAY == targetY);
        if (!(sideAX == torchCellX && sideAY == torchCellY) && (!isTargetA || allowTargetCaster)) {
          shadow = accumulateShadowFromCell(
            shadow,
            cellA,
            sideAX,
            sideAY,
            vec2(-float(stepX), 0.0),
            startPos,
            endPos,
            hitXY,
            hitZ,
            torchPos,
            torchZ,
            rad,
            intensity,
            binaryOcclusion
          );
          if (shadow >= 0.995) return shadow;
        }
      }
      if (inBounds(sideBX, sideBY)) {
        vec4 cellB = fetchCell(sideBX, sideBY);
        if (stepBoundaryOccludesSegment(prevCell, cellB, prevX, prevY, sideBX, sideBY, startPos, endPos)) return 1.0;
        bool isTargetB = (sideBX == targetX && sideBY == targetY);
        if (!(sideBX == torchCellX && sideBY == torchCellY) && (!isTargetB || allowTargetCaster)) {
          shadow = accumulateShadowFromCell(
            shadow,
            cellB,
            sideBX,
            sideBY,
            vec2(0.0, -float(stepY)),
            startPos,
            endPos,
            hitXY,
            hitZ,
            torchPos,
            torchZ,
            rad,
            intensity,
            binaryOcclusion
          );
          if (shadow >= 0.995) return shadow;
        }
      }
      if (!inBounds(mapX, mapY)) break;
      bool isTargetDiag = (mapX == targetX && mapY == targetY);
      if (!(mapX == torchCellX && mapY == torchCellY) && (!isTargetDiag || allowTargetCaster)) {
        vec4 cellDiag = fetchCell(mapX, mapY);
        // Corner-crossing rays can enter the diagonal cell directly; test it too.
        shadow = accumulateShadowFromCell(
          shadow,
          cellDiag,
          mapX,
          mapY,
          vec2(0.0),
          startPos,
          endPos,
          hitXY,
          hitZ,
          torchPos,
          torchZ,
          rad,
          intensity,
          binaryOcclusion
        );
        if (shadow >= 0.995) return shadow;
      }
      if (mapX == targetX && mapY == targetY) break;
    }
  }

  if (allowTargetCaster && inBounds(targetX, targetY)) {
    vec4 tCell = fetchCell(targetX, targetY);
    shadow = accumulateShadowFromCell(
      shadow,
      tCell,
      targetX,
      targetY,
      vec2(0.0),
      startPos,
      endPos,
      hitXY,
      hitZ,
      torchPos,
      torchZ,
      rad,
      intensity,
      binaryOcclusion
    );
  }

  return clamp(shadow, 0.0, 1.0);
}

// Normal-aware torch lighting (half-Lambert + ambient fill for multi-light look)
float accumulateTorchLit(
  vec3 worldPos,
  vec3 normal,
  int targetX,
  int targetY,
  vec2 surfaceNormal2D,
  out float shadowBlend,
  out vec2 primaryDir2D,
  out float primaryStrengthOut
) {
  bool surfaceIsFloor = (abs(surfaceNormal2D.x) < 0.1 && abs(surfaceNormal2D.y) < 0.1);
  float total = 0.0;
  torchChromatic = vec3(0.0);
  shadowBlend = 0.0;
  float primaryStrength = -1.0;
  float primaryShadow = 0.0;
  float shadowStack = 1.0;
  float sumStrength = 0.0;
  vec2 dirSum2D = vec2(0.0);
  const float TORCH_AMBIENT = 0.5;
  primaryDir2D = vec2(0.0);
  primaryStrengthOut = 0.0;
  // Retro traces the same shadow-tested room illumination as Modern.
  for (int i = 0; i < MAX_TORCH; i++) {
    if (i >= u_torchCount) break;
    vec3 toL = u_torchPos[i] - worldPos;
    vec2 toLxy = u_torchPos[i].xy - worldPos.xy;
    float distXY = length(toLxy);
    toL.z *= 0.5;
    float dist = length(toL);
    float lightRadius = u_torchRadius[i];
    float shadowRadiusScale = max(1.0, u_torchRadiusScale);
    float shadowReach = lightRadius * shadowRadiusScale * SHADOW_OCCLUSION_RADIUS_SCALE * 1.75;
    if (distXY >= shadowReach) continue;
    vec3 L = normalize(toL);
    float ndotl_raw = dot(L, normal);
    if (ndotl_raw <= 0.0) continue;      // prevent torch light wrapping around backfaces
    float ndotl = ndotl_raw * 0.5 + 0.5; // half-Lambert
    float normDist = dist / max(lightRadius, 1e-4);
    float rawStrength = torchLightFalloff(normDist) * u_torchIntensity[i];
    if (rawStrength <= 0.001) continue;
    // Shadow casting uses a softer distance tail than direct light so multiple
    // torches can still project distinct occlusion wedges at medium range.
    float normDistShadow = distXY / max(lightRadius, 1e-4);
    float shadowDrive = torchShadowDrive(normDistShadow) * u_torchIntensity[i];
#if WORLD_TORCH_SHADOWS
    float shadowFactor = computeShadowForTorch(
      worldPos.xy,
      worldPos.z,
      targetX,
      targetY,
      surfaceNormal2D,
      u_torchPos[i].xy,
      u_torchPos[i].z,
      lightRadius * shadowRadiusScale,
      u_torchIntensity[i]
    );
#else
    float shadowFactor = 0.0;
#endif
    float shadowWeight = clamp(max(shadowDrive * 2.2, rawStrength * 1.8), 0.0, 1.0);
    // On walls/risers, tie shadow influence to local light contribution to avoid
    // "negative shadows" from distant torches that barely light this fragment.
    if (!surfaceIsFloor) {
      shadowWeight = clamp(rawStrength * 2.0, 0.0, 1.0);
    }
    shadowStack *= (1.0 - shadowFactor * shadowWeight);
    float shadowMul = (shadowFactor > 0.98)
      ? 0.0
      : (1.0 - clamp(shadowFactor * SHADOW_DARKEN, 0.0, SHADOW_DARKEN));
    float atten = rawStrength * TORCH_FALLOFF * shadowMul;
    if (rawStrength > primaryStrength) {
      primaryStrength = rawStrength;
      primaryShadow = shadowFactor * shadowWeight;
    }
    sumStrength += rawStrength;
    vec2 dir2d = u_torchPos[i].xy - worldPos.xy;
    float dirLen = length(dir2d);
    if (dirLen > 1e-4) {
      dirSum2D += (dir2d / dirLen) * rawStrength;
    }
    float contribution = (TORCH_AMBIENT + ndotl * (1.0 - TORCH_AMBIENT)) * atten;
    total += contribution;
    torchChromatic += u_torchColor[i] * contribution;
  }
  float combinedShadow = 1.0 - shadowStack;
  shadowBlend = surfaceIsFloor ? max(primaryShadow, combinedShadow) : primaryShadow;
  float shadowPresence = surfaceIsFloor
    ? smoothstep(0.02, 0.22, sumStrength)
    : smoothstep(0.08, 0.35, sumStrength);
  shadowBlend *= shadowPresence;
  if (sumStrength > 1e-4) {
    float dirLen = length(dirSum2D);
    primaryDir2D = (dirLen > 1e-4) ? (dirSum2D / dirLen) : normalize(u_lightDir);
    primaryStrengthOut = sumStrength;
  } else {
    primaryDir2D = normalize(u_lightDir);
    primaryStrengthOut = 0.0;
  }
  torchChromatic = total > 0.0001 ? torchChromatic / total : TORCH_COLOR;
  return total;
}

float globalDirectionalShade(vec3 normal) {
  vec3 n = normalize(normal);
  vec3 sun = normalize(vec3(u_lightDir, max(0.05, u_lightElev)));
  float ndotl = max(0.0, dot(n, sun));
  // Keep global light subtle on vertical faces (wall/riser sides),
  // stronger on upward-facing surfaces (floors).
  float up = clamp(n.z, 0.0, 1.0);
  float ambient = mix(0.03, 0.11, up) + 0.03 * u_lightIntensity;
  float diffuseGain = mix(0.18, 0.5, up);
  float diffuse = ndotl * diffuseGain * (0.35 + 0.65 * u_lightIntensity);
  return clamp(ambient + diffuse, 0.0, 1.0);
}

float viewShadowFade(float dist) {
  return 1.0;
}

void main() {
  vec2 frag = vec2(v_uv.x, 1.0 - v_uv.y) * u_resolution;
  float cameraX = 2.0 * frag.x / u_resolution.x - 1.0;
  vec2 rayDir = u_camDir + u_plane * cameraX;

  if (abs(rayDir.x) < 1e-5 && abs(rayDir.y) < 1e-5) {
    outColor = vec4(0.0);
    return;
  }

  float horizon = u_resolution.y * (0.5 + u_viewShift);

  // Ray setup
  int mapX = int(floor(u_camPos.x));
  int mapY = int(floor(u_camPos.y));
  float deltaDistX = abs(1.0 / rayDir.x);
  float deltaDistY = abs(1.0 / rayDir.y);
  int stepX = rayDir.x < 0.0 ? -1 : 1;
  int stepY = rayDir.y < 0.0 ? -1 : 1;
  float sideDistX = (stepX == -1 ? (u_camPos.x - float(mapX)) : (float(mapX + 1) - u_camPos.x)) * deltaDistX;
  float sideDistY = (stepY == -1 ? (u_camPos.y - float(mapY)) : (float(mapY + 1) - u_camPos.y)) * deltaDistY;
  int side = 0; // 0 = x-side hit, 1 = y-side hit

  if (u_skipBackCell == 1 && (mapX != u_playerTile.x || mapY != u_playerTile.y)) {
    if (sideDistX < sideDistY) {
      sideDistX += deltaDistX;
      mapX += stepX;
      side = 0;
    } else {
      sideDistY += deltaDistY;
      mapY += stepY;
      side = 1;
    }
  }

  // Track surfaces
  float wallDist = u_depthFar;
  vec4 wallCol = vec4(0.0);
  bool wallHit = false;
  float lineTop = horizon;
  float lineBottom = horizon;
  float extendedBottom = horizon;

  float sideDistClosest = u_depthFar;
  vec3 sideColClosest = vec3(0.0);
  bool sideHit = false;

  float floorDist = u_depthFar;
  float floorH = u_playerFloor;
  bool floorHit = false;

  // Main DDA for walls and side faces
  for (int i = 0; i < MAX_STEPS; i++) {
    if (i >= u_maxSteps) break;

    float nextDist = min(sideDistX, sideDistY);
    int nextMapX = mapX + (sideDistX < sideDistY ? stepX : 0);
    int nextMapY = mapY + (sideDistX < sideDistY ? 0 : stepY);

    if (!inBounds(mapX, mapY) || !inBounds(nextMapX, nextMapY)) break;

    vec4 currCell = fetchCell(mapX, mapY);
    vec4 nextCell = fetchCell(nextMapX, nextMapY);

    // Side face rendering
    if (currCell.a < 0.5 && nextCell.a < 0.5) {
      float currH = u_heightMin + currCell.g * 255.0 * (u_heightRange / 255.0);
      float nextH = u_heightMin + nextCell.g * 255.0 * (u_heightRange / 255.0);
      float dh = nextH - currH;

      if (abs(dh) > 0.001) {
        float bottomZ = min(currH, nextH);
        float topZ = max(currH, nextH);

        float lineTopR = horizon - (topZ - u_eyeZ) * u_focalLength / nextDist;
        float lineBottomR = horizon - (bottomZ - u_eyeZ) * u_focalLength / nextDist;

        if (frag.y >= min(lineTopR, lineBottomR) && frag.y <= max(lineTopR, lineBottomR)) {
          float v_frac = (frag.y - lineTopR) / max(1.0, lineBottomR - lineTopR);
          float world_v = v_frac * abs(dh);
          float worldZ = topZ - world_v;
          float fracV = fract(worldZ);
          float wallX = sideDistX < sideDistY ? (u_camPos.y + nextDist * rayDir.y) : (u_camPos.x + nextDist * rayDir.x);
          float fracU = fract(wallX);

          vec4 tex = texture(u_floorTex, vec2(fracU, fracV));
          vec4 stepCell = currH > nextH ? currCell : nextCell;
          int stepSurface = int(stepCell.r * 255.0 + 0.5) - 1;
          if (stepSurface >= 0) {
            vec2 stepUV = (vec2(float(stepSurface % u_atlasCols), float(stepSurface / u_atlasCols)) + vec2(fracU, fracV)) / vec2(float(u_atlasCols), float(u_atlasRows));
            tex = texture(u_wallAtlas, stepUV);
          }

          vec3 normal = sideDistX < sideDistY
            ? vec3(-float(stepX), 0.0, 0.0)
            : vec3(0.0, -float(stepY), 0.0);
          vec2 normal2D = sideDistX < sideDistY
            ? vec2(-float(stepX), 0.0)
            : vec2(0.0, -float(stepY));

          vec3 worldPos = vec3(u_camPos + rayDir * nextDist, worldZ);
          float shadowBlend = 0.0;
          vec2 primaryDir2D = vec2(0.0);
          float primaryStrength = 0.0;
          float lit = clamp(
            accumulateTorchLit(
              worldPos,
              normal,
              int(floor(worldPos.x)),
              int(floor(worldPos.y)),
              normal2D,
              shadowBlend,
              primaryDir2D,
              primaryStrength
            ),
            0.0,
            1.0
          );
          float litSide = clamp(lit * TORCH_SIDE_BOOST, 0.0, 1.5);

          float shadowFloor = mix(0.3, 0.12, u_shadowStrength);
          float shade = max(shadowFloor, globalDirectionalShade(normal));
          if (TORCH_ONLY > 0.5) shade = 1.0;
          float torchLight = litSide * TORCH_LIGHT_SCALE;
          float base = shade;
          float warmShift = 0.75 + 0.45 * torchLight;
          vec3 torchAdd = torchChromatic * vec3(0.35, 0.25 * warmShift, 0.2 * warmShift) * torchLight;
          float keyShadow = clamp(shadowBlend * SHADOW_DARKEN, 0.0, SHADOW_DARKEN);
          keyShadow *= smoothstep(0.06, 0.28, torchLight);
          keyShadow *= viewShadowFade(nextDist);
          float baseShadowMul = 1.0 - keyShadow;
          vec3 col = tex.rgb * base * baseShadowMul + tex.rgb * torchLight + torchAdd;
          if (u_fullbright > 0.5) col = retroTrace(col, vec3(u_camPos + rayDir * nextDist, worldZ), normal);

          if (nextDist < sideDistClosest) {
            sideDistClosest = nextDist;
            sideColClosest = col;
            sideHit = true;
          }
        }
      }
    }

    // Advance DDA
    bool steppedX = (sideDistX < sideDistY);
    if (steppedX) {
      sideDistX += deltaDistX;
      mapX += stepX;
      side = 0;
    } else {
      sideDistY += deltaDistY;
      mapY += stepY;
      side = 1;
    }

    if (!inBounds(mapX, mapY)) break;

    vec4 cell = fetchCell(mapX, mapY);
    if (cell.a > 0.5) {
      // Wall hit
      float perpDist = (side == 0)
        ? (float(mapX) - u_camPos.x + float(1 - stepX) * 0.5) / rayDir.x
        : (float(mapY) - u_camPos.y + float(1 - stepY) * 0.5) / rayDir.y;
      if (perpDist < 0.001) perpDist = 0.001;

      float floorH = u_heightMin + cell.g * 255.0 * (u_heightRange / 255.0);
      float ceilH = u_heightMin + cell.b * 255.0 * (u_heightRange / 255.0);

      lineTop = horizon - (ceilH - u_eyeZ) * u_focalLength / perpDist;
      lineBottom = horizon - (floorH - u_eyeZ) * u_focalLength / perpDist;
      extendedBottom = horizon - ((u_minFloor - u_eyeZ) * u_focalLength / perpDist);
      extendedBottom = max(lineBottom, extendedBottom);

      float wallX = (side == 0)
        ? (u_camPos.y + perpDist * rayDir.y)
        : (u_camPos.x + perpDist * rayDir.x);
      wallX = fract(wallX);
      float u = fract(wallX * u_wallUScale);

      float globalV = (frag.y - lineTop) / max(1.0, extendedBottom - lineTop);

      float worldZ = u_eyeZ + (horizon - frag.y) * (perpDist / u_focalLength);

      int tileId = int(cell.r * 255.0 + 0.5);
      vec2 atlasUV = (vec2(float(tileId % u_atlasCols), float(tileId / u_atlasCols)) + vec2(u, globalV)) /
                     vec2(float(u_atlasCols), float(u_atlasRows));

      vec4 tex = texture(u_wallAtlas, atlasUV);
      if (tex.a > 0.04 && frag.y >= lineTop && frag.y <= extendedBottom) {
        float shadowFloor = mix(0.3, 0.12, u_shadowStrength);
        float sideFactor = (side == 0) ? 1.0 : 0.85;
        vec2 normal2D = (side == 0) ? vec2(float(stepX), 0.0) : vec2(0.0, float(stepY));
        float grad = max(0.35, 1.0 - 0.18 * globalV);

        vec3 wallNormalTorch = vec3(-normal2D, 0.0);
        float shade = max(shadowFloor, globalDirectionalShade(wallNormalTorch));
        if (TORCH_ONLY > 0.5) shade = 1.0;

        float planeCoord;
        float t;
        if (side == 0) {
          planeCoord = float(mapX) + (stepX > 0 ? 0.0 : 1.0);
          t = (planeCoord - u_camPos.x) / rayDir.x;
        } else {
          planeCoord = float(mapY) + (stepY > 0 ? 0.0 : 1.0);
          t = (planeCoord - u_camPos.y) / rayDir.y;
        }
        vec2 hitXY = u_camPos + rayDir * t;
        vec3 exactWorldPos = vec3(hitXY, worldZ);

        // Use exact position directly (no offset needed anymore)
        float shadowBlend = 0.0;
        vec2 primaryDir2D = vec2(0.0);
        float primaryStrength = 0.0;
        float lit = clamp(
          accumulateTorchLit(
            exactWorldPos,
            wallNormalTorch,
            mapX,
            mapY,
            normal2D,
            shadowBlend,
            primaryDir2D,
            primaryStrength
          ),
          0.0,
          1.0
        );
        float litWall = clamp(lit * TORCH_WALL_BOOST, 0.0, 1.5);

        vec2 keyDir2D = (primaryStrength > 0.0001) ? primaryDir2D : normalize(u_lightDir);
        float dotLight = dot(normal2D, keyDir2D);
        float lightFactor = 0.6 + 0.4 * dotLight;
        float keyStrength = clamp(primaryStrength, 0.0, 1.0);
        float litShade = shade * sideFactor * (1.0 - u_lightIntensity + u_lightIntensity * lightFactor * max(0.2, keyStrength));
        if (TORCH_ONLY > 0.5) litShade = shade * sideFactor;
        float rowShade = litShade * grad;

        // rest unchanged
        float torchLight = litWall * TORCH_LIGHT_SCALE;
        float base = rowShade;
        float warmShift = 0.75 + 0.45 * torchLight;
        vec3 torchAdd = torchChromatic * vec3(0.35, 0.25 * warmShift, 0.2 * warmShift) * torchLight;

        float keyShadow = clamp(shadowBlend * SHADOW_DARKEN, 0.0, SHADOW_DARKEN);
        keyShadow *= smoothstep(0.06, 0.28, torchLight);
        keyShadow *= viewShadowFade(perpDist);
        float baseShadowMul = 1.0 - keyShadow;
        vec3 finalCol = tex.rgb * base * baseShadowMul + tex.rgb * torchLight + torchAdd;
        if (u_fullbright > 0.5) finalCol = retroTrace(finalCol, exactWorldPos, wallNormalTorch);

        wallCol = vec4(finalCol, tex.a);
        wallDist = perpDist;
        wallHit = true;
      }
      // A wall outside this pixel's vertical span cannot hide a taller surface behind it.
      if (wallHit) break;
    }
  }

  // Horizontal floor casting
  float tanV = (frag.y - horizon) / u_focalLength;
  if (tanV > 0.0) {
    int fMapX = int(floor(u_camPos.x));
    int fMapY = int(floor(u_camPos.y));
    float fSideDistX = (rayDir.x < 0.0 ? (u_camPos.x - float(fMapX)) : (float(fMapX + 1) - u_camPos.x)) * deltaDistX;
    float fSideDistY = (rayDir.y < 0.0 ? (u_camPos.y - float(fMapY)) : (float(fMapY + 1) - u_camPos.y)) * deltaDistY;
    float fCurrDist = 0.0;

    if (u_skipBackCell == 1 && (fMapX != u_playerTile.x || fMapY != u_playerTile.y)) {
      float firstNext = min(fSideDistX, fSideDistY);
      fCurrDist = firstNext;
      if (fSideDistX < fSideDistY) {
        fSideDistX += deltaDistX;
        fMapX += stepX;
      } else {
        fSideDistY += deltaDistY;
        fMapY += stepY;
      }
    }

    for (int i = 0; i < MAX_STEPS; i++) {
      if (i >= u_maxSteps) break;
      float fNextDist = min(fSideDistX, fSideDistY);

      if (inBounds(fMapX, fMapY)) {
        vec4 fCell = fetchCell(fMapX, fMapY);
        if (fCell.a < 0.5) {
          float h = u_heightMin + fCell.g * 255.0 * (u_heightRange / 255.0);
          if (h < u_eyeZ) {
            float dPlane = (u_eyeZ - h) / tanV;
            if (dPlane >= fCurrDist && dPlane < fNextDist && dPlane < wallDist && (!sideHit || dPlane < sideDistClosest)) {
              floorDist = dPlane;
              floorH = h;
              floorHit = true;
              break;
            }
          }
        }
      }

      fCurrDist = fNextDist;
      if (fSideDistX < fSideDistY) {
        fSideDistX += deltaDistX;
        fMapX += stepX;
      } else {
        fSideDistY += deltaDistY;
        fMapY += stepY;
      }

      if (!inBounds(fMapX, fMapY) || fCurrDist >= wallDist || (sideHit && fCurrDist >= sideDistClosest)) break;
    }
  }

  // Render in correct priority with proper occlusion
  bool wallOccludes = wallHit && frag.y >= lineTop && frag.y <= extendedBottom;
  bool sideOccludes = sideHit;
  if (floorHit &&
      (!sideOccludes || floorDist < sideDistClosest) &&
      (!wallOccludes || floorDist < wallDist)) {
    vec3 hitPos = vec3(u_camPos + rayDir * floorDist, floorH);
    vec2 frac = fract(hitPos.xy);
    vec4 tex = texture(u_floorTex, frac);
    vec4 floorCell = fetchCell(int(floor(hitPos.x)), int(floor(hitPos.y)));
    int surfaceId = int(floorCell.r * 255.0 + 0.5) - 1;
    if (surfaceId >= 0 && floorCell.a < 0.999) {
      vec2 surfaceUV = (vec2(float(surfaceId % u_atlasCols), float(surfaceId / u_atlasCols)) + frac) / vec2(float(u_atlasCols), float(u_atlasRows));
      tex = texture(u_wallAtlas, surfaceUV);
    }

    vec3 normal = vec3(0.0, 0.0, 1.0);
    float shadowBlend = 0.0;
    vec2 primaryDir2D = vec2(0.0);
    float primaryStrength = 0.0;
    float lit = clamp(
      accumulateTorchLit(
        hitPos,
        normal,
        int(floor(hitPos.x)),
        int(floor(hitPos.y)),
        vec2(0.0, 0.0),
        shadowBlend,
        primaryDir2D,
        primaryStrength
      ),
      0.0,
      1.0
    );
    float litFloor = clamp(lit * TORCH_FLOOR_BOOST, 0.0, 1.5);

    float shadowFloor = mix(0.3, 0.12, u_shadowStrength);
    float shade = max(shadowFloor, globalDirectionalShade(normal));
    if (TORCH_ONLY > 0.5) shade = 1.0;
    float torchLight = litFloor * TORCH_LIGHT_SCALE;
    float base = shade;
    float warmShift = 0.75 + 0.45 * torchLight;
    vec3 torchAdd = torchChromatic * vec3(0.35, 0.25 * warmShift, 0.2 * warmShift) * torchLight;
    float keyShadow = clamp(shadowBlend * SHADOW_DARKEN, 0.0, SHADOW_DARKEN);
    float lightPresence = smoothstep(0.65, 1.5, primaryStrength);
    float shadowFade = smoothstep(0.5, 1.2, torchLight);
    keyShadow *= (1.0 - lightPresence * 0.35);
    keyShadow *= (1.0 - shadowFade * 0.2);
    keyShadow *= viewShadowFade(floorDist);
    float baseShadowMul = 1.0 - keyShadow;
    vec3 floorCol = tex.rgb * base * baseShadowMul + tex.rgb * torchLight + torchAdd;
    if (u_fullbright > 0.5) floorCol = retroTrace(floorCol, hitPos, normal);
    outColor = vec4(floorCol, 1.0);
    gl_FragDepth = floorDist / u_depthFarDepth;
    return;
  }

  // Sky only when no surface occupies this pixel.
  if (frag.y < horizon && !wallHit && !sideHit) {
    float skyT = clamp((1.0 - v_uv.y) * 2.0, 0.0, 1.0);
    outColor = vec4(mix(u_skyTop, u_skyBot, skyT), 1.0);
    gl_FragDepth = 1.0;
    return;
  }

  float nearestDist = wallHit ? wallDist : u_depthFar;
  if (sideHit && sideDistClosest < nearestDist) {
    outColor = vec4(sideColClosest, 1.0);
    gl_FragDepth = sideDistClosest / u_depthFarDepth;
    return;
  }
  if (wallHit) {
    outColor = wallCol;
    gl_FragDepth = wallDist / u_depthFarDepth;
    return;
  }

  outColor = vec4(0.0, 0.0, 0.0, 1.0);
  gl_FragDepth = 1.0;
}`;

      const parallel = asynchronous && gl.getExtension('KHR_parallel_shader_compile');
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const adapter = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
      // ANGLE's D3D11 link can stall inside the driver before the browser can retry.
      const useCompatibility = new URLSearchParams(window.location?.search).get('graphics') === 'compat'
        || /\bD3D11\b/i.test(adapter) || (!adapter && window.navigator?.platform === 'Win32');
      const startProgram = compatibility => {
        const stagePrefix = compatibility ? 'world-compat' : 'world';
        const source = compatibility ? fsSource
          .replace(`#define WORLD_TORCH_LIMIT ${MAX_TORCH_LIGHTS}`, `#define WORLD_TORCH_LIMIT ${COMPAT_TORCH_LIGHTS}`)
          .replace('#define WORLD_TORCH_SHADOWS 1', '#define WORLD_TORCH_SHADOWS 0') : fsSource;
        this.reportStartupStage(`${stagePrefix}-program-start`);
        return createProgram(gl, vsSource, source, stage => this.reportStartupStage(`${stagePrefix}-${stage}`), parallel);
      };
      const finish = (program, compatibility) => {
        if (!program || gl.isContextLost()) return false;
        this.program = program;
        this.compatibilityMode = compatibility;
        this.worldTorchLimit = compatibility ? COMPAT_TORCH_LIGHTS : MAX_TORCH_LIGHTS;
        return this.finishInitialization(container, gl);
      };
      if (asynchronous) {
        return (async () => {
          const program = useCompatibility ? null : await startProgram(false);
          if (program) return finish(program, false);
          return !gl.isContextLost() && finish(await startProgram(true), true);
        })();
      }
      const program = useCompatibility ? null : startProgram(false);
      return program ? finish(program, false) : !gl.isContextLost() && finish(startProgram(true), true);
    },

    finishInitialization(container, gl) {
      this.reportStartupStage('world-program-ready');
      this.worldPosition = gl.getAttribLocation(this.program, 'a_pos');

      this.uniformLocations = {
        resolution: gl.getUniformLocation(this.program, 'u_resolution'),
        camPos: gl.getUniformLocation(this.program, 'u_camPos'),
        camDir: gl.getUniformLocation(this.program, 'u_camDir'),
        plane: gl.getUniformLocation(this.program, 'u_plane'),
        focalLength: gl.getUniformLocation(this.program, 'u_focalLength'),
        eyeZ: gl.getUniformLocation(this.program, 'u_eyeZ'),
        viewShift: gl.getUniformLocation(this.program, 'u_viewShift'),
        playerFloor: gl.getUniformLocation(this.program, 'u_playerFloor'),
        cells: gl.getUniformLocation(this.program, 'u_cells'),
        wallAtlas: gl.getUniformLocation(this.program, 'u_wallAtlas'),
        floorTex: gl.getUniformLocation(this.program, 'u_floorTex'),
        gridSize: gl.getUniformLocation(this.program, 'u_gridSize'),
        playerTile: gl.getUniformLocation(this.program, 'u_playerTile'),
        skipBackCell: gl.getUniformLocation(this.program, 'u_skipBackCell'),
        flipY: gl.getUniformLocation(this.program, 'u_flipY'),
        heightMin: gl.getUniformLocation(this.program, 'u_heightMin'),
        heightRange: gl.getUniformLocation(this.program, 'u_heightRange'),
        minFloor: gl.getUniformLocation(this.program, 'u_minFloor'),
        wallUScale: gl.getUniformLocation(this.program, 'u_wallUScale'),
        lightDir: gl.getUniformLocation(this.program, 'u_lightDir'),
        lightElev: gl.getUniformLocation(this.program, 'u_lightElev'),
        lightIntensity: gl.getUniformLocation(this.program, 'u_lightIntensity'),
        fullbright: gl.getUniformLocation(this.program, 'u_fullbright'),
        retroWasteland: gl.getUniformLocation(this.program, 'u_retroWasteland'),
        maxSteps: gl.getUniformLocation(this.program, 'u_maxSteps'),
        atlasCols: gl.getUniformLocation(this.program, 'u_atlasCols'),
        atlasRows: gl.getUniformLocation(this.program, 'u_atlasRows'),
        skyTop: gl.getUniformLocation(this.program, 'u_skyTop'),
        skyBot: gl.getUniformLocation(this.program, 'u_skyBot'),
        depthFar: gl.getUniformLocation(this.program, 'u_depthFar'),
        depthFarDepth: gl.getUniformLocation(this.program, 'u_depthFarDepth'),
        shadowStrength: gl.getUniformLocation(this.program, 'u_shadowStrength'),
        torchCount: gl.getUniformLocation(this.program, 'u_torchCount'),
        torchPos: gl.getUniformLocation(this.program, 'u_torchPos[0]'),
        torchColor: gl.getUniformLocation(this.program, 'u_torchColor[0]'),
        torchRadius: gl.getUniformLocation(this.program, 'u_torchRadius[0]'),
        torchIntensity: gl.getUniformLocation(this.program, 'u_torchIntensity[0]'),
        torchRadiusScale: gl.getUniformLocation(this.program, 'u_torchRadiusScale')
      };

      this.posBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([
          -1, -1,
           1, -1,
          -1,  1,
           1,  1
        ]),
        gl.STATIC_DRAW
      );

      this.cellTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.cellTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      this.wallAtlasTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.wallAtlasTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      this.floorTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.floorTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

      const spriteVs = [
        '#version 300 es',
        'in vec2 a_pos;',
        'in vec2 a_uv;',
        'in float a_depth;',
        'out vec2 v_uv;',
        'out float v_depth;',
        'void main() {',
        '  v_uv = a_uv;',
        '  v_depth = a_depth;',
        '  gl_Position = vec4(a_pos, 0.0, 1.0);',
        '}'
      ].join('\n');

      const spriteFs = [
        '#version 300 es',
        'precision highp float;',
        'in vec2 v_uv;',
        'in float v_depth;',
        'uniform sampler2D u_tex;',
        'uniform vec4 u_tint;',
        'uniform vec2 u_lightDir;',
        'uniform float u_lightElev;',
        'uniform float u_lightIntensity;',
        'uniform float u_fullbright;',
        'uniform float u_profile;',
        'uniform float u_depthAmount;',
        'uniform vec3 u_spritePos;',
        'uniform float u_spriteHeight;',
        'uniform float u_spriteVFlip;',
        'uniform float u_depthShadeScale;',
        'uniform float u_haloMode;',
        'uniform float u_haloDepthSpan;',
        'uniform float u_haloCapMin;',
        'uniform vec2 u_haloClipDir;',
        'uniform vec2 u_haloClipSpan;',
        'uniform float u_shadowStrength;',
        'uniform float u_alphaCut;',
        'uniform vec4 u_groundShadowProjection;',
        'uniform int u_torchCount;',
        'uniform vec3 u_torchPos[' + MAX_TORCH_LIGHTS + '];',
        'uniform float u_torchRadius[' + MAX_TORCH_LIGHTS + '];',
        'uniform float u_torchIntensity[' + MAX_TORCH_LIGHTS + '];',
        'uniform vec3 u_torchColor[' + MAX_TORCH_LIGHTS + '];',
        'uniform float u_emissive;',
        'out vec4 outColor;',
        'float torchLightFalloff(float normDist) {',
        '  float body = exp(-1.35 * normDist * normDist);',
        '  float fade = 1.0 - smoothstep(1.35, 2.35, normDist);',
        '  return body * fade;',
        '}',
        'void main() {',
        '  vec4 tex = texture(u_tex, v_uv);',
        '  if (tex.a < max(0.01, u_alphaCut)) discard;',
        '  if (u_groundShadowProjection.w > 0.0) {',
        '    float screenY = u_groundShadowProjection.x - gl_FragCoord.y;',
        '    float belowHorizon = screenY - u_groundShadowProjection.y;',
        '    if (belowHorizon <= 0.0001 || u_groundShadowProjection.z <= 0.0) discard;',
        '    float groundDistance = u_groundShadowProjection.z / belowHorizon;',
        '    outColor = tex * u_tint;',
        '    gl_FragDepth = clamp(groundDistance / u_groundShadowProjection.w, 0.0, 1.0);',
        '    return;',
        '  }',
        '  if (u_haloMode > 0.5) {',
        '    vec2 p = v_uv * 2.0 - 1.0;',
        '    float r2 = dot(p, p);',
        '    if (r2 > 1.0) discard;',
        '    float sphereZRaw = sqrt(max(0.0, 1.0 - r2));',
        '    float capMin = clamp(u_haloCapMin, 0.0, 0.95);',
        '    if (sphereZRaw < capMin) discard;',
        '    float sphereZ = (sphereZRaw - capMin) / max(1e-4, 1.0 - capMin);',
        '    float depth = clamp(v_depth - u_haloDepthSpan * sphereZ, 0.0, 1.0);',
        '    if (u_fullbright > 0.5) { vec2 cell=floor(v_uv*32.0); float ring=floor(length(cell/16.0-1.0)*6.0); if(ring>2.0&&mod(cell.x+cell.y,2.0)>0.5)discard; tex=vec4(retroPalette(ring<1.0?7:ring<2.0?8:9),1.0); }',
        '    outColor = vec4(tex.rgb, tex.a) * u_tint;',
        '    gl_FragDepth = depth;',
        '    return;',
        '  }',
        '  if (u_fullbright > 1.5) { outColor = vec4(tex.rgb,tex.a) * u_tint; gl_FragDepth = v_depth; return; }',
        '  if (u_fullbright > 0.5) { vec3 p = vec3(u_spritePos.xy, u_spritePos.z + (1.0-v_uv.y)*u_spriteHeight); outColor = vec4(retroPaint(tex.rgb, p + vec3(v_uv.x*0.8,0.0,0.0), vec3(0.0,0.0,1.0)),tex.a) * u_tint; gl_FragDepth = v_depth; return; }',
        '  if (u_emissive > 0.5 && max(tex.r,max(tex.g,tex.b)) > 0.65) { outColor=tex*u_tint; gl_FragDepth=v_depth; return; }',
        '  vec3 normal = vec3(0.0, 0.0, 1.0);',
        '  if (u_profile > 0.5) {',
        '    float nx = (v_uv.x - 0.5) * 2.0;',
        '    float nz = sqrt(max(0.0, 1.0 - nx * nx));',
        '    normal = normalize(vec3(nx, 0.0, nz));',
        '  }',
        '  vec3 lightDir = normalize(vec3(u_lightDir, u_lightElev));',
        '  float ndotl = max(0.0, dot(normal, lightDir));',
        '  float dirShade = 0.6 + 0.4 * ndotl;',
        '  float shade = 1.0 - u_lightIntensity * u_depthAmount + u_lightIntensity * u_depthAmount * dirShade;',
        '  float contrast = mix(1.0, 1.25, u_shadowStrength);',
        '  shade = pow(max(1e-3, shade), contrast);',
        '  float vFrac = mix(v_uv.y, 1.0 - v_uv.y, u_spriteVFlip);',
        '  vec3 worldPos = vec3(u_spritePos.xy, u_spritePos.z + vFrac * u_spriteHeight);',
        '  const float TORCH_SPRITE_BOOST = 1.3;',
        '  float torchLit = 0.0;',
        '  vec3 torchChroma = vec3(0.0);',
        '  for (int i = 0; i < ' + MAX_TORCH_LIGHTS + '; i++) {',
        '    if (i >= u_torchCount) break;',
        '    vec3 toL = u_torchPos[i] - worldPos;',
        '    float dist = length(toL);',
        '    float lightRadius = u_torchRadius[i];',
        '    float lightReach = lightRadius * 1.85;',
        '    if (dist >= lightReach) continue;',
        '    vec3 L = normalize(toL);',
        '    float ndotlTorch = max(0.0, dot(normal, L));',
        '    float normDist = dist / max(lightRadius, 1e-4);',
        '    float atten = torchLightFalloff(normDist) * u_torchIntensity[i];',
        '    const float TORCH_AMBIENT = 0.35;',
        '    float contribution = (TORCH_AMBIENT + ndotlTorch * (1.0 - TORCH_AMBIENT)) * atten;',
        '    torchLit += contribution; torchChroma += u_torchColor[i] * contribution;',
        '  }',
        '  vec3 torchColor = torchLit > 0.0001 ? torchChroma/torchLit : vec3(1.0,190.0/255.0,130.0/255.0);',
        '  torchLit *= TORCH_SPRITE_BOOST;',
        '  if (u_alphaCut > 0.4) torchLit *= 0.6; // character billboards: gentler torch gain (keeps materials readable)',
        '  float distanceShade = max(0.3, 1.0 - v_depth * u_depthShadeScale);',
        '  float torchLight = torchLit * 0.6;',
        '  vec3 col = (tex.rgb * (shade + torchLight) + torchColor * torchLit * 0.35) * distanceShade;',
        '  if (u_alphaCut > 0.4) {',
        '    // character billboards: hue-preserving highlight roll-off so torch-lit figures keep their colours',
        '    // instead of clipping to white',
        '    float peak = max(col.r, max(col.g, col.b));',
        '    if (peak > 0.9) col *= (0.9 + (1.0 - exp(-(peak - 0.9) * 2.5)) * 0.25) / peak;',
        '  }',
        '  outColor = vec4(col, tex.a) * u_tint;',
        '  gl_FragDepth = v_depth;',
        '}'
      ].join('\n');

      const voxelVs = [
        '#version 300 es',
        'in vec3 a_pos;',
        'in vec3 a_norm;',
        'in vec3 a_color;',
        'uniform vec2 u_resolution;',
        'uniform vec2 u_camPos;',
        'uniform vec2 u_camDir;',
        'uniform vec2 u_plane;',
        'uniform float u_focalLength;',
        'uniform float u_eyeZ;',
        'uniform float u_viewShift;',
        'uniform float u_depthFarDepth;',
        'uniform float u_depthShadeScale;',
        'uniform float u_depthBias;',
        'uniform vec3 u_modelPos;',
        'uniform vec3 u_modelScale;',
        'uniform float u_retroInk;',
        'uniform float u_skylineGlow;',
        'out vec2 v_skylineUV;',
        'out float v_skylineCore;',
        'out vec3 v_color;',
        'out vec3 v_normal;',
        'out vec3 v_worldPos;',
        'out float v_depth;',
        'void main() {',
        '  vec3 worldPos = u_modelPos + a_pos * u_modelScale;',
        '  v_skylineUV = vec2(0.0); v_skylineCore = 1.0;',
        '  v_worldPos = worldPos;',
        '  v_color = a_color;',
        '  v_normal = normalize(a_norm);',
        '  vec2 rel = worldPos.xy - u_camPos;',
        '  float invDet = 1.0 / (u_plane.x * u_camDir.y - u_camDir.x * u_plane.y);',
        '  float transformX = invDet * (u_camDir.y * rel.x - u_camDir.x * rel.y);',
        '  float transformY = invDet * (-u_plane.y * rel.x + u_plane.x * rel.y);',
        '  // Preserve homogeneous coordinates: GL clips triangles crossing the camera plane.',
        '  // Moving individual behind-camera vertices to a corner creates giant phantom wedges.',
        '  float clipY = (worldPos.z - u_eyeZ) * (2.0 * u_focalLength / u_resolution.y) - 2.0 * u_viewShift * transformY;',
        '  const float nearPlane = 0.02;',
        '  gl_Position = vec4(transformX, clipY, transformY - 2.0 * nearPlane, transformY);',
        '  if (u_skylineGlow > 0.5) {',
        '    vec3 center = u_modelPos + a_norm * u_modelScale;',
        '    vec2 delta = center.xy - u_camPos;',
        '    float cx = invDet * (u_camDir.y * delta.x - u_camDir.x * delta.y);',
        '    float cy = invDet * (-u_plane.y * delta.x + u_plane.x * delta.y);',
        '    if (cy > nearPlane && transformY > nearPlane) {',
        '      vec2 anchor = vec2(cx, (center.z-u_eyeZ)*(2.0*u_focalLength/u_resolution.y)-2.0*u_viewShift*cy)/cy;',
        '      vec2 offset = gl_Position.xy/gl_Position.w - anchor;',
        '      float pixels = max(abs(offset.x)*u_resolution.x,abs(offset.y)*u_resolution.y)*0.5;',
        '      if (pixels > 0.00001) {',
        '        float corePixels = max(pixels,0.65);',
        '        float haloPixels = corePixels + min(2.0,corePixels*0.75+0.65);',
        '        gl_Position.xy = (anchor + offset*(haloPixels/pixels))*gl_Position.w;',
        '        v_skylineUV = sign(offset); v_skylineCore = corePixels/haloPixels;',
        '        v_color *= clamp(pixels/0.65,0.35,1.0);',
        '      }',
        '    }',
        '  }',
        '  if (u_retroInk > 0.5) {',
        '    vec2 corner = vec2((gl_InstanceID & 1) == 0 ? -1.0 : 1.0, gl_InstanceID < 2 ? -1.0 : 1.0);',
        '    gl_Position.xy += corner * 1.5 / u_resolution * gl_Position.w;',
        '  }',
        '  v_depth = clamp(transformY / u_depthFarDepth - u_depthBias, 0.0, 1.0);',
        '}'
      ].join('\n');

      const voxelFs = `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_color;
in vec2 v_skylineUV;
in float v_skylineCore;

out vec4 outColor;

uniform vec2 u_resolution;
uniform vec2 u_camPos;
uniform vec2 u_camDir;
uniform vec2 u_plane;
uniform float u_focalLength;
uniform float u_eyeZ;
uniform float u_depthFarDepth;
uniform float u_retroSurface;
uniform float u_retroInk;

uniform vec2 u_lightDir;
uniform float u_lightElev;
uniform float u_lightIntensity;

uniform float u_depthShadeScale;
uniform float u_depthBias;
uniform float u_shadowStrength;
uniform float u_highlightBoost;
uniform float u_torchLightScale;

uniform vec3 u_toneShadow;
uniform vec3 u_toneMid;
uniform vec3 u_toneHighlight;

// 0.0 => normal lighting, 1.0 => output v_color (debug)
uniform float u_unlit;
uniform float u_skylineGlow;

// Controls how "posterized" the voxel lighting is. Higher = smoother.
uniform float u_toonSteps;

uniform int u_torchCount;
uniform vec3 u_torchPos[${MAX_TORCH_LIGHTS}];
uniform float u_torchRadius[${MAX_TORCH_LIGHTS}];
uniform float u_torchIntensity[${MAX_TORCH_LIGHTS}];
uniform vec3 u_torchColor[${MAX_TORCH_LIGHTS}];
uniform float u_torchRadiusScale;
uniform sampler2D u_cells;
uniform ivec2 u_gridSize;
uniform int u_flipY;

const int MAX_TORCH = ${MAX_TORCH_LIGHTS};
const vec3 TORCH_COLOR = vec3(1.0, 190.0 / 255.0, 130.0 / 255.0);
vec3 torchChromatic;
const float TORCH_FALLOFF = 0.6;
const int SHADOW_DDA_STEPS = 64;
const float SHADOW_RADIUS_SCALE = 1.6;
const float SHADOW_DIFFUSION = 0.03;
const float SHADOW_REFRACTION = 0.012;
const float SHADOW_REFRACTION_FREQ = 2.8;
const float SHADOW_DARKEN = 0.75;
const float TORCH_ONLY = 0.0;
const float SHADOW_OCCLUSION_RADIUS_SCALE = 2.4;
const float SHADOW_DECAY_SCALE = 1.4;
const float TORCH_LIGHT_FADE_START = 1.35;
const float TORCH_LIGHT_FADE_END = 2.35;
float saturate(float x) { return clamp(x, 0.0, 1.0); }

float torchLightFalloff(float normDist) {
  float body = exp(-1.35 * normDist * normDist);
  float fade = 1.0 - smoothstep(TORCH_LIGHT_FADE_START, TORCH_LIGHT_FADE_END, normDist);
  return body * fade;
}

vec4 fetchCell(int x, int y) {
  int yy = (u_flipY == 1) ? (u_gridSize.y - 1 - y) : y;
  if (x < 0 || yy < 0 || x >= u_gridSize.x || yy >= u_gridSize.y) {
    return vec4(0.0);
  }
  return texelFetch(u_cells, ivec2(x, yy), 0);
}

bool inBounds(int x, int y) {
  return x >= 0 && y >= 0 && x < u_gridSize.x && y < u_gridSize.y;
}

bool isCasterCell(vec4 cell) {
  return cell.a > 0.001;
}

float casterRadiusFromCell(vec4 cell) {
  return (cell.a >= 0.999) ? 0.5 : max(0.05, cell.a);
}

float edgeDiffusion(float proj, float distHit, vec2 hitXY) {
  float contact = smoothstep(0.04, 0.32, max(0.0, proj));
  float diffused = mix(0.008, 0.05, contact) + max(0.0, proj) * SHADOW_DIFFUSION;
  float ripple = 1.0 + SHADOW_REFRACTION * sin(hitXY.x * 9.7 + hitXY.y * 6.3 + distHit * SHADOW_REFRACTION_FREQ);
  return max(0.006, diffused * ripple);
}

float shadowStrengthFromCaster(vec2 hitXY, vec2 casterCenter, float casterRadius, vec2 torchPos, float shadowRad) {
  vec2 toHit = hitXY - torchPos;
  float distHit = length(toHit);
  if (distHit < 0.05) return 0.0;
  vec2 lightDir = normalize(casterCenter - torchPos);
  vec2 v = hitXY - casterCenter;
  float proj = dot(v, lightDir);
  if (proj <= 0.0) return 0.0;
  float perp = length(v - lightDir * proj);
  float penumbra = min(0.095, edgeDiffusion(proj, distHit, hitXY));
  float core = 1.0 - smoothstep(casterRadius, casterRadius + penumbra, perp);
  float front = smoothstep(0.0, 0.12, proj);
  float decayLen = max(0.45, shadowRad * SHADOW_DECAY_SCALE);
  float back = exp(-max(0.0, proj) / decayLen);
  float strength = core * front * back;
  return strength;
}

float torchShadowFactor(vec2 hitXY, vec2 torchPos, float rad) {
  vec2 toHit = hitXY - torchPos;
  float distHit = length(toHit);
  float shadowRad = rad * SHADOW_OCCLUSION_RADIUS_SCALE;
  float maxTraceDist = shadowRad * 1.75;
  if (distHit < 0.05 || distHit > maxTraceDist) return 0.0;
  vec2 dir = toHit / max(distHit, 1e-4);

  int mapX = int(floor(torchPos.x));
  int mapY = int(floor(torchPos.y));
  int torchCellX = mapX;
  int torchCellY = mapY;
  int endX = int(floor(hitXY.x));
  int endY = int(floor(hitXY.y));
  float invDx = abs(dir.x) < 1e-4 ? 1e4 : abs(1.0 / dir.x);
  float invDy = abs(dir.y) < 1e-4 ? 1e4 : abs(1.0 / dir.y);
  int stepX = dir.x < 0.0 ? -1 : 1;
  int stepY = dir.y < 0.0 ? -1 : 1;
  float sideDistX = (stepX == -1 ? (torchPos.x - float(mapX)) : (float(mapX + 1) - torchPos.x)) * invDx;
  float sideDistY = (stepY == -1 ? (torchPos.y - float(mapY)) : (float(mapY + 1) - torchPos.y)) * invDy;
  float shadow = 0.0;

  for (int s = 0; s < SHADOW_DDA_STEPS; s++) {
    float nextT = min(sideDistX, sideDistY);
    if (nextT >= distHit - 0.02) break;
    if (sideDistX < sideDistY) {
      sideDistX += invDx;
      mapX += stepX;
    } else {
      sideDistY += invDy;
      mapY += stepY;
    }
    if (!inBounds(mapX, mapY)) break;
    if (mapX == torchCellX && mapY == torchCellY) continue;
    if (mapX == endX && mapY == endY) break;
    vec4 cell = fetchCell(mapX, mapY);
    if (!isCasterCell(cell)) continue;
    if (cell.a >= 0.999) return 1.0;
    vec2 center = vec2(float(mapX) + 0.5, float(mapY) + 0.5);
    float radius = casterRadiusFromCell(cell);
    vec2 toCenter = center - torchPos;
    float proj = dot(toCenter, dir);
    float perp = length(toCenter - dir * proj);
    if (perp > radius + 0.05) continue;
    float localShadow = clamp(shadowStrengthFromCaster(hitXY, center, radius, torchPos, shadowRad), 0.0, 1.0);
    shadow += localShadow * (1.0 - shadow);
    if (shadow >= 0.995) return shadow;
  }
  return clamp(shadow, 0.0, 1.0);
}

// Half-Lambert torch lighting so attached walls / sides still receive light
float accumulateTorchLit(vec3 worldPos, vec3 normal, out float dirWeight, out float dirStrength) {
  float total = 0.0;
  torchChromatic = vec3(0.0);
  float ndotlSum = 0.0;
  float sumStrength = 0.0;
  const float TORCH_AMBIENT = 0.35;
  for (int i = 0; i < MAX_TORCH; i++) {
    if (i >= u_torchCount) break;
    vec3 toL = u_torchPos[i] - worldPos;
    float dist = length(toL);
    float lightRad = u_torchRadius[i] * u_torchRadiusScale;
    float shadowRad = lightRad * SHADOW_OCCLUSION_RADIUS_SCALE;
    float maxTraceDist = shadowRad * 1.75;
    if (dist >= maxTraceDist) continue;
    vec3 L = toL / max(dist, 1e-4);
    float ndotl_raw = dot(L, normal);
    float ndotl = ndotl_raw * 0.5 + 0.5;   // half-Lambert for fill
    ndotl = max(0.0, ndotl);
    float normDist = dist / max(lightRad, 1e-4);
    float rawStrength = torchLightFalloff(normDist) * u_torchIntensity[i];
    if (rawStrength <= 0.001) continue;
    float shadowFactor = torchShadowFactor(worldPos.xy, u_torchPos[i].xy, lightRad);
    float shadowMul = (shadowFactor > 0.98)
      ? 0.0
      : (1.0 - clamp(shadowFactor * SHADOW_DARKEN, 0.0, SHADOW_DARKEN));
    float atten = rawStrength * shadowMul;
    float contribution = (TORCH_AMBIENT + ndotl * (1.0 - TORCH_AMBIENT)) * atten;
    total += contribution;
    torchChromatic += u_torchColor[i] * contribution;
    sumStrength += rawStrength;
    ndotlSum += max(0.0, ndotl_raw) * rawStrength;
  }
  dirStrength = sumStrength;
  dirWeight = (sumStrength > 1e-4) ? (ndotlSum / sumStrength) : 0.0;
  torchChromatic = total > 0.0001 ? torchChromatic / total : TORCH_COLOR;
  return total;
}

void main() {
  // Depth from world position (raycast depth buffer compatibility)
  float forward = dot(v_worldPos.xy - u_camPos, u_camDir);
  float depth = saturate((forward + u_depthBias) / max(u_depthFarDepth, 1e-3));
  gl_FragDepth = depth;
  if (u_retroInk > 0.5) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  // Ordinary unlit artwork retains its original behavior. Retro voxels continue
  // through the same light accumulation, occlusion and material ramp as Modern.
  if (u_unlit > 0.5 && u_unlit < 1.5) {
    vec3 paint = v_color;
    if(u_skylineGlow>0.5){
      float radius=max(abs(v_skylineUV.x),abs(v_skylineUV.y));
      float halo=1.0-smoothstep(v_skylineCore*0.7,1.0,radius);
      float core=1.0-smoothstep(v_skylineCore*0.65,v_skylineCore,radius);
      outColor=vec4(paint,clamp(core+halo*0.28,0.0,1.0));return;
    }
    outColor = vec4(paint, 1.0);
    return;
  }

  vec3 N = normalize(v_normal);

  // Torch contribution (kept separate so bright sides can still get a boost).
  float dirWeight = 0.0;
  float dirStrength = 0.0;
  float torch = accumulateTorchLit(v_worldPos, N, dirWeight, dirStrength);
  float torchLight = torch * u_torchLightScale;
  // Opaque albedo has finite exposure, even when many city lamps overlap.
  torchLight = 1.5 * (1.0 - exp(-max(0.0, torchLight) / 1.5));
  float ndotl = clamp(dirWeight, 0.0, 1.0);
  float baseLight = 0.15 + ndotl * u_lightIntensity * max(0.2, clamp(dirStrength, 0.0, 1.0));

  // Gradiated tone ramp (smoother than the posterized 3-tone look).
  float lit = baseLight + torchLight;
  float t = clamp(lit, 0.0, 2.0);
  float contrast = mix(1.0, 2.65, u_shadowStrength);
  t = pow(t / 2.0, contrast) * 2.0;
  t = t / (1.0 + 0.35 * t);
  float steps = mix(6.0, 3.0, u_shadowStrength);
  float tPoster = floor(t * steps) / steps;
  float tMix = mix(t, tPoster, u_shadowStrength);
  vec3 shadowCol = mix(u_toneShadow, u_toneShadow * 0.4, u_shadowStrength);
  vec3 ramp = mix(shadowCol, u_toneMid, smoothstep(0.0, 0.6, tMix));
  float highlightBoost = mix(1.0, 1.6, u_highlightBoost);
  float hi1 = saturate(smoothstep(0.35, 1.2, tMix) * highlightBoost);
  float hi2 = saturate(smoothstep(1.0, 2.0, tMix) * highlightBoost);
  ramp = mix(ramp, u_toneHighlight, hi1);
  ramp = mix(ramp, u_toneHighlight * torchChromatic, hi2);

  /*
  // Posterize light gently (controls "banding" on low-poly cylinders)
  float steps = max(1.0, u_toonSteps);
  float t = saturate(light);
  t = floor(t * steps) / steps;

  // 3-tone ramp using the posterized 't' (keeps your stylized look without harsh seams)
  vec3 ramp;
  if (t < 0.45) {
    float k = saturate(t / 0.45);
    ramp = mix(u_toneShadow, u_toneMid, k);
  } else {
    float k = saturate((t - 0.45) / 0.55);
    ramp = mix(u_toneMid, u_toneHighlight, k);
  }
  */

  // Apply per-vertex color as albedo
  vec3 col = v_color * ramp;

  // Additive torch splash so it affects both shadowed and lit sides.
  vec3 torchTint = v_color * torchChromatic;
  float torchMix = saturate(torchLight * 0.5);
  col = mix(col, torchTint, torchMix);
  col += (vec3(1.0) - col) * torchChromatic * torchLight * 0.04;
  col = clamp(col, 0.0, 1.0);

  // Trace the finished Modern lighting; never illuminate a shadow independently.
  if (u_unlit > 2.5 && u_unlit < 3.5) col = clamp(v_color * clamp(dot(ramp, vec3(0.299, 0.587, 0.114)) + torchLight * 0.12, 0.65, 1.05), 0.0, 1.0);
  if (u_unlit > 3.5 && max(v_color.r,max(v_color.g,v_color.b)) > 0.65) col = v_color;
  if (u_unlit > 1.5 && u_unlit < 2.5) col = retroTrace(col, v_worldPos, N);
  outColor = vec4(col, 1.0);
}`;

this.reportStartupStage('sprite-program-start');
this.spriteProgram = createProgram(gl, spriteVs, spriteFs);
      if (!this.spriteProgram) return false;
      this.reportStartupStage('sprite-program-ready');
      this.spriteAttribs = {
        pos: gl.getAttribLocation(this.spriteProgram, 'a_pos'),
        uv: gl.getAttribLocation(this.spriteProgram, 'a_uv'),
        depth: gl.getAttribLocation(this.spriteProgram, 'a_depth')
      };
      this.spriteUniforms = {
        tex: gl.getUniformLocation(this.spriteProgram, 'u_tex'),
        tint: gl.getUniformLocation(this.spriteProgram, 'u_tint'),
        lightDir: gl.getUniformLocation(this.spriteProgram, 'u_lightDir'),
        lightElev: gl.getUniformLocation(this.spriteProgram, 'u_lightElev'),
        lightIntensity: gl.getUniformLocation(this.spriteProgram, 'u_lightIntensity'),
        fullbright: gl.getUniformLocation(this.spriteProgram, 'u_fullbright'),
        profile: gl.getUniformLocation(this.spriteProgram, 'u_profile'),
        depthAmount: gl.getUniformLocation(this.spriteProgram, 'u_depthAmount'),
        spritePos: gl.getUniformLocation(this.spriteProgram, 'u_spritePos'),
        spriteHeight: gl.getUniformLocation(this.spriteProgram, 'u_spriteHeight'),
        spriteVFlip: gl.getUniformLocation(this.spriteProgram, 'u_spriteVFlip'),
        depthShadeScale: gl.getUniformLocation(this.spriteProgram, 'u_depthShadeScale'),
        haloMode: gl.getUniformLocation(this.spriteProgram, 'u_haloMode'),
        haloDepthSpan: gl.getUniformLocation(this.spriteProgram, 'u_haloDepthSpan'),
        haloCapMin: gl.getUniformLocation(this.spriteProgram, 'u_haloCapMin'),
        haloClipDir: gl.getUniformLocation(this.spriteProgram, 'u_haloClipDir'),
        haloClipSpan: gl.getUniformLocation(this.spriteProgram, 'u_haloClipSpan'),
        shadowStrength: gl.getUniformLocation(this.spriteProgram, 'u_shadowStrength'),
        alphaCut: gl.getUniformLocation(this.spriteProgram, 'u_alphaCut'),
        groundShadowProjection: gl.getUniformLocation(this.spriteProgram, 'u_groundShadowProjection'),
        torchCount: gl.getUniformLocation(this.spriteProgram, 'u_torchCount'),
        torchPos: gl.getUniformLocation(this.spriteProgram, 'u_torchPos[0]'),
        torchRadius: gl.getUniformLocation(this.spriteProgram, 'u_torchRadius[0]'),
        torchIntensity: gl.getUniformLocation(this.spriteProgram, 'u_torchIntensity[0]'),
        torchColor: gl.getUniformLocation(this.spriteProgram, 'u_torchColor[0]'),
        emissive: gl.getUniformLocation(this.spriteProgram, 'u_emissive')
      };
      this.spriteBuffer = gl.createBuffer();

      this.reportStartupStage('voxel-program-start');
      this.voxelProgram = createProgram(gl, voxelVs, voxelFs);
      this.reportStartupStage(this.voxelProgram ? 'voxel-program-ready' : 'voxel-program-failed');
      if (this.voxelProgram) {
        this.voxelAttribs = {
          pos: gl.getAttribLocation(this.voxelProgram, 'a_pos'),
          norm: gl.getAttribLocation(this.voxelProgram, 'a_norm'),
          color: gl.getAttribLocation(this.voxelProgram, 'a_color')
        };
        this.voxelUniforms = {
          resolution: gl.getUniformLocation(this.voxelProgram, 'u_resolution'),
          camPos: gl.getUniformLocation(this.voxelProgram, 'u_camPos'),
          camDir: gl.getUniformLocation(this.voxelProgram, 'u_camDir'),
          plane: gl.getUniformLocation(this.voxelProgram, 'u_plane'),
          focalLength: gl.getUniformLocation(this.voxelProgram, 'u_focalLength'),
          eyeZ: gl.getUniformLocation(this.voxelProgram, 'u_eyeZ'),
          viewShift: gl.getUniformLocation(this.voxelProgram, 'u_viewShift'),
          depthFarDepth: gl.getUniformLocation(this.voxelProgram, 'u_depthFarDepth'),
          depthShadeScale: gl.getUniformLocation(this.voxelProgram, 'u_depthShadeScale'),
          depthBias: gl.getUniformLocation(this.voxelProgram, 'u_depthBias'),
          shadowStrength: gl.getUniformLocation(this.voxelProgram, 'u_shadowStrength'),
          highlightBoost: gl.getUniformLocation(this.voxelProgram, 'u_highlightBoost'),
          torchLightScale: gl.getUniformLocation(this.voxelProgram, 'u_torchLightScale'),
          cells: gl.getUniformLocation(this.voxelProgram, 'u_cells'),
          gridSize: gl.getUniformLocation(this.voxelProgram, 'u_gridSize'),
          flipY: gl.getUniformLocation(this.voxelProgram, 'u_flipY'),
          modelPos: gl.getUniformLocation(this.voxelProgram, 'u_modelPos'),
          modelScale: gl.getUniformLocation(this.voxelProgram, 'u_modelScale'),
          lightDir: gl.getUniformLocation(this.voxelProgram, 'u_lightDir'),
          lightElev: gl.getUniformLocation(this.voxelProgram, 'u_lightElev'),
          lightIntensity: gl.getUniformLocation(this.voxelProgram, 'u_lightIntensity'),
          torchRadiusScale: gl.getUniformLocation(this.voxelProgram, 'u_torchRadiusScale'),
          torchCount: gl.getUniformLocation(this.voxelProgram, 'u_torchCount'),
          torchPos: gl.getUniformLocation(this.voxelProgram, 'u_torchPos[0]'),
          torchRadius: gl.getUniformLocation(this.voxelProgram, 'u_torchRadius[0]'),
          torchIntensity: gl.getUniformLocation(this.voxelProgram, 'u_torchIntensity[0]'),
          torchColor: gl.getUniformLocation(this.voxelProgram, 'u_torchColor[0]'),
          toneShadow: gl.getUniformLocation(this.voxelProgram, 'u_toneShadow'),
          toneMid: gl.getUniformLocation(this.voxelProgram, 'u_toneMid'),
          toneHighlight: gl.getUniformLocation(this.voxelProgram, 'u_toneHighlight'),
          unlit: gl.getUniformLocation(this.voxelProgram, 'u_unlit'),
          retroSurface: gl.getUniformLocation(this.voxelProgram, 'u_retroSurface'),
          retroInk: gl.getUniformLocation(this.voxelProgram, 'u_retroInk'),
          skylineGlow: gl.getUniformLocation(this.voxelProgram, 'u_skylineGlow'),
          toonSteps: gl.getUniformLocation(this.voxelProgram, 'u_toonSteps'),
        };
      } else {
        console.warn('Voxel shader compile failed; continuing without voxel meshes.');
      }

      if (!this.miniCanvas) {
        this.miniCanvas = document.createElement('canvas');
        this.miniCanvas.style.position = 'absolute';
        this.miniCanvas.style.left = '0';
        this.miniCanvas.style.top = '0';
        this.miniCanvas.style.pointerEvents = 'none';
        this.miniCtx = this.miniCanvas.getContext('2d');
      }
      if (!this.pendingViewport && this.miniCanvas.parentNode !== container) container.appendChild(this.miniCanvas);

      this.reportStartupStage('initialization-ready');
      return true;
    },

    rebuildDungeonTextures(dungeon, textures) {
      if (!dungeon || !textures || !this.gl) return;
      if (window.RetroGraphics?.fullbright?.() && window.RetroGraphics.prepareImage) {
        const groundKind = window.RetroGraphics.environment(dungeon).wasteland ? 'wasteland' : 'surface';
        textures = Object.fromEntries(Object.entries(textures).map(([name, image]) => [name,
          name === 'torch' || name === 'pillar' || name.startsWith('custom_') ? image :
            window.RetroGraphics.prepareImage(image, dungeon.tiles?.[name]?.surfaceOnly?'surface':name === 'floor' ? groundKind : /ceiling|roof/.test(name) ? 'ceiling' : 'wall', dungeon.tiles?.[name]?.spriteSpec?.material || 'stone')]));
        for (const name of ['wall', 'floor']) if (!isTextureReady(textures[name]) && window.RetroGraphics.makeSurface) {
          textures[name] = window.RetroGraphics.makeSurface(name === 'floor' && groundKind === 'wasteland' ? groundKind : name, dungeon.visualStyle?.palette,
            dungeon.tiles?.[name]?.spriteSpec?.material);
        }
      }
      const key = dungeon.geoKey || dungeon._meta?.id || 'default';
      const floorReady = isTextureReady(textures.floor);
      const textureState = Object.keys(textures).filter(name => name === 'floor' ||
        (name !== 'torch' && name !== 'pillar' && !name.startsWith('custom_'))).sort().map(name => {
          const image = textures[name];
          return [name, image, isTextureReady(image), image?.currentSrc || image?.src || '',
            image?.naturalWidth || 0, image?.naturalHeight || 0, image?._revision || 0];
        });
      const previousTextures = this._atlasTextureState;
      const textureChanged = !previousTextures || previousTextures.length !== textureState.length ||
        textureState.some((entry, index) => entry.some((value, field) => value !== previousTextures[index]?.[field]));
      const atlasCandidate = textureChanged ? buildAtlas(textures) : this._atlasCandidate;
      this._atlasTextureState = textureState;
      this._atlasCandidate = atlasCandidate;
      if (textureChanged) this.sceneTextureRevision = (this.sceneTextureRevision || 0) + 1;
      const atlasReady = !!(atlasCandidate && atlasCandidate.canvas);
      const atlasKey = atlasReady
        ? Object.keys(atlasCandidate.map || {}).sort().join('|')
        : 'none';
      const paletteKey = JSON.stringify(dungeon.visualStyle?.palette || {});
      const geometryStamp = dungeon._geometryStamp || dungeon._meta?.geometryStamp || 'unstamped';
      const dungeonObjectChanged = this.dungeonObject !== dungeon;
      const geometryChanged = this.dungeonGeometryStamp !== geometryStamp;
      const needsVoxelReset = (dungeonObjectChanged || geometryChanged || this.dungeonKey !== key || this.voxelPaletteKey !== paletteKey);
      if (needsVoxelReset) {
        const skylineIdentity=key+':'+(dungeon.generation?.runId||window.dungeonRunId||'');
        if(this.citySkylineIdentity!==skylineIdentity){this.clearCitySkylineMeshes();this.citySkylineIdentity=skylineIdentity;}
        for(const record of Object.values(this.voxelMeshes))for(const part of record.passes||[record]){
          this.gl.deleteBuffer(part.vbo);this.gl.deleteBuffer(part.ibo);
        }
        if(dungeonObjectChanged) {
          for(const record of this.surfaceArtMeshes?.values()||[]){this.gl.deleteBuffer(record.vbo);this.gl.deleteBuffer(record.ibo);}
          this.surfaceArtMeshes=new Map();
        }
        this.voxelMeshes = {};
        this._adoptAdjacentRoom(dungeon);
        this.voxelPaletteKey = paletteKey;
        this._cancelVoxelPrewarmJob();
        const webgpuRenderer = window.webgpuDungeonRenderer;
        if (webgpuRenderer && typeof webgpuRenderer.clearVoxelMeshCache === 'function') {
          webgpuRenderer.clearVoxelMeshCache();
        }
      }
      if (
        this.dungeonObject === dungeon &&
        this.dungeonKey === key &&
        this.dungeonGeometryStamp === geometryStamp &&
        this.atlasReady === atlasReady &&
        this.atlasKey === atlasKey &&
        this.floorTexReady === floorReady &&
        !textureChanged
      ) {
        return;
      }

      const cells = dungeon.cells || {};
      let minH = Infinity;
      let maxH = -Infinity;
      let minFloor = Infinity;
      for (const cell of Object.values(cells)) {
        if (!cell) continue;
        const fh = typeof cell.floorHeight === 'number' ? cell.floorHeight : 0;
        const ch = typeof cell.ceilHeight === 'number' ? cell.ceilHeight : fh + 2;
        minH = Math.min(minH, fh, ch);
        maxH = Math.max(maxH, fh, ch);
        minFloor = Math.min(minFloor, fh);
      }
      if (!Number.isFinite(minH)) minH = 0;
      if (!Number.isFinite(maxH)) maxH = minH + 2;
      const range = Math.max(0.001, maxH - minH);
      this.heightMin = minH;
      this.heightRange = range;
      this.minFloor = Number.isFinite(minFloor) ? minFloor : 0;

      let layoutW = dungeon.layout?.width || 0;
      let layoutH = dungeon.layout?.height || 0;
      let maxX = -1;
      let maxY = -1;
      for (const keyStr of Object.keys(cells)) {
        const comma = keyStr.indexOf(',');
        if (comma <= 0) continue;
        const x = Number(keyStr.slice(0, comma));
        const y = Number(keyStr.slice(comma + 1));
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      if (maxX >= 0) layoutW = Math.max(layoutW, maxX + 1);
      if (maxY >= 0) layoutH = Math.max(layoutH, maxY + 1);
      if (layoutW <= 0) layoutW = 1;
      if (layoutH <= 0) layoutH = 1;
      if (window.DEBUG_WEBGL_LAYOUT) {
        const logKey = `${key}:${layoutW}x${layoutH}:${maxX},${maxY}`;
        if (this._lastLayoutLogKey !== logKey) {
          this._lastLayoutLogKey = logKey;
          console.log('[WebGL] layout bounds', {
            key,
            layoutW,
            layoutH,
            maxCellX: maxX,
            maxCellY: maxY
          });
        }
      }
      this.gridW = layoutW;
      this.gridH = layoutH;

      const atlas = atlasCandidate || { canvas: null, cols: 1, rows: 1, map: {} };
      if (atlas && atlas.canvas) {
        this.atlasInfo = atlas;
      } else {
        this.atlasInfo = { canvas: null, cols: 1, rows: 1, map: {} };
      }
      const wallDefault = this.atlasInfo.map.wall ?? 0;
      const data = new Uint8Array(layoutW * layoutH * 4);
      this.hasRoofs = Object.values(cells).some(cell => !!cell.roof);
      this.hasStructures = !!dungeon.sceneStructures?.length;
      const wallFallback = new Uint8Array([60, 45, 30, 255]);
      const floorFallback = new Uint8Array([34, 0, 0, 255]);

      for (let y = 0; y < layoutH; y++) {
        for (let x = 0; x < layoutW; x++) {
          const idx = (y * layoutW + x) * 4;
          const cell = cells[`${x},${y}`] || {};
          const tile = cell.tile || 'floor';

          // Only solid doors should block rays. If door metadata is missing, treat as OPEN.
          const isDoorClosed = (tile === 'door') && (cell?.door?.isOpen === false);

          const isSolid =
            tile === 'wall' ||
            tile === 'torch' ||
            isDoorClosed;
          const hasVoxelSpec = !!dungeon.tiles?.[tile]?.spriteSpec;
          const isObstacle = tile === 'pillar'
            || (typeof tile === 'string' && tile.startsWith('custom_'))
            || hasVoxelSpec;

          // Torch uses wall art. Doors can also fall back to wall art if you don't have a door atlas entry.
          const tileName = cell.wallSurface || ((tile === 'torch' || tile === 'door') ? 'wall' : tile);

          const tileId = isSolid
            ? (this.atlasInfo.map[tileName] ?? wallDefault)
            : wallDefault;

          const floorH = (typeof cell.floorHeight === 'number') ? cell.floorHeight : 0;
          const ceilH  = (typeof cell.ceilHeight  === 'number') ? cell.ceilHeight  : floorH + 2;

          const fh = Math.max(0, Math.min(255, Math.round(((floorH - minH) / range) * 255)));
          const ch = Math.max(0, Math.min(255, Math.round(((ceilH  - minH) / range) * 255)));

          const surfaceId=this.atlasInfo.map[cell.floorSurface];
          // Passable cells use their otherwise unused R byte for an optional floor-atlas index + 1.
          data[idx]     = isSolid?tileId:Number.isInteger(surfaceId)&&surfaceId<254?surfaceId+1:0;
          data[idx + 1] = fh;
          data[idx + 2] = ch;
          let obstacleRadius = 0;
          if (isObstacle) {
            const spec = dungeon.tiles?.[tile]?.spriteSpec || {};
            obstacleRadius = getObstacleCollisionRadius(tile, spec);
          }
          data[idx + 3] = isSolid
            ? 255
            : (isObstacle ? Math.max(1, Math.min(254, Math.round(obstacleRadius * 255))) : 0);
        }
      }

      const gl = this.gl;
      this.uploadDungeonCells(data, layoutW, layoutH, 'room');
      gl.activeTexture(gl.TEXTURE0);

      if (this.atlasInfo.canvas) {
        gl.bindTexture(gl.TEXTURE_2D, this.wallAtlasTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlasInfo.canvas);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.wallAtlasTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, wallFallback);
      }

      const floorImg = textures.floor;
      if (floorReady) {
        gl.bindTexture(gl.TEXTURE_2D, this.floorTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, floorImg);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.floorTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, floorFallback);
      }

      this.dungeonKey = key;
      if (dungeonObjectChanged || geometryChanged) {
        this.sceneObjectRevision = (this.sceneObjectRevision || 0) + 1;
      }
      this.dungeonObject = dungeon;
      this.dungeonGeometryStamp = geometryStamp;
      this.atlasReady = atlasReady;
      this.atlasKey = atlasKey;
      this.floorTexReady = floorReady;
      this.sceneResourceVersion = [
        key,
        geometryStamp,
        `rev:${this.sceneObjectRevision || 0}`,
        `textures:${this.sceneTextureRevision || 0}`,
        atlasKey,
        floorReady ? 'floor:ready' : 'floor:fallback',
        `${layoutW}x${layoutH}`,
        `${minH}:${range}`
      ].join('|');
      this.sceneCellData = data;
      this.sceneWallAtlasSource = this.atlasInfo.canvas || null;
      this.sceneFloorSource = floorReady ? floorImg : null;
      this.sceneWallFallback = wallFallback;
      this.sceneFloorFallback = floorFallback;
      if (needsVoxelReset) {
        this._scheduleVoxelPrewarm(dungeon, key);
      }
    },

    // ---- Character billboards (Doom-style) -------------------------------------------------------------
    // Picks the view (front, or back when the actor walks away from the camera), the walk frame, and returns
    // a cached GL texture of the procedural billboard plus its world size / foot inset.
    // Pick front / threeQuarter / side / back from camera↔actor yaw (with hysteresis so views don't flicker).
    _pickActorBillboardView(actor, wx, wy, camX, camY, now) {
      const api = window.ProceduralCharacters;
      const spec = this._getActorWorldSpec(actor);
      const motion = window.CharacterMotion3D;
      if (motion && !this._billboardMotion3D) this._billboardMotion3D = motion.createController();
      const dungeon = window.currentDungeon;
      const scope = [window.dungeonRunId || '', dungeon?.geoKey || this._getCurrentRoomKey(), dungeon?._geometryStamp || ''].join('|');
      return this._billboardMotion3D?.sample(actor?.name || 'actor', {
        scope, x: wx, y: wy, camX, camY, now, paused: !!window.gamePaused,
        supportsBack: !(api?.supportsBackView && spec && !api.supportsBackView(spec))
      }) || { view: 'front', facing: 1, frame: 0, heightScale: 1, upperShift: 0, moving: false };
    },

    _getCharacterBillboard(actor, wx, wy, camX, camY, now) {
      const api = window.ProceduralCharacters;
      const spec = this._getActorWorldSpec(actor);
      if (!api || typeof api.renderBillboardPixels !== 'function' || !spec || spec.kind !== 'procedural' || !this.gl) return null;
      const pick = this._pickActorBillboardView(actor, wx, wy, camX, camY, now);
      const view = pick.view;
      const facing = pick.facing === -1 ? -1 : 1;
      // The combat-map clock must not animate a stationary 3D billboard.
      const down = window.DungeonInhabitants?.isDown(actor);
      const frame = down ? 0 : pick.frame;
      // Action poses (attack / pain / death / idle breathing) from combat cues; anything unknown falls back to walk.
      let action = 'walk', animFrame = frame;
      try {
        const act = typeof api.supportsActionPoses === 'function' && api.supportsActionPoses(spec)
          ? window.CharacterMotion3D?.actionFor?.(actor?.name, now, { moving: !!pick.moving, down: !!down }) : null;
        if (act && ['idle', 'attack', 'pain', 'death'].includes(act.action) && Number.isFinite(act.frame)) { action = act.action; animFrame = Math.max(0, Math.min(3, act.frame | 0)); }
      } catch (e) { action = 'walk'; animFrame = frame; }
      const posed = action === 'death';
      const retro = window.RetroGraphics?.fullbright?.();
      const bbRev = Number.isFinite(window.CHARACTER_BILLBOARD_REV) ? window.CHARACTER_BILLBOARD_REV : 0;
      // Cache by facing (drawn art), never by bitmap-mirror — keeps weapon on the same hand
      const key = [spec.key, animFrame, view, facing > 0 ? 'r' : 'l', 'v41', bbRev, down ? 'down' : 'standing', action, retro ? 'retro-world' : 'world'].join('|');
      this._billboardTexCache = this._billboardTexCache || new Map();
      let entry = this._billboardTexCache.get(key);
      if (!entry) {
        const renderPixels = (f, a) => {
          const original = api.renderBillboardPixels(spec, { frame: f, view, facing, action: a || 'walk' });
          return retro ? window.RetroGraphics?.worldCharacterPixels?.(original, actor, spec) || original : original;
        };
        const original = renderPixels(animFrame, action);
        const pix = down && !posed ? window.CombatLifeUi?.laidDownPixels(original) || original : original;
        if (!pix || !pix.bounds) return null;
        const data = new Uint8Array(pix.data.buffer, pix.data.byteOffset, pix.data.byteLength);
        const gl = this.gl;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, retro ? gl.NEAREST : gl.LINEAR_MIPMAP_NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pix.w, pix.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        if (!retro) try { gl.generateMipmap(gl.TEXTURE_2D); } catch (e) { gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); }
        const ws = Number.isFinite(spec.worldScale) ? Math.max(0.55, Math.min(1.7, spec.worldScale)) : 1;
        const idle = animFrame === 0 && action === 'walk' ? original : renderPixels(0, 'walk');
        const stature = api.humanoidWorldStature?.(spec);
        const bodyFraction = (idle?.bodyHeight || (idle?.bounds?.maxY - idle?.bounds?.minY + 1)) / idle?.h;
        // Measure the body, not transparent headroom, wings or a raised weapon.
        // Use the idle measurement for every frame so walking cannot change size.
        const worldHeight = stature > 0 && bodyFraction > 0 ? stature / bodyFraction : 1.22 * ws;
        // Anchor all walking poses to the same idle soles, not frame-specific padding.
        const footKey = [spec.key, view, facing, 'v41', bbRev, retro ? 'retro-world' : 'world'].join('|');
        this._billboardFootInsets = this._billboardFootInsets || new Map();
        let footInset = this._billboardFootInsets.get(footKey);
        if (!Number.isFinite(footInset)) {
          const rawInset = idle?.bounds ? (idle.h - 1 - idle.bounds.maxY) / idle.h : 0;
          footInset = Math.max(0, Math.min(0.08, rawInset));
          if (this._billboardFootInsets.size >= 256) this._billboardFootInsets.delete(this._billboardFootInsets.keys().next().value);
          this._billboardFootInsets.set(footKey, footInset);
        }
        entry = { tex, worldHeight, footInset: down && !posed ? 0 : footInset, view, facing, action, pixels: pix };
        if (this._billboardTexCache.size >= 256) {
          const oldKey = this._billboardTexCache.keys().next().value;
          const old = this._billboardTexCache.get(oldKey);
          try { gl.deleteTexture(old.tex); } catch (e) { /* ignore */ }
          this._billboardTexCache.delete(oldKey);
        }
        this._billboardTexCache.set(key, entry);
      }
      return { ...entry, motion: pick };
    },

    _getRenderedFloorHeight(dungeon, x, y) {
      const cellX = Math.floor(x), cellY = Math.floor(y);
      const floor = dungeon.cells?.[`${cellX},${cellY}`]?.floorHeight;
      const fallback = Number.isFinite(floor) ? floor : 0;
      const index = (cellY * this.gridW + cellX) * 4 + 1;
      // The height texture is quantized. Small loot must rest on that same surface,
      // not the unrounded CPU floor that can lie beneath it in large outdoor rooms.
      if (this.dungeonObject !== dungeon || cellX < 0 || cellY < 0 || cellX >= this.gridW || cellY >= this.gridH ||
          !this.sceneCellData || index >= this.sceneCellData.length || !Number.isFinite(this.heightMin) ||
          !Number.isFinite(this.heightRange) || this.heightRange <= 0) return fallback;
      return this.heightMin + this.sceneCellData[index] / 255 * this.heightRange;
    },

    _getItemBaseZ(dungeon, obj, billboard, now) {
      const floor = this._getRenderedFloorHeight(dungeon, obj.x + 0.5, obj.y + 0.5);
      const bob = billboard.glow ? 0.04 + 0.03 * Math.sin(now / 420 + obj.x * 1.7 + obj.y) : 0;
      return floor + 0.02 + bob - billboard.footInset * billboard.worldHeight;
    },

    // Loose loot retains its existing item art and exact silhouette.
    _getItemBillboard(obj) {
      const api = window.SceneItems;
      if (!api || !this.gl) return null;
      const retro = !!window.RetroGraphics?.fullbright?.();
      const key = JSON.stringify([obj.name, obj.type, obj.magic, obj.assembly, retro]);
      this._itemTexCache = this._itemTexCache || new Map();
      let entry = this._itemTexCache.get(key);
      if (entry) return entry;
      let pix = api.renderItemPixels(obj, { scale: 2, world: true });
      if (retro) pix = window.RetroGraphics.treasurePixels(pix);
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pix.w, pix.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pix.data.buffer, pix.data.byteOffset, pix.data.byteLength));
      entry = { tex, worldHeight: api.worldHeight(0), footInset: pix.footInset, glow: !!pix.glow, pixels: pix };
      this._itemTexCache.set(key, entry);
      return entry;
    },

    _drawCharacterBillboard(spr, width, height, lighting, depthShadeScale) {
      const gl = this.gl;
      if (!spr.actorTex) return;
      const x0 = (spr.drawLeft / width) * 2 - 1, x1 = (spr.drawRight / width) * 2 - 1;
      const y0 = 1 - (spr.drawEndY / height) * 2, y1 = 1 - (spr.drawStartY / height) * 2;
      const upperShift = Number.isFinite(spr.upperShift) ? spr.upperShift / width * 2 : 0;
      const verts = new Float32Array([
        x0, y0, 0, 1, spr.depth,
        x1, y0, 1, 1, spr.depth,
        x0 + upperShift, y1, 0, 0, spr.depth,
        x1 + upperShift, y1, 1, 0, spr.depth
      ]);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, spr.actorTex);
      gl.uniform1i(this.spriteUniforms.tex, 0);
      gl.uniform2f(this.spriteUniforms.lightDir, lighting.dirX, lighting.dirY);
      gl.uniform1f(this.spriteUniforms.lightElev, lighting.elevation);
      gl.uniform1f(this.spriteUniforms.lightIntensity, lighting.intensity);
      gl.uniform1f(this.spriteUniforms.profile, 1.0);       // rounded normal across the width: soft form shading
      gl.uniform1f(this.spriteUniforms.depthAmount, 0.55);
      gl.uniform3f(this.spriteUniforms.spritePos, spr.lightX, spr.lightY, spr.baseZ);
      gl.uniform1f(this.spriteUniforms.spriteHeight, spr.worldHeight);
      gl.uniform1f(this.spriteUniforms.spriteVFlip, 1.0);   // v = 0 is the top of the figure
      if (this.spriteUniforms.depthShadeScale) gl.uniform1f(this.spriteUniforms.depthShadeScale, depthShadeScale);
      if (this.spriteUniforms.alphaCut) gl.uniform1f(this.spriteUniforms.alphaCut, 0.5);
      gl.uniform4f(this.spriteUniforms.tint, 1.0, 1.0, 1.0, 1.0);
      const vividRetro=!!window.RetroGraphics?.fullbright?.();
      if(vividRetro&&this.spriteUniforms.fullbright)gl.uniform1f(this.spriteUniforms.fullbright,2);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if(vividRetro&&this.spriteUniforms.fullbright)gl.uniform1f(this.spriteUniforms.fullbright,1);
      if (this.spriteUniforms.alphaCut) gl.uniform1f(this.spriteUniforms.alphaCut, 0.01);
    },

    _retroSurfaceKind(tileName, spec = {}, role = '') {
      if (spec.voxelShape?.startsWith('puzzle_') || spec.inscription) return 0;
      const label = role + ' ' + tileName + ' ' + (spec.voxelShape || '');
      if (/pillar|column|gothic_pier|pediment/i.test(label)) return 1;
      if (/tree|branch|trunk|stump|oak|pine|willow|cypress/i.test(label)) return 0;
      return /ceiling|roof|vault|dome|coffer|eave|lintel|drum|rafter|truss/i.test(label) ? 2 : 4;
    },

    getSpriteTexture(img) {
      if (!img || !img.complete || img.naturalWidth === 0) return null;
      const key = img.src || img._webglKey || `${img.naturalWidth}x${img.naturalHeight}`;
      if (this.spriteTexCache[key]) return this.spriteTexCache[key];
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      this.spriteTexCache[key] = tex;
      if (key.startsWith('c64-art-')) {
        this._retroPropTextureKeys = this._retroPropTextureKeys || [];
        this._retroPropTextureKeys.push(key);
        if (this._retroPropTextureKeys.length > 128) {
          const oldKey = this._retroPropTextureKeys.shift();
          gl.deleteTexture(this.spriteTexCache[oldKey]); delete this.spriteTexCache[oldKey];
        }
      }
      return tex;
    },

    buildHaloTexture() {
      if (this.haloTex || !this.gl) return;
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas._webglKey = 'legacy-halo-fx';
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(255, 210, 120, 1)');
      grad.addColorStop(0.4, 'rgba(255, 170, 60, 0.8)');
      grad.addColorStop(1, 'rgba(255, 140, 20, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      const gl = this.gl;
      this.haloTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.haloTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      this.haloTexSource = canvas;
    },

    buildBlobShadowTexture() {
      if (this.blobShadowTex || !this.gl) return;
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
      grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.28)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      const gl = this.gl;
      this.blobShadowTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.blobShadowTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    },

    buildFlameTexture() {
      if (this.flameTex || !this.gl) return;
      const w = 10;
      const h = 14;
      const canvas = document.createElement('canvas');
      canvas._webglKey = 'legacy-flame-fx';
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, w, h);
      for (let row = 0; row < h; row++) {
        const t = row / Math.max(1, h - 1);
        const rowW = Math.max(1, Math.round(w * (1 - t * 0.7)));
        const x0 = Math.floor((w - rowW) / 2);
        const r = 255;
        const g = Math.round(140 + (1 - t) * 80);
        const b = Math.round(40 + (1 - t) * 30);
        ctx.fillStyle = `rgba(${r},${g},${b},0.85)`;
        ctx.fillRect(x0, row, rowW, 1);
      }
      const coreY = Math.max(0, Math.min(h - 2, Math.floor(h * 0.35)));
      ctx.fillStyle = 'rgba(255,245,220,0.9)';
      ctx.fillRect(Math.floor(w / 2), coreY, 1, 1);
      ctx.fillRect(Math.floor(w / 2), coreY + 1, 1, 1);

      const gl = this.gl;
      this.flameTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.flameTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      this.flameTexSource = canvas;
    },



    ensureDebugCanvas(container, displayW, displayH) {
      if (!container) return null;
      if (!this.debugCanvas) {
        this.debugCanvas = document.createElement('canvas');
        this.debugCanvas.style.position = 'absolute';
        this.debugCanvas.style.left = '0';
        this.debugCanvas.style.top = '0';
        this.debugCanvas.style.pointerEvents = 'none';
        this.debugCanvas.style.zIndex = '5';
        this.debugCanvas.style.imageRendering = 'pixelated';
        this.debugCanvas.style.imageRendering = 'crisp-edges';
        if (!container.style.position) {
          container.style.position = 'relative';
        }
        container.appendChild(this.debugCanvas);
      }
      if (this.debugCanvas.width !== displayW || this.debugCanvas.height !== displayH) {
        this.debugCanvas.width = displayW;
        this.debugCanvas.height = displayH;
        this.debugCanvas.style.width = displayW + 'px';
        this.debugCanvas.style.height = displayH + 'px';
      }
      return this.debugCanvas.getContext('2d');
    },

    drawDebugOverlay(container, displayW, displayH, dungeon, playerX, playerY, camX, camY) {
      const ctx = this.ensureDebugCanvas(container, displayW, displayH);
      if (!ctx) return;
      ctx.clearRect(0, 0, displayW, displayH);

      const tileSize = 6;
      const radius = 6;
      const originX = 8;
      const originY = 8;

      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const wx = playerX + dx;
          const wy = playerY + dy;
          const cell = dungeon.cells?.[`${wx},${wy}`];
          let color = '#222222';
          if (cell) {
            const tile = cell.tile || 'floor';
            if (tile === 'wall' || tile === 'door' || tile === 'pillar' || tile === 'torch') {
              color = '#aa3030';
            } else {
              color = '#404040';
            }
          }
          const sx = originX + (dx + radius) * tileSize;
          const sy = originY + (dy + radius) * tileSize;
          ctx.fillStyle = color;
          ctx.fillRect(sx, sy, tileSize, tileSize);
        }
      }

      const pX = originX + radius * tileSize;
      const pY = originY + radius * tileSize;
      ctx.fillStyle = '#2fd14f';
      ctx.fillRect(pX + 1, pY + 1, tileSize - 2, tileSize - 2);

      const camTileX = Math.floor(camX);
      const camTileY = Math.floor(camY);
      const cdx = camTileX - playerX;
      const cdy = camTileY - playerY;
      if (Math.abs(cdx) <= radius && Math.abs(cdy) <= radius) {
        const cX = originX + (cdx + radius) * tileSize;
        const cY = originY + (cdy + radius) * tileSize;
        ctx.strokeStyle = '#3aa3ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(cX + 1, cY + 1, tileSize - 2, tileSize - 2);
      }

      ctx.fillStyle = '#cccccc';
      ctx.font = '12px monospace';
      ctx.fillText(`p:${playerX},${playerY}`, originX, originY + (radius * 2 + 2) * tileSize + 14);
      ctx.fillText(`c:${camTileX},${camTileY}`, originX, originY + (radius * 2 + 2) * tileSize + 28);
    },

    getCachedTorchLights(frame, targetX, targetY, radiusScale, hasLineOfSight, stats) {
      if (this._torchCacheDungeon !== frame.dungeon || this._torchCacheStamp !== frame.stamp) {
        this._torchCacheDungeon = frame.dungeon;
        this._torchCacheStamp = frame.stamp;
        this._torchVisibilityCache = new Map();
      }
      const cache = this._torchVisibilityCache;
      const key = `${frame.scope || 'world'}|${targetX},${targetY},${radiusScale}`;
      let entry = cache.get(key);
      if (!entry) {
        if (cache.size >= 4096) cache.delete(cache.keys().next().value);
        entry = { visibility: new Map(), membership: null, candidates: [] };
      } else {
        cache.delete(key);
        if (stats) stats.hits++;
      }
      cache.set(key, entry);
      if (entry.membership !== frame.membership) {
        entry.candidates = [];
        for (const light of frame.lights) {
          const dx = light.x - targetX, dy = light.y - targetY, distance = dx * dx + dy * dy;
          const radius = light.radius * radiusScale;
          if (distance > radius * radius) continue;
          const id = `${light.x},${light.y},${light.radius}`;
          let visible = entry.visibility.get(id);
          if (visible === undefined) {
            if (stats) stats.losTests++;
            visible = hasLineOfSight(light.x, light.y, targetX, targetY);
            entry.visibility.set(id, visible);
          }
          if (visible) entry.candidates.push({ id, dist2: distance });
        }
        // Membership can change as the player moves; retain only current light identities.
        for (const id of entry.visibility.keys()) if (!frame.byId.has(id)) entry.visibility.delete(id);
        entry.membership = frame.membership;
      }
      // Fresh light records carry this frame's flicker and camera tie-breaking order.
      return entry.candidates.map(candidate => ({ t: frame.byId.get(candidate.id), dist2: candidate.dist2 }))
        .sort((a, b) => a.dist2 - b.dist2 || a.t.order - b.t.order);
    },

    isVoxelBoxVisible(position, scale, camera) {
      if (!position || !scale || !camera) return true;
      const { x, y, z } = position;
      if (![x, y, z, scale.x, scale.y, scale.z, camera.x, camera.y, camera.eyeZ,
        camera.dirX, camera.dirY, camera.planeScale, camera.verticalScale].every(Number.isFinite)) return true;
      // Include padded voxel faces; test the whole volume, never just its center.
      const pad = Math.max(0.1, Math.abs(seamPad) / 16);
      const ex = Math.abs(scale.x) * (0.5 + pad), ey = Math.abs(scale.y) * (0.5 + pad);
      const ez = Math.abs(scale.z) * (0.5 + pad);
      const dx = x + scale.x * 0.5 - camera.x, dy = y + scale.y * 0.5 - camera.y;
      const dz = z + scale.z * 0.5 - camera.eyeZ;
      const forward = dx * camera.dirX + dy * camera.dirY;
      const forwardExtent = Math.abs(camera.dirX) * ex + Math.abs(camera.dirY) * ey;
      if (forward + forwardExtent < 0.02) return false;
      for (const side of [-1, 1]) {
        const nx = camera.planeScale * camera.dirX - side * camera.dirY;
        const ny = camera.planeScale * camera.dirY + side * camera.dirX;
        if (nx * dx + ny * dy + Math.abs(nx) * ex + Math.abs(ny) * ey < 0) return false;
      }
      const shift = Number.isFinite(camera.viewShift) ? camera.viewShift : 0;
      const vertical = dz * camera.verticalScale - 2 * shift * forward;
      return forward + forwardExtent + camera.verticalScale * ez + Math.abs(2 * shift) * forwardExtent >= Math.abs(vertical);
    },

    renderScene() {
      const dungeon = window.SceneExteriorDetails?.forRendering(window.currentDungeon) || window.currentDungeon;
      const textures = window.dungeonTextures;
      if (!dungeon || !textures) return;
      const frameStartedAt = performance.now();
      let voxelDrawCalls = 0, voxelIndices = 0, culledVoxels = 0, torchQueries = 0, retroOutlineDrawCalls = 0;
      const torchCacheStats = { hits: 0, losTests: 0 };
      const popup = document.getElementById('dungeon-popup');
      const container = document.getElementById('dungeon-container');
      if (!popup || !container) return;
      if (popup.style.display !== 'block') {
        popup.style.display = 'block';
      }

      const displayW = 640;
      const displayH = 480;
      const pixelScale = 4;
      if (this.startupState === 'idle') {
        const ok = this.init(container);
        if (!ok) {
          window.useWebGLRenderer = false;
          return;
        }
      }
      if (this.startupState !== 'ready' || this.gl.isContextLost()) return false;
      window.GraphicsSettings?.applyToRenderer?.(this);
      const width = this.canvas ? this.canvas.width : Math.max(1, Math.floor(displayW / pixelScale));
      const height = this.canvas ? this.canvas.height : Math.max(1, Math.floor(displayH / pixelScale));

      this.rebuildDungeonTextures(dungeon, textures);
      const resourcesReadyAt = performance.now();
      const startupFrame = this._startupFrameVersion !== this.sceneResourceVersion;
      if (startupFrame) {
        this._startupFrameVersion = this.sceneResourceVersion;
        this.reportStartupStage('textures-ready');
      }
      const isOutdoor = dungeon.classification && dungeon.classification.indoor === false;

      const playerX = window.playerDungeonX ?? 0;
      const playerY = window.playerDungeonY ?? 0;
      const playerAngle = window.playerAngle ?? 0;
      const dirX = Math.cos(playerAngle);
      const dirY = Math.sin(playerAngle);
      const playerWorldX = Number.isFinite(window.playerPosX) ? window.playerPosX : playerX + 0.5;
      const playerWorldY = Number.isFinite(window.playerPosY) ? window.playerPosY : playerY + 0.5;
      const eyeBack = Number.isFinite(window.WEBGL_EYE_BACK) ? window.WEBGL_EYE_BACK : 0.0;
      let camX = playerWorldX - dirX * eyeBack;
      let camY = playerWorldY - dirY * eyeBack;
      const isBlockedCameraCell = (x, y) => {
        const cell = dungeon.cells?.[`${Math.floor(x)},${Math.floor(y)}`];
        if (!cell) return true;
        const tile = cell.tile || 'floor';
        if (tile === 'wall' || tile === 'torch') return true;
        if (tile === 'door') return cell?.door?.isOpen === false;
        return false;
      };
      if (isBlockedCameraCell(camX, camY)) {
        camX = isBlockedCameraCell(playerWorldX, playerWorldY) ? playerX + 0.5 : playerWorldX;
        camY = isBlockedCameraCell(playerWorldX, playerWorldY) ? playerY + 0.5 : playerWorldY;
      }
      // Floor under continuous feet (not only integer dungeon tile) — Party Mode mid-floor bug was
      // eyeZ stuck low / wrong cell while raycast floors sat higher, so the floor slab cut the view.
      const footTileX = Math.floor(playerWorldX);
      const footTileY = Math.floor(playerWorldY);
      const playerCell = dungeon.cells?.[`${footTileX},${footTileY}`]
        || dungeon.cells?.[`${playerX},${playerY}`]
        || {};
      const playerFloor = typeof playerCell.floorHeight === 'number' ? playerCell.floorHeight : 0;
      const eyeH = (Number.isFinite(window.PLAYER_EYE_HEIGHT) ? window.PLAYER_EYE_HEIGHT : 0.65);
      let eyeZ = Number.isFinite(window.playerZ) ? window.playerZ : (playerFloor + eyeH);
      if (!Number.isFinite(eyeZ)) eyeZ = playerFloor + eyeH;
      else if (eyeZ < playerFloor + 0.12) eyeZ = playerFloor + 0.12;
      window.playerZ = eyeZ;

      // Rebuild already scanned these heights for this geometry revision.
      const minFloor = Number.isFinite(this.minFloor) ? this.minFloor : 0;

      const FOV = Math.PI / 3;
      // Projection follows displayed pixels, not the low-resolution buffer or graphics palette.
      const displayAspect = container.clientWidth > 0 && container.clientHeight > 0
        ? container.clientWidth / container.clientHeight : width / height;
      const planeScale = Math.tan(FOV / 2) * displayAspect;
      const planeX = -dirY * planeScale;
      const planeY = dirX * planeScale;
      const focalLength = height / (2 * Math.tan(FOV / 2));
      // A hazard fall drives the eye down the chasm with a sideways tumble and pitch (window.playerZ is left alone).
      const hazardCam = window.RoomHazardsUi?.camera?.();
      if (hazardCam && Number.isFinite(hazardCam.eyeZ)) { eyeZ = hazardCam.eyeZ; camX += hazardCam.dx || 0; camY += hazardCam.dy || 0; }
      const viewShift = hazardCam ? Math.max(-.25, Math.min(.15, hazardCam.shift || 0))
        : Number.isFinite(window.dungeonViewShift) ? Math.max(-.1, Math.min(0, window.dungeonViewShift)) : 0;
      const horizon = height * (.5 + viewShift);
      const voxelCamera = { x: camX, y: camY, eyeZ, dirX, dirY, planeScale, viewShift, verticalScale: 2 * focalLength / height, aspect: width / height,
        artVerticalCompensation: width / (2 * planeScale * focalLength),
        floorHeightAt: (x, y) => this._getRenderedFloorHeight(dungeon, x, y) };

      if (window.DEBUG_WEBGL_POS) {
        const now = performance.now();
        if (!this._lastPosLog || now - this._lastPosLog > 750) {
          this._lastPosLog = now;
          const playerKey = `${playerX},${playerY}`;
          const camKey = `${Math.floor(camX)},${Math.floor(camY)}`;
          const camDelta = {
            dx: Math.floor(camX) - playerX,
            dy: Math.floor(camY) - playerY
          };
          const playerCellDbg = dungeon.cells?.[playerKey];
          const camCellDbg = dungeon.cells?.[camKey];
          const camTile = camCellDbg?.tile;
          console.log('[WebGL] pos', {
            player: { x: playerX, y: playerY },
            cam: { x: Number(camX.toFixed(3)), y: Number(camY.toFixed(3)) },
            eyeBack,
            playerAngle,
            dir: { x: Number(dirX.toFixed(3)), y: Number(dirY.toFixed(3)) },
            camKey,
            camDelta,
            camTile: camTile || 'void',
            playerTile: playerCellDbg?.tile || 'void'
          });
        }
      }
      if (window.DEBUG_WEBGL_HIT) {
        const now = performance.now();
        if (!this._lastHitLog || now - this._lastHitLog > 750) {
          this._lastHitLog = now;
          const cameraX = 0;
          const rayDirX = dirX + planeX * cameraX;
          const rayDirY = dirY + planeY * cameraX;
          let mapX = Math.floor(camX);
          let mapY = Math.floor(camY);
          const deltaDistX = Math.abs(1 / rayDirX);
          const deltaDistY = Math.abs(1 / rayDirY);
          const stepX = rayDirX < 0 ? -1 : 1;
          const stepY = rayDirY < 0 ? -1 : 1;
          let sideDistX = (stepX === -1 ? (camX - mapX) : (mapX + 1 - camX)) * deltaDistX;
          let sideDistY = (stepY === -1 ? (camY - mapY) : (mapY + 1 - camY)) * deltaDistY;
          let hit = false;
          let side = 0;
          const maxSteps = isOutdoor ? 400 : 64;
          let cell = null;
          for (let i = 0; i < maxSteps; i++) {
            if (sideDistX < sideDistY) {
              sideDistX += deltaDistX;
              mapX += stepX;
              side = 0;
            } else {
              sideDistY += deltaDistY;
              mapY += stepY;
              side = 1;
            }
            cell = dungeon.cells?.[`${mapX},${mapY}`] || null;
            const tile = cell?.tile || 'floor';
            if (tile === 'wall' || tile === 'door' || tile === 'torch' || tile === 'pillar') {
              hit = true;
              break;
            }
          }
          console.log('[WebGL] hit', {
            cam: { x: Number(camX.toFixed(3)), y: Number(camY.toFixed(3)) },
            map: { x: mapX, y: mapY },
            hit,
            side,
            tile: cell?.tile || 'floor'
          });
        }
      }

      const lighting = normalizeLight(dungeon.lighting || dungeon.classification?.lighting);
      const fullbright = !!window.RetroGraphics?.fullbright?.();
      const retroWasteland = fullbright && !!window.RetroGraphics?.environment?.(dungeon).wasteland;

      let skyTop = '#050012';
      let skyBot = '#050012';
      if (dungeon.skyTop) {
        skyTop = dungeon.skyTop;
        skyBot = dungeon.skyBot || dungeon.skyTop;
      } else if (dungeon.classification?.skyTop) {
        skyTop = dungeon.classification.skyTop;
        skyBot = dungeon.classification.skyBot || skyTop;
      }

      function hexToRgb(hex) {
        const m = hex.match(/^#?([0-9a-fA-F]{6})$/);
        if (!m) return { r: 0.02, g: 0.02, b: 0.05 };
        const v = parseInt(m[1], 16);
        return {
          r: ((v >> 16) & 255) / 255,
          g: ((v >> 8) & 255) / 255,
          b: (v & 255) / 255
        };
      }
      if (retroWasteland) skyTop = skyBot = '#eff347';
      const skyTopRgb = hexToRgb(skyTop);
      const skyBotRgb = hexToRgb(skyBot);

      const gl = this.gl;
      const webgpuRenderer = window.webgpuDungeonRenderer;
      const driveSpriteTorchFromWebGPU = !!(
        webgpuRenderer &&
        ((typeof webgpuRenderer.shouldDriveSpriteTorch === 'function' && webgpuRenderer.shouldDriveSpriteTorch())
          || (typeof webgpuRenderer.shouldDriveSpriteVoxelTorch === 'function' && webgpuRenderer.shouldDriveSpriteVoxelTorch()))
      );
      const driveVoxelTorchFromWebGPU = !!(
        webgpuRenderer &&
        ((typeof webgpuRenderer.shouldDriveVoxelTorch === 'function' && webgpuRenderer.shouldDriveVoxelTorch())
          || (driveSpriteTorchFromWebGPU && window.WEBGPU_DRIVE_VOXEL_TORCH !== false))
      );
      const applyPostTorchOverlay = !!(
        webgpuRenderer &&
        typeof webgpuRenderer.shouldApplyPostTorchOverlay === 'function' &&
        webgpuRenderer.shouldApplyPostTorchOverlay()
      );
      const collectSpriteTorchRectsForWebGPU = driveSpriteTorchFromWebGPU && applyPostTorchOverlay;
      const collectVoxelTorchRectsForWebGPU = driveVoxelTorchFromWebGPU && applyPostTorchOverlay;
      const driveHaloFlameFromWebGPU = !!(
        webgpuRenderer &&
        typeof webgpuRenderer.shouldDriveHaloFlame === 'function' &&
        webgpuRenderer.shouldDriveHaloFlame()
      );
      const voxelGlTorchFallbackMax = driveVoxelTorchFromWebGPU
        ? (Number.isFinite(window.WEBGPU_VOXEL_GL_TORCH_FALLBACK_MAX)
          ? Math.max(0, Math.min(MAX_TORCH_LIGHTS, Math.floor(window.WEBGPU_VOXEL_GL_TORCH_FALLBACK_MAX)))
          : MAX_TORCH_LIGHTS)
        : MAX_TORCH_LIGHTS;
      const voxelGlTorchFallbackScale = driveVoxelTorchFromWebGPU
        ? (Number.isFinite(window.WEBGPU_VOXEL_GL_TORCH_FALLBACK_SCALE)
          ? Math.max(0.0, Math.min(2.0, window.WEBGPU_VOXEL_GL_TORCH_FALLBACK_SCALE))
          : 1.0)
        : 1.0;
      const layoutW = dungeon.layout?.width || 32;
      const layoutH = dungeon.layout?.height || 32;
      const maxDim = Math.max(layoutW, layoutH);
      const VIS_RADIUS = Math.max(10, Math.min(18, Math.floor(maxDim / 10)));
      const VOXEL_VIS_RADIUS = Math.max(VIS_RADIUS, 64);
      const TORCH_VIS_RADIUS = VOXEL_VIS_RADIUS;
      // Shared by light collection and sprite mounting; match the Canvas pass in game.js.
      const TORCH_WORLD_HEIGHT = 1.3;
      const TORCH_WIDTH_RATIO = 0.6;
      const TORCH_FLAME_RATIO = 0.4;
      const TORCH_ANCHOR_RATIO = 0.78;
      const TORCH_MOUNT_HEIGHT = 0.45;
      const TORCH_MOUNT_RATIO = 0.55;
      const torchMountZ = cell => {
        const floor = Number.isFinite(cell.floorHeight) ? cell.floorHeight : 0;
        const height = Math.max(.1, (Number.isFinite(cell.ceilHeight) ? cell.ceilHeight : floor + TORCH_MOUNT_HEIGHT) - floor);
        const mount = Number.isFinite(cell.torchMountHeight) ? Math.max(.05, Math.min(height - .05, cell.torchMountHeight)) : height * TORCH_MOUNT_RATIO;
        return floor + mount;
      };
      const TORCH_LIGHT_OFFSET = 0.515;
      const TORCH_SPRITE_OFFSET = 0.56;
      const TORCH_SPRITE_DEPTH_BIAS = 0.008;
      const TORCH_FLAME_DEPTH_BIAS = 0.00025;
      const TORCH_HALO_DEPTH_PUSH = 0.00035;

      const torchLights = [];
      const now = performance.now();
      const torchOcclusion = (typeof window !== 'undefined') ? window.TORCH_OCCLUSION !== false : true;

      const isWallTile = (tile) => ['wall', 'door', 'torch'].includes(tile);
      const isSolidCell = (cell) => {
        const tile = cell?.tile || 'floor';
        if (tile === 'wall' || tile === 'torch') return true;
        if (tile === 'door') return cell?.door?.isOpen === false;
        return false;
      };
      const getTorchFacing = (wx, wy, cell) => {
        let facing = (cell?.torchFacing || '').trim().toUpperCase();
        if (['N', 'S', 'E', 'W'].includes(facing)) return facing;
        const dirs = [
          { f: 'N', ox: 0, oy: -1 },
          { f: 'S', ox: 0, oy: 1 },
          { f: 'W', ox: -1, oy: 0 },
          { f: 'E', ox: 1, oy: 0 }
        ];
        for (const d of dirs) {
          const ncell = dungeon.cells?.[`${wx + d.ox},${wy + d.oy}`];
          if (!ncell || !isWallTile(ncell.tile)) {
            return d.f;
          }
        }
        return 'N';
      };
      const torchFacingToNormal = (facing) => {
        if (facing === 'N') return { x: 0, y: -1 };
        if (facing === 'S') return { x: 0, y: 1 };
        if (facing === 'W') return { x: -1, y: 0 };
        return { x: 1, y: 0 };
      };
      const getTorchPlacement = (wx, wy, cell) => {
        const facing = getTorchFacing(wx, wy, cell);
        const n = torchFacingToNormal(facing);
        const cx = wx + 0.5;
        const cy = wy + 0.5;
        return {
          facing,
          lightX: cx + n.x * TORCH_LIGHT_OFFSET - n.y * (fullbright ? window.RetroDetails?.torchOffset?.(wx*31+wy*17,now) || 0 : 0),
          lightY: cy + n.y * TORCH_LIGHT_OFFSET + n.x * (fullbright ? window.RetroDetails?.torchOffset?.(wx*31+wy*17,now) || 0 : 0),
          renderX: cx + n.x * TORCH_SPRITE_OFFSET,
          renderY: cy + n.y * TORCH_SPRITE_OFFSET
        };
      };
      const hasLineOfSight = (x0, y0, x1, y1) => {
        const startX = Math.floor(x0);
        const startY = Math.floor(y0);
        const endX = Math.floor(x1);
        const endY = Math.floor(y1);
        if (startX === endX && startY === endY) return true;

        const dx = x1 - x0;
        const dy = y1 - y0;
        const stepX = dx > 0 ? 1 : -1;
        const stepY = dy > 0 ? 1 : -1;
        const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
        const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
        const fracX = dx > 0 ? (Math.floor(x0) + 1 - x0) : (x0 - Math.floor(x0));
        const fracY = dy > 0 ? (Math.floor(y0) + 1 - y0) : (y0 - Math.floor(y0));
        let tMaxX = dx !== 0 ? fracX * tDeltaX : Infinity;
        let tMaxY = dy !== 0 ? fracY * tDeltaY : Infinity;

        let x = startX;
        let y = startY;
        let steps = 0;
        while ((x !== endX || y !== endY) && steps < 512) {
          const tie = Math.abs(tMaxX - tMaxY) <= 1e-6;
          if (tie) {
            const sideAX = x + stepX;
            const sideAY = y;
            const sideBX = x;
            const sideBY = y + stepY;
            if (!(sideAX === endX && sideAY === endY)) {
              const sideCellA = dungeon.cells?.[`${sideAX},${sideAY}`];
              if (!sideCellA || isSolidCell(sideCellA)) return false;
            }
            if (!(sideBX === endX && sideBY === endY)) {
              const sideCellB = dungeon.cells?.[`${sideBX},${sideBY}`];
              if (!sideCellB || isSolidCell(sideCellB)) return false;
            }
            tMaxX += tDeltaX;
            tMaxY += tDeltaY;
            x += stepX;
            y += stepY;
          } else if (tMaxX < tMaxY) {
            tMaxX += tDeltaX;
            x += stepX;
          } else {
            tMaxY += tDeltaY;
            y += stepY;
          }
          if (x === endX && y === endY) break;
          const cell = dungeon.cells?.[`${x},${y}`];
          if (!cell || isSolidCell(cell)) return false;
          steps++;
        }
        return true;
      };
      const makeTorchUniformData = () => ({
        count: 0,
        posArr: new Float32Array(MAX_TORCH_LIGHTS * 3),
        colorArr: new Float32Array(MAX_TORCH_LIGHTS * 3),
        radiusArr: new Float32Array(MAX_TORCH_LIGHTS),
        intensityArr: new Float32Array(MAX_TORCH_LIGHTS)
      });
      const packTorchUniforms = (list, out, wrapped = false) => {
        const count = Math.min(list.length, MAX_TORCH_LIGHTS);
        out.count = count;
        for (let i = 0; i < count; i++) {
          const t = wrapped ? list[i].t : list[i];
          const bi = i * 3;
          out.posArr[bi] = t.x;
          out.posArr[bi + 1] = t.y;
          out.posArr[bi + 2] = t.z;
          out.radiusArr[i] = t.radius;
          out.intensityArr[i] = t.intensity;
          out.colorArr.set(window.GenreLights?.rgb(t) || [1,190/255,130/255], bi);
        }
        return out;
      };
      const torchUniformData = makeTorchUniformData();
      const occludedTorchUniformData = makeTorchUniformData();
      let torchFrame;
      const getTorchUniformData = (targetX, targetY, radiusScale) => {
        torchQueries++;
        if (!torchOcclusion) return torchUniformData;
        if (!torchUniformData.count) return torchUniformData;
        const selected = this.getCachedTorchLights(torchFrame, targetX, targetY, radiusScale, hasLineOfSight, torchCacheStats);
        return packTorchUniforms(selected, occludedTorchUniformData, true);
      };
      for (const [wx, wy, cell] of nearbyRenderableCells(dungeon, playerX, playerY, TORCH_VIS_RADIUS)) {
          if (!cell)continue;
          if(cell.tile!=='torch'){
            const spec=dungeon.tiles[cell.tile]?.spriteSpec,sites=window.ScenePropVoxels?.candleSites(spec?.voxelShape,spec?.shrine)||[];
            const emitter=window.HolodekFlags?.GENRE_LIGHTS && window.GenreLights?.emission(spec);
            if(emitter){
              const base=cell.floorHeight||0,height=cell.structureHeight??Math.max(.5,((cell.ceilHeight??base+2)-base)*(spec.heightRatio||1));
              const light=window.GenreLights.light(emitter.type,wx+.5,wy+.5,base+height*emitter.z,.3,now,TORCH_LIGHT_RADIUS_FLOOR);
              light.dist2=(light.x-camX)**2+(light.y-camY)**2;torchLights.push(light);
            }
            if(sites.length){
              const width=spec.baseWidth||.7,base=cell.floorHeight||0,height=cell.structureHeight??Math.max(.5,((cell.ceilHeight??base+2)-base)*(spec.heightRatio||1));
              for(const site of sites){const x=wx+.5+(site.x-.5)*width,y=wy+.5+(site.y-.5)*width;
                torchLights.push({x,y,z:base+site.z*height,radius:Math.min(TORCH_LIGHT_RADIUS_FLOOR,2.6),intensity:.38*torchFlicker((wx+wy)%7,now),dist2:(x-camX)**2+(y-camY)**2});}
            }
            continue;
          }

          const placement = getTorchPlacement(wx, wy, cell);
          const worldX = placement.lightX;
          const worldY = placement.lightY;

          const torchZ = torchMountZ(cell);
          const seed = ((wx * 928371 + wy * 1237) % 1000) / 1000;
          const fixtureType = dungeon.tiles?.torch?.lightType;
          if (fixtureType && window.GenreLights) {
            const light = window.GenreLights.light(fixtureType, worldX, worldY, torchZ + (TORCH_ANCHOR_RATIO - .5) * TORCH_WORLD_HEIGHT, seed, now, TORCH_LIGHT_RADIUS_FLOOR);
            light.dist2 = (worldX - camX) ** 2 + (worldY - camY) ** 2;
            torchLights.push(light);
            continue;
          }
          const flicker = torchFlicker(seed, now);

          const dxl = worldX - camX;
          const dyl = worldY - camY;
          torchLights.push({
            x: worldX,
            y: worldY,
            z: torchZ,
            radius: TORCH_LIGHT_RADIUS_FLOOR,
            intensity: Math.max(0.25, Math.min(1.15, flicker)),
            dist2: dxl * dxl + dyl * dyl
          });
      }
      // world1 GENRE_LIGHTS: extra light types join the same torch list (same falloff, shadows, occlusion, cache).
      if (window.HolodekFlags?.GENRE_LIGHTS && window.GenreLights) {
        const GL = window.GenreLights, near = l => Math.abs(l.x - playerX) <= TORCH_VIS_RADIUS && Math.abs(l.y - playerY) <= TORCH_VIS_RADIUS;
        for (const source of dungeon.sceneStructures || []) {
          const emitter=GL.emission(dungeon.tiles?.[source.tile]?.spriteSpec),pos=source.position,size=source.size;
          if(!emitter||!pos||!size||!near(pos))continue;
          const r=GL.light(emitter.type,pos.x+size.x*.5,pos.y+size.y*.5,pos.z+size.z*emitter.z,.3,now,TORCH_LIGHT_RADIUS_FLOOR);
          r.dist2=(r.x-camX)**2+(r.y-camY)**2;torchLights.push(r);
        }
        for (const l of dungeon.genreLights || []) { if (!near(l)) continue; const c = dungeon.cells?.[`${Math.floor(l.x)},${Math.floor(l.y)}`], z = (c?.floorHeight || 0) + (l.z ?? 1.4);
          const r = GL.light(l.type, l.x, l.y, z, ((l.x * 31 + l.y * 17) % 100) / 100, now, TORCH_LIGHT_RADIUS_FLOOR, torchFlicker); r.dist2 = (r.x - camX) ** 2 + (r.y - camY) ** 2; torchLights.push(r); }
      }
      torchLights.sort((a, b) => a.dist2 - b.dist2);
      const torchById = new Map();
      torchLights.forEach((light, order) => { light.order = order; torchById.set(`${light.x},${light.y},${light.radius}`, light); });
      torchFrame = { dungeon, stamp: this.dungeonGeometryStamp, lights: torchLights, byId: torchById,
        membership: Array.from(torchById.keys()).sort().join('|') };
      packTorchUniforms(torchLights, torchUniformData);

      // Preserve the committed renderer's world lights. Artwork sconces are local fill
      // for paintings/engravings, and must not brighten floors, pillars or characters.
      const artLights = torchLights.concat((window.ArtPresentation?.lights(dungeon,camX,camY,TORCH_VIS_RADIUS)||[])
        .map(light=>({...light,intensity:light.intensity*torchFlicker((light.x+light.y)%7,now)})))
        .sort((a,b)=>a.dist2-b.dist2);
      const artById=new Map();
      artLights.forEach((light,order)=>{artById.set(`${light.x},${light.y},${light.radius}`,{...light,order});});
      const artFrame={...torchFrame,scope:'art',lights:[...artById.values()],byId:artById,membership:[...artById.keys()].sort().join('|')};
      const artUniformData=packTorchUniforms(artFrame.lights,makeTorchUniformData()),occludedArtUniformData=makeTorchUniformData();
      const getArtTorchUniformData=(targetX,targetY,radiusScale)=>{
        torchQueries++;
        if(!torchOcclusion||!artUniformData.count)return artUniformData;
        return packTorchUniforms(this.getCachedTorchLights(artFrame,targetX,targetY,radiusScale,hasLineOfSight,torchCacheStats),occludedArtUniformData,true);
      };

      // Dynamic character shadow casters (party/NPC/monster footprints) — must be in cellTex
      // before the raycast pass so floors/walls get silhouettes from torch shadow DDA.
      const characterVoxelActorsEarly = this._getVisibleCharacterVoxelActors();
      // Billboard mode: do NOT stamp actor cells into cellTex (that was for voxel casters and
      // darkened floors under party members, reading as "stuck mid-floor"). Soft blob shadows instead.

      // Sprite/diagnostic passes can leave different GL state when actors disappear.
      // Establish the world pass before clearing; depth clears honor depthMask.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.BLEND);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.program);
      setRetroPhase(gl, this.program, now);

      const posLoc = this.worldPosition;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(this.uniformLocations.resolution, width, height);
      gl.uniform2f(this.uniformLocations.camPos, camX, camY);
      gl.uniform2f(this.uniformLocations.camDir, dirX, dirY);
      gl.uniform2f(this.uniformLocations.plane, planeX, planeY);
      gl.uniform1f(this.uniformLocations.focalLength, focalLength);
      gl.uniform1f(this.uniformLocations.eyeZ, eyeZ);
      gl.uniform1f(this.uniformLocations.viewShift, viewShift);
      gl.uniform1f(this.uniformLocations.playerFloor, playerFloor);
      gl.uniform2i(this.uniformLocations.gridSize, this.gridW, this.gridH);
      gl.uniform2i(this.uniformLocations.playerTile, playerX, playerY);
      gl.uniform1i(this.uniformLocations.skipBackCell, 1);
      // Packed cell row y represents dungeon y, unlike an image texture.
      gl.uniform1i(this.uniformLocations.flipY, 0);
      //gl.uniform1i(this.uniformLocations.skipBackCell, window.DEBUG_WEBGL_SKIP_BACK === false ? 0 : 1);
      gl.uniform1f(this.uniformLocations.heightMin, this.heightMin);
      gl.uniform1f(this.uniformLocations.heightRange, this.heightRange);
      gl.uniform1f(this.uniformLocations.minFloor, minFloor);
      gl.uniform1f(this.uniformLocations.wallUScale, 0.25);
      gl.uniform2f(this.uniformLocations.lightDir, lighting.dirX, lighting.dirY);
      if (this.uniformLocations.lightElev) {
        gl.uniform1f(this.uniformLocations.lightElev, lighting.elevation);
      }
      gl.uniform1f(this.uniformLocations.lightIntensity, lighting.intensity);
      if (this.uniformLocations.fullbright) gl.uniform1f(this.uniformLocations.fullbright, fullbright ? 1 : 0);
      const outdoorDepthFar = 1000000.0;
      const outdoorDepthFarDepth = window.CitySkyline?.depthRange(dungeon) || 300.0;
      const depthFar = isOutdoor ? outdoorDepthFar : 60.0;
      const depthFarDepth = isOutdoor ? outdoorDepthFarDepth : 60.0;
      const depthShadeScale = depthFarDepth / 10.0;
      const shadowStrength = Number.isFinite(window.SHADOW_STRENGTH) ? window.SHADOW_STRENGTH : 0.6;
      const shadowStrengthClamped = Math.max(0.0, Math.min(4.0, shadowStrength));
      const highlightBoost = Number.isFinite(window.HIGHLIGHT_BOOST) ? window.HIGHLIGHT_BOOST : 0.6;
      const highlightBoostClamped = Math.max(0.0, Math.min(4.0, highlightBoost));
      const torchLightScale = Number.isFinite(window.TORCH_LIGHT_SCALE) ? window.TORCH_LIGHT_SCALE : 0.4;
      const torchLightScaleClamped = Math.max(0.0, Math.min(2.0, torchLightScale));
      const torchRadiusVoxelScale = Number.isFinite(window.TORCH_LIGHT_RADIUS_VOXEL_SCALE)
        ? window.TORCH_LIGHT_RADIUS_VOXEL_SCALE
        : TORCH_LIGHT_RADIUS_VOXEL_SCALE;
      const torchRadiusVoxelScaleClamped = Math.max(0.0, Math.min(10.0, torchRadiusVoxelScale));
      const voxelShadeScale = 10.0;
      const maxRayDist = Math.max(
        camX,
        this.gridW - camX,
        camY,
        this.gridH - camY
      );
      const outdoorMaxSteps = Math.max(
        8,
        Math.min(Math.ceil(maxRayDist) + 2, Math.ceil(outdoorDepthFar))
      );
      gl.uniform1i(this.uniformLocations.maxSteps, isOutdoor ? outdoorMaxSteps : 64);
      gl.uniform1i(this.uniformLocations.atlasCols, this.atlasInfo?.cols || 1);
      gl.uniform1i(this.uniformLocations.atlasRows, this.atlasInfo?.rows || 1);
      gl.uniform3f(this.uniformLocations.skyTop, skyTopRgb.r, skyTopRgb.g, skyTopRgb.b);
      if (this.uniformLocations.retroWasteland) gl.uniform1f(this.uniformLocations.retroWasteland, retroWasteland ? 1 : 0);
      gl.uniform3f(this.uniformLocations.skyBot, skyBotRgb.r, skyBotRgb.g, skyBotRgb.b);
      gl.uniform1f(this.uniformLocations.depthFar, depthFar);
      gl.uniform1f(this.uniformLocations.depthFarDepth, depthFarDepth);
      if (this.uniformLocations.shadowStrength) {
        gl.uniform1f(this.uniformLocations.shadowStrength, shadowStrengthClamped);
      }
      if (this.uniformLocations.torchRadiusScale) {
        gl.uniform1f(this.uniformLocations.torchRadiusScale, torchRadiusVoxelScaleClamped);
      }
      if (this.uniformLocations.torchCount) {
        const count = Math.min(torchUniformData.count, this.worldTorchLimit);
        gl.uniform1i(this.uniformLocations.torchCount, count);
        if (count) {
          gl.uniform3fv(this.uniformLocations.torchPos, torchUniformData.posArr, 0, count * 3);
          gl.uniform3fv(this.uniformLocations.torchColor, torchUniformData.colorArr, 0, count * 3);
          gl.uniform1fv(this.uniformLocations.torchRadius, torchUniformData.radiusArr, 0, count);
          gl.uniform1fv(this.uniformLocations.torchIntensity, torchUniformData.intensityArr, 0, count);
        }
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.cellTex);
      gl.uniform1i(this.uniformLocations.cells, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.wallAtlasTex);
      gl.uniform1i(this.uniformLocations.wallAtlas, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.floorTex);
      gl.uniform1i(this.uniformLocations.floorTex, 2);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Sprites/torches pass (billboards in screen space, depth-tested)
      const sprites = [];
      const interactiveBillboards = [];
      const voxelInstances = [];
      const actorVoxelInstances = [];
      const webgpuSpriteVoxelRects = [];
      const webgpuTorchSprites = [];
      const webgpuOverlaySprites = [];
      const webgpuTorchFlameVerts = [];
      const webgpuTorchFlameSprites = [];
      const webgpuTorchHaloVerts = [];
      const appendTorchFxMesh = (
        target,
        verts,
        r,
        g,
        b,
        a,
        vertexCount = Math.floor((verts?.length || 0) / 5),
        yOffsetPx = 0,
        depthOffset = 0
      ) => {
        if (!Array.isArray(target) || !(verts && vertexCount > 0)) return;
        const emitAt = (base) => {
          const clipY = verts[base + 1];
          const adjustedClipY = clipY + (yOffsetPx * 2) / Math.max(1, height);
          const adjustedDepth = Math.max(0, Math.min(1, verts[base + 4] + depthOffset));
          target.push(
            verts[base],
            adjustedClipY,
            verts[base + 2],
            verts[base + 3],
            adjustedDepth,
            r, g, b, a
          );
        };
        if (vertexCount === 4) {
          emitAt(0);
          emitAt(5);
          emitAt(10);
          emitAt(10);
          emitAt(5);
          emitAt(15);
          return;
        }
        for (let i = 0; i < vertexCount; i++) {
          const base = i * 5;
          emitAt(base);
        }
      };
      const pushSpriteVoxelRect = (x0, y0, x1, y1) => {
        if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
        const left = Math.max(0, Math.min(width, Math.min(x0, x1)));
        const right = Math.max(0, Math.min(width, Math.max(x0, x1)));
        const top = Math.max(0, Math.min(height, Math.min(y0, y1)));
        const bottom = Math.max(0, Math.min(height, Math.max(y0, y1)));
        if (right - left < 1 || bottom - top < 1) return;
        webgpuSpriteVoxelRects.push({
          x0: left / width,
          y0: top / height,
          x1: right / width,
          y1: bottom / height
        });
      };
      const projectWorldPointForWebGPU = (wx, wy, wz) => {
        const relX = wx - camX;
        const relY = wy - camY;
        const invDet = 1.0 / (planeX * dirY - dirX * planeY);
        const tx = invDet * (dirY * relX - dirX * relY);
        const ty = invDet * (-planeY * relX + planeX * relY);
        if (ty <= 0.02) return null;
        return {
          x: (width * 0.5) * (1.0 + tx / ty),
          y: horizon + (eyeZ - wz) * focalLength / ty,
          depth: Math.min(1.0, Math.max(0.0, ty / depthFarDepth)),
          viewDist: ty
        };
      };
      const encodeTorchFacing = (facing) => {
        if (facing === 'N') return 1;
        if (facing === 'S') return 2;
        if (facing === 'W') return 3;
        if (facing === 'E') return 4;
        return 0;
      };
      const SPRITE_WORLD_HEIGHT = 1.8;
      const SPRITE_WIDTH_RATIO = 0.7;
      for (const [wx, wy, cell] of nearbyRenderableCells(dungeon, playerX, playerY, VOXEL_VIS_RADIUS)) {
          if (!cell || !cell.tile) continue;
          const tileName = cell.tile;
          const isTorch = tileName === 'torch';
          const fixtureType = isTorch && dungeon.tiles?.torch?.lightType;
          const hasSpriteSpec = !!(dungeon.tiles && dungeon.tiles[tileName]?.spriteSpec);
          const isCustom = tileName === 'pillar'
            || (tileName.startsWith && tileName.startsWith('custom_'))
            || hasSpriteSpec;

          const floorH = typeof cell.floorHeight === 'number' ? cell.floorHeight : 0;
          const ceilH = typeof cell.ceilHeight === 'number' ? cell.ceilHeight : floorH + 2;
          const meta = window.dungeonTexturesMeta?.[tileName] || dungeon.tiles?.[tileName]?.spriteSpec;
          const heightRatio = typeof meta?.heightRatio === 'number' ? meta.heightRatio : 1.0;
          const baseWidth = typeof meta?.baseWidth === 'number' ? meta.baseWidth : SPRITE_WIDTH_RATIO;
          if (fullbright && isCustom && window.RetroGraphics?.prepareImage) {
            const propHeight = Number.isFinite(cell.structureHeight) ? cell.structureHeight :
              ceilH > floorH ? Math.max(.5, (ceilH - floorH) * heightRatio) : SPRITE_WORLD_HEIGHT;
            if (!this.isVoxelBoxVisible({ x: wx + .5 - baseWidth / 2, y: wy + .5 - baseWidth / 2, z: floorH },
              { x: baseWidth, y: baseWidth, z: propHeight }, voxelCamera)) { culledVoxels++; continue; }
          }
          if (!isTorch && !isCustom) continue;

          // Base position (wall cell center)
          let renderX = wx + 0.5;
          let renderY = wy + 0.5;

          // Torch sprite and light use different offsets:
          // sprite is farther out for visibility, light hugs the wall face for robust occlusion.
          let lightX = renderX;
          let lightY = renderY;
          let torchFacing = null;
          if (isTorch) {
            const placement = getTorchPlacement(wx, wy, cell);
            renderX = placement.renderX;
            renderY = placement.renderY;
            lightX = placement.lightX;
            lightY = placement.lightY;
            torchFacing = placement.facing;
          }

          if (!isTorch && isCustom && this.voxelProgram) {
            let voxelHeight = SPRITE_WORLD_HEIGHT;
            if (Number.isFinite(cell.structureHeight)) voxelHeight = cell.structureHeight;
            else if (ceilH > floorH) voxelHeight = Math.max(0.5, (ceilH - floorH) * heightRatio);
            const modelPos = { x: renderX - baseWidth * 0.5, y: renderY - baseWidth * 0.5, z: floorH };
            const modelScale = { x: baseWidth, y: baseWidth, z: voxelHeight };
            // Known voxel meshes can be rejected before mesh lookup, overlay projection and instance allocation.
            // Unknown shapes retain their existing billboard fallback until a mesh is available.
            if (this.voxelMeshes[tileName] && !this.isVoxelBoxVisible(modelPos, modelScale, voxelCamera)) {
              culledVoxels++;
              continue;
            }
            const voxelMesh = this.getVoxelMesh(tileName, dungeon);
            if (voxelMesh) {
              const relX = renderX - camX;
              const relY = renderY - camY;
              const invDet = 1.0 / (planeX * dirY - dirX * planeY);
              const tx = invDet * (dirY * relX - dirX * relY);
              const ty = invDet * (-planeY * relX + planeX * relY);
              if (ty > 0.02) {
                const centerX = (width * 0.5) * (1.0 + tx / ty);
                const centerY = horizon + (eyeZ - (floorH + voxelHeight * 0.5)) * focalLength / ty;
                const spriteScreenHeight = Math.abs(voxelHeight * focalLength / ty);
                const spriteScreenWidth = Math.max(
                  2,
                  Math.abs(Math.max(baseWidth, 0.35) * focalLength / ty)
                );
                if (collectVoxelTorchRectsForWebGPU) {
                  const insetX = Math.max(1, spriteScreenWidth * 0.18);
                  const insetY = Math.max(1, spriteScreenHeight * 0.1);
                  pushSpriteVoxelRect(
                    centerX - spriteScreenWidth * 0.5 + insetX,
                    centerY - spriteScreenHeight * 0.5 + insetY,
                    centerX + spriteScreenWidth * 0.5 - insetX,
                    centerY + spriteScreenHeight * 0.5 - insetY
                  );
                }
              }
              voxelInstances.push({
                tileName,
                mesh: voxelMesh,
                modelPos,
                modelScale
              });
              continue;
            }
          }

          const sourceImage = window.dungeonTextures && window.dungeonTextures[tileName];
          const texImg = fullbright && isCustom ? window.RetroGraphics?.prepareImage(sourceImage, 'prop', meta?.material || 'stone') : sourceImage;
          if (!isTorch && (!texImg || !texImg.complete)) continue;

          const dxp = renderX - camX;
          const dyp = renderY - camY;
          const distSq = dxp * dxp + dyp * dyp;
          const propRadius = VIS_RADIUS;
          if (!isTorch && distSq > propRadius * propRadius) continue;
          if (!isTorch && distSq < 0.04) continue;

          const invDet = 1.0 / (planeX * dirY - dirX * planeY);
          const transformX = invDet * (dirY * dxp - dirX * dyp);
          const transformY = invDet * (-planeY * dxp + planeX * dyp);
          if (transformY <= 0.02) continue;
          const safeTransformY = Math.max(0.02, transformY);

          const spriteScreenX = Math.floor((width / 2) * (1 + transformX / safeTransformY));

          let spriteWorldHeight = SPRITE_WORLD_HEIGHT;
          let spriteWidthRatio = SPRITE_WIDTH_RATIO;
          let spriteBaseZ = floorH; // Mount point Z
          const spriteBaseWidth = baseWidth;
          if (isTorch) {
            spriteWorldHeight = TORCH_WORLD_HEIGHT;
            spriteWidthRatio = TORCH_WIDTH_RATIO;
            spriteBaseZ = torchMountZ(cell);
          } else if (ceilH > floorH) {
            spriteWorldHeight = Math.max(0.5, (ceilH - floorH) * heightRatio);
            spriteWidthRatio = spriteBaseWidth;
          }
          if (fullbright && isCustom && Number.isFinite(cell.structureHeight)) spriteWorldHeight = cell.structureHeight;

          const spriteDistance = Math.max(0.1, safeTransformY);

          // Screen-space Y for the mount point Z.
          const mountScreenY = Math.floor(horizon + (eyeZ - spriteBaseZ) * focalLength / spriteDistance);

          let spriteScreenHeight = Math.max(2, Math.floor(spriteWorldHeight * focalLength / spriteDistance));
          const spriteScreenWidth = Math.max(isTorch ? 2 : 1, Math.floor(fullbright && isCustom ?
            spriteBaseWidth * focalLength / spriteDistance : spriteScreenHeight * spriteWidthRatio));

          // Clamp extreme close-up to prevent overflow
          spriteScreenHeight = Math.min(spriteScreenHeight, height * 1.8);

          // IMPORTANT: match the canvas pass's anchoring.
          // - Non-torches are floor-anchored (bottom at mountScreenY)
          // - Torches are wall-anchored (mount point sits at TORCH_ANCHOR_RATIO down from top)
          let rawDrawStartY;
          let rawDrawEndY;
          if (isTorch) {
            rawDrawStartY = mountScreenY - spriteScreenHeight * TORCH_ANCHOR_RATIO;
            rawDrawEndY = rawDrawStartY + spriteScreenHeight;
          } else {
            rawDrawStartY = mountScreenY - spriteScreenHeight;
            rawDrawEndY = mountScreenY;
          }

          if (!isTorch && isCustom && texImg) {
            // Keep custom sprites grounded; avoid pushing them upward.
          }

          const drawStartY = Math.max(0, rawDrawStartY);
          const drawEndY = Math.min(height, rawDrawEndY);
          if (drawStartY >= drawEndY) continue;

          const drawLeft = Math.floor(spriteScreenX - spriteScreenWidth / 2 - 0.5);
          const drawRight = Math.ceil(spriteScreenX + spriteScreenWidth / 2 + 0.5);
          if (drawRight < 0 || drawLeft >= width) continue;

          const flickerSeed = ((wx * 928371 + wy * 1237) % 1000) / 1000;
          const depthBias = isTorch ? TORCH_SPRITE_DEPTH_BIAS : 0.0;

          sprites.push({
            type: isTorch && !fixtureType ? 'torch' : 'custom',
            fixtureType,
            emissive: !!fixtureType || !!window.GenreLights?.emission(dungeon.tiles?.[tileName]?.spriteSpec),
            texName: tileName,
            texImg,
            lightX,
            lightY,
            screenX: spriteScreenX,
            drawLeft,
            drawRight,
            drawStartY,
            drawEndY,
            rawDrawStartY,
            rawDrawEndY,
            screenHeight: spriteScreenHeight,
            screenWidth: spriteScreenWidth,
            mountScreenY,
            depth: Math.min(1.0, Math.max(0.0, (safeTransformY - depthBias) / depthFarDepth)),
            viewDist: safeTransformY,
            baseZ: spriteBaseZ,
            worldHeight: spriteWorldHeight,
            floorZ: floorH,
            ceilZ: ceilH,
            cellX: wx,
            cellY: wy,
            flickerSeed,
            torchFacing
          });
          {
            const rawH = Math.max(1, rawDrawEndY - rawDrawStartY);
            const vAtY = (y) => (y - rawDrawStartY) / rawH;
            const topV = Math.max(0, Math.min(1, vAtY(drawStartY)));
            const bottomV = Math.max(0, Math.min(1, vAtY(drawEndY)));
            const profile = meta?.profile || (tileName === 'pillar' ? 'cylinder' : 'flat');
            const isProfiled = profile === 'cylinder' || profile === 'slab';
            const baseDepthAmount = typeof meta?.depth === 'number' ? meta.depth : 0.65;
            const flicker = isTorch && !fixtureType ? torchFlicker(flickerSeed, now) : 1.0;
            webgpuOverlaySprites.push({
              emissive: !!fixtureType || !!window.GenreLights?.emission(dungeon.tiles?.[tileName]?.spriteSpec),
              texName: tileName,
              texImg,
              drawLeft,
              drawRight,
              drawStartY,
              drawEndY,
              topV,
              bottomV,
              depth: Math.min(1.0, Math.max(0.0, (safeTransformY - depthBias) / depthFarDepth)),
              lightX,
              lightY,
              baseZ: spriteBaseZ,
              worldHeight: isTorch ? 0.0 : spriteWorldHeight,
              profile: isTorch ? 0.0 : (isProfiled ? 1.0 : 0.0),
              depthAmount: isTorch ? 0.0 : baseDepthAmount,
              spriteVFlip: (tileName === 'pillar' || (tileName && tileName.startsWith('custom_'))) ? 1.0 : 0.0,
              depthShadeScale: isTorch ? 0.0 : depthShadeScale,
              tintR: isTorch && !fixtureType ? flicker * 1.1 : 1.0,
              tintG: isTorch && !fixtureType ? flicker * 0.98 : 1.0,
              tintB: isTorch && !fixtureType ? flicker * 0.85 : 1.0,
              tintA: 1.0
            });
          }
          if (isTorch && !fixtureType) {
            const flicker = torchFlicker(flickerSeed, now);
            const rawHeight = Math.max(1, rawDrawEndY - rawDrawStartY);
            const glowRadius = Math.max(4, Math.floor(rawHeight * (0.55 + 0.2 * flicker)));
            const haloSize = Math.min(600, glowRadius * 2);
            const haloWorldRadius = (haloSize * 0.5) * Math.max(0.1, safeTransformY) / Math.max(1.0, focalLength);
            const n = torchFacingToNormal(torchFacing);
            const t = { x: -n.y, y: n.x };
            const faceCenterX = wx + 0.5 + n.x * 0.5;
            const faceCenterY = wy + 0.5 + n.y * 0.5;
            const haloCenterZ = spriteBaseZ + (TORCH_ANCHOR_RATIO - TORCH_FLAME_RATIO) * Math.max(0.1, spriteWorldHeight || TORCH_WORLD_HEIGHT);
            const haloCenter = projectWorldPointForWebGPU(faceCenterX, faceCenterY, haloCenterZ);
            const haloUPos = projectWorldPointForWebGPU(faceCenterX + t.x * haloWorldRadius, faceCenterY + t.y * haloWorldRadius, haloCenterZ);
            const haloUNeg = projectWorldPointForWebGPU(faceCenterX - t.x * haloWorldRadius, faceCenterY - t.y * haloWorldRadius, haloCenterZ);
            const haloVPos = projectWorldPointForWebGPU(faceCenterX, faceCenterY, haloCenterZ + haloWorldRadius);
            const haloVNeg = projectWorldPointForWebGPU(faceCenterX, faceCenterY, haloCenterZ - haloWorldRadius);
            webgpuTorchSprites.push({
              screenX: spriteScreenX,
              rawDrawStartY,
              rawDrawEndY,
              depth: Math.min(1.0, Math.max(0.0, (safeTransformY - depthBias) / depthFarDepth)),
              viewDist: safeTransformY,
              flickerSeed,
              wallFacing: !!torchFacing,
              wallFacingCode: encodeTorchFacing(torchFacing),
              haloCenterX: haloCenter ? haloCenter.x : spriteScreenX,
              haloCenterY: haloCenter ? haloCenter.y : (rawDrawStartY + rawDrawEndY) * 0.5,
              haloBasisUX: (haloUPos && haloUNeg) ? (haloUPos.x - haloUNeg.x) * 0.5 : 0.0,
              haloBasisUY: (haloUPos && haloUNeg) ? (haloUPos.y - haloUNeg.y) * 0.5 : 0.0,
              haloBasisVX: (haloVPos && haloVNeg) ? (haloVPos.x - haloVNeg.x) * 0.5 : 0.0,
              haloBasisVY: (haloVPos && haloVNeg) ? (haloVPos.y - haloVNeg.y) * 0.5 : 0.0,
              haloDepth: haloCenter ? Math.min(1.0, Math.max(0.0, haloCenter.depth + TORCH_HALO_DEPTH_PUSH)) : Math.min(1.0, Math.max(0.0, (safeTransformY - depthBias) / depthFarDepth + TORCH_HALO_DEPTH_PUSH))
            });
          }
          if (collectSpriteTorchRectsForWebGPU && !isTorch) {
            const insetX = Math.max(1, (drawRight - drawLeft) * 0.18);
            const insetY = Math.max(1, (drawEndY - drawStartY) * 0.12);
            pushSpriteVoxelRect(
              drawLeft + insetX,
              drawStartY + insetY,
              drawRight - insetX,
              drawEndY - insetY
            );
          }
      }
      // Character actors: Doom-style billboards (approved procedural sprites) + soft ground blob shadow.
      // Views: front / threeQuarter / side / back by camera yaw (mirrors for left/right). No voxel extrusion.
      // ALL visible dungeon actors. 2D combat-map sprites unchanged. Party Mode floor-under-feet clamp kept.
      for (const actor of characterVoxelActorsEarly) {
        const renderPos = this._getCharacterMazeRenderPosition(actor, now) || { x: actor.mazeX, y: actor.mazeY };
        const footX = Number.isFinite(renderPos.x) ? renderPos.x : actor.mazeX;
        const footY = Number.isFinite(renderPos.y) ? renderPos.y : actor.mazeY;
        // Continuous feet → cell under soles (not +0.5 snap which could pick a terrace edge)
        const cellX = Math.floor(footX);
        const cellY = Math.floor(footY);
        const cell = dungeon.cells?.[`${cellX},${cellY}`]
          || dungeon.cells?.[`${Math.floor(footX + 0.5)},${Math.floor(footY + 0.5)}`]
          || dungeon.cells?.[`${actor.mazeX},${actor.mazeY}`];
        if (!cell) continue;
        let floorH = typeof cell.floorHeight === 'number' ? cell.floorHeight : 0;
        // Only lift actors that fell onto a clearly lower disconnected terrace (same-room band).
        // Never pull them onto playerFloor when that would bury the camera-relative floor slab through them.
        const playerFloorH = playerFloor;
        if (Number.isFinite(playerFloorH) && (playerFloorH - floorH) > 0.45 && (playerFloorH - floorH) <= 1.55) {
          floorH = playerFloorH;
        }
        const wx = footX + 0.5;
        const wy = footY + 0.5;
        const dxp = wx - camX;
        const dyp = wy - camY;
        const distSq = dxp * dxp + dyp * dyp;
        if (distSq > VIS_RADIUS * VIS_RADIUS || distSq < 0.04) continue;
        const bb = this._getCharacterBillboard(actor, wx, wy, camX, camY, now);
        if (!bb) continue;
        const invDet = 1.0 / (planeX * dirY - dirX * planeY);
        const transformX = invDet * (dirY * dxp - dirX * dyp);
        const transformY = invDet * (-planeY * dxp + planeX * dyp);
        if (transformY <= 0.05) continue;
        const screenX = (width / 2) * (1 + transformX / transformY);
        const worldH = bb.worldHeight * bb.motion.heightScale;
        // Feet sit ON the walkable floor: clamp footInset so transparent padding cannot sink the figure
        // into the floor plane (that made the tan floor slab bisect winged characters).
        const inset = Math.max(0, Math.min(0.08, Number.isFinite(bb.footInset) ? bb.footInset : 0));
        const feetZ = floorH + 0.02;
        const baseZ = feetZ - inset * worldH;
        const screenH = worldH * focalLength / transformY;
        const screenW = screenH;
        const bottomY = horizon + (eyeZ - baseZ) * focalLength / transformY;
        const topY = bottomY - screenH;
        const left = screenX - screenW / 2;
        const right = screenX + screenW / 2;
        if (right < 0 || left >= width || bottomY < 0 || topY >= height) continue;
        // Strong depth pull so floor raycast depth does not win through the billboard mid-body
        const actorDepth = Math.min(1.0, Math.max(0.0, (transformY - 0.42) / depthFarDepth));
        const shadowWorldR = Math.max(0.18, Math.min(0.42, bb.worldHeight * 0.22));
        const shadowScreenW = shadowWorldR * 2.2 * focalLength / transformY;
        const shadowScreenH = shadowWorldR * 0.85 * focalLength / transformY;
        const shadowFloorZ = this._getRenderedFloorHeight(dungeon, wx, wy) + 0.005;
        const shadowFootScreenY = horizon + (eyeZ - shadowFloorZ) * focalLength / transformY;
        const shadowDepth = Math.min(1.0, Math.max(0.0, transformY / depthFarDepth));
        sprites.push({
          type: 'actorShadow',
          lightX: wx,
          lightY: wy,
          screenX,
          drawLeft: screenX - shadowScreenW * 0.5,
          drawRight: screenX + shadowScreenW * 0.5,
          drawStartY: shadowFootScreenY - shadowScreenH * 0.5,
          drawEndY: shadowFootScreenY + shadowScreenH * 0.5,
          rawDrawStartY: shadowFootScreenY - shadowScreenH * 0.5,
          rawDrawEndY: shadowFootScreenY + shadowScreenH * 0.5,
          depth: shadowDepth,
          viewDist: transformY,
          baseZ: shadowFloorZ,
          worldHeight: 0.01
        });
        sprites.push({
          type: 'actor',
          actorName: actor.name,
          actorTex: bb.tex,
          texImg: null,
          lightX: wx,
          lightY: wy,
          screenX,
          drawLeft: left,
          drawRight: right,
          drawStartY: topY,
          drawEndY: bottomY,
          rawDrawStartY: topY,
          rawDrawEndY: bottomY,
          depth: actorDepth,
          viewDist: transformY,
          baseZ,
          worldHeight: worldH,
          upperShift: bb.motion.upperShift * focalLength / transformY
        });
        interactiveBillboards.push({ type: 'character', character: actor, key: `${Math.floor(wx)},${Math.floor(wy)}`,
          x: wx, y: wy, label: actor.name, enabled: true, command: 'inspect character', distance: transformY, pixels: bb.pixels,
          screen: { left: left / width, right: right / width, top: topY / height, bottom: bottomY / height,
            upperShift: bb.motion.upperShift * focalLength / transformY / width } });
      }

      // Objects in Room: Doom-style item billboards standing on their floor cell (renderSceneItems.js)
      const sceneItems = (typeof window.getVisibleSceneObjects === 'function' && window.SceneItems) ? window.getVisibleSceneObjects() : [];
      for (const obj of sceneItems) {
        const cell = dungeon.cells?.[`${obj.x},${obj.y}`];
        if (!cell) continue;
        const wx = obj.x + 0.5, wy = obj.y + 0.5;
        const dxp = wx - camX, dyp = wy - camY;
        const distSq = dxp * dxp + dyp * dyp;
        if (distSq > VIS_RADIUS * VIS_RADIUS || distSq < 0.04) continue;
        const cachedItem = this._getItemBillboard(obj);
        if (!cachedItem) continue;
        const invDet = 1.0 / (planeX * dirY - dirX * planeY);
        const transformX = invDet * (dirY * dxp - dirX * dyp);
        const transformY = invDet * (-planeY * dxp + planeX * dyp);
        if (transformY <= 0.05) continue;
        const it = { ...cachedItem, worldHeight: window.SceneItems.worldHeight(transformY) };
        const baseZ = this._getItemBaseZ(dungeon, obj, it, now);
        const screenX = (width / 2) * (1 + transformX / transformY);
        const screenH = it.worldHeight * focalLength / transformY;
        const bottomY = horizon + (eyeZ - baseZ) * focalLength / transformY;
        const left = screenX - screenH / 2;
        if (left + screenH < 0 || left >= width || bottomY < 0 || bottomY - screenH >= height) continue;
        sprites.push({
          type: 'actor', actorName: 'item:' + obj.name, actorTex: it.tex, texImg: null, lightX: wx, lightY: wy, screenX,
          drawLeft: left, drawRight: left + screenH, drawStartY: bottomY - screenH, drawEndY: bottomY,
          rawDrawStartY: bottomY - screenH, rawDrawEndY: bottomY,
          depth: Math.min(1.0, Math.max(0.0, transformY / depthFarDepth)), viewDist: transformY, baseZ, worldHeight: it.worldHeight
        });
        const reachable = window.ItemInteractionUi?.reachable(dungeon, { x: playerWorldX, y: playerWorldY }, obj);
        interactiveBillboards.push({ type: 'item', item: obj, key: `${obj.x},${obj.y}`, x: wx, y: wy, label: obj.name,
          enabled: !!reachable, hint: reachable ? '' : 'Walk closer to take', distance: transformY, pixels: it.pixels,
          screen: { left: left / width, right: (left + screenH) / width, top: (bottomY - screenH) / height, bottom: bottomY / height } });
      }
      voxelCamera.billboards = interactiveBillboards;
      // Exterior dressing is render-only; discovery and actions must keep the saved room's identity.
      window.WorldInteractionUi?.updateFrame(window.currentDungeon, voxelCamera, this.canvas, { x: playerWorldX, y: playerWorldY });
      // Match the column scan range, using whole footprints so large roofs do not pop early.
      // These parts reuse the voxel pass but never become floor collision obstacles.
      this._citySkylineLod ||= {};
      const citySkyline=window.CitySkyline?.collect(dungeon,{x:playerWorldX,y:playerWorldY},this._citySkylineLod,
        {visible:bounds=>this.isVoxelBoxVisible(bounds.position,bounds.size,voxelCamera)});
      const encounterLandmarks = window.OutdoorDiscovery?.landmarkParts?.(dungeon, window.DungeonLife?.population()) || [];
      for (const part of [...(dungeon.sceneStructures || []), ...encounterLandmarks]) {
        if(citySkyline?.replaced.has(part))continue;
        const p = part.position, s = part.size;
        if (!p || !s || ![p.x, p.y, p.z, s.x, s.y, s.z].every(Number.isFinite) ||
            s.x <= 0 || s.y <= 0 || s.z <= 0) continue;
        // world1 CITY_PROPS: small street detail sets cullDistance (LOD) so dense districts stay cheap.
        const partRange = part.skyline === true ? 192 : Number.isFinite(part.cullDistance) ? Math.min(VOXEL_VIS_RADIUS, part.cullDistance) : VOXEL_VIS_RADIUS;
        if (p.x + s.x < playerX - partRange || p.x > playerX + partRange + 1 ||
            p.y + s.y < playerY - partRange || p.y > playerY + partRange + 1) continue;
        const mesh = this.getVoxelMesh(part.tile, dungeon);
        if (mesh) voxelInstances.push({ tileName: part.tile, mesh, modelPos: p, modelScale: s,
          retroSurface: this._retroSurfaceKind(part.tile, dungeon.tiles?.[part.tile]?.spriteSpec, part.role || '') });
      }
      for(const batch of citySkyline?.batches||[]){
        const {position,size}=batch.bounds;if(!this.isVoxelBoxVisible(position,size,voxelCamera))continue;
        voxelInstances.push({tileName:'city-skyline:'+batch.id,mesh:this.getCitySkylineMesh(batch),modelPos:position,modelScale:size});
      }
      for (const part of [...(window.SecretDoorsUi?.parts(dungeon) || []), ...(window.RoomHazardsUi?.parts(dungeon) || [])]) {
        const mesh = this.getVoxelMesh(part.tile, dungeon);
        if (mesh) voxelInstances.push({ tileName: part.tile, mesh, modelPos: part.position, modelScale: part.size });
      }
      for(const art of [...(dungeon.surfaceArt || []),...(dungeon.moldingArt || [])]){
        if(window.AncientScripts?.replacesClueOverlay(dungeon,art))continue;
        const p=art.position,s=art.size,x=Math.max(p.x,Math.min(p.x+s.x,playerX)),y=Math.max(p.y,Math.min(p.y+s.y,playerY));
        if(Math.hypot(x-playerX,y-playerY)>VOXEL_VIS_RADIUS)continue;
        const presented=window.SurfaceArt?.presentation(art,{dungeon,verticalCompensation:voxelCamera.artVerticalCompensation})||art;
        for(const module of window.StoneCarvings?.modules(presented)||[presented]){
          const mesh=this.getSurfaceArtMesh(module,textures,dungeon);
          if(mesh)voxelInstances.push({tileName:art.tile,mesh,modelPos:module.position,modelScale:module.size,
            lightAnchor:window.ArtPresentation?.lightAnchor(module)});
        }
      }
      for(const lamp of window.ArtPresentation?.lights(dungeon,camX,camY,VOXEL_VIS_RADIUS)||[])for(const flame of[false,true]){
        const mesh=this.getArtLampMesh(lamp,flame);
        const pose=flame?window.ArtPresentation.flamePose(lamp,torchFlicker((lamp.x+lamp.y)%7,now)):lamp;
        if(mesh)voxelInstances.push({tileName:lamp.id,mesh,modelPos:pose.position,modelScale:pose.size});
      }
      voxelInstances.push(...actorVoxelInstances);
      let visibleVoxelCount = 0;
      for (const instance of voxelInstances) {
        if (!this.isVoxelBoxVisible(instance.modelPos, instance.modelScale, voxelCamera)) {
          culledVoxels++;
        } else {
          voxelInstances[visibleVoxelCount++] = instance;
        }
      }
      voxelInstances.length = visibleVoxelCount;
      // Emissive facade halos follow opaque bodies, retain depth testing, and never write depth.
      voxelInstances.sort((a,b)=>Number(!!a.mesh.skylineGlow)-Number(!!b.mesh.skylineGlow));
      if (startupFrame) this.reportStartupStage('voxel-instances-ready');
      webgpuOverlaySprites.sort((a, b) => b.depth - a.depth);
      webgpuTorchFlameSprites.sort((a, b) => b.depth - a.depth);

      // Voxel pass for pillars/custom tiles (depth-tested against raycast walls)
      const voxelStartedAt = performance.now();
      if (this.voxelProgram && voxelInstances.length > 0) {
        gl.useProgram(this.voxelProgram);
      setRetroPhase(gl, this.voxelProgram, now);
        gl.disable(gl.BLEND);

        const wasCull = gl.isEnabled(gl.CULL_FACE);
        gl.disable(gl.CULL_FACE);

        gl.uniform2f(this.voxelUniforms.resolution, width, height);
        gl.uniform2f(this.voxelUniforms.camPos, camX, camY);
        gl.uniform2f(this.voxelUniforms.camDir, dirX, dirY);
        gl.uniform2f(this.voxelUniforms.plane, planeX, planeY);
        gl.uniform1f(this.voxelUniforms.focalLength, focalLength);
        gl.uniform1f(this.voxelUniforms.eyeZ, eyeZ);
        gl.uniform1f(this.voxelUniforms.viewShift, viewShift);
        gl.uniform1f(this.voxelUniforms.depthFarDepth, depthFarDepth);
        if (this.voxelUniforms.depthShadeScale) {
          gl.uniform1f(this.voxelUniforms.depthShadeScale, voxelShadeScale);
        }
        if (this.voxelUniforms.shadowStrength) {
          gl.uniform1f(this.voxelUniforms.shadowStrength, shadowStrengthClamped);
        }
        if (this.voxelUniforms.highlightBoost) {
          gl.uniform1f(this.voxelUniforms.highlightBoost, highlightBoostClamped);
        }
        if (this.voxelUniforms.torchLightScale) {
          gl.uniform1f(this.voxelUniforms.torchLightScale, torchLightScaleClamped * voxelGlTorchFallbackScale);
        }
        if (this.voxelUniforms.gridSize) {
          gl.uniform2i(this.voxelUniforms.gridSize, this.gridW, this.gridH);
        }
        if (this.voxelUniforms.flipY) {
          gl.uniform1i(this.voxelUniforms.flipY, 0);
        }
        let baseVoxelDepthBias = 0.0;
        if (this.voxelUniforms.depthBias) {
          baseVoxelDepthBias = Number.isFinite(window.VOXEL_DEPTH_BIAS)
            ? window.VOXEL_DEPTH_BIAS
            : 0.0;
          gl.uniform1f(this.voxelUniforms.depthBias, baseVoxelDepthBias);
        }
        gl.uniform2f(this.voxelUniforms.lightDir, lighting.dirX, lighting.dirY);
        gl.uniform1f(this.voxelUniforms.lightElev, lighting.elevation);
        gl.uniform1f(this.voxelUniforms.lightIntensity, lighting.intensity);
        if (this.voxelUniforms.torchRadiusScale) {
          gl.uniform1f(this.voxelUniforms.torchRadiusScale, torchRadiusVoxelScaleClamped);
        }
        if (this.voxelUniforms.cells) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.cellTex);
          gl.uniform1i(this.voxelUniforms.cells, 0);
        }

        gl.enableVertexAttribArray(this.voxelAttribs.pos);
        gl.enableVertexAttribArray(this.voxelAttribs.norm);
        gl.enableVertexAttribArray(this.voxelAttribs.color);

        const stride = 9 * 4;
        for (const inst of voxelInstances) {
          if (this.voxelUniforms.retroSurface) gl.uniform1f(this.voxelUniforms.retroSurface, fullbright ?
            inst.retroSurface ?? this._retroSurfaceKind(inst.tileName, dungeon.tiles?.[inst.tileName]?.spriteSpec) : 0);
          if (this.voxelUniforms.torchCount) {
            const centerX = inst.lightAnchor?.x ?? inst.modelPos.x + inst.modelScale.x * 0.5;
            const centerY = inst.lightAnchor?.y ?? inst.modelPos.y + inst.modelScale.y * 0.5;
            const getInstanceLights=inst.mesh.lightingScope==='art'?getArtTorchUniformData:getTorchUniformData;
            const torchData = inst.mesh.torchLimit===0 ? {count:0} : getInstanceLights(centerX, centerY, inst.mesh.torchRadiusScale ?? torchRadiusVoxelScaleClamped);
            const voxelTorchCount = driveVoxelTorchFromWebGPU
              ? Math.min(torchData.count, voxelGlTorchFallbackMax, inst.mesh.torchLimit ?? MAX_TORCH_LIGHTS)
              : Math.min(torchData.count, inst.mesh.torchLimit ?? MAX_TORCH_LIGHTS);
            gl.uniform1i(this.voxelUniforms.torchCount, voxelTorchCount);
            if (voxelTorchCount > 0) {
              gl.uniform3fv(this.voxelUniforms.torchPos, torchData.posArr.subarray(0, voxelTorchCount * 3));
              gl.uniform1fv(this.voxelUniforms.torchRadius, torchData.radiusArr.subarray(0, voxelTorchCount));
              gl.uniform1fv(this.voxelUniforms.torchIntensity, torchData.intensityArr.subarray(0, voxelTorchCount));
              gl.uniform3fv(this.voxelUniforms.torchColor, torchData.colorArr.subarray(0, voxelTorchCount * 3));
            }
          }
          const passes = inst.mesh.passes || [inst.mesh];
          for (const pass of passes) {
            if(this.voxelUniforms.skylineGlow)gl.uniform1f(this.voxelUniforms.skylineGlow,inst.mesh.skylineGlow?1:0);
            if (this.voxelUniforms.torchRadiusScale) {
              gl.uniform1f(this.voxelUniforms.torchRadiusScale, pass.torchRadiusScale ?? torchRadiusVoxelScaleClamped);
            }
            if (this.voxelUniforms.shadowStrength) {
              gl.uniform1f(this.voxelUniforms.shadowStrength, pass.shadowStrength ?? shadowStrengthClamped);
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, pass.vbo);
            gl.vertexAttribPointer(this.voxelAttribs.pos, 3, gl.FLOAT, false, stride, 0);
            gl.vertexAttribPointer(this.voxelAttribs.norm, 3, gl.FLOAT, false, stride, 12);
            gl.vertexAttribPointer(this.voxelAttribs.color, 3, gl.FLOAT, false, stride, 24);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pass.ibo);
            if (pass.depthOnly) {
              gl.colorMask(false, false, false, false);
              gl.depthMask(true);
            } else if (pass.depthTestOnly) {
              gl.colorMask(true, true, true, true);
              gl.depthMask(false);
            } else {
              gl.colorMask(true, true, true, true);
              gl.depthMask(true);
            }
            gl.depthFunc(gl.LEQUAL);
            if(inst.mesh.skylineGlow){gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);gl.depthMask(false);}
            if (this.voxelUniforms.toneShadow) {
              const shadow = pass.toneShadow || [0.2, 0.2, 0.2];
              const mid = pass.toneMid || [0.5, 0.5, 0.5];
              const high = pass.toneHighlight || [0.9, 0.9, 0.9];
              gl.uniform3f(this.voxelUniforms.toneShadow, shadow[0], shadow[1], shadow[2]);
              gl.uniform3f(this.voxelUniforms.toneMid, mid[0], mid[1], mid[2]);
              gl.uniform3f(this.voxelUniforms.toneHighlight, high[0], high[1], high[2]);
            }
            if (this.voxelUniforms.unlit) {
              const luminous=!!window.GenreLights?.emission(dungeon.tiles?.[inst.tileName]?.spriteSpec);
              gl.uniform1f(this.voxelUniforms.unlit, inst.mesh.lightingScope==='skyline' ? 1.0 : fullbright ? (inst.mesh.lightingScope==='art' ? (pass.unlit ? 1.0 : 3.0) : 2.0) : luminous ? 4.0 : pass.unlit ? 1.0 : 0.0);
            }
            if (this.voxelUniforms.toonSteps) {
              gl.uniform1f(this.voxelUniforms.toonSteps, Number.isFinite(pass.toonSteps) ? pass.toonSteps : 3.0);
            }
            if (this.voxelUniforms.depthBias) {
              const bias = baseVoxelDepthBias + (Number.isFinite(pass.depthBias) ? pass.depthBias : 0.0);
              gl.uniform1f(this.voxelUniforms.depthBias, bias);
            }
            gl.uniform3f(this.voxelUniforms.modelPos, inst.modelPos.x, inst.modelPos.y, inst.modelPos.z);
            gl.uniform3f(this.voxelUniforms.modelScale, inst.modelScale.x, inst.modelScale.y, inst.modelScale.z);
            if (fullbright && inst.tileName && inst.mesh.lightingScope !== 'art' && inst.mesh.lightingScope !== 'skyline' && !pass.depthOnly && this.voxelUniforms.retroInk) {
              // Dilate the real mesh in screen space, with depth testing but no depth
              // writes. The unchanged fill covers its interior; openings stay open.
              gl.uniform1f(this.voxelUniforms.retroInk, 1);
              gl.depthMask(false);
              gl.drawElementsInstanced(gl.TRIANGLES, pass.count, gl.UNSIGNED_SHORT, 0, 4);
              gl.depthMask(!pass.depthTestOnly);
              gl.uniform1f(this.voxelUniforms.retroInk, 0);
              retroOutlineDrawCalls++;
            }
            gl.drawElements(gl.TRIANGLES, pass.count, gl.UNSIGNED_SHORT, 0);
            if(inst.mesh.skylineGlow){gl.disable(gl.BLEND);gl.depthMask(true);}
            voxelDrawCalls++;
            voxelIndices += pass.count;
            if(this.voxelUniforms.skylineGlow)gl.uniform1f(this.voxelUniforms.skylineGlow,0);
            if (pass.depthOnly || pass.depthTestOnly) {
              gl.colorMask(true, true, true, true);
              gl.depthMask(true);
            }
          }
        }

        if (wasCull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
      }

      this.pruneCitySkylineMeshes(new Set((citySkyline?.batches||[]).map(batch=>batch.id)));
      const voxelsSubmittedAt = performance.now();
      // Sort by distance (farthest first for correct blending)
      sprites.sort((a, b) => b.depth - a.depth);

      this.buildHaloTexture();
      this.buildBlobShadowTexture();
      this.buildFlameTexture();

      gl.useProgram(this.spriteProgram);
      setRetroPhase(gl, this.spriteProgram, now);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuffer);
      if (this.spriteUniforms.fullbright) gl.uniform1f(this.spriteUniforms.fullbright, fullbright ? 1 : 0);
      gl.enableVertexAttribArray(this.spriteAttribs.pos);
      gl.enableVertexAttribArray(this.spriteAttribs.uv);
      gl.enableVertexAttribArray(this.spriteAttribs.depth);

      const stride = 5 * 4;
      gl.vertexAttribPointer(this.spriteAttribs.pos, 2, gl.FLOAT, false, stride, 0);
      gl.vertexAttribPointer(this.spriteAttribs.uv, 2, gl.FLOAT, false, stride, 8);
      gl.vertexAttribPointer(this.spriteAttribs.depth, 1, gl.FLOAT, false, stride, 16);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (this.spriteUniforms.shadowStrength) {
        gl.uniform1f(this.spriteUniforms.shadowStrength, shadowStrengthClamped);
      }
      const projectWorldPoint = (wx, wy, wz) => {
        const relX = wx - camX;
        const relY = wy - camY;
        const invDet = 1.0 / (planeX * dirY - dirX * planeY);
        const tx = invDet * (dirY * relX - dirX * relY);
        const ty = invDet * (-planeY * relX + planeX * relY);
        if (ty <= 0.02) return null;
        return {
          x: (width * 0.5) * (1.0 + tx / ty),
          y: horizon + (eyeZ - wz) * focalLength / ty,
          depth: Math.min(1.0, Math.max(0.0, ty / depthFarDepth)),
          viewDist: ty
        };
      };
      const smoothstep = (edge0, edge1, x) => {
        const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
        return t * t * (3 - 2 * t);
      };
      for (const spr of sprites) {
        if (this.spriteUniforms.emissive) gl.uniform1f(this.spriteUniforms.emissive, spr.emissive ? 1 : 0);
        if (fullbright && spr.type === 'actorShadow') continue;
        if (this.spriteUniforms.haloMode) {
          gl.uniform1f(this.spriteUniforms.haloMode, 0.0);
        }
        if (this.spriteUniforms.haloDepthSpan) {
          gl.uniform1f(this.spriteUniforms.haloDepthSpan, 0.0);
        }
        if (this.spriteUniforms.haloCapMin) {
          gl.uniform1f(this.spriteUniforms.haloCapMin, 0.0);
        }
        if (this.spriteUniforms.haloClipDir) {
          gl.uniform2f(this.spriteUniforms.haloClipDir, 1.0, 0.0);
        }
        if (this.spriteUniforms.haloClipSpan) {
          gl.uniform2f(this.spriteUniforms.haloClipSpan, 1.0, 1.0);
        }
        if (this.spriteUniforms.torchCount) {
          if (driveSpriteTorchFromWebGPU) {
            gl.uniform1i(this.spriteUniforms.torchCount, 0);
          } else {
            const torchData = spr.type === 'torch'
              ? torchUniformData
              : getTorchUniformData(spr.lightX, spr.lightY, 1.0);
            gl.uniform1i(this.spriteUniforms.torchCount, torchData.count);
            gl.uniform3fv(this.spriteUniforms.torchPos, torchData.posArr);
            gl.uniform1fv(this.spriteUniforms.torchRadius, torchData.radiusArr);
            gl.uniform1fv(this.spriteUniforms.torchIntensity, torchData.intensityArr);
            gl.uniform3fv(this.spriteUniforms.torchColor, torchData.colorArr);
          }
        }
        if (spr.type === 'actorShadow') {
          this.buildBlobShadowTexture();
          if (this.blobShadowTex) {
            const x0 = (spr.drawLeft / width) * 2 - 1, x1 = (spr.drawRight / width) * 2 - 1;
            const y0 = 1 - (spr.drawEndY / height) * 2, y1 = 1 - (spr.drawStartY / height) * 2;
            const verts = new Float32Array([
              x0, y0, 0, 1, spr.depth,
              x1, y0, 1, 1, spr.depth,
              x0, y1, 0, 0, spr.depth,
              x1, y1, 1, 0, spr.depth
            ]);
            gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, this.blobShadowTex);
            gl.uniform1i(this.spriteUniforms.tex, 0);
            gl.uniform2f(this.spriteUniforms.lightDir, lighting.dirX, lighting.dirY);
            gl.uniform1f(this.spriteUniforms.lightElev, lighting.elevation);
            gl.uniform1f(this.spriteUniforms.lightIntensity, 0.0);
            gl.uniform1f(this.spriteUniforms.profile, 0.0);
            gl.uniform1f(this.spriteUniforms.depthAmount, 0.0);
            gl.uniform3f(this.spriteUniforms.spritePos, spr.lightX, spr.lightY, spr.baseZ);
            gl.uniform1f(this.spriteUniforms.spriteHeight, 0.01);
            gl.uniform1f(this.spriteUniforms.spriteVFlip, 0.0);
            if (this.spriteUniforms.depthShadeScale) gl.uniform1f(this.spriteUniforms.depthShadeScale, 1.0);
            if (this.spriteUniforms.alphaCut) gl.uniform1f(this.spriteUniforms.alphaCut, 0.02);
            if (this.spriteUniforms.tint) gl.uniform4f(this.spriteUniforms.tint, 0.05, 0.04, 0.03, 0.62);
            if (this.spriteUniforms.torchCount) gl.uniform1i(this.spriteUniforms.torchCount, 0);
            // Per-pixel floor-plane depth keeps the decal above the floor while
            // pillars, walls and voxel scenery in front still occlude it.
            if (this.spriteUniforms.groundShadowProjection) gl.uniform4f(this.spriteUniforms.groundShadowProjection,
              height, horizon, (eyeZ - spr.baseZ) * focalLength, depthFarDepth);
            gl.depthMask(false);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.depthMask(true);
            if (this.spriteUniforms.groundShadowProjection) gl.uniform4f(this.spriteUniforms.groundShadowProjection, 0, 0, 0, 0);
            if (this.spriteUniforms.tint) gl.uniform4f(this.spriteUniforms.tint, 1, 1, 1, 1);
            if (this.spriteUniforms.alphaCut) gl.uniform1f(this.spriteUniforms.alphaCut, 0.5);
          }
          continue;
        }
        if (spr.type === 'actor') {
          this._drawCharacterBillboard(spr, width, height, lighting, depthShadeScale);
          continue;
        }
        const tex = spr.texImg ? this.getSpriteTexture(spr.texImg) : null;

        // Main sprite
        if (tex) {
          const meta = (window.dungeonTexturesMeta && spr.texName)
            ? window.dungeonTexturesMeta[spr.texName]
            : null;
          const profile = meta?.profile || (spr.texName === 'pillar' ? 'cylinder' : 'flat');
          const depthAmount = typeof meta?.depth === 'number' ? meta.depth : 0.65;

          // Avoid the "squashed" look when the sprite is clipped by the top of the screen:
          // preserve the *raw* projected bounds and crop UVs to match the visible slice.

          const rawH = Math.max(1, spr.rawDrawEndY - spr.rawDrawStartY);

          // Because getSpriteTexture() uploads with UNPACK_FLIP_Y_WEBGL = true,
          // V=0 is the *top* of the original image and V=1 is the bottom.
          const vAtY = (y) => (y - spr.rawDrawStartY) / rawH; // top=0, bottom=1

          let topV = Math.max(0, Math.min(1, vAtY(spr.drawStartY)));
          let bottomV = Math.max(0, Math.min(1, vAtY(spr.drawEndY)));
          if (spr.type === 'torch') {
            topV = 1 - topV;
            bottomV = 1 - bottomV;
          } else if (spr.texName === 'pillar' || (spr.texName && spr.texName.startsWith('custom_'))) {
            topV = 1 - topV;
            bottomV = 1 - bottomV;
          }

          //const rawH = Math.max(1, spr.rawDrawEndY - spr.rawDrawStartY);
          //const vAtY = (y) => 1 - (y - spr.rawDrawStartY) / rawH; // canvas-style: top=1, bottom=0
          //const topV = Math.max(0, Math.min(1, vAtY(spr.drawStartY)));
          //const bottomV = Math.max(0, Math.min(1, vAtY(spr.drawEndY)));
          const verts = new Float32Array([
            (spr.drawLeft / width) * 2 - 1, 1 - (spr.drawEndY / height) * 2, 0, bottomV, spr.depth,
            (spr.drawRight / width) * 2 - 1, 1 - (spr.drawEndY / height) * 2, 1, bottomV, spr.depth,
            (spr.drawLeft / width) * 2 - 1, 1 - (spr.drawStartY / height) * 2, 0, topV, spr.depth,
            (spr.drawRight / width) * 2 - 1, 1 - (spr.drawStartY / height) * 2, 1, topV, spr.depth
          ]);
          gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.uniform1i(this.spriteUniforms.tex, 0);
          gl.uniform2f(this.spriteUniforms.lightDir, lighting.dirX, lighting.dirY);
          gl.uniform1f(this.spriteUniforms.lightElev, lighting.elevation);
          gl.uniform1f(this.spriteUniforms.lightIntensity, lighting.intensity);
          gl.uniform1f(this.spriteUniforms.profile, (profile === 'cylinder' || profile === 'slab') ? 1.0 : 0.0);
          gl.uniform1f(this.spriteUniforms.depthAmount, depthAmount);
          gl.uniform3f(this.spriteUniforms.spritePos, spr.lightX, spr.lightY, spr.baseZ);
          gl.uniform1f(this.spriteUniforms.spriteHeight, spr.worldHeight || 1.0);
          gl.uniform1f(this.spriteUniforms.spriteVFlip, (spr.texName === 'pillar' || (spr.texName && spr.texName.startsWith('custom_'))) ? 1.0 : 0.0);
          if (this.spriteUniforms.depthShadeScale) {
            gl.uniform1f(this.spriteUniforms.depthShadeScale, spr.type === 'torch' ? 0.0 : depthShadeScale);
          }

          if (spr.type === 'torch') {
            const flicker = torchFlicker(spr.flickerSeed, now);
            gl.uniform1f(this.spriteUniforms.depthAmount, 0.0);
            gl.uniform1f(this.spriteUniforms.spriteHeight, 0.0);
            gl.uniform4f(this.spriteUniforms.tint, flicker * 1.1, flicker * 0.98, flicker * 0.85, 1.0);
          } else {
            gl.uniform4f(this.spriteUniforms.tint, 1.0, 1.0, 1.0, 1.0);
          }
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        if (spr.type !== 'torch' && !spr.fixtureType) continue;

        const fixture=window.GenreLights?.TYPES[spr.fixtureType];
        const haloColor=fixture ? window.GenreLights.rgb({color:fixture.color}) : [1,.9,.7];
        const flicker = fixture ? fixture.curve(spr.flickerSeed,now/1000) : torchFlicker(spr.flickerSeed, now);
        // Use the same flame sizing math as the canvas pass so it doesn't look huge at distance.
        const rawHeight = Math.max(1, spr.rawDrawEndY - spr.rawDrawStartY);
        const flameCenterY = spr.rawDrawStartY + rawHeight * (fixture ? .5 : TORCH_FLAME_RATIO);
        const flameH = Math.max(3, Math.floor(rawHeight * (0.22 + 0.1 * flicker)));
        const flameW = Math.max(2, Math.floor(flameH * 0.55));
        const flameLeft = Math.floor(spr.screenX - flameW / 2);
        const flameRight = flameLeft + flameW;
        const flickerShift = Math.round((flicker - 0.8) * 2);
        const flameBottom = flameCenterY + flickerShift;
        const flameTop = flameBottom - flameH;

        if (driveHaloFlameFromWebGPU) {
          if (!fixture && flameRight >= 0 && flameLeft < width && flameBottom >= 0 && flameTop < height) {
            const flameDepth = Math.max(0.0, spr.depth - TORCH_FLAME_DEPTH_BIAS);
            webgpuTorchFlameVerts.push(
              (flameLeft / width) * 2 - 1, 1 - (flameBottom / height) * 2, 0, 1, flameDepth, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker,
              (flameRight / width) * 2 - 1, 1 - (flameBottom / height) * 2, 1, 1, flameDepth, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker,
              (flameLeft / width) * 2 - 1, 1 - (flameTop / height) * 2, 0, 0, flameDepth, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker,
              (flameRight / width) * 2 - 1, 1 - (flameBottom / height) * 2, 1, 1, flameDepth, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker,
              (flameLeft / width) * 2 - 1, 1 - (flameTop / height) * 2, 0, 0, flameDepth, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker,
              (flameRight / width) * 2 - 1, 1 - (flameTop / height) * 2, 1, 0, flameDepth, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker
            );
          }

          if (this.haloTex) {
            const glowRadius = Math.max(4, Math.floor(rawHeight * (0.55 + 0.2 * flicker)));
            const haloSize = Math.min(600, glowRadius * 2);
            const haloCenterY = flameCenterY;
            const haloWorldRadius = (haloSize * 0.5) * Math.max(0.1, spr.viewDist || 0.1) / Math.max(1.0, focalLength);
            let haloDepthSpan = Math.min(0.04, Math.max(0.0002, haloWorldRadius / Math.max(1e-3, depthFarDepth)));
            let haloCapMin = 0.75;
            let haloVerts = null;
            const haloFoldMeshes = [];
            let haloVertexCount = 0;
            const hasWallFacing = !!spr.torchFacing;
            if (hasWallFacing) {
              const n = torchFacingToNormal(spr.torchFacing);
              const haloAnchorX = spr.lightX + n.x * 0.01;
              const haloAnchorY = spr.lightY + n.y * 0.01;
              if (torchOcclusion && !hasLineOfSight(camX, camY, haloAnchorX, haloAnchorY)) {
                haloVerts = null;
              } else {
                const t = { x: -n.y, y: n.x };
                const toCamX = camX - spr.lightX;
                const toCamY = camY - spr.lightY;
                const toCamLen = Math.hypot(toCamX, toCamY);
                const facing = toCamLen > 1e-4
                  ? Math.max(0.0, (n.x * toCamX + n.y * toCamY) / toCamLen)
                  : 1.0;
                const wallDepthBias = TORCH_HALO_DEPTH_PUSH * (0.55 + 0.45 * facing);
                const torchCellX = Number.isFinite(spr.cellX) ? spr.cellX : Math.floor(spr.lightX);
                const torchCellY = Number.isFinite(spr.cellY) ? spr.cellY : Math.floor(spr.lightY);
                const frontCellX = torchCellX + n.x;
                const frontCellY = torchCellY + n.y;
                const faceCenterX = torchCellX + 0.5 + n.x * 0.5;
                const faceCenterY = torchCellY + 0.5 + n.y * 0.5;
                const faceHalfSpan = 0.5;
                const cellAt = (x, y) => ({ x: Math.floor(x), y: Math.floor(y) });
                const isSolidCellXY = (cx, cy) => {
                  const ccell = dungeon.cells?.[`${cx},${cy}`];
                  return isSolidCell(ccell);
                };
                const isSolidAt = (x, y) => {
                  const cxy = cellAt(x, y);
                  return isSolidCellXY(cxy.x, cxy.y);
                };
                const getFoldSide = (side) => {
                  const cornerX = faceCenterX + t.x * faceHalfSpan * side;
                  const cornerY = faceCenterY + t.y * faceHalfSpan * side;
                  const edgeFrontX = frontCellX + t.x * side;
                  const edgeFrontY = frontCellY + t.y * side;
                  if (isSolidCellXY(edgeFrontX, edgeFrontY)) {
                    return {
                      cornerX,
                      cornerY,
                      tangentX: n.x * side,
                      tangentY: n.y * side
                    };
                  }
                  const mCandidates = [
                    { x: t.x * side, y: t.y * side },
                    { x: -t.x * side, y: -t.y * side }
                  ];
                  const eps = 0.08;
                  for (const m of mCandidates) {
                    const back = cellAt(cornerX - m.x * eps, cornerY - m.y * eps);
                    const front = cellAt(cornerX + m.x * eps, cornerY + m.y * eps);
                    const backSolid = isSolidAt(cornerX - m.x * eps, cornerY - m.y * eps);
                    const frontOpen = !isSolidAt(cornerX + m.x * eps, cornerY + m.y * eps);
                    const backIsTorchCell = (back.x === torchCellX && back.y === torchCellY);
                    const frontIsTorchCell = (front.x === torchCellX && front.y === torchCellY);
                    if (!(backSolid && frontOpen)) continue;
                    if (backIsTorchCell || frontIsTorchCell) continue;
                    return {
                      cornerX,
                      cornerY,
                      tangentX: n.x * side,
                      tangentY: n.y * side
                    };
                  }
                  return null;
                };
                const foldPos = getFoldSide(1);
                const foldNeg = getFoldSide(-1);
                const haloCenterZ = spr.baseZ + (TORCH_ANCHOR_RATIO - (fixture ? .5 : TORCH_FLAME_RATIO)) * Math.max(0.1, spr.worldHeight || TORCH_WORLD_HEIGHT);
                const c = projectWorldPoint(faceCenterX, faceCenterY, haloCenterZ);
                haloDepthSpan = 0.0;
                haloCapMin = 0.0;
                const computeBasisScale = (radius) => {
                  const refUPos = projectWorldPoint(
                    faceCenterX + t.x * radius,
                    faceCenterY + t.y * radius,
                    haloCenterZ
                  );
                  const refUNeg = projectWorldPoint(
                    faceCenterX - t.x * radius,
                    faceCenterY - t.y * radius,
                    haloCenterZ
                  );
                  const refVPos = projectWorldPoint(faceCenterX, faceCenterY, haloCenterZ + radius);
                  const refVNeg = projectWorldPoint(faceCenterX, faceCenterY, haloCenterZ - radius);
                  if (!(refUPos && refUNeg && refVPos && refVNeg)) return 1.0;
                  const ux = 0.5 * (refUPos.x - refUNeg.x);
                  const uy = 0.5 * (refUPos.y - refUNeg.y);
                  const vx = 0.5 * (refVPos.x - refVNeg.x);
                  const vy = 0.5 * (refVPos.y - refVNeg.y);
                  const uLen = Math.hypot(ux, uy);
                  const vLen = Math.hypot(vx, vy);
                  if (uLen <= 1e-5 || vLen <= 1e-5) return 1.0;
                  const ratio = Math.max(0.85, Math.min(1.45, vLen / uLen));
                  const circularMix = Math.pow(Math.max(0.0, Math.min(1.0, facing)), 1.2);
                  return 1.0 + (ratio - 1.0) * circularMix;
                };
                const buildWallHaloMesh = (radius, segments) => {
                  if (!c) return null;
                  const grid = Math.max(2, segments | 0);
                  const row = grid + 1;
                  const points = new Array(row * row);
                  const basisScale = computeBasisScale(radius);
                  const basisTx = t.x * basisScale;
                  const basisTy = t.y * basisScale;
                  for (let iy = 0; iy <= grid; iy++) {
                    const vv = -1 + (2 * iy) / grid;
                    for (let ix = 0; ix <= grid; ix++) {
                      const uu = -1 + (2 * ix) / grid;
                      const p = projectWorldPoint(
                        faceCenterX + basisTx * radius * uu,
                        faceCenterY + basisTy * radius * uu,
                        haloCenterZ + radius * vv
                      );
                      if (!p) return null;
                      points[iy * row + ix] = p;
                    }
                  }
                  const vertCount = grid * grid * 6;
                  const out = new Float32Array(vertCount * 5);
                  let o = 0;
                  const emit = (pt, u, v) => {
                    out[o++] = (pt.x / width) * 2 - 1;
                    out[o++] = 1 - (pt.y / height) * 2;
                    out[o++] = u;
                    out[o++] = v;
                    out[o++] = Math.min(1.0, Math.max(0.0, pt.depth - wallDepthBias));
                  };
                  for (let iy = 0; iy < grid; iy++) {
                    const v0 = iy / grid;
                    const v1 = (iy + 1) / grid;
                    for (let ix = 0; ix < grid; ix++) {
                      const u0 = ix / grid;
                      const u1 = (ix + 1) / grid;
                      const p00 = points[iy * row + ix];
                      const p10 = points[iy * row + ix + 1];
                      const p01 = points[(iy + 1) * row + ix];
                      const p11 = points[(iy + 1) * row + ix + 1];
                      emit(p00, u0, v0);
                      emit(p10, u1, v0);
                      emit(p11, u1, v1);
                      emit(p00, u0, v0);
                      emit(p11, u1, v1);
                      emit(p01, u0, v1);
                    }
                  }
                  return { verts: out, count: vertCount, basisScale, radius };
                };
                const buildFoldHaloMesh = (fold, side, radius, segments, basisScale) => {
                  if (!fold) return null;
                  const scaledRadius = Math.max(1e-4, basisScale * radius);
                  const uEdge = faceHalfSpan / scaledRadius;
                  if (uEdge >= 1.0) return null;
                  const grid = Math.max(2, segments | 0);
                  const uSteps = Math.max(1, Math.round(grid * (1.0 - uEdge)));
                  const vSteps = grid;
                  const row = uSteps + 1;
                  const points = new Array((vSteps + 1) * row);
                  for (let iy = 0; iy <= vSteps; iy++) {
                    const vv = -1 + (2 * iy) / vSteps;
                    for (let ix = 0; ix <= uSteps; ix++) {
                      const alpha = ix / uSteps;
                      const uu = side > 0
                        ? (uEdge + (1.0 - uEdge) * alpha)
                        : (-uEdge - (1.0 - uEdge) * alpha);
                      const over = Math.max(0.0, Math.abs(scaledRadius * uu) - faceHalfSpan);
                      const p = projectWorldPoint(
                        fold.cornerX + fold.tangentX * over,
                        fold.cornerY + fold.tangentY * over,
                        haloCenterZ + radius * vv
                      );
                      if (!p) return null;
                      points[iy * row + ix] = { pt: p, uu, vv };
                    }
                  }
                  const vertCount = uSteps * vSteps * 6;
                  if (vertCount <= 0) return null;
                  const out = new Float32Array(vertCount * 5);
                  let o = 0;
                  const emit = (node) => {
                    out[o++] = (node.pt.x / width) * 2 - 1;
                    out[o++] = 1 - (node.pt.y / height) * 2;
                    out[o++] = (node.uu + 1.0) * 0.5;
                    out[o++] = (node.vv + 1.0) * 0.5;
                    out[o++] = Math.min(1.0, Math.max(0.0, node.pt.depth - wallDepthBias));
                  };
                  for (let iy = 0; iy < vSteps; iy++) {
                    for (let ix = 0; ix < uSteps; ix++) {
                      const p00 = points[iy * row + ix];
                      const p10 = points[iy * row + ix + 1];
                      const p01 = points[(iy + 1) * row + ix];
                      const p11 = points[(iy + 1) * row + ix + 1];
                      emit(p00);
                      emit(p10);
                      emit(p11);
                      emit(p00);
                      emit(p11);
                      emit(p01);
                    }
                  }
                  return { verts: out, count: vertCount };
                };
                let probeRadius = haloWorldRadius;
                for (let i = 0; i < 6; i++) {
                  const mesh = buildWallHaloMesh(probeRadius, 6);
                  if (mesh) {
                    haloVerts = mesh.verts;
                    haloVertexCount = mesh.count;
                    const posFoldMesh = buildFoldHaloMesh(foldPos, 1, mesh.radius, 6, mesh.basisScale);
                    const negFoldMesh = buildFoldHaloMesh(foldNeg, -1, mesh.radius, 6, mesh.basisScale);
                    if (posFoldMesh) haloFoldMeshes.push(posFoldMesh);
                    if (negFoldMesh) haloFoldMeshes.push(negFoldMesh);
                    break;
                  }
                  probeRadius *= 0.65;
                }
              }
            }

            if (!haloVerts && !hasWallFacing) {
              const haloLeft = Math.floor(spr.screenX - haloSize / 2);
              const haloRight = haloLeft + haloSize;
              const haloTop = haloCenterY - haloSize / 2;
              const haloBottom = haloCenterY + haloSize / 2;
              const haloDepth = Math.min(1.0, spr.depth + TORCH_HALO_DEPTH_PUSH);
              haloVerts = new Float32Array([
                (haloLeft / width) * 2 - 1, 1 - (haloBottom / height) * 2, 0, 1, haloDepth,
                (haloRight / width) * 2 - 1, 1 - (haloBottom / height) * 2, 1, 1, haloDepth,
                (haloLeft / width) * 2 - 1, 1 - (haloTop / height) * 2, 0, 0, haloDepth,
                (haloRight / width) * 2 - 1, 1 - (haloTop / height) * 2, 1, 0, haloDepth
              ]);
              haloVertexCount = 4;
            }

            if (haloVerts) {
              const glowAlpha = Math.min(0.6, 0.22 + 0.25 * flicker);
              appendTorchFxMesh(webgpuTorchHaloVerts, haloVerts, ...haloColor, glowAlpha, haloVertexCount);
              for (const foldMesh of haloFoldMeshes) {
                appendTorchFxMesh(webgpuTorchHaloVerts, foldMesh.verts, ...haloColor, glowAlpha, foldMesh.count);
              }
            }
          }
          continue;
        }

        if (!fixture && flameRight >= 0 && flameLeft < width && flameBottom >= 0 && flameTop < height) {
          const flameDepth = Math.max(0.0, spr.depth - TORCH_FLAME_DEPTH_BIAS);
          const flameVerts = new Float32Array([
            (flameLeft / width) * 2 - 1, 1 - (flameBottom / height) * 2, 0, 1, flameDepth,
            (flameRight / width) * 2 - 1, 1 - (flameBottom / height) * 2, 1, 1, flameDepth,
            (flameLeft / width) * 2 - 1, 1 - (flameTop / height) * 2, 0, 0, flameDepth,
            (flameRight / width) * 2 - 1, 1 - (flameTop / height) * 2, 1, 0, flameDepth
          ]);
          gl.bufferData(gl.ARRAY_BUFFER, flameVerts, gl.STREAM_DRAW);
          gl.bindTexture(gl.TEXTURE_2D, this.flameTex);
          gl.uniform1i(this.spriteUniforms.tex, 0);
          if (this.spriteUniforms.depthShadeScale) {
            gl.uniform1f(this.spriteUniforms.depthShadeScale, 0.0);
          }
          gl.uniform4f(this.spriteUniforms.tint, 1.0, 0.94, 0.78, 0.85 + 0.15 * flicker);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        // Halo (additive, depth-tested)
        if (this.haloTex) {
          const glowRadius = Math.max(4, Math.floor(rawHeight * (0.55 + 0.2 * flicker)));
          const haloSize = Math.min(600, glowRadius * 2);
          const haloCenterY = flameCenterY;
          const haloWorldRadius = (haloSize * 0.5) * Math.max(0.1, spr.viewDist || 0.1) / Math.max(1.0, focalLength);
          let haloDepthSpan = Math.min(0.04, Math.max(0.0002, haloWorldRadius / Math.max(1e-3, depthFarDepth)));
          // Keep only the top 25% spherical cap so the halo is a shallow wall-adhered bubble.
          let haloCapMin = 0.75;
          let haloClipDirX = 1.0;
          let haloClipDirY = 0.0;
          let haloClipNeg = 1.0;
          let haloClipPos = 1.0;
          let haloVerts = null;
          const haloFoldMeshes = [];
          let haloDrawMode = gl.TRIANGLE_STRIP;
          let haloVertexCount = 0;
          const hasWallFacing = !!spr.torchFacing;
          if (hasWallFacing) {
            const n = torchFacingToNormal(spr.torchFacing);
            // Corner-occlusion guard: if the wall-attached light anchor is not visible
            // from the camera, skip halo rendering for this torch.
            const haloAnchorX = spr.lightX + n.x * 0.01;
            const haloAnchorY = spr.lightY + n.y * 0.01;
            if (torchOcclusion && !hasLineOfSight(camX, camY, haloAnchorX, haloAnchorY)) {
              haloVerts = null;
            } else {
            const t = { x: -n.y, y: n.x };
            const toCamX = camX - spr.lightX;
            const toCamY = camY - spr.lightY;
            const toCamLen = Math.hypot(toCamX, toCamY);
            const facing = toCamLen > 1e-4
              ? Math.max(0.0, (n.x * toCamX + n.y * toCamY) / toCamLen)
              : 1.0;
            const wallDepthBias = TORCH_HALO_DEPTH_PUSH * (0.55 + 0.45 * facing);
            const torchCellX = Number.isFinite(spr.cellX) ? spr.cellX : Math.floor(spr.lightX);
            const torchCellY = Number.isFinite(spr.cellY) ? spr.cellY : Math.floor(spr.lightY);
            const frontCellX = torchCellX + n.x;
            const frontCellY = torchCellY + n.y;
            // Anchor halo to the wall face center so corner wrapping can share an exact edge.
            const faceCenterX = torchCellX + 0.5 + n.x * 0.5;
            const faceCenterY = torchCellY + 0.5 + n.y * 0.5;
            const faceHalfSpan = 0.5;
            const cellAt = (x, y) => ({ x: Math.floor(x), y: Math.floor(y) });
            const isSolidCellXY = (cx, cy) => {
              const ccell = dungeon.cells?.[`${cx},${cy}`];
              return isSolidCell(ccell);
            };
            const isSolidAt = (x, y) => {
              const cxy = cellAt(x, y);
              return isSolidCellXY(cxy.x, cxy.y);
            };
            const getFoldSide = (side) => {
              const cornerX = faceCenterX + t.x * faceHalfSpan * side;
              const cornerY = faceCenterY + t.y * faceHalfSpan * side;
              // Deterministic grid-topology fold detection for inner corners:
              // if the cell in front+side is solid, there is a perpendicular wall to fold onto.
              const edgeFrontX = frontCellX + t.x * side;
              const edgeFrontY = frontCellY + t.y * side;
              if (isSolidCellXY(edgeFrontX, edgeFrontY)) {
                return {
                  cornerX,
                  cornerY,
                  tangentX: n.x * side,
                  tangentY: n.y * side
                };
              }
              // Try both possible perpendicular wall normals around this corner edge.
              const mCandidates = [
                { x: t.x * side, y: t.y * side },
                { x: -t.x * side, y: -t.y * side }
              ];
              const eps = 0.08;
              for (const m of mCandidates) {
                const back = cellAt(cornerX - m.x * eps, cornerY - m.y * eps);
                const front = cellAt(cornerX + m.x * eps, cornerY + m.y * eps);
                const backSolid = isSolidAt(cornerX - m.x * eps, cornerY - m.y * eps);
                const frontOpen = !isSolidAt(cornerX + m.x * eps, cornerY + m.y * eps);
                // Ignore "folds" that simply point back into the current torch wall cell.
                const backIsTorchCell = (back.x === torchCellX && back.y === torchCellY);
                const frontIsTorchCell = (front.x === torchCellX && front.y === torchCellY);
                if (!(backSolid && frontOpen)) continue;
                if (backIsTorchCell || frontIsTorchCell) continue;
                return {
                  cornerX,
                  cornerY,
                  tangentX: n.x * side,
                  tangentY: n.y * side
                };
              }
              return null;
            };
            const foldPos = getFoldSide(1);
            const foldNeg = getFoldSide(-1);
            const haloCenterZ = spr.baseZ + (TORCH_ANCHOR_RATIO - (fixture ? .5 : TORCH_FLAME_RATIO)) * Math.max(0.1, spr.worldHeight || TORCH_WORLD_HEIGHT);
            const c = projectWorldPoint(faceCenterX, faceCenterY, haloCenterZ);
            // Wall halos should remain flat to the wall plane.
            haloDepthSpan = 0.0;
            haloCapMin = 0.0;
            const computeBasisScale = (radius) => {
              const refUPos = projectWorldPoint(
                faceCenterX + t.x * radius,
                faceCenterY + t.y * radius,
                haloCenterZ
              );
              const refUNeg = projectWorldPoint(
                faceCenterX - t.x * radius,
                faceCenterY - t.y * radius,
                haloCenterZ
              );
              const refVPos = projectWorldPoint(
                faceCenterX,
                faceCenterY,
                haloCenterZ + radius
              );
              const refVNeg = projectWorldPoint(
                faceCenterX,
                faceCenterY,
                haloCenterZ - radius
              );
              if (!(refUPos && refUNeg && refVPos && refVNeg)) return 1.0;
              const ux = 0.5 * (refUPos.x - refUNeg.x);
              const uy = 0.5 * (refUPos.y - refUNeg.y);
              const vx = 0.5 * (refVPos.x - refVNeg.x);
              const vy = 0.5 * (refVPos.y - refVNeg.y);
              const uLen = Math.hypot(ux, uy);
              const vLen = Math.hypot(vx, vy);
              if (uLen <= 1e-5 || vLen <= 1e-5) return 1.0;
              const ratio = Math.max(0.85, Math.min(1.45, vLen / uLen));
              const circularMix = Math.pow(Math.max(0.0, Math.min(1.0, facing)), 1.2);
              return 1.0 + (ratio - 1.0) * circularMix;
            };
            const buildWallHaloMesh = (radius, segments) => {
              if (!c) return null;
              const grid = Math.max(2, segments | 0);
              const row = grid + 1;
              const points = new Array(row * row);
              const basisScale = computeBasisScale(radius);
              const basisTx = t.x * basisScale;
              const basisTy = t.y * basisScale;
              for (let iy = 0; iy <= grid; iy++) {
                const vv = -1 + (2 * iy) / grid;
                for (let ix = 0; ix <= grid; ix++) {
                  const uu = -1 + (2 * ix) / grid;
                  const p = projectWorldPoint(
                    faceCenterX + basisTx * radius * uu,
                    faceCenterY + basisTy * radius * uu,
                    haloCenterZ + radius * vv
                  );
                  if (!p) return null;
                  points[iy * row + ix] = p;
                }
              }
              const vertCount = grid * grid * 6;
              const out = new Float32Array(vertCount * 5);
              let o = 0;
              const emit = (pt, u, v) => {
                out[o++] = (pt.x / width) * 2 - 1;
                out[o++] = 1 - (pt.y / height) * 2;
                out[o++] = u;
                out[o++] = v;
                out[o++] = Math.min(1.0, Math.max(0.0, pt.depth - wallDepthBias));
              };
              for (let iy = 0; iy < grid; iy++) {
                const v0 = iy / grid;
                const v1 = (iy + 1) / grid;
                for (let ix = 0; ix < grid; ix++) {
                  const u0 = ix / grid;
                  const u1 = (ix + 1) / grid;
                  const p00 = points[iy * row + ix];
                  const p10 = points[iy * row + ix + 1];
                  const p01 = points[(iy + 1) * row + ix];
                  const p11 = points[(iy + 1) * row + ix + 1];
                  emit(p00, u0, v0);
                  emit(p10, u1, v0);
                  emit(p11, u1, v1);
                  emit(p00, u0, v0);
                  emit(p11, u1, v1);
                  emit(p01, u0, v1);
                }
              }
              return { verts: out, count: vertCount, basisScale, radius };
            };
            const buildFoldHaloMesh = (fold, side, radius, segments, basisScale) => {
              if (!fold) return null;
              const scaledRadius = Math.max(1e-4, basisScale * radius);
              const uEdge = faceHalfSpan / scaledRadius;
              if (uEdge >= 1.0) return null;
              const grid = Math.max(2, segments | 0);
              const uSteps = Math.max(1, Math.round(grid * (1.0 - uEdge)));
              const vSteps = grid;
              const row = uSteps + 1;
              const points = new Array((vSteps + 1) * row);
              for (let iy = 0; iy <= vSteps; iy++) {
                const vv = -1 + (2 * iy) / vSteps;
                for (let ix = 0; ix <= uSteps; ix++) {
                  const alpha = ix / uSteps;
                  const uu = side > 0
                    ? (uEdge + (1.0 - uEdge) * alpha)
                    : (-uEdge - (1.0 - uEdge) * alpha);
                  const over = Math.max(0.0, Math.abs(scaledRadius * uu) - faceHalfSpan);
                  const p = projectWorldPoint(
                    fold.cornerX + fold.tangentX * over,
                    fold.cornerY + fold.tangentY * over,
                    haloCenterZ + radius * vv
                  );
                  if (!p) return null;
                  points[iy * row + ix] = { pt: p, uu, vv };
                }
              }
              const vertCount = uSteps * vSteps * 6;
              if (vertCount <= 0) return null;
              const out = new Float32Array(vertCount * 5);
              let o = 0;
              const emit = (node) => {
                out[o++] = (node.pt.x / width) * 2 - 1;
                out[o++] = 1 - (node.pt.y / height) * 2;
                out[o++] = (node.uu + 1.0) * 0.5;
                out[o++] = (node.vv + 1.0) * 0.5;
                out[o++] = Math.min(1.0, Math.max(0.0, node.pt.depth - wallDepthBias));
              };
              for (let iy = 0; iy < vSteps; iy++) {
                for (let ix = 0; ix < uSteps; ix++) {
                  const p00 = points[iy * row + ix];
                  const p10 = points[iy * row + ix + 1];
                  const p01 = points[(iy + 1) * row + ix];
                  const p11 = points[(iy + 1) * row + ix + 1];
                  emit(p00);
                  emit(p10);
                  emit(p11);
                  emit(p00);
                  emit(p11);
                  emit(p01);
                }
              }
              return { verts: out, count: vertCount, mode: gl.TRIANGLES };
            };
            // Near the camera plane, projection can fail for full radius.
            // Shrink until all mesh vertices are valid to avoid unstable warping.
            let probeRadius = haloWorldRadius;
            for (let i = 0; i < 6; i++) {
              const mesh = buildWallHaloMesh(probeRadius, 6);
              if (mesh) {
                haloVerts = mesh.verts;
                haloVertexCount = mesh.count;
                haloDrawMode = gl.TRIANGLES;
                const posFoldMesh = buildFoldHaloMesh(foldPos, 1, mesh.radius, 6, mesh.basisScale);
                const negFoldMesh = buildFoldHaloMesh(foldNeg, -1, mesh.radius, 6, mesh.basisScale);
                if (posFoldMesh) haloFoldMeshes.push(posFoldMesh);
                if (negFoldMesh) haloFoldMeshes.push(negFoldMesh);
                break;
              }
              probeRadius *= 0.65;
            }
            }
          }

          if (!haloVerts && !hasWallFacing) {
            const haloLeft = Math.floor(spr.screenX - haloSize / 2);
            const haloRight = haloLeft + haloSize;
            const haloTop = haloCenterY - haloSize / 2;
            const haloBottom = haloCenterY + haloSize / 2;
            const haloDepth = Math.min(1.0, spr.depth + TORCH_HALO_DEPTH_PUSH);
            haloVerts = new Float32Array([
              (haloLeft / width) * 2 - 1, 1 - (haloBottom / height) * 2, 0, 1, haloDepth,
              (haloRight / width) * 2 - 1, 1 - (haloBottom / height) * 2, 1, 1, haloDepth,
              (haloLeft / width) * 2 - 1, 1 - (haloTop / height) * 2, 0, 0, haloDepth,
              (haloRight / width) * 2 - 1, 1 - (haloTop / height) * 2, 1, 0, haloDepth
            ]);
            haloDrawMode = gl.TRIANGLE_STRIP;
            haloVertexCount = 4;
          }

          if (haloVerts) {
            gl.bufferData(gl.ARRAY_BUFFER, haloVerts, gl.STREAM_DRAW);
            gl.bindTexture(gl.TEXTURE_2D, this.haloTex);
            gl.uniform1i(this.spriteUniforms.tex, 0);
            if (this.spriteUniforms.depthShadeScale) {
              gl.uniform1f(this.spriteUniforms.depthShadeScale, 0.0);
            }
            if (this.spriteUniforms.haloMode) {
              gl.uniform1f(this.spriteUniforms.haloMode, 1.0);
            }
            if (this.spriteUniforms.haloDepthSpan) {
              gl.uniform1f(this.spriteUniforms.haloDepthSpan, haloDepthSpan);
            }
            if (this.spriteUniforms.haloCapMin) {
              gl.uniform1f(this.spriteUniforms.haloCapMin, haloCapMin);
            }
            if (this.spriteUniforms.haloClipDir) {
              gl.uniform2f(this.spriteUniforms.haloClipDir, haloClipDirX, haloClipDirY);
            }
            if (this.spriteUniforms.haloClipSpan) {
              gl.uniform2f(this.spriteUniforms.haloClipSpan, haloClipNeg, haloClipPos);
            }

            gl.depthMask(false);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            const glowAlpha = Math.min(0.6, 0.22 + 0.25 * flicker);
            gl.uniform4f(this.spriteUniforms.tint, ...haloColor, glowAlpha);
            gl.drawArrays(haloDrawMode, 0, haloVertexCount);
            for (const foldMesh of haloFoldMeshes) {
              gl.bufferData(gl.ARRAY_BUFFER, foldMesh.verts, gl.STREAM_DRAW);
              gl.drawArrays(foldMesh.mode || gl.TRIANGLES, 0, foldMesh.count);
            }

            gl.depthMask(true);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            if (this.spriteUniforms.haloMode) {
              gl.uniform1f(this.spriteUniforms.haloMode, 0.0);
            }
            if (this.spriteUniforms.haloDepthSpan) {
              gl.uniform1f(this.spriteUniforms.haloDepthSpan, 0.0);
            }
            if (this.spriteUniforms.haloCapMin) {
              gl.uniform1f(this.spriteUniforms.haloCapMin, 0.0);
            }
            if (this.spriteUniforms.haloClipDir) {
              gl.uniform2f(this.spriteUniforms.haloClipDir, 1.0, 0.0);
            }
            if (this.spriteUniforms.haloClipSpan) {
              gl.uniform2f(this.spriteUniforms.haloClipSpan, 1.0, 1.0);
            }
          }
        }
      }

      if (webgpuRenderer && typeof webgpuRenderer.updateTorchFrame === 'function') {
        webgpuRenderer.updateTorchFrame({
          now,
          width,
          height,
          focalLength,
          camX,
          camY,
          dirX,
          dirY,
          planeX,
          planeY,
          eyeZ,
          viewShift,
          depthFar: depthFarDepth,
          minFloor,
          wallUScale: 0.25,
          lightDirX: lighting.dirX,
          lightDirY: lighting.dirY,
          lightElev: lighting.elevation,
          lightIntensity: lighting.intensity,
          skyTopRgb: [skyTopRgb.r, skyTopRgb.g, skyTopRgb.b],
          skyBotRgb: [skyBotRgb.r, skyBotRgb.g, skyBotRgb.b],
          shadowStrength: shadowStrengthClamped,
          torchRadiusScale: torchRadiusVoxelScaleClamped,
          playerTileX: playerX,
          playerTileY: playerY,
          maxSteps: isOutdoor ? outdoorMaxSteps : 64,
          torchColor: TORCH_LIGHT_COLOR,
          lights: torchLights,
          spriteVoxelRects: webgpuSpriteVoxelRects,
          torchSprites: webgpuTorchSprites,
          torchFlameVerts: webgpuTorchFlameVerts,
          torchFlameSprites: webgpuTorchFlameSprites,
          torchHaloVerts: webgpuTorchHaloVerts,
          overlaySprites: webgpuOverlaySprites
        });
      }

      gl.disable(gl.BLEND);

      const puzzleMoving = window.PhysicalPuzzles?.motionActive(dungeon) || window.SecretDoorsUi?.active(dungeon) || window.RoomHazardsUi?.active(dungeon);
      const wantsAnimation = puzzleMoving || torchLights.length > 0 || sprites.some((spr) => spr.type === 'torch');
      if (wantsAnimation && popup.style.display === 'block') {
        if (!window._dungeonAnimPending) {
          window._dungeonAnimPending = true;
          window.setTimeout(() => {
            window._dungeonAnimPending = false;
            if (popup.style.display === 'block' && typeof window.renderDungeonView === 'function') {
              window.renderDungeonView();
            }
          }, puzzleMoving ? 16 : 90);
        }
      }

      if (this.miniCanvas && this.miniCtx) {
        this.miniCanvas.width = displayW;
        this.miniCanvas.height = displayH;
        this.miniCtx.clearRect(0, 0, displayW, displayH);

        const miniSize = 4;
        const miniScale = 2;
        const miniX0 = 8;
        const miniY0 = 8;

        for (let dy = -miniScale; dy <= miniScale; dy++) {
          for (let dx = -miniScale; dx <= miniScale; dx++) {
            const mx = playerX + dx;
            const my = playerY + dy;
            const key = `${mx},${my}`;
            const cell = dungeon.cells[key];
            if (!cell) continue;

            let fillStyle = '#003366';
            if (cell.tile === 'wall' || cell.tile === 'door') {
              fillStyle = '#880000';
            }

            const sx = miniX0 + (dx + miniScale) * miniSize;
            const sy = miniY0 + (dy + miniScale) * miniSize;
            this.miniCtx.fillStyle = fillStyle;
            this.miniCtx.fillRect(sx, sy, miniSize, miniSize);
          }
        }

        this.miniCtx.fillStyle = '#00ff00';
        this.miniCtx.fillRect(
          miniX0 + miniScale * miniSize,
          miniY0 + miniScale * miniSize,
          miniSize, miniSize
        );
      }

      if (window.DEBUG_WEBGL_GRID) {
        this.drawDebugOverlay(container, displayW, displayH, dungeon, playerX, playerY, camX, camY);
      } else if (this.debugCanvas) {
        this.debugCanvas.style.display = 'none';
      }
      if (this.pendingViewport) {
        this.pendingViewport.replaceChildren(this.canvas, this.miniCanvas);
        this.pendingViewport = null;
      }
      window.setDungeonFullscreenUiState?.(true);
      if (startupFrame) this.reportStartupStage('first-frame-submitted');
      this.lastFrameStats = { geoKey: dungeon.geoKey, geometryStamp: this.dungeonGeometryStamp,
        player: { x: playerWorldX, y: playerWorldY }, cpuMs: Number((performance.now() - frameStartedAt).toFixed(2)),
        resourcesMs: Number((resourcesReadyAt - frameStartedAt).toFixed(2)),
        collectionMs: Number((voxelStartedAt - resourcesReadyAt).toFixed(2)),
        voxelSubmitMs: Number((voxelsSubmittedAt - voxelStartedAt).toFixed(2)),
        voxelInstances: voxelInstances.length, culledVoxels, voxelDrawCalls, voxelTriangles: voxelIndices / 3, retroOutlineDrawCalls,
        citySkyline: citySkyline?.stats || null,
        retroBillboards: fullbright ? sprites.filter(sprite => sprite.type === 'custom').length : 0,
        stonework: { enabled: window.ARCHITECTURAL_CARVINGS !== false, percent: (window.STONEWORK_SURFACE_CLOSURE ?? 3) * 100,
          compatibleVisible: voxelInstances.filter(inst=>/\|closure:[\d.]+\|/.test(inst.mesh._debugKey||'')).length,
          raisedVisible: voxelInstances.filter(inst=>/\|closure:[\d.]+\|/.test(inst.mesh._debugKey||'')&&inst.mesh.passes?.length>1).length },
        nearbyTorches: torchLights.length, torchQueries, torchLosTests: torchCacheStats.losTests, torchCacheHits: torchCacheStats.hits };
      this.reportFramePerformance(this.lastFrameStats);
      return true;
    }
  };

  window.webglDungeonRenderer = renderer;
  window.debugDungeonPerformance = () => renderer.lastFrameStats || null;
  window.useWebGLRenderer = true;
  if (typeof window.renderDungeonView === 'function') {
    window.renderDungeonView();
  }
})();
})();
