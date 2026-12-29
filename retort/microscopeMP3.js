'use strict';

// Wire format used to train the shipped standalone ~MP3 models.
// System instructions stay readable; user context uses the input dictionary;
// assistant history and generated answers use the output dictionary.
const INSTRUCTION = 'Output format: emit ~MP3-packed output using the output dictionary; the game unpacks it before display.';
const OUTPUT_HEADER = '~MP3\u00fc';
const cache = new Map();
let cacheChars = 0;
const MAX_CACHE_ENTRIES = 128;
const MAX_CACHE_CHARS = 2 * 1024 * 1024;

function packText(text, side) {
  const key = side + ':' + text;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const Packer = require('./microscopePacker');
  const plain = require('./memoryUnpack').unpackMemoryText(text);
  const stored = require('./microscopeStructuredMemory').packedFor(plain, side);
  const packed = stored || Packer.packV3(plain, { side }).packed;
  if (Packer.unpack(packed) !== plain) throw new Error('The ~MP3 input did not round-trip losslessly.');
  const size = key.length + packed.length;
  if (size <= MAX_CACHE_CHARS) {
    while (cache.size && (cache.size >= MAX_CACHE_ENTRIES || cacheChars + size > MAX_CACHE_CHARS)) {
      const oldest = cache.keys().next().value;
      cacheChars -= oldest.length + cache.get(oldest).length;
      cache.delete(oldest);
    }
    cache.set(key, packed);
    cacheChars += size;
  }
  return packed;
}

const PLAIN_TEXT_INSTRUCTION = 'Output standard plain English UTF-8 text inside all JSON strings, spelling out every word and separating words with normal spaces. NEVER emit ~MP3 shorthand symbols or non-ASCII CJK, Vietnamese, or Kana compression glyphs, even when the input context uses compressed text. Fill each requested field once with meaningful content, avoid repeating phrases, and end the answer after the closing brace.';
const PLAIN_INSTRUCTION = 'Output format: return only unpacked plain JSON matching the requested schema. ' + PLAIN_TEXT_INSTRUCTION;
const CONVERTED_SYSTEM = Symbol.for('holodek.convertedSystemContext');

function isStructured(body) {
  if (!body) return false;
  const rf = body.response_format;
  return !!(rf && (rf.type === 'json_schema' || rf.type === 'json_object') ||
    body.format && (body.format === 'json' || typeof body.format === 'object') ||
    body.json_schema || Array.isArray(body.tools) && body.tools.length);
}

function decodeInput(text) {
  if (typeof text !== 'string') return text;
  if (text.startsWith('~MP3') || text.startsWith('~MPW') || text.startsWith('~MPR') || text.startsWith('~MP2'))
    return require('./microscopePacker').unpack(text);
  return text;
}

function messageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return decodeInput(message.content);
  if (Array.isArray(message.content)) return message.content.map(part =>
    part?.type === 'text' && typeof part.text === 'string' ? decodeInput(part.text) : '').join('');
  return '';
}

