function finite(n: number, fallback: number): number {
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function fixed(n: number): string {
  return clamp(n, 0, Number.MAX_SAFE_INTEGER).toFixed(2);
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
  return (x % 2001) / 1000 - 1;
}

export function envelopePath(peaks: Float32Array, buckets: number, o: EnvelopeOptions): string {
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
