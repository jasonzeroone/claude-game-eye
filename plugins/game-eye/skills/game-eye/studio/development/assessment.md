# Engineering assessment for Game Eye 5.5

**Decision**  Use Game Eye to find faults, produce reproducible cases and compare changes in development builds. Keep release approval with a human who can inspect the build, test scope and provenance of each measurement. A passing inspection means the configured checks passed for that workload.

The same test can carry four different kinds of evidence. A simulation exercises declared rules. A browser test exercises the delivered web build. An engine capture describes a specific scene, frame or session. A physical run observes a named device and app. Retain the type alongside the input, build digest, seed and assertions. A device-sized viewport on a desktop counts as browser evidence.

## Coverage by section

| # | Use Game Eye to | What has to come from the game |
|---|---|---|
| 1 | Search file and system dependencies, find unreachable recipes and rule conflicts, select downstream tests | Declare mechanics, recipes and intended constraints. Symbol matches can miss indirect, reflected or streamed references. |
| 2 | Generate small constant fixes, compare reviewed edits in new copies, rerun reduced cases and withdraw fixes as a fault test | Codex, Claude or a developer supplies nontrivial code and a trusted build adapter for compiled projects. The default runner handles static web distributions. |
| 3 | Record input, capture chosen final state, edit tests visually and vary seeds or timing | Supply test-only state and action bindings. Check learned goals for mistakes. Browser input is scoped to the test window. |
| 4 | Trace ordered events to lines and functions, seek through footage, rank suspects, reduce failed assertions | Synchronize clocks and supply source mappings. Timing and proximity are clues. Repeatable engine reductions require a checkpoint reset. |
| 5 | Turn projected geometry into routes, survey resources, fairness and traffic, replay seed sweeps | Supply collision geometry, terrain, destinations and telemetry. Verify projected routes against the real controller and navigation system. |
| 6 | Compare captured screens against approved concepts and flag styling outliers | Supply like-for-like art references, fonts, material properties and scale. Pixel metrics cannot judge artistic intent. |
| 7 | Compare weapons, counters and boss builds, inspect AI behavior and retest balance ideas | Use the combat adapter for game-specific damage rules and measured AI traces for behavior. |
| 8 | Explore reachable campaign choices, dialogue, rewards, endings and time to milestones | Export content conditions and verify rewards with disposable runs. State limits can leave paths open. |
| 9 | Compare synthetic cohorts and tutorial designs against consented aggregate feedback | Calibrate using anonymous playtester observations before making player-facing predictions. |
| 10 | Model production, markets, rewards, currency pressure and paying versus free progression | Specify behavior, prices and assumptions. Inspect sensitivity before changing live reward schedules. |
| 11 | Exercise construction, recruitment, supply, formations, diplomacy, fog, sieges and tournaments | Match the actual RTS rules, navigation and visibility. Model timings measure this simulator only. |
| 12 | Inspect Unity scenes, prefabs, references, animation, layers, bundles and generated EditMode checks | Capture build data, optional package inventories and matched memory snapshots. Import only in an isolated editor project. |
| 13 | Navigate Unreal assets, inspect Blueprint graphs, streaming, effects, AI, abilities and replication, generate Automation checks | Provide loaded content, rendered GPU traces and synchronized peer captures. A headless fixture cannot establish GPU or network behavior. |
| 14 | Operate Appium sessions, validate gestures and interruptions, compare performance, rendering and endurance | Provide dedicated Android or supported Apple hardware, a test app and supported instrumentation for each signal. |
| 15 | Retry failures, separate unstable runs, measure named mechanics and detect survived faults | Declare the denominator and assertions independently. Repeating a wrong expectation will not make it right. |
| 16 | Rehearse synthetic save upgrades, interrupted commits, rollback and conflicting writes | Bind the real serializer and persistence semantics to the generated cases before signing off on an update. |
| 17 | Correlate pose, contacts, camera motion, framing, speech and subtitles across a sequence | Export timestamped samples, tolerances and relevant surface or clipping observations. |
| 18 | Review expected audio triggers, repetition, ducking, placement, sync and cleanup | Supply real event traces, mixer settings and optional PCM evidence. Listen to dialogue before approval. |
| 19 | Onboard projects, target tests, monitor several workspaces, create daily reports and prepare reviewable GitHub requests | Supply a reviewed change list and bindings. Estimates are relative. Issue and draft PR creation require separate, explicit approval. |
| 20 | Scan test builds, compare release files, bind receipts to exact packages and record named approvals | Authenticate the build pipeline and reviewers separately. Scanning text cannot rule out all credentials or live connections in native binaries. |

## Standards

The module boundary is the Studio measurement interface. Plan readers accept data. Browser, device and editor actions live behind dedicated adapters with explicit switches. Bind game-specific behavior at the reset and observation seam. Reuse the same route validator and result reader from the desktop, CLI and trusted harness. This reduces the chance that checks vary by entry point.

Large traces now keep full incident detail in artifacts, unreadable history is isolated, and oversized reports fail before publication. Timeline capacity follows the maximum number of retained attempts. Recorded pauses survive through the final checkpoint. Desktop replays can be stopped and cannot overlap in one project.

## Spec

The logic review exposed five defects. Candidate fixes now face both the original and minimized case. Imported saves with missing evidence fail. Duplicate attempt IDs cannot establish independent repetitions. A transient crash or timeout gets fresh reset attempts. Smaller changes rank ahead of larger changes when both pass. The security review also moved signing-material detection into the shared package scan. These checks have local regression coverage.

## How to evaluate an unfamiliar game

1. Pick a short interaction with a known outcome. In 2D, try a menu purchase followed by a scene change. In 3D, try movement through a doorway to an interactable. Capture both visible output and authoritative game state.
2. Prove the test sees a deliberately introduced defect in a disposable build. Restore the clean build. Repeat under the same seed and verify a consistent result.
3. Vary the device, frame rate and input sequence separately. Investigate divergent state before adjusting tolerances. Confirm world units, axis conventions, collision layers and arrival thresholds in the editor.
4. Test an independent path to the same outcome. For a barracks, verify stock decreases once, recruitment creates one unit, placement is valid, the save survives an upgrade and the formation can leave the building.
5. Keep a minimized test with the fix. Review the before and after evidence and every unmeasured platform. Run the [release checks](README.md#protect-release-packages) against the actual shipping artifacts.

The training project demonstrates the workflow with fictional data. It makes no claim about readiness of another game.