const REPAIR = /^\s*(?:The previous structured (?:answer|response) (?:failed|was incomplete)|The previous attempt for ONLY slots|Your previous answer failed|Write a corrected complete answer|Correct this validation issue)/i;
const CONTEXT = /^\s*(?:Retrieved campaign evidence\b|Reference sections \(use only if relevant|=== (?:MICROSCOPE ASSEMBLY|CAMPAIGN MEMORY|RELEVANT CAMPAIGN MEMORY)|@V 1\n@H |\[CHILDREN-OF-THE-GRAVE\]|CHILDREN OF THE GRAVE|\[SETTING:|\[START-ROOM\]|Instructions for the (?:Grave Master|Holodek):|Hereafter, 'You' refers|The following is some backstory|Room Name: |Room history\b|Campaign history\b|Conversation history\b|Previous conversation\b|Prior turns?\b|(?:World |Campaign )?lore\s*:|(?:Retrieved |Relevant |Campaign )?memory\s*:|SAVED WORLD POPULATION SAMPLE:|Backend context and instructions:\s*(?:Room Name: |FYI: Variability seed|The player is playing as |No confirmed character is recorded))/i;

function isRepair(text) { return REPAIR.test(text); }

function isContextOnly(text) {
  const trimmed = text.trim();
  if (!trimmed || !CONTEXT.test(trimmed)) return false;
  // A context block followed by a live task is split into packed and plain parts.
  const rest = splitContext(trimmed).filter(part => !part.context).map(part => part.text).join('').trim();
  if (rest !== trimmed && rest) return false;
  return true;
}

function contextBlocks(text) {
  const blocks = [];
  const patterns = [
    /\[CHILDREN-OF-THE-GRAVE\][\s\S]*?\[\/CHILDREN-OF-THE-GRAVE\]/g,
    /\[SETTING:[^\]\n]*\][\s\S]*?\[\/SETTING\]/g,
    /\[START-ROOM\][\s\S]*?\[\/START-ROOM\]/g,
    /=== MICROSCOPE ASSEMBLY v1 \(LONG-TAIL MEMORY\) ===[\s\S]*?=== END ASSEMBLY ===/g,
    /=== CAMPAIGN MEMORY ===[\s\S]*?=== END CAMPAIGN MEMORY ===/g,
    /=== RELEVANT CAMPAIGN MEMORY[^\n]*===[\s\S]*?=== END MEMORY ===/g,
    /@V 1\n@H [^\n]*(?:\n@[RNHQFIETP] [^\n]*)*/g
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) blocks.push({ start: match.index, end: match.index + match[0].length });
  }
  // Homebrew worlds can replace the canonical lore with an undelimited master prompt.
  try {
    const Setting = require('./settingLayer');
    if (Setting.current()) {
      const lore = Setting.guidance();
      if (lore) {
        let at = text.indexOf(lore);
        while (at >= 0) {
          blocks.push({ start: at, end: at + lore.length });
          at = text.indexOf(lore, at + lore.length);
        }
      }
    }
  } catch (error) {
    if (error?.code !== 'MODULE_NOT_FOUND') throw error;
  }
  blocks.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const block of blocks) {
    const last = merged[merged.length - 1];
    if (last && block.start < last.end) last.end = Math.max(last.end, block.end);
    else merged.push({ ...block });
  }
  return merged;
}

function splitContext(text) {
  const blocks = contextBlocks(text);
  if (!blocks.length) return [{ text, context: false }];
  const parts = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start > cursor) parts.push({ text: text.slice(cursor, block.start), context: false });
    parts.push({ text: text.slice(block.start, block.end), context: true });
    cursor = block.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), context: false });
  return parts;
}

function removePackedInstruction(text) {
  if (typeof text !== 'string' || !text.includes(INSTRUCTION)) return text;
  return text.split(INSTRUCTION).join('').replace(/\n{3,}/g, '\n\n').trimEnd().replace(/^\n+/, '');
}

function previousAnswer(message) {
  if (!message) return false;
  const generated = require('./microscopeStructuredMemory').GENERATED;
  if (message[generated]) return true;
  if (message.role === 'tool') return true;
  if (message.role !== 'assistant') return false;
  const text = messageText(message).trim();
  if (!text) return false;
  if (text.startsWith('{') || text.startsWith('[')) {
    try { JSON.parse(text); return true; } catch { /* A bracketed work order is still a task. */ }
  }
  return false;
}

const SCHEMA_INSTRUCTION = /"enum"\s*:|"properties"\s*:|\bJSON[ -]?schema\b|\boutput schema\b|\benums?\b|\b(?:allowed|valid|exact|permitted|offered) (?:values|choices|options|template IDs)\b/i;

function historyBoundary(message) {
  if (!message) return false;
  return previousAnswer(message) || message.role === 'assistant';
}

