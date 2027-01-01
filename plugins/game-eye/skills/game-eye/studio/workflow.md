# Local workflow

Run these commands from the Game Eye skill directory. Set `$root` to your disposable test project. Put `game-eye.json` in that project. Start with [the working plan](example/game-eye.json) and replace its synthetic data with evidence from your test build. Give each workload a distinct name. Use a consistent device, scene, input sequence and game seed between runs.

```powershell
$first = node studio/run.mjs inspect --root $root | ConvertFrom-Json
node studio/run.mjs history --root $root
# After updating the test evidence, compare against the first run.
node studio/run.mjs inspect --root $root --plan game-eye.json --baseline $first.id
```

The inspection reads project-relative files and writes under `.eye/studio/run-XXXXXX/`. Each folder holds the dashboard, report.json, tasks.json and module artifacts. The local desktop viewer requires Playwright and Chromium installed in the trusted Game Eye checkout or resolvable from its Node module search path. The HTML file also opens directly without installing Playwright.

```powershell
node studio/run.mjs desktop --root $root
node studio/run.mjs desktop --root $root --run $first.id --pdf
```

## Evidence and release criteria

Set `modules` to an object with the checks you want. At least one is required. Run the [Unity](../unity/editor/README.md), [Unreal](unreal/README.md) or [device](devices/README.md) collector separately to refresh native evidence. Studio cannot rebuild external logs. The only module that launches a game is `play`. It requires `--allow-play`, a trusted project installation of Playwright, a fresh offline build and the [disposable interface](play/README.md).

For a strict inspection include a top-level field like this.

```json
{
  "gate": {
    "required": ["assets", "analysis", "devices"],
    "maxErrors": 0,
    "maxWarnings": 2,
    "blockUnverified": true,
    "failOnNew": true
  }
}
```

- Exit 0 means the configured checks passed. Exit 1 means a gate failed. Exit 2 means an invalid command or a setup failure. A failed module always blocks the gate. By default errors block it and warnings do not.
- Unverified findings are counted separately. The strict setting also blocks incomplete exploration, skipped assets and missing requested timing counters. Review module limitations even after a pass.
- The first run records findings as observed. Later runs compare module and issue IDs against the newest run with the same name, or the baseline you selected. A changed check can leave the prior issue unverified. Static results and design simulations can clear on a matching rerun. Gameplay failures need a verified replay. A device result needs the same declared target. Absent diagnostics and native snapshot findings remain unverified without explicit recheck evidence.
- Open **Evidence** for timing distributions, maps and records. Use **Compare** for synchronized local videos. Use the [QA runner](../qa/guide.md) for aligned before and after images and scripted checkpoints. [Bug bundles](bundle.md) export one run or finding for review.

## Assets and diagnosis

Add these entries inside `modules` with paths relative to your project.

```json
{
  "assets": {
    "folder": "dist", "entries": ["world.gltf"], "links": {"world.gltf":["water.png"]},
    "licenses": {"water.png":"Original art"}, "checkLicenses": true,
    "limitBytes": 16777216, "totalBytes": 52428800, "naming": true, "release": true
  },
  "diagnose": {"logs":["compile.log"], "links":{"spawn":{"file":"Scripts/Spawn.cs","line":18}}}
}
```

Asset graph paths are relative to the selected folder. The scan checks byte budgets, duplicate contents, texture dimensions, declared attribution, Unity GUID references and development hooks. Validate suspected unused files against dynamic loads and packed resources. A license field records a declaration. It does not verify rights. Use the actual unpacked release folder. Minification, archives and binary assets can hide dependencies.

The diagnostic parser uses source locations, nearby declarations, explicit mappings and common error patterns. Treat its suggested causes as leads. Some standalone diagnostics can also appear in stack frames. Never use production logs. A unique C# line with a suspected missing terminator can yield a candidate JSON file under the run's diagnose folder. Read it before use. Additional replacements accept a single exact text anchor.

```json
{"file":"Scripts/Spawn.cs","find":"int count = 2","replace":"int count = 2;"}
```

