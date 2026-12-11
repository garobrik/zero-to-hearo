import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const STATS =
  /^(stretch|element) · ([0-9a-f]{7}(-dirty)?|unknown) · \d+ Hz · (aligned|cheaper) · (direct|seek) · (mono|stereo)$/;
const TIMING =
  /^base \d+\.\d{3} · out \d+\.\d{3} · lat \d+\.\d{3} · blk \d+ · int \d+ · drift \d+\.\d{3} · late \d+$/;
const VIEW =
  /^safe \d+ · vv \d+ · ih \d+ · sh \d+ · sc -?\d+ · vvt -?\d+ · ah \d+ · vh -?\d+ · vs \d+\.\d{2} · cw \d+ · standalone (yes|no)$/;

async function boot(page: Page, url = '/'): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
}

async function bootFixture(page: Page): Promise<void> {
  await boot(page, '/?fixture=1');
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
}

async function reloadFixture(page: Page): Promise<void> {
  await page.reload();
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
  await page.evaluate(() => document.fonts.ready);
}

async function settleViewport(page: Page, size: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(size);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const app = document.querySelector<HTMLElement>('#app');
        return app ? Math.round(app.getBoundingClientRect().height) : 0;
      }),
    )
    .toBe(size.height);
}

async function openSettings(page: Page): Promise<void> {
  await page.locator('.lib-open').click();
  await expect(page.locator('.library')).toBeVisible();
  const title = page.locator('.lib-title');
  for (let i = 0; i < 5; i++) await title.click();
  await expect(page.locator('.dev-modal')).toBeVisible();
}

async function readoutLines(page: Page): Promise<string[]> {
  const readout = page.locator('.dev-readout');
  await expect(readout).toBeVisible();
  await expect.poll(async () => (await readout.textContent()) ?? '').toMatch(/\d+ Hz/);
  return ((await readout.textContent()) ?? '').split('\n');
}

async function playToSignal(page: Page): Promise<void> {
  await page.locator('.dev-modal-close').click();
  if (await page.locator('.library').isVisible()) await page.locator('.lib-close').click();
  await page.locator('.play').click();
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 4_000,
  });
  await page.locator('.play').click();
}

test('the readout lives only in the sheet', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.debug-probe')).toHaveCount(1);

  await openSettings(page);
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.dev-readout')).toBeVisible();

  await page.locator('.dev-modal-close').click();
  await expect(page.locator('.dev-modal')).toBeHidden();
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.debug-probe')).toHaveCount(1);
});

test('five taps on the library heading open the settings', async ({ page }) => {
  await boot(page);
  await page.locator('.lib-open').click();
  const title = page.locator('.lib-title');
  await expect(title).toBeVisible();

  await title.click();
  await title.click();
  await expect(page.locator('.dev-modal')).toBeHidden();

  for (let i = 0; i < 3; i++) await title.click();
  const modal = page.locator('.dev-modal');
  await expect(modal).toBeVisible();
  await expect(page.locator('.dev-modal-title')).toHaveText('debug');
  await expect(modal.locator('input[type="checkbox"]')).toHaveCount(6);
  await expect(page.locator('.dev-option-label')).toHaveText([
    'mono',
    'cheaper preset',
    'silent loop',
    'bigger hop',
    'smaller block',
    'direct feed',
  ]);
  await expect(page.locator('.dev-modal-note')).toHaveText('engine switches apply on reload');
  await expect(page.locator('.dev-modal-reload')).toHaveText('reload');

  await page.locator('.dev-modal-close').click();
  await expect(modal).toBeHidden();
});

test('slow taps a second apart still open the settings', async ({ page }) => {
  await boot(page);
  await page.locator('.lib-open').click();
  const title = page.locator('.lib-title');
  await expect(title).toBeVisible();

  for (let i = 0; i < 4; i++) {
    await title.click();
    await page.waitForTimeout(1000);
  }
  await title.click();
  await expect(page.locator('.dev-modal')).toBeVisible();
});

test('five taps spread too wide apart do not open the settings', async ({ page }) => {
  await boot(page);
  await page.locator('.lib-open').click();
  const title = page.locator('.lib-title');
  await expect(title).toBeVisible();

  for (let i = 0; i < 5; i++) {
    await title.click();
    if (i < 4) await page.waitForTimeout(1600);
  }
  await expect(page.locator('.dev-modal')).toBeHidden();
});

test('the sheet readout reports build, audio and viewport stats', async ({ page }) => {
  await boot(page);
  await openSettings(page);

  const lines = await readoutLines(page);
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatch(STATS);
  expect(lines[1]).toMatch(TIMING);
  expect(lines[1]).toContain('blk 120 · int 1536');
  expect(lines[2]).toMatch(VIEW);

  // idle: nothing has been counted yet, and the counter is always a finite number
  const late = Number(/· late (\d+)$/.exec(lines[1]!)?.[1] ?? NaN);
  expect(Number.isFinite(late)).toBe(true);
  expect(late).toBeGreaterThanOrEqual(0);
});

