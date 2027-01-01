# Local object detection

Game Eye can search a screenshot for short descriptions such as `yellow box`, `cartoon character` or `stone arch` without training on that game. The model proposes names and bounds. Check them against the image. An empty result only means that no candidate cleared the score threshold. A match cannot establish identity across views, hidden geometry, collision or a gameplay effect.

## One-time setup

Use a trusted, local, user-owned folder outside game projects. The inference runtime contains executable code. The default is `~/.game-eye/detector`. To use another installation, set `GAME_EYE_DETECTOR_HOME` to its absolute path before launching Game Eye. Linked directories and UNC paths are unsupported. Game data cannot select the installation.

The following commands use PowerShell 7, Node 24 and npm. Run them in this guide's directory for a fresh installation. Allow about 1 GB for the CPU runtime and model on Windows, plus npm cache space. Only setup needs internet access.

```powershell
$ErrorActionPreference = 'Stop'
$destination = Join-Path $HOME '.game-eye/detector'
if (Test-Path -LiteralPath $destination) { throw 'Choose a fresh installation directory.' }
$model = Join-Path $destination 'owlvit'
New-Item -ItemType Directory -Path (Join-Path $model 'onnx') -Force | Out-Null
npm install --prefix "$destination" --ignore-scripts --no-fund --no-audit --save-exact @huggingface/transformers@3.8.1
if ($LASTEXITCODE) { throw 'Runtime installation failed.' }
$revision = 'b75f4e52949639c3bb0b96546ea4149482f6e7ef'
$files = Get-Content -LiteralPath './files.json' -Raw | ConvertFrom-Json -AsHashtable
foreach ($name in $files.Keys) {
  $path = Join-Path $model $name
  Invoke-WebRequest -Uri "https://huggingface.co/Xenova/owlvit-base-patch32/resolve/$revision/$name" -OutFile $path
  if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $files[$name][1]) {
    throw "Unexpected digest for $name"
  }
}
```

The adapter loads Google's [OWL-ViT base patch32](https://huggingface.co/google/owlvit-base-patch32) (Apache 2.0) from a [pinned ONNX conversion](https://huggingface.co/Xenova/owlvit-base-patch32/tree/b75f4e52949639c3bb0b96546ea4149482f6e7ef). [Transformers.js](https://huggingface.co/docs/transformers.js/custom_usage) runs the full-precision model locally. The plugin includes the [expected sizes and SHA-256 digests](files.json). It verifies these before opening a detector, disables remote model loading and skips disk caching.

## Use the detector

For recorded games, see the [sight guide](../README.md). For a custom adapter, import [index.mjs](index.mjs) and keep one detector open for the sequence.

```js
import { openDetector } from './index.mjs';

const detector = await openDetector({
  labels: ['cartoon character', 'diamond', 'spear'],
  threshold: 0.05
});
try {
  for (const png of screenshots) console.log(await detector.detect(png));
} finally {
  await detector.close();
}
```

- Supply 1–32 distinct names. Prefer short English noun phrases. The model has a 16-token input limit per phrase and can truncate longer prompts.
- The score threshold defaults to 0.08 and accepts 0.01–1. Lower it to review more candidates, including more false matches. Scores rank suggestions. They do not measure accuracy.
- Each result has `label`, `score`, center `x`, center `y`, width `w` and height `h` in screen pixels. Game Eye keeps at most 48 suggestions. If two bounds have intersection over union above 0.5, the stronger suggestion wins. Closely overlapping objects can be missed.
- `detectorAvailable()` checks local file presence and expected model file sizes. A full model open also checks the digests and initializes the native runtime. Keep this work outside the render loop.
