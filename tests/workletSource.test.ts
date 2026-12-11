import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('../src/audio/signalsmith-stretch.mjs', import.meta.url),
  'utf8',
);

function bracedBody(open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  throw new Error('unterminated body');
}

function methodBody(name: string): string {
  const start = source.indexOf(`\n\t\t${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  return bracedBody(source.indexOf('{', start));
}

describe('worklet hot path', () => {
  it('neither allocates nor closes over arrays in a quantum', () => {
    for (const name of ['process', 'copyInput']) {
      const body = methodBody(name);
      for (const pattern of [/new Float32Array/, /\.map\(/, /\.forEach\(/, /\.subarray\(/, /=>/]) {
        expect(body, `${name} ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});

describe('late quanta', () => {
  it('accumulates until playback restarts', () => {
    expect(methodBody('reportTime')).not.toMatch(/lateQuanta\s*=/);
    const start = source.indexOf('schedule: (objIn');
    expect(start).toBeGreaterThan(-1);
    expect(bracedBody(source.indexOf('{', start))).toMatch(
      /if \(obj\.active\) \{\s*this\.lateQuanta = 0;/,
    );
  });
});
