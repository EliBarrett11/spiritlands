# Stage 13, client part: colours, names, the lobby (offline)

Built alongside the sim's four-tribe work (contract: stage-13-contract.md). Nothing
here edits src/sim/ or src/ai/; the client runs on today's sim (one or two tribes)
and switches to `MatchOptions.tribes` at the marked spots.

## Colours and names

- `src/client/names.ts`: `TRIBE_COLOURS`, indexed by colour (COLOUR_* in
  src/net/protocol.ts): Blue (Heron Clan), Red (Bison Clan), Yellow (Owl Clan),
  Green (Serpent Clan), each with `rgb` and `css`. `tribeColourIndex(m, id)` is the
  one place a tribe's colour is read; `tribeColour`, `clanName(m, id)`,
  `colourAndClan(c)` build on it.
- **Green** is `rgb(20, 192, 112)`, an emerald at hue about 152°. The grass texture's
  hues run 73° to 92° (dry grass 41° to 54°), so green sits 60° or more away from
  the grass, and it is darker-on-saturated rather than the grass's dull olive; it
  stays 22° short of the spirit cyan (174°) so it is not mistaken for magic or
  shallow water. The old violet is gone. See the green-*.jpg screenshots at three
  zooms.
- `src/client/tribePalette.ts`: the palette by tribe id. `TRIBE_UNIFORMS`
  (uTribe0..uTribe3, still by tribe id) are shared uniform objects spread into
  every material that tints by tribe (sprites, decals/markers, relief buildings,
  relief units), like `lighting`; `setTribePalette(colours)` rewrites them, the
  model buildings' linear tints (`TRIBE_LINEAR` is the palette's own colours) and
  the cached minimap CSS, so one call updates every material. Every tribe id keeps
  a distinct colour (missing ids get the first unused). `setTribePaletteFrom(match)`
  runs in game.ts each time a world is built.
- Replaced per-id `TRIBE_RGB`/`TRIBE_CSS` everywhere: spriteBatch, reliefBatch,
  unitBatch, model/light (+ lodgeView, pixelLook through TRIBE_LINEAR), minimap,
  spiritHud (health bars), unitFx (chant conversion sparks), texturesDebug,
  spriteDebug. End screen headers, the village summary's clan name, the rival HUD
  and the wave alerts ("The Owl Clan is coming") use `clanName` and the palette.
- Rival HUD (top right): one row per other tribe, up to three, compact
  (dot, clan name, Kin, Shieldbearers, lodges); a single rival keeps the old look.
  Dock grew to 236 x 104.
- `?debug=anims`: three more columns, each unit's idle in tribe ids 1 to 3 (blue,
  yellow, green with the default palette), markers too. `?debug=sprites`: a
  "Tribe colours" section (every unit still in the four colours) and
  `colour=blue|red|yellow|green` links; `tribe=` still works (0 red, 1 blue,
  2 yellow, 3 green).

## The lobby (src/client/lobby/)

- `lobbyRules.ts`: pure rules on a `LobbyView` (protocol.ts): first free colour
  (Blue, Red, Yellow, Green), colour taken, `startCheck` (a tribe filled, every
  human ready, distinct colours, phase lobby), `isSandbox`, `startTribes` (filled
  slots in slot order), seed cleaning, and the `LobbyIntents` interface
  `{setSlot, kick, colour, ready, settings, chat, start, leave, name}` (names as
  the ClientMessage types).
- `lobbyScreen.ts`: renders a LobbyView seen from `mySlot` and only emits intents.
  Four rows (swatch with a colour picker, taken colours greyed with who has them;
  name; type select You / Open (online only) / Closed / AI Easy/Normal/Hard; ready
  tick; ping column online only), the settings (seed, Reveal the map, Game speed
  1x/2x; host only), the world preview, Back, Start (tooltip says why not), the
  3-2-1 countdown, chat (online only). `render(view, mySlot, blocked?)`,
  `countdown(n)`, `addChat(...)`, `setMode(online)`.
- `offlineLobby.ts`: the single-player controller. You are slot 0, host, always
  ready; Open becomes Closed; colours unique; your name and colour go to the
  settings store; Start runs the countdown (injectable timers) and hands a
  `StartInfo` to the game.
- `worldPreview.ts`: a 2D-canvas turning globe (no second WebGL context). The
  planet is generated exactly as createMatch does (`generatePlanet` of the RNG's
  first draw), debounced 350 ms and in an idle callback. Measured in vitest on the
  dev box: generatePlanet 120 to 145 ms, a whole createMatch 190 to 270 ms, so the
  preview uses generatePlanet only.
- `matchOptions.ts`: `startInfoFrom(view, seed)`, `matchOptionsFrom(start, mySlot)`
  (the one place sim options are built: lobby Start, Play again, the URL options),
  `urlLobby(search, difficulty)` (?ais=N, ?rival=off), `previewHomes` (stub).
- `relay.ts`: `?relay=` > `VITE_RELAY_URL` (.env.production, committed, empty) >
  `ws://localhost:8787` in dev > none ("Online play isn't set up yet").
- Title: **Single player** (Enter) and **Play online** (P); the match options
  moved into the lobby; the lobby shows in the title's overlay over the turning
  planet. Play online with a relay shows the lobby in online mode as a preview
  (you plus three Open slots, Start held off with a note): the create/join wiring
  is the next step. The single-player lobby remembers its AI slots, seed, reveal
  and speed (old `spiritlands.settings` key, which now has `ais` and `speed`).
- game.ts: `rivalAIs[]`, one RivalAI per AI tribe from the plan, each with its own
  wave phase and alert. `LOCAL_PLAYER` stays 0 (offline you are always slot 0 and,
  until the merge, tribe 0).

## TODO(stage13-merge) spots

1. `src/client/lobby/matchOptions.ts` `SIM_HAS_TRIBES = false`: set to true. The
   true path (already written and tested) passes
   `tribes: [{ colour, ai }]` in slot order, `local` = index of my slot, and an AI
   for every AI tribe. Then remove the `as MatchOptions` cast there.
2. `src/client/lobby/matchOptions.ts` `previewHomes(seed, n)`: return the homes
   from the sim's `findHomes(graph, heights, n)` (with the match RNG's deal), as
   `{ face, i, j }` per slot; the preview already draws them in each slot's colour.
3. `src/client/names.ts` `tribeColourIndex`: once `Tribe.colour` exists the
   fallback (tribe 0 red, others blue) can go.
4. Online: `LOCAL_PLAYER` in game.ts must become the plan's `local` when you are
   not slot 0 (only possible online).

## Tests

tests/client/stage13client.test.ts: the colour table (4 distinct, green away from
the grass hues and the spirit cyan), the palette filling the shared uniforms, the
fallback names on today's sim, lobby rules (first free colour, unique colours,
Start rules, sandbox), the offline controller (no Open, always ready, countdown
3-2-1, random seed for blank, Back cancels), relay URL choice, matchOptionsFrom on
both paths and the old URLs, the remembered name and colour.
