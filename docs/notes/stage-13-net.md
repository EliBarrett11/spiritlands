# Stage 13: the client's networking core (src/net/)

The DOM-free half of online play (prompt Parts 6 to 8): the WebSocket to the
relay, the lockstep match on one client, desync reports and the replay tool.
The game screen (src/client/) wires them in; nothing here touches the DOM,
owns a timer, or changes the sim.

| File | What |
|---|---|
| `src/net/build.ts` | `BUILD_ID`: `import.meta.env.VITE_BUILD_ID`, else `'dev'` (tsx tools). |
| `src/net/connection.ts` | `RelayConnection` (socket, hello, pong, rejoin token, send pacing), `createLobby`, URL helpers, `KeyValueStore`/`MemoryStore`. |
| `src/net/lockstep.ts` | `LockstepClient`: the networked match (turn buffer, pacing, catch-up, fast replay, checksums, AIs, host handover, latency, pause, defeat, end, desync). |
| `src/net/report.ts` | Desync reports: `saveReport`, `ReportBuilder` (in slices), `replayReport`, `compareReports`, `liveDiff`, `diffDumps`. |
| `tools/replay.ts` | `npm run replay -- report.json [other.json]`. |
| `vite.config.ts` | `define: { 'import.meta.env.VITE_BUILD_ID': <VITE_BUILD_ID env, else git short sha, else 'dev'> }`. |
| `tests/net/` | harness (fake network + RelayRoom), connection, client, lockstep end to end, desync. |
| `tests/full/net-rejoin.test.ts`, `tests/full/rejoin-time.test.ts` | the whole match with a drop and rejoin; the 30-minute rejoin timing. |

## What the game screen calls

```ts
// lobby (the client agent picks the relay URL)
const code = await createLobby(relayUrl);                  // POST {http(s)}/lobby
const conn = new RelayConnection({ url: relayUrl, code, name, colour?, watch? });
conn.onMessage = (msg) => { ... };                         // every RelayMessage (after its own ping/welcome handling)
conn.onClose = (code, reason) => { ... };                  // conn.refused / conn.closedMessage say why
conn.connect();                                            // hello carries the stored token for this code: a refresh rejoins
conn.send(msg);                                            // any ClientMessage (paced; false if not open)
conn.reconnect();                                          // after a drop, same token
conn.leave(inMatch);                                       // 'leave' / 'leaveMatch', forgets the token
conn.slot, conn.token, conn.state                          // after welcome

// on { t: 'start' } (keep an existing client if lc.isSameMatch(msg.start): a reconnect repeats start and the log)
const lc = new LockstepClient({
  start: msg.start, slot: conn.slot,
  send: (m, bulk) => conn.send(m, bulk),
  onStep: (match) => { /* take match.events for this tick: fx, sounds, alerts */ },
});
lc.markLoaded();                                           // once the match screen is built
// every relay message after it: lc.receive(msg)

// every animation frame
conn.pump();                                               // lets queued messages out
const ran = lc.frame(performance.now());                   // ticks run (0..8, or a replay slice)
if (lc.replaying) showRejoining(lc.progress);              // "Rejoining… 64%", render nothing
else render(lc.match);                                     // interpolate with your own tick clock as offline
if (lc.catchingUp) showNote('Catching up');                // > 2 s behind
if (lc.paused) showPause(lc.paused.by, lc.pauseMsLeft(), lc.paused.left);
if (lc.desync) showDesync(lc.desync.tick, lc.desyncSections());  // "Save report": saveReport(lc) → JSON text
if (lc.ended) showEndScreen(lc.match.result);

// input
lc.sendCommand(payload);                                   // false when it can't (spectator, defeated, paused, replaying, desync)
lc.canCommand                                              // grey the order UI when false
lc.requestPause(); lc.requestResume();
// players panel: lc.status[tribe], lc.hostTribe, lc.isHost, lc.myTribe (-1 spectator), lc.myStatus
// debug HUD: lc.behindTicks, lc.buffer, lc.latency() {arrivedMs, appliedMs, samples}, lc.hitches, lc.unevenMs(), conn.queued
```

`LockstepOptions`: `start`, `slot`, `send`, `now?` (default `performance.now`,
used for pacing and the latency figures only), `makeAI?` (default
`new RivalAI(tribe, { difficulty })`), `replayThink?` (`'all'` default,
`'tail'`, `'none'`), `onStep?`, `minBuffer?`/`maxBuffer?` (default 0 and 2),
`matchOptions?` (tests only, e.g. `planetN`: every client must use the same).

