import { describe, expect, it } from 'vitest';
import { equalSplit } from '../../src/lifecycle/split';

describe('equalSplit', () => {
  it('gives the control the rounding remainder', () => {
    expect(equalSplit(1)).toEqual({ control: 50, each: 50 });
    expect(equalSplit(2)).toEqual({ control: 34, each: 33 });
    expect(equalSplit(3)).toEqual({ control: 25, each: 25 });
  });
});
