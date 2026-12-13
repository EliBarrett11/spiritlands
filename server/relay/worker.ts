// Stage 13: the relay on Cloudflare: a Worker in front of one Durable Object per lobby.
//
//   POST /lobby          -> a new code: { code } (CORS for the allowed origins)
//   GET  /lobby/CODE     -> WebSocket upgrade, handed to the Durable Object idFromName(CODE)
//
// All the rules live in room.ts (RelayRoom); this file only moves sockets,
// messages and time into it.
//
// Why plain accept() WebSockets and not the Hibernation API: a running match
// needs a 10 Hz (20 Hz at 2x) timer for the turns, and the relay pings every
// socket every 2 s, so the object would never hibernate during a lobby or a
// match anyway; hibernation would only add the work of rebuilding the room
// from storage after each wake. The room lives in memory. While sockets are
// open a setInterval drives tick(); with nobody connected an alarm every 30 s
// keeps ticking (expiry, and keeping the object resident so a rejoin within
// the 10 minutes finds the match). A redeploy restarts the objects, which
// closes running lobbies: deploy between matches.

import { DurableObject } from 'cloudflare:workers';
import { RelayRoom, makeCode, originAllowed, validCode, type RelaySocket, type RoomDeps } from './room';

export interface Env {
  ROOMS: DurableObjectNamespace<RelayRoomObject>;
}

const TICK_MS = 50;
const EMPTY_ALARM_MS = 30_000;

function cryptoRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

function corsHeaders(origin: string | null): Record<string, string> {
  if (!originAllowed(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin!,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (url.pathname === '/lobby') {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
      if (request.method !== 'POST') return new Response('Use POST', { status: 405, headers: corsHeaders(origin) });
      if (!originAllowed(origin)) return new Response('Origin not allowed', { status: 403 });
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = makeCode(cryptoRandom);
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch(`https://room/create?code=${code}`, { method: 'POST' });
        if (res.status === 200) {
          return new Response(JSON.stringify({ code }), {
            headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
          });
        }
      }
      return new Response('No free lobby code, try again', { status: 503, headers: corsHeaders(origin) });
    }

    const m = /^\/lobby\/([A-Za-z0-9]+)$/.exec(url.pathname);
    if (m) {
      const code = m[1].toUpperCase();
      if (!validCode(code)) return new Response('No such lobby', { status: 404 });
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected a WebSocket', { status: 426 });
      }
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const fwd = new URL(request.url);
      fwd.searchParams.set('code', code);
      return stub.fetch(new Request(fwd.toString(), request));
    }

    if (url.pathname === '/') return new Response('Spiritlands relay\n');
    return new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;

/** One lobby. SQLite-backed class (free plan), but the room is kept in memory only. */
export class RelayRoomObject extends DurableObject<Env> {
  private room: RelayRoom | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private deps: RoomDeps = { now: () => Date.now(), random: cryptoRandom };

  private roomFor(code: string): RelayRoom {
    if (!this.room || this.room.isClosed()) this.room = new RelayRoom(code, this.deps);
    return this.room;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const code = url.searchParams.get('code') ?? '';
    if (!validCode(code)) return new Response('Bad code', { status: 400 });

    if (url.pathname === '/create') {
      const room = this.roomFor(code);
      if (!room.create()) return new Response('In use', { status: 409 });
      await this.ctx.storage.setAlarm(Date.now() + EMPTY_ALARM_MS);
      return new Response('Created', { status: 200 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const room = this.roomFor(code);
    const socket: RelaySocket = {
      send: (text) => server.send(text),
      close: (c, reason) => server.close(c, reason),
    };
    room.connect(socket, request.headers.get('Origin'));
    server.addEventListener('message', (e) => {
      room.message(socket, typeof e.data === 'string' ? e.data : '');
    });
    const gone = () => {
      room.close(socket);
      this.afterChange();
    };
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    this.afterChange();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async alarm(): Promise<void> {
    const room = this.room;
    if (!room) return;
    room.tick(Date.now());
    this.afterChange();
  }

  /** setInterval while sockets are open; an alarm every 30 s while the lobby is empty. */
  private afterChange(): void {
    const room = this.room;
    if (!room || room.isClosed()) {
      this.stopTimer();
      this.room = null;
      return;
    }
    if (room.socketCount() > 0) {
      this.timer ??= setInterval(() => {
        room.tick(Date.now());
        if (room.isClosed() || room.socketCount() === 0) this.afterChange();
      }, TICK_MS);
    } else {
      this.stopTimer();
      void this.ctx.storage.setAlarm(Date.now() + EMPTY_ALARM_MS);
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
