# Stage 13 contract (shared by the parallel agents)

The prompt is docs/prompts/stage-13-online-lobbies-and-four-tribes.md. This note
fixes the interfaces between the parts so they can be built at the same time.
The wire protocol is src/net/protocol.ts (written first; change it only by
adding, and say so in your report).

## Sim (agent S, src/sim/ and tests/sim/)

- `MatchOptions.tribes?: { colour: number; ai: number | null }[]` (1 to 4
  entries, colour 0..3 = Blue, Red, Yellow, Green, distinct; `ai` is a
  difficulty index or null for a human). Tribe id = index. `player` of tribe k
  is k.
- `rival?: boolean` stays as a shorthand when `tribes` is absent:
  `rival: true` = `[{ colour: COLOUR_RED, ai: null }, { colour: COLOUR_BLUE, ai: difficulty }]`
  (tribe 0, the player, stays the red Bison Clan and the rival the blue Heron
  Clan, as today); `rival` false/absent = `[{ colour: COLOUR_RED, ai: null }]`.
- `Tribe` gains `colour: number` and `ai: number` (-1 human, else difficulty).
  Both hashed in the checksum. `trainPercent` comes from each AI tribe's own
  difficulty (humans 100). `state.difficulty` stays (the old rival's, or Normal).
- The two-tribe case must place homes, trees and Wanderers exactly as today
  (same RNG draws), so tests/sim/rivalry-recorded.json needs no re-record.
  `findHomes(graph, heights, n)`; n = 2 returns what `findHomePair` returns.
- `step()` itself puts the tick's commands in the deterministic order (stable
  sort: rotation through n tribes, `(player - tick) mod n` ascending, then
  arrival order) and ignores a command whose `player` is not a tribe of the
  match. For n = 2 this is the old CommandQueue order. Export
  `orderCommands(cmds, tick, n)` from src/sim/commands.ts; CommandQueue keeps
  sorting too (it is harmless).
- `checksumSections(state): number[]` in SECTION_NAMES order (protocol.ts:
  planet, entities, tribes, fog, missiles, rng), cheap; `checksumState` is the
  combination of them (any fixed mixing). `step()` keeps returning the checksum.
- `dumpState(state): object` plain JSON for desync reports (entities with all
  fields, tribes, effects, missiles, rng, tick, result; heights as a hash plus
  the list of changed points is fine).
- `validCommand(cmd: unknown): cmd is CommandPayload` in src/sim/commands.ts,
  no imports: type known, fields of the right type, integers only, arrays
  bounded (units at most 512, patrol points at most 8). The relay uses it.

## Client colours and names (agent C)

- src/client/names.ts: `TRIBE_COLOURS` table: `{ name: 'Blue', clan: 'Heron Clan', rgb, css }` for
  Blue, Red, Yellow, Green (Green: a clear green that reads against grass).
  `tribeColour(m, tribeId)` = `m.tribes[tribeId].colour`.
- Shaders: a per-tribe colour lookup (uniform array of 4 vec3 indexed by tribe
  id, filled from the match's tribes) instead of TRIBE_RGB by id.

## AI (agent A, src/ai/)

- `new RivalAI(tribeId, { difficulty })` plays any slot; picks a target tribe
  (attacked it last within 3 minutes, else nearest found by walking distance).

## Net client (src/net/)

- `LockstepClient` (no DOM): built from a StartInfo, takes `turn`/`turns`,
  steps the sim, reports `sum` every SUM_EVERY ticks with section hashes,
  runs AI tribes (host: sends their commands with `as`; others: shadow).
- The relay `RelayRoom` (server/relay/room.ts) talks to sockets through
  `interface RelaySocket { send(text: string): void; close(code?: number, reason?: string): void }`
  and is driven by `connect(socket, origin)`, `message(socket, text)`,
  `close(socket)` and `tick(nowMs)`; it reads time only from what it is given
  (`now()` injected), so tests run it with a fake clock.
