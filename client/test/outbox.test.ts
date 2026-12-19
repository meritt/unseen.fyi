import { describe, expect, test } from 'bun:test';

import { BUFFER_THRESHOLD_BYTES, MAX_WIRE_BYTES } from '@unseen/shared/limits.ts';

import { createOutbox, OUTBOX_MAX, type TextEnvelope } from '../src/domain/outbox.ts';

const text = (body: string): TextEnvelope => ({
  kind: 'msg',
  body,
  t: '2026-12-19T00:00:00.000Z',
});

const filled = (count: number): ReturnType<typeof createOutbox> => {
  const outbox = createOutbox(0);
  for (let i = 1; i <= count; i += 1) {
    outbox.add(text(String(i)));
  }
  return outbox;
};

const bodies = (settled: ReturnType<ReturnType<typeof createOutbox>['settle']>): string[] =>
  settled?.undelivered.map((entry) => entry.body) ?? [];

describe('outbox', () => {
  test('keeps only the texts the peer has not received, in order', () => {
    const settled = filled(5).settle(3);
    expect(bodies(settled)).toStrictEqual(['4', '5']);
    expect(settled?.lost).toBe(false);
  });

  test('nothing is left when the peer received everything', () => {
    const settled = filled(3).settle(3);
    expect(bodies(settled)).toStrictEqual([]);
    expect(settled?.lost).toBe(false);
  });

  test('a disconnect in the middle of a resend keeps the rest', () => {
    const outbox = filled(5);
    outbox.settle(2);
    expect(bodies(outbox.settle(4))).toStrictEqual(['5']);
    expect(outbox.total()).toBe(5);
  });

  test('texts sent after a resend continue the same count', () => {
    const outbox = filled(2);
    outbox.settle(1);
    outbox.add(text('3'));
    expect(outbox.total()).toBe(3);
    expect(bodies(outbox.settle(2))).toStrictEqual(['3']);
  });

  test('a reloaded sender reports the loss once and continues from the peer count', () => {
    const outbox = createOutbox(7);
    const first = outbox.settle(5);
    expect(first?.lost).toBe(true);
    expect(bodies(first)).toStrictEqual([]);
    expect(outbox.total()).toBe(5);
    expect(outbox.settle(5)?.lost).toBe(false);
  });

  test('a count above what was sent is refused', () => {
    expect(filled(2).settle(3)).toBeUndefined();
  });

  test('is bounded: the oldest text is dropped and reported as lost when it was needed', () => {
    const outbox = filled(OUTBOX_MAX + 1);
    expect(outbox.total()).toBe(OUTBOX_MAX + 1);
    const settled = outbox.settle(0);
    expect(settled?.lost).toBe(true);
    expect(settled?.undelivered).toHaveLength(OUTBOX_MAX);
    expect(settled?.undelivered[0]?.body).toBe('2');
  });

  test('a full outbox fits into the socket buffer of one resend', () => {
    expect(OUTBOX_MAX * MAX_WIRE_BYTES).toBeLessThanOrEqual(BUFFER_THRESHOLD_BYTES);
  });
});
