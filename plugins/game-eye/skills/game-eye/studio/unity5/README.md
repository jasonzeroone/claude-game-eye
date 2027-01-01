# Unity project review

Use a trusted disposable project copy with synthetic saves, no credentials and production connections disabled. Import and preview can run project Editor scripts. Only install this Editor extension in that copy.

1. Copy the two C# files from `studio/unity5/Editor` into `Assets/GameEye/Editor`. The target is Unity 6.7 with UI Toolkit, animation, 2D and 3D physics, and JSON serialization.
2. Save the scenes you want inspected. Choose **Tools → Game Eye → Project review**. Set a workload label for a repeatable memory checkpoint or leave it blank to use the active saved scene path. Select **Inspect project and export**. Filtering affects the visible list only.
3. Use **Select affected object or asset** to ping the object. Opening an unloaded scene requires confirmation and adds it to the current scene set. If Unity cannot resolve the original object, the panel selects the source asset. Rerun the review after editing.
4. Use the saved path in the Studio plan at the project root. Export folders are unique. Leave `before` and `growthBytes` out for a first scan. Adjust the example thresholds and collision rules for the game.

```json
{
  "name": "Offline project review",
  "modules": {
    "unity5": {
      "capture": ".eye/unity5/review-current/inspection.json",
      "before": ".eye/unity5/review-prior/inspection.json",
      "requireAddressables": true,
      "budgets": {"playerBytes": 200000000, "variants": 1200, "bundleBytes": 40000000, "growthBytes": 15000000},
      "collisions": [
        {"a": 2, "b": 5, "dimension": "2D", "collide": false},
        {"a": 0, "b": 0, "dimension": "3D", "collide": true}
      ],
      "generateTests": true
    }
  },
  "gate": {"required": ["unity5"], "blockUnverified": true}
}
```

Run `node studio/run.mjs inspect --root <copy>` from the Game Eye skill directory. The report folder includes `unity-graph.json` with direct edges, scene links and scenes affected transitively by findings. Studio reads the saved capture without launching Unity. A headless export on a closed project uses `Unity -batchmode -nographics -quit -projectPath <copy> -executeMethod GameEye.Unity5.GameEyePanel.Export`. A batch launch with no active saved scene may lack a workload label for memory comparison.

## Reading the evidence

- The review walks saved prefabs, scene preview hierarchies and inactive objects. It checks missing component scripts, declared component requirements, dangling object references and stale overrides. An unassigned optional field is valid. Scene dependencies come from Unity's asset database. Runtime string loads and dependencies outside the indexed project can escape detection.
- Animator findings cover nested state machines, defaults, motion, destinations and local reachability. Cross-machine transitions, blend conditions and intentionally motionless states need human judgment.
- Optional Addressables inspection reads explicit group entries using the installed package's Editor settings. Compare key collisions and unresolved GUIDs with the catalog. Bundle checks cover named AssetBundles, dependency cycles and uncompressed source bytes per bundle.
- Shader budgets apply per serialized shader variant collection. Counts exclude runtime compilation and player stripping. Player bytes come from the latest successful player build report for the active target. Rebuild the project first to avoid stale data.
- Memory deltas compare pre-inspection profiler counters for the same Unity version, active target, mode and workload across distinct samples. These are process counters. Confirm suspected leaks with retained-object profiling. No heap contents are exported.
- Both physics matrices use unordered layer indices 0–31. Each configured pair becomes an independent assertion. Missing requested evidence appears as unverified.
- Exports include asset paths, addresses, object names and field names. Keep them local and inspect them before sharing. Studio accepts up to 50,000 assets, 500,000 dependency edges and 64 MiB per JSON input.

## Run the generated tests

With Unity Test Framework installed, copy both generated files `GameEyeProjectTests.cs` and `GameEye.Project.Tests.asmdef` from the report folder to a new `Assets/GameEyeTests` folder in the disposable project. Open **Window → General → Test Runner** and run the EditMode suite, or close the project and use the following command.

```text
Unity -batchmode -nographics -projectPath <copy> -runTests -testPlatform EditMode -testFilter GameEyeProjectTests -testResults <absolute-results.xml>
```

The generated assembly is Editor-only. It checks the captured prefab, scene and Animator Controller paths, script slots, missing prefabs, object references, Animator defaults and declared collision rules. Generate 1–4,096 test cases per project copy. Studio never installs or executes generated code.

For the integration test, set `GAME_EYE_UNITY5` to the absolute Unity 6000.7.0f1 executable and run `node --test tests/unity5-native.test.mjs` at the repository root. The test builds a new project under `.eye/Unity5`, opens the window controls, exercises selection and runs the generated tests with Unity Test Framework 1.9.0.