What the client sends by itself: `sum` every 10 ticks, `cmd` with `as` for the
AI tribes when it is the host, `defeated` (its own tribe; as host, `as` an
AI tribe) when the sim says so, `ended {tick, winner}` once when the sim ends
the match (winner -1 for a draw), `caughtUp` when its tribe is in the AI's
hands and it has caught up. The UI sends `loaded` (markLoaded), the pause
requests, chat, `backToLobby` and `leaveMatch` (through the connection).

## The match on one client

- **Building it:** `createMatch(start.seed, { tribes: start.tribes.map(t => ({ colour, ai })), fog: !start.reveal })`
  (`matchFromStart` / `matchOptionsFor`, also used by the replay tool).
  My tribe = the index of the start tribe with my slot.
- **Turns:** `turn` and `turns` are stored by tick (a repeated log after a
  reconnect is ignored where it overlaps); `received` = how many from 0 are
  all here. Tick T runs only once turn T is here, with exactly its commands;
  `step()` orders them (`orderCommands`).
- **Pacing (frame):** a jitter buffer. After running dry (and at the start)
  it waits until more than `buffer` turns are here, then runs ticks on the
  frame clock at the match rate, eating into them, until it runs dry again.
  More than `buffer + 2` waiting: it catches up, up to 8 ticks a frame
  (render only the last). More than 50 behind (a rejoin, a late spectator, a
  tab that slept): fast replay, 30 ms of ticks a frame without rendering,
  `progress` 0..1, until at most `buffer + 1` are left.
- **The buffer adapts:** it starts at 0 (a tick runs as soon as its turn is
  here: the least delay), grows a turn after each hitch (a tick more than 1.5
  periods after the one before) up to 2, and shrinks a turn after 20 s
  without one. Measured on the fake network (one-way delay base + uniform
  jitter, 1,500 ticks, click to applied, two players):

  | buffer | 25+0..40 ms / 60+0..80 ms | same + 1 % spikes of 200 to 400 ms | 25+0..160 / 60+0..250 ms |
  |---|---|---|---|
  | fixed 0 | 200 / 300 ms, 0 / 0 hitches | 200 / 321 ms, 9 / 7 hitches | 352 / 518 ms, 0 / 103 hitches |
  | adaptive 0..2 (default) | 200 / 300 ms, 0 / 0 | 366 / 490 ms, 8 / 13 | 351 / 577 ms, 0 / 8 |
  | fixed 1 | 263 / 383 ms, 0 / 0 | 301 / 383 ms, 15 / 28 | 417 / 578 ms, 1 / 0 |
  | fixed 2 | 356 / 407 ms, 0 / 0 | 425 / 559 ms, 4 / 7 | 445 / 581 ms, 0 / 0 |

  So on a steady connection it costs nothing, and on a jittery one it buys
  smoothness with a turn or two of delay, only where needed. (A resent
  packet's 200+ ms is more than any small buffer hides.) Each turn held costs
  a tick period: 100 ms at 1x, 50 ms at 2x.
- **Checksums:** after every tick whose new `tick` is a multiple of 10,
  `checksumSections` → `sums` (kept, for the report) and a `sum` message
  (players in status `playing` or `ai` only; spectators and defeated
  players never). Ticks replayed from a rejoin's log are only spot-checked
  (every 500): the relay drops more than 30 messages a second, and those
  ticks were decided by the others already. From 100 ticks before the first
  live `turn` on, every one is sent (the relay may be waiting for them).
- **Latency:** `sendCommand` notes the time and type; the first turn with a
  command of mine of that type takes it (`arrivedMs`), and the tick that runs
  it gives `appliedMs`. Averages of the last 100.

### AI tribes and the host

- Every tribe in status `ai` or `left` (from the start: AI slots; later: a
  dropped human after 30 s, or one who left) has an AI on every client:
  `think()` runs before each tick on the state of that tick, as offline. The
  host sends the commands (`cmd` with `as`, marked bulk so they queue behind
  everything else); the others throw them away. Status comes from the relay's
  `players` (and `note`), so a client that becomes host starts sending at once.
- **Memory.** RivalAI keeps a lot between thinks (waves sent, the attack
  group and its phase, launchedAt, the scout and its waypoints, the
  Wanderers it has seen, enemy warriors seen in the field, rowers, balloon
  raids, the train mix). So:
  - An AI tribe from the start: every client's AI starts at tick 0 and thinks
    on the same states, so every shadow has exactly the host's memory and a
    host handover is seamless. A rejoiner or late spectator gets the same by
    thinking through the whole replay (`replayThink: 'all'`, the default; it
    costs under 10 % of a replay, below).
  - A human tribe handed to the AI mid-match: each client starts a fresh
    Normal AI when the relay's `players`/`note` reaches it, at a slightly
    different tick on each (network delay), and a rejoiner at tick 0 of its
    replay. Those shadows' memories differ from the host's. This can't
    desync anything: only the host's AI matters, and its commands reach the
    sim through the turns like anyone's. The consequence is only on a host
    handover while such a tribe is in the AI's hands: the new host's AI
    carries on from its own memory (it may count waves differently, pick a
    new attack group, re-send a scout). Making the start tick the same
    everywhere would need the relay to stamp it in a turn; not worth it.
- `think()` only reads the match (rival.ts says so and nothing in it writes
  to the match); the rejoin test checks that clients with and without
  shadow AIs stay in step (the rejoiner replays with AIs, the host ran them
  live, checksums agree to the end).
- While replaying, the host sends nothing for the AIs (their thoughts are on
  old states); it starts once caught up.

### Drops, rejoins, spectators

- A refresh: `RelayConnection` finds `{ code, slot, token }` in localStorage
  and sends the token; the relay answers welcome, start, the whole log as
  `turns`, `players`. A fresh `LockstepClient` replays (fast replay), and
  once caught up sends `caughtUp` if its tribe is in the AI's hands; the
  relay gives it back (`note back`), the other clients drop their AI for it.
  A reconnect without a refresh: keep the client (`isSameMatch`), feed it on.
- A spectator (or a defeated player) runs the same sim and sends nothing.

## Desync reports

`saveReport(lc)` (or `new ReportBuilder(reportSource(lc))` and `work(ticks)`
in slices with `progress`, since re-simulating takes about as long as the
match did) gives the JSON text: format and version, build id, the start
message, the test-only match options, my tribe, the relay's desync (tick and
every tribe's sums) and the sections named, the turns 0..turnCount-1 (only
the non-empty ones, `[tick, commands]`), my checksums every 10 ticks
(`[tick, sum, sections]`), `dump` = `dumpState` at the desync tick,
re-simulated from the start and the turns (the desync is seen some ticks
later; the sim is deterministic), `liveDump` = my own state when the report
was made, and `resim.firstMismatch` = the first tick the re-simulation
disagreed with my live checksums (-1 none: then `dump` is exactly what I had;
otherwise something outside the turns changed my state).

