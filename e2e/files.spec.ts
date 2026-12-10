import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { readFile, stat } from 'node:fs/promises';

const TONE = 'e2e/.tmp/tone-12s.wav';
const VIDEO = 'e2e/fixtures/screen-recording.mov';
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

test('a failing download names the error', async ({ page }) => {
  await page.addInitScript(() => {
    const hook = { fail: false };
    (window as unknown as { zthBlobReads?: { fail: boolean } }).zthBlobReads = hook;
    const proto = Blob.prototype as unknown as { arrayBuffer(): Promise<ArrayBuffer> };
    const original = proto.arrayBuffer;
    proto.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
      if (hook.fail) return Promise.reject(new DOMException('boom', 'EncodingError'));
      return original.call(this);
    };
  });
  const booted = await boot(page);
  await importSingle(page);

  await page.evaluate(() => {
    (window as unknown as { zthBlobReads?: { fail: boolean } }).zthBlobReads!.fail = true;
  });
  await page.locator('.lib-download').click();
  const error = page.locator('.lib-error');
  await expect(error).toBeVisible();
  await expect(error).toContainText('EncodingError');
  expect(booted.errors).toEqual([]);
});

test('a screen recording downloads when webkit refuses indexeddb blobs', async ({ page }) => {
  await page.addInitScript(() => {
    const fromIdb = new WeakSet<Blob>();
    const proto = IDBObjectStore.prototype as unknown as {
      get(key: IDBValidKey): IDBRequest;
    };
    const get = proto.get;
    proto.get = function (this: IDBObjectStore, key: IDBValidKey): IDBRequest {
      const request = get.call(this, key);
      request.addEventListener('success', () => {
        const result = request.result as { blob?: Blob } | undefined;
        if (result?.blob instanceof Blob) fromIdb.add(result.blob);
      });
      return request;
    };

    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource): string => {
      const flagged = object instanceof Blob && fromIdb.has(object);
      const probe = window as unknown as { zthIdbBlobFlags?: boolean[] };
      (probe.zthIdbBlobFlags ??= []).push(flagged);
      if (flagged) {
        throw new TypeError('The operation could not be completed. (WebKitBlobResource error 1.)');
      }
      return create(object);
    };
  });

  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, VIDEO);
  await expect(page.locator('.lib-name')).toBeVisible();
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.trim-sheet')).toHaveAttribute('data-phase', 'waveform', {
    timeout: 30_000,
  });
  await page.locator('.trim-whole').click();
  await expect(page.locator('.trim-sheet')).toBeHidden({ timeout: 30_000 });

  const pending = page.waitForEvent('download', { timeout: 15_000 });
  await page.locator('.lib-download').click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.m4a$/);
  const path = await download.path();
  expect(path).not.toBeNull();
  const bytes = await readFile(path!);
  expect(bytes.length).toBeGreaterThan(10_000);
  expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');

  const flags = await page.evaluate(
    () => (window as unknown as { zthIdbBlobFlags?: boolean[] }).zthIdbBlobFlags ?? [],
  );
  expect(flags.at(-1)).toBe(false);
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
      expect(box.height).toBeGreaterThanOrEqual(24);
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

