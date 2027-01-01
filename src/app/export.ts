import { existsSync, rmSync } from 'node:fs';
import { extname, basename, join } from 'node:path';
import { run } from '../core/audio.ts';

/**
 * Copies part of a video without re-encoding, so it is fast and loses no quality.
 * A copy can only begin at a full frame, which Medal writes every 0.4 s, so it may start that much early.
 */
export function cutArgs(source: string, start: number, end: number, target: string): string[] {
  const isMp4 = ['.mp4', '.mov'].includes(extname(target).toLowerCase());
  return [
    '-v', 'error', '-nostdin', '-n',
    '-ss', start.toFixed(3), '-i', source, '-t', (end - start).toFixed(3),
    // The first sound track is the full mix. The separate voice tracks stay out of shared clips.
    '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-avoid_negative_ts', 'make_zero',
    ...(isMp4 ? ['-movflags', '+faststart'] : []),
    target,
  ];
}

/** A name next to other exports that is not taken yet. */
export function freeName(source: string, folder: string, taken: (path: string) => boolean = existsSync): string {
  const extension = extname(source);
  const stem = basename(source, extension);
  for (let n = 1; ; n++) {
    const path = join(folder, `${stem} highlight ${n}${extension}`);
    if (!taken(path)) return path;
  }
}

export async function exportCut(source: string, start: number, end: number, folder: string): Promise<string> {
  const target = freeName(source, folder);
  try {
    await run('ffmpeg', cutArgs(source, start, end, target), () => {});
  } catch (error) {
    rmSync(target, { force: true }); // Half a clip is worse than none.
    throw error;
  }
  return target;
}
