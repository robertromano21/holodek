# District pressure

**Defaults (December 2026).** `DISTRICT_PRESSURE`, `DISTRICT_COMPACTS`, `DISTRICT_AGENDA`, `DISTRICT_RIVAL`, `PRESSURE_CONSTRAINTS`, `NPC_MEMORY` and `DISTRICT_SITUATIONS` are on by default in `retort/worldFlags.js`. Turn any of them off with its environment override, for example `HOLODEK_DISTRICT_SITUATIONS=0`. `GENRE_EXPANSION` is still off by default, so genres other than Noir and Solarpunk still need `HOLODEK_GENRE_EXPANSION=1`. The server reads the flags and serves them to the client through `/world1-flags`, so a running server only uses the new defaults after it restarts. The "enable" wording in the older sections below describes the opt-in period.

For a new Option 4 world, enable `HOLODEK_DISTRICT_PRESSURE=1` with the living-region system (`HOLODEK_LIVING_REGION=1`). Noir and Solarpunk can run it alone; every other genre also needs `HOLODEK_DISTRICT_COMPACTS=1` (and `HOLODEK_GENRE_EXPANSION=1` for expanded genres). The district starts at the first reachable community with both residents and a reserved regional route. A save made before district authoring keeps its original region.

## Every district is authored by the model (`retort/districtPlan.js`)

There are no ready-made situations. The fixed Noir dispatch, the Solarpunk reserve water and the 17 genre compacts (Children of the Grave, Fantasy, Western and the rest) were removed from runtime code and from every prompt; their text lives only in `tests/fixtures/legacy-district-plans.cjs`, where it stands in for model output.

What stays in the engine is the mechanical plan structure, as enums and host rules:

| Engine (enum / host rule) | Values |
| --- | --- |
| proof (how the decisive evidence is earned) | witness, survey, repair, control, vigil, dispatch, supply |
| proofs available | dispatch and supply; all seven with `DISTRICT_COMPACTS` |
| stages and routes | the short route through the marked hazard, the longer records route, the third committed crossing closing the early audience, the late decision with countersign, recovery |
| command names (host-owned slots) | record, refuge, desk, testimony, survey, countersign, closure |

The model writes everything the player reads, as structured fields through a retort request: the issue in dispute, every record, the refuge and the work desk, the testimony and survey, the countersign, the closure and its text, the decision window and the late ending, the route mark, the lead a miss leaves, the topics a resident will discuss and the board actions (`report the dispatch to`, `route water to`, or anything the fiction needs). The checker returns precise per-field messages (proof not in the enum, blank or punctuated names, a name that starts with "the", a reserved command word, two things with the same name, an action that does not end with "to", ties that point at nothing) through the normal retry path; recent plans (`data/recent-district-plans.json`) are passed as "avoid repeating" and exact repeats are rejected. After the retries the authoring job fails with `DISTRICT_PLAN_FAILED`: the district stays inactive, a visible notice says "District unavailable: … Type "retry living region" to try again." There is no fallback, no preset and no length cap.

Authoring runs as a living-region background job (`retort/districtAuthoring.js`, key `<run>:district`); with `DISTRICT_AGENDA` on, the district fiction is authored in the same job right after the plan. Players use the authored names: `support <desk>`, `give priority to <desk>`, each authored action, `pledge the vigil to <desk>` for a vigil, `ask <resident> about <topic>`, `read <record>`.

**Old saves.** A district saved before authored plans has no `plan`. On load, `District.migrate()` reads what the save already shows (the engraved board, records, copy, tally and marker inscriptions and the warning journal fact), keeps those names and that text fixed, maps the old genre to its proof type (mechanics only, no text), and queues authoring for the remaining fields with the kept names given to the model as "keep it exactly". Engraved room text is never rewritten (`read` prefers the inscription in the saved room), and progress such as crossings spent is untouched. Only new districts are authored from scratch.

## Campaign context (`retort/campaignContext.js`)

