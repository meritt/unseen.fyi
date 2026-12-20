import { html, svg, type TemplateResult } from 'lit';

const VIEW_BOX = '0 0 20 20';

const shapes = {
  arrow: svg`<path d="M4 10h11M11 5.5 15.5 10 11 14.5"/>`,
  check: svg`<path d="M5 10.6l3.8 3.8 6.9-7.5"/>`,
  clip: svg`<path d="M18.1 9.4 9.4 18.1a4.4 4.4 0 0 1-6.2-6.2l9.3-9.4a3 3 0 0 1 4.25 4.25L7.5 16a1.6 1.6 0 1 1-2.25-2.25L13.1 5.9"/>`,
  clock: svg`<circle cx="10" cy="10" r="6.5"/><path d="M10 6.5V10l2.5 1.5"/>`,
  copy: svg`<rect x="4.4" y="6.9" width="9.4" height="11.2" rx="1.25"/><rect x="7.5" y="3.75" width="9.4" height="11.2" rx="1.25"/>`,
  cross: svg`<path d="M5.6 5.6l8.8 8.8M14.4 5.6l-8.8 8.8"/>`,
  flame: svg`<path d="M10 2.5c0 2.5-3 3.5-3 6.5 0 2.2 1.3 3.4 3 3.4s3-1.2 3-3.4c0-1.6-1-2.4-1.5-3.4 1.4.6 3 2.4 3 4.9 0 3.2-2.4 5.6-4.5 5.6s-4.5-2.4-4.5-5.6c0-3.8 4.5-4.6 4.5-8Z"/>`,
  lock: svg`<rect x="4.5" y="9" width="11" height="8" rx="1.5"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>`,
  'lock-open': svg`<rect x="4.5" y="9" width="11" height="8" rx="1.5"/><path d="M7 9V6a3 3 0 0 1 6 0"/>`,
  moon: svg`<path d="M16.4 11.7A6.7 6.7 0 1 1 8.3 3.6a5.3 5.3 0 0 0 8.1 8.1Z"/>`,
  screen: svg`<rect x="3" y="4" width="14" height="9.6" rx="1.5"/><path d="M7.4 16.6h5.2M10 13.6v3"/>`,
  shield: svg`<path d="M10 2.5 4.5 4.5v4.6c0 3 2.2 5.7 5.5 7.4 3.3-1.7 5.5-4.4 5.5-7.4V4.5L10 2.5Z"/>`,
  sun: svg`<circle cx="10" cy="10" r="3.2"/><path d="M10 2.6v1.8M10 15.6v1.8M2.6 10h1.8M15.6 10h1.8M4.8 4.8l1.2 1.2M14 14l1.2 1.2M15.2 4.8 14 6M6 14l-1.2 1.2"/>`,
  trash: svg`<path d="M6.9 6.9v7.5M10 6.9v7.5M13.1 6.9v7.5M3.75 4.4h12.5M7.5 4.4V3.1h5v1.3M5.6 4.4l.6 12.5h7.6l.6-12.5"/>`,
} as const;

type IconName = keyof typeof shapes;

const isIconName = (name: string): name is IconName => Object.hasOwn(shapes, name);

export const icon = (name: IconName): TemplateResult =>
  html`<svg class="icon" viewBox=${VIEW_BOX} aria-hidden="true">${shapes[name]}</svg>`;

export const iconMarkup = (name: string): string => {
  if (!isIconName(name)) {
    throw new Error(`unknown icon "${name}"`);
  }
  return `<svg class="icon" viewBox="${VIEW_BOX}" aria-hidden="true">${shapes[name].strings.join('')}</svg>`;
};