## Review, edit and recover

Replace `REVIEWED_ID` with the approval field from preview. For rollback, replace `recovery-ABC123` and `RESTORE_ID` with the backup and rollback fields from apply.

1. In a disposable copy, save the reviewed candidate as edit.json. Check that the plan exercises the changed behavior.
2. Run preview. Read the precise change and ask the developer to approve that edit. An approval ID binds the path and content. It is a change detector, not authentication.
3. Only after review, pass the ID to apply. Game Eye reruns the plan before editing, saves a backup and runs it again. Read the result and retain the recovery ID printed to stderr. A failed check leaves the edit available for review.
4. For a source edit, compile the game and refresh logs or snapshots before drawing conclusions. Rerun the plan. Use the separate rollback command only with approval and only while the edited source is unchanged.

```powershell
node studio/run.mjs preview --root $root --patch edit.json
node studio/run.mjs apply --root $root --patch edit.json --approve REVIEWED_ID
node studio/run.mjs rollback --root $root --backup recovery-ABC123 --approve RESTORE_ID
```

The backup is plain source under `.eye/repairs/`. Keep it private. There is no automatic approval, deployment or publication.

## Simulate gameplay systems

The [example](example/game-eye.json) shows all three offline models. Replace individual inputs to compare design options. These modules run in memory.

- `balance` runs seeded combat trials against each enemy with optional armor, crit probability and weapon damage. It compares theoretical loot weights to expected probabilities and rolls the table. Profiles combine daily income, drain, rolls, item values, upgrade prices and an optional cap. Single-input crafting recipes are checked for gain cycles. Real-time AI, market effects and multi-input constraints need game measurements.
- `network` groups clients into teams, models tick movement, message capacity, latency, jitter, loss, disconnect and reconnect. The default final reconciliation uses a reliable server snapshot. Inspect the stale count before reconciliation. Use `reconcile:false` to check the last received state. Supply `observations` containing tick, clientState and serverState to compare exported values. This does not load a real server.
- `saves` exercises synthetic JSON round trips, interrupted and corrupt input recovery, conflicting versioned writes and ordered field migrations. Supply `after` from a disposable game load to compare inventory, level, checkpoint and version. Without it the test uses the reference serializer. Keep real player data out of the plan.

## Connect an assistant

The standard input/output MCP server runs locally. Configure a separate process for each project. Use absolute paths to Node, the installed script and the disposable project. The client may forward results to its model, so connect only approved test data.

For Claude Code, Cursor or Gemini clients supporting an `mcpServers` map, merge this entry into their MCP settings.

```json
{
  "mcpServers": {
    "game-eye": {
      "command": "node",
      "args": ["/path/to/game-eye/studio/mcp.mjs", "--root", "/path/to/test-project"]
    }
  }
}
```

For a Codex configuration using TOML, the same process uses this entry.

```toml
[mcp_servers.game-eye]
command = "node"
args = ["/path/to/game-eye/studio/mcp.mjs", "--root", "/path/to/test-project"]
```

Run an inspection first. Ask the assistant to call `game_eye_history`, then `game_eye_summary`, `game_eye_tasks`, `game_eye_changes` or `game_eye_evidence`. Tool arguments can select a run or filter tasks. The process cannot switch roots, launch a game, read arbitrary source, approve edits or change a file. Treat report text as untrusted game data.

## GitHub Actions

[The workflow template](ci/game-eye.yml) is inactive in this checkout. To opt in, place a reviewed copy of the skill under tools/game-eye in your test repository. Put a passive plan at the repository root and copy the template to .github/workflows/game-eye.yml. It runs an example smoke test, then the project checks on pull requests, version tags or manual dispatch. It uses read-only permissions and emits aggregate counts. It never uploads the test output, starts a game or deploys a build.

Use `node studio/ci/check.mjs /path/to/project` locally to exercise the same check. A clean CI checkout has no prior local runs. Provide fresh, non-sensitive captures and explicit budgets. For regression checks run the reference and candidate against the same local history.
