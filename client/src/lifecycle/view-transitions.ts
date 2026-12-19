import { CHAT_PATH } from '../routing/router.ts';
import { sessionState } from '../state/session-state.ts';

const SKIP_STATES = new Set(['FATAL_ENDING', 'TERMINATED']);

export const runStateTransition = (updateDom: () => void): void => {
  const { document } = globalThis;
  if (SKIP_STATES.has(sessionState.value) || document.activeViewTransition !== null) {
    updateDom();
    return;
  }
  const transition = document.startViewTransition(updateDom);
  void Promise.allSettled([transition.ready, transition.finished]);
};

export const revealFrom = (origin: Element, updateDom: () => void): void => {
  const { document, innerWidth, innerHeight } = globalThis;
  const still = globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || document.activeViewTransition !== null) {
    updateDom();
    return;
  }
  const { left, top, width, height } = origin.getBoundingClientRect();
  const x = left + width / 2;
  const y = top + height / 2;
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const { style } = document.documentElement;
  style.setProperty('--reveal-x', `${String(x)}px`);
  style.setProperty('--reveal-y', `${String(y)}px`);
  style.setProperty('--reveal-reach', `${String(reach)}px`);
  const transition = document.startViewTransition({ update: updateDom, types: ['reveal'] });
  void Promise.allSettled([transition.ready, transition.finished]);
};

export const installPageTransitionGuard = (): void => {
  globalThis.addEventListener('pageswap', (event: PageSwapEvent) => {
    const { viewTransition } = event;
    if (viewTransition === null || globalThis.location.pathname !== CHAT_PATH) {
      return;
    }
    void Promise.allSettled([viewTransition.ready, viewTransition.finished]);
    viewTransition.skipTransition();
  });
};
