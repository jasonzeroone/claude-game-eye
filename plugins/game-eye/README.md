# Game Eye 5.9

[Explore simulated sight](skills/game-eye/studio/sight/README.md) to recognize objects, remember examples and test physical predictions in 2D and 3D.

[Build Signal Keep and review the 30 engineering rules](skills/game-eye/studio/engineering/README.md). Try the same controls, loadout and camera checks in 2D and 3D.

[Try a full demonstration](skills/game-eye/studio/development/README.md) with a disposable harbor, an intentionally broken defense rule and two repair candidates.

[Launch the desktop](skills/game-eye/studio/app/README.md) or [connect a live Unity or Unreal session](skills/game-eye/studio/live/README.md). Follow the [development guide](skills/game-eye/studio/development.md) to turn a requirement into a check, test a proposed fix and evaluate a release.

Start with [Studio](skills/game-eye/studio/README.md) to inspect Unreal and Unity captures, explore a test game, compare telemetry and check a release plan.

Codex and Claude Code use the same [Game Eye skill](skills/game-eye/SKILL.md) to inspect browser games, 3D models and images. In a local checkout, see the [installation guide](../../README.md#install-from-this-checkout) for the commands for each host.

For recorded playtests, visual comparisons and issue history, use the
[QA guide](skills/game-eye/qa/guide.md). For Unity scenes and frame profiling,
use the [Editor guide](skills/game-eye/unity/editor/README.md).

In Claude Code, run `claude plugin install game-eye@jasonzeroone`.

## Run the demo from this folder

Use Node.js 22+ and Chrome, Edge or Chromium. The demo loads Three.js from unpkg.

```sh
node skills/game-eye/templates/eye.mjs --serve . examples/demo.html status scan "aim 0.5 0.5" view
```

Look for a center hit on `red_box` and a PNG path in the `view` result. Logs and pictures stay under `.eye/`.

For a local game, follow the skill's development-only attachment instructions. Use trusted pages and assets. The driver can execute code in the page and send keyboard and mouse input.

[MIT](LICENSE) · Original author [JasonZeroOne](https://github.com/jasonzeroone/claude-game-eye)
