import { html, LitElement } from 'lit';

import { lang, t } from '../i18n/lang.ts';
import { revealFrom } from '../lifecycle/view-transitions.ts';
import { isDark, theme } from '../state/theme.ts';
import { type Theme, THEMES, writePreferences } from '../storage/preferences.ts';
import { icon } from './icons.ts';

const ICONS = { light: 'sun', system: 'screen', dark: 'moon' } as const;

export class ThemeToggle extends LitElement {
  #subs?: AbortController;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#subs = new AbortController();
    const { signal } = this.#subs;
    lang.subscribe(() => this.requestUpdate(), { signal });
    theme.subscribe(() => this.requestUpdate(), { signal });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#subs?.abort();
  }

  // saved before the transition, which may never get to run its update
  #pick(next: Theme, event: Event): void {
    writePreferences({ theme: next });
    const update = (): void => {
      theme.value = next;
    };
    const option = event.currentTarget instanceof Element ? event.currentTarget : this;
    if (isDark(theme.value) === isDark(next)) {
      update();
    } else {
      revealFrom(option.parentElement ?? option, update);
    }
  }

  override render(): unknown {
    return html`
      <div class="theme-toggle" role="radiogroup" aria-label=${t('themeToggle.label')}>
        ${THEMES.map((option) => {
          const name = t(`themeToggle.${option}`);
          return html`
            <label class="icon-button theme-toggle__option" data-tooltip=${name}>
              <input
                class="sr-only"
                type="radio"
                name="theme"
                autocomplete="off"
                data-testid="theme-${option}"
                aria-label=${name}
                .checked=${theme.value === option}
                @change=${(event: Event): void => this.#pick(option, event)}
              />
              ${icon(ICONS[option])}
            </label>
          `;
        })}
      </div>
    `;
  }
}

customElements.define('theme-toggle', ThemeToggle);
