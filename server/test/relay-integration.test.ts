import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { type Bytes, hexEncode } from '@unseen/shared/crypto/encoding.ts';
import {
  decodeServerFrame,
  encodeHandshake,
  encodeHello,
  encodeRelay,
} from '@unseen/shared/wire/codec.ts';
import { RELAY_KIND_CHUNK, RELAY_KIND_MSG } from '@unseen/shared/wire/file-frame.ts';

import { type StartedServer, startServer } from '../src/server.ts';
import {
  isFrame,
  openPeer,
  type Peer,
  RELAXED_IP_LIMITS,
  type ServerEvent,
  testConfig,
} from './_helpers/harness.ts';

let started: StartedServer;

beforeAll(() => {
  started = startServer(testConfig({ ipLimits: RELAXED_IP_LIMITS, gracePeriodMs: 90_000 }));
});

afterAll(async () => {
  await started.stop();
});

const openClient = async (): Promise<Peer> => await openPeer(started.url);

const makeRoomId = (seed: number): Bytes => {
  const id = new Uint8Array(16);
  for (let i = 0; i < id.length; i += 1) {
    id[i] = (seed + i * 7) & 0xff;
  }
  return id;
};

const expectFrame = (event: ServerEvent): ArrayBuffer => {
  if (event.kind !== 'frame') {
    throw new Error(`expected frame, got ${event.kind}`);
  }
  return event.data;
};

const expectClose = (event: ServerEvent): { code: number; reason: string } => {
  if (event.kind !== 'close') {
    throw new Error(`expected close, got ${event.kind}`);
  }
  return { code: event.code, reason: event.reason };
};

