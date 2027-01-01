# Gameplay experiments · 5.2

Copy [the example plan](example/game-eye.json) to a disposable project, then run `node studio/run.mjs inspect --root <project>` from the skill folder. Open **Explore gameplay experiments** from the Studio report. All controls run offline. The original results stay unchanged.

Each key in `modules.sandbox5` is optional and accepts an inline object or a project-relative JSON filename. Use anonymous IDs, synthetic balances and disposable profiles. Never include player saves, account identifiers or credentials. A plan cannot load scripts. The review distinguishes synthetic results from supplied observations. Neither proves the behavior of an untested build.

## Combat and AI

- Set `builds`, `opponents`, `seed`, `trials` per pair, starting `distance` and timeout `seconds`. Fighters require id, hp and damage. Optional attributes include weapon, armor, range, accuracy (0–1), speed per second, reaction and cooldown in seconds. An ability adds damage every N swings that land at that interval. A phase changes damage below a fraction of starting HP. A counter names the opposing ID and uses counterScale, default 1.5.
- Both sides move and attack on quarter-second ticks. Simultaneous kills and timeouts draw. Damage includes overkill. Average win rates weight each opponent equally. The simulator removes each build's ability in matched trials to isolate its effect. Outside the 20–80% win range it reruns the build with a 15% base damage change and reports whether parity improved. Interpret results against the intended difficulty.
- Optional `ai.frames` accepts up to 50,000 frames, strictly increasing in ms per actor. Supply actor, ms, position (2D or 3D), mode (idle, chase, attack). During pursuit and attack add target, distance and aggro. For attacks include visible, range and optionally cueMs. Use nearestFirst with nearest IDs only when that policy applies. Adjust maxReactionMs, minProgress and stuckMs.
- Import `runCombat(plan, simulate)` from `index.mjs` to exercise trusted local rules directly. The synchronous callback receives a fresh copy of {build, opponent, distance, seconds, seed} and returns {outcome, damage, elapsed, abilityDamage?}. Outcome is win, draw or loss for the build. Retests repeat the seeds. Handle null abilities.

## Campaigns

Use one-shot nodes with an entry ID. Each next list names available choices. The explorer checks requires (completed nodes), flags and resource cost before awarding reward and unlock. Mark endings with kind ending. Supply optional profiles with stock and flags. Milestones sum configured minutes. Exploration merges equivalent completion sets at each node. A maxStates cutoff reports unknown reachability.

For independent verification, add observed runs with profile ID, expected ending and ordered steps containing id, full stock and flags after each step. Or call `await runCampaign(plan, replay)` from trusted test code. Replay receives {profile, route} per reachable profile and ending. It must create an isolated local session and return observed steps from that session. Only caller-owned test code can execute callbacks. Studio never invokes them from a plan.

## Virtual players

Declare profiles with players and style (casual, competitive, impatient, completionist, experimental). Override patience in failed attempts per stage, wander, skipTutorial and success bonus. Stages define minutes, success, repetitions via reps, tutorial, untrainedSuccess and detourMinutes. Keep stage IDs stable for paired comparisons between designs. Risk counts a stop or five or more attempts at one stage. It is a friction estimate, never a human retention measurement. Optional anonymous feedback accepts only design, stage, consent set to true and an integer rating from 1 to 5.

## Economic scenarios

Configure up to 3,650 days. Each cohort has players, paying, balances, income, production, stock and consumption per player. Set launch day on a currency or item. Interest and income accrue daily. Rewards issue once on the declared day per eligible player. Cohorts keep their own needs and trade excess supply in rotating order using divisible quantities and a seller fee. Price pressure follows unmet requests versus available offers. Each cohort can purchase the next milestone once per day. Timelines retain roughly 120 snapshots with cumulative flows and current quotes. Price, volume and scarcity are synthetic. No external orders or funds are accessed.

## Strategy and city building

Tick zero starts the simulation. Orders in a tick execute in input order before production, consumption, movement and vision. Use `expect: "reject"` for negative tests. Coordinates are nonnegative [column,row] cells. Build footprints reserve immediately. Research requires earlier technology. Recruit consumes stock before deployment. Supply deficits warn and clamp to zero.

Deploy troops in a line, column or box from a free rectangle toward one destination. Shared shortest-path fields account for new construction. One entrant can move into a cell each tick. Arrivals group at the destination. Claim territory there, or siege a nearby enemy city. Ally orders require reciprocal offers and break ends an alliance. Visibility probes compare supplied observations with allied Manhattan-distance vision. Terrain occlusion is outside this model.

Tournament strategies specify a unit and rush, fortify, kite or flank. The simulator mirrors sides for each pairing and seed. Optional benchmark measures local JavaScript combat work, independent of engine rendering, networking and animation. Use a real engine profile to assess frame time.
