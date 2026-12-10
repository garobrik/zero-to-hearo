import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { resolve } from 'node:path';

interface NullResult {
  sr: number;
  config: 'default' | 'aligned';
  mode: 'direct' | 'seek';
  snr: number;
  windowed: number;
  peak: number;
  srcPeak: number;
  lag: number;
}

interface HalfResult {
  sr: number;
  rms: number;
}

const MODULE = resolve(process.cwd(), 'src/audio/signalsmith-stretch.mjs');

const HARNESS = String.raw`<!doctype html>
<script type="module">
import SignalsmithStretch from '/SignalsmithStretch.mjs';

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSignal(sr, seconds) {
  const n = Math.floor(sr * seconds);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rng = mulberry32(0x5eed5eed);
  const notes = [220, 247, 277, 330, 370, 440, 494, 554];
  let index = 0;
  for (let on = 0.08; on < seconds; on += 0.23) {
    const f = notes[index++ % notes.length];
    const from = Math.floor(on * sr);
    const length = Math.min(Math.floor(0.3 * sr), n - from);
    for (let j = 0; j < length; j++) {
      const t = j / sr;
      const env = Math.exp(-t * 9);
      let tone = 0;
      for (let k = 1; k <= 11; k++) {
        tone += Math.sin(2 * Math.PI * f * k * t + rng() * 2 * Math.PI) / k;
      }
      const noise = (rng() + rng() + rng() + rng() - 2) * Math.exp(-t * 80) * 0.35;
      const value = (tone * 0.12 + noise) * env;
      left[from + j] += value;
      right[from + j] += value;
    }
  }
  for (let i = 0; i < n; i++) {
    const value = (rng() + rng() + rng() + rng() - 2) * 0.002;
    left[i] += value;
    right[i] += value;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const gain = 0.82 / (peak || 1);
  for (let i = 0; i < n; i++) {
    left[i] *= gain;
    right[i] *= gain;
  }
  return [left, right];
}

function metrics(out, src, sr) {
  const rendered = out.getChannelData(0);
  const source = src[0];
  const n = Math.min(rendered.length, source.length);
  let best = null;
  for (let lag = -300; lag <= 300; lag++) {
    let error = 0;
    let energy = 0;
    for (let i = 1000; i < n - 1000; i += 3) {
      const j = i + lag;
      if (j < 0 || j >= n) continue;
      const d = rendered[j] - source[i];
      error += d * d;
      energy += source[i] * source[i];
    }
    if (!best || error < best.error) best = { error, energy, lag };
  }
  let peak = 0;
  let srcPeak = 0;
  for (let i = 0; i < n; i++) {
    peak = Math.max(peak, Math.abs(rendered[i]));
    srcPeak = Math.max(srcPeak, Math.abs(source[i]));
  }
  let error = 0;
  let energy = 0;
  const from = Math.floor(sr * 0.3);
  const to = Math.floor(sr * 1.3);
  for (let i = from; i < to; i++) {
    const j = i + best.lag;
    if (j < 0 || j >= n) continue;
    const d = rendered[j] - source[i];
    error += d * d;
    energy += source[i] * source[i];
  }
  return {
    snr: 10 * Math.log10(best.energy / best.error),
    windowed: 10 * Math.log10(energy / error),
    peak,
    srcPeak,
    lag: best.lag,
  };
}

async function run(sr, aligned, directFeed) {
  const src = makeSignal(sr, 4);
  const n = src[0].length;
  const ctx = new OfflineAudioContext(2, n, sr);
  const node = await SignalsmithStretch(ctx, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { directFeed },
  });
  if (aligned) {
    await node.configure({
      blockMs: 120,
      intervalMs: (1536 / sr) * 1000,
      splitComputation: true,
    });
  }
  node.connect(ctx.destination);
  await node.addBuffers(src);
  await node.schedule({ active: true, input: 0, rate: 1, output: 0 });
  const out = await ctx.startRendering();
  return {
    sr,
    config: aligned ? 'aligned' : 'default',
    mode: directFeed ? 'direct' : 'seek',
    ...metrics(out, src, sr),
  };
}

async function runHalf(sr) {
  const n = sr * 6;
  const left = new Float32Array(n);
  for (let i = 0; i < n; i++) left[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
  const right = left.slice();
  const ctx = new OfflineAudioContext(2, n, sr);
  const node = await SignalsmithStretch(ctx, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });
  await node.configure({ blockMs: 120, intervalMs: (1536 / sr) * 1000, splitComputation: true });
  node.connect(ctx.destination);
  await node.addBuffers([left, right]);
  await node.schedule({ active: true, input: 0, rate: 0.5, output: 0 });
  const out = await ctx.startRendering();
  const data = out.getChannelData(0);
  let sum = 0;
  let count = 0;
  for (let i = sr; i < sr * 5; i++) {
    sum += data[i] * data[i];
    count++;
  }
  return { sr, rms: Math.sqrt(sum / count) };
}

window.runAll = async () => {
  const out = [];
  for (const sr of [48000, 44100]) {
    for (const directFeed of [true, false]) {
      out.push(await run(sr, false, directFeed));
      out.push(await run(sr, true, directFeed));
    }
    out.push(await runHalf(sr));
  }
  return out;
};
</script>`;

let server: Server;
let url = '';

test.beforeAll(async () => {
  const module = await readFile(MODULE);
  server = createServer((request, response) => {
    const path = request.url ?? '/';
    if (path === '/') {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(HARNESS);
      return;
    }
    if (path === '/SignalsmithStretch.mjs') {
      response.setHeader('content-type', 'text/javascript; charset=utf-8');
      response.end(module);
      return;
    }
    response.statusCode = 404;
    response.end('not found');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no server address');
  url = `http://127.0.0.1:${address.port}/`;
});

test.afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

test('the stretcher is transparent at 1x and preserves 0.5x level', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  const results = await page.evaluate(async () => {
    const runAll = (window as unknown as { runAll: () => Promise<unknown[]> }).runAll;
    return (await runAll()) as (NullResult | HalfResult)[];
  });

  const nulls = results.filter((row): row is NullResult => 'windowed' in row);
  const halves = results.filter((row): row is HalfResult => 'rms' in row);
  console.log(
    `[null] ${nulls
      .map((row) => `${row.mode}/${row.config}@${row.sr} ${row.windowed.toFixed(1)} dB`)
      .join(' · ')}`,
  );
  expect(nulls).toHaveLength(8);
  expect(halves).toHaveLength(2);

  for (const sr of [48000, 44100]) {
    for (const mode of ['direct', 'seek'] as const) {
      const unaligned = nulls.find(
        (row) => row.sr === sr && row.config === 'default' && row.mode === mode,
      );
      const aligned = nulls.find(
        (row) => row.sr === sr && row.config === 'aligned' && row.mode === mode,
      );
      expect(unaligned).toBeDefined();
      expect(aligned).toBeDefined();
      // aligned is transparent in both paths; the old seek path needs the quantum-aligned interval
      if (mode === 'direct') expect(unaligned!.windowed).toBeGreaterThan(100);
      else expect(unaligned!.windowed).toBeLessThan(10);
      expect(aligned!.windowed).toBeGreaterThan(100);
      expect(aligned!.peak).toBeLessThanOrEqual(aligned!.srcPeak * 1.01 + 1e-6);
      expect(Math.abs(aligned!.lag)).toBeLessThanOrEqual(2);
    }

    const half = halves.find((row) => row.sr === sr);
    expect(half).toBeDefined();
    expect(Math.abs(half!.rms - 0.3536) / 0.3536).toBeLessThan(0.122);
  }

  expect(errors).toEqual([]);
});
