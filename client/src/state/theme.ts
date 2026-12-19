import { readPreferences, type Theme } from '../storage/preferences.ts';
import { Signal } from './signal.ts';

const SCHEMES = ['light', 'dark'] as const;

export const theme = new Signal<Theme>(readPreferences().theme ?? 'system');

const apply = (): void => {
  const { document } = globalThis;
  const { value } = theme;
  document.documentElement.style.colorScheme = value === 'system' ? '' : value;
  for (const scheme of SCHEMES) {
    const meta = document.querySelector<HTMLMetaElement>(`meta[data-scheme="${scheme}"]`);
    if (meta !== null) {
      const forced = value === scheme ? 'all' : 'not all';
      meta.media = value === 'system' ? `(prefers-color-scheme: ${scheme})` : forced;
    }
  }
};

export const isDark = (value: Theme): boolean =>
  value === 'system'
    ? globalThis.matchMedia('(prefers-color-scheme: dark)').matches
    : value === 'dark';

apply();
theme.subscribe(apply);
