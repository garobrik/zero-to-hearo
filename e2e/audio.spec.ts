import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test.beforeAll(async () => {
  await mkdir('screenshots', { recursive: true });
});

interface Probe {
  position: number;
  duration: number;
  playing: boolean;
  rate: number;
  trackId: string | null;
  kind: string;
  peak: number;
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

async function measureHalfRate(page: Page): Promise<number> {
  await page.evaluate(() => window.__zthEngine?.setRate(0.5));
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 5_000,
  });
  const before = (await read(page)).position;
  await page.waitForTimeout(500);
  const after = (await read(page)).position;
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(false);
  return after - before;
}

test('the stretch engine plays, stretches and reports a real signal', async ({ page }) => {
  const pageErrors: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });

  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => document.fonts.ready);

  const loaded = await read(page);
  expect(Math.abs(loaded.duration - 12)).toBeLessThanOrEqual(0.05);
  expect(loaded.trackId).toBe('fixture');
  expect(loaded.kind).toBe('stretch');
  await page.screenshot({ path: 'screenshots/fixture-audio.png' });

  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  await page.waitForFunction(() => (window.__zth?.position() ?? 0) > 0.05, undefined, {
    timeout: 5_000,
  });
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 4_000,
  });
  const peakPlaying = (await read(page)).peak;

  const beforeOne = (await read(page)).position;
  await page.waitForTimeout(500);
  const afterOne = (await read(page)).position;
  const deltaOne = afterOne - beforeOne;
  expect(Math.abs(deltaOne - 0.5)).toBeLessThanOrEqual(0.12);

  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(false);
  await page.waitForTimeout(200);
  const peakPaused = (await read(page)).peak;
  expect(peakPaused).toBe(0);

  const deltaHalf = await measureHalfRate(page);
  expect(Math.abs(deltaHalf - 0.25)).toBeLessThanOrEqual(0.1);

  await page.evaluate(() => window.__zthEngine?.seek(6));
  const sought = (await read(page)).position;
  expect(Math.abs(sought - 6)).toBeLessThanOrEqual(0.02);

  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  await page.waitForTimeout(500);
  const resumed = (await read(page)).position;
  expect(resumed).toBeGreaterThan(6.1);

  expect(pageErrors).toEqual([]);
  expect(failed).toEqual([]);

  console.log(
    `[audio] rate1=${deltaOne.toFixed(3)}s rate0.5=${deltaHalf.toFixed(3)}s ` +
      `seek=${sought.toFixed(3)}s peak=${peakPlaying.toFixed(3)} paused=${peakPaused}`,
  );
});

test('0.5x advances at the same rate in both feed modes', async ({ page }) => {
  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  const direct = await measureHalfRate(page);

  await page.evaluate(() => {
    localStorage.setItem('zth.debug', JSON.stringify({ directFeed: false }));
  });
  await page.reload();
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  expect(stats?.directFeed).toBe(false);
  const seek = await measureHalfRate(page);

  for (const advance of [direct, seek]) {
    expect(Math.abs(advance - 0.25)).toBeLessThanOrEqual(0.1);
  }
  expect(Math.abs(direct - seek)).toBeLessThanOrEqual(0.05);
  console.log(`[audio] 0.5x direct=${direct.toFixed(3)}s seek=${seek.toFixed(3)}s`);
});

test('the 0.33x rate advances at a third and a seek while playing lands', async ({ page }) => {
  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => window.__zthEngine?.setRate(0.33));
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 5_000,
  });

  const before = (await read(page)).position;
  await page.waitForTimeout(2000);
  const after = (await read(page)).position;
  const slow = after - before;
  expect(Math.abs(slow - 0.66)).toBeLessThanOrEqual(0.15);

  const sought = await page.evaluate(() => {
    window.__zthEngine?.seek(6);
    return window.__zth?.position() ?? -1;
  });
  expect(Math.abs(sought - 6)).toBeLessThanOrEqual(0.02);
  await page.waitForTimeout(400);
  const resumed = (await read(page)).position;
  expect(resumed).toBeGreaterThan(6.1);
  expect(resumed).toBeLessThan(6.4);
  const drift = await page.evaluate(() => window.__zth?.stats()?.drift ?? -1);
  console.log(
    `[audio] rate0.33=${slow.toFixed(3)}s seekPlaying=${sought.toFixed(3)}s ` +
      `resume=${resumed.toFixed(3)}s drift=${drift.toFixed(3)}s`,
  );
});

test('the engine asks the context for a playback-sized buffer', async ({ page }) => {
  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  const latency = await page.evaluate(() => window.__zth?.stats()?.baseLatency ?? -1);
  expect(latency).toBeGreaterThanOrEqual(0.02);
  console.log(`[audio] baseLatency=${latency.toFixed(4)}s`);
});

async function seed(page: Page, settings: Record<string, boolean>): Promise<void> {
  await page.addInitScript((value) => {
    localStorage.setItem('zth.debug', JSON.stringify(value));
  }, settings);
}

async function playToSignal(page: Page): Promise<number> {
  await page.locator('.play').click();
  await expect.poll(async () => (await read(page)).playing).toBe(true);
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 5_000,
  });
  return (await read(page)).peak;
}

test('mono halves the stretcher output and still plays', async ({ page }) => {
  await seed(page, { mono: true });
  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  expect(stats?.mono).toBe(true);
  expect(stats?.preset).toBe('aligned');
  const peak = await playToSignal(page);
  expect(peak).toBeGreaterThan(0.02);
});

test('the cheaper preset still plays', async ({ page }) => {
  await seed(page, { cheap: true });
  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  expect(stats?.preset).toBe('cheaper');
  expect(stats?.mono).toBe(false);
  const peak = await playToSignal(page);
  expect(peak).toBeGreaterThan(0.02);
});

test('the silent loop can be left out', async ({ page }) => {
  await seed(page, { keepAlive: false });
  await page.goto('/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  expect(await page.evaluate(() => document.querySelector('.keep-alive') === null)).toBe(true);
  const peak = await playToSignal(page);
  expect(peak).toBeGreaterThan(0.02);
});