test('a tall spacer cannot scroll the page and the dvh probe is gone', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.debug-probe-dvh')).toHaveCount(0);

  const scrolled = await page.evaluate(async () => {
    const spacer = document.createElement('div');
    spacer.style.height = '2000px';
    document.body.append(spacer);
    window.scrollTo(0, 40);
    document.documentElement.scrollTop = 40;
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    const value = window.scrollY;
    spacer.remove();
    return value;
  });
  expect(scrolled).toBe(0);
});

test('#app covers the viewport after a resize', async ({ page }) => {
  await boot(page);

  for (const size of [
    { width: 844, height: 390 },
    { width: 375, height: 667 },
  ]) {
    await settleViewport(page, size);
    const metrics = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('#app');
      if (!app) throw new Error('missing app');
      const rect = app.getBoundingClientRect();
      return {
        box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    });
    expect(metrics.viewport).toEqual(size);
    expect(metrics.box).toEqual({ x: 0, y: 0, ...metrics.viewport });
  }
});

test('the viewport clamps the page scale, which standalone ios honours', async ({ page }) => {
  await boot(page);
  const content = await page.evaluate(
    () => document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
  );
  expect(content).toContain('maximum-scale=1');

  for (const size of [
    { width: 844, height: 390 },
    { width: 375, height: 667 },
  ]) {
    await settleViewport(page, size);
    const metrics = await page.evaluate(() => ({
      scale: window.visualViewport?.scale ?? 1,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
    }));
    expect(metrics.scale).toBe(1);
    expect(metrics.clientWidth).toBe(metrics.innerWidth);
  }
});

test('#app fills the viewport without a fixed root', async ({ page }) => {
  await boot(page);

  for (const size of [
    { width: 844, height: 390 },
    { width: 375, height: 667 },
  ]) {
    await settleViewport(page, size);
    const metrics = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('#app');
      if (!app) throw new Error('missing app');
      const rect = app.getBoundingClientRect();
      return {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        inner: Math.round(window.innerHeight),
        innerWidth: Math.round(window.innerWidth),
        position: getComputedStyle(app).position,
      };
    });
    expect(metrics.position).toBe('static');
    expect(metrics.left).toBe(0);
    expect(metrics.top).toBe(0);
    expect(metrics.width).toBe(metrics.innerWidth);
    expect(metrics.height).toBe(metrics.inner);
  }
});

test('the sheet and its panel fit without scrolling', async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await expect(page.locator('.dev-readout')).toBeVisible();

  for (const size of [
    { width: 844, height: 390 },
    { width: 667, height: 375 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
  ]) {
    await settleViewport(page, size);
    const metrics = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      bodyWidth: document.body.scrollWidth,
      bodyHeight: document.body.scrollHeight,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.height);
    expect(metrics.bodyWidth).toBeLessThanOrEqual(metrics.width);
    expect(metrics.bodyHeight).toBeLessThanOrEqual(metrics.height);

    const panel = await page.locator('.dev-modal-panel').boundingBox();
    expect(panel).not.toBeNull();
    expect(panel!.x).toBeGreaterThanOrEqual(0);
    expect(panel!.y).toBeGreaterThanOrEqual(0);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(size.width);
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(size.height);

    const inner = await page.locator('.dev-modal').evaluate((node) => ({
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    }));
    expect(inner.scrollHeight).toBeLessThanOrEqual(inner.clientHeight);

    const readout = await page.locator('.dev-readout').boundingBox();
    expect(readout).not.toBeNull();
    expect(readout!.x).toBeGreaterThanOrEqual(0);
    expect(readout!.y).toBeGreaterThanOrEqual(0);
    expect(readout!.x + readout!.width).toBeLessThanOrEqual(size.width);
    expect(readout!.y + readout!.height).toBeLessThanOrEqual(size.height);
  }
});

test('the switches persist and the readout reports them after a reload', async ({ page }) => {
  await boot(page);
  await openSettings(page);

  await page.locator('.dev-modal input[data-key="mono"]').check();
  await page.locator('.dev-modal input[data-key="cheap"]').check();
  await page.locator('.dev-modal input[data-key="keepAlive"]').uncheck();

  const stored = await page.evaluate(() => localStorage.getItem('zth.debug'));
  expect(JSON.parse(stored ?? 'null')).toEqual({
    mono: true,
    cheap: true,
    keepAlive: false,
    bigHop: false,
    smallBlock: false,
    directFeed: true,
    rate: 'native',
  });

  await page.reload();
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
  await expect(page.locator('.keep-alive')).toHaveCount(0);

  await openSettings(page);
  await expect(page.locator('.dev-modal input[data-key="mono"]')).toBeChecked();
  await expect(page.locator('.dev-modal input[data-key="cheap"]')).toBeChecked();
  await expect(page.locator('.dev-modal input[data-key="keepAlive"]')).not.toBeChecked();

  const lines = await readoutLines(page);
  expect(lines[0]).toMatch(STATS);
  expect(lines[0]).toContain('cheaper');
  expect(lines[0]).toContain('mono');
});

