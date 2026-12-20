import { type Bytes, hexDecode } from '@unseen/shared/crypto/encoding.ts';
import {
  CHUNK_DATA_MAX_BYTES,
  FILE_WINDOW_BYTES,
  MAX_FILE_SIZE_BYTES,
} from '@unseen/shared/limits.ts';
import type { PlaintextEnvelope } from '@unseen/shared/wire/envelope.ts';
import { CHUNK_HEADER_BYTES, TID_BYTES } from '@unseen/shared/wire/file-frame.ts';

import { onPageHide } from '../lifecycle/page-hide.ts';
import { appendFileMessage, type SystemEventKind } from '../state/message-log.ts';
import {
  createWorker,
  shutdownWorker,
  type WorkerFactory,
  workerReady,
} from '../workers/create-worker.ts';
import type { WorkerOut } from '../workers/file-send-worker.ts';
import { browserClock } from './clock.ts';
import {
  attachmentMap,
  incomingActive,
  notifyAttachmentChanged,
  transferActive,
} from './file-state.ts';
import { sanitizeFilename } from './unicode-sanitize.ts';

const OFFERED_TIMEOUT_MS = 60_000;
const RECEIVER_TIMEOUT_MS = 120_000;
const OUTGOING_BUFFER_SOFT_CAP = 192 * 1024;
const BACKPRESSURE_POLL_MS = 50;
const INITIAL_CREDIT = 4;

export type FileEnvelopeFromReceiver = Extract<
  PlaintextEnvelope,
  { kind: 'file_accept' | 'file_decline' | 'file_progress' | 'file_cancel' | 'file_complete_ack' }
>;

export type FileSenderDeps = {
  readonly sendEnvelope: (envelope: PlaintextEnvelope) => Promise<boolean>;
  readonly getWs: () => WebSocket | undefined;
  readonly sendChunk: (plaintext: Bytes) => Promise<boolean>;
  readonly appendSystemEvent: (event: SystemEventKind) => void;
};

export type FileSender = {
  readonly startTransfer: (file: File) => Promise<void>;
  readonly dispatchFromReceiver: (envelope: FileEnvelopeFromReceiver) => void;
  readonly cancelActive: (reason?: 'user_aborted' | 'session_rekey') => void;
  readonly isActive: () => boolean;
  readonly onWsClose: () => void;
  readonly shutdown: () => void;
};

type PendingChunk = { readonly seq: number; readonly data: ArrayBuffer };

const defaultWorkerFactory: WorkerFactory = () =>
  createWorker(new URL('../workers/file-send-worker.js', import.meta.url), { type: 'module' });

const generateTidHex = (): string => {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const bytes = new Uint8Array(TID_BYTES);
    crypto.getRandomValues(bytes);
    if (bytes.some((b) => b !== 0)) {
      return bytes.toHex();
    }
  }
  throw new Error('tid generation exhausted');
};

const sleep = async (ms: number): Promise<void> => {
  await new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
};

