# Analyze a game capture

Save this synthetic example as `game-eye.json` in a local project. Set
`$skill` to the `plugins/game-eye/skills/game-eye` folder and run from
the project directory.

```powershell
node "$skill/studio/run.mjs" inspect --root . --plan game-eye.json
```

```json
{
  "name": "Harbor test",
  "modules": {
    "analysis": {
      "budgets": { "frameMs": 16.667, "drawCalls": 200, "voices": 6 },
      "world": {
        "navigation": { "rows": ["S..#.", ".#.#.", ".RRE."] },
        "objects": [
          { "id": "bridge", "center": [3,1,2], "size": [4,1,2], "groundY": 0 }
        ]
      },
      "frames": [
        { "frameMs": 12, "cpuMs": 9, "gpuMs": 8, "drawCalls": 177, "x": 0, "z": 0 },
        { "frameMs": 29, "cpuMs": 8, "gpuMs": 24, "drawCalls": 238, "x": 3, "z": 2 }
      ],
      "ui": {
        "width": 390, "height": 844, "safe": [32,0,24,0], "textScale": 1.5,
        "controls": [
          { "id": "exit", "rect": [12,760,80,44], "fontSize": 16, "textWidth": 63,
            "fg": "#ffffff", "bg": "#263547", "labelled": true,
            "tabIndex": 0, "controllerLinks": [] }
        ]
      },
      "characters": [
        { "id": "walker", "samples": [
          { "timeMs": 0, "position": [0,0,0], "state": "walk" },
          { "timeMs": 100, "position": [0.1,0,0], "state": "walk", "speed": 1 }
        ] }
      ],
      "audio": { "events": [
        { "clip": "footstep", "external": true, "startMs": 100,
          "expectedMs": 100, "durationMs": 120 }
      ] }
    }
  }
}
```

Look in `.eye/studio/run-*/report.json` under `results.analysis` for measurements,
findings and limits. Maps and color previews go into the run's `analysis/` folder.
The example deliberately produces budget warnings. Replace the synthetic inputs
with exported measurements before drawing conclusions about your game.

## Choose evidence

Each field below goes inside `modules.analysis`. Use project-relative paths with
forward slashes and only local evidence from trusted, disposable test sessions.
Each imported file can be at most 96 MiB. Keep screenshots and reports private.
A missing measurement cannot confirm that an issue was fixed.

- Set `"editor": "captures/editor.json"` to load a [Unity Editor report](../../unity/editor/README.md).
  A saved scene supplies the active mesh bounds and terrain samples available in
  Edit Mode. A Play Mode profile can also supply frames and motion samples.
- Set `"unreal": "captures/world.json"` to load a Game Eye Unreal actor capture.
  Studio converts Z-up centimetres to Y-up metres. Hidden actors, inactive meshes
  and flat bounds are omitted from placement checks. `summary.omittedObjects`
  counts exclusions. Visible Unreal mesh components contribute their recorded
  LOD0 counts to per-section costs. The placement map fits solid bounds when
  present, so a decorative sky need not shrink the playable area. Non-spatial
  helpers and disabled Unity renderers are skipped when identified. Confirm
  collision geometry and active LODs in the engine. Rendering-disabled traces
  cannot establish player frame rate.
- Use one engine scan per run. It supplies `world.objects` and frame counters.
  To profile an independent trace, omit the scan. Explicit `characters` replace
  imported poses. You can combine captures with navigation, UI, visual or audio data.
- For your own export, use metres, Y up, vectors in `[x,y,z]` order, milliseconds,
  and MiB for memory fields. Keep IDs stable between captures. Omit unavailable
  channels. Inspect the reported sample counts before interpreting a comparison.

## Frame timing

Supply `frames` as above, or set `"trace": "captures/frames.csv"`. Export one of
the following formats. Raw Unity Profiler and Unreal Insights databases require
an export first.

- Frame CSV with a header and one record per line. A minimal header is
  `frameMs,cpuMs,gpuMs,drawCalls,allocatedMB`. Blank cells and negative counters
  are unavailable. A JSON file containing a `frames` array also works.
