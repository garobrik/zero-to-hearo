import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

interface Probe {
  position: number;
  duration: number;
  playing: boolean;
  rate: number;
  trackId: string | null;
  kind: string;
  peak: number;
}

interface Boot {
  errors: string[];
  failed: string[];
}

async function read(page: Page): Promise<Probe> {
  return page.evaluate(() => ({
    position: window.__zth?.position() ?? -1,
    duration: window.__zth?.duration() ?? -1,
    playing: window.__zth?.playing() ?? false,
    rate: window.__zth?.rate() ?? 0,
    trackId: window.__zth?.trackId() ?? null,
    kind: window.__zth?.engineKind() ?? 'none',
    peak: window.__zth?.peak() ?? 0,
  }));
}

async function boot(page: Page, url = '/?fixture=1'): Promise<Boot> {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(url);
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 0, undefined, {
    timeout: 30_000,
  });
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

async function expectClean(booted: Boot): Promise<void> {
  expect(booted.errors).toEqual([]);
  expect(booted.failed).toEqual([]);
}

test('play advances the clock, pause freezes it and the icon follows', async ({ page }) => {
  const booted = await boot(page);
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
  await expect(page.locator('.play')).toHaveAttribute('aria-pressed', 'false');

  const start = (await read(page)).position;
  await page.locator('.play').click();
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'pause');
  await expect(page.locator('.play')).toHaveAttribute('aria-pressed', 'true');

  await page.waitForTimeout(600);
  const running = await read(page);
  expect(running.playing).toBe(true);
  expect(running.position - start).toBeGreaterThan(0.2);
  // the fixture is a sparse melody, so sample per animation frame rather than point-polling
  await page.waitForFunction(() => (window.__zth?.peak() ?? 0) > 0.02, undefined, {
    timeout: 4_000,
  });

  await page.locator('.play').click();
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
  const frozen = (await read(page)).position;
  await page.waitForTimeout(300);
  expect(Math.abs((await read(page)).position - frozen)).toBeLessThanOrEqual(0.02);

  await expectClean(booted);
});

test('−5s and +5s step the position and update the timecode', async ({ page }) => {
  const booted = await boot(page);

  await page.evaluate(() => window.__zthEngine?.seek(6));
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(5.9);

  await page.locator('.skip').first().click();
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(1.3);
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(0.7);
  await expect(page.locator('.time.elapsed')).toHaveText('0:01');

  await page.evaluate(() => window.__zthEngine?.seek(6));
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(5.9);
  await page.locator('.skip').last().click();
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(10.7);
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(11.3);
  await expect(page.locator('.time.elapsed')).toHaveText('0:11');

  await expectClean(booted);
});

test('a single tap is one 5 s step and a hold repeats', async ({ page }) => {
  const booted = await boot(page);
  const button = page.locator('.skip').last();
  const box = await button.boundingBox();
  if (!box) throw new Error('missing +5s button');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(4.7);
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(5.3);

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(950);
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(9.5);

  await page.waitForTimeout(400);
  const after = (await read(page)).position;
  await page.waitForTimeout(300);
  expect(Math.abs((await read(page)).position - after)).toBeLessThanOrEqual(0.02);

  await expectClean(booted);
});

test('speed radio sets the rate and keeps the position', async ({ page }) => {
  const booted = await boot(page);
  const speed = page.locator('.speed');
  await expect(speed).toHaveCount(6);

  await page.evaluate(() => window.__zthEngine?.seek(3));
  await speed.first().click();
  await expect(speed.first()).toHaveAttribute('aria-checked', 'true');
  await expect(speed.last()).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await read(page)).rate).toBe(0.33);
  expect(Math.abs((await read(page)).position - 3)).toBeLessThanOrEqual(0.05);

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.locator('.play').click();
  const slowStart = (await read(page)).position;
  await page.waitForTimeout(600);
  const slow = (await read(page)).position - slowStart;
  await page.locator('.play').click();
  expect(Math.abs(slow - 0.198)).toBeLessThanOrEqual(0.08);

  await speed.last().click();
  await expect(speed.last()).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await read(page)).rate).toBe(1);

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.locator('.play').click();
  const fullStart = (await read(page)).position;
  await page.waitForTimeout(600);
  const full = (await read(page)).position - fullStart;
  await page.locator('.play').click();
  expect(Math.abs(full - 0.6)).toBeLessThanOrEqual(0.08);

  await expectClean(booted);
});

