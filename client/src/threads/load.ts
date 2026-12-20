import { follow } from './follow.ts';
import type { Stage } from './threads.ts';

const MOTION = '(hover: hover) and (prefers-reduced-motion: no-preference)';

const findStage = (host: HTMLElement): Stage | null => {
  const page = host.querySelector<HTMLElement>('.landing');
  const logo = host.querySelector<SVGSVGElement>('.landing__logo-svg');
  const tagline = host.querySelector<HTMLElement>('.landing__tagline');
  const button = host.querySelector<HTMLElement>('.landing__create');
  if (page === null || logo === null || tagline === null || button === null) {
    return null;
  }
  return {
    page,
    logo,
    tagline,
    button,
    quiet: ['.landing__signal', '.landing__footer > *', '.landing__theme'],
  };
};

const start = async (host: HTMLElement, signal: AbortSignal): Promise<void> => {
  try {
    const { startThreads } = await import('./threads.ts');
    const stage = findStage(host);
    if (stage !== null && !signal.aborted) {
      await startThreads(stage, signal);
    }
  } catch {
    // decoration only: the logo stays still
  }
};

const arm = (host: HTMLElement, signal: AbortSignal): void => {
  const armed = follow(signal);
  const wake = (): void => {
    armed.abort();
    void start(host, signal);
  };
  const options = { passive: true, signal: armed.signal };
  globalThis.addEventListener('pointermove', wake, options);
  host.addEventListener('focusin', wake, options);
};

export const loadThreads = (host: HTMLElement, signal: AbortSignal): void => {
  const motion = globalThis.matchMedia(MOTION);
  let run = follow(signal);
  const update = (): void => {
    run.abort();
    run = follow(signal);
    if (motion.matches) {
      arm(host, run.signal);
    }
  };
  motion.addEventListener('change', update, { signal });
  update();
};
