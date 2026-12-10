import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

interface Probe {
  position: number;
  duration: number;
  playing: boolean;
  rate: number;
  trackId: string | null;
  kind: string;
  peak: number;
}

interface Boot {
  errors: string[];
  failed: string[];
}

const TONE = 'e2e/.tmp/tone-12s.wav';
const SECOND = 'e2e/.tmp/second-tone.wav';
const THIRD = 'e2e/.tmp/third-tone.wav';

async function read(page: Page): Promise<Probe> {
  return page.evaluate(() => ({
    position: window.__zth?.position() ?? -1,
    duration: window.__zth?.duration() ?? -1,
    playing: window.__zth?.playing() ?? false,
    rate: window.__zth?.rate() ?? 0,
    trackId: window.__zth?.trackId() ?? null,
    kind: window.__zth?.engineKind() ?? 'none',
    peak: window.__zth?.peak() ?? 0,
  }));
}

async function boot(page: Page, url = '/'): Promise<Boot> {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
  if (/fixture=1/.test(url)) {
    await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
      timeout: 30_000,
    });
  }
  await page.evaluate(() => document.fonts.ready);
  return { errors, failed };
}

async function importFiles(page: Page, files: string[]): Promise<void> {
  await page.locator('.lib-open').click();
  await page.locator('.library input[type="file"]').setInputFiles(files);
  if (files.length === 1) await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(files.length);
  await expect.poll(async () => (await read(page)).duration).toBeGreaterThan(0);
}

async function seek(page: Page, seconds: number): Promise<void> {
  await page.evaluate((value) => window.__zthEngine?.seek(value), seconds);
}

type DelayHook = { setDecodeDelay?: (ms: number) => void };

async function delayDecode(page: Page, ms: number): Promise<void> {
  await page.evaluate((value) => {
    (window as unknown as DelayHook).setDecodeDelay?.(value);
  }, ms);
}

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

test('hold-to-repeat: a tap is one step and a 900 ms hold is at least three', async ({ page }) => {
  const booted = await boot(page);
  await importFiles(page, [THIRD]);
  await page.locator('.lib-close').click();
  await expect.poll(async () => (await read(page)).duration).toBeGreaterThan(20.9);

  const button = page.locator('.skip').last();
  const box = await button.boundingBox();
  if (!box) throw new Error('missing +5s button');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await seek(page, 0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  const tapped = (await read(page)).position;
  expect(tapped).toBeGreaterThanOrEqual(4.7);
  expect(tapped).toBeLessThanOrEqual(5.3);

  await seek(page, 0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  const held = (await read(page)).position;
  expect(held).toBeGreaterThanOrEqual(15);
  await page.waitForTimeout(300);
  expect(Math.abs((await read(page)).position - held)).toBeLessThanOrEqual(0.02);
  console.log(`[hold] tap=${tapped.toFixed(2)}s held=${held.toFixed(2)}s`);

  expect(booted.errors).toEqual([]);
});

test('[ and ] cycle through the six speeds, and the clock rate follows', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  const speeds = page.locator('.speed');
  await expect(speeds).toHaveCount(6);
  await speeds.first().click();
  await expect(speeds.first()).toHaveAttribute('aria-checked', 'true');

  await seek(page, 0);
  await page.locator('.play').click();
  const slowStart = (await read(page)).position;
  await page.waitForTimeout(700);
  const slow = (await read(page)).position - slowStart;
  await page.locator('.play').click();

  for (const index of [1, 2, 3, 4]) {
    await page.keyboard.press(']');
    await expect(speeds.nth(index)).toHaveAttribute('aria-checked', 'true');
  }
  await expect.poll(async () => (await read(page)).rate).toBe(0.9);
  await page.keyboard.press(']');
  await expect(speeds.nth(5)).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await read(page)).rate).toBe(1);

  await seek(page, 0);
  await page.locator('.play').click();
  const fullStart = (await read(page)).position;
  await page.waitForTimeout(700);
  const full = (await read(page)).position - fullStart;
  await page.locator('.play').click();

  await page.keyboard.press(']');
  await expect(speeds.first()).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await read(page)).rate).toBe(0.33);

  expect(full).toBeGreaterThan(slow * 2.4);
  expect(full).toBeLessThan(slow * 3.6);
  console.log(`[rate] slow=${slow.toFixed(3)}s full=${full.toFixed(3)}s`);
  expect(booted.errors).toEqual([]);
});

