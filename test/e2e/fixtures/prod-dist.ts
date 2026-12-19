import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { test } from '@playwright/test';

const RELAY = path.resolve(import.meta.dirname, '../../../dist/unseen');
const READY_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 5000;
const POLL_MS = 50;
const PORT_ATTEMPTS = 3;

const childEnv = (overrides: Readonly<Record<string, string>>): Record<string, string> => {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined && !entry[0].startsWith('UNSEEN_'),
  );
  return { ...Object.fromEntries(inherited), ...overrides };
};

type ProdDist = {
  readonly baseUrl: string;
  readonly stop: () => Promise<void>;
};

const freePort = async (): Promise<number> => {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  if (address === null || typeof address === 'string') {
    throw new Error('unable to reserve a port');
  }
  return address.port;
};

const waitUntilServing = async (relay: ChildProcess, baseUrl: string): Promise<boolean> => {
  const deadline = AbortSignal.timeout(READY_TIMEOUT_MS);
  while (!deadline.aborted) {
    if (relay.exitCode !== null || relay.signalCode !== null) {
      return false;
    }
    try {
      const response = await fetch(baseUrl, { signal: deadline });
      if (response.ok) {
        return true;
      }
    } catch {
      /* relay not listening yet */
    }
    await sleep(POLL_MS);
  }
  throw new Error('relay did not serve the prod build in time');
};

const stopRelay = async (relay: ChildProcess): Promise<void> => {
  if (relay.exitCode !== null || relay.signalCode !== null) {
    return;
  }
  const exited = once(relay, 'exit');
  relay.kill('SIGTERM');
  const timer = setTimeout(() => relay.kill('SIGKILL'), STOP_TIMEOUT_MS);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
};

const startProdDist = async (): Promise<ProdDist> => {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
    const port = await freePort();
    const relay = spawn(RELAY, {
      env: childEnv({ UNSEEN_HOST: '127.0.0.1', UNSEEN_PORT: String(port) }),
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    await once(relay, 'spawn');
    // WebAuthn rejects an IP address as the relying party
    const baseUrl = `http://localhost:${String(port)}`;
    const stop = async (): Promise<void> => {
      await stopRelay(relay);
    };
    try {
      if (await waitUntilServing(relay, baseUrl)) {
        return { baseUrl, stop };
      }
    } catch (cause) {
      await stop();
      throw cause;
    }
  }
  throw new Error(`relay could not bind a free port in ${String(PORT_ATTEMPTS)} attempts`);
};

export const useProdDist = (): (() => ProdDist) => {
  let dist: ProdDist | undefined;
  test.beforeAll(async () => {
    dist = await startProdDist();
  });
  test.afterAll(async () => {
    await dist?.stop();
    dist = undefined;
  });
  return (): ProdDist => {
    if (dist === undefined) {
      throw new Error('prod dist not started');
    }
    return dist;
  };
};
