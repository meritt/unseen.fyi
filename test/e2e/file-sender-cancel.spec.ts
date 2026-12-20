import { expect, test } from '@playwright/test';

import { closeAll, openActiveRoom } from './fixtures/file-helpers.ts';

test('attached file chip appears after pick and disappears on remove', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.locator('[data-testid="file-input"]').setInputFiles({
      name: 'hello.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello world'),
    });

    await expect(alice.getByTestId('attached-chip')).toBeVisible();
    await expect(alice.getByTestId('attached-name')).toHaveText('hello.txt');

    await alice.getByTestId('attached-remove').click();
    await expect(alice.getByTestId('attached-chip')).toHaveCount(0);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('clearing transferActive returns the attach button to enabled', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.evaluate(() => {
      const hook = (
        globalThis as unknown as {
          __unseenTest?: {
            fileState?: { transferActive?: { value: unknown } };
          };
        }
      ).__unseenTest;
      const signal = hook?.fileState?.transferActive;
      if (signal === undefined) {
        throw new Error('transferActive signal missing');
      }
      signal.value = {
        tid: 'feedfacefeedface',
        phase: 'offered',
        name: 'busy.bin',
        size: 2048,
        file: new File([new Uint8Array(2048)], 'busy.bin'),
        abort: new AbortController().signal,
      };
    });
    await expect(alice.getByTestId('composer-attach')).toBeDisabled();

    await alice.evaluate(() => {
      const hook = (
        globalThis as unknown as {
          __unseenTest?: {
            fileState?: { transferActive?: { value: unknown } };
          };
        }
      ).__unseenTest;
      const signal = hook?.fileState?.transferActive;
      if (signal === undefined) {
        throw new Error('transferActive signal missing');
      }
      signal.value = null;
    });

    await expect(alice.getByTestId('composer-attach')).toBeEnabled();
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
