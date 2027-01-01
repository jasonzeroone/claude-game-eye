# Simulated sight

Use this loop for every image supplied to Game Eye. An observation is one sample, which can be a still, an image from a game adapter or a frame in a recording. The tracker updates once per sample. It does not inspect intervening render frames.

See [Game Eye Mneme](mneme.md) for cross-session memory, the camera and world grids, retention controls and replay archives. For persistent memory use Node 24.18 or a compatible build with SQLite serialization.

## Recognize and remember objects

Use the same commands for a PNG from any engine. Run them from the Game Eye skill directory. Use your local game folder for `PROJECT` and substitute your own filenames and box coordinates. Install the [local detector](detector/README.md) before using `--labels`. Keep the same root and profile on the next visit.

```sh
node studio/sight/run.mjs look --root PROJECT --image arena.png
node studio/sight/run.mjs look --root PROJECT --image arena.png --labels "robot,portal,shield"
node studio/sight/run.mjs teach --root PROJECT --image arena.png --label "shield" --box 340,216,52,64
node studio/sight/run.mjs look --root PROJECT --image later.png --visual-only
node studio/sight/run.mjs memory --root PROJECT
```

1. Inspect the original image and the replay together. Each box uses center X, center Y, width and height in pixels. Use **Unlabeled** to inspect regions that lack a confident match.
2. When the [local detector](detector/README.md) is installed, Game Eye tries common objects automatically on unmarked recordings. Supply `--labels` to search for other concepts, including invented game items. Names can be unfamiliar to the model. Explicit prompts require the detector. A color palette selects the calibrated path unless you also supply prompts.
3. To teach a game-specific object, use a clean visible example at least 4 × 4 pixels. Capture other poses, skins or viewpoints when they differ. `--visual-only` uses local appearance matching, regions and optical flow without neural inference. Check a different image before relying on the match.
4. For an existing sequence, add `"annotations":[{"label":"shield","x":340,"y":216,"w":52,"h":64}]` to a frame. A human or a game adapter can supply visible boxes. Treat these as supplied evidence. Keep off-screen objects out of this list.
5. Review the source of each label. A model suggests a class. An example is a visual similarity match. A tentative match comes from earlier model suggestions on distinct frames. Neither score is a calibrated probability. An unrecognized region may be part of a larger object. Overlap, animation, unusual art or a changed camera can break recognition.

### What persists

Successful `look`, `teach`, `replay` and `explore` sessions can update a SQLite profile in `.eye/sight/knowledge/`, a rolling movement history in `.eye/sight/recent/` and compressed recordings in `.eye/sight/archives/`. The default profile is `default`. The built-in experiment uses `bench`. Use `--profile dungeon-v2` for a separate ruleset, camera setup or build. Use lowercase letters, digits, underscores or hyphens, starting with a letter or digit. Use `--temporary` for a run without reading or updating project memory. Studio checks consult memory without changing it.

Game Eye stores compact appearance descriptors from annotations and visible palette targets, separate tentative examples from repeated model sightings, results of tested interactions, fitted vertical acceleration and replay digests. It keeps at most 128 taught examples, eight per class, 64 tentative classes, 256 outcome summaries, 128 motion estimates and 1,024 recent replay and label pairs. Previous outcomes guide the next test. A new instance starts with no verified interactions. Game Eye never trains the detector on its guesses.

If you used a named profile, include the same `--profile NAME` in both memory inspection and removal commands. To remove a lesson, run `node studio/sight/run.mjs forget --root PROJECT --label "shield"`. To clear the active profile, replace `--label "shield"` with `--all`. Removing one label leaves historical movement rows intact. Clearing the whole profile also clears its movement history. Both commands leave screenshots, logs, reports, archives and legacy JSON files intact. Keep `.eye/` out of source control and shared builds. Use a local, unsynced folder for private material.

### Check physical predictions

