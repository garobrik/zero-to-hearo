declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    active?: boolean;
    input?: number;
    output?: number;
    rate?: number;
    semitones?: number;
    loopStart?: number;
    loopEnd?: number;
  }

  export interface StretchConfig {
    blockMs?: number;
    intervalMs?: number;
    splitComputation?: boolean;
    preset?: 'default' | 'cheaper' | null;
  }

  export interface StretchNode extends AudioWorkletNode {
    configure(config: StretchConfig): Promise<unknown>;
    schedule(segment: StretchSchedule): Promise<unknown>;
    addBuffers(buffers: Float32Array[]): Promise<number>;
    dropBuffers(): Promise<{ start: number; end: number }>;
    setUpdateInterval(seconds: number, cb: (inputTime: number) => void): Promise<unknown>;
    latency(): Promise<number>;
  }

  export default function SignalsmithStretch(
    ctx: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<StretchNode>;
}
