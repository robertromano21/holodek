'use strict';

const { app, BrowserWindow, Menu, dialog, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const standalone = path.basename(process.execPath).toLowerCase() === 'holodekutilities.exe';
const utilities = standalone || process.argv.includes('--utilities');

const smokeReport = process.argv.find(arg => arg.startsWith('--verify-install='))?.slice('--verify-install='.length);
const game = path.join(process.resourcesPath, 'game');
const node = path.join(process.resourcesPath, 'node', 'node.exe');
const port = smokeReport ? Number(process.env.HOLODEK_INSTALL_TEST_PORT) : standalone ? 31778 : utilities ? 31779 : 31777;
const base = `http://127.0.0.1:${port}`;
const token = randomBytes(32).toString('hex');
const home = utilities ? '/utilities' : '/assets/index.html';
const tools = new Set(['/assets/environment-lab.html', '/sid-to-wav.html', '/portrait-workshop.html']);
const jquery = 'https://ajax.googleapis.com/ajax/libs/jquery/3.6.0/jquery.min.js';
const log = path.join(game, '.retort-data', utilities ? 'desktop-utilities-startup.log' : 'desktop-startup.log');
const title = utilities ? 'Holodek Utilities' : 'Holodek';
let server, mainWindow, closing = false, exitCode = 0, shutdownTimer;

app.setAppUserModelId(standalone ? 'Holodek.Utilities' : utilities ? 'Holodek.Desktop.Utilities' : 'Holodek.Desktop');
if (smokeReport) {
  const profile = path.join(path.dirname(path.resolve(smokeReport)), 'profile');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
} else if (utilities) {
  const profile = path.join(app.getPath('appData'), standalone ? 'Holodek Utilities' : 'Holodek Game Utilities');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
}

function stop(code = 0) {
  if (closing) return;
  closing = true;
  exitCode = code;
  if (!server || server.exitCode !== null || server.signalCode) return app.exit(code);
  if (server.connected) server.send('shutdown', () => {});
  shutdownTimer = setTimeout(() => server.kill(), 8000);
}

function fail(error) {
  if (closing) return;
  if (smokeReport) fs.writeFileSync(smokeReport, JSON.stringify({ error: error.message }));
  else dialog.showErrorBox(`${title} could not start`, `${error.message}\n\nStartup log\n${log}`);
  stop(1);
}

function startServer() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:HOLODEK_|NODE_(?:OPTIONS|PATH)$|(?:OPENAI|GROQ|XAI)_)/i.test(key)) delete env[key];
  }
  env.HOLODEK_DESKTOP_TOKEN = token;
  env.HOLODEK_DESKTOP_PORT = String(port);
  env.HOLODEK_HOSTED_MODELS = '1';

  const archive = path.join(path.dirname(log), 'music-archive');
  fs.mkdirSync(archive, { recursive: true });
  try { fs.writeFileSync(path.join(archive, 'catalog.json'), '[]', { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const fd = fs.openSync(log, 'w');
  try {
    const script = utilities ? 'tools/windows/utility-server.cjs' : 'server.js';
    server = spawn(node, [path.join(game, script)], { cwd: game, env,
      windowsHide: true, stdio: ['ignore', fd, fd, 'ipc'] });
  } finally { fs.closeSync(fd); }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('The game server did not finish starting.')), 35000);
    server.once('error', error => { clearTimeout(timeout); reject(error); });
    server.once('exit', code => {
      clearTimeout(timeout);
      clearTimeout(shutdownTimer);
      if (closing) return app.exit(code === 0 ? exitCode : 1);
      if (mainWindow && code === 0) return app.exit(0);
      const message = code === 73 ? `Port ${port} is already in use. Close the application using it and retry.` :
        `The game server stopped (exit code ${code}).`;
      fail(Error(message));
    });
    server.on('message', message => {
      if (message === 'ready') { clearTimeout(timeout); resolve(); }
    });
  });
}