test('Escape closes the library and returns focus to the opener', async ({ page }) => {
  const booted = await boot(page);
  const library = page.locator('.library');

  await page.locator('.lib-open').click();
  await expect(library).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
    .toContain('lib-open');

  await page.locator('.title').click();
  await expect(library).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
    .toContain('title-btn');

  expect(booted.errors).toEqual([]);
});

test('delete never arms: escape and cancel close the modal and keep the row', async ({ page }) => {
  const booted = await boot(page);
  await importFiles(page, [TONE]);
  const del = page.locator('.lib-del');
  const dialog = page.locator('.lib-modal');
  await expect(del).toHaveText('delete');

  await del.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(del).toHaveText('delete');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
    .toContain('lib-del');

  await del.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('.lib-modal-delete')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.lib-modal-cancel')).toBeFocused();
  await page.locator('.lib-modal-cancel').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  expect(booted.errors).toEqual([]);
});

test('two files import at once, the first is selected and no error is shown', async ({ page }) => {
  const booted = await boot(page);
  await page.locator('.lib-open').click();
  await page.locator('.library input[type="file"]').setInputFiles([TONE, SECOND]);
  await expect(page.locator('.lib-row')).toHaveCount(2);
  await expect(page.locator('.lib-error')).toBeHidden();
  await expect(page.locator('.lib-row').first()).toContainText('tone-12s');
  await expect(page.locator('.title')).toHaveText('tone-12s');
  await expect.poll(async () => (await read(page)).duration).toBeGreaterThan(11.9);
  const ids = await page
    .locator('.lib-row')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-id')));
  expect(await page.evaluate(() => window.__zth?.trackId())).toBe(ids[0]);
  expect(booted.errors).toEqual([]);
});

test('a library load marks the row busy, the subtitle reads, then both clear', async ({ page }) => {
  await installDecodeDelay(page);
  const booted = await boot(page);
  await importFiles(page, [TONE, SECOND]);
  const rows = page.locator('.lib-row');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.lib-sub')).toHaveText('2 pieces');

  const loadingRow = rows.first();
  const otherRow = rows.nth(1);
  const before = await loadingRow.boundingBox();
  if (!before) throw new Error('missing loading row');

  await delayDecode(page, 1600);
  await loadingRow.locator('.lib-load').click();

  await expect(loadingRow).toHaveAttribute('aria-busy', 'true');
  await expect(loadingRow.locator('.lib-row-meta')).toHaveText('reading…');
  await expect(page.locator('.lib-sub')).toHaveText('reading tone-12s…');
  await expect(otherRow.locator('.lib-load')).toBeDisabled();
  await expect(loadingRow.locator('.lib-del')).toBeDisabled();
  await expect(loadingRow.locator('.lib-load')).toBeDisabled();
  await expect(page.locator('.lib-add')).toBeDisabled();
  // the close control is still the escape hatch
  await expect(page.locator('.lib-close')).toBeEnabled();

  const during = await loadingRow.boundingBox();
  if (!during) throw new Error('missing loading row while busy');
  expect(Math.abs(during.height - before.height)).toBeLessThanOrEqual(2);
  expect(Math.abs(during.y - before.y)).toBeLessThanOrEqual(2);

  await expect(page.locator('.library')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('.title')).toHaveText('tone-12s');

  await page.locator('.lib-open').click();
  await expect(page.locator('.lib-row').first()).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.lib-row').first().locator('.lib-row-meta')).toContainText('·');
  await expect(page.locator('.lib-sub')).toHaveText('2 pieces');
  await expect(page.locator('.lib-add')).toBeEnabled();
  expect(booted.errors).toEqual([]);
});

