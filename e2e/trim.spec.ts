import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const VIDEO = 'e2e/fixtures/screen-recording.mov';
const TONE = 'e2e/.tmp/tone-12s.wav';
const SOURCE_BYTES = 281_550;

interface Boot {
  errors: string[];
  failed: string[];
}

interface StoredRow {
  title: string;
  fileName: string;
  mime: string;
  bytes: number;
  durationSec: number;
  blobSize: number;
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

async function openLibrary(page: Page): Promise<void> {
  if (!(await page.locator('.library').isVisible())) await page.locator('.lib-open').click();
  await expect(page.locator('.library')).toBeVisible();
}

async function pickRecording(page: Page, title?: string): Promise<void> {
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(VIDEO);
  await expect(page.locator('.lib-name')).toBeVisible();
  if (title) await page.locator('.lib-name-input').fill(title);
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.trim-sheet')).toBeVisible();
  await expect(page.locator('.trim-sheet')).toHaveAttribute('data-phase', 'waveform', {
    timeout: 30_000,
  });
}

async function dragHandle(page: Page, which: 'start' | 'end', seconds: number): Promise<void> {
  const box = await page.locator('.trim-wave').boundingBox();
  if (!box) throw new Error('missing trim waveform');
  const y = box.y + box.height / 2;
  const from = which === 'start' ? box.x + 1 : box.x + box.width - 1;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + (seconds / 12) * box.width, y, { steps: 12 });
  await page.mouse.up();
}

function secondsOf(text: string | null): number {
  const match = /^(\d+):(\d{2})\.(\d{2})$/.exec(text?.trim() ?? '');
  if (!match) throw new Error(`bad time: ${text}`);
  return Number(match[1]) * 60 + Number(match[2]) + Number(match[3]) / 100;
}

async function storedRows(page: Page): Promise<StoredRow[]> {
  return page.evaluate(
    () =>
      new Promise<StoredRow[]>((resolve, reject) => {
        const request = indexedDB.open('zero-to-hearo');
        request.onerror = () => reject(request.error ?? new Error('indexeddb open failed'));
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['tracks', 'audio'], 'readonly');
          const audio = tx.objectStore('audio');
          const rowsReq = tx.objectStore('tracks').getAll();
          rowsReq.onerror = () => reject(rowsReq.error ?? new Error('indexeddb read failed'));
          rowsReq.onsuccess = () => {
            const rows = rowsReq.result as (StoredRow & { id: string })[];
            const out: StoredRow[] = [];
            let pending = rows.length;
            if (pending === 0) {
              resolve(out);
              return;
            }
            rows.forEach((row, index) => {
              const bytes = audio.get(row.id);
              bytes.onerror = () => reject(bytes.error ?? new Error('indexeddb read failed'));
              bytes.onsuccess = () => {
                out[index] = {
                  title: row.title,
                  fileName: row.fileName,
                  mime: row.mime,
                  bytes: row.bytes,
                  durationSec: row.durationSec,
                  blobSize: bytes.result instanceof ArrayBuffer ? bytes.result.byteLength : 0,
                };
                pending -= 1;
                if (pending === 0) resolve(out);
              };
            });
          };
        };
      }),
  );
}

