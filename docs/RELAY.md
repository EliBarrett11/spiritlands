# The online relay (Cloudflare)

Online matches go through a small relay server: a Cloudflare Worker named
`spiritlands-relay` with one Durable Object per lobby. It runs on Cloudflare's
free plan (no card needed). The code is in `server/relay/`; the design is in
docs/notes/stage-13-relay.md.

For testing on one PC without Cloudflare, run `npm run relay:dev` (port 8787)
and open the game in two browser tabs; in dev the game uses
`ws://localhost:8787` unless `?relay=` says otherwise.

## Where it runs

The live relay is `wss://spiritlands-relay.spiritlands.workers.dev`, on the
free `spiritlands.workers.dev` subdomain of Elliott's Cloudflare account. The
game's build reads it from `.env.production` (committed; it isn't a secret):

```
VITE_RELAY_URL=wss://spiritlands-relay.spiritlands.workers.dev
```

## How it is deployed: GitHub Actions

`.github/workflows/relay.yml` ("Deploy relay") deploys it. It runs by itself
when a push to main changes `server/relay/`, `src/net/protocol.ts` or
`src/sim/commands.ts` (the relay checks commands with the sim's own
validator), and by hand from the repo's **Actions** tab: **Deploy relay**,
**Run workflow**. It:

1. type-checks and tests the relay (`relay:check`, `relay:test`);
2. finds the account, and registers the `workers.dev` subdomain if the
   account has none yet (it registered `spiritlands` the first time);
3. runs `npm run relay:deploy` (wrangler);
4. smoke-tests the live relay with `server/relay/smoke.mjs`: makes a lobby,
   joins it over WebSocket and waits for `welcome` and `lobby`.

It needs one repository secret, `CLOUDFLARE_API_TOKEN`: a Cloudflare API
token made from the **Edit Cloudflare Workers** template (Account resources:
the account; Zone resources: All zones). Stage 13 used this route because
`wrangler login` needs a browser on the same machine, which a cloud session
doesn't have.

### Changing the token

1. Cloudflare dashboard, **Manage account**, **Account API tokens** (or your
   profile's **API Tokens**): find `spiritlands-relay`, **⋯**, **Roll**, and
   copy the new value with the copy button.
2. In a web browser (the GitHub phone app can't edit settings):
   https://github.com/EliBarrett11/spiritlands/settings/secrets/actions:
   `CLOUDFLARE_API_TOKEN`, **Update**, paste, save.
3. Optionally run **Deploy relay** by hand to check it.

### Deploying from your own PC instead

`npx wrangler login` (a browser page asks to allow Wrangler: **Allow**), then
`npm run relay:deploy`. The address stays the same.

## After changing the relay

Run the tests (`npm run relay:test`, and `npm run relay:check` for the
server's types), then push to main: the workflow deploys it. The address stays the
same, so `.env.production` doesn't change. A deploy restarts the relay, which
closes any lobby or match that is running, so deploy when nobody is playing.
If the change touched `src/net/protocol.ts` (a new `PROTOCOL_VERSION`), deploy
the relay and push the game at about the same time: until both are updated,
players see "The server is being updated" or "Your game is out of date".

## Logs

```
npx wrangler tail spiritlands-relay
```

streams the relay's live logs (requests, errors, exceptions) to the terminal;
Ctrl+C stops it. The Cloudflare dashboard (Workers & Pages, spiritlands-relay,
Logs) shows the same, with history, since observability is on in
`server/relay/wrangler.toml`.

## Free-plan limits

Checked on developers.cloudflare.com (Durable Objects pricing, updated
Dec 11, 2026; Workers pricing):

- **Workers Free:** 100,000 requests a day, 10 ms of CPU per request. A
  WebSocket counts once, for its opening request; messages routed through the
  Worker to the Durable Object don't count again there.
- **Durable Objects on Workers Free:** only the SQLite-backed kind (which the
  relay uses), 100,000 requests a day (incoming WebSocket messages count at
  20 to 1; outgoing messages and protocol pings are free) and 13,000 GB-s of
  duration a day.
- **Nothing is billed on the free plan:** past a daily limit, requests fail
  until the limit resets (00:00 UTC). No card is on the account.

A lobby's Durable Object is active (billed at 128 MB) for the whole match,
about 460 GB-s an hour, so duration allows roughly 25 match-hours a day; the
working is in docs/notes/stage-13-relay.md.
