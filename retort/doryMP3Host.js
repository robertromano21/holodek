'use strict';

// Dory needs its custom llama.cpp runtime. Holodek starts it on demand,
// reusing an existing server only when that server has the same ~MP3 GGUF.
const fs = require('node:fs');
const net = require('node:net');
const { spawn } = require('node:child_process');

const RUNTIME = 'C:/Users/rober/holodek/dory2.0-4b';
const EXE = RUNTIME + '/build-cuda-msvc/bin/llama-server.exe';
let owned = null, pending = null;

const normalize = p => String(p || '').replace(/\\/g, '/').toLowerCase();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function installed(profile) {
  try { return fs.existsSync(EXE) && fs.existsSync(profile.gguf); } catch { return false; }
}

async function serves(port, profile) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/props', { signal: AbortSignal.timeout(1500), redirect: 'error' });
    if (!response.ok) return false;
    const props = await response.json();
    return normalize(props.model_path) === normalize(profile.gguf);
  } catch { return false; }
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

async function existing(profile) {
  const ports = [];
  if (owned && owned.child.exitCode === null && !owned.child.killed) ports.push(owned.port);
  for (const port of [11844, 11846]) if (!ports.includes(port)) ports.push(port);
  for (const port of ports) if (await serves(port, profile)) return port;
  return null;
}

async function start(profile) {
  const found = await existing(profile);
  if (found) return found;
  if (owned && !owned.ended) throw new Error(profile.name + ' did not respond. No other model was substituted.');
  if (!installed(profile)) throw new Error(profile.name + ' is unavailable: its Dory llama.cpp runtime or ~MP3 GGUF was not found. No other model was substituted.');

  let port;
  try { port = await freePort(11846); }
  catch { port = await freePort(0); }

  const args = [
    '--model', profile.gguf, '--alias', profile.apiModel, '--host', '127.0.0.1', '--port', String(port),
    '--device', 'CUDA0', '--gpu-layers', 'all', '--ctx-size', '50000', '--parallel', '1',
    '--batch-size', '512', '--ubatch-size', '512', '--flash-attn', 'on', '--cache-type-k', 'q4_0', '--cache-type-v', 'q4_0',
    '--cache-ram', '0', '--ctx-checkpoints', '0', '--sleep-idle-seconds', '30', '--jinja', '--reasoning', 'off',
    '--no-ui', '--no-context-shift', '--cors-origins', 'localhost', '--no-cors-credentials',
    '--override-kv', 'dory2.num_loops=int:1,dory2.recurrent_kv_cache_mode=str:last_loop'
  ];
  const env = { ...process.env };
  const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = RUNTIME + '/cuda-13.4.1/bin/x64;' + (env[pathKey] || '');
  const child = spawn(EXE, args, { env, cwd: RUNTIME, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const record = { child, port, ended: false, error: null, log: '' };
  owned = record;
  child.stderr.on('data', chunk => { record.log = (record.log + chunk.toString()).slice(-2000); });
  child.once('error', error => { record.error = error; record.ended = true; });
  child.once('exit', () => { record.ended = true; if (owned === record) owned = null; });

  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (record.ended) {
      const other = await existing(profile);
      if (other) return other;
      throw new Error(profile.name + ' could not start automatically. ' + (record.error?.message || record.log.trim().split(/\r?\n/).slice(-3).join(' ')) + ' No other model was substituted.');
    }
    if (await serves(port, profile)) return port;
    await delay(300);
  }
  if (!record.ended) child.kill();
  throw new Error(profile.name + ' did not start within 90 seconds. No other model was substituted.');
}

async function ensure(profile, signal) {
  signal?.throwIfAborted();
  if (!pending) pending = start(profile).finally(() => { pending = null; });
  const port = await pending;
  signal?.throwIfAborted();
  return 'http://127.0.0.1:' + port + '/v1';
}

process.once('exit', () => {
  if (owned && !owned.ended) { try { owned.child.kill(); } catch {} }
});

module.exports = { installed, ensure, serves };
