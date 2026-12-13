// Stage 13: the relay on Elliott's PC, for two browser tabs playing online
// without Cloudflare: `npm run relay:dev` (port 8787). The same RelayRoom as
// worker.ts, one per code, behind Node's http server and the `ws` package.
//
//   POST /lobby       -> { code }   (CORS for the allowed origins)
//   ws   /lobby/CODE  -> the lobby's room

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { RelayRoom, makeCode, originAllowed, validCode, type RelaySocket, type RoomDeps } from './room';

export interface DevRelay {
  port: number;
  rooms: Map<string, RelayRoom>;
  close(): Promise<void>;
}

const TICK_MS = 50;

function cors(res: ServerResponse, origin: string | undefined): void {
  if (!originAllowed(origin)) return;
  res.setHeader('Access-Control-Allow-Origin', origin!);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
}

/** Starts the dev relay; port 0 picks a free one. */
export function startDevRelay(port = 8787, log: (line: string) => void = () => {}): Promise<DevRelay> {
  const deps: RoomDeps = { now: () => Date.now(), random: () => randomInt(0x100000000) / 0x100000000 };
  const rooms = new Map<string, RelayRoom>();

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    cors(res, origin);
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/lobby' && req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (path === '/lobby' && req.method === 'POST') {
      if (!originAllowed(origin)) {
        res.writeHead(403).end('Origin not allowed');
        return;
      }
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = makeCode(deps.random);
        let room = rooms.get(code);
        if (!room || room.isClosed()) {
          room = new RelayRoom(code, deps);
          rooms.set(code, room);
        }
        if (room.create()) {
          log(`lobby ${code} created`);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code }));
          return;
        }
      }
      res.writeHead(503).end('No free lobby code, try again');
      return;
    }
    if (path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Spiritlands relay (dev)\n');
      return;
    }
    res.writeHead(404).end('Not found');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on('upgrade', (req, sock, head) => {
    const m = /^\/lobby\/([A-Za-z0-9]+)$/.exec((req.url ?? '').split('?')[0]);
    const code = m ? m[1].toUpperCase() : '';
    if (!validCode(code)) {
      sock.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, sock, head, (ws: WebSocket) => {
      let room = rooms.get(code);
      if (!room) {
        // not created: the room refuses the hello with 'noLobby'
        room = new RelayRoom(code, deps);
      }
      const socket: RelaySocket = {
        send: (text) => ws.send(text),
        close: (c, reason) => ws.close(c, reason),
      };
      const r = room;
      r.connect(socket, req.headers.origin);
      ws.on('message', (data, isBinary) => {
        r.message(socket, isBinary ? '' : data.toString());
      });
      ws.on('close', () => r.close(socket));
      ws.on('error', () => r.close(socket));
    });
  });

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      room.tick(now);
      if (room.isClosed()) {
        rooms.delete(code);
        log(`lobby ${code} closed`);
      }
    }
  }, TICK_MS);

  return new Promise((resolve) => {
    server.listen(port, () => {
      const address = server.address();
      const actual = typeof address === 'object' && address ? address.port : port;
      resolve({
        port: actual,
        rooms,
        close: () =>
          new Promise<void>((done) => {
            clearInterval(timer);
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            server.close(() => done());
          }),
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787);
  void startDevRelay(port, (line) => console.log(line)).then((r) => {
    console.log(`Spiritlands dev relay on ws://localhost:${r.port} (POST http://localhost:${r.port}/lobby)`);
  });
}