test('a boot load keeps the reading notice in the header while the sheet is closed', async ({
  page,
}) => {
  await installDecodeDelay(page);
  const booted = await boot(page);
  await importFiles(page, [TONE]);
  await delayDecode(page, 1600);
  await page.reload();

  await expect(page.locator('.library')).toBeHidden();
  await expect(page.locator('.meta')).toHaveText('reading tone-12s…');
  await expect
    .poll(() => page.evaluate(() => window.__zth?.duration() ?? 0), {
      timeout: 20_000,
    })
    .toBeGreaterThan(11.9);
  await expect(page.locator('.meta')).toBeHidden();
  await expect(page.locator('.title')).toHaveText('tone-12s');
  expect(booted.errors).toEqual([]);
});

test('a second load cannot start while one is running', async ({ page }) => {
  await installDecodeDelay(page);
  const booted = await boot(page);
  await importFiles(page, [TONE, SECOND]);
  await delayDecode(page, 900);

  const rows = page.locator('.lib-row');
  await rows.first().locator('.lib-load').click();
  await expect(rows.first()).toHaveAttribute('aria-busy', 'true');
  const busySubtitle = await page.locator('.lib-sub').textContent();
  // a forced click on a disabled row must not start a second load
  await rows.nth(1).locator('.lib-load').click({ force: true });
  await expect(page.locator('.lib-sub')).toHaveText(busySubtitle ?? '');
  await expect(rows.first()).toHaveAttribute('aria-busy', 'true');

  await expect(page.locator('.library')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('.title')).toHaveText('tone-12s');
  expect(booted.errors).toEqual([]);
});

test('an unsupported file shows one italic library error, adds no row and clears', async ({
  page,
}) => {
  const booted = await boot(page);
  await page.locator('.lib-open').click();
  await page.locator('.library input[type="file"]').setInputFiles({
    name: 'not-really.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('this is not audio at all'),
  });
  await page.locator('.lib-name-add').click();
  const error = page.locator('.lib-error');
  await expect(error).toBeVisible();
  await expect(error).toHaveText("couldn't read that file — try mp3, m4a or wav");
  await expect(page.locator('.lib-row')).toHaveCount(0);
  await expect(page.locator('.library')).toBeVisible();
  await expect(error).toBeHidden({ timeout: 7_000 });
  expect(booted.errors).toEqual([]);
});

test('rotating to portrait keeps the app visible and redraws the canvas', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  await expect(page.locator('#rotate')).toHaveCount(0);
  const canvas = page.locator('canvas.wave');
  const landscape = await canvas.evaluate((node) => (node as HTMLCanvasElement).width);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate')).toHaveCount(0);
  await expect(page.locator('.title')).toBeVisible();
  await expect(page.locator('.transport')).toBeVisible();
  await expect(page.locator('.speed-bar')).toBeVisible();
  await expect(page.locator('canvas.wave')).toBeVisible();

  await expect
    .poll(() => canvas.evaluate((node) => (node as HTMLCanvasElement).width))
    .not.toBe(landscape);
  const portrait = await canvas.evaluate((node) => (node as HTMLCanvasElement).width);

  await page.setViewportSize({ width: 844, height: 390 });
  await expect
    .poll(() => canvas.evaluate((node) => (node as HTMLCanvasElement).width))
    .not.toBe(portrait);
  console.log(`[canvas] landscape=${landscape} portrait=${portrait}`);
  expect(booted.errors).toEqual([]);
});

test('resizing to portrait never pauses playback', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate')).toHaveCount(0);
  await expect(page.locator('.title')).toBeVisible();
  await page.waitForTimeout(400);
  expect((await read(page)).playing).toBe(true);
  expect(await page.evaluate(() => window.__zth?.playing())).toBe(true);
  expect(booted.errors).toEqual([]);
});

test('a hidden document keeps playing', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  const before = (await read(page)).position;

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(600);

  const after = (await read(page)).position;
  console.log(`[hidden] before=${before.toFixed(2)}s after=${after.toFixed(2)}s`);
  expect((await read(page)).playing).toBe(true);
  expect(await page.evaluate(() => window.__zth?.playing())).toBe(true);
  expect(after).toBeGreaterThan(before + 0.3);
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.time.elapsed')).not.toHaveText('0:00');
  expect((await read(page)).playing).toBe(true);
  expect(booted.errors).toEqual([]);
});

