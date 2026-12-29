'use strict';
const { isMainThread } = require('node:worker_threads');
const Models = require('./gameModels');
const Failure = require('./generationFailure');
const DeltaContext = require('./deltaContext');
const LocalCallRouter = require('./localCallRouter');
const OutputUnpack = require('./modelOutputUnpack');

const LOCAL_OUTPUT_CEILING = 24576;
const LOCAL_JSON_BUDGET = 6144;
const LOCAL_PROSE_BUDGET = 2048;

const GUIDES = new Map();
function guide(file) { // compact Grave Master guide for small/local models (prompts/<file>), cached
  if (!GUIDES.has(file)) { try { GUIDES.set(file, require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'prompts', file), 'utf8').trim()); } catch { GUIDES.set(file, ''); } }
  return GUIDES.get(file);
}
// gpt-oss (harmony format): keep only the final channel if raw channel markers leak into content.
function resolveCallRoute(profile, options = {}) {
  const policy = require('./generationPolicy');
  const component = options.component || policy.currentOwner() || null;
  const resolver = options.models?.resolveHybridModel || Models.resolveHybridModel;
  // Keep the selected hybrid pair. An unsuccessful smaller-model structured
  // request gets its remaining bounded repairs from the stronger local model.
  return resolver(profile, { component, tier: options.tier || (profile.hybridRoutes && policy.currentAttempt() > 1 ? 'heavy' : null) });
}
// Qwen3.5 runs with thinking off; if a <think>...</think> block ever leaks into the answer, drop it (no other change).
function stripThink(text) {
  const s = String(text ?? ''); if (!/<\/?think>/i.test(s)) return s;
  return s.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '').trim();
}
function thinkStreamFilter() { // streaming: hold back text inside <think>...</think>, even when tags are split across chunks
  let buf = '', inside = false;
  const OPEN = '<think>', CLOSE = '</think>';
  const partialTail = (s, tag) => { for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (s.slice(-n).toLowerCase() === tag.slice(0, n)) return n; return 0; };
  return {
    push(delta) {
      buf += delta; let out = '';
      for (;;) {
        if (!inside) {
          const at = buf.toLowerCase().indexOf(OPEN);
          if (at >= 0) { out += buf.slice(0, at); buf = buf.slice(at + OPEN.length); inside = true; continue; }
          const keep = partialTail(buf, OPEN); out += buf.slice(0, buf.length - keep); buf = buf.slice(buf.length - keep); return out;
        }
        const at = buf.toLowerCase().indexOf(CLOSE);
        if (at >= 0) { buf = buf.slice(at + CLOSE.length); inside = false; continue; }
        buf = buf.slice(buf.length - partialTail(buf, CLOSE)); return out;
      }
    },
    flush() { const out = inside ? '' : buf.replace(/<\/?think>/gi, ''); buf = ''; return out; }
  };
}
function finalOnly(text) {
  const s = String(text ?? ''); if (!s.includes('<|')) return s;
  const at = s.lastIndexOf('<|channel|>final<|message|>');
  return (at >= 0 ? s.slice(at + 27) : s.replace(/<\|channel\|>analysis<\|message\|>[\s\S]*?(<\|end\|>|$)/g, '')).replace(/<\|(start|end|return|call|message|channel)\|>/g, '').replace(/^assistant/, '').trim();
}
function clientFor(profile, client, models) {
  if (profile.provider === 'groq') { const c=(models.getGroqClient||Models.getGroqClient)(); if(!c)throw new Error('Groq needs GROQ_API_KEY configured on this PC.');return c; }
  if (profile.provider === 'xai') { const x = (models.getXaiClient || Models.getXaiClient)(); if (!x) throw new Error('Grok needs XAI_API_KEY set on the server. Choose another model.'); return x; }
  if (!profile.local) return process.env.HOLODEK_REMOTE_ENGINE === '1' ? models.getClient() : client || models.getClient();
  return (models.getLocalClient || Models.getLocalClient)(profile);
}
function prioritizeGameplay(profile, background) {
  if (isMainThread && !background && profile.local && Models.prioritizesGameplay(profile.id))
    return require('./roomBuildQueue').prioritize(require('../sharedState'));
}
function localError(profile, error) {
  if (!profile.local) return error;
  if (/peg-native format/i.test(String(error?.message || ''))) return Failure.failure('MODEL_SCHEMA', 'The local provider could not decode this structured answer.', { cause: error });
  if (String(error?.code || '').startsWith('PC_MODEL_')) return error;
  const down = /ECONNREFUSED|fetch failed|Connection error|connect/i.test(String(error?.message || error) + String(error?.cause?.code || ''));
  if (down && profile.id === 'holodek-1') return new Error('PC Ollama holodek-1 is unavailable. Check Ollama on this PC; no other model was substituted.');
  if (down && profile.microscopeVersion === 3) return new Error(profile.name + ' is unavailable. ' + (profile.local === 'ollama' ? 'Check PC Ollama.' : 'Check its Dory llama.cpp runtime.') + ' No other model was substituted.', { cause: error });
  if (down && profile.kvbits) return new Error(profile.name + ' is unavailable. Check its kvbits runtime. No other model was substituted.', { cause: error });
  if (down && profile.local === 'llama.cpp') return new Error('Dory 2.0 is unavailable. Start its PC llama.cpp server.', { cause: error });
  return down ? Object.assign(new Error(`The local model ${profile.name} is unavailable. Check the configured Ollama connection or choose another model.`), { cause: error }) : error;
}
function emptyAnswer(profile) {
  return Failure.failure('MODEL_EMPTY_FINAL', profile.id === 'holodek-1' ?
    'PC Ollama holodek-1 returned no final answer. Reasoning was not used as final content. Check the PC model/template; no model was substituted.' :
    'The game model returned an empty answer.');
}
// Local chat templates (Ollama/gpt-oss harmony) reject 2+ trailing assistant messages with
// "400 Cannot have 2 or more assistant messages at the end of the list." Retort code that writes
// instructions as $.assistant`...` inside a loop produces exactly that tail. For local models only,
// re-role the last message of such a tail as a user turn (it is the newest instruction). Cloud unchanged.
// Qwen3.5's Jinja chat template in llama-server raises HTTP 500 if any role:'system' message
// appears after index 0. Keep one leading system message containing only the leading static
// instructions. Live-state and later system messages become user context in their original
// positions, so the leading prefix stays byte-identical and repair messages remain at the end.
const CONVERTED_SYSTEM = Symbol.for('holodek.convertedSystemContext');
function isLiveSystemMessage(msg) {
  if (!msg || msg.role !== 'system' || typeof msg.content !== 'string') return false;
  const text = msg.content.trim();
  return /^Room Name: [\s\S]* Room Description: /.test(text) ||
    /^FYI: Variability seed for this turn/.test(text) ||
    (text.startsWith('The player is playing as ') && text.includes('. Confirmed PC name (data): ') &&
      text.endsWith('. Character selection is complete. The current console, not an opening template, supplies the current location, party and progress.')) ||
    text === 'No confirmed character is recorded in this session context.';
}
function splitProtocolCharacter(msg) {
  if (!msg || msg.role !== 'system' || typeof msg.content !== 'string' ||
      !msg.content.startsWith('Grave Master: backend conversation protocol.')) return null;
  const at = msg.content.lastIndexOf('\n\n');
  if (at < 0) return null;
  const tail = { role: 'system', content: msg.content.slice(at + 2) };
  if (!isLiveSystemMessage(tail)) return null;
  return [{ ...msg, content: msg.content.slice(0, at) }, tail];
}
function normalizeQwenMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const systemParts = [];
  const rest = [];
  let needsChange = false;
  let seenNonSystem = false;
  let systemCount = 0;
  for (const original of messages) {
    const split = splitProtocolCharacter(original);
    for (const msg of split || [original]) {
    if (msg && msg.role === 'system') {
      systemCount++;
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (seenNonSystem || isLiveSystemMessage(msg)) {
        needsChange = true;
        if (text) {
          const context = { role: 'user', content: 'Backend context and instructions:\n' + text };
          Object.defineProperty(context, CONVERTED_SYSTEM, { value: true });
          rest.push(context);
        } else if (Array.isArray(msg.content)) {
          rest.push({ ...msg, role: 'user' });
        }
      } else {
        if (systemCount > 1) needsChange = true;
        if (text) systemParts.push(text);
      }
    } else {
      seenNonSystem = true;
      rest.push(msg);
    }
    }
  }
  if (!needsChange) return messages;
  if (!systemParts.length) return rest;
  return [{ role: 'system', content: systemParts.join('\n\n') }, ...rest];
}
// Local GPU priority gate: foreground turns never wait behind queued background work, and
// background requests yield whenever a foreground request is active or waiting.
const localGate = (() => {
  let fgActive = 0, bgActive = 0;
  const bgWaiters = [];
  function pump() {
    while (fgActive === 0 && bgActive < 1 && bgWaiters.length) {
      const next = bgWaiters.shift();
      bgActive++;
      next.resolve();
    }
  }
  return {
    async acquire(isLocal, background, signal) {
      if (!isLocal) return () => {};
      signal?.throwIfAborted();
      if (!background) {
        fgActive++;
        let released = false;
        return () => { if (!released) { released = true; fgActive--; pump(); } };
      }
      if (fgActive === 0 && bgActive < 1) {
        bgActive++;
        let released = false;
        return () => { if (!released) { released = true; bgActive--; pump(); } };
      }
      await new Promise((resolve, reject) => {
        const entry = { resolve: null };
        const onAbort = () => {
          const index = bgWaiters.indexOf(entry);
          if (index >= 0) bgWaiters.splice(index, 1);
          reject(signal.reason);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        entry.resolve = () => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); };
        bgWaiters.push(entry);
      });
      let released = false;
      return () => { if (!released) { released = true; bgActive--; pump(); } };
    }
  };
})();
// Ollama's Qwen3.5 renderer treats a trailing assistant message as a continuation prefix and removes it from
// the prompt. environment-intent writes its whole prompt as one $.assistant turn, so Ollama then saw zero
// messages ("Jinja Exception: No messages provided."). A trailing assistant turn followed by a JSON-schema
// grammar (custom-tiles step 2 continues after the step-1 answer) fails with "400 Failed to initialize
// samplers" because the grammar root expects the <|im_start|>assistant generation prompt. For local Qwen3.5
// only, close such a tail with an empty user turn on the wire: every original role and all content stay
// unchanged, and the assistant instruction/answer becomes ordinary history. Cloud providers are untouched.
function closeQwenAssistantTail(messages, profile, structured) {
  if (!Array.isArray(messages) || !messages.length || messages[messages.length - 1]?.role !== 'assistant') return messages;
  if (!profile?.local || !Models.usesCompactLocalGeneration(profile.id)) return messages;
  const hasUserQuery = messages.some(m => m?.role === 'user' || m?.role === 'tool');
  if (hasUserQuery && !structured) return messages; // plain assistant prefill without grammar keeps working
  return [...messages, { role: 'user', content: '' }];
}
function normalizeLocalTail(messages) {
  if (!Array.isArray(messages) || messages.length < 2) return messages;
  const n = messages.length;
  if (messages[n - 1]?.role !== 'assistant' || messages[n - 2]?.role !== 'assistant') return messages;
  return [...messages.slice(0, -1), { ...messages[n - 1], role: 'user' }];
}
function requestBody(input, options = {}) {
  const { models = Models } = options;
  const profile = models.profile(input.model);
  const route = resolveCallRoute(profile, { models, component: options.component || input.component, tier: options.tier || input.tier });
  const body = { ...input, model: route.model || profile.apiModel || profile.id };
  delete body.component; delete body.tier; delete body.coreNarrative;
  delete body.packedMP3;
  // Legacy hints can give large local jobs more room. Small hints were never
  // enforced and can be too short for a complete answer.
  delete body.maxTokens; delete body.max_tokens; delete body.max_completion_tokens; delete body.max_output_tokens;
  let limit = options.outputTokenLimit;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw RangeError('An output token limit must be a positive integer.');
  if (profile.local && Models.usesBoundedLocalGeneration(profile.id)) {
    const defaultBudget = body.response_format || body.tools?.length ? LOCAL_JSON_BUDGET : LOCAL_PROSE_BUDGET;
    const hint = options.maxTokens ?? input.maxTokens ?? input.max_tokens;
    limit = Math.min(LOCAL_OUTPUT_CEILING, limit ?? Math.max(defaultBudget, Number.isSafeInteger(hint) ? hint : 0));
  }
  if (limit !== undefined) {
    const modernOpenAI = !profile.local && Models.providerOf(profile) === 'openai' && /^(?:gpt-(?:[5-9]|\d{2,})|o[1-9])/i.test(body.model);
    body[modernOpenAI ? 'max_completion_tokens' : 'max_tokens'] = limit;
  }
  delete body.reasoning;
  delete body.reasoning_effort; delete body.parallel_tool_calls;
  if (profile.reasoningNone) body.reasoning_effort = 'none';
  if (profile.reasoningEffort) body.reasoning_effort = profile.reasoningEffort;
  if (profile.guide && guide(profile.guide) && Array.isArray(body.messages)) body.messages = [{ role: 'system', content: guide(profile.guide) }, ...body.messages];
  if (Array.isArray(body.messages)) body.messages = require('./coreNarrativeContext').attach(body.messages, options.coreNarrative || input.coreNarrative ? 'story-response' : (options.component || input.component), options.coreContext || null, profile);
  // PC host checks the final wire body after schema and setting instructions are added.
  if (profile.singleLeadingSystem && Array.isArray(body.messages)) body.messages = normalizeQwenMessages(body.messages);
  if (profile.local && Array.isArray(body.messages)) body.messages = normalizeLocalTail(body.messages);
  if (body.tools?.length) body.parallel_tool_calls = false;
  return body;
}
function deadline(timeoutMs, signal) {
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  signal?.throwIfAborted();
  let timer;
  let abort;
  const expired = new Promise((_, reject) => {
    if (signal) {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    }
    if (timeoutMs !== null) timer = setTimeout(() => {
      const error = new Error('The game model timed out. Try again or choose another model.');
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  // A queued prompt can expire before its first provider request races this deadline.
  expired.catch(() => {});
  return { controller, signal: requestSignal, wait: work => Promise.race([work, expired]), close: () => {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
    controller.abort();
  } };
}
function callTimeout(profile, override) {
  if (override !== undefined) return override;
  if (profile.local) return 600000;
  // Polled website jobs own liveness and cancellation; do not cut healthy generation at 120 seconds.
  try { if (require('./websiteAi').service().useForGameModels()) return null; } catch { /* Direct-provider calls keep their existing deadline. */ }
  return 120000;
}
function verifyChoice(choice, structured) {
  if (!choice) throw new Error('The game model returned no answer.');
  if (choice.refusal || choice.message?.refusal || choice.finish_reason === 'content_filter') throw new Error('The game model declined this response. Try another command or model.');
  if (choice.finish_reason === 'length') throw Failure.failure('MODEL_OUTPUT_LIMIT', 'The game model reached the provider output limit. No partial answer was accepted.');
  if (structured && choice.finish_reason !== 'tool_calls') throw new Error('The game model did not return the requested structured answer.');
}
function matches(value, schema) {
  if (schema.anyOf && !schema.anyOf.some(branch => matches(value, branch))) return false;
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).includes(type)) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.const !== undefined && schema.const !== value) return false;
  if (type === 'string' && (schema.minLength !== undefined && value.length < schema.minLength ||
      schema.maxLength !== undefined && value.length > schema.maxLength || schema.pattern && !new RegExp(schema.pattern).test(value))) return false;
  if (type === 'number' && (!Number.isFinite(value) || schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum ||
      schema.multipleOf !== undefined && Math.abs(value / schema.multipleOf - Math.round(value / schema.multipleOf)) > 1e-9)) return false;
  if (type === 'array' && (schema.minItems !== undefined && value.length < schema.minItems || schema.maxItems !== undefined && value.length > schema.maxItems ||
      schema.items && !value.every(item => matches(item, schema.items)))) return false;
  if (type === 'object') {
    if ((schema.required || []).some(key => !Object.hasOwn(value, key))) return false;
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(schema.properties || {}, key))) return false;
    for (const [key, child] of Object.entries(schema.properties || {})) if (Object.hasOwn(value, key) && !matches(value[key], child)) return false;
  }
  return true;
}
function strictSchema(schema) {
  const out = { ...schema };
  if (schema.anyOf) out.anyOf = schema.anyOf.map(strictSchema);
  if (schema.type === 'object') {
    if (!schema.properties) throw Error('Strict Retort objects require typed properties.');
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, child]) => [key, strictSchema(child)]));
    const required = new Set(schema.required || []);
    for (const [key, child] of Object.entries(out.properties)) if (!required.has(key)) {
      if (child.anyOf) child.anyOf = [...child.anyOf, { type: 'null' }];
      else child.type = [...new Set([...(Array.isArray(child.type) ? child.type : [child.type]), 'null'])];
      if (child.enum && !child.enum.includes(null)) child.enum = [...child.enum, null];
    }
    out.required = Object.keys(out.properties); out.additionalProperties = schema.additionalProperties === true ? true : false;
  }
  if (schema.type === 'array') {
    if (!schema.items) throw Error('Strict Retort arrays require a typed item schema.');
    out.items = strictSchema(schema.items);
  }
  if (Array.isArray(schema.type)) {
    if (schema.type.includes('object') && schema.properties) {
      const normalized = strictSchema({ ...schema, type: 'object' });
      out.properties = normalized.properties; out.required = normalized.required; out.additionalProperties = normalized.additionalProperties;
    }
    if (schema.type.includes('array') && schema.items) out.items = strictSchema(schema.items);
  }
  if (Array.isArray(schema.oneOf)) out.oneOf = schema.oneOf.map(strictSchema);
  if (Array.isArray(schema.allOf)) out.allOf = schema.allOf.map(strictSchema);
  return out;
}