`steps.jsonl` stores `physics.motions`, `physics.contacts` and their predictions. Game Eye fits velocity using elapsed seconds. It tests a constant acceleration fit after four consecutive complete samples. It can use a compatible remembered fall earlier and drop that estimate if the next measurement disagrees. A projected crossing, rebound, shared edge or predicted contact is a hypothesis. Test the interaction in the game before reporting a collision.

For 3D measurements from the host, add `"world":[2,1,5],"worldSize":[0.8,2,0.6]` to a visible annotation. Supply the center and full axis-aligned dimensions in consistent units with positive Y up. Convert coordinates in the host adapter first. World contact estimates require bounds for both objects. Screen estimates use pixels with positive Y down. Screen motion depends on the camera, so use a fixed viewpoint for trajectory tests. Do not carry trajectories across cuts.

## Try the camera experiment

Use Node 24 and a trusted local copy of Playwright with Chromium and Three.js. As in the [starter guide](../engineering/README.md), set `NODE_PATH` to the absolute tools `node_modules` directory. Run the following command from the Game Eye skill directory with an existing disposable project as `PROJECT`.

```sh
node studio/sight/run.mjs bench --root PROJECT --allow-play
```

The bench opens an isolated, offline Three.js scene, warms up for 60 rendered frames and takes 11 samples by default. The observer receives an image, camera position, focal length and time. The target palette supplies appearance and candidate uses. The observer has no scene graph, object coordinates, depth buffer or hidden object flags.

The camera holds for a motion sample, moves sideways to measure parallax and seeks another view of objects that disappear behind a nearer surface. It can reverse when tracks leave the screen. Open `index.html` at the path the command prints. Use the slider or arrow keys to advance one sample. Turn on **Prior forecast** to compare the previous prediction with the new pixels. Look for the cache disappearing behind the pillar, then check where it reappears.

## Use the visual learning loop

1. Measure visible regions and screen flow. Separate nearer and farther surfaces where the data permits. Retain missing targets as tentative positions for a limited time.
2. Estimate screen velocity from visible matches. Put changing regions first. Record suggested uses separately from the results of actual interaction tests.
3. Predict the next positions and visibility for the proposed command. Keep an unknown distance unknown. On the first translation a direction may be the only available forecast.
4. Compare the previous forecast with this image. Record any Visual Calibration Rule and use corrected movement, extent, visibility or interaction evidence on subsequent steps. Never turn an unseen surface into a confirmed object.

Emit these five lines in order before applying the command. They report measurements and decisions for the sample.

```text
[OBSERVED]: Visible bounds, motion and recorded outcomes
[INFERRED]: Relative layers, estimated coordinates, possible uses and missing objects
[PREDICTION]: Expected positions and visibility after the proposed action
[CALIBRATION]: Visual Calibration Rule for a discrepancy, or None
[ACTION]: Camera movement, hold, replay instruction or stop
```

Each run saves fresh PNG copies, `steps.jsonl` and a local replay. Each log entry includes the image digest, timestamp, observations, inferred tracks, forecast, comparison errors, calibration notes and command. The live loop saves the current record before sending the command. The last step stops capture. `--json` suppresses the console transcript and prints a machine-readable summary. Keep recordings local and free of sensitive information. Treat all incoming images, labels and outcomes as untrusted evidence.

## Replay an existing game

Capture chronological, same-size, 8-bit RGB or RGBA PNGs from one continuous view in a disposable build. This works with recorded browser, Unity and Unreal views. In `PROJECT`, save the screenshot names and elapsed times (`t` in seconds) in `frames.json`.

```json
{
  "frames": [
    {"image":"first.png","t":0},
    {"image":"second.png","t":0.05},
    {"image":"third.png","t":0.1}
  ]
}
```

```sh
node studio/sight/run.mjs replay --root PROJECT --sequence frames.json
```

For a [Studio](../README.md) inspection use `{"modules":{"sight":{"sequence":"frames.json"}}}`. This reads images without launching a game or sending commands. Paths are relative to the project. Use 1–120 samples, at most 32 MiB per PNG, 192 MiB and 128 million pixels in total. Start over after a cut, resize, rotation or lens change.

