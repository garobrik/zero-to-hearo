import type { AudioEngine, AudioStats } from './audio/engine';

export interface Qa {
  position(): number;
  duration(): number;
  playing(): boolean;
  rate(): number;
  trackId(): string | null;
  engineKind(): string;
  stats(): AudioStats | null;
  peak(): number;
}

export interface QaDeps {
  engine(): AudioEngine | null;
  state(): { trackId: string | null; playing: boolean; rate: number };
}

declare global {
  interface Window {
    __zth?: Qa;
    __zthEngine?: AudioEngine;
  }
}

function peakOf(engine: AudioEngine | null): number {
  if (!engine) return 0;
  const frame = engine.analyse();
  let peak = 0;
  for (let i = 0; i < frame.length; i++) {
    const value = Math.abs(frame[i] ?? 0);
    if (value > peak) peak = value;
  }
  return peak;
}

export function installQa(deps: QaDeps): void {
  if (typeof window === 'undefined') return;
  window.__zth = {
    position: () => deps.engine()?.position() ?? 0,
    duration: () => deps.engine()?.duration() ?? 0,
    playing: () => deps.engine()?.isPlaying() ?? deps.state().playing,
    rate: () => deps.state().rate,
    trackId: () => deps.state().trackId,
    engineKind: () => deps.engine()?.kind ?? 'none',
    stats: () => deps.engine()?.stats() ?? null,
    peak: () => peakOf(deps.engine()),
  };
}
