import { hexEncode } from '@unseen/shared/crypto/encoding.ts';
import { HELLO_DEADLINE_MS, MAX_WIRE_BYTES } from '@unseen/shared/limits.ts';
import { PROTOCOL_VERSION } from '@unseen/shared/protocol-version.ts';
import {
  type ClientFrame,
  decodeClientFrame,
  encodeAck,
  encodePeerDisconnected,
  encodePeerJoined,
  HANDSHAKE_FRAME_LENGTH,
} from '@unseen/shared/wire/codec.ts';
import type { ErrorCode } from '@unseen/shared/wire/error-codes.ts';
import { MSG_HANDSHAKE, MSG_HELLO, MSG_RELAY } from '@unseen/shared/wire/msg-types.ts';
import type { ServerWebSocket } from 'bun';

import type { Config } from '../config.ts';
import type { MetricsCounters } from '../metrics/counters.ts';
import type { IpLimiter } from '../ratelimit/ip-limiter.ts';
import { consumeRelayToken, createRelayBucket } from '../ratelimit/relay-bucket.ts';
import { holdSender, isOverflowing, onReceiverDrain, releaseSender } from '../room/flow.ts';
import { addPeer, getPeer, type Room, type RoomRegistry } from '../room/registry.ts';
import { endSocket, safeSend, sendErrorAndClose, WS_CLOSE_INTERNAL } from '../room/send.ts';
import type { ConnectionData } from '../types.ts';

const GRACE_MS_HINT = 5 * 60 * 1000;

const MAX_HANDSHAKE_FORWARDS = 1;

export type HandlerDeps = {
  readonly registry: RoomRegistry;
  readonly ipLimiter: IpLimiter;
  readonly config: Config;
  readonly counters: MetricsCounters;
};

export type Handlers = {
  open: (ws: ServerWebSocket<ConnectionData>) => void;
  message: (ws: ServerWebSocket<ConnectionData>, data: string | Buffer | Uint8Array) => void;
  drain: (ws: ServerWebSocket<ConnectionData>) => void;
  close: (ws: ServerWebSocket<ConnectionData>) => void;
};

export const createInitialConnectionData = (ip: string, config: Config): ConnectionData => ({
  state: 'PENDING_HELLO',
  roomId: undefined,
  role: undefined,
  ip,
  admitted: false,
  helloTimer: undefined,
  stallTimer: undefined,
  relayBucket: createRelayBucket(config.relayBucket),
  handshakeForwards: 0,
});

const clearHelloTimer = (ws: ServerWebSocket<ConnectionData>): void => {
  clearTimeout(ws.data.helloTimer);
  ws.data.helloTimer = undefined;
};

const roomOf = (ws: ServerWebSocket<ConnectionData>, deps: HandlerDeps): Room | undefined =>
  ws.data.roomId === undefined ? undefined : deps.registry.get(ws.data.roomId);

const dropPair = (room: Room, reason: string, deps: HandlerDeps): void => {
  deps.registry.delete(room.roomId);
  for (const socket of [room.initiator, room.joiner]) {
    if (socket !== undefined) {
      endSocket(socket, WS_CLOSE_INTERNAL, reason);
    }
  }
};

const toArrayBuffer = (data: string | Buffer | Uint8Array): ArrayBuffer | undefined =>
  data instanceof ArrayBuffer ? data : undefined;

const handleCreate = (
  ws: ServerWebSocket<ConnectionData>,
  roomIdHex: string,
  deps: HandlerDeps,
): void => {
  if (!deps.ipLimiter.check(ws.data.ip, 'newRoom')) {
    deps.counters.incRateLimitReject('newRoom');
    sendErrorAndClose(ws, 'RATE_LIMITED');
    return;
  }
  if (deps.registry.get(roomIdHex) !== undefined) {
    sendErrorAndClose(ws, 'ROOM_ALREADY_EXISTS');
    return;
  }
  const room = deps.registry.create(roomIdHex, ws);
  ws.data.roomId = roomIdHex;
  ws.data.state = 'WAITING_FOR_PEER';
  ws.data.role = 'initiator';
  if (safeSend(ws, encodeAck('initiator')) === 'dropped') {
    deps.registry.delete(room.roomId);
  }
};

