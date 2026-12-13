/** FNV-1a 64-bit over bytes — mirrors make-look-scanned CLI content seed. */
export function fnv1a64(bytes: Uint8Array): string {
  const mask = 0xffffffffffffffffn;
  const prime = 0x100000001b3n;
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < bytes.length; i++) {
    h ^= BigInt(bytes[i]!);
    h = (h * prime) & mask;
  }
  return h.toString();
}

function hashSeedString(seed: string): number {
  // Fold decimal BigInt / arbitrary string into a 32-bit seed for mulberry32.
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface SeededRng {
  next(): number;
  float64(): number;
  int63(): number;
  normFloat64(): number;
  fork(): SeededRng;
}

/** Mulberry32 + Box-Muller; fork() draws one int63-like value then reseeds. */
export function createRng(seed: string): SeededRng {
  let state = hashSeedString(seed) || 1;

  const next = (): number => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const float64 = (): number => next();

  const int63 = (): number => Math.floor(next() * 0x7fffffff) || 1;

  let spare: number | null = null;
  const normFloat64 = (): number => {
    if (spare != null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u: number;
    let v: number;
    let s: number;
    do {
      u = float64() * 2 - 1;
      v = float64() * 2 - 1;
      s = u * u + v * v;
    } while (s === 0 || s >= 1);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * mul;
    return u * mul;
  };

  const fork = (): SeededRng => createRng(String(int63()));

  return { next, float64, int63, normFloat64, fork };
}
