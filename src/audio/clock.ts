export interface Clock {
  playing: boolean;
  position: number;
  t0: number;
  p0: number;
  rate: number;
  duration: number;
}

function clamp(value: number, duration: number): number {
  const limit = Math.max(0, duration);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(value, limit);
}

export function clockNow(c: Clock, now: number): number {
  if (!c.playing) return clamp(c.position, c.duration);
  return clamp(c.p0 + (now - c.t0) * c.rate, c.duration);
}

export function clockStart(c: Clock, now: number, from?: number): Clock {
  const raw = from === undefined ? clockNow(c, now) : clamp(from, c.duration);
  const position = raw >= c.duration ? 0 : raw;
  return { ...c, playing: true, position, p0: position, t0: now };
}

export function clockPause(c: Clock, now: number): Clock {
  const position = clockNow(c, now);
  return { ...c, playing: false, position, p0: position, t0: now };
}

export function clockRate(c: Clock, now: number, rate: number): Clock {
  const position = clockNow(c, now);
  return { ...c, rate, position, p0: position, t0: now };
}

export function clockSeek(c: Clock, now: number, to: number): Clock {
  const position = clamp(to, c.duration);
  return { ...c, position, p0: position, t0: now };
}
