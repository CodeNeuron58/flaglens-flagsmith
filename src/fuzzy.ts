// "Did you mean …?" suggestions. Pure.

/**
 * Optimal string alignment distance: insertions, deletions, substitutions and
 * adjacent transpositions each cost 1 (so "chekcout" -> "checkout" is 1).
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) d[i][0] = i;
  for (let j = 0; j < cols; j++) d[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** How many edits still count as a likely typo for a name of this length. */
export function maxDistanceFor(length: number): number {
  if (length <= 4) return 1;
  if (length <= 8) return 2;
  return 3;
}

/**
 * The closest existing names to `name`, best first. Comparison ignores case and
 * treats `-`, `_` and `.` as the same separator, so `new-checkout` suggests `new_checkout`.
 */
export function suggest(name: string, candidates: Iterable<string>, limit = 3): string[] {
  const target = normalise(name);
  const max = maxDistanceFor(name.length);
  const scored: { candidate: string; distance: number }[] = [];
  for (const candidate of candidates) {
    if (candidate === name) continue;
    if (Math.abs(candidate.length - name.length) > max) continue;
    const distance = editDistance(target, normalise(candidate));
    if (distance <= max) scored.push({ candidate, distance });
  }
  scored.sort((x, y) => x.distance - y.distance || x.candidate.localeCompare(y.candidate));
  return scored.slice(0, limit).map((s) => s.candidate);
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[-.]/g, '_');
}
