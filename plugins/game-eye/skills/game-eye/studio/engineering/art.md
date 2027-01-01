# Signal Keep art and sound

Press F1 while circling the tower on [the test route](core.md). Blue outlines mark solids, green rings mark hurtboxes, red rings show attacks and projectiles, and gold arrows show facing. The labels show the current action, frame rate, frame time and active projectile and particle counts. Jump behind the tower to check that the scout rises while the contact shadow stays on the floor.

## Use a view

[The view adapter](starter/src/art/view.mjs) consumes the same snapshot in both modes. Supply a 16∶10 canvas and, for 3D, a local Three.js module namespace. The 3D view requires WebGL 2. Create a fresh canvas to change context type. Call `view.dispose()` when replacing the view.

```js
import {createView} from './src/art/view.mjs';

const view = createView(canvas, '2d');
const frame = game.snapshot();
const details = view.draw(frame, {debug: true, dt: 1/60, fps: 60, visual});
const feet = view.project(frame.player.x, frame.player.y, 0);
console.log(feet, details.occluded, details.drawCalls);
```

Use `createView(canvas, '3d', THREE)` for the perspective camera. Projection returns canvas pixels after drawing. Multiply by the ratio of CSS size to canvas size for a DOM marker. `details.order` records the ground ordering. WebGL resolves visible surfaces with depth testing. The 2D draw counter measures submitted scene items and the 3D counter measures renderer calls, so compare counts within one view.

## Change the art

- [Shared surfaces](starter/src/art/surfaces.mjs) generate the unit grid, grain, inset stone and compass markings. Muted teal terrain dominates the scene. Blue stone defines the architecture, with amber loot and cyan landmarks as accents.
- [The flat view](starter/src/art/flat.mjs) sorts by foot position and caches masonry in an atlas. The cape crosses the torso when the scout faces north. If you add an arch, sort its supports at their bases and draw its overhead span in a separate foreground pass.
- [The rig](starter/src/art/rig.mjs) attaches rigid parts to a shared bone layout. Pass a six-digit hex `visual.color` and `visual.sockets` with `socket_hand_R` (spear, staff or sword), `socket_head` (helm or hood) and `socket_back` (cape or pack). Both views have geometric defaults. Speed drives the stride, lean and bob. Impacts briefly flash white.
- [The 3D view](starter/src/art/volume.mjs) tests the line from the player to the camera against stone bounds. A screen-space dither reveals the scout behind a wall. The scene uses fog, key and fill lighting, rim highlights, contact shadows, a scrolling exit ring and a defeat dissolve. Repeated geometry shares instance batches. For new fences or foliage, use alpha cutout with depth writes. Use back-to-front blending for translucent surfaces and depth bias for decals.

## Route effects

[The sound adapter](starter/src/art/audio.mjs) synthesizes `jump`, `pickup`, `warning`, `click`, `hit` and `explosion`. Call `await audio.unlock()` from a user gesture after `const audio = createAudio()`. Use `audio.play('hit', source, frame.camera)` for positional effects or `audio.play('click')` for centered UI feedback. Horizontal offset controls stereo pan. Gain falls to zero at 12 world units. An independent seeded generator varies pitch by 5–10%. The default limit is three simultaneous voices per effect and twelve overall.

Mute with `audio.mute(true)` on focus loss. Unmute on explicit resume. Call `audio.dispose()` on exit. A context passed into `createAudio({context})` stays under caller ownership.

## Verify locally

With `GAME_EYE_LIBS` pointing to a trusted local `node_modules` containing Playwright and Three.js and Playwright Chromium installed, run `node --test tests/art56.test.mjs` from the repository root. The browser checks cover projection, camera limits, occlusion, debug pixels, draw batching and stereo audio. Captures go under `.eye/art56/`. Software WebGL checks rendering correctness and cannot establish a target device's frame rate.
