'use strict';
const Models = require('./gameModels');
const { parentPort, workerData } = require('node:worker_threads');
function workerProgress({ component, status, model, phase, attempt }) {
  if (parentPort && workerData?.job?.key) parentPort.postMessage({ type: 'progress', jobId: workerData.job.id,
    runId: workerData.job.runId, component, status, model, phase, attempt });
}
const clean = (value, limit) => require('./privateDiagnostics').clean(String(value ?? '').replace(/data:(?:image|audio)\/[^\s"']+/gi, '[media omitted]'), limit);
function report(component, { status = 'fallback', reason, response, ...context } = {}) {
  const activeProfile = Models.profile('gpt-4.1-mini');
  const hybridRoute = activeProfile?.hybridRoutes ? Models.resolveHybridModel(activeProfile, { component, tier: context.attempt > 1 ? 'heavy' : null }) : null;
  const event = { component, status, model: activeProfile.id, ...(hybridRoute ? { resolvedModel: hybridRoute.model, hybridTier: hybridRoute.tier } : {}) };
  for (const [key, value] of Object.entries(context).slice(0, 16))
    event[key] = typeof value === 'number' || typeof value === 'boolean' || value === null ? value : clean(typeof value === 'object' ? JSON.stringify(value) : value, 400);
  if (reason) {
    event.reason = clean(reason.message || reason, 1600);
    if (reason.code) event.code = clean(reason.code, 80);
    if (reason.responseEvidence) event.responseEvidence = require('./privateDiagnostics').value(reason.responseEvidence);
  }
  if (response !== undefined) { event.responseChars = String(response).length; event.responsePreview = clean(response, 1600); }
  workerProgress({ component, status, model: event.resolvedModel || event.model, phase: event.phase, attempt: event.attempt });
  require('./startupTasks').report({ component, status, path: context.path });
  console[['rejected', 'fallback', 'failed'].includes(status) ? 'warn' : 'info']('[GenerationFallback]', JSON.stringify(event));
  return event;
}
module.exports = { report, workerProgress };
