# Mobile testing lab

Use a dedicated offline test build and disposable device profile with synthetic accounts and saves. Never attach a personal phone, production account or wallet. Keep both the application and its test hooks disconnected from production. Only the separate command below can send input. Studio reads saved evidence.

## Prepare a session

Create a trusted, existing Appium session with the test app in the foreground. Use UiAutomator2 on Android or XCUITest on a supported Mac and iPhone/iPad setup. Use native context, zero implicit element wait and a local Appium base path of `/`. Keep the session alive for the entire lab. Game Eye uses IPv4 loopback, checks the foreground app against the exact package or bundle ID and never installs, resets or uninstalls apps. Start with a short script. Appium may change device orientation or send Home to test resume. Keep the device dedicated to this job.

Save a course such as the following under the test root. Use project-specific marker names. Each `expect` names a native accessibility ID that first appears after the action. An existing marker cannot verify the action. A missing fresh marker fails the step and stops the course. A stale marker or an action without an outcome stays unverified. Rotation, resume, screenshot and endurance operations also make direct driver observations.

```json
{
  "build": "dev42",
  "scenario": "intro",
  "steps": [
    {"id":"start","op":"touch","fingers":[[0.5,0.7]],"expect":"Started"},
    {"id":"zoom","op":"touch","ms":400,"fingers":[[0.35,0.5,0.1,0.5],[0.65,0.5,0.9,0.5]],"expect":"Zoomed"},
    {"id":"wide","op":"rotate","orientation":"LANDSCAPE","expect":"WideLayout"},
    {"id":"map","op":"screen"},
    {"id":"pause","op":"resume","ms":1500,"expect":"Resumed"},
    {"id":"notification","op":"interruption","expect":"InteractionRestored"},
    {"id":"pressure","op":"lowMemory","expect":"CacheRebuilt"},
    {"id":"lost","op":"offline","expect":"OfflineBanner"},
    {"id":"back","op":"reconnect","expect":"QueueRecovered"},
    {"id":"jump","op":"controller","ms":10000,"expect":"GamepadJumped"},
    {"id":"loop","op":"endurance","count":61,"ms":10000}
  ]
}
```

Run one command at a time from the Game Eye skill directory. Replace the example label, session and app with your approved test target. Include `--simulator` for emulators and simulators. The operator is responsible for accurate device identification.

```text
node studio/mobile5/run.mjs android --root lab --plan course.json --label pixel --app org.example.offline --session local-session --offline-test-device --allow-play
node studio/mobile5/run.mjs ios --root lab --plan course.json --label phone --app org.example.offline --session local-session --offline-test-device --allow-play
```

- Use `--port 4723` to select the local Appium port. For Android, optionally supply `--adb <absolute-adb-executable> --serial <same-device-serial>` to read battery temperature and the recent foreground gfxinfo window. Verify that the serial belongs to the selected Appium device. ADB is read-only.
- Each finger is a normalized viewport point or start/end pair. One to five touch pointers run together. Appium synthesizes gestures on the attached device.
- Rotation accepts `PORTRAIT` or `LANDSCAPE`. Game Eye attempts to restore the original orientation at the end while the target still has focus. Check orientation manually if the device disconnects. Resume verifies a background state, activates the specified app, then rechecks focus.
- Recovery steps require **app-owned debug hooks**. Expose one accessibility button for each of `GameEye.Emit.interruption`, `GameEye.Emit.lowMemory`, `GameEye.Emit.offline` and `GameEye.Emit.reconnect`. Wire them to the same handlers as your interruption, memory-warning and disposable network adapters. Expose the expected marker only after validating recovery, state continuity or queue behavior. These are application-level drills. They never change system networking, allocate excessive memory or trigger real calls.
- For a connected controller test, use the controller at the indicated step. Show the marker only for an actual controller event. Android also supports synthetic `button` values A, B, X, Y, Up, Down, Left, Right and Start. Mapped events and observed controller input are labeled separately.
- Endurance samples the current workload. Start a repeatable loop in the test app first. Gather 2–1,200 samples up to two hours of requested delay per course. Drain needs at least a minute of valid unplugged readings. Supported Apple sessions may supply advanced battery temperature. Unknown readings stay unverified under the corresponding budget.
- A screen step decodes an RGB/RGBA PNG up to 4096 pixels per side. It stores only a 32 × 32 normalized RGB grid and dimensions. Treat even reduced screen data as private.

## Compare device runs

The CLI returns a relative file for each run. Reference the actual files in `game-eye.json` and run `node studio/run.mjs inspect --root lab`.

```json
{
  "modules": {
    "mobile5": {
      "files":[".eye/mobile5/run-first/device.json",".eye/mobile5/run-second/device.json"],
      "requirePhysical":true,
      "targetHz":60,
      "minMinutes":10,
      "maxBatteryC":43,
      "maxDrainPctHour":15,
      "channelTolerance":16,
      "maxChangedPct":8
    }
  },
  "gate":{"required":["mobile5"],"blockUnverified":true}
}
```

The first device in each build, scenario and device-kind group is the reference. Use unique labels, matching start states, warmed workloads, comparable sampling windows and the same checkpoints. A changed region exceeds the per-channel tolerance. Review composition and aspect ratio before judging a visual difference. The report includes p95 frame time, missed budget, frame-source-aware deltas, peak battery temperature, battery drain in percentage points per hour, observed checks and rendering deltas in `mobile-comparison.json`.

For engine frame profiling on either platform, use a copy of the run file and populate `frameSource` with `engine` and `frameMs` with measured positive frame durations for that exact workload. Do not put an estimated frame rate in that field. Empty timings produce an unmeasured result. Tests in `tests/mobile5.test.mjs` use synthetic loopback drivers without a physical device.

Driver references include the [XCUITest commands](https://appium.github.io/appium-xcuitest-driver/latest/reference/execute-methods/), [UiAutomator2 commands](https://github.com/appium/appium-uiautomator2-driver/blob/master/lib/execute-method-map.ts) and [Android driver commands](https://github.com/appium/appium-android-driver/blob/master/lib/execute-method-map.ts).
