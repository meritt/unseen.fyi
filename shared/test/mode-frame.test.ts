import { describe, expect, test } from 'bun:test';

import {
  aadFor,
  isRelayKind,
  RELAY_KIND_CHUNK,
  RELAY_KIND_MODE_UPGRADED,
  RELAY_KIND_MSG,
  RELAY_KIND_REKEY_ACK,
  RELAY_KIND_REKEY_DONE,
  RELAY_KIND_REKEY_INIT,
} from '../src/wire/file-frame.ts';
import {
  decodeModeUpgradedPayload,
  decodeRekeyDonePayload,
  decodeRekeyPubkeyPayload,
} from '../src/wire/mode-frame.ts';

describe('mode-frame kind byte constants', () => {
  test('all six kinds have distinct byte values in expected ranges', () => {
    const bytes = [
      RELAY_KIND_MSG,
      RELAY_KIND_CHUNK,
      RELAY_KIND_MODE_UPGRADED,
      RELAY_KIND_REKEY_INIT,
      RELAY_KIND_REKEY_ACK,
      RELAY_KIND_REKEY_DONE,
    ];
    expect(bytes).toStrictEqual([0x00, 0x01, 0x10, 0x11, 0x12, 0x13]);
    expect(new Set(bytes).size).toBe(bytes.length);
  });

  test('isRelayKind accepts all six and rejects gaps', () => {
    expect(isRelayKind(0x00)).toBe(true);
    expect(isRelayKind(0x01)).toBe(true);
    expect(isRelayKind(0x10)).toBe(true);
    expect(isRelayKind(0x11)).toBe(true);
    expect(isRelayKind(0x12)).toBe(true);
    expect(isRelayKind(0x13)).toBe(true);
    expect(isRelayKind(0x02)).toBe(false);
    expect(isRelayKind(0x0f)).toBe(false);
    expect(isRelayKind(0x14)).toBe(false);
    expect(isRelayKind(0xff)).toBe(false);
  });

  test('aadFor binds the kind byte after `unseen:v1:` prefix', () => {
    const aadInit = aadFor(RELAY_KIND_REKEY_INIT);
    expect(aadInit.byteLength).toBe(11);
    expect(new TextDecoder().decode(aadInit.slice(0, 10))).toBe('unseen:v1:');
    expect(aadInit[10]).toBe(0x11);

    const aadDone = aadFor(RELAY_KIND_REKEY_DONE);
    expect(aadDone[10]).toBe(0x13);
  });
});

describe('mode-frame payload codecs', () => {
  test('mode_upgraded accepts only an empty payload', () => {
    expect(decodeModeUpgradedPayload(new Uint8Array(0))).toBe(true);
    expect(decodeModeUpgradedPayload(new Uint8Array(1))).toBe(false);
  });

  test('a rekey pubkey is returned as a copy of the payload', () => {
    const payload = crypto.getRandomValues(new Uint8Array(32));
    const pub = decodeRekeyPubkeyPayload(payload);
    expect(pub).toStrictEqual(payload);
    expect(pub).not.toBe(payload);
  });

  test('decodeRekeyPubkeyPayload rejects wrong length', () => {
    expect(decodeRekeyPubkeyPayload(new Uint8Array(0))).toBeUndefined();
    expect(decodeRekeyPubkeyPayload(new Uint8Array(31))).toBeUndefined();
    expect(decodeRekeyPubkeyPayload(new Uint8Array(33))).toBeUndefined();
    expect(decodeRekeyPubkeyPayload(new Uint8Array(64))).toBeUndefined();
  });

  test('rekey_done accepts only an empty payload', () => {
    expect(decodeRekeyDonePayload(new Uint8Array(0))).toBe(true);
    expect(decodeRekeyDonePayload(new Uint8Array(1))).toBe(false);
  });
});
