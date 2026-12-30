# game-eye: Claude looks at your game before it claims anything

A Claude Code plugin. Claude can't watch your screen, and guessing from screenshots goes wrong: what is in front,
what clips, what is hidden. game-eye shoots a grid of rays from the camera and tells Claude **in text** what each one
hits and how far away it is. Pictures come second, for questions about looks.

    probe:  one letter per object, a legend, and depth digits (0 near, 9 far)
    aim:    what is at this point of the screen: name, distance, point, normal
    scan:   named things nearest first, with size, and whether they are in view
    view, orbit, label, mask, xray:  real pictures, with name tags or a color per part

It works on three.js games, 2D canvas games, 3D models (`.glb .gltf .obj .fbx .stl .dae .usdz`) and images. Other
engines need a small adapter for rays; pictures, state, keys and clicks work without one.

## Needs
Claude Code, Node 22 or newer, and Chrome, Edge or Chromium. No npm packages. The model viewer and the demo load
three.js from unpkg unless you give a local copy (`--vendor <folder>`, with three's `build/` and `examples/jsm/`).

## Install
In Claude Code:

    /plugin install game-eye --marketplace jasonzeroone/claude-game-eye

or in a terminal:

    claude plugin marketplace add jasonzeroone/claude-game-eye
    claude plugin install game-eye@jasonzeroone

Then ask Claude something like "look at out/hero.glb from all sides and tell me what is wrong".

## Try it without installing
From inside this folder:

    node plugins/game-eye/skills/game-eye/templates/eye.mjs --serve plugins/game-eye examples/demo.html status scan "probe 48 18" view

The text is printed; the picture lands in a new folder under `.eye/`.

## What it runs, sends and writes
- **It runs code in the page it looks at** (`eval`, `watch`, clicks, keys), because that is how it asks a game for its
  state. **Use it on your own projects only**, never on somebody else's site.
- It starts your installed Chrome, Edge or Chromium without a window, with an empty temporary profile that it deletes
  afterwards. Your own tabs, cookies and sign-ins are not touched. It steers that browser through the browser's own
  debugging port on your computer. With `--port` it joins a browser you opened that way yourself, so there it does see
  what is open.
- `--serve` and `--model` start a small file server for that one run. It listens on 127.0.0.1 only and shares the
  folder you name, or the folder the model is in.
- **It sends nothing about you or your project anywhere.** No tracking, no account, no keys. The only download is
  three.js 0.187.0 from unpkg.com, for the model viewer and the demo; `--vendor` avoids that. The page you open may load things itself.
- Pictures and text logs go into a new folder under `.eye/` where you run it. They show your game and stay there.
- `model-report.mjs --deep` runs glTF-Transform if your project already has it. It installs nothing.

It is a tool for developing: keep `eye.js` out of the game you release.

## License
MIT, see `LICENSE`.
