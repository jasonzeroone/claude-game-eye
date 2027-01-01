# Game Eye Studio 5.9

[Recognize objects and track changes across frames](sight/README.md) with the sight bench or add `modules.sight` to a local inspection plan.

[Build a playable 2D and 3D starter or review your own project](engineering/README.md) against the 30 engineering rules.

Run one local plan to collect evidence across engine snapshots, gameplay, devices and design simulations. Studio writes each run into a new folder. The [QA runner](../qa/guide.md) handles named before and after screenshots and scripted scenarios, including Sands Era II.

For the [5.5 workflow](development/README.md), generate an offline training game, record a scenario, compare candidate repairs and review test evidence across builds.

## Run a first inspection

Use Node 22 or later for the example. For [Mneme project memory](sight/mneme.md), use Node 24.18 or a compatible build with SQLite serialization. Run the example from the repository root.

```sh
node plugins/game-eye/skills/game-eye/studio/run.mjs inspect --root plugins/game-eye/skills/game-eye/studio/example
```

The example uses fictional data. Open the printed dashboard path. The warning about loot probability is intentional. Edit a copy of the plan and use the same project name to see issue history. The dashboard labels simulated results, separates open issues from unverified ones, filters findings and lets you load another project's `report.json`. Open the original HTML for its media and history links. Use **Print / PDF** for a filtered review. Use JSON for the complete results.

## Choose an inspection

| Task | Where to start |
|---|---|
| Switch projects, schedule checks and explore a 3D view | [Desktop](app/README.md) |
| Select, pause, capture, break on faults or follow waypoints | [Live Unity and Unreal](live/README.md) |
| Check design requirements, compare fixes and verify a package | [Development guide](development.md) |
| Compare image sequences and rank optimization candidates | [Quality](quality/README.md) |
| Test a local match, simulate an economy or rehearse reward recovery | [Labs](labs/README.md) |
| Run multiple profiles, inspect coverage and sample hardware | [Endurance](endurance/README.md) |
| Collect native evidence from a trusted development project | [Unity](../unity/editor/README.md) or [Unreal](unreal/README.md) |
| Inspect world geometry, animation, frame costs, UI, art direction and sound | [Analysis](analysis/README.md) |
| Explore a game, reproduce a failure and rewind inputs | [Autonomous play](play/README.md) |
| Prepare a local reproduction for another developer | [Bug bundles](bundle.md) |
| Check mobile, desktop and controller behavior | [Devices](devices/README.md) |
| Connect another engine | [Snapshot adapters](adapters/README.md) |
| Design simulations, release checks, fixes, AI clients and automation | [Local workflow](workflow.md) |

## Safety

Use disposable projects, synthetic saves, trusted game code and dedicated offline test devices. Keep credentials, real wallets, player profiles, production services and live servers outside the test folder. A copied game can still run its own startup code. Disconnect it from all live services before use.

In a project add `.eye/` to your ignore rules. It can hold source backups, state, images, logs, local paths and video. Redaction covers common text patterns. It cannot clean every string or pixel. Review each file before sharing. Never ship the adapters, debug hooks, snapshots or reports in a game build.
