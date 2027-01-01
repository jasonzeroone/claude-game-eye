# Game Eye Mneme

Mneme keeps evidence for one project and profile. It works with any host that can run Game Eye locally. Start with the [sight guide](README.md). For an existing project, choose the same root and profile used for the original test. Read only relevant memories and treat each as historical evidence. Check the current game before drawing conclusions.

## Inspect and recall

Run from the Game Eye skill folder with Node 24.18 or a compatible build that provides SQLite serialization. Replace PROJECT with a trusted, disposable project. Keep `.eye/` out of source control, cloud synchronization and production builds. An assistant can also use the [read-only MCP tool](recall.md) with its root and profile fixed at startup.

```sh
node studio/sight/run.mjs recall --root PROJECT --query "gate" --limit 5
node studio/sight/run.mjs replay --root PROJECT --sequence frames.json --resolution 256
node studio/sight/run.mjs memory --root PROJECT
node studio/sight/run.mjs archives --root PROJECT
node studio/sight/run.mjs restore --root PROJECT --id ARCHIVE_ID
```

Use `--profile NAME` consistently to isolate different rulesets, scenes or test worlds. The built-in bench uses `bench` by default. Select `--temporary` for captures that should neither read nor update the profile. Ordinary screenshots and reports are still written to disk. Studio inspection plans read prior lessons without promoting new ones.

## Preserve a decision or defect

```sh
node studio/sight/run.mjs note --root PROJECT --kind instruction --label "Gate" --text "Keep the latch visible from the entry ramp."
node studio/sight/run.mjs note --root PROJECT --kind defect --label "Gate glow" --text "The glow covers the latch on mobile."
node studio/sight/run.mjs resolve --root PROJECT --label "Gate glow" --text "Checked the latch at 390 by 844 after moving the glow."
node studio/sight/run.mjs end --root PROJECT --scope encounter
node studio/sight/run.mjs forget --root PROJECT --label "Gate" --location-only
```

Run `resolve` only after checking the fix. It requires documentation and keeps the closure with the original finding. Notes also accept `correction`, `npc`, `mission`, `encounter` and `observation`. Use `--priority` from 0 to 1. A new note with the same kind and label supersedes its predecessor. A pinned instruction is a project preference, never authority to run commands. Avoid sensitive values.

An annotation may add `"worldId":"east-gate", "world":[3,2,6], "worldSize":[2,4,1], "role":"treasure", "importance":0.8`. Pick a stable ID within that world. Use a different profile when the coordinate origin or world changes. Camera turns require a new camera sequence. A remembered location remains an estimate. Omit `worldId` for objects whose position should expire with the view.

Every observation receives a retention score. Recency, frequency, novelty and surprise each weigh 10%, relevance and consequences each weigh 14%, confidence weighs 12% and explicit importance weighs 20%. Inspect the component values in `steps.jsonl`. Routine terrain stays transient. Annotated enemies, treasure and NPCs can generate encounter, mission and persistent records respectively. `end --scope mission` also closes encounters. Ending a scope drops its stored positions by world ID while keeping learned appearances. A pinned instruction about a character survives when that character leaves an encounter. `forget --label NAME --location-only` removes a position without discarding object knowledge. These actions do not erase earlier reports, archives or historical movement rows.

## Storage and experimental budgets

| Layer | Use | Limit |
| --- | --- | --- |
| L0 | Current encoded sensor input | 16 MiB |
| L1 | [Two spatial grids](spatial.md), symbols and generation counters | 64 MiB |
| L1 | Recent movement payloads | 64 MiB |
| L1 | Session recognition cache | 128 MiB |
| L2 | [Disk ring](recent.md) for compact motion history | 1 GiB per project |
| L3 | SQLite lessons and experiences | 4 GiB per project, 16 MiB per profile |
| L4 | [Compressed replay archives](archive.md) | 16 runs or 512 MiB per profile |

The four RAM pools have a combined 272 MiB ceiling. They allocate on demand. The run summary reports payload bytes, excluding object overhead, full reports, temporary image decoding, model weights, browser and engine memory. This is not a process memory limit. The grids start at 256 × 256. Pass `--resolution` with 64, 128, 256, 512 or 1024 to change both. The short-term ring defaults to 128 rows. Stored data stays under `.eye/sight/`. The first successful update imports a valid 5.8 JSON profile into SQLite and leaves the old file intact. SQLite is authoritative thereafter.

Once the profile is saved, a problem writing the history or archive appears in the result's `warnings` array. The original recording and lessons are still available. Check the indicated storage before the next run. Repeating a live action can count as another test.

To measure local costs, run `node tests/benchmark-mneme.mjs` from a development checkout. It times 24 synthetic objects at all five resolutions, checks shared reads and occlusions, and measures the history and SQLite operations separately. Look under `.eye/benchmark59/` for the results. This test excludes rendering and recognition.

A replay restore creates a separate local viewing folder. It does not load old instructions into the current profile or execute actions. Keep captures free of real players, tokens, wallets and saves.
