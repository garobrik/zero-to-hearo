import { mkdir, writeFile } from 'node:fs/promises';
import { wavBlob } from '../src/audio/wav';

const SAMPLE_RATE = 44100;
const SECONDS = 12;

export default async function globalSetup(): Promise<void> {
  const frames = SAMPLE_RATE * SECONDS;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const notes = [440, 660, 880];
  const perNote = frames / notes.length;
  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const note = Math.min(notes.length - 1, Math.floor(i / perNote));
    const frequency = notes[note]!;
    const local = (i - note * perNote) / perNote;
    const envelope = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, local))), 0.55);
    left[i] = (0.3 * envelope * Math.sin(2 * Math.PI * frequency * t));
    right[i] = 0.3 * envelope * Math.sin(2 * Math.PI * frequency * t + 0.7);
  }
  await mkdir('e2e/.tmp', { recursive: true });
  const blob = wavBlob([left, right], SAMPLE_RATE);
  const data = Buffer.from(await blob.arrayBuffer());
  await writeFile('e2e/.tmp/tone-12s.wav', data);
  await writeFile('e2e/.tmp/second-tone.wav', data);
}
