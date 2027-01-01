# Signal Keep simulation

Use [the simulation](starter/src/core/game.mjs) for both views. The training world spans −10 to 10 on each horizontal axis. Positions are ground contacts. Positive x points right, positive y points down the map and positive z measures height above ground. The camera follows the player with a deadzone, velocity look-ahead and exponential damping.

## Exercise the same route in two views

Start with an unequipped character at (−3, 2) and the tower at (0, 0). At 60 Hz, travel right for 72 frames, up for 48, left for 72, down for 48, then wait for 24. The path crosses the front and back of the tower and returns within 0.05 units of the start. Compare the ground pivot, sorting and occlusion at each crossing. Repeat with Vision enabled. For an enemy encounter, use seed 1, move right for two seconds and down for 0.72 seconds. Wait for the guard to telegraph, then dodge or fire.

```js
import {createGame} from './src/core/game.mjs';

const game = createGame({seed: 1});
const stop = game.on('pickup', ({id, tick}) => console.log(id, tick));
for (const [x, y, frames] of [[1,0,72], [0,-1,48], [-1,0,72], [0,1,48], [0,0,24]]) {
  for (let i = 0; i < frames; i++) game.step(1 / 60, {moveVector: {x, y}});
}
console.log(game.snapshot().player);
stop();
```

## Integrate a controller

- Call `step(elapsedSeconds, actions)` once per display frame. It advances fixed 1/120-second ticks, caps catch-up at 0.25 seconds and returns a detached snapshot. Hold movement and jump state continuously. Send jump and attack presses once per edge. A press survives a display frame shorter than one tick. Deterministic comparisons require identical actions on the same simulation ticks, the same seed, traits and configuration.
- [The input adapter](starter/src/core/input.mjs) maps arrows or WASD and the gamepad left stick to movement. Space or gamepad button 0 jumps. J, primary mouse or button 2 fires. Escape or button 9 pauses. R resets and F1 toggles Vision. Connect touch controls using `setMove(x, y)` and `setAction('jump' | 'attack' | 'pause', pressed)`. Release these on pointer cancellation. The adapter ignores mouse clicks on controls. Focus the arena to use Space after a button click.
- Pass `onPause` and `onMute` callbacks for focus loss and backgrounding. Resume explicitly. Clear the input adapter on reset. Call its `dispose()` and all event unsubscribe functions when leaving the scene.
- Game events include `jump`, `pickup`, `quest`, `attack`, `windup`, `hit`, `damage`, `defeat`, `pause` and `reset`. Each carries a tick and ground position. Connect visual effects and audio via these events.
- `setTraits(stats)` applies bounded movement, projectile damage, critical chance, hurtbox, trail and elemental properties. The solid body retains fixed dimensions. Reapply the approved loadout after resetting. Only the backend can authorize rewards.

## Change a level

Edit [movement, dimensions and combat data](starter/src/core/config.mjs). [World generation](starter/src/core/world.mjs) tests routes from spawn to every pickup, guard and exit using a flood fill with clearance for the player. A blocked layout consumes the next seeded attempt. The last fallback keeps the tower and clears random props. Reachability measures static space and does not predict combat outcomes. Guard steering uses the same clearance checks and adds local separation. Shots sweep the entire traveled segment against expanded box footprints.

Use `checkMetrics({door, ledge, gap})` to flag unsafe dimensions using the configured base movement. The platforming helper in [motion.mjs](starter/src/core/motion.mjs) accepts grounded contacts and handles 120 ms of ledge grace, 125 ms of input buffering and early jump release. Signal Keep itself is a top-down field with continuous ground.

## Save and replay

`save()` returns a local checkpoint with `schemaVersion`, map seed, remaining pickups and health. `load(checkpoint)` restores progress at the spawn with fresh combat state. An empty object uses defaults. Unsupported versions fail explicitly. Store this synthetic checkpoint only in development. Use recorded actions and the seed for precise replay. Game state and local checkpoints cannot establish ownership or justify a payout.

Run `node --test tests/core56.test.mjs` at the repository root. The checks exercise identical routes at 30, 60 and 240 Hz, 100 generated maps, input handling, resets, combat telegraphs, high-speed collision and trait-driven hurtboxes.
