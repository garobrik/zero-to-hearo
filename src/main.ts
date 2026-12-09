import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import { createEngine } from './audio/engine';
import type { AudioEngine } from './audio/engine';
import { wavBlob } from './audio/wav';
import { openLibrary as openTrackLibrary } from './lib/library';
import type { Library } from './lib/library';
import { extractPeaks } from './lib/peaks';
import { titleFromFileName } from './lib/trackTitle';
import { installQa } from './qa';
import { createStore, initialState } from './state';
import type { AppState, TrackRecord } from './state';
import { haptic } from './ui/dom';
import { mountLibrary } from './ui/library';
import { createPlayhead } from './ui/playhead';
import { renderFromState, trackOf, writtenPosition } from './ui/render';
import { wireScrubber } from './ui/scrubber';
import type { Scrubber } from './ui/scrubber';
import { mountShell } from './ui/shell';
import type { ShellRefs } from './ui/shell';
import { wireTransport } from './ui/transport';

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
    const bottom = Math.min(0.95, amplitude * (0.78 + 0.12 * Math.abs(Math.sin(u * 181.3 + 0.7))));
    peaks[i * 2] = -bottom;
    peaks[i * 2 + 1] = top;
  }
  return peaks;
}

function demoRecord(): TrackRecord {
  const now = Date.now();
  return {
    id: 'demo',
    title: 'Nocturne in E-flat, Op. 9 No. 2',
    fileName: 'nocturne.m4a',
    mime: 'audio/mp4',
    bytes: Math.round(6.1 * 1024 * 1024),
    durationSec: 277,
    sampleRate: 44100,
    channels: 2,
    peaks: demoPeaks(),
    addedAt: now,
    lastPlayedAt: now,
  };
}

const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac',
  aac: 'audio/aac',
};

