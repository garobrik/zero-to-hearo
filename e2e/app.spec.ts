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

async function boot(page: Page, url = '/?fixture=1'): Promise<Boot> {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(url);
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => document.fonts.ready);
  return { errors, failed };
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function expectClean(booted: Boot): Promise<void> {
  expect(booted.errors).toEqual([]);
  expect(booted.failed).toEqual([]);
}

test('play advances the clock, pause freezes it and the icon follows', async ({ page }) => {
  const booted = await boot(page);
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
  await expect(page.locator('.play')).toHaveAttribute('aria-pressed', 'false');

  const start = (await read(page)).position;
  await page.locator('.play').click();
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'pause');
  await expect(page.locator('.play')).toHaveAttribute('aria-pressed', 'true');

  await page.waitForTimeout(600);
  const running = await read(page);
  expect(running.playing).toBe(true);
  expect(running.position - start).toBeGreaterThan(0.2);
  expect(running.peak).toBeGreaterThan(0.02);

  await page.locator('.play').click();
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
  const frozen = (await read(page)).position;
  await page.waitForTimeout(300);
  expect(Math.abs((await read(page)).position - frozen)).toBeLessThanOrEqual(0.02);

  await expectClean(booted);
});

test('−5s and +5s step the position and update the timecode', async ({ page }) => {
  const booted = await boot(page);

  await page.evaluate(() => window.__zthEngine?.seek(6));
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(5.9);

  await page.locator('.skip').first().click();
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(1.3);
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(0.7);
  await expect(page.locator('.time.elapsed')).toHaveText('0:01');

  await page.evaluate(() => window.__zthEngine?.seek(6));
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(5.9);
  await page.locator('.skip').last().click();
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(10.7);
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(11.3);
  await expect(page.locator('.time.elapsed')).toHaveText('0:11');

  await expectClean(booted);
});

test('a single tap is one 5 s step and a hold repeats', async ({ page }) => {
  const booted = await boot(page);
  const button = page.locator('.skip').last();
  const box = await button.boundingBox();
  if (!box) throw new Error('missing +5s button');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(4.7);
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(5.3);

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(950);
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(9.5);

  await page.waitForTimeout(400);
  const after = (await read(page)).position;
  await page.waitForTimeout(300);
  expect(Math.abs((await read(page)).position - after)).toBeLessThanOrEqual(0.02);

  await expectClean(booted);
});

test('speed radio sets the rate and keeps the position', async ({ page }) => {
  const booted = await boot(page);
  const speed = page.locator('.speed');

  await page.evaluate(() => window.__zthEngine?.seek(3));
  await speed.first().click();
  await expect(speed.first()).toHaveAttribute('aria-checked', 'true');
  await expect(speed.last()).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await read(page)).rate).toBe(0.5);
  expect(Math.abs((await read(page)).position - 3)).toBeLessThanOrEqual(0.05);

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.locator('.play').click();
  const halfStart = (await read(page)).position;
  await page.waitForTimeout(600);
  const half = (await read(page)).position - halfStart;
  await page.locator('.play').click();
  expect(Math.abs(half - 0.3)).toBeLessThanOrEqual(0.08);

  await speed.last().click();
  await expect(speed.last()).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await read(page)).rate).toBe(1);

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.locator('.play').click();
  const fullStart = (await read(page)).position;
  await page.waitForTimeout(600);
  const full = (await read(page)).position - fullStart;
  await page.locator('.play').click();
  expect(Math.abs(full - 0.6)).toBeLessThanOrEqual(0.08);

  await expectClean(booted);
});

test('arrow keys move between speed options', async ({ page }) => {
  const booted = await boot(page);
  const speed = page.locator('.speed');
  await speed.last().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(speed.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await read(page)).rate).toBe(0.75);
  await page.keyboard.press('End');
  await expect(speed.last()).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Home');
  await expect(speed.first()).toHaveAttribute('aria-checked', 'true');
  await expectClean(booted);
});

test('Space toggles playback and ArrowRight seeks five seconds', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(() => window.__zthEngine?.seek(0));

  await page.keyboard.press('Space');
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await page.keyboard.press('Space');
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(4.7);
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(5.3);
  await settle(page);
  await expect(page.locator('.time.elapsed')).toHaveText('0:05');

  await expectClean(booted);
});

test('the fixture boots with the stretch engine and a twelve second track', async ({ page }) => {
  const booted = await boot(page);
  const probe = await read(page);
  expect(Math.abs(probe.duration - 12)).toBeLessThanOrEqual(0.05);
  expect(probe.trackId).toBe('fixture');
  expect(probe.kind).toBe('stretch');
  await expect(page.locator('.title')).toHaveText('fixture · 12 s tones');
  await expect(page.locator('.time.total')).toHaveText('0:12');
  await expectClean(booted);
});
