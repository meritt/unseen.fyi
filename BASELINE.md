# Platform baseline

Web-platform features Unseen depends on that are not yet Widely available - capabilities adopted early - and the platform gaps that shape the code. No fallbacks, no polyfills.

Targets: Chrome 159 · Firefox 162 · Safari 27.3 · Bun 1.5.0.
Support verified 2026-12-19.

Playwright 1.66.1 bundles Chromium 161, Firefox 162 and WebKit 27.2, so `test:e2e` runs Firefox at the stated floor and Chromium two releases ahead of it. The WebKit build is cut from trunk: it reports 27.2 but carries the Safari 27.3 features used here, except that it has no `ariaNotify` and runs no cross-document transition.

## Client

Every row ships in all three target engines; _Limited_ marks Baseline's label, not a support gap.

| Capability                      | Chrome | FF  | Safari | Baseline             | API / where                                                                                                                               |
| ------------------------------- | :----: | :-: | :----: | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| CSS anchor positioning          |  157   | 162 |   27   | Newly 2026-12        | `anchor-name`, `position-anchor`, `position-area`, `anchor()`, `anchor-scope` - tooltips, new-messages badge                              |
| WebAuthn PRF                    |  116   | 139 |   18   | no entry (WebAuthn)  | `credentials.create/get({extensions:{prf}})` on a platform authenticator - opt-in PRF mode, `domain/passkey.ts`                           |
| Trusted Types                   |   83   | 148 |   26   | Newly 2026-02        | `require-trusted-types-for 'script'` CSP, `trustedTypes.createPolicy` - `static/headers.ts`, `workers/create-worker.ts`                   |
| X25519 ECDH                     |  133   | 130 |   17   | no entry (WebCrypto) | `crypto.subtle` `deriveBits({name:'X25519'})` - `shared/src/crypto/x25519.ts`                                                             |
| Navigation API                  |  102   | 147 |  26.2  | Newly 2026-01        | `navigation.navigate('/', { history: 'replace' })` - invalid-route redirect, `main.ts`                                                    |
| View Transitions                |  111   | 144 |   18   | Newly 2025-10        | `document.startViewTransition`, `::view-transition-*` - `lifecycle/view-transitions.ts`, `base.css`                                       |
| View transition types           |  125   | 147 |  18.2  | Newly 2026-01        | `:active-view-transition-type(reveal)`, `document.activeViewTransition` - theme change, `base.css`, `lifecycle/view-transitions.ts`       |
| `field-sizing: content`         |  123   | 152 |  26.2  | Newly 2026-06        | composer textarea auto-height in one declaration - `composer.css`                                                                         |
| `text-box: trim-both`           |  133   | 154 |  18.2  | Newly 2026-08        | SAS caption gap - `sas-badge.css`                                                                                                         |
| `AbortSignal.timeout`           |  103   | 100 |   16   | Newly 2024-04        | offer and verify deadlines - `domain/file-send.ts`                                                                                        |
| `Promise.withResolvers`         |  119   | 121 |  17.4  | Newly 2024-03        | worker / lock coordination - `opfs-transfers.ts`, `domain/duplicate-tab.ts`, `file-*.ts`                                                  |
| Uint8Array base64/hex           |  140   | 133 |  18.2  | Newly 2025-09        | `toHex`/`fromHex`, `toBase64`/`fromBase64` - hex + base64url codecs, `shared/src/crypto/encoding.ts`                                      |
| `@starting-style`               |  117   | 129 |  17.5  | Newly 2024-08        | entry animations for mounted elements - `chat-view.css`, `composer.css`                                                                   |
| `@property`                     |   85   | 128 |  16.4  | Newly 2024-07        | animated percentage of the burn countdown ring - `burn-button.css`                                                                        |
| `text-wrap: balance`            |  114   | 121 |  17.5  | Newly 2024-05        | headings, taglines - `chat-view.css`, `landing-view.css`                                                                                  |
| `scrollbar-width: thin`         |  121   | 64  |  18.2  | Newly 2024-12        | message feed - `chat-view.css`                                                                                                            |
| `scrollbar-gutter: stable`      |   94   | 97  |  18.2  | Newly 2024-12        | message feed (no reflow on scrollbar) - `chat-view.css`                                                                                   |
| `overflow-anchor`               |   56   | 66  |   27   | Newly 2026-09        | message feed scroll anchoring - `chat-view.css`                                                                                           |
| Transferable streams            |   87   | 103 |   27   | Limited              | `postMessage({ stream }, [stream])` hands `file.stream()` to the send worker - `domain/file-send.ts`                                      |
| Async-iterable streams          |  124   | 110 |   27   | Newly 2026-09        | `for await` over a `ReadableStream`; leaving the loop cancels the source - `workers/file-send-worker.ts`                                  |
| Temporal                        |  144   | 139 |  27.3  | Newly 2026-12        | `Temporal.Now.instant()` - the only wall clock in client code, `domain/clock.ts`                                                          |
| Explicit resource management    |  134   | 141 |  27.3  | Newly 2026-12        | `using`, `await using`, `DisposableStack` - OPFS access handles, worker lifetimes, deadlines: `workers/*.ts`, `storage/opfs-transfers.ts` |
| CSS `alpha()`                   |  152   | 155 |   27   | Newly 2026-09        | translucent accent in the send-button pulse - `composer.css`                                                                              |
| Cross-document view transitions |  126   | 162 |  18.2  | Newly 2026-12        | `@view-transition`, `pageswap` - landing to chat only, `base.css`, `lifecycle/view-transitions.ts`                                        |
| `blocking="render"`             |  105   | 162 |  18.2  | Newly 2026-12        | the saved theme applies before the first paint - `build.ts`, `state/theme.ts`                                                             |
| Scroll-driven animations        |  115   | 159 |   26   | Newly 2026-10        | `animation-timeline: scroll(self)` - feed edge fade, `chat-view.css`                                                                      |
| `sibling-index()`               |  138   | 154 |  26.2  | Newly 2026-08        | SAS stagger - `sas-badge.css`                                                                                                             |
| `CloseWatcher`                  |  126   | 149 |  27.3  | Newly 2026-12        | a close request disarms the burn button - `burn-button.ts`                                                                                |
| `Map.getOrInsertComputed`       |  145   | 144 |  26.2  | Newly 2026-02        | formatter cache - `i18n/format-size.ts`                                                                                                   |
| `ariaNotify()`                  |  141   | 150 |   27   | Limited              | SAS announcement; the names also stay in the document as text - `components/sas-badge.ts`                                                 |
| `interactive-widget`            |  108   | 133 |  27.3  | Limited              | `resizes-content`: the composer stays above the on-screen keyboard (mobile engines) - `templates/r402.html`                               |

