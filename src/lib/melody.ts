const PITCHES = [220, 246.94, 293.66, 349.23, 392, 440, 523.25, 587.33];
const LEVELS = [0.55, 0.9, 0.68, 1, 0.6, 0.96, 0.74, 0.5];
const ON_SECONDS = 0.52;
const SPACING = 1.45;
const NOTE_SECONDS = 0.18;

export interface Melody {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  seconds: number;
}

export function melodyChannels(seconds = 12, sampleRate = 44100): Melody {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 44100;
  const frames = Math.round(safeSeconds * safeRate);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);

  const count = Math.floor((safeSeconds - ON_SECONDS) / SPACING) + 1;
  for (let note = 0; note < count; note++) {
    const onset = ON_SECONDS + note * SPACING;
    if (onset >= safeSeconds) break;
    const start = Math.round(onset * safeRate);
    const end = Math.min(frames, Math.round((onset + NOTE_SECONDS) * safeRate));
    const frequency = PITCHES[note % PITCHES.length]!;
    const level = LEVELS[note % LEVELS.length]!;
    const pan = Math.sin(note * 1.7) * 0.25;

    for (let i = start; i < end; i++) {
      const t = (i - start) / safeRate;
      const envelope = Math.exp(-t * 24) * (1 - Math.exp(-t * 260));
      const sample = level * envelope * Math.sin(2 * Math.PI * frequency * t);
      left[i] = sample * (0.75 + pan);
      right[i] = sample * (0.75 - pan);
    }
  }

  return { left, right, sampleRate: safeRate, seconds: safeSeconds };
}
