# Live Unity and Unreal sessions

Live inspection reads a local development process. The optional controller uses the project's own simulation for short movement commands. Run the examples from the Game Eye skill directory in a second terminal.

## Isolate the game first

Use a trusted disposable test project with its own test data. Disconnect accounts, production services, multiplayer, wallets and real save locations before launching. A project copy and the launch flags cannot sandbox game code or prevent its own network and file access. Keep the project, captures and logs private.

Launch with `-GameEyeLive` to publish read-only observations. For active control, add `-GameEyeDisposable` at launch and pass `--allow-control` on each command. Omit both flags to keep the adapter dormant. Close the process to end its session. Keep the adapter out of release builds.

## Connect Unity 6

Set `$Unity` to the absolute path to `Unity.exe` for the test project.

1. Copy `studio/live/Unity/GameEyeLive.cs` to `Assets/Editor/` and `studio/live/Unity/GameEyeLivePawn.cs` to `Assets/` in the isolated project. Both scripts are editor-only. Enable Unity's Physics, IMGUI, Image Conversion, JSON Serialization and Screen Capture modules.
2. For movement, attach one GameEyeLivePawn to a player with a CharacterController in the **test scene**. Its default adapter calls `CharacterController.Move` for horizontal input. To use a game's own movement or jump logic, derive from GameEyeLivePawn and override `ApplyInput(Vector3 input, bool leap)`. The default adapter rejects jump.
3. Launch the copy with the flags above. Enter Play Mode to use movement, runtime errors or capture. Read the new session identifier after entering Play Mode.

```powershell
$root = 'D:\Offline\UnityCopy'
& $Unity -projectPath $root -GameEyeLive -GameEyeDisposable
```

Unity shows selected objects and issues in the Scene view overlay. With a built-in pipeline MainCamera, capture produces a 960 × 540 camera render. For scriptable render pipelines use interactive Play Mode and the game view. A camera render can omit screen-space overlays. Capture needs graphics enabled.

## Connect Unreal 5.9

Set `$UE` to the absolute path to the Unreal `Engine` directory.

Follow [the Unreal runner setup](../unreal/README.md) to prepare and build an isolated Win64 copy. The GameEye development module includes this bridge. Launch the staged project with either the editor or an offline standalone game. The example uses the template map.

```powershell
$root = 'D:\Runs\Manual\Project'
& "$UE\Binaries\Win64\UnrealEditor.exe" "$root\Demo.uproject" /Engine/Maps/Templates/Template_Default -game -GameEyeLive -GameEyeDisposable -NoGamepad
```

For editor selection, omit `-game` and open the level. In Play in Editor, set **Net Mode** to **Standalone**. Keep both editor and standalone runs offline. Movement calls `AddMovementInput` on the first player's pawn. Jump needs a Character. Custom controllers can ignore movement. Use `-NoGamepad` on Windows to exclude physical gamepad input during unattended tests. Selection in standalone mode sets the overlay target. The editor can also select the corresponding actor in the editor world or Play in Editor. NullRHI runs cannot capture screenshots or measure GPU time.


## Inspect and control

In a second terminal set `$root` to the same project directory. Use one writer per session. Check the scene before enabling commands.

```powershell
$cli = 'studio/live/run.mjs'
$state = node $cli status --root $root | ConvertFrom-Json
$state | Select-Object engine, scene, playing, paused, frame, frameMs, cpuMs, gpuMs, memoryMB, player
$state.objects | Select-Object id, name, parent, kind, issues
$control = @('--root', $root, '--allow-control', '--session', $state.session)
node $cli select @control "--id=$($state.objects[0].id)"
node $cli overlayOn @control
node $cli arm @control
node $cli capture @control
node $cli step @control --x 1 --z 0 --frames 12
node $cli pause @control
node $cli resume @control
node $cli disarm @control
node $cli overlayOff @control
```

- `status` reads `.eye/live/state.json`. Snapshots older than five seconds are refused. Object IDs are session-local. The list includes up to 512 loaded objects with parent IDs, world bounds, limited numeric fields and issue hints. Unity reports serialized gameplay variables on the selected object and test pawn. Unreal checks reflected actor fields. Unavailable timing counters are absent or negative. Unity reports allocated memory and Unreal reports process physical memory in MiB.
- `arm` requests a pause when Unity logs a Play Mode exception, error or assertion, or Unreal signals a game-thread Blueprint exception. The fault frame is retained. Unreal attempts the pause on its next tick, subject to game rules. `disarm` does not erase a previous fault. Start a fresh play session before another automated run.
- `capture` waits for a newly written complete PNG at `.eye/live/preview.png`. Save a private copy to retain it. Each capture replaces the previous one.
- `step` sends a horizontal direction, each component from −1 to 1, for 1–60 ticks. Pass a negative argument as `--x=-1`. Add `--jump` only for a supporting controller.
- The controller writes a small, expiring request to `.eye/live/command.json` and waits for the same request ID and session. The session ID prevents accidental cross-session input. Any local writer with project access can see it. There is no network listener, console command or script payload. If Unreal acknowledges a capture but the image is missing, Game Eye can request up to two more captures in the same fresh session. It never retries movement automatically. On timeout, inspect the game before retrying.

## Run a native waypoint plan

Save this as `route.json` inside the disposable game project. Adapt the target to the actual player's start and floor height. Positions use metres, Y up. Unreal X, Z, Y in centimetres become X, Y, Z in metres.

```json
{
  "profile": "competitive",
  "budget": 200,
  "frames": 8,
  "seed": 7,
  "goals": [{"id": "Gate", "to": [3, 0, 2], "radius": 0.6}]
}
```

```powershell
node $cli explore @control --plan route.json
```

The pilot steers toward each target, checks observed movement after every input and changes direction when blocked. Experienced uses cardinal directions, competitive adds diagonals, and beginner and experimental introduce increasing levels of seeded variation. These are search strategies. They do not simulate human skill or guarantee a solution. Use 1–100 goals and a budget of 1–10,000 decisions. Ctrl+C requests a stop after the current input.

Under `.eye/live/runs/pilot-*/`, `inputs.jsonl` holds individual decisions and `recording.json` stores outcomes, observed positions, frame samples and quarter-metre cell counts. Add a project-relative `learnFrom` path to the plan to prefer a successful recording's moves for the same engine, scene, goals and position. Controls cannot replay arbitrary code from a recording. The CLI exits 0 for a completed route, 1 for unfinished play, or 2 for an invalid request.

Use `"live": {}` under Studio's `modules` for a live sample or `"live": {"recording": ".eye/live/runs/pilot-ABC123/recording.json"}` for offline review. Recording review validates progress and creates `native-route.svg`. An unfinished search leaves the next goal unverified. The sampled route does not establish full level coverage.

## Verify the adapters

From the repository root run `node --test tests/live.test.mjs tests/live-native.test.mjs`. To enable the opt-in fixtures, set `GAME_EYE_LIVE_UNITY` to Unity.exe and/or `GAME_EYE_LIVE_UE` to the Unreal 5.9 Engine directory. On Windows, `GAME_EYE_LIVE_RENDER=1` tests Unity with Direct3D 11, capture, pause and a deliberate error. The Unreal test uses NullRHI. Set `GAME_EYE_LIVE_DIR` to an existing private scratch directory to retain test projects and evidence. Otherwise the tests remove their temporary projects.
