import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';

import {
  PEER_BUFFER_CAP_BYTES,
  PEER_BUFFER_HIGH_BYTES,
  PEER_BUFFER_LOW_BYTES,
} from '@unseen/shared/limits.ts';
import type { ServerWebSocket } from 'bun';

import { holdSender, isOverflowing, onReceiverDrain } from '../src/room/flow.ts';
import { endSocket, WS_CLOSE_INTERNAL } from '../src/room/send.ts';
import type { ConnectionData } from '../src/types.ts';

const STALL_MS = 1000;

const makeSocket = (): {
  ws: ServerWebSocket<ConnectionData>;
  queue: (bytes: number) => void;
  endings: string[];
} => {
  const endings: string[] = [];
  let buffered = 0;
  let isPaused = false;
  const ws = {
    data: {},
    get isPaused() {
      return isPaused;
    },
    pause: () => {
      isPaused = true;
    },
    resume: () => {
      isPaused = false;
    },
    getBufferedAmount: () => buffered,
    terminate: () => endings.push('terminated'),
    close: (code: number, reason: string) => endings.push(`closed ${String(code)} ${reason}`),
  } as unknown as ServerWebSocket<ConnectionData>;
  return { ws, queue: (bytes) => (buffered = bytes), endings };
};

describe('flow control', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('a receiver that keeps draining is never reported as stalled', () => {
    const sender = makeSocket();
    const receiver = makeSocket();
    const onStall = jest.fn();
    receiver.queue(PEER_BUFFER_HIGH_BYTES + 1);
    holdSender(sender.ws, receiver.ws, STALL_MS, onStall);

    receiver.queue(PEER_BUFFER_LOW_BYTES + 1);
    for (let i = 0; i < 3; i += 1) {
      jest.advanceTimersByTime(STALL_MS - 1);
      onReceiverDrain(sender.ws, receiver.ws);
    }
    expect(onStall).not.toHaveBeenCalled();
    expect(sender.ws.isPaused).toBe(true);

    jest.advanceTimersByTime(STALL_MS);
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  test('a drained receiver releases the sender and its deadline', () => {
    const sender = makeSocket();
    const receiver = makeSocket();
    const onStall = jest.fn();
    receiver.queue(PEER_BUFFER_HIGH_BYTES + 1);
    holdSender(sender.ws, receiver.ws, STALL_MS, onStall);

    receiver.queue(PEER_BUFFER_LOW_BYTES);
    onReceiverDrain(sender.ws, receiver.ws);
    expect(sender.ws.isPaused).toBe(false);
    jest.advanceTimersByTime(2 * STALL_MS);
    expect(onStall).not.toHaveBeenCalled();
  });

  test('a queue overflows only above the hard cap', () => {
    const receiver = makeSocket();
    receiver.queue(PEER_BUFFER_CAP_BYTES);
    expect(isOverflowing(receiver.ws)).toBe(false);
    receiver.queue(PEER_BUFFER_CAP_BYTES + 1);
    expect(isOverflowing(receiver.ws)).toBe(true);
  });

  test('a socket is cut off with a backlog and closed with a reason without one', () => {
    const receiver = makeSocket();
    receiver.queue(PEER_BUFFER_LOW_BYTES + 1);
    endSocket(receiver.ws, WS_CLOSE_INTERNAL, 'peer_stalled');
    receiver.queue(PEER_BUFFER_LOW_BYTES);
    endSocket(receiver.ws, WS_CLOSE_INTERNAL, 'peer_stalled');
    expect(receiver.endings).toStrictEqual(['terminated', 'closed 1011 peer_stalled']);
  });
});
