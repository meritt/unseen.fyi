import { describe, expect, test } from 'bun:test';

import { follow } from '../src/threads/follow.ts';

describe('follow', () => {
  test('ends with the parent', () => {
    const parent = new AbortController();
    const own = follow(parent.signal);
    expect(own.signal.aborted).toBe(false);
    parent.abort();
    expect(own.signal.aborted).toBe(true);
  });

  test('ends on its own without ending the parent', () => {
    const parent = new AbortController();
    const own = follow(parent.signal);
    own.abort();
    expect(own.signal.aborted).toBe(true);
    expect(parent.signal.aborted).toBe(false);
  });

  test('is over from the start when the parent already is', () => {
    expect(follow(AbortSignal.abort()).signal.aborted).toBe(true);
  });
});
