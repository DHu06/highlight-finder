import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Result } from '../src/core/analyze.ts';
import { run } from '../src/core/audio.ts';
import type { Highlight } from '../src/core/detect.ts';
import { FEED } from '../src/core/killfeed.ts';
import { makeMontage } from '../src/core/montage.ts';
import { pickBest } from '../src/core/pick.ts';

// These run the real FFmpeg on small made-up recordings.
const folder = mkdtempSync(join(tmpdir(), 'montage-test-'));
const path = (name: string) => join(folder, name);
after(() => rmSync(folder, { recursive: true, force: true }));

const TONE = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=4'];
const record = (name: string, size: string, rate: number, colour: string, sound: string[]) => run('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', `color=${colour}:size=${size}:rate=${rate}:duration=4`, ...sound,
  '-c:v', 'libx264', '-preset', 'ultrafast', path(name),
], () => {});

before(() => Promise.all([
  record('red.mp4', '640x360', 30, 'red', TONE),
  record('blue silent.mp4', '400x300', 60, 'blue', []),
]));

async function output(command: string, args: string[]): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await run(command, args, (chunk) => chunks.push(chunk));
  return Buffer.concat(chunks);
}

async function probe(file: string) {
  const { streams, format } = JSON.parse(String(await output(
    'ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file])));
  return { video: streams[0], audio: streams[1], count: streams.length, seconds: Number(format.duration) };
}

/** The colour at a moment and place, by default the middle of the picture. */
const colourAt = (file: string, time: number, place = '(iw-2)/2:(ih-2)/2') => output('ffmpeg', [
  '-v', 'error', '-ss', String(time), '-i', file, '-frames:v', '1', '-vf', `crop=2:2:${place},scale=1:1`,
  '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);

test('joins parts of different recordings in order, with sound throughout', async () => {
  const target = path('joined.mp4');
  const steps: number[] = [];
  await makeMontage([
    { file: path('red.mp4'), start: 1, end: 2.5 },
    { file: path('blue silent.mp4'), start: 0, end: 1 },
    { file: path('red.mp4'), start: 2, end: 3 },
  ], target, { onProgress: (done) => steps.push(done) });
  const { video, audio, count, seconds } = await probe(target);
  assert.deepEqual([video.width, video.height, video.avg_frame_rate, count], [1920, 1080, '60/1', 2]);
  assert.ok(Math.abs(seconds - 3.5) < 0.1, `lasts ${seconds}`);
  assert.ok(Math.abs(Number(audio.duration) - Number(video.duration)) < 0.1, 'sound and picture end together');
  assert.deepEqual(steps, [1, 2, 3, 4]);
  for (const [time, channel] of [[0.5, 0], [2, 2], [3, 0]] as const) {
    const colour = await colourAt(target, time);
    assert.ok(colour[channel]! > 150 && colour[2 - channel]! < 80, `${time}s is ${[...colour]}`);
  }
});

test('a tall montage shows the kill feed above the middle of the game', async () => {
  // Green where the kill feed is, blue elsewhere at the sides, red in the middle.
  const { x, y, width, height } = FEED;
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:size=1920x1080:rate=30:duration=1',
    '-vf', `drawbox=560:0:800:1080:red:fill,drawbox=${x}:${y}:${width}:${height}:green:fill`,
    '-c:v', 'libx264', '-preset', 'ultrafast', path('layout.mp4')], () => {});
  const target = path('tall.mp4');
  await makeMontage([{ file: path('layout.mp4'), start: 0, end: 1 }], target, { shape: 'tall' });
  const { video } = await probe(target);
  assert.deepEqual([video.width, video.height], [1080, 1920]);
  const strongest = async (place: string) => {
    const colour = [...await colourAt(target, 0.5, place)];
    return ['red', 'green', 'blue'][colour.indexOf(Math.max(...colour))];
  };
  assert.deepEqual(await Promise.all(['10:10', '1060:430', '20:1200', '1060:1200', '540:470'].map(strongest)),
    ['green', 'green', 'red', 'red', 'red']);
});

/** Average loudness in dB of part of a file, near one pitch. */
async function loudness(file: string, from: number, seconds: number, pitch: number): Promise<number> {
  const sound = await output('ffmpeg', ['-v', 'error', '-ss', String(from), '-t', String(seconds), '-i', file,
    '-af', `bandpass=f=${pitch}:width_type=h:w=40`, '-ac', '1', '-f', 'f32le', '-']);
  const samples = new Float32Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + (sound.length & ~3)));
  return 10 * Math.log10(samples.reduce((sum, value) => sum + value * value, 0) / samples.length + 1e-12);
}

test('music repeats under the game sound and fades out, without changing the length', async () => {
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=2000:duration=1.5', path('song.mp3')], () => {});
  const parts = [{ file: path('red.mp4'), start: 0, end: 4 }, { file: path('red.mp4'), start: 0, end: 4 }];
  const [plain, mixed] = [path('plain.mp4'), path('mixed.mp4')];
  await Promise.all([makeMontage(parts, plain), makeMontage(parts, mixed, { music: path('song.mp3') })]);
  assert.ok(Math.abs((await probe(mixed)).seconds - 8) < 0.1);
  const [without, early, late, end, gameBefore, gameAfter] = await Promise.all([
    loudness(plain, 1, 3, 2000), loudness(mixed, 1, 1, 2000), loudness(mixed, 4.5, 1, 2000),
    loudness(mixed, 7.8, 0.15, 2000), loudness(plain, 1, 3, 440), loudness(mixed, 1, 3, 440),
  ]);
  assert.ok(early > without + 20, 'the music can be heard');
  assert.ok(Math.abs(late - early) < 4, 'it carries on after the song ends');
  assert.ok(end < early - 10, 'it fades out');
  assert.ok(Math.abs(gameAfter - gameBefore) < 1, 'the game is as loud as before');
  await assert.rejects(makeMontage(parts, path('no.mp4'), { music: path('blue silent.mp4') }), /No sound/);
});

test('never replaces a recording, or anything else when it fails', async () => {
  const red = readFileSync(path('red.mp4'));
  await assert.rejects(makeMontage([{ file: path('red.mp4'), start: 0, end: 1 }], path('red.mp4')), /replace/);
  assert.deepEqual(readFileSync(path('red.mp4')), red);
  writeFileSync(path('older.mp4'), 'older');
  const missing = { file: path('missing.mp4'), start: 0, end: 1 };
  await assert.rejects(makeMontage([missing], path('older.mp4')));
  assert.equal(readFileSync(path('older.mp4'), 'utf8'), 'older');
  await assert.rejects(makeMontage([missing], path('new.mp4')));
  assert.ok(!existsSync(path('new.mp4')));
  await assert.rejects(makeMontage([], path('new.mp4')), /at least one/);
});

test('picks the best plays and puts them back in the order they happened', () => {
  const play = (start: number, score: number, basis: Highlight['basis'] = 'kills'): Highlight =>
    ({ start, end: start + 5, score, basis, kills: [], reasons: [] });
  const results: Result[] = [
    { file: 'a', duration: 60, highlights: [play(40, 0.9), play(10, 0.5), play(20, 0.1)] },
    { file: 'broken', error: 'No audio' },
    { file: 'b', duration: 60, highlights: [play(5, 0.7), play(30, 1, 'audio')] },
  ];
  assert.deepEqual(pickBest(results, 3).map(({ file, start }) => [file, start]), [['a', 10], ['a', 40], ['b', 5]]);
});
