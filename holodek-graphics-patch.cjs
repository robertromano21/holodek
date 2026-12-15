'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Script } = require('node:vm');

const release = {
  'rendererWebGL.js': '1d3824387d3dc9c9c637f78a9f5086dff7b18724f13d794822afe123ad85766b',
  'rendererWebGPU.js': '5de1a33c7da855e5cfbd0c71738f6744fd66d44a1c63a7a87fe9828e78d580ce',
  'index.html': '17d0400534ac3a0158caefb46f8d5e33d8ce3ea041386e1b6fda3c10a00d2fe2'
};

function replaceOne(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Unexpected source near: ' + from);
  return source.replace(from, () => to);
}

function patchWebGL(source) {
  const initialization = [
    '      const compatibility = new URLSearchParams(window.location.search).get("graphics") === "compat";',
    '      const report = stage => this.reportStartupStage("world-" + stage);',
    '      this.worldTorchLimit = MAX_TORCH_LIGHTS;',
    '      this.program = compatibility ? null : createProgram(gl, vsSource, fsSource, report);',
    '      if (!this.program && !gl.isContextLost()) {',
    '        this.worldTorchLimit = 8;',
    '        const compactSource = fsSource',
    '          .replace(/(u_torch(?:Pos|Radius|Intensity|Color)\\[)64\\]/g, (_, prefix) => prefix + "8]")',
    '          .replace("const int MAX_TORCH = 64;", "const int MAX_TORCH = 8;")',
    '          .replace("const bool ENABLE_FLOOR_STEP_SHADOWS = true;", "const bool ENABLE_FLOOR_STEP_SHADOWS = false;")',
    '          .replace(/float shadowFactor = computeShadowForTorch\\([\\s\\S]*?\\);/, "float shadowFactor = 0.0;");',
    '        this.program = createProgram(gl, vsSource, compactSource, report);',
    '        if (this.program) console.info("[WebGL] Compatibility world shader active");',
    '      }'
  ].join('\n');
  source = replaceOne(source,
    '      this.program = createProgram(gl, vsSource, fsSource, stage => this.reportStartupStage(`world-${stage}`));',
    initialization);
  source = replaceOne(source, '    renderScene() {\n      const dungeon',
    '    renderScene() {\n      if (!this.program || !this.gl || this.gl.isContextLost()) return;\n      const dungeon');
  const start = source.indexOf('      if (this.uniformLocations.torchCount) {\n        const colorArr');
  if (start < 0) throw Error('World torch upload block missing.');
  const end = source.indexOf('      gl.activeTexture(gl.TEXTURE0);', start);
  if (end < 0) throw Error('World torch upload block incomplete.');
  return source.slice(0, start) + [
    '      if (this.uniformLocations.torchCount) {',
    '        const count = Math.min(torchUniformData.count, this.worldTorchLimit);',
    '        gl.uniform1i(this.uniformLocations.torchCount, count);',
    '        if (count > 0) {',
    '          gl.uniform3fv(this.uniformLocations.torchPos, torchUniformData.posArr, 0, count * 3);',
    '          gl.uniform3fv(this.uniformLocations.torchColor, torchUniformData.colorArr, 0, count * 3);',
    '          gl.uniform1fv(this.uniformLocations.torchRadius, torchUniformData.radiusArr, 0, count);',
    '          gl.uniform1fv(this.uniformLocations.torchIntensity, torchUniformData.intensityArr, 0, count);',
    '        }',
    '      }',
    ''
  ].join('\n') + source.slice(end);
}

function patchWebGPU(source) {
  source = replaceOne(source, '      this.gl = this.legacyRenderer.gl || { backend:',
    '      if (!this.legacyRenderer.program || !this.legacyRenderer.gl || this.legacyRenderer.gl.isContextLost()) {\n        this.gl = null;\n        return false;\n      }\n      this.gl = this.legacyRenderer.gl || { backend:');
  return replaceOne(source, '      if (!this.legacyRenderer) return;\n      this.legacyRenderer.renderScene();',
    '      if (!this.legacyRenderer?.program || !this.legacyRenderer.gl || this.legacyRenderer.gl.isContextLost()) return;\n      this.legacyRenderer.renderScene();');
}

function patchHtml(source) {
  for (const name of ['rendererWebGL', 'rendererWebGPU']) {
    const version = source.match(new RegExp('/assets/' + name + '\\.js\\?v=[^"]+'))?.[0];
    if (!version) throw Error('Missing versioned script: ' + name);
    source = replaceOne(source, version, version + '-graphics-compat-1');
  }
  return source;
}

function main() {
  const transforms = { 'rendererWebGL.js': patchWebGL, 'rendererWebGPU.js': patchWebGPU, 'index.html': patchHtml };
  const files = Object.entries(release).map(([name, hash]) => {
    const target = path.join(__dirname, 'assets', name);
    const original = fs.readFileSync(target);
    const text = original.toString('utf8').replace(/\r\n/g, '\n');
    if (createHash('sha256').update(text).digest('hex') !== hash) {
      throw Error(name + ' does not match the verified source. No files were changed.');
    }
    const patched = transforms[name](text);
    if (name.endsWith('.js')) new Script(patched, { filename: name });
    return { name, target, original, patched };
  });
  if (process.argv[2] === '--check') {
    console.log('Source hashes and patched JavaScript verified.');
    return;
  }
  const backup = fs.mkdtempSync(path.join(__dirname, 'graphics-backup-'));
  const installed = [];
  try {
    for (const file of files) {
      fs.writeFileSync(path.join(backup, file.name), file.original, { flag: 'wx' });
      fs.writeFileSync(path.join(backup, file.name + '.new'), file.patched, { flag: 'wx' });
    }
    for (const file of files) {
      if (!fs.readFileSync(file.target).equals(file.original)) throw Error(file.name + ' changed during installation.');
      fs.renameSync(path.join(backup, file.name + '.new'), file.target);
      installed.push(file);
    }
  } catch (error) {
    for (const file of installed.reverse()) fs.writeFileSync(file.target, file.original);
    throw error;
  }
  console.log('Graphics patch installed. Originals saved to ' + backup);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
