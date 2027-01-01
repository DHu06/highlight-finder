import { availableParallelism } from 'node:os';
import { run } from './audio.ts';

/**
 * Reads the player's own kills from Valorant's kill feed.
 *
 * The game outlines your own kills in yellow. The feed sits at a fixed place in the top right,
 * so we look for a yellow line along both the top and bottom edge of each feed row.
 * Positions are for 1920x1080; other 16:9 sizes are scaled to match.
 */
export const FEED = { x: 1320, y: 80, width: 600, height: 250 };
const ROW_TOP = 16;
const ROW_HEIGHT = 33;
const ROW_SPACING = 39.4;
const ROWS = 6;
/** Banners end at x=580 in the crop and the killer's half is always left of this. */
const SEARCH_TO_X = 480;
const VICTIM_FROM_X = 460;
const VICTIM_TO_X = 580;
const MIN_LINE = 40;
/** Far longer than an assist icon, so less yellow is needed. Some portraits hide most of it. */
const LONG_LINE = 100;
const PORTRAIT_WIDTH = 60;
const SAMPLES_PER_SECOND = 2.5;
const SAME_BANNER_PX = 10;
const WOBBLE_PX = 20;
/** Largest average brightness difference between two views of the same victim. */
export const SAME_VICTIM = 19;
/** How long a banner may be hidden, for example by a flash, before it counts as a new one. */
const MAX_HIDDEN_FRAMES = 8;

type Test = (r: number, g: number, b: number) => boolean;

/** The outline is see-through, so it can be quite faint. */
const isOutline: Test = (r, g, b) => g > 145 && r > 135 && g - b > 28 && r - b > 18 && r - g < 25;
/** The background behind the player's own portrait is solid yellow. */
const isPortraitYellow: Test = (r, g, b) => r > 185 && g > 195 && b < 165 && g - b > 60;
/** Enemies are always red in the feed. */
const isRed: Test = (r, g, b) => r > 130 && r - g > 60 && r - b > 45;
/** The player's own side is always teal in the feed. */
const isTeal: Test = (r, g, b) => g > 110 && g - r > 40 && g - b > 12;

/** Longest matching run on a line, allowing small gaps left by video compression. */
function longestLine(frame: Uint8Array, y: number): { from: number; length: number } {
  let best = { from: 0, length: 0 };
  let from = -1;
  let last = -10;
  for (let x = 0; x < SEARCH_TO_X; x++) {
    const o = (y * FEED.width + x) * 3;
    if (!isOutline(frame[o]!, frame[o + 1]!, frame[o + 2]!)) continue;
    if (x - last > 4) from = x;
    last = x;
    if (x - from + 1 > best.length) best = { from, length: x - from + 1 };
  }
  return best;
}

function lineNear(frame: Uint8Array, y: number) {
  return [-1, 0, 1, 2]
    .map((shift) => longestLine(frame, y + shift))
    .reduce((a, b) => (b.length > a.length ? b : a));
}

/** Share of pixels in part of a feed row that pass a colour test. */
function share(
  frame: Uint8Array, top: number, fromX: number, toX: number, test: Test, skipRows = 3,
): number {
  let hits = 0;
  let total = 0;
  for (let y = top + skipRows; y < top + ROW_HEIGHT - 3; y++) {
    for (let x = Math.max(0, fromX); x < Math.min(FEED.width, toX); x++) {
      const o = (y * FEED.width + x) * 3;
      if (test(frame[o]!, frame[o + 1]!, frame[o + 2]!)) hits++;
      total++;
    }
  }
  return total ? hits / total : 0;
}

export interface Banner {
  /** Position in the feed, 0 at the top. Banners only ever move up. */
  row: number;
  /** Left edge in the crop. */
  edge: number;
  /** Coarse brightness picture of the victim's name and portrait, to tell victims apart. */
  victim: number[];
}

const CELL = 4;

