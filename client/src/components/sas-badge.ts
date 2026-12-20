import { hexEncode } from '@unseen/shared/crypto/encoding.ts';
import { html, LitElement } from 'lit';

import { lang } from '../i18n/lang.ts';
import { sasEntryForByte, sasNameForByte } from '../i18n/sas-emoji.ts';

export class SasBadge extends LitElement {
  static override properties = {
    sas: { attribute: false },
  };

  declare sas: Uint8Array<ArrayBuffer> | undefined;

  #readback = '';
  #announced = '';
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

  override willUpdate(): void {
    const names = Array.from(this.sas ?? [], (byte) => sasNameForByte(byte));
    this.#readback = new Intl.ListFormat(lang.value, { style: 'long', type: 'unit' }).format(names);
  }

  override updated(): void {
    if (this.#readback !== '' && this.#readback !== this.#announced) {
      this.ariaNotify?.(this.#readback, { priority: 'high' });
    }
    this.#announced = this.#readback;
  }

  override render(): unknown {
    if (this.sas === undefined) {
      return '';
    }
    return html`
      <div class="sas-badge" data-testid="sas-badge" data-testid-sas=${hexEncode(this.sas)}>
        ${[...this.sas].map(
          (byte) => html`
            <figure class="sas-badge__figure">
              <span class="sas-badge__emoji" aria-hidden="true"
                >${sasEntryForByte(byte).emoji}</span
              >
              <figcaption class="sas-badge__caption">${sasNameForByte(byte)}</figcaption>
            </figure>
          `,
        )}
        <span class="sr-only" data-testid="sas-readback">${this.#readback}</span>
      </div>
    `;
  }
}

customElements.define('sas-badge', SasBadge);
