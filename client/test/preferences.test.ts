import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { readPreferences, writePreferences } from '../src/storage/preferences.ts';

const KEY = 'c7XmK9-bN4q';

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let saved: Map<string, string>;

const install = (storage: () => unknown): void => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: storage });
};

beforeEach(() => {
  saved = new Map();
  install(() => ({
    getItem: (key: string): string | null => saved.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      saved.set(key, value);
    },
  }));
});

afterEach(() => {
  if (original === undefined) {
    Reflect.deleteProperty(globalThis, 'localStorage');
  } else {
    Object.defineProperty(globalThis, 'localStorage', original);
  }
});

describe('preferences', () => {
  test('changing one preference keeps the other, in a single entry', () => {
    writePreferences({ lang: 'ru' });
    writePreferences({ theme: 'dark' });
    expect(readPreferences()).toStrictEqual({ lang: 'ru', theme: 'dark' });
    writePreferences({ lang: 'en' });
    expect(readPreferences()).toStrictEqual({ lang: 'en', theme: 'dark' });
    expect([...saved.keys()]).toStrictEqual([KEY]);
  });

  test('a theme chosen alone does not pin the language', () => {
    writePreferences({ theme: 'light' });
    expect(readPreferences()).toStrictEqual({ lang: undefined, theme: 'light' });
  });

  test.each(['', 'fr', 'RU', 'darker', '{"theme":"dark"}', 'ru,dark'])(
    'ignores the unknown value "%s"',
    (value) => {
      saved.set(KEY, value);
      expect(readPreferences()).toStrictEqual({ lang: undefined, theme: undefined });
    },
  );

  test('an unknown word does not survive the next write', () => {
    saved.set(KEY, 'ru secret');
    writePreferences({ theme: 'dark' });
    expect(saved.get(KEY)).toBe('ru dark');
  });

  test('denied storage means no preferences and no error', () => {
    install(() => {
      throw new Error('denied');
    });
    writePreferences({ theme: 'dark' });
    expect(readPreferences()).toStrictEqual({});
  });
});