const handleJoinOrResume = (
  ws: ServerWebSocket<ConnectionData>,
  frame: Extract<ClientFrame, { type: 'HELLO' }>,
  roomIdHex: string,
  deps: HandlerDeps,
): void => {
  if (!deps.ipLimiter.check(ws.data.ip, 'joinRoom')) {
    deps.counters.incRateLimitReject('joinRoom');
    sendErrorAndClose(ws, 'RATE_LIMITED');
    return;
  }
  const existing = deps.registry.get(roomIdHex);
  if (existing === undefined) {
    sendErrorAndClose(ws, 'ROOM_NOT_FOUND');
    return;
  }
  if (existing.state === 'HALF_OPEN' && frame.intent !== 'resume') {
    sendErrorAndClose(ws, 'ROOM_FULL');
    return;
  }
  const remaining = existing.initiator ?? existing.joiner;
  const slot = addPeer(existing, ws);
  if (slot === 'full') {
    sendErrorAndClose(ws, 'ROOM_FULL');
    return;
  }
  ws.data.roomId = roomIdHex;
  ws.data.state = 'PAIRED';
  ws.data.role = slot;
  if (remaining !== undefined) {
    remaining.data.state = 'PAIRED';
  }
  if (safeSend(ws, encodeAck(slot)) === 'dropped') {
    dropPair(existing, 'ack_dropped', deps);
    return;
  }
  if (remaining !== undefined && safeSend(remaining, encodePeerJoined()) === 'dropped') {
    dropPair(existing, 'peer_joined_dropped', deps);
  }
};

const handleHello = (
  ws: ServerWebSocket<ConnectionData>,
  frame: Extract<ClientFrame, { type: 'HELLO' }>,
  deps: HandlerDeps,
): void => {
  clearHelloTimer(ws);
  if (ws.data.state !== 'PENDING_HELLO') {
    sendErrorAndClose(ws, 'BAD_STATE');
    return;
  }
  if (frame.protocolVersion !== PROTOCOL_VERSION) {
    sendErrorAndClose(ws, 'UNSUPPORTED_VERSION');
    return;
  }
  const roomIdHex = hexEncode(frame.roomId);
  if (frame.intent === 'create') {
    handleCreate(ws, roomIdHex, deps);
    return;
  }
  handleJoinOrResume(ws, frame, roomIdHex, deps);
};

const refusalFor = (
  ws: ServerWebSocket<ConnectionData>,
  buf: ArrayBuffer,
  type: number,
  deps: HandlerDeps,
): ErrorCode | undefined => {
  if (ws.data.state !== 'PAIRED') {
    return 'BAD_STATE';
  }
  if (buf.byteLength > MAX_WIRE_BYTES) {
    return 'MESSAGE_TOO_LARGE';
  }
  if (type === MSG_HANDSHAKE && buf.byteLength !== HANDSHAKE_FRAME_LENGTH) {
    return 'INVALID_PAYLOAD';
  }
  if (type === MSG_RELAY && !consumeRelayToken(ws.data.relayBucket, deps.config.relayBucket)) {
    return 'RATE_LIMITED';
  }
  return undefined;
};

const handleUnpaired = (
  ws: ServerWebSocket<ConnectionData>,
  room: Room,
  type: number,
  deps: HandlerDeps,
): void => {
  if (room.state !== 'HALF_OPEN') {
    sendErrorAndClose(ws, 'INTERNAL');
    return;
  }
  if (type === MSG_HANDSHAKE && !consumeRelayToken(ws.data.relayBucket, deps.config.relayBucket)) {
    sendErrorAndClose(ws, 'RATE_LIMITED');
  }
};

