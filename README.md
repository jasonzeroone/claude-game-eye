# Game Eye 5.9 for Codex and Claude Code

**Developed by YellowStone Collections**, based on the original Game Eye by [JasonZeroOne](https://github.com/jasonzeroone).

Game Eye helps you reproduce a bug, see what changed and check the fix. Run a local playtest, inspect Unity or Unreal, or start with a game build, model or image.

[Open the desktop guide](plugins/game-eye/skills/game-eye/studio/app/README.md) · [Connect a live editor](plugins/game-eye/skills/game-eye/studio/live/README.md) · [Try 5.5 in a disposable project](plugins/game-eye/skills/game-eye/studio/development/README.md)

![Game Eye labels the floor, sphere, box and cone in the demo](plugins/game-eye/images/what_claude_sees.png)

Both plugins load [the same skill](plugins/game-eye/skills/game-eye/SKILL.md) and Node.js tools. You can use either host independently.

## Game Eye Mneme in 5.9

[Keep project memory between sessions](plugins/game-eye/skills/game-eye/studio/sight/mneme.md). Mneme tracks camera and world positions separately, ranks observations and keeps replay archives. A read-only MCP tool helps assistants recover specific evidence in a project without loading its entire history.

## Object recognition and memory in 5.8

[Inspect a screenshot or teach an object](plugins/game-eye/skills/game-eye/studio/sight/README.md#recognize-and-remember-objects). Game Eye can recognize a learned sprite or prop on another visit, compare a predicted trajectory with the next frame and remember interaction results for that project. A [local detector](plugins/game-eye/skills/game-eye/studio/sight/detector/README.md) adds searches by description. Keep the model and runtime outside the plugin.

## Simulated sight in 5.7

[Run a vision experiment or replay your game](plugins/game-eye/skills/game-eye/studio/sight/README.md). Move a camera past a pillar, watch a cache disappear and compare the predicted position to where it returns. The offline viewer separates measured pixels from inferred locations and gives each frame a record of the prediction, correction and next command.

Use ordinary screenshot sequences for motion tracking. Use calibrated camera movement and distinctive visible targets to estimate distance. No engine object list is required.

## Game engineering in 5.6

[Create Signal Keep or check your game](plugins/game-eye/skills/game-eye/studio/engineering/README.md) with the [30 engineering rules](plugins/game-eye/skills/game-eye/studio/engineering/rules.md) shared by Codex and Claude. Walk around the tower in 2D and 3D, toggle Vision with F1, try a mock repair, then inspect the mobile and desktop captures. The report separates observed frame errors from the checks that need a reviewer.

The starter includes a fixed-step simulation, procedural rigs and effects, a mock inventory and server-side replay example. WAX, EVM and Solana drivers accept host-provided transports. The demo runs offline and cannot pay out rewards.

## What changed in 5.0 through 5.5

- **5.0** maps systems, recipes, dependencies and likely failure points in synchronized traces.
- **5.1** turns a demonstration into a test, reduces failures and compares candidate fixes in disposable copies.
- **5.2** explores procedural worlds and models combat, quests, player behavior, economies and strategy battles.
- **5.3** adds [Unity project review](plugins/game-eye/skills/game-eye/studio/unity5/README.md), an [Unreal Editor panel](plugins/game-eye/skills/game-eye/studio/unreal5/README.md) and generated tests for each engine.
- **5.4** compares concept art and captures, checks animation and audio tracks, and operates dedicated offline Appium test sessions.
- **5.5** adds the scenario builder, test confidence, migration rehearsals, overnight runs, daily project notes and build-specific approval records.

See the [engineering assessment](plugins/game-eye/skills/game-eye/studio/development/assessment.md) for all 20 sections, evidence types and limits. Start with the [training project](plugins/game-eye/skills/game-eye/studio/development/README.md) before enabling any interactive tests.

## What changed in 4.0 through 4.5

- **4.0** opens a dedicated desktop window with projects, tasks, schedules, recordings and a 3D scene inspector.
- **4.1** connects to live Unity and Unreal test sessions. Pause on a fault, select an object, follow a waypoint or inspect a captured route.
- **4.2** turns design requirements into checks, maps dependencies and finds the first recorded state difference. Compare candidate fixes in disposable folders.
- **4.3** compares matched [rendered captures](plugins/game-eye/skills/game-eye/studio/quality/README.md), checks world routes and flags slow objectives and repeated inputs.
- **4.4** adds [endurance runs](plugins/game-eye/skills/game-eye/studio/endurance/README.md), local multiplayer clients, economy simulations and [offline transaction recovery](plugins/game-eye/skills/game-eye/studio/labs/README.md).
- **4.5** adds rule packs, reusable checks, repair history and package-specific install, update, save, offline and uninstall evidence.

## Run a Studio inspection

From this checkout, run the example with Node.js 22 or later.

```sh
node plugins/game-eye/skills/game-eye/studio/run.mjs inspect --root plugins/game-eye/skills/game-eye/studio/example
```

Open the dashboard path printed in the terminal. The example uses fictional game data. Try changing the drop table or the blocked cells on a copy and inspect it again.

- [Studio](plugins/game-eye/skills/game-eye/studio/README.md) combines evidence, release checks and issue history. Export JSON, print a PDF or open a second report to compare games.
- [Unreal Engine](plugins/game-eye/skills/game-eye/studio/unreal/README.md) supports Editor inventory, a native development plugin, scripted movement, Blueprint diagnostics and Unreal Insights timer exports.
- [Autonomous play](plugins/game-eye/skills/game-eye/studio/play/README.md) explores actions exposed by a disposable game, records decisions and creates replayable failure cases.
- [Analysis](plugins/game-eye/skills/game-eye/studio/analysis/README.md) checks navigation, motion, frame timing, UI, image references and audio. [Device checks](plugins/game-eye/skills/game-eye/studio/devices/README.md) separate simulated browser profiles from measurements collected on hardware.
- [Local workflow](plugins/game-eye/skills/game-eye/studio/workflow.md) covers design simulations, build checks, approved source edits and the read-only MCP server.

## Verify a change

Start from a working local game. Ask either assistant to “Use Game Eye to record
a baseline for Sands Era II before editing, then replay the same screens and
show me new, unresolved and fixed issues.” The [QA guide](plugins/game-eye/skills/game-eye/qa/guide.md)
covers the prerequisites and commands for Sands and other offline browser games.

Each run creates a local dashboard with screenshots, recordings when enabled,
issue locations and a history of prior runs. Compare images with a split view
or highlight changed pixels. Game Eye checks whether controls are reachable
and whether the replay reached each checkpoint. Review differences in moving
scenery separately from interaction failures.

The [Unity Editor inspector](plugins/game-eye/skills/game-eye/unity/editor/README.md)
examines a temporary project copy. It reports scene objects, cameras, lights,
terrain, meshes and animation bindings. In an offline test scene you can also
sample 120 Play Mode frames. Attach each scan to its corresponding QA run.

## Install from this checkout

Use Node.js 22 or newer. Rendering requires Chrome, Edge or Chromium. The text report for GLB and glTF files runs with Node alone.

Open a terminal **at the root of this checkout**. Run the commands for the host you use. To use both, run both pairs. Keep the checkout available so the local marketplace can find it.

### Codex

Use a Codex CLI with `codex plugin` support.

```sh
codex plugin marketplace add .
codex plugin add game-eye@yellowstone-game-eye
```

Start a new session in your game project. Select **Game Eye** in the skill picker or ask “Use Game Eye to inspect my local game and show me what's under the center of the camera.”

### Claude Code

```sh
claude plugin marketplace add jasonzeroone/claude-game-eye
claude plugin install game-eye@jasonzeroone
```

Start a new Claude Code session in your project and ask “Use Game Eye to show me eight views of `models/hero.glb`.”

Already have 1.0? Run `claude plugin marketplace update jasonzeroone` and then `claude plugin update game-eye@jasonzeroone`. To install from a downloaded copy, use `claude plugin marketplace add ./` in its root folder. For Codex the marketplace is called `yellowstone-game-eye`.

## Try it without installing

Run this from the repository root to inspect a rotating box, a ball, a cone and a floor.

```sh
node plugins/game-eye/skills/game-eye/templates/eye.mjs --serve plugins/game-eye examples/demo.html status scan "aim 0.5 0.5" "probe 48 16" view
```

The center ray should hit `red_box`. The distance changes as the box rotates. The driver prints one JSON line per command. Open the PNG path in the `view` result. Logs and pictures are saved under `.eye/`.

## What to ask

| Input | Example request | What Game Eye can check |
|---|---|---|
| Three.js game | “What blocks the door?” | Named ray hits, distances, visibility and camera angles |
| Canvas 2D game | “Which sprite is under the cursor?” | Hit boxes and draw order supplied by the game |
| Other browser game | “Show me the HUD after clicking Start.” | Screenshots, input, errors and state exposed by the game |
| GLB or glTF | “Which part is the heaviest?” | Triangles, draw calls, textures and budget checks in the exported file |
| Model or image | “Show the model from all sides.” “Sample the sprite color.” | Model views, reference overlays, pixel values and zoom |

Models and images open directly. A live game needs a development-only integration. Ask the host to set up Game Eye in the project or follow [the attachment guide](plugins/game-eye/skills/game-eye/SKILL.md#1-attach-to-a-live-game-or-app). Exclude `eye.js` and its adapters from release builds.

### Sands Era II in Unity

Ask Codex to “Use Game Eye to check the Capital on a 390 × 844 screen, then inspect the camera and center hit in Nile Crossing.”

Game Eye runs the existing Era II preview with a disposable founder. It checks HTML controls on Capital, Army, Lands and Marches. In Nile Crossing, it reads Unity’s camera, UI Toolkit controls, renderer bounds, mesh triangles and physics hits on demand.

The first run requires the local Sands checkout with its development dependencies, Unity CLI, and the project's Editor version with WebGL support. From this checkout in PowerShell, set `$era` to your `SandsUnity.local` directory.

```powershell
$era = Join-Path $HOME 'Projects/SandsofConquest/SandsUnity.local'
$tools = './plugins/game-eye/skills/game-eye/sands'
node "$tools/build.mjs" $era
node "$tools/run.mjs" --project $era --size 390x844 status controls actors view
node "$tools/run.mjs" --project $era crossing unity "unity 0.5 0.395" view
```

The builder uses a separate project copy and caches the player under `GameEye/EraII` in local application data. Rerun the build command after changing Unity inputs. The [inspection guide](plugins/game-eye/skills/game-eye/sands/inspect.md) explains how to interpret each result. Set `SANDS_ERA_II` to the same directory to include the live WebGL checks in `node --test`.

### Other Unity projects

Use the Editor inspector for trusted local projects and the model report for exported assets. A development build of Unity WebGL can expose the browser controls above through `attachEye`. To identify in-game objects or measure depth, provide a Unity-side bridge that exposes those values. Use Unity's own tools to capture native players and measure performance on the target device.

## Local files and network access

- Use trusted local projects. The driver can evaluate code, send input and run commands inside the page. It normally starts a fresh temporary browser profile. Use `--port` only with a dedicated debugging browser.
- `--serve` and `--model` serve the selected folder on loopback for the run. Keep unrelated files outside it. Review screenshots and logs for private information before sharing.
- The demo and viewer load Three.js 0.187.0 from unpkg by default. For offline viewing, pass `--vendor path/to/three` with `--model`. For the demo, put a local Three.js distribution under the served folder and use `"examples/demo.html?vendor=/vendor"` if the folder is named `vendor`.
- Game Eye requires no separate account or API key. Your coding assistant and the page you open may use their own network connections.

## Verify a checkout

Run `node --test` with a Codex CLI and a Chromium browser available. The tests use temporary directories for the Codex profile and browser project. With Claude Code installed, run `claude plugin validate . --strict` and `claude plugin validate ./plugins/game-eye --strict` to check its manifests.

Set `GAME_EYE_TEST_PROJECT` to a trusted folder containing Playwright to include
offline HTML replay tests. For the Unity and WebGL tests, follow the
[Editor guide](plugins/game-eye/skills/game-eye/unity/editor/README.md#verify-the-integration)
and set `SANDS_ERA_II` as described above. Use `node --test --test-concurrency=1`
for the complete suite on one workstation.

## License

[MIT](LICENSE). Original Game Eye by [JasonZeroOne](https://github.com/jasonzeroone). Versions up to 5.9 developed by YellowStone Collections.
