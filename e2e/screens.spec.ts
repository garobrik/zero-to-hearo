import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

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
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await settle(page);
}

test.describe('layout', () => {
  test('the three grid rows are 5/12, 5/12 and 2/12', async ({ page }) => {
    await boot(page);
    const rows = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('#app');
      if (!app) throw new Error('missing app');
      const height = app.getBoundingClientRect().height;
      return ['header', 'transport', 'scrubber'].map((name) => {
        const el = document.querySelector<HTMLElement>(`[data-row="${name}"]`);
        if (!el) throw new Error(`missing row ${name}`);
        return { name, height: el.getBoundingClientRect().height, app: height };
      });
    });

    const fractions = [5 / 12, 5 / 12, 2 / 12];
    rows.forEach((row, i) => {
      expect(Math.abs(row.height - row.app * fractions[i]!)).toBeLessThanOrEqual(2);
    });
  });

  test('the document never scrolls at 844x390 or 932x430', async ({ page }) => {
    await boot(page);
    const first = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      inner: window.innerHeight,
      body: document.body.scrollHeight,
    }));
    expect(first.scroll).toBeLessThanOrEqual(first.inner + 1);
    expect(first.body).toBeLessThanOrEqual(first.inner + 1);

    await page.setViewportSize({ width: 932, height: 430 });
    await page.reload();
    await settle(page);
    const second = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      inner: window.innerHeight,
      body: document.body.scrollHeight,
    }));
    expect(second.scroll).toBeLessThanOrEqual(second.inner + 1);
    expect(second.body).toBeLessThanOrEqual(second.inner + 1);
  });

  test('every visible element is inside the viewport at 844x390', async ({ page }) => {
    await boot(page, '/?demo=1');
    const outside = await page.evaluate(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        if (el.getClientRects().length === 0) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        if (
          rect.left < -0.5 ||
          rect.top < -0.5 ||
          rect.right > vw + 0.5 ||
          rect.bottom > vh + 0.5
        ) {
          bad.push(
            `${el.tagName.toLowerCase()}.${el.className} ${rect.left},${rect.top},${rect.right},${rect.bottom}`,
          );
        }
      }
      return bad;
    });
    expect(outside).toEqual([]);
  });

  test('both families are actually loaded', async ({ page }) => {
    await boot(page);
    const loaded = await page.evaluate(() => ({
      fraunces: document.fonts.check('16px Fraunces'),
      literata: document.fonts.check('16px Literata'),
    }));
    expect(loaded.fraunces).toBe(true);
    expect(loaded.literata).toBe(true);
  });

  test('the waveform canvas has drawn pixels', async ({ page }) => {
    await boot(page, '/?demo=1');
    const distinct = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas.wave');
      if (!canvas) throw new Error('missing canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('missing context');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const values = new Set<number>();
      for (let i = 0; i < data.length; i += 4) {
        values.add(
          ((data[i]! << 24) | (data[i + 1]! << 16) | (data[i + 2]! << 8) | data[i + 3]!) >>> 0,
        );
      }
      return values.size;
    });
    expect(distinct).toBeGreaterThan(1);
  });

  test('?demo=1 loads the synthetic track', async ({ page }) => {
    await boot(page, '/?demo=1');
    await expect(page.locator('.title')).toHaveText('Nocturne in E-flat, Op. 9 No. 2');
    await expect(page.locator('.meta')).toHaveText('4:37 · m4a · 6.1 MB');
    const selected = page.locator('.speed[aria-checked="true"]');
    await expect(selected).toHaveCount(1);
    await expect(selected).toHaveText('×0.75');
    await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
  });
});

test.describe('screens', () => {
  test('empty phone', async ({ page }) => {
    await boot(page);
    await expect(page.locator('.title')).toHaveText('nothing loaded');
    await page.screenshot({ path: 'screenshots/empty-phone.png' });
  });

  test('loaded phone', async ({ page }) => {
    await boot(page, '/?demo=1');
    await page.screenshot({ path: 'screenshots/loaded-phone.png' });
  });
});

test.describe('dark screens', () => {
  test.use({ colorScheme: 'dark' });

  test('loaded phone dark', async ({ page }) => {
    await boot(page, '/?demo=1');
    await page.screenshot({ path: 'screenshots/loaded-phone-dark.png' });
  });
});

test.describe('wide screens', () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

  test('loaded wide', async ({ page }) => {
    await boot(page, '/?demo=1');
    await page.screenshot({ path: 'screenshots/loaded-wide.png' });
  });
});

test.describe('portrait screens', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });

  test('portrait gate', async ({ page }) => {
    await boot(page, '/?demo=1');
    await expect(page.locator('#rotate')).toBeVisible();
    await page.screenshot({ path: 'screenshots/portrait.png' });
  });
});
