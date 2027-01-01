# Highlight Finder

Finds the best moments in Valorant recordings and says why it picked each one.

It reads your own kills straight from the kill feed in the video, groups them into plays and ranks them.
There is no game API, no account and no upload: everything runs on your computer, from the video file alone.

```
> npm run detect -- clip.mp4

clip.mp4 (30s)
  5.6-26.6s  score 1.00  [kills] 5 kills in 12s; voices louder than usual
  0.0-3.8s  score 0.45  [kills] 2 kills in 1s; voices louder than usual
```

**Status:** finding, marking and scoring work from the command line. A desktop app for reviewing and
exporting the highlights is next.

## Run it

You need [Node.js](https://nodejs.org) 26 and [FFmpeg](https://ffmpeg.org) on your PATH. It has been built
and tested on Windows 11 with clips recorded by Medal. The commands below use no npm packages, so there is
nothing to install first.

```
npm run detect -- "C:\Medal\Clips\Valorant"    # a folder, or one or more videos
npm run detect -- match.mp4 --json             # the same, as JSON
```

## How it works

1. **Read the kills** ([killfeed.ts](src/core/killfeed.ts)). Valorant outlines your own kills in yellow.
   For each row of the feed, the reader looks for that outline, the yellow behind your portrait, your
   side's teal and the enemy's red. Together these rule out teammates' kills, assists and yellow scenery.
2. **Count each kill once** ([killfeed.ts](src/core/killfeed.ts)). A kill stays on screen for several
   seconds and moves up as older ones leave. The reader follows each banner from frame to frame by its row,
   its left edge and a small picture of the victim.
3. **Listen for reactions** ([audio.ts](src/core/audio.ts)). Medal clips can hold game sound, voice chat and
   mic as separate tracks, so people's voices can be measured apart from the game.
4. **Pick the plays** ([detect.ts](src/core/detect.ts)). Kills within 10 seconds of each other form one play.
   More kills rank higher, and loud voices break ties. If no kills are found, loud moments are used instead.

Medal writes a full frame every 0.4 seconds, so only those are decoded for the kill feed. A 30-second clip
takes about 1.5 seconds on the computer it was built on.

The first version used only sound, and marked almost the whole of every clip as a highlight. That is why
the kill feed comes first now and sound is the fallback.

## Measure it

A highlight is a matter of taste, so the picks are compared with ones marked by hand.

```
npm run label -- "C:\Medal\Clips\Valorant"     # then open http://localhost:4321
npm run score -- "C:\Medal\Clips\Valorant"
```

`label` opens a page for marking highlights with the keyboard: **S** starts one, **E** ends it and **N** moves
to the next clip. Your kills show on the timeline, but the finder's picks don't. The marks are saved in
`labels.json`.

`score` then reports two numbers for the clips you finished:

- **Caught**: how many of the marked highlights were picked.
- **Right picks**: how many of the picks were marked highlights.

A pick counts as right when it shares at least half of the shorter of the two ranges with a marked highlight.
Each pick and each mark can only be matched once.

### Results so far

There is no reliable accuracy number yet. The first pass covers 25 clips, but only 2 highlights are marked in
them. The finder caught both, and made 38 other picks. Two marks are far too few to judge it by, so more
marking comes before any tuning.

## Known limits

- It expects a 16:9 recording with the kill feed in its default place and the default team colours.
- Very bright scenery behind the feed can hide a kill, or make it show up a couple of seconds late. In one
  difficult clip it finds 6 of 7 kills.
- Otherwise, kill times are accurate to about 0.4 seconds, and depend on frequent full frames, as Medal writes.
- It ranks plays by the number of kills, so it can't yet tell a great single kill from an ordinary one.
- The sound fallback is much less reliable than kills.
- It has been tried on short clips, not on full matches.

## Development

```
npm install          # only needed for type checking and the coming desktop app
npm test
npm run typecheck
```

| Path | What it does |
|---|---|
| `src/core` | Reading kills and sound, picking plays, comparing with marks |
| `src/label` | The marking page and its local server |
| `src/*-cli.ts`, `src/cli.ts` | The commands |
| `test` | Tests, run with Node's built-in test runner |
