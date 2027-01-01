# Game Eye 4.5 development guide

Start with a disposable local copy of the game. Keep real accounts, credentials, player saves and production endpoints out of it. Use one stable project name and preserve each run folder for comparison. Commands below start in the Game Eye skill directory. Replace `PROJECT` with the absolute path to your test workspace. All paths inside plans are relative to that workspace.

Use [Desktop](app/README.md) for multiple projects and the scene inspector. For actual engine control follow [Live Unity and Unreal](live/README.md). A saved snapshot supports offline review only.

## Turn a design brief into checks

Save a Markdown list as `brief.md`. Give each item an ID so the report can point to a specific line.

```md
- [ ] [intro] Reach tutorial.done == true within 5s
- [ ] [safety] Always hp >= 1
- [ ] [clarity] Check that the shield icon makes sense to a first-time player.
```

Save two observations as `route.json`.

```json
[
  {"frame":0,"ms":0,"area":"Dock","action":"reset","state":{"hp":10,"tutorial":{"done":false}}},
  {"frame":1,"ms":350,"area":"Store","action":"learn","state":{"hp":10,"tutorial":{"done":true}}}
]
```

Save the following as `game-eye.json`. It runs without an editor or browser. The route is example data. Replace it with one chronological play session, such as a [playtest journal](play/README.md), for measured results.

```json
{
  "name":"Harbor Watch",
  "modules":{
    "design":{"document":"brief.md","trace":"route.json","entry":"demo/index.html"},
    "experience":{"sessions":["route.json"],"targetSeconds":45},
    "world":{
      "nodes":[
        {"id":"Dock","pos":[0,0,0],"spawn":true},
        {"id":"Store","pos":[4,0,0],"exit":true}
      ],
      "links":[{"from":"Dock","to":"Store","type":"door","oneWay":true,"action":"learn"}],
      "trace":"route.json"
    }
  },
  "gate":{"required":["design","world"],"blockUnverified":true}
}
```

```sh
node studio/run.mjs inspect --root PROJECT
```

The example intentionally holds release for human review of the icon. Open the reported `index.html` and inspect `design/checklist.json`. `Reach` checks for at least one success. `Always` checks every sample. Use `==`, `>=` and `<=` with simple state paths. The checkbox in a document cannot certify a pass. For a finished route use `"complete":true` to evaluate unmet goals without waiting for a deadline. A missing value can leave a requirement untested.

The generated `design/play-plan.json` contains the executable goals and rules. To run it, copy the [test game](play/demo/index.html) to `demo/index.html`, follow [browser setup](play/README.md) and replace the run ID below. Check deadlines separately against elapsed time in the resulting journal.

```sh
node studio/run.mjs inspect --root PROJECT --plan .eye/studio/run-ABC123/design/play-plan.json --allow-play
```

## Investigate a difficult level


### Player experience

Supply up to 200 independent `sessions`. Each event contains elapsed `ms`, an `area` and optional `objective`, `action`, `failed` or `done`. The default objective is `tutorial`. Review repeated inputs, backtracking, median time and completion rate. Compare with explicitly consented anonymous `feedback` such as `[{"objective":"tutorial","consent":true,"rating":4}]`. Keep identities and free text out. Automated runs cannot tell you how a human feels.

### World routes

Use a file with `"world":{"file":"level.json"}` or the inline graph above. The graph supports walking, doors, stairs, bridges, elevators, portals and jumps. For a measured link supply `passed` as true, false or null. With a journal and an `action`, a two-way link needs both directions in the journal. Set `cost` for route weighting. Set `resource` on nodes to compare spawn costs and `fairnessRatio` to change the default threshold of 1.5.

### Geometry

Import actual `ground`, `hole` and `collision` probes. Set `requireCollision` where a collider is mandatory. Mark legitimate exits. Review the shortest routes and flagged bounds in Desktop. A graph can only show the geometry and paths supplied by the project.

### Session length

Use [Endurance](endurance/README.md) for four play styles, route coverage, memory trends and hardware sampling. Use [Quality](quality/README.md) to compare matched renders, motion and object costs. Use [Labs](labs/README.md) for local clients, long-term economies and synthetic transaction recovery.

## Locate a regression

Add the following entries under `modules`. The example assumes source files under `src` and aligned state journals in the project root.

```json
{
  "project":{
    "folder":"src","changed":["Combat.cs"],
    "standards":{
      "required":["Combat.cs"],"maxLines":800,
      "blockedDependencies":[{"from":"Menu.cs","to":"Combat.cs"}]
    }
  },
  "divergence":{
    "before":"good.jsonl","after":"new.jsonl","epsilon":0.001,
    "links":{"state.hp":{"file":"src/Combat.cs","line":12}}
  }
}
```

