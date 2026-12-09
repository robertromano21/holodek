(function(root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./genreExpansion') : root.GenreExpansion,
    node ? require('./roomArtPrompt') : root.RoomArtPrompt);
  if (node) module.exports = api;
  else root.PortraitRoomBrief = api;
})(typeof window === 'object' ? window : globalThis, function(Expansion, ArtPrompt) {
  'use strict';

  const scenes = {
    fantasy: [
      ['outdoor', 'Briarwatch Overlook', 'From a broken field wall, a crooked road drops into a green valley. A small castle sits well off to the left on a distant ridge, its slate roofs catching the last peach light between banks of cloud.'],
      ['indoor', 'The Low Lantern Mill', 'Rain glints through the slats of a timber mill. A flour-dusted beam crosses the foreground, and two stone millwheels gleam where a low amber lantern throws stripes across the plank floor.'],
      ['outdoor', 'Sparrow Ford', 'Three shallow braids of a river divide a stony meadow. The near bank is crowded with reeds, the water lights up in a loose band across the middle, and small timber houses sit beyond it under hazy hills.'],
    ],
    'dark-fantasy': [
      ['indoor', 'The Ossuary of Cinders', 'A narrow ribbed vault descends to an iron brazier. Smoke rolls under the ceiling in overlapping lobes, while the brazier lights the worn steps and catches the edges of the nearest bone pillars.'],
      ['outdoor', 'Mourning Weir', 'A dark weir crosses a flooded burial field. Broken obelisks stand at uneven intervals in the shallows, and a pale slit in the clouds reflects between the slabs of black foreground stone.'],
    ],
    mythic: [
      ['indoor', 'The Laurel Cistern', 'A square pool lies below worn mosaic steps and a marble colonnade. Sunlight from a small opening strikes the far water, leaving the two nearest fluted pillars in deep violet shadow.'],
      ['outdoor', 'Saffron Acropolis', 'A distant marble sanctuary lies to one side of a saffron valley. Broken terrace walls descend past wild olive trees in the foreground, and blue ridges repeat behind the hill without closing the sky.'],
    ],
    western: [
      ['outdoor', 'Sundown Turnout', 'A false-front rail depot nestles beneath distant red mesas. Two rails sweep in from the corner past a sun-bleached boardwalk, and dust billows low where the light hits the freight yard.'],
      ['indoor', 'The Lantern Drift', 'A rough silver mine bends out of sight behind one thick timber support. A lantern gilds the nearest spoil heap, and a short length of track vanishes into the cold blue rock beyond.'],
    ],
    'sci-fi': [
      ['indoor', 'Terminator Observatory', 'A curved bank of pressure windows opens onto the night side of a gas giant. Cyan instrument light picks out the nearest dark struts, and a thin ochre storm band curves beyond the glass.'],
      ['outdoor', 'Penumbral Array', 'Solar vanes rake across a crater rim in several staggered rows. Black boulders cut into the foreground while the low sun draws a silver edge along the remote habitat.'],
      ['indoor', 'Cold Bay Nine', 'A diamond of blue service light falls through a gantry onto an empty spacecraft berth. Hydraulic struts crisscross the near ceiling, and quieter strips of light mark the hangar doors in the distance.'],
    ],
    cyberpunk: [
      ['outdoor', 'Relay Rain Market', 'Sheets of rain turn an asphalt market into pools of pink and teal. Two tiers of covered walkways cross between the towers, with a dark awning cropped at the foreground and several bright stalls scattered deep below.'],
      ['indoor', 'The Old Metro Relay', 'An abandoned tiled platform curves away beneath three crowded bundles of conduit. A cyan utility strip catches the near wall, and a warm amber maintenance glow fades beyond the bend.'],
    ],
    'post-apocalyptic': [
      ['outdoor', 'The Dry Spillway', 'A cracked dam stands above a broad empty spillway. A bent guardrail hugs the near bank, salvaged roofs follow the bend of the concrete, and dust gathers into ochre billows under the distant dam.'],
      ['indoor', 'Raincatch Bunker', 'Salvaged metal funnels hang over cisterns in a cracked concrete shelter. Thin shafts of late light stripe the near grate and catch the hanging drops, while the rear tanks fall into olive shadow.'],
    ],
    steampunk: [
      ['indoor', 'Pendulum Boiler Hall', 'Three iron boilers occupy the side of a narrow brass gantry. Cold roof light outlines a plume of steam, and the nearest riveted supports cast long shadows across a floor of worn metal grids.'],
      ['outdoor', 'The Brass Lock', 'A stepped run of canal gates leads toward a squat foundry across the water. Winches and iron railings crowd the near quay, while amber steam breaks into ragged billows between the distant stacks.'],
    ],
    modern: [
      ['outdoor', 'The Underpass Gardens', 'Planters and low concrete steps fill a public square below an elevated road. Sunset reaches through the columns in staggered bands, illuminating wet leaves and the far glass facade through a thin veil of rain.'],
      ['indoor', 'Service Landing', 'A stairwell turns at a broad concrete landing above a dark lower flight. Window light grazes the metal rail and white paint, while a small green fixture lights pipes tucked beneath the stairs.'],
    ],
    noir: [
      ['outdoor', 'Crescent Dock Road', 'Wet pavement sweeps around an Art Deco warehouse toward a fogged dock. Light from three windows is broken up by the foreground ironwork, and the nearest puddles hold streaks of amber.'],
      ['indoor', 'The Empty Projection Booth', 'Tall equipment cabinets cast hard shadows across a checker-tiled booth. Light from a narrow projection slit catches the nearest cabinet in profile and turns the dust into a silver cone.'],
    ],
    nautical: [
      ['outdoor', 'Kestrel Quay', 'A broken stilt pier crosses green water toward uneven sail lofts. Coils of rope sit in shadow near the waterline, and low violet cloud banks part to light the far seawall.'],
      ['indoor', 'The Salt Loft', 'A slanted roof hangs close over a long plank workshop lined with folded sailcloth. Small portholes cut pale circles across the rear wall, and a hanging sail fills the left foreground with creased shadows.'],
    ],
    'cosmic-horror': [
      ['outdoor', 'The Inward Tide', 'Two crooked stone causeways twist toward opposite sides of the same drowned court. The tide threads between pale columns, and a low bank of cloud curls across the dark horizon in uneven arcs.'],
      ['indoor', 'The Listening Vault', 'A stairway skirts the edge of a deep dry well inside a lopsided stone vault. Narrow green light grazes the far lip, while rough overlapping blocks almost close off the near corners.'],
    ],
    'gothic-horror': [
      ['indoor', 'The Moth Belfry', 'A shallow staircase curves around the base of a great bell. Black beams close in above it, and blue moonlight comes through narrow tracery to illuminate torn ropes and the worn edges of the stairs.'],
      ['outdoor', 'The Black Orchard', 'Iron gates and twisted orchard branches frame a distant manor at the right edge of the hill. Fog spills between the rows in uneven folds. A few yellow windows prick through the far grey stone.'],
    ],
    solarpunk: [
      ['outdoor', 'The Terraces of Rainlight', 'Greenhouse terraces climb two sides of a broad valley, with yellow vines spilling over near irrigation channels. Sun glints off individual curved roofs as the ridge behind them softens into river mist.'],
      ['indoor', 'Rain Engine Atrium', 'A glazed atrium shelters tall water tanks set among fruit trees. Strips of afternoon sun cross the timber framework and pick out beads of water above the shaded planting beds.'],
    ],
    dieselpunk: [
      ['indoor', 'The Flywheel Shed', 'Large iron flywheels stand in shadow between strips of yellow overhead light. A wide steel catwalk cuts across the foreground, and oily white steam curls at uneven heights along the back wall.'],
      ['outdoor', 'Switchyard at First Light', 'A dense cluster of brick engine sheds stands across a fan of railway tracks. Black stacks rise at uneven intervals beyond them, lit along the edge where morning light catches the smoke.'],
    ],
    underwater: [
      ['outdoor', 'Kelp Window Trench', 'A coral arch rises from the left of a wide trench. Ribbons of kelp rise from foreground boulders, and pale blue caustics fade into the deep water around a small distant glass habitat.'],
      ['indoor', 'The Glass Pressure Lock', 'Round windows interrupt the curved wall of a submerged pressure lock. Turquoise light from the reef picks out the near steel ribs, while a bronze floor grate leads toward a dim hatch.'],
    ],
    prehistoric: [
      ['outdoor', 'The Hearth Stones', 'Low wattle lodges cluster beside a pale river under chalk cliffs. Smoke from several widely spaced hearths rolls in soft banks between the huts, framed by dark grasses near the water.'],
      ['indoor', 'The Flint Galleries', 'A deep limestone cave opens beyond two wet rock curtains. Low firelight breaks across chipped flint and red ochre handprints, with the tallest stone ribs thinning into blue shadow.'],
    ],
    'desert-fantasy': [
      ['outdoor', 'The Court of Long Shade', 'Adobe wind towers rise beyond a blue-tiled courtyard. Near columns cast diagonal shade across the paving, where a narrow reflecting basin catches glare from the bright desert sky.'],
      ['outdoor', 'The Dune Road to Azhar', 'A tiny cluster of ochre wind towers sits beyond a broad line of dunes. Broken masonry juts into the near sand, and amber bands of windblown dust drift across the distant road.'],
    ],
  };

  const genres = Object.keys(Expansion.PROFILES);
  const genreLabel = id => id === 'sci-fi' ? 'Sci-fi' : id.replace(/(^|-)(\w)/g, (_part, start, letter) => (start ? ' ' : '') + letter.toUpperCase());

  function buildRoom(genre, previousName) {
    if (!genres.includes(genre)) throw Error('Choose a genre to build a room.');
    const choices = scenes[genre].filter(([, name]) => name !== previousName);
    const [environment, name, description] = choices[Math.floor(Math.random() * choices.length)];
    return { name, description, environment, genre };
  }

  function targetFrom({ name = '', description, environment = 'auto', genre = '' } = {}) {
    if (typeof name !== 'string' || name.length > 120 || typeof description !== 'string' ||
        description.trim().length < 20 || description.length > 3500 || !['auto', 'indoor', 'outdoor'].includes(environment)) {
      throw Error('Enter a room description of 20–3500 characters and a name of up to 120 characters.');
    }
    if (genre !== '' && !genres.includes(genre)) throw Error('Choose a supported genre.');
    return { geoKey: '0,0,0', name: name.trim() || 'Untitled room', description: description.trim(),
      indoor: environment === 'auto' ? null : environment === 'indoor', biome: '', realm: null,
      ...(genre ? { visualGenre: genre } : {}) };
  }

  function planningPrompt(target, model, flags) {
    return ArtPrompt.prompt(target, { compact: model === 'holodek-1', framed: flags.ROOM_ART_COMPOSITION }) +
      ArtPrompt.catalogPrompt(target, flags.ART_CATALOG) +
      (flags.ARCHITECTURE_EXPANSION ? '\n' + ArtPrompt.architecturePrompt(target) : '');
  }

  return { genres, genreLabel, buildRoom, targetFrom, planningPrompt };
});
