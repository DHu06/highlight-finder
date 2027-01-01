import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FRAME_SECONDS, readLevels } from './audio.ts';
import { findHighlights, type Highlight } from './detect.ts';
import { READERS, readOwnKills } from './killfeed.ts';

export type Result =
  | { file: string; duration: number; highlights: Highlight[] }
  | { file: string; error: string };

/** Expands folders into the videos directly inside them. */
export function listVideos(paths: string[]): string[] {
  const files = paths.flatMap((path) =>
    statSync(path).isDirectory()
      ? readdirSync(path)
          .filter((name) => /\.(mp4|mkv|mov)$/i.test(name))
          .sort()
          .map((name) => join(path, name))
      : [path],
  );
  return [...new Set(files.map((file) => resolve(file)))];
}

async function analyze(file: string, onProgress?: (share: number) => void): Promise<Result> {
  try {
    const [levels, kills] = await Promise.all([readLevels(file), readOwnKills(file, onProgress)]);
    const duration = levels.game.level.length * FRAME_SECONDS;
    return { file, duration, highlights: findHighlights(levels, kills) };
  } catch (error) {
    return { file, error: (error as Error).message };
  }
}

/**
 * Analyzes several files at once and returns results in the order given.
 * `onResult` hears about each one as soon as it is ready, and `onProgress` about long ones on the way.
 */
export async function analyzeAll(
  files: string[],
  onResult?: (index: number, result: Result) => void,
  onProgress?: (index: number, share: number) => void,
): Promise<Result[]> {
  const results: Result[] = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const index = next++;
      const result = await analyze(files[index]!, (share) => onProgress?.(index, share));
      results[index] = result;
      onResult?.(index, result);
    }
  };
  await Promise.all(Array.from({ length: READERS }, worker));
  return results;
}
