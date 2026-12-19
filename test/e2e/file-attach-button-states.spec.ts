import { expect, test } from '@playwright/test';

import {
  closeAll,
  forceFileTransferReady,
  newPeerContext,
  openActiveRoom,
  waitForActive,
  waitForFileTransferReady,
} from './fixtures/file-helpers.ts';

test('attach button hidden until session reaches ACTIVE', async ({ browser }) => {
  const aliceContext = await newPeerContext(browser);
  const alice = await aliceContext.newPage();
  try {
    await alice.goto('/');
    await alice.getByTestId('create-room').click();
    await alice.waitForURL(/\/r402#[\w-]{43}$/u);
    await expect(alice.locator('[data-testid="status"]')).toHaveAttribute(
      'data-state',
      'WAITING_FOR_PEER',
      { timeout: 5000 },
    );
    await forceFileTransferReady(alice);
    await expect(alice.getByTestId('composer-attach')).toHaveCount(0);
    const textarea = alice.getByTestId('composer');
    await expect(textarea).toBeVisible();
    await expect(textarea).toBeEnabled();
    const bobContext = await newPeerContext(browser);
    try {
      const bob = await bobContext.newPage();
      await bob.goto(alice.url());
      await waitForActive(alice);
      await waitForActive(bob);
      await waitForFileTransferReady(alice);
      await expect(alice.getByTestId('composer-attach')).toBeVisible();
    } finally {
      await bobContext.close();
    }
  } finally {
    await aliceContext.close();
  }
});

test('attach button is enabled when capability gates are satisfied', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await expect(alice.getByTestId('composer-attach')).toBeEnabled();
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('attach button disabled (busy) while a transfer is in flight', async ({ browser }) => {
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
        tid: '0123456789abcdef',
        phase: 'offered',
        name: 'busy.bin',
        size: 1024,
        file: new File([new Uint8Array(1024)], 'busy.bin'),
        abort: new AbortController().signal,
      };
    });
    const button = alice.getByTestId('composer-attach');
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute('data-tooltip', /transfer/iu);
    await expect(button).toHaveAttribute('aria-description', /transfer/iu);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('attach button hidden when OPFS is unsupported', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.waitForFunction(() => {
      const hook = (
        globalThis as unknown as {
          __unseenTest?: {
            fileState?: { fileTransferSupported?: { value: boolean } };
          };
        }
      ).__unseenTest;
      return hook?.fileState?.fileTransferSupported !== undefined;
    });
    await alice.evaluate(() => {
      const hook = (
        globalThis as unknown as {
          __unseenTest?: {
            fileState?: { fileTransferSupported?: { value: boolean } };
          };
        }
      ).__unseenTest;
      const signal = hook?.fileState?.fileTransferSupported;
      if (signal === undefined) {
        throw new Error('fileTransferSupported signal missing');
      }
      signal.value = false;
    });
    await expect(alice.getByTestId('composer-attach')).toHaveCount(0);
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('bidi filename is sanitized in composer chip preview', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    const attackName = 'inno‮exe.cnep';
    await alice.getByTestId('file-input').setInputFiles({
      name: attackName,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from([0x00]),
    });
    const chip = alice.getByTestId('attached-name');
    await expect(chip).toBeVisible();
    const text = (await chip.textContent()) ?? '';
    expect(text).not.toContain('‮');
    expect(text).toBe('innoexe.cnep');
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});

test('attach button shows initializing state when ready signal is false', async ({ browser }) => {
  const { aliceContext, bobContext, alice } = await openActiveRoom(browser);
  try {
    await alice.waitForFunction(() => {
      const hook = (
        globalThis as unknown as {
          __unseenTest?: {
            fileState?: {
              fileTransferSupported?: { value: boolean };
              fileTransferReady?: { value: boolean };
            };
          };
        }
      ).__unseenTest;
      return hook?.fileState?.fileTransferSupported !== undefined;
    });
    await alice.evaluate(() => {
      const hook = (
        globalThis as unknown as {
          __unseenTest?: {
            fileState?: {
              fileTransferSupported?: { value: boolean };
              fileTransferReady?: { value: boolean };
            };
          };
        }
      ).__unseenTest;
      const supported = hook?.fileState?.fileTransferSupported;
      const ready = hook?.fileState?.fileTransferReady;
      if (supported === undefined || ready === undefined) {
        throw new Error('hooks missing');
      }
      supported.value = true;
      ready.value = false;
    });
    const button = alice.getByTestId('composer-attach');
    await expect(button).toBeDisabled();
  } finally {
    await closeAll(aliceContext, bobContext);
  }
});
