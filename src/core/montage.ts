import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { countAudioTracks, run } from './audio.ts';
import { FEED } from './killfeed.ts';

/** Part of a recording that goes into a montage. */
export interface Part {
  file: string;
  start: number;
  end: number;
}

/** Wide is 1920x1080. Tall is 1080x1920, for phones. */
export type Shape = 'wide' | 'tall';

export interface MontageOptions {
  shape?: Shape;
  /** Hears how many of the `parts.length + 1` steps are done. */
  onProgress?: (done: number) => void;
}

/** Encoding already uses several threads, so more at once than this gains nothing. */
const AT_ONCE = 2;
/** Just long enough to hide the click where two sounds are cut together. */
const FADE_SECONDS = 0.08;

const share = (part: number, whole: number) => (part / whole).toFixed(5);
/** The kill feed sits outside the middle of the picture, so a tall video shows it enlarged above the game. */
const FEED_HEIGHT = Math.round((1080 * FEED.height) / FEED.width / 2) * 2;
const PICTURE: Record<Shape, string> = {
  wide: 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:-1:-1',
  tall: [
    'split[a][b]',
    `[a]crop=iw*${share(FEED.width, 1920)}:ih*${share(FEED.height, 1080)}` +
      `:iw*${share(FEED.x, 1920)}:ih*${share(FEED.y, 1080)},scale=1080:${FEED_HEIGHT},setsar=1[feed]`,
    `[b]scale=1080:${1920 - FEED_HEIGHT}:force_original_aspect_ratio=increase,crop=1080:${1920 - FEED_HEIGHT},setsar=1[game]`,
    '[feed][game]vstack',
  ].join(';'),
};

/**
 * Re-encodes one part to the same size, frame rate and sound format as all the others.
 * Sound stays uncompressed for now, because joining compressed sound leaves tiny gaps.
 */
export function partArgs({ file, start, end }: Part, shape: Shape, hasSound: boolean, target: string): string[] {
  const seconds = end - start;
  const length = seconds.toFixed(3);
  const fadeOut = Math.max(0, seconds - FADE_SECONDS).toFixed(3);
  return [
    '-v', 'error', '-nostdin',
    '-ss', start.toFixed(3), '-t', length, '-i', file,
    ...(hasSound ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
    '-map', '0:v:0', '-map', hasSound ? '0:a:0' : '1:a:0',
    '-vf', `${PICTURE[shape]},setsar=1,fps=60,format=yuv420p`,
    '-af', `aresample=48000,aformat=channel_layouts=stereo,afade=d=${FADE_SECONDS},afade=t=out:st=${fadeOut}:d=${FADE_SECONDS},apad`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'pcm_s16le',
    '-t', length, target,
  ];
}

/** Two names for the same file. Windows ignores upper and lower case. */
function sameFile(a: string, b: string): boolean {
  const [first, second] = [resolve(a), resolve(b)];
  return process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second;
}

/** Joins parts of recordings into one video, in the order given. */
export async function makeMontage(
  parts: Part[], target: string, { shape = 'wide', onProgress }: MontageOptions = {},
): Promise<void> {
  if (parts.length === 0) throw new Error('A montage needs at least one highlight');
  if (parts.some(({ file }) => sameFile(file, target))) {
    throw new Error('That would replace one of the recordings. Choose another name.');
  }
  const folder = await mkdtemp(join(tmpdir(), 'montage-'));
  try {
    let next = 0;
    let done = 0;
    let failed = false;
    const worker = async () => {
      while (next < parts.length && !failed) {
        const index = next++;
        const part = parts[index]!;
        try {
          const hasSound = (await countAudioTracks(part.file)) > 0;
          await run('ffmpeg', partArgs(part, shape, hasSound, join(folder, `${index}.mkv`)), () => {});
        } catch (error) {
          failed = true; // The others would be for nothing.
          throw error;
        }
        onProgress?.(++done);
      }
    };
    // Wait for every worker, even after a failure, so none still writes to the folder when it is removed.
    const workers = await Promise.allSettled(Array.from({ length: AT_ONCE }, worker));
    const failure = workers.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;

    const list = join(folder, 'list.txt');
    await writeFile(list, parts.map((_, i) => `file ${i}.mkv\n`).join(''));
    const whole = join(folder, 'whole.mp4');
    await run('ffmpeg', [
      '-v', 'error', '-nostdin', '-f', 'concat', '-i', list,
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', whole,
    ], () => {});
    // Only a finished montage replaces whatever was there.
    await copyFile(whole, target);
    onProgress?.(++done);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
