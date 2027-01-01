# Game Eye for Unreal Editor

Follow the [offline UE 5.9 runner](../unreal/README.md) to build the plugin and record a disposable level. In an isolated editor copy use **Window → Game Eye**. Refresh scans the current editor world and loaded project Blueprints. Select a row to focus the actor, graph node or native function. C++ navigation uses Unreal's configured source accessor and symbols. The panel limits its browser to 500 links and scans local objects directly. It never opens a file or runs commands supplied by a report. Capture local sample writes a new capture under Saved/GameEye. For PIE, the first game world is sampled.

Add the following to the Studio plan. Only `capture` is required. Adjust the map and exact class names for the project. Keep references relative to the offline workspace.

```json
{
  "modules": {
    "unreal5": {
      "capture": "Saved/GameEye/capture.json",
      "insights": "timers.csv",
      "budget": {"naniteMs":2,"lumenMs":3,"vsmMs":2,"niagaraMs":1,"streamingFrames":30,"emitters":32,"lossPercent":1},
      "automation": {"name":"Harbor","map":"/Game/Maps/Harbor","classes":{"PlayerStart":1,"StaticMeshActor":1}}
    }
  }
}
```

- Open `blueprint-flow.svg` for an 80-node preview and `blueprint-flow.json` for full captured links, package dependencies and script signals. Entry reachability follows connected execution pins. Unknown entry providers or dangling edges leave a graph unverified. Pure data nodes are excluded. A recorded signal identifies a visited call site when debug symbols resolve the node. It does not confirm native completion or every executed instruction.
- Loaded project assets only. The exporter bounds graphs at 4,096, nodes at 25,000, links at 100,000 and dependencies at 50,000. Blackboard selectors are compared with inherited key names without copying values. Gameplay Ability System checks read reflected grants without activating them. Emitter counts are configuration, not live particle counts.
- World Partition readiness, visible levels and pending requests are sampled per frame. Record the full route before diagnosing a stall. Use a TimingInsights.ExportTimerStatistics CSV for Nanite, Lumen, virtual shadows and Niagara timing. Budgets compare inclusive milliseconds per invocation of each matching timer among the 500 largest exclusive totals. Inspect the original track to distinguish GPU and CPU. NullRHI provides no GPU measurement.
- For local multiplayer, supply a server capture and add `"peer":"client.json"` from an isolated client at the same checkpoint. The optional `budget.driftCm` defaults to 25. Only movement-replicated actors with matching paths, classes and compatible roles are compared. Missing relevance, differing clocks or prediction can explain discrepancies. No session is launched.
- Automation writes a reviewed-source candidate, `GameEyeHarbor.cpp`, under the report module. Put a reviewed copy in the offline editor module's Private folder with UnrealEd as a dependency. Rebuild, open the named map, then run `GameEye.Generated.Harbor` in Session Frontend → Automation. The test checks exact class minima in the loaded editor world. It cannot switch or save maps. The included `GameEye.Editor.Navigation` test opens the tab and exports a transient Blueprint.
- For native verification set `GAME_EYE_UE5_CAPTURE` to a 10+ frame standalone NullRHI export and run `node --test tests/unreal5-native.test.mjs tests/unreal5.test.mjs` at the repository root.
