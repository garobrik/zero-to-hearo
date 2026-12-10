import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/trim.css';
import { createEngine } from './audio/engine';
import type { AudioEngine } from './audio/engine';
import { ExtractError, extractAudioTrack, isVideoFile } from './audio/extract';
import { wavBlob } from './audio/wav';
import { read } from './lib/debugSettings';
import { openLibrary as openTrackLibrary } from './lib/library';
import type { Library } from './lib/library';
import { tooLong, tooLongMessage } from './lib/limits';
import { melodyChannels } from './lib/melody';
import { extractPeaks } from './lib/peaks';
import { cleanTitle, downloadName, titleFromFileName } from './lib/trackTitle';
import { detectTrimRange } from './lib/trim';
import { installQa } from './qa';
import { createStore, initialState } from './state';
import type { AppState, TrackRecord } from './state';
import { haptic } from './ui/dom';
import { mountDebug } from './ui/debug';
import { mountDevModal } from './ui/devModal';
import { createKeepAlive } from './ui/keepAlive';
import { mountLibrary } from './ui/library';
import type { ImportOptions } from './ui/library';
import { wireMediaSession } from './ui/mediaSession';
import { createPlayhead } from './ui/playhead';
import { renderFromState, trackOf, writtenPosition } from './ui/render';
import { wireScrubber } from './ui/scrubber';
import type { Scrubber } from './ui/scrubber';
import { mountShell } from './ui/shell';
import type { ShellRefs } from './ui/shell';
import { onQuintupleTap } from './ui/taps';
import { wireTransport } from './ui/transport';
import { mountTrimSheet } from './ui/trim';
import { fitViewport } from './ui/viewport';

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

const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

class SilentRecordingError extends Error {}

function m4aName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const stem = base.replace(/\.[^.]*$/, '').trim();
  return `${stem || 'recording'}.m4a`;
}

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

let libraryOpener: HTMLElement | null = null;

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
  if (!store.get().libraryOpen) {
    const active = document.activeElement;
    libraryOpener = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  store.set({ libraryOpen: true });
}

function closeLibrary(restoreFocus = true): void {
  const wasOpen = store.get().libraryOpen;
  store.set({ libraryOpen: false, error: null });
  if (!wasOpen || !restoreFocus) return;
  const target = libraryOpener;
  libraryOpener = null;
  if (target?.isConnected) target.focus();
}

function errorName(error: unknown): string {
  if (error instanceof Error) return error.name;
  return typeof error === 'object' ? 'unknown' : typeof error;
}

