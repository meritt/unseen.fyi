import {
  PEER_BUFFER_CAP_BYTES,
  PEER_BUFFER_HIGH_BYTES,
  PEER_BUFFER_LOW_BYTES,
} from '@unseen/shared/limits.ts';
import type { ServerWebSocket } from 'bun';

import type { ConnectionData } from '../types.ts';

type Socket = ServerWebSocket<ConnectionData>;

export const isOverflowing = (receiver: Socket): boolean =>
  receiver.getBufferedAmount() > PEER_BUFFER_CAP_BYTES;

export const holdSender = (
  sender: Socket,
  receiver: Socket,
  stallMs: number,
  onStall: () => void,
): void => {
  if (sender.isPaused || receiver.getBufferedAmount() <= PEER_BUFFER_HIGH_BYTES) {
    return;
  }
  sender.pause();
  sender.data.stallTimer = setTimeout(onStall, stallMs);
};

export const releaseSender = (sender: Socket): void => {
  clearTimeout(sender.data.stallTimer);
  sender.data.stallTimer = undefined;
  if (sender.isPaused) {
    sender.resume();
  }
};

export const onReceiverDrain = (sender: Socket, receiver: Socket): void => {
  if (receiver.getBufferedAmount() <= PEER_BUFFER_LOW_BYTES) {
    releaseSender(sender);
    return;
  }
  sender.data.stallTimer?.refresh();
};
