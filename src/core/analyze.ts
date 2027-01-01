import { readdirSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { FRAME_SECONDS, readLevels } from './audio.ts';
import { findHighlights, type Highlight } from './detect.ts';
import { readOwnKills } from './killfeed.ts';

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

async function analyze(file: string): Promise<Result> {
  try {
    const [levels, kills] = await Promise.all([readLevels(file), readOwnKills(file)]);
    const duration = levels.game.level.length * FRAME_SECONDS;
    return { file, duration, highlights: findHighlights(levels, kills) };
  } catch (error) {
    return { file, error: (error as Error).message };
  }
}

/** Analyzes several files at once and returns results in the order given. */
export async function analyzeAll(files: string[]): Promise<Result[]> {
  const results: Result[] = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const index = next++;
      results[index] = await analyze(files[index]!);
    }
  };
  // Each file uses about three threads, so leave some of the computer free.
  const workers = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 3)));
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
