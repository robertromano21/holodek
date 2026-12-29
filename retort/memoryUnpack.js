'use strict';

// Retrieval always uses the original text. Packed Microscope blocks are only
// for model injection; decode them before splitting, truncating, or embedding.
const MEMORY_START = '=== MICROSCOPE ASSEMBLY v1 (LONG-TAIL MEMORY) ===';
const MEMORY_END = '=== END ASSEMBLY ===';
const MARKER = /~MP[WR2]/;
const MARKERS = /~MP[WR2]/g;

function hasMarker(value) {
  return typeof value === 'string' && value.indexOf('~MP') !== -1 && MARKER.test(value);
}

function startsPacked(value, index = 0) {
  if (value.charCodeAt(index) !== 126) return false;
  const h = value.slice(index, index + 4);
  return h === '~MPW' || h === '~MPR' || h === '~MP2';
}

function decode(value, depth) {
  if (depth > 8) throw new Error('Invalid packed Microscope Assembly: too many nested packed layers');
  if (!hasMarker(value)) return value;
  const Packer = require('./microscopePacker');

  if (startsPacked(value)) {
    const plain = Packer.unpack(value);
    // ~MPR explicitly escapes literal text that begins with a reserved header.
    if (value.startsWith('~MPR')) return plain;
    return decode(plain, depth + 1);
  }

  let text = value;
  if (text.includes(MEMORY_START)) {
    let cursor = 0, result = '';
    while (cursor < text.length) {
      const start = text.indexOf(MEMORY_START, cursor);
      if (start < 0) break;
      const bodyStart = start + MEMORY_START.length;
      const end = text.indexOf(MEMORY_END, bodyStart);
      if (end < 0) break;
      const body = text.slice(bodyStart, end);
      const inner = body.trim();
      result += text.slice(cursor, bodyStart);
      if (startsPacked(inner)) {
        const offset = body.indexOf(inner);
        result += body.slice(0, offset) + decode(inner, depth + 1) + body.slice(offset + inner.length);
      } else {
        result += decode(body, depth + 1);
      }
      cursor = end;
    }
    text = result + text.slice(cursor);
    if (!hasMarker(text)) return text;
  }

  // Embedded blocks have no separate length field. A new marker begins another
  // block; otherwise a labeled or line-based block ends at the next newline.
  MARKERS.lastIndex = 0;
  const positions = [];
  let match;
  while ((match = MARKERS.exec(text)) !== null) positions.push(match.index);
  if (!positions.length) return text;

  let result = '', cursor = 0;
  for (let i = 0; i < positions.length; i++) {
    const start = positions[i];
    if (start < cursor) continue;
    const limit = i + 1 < positions.length ? positions[i + 1] : text.length;
    let end = limit;
    const leading = text.slice(0, start);
    if (!leading.trim()) {
      // The whole value is packed, with only leading whitespace before it.
      end = text.length;
      const trimmedEnd = text.trimEnd().length;
      result += text.slice(cursor, start) + decode(text.slice(start, trimmedEnd), depth + 1);
      cursor = trimmedEnd;
      break;
    }
    const newline = text.indexOf('\n', start);
    if (newline >= 0 && newline < end) end = newline;
    if (end > start && text.charCodeAt(end - 1) === 13) end--;
    result += text.slice(cursor, start) + decode(text.slice(start, end), depth + 1);
    cursor = end;
  }
  return result + text.slice(cursor);
}

function isMP3Memory(value) {
  return typeof value === 'string' && value.startsWith('~MP3');
}

function unpackMemoryText(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    value = Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf8');
  }
  if (isMP3Memory(value)) return require('./microscopePacker').unpack(value);
  if (!hasMarker(value)) return value;
  return decode(value, 0);
}

const FIELDS = ['text', 'excerpt', 'roomName', 'speaker', 'topic', 'kind', 'category'];
const shadows = new WeakMap();

// Keep a plain retrieval shadow without mutating stored or frozen records.
function unpackMemoryRecord(record) {
  if (!record || typeof record !== 'object') return record;
  if (isMP3Memory(record.text)) {
    const plain = { ...record, text: typeof record.plainText === 'string' ? record.plainText :
      require('./microscopePacker').unpack(record.text) };
    for (const field of FIELDS) {
      if (field !== 'text' && Object.prototype.hasOwnProperty.call(record, field)) plain[field] = unpackMemoryText(record[field]);
    }
    return plain;
  }
  let changed = false;
  for (const field of FIELDS) {
    const value = record[field];
    if (hasMarker(value) || isMP3Memory(value) || Buffer.isBuffer(value) || value instanceof Uint8Array) {
      changed = true;
      break;
    }
  }
  if (!changed) {
    shadows.delete(record);
    return record;
  }
  const cached = shadows.get(record);
  if (cached && FIELDS.every(field => cached.source[field] === record[field]) &&
      Object.keys(record).length === Object.keys(cached.source).length &&
      Object.keys(record).every(key => cached.source[key] === record[key])) {
    return cached.plain;
  }
  const plain = { ...record };
  for (const field of FIELDS) {
    if (Object.prototype.hasOwnProperty.call(record, field)) plain[field] = unpackMemoryText(record[field]);
  }
  shadows.set(record, { source: { ...record }, plain });
  return plain;
}

module.exports = { unpackMemoryText, unpackMemoryRecord, hasMarker };