const handleForward = (
  ws: ServerWebSocket<ConnectionData>,
  buf: ArrayBuffer,
  type: number,
  deps: HandlerDeps,
): void => {
  const refusal = refusalFor(ws, buf, type, deps);
  if (refusal !== undefined) {
    sendErrorAndClose(ws, refusal);
    return;
  }
  const room = roomOf(ws, deps);
  if (room === undefined) {
    sendErrorAndClose(ws, 'ROOM_NOT_FOUND');
    return;
  }
  const peer = getPeer(room, ws);
  if (peer === undefined) {
    handleUnpaired(ws, room, type, deps);
    return;
  }
  if (type === MSG_HANDSHAKE) {
    if (ws.data.handshakeForwards >= MAX_HANDSHAKE_FORWARDS) {
      sendErrorAndClose(ws, 'BAD_STATE');
      return;
    }
    ws.data.handshakeForwards += 1;
  }
  if (isOverflowing(peer)) {
    dropPair(room, 'peer_buffer_overflow', deps);
    return;
  }
  const status = safeSend(peer, buf);
  if (status === 'dropped') {
    dropPair(room, 'forward_dropped', deps);
    return;
  }
  if (status === 'queued') {
    holdSender(ws, peer, deps.config.peerStallMs, () => dropPair(room, 'peer_stalled', deps));
  }
  if (type === MSG_RELAY) {
    deps.counters.incRelay();
  }
};

const handleMessage = (
  ws: ServerWebSocket<ConnectionData>,
  data: string | Buffer | Uint8Array,
  deps: HandlerDeps,
): void => {
  const buf = toArrayBuffer(data);
  if (buf === undefined || buf.byteLength < 1) {
    sendErrorAndClose(ws, 'INVALID_PAYLOAD');
    return;
  }
  const typeByte = new DataView(buf).getUint8(0);
  if (typeByte === MSG_HELLO) {
    const frame = decodeClientFrame(buf);
    if (frame?.type !== 'HELLO') {
      sendErrorAndClose(ws, 'INVALID_HELLO');
      return;
    }
    handleHello(ws, frame, deps);
    return;
  }
  if (typeByte === MSG_HANDSHAKE || typeByte === MSG_RELAY) {
    handleForward(ws, buf, typeByte, deps);
    return;
  }
  sendErrorAndClose(ws, 'INVALID_PAYLOAD');
};

const handleDrain = (ws: ServerWebSocket<ConnectionData>, deps: HandlerDeps): void => {
  const room = roomOf(ws, deps);
  const sender = room === undefined ? undefined : getPeer(room, ws);
  if (sender !== undefined) {
    onReceiverDrain(sender, ws);
  }
};

const handleClose = (ws: ServerWebSocket<ConnectionData>, deps: HandlerDeps): void => {
  clearHelloTimer(ws);
  releaseSender(ws);
  const room = roomOf(ws, deps);
  if (room === undefined || deps.registry.remove(room, ws) === 'closed') {
    return;
  }
  const remaining = room.initiator ?? room.joiner;
  if (remaining !== undefined) {
    releaseSender(remaining);
    safeSend(remaining, encodePeerDisconnected(GRACE_MS_HINT));
  }
};

const startHelloTimer = (ws: ServerWebSocket<ConnectionData>): void => {
  ws.data.helloTimer = setTimeout(() => {
    if (ws.data.state === 'PENDING_HELLO') {
      sendErrorAndClose(ws, 'HELLO_TIMEOUT');
    }
  }, HELLO_DEADLINE_MS);
};

export const createHandlers = (deps: HandlerDeps): Handlers => {
  let openConnections = 0;
  return {
    open: (ws): void => {
      ws.binaryType = 'arraybuffer';
      if (!deps.ipLimiter.check(ws.data.ip, 'connect')) {
        deps.counters.incRateLimitReject('connect');
        sendErrorAndClose(ws, 'RATE_LIMITED');
        return;
      }
      if (openConnections >= deps.config.maxConnections) {
        deps.counters.incCapacityReject();
        sendErrorAndClose(ws, 'OVER_CAPACITY');
        return;
      }
      ws.data.admitted = true;
      openConnections += 1;
      startHelloTimer(ws);
    },
    message: (ws, data): void => handleMessage(ws, data, deps),
    drain: (ws): void => handleDrain(ws, deps),
    close: (ws): void => {
      if (ws.data.admitted) {
        openConnections -= 1;
      }
      handleClose(ws, deps);
    },
  };
};
