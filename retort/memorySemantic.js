'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { unpackMemoryText, unpackMemoryRecord } = require('./memoryUnpack');

const EMBED_DIM = 384;
const EMBED_BYTES = EMBED_DIM * 4;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

// Warp-style monomorphic 4x-unrolled dot product over 384-dim Float32Array vectors.
function dot384(a, b) {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  for (let d = 0; d < EMBED_DIM; d += 4) {
    s0 += a[d] * b[d];
    s1 += a[d + 1] * b[d + 1];
    s2 += a[d + 2] * b[d + 2];
    s3 += a[d + 3] * b[d + 3];
  }
  return (s0 + s1) + (s2 + s3);
}

// Single-pass Float32Array L2 normalization (zero spread, zero boxed Array allocation).
function normalizeVector384(raw) {
  if (!raw || raw.length !== EMBED_DIM) return null;
  let sumSq = 0;
  for (let i = 0; i < EMBED_DIM; i++) {
    const v = raw[i];
    if (!Number.isFinite(v)) return null;
    sumSq += v * v;
  }
  const inv = sumSq > 0 ? 1 / Math.sqrt(sumSq) : 1;
  const out = new Float32Array(EMBED_DIM);
  for (let i = 0; i < EMBED_DIM; i++) out[i] = raw[i] * inv;
  return out;
}

// Decode 384 little-endian float32s from a Buffer directly into a Float32Array.
function readVector384(bytes) {
  if (!bytes || bytes.length !== EMBED_BYTES) return null;
  const out = new Float32Array(EMBED_DIM);
  if (IS_LITTLE_ENDIAN && (bytes.byteOffset & 3) === 0) {
    const view = new Float32Array(bytes.buffer, bytes.byteOffset, EMBED_DIM);
    for (let i = 0; i < EMBED_DIM; i++) {
      const v = view[i];
      if (!Number.isFinite(v)) return null;
      out[i] = v;
    }
  } else {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, EMBED_BYTES);
    for (let i = 0; i < EMBED_DIM; i++) {
      const v = dv.getFloat32(i * 4, true);
      if (!Number.isFinite(v)) return null;
      out[i] = v;
    }
  }
  return out;
}

// Encode a Float32Array(384) to a Buffer for disk cache.
function writeVector384Bytes(vec) {
  if (IS_LITTLE_ENDIAN) {
    return Buffer.from(vec.buffer, vec.byteOffset, EMBED_BYTES);
  }
  const bytes = Buffer.allocUnsafe(EMBED_BYTES);
  for (let i = 0; i < EMBED_DIM; i++) bytes.writeFloatLE(vec[i], i * 4);
  return bytes;
}

// Single-pass sentence splitter matching /[^.!?\n]+(?:[.!?]+["'\u201d\u2019]*|$)/gu
// with zero regex execution.
function passages(row) {
  row = unpackMemoryRecord(row);
  const src = row.text;
  const len = src.length;
  const parts = [];
  let text = '';
  let matchedAny = false;
  let i = 0;

  while (i < len) {
    // Skip terminator chars before next sentence start
    while (i < len) {
      const c = src.charCodeAt(i);
      if (c === 46 || c === 33 || c === 63 || c === 10) i++;
      else break;
    }
    if (i >= len) break;
    const start = i;
    // Consume non-terminator chars
    while (i < len) {
      const c = src.charCodeAt(i);
      if (c === 46 || c === 33 || c === 63 || c === 10) break;
      i++;
    }
    // Consume optional [.!?]+ followed by ["'”’]*
    if (i < len) {
      const c = src.charCodeAt(i);
      if (c === 46 || c === 33 || c === 63) {
        while (i < len) {
          const p = src.charCodeAt(i);
          if (p === 46 || p === 33 || p === 63) i++;
          else break;
        }
        while (i < len) {
          const q = src.charCodeAt(i);
          if (q === 34 || q === 39 || q === 0x201d || q === 0x2019) i++;
          else break;
        }
      }
    }
    matchedAny = true;
    const sentLen = i - start;
    if (text.length > 0 && text.length + sentLen > 420) {
      parts.push(text);
      text = '';
    }
    if (sentLen <= 420) {
      const part = src.slice(start, i).trim();
      if (text.length > 0 && text.length + part.length > 420) {
        parts.push(text);
        text = '';
      }
      text = text.length > 0 ? text + ' ' + part : part;
    } else {
      for (let n = start; n < i; n += 420) {
        const end = n + 420 < i ? n + 420 : i;
        const part = src.slice(n, end).trim();
        if (text.length > 0 && text.length + part.length > 420) {
          parts.push(text);
          text = '';
        }
        text = text.length > 0 ? text + ' ' + part : part;
      }
    }
  }

  if (!matchedAny) {
    // Fallback matching regex || [row.text]
    for (let n = 0; n < len; n += 420) {
      const part = src.slice(n, n + 420).trim();
      if (text.length > 0 && text.length + part.length > 420) {
        parts.push(text);
        text = '';
      }
      text = text.length > 0 ? text + ' ' + part : part;
    }
  }
  if (text) parts.push(text);

  const prefix = row.roomName
    ? (row.speaker ? row.roomName + '\n' + row.speaker + '\n' : row.roomName + '\n')
    : (row.speaker ? row.speaker + '\n' : '');
  const out = new Array(parts.length);
  for (let k = 0; k < parts.length; k++) {
    out[k] = prefix ? prefix + parts[k] : parts[k];
  }
  return out;
}

