# Spatial memory

Use [spatial.mjs](spatial.mjs) with the [visual learning loop](README.md). Pass one validated tracker step to `update` for each sample. Read the cell before issuing the next movement. An empty cell means no evidence. Test traversability separately.

```js
import {createSpatial} from './spatial.mjs';

const map = createSpatial({resolution: 256, cellSize: 1, origin: [0, 0]});
const summary = map.update(step);
const center = map.sample('screen', 128, 128);
const landmarks = map.snapshot();
```

## What a grid contains

The sensory sample (`sensory()`) contains the current timestamp, image dimensions, visible boxes and proposed command. The next update replaces it. Two preallocated grids hold the working set. `sample(space, column, row)` returns a decoded cell or `null`.

- The `screen` grid scales the image into a square. Columns increase to the right and rows increase downward. A visible bounding rectangle takes priority over a prediction. If two observed rectangles overlap, the nearer measured depth takes priority. A rectangle approximates the object's occupied pixels.
- The `world` grid looks down on X and Z. The column is `floor((x - originX) / cellSize + resolution / 2)`. Substitute Z for X to get the row. Set `step.worldOrigin` to a new pair of coordinates to move the window. Full axis-aligned `worldSize` sets the footprint. A calibrated camera estimate has no measured Z extent and remains inferred. Screen boxes alone never populate this grid.
- `sampleWorld(x, z)` searches the sparse set of remembered positions, including places outside the window. Memory expires after 1–30 unseen samples, eight by default. `snapshot()` returns up to 128 recent landmarks with explicit host `worldId`, label, measured XYZ and optional size. Pass them as `landmarks` on a later visit to the same coordinate system. They start inferred. Establish a new tracker on camera cuts. Reuse a stable host ID only for the same physical object.
- `legend()` maps session symbols A through Z, AA and onward to track IDs and labels. Symbols are local to the map. `preview(space, size)` returns a flat, row-major visibility map, 32 × 32 by default, with the strongest available evidence in each bin.

## Encoding and capacity

Each grid cell has nine synchronized planes totaling 20 bytes.

| Plane | Bytes | Encoding |
| --- | ---: | --- |
| Identity | 4 | Local numeric key, zero for empty |
| Classification | 2 | Active type code, recycled after the last instance expires |
| Depth | 2 | Positive observed or estimated depth in hundredths of a unit, saturated at 655.35. Zero means unavailable |
| Confidence | 1 | Evidence weight from 0 to 255. Missing samples retain 80% of the prior weight per step |
| Visibility | 1 | 0 empty, 1 observed, 2 inferred, 3 hidden |
| Last observation | 4 | Session milliseconds modulo 4,294,967,295. All ones marks a restored location with no observation this session |
| Motion X, Y, Z | 2 each | Signed eighths of a screen pixel or hundredths of a world unit per second. Values saturate at ±32,767. −32,768 means unknown |

Screen velocity has no Z component. World motion uses the host's physical measurements with Y up. Confidence scores rank evidence and do not estimate probability.

| Side | Payload per grid | Two payloads |
| ---: | ---: | ---: |
| 64 | 80 KiB | 160 KiB |
| 128 | 320 KiB | 640 KiB |
| 256 | 1.25 MiB | 2.5 MiB |
| 512 | 5 MiB | 10 MiB |
| 1024 | 20 MiB | 40 MiB |

An additional two-byte generation stamp and four-byte active index per cell avoid clearing both grids on every update. Stamps reset on rollover at 65,535 generations. `summary.totalBytes` includes both payloads, both sets of metadata and eight bytes for publication, at most 52 MiB plus eight bytes. JavaScript object bookkeeping, imagery and inference have separate costs.

For a trusted local worker, request `shared: true` on hosts with `SharedArrayBuffer`. One producer calls `update`. Send `sharedView()` to the reader, which calls `sampleShared(view, space, column, row)`. The reader receives numeric codes and the local symbol. Check the producer's legend for its label. If the writer remains busy during the bounded read, retry after the producer signals completion. Treat shared arrays as read-only on the worker.