District plans, district fiction and quest/job pressures are composed with the real campaign as input, rendered as data (never instructions) with no truncation: the genre and world lore, the party, the current quest and its boss (labelled "owned by the quest system; you may reference it, never change it"), side quests and jobs, known residents and NPCs with their attitudes and what they remember (`npcMemory`), open leads left by earlier misses, settled districts and lasting changes, current pressures, and the journal's ledger facts. The model is asked to tie each new pressure in through `ties` (`escalates-thread`, `pays-off-lead`, `involves-npc`, `follows-quest`, `builds-on-change`), each pointing at a reference id from the context; when threads exist at least one tie is required. A tie that pays off a lead marks the lead followed. Leads, settlements and lasting changes are stored at `db['0,0,0'].campaignThreads`, across runs. Quest authority stays with the quest system: nothing here rewrites, completes, replaces or moves a quest.

## Verification

The focused suite exercises the two decisions from restored checkpoints, two seeds, a Solarpunk/Noir blend, a completed delivery, late recovery, an impossible target, stale helper writes, and replay after a lost broadcast. The normal Retort command path produced a priority decision in 16–24 ms in isolated tests with zero model calls. Those times exclude browser transport and rendering.

Isolated Chrome on port 3001 exercised the Option 4 picker, master generation, and character creation with the mock provider. The four branch outcomes were also rendered from serialized fixture campaigns with the production WebGL renderer. These checks exercise different parts of the game. They do not establish four uninterrupted player-driven campaigns, a paid-provider run, or a complete three-community tour. The archived living-outcomes slot 02 passed checksum validation and import with the flag off. The pre-change full suite had 43 failures, including CotG opening tests.

A second Chrome trial loaded prepared, checksummed slots through the real save service, submitted decisions through `/processInput7`, wrote a new slot, reloaded it and replayed the action. The first Noir and Solarpunk choices each spent two crossings and committed `lrf:6`. Both late choices spent three and committed `lrf:7`. Keeping and breaking the vigil pledge each spent two crossings and committed `lrf:8` in separate branches of the same save. Each return preserved the chosen fixture and receipt. These six decisions took 22–57 ms including local HTTP transport with zero model calls. Receipt numbers are scoped to their runs.

With the genre kit enabled, the renderer drew all eight fixture states from reloaded room geometry. Removing and restoring the inspected furnishing changed between 60 and 1,627 pixels in the 192 × 144 viewport. The shift closure and reserve rubble have distinct silhouettes. The dispatch desk was the least visible in the unlit test room. See the [eight scene captures](../.retort-data/astra-compacts/browser/scene-comparison.png) and [branch receipts](../.retort-data/astra-compacts/browser/settlements.json) in this local release.

The allocation sample used 150 warm-up frames followed by 240 rendered frames and 3,840 walkability probes. V8 recorded 364,581 samples, dominated by the existing renderer’s frame construction and nearby-cell traversal. The district code runs during generation, committed events, command handling and journal projection. No frame, collision or traversal implementation was changed. Whole-engine zero allocation remains unverified.

Fresh character creation also exposed a legacy prop lookup that could index a sprite catalog with a fractional reroll seed. The review now selects an integer slot and a regression test renders the resulting sprite twice. The local playtest provider recognizes character sheets followed by world art direction during review.


## District agenda (journal-only clock, model-written fiction, downtime)

