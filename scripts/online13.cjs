// Stage 13 (online): the browser check (prompt Part 9) and the online screenshots (Part 10).
//
//   node scripts/online13.cjs [outDir] [only]
//
// Starts `npm run relay:dev` (RELAY_PORT, default 8787) and a vite dev server
// (PORT, default 5280; ?relay=ws://localhost:RELAY_PORT), then drives headless
// pages (SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG quality 90):
//   A creates a lobby, B joins by its invite link (asked for a name the first
//   time), A adds two AIs, both pick colours (Blue, Red, Yellow, Green), B is
//   ready, A starts; they play about 2 minutes of game time with orders from
//   each page (moves, a Lodge), and their checksums must match at every tick
//   both worked out. Then: B's socket drops (AI in control after 30 s), B
//   reloads (rejoin progress), a watcher sees the Yellow and Green tribes
//   close up, and a second pair of pages with ?debug=desync shows the desync
//   screen and saves a report. Stops only the processes it started.
// `only` (comma list): lobby, match, drop, rejoin, watch, desync (default all).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT ?? 5280);
const RELAY_PORT = Number(process.env.RELAY_PORT ?? 8787);
const out = process.argv[2] ?? 'docs/screenshots/stage-13/after';
const only = process.argv[3] ?? '';
const want = (n) => !only || only.split(',').includes(n);
const ROOT = path.join(__dirname, '..');
const RELAY = `ws://localhost:${RELAY_PORT}`;
const BASE = `http://localhost:${PORT}/spiritlands/`;
const results = {};
const kids = [];

