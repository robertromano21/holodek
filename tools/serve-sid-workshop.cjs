'use strict';
const express = require('express');

function createApp() {
  const app = express();
  require('../retort/sidArchive').install(app, express);
  app.get('/music/workshop-health', (req, res) => res.json({ ready: true, workshop: true, pid: process.pid, apiVersion: 2, composerRevision: 7 }));
  return app;
}

if (require.main === module) {
  const logger = require('../serverLogger').installServerLogger(undefined, { component: 'sid-workshop' });
  const port = Number(process.env.HOLODEK_SID_WORKSHOP_PORT) || 3002;
  const server = createApp().listen(port, '127.0.0.1', () => {
    console.info(`SID Workshop: http://127.0.0.1:${port}/sid-to-wav.html`);
  });
  server.on('error', error => {
    console.error(`SID Workshop could not listen on port ${port}: ${error.code || 'server error'}`);
    process.exitCode = 1; void logger?.close();
  });
  server.once('close', () => { console.info('[SidWorkshop] Session stopped.'); void logger?.close(); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}

module.exports = { createApp };