test('arrow keys move between speed options', async ({ page }) => {
  const booted = await boot(page);
  const speed = page.locator('.speed');
  await speed.last().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(speed.nth(4)).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await read(page)).rate).toBe(0.9);
  await page.keyboard.press('End');
  await expect(speed.last()).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Home');
  await expect(speed.first()).toHaveAttribute('aria-checked', 'true');
  await expectClean(booted);
});

test('Space toggles playback and ArrowRight seeks five seconds', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(() => window.__zthEngine?.seek(0));

  await page.keyboard.press('Space');
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await page.keyboard.press('Space');
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused');

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(4.7);
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(5.3);
  await settle(page);
  await expect(page.locator('.time.elapsed')).toHaveText('0:05');

  await expectClean(booted);
});

test('the fixture boots with the stretch engine and a twelve second track', async ({ page }) => {
  const booted = await boot(page);
  const probe = await read(page);
  expect(Math.abs(probe.duration - 12)).toBeLessThanOrEqual(0.05);
  expect(probe.trackId).toBe('fixture');
  expect(probe.kind).toBe('stretch');
  await expect(page.locator('.title')).toHaveText('fixture · 12 s tones');
  await expect(page.locator('.time.total')).toHaveText('0:12');
  await expectClean(booted);
});

async function canvasBox(
  page: Page,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator('canvas.wave').boundingBox();
  if (!box) throw new Error('missing waveform canvas');
  return box;
}

async function drag(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
): Promise<void> {
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 240, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
}

test('coarse scrub is 1:1: 200 px of finger is 200 px of playhead', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(0));
  const box = await canvasBox(page);
  const before = (await read(page)).position;
  const duration = (await read(page)).duration;

  await drag(page, box);
  const after = (await read(page)).position;
  const fingerPx = 200;
  const playheadPx = ((after - before) / duration) * box.width;
  console.log(`[scrub] finger=${fingerPx}px playhead=${playheadPx.toFixed(1)}px`);
  expect(Math.abs(playheadPx - fingerPx)).toBeLessThanOrEqual(2);

  await expectClean(booted);
});

test('fine scrub: the same drag raised 200 px is at least five times finer', async ({ page }) => {
  const booted = await boot(page);
  const box = await canvasBox(page);
  const y = box.y + box.height / 2;

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await drag(page, box);
  const coarse = (await read(page)).position;

  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.mouse.move(box.x + 40, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, y - 200, { steps: 12 });
  await page.mouse.move(box.x + 240, y - 200, { steps: 12 });
  await page.mouse.up();
  const fine = (await read(page)).position;
  const ratio = coarse / fine;
  console.log(
    `[scrub] coarse=${coarse.toFixed(3)}s fine=${fine.toFixed(3)}s ratio=${ratio.toFixed(2)}`,
  );
  expect(fine).toBeLessThanOrEqual(coarse / 5);
  expect(fine).toBeGreaterThan(0);

  await expectClean(booted);
});

test('a vertical-only drag does not move the playhead', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(3));
  const box = await canvasBox(page);
  const y = box.y + box.height / 2;
  const before = (await read(page)).position;

  await page.mouse.move(box.x + 120, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, y - 200, { steps: 12 });
  await page.mouse.move(box.x + 120, y, { steps: 12 });
  await page.mouse.up();
  const after = (await read(page)).position;
  expect(Math.abs(after - before)).toBeLessThanOrEqual(0.05);
  await expect(page.locator('.time.elapsed')).toHaveText('0:03');

  await expectClean(booted);
});

test('a tap jumps to that fraction of the track', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(0));
  const box = await canvasBox(page);
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  const position = (await read(page)).position;
  expect(Math.abs(position - 9)).toBeLessThanOrEqual(1);
  await expect(page.locator('.time.elapsed')).toHaveText(/^0:0[89]$/);
  await expectClean(booted);
});

test('the total time and canvas box stay constant through a horizontal drag', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(0));
  const before = await canvasBox(page);
  const y = before.y + before.height / 2;
  await expect(page.locator('.time.total')).toHaveText('0:12');

  await page.mouse.move(before.x + 100, y);
  await page.mouse.down();
  await page.mouse.move(before.x + 40, y, { steps: 10 });
  await expect(page.locator('.scrub')).toHaveClass(/is-scrubbing/);
  await expect(page.locator('.time.total')).toHaveText('0:12');
  const duringStart = await canvasBox(page);
  await page.mouse.move(before.x + 220, y, { steps: 10 });
  await expect(page.locator('.time.total')).toHaveText('0:12');
  const duringEnd = await canvasBox(page);
  await page.mouse.up();
  await expect(page.locator('.scrub')).not.toHaveClass(/is-scrubbing/);
  await expect(page.locator('.time.total')).toHaveText('0:12');
  const after = await canvasBox(page);

  for (const box of [duringStart, duringEnd, after]) {
    expect(Math.abs(box.x - before.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(box.width - before.width)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(box.height - before.height)).toBeLessThanOrEqual(0.5);
  }
  await expect(page.locator('.time.elapsed')).toHaveText(/^\d+:\d\d$/);

  await expectClean(booted);
});

