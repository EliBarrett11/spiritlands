// Stage 13: the local dev relay (server/relay/dev.ts) on a random port: create a lobby and join it.

import { afterAll, beforeAll, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, type RelayMessage } from '../../src/net/protocol';
import { startDevRelay, type DevRelay } from '../../server/relay/dev';

let relay: DevRelay;
beforeAll(async () => {
  relay = await startDevRelay(0);
});
afterAll(async () => {
  await relay.close();
});

it('POST /lobby makes a code and a ws client joins it as host', async () => {
  const origin = 'http://localhost:5173';
  const bad = await fetch(`http://127.0.0.1:${relay.port}/lobby`, { method: 'POST', headers: { Origin: 'https://evil.example' } });
  expect(bad.status).toBe(403);
  const res = await fetch(`http://127.0.0.1:${relay.port}/lobby`, { method: 'POST', headers: { Origin: origin } });
  expect(res.status).toBe(200);
  expect(res.headers.get('access-control-allow-origin')).toBe(origin);
  const { code } = (await res.json()) as { code: string };
  expect(code).toMatch(/^[A-Z2-9]{5}$/);

  const ws = new WebSocket(`ws://127.0.0.1:${relay.port}/lobby/${code}`, { headers: { Origin: origin } });
  const got: RelayMessage[] = [];
  await new Promise<void>((resolve, reject) => {
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', proto: PROTOCOL_VERSION, build: 'test', name: 'Ann' })));
    ws.on('message', (data) => {
      got.push(JSON.parse(data.toString()) as RelayMessage);
      if (got.some((m) => m.t === 'lobby')) resolve();
    });
  });
  ws.close();
  const welcome = got.find((m) => m.t === 'welcome');
  expect(welcome).toMatchObject({ slot: 0, code });
  const lobby = got.find((m) => m.t === 'lobby');
  expect(lobby && lobby.t === 'lobby' && lobby.lobby.host).toBe(0);
}, 10_000);