function configureWindow(contents) {
  const keepLocal = (event, url) => {
    if (new URL(url).origin !== base) event.preventDefault();
  };
  contents.on('will-navigate', keepLocal);
  contents.on('will-redirect', keepLocal);
  contents.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (target.origin === base && tools.has(target.pathname)) return { action: 'allow',
      overrideBrowserWindowOptions: { show: !smokeReport, autoHideMenuBar: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    if (target.protocol === 'https:') shell.openExternal(url).catch(console.error);
    return { action: 'deny' };
  });
  contents.on('did-create-window', window => configureWindow(window.webContents));
}

async function verifyInstalledWindow() {
  const headers = { 'X-Holodek-Desktop': token };
  const visible = await fetch(base + home);
  const health = await (await fetch(base + '/game/lifecycle', { headers })).json();
  if (visible.status !== 403 || health.pid !== server.pid) throw Error('Desktop server ownership verification failed.');
  const item = Menu.getApplicationMenu().getMenuItemById('full-screen');
  const fullscreenShortcut = item?.role === 'togglefullscreen' && item.accelerator === 'F11' && item.enabled && item.registerAccelerator;
  if (!fullscreenShortcut) throw Error('The native F11 full-screen command is missing.');
  const voice = await verifyVoice(headers);
  if (utilities) {
    const opened = await verifyUtilities(headers);
    fs.writeFileSync(smokeReport, JSON.stringify({ health, voice, utilities: opened, fullscreenShortcut, unauthorized: visible.status }));
    return stop();
  }
  const helpers = await (await fetch(base + '/room-helpers', { headers })).json();
  const models = await (await fetch(base + '/game-models', { headers })).json();
  const forbiddenModel = await fetch(base + '/game-models', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'holodek-1', revision: models.current.revision }) });
  const hostedModels = ['openai', 'xai', 'groq'].every(provider => models.all.some(row => row.provider === provider)) &&
    models.all.every(row => !row.local) && !models.localWarning && forbiddenModel.status === 400;
  const ui = await mainWindow.webContents.executeJavaScript(`({
    title: document.title,
    jquery: window.jQuery?.fn.jquery,
    phaser: typeof window.Phaser?.Game === 'function',
    menu: !!document.getElementById('environment-lab-button'),
    nodeDisabled: typeof require === 'undefined',
    audioWorklet: typeof AudioWorkletNode === 'function'
  })`);
  if (!hostedModels || health.connectedWindows !== 1 || helpers.location !== 'local' || helpers.concurrency !== 3 ||
      ui.jquery !== '3.6.0' || !ui.phaser || !ui.menu || !ui.nodeDisabled || !ui.audioWorklet) {
    throw Error('The installed game did not pass its startup checks: ' + JSON.stringify({ ui, health, helpers, unauthorized: visible.status }));
  }
  fs.writeFileSync(smokeReport, JSON.stringify({ ui, health, helpers, voice, hostedModels, fullscreenShortcut, unauthorized: visible.status }));
  stop();
}

