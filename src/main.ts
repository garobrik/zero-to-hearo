import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import { drawWaveform } from './ui/waveform';
import { renderFromState } from './ui/render';
import type { RenderState } from './ui/render';
import { mountShell } from './ui/shell';

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLUSTERS = [
  { start: 0.06, end: 0.18, notes: 3 },
  { start: 0.2, end: 0.4, notes: 6 },
  { start: 0.5, end: 0.74, notes: 7 },
  { start: 0.78, end: 0.92, notes: 5 },
];

function demoPeaks(buckets = 2048): Float32Array {
  const peaks = new Float32Array(buckets * 2);
  const random = mulberry32(0x5eed5eed);
  const levels = CLUSTERS.map((cluster) =>
    Array.from({ length: cluster.notes }, () => 0.35 + 0.65 * Math.pow(random(), 0.35)),
  );

  for (let i = 0; i < buckets; i++) {
    const u = buckets === 1 ? 0 : i / (buckets - 1);
    let amplitude = 0;
    for (let ci = 0; ci < CLUSTERS.length; ci++) {
      const cluster = CLUSTERS[ci]!;
      if (u < cluster.start || u >= cluster.end) continue;
      const local = (u - cluster.start) / (cluster.end - cluster.start);
      const phrase = Math.pow(Math.sin(Math.PI * local), 0.65);
      const notePosition = local * cluster.notes;
      const noteIndex = Math.min(cluster.notes - 1, Math.floor(notePosition));
      const phase = notePosition - noteIndex;
      const note = 0.12 + 0.88 * Math.pow(Math.sin(Math.PI * phase), 0.55);
      amplitude = Math.max(amplitude, phrase * note * levels[ci]![noteIndex]!);
    }
    const top = Math.min(0.98, amplitude);
    const bottom = Math.min(
      0.95,
      amplitude * (0.78 + 0.12 * Math.abs(Math.sin(u * 181.3 + 0.7))),
    );
    peaks[i * 2] = -bottom;
    peaks[i * 2 + 1] = top;
  }
  return peaks;
}

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('#app is missing');
const refs = mountShell(root);

const peaks = demoPeaks();
const emptyState: RenderState = {
  tracks: [],
  currentId: null,
  position: 0,
  playing: false,
  rate: 1,
  scrubbing: false,
  libraryOpen: false,
};

const demoState: RenderState = {
  tracks: [
    {
      id: 'demo',
      title: 'Nocturne in E-flat, Op. 9 No. 2',
      mime: 'audio/mp4',
      bytes: 6.1 * 1024 * 1024,
      durationSec: 277,
      peaks,
    },
  ],
  currentId: 'demo',
  position: 42.37,
  playing: false,
  rate: 0.75,
  scrubbing: false,
  libraryOpen: false,
};

const isDemo = new URLSearchParams(window.location.search).get('demo') === '1';
const state = isDemo ? demoState : emptyState;
renderFromState(refs, state);

const track = state.tracks.find((t) => t.id === state.currentId) ?? null;
const wave = {
  peaks: track?.peaks ?? null,
  progress: track ? state.position / track.durationSec : 0,
  seed: track ? 'nocturne' : 'waveform',
};

function redraw(): void {
  drawWaveform(refs.canvas, wave);
}

redraw();
window.addEventListener('resize', redraw);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);

const fontLoads = Promise.all([
  document.fonts.load('16px Fraunces'),
  document.fonts.load('16px Literata'),
  document.fonts.load('italic 16px Fraunces'),
  document.fonts.load('italic 16px Literata'),
]);
fontLoads.then(redraw).catch(() => undefined);

// Phase 3 audio fixture for e2e. Phase 4 replaces this block.
async function bootAudioFixture(): Promise<void> {
  const { createEngine } = await import('./audio/engine');
  const { wavBlob } = await import('./audio/wav');
  const { installQa } = await import('./qa');

  const sampleRate = 44100;
  const frames = 12 * sampleRate;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const t = i / sampleRate;
    left[i] =
      0.2 * Math.sin(2 * Math.PI * 440 * t) +
      0.16 * Math.sin(2 * Math.PI * 660 * t) +
      0.1 * Math.sin(2 * Math.PI * 880 * t);
    right[i] =
      0.2 * Math.sin(2 * Math.PI * 440 * t + 0.6) +
      0.16 * Math.sin(2 * Math.PI * 660 * t + 1.2) +
      0.1 * Math.sin(2 * Math.PI * 880 * t + 1.8);
  }

  const blob = wavBlob([left, right], sampleRate);
  const engine = await createEngine();
  const buffer = await engine.decode(await blob.arrayBuffer());
  const fixturePeaks = peaksOf(buffer);
  await engine.load(buffer);

  function peaksOf(source: AudioBuffer): Float32Array {
    const buckets = 2048;
    const peaks = new Float32Array(buckets * 2);
    const step = Math.max(1, Math.floor(source.length / (buckets * 8)));
    for (let b = 0; b < buckets; b++) {
      const start = Math.floor((b * source.length) / buckets);
      const end = Math.min(source.length, Math.floor(((b + 1) * source.length) / buckets));
      let low = 0;
      let high = 0;
      for (let c = 0; c < source.numberOfChannels; c++) {
        const data = source.getChannelData(c);
        for (let i = start; i < end; i += step) {
          const value = data[i] ?? 0;
          if (value < low) low = value;
          if (value > high) high = value;
        }
      }
      peaks[b * 2] = low;
      peaks[b * 2 + 1] = high;
    }
    return peaks;
  }

  const fixture: RenderState = {
    tracks: [
      {
        id: 'fixture',
        title: 'fixture · 12 s tones',
        mime: 'audio/wav',
        bytes: blob.size,
        durationSec: engine.duration(),
        peaks: fixturePeaks,
      },
    ],
    currentId: 'fixture',
    position: 0,
    playing: false,
    rate: 1,
    scrubbing: false,
    libraryOpen: false,
  };

  const draw = (): void => renderFromState(refs, fixture);
  draw();
  wave.peaks = fixturePeaks;
  wave.progress = 0;
  redraw();

  refs.play.addEventListener('click', () => {
    if (engine.isPlaying()) engine.pause();
    else engine.play();
    fixture.playing = engine.isPlaying();
    fixture.position = engine.position();
    draw();
  });

  engine.onEnd(() => {
    fixture.playing = false;
    fixture.position = engine.position();
    draw();
  });

  const setRate = engine.setRate.bind(engine);
  engine.setRate = (value: number): void => {
    setRate(value);
    fixture.rate = value as RenderState['rate'];
    draw();
  };

  installQa({
    engine: () => engine,
    state: () => ({
      trackId: fixture.currentId,
      playing: engine.isPlaying(),
      rate: fixture.rate,
    }),
  });

  window.__zthEngine = engine;
}

if (new URLSearchParams(window.location.search).get('fixture') === '1') {
  void bootAudioFixture();
}
