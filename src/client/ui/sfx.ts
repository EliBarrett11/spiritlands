// Stage 11: sound hooks for the interface, silent for now. The sound stage
// fills in `play` (and can listen with `sfx.listen` to see what is asked for);
// the interface already calls it for every hover, click, toggle, open, close
// and alert, so nothing else needs to change then.
//
//   sfx.play('ui.click');

export type SfxName =
  | 'ui.hover' // pointer moves onto a button
  | 'ui.click' // a button is pressed
  | 'ui.toggle' // a switch or a segmented option changes
  | 'ui.slider' // a slider moves (throttled)
  | 'ui.open' // a menu or panel opens
  | 'ui.close' // ...and closes
  | 'ui.denied' // a locked or disabled button is pressed
  | 'ui.alert' // an alert slides in
  | 'ui.awaken' // a spell awakens
  | 'ui.start'; // Play on the title screen

type Listener = (name: SfxName) => void;
const listeners = new Set<Listener>();

export const sfx = {
  /** Plays a sound (a no-op until the sound stage). */
  play(name: SfxName): void {
    for (const fn of listeners) fn(name);
  },
  /** Hears every request (for the sound stage, or a test). Returns a function that stops it. */
  listen(fn: Listener): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
};

/** Hover and click sounds on every button under `root` (delegated, so buttons made later count too). */
export function wireButtonSounds(root: HTMLElement | Document): void {
  let last: Element | null = null;
  root.addEventListener('pointerover', (e) => {
    const b = (e.target as Element | null)?.closest?.('button, [data-sfx]') ?? null;
    if (b && b !== last) sfx.play('ui.hover');
    last = b;
  });
  root.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.('button, [data-sfx]');
    if (!b) return;
    const off = (b as HTMLButtonElement).disabled || b.classList.contains('locked') || b.classList.contains('soon');
    sfx.play(off ? 'ui.denied' : 'ui.click');
  }, true);
}
