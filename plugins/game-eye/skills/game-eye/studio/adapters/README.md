# Export a game snapshot

Use development builds only. In your disposable project root save the first example as `world.json` and the second as `game-eye.json`. Engine detection checks files at the project root and dependencies in package.json. It provides a hint and never starts an editor.

```json
{
  "engine": "Custom",
  "up": "z",
  "unitsPerMeter": 100,
  "objects": [
    {"id":"Gate","center":[100,600,200],"size":[120,30,150],"solid":true,"triangles":302}
  ]
}
```

```json
{"name":"Gate review","modules":{"adapter":{"snapshot":"world.json","budgets":{"objectTriangles":80000}}}}
```

Run `node studio/run.mjs inspect --root /path/to/project` from the skill folder. Inspect the placement map, overlap candidates and evidence limits.

- Use stable, unique object IDs. Bounds are world-space, axis-aligned, full dimensions. For flat XY sprites use zero depth for every object. In 3D use positive sizes. The default is metres with Y up. Z-up data maps X, Z, Y to the review axes.
- Size, expectedSize, center, visibleDistance and groundY use source units. Ground height is a scalar on the source up axis. Supply optional navigation, frames, characters and ui using the metric [analysis formats](../analysis/README.md). Character poses and elevation grids must already be in review coordinates.
- [Browser](browser.mjs) exports `snapshot(scene,{THREE})` for Three.js, `snapshot(scene)` for Babylon.js and `snapshot(scene,{pixelsPerMeter:100})` for Phaser. In a test harness serialize the return value with `JSON.stringify`. A scene's current bounds can differ from animated geometry. The Phaser adapter covers visible top-level children with bounds.
- [Godot 4](game_eye.gd) exposes `preload("res://game_eye.gd").capture(root)`. Use it in a debug build and serialize with `JSON.stringify`. It inspects visible MeshInstance3D nodes in the selected subtree.
- [Roblox Studio](GameEye.luau) is a ModuleScript. Call `require(module)(workspace.TestRoom, studsPerMeter)` in Studio. It returns a JSON string for descendant BaseParts. Pass your game's scale.
- [GameMaker](game_eye.gml) provides `game_eye_capture(100)` in a debug room. It returns JSON with a visible sprite's collision box and a flipped Y coordinate. Confirm your pixels per metre.
- For native reports use the [Unity inspector](../../unity/editor/README.md) or [Unreal plugin](../unreal/README.md).

The exporters for Roblox Studio and GameMaker are templates. Verify them with a known object in your installed editor. Never put these debug tools in a production release.
