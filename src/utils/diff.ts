export interface IDiffLine {
  type: 'context' | 'add' | 'remove';
  text: string;
}

export interface ILineDiffResult {
  lines: IDiffLine[];
  addedCount: number;
  removedCount: number;
}

/**
 * Dependency-free Longest Common Subsequence (LCS) line differ.
 * Falls back to direct replacement summary on extremely large line counts
 * to guarantee bounded O(N*M) memory in the browser.
 */
export function computeLineDiff(
  before: string,
  after: string
): ILineDiffResult {
  if (before === after) {
    const lines = before.length === 0 ? [] : before.split('\n');
    return {
      lines: lines.map(text => ({ type: 'context', text })),
      addedCount: 0,
      removedCount: 0
    };
  }

  const a = before.length === 0 ? [] : before.split('\n');
  const b = after.length === 0 ? [] : after.split('\n');

  const MAX_MATRIX_CELLS = 40_000;
  if (a.length * b.length > MAX_MATRIX_CELLS) {
    const lines: IDiffLine[] = [
      ...a.map(text => ({ type: 'remove' as const, text })),
      ...b.map(text => ({ type: 'add' as const, text }))
    ];
    return {
      lines,
      addedCount: b.length,
      removedCount: a.length
    };
  }

  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from(
    { length: n + 1 },
    () => new Uint32Array(m + 1)
  );

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: IDiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;

  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'remove', text: a[i] });
      removedCount++;
      i++;
    } else {
      lines.push({ type: 'add', text: b[j] });
      addedCount++;
      j++;
    }
  }

  while (i < n) {
    lines.push({ type: 'remove', text: a[i] });
    removedCount++;
    i++;
  }

  while (j < m) {
    lines.push({ type: 'add', text: b[j] });
    addedCount++;
    j++;
  }

  return { lines, addedCount, removedCount };
}
