import { html, LitElement, nothing } from 'lit';
import { unsafeSVG } from 'lit/directives/unsafe-svg.js';

import { UNSEEN_LOGO_VIEW_BOX } from '../assets/unseen-logo-meta.ts';
import { UNSEEN_LOGO_COMPACT } from '../assets/unseen-svg-source.ts';
import { lang, t } from '../i18n/lang.ts';
import { sessionMode, sessionState } from '../state/session-state.ts';
import './mode-status-badge.ts';
import './theme-toggle.ts';
import './upgrade-button.ts';

export class ChatHeader extends LitElement {
  static override properties = {
    prfCapable: { type: Boolean },
  };

  declare prfCapable: boolean;

  #subs?: AbortController;

  constructor() {
    super();
    this.prfCapable = false;
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#subs = new AbortController();
    const { signal } = this.#subs;
    lang.subscribe(() => this.requestUpdate(), { signal });
    sessionState.subscribe(() => this.requestUpdate(), { signal });
    sessionMode.subscribe(() => this.requestUpdate(), { signal });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#subs?.abort();
  }

  readonly #onBrandClick = (event: Event): void => {
    event.preventDefault();
    globalThis.location.assign('/');
  };

  override render(): unknown {
    const state = sessionState.value;
    const ending = state === 'FATAL_ENDING' || state === 'TERMINATED';
    const showUpgrade =
      !ending && state === 'ACTIVE' && sessionMode.value === 'RAM' && this.prfCapable;
    const showStatus = !ending && state === 'ACTIVE' && sessionMode.value === 'PRF';
    return html`
      <header class="chat-header">
        <a
          class="chat-header__brand"
          href="/"
          data-testid="brand-home"
          @click=${this.#onBrandClick}
        >
          <svg
            viewBox=${UNSEEN_LOGO_VIEW_BOX}
            class="chat-header__brand-svg"
            preserveAspectRatio="xMinYMid slice"
            role="img"
            aria-label=${t('landing.title')}
          >
            ${unsafeSVG(UNSEEN_LOGO_COMPACT)}
          </svg>
        </a>
        ${showUpgrade ? html`<upgrade-button></upgrade-button>` : nothing}
        ${showStatus ? html`<mode-status-badge></mode-status-badge>` : nothing}
        <theme-toggle></theme-toggle>
      </header>
    `;
  }
}

customElements.define('chat-header', ChatHeader);