function mimeOf(file: File): string {
  if (file.type) return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[extension] ?? 'audio/unknown';
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

const MAX_IMPORT_SECONDS = 12 * 60;

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('#app is missing');

const params = new URLSearchParams(window.location.search);
const demoMode = params.get('demo') === '1';
const fixtureMode = params.get('fixture') === '1';

const refs: ShellRefs = mountShell(root);
const store = createStore(initialState());
let engine: AudioEngine | null = null;
let library: Library | null = null;
let scrubber: Scrubber | null = null;
let errorTimer = 0;

const duration = (): number => trackOf(store.get())?.durationSec ?? 0;

const playhead = createPlayhead({
  refs,
  position: () => scrubber?.session()?.t ?? writtenPosition(store.get(), engine),
  duration,
  peaks: () => trackOf(store.get())?.peaks ?? null,
  seed: () => store.get().currentId ?? 'waveform',
  centis: () => store.get().scrubbing,
  active: () => store.get().playing || store.get().scrubbing,
});

function openLibrary(): void {
  store.set({ libraryOpen: true });
}

function closeLibrary(): void {
  store.set({ libraryOpen: false, error: null });
}

function showError(message: string): void {
  window.clearTimeout(errorTimer);
  store.set({ error: message, loading: null });
  errorTimer = window.setTimeout(() => {
    if (store.get().error === message) store.set({ error: null });
  }, 5000);
}

const transport = wireTransport({
  refs,
  store,
  engine: () => engine,
  playhead,
  duration,
  openLibrary,
});

scrubber = wireScrubber({
  refs,
  store,
  engine: () => engine,
  duration,
  playhead,
  seekTo: transport.seekTo,
});

const libraryView = mountLibrary({
  load: (id) => {
    const record = store.get().tracks.find((track) => track.id === id);
    if (record) void loadRecord(record);
  },
  remove: (id) => void removeRecord(id),
  import: (files) => void importFiles(files),
  close: closeLibrary,
  persist: async () => {
    if (library) await library.persist();
  },
  usage: async () => {
    const cached = store.get().tracks.reduce((sum, track) => sum + track.bytes, 0);
    if (!library) return { usedBytes: cached, persisted: false };
    const usage = await library.usage();
    return {
      usedBytes: usage.usedBytes > 0 ? Math.min(cached, usage.usedBytes) : cached,
      persisted: usage.persisted,
    };
  },
});
root.append(libraryView.root, libraryView.overlay);

store.subscribe((state) => {
  renderFromState(refs, state);
  libraryView.render(state);
});
renderFromState(refs, store.get());
libraryView.render(store.get());

async function loadRecord(record: TrackRecord): Promise<void> {
  if (!library || !engine) return;
  store.set({ loading: `reading ${record.title}…`, error: null });
  try {
    const blob = await library.blob(record.id);
    const buffer = await engine.decode(await blob.arrayBuffer());
    await engine.load(buffer);
    await library.touch(record.id);
    store.set({
      currentId: record.id,
      position: 0,
      playing: false,
      loading: null,
      error: null,
      scrubbing: false,
      fine: 1,
      libraryOpen: false,
    });
    playhead.kick();
    haptic();
  } catch {
    showError("couldn't read that file — try mp3, m4a or wav");
  }
}

async function removeRecord(id: string): Promise<void> {
  if (!library) return;
  try {
    await library.remove(id);
  } catch {
    showError('could not delete that piece');
    return;
  }
  const state = store.get();
  const tracks = state.tracks.filter((track) => track.id !== id);
  if (state.currentId === id) {
    engine?.pause();
    store.set({
      tracks,
      currentId: null,
      position: 0,
      playing: false,
      loading: null,
      scrubbing: false,
      fine: 1,
    });
  } else {
    store.set({ tracks });
  }
  playhead.kick();
  void libraryView.refreshUsage();
}

async function importFiles(files: File[]): Promise<void> {
  if (!library || !engine) {
    showError('library unavailable');
    return;
  }
  const single = files.length === 1 ? files[0] : null;
  store.set({
    loading: single ? `reading ${titleFromFileName(single.name)}…` : `reading ${files.length} files…`,
    error: null,
  });

  const added: TrackRecord[] = [];
  let first: { record: TrackRecord; buffer: AudioBuffer } | null = null;

  for (const file of files) {
    try {
      const buffer = await engine.decode(await file.arrayBuffer());
      if (buffer.duration > MAX_IMPORT_SECONDS) {
        showError('that piece is over 12 minutes');
        continue;
      }
      const record = await library.add(
        {
          title: titleFromFileName(file.name),
          fileName: file.name,
          mime: mimeOf(file),
          bytes: file.size,
          durationSec: buffer.duration,
          sampleRate: buffer.sampleRate,
          channels: buffer.numberOfChannels,
          peaks: extractPeaks(buffer),
        },
        file,
      );
      added.push(record);
      if (!first) first = { record, buffer };
    } catch (error) {
      const quota = error instanceof DOMException && error.name === 'QuotaExceededError';
      showError(quota ? 'out of space — delete a piece first' : "couldn't read that file — try mp3, m4a or wav");
    }
  }

  if (added.length > 0) {
    store.set({ tracks: [...store.get().tracks, ...added], loading: null });
  } else {
    store.set({ loading: null });
  }

  if (first) {
    try {
      await engine.load(first.buffer);
      await library.touch(first.record.id);
      store.set({ currentId: first.record.id, position: 0, playing: false, loading: null });
      playhead.kick();
      haptic();
    } catch {
      showError("couldn't read that file — try mp3, m4a or wav");
    }
  }

  void libraryView.refreshUsage();
}

async function bootFixture(): Promise<void> {
  if (!engine) return;
  const sampleRate = 44100;
  const frames = 12 * sampleRate;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const notes = [440, 660, 880];
  const perNote = frames / notes.length;
  for (let i = 0; i < frames; i++) {
    const t = i / sampleRate;
    const note = Math.min(notes.length - 1, Math.floor(i / perNote));
    const frequency = notes[note]!;
    const local = (i - note * perNote) / perNote;
    const envelope = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, local))), 0.55);
    left[i] = 0.3 * envelope * Math.sin(2 * Math.PI * frequency * t);
    right[i] = 0.3 * envelope * Math.sin(2 * Math.PI * frequency * t + 0.7);
  }
  const blob = wavBlob([left, right], sampleRate);
  const buffer = await engine.decode(await blob.arrayBuffer());
  const peaks = extractPeaks(buffer);
  await engine.load(buffer);
  const now = Date.now();
  const record: TrackRecord = {
    id: 'fixture',
    title: 'fixture · 12 s tones',
    fileName: 'tone-12s.wav',
    mime: 'audio/wav',
    bytes: blob.size,
    durationSec: engine.duration(),
    sampleRate,
    channels: 2,
    peaks,
    addedAt: now,
    lastPlayedAt: now,
  };
  store.set({ tracks: [record], currentId: record.id, position: 0, playing: false });
  playhead.kick();
}

