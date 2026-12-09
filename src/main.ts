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