const originalLocalSchemas = new WeakMap();
function localWireBody(body, profile) {
  if (!profile.local || body?.response_format?.type !== 'json_schema' || !body.response_format.json_schema?.schema) return body;
  const schema = body.response_format.json_schema.schema;
  const expanded = require('./localGrammar').expand(schema);
  if (expanded === schema) return body;
  return { ...body, response_format: { ...body.response_format, json_schema: { ...body.response_format.json_schema, schema: expanded } } };
}

function localCompletionBody(body, profile, packed) {
  if (!profile.local || packed || !body) return body;
  const MP3 = require('./microscopeMP3'), Grammar = require('./localGrammar');
  const native = MP3.nativeFormat(body);
  if (native?.type !== 'json_schema' || !native.json_schema?.schema) return body;
  const original = native.json_schema.schema, expanded = Grammar.expand(original);
  if (expanded === original) return body;
  originalLocalSchemas.set(expanded, original);
  if (body.response_format?.type === 'json_schema') return localWireBody(body, profile);
  if (body.json_schema) return { ...body, response_format: { ...native, json_schema: { ...native.json_schema, schema: expanded } },
    ...(body.tools ? { tools: body.tools.map(tool => tool?.function?.parameters === original ?
      { ...tool, function: { ...tool.function, parameters: expanded } } : tool) } : {}) };
  if (body.format && typeof body.format === 'object') return { ...body, format: expanded };
  if (Array.isArray(body.tools)) return { ...body, tools: body.tools.map(tool => tool?.function?.parameters === original ?
    { ...tool, function: { ...tool.function, parameters: expanded } } : tool) };
  return body;
}

