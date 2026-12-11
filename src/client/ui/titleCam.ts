// Stage 11: the title screen's slow cinematic camera. The planet drifts past
// on a long, wandering path: the camera glides in from the whole globe to a
// low pass over the land and back out, turning slowly as it goes, and the
// planet sits to the right of the title panel (a view offset). Client only;
// game.ts calls `titleCamera(...)` every frame.

import type { GlobeCamera } from '../globeCamera';

/** Seconds into the flight (kept across title visits so it doesn't restart). */
let t = 12; // starts a little way into the swing, already moving in
let offset = false;

/** Distances the flight swings between (the title sits at about TITLE_DIST, 300). */
const FAR = 290;
const NEAR = 150;
/** One swing in and out takes this long (seconds). */
const SWING_S = 70;

/**
 * Moves the camera while the title is up; when it isn't, puts the view back.
 * `visible`: whether the title screen shows.
 */
export function titleCamera(controls: GlobeCamera, dt: number, visible: boolean): void {
  const cam = controls.camera;
  if (!visible) {
    if (offset) {
      cam.clearViewOffset();
      offset = false;
    }
    return;
  }
  t += Math.min(dt, 0.1);
  // In and out along a smooth swing, starting from the far end.
  const swing = 0.5 - 0.5 * Math.cos((t / SWING_S) * Math.PI * 2);
  controls.targetDist = FAR + (NEAR - FAR) * swing * swing * (3 - 2 * swing);
  // A slow drift that wanders north and south, and a slow turn.
  controls.keySpin.set(0.05 + 0.015 * Math.sin(t * 0.05), 0.022 * Math.sin(t * 0.031 + 1.3));
  controls.heading += Math.min(dt, 0.1) * 0.018;
  // The planet to the right of the title panel.
  const el = document.documentElement;
  const W = el.clientWidth || 1, H = el.clientHeight || 1;
  if (!offset || cam.userData.titleView !== `${W}x${H}`) {
    cam.userData.titleView = `${W}x${H}`;
    cam.setViewOffset(W, H, -W * 0.14, 0, W, H);
    offset = true;
  }
}
