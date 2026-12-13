// The staging helpers for the game screenshot scripts (scripts/game11g.cjs,
// scripts/shots11g.cjs, scripts/shots11h.cjs): open(b, dsf, seed, extra) loads
// the game at a seed, pauses it (never unpaused: ticks are advanced by hand
// with advance(p, ticks)) and installs window.T, the staging helpers built on
// the sim's own functions (spawn, lodge, launch, look, frameOn, sun, quiet).
// 11h(H): split out of scripts/shots11f.cjs (its scenes went with the Shapes look).
//
// PORT: the dev server's port (default 5173). EXTRA: appended to the game URL.
// SEED: the map (default 42).
const PORT = process.env.PORT ?? 5173;
const EXTRA = process.env.EXTRA ?? '';
const SEED = Number(process.env.SEED ?? 42);

async function open(b, dsf = 2, seed = SEED, extra = EXTRA) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: dsf });
  p.on('pageerror', (e) => console.log('pageerror ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' || /^dbg/.test(m.text())) console.log('console', m.text()); });
  await p.goto(`http://localhost:${PORT}/spiritlands/?seed=${seed}${extra}`);
  await p.waitForFunction(() => window.spirit && window.spirit.match, null, { timeout: 180000 });
  await p.waitForTimeout(4500);
  await p.evaluate(async () => {
    const S = window.spirit;
    S.paused = true;
    for (const d of document.querySelectorAll('div')) if (d.textContent.startsWith('fps') && d.style.position === 'fixed') d.style.display = 'none';
    const kin = await import('/spiritlands/src/sim/kin.ts');
    const lodges = await import('/spiritlands/src/sim/lodges.ts');
    const graph = await import('/spiritlands/src/sim/graph.ts');
    const ent = await import('/spiritlands/src/sim/entities.ts');
    const spirit = await import('/spiritlands/src/sim/spirit.ts');
    const combat = await import('/spiritlands/src/sim/combat.ts'); // 11h(H): towerArrived
    const m = S.match, n = m.planet.n;
    const loc = (u) => { const g = m.graph.g0[u], f = Math.floor(g / (n * n)), r = g - f * n * n; return { face: f, i: r % n, j: Math.floor(r / n) }; };
    // Free dry nodes `a`..`z` steps from `from`.
    const open = (from, a, z) => { const o = []; graph.bfs(m.graph, from, z, (u, d) => { if (m.heights[m.graph.g0[u]] <= 0) return false; if (d >= a && !m.blocked[u]) o.push(u); return true; }); return o; };
    // The same, with no tree within 4 steps.
    const clear = (from, a, z) => {
      const trees = new Set(); for (const e of m.entities.list) if (e.kind === ent.KIND_TREE) trees.add(e.node);
      return open(from, a, z).filter((u) => { let ok = true; graph.bfs(m.graph, u, 4, (v) => { if (trees.has(v)) ok = false; return ok; }); return ok; });
    };
    window.T = {
      m, kin, lodges, ent, spirit, combat, graph, loc, open, clear,
      spawn: (tribe, u, role) => kin.spawnKinAt(m, tribe, u, role),
      // A finished building of `btype` `a`..`z` steps from `from`, at the first
      // valid spot (trying each facing given; clear spots first), or null.
      lodge(tribe, from, a, z, btype, facings = [0]) {
        for (const list of [clear(from, a, z), open(from, a, z)]) {
          for (const u of list) {
            const g = loc(u);
            for (const f of facings) {
              if (lodges.checkLodgeSpot(m, g.face, g.i, g.j, f, btype) === lodges.SPOT_OK) return lodges.createLodge(m, m.tribes[tribe], g.face, g.i, g.j, true, f, btype);
            }
          }
        }
        return null;
      },
      // A Dock or Balloon Lodge launches one vehicle on the next tick (as if its build had just finished).
      launch(l) { l.queue = 1; l.trainTimer = 1; },
      cmd(player, c) { S.queue.push({ ...c, tick: m.tick + 2, player }); },
      // Points the camera at node `u` at midday, `dist` away, turned `heading` radians, at the 40° tilt limit.
      look(u, dist, heading = 0, pitch = 40) {
        const dir = S.view.dirOf(loc(u));
        S.controls.lookAtDirection(dir);
        S.setSunsetAt(dir.clone().normalize(), 0.95);
        S.controls.dist = S.controls.targetDist = dist; S.controls.heading = heading;
        // The pitch normally follows the zoom (40° only fully zoomed in);
        // GlobeCamera.tilt reads this.pitchDeg, so pin it on the instance.
        Object.defineProperty(S.controls, 'pitchDeg', { get: () => pitch, configurable: true });
        window.T.lookDir = dir.clone().normalize();
      },
      // The camera heading that looks along the ground from node `a` toward node `b`.
      headingFrom(a, b) {
        const da = S.view.dirOf(loc(a)).clone().normalize(), db = S.view.dirOf(loc(b)).clone().normalize();
        const up = da;
        let north = new da.constructor(0, 1, 0).addScaledVector(up, -up.y);
        if (north.lengthSq() < 1e-6) north = new da.constructor(1, 0, 0).addScaledVector(up, -up.x);
        north.normalize();
        const east = new da.constructor().crossVectors(north, up);
        const t = db.sub(da);
        return Math.atan2(t.dot(east), t.dot(north));
      },
      // The node to look at, turned `heading`, so `nodes` sit in the middle of
      // the view, a little toward the camera (the HUD covers the bottom), then
      // `away` cells further from the camera (a tall building's roof rises up the screen).
      frameOn(nodes, heading, away = 0, toward = 0.12) {
        const V = S.view.dirOf(loc(nodes[0])).constructor;
        const dirs = nodes.map((u) => S.view.dirOf(loc(u)).clone().normalize());
        const up = dirs.reduce((a, d) => a.add(d), new V()).normalize();
        let north = new V(0, 1, 0).addScaledVector(up, -up.y);
        if (north.lengthSq() < 1e-6) north = new V(1, 0, 0).addScaledVector(up, -up.x);
        north.normalize();
        const east = new V().crossVectors(north, up);
        const fwd = north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading));
        const side = new V().crossVectors(fwd, up);
        const fs = dirs.map((d) => d.dot(fwd)), ls = dirs.map((d) => d.dot(side));
        const fmin = Math.min(...fs), fmax = Math.max(...fs), lmin = Math.min(...ls), lmax = Math.max(...ls);
        let cell = 0; graph.bfs(m.graph, nodes[0], 1, (u, d) => { if (d === 1 && !cell) cell = dirs[0].distanceTo(S.view.dirOf(loc(u)).clone().normalize()); return true; });
        const want = up.clone().addScaledVector(fwd, (fmin + fmax) / 2 - toward * (fmax - fmin) + away * cell).addScaledVector(side, (lmin + lmax) / 2).normalize();
        let best = nodes[0], bd = -2;
        graph.bfs(m.graph, nodes[0], 40, (u) => { const d = S.view.dirOf(loc(u)).clone().normalize().dot(want); if (d > bd) { bd = d; best = u; } return true; });
        return best;
      },
      sun(height) { S.setSunsetAt(window.T.lookDir, height); },
      quiet() { if (S.rivalAI) S.rivalAI.think = () => []; S.alerts && (S.alerts.show = () => {}); },
    };
  });
  return p;
}

async function advance(p, ticks, chunk = 10) {
  for (let t = 0; t < ticks; t += chunk) {
    await p.evaluate((c) => { for (let k = 0; k < c; k++) window.spirit.advance(1); }, Math.min(chunk, ticks - t));
  }
}

module.exports = { open, advance };
