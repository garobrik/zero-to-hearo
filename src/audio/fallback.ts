import type { AudioEngine, AudioStats } from './engine';
import { createAudioContext } from './context';
import { wavBlob } from './wav';
import { read } from '../lib/debugSettings';
import { tooLong } from '../lib/limits';

export function createFallbackEngine(): AudioEngine {
  const audio = new Audio();
  audio.preservesPitch = true;
  audio.preload = 'auto';

  const settings = read();
  let ctx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let frame = new Float32Array(2048);
  let url: string | null = null;
  let duration = 0;
  let pendingSeek: number | null = null;
  const endCbs = new Set<() => void>();

  audio.addEventListener('ended', () => {
    for (const cb of [...endCbs]) cb();
  });
  audio.addEventListener('loadedmetadata', () => {
    if (pendingSeek === null) return;
    audio.currentTime = pendingSeek;
    pendingSeek = null;
  });

  const clamp = (sec: number): number =>
    Math.min(Math.max(Number.isFinite(sec) ? sec : 0, 0), duration);

  const graph = (): void => {
    if (ctx) return;
    ctx = createAudioContext(settings.rate);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    frame = new Float32Array(analyser.fftSize);
    ctx.createMediaElementSource(audio).connect(analyser);
    analyser.connect(ctx.destination);
  };

  return {
    kind: 'element',
    decode: (data) => new OfflineAudioContext(2, 1, 44100).decodeAudioData(data),
    async load(buffer) {
      if (tooLong(buffer.duration)) throw new Error('too long');
      const channels: Float32Array[] = [];
      for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(wavBlob(channels, buffer.sampleRate));
      duration = buffer.duration;
      pendingSeek = null;
      audio.src = url;
      audio.load();
      graph();
      ctx?.resume().catch(() => undefined);
    },
    play() {
      ctx?.resume().catch(() => undefined);
      audio.play().catch(() => undefined);
    },
    pause() {
      audio.pause();
    },
    seek(sec) {
      const target = clamp(sec);
      if (audio.readyState > 0) audio.currentTime = target;
      else pendingSeek = target;
    },
    setRate(rate) {
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
    },
    setPitch() {},
    position: () => clamp(audio.currentTime),
    duration: () => duration,
    isPlaying: () => !audio.paused && !audio.ended,
    stats(): AudioStats {
      return {
        kind: 'element',
        sampleRate: ctx?.sampleRate ?? 0,
        baseLatency: ctx?.baseLatency ?? 0,
        outputLatency: ctx?.outputLatency ?? 0,
        latency: 0,
        blockMs: 0,
        interval: 0,
        drift: 0,
        lateQuanta: 0,
        mono: false,
        preset: 'aligned',
        directFeed: false,
      };
    },
    onEnd(cb) {
      endCbs.add(cb);
      return () => endCbs.delete(cb);
    },
    analyse() {
      analyser?.getFloatTimeDomainData(frame);
      return frame;
    },
    dispose() {
      endCbs.clear();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (url) URL.revokeObjectURL(url);
      url = null;
      ctx?.close().catch(() => undefined);
    },
  };
}