function verifyPlainStructured(parsed, schema, profile) {
  if (!profile.local) return;
  const leaks = require('./microscopeMP3').leakedGlyphIssues(parsed, schema);
  if (leaks.length) throw Failure.failure('MODEL_SCHEMA',
    'The game model returned JSON that does not match the requested answer schema: ' +
    leaks.map(row => row.path + ': ' + row.message).join('\n'),
    { rejectedAnswer: parsed, issues: leaks });
}
function decodeStrictOptionals(value,schema){
  if(schema.anyOf){const branch=schema.anyOf.find(child=>matches(value,strictSchema(child)));if(branch)decodeStrictOptionals(value,branch);return value;}
  if(Array.isArray(value)&&schema.items){for(const item of value)decodeStrictOptionals(item,schema.items);return value;}
  if(value&&typeof value==='object'&&!Array.isArray(value))for(const[key,child]of Object.entries(schema.properties||{})){
    if(value[key]===null&&!schema.required?.includes(key)&&!matches(null,child))delete value[key];
    else if(Object.hasOwn(value,key))decodeStrictOptionals(value[key],child);
  }
  return value;
}
function variantFor(value, schema) {
  const branches = schema.anyOf.filter(branch => branch.properties);
  if (branches.length === 1) return branches[0];
  const keys = [...new Set(branches.flatMap(branch => Object.keys(branch.properties)))].filter(key =>
    branches.every(branch => branch.properties[key]?.enum) &&
    new Set(branches.map(branch => JSON.stringify(branch.properties[key].enum))).size > 1);
  if (!keys.length) return branches.find(branch => Object.entries(branch.properties).some(([key, child]) =>
    child.enum?.includes(value?.[key]) && branches.some(other => !other.properties[key])));
  return branches.find(branch => keys.every(key => Object.hasOwn(value || {}, key) ?
    branch.properties?.[key]?.enum?.includes(value[key]) : !branch.required?.includes(key)));
}
function mismatch(value, schema, path = '$') {
  if (schema.anyOf) {
    if (schema.anyOf.some(branch => matches(value, branch))) return '';
    const branch = variantFor(value, schema);
    return branch ? mismatch(value, branch, path) : `${path}: no allowed contract variant matches`;
  }
  const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).includes(type))
    return `${path}: expected ${[].concat(schema.type).join(' or ')}; received ${type}`;
  if (schema.enum && !schema.enum.includes(value)) return `${path}: value is not one of the allowed enum choices`;
  if (schema.const !== undefined && schema.const !== value) return `${path}: expected constant ${JSON.stringify(schema.const)}`;
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${path}: expected at least ${schema.minLength} characters`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path}: expected at most ${schema.maxLength} characters; received ${value.length}`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      const words = schema.pattern.startsWith('^\\s*\\S+(?:\\s+\\S+)') && schema.pattern.match(/\{0,(\d+)\}/);
      if (words) return `${path}: expected 1-${Number(words[1]) + 1} words; received ${value.trim() ? value.trim().split(/\s+/).length : 0}`;
      return `${path}: text must match ${JSON.stringify(schema.pattern)}${['\\S', '[\\s\\S]*\\S[\\s\\S]*'].includes(schema.pattern) ? ' (nonblank text required)' : ''}`;
    }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return `${path}: a finite number is required`;
    if (schema.minimum !== undefined && value < schema.minimum) return `${path}: minimum ${schema.minimum}; received ${value}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path}: maximum ${schema.maximum}; received ${value}`;
    if (schema.multipleOf !== undefined && Math.abs(value / schema.multipleOf - Math.round(value / schema.multipleOf)) > 1e-9)
      return `${path}: expected a multiple of ${schema.multipleOf}; received ${value}`;
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && schema.properties) {
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) return `${path}.${key}: required field missing`;
    if (schema.additionalProperties === false) for (const key of Object.keys(value))
      if (!Object.hasOwn(schema.properties, key)) return `${path}.${key}: unexpected field; use only the requested keys`;
    for (const [key, child] of Object.entries(schema.properties)) if (Object.hasOwn(value, key) && !matches(value[key], child)) return mismatch(value[key], child, path + '.' + key);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path}: expected at least ${schema.minItems} items; received ${value.length}`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path}: expected at most ${schema.maxItems} items; received ${value.length}`;
    if (schema.items) for (let i = 0; i < value.length; i++) if (!matches(value[i], schema.items)) return mismatch(value[i], schema.items, `${path}[${i}]`);
  }
  return `${path}: expected ${JSON.stringify(schema).slice(0, 300)}; received ${JSON.stringify(value)?.slice(0, 160)}`;
}
function issues(value, schema, path = '$') {
  if (matches(value, schema)) return [];
  if (schema.anyOf) {
    const branch = variantFor(value, schema);
    if (branch) return issues(value, branch, path);
  }
  const rows = [];
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(schema.properties || {}))
      if (Object.hasOwn(value, key) || schema.required?.includes(key)) rows.push(...issues(value[key], child, path + '.' + key));
    if (schema.additionalProperties === false) for (const key of Object.keys(value))
      if (!Object.hasOwn(schema.properties || {}, key)) rows.push({ path: path + '.' + key, message: 'Unexpected field; use only the requested keys.' });
  } else if (schema.type === 'array' && Array.isArray(value) &&
      (schema.minItems === undefined || value.length >= schema.minItems) && (schema.maxItems === undefined || value.length <= schema.maxItems)) {
    value.forEach((item, index) => { if (schema.items) rows.push(...issues(item, schema.items, `${path}[${index}]`)); });
  }
  return rows.length ? rows : [{ path, message: mismatch(value, schema, path).replace(/^.*?: /, '') }];
}
// Only explicitly marked visual geometry uses this projection. Fit finite
// coordinates/sizes to the renderer's existing bounds; enums, types, content,
// array counts and semantic validation still require an exact authored answer.
function fitVisualBounds(value, schema) {
  if (schema.anyOf) {
    for (const branch of schema.anyOf) {
      const fitted = fitVisualBounds(value, branch);
      if (matches(fitted, branch)) return fitted;
    }
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value) && !schema.enum && schema.const === undefined) {
    let fitted = value;
    if (schema.minimum !== undefined) fitted = Math.max(fitted, schema.minimum);
    if (schema.maximum !== undefined) fitted = Math.min(fitted, schema.maximum);
    if (schema.multipleOf === 1) fitted = Math.round(fitted);
    return fitted;
  }
  if (Array.isArray(value) && schema.items) return value.map(item => fitVisualBounds(item, schema.items));
  if (value && typeof value === 'object' && !Array.isArray(value) && schema.properties)
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, schema.properties[key] ? fitVisualBounds(child, schema.properties[key]) : child]));
  return value;
}
async function completeOnce(c, input, options = {}) {
  const body = requestBody(input, options), profile = (options.models || Models).profile(input.model);
  const compRoute = resolveCallRoute(profile, { ...options, component: options.component || input.component, tier: options.tier || input.tier });
  if (profile.hybridRoutes) {
    console.info('[HybridModel]', JSON.stringify({ selected: profile.id, resolvedModel: body.model, tier: compRoute.tier, component: compRoute.component || 'default', phase: 'completion' }));
  }
  (options.models?.recordDecisionRoute || Models.recordDecisionRoute)({ selected: profile.id, resolvedModel: body.model, tier: compRoute.tier, component: compRoute.component || 'default', phase: 'completion', structured: !!(body.response_format || body.tools?.length), skippedByEngine: false });
  const isStructuredComp = !!body.response_format || !!body.tools?.length;
  if (profile.local && Models.usesCompactLocalGeneration(profile.id) && Array.isArray(body.messages)) {
    if (process.env.HOLODEK_DELTA_APPEND !== '0' && options.deltaAppend !== false) {
      body.messages = DeltaContext.applyDeltaAppend(body.messages, { recentTurns: options.recentTurns, assemblyInjection: options.assemblyInjection, isLocal: true }).messages;
    }
    DeltaContext.defaultTracker.observe(body.messages);
  }
  if (Array.isArray(body.messages)) body.messages = require('./microscopeAssembly').formatMemoryForModel(body.messages, body.model);
  if (Array.isArray(body.messages)) body.messages = closeQwenAssistantTail(body.messages, profile, isStructuredComp);
  if (profile.local || ['xai','groq'].includes(profile.provider) || process.env.HOLODEK_REMOTE_ENGINE === '1') c = clientFor(profile, c, options.models || Models);
  const localCompRoute = LocalCallRouter.defaultRouter.selectLocalRoute(profile, { structured: isStructuredComp, component: compRoute.component || options.component || input.component, isRepair: !!options.isRepair });
  const activeCompClient = localCompRoute.useSpeculative ? localCompRoute.client : c;
  const clock = deadline(callTimeout(profile, options.timeoutMs), options.signal);
  let releaseLocal, releaseForeground;
  try {
    releaseForeground = prioritizeGameplay(profile, options.background);
    releaseLocal = await localGate.acquire(!!profile.local, options.background === true, clock.signal);
    require('./generationDiagnostics').workerProgress({ component: options.component || input.component || 'default', status: 'requesting', model: body.model, phase: 'completion' });
    const useMP3Comp = profile.microscopeVersion === 3 && !options.unpackedFallback && !input?.unpackedFallback;
    const compInput = localCompletionBody(require('./settingLayer').applyBody(body), profile,
      useMP3Comp && !!(options.packedMP3 || input?.packedMP3));
    let compReqBody = useMP3Comp ? require('./microscopeMP3').prepare(compInput, profile,
      { packedMP3: !!(options.packedMP3 || input?.packedMP3) }) : compInput;
    if (profile.local && !useMP3Comp && require('./microscopeMP3').isStructured(compReqBody)) {
      const native = require('./microscopeMP3').nativeFormat(compReqBody);
      if (native) {
        const converted = !compReqBody.response_format && Array.isArray(compReqBody.tools) && compReqBody.tools.length;
        compReqBody.response_format = native;
        delete compReqBody.tools; delete compReqBody.tool_choice; delete compReqBody.parallel_tool_calls;
        delete compReqBody.format; delete compReqBody.json_schema;
        if (converted && Array.isArray(compReqBody.messages)) {
          const schema = native.type === 'json_schema' ? native.json_schema.schema : { type: 'object' };
          compReqBody.messages = [...compReqBody.messages, { role: 'user',
            content: 'Return one unpacked JSON answer matching this JSON schema:' + String.fromCharCode(10) + JSON.stringify(require('./localGrammar').promptSchema(schema)) }];
        }
      }
    }
    if (profile.local && !useMP3Comp && require('./microscopeMP3').isStructured(compReqBody))
      compReqBody = require('./microscopeMP3').appendPlainInstruction(compReqBody);
    const asymmetricComp = useMP3Comp && require('./microscopeMP3').isStructured(compReqBody);
    if (profile.local && (!useMP3Comp || asymmetricComp) && compReqBody?.response_format?.type === 'json_schema') {
      const before = compReqBody.response_format.json_schema?.schema;
      compReqBody = require('./localGrammar').plainBody(compReqBody);
      const after = compReqBody.response_format.json_schema?.schema;
      if (after !== before) originalLocalSchemas.set(after, originalLocalSchemas.get(before) || before);
    }
    const compReqOpts = { signal: clock.signal, background: options.background === true, timeout: profile.local ? 600000 : 60000, maxRetries: 0 };
    let result;
    if (localCompRoute.useSpeculative) {
      try {
        result = await clock.wait(activeCompClient.chat.completions.create(compReqBody, compReqOpts));
        LocalCallRouter.defaultRouter.markSpecHealthy();
        if (result?.timings) LocalCallRouter.defaultRouter.recordSpecTiming(localCompRoute.component, result.timings);
      } catch (specErr) {
        if (/ECONNREFUSED|fetch failed|Connection error|connect/i.test(String(specErr?.message || specErr) + String(specErr?.cause?.code || ''))) {
          LocalCallRouter.defaultRouter.markSpecUnavailable(specErr.message || specErr);
          result = await clock.wait(c.chat.completions.create(compReqBody, compReqOpts).catch(e => { throw localError(profile, e); }));
        } else { throw localError(profile, specErr); }
      }
    } else {
      result = await clock.wait(c.chat.completions.create(compReqBody, compReqOpts).catch(e => { throw localError(profile, e); }));
    }
    if (useMP3Comp && !asymmetricComp) result = await require('./microscopeMP3').completeWithRetry(result, c, compReqBody, compReqOpts, profile, clock);
    const unpackedDirectly = asymmetricComp ? false : OutputUnpack.unpackCompletion(result, verifyChoice);
    if (profile.local && result.choices?.[0]?.message?.content) result.choices[0].message.content = finalOnly(result.choices[0].message.content);
    if (profile.stripThink && result.choices?.[0]?.message?.content) result.choices[0].message.content = stripThink(result.choices[0].message.content);
    if (!asymmetricComp && !unpackedDirectly && OutputUnpack.isPackedModelOutput(result.choices?.[0]?.message?.content)) OutputUnpack.unpackCompletion(result, verifyChoice);
    verifyChoice(result.choices?.[0], false);
    if (asymmetricComp && !compReqBody.response_format && result.choices[0].message?.tool_calls?.length) return result;
    if (!result.choices[0].message?.content?.trim()) throw emptyAnswer(profile);
    if (asymmetricComp && compReqBody.response_format) {
      let parsed;
      try { parsed = JSON.parse(result.choices[0].message.content); }
      catch { throw Failure.failure('MODEL_SCHEMA', 'The game model returned invalid structured JSON.'); }
      const wireSchema = compReqBody.response_format.type === 'json_schema' ? compReqBody.response_format.json_schema?.schema : { type: 'object' };
      const schema = originalLocalSchemas.get(wireSchema) || wireSchema;
      if (schema && !matches(parsed, schema)) throw Failure.failure('MODEL_SCHEMA',
        'The game model returned JSON that does not match the requested answer schema: ' + mismatch(parsed, schema),
        { rejectedAnswer: parsed, issues: issues(parsed, schema) });
    }
    if (profile.local && compReqBody.response_format) {
      let plain;
      try { plain = JSON.parse(result.choices[0].message.content); }
      catch {
        if (asymmetricComp) throw Failure.failure('MODEL_SCHEMA', 'The game model returned invalid structured JSON.');
      }
      if (plain !== undefined) verifyPlainStructured(plain,
        compReqBody.response_format.type === 'json_schema' ? compReqBody.response_format.json_schema?.schema : null, profile);
    }
    return result;
  } catch (error) {
    require('./generationDiagnostics').report('model-transport', { status: 'rejected', model: body.model, phase: 'completion', reason: error,
      ...(typeof error.rawPackedOutput === 'string' ? { response: error.rawPackedOutput } : {}) });
    throw error;
  } finally { releaseLocal?.(); releaseForeground?.(); clock.close(); }
}
async function* streamOnce(settings, messages, { models = Models, client, timeoutMs, background = false, signal, component, tier, deltaAppend, recentTurns, assemblyInjection, isRepair = false, coreContext = null, coreNarrative = false } = {}) {
  signal?.throwIfAborted();
  const routeOpts = { models, component: component || settings.component, tier: tier || settings.tier, ...(coreContext ? { coreContext } : {}), ...(coreNarrative || settings.coreNarrative ? { coreNarrative: true } : {}),
    maxTokens: settings.maxTokens, outputTokenLimit: settings.outputTokenLimit };
  const body = requestBody({ model: settings.model, messages, temperature: settings.temperature,
    top_p: settings.topP, stream: true, stream_options: { include_usage: true }, ...(settings.parameters ? {
      tools: [{ type: 'function', function: { name: settings.name || 'answer', description: settings.description,
        ...(settings.strictParameters ? { strict: true } : {}),
        parameters: (settings.strictParameters ? strictSchema : value => value)(require('./structuredSchema').toJSON(settings.parameters)) } }],
      tool_choice: { type: 'function', function: { name: settings.name || 'answer' } }
    } : {}) }, routeOpts);
  const profile = models.profile(settings.model), c = clientFor(profile, client, models);
  const streamRoute = resolveCallRoute(profile, routeOpts);
  if (profile.hybridRoutes) {
    console.info('[HybridModel]', JSON.stringify({ selected: profile.id, resolvedModel: body.model, tier: streamRoute.tier, component: streamRoute.component || 'default', phase: 'stream', structured: !!settings.parameters }));
  }
  (models.recordDecisionRoute || Models.recordDecisionRoute)({ selected: profile.id, resolvedModel: body.model, tier: streamRoute.tier, component: streamRoute.component || 'default', phase: 'stream', structured: !!settings.parameters, skippedByEngine: false });
  const thinkFilter = profile.stripThink ? thinkStreamFilter() : null;
  const answerSchema = body.tools?.[0]?.function?.parameters;
  if(profile.provider==='groq'&&answerSchema){
    const originalSchema=require('./structuredSchema').toJSON(settings.parameters);
    // Groq strict JSON currently requires a non-streaming request without tools.
    const wire={...body,stream:false,response_format:{type:'json_schema',json_schema:{name:settings.name||'answer',strict:true,schema:strictSchema(originalSchema)}}};
    delete wire.tools;delete wire.tool_choice;delete wire.parallel_tool_calls;delete wire.stream_options;
    const clock=deadline(callTimeout(profile,timeoutMs), signal);
    try{
      const result=await clock.wait(c.chat.completions.create(require('./settingLayer').applyBody(wire),{signal:clock.signal,timeout:60000,maxRetries:0,background}));
      verifyChoice(result.choices?.[0],false);const content=OutputUnpack.maybeUnpackModelOutput(result.choices[0].message?.content);
      if(!content?.trim())throw emptyAnswer(profile);
      let parsed;try{parsed=JSON.parse(content);}catch{throw Failure.failure('MODEL_SCHEMA','Groq returned invalid JSON.');}
      decodeStrictOptionals(parsed,originalSchema);
      if(!matches(parsed,originalSchema))throw Failure.failure('MODEL_SCHEMA','Groq returned an answer outside the requested schema: '+mismatch(parsed,originalSchema),{rejectedAnswer:parsed,issues:issues(parsed,originalSchema)});
      yield{contentDelta:JSON.stringify(parsed),promptTokens:result.usage?.prompt_tokens,completionTokens:result.usage?.completion_tokens,totalTokens:result.usage?.total_tokens};return;
    }catch(error){require('./generationDiagnostics').report('model-transport',{status:'rejected',model:body.model,phase:'completion',structured:true,reason:error});throw error;}finally{clock.close();}
  }
  if (answerSchema && !profile.local && profile.provider !== 'xai')
    body.tools[0].function.parameters = require('./providerSchema').compact(answerSchema);
  // Legacy local callers retain compatibility repairs; critical authoring opts into raw final JSON.
  // Every local model uses native JSON-schema decoding for structured answers.
  // Only trained ~MP3 models pack their input; cloud models retain their own transport.
  const grammarJson = Models.usesCompactLocalGeneration(profile.id) || profile.id === 'minicpm5-2b' ||
    profile.microscopeVersion === 3 || (!!profile.local && profile.id !== 'holodek-1');
  const hk = (profile.id === 'holodek-1' || grammarJson) && !!settings.parameters, H = hk ? require('./holodekStructured') : null; let hkText = '', hkReason = '';
  const strictAnswer = hk && (settings.strictAnswer === true || grammarJson);
  const stopAfterJSON = hk && (settings.stopAfterJSON || Models.usesBoundedLocalGeneration(profile.id));
  // Use the local server's response grammar for these structured answers.
  const hkSchema = hk ? body.tools[0].function.parameters : null;
  const hkWireSchema = hk && profile.local ? require('./localGrammar').expand(hkSchema) : hkSchema;
  if (hk) {
    body.response_format = { type: 'json_schema', json_schema: { name: settings.name || 'answer', strict: true, schema: hkWireSchema } };
    delete body.tools; delete body.tool_choice; delete body.parallel_tool_calls;
  }
  const isStructuredStream = !!body.response_format || !!body.tools?.length;
  if (profile.local && Models.usesCompactLocalGeneration(profile.id) && Array.isArray(body.messages)) {
    if (process.env.HOLODEK_DELTA_APPEND !== '0' && deltaAppend !== false) {
      body.messages = DeltaContext.applyDeltaAppend(body.messages, { recentTurns, assemblyInjection, isLocal: true }).messages;
    }
    DeltaContext.defaultTracker.observe(body.messages);
  }
  if (Array.isArray(body.messages)) body.messages = require('./microscopeAssembly').formatMemoryForModel(body.messages, body.model);
  if (Array.isArray(body.messages)) body.messages = closeQwenAssistantTail(body.messages, profile, isStructuredStream);
  const localStreamRoute = LocalCallRouter.defaultRouter.selectLocalRoute(profile, { structured: isStructuredStream, component: routeOpts.component, isRepair: !!isRepair });
  if (hk && !grammarJson && Array.isArray(body.messages)) { const at = body.messages.findIndex(m => m.role !== 'system');
    body.messages.splice(at < 0 ? body.messages.length : at, 0, { role: 'system', content: H.instruction(hkSchema) }); }
  if (hk && profile.local && !Models.usesCompactLocalGeneration(profile.id) && profile.id !== 'minicpm5-2b' &&
      profile.id !== 'holodek-1' && profile.microscopeVersion !== 3 && Array.isArray(body.messages)) {
    body.messages = [...body.messages, { role: 'user', content: 'Return one unpacked JSON answer matching this JSON schema:\n' +
      JSON.stringify(hkSchema) + '\nDo not call a function or wrap the JSON in a string.' }];
  }
  if (!c) throw new Error('The server has no OpenAI API key configured.');
  timeoutMs = callTimeout(profile, timeoutMs);
  if (profile.local) timeoutMs = Math.max(timeoutMs, 600000); // local generation is slower than the API
  const clock = deadline(timeoutMs, signal); let harmony = profile.local ? '' : null;
  let response, content = '', finished = false, toolName = '', toolId = null, responseEvidence = {};
  let releaseLocal, releaseForeground;
  try {
    releaseForeground = prioritizeGameplay(profile, background);
    releaseLocal = await localGate.acquire(!!profile.local, background === true, clock.signal);
    require('./generationDiagnostics').workerProgress({ component: routeOpts.component || 'default', status: 'requesting', model: body.model, phase: 'stream' });
    const useMP3Stream = profile.microscopeVersion === 3 && !settings.unpackedFallback;
    let streamReqBody = useMP3Stream ? require('./microscopeMP3').prepare(require('./settingLayer').applyBody(body), profile,
      { packedMP3: settings.packedMP3 === true }) : require('./settingLayer').applyBody(body);
    if (profile.local && !useMP3Stream && hk)
      streamReqBody = require('./microscopeMP3').appendPlainInstruction(streamReqBody);
    const asymmetricStream = useMP3Stream && require('./microscopeMP3').isStructured(streamReqBody);
    if (profile.local && hk && (!useMP3Stream || asymmetricStream))
      streamReqBody = require('./localGrammar').plainBody(streamReqBody);
    const streamReqOpts = { signal: clock.signal, background: background === true, timeout: profile.local ? 600000 : 60000, maxRetries: 0 };
    if (localStreamRoute.useSpeculative) {
      try {
        response = await clock.wait(localStreamRoute.client.chat.completions.create(streamReqBody, streamReqOpts));
        LocalCallRouter.defaultRouter.markSpecHealthy();
      } catch (specErr) {
        if (/ECONNREFUSED|fetch failed|Connection error|connect/i.test(String(specErr?.message || specErr) + String(specErr?.cause?.code || ''))) {
          LocalCallRouter.defaultRouter.markSpecUnavailable(specErr.message || specErr);
          response = await clock.wait(c.chat.completions.create(streamReqBody, streamReqOpts).catch(e => { throw localError(profile, e); }));
        } else { throw localError(profile, specErr); }
      }
    } else {
      response = await clock.wait(c.chat.completions.create(streamReqBody, streamReqOpts).catch(e => { throw localError(profile, e); }));
    }
    const iterator = asymmetricStream ? response[Symbol.asyncIterator]() : OutputUnpack.unpackStream(useMP3Stream ?
      require('./microscopeMP3').streamWithRetry(response, c, streamReqBody, streamReqOpts, profile, clock, next => { response = next; }) : response[Symbol.asyncIterator]());
    while (true) {
      const next = await clock.wait(iterator.next());
      if (next.done) break;
      const raw = next.value, choice = raw.choices?.[0], delta = choice?.delta || {};
      if (localStreamRoute.useSpeculative && raw?.timings) LocalCallRouter.defaultRouter.recordSpecTiming(localStreamRoute.component, raw.timings);
      Object.assign(responseEvidence, Failure.evidence(raw));
      if (delta.refusal) throw new Error('The game model declined this response. Try another command or model.');
      if (hk && choice?.finish_reason === 'length') {
        hkText += delta.content || ''; hkReason += delta.reasoning || delta.reasoning_content || '';
      }
      if (choice?.finish_reason) { verifyChoice(choice, !!settings.parameters && !hk); finished = true; }
      let contentDelta = delta.content || '';
      if (thinkFilter && contentDelta) contentDelta = thinkFilter.push(contentDelta);
      if (harmony !== null && contentDelta) { // raw harmony markers: hold text until the final channel starts
        if (harmony || contentDelta.startsWith('<|')) { harmony += contentDelta; const at = harmony.lastIndexOf('<|channel|>final<|message|>');
          if (at < 0) contentDelta = ''; else { contentDelta = harmony.slice(at + 27).replace(/<\|(start|end|return|call|message|channel)\|>/g, ''); harmony = null; } } else harmony = null; }
      if (profile.local && contentDelta.includes('<|')) contentDelta = contentDelta.replace(/<\|(start|end|return|call|message|channel)\|>/g, '');
      if (settings.parameters) {
        if (hk) {
          hkText += contentDelta; hkReason += delta.reasoning || delta.reasoning_content || '';
          if (stopAfterJSON && contentDelta.includes('}') && hkText.trimEnd().endsWith('}')) {
            // Finish once the requested object closes. Some local grammars otherwise keep generating whitespace.
            try { JSON.parse(hkText); finished = true; break; } catch { /* An inner object closed. */ }
          }
          contentDelta = '';
        }
        if (contentDelta) throw new Error('The game model returned text instead of the requested structured answer.');
        for (const call of delta.tool_calls || []) {
          if (call.index !== 0 || call.id && toolId && call.id !== toolId) throw new Error('The game model returned more than one structured answer.');
          if (call.id) toolId = call.id;
          if (call.function?.name) toolName += call.function.name;
          contentDelta += call.function?.arguments || '';
        }
      } else if (delta.tool_calls?.length) throw new Error('The game model returned an unexpected function call.');
      content += contentDelta;
      if (hk) { yield { contentDelta: '', promptTokens: raw.usage?.prompt_tokens, completionTokens: raw.usage?.completion_tokens, totalTokens: raw.usage?.total_tokens }; continue; }
      yield { contentDelta, promptTokens: raw.usage?.prompt_tokens, completionTokens: raw.usage?.completion_tokens,
        totalTokens: raw.usage?.total_tokens };
    }
    if (!finished) throw new Error('The game model stream ended before its answer was complete.');
    if (thinkFilter) { const tail = thinkFilter.flush(); if (tail) { if (hk) hkText += tail; else { content += tail; if (!settings.parameters) yield { contentDelta: tail }; } } }
    if (hk) {
      const schema = hkSchema;
      if (strictAnswer) {
        if (!hkText.trim()) throw Failure.failure('MODEL_EMPTY_FINAL', 'The game model returned no final structured JSON. Reasoning and tool arguments were not accepted as final content.');
        content = hkText;
        try { JSON.parse(content); } catch { throw new Error('The game model returned invalid structured JSON in its final answer. No extraction or repairs were applied.'); }
        toolName = settings.name || 'answer';
      } else {
        let parsed = null; try { parsed = JSON.parse(content); } catch { parsed = H.extract(content); }
        if (!parsed || typeof parsed !== 'object') {
          parsed = H.extract(hkText);
          if (!parsed) { parsed = H.extract(hkReason); if (parsed) console.warn('[holodek-1 structured] legacy reasoning JSON fallback'); }
        }
        if (parsed && typeof parsed === 'object') { toolName = settings.name || 'answer';
          const fixed = H.repair(parsed, schema); if (fixed.length) console.warn('[holodek-1 structured] filled missing fields:', fixed.slice(0, 12).join(', '));
          content = JSON.stringify(parsed); }
        else console.warn(`[holodek-1 structured] no JSON found (tool ${content.length}, text ${hkText.length}, reasoning ${hkReason.length} chars)`);
      }
    }
    if (!content.trim()) throw emptyAnswer(profile);
    if (settings.parameters) {
      if (toolName !== (settings.name || 'answer')) throw new Error('The game model returned an unexpected answer function.');
      let parsed;
      try { parsed = JSON.parse(content); } catch { throw new Error('The game model returned invalid structured JSON.'); }
      const checkSchema = hk ? strictAnswer ? hkSchema : H.relaxed(hkSchema) : answerSchema;
      if (hk && settings.visualBounds && !matches(parsed, checkSchema)) {
        const fitted = fitVisualBounds(parsed, checkSchema);
        if (matches(fitted, checkSchema)) {
          parsed = fitted; content = JSON.stringify(fitted);
          console.info('[VisualBounds]', JSON.stringify({ model: body.model, component: require('./generationPolicy').currentOwner() || component || 'visual' }));
        }
      }
      if (!matches(parsed, checkSchema)) throw Failure.failure('MODEL_SCHEMA',
        'The game model returned JSON that does not match the requested answer schema: ' + mismatch(parsed, checkSchema),
        { rejectedAnswer: parsed, issues: issues(parsed, checkSchema) });
      if (hk) verifyPlainStructured(parsed, checkSchema, profile);
    }
    if (hk) yield { contentDelta: content };
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    error.responseEvidence ||= responseEvidence;
    if (hk) Object.assign(error.responseEvidence, { finalChars: hkText.length, reasoningChars: hkReason.length });
    require('./generationDiagnostics').report('model-transport', { status: 'rejected', model: body.model, phase: 'stream',
      structured: !!settings.parameters, reason: error, response: !content && typeof error.rawPackedOutput === 'string' ? error.rawPackedOutput : content });
    throw error;
  } finally { response?.controller?.abort(); releaseLocal?.(); releaseForeground?.(); clock.close(); }
}
async function complete(c, input, options = {}) {
  const Policy = require('./generationPolicy'), limit = Policy.ownsTransport() ? 1 : Policy.ATTEMPTS;
  for (let attempt = 1; attempt <= limit; attempt++) {
    try { return await completeOnce(c, input, options); }
    catch (error) { if (attempt === limit || !Policy.providerRetry(error)) throw error;
      require('./generationDiagnostics').report('model-transport', { status:'retrying', attempt:attempt+1, phase:'completion', reason:error });
      await Policy.backoff(attempt);
    }
  }
}
async function* stream(settings, messages, options = {}) {
  const Policy = require('./generationPolicy'), limit = Policy.ownsTransport() ? 1 : Policy.ATTEMPTS;
  const profile = (options.models || Models).profile(settings.model);
  for (let attempt = 1; attempt <= limit; attempt++) {
    let published = false;
    try { for await (const chunk of streamOnce(settings, messages, options)) { if (chunk.contentDelta) published = true; yield chunk; } return; }
    catch (error) {
      const providerRetry = Policy.providerRetry(error);
      const structuredRetry = profile.local && settings.parameters && Policy.recoverable(error, 'transport');
      if (published || attempt === limit || (!providerRetry && !structuredRetry)) throw error;
      require('./generationDiagnostics').report('model-transport', { status:'retrying', attempt:attempt+1, phase:'stream', reason:error });
      if (providerRetry) await Policy.backoff(attempt);
      else {
        messages = [...messages, { role: 'user', content: 'The previous structured response was incomplete or invalid: ' + String(error.message).slice(0, 400) + '. Return one complete JSON answer with the exact requested fields and choices. Use concise values and stop after the closing brace.' }];
        options = { ...options, isRepair: true, ...(profile.hybridRoutes ? { tier: 'heavy' } : {}) };
      }
    }
  }
}
module.exports = { maybeUnpackModelOutput: OutputUnpack.maybeUnpackModelOutput, requestBody, closeQwenAssistantTail, normalizeLocalTail, normalizeQwenMessages, complete, stream, strictSchema, finalOnly, callTimeout, matches, issues };
