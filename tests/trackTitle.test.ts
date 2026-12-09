import { describe, expect, it } from 'vitest';
import { titleFromFileName } from '../src/lib/trackTitle';

describe('titleFromFileName', () => {
  it('strips the extension and keeps the file casing', () => {
    expect(titleFromFileName('MiXeD Case.WAV')).toBe('MiXeD Case');
    expect(titleFromFileName('song.flac')).toBe('song');
  });

  it('turns underscores into single spaces', () => {
    expect(titleFromFileName('my_great_song.mp3')).toBe('my great song');
    expect(titleFromFileName('a__b.wav')).toBe('a b');
  });

  it('collapses repeated whitespace and trims', () => {
    expect(titleFromFileName('  spaced   out  .wav')).toBe('spaced out');
    expect(titleFromFileName('tabs\tand\nnewlines.mp3')).toBe('tabs and newlines');
  });

  it('drops a leading track number', () => {
    expect(titleFromFileName('01 Intro.mp3')).toBe('Intro');
    expect(titleFromFileName('01. Intro.mp3')).toBe('Intro');
    expect(titleFromFileName('01 - Intro.mp3')).toBe('Intro');
    expect(titleFromFileName('1_Intro.mp3')).toBe('Intro');
    expect(titleFromFileName('02 – Intro.mp3')).toBe('Intro');
  });

  it('keeps a leading number that is part of the title', () => {
    expect(titleFromFileName('1979.mp3')).toBe('1979');
    expect(titleFromFileName('01Intro.mp3')).toBe('01Intro');
  });

  it('leaves an already-clean name alone', () => {
    expect(titleFromFileName('Clean Name.mp3')).toBe('Clean Name');
    expect(titleFromFileName('Artist - Song')).toBe('Artist - Song');
    expect(titleFromFileName('Mr. Brightside.mp3')).toBe('Mr. Brightside');
  });

  it('keeps unicode intact', () => {
    expect(titleFromFileName('Björk – Jóga (Live).flac')).toBe('Björk – Jóga (Live)');
    expect(titleFromFileName('日本語_タイトル.mp3')).toBe('日本語 タイトル');
  });

  it('returns untitled for empty or junk names', () => {
    expect(titleFromFileName('')).toBe('untitled');
    expect(titleFromFileName('.mp3')).toBe('untitled');
    expect(titleFromFileName('   ')).toBe('untitled');
    expect(titleFromFileName('___')).toBe('untitled');
    expect(titleFromFileName('01 - ')).toBe('untitled');
  });
});