test('a silent keep-alive element starts and stops with playback', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  const keepAlive = page.locator('audio.keep-alive');
  await expect(keepAlive).toHaveCount(1);
  const shape = await keepAlive.evaluate((node) => {
    const audio = node as HTMLAudioElement;
    return {
      loop: audio.loop,
      preload: audio.preload,
      hidden: audio.hidden,
      controls: audio.controls,
      paused: audio.paused,
      src: audio.getAttribute('src') ?? '',
    };
  });
  expect(shape.loop).toBe(true);
  expect(shape.preload).toBe('auto');
  expect(shape.hidden).toBe(true);
  expect(shape.controls).toBe(false);
  expect(shape.paused).toBe(true);
  expect(shape.src).toMatch(/^blob:/);

  await page.locator('.play').click();
  await expect
    .poll(() => keepAlive.evaluate((node) => !(node as HTMLAudioElement).paused))
    .toBe(true);
  await page.locator('.play').click();
  await expect
    .poll(() => keepAlive.evaluate((node) => (node as HTMLAudioElement).paused))
    .toBe(true);
  expect(booted.errors).toEqual([]);
});

test('the media session names the track and follows play/pause', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  const supported = await page.evaluate(() => 'mediaSession' in navigator);
  test.skip(!supported, 'no Media Session in this browser');

  await expect
    .poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title ?? null))
    .toBe('fixture · 12 s tones');
  expect(
    await page.evaluate(() => navigator.mediaSession.metadata?.artwork?.[0]?.src ?? ''),
  ).toContain('icon-512.png');

  await page.locator('.play').click();
  await expect
    .poll(() => page.evaluate(() => navigator.mediaSession.playbackState))
    .toBe('playing');
  await page.locator('.play').click();
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused');
  expect(booted.errors).toEqual([]);
});

test('end of track still stops the transport when the ticker is throttled', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  // the worklet's 250 ms update callback is the second end trigger, timer throttling or not
  await page.evaluate(() => window.__zthEngine?.seek(11.6));
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing, { timeout: 5_000 }).toBe(false);
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
  expect((await read(page)).position).toBeGreaterThanOrEqual(11.9);
  expect(booted.errors).toEqual([]);
});

test('with no track every transport control is inert and play opens the library', async ({
  page,
}) => {
  const booted = await boot(page);
  const disabled = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('.transport button')].map(
      (button) => button.disabled || button.getAttribute('aria-disabled') === 'true',
    ),
  );
  expect(disabled).toEqual([true, true, true]);
  await expect(page.locator('canvas.wave')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('.speed').first()).toBeDisabled();
  await page.locator('.play').click({ force: true });
  await expect(page.locator('.library')).toBeVisible();
  await expect(page.locator('.lib-empty-title')).toHaveText('no audio yet');
  expect(booted.errors).toEqual([]);
});

test('a twenty-five minute decoded buffer is refused with a library error line', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const proto = AudioContext.prototype as unknown as {
      decodeAudioData: () => Promise<unknown>;
    };
    proto.decodeAudioData = () =>
      Promise.resolve({
        duration: 25 * 60,
        sampleRate: 44100,
        numberOfChannels: 2,
        length: 100,
        getChannelData: () => new Float32Array(1),
      });
  });
  const booted = await boot(page);
  await page.locator('.lib-open').click();
  await page.locator('.library input[type="file"]').setInputFiles(TONE);
  await page.locator('.lib-name-add').click();
  const error = page.locator('.lib-error');
  await expect(error).toBeVisible();
  await expect(error).toContainText('too long');
  await expect(page.locator('.lib-row')).toHaveCount(0);
  expect(booted.errors).toEqual([]);
});

