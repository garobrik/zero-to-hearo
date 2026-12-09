import { formatBytes, formatTime } from '../lib/format';
import type { ShellRefs } from './shell';
import { SPEEDS } from './shell';

export type Speed = (typeof SPEEDS)[number];

export interface TrackView {
  id: string;
  title: string;
  mime: string;
  bytes: number;
  durationSec: number;
  peaks?: Float32Array;
}

export interface RenderState {
  tracks: TrackView[];
  currentId: string | null;
  position: number;
  playing: boolean;
  rate: Speed;
  scrubbing: boolean;
  libraryOpen?: boolean;
}

const MIME_LABELS: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/opus': 'opus',
};

function shortMime(mime: string): string {
  const key = mime.toLowerCase().split(';')[0]?.trim() ?? '';
  return MIME_LABELS[key] ?? key.split('/')[1] ?? 'audio';
}

function spokenTime(sec: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  parts.push(`${m} minute${m === 1 ? '' : 's'}`);
  parts.push(`${s} second${s === 1 ? '' : 's'}`);
  return parts.join(' ');
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function renderFromState(refs: ShellRefs, state: RenderState): void {
  const track = state.tracks.find((t) => t.id === state.currentId) ?? null;
  const loaded = track !== null;
  const duration = track?.durationSec ?? 0;
  const position = loaded ? clamp(state.position, 0, duration) : 0;

  refs.title.textContent = track?.title ?? 'nothing loaded';
  refs.meta.textContent = track
    ? `${formatTime(track.durationSec)} · ${shortMime(track.mime)} · ${formatBytes(track.bytes)}`
    : 'add audio to begin';
  refs.meta.hidden = !loaded;
  refs.emptyHint.hidden = loaded;
  refs.libOpen.setAttribute('aria-expanded', String(Boolean(state.libraryOpen)));

  refs.speeds.forEach((button, i) => {
    const selected = SPEEDS[i] === state.rate;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-checked', String(selected));
    button.disabled = !loaded;
  });

  refs.skipBack.disabled = !loaded;
  refs.play.disabled = !loaded;
  refs.skipFwd.disabled = !loaded;
  refs.play.dataset.state = state.playing ? 'playing' : 'paused';
  refs.play.setAttribute('aria-label', state.playing ? 'pause' : 'play');

  refs.scrub.classList.toggle('is-empty', !loaded);
  refs.elapsed.textContent = formatTime(position, { centis: state.scrubbing });
  refs.total.textContent = formatTime(duration);

  refs.canvas.setAttribute('aria-valuemin', '0');
  refs.canvas.setAttribute('aria-valuemax', String(duration));
  refs.canvas.setAttribute('aria-valuenow', String(Math.round(position * 100) / 100));
  refs.canvas.setAttribute('aria-valuetext', spokenTime(position));
  refs.canvas.setAttribute('aria-disabled', String(!loaded));
}
