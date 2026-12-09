import { describe, expect, it } from 'vitest';
import { cleanTitle, downloadName, titleFromFileName } from '../src/lib/trackTitle';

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

describe('cleanTitle', () => {
  it('trims and collapses internal whitespace', () => {
    expect(cleanTitle('  my   étude \n ')).toBe('my étude');
    expect(cleanTitle('a\tb\rc')).toBe('a b c');
  });

  it('strips control characters', () => {
    expect(cleanTitle('a\u0000b\u0007c')).toBe('a b c');
    expect(cleanTitle('line\nbreak\u007f')).toBe('line break');
  });

  it('leaves unicode, case and punctuation alone', () => {
    expect(cleanTitle('Jóga (Live) — Björk')).toBe('Jóga (Live) — Björk');
    expect(cleanTitle('Nocturne in E-flat, Op. 9 No. 2')).toBe('Nocturne in E-flat, Op. 9 No. 2');
  });

  it('rejects empty and whitespace-only titles', () => {
    expect(cleanTitle('')).toBeNull();
    expect(cleanTitle('   ')).toBeNull();
    expect(cleanTitle('\n\t ')).toBeNull();
    expect(cleanTitle('\u0000\u0007')).toBeNull();
  });

  it('caps a title at 120 characters', () => {
    expect(cleanTitle('x'.repeat(200))).toBe('x'.repeat(120));
    expect(cleanTitle('é'.repeat(200))).toHaveLength(120);
  });

  it('caps without splitting a surrogate pair', () => {
    const capped = cleanTitle('😀'.repeat(200));
    expect(capped).not.toBeNull();
    expect(Array.from(capped ?? '')).toHaveLength(120);
    expect(capped?.endsWith('\ud83d')).toBe(false);
  });

  it('does not leave a trailing space after capping', () => {
    const capped = cleanTitle(`${'a'.repeat(119)} b`);
    expect(capped).toBe('a'.repeat(119));
  });
});

describe('downloadName', () => {
  it('keeps a clean title and the original extension', () => {
    expect(downloadName('Nocturne in E-flat', 'nocturne.m4a')).toBe('Nocturne-in-E-flat.m4a');
    expect(downloadName('tone-12s', 'tone-12s.wav')).toBe('tone-12s.wav');
  });

  it('keeps unicode letters and punctuation', () => {
    expect(downloadName('Björk – Jóga (Live)', 'joga.flac')).toBe('Björk-Jóga-(Live).flac');
    expect(downloadName('my étude', 'x.wav')).toBe('my-étude.wav');
  });

  it('replaces unsafe filename characters and collapses runs', () => {
    expect(downloadName('a/b\\c:d*e?f"g<h>i|j', 'x.mp3')).toBe('a-b-c-d-e-f-g-h-i-j.mp3');
    expect(downloadName('/song/', 'x.wav')).toBe('song.wav');
    expect(downloadName('a\u0000b\u0007c', 'x.wav')).toBe('a-b-c.wav');
  });

  it('falls back to audio when nothing usable is left', () => {
    expect(downloadName('   ', 'x.mp3')).toBe('audio.mp3');
    expect(downloadName('///', 'x.flac')).toBe('audio.flac');
  });

  it('preserves the extension, including none', () => {
    expect(downloadName('Song', 'Song')).toBe('Song');
    expect(downloadName('Song', '.flac')).toBe('Song');
    expect(downloadName('Song', 'take.flac')).toBe('Song.flac');
  });

  it('keeps dots inside the title and takes only the last extension', () => {
    expect(downloadName('Live 9.30', 'track.name.wav')).toBe('Live-9.30.wav');
  });

  it('caps the whole name near eighty characters', () => {
    const name = downloadName('x'.repeat(200), 'x.flac');
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith('.flac')).toBe(true);
  });
});
