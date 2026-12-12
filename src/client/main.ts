const params = new URLSearchParams(location.search);
const app = document.getElementById('app')!;

if (params.get('debug') === 'sprites') {
  import('./spriteDebug').then((m) => m.startSpriteDebug(app));
} else if (params.get('debug') === 'proxies') {
  // Stage 11c: the Shapes proxies against their pictures.
  import('./proxyDebug').then((m) => m.startProxyDebug(app));
} else if (params.get('debug') === 'shapes6') {
  // 11e(C): the v6 four-view buildings on a turntable, and the turning check.
  import('./proxy/turntable6').then((m) => m.startTurntable6(app));
} else if (params.get('debug') === 'textures') {
  import('./model/texturesDebug').then((m) => m.startTexturesDebug(app)); // 11g(T): the v7 building textures
} else if (params.get('debug') === 'model') {
  import('./model/modelDebug').then((m) => m.startModelDebug(app)); // 11g(M): the Modelled Lodge beside the painted one
} else {
  import('./game').then((m) => m.startGame(app)).catch((err) => {
    console.error(err);
    app.innerHTML = `<pre style="color:#f88;padding:16px">Spiritlands failed to start:\n${String(err?.stack ?? err)}</pre>`;
  });
}
