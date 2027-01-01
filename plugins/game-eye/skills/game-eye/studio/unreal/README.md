# Unreal Engine

See [Game Eye for Unreal Editor](../unreal5/README.md) for the panel, execution graphs, multiplayer checks, subsystem timing and generated Automation tests.

The Win64 runner targets UE 5.9. Run these commands from the Game Eye skill directory. Point `$UE` at the installed `Engine` directory. Choose a fresh output directory outside the source project for every run.

## Safety

Use a trusted, self-contained development project in an offline test environment. Disconnect production services, credentials, accounts, real saves and online plugins first. The runner creates a copy without Saved, Binaries, Intermediate or DerivedDataCache. It rejects linked content and external project roots. A copy does not sandbox the engine. Project plugins, build rules, scripts and game code can still read files, use network services or write outside the copy. Keep source copies, logs, traces and reports private.

## Inspect a map

```powershell
$UE = 'C:\Program Files\Epic Games\UE_5.9\Engine'
$project = 'D:\Offline\Demo\Demo.uproject'
$map = '/Game/Maps/Arena'
node studio/unreal/inspect.mjs --trusted-offline --engine $UE --project $project --map $map --mode commandlet --out D:\Runs\Inventory
node studio/unreal/inspect.mjs --trusted-offline --engine $UE --project $project --map $map --mode editor --out D:\Runs\Editor
node studio/unreal/inspect.mjs --trusted-offline --engine $UE --project $project --map $map --mode game --frames 120 --trace --out D:\Runs\Play
```

- `commandlet` runs the Python editor plugin. A content-only project needs no C++ build. This produces a static loaded actor inventory. Native project modules must already be loadable.
- `editor` compiles the Game Eye module and runs its native inspection commandlet. Both editor paths capture zero gameplay frames.
- `game` compiles the module and runs a standalone game using the editor executable. Choose 1–3,600 frames. C++ projects with a custom target can supply `--target DemoEditor`. Native modes need a compiler and SDK supported by the installed UnrealBuildTool.
- `--trace` records a local CPU, GPU, bookmark and frame trace. The installed Unreal Insights CLI exports `timers.csv` from `game.utrace`. Results include startup activity. Headless launches use NullRHI and cannot measure GPU cost or prove visual quality.

For movement, replace `--frames 120` with `--scenario route.json`. One example route follows.

```json
[{"frames":60,"forward":1},{"frames":15,"right":0.5,"jump":true},{"frames":30}]
```

Only the standalone offline pawn receives movement. Forward and right range from -1 to 1. Jump applies to characters. Routes use at most 3,600 total ticks. The last sample includes a position observed after the final input. Custom controllers may ignore pawn movement. Verify the observed path in the report.

## Capture interactively

For continuous diagnostics, editor selection and waypoint testing, see the [live Unity and Unreal bridge](../live/README.md).

```powershell
node studio/unreal/inspect.mjs --project $project --prepare --out D:\Runs\Manual
```

Build and open the staged project under `Manual/Project`. In the Editor, Play in Editor or a packaged Development build of this copy, run `GameEye.Capture` in the console. It collects 120 ticks by default, then writes a GUID-named JSON file under the project’s Saved/GameEye directory. Packaged saves may be under the local app data directory. The module excludes Shipping and Test configurations. Keep the plugin out of production builds.

Start an interactive editor with `-GameEyeShaders` for optional material shader instruction counts. Shader statistics depend on the compiled platform and can be expensive. Blueprint tracing observes existing game-thread profiling signals and exceptions during capture. It never enables global instrumentation or recompiles Blueprints. Debug data may resolve graph and node identifiers approximately. A lack of events cannot establish coverage.

## Review with Studio

Copy selected evidence into a local review workspace. In `game-eye.json`, put the following object under `modules.unreal`. Use paths relative to the review workspace and omit inputs you did not collect.

```json
{
  "capture": "Play/capture.json",
  "logs": ["Play/build.log","Play/engine.log"],
  "insights": "Play/timers.csv",
  "budget": {"frameMs":16.67,"meshTriangles":200000,"pixelInstructions":500,"timerMs":8,"overlaps":100}
}
```

The report includes actor hierarchy, transforms and bounds in centimeters, mesh and material data, lighting settings, Niagara emitter configuration, rig bindings, animation and IK node types, landscape quads, collisions, loaded streaming levels, UI geometry, available game, render and GPU timings, and process memory. Coverage depends on the mode and loaded content. Counters can be absent. Nav checks project pawns onto default nav data and test up to 64 full paths toward the player. Cached UMG layout can be stale. Particle counts, per-pixel overdraw, animation correctness and reachability for custom agents need separate validation.

Logs are grouped by diagnostic category and location. Review original logs locally for full text. For external traces use Unreal Insights `TimingInsights.ExportTimerStatistics` CSV with Name, Count, Incl and Excl in seconds. The importer reports milliseconds and ranks by cumulative exclusive cost.
