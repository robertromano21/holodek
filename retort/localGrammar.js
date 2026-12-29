'use strict';

// Local-only grammar constraints. The ordinary schema remains available to cloud
// providers and to validation, which reports precise field paths for repairs.
const LOCAL = Symbol.for('holodek.localGrammar');
const TITLE = Symbol.for('holodek.localTitle');

function attach(node, grammar) {
  const copy = Array.isArray(node) ? [...node] : { ...node };
  Object.defineProperty(copy, LOCAL, { value: grammar, enumerable: true, configurable: true, writable: true });
  return copy;
}
function carry(from, to) {
  if (from && to && typeof from === 'object' && typeof to === 'object' && from[LOCAL])
    Object.defineProperty(to, LOCAL, { value: from[LOCAL], enumerable: true, configurable: true, writable: true });
  return to;
}
function tuples(values) { return { kind: 'tuples', values }; }
function dependent(field, cases) { return { kind: 'dependent', field, cases }; }

function nullable(schema) {
  return Array.isArray(schema?.type) && schema.type.includes('null');
}

const promptSchemas = new WeakMap();
function promptSchema(schema) {
  return schema && typeof schema === 'object' && promptSchemas.has(schema) ? promptSchemas.get(schema) : schema;
}
function remember(wire, original) {
  if (wire && original && wire !== original) promptSchemas.set(wire, promptSchema(original));
  return wire;
}

function expand(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  let changed = false;
  const defs = {};
  const defNames = new Map();

  function walk(node) {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out = { ...node };
    delete out[LOCAL];
    if (node.properties) out.properties = Object.fromEntries(Object.entries(node.properties).map(([k, v]) => [k, walk(v)]));
    if (node.items) out.items = walk(node.items);
    for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) if (Array.isArray(node[key])) out[key] = node[key].map(walk);
    const grammar = node[LOCAL];
    if (!grammar) return out;
    changed = true;

    if (grammar.kind === 'title' || grammar.kind === 'name' || grammar.kind === 'anchoredTitle') {
      Object.defineProperty(out, TITLE, { value: grammar.kind === 'anchoredTitle' ? { words: grammar.words } : grammar.kind, enumerable: true, configurable: true });
      return out;
    }
    if (grammar.kind === 'tuples') {
      const itemEnum = out.items?.enum;
      const values = grammar.values.filter(row =>
        (out.minItems === undefined || row.length >= out.minItems) &&
        (out.maxItems === undefined || row.length <= out.maxItems) &&
        (!Array.isArray(itemEnum) || row.every(v => itemEnum.includes(v))));
      if (!values.length) return out;
      return {
        type: nullable(out) ? ['array', 'null'] : 'array',
        ...(out.description ? { description: out.description } : {}),
        enum: [...values, ...(nullable(out) ? [null] : [])]
      };
    }
    if (grammar.kind === 'numbers') {
      const values = grammar.values.filter(v => (out.minimum === undefined || v >= out.minimum) && (out.maximum === undefined || v <= out.maximum));
      if (!values.length) return out;
      return { ...out, enum: [...values, ...(nullable(out) ? [null] : [])] };
    }
    if (grammar.kind === 'dependent') {
      if (!out.properties || !out.properties[grammar.field]) return out;
      const discriminator = out.properties[grammar.field];
      const base = { ...out };
      const nullableObject = nullable(out);
      if (nullableObject) base.type = out.type.filter(t => t !== 'null').length === 1 ? out.type.filter(t => t !== 'null')[0] : out.type.filter(t => t !== 'null');
      const branches = [];
      for (const branch of grammar.cases) {
        const values = branch.values.filter(v => !Array.isArray(discriminator.enum) || discriminator.enum.includes(v));
        if (!values.length) continue;
        const properties = { ...base.properties };
        properties[grammar.field] = { ...discriminator, enum: values };
        let valid = true;
        for (const [field, rule] of Object.entries(branch.fields)) {
          const current = properties[field];
          if (!current) continue;
          if (rule.itemField) {
            const item = current.items;
            if (item?.properties?.[rule.itemField]) {
              const child = item.properties[rule.itemField];
              const allowed = Array.isArray(child.enum) ? child.enum.filter(v => rule.enum.includes(v)) : rule.enum;
              if (!allowed.length) { valid = false; break; }
              properties[field] = { ...current, items: { ...item, properties: { ...item.properties, [rule.itemField]: { ...child, enum: allowed } } } };
            }
          } else {
            const allowed = Array.isArray(current.enum) ? current.enum.filter(v => rule.enum.includes(v)) : rule.enum;
            if (!allowed.length) { valid = false; break; }
            properties[field] = { ...current, enum: allowed };
          }
        }
        // llama.cpp ignores sibling constraints beside anyOf, so every branch is a complete object.
        if (valid) branches.push({ ...base, properties });
      }
      if (!branches.length) return out;
      if (nullableObject) branches.push({ type: 'null' });
      return branches.length === 1 ? branches[0] : { anyOf: branches };
    }
    return out;
  }

  const result = walk(schema);
  if (!changed) return schema;

  // Share repeated subschemas so dependent branches do not multiply the prompt.
  const counts = new Map();
  function children(node, fn) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if (node.properties) for (const k of Object.keys(node.properties)) node.properties[k] = fn(node.properties[k]);
    if (node.items && typeof node.items === 'object' && !Array.isArray(node.items)) node.items = fn(node.items);
    for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) if (Array.isArray(node[key])) node[key] = node[key].map(fn);
  }
  function count(node) {
    if (!node || typeof node !== 'object') return;
    const key = JSON.stringify(node);
    if (key.length >= 80) counts.set(key, (counts.get(key) || 0) + 1);
    children(node, child => { count(child); return child; });
  }
  count(result);
  function share(node, root = false) {
    if (!node || typeof node !== 'object') return node;
    const key = JSON.stringify(node);
    if (!root && key.length >= 80 && counts.get(key) > 1) {
      let name = defNames.get(key);
      if (!name) {
        name = 'g' + defNames.size;
        defNames.set(key, name);
        defs[name] = null;
        const copy = { ...node };
        children(copy, child => share(child));
        defs[name] = copy;
      }
      return { $ref: '#/$defs/' + name };
    }
    const copy = { ...node };
    children(copy, child => share(child));
    return copy;
  }
  const shared = share(result, true);
  if (Object.keys(defs).length) {
    if (shared.$defs) return remember(result, schema);
    shared.$defs = defs;
  }
  return remember(shared, schema);
}


