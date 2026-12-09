import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { ExtractError, extractAudioTrack, isVideoFile } from '../src/audio/extract';

const FIXTURE = 'e2e/fixtures/screen-recording.mov';

async function fixture(): Promise<Blob> {
  const bytes = await readFile(FIXTURE);
  return new Blob([new Uint8Array(bytes)], { type: 'video/quicktime' });
}

async function inspect(blob: Blob): Promise<{
  audio: number;
  video: number;
  duration: number;
}> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    return {
      audio: (await input.getAudioTracks()).length,
      video: (await input.getVideoTracks()).length,
      duration: await input.computeDuration(),
    };
  } finally {
    input.dispose();
  }
}

describe('extractAudioTrack', () => {
  it('demuxes the audio-only MP4 from a real iOS-style screen recording', async () => {
    const source = await fixture();
    const output = await extractAudioTrack(source);

    expect(output.type).toBe('audio/mp4');
    expect(output.size).toBeLessThan(source.size);
    const probe = await inspect(output);
    expect(probe.audio).toBe(1);
    expect(probe.video).toBe(0);
    expect(Math.abs(probe.duration - 12)).toBeLessThanOrEqual(0.05);
  });

  it('trims a range without re-encoding the audio', async () => {
    const source = await fixture();
    const output = await extractAudioTrack(source, { start: 2, end: 8 });

    const probe = await inspect(output);
    expect(probe.audio).toBe(1);
    expect(probe.video).toBe(0);
    expect(Math.abs(probe.duration - 6)).toBeLessThanOrEqual(0.05);
  });

  it('throws a typed error for media it cannot read', async () => {
    const junk = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6])], { type: 'video/quicktime' });
    await expect(extractAudioTrack(junk)).rejects.toMatchObject({
      name: 'ExtractError',
      kind: 'unreadable',
    });
    await expect(extractAudioTrack(junk)).rejects.toBeInstanceOf(ExtractError);
  });
});

describe('isVideoFile', () => {
  function file(name: string, type: string): File {
    return new File([new Uint8Array(0)], name, { type });
  }

  it('accepts screen recordings and other video containers', () => {
    expect(isVideoFile(file('cap.mov', 'video/quicktime'))).toBe(true);
    expect(isVideoFile(file('cap.mov', ''))).toBe(true);
    expect(isVideoFile(file('cap.mp4', ''))).toBe(true);
    expect(isVideoFile(file('cap.m4v', ''))).toBe(true);
    expect(isVideoFile(file('cap.webm', ''))).toBe(true);
    expect(isVideoFile(file('cap.mkv', ''))).toBe(true);
  });

  it('keeps audio files on the normal path', () => {
    expect(isVideoFile(file('song.m4a', 'audio/mp4'))).toBe(false);
    expect(isVideoFile(file('song.m4a', ''))).toBe(false);
    expect(isVideoFile(file('song.mp3', 'audio/mpeg'))).toBe(false);
    expect(isVideoFile(file('song.mp3', ''))).toBe(false);
  });

  it('treats mp4 as video unless it is explicitly audio/mp4', () => {
    expect(isVideoFile(file('audio.mp4', 'audio/mp4'))).toBe(false);
    expect(isVideoFile(file('audio.mp4', 'application/octet-stream'))).toBe(true);
  });
});