test('direct feed can be turned off and still plays', async ({ page }) => {
  await bootFixture(page);
  await openSettings(page);
  await page.locator('.dev-modal input[data-key="directFeed"]').uncheck();

  await reloadFixture(page);
  await openSettings(page);
  const lines = await readoutLines(page);
  expect(lines[0]).toMatch(STATS);
  expect(lines[0]).toContain('seek');
  await playToSignal(page);

  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  expect(stats?.directFeed).toBe(false);
});

test('bigger hop reports a 64 ms hop and still plays', async ({ page }) => {
  await bootFixture(page);
  await openSettings(page);
  await page.locator('.dev-modal input[data-key="bigHop"]').check();

  await reloadFixture(page);
  await openSettings(page);
  const lines = await readoutLines(page);
  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  const rate = stats?.sampleRate ?? 0;
  const intervalMs = ((stats?.interval ?? 0) / rate) * 1000;
  expect(intervalMs).toBeCloseTo(64, 0);
  expect((stats?.interval ?? 0) % 256).toBe(0);
  expect(lines[1]).toContain(`blk 120 · int ${stats?.interval}`);
  await playToSignal(page);
});

test('smaller block reports blk 60 and still plays', async ({ page }) => {
  await bootFixture(page);
  await openSettings(page);
  await page.locator('.dev-modal input[data-key="smallBlock"]').check();

  await reloadFixture(page);
  await openSettings(page);
  const lines = await readoutLines(page);
  expect(lines[1]).toContain('blk 60 · int 1536');
  await playToSignal(page);
});

test('each sample rate is honoured and still plays', async ({ page }) => {
  for (const [value, hz, interval] of [
    ['32000', 32000, 1024],
    ['24000', 24000, 768],
  ] as const) {
    await bootFixture(page);
    await openSettings(page);
    await expect(page.locator('.dev-modal input[name="dev-rate"]')).toHaveCount(3);
    await page.locator(`.dev-modal input[name="dev-rate"][value="${value}"]`).check();

    await reloadFixture(page);
    await openSettings(page);
    const lines = await readoutLines(page);
    expect(lines[0]).toContain(`${hz} Hz`);
    expect(lines[1]).toContain(`blk 120 · int ${interval}`);
    await playToSignal(page);

    await page.evaluate(() => localStorage.removeItem('zth.debug'));
  }
});

test('the native rate keeps the 32 ms hop', async ({ page }) => {
  await bootFixture(page);
  await openSettings(page);
  const lines = await readoutLines(page);
  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  expect([44100, 48000]).toContain(stats?.sampleRate);
  expect(stats?.interval).toBe(1536);
  expect(lines[1]).toContain('blk 120 · int 1536');

  await playToSignal(page);
  const late = await page.evaluate(() => window.__zth?.stats()?.lateQuanta ?? NaN);
  expect(Number.isFinite(late)).toBe(true);
  expect(late).toBeGreaterThanOrEqual(0);
  expect(Number.isInteger(late)).toBe(true);
});

test('cheap ignores the bigger hop switch', async ({ page }) => {
  await bootFixture(page);
  await openSettings(page);
  await page.locator('.dev-modal input[data-key="cheap"]').check();
  await page.locator('.dev-modal input[data-key="bigHop"]').check();

  await reloadFixture(page);
  await openSettings(page);
  const lines = await readoutLines(page);
  const stats = await page.evaluate(() => window.__zth?.stats() ?? null);
  expect(stats?.preset).toBe('cheaper');
  expect(lines[0]).toContain('cheaper');
  expect(stats?.interval).not.toBe(3072);
  expect(lines[1]).toContain(`blk ${stats?.blockMs} · int ${stats?.interval}`);
});

test('smaller block wins over bigger hop', async ({ page }) => {
  await bootFixture(page);
  await openSettings(page);
  await page.locator('.dev-modal input[data-key="smallBlock"]').check();
  await page.locator('.dev-modal input[data-key="bigHop"]').check();

  await reloadFixture(page);
  await openSettings(page);
  const lines = await readoutLines(page);
  expect(lines[1]).toContain('blk 60 · int 1536');
});

test('the total time opens the settings on five quick taps only', async ({ page }) => {
  await bootFixture(page);
  const total = page.locator('.time.total');
  await expect(total).toBeVisible();

  for (let i = 0; i < 5; i++) await total.click();
  await expect(page.locator('.dev-modal')).toBeVisible();
  await page.locator('.dev-modal-close').click();
  await expect(page.locator('.dev-modal')).toBeHidden();

  for (let i = 0; i < 5; i++) {
    await total.click();
    if (i < 4) await page.waitForTimeout(1600);
  }
  await expect(page.locator('.dev-modal')).toBeHidden();
});