- Timing CSV with `TimerName,StartTime,Duration` in seconds, or a Chrome Trace
  JSON `traceEvents` array of complete `X` events with `ts` and `dur` in microseconds.
  Export a single track of non-overlapping `Frame` or `GameFrame` intervals.
  The longest `GameThread`, `GPU` or `GPUFrame`, `ShaderCompile`,
  `LevelStreaming` and `LoadTime` scopes starting in each interval count toward
  their respective metrics. Scope duration can extend past the frame boundary.

`budgets.frameMs` checks p95 (default 16.667). The other budgets check peaks.
Set `cpuMs`, `gpuMs`, `allocatedMB`, `textureMB`, `gcBytes`, `drawCalls`,
`triangles`, `loadMs`, `shaderMs` (default 8), `streamMs` (default 16.667)
and `particles` as needed. Pair `object` with `objectMs` to rank measured
costs. Without `objectMs`, the association only identifies the containing
frame. Add `x` and `z` to plot worst frame time by position.

Compare runs of the same workload and settings on the same device. A p95
increase over both 10% and 0.1 metric units triggers review. CPU and GPU p95
differences suggest which side to profile. A rising allocation trend across
four windows needs at least 20 samples. Confirm retained allocations separately.

## Terrain and navigation

`world.navigation.rows` is a rectangular grid up to 512 × 512. Mark one `S`
spawn, `.` floor, `#` solid wall, `R` connected road, `E` required entrance or exit,
and `!` forbidden but potentially accessible ground. Add a matching numeric
`heights` grid and `maxStep` (default 0.5). `collisions` accepts entries like
`{"cell":[2,1],"visible":false}` with zero-based column and row. The map shows
four-way travel from spawn. Red flags unreachable cells and orange flags reachable
forbidden ground. Check jumps, moving obstacles and actual navigation meshes
in play.

Each `world.objects` entry requires a unique `id`, `center` and positive full
`size` for axis-aligned bounds. Add `groundY` under the center, `expectedSize`,
`triangles`, `materialMissing`, `uvStretch`, `texelsPerMeter`, `lodCount` and
`visibleDistance` when measured. Include project-relative `source` and `line`
for a source location. `world.sectionSize` sets square region width (default 64).
`world.clearance` sets the ground tolerance (default 0.1). `budgets.objectTriangles`
defaults to 100000 and `budgets.texelsPerMeter` to 128. Use `solid: false` for
objects excluded from pair checks. Placement red means a review candidate.
Overlaps start at 10% of the smaller bounds volume. The scan stops at two
million candidate pairs and lists up to 500 overlaps. Inspect actual meshes
before moving bridges, decorations or intentionally intersecting geometry.
If every object has zero Z size, Studio uses XY overlap area for sprites and
plots positive Y upward. In mixed scenes, flat objects are omitted and counted
in `skippedFlat`.

## Motion and contact

Each character has a unique `id` and increasing `samples[].timeMs`. The report
counts checks by channel and records the first occurrence and frequency of each
fault. A sample may carry the following measurements.

- `position`, authored horizontal `speed` in m/s, `rootDelta`, `state`,
  `transitionMs` and `poseJump`. Mark discontinuous moves with `teleport: true`.
- `grounded` and `feet` containing `id`, `planted`, world sole `point`, `groundY`,
  `up`, ground `normal` and optional moving-platform `floorDelta`.
- `bones` maps joint names to positions. Set the character's top-level `bones`
  to pairs such as `[{"from":"hip","to":"knee","length":0.5}]`. Pair `height`
  and `expectedHeight` on the character for scale checks.
- `contacts` with `id`, `kind` (`limb` or `equipment`), penetration `depth` and
  optional `expected`. For a `ragdoll` supply `angularSpeed` in radians/s or
  `jointError`. Pair `interaction` and `target` anchors, or `speechMs` and
  `visemeMs` timing markers.

## UI and graphics