test('paused scrubbing only moves the visual playhead until release', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(2));
  const box = await canvasBox(page);
  const y = box.y + box.height / 2;

  await page.mouse.move(box.x + 60, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 160, y, { steps: 8 });
  const engineMid = (await read(page)).position;
  expect(Math.abs(engineMid - 2)).toBeLessThanOrEqual(0.05);
  await expect(page.locator('.time.elapsed')).not.toHaveText('0:02');
  await page.mouse.up();
  const duration = (await read(page)).duration;
  const movedPx = (((await read(page)).position - 2) / duration) * box.width;
  expect(Math.abs(movedPx - 100)).toBeLessThanOrEqual(2);
  await expectClean(booted);
});

test('scrubbing while playing seeks the audio live', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.locator('.play').click();
  await page.waitForTimeout(200);
  const box = await canvasBox(page);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 60, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(box.x + 60 + i * 20, y);
    await page.waitForTimeout(40);
  }
  const duration = (await read(page)).duration;
  const expected = (120 / box.width) * duration;
  const mid = (await read(page)).position;
  expect(mid).toBeGreaterThan(expected * 0.8);
  await page.mouse.up();
  const released = (await read(page)).position;
  expect(released).toBeGreaterThan(expected * 0.9);
  expect((await read(page)).playing).toBe(true);
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await expectClean(booted);
});

test('the slider keyboard moves one second, five with shift, and jumps home', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(0));
  await page.locator('canvas.wave').focus();

  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(0.95);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(5.95);
  await page.keyboard.press('Home');
  await expect.poll(async () => (await read(page)).position).toBeLessThanOrEqual(0.02);
  await page.keyboard.press('End');
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(11.9);

  await expectClean(booted);
});

test('the wheel moves as many pixels of audio as it scrolls', async ({ page }) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(0));
  const box = await canvasBox(page);
  await page.evaluate(() => {
    const probe = window as unknown as { wheelDeltaX: number };
    probe.wheelDeltaX = 0;
    document.querySelector<HTMLCanvasElement>('canvas.wave')?.addEventListener('wheel', (event) => {
      probe.wheelDeltaX = event.deltaX;
    });
  });

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(100, 0);
  const deltaX = await page.evaluate(
    () => (window as unknown as { wheelDeltaX: number }).wheelDeltaX,
  );
  const duration = (await read(page)).duration;
  const expected = (deltaX / box.width) * duration;
  console.log(`[wheel] deltaX=${deltaX}px expected=${expected.toFixed(3)}s`);
  expect(deltaX).toBeGreaterThan(0);
  expect(Math.abs((await read(page)).position - expected)).toBeLessThanOrEqual(0.05);
  await expectClean(booted);
});

async function bootApp(page: Page, url = '/'): Promise<Boot> {
  const errors: string[] = [];
  const failed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => failed.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  return { errors, failed };
}

async function importTone(page: Page): Promise<void> {
  await page.locator('.lib-open').click();
  await page.locator('.library input[type="file"]').setInputFiles('e2e/.tmp/tone-12s.wav');
  await expect(page.locator('.lib-name')).toBeVisible();
  await page.locator('.lib-name-add').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect.poll(async () => (await read(page)).duration).toBeGreaterThan(11.9);
}

test('importing a wav shows the title, adds a row and survives a reload', async ({ page }) => {
  const booted = await bootApp(page);
  await expect(page.locator('.title')).toHaveText('nothing loaded');

  await importTone(page);
  await expect(page.locator('.lib-row-title')).toHaveText('tone-12s');
  await expect(page.locator('.title')).toHaveText('tone-12s');
  await expect(page.locator('.time.total')).toHaveText('0:12');
  await expect(page.locator('.library')).toBeVisible();
  await expect(page.locator('.lib-row-meta')).toHaveText('0:12 · 2.0 MB');

  await page.locator('.lib-close').click();
  await expect(page.locator('.library')).toBeHidden();

  await page.reload();
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 11.9, undefined, {
    timeout: 30_000,
  });
  await expect(page.locator('.title')).toHaveText('tone-12s');
  await expect(page.locator('.time.total')).toHaveText('0:12');
  await page.locator('.lib-open').click();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect(page.locator('.lib-row-title')).toHaveText('tone-12s');

  await expectClean(booted);
});

