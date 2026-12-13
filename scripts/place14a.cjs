// Stage 14a (placement client): the build ghost with snapping and its
// reasons, the land borders in Build mode, a Dock snapping on three coasts,
// and a trodden path network after 8 buildings. A paused game (never
// unpaused: ticks are stepped by hand), staged with the sim's own functions
// (scripts/stage.cjs). SwiftShader, 1280x800 at deviceScaleFactor 2, JPEG
// quality 90.
//
//   npx vite --port 5347 &
//   PORT=5347 node scripts/place14a.cjs docs/screenshots/stage-14a/work-placement [scene...]
//
// Scenes: ghost-snap, ghost-reason, ghost-outside, borders, borders-enemy,
// dock-1, dock-2, dock-3, paths, paths-close.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { open, advance } = require('./stage.cjs');

const [out, ...want] = process.argv.slice(2);
const DEG = Math.PI / 180;

/** Installs window.P: helpers for the placement scenes (on top of window.T). */
async function helpers(p) {
  await p.evaluate(async () => {
    const T = window.T, S = window.spirit, m = T.m, n = m.planet.n;
    const api = await import('/spiritlands/src/client/placementApi.ts');
    const g0 = (f, i, j) => m.graph.topo.uniqueOf[(f * n + j) * n + i];
    const h = (u) => m.heights[m.graph.g0[u]];
    window.P = {
      api,
      // Points the build tool at node u (as if the mouse were there) and returns what the ghost does.
      hover(u, type) {
        S.build.set(type);
        const g = T.loc(u);
        S.build.hoverAt({ face: g.face, i: g.i, j: g.j });
        S.build.check(m, true);
        return { snap: S.build.snap, reason: S.build.reason, hover: g };
      },
      // Coastal land points `a`..`z` steps from home: dry with water within 2 steps.
      // (bfs must not nest: collect first, then look round each.)
      around(from, a, z) {
        const out = [];
        T.graph.bfs(m.graph, from, z, (u, d) => { if (d >= a) out.push(u); return true; });
        return out;
      },
      coast(a, z) {
        return window.P.around(m.tribes[0].homeNode, a, z).filter((u) => h(u) > 0 && window.P.around(u, 0, 2).some((v) => h(v) <= 0));
      },
      g0,
    };
  });
}

async function shot(p, name) {
  await p.waitForTimeout(2500);
  await p.screenshot({ path: path.join(out, `${name}.jpg`), type: 'jpeg', quality: 90, timeout: 180000 });
  console.log('wrote', name);
}

/** Our home with a few finished Lodges round it (tribe 0), the AIs quiet. */
async function home(b, extra = '') {
  const p = await open(b, 2, 42, `&debug=stages${extra}`);
  await p.waitForFunction(() => window.spirit.models && window.spirit.models.view.ready, null, { timeout: 120000 });
  await helpers(p);
  return p;
}

