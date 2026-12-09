import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { stat } from 'node:fs/promises';

const TONE = 'e2e/.tmp/tone-12s.wav';
const SECOND = 'e2e/.tmp/second-tone.wav';
const THIRD = 'e2e/.tmp/third-tone.wav';

interface Boot {
  errors: string[];
  failed: string[];
}

async function boot(page: Page): Promise<Boot> {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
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

async function openLibrary(page: Page): Promise<void> {
  await page.locator('.lib-open').click();
  await expect(page.locator('.library')).toBeVisible();
}

async function pick(page: Page, files: string | string[]): Promise<void> {
  await page.locator('.library input[type="file"]').setInputFiles(files);
}

async function importSingle(page: Page, name = 'tone-12s'): Promise<void> {
  await openLibrary(page);
  await pick(page, TONE);
  await expect(page.locator('.lib-name')).toBeVisible();
  await page.locator('.lib-name-input').fill(name);
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.title')).toHaveText(name);
}

type DelayHook = { setDecodeDelay?: (ms: number) => void };

async function installDecodeDelay(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const settings = { delay: 0 };
    (window as unknown as DelayHook).setDecodeDelay = (ms: number) => {
      settings.delay = ms;
    };
    const proto = AudioContext.prototype as unknown as {
      decodeAudioData: (...args: unknown[]) => Promise<AudioBuffer>;
    };
    const original = proto.decodeAudioData;
    proto.decodeAudioData = function (this: AudioContext, ...args: unknown[]) {
      return new Promise<AudioBuffer>((resolve) => setTimeout(resolve, settings.delay)).then(() =>
        original.apply(this, args),
      );
    };
  });
}

async function delayDecode(page: Page, ms: number): Promise<void> {
  await page.evaluate((value) => {
    (window as unknown as DelayHook).setDecodeDelay?.(value);
  }, ms);
}

async function overflow(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const app = document.querySelector<HTMLElement>('#app');
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      bodyWidth: document.body.scrollWidth,
      bodyHeight: document.body.scrollHeight,
      appWidth: app?.scrollWidth ?? 0,
      appHeight: app?.scrollHeight ?? 0,
    };
  });
}

async function boxes(
  items: Locator,
): Promise<{ width: number; height: number; right: number; left: number }[]> {
  return items.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { width: box.width, height: box.height, right: box.right, left: box.left };
    }),
  );
}

test('one file asks for a title, prefilled and selected, and imports with it', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, TONE);

  const naming = page.locator('.lib-name');
  await expect(naming).toBeVisible();
  await expect(page.locator('.lib-name-label')).toHaveText('name this piece');
  const input = page.locator('.lib-name-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('tone-12s');
  const selected = await input.evaluate((node) => {
    const field = node as HTMLInputElement;
    return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  });
  expect(selected).toBe('tone-12s');

  await input.fill('my étude');
  await page.keyboard.press('Enter');

  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.lib-row-title')).toHaveText('my étude');
  await expect(page.locator('.title')).toHaveText('my étude');
  await expect(naming).toBeHidden();
  await expect(page.locator('.lib-add')).toBeVisible();
  await expect(page.locator('.lib-name-input')).toHaveCount(1);
  await expect(page.locator('.lib-error')).toBeHidden();
  expect(booted.errors).toEqual([]);
});

test('cancel discards the picked file and adds nothing', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, TONE);
  await expect(page.locator('.lib-name')).toBeVisible();

  await page.locator('.lib-name-cancel').click();
  await expect(page.locator('.lib-name')).toBeHidden();
  await expect(page.locator('.lib-add')).toBeVisible();
  await expect(page.locator('.lib-row')).toHaveCount(0);
  await expect(page.locator('.title')).toHaveText('nothing loaded');

  await page.waitForTimeout(300);
  await expect(page.locator('.lib-row')).toHaveCount(0);
  await expect(page.locator('.lib-sub')).toHaveText('0 pieces');
  expect(booted.errors).toEqual([]);
});

test('closing the library while naming discards the file', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, TONE);
  await expect(page.locator('.lib-name')).toBeVisible();

  await page.locator('.lib-close').click();
  await expect(page.locator('.library')).toBeHidden();
  await openLibrary(page);
  await expect(page.locator('.lib-name')).toBeHidden();
  await expect(page.locator('.lib-row')).toHaveCount(0);
  expect(booted.errors).toEqual([]);
});

