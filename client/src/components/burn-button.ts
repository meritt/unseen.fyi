import { html, LitElement, nothing, type TemplateResult } from 'lit';

import { lang, t } from '../i18n/lang.ts';
import { icon } from './icons.ts';

const ARM_TIMEOUT_MS = 3000;

export class BurnButton extends LitElement {
  static override properties = {
    _armed: { state: true },
  };

  declare _armed: boolean;

  #arming: DisposableStack | undefined;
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
    this.style.setProperty('--burn-window', `${String(ARM_TIMEOUT_MS)}ms`);
    this.#subs = new AbortController();
    const { signal } = this.#subs;
    lang.subscribe(() => this.requestUpdate(), { signal });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#subs?.abort();
    this.#disarm();
  }

  #arm(): void {
    const arming = new DisposableStack();
    arming.adopt(
      globalThis.setTimeout(() => this.#disarm(), ARM_TIMEOUT_MS),
      globalThis.clearTimeout,
    );
    const watcher = arming.adopt(new CloseWatcher(), (active) => {
      active.destroy();
    });
    watcher.addEventListener('close', () => this.#disarm());
    this.#arming = arming;
    this._armed = true;
  }

  #disarm(): void {
    this.#arming?.dispose();
    this.#arming = undefined;
    this._armed = false;
  }

  readonly #onClick = (): void => {
    if (!this._armed) {
      this.#arm();
      return;
    }
    this.#disarm();
    this.dispatchEvent(new CustomEvent('burn-confirmed', { bubbles: true, composed: true }));
  };

  override render(): unknown {
    const classes = `button button--sm button--danger burn-button ${this._armed ? 'burn-button--armed' : ''}`;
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
        ${this.#face(
          html`<span class="burn-button__label--full">${fullLabel}</span>
            <span class="burn-button__label--short">${shortLabel}</span>`,
        )}
        ${this._armed ? this.#face(html`<span>${armedLabel}</span>`) : nothing}
      </button>
    `;
  }

  #face(label: TemplateResult): TemplateResult {
    return html` <span class="burn-button__face"> ${icon('flame')} ${label} </span> `;
  }
}

customElements.define('burn-button', BurnButton);
