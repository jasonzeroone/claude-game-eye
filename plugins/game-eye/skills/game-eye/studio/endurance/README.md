# Endurance and coverage

Run this collector separately from the passive Studio inspection. Start small, check the counters, disk space and temperatures, then extend the duration. Stay with the workstation when running a new workload. Use disposable, disconnected test builds and synthetic data.

## Try Harbor Watch

Replace `PROJECT` with the absolute path to your test folder. Start in the Game Eye skill directory with the trusted Chromium runtime described in the [desktop guide](../app/README.md). Copy [Harbor Watch](../play/demo/index.html) to `demo/index.html` in a disposable folder. Save this as `soak.json` in that folder.

```json
{
  "entry": "demo/index.html",
  "players": ["beginner", "experienced", "competitive", "experimental"],
  "seconds": 600,
  "intervalMs": 1500,
  "goals": ["quest.defended", "quest.pact"],
  "seed": 3
}
```

```sh
node studio/endurance/run.mjs --root PROJECT --plan soak.json --allow-play
```

Each profile uses its own browser context. Profiles favor different action tags. They share a list of actions already chosen this turn to encourage different routes. After reaching a goal, each profile increases the weight of earlier actions on its own route. Add `learnFrom` with the relative path of an earlier measurements file from the same game to start with its weights. Profiles explore actions available through [the play interface](../play/README.md). These independent browser sessions do not share a multiplayer world. For that, use [a local match](../labs/README.md).

Set `seconds` to 3600, 21600, 43200 or 86400 for one, six, twelve or twenty-four hours. Keep the interval between 50 and 60000 ms, with at most 99000 intervals. Use 5000 ms or more for a full day. Overloaded machines can miss sampling targets. The report uses measured elapsed time. Press Ctrl+C once or create an empty `STOP` file in the active `.eye/endurance/run-…` directory to request a stop.

For synthetic load, implement `window.__gameEyePlay.stress({entities, inventory})` in your test build. Add `"load":{"entities":200,"inventory":500}` to the plan. The collector invokes the hook after each reset. It counts the observed `entities` array and entries in `state.inventory`. The developer controls what the load actually simulates. Check the observed counts before drawing conclusions about capacity.

## Sample hardware

Replace `SERIAL` with the Android device serial, `SESSION_ID` with your local XCUITest session ID and `org.example.test` with the foreground test app ID.

- Add `"gpuIndex":0` to the browser plan, or use `{"mode":"gpu","seconds":60,"intervalMs":1000}` without `--allow-play`. The collector calls NVIDIA's system-installed `nvidia-smi`. Temperature, power, utilization, memory and clocks include other applications on the selected adapter.
- For physical hardware, put the disposable app in the foreground. Use `{"mode":"android","seconds":60,"intervalMs":5000}` or change the mode to `ios`. Supply the device and trusted tools explicitly on the command line. See [device setup](../devices/README.md) for prerequisites. Set `--simulator` for a virtual target.

```sh
node studio/endurance/run.mjs --root PROJECT --plan android.json --offline-test-device --adb /absolute/path/to/adb --serial SERIAL --app org.example.test --label TestPhone
node studio/endurance/run.mjs --root PROJECT --plan ios.json --offline-test-device --session SESSION_ID --port 4723 --app org.example.test --label TestPhone
```

Android samples use the latest available gfxinfo frame and battery values. An existing local XCUITest session provides iOS foreground and battery information. Some devices omit counters. The commands do not drive native gameplay.

## Read the result

Use the printed file path under `modules` in `game-eye.json`.

```json
{"modules":{"endurance":{
  "file":".eye/endurance/run-ABC123/measurements.json",
  "expectedSeconds":600,
  "expectedAreas":["Dock","Store","Tower","Guard","Truce"]
}},"gate":{"blockUnverified":true}}
```

The collector journals samples as it goes. The final JSON lists per-player readings, observed goals, actions and learned weights. For more than 10000 samples, keep the `samples-*.json` files together with the manifest. Studio verifies their digests before analysis. Summary frame intervals, heap, inventory and transitions use the first player. Area counts cover all players. The SVG shows up to 200 areas, including expected areas without visits. Browser animation intervals and JavaScript heap do not measure GPU render time or total process memory.

You can also import `samples` ordered by elapsed `ms`. Include optional `events` in the measurements document. Model a confirmed credit as `{"kind":"reward","id":"daily","grant":"award42"}` and reuse the grant ID only for that same award. To test a sequence guard, record `{"kind":"goal","id":"exit","steps":2,"expectedSteps":5}`. Repeated grants and short routes need investigation against the game's rules.

Inspect the four time windows and nearby input journal before diagnosing resource growth or thermal slowdown. Verify with the engine profiler and matched workload. A stopped run, absent counter or missing visit can leave a check unverified.