const BACKSLASH = String.fromCharCode(92);
const unicode = n => BACKSLASH + 'u' + n.toString(16).padStart(4, '0');
const PLAIN_CHARS = unicode(0x20) + '-' + unicode(0x21) + unicode(0x23) + '-' + unicode(0x5b) +
  unicode(0x5d) + '-' + unicode(0x7e) + unicode(0xa0) + '-' + unicode(0x17f) +
  unicode(0x2013) + unicode(0x2014) + unicode(0x2018) + unicode(0x2019) +
  unicode(0x201c) + unicode(0x201d) + unicode(0x2026);
const JSON_ESCAPES = BACKSLASH + BACKSLASH + '(?:n|t|r|' + BACKSLASH + BACKSLASH + '|' + BACKSLASH + '"|/)';
const PLAIN_GROUP = '(?:[' + PLAIN_CHARS + ']|' + JSON_ESCAPES + ')';
const TITLE_WORD = "[A-Za-z0-9][A-Za-z0-9" + unicode(0x2019) + "'-]*";
const PATTERNS = {
  plainText: '^' + PLAIN_GROUP + '+$',
  optionalPlainText: '^' + PLAIN_GROUP + '*$',
  plainTitle: '^' + TITLE_WORD + '(?: ' + TITLE_WORD + '){0,7}$',
  plainName: '^[A-Z][a-z]{1,14}(?: [A-Z][a-z]{1,14}){0,3}$'
};
const NONBLANK = '[\\s\\S]*\\S[\\s\\S]*';

// Constrain free-text strings in local unpacked JSON so compression glyphs cannot be emitted.
function plainText(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const defs = { ...(schema.$defs || {}) };
  const names = {};
  let changed = false;
  function reference(kind) {
    if (!names[kind]) {
      let name = kind, i = 1;
      while (Object.hasOwn(defs, name)) name = kind + '_' + i++;
      names[kind] = name;
      defs[name] = { type: 'string', pattern: PATTERNS[kind] };
    }
    return { $ref: '#/$defs/' + names[kind] };
  }
  function walk(node) {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const types = Array.isArray(node.type) ? node.type : [node.type];
    const free = types.includes('string') && types.every(t => t === 'string' || t === 'null') &&
      !node.enum && node.const === undefined && !node.format && !node.$ref && !node.anyOf && !node.oneOf && !node.allOf &&
      (node.pattern === undefined || node.pattern === NONBLANK);
    if (free && node[TITLE] && typeof node[TITLE] === 'object') {
      changed = true;
      const variants = [...new Set(node[TITLE].words.flatMap(word => {
        const lower = word.toLowerCase();
        return [lower[0].toUpperCase() + lower.slice(1), lower];
      }))];
      const pattern = '^(?:' + TITLE_WORD + ' ){0,3}(?:' + variants.join('|') + ')(?: ' + TITLE_WORD + '){0,3}$';
      const result = { type: 'string', pattern, ...(node.description ? { description: node.description } : {}) };
      return types.includes('null') ? { anyOf: [result, { type: 'null' }] } : result;
    }
    if (free) {
      changed = true;
      const kind = node[TITLE] === 'name' ? 'plainName' : node[TITLE] ? 'plainTitle' : (node.minLength > 0 || node.pattern === NONBLANK) ? 'plainText' : 'optionalPlainText';
      const ref = reference(kind);
      const description = node.description ? { description: node.description } : {};
      if (types.includes('null')) return { anyOf: [ref, { type: 'null' }], ...description };
      return { ...ref, ...description };
    }
    const out = { ...node };
    delete out[TITLE];
    for (const key of ['properties', '$defs', 'definitions', 'patternProperties']) {
      if (node[key] && typeof node[key] === 'object')
        out[key] = Object.fromEntries(Object.entries(node[key]).map(([k, v]) => [k, walk(v)]));
    }
    for (const key of ['items', 'anyOf', 'oneOf', 'allOf', 'prefixItems', 'additionalProperties'])
      if (node[key] && typeof node[key] === 'object') out[key] = walk(node[key]);
    return out;
  }
  const result = walk(schema);
  if (!changed) return schema;
  // Existing definitions were rewritten above; append the shared plain-text definitions.
  const added = {};
  for (const name of Object.values(names)) added[name] = defs[name];
  result.$defs = { ...(result.$defs || {}), ...added };
  return remember(result, schema);
}

function plainBody(body) {
  if (body?.response_format?.type !== 'json_schema' || !body.response_format.json_schema?.schema) return body;
  const schema = body.response_format.json_schema.schema;
  const plain = plainText(schema);
  if (plain === schema) return body;
  return { ...body, response_format: { ...body.response_format, json_schema: { ...body.response_format.json_schema, schema: plain } } };
}

module.exports = { LOCAL, attach, carry, tuples, dependent, expand, plainText, plainBody, promptSchema, PATTERNS };
