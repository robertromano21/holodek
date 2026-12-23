'use strict';
function segments(path) {
  if (!/^\$(?:\.[A-Za-z_][A-Za-z_0-9]*|\[\d+\])+$/.test(path)) return null;
  const parts = [...path.matchAll(/\.([A-Za-z_][A-Za-z_0-9]*)|\[(\d+)\]/g)].map(match => match[1] ?? Number(match[2]));
  return parts.some(key => ['__proto__', 'prototype', 'constructor'].includes(key)) ? null : parts;
}
function sourceAt(parameters, parts) {
  let source = { type: parameters };
  for (const key of parts) {
    const type = source && typeof source === 'object' && !Array.isArray(source) && Object.hasOwn(source, 'type') ? source.type : source;
    source = typeof key === 'number' ? Array.isArray(type) ? type[0] : null : type?.[key];
    if (!source) return null;
  }
  return source;
}
function prepare(parameters, candidate, issues) {
  if (!candidate || !Array.isArray(issues) || !issues.length || issues.length > 16) return null;
  const paths = [...new Set(issues.map(issue => issue.path))], fields = {}, targets = [];
  if (Object.keys(parameters).every(key => paths.includes('$.' + key))) return null;
  for (const path of paths) {
    const parts = segments(path), source = parts && sourceAt(parameters, parts);
    // Optional fields (e.g. layer ink) can be repaired too; an omitted correction removes them.
    if (!source) return null;
    if (targets.some(target => target.path.startsWith(path + '.') || path.startsWith(target.path + '.') ||
        target.path.startsWith(path + '[') || path.startsWith(target.path + '['))) return null;
    let parent = candidate;
    for (const key of parts.slice(0, -1)) {
      if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, key)) return null;
      parent = parent[key];
    }
    if (!parent || typeof parent !== 'object') return null;
    const name = 'fix_' + targets.length;
    const choices = issues.find(issue => issue.path === path && issue.choices?.length)?.choices;
    const itemSchema = Array.isArray(source) ? source[0] : (source && typeof source === 'object' && Array.isArray(source.type) ? source.type[0] : null);
    const itemEnum = Array.isArray(itemSchema?.enum) ? itemSchema.enum : null;
    const allowed = choices && Array.isArray(source.enum) ? source.enum.filter(value => choices.includes(value)) : null;
    const allowedItems = choices && itemEnum ? itemEnum.filter(value => choices.includes(value)) : null;
    if (allowed && !allowed.length) return null;
    fields[name] = allowed ? { ...source, enum: allowed } : allowedItems && allowedItems.length ? (Array.isArray(source) ? [{ ...source[0], enum: allowedItems }] : { ...source, type: [{ ...source.type[0], enum: allowedItems }] }) : source;
    // An issue may pin the exact array length its correction needs (e.g. one contour degree per rhythm event).
    const sized = issues.find(issue => issue.path === path && Number.isInteger(issue.length));
    if (sized && fields[name] && typeof fields[name] === 'object') {
      if (Array.isArray(fields[name])) fields[name] = { type: fields[name], minItems: sized.length, maxItems: sized.length };
      else if (Object.hasOwn(fields[name], 'type')) fields[name] = { ...fields[name], minItems: sized.length, maxItems: sized.length };
    }
    // An issue may bound an array correction (e.g. 2-4 rhythm operations).
    const bounded = issues.find(issue => issue.path === path && (Number.isInteger(issue.minItems) || Number.isInteger(issue.maxItems)));
    if (bounded && fields[name] && typeof fields[name] === 'object') {
      const limits = { ...(Number.isInteger(bounded.minItems) ? { minItems: bounded.minItems } : {}), ...(Number.isInteger(bounded.maxItems) ? { maxItems: bounded.maxItems } : {}) };
      if (Array.isArray(fields[name])) fields[name] = { type: fields[name], ...limits };
      else if (Object.hasOwn(fields[name], 'type')) fields[name] = { ...fields[name], ...limits };
    }
    targets.push({ name, path, parts, optional: source.optional === true, schema: source });
  }
  return { parameters: fields, targets, candidate: structuredClone(candidate) };
}
// Models sometimes answer a fix field with a metadata envelope ({field_path, field_value}, {path, value}, {field, value}),
// a JSON-stringified envelope, or a broken fragment such as: field_path":"...", "field_value":"..."}
// Unwrap only the replacement value, and only when the target schema does not itself define those envelope keys.
const ENVELOPE_KEYS = ['field_path', 'field_value', 'path', 'value', 'field'];
function schemaType(schema) {
  if (Array.isArray(schema)) return schema;
  if (schema && typeof schema === 'object' && Object.hasOwn(schema, 'type')) return schema.type;
  return schema;
}
function expectedKind(schema) {
  const type = schemaType(schema);
  if (type === String || type === 'string') return 'string';
  if (type === Number || type === 'number' || type === 'integer') return 'number';
  if (type === Boolean || type === 'boolean') return 'boolean';
  if (Array.isArray(type)) return 'array';
  if (type && typeof type === 'object') return 'object';
  return null;
}
function schemaHasEnvelopeKeys(schema) {
  const type = schemaType(schema);
  return !!type && typeof type === 'object' && !Array.isArray(type) && ENVELOPE_KEYS.some(key => Object.hasOwn(type, key));
}
function envelopeValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { found: false };
  const keys = Object.keys(value);
  if (!keys.length || !keys.every(key => ENVELOPE_KEYS.includes(key))) return { found: false };
  if (Object.hasOwn(value, 'field_value')) return { found: true, value: value.field_value };
  if (Object.hasOwn(value, 'value') && (Object.hasOwn(value, 'path') || Object.hasOwn(value, 'field') || Object.hasOwn(value, 'field_path')))
    return { found: true, value: value.value };
  return { found: false };
}
function fragmentValue(text) {
  if (!/field_path|field_value/.test(text) && !/^\s*\{?\s*"?(?:path|field)"?\s*:/.test(text)) return { found: false };
  const match = /\"?(?:field_value|value)\"?\s*:\s*"((?:[^"\\]|\\.)*?)"(?=[\s,}]*$|[\s,])/.exec(text);
  if (!match) return { found: false };
  try { return { found: true, value: JSON.parse('"' + match[1].replace(/\\"/g, '"').replace(/"/g, '\"') + '"') }; }
  catch { return { found: true, value: match[1] }; }
}
function parseJson(text) {
  const trimmed = text.trim();
  if (!/^[\[{]/.test(trimmed)) return { ok: false };
  try { return { ok: true, value: JSON.parse(trimmed) }; } catch { return { ok: false }; }
}
function unwrap(value, schema) {
  const kind = expectedKind(schema);
  if (!kind || schemaHasEnvelopeKeys(schema)) return value;
  if (kind === 'object' || kind === 'array') {
    const parsed = typeof value === 'string' ? parseJson(value) : { ok: true, value };
    if (!parsed.ok) return value;
    const inner = envelopeValue(parsed.value);
    const resolved = inner.found ? inner.value : parsed.value;
    return (kind === 'array') === Array.isArray(resolved) && resolved && typeof resolved === 'object' ? resolved : value;
  }
  // Scalar target.
  if (value && typeof value === 'object') {
    const inner = envelopeValue(value);
    return inner.found && expectedKind({ type: inner.value === null ? null : typeof inner.value === 'string' ? String : typeof inner.value === 'number' ? Number : Boolean }) === kind ? inner.value : value;
  }
  if (typeof value !== 'string') return value;
  const parsed = parseJson(value);
  if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
    const inner = envelopeValue(parsed.value);
    if (inner.found) return coerceScalar(inner.value, kind, value);
  }
  const fragment = fragmentValue(value);
  if (fragment.found) return coerceScalar(fragment.value, kind, value);
  return value;
}
function coerceScalar(inner, kind, original) {
  if (kind === 'string' && typeof inner === 'string') return inner;
  if (kind === 'number') { const n = typeof inner === 'number' ? inner : Number(inner); if (Number.isFinite(n)) return n; }
  if (kind === 'boolean' && typeof inner === 'boolean') return inner;
  return original;
}
function targetSchema(plan, name) {
  return plan.targets.find(target => target.name === name)?.schema;
}
function apply(plan, corrections) {
  const next = structuredClone(plan.candidate);
  for (const { name, parts, optional } of plan.targets) {
    if (!Object.hasOwn(corrections, name)) {
      if (!optional) throw Error('Required targeted correction missing: ' + name);
      let owner = next;
      for (const key of parts.slice(0, -1)) owner = owner[key];
      if (owner && typeof owner === 'object') delete owner[parts.at(-1)];
      continue;
    }
    let parent = next;
    for (const key of parts.slice(0, -1)) parent = parent[key];
    parent[parts.at(-1)] = unwrap(corrections[name], targetSchema(plan, name));
  }
  return next;
}
function instructions(plan) {
  const rows = plan.targets.map(({ name, path, parts }) => {
    let value = plan.candidate;
    const anchors = {};
    for (const key of parts) {
      if (value && typeof value === 'object' && !Array.isArray(value))
        for (const field of ['id', 'name', 'speaker', 'title', 'subject', 'kind'])
          if (typeof value[field] === 'string') anchors[field] = value[field];
      value = value?.[key];
    }
    return { field: name, path, anchors, rejectedValue: echoRejected(JSON.stringify(value) ?? '[missing]') };
  });
  // The format note rides inside the rejected-values payload so every repair prompt states it.
  return Object.assign(rows, { toJSON() { return { correctionFormat: CORRECTION_FORMAT, fixes: [...rows] }; } });
}
// Diagnostic echo only: a runaway rejected value is shortened in the retry prompt, never in the authored answer.
const REJECTED_ECHO_LIMIT = 600;
function echoRejected(text) {
  return text.length > REJECTED_ECHO_LIMIT ? text.slice(0, REJECTED_ECHO_LIMIT) + ' [truncated ' + (text.length - REJECTED_ECHO_LIMIT) + ' chars]' : text;
}
const CORRECTION_FORMAT = 'Each fix_N property must hold ONLY the raw replacement value for its path, matching that field schema type (a plain string, number, boolean, array or object). Never wrap it in a field_path/field_value, path/value or field/value envelope, never JSON-stringify an object or array into a string, and never add commentary, labels or XML/HTML tags.';
function issue(path, expected, actual, message) {
  return { path, expected, actual, message };
}
function invalid(issues) {
  return Object.assign(Error(issues.map(row => `${row.path}: ${row.message || `expected ${row.expected}; received ${row.actual}`}`).join('\n')),
    { code: 'GENERATION_VALIDATION', issues });
}
function wordIssues(value, path) {
  return typeof value !== 'string' || !value.trim() ? [issue(path, 'nonempty text', typeof value, 'expected a nonempty authored remark')] : [];
}
module.exports = { prepare, apply, instructions, invalid, issue, wordIssues, unwrap, CORRECTION_FORMAT };
