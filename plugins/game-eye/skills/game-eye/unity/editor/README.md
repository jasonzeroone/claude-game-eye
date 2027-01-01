# Inspect a Unity scene

Run from the game workspace with Node 22+, the Unity CLI and the project's
matching local Unity Editor. The inspector uses Unity's Animation, Terrain
and JSON modules. Set `$editor` to this directory. Give each inspection
a fresh output directory **outside** the Unity project.

```powershell
node "$editor/inspect.mjs" --project ./SandsOfConquest --scene Assets/Scenes/Delta.unity --out .eye/delta-before
```

Use a trusted local development project with its packages available locally.
Game Eye copies only Assets, Packages and ProjectSettings into a temporary
directory, adds its Editor script there and opens the requested scene in Unity
batch mode. It never enters Play Mode or modifies the source scene. Unity
can run project importers, Editor scripts and edit-mode behaviours during loading.
A copy isolates project files. Editor code still has your normal system
permissions and network access. Never inspect a
project that contacts production, loads personal saves at startup or has live
credentials. Linked files, junctions and file-based package references are unsupported.

The command returns the path to `editor.json` and a summary. Keep the report and
`editor.log` local. An unsuccessful run exits nonzero. Check the log for
missing packages, licence problems or compiler errors before trying a fresh
output directory. Game Eye removes the temporary project after the run unless
you request `--keep-copy` and the inspection succeeds. If Windows keeps a file
locked, the command prints the temporary path for later cleanup.

## Read the evidence

- Edit Mode lists saved scene objects and their component types, active
  flags, camera settings, light settings and Animator controllers. Objects
  built by scripts during play are absent. In particular, Era II builds much
  of its world at runtime. Use the [Sands preview](../../sands/inspect.md)
  for runtime evidence.
- Triangle totals count enabled MeshRenderer and SkinnedMeshRenderer
  instances with triangle topology. The count includes off-camera objects and
  LODs. `placementChecked` identifies the objects checked for duplicate
  placements of the same static mesh at exactly the same transform.
- Terrain clearance compares each mesh's world bounds bottom with the
  first active Unity Terrain surface below or above its center, skipping
  holes. Absolute gaps over 0.1 world units prompt review. Inspect bridges,
  slopes, foundations and decorations before calling a placement a bug.
  Mesh-based ground receives no sample.
- Lighting checks find active lights with zero intensity, black color or an
  empty culling mask. Baked output, exposure and perceived brightness still
  need visual inspection. Animation checks look for missing controllers,
  zero speed, empty clips and missing transform paths. Runtime bindings,
  retargeting and Playables can explain these warnings.
- Inspection time and allocated memory refer to the Editor inspection.
  Batch reports set unavailable Play Mode metrics to null.

## Inspect live Editor frames in an isolated copy

Add `--keep-copy` to the command, then open only the temporary project at the
returned `copy` path. Open its copy of the target scene. Use **Tools → Game
Eye → Inspect active scene** to inspect the current hierarchy in Edit or
Play Mode. This menu requires the temporary project's marker file.

Only enter Play Mode in a fully offline test scene with disposable state.
Cloned projects may still share PlayerPrefs and persistent paths with the
original. For Sands gameplay, keep using the disposable WebGL preview.
In a safe test scene, use **Tools → Game Eye → Profile 120 Play Mode frames**.
Keep the active scene open and running until Unity logs the report path.
Exiting Play Mode, changing scenes or reloading scripts cancels the sample.

The menu saves timestamped JSON in the copy's `GameEyeReports` directory.
Each sampled frame includes its frame number, unscaled frame time in ms,
Editor allocation in MiB, draw calls, rendered triangles and GC bytes.
The Editor may skip frames between samples. A value of -1 marks an
unavailable counter. The report includes the nearest-rank p95 frame time,
peak allocation and base-layer Animator state changes. An unchanged Animator
can be intentional. Use the target device to measure player performance.

Studio uses main camera positions for a frame-time heatmap. Texture memory
and frame timing depend on Editor and platform support. Where available,
the profile records main-thread time excluding Present wait and GPU frame
time from Unity's FrameTimingManager. These measurements can arrive late.
Unavailable counters remain -1. Mesh exports also include renderer state,
missing material or shader slots, and the parent LOD group's level count.

The same profile stores timed world positions for enabled Animator objects.
Initialized Animators add base-layer state and transition data. Consecutive
frames with applied root motion also support root displacement checks.
For humanoids with physics enabled, a short downward ray near each foot
estimates sole clearance and ground alignment. A ray that misses or hits
the actor's own hierarchy yields no contact sample. These estimates can
misread moving platforms, joint orientation and intended slides.

To inspect the profile, copy the JSON into a local test workspace and
set `modules.analysis.editor` in a [Studio plan](../../studio/analysis/README.md)
to that project-relative path. Older captures without poses can still
supply object bounds and frame counters.

Copy out any reports you need, close the temporary Editor and discard only
the temporary copy.

## Verify the integration

Run `node --test tests/editor.test.mjs` in the Game Eye checkout. Set
`GAME_EYE_EDITOR_PROJECT` to the Era II Unity project for the copied Delta
scene test. Set `GAME_EYE_EDITOR_FIXTURE=1` with Unity 6000.7.0f1 installed
to check the menu and diagnostics against a synthetic scene with known
terrain, lighting, animation and mesh issues.

For the Play Mode test, set `GAME_EYE_MOTION_FIXTURE` to the installed
Unity 6000.7.0f1 Editor executable path. Run
`node --test tests/analysis-motion.test.mjs` in the checkout. The test
creates a temporary offline project, tracks a moving Animator for 120
frames and checks the resulting report in Studio.
