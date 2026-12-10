# District pressure

For a new Option 4 world with Noir or Solarpunk as its primary genre, enable `HOLODEK_DISTRICT_PRESSURE=1`. The existing living-region system must be enabled. Solarpunk selection and its expanded art kit use `HOLODEK_GENRE_EXPANSION=1`. The situation starts at the first reachable community with both residents and a reserved regional route. A save made before district authoring keeps its original region.

| At the table | Noir | Solarpunk |
| --- | --- | --- |
| Before leaving | Read the district board and ask the named witness about the missed dispatch. | Read the board for the control, the commissioned part and the competing services. |
| Short route | A successful crossing or disarm at the marked hazard verifies the route tally. A failed approach spoils that lead. | Work the installed control. A verified partial setting can buy one crossing. |
| Other route | Read the dispatch tally and signed shift copy in the archive. The copy survives the loss of the interview. | Complete the resident’s repair delivery. Both the reward receipt and the physically restored communal fixture must exist. |
| Cost of delay | The third committed crossing closes the shift interview and damages the shift window. | The depleted reserve requires the archived distribution schedule before either service can reopen. |
| Decision | At the board, report the dispatch to the night shelter or dispatch office. | Route water to the cooling shelter or growers exchange. Completing both repairs can supply the second branch later. |
| On return | The register, furniture and eligible operator identify the selected service. | The service and its register survive save/load. The first allocation remains in history after both open. |

A present operator can offer an existing paid lodging or local commission transaction. A commission requires an eligible destination. An absent operator leaves a public register with the resident’s regional objective. Placement respects protected cells and reachability. When an extra furnishing cannot fit, the existing board carries the filing.

The journal uses host discovery receipts with the run, witnesses, revision, and source evidence. The ledger charges linked host room arrivals after the warning. A local bypass can avoid the hazard roll, while the extra return crossings can still cost the early audience. Reading a record requires proximity. Helpers can build rooms and the host reapplies district geometry at publication.

## Children of the Grave and the other genres

Enable both `HOLODEK_DISTRICT_PRESSURE=1` and `HOLODEK_DISTRICT_COMPACTS=1` before generating the region. Expanded genres use the existing genre expansion flag. A primary genre selects the situation in a blend. The second flag adds the following situations to the same regional route. The original CotG storyline and opening continue through their existing entry points.

| Campaign | Dispute and required record | Decisive leverage | Refuge or work desk |
| --- | --- | --- | --- |
| Children of the Grave | Broken vigil, roll of the unburied | A witness or signed deposition **and** a repaired ward or verified control. Pledge before departing to gain a crossing. Breaking the pledge withholds the new personal service. | Vigil refuge or sexton chapter |
| Fantasy | Disputed oath, oath roll | Witness or signed deposition | Pilgrim hostel or oath court |
| Dark Fantasy | Failing ward, ward inventory | Repair delivery, or control with countersign | Warded refuge or ward keepers |
| Mythic | Hospitality claim, pledge tablet | Witness or signed deposition | Guest hearth or assembly of hosts |
| Sci-Fi | Station reserve, telemetry log | Control, or repair delivery with countersign | Recovery berth or systems desk |
| Cyberpunk | Identity dispute, identity audit | Witness or signed deposition | Private shelter or identity clinic |
| Post-Apocalyptic | Salvage allotment, salvage manifest | Repair delivery, or control with countersign | Relay camp or salvage exchange |
| Steampunk | Idle pressure main, governor diagram | Control, or repair delivery with countersign | Boiler hostel or fitters guild |
| Western | Contested crossing, crossing tally | Marked crossing or independent survey | Trail hostel or crossing office |
| Modern | Missing relief consignment, intake register | Witness or signed deposition | Relief hostel or neighborhood office |
| Nautical | Harbor closure, pilotage chart | Marked crossing or independent survey | Storm berth or pilots office |
| Cosmic Horror | Incompatible sightings, observation log | Marked crossing or independent survey | Quiet refuge or observatory desk |
| Gothic Horror | Disputed inheritance, estate inventory | Witness or signed deposition | Almshouse or probate desk |
| Dieselpunk | Conflicting convoy orders, signal log | Control, or repair delivery with countersign | Convoy hostel or dispatch bureau |
| Underwater | Habitat pressure loss, pressure chart | Control, or repair delivery with countersign | Dry refuge or habitat works |
| Prehistoric | Seasonal passage, carved trail marks | Marked crossing or independent survey | Winter shelter or gathering circle |
| Desert Fantasy | Lost caravan bearings, star bearings | Marked crossing or independent survey | Guest court or caravan exchange |

Read the named record at the first stop. A missed audience also requires a countersign from the archive. At the board use `support <desk>` or `give priority to <desk>`. In the vigil, use `pledge the vigil to <desk>` before the first crossing. A conscious companion with a previously authored stake in the community can voice it at the board, once. Tests run both late decisions from one save in each row, validate the named desk and native art shape after restore, and verify the source receipt. Witness, survey, control and repair are shared mechanics. The initial living-region roles, available venue transactions and physical controls bound the range of outcomes.

## Verification

The focused suite exercises the two decisions from restored checkpoints, two seeds, a Solarpunk/Noir blend, a completed delivery, late recovery, an impossible target, stale helper writes, and replay after a lost broadcast. The normal Retort command path produced a priority decision in 16–24 ms in isolated tests with zero model calls. Those times exclude browser transport and rendering.

Isolated Chrome on port 3001 exercised the Option 4 picker, master generation, and character creation with the mock provider. The four branch outcomes were also rendered from serialized fixture campaigns with the production WebGL renderer. These checks exercise different parts of the game. They do not establish four uninterrupted player-driven campaigns, a paid-provider run, or a complete three-community tour. The archived living-outcomes slot 02 passed checksum validation and import with the flag off. The pre-change full suite had 43 failures, including CotG opening tests.

A second Chrome trial loaded prepared, checksummed slots through the real save service, submitted decisions through `/processInput7`, wrote a new slot, reloaded it and replayed the action. The first Noir and Solarpunk choices each spent two crossings and committed `lrf:6`. Both late choices spent three and committed `lrf:7`. Keeping and breaking the vigil pledge each spent two crossings and committed `lrf:8` in separate branches of the same save. Each return preserved the chosen fixture and receipt. These six decisions took 22–57 ms including local HTTP transport with zero model calls. Receipt numbers are scoped to their runs.

With the genre kit enabled, the renderer drew all eight fixture states from reloaded room geometry. Removing and restoring the inspected furnishing changed between 60 and 1,627 pixels in the 192 × 144 viewport. The shift closure and reserve rubble have distinct silhouettes. The dispatch desk was the least visible in the unlit test room. See the [eight scene captures](../.retort-data/astra-compacts/browser/scene-comparison.png) and [branch receipts](../.retort-data/astra-compacts/browser/settlements.json) in this local release.

The allocation sample used 150 warm-up frames followed by 240 rendered frames and 3,840 walkability probes. V8 recorded 364,581 samples, dominated by the existing renderer’s frame construction and nearby-cell traversal. The district code runs during generation, committed events, command handling and journal projection. No frame, collision or traversal implementation was changed. Whole-engine zero allocation remains unverified.

Fresh character creation also exposed a legacy prop lookup that could index a sprite catalog with a fractional reroll seed. The review now selects an integer slot and a regression test renders the resulting sprite twice. The local playtest provider recognizes character sheets followed by world art direction during review.

