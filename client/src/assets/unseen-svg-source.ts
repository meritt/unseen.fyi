import compact from './unseen-compact.svg' with { type: 'text' };
import full from './unseen.svg' with { type: 'text' };

const inner = (source: string): string =>
  source.replace(/^[\s\S]*?<svg[^>]*>/u, '').replace(/<\/svg>\s*$/u, '');

export const UNSEEN_LOGO = inner(full);
export const UNSEEN_LOGO_COMPACT = inner(compact);
