import { retryStorage } from '../storage/retry.ts';

const PROBE_DIR = 'Pq3rT9vXm2K';
const PROBE_FILE = 'tZ8z';
const PROBE_LOCK = 'qH7c2-mZ4xK';
const PROBE_BYTES = new Uint8Array([1, 2, 3, 4]);

const probeSyncAccess = async (dir: FileSystemDirectoryHandle): Promise<void> => {
  const file = await dir.getFileHandle(PROBE_FILE, { create: true });
  using cleanup = new DisposableStack();
  const handle = cleanup.adopt(await file.createSyncAccessHandle(), (open) => {
    open.close();
  });
  if (handle.write(PROBE_BYTES, { at: 0 }) !== PROBE_BYTES.byteLength) {
    throw new Error('short write');
  }
  handle.truncate(0);
  if (handle.getSize() !== 0) {
    throw new Error('truncate ignored');
  }
};

const probeStream = async (): Promise<void> => {
  let received = 0;
  for await (const chunk of new Blob([PROBE_BYTES]).stream()) {
    received += chunk.byteLength;
  }
  if (received !== PROBE_BYTES.byteLength) {
    throw new Error('stream lost bytes');
  }
};

const probe = async (): Promise<void> => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(PROBE_DIR, { create: true });
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(async () => {
    await root.removeEntry(PROBE_DIR, { recursive: true }).catch(() => {});
  });
  await probeSyncAccess(dir);
  await dir.removeEntry(PROBE_FILE);
  await navigator.locks.request(PROBE_LOCK, { mode: 'exclusive' }, async () => {});
  await probeStream();
};

try {
  await retryStorage(probe);
  self.postMessage({ kind: 'ready' });
} catch {
  self.postMessage({ kind: 'fatal' });
}
