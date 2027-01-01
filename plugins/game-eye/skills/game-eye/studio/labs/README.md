# Local test labs

Use Node 22 or newer from the Game Eye skill directory. Start with a disposable project that contains no credentials, wallets, production services or player data. Run the [example plan](example/game-eye.json) with `node studio/run.mjs inspect --root studio/labs/example`. The dashboard's Labs data includes monthly stock, milestone timing, strategy rankings and a ledger journal. Warnings on the sample are intentional.

## Compare design changes

Inside `modules.labs.economy` give each cohort a short ID, player count, daily probability of being active and actions per active day. Each design has a short ID and nonnegative whole amounts per action. The simulation applies coin income and goods harvest, then subtracts upkeep and consumption. It records any shortage, floors each balance at zero and buys affordable upgrades in order. The same seed and roster replay the same active days for every design. Deltas compare to the first design.

Use 1–3,650 days and at most 20 million combined player-days. Review the number of players reaching each milestone alongside the median and 95th percentile day. Missed upgrades have no completion date. The coin-to-goods index adds one unit of each resource per player to avoid division by zero, then scales the first period to 100. An increase above `maxPriceChangePct` (default 25) flags possible inflation pressure. This proxy excludes market trading. Each period covers up to 30 days. Optional combat trials compare named units and equipment against equally weighted enemies, with the attacker moving first. A gap above 50 percentage points warrants checking difficulty and cost.

## Verify interrupted rewards

`"web3":{}` runs a fixed sequence of synthetic events for `demo-player`. It exercises rejection, loss of confirmation, an outage, a restart from serialized state and a duplicate submission. There are no private keys, blockchain addresses, provider URLs or live transfers. This tests a reference ledger in memory. It does not contact a wallet or a chain.

To test a different route, put these objects in `web3.steps`.

```json
[
  {"action":"connect"},
  {"action":"interrupt","id":"demo-reward","coins":10,"nft":"demo-badge"},
  {"action":"outage"},
  {"action":"restart"},
  {"action":"connect"},
  {"action":"sync"},
  {"action":"restore"},
  {"action":"sync"},
  {"action":"submit","id":"demo-reward","coins":10,"nft":"demo-badge"}
]
```

`disconnect` closes the synthetic account. `reject` takes the same fields as `submit`. NFT IDs are optional and unique. All IDs must begin with `demo-` followed by a lowercase letter. To compare a disposable game's own exported trace, supply `web3.observed` as an array of post-action measurements like `{"step":1,"balance":0,"nfts":[],"pending":1}`. Step numbers start at zero. Compare balance, pending count and sorted NFT inventory at every step. Missing rows remain unverified.

## Run a local multiplayer test

```sh
node studio/labs/run.mjs multiplayer --allow-local --root /path/to/test-project --stages 2,4,8,12,16 --rounds 20 --latency-ms 2 --min-players 8
```

This starts a dedicated loopback server and real TCP clients on one machine. Each cohort opens a new room. A client loses its first move reply and retries after reconnecting. Halfway through, the room interrupts all connections and clients reload state. Clients then request the same shared reward and race to write the same inventory revision. The check expects one grant, one winner, intact movement and identical final snapshots. A stalled or malformed connection aborts collection.

Use the printed file path under `modules.labs` to review it with Studio. For example, set `"multiplayer":".eye/labs/match-ABC123/measurements.json"` with your actual folder name. Optional `minPlayers` and `maxP95Ms` default to 2 and 250. The direct collector accepts `--min-players` and `--max-p95-ms`. Studio only reads measurements. The largest consecutive passing stage is a lower bound for this workload. Response timing includes configured wait time, browser rendering is absent and no public server is contacted.

## Connect a development game

The [server adapter](server.mjs) binds to `127.0.0.1` on a random port. In the local development process, import `startServer` from that file and pass an async room factory. Run only in a dedicated, disposable process with offline dependencies. The example uses the bundled fixture. Substitute your development room factory to exercise your game.

```js
import {startServer,fixtureRoom} from './studio/labs/server.mjs';
const endpoint=await startServer(fixtureRoom);
console.log('Local adapter',endpoint.port,endpoint.session);
process.once('SIGINT',async()=>{await endpoint.close()});
```

Pass `--port` and `--session` with those exact values to the collector. The handshake checks protocol, disposable mode and matching session before sending commands. The session value identifies this test wrapper. It is not a security credential. Close the wrapper after each run, and use a single-user test environment. Limit a run to five increasing stages of 2–16 clients and 2–40 movement rounds. The wrapper accepts at most eight fresh rooms.

The factory receives a player count and returns a room with `handle({player,op,seq})`, `interrupt()` and optional `close()`. Map these asynchronous operations to disposable game state.

- `state` returns exactly `{positions:[0,0], grants:0, itemRevision:0, owner:null}` for two new players. The positions array contains one integer per player.
- `move` increases that player's position by one for each new sequence, starting at 1. Repeated sequence values must be idempotent. Return `{position:1}` with the resulting position.
- `claim` competes for a single room reward and `put` writes a shared item at expected revision zero. Return `{accepted:true}` to exactly one caller per race, false to others. Persist the winning zero-based player ID as `owner`, increment `itemRevision` once and issue the reward once.
- `interrupt()` restores the isolated room from its saved state before the adapter closes client connections. The fixture round-trips JSON in memory. This exercises a room interruption, not a machine reboot.