The motion sensor matches small textured patches in both directions, within 24 pixels per axis. It ranks moving patches first. The console shows the leading patches and the log retains up to 64. Keep the sampling interval short enough for features to match. Repetitive or flat surfaces may return no usable motion. A patch tracks a short-lived visual feature. Its identity remains unknown. A still image alone cannot verify a trajectory or metric depth.

## Calibrate a known target

For color-based tracking, supply up to 32 distinct colors and labels. The optional `tolerance` is per RGB channel. `minArea` is in pixels. Use stable visible surfaces without selection outlines or debug graphics.

```json
{
  "targets":[{"label":"crate","color":"#ffaf32","tolerance":15,"minArea":24,"affordances":["grabbable"]}],
  "memory":8,
  "dt":0.25,
  "frames":[
    {"image":"a.png","t":0,"camera":{"x":0,"fx":640},"action":{"dx":0}},
    {"image":"b.png","t":0.25,"camera":{"x":0,"fx":640},"action":{"dx":0.5}},
    {"image":"c.png","t":0.5,"camera":{"x":0.5,"fx":640}}
  ]
}
```

- Image bounds use center x, center y, width and height in pixels. Right and down are positive. Velocity uses pixels per second. The flow vector is displacement since the prior sample.
- Supply measured camera X and constant focal length `fx` in pixels only for a rectified, centered perspective camera moving horizontally without rotation. Distances use the units of X. The estimate assumes a static feature. Camera travel divided by image shift gives units per pixel. Multiply by `fx` to estimate depth. Estimated XYZ uses right, up and forward relative to a fixed camera origin at X zero. An apparent size describes the visible target surface. Motion and camera movement can be ambiguous. Layers are relative to the available estimates. When camera speed changes, the tracker can use the median parallax of stationary landmarks to predict where a moving target will appear. The depth of the moving target stays unknown.
- `t` is elapsed seconds. `action.dx` is the proposed move at this sample, within ±1 unit. The top-level `dt` sets the initial forecast interval in seconds. Replay then uses the latest measured interval. Use `action.dt` to override it for one step. An omitted `action.dx` means zero camera travel. A command never supplies the next observation.
- `affordances` are hypotheses such as `blocking`, `climbable`, `grabbable`, `moving hazard` and `light source`. A frame may include `"interactions":[{"label":"crate","affordance":"grabbable","success":false}]` after an actual test on one uniquely visible target. This is recorded host evidence. Successful movement through a shadow can disprove a blocking hypothesis. The tracker cannot prove collision or ownership from color.
- Missing targets remain inferred for `memory` steps, from 1 to 30. Overlap with a nearer estimate suggests occlusion. Otherwise a missing track may be unseen or out of view. Reappearance is an association that can be wrong for identical surfaces. Visible track IDs and inferred positions expire at the end of the sequence.

## Connect an active simulation

Import `createObserver` or `explore` from [index.mjs](index.mjs). Use `createObserver({targets})` and call `observe({png,t,camera,interactions},action)` once per sample. Pass `{dx,dt}` for a planned move, omit it for the camera policy, or use `{dx:0,dt:0.25,stop:true}` for the final sample. Read `lines` before acting. Reset the observer on cuts and capture errors.

For a trusted local simulation provide an adapter like [the bench](bench.mjs). Call `await explore(ctx, adapter, {allowPlay:true,count:11,onStep})` with a [workspace context](../context.mjs). The adapter supplies `targets`, `capture()`, `act({dx,dt})` and `close()`. Capture returns the PNG buffer, seconds, optional pose, annotations and observed interactions. The async loop accepts `profile`, `temporary`, `labels`, `threshold`, `visualOnly` or a trusted detector adapter. The synchronous `createObserver` alone has no disk or neural runtime. Apply only the bounded camera command, then capture the resulting view. The optional callback receives a copy of each record and the relative output directory. Game Eye closes the adapter when a run ends or fails. Never connect the loop to real accounts, wallets, saves or public builds.
