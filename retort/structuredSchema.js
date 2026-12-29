'use strict';
const { retortSchemaToJsonSchema } = require('retort-js/dist/tooling');
const LocalGrammar = require('./localGrammar');

// Retort's converter omits array cardinality. Preserve it before provider/local validation.
function toJSON(parameters) {
  // A root discriminated contract ({type: fields, variants}) converts its field map, then splits into anyOf branches.
  if (parameters && typeof parameters === 'object' && !Array.isArray(parameters) && (parameters.variants || parameters.alternatives) &&
      parameters.type && typeof parameters.type === 'object' && !Array.isArray(parameters.type)) {
    const root = toJSON(parameters.type);
    bounds(parameters, root);
    // compactVariants: hoist every subschema shared by all branches to the root, so the wire schema carries
    // each shared field once and branches keep only what differs (holodek-1 counts schema tokens against its budget).
    if (parameters.compactVariants && Array.isArray(root.anyOf) && root.anyOf.length > 1 &&
        root.anyOf.every(b => b && b.type === 'object' && b.properties)) {
      const branches = root.anyOf, shared = {}, sharedRequired = [];
      for (const [key, child] of Object.entries(branches[0].properties)) {
        const text = JSON.stringify(child);
        if (branches.every(b => Object.hasOwn(b.properties, key) && JSON.stringify(b.properties[key]) === text)) {
          shared[key] = child;
          if (branches.every(b => (b.required || []).includes(key))) sharedRequired.push(key);
        }
      }
      if (Object.keys(shared).length) {
        // Keys that differ between branches must still be declared on the root, otherwise the root's
        // additionalProperties:false rejects them. Declare the loosest version there (union of enums, smallest
        // array minimums); each branch still applies its own stricter constraint.
        const loosest = (a, b) => {
          if (JSON.stringify(a) === JSON.stringify(b)) return a;
          if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return {};
          const out = { ...a };
          if (Array.isArray(a.enum) && Array.isArray(b.enum)) out.enum = [...a.enum, ...b.enum.filter(v => !a.enum.some(x => JSON.stringify(x) === JSON.stringify(v)))];
          if (a.minItems !== undefined || b.minItems !== undefined) out.minItems = Math.min(a.minItems ?? 0, b.minItems ?? 0);
          if (a.properties && b.properties) out.properties = Object.fromEntries(Object.entries(a.properties).map(([k, v]) => [k, Object.hasOwn(b.properties, k) ? loosest(v, b.properties[k]) : v]));
          if (a.items && b.items) out.items = loosest(a.items, b.items);
          return out;
        };
        for (const b of branches) for (const [key, child] of Object.entries(b.properties)) {
          if (branches.every(o => Object.hasOwn(o.properties, key) && JSON.stringify(o.properties[key]) === JSON.stringify(branches[0].properties[key]))) continue;
          shared[key] = Object.hasOwn(shared, key) && shared[key] !== undefined && shared['__seen_' + key] ? loosest(shared[key], child) : child;
          Object.defineProperty(shared, '__seen_' + key, { value: true, enumerable: false, configurable: true });
        }
        root.type = 'object'; root.properties = shared;
        if (sharedRequired.length) root.required = sharedRequired;
        if (branches.every(b => b.additionalProperties === false)) root.additionalProperties = false;
        root.anyOf = branches.map(b => {
          const properties = Object.fromEntries(Object.entries(b.properties).filter(([key]) => !branches.every(o => Object.hasOwn(o.properties, key) && JSON.stringify(o.properties[key]) === JSON.stringify(branches[0].properties[key]))));
          const required = (b.required || []).filter(key => !sharedRequired.includes(key));
          // Branches only constrain the fields that differ; the root owns the full property list.
          return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: true };
        });
      }
    }
    return root;
  }
  const schema = retortSchemaToJsonSchema(parameters);
  function bounds(source, target) {
    if (!source || !target || typeof source !== 'object') return;
    LocalGrammar.carry(source, target);
    if (source.alternatives) {
      for (const key of ['type', 'properties', 'required']) delete target[key];
      target.anyOf = source.alternatives.map(toJSON);
      return;
    }
    if (source.variants) {
      const { field, cases, groups } = source.variants, choices = source.type?.[field]?.enum;
      const branches = groups || Object.entries(cases).map(([value, rule]) => ({ values: [value], ...(Array.isArray(rule) ? { omit: rule } : rule) }));
      const covered = branches.flatMap(branch => branch.values);
      if (!Array.isArray(choices) || covered.length !== choices.length || new Set(covered).size !== choices.length || choices.some(value => !covered.includes(value)))
        throw Error('Discriminated contract cases must cover every enum choice exactly once.');
      const variants = branches.map(branch => {
        const properties = Object.fromEntries(Object.entries(source.type).filter(([key]) => !(branch.omit || []).includes(key)));
        Object.assign(properties, branch.properties || {});
        properties[field] = { ...source.type[field], enum: branch.values };
        return toJSON(properties);
      });
      for (const key of ['type', 'properties', 'required']) delete target[key];
      target.anyOf = variants;
      return;
    }
    if (!Array.isArray(source) && Object.hasOwn(source, 'type')) {
      // Forward declared constraints that the Retort converter does not copy.
      for (const key of ['uniqueItems', 'additionalProperties']) if (source[key] !== undefined) target[key] = source[key];
      for (const key of ['minItems', 'maxItems']) if (source[key] !== undefined) {
        if (!Number.isInteger(source[key]) || source[key] < 0) throw Error(`Invalid array ${key}.`);
        target[key] = source[key];
      }
      if (target.minItems > target.maxItems) throw Error('Array minItems exceeds maxItems.');
      source = source.type;
      LocalGrammar.carry(source, target);
    }
    if (Array.isArray(source)) bounds(source[0], target.items);
    else if (source && typeof source === 'object') {
      // Retort omits required lists on bare nested objects. Without them, strict
      // conversion treats every nested field as optional and permits null.
      if (target.type === 'object' && target.properties && target.required === undefined) {
        const required = Object.entries(source).filter(([key, value]) => Object.hasOwn(target.properties, key) &&
          !(value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'type') && value.optional)).map(([key]) => key);
        if (required.length) target.required = required;
      }
      for (const [key, value] of Object.entries(source)) bounds(value, target.properties?.[key]);
    }
  }
  bounds(parameters, schema);
  return schema;
}
const discriminated = (type, field, cases) => ({ type, variants: { field, cases } });
const discriminatedGroups = (type, field, groups) => ({ type, variants: { field, groups } });
const alternatives = (type, branches) => ({ type, alternatives: branches });
module.exports = { toJSON, discriminated, discriminatedGroups, alternatives };