test('row actions sit beside the title, or wrap together as one block', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, [TONE, SECOND, THIRD]);
  await expect(page.locator('.lib-row')).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(0);

  const first = page.locator('.lib-row').first();
  await first.locator('.lib-rename').click();
  await first
    .locator('.lib-rename-input')
    .fill('a very long title that must not split the actions');
  await page.keyboard.press('Enter');
  await expect(first.locator('.lib-row-title')).toHaveText(
    'a very long title that must not split the actions',
  );

  for (const size of [
    { width: 375, height: 667 },
    { width: 667, height: 375 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await settle(page);
    const rows = await page.locator('.lib-row').evaluateAll((nodes) =>
      nodes.map((row) => {
        const titleLine = row.querySelector<HTMLElement>('.lib-title-line');
        const metaLine = row.querySelector<HTMLElement>('.lib-meta-line');
        const meta = row.querySelector<HTMLElement>('.lib-row-meta');
        const actions = row.querySelector<HTMLElement>('.lib-actions');
        if (!titleLine || !metaLine || !meta || !actions) throw new Error('missing row parts');
        const metaBox = meta.getBoundingClientRect();
        const actionBox = actions.getBoundingClientRect();
        const buttons = [...actions.querySelectorAll<HTMLElement>('button')].map((button) => {
          const box = button.getBoundingClientRect();
          return { top: box.top, height: box.height };
        });
        return {
          height: row.getBoundingClientRect().height,
          titleIsFirst: row.firstElementChild === titleLine,
          metaLineIsSecond: row.children[1] === metaLine,
          metaIsFirst: metaLine.firstElementChild === meta,
          actionsAreLast: metaLine.lastElementChild === actions,
          display: getComputedStyle(metaLine).display,
          justify: getComputedStyle(metaLine).justifyContent,
          metaBottom: metaBox.bottom,
          actionTop: actionBox.top,
          buttons,
        };
      }),
    );

    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.titleIsFirst).toBe(true);
      expect(row.metaLineIsSecond).toBe(true);
      expect(row.metaIsFirst).toBe(true);
      expect(row.actionsAreLast).toBe(true);
      expect(row.display).toBe('flex');
      expect(row.justify).toBe('space-between');
      expect(row.buttons).toHaveLength(3);
      expect(Math.max(...row.buttons.map((b) => b.top))).toBeLessThanOrEqual(
        Math.min(...row.buttons.map((b) => b.top)) + 1,
      );
      for (const button of row.buttons) expect(button.height).toBeGreaterThanOrEqual(24);
    }

    for (const row of rows) {
      expect(row.actionTop).toBeLessThan(row.metaBottom - 1);
      expect(row.height).toBeLessThan(90);
    }
    const metrics = await overflow(page);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(size.width + 1);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(size.height + 1);
  }

  // a long meta no longer fits beside the actions, so the whole block wraps as one unit
  await page.setViewportSize({ width: 375, height: 667 });
  await page
    .locator('.lib-row')
    .first()
    .locator('.lib-row-meta')
    .evaluate((node) => {
      node.textContent = '123:45:67 · 1234.5 MB · added 99 hours ago';
    });
  await settle(page);
  const wrapped = await page
    .locator('.lib-row')
    .first()
    .evaluate((row) => {
      const line = row.querySelector<HTMLElement>('.lib-meta-line');
      const meta = row.querySelector<HTMLElement>('.lib-row-meta');
      const actions = row.querySelector<HTMLElement>('.lib-actions');
      if (!line || !meta || !actions) throw new Error('missing row parts');
      const lineBox = line.getBoundingClientRect();
      const metaBox = meta.getBoundingClientRect();
      const actionBox = actions.getBoundingClientRect();
      return {
        height: row.getBoundingClientRect().height,
        metaBottom: metaBox.bottom,
        actionTop: actionBox.top,
        actionRight: actionBox.right,
        lineRight: lineBox.right,
        tops: [...actions.querySelectorAll('button')].map(
          (button) => button.getBoundingClientRect().top,
        ),
      };
    });
  expect(wrapped.actionTop).toBeGreaterThanOrEqual(wrapped.metaBottom - 1);
  expect(wrapped.actionRight).toBeLessThanOrEqual(wrapped.lineRight + 1);
  expect(wrapped.actionRight).toBeGreaterThanOrEqual(wrapped.lineRight - 2);
  expect(wrapped.height).toBeGreaterThan(80);
  expect(new Set(wrapped.tops).size).toBe(1);
  const wrappedMetrics = await overflow(page);
  expect(wrappedMetrics.scrollWidth).toBeLessThanOrEqual(375 + 1);
  expect(wrappedMetrics.scrollHeight).toBeLessThanOrEqual(667 + 1);

  expect(booted.errors).toEqual([]);
});

