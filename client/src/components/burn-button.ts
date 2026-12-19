import { html, LitElement } from 'lit';

import { lang, t } from '../i18n/lang.ts';
import { icon } from './icons.ts';

const ARM_TIMEOUT_MS = 3000;

export class BurnButton extends LitElement {
  static override properties = {
    _armed: { state: true },
  };

  declare _armed: boolean;

  #armTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  #subs?: AbortController;

  constructor() {
    super();
    this._armed = false;
  }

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
    this.#clearArmTimer();
  }

  #clearArmTimer(): void {
    if (this.#armTimer !== undefined) {
      globalThis.clearTimeout(this.#armTimer);
      this.#armTimer = undefined;
    }
  }

  readonly #onClick = (): void => {
    if (!this._armed) {
      this._armed = true;
      this.#armTimer = globalThis.setTimeout(() => {
        this._armed = false;
      }, ARM_TIMEOUT_MS);
      return;
    }
    this.#clearArmTimer();
    this._armed = false;
    this.dispatchEvent(new CustomEvent('burn-confirmed', { bubbles: true, composed: true }));
  };

  override render(): unknown {
    const classes = this._armed ? 'burn-button burn-button--armed' : 'burn-button';
    const armedLabel = t('panic.confirm');
    const fullLabel = t('header.burn');
    const shortLabel = t('header.burnShort');
    return html`
      <button
        type="button"
        class=${classes}
        data-testid="burn-button"
        aria-label=${this._armed ? armedLabel : fullLabel}
        aria-pressed=${this._armed ? 'true' : 'false'}
        @click=${this.#onClick}
      >
        ${icon('flame')}
        ${
          this._armed
            ? html`<span>${armedLabel}</span>`
            : html`<span class="burn-button__label burn-button__label--full">${fullLabel}</span>
                <span class="burn-button__label burn-button__label--short">${shortLabel}</span>`
        }
      </button>
    `;
  }
}

customElements.define('burn-button', BurnButton);
