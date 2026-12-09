import { formatTime } from '../lib/format';
import { progressAt, setSliderAria } from './render';
import type { ShellRefs } from './shell';
import { drawWaveform } from './waveform';

export interface PlayheadOptions {
  refs: ShellRefs;
  position(): number;
  duration(): number;
  peaks(): Float32Array | null;
  seed(): string;
  centis(): boolean;
  active(): boolean;
}

export interface Playhead {
  kick(): void;
  frame(): void;
  stop(): void;
  running(): boolean;
}

export function createPlayhead(o: PlayheadOptions): Playhead {
  let handle = 0;
  let lastElapsed = '';
  let lastAria = -1;

  const frame = (): void => {
    handle = 0;
    const position = o.position();
    const duration = o.duration();
    const progress = progressAt(position, duration);
    drawWaveform(o.refs.canvas, { peaks: o.peaks(), progress, seed: o.seed() });
    const elapsed = formatTime(position, { centis: o.centis() });
    if (elapsed !== lastElapsed) {
      lastElapsed = elapsed;
      o.refs.elapsed.textContent = elapsed;
    }
    const aria = Math.round(position * 100);
    if (aria !== lastAria) {
      lastAria = aria;
      setSliderAria(o.refs, position, duration);
    }
    if (o.active()) handle = requestAnimationFrame(frame);
  };

  return {
    frame,
    kick() {
      if (handle === 0) handle = requestAnimationFrame(frame);
    },
    stop() {
      if (handle !== 0) cancelAnimationFrame(handle);
      handle = 0;
    },
    running: () => handle !== 0,
  };
}
