import type { AudioEngine } from '../audio/engine';
import { beginScrub, isTap, scrubTo, secPerPxFor } from '../lib/scrub';
import type { ScrubOpts, ScrubSession } from '../lib/scrub';
import type { Store } from '../state';
import type { Playhead } from './playhead';
import type { ShellRefs } from './shell';

export interface ScrubberDeps {
  refs: ShellRefs;
  store: Store;
  engine(): AudioEngine | null;
  duration(): number;
  playhead: Playhead;
  seekTo(seconds: number): void;
}

export interface Scrubber {
  session(): ScrubSession | null;
}

const SEEK_INTERVAL = 55;
const FLOOR_RATIO = 0.035;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function wireScrubber(deps: ScrubberDeps): Scrubber {
  const { refs, store } = deps;
  const canvas = refs.canvas;
  let session: ScrubSession | null = null;
  let pointerId = -1;
  let wasPlaying = false;
  let lastSeek = 0;

  const opts = (): ScrubOpts => {
    const duration = deps.duration();
    return {
      duration,
      secPerPx: secPerPxFor(duration, canvas.clientWidth || 1),
      maxUpPx: 0.6 * window.innerHeight,
      floorRatio: FLOOR_RATIO,
    };
  };

  const local = (event: PointerEvent | WheelEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const release = (event: PointerEvent, cancelled: boolean): void => {
    if (!session || event.pointerId !== pointerId) return;
    const engine = deps.engine();
    const duration = deps.duration();
    const active = session;
    let target = active.t;
    if (!cancelled && isTap(active) && duration > 0) {
      const width = canvas.clientWidth || 1;
      target = clamp((local(event).x / width) * duration, 0, duration);
    }
    session = null;
    pointerId = -1;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    engine?.seek(target);
    store.set({
      scrubbing: false,
      fine: 1,
      position: target,
      playing: engine?.isPlaying() ?? false,
    });
    deps.playhead.kick();
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const engine = deps.engine();
    if (!engine || session || deps.duration() <= 0) return;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    pointerId = event.pointerId;
    wasPlaying = engine.isPlaying();
    lastSeek = 0;
    const point = local(event);
    session = beginScrub(engine.position(), point.x, point.y);
    store.set({ scrubbing: true, fine: 1, position: session.t });
    deps.playhead.kick();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!session || event.pointerId !== pointerId) return;
    const point = local(event);
    session = scrubTo(session, point.x, point.y, opts());
    store.set({ position: session.t, fine: session.fine });
    const engine = deps.engine();
    if (engine && wasPlaying) {
      const now = performance.now();
      if (now - lastSeek >= SEEK_INTERVAL) {
        lastSeek = now;
        engine.seek(session.t);
      }
    }
    deps.playhead.kick();
  });

  for (const type of ['pointerup', 'pointercancel'] as const) {
    canvas.addEventListener(type, (event) => release(event, type === 'pointercancel'));
  }

  canvas.addEventListener(
    'wheel',
    (event) => {
      const duration = deps.duration();
      const engine = deps.engine();
      if (!engine || duration <= 0) return;
      const delta = event.shiftKey ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      event.preventDefault();
      const target = clamp(
        engine.position() + delta * secPerPxFor(duration, canvas.clientWidth || 1),
        0,
        duration,
      );
      engine.seek(target);
      store.set({ position: target, playing: engine.isPlaying() });
      deps.playhead.kick();
    },
    { passive: false },
  );

  canvas.addEventListener('keydown', (event) => {
    const duration = deps.duration();
    const engine = deps.engine();
    if (!engine || duration <= 0) return;
    const step = event.shiftKey ? 5 : 1;
    let target: number | null = null;
    if (event.key === 'ArrowLeft') target = engine.position() - step;
    else if (event.key === 'ArrowRight') target = engine.position() + step;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = duration;
    if (target === null) return;
    event.preventDefault();
    deps.seekTo(target);
  });

  return { session: () => session };
}
