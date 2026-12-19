const LANGS = ['en', 'ru'] as const;
export const THEMES = ['light', 'system', 'dark'] as const;

export type Lang = (typeof LANGS)[number];
export type Theme = (typeof THEMES)[number];

type Preferences = { readonly lang?: Lang | undefined; readonly theme?: Theme | undefined };

const KEY = 'c7XmK9-bN4q';

export const readPreferences = (): Preferences => {
  try {
    const saved = globalThis.localStorage.getItem(KEY)?.split(' ') ?? [];
    return {
      lang: LANGS.find((lang) => saved.includes(lang)),
      theme: THEMES.find((theme) => saved.includes(theme)),
    };
  } catch {
    // storage denied
    return {};
  }
};

export const writePreferences = (change: Preferences): void => {
  const { lang, theme } = { ...readPreferences(), ...change };
  try {
    globalThis.localStorage.setItem(
      KEY,
      [lang, theme].filter((value) => value !== undefined).join(' '),
    );
  } catch {
    // storage denied
  }
};
