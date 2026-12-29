'use strict';
const C = require('./generationContracts');

const words = text => text.split(' ');
const color = { type: String, pattern: '^#[0-9a-fA-F]{6}$', description: 'A six-digit hexadecimal color such as #2a2a2a.' };
// llama.cpp enforces numeric enums, while floating-point bounds are not always enforced by its grammar.
const range = (minimum, maximum) => require('./localGrammar').attach(
  { type: Number, minimum, maximum, multipleOf: 1, description: 'An integer from ' + minimum + ' to ' + maximum + '.' },
  { kind: 'numbers', values: Array.from({ length: maximum - minimum + 1 }, (_, i) => minimum + i) });

const ranges = {
  head_size: [2, 6], head_width: [2, 7], crest_height: [0, 5], crest_spikes: [0, 5],
  torso_width: [2, 8], torso_height: [2, 7], robe_flare: [0, 4], fold_density: [0, 5],
  leg_thickness: [1, 5], leg_height: [8, 14], stride_amount: [0, 4], arm_thickness: [1, 5],
  arm_length: [3, 7], arm_swing: [-3, 2], weapon_length: [6, 14], blade_size: [0, 6],
  cape_width: [0, 5], cape_flow: [0, 4], wing_bone_count: [0, 5], wing_length: [0, 3]
};

function parameters(compact = false) {
  const design = compact ?
    Object.fromEntries(['head_size', 'torso_width', 'leg_height', 'weapon_length', 'cape_width'].map(key => {
      const base = { head_size: 4, torso_width: 5, leg_height: 11, weapon_length: 9, cape_width: 3 }[key];
      return [key, range(base - 2, base + 2)];
    })) :
    Object.fromEntries(Object.entries(ranges).map(([key, [min, max]]) => [key, range(min, max)]));
  return {
    palette: C.object(Object.fromEntries(words('primary secondary highlight shadow skin accent').map(key => [key, { ...color }]))),
    parts: C.object({
      head: C.choice(words('skull_crest plumed_helmet gallant_helm hooded_skull crowned elf_ears human_hair normal_human wide_helm pointed_cowl beaked_mask')),
      torso: C.choice(words('flowing_robe plate_armor gallant_plate leather_tunic bone_corset dress_robe tapered_robe broad_tunic cinched_corset chain_shirt')),
      legs: C.choice(words('striding_boots armored_greaves flowing_skirt clawed_hooves long_striders stout_greaves bowed_legs wide_pants')),
      arm: C.choice(['swinging_upper_lower']),
      weapon: C.choice(words('sword_broad scythe_long staff_crook dagger axe mace spear wand bow')),
      accessory: C.choice(compact ? words('flowing_cape skeletal_wings none') : words('flowing_cape skeletal_wings bone_wings none'))
    }),
    pose: C.choice(compact ?
      words('idle_stand_male striding_walk_male attack_thrust_male idle_stand_female striding_elegant_female cast_spell_female') :
      words('idle_stand_male striding_walk_male run_dash_male attack_thrust_male attack_overhead_male defend_shield_male kneel_ready_male bow_shot_male idle_stand_female striding_elegant_female run_graceful_female cast_spell_female attack_slash_female defend_dodge_female kneel_graceful_female dance_pose_female jump_leap turn_pivot taunt_flex_male curtsey_female climb_step')),
    design: C.object(design),
    notes: C.nonblankText(undefined, 'One concise plain English sentence describing the sprite.')
  };
}

async function generate($, { compact = false } = {}) {
  const contract = parameters(compact);
  const schema = require('./modelTransport').strictSchema(require('./structuredSchema').toJSON(C.authoringParameters(contract)));
  const result = await C.request($, {
    component: 'SpriteSpec',
    parameters: contract,
    strictAnswer: true,
    stopAfterJSON: true,
    retryHint: 'Return complete nested palette, parts, and design objects, exact catalog values, six-digit hex colors, and integer design numbers.',
    validate(value) {
      const Transport = require('./modelTransport');
      if (!Transport.matches(value, schema)) {
        const issues = Transport.issues(value, schema);
        throw require('./generationRepair').invalid(issues.length ? issues : [{ path: '$', message: 'Return a complete sprite specification.' }]);
      }
      return value;
    }
  });
  if (!result.value) throw result.error || Error('No valid SpriteSpec was returned.');
  return result.value;
}

module.exports = { parameters, generate };