Enable `HOLODEK_DISTRICT_AGENDA=1` together with `HOLODEK_DISTRICT_PRESSURE=1` (and `HOLODEK_DISTRICT_COMPACTS=1` plus `HOLODEK_GENRE_EXPANSION=1` for the other genres). Off by default; with it off, district pressure behaves exactly as described above. Code: `retort/districtAgenda.js` (stage logic and graphic profiles), `retort/districtFiction.js` (the model's fiction), `assets/districtAgendaArt.js` (journal pixel icons and gauge).

**No presets.** The per-genre situations (Noir's witness and dispatch, Solarpunk's reserve water, Western's crossing and the other 16), their rivals, agenda and witness lines, clock and scarcity wording were removed from runtime code and from every prompt. `PROFILES` now holds only graphics per genre kit: proof type, art genre, pressure type, journal icon, and the kit role the situation's own object is drawn with. The fiction (object name, notice name, antagonist and its trace, what is lost, clock and scarcity words, an agenda line per stage, the first resident's activity per stage) is written fresh by the model for every district through `districtFiction.js`, validated, checked against recent districts, and saved at `district.agenda.fiction`. With the agenda on, `DistrictPressure.guidance()` no longer supplies a situation either. The retired presets live only in `tests/fixtures/legacy-agenda-presets.cjs`, where they stand in for model output.

**Old saves.** Saves made with the agenda layer hold no preset text (it was derived at runtime), so they load unchanged: the layer simply stays silent (no agenda lines, no invented rival, plain journal words) until fiction is attached with `Agenda.setFiction()`. Saved clock lamp fixtures (`district-clock-*`) are removed from the room the next time the scene is applied. Districts authored before the flag keep the situation text they were saved with.

**The countdown lives only in the adventurers' journal** (pixel icon and gauge, below the quest, route and contract sections). There is no main-screen HUD, no lamp fixtures, and no count in any hover text or chat line. The world shows it through story: the model's stage lines as room narration and posted notices, resident activity changes, shop prices rising on the drained good, the quest boss (or the model's antagonist) leaving signs, and the situation's own object straining and giving way.

| Stage | Derived from | What the world shows | Journal |
| --- | --- | --- | --- |
| brewing / warned | shift open, nothing spent | the opening line, the object strained, a notice posted | count and stage |
| pressing | a committed step spent | a new notice, the first resident's activity changes | count and stage |
| last | one step left | the "last" line, residents brace, prices already up | count and stage |
| missed | the final step spent | the object gives way, activity shows the loss, a lead remains | outcome and lead |
| resolved / recovered / settled | decision made | the object restored, notices torn down, the chosen operator runs the service | outcome |

Commands at the district board: `spend downtime` (exact phrase only) spends one step as a named host event (ledger `cause: downtime`). `check the clock` answers in fiction. `read agenda notice` and `read route cost notice` read the posted signs. Free-text claims do not move anything. Paid lodging is downtime too (`cause: lodging`).

Saves: the only added field is the optional `livingRegion.district.agenda` (`seen`, `downtime`, `fiction`). Preview: `node tools/preview/district-agenda-sheet.cjs` (graphics only). Tests: `node --test tests/district-agenda.test.cjs tests/pressure-constraints.test.cjs`.

### Pressure constraints (quests and jobs; flag `PRESSURE_CONSTRAINTS`)

Every pressure on a quest or job is composed by the model from scratch, each time, using retort enum axes as mechanical building blocks (never whole recipes). Files: `retort/pressureCatalog.js` (axes and per-value descriptions), `retort/pressureComposition.js` (schema, compatibility checker, anti-repeat history, authoring call), `retort/pressureConstraints.js` (host mechanics).

| Axis | Values |
| --- | --- |
| kind | time, heat, supplies, trust, secrecy, loyalty, exposure, debt, evidence, territory, fatigue |
| source | antagonist, faction, environment, client, community, party |
| advancers (committed host events) | travel, rest, downtime, spending, failed-check, noise (combat starts), npc-talk (talking to a named resident) |
| pushbacks (events that ease it) | travel, rest, downtime, spending, npc-talk |
| length / shape | 3 to 6 steps; steady, accelerating, bursts, stalling |
| reveals | narration, npc-behaviour, prices, rumour, object-change |
| consequence (fail-forward) | harder-terms, new-obstacle, lead-only, cost-rise, soured-contact, lost-ally, boss-gains-ground, reduced-reward, damaged-goods |
| link to a second constraint | none, feeds, trade-off |
| per subject | fulfillment (delivery, escort, rescue, retrieval, boss-agenda, rival-bid, open-ended), reaction (ignores, punishes-failure, punishes-haste, rewards-patience) |

The model also writes all fiction as structured fields: a title, the situation, a sign and a resident line for each of early, mid, late and missed, and the lead that survives a miss. A quest or job takes zero, one or two constraints; zero (and fulfillment open-ended) is right whenever urgency does not fit the fiction. The compatibility checker rejects incoherent builds through the normal retry path with a per-field message that says what to change: a kind advanced by an event it cannot be (supplies advanced by a counter it also uses to ease), heat or territory with no opponent, boss-agenda without a boss, reduced-reward on a quest, bursts shorter than four steps, prices as a reveal without goods, and so on. Exact repeats of recent builds (history in `data/recent-pressure-compositions.json`, 24 entries, passed to the model as "avoid repeating these") are rejected the same way, and when the retries are spent `author()` throws `PRESSURE_COMPOSITION_FAILED`; there is no fallback and no preset. Nothing in the schemas, prompts or code caps the length of the model's text.

Host mechanics: a constraint advances only on `travel` (room arrival), `rest` (paid lodging), `downtime`, `spending` (a shop purchase), `failed-check` (a failed hazard approach), `noise` (a fight breaks out) and `npc-talk` (the party talks to a named resident). Each stage change emits the model's sign line; residents' lines and rumours persist while the stage holds; prices rise (ordinary stock only, never quest, mission or boss-key items). A miss records the consequence and its lead; a missed job pays less (never zero) when its consequence says so. The journal shows counts only for entries that have a clock, under the quest's or job's own entry. Saved at `db['0,0,0'].pressureConstraints`.

**Live wiring.** With `LIVING_REGION` and `PRESSURE_CONSTRAINTS` on, every turn scans the console for the current quest (its `Next Boss` and boss room) and for accepted jobs (patron, recipient, destination) and queues one composition each as a living-region job (`retort/pressureAuthoring.js`, key `<run>:pressure:<subject>`). Allowed fulfillments come from the subject: a delivery job may be delivery or open-ended; a favour may be retrieval, escort, rescue, delivery or open-ended; a quest with a boss may be boss-agenda. Failure follows the same pattern as districts: one retry, then a notice "Pressure unavailable: … Type "retry living region" to try again."; nothing is invented.

**Consequences change the world** (`retort/pressureOutcomes.js`); every miss stays winnable and leaves its lead in `campaignThreads`:

| Consequence | What changes |
| --- | --- |
| boss-gains-ground | one more hostile sentinel joins the boss's lair population (queued until the room is built) |
| new-obstacle | the model's `obstacle` is built through the room-hazard catalogue in the target or boss room (only rooms without a hazard; queued until built) |
| harder-terms | a job's pay drops to 80 % and its terms change; on a quest, a lair guard (with a boss) or an obstacle |
| lost-ally / soured-contact | the named contact's memory of the party sours (`npcMemory`) |
| reduced-reward / damaged-goods | jobs only; pay drops but never to zero |

Finishing a job on time earns the client's regard (`npcMemory` +1, `job-done`). When the quest moves on, its pressure settles: beating the boss before the pressure came to pass records a lasting change ("X was stopped before … could come to pass") that later compositions see; a quest won after setbacks records that too.

### Agenda follow-ups (all opt-in; old saves load unchanged)
| System | Flag | Files | Saved data |
|---|---|---|---|
| Portrait cue (the situation's own object and notice board, no lamps, no counts) | `DISTRICT_AGENDA` | `retort/roomIllustration.js`, `assets/portraitScene.js`, `Agenda.artBrief()` | none |
| Antagonist (the quest boss named on the console's `Next Boss` line, else the model's) | `DISTRICT_RIVAL` | `retort/districtRival.js` | optional `district.rival { step, at, trail }`, `district.bossName` |
| NPC memory | `NPC_MEMORY` | `retort/npcMemory.js`, `retort/dialogueMemory.js`, `retort/economy.js` | optional `db['0,0,0'].npcMemory` (per run) |
| Lodging downtime | `DISTRICT_AGENDA` | `DistrictPressure.lodging()` | ledger receipt `cause: 'lodging'` |
| Scarcity prices | `DISTRICT_AGENDA` | `retort/districtScarcity.js`, `retort/economy.js` | none |
| Composed pressure constraints | `PRESSURE_CONSTRAINTS` | `retort/pressureCatalog.js`, `pressureComposition.js`, `pressureConstraints.js`, hooks in `livingRegion.js`, `economy.js`, `districtPressure.js` | `db['0,0,0'].pressureConstraints` |

- The district story prompts and NPC memory are subordinate to the quest: district choices fit into the dialogue memory budget only after quest and conversation memory, and no district text is injected into the main-quest prompts.
- Scarcity: while pressing, last or missed, the good the pressure drains costs more and sells for more at the district's home room (the note is in fiction, with no percentage). Quest items are never repriced.
- Headless flow check (no server or window): `node .retort-data/agenda-browser/headless-flow.cjs <out-dir>`.

## District situations (flag `DISTRICT_SITUATIONS`)

Code: `retort/districtSituation.js` (capabilities, schema, checks, prompt), `retort/districtSituationAuthoring.js` (the living-region job `<runId>:situation`), `retort/districtSituationPlay.js` (host mechanics).

**What the model composes.** After the district plan is installed, one job asks the model for a situation. The answer must be bound to the real world:
- a resident id with an independent objective;
- a move from `MOVES`: relocate-witness, file-competing-record, withhold-service or redirect-delivery. Its target must be a real room, desk or route;
- an early intervention and a late intervention from `INTERVENTIONS`. The late one must come from a different source (evidence, control, resource or relationship);
- a miss effect, and an authored alternative for when the effect cannot be placed;
- a rival;
- a second reachable community, with one consequence text for each decision;
- a lead, and a companion reaction.

Only the setting's capabilities are offered. For example, work-control is offered only when the district has a mechanism and a works proof, and survey evidence only when the district has a survey or dispatch proof. Blends get the union of the capabilities. The check returns precise issues for:
- ids or rooms that don't exist;
- unreachable communities;
- verbs the host already uses;
- early and late branches that share a source;
- an alternative equal to the miss effect;
- name collisions;
- a broken rival binding.

Recent situations are recorded in `data/recent-district-situations.json`, and exact repeats are rejected.

**Rival.** `rivalKind` is chosen by the model from what the campaign actually offers:
- `quest-boss`: the console's Next Boss. This is the default for the main quest.
- `boss-minion`: a real resident (`resident:<id>`). Its aim must name the boss.
- `job-rival`: a minor mission's defeat target (`job:<missionId>:<name>`) or a resident's rival relationship.
- `none`.

The quest system owns the main boss, and the situation never writes it. A minion records `servesBoss`.

**Play.**
- Arriving at the board opens the situation. A readable sign appears, along with a hint on the board.
- Clicking the sign sends the same proximity-checked `read <name>` command as typing it. Countdowns stay in the journal.
- The early verb succeeds only with its evidence: facts the party has read, a resident within dialogue reach, an inventory item or handoff receipt, a favour receipt, or a repaired control. Success stops the move.
- If the window is missed, the actor makes its move. A relocated witness travels through the population records. The miss effect is then applied, or its alternative once.
- After a miss, the board refuses a decision until the party performs the late recovery from the other source.
- The decision records a branch receipt. A companion with a stake in the community reacts once. A lead stays open.
- Arriving at the second community's anchor applies that community's consequence for the chosen desk and places a sign there.
- `pursue <lead>` marks the lead as pursued. `resolve <lead>` is accepted only in the second community, after its consequence has applied. A generated reference cannot complete the lead.
- Replaying a command never repeats an effect.

**Scope.** With situations on, the district clock counts only crossings between the district's own rooms. Travel to and from other communities leaves the clock alone. Pressure records carry a scope (rooms, route rooms, markets and actors). Travel, rest, noise, spending, talk and failed checks elsewhere don't advance them, and price changes apply only in their own markets. Records saved before scoping keep their old behaviour. When a pressure obstacle can't be placed because the room already has hazards, a readable "pressure notice" is posted there once.

**Errors.** A failed situation gets one retry. After that, the journal shows `District situation error: ... No situation was substituted; the situation stays inactive. Type "retry living region" to try again.` A job lost while running is queued again at the next turn. District and pressure failures now use the same hard wording. They replace the earlier "continues without one" notices, and no substitute is installed.

**Saves.** Districts saved before situations keep their plan, and a situation is queued for them. With the flag off, nothing is queued, placed or handled.

**Verification.** `tests/district-situation.test.cjs` builds its coverage matrix from the registry: 18 genres, Children of the Grave, and five blends. Each row goes through the real living-region queue with mock model output, using host commands only. Each row covers:
- discovery and the click command;
- the early branch;
- the second community and the lead;
- replay, and save and reload;
- the late branch from the same pre-decision save.

Further tests cover invalid and unreachable plans, rival bindings, hard errors and retry, lost-response recovery, flags off, older saves, stale helper writes, no model calls on routine actions, scoping, the obstacle notice and the companion reaction. The situation code runs on committed arrivals, commands and authoring only. No frame, collision or traversal path was changed.