function currentTaskIndices(messages) {
  const current = new Set();
  let i = messages.length - 1;
  let sawRepair = false;
  let task = -1;
  for (; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.role === 'system' || message.role === 'developer') continue;
    const text = messageText(message);
    if (!text.trim()) continue;
    if (isRepair(text)) {
      sawRepair = true;
      current.add(i);
      continue;
    }
    if (sawRepair && previousAnswer(message)) {
      let next = i + 1;
      while (next < messages.length && !messageText(messages[next]).trim()) next++;
      if (next < messages.length && isRepair(messageText(messages[next]))) continue;
    }
    task = i;
    if (!isContextOnly(text)) current.add(i);
    break;
  }
  // Earlier parts of the same task stay readable when they define its schema
  // or enum choices. Other preceding history, lore and memory remain packed.
  if (task >= 0 && !historyBoundary(messages[task])) {
    for (let j = task - 1; j >= 0; j--) {
      const message = messages[j];
      if (!message || message.role === 'system' || message.role === 'developer') continue;
      if (historyBoundary(message)) break;
      const text = messageText(message);
      if (text && !isContextOnly(text) && (isRepair(text) || SCHEMA_INSTRUCTION.test(text))) current.add(j);
    }
  }
  return current;
}

function nativeFormat(wire) {
  if (wire.response_format && ['json_schema', 'json_object'].includes(wire.response_format.type)) return wire.response_format;
  if (wire.json_schema) {
    const spec = wire.json_schema;
    return { type: 'json_schema', json_schema: spec.schema ? { name: spec.name || 'answer', strict: true, schema: spec.schema } :
      { name: 'answer', strict: true, schema: spec } };
  }
  if (wire.format === 'json') return { type: 'json_object' };
  if (wire.format && typeof wire.format === 'object')
    return { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: wire.format } };
  if (Array.isArray(wire.tools) && wire.tools.length) {
    const selected = wire.tool_choice?.function?.name;
    const tool = selected ? wire.tools.find(item => item?.function?.name === selected) : wire.tools.length === 1 ? wire.tools[0] : null;
    if (tool?.function?.parameters)
      return { type: 'json_schema', json_schema: { name: tool.function.name || 'answer', strict: true, schema: tool.function.parameters } };
  }
  return null;
}

