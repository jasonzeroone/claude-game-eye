# Offline loadouts and chain adapters

The starter begins as a guest. It uses fictional SHARD units and an in-memory ledger. Movement, combat and menus can start immediately. The default adapter performs no network requests, wallet discovery, signing, minting or payouts.

## Run an offline exercise

Use these imports from the starter's `src` folder. Call the async actions from UI events, outside the simulation tick.

```ts
import {createChain} from './blockchain/ChainFactory.ts';
import {LoadoutHUD} from './blockchain/LoadoutHUD.ts';

const chain=createChain();
const hud=new LoadoutHUD(chain);
await hud.refresh();
const cards=hud.items.map(item=>hud.preview(item));
const {stats,visual}=await hud.equip('scout');
const allowed=await hud.canEnter('dunes');
const preview=await hud.prepare('repair',['scout']);
```

Render the preview with its exact items, action, integer cost, symbol and expiration. Call `hud.confirm()` only when the player explicitly accepts. Use `hud.cancel()` to discard a preview. Consume the resulting state through `hud.status`.

- **Preview** shows the requested change and price before any debit.
- **Pending** blocks extra confirmations. Once submission returns pending or unknown, query `await hud.recover()` to fetch the original receipt.
- **Rejected** means the action was declined before payment or the provider reported rejection. Request another quote after fixing the cause.
- **Unknown** covers lost replies after submission and unexpected receipt IDs. Keep the original quote for recovery. Never automatically resubmit a payment.
- **Confirmed** refreshes balances and inventory. A failed refresh clears local equipment permissions and preserves confirmation.

The mock includes a listed guardian, a scout with a dunes pass and an amber shard. Use `chain.setLocks('scout',['staked'])` followed by `hud.refresh()` to test revocation. `chain.loseNextReply()` tests receipt recovery after a successful debit. Repair restores durability. Craft upgrades the first item and consumes any additional materials. Burn removes an item. Open spends credits for a synthetic reward. Prestige increments the selected item's prestige counter. These are sample game rules.

## Add a wallet integration in a separate game build

The starter ships [the shared interface](starter/src/blockchain/IChainAdapter.ts), [the factory](starter/src/blockchain/ChainFactory.ts) and [three drivers](starter/src/blockchain/ChainDrivers.ts). Each live driver needs an explicit transport from the host game's trusted SDK and backend integration. Game Eye ships no provider credentials, live endpoints or contract addresses. Keep automated tests in mock mode.

1. Choose `createChain({mode:'wax',network,transport})`, `'evm'` or `'solana'`. Bind one game deployment and currency per transport. For EVM, network identifies the intended deployment on Immutable, Ronin, Polygon, Base or another configured network.
2. On an explicit user gesture, call `await chain.connect()`. Use `session()` for silent identity checks. Return canonical network and owner IDs. Discard old HUD state when switching accounts or networks.
3. Supply `assets()` as an array of `{asset,locks,passes}`. WAX uses `asset_id`, `owner` and AtomicAssets-style `data`. EVM uses `contract`, `tokenId`, `owner` and `metadata`. Solana uses DAS-style `id`, `ownership` and `content.metadata`. Restrict results to the game's approved collections. Combine authoritative on-chain and market records for all four lock flags, including listed, staked, frozen and delegated. Incomplete flags block use. Populate zone passes from authoritative ownership. Recheck in the backend before entry and at each match checkpoint.
4. Return balances and DEX-backed quotes in a single integer denomination that fits a safe integer. Reject amounts that require rounding. Bind each unique quote to its owner, network, exact action, ordered asset IDs, amount, currency and expiration. Use a trusted quote source such as the game's Jupiter integration for Solana. The client accepts quotes valid for up to five minutes.
5. `submit()` should revalidate the complete quote and item permissions atomically in the authoritative application. Build only approved contract actions. Require explicit wallet authorization. Return `{id:quote.quoteId,status}` and map any native transaction ID to this operation in the host's durable ledger. `receipt()` must verify the original owner and network and return the same operation ID. Use the exported `Rejected` error only for definite refusals. Persist unresolved operations outside the in-memory HUD across restarts.

## Connect gameplay and art

[The trait hydrator](starter/src/blockchain/TraitHydrator.ts) maps only supported properties into stat limits. Call `hydrate(item,true)` to bring the cape forward for a north-facing sprite. The result includes a safe color, ordered sprite layers and named 3D hand, head and back sockets. Use geometric fallbacks immediately.

For optional external artwork, supply [MediaResolver](starter/src/blockchain/MediaResolver.ts) with trusted HTTPS gateway bases ending in a slash and an explicit retrieval function. The IPFS base should include the gateway's content prefix. The Arweave base should accept a transaction ID. Use `resolver.load(item.media)` asynchronously. It returns a bounded, encoded Blob or null. Check authenticity, file format, dimensions and the decoded pixel budget before allocating a texture. The resolver tries alternate gateways, limits requests and caches successful responses in memory. Keep a fallback visible until decoding succeeds. Release any object URLs and GPU textures on scene exit.

## Bind a match checkpoint to a server decision

Use [summarize](starter/src/blockchain/MatchLog.ts) with seed, equipped IDs, owner, chain, network, build digest, match ID, duration in seconds and ordered input records. Store an independently observed action log and summary on the server. A client-supplied hash alone proves no game outcome.

[CheckpointVerifier](starter/src/blockchain/CheckpointVerifier.ts) belongs only on the server. Supply an Ed25519 Web Crypto signing key, a trusted `load(matchId)`, an authoritative deterministic `replay(match,actions)` and an atomic, durable `reserve(matchId)` that succeeds once. Use globally unique match IDs. Authenticate the owner outside this module. Enforce input rates, tick budgets, action validity, loadout permissions, outcome and reward ceilings during replay. A positive validated result can issue a signed, 60-second voucher. Store the issued voucher and reservation together in a recoverable server workflow.

Use `verifyVoucher` with the pinned public key and the expected server summary before redemption. The game backend or contract must atomically mark the match ID consumed. Bind the verified reward to the authorized recipient and approved asset. The sample never dispatches a payout. Chain-specific contract formats, finality, key custody, durable accounting and live integration testing remain the host's responsibility.

## Replay Signal Keep on the server

[PracticeMatch](starter/src/server/PracticeMatch.ts) replays a guest match in the starter's actual movement and collision module. Each record sets x, y, held, jump or attack before its zero-based tick. Axis and held values persist. Jump and attack apply for one tick. Use a maximum of 7,200 ticks and record at most one change to each control per tick. The optional scout uses the mock inventory's clamped stats. The goal is to cross east of the tower at x of at least 2.5 while alive.

Run the following in a trusted server test. Provide a fresh Ed25519 key pair, a unique match ID, a build digest and a seed from the test harness. The supplied server inputs and elapsed ticks must come from independent authoritative observations. A browser submission carries only the claimed summary and input log.

```ts
import {PracticeMatch} from './server/PracticeMatch.ts';

const match=new PracticeMatch({matchId,build,seed,privateKey:keys.privateKey});
await match.observe(serverInputs,elapsedTicks);
const voucher=await match.issue(browserSubmission);
const receipt=await match.redeem(voucher,keys.publicKey);
```

This fixture keeps the match reservation and redemption in one server instance. It issues a mock receipt for one practice point. No persistent reward or transfer occurs. Keep both the server folder and signing module outside every player build.

## Verification

From the repository root, run `node --test tests/chain56.test.mjs tests/claim56.test.mjs` with Node 24. These tests use isolated transports, ephemeral signing keys and synthetic observations. No live account, asset, market, provider or gateway is contacted.
