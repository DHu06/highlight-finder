import type { Result } from './analyze.ts';
import type { Highlight } from './detect.ts';

/**
 * The best plays from several recordings, in the order they happened.
 * Loud moments are left out, because they are too uncertain to use without someone looking.
 */
export function pickBest(results: Result[], count: number): (Highlight & { file: string })[] {
  return results
    .flatMap((result, order) => ('error' in result ? [] : result.highlights.map((h) => ({ ...h, file: result.file, order }))))
    .filter(({ basis }) => basis === 'kills')
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .sort((a, b) => a.order - b.order || a.start - b.start)
    .map(({ order: _, ...play }) => play);
}