function victimLook(frame: Uint8Array, top: number): number[] {
  const look: number[] = [];
  for (let y = top + 4; y + CELL <= top + ROW_HEIGHT - 3; y += CELL) {
    for (let x = VICTIM_FROM_X; x + CELL <= VICTIM_TO_X; x += CELL) {
      let sum = 0;
      for (let dy = 0; dy < CELL; dy++) {
        for (let dx = 0; dx < CELL; dx++) {
          const o = ((y + dy) * FEED.width + x + dx) * 3;
          sum += frame[o]! + frame[o + 1]! + frame[o + 2]!;
        }
      }
      look.push(Math.round(sum / (3 * CELL * CELL)));
    }
  }
  return look;
}

export function victimDifference(a: Banner, b: Banner): number {
  const total = a.victim.reduce((sum, value, i) => sum + Math.abs(value - b.victim[i]!), 0);
  return total / a.victim.length;
}

/** Rows from here down can sit behind the game's network stats, which spoil the victim picture. */
const FIRST_COVERED_ROW = 3;

interface Track {
  /** The latest sighting. */
  banner: Banner;
  /** Leftmost and rightmost edge seen so far. Bright scenery can make the measured edge wobble. */
  minEdge: number;
  maxEdge: number;
  first: number;
  last: number;
  counted: boolean;
}

function sameBanner(track: Track, now: Banner, frame: number): boolean {
  const earlier = track.banner;
  if (now.row > earlier.row) return false;
  const stayed = frame - track.last === 1 && now.row === earlier.row;
  const near = Math.abs(now.edge - earlier.edge) <= SAME_BANNER_PX;
  // Banners change look while they animate in, so staying put is proof enough.
  if (stayed && near) return true;
  const sameVictim = victimDifference(earlier, now) <= SAME_VICTIM;
  if (near) return sameVictim || earlier.row >= FIRST_COVERED_ROW;
  const slack = stayed ? WOBBLE_PX : SAME_BANNER_PX;
  return sameVictim && now.edge >= track.minEdge - slack && now.edge <= track.maxEdge + slack;
}

/**
 * The player's own kill banners in one RGB frame.
 * One clear outline edge is enough, because busy backgrounds often hide the other; the yellow
 * portrait and teal bar then rule out scenery and other players' banners.
 */
export function findOwnKills(frame: Uint8Array): Banner[] {
  const banners: Banner[] = [];
  for (let row = 0; row < ROWS; row++) {
    const top = ROW_TOP + Math.round(row * ROW_SPACING);
    // The victim must be an enemy, which rules out dying to the spike or your own ability.
    if (share(frame, top, VICTIM_FROM_X, VICTIM_TO_X, isRed) < 0.1) continue;
    const best = [lineNear(frame, top), lineNear(frame, top + ROW_HEIGHT - 2)]
      .filter((line) => line.length >= MIN_LINE)
      .map(({ from, length }) => ({
        from,
        long: length >= LONG_LINE,
        yellow: share(frame, top, from, from + PORTRAIT_WIDTH, isPortraitYellow),
        // Assist icons are yellow too, but only as tall as the top half of the row.
        lowerYellow: share(frame, top, from, from + PORTRAIT_WIDTH, isPortraitYellow, 19),
        teal: share(frame, top, from + PORTRAIT_WIDTH, from + 260, isTeal),
      }))
      .filter((b) => b.teal >= 0.1 && (b.long
        ? b.yellow >= 0.04 && b.lowerYellow >= 0.005
        : b.yellow >= 0.05 && b.lowerYellow >= 0.02))
      .sort((p, q) => q.yellow - p.yellow)[0];
    if (best) banners.push({ row, edge: best.from, victim: victimLook(frame, top) });
  }
  return banners;
}
/**
 * Turns per-frame banners into kill times by following each banner up the feed.
 * A banner must be seen twice in a row to count, and may then be hidden for a moment.
 */