function prepareAsymmetric(body, profile) {
  const wire = { ...body };
  const native = nativeFormat(wire);
  let schemas = [];
  if (native) {
    const selected = wire.tool_choice?.function?.name;
    const tool = !wire.response_format && Array.isArray(wire.tools) ?
      wire.tools.find(item => selected ? item?.function?.name === selected : wire.tools.length === 1) : null;
    schemas.push({ description: tool?.function?.description || '',
      schema: native.type === 'json_schema' ? native.json_schema?.schema : { type: 'object' } });
    wire.response_format = native;
    delete wire.tools; delete wire.tool_choice; delete wire.parallel_tool_calls;
  } else {
    // Multiple tools remain native; each tool keeps its own parameter schema.
    schemas = (wire.tools || []).filter(tool => tool?.function?.parameters)
      .map(tool => ({ description: tool.function.description || '', schema: tool.function.parameters }));
  }
  delete wire.format;
  delete wire.json_schema;

  const messages = body.messages;
  const current = currentTaskIndices(messages);
  const out = [];
  const packMessage = (message, text, side) => {
    const stored = require('./microscopeStructuredMemory').packedFor(text, side);
    return stored || packText(text, side);
  };

  messages.forEach((message, index) => {
    if (!message) { out.push(message); return; }
    if (message.role === 'system' || message.role === 'developer') {
      if (typeof message.content === 'string' && message.content.includes(INSTRUCTION)) {
        const content = removePackedInstruction(message.content);
        if (content) out.push({ ...message, content });
      } else if (Array.isArray(message.content)) {
        out.push({ ...message, content: message.content.map(part => part?.type === 'text' && typeof part.text === 'string' ?
          { ...part, text: removePackedInstruction(part.text) } : part) });
      } else out.push(message);
      return;
    }

    const side = message.role === 'assistant' ? 'output' : 'input';
    const converted = message[CONVERTED_SYSTEM] === true ||
      typeof message.content === 'string' && message.content.startsWith('Backend context and instructions:\n');
    const plain = current.has(index) || converted && !previousAnswer(message) && !isContextOnly(messageText(message));

    const render = text => {
      if (!text) return [{ text, context: false, empty: true }];
      const decoded = decodeInput(text);
      if (!plain) return [{ text: packMessage(message, decoded, side), context: true }];
      const cleaned = removePackedInstruction(decoded);
      return splitContext(cleaned).map(part => part.context ?
        { text: packMessage(message, part.text, 'input'), context: true } :
        { text: part.text, context: false });
    };

    if (typeof message.content === 'string') {
      const parts = render(message.content);
      if (parts.length === 1) out.push({ ...message, content: parts[0].text });
      else {
        // Keep each packed context block independently delimited. Preserve any
        // separator whitespace inside the adjacent readable task text.
        const pieces = [];
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          if (!part.context && !part.text.trim()) {
            if (pieces.length && !pieces[pieces.length - 1].context) pieces[pieces.length - 1].text += part.text;
            else if (parts[i + 1] && !parts[i + 1].context) parts[i + 1] = { ...parts[i + 1], text: part.text + parts[i + 1].text };
            continue;
          }
          pieces.push({ ...part });
        }
        for (const part of pieces) out.push({ ...message, content: part.text });
      }
    } else if (Array.isArray(message.content)) {
      const content = [];
      for (const part of message.content) {
        if (part?.type === 'text' && typeof part.text === 'string' && part.text) {
          for (const piece of render(part.text)) content.push({ ...part, text: piece.text });
        } else content.push(part);
      }
      out.push({ ...message, content });
    } else out.push(message);
  });

  const guidance = schemas.map(({ description, schema }) =>
    (description ? description + '\n' : '') + 'Return one JSON answer matching this JSON schema:\n' + JSON.stringify(require('./localGrammar').promptSchema(schema))
  ).join('\n') + '\n' + PLAIN_INSTRUCTION;

  const last = out[out.length - 1];
  if (last?.role === 'user' && typeof last.content === 'string') {
    if (!last.content) out[out.length - 1] = { ...last, content: guidance };
    else if (!last.content.startsWith('~MP3')) out[out.length - 1] = { ...last, content: last.content + '\n\n' + guidance };
    else out.push({ role: 'user', content: guidance });
  } else {
    out.push({ role: 'user', content: guidance });
  }

  wire.messages = out;
  wire.temperature = typeof wire.temperature === 'number' && wire.temperature >= 0 ? Math.min(wire.temperature, 0.7) : 0.7;
  wire.top_p = typeof wire.top_p === 'number' && wire.top_p > 0 ? Math.min(wire.top_p, 0.8) : 0.8;
  wire.top_k = 20;
  wire.min_p = 0;
  if (profile.local === 'ollama') {
    delete wire.chat_template_kwargs;
    wire.reasoning_effort = 'none';
  } else {
    wire.chat_template_kwargs = { ...(wire.chat_template_kwargs || {}), enable_thinking: false };
  }
  return wire;
}

