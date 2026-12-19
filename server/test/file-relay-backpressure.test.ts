import { afterEach, describe, expect, test } from 'bun:test';
import { once } from 'node:events';
import { connect as netConnect, type Socket } from 'node:net';

import type { Bytes } from '@unseen/shared/crypto/encoding.ts';
import { PEER_BUFFER_CAP_BYTES } from '@unseen/shared/limits.ts';
import { decodeServerFrame, encodeHello, encodeRelay } from '@unseen/shared/wire/codec.ts';
import { RELAY_KIND_CHUNK } from '@unseen/shared/wire/file-frame.ts';
import { MSG_RELAY } from '@unseen/shared/wire/msg-types.ts';

import { type Config, loadConfig } from '../src/config.ts';
import { WS_CLOSE_INTERNAL } from '../src/room/send.ts';
import { type StartedServer, startServer } from '../src/server.ts';
import {
  isFrame,
  openPeer,
  type Peer,
  type ServerEvent,
  TEST_ORIGIN,
  testConfig,
  waitFor,
  withEnv,
} from './_helpers/harness.ts';

const servers: StartedServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (s) => await s.stop()));
});

const launch = (config: Config): StartedServer => {
  const started = startServer(config);
  servers.push(started);
  return started;
};

const makeRoomId = (seed: number): Bytes => {
  const id = new Uint8Array(16);
  for (let i = 0; i < id.length; i += 1) {
    id[i] = (seed * 11 + i * 5) & 0xff;
  }
  return id;
};

const expectFrame = (event: ServerEvent): ArrayBuffer => {
  if (event.kind !== 'frame') {
    throw new Error(`expected frame, got ${event.kind}`);
  }
  return event.data;
};

describe('file relay — per-connection RELAY rate limit', () => {
  test('alice exceeding relayBucket gets RATE_LIMITED on the over-budget frame', async () => {
    const server = launch(
      testConfig({
        relayBucket: { limit: 5, refillPerSec: 0.001 },
      }),
    );
    const roomId = makeRoomId(1);
    const alice = await openPeer(server.url);
    const bob = await openPeer(server.url);

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');

    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    const bobAck = expectFrame(await bob.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(bobAck)).toStrictEqual({ type: 'ACK', role: 'joiner' });
    await alice.waitFor((event) => event.kind === 'frame');

    const nonce = new Uint8Array(12);
    crypto.getRandomValues(nonce);
    const ciphertext = new Uint8Array(32);
    crypto.getRandomValues(ciphertext);

    for (let i = 0; i < 6; i += 1) {
      const frame = encodeRelay({ kind: RELAY_KIND_CHUNK, nonce, ciphertext });
      alice.ws.send(frame);
    }

    const aliceError = expectFrame(
      await alice.waitFor((event) => {
        if (event.kind !== 'frame') {
          return false;
        }
        const decoded = decodeServerFrame(event.data);
        return decoded?.type === 'ERROR' && decoded.code === 'RATE_LIMITED';
      }),
    );
    expect(decodeServerFrame(aliceError)).toStrictEqual({ type: 'ERROR', code: 'RATE_LIMITED' });

    const bobReceived = bob.events.filter(
      (event) => event.kind === 'frame' && new Uint8Array(event.data)[0] === MSG_RELAY,
    ).length;
    expect(bobReceived).toBe(5);

    const aliceClose = await alice.waitFor((event) => event.kind === 'close');
    expect(aliceClose.kind).toBe('close');

    alice.close();
    bob.close();
  });
});

const RELAY_CIPHERTEXT_BYTES = 8192;

