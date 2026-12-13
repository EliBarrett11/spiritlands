# Stage 13: the relay server

The relay is a lobby server and a lockstep clock. It never runs the sim: it
keeps the lobby, stamps commands into turns, compares checksums, and handles
drops and rejoins. Files:

| File | What |
|---|---|
| `server/relay/room.ts` | `RelayRoom`: every rule below. No Cloudflare or Node imports; time from an injected `now()` (and `tick(nowMs)`), randomness from an injected `random()`. Also `originAllowed`, `makeCode`, `validCode`. |
| `server/relay/validate.ts` | The relay's command check (plain integer JSON + a known `type`). TODO: swap for `validCommand` from `src/sim/commands.ts` after the sim merge. |
| `server/relay/worker.ts` | Cloudflare adapter: the Worker and the `RelayRoomObject` Durable Object (one per lobby code). |
| `server/relay/wrangler.toml` | Worker `spiritlands-relay`, binding `ROOMS`, migration `new_sqlite_classes` (free plan). |
| `server/relay/tsconfig.json` | The server's own type check (Cloudflare types), `npm run relay:check`. |
| `server/relay/dev.ts` | The same room behind Node's http + `ws` on port 8787: `npm run relay:dev`. |
| `tests/relay/room.test.ts` | 37 tests with fake sockets and a fake clock. |
| `tests/relay/dev.test.ts` | dev.ts on a random port: POST /lobby, then a ws client joins. |

Scripts: `relay:dev` (tsx), `relay:deploy` (`wrangler deploy --config server/relay/wrangler.toml`),
`relay:test` (`vitest run tests/relay/`), `relay:check` (server type check).
`npm test` runs tests/relay/ too (it takes well under a second).

## HTTP and WebSocket routes (worker.ts and dev.ts alike)

- `POST /lobby` from an allowed origin: a new random code; the Worker asks the
  Durable Object `idFromName(code)` to `create`, and retries with another code
  (up to 8 times) if that object answers 409 (in use). Answers `{ "code": "ABCDE" }`
  with CORS headers for the caller's origin. `OPTIONS /lobby` is the preflight.
  Other origins: 403.
- `GET /lobby/CODE` with `Upgrade: websocket`: handed to the lobby's Durable
  Object. Lower-case codes are upper-cased; anything not 5 characters of
  `CODE_ALPHABET` is a 404. A code that was never created is accepted as a
  socket, and the room refuses the hello with `noLobby`.
- Origins: `https://elibarrett11.github.io`, `http://localhost[:port]`,
  `http://127.0.0.1[:port]`. A socket with another origin (or none) gets
  `refused/origin` and is closed.

## Why plain WebSockets, not the Hibernation API

A running match needs a 10 Hz (20 Hz at 2x) timer for the turns and the relay
pings every socket every 2 s, so the object would never actually hibernate
while anyone is connected; hibernation would only add the work of rebuilding
the room from storage after each wake. So the Durable Object `accept()`s the
sockets, keeps the `RelayRoom` in memory, and runs `setInterval(tick, 50 ms)`
while any socket is open. With nobody connected it sets an alarm every 30 s
that calls `tick()` (expiry, and it keeps the object resident so a rejoin
within the 10 minutes finds the match). Nothing is written to storage. A
redeploy or a Cloudflare restart loses running lobbies, so deploy between
matches.

## Timings and limits (constants in src/net/protocol.ts)

