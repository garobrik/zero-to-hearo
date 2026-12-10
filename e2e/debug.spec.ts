import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function boot(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__zthEngine), undefined, { timeout: 30_000 });
}

test('without the debug parameter there is no readout', async ({ page }) => {
  await boot(page, '/');
  await expect(page.locator('.debug')).toHaveCount(0);
  await expect(page.locator('.debug-probe')).toHaveCount(0);
});

test('the debug readout reports build, audio and viewport stats', async ({ page }) => {
  await boot(page, '/?debug=1');
  const debug = page.locator('.debug');
  await expect(debug).toBeVisible();
  await expect
    .poll(async () => (await debug.textContent()) ?? '')
    .toMatch(/(stretch|element) · ([0-9a-f]{7}(-dirty)?|unknown) · \d+ Hz · base /);

  const text = (await debug.textContent()) ?? '';
  const lines = text.split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[0]).toContain('lat');
  expect(lines[0]).toContain('blk');
  expect(lines[0]).toContain('int');
  expect(lines[0]).toContain('drift');
  expect(lines[1]).toMatch(/^safe \d+ · vv \d+ · ih \d+ · sh \d+ · standalone (yes|no)$/);

  for (const size of [
    { width: 844, height: 390 },
    { width: 667, height: 375 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    const box = await debug.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);

    const metrics = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.height);
  }
});
