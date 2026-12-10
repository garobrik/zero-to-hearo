import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { stat } from 'node:fs/promises';

// Chromium re-reads IndexedDB blobs fine, so this is a regression net, not the Safari repro.
// The repeated-read invariant lives in tests/library.test.ts.
const TONE = 'e2e/.tmp/tone-12s.wav';

async function boot(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

async function waitForTrack(page: Page): Promise<void> {
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 11.9, undefined, {
    timeout: 30_000,
  });
}

async function openLibrary(page: Page): Promise<void> {
  await page.locator('.lib-open').click();
  await expect(page.locator('.library')).toBeVisible();
}

async function seek(page: Page, seconds: number): Promise<void> {
  await page.evaluate((value) => window.__zthEngine?.seek(value), seconds);
}

async function playAndHear(page: Page): Promise<void> {
  await page.locator('.play').click();
  await expect.poll(() => page.evaluate(() => window.__zth?.playing() ?? false)).toBe(true);
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 5_000,
  });
  await page.locator('.play').click();
  await expect.poll(() => page.evaluate(() => window.__zth?.playing() ?? false)).toBe(false);
  await expect(page.locator('.lib-error')).toBeHidden();
}

test('a piece loads, downloads and loads again after a reload', async ({ page }) => {
  const errors = await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(TONE);
  await expect(page.locator('.lib-name')).toBeVisible();
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await waitForTrack(page);

  await page.reload();
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
  await waitForTrack(page);

  // a seek that the load must reset proves the tap itself read the bytes, not the boot decode
  await openLibrary(page);
  await seek(page, 4);
  const row = page.locator('.lib-row').first();
  const id = await row.getAttribute('data-id');
  expect(id).not.toBeNull();
  await row.locator('.lib-load').click();
  await expect(page.locator('.library')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__zth?.position() ?? -1)).toBeLessThan(0.05);
  await expect.poll(() => page.evaluate(() => window.__zth?.trackId() ?? null)).toBe(id);
  await playAndHear(page);

  await openLibrary(page);
  const pending = page.waitForEvent('download');
  await page.locator('.lib-download').click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('tone-12s.wav');
  const path = await download.path();
  expect(path).not.toBeNull();
  expect((await stat(path!)).size).toBeGreaterThan(0);

  await seek(page, 5);
  await page.locator('.lib-load').click();
  await expect(page.locator('.library')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__zth?.position() ?? -1)).toBeLessThan(0.05);
  await playAndHear(page);

  expect(errors).toEqual([]);
});