function prepare(body, profile, options = {}) {
  if (profile?.microscopeVersion !== 3) return body;
  if (!Array.isArray(body.messages)) throw new Error('The ~MP3 model requires chat messages.');
  if (isStructured(body) && !options.packedMP3) return prepareAsymmetric(body, profile);
  const wire = { ...body };
  const messages = body.messages.slice();

  // A plain-JSON grammar would prevent the model from emitting ~MP3.
  // Send the schema as text and validate the unpacked answer in modelTransport.
  const schemas = [];
  if (wire.response_format?.type === 'json_schema') {
    schemas.push({ description: '', schema: wire.response_format.json_schema?.schema });
  } else if (wire.response_format?.type === 'json_object') {
    schemas.push({ description: '', schema: { type: 'object' } });
  }
  if (Array.isArray(wire.tools)) {
    for (const tool of wire.tools) {
      if (tool?.function?.parameters) schemas.push({ description: tool.function.description || '', schema: tool.function.parameters });
    }
  }
  if (schemas.length) {
    const guidance = schemas.map(({ description, schema }) =>
      (description ? description + '\n' : '') + 'Return one JSON answer matching this JSON schema:\n' + JSON.stringify(schema)).join('\n');
    let at = messages.length - 1;
    while (at >= 0 && messages[at]?.role !== 'user') at--;
    const encodedGuidance = guidance + '\n' + INSTRUCTION + ' Start the answer with ' + OUTPUT_HEADER + '.';
    if (at >= 0 && typeof messages[at].content === 'string') {
      messages[at] = { ...messages[at], content: messages[at].content ? messages[at].content + '\n\n' + encodedGuidance : encodedGuidance };
    } else {
      messages.push({ role: 'user', content: encodedGuidance });
    }
  }
  delete wire.response_format;
  delete wire.format;
  delete wire.grammar;
  delete wire.json_schema;
  delete wire.tools;
  delete wire.tool_choice;
  delete wire.parallel_tool_calls;

  const out = messages.map(message => {
    if (!message || message.role === 'system' || message.role === 'developer') return message;
    const side = message.role === 'assistant' ? 'output' : 'input';
    if (typeof message.content === 'string') {
      if (!message.content) return message;
      return { ...message, content: packText(message.content, side) };
    }
    if (Array.isArray(message.content)) {
      return { ...message, content: message.content.map(part =>
        part?.type === 'text' && typeof part.text === 'string' && part.text ?
          { ...part, text: packText(part.text, side) } : part) };
    }
    return message;
  });

  if (out[0]?.role === 'system' && typeof out[0].content === 'string') {
    const content = out[0].content;
    if (!content.endsWith('\n' + INSTRUCTION) && content !== INSTRUCTION)
      out[0] = { ...out[0], content: content ? content + '\n' + INSTRUCTION : INSTRUCTION };
  } else {
    out.unshift({ role: 'system', content: INSTRUCTION });
  }
  wire.messages = out;
  // Game callers often send temperature 1 and top_p 1, which overrides the
  // model's sampling defaults and can make it drop the ~MP3 header.
  wire.temperature = typeof wire.temperature === 'number' && wire.temperature >= 0 ? Math.min(wire.temperature, 0.7) : 0.7;
  wire.top_p = typeof wire.top_p === 'number' && wire.top_p > 0 ? Math.min(wire.top_p, 0.8) : 0.8;
  wire.top_k = 20;
  wire.min_p = 0;
  if (profile.local === 'ollama') {
    delete wire.chat_template_kwargs;
    wire.reasoning_effort = 'none';
  } else {
    wire.chat_template_kwargs = { ...(wire.chat_template_kwargs || {}), enable_thinking: false };
  }
  return wire;
}

function invalid(text) {
  return Object.assign(new Error('The game model returned invalid packed output: the selected ~MP3 model did not return ~MP3 output.'), {
    code: 'MODEL_PACKED_OUTPUT', rawPackedOutput: text
  });
}

function checkOutput(text) {
  if (typeof text !== 'string' || !text) return;
  if (!text.startsWith(OUTPUT_HEADER)) throw invalid(text);
}

function verifyCompletion(result) {
  const choice = result?.choices?.[0];
  if (!choice || choice.refusal || choice.message?.refusal || choice.finish_reason === 'length' || choice.finish_reason === 'content_filter') return;
  const message = choice.message;
  checkOutput(message?.content);
  for (const call of message?.tool_calls || []) checkOutput(call?.function?.arguments);
}