const maskedBinaryFrame = (payload: Uint8Array): Uint8Array => {
  if (payload.byteLength >= 126) {
    throw new Error('test frame needs a 7-bit payload length');
  }
  const mask = crypto.getRandomValues(new Uint8Array(4));
  const frame = new Uint8Array(2 + mask.byteLength + payload.byteLength);
  frame[0] = 0x82;
  frame[1] = 0x80 | payload.byteLength;
  frame.set(mask, 2);
  for (let i = 0; i < payload.byteLength; i += 1) {
    frame[6 + i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
  }
  return frame;
};

const openStalledPeer = async (url: string): Promise<Socket> => {
  const { hostname, port, pathname } = new URL(url);
  const socket = netConnect({ host: hostname, port: Number(port) });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('error', reject);
  });
  const upgraded = new Promise<void>((resolve) => {
    socket.once('data', () => resolve());
  });
  socket.write(
    [
      `GET ${pathname} HTTP/1.1`,
      `Host: ${hostname}:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${crypto.getRandomValues(new Uint8Array(16)).toBase64()}`,
      'Sec-WebSocket-Version: 13',
      `Origin: ${TEST_ORIGIN}`,
      '',
      '',
    ].join('\r\n'),
  );
  await upgraded;
  socket.pause();
  return socket;
};

const request = async (socket: Socket, frame: ArrayBuffer): Promise<void> => {
  const reply = once(socket, 'data');
  socket.write(maskedBinaryFrame(new Uint8Array(frame)));
  socket.resume();
  await reply;
  socket.pause();
};

const readUntilClosed = async (socket: Socket): Promise<string> => {
  const chunks: Buffer[] = [];
  const { promise, resolve } = Promise.withResolvers<undefined>();
  socket.on('data', (data: Buffer) => chunks.push(data));
  socket.on('error', () => {});
  socket.once('close', resolve.bind(null, undefined));
  if (!socket.closed) {
    socket.resume();
    await promise;
  }
  return Buffer.concat(chunks).toString('latin1');
};

const relayFrame = (index: number): Uint8Array<ArrayBuffer> => {
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setUint32(0, index);
  return new Uint8Array(
    encodeRelay({
      kind: RELAY_KIND_CHUNK,
      nonce,
      ciphertext: new Uint8Array(RELAY_CIPHERTEXT_BYTES).fill(index & 0xff),
    }),
  );
};

const FLOOD_FRAMES = Math.ceil((2 * PEER_BUFFER_CAP_BYTES) / relayFrame(0).byteLength);

const relayPayloads = (stream: Uint8Array): Uint8Array[] => {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const payloads: Uint8Array[] = [];
  let offset = 0;
  while (offset + 2 <= stream.byteLength) {
    const short = view.getUint8(offset + 1);
    const header = short === 126 ? 4 : 2;
    if (offset + header > stream.byteLength) {
      break;
    }
    const length = short === 126 ? view.getUint16(offset + 2) : short;
    const payload = stream.subarray(offset + header, offset + header + length);
    if (payload.byteLength === length && payload[0] === MSG_RELAY) {
      payloads.push(payload);
    }
    offset += header + length;
  }
  return payloads;
};

const HELD_POLLS = 5;

const untilHeld = async (unsent: () => number): Promise<void> => {
  let last = 0;
  let still = 0;
  await waitFor(() => {
    const now = unsent();
    still = now > 0 && now === last ? still + 1 : 0;
    last = now;
    return still === HELD_POLLS ? true : undefined;
  }, 10_000);
};

const floodStalledPeer = async (
  seed: number,
  peerStallMs: number,
): Promise<{ readonly alice: Peer; readonly stalled: Socket }> => {
  const server = launch(
    testConfig({ relayBucket: { limit: 100_000, refillPerSec: 100_000 }, peerStallMs }),
  );
  const roomId = makeRoomId(seed);
  const alice = await openPeer(server.url);
  alice.ws.send(encodeHello({ roomId, intent: 'create' }));
  await alice.waitFor((event) => event.kind === 'frame');

  const stalled = await openStalledPeer(server.url);
  stalled.write(maskedBinaryFrame(new Uint8Array(encodeHello({ roomId, intent: 'join' }))));
  await alice.waitFor(isFrame('PEER_JOINED'));
  for (let i = 0; i < FLOOD_FRAMES; i += 1) {
    alice.ws.send(relayFrame(i));
  }
  return { alice, stalled };
};

