function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finite(n: number, fallback: number): number {
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function fixed(n: number): string {
  return clamp(n, 0, Number.MAX_SAFE_INTEGER).toFixed(2);
}

export interface SquiggleOptions {
  width: number;
  height: number;
  humps?: number;
  amp?: number;
}

export function squigglePath(seed: string, o: SquiggleOptions): string {
  const width = Math.max(0, finite(o.width, 0));
  const height = Math.max(0, finite(o.height, 0));
  if (width <= 0 || height <= 0) return '';

  const r = mulberry32(cyrb53(seed));
  const humps = clamp(Math.round(finite(o.humps ?? 6, 6)), 1, 32);
  const amp = Math.max(0, finite(o.amp ?? 5, 5));
  const mid = height / 2;
  const pts: { x: number; y: number }[] = [
    { x: 0, y: clamp(mid + (r() - 0.5) * amp * 0.5, 0, height) },
  ];
  for (let i = 0; i < humps; i++) {
    const a = amp * (0.6 + r() * 0.8) * (i % 2 ? -1 : 1);
    pts.push({
      x: ((i + 0.5) * width) / humps,
      y: clamp(mid + a + r() * 0.5, 0, height),
    });
  }
  pts.push({ x: width, y: clamp(mid + (r() - 0.5) * amp * 0.5, 0, height) });

  let d = `M ${fixed(pts[0]!.x)} ${fixed(pts[0]!.y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const t = 0.42;
    const c1x = clamp(p1.x + ((p2.x - p0.x) / 6) * t, 0, width);
    const c1y = clamp(p1.y + ((p2.y - p0.y) / 6) * t, 0, height);
    const c2x = clamp(p2.x - ((p3.x - p1.x) / 6) * t, 0, width);
    const c2y = clamp(p2.y - ((p3.y - p1.y) / 6) * t, 0, height);
    d += ` C ${fixed(c1x)} ${fixed(c1y)} ${fixed(c2x)} ${fixed(c2y)} ${fixed(p2.x)} ${fixed(p2.y)}`;
  }
  return d;
}

export interface EnvelopeOptions {
  width: number;
  height: number;
  amp?: number;
  jitter?: number;
}

function bucketJitter(index: number): number {
  let x = (index + 0x9e3779b9) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  x = (x ^ (x >>> 15)) >>> 0;
  return ((x % 2001) / 1000 - 1);
}

export function envelopePath(
  peaks: Float32Array,
  buckets: number,
  o: EnvelopeOptions,
): string {
  const width = Math.max(0, finite(o.width, 0));
  const height = Math.max(0, finite(o.height, 0));
  const count = Math.floor(finite(buckets, 0));
  const inputBuckets = Math.floor(peaks.length / 2);
  if (count <= 0 || inputBuckets <= 0 || width <= 0 || height <= 0) return '';

  const amp = clamp(finite(o.amp ?? 0.92, 0.92), 0, 1);
  const jitter = Math.max(0, finite(o.jitter ?? 0.5, 0.5));
  const mid = height / 2;
  const reach = (height / 2) * amp;
  const upper: number[] = [];
  const lower: number[] = [];
  const xs: number[] = [];

  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * inputBuckets) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * inputBuckets) / count));
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = start; k < Math.min(end, inputBuckets); k++) {
      const mn = peaks[k * 2] ?? 0;
      const mx = peaks[k * 2 + 1] ?? 0;
      lo = Math.min(lo, Number.isFinite(mn) ? mn : 0);
      hi = Math.max(hi, Number.isFinite(mx) ? mx : 0);
    }
    if (!Number.isFinite(lo)) lo = 0;
    if (!Number.isFinite(hi)) hi = 0;
    const wobble = bucketJitter(i) * jitter;
    xs.push(count === 1 ? width / 2 : (i / (count - 1)) * width);
    upper.push(clamp(mid - Math.max(0, hi) * reach + wobble, 0, height));
    lower.push(clamp(mid - Math.min(0, lo) * reach + wobble, 0, height));
  }

  let d = `M ${fixed(xs[0]!)} ${fixed(upper[0]!)}`;
  for (let i = 1; i < count; i++) {
    d += ` L ${fixed(xs[i]!)} ${fixed(upper[i]!)}`;
  }
  for (let i = count - 1; i >= 0; i--) {
    d += ` L ${fixed(xs[i]!)} ${fixed(lower[i]!)}`;
  }
  return `${d} Z`;
}
