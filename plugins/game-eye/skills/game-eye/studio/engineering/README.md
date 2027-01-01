# Game Eye 5.6 · Game engineering

Use the [30 rules](rules.md) whenever building, refactoring or debugging a game. Start with the target engine's coordinate system and the player action that should work. Reproduce the failure, make the smallest change that repairs it and check the same action again. Retain the build, inputs and captures in a disposable workspace. Never attach real player saves, wallet sessions, private keys or production accounts.

## Play Signal Keep

Use Node 24 or later. The commands below start in the Game Eye skill directory. Create an empty working directory first. Install Playwright with Chromium and Three.js in a separate trusted tools directory. Set `NODE_PATH` to its absolute `node_modules` directory. The reference checks use Three.js 0.187.0. You can also pass the package root with `--three` or omit Three.js with `--2d-only`. A 2D build still needs Playwright for play and smoke.

Use the empty working directory for `PARENT` and the path printed by create for `PROJECT`. Keep the relative file paths printed by prepare and smoke for the review.

```sh
node studio/engineering/run.mjs create --root PARENT
node studio/engineering/run.mjs play --root PROJECT --allow-play
node studio/engineering/run.mjs smoke --root PROJECT --allow-play
node studio/engineering/run.mjs prepare --root PROJECT
```

All generated evidence stays under the project's `.eye`. The play command opens Chromium until you close the window. Use only trusted test builds. The browser blocks network requests and uses an isolated profile. This does not make untrusted code safe.

- Walk with WASD, arrows, the touch pad or a controller stick. Press Space to jump, release early for a shorter jump and use J or click to attack. Try the touch action buttons or controller buttons 0 and 2. Use Escape to pause, F1 for Vision, R to restart. Focus loss pauses and mutes the game.
- Switch views, circle the tower and compare the player's feet, shadow and occlusion from both sides. Check the direction, hit and hurt volumes and timing shown by Vision. Collect the shards and reach the beacon.
- Compare the scout and locked equipment. Equip a valid item, try the workshop, inspect the cost before confirmation and cancel or confirm. All balances and receipts here are simulated. Enter the dunes with the scout pass. Burning the scout removes access. For the server replay example, reset with no equipment or the original scout, walk east and export the checkpoint within 60 seconds.
- Edit `src` and run `node studio/engineering/run.mjs build --root PROJECT` with the same library options. It creates a new `web-…` directory. Pass `--folder web-…` to subsequent commands or update the folder and entry in `game-eye.json`. The starter builder strips erasable TypeScript, checks JS syntax and excludes server code. Run a separate strict type check for TypeScript changes. Keep all secrets outside the source tree.

Read about the [simulation, input and save data](core.md), [rendering and spatial audio](art.md) and [adapters, inventory, replay and claims](chain.md). The client starts in mock mode. WAX, EVM and Solana require host-provided services. Keep signing and payout decisions on an independently authoritative backend. The included practice verifier demonstrates a local challenge with disposable keys.

## Review a project

For an existing game, supply `--source src --folder BUILD` to prepare and verify. These are separate project-relative directories for the reviewed source and the exact build. A changed source, build or edition of the rules requires a fresh review. Use a complete normal engine build for Unity and Unreal. The browser starter builder only handles the supplied project format.

1. Run the build and the relevant tests for the target platform. Smoke the starter in both views and open its HTML gallery. Inspect clipping and depth, camera collisions, debug geometry, texture fallbacks, tappable controls and safe areas. Compare the result to the baseline. A clean runtime cannot judge how the scene looks.
2. Open the generated `review.json`. It contains 66 criteria across 30 rules. Set each applicable row to `verified` with a specific `note` and a project-relative `evidence` file. Use `failed` for a defect and `unverified` for missing proof. Use `excluded` only for an inapplicable criterion with a written reason, such as a game with no blockchain. Rules 6, 7 and 17 are mandatory. Keep notes and paths free of personal information.
3. Use the smoke report for rule 17. For native engines, attach a JSON record with `kind` set to `engine`, `source` and `build` equal to their prepared digests, `cleanBuild` true, and a nonempty `runs` array. Each observed run needs `frames` of at least 60 and explicit zero counts for `runtimeErrors`, `invalidCoordinates`, `missingAssets` and `rejections`. Retain the original engine logs and screenshots for review.
4. Run `node studio/engineering/run.mjs verify --root PROJECT --review REVIEW --smoke SMOKE` with the review and smoke paths for this build. Inspect the Studio dashboard and the engineering directory containing `checks.html` and `checklist.json`. Reuse the emitted checklist to pin evidence hashes. A missing check or runtime failure blocks completion even if a general error budget would permit it. Exit 2 means the review is blocked. Exit 1 indicates a command error.

For recurring inspections add `modules.engineering` to the [Studio plan](../README.md) with `source`, `folder`, `review` and `smoke` paths. The engineering module reads the supplied records without launching the game. Reviewers remain responsible for the content of attachments, exclusions and imported measurements. Local digests help detect changes, but do not authenticate their author. Keep the test hooks, mock ledger and Vision overlay out of public builds.
