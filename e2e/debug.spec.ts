import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const STATS = /(stretch|element) · ([0-9a-f]{7}(-dirty)?|unknown) · \d+ Hz · base /;
const VIEW = /^safe \d+ · vv \d+ · ih \d+ · sh \d+ · standalone (yes|no)$/;

async function boot(page: Page, url = '/'): Promise<void> {
  await page.goto(url);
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

test('the query parameter no longer shows the readout', async ({ page }) => {
  await boot(page, '/?debug=1');
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.debug-probe')).toHaveCount(0);
});

test('five taps on the library heading open the settings', async ({ page }) => {
  await boot(page);
  await page.locator('.lib-open').click();
  const title = page.locator('.lib-title');
  await expect(title).toBeVisible();

  await title.click();
  await page.waitForTimeout(1600);
  await title.click();
  await title.click();
  await expect(page.locator('.dev-modal')).toBeHidden();

  await page.waitForTimeout(1600);
  for (let i = 0; i < 5; i++) await title.click();
  const modal = page.locator('.dev-modal');
  await expect(modal).toBeVisible();
  await expect(page.locator('.dev-modal-title')).toHaveText('debug');
  await expect(modal.locator('input[type="checkbox"]')).toHaveCount(4);
  await expect(page.locator('.dev-option-label')).toHaveText([
    'show readout',
    'mono',
    'cheaper preset',
    'silent loop',
  ]);
  await expect(page.locator('.dev-modal-note')).toHaveText('engine switches apply on reload');
  await expect(page.locator('.dev-modal-reload')).toHaveText('reload');

  await page.locator('.dev-modal-close').click();
  await expect(modal).toBeHidden();
});

test('show readout appears immediately and survives a reload', async ({ page }) => {
  await boot(page);
  await openSettings(page);

  const toggle = page.locator('.dev-modal input[data-key="readout"]');
  await expect(toggle).not.toBeChecked();
  await toggle.check();

  const debug = page.locator('.debug');
  await expect(debug).toBeVisible();
  await expect.poll(async () => (await debug.textContent()) ?? '').toMatch(STATS);
  const text = (await debug.textContent()) ?? '';
  const lines = text.split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain('drift');
  expect(lines[1]).toMatch(VIEW);

  await toggle.uncheck();
  await expect(debug).toHaveCount(0);
  await toggle.check();
  await expect(debug).toBeVisible();

  const stored = await page.evaluate(() => localStorage.getItem('zth.debug'));
  expect(stored).toContain('"readout":true');

  await page.reload();
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
  await expect(page.locator('.debug')).toBeVisible();
  await expect.poll(async () => (await page.locator('.debug').textContent()) ?? '').toMatch(STATS);
});

test('the settings and the readout fit without scrolling', async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await page.locator('.dev-modal input[data-key="readout"]').check();
  await expect(page.locator('.debug')).toBeVisible();

  for (const size of [
    { width: 844, height: 390 },
    { width: 375, height: 667 },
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

    const debug = await page.locator('.debug').boundingBox();
    expect(debug).not.toBeNull();
    expect(debug!.x).toBeGreaterThanOrEqual(0);
    expect(debug!.y).toBeGreaterThanOrEqual(0);
    expect(debug!.x + debug!.width).toBeLessThanOrEqual(size.width);
    expect(debug!.y + debug!.height).toBeLessThanOrEqual(size.height);
  }
});
