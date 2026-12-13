// Stage 13: the tribe this client plays (and sees the world as). Offline it is
// always tribe 0; online it is the tribe of our lobby slot (LockstepClient's
// myTribe), and a spectator looks on as tribe 0 with the map revealed. The
// HUD parts that read "our" tribe (spell bar, spell tool, Spiritcaller panel,
// build tool, unit effects) ask here instead of assuming tribe 0.

let tribe = 0;

/** Our tribe id (0 offline). */
export function localTribe(): number {
  return tribe;
}

/** Set when a match is built (game.ts). Negative ids (spectators) look on as tribe 0. */
export function setLocalTribe(t: number): void {
  tribe = t >= 0 ? t : 0;
}

/** The tribe a client sees the world as: its own, or tribe 0 for a spectator (who has no tribe). */
export function viewTribeOf(myTribe: number): number {
  return myTribe >= 0 ? myTribe : 0;
}
