import { expect, test } from '@playwright/test';

// ios scrolls the page by the status bar height after landscape -> portrait, which lifts the
// header under the clock; the document must not be scrollable at all
test('the document cannot be scrolled, whatever ends up in it', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });

  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe(
    'hidden',
  );

  const scrolled = await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.id = 'overflow-probe';
    spacer.style.height = '2000px';
    document.body.append(spacer);
    window.scrollTo(0, 40);
    document.documentElement.scrollTop = 40;
    const value = window.scrollY;
    spacer.remove();
    return value;
  });
  expect(scrolled).toBe(0);

  await page.setViewportSize({ width: 375, height: 667 });
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
