import type { Bytes } from '../crypto/encoding.ts';

const REKEY_PUBKEY_LENGTH = 32;

export const decodeModeUpgradedPayload = (payload: Bytes): boolean => payload.length === 0;

export const decodeRekeyPubkeyPayload = (payload: Bytes): Bytes | undefined =>
  payload.length === REKEY_PUBKEY_LENGTH ? new Uint8Array(payload) : undefined;

export const decodeRekeyDonePayload = (payload: Bytes): boolean => payload.length === 0;