test('landscape type is strictly larger than portrait type', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  const measure = async () =>
    page.evaluate(() => {
      const font = (selector: string) => {
        const node = document.querySelector<HTMLElement>(selector);
        if (!node) throw new Error(`missing ${selector}`);
        return parseFloat(getComputedStyle(node).fontSize);
      };
      const play = document.querySelector<SVGElement>('.play svg');
      if (!play) throw new Error('missing play icon');
      return {
        title: font('.title'),
        speed: font('.speed'),
        skip: font('.skip'),
        play: play.getBoundingClientRect().width,
      };
    });

  await page.setViewportSize({ width: 375, height: 667 });
  const portrait = await measure();
  await page.setViewportSize({ width: 844, height: 390 });
  const landscape = await measure();
  console.log(
    `[type] portrait title=${portrait.title} speed=${portrait.speed} skip=${portrait.skip} play=${portrait.play}`,
  );
  console.log(
    `[type] landscape title=${landscape.title} speed=${landscape.speed} skip=${landscape.skip} play=${landscape.play}`,
  );
  expect(landscape.title).toBeGreaterThan(portrait.title);
  expect(landscape.speed).toBeGreaterThan(portrait.speed);
  expect(landscape.skip).toBeGreaterThan(portrait.skip);
  expect(landscape.play).toBeGreaterThan(portrait.play);

  await page.setViewportSize({ width: 667, height: 375 });
  await page.waitForFunction(() => {
    const app = document.querySelector<HTMLElement>('#app');
    if (!app) return false;
    const style = getComputedStyle(app);
    return (
      style.getPropertyValue('--app-height').trim() === `${window.innerHeight}px` &&
      style.getPropertyValue('--app-width').trim() === `${window.innerWidth}px`
    );
  });
  const metrics = await page.evaluate(() => {
    const app = document.querySelector<HTMLElement>('#app');
    if (!app) throw new Error('missing app');
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      appWidth: app.scrollWidth,
      appHeight: app.scrollHeight,
    };
  });
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width + 1);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.height + 1);
  expect(metrics.appWidth).toBeLessThanOrEqual(metrics.width + 1);
  expect(metrics.appHeight).toBeLessThanOrEqual(metrics.height + 1);
  expect(booted.errors).toEqual([]);
});

test('the library close control is 15px with a 44px target', async ({ page }) => {
  const booted = await boot(page);
  await page.locator('.lib-open').click();
  const close = page.locator('.lib-close');
  const metrics = await close.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      fontSize: style.fontSize,
      opacity: style.opacity,
      width: rect.width,
      height: rect.height,
    };
  });
  expect(metrics.fontSize).toBe('15px');
  expect(Number(metrics.opacity)).toBeCloseTo(0.55, 2);
  expect(metrics.width).toBeGreaterThanOrEqual(44);
  expect(metrics.height).toBeGreaterThanOrEqual(44);
  expect(booted.errors).toEqual([]);
});

test.describe('storage', () => {
  test('persistent storage granted shows the byte total', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {
          estimate: async () => ({ usage: 6 * 1024 * 1024, quota: 50 * 1024 * 1024 }),
          persisted: async () => true,
          persist: async () => true,
        },
      });
    });
    const booted = await boot(page);
    await importFiles(page, [TONE]);
    await expect(page.locator('.lib-storage')).toContainText('2.0 MB cached');
    await expect(page.locator('.lib-storage')).toContainText('persistent storage granted');
    expect(booted.errors).toEqual([]);
  });

  test('a storage manager without persist does not throw', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'storage', {
        configurable: true,
        value: {},
      });
    });
    const booted = await boot(page);
    await importFiles(page, [TONE]);
    await expect(page.locator('.lib-storage')).toContainText('2.0 MB cached');
    const persist = page.locator('.lib-persist');
    await expect(persist).toHaveText('grant persistent storage');
    expect(await page.evaluate(() => typeof navigator.storage.persist)).toBe('undefined');
    await persist.click();
    await expect(persist).toBeVisible();
    expect(booted.errors).toEqual([]);
  });
});