async function verifyVoice(headers) {
  const verified = [];
  for (const [speaker, f0, format] of [['Alto', 205, 'sidvoice'], ['Baritone', 105, 'wav']]) {
    const response = await fetch(`${base}/voice/line.${format}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ speaker, text: 'The torch is lit. Take the stone path.', profile: { f0 } }), signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error(`SID ${speaker} synthesis failed: ${await response.text()}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const transport = response.headers.get('X-Voice-Transport');
    if (format === 'sidvoice') {
      const score = require(path.join(game, 'retort/sidVoice/registerScore.js')).inspect(bytes);
      if (transport !== 'sid-registers' || score.chips !== 64 || score.events < 100) throw Error('The game did not return a 64-chip SID register score.');
    } else if (transport !== 'rendered-wav' || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
        bytes.length < 4096 || !bytes.subarray(44).some(byte => byte !== 0)) {
      throw Error('The voice tool did not return audible WAV samples.');
    }
    verified.push({ speaker, transport, bytes: bytes.length });
  }
  return verified;
}

async function verifyUtilities(headers) {
  const opened = {};
  for (const [route, selector] of [['/sid-to-wav.html', '#audio'], ['/portrait-workshop.html', '#download-png'],
    ['/assets/environment-lab.html', 'canvas']]) {
    const popup = new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(Error(`No separate window opened for ${route}.`)), 8000);
      mainWindow.webContents.once('did-create-window', window => {
        clearTimeout(deadline);
        resolve(window);
      });
    });
    await mainWindow.webContents.executeJavaScript(`document.querySelector('a[href="${route}"]').click()`);
    const window = await popup;
    if (window.webContents.isLoading()) await new Promise(resolve => window.webContents.once('did-stop-loading', resolve));
    opened[route] = await window.webContents.executeJavaScript(`!!document.querySelector('${selector}') && typeof require === 'undefined'`);
    window.destroy();
  }
  const reply = await fetch(base + '/api/health', { headers });
  opened.portraitBackend = (await reply.json()).workshop === 'holodek-room-portraits';
  const portraitModels = await (await fetch(base + '/api/models', { headers })).json();
  const portraitPrompt = model => fetch(base + '/api/prompt', { method: 'POST',
    headers: { ...headers, Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, name: 'Stone Hall', description: 'A lantern hangs above the stone stair.' }) });
  const [openai, xai, groq, local] = await Promise.all([
    portraitPrompt('gpt-6-luna'), portraitPrompt('grok-4.20-0309-non-reasoning'), portraitPrompt('groq-gpt-oss-120b'), portraitPrompt('gpt-oss-20b')
  ]);
  opened.portraitHosted = portraitModels.hostedOnly && portraitModels.options.every(row => !row.local) &&
    openai.ok && xai.ok && groq.ok && local.status === 400;
  const sid = await fetch(base + '/music/workshop-health', { headers });
  const catalog = await fetch(base + '/music-archive/catalog.json', { headers });
  opened.sidBackend = (await sid.json()).ready === true && Array.isArray(await catalog.json());
  const exhibit = await fetch(base + '/environment-lab/gallery', { headers });
  opened.environmentBackend = Boolean((await exhibit.json()).dungeon?.cells);
  if (Object.values(opened).some(value => !value)) throw Error('Utility verification failed: ' + JSON.stringify(opened));
  return opened;
}

async function launch() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('The desktop port is invalid.');
  await startServer();
  const browserSession = session.defaultSession;
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.webRequest.onBeforeRequest((details, callback) => {
    if (details.url === jquery) return callback({ redirectURL: base + '/assets/desktop-jquery.min.js' });
    const { origin, protocol } = new URL(details.url);
    const allowed = origin === base || ['data:', 'blob:'].includes(protocol) ||
      !smokeReport && protocol === 'https:' && details.resourceType === 'image';
    callback({ cancel: !allowed });
  });
  browserSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    if (new URL(details.url).origin === base) headers['X-Holodek-Desktop'] = token;
    callback({ requestHeaders: headers });
  });

  const menu = [{ label: 'View', submenu: [{ id: 'full-screen', role: 'togglefullscreen', accelerator: 'F11' }] }];
  if (!utilities) menu.push({ label: 'Utilities', submenu: [{ label: 'Open Holodek Utilities', click: () => {
    const child = spawn(process.execPath, ['--utilities'], { detached: true, stdio: 'ignore' });
    child.once('error', fail);
    child.unref();
  } }] });
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
  mainWindow = new BrowserWindow({ title, show: false, autoHideMenuBar: utilities, backgroundColor: '#101014',
    width: 1440, height: 900, minWidth: 800, minHeight: 560,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  mainWindow.on('page-title-updated', event => event.preventDefault());
  configureWindow(mainWindow.webContents);
  mainWindow.once('closed', () => { mainWindow = null; });
  if (!smokeReport) mainWindow.once('ready-to-show', () => mainWindow?.show());
  await mainWindow.loadURL(base + home);
  if (smokeReport) await verifyInstalledWindow();
}

if (!smokeReport && !app.requestSingleInstanceLock()) app.exit(0);
else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  app.on('before-quit', event => { event.preventDefault(); stop(); });
  app.on('window-all-closed', () => stop());
  app.whenReady().then(launch).catch(fail);
}
