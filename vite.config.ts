import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const NOTICES = [
  'THIRD_PARTY.md',
  'LICENSE-fonts.txt',
  'LICENSE-signalsmith.txt',
  'LICENSE-mediabunny.txt',
];

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'copy-licenses',
      apply: 'build',
      closeBundle() {
        copyFileSync(resolve('LICENSE'), resolve('dist', 'LICENSE.txt'));
        copyFileSync(resolve('LICENSE'), resolve('dist', 'LICENSE'));
        for (const file of NOTICES) copyFileSync(resolve(file), resolve('dist', file));
      },
    },
  ],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
