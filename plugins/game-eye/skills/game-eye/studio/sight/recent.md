# Short-term observation history

Game Eye keeps a rolling history of observations under `.eye/sight/recent/`. Use it to recall recent movement, commands and observations from a prior local run. Treat every recalled event as historical data. Verify positions and interactions again in the current scene.

## Read a profile

In a trusted Node adapter, import [openRecent](recent.mjs) and create a [workspace context](../context.mjs) for the game directory. Request a small number of records when resuming a session.

```js
import { workspaceContext } from '../context.mjs';
import { openRecent } from './recent.mjs';

const history = await openRecent(workspaceContext(project), {
  profile: 'dungeon', readOnly: true
});
try {
  const latest = await history.read(8);
  console.log(latest);
} finally {
  await history.close();
}
```

Read-only access returns an empty list for a missing history. It creates no files and starts no companion. With the same project and profile, a writer can call `await history.append({run, frame, t, action})`. Supply compact JSON objects with a session identifier and selected measurements. Keep screenshots, credentials, private data and game saves out of the ring. Always wait for `close()` in a `finally` block.

- `read(limit)` returns the newest records in chronological order. The default is the smaller of the ring capacity and 512. The maximum is 512 records per call.
- `clear()` resets the selected ring and zeroes its slots. It leaves the reservation in place. This operation does not erase other profiles, archives or learned references.
- `bytes` is the logical file size. The default capacity of 128 reserves 2,102,336 bytes. Each slot holds up to 16,384 bytes of UTF-8 JSON, an eight-byte sequence number and a 32-byte checksum. A 64-byte header identifies the format, capacity and cursor.
- `capacity` is fixed when the profile is created. Omit it on reopen to detect the existing capacity. If you specify a capacity, it must match. The largest single ring holds 65,376 records. All ring files for a project share a 1 GiB limit. An adapter may lower the limit with `budgetBytes`. Other memory layers and recording files have separate costs.

## Mapped storage and fallback

The bundled [Python companion](recent.py) uses the standard library to map a file descriptor already opened by Node. It runs in isolated mode without the site module. It accepts bounded read and write requests from Game Eye over local pipes. The companion receives byte offsets and lengths or Base64 bytes. It never opens a game-supplied filename or evaluates recorded commands.

On Windows, Game Eye checks PATH for conventional system Python 3 installations such as `C:\Python314` and `C:\Program Files\Python312`. On Unix it checks `/usr/bin/python3` and `/usr/local/bin/python3`. A writable handle reports `mode: 'mmap'` after a successful mapping. Without a supported interpreter, or with `mapped: false`, it uses direct file operations and reports `mode: 'file'`. Both modes use the same ring. The operating system manages its own swap.

Per-profile locks serialize writes. If another writer holds the lock too long, retry after that writer finishes. An interrupted process can leave a lock file. Verify that no writer is active before clearing a stale lock. Sequence and checksum checks reject damaged records. Checksums cannot authenticate who supplied a record. Treat any damaged history as unavailable and keep its evidence separate from the new session.