export const createFileSender = (deps: FileSenderDeps, factory?: WorkerFactory): FileSender => {
  const spawnWorker = factory ?? defaultWorkerFactory;

  let pendingSendQueue: PendingChunk[] = [];
  let activeWorker: Worker | undefined;
  let sendLoopRunning = false;
  let workerFinalReceived = false;
  let pendingSha256Hex: string | undefined;
  let senderFileRef: File | undefined;
  let receiverDeadline: AbortSignal | undefined;
  let receivedBytes = 0;
  let lastSendNotifyPercent = -1;

  const resetLocal = (): void => {
    pendingSendQueue = [];
    activeWorker = undefined;
    sendLoopRunning = false;
    workerFinalReceived = false;
    pendingSha256Hex = undefined;
    senderFileRef = undefined;
    receiverDeadline = undefined;
    receivedBytes = 0;
    lastSendNotifyPercent = -1;
  };

  const currentActiveTid = (): string | undefined => transferActive.value?.tid;

  const requestWorkerShutdown = (worker: Worker): void => {
    shutdownWorker(worker, { kind: 'abort' });
  };

  const finishWithEvent = (event: SystemEventKind, worker?: Worker): void => {
    const target = worker ?? activeWorker;
    if (target !== undefined) {
      requestWorkerShutdown(target);
    }
    transferActive.value = null;
    resetLocal();
    deps.appendSystemEvent(event);
  };

  const sendCancel = (
    tid: string,
    reason: 'user_aborted' | 'session_rekey' = 'user_aborted',
  ): void => {
    void deps.sendEnvelope({
      kind: 'file_cancel',
      tid,
      side: 'sender',
      reason,
    });
  };

  const handleWorkerFatal = (worker: Worker): void => {
    const current = transferActive.value;
    if (current === null || activeWorker !== worker) {
      return;
    }
    sendCancel(current.tid);
    finishWithEvent('file_transfer_failed', worker);
  };

  const pullNextChunk = (worker: Worker, tid: string): boolean => {
    try {
      worker.postMessage({ kind: 'pull' });
      return true;
    } catch {
      sendCancel(tid);
      finishWithEvent('file_transfer_failed', worker);
      return false;
    }
  };

  const isStillSendingFor = (tid: string): boolean => {
    const current = transferActive.value;
    return current?.tid === tid && current.phase === 'sending';
  };

  const isWindowFull = (): boolean => {
    const current = transferActive.value;
    return (
      current?.phase === 'sending' &&
      current.sentBytes - receivedBytes > FILE_WINDOW_BYTES - CHUNK_DATA_MAX_BYTES
    );
  };

  const advanceSentBytes = (tid: string, dataLen: number): void => {
    const current = transferActive.value;
    if (current?.tid !== tid || current.phase !== 'sending') {
      return;
    }
    current.sentBytes += dataLen;
    const percent = current.size === 0 ? 100 : Math.floor((current.sentBytes / current.size) * 100);
    if (percent !== lastSendNotifyPercent) {
      lastSendNotifyPercent = percent;
      transferActive.value = { ...current };
    }
  };

  const encryptAndSendChunk = async (worker: Worker, chunk: PendingChunk): Promise<boolean> => {
    const plaintext: Bytes = new Uint8Array(chunk.data);
    const sent = await deps.sendChunk(plaintext);
    if (!sent) {
      finishWithEvent('file_transfer_failed', worker);
      return false;
    }
    return true;
  };

  const finalizeVerifyingAsSuccess = (tid: string, name: string, size: number): void => {
    const now = transferActive.value;
    if (now?.tid !== tid || now.phase !== 'verifying') {
      return;
    }
    const senderFile = senderFileRef;
    transferActive.value = null;
    resetLocal();
    if (senderFile !== undefined) {
      attachmentMap.set(tid, {
        source: 'sender',
        senderFile,
        name,
        size,
      });
      notifyAttachmentChanged();
    }
  };

  const armReceiverDeadline = (tid: string): void => {
    const deadline = AbortSignal.timeout(RECEIVER_TIMEOUT_MS);
    receiverDeadline = deadline;
    deadline.addEventListener(
      'abort',
      () => {
        if (receiverDeadline === deadline) {
          sendCancel(tid);
          finishWithEvent('file_transfer_failed');
        }
      },
      { once: true },
    );
  };

  const beginVerifyingPhase = (tid: string, name: string, size: number): void => {
    armReceiverDeadline(tid);
    transferActive.value = { tid, phase: 'verifying', name, size };
  };

  const finalizeSendAfterDrain = (worker: Worker, tid: string, sha256Hex: string): void => {
    const current = transferActive.value;
    if (current?.tid !== tid || current.phase !== 'sending') {
      return;
    }
    const { name, size } = current;
    void deps.sendEnvelope({ kind: 'file_complete', tid, sender_sha256: sha256Hex });
    requestWorkerShutdown(worker);
    activeWorker = undefined;
    workerFinalReceived = false;
    pendingSha256Hex = undefined;
    beginVerifyingPhase(tid, name, size);
  };

  const runSendLoop = async (worker: Worker, tid: string): Promise<void> => {
    sendLoopRunning = true;
    try {
      while (isStillSendingFor(tid)) {
        const ws = deps.getWs();
        if (ws?.readyState !== WebSocket.OPEN) {
          sendCancel(tid);
          finishWithEvent('file_transfer_failed', worker);
          return;
        }
        if (ws.bufferedAmount > OUTGOING_BUFFER_SOFT_CAP || isWindowFull()) {
          await sleep(BACKPRESSURE_POLL_MS);
          continue;
        }
        const next = pendingSendQueue.shift();
        if (next === undefined) {
          if (workerFinalReceived && pendingSha256Hex !== undefined) {
            finalizeSendAfterDrain(worker, tid, pendingSha256Hex);
            return;
          }
          await sleep(BACKPRESSURE_POLL_MS);
          continue;
        }
        const sent = await encryptAndSendChunk(worker, next);
        if (!sent) {
          return;
        }
        if (!workerFinalReceived && !pullNextChunk(worker, tid)) {
          return;
        }
        advanceSentBytes(tid, next.data.byteLength - CHUNK_HEADER_BYTES);
      }
    } catch {
      if (isStillSendingFor(tid)) {
        sendCancel(tid);
        finishWithEvent('file_transfer_failed', worker);
      }
    } finally {
      sendLoopRunning = false;
    }
  };

  const onWorkerFinal = (sha256Hex: string, worker: Worker): void => {
    const current = transferActive.value;
    if (current?.phase !== 'sending' || activeWorker !== worker) {
      return;
    }
    workerFinalReceived = true;
    pendingSha256Hex = sha256Hex;
  };

  const handleWorkerMessage = (msg: WorkerOut, worker: Worker): void => {
    if (activeWorker !== worker) {
      return;
    }
    if (msg.kind === 'plaintext_chunk') {
      pendingSendQueue.push({ seq: msg.seq, data: msg.data });
      return;
    }
    if (msg.kind === 'final') {
      onWorkerFinal(msg.sha256_hex, worker);
      return;
    }
    if (msg.kind === 'fatal') {
      handleWorkerFatal(worker);
      return;
    }
    msg.kind satisfies 'ready';
  };

  const initialiseWorker = async (
    tid: string,
    file: File,
  ): Promise<{ worker: Worker } | undefined> => {
    let worker: Worker;
    try {
      worker = spawnWorker();
    } catch {
      finishWithEvent('file_transfer_failed');
      return undefined;
    }
    worker.addEventListener('message', (event: MessageEvent<WorkerOut>) => {
      handleWorkerMessage(event.data, worker);
    });
    worker.addEventListener('error', () => {
      handleWorkerFatal(worker);
    });
    activeWorker = worker;

    let stream: ReadableStream<Uint8Array>;
    try {
      stream = file.stream();
    } catch {
      finishWithEvent('file_transfer_failed', worker);
      return undefined;
    }
    try {
      worker.postMessage(
        { kind: 'init', stream, tid: hexDecode(tid), initialCredit: INITIAL_CREDIT },
        [stream as Transferable],
      );
    } catch {
      finishWithEvent('file_transfer_failed', worker);
      return undefined;
    }
    if (!(await workerReady(worker))) {
      if (activeWorker === worker) {
        sendCancel(tid);
        finishWithEvent('file_transfer_failed', worker);
      }
      return undefined;
    }
    return { worker };
  };

  const onFileAcceptReceived = async (tid: string): Promise<void> => {
    const current = transferActive.value;
    if (current?.tid !== tid || current.phase !== 'offered') {
      return;
    }
    const { name, size, file } = current;
    const result = await initialiseWorker(tid, file);
    if (result === undefined) {
      return;
    }
    const { worker } = result;
    const afterInit = transferActive.value;
    if (afterInit?.tid !== tid || afterInit.phase !== 'offered') {
      requestWorkerShutdown(worker);
      return;
    }
    armReceiverDeadline(tid);
    transferActive.value = {
      tid,
      phase: 'sending',
      name,
      size,
      sentBytes: 0,
      worker,
    };
    if (!sendLoopRunning) {
      void runSendLoop(worker, tid);
    }
  };

  const dispatchFromReceiver = (envelope: FileEnvelopeFromReceiver): void => {
    const current = transferActive.value;
    if (envelope.tid !== current?.tid) {
      return;
    }
    if (envelope.kind === 'file_accept') {
      void onFileAcceptReceived(envelope.tid);
      return;
    }
    if (envelope.kind === 'file_decline') {
      finishWithEvent(
        envelope.reason === 'unsupported' ? 'file_peer_unavailable' : 'file_transfer_cancelled',
      );
      return;
    }
    if (envelope.kind === 'file_progress') {
      if (current.phase !== 'offered' && envelope.received_bytes > receivedBytes) {
        receivedBytes = envelope.received_bytes;
        armReceiverDeadline(current.tid);
      }
      return;
    }
    if (envelope.kind === 'file_complete_ack') {
      if (current.phase === 'verifying') {
        finalizeVerifyingAsSuccess(current.tid, current.name, current.size);
      }
      return;
    }
    if (envelope.side !== 'receiver') {
      return;
    }
    const event: SystemEventKind =
      envelope.reason === 'integrity_failure' ? 'file_transfer_failed' : 'file_transfer_cancelled';
    finishWithEvent(event);
  };

  const cancelActive = (reason: 'user_aborted' | 'session_rekey' = 'user_aborted'): void => {
    const current = transferActive.value;
    if (current === null) {
      return;
    }
    sendCancel(current.tid, reason);
    finishWithEvent('file_transfer_cancelled');
  };

  const installOfferedTimeout = (tid: string): void => {
    AbortSignal.timeout(OFFERED_TIMEOUT_MS).addEventListener(
      'abort',
      () => {
        const now = transferActive.value;
        if (now?.tid === tid && now.phase === 'offered') {
          sendCancel(tid);
          transferActive.value = null;
          resetLocal();
          deps.appendSystemEvent('file_transfer_cancelled');
        }
      },
      { once: true },
    );
  };

  const startTransfer = async (file: File): Promise<void> => {
    if (transferActive.value !== null || incomingActive.value !== null) {
      return;
    }
    if (file.size <= 0 || file.size > MAX_FILE_SIZE_BYTES) {
      deps.appendSystemEvent('file_transfer_failed');
      return;
    }
    const sanitised = sanitizeFilename(file.name);
    if (sanitised === null) {
      deps.appendSystemEvent('file_transfer_failed');
      return;
    }
    const tid = generateTidHex();
    installOfferedTimeout(tid);
    transferActive.value = {
      tid,
      phase: 'offered',
      name: sanitised,
      size: file.size,
      file,
    };
    senderFileRef = file;
    appendFileMessage(tid, 'out', browserClock.nowIso());
    const sent = await deps.sendEnvelope({
      kind: 'file_offer',
      tid,
      name: sanitised,
      size: file.size,
    });
    if (!sent && currentActiveTid() === tid) {
      transferActive.value = null;
      resetLocal();
    }
  };

  const isActive = (): boolean => transferActive.value !== null;

  const unsubscribePageHide = onPageHide(() => {
    const current = transferActive.value;
    if (current === null) {
      return;
    }
    const ws = deps.getWs();
    if (ws?.readyState === WebSocket.OPEN) {
      try {
        sendCancel(current.tid);
      } catch {
        /* mid-teardown */
      }
    }
    if (activeWorker !== undefined) {
      activeWorker.terminate();
    }
    transferActive.value = null;
    resetLocal();
  });

  const onWsClose = (): void => {
    const current = transferActive.value;
    if (current === null) {
      return;
    }
    if (current.phase !== 'sending' && current.phase !== 'verifying') {
      return;
    }
    if (activeWorker !== undefined) {
      activeWorker.terminate();
    }
    transferActive.value = null;
    resetLocal();
    deps.appendSystemEvent('file_transfer_failed');
  };

  const shutdown = (): void => {
    unsubscribePageHide();
    if (activeWorker !== undefined) {
      activeWorker.terminate();
    }
    transferActive.value = null;
    resetLocal();
  };

  return {
    startTransfer,
    dispatchFromReceiver,
    cancelActive,
    isActive,
    onWsClose,
    shutdown,
  };
};
