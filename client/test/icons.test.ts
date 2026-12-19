import { describe, expect, test } from 'bun:test';

import { iconMarkup } from '../src/components/icons.ts';

describe('iconMarkup', () => {
  test('renders a decorative svg for the static templates', () => {
    const markup = iconMarkup('clock');
    expect(markup).toStartWith('<svg class="icon" viewBox="0 0 20 20" aria-hidden="true">');
    expect(markup).toContain('<circle');
    expect(markup).toEndWith('</svg>');
  });

  test.each(['padlock', 'toString', ''])('rejects the unknown name "%s"', (name) => {
    expect(() => iconMarkup(name)).toThrow('unknown icon');
  });
});
