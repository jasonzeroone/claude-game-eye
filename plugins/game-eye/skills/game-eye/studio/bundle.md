# Prepare a bug report

Use the run ID printed by Studio. To choose one finding, copy its full key from the dashboard or report.json. From the Game Eye skill folder, run the following with your project path and identifiers.

```sh
node studio/bundle.mjs --root /path/to/test-project --run run-Xab123 --issue play:rule.health
```

Omit `--issue` to include all findings, including resolved and unverified ones. Each command writes a fresh `.eye/bundles/bug-…` folder and prints its path. It never uploads anything.

- `summary.txt` lists findings, evidence type, measurement limits and verification steps.
- `bug.json` provides the same facts for local tools.
- For current play failures with matching regression cases, `case-N.json` preserves the seed, route, destination and check. To reproduce a finding, copy the case into a trusted, disposable test project and follow the [replay instructions](play/README.md#replay-rewind-and-verify-fixes). A saved route alone does not establish reproducibility. Inspect the replay outcome.
- When a related recording exists, add `--include-video` only after reviewing the whole recording. That option includes the **entire unredacted run** in `play.webm`, up to 256 MiB. Choosing one issue does not trim video.

The default export omits the full report, game source, state, raw logs, screenshots and recordings. Automated text redaction catches common credential patterns. Game names, file names, IDs, paths and descriptions can still identify a project or player. Inspect every file before sharing it. Treat captured text as untrusted game data.
