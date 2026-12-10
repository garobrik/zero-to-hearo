import SignalsmithStretch from './signalsmith-stretch.mjs';
import type { StretchNode } from './signalsmith-stretch.mjs';
import { clockNow, clockPause, clockRate, clockSeek, clockStart } from './clock';
import type { Clock } from './clock';
import { createFallbackEngine } from './fallback';
import {
  BIG_HOP_SECONDS,
  BLOCK_MS,
  CHEAP_BLOCK_MS,
  CHEAP_INTERVAL_MS,
  SMALL_BLOCK_MS,
  intervalMsFor,
  intervalSamplesFor,
} from './stretchConfig';
import { createAudioContext } from './context';
import { read } from '../lib/debugSettings';
import type { DebugSettings } from '../lib/debugSettings';
import { tooLong } from '../lib/limits';

export type StretchPreset = 'aligned' | 'cheaper';

export interface AudioStats {
  kind: 'stretch' | 'element';
  sampleRate: number;
  baseLatency: number;
  outputLatency: number;
  latency: number;
  blockMs: number;
  interval: number;
  drift: number;
  lateQuanta: number;
  mono: boolean;
  preset: StretchPreset;
  directFeed: boolean;
}

export interface AudioEngine {
  readonly kind: 'stretch' | 'element';
  decode(data: ArrayBuffer): Promise<AudioBuffer>;
  load(buffer: AudioBuffer): Promise<void>;
  play(): void;
  pause(): void;
  seek(sec: number): void;
  setRate(rate: number): void;
  setPitch(semitones: number): void;
  position(): number;
  duration(): number;
  isPlaying(): boolean;
  stats(): AudioStats;
  onEnd(cb: () => void): () => void;
  analyse(): Float32Array;
  dispose(): void;
}

const LEAD = 0.02;
const REPORTED_LEAD = 0.1;
const DRIFT_LIMIT = 0.35;
const END_SLACK = 0.02;

interface StretchSettings {
  mono: boolean;
  preset: StretchPreset;
  blockMs: number;
  interval: number;
  directFeed: boolean;
}

function stretchSettings(settings: DebugSettings, sampleRate: number): StretchSettings {
  if (settings.cheap) {
    return {
      mono: settings.mono,
      preset: 'cheaper',
      blockMs: CHEAP_BLOCK_MS,
      interval: Math.round((CHEAP_INTERVAL_MS / 1000) * sampleRate),
      directFeed: settings.directFeed,
    };
  }
  return {
    mono: settings.mono,
    preset: 'aligned',
    blockMs: settings.smallBlock ? SMALL_BLOCK_MS : BLOCK_MS,
    interval:
      settings.bigHop && !settings.smallBlock
        ? intervalSamplesFor(sampleRate, BIG_HOP_SECONDS)
        : intervalSamplesFor(sampleRate),
    directFeed: settings.directFeed,
  };
}

function mixToMono(channels: Float32Array[]): Float32Array[] {
  if (channels.length <= 1) return channels;
  const length = channels[0]!.length;
  const mono = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i++) mono[i] += channel[i]! / channels.length;
  }
  return [mono];
}

class StretchEngine implements AudioEngine {
  readonly kind = 'stretch' as const;
  private clock: Clock = {
    playing: false,
    position: 0,
    t0: 0,
    p0: 0,
    rate: 1,
    duration: 0,
  };
  private readonly endCbs = new Set<() => void>();
  private readonly frame: Float32Array<ArrayBuffer>;
  private timer: ReturnType<typeof setInterval> | null = null;
  private fresh = true;
  private drift = 0;
  private lateQuanta = 0;

  constructor(
    private readonly ctx: AudioContext,
    private readonly node: StretchNode,
    private readonly gain: GainNode,
    private readonly analyser: AnalyserNode,
    private readonly stretchLatency: number,
    private readonly settings: StretchSettings,
  ) {
    this.frame = new Float32Array(analyser.fftSize);
    gain.gain.value = 0;
    void node.setUpdateInterval(0.25, (reported, lateQuanta) => this.report(reported, lateQuanta));
  }

  private report(reported: number, lateQuanta: number): void {
    if (Number.isFinite(lateQuanta)) this.lateQuanta = lateQuanta;
    this.guard(reported);
  }

  private guard(reported: number): void {
    if (!this.clock.playing) return;
    const now = this.ctx.currentTime;
    const position = clockNow(this.clock, now);
    // second end trigger: setInterval is throttled in a hidden tab, worklet messages are not
    if (this.clock.duration > 0 && position >= this.clock.duration - END_SLACK) {
      this.finish();
      return;
    }
    const target = Math.min(Math.max(reported - REPORTED_LEAD, 0), this.clock.duration);
    const drift = Math.abs(target - position);
    if (drift > this.drift) this.drift = drift;
    if (drift > DRIFT_LIMIT) {
      this.clock = { ...this.clock, position: target, p0: target, t0: now };
    }
  }

  decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(data);
  }

  async load(buffer: AudioBuffer): Promise<void> {
    if (tooLong(buffer.duration)) throw new Error('too long');
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    await this.node.dropBuffers();
    await this.node.addBuffers(this.settings.mono ? mixToMono(channels) : channels);
    const now = this.ctx.currentTime;
    this.clock = {
      playing: false,
      position: 0,
      t0: now,
      p0: 0,
      rate: this.clock.rate,
      duration: buffer.duration,
    };
    this.fresh = true;
    this.stopTicker();
    void this.node.schedule({ active: false, input: 0 });
    this.setGain(0);
    this.ctx.resume().catch(() => undefined);
  }

  play(): void {
    this.ctx.resume().catch(() => undefined);
    const now = this.ctx.currentTime;
    if (this.clock.playing) return;
    this.drift = 0;
    this.lateQuanta = 0;
    const atEnd = this.clock.duration > 0 && clockNow(this.clock, now) >= this.clock.duration;
    const lead = this.fresh || atEnd ? 0 : LEAD;
    this.clock = clockStart(this.clock, now);
    void this.node.schedule({
      active: true,
      input: this.clock.position,
      rate: this.clock.rate,
      output: now + lead,
    });
    this.fresh = false;
    this.setGain(1);
    this.startTicker();
  }

  pause(): void {
    const now = this.ctx.currentTime;
    this.clock = clockPause(this.clock, now);
    this.stopTicker();
    void this.node.schedule({ active: false, input: this.clock.position });
    this.setGain(0);
  }

  seek(sec: number): void {
    const now = this.ctx.currentTime;
    this.clock = clockSeek(this.clock, now, sec);
    if (this.clock.playing) {
      void this.node.schedule({
        active: true,
        input: this.clock.position,
        rate: this.clock.rate,
        output: now,
      });
    } else {
      void this.node.schedule({ active: false, input: this.clock.position });
    }
  }

  setRate(rate: number): void {
    const now = this.ctx.currentTime;
    this.clock = clockRate(this.clock, now, rate);
    void this.node.schedule({
      rate,
      input: this.clock.position,
      active: this.clock.playing,
    });
  }

  setPitch(semitones: number): void {
    void this.node.schedule({ semitones });
  }

  position(): number {
    return clockNow(this.clock, this.ctx.currentTime);
  }

  duration(): number {
    return this.clock.duration;
  }

  isPlaying(): boolean {
    return this.clock.playing;
  }

  stats(): AudioStats {
    return {
      kind: this.kind,
      sampleRate: this.ctx.sampleRate,
      baseLatency: this.ctx.baseLatency,
      outputLatency: this.ctx.outputLatency,
      latency: this.stretchLatency,
      blockMs: this.settings.blockMs,
      interval: this.settings.interval,
      drift: this.drift,
      lateQuanta: this.lateQuanta,
      mono: this.settings.mono,
      preset: this.settings.preset,
      directFeed: this.settings.directFeed,
    };
  }

  onEnd(cb: () => void): () => void {
    this.endCbs.add(cb);
    return () => this.endCbs.delete(cb);
  }

  analyse(): Float32Array {
    this.analyser.getFloatTimeDomainData(this.frame);
    return this.frame;
  }

  dispose(): void {
    this.stopTicker();
    this.endCbs.clear();
    this.node.disconnect();
    this.gain.disconnect();
    this.analyser.disconnect();
    this.ctx.close().catch(() => undefined);
  }

  private setGain(target: number): void {
    // the stretcher's inactive tail is not exactly zero, so fade the output here
    const now = this.ctx.currentTime;
    const gain = this.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    if (target === 0) gain.linearRampToValueAtTime(0, now + 0.02);
    else gain.setValueAtTime(1, now);
  }

  private startTicker(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.tick(), 100);
  }

  private stopTicker(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  private tick(): void {
    if (!this.clock.playing) {
      this.stopTicker();
      return;
    }
    if (this.clock.duration <= 0) return;
    if (this.position() < this.clock.duration - END_SLACK) return;
    this.finish();
  }

  private finish(): void {
    this.pause();
    for (const cb of [...this.endCbs]) cb();
  }
}

async function createStretchEngine(): Promise<AudioEngine> {
  const settings = read();
  const ctx = createAudioContext(settings.rate);
  const setup = stretchSettings(settings, ctx.sampleRate);
  try {
    const node = await SignalsmithStretch(ctx, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [setup.mono ? 1 : 2],
      processorOptions: { directFeed: setup.directFeed },
    });
    if (settings.cheap) {
      await node.configure({ preset: 'cheaper' });
    } else {
      await node.configure({
        blockMs: setup.blockMs,
        intervalMs: intervalMsFor(ctx.sampleRate, setup.interval),
        splitComputation: true,
      });
    }
    const stretchLatency = await node.latency().catch(() => 0);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    const gain = ctx.createGain();
    node.connect(gain);
    gain.connect(analyser);
    analyser.connect(ctx.destination);
    return new StretchEngine(ctx, node, gain, analyser, stretchLatency, setup);
  } catch (error) {
    ctx.close().catch(() => undefined);
    throw error;
  }
}

export async function createEngine(): Promise<AudioEngine> {
  const supported =
    typeof AudioContext !== 'undefined' &&
    typeof AudioWorklet !== 'undefined' &&
    typeof WebAssembly !== 'undefined';
  if (supported) {
    try {
      return await createStretchEngine();
    } catch {
      // fall through to the element engine
    }
  }
  return createFallbackEngine();
}