async function boot(): Promise<void> {
  installQa({
    engine: () => engine,
    state: () => {
      const state: AppState = store.get();
      return { trackId: state.currentId, playing: state.playing, rate: state.rate };
    },
  });

  try {
    engine = await createEngine();
    window.__zthEngine = engine;
    engine.onEnd(() => {
      engine?.pause();
      store.set({ playing: false, position: engine?.duration() ?? 0 });
      playhead.kick();
    });
  } catch {
    showError('audio unavailable in this browser');
  }

  if (fixtureMode) {
    await bootFixture();
    return;
  }

  if (demoMode) {
    const record = demoRecord();
    store.set({ tracks: [record], currentId: record.id, position: 42.37, rate: 0.75 });
    playhead.kick();
    return;
  }

  try {
    library = await openTrackLibrary();
    const tracks = await library.list();
    store.set({ tracks });
    const recent = tracks[0];
    if (recent) await loadRecord(recent);
  } catch {
    showError('could not open the library');
  }
  playhead.kick();
}

void boot();

refs.title.addEventListener('click', openLibrary);
refs.libOpen.addEventListener('click', () => {
  if (store.get().libraryOpen) closeLibrary();
  else openLibrary();
});

window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || isTyping(event.target)) return;
  const state = store.get();

  if (event.key === 'Escape') {
    if (state.libraryOpen) {
      closeLibrary();
      event.preventDefault();
    }
    return;
  }
  if (state.libraryOpen) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === ' ') {
    const target = event.target;
    if (target instanceof HTMLElement && ['BUTTON', 'INPUT', 'TEXTAREA'].includes(target.tagName)) {
      return;
    }
    event.preventDefault();
    transport.toggle();
    return;
  }

  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (event.target instanceof HTMLCanvasElement) return;
    event.preventDefault();
    transport.seekBy(event.key === 'ArrowLeft' ? -5 : 5);
    return;
  }

  if (event.key === '[' || event.key === ']') {
    event.preventDefault();
    transport.cycleRate(event.key === '[' ? -1 : 1);
    return;
  }

  if (event.key.toLowerCase() === 'l') {
    event.preventDefault();
    openLibrary();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  const state = store.get();
  if (!state.playing) return;
  engine?.pause();
  store.set({ playing: false, position: engine?.position() ?? state.position });
  playhead.stop();
});

const observe = new ResizeObserver(() => playhead.frame());
observe.observe(refs.canvas);
window.addEventListener('orientationchange', () => playhead.frame());
window
  .matchMedia('(prefers-color-scheme: dark)')
  .addEventListener('change', () => playhead.frame());

void Promise.all([
  document.fonts.load('16px Fraunces'),
  document.fonts.load('16px Literata'),
  document.fonts.load('italic 16px Fraunces'),
  document.fonts.load('italic 16px Literata'),
])
  .then(() => playhead.frame())
  .catch(() => undefined);
