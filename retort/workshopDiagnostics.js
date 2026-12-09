'use strict';
const { clean } = require('./privateDiagnostics');

const browserEvents = {
  portrait: new Set(['session_opened', 'rendered', 'render_failed', 'retry_local']),
  sid: new Set(['session_opened', 'wav_started', 'wav_finished', 'wav_failed', 'wav_cancelled', 'playback_failed']),
};
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const localAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function sessionId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
}

function write(tool, fields, failure = false) {
  console[failure ? 'warn' : 'info']('[WorkshopSession]', JSON.stringify({ tool, ...fields }));
}

function summarizeError(error) {
  const causes = [];
  for (let source = error, i = 0; source && i < 4; source = source.cause, i++) {
    causes.push({ name: clean(source.name, 100), message: clean(source.message, 650),
      ...(source.code ? { code: clean(source.code, 80) } : {}),
      ...(Number.isInteger(source.status) ? { status: source.status } : {}) });
  }
  return causes;
}

function browserHandler(tool) {
  return (req, res) => {
    const origin = req.get('Origin');
    if (!localAddresses.has(req.socket.remoteAddress) || !localHosts.has(req.hostname) ||
        origin !== req.protocol + '://' + req.get('Host')) return res.sendStatus(403);
    const { phase, session, message, metrics } = req.body || {};
    if (!browserEvents[tool]?.has(phase) || !sessionId(session)) return res.sendStatus(400);
    const numbers = Object.fromEntries(['seconds', 'sampleRate', 'subtune', 'bytes', 'layers', 'elapsedMs']
      .filter(key => Number.isFinite(metrics?.[key]) && metrics[key] >= 0).map(key => [key, metrics[key]]));
    write(tool, { phase, session, ...numbers,
      ...(typeof message === 'string' ? { message: clean(message, 420) } : {}) }, phase.endsWith('_failed'));
    res.status(204).end();
  };
}

module.exports = { browserHandler, sessionId, summarizeError, write };