const SCENES = {
  /** The hovered spot touches a Lodge's walkway: the ghost slides to the nearest good spot; the mouse mark stays. */
  async 'ghost-snap'(b) {
    const p = await home(b);
    const r = await p.evaluate(() => {
      const T = window.T, m = T.m, hm = m.tribes[0].homeNode;
      const L = T.lodge(0, hm, 6, 9, 0, [0, 1, 2, 3]);
      // A spot right beside it (inside its walkway), so the ghost must slide.
      let best = null;
      for (const u of window.P.around(L.door, 2, 3)) {
        const s = window.P.hover(u, 'lodge');
        if (s.snap && s.snap.moved && s.snap.reason === 0) { best = u; break; }
      }
      if (best !== null) window.P.hover(best, 'lodge');
      const sn = window.spirit.build.snap;
      const sNode = sn ? window.P.g0(sn.face, sn.i, sn.j) : L.node;
      T.look(T.frameOn([L.node, sNode, best ?? L.node], 0.3, -3, 0.1), 30, 0.3, 50);
      return { best, snap: window.spirit.build.snap };
    });
    console.log('ghost-snap', JSON.stringify(r));
    await advance(p, 2, 1);
    await shot(p, 'ghost-snap');
    await p.close();
  },
  /** Over the Spirit Circle: nothing within 2 points fits; red cells and the reason. */
  async 'ghost-reason'(b) {
    const p = await home(b);
    const r = await p.evaluate(() => {
      const T = window.T, m = T.m;
      // A spot in the shallows by home, where nothing within 2 points fits: red cells and the reason.
      const hgt = (v) => m.heights[m.graph.g0[v]];
      let u = m.tribes[0].homeNode;
      for (const v of window.P.around(m.tribes[0].homeNode, 4, 12)) {
        if (hgt(v) > 0) continue;
        if (window.P.hover(v, 'spear_lodge').reason !== 0) { u = v; break; }
      }
      const s = window.P.hover(u, 'spear_lodge');
      T.look(T.frameOn([u], 0.2, -3, 0.1), 26, 0.2, 50);
      return { u, reason: s.reason, snap: s.snap };
    });
    console.log('ghost-reason', JSON.stringify(r));
    await advance(p, 2, 1);
    await shot(p, 'ghost-reason');
    await p.close();
  },
  /** Far from home: "Outside your land". */
  async 'ghost-outside'(b) {
    const p = await home(b);
    const r = await p.evaluate(() => {
      const T = window.T, m = T.m, hm = m.tribes[0].homeNode;
      let u = null;
      for (const v of T.clear(hm, 16, 24)) { if (window.P.hover(v, 'lodge').reason === 10) { u = v; break; } }
      const s = window.P.hover(u, 'lodge');
      T.look(T.frameOn([u], 0.0, -4, 0.2), 36, 0.0, 55);
      return { u, reason: s.reason };
    });
    console.log('ghost-outside', JSON.stringify(r));
    await advance(p, 2, 1);
    await shot(p, 'ghost-outside');
    await p.close();
  },
  /** Build mode: our land (soft edge, faint tint), grown by a few buildings and a tower outpost. */
  async borders(b) {
    const p = await home(b);
    const r = await p.evaluate(() => {
      const T = window.T, m = T.m, hm = m.tribes[0].homeNode;
      const made = [];
      for (const [a, z] of [[6, 9], [7, 11], [8, 12], [9, 12]]) { const L = T.lodge(0, hm, a, z, 0, [0, 1, 2, 3]); if (L) made.push(L.node); }
      const tw = T.lodge(0, hm, 20, 24, 5, [0, 1, 2, 3]);
      window.spirit.build.set('lodge');
      window.spirit.build.hoverAt(null);
      T.look(T.frameOn([hm, ...(tw ? [tw.node] : [])], 0, -2, 0.15), 46, 0, 60);
      return { made: made.length, tower: !!tw };
    });
    console.log('borders', JSON.stringify(r));
    await advance(p, 2, 1);
    await shot(p, 'borders');
    await p.close();
  },
  /** Another tribe's land next to ours (fog off): their colour, hatched; ghost on it names the clan. */
  async 'borders-enemy'(b) {
    const p = await home(b, '&ais=1&fog=off');
    const r = await p.evaluate(() => {
      const T = window.T, m = T.m, hm = m.tribes[0].homeNode;
      T.quiet();
      // A Lookout Tower of tribe 1 just past our land, and one of their Lodges by it.
      const tw = T.lodge(1, hm, 22, 25, 5, [0, 1, 2, 3]);
      if (tw) T.lodge(1, tw.node, 4, 7, 0, [0, 1, 2, 3]);
      let u = null;
      if (tw) for (const v of T.open(tw.node, 3, 8)) { if (window.P.hover(v, 'lodge').reason === 11) { u = v; break; } }
      if (u !== null) window.P.hover(u, 'lodge');
      T.look(T.frameOn([u ?? hm, tw ? tw.node : hm], 0, -3, 0.15), 50, 0, 58);
      return { tower: !!tw, reason: window.spirit.build.reason, enemy: window.spirit.build.enemy };
    });
    console.log('borders-enemy', JSON.stringify(r));
    await advance(p, 2, 1);
    await shot(p, 'borders-enemy');
    await p.close();
  },
  /** Trodden paths after 8 buildings round home (finished), at the default camera and close up. */
  async paths(b) {
    const p = await home(b);
    const r = await p.evaluate(() => {
      const T = window.T, m = T.m, hm = m.tribes[0].homeNode;
      const types = [0, 0, 1, 0, 2, 0, 5, 0];
      const made = [];
      for (const bt of types) {
        let L = null;
        for (const [a, z] of [[5, 9], [7, 11], [9, 12]]) { L = T.lodge(0, hm, a, z, bt, [0, 1, 2, 3]); if (L) break; }
        if (L) made.push(L.node);
      }
      window.T.pathNodes = made;
      T.look(T.frameOn([hm, ...made], 0, 0, 0.12), 55, 0, 58);
      return { made: made.length };
    });
    console.log('paths', JSON.stringify(r));
    await advance(p, 4, 1);
    await shot(p, 'paths');
    await p.evaluate(() => { const T = window.T; T.look(T.frameOn([T.m.tribes[0].homeNode, ...T.pathNodes.slice(0, 3)], 0.5, 0, 0.1), 26, 0.5, 45); });
    await shot(p, 'paths-close');
    await p.close();
  },
};

// A Dock on three coasts: the ghost (Dock tool) hovered on land near the shore, in three directions from home.
for (const k of [1, 2, 3]) {
  SCENES[`dock-${k}`] = async (b) => {
    const p = await home(b);
    const r = await p.evaluate((k) => {
      const T = window.T, m = T.m, hm = m.tribes[0].homeNode, S = window.spirit;
      const pts = window.P.coast(3, 11);
      // Spread round home: the k-th of three angle bands that has a coast point the Dock snaps onto.
      const hd = S.view.dirOf(T.loc(hm)).clone().normalize();
      const found = [];
      for (const u of pts) {
        const s = window.P.hover(u, 'dock');
        if (s.reason !== 0) continue;
        const d = S.view.dirOf(T.loc(u)).clone().normalize().sub(hd);
        const ang = Math.atan2(d.y, d.x);
        if (found.every((f) => Math.abs(Math.atan2(Math.sin(f.ang - ang), Math.cos(f.ang - ang))) > 1.2)) found.push({ u, ang });
        if (found.length >= 3) break;
      }
      const f = found[k - 1] ?? found[0];
      if (!f) return { found: 0 };
      const s = window.P.hover(f.u, 'dock');
      T.look(T.frameOn([f.u], 0.2 * k, -3, 0.1), 28, 0.2 * k, 50);
      return { found: found.length, u: f.u, snap: s.snap };
    }, k);
    console.log(`dock-${k}`, JSON.stringify(r));
    await advance(p, 2, 1);
    await shot(p, `dock-${k}`);
    await p.close();
  };
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const [name, fn] of Object.entries(SCENES)) {
    if (want.length && !want.includes(name)) continue;
    try { await fn(b); } catch (e) { console.log('scene failed', name, e.message); }
  }
  await b.close();
})();
void DEG;