function showError(message: string): void {
  window.clearTimeout(errorTimer);
  store.set({ error: message, loading: null, loadingId: null });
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

const startup = read();
const readout = mountDebug(() => engine?.stats() ?? null);
const devModal = mountDevModal(readout);
onQuintupleTap(refs.total, () => devModal.open());

const libraryView = mountLibrary({
  load: (id) => {
    const record = store.get().tracks.find((track) => track.id === id);
    if (record) void loadRecord(record);
  },
  remove: (id) => void removeRecord(id),
  rename: (id, title) => void renameRecord(id, title),
  download: (id) => void downloadRecord(id),
  import: (files, options) => void importFiles(files, options),
  open: openLibrary,
  close: closeLibrary,
  dev: () => devModal.open(),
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
const trimSheet = mountTrimSheet();
root.append(libraryView.root, libraryView.overlay, trimSheet.root, devModal.root);

const keepAlive = startup.keepAlive ? createKeepAlive() : null;
const mediaSession = wireMediaSession({
  store,
  transport,
  title: () => trackOf(store.get())?.title ?? null,
  duration: () => engine?.duration() ?? 0,
  position: () => engine?.position() ?? store.get().position,
});

store.subscribe((state) => {
  renderFromState(refs, state);
  libraryView.render(state);
  // in the same user gesture: the silent element can only start while acting on a click
  if (state.playing) keepAlive?.start();
  else keepAlive?.stop();
  mediaSession.sync();
});
renderFromState(refs, store.get());
libraryView.render(store.get());

async function loadRecord(record: TrackRecord): Promise<void> {
  if (!library || !engine) return;
  store.set({ loading: `reading ${record.title}…`, loadingId: record.id, error: null });
  try {
    const buffer = await engine.decode(await library.audio(record.id));
    await engine.load(buffer);
    await library.touch(record.id);
    store.set({
      currentId: record.id,
      position: 0,
      playing: false,
      loading: null,
      loadingId: null,
      error: null,
      scrubbing: false,
      libraryOpen: false,
    });
    playhead.kick();
    haptic();
  } catch (error) {
    showError(`couldn't read that file (${errorName(error)}) — try mp3, m4a or wav`);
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
      scrubbing: false,
    });
  } else {
    store.set({ tracks });
  }
  playhead.kick();
  void libraryView.refreshUsage();
}

async function renameRecord(id: string, raw: string): Promise<void> {
  if (!library) return;
  const title = cleanTitle(raw);
  const record = store.get().tracks.find((track) => track.id === id);
  if (!title || !record || title === record.title) return;
  try {
    await library.rename(id, title);
  } catch {
    showError('could not rename that piece');
    return;
  }
  store.set({
    tracks: store
      .get()
      .tracks.map((track) => (track.id === id ? Object.assign({}, track, { title }) : track)),
  });
}

async function downloadRecord(id: string): Promise<void> {
  const record = store.get().tracks.find((track) => track.id === id);
  if (!library || !record) return;
  try {
    const data = await library.audio(id);
    const blob = new Blob([data], { type: record.mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadName(record.title, record.fileName);
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.append(link);
    link.click();
    link.remove();
    // revoke after the click has handed the blob to the downloader
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    showError(`could not download that piece (${errorName(error)})`);
  }
}

async function importScreenRecording(file: File, title: string): Promise<void> {
  if (!library || !engine) return;
  if (file.size > MAX_VIDEO_BYTES) {
    showError('that recording is huge — trim it in photos first');
    return;
  }

  const audio = engine;
  const tracks = library;
  store.set({ loading: `reading ${title}…`, error: null });
  let extracted: Blob | null = null;
  let fullBuffer: AudioBuffer | null = null;
  let fullPeaks: Float32Array | null = null;

  try {
    const choice = await trimSheet.run(async () => {
      extracted = await extractAudioTrack(file);
      const audioOnly = extracted;
      fullBuffer = await audio.decode(await audioOnly.arrayBuffer());
      fullPeaks = extractPeaks(fullBuffer);
      const channels: Float32Array[] = [];
      for (let c = 0; c < fullBuffer.numberOfChannels; c++) {
        channels.push(fullBuffer.getChannelData(c));
      }
      const range = detectTrimRange(channels, fullBuffer.sampleRate);
      if (range.silent) throw new SilentRecordingError();
      return { peaks: fullPeaks, duration: fullBuffer.duration, range };
    });

    if (!choice) {
      store.set({ loading: null });
      return;
    }
    if (!extracted || !fullBuffer || !fullPeaks) throw new Error('missing extraction');

    let blob: Blob = extracted;
    let buffer: AudioBuffer = fullBuffer;
    let peaks: Float32Array = fullPeaks;
    const whole = choice.whole || (choice.start <= 0.02 && choice.end >= buffer.duration - 0.02);
    if (!whole) {
      blob = await extractAudioTrack(extracted, { start: choice.start, end: choice.end });
      buffer = await audio.decode(await blob.arrayBuffer());
      peaks = extractPeaks(buffer);
    }

    if (tooLong(buffer.duration)) {
      showError(tooLongMessage());
      return;
    }

    const record = await tracks.add(
      {
        title: cleanTitle(title) ?? titleFromFileName(file.name),
        fileName: m4aName(file.name),
        mime: 'audio/mp4',
        bytes: blob.size,
        durationSec: buffer.duration,
        sampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
        peaks,
      },
      blob,
    );

    store.set({
      tracks: [...store.get().tracks, record],
      loading: `reading ${record.title}…`,
      loadingId: record.id,
    });

    try {
      await audio.load(buffer);
      await tracks.touch(record.id);
      store.set({
        currentId: record.id,
        position: 0,
        playing: false,
        loading: null,
        loadingId: null,
        error: null,
        scrubbing: false,
      });
      playhead.kick();
      haptic();
    } catch {
      showError("couldn't read that file — try mp3, m4a or wav");
    }
    void libraryView.refreshUsage();
  } catch (error) {
    if (error instanceof SilentRecordingError) {
      showError('that recording has no sound — apple music mutes screen recordings');
    } else if (error instanceof ExtractError) {
      showError(
        error.kind === 'no-audio'
          ? 'that recording has no audio track'
          : 'could not read that recording',
      );
    } else {
      const quota = error instanceof DOMException && error.name === 'QuotaExceededError';
      showError(quota ? 'out of space — delete a piece first' : 'could not read that recording');
    }
  } finally {
    trimSheet.close();
    if (store.get().loading !== null) store.set({ loading: null });
  }
}

async function importFiles(files: File[], options: ImportOptions = {}): Promise<void> {
  if (!library || !engine) {
    showError('library unavailable');
    return;
  }
  // one decode at a time: a drop while a library load runs would interleave engine.load
  if (store.get().loadingId !== null) return;
  const single = files.length === 1 ? files[0] : null;
  const explicit = single ? cleanTitle(options.title ?? '') : null;
  const singleTitle = explicit ?? (single ? titleFromFileName(single.name) : null);

  if (single && isVideoFile(single)) {
    await importScreenRecording(single, explicit ?? titleFromFileName(single.name));
    return;
  }

  store.set({
    loading: singleTitle ? `reading ${singleTitle}…` : `reading ${files.length} files…`,
    error: null,
  });

  const added: TrackRecord[] = [];
  let first: { record: TrackRecord; buffer: AudioBuffer } | null = null;
  let skippedVideo = false;

  for (const file of files) {
    if (isVideoFile(file)) {
      skippedVideo = true;
      continue;
    }
    try {
      const buffer = await engine.decode(await file.arrayBuffer());
      if (tooLong(buffer.duration)) {
        showError(tooLongMessage());
        continue;
      }
      const record = await library.add(
        {
          title: explicit ?? titleFromFileName(file.name),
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
      showError(
        quota
          ? 'out of space — delete a piece first'
          : "couldn't read that file — try mp3, m4a or wav",
      );
    }
  }

  if (added.length > 0) {
    store.set({
      tracks: [...store.get().tracks, ...added],
      loading: first ? `reading ${first.record.title}…` : null,
      loadingId: first?.record.id ?? null,
    });
  } else {
    store.set({ loading: null, loadingId: null });
  }

  if (first) {
    try {
      await engine.load(first.buffer);
      await library.touch(first.record.id);
      store.set({
        currentId: first.record.id,
        position: 0,
        playing: false,
        loading: null,
        loadingId: null,
      });
      playhead.kick();
      haptic();
    } catch {
      showError("couldn't read that file — try mp3, m4a or wav");
    }
  }

  if (skippedVideo) showError('add screen recordings one at a time');
  void libraryView.refreshUsage();
}

function finishPlayback(): void {
  engine?.pause();
  store.set({ playing: false, position: engine?.duration() ?? 0 });
  playhead.kick();
}

async function bootFixture(): Promise<void> {
  if (!engine) return;
  const melody = melodyChannels(12, 44100);
  const blob = wavBlob([melody.left, melody.right], melody.sampleRate);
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
    sampleRate: melody.sampleRate,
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
    engine.onEnd(finishPlayback);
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

refs.titleText.addEventListener('click', openLibrary);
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

// playback continues while the tab is hidden; rAF does not, so redraw on return
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const total = engine?.duration() ?? 0;
  if (engine?.isPlaying() && total > 0 && engine.position() >= total - 0.02) {
    finishPlayback();
    return;
  }
  playhead.kick();
  mediaSession.sync();
});

window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  mediaSession.dispose();
  keepAlive?.dispose();
});

const observe = new ResizeObserver(() => playhead.frame());
observe.observe(refs.canvas);

// ios scrolls the page by the status bar height after landscape -> portrait
function resetScroll(): void {
  window.scrollTo(0, 0);
  requestAnimationFrame(() => window.scrollTo(0, 0));
  window.setTimeout(() => window.scrollTo(0, 0), 250);
}

window.addEventListener('orientationchange', () => {
  resetScroll();
  playhead.frame();
});
fitViewport(root);
window.visualViewport?.addEventListener('resize', resetScroll);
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
