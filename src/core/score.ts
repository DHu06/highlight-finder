import type { Range } from '../label/store.ts';

export interface Comparison<Pick extends Range> {
  /** Marked highlights the finder picked. */
  caught: Range[];
  /** Marked highlights it did not pick. */
  missed: Range[];
  /** Picks that match nothing marked. */
  wrong: Pick[];
}

const length = ({ start, end }: Range) => end - start;
const overlap = (a: Range, b: Range) =>
  Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/**
 * A pick matches a marked highlight when they share at least half of the shorter one.
 * Each is matched at most once, best overlaps first, so one huge pick can't catch everything.
 */
export function compare<Pick extends Range>(marked: Range[], picks: Pick[]): Comparison<Pick> {
  const pairs = marked
    .flatMap((mark) => picks.map((pick) => ({ mark, pick, shared: overlap(mark, pick) })))
    .filter(({ mark, pick, shared }) => shared >= 0.5 * Math.min(length(mark), length(pick)))
    .sort((a, b) => b.shared - a.shared);
  const usedMarks = new Set<Range>();
  const usedPicks = new Set<Range>();
  for (const { mark, pick } of pairs) {
    if (usedMarks.has(mark) || usedPicks.has(pick)) continue;
    usedMarks.add(mark);
    usedPicks.add(pick);
  }
  return {
    caught: marked.filter((mark) => usedMarks.has(mark)),
    missed: marked.filter((mark) => !usedMarks.has(mark)),
    wrong: picks.filter((pick) => !usedPicks.has(pick)),
  };
}
