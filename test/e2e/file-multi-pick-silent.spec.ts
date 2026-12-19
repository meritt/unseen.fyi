import { expect, test } from '@playwright/test';

import { closeAll, openActiveRoom } from './fixtures/file-helpers.ts';

test('file-input has multiple=false so the browser-level UI enforces single-pick', async ({
  browser,
}) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    const input = alice.locator('[data-testid="file-input"]');
    await expect(input).not.toHaveAttribute('multiple', /.*/u);
    let threw = false;
    try {
      await input.setInputFiles([
        { name: 'first.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('AAAA') },
        { name: 'second.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('BBBB') },
      ]);
    } catch (cause) {
      threw = cause instanceof Error && /multiple/iu.test(cause.message);
    }
    expect(threw).toBe(true);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('zero-byte file pick fires file_transfer_failed system-event and skips chip', async ({
  browser,
}) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.locator('[data-testid="file-input"]').setInputFiles({
      name: 'empty.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(0),
    });

    await expect(alice.getByTestId('attached-chip')).toHaveCount(0);
    await expect(alice.getByTestId('system-file_transfer_failed')).toBeVisible();
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