| Rule | Value |
|---|---|
| Turns | 10 a second, 20 at speed 2. `tick()` works out how many turns are due from the clock (`nextDue += period`), so a late timer catches up; more than 100 behind, the clock skips ahead. |
| Message size | at most 4096 bytes (UTF-8); bigger ones are dropped. |
| Rate | 30 messages per socket per one-second window (the window starts at the first message after the previous one ended); the rest are dropped. Over the limit in 3 windows running: `refused/flood`, socket closed (a player in a match counts as dropped). |
| Players / spectators | 4 / 8 per lobby. |
| Pings | relay `ping {id}` to every joined socket every 2 s; the `pong` round trip is the `ping` field of the slot (lobby view) and the tribe (players view). Clients may also send `ping`, answered with `pong`. |
| Silent socket | nothing received for 10 s: closed (code 4002) and handled as a close. |
| Lobby hold | in the lobby, a player whose socket closed keeps the slot (shown `connected: false`) for 30 s for a rejoin with the token, then it opens. |
| Countdown | `countdown 3` at once, `2` after 1 s, `1` after 2 s, `start` after 3 s. |
| Load timeout | 30 s after `start`; humans who haven't sent `loaded` are dropped and the turns start. |
| AI takeover | 30 s after a drop: status `ai`, note `ai`. |
| Pause | 3 per player, 60 s each, then it resumes by itself (`resumed by -1`). |
| Checksums | every 10 ticks (`SUM_EVERY`). |
| Expiry | nobody connected for 10 minutes (lobby or running match), or 4 hours since the lobby was made: `closed {message}` to everyone, sockets closed (4003). |
| Rejoin log | `turns` messages of at most 2000 ticks (and about 256 KB) each. |
| Chat | last 50 lines kept, sent to each new joiner; a line is at most 200 characters, names 20, control characters removed. |
| Close codes | 4001 refused, 4002 silent, 4003 lobby closed, 1000 left/replaced. |

## Messages

Client to relay (`ClientMessage`) and relay to client (`RelayMessage`) are in
`src/net/protocol.ts`. What the relay does with each:

**hello** `{proto, build, name, token?, colour?, watch?}` (first message; others before it are ignored)
1. `proto` lower: `refused/outdated` "Your game is out of date: refresh the page";
   higher: `refused/serverOld` "The server is being updated: try again in a minute".
2. Lobby closed: `refused/closed`; never created: `refused/noLobby`.
3. The lobby's build id is the first joiner's; another build: `refused/build`.
4. `token` of a held slot: back into that slot (an older socket on it is
   closed). In a match: a `dropped` tribe is `playing` again (note `back`);
   a tribe the AI took (`ai`) stays `ai` until `caughtUp`.
5. `watch: true`: a spectator (any phase, up to 8; otherwise `refused/full`).
6. Otherwise, in a running match: `refused/running` (the client may watch);
   in the lobby: the first open slot (`refused/full` if none), colour as asked
   if free, else the first free colour.

The joiner gets `welcome {slot, token, code}` (spectators slot -1, token ''),
then the chat history, the `lobby` view, and in a match: `start`, the turn log
as `turns` chunks, `players`, `paused` (with the ms left) and `desync` if any.

**Lobby phase** (all but chat ignored from spectators):
- `setSlot {slot, kind, ai?}` host only, not the host's own slot. A human in
  that slot is kicked first. AI keeps its colour or gets the first free one;
  name 'Easy AI' / 'Normal AI' / 'Hard AI'; `ai` default 1.
- `kick {slot}` host only: the player gets `refused/kicked`, socket closed, slot open.
- `settings {seed, reveal, speed}` host only: seed `''` or up to 9 digits, speed 1 or 2.
- `colour {colour, slot?}` your own slot, or the host for an AI slot; a colour
  another slot holds is ignored.
- `ready {on}`.
- `start` host only, when at least one slot is human or AI and every other
  human is connected and ready (the host's Start counts as their ready). A
  lone human may start (the sandbox).
- `leave`: the slot opens; in the countdown it cancels the countdown.
- Any change (slots, kick, settings, colour, a join or leave) un-readies everyone.
- The host passes to the next connected human in slot order when the host
  leaves or their socket closes.

**Start**: `start {seed, tribes, reveal, speed, build, proto}`. Seed: the
settings' seed, or `1 + floor(random * 0x7ffffffe)` if blank. Tribes: human and
AI slots in slot order (`{slot, colour, ai: null | difficulty, name}`); tribe id
is the index. Human tribes start `playing`, AI tribes `ai`.

**Match phase**
- `loaded`: once every human tribe that is still playing has loaded (or 30 s
  passed), phase `running` and turns start. A dropped late loader comes back
  to `playing`.
- `cmd {cmd, as?}` while running, not paused, no desync. The command must be
  plain integer JSON with a known type. It is stamped `tick` = the next turn,
  `player` = the sender's tribe (whatever the client sent there is
  overwritten). Only tribes in status `playing` command themselves. `as`: only
  the host, only for tribes in status `ai` (AI from the start, handed to the
  AI after a drop, or catching up) or `left`.
