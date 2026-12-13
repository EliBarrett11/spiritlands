# Stage 13: online play in the client (the UI half)

Wires the relay (server/relay/) and the net core (src/net/: RelayConnection,
LockstepClient, ReportBuilder) into the game screen: Play online, the online
lobby, the networked match, spectators, drops, rejoins, desyncs. Nothing in
src/sim/, src/ai/ or server/relay/ changed.

## Files

| File | What |
|---|---|
| `src/client/lobby/onlineLobby.ts` | `OnlineLobby`: the lobby screen's intents → relay messages (`setSlot`, `kick`, `colour`, `ready`, `settings`, `chat`, `start`). Pure helpers: `inviteLink`, `joinCodeFrom`/`cleanCode`, `cleanChat`, `refusalText`, `offersWatch`, `rejoinChoice`, `backInLobby`. |
| `src/client/lobby/onlineSession.ts` | `OnlineSession`: one connection to a lobby (RelayConnection + OnlineLobby + the match's LockstepClient). Phases connecting → lobby → match → lobby (Back to lobby) → closed. Reconnects a dropped socket with the token (0.5, 1, 2, 4, 8, 8 s); keeps the same LockstepClient when the relay repeats `start` (`isSameMatch`). No DOM; timers injectable. |
| `src/client/netUi.ts` | DOM: `PlayOnlinePanel`, `PlayersPanel`, `NetBanner`, `RejoinOverlay`, `MatchChat`, `DesyncScreen`, and the pure words (`statusLabel`, `noteText`, `colourLabel`, `desyncText`, `clock`). |
| `src/client/localTribe.ts` | The local tribe for the HUD parts (spell bar, spell tool, Spiritcaller panel, build tool's door facing, unit effects). 0 offline. |
| `src/client/lobby/lobbyScreen.ts` | Online: the code in large letters, **Copy code**, **Copy invite link** (clipboard, with a select-and-copy fallback); Start counts the host as ready (`hostReady`), as the relay does. |
| `src/client/matchUi.ts` | Title: **Rejoin match (CODE)** (J). Pause menu online: no Restart, **Leave match** with a confirm. End screen: up to four columns with each player's name under the clan; a spectator's heading; labels **Back to lobby** / **Leave** online. |
| `src/client/game.ts` | The wiring (below). |
| `src/net/lockstep.ts` | Additive: `onBeforeStep` (snapshot for interpolation before each tick) and `alpha` (how far into the next tick the frame clock is). |
| `tests/client/online13.test.ts` | Intent → message mapping, invite links and codes, refusals, rejoin choice, local tribe, players-panel words, and an OnlineSession against a real RelayRoom over in-memory sockets (join, AIs and colours, chat, start, the clients' tribes, reconnect keeps the client, noLobby). |
| `scripts/online13.cjs` | The browser check and the online screenshots. |

## The flow

- **Title → Play online (P):** the panel asks for your name (remembered in the
  settings store), then **Create lobby** (`createLobby(relay)` then connect) or
  **Join** with a code (spaces, dashes and case forgiven; 5 characters of the
  code alphabet). No relay: "Online play isn't set up yet". On a debug page
  that writes into the match (`?debug=fx|anims|scale|perf3d|unitrelief|perfunits`,
  `?autoplay`): "Online play is off on debug pages".
- **Invite links** `?join=CODE`: a player who has typed a name before goes
  straight into the lobby; the first time, the panel opens with the code filled
  in and the name box focused. The link is built from `location.origin` +
  Vite's `BASE_URL`, so dev links point at localhost.
- **Refusals** show the relay's text on the panel (full, no lobby, outdated,
  serverOld, build, kicked, closed). **Running** adds **Watch the match**,
  which reconnects with `watch: true`.
- **The lobby** renders the relay's LobbyView; intents become messages; the
  relay un-readies everyone on a change. Pings per row, chat (last 50 lines),
  host controls, ready tick, Start (host). The 3-2-1 is the relay's `countdown`.
- **Start:** the session builds the LockstepClient (it builds the match);
  game.ts takes `lc.match` as the world (`newWorld(seed, false, lc.match)`),
  sets the local tribe to `lc.myTribe` (selection, brush, entity view, fog,
  HUD, the `localTribe()` readers; spectators look on as tribe 0 with the map
  revealed), and sends `loaded`.

## The networked match (game.ts)

- **Clock:** the sim steps only in `lc.frame(now)`; the offline accumulator,
  `INPUT_DELAY`, the CommandQueue, F (speed), F9 (reset), N (new world),
  `spirit.advance` and `?autoplay` are all off online. The game.ts rival AIs
  aren't made online: the LockstepClient runs every AI tribe.
- **Orders:** `issue()` sends through `lc.sendCommand` (it says why not when it
  can't: watching, paused, rejoining, AI has your tribe, defeated). The brush
  sends one command per tick while painting (every other tick at 2x, for the
  relay's rate). Click markers, barks, ghosts and sounds stay instant.
- **Per tick:** `onBeforeStep` snapshots positions; `onStep` turns the tick's
  events into effects and alerts (`afterTick`). In a rejoin's fast replay only
  the land is re-meshed (no effects for thousands of old ticks), and nothing
  is drawn: the **Rejoining… 64%** overlay shows instead. That is only for
  the first replay after a match (re)starts on this page; a later fast replay
  (a slow page more than 50 turns behind) keeps drawing the world under the
  **Catching up** banner, so a lagging player never sees "Rejoining".
- **Pause:** M (or the top bar's button) asks the relay to pause and opens the
  menu (the world goes on if you have no pauses left); closing it asks to
  resume. The banner says who paused, when it resumes by itself and your
  pauses left, with a **Resume** button.
- **Banner** (under the alerts): paused; **AI in control of your tribe** (your
  tribe is in the AI's hands until you catch up after a rejoin); **Catching
  up** (more than 2 s behind); watching; connection lost / reconnecting.
- **Players panel** (top right, foldable, in place of the rivals plaque
  online): colour, clan, player name (or Easy/Normal/Hard AI), you, host ★,
  ping, status (playing, lost connection, AI in control, AI, left, defeated).
- **Notes** in the chat feed over the minimap: "Red (Bison Clan) lost
  connection", "...: AI in control", "... is back", "... left the match", who
  paused and resumed.
- **Alerts name the attacker:** online there is no local AI to ask, so the
  client watches what it can see: an enemy tribe's army (3+ warriors in sight)
  within 40 cells of home raises "The Owl Clan is coming" (again for that tribe
  once its army has been gone 60 s). "Your village is under attack" names the
  tribe when there are several enemies (offline too). RivalAI's `targetTribe`
  isn't used (it reflects the host's AI only, and a human attacker has none).
- **Chat:** Enter opens a line (after a patrol being picked), Enter sends;
  lines show over the minimap for 8 s (all of them while the line is open).
  Online, Enter no longer keeps the Tab-highlighted kind (click it instead).
- **Menu → Leave match:** confirm, then `conn.leave(true)` and the title.
- **Defeated:** the map is revealed and the banner says you are watching;
  orders go nowhere (the LockstepClient sends `defeated`).
- **End:** the end screen with every tribe's stats; **Back to lobby** sends
  `backToLobby`; when the relay's `lobby` (phase lobby) comes, everyone's
  match screens close and the same lobby shows, settings kept.
- **Desync:** "The worlds drifted apart at 12:34 (tick 7406, in: entities)",
  **Save report** (ReportBuilder, 150 ticks a frame with progress, then a JSON
  download `spiritlands-desync-CODE-TICK-tTRIBE.json`), **Back to lobby**, Leave.
- **Spectators** (Watch, or `joinLobby(code, name, true)`): the match from the
  log (fast replay), map revealed, no commands, the deck and tool bar hidden,
  the players panel shown.

## Rejoining after a refresh (decision)

RelayConnection keeps `{code, slot, token}` in localStorage. The tab also marks
the code it is in (sessionStorage `spiritlands.onlineTab`; cleared when you
leave). On a page load:

- the tab mark or the invite link names the stored code → **rejoin at once**
  (a refresh in the lobby or mid-match puts you straight back);
- a token from another visit → the title offers **Rejoin match (CODE)** (J);
- an invite link to another lobby → join that one.

The relay answers with the start message and the turn log; a new
LockstepClient replays it (the overlay), sends `caughtUp`, and the relay hands
the tribe back.

## Dev hooks

- `?debug=desync[&desyncAt=N]` (dev builds only, `import.meta.env.DEV`): this
  client knocks 7 hp off one of its Kin at tick N (default 300), outside the
  turns, so the next checksum disagrees. The title still shows.
- `window.spirit.net`: `session`, `lc`, `joinLobby(code, name, watch)`,
  `openOnline()`, `drop(stay)` (close the socket without a word; `stay` keeps it
  closed), `latency()`, `order('move' | 'build')` (a real order through
  `issue()`, for the browser check).

## Measurements

**Click → applied latency** (`lc.latency()`: from `sendCommand` to the turn
that carries the command arriving, and to the tick that applies it):

| Where | arrived | applied |
|---|---|---|
| Two Node clients on the dev relay over real WebSockets, no drawing (20 orders each, 10 ticks/s) | 54 ms | 105–119 ms |
| Browser check, page A (High, 2560x1600 SwiftShader, ~4 fps) | 1.8 s | 3.3 s |
| Browser check, page B (Low, ~4 fps) | 1.2 s | 1.2 s |

The protocol's own cost is one relay tick (50 ms) to the turn plus up to one
match tick (100 ms) to apply it: about 0.1 s. The browser figures are this
machine's: four software-rendered pages share 4 CPU cores, each draws at ~4
fps and keeps falling 20 to 50 turns behind ("Catching up"), and a turn only
counts as arrived when the page gets to it. On a real GPU the pages run at
frame rate and the Node figure is the one players feel.

**Checksums:** the browser check compares every 10-tick checksum both pages
computed: 169 compared (ticks 10 to 1,690), 169 the same, 0 different; 22 orders from the two pages (moves and lodges) applied on both. After B's rejoin: 592 compared, 0 different.

**Rejoin:** B reloaded at tick 3,880; the replay ran 5,764 ticks in
6.5 s of CPU (about 1.1 ms a tick with four tribes and their AIs) and
B was back in control 170 s after the reload (page load, replay, then
catching up with the live match on a ~4 fps page).

**Desync (dev hook):** `?debug=desync&desyncAt=200` on the host: the relay
reports tick 200, section `entities`; Save report downloads
`spiritlands-desync-CODE-200-t0.json` (164 KB, ReportBuilder format,
first mismatch at tick 200); Back to lobby on either page brings both back to
the lobby.

## Browser check

`node scripts/online13.cjs [outDir]` starts the dev relay (8787) and Vite
(5280), and drives headless SwiftShader pages (1280x800 at DSF 2, JPEG q90),
**each page in its own browser** (pages in one browser share one SwiftShader
GPU process, which then runs flat out on one core and starves them all).
Pages that only need to keep up are shrunk to 480x300 and restored for their
shots. A creates the lobby; B opens the invite link; A adds a Normal and a
Hard AI (four colours); chat; B ready; Start; about two minutes of game time
with build and move orders from both pages; checksums compared; B drops
(lost connection, then AI in control), reloads and rejoins; a watcher C joins
with Watch (map revealed) and looks at Yellow and Green; a second lobby D/E
with `?debug=desync&desyncAt=200` shows the desync screen, saves the report
and goes back to the lobby. Results: `online13-results.json` next to the
screenshots.

The countdown shot is staged: the relay's countdown lasts 3 s and a full-page
SwiftShader shot takes longer, so the script shows the lobby screen's own
countdown (`lobbyScreen.countdown(3)`) on lobby D just before its real Start
(the real 3-2-1 is checked on B: `.lb-count` seen).

Screenshots (docs/screenshots/stage-13/after/): `online-title` (Single
player / Play online), `online-lobby` (2 humans + 2 AIs, host),
`online-lobby-friend` (B's view), `online-invite-code`, `online-countdown`,
`online-match-a`, `online-match-b`, `online-4tribe-players` (players panel,
chat over the minimap), `online-dropped` (lost connection), `online-ai-in-control`,
`online-rejoin` (Rejoining… with the world not drawn), `online-rejoined`,
`online-watching` (spectator, map revealed), `online-yellow-close`,
`online-green-close`, `online-desync`, `online-desync-saved`.

## Left / known

- The committed shots come from one full run, except the countdown and the
  desync pair, which come from `node scripts/online13.cjs <outDir> desync`. In
  the full run the desync pages lost the relay before Back to lobby: the
  first match's pages were still running, and on this machine a page starved
  of CPU for 10 s is dropped as silent (`SILENT_DROP_MS`), and the 6
  reconnect tries ran out. The script now closes those pages first, and the
  desync-only run went through (report saved, both back in the lobby). An
  in-memory test covers desync → Back to lobby.

- On this machine every page lags (software rendering), so the shots show
  "Catching up" banners and pings of 0.5–2 s; that is the machine, not the
  protocol (see the Node latency figures).
- A spectator looks on as tribe 0 for the top bar's numbers (the Spiritcaller
  panel is hidden while watching).
- RivalAI's `targetTribe` is used offline only (the "is coming" alert shows
  only for a wave aimed at you); online the alert comes from what you can see.