test('a screen recording becomes a trimmed m4a that plays and survives a reload', async ({
  page,
}) => {
  const booted = await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles(VIDEO);
  await expect(page.locator('.lib-name')).toBeVisible();
  await expect(page.locator('.lib-name-input')).toHaveValue('screen-recording');
  await page.locator('.lib-name-input').fill('lecture capture');
  await page.locator('.lib-name-add').click();

  const sheet = page.locator('.trim-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('data-phase', 'waveform', { timeout: 30_000 });
  await expect(page.locator('.trim-wave')).toBeVisible();
  await expect(page.locator('.trim-sub')).toHaveText('source 0:12');
  await expect(page.locator('.trim-start')).toHaveText('0:00.00');
  await expect(page.locator('.trim-end')).toHaveText('0:12.00');

  await dragHandle(page, 'end', 8);
  const end = secondsOf(await page.locator('.trim-end').textContent());
  expect(end).toBeGreaterThan(7.7);
  expect(end).toBeLessThan(8.3);

  await page.locator('.trim-use').click();
  await expect(sheet).toHaveAttribute('data-phase', 'preparing');
  await expect(page.locator('.trim-status')).toHaveText('preparing…');
  await expect(page.locator('.trim-use')).toBeDisabled();
  await expect(page.locator('.trim-whole')).toBeDisabled();
  await expect(sheet).toBeHidden({ timeout: 30_000 });

  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.lib-row-title')).toHaveText('lecture capture');
  await expect(page.locator('.lib-row-meta')).toHaveText(/^\d+:\d{2} · [\d.]+ (KB|MB|GB)$/);
  await expect(page.locator('.lib-row-meta')).not.toContainText('m4a');
  await expect(page.locator('.library')).toBeVisible();
  await expect(page.locator('.lib-sub')).toHaveText('1 piece');
  await expect(page.locator('.title')).toHaveText('lecture capture');
  await expect
    .poll(() => page.evaluate(() => window.__zth?.duration() ?? 0))
    .toBeGreaterThan(end - 0.15);

  const rows = await storedRows(page);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.mime).toBe('audio/mp4');
  expect(rows[0]!.fileName).toBe('screen-recording.m4a');
  expect(rows[0]!.bytes).toBeLessThan(SOURCE_BYTES);
  expect(rows[0]!.blobSize).toBe(rows[0]!.bytes);
  expect(Math.abs(rows[0]!.durationSec - end)).toBeLessThan(0.15);

  await page.locator('.lib-close').click();
  await page.locator('.play').click();
  await expect.poll(() => page.evaluate(() => window.__zth?.playing() ?? false)).toBe(true);
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 5_000,
  });

  await page.reload();
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 7.5, undefined, {
    timeout: 30_000,
  });
  await expect(page.locator('.title')).toHaveText('lecture capture');
  await openLibrary(page);
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.lib-row-title')).toHaveText('lecture capture');
  await expect(page.locator('.lib-row-meta')).toHaveText(/^\d+:\d{2} · [\d.]+ (KB|MB|GB)$/);
  await expect(page.locator('.lib-row-meta')).not.toContainText('m4a');

  expect(booted.errors).toEqual([]);
  expect(booted.failed).toEqual([]);
});

test.describe('portrait', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('cancel adds nothing and returns to the library', async ({ page }) => {
    const booted = await boot(page);
    await pickRecording(page, 'discard me');
    await page.locator('.trim-cancel').click();

    await expect(page.locator('.trim-sheet')).toBeHidden();
    await expect(page.locator('.library')).toBeVisible();
    await expect(page.locator('.lib-row')).toHaveCount(0);
    await expect(page.locator('.lib-sub')).toHaveText('0 pieces');
    await expect(page.locator('.title')).toHaveText('nothing loaded');
    await expect(page.locator('.lib-add')).toBeEnabled();

    await page.waitForTimeout(500);
    await expect(page.locator('.lib-row')).toHaveCount(0);
    expect(await storedRows(page)).toHaveLength(0);

    await pickRecording(page, 'escape me');
    await page.keyboard.press('Escape');
    await expect(page.locator('.trim-sheet')).toBeHidden();
    await expect(page.locator('.lib-row')).toHaveCount(0);
    expect(await storedRows(page)).toHaveLength(0);

    expect(booted.errors).toEqual([]);
    expect(booted.failed).toEqual([]);
  });
});

test('a mixed batch imports the audio and reports the video once', async ({ page }) => {
  const booted = await boot(page);
  await openLibrary(page);
  await page.locator('.library input[type="file"]').setInputFiles([VIDEO, TONE]);

  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.lib-row-title')).toHaveText('tone-12s');
  await expect(page.locator('.lib-error')).toHaveText('add screen recordings one at a time');
  await expect(page.locator('.trim-sheet')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__zth?.duration() ?? 0)).toBeGreaterThan(11.9);

  const rows = await storedRows(page);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.fileName).toBe('tone-12s.wav');

  expect(booted.errors).toEqual([]);
  expect(booted.failed).toEqual([]);
});
