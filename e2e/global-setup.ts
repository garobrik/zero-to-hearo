import { mkdir, writeFile } from 'node:fs/promises';
import { melodyChannels } from '../src/lib/melody';
import { wavBlob } from '../src/audio/wav';

async function write(name: string, seconds: number): Promise<void> {
  const melody = melodyChannels(seconds);
  const blob = wavBlob([melody.left, melody.right], melody.sampleRate);
  await writeFile(`e2e/.tmp/${name}`, Buffer.from(await blob.arrayBuffer()));
}

export default async function globalSetup(): Promise<void> {
  await mkdir('e2e/.tmp', { recursive: true });
  await write('tone-12s.wav', 12);
  await write('second-tone.wav', 7);
  await write('third-tone.wav', 21);
}
