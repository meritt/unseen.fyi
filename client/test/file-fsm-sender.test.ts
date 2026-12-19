import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test';

import { CHUNK_DATA_MAX_BYTES, FILE_WINDOW_BYTES } from '@unseen/shared/limits.ts';
import type { PlaintextEnvelope } from '@unseen/shared/wire/envelope.ts';
import { CHUNK_HEADER_BYTES } from '@unseen/shared/wire/file-frame.ts';

import {
  createFileSender,
  type FileEnvelopeFromReceiver,
  type FileSenderDeps,
} from '../src/domain/file-send.ts';
import {
  attachmentMap,
  incomingActive,
  resetFileStateOnTerminate,
  transferActive,
} from '../src/domain/file-state.ts';
import { clearMessages, type SystemEventKind } from '../src/state/message-log.ts';

class MockWorker extends EventTarget {
  public readonly outbox: Array<{ readonly kind: string; readonly data?: unknown }> = [];
  public terminated = false;

  postMessage(message: unknown): void {
    const msg = message as { kind: string };
    this.outbox.push({ kind: msg.kind, data: message });
  }

  terminate(): void {
    this.terminated = true;
  }

  simulateMessage(payload: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: payload }));
  }
}

const asWorker = (mock: MockWorker): Worker => mock as unknown as Worker;

const stubWs = (readyState: number = WebSocket.OPEN, bufferedAmount = 0): WebSocket =>
  ({
    readyState,
    bufferedAmount,
  }) as unknown as WebSocket;

const makeFile = (size: number, name = 'sample.bin'): File => {
  const bytes = new Uint8Array(size);
  return new File([bytes], name, { type: 'application/octet-stream' });
};

const makeDeps = (
  sendOk = true,
): {
  deps: FileSenderDeps;
  envelopes: PlaintextEnvelope[];
  events: SystemEventKind[];
  frames: ArrayBuffer[];
  setWs: (next: WebSocket | undefined) => void;
} => {
  const envelopes: PlaintextEnvelope[] = [];
  const events: SystemEventKind[] = [];
  const frames: ArrayBuffer[] = [];
  let ws: WebSocket | undefined = stubWs();
  const deps: FileSenderDeps = {
    sendEnvelope: async (envelope) => {
      envelopes.push(envelope);
      return await Promise.resolve(sendOk);
    },
    getWs: () => ws,
    sendChunk: async (plaintext): Promise<boolean> => {
      const copy = new Uint8Array(plaintext.byteLength);
      copy.set(plaintext);
      frames.push(copy.buffer);
      return await Promise.resolve(true);
    },
    appendSystemEvent: (event): void => {
      events.push(event);
    },
  };
  return { deps, envelopes, events, frames, setWs: (next) => (ws = next) };
};

beforeEach(async () => {
  await resetFileStateOnTerminate();
  clearMessages();
});

afterEach(async () => {
  await resetFileStateOnTerminate();
  clearMessages();
});

