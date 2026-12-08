// 32-bit FNV-1a checksum over integer sim state.

export const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export class Fnv1a {
  hash = FNV_OFFSET;

  /** Mixes one 32-bit integer, byte by byte (little-endian). */
  u32(v: number): this {
    let h = this.hash;
    h = Math.imul(h ^ (v & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((v >>> 8) & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((v >>> 16) & 0xff), FNV_PRIME);
    h = Math.imul(h ^ ((v >>> 24) & 0xff), FNV_PRIME);
    this.hash = h;
    return this;
  }

  array(a: ArrayLike<number>): this {
    this.u32(a.length);
    for (let i = 0; i < a.length; i++) this.u32(a[i]!);
    return this;
  }

  digest(): number {
    return this.hash >>> 0;
  }
}

export function formatChecksum(c: number): string {
  return (c >>> 0).toString(16).padStart(8, '0');
}
