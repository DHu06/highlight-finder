import { spawn } from 'node:child_process';

export const FRAME_SECONDS = 0.05;
const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = SAMPLE_RATE * FRAME_SECONDS;
export const SILENCE_DB = -90;

/** Loudness of one audio track, one value per 50 ms frame, in dBFS. */
export interface TrackLevels {
  /** Loudness of the whole signal. */
  level: number[];
}

export interface AudioLevels {
  game: TrackLevels;
  /** Voice chat and mic. Empty when the recording has no separate voice tracks. */
  voices: TrackLevels[];
}

export function run(command: string, args: string[], onData: (chunk: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout.on('data', onData);
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', (error) => reject(new Error(`Could not start ${command}: ${error.message}`)));
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} failed (${code}): ${stderr.trim()}`)),
    );
  });
}

export async function countAudioTracks(file: string): Promise<number> {
  let output = '';
  await run(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file],
    (chunk) => (output += chunk.toString()),
  );
  return output.split('\n').filter((line) => line.trim()).length;
}

/**
 * Medal recordings with five tracks were observed to hold: mix, game, (silent), voice chat, mic.
 * The files carry no track names, so any other layout falls back to the first track alone.
 */
export function chooseTracks(trackCount: number): { game: number; voices: number[] } {
  return trackCount === 5 ? { game: 1, voices: [3, 4] } : { game: 0, voices: [] };
}

/** Turns interleaved 16-bit samples into per-frame levels without holding the audio in memory. */
export class LevelMeter {
  readonly tracks: TrackLevels[];
  private readonly channels: number;
  private readonly sum: Float64Array;
  private leftover: Buffer = Buffer.alloc(0);
  private filled = 0;

  constructor(channels: number) {
    this.channels = channels;
    this.tracks = Array.from({ length: channels }, () => ({ level: [] }));
    this.sum = new Float64Array(channels);
  }

  push(chunk: Buffer): void {
    const data = this.leftover.length ? Buffer.concat([this.leftover, chunk]) : chunk;
    const stride = this.channels * 2;
    const usable = data.length - (data.length % stride);
    for (let offset = 0; offset < usable; offset += stride) {
      for (let c = 0; c < this.channels; c++) {
        const sample = data.readInt16LE(offset + c * 2) / 32768;
        this.sum[c]! += sample * sample;
      }
      if (++this.filled === FRAME_SAMPLES) this.endFrame();
    }
    this.leftover = Buffer.from(data.subarray(usable));
  }

  private endFrame(): void {
    for (let c = 0; c < this.channels; c++) {
      this.tracks[c]!.level.push(toDb(this.sum[c]! / FRAME_SAMPLES));
    }
    this.sum.fill(0);
    this.filled = 0;
  }
}

function toDb(power: number): number {
  return power > 0 ? Math.max(SILENCE_DB, 10 * Math.log10(power)) : SILENCE_DB;
}

export async function readLevels(file: string): Promise<AudioLevels> {
  const trackCount = await countAudioTracks(file);
  if (trackCount === 0) throw new Error(`No audio in ${file}`);
  const { game, voices } = chooseTracks(trackCount);
  const wanted = [game, ...voices];

  const mono = wanted
    .map((track, i) => `[0:a:${track}]aresample=${SAMPLE_RATE},aformat=channel_layouts=mono[t${i}]`)
    .join(';');
  const filter =
    wanted.length === 1
      ? mono.replace('[t0]', '[out]')
      : `${mono};${wanted.map((_, i) => `[t${i}]`).join('')}amerge=inputs=${wanted.length}[out]`;

  const meter = new LevelMeter(wanted.length);
  await run(
    'ffmpeg',
    ['-v', 'error', '-nostdin', '-vn', '-i', file, '-filter_complex', filter,
      '-map', '[out]', '-f', 's16le', '-'],
    (chunk) => meter.push(chunk),
  );
  const [gameLevels, ...voiceLevels] = meter.tracks;
  return { game: gameLevels!, voices: voiceLevels };
}