Two rows carry no Baseline entry of their own: the WebAuthn PRF extension rolls into `webauthn` (Widely since 2021) and X25519 into `web-cryptography` (Widely), so the per-engine columns are the only support signal for them.

The PRF Safari column is the weakest claim here: browser-compat-data records `create()` support from 18 but no `get()` support, while WebKit's own tracker lists the assertion side as fixed. Our PRF e2e specs are pinned to Chromium, so Safari PRF is **unverified by our suite** - confirm at runtime before relying on it.

File transfer needs OPFS, which Safari withholds in Private Browsing; the capability probe turns the attach button off there. Playwright's WebKit also rejects OPFS calls now and then on a fresh profile (`UnknownError`, `NotFoundError`) and accepts them moments later, so the probe and the boot sweep retry - `storage/retry.ts`. Not checked in released Safari.

### Progressive enhancement

Standard base in every target engine; the listed API improves UX where present. Core function unaffected.

| Feature                     | Base (every engine)                     | Enhancement                                   | Enhanced in                            | Where                     |
| --------------------------- | --------------------------------------- | --------------------------------------------- | -------------------------------------- | ------------------------- |
| File save                   | `<a download>` + `Blob`                 | `showSaveFilePicker` + writable stream        | Chrome 86                              | `domain/file-download.ts` |
| Link share                  | `<a href>` + Clipboard `writeText`      | `navigator.share`                             | Safari 12.1, FF Android (✗ FF desktop) | `components/chat-view.ts` |
| Credential hygiene          | none needed                             | `PublicKeyCredential.signalUnknownCredential` | Chrome 132, Safari 26 (✗ FF)           | `domain/passkey.ts`       |
| Composer suggestion opt-out | `spellcheck=false` + `autocomplete=off` | `writingsuggestions="false"`                  | Chrome 124, Safari 18 (✗ FF)           | `components/chat-view.ts` |

