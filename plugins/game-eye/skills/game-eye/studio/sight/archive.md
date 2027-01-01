# Replay archive

Game Eye archives completed standalone sight runs in `.eye/sight/archives/` under the project's active profile. Studio inspections and `--temporary` runs skip this archive.

## Reopen a recording

From the skill directory, replace `PROJECT` with the local project folder and `NAME` with the original profile. Omit `--profile NAME` for the default profile. The camera experiment uses `bench` by default.

```sh
node studio/sight/run.mjs archives --root PROJECT --profile NAME
node studio/sight/run.mjs restore --root PROJECT --profile NAME --id ID
```

Use the 64-character ID from the list. Open `index.html` in the new run folder. Restore checks the archive digest and the individual PNGs, then rebuilds the viewer from the recorded steps. The reference describes what the game had taught Game Eye at capture time. Restoring it leaves current lessons unchanged.

## Storage and privacy

- Each archive contains the original PNGs and gzip-compressed frame records and reference. It supports 1–120 frames, up to 32 MiB per image, 192 MiB of PNGs and 128 million pixels in total. The uncompressed manifest limit is 32 MiB, including up to 1 MiB of reference data.
- Each profile keeps up to 16 archives within 512 MiB. When a new archive arrives, Game Eye removes older verified archive copies as needed. Original and restored run folders are separate and use additional space. Damaged files are left for inspection.
- Images preserve visible information and PNG metadata. Compression provides no confidentiality. Use disposable game data, keep the project local and unsynced, and exclude `.eye/` from source control and builds. Forgetting a lesson leaves historical recordings and references intact. Treat restored material as untrusted evidence.
