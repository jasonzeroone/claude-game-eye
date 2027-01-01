# Game Eye 5.5 developer guide

Use an isolated project with disposable data. Start with a read-only inspection. Review changes in a separate copy before applying a patch. Use [Studio](../README.md) for the report format and [Desktop](../app/README.md) to review projects.

## Play through Harbor Watch

Start in `plugins/game-eye/skills/game-eye`. Use Node 22 or later. The generator creates a new folder each time. Inspection needs only Node. Recording, replay, repair trials and Desktop also need the [trusted Chromium runtime](../app/README.md#launch). Set `NODE_PATH` to that runtime's `node_modules` directory.

```powershell
$demo = node studio/development/example.mjs --root $env:TEMP | ConvertFrom-Json
$game = $demo.folder
node studio/run.mjs inspect --root $game
node studio/development/run.mjs daily --root $game
node studio/app/run.mjs --root $game --allow-play
```

Open **Scenarios**, select **defend**, and review the three actions and four expected values. Choose **Replay** and confirm the disposable entry. Try changing the health expectation to 9. Replay, inspect the failure and reopen the original version. The 3D harbor, timing samples, procedural map and strategy experiments are synthetic teaching data. The 2D game responds to real browser input.

```powershell
node studio/development/run.mjs generate --root $game --config replay.json
node studio/development/run.mjs replay --root $game --config replay.json --select --allow-play
```

For recording, choose **Learn signal**, **Take shield**, **Defend the pier**, then press F8.

```powershell
node studio/development/run.mjs record --root $game --config record.json --allow-play
```

The recording stores input and the selected final state in `.eye/scenarios`. Review the goal before trusting it. A demonstration can reproduce a mistake. To replay a recording, select its saved version or replace the entry in `replay.json` under `routes` with the printed relative file and use the recorded mechanic name under `mechanics`. Omit `--select` for an independent recording.

The repair exercise starts with a separate broken browser game in `exercise`. Game Eye should reject one of two proposed health values. Inspect `.eye/cycles/cycle-*/review.json`, the minimized scenario and `proposal.json`. The source stays unchanged. Review the proposed change with the following commands.

```powershell
$trial = node studio/development/run.mjs cycle --root $game --config repair.json --allow-play | ConvertFrom-Json
if ($trial.proposal) { node studio/run.mjs preview --root $game --patch $trial.proposal }
```

The proposal path is relative to the training project. Replace uppercase placeholders in later commands with the requested values. Require the developer to approve that exact change before [applying or rolling back](../development.md). Keep regression files in a reviewed test directory if you intend to clear `.eye`.

## Connect a project

Run `node studio/development/run.mjs init --root PROJECT` to create a starter plan. It detects project markers and common browser build folders and never overwrites an existing plan. Use forward slashes and paths relative to the supplied root. Select a feature directory for large projects. An already running [Unity or Unreal session](../live/README.md) connects on project selection. Extension installation and disposable launch require a separate setup in each engine.

[Unity](../unity5/README.md) and [Unreal](../unreal5/README.md) explain how to open the native panels, select a finding, export evidence and review generated engine tests. Use the [mobile lab](../mobile5/README.md) for connected test hardware. Use the [general adapter](../adapters/README.md) for portable world captures.

## Map features and select tests

Set `modules.knowledge` in the Studio plan. Reuse its value as `knowledge` in the replay configuration. Put system entries inline or under `systems` in files ending in `.ge.json` in the selected folder. File names and changes are relative to that folder. A minimal browser replay configuration follows.

```json
{
  "entry":"web/index.html",
  "knowledge":{
    "folder":"src","changed":["Shop.ts"],
    "systems":[
      {"id":"mine","files":["Mine.ts"],"provides":["ore"],"tests":["collect"]},
      {"id":"forge","files":["Shop.ts"],"needs":["mine"],
       "recipes":[{"item":"blade","cost":{"ore":2}}],
       "action":"forge","rules":[{"path":"ore","min":0}]}
    ]
  },
  "routes":["tests/collect.json"]
}
```

Supply the changed paths from a reviewed diff. The scanner combines script references, linked assets and declared dependencies. A changed upstream file selects dependent features. Unknown paths or skipped files broaden the run. Use `always` for smoke test names. The generated suite contains actions with executable bounds plus matching named routes. A missing scenario blocks automatic selection. A rule is a global numeric constraint. List alternate difficulty modes separately to avoid artificial conflicts. Reachability assumes repeatable resources. Use [economic experiments](../sandbox5/README.md) for quantities. The report includes `knowledge.json`, dependencies and an offline search page.

## Record, replay and repair

Use a separate folder containing a trusted static test distribution and [disposable browser adapter](../play/README.md). The entry directory must contain all runtime assets. Expose `window.__gameEyePlay` with `disposable:true`, `reset(seed)`, `observe()` returning `{state}`, and `act(id)` for named actions. Controller input calls the game's `input(step)`. The dedicated browser records supported key codes, mouse clicks and drags, multi-touch contacts and changes on the first available gamepad. Text fields are excluded. Use no personal data. The context blocks off-origin requests and WebSockets. Native applications require their own test isolation.

- Record config takes `entry`, `name`, `seed` and `watch`, an array of state paths. Use numbers, booleans and short identifier values. Pause through transitions before F8.
- Replay takes `entry`, `routes`, `mechanics`, `repeat` and optional `variation` with `seeds` and added `delays` in milliseconds. Use at least two attempts. Compare versions by running the same suite against each dedicated build. Match the route digest across the reports.
- A route has `name`, `seed` and `steps`. Each step accepts `delay` in milliseconds, a mechanic ID and `expect` entries with `path`, `op` and `value`. Operators are `eq`, `gte` and `lte`. The visual editor creates normalized coordinates, action IDs, key phases, controller inputs and waits. A step needs a passing assertion to count toward coverage.
- Cycle takes `folder`, its relative `entry`, project-relative `routes`, `mechanics` and optional `targets`, `patches` and `faults`. See the generated `repair.json`. A target names an action, observed path, file and unique numeric or boolean assignment. Codex or Claude can instead supply exact `{file,find,replace}` candidates within the package. Only a reproducible assertion failure triggers repair. Every trial starts in a new scratch copy. The runner replays reduced and full cases, withdraws a fix to prove detection, and ranks passing candidates by replacement size. Review equal scores manually. Trusted harness code can supply a build callback to `cycle`. No shell commands are accepted from a plan.
- In trusted test code, call `exercise(adapter, options)` from `reliability.mjs`. Supply `reset(seed)` and `input(step)` returning observable state. Use `nativeGame(root,{engine,session,allowControl:true,actions,reset})` from `native.mjs` for Unity or Unreal movement. Map each named action to `{x,z,frames,jump}`. The game harness must restore the same seeded checkpoint and wait for a fresh live frame on every reset. A different session or a stale checkpoint stops verification. Use `player.x`, `player.y`, `player.z` and approved numeric object variables. Shortening applies to repeatable failed assertions. Crashes and freezes are recorded and retried.

## Inspect evidence

- `modules.trace` accepts `tracks` of chronological events. Each track supplies `kind`, optional `offsetMs` and `events` as an array, JSON or JSONL path. Supply `id`, `flow` and `ms`. Optional fields include `failed`, `durationMs`, `expectedMs`, `file` and a one-based `line`. Kinds include input, logic, network, render, frame, performance, log, audio, crash, freeze and assert. Set `video` to local WebM and `videoStartMs` to the recording offset for clickable seeking. Inspect the first signal per flow before relying on heuristic rankings.
- `modules.style` accepts approved `references` and captured `samples`. Give each an `id` and local PNG `image`. Set `reference` on samples to require a specific concept. Otherwise the closest color and luminance profile wins. Optional `profile` attributes include font, fontSize, iconSet, iconSize, color, spacing, cornerRadius, outline, shader, textureResolution, texelsPerMeter, pixelsPerUnit, material, roughness, scale, height, headsTall, shadowAngle, lightIntensity, artStyle and lineStyle. Supply consistent units. Default relative tolerance is 12 percent and shadow tolerance is 15 degrees. The gallery embeds selected images. Keep private captures local.
- [World exploration](../generation5/README.md), [combat, campaigns, populations, markets and RTS](../sandbox5/README.md), and [cinematic and audio review](../media5/README.md) provide worked examples and measurement limits.
- `modules.reliability` takes a `file` pointing to the replay's `measurements.json` and planned `mechanics`. Optionally pin `build` and `expected` route digests. Supply the source as browser, simulation, engine or physical on each record. A passing attempt must carry an independent attempt number, route digest, build digest, checked mechanics and positive assertion count. A survived or inconclusive fault blocks approval. Coverage is relative to named mechanics. Confidence describes available evidence.
- `modules.compatibility` takes `fixtures` with `synthetic:true`, `version` and `data`, a `protected` array of original fields, and ordered `releases` with numeric version, optional `rename` map, `defaults` and `rollback`. Inspect the generated cases. Use `exerciseSaves(config,ctx,{run})` to call your disposable serializer or supply `observed` pointing to JSON keyed by case ID with `{fingerprint,result}`. Results need `version` and `data`, plus `staleWriteRejected` for conflicts. Missing imported results block the run. With no game evidence, the built-in store simulates the protocol.

## Overnight work and reviews

```sh
node studio/development/run.mjs watch --root PROJECT --count 8 --minutes 60 --background
node studio/development/run.mjs daily --root PROJECT --run RUN_ID
```

The finite worker exits after the last run. It needs a running computer. Create `PROJECT/.eye/STOP` to stop between iterations. Remove that marker manually to resume scheduling. A plan edit stops the worker. Add `--cycle --config repair.json --allow-play` only for trusted offline repair trials. Regular inspections create daily HTML, Markdown project notes and ranked JSON tasks. The dashboard can schedule multiple projects while open. Relative priority and effort use severity, recurrence and dependency counts. Review them with the owner.

GitHub integration is optional. These commands create local data only.

```sh
node studio/development/run.mjs draft --root PROJECT --run RUN_ID --repo OWNER/NAME --kind issue --key FINDING_KEY
node studio/development/run.mjs draft --root PROJECT --run RUN_ID --repo OWNER/NAME --kind pr --head BRANCH --base main
```

Inspect the exact JSON, destination and branches with the developer. Only after explicit approval use `node studio/development/run.mjs send --root PROJECT --repo OWNER/NAME --file DRAFT --approve DIGEST` with a scoped `GH_TOKEN` in the environment. Pull requests use an existing remote branch. There is no Git push. Check the remote manually after a timeout before retrying.

## Protect release packages

Set `modules.protection` to separate unpacked package folders and reviewed evidence. Replace the example hashes with actual values from the build job.

```json
{
  "packages":{"desktop":"dist/desktop","mobile":"dist/mobile"},
  "revision":"0123456789012345678901234567890123456789",
  "receipts":{"desktop":"checks/desktop.json","mobile":"checks/mobile.json"},
  "required":["launch","resume"],"shared":["content/rules.json"],
  "approvers":["developer","qa"],"accept":["engine","physical"]
}
```

Each receipt needs the exact `platform`, full `revision`, package `build` digest, `kind` and a `checks` object of true values. Compute the build with `manifest(ctx,folder)` from `../readiness.mjs` on the tested directory. Scan both packages, review `review.json` and independently verify the supplied evidence. Only a named human reviewer should run `node studio/development/run.mjs approve --root PROJECT --person NAME --approve REVIEW_ID`. Repeat the inspection after recording each decision. A changed package, revision, receipt or policy requires new review. Local files record decisions and cannot authenticate people or validate a remote build service. No command deploys a game.
