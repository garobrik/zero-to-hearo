import type { AudioEngine } from '../audio/engine';
import type { Speed, Store } from '../state';
import type { Playhead } from './playhead';
import { haptic } from './dom';
import type { ShellRefs } from './shell';
import { SPEEDS } from './shell';

export interface TransportDeps {
  refs: ShellRefs;
  store: Store;
  engine(): AudioEngine | null;
  playhead: Playhead;
  duration(): number;
  openLibrary(): void;
}

export interface Transport {
  toggle(): void;
  seekBy(seconds: number): void;
  seekTo(seconds: number): void;
  setRate(rate: Speed): void;
  cycleRate(direction: number): void;
}

const HOLD_DELAY = 380;
const HOLD_REPEAT = 110;

export function wireTransport(deps: TransportDeps): Transport {
  const { refs, store } = deps;

  function seekTo(seconds: number): void {
    const engine = deps.engine();
    const duration = deps.duration();
    const target = Math.min(duration, Math.max(0, Number.isFinite(seconds) ? seconds : 0));
    if (!engine) return;
    engine.seek(target);
    store.set({ position: target });
    deps.playhead.kick();
  }

  function seekBy(seconds: number): void {
    const engine = deps.engine();
    if (!engine) return;
    seekTo(engine.position() + seconds);
  }

  function toggle(): void {
    const engine = deps.engine();
    const loaded = store.get().currentId !== null;
    if (!loaded || !engine || engine.duration() <= 0) {
      deps.openLibrary();
      return;
    }
    if (engine.isPlaying()) {
      engine.pause();
      store.set({ playing: false, position: engine.position() });
    } else {
      engine.play();
      store.set({ playing: true, position: engine.position() });
    }
    deps.playhead.kick();
    haptic();
  }

  function setRate(rate: Speed, focus = false): void {
    const engine = deps.engine();
    if (!engine || store.get().currentId === null) return;
    const position = engine.position();
    engine.setRate(rate);
    store.set({ rate, position });
    if (focus) refs.speeds[SPEEDS.indexOf(rate)]?.focus();
    haptic();
  }

  function cycleRate(direction: number): void {
    const index = SPEEDS.indexOf(store.get().rate);
    const next = (index + direction + SPEEDS.length) % SPEEDS.length;
    const rate = SPEEDS[next];
    if (rate !== undefined) setRate(rate);
  }

  refs.play.addEventListener('click', toggle);

  const timers = new Map<HTMLButtonElement, { hold: number; repeat: number }>();

  const clearHold = (button: HTMLButtonElement): void => {
    const timer = timers.get(button);
    if (!timer) return;
    window.clearTimeout(timer.hold);
    window.clearInterval(timer.repeat);
    timers.delete(button);
  };

  const startHold = (button: HTMLButtonElement, delta: number): void => {
    clearHold(button);
    const hold = window.setTimeout(() => {
      const repeat = window.setInterval(() => seekBy(delta), HOLD_REPEAT);
      timers.set(button, { hold, repeat });
    }, HOLD_DELAY);
    timers.set(button, { hold, repeat: 0 });
  };

  const skips: [HTMLButtonElement, number][] = [
    [refs.skipBack, -5],
    [refs.skipFwd, 5],
  ];

  for (const [button, delta] of skips) {
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || button.disabled) return;
      seekBy(delta);
      startHold(button, delta);
    });
    button.addEventListener('click', (event) => {
      if (event.detail === 0) seekBy(delta);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      button.addEventListener(type, () => clearHold(button));
    }
  }

  window.addEventListener('blur', () => {
    for (const button of [...timers.keys()]) clearHold(button);
  });

  refs.speeds.forEach((button, index) => {
    const choose = (): void => {
      const rate = SPEEDS[index];
      if (rate !== undefined) setRate(rate);
    };
    button.addEventListener('click', choose);
    button.addEventListener('keydown', (event) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Home') {
        setRate(SPEEDS[0], true);
        return;
      }
      if (event.key === 'End') {
        setRate(SPEEDS[SPEEDS.length - 1]!, true);
        return;
      }
      const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      const next = (index + step + SPEEDS.length) % SPEEDS.length;
      const rate = SPEEDS[next];
      if (rate !== undefined) setRate(rate, true);
    });
  });

  return { toggle, seekBy, seekTo, setRate, cycleRate };
}