`navigator.share` stays behind `dom.webshare.enabled` in every Firefox desktop release build, so the clipboard path is the one Firefox users get.

### Cosmetic - degrades silently

Visual-only. Absence changes nothing functional.

| Feature              |   Chrome   | FF  | Safari | Where                                                                                     | Absent →                        |
| -------------------- | :--------: | :-: | :----: | ----------------------------------------------------------------------------------------- | ------------------------------- |
| `caret-shape: block` |    144     |  ✗  |   ✗    | composer caret - `composer.css`                                                           | default caret                   |
| `theme-color`        | Android 92 |  ✗  |   15   | browser bar in the page colour - `templates/*.html`, `state/theme.ts`                     | default bar                     |
| `corner-shape`       |    139     |  ✗  |  27.3  | card, buttons, new-messages badge, code, tooltip - `tokens.css`, components               | circular corners, smaller radii |
| `text-wrap: pretty`  |    117     |  ✗  |   26   | chat messages, SAS caption, footer - `chat-view.css`, `sas-badge.css`, `landing-view.css` | last line not optimized         |
| `scrollbar-color`    |    121     | 64  |  26.2  | message feed - `chat-view.css`                                                            | default scrollbar               |

## Platform gaps

What the targets lack or restrict, and what the code does instead.

- **Streaming SHA-256 in Web Crypto** - no engine exposes an incremental `digest`, and no specification defines one: `w3c/webcrypto#73` is open, and the proposal for an async-iterable `digest` is unmerged. `DigestStream` is a non-standard runtime extension, never a web API. `@noble/hashes` covers it.
- **WebTransport** - available in all three target browsers, but Bun 1.5.0 exposes no server-side WebTransport (HTTP/3) API and `server.upgrade()` is HTTP/1.1 only; the relay stays on WebSocket. `transport/ws.ts`, `server/src/server.ts`.
- **WebSocket + BFCache** - Chrome and Safari close the socket on cache entry and fire `error` then `close` on restore; Firefox 162 treats an open WebSocket as a BFCache blocker and reloads instead. The `pageshow.persisted` guard force-terminates either way; no key survives.
- **`scheduler.postTask` / `scheduler.yield`** - Chrome 94/129 and Firefox 142, no Safari. Not used for core logic.
- **`AbortSignal.any()`** - Safari 27.3 can collect the combined signal while only an event listener refers to it, and aborting a source then leaves that listener in place. Not seen in Chrome, Firefox or Playwright's WebKit. Not used; `threads/follow.ts` links plain controllers.
- **Interest invokers (`interestfor`)** - Chrome 142 only. Unlike the CSS rows above this is not safe as progressive enhancement: with no implementation the interaction never fires at all.
- **`interpolate-size` / `calc-size()`** - Chrome 129 only. Acceptable as pure-CSS progressive enhancement, since an unsupported declaration is simply dropped.
- **Native `using` syntax in the bundle** - `Bun.build` with `target: 'browser'` always lowers `using` to a helper and has no switch for it. `DisposableStack` and `Symbol.dispose` stay native.
- **`crypto.subtle.supports()`** - Chrome 155 only (the spec is still a WICG draft), so capability probing stays `try` / `catch`.
- **WebCrypto post-quantum (ML-KEM, ML-DSA)** - Chrome 155 only; Firefox has the KEM methods in Nightly behind a preference, and both Mozilla and WebKit hold a neutral standards position. Not used.
- **Prioritized task scheduling** - no released Safari has `scheduler.*`, `requestIdleCallback` or `element.moveBefore()`, so the platform offers no such primitive at this floor, even though Chrome and Firefox ship all three.