test('only the title and meta text load the row', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, [TONE, SECOND]);
  await expect(page.locator('.lib-row')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.__zth?.trackId() ?? null)).not.toBeNull();
  const before = await page.evaluate(() => window.__zth?.trackId() ?? null);
  const row = page.locator('.lib-row').nth(1);
  const id = await row.getAttribute('data-id');
  expect(before).not.toBeNull();
  expect(id).not.toBeNull();

  const targets = await row.evaluate((node) => {
    const line = node.querySelector<HTMLElement>('.lib-title-line');
    const load = node.querySelector<HTMLElement>('.lib-load');
    const metaLine = node.querySelector<HTMLElement>('.lib-meta-line');
    const meta = node.querySelector<HTMLElement>('.lib-row-meta');
    const actions = node.querySelector<HTMLElement>('.lib-actions');
    if (!line || !load || !metaLine || !meta || !actions) throw new Error('missing row parts');
    const lineBox = line.getBoundingClientRect();
    const loadBox = load.getBoundingClientRect();
    const metaBox = meta.getBoundingClientRect();
    const actionsBox = actions.getBoundingClientRect();
    return {
      loadWidth: loadBox.width,
      lineWidth: lineBox.width,
      blankX: (loadBox.right + lineBox.right) / 2,
      lineY: lineBox.top + lineBox.height / 2,
      gapX: (metaBox.right + actionsBox.left) / 2,
      metaY: metaBox.top + metaBox.height / 2,
      gapWidth: actionsBox.left - metaBox.right,
    };
  });

  // the title button hugs the text; the rest of the title line is inert
  expect(targets.loadWidth).toBeLessThan(targets.lineWidth - 20);
  expect(targets.gapWidth).toBeGreaterThan(20);
  await page.mouse.click(targets.blankX, targets.lineY);
  await expect.poll(() => page.evaluate(() => window.__zth?.trackId() ?? null)).toBe(before);
  await expect(page.locator('.library')).toBeVisible();

  // the gap between the meta and the actions is inert too
  await page.mouse.click(targets.gapX, targets.metaY);
  await expect.poll(() => page.evaluate(() => window.__zth?.trackId() ?? null)).toBe(before);
  await expect(page.locator('.library')).toBeVisible();

  // the meta text is a load target in its own right
  await row.locator('.lib-row-meta').click();
  await expect.poll(() => page.evaluate(() => window.__zth?.trackId() ?? null)).toBe(id);
  await expect(page.locator('.library')).toBeHidden();
  expect(booted.errors).toEqual([]);
});

test('rename keeps the row height, the meta and the action positions', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, [TONE, SECOND]);
  await expect(page.locator('.lib-row')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(0);

  for (const size of [
    { width: 844, height: 390 },
    { width: 375, height: 667 },
  ]) {
    await page.setViewportSize(size);
    await settle(page);
    const row = page.locator('.lib-row').first();
    const rename = row.locator('.lib-rename');
    const meta = row.locator('.lib-row-meta');
    const metaBefore = await meta.innerText();
    const before = await row.evaluate((node) => {
      const rowBox = node.getBoundingClientRect();
      return {
        height: rowBox.height,
        actions: [...node.querySelectorAll('.lib-actions button')].map((button) => {
          const box = button.getBoundingClientRect();
          return { top: box.top, left: box.left };
        }),
      };
    });

    await rename.click();
    await expect(row.locator('.lib-rename-input')).toBeVisible();
    const inputMetrics = await row.evaluate((node) => {
      const input = node.querySelector<HTMLInputElement>('.lib-rename-input');
      const titleLine = node.querySelector<HTMLElement>('.lib-title-line');
      const list = document.querySelector<HTMLElement>('.lib-list');
      if (!input || !titleLine || !list) throw new Error('missing rename parts');
      const inputBox = input.getBoundingClientRect();
      const lineBox = titleLine.getBoundingClientRect();
      const listBox = list.getBoundingClientRect();
      const style = getComputedStyle(input);
      return {
        marginLeft: style.marginLeft,
        marginRight: style.marginRight,
        paddingLeft: parseFloat(style.paddingLeft),
        letterSpacing: style.letterSpacing,
        lineLetterSpacing: getComputedStyle(titleLine).letterSpacing,
        textLeft: inputBox.left + parseFloat(style.paddingLeft),
        lineLeft: lineBox.left,
        inputLeft: inputBox.left,
        inputRight: inputBox.right,
        listLeft: listBox.left,
        listRight: listBox.right,
        lineOverflow: getComputedStyle(titleLine).overflow,
      };
    });
    expect(inputMetrics.marginLeft).toBe('-4px');
    expect(inputMetrics.marginRight).toBe('-4px');
    expect(inputMetrics.paddingLeft).toBe(4);
    expect(inputMetrics.letterSpacing).toBe(inputMetrics.lineLetterSpacing);
    expect(Math.abs(inputMetrics.textLeft - inputMetrics.lineLeft)).toBeLessThanOrEqual(1);
    // the negative inline margin may extend to the row edge, but never past the scrolling list,
    // which would clip the rounded inset shadow
    expect(inputMetrics.inputLeft).toBeGreaterThanOrEqual(inputMetrics.listLeft - 0.5);
    expect(inputMetrics.inputRight).toBeLessThanOrEqual(inputMetrics.listRight + 0.5);
    expect(inputMetrics.lineOverflow).toBe('visible');
    // the row keeps the page's left edge even though the list bleeds for the input
    const alignment = await page.evaluate(() => {
      const line = document.querySelector<HTMLElement>('.lib-row .lib-title-line');
      const heading = document.querySelector<HTMLElement>('.lib-title');
      if (!line || !heading) throw new Error('missing alignment targets');
      return {
        line: line.getBoundingClientRect().left,
        heading: heading.getBoundingClientRect().left,
      };
    });
    expect(Math.abs(alignment.line - alignment.heading)).toBeLessThanOrEqual(1);
    await expect(meta).toBeVisible();
    await expect(meta).toHaveText(metaBefore);
    const after = await row.evaluate((node) => {
      const rowBox = node.getBoundingClientRect();
      return {
        height: rowBox.height,
        actions: [...node.querySelectorAll('.lib-actions button')].map((button) => {
          const box = button.getBoundingClientRect();
          return { top: box.top, left: box.left };
        }),
      };
    });
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(2);
    expect(after.actions).toHaveLength(3);
    for (let i = 0; i < after.actions.length; i++) {
      expect(Math.abs(after.actions[i]!.top - before.actions[i]!.top)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.actions[i]!.left - before.actions[i]!.left)).toBeLessThanOrEqual(2);
    }
    await page.keyboard.press('Escape');
    await expect(row.locator('.lib-rename-input')).toBeHidden();
  }

  expect(booted.errors).toEqual([]);
});

