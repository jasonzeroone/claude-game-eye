# World and level checks · 5.2

Copy [the sample plan](example/game-eye.json) to a disposable project and run `node studio/run.mjs inspect --root <project>` from the Game Eye skill folder. Open **Explore world heatmaps** or import **Generated navigation tests** in a test harness. The atlas works offline. Use the layer selector, a route overlay and the keyboard arrows to inspect a cell.

## Describe a level

Use `modules.generation5` inline or supply `{"file":"maps/level.json"}`. Geometry and observations must be project-local JSON. The loader does not start an editor, run game scripts, inspect saves or upload anything.

- The grid accepts 1 to 512 equal-width rows of up to 512 cells or an open rectangle with width and height. Use a dot for open ground and a hash for blocked ground. A grid can also be a JSON file. Rows increase along the second axis. Cell [0,0] is the first column in the first row.
- Set origin to the world coordinates of the first corner, default [0,0]. cellSize is metres per cell. Declare an optional flat ground elevation or a heights matrix with one elevation per cell. Grid movement uses four neighbors. maxStep defaults to 0.5 m. The rule for steps is symmetric.
- The locations array requires 1–16 spawns and supports up to 512 total markers. Set id, cell and kind (spawn, poi, resource or interior). Resources also require a resource ID. Amount defaults to one. Mark walkable cells inside an interior and represent its actual doors and walls in the grid. A single solid box covering the whole building will obstruct its interior.
- Adjust maxTravel in metres between starting points and targets, maxEmpty for the largest square without obstacles, objects or markers, and resourceRadius (default 10 m). fairnessRatio defaults to 1.5. The report compares nearest path, nearby quantity and total reachable supply for each resource. Quadrant counts use the first half of each axis first. The density layer counts marker and bounds coverage per cell.
- Optional events are an array or JSON path with anonymous cell samples and kind visit or death. Deaths count as visits. Omit this key when no telemetry exists. The report leaves observations unavailable when missing. Generated paths are never folded into observed traffic.

## Import geometry

Choose one optional source. Each accepts inline JSON or a project-relative JSON file.

| Key | Input |
| --- | --- |
| snapshot | Studio adapter export with engine, up (y or z), unitsPerMeter, and objects with id, center and full size. Supply solid, visible and groundY when measured. |
| editor | Game Eye Unity Editor geometry scan with summary and objects. Projects active mesh bounds. Original mesh indices use the mesh- prefix. Unity mesh bounds alone lack collision evidence. Supply the grid or explicit solid flags. |
| unreal | Game Eye Unreal capture with units cm, engine Unreal and actors. Projects X/Y into the grid, Z to height. Original indices use the actor- prefix. Collision-enabled components are potential obstacles. |

Use selection with original zero-based row indices to focus on relevant bounds. Exclude skyboxes, player pawns, debug volumes and ground meshes from obstacle tests. The excluded count includes unusable rows. Truncated exports and missing evidence raise unverified findings. Set agentHeight (default 1.8 m) and tolerance (default 0.1 m). Elevations and tolerances use metres after conversion. Vertical placement checks need a ground sample, ground or heights. Without ground evidence, routing assumes a zero floor. Terrain intersections, overlapping footprints and invisible blockers are candidates for engine checks. A single walking layer cannot resolve overpasses, irregular meshes or target-specific collision channels.

## Generate tests and verify movement

Each spawn gets planned routes to all other markers and the farthest reachable cell in each occupied sector of a 3 × 3 partition. The atlas highlights cut vertices where removal splits a connected region. Route traffic counts one shortest path per generated test. The routes.json artifact includes check origins, targets, horizontal distances in metres, reachability and ordered grid paths. Unreachable tests carry null distance and an empty path. Large jobs stop at 500,000 combined path cells.

To replay inside a trusted disposable test harness, import `runRoutes` from `index.mjs`. Call `await runRoutes(plan, async check => myHarness.walk(check))`. The harness must reset to check.origin for each test and return consecutive observed grid cells including start and finish. Repeated samples are allowed. The verifier rejects skipped cells, blocked steps, excessive climbs and missed destinations. Never return the planned path as a substitute for observation.

## Evaluate procedural generation

- A sweep with first, count and wallChance adds seeded obstacles to empty cells while preserving markers. This tests the supplied layout against synthetic variation. Reduce count to one and set first to a recorded failure seed to reproduce.
- For actual procedural output, supply sweep.cases containing seed, grid and optional locations and heights for each exported case. Or import `runSeeds` and call `runSeeds(plan, seed => generateLayout(seed))` with sweep.first and sweep.count. A trusted synchronous generator returns grid, optional locations and optional heights. Callbacks are never loaded from plan files.
- Layouts use the same dimensions and permanent base obstacles. Use an open base rectangle to supply all obstacles per case. Check results include failed seed IDs, first failures, reason counts, longest reachable route and its seed. Over-budget distances, disconnected walking areas, unreachable locations and unequal starting access are counted independently. The limits are 50,000 seeds, 20 million total cells and 40 million start-weighted cells and markers. Use smaller batches for larger levels.
