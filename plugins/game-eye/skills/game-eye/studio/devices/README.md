# Device checks

Use the Studio inspector to analyze recorded measurements. Use the separate collection commands below only on a trusted, disposable test build. Run commands from the Game Eye skill directory.

## Import existing measurements

Save this as `game-eye.json` in the test project. Replace the example timings with measurements from your own build.

```json
{
  "name": "Lab device checks",
  "modules": {
    "devices": {
      "results": [
        {"label":"PC","platform":"windows","kind":"physical","targetHz":60,"frameMs":[12,14,21,13]},
        {"label":"TestPhone","platform":"android","kind":"physical","targetHz":60,"frameMs":[15,17,20,15],
         "width":1080,"height":1920,"batteryPct":65,"batteryC":31.2,
         "checks":[{"id":"jump","passed":true}]}
      ]
    }
  }
}
```

```sh
node studio/run.mjs inspect --root /path/to/project --plan game-eye.json
```

To reuse a collection, replace the devices object with `{"file":".eye/devices/run-XXXXXX/measurements.json"}` using the exact relative path printed by the collector. The file holds a `results` array. Studio never connects to a device or launches a browser from this module.

- Give each measurement a unique short label with no spaces. Supported platforms are windows, macos, linux, android, ios, ipadOS and chromium. Label each row physical or simulated. Chromium profiles are always simulated.
- Supply positive frame durations in milliseconds. The report computes a nearest-rank p95, maximum, and percentage over the target frame budget. A 0.25 ms tolerance accommodates timestamp rounding. A high p95 produces a warning. Without samples the report shows a missing measurement. For native games that draw outside the Android UI renderer, use engine or platform profiler timings.
- A check can pass, fail or remain unverified using `true`, `false` or `null`. Imported status and physical labels are operator declarations. Battery and temperature describe a single reading.

## Collect a browser matrix

Use the [offline demo or game interface](../play/README.md) with Playwright and Chromium installed in the test project. Copy the demo to `dist/index.html`. Save `device-plan.json` at the project root.

```json
{
  "entry":"dist/index.html",
  "profiles":["desktop","phone","tablet","ultrawide","budget","highRefresh"],
  "seed":3,
  "samples":60,
  "inputs":[
    {"id":"focusRestart","type":"key","key":"Tab","expectFocus":"reset"},
    {"id":"focusLearn","type":"key","key":"Tab","expectFocus":"learn"},
    {"id":"learn","type":"key","key":"Enter","expect":"tutorial.done"}
  ]
}
```

```sh
node studio/devices/run.mjs browser --root /path/to/project --plan device-plan.json --allow-play
```

Each profile uses a new browser context. The local Chromium process runs a headless desktop browser. It emulates the following viewports and throttling settings.

| Profile | CSS pixels | CPU slowdown | Budget |
| --- | --- | --- | --- |
| desktop | 1440 × 900 | 1× | 60 Hz |
| phone | 390 × 844 | 1× | 60 Hz |
| tablet | 1024 × 1366 | 1× | 60 Hz |
| ultrawide | 2560 × 1080 | 1× | 60 Hz |
| budget | 360 × 740 | 6× | 60 Hz |
| highRefresh | 1920 × 1080 | 1× | 120 Hz |

Override a preset with a row such as `{"profile":"phone","label":"SlowPhone","width":375,"height":740,"cpu":4,"targetHz":90}`. Use up to 16 distinct labels. Timing samples measure browser animation frame intervals after the inputs. The refresh target determines the frame budget. It cannot change the monitor or make a 60 Hz browser produce 120 Hz. For a controlled simulation also expose `window.__gameEyePlay.advance(dtMs)` and add `"ticks":120` to the plan. The runner advances the game by 120 fixed steps of 1000 / targetHz ms before inputs. The demo uses the default of zero ticks.

Each input has a unique ID. Use normalized screen coordinates from 0 inclusive to 1 exclusive. Add an optional `expect` [play predicate](../play/README.md). Only a change to the requested state earns a pass. Missing expectations, absent values and already-satisfied checks stay unverified. The adapter should update state within two animation frames.

