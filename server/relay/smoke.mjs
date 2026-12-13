// Smoke test for a deployed relay: make a lobby, join it over WebSocket,
// expect `welcome` and a `lobby` view, then leave.
//   node server/relay/smoke.mjs https://spiritlands-relay.<sub>.workers.dev
import WebSocket from 'ws';

const base = (process.argv[2] || '').replace(/\/$/, '');
if (!base) {
  console.error('usage: node server/relay/smoke.mjs <relay https url>');
  process.exit(2);
}
const origin = 'https://elibarrett11.github.io';
const fail = (msg) => {
  console.error(`relay smoke test failed: ${msg}`);
  process.exit(1);
};

// A new workers.dev address can take a few minutes to get its certificate.
let res;
for (let attempt = 1; ; attempt++) {
  try {
    res = await fetch(`${base}/lobby`, { method: 'POST', headers: { Origin: origin } });
    break;
  } catch (e) {
    if (attempt >= 20) fail(`could not reach the relay: ${e.cause?.code ?? e}`);
    console.log(`not reachable yet (${e.cause?.code ?? e}), retrying in 15 s`);
    await new Promise((r) => setTimeout(r, 15000));
  }
}
if (!res.ok) fail(`POST /lobby answered ${res.status}`);
const { code } = await res.json();
if (typeof code !== 'string') fail('no lobby code');
console.log(`lobby ${code}`);

const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/lobby/${code}`, { headers: { Origin: origin } });
const seen = new Set();
let done = false;
const timer = setTimeout(() => fail(`timed out; saw ${[...seen].join(', ') || 'nothing'}`), 15000);
ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', proto: 1, build: 'smoke', name: 'Smoke test' })));
ws.on('message', (data) => {
  const m = JSON.parse(String(data));
  seen.add(m.t);
  if (m.t === 'refused') fail(`refused: ${m.reason}`);
  if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', id: m.id }));
  if (!done && seen.has('welcome') && seen.has('lobby')) {
    done = true;
    clearTimeout(timer);
    ws.send(JSON.stringify({ t: 'leave' }));
    console.log(`ok: ${[...seen].join(', ')}`);
    setTimeout(() => process.exit(0), 300);
  }
});
ws.on('error', (e) => fail(String(e)));