describe('file relay — slow-receiver flow control', () => {
  test('a receiver that falls behind gets every frame intact and in order', async () => {
    const { alice, stalled } = await floodStalledPeer(2, 30_000);
    try {
      await untilHeld(() => alice.ws.bufferedAmount);
      expect(alice.events.some((event) => event.kind === 'close')).toBe(false);

      const received: Buffer[] = [];
      let receivedBytes = 0;
      stalled.on('data', (data: Buffer) => {
        received.push(data);
        receivedBytes += data.byteLength;
      });
      stalled.resume();
      const expectedBytes = FLOOD_FRAMES * (4 + relayFrame(0).byteLength);
      await waitFor(() => (receivedBytes >= expectedBytes ? true : undefined), 10_000);

      const payloads = relayPayloads(Buffer.concat(received));
      expect(payloads).toHaveLength(FLOOD_FRAMES);
      const firstMismatch = payloads.findIndex(
        (payload, index) => Buffer.compare(payload, relayFrame(index)) !== 0,
      );
      expect(firstMismatch).toBe(-1);
      expect(alice.ws.readyState).toBe(WebSocket.OPEN);
    } finally {
      stalled.destroy();
      alice.close();
    }
  }, 20_000);

  test('a receiver that never reads again ends the pair at the stall deadline', async () => {
    const { alice, stalled } = await floodStalledPeer(3, 300);
    try {
      const aliceClose = await alice.waitFor((event) => event.kind === 'close', 5000);
      expect(aliceClose).toStrictEqual({
        kind: 'close',
        code: WS_CLOSE_INTERNAL,
        reason: 'peer_stalled',
      });

      expect(await readUntilClosed(stalled)).not.toContain('peer_stalled');
    } finally {
      stalled.destroy();
      alice.close();
    }
  }, 20_000);

  test('when neither side reads, the stall deadline ends both', async () => {
    const peerStallMs = 1000;
    const server = launch(
      testConfig({ relayBucket: { limit: 100_000, refillPerSec: 100_000 }, peerStallMs }),
    );
    const roomId = makeRoomId(5);
    const alice = await openStalledPeer(server.url);
    const bob = await openStalledPeer(server.url);
    try {
      await request(alice, encodeHello({ roomId, intent: 'create' }));
      await request(bob, encodeHello({ roomId, intent: 'join' }));
      const frame = encodeRelay({
        kind: RELAY_KIND_CHUNK,
        nonce: new Uint8Array(12),
        ciphertext: new Uint8Array(64),
      });
      const masked = maskedBinaryFrame(new Uint8Array(frame));
      const flood = Buffer.alloc(50_000 * masked.byteLength, masked);
      alice.write(flood);
      bob.write(flood);
      await Bun.sleep(3 * peerStallMs);

      await Promise.all([readUntilClosed(alice), readUntilClosed(bob)]);
      expect([alice.closed, bob.closed]).toStrictEqual([true, true]);
    } finally {
      alice.destroy();
      bob.destroy();
    }
  }, 20_000);

  test('a held sender is read again once its receiver disconnects', async () => {
    const { alice, stalled } = await floodStalledPeer(4, 30_000);
    try {
      await untilHeld(() => alice.ws.bufferedAmount);
      stalled.destroy();
      await alice.waitFor(isFrame('PEER_DISCONNECTED'), 5000);
      await waitFor(() => (alice.ws.bufferedAmount === 0 ? true : undefined), 5000);
      expect(alice.ws.readyState).toBe(WebSocket.OPEN);
    } finally {
      stalled.destroy();
      alice.close();
    }
  }, 20_000);

  test('UNSEEN_PEER_STALL_MS defaults to 120 s and rejects a non-positive value', async () => {
    await withEnv({ UNSEEN_PEER_STALL_MS: undefined }, () => {
      expect(loadConfig().peerStallMs).toBe(120_000);
    });
    await withEnv({ UNSEEN_PEER_STALL_MS: '0' }, () => {
      expect(() => loadConfig()).toThrow(/UNSEEN_PEER_STALL_MS/u);
    });
  });
});
