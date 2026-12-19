import { expect, test } from '@playwright/test';

import { closeAll, openActiveRoom } from './fixtures/file-helpers.ts';

test('sender UI rebinds after a transfer ends via decline', async ({ browser }) => {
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
        tid: 'cafef00dcafef00d',
        phase: 'offered',
        name: 'declined.bin',
        size: 1024,
        file: new File([new Uint8Array(1024)], 'declined.bin'),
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
