import { Signal } from '../state/signal.ts';
import { type Lang, readPreferences, writePreferences } from '../storage/preferences.ts';
import { type Dict, en } from './en.ts';
import { ru } from './ru.ts';

export type { Lang } from '../storage/preferences.ts';

const dicts: Record<Lang, Dict> = { en, ru };

type Nav = { readonly languages?: readonly string[]; readonly language?: string };

const collectLangSources = (nav: Nav): readonly string[] => {
  const out: string[] = [];
  const langs = nav.languages;
  if (Array.isArray(langs)) {
    for (const tag of langs) {
      if (typeof tag === 'string') {
        out.push(tag);
      }
    }
  }
  if (out.length === 0 && typeof nav.language === 'string') {
    out.push(nav.language);
  }
  return out;
};

const detectInitialLang = (): Lang => {
  const nav = (globalThis as { readonly navigator?: Nav }).navigator;
  if (nav === undefined) {
    return 'en';
  }
  for (const tag of collectLangSources(nav)) {
    if (tag.toLowerCase().startsWith('ru')) {
      return 'ru';
    }
  }
  return 'en';
};

export const lang = new Signal<Lang>(readPreferences().lang ?? detectInitialLang());

lang.subscribe(() => {
  writePreferences({ lang: lang.value });
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object';

const readField = (host: unknown, name: string): unknown => {
  if (!isRecord(host)) {
    return undefined;
  }
  return host[name];
};

const resolveByPath = (key: string): unknown => {
  let cursor: unknown = dicts[lang.value];
  for (const segment of key.split('.')) {
    cursor = readField(cursor, segment);
    if (cursor === undefined) {
      return undefined;
    }
  }
  return cursor;
};

export const t = (key: string, vars: Readonly<Record<string, string | number>> = {}): string => {
  const value = resolveByPath(key);
  if (typeof value !== 'string') {
    globalThis.console.warn(`Missing translation: ${lang.value}.${key}`);
    return key;
  }
  return value.replaceAll(/\{(?<name>\w+)\}/gu, (_, name: string) => String(vars[name] ?? ''));
};
