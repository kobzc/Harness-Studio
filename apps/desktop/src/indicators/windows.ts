import type { QuotaWindow } from '@hs/protocol';

const WINDOW_SORT_RANK: Readonly<Record<string, number>> = {
  '5h': 0,
  '7d': 1,
};

export function compareWindowNames(a: string, b: string): number {
  const rankA = WINDOW_SORT_RANK[a.toLowerCase()] ?? 99;
  const rankB = WINDOW_SORT_RANK[b.toLowerCase()] ?? 99;
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  return a.localeCompare(b);
}

/** Buckets (gemini first, then alphabetical), each with its windows sorted 5h, 7d, others. */
export function groupWindowsByBucket(
  windows: readonly QuotaWindow[],
): Array<{ bucket: string; items: QuotaWindow[] }> {
  const groups = new Map<string, QuotaWindow[]>();
  for (const win of windows) {
    const existing = groups.get(win.bucket);
    if (existing) {
      existing.push(win);
    } else {
      groups.set(win.bucket, [win]);
    }
  }

  return Array.from(groups.entries())
    .sort(([bucketA], [bucketB]) => {
      if (bucketA === 'gemini') return -1;
      if (bucketB === 'gemini') return 1;
      return bucketA.localeCompare(bucketB);
    })
    .map(([bucket, items]) => ({
      bucket,
      items: [...items].sort((a, b) => compareWindowNames(a.window, b.window)),
    }));
}
