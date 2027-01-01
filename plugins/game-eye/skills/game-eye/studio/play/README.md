# Autonomous play and rewind

Use a trusted, offline test build with generated data. Keep its static files in a dedicated folder containing no secrets. Give the project an existing Playwright installation with Chromium and, for video, its matching FFmpeg. The runner loads that project's Playwright code. Review the project and build before granting `--allow-play`.

## Run a first test

Copy this folder's `demo/index.html` to `dist/index.html` in a throwaway test project. Save the following as `game-eye.json` in that project's root.

```json
{
  "name": "Harbor Watch",
  "modules": {
    "play": {
      "entry": "dist/index.html",
      "seed": 3,
      "profile": "quest",
      "goals": ["tutorial.done", "quest.pact", "quest.defended", "equipment.shield"],
      "rules": [{"id": "health", "path": "hp", "op": "gte", "value": 1}],
      "expectedAreas": ["Tower", "Store", "Truce", "Guard"],
      "budget": 100,
      "seconds": 120,
      "record": true,
      "ui": true
    }
  }
}
```

From the Game Eye skill directory run

```sh
node studio/run.mjs inspect --root /path/to/project --plan game-eye.json --allow-play
```

Verify the following in the generated run directory under `.eye/studio`.

- All four goals have a legal route. Both quest endings are represented. The sample uses seven actions and three restores.
- Open `timeline.html` locally. Inspect state, entity positions, browser warnings, checkpoint images and parent links. Rewind to a fork, play the video and optionally choose another local video to compare at the same elapsed time.
- In `modules.play.rules`, change the health rule's `value` from 1 to 100 and rerun the inspection. Verify an error and a `case-1.json`. Switch the plan to the replay form below to repeat the failure.
- Set `budget` to 1 for a separate exploration. Missing destinations are marked unverified until exploration can finish.

## Expose gameplay to the bot

Install the following interface in your development build by the time the document loads. Its methods may return promises. They must wait for the game to settle, and each step must finish in ten seconds. Use a deterministic simulation clock and seed every random choice. The sample below illustrates the contract, with `world` representing your own code.

```js
window.__gameEyePlay = {
  disposable: true,
  reset(seed) { return world.startFresh(seed) },
  observe() {
    return {
      area: world.roomId,
      state: {
        tutorial: {done: world.tutorialDone},
        inventory: {shields: world.shields},
        combat: {enemyHp: world.enemy.hp, enemyTurn: world.enemy.turn},
        quest: {rescued: world.villagerSafe},
        hp: world.hp
      },
      entities: [{id: "hero", pos: [world.x, world.y]}],
      actions: world.legalActions(), // e.g. [{id:"equip",tags:["inventory"]}]
      terminal: world.finished
    }
  },
  act(id) { return world.applyLegalAction(id) },
  save() { return world.copySnapshot() },
  restore(snapshot) { return world.loadSnapshot(snapshot) }
}
```

Expose only safe game actions and synthetic, serializable state. Use stable IDs beginning with a letter or digit, followed by letters, digits, hyphens, underscores or dots (64 characters maximum). Omit dots in state keys. Expose at most 64 unique actions per state, reserving `reset` and `restore`. Set `terminal` for intentional endings. Use `entities` for optional two- or three-dimensional traces.

The state, area, action IDs and terminal flag identify a node. Include every variable that changes available decisions or outcomes, including relevant AI state. Keep object key order stable. Omit incidental data like timestamps. States that look identical to the bot merge. A constantly changing projection may exhaust the budget.

Supply both `save` and `restore` for fast branching. The runner holds structured clones in the page for pending decisions. Otherwise it starts again from the same seed and replays the route. A different restored state or missing input stops exploration. The runner never writes game snapshots to a save slot.

## Direct the search

The bot performs a seeded depth-first search. Exact action tags matching outstanding goal paths take priority, followed by profile tags and a seeded tie break. A matching tag alone earns no credit. Observed state must satisfy the goal.

| Profile | Preferred action tags |
| --- | --- |
| explorer (default) | explore, move |
| quest | tutorial, quest, mission |
| fighter | combat, attack, enemy |
| collector | inventory, equipment, loot |
| cautious | defend, heal |

A goal string means the given dotted path equals true. Object predicates accept `eq`, `lte` or `gte`. Equality uses booleans, numbers or IDs. A rule adds a unique ID and an optional `when` predicate. For example, `{"id":"armed","path":"inventory.shields","op":"gte","value":1,"when":"combat.enemyTurn"}` requires a shield on an enemy turn. An absent value cannot pass a check. A rule with no applicable observation is unverified.

Seed defaults to 1 and ranges from 0 through 4294967295. Exploration defaults to 100 new action attempts and 120 seconds. Maximums are 100,000 and 86,400. Restoration inputs and reproduction trials are separate from the action budget. Time is checked between steps. Exhaustive coverage means only the finite, exposed graph for that seed. Check warnings for closed loops, missing areas or goals. Check errors for nonterminal dead ends, browser errors, interrupted actions and failed rules.

## Replay, rewind and verify fixes

Keep each report folder together. Copy a generated case or `actions.json` into your test project, or reference the original file using a project-relative path. Replace the contents of `modules.play` with one of these objects.

```json
{"entry":"dist/index.html","replay":"cases/case-1.json"}
```

```json
{"entry":"dist/index.html","replay":"cases/actions.json","until":3}
```

Each failed rule and each dead-end area gets a regression case. The runner attempts to reproduce it from reset, then tries up to 32 deletions while time remains. Check `confirmed`, `originalSteps` and `inputs`. A reduced route may still contain unnecessary steps. Replay reports reproduced or resolved only when the endpoint and check are applicable. A missing action, changed destination or absent property stays unverified. A reproduced result points to this route only.

Timeline replay follows parent links to the chosen zero-based checkpoint (default last successful frame). It checks the digest of the recorded area, redacted state, legal action IDs and terminal flag at each step. It reports matched, diverged or unverified. Video seeking uses approximate elapsed times and 40 ms nudges. Checkpoint marks cover exploration or replay. Automatic reproduction may leave extra video at the end.

The journal retains up to 128 MiB. The local viewer shows the latest 2,000 marks and the first 250 have screenshots. Each mark records up to 128 entities and 32 recent warnings or errors. `ui:true` adds DOM measurements to the journal. It cannot inspect pixels inside a canvas. With `record:false` (default), the journal and screenshots still work.

The browser uses a fresh context. Playwright serves allowlisted files from the entry folder under a synthetic loopback origin and blocks external HTTP and WebSocket requests. This assumes trusted test code. Never load production accounts, wallets or real player saves. Review all evidence before sharing. Text redaction cannot remove information visible in screenshots or video.


For baseline comparisons the runner retains up to 100 confirmed regression routes in the report. It credits a prior rule or dead end only after exhaustive exploration, a successful replay of its original failing route and no current failure of that check. The matching predicate and seed must still be present. Missing evidence stays unverified.
