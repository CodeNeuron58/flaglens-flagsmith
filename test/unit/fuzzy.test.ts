import { describe, expect, it } from 'vitest';
import { editDistance, suggest } from '../../src/fuzzy';

describe('editDistance', () => {
  it.each([
    ['', '', 0],
    ['abc', '', 3],
    ['new_chekout', 'new_checkout', 1],
    ['chekcout', 'checkout', 1], // adjacent transposition
    ['kitten', 'sitting', 3],
  ])('%j vs %j = %d', (a, b, expected) => {
    expect(editDistance(a, b)).toBe(expected);
    expect(editDistance(b, a)).toBe(expected);
  });
});

describe('suggest', () => {
  const flags = ['new_checkout', 'banner_text', 'dark_mode', 'checkout_v2', 'free_shipping'];

  it('suggests new_checkout for new_chekout', () => {
    expect(suggest('new_chekout', flags)[0]).toBe('new_checkout');
  });

  it('suggests nothing for unrelated names', () => {
    expect(suggest('payment_page', flags)).toEqual([]);
    expect(suggest('x', flags)).toEqual([]);
  });

  it('ignores case and separator differences', () => {
    expect(suggest('New-Checkout', flags)[0]).toBe('new_checkout');
    expect(suggest('dark.mode', flags)[0]).toBe('dark_mode');
  });

  it('never suggests the name itself', () => {
    expect(suggest('dark_mode', flags)).not.toContain('dark_mode');
  });

  it('orders by distance and respects the limit', () => {
    const many = ['flag_a', 'flag_b', 'flag_c', 'flag_d', 'flag_ab'];
    const out = suggest('flag_x', many, 2);
    expect(out).toHaveLength(2);
    expect(out).toEqual(['flag_a', 'flag_b']);
  });

  it('is strict for short names', () => {
    expect(suggest('abcd', ['abxy'])).toEqual([]);
    expect(suggest('abcd', ['abce'])).toEqual(['abce']);
  });
});
