import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseTracks, FRAME_SECONDS, LevelMeter, SILENCE_DB, type TrackLevels } from '../src/core/audio.ts';
import { findHighlights } from '../src/core/detect.ts';
import { FEED, findOwnKills, killTimes, type Banner } from '../src/core/killfeed.ts';

const frames = (seconds: number) => Math.round(seconds / FRAME_SECONDS);

function track(seconds: number, loud: [number, number][] = [], db = -40): TrackLevels {
  const level = Array(frames(seconds)).fill(db);
  for (const [from, to] of loud) level.fill(-15, frames(from), frames(to));
  return { level };
}

test('groups nearby kills into one play and ranks bigger plays first', () => {
  const highlights = findHighlights({ game: track(120), voices: [] }, [20, 60, 64, 71]);
  assert.deepEqual(highlights.map((h) => h.kills), [[60, 64, 71], [20]]);
  assert.equal(highlights[0]!.reasons[0], '3 kills in 11s');
  assert.equal(highlights[0]!.start, 54);
  assert.equal(highlights[0]!.end, 74);
});

test('loud voices raise a play but never above one with more kills', () => {
  const voices = [track(120, [[20, 26]])];
  const [first, second, third] = findHighlights({ game: track(120), voices }, [20, 60, 90, 92]);
  assert.deepEqual(first!.kills, [90, 92]);
  assert.deepEqual(second!.kills, [20]);
  assert.match(second!.reasons.join(), /voices/);
  assert.deepEqual(third!.kills, [60]);
});

test('uses loud moments only when there are no kills', () => {
  const levels = { game: track(120, [[30, 36]]), voices: [] };
  const [audio, ...rest] = findHighlights(levels, []);
  assert.equal(rest.length, 0);
  assert.equal(audio!.basis, 'audio');
  assert.ok(audio!.start < 30 && audio!.end > 36);
  assert.deepEqual(findHighlights(levels, [80]).map((h) => h.basis), ['kills']);
});

test('finds nothing in steady, silent or empty audio', () => {
  assert.deepEqual(findHighlights({ game: track(60), voices: [] }, []), []);
  assert.deepEqual(findHighlights({ game: track(60, [], SILENCE_DB), voices: [] }, []), []);
  assert.deepEqual(findHighlights({ game: track(0), voices: [] }, []), []);
});

test('clip ranges stay inside the recording', () => {
  for (const h of findHighlights({ game: track(20), voices: [] }, [1, 19])) {
    assert.ok(h.start >= 0 && h.end <= 20);
  }
});

const banner = (edge: number, look = 100, row = 0): Banner => ({ row, edge, victim: [look, look] });
const A = banner(200);

test('a banner on screen for several frames is one kill', () => {
  const shown = [[A], [A], [banner(201, 103)], [A]];
  assert.deepEqual(killTimes([[], ...shown, [], []], 0.5), [0.5]);
});

test('a flickering or slightly shifted banner is not counted twice', () => {
  assert.deepEqual(killTimes([[A], [A], [], [], [banner(205)], [banner(205)]], 1), [0]);
});

test('a wobbling edge is one kill only while the victim stays the same', () => {
  assert.deepEqual(killTimes([[A], [A], [banner(212)], [A]], 1), [0]);
  // It may also be hidden right after wobbling.
  assert.deepEqual(killTimes([[A], [A], [banner(182)], [], [], [A], [A]], 1), [0]);
  const other = banner(212, 160);
  assert.deepEqual(killTimes([[A], [A], [other], [other]], 1), [0, 2]);
});

test('a banner seen in a single frame is ignored', () => {
  assert.deepEqual(killTimes([[], [A], [], []], 1), []);
});

test('two kills with equal banners count as two', () => {
  const below = banner(200, 100, 1);
  assert.deepEqual(killTimes([[A, below], [A, below]], 1), [0, 0]);
  assert.deepEqual(killTimes([[A], [A], [A, below], [A, below]], 1), [0, 2]);
  // The first banner leaves just as the same victim dies again, lower in the feed.
  assert.deepEqual(killTimes([[A], [A], [below], [below]], 1), [0, 2]);
});

test('a new victim with a name of similar length is a new kill', () => {
  const B = banner(203, 160);
  assert.deepEqual(killTimes([[A], [A], [], [B], [B]], 1), [0, 3]);
});

