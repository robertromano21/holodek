'use strict';

// Opt-in compressed KV cache. Both models share one on-demand llama.cpp server.
// The original Dory server on 11844 and Ollama are never started or stopped here.
const fs = require('node:fs');
const net = require('node:net');
const { spawn } = require('node:child_process');

const ROOT = 'C:/Users/rober/holodek/kvbits-proto';
const EXE = ROOT + '/build/bin/llama-server.exe';
const CUDA = 'C:/Users/rober/holodek/dory2.0-4b/cuda-13.4.1/bin/x64';
const PREFERRED_PORT = 11847;
let owned = null;
let queue = Promise.resolve();

const normalize = p => String(p || '').replace(/\\/g, '/').toLowerCase();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function installed(profile) {
  try {
    return [EXE, profile.gguf, profile.kvbits.codec].every(p => fs.existsSync(p));
  } catch { return false; }
}

async function identity(port) {
  try {
    const [propsResponse, modelsResponse] = await Promise.all([
      fetch('http://127.0.0.1:' + port + '/props', { signal: AbortSignal.timeout(1500), redirect: 'error' }),
      fetch('http://127.0.0.1:' + port + '/v1/models', { signal: AbortSignal.timeout(1500), redirect: 'error' })
    ]);
    if (!propsResponse.ok || !modelsResponse.ok) return null;
    const props = await propsResponse.json();
    const models = await modelsResponse.json();
    return { path: normalize(props.model_path), ids: Array.isArray(models.data) ? models.data.flatMap(m => [m.id, ...(Array.isArray(m.aliases) ? m.aliases : [])]) : [] };
  } catch { return null; }
}

function matches(id, profile) {
  return !!id && id.path === normalize(profile.gguf) && id.ids.includes(profile.apiModel);
}

function freePort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      const chosen = server.address().port;
      server.close(() => resolve(chosen));
    });
  });
}

async function stopOwned(record) {
  if (!record || record.ended) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The previous kvbits model did not stop. No other model was substituted.')), 10000);
    record.child.once('exit', () => { clearTimeout(timer); resolve(); });
    record.child.kill();
  });
}

function argumentsFor(profile, port) {
  const k = profile.kvbits;
  const args = [
    '--model', profile.gguf, '--alias', k.aliases, '--host', '127.0.0.1', '--port', String(port),
    '--device', 'CUDA0', '--gpu-layers', 'all', '--ctx-size', '50000', '--parallel', '1',
    '--batch-size', '512', '--ubatch-size', '512', '--flash-attn', 'on',
    '--cache-type-k', k.cacheK, '--cache-type-v', k.cacheV,
    '--cache-ram', '0', '--ctx-checkpoints', '0', '--sleep-idle-seconds', '30',
    '--jinja', '--reasoning', 'off', '--no-ui', '--no-context-shift', '--fit', 'off', '--spec-type', 'none',
    '--cors-origins', 'localhost', '--no-cors-credentials', '--kvbits', k.codec
  ];
  if (k.model === 'dory') args.push('--override-kv', 'dory2.num_loops=int:1,dory2.recurrent_kv_cache_mode=str:last_loop');
  return args;
}

async function start(profile) {
  if (owned && !owned.ended) {
    if (owned.id === profile.id && matches(await identity(owned.port), profile)) return owned.port;
    if (owned.id !== profile.id) await stopOwned(owned);
    else throw new Error(profile.name + ' did not respond. No other model was substituted.');
  }

  const manual = await identity(PREFERRED_PORT);
  if (matches(manual, profile)) return PREFERRED_PORT;
  if (manual && manual.ids.some(id => id === 'dory2.0-4b-kvbits' || id === 'qwen3.5-4b-kvbits'))
    throw new Error('Another kvbits model was started manually on port ' + PREFERRED_PORT + '. Stop that kvbits server before switching models. No other model was substituted.');

  if (!installed(profile)) throw new Error(profile.name + ' is unavailable: its kvbits runtime, model, or codec was not found. No other model was substituted.');

  let port;
  try { port = await freePort(PREFERRED_PORT); }
  catch { port = await freePort(0); }

  const env = { ...process.env };
  const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = CUDA + ';' + ROOT + '/build/bin;' + (env[pathKey] || '');
  for (const key of Object.keys(env)) {
    if (['HOLODEK_KVBITS_CODEC', 'HOLODEK_KVBITS_Q8'].includes(key.toUpperCase())) delete env[key];
  }
  if (profile.kvbits.highPrecision) env.HOLODEK_KVBITS_Q8 = profile.kvbits.highPrecision;

  const child = spawn(EXE, argumentsFor(profile, port), { env, cwd: ROOT, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const record = { child, port, id: profile.id, ended: false, error: null, log: '' };
  owned = record;
  child.stderr.on('data', chunk => { record.log = (record.log + chunk.toString()).slice(-2000); });
  child.once('error', error => { record.error = error; record.ended = true; });
  child.once('exit', () => { record.ended = true; if (owned === record) owned = null; });

  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (record.ended)
      throw new Error(profile.name + ' could not start automatically. ' + (record.error?.message || record.log.trim().split(/\r?\n/).slice(-3).join(' ')) + ' No other model was substituted.');
    if (matches(await identity(port), profile)) return port;
    await delay(300);
  }
  if (!record.ended) child.kill();
  throw new Error(profile.name + ' did not start within 90 seconds. No other model was substituted.');
}

async function ensure(profile, signal) {
  signal?.throwIfAborted();
  const task = queue.then(() => {
    signal?.throwIfAborted();
    return start(profile);
  });
  queue = task.catch(() => {});
  const port = await task;
  signal?.throwIfAborted();
  return 'http://127.0.0.1:' + port + '/v1';
}

process.once('exit', () => {
  if (owned && !owned.ended) { try { owned.child.kill(); } catch {} }
});

module.exports = { installed, ensure, identity, argumentsFor, PREFERRED_PORT };