Read a device capture with `"ui":{"capture":"captures/portrait.ui.json"}` or a
Play trace with `"ui":{"capture":"captures/timeline.jsonl","frame":0}`.
Record UI observations when running the browser test. The saved JSON needs
a `ui` object. You can override `safe`, `textScale` and navigation expectations
alongside `capture`. The dashed rectangle in `controls.svg` marks the safe area.
Red rectangles indicate individual control warnings.

For inline data, UI dimensions are pixels. `safe` is top, right, bottom and left. Each control
needs a unique `id` and a `rect` of left, top, width and height. Set `disabled`
to skip inaccessible states. Supply `blockedBy`, `labelled`, `tabIndex`,
`keyboardAlternative`, `role`, `action` and outgoing `controllerLinks` to check
navigation. `ui.start` defaults to the first enabled control. Set `ui.returnTo`
to a Back button ID to detect traps. `ui.keyboardOrder` compares an expected
ID sequence with estimated tab order (positive indices first, then zero in
capture order). Supply `ui.expected`
and `ui.settings` with matching setting names and primitive values to compare
requested settings against observations.

Contrast uses opaque `fg` and `bg` colors in six-digit hex plus `fontSize` and
`bold`. Supply `textWidth`, `textHeight`, `contentWidth`, `contentHeight`,
`truncated` and `localeWidths` such as `{"de":98,"fr":75}` to check space.
`textScale` projects a fixed layout. Verify actual reflow and input operation.
The optional local Playwright probe reads DOM controls, geometry and styles.
It cannot infer controls inside a rendered canvas or read a controller map.

Set `"visual": {"image":"captures/after.png","reference":"captures/before.png"}`
for visual comparison. Add `references` entries with `name` and `image` for up
to 16 total reference images. Use non-interlaced 8-bit RGB or RGBA PNGs up
to 4096 × 4096. Opaque pixels contribute to palette distance, mean brightness,
edge contrast, bright magenta and grid artifact checks. Use matching crops.
The three channel-mixing previews illustrate possible color confusion. Disable
them with `previews: false`. Review artistic intent and accessibility with players.

To reuse references, save a library JSON file with an array such as
`{"references":[{"name":"Harbor","group":"day","image":"art/harbor.png","settings":{"shadows":"high"}}]}`.
Set `visual.library` to its path and optionally filter by `visual.group`.
Supply observed graphics values in `visual.settings` for a same, different or
unmeasured result. To compare a model or area, add `visual.regions` entries
like `{"name":"Ship","rect":[0.5,0,0.5,1]}`. The rectangle uses normalized
left, top, width and height in each image. That example compares the right
half of both frames. Use up to 24 regions covering at most twice the image
area in total. The checks compare the selected pixels. They cannot infer
geometry, artistic quality, camera alignment or engine settings from a PNG.

## Sound

Supply authorized game audio in `audio.clips`, for example
`[{"id":"step","file":"fx/step.wav","group":"footsteps","loop":false}]`.
Use uncompressed RIFF WAV with 8/16/24/32-bit integer PCM or 32-bit float.
Group comparisons use RMS. The report records numeric diagnostics only.
Review clipping, offset, level spread and loop boundaries by ear.

`audio.events` take `clip`, `startMs` and optional `durationMs` (defaults to
the measured duration). Use `external: true` for event-only evidence.
Provide `expectedMs` for synchronization, `actorPosition` and `sourcePosition`
for placement, and `bus` plus `expectedGapMs` for transitions. A negative gap
means overlap. Set `allowOverlap` for intentional repetitions. `budgets.voices`
compares concurrent intervals with known durations. `budgets.audioMB` assumes
all supplied clips decode to 32-bit float simultaneously. Confirm streaming
and actual voice usage in the engine mixer.

To check for effects that never fired, supply `audio.required` as an independent
schedule. Each entry has a unique ID, for example
`{"id":"jump-3","clip":"land","timeMs":850}`. A cue matches the earliest
unused event for that clip within `audio.toleranceMs` (default 80) of its
timestamp. An unmatched cue warrants checking both the trigger and the
completeness of the recorded events. Missing durations exclude events from
voice and overlap counts.