export function killTimes(frames: Banner[][], secondsPerFrame: number): number[] {
  const times: number[] = [];
  let tracked: Track[] = [];
  frames.forEach((banners, i) => {
    tracked = tracked.filter(({ last, counted }) => i - last <= (counted ? MAX_HIDDEN_FRAMES : 1));
    // Oldest first, like the feed itself, so equal banners pair up in order.
    const candidates = [...tracked];
    for (const banner of banners) {
      const index = candidates.findIndex((c) => sameBanner(c, banner, i));
      if (index === -1) {
        tracked.push({ banner, minEdge: banner.edge, maxEdge: banner.edge, first: i, last: i, counted: false });
        continue;
      }
      const [match] = candidates.splice(index, 1);
      match!.banner = banner;
      match!.minEdge = Math.min(match!.minEdge, banner.edge);
      match!.maxEdge = Math.max(match!.maxEdge, banner.edge);
      match!.last = i;
      if (!match!.counted) {
        match!.counted = true;
        times.push(match!.first * secondsPerFrame);
      }
    }
  });
  return times.sort((a, b) => a - b);
}

/** Long recordings are read in parts of this many seconds, several at once. */
const PART_SECONDS = 120;
/** Each FFmpeg keeps about three threads busy here, so leave some of the computer free. */
export const READERS = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 3)));

let reading = 0;
const waiting: (() => void)[] = [];

/** Runs a job once fewer than READERS others are running, across all files. */
async function whenFree<T>(job: () => Promise<T>): Promise<T> {
  if (reading >= READERS) await new Promise<void>((ready) => waiting.push(ready));
  else reading++;
  try {
    return await job();
  } finally {
    const next = waiting.shift();
    if (next) next(); // Hands this place straight over.
    else reading--;
  }
}

async function readDuration(file: string): Promise<number> {
  let output = '';
  await run(
    'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    (chunk) => (output += chunk.toString()),
  );
  return Number(output);
}

/** Own-kill banners for every sampled frame of a recording, or of one part of it. */
async function readFrames(file: string, part?: { from: number; seconds: number }): Promise<Banner[][]> {
  const { x, y, width, height } = FEED;
  const filter =
    `fps=${SAMPLES_PER_SECOND}${part ? ':start_time=0' : ''},` +
    `crop=iw*${width}/1920:ih*${height}/1080:iw*${x}/1920:ih*${y}/1080,scale=${width}:${height}`;
  const seek = part ? ['-ss', String(part.from), '-t', String(part.seconds)] : [];
  const frameBytes = width * height * 3;
  const frames: Banner[][] = [];
  const frame = Buffer.alloc(frameBytes);
  let filled = 0;
  await run(
    'ffmpeg',
    // Medal writes a keyframe every 0.4 s, so decoding only those is enough and much faster.
    ['-v', 'error', '-nostdin', '-threads', '2', '-skip_frame', 'nokey', ...seek, '-i', file, '-an',
      '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    (chunk) => {
      let used = 0;
      while (used < chunk.length) {
        const copied = chunk.copy(frame, filled, used);
        used += copied;
        filled += copied;
        if (filled === frameBytes) {
          frames.push(findOwnKills(frame));
          filled = 0;
        }
      }
    },
  );
  return frames;
}

/** `onProgress` hears how much of a long recording has been read, from 0 to 1. */
export async function readBanners(file: string, onProgress?: (share: number) => void): Promise<Banner[][]> {
  const duration = await readDuration(file);
  if (!(duration > 1.5 * PART_SECONDS)) return whenFree(() => readFrames(file));
  const count = Math.ceil(duration / PART_SECONDS);
  const framesPerPart = PART_SECONDS * SAMPLES_PER_SECOND;
  let done = 0;
  const parts = await Promise.all(Array.from({ length: count }, async (_, i) => {
    const frames = await whenFree(() => readFrames(file, { from: i * PART_SECONDS, seconds: PART_SECONDS }));
    onProgress?.(++done / count);
    // A part can come out a frame short or long. Even it out so later kills keep their times.
    if (i < count - 1) {
      while (frames.length < framesPerPart) frames.push([]);
      frames.length = framesPerPart;
    }
    return frames;
  }));
  return parts.flat();
}

export async function readOwnKills(file: string, onProgress?: (share: number) => void): Promise<number[]> {
  return killTimes(await readBanners(file, onProgress), 1 / SAMPLES_PER_SECOND);
}
