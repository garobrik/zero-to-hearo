import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

const TONE = 'e2e/.tmp/tone-12s.wav';
const SECOND = 'e2e/.tmp/second-tone.wav';
const THIRD = 'e2e/.tmp/third-tone.wav';
const VIDEO = 'e2e/fixtures/screen-recording.mov';

test.beforeAll(async () => {
  await mkdir('screenshots', { recursive: true });
});

async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function boot(page: Page, url = '/'): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
  if (url.includes('fixture=1')) {
    await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
      timeout: 30_000,
    });
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
  await settle(page);
}

async function openLibrary(page: Page): Promise<void> {
  const library = page.locator('.library');
  if (!(await library.isVisible())) await page.locator('.lib-open').click();
  await expect(library).toBeVisible();
}

async function importFiles(page: Page, files: string[]): Promise<void> {
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(files);
  if (files.length === 1) await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(files.length);
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(0);
  await settle(page);
}

async function tapAt(page: Page, fraction: number): Promise<void> {
  const box = await page.locator('canvas.wave').boundingBox();
  if (!box) throw new Error('missing waveform canvas');
  await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
  await settle(page);
}

type DelayHook = { setDecodeDelay?: (ms: number) => void };

async function installDecodeDelay(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const settings = { delay: 0 };
    (window as unknown as DelayHook).setDecodeDelay = (ms: number) => {
      settings.delay = ms;
    };
    const proto = AudioContext.prototype as unknown as {
      decodeAudioData: (...args: unknown[]) => Promise<AudioBuffer>;
    };
    const original = proto.decodeAudioData;
    proto.decodeAudioData = function (this: AudioContext, ...args: unknown[]) {
      return new Promise<AudioBuffer>((resolve) => setTimeout(resolve, settings.delay)).then(() =>
        original.apply(this, args),
      );
    };
  });
}

async function slowDecode(page: Page, ms: number): Promise<void> {
  await page.evaluate((value) => {
    (window as unknown as DelayHook).setDecodeDelay?.(value);
  }, ms);
}

async function shot(page: Page, name: string): Promise<void> {
  await settle(page);
  await page.screenshot({ path: `screenshots/${name}.png` });
}

async function openTrim(page: Page): Promise<void> {
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(VIDEO);
  await expect(page.locator('.lib-name')).toBeVisible();
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.trim-sheet')).toHaveAttribute('data-phase', 'waveform', {
    timeout: 30_000,
  });
  await expect(page.locator('.trim-wave')).toBeVisible();
  await settle(page);
}

async function dragTrim(page: Page, which: 'start' | 'end', seconds: number): Promise<void> {
  const box = await page.locator('.trim-wave').boundingBox();
  if (!box) throw new Error('missing trim waveform');
  const y = box.y + box.height / 2;
  const from = which === 'start' ? box.x + 1 : box.x + box.width - 1;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + (seconds / 12) * box.width, y, { steps: 12 });
  await page.mouse.up();
}

test('empty', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.title')).toHaveText('nothing loaded');
  await shot(page, 'empty');
});

test('loaded', async ({ page }) => {
  await boot(page);
  await importFiles(page, [TONE]);
  await page.locator('.lib-close').click();
  await expect(page.locator('.title')).toHaveText('tone-12s');
  await tapAt(page, 0.38);
  await shot(page, 'loaded');
});

test('scrubbing', async ({ page }) => {
  await boot(page);
  await importFiles(page, [TONE]);
  await page.locator('.lib-close').click();
  await tapAt(page, 0.5);
  const box = await page.locator('canvas.wave').boundingBox();
  if (!box) throw new Error('missing waveform canvas');
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 120, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, y - 200, { steps: 12 });
  await expect(page.locator('.time.total')).toHaveText('0:12');
  await shot(page, 'scrubbing');
  await page.mouse.up();
});

test('library with three tracks', async ({ page }) => {
  await boot(page);
  await importFiles(page, [TONE, SECOND, THIRD]);
  await expect(page.locator('.lib-row')).toHaveCount(3);
  // rows are separated by padding alone now, so assert they breathe and never collide
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.lib-row')].map((row) => {
      const box = row.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, height: box.height };
    }),
  );
  expect(rows.every((row) => row.height >= 44)).toBe(true);
  expect(rows.slice(1).every((row, i) => row.top >= rows[i]!.bottom - 0.5)).toBe(true);
  await shot(page, 'library');
});

test('library naming', async ({ page }) => {
  await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(TONE);
  await expect(page.locator('.lib-name')).toBeVisible();
  await expect(page.locator('.lib-name-input')).toBeFocused();
  await shot(page, 'library-naming');
  await page.locator('.lib-name-cancel').click();
});

test('library rename', async ({ page }) => {
  await boot(page);
  await importFiles(page, [TONE, SECOND, THIRD]);
  await page.locator('.lib-rename').first().click();
  await expect(page.locator('.lib-rename-input').first()).toBeVisible();
  await shot(page, 'library-rename');
  await page.keyboard.press('Escape');
});

test('library empty', async ({ page }) => {
  await boot(page);
  await openLibrary(page);
  await expect(page.locator('.lib-empty-title')).toBeVisible();
  await shot(page, 'library-empty');
});

