// 32-bit checksum over integer sim state: FNV-1a's offset and prime, mixing
// a whole 32-bit word per step (stage 9; it was byte by byte) and turning the
// bits, which costs a quarter of the multiplies. Each step is a bijection of
// the running hash for a given word, so a difference in the state can't
// vanish later; the hash runs over every tick's whole state, so its speed
// matters.

export const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export class Fnv1a {
  hash = FNV_OFFSET;

  /** Mixes one 32-bit integer. */
  u32(v: number): this {
    const h = Math.imul(this.hash ^ v, FNV_PRIME);
    this.hash = (h << 13) | (h >>> 19);
    return this;
  }

  array(a: ArrayLike<number>): this {
    let h = Math.imul(this.hash ^ a.length, FNV_PRIME);
    h = (h << 13) | (h >>> 19);
    for (let i = 0; i < a.length; i++) {
      h = Math.imul(h ^ a[i]!, FNV_PRIME);
      h = (h << 13) | (h >>> 19);
    }
    this.hash = h;
    return this;
  }

  digest(): number {
    return this.hash >>> 0;
  }
}

export function formatChecksum(c: number): string {
  return (c >>> 0).toString(16).padStart(8, '0');
}
