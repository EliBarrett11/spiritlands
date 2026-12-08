const params = new URLSearchParams(location.search);
const app = document.getElementById('app')!;

if (params.get('debug') === 'sprites') {
  import('./spriteDebug').then((m) => m.startSpriteDebug(app));
} else {
  import('./game').then((m) => m.startGame(app)).catch((err) => {
    console.error(err);
    app.innerHTML = `<pre style="color:#f88;padding:16px">Spiritlands failed to start:\n${String(err?.stack ?? err)}</pre>`;
  });
}
