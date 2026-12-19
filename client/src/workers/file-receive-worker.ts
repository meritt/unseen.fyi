import { createSha256Stream } from '@unseen/shared/crypto/file-sha256.ts';
import { CHUNK_DATA_MAX_BYTES } from '@unseen/shared/limits.ts';

type InitMessage = {
  readonly kind: 'init';
  readonly tidHex: string;
  readonly opaqueDir: string;
  readonly lockName: string;
};
type ChunkMessage = {
  readonly kind: 'chunk';
  readonly seq: number;
  readonly data: ArrayBuffer;
};
export type WorkerIn =
  InitMessage | ChunkMessage | { readonly kind: 'finalize' } | { readonly kind: 'abort' };

export type WorkerOut =
  | { readonly kind: 'ready' }
  | { readonly kind: 'written'; readonly bytes: number }
  | {
      readonly kind: 'done';
      readonly sha256_hex: string;
      readonly bytes_written: number;
      readonly fileSize: number;
      readonly handle: FileSystemFileHandle;
    }
  | { readonly kind: 'fatal' };

const post = (msg: WorkerOut): void => {
  self.postMessage(msg);
};

const started = Promise.withResolvers<InitMessage>();
const finished = Promise.withResolvers<undefined>();
const finish = finished.resolve.bind(null, undefined);

const fail = (): void => {
  post({ kind: 'fatal' });
  finish();
};

type OpenFile = {
  readonly handle: FileSystemFileHandle;
  readonly access: FileSystemSyncAccessHandle;
  readonly hasher: ReturnType<typeof createSha256Stream>;
};

let file: OpenFile | undefined;
let bytesWritten = 0;

const writeChunk = ({ access, hasher }: OpenFile, { seq, data }: ChunkMessage): void => {
  const bytes = new Uint8Array(data);
  if (access.write(bytes, { at: seq * CHUNK_DATA_MAX_BYTES }) !== bytes.byteLength) {
    throw new Error('short write');
  }
  hasher.update(bytes);
  bytesWritten += bytes.byteLength;
  post({ kind: 'written', bytes: bytes.byteLength });
};

const reportDone = ({ handle, access, hasher }: OpenFile): void => {
  post({
    kind: 'done',
    sha256_hex: hasher.digest(),
    bytes_written: bytesWritten,
    fileSize: access.getSize(),
    handle,
  });
};

const receiveFile = async ({ opaqueDir, tidHex }: InitMessage): Promise<void> => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(opaqueDir, { create: true });
  const handle = await dir.getFileHandle(`${tidHex}.bin`, { create: true });
  using cleanup = new DisposableStack();
  const access = cleanup.adopt(await handle.createSyncAccessHandle(), (open) => {
    file = undefined;
    open.close();
  });
  access.truncate(0);
  file = { handle, access, hasher: createSha256Stream() };
  post({ kind: 'ready' });
  await finished.promise;
};

self.addEventListener('message', ({ data: msg }: MessageEvent<WorkerIn>) => {
  if (msg.kind === 'init') {
    started.resolve(msg);
    return;
  }
  try {
    if (msg.kind === 'chunk') {
      if (file !== undefined) {
        writeChunk(file, msg);
      }
      return;
    }
    if (msg.kind === 'finalize' && file !== undefined) {
      reportDone(file);
    }
    finish();
  } catch {
    fail();
  }
});
self.addEventListener('error', fail);
self.addEventListener('unhandledrejection', fail);

const init = await started.promise;
try {
  await navigator.locks.request(init.lockName, { mode: 'exclusive' }, async () => {
    await receiveFile(init);
  });
} catch {
  fail();
}
globalThis.close();
