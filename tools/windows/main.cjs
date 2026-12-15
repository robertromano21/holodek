'use strict';

const { app, BrowserWindow, dialog, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const smokeReport = process.argv.find(arg => arg.startsWith('--verify-install='))?.slice('--verify-install='.length);
const game = path.join(process.resourcesPath, 'game');
const node = path.join(process.resourcesPath, 'node', 'node.exe');
const port = smokeReport ? Number(process.env.HOLODEK_INSTALL_TEST_PORT) : 31777;
const base = `http://127.0.0.1:${port}`;
const token = randomBytes(32).toString('hex');
const home = '/assets/index.html';
const tools = new Set(['/assets/environment-lab.html', '/sid-to-wav.html']);
const jquery = 'https://ajax.googleapis.com/ajax/libs/jquery/3.6.0/jquery.min.js';
const log = path.join(game, '.retort-data', 'desktop-startup.log');
let server, mainWindow, closing = false, exitCode = 0, shutdownTimer;

app.setAppUserModelId('Holodek.Desktop');
if (smokeReport) {
  const profile = path.join(path.dirname(path.resolve(smokeReport)), 'profile');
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
  else dialog.showErrorBox('Holodek could not start', `${error.message}\n\nStartup log\n${log}`);
  stop(1);
}

function startServer() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:HOLODEK_|NODE_(?:OPTIONS|PATH)$|(?:OPENAI|GROQ|XAI)_)/i.test(key)) delete env[key];
  }
  env.HOLODEK_DESKTOP_TOKEN = token;
  env.HOLODEK_DESKTOP_PORT = String(port);
  if (smokeReport) env.HOLODEK_OLLAMA_URL = 'http://127.0.0.1:1/v1';

  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, 'w');
  try {
    server = spawn(node, [path.join(game, 'server.js')], { cwd: game, env,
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
      overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    if (target.protocol === 'https:') shell.openExternal(url).catch(console.error);
    return { action: 'deny' };
  });
  contents.on('did-create-window', window => configureWindow(window.webContents));
}

async function verifyInstalledWindow() {
  const headers = { 'X-Holodek-Desktop': token };
  const visible = await fetch(base + home);
  const health = await (await fetch(base + '/game/lifecycle', { headers })).json();
  const helpers = await (await fetch(base + '/room-helpers', { headers })).json();
  const ui = await mainWindow.webContents.executeJavaScript(`({
    title: document.title,
    jquery: window.jQuery?.fn.jquery,
    phaser: typeof window.Phaser?.Game === 'function',
    menu: !!document.getElementById('environment-lab-button'),
    nodeDisabled: typeof require === 'undefined'
  })`);
  if (visible.status !== 403 || health.pid !== server.pid || health.connectedWindows !== 1 ||
      helpers.location !== 'local' || helpers.concurrency !== 3 || ui.jquery !== '3.6.0' || !ui.phaser || !ui.menu || !ui.nodeDisabled) {
    throw Error('The installed game did not pass its startup checks: ' + JSON.stringify({ ui, health, helpers, unauthorized: visible.status }));
  }
  fs.writeFileSync(smokeReport, JSON.stringify({ ui, health, helpers, unauthorized: visible.status }));
  stop();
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

  mainWindow = new BrowserWindow({ title: 'Holodek', show: false, autoHideMenuBar: true, backgroundColor: '#101014',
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
