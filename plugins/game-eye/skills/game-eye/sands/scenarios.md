# Compare Sands Era II runs

Follow the [local preview setup](inspect.md) to check the Unity player. Run the commands
from one working directory and set `$skill` to the directory containing Game Eye's
`SKILL.md`. Use the trusted local `SandsUnity.local` checkout as `$era`.

```powershell
node "$skill/qa/run.mjs" before --project "$era" --sizes 390x844,844x390,1280x720 --record
# Make the intended changes. Check the Unity player again and rebuild if stale.
node "$skill/qa/run.mjs" after --project "$era"
```

Open the report path printed after each run. An incomplete baseline cannot replace the
previous baseline. The saved scenario determines the sizes, order and recording settings
for each subsequent comparison.

The default route goes from Capital to Army, Lands, Marches, Capital and Crossing.
To shorten it, pass e.g. `--steps Capital,Marches,Crossing` to `before`. Use up to 32
checkpoints. A repeated screen receives a numbered checkpoint. Consecutive visits
to the same screen sample it again without pressing a button.

After Crossing, only `Company1`, `Company2` and `Company3` are allowed. For example,
`--steps Capital,Crossing,Company2,Company3` selects two companies and checks
that the selection marker reaches each company in Unity world coordinates.
This test selects units without issuing orders or advancing a player march.

Each size starts a new disposable founder in the loopback preview. Only the named
destinations are supported. Crossing opens the Palace pin and enters a test encounter.
A failed interaction stops that route and marks the intended checkpoint incomplete.
Review its screenshot, and check the recording if enabled. `--record` requires
Playwright's local FFmpeg executable and produces one WebM per size.

## Interpret the evidence

- The browser simulates touch for widths up to 1024 or heights up to 480 CSS pixels.
  Other sizes use mouse clicks. Both wait for controls to receive input and for the
  intended screen to load. A physical phone still needs a separate test.
- The runner requests reduced motion and disables CSS animation for screenshots.
  Unity and time-dependent effects can still differ between runs.
- HTML controls report five sample points, including the center. Unity buttons report
  center picking in UI Toolkit plus a check for HTML covering the canvas. Coordinates
  use viewport CSS pixels. Inspect warnings for intentional crop or scroll behavior.
- Frame timing covers 20 browser frame intervals per checkpoint under software rendering.
  Use the Unity profiler for engine costs and a target device for player performance.
- In `session.json`, `fingerprint` identifies the Unity inputs. `bridgeFingerprint` covers
  the local preview script and top-level Bridge JS, CSS, HTML, PNG, WebP and SVG files.
  Keep the checkout unchanged throughout each run.
