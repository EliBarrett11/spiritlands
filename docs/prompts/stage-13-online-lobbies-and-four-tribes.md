# Spiritlands: Prompt 13, four tribes, lobbies and online matches

This is prompt 13 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially "Determinism rules (lockstep multiplayer)", the stage 6 to 8 sections on tribes, even starts and the rival AI, and the stage 12 entry. If docs/BUILD_LOG.md has no stage 12 entry, stop and tell Elliott to run prompt 12 first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, and every player and AI action is a command. No new art is needed.

## Goal
When you finish, Elliott can open the game, create a lobby, send friends a code or link, fill 4 slots with friends or AI players, each picking Blue, Red, Yellow or Green, and start a match with 1 to 4 tribes. The match then runs online from start to finish, in step on every machine, with desyncs caught and reported, and dropped players handled without ending the game. Single player uses the same lobby screen, offline.

This is a big stage. Work in the order of the parts, and commit and push to main after Part 2 and after Part 6 once tests pass, so the offline 4-tribe game goes live even if the online part waits on Elliott's Cloudflare setup (Part 4).

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-13-online-lobbies-and-four-tribes.md.
- Before changing anything, take screenshots of the title screen and the start of a match into docs/screenshots/stage-13/before/.

## Part 1: Up to four tribes in the sim
The sim is built for two tribes (player 0 and a rival on the far side). Make it take a list of 1 to 4 tribes:
- **Match options:** replace `rival: boolean` with `tribes: { colour: number; ai: number | null }[]` (1 to 4 entries; colour 0 to 3; `ai` is the AI difficulty or null for a human). Tribe id = its index in the list. Colour, AI flag and AI difficulty are part of the match state and the checksum. Keep `rival` as a shorthand for the old two-tribe setup so old tests and URLs still work.
- **Colours and names** (one table, `src/client/names.ts` for names, the sim only knows the colour index): Blue, the Heron Clan; Red, the Bison Clan; Yellow, the Owl Clan; Green, the Serpent Clan. Tribe colour follows the chosen colour, not the tribe id: replace the per-id `TRIBE_RGB` and the shader's `uTribe0/uTribe1` with a per-tribe colour lookup, and swap the 4th colour from purple to a clear green that reads well against grass (check it on the planet at all zooms and add it to `?debug=anims` and `?debug=sprites`). Minimap dots, markers, alerts, the end screen and the spell effects that use tribe colour all follow it.
- **Homes:** generalise `findHomePair` to `findHomes(n)`: the set of n flat spots whose worst score is best, spread as far apart as possible by walking distance (for 3 or 4, maximise the smallest distance between any two). The match RNG deals the spots out, so no slot always gets the same kind of spot. One tribe keeps today's single-home rule.
- **Even starts for n tribes:** `evenForests` and `placeWanderers` work for any number of tribes (every home ends up with the same tree count within its radius, and every tribe gets a matched Wanderer group in each set).
- **Processing order:** commands on the same tick rotate which player goes first through all n players; combat stays resolved together.
- **Ownership:** check that every order in `state.ts` and `orders.ts` ignores units, buildings and vehicles the commanding player doesn't own, and that `cmd.player` outside the match's tribes is ignored. Add a test per command type (online, the relay stamps the player, but a bad client must not be able to move someone else's units).
- **Free for all:** every other tribe is an enemy. Defeat rules stay as now; the last tribe standing wins; tribes that fall on the same final tick draw. A defeated human tribe becomes a spectator (Part 7).
- **Fog** already works per tribe. Check it with 4.

## Part 2: The AI against several enemies, and offline 4-tribe play
- **RivalAI** takes its tribe id and plays any slot. Where it now assumes "the enemy", it picks a target tribe: the one that attacked it most recently (within 3 minutes), otherwise the nearest enemy it has found (by walking distance from home). Waves, scouting, Land Bridge hops and spell rules all aim at that tribe; spell fairness rules count every other tribe's units as enemies. Alerts become "The Owl Clan is coming" with the right name.
- **AI on the client:** the AI still runs in the client and only issues commands. Offline, the local client runs every AI tribe.
- **Balance:** keep the 2-tribe sweep target (seeds 1 to 20, Normal: each side wins 8 to 12, all within 60 minutes; re-record the results if home placement changed them). Add a 4-AI free-for-all sweep (seeds 1 to 12, Normal, in `npm run test:full`): no slot or colour wins more than 5, and every match ends within 90 minutes. Fix any slot bias in home placement before tuning anything else. Put the tables in the build log.
- **Speed:** 4 tribes on Normal must still keep a tick under the current budget on Elliott's kind of PC; measure average and worst tick at 30 minutes in a 4-AI match and record it.

## Part 3: The lobby screen (offline first)
Replace the title's Play button with **Single player** and **Play online**. Both open the same lobby screen, built with the stage 11 UI kit (`src/client/ui/`), over the turning planet:
- **Four slots**, one row each: colour swatch, name, type and a ready tick. Slot types: You, Open (waiting for a friend), Closed, or AI (Easy, Normal or Hard). Single player shows no Open option.
- **Colour:** each player picks Blue, Red, Yellow or Green from their row; a colour taken by another slot is greyed out. The host picks AI colours. New slots get the first free colour.
- **Match settings (host only, everyone sees them):** world seed (blank for random), Reveal the map (fog off), game speed (1x or 2x for the whole match). The world preview: a small turning globe for the seed with each slot's home marked in its colour once the seed is set.
- **Start:** enabled once at least one tribe is filled and every human is ready. A match with only you is the sandbox (no win or lose), as now. A short countdown (3, 2, 1) everyone sees, then the match loads.
- Remember the player's name and colour in `localStorage` with the other settings. URL options (`?seed=`, `?rival=off`, `?difficulty=`) keep skipping the title for testing; add `?ais=3` for a quick 4-tribe offline match.
- Commit and push to main once Parts 1 to 3 pass tests.

## Part 4: The relay server
**Where it runs:** Cloudflare Workers with a Durable Object, on Cloudflare's free plan (Durable Objects are on the free plan with the SQLite backend; one Durable Object per lobby). It needs no card, has no sleep or cold start, and a match uses a tiny share of the daily free limits. Check the current free-plan limits on developers.cloudflare.com before building, and note them in DESIGN.md.

Build it so it can be tested without Cloudflare:
- `server/relay/room.ts`: the whole lobby and match logic as a plain class (`RelayRoom`) with no Cloudflare imports, talking to sockets through a small interface. All the rules in Parts 5 to 8 live here.
- `server/relay/worker.ts`: the thin Cloudflare adapter: a Worker that routes `wss://…/lobby/CODE` to the Durable Object for that code, and `POST /lobby` to make a new code. `server/relay/wrangler.toml` names the worker `spiritlands-relay`.
- `server/relay/dev.ts`: the same `RelayRoom` behind a local Node WebSocket server (`npm run relay:dev`, port 8787), so two browser tabs on Elliott's PC can play online against each other without Cloudflare.
- Scripts: `relay:dev`, `relay:deploy` (wrangler deploy), and `relay:test`. Keep the server's own TypeScript separate from the client build.
- **Safety:** only accept origins `https://elibarrett11.github.io` and `http://localhost:*`; messages at most 4 KB; at most 30 messages a second per socket (drop the rest, and close a socket that keeps flooding); at most 4 players and 8 spectators a lobby; a lobby with nobody connected for 10 minutes, or open for more than 4 hours, is closed. Codes are 5 characters from an alphabet without look-alikes (no 0, O, 1, I, L).
- **Versions:** the client sends its build id and protocol version when it connects. A different protocol version is refused with a clear message ("Your game is out of date: refresh the page" or "The server is being updated: try again in a minute"). Different build ids in one lobby are refused the same way, since a different build can desync.
- **Which relay the client uses:** `VITE_RELAY_URL` from `.env.production` (committed, it isn't a secret), falling back to `ws://localhost:8787` in dev. `?relay=` overrides it for testing. If no relay is set, Play online says "Online play isn't set up yet" instead of failing.

**Elliott's manual steps** (do everything you can yourself; stop and ask Elliott only for these, one at a time, and wait):
1. Create a free Cloudflare account at https://dash.cloudflare.com/sign-up (an email and password; no card is needed for the free plan) and verify the email.
2. In the terminal, run `npx wrangler login` from the repo folder. It opens a browser page: click Allow. (You can run the command, but Elliott must click Allow.)
3. The first deploy may ask him to choose a workers.dev subdomain (any name, for example his username). If wrangler asks in the terminal, tell him what to type; if it sends him to the dashboard, give him the exact place to click (Workers & Pages, then the subdomain setting).
Then you run `npm run relay:deploy`, write the printed `https://spiritlands-relay.<subdomain>.workers.dev` address into `.env.production` as `VITE_RELAY_URL` (with `wss://`), commit and push, and check the live game connects. Write these steps into docs/RELAY.md, with how to redeploy after a relay change and how to see the relay's logs (`npx wrangler tail`). If Elliott isn't around for the steps, finish everything else, test against `relay:dev`, and put the steps at the top of your summary.

## Part 5: Online lobbies
- **Create:** Play online, then Create lobby: the relay makes a code and the creator becomes the host in slot 1. The lobby shows the code in large letters with **Copy code** and **Copy invite link** (`https://elibarrett11.github.io/spiritlands/?join=CODE`).
- **Join:** Play online, then Join, and type a code; or open an invite link, which goes straight to the lobby after asking for a name the first time. A friend fills the first Open slot. Full lobby, wrong code, or a match already running give a clear message (a running match offers to watch, Part 7).
- **Host controls:** set any slot to Open, Closed or an AI difficulty; kick a player (their slot goes back to Open); change the match settings. Any change un-readies everyone. If the host leaves the lobby, the next player becomes host.
- **Everyone:** pick a free colour, set ready, leave. A small lobby chat (name, message, last 50 lines). Each row shows the player's ping.
- Lobby state lives in the relay; the clients only show it and send requests.
- **Start:** the host presses Start; the relay checks the rules (Part 3), fixes the seed (random if blank), the tribe list (slot order, colours, AI difficulties), the speed and the build id into a start message, and sends it to everyone. Every client builds the same match from it. Empty and closed slots are left out.

## Part 6: The networked match (lockstep)
- **The relay is the clock.** Once every client reports the match is loaded (or after 30 s, then anyone not ready is treated as dropped, Part 8), the relay sends one turn message per tick, 10 a second (20 at 2x): `{ tick, commands }`, with every command it received since the last turn, each stamped with the sender's slot as `player` (ignore any `player` the client sent). Empty turns are tiny.
- **Clients send commands as they happen** and run tick T only when turn T has arrived, feeding exactly its commands to `step()`. They don't use `INPUT_DELAY` online. A client keeps a small buffer (about 2 turns) to smooth jitter, and when it falls behind it runs extra ticks per frame (up to 8, rendering only the last) until it has caught up. Show a small "Catching up" note if it is more than 2 s behind.
- **Feeling responsive:** the order feedback (click markers, selection barks, ghosts and sounds) shows at once on the local client, while the order itself lands with the turn. Record the average delay from click to applied in the build log (target under 250 ms on a normal connection).
- **AI tribes online:** the host's client runs the AI tribes and sends their commands as those slots (the relay allows the host, and only the host, to send for AI slots). Every other client also runs each AI's `think()` in shadow, throwing the commands away, so its memory is ready if it becomes host.
- **Pause:** any player can pause (up to 3 times a match, 60 s each, then it resumes by itself); any player can resume. The relay stops sending turns while paused, and everyone sees who paused and the countdown. Game speed is fixed by the lobby; F does nothing online.
- **The match screen:** a players panel (top right, foldable) with each tribe's colour, name, AI or human, ping and status (playing, dropped, AI in control, defeated). Alerts name the tribe ("The Serpent Clan is coming"). Chat: Enter opens a line, Enter sends to everyone; messages show over the minimap for 8 s.
- **Ending:** the relay doesn't decide the winner; each client's sim does, and the end tick and winner go into the checksum check. Everyone sees the end screen with every tribe's stats, then **Back to lobby** returns the whole group to the same lobby, settings kept, for a rematch.

## Part 7: Desync detection and reports
- **Checksums:** every 10 ticks each client sends `{ tick, checksum }` (the one `step()` already returns). The relay compares them once every live client has reported that tick.
- **Section hashes:** split the checksum into named section hashes (planet, entities, tribes and spells, fog, missiles and effects, RNG and tick), cheap enough to send with each report, so a mismatch says which part of the world drifted.
- **On a mismatch:** the relay sends `desync` to everyone and stops the turns. Each client shows "The worlds drifted apart at 12:34 (tick 7406, in: entities)" with **Save report** and **Back to lobby**. The report is a JSON download: build id, the start message, every turn's commands up to the desync, this client's checksums and section hashes for every 10 ticks, and a full state dump at the desync tick. The relay also keeps each client's checksum list for that tick and puts it in everyone's report.
- **`npm run replay -- report.json [other.json]`** rebuilds the match from a report, replays every turn and checks its own checksums against the report's, then with two reports prints the first differing tick, the differing sections and a readable diff of the state dumps (the first 20 differing entities and fields).
- **Spectators** (a defeated player, or someone joining a running match): they get the start message and every turn so far, fast-forward (Part 8's catch-up) and watch with the map revealed and no commands. They don't send checksums.
- Do a search of the client for anything that could leak into the sim (reading `Date`, `performance`, `Math.random`, floats or Map/Set order from client code into a command) and fix what you find. Commands must be plain JSON with integers only; the relay rejects anything else.

## Part 8: Dropped players
- **Dropping:** a socket that closes, or sends nothing for 10 s, is marked dropped. The match keeps going (nobody waits). Everyone sees "Red (Bison Clan) lost connection". The dropped tribe's units keep their last orders.
- **AI takes over:** after 30 s the host's client starts an AI for that tribe at Normal and sends its commands (the relay now allows it); the players panel says "AI in control". If it's the host who dropped, the next human becomes host at once and takes over running every AI tribe (from the shadow AIs).
- **Rejoining:** the client keeps `{ code, slot, token }` in `localStorage`, so refreshing the page, or opening the invite link again, rejoins the same slot. The relay sends the start message and every turn so far; the client rebuilds the match by replaying them in chunks without rendering ("Rejoining… 64%"), keeping up with new turns as they arrive, and takes control back once caught up (the AI stops). Measure the time to rejoin a 30-minute match and record it; if it's over 60 s, make the replay faster before anything else.
- **Leaving on purpose:** Leave match in the pause menu asks to confirm, then hands the tribe to the AI as above (no rejoin). If only AI tribes and spectators are left, the match ends for the spectators with the result so far.
- **Everyone gone:** the relay keeps a running match for 10 minutes with nobody connected, then closes it.

## Part 9: Tests
- **Sim:** 1, 3 and 4 tribe matches build in step on two sims; homes for n tribes are spread and fair; forests and Wanderers are even for n tribes; the turn order rotates through n players; every command type ignores units the player doesn't own; colours are in the checksum.
- **Relay (`RelayRoom` with fake sockets, no network):** codes, joining, full and wrong codes, slots, colours unique, host controls and host passing on, ready and start rules, the start message, turns stamp the right player, only the host sends for AI slots, rate and size limits, version refusals, pause rules, checksum matching and desync, dropping, AI takeover, rejoin with the full turn log, spectators, lobby expiry.
- **Lockstep end to end (in `npm test`, headless):** a fake network between a `RelayRoom` and 4 sim clients with random delay and jitter (messages arrive in order, as WebSockets deliver them) runs a 4-tribe match (2 humans replayed from a scripted command list, 2 AIs) for 3,000 ticks; all clients' checksums match every 10 ticks. In `npm run test:full`, a whole match to the end, with one client dropped at tick 2,000 and rejoined at tick 2,600.
- **Desync is caught:** a test client that changes one Kin's health at tick 500 is reported within 10 ticks, with the right section named, and `replay` finds tick 500 from the two reports.
- **Browser check:** with `relay:dev` running, two headless browser pages (as earlier stages did) create and join a lobby, add 2 AIs, pick colours, start, play 2 minutes with a few orders from each page, and match checksums. Screenshot both.
- All earlier tests keep passing; `npm test` stays under 90 seconds.

## Part 10: Screenshots, docs and delivery
- Screenshots into docs/screenshots/stage-13/after/: the title with the new buttons, the online lobby with 2 humans and 2 AIs in four colours, the invite code, the countdown, a 4-tribe match with the players panel, the Yellow and Green tribes close up, the "AI in control" banner, the rejoin progress and the desync screen.
- A stage 13 entry in docs/BUILD_LOG.md: what was built, the relay design, the measured click-to-applied delay, tick times with 4 tribes, rejoin time, the balance tables and anything that needs Elliott's attention. Update DESIGN.md: tribes and colours, home placement for n tribes, the lobby, the lockstep protocol (every message type), desyncs, drops and rejoins, and the free-plan limits. Add docs/RELAY.md (Part 4).
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Single player: a lobby with you and up to 3 AIs, each in its own colour, plays a full 4-tribe free-for-all.
- Online: Elliott creates a lobby, a friend joins by code or link, they fill the other slots with AIs, choose colours, start, and play to the end screen together, then return to the lobby for a rematch.
- Desyncs are detected within a second and leave a report the replay tool can explain.
- A dropped player's tribe goes to the AI and the player can rejoin and take it back.
- The relay is deployed on Cloudflare (or the steps for Elliott are waiting at the top of the summary) and all tests pass.
- Finish with a short summary for Elliott: the live link, how to start an online game and invite a friend, any Cloudflare steps still to do, and anything that needs Elliott's attention.
