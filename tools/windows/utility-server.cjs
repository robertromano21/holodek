'use strict';

const path = require('node:path');
const express = require('express');
const root = path.resolve(__dirname, '../..');
const token = process.env.HOLODEK_DESKTOP_TOKEN;
if (!process.connected || !token) throw Error('Launch this service from Holodek Utilities.');

const ownership = require('../../gameProcessOwner').install();
const logger = require('../../serverLogger').installServerLogger(undefined, { component: 'utilities' });
const voice = require('../../retort/sidVoice');
const models = require('../../retort/gameModels');
const lab = require('../../retort/environmentLab');
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => req.get('X-Holodek-Desktop') === token ? next() : res.sendStatus(403));
app.get('/utilities', (_req, res) => res.sendFile(path.join(__dirname, 'utilities.html')));
app.get('/utilities.js', (_req, res) => res.sendFile(path.join(__dirname, 'utilities.js')));
app.get('/environment-lab/:kind', (req, res, next) => {
  const kind = req.params.kind;
  const seed = req.query.seed;
  if (!Object.hasOwn(lab.descriptions, kind)) return res.sendStatus(404);
  if (seed !== undefined && (typeof seed !== 'string' || !seed.length)) return res.sendStatus(400);
  try { res.json({ dungeon: lab.buildEnvironmentLab(kind, { seed }) }); }
  catch (error) { next(error); }
});

app.post('/provider-key', express.json({ limit: '2kb' }));
models.install(app);
voice.install(app, express);
app.use(require('../serve-sid-workshop.cjs').createApp());
app.use(require('../serve-portrait-workshop.cjs').createApp());
app.use('/assets', express.static(path.join(root, 'assets')));
app.use('/node_modules/phaser/dist', express.static(path.join(root, 'node_modules/phaser/dist')));

const lifecycle = require('../../serverLifecycle').install(app, {
  port: Number(process.env.HOLODEK_DESKTOP_PORT), host: '127.0.0.1', ownership,
  beforeClose: async () => { await Promise.allSettled([voice.close(), require('../../retort/websiteAi').service().close(), require('../../retort/pcModelHost').close()]); },
  flush: () => logger?.close()
});
process.once('disconnect', () => lifecycle.shutdown('desktop-disconnected'));
lifecycle.listen();
