(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PortraitSamples = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';
  return [
    { name: 'Briarwatch Overlook', genre: 'fantasy', environment: 'outdoor',
      description: 'From a broken field wall, a crooked road drops into a green valley. A small castle sits well off to the left on a distant ridge, its slate roofs catching the last peach light between banks of cloud.' },
    { name: 'The Low Lantern Mill', genre: 'fantasy', environment: 'indoor',
      description: 'Rain glints through the slats of a cramped timber mill. A flour-dusted beam crosses the foreground, and two stone millwheels are wedged against an angled wall. A low amber lantern throws stripes across the scuffed plank floor.' },
    { name: 'Terminator Observatory', genre: 'sci-fi', environment: 'indoor',
      description: 'A curved bank of pressure windows opens onto the night side of a gas giant. Cyan instrument light picks out the nearest dark struts, and a thin ochre storm band curves beyond the glass.' },
  ];
});
