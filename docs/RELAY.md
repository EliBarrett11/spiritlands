# The online relay (Cloudflare)

Online matches go through a small relay server: a Cloudflare Worker named
`spiritlands-relay` with one Durable Object per lobby. It runs on Cloudflare's
free plan (no card needed). The code is in `server/relay/`; the design is in
docs/notes/stage-13-relay.md.

For testing on one PC without Cloudflare, run `npm run relay:dev` (port 8787)
and open the game in two browser tabs; in dev the game uses
`ws://localhost:8787` unless `?relay=` says otherwise.

## Elliott's steps (once)

1. **Make a free Cloudflare account** at https://dash.cloudflare.com/sign-up
   (an email and a password; no card is needed for the free plan), then click
   the link in the verification email Cloudflare sends.
2. **Log wrangler in.** In a terminal in the repo folder run:

   ```
   npx wrangler login
   ```

   It opens a browser page asking to let Wrangler use your Cloudflare account:
   click **Allow**. The terminal then says it is logged in.
3. **Pick a workers.dev subdomain** (first deploy only). Run the deploy below.
   If it asks in the terminal to register a workers.dev subdomain, type a name
   (for example your username, letters, digits and dashes) and press Enter. If
   it instead says you need to set one up in the dashboard: open
   https://dash.cloudflare.com, click **Workers & Pages** in the left menu; on
   that page's right-hand side (Account details) find **Subdomain**, click
   **Change** (or **Set up**), type the name and confirm. Then run the deploy
   again.

## Deploying

```
npm run relay:deploy
```

It prints the address, `https://spiritlands-relay.<subdomain>.workers.dev`.
Put the WebSocket form of it into `.env.production` (committed; it isn't a
secret):

```
VITE_RELAY_URL=wss://spiritlands-relay.<subdomain>.workers.dev
```

then commit and push, so the GitHub Pages build of the game uses it. Check it
by opening the live game, Play online, Create lobby.

## After changing the relay

Run the tests (`npm run relay:test`, and `npm run relay:check` for the
server's types), then `npm run relay:deploy` again. The address stays the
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

Roughly 100,000 requests a day for the Worker and for Durable Objects (20
incoming WebSocket messages count as one request) and 13,000 GB-s of Durable
Object time a day: about 25 hours of 4-player matches a day. Details, and the
caveat that they were not re-checked online, in docs/notes/stage-13-relay.md.