Use `expectFocus` with a control ID to check the keyboard focus destination. Choose one expectation per input. The focus check compares IDs and records only the pass status.

| Input | Fields |
| --- | --- |
| key | `"key":"Space"` or a letter, digit, arrow key, Enter, Escape, Backspace or Tab |
| click or tap | `"at":[0.5,0.5]` |
| swipe | `"from":[0.2,0.3],"to":[0.8,0.5]` |
| pinch | Swipe fields plus `"secondFrom":[0.5,0.6],"secondTo":[0.5,0.9]` |
| gamepad | `"button":0` through 16, or `"axis":0,"value":0.8` for axes 0–3 and values −1 to 1 |

Controller input uses a synthetic standard-mapping pad exposed through `navigator.getGamepads()`. Tests cannot verify physical control feel or native gamepad driver behavior. The collector writes the last viewport as a PNG and `<label>.ui.json` with DOM measurements, plus `measurements.json` and `report.json`. For the Studio analysis module, use the UI file's `ui` object. Keep reports local and review images before sharing.

## Read an attached lab device

Only use a dedicated, isolated offline test device running the specified test build with synthetic state. The explicit flag is your confirmation of isolation. The collector cannot verify network isolation, install drivers or provision the device. Start the local service and put the build in the foreground yourself. The collector checks the foreground application before and after sampling. A mismatch aborts collection. No input, screen capture, application launch, save operation or installation is requested.

```sh
node studio/devices/run.mjs android --root /path/to/project --offline-test-device --label TestPhone --adb /absolute/path/to/adb --serial USB_SERIAL --app dev.example.test --hz 60
node studio/devices/run.mjs ios --root /path/to/project --offline-test-device --label TestTablet --session EXISTING_SESSION_ID --port 4723 --app dev.example.test --hz 60
```

- Android uses a trusted absolute path to adb or adb.exe, a local ADB server at 127.0.0.1 port 5037 and one explicit USB serial. The commands are `dumpsys window displays`, `dumpsys gfxinfo PACKAGE framestats`, `dumpsys battery` and `wm size`. Only unflagged timing rows with valid timestamps are counted. The existing frame buffer may contain earlier activity of the test app. See [Android graphics diagnostics](https://developer.android.com/tools/dumpsys).
- Apple requires an existing trusted, loopback Appium XCUITest session. The collector uses `mobile: activeAppInfo`, window rectangle and `mobile: batteryInfo`. It records available dimensions and battery level. Supply profiler data separately for timing. The server must support these commands. See [XCUITest execute methods](https://appium.github.io/appium-xcuitest-driver/9.10/reference/execute-methods/).
- Use `--simulator` for a simulated Apple or Android target. The collector records the chosen label and available measurements. It omits raw system dumps, device serials and session IDs. Shell history may still contain command arguments.
- Collector exit codes are 0 for a completed run without errors, 1 for a failed input check, and 2 for invalid options or a collection failure.

## Proof checklist

1. Run the demo matrix. Verify six distinct screenshots and labels, six simulated rows and zero physical rows. Check the final tutorial state and both unverified focus steps.
2. Import its measurement file through Studio. Confirm matching frame counts, p95 values and check outcomes.
3. From the repository root set `GAME_EYE_TEST_PROJECT` to a trusted local project with Playwright and run `node --test tests/devices.test.mjs`. The browser tests skip without this variable. Android tests use captured-format text fixtures and Apple tests use a temporary loopback mock. They do not require connected devices.
4. Treat physical collection as unverified until separately tested on dedicated hardware. Inspect the application, source of the measurements and sample window before using any results to assess a release.


To inspect a captured layout without launching the game again, set `modules.analysis.ui` to `{"capture":".eye/devices/run-XXXXXX/phone.ui.json"}` using your generated folder name. For a play session recorded with `ui:true`, use `{"capture":"path/to/timeline.jsonl","frame":0}` with the project-relative journal path.
