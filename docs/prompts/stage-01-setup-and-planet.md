# Spiritlands: Prompt 1, setup and planet

You are building **Spiritlands**, an original multiplayer god game for the browser. Two to four tribes share a small 3D planet. Each player guides a masked Spiritcaller whose followers (Kin) build, breed and fight. The game uses modern pixel art sprites standing on a smooth, lit 3D planet. This is prompt 1 of a staged build. Every stage must end with something playable on GitHub Pages.

The repository is `EliBarrett11/spiritlands`. It is empty apart from the images in `art/raw/`.

## Goal of this prompt

When you finish, opening the GitHub Pages link shows a textured 3D planet with oceans, a glowing atmosphere and a slowly moving sun. The player can spin it by dragging and zoom with the scroll wheel. Under the hood, the deterministic simulation core is in place and tested, and the art pipeline turns the raw images into game-ready assets.

## Part 1: Project setup

- Use Vite, TypeScript (strict mode), Three.js and Vitest. Use npm.
- Use this folder layout:
  - `src/sim/` holds the game rules. It must never import Three.js, the DOM, `Math.random`, `Date` or `performance`. Add a Vitest test that scans `src/sim/` and fails if any of these appear.
  - `src/client/` holds rendering, input and UI.
  - `tools/` holds Node scripts, such as the art pipeline.
  - `art/raw/` holds the original images (already there). `public/assets/` holds the processed output.
  - `docs/` holds `DESIGN.md`, `BUILD_LOG.md` and `prompts/`.
- Deploy to GitHub Pages with a GitHub Actions workflow on every push to `main` (build, then `actions/deploy-pages`). Set Vite's `base` to `/spiritlands/`.
- Add npm scripts: `dev`, `build`, `test`, `art`.
- Save this prompt as `docs/prompts/stage-01-setup-and-planet.md`.

## Part 2: Deterministic simulation core (`src/sim/`)

Multiplayer will be lockstep: every client runs the same simulation from the same commands. That only works if the simulation is perfectly deterministic, so these rules apply from now on.

- **Fixed tick:** the simulation advances at 10 ticks per second. The renderer runs at display rate and interpolates between ticks.
- **No floating point in sim state.** Write a small fixed-point maths module (16.16 in 32-bit integers is fine) with add, multiply, divide, square root and a lookup-table sine and cosine. Test it.
- **Seeded random:** one random number generator (for example mulberry32 or xorshift32) owned by the match state, created from the match seed. Nothing else in the sim makes random numbers.
- **Commands:** player input becomes command objects stamped with the tick they apply on. The sim exposes `step(state, commandsForThisTick)`. There are no commands to handle yet, but the queue and plumbing exist.
- **Checksum:** after each tick, compute a 32-bit checksum (FNV-1a is fine) over all sim state.
- **Determinism test:** run 1,000 ticks twice from the same seed and compare every tick's checksum; they must match. Run again with a different seed; the checksums must differ.

## Part 3: The planet

**Planet data (in the sim, integers only).** Use a cube-sphere: 6 square faces of N by N height points, projected onto a sphere. Start with N = 64 per face and make it a single constant. Heights are integers, and sea level is 0. Generate the terrain from the match seed with integer value noise or fractal noise implemented inside the sim, so every client produces the same world. Aim for about 40% land: a few continents and islands, some hills, and a few mountain peaks. Add a test that the same seed produces the same heights.

**Planet rendering (in the client).**

- Build the mesh from the height data: each point's direction on the sphere times (radius + height × scale). Generate normals. Structure the mesh in patches (one per face, or smaller tiles) so a later prompt can rebuild only the patch that changed.
- Shade with a custom shader that blends 5 textures by height and slope: sand near the water, grass on lowland, bare earth on mid slopes, rock on steep slopes and snow on peaks. Use triplanar mapping, because the planet is round. Use nearest-neighbour filtering with mipmaps so the pixel art stays crisp up close.
- Water is a second sphere at sea level, with a gently animated shader: a colour shift with depth, moving ripples, and a light foam band where it meets the shore.
- Add an atmosphere: a soft glow around the planet's edge (a back-faced, slightly larger sphere with a fresnel shader).
- Add a directional sun that slowly orbits the planet (a full day takes about 4 minutes), with ambient light, so night is dark but still readable.
- Use a simple starfield background.

**Camera and controls.**

- Drag with the left mouse button to rotate the planet. It should feel like spinning a globe, with a little inertia.
- Scroll to zoom from a close view over the land to a whole-globe view. The camera tilts toward the horizon as it zooms in, so close views look across the land rather than straight down.
- The camera must never go inside the terrain.

**Debug HUD.** Show a small corner overlay with frames per second, the current tick, the checksum and the seed. Read the seed from `?seed=123` in the URL; default to a random seed only on the client side and show it. Press `N` to load a new random seed.

## Part 4: Art pipeline (`tools/process-art.mjs`, run with `npm run art`)

The raw images in `art/raw/` are large AI-generated pixel art on a magenta background. Write a Node script using `sharp` that reads `art/manifest.json` and writes processed files to `public/assets/`, plus `public/assets/atlas.json` describing every sprite and frame. Commit the processed output so the deployed site doesn't need to run the script.

Create `art/manifest.json` from the table below. Match file names loosely: ignore case, spaces, underscores, dashes, apostrophes and a leading id prefix, because the names may have changed slightly on upload. If a listed file is missing, print a clear warning and carry on.

**Processing rules**

