import { createSha256Stream } from '@unseen/shared/crypto/file-sha256.ts';
import { CHUNK_DATA_MAX_BYTES } from '@unseen/shared/limits.ts';
import { CHUNK_HEADER_BYTES, TID_BYTES } from '@unseen/shared/wire/file-frame.ts';

type InitMessage = {
  readonly kind: 'init';
  readonly stream: ReadableStream<Uint8Array>;
  readonly tid: Uint8Array;
  readonly initialCredit: number;
};

type PullMessage = { readonly kind: 'pull' };
type AbortMessage = { readonly kind: 'abort' };
type WorkerIn = InitMessage | PullMessage | AbortMessage;

type ChunkOut = {
  readonly kind: 'plaintext_chunk';
  readonly seq: number;
  readonly data: ArrayBuffer;
};
export type WorkerOut =
  | { readonly kind: 'ready' }
  | ChunkOut
  | { readonly kind: 'final'; readonly sha256_hex: string }
  | { readonly kind: 'fatal' };

const post = (msg: WorkerOut): void => {
  self.postMessage(msg);
};

const postChunk = (msg: ChunkOut): void => {
  self.postMessage(msg, [msg.data]);
};

const fail = (): void => {
  post({ kind: 'fatal' });
};

let credit = 0;
let wake: (() => void) | undefined;
let abortedFlag = false;
const isAborted = (): boolean => abortedFlag;
let initialised = false;

const buildChunkPlaintext = (
  tid: Uint8Array,
  currentSeq: number,
  data: Uint8Array,
): ArrayBuffer => {
  const out = new Uint8Array(CHUNK_HEADER_BYTES + data.byteLength);
  out.set(tid, 0);
  const view = new DataView(out.buffer, out.byteOffset);
  view.setUint32(TID_BYTES, currentSeq, true);
  out.set(data, CHUNK_HEADER_BYTES);
  return out.buffer;
};

const waitForCredit = async (): Promise<void> => {
  if (credit > 0 || isAborted()) {
    return;
  }
  const { promise, resolve } = Promise.withResolvers<undefined>();
  wake = resolve.bind(null, undefined);
  await promise;
  wake = undefined;
};

let pendingTail = new Uint8Array(0);

const consumeIntoChunks = (input: Uint8Array): Array<Uint8Array<ArrayBuffer>> => {
  const combined = new Uint8Array(pendingTail.byteLength + input.byteLength);
  combined.set(pendingTail, 0);
  combined.set(input, pendingTail.byteLength);

  const pieces: Array<Uint8Array<ArrayBuffer>> = [];
  let offset = 0;
  while (offset + CHUNK_DATA_MAX_BYTES <= combined.byteLength) {
    pieces.push(combined.subarray(offset, offset + CHUNK_DATA_MAX_BYTES));
    offset += CHUNK_DATA_MAX_BYTES;
  }
  pendingTail = combined.subarray(offset);
  return pieces;
};

const runPipeline = async (init: InitMessage): Promise<void> => {
  const hasher = createSha256Stream();
  let seq = 0;
  credit = init.initialCredit;

  const emitPiece = async (piece: Uint8Array<ArrayBuffer>): Promise<void> => {
    await waitForCredit();
    if (isAborted()) {
      return;
    }
    hasher.update(piece);
    const data = buildChunkPlaintext(init.tid, seq, piece);
    postChunk({ kind: 'plaintext_chunk', seq, data });
    credit -= 1;
    seq += 1;
  };

  post({ kind: 'ready' });

  for await (const chunk of init.stream) {
    for (const piece of consumeIntoChunks(chunk)) {
      await emitPiece(piece);
    }
    if (isAborted()) {
      return;
    }
  }
  if (pendingTail.byteLength > 0) {
    await emitPiece(pendingTail);
  }
  if (!isAborted()) {
    post({ kind: 'final', sha256_hex: hasher.digest() });
  }
};

const abort = (): void => {
  abortedFlag = true;
  wake?.();
};

const runInit = async (init: InitMessage): Promise<void> => {
  try {
    await runPipeline(init);
  } catch {
    fail();
  }
};

self.addEventListener('message', (event: MessageEvent<WorkerIn>) => {
  const msg = event.data;
  if (msg.kind === 'init') {
    if (initialised) {
      return;
    }
    initialised = true;
    void runInit(msg);
    return;
  }
  if (msg.kind === 'pull') {
    credit += 1;
    wake?.();
    return;
  }
  msg.kind satisfies 'abort';
  abort();
});

self.addEventListener('error', fail);
self.addEventListener('unhandledrejection', fail);