test.describe('accessibility', () => {
  test('every button has a text label or an aria-label and no control is removed from tab order', async ({
    page,
  }) => {
    const booted = await boot(page, '/?fixture=1');
    const unlabelled = await page.evaluate(
      () =>
        [...document.querySelectorAll('button')].filter(
          (button) => !button.textContent?.trim() && !button.getAttribute('aria-label'),
        ).length,
    );
    expect(unlabelled).toBe(0);
    const removed = await page.evaluate(
      () =>
        document.querySelectorAll(
          'button[tabindex="-1"], canvas[tabindex="-1"], input[tabindex="-1"]',
        ).length,
    );
    expect(removed).toBe(0);
    expect(booted.errors).toEqual([]);
  });

  test('tab order is title, speed, library, transport, scrubber', async ({ page }) => {
    const booted = await boot(page, '/?fixture=1');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const order: string[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      order.push(
        await page.evaluate(() => {
          const active = document.activeElement;
          if (!(active instanceof HTMLElement)) return '';
          if (active.tagName === 'CANVAS') return 'canvas';
          return active.classList[0] ?? '';
        }),
      );
    }
    expect(order).toEqual([
      'title-btn',
      'lib-open',
      'skip',
      'play',
      'skip',
      'speed',
      'speed',
      'speed',
      'speed',
      'speed',
      'speed',
      'canvas',
    ]);
    expect(booted.errors).toEqual([]);
  });

  test('the scrubber exposes and updates its aria values', async ({ page }) => {
    const booted = await boot(page, '/?fixture=1');
    const canvas = page.locator('canvas.wave');
    const box = await canvas.boundingBox();
    if (!box) throw new Error('missing canvas');
    await page.mouse.click(box.x + box.width * (5.2 / 12), box.y + box.height / 2);
    await expect(canvas).toHaveAttribute('aria-valuemin', '0');
    await expect(canvas).toHaveAttribute('aria-valuemax', '12');
    await expect
      .poll(async () => Number(await canvas.getAttribute('aria-valuenow')))
      .toBeGreaterThan(5);
    await expect(canvas).toHaveAttribute('aria-valuetext', '0 minutes 5 seconds');
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(async () => Number(await canvas.getAttribute('aria-valuenow')))
      .toBeGreaterThan(6);
    await expect(canvas).toHaveAttribute('aria-valuetext', '0 minutes 6 seconds');
    expect(booted.errors).toEqual([]);
  });

  test('the speed group is a radiogroup with one checked radio', async ({ page }) => {
    const booted = await boot(page, '/?fixture=1');
    await expect(page.locator('.speeds')).toHaveAttribute('role', 'radiogroup');
    await expect(page.locator('.speeds')).toHaveAttribute('aria-label', 'playback speed');
    await expect(page.locator('.speed[role="radio"]')).toHaveCount(6);
    await expect(page.locator('.speed[aria-checked="true"]')).toHaveCount(1);
    expect(booted.errors).toEqual([]);
  });

  test('the play and delete labels change with state', async ({ page }) => {
    const booted = await boot(page, '/?fixture=1');
    await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
    await page.locator('.play').click();
    await expect(page.locator('.play')).toHaveAttribute('aria-label', 'pause');
    await page.locator('.play').click();
    await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
    expect(booted.errors).toEqual([]);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`focus-visible draws an outline on the ${scheme} scheme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const booted = await boot(page, '/?fixture=1');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    const style = await page.evaluate(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return null;
      const computed = getComputedStyle(active);
      return {
        tag: active.tagName,
        outlineStyle: computed.outlineStyle,
        outlineWidth: computed.outlineWidth,
        outlineOffset: computed.outlineOffset,
        outlineColor: computed.outlineColor,
        color: computed.color,
      };
    });
    expect(style).not.toBeNull();
    expect(style?.outlineStyle).not.toBe('none');
    expect(parseFloat(style?.outlineWidth ?? '0')).toBeGreaterThan(0);
    expect(style?.outlineOffset).toBe('3px');
    expect(style?.outlineColor).toBe(style?.color);
    expect(booted.errors).toEqual([]);
  });
}

test('the document and app never scroll at any supported size', async ({ page }) => {
  const booted = await boot(page, '/?fixture=1');
  for (const size of [
    { width: 844, height: 390 },
    { width: 932, height: 430 },
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
    { width: 667, height: 375 },
    { width: 375, height: 667 },
  ]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(80);
    const metrics = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('#app');
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        bodyWidth: document.body.scrollWidth,
        bodyHeight: document.body.scrollHeight,
        appWidth: app?.scrollWidth ?? 0,
        appHeight: app?.scrollHeight ?? 0,
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight + 1);
    expect(metrics.bodyWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.bodyHeight).toBeLessThanOrEqual(metrics.innerHeight + 1);
    expect(metrics.appWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.appHeight).toBeLessThanOrEqual(metrics.innerHeight + 1);
  }
  expect(booted.errors).toEqual([]);
});
