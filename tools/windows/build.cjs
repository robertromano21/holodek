'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const outputName = 'Holodek-Setup-x64.exe';
const releasePath = 'tools/windows/release.json';
const runtimeFiles = /^(?:[^/]+\.(?:js|json|html)|(?:assets|retort|prompts)\/.+|tools\/(?:runtime\/game-process-owner\.ps1|analyze-sid-reference\.cjs|sfx-build\/.+|website-worker\/.+))$/;
const backups = /(?:^|\.)bak(?:\d|[.\-]|$)/i;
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
  const source = [...new Set(files)].filter(file => file && file !== releasePath && file !== outputName &&
    !backups.test(file) && !file.startsWith('data/')).sort();
  return createHash('sha256').update(JSON.stringify(source.map(file => [file, hash(path.join(root, file))]))).digest('hex');
}

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function download(url, useFile, expectedHash) {
  run('curl.exe', ['-fLsS', '--retry', '2', '-o', useFile, url]);
  assert.equal(hash(useFile), expectedHash, `Download checksum mismatch: ${url}`);
}

function build(compiler, destination) {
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
  const packaged = run('git', ['ls-files', '-z', '--cached'], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
    .split('\0').filter(file => runtimeFiles.test(file) && !backups.test(file));
  for (const file of packaged) copy(path.join(root, file), path.join(game, file));
  const engine = require('../../retort/websiteEngineBundle');
  assert.equal(engine.build(game).hash, engine.build(root).hash, 'The desktop package must use the same engine as the three website helpers.');
  run(node, ['--check', path.join(game, 'server.js')]);
  run(node, ['--check', path.join(__dirname, 'main.cjs')]);

  const app = path.join(payload, 'resources', 'app');
  copy(path.join(__dirname, 'main.cjs'), path.join(app, 'main.cjs'));
  const { version } = require('../../package.json');
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'holodek', productName: 'Holodek', version, main: 'main.cjs' }));
  download('https://ajax.googleapis.com/ajax/libs/jquery/3.6.0/jquery.min.js', path.join(game, 'assets', 'desktop-jquery.min.js'),
    'ff1523fb7389539c84c65aba19260648793bb4f5e29329d2ee8804bc37a3fe6e');

  const npm = path.join(work, nodeFolder, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  run(node, [npm, 'exec', '--yes', '--package=@electron/fuses@2.1.3', '--', 'electron-fuses',
    'write', '--app', desktopExe, 'RunAsNode=off'], { cwd: work });
  run(node, [npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: game,
    env: { ...process.env, ONNXRUNTIME_NODE_INSTALL: 'skip' } });
  run(node, ['-e', 'require("canvas"); require("onnxruntime-node"); require("openai");'], { cwd: game });
  run(compiler, ['/Qp', `/DPayload=${payload}`, `/O${work}`, path.join(__dirname, 'setup.iss')]);
  assert.equal(sourceHash(), initialSource, 'Project files changed while the installer was being built.');
  const installer = path.join(work, outputName);
  copy(installer, destination);
  console.log(JSON.stringify({ installer: destination, work, sourceHash: initialSource, sha256: hash(installer) }));
}

if (process.argv[2] === '--source-hash') console.log(sourceHash());
else {
  const [compiler, destination = path.join(root, outputName)] = process.argv.slice(2);
  assert.ok(compiler, 'Usage: node tools/windows/build.cjs <path-to-ISCC.exe> [destination]');
  build(path.resolve(compiler), path.resolve(destination));
}
