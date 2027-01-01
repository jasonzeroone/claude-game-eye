# Sands of Conquest Era II

Resolve `<sands>` to the directory containing this guide in the installed skill.
Find `SandsUnity.local` in or above the working directory, or in the user's
`Projects/SandsofConquest` checkout. Confirm the folder contains
`Checks/Screen02-local/preview.cjs` and `SandsOfConquest/Assets/Scenes/Delta.unity`.
Use only the trusted local Era II checkout. Run the following commands from
`SandsUnity.local` so the generated `.eye/` directory stays with the local preview.

## Inspect

To replay the same route before and after a change, use [the Sands scenario guide](scenarios.md).
For a single probe, use the commands below.

```sh
node "<sands>/build.mjs" . --check
node "<sands>/run.mjs" --size 390x844 status controls actors view
node "<sands>/run.mjs" --size 1280x720 "visit Army" controls view "visit Marches" view
node "<sands>/run.mjs" crossing unity "unity 0.5 0.395" view
```

If no current player exists, run `node "<sands>/build.mjs" .` first. This may take
several minutes. Unity CLI compiles a copy of Assets, Packages and ProjectSettings
with the probe into a separate local cache. It requires the matching Editor with
WebGL support. Changes to these inputs require a fresh build. The preview reads
the current browser interface from the checkout on every run.
On Windows, read the cache under the user's `AppData/Local/GameEye/EraII`.
Use the host's normal approval flow if Unity or the test browser needs to launch
outside the sandbox. Keep `--check` read-only.

Each JSON row records the Unity input fingerprint. To reproduce a specific older
player, pass `--snapshot <64-character fingerprint>` to `run.mjs`. A row with
`current: false` uses earlier Unity code with the current browser interface.
Report that distinction. For current verification use the default without this flag.

Each invocation opens a fresh local founder with simulated providers. The runner
loads the project's Playwright and esbuild packages, replaces four WebGL assets
in the test browser and blocks requests outside the local preview. For `crossing`
it supplies a test crossing in the Palace view, without advancing a real march.
Do not use this integration with a live account, wallet, production host or Classic.
Keep the probe files out of the game project and its release builds.

## Read the results

Commands run left to right. Quote commands with arguments. Inspect the exit code
and JSON lines, then open the returned PNGs. A failed run may contain partial
results. `view` captures the next frame, which may differ from the sampled frame.

- `status` reports the active screen and viewport. `errors` includes browser warnings.
  Headless frame times do not measure performance on a player's device.
- `controls` checks the center and four interior points of each on-screen HTML control.
  `clickable` describes the center. `hitCount` includes all five samples.
  `aim x y` and `probe 16 9` sample the topmost DOM elements. `scan` lists their bounds.
  `actors` reports Capital sprite draw positions before cropping or occlusion.
- `visit Army`, `visit Lands`, `visit Marches` and `visit Capital` change the HTML screen.
  `crossing` enters the Unity scene. Start a new run to return.
- `unity x y` samples the Unity frame, camera, UI Toolkit buttons and a ray. Coordinates
  run from 0 to 1 starting at the top left. The default is the center. Use `controls`
  for HTML above Unity. The underlying camera can see through that overlay.
- `mesh` is the closest two-sided triangle on a readable mesh along this ray.
  Distance starts at the near plane. Transparency and shading can change what is
  visible. `physics` is a separate 3D collider query excluding triggers. A miss
  does not rule out a mesh. `objects` samples up to 64 distinct renderer names.
  `inFrustum` concerns bounds only. `ui.buttons` lists up to 64 button rectangles.
  `centerHit` measures picking at the center, separately from whether it is enabled.
