export { default as UNSEEN_SVG_SOURCE } from './unseen.svg' with { type: 'text' };

export const extractInnerContent = (source: string): string =>
  source.replace(/^[\s\S]*?<svg[^>]*>/u, '').replace(/<\/svg>\s*$/u, '');
