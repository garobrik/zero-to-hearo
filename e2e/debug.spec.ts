import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const STATS =
  /^(stretch|element) · ([0-9a-f]{7}(-dirty)?|unknown) · \d+ Hz · (aligned|cheaper) · (mono|stereo)$/;
const TIMING =
  /^base \d+\.\d{3} · out \d+\.\d{3} · lat \d+\.\d{3} · blk \d+ · int \d+ · drift \d+\.\d{3}$/;
const VIEW =
  /^safe \d+ · vv \d+ · ih \d+ · sh \d+ · dvh \d+ · sc -?\d+ · vvt -?\d+ · standalone (yes|no)$/;

function viewNumber(line: string, name: string): number {
  const match = new RegExp(`(?:^| · )${name} (-?\\d+)(?: · |$)`).exec(line);
  expect(match).not.toBeNull();
  return Number(match![1]);
}

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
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

test('the readout lives only in the sheet', async ({ page }) => {
  await boot(page);
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.debug-probe')).toHaveCount(2);

  await openSettings(page);
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.dev-readout')).toBeVisible();

  await page.locator('.dev-modal-close').click();
  await expect(page.locator('.dev-modal')).toBeHidden();
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.debug-probe')).toHaveCount(2);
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
  await expect(modal.locator('input[type="checkbox"]')).toHaveCount(3);
  await expect(page.locator('.dev-option-label')).toHaveText([
    'mono',
    'cheaper preset',
    'silent loop',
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
  expect(lines[2]).toMatch(VIEW);
});

test('the dvh probe measures the viewport', async ({ page }) => {
  await boot(page);
  await openSettings(page);

  const line = (await readoutLines(page))[2]!;
  expect(line).toMatch(VIEW);
  expect(viewNumber(line, 'dvh')).toBe(viewNumber(line, 'ih'));
});

test('#app covers the viewport after a resize', async ({ page }) => {
  await boot(page);

  for (const size of [
    { width: 844, height: 390 },
    { width: 375, height: 667 },
  ]) {
    await page.setViewportSize(size);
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
    await page.setViewportSize(size);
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
  expect(JSON.parse(stored ?? 'null')).toEqual({ mono: true, cheap: true, keepAlive: false });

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
