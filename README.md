# Game Eye

**Lets Claude see your game, 3D model or image, so it checks instead of guessing.**

Claude can't watch your screen, and from a screenshot it often gets wrong what is in front, what is hidden and what
clips through what. Game Eye shoots a grid of rays from the camera and tells Claude in text what each one hits and how
far away it is. When looks matter, it takes real pictures too.

![A test scene with every object named by Game Eye](plugins/game-eye/images/what_claude_sees.png)

The same scene as Claude reads it. Left: one letter per object. Right: distance, 0 is near and 9 is far.

    ................................................   
    .....................AAAA.......................                        6666
    .................BBBBACCCC......D...............                    999965555      4
    ..........BBBBBBBBBBBCCCCCCBBBBDDBBBBBBBBB......             88877777777444444777744778888888
    ...BBBBBBBBBBBBBBBBBBCCCCCCBBBDDDDBBBBBBBBBBBBBB      777776666666666666444444666444466666677777777
    BBBBBBBBBBBBBBBBBBBBBCCCCCBBBDDDDDBBBBBBBBBBBBBB   666666655555555555555444445555444455555556666666
    BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB   555555555544444444444444444444444444445555555555
    BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB   554444444444444444444444444444444444444444444455
    BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB   444444444433333333333333333333333333334444444444

    A = blue_ball   B = floor   C = red_box   D = gold_cone

And one exact point, the middle of the screen: `red_box`, 7.655 units away.

## What you need
- [Claude Code](https://code.claude.com/docs)
- Node.js 22 or newer
- Chrome, Edge or Chromium
- Internet for 3D models and the demo, which load three.js (or your own copy of it, with `--vendor <folder>`)

No account, no key, nothing to pay, no npm packages.

## Install
In Claude Code, type:

    /plugin install game-eye --marketplace jasonzeroone/claude-game-eye

Or in a terminal:

    claude plugin marketplace add jasonzeroone/claude-game-eye
    claude plugin install game-eye@jasonzeroone

Then start a new Claude Code session in your project.

## Use it
Just ask. Claude picks the right tool by itself:

- "Look at `models/hero.glb` from all sides and tell me what is wrong with it."
- "Why is this model so heavy?"
- "Is the sword going through the hand?"
- "Open my game and check that the door is where it should be."
- "Compare my model with this picture."

**A 3D model or an image** works right away, nothing to set up.

**A running game** needs one small step, and Claude does it for you if you say *"set up Game Eye in my game"*: it copies
`eye.js` and its `adapters` folder into your project and adds a few lines that connect it to your scene. Only for
developing: leave them out of the version you release.

## What it gives Claude
| Claude can ask | It gets |
|---|---|
| What is in view? | A text picture of the scene, with distances |
| What is at this point? | Name, distance, exact position |
| What is around here? | A list of named things, nearest first, with their sizes |
| How does it look? | Pictures from any side, with name tags, one color per part, or see-through |
| Why is this model heavy? | Triangles, draw calls and textures of a `.glb` or `.gltf`, and what stands out |
| Does it match my drawing? | Your picture beside the model, with the parts that are too wide or too narrow |
| Does the game run right? | Errors, frame times, and pressing keys or clicking to try things |

## What it works with
| | |
|---|---|
| three.js games | Everything |
| 2D canvas games | Text view (what is where, no depth), pictures, keys and clicks |
| Other browser games (Babylon, PlayCanvas, Phaser and so on) | Pictures, errors, keys and clicks. The ray view needs a small adapter, which Claude can write |
| 3D models | `.glb` `.gltf` `.obj` `.fbx` `.stl` `.dae` `.usdz` |
| Images | `.png` `.jpg` `.webp` `.gif` |

It does not see games outside the browser (Unity, Unreal, Godot programs), and it sees moments, not live video.

## Try the demo without installing
Download this repository and run this in its folder:

    node plugins/game-eye/skills/game-eye/templates/eye.mjs --serve plugins/game-eye examples/demo.html status scan "probe 48 16" view

The text appears in the terminal, the picture in a new folder under `.eye/`.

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
