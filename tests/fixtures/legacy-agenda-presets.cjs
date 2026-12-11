'use strict';
// RETIRED per-genre situation presets (agenda, witness, rival, cue names, clock and scarcity wording).
// They no longer exist in runtime code or prompts: the model writes this fiction fresh for every district, quest and job.
// They remain here only as TEST FIXTURES: they stand in for model-authored fiction and for the text an old save was played with.
const PRESETS = {
 "noir": {
  "genre": "noir",
  "proof": "noir",
  "artGenre": "noir",
  "pressure": "departure",
  "icon": "eye",
  "clock": "shift hours",
  "scarcity": {
   "name": "witness availability",
   "unit": "shift hours"
  },
  "cue": {
   "role": "barrier",
   "name": "Shuttered dispatch window"
  },
  "rival": "the route fixer",
  "agenda": {
   "brewing": "The route fixer is leaning on the dispatch desk to bury the missed handoff.",
   "pressing": "Fresh chalk marks on the dispatch shutter: the route fixer has been asking which witnesses are still on shift.",
   "missed": "The route fixer got to the shift witness first. The interview is gone; the paper trail is not.",
   "resolved": "The route fixer's chalk marks have been scrubbed from the shutter.",
   "last": "The dispatch shutter is chained and the route fixer's runner is already asking where the last witness lives."
  },
  "lost": "the shift witness stops giving interviews",
  "witness": {
   "pressing": "watching the clock and packing a shift bag",
   "missed": "off shift, coat on, refusing interviews",
   "last": "locking the desk drawer and watching the street"
  }
 },
 "solarpunk": {
  "genre": "solarpunk",
  "proof": "solarpunk",
  "artGenre": "solarpunk",
  "pressure": "drain",
  "icon": "drop",
  "clock": "reserve marks",
  "scarcity": {
   "name": "canopy reserve water",
   "unit": "reserve marks"
  },
  "cue": {
   "role": "basin",
   "name": "Canopy reserve basin"
  },
  "rival": "the upstream growers",
  "agenda": {
   "brewing": "The upstream growers have opened their own sluice; the reserve basin shows a falling high-water line.",
   "pressing": "A new high-water stain marks how far the reserve dropped since the last crossing.",
   "missed": "The reserve is dry and the upstream growers posted their own distribution notice.",
   "resolved": "The basin holds water again and the upstream notice has been taken down.",
   "last": "The reserve basin shows bare stone at its lowest mark and the upstream growers are measuring the gate."
  },
  "lost": "the reserve drains and the archived distribution schedule becomes necessary",
  "witness": {
   "pressing": "checking the seals on a spare repair part",
   "missed": "rationing water by the empty basin",
   "last": "carrying the last full jug to the shelter"
  }
 },
 "children-of-the-grave": {
  "genre": "children-of-the-grave",
  "proof": "vigil",
  "artGenre": "dark-fantasy",
  "pressure": "decay",
  "icon": "candle",
  "clock": "vigil candles",
  "scarcity": {
   "name": "consecrated vigil oil",
   "unit": "candles"
  },
  "cue": {
   "role": "altar",
   "name": "Vigil altar"
  },
  "rival": "the restless dead",
  "agenda": {
   "brewing": "Grave soil has been disturbed at the edge of the vigil ground.",
   "pressing": "Another candle has guttered and fresh claw marks score the vigil altar.",
   "missed": "The vigil is broken. The unburied walk the lanes, and only the written roll still holds their names.",
   "resolved": "The vigil candles burn steady and the disturbed graves are closed.",
   "last": "The last vigil candle sputters and the disturbed graves are weeping soil."
  },
  "lost": "the vigil breaks and the first audience closes",
  "witness": {
   "pressing": "keeping watch with a shortening candle",
   "missed": "barricaded indoors, refusing to speak of the vigil",
   "last": "praying over the last candle"
  }
 },
 "fantasy": {
  "genre": "fantasy",
  "proof": "witness",
  "artGenre": "fantasy",
  "pressure": "closure",
  "icon": "scroll",
  "clock": "oath candles",
  "scarcity": {
   "name": "signatory goodwill",
   "unit": "candles"
  },
  "cue": {
   "role": "altar",
   "name": "Oath altar"
  },
  "rival": "the rival claimant",
  "agenda": {
   "brewing": "The rival claimant has sent a herald to the oath court.",
   "pressing": "A rival seal now hangs beside the oath roll.",
   "missed": "The rival claimant has the first hearing; your case needs the countersigned roll.",
   "resolved": "The rival seal has been struck from the oath altar.",
   "last": "The rival seal is being pressed into the oath roll while the herald waits at the door."
  },
  "lost": "the first hearing goes to the rival claimant",
  "witness": {
   "pressing": "rehearsing testimony for the oath court",
   "missed": "sworn to silence by the rival claimant",
   "last": "rehearsing a last appeal under their breath"
  }
 },
 "dark-fantasy": {
  "genre": "dark-fantasy",
  "proof": "repair",
  "artGenre": "dark-fantasy",
  "pressure": "decay",
  "icon": "ward",
  "clock": "ward sigils",
  "scarcity": {
   "name": "ward charge",
   "unit": "sigils"
  },
  "cue": {
   "role": "barrier",
   "name": "Failing ward barrier"
  },
  "rival": "the thing beyond the ward",
  "agenda": {
   "brewing": "Frost creeps through a crack in the ward barrier.",
   "pressing": "Another sigil has gone dark; something tested the ward last night.",
   "missed": "The ward failed on the outer houses. Only the inventory can tell what survived.",
   "resolved": "The ward hums again and the frost has withdrawn.",
   "last": "The last sigil on the ward barrier flickers and frost has reached the doorstep."
  },
  "lost": "the ward fails on the outer houses",
  "witness": {
   "pressing": "chalking emergency sigils on the doorposts",
   "missed": "nursing a frostbitten hand, too shaken to talk",
   "last": "packing salt along the doorframe"
  }
 },
 "mythic": {
  "genre": "mythic",
  "proof": "witness",
  "artGenre": "mythic",
  "pressure": "closure",
  "icon": "hearth",
  "clock": "hearth embers",
  "scarcity": {
   "name": "guest-right",
   "unit": "embers"
  },
  "cue": {
   "role": "altar",
   "name": "Hearth altar"
  },
  "rival": "the offended house",
  "agenda": {
   "brewing": "The offended house has stopped sending its guests to the hearth.",
   "pressing": "An ember has gone grey; the offended house is gathering its kin.",
   "missed": "The assembly met without you. Only the pledge tablet can reopen the claim.",
   "resolved": "Both houses share the hearth again.",
   "last": "The hearth is down to one live ember and the offended house's kin stand at the gate."
  },
  "lost": "the assembly meets without you",
  "witness": {
   "pressing": "tending a dimming hearth and watching the road",
   "missed": "gone to the offended house, hearth cold",
   "last": "feeding the last ember with kindling"
  }
 },
 "sci-fi": {
  "genre": "sci-fi",
  "proof": "control",
  "artGenre": "sci-fi",
  "pressure": "drain",
  "icon": "cell",
  "clock": "reserve cells",
  "scarcity": {
   "name": "station reserve power",
   "unit": "cells"
  },
  "cue": {
   "role": "device",
   "name": "Reserve regulator"
  },
  "rival": "the automated load shedder",
  "agenda": {
   "brewing": "The load shedder has flagged this section for power cuts.",
   "pressing": "Another reserve cell has gone red on the regulator.",
   "missed": "The load shedder cut the section. Restoring it needs the telemetry countersign.",
   "resolved": "The regulator reads green and the shed order is cancelled.",
   "last": "The regulator is on its last green cell and the load shedder has queued the cut."
  },
  "lost": "the load shedder cuts the section",
  "witness": {
   "pressing": "rerouting a handheld through emergency power",
   "missed": "sleeping in a cold berth after the power cut",
   "last": "taping a bypass over the panel"
  }
 },
 "cyberpunk": {
  "genre": "cyberpunk",
  "proof": "witness",
  "artGenre": "cyberpunk",
  "pressure": "closure",
  "icon": "key",
  "clock": "audit windows",
  "scarcity": {
   "name": "clean identity records",
   "unit": "audit windows"
  },
  "cue": {
   "role": "communication",
   "name": "Identity terminal"
  },
  "rival": "the record broker",
  "agenda": {
   "brewing": "The record broker is bidding on the disputed identity.",
   "pressing": "The identity terminal shows a new ownership claim from a shell account.",
   "missed": "The broker sold the record. Proof now has to come from the audit and its countersign.",
   "resolved": "The broker's claim has been voided on the terminal.",
   "last": "The terminal flashes a final bid on the identity and the broker has stopped bidding up."
  },
  "lost": "the record broker sells the disputed identity",
  "witness": {
   "pressing": "wiping their trail and watching the door",
   "missed": "gone dark; their handle no longer answers",
   "last": "burning old accounts and eyeing the exit"
  }
 },
 "post-apocalyptic": {
  "genre": "post-apocalyptic",
  "proof": "repair",
  "artGenre": "post-apocalyptic",
  "pressure": "drain",
  "icon": "ration",
  "clock": "ration tallies",
  "scarcity": {
   "name": "salvage rations",
   "unit": "tallies"
  },
  "cue": {
   "role": "storage",
   "name": "Salvage locker"
  },
  "rival": "the scavenger crew",
  "agenda": {
   "brewing": "A scavenger crew has been counting the salvage locker.",
   "pressing": "The locker chain has been cut and re-tied; another tally is gone.",
   "missed": "The scavengers stripped the locker. The manifest is the only record of what was owed.",
   "resolved": "The locker is chained and the scavenger mark painted over.",
   "last": "The locker chain hangs by one link and the scavenger crew is on the next ridge."
  },
  "lost": "the scavenger crew strips the locker",
  "witness": {
   "pressing": "guarding the last crates with a pipe",
   "missed": "nursing a bruise beside the empty locker",
   "last": "dragging crates toward the cellar"
  }
 },
 "steampunk": {
  "genre": "steampunk",
  "proof": "control",
  "artGenre": "steampunk",
  "pressure": "drain",
  "icon": "gear",
  "clock": "pressure ticks",
  "scarcity": {
   "name": "main pressure",
   "unit": "ticks"
  },
  "cue": {
   "role": "device",
   "name": "Pressure governor"
  },
  "rival": "the mill syndicate",
  "agenda": {
   "brewing": "The mill syndicate has tapped the main upstream.",
   "pressing": "The governor needle dropped another tick and a syndicate valve tag hangs on the line.",
   "missed": "The main is idle. The governor diagram and its countersign are needed to restart it.",
   "resolved": "The governor needle is steady and the syndicate tag is gone.",
   "last": "The governor needle trembles near the red and the syndicate's foreman is at the valve house."
  },
  "lost": "the pressure main goes idle",
  "witness": {
   "pressing": "bleeding a valve by hand",
   "missed": "sitting by the cold boiler with a ruined gauge",
   "last": "wiping soot from a failing gauge"
  }
 },
 "western": {
  "genre": "western",
  "proof": "survey",
  "artGenre": "western",
  "pressure": "closure",
  "icon": "sun",
  "clock": "daylight hours",
  "scarcity": {
   "name": "safe daylight on the trail",
   "unit": "hours"
  },
  "cue": {
   "role": "barrier",
   "name": "Crossing gate"
  },
  "rival": "the cattle outfit",
  "agenda": {
   "brewing": "The cattle outfit has posted riders at the crossing.",
   "pressing": "Fresh hoof prints and a new padlock on the crossing gate.",
   "missed": "The outfit holds the crossing. Only the survey and countersign can contest it.",
   "resolved": "The padlock is off the crossing gate.",
   "last": "The padlock on the crossing gate is the newest thing in town and the outfit's riders are in the saddle."
  },
  "lost": "the cattle outfit takes the crossing",
  "witness": {
   "pressing": "saddling up before the light goes",
   "missed": "rode out at dusk; the trail is cold",
   "last": "tying down a saddle bag"
  }
 },
 "modern": {
  "genre": "modern",
  "proof": "witness",
  "artGenre": "modern",
  "pressure": "drain",
  "icon": "crate",
  "clock": "intake hours",
  "scarcity": {
   "name": "relief supplies",
   "unit": "intake hours"
  },
  "cue": {
   "role": "storage",
   "name": "Relief pallet"
  },
  "rival": "the resale ring",
  "agenda": {
   "brewing": "Relief boxes are showing up for resale two streets over.",
   "pressing": "Another pallet layer is gone and the intake sheet has a torn page.",
   "missed": "The consignment is scattered. The intake register is the remaining proof.",
   "resolved": "The pallet is restocked and the resale listings are down.",
   "last": "The pallet is nearly bare and the resale ring's van is idling outside."
  },
  "lost": "the consignment is resold",
  "witness": {
   "pressing": "photographing the loading dock",
   "missed": "stopped answering after a warning call",
   "last": "counting the last boxes twice"
  }
 },
 "nautical": {
  "genre": "nautical",
  "proof": "survey",
  "artGenre": "nautical",
  "pressure": "drift",
  "icon": "wave",
  "clock": "tide marks",
  "scarcity": {
   "name": "navigable tide",
   "unit": "tide marks"
  },
  "cue": {
   "role": "barrier",
   "name": "Harbor boom"
  },
  "rival": "the harbor master's favourite",
  "agenda": {
   "brewing": "The boom is half-closed and a favoured ship waits at the mouth.",
   "pressing": "The tide line dropped another mark on the harbor wall.",
   "missed": "The tide turned and the favoured ship took the berth. The pilotage chart can still win the next one.",
   "resolved": "The boom is open and the berth list is posted fairly.",
   "last": "The boom is nearly closed and the favoured ship is already under tow."
  },
  "lost": "the tide turns and the berth is taken",
  "witness": {
   "pressing": "reading the tide tables by lamplight",
   "missed": "shipped out on the ebb",
   "last": "checking the tide table again"
  }
 },
 "cosmic-horror": {
  "genre": "cosmic-horror",
  "proof": "survey",
  "artGenre": "cosmic-horror",
  "pressure": "surge",
  "icon": "star",
  "clock": "quiet nights",
  "scarcity": {
   "name": "clear observation nights",
   "unit": "nights"
  },
  "cue": {
   "role": "research",
   "name": "Observation desk"
  },
  "rival": "the thing in the sightings",
  "agenda": {
   "brewing": "Ink has run on the observation log where the sightings overlap.",
   "pressing": "Another night lost; the desk lamp flickers when the log is opened.",
   "missed": "The sky no longer matches either sighting. Only the independent survey still agrees with itself.",
   "resolved": "The log is sealed and the desk is quiet.",
   "last": "The log has bled through three pages and the desk lamp will not stay lit."
  },
  "lost": "the sky stops matching the sightings",
  "witness": {
   "pressing": "redrawing the same star chart over and over",
   "missed": "staring at a blank wall, unwilling to look up",
   "last": "refusing to look toward the window"
  }
 },
 "gothic-horror": {
  "genre": "gothic-horror",
  "proof": "witness",
  "artGenre": "gothic-horror",
  "pressure": "closure",
  "icon": "book",
  "clock": "probate days",
  "scarcity": {
   "name": "estate standing",
   "unit": "days"
  },
  "cue": {
   "role": "bookshelf",
   "name": "Estate archive"
  },
  "rival": "the distant cousin",
  "agenda": {
   "brewing": "The distant cousin has hired a probate clerk.",
   "pressing": "Pages are missing from the estate archive and the cousin's carriage was seen at night.",
   "missed": "Probate opened without you. The inventory and countersign are the only remaining claim.",
   "resolved": "The archive is locked and the cousin's clerk dismissed.",
   "last": "The cousin's clerk is copying the last inventory sheet in the hallway."
  },
  "lost": "probate opens without your claim",
  "witness": {
   "pressing": "hiding letters in the lining of a coat",
   "missed": "dismissed from the house; their room is empty",
   "last": "burning a letter in the grate"
  }
 },
 "dieselpunk": {
  "genre": "dieselpunk",
  "proof": "control",
  "artGenre": "dieselpunk",
  "pressure": "drain",
  "icon": "bolt",
  "clock": "convoy hours",
  "scarcity": {
   "name": "convoy fuel",
   "unit": "hours"
  },
  "cue": {
   "role": "communication",
   "name": "Signal set"
  },
  "rival": "the rival dispatcher",
  "agenda": {
   "brewing": "Two convoy orders crossed on the signal set.",
   "pressing": "The fuel board dropped another hour and a counterfeit order came through.",
   "missed": "The convoy left on the false order. The signal log and countersign can reroute the next.",
   "resolved": "The signal set carries one confirmed order.",
   "last": "A second counterfeit order has arrived and the convoy is revving in the yard."
  },
  "lost": "the convoy leaves on the false order",
  "witness": {
   "pressing": "copying orders onto a hidden pad",
   "missed": "reassigned to the outbound convoy",
   "last": "checking the fuel gauge in silence"
  }
 },
 "underwater": {
  "genre": "underwater",
  "proof": "control",
  "artGenre": "underwater",
  "pressure": "drain",
  "icon": "bubble",
  "clock": "air reserve",
  "scarcity": {
   "name": "breathable air",
   "unit": "reserve marks"
  },
  "cue": {
   "role": "device",
   "name": "Pressure lock"
  },
  "rival": "the creeping leak",
  "agenda": {
   "brewing": "Condensation beads on the pressure lock seals.",
   "pressing": "The lock gauge dropped another mark; water weeps along the seam.",
   "missed": "The outer ring was sealed off. The pressure chart and countersign are needed to reopen it.",
   "resolved": "The seals are dry and the gauge holds.",
   "last": "The lock gauge is near the bottom of its dial and the seam weeps steadily."
  },
  "lost": "the outer ring is sealed off",
  "witness": {
   "pressing": "patching a seam with a shaking hand",
   "missed": "evacuated to the core ring",
   "last": "sealing the seam with resin"
  }
 },
 "prehistoric": {
  "genre": "prehistoric",
  "proof": "survey",
  "artGenre": "prehistoric",
  "pressure": "closure",
  "icon": "moon",
  "clock": "moon marks",
  "scarcity": {
   "name": "passable season",
   "unit": "moons"
  },
  "cue": {
   "role": "display",
   "name": "Carved marker post"
  },
  "rival": "the neighbouring band",
  "agenda": {
   "brewing": "The neighbouring band has cut their own marks on the passage trees.",
   "pressing": "Another moon mark is scored and the band's fires are closer.",
   "missed": "The season turned and the band holds the pass. The carved marks still prove the old route.",
   "resolved": "Both bands' marks now share the passage post.",
   "last": "The neighbouring band's fires are across the river and the marks on the post are almost covered."
  },
  "lost": "the season turns and the pass is held",
  "witness": {
   "pressing": "reading the sky for the turning season",
   "missed": "gone with the herd to the far valley",
   "last": "binding bundles for the move"
  }
 },
 "desert-fantasy": {
  "genre": "desert-fantasy",
  "proof": "survey",
  "artGenre": "desert-fantasy",
  "pressure": "drain",
  "icon": "flask",
  "clock": "water skins",
  "scarcity": {
   "name": "water",
   "unit": "skins"
  },
  "cue": {
   "role": "basin",
   "name": "Caravan cistern"
  },
  "rival": "the dune raiders",
  "agenda": {
   "brewing": "Raider sign is scratched into the cistern rim.",
   "pressing": "The cistern sank another skin and raider tracks circle the well.",
   "missed": "The raiders drained the cistern. The star bearings still point to another well.",
   "resolved": "The cistern is covered and the raider sign scoured off.",
   "last": "The cistern is down to mud and the raiders' riders are watching the well."
  },
  "lost": "the raiders drain the cistern",
  "witness": {
   "pressing": "filling skins before nightfall",
   "missed": "left with the last caravan",
   "last": "guarding the last skin of water"
  }
 }
};
const TRACE = { departure: 'fresh chalk on the doorframe and a torn page from the shift roster', drain: 'a valve wheel turned past its mark and left dripping', decay: 'snuffed wicks and a smear of cold wax on the floor', closure: 'a new notice nailed over the old one', drift: 'scuffed tracks that lead the wrong way', surge: 'scorch marks where a seal was tested' };
// What a model would write for a district, in the shape districtFiction.js asks for, built from a retired preset.
function fiction(genre) {
  const p = PRESETS[genre];
  return { cueName: p.cue.name, noticeName: p.rival + ' notice', rivalName: p.rival, rivalTrace: TRACE[p.pressure], lost: p.lost, clockLabel: p.clock,
    scarcityName: p.scarcity.name, scarcityUnit: p.scarcity.unit,
    agenda: { brewing: p.agenda.brewing, pressing: p.agenda.pressing, last: p.agenda.last, missed: p.agenda.missed, resolved: p.agenda.resolved },
    witness: { worried: 'worried about ' + p.scarcity.name, pressing: p.witness.pressing, last: p.witness.last, missed: p.witness.missed } };
}
module.exports = { PRESETS, TRACE, fiction };
