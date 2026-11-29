// Traffic split helpers for experiments. Pure.

/** Equal shares for the control and each variation; the control takes the rounding remainder. */
export function equalSplit(variations: number): { control: number; each: number } {
  const each = Math.floor(100 / (variations + 1));
  return { control: 100 - each * variations, each };
}
