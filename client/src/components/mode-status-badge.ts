import { html, LitElement } from 'lit';

import { lang, t } from '../i18n/lang.ts';
import { peerMode, sessionMode } from '../state/session-state.ts';
import { icon } from './icons.ts';

export class ModeStatusBadge extends LitElement {
  #subs?: AbortController;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#subs = new AbortController();
    const { signal } = this.#subs;
    lang.subscribe(() => this.requestUpdate(), { signal });
    sessionMode.subscribe(() => this.requestUpdate(), { signal });
    peerMode.subscribe(() => this.requestUpdate(), { signal });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#subs?.abort();
  }

  override render(): unknown {
    const my = sessionMode.value;
    const peer = peerMode.value;
    if (my === 'RAM') {
      return null;
    }
    const hardened = peer === 'PRF';
    const labelKey = hardened ? 'chat.mode.statusHardened' : 'chat.mode.statusPrf';
    return html`
      <span
        class=${hardened ? 'mode-status-badge mode-status-badge--hardened' : 'mode-status-badge'}
        data-testid="mode-status-badge"
        data-my-mode=${my}
        data-peer-mode=${peer}
        aria-label=${t(labelKey)}
      >
        ${icon(hardened ? 'lock' : 'lock-open')}
      </span>
    `;
  }
}

customElements.define('mode-status-badge', ModeStatusBadge);
