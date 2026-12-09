import { formatBytes, formatTime } from '../lib/format';
import type { AppState, TrackRecord } from '../state';
import type { ShellRefs } from './shell';
import { SPEEDS } from './shell';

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

export function shortMime(mime: string): string {
  const key = mime.toLowerCase().split(';')[0]?.trim() ?? '';
  return MIME_LABELS[key] ?? key.split('/')[1] ?? 'audio';
}

export function spokenTime(sec: number): string {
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

export function trackOf(state: AppState): TrackRecord | null {
  return state.tracks.find((t) => t.id === state.currentId) ?? null;
}

export interface PositionSource {
  duration(): number;
  position(): number;
}

export function writtenPosition(state: AppState, engine: PositionSource | null): number {
  const track = trackOf(state);
  if (!track) return 0;
  if (engine && engine.duration() > 0) {
    return clamp(engine.position(), 0, track.durationSec);
  }
  return clamp(state.position, 0, track.durationSec);
}

export function progressAt(position: number, duration: number): number {
  if (!(duration > 0)) return 0;
  return clamp(position / duration, 0, 1);
}

export function setSliderAria(refs: ShellRefs, position: number, duration: number): void {
  refs.canvas.setAttribute('aria-valuemin', '0');
  refs.canvas.setAttribute('aria-valuemax', String(duration));
  refs.canvas.setAttribute('aria-valuenow', String(Math.round(position * 100) / 100));
  refs.canvas.setAttribute('aria-valuetext', spokenTime(position));
  refs.canvas.setAttribute('aria-disabled', String(duration <= 0));
}

export function fineLabel(fine: number): string {
  if (fine < 0.35) return 'fine';
  return `×${fine.toFixed(2)}`;
}

export function renderFromState(refs: ShellRefs, state: AppState): void {
  const track = trackOf(state);
  const loaded = track !== null;
  const duration = track?.durationSec ?? 0;
  const position = writtenPosition(state, null);

  refs.title.textContent = track?.title ?? 'nothing loaded';
  const notice = state.error ?? state.loading;
  if (notice) {
    refs.meta.textContent = notice;
    refs.meta.hidden = false;
    refs.meta.classList.toggle('is-error', Boolean(state.error));
  } else if (track) {
    refs.meta.textContent = `${formatTime(track.durationSec)} · ${shortMime(track.mime)} · ${formatBytes(track.bytes)}`;
    refs.meta.hidden = false;
    refs.meta.classList.remove('is-error');
  } else {
    refs.meta.textContent = '';
    refs.meta.hidden = true;
    refs.meta.classList.remove('is-error');
  }
  refs.emptyHint.hidden = loaded || Boolean(notice);
  refs.libOpen.setAttribute('aria-expanded', String(state.libraryOpen));

  refs.speeds.forEach((button, i) => {
    const selected = SPEEDS[i] === state.rate;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-checked', String(selected));
    button.disabled = !loaded;
  });

  refs.skipBack.disabled = !loaded;
  refs.skipFwd.disabled = !loaded;
  refs.play.disabled = false;
  refs.play.classList.toggle('is-empty', !loaded);
  refs.play.dataset.state = state.playing ? 'playing' : 'paused';
  refs.play.setAttribute('aria-label', state.playing ? 'pause' : 'play');
  refs.play.setAttribute('aria-pressed', String(state.playing));

  refs.scrub.classList.toggle('is-empty', !loaded);
  refs.scrub.classList.toggle('is-scrubbing', state.scrubbing);
  refs.elapsed.textContent = formatTime(position, { centis: state.scrubbing });
  if (state.scrubbing && state.fine < 0.999) {
    refs.total.textContent = fineLabel(state.fine);
    refs.total.classList.add('is-hud');
  } else {
    refs.total.textContent = formatTime(duration);
    refs.total.classList.remove('is-hud');
  }

  setSliderAria(refs, position, duration);
}