function createService({ modelDir = path.join(__dirname, '..', 'models', 'memory'),
  cacheDir = path.join(__dirname, '..', '.retort-data', 'memory-vectors'), embed, logger = console } = {}) {
  let worker, ready, sequence = 0, status, chain = Promise.resolve(), closed = false;
  const pending = new Map(), vectors = new Map(), textKeys = new Map();
  const manifestPath = path.join(modelDir, 'manifest.json');
  const configured = !!embed || fs.existsSync(manifestPath);
  let modelKey;
  function report(value, extra = {}) {
    if (status === value) return;
    status = value; logger.info('[SemanticMemory]', JSON.stringify({ status: value, ...extra }));
  }
  function start() {
    if (closed) return Promise.reject(Error('Game memory worker stopped.'));
    if (ready) return ready;
    ready = (async () => {
      if (!configured) { report('not-installed'); return; }
      if (embed) { modelKey = 'test-encoder'; return; }
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      for (const file of ['model.onnx', 'vocab.txt']) {
        if (digest(fs.readFileSync(path.join(modelDir, file))) !== manifest.files?.[file]) throw Error(`Memory model checksum mismatch: ${file}`);
      }
      modelKey = digest(JSON.stringify(manifest));
      worker = new Worker(path.join(__dirname, 'memoryEmbeddingWorker.js'), { workerData: { modelDir } });
      worker.unref();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Local memory model startup timed out.')), 30000);
        worker.on('message', message => {
          if (message.ready) { clearTimeout(timer); resolve(); return; }
          const task = pending.get(message.id);
          if (!task) return;
          pending.delete(message.id); clearTimeout(task.timer);
          message.error ? task.reject(Error(message.error)) : task.resolve(message.vectors);
          if (!pending.size) worker.unref();
        });
        worker.on('error', error => { clearTimeout(timer); reject(error); for (const task of pending.values()) { clearTimeout(task.timer); task.reject(error); } pending.clear(); });
        worker.on('exit', code => {
          clearTimeout(timer);
          const error = Error(`Local memory worker exited (${code}).`);
          reject(error);
          for (const task of pending.values()) { clearTimeout(task.timer); task.reject(error); }
          pending.clear();
        });
      });
      report('ready', { model: manifest.model, revision: manifest.revision });
    })();
    return ready;
  }
  async function encode(texts) {
    if (closed) throw Error('Game memory worker stopped.');
    texts = texts.map(unpackMemoryText);
    if (embed) return embed(texts);
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(Error('Local memory encoding timed out.')); }, 30000);
      pending.set(id, { resolve, reject, timer }); worker.ref(); worker.postMessage({ id, texts });
    });
  }
  async function vectorize(texts) {
    texts = texts.map(unpackMemoryText);
    const count = texts.length;
    const keys = new Array(count);
    const result = new Array(count);
    let missing = null;
    for (let i = 0; i < count; i++) {
      const text = texts[i];
      let k = textKeys.get(text);
      if (k === undefined) {
        k = digest(modelKey + text);
        textKeys.set(text, k);
      }
      keys[i] = k;
      const cached = vectors.get(k);
      if (cached !== undefined) {
        result[i] = cached;
        continue;
      }
      const file = path.join(cacheDir, k + '.bin');
      const bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
      const vec = bytes ? readVector384(bytes) : null;
      if (vec !== null) {
        vectors.set(k, vec);
        result[i] = vec;
        continue;
      }
      if (missing === null) missing = new Map();
      missing.set(k, text);
    }
    if (missing !== null) {
      const entries = [...missing];
      for (let i = 0; i < entries.length; i += 8) {
        const batch = entries.slice(i, i + 8), encoded = await encode(batch.map(([, text]) => text));
        if (encoded.length !== batch.length) throw Error('Incomplete local memory embeddings.');
        fs.mkdirSync(cacheDir, { recursive: true });
        for (let j = 0; j < batch.length; j++) {
          const normalized = normalizeVector384(encoded[j]);
          if (normalized === null) throw Error('Invalid local memory embedding.');
          vectors.set(batch[j][0], normalized);
          fs.writeFileSync(path.join(cacheDir, batch[j][0] + '.bin'), writeVector384Bytes(normalized));
        }
      }
      for (let i = 0; i < count; i++) {
        if (result[i] === undefined) result[i] = vectors.get(keys[i]);
      }
    }
    // Disk remains the disposable long-term vector cache; RAM does not grow with a campaign forever.
    while (vectors.size > 24576) vectors.delete(vectors.keys().next().value);
    while (textKeys.size > 24576) textKeys.delete(textKeys.keys().next().value);
    return result;
  }
  function rank(query, records) {
    const work = async () => {
      const started = Date.now();
      try {
        await start();
        query = unpackMemoryText(query);
        if (!configured || !query?.trim()) return new Map();
        const rows = [];
        for (let i = 0; i < records.length; i++) {
          if (records[i].kind !== 'biography') rows.push(unpackMemoryRecord(records[i]));
        }
        const fragRows = [];
        const texts = [query.slice(0, 1200)];
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const p = passages(row);
          for (let j = 0; j < p.length; j++) {
            fragRows.push(row);
            texts.push(p[j]);
          }
        }
        const encoded = await vectorize(texts);
        const target = encoded[0];
        const scores = new Map();
        for (let i = 0; i < fragRows.length; i++) {
          const id = fragRows[i].id;
          const score = dot384(encoded[i + 1], target);
          const prev = scores.get(id);
          if (prev === undefined || score > prev) scores.set(id, score);
        }
        // Return a matching exchange's response too, rather than a lone question or aside.
        const episodes = new Map();
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const key = row.runId + ':' + row.roomKey + ':' + row.turn;
          const s = scores.get(row.id) ?? -1;
          const prev = episodes.get(key);
          if (prev === undefined || s > prev) episodes.set(key, s);
        }
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (row.kind === 'room-history' && row.source === 'room-turn-narrative') {
            const ep = 0.98 * episodes.get(row.runId + ':' + row.roomKey + ':' + row.turn);
            const prev = scores.get(row.id) ?? -1;
            if (ep > prev) scores.set(row.id, ep);
          }
        }
        const ranked = [];
        for (const entry of scores) {
          if (entry[1] >= 0.25) ranked.push(entry);
        }
        ranked.sort((a, b) => b[1] - a[1]);
        if (ranked.length > 24) ranked.length = 24;
        logger.info('[SemanticRecall]', JSON.stringify({ query: query.slice(0, 400), records: rows.length,
          ms: Date.now() - started, matches: ranked.map(([id, similarity]) => ({ id, similarity: Math.round(similarity * 1000) / 1000 })) }));
        return new Map(ranked);
      } catch (error) {
        report('error', { error: error.message, keywordRecall: 'still-active' });
        return new Map();
      }
    };
    const result = chain.then(work); chain = result.catch(() => {}); return result;
  }
  return { rank, close: async () => {
    closed = true;
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(Error('Game memory worker stopped.')); }
    pending.clear(); if (worker) await worker.terminate();
  }, configured };
}

let service;
module.exports = {
  createService,
  passages,
  dot384,
  normalizeVector384,
  readVector384,
  rank: (query, records) => (service ||= createService()).rank(query, records),
  close: () => service?.close(),
};
