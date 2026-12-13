const params = new URLSearchParams(location.search);
const app = document.getElementById('app')!;

if (params.get('debug') === 'sprites') {
  import('./spriteDebug').then((m) => m.startSpriteDebug(app));
} else if (params.get('debug') === 'textures') {
  import('./model/texturesDebug').then((m) => m.startTexturesDebug(app)); // 11g(T): the v7 building textures
} else if (params.get('debug') === 'model') {
  import('./model/modelDebug').then((m) => m.startModelDebug(app)); // 11g(M), 11h: each model beside its v6 painting
} else {
  import('./game').then((m) => m.startGame(app)).catch((err) => {
    console.error(err);
    app.innerHTML = `<pre style="color:#f88;padding:16px">Spiritlands failed to start:\n${String(err?.stack ?? err)}</pre>`;
  });
}