test('rename updates the row and the current header, and survives reload', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, TONE);
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.title')).toHaveText('tone-12s');

  const rename = page.locator('.lib-rename');
  const input = page.locator('.lib-rename-input');
  await rename.click();
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('tone-12s');
  const selected = await input.evaluate((node) => {
    const field = node as HTMLInputElement;
    return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  });
  expect(selected).toBe('tone-12s');

  await input.fill('my étude');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lib-row-title')).toHaveText('my étude');
  await expect(page.locator('.title')).toHaveText('my étude');

  await rename.click();
  await input.fill('scratch');
  await page.keyboard.press('Escape');
  await expect(page.locator('.lib-row-title')).toHaveText('my étude');
  await expect(page.locator('.title')).toHaveText('my étude');

  await rename.click();
  await input.fill('   ');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lib-row-title')).toHaveText('my étude');
  await expect(page.locator('.title')).toHaveText('my étude');

  await rename.click();
  await input.fill('blurred title');
  await page.locator('.lib-title').click();
  await expect(page.locator('.lib-row-title')).toHaveText('blurred title');
  await expect(page.locator('.title')).toHaveText('blurred title');

  await page.locator('.lib-close').click();
  await page.reload();
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 11.9, undefined, {
    timeout: 30_000,
  });
  await expect(page.locator('.title')).toHaveText('blurred title');
  await openLibrary(page);
  await expect(page.locator('.lib-row-title')).toHaveText('blurred title');
  expect(booted.errors).toEqual([]);
});

test('download saves the stored blob under the title and keeps the original extension', async ({
  page,
}) => {
  const booted = await boot(page);
  await importSingle(page);

  const first = page.waitForEvent('download');
  await page.locator('.lib-download').click();
  const download = await first;
  expect(download.suggestedFilename()).toBe('tone-12s.wav');
  const path = await download.path();
  expect(path).not.toBeNull();
  expect((await stat(path!)).size).toBeGreaterThan(0);

  await page.locator('.lib-rename').click();
  await page.locator('.lib-rename-input').fill('my étude');
  await page.keyboard.press('Enter');
  await expect(page.locator('.lib-row-title')).toHaveText('my étude');

  const second = page.waitForEvent('download');
  await page.locator('.lib-download').click();
  const renamed = await second;
  expect(renamed.suggestedFilename()).toBe('my-étude.wav');
  const renamedPath = await renamed.path();
  expect(renamedPath).not.toBeNull();
  expect((await stat(renamedPath!)).size).toBeGreaterThan(0);
  expect(booted.errors).toEqual([]);
});

test('rename and download are disabled only on the row being read', async ({ page }) => {
  await installDecodeDelay(page);
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, [TONE, SECOND]);
  const rows = page.locator('.lib-row');
  await expect(rows).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(11.9);

  await delayDecode(page, 1600);
  const busy = rows.first();
  const other = rows.nth(1);
  const before = await busy.boundingBox();
  if (!before) throw new Error('missing row before load');

  await busy.locator('.lib-load').click();
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  await expect(busy.locator('.lib-rename')).toBeDisabled();
  await expect(busy.locator('.lib-download')).toBeDisabled();
  await expect(other.locator('.lib-rename')).toBeEnabled();
  await expect(other.locator('.lib-download')).toBeEnabled();

  const during = await busy.boundingBox();
  if (!during) throw new Error('missing row while busy');
  expect(Math.abs(during.height - before.height)).toBeLessThanOrEqual(2);

  await expect(page.locator('.library')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('.title')).toHaveText('tone-12s');
  expect(booted.errors).toEqual([]);
});

test('the action row and naming step fit at 375x667 and 844x390 without overflow', async ({
  page,
}) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, [TONE, SECOND, THIRD]);
  await expect(page.locator('.lib-row')).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(0);

  for (const size of [
    { width: 375, height: 667 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await settle(page);

    const metrics = await overflow(page);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width + 1);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.height + 1);
    expect(metrics.bodyWidth).toBeLessThanOrEqual(metrics.width + 1);
    expect(metrics.bodyHeight).toBeLessThanOrEqual(metrics.height + 1);
    expect(metrics.appWidth).toBeLessThanOrEqual(metrics.width + 1);
    expect(metrics.appHeight).toBeLessThanOrEqual(metrics.height + 1);

    const rowBoxes = await boxes(page.locator('.lib-row'));
    expect(rowBoxes).toHaveLength(3);
    for (const box of rowBoxes) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(size.width + 0.5);
    }

    const actionBoxes = await boxes(page.locator('.lib-actions button'));
    expect(actionBoxes).toHaveLength(9);
    for (const box of actionBoxes) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.right).toBeLessThanOrEqual(size.width + 0.5);
    }

    await pick(page, TONE);
    await expect(page.locator('.lib-name')).toBeVisible();
    const naming = await boxes(page.locator('.lib-name'));
    expect(naming[0]!.left).toBeGreaterThanOrEqual(0);
    expect(naming[0]!.right).toBeLessThanOrEqual(size.width + 0.5);
    const namingOverflow = await overflow(page);
    expect(namingOverflow.scrollWidth).toBeLessThanOrEqual(size.width + 1);
    expect(namingOverflow.scrollHeight).toBeLessThanOrEqual(size.height + 1);
    const namingButtons = await boxes(page.locator('.lib-name-actions button'));
    for (const box of namingButtons) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    await page.locator('.lib-name-cancel').click();
    await expect(page.locator('.lib-name')).toBeHidden();
  }

  expect(booted.errors).toEqual([]);
});
