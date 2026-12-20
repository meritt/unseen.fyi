import { describe, expect, test } from 'bun:test';

import { base64urlDecode, base64urlEncode, hexDecode, hexEncode } from '../src/crypto/encoding.ts';

describe('hex codec', () => {
  test('round-trips 32-byte buffers', () => {
    const raw = new Uint8Array(32);
    for (let i = 0; i < raw.length; i += 1) {
      raw[i] = i * 7 + 3;
    }
    expect(hexDecode(hexEncode(raw))).toStrictEqual(raw);
  });

  test('matches the canonical lowercase form', () => {
    expect(hexEncode(new Uint8Array([0xde, 0xad, 0xbe, 0xef]))).toBe('deadbeef');
    expect(hexDecode('deadbeef')).toStrictEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  });

  test('rejects odd-length and non-hex input', () => {
    expect(() => hexDecode('abc')).toThrow(SyntaxError);
    expect(() => hexDecode('zz')).toThrow(SyntaxError);
  });
});

describe('base64url codec', () => {
  test('round-trips arbitrary byte sequences', () => {
    for (const length of [0, 1, 16, 31, 32, 64, 100]) {
      const raw = new Uint8Array(length);
      crypto.getRandomValues(raw);
      expect(base64urlDecode(base64urlEncode(raw))).toStrictEqual(raw);
    }
  });

  test('produces 43 unpadded chars for 32 bytes', () => {
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    const encoded = base64urlEncode(raw);
    expect(encoded).toHaveLength(43);
    expect(encoded).not.toContain('=');
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
  });

  test('matches a known fixture', () => {
    const raw = new Uint8Array([0xff, 0xfb, 0xef]);
    expect(base64urlEncode(raw)).toBe('__vv');
    expect(base64urlDecode('__vv')).toStrictEqual(raw);
  });
});
