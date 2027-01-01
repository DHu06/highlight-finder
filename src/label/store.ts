import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export interface Range {
  start: number;
  end: number;
}

export interface ClipLabels {
  /** True once a person has watched the whole clip. Only these clips are scored. */
  done: boolean;
  highlights: Range[];
}

/** Labels for each video, keyed by file name so they survive moving the folder. */
export type Labels = Record<string, ClipLabels>;

export const DEFAULT_LABELS_FILE = 'labels.json';

/** Checks data from the page or from disk, and throws if it isn't valid. */
export function parseClipLabels(value: unknown): ClipLabels {
  const { done, highlights } = (value ?? {}) as Partial<ClipLabels>;
  if (typeof done !== 'boolean' || !Array.isArray(highlights)) throw new Error('Invalid labels');
  return {
    done,
    highlights: highlights
      .map((range: Partial<Range> | null) => {
        const { start, end } = range ?? {};
        if (!Number.isFinite(start) || !Number.isFinite(end) || start! < 0 || end! <= start!) {
          throw new Error('Invalid highlight range');
        }
        return { start: start!, end: end! };
      })
      .sort((a, b) => a.start - b.start),
  };
}

export function loadLabels(path: string): Labels {
  if (!existsSync(path)) return {};
  const saved = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(saved).map(([name, value]) => [name, parseClipLabels(value)]),
  );
}

export function saveLabels(path: string, labels: Labels): void {
  // Write to a second file first, so a crash can't destroy existing labels.
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(labels, null, 2)}\n`);
  renameSync(temporary, path);
}