describe('startTransfer — preconditions', () => {
  test('no-op when transferActive already set (single-global)', async () => {
    const { deps, envelopes } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    transferActive.value = {
      tid: '1111111111111111',
      phase: 'offered',
      name: 'busy.bin',
      size: 10,
      file: makeFile(10, 'busy.bin'),
    };
    await sender.startTransfer(makeFile(100, 'second.bin'));
    expect(envelopes).toStrictEqual([]);
  });

  test('no-op when incomingActive already set', async () => {
    const { deps, envelopes } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    incomingActive.value = {
      tid: '2222222222222222',
      phase: 'offer-pending',
      name: 'incoming.bin',
      size: 200,
    };
    await sender.startTransfer(makeFile(100, 'second.bin'));
    expect(envelopes).toStrictEqual([]);
  });

  test('zero-size file → file_transfer_failed event, no offer', async () => {
    const { deps, envelopes, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    await sender.startTransfer(makeFile(0));
    expect(envelopes).toStrictEqual([]);
    expect(events).toStrictEqual(['file_transfer_failed']);
    expect(transferActive.value).toBeNull();
  });

  test('over-MAX_FILE_SIZE_BYTES → file_transfer_failed', async () => {
    const { deps, envelopes, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    const tooBig = makeFile(1, 'big.bin');
    Object.defineProperty(tooBig, 'size', { value: 200 * 1024 * 1024 });
    await sender.startTransfer(tooBig);
    expect(envelopes).toStrictEqual([]);
    expect(events).toStrictEqual(['file_transfer_failed']);
  });

  test('rejected filename (".") → file_transfer_failed', async () => {
    const { deps, envelopes, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    const file = new File([new Uint8Array(10)], '.', { type: 'application/octet-stream' });
    await sender.startTransfer(file);
    expect(envelopes).toStrictEqual([]);
    expect(events).toStrictEqual(['file_transfer_failed']);
  });
});

describe('startTransfer — happy path', () => {
  test('transitions to offered, fires file_offer envelope with sanitised name', async () => {
    const { deps, envelopes } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    await sender.startTransfer(makeFile(100, 'docs/foo bar.bin'));
    expect(transferActive.value?.phase).toBe('offered');
    expect(envelopes).toHaveLength(1);
    const [first] = envelopes;
    expect(first?.kind).toBe('file_offer');
    if (first?.kind === 'file_offer') {
      expect(first.name).toBe('docs_foo bar.bin');
      expect(first.size).toBe(100);
      expect(first.tid).toMatch(/^[0-9a-f]{16}$/u);
    }
  });

  test('sendEnvelope=false during offer rolls back transferActive', async () => {
    const { deps, envelopes } = makeDeps(false);
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    await sender.startTransfer(makeFile(50, 'rollback.bin'));
    expect(envelopes).toHaveLength(1);
    expect(transferActive.value).toBeNull();
  });
});

describe('dispatchFromReceiver — file_accept', () => {
  test('wrong tid → silent drop', () => {
    const { deps } = makeDeps();
    const mock = new MockWorker();
    const sender = createFileSender(deps, () => asWorker(mock));
    transferActive.value = {
      tid: 'aaaaaaaaaaaaaaaa',
      phase: 'offered',
      name: 'x.bin',
      size: 10,
      file: makeFile(10, 'x.bin'),
    };
    sender.dispatchFromReceiver({
      kind: 'file_accept',
      tid: 'bbbbbbbbbbbbbbbb',
    } satisfies FileEnvelopeFromReceiver);
    expect(mock.terminated).toBe(false);
    expect(transferActive.value).toMatchObject({ phase: 'offered' });
  });

  test('matching tid → worker spawned, waiting for ready', async () => {
    const { deps } = makeDeps();
    let spawned: MockWorker | undefined;
    const sender = createFileSender(deps, () => {
      spawned = new MockWorker();
      return asWorker(spawned);
    });
    await sender.startTransfer(makeFile(100, 'a.bin'));
    const state = transferActive.value;
    expect(state).not.toBeNull();
    if (state === null) {
      return;
    }
    const { tid } = state;
    sender.dispatchFromReceiver({ kind: 'file_accept', tid } satisfies FileEnvelopeFromReceiver);
    await Bun.sleep(10);
    expect(spawned).toBeDefined();
    expect(spawned?.outbox[0]?.kind).toBe('init');
  });
});

describe('send loop ownership', () => {
  test('a rejected chunk send fails the transfer instead of escaping the loop', async () => {
    const { deps, envelopes, events } = makeDeps();
    let spawned: MockWorker | undefined;
    const sender = createFileSender(
      {
        ...deps,
        sendChunk: async (): Promise<boolean> => {
          await Promise.resolve();
          throw new Error('chunk encrypt failed');
        },
      },
      () => {
        spawned = new MockWorker();
        return asWorker(spawned);
      },
    );
    await sender.startTransfer(makeFile(100, 'a.bin'));
    const tid = transferActive.value?.tid ?? '';
    sender.dispatchFromReceiver({ kind: 'file_accept', tid } satisfies FileEnvelopeFromReceiver);
    await Bun.sleep(10);
    spawned?.simulateMessage({ kind: 'ready' });
    await Bun.sleep(10);
    expect(transferActive.value?.phase).toBe('sending');

    spawned?.simulateMessage({ kind: 'plaintext_chunk', seq: 0, data: new ArrayBuffer(64) });
    await Bun.sleep(150);

    expect(events).toContain('file_transfer_failed');
    expect(transferActive.value).toBeNull();
    expect(envelopes.some((envelope) => envelope.kind === 'file_cancel')).toBe(true);
  });

  test('a chunk from a cancelled transfer is not sent with the next one', async () => {
    const { deps, frames } = makeDeps();
    const workers: MockWorker[] = [];
    const sender = createFileSender(deps, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return asWorker(worker);
    });
    await sender.startTransfer(makeFile(100, 'a.bin'));
    const first = transferActive.value?.tid ?? '';
    sender.dispatchFromReceiver({
      kind: 'file_accept',
      tid: first,
    } satisfies FileEnvelopeFromReceiver);
    await Bun.sleep(10);
    workers[0]?.simulateMessage({ kind: 'ready' });
    await Bun.sleep(10);

    sender.cancelActive();
    workers[0]?.simulateMessage({ kind: 'plaintext_chunk', seq: 0, data: new ArrayBuffer(64) });
    await Bun.sleep(10);

    await sender.startTransfer(makeFile(100, 'b.bin'));
    const second = transferActive.value?.tid ?? '';
    sender.dispatchFromReceiver({
      kind: 'file_accept',
      tid: second,
    } satisfies FileEnvelopeFromReceiver);
    await Bun.sleep(10);
    workers[1]?.simulateMessage({ kind: 'ready' });
    await Bun.sleep(120);

    expect(frames).toStrictEqual([]);
    expect(transferActive.value?.phase).toBe('sending');
  });
});

describe('worker start', () => {
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
  };

  const cancels = (envelopes: readonly PlaintextEnvelope[]): number =>
    envelopes.filter((envelope) => envelope.kind === 'file_cancel').length;

  test('a worker fatal before ready fails the transfer once and spares the next one', async () => {
    jest.useFakeTimers();
    try {
      const { deps, envelopes, events } = makeDeps();
      const workers: MockWorker[] = [];
      const sender = createFileSender(deps, () => {
        const worker = new MockWorker();
        workers.push(worker);
        return asWorker(worker);
      });
      await sender.startTransfer(makeFile(100, 'a.bin'));
      const tid = transferActive.value?.tid ?? '';
      sender.dispatchFromReceiver({ kind: 'file_accept', tid } satisfies FileEnvelopeFromReceiver);
      workers[0]?.simulateMessage({ kind: 'fatal' });
      await settle();

      await sender.startTransfer(makeFile(100, 'b.bin'));
      const next = transferActive.value?.tid;
      jest.advanceTimersByTime(10_000);
      await settle();

      expect(next).toBeDefined();
      expect(transferActive.value?.tid).toBe(next);
      expect(events).toStrictEqual(['file_transfer_failed']);
      expect(cancels(envelopes)).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('a transfer cancelled while its worker starts is not failed again later', async () => {
    jest.useFakeTimers();
    try {
      const { deps, envelopes, events } = makeDeps();
      const sender = createFileSender(deps, () => asWorker(new MockWorker()));
      await sender.startTransfer(makeFile(100, 'a.bin'));
      const tid = transferActive.value?.tid ?? '';
      sender.dispatchFromReceiver({ kind: 'file_accept', tid } satisfies FileEnvelopeFromReceiver);
      sender.cancelActive();

      jest.advanceTimersByTime(10_000);
      await settle();

      expect(events).toStrictEqual(['file_transfer_cancelled']);
      expect(cancels(envelopes)).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('dispatchFromReceiver — file_decline', () => {
  test('triggers file_transfer_cancelled regardless of reason', () => {
    const { deps, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    transferActive.value = {
      tid: 'cccccccccccccccc',
      phase: 'offered',
      name: 'x.bin',
      size: 10,
      file: makeFile(10, 'x.bin'),
    };
    sender.dispatchFromReceiver({
      kind: 'file_decline',
      tid: 'cccccccccccccccc',
      reason: 'too_large',
    });
    expect(events).toContain('file_transfer_cancelled');
    expect(transferActive.value).toBeNull();
  });
});

describe('dispatchFromReceiver — file_cancel from receiver', () => {
  test('user_aborted → file_transfer_cancelled', () => {
    const { deps, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    transferActive.value = {
      tid: 'dddddddddddddddd',
      phase: 'offered',
      name: 'x.bin',
      size: 10,
      file: makeFile(10, 'x.bin'),
    };
    sender.dispatchFromReceiver({
      kind: 'file_cancel',
      tid: 'dddddddddddddddd',
      side: 'receiver',
      reason: 'user_aborted',
    });
    expect(events).toContain('file_transfer_cancelled');
    expect(transferActive.value).toBeNull();
  });

  test('integrity_failure → file_transfer_failed', () => {
    const { deps, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    transferActive.value = {
      tid: 'eeeeeeeeeeeeeeee',
      phase: 'sending',
      name: 'x.bin',
      size: 10,
      sentBytes: 0,
      worker: asWorker(new MockWorker()),
    };
    sender.dispatchFromReceiver({
      kind: 'file_cancel',
      tid: 'eeeeeeeeeeeeeeee',
      side: 'receiver',
      reason: 'integrity_failure',
    });
    expect(events).toContain('file_transfer_failed');
    expect(transferActive.value).toBeNull();
  });

  test('sender-side cancel echoed back is dropped defensively', () => {
    const { deps, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    transferActive.value = {
      tid: 'ffffffffffffffff',
      phase: 'offered',
      name: 'x.bin',
      size: 10,
      file: makeFile(10, 'x.bin'),
    };
    sender.dispatchFromReceiver({
      kind: 'file_cancel',
      tid: 'ffffffffffffffff',
      side: 'sender',
      reason: 'user_aborted',
    });
    expect(events).toStrictEqual([]);
    expect(transferActive.value).not.toBeNull();
  });
});

describe('dispatchFromReceiver — file_progress', () => {
  const tid = '1234567890abcdef';

  const makeSendingState = (size: number): void => {
    transferActive.value = {
      tid,
      phase: 'sending',
      name: 'x.bin',
      size,
      sentBytes: 0,
      worker: asWorker(new MockWorker()),
    };
  };

  test('monotonic increase accepted', () => {
    const { deps } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    makeSendingState(1000);
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: 100 });
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: 500 });
    expect(transferActive.value?.phase).toBe('sending');
  });

  test('stale-lower value silently dropped', () => {
    const { deps, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    makeSendingState(1000);
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: 500 });
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: 100 });
    expect(events).toStrictEqual([]);
    expect(transferActive.value?.phase).toBe('sending');
  });

  test('out-of-bounds > size silently dropped', () => {
    const { deps, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    makeSendingState(1000);
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: 9999 });
    expect(events).toStrictEqual([]);
    expect(transferActive.value?.phase).toBe('sending');
  });
});

describe('receive window', () => {
  test('no more than one window is sent ahead of what the receiver has written', async () => {
    const { deps, frames } = makeDeps();
    const worker = new MockWorker();
    const sender = createFileSender(deps, () => asWorker(worker));
    await sender.startTransfer(makeFile(2 * FILE_WINDOW_BYTES, 'a.bin'));
    const tid = transferActive.value?.tid ?? '';
    sender.dispatchFromReceiver({ kind: 'file_accept', tid });
    await Bun.sleep(10);
    worker.simulateMessage({ kind: 'ready' });
    const chunks = Math.ceil((2 * FILE_WINDOW_BYTES) / CHUNK_DATA_MAX_BYTES);
    for (let seq = 0; seq < chunks; seq += 1) {
      const data = new ArrayBuffer(CHUNK_HEADER_BYTES + CHUNK_DATA_MAX_BYTES);
      worker.simulateMessage({ kind: 'plaintext_chunk', seq, data });
    }
    await Bun.sleep(150);
    expect(frames).toHaveLength(Math.floor(FILE_WINDOW_BYTES / CHUNK_DATA_MAX_BYTES));

    const written = FILE_WINDOW_BYTES / 4;
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: written });
    await Bun.sleep(150);
    expect(frames).toHaveLength(Math.floor((FILE_WINDOW_BYTES + written) / CHUNK_DATA_MAX_BYTES));
    sender.cancelActive();
  });
});

describe('integrity deadline', () => {
  const startVerifying = async (): Promise<{
    sender: ReturnType<typeof createFileSender>;
    tid: string;
    envelopes: PlaintextEnvelope[];
    events: SystemEventKind[];
    deadlines: AbortController[];
  }> => {
    const { deps, envelopes, events } = makeDeps();
    const worker = new MockWorker();
    const sender = createFileSender(deps, () => asWorker(worker));
    await sender.startTransfer(makeFile(100, 'a.bin'));
    const tid = transferActive.value?.tid ?? '';
    sender.dispatchFromReceiver({ kind: 'file_accept', tid });
    await Bun.sleep(10);
    worker.simulateMessage({ kind: 'ready' });
    await Bun.sleep(10);
    worker.simulateMessage({ kind: 'final', sha256_hex: '00'.repeat(32) });

    const deadlines: AbortController[] = [];
    using _timeout = spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const deadline = new AbortController();
      deadlines.push(deadline);
      return deadline.signal;
    });
    while (transferActive.value?.phase !== 'verifying') {
      await Bun.sleep(5);
    }
    sender.dispatchFromReceiver({ kind: 'file_progress', tid, received_bytes: 100 });
    return { sender, tid, envelopes, events, deadlines };
  };

  test('an unconfirmed file is cancelled and reported as failed', async () => {
    const { tid, envelopes, events, deadlines } = await startVerifying();
    deadlines.at(-1)?.abort();
    expect(transferActive.value).toBeNull();
    expect(events).toStrictEqual(['file_transfer_failed']);
    expect(attachmentMap.has(tid)).toBe(false);
    expect(envelopes.at(-1)).toMatchObject({ kind: 'file_cancel', tid });
  });

  test('progress from the receiver replaces the deadline', async () => {
    const { events, deadlines } = await startVerifying();
    expect(deadlines).toHaveLength(2);
    deadlines[0]?.abort();
    expect(transferActive.value?.phase).toBe('verifying');
    expect(events).toStrictEqual([]);
  });

  test('a confirmed file is kept when the deadline passes later', async () => {
    const { sender, tid, events, deadlines } = await startVerifying();
    sender.dispatchFromReceiver({ kind: 'file_complete_ack', tid });
    deadlines.at(-1)?.abort();
    expect(attachmentMap.has(tid)).toBe(true);
    expect(events).toStrictEqual([]);
  });
});

describe('cancelActive (user)', () => {
  test('fires file_cancel and clears state', () => {
    const { deps, envelopes, events } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    transferActive.value = {
      tid: '9999999999999999',
      phase: 'offered',
      name: 'x.bin',
      size: 10,
      file: makeFile(10, 'x.bin'),
    };
    sender.cancelActive();
    expect(envelopes).toHaveLength(1);
    const [first] = envelopes;
    expect(first?.kind).toBe('file_cancel');
    expect(events).toContain('file_transfer_cancelled');
    expect(transferActive.value).toBeNull();
  });
});

describe('shutdown', () => {
  test('clears state and terminates the worker', () => {
    const { deps } = makeDeps();
    const mock = new MockWorker();
    const sender = createFileSender(deps, () => asWorker(mock));
    transferActive.value = {
      tid: '7777777777777777',
      phase: 'sending',
      name: 'x.bin',
      size: 10,
      sentBytes: 0,
      worker: asWorker(mock),
    };
    sender.shutdown();
    expect(transferActive.value).toBeNull();
  });
});

describe('isActive', () => {
  test('reflects transferActive state', () => {
    const { deps } = makeDeps();
    const sender = createFileSender(deps, () => asWorker(new MockWorker()));
    expect(sender.isActive()).toBe(false);
    transferActive.value = {
      tid: '8888888888888888',
      phase: 'offered',
      name: 'x.bin',
      size: 10,
      file: makeFile(10, 'x.bin'),
    };
    expect(sender.isActive()).toBe(true);
  });
});