`npm run replay -- a.json [b.json]` prints each report's summary, replays it
against its own checksums (first mismatch and, if any, what its live state
has that its turns don't explain), and with two: the first differing tick,
the sections, and a diff of the dumps (first 20 entities, then other fields);
when the re-simulated dumps agree (the drift came from outside the turns) it
diffs each live state against a replay of its turns instead. Exit code 1 if
a report doesn't replay to its own checksums. Example from the desync test
(Bo's client knocked 7 hp off a Kin at tick 500):

```
First differing tick: 500, sections: entities
The state dumps (dump, tick 500) are the same.
The second report's live state differs from a replay of its turns (replayed, then live):
  entity 327 (kind 2, tribe 1, role 0): hp: 100 -> 94
```

A report of a 500-tick 1-v-1 match is about 170 KB (most of it the two
dumps); a 30-minute 4-tribe one will be a few MB.

## Measurements

Machine: 4 cores, shared with other agents (load 5 to 12 while measuring), so
these are upper bounds.

- **Rejoin, 30-minute match (18,000 ticks, 4 tribes: 2 humans played by
  RivalAI, 2 AI tribes; the rejoiner runs 3 shadow AIs):**
  shadow AIs thinking on every tick 17.7 s (0.99 ms a tick), only in the
  last 1,200 ticks 16.3 s, not at all 16.8 s (noise: the AIs cost well under
  10 %). Making the log (the same match with 4 AIs, live) took 22.4 s. Under
  the 60 s limit with room to spare, so the replay keeps the AIs thinking
  throughout (`'all'`). In a browser expect about the same per tick, in
  30 ms slices a frame (so about 2 frames in 3 go to replay: 20 to 30 s).
- **Click to applied (fake network, the lockstep e2e test):** one-way 25 ms
  + 0..40 jitter: turn arrives 168 ms after the click, applied 198 ms;
  60 + 0..80 ms: 260 / 297 ms. The floor is a round trip plus half a turn
  period (the relay collects for up to 100 ms) plus the buffer.
- **Whole online match with a drop (tests/full/net-rejoin.test.ts):** two
  human clients played by Normal RivalAIs through `sendCommand`, seed 2,
  host dropped at tick 2,000 (the other player became host at once), its
  tribe went to the AI at tick 2,300 (11 orders from the new host's AI),
  refreshed and rejoined at 2,600: replayed 2,611 ticks in 1.9 s of CPU and
  had control back 1.0 s of match time after the rejoin; the match ended at
  tick 25,454 (tribe 1 won), every checksum of all three clients (the old
  one to tick 2,000) agreeing. 44 s wall.
- **Tests:** `tests/net/lockstep.test.ts` (4 clients × 3,000 ticks, 4 tribes,
  2 AIs) 11 to 13 s; `tests/net/desync.test.ts` 5 to 8 s;
  `tests/net/lockstepClient.test.ts` about 2 s; `tests/net/connection.test.ts`
  under 1 s. In the e2e test the host's send queue never held more than 1
  message (2 AI tribes); 4 AIs on one tick can give 28 commands at once
  (measured offline), which is why the connection paces sends.

## RivalAI stalemates (for the AI agent)

The full test first used 3 tribes (2 driven humans + an Easy AI tribe) and
then Hard against Easy, 1 v 1, seed 2024: neither ended within 90 minutes
(the third tribe fell; the last two never finished each other, Hard sent 4
waves in 90 minutes). The same happens offline (`createMatch` + CommandQueue,
no network): Hard (tribe 0) vs Easy (tribe 1), seed 2024, 54,000 ticks, no
result, waves 4 and 19-27. Normal vs Normal seeds 1 to 3 end at ticks
18,818, 15,323 and 27,960. So it is the AI, not the network.

## Relay and sim findings

No relay or sim bug turned up; neither was changed. Notes for the lead:

- The relay's 30 messages a second also counts a rejoiner's checksums and a
  host's AI commands; RelayConnection paces at 22 a second (bulk AI commands
  last, at most 120 waiting, oldest dropped). Batching commands in one
  message would need a protocol addition.
- A client whose tab is hidden stops getting animation frames: it keeps
  answering pings (so it isn't dropped) but sends no checksums, and as host
  sends no AI commands, until it comes back and fast-replays. A
  `setInterval` fallback while `document.hidden` (calling `frame`) would
  keep it going at the browser's 1 Hz background timer rate, up to 8 ticks
  each: not enough at 10 ticks a second, so it would still fall behind.

## Search for client leaks into the sim (prompt Part 7)

In lockstep a command is data every client receives alike, so randomness or
floats in how a client *builds* a command can't desync anything; the risks
are a client writing into the match outside `step()`, client-only calls that
change shared sim state, and commands the relay rejects (non-integers).

- `src/ai/`: no `Date`, `performance`, `Math.random`; `think()` only reads
  the match. Map/Set iteration in RivalAI (wanderers, fieldSeen,
  unreachable) is insertion-ordered and fed only by its own thinks, so equal
  on every client.
- Writes into the match from the client, all debug scenes (`?debug=`):
  `src/client/fx/fxPanel.ts:184-253` (spawnKinAt, fillCharges, pushes
  commands as player 0/1 with tick+2), `src/client/relief/unitScene.ts:42-71`
  (spawnKinAt, k.face/x/y, createLodge, refreshBlocked),
  `src/client/relief/perfScene.ts:69-100` (createLodge, plantTree with
  match.rng), `src/client/vehicleDebug.ts:229-277` (vehicle state, hp,
  position). They must stay off in online matches.
- `src/client/game.ts:380` and `src/client/sculptTool.ts:118-130` stamp
  commands with `tick + INPUT_DELAY` and `LOCAL_PLAYER` into a local
  CommandQueue; online they must go through `lc.sendCommand` (the relay
  stamps tick and player). `game.ts:269-270` runs the rival and the
  `?autoplay` AI locally; online the LockstepClient runs the AIs.
- Hard-coded tribe 0 / LOCAL_PLAYER = 0 (wrong tribe online, not a desync):
  `src/client/game.ts:166, 244, 1251`, `src/client/buildTool.ts:298`
  (facing from tribe 0's circle), `src/client/spellBar.ts:138, 154, 216, 271`,
  `src/client/spellTool.ts:119`, `src/client/spiritHud.ts:74`.
- Grid points in commands come from `PlanetView.locate`
  (`src/client/planetMesh.ts:436`, `Math.round`), brush radii from integer
  `BRUSH_SIZES`; unit lists are entity ids. A NaN from a degenerate ray would
  make the relay drop the command silently.
- `Math.random` in game.ts:84 (offline seed; online the relay picks it) and
  everywhere else in src/client/ is visual only (fx, shake, particles).
- `bfs` (src/sim/graph.ts) keeps a module-level stamp shared by the sim, the
  AI and the client; results don't depend on the stamp values, so client
  calls can't change sim results.