test('delete opens a modal, cancel keeps the row and confirm deletes it for good', async ({
  page,
}) => {
  const booted = await bootApp(page);
  await importTone(page);
  await page.locator('.lib-close').click();

  await page.locator('.lib-open').click();
  const del = page.locator('.lib-del');
  await expect(del).toHaveText('delete');
  await del.click();
  const dialog = page.locator('.lib-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('role', 'dialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('.lib-modal-title')).toContainText('tone-12s');
  await expect(page.locator('.lib-modal-cancel')).toBeFocused();

  await page.locator('.lib-modal-cancel').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lib-row')).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
    .toContain('lib-del');

  await del.click();
  await page.locator('.lib-modal-delete').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.lib-row')).toHaveCount(0);
  await expect(page.locator('.title')).toHaveText('nothing loaded');
  await expect(page.locator('.time.total')).toHaveText('0:00');

  await page.reload();
  await page.waitForFunction(() => Boolean(window.__zth), undefined, { timeout: 30_000 });
  await expect(page.locator('.title')).toHaveText('nothing loaded');
  await page.locator('.lib-open').click();
  await expect(page.locator('.lib-row')).toHaveCount(0);
  await expect(page.locator('.lib-empty-title')).toHaveText('no audio yet');

  await expectClean(booted);
});

test('the library opens from the link, the title and the l key, and closes three ways', async ({
  page,
}) => {
  const booted = await bootApp(page);
  const library = page.locator('.library');

  await page.keyboard.press('l');
  await expect(library).toBeVisible();
  await expect(page.locator('.lib-open')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  await expect(page.locator('.lib-open')).toHaveAttribute('aria-expanded', 'false');

  await page.locator('.lib-open').click();
  await expect(library).toBeVisible();
  await page.locator('.lib-close').click();
  await expect(library).toBeHidden();

  await page.locator('.title').click();
  await expect(library).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library).toBeHidden();
  await expect(page.locator('.play')).toHaveClass(/is-empty/);
  await page.locator('.play').click({ force: true });
  await expect(library).toBeVisible();
  await expect(page.locator('.lib-empty-title')).toHaveText('no audio yet');
  await expect(page.locator('.lib-storage')).toContainText('cached');
  const storage = await page.locator('.lib-storage').innerText();
  if (!storage.includes('persistent storage granted')) {
    await expect(page.locator('.lib-persist')).toHaveText('grant persistent storage');
  }
  await expect(page.locator('.lib-add')).toHaveText('add audio files');
  await expectClean(booted);
});

test('loading a row closes the sheet and the play button starts that track', async ({ page }) => {
  const booted = await bootApp(page);
  await importTone(page);
  await page.locator('.lib-close').click();
  await page.reload();
  await page.waitForFunction(() => (window.__zth?.duration() ?? 0) > 11.9, undefined, {
    timeout: 30_000,
  });
  await page.locator('.lib-open').click();
  await expect(page.locator('.library')).toBeVisible();
  await page.locator('.lib-load').click();
  await expect(page.locator('.library')).toBeHidden();
  await expect(page.locator('.title')).toHaveText('tone-12s');
  await page.locator('.play').click();
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await page.waitForTimeout(300);
  expect((await read(page)).position).toBeGreaterThan(0.1);
  await page.locator('.play').click();
  await expectClean(booted);
});

test('the track ends by pausing, parking at the duration and swapping the icon', async ({
  page,
}) => {
  const booted = await boot(page);
  await page.evaluate(() => window.__zthEngine?.seek(11.4));
  await expect.poll(async () => (await read(page)).position).toBeGreaterThanOrEqual(11.3);
  await page.locator('.play').click();
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('.play')).toHaveAttribute('data-state', 'paused', { timeout: 5_000 });
  await expect(page.locator('.play')).toHaveAttribute('aria-label', 'play');
  const ended = await read(page);
  expect(ended.playing).toBe(false);
  expect(ended.position).toBeGreaterThanOrEqual(11.95);
  expect(ended.position).toBeLessThanOrEqual(12.05);
  await expect(page.locator('.time.elapsed')).toHaveText('0:12');
  await expectClean(booted);
});