test('naming and rename inputs share the inset grey style', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, TONE);
  const inspect = (selector: string) =>
    page.locator(selector).evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        focused: document.activeElement === node,
        border: style.borderTopWidth,
        borderBottom: style.borderBottomWidth,
        outline: style.outlineStyle,
        padding: style.padding,
        radius: style.borderTopLeftRadius,
        shadow: style.boxShadow,
        minHeight: style.minHeight,
      };
    });

  const naming = await inspect('.lib-name-input');
  console.log(`[input] naming ${JSON.stringify(naming)}`);
  expect(naming.focused).toBe(true);
  expect(naming.border).toBe('0px');
  expect(naming.borderBottom).toBe('0px');
  expect(naming.outline).toBe('none');
  expect(naming.padding).toBe('4px');
  expect(naming.radius).toBe('5px');
  expect(naming.shadow).toContain('inset');
  expect(naming.shadow).toContain('3px');
  expect(naming.shadow).toMatch(/128,\s*128,\s*128/);
  expect(naming.minHeight).toBe('auto');

  await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await page.locator('.lib-rename').click();
  const rename = await inspect('.lib-rename-input');
  console.log(`[input] rename ${JSON.stringify(rename)}`);
  expect(rename.focused).toBe(true);
  expect(rename.border).toBe('0px');
  expect(rename.borderBottom).toBe('0px');
  expect(rename.outline).toBe('none');
  expect(rename.padding).toBe('4px');
  expect(rename.radius).toBe('5px');
  expect(rename.shadow).toContain('inset');
  expect(rename.shadow).toContain('3px');
  expect(rename.shadow).toMatch(/128,\s*128,\s*128/);
  expect(rename.minHeight).toBe('auto');

  expect(booted.errors).toEqual([]);
});

test('the pieces count shares the library heading line', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await pick(page, [TONE, SECOND, THIRD]);
  await expect(page.locator('.lib-row')).toHaveCount(3);
  await expect(page.locator('.lib-sub')).toHaveText('3 pieces');

  for (const size of [
    { width: 375, height: 667 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await settle(page);
    const headingBoxes = await page.evaluate(() => {
      const title = document.querySelector<HTMLElement>('.lib-title');
      const sub = document.querySelector<HTMLElement>('.lib-sub');
      if (!title || !sub) throw new Error('missing library heading');
      const t = title.getBoundingClientRect();
      const s = sub.getBoundingClientRect();
      return {
        title: { top: t.top, bottom: t.bottom, right: t.right },
        sub: { top: s.top, bottom: s.bottom, left: s.left },
      };
    });
    expect(headingBoxes.sub.left).toBeGreaterThan(headingBoxes.title.right);
    expect(headingBoxes.sub.top).toBeLessThan(headingBoxes.title.bottom);
    expect(headingBoxes.sub.bottom).toBeGreaterThan(headingBoxes.title.top);
  }

  expect(booted.errors).toEqual([]);
});
