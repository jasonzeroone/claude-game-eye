# Review rendered quality and optimization

Studio reads existing evidence. Use a disposable development build for collection. Keep game footage and logs local. The [capture guide](../analysis/README.md) covers optional `world`, `characters`, `visual` and `budgets` fields that also work inside `modules.quality`. Use those fields for terrain clearance, scale, clipping contacts, skeleton motion, color palettes and approved art libraries.

## Compare two browser builds

From the Game Eye skill folder, copy [the demo](../play/demo/index.html) into a test project's `game/index.html`. Use a trusted installation of Playwright and Chromium in the test project. The capture command runs project code. It requires the [offline play interface](../play/README.md) and explicit opt-in. Save this as `shots.json` in the project.

```json
{
  "entry":"game/index.html",
  "device":"TestPC",
  "settings":"default",
  "width":1280,
  "height":720,
  "seed":3,
  "actions":["learn","equip","signal"],
  "samples":60
}
```

```sh
node studio/quality/capture.mjs --root /path/to/test-project --plan shots.json --allow-play
```

Run it again after the edit. Put the two file paths returned by the collector in your project's `game-eye.json`, replacing the example IDs.

```json
{"modules":{"quality":{
  "file":".eye/quality/shots-NEW123/capture.json",
  "beforeFile":".eye/quality/shots-OLD123/capture.json"
}}}
```

Run `node studio/run.mjs inspect --root /path/to/test-project`. Each action checkpoint is compared with the same checkpoint from the earlier build. The brightness map shows the largest absolute change at each pixel within the reviewed regions. Dark pixels indicate little or no difference. A change alone does not imply a defect.

The collector waits for two animation frames after each action, then records the screenshot and browser clock. Its separate timing interval at the final checkpoint uses 30–600 browser animation frames. It does not time the actions or measure GPU cost. The default frame budget is 16.667 ms. Browser timestamp rounding can cross that threshold. Measure repeatedly and choose a budget appropriate for the device. Checkpoint images count as separate shots. For animation testing export consecutive frames from the engine.

## Analyze a camera sequence

Use this object inside `modules.quality` in place of the browser files. Provide opaque RGB or RGBA PNGs of identical resolution with increasing times. An optional approved reference replaces the first frame as the comparison target.

```json
{
  "sequence":{
    "reference":"approved.png",
    "frames":[
      {"timeMs":0,"image":"a.png"},
      {"timeMs":16,"image":"b.png","camera":{"nearM":0.3,"clearanceM":0.1,"targetM":5,"hitM":1,"hitId":"Door"}},
      {"timeMs":32,"image":"c.png"}
    ],
    "regions":[
      {"id":"knight","role":"actor","rect":[0.2,0.1,0.4,0.8]},
      {"id":"floor","role":"shadow","rect":[0,0.75,1,0.25]},
      {"id":"pool","role":"reflection","rect":[0.7,0.1,0.3,0.6]}
    ]
  }
}
```

Regions use normalized left, top, width and height. Choose up to 24, totaling at most three screen areas. Add `"cut":true` on the first frame of each new shot. Each frame may contain up to 9 million pixels, with up to 300 frames and 128 million pixels per sequence. Split longer captures into short windows.

- `lighting` compares mean brightness. `shadow` flags a lighter or flatter shadow area. `reflection` compares registered surface pixels. `detail` looks for lost edges. The default region checks full-frame lighting.
- `tile` compares opposite borders of an exactly cropped tile. Use an unprojected, single-repeat sample to check wrap seams.
- `actor` checks a three-frame window for pixels that change and immediately revert. Mark deliberate cuts. Gaps over 100 ms break the window. Flashes and moving scenery can trigger the check.
- Camera distances are measured in metres. Compare forward-axis clearance against the near plane. For obstruction, use a ray from the camera toward the target and exclude the target mesh. Omit missing channels. The analyzer cannot infer camera distances from a PNG.

## Rank optimization candidates

Use [the synthetic plan](example/game-eye.json) with `node studio/run.mjs inspect --root studio/quality/example`. Supply `optimization.after` plus an optional `optimization.before`. The same format can live in separate JSON capture files, each with its own `optimization.after`. Use `file` and `beforeFile` to identify them.

A run requires device, settings and workload labels, resolution and positive frame durations in milliseconds. The labels are declarations. Include camera path, quality tier, seed and capture method in the workload identity. The browser helper derives its workload from action order, browser version and seed. Studio suppresses timing deltas if the labels, resolution or sample counts differ, or if either run has fewer than 30 frames. Each compared metric requires complete coverage. The report shows absolute and percentage changes in p95. Repeat the experiment under matched conditions before attributing improvements to a specific edit.

Each object needs a unique ID. Supply only available counters. Use comparable per-object costs in milliseconds, such as p95 from the same trace window. The ranking uses the larger of CPU and GPU time. Repeated visible mesh and material combinations are candidates for instancing when marked static. Confirm render passes, shader variants, shadows and hardware support. An object outside the camera may still be needed for a reflection or shadow.

Texture targets assume one texture covers a surface and allow 25% more pixels than the largest observed extent. Tile counts and UV atlas utilization can change the target. Each UV sample compares texel lengths on two perpendicular surface spans in metres. The first LOD distance projects an object's diameter to 20% of the vertical viewport under a perspective camera. Supply `verticalFov` in degrees. Shader, particle and physics flags identify candidates for controlled experiments. The analyzer never edits a mesh, material or quality setting.