test('delete confirm', async ({ page }) => {
  await boot(page);
  await importFiles(page, [TONE, SECOND, THIRD]);
  const remove = page.locator('.lib-del').first();
  await remove.click();
  await expect(page.locator('.lib-modal')).toBeVisible();
  await expect(page.locator('.lib-modal-cancel')).toBeFocused();
  await shot(page, 'delete-confirm');
});

test('trim', async ({ page }) => {
  await boot(page);
  await openTrim(page);
  await dragTrim(page, 'end', 8);
  await dragTrim(page, 'start', 2);
  await shot(page, 'trim');
  await page.locator('.trim-cancel').click();
});

test('trim reading', async ({ page }) => {
  await page.addInitScript(() => {
    const proto = AudioContext.prototype as unknown as {
      decodeAudioData: (...args: unknown[]) => Promise<AudioBuffer>;
    };
    const original = proto.decodeAudioData;
    proto.decodeAudioData = function (this: AudioContext, ...args: unknown[]) {
      return new Promise<AudioBuffer>((resolve) => setTimeout(resolve, 1800)).then(() =>
        original.apply(this, args),
      );
    };
  });
  await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(VIDEO);
  await expect(page.locator('.lib-name')).toBeVisible();
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.trim-sheet')).toBeVisible();
  await expect(page.locator('.trim-status')).toHaveText('reading recording…');
  await shot(page, 'trim-reading');
  await expect(page.locator('.trim-sheet')).toHaveAttribute('data-phase', 'waveform', {
    timeout: 30_000,
  });
  await page.locator('.trim-cancel').click();
});

test('loading', async ({ page }) => {
  await page.addInitScript(() => {
    const proto = AudioContext.prototype as unknown as {
      decodeAudioData: (...args: unknown[]) => Promise<AudioBuffer>;
    };
    const original = proto.decodeAudioData;
    proto.decodeAudioData = function (this: AudioContext, ...args: unknown[]) {
      return new Promise<AudioBuffer>((resolve) => setTimeout(resolve, 1600)).then(() =>
        original.apply(this, args),
      );
    };
  });
  await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(TONE);
  await page.locator('.lib-name-add').click();
  await page.locator('.lib-close').click();
  await expect(page.locator('.meta')).toHaveText(/^reading /);
  await shot(page, 'loading');
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(11.9);
});

test('loading library', async ({ page }) => {
  await installDecodeDelay(page);
  await boot(page);
  await importFiles(page, [TONE, SECOND]);
  await expect(page.locator('.lib-row')).toHaveCount(2);

  await slowDecode(page, 1600);
  await page.locator('.lib-row').first().locator('.lib-load').click();
  await expect(page.locator('.lib-row').first()).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('.lib-sub')).toHaveText('reading tone-12s…');
  await shot(page, 'loading-library');

  await page.locator('.lib-close').click();
  await expect(page.locator('.meta')).toHaveText('reading tone-12s…');
  await shot(page, 'loading-header');

  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(11.9);
});

test('error', async ({ page }) => {
  await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles({
    name: 'not-really.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('this is not audio at all'),
  });
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-error')).toBeVisible();
  await shot(page, 'error');
});

test.describe('dark', () => {
  test.use({ colorScheme: 'dark' });

  test('dark empty', async ({ page }) => {
    await boot(page);
    await shot(page, 'dark-empty');
  });

  test('dark loaded', async ({ page }) => {
    await boot(page);
    await importFiles(page, [TONE]);
    await page.locator('.lib-close').click();
    await tapAt(page, 0.38);
    await shot(page, 'dark-loaded');
  });
});

test.describe('wide', () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

  test('wide', async ({ page }) => {
    await boot(page);
    await importFiles(page, [TONE]);
    await page.locator('.lib-close').click();
    await tapAt(page, 0.38);
    await shot(page, 'wide');
  });
});

test.describe('iphone 8', () => {
  test.use({ viewport: { width: 667, height: 375 }, deviceScaleFactor: 2 });

  test('iphone8', async ({ page }) => {
    await boot(page);
    await importFiles(page, [TONE]);
    await page.locator('.lib-close').click();
    await tapAt(page, 0.38);
    await shot(page, 'iphone8');
  });
});

test.describe('portrait', () => {
  test.use({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 });

  test('portrait', async ({ page }) => {
    await boot(page, '/?demo=1');
    await expect(page.locator('#rotate')).toHaveCount(0);
    await expect(page.locator('.title')).toHaveText('Nocturne in E-flat, Op. 9 No. 2');
    await expect(page.locator('.transport')).toBeVisible();
    await shot(page, 'portrait');
  });

  test('portrait library', async ({ page }) => {
    await boot(page);
    await importFiles(page, [TONE]);
    await expect(page.locator('.library')).toBeVisible();
    await expect(page.locator('.lib-add')).toBeVisible();
    await shot(page, 'library-portrait');
  });

  test('portrait naming', async ({ page }) => {
    await boot(page);
    await openLibrary(page);
    await page.locator('.library input[type="file"]').setInputFiles(TONE);
    await expect(page.locator('.lib-name')).toBeVisible();
    await shot(page, 'library-naming-portrait');
    await page.locator('.lib-name-cancel').click();
  });

  test('portrait trim', async ({ page }) => {
    await boot(page);
    await openTrim(page);
    await dragTrim(page, 'end', 9);
    await dragTrim(page, 'start', 2);
    await shot(page, 'trim-portrait');
    await page.locator('.trim-cancel').click();
  });
});
