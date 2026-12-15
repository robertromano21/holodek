'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const models = require('./models.json');

const root = path.resolve(__dirname, '../..');
const installers = ['Holodek-Setup-x64.exe', 'Holodek-Utilities-Setup-x64.exe'];
const releasePath = 'tools/windows/release.json';
const runtimeFiles = /^(?:[^/]+\.(?:js|json|html)|(?:assets|retort|prompts)\/.+|tools\/(?:runtime\/game-process-owner\.ps1|analyze-sid-reference\.cjs|serve-(?:sid|portrait)-workshop\.cjs|portrait-studio\.cjs|sfx-build\/.+|website-worker\/.+))$/;
const backups = /(?:^|\.)bak(?:\d|[.\-]|$)/i;
const crt = {
  'msvcp140.dll': '0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9',
  'msvcp140_1.dll': 'bfad5aef4c63a669e3c140655cdfdf395b6c979b400a447bd5dcb65ed8826c3d',
  'msvcp140_atomic_wait.dll': '640b2aefced484d0368eea5bdd06addd0658a3a70a49256e560d6923b404a479',
  'vcruntime140.dll': 'd5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066',
  'vcruntime140_1.dll': '1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f'
};
const hash = (file, algorithm = 'sha256') => createHash(algorithm).update(fs.readFileSync(file)).digest('hex');

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { cwd: root, windowsHide: true, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${path.basename(exe)} exited with code ${result.status}.`);
  return result.stdout;
}

function sourceHash() {
  const files = run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).split('\0');
  const source = [...new Set(files)].filter(file => file && file !== releasePath && !installers.includes(file) &&
    !backups.test(file) && !file.startsWith('data/'));
  for (const [file, expected] of Object.entries(models)) {
    const name = `models/${file}`;
    assert.equal(hash(path.join(root, name)), expected, `Runtime model checksum mismatch: ${name}`);
    source.push(name);
  }
  return createHash('sha256').update(JSON.stringify(source.sort().map(file => [file, hash(path.join(root, file))]))).digest('hex');
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function download(url, useFile, expectedHash) {
  run('curl.exe', ['-fLsS', '--retry', '2', '-o', useFile, url]);
  assert.equal(hash(useFile), expectedHash, `Download checksum mismatch: ${url}`);
}

function copyNativeRuntime(directory) {
  let source = process.env.HOLODEK_BUILD_VC_RUNTIME;
  if (!source) {
    const vswhere = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const visualStudio = run(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'],
      { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).trim();
    assert.ok(visualStudio, 'Install the Visual Studio C++ redistributable build files or set HOLODEK_BUILD_VC_RUNTIME.');
    source = path.join(visualStudio, 'VC/Redist/MSVC/14.44.35112/x64/Microsoft.VC143.CRT');
  }
  for (const [file, expected] of Object.entries(crt)) {
    const dll = path.join(source, file);
    assert.equal(hash(dll), expected, `Visual C++ runtime checksum mismatch: ${file}`);
    copy(dll, path.join(directory, file));
  }
}

function compile(compiler, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(compiler, args, { windowsHide: true, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error(`Inno Setup exited with code ${code}.`)));
  });
}

async function build(compiler, destination) {
  assert.equal(process.platform, 'win32');
  assert.equal(process.arch, 'x64');
  const initialSource = sourceHash();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'holodek-setup-'));
  const payload = path.join(work, 'payload');
  const game = path.join(payload, 'resources', 'game');
  const electron = path.join(work, 'electron.zip');
  const nodeArchive = path.join(work, 'node.zip');
  const nodeVersion = '24.23.0';
  const nodeFolder = `node-v${nodeVersion}-win-x64`;
  download('https://github.com/electron/electron/releases/download/v45.7.0/electron-v45.7.0-win32-x64.zip', electron,
    '911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82');
  download(`https://nodejs.org/dist/v${nodeVersion}/${nodeFolder}.zip`, nodeArchive,
    '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772');
  fs.mkdirSync(payload);
  run('tar.exe', ['-xf', electron, '-C', payload]);
  run('tar.exe', ['-xf', nodeArchive, '-C', work]);
  const desktopExe = path.join(payload, 'Holodek.exe');
  fs.renameSync(path.join(payload, 'electron.exe'), desktopExe);
  fs.unlinkSync(path.join(payload, 'resources', 'default_app.asar'));

  const node = path.join(work, nodeFolder, 'node.exe');
  for (const file of ['node.exe', 'LICENSE']) copy(path.join(work, nodeFolder, file), path.join(payload, 'resources', 'node', file));
  copyNativeRuntime(path.join(payload, 'resources', 'node'));
  const packaged = run('git', ['ls-files', '-z', '--cached'], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
    .split('\0').filter(file => runtimeFiles.test(file) && !backups.test(file));
  for (const file of packaged) copy(path.join(root, file), path.join(game, file));
  for (const file of Object.keys(models)) copy(path.join(root, 'models', file), path.join(game, 'models', file));
  for (const file of ['utility-server.cjs', 'utilities.html', 'utilities.js']) {
    copy(path.join(__dirname, file), path.join(game, 'tools', 'windows', file));
  }
  copy(path.join(__dirname, 'model-notices.txt'), path.join(game, 'models', 'NOTICES.txt'));
  download('https://www.apache.org/licenses/LICENSE-2.0.txt', path.join(game, 'models', 'Apache-2.0.txt'),
    'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30');
  download('https://raw.githubusercontent.com/rhasspy/piper/master/LICENSE.md', path.join(game, 'models', 'Piper-MIT.txt'),
    '4cd71dece7037f1d6d93cce7570c57ab75ea9ac566fd4990be2f3ab08d15b47f');
  const engine = require('../../retort/websiteEngineBundle');
  assert.equal(engine.build(game).hash, engine.build(root).hash, 'The desktop package must use the same engine as the three website helpers.');
  run(node, ['--check', path.join(game, 'server.js')]);
  run(node, ['--check', path.join(__dirname, 'main.cjs')]);

  const app = path.join(payload, 'resources', 'app');
  copy(path.join(__dirname, 'main.cjs'), path.join(app, 'main.cjs'));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'holodek', productName: 'Holodek', version: '1.1.1', main: 'main.cjs' }));
  download('https://ajax.googleapis.com/ajax/libs/jquery/3.6.0/jquery.min.js', path.join(game, 'assets', 'desktop-jquery.min.js'),
    'ff1523fb7389539c84c65aba19260648793bb4f5e29329d2ee8804bc37a3fe6e');

  const npm = path.join(work, nodeFolder, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  run(node, [npm, 'exec', '--yes', '--package=@electron/fuses@2.1.3', '--', 'electron-fuses',
    'write', '--app', desktopExe, 'RunAsNode=off'], { cwd: work });
  run(node, [npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: game,
    env: { ...process.env, ONNXRUNTIME_NODE_INSTALL: 'skip' } });
  run(path.join(payload, 'resources', 'node', 'node.exe'), ['-e', 'require("canvas"); require("onnxruntime-node"); require("openai");'], { cwd: game });
  const setup = ['/Qp', `/DPayload=${payload}`, `/O${work}`, path.join(__dirname, 'setup.iss')];
  await Promise.all([compile(compiler, setup), compile(compiler, ['/DUtilities=1', ...setup])]);
  assert.equal(sourceHash(), initialSource, 'Project files changed while the installer was being built.');
  const files = Object.fromEntries(installers.map(name => {
    const installer = path.join(work, name);
    copy(installer, path.join(destination, name));
    return [name, hash(installer)];
  }));
  console.log(JSON.stringify({ destination, work, sourceHash: initialSource, files }));
}

if (process.argv[2] === '--source-hash') console.log(sourceHash());
else {
  const [compiler, destination = root] = process.argv.slice(2);
  assert.ok(compiler, 'Usage: node tools/windows/build.cjs <path-to-ISCC.exe> [output-directory]');
  build(path.resolve(compiler), path.resolve(destination)).catch(error => { console.error(error); process.exitCode = 1; });
}
