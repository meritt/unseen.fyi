import { html, LitElement } from 'lit';

import { lang, t } from '../i18n/lang.ts';
import { icon } from './icons.ts';

export class UpgradeButton extends LitElement {
  #subs?: AbortController;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#subs = new AbortController();
    const { signal } = this.#subs;
    lang.subscribe(() => this.requestUpdate(), { signal });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#subs?.abort();
  }

  readonly #onClick = (): void => {
    this.dispatchEvent(new CustomEvent('upgrade-requested', { bubbles: true, composed: true }));
  };

  override render(): unknown {
    return html`
      <button
        type="button"
        class="button button--quiet"
        data-testid="upgrade-button"
        aria-label=${t('chat.upgrade.button')}
        @click=${this.#onClick}
      >
        ${icon('shield')}
        <span class="upgrade-button__label">${t('chat.upgrade.button')}</span>
      </button>
    `;
  }
}

customElements.define('upgrade-button', UpgradeButton);