The project scan follows explicit `links`, asset references, Unity GUIDs, relative imports and likely type references. It ranks affected dependents, flags unfinished work and records recurring findings. Standards may pin approved art or other files with `"references":[{"path":"art/icon.png","sha256":"…"}]` using a full lowercase SHA-256. Inspect `project/dependencies.json`. Name matches are suggestions to verify in the engine.

The divergence check finds the first observed change, with up to 30 property paths. Use equal seeds, inputs and frame numbers. Source links come from your project. For a trace checked into a local Git repository, supply full local commit IDs to search up to 100 first-parent revisions.

```sh
node studio/isolate.mjs history --root PROJECT --start GOOD_HASH --end LAST_HASH --trace tests/route.json
```

The search reads existing Git objects without checkout or fetch. A missing trace interrupts the comparison. The first changed trace and files in that revision are investigation leads. Game Eye does not build old revisions or infer causation from a commit.

## Test candidate fixes

Save a `trial.json` with the complete list of files needed for the test, a fresh inspection plan and up to eight candidate edits. This example uses a synthetic development hook in `game.js`. Each replacement must match exactly once.

```json
{
  "files":["game.js"],
  "plan":{"modules":{"assets":{"release":true}},"gate":{"maxWarnings":0}},
  "candidates":[
    {"file":"game.js","find":"window.__eye = {};","replace":"window.__eye = null;"},
    {"file":"game.js","find":"window.__eye = {};","replace":"const detached = {};"}
  ]
}
```

```sh
node studio/isolate.mjs trial --root PROJECT --config trial.json
node studio/lessons.mjs review --root PROJECT
```

The trial copies only named files into `.eye/trials`, captures a baseline, edits the copy and reruns the plan. Choose `assets`, `project` or `play`. Supply `--allow-play` for a trusted browser build. Compare errors, new findings, verified fixes and warnings. Duration includes harness overhead. A plan may permit warnings. Set explicit limits.

Review the winning change with the developer. Follow [preview, approval and rollback](workflow.md#review-edit-and-recover) to apply it. The repair directory stores a backup and a verification record. Review failed and inconclusive results before accepting any fix.

`node studio/lessons.mjs review` shows local issue frequency, past fixes and rollbacks. With permission, run `node studio/lessons.mjs export --allow-sharing --root PROJECT`. Inspect the generated file before copying it to a different project. It contains module names for recurring problems and built-in advice. Import a reviewed copy with `node studio/lessons.mjs import --allow-sharing --root OTHER_PROJECT --file pack.json`. The importer rebuilds advice locally. This transfer does not include the originating project's code, traces, player information or free-form instructions.

## Extend the checks

Copy a template from [the pack directory](packs/) for a puzzle, RPG, platformer, shooter, racing or strategy game. Choose a rule based on state the game actually exposes. For example, save this as `harbor.json`.

```json
{"version":1,"name":"harbor","engines":{"Unity":["6000.7"]},"checks":[
  {"id":"safe","title":"Keep the scout alive","path":"hp","op":"gte","value":1}
]}
```

Add `"extensions":{"packs":["harbor.json"],"engine":"Unity","version":"6000.7.0f1","observations":"route.json"}` to `modules`. Use the actual capture engine and version. Operators are `eq`, `gte` and `lte`. Optional fields include `when`, `mode` (`all` or `any`) and `severity`. Missing observations and incompatible versions are reported separately. Packs are declarative JSON. For trusted code, import `definePack` and `inspectWith` from [extensions.mjs](extensions.mjs) and supply an adapter whose async `capture()` returns `{engine,version,observations}`. See [snapshot adapters](adapters/README.md) to normalize engine exports.

## Verify the package

The portable runner exercises two trusted local HTML distributions. Use a fresh test folder and the [trusted Chromium runtime](app/README.md). Save this as `install.json`.

```json
{"from":"old","to":"dist","entry":"index.html","saveKey":"demo","checkpoint":"after-update"}
```

Both builds must set `document.body.dataset.ready` to `"ok"` after starting and expose the loaded synthetic checkpoint as `document.body.dataset.checkpoint`. The runner writes the test marker to the named local storage key in its own isolated browser context. Use a dedicated test storage adapter. Disconnect external content and services.

```sh
node studio/portable.mjs --root PROJECT --plan install.json --allow-play
```

The command installs a scratch copy, reloads the marker, replaces the package, verifies the checkpoint and removes the temporary installed files. It checks the manifest before removal. Originals remain in place. Supply the printed receipt under `modules`.

```json
{"readiness":{"folder":"dist","required":["index.html"],"receipt":".eye/install/run-ABC123/receipt.json"}}
```

A changed byte or extra file invalidates the earlier receipt. Use a dedicated build folder with at most 50000 files and 2 GB. Content checks can skip large files. Missing, failed or unsupported required checks block release. Add `"unsupported":["nativeInstaller"]` if an OS installer is required but unavailable. The portable runner does not install native applications or certify store submissions. Receipts are local evidence. Neither a passing check nor an approved repair publishes a game.