function start(cmd, args, env, ready) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    kids.push(p);
    let done = false;
    const onData = (d) => {
      const t = d.toString();
      if (process.env.VERBOSE) process.stdout.write(`[${cmd}] ${t}`);
      if (!done && ready.test(t)) { done = true; resolve(p); }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('exit', (code) => { if (!done) reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`)); });
    setTimeout(() => { if (!done) reject(new Error(`${cmd} did not start`)); }, 120000);
  });
}

function stopAll() {
  for (const p of kids) {
    try { process.kill(-p.pid, 'SIGTERM'); } catch { /* gone */ }
  }
}

// An element shot by clip: locator.screenshot waits for 'stable', which never comes on a busy machine.
async function shotEl(p, sel, file, pad = 8) {
  const r = await p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; }, sel);
  if (!r) throw new Error(`no ${sel} for ${file}`);
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  await p.screenshot({ path: path.join(out, file), type: 'jpeg', quality: 90, timeout: 180000, clip: { x, y, width: Math.min(1280 - x, r.width + pad * 2), height: Math.min(800 - y, r.height + pad * 2) } });
  console.log(`wrote ${file}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  console.log('starting the relay and vite…');
  await start('npx', ['tsx', 'server/relay/dev.ts'], { PORT: String(RELAY_PORT) }, /listening|8787|relay/i);
  await start('npx', ['vite', '--port', String(PORT), '--strictPort'], {}, /Local:|ready in/i);
  // One browser per page: pages in one browser share its single (SwiftShader) GPU process, which then
  // runs flat out on one core and starves every page of frames.
  const browsers = [];
  const launch = async () => { const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); browsers.push(br); return br; };
  const pages = [];
  // Pages other than A run at Low quality (the machine is shared; A takes the main shots at High).
  const page = async (label, url, low = label !== 'A') => {
    const ctx = await (await launch()).newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, acceptDownloads: true });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
    if (low) await ctx.addInitScript(() => { try { if (!localStorage.getItem('spiritlands.client')) localStorage.setItem('spiritlands.client', JSON.stringify({ quality: 'low' })); } catch {} });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log(`[${label}] pageerror ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${label}] ${m.type()} ${m.text().slice(0, 300)}`); });
    await p.goto(`${BASE}${url}`);
    pages.push(p);
    return p;
  };
  const snap = async (p, name) => {
    const t0 = Date.now();
    await p.screenshot({ path: path.join(out, name), type: 'jpeg', quality: 90, timeout: 180000 });
    console.log(`wrote ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  };
  // DOM-level actions and interval polling: a SwiftShader page's animation frames can be seconds apart,
  // which stalls Playwright's frame-based actionability checks.
  const click = (p, sel) => p.evaluate((q) => { const e = document.querySelector(q); if (!e) throw new Error('no ' + q); e.click(); }, sel);
  const fill = (p, sel, v) => p.evaluate(([q, val]) => { const e = document.querySelector(q); e.focus(); e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, v]);
  const select = (p, sel, v) => p.evaluate(([q, val]) => { const e = document.querySelector(q); e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, v]);
  // Polled from here: Playwright's in-page waits sometimes never fire on a busy SwiftShader page.
  const until = async (p, fn, arg, timeout = 60000, what = 'condition') => {
    const t0 = Date.now();
    for (;;) {
      if (await p.evaluate(fn, arg).catch(() => false)) return;
      if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${what}`);
      await sleep(300);
    }
  };
  const visible = (p, sel, timeout = 180000) => until(p, (q) => { const e = document.querySelector(q); const r = e && e.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none'; }, sel, timeout, sel);
  const waitFn = (p, fn, arg, opts = {}) => until(p, fn, arg, Math.max(120000, opts.timeout ?? 0), String(fn).slice(0, 80));
  const waitTitle = (p) => waitFn(p, () => window.spirit && window.spirit.title && window.spirit.title.visible, null, { timeout: 240000 });
  // Before a match shot: let a page on this busy machine catch up (no "Catching up" banner), if it can.
  const settle = (p, ms = 60000) => until(p, () => { const lc = window.spirit.net.lc; return lc && !lc.replaying && !lc.catchingUp; }, null, ms, 'settle').catch(() => console.log('(page still catching up)'));
  // SwiftShader draws on the CPU: a page that only has to keep up with the match draws small,
  // and goes back to 1280x800 for its screenshots.
  const small = (p) => p.setViewportSize({ width: 480, height: 300 });
  const full = async (p) => { await p.setViewportSize({ width: 1280, height: 800 }); await sleep(1500); };
  const lcOf = (p, fn, arg) => p.evaluate(fn, arg);
  const tickOf = (p) => p.evaluate(() => window.spirit.net.lc ? window.spirit.net.lc.tick : -1);
  const waitTick = async (p, t, ms = 600000) => waitFn(p, (tt) => { const lc = window.spirit.net.lc; return lc && lc.tick >= tt && !lc.replaying; }, t, { timeout: ms, polling: 500 });

  try {
    if (only !== 'desync') {
    // ---- the lobby: A creates, B joins by the invite link
    const A = await page('A', `?relay=${RELAY}`);
    await waitTitle(A);
    await A.waitForTimeout(15000);
    await snap(A, 'online-title.jpg');
    await click(A, '[data-action=online]');
    await visible(A, '.po-panel');
    await fill(A, '.po-panel [data-field=name]', 'Elliott');
    await click(A, '[data-action=create]');
    await waitFn(A, () => window.spirit.net.session && window.spirit.net.session.view && window.spirit.net.session.slot === 0, null, { timeout: 30000 });
    const code = await A.evaluate(() => window.spirit.net.session.code);
    console.log('lobby code', code);
    const invite = await A.evaluate(() => window.spirit.lobbyScreen && document.querySelector('.lb-code-v').textContent);
    results.code = code;
    // A picks Blue from the colour picker.
    await click(A, '.lb-slot[data-slot="0"] .lb-sw');
    await click(A, '.lb-pick[data-colour="0"]');
    // B opens the invite link: asked for a name the first time.
    const B = await page('B', `?relay=${RELAY}&join=${code}`);
    await waitTitle(B);
    await visible(B, '.po-panel', 60000).catch(async (e) => {
      console.log('B state', JSON.stringify(await B.evaluate(() => ({ inLobby: window.spirit.title.inLobby, html: document.querySelector('.mu-title-screen')?.className, chain: (() => { let x = document.querySelector('.po-panel'), out = []; while (x) { const c = getComputedStyle(x); out.push(x.className + ':' + c.display + '/' + c.visibility + '/' + x.style.display); x = x.parentElement; } return out; })(), n: document.querySelectorAll('.po-panel').length, op: String(document.querySelector('.po-panel').offsetParent && document.querySelector('.po-panel').offsetParent.className), rect: JSON.stringify(document.querySelector('.po-panel').getBoundingClientRect()), vis: document.visibilityState, focus: document.hasFocus(), search: location.search }))));
      throw e;
    });
    await fill(B, '.po-panel [data-field=name]', 'Robin');
    await click(B, '[data-action=join]');
    await waitFn(B, () => window.spirit.net.session && window.spirit.net.session.slot === 1 && window.spirit.net.session.view, null, { timeout: 30000 });
    // B picks Red; A sets slots 3 and 4 to AI (Normal, Hard) in Yellow and Green, through the type selects and the picker.
    await click(B, '.lb-slot[data-slot="1"] .lb-sw');
    await click(B, '.lb-pick[data-colour="1"]');
    await select(A, '.lb-slot[data-slot="2"] select', 'ai1');
    await A.waitForTimeout(400);
    await select(A, '.lb-slot[data-slot="3"] select', 'ai2');
    await A.waitForTimeout(400);
    await click(A, '.lb-slot[data-slot="2"] .lb-sw');
    await click(A, '.lb-pick[data-colour="2"]');
    await A.waitForTimeout(400);
    await click(A, '.lb-slot[data-slot="3"] .lb-sw');
    await click(A, '.lb-pick[data-colour="3"]');
    await A.waitForTimeout(400);
    await A.evaluate(() => window.spirit.lobbyScreen.el.querySelector('.lb-world input').focus());
    await fill(A, '.lb-world input', '4242');
    await A.waitForTimeout(600);
    await B.evaluate(() => { const i = document.querySelector('.lb-chat input'); i.value = 'Ready when you are!'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
    await A.evaluate(() => { const i = document.querySelector('.lb-chat input'); i.value = 'Good luck, have fun'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
    await B.waitForTimeout(800);
    await click(B, '.lb-slot[data-slot="1"] .lb-ready');
    await waitFn(A, () => { const v = window.spirit.net.session.view; return v.slots[1].ready && v.slots.every((s, k) => s.colour === [0, 1, 2, 3][k]); }, null, { timeout: 20000 });
    results.lobby = await A.evaluate(() => window.spirit.net.session.view.slots.map((s) => `${s.kind}:${s.name}:${s.colour}:${s.ready}:${s.ping}`));
    console.log('lobby', results.lobby.join(' | '));
    await A.waitForTimeout(4000); // pings and the preview globe
    await click(A, '[data-action=copy-link]');
    await A.waitForTimeout(300);
    results.clipboard = await A.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    console.log('invite link copied:', results.clipboard);
    await snap(A, 'online-lobby.jpg');
    await shotEl(A, '.lb-head', 'online-invite-code.jpg');
    await snap(B, 'online-lobby-friend.jpg');

    // ---- start: the countdown, then the match
    await click(A, '.lb-foot [data-action=start]');
    await visible(B, '.lb-count', 10000).then(() => console.log('countdown seen on B')).catch(() => console.log('(countdown not caught on B)'));
    await waitFn(A, () => window.spirit.net.lc && window.spirit.net.lc.tick > 5, null, { timeout: 120000 });
    await waitFn(B, () => window.spirit.net.lc && window.spirit.net.lc.tick > 5, null, { timeout: 120000 });
    const tribes = await A.evaluate(() => window.spirit.net.lc.start.tribes.map((t) => `${t.slot}:${t.colour}:${t.ai}:${t.name}`));
    console.log('tribes', tribes.join(' | '), 'mine A', await A.evaluate(() => window.spirit.net.lc.myTribe), 'B', await B.evaluate(() => window.spirit.net.lc.myTribe));
    results.tribes = tribes;

    // ---- play: orders from each page for about 2 minutes of game time (1,200 ticks at 1x)
    await small(A);
    await small(B);
    const orders = [];
    const t0 = Date.now();
    let next = 0;
    const done = new Set();
    while (true) {
      const ta = await tickOf(A);
      if (ta >= 1200 || Date.now() - t0 > 12 * 60000) break;
      if (ta >= next) {
        // An order is refused while a page catches up: try again next second (each page once per 100 ticks).
        for (const [p, who] of [[A, 'A'], [B, 'B']]) {
          if (done.has(`${who}${next}`)) continue;
          const what = next % 300 === 100 ? 'build' : 'move';
          const c = await p.evaluate((w) => window.spirit.net.order(w), what);
          if (c) { orders.push(`${who}@${ta}:${c.type}`); done.add(`${who}${next}`); }
        }
        if ((done.has(`A${next}`) && done.has(`B${next}`)) || ta >= next + 90) next += 100;
      }
      await sleep(1000);
    }
    console.log(`played to tick ${await tickOf(A)} / ${await tickOf(B)} in ${((Date.now() - t0) / 1000).toFixed(0)} s; orders: ${orders.join(' ')}`);
    results.orders = orders;
    await full(A);
    await full(B);
    await settle(A);
    await snap(A, 'online-match-a.jpg');
    await settle(B);
    await snap(B, 'online-match-b.jpg');
    // Checksums at the same ticks from both pages.
    const sumsA = await A.evaluate(() => window.spirit.net.lc.sums.map((s) => [s.tick, s.sum]));
    const sumsB = await B.evaluate(() => window.spirit.net.lc.sums.map((s) => [s.tick, s.sum]));
    const mapB = new Map(sumsB);
    let same = 0, diff = 0, firstDiff = -1;
    for (const [t, s] of sumsA) {
      if (!mapB.has(t)) continue;
      if (mapB.get(t) === s) same++;
      else { diff++; if (firstDiff < 0) firstDiff = t; }
    }
    results.checksums = { compared: same + diff, same, diff, firstDiff, lastTick: Math.min(sumsA.at(-1)[0], sumsB.at(-1)[0]) };
    console.log('checksums', JSON.stringify(results.checksums));
    results.latencyA = await A.evaluate(() => window.spirit.net.latency());
    results.latencyB = await B.evaluate(() => window.spirit.net.latency());
    results.netA = await A.evaluate(() => { const lc = window.spirit.net.lc; return { hitches: lc.hitches, uneven: lc.unevenMs(), buffer: lc.buffer, maxBehind: lc.maxBehind, desync: !!lc.desync }; });
    console.log('latency A', JSON.stringify(results.latencyA), 'B', JSON.stringify(results.latencyB), 'net A', JSON.stringify(results.netA));
    // The 4-tribe match with the players panel, close to our village; the chat over the minimap.
    await A.evaluate(() => { window.spirit.goHome(); window.spirit.controls.targetDist = 70; });
    await B.evaluate(() => { const i = document.querySelector('.mc-in'); window.spirit.net.matchChat.open(); i.value = 'gg so far'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); });
    await A.waitForTimeout(4000);
    await settle(A);
    await snap(A, 'online-4tribe-players.jpg');

    // ---- B drops: after 30 s the AI takes its tribe ("AI in control")
    if (want('drop') || want('rejoin')) {
      await B.evaluate(() => window.spirit.net.drop(true));
      console.log('B dropped at tick', await tickOf(A));
      await waitFn(A, () => window.spirit.net.lc.status[1] === 'dropped', null, { timeout: 30000 });
      await A.waitForTimeout(1500);
      await snap(A, 'online-dropped.jpg');
      await waitFn(A, () => window.spirit.net.lc.status[1] === 'ai', null, { timeout: 60000, polling: 1000 });
      console.log('AI in control of B at tick', await tickOf(A));
      await A.waitForTimeout(2000);
      await settle(A);
      await snap(A, 'online-ai-in-control.jpg');
    }

    // ---- B reloads: rejoins its slot, replays the match ("Rejoining… 64%"), takes its tribe back
    if (want('rejoin')) {
      const atReload = await tickOf(A);
      const r0 = Date.now();
      await B.reload();
      await waitFn(B, () => window.spirit && window.spirit.net && window.spirit.net.lc && window.spirit.net.lc.replaying, null, { timeout: 240000, polling: 50 }).catch(() => console.log('no replay seen'));
      await waitFn(B, () => { const lc = window.spirit.net.lc; return lc && lc.progress > 0.3; }, null, { timeout: 120000, polling: 50 }).catch(() => {});
      await snap(B, 'online-rejoin.jpg');
      await small(B);
      await small(A);
      await waitFn(B, () => { const lc = window.spirit.net.lc; return lc && !lc.replaying && lc.myStatus === 'playing'; }, null, { timeout: 600000, polling: 250 });
      results.rejoin = { atTick: atReload, seconds: (Date.now() - r0) / 1000, replay: await B.evaluate(() => { const lc = window.spirit.net.lc; return { ms: Math.round(lc.replayMs), ticks: lc.replayTicks }; }) };
      console.log('rejoin', JSON.stringify(results.rejoin));
      await waitTick(B, (await tickOf(A)) + 50);
      await full(B);
      await settle(B);
      await snap(B, 'online-rejoined.jpg');
      const sa = await A.evaluate(() => window.spirit.net.lc.sums.map((s) => [s.tick, s.sum]));
      const sb = await B.evaluate(() => window.spirit.net.lc.sums.map((s) => [s.tick, s.sum]));
      const mb = new Map(sb);
      let ok = 0, bad = 0;
      for (const [t, s] of sa) if (mb.has(t)) { if (mb.get(t) === s) ok++; else bad++; }
      results.afterRejoin = { compared: ok + bad, bad };
      console.log('checksums after the rejoin', JSON.stringify(results.afterRejoin));
      await small(A);
      await small(B);
    }

    // ---- a watcher: the map revealed; the Yellow and Green tribes close up
    if (want('watch')) {
      const C = await page('C', `?relay=${RELAY}`);
      await waitTitle(C);
      await C.evaluate((c) => window.spirit.net.joinLobby(c, 'Watcher', true), code);
      await small(C);
      await waitFn(C, () => { const lc = window.spirit.net.lc; return lc && !lc.replaying && lc.tick > 100; }, null, { timeout: 240000, polling: 500 });
      await full(C);
      results.watcher = await C.evaluate(() => ({ myTribe: window.spirit.net.lc.myTribe, canCommand: window.spirit.net.lc.canCommand }));
      await C.waitForTimeout(3000);
      await settle(C);
      await snap(C, 'online-watching.jpg');
      for (const [tribe, name] of [[2, 'online-yellow-close.jpg'], [3, 'online-green-close.jpg']]) {
        await C.evaluate((t) => {
          const S = window.spirit, m = S.match;
          const e = m.entities.list.find((x) => x.kind === 3 && x.tribe === t && !x.dead) || m.entities.list.find((x) => x.tribe === t && !x.dead); // the tribe's Spirit Circle
          const d = S.entityView.dirOf(m, e, 1, S.camera.position.clone());
          S.controls.lookAtDirection(d);
          S.controls.dist = S.controls.targetDist = 26;
        }, tribe);
        await C.waitForTimeout(3000);
        await settle(C);
        await snap(C, name);
      }
      await C.context().browser().close();
    }

    // The first match's pages go before the desync lobby: every software-rendered page
    // costs CPU, and a page starved for 10 s is dropped by the relay as silent.
    await A.context().browser().close();
    await B.context().browser().close();
    } // (only=desync skips the first lobby)
    // ---- a desync: a second lobby whose host knocks hp off a Kin at tick 200 on its own client
    if (want('desync')) {
      const D = await page('D', `?relay=${RELAY}&debug=desync&desyncAt=200`);
      const E = await page('E', `?relay=${RELAY}`);
      await waitTitle(D);
      await waitTitle(E);
      await D.evaluate(() => window.spirit.net.openOnline());
      await fill(D, '.po-panel [data-field=name]', 'Elliott');
      await click(D, '[data-action=create]');
      await waitFn(D, () => window.spirit.net.session && window.spirit.net.session.view, null, { timeout: 30000 });
      const code2 = await D.evaluate(() => window.spirit.net.session.code);
      await E.evaluate((c) => window.spirit.net.joinLobby(c, 'Robin', false), code2);
      await waitFn(E, () => window.spirit.net.session && window.spirit.net.session.slot === 1, null, { timeout: 30000 });
      await click(E, '.lb-slot[data-slot="1"] .lb-ready');
      await waitFn(D, () => window.spirit.net.session.view.slots[1].ready, null, { timeout: 20000 });
      // The countdown lasts 3 s and a full-page shot takes longer than that here, so this one is
      // staged: the same lobby screen, its countdown shown by hand before the real Start.
      // (held for the shot: the lobby's ping updates would otherwise clear it)
      await D.evaluate(() => { const L = window.spirit.lobbyScreen; L.countdown(3); window.__cd = L.countdown; L.countdown = () => {}; });
      await D.waitForTimeout(1500);
      await snap(D, 'online-countdown.jpg');
      await D.evaluate(() => { const L = window.spirit.lobbyScreen; L.countdown = window.__cd; L.countdown(0); });
      await click(D, '.lb-foot [data-action=start]');
      await visible(D, '.net-desync', 240000);
      const text = await D.evaluate(() => document.querySelector('.nd-t').textContent);
      results.desync = { text, at: await D.evaluate(() => window.spirit.net.lc.desync.tick), sections: await D.evaluate(() => window.spirit.net.lc.desyncSections()) };
      console.log('desync', JSON.stringify(results.desync));
      await snap(D, 'online-desync.jpg');
      const [dl] = await Promise.all([D.waitForEvent('download', { timeout: 120000 }), click(D, '[data-action=save-report]')]);
      const file = path.join(require('os').tmpdir(), dl.suggestedFilename());
      await dl.saveAs(file);
      const rep = JSON.parse(fs.readFileSync(file, 'utf8'));
      results.report = { name: dl.suggestedFilename(), bytes: fs.statSync(file).size, format: rep.format, desyncTick: rep.desync && rep.desync.tick, sections: rep.desyncSections, firstMismatch: rep.resim && rep.resim.firstMismatch };
      console.log('report', JSON.stringify(results.report));
      await D.waitForTimeout(500);
      await snap(D, 'online-desync-saved.jpg');
      // Back to lobby brings both back.
      await click(E, '.net-desync [data-action=lobby]');
      await waitFn(D, () => window.spirit.net.session.phase === 'lobby' && window.spirit.title.visible, null, { timeout: 20000 });
      results.backToLobby = true;
      console.log('back in the lobby after the desync');
    }
    fs.writeFileSync(path.join(out, 'online13-results.json'), JSON.stringify(results, null, 2));
  } catch (e) {
    console.log('FAILED', e && e.stack || e);
    process.exitCode = 1;
    for (const [k, p] of pages.entries()) await p.screenshot({ path: path.join(out, `fail-${k}.jpg`), type: 'jpeg', quality: 70 }).catch(() => {});
  } finally {
    console.log(JSON.stringify(results));
    for (const br of browsers) await br.close().catch(() => {});
    stopAll();
  }
})();
