export interface PeaksBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  getChannelData(c: number): Float32Array;
}

export function extractPeaks(buffer: PeaksBuffer, buckets = 2048): Float32Array {
  const count = Math.max(0, Math.floor(buckets));
  const out = new Float32Array(count * 2);
  const length = buffer.length;
  const channels = Math.max(1, Math.floor(buffer.numberOfChannels));
  if (count === 0 || length <= 0) return out;

  const data: Float32Array[] = [];
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));

  const per = length / count;
  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * per);
    if (start >= length) break;
    const end = Math.min(length, Math.max(start + 1, Math.floor((b + 1) * per)));
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let c = 0; c < channels; c++) {
      const channel = data[c]!;
      for (let i = start; i < end; i++) {
        const v = channel[i]!;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    out[b * 2] = min;
    out[b * 2 + 1] = max;
  }
  return out;
}

export function resamplePeaks(peaks: Float32Array, buckets: number): Float32Array {
  const count = Math.max(0, Math.floor(buckets));
  const out = new Float32Array(count * 2);
  const src = Math.floor(peaks.length / 2);
  if (src === 0 || count === 0) return out;

  for (let i = 0; i < count; i++) {
    const start = Math.min(src - 1, Math.floor((i * src) / count));
    const end = Math.max(start + 1, Math.min(src, Math.floor(((i + 1) * src) / count)));
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let j = start; j < end; j++) {
      const lo = peaks[j * 2]!;
      const hi = peaks[j * 2 + 1]!;
      if (lo < min) min = lo;
      if (hi > max) max = hi;
    }
    out[i * 2] = min;
    out[i * 2 + 1] = max;
  }
  return out;
}