describe('relay happy path', () => {
  test('two clients exchange HANDSHAKE and RELAY byte-identical via opaque forward', async () => {
    const roomId = makeRoomId(1);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    const aliceAck = expectFrame(await alice.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(aliceAck)).toStrictEqual({ type: 'ACK', role: 'initiator' });

    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    const bobAck = expectFrame(await bob.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(bobAck)).toStrictEqual({ type: 'ACK', role: 'joiner' });

    const alicePeerJoinedRaw = await alice.waitFor(
      (event) => event.kind === 'frame' && event.data !== aliceAck,
    );
    expect(decodeServerFrame(expectFrame(alicePeerJoinedRaw))).toStrictEqual({
      type: 'PEER_JOINED',
    });

    const nonce = new Uint8Array(12);
    nonce[0] = 0x01;
    nonce[1] = 0x01;
    const ciphertext = new Uint8Array(48);
    crypto.getRandomValues(ciphertext);
    const aliceHandshake = encodeHandshake(nonce, ciphertext);

    alice.ws.send(aliceHandshake);
    const bobHandshakeBuf = expectFrame(
      await bob.waitFor(
        (event) =>
          event.kind === 'frame' &&
          event.data.byteLength === aliceHandshake.byteLength &&
          new Uint8Array(event.data)[0] === 0x04,
      ),
    );
    expect(hexEncode(new Uint8Array(bobHandshakeBuf))).toBe(
      hexEncode(new Uint8Array(aliceHandshake)),
    );

    const relayBody = new Uint8Array(64);
    crypto.getRandomValues(relayBody);
    const aliceRelay = encodeRelay({ kind: RELAY_KIND_MSG, nonce, ciphertext: relayBody });
    alice.ws.send(aliceRelay);

    const bobRelayBuf = expectFrame(
      await bob.waitFor(
        (event) =>
          event.kind === 'frame' &&
          event.data.byteLength === aliceRelay.byteLength &&
          new Uint8Array(event.data)[0] === 0x05,
      ),
    );
    expect(hexEncode(new Uint8Array(bobRelayBuf))).toBe(hexEncode(new Uint8Array(aliceRelay)));

    alice.close();
    bob.close();
  });

  test('RELAY kind=0x01 chunk frame forwards byte-identical (v2 wire opaque-forward)', async () => {
    const roomId = makeRoomId(6);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');

    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    const bobAck = expectFrame(await bob.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(bobAck)).toStrictEqual({ type: 'ACK', role: 'joiner' });
    await alice.waitFor((event) => event.kind === 'frame' && event.data !== bobAck);

    const nonce = new Uint8Array(12);
    crypto.getRandomValues(nonce);
    const chunkCiphertext = new Uint8Array(256);
    crypto.getRandomValues(chunkCiphertext);

    const aliceChunk = encodeRelay({
      kind: RELAY_KIND_CHUNK,
      nonce,
      ciphertext: chunkCiphertext,
    });
    expect(new Uint8Array(aliceChunk)[1]).toBe(RELAY_KIND_CHUNK);

    alice.ws.send(aliceChunk);
    const bobChunkBuf = expectFrame(
      await bob.waitFor(
        (event) =>
          event.kind === 'frame' &&
          event.data.byteLength === aliceChunk.byteLength &&
          new Uint8Array(event.data)[0] === 0x05,
      ),
    );

    expect(hexEncode(new Uint8Array(bobChunkBuf))).toBe(hexEncode(new Uint8Array(aliceChunk)));
    const decoded = decodeServerFrame(bobChunkBuf);
    expect(decoded?.type).toBe('RELAY');
    if (decoded?.type === 'RELAY') {
      expect(decoded.kind).toBe(RELAY_KIND_CHUNK);
      expect(hexEncode(decoded.nonce)).toBe(hexEncode(nonce));
      expect(hexEncode(decoded.ciphertext)).toBe(hexEncode(chunkCiphertext));
    }

    alice.close();
    bob.close();
  });

  test('third client joining a paired room receives ROOM_FULL', async () => {
    const roomId = makeRoomId(2);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');

    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    await bob.waitFor((event) => event.kind === 'frame');

    const charlie = await openClient();
    charlie.ws.send(encodeHello({ roomId, intent: 'join' }));
    const charlieAck = expectFrame(await charlie.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(charlieAck)).toStrictEqual({ type: 'ERROR', code: 'ROOM_FULL' });

    const closed = expectClose(await charlie.waitFor((event) => event.kind === 'close'));
    expect(closed.code).toBe(1008);

    alice.close();
    bob.close();
    charlie.close();
  });

  test('intent=create on an existing room receives ROOM_ALREADY_EXISTS', async () => {
    const roomId = makeRoomId(3);
    const alice = await openClient();
    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');

    const intruder = await openClient();
    intruder.ws.send(encodeHello({ roomId, intent: 'create' }));
    const ack = expectFrame(await intruder.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(ack)).toStrictEqual({ type: 'ERROR', code: 'ROOM_ALREADY_EXISTS' });

    alice.close();
    intruder.close();
  });

  test('intent=join on an unknown room receives ROOM_NOT_FOUND', async () => {
    const roomId = makeRoomId(4);
    const lone = await openClient();
    lone.ws.send(encodeHello({ roomId, intent: 'join' }));
    const ack = expectFrame(await lone.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(ack)).toStrictEqual({ type: 'ERROR', code: 'ROOM_NOT_FOUND' });
    lone.close();
  });

  test('HALF_OPEN grace rejects intent=join from a stranger (slot is reserved for the original peer)', async () => {
    const roomId = makeRoomId(6);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');

    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    await bob.waitFor((event) => event.kind === 'frame');
    await alice.waitFor((event) => event.kind === 'frame');

    bob.close();
    await alice.waitFor((event) => event.kind === 'frame');

    const bob2 = await openClient();
    bob2.ws.send(encodeHello({ roomId, intent: 'join' }));
    const bob2Ack = expectFrame(await bob2.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(bob2Ack)).toStrictEqual({ type: 'ERROR', code: 'ROOM_FULL' });

    await Bun.sleep(200);
    expect(alice.events.filter((e) => e.kind === 'frame')).toHaveLength(3);

    alice.close();
    bob2.close();
  });

  test('HALF_OPEN survivor sending an in-flight RELAY is not closed; room stays resumable', async () => {
    const roomId = makeRoomId(9);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');
    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    await bob.waitFor((event) => event.kind === 'frame');
    await alice.waitFor((event) => event.kind === 'frame');

    bob.close();
    await alice.waitFor((event) => event.kind === 'frame');

    const nonce = new Uint8Array(12);
    nonce[0] = 0x01;
    const relayBody = new Uint8Array(64);
    crypto.getRandomValues(relayBody);
    alice.ws.send(encodeRelay({ kind: RELAY_KIND_MSG, nonce, ciphertext: relayBody }));

    await Bun.sleep(150);
    expect(alice.events.some((e) => e.kind === 'close')).toBe(false);

    const bobResume = await openClient();
    bobResume.ws.send(encodeHello({ roomId, intent: 'resume' }));
    const ack = expectFrame(await bobResume.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(ack)).toStrictEqual({ type: 'ACK', role: 'joiner' });

    alice.close();
    bobResume.close();
  });

  test('HALF_OPEN survivor sending a stray in-flight HANDSHAKE is not closed; room stays resumable', async () => {
    const roomId = makeRoomId(11);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor(isFrame('ACK'));
    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    await bob.waitFor(isFrame('ACK'));
    await alice.waitFor(isFrame('PEER_JOINED'));

    const hsNonce = new Uint8Array(12);
    const hsCipher = new Uint8Array(48);
    crypto.getRandomValues(hsCipher);
    alice.ws.send(encodeHandshake(hsNonce, hsCipher));
    await bob.waitFor((event) => event.kind === 'frame' && new Uint8Array(event.data)[0] === 0x04);

    bob.close();
    const disconnected = await alice.waitFor(isFrame('PEER_DISCONNECTED'));
    expect(decodeServerFrame(expectFrame(disconnected))).toStrictEqual({
      type: 'PEER_DISCONNECTED',
      graceMs: 90_000,
    });
    await Bun.sleep(30);

    const strayCipher = new Uint8Array(48);
    crypto.getRandomValues(strayCipher);
    alice.ws.send(encodeHandshake(hsNonce, strayCipher));

    await Bun.sleep(150);
    expect(alice.events.some((e) => e.kind === 'close')).toBe(false);

    const bobResume = await openClient();
    bobResume.ws.send(encodeHello({ roomId, intent: 'resume' }));
    const ack = expectFrame(await bobResume.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(ack)).toStrictEqual({ type: 'ACK', role: 'joiner' });

    alice.close();
    bobResume.close();
  });

  test('HALF_OPEN grace allows intent=resume from the original peer (legitimate F5 / network blip)', async () => {
    const roomId = makeRoomId(7);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    await alice.waitFor((event) => event.kind === 'frame');
    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    await bob.waitFor((event) => event.kind === 'frame');
    await alice.waitFor((event) => event.kind === 'frame');

    bob.close();
    await alice.waitFor((event) => event.kind === 'frame');

    const bobResume = await openClient();
    bobResume.ws.send(encodeHello({ roomId, intent: 'resume' }));
    const ack = expectFrame(await bobResume.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(ack)).toStrictEqual({ type: 'ACK', role: 'joiner' });

    alice.close();
    bobResume.close();
  });

  test('server is mode-agnostic: HELLO carries no mode byte; MODE_MISMATCH is not emitted', async () => {
    const roomId = makeRoomId(5);
    const alice = await openClient();
    const bob = await openClient();

    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    const aliceAck = expectFrame(await alice.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(aliceAck)).toStrictEqual({ type: 'ACK', role: 'initiator' });

    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    const bobAck = expectFrame(await bob.waitFor((event) => event.kind === 'frame'));
    expect(decodeServerFrame(bobAck)).toStrictEqual({ type: 'ACK', role: 'joiner' });

    const alicePeerJoined = expectFrame(
      await alice.waitFor((event) => event.kind === 'frame' && event.data !== aliceAck),
    );
    expect(decodeServerFrame(alicePeerJoined)).toStrictEqual({ type: 'PEER_JOINED' });

    alice.close();
    bob.close();
  });
});

