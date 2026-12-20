import { aesGcmDecrypt, aesGcmEncrypt } from '@unseen/shared/crypto/aesgcm.ts';
import {
  deriveSessionMaterial,
  type SessionMaterial,
} from '@unseen/shared/crypto/derive-session-key.ts';
import type { Bytes } from '@unseen/shared/crypto/encoding.ts';
import {
  bytesEqual,
  deriveSharedSecret,
  type EphemeralKeyPair,
  generateEphemeralKeyPair,
  importPeerPublicKey,
} from '@unseen/shared/crypto/x25519.ts';
import { AAD_HANDSHAKE, AAD_HANDSHAKE_COMMIT } from '@unseen/shared/hkdf-infos.ts';

const HANDSHAKE_NONCE_LENGTH = 12;

export type SealedFrame = { readonly nonce: Bytes; readonly ciphertext: Bytes };

export type Handshake = {
  readonly start: () => Promise<void>;
  readonly receive: (nonce: Bytes, ciphertext: Bytes) => Promise<SessionMaterial | undefined>;
};

const commitmentTo = async (publicKeyRaw: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', publicKeyRaw));

export const createHandshake = ({
  handshakeKey,
  sasAnchor,
  send,
}: {
  readonly handshakeKey: CryptoKey;
  readonly sasAnchor: Bytes;
  readonly send: (frame: SealedFrame) => void;
}): Handshake => {
  let committed: Promise<EphemeralKeyPair> | undefined;
  let peerCommitment: Bytes | undefined;

  const seal = async (aad: Bytes, plaintext: Bytes): Promise<SealedFrame> => {
    const nonce: Bytes = crypto.getRandomValues(new Uint8Array(HANDSHAKE_NONCE_LENGTH));
    const ciphertext = await aesGcmEncrypt({ key: handshakeKey, nonce, aad, plaintext });
    return { nonce, ciphertext };
  };

  const commit = async (): Promise<EphemeralKeyPair> => {
    const pair = await generateEphemeralKeyPair();
    send(await seal(AAD_HANDSHAKE_COMMIT, await commitmentTo(pair.publicKeyRaw)));
    return pair;
  };

  const ensureCommitted = async (): Promise<EphemeralKeyPair> => {
    committed ??= commit();
    return await committed;
  };

  const receive = async (nonce: Bytes, ciphertext: Bytes): Promise<SessionMaterial | undefined> => {
    const pair = await ensureCommitted();
    if (peerCommitment === undefined) {
      peerCommitment = await aesGcmDecrypt({
        key: handshakeKey,
        nonce,
        aad: AAD_HANDSHAKE_COMMIT,
        ciphertext,
      });
      send(await seal(AAD_HANDSHAKE, pair.publicKeyRaw));
      return undefined;
    }
    const peerPubKeyRaw = await aesGcmDecrypt({
      key: handshakeKey,
      nonce,
      aad: AAD_HANDSHAKE,
      ciphertext,
    });
    if (!bytesEqual(await commitmentTo(peerPubKeyRaw), peerCommitment)) {
      throw new Error('handshake_commitment_mismatch');
    }
    const peerKey = await importPeerPublicKey(peerPubKeyRaw);
    return await deriveSessionMaterial({
      sharedSecret: await deriveSharedSecret(pair.privateKey, peerKey),
      myPubKeyRaw: pair.publicKeyRaw,
      peerPubKeyRaw,
      sasAnchor,
      extractability: 'extractable',
    });
  };

  return {
    start: async (): Promise<void> => {
      await ensureCommitted();
    },
    receive,
  };
};