- `turn {tick, cmds}` to every joined socket; ticks count from 0.
- `sum {tick, sum, sections}` from human tribes in status `playing` or `ai`
  (a rejoiner replaying). Ticks must be multiples of 10. A tick is compared
  once every live tribe (human, `playing`, socket connected) has reported it;
  drops and defeats re-check the waiting ticks. All equal (sum and every
  section): the tick is decided and its reports kept (up to 20,000 ticks), so
  a late reporter is checked against them. Any difference: `desync {tick,
  sums}` to everyone with every report for that tick (in tribe order), turns
  stop, and the reports stay in the room (`desyncReport()`).
- `pause` from a `playing` tribe with pauses left: `paused {by, ms: 60000, left}`;
  turns stop. `resume` from any `playing` tribe: `resumed {by}`; it also
  resumes by itself after 60 s (`by -1`). Commands sent while paused are dropped.
- `defeated {as?}` (added): the tribe (or, from the host, an AI tribe) is
  `defeated`; its sums are no longer expected or used, its commands dropped,
  the client keeps getting turns (a spectator).
- `ended {tick, winner}` (added): recorded per tribe. When every connected
  human tribe that is `playing` or `defeated` has sent it, or every human tribe
  has left, phase `ended` and turns stop.
- `leaveMatch` (or `leave` in a match): status `left`, note `left`, token
  invalid (the slot can't be rejoined), socket closed; the host runs its AI.
- `caughtUp`: a human tribe in status `ai` with its player connected goes back
  to `playing` (note `back`); the host stops sending for it.
- `backToLobby` after the end or a desync, from any player: everyone goes back
  to the same lobby, settings and AI slots kept, everyone un-ready; slots of
  players who left open, slots of players still disconnected are held 30 s.

**Dropping**: a socket that closes, floods, or is silent 10 s. In a match a
`playing` tribe becomes `dropped` (note `dropped`, players update), then `ai`
after 30 s. If it was the host, the next connected human (in slot order,
preferring `playing`/`defeated` ones over ones still catching up) becomes host
at once and the `players` view says so.

**players** `[{tribe, status, ping, host}]` is sent on every change and with
the 2-second ping round (only if it changed); `lobby` likewise.

## Protocol additions (src/net/protocol.ts, additive only)

- Client messages `{ t: 'defeated'; as?: number }` and `{ t: 'ended'; tick: number; winner: number }`.
- Constants `PING_EVERY_MS`, `LOBBY_HOLD_MS`, `EMPTY_CLOSE_MS`, `MAX_LOBBY_MS`,
  `FLOOD_CLOSE_SECONDS`, `TURNS_CHUNK`, `CHAT_LINES`.
- `REFUSE_MESSAGES`: the text sent with each refusal reason.
- Comments: the host's Start counts as their ready; `backToLobby` also works
  after a desync; any lobby change un-readies everyone.

## Cloudflare free-plan limits

**Unverified:** this session could not reach developers.cloudflare.com (the
network blocks it), so these are the limits as known from Cloudflare's docs up
to mid-2025. Check https://developers.cloudflare.com/workers/platform/limits/
and https://developers.cloudflare.com/durable-objects/platform/pricing/ before
relying on them.

| Limit (Workers Free) | Value |
|---|---|
| Worker requests | 100,000 a day (POST /lobby and each WebSocket upgrade count) |
| Worker CPU time | 10 ms per request (the Worker only routes; the work is in the Durable Object) |
| Durable Objects | free plan supports only the SQLite-backed class (`new_sqlite_classes`) |
| Durable Object requests | 100,000 a day; incoming WebSocket messages count as requests at 20:1 (20 messages = 1 request); outgoing messages are free |
| Durable Object duration | 13,000 GB-s a day (an object is billed at 128 MB while active: about 28 object-hours a day) |
| SQLite storage | 5 GB total; 5 million rows read and 100,000 rows written a day (the relay writes nothing; alarms may count as requests) |
| WebSocket message size | 1 MiB per message (the relay caps client messages at 4 KB; a rejoin chunk is at most about 256 KB) |

What a match costs, roughly: each client sends a `pong` every 2 s, a `sum`
every second (10 ticks at 10/s) and its commands, so about 2 to 4 messages a
second; 4 clients for an hour is about 40,000 messages, 2,000 billed requests.
The object is active for the whole match: one hour is about 460 GB-s. So the
free plan covers on the order of 25 match-hours a day, which is far more than
Elliott needs. Daily limits reset at 00:00 UTC; over them, requests fail until
then (no charge on the free plan).