async function* verifyStream(iterator) {
  let prefix = '', checked = false, refused = false;
  try {
    while (true) {
      const next = await iterator.next();
      if (next.done) return;
      const raw = next.value;
      const choice = raw?.choices?.[0];
      const delta = choice?.delta;
      if (delta?.refusal) refused = true;
      if (!checked && !refused) {
        const content = delta?.content;
        if (typeof content === 'string' && content) {
          prefix += content.slice(0, OUTPUT_HEADER.length - prefix.length);
          if (!OUTPUT_HEADER.startsWith(prefix)) throw invalid(prefix);
          if (prefix.length === OUTPUT_HEADER.length) checked = true;
        }
        for (const call of delta?.tool_calls || []) {
          if (call?.function?.arguments) throw invalid(call.function.arguments);
        }
        if (!checked && prefix && choice?.finish_reason && choice.finish_reason !== 'length' && choice.finish_reason !== 'content_filter')
          throw invalid(prefix);
      }
      yield raw;
    }
  } finally {
    if (typeof iterator.return === 'function') await iterator.return();
  }
}

const ATTEMPTS = 3;

function retryBody(wire, attempt) {
  return attempt === 2 ? { ...wire, temperature: 0 } : { ...wire, temperature: 0.3, seed: 42 };
}

function retryable(error, options) {
  return error?.code === 'MODEL_PACKED_OUTPUT' && !options?.signal?.aborted;
}

function reportRetry(profile, attempt, error) {
  require('./generationDiagnostics').report('model-transport', { status: 'retrying', model: profile.id || profile.apiModel,
    attempt: attempt + 1, reason: error, response: typeof error.rawPackedOutput === 'string' ? error.rawPackedOutput : '' });
}

function checkDecoded(text) {
  if (typeof text === 'string' && text.startsWith(OUTPUT_HEADER)) {
    try { require('./microscopePacker').unpack(text); }
    catch (cause) {
      throw Object.assign(new Error('The game model returned invalid packed output: ' + cause.message, { cause }),
        { code: 'MODEL_PACKED_OUTPUT', rawPackedOutput: text });
    }
  }
}

async function completeWithRetry(initial, c, wire, options, profile, clock) {
  let result = initial;
  for (let attempt = 1; ; attempt++) {
    try {
      if (attempt > 1) {
        result = await clock.wait(c.chat.completions.create(retryBody(wire, attempt), options));
      }
      verifyCompletion(result);
      const choice = result?.choices?.[0];
      if (choice && choice.finish_reason !== 'length' && choice.finish_reason !== 'content_filter') checkDecoded(choice.message?.content);
      return result;
    } catch (error) {
      if (attempt >= ATTEMPTS || !retryable(error, options)) throw error;
      reportRetry(profile, attempt, error);
    }
  }
}

async function* streamWithRetry(initial, c, wire, options, profile, clock, onResponse) {
  let response = initial;
  for (let attempt = 1; ; attempt++) {
    const chunks = [];
    let raw = '', finish = null;
    try {
      if (attempt > 1) {
        response = await clock.wait(c.chat.completions.create(retryBody(wire, attempt), options));
        onResponse(response);
      }
      async function* source() {
        const iterator = response[Symbol.asyncIterator]();
        try {
          while (true) {
            const next = await clock.wait(iterator.next());
            if (next.done) return;
            yield next.value;
          }
        } finally { if (typeof iterator.return === 'function') await iterator.return(); }
      }
      for await (const chunk of verifyStream(source())) {
        chunks.push(chunk);
        const choice = chunk?.choices?.[0];
        raw += choice?.delta?.content || '';
        if (choice?.finish_reason) finish = choice.finish_reason;
      }
      if (finish && finish !== 'length' && finish !== 'content_filter') checkDecoded(raw);
    } catch (error) {
      response?.controller?.abort();
      if (attempt >= ATTEMPTS || !retryable(error, options)) throw error;
      reportRetry(profile, attempt, error);
      continue;
    }
    for (const chunk of chunks) yield chunk;
    return;
  }
}

