import { describe, expect, test } from 'bun:test';

import { aesGcmEncrypt, importAesGcmKey } from '@unseen/shared/crypto/aesgcm.ts';
import type { SessionMaterial } from '@unseen/shared/crypto/derive-session-key.ts';
import type { Bytes } from '@unseen/shared/crypto/encoding.ts';
import { generateEphemeralKeyPair } from '@unseen/shared/crypto/x25519.ts';
import { AAD_HANDSHAKE, AAD_HANDSHAKE_COMMIT } from '@unseen/shared/hkdf-infos.ts';

import { createHandshake, type Handshake, type SealedFrame } from '../src/domain/handshake.ts';

const SAS_ANCHOR: Bytes = new Uint8Array(32).fill(7);

const importHandshakeKey = async (): Promise<CryptoKey> =>
  await importAesGcmKey(new Uint8Array(32).fill(3), 'non-extractable');

const digest = async (bytes: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

type Side = { readonly handshake: Handshake; readonly sent: SealedFrame[] };

const createSide = async (): Promise<Side> => {
  const sent: SealedFrame[] = [];
  const handshake = createHandshake({
    handshakeKey: await importHandshakeKey(),
    sasAnchor: SAS_ANCHOR,
    send: (frame) => {
      sent.push(frame);
    },
  });
  return { handshake, sent };
};

const frameAt = (side: Side, index: number): SealedFrame => {
  const frame = side.sent[index];
  if (frame === undefined) {
    throw new Error(`no frame ${String(index)}`);
  }
  return frame;
};

const deliver = async (
  from: Side,
  to: Side,
  index: number,
): Promise<SessionMaterial | undefined> => {
  const { nonce, ciphertext } = frameAt(from, index);
  return await to.handshake.receive(nonce, ciphertext);
};

const seal = async (aad: Bytes, plaintext: Bytes): Promise<SealedFrame> => {
  const nonce: Bytes = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await aesGcmEncrypt({
    key: await importHandshakeKey(),
    nonce,
    aad,
    plaintext,
  });
  return { nonce, ciphertext };
};

describe('handshake', () => {
  test('both sides derive the same SAS and opposite roles', async () => {
    const alice = await createSide();
    const bob = await createSide();
    await Promise.all([alice.handshake.start(), bob.handshake.start()]);
    expect(await deliver(alice, bob, 0)).toBeUndefined();
    expect(await deliver(bob, alice, 0)).toBeUndefined();
    const bobMaterial = await deliver(alice, bob, 1);
    const aliceMaterial = await deliver(bob, alice, 1);
    expect(aliceMaterial?.sasBytes).toHaveLength(5);
    expect(aliceMaterial?.sasBytes).toStrictEqual(bobMaterial?.sasBytes);
    expect(new Set([aliceMaterial?.role, bobMaterial?.role])).toStrictEqual(
      new Set(['initiator', 'joiner']),
    );
  });

  test('a side that has not started yet sends its commitment before its key', async () => {
    const alice = await createSide();
    const bob = await createSide();
    await alice.handshake.start();
    await deliver(alice, bob, 0);
    expect(bob.sent).toHaveLength(2);
    expect(await deliver(bob, alice, 0)).toBeUndefined();
    expect(await deliver(bob, alice, 1)).toBeDefined();
  });

  test('the key stays unsent until the peer commitment arrives', async () => {
    const alice = await createSide();
    const bob = await createSide();
    await Promise.all([alice.handshake.start(), alice.handshake.start(), bob.handshake.start()]);
    expect(alice.sent).toHaveLength(1);
    await deliver(bob, alice, 0);
    expect(alice.sent).toHaveLength(2);
  });

  test('a key sent in place of the commitment is rejected and answered with nothing', async () => {
    const alice = await createSide();
    const { publicKeyRaw } = await generateEphemeralKeyPair();
    const { nonce, ciphertext } = await seal(AAD_HANDSHAKE, publicKeyRaw);
    await alice.handshake.start();
    await expect(alice.handshake.receive(nonce, ciphertext)).rejects.toThrow();
    expect(alice.sent).toHaveLength(1);
  });

  test('a key that differs from the commitment is rejected', async () => {
    const alice = await createSide();
    const committed = await generateEphemeralKeyPair();
    const swapped = await generateEphemeralKeyPair();
    const commitment = await seal(AAD_HANDSHAKE_COMMIT, await digest(committed.publicKeyRaw));
    const key = await seal(AAD_HANDSHAKE, swapped.publicKeyRaw);
    await alice.handshake.receive(commitment.nonce, commitment.ciphertext);
    await expect(alice.handshake.receive(key.nonce, key.ciphertext)).rejects.toThrow(
      'handshake_commitment_mismatch',
    );
  });

  test('own frames reflected back are rejected', async () => {
    const alice = await createSide();
    await alice.handshake.start();
    await deliver(alice, alice, 0);
    await expect(deliver(alice, alice, 1)).rejects.toThrow('peer public key equals own public key');
  });
});
