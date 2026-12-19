import { base64urlEncode } from '@unseen/shared/crypto/encoding.ts';
import { html, LitElement } from 'lit';
import { unsafeSVG } from 'lit/directives/unsafe-svg.js';

import { UNSEEN_LOGO_VIEW_BOX } from '../assets/unseen-logo-meta.ts';
import { UNSEEN_LOGO } from '../assets/unseen-svg-source.ts';
import { lang, t } from '../i18n/lang.ts';
import { CHAT_PATH } from '../routing/router.ts';
import { sweepAllOpaqueDirsForBfcache } from '../storage/opfs-transfers.ts';
import { loadThreads } from '../threads/load.ts';
import { icon } from './icons.ts';
import { versionStamp } from './version-stamp.ts';
import './language-toggle.ts';
import './theme-toggle.ts';

const SECRET_LENGTH = 32;

export class LandingView extends LitElement {
  #subs?: AbortController;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#subs = new AbortController();
    const { signal } = this.#subs;
    lang.subscribe(() => this.requestUpdate(), { signal });
    loadThreads(this, signal);
    void sweepAllOpaqueDirsForBfcache();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#subs?.abort();
  }

  readonly #onCreate = (): void => {
    const secret = new Uint8Array(SECRET_LENGTH);
    crypto.getRandomValues(secret);
    const url = `${CHAT_PATH}#${base64urlEncode(secret)}`;
    globalThis.location.assign(url);
  };

  override render(): unknown {
    return html`
      <main class="landing">
        <theme-toggle class="landing__theme"></theme-toggle>
        <div class="landing__inner">
          <h1 class="landing__logo" data-testid="landing-logo">
            <span class="sr-only">Unseen — end-to-end encrypted one-on-one chat</span>
            <svg viewBox=${UNSEEN_LOGO_VIEW_BOX} class="landing__logo-svg" aria-hidden="true">
              ${unsafeSVG(UNSEEN_LOGO)}
            </svg>
          </h1>
          <p class="landing__tagline">${t('landing.tagline')}</p>
          <button
            type="button"
            class="button button--lg button--primary landing__create"
            data-testid="create-room"
            @click=${this.#onCreate}
          >
            <span>${t('landing.createButton')}</span>
            ${icon('arrow')}
          </button>
          <ul class="landing__signals">
            <li class="landing__signal">
              ${icon('lock')}
              <span>${t('landing.signalEncrypted')}</span>
            </li>
            <li class="landing__signal">
              ${icon('clock')}
              <span>${t('landing.signalOneTime')}</span>
            </li>
          </ul>
        </div>
        <footer class="landing__footer">
          <language-toggle></language-toggle>
          <p class="landing__footer-note">${t('landing.footerNote')} ${versionStamp()}</p>
        </footer>
      </main>
    `;
  }
}

customElements.define('landing-view', LandingView);
