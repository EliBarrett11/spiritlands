# Stage 11, Part 6: the interface (notes for the build log)

## What was built

One themed interface for the whole game, drawn in code (CSS, inline SVG and
canvas-made textures), so it needs no new art now and can take painted art
later.

- **Style** (`src/client/ui/theme.css`, `theme.ts`): carved dark wood frames
  with a bone inlay, a thin gold hairline and carved bone corner pieces;
  turquoise spirit light for anything live (mana, selection, hover glow);
  soft gold for costs, titles and the primary buttons. The wood grain, the
  fine grain and the corner pieces are generated in code at start-up (a
  seeded noise wood grain with knots, 512 x 256, and a speckle, 160 x 160)
  and handed to the CSS as variables.
- **Fonts** (served from `public/fonts/`, each with its licence file):
  - *Cinzel* (display: titles, panel headings, small caps labels), weights
    600/700/800, Latin subset. SIL Open Font License 1.1,
    `public/fonts/cinzel/OFL.txt`. Copyright 2020 The Cinzel Project Authors.
  - *Alegreya Sans* (text: numbers, buttons, tooltips), weights 400/500/700/800
    and 400 italic, Latin subset. SIL Open Font License 1.1,
    `public/fonts/alegreya-sans/OFL.txt`. Copyright 2013 The Alegreya Sans
    Project Authors.
  - Both came from the npm registry's `@fontsource/cinzel` and
    `@fontsource/alegreya-sans` packages (5.3.1); only the woff2 files and
    licences were copied in (about 190 KB in all), and nothing was added to
    package.json.
- **Icons** (`tools/spell-icons.mjs`, extended): the stage 9 tool now also
  draws 36 interface glyphs in the same hand (resources, tools, orders, menus;
  strokes on a 24-unit box) and writes them to `src/client/ui/glyphs.ts`,
  drawn as inline SVG in `currentColor` so they take the theme's colours and
  hover states. It writes a contact sheet to
  `docs/screenshots/stage-11/ui/glyphs.png`.
- **Layout** (`src/client/ui/layout.ts`): eight docks with fixed sizes in
  "base" pixels, scaled as one by `hudScale` = (screen / 1080p)^0.55, held so
  the base screen is at least 1640 x 760. That is 0.78 at 1280 x 720, 1 at
  1920 x 1080 and 1.17 at 2560 x 1440: text stays readable small and doesn't
  balloon big. `computeLayout` is pure, so the no-overlap rule is a unit test
  (`tests/client/uiLayout.test.ts`, seven screen sizes).
  - Top bar (top centre): Kin / housing, wood, Shieldbearers, the mana orb
    (liquid level with a moving wave, a breathing glow, faster when full,
    the income under the number), match time, speed (F) and pause (M).
  - Rival plaque (top right), debug fps chip (top left; click or F3 for the
    old debug readout, with camera shake and graphics buttons).
  - Alerts slide in under the top bar: ember red for attacks (with the red
    screen-edge flash), spirit turquoise for "... awakened".
  - Bottom left: the control group tabs over a panel with the Spiritcaller's
    card (portrait in a carved arch, health, Pray) and, beside it, the first
    of: the building panel (picture, health, training line, Send a Kin), the
    selection (a portrait tile per kind with its count, the Tab focus, and
    the orders Patrol Z, Stand S, Guard X, Attack A, Exit), or the village at
    a glance (Kin, at work, at home, buildings; Idle Kin, Warriors, Home).
  - Bottom centre, the command deck: the spell bar on a wide plank, the land
    tools under it. The building cards (picture, name, cost, key) open in
    their own dock above the deck.
  - Bottom right: the minimap in a round carved ring (bone inlay, gold studs,
    tick marks), with Home (H), Idle Kin (,) and Paths (L) on the ring.
- **Feel**: hover lift and turquoise edge glow, press sink, `on` states,
  0.12-0.3 s transitions, menus fade and pop in, alerts spring in. One
  tooltip for everything (`ui/kit.ts`: name, key, cost in gold, a meta line,
  the description, a warning line), live for numbers that change. Every
  button with a hotkey shows it as a bone keycap.
- **Sound hooks** (`src/client/ui/sfx.ts`): `sfx.play('ui.click')` and
  friends (hover, click, toggle, slider, open, close, denied, alert, awaken,
  start). Silent now; every button's hover and click is wired through one
  delegated listener, so the sound stage only fills in `play`.
- **Menus**: the title (crest, gold title, Play with Enter, the match
  options, Settings with O, the key list), pause (Resume M, Settings O,
  Restart R, Main menu Q), settings, and the end screen (Victory in gold or
  Defeat in ember, match time, the stats table with the winner starred, Play
  again Enter, Main menu Q). The title has a slow cinematic camera
  (`ui/titleCam.ts`): a 70 s swing in from the whole globe to a low pass and
  back, a wandering drift and a slow turn, with the planet framed to the
  right of the panel (a view offset). The title shows the planet without the
  fog of war.
- **Settings** (`src/client/settings.ts` and `ui/settingsPanel.ts`): a small
  store remembered in localStorage (`spiritlands.client`):
  `nightBrightness` 0..1 (default 0.5), `quality`, `cameraShake` and three
  volume placeholders, with `subscribe`/`onChange`. The panel has three tabs
  (Game, Sound, Controls; keys 1-3): quality High/Low, a Night brightness
  slider from "dark" (moon) to "bright" (sun) with a gold mark at the
  default, camera shake, the volume sliders (marked as placeholders), and
  every key. The night lighting reads `settings.nightBrightness`.
- **New key**: J prays (the Pray button had none). Everything else kept.

## Fixes found on the way

- **The spell icons were missing.** `npm run art` clears
  `public/assets/icons/`, and the stage 9b art run had deleted eight of the
  ten icons the spell bar loads (their files were gone from the repo since
  9b). The icon tool now writes them to `public/assets/ui/spells/`, which
  the art pipeline leaves alone.

## Files outside the HUD

- `src/client/game.ts`: a few marked one-line hooks: the settings store for
  graphics quality (read at start, written by G, the panel's choice applied),
  the title camera call instead of the old fixed spin, the planet unfogged
  behind the title, and J for Pray.
- `src/client/spriteDebug.ts`: the spell icons' new folder.

## What painted art would lift further

- A painted frame set (9-slice wood and bone borders, corner carvings, the
  top bar plank with carved ends) to replace the CSS bevels; the code takes
  them as background images with no layout change.
- A painted mana orb (glass, rim and liquid) and a painted minimap ring.
- Painted resource icons (Kin, wood, Shields, time) and order icons; the
  glyphs are clean but generic.
- Proper portraits for every unit (the selection uses the idle sprites,
  cropped) and building cards drawn as icons rather than the scaled
  building pictures.
- A painted title backdrop or logo lettering for "Spiritlands".

## Problems and limits

- The headless browser here renders in software (about 4 fps), so CSS
  animations were checked by stepping, and a High screenshot at 1920 x 1080
  takes about a minute.
- `:has()` picks which panel shows in the bottom-left context; browsers
  without it (Firefox before 121) would show the village summary under the
  selection.
- On the title screen the console warns once that a `THREE.Points` geometry
  (4096 points, about 60 positions NaN; the sculpt dust or the spell glow
  pool) has a NaN bounding sphere. Those files were not touched here, so it
  is left for whoever owns them.
- In the full `npm test` run on a heavily loaded machine, only the sim
  speed budget test (`combat.test.ts`, 150 Kin and 20 Spearbearers under
  6 ms a tick) failed; it passes when run again on a quieter machine, and
  the sim was not changed by this work.
