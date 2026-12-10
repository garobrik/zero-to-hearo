import { expect, test } from '@playwright/test';

const NOTICES = [
  '/LICENSE.txt',
  '/LICENSE',
  '/THIRD_PARTY.md',
  '/LICENSE-fonts.txt',
  '/LICENSE-signalsmith.txt',
  '/LICENSE-mediabunny.txt',
];

test('the built site ships the licence notices', async ({ request }) => {
  for (const path of NOTICES) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const body = await response.text();
    expect(body.length, path).toBeGreaterThan(50);
  }
});
