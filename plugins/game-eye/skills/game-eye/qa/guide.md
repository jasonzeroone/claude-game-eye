# Compare changes in Game Eye 2.0

Use a separate output directory per game and scenario. Keep the directory local,
including its baseline, session records, screenshots and optional video. Only
use trusted test projects and Game Eye output you created. Never load live
accounts, player saves, production endpoints, signing providers or Classic.

## Sands Era II

Resolve `$skill` to the folder containing SKILL.md. Run from the trusted
`SandsUnity.local` directory. Confirm the [preview prerequisites](../sands/inspect.md).
Start **before editing**. The baseline must complete all stops. Use a fresh
`--out` when starting an independent comparison.

```powershell
$qa = Join-Path $skill 'qa/run.mjs'
node "$skill/sands/build.mjs" .
node $qa before --record --out .eye/capital
```

After the edit, rerun the builder. It reuses the player when its inputs match.
Then run the same scenario and sizes automatically with `after`.

```powershell
node "$skill/sands/build.mjs" .
node $qa after --out .eye/capital
```

The default route visits Capital, Army, Lands, Marches, Capital and Nile Crossing.
Use `--steps Capital,Army,Capital,Crossing` for a shorter baseline. See the
[interaction guide](../sands/scenarios.md) for the input limits and findings.
Each viewport starts a new local simulated founder.

## Other local browser games

Point `--game` to an offline static HTML build in a dedicated folder containing
only its public game files. Use a trusted project with Playwright, its Chromium
browser and, for `--record`, its FFmpeg installed. Run in that project or pass
the same `--project DIR` on both commands. Game Eye intercepts local reads in
a disposable browser context. It blocks remote page requests, web sockets,
form submissions and service workers. Keep all game resources local. Games
that require an external server need their own offline test build.

```powershell
node $qa before --game ./dist/index.html --steps shot:Home,tap:play,expect:board,key:ArrowRight,wait:250,shot:Board --record
node $qa after
```

Use DOM IDs for `tap` and visible `expect` checks. Start identifiers with
a letter or underscore and use letters, digits, underscores and hyphens.
Give each control a unique DOM ID or `data-eye` attribute for tracking fixes.
Game Eye keeps earlier findings on anonymous or ambiguous controls unverified.
`key` accepts arrows, Enter, Space, Escape or a lowercase letter. `wait`
uses 0–9999 ms. Finish with a uniquely named `shot`. With no steps, the
runner captures the initial screen. A failed action stops that viewport.

## Compare Unity scenes

Follow the [Editor guide](../unity/editor/README.md) for each fresh scene scan.
Add `--editor .eye/delta-before/editor.json` to the baseline and
`--editor .eye/delta-after/editor.json` to the replay. Use scans from the same
scene and the corresponding revision. The dashboard compares the supplied
findings. It cannot verify when a separately supplied scan was collected.
An omitted follow-up scan leaves earlier Editor issues unverified.

## Review the evidence

- `before` accepts `--sizes 390x844,844x390,1280x720` (the defaults), up to 16
  unique sizes of 240–4096 pixels per side. `--tolerance 0` highlights every
  changed pixel. Increase it to ignore small channel differences on a 0–255 scale.
- Open the returned `report.html` in a browser. Drag the split view or select
  Difference to see changes in red. A large percentage with a small maximum
  channel change can mean many slight color shifts. Review the screenshots, control
  rectangles, measurements and recordings alongside the findings.
- Pixel changes use the pinned baseline. Movement, random scenery, changing
  game data and timing can affect them. Review visual differences separately
  from functional failures. Headless timing includes software rendering and
  recording overhead. Use device profiling for performance decisions.
- Findings track the latest replay within this baseline. A first observation
  becomes open if it recurs. A newly detected issue is new. A successful
  recheck can resolve it. A skipped check or missing subject leaves it
  unverified. Confirm intentional changes before selecting a new baseline.
- Exit 0 means the scenario completed without new findings or active errors.
  Existing warnings may remain. Exit 1 indicates a setup or processing failure.
  Exit 2 means the scenario stopped early. Exit 3 flags new findings or active
  errors. Always inspect the report when available.
- The default output is `.eye/qa`. Keep all sibling run folders together so
  history links and comparison images keep working. `session.json` contains
  the replay plan and raw measurements. `report.json` contains the comparison.
  Run one capture at a time per output directory.
