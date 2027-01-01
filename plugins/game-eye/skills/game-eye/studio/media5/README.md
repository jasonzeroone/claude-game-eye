# Cinematic and audio review

Add `"media5":{"sequences":"sequences.json"}` under `modules` in a Studio plan. Supply a JSON array of timed sequences, or embed that array directly. The following example exercises camera, pose, gameplay, trigger and object lifetime checks. Tracks are optional. Instrument a disposable test build and keep each timeline on a single clock. Use project-relative files inside that workspace.

```json
[{
  "id":"Landing",
  "durationMs":100,
  "frames":[
    {"ms":0,"camera":{"position":[0,1,3],"subject":[0.5,0.5],"occluded":false},
     "actors":[{"id":"Hero","position":[0,0,0],"state":"Land","weights":{"Land":1},
       "pose":{"hand":[0.2,1,0]},"feet":{"left":{"planted":true,"position":[0,0,0],"groundY":0}}}]},
    {"ms":100,"camera":{"position":[0,1,2.8],"subject":[0.5,0.5],"occluded":false},
     "actors":[{"id":"Hero","position":[0,0,0],"state":"Idle","weights":{"Land":0.6,"Idle":0.4},
       "pose":{"hand":[0.2,1,0]},"feet":{"left":{"planted":true,"position":[0,0,0],"groundY":0}},
       "intersections":[{"part":"Glove","depthM":0.001}]}]}
  ],
  "markers":[{"id":"land","ms":10,"animationMs":15,"actor":"Hero","clip":"Step"}],
  "voices":[{"id":"step1","clip":"Step","trigger":"land","actor":"Hero","startMs":20,"endMs":100,
    "source":[0,0,0],"origin":[0,0,0]}],
  "scenes":[{"id":"Courtyard","ms":0}],
  "objects":[{"id":"Hero","spawnMs":0,"despawnMs":100}]
}]
```

## Capture conventions

- Use milliseconds, meters, Y up, world positions, and joint positions relative to the root. Camera subject coordinates are normalized screen coordinates. Supply the engine's occlusion observation, per-foot ground height and positive penetration depth from garment or equipment probes. Planted feet use horizontal movement between adjacent samples. Use a common platform-local frame on moving platforms.
- Frames may also be a JSON array filename. Start at 0, increase timestamps strictly and include the last sample at durationMs. Missing intervals are unverified. Mark the first frame of a new shot with `"cut":true` to skip motion deltas across cuts. Use one normalized animation layer and mark intended instant actor transitions with `"hardCut":true`.
- A marker with a clip requires a matching voice linked by its trigger ID. Supply animationMs for event synchronization. Markers without a clip only check animation timing. Independent sounds can omit trigger. Source and origin give actual and expected emitter positions. Use distinct IDs per object lifetime.
- Supply observed voice start and end times. Overlap uses half-open intervals. Repetition is grouped by clip and actor. Voice flags `allowOverlap`, `allowRepeat`, `persistent` and `detached` permit intentional layering, repetition, cross-scene tails and object-independent playback respectively.

## Dialogue and mixer evidence

Add the following fields to a sequence lasting at least 1,500 ms. Replace filenames with your own aligned, uncompressed WAV stems. These files stay in the workspace. Only numeric diagnostics are emitted.

```json
{
  "clips":[
    {"id":"VO","file":"voice.wav"},
    {"id":"Bed","file":"environment.wav"},
    {"id":"Half","file":"voice-half.wav"}
  ],
  "voices":[{"id":"call","clip":"VO","startMs":0,"endMs":1500}],
  "dialogue":[{
    "id":"line01","voice":"call","background":"Bed",
    "caption":{"id":"line01","startMs":10,"endMs":1500,"characters":21},
    "visemes":[{"ms":120,"mouthMs":145,"expected":"A","shape":"A"}]
  }],
  "mix":[{"id":"voice_bus","reference":"VO","output":"Half","setting":0.5,"master":1}]
}
```

Voice and background stems cover the same dialogue interval. The RMS margin flags possible masking. Confirm comprehension by listening. Subtitle checks use line identity, timing and optional character count. Visemes compare expected sounds to captured mouth shapes and sequence timestamps. Mixer comparisons use matched input and output renders with linear gain controls. A zero setting checks peak leakage. Compression, normalization and ducking may alter the measured gain.

## Budgets and output

Supply optional `budget` alongside `sequences`. Defaults are shown below. Tune for your game and camera.

```json
{"gapMs":120,"cameraMps":25,"speedMps":12,"jointMps":16,"safeInset":0.05,"weightError":0.02,
 "penetrationM":0.02,"slideMps":0.15,"blendMs":100,"syncMs":80,"maxRepeats":4,"repeatMs":1000,
 "sourceM":0.5,"gainErrorDb":1,"speechMarginDb":6,"charactersPerSecond":20,"lipMs":80}
```

The module processes up to 100 sequences, 100,000 frames per sequence and 256 MiB of WAV data per run, with a 64 MiB limit per file. Review `media-review.json` for sequence totals and the first 500 timestamped observations per sequence. The Studio report groups repeated findings and caps distinct findings at 1,000. Use `gate.blockUnverified` to hold incomplete evidence. Only submitted tracks are analyzed. This module does not record footage, recognize speech or control the mixer.
