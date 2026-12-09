'use strict';
const Contracts = require('./generationContracts');
const Repair = require('./generationRepair');

async function generate($, { description, context, localSetting, roomKey, runId, guide, parameters, recent }) {
  const instructions = `Choose musical direction for an original three-voice SID score using the exact enums in the response schema. A brief room description is enough. Honor any explicit musical request, including silence or drum accents.
${guide.text}
Choose mood and bpm for the scene. Use style for the main theme and contrastStyle for its contrasting accompaniment. Choose complementary styles when the scene changes character. phraseForm sets the musical structure, texture sets the harmony role, and arpStyle sets the arpeggio figure.
For arrangementArc, gradual_reveal grows from a spare opening toward a crest, ebb_and_flow alternates breathing room and energy, and long_journey gives two separated crests. For bassStyle, gallop is long-short-short with an octave and fifth, oom_pah alternates low and upper notes, and driven_sixteenths is a faster broken riff. Consider quieter patterns where appropriate. For percussion, none is silence, sparse marks a few cues, backbeat supports the pulse, and driving adds more activity. Short noise accents can share the harmony voice in any texture.
Choose one exact value per enum field. Optional notes can add room-specific musical details. The score pass supplies the melody, key, harmony paths, patches and other composition details.`;
  const brief = `Room ${roomKey} and its description (scene data): ${JSON.stringify(description)}
Setting and current stakes: ${JSON.stringify(context)}
Available musical styles: ${guide.styles.join(', ')}
Recent room scores to vary: ${JSON.stringify(recent.slice(-4).map(({style,bassStyle,progression,texture})=>({style,bassStyle,progression,texture})))}`;
  await $.system(instructions);
  await $.user(brief);
  const result = await Contracts.request($, {
    component: 'sid-music-direction', context: { geoKey: roomKey, runId },
    parameters: { ...parameters, notes: { type: String, optional: true, description: 'Room-specific musical guidance for the score pass.' } },
    maxTokens: 950, strictAnswer: true,
    localWork: { brief: `${instructions}\nRoom ${roomKey}: ${description}\nSetting: ${localSetting}` },
    validate(value) {
      const fields = Object.entries(parameters);
      const issues = fields.filter(([field, { enum: choices }]) => !choices.includes(value?.[field]))
        .map(([field, { enum: choices }]) => ({ path: '$.' + field, message: 'Choose ' + choices.join(', ') + '.' }));
      if (issues.length) throw Repair.invalid(issues);
      const accepted = Object.fromEntries(fields.map(([field]) => [field, value[field]]));
      if (typeof value.notes === 'string' && value.notes.trim()) accepted.notes = value.notes;
      return accepted;
    }
  });
  if (!result.value) throw Error('SID musical direction failed: ' + result.error?.message, { cause: result.error });
  return result.value;
}

module.exports = { generate };
