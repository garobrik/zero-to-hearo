export interface ScrubOpts {
  duration: number;
  secPerPx: number;
  maxUpPx: number;
  floorRatio: number;
}

export interface ScrubSession {
  t: number;
  lastX: number;
  lastY: number;
  startY: number;
  fine: number;
  totalMove: number;
}

const TAP_PX = 8;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function secPerPxFor(duration: number, widthPx: number): number {
  // one playhead pixel per finger pixel: the waveform's own mapping
  const d = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const w = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 0;
  if (d === 0 || w === 0) return 0;
  return d / w;
}

export function fineFactor(dyUp: number, maxUpPx: number, floorRatio: number): number {
  if (!(maxUpPx > 0)) return 1;
  return Math.pow(floorRatio, clamp(dyUp, 0, maxUpPx) / maxUpPx);
}

export function beginScrub(t: number, x: number, y: number): ScrubSession {
  return { t, lastX: x, lastY: y, startY: y, fine: 1, totalMove: 0 };
}

export function scrubTo(s: ScrubSession, x: number, y: number, o: ScrubOpts): ScrubSession {
  const fine = fineFactor(s.startY - y, o.maxUpPx, o.floorRatio);
  const dx = x - s.lastX;
  const dy = y - s.lastY;
  return {
    t: clamp(s.t + dx * o.secPerPx * fine, 0, o.duration),
    lastX: x,
    lastY: y,
    startY: s.startY,
    fine,
    totalMove: s.totalMove + Math.abs(dx) + Math.abs(dy),
  };
}

export function isTap(s: ScrubSession): boolean {
  return s.totalMove < TAP_PX;
}
