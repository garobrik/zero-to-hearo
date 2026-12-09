import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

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

const SIZES = [
  { width: 844, height: 390 },
  { width: 932, height: 430 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 667, height: 375 },
  { width: 375, height: 667 },
];

test.describe('layout', () => {
  test('the grid rows size to content around a growing transport row', async ({ page }) => {
    await boot(page);

    for (const size of SIZES) {
      await page.setViewportSize(size);
      await settle(page);
      const metrics = await page.evaluate(() => {
        const app = document.querySelector<HTMLElement>('#app');
        if (!app) throw new Error('missing app');
        const style = getComputedStyle(app);
        const rect = app.getBoundingClientRect();
        const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        const names = ['header', 'transport', 'speed', 'scrubber'];
        return {
          contentHeight: rect.height - padding,
          gap: parseFloat(style.rowGap) || 0,
          rows: names.map((name) => {
            const row = document.querySelector<HTMLElement>(`[data-row="${name}"]`);
            if (!row) throw new Error(`missing row ${name}`);
            const box = row.getBoundingClientRect();
            return { name, height: box.height, top: box.top };
          }),
        };
      });

      const byName = Object.fromEntries(metrics.rows.map((row) => [row.name, row]));
      const sum =
        metrics.rows.reduce((total, row) => total + row.height, 0) +
        metrics.gap * (metrics.rows.length - 1);
      expect(Math.abs(sum - metrics.contentHeight)).toBeLessThanOrEqual(2);
      expect(metrics.gap).toBeGreaterThan(0);
      expect(byName.header!.height).toBeLessThan(byName.transport!.height);
      expect(byName.scrubber!.height).toBeLessThan(byName.transport!.height);
      expect(byName.header!.top).toBeLessThan(byName.transport!.top);
      expect(byName.transport!.top).toBeLessThan(byName.speed!.top);
      expect(byName.speed!.top).toBeLessThan(byName.scrubber!.top);
    }
  });

  test('each transport button is a full-height third of the inner width', async ({ page }) => {
    await boot(page, '/?demo=1');

    for (const size of SIZES) {
      await page.setViewportSize(size);
      await settle(page);
      const metrics = await page.evaluate(() => {
        const app = document.querySelector<HTMLElement>('#app');
        const transport = document.querySelector<HTMLElement>('[data-row="transport"]');
        if (!app || !transport) throw new Error('missing layout');
        const style = getComputedStyle(app);
        const rect = app.getBoundingClientRect();
        const innerWidth =
          rect.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const contentLeft = rect.left + parseFloat(style.paddingLeft);
        const contentRight = rect.right - parseFloat(style.paddingRight);
        const rowBox = transport.getBoundingClientRect();
        return {
          innerWidth,
          contentLeft,
          contentRight,
          rowHeight: rowBox.height,
          buttons: [...transport.querySelectorAll<HTMLButtonElement>('button')].map((button) => {
            const box = button.getBoundingClientRect();
            const computed = getComputedStyle(button);
            const content = button.querySelector('svg');
            let label = content?.getBoundingClientRect() ?? null;
            if (!label) {
              const range = document.createRange();
              range.selectNodeContents(button);
              label = range.getBoundingClientRect();
            }
            return {
              left: box.left,
              right: box.right,
              width: box.width,
              height: box.height,
              display: computed.display,
              justifyItems: computed.justifyItems,
              alignItems: computed.alignItems,
              centreX: (box.left + box.right) / 2,
              centreY: (box.top + box.bottom) / 2,
              labelX: (label.left + label.right) / 2,
              labelY: (label.top + label.bottom) / 2,
            };
          }),
        };
      });

      expect(metrics.buttons).toHaveLength(3);
      for (const button of metrics.buttons) {
        expect(Math.abs(button.width - metrics.innerWidth / 3)).toBeLessThanOrEqual(2);
        expect(Math.abs(button.height - metrics.rowHeight)).toBeLessThanOrEqual(2);
        expect(button.display).toBe('grid');
        expect(button.justifyItems).toBe('center');
        expect(button.alignItems).toBe('center');
        expect(Math.abs(button.labelX - button.centreX)).toBeLessThanOrEqual(4);
        expect(Math.abs(button.labelY - button.centreY)).toBeLessThanOrEqual(4);
      }
      expect(Math.abs(metrics.buttons[0]!.left - metrics.contentLeft)).toBeLessThanOrEqual(2);
      expect(Math.abs(metrics.buttons[2]!.right - metrics.contentRight)).toBeLessThanOrEqual(2);
      expect(metrics.buttons[1]!.left - metrics.buttons[0]!.right).toBeLessThanOrEqual(1);
      expect(metrics.buttons[2]!.left - metrics.buttons[1]!.right).toBeLessThanOrEqual(1);
    }
  });

  test('the six speeds sit on one line above the scrubber at any size', async ({ page }) => {
    await boot(page, '/?fixture=1');
    for (const size of [
      { width: 375, height: 667 },
      { width: 667, height: 375 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 932, height: 430 },
    ]) {
      await page.setViewportSize(size);
      await settle(page);
      const metrics = await page.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('.speed-bar');
        const speeds = document.querySelector<HTMLElement>('.speeds');
        const scrub = document.querySelector<HTMLElement>('[data-row="scrubber"]');
        if (!bar || !speeds || !scrub) throw new Error('missing speed bar');
        const buttons = [...speeds.querySelectorAll<HTMLElement>('.speed')];
        const box = speeds.getBoundingClientRect();
        const barBox = bar.getBoundingClientRect();
        const tops = buttons.map((button) => button.getBoundingClientRect().top);
        return {
          count: buttons.length,
          labels: buttons.map((button) => button.textContent),
          width: box.width,
          scrollWidth: speeds.scrollWidth,
          available: barBox.width,
          fontSize: parseFloat(getComputedStyle(buttons[0]!).fontSize),
          sameLine: Math.max(...tops) - Math.min(...tops) <= 1,
          rightGap: barBox.right - box.right,
          aboveScrubber: box.bottom <= scrub.getBoundingClientRect().top + 1,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(metrics.count).toBe(6);
      expect(metrics.labels).toEqual(['×0.33', '×0.5', '×0.6', '×0.75', '×0.9', '×1.0']);
      expect(metrics.width).toBeLessThanOrEqual(metrics.available + 0.5);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.available + 1);
      expect(metrics.fontSize).toBeGreaterThanOrEqual(15);
      expect(metrics.sameLine).toBe(true);
      expect(metrics.rightGap).toBeLessThanOrEqual(1);
      expect(metrics.aboveScrubber).toBe(true);
      expect(metrics.overflow).toBeLessThanOrEqual(0);
    }
  });

  test('the document never scrolls at any supported size', async ({ page }) => {
    await boot(page);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await settle(page);
      const metrics = await page.evaluate(() => ({
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        bodyWidth: document.body.scrollWidth,
        bodyHeight: document.body.scrollHeight,
        appWidth: document.querySelector<HTMLElement>('#app')?.scrollWidth ?? 0,
        appHeight: document.querySelector<HTMLElement>('#app')?.scrollHeight ?? 0,
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight + 1);
      expect(metrics.bodyWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
      expect(metrics.bodyHeight).toBeLessThanOrEqual(metrics.innerHeight + 1);
      expect(metrics.appWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
      expect(metrics.appHeight).toBeLessThanOrEqual(metrics.innerHeight + 1);
    }
  });

  test('every visible element is inside the viewport at every supported size', async ({ page }) => {
    await boot(page, '/?demo=1');
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await settle(page);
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
      expect(outside, `${size.width}x${size.height}`).toEqual([]);
    }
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

  test('?demo=1 loads the synthetic track without header stats', async ({ page }) => {
    await boot(page, '/?demo=1');
    await expect(page.locator('.title')).toHaveText('Nocturne in E-flat, Op. 9 No. 2');
    await expect(page.locator('.meta')).toBeHidden();
    await expect(page.locator('.meta')).toHaveText('');
    expect(await page.locator('body').innerText()).not.toContain('6.1 MB');
    const selected = page.locator('.speed[aria-checked="true"]');
    await expect(selected).toHaveCount(1);
    await expect(selected).toHaveText('×0.75');
    await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
    expect(
      await page.locator('canvas.wave').evaluate((node) => getComputedStyle(node).cursor),
    ).toBe('pointer');
  });

  test('the storage line wraps whole sections and drops the dot', async ({ page }) => {
    await boot(page);
    await page.locator('.lib-open').click();
    await expect(page.locator('.library')).toBeVisible();
    await expect(page.locator('.lib-storage')).toContainText('cached');
    const storageParts = page.locator('.lib-storage-part');
    await expect(storageParts).toHaveCount(2);

    await page.setViewportSize({ width: 844, height: 390 });
    await settle(page);
    await expect
      .poll(() => page.locator('.lib-storage').getAttribute('class'))
      .not.toContain('is-stacked');
    const wide = await page.evaluate(() => {
      const storage = document.querySelector<HTMLElement>('.lib-storage');
      const dot = document.querySelector<HTMLElement>('.lib-storage-dot');
      const partNodes = [...document.querySelectorAll<HTMLElement>('.lib-storage-part')];
      if (!storage || !dot || partNodes.length !== 2) throw new Error('missing storage line');
      const boxes = partNodes.map((part) => part.getBoundingClientRect());
      return {
        dotDisplay: getComputedStyle(dot).display,
        tops: boxes.map((box) => box.top),
        bottoms: boxes.map((box) => box.bottom),
        lefts: boxes.map((box) => box.left),
        rights: boxes.map((box) => box.right),
        texts: partNodes.map((part) => part.textContent),
        scrollWidth: storage.scrollWidth,
        width: storage.clientWidth,
        persistHeight: partNodes[1]!.tagName === 'BUTTON' ? boxes[1]!.height : 44,
      };
    });
    expect(wide.dotDisplay).not.toBe('none');
    expect(Math.max(...wide.tops)).toBeLessThan(Math.min(...wide.bottoms));
    expect(wide.lefts[1]!).toBeGreaterThan(wide.rights[0]!);
    expect(wide.texts[0]).toContain('cached');
    expect(wide.texts[1]).toMatch(/^(grant persistent storage|persistent storage granted)$/);
    expect(wide.scrollWidth).toBeLessThanOrEqual(wide.width + 1);
    if (wide.texts[1] === 'grant persistent storage') {
      expect(wide.persistHeight).toBeGreaterThanOrEqual(44);
    }

    await page.setViewportSize({ width: 375, height: 667 });
    await settle(page);
    await expect
      .poll(() => page.locator('.lib-storage').getAttribute('class'))
      .toContain('is-stacked');
    const narrow = await page.evaluate(() => {
      const storage = document.querySelector<HTMLElement>('.lib-storage');
      const dot = document.querySelector<HTMLElement>('.lib-storage-dot');
      const partNodes = [...document.querySelectorAll<HTMLElement>('.lib-storage-part')];
      if (!storage || !dot || partNodes.length !== 2) throw new Error('missing storage line');
      const boxes = partNodes.map((part) => part.getBoundingClientRect());
      const styles = partNodes.map((part) => getComputedStyle(part));
      return {
        dotDisplay: getComputedStyle(dot).display,
        tops: boxes.map((box) => box.top),
        texts: partNodes.map((part) => part.textContent),
        whiteSpaces: styles.map((style) => style.whiteSpace),
        scrollWidth: storage.scrollWidth,
        width: storage.clientWidth,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(narrow.dotDisplay).toBe('none');
    expect(narrow.tops[1]!).toBeGreaterThan(narrow.tops[0]! + 5);
    expect(wide.texts[0]).toContain('cached');
    expect(wide.texts[1]).toMatch(/^(grant persistent storage|persistent storage granted)$/);
    expect(narrow.whiteSpaces).toEqual(['nowrap', 'nowrap']);
    expect(wide.scrollWidth).toBeLessThanOrEqual(wide.width + 1);
    expect(narrow.overflow).toBeLessThanOrEqual(0);
  });

  test('the library footer is one row with the add button bottom right', async ({ page }) => {
    await boot(page);
    for (const size of [
      { width: 390, height: 844 },
      { width: 375, height: 667 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await page.locator('.lib-open').click();
      await expect(page.locator('.library')).toBeVisible();
      await expect(page.locator('.lib-note')).toHaveCount(0);
      await expect(page.locator('.lib-add-row')).toHaveCount(0);
      const metrics = await page.evaluate(() => {
        const add = document.querySelector<HTMLElement>('.lib-add');
        const storage = document.querySelector<HTMLElement>('.lib-storage');
        const app = document.querySelector<HTMLElement>('#app');
        if (!add || !storage || !app) throw new Error('missing library footer');
        const addBox = add.getBoundingClientRect();
        const storageBox = storage.getBoundingClientRect();
        return {
          add: { left: addBox.left, right: addBox.right, bottom: addBox.bottom },
          storage: {
            left: storageBox.left,
            right: storageBox.right,
            bottom: storageBox.bottom,
          },
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          addBorder: getComputedStyle(add).borderTopWidth,
          addRadius: getComputedStyle(add).borderTopLeftRadius,
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight,
        };
      });
      expect(metrics.addBorder).toBe('3px');
      expect(metrics.addRadius).toBe('5px');
      expect(metrics.add.right).toBeLessThanOrEqual(metrics.viewportWidth);
      expect(metrics.add.left).toBeGreaterThan(metrics.storage.left);
      expect(Math.abs(metrics.add.bottom - metrics.storage.bottom)).toBeLessThanOrEqual(2);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.viewportHeight + 1);
      await page.locator('.lib-close').click();
      await expect(page.locator('.library')).toBeHidden();
    }
  });
});