- **Background:** the magenta isn't exact. It ranges from about (244, 22, 249) to (255, 0, 255) and can fade across an image. Key out anything close to magenta with a tolerance, then remove the pink fringe on edge pixels (desaturate or pull partly magenta edge pixels toward their neighbours).
- **Single sprites:** trim to content, then scale down so units are 96 pixels tall and buildings and trees are 200 pixels wide (keep these as constants). Record an anchor at the bottom centre (the feet or base).
- **Sheets, mode `gaps`:** frames are separated by fully empty columns. Find them automatically.
- **Sheets, mode `grid`:** frames can touch, so cut the image into equal cells (8 in a row, or 2 by 2 where stated). Inside each cell, trim to content.
- **All frames of one animation:** scale them by the same factor and align them on a shared bottom-centre anchor so the character doesn't jitter.
- **Textures:** don't key out magenta. Make them seamless by blending the edges (for example, offset by half and cross-fade the seams, or mirror-blend), then scale down to 256 by 256.
- **Icons:** key out magenta and scale to 128 by 128.

**Manifest**

| Id | File in `art/raw/` | Kind |
| --- | --- | --- |
| tex_grass | Seamless Pixel Art Meadow Tile.png | texture |
| tex_sand | Seamless Pixel Art Sandy Beach Texture.png | texture |
| tex_earth | Seamless Cracked Earth Pixel Texture.png | texture |
| tex_rock | Cracked Mossy Stone Tile Texture.png | texture |
| tex_snow | Pixel Art Snowdrift Texture.png | texture |
| tree_orange | Bushy Orange Tree with Charms.png | sprite (tree) |
| tree_spirit | Mystic Beaded Spirit Tree.png | sprite (tree) |
| tree_pine | Ornamented Twisted Evergreen Tree.png | sprite (tree) |
| stump | Ornate Mossy Stump and Stacked Logs.png | sprite (tree) |
| woodpile | Braided Turquoise-Adorned Log Bundle.png | sprite (building) |
| lodge | Pixel Art Tribal Lodge on Magenta.png | sprite (building) |
| lodge_half | Half-Built Tribal Lodge Frame.png | sprite (building) |
| lodge_foundation | Roped Stone Ring Foundation.png | sprite (building) |
| lodge_burning | Burning Tribal Lodge in Flames.png | sprite (building) |
| spear_lodge | Pixel Art Tribal Longhouse with Skull Ridge.png | sprite (building) |
| spirit_circle | Totem Shrine with Turquoise Spirit Flames.png | sprite (building) |
| kin_idle | Tribal Warrior in Ceremonial Attire.png | sprite (unit) |
| kin_walk | Eight-Frame Tribal Villager Walk Cycle.png | sheet, 8, gaps |
| kin_carry | Pixel Woodsman Walking with Logs.png | sheet, 8, gaps |
| kin_chop | Tribal Warrior Axe Swing Sprite Sheet.png | sheet, 8, grid |
| kin_pray | Pixel Art Ritual Prayer Animation Sheet.png | sheet, 8, grid |
| wanderer_walk_back | Tribal Wanderer Walking Cycle Sprite Sheet.png | sheet, 8, gaps |
| spiritcaller_idle | Masked Shaman Elder with Turquoise Staff.png | sprite (unit) |
| spiritcaller_walk | Pixel-Art Shaman Walking Cycle.png | sheet, 8, gaps |
| spiritcaller_cast | Pixel Shaman Staff-Casting Animation.png | sheet, 8, grid |
| spiritcaller_death | Pixel-Art Shaman's Final Collapse.png | sheet, 8, grid |
| spearbearer_idle | Tribal Warrior with Spear and Shield.png | sprite (unit) |
| spearbearer_walk | Tribal Warrior Walking Cycle Sprite Sheet.png | sheet, 8, gaps |
| spearbearer_attack | Tribal Warrior Spear Thrust Sprite Sheet (1).png | sheet, 4, grid 2 by 2 |
| spearbearer_death | Tribal Warrior Falling Sprite Sheet.png | sheet, 8, grid |
| icon_spirit_bolt | Turquoise Spirit Orb in Aztec Frame.png | icon |
| icon_land_bridge | Winding Land Bridge Spell.png | icon |
| icon_wood | Enchanted Log Pile Icon.png | icon |

The 5 textures are used on the planet in this prompt. Use placeholders if a texture is missing. The sprites are not placed in the world yet.

**Sprite check page.** Add a debug view at `?debug=sprites` that shows every processed sprite and plays every animation at 8 frames per second, each on a checkerboard background with its id and anchor point marked. Elliott will use it to check the art.

## Part 5: Docs

- Create `docs/DESIGN.md` with a short summary: the pitch above, the pillars (the land is the weapon, the Spiritcaller is your avatar, population is power, short readable matches, spectacle), the determinism rules from Part 2, and the folder layout.
- Create `docs/BUILD_LOG.md` and add an entry for this prompt: what was built, the decisions made, any problems, and anything to follow up.

## Done when

- `npm test` passes, including the determinism test, the planet seed test and the "no forbidden APIs in sim" test.
- `npm run build` succeeds, and the GitHub Actions workflow deploys the site.
- The deployed page shows the planet with 5 blended textures, water, atmosphere and a moving sun. Dragging and zooming feel smooth.
- Frame rate stays at 60 frames per second on a mid-range laptop at all zoom levels.
- `?debug=sprites` shows every sprite and animation, clean of magenta, with no jitter.
- Finish with a short summary for Elliott: the live link, what to try, and anything that needs Elliott's attention.