let compressionGlyphs = null;
// Common accented Latin letters and typographic punctuation remain valid English text.
// The remaining dictionary characters are compression codes when they appear in English output.
const COMPRESSION_SCRIPT = /[\u01A0\u01A1\u01AF\u01B0\u0370-\u052F\u0530-\u08FF\u0900-\u0DFF\u0E00-\u0EFF\u1100-\u11FF\u1EA0-\u1EF9\u2080-\u2089\u2E80-\u2FDF\u3000-\u30FF\u3100-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/u;

function glyphSet() {
  if (compressionGlyphs) return compressionGlyphs;
  const d = require('./microscopePackerV3Data.js');
  const set = new Set();
  const add = value => {
    if (Array.isArray(value)) { value.forEach(add); return; }
    if (typeof value !== 'string') return;
    for (const ch of value) if (ch.codePointAt(0) > 127 && COMPRESSION_SCRIPT.test(ch)) set.add(ch);
  };
  for (const key of ['reserved', 'escape', 'cache', 'refs', 'extensions', 'longRefs', 'operands']) add(d[key]);
  for (const dict of Object.values(d.dictionaries || {})) {
    add(dict.codes); add(dict.reserved); add(dict.escape);
  }
  compressionGlyphs = set;
  return set;
}

function appendPlainInstruction(body) {
  if (!Array.isArray(body.messages)) return body;
  const messages = body.messages.slice();
  const last = messages[messages.length - 1];
  if (messages.some(m => typeof m?.content === 'string' && m.content.includes(PLAIN_TEXT_INSTRUCTION) && m === last)) return body;
  if (last?.role === 'user' && typeof last.content === 'string' && !last.content.startsWith('~MP')) {
    messages[messages.length - 1] = { ...last, content: last.content ? last.content + '\n' + PLAIN_TEXT_INSTRUCTION : PLAIN_TEXT_INSTRUCTION };
  } else {
    messages.push({ role: 'user', content: PLAIN_TEXT_INSTRUCTION });
  }
  return { ...body, messages };
}

function leakedGlyphIssues(value, schema = null) {
  const glyphs = glyphSet();
  const declared = new Set();
  const collect = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(collect); return; }
    if (Array.isArray(node.enum)) for (const v of node.enum) if (typeof v === 'string') declared.add(v);
    if (typeof node.const === 'string') declared.add(node.const);
    for (const [key, child] of Object.entries(node)) if (key !== 'enum' && key !== 'const' && child && typeof child === 'object') collect(child);
  };
  collect(schema);

  const issues = [];
  const scan = (text, path) => {
    if (declared.has(text)) return;
    const found = new Set();
    for (const ch of text) {
      if (glyphs.has(ch)) found.add(ch);
      else if (COMPRESSION_SCRIPT.test(ch)) found.add(ch);
    }
    const marker = text.match(/~MP(?:3|2|W|R)/);
    if (marker) found.add(marker[0]);
    if (found.size) issues.push({
      path,
      message: 'Rewrite this field in standard plain English, spelling out every word. Remove the leaked compression glyphs: ' + [...found].join(' ') + '.'
    });
  };
  const walk = (node, path) => {
    if (typeof node === 'string') scan(node, path);
    else if (Array.isArray(node)) node.forEach((item, i) => walk(item, path + '[' + i + ']'));
    else if (node && typeof node === 'object') for (const [key, child] of Object.entries(node)) {
      const childPath = /^[A-Za-z_][A-Za-z_0-9]*$/.test(key) ? path + '.' + key : path;
      if (childPath === path) scan(key, path);
      else scan(key, childPath);
      walk(child, childPath);
    }
  };
  walk(value, '$');
  return issues;
}

module.exports = { INSTRUCTION, PLAIN_INSTRUCTION, PLAIN_TEXT_INSTRUCTION, appendPlainInstruction, leakedGlyphIssues, isStructured, nativeFormat, prepare, verifyCompletion, verifyStream, completeWithRetry, streamWithRetry };
