# Game Eye Desktop

Open several local projects in a dedicated Chromium window. Inspect a scene, locate flagged objects, review measurements and recordings, and run the same inspection plan used by [Studio](../README.md). The desktop needs Node 22 or later, a trusted Playwright installation with Chromium, and a graphical session. It starts with a temporary browser profile and opens no listening network port.

## Build a test

Choose a project. If it has no plan, **Set up** creates a new game-eye.json. A running [live adapter](../live/README.md) connects automatically when you select its project. Desktop displays the last received state only while it is fresh.

Open **Scenarios** and choose a saved version or a new sequence. Drag actions from the toolbar or click to add them. Reorder with drag or Alt and the arrow keys. Add expected state to the steps that prove a mechanic. **Save new version** leaves earlier versions intact. **Replay** requires both the launch flag and confirmation of a trusted offline browser build. Stop preserves the draft. Use [the tutorial](../development/README.md) for a working game.

## Launch

Run these commands from `plugins/game-eye/skills/game-eye`. If you already have Playwright with WebSocket routing and its Chromium browser, point `-Runtime` at that trusted `node_modules` directory. The desktop tests used Playwright 1.63.0. Otherwise install them separately from the game under test. The initial installation requires internet access.

```powershell
$runtime = Join-Path $HOME 'GameEyeRuntime'
npm install --prefix $runtime --ignore-scripts --no-audit --no-fund playwright
& "$runtime/node_modules/.bin/playwright.cmd" install chromium

& ./studio/app/Start-GameEye.ps1 -Demo -Runtime "$runtime/node_modules"
& ./studio/app/Start-GameEye.ps1 -Projects 'D:\QA\Harbor','D:\QA\Forest' -Runtime "$runtime/node_modules"
```

The Node launcher works on other platforms too. Set `NODE_PATH` to your trusted runtime's `node_modules` directory if Playwright is outside the Node module search path.

```sh
node studio/app/run.mjs --demo
node studio/app/run.mjs --root /qa/harbor --root /qa/forest
```

The demo creates a fresh temporary **Harbor Watch** project and runs real checks on synthetic geometry and timing data. Try **Locate** on an issue, orbit the scene, then switch to **Tasks** and mark the item **Working**. Run another check and use **History** to compare the two reports.

## Inspect a project

- Supply up to 32 project directories at launch. Use the project selector to switch. The engines button lists installations found in standard Unity Hub, Epic Games and Godot locations. Detection does not launch the editor or test its compiler.
- **Run checks** uses the selected project's `game-eye.json`. **Refresh** reloads the plan and reports. Results live in `.eye/studio`. **Schedule** starts within seven days and can repeat up to 96 times with 1–1,440 minutes between the end of one inspection and the next start. Schedules run only while this window is open. **Stop** cancels pending checks and interrupts the current worker. A changed plan or a failed worker cancels the rest of its schedule. Game files referenced by the plan can change between runs.
- **3D scene** uses an active editor feed first, then a selected run's saved world graph, then the current plan's adapter snapshot or analysis capture. Check the caption when reviewing older reports. The canvas draws approximate bounds in meters, up to 2,000 saved objects and 6,000 links. Drag or use arrow keys to orbit, Shift-drag to pan, and scroll to zoom. Use **Top** for a map and **Fit** to reset. Select a box or choose its name in the inspector.
- **Live camera** shows a recent capture from a connected Unity or Unreal editor. A missing or stale heartbeat disables controls and hides the image. Camera images expire after five seconds. **Performance** displays up to 300 timing samples. The chart prioritizes an active session, then endurance or quality samples from the selected run, then the current plan. Live polling samples the editor about every 650 ms and can miss short spikes.
- **Findings** and **Tasks** show up to 1,000 findings per run. Task changes persist in `.eye/app/<run>.json`. Marking an item **Done** leaves its evidence and release decision unchanged. Rerun checks to verify a fix. **History** and **Recordings** cover the latest 100 runs. **Watch** plays a Studio playtest WebM up to 256 MiB.

## Permissions

Use only trusted disposable local projects. Keep accounts, credentials, wallets, production services and player saves separate from these projects. The viewer serves only its packaged UI and approved project media through Playwright's request interception.

- Passive checks can write reports. Plans containing `play` require `--allow-play` (PowerShell `-AllowPlay`) and a confirmation in the window. This permits running game code. Review the build and its dependencies before confirming a run or schedule.
- Editor commands require `--allow-control` (PowerShell `-AllowControl`) and a current editor session explicitly marked disposable. **Select in editor**, **Capture**, **Pause**, **Break on fault** and the overlay act on that session. Reconnect if the session changes. Camera capture needs a rendering editor.
- Launch flags apply to all projects in this window. Open a separate window without those flags for read-only editor access.
