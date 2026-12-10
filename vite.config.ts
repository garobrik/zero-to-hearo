import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

function gitOutput(args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function buildCommit(): string {
  const ci = process.env.GITHUB_SHA?.trim();
  if (ci) return ci.slice(0, 7).toLowerCase();
  const head = gitOutput(['rev-parse', '--short=7', 'HEAD']);
  if (!head) return 'unknown';
  return gitOutput(['status', '--porcelain']) ? `${head}-dirty` : head;
}

const NOTICES = [
  'THIRD_PARTY.md',
  'LICENSE-fonts.txt',
  'LICENSE-signalsmith.txt',
  'LICENSE-mediabunny.txt',
];

export default defineConfig({
  base: './',
  define: { __COMMIT__: JSON.stringify(buildCommit()) },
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