test('a banner that changes look while animating in is one kill', () => {
  assert.deepEqual(killTimes([[banner(200, 40)], [banner(200, 90)], [A], [A]], 1), [0]);
});

test('a banner moving up from behind the network stats is one kill', () => {
  const covered = banner(200, 180, 3);
  assert.deepEqual(killTimes([[covered], [covered], [banner(200, 100, 2)], [A]], 1), [0]);
});

type Colour = [number, number, number];
const YELLOW: Colour = [230, 245, 130];
const TEAL: Colour = [108, 205, 163];
const RED: Colour = [230, 75, 85];
const WALL: Colour = [100, 95, 95];

/** Draws one feed row: outline, portrait background, killer's bar, victim's bar. */
function drawFeed(row: number, outline: Colour, portrait: Colour, killer: Colour, victim: Colour) {
  const frame = new Uint8Array(FEED.width * FEED.height * 3);
  const fill = (x0: number, x1: number, y0: number, y1: number, colour: Colour) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) frame.set(colour, (y * FEED.width + x) * 3);
  };
  fill(0, FEED.width, 0, FEED.height, WALL);
  const top = 16 + row * 39;
  fill(230, 440, top, top + 33, killer);
  fill(440, 580, top, top + 33, victim);
  fill(230, 290, top, top + 33, portrait);
  fill(230, 440, top, top + 2, outline);
  fill(230, 440, top + 31, top + 33, outline);
  return frame;
}

test('recognises your own kill in any feed row', () => {
  for (const row of [0, 2, 5]) {
    const banners = findOwnKills(drawFeed(row, YELLOW, YELLOW, TEAL, RED));
    assert.equal(banners.length, 1);
    assert.ok(Math.abs(banners[0]!.edge - 230) <= 2);
  }
});

test('a portrait hiding most of the yellow needs a long outline', () => {
  const DARK: Colour = [40, 35, 90];
  // Yellow shows only in the portrait's top left corner and in one thin line lower down.
  const draw = (outline: Colour) => {
    const frame = drawFeed(0, outline, DARK, TEAL, RED);
    for (const y of [19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 40]) {
      for (let x = 230; x < 238; x++) frame.set(YELLOW, (y * FEED.width + x) * 3);
    }
    return frame;
  };
  assert.equal(findOwnKills(draw(YELLOW)).length, 1);
  const short = draw(TEAL);
  for (const y of [16, 17]) for (let x = 230; x < 290; x++) short.set(YELLOW, (y * FEED.width + x) * 3);
  assert.equal(findOwnKills(short).length, 0);
});

test('ignores teammates, enemies, self-deaths and yellow scenery', () => {
  assert.deepEqual(findOwnKills(drawFeed(0, TEAL, TEAL, TEAL, RED)), []);
  assert.deepEqual(findOwnKills(drawFeed(0, RED, RED, RED, TEAL)), []);
  assert.deepEqual(findOwnKills(drawFeed(0, YELLOW, YELLOW, TEAL, TEAL)), []);
  assert.deepEqual(findOwnKills(drawFeed(0, YELLOW, YELLOW, YELLOW, YELLOW)), []);
});

test('level meter gives the same result however the data is chunked', () => {
  const samples = Buffer.alloc(16_000 * 2 * 2);
  for (let i = 0; i < 16_000; i++) {
    samples.writeInt16LE(Math.round(16_000 * Math.sin(i / 10)), i * 4);
  }
  const whole = new LevelMeter(2);
  whole.push(samples);
  const pieces = new LevelMeter(2);
  for (let i = 0; i < samples.length; i += 777) pieces.push(samples.subarray(i, i + 777));
  assert.deepEqual(pieces.tracks, whole.tracks);
  assert.equal(whole.tracks[0]!.level.length, 20);
  assert.ok(whole.tracks[0]!.level[5]! > -12);
  assert.equal(whole.tracks[1]!.level[5], SILENCE_DB);
});

test('uses separate tracks only for the known five-track layout', () => {
  assert.deepEqual(chooseTracks(5), { game: 1, voices: [3, 4] });
  assert.deepEqual(chooseTracks(1), { game: 0, voices: [] });
});