describe('handshake hardening', () => {
  const pair = async (roomId: Bytes): Promise<{ alice: Peer; bob: Peer }> => {
    const alice = await openClient();
    const bob = await openClient();
    alice.ws.send(encodeHello({ roomId, intent: 'create' }));
    const aliceAck = expectFrame(await alice.waitFor((event) => event.kind === 'frame'));
    bob.ws.send(encodeHello({ roomId, intent: 'join' }));
    await bob.waitFor((event) => event.kind === 'frame');
    await alice.waitFor((event) => event.kind === 'frame' && event.data !== aliceAck);
    return { alice, bob };
  };

  test('HANDSHAKE frame of the wrong length is rejected with INVALID_PAYLOAD', async () => {
    const roomId = makeRoomId(20);
    const { alice, bob } = await pair(roomId);

    const malformed = new Uint8Array(10);
    malformed[0] = 0x04;
    alice.ws.send(malformed);

    const err = expectFrame(
      await alice.waitFor(
        (event) => event.kind === 'frame' && new Uint8Array(event.data)[0] === 0x08,
      ),
    );
    expect(decodeServerFrame(err)).toStrictEqual({ type: 'ERROR', code: 'INVALID_PAYLOAD' });
    await alice.waitFor((event) => event.kind === 'close');

    alice.close();
    bob.close();
  });

  test('two HANDSHAKE frames per connection are forwarded, a third is rejected with BAD_STATE', async () => {
    const roomId = makeRoomId(21);
    const { alice, bob } = await pair(roomId);

    const nonce = new Uint8Array(12);
    nonce[0] = 0x01;
    const ciphertext = new Uint8Array(48);
    crypto.getRandomValues(ciphertext);
    const handshake = encodeHandshake(nonce, ciphertext);

    const isHandshake =
      (frame: ArrayBuffer) =>
      (event: ServerEvent): boolean =>
        event.kind === 'frame' &&
        hexEncode(new Uint8Array(event.data)) === hexEncode(new Uint8Array(frame));
    const second = encodeHandshake(nonce, crypto.getRandomValues(new Uint8Array(48)));

    alice.ws.send(handshake);
    await bob.waitFor(isHandshake(handshake));
    alice.ws.send(second);
    await bob.waitFor(isHandshake(second));

    alice.ws.send(handshake);
    const err = expectFrame(
      await alice.waitFor(
        (event) => event.kind === 'frame' && new Uint8Array(event.data)[0] === 0x08,
      ),
    );
    expect(decodeServerFrame(err)).toStrictEqual({ type: 'ERROR', code: 'BAD_STATE' });

    alice.close();
    bob.close();
  });
});
