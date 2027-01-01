import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { Play } from '../src/app/api.ts';
import { cutArgs, freeName } from '../src/app/export.ts';
import { Reviews } from '../src/app/reviews.ts';
import { explain, moveEdge, receive, resetEdges, title, toItem, type Item } from '../src/app/ui/plays.ts';

const play = (start: number, end: number): Play =>
  ({ start, end, score: 0.5, basis: 'kills', kills: [start + 1], reasons: ['1 kill'], keep: false });

test('an export copies the right part with the picture and full mix only', () => {
  const args = cutArgs('in.mp4', 5.5, 12, 'out.mp4');
  const after = (flag: string) => args[args.indexOf(flag) + 1];
  assert.deepEqual([after('-ss'), after('-t'), after('-c')], ['5.500', '6.500', 'copy']);
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
  assert.deepEqual(args.filter((_, i) => args[i - 1] === '-map'), ['0:v:0', '0:a:0?']);
  assert.ok(args.includes('-n'), 'never overwrites a file');
  assert.equal(args.at(-1), 'out.mp4');
  assert.ok(!cutArgs('in.mkv', 0, 1, 'out.mkv').includes('-movflags'));
});

test('exports get the next free name', () => {
  const taken = new Set([join('clips', 'a highlight 1.mp4'), join('clips', 'a highlight 2.mp4')]);
  assert.equal(freeName(join('videos', 'a.mp4'), 'clips', (path) => taken.has(path)), join('clips', 'a highlight 3.mp4'));
});

test('edges stay inside the recording and a second apart', () => {
  const p = play(10, 20);
  assert.equal(moveEdge(p, 'start', -5, 30).start, 0);
  assert.equal(moveEdge(p, 'start', 25, 30).start, 19);
  assert.equal(moveEdge(p, 'end', 99, 30).end, 30);
  assert.equal(moveEdge(p, 'end', 3, 30).end, 11);
});

test('moved edges can be put back, however often they moved', () => {
  const moved = moveEdge(moveEdge(play(10, 20), 'start', 5, 30), 'end', 25, 30);
  assert.deepEqual([moved.start, moved.end], [5, 25]);
  assert.deepEqual(resetEdges(moved), play(10, 20));
  assert.deepEqual(resetEdges(play(10, 20)), play(10, 20));
});

test('a review is remembered until the recording changes', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'reviews-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const [store, video] = [join(folder, 'new', 'reviews.json'), join(folder, 'a.mp4')];
  writeFileSync(video, 'one');
  const review = { duration: 30, plays: [{ ...moveEdge(play(10, 20), 'end', 22, 30), keep: true }] };
  const first = new Reviews(store);
  assert.equal(first.get(video), undefined);
  first.set(video, review);
  first.flush();
  assert.deepEqual(new Reviews(store).get(video), review);
  assert.deepEqual(toItem({ id: 3, name: 'a', review }), { id: 3, name: 'a', ...review });
  writeFileSync(video, 'another recording');
  assert.equal(new Reviews(store).get(video), undefined);
  writeFileSync(store, '{"version":1,"rev');
  writeFileSync(video, 'one');
  assert.equal(new Reviews(store).get(video), undefined, 'a damaged file is ignored');
});

test('results land on the right recording, in time order and not kept', () => {
  const items: Item[] = [{ id: 0, name: 'a', plays: [] }, { id: 1, name: 'b', plays: [] }];
  const reading = receive(items, { id: 1, progress: 0.5 });
  assert.deepEqual([reading[1]!.progress, reading[1]!.duration], [0.5, undefined]);
  const done = receive(reading, { id: 1, duration: 60, highlights: [play(40, 50), play(5, 9)] });
  assert.deepEqual(done[1]!.plays.map((p) => [p.start, p.keep]), [[5, false], [40, false]]);
  assert.deepEqual(done[0], items[0]);
  assert.match(receive(items, { id: 0, error: 'Could not start ffmpeg: spawn ffmpeg ENOENT' })[0]!.error!, /FFmpeg was not found/);
});

test('names and errors are readable', () => {
  assert.equal(title('match.mp4'), 'match.mp4');
  assert.match(title('MedalTVValorant20261213050424541.mp4'), /13/);
  assert.equal(explain("Error invoking remote method 'drop': Error: No such file"), 'No such file');
});
