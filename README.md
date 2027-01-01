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

## Run it

You need [Node.js](https://nodejs.org) 26 and [FFmpeg](https://ffmpeg.org) on your PATH. It has been built
and tested on Windows 11 with clips recorded by Medal.

### The app

```
npm install
npm start
```

Open or drop in recordings, and the app lists the highlights it found, best first. Play them with the up and
down arrows, move their edges on the timeline, tick the ones you want and export them as clips, or join them
into a montage.

- Exports are copied, not re-encoded, so they take about a second and lose no quality. A copy has to begin at
  a full frame, so a clip can start up to 0.4 seconds early.
- Exported clips keep the full sound mix and leave out the separate voice and mic tracks.
- Your recordings are never changed.
- Your ticks and edges are remembered, so a recording you open again is ready at once.

### The command line

This needs no npm packages, so it runs without `npm install`.

```
npm run detect -- "C:\Medal\Clips\Valorant"    # a folder, or one or more videos
npm run detect -- match.mp4 --json             # the same, as JSON
npm run montage -- "C:\Medal\Clips\Valorant" --top 5 --tall --music song.mp3
```

### Montages

A montage joins plays from any number of recordings into one video at 60 frames a second, in the order they
happened. The app uses the plays you ticked. The command picks the best ones itself and saves `montage.mp4`,
or the name you give with `--output`.

- **Wide** is 1920x1080. **Vertical** is 1080x1920, for Shorts and TikTok. Cropping to that shape would cut off
  the kill feed in the corner, so it is shown enlarged above the game.
- **Music** can be any sound file. It is brought to one quiet level, repeats if it is too short and fades out at
  the end. The game sound stays as loud as it was.
- Montages are re-encoded, so they take longer than single clips: about 20 seconds for a 49-second one,
  including finding the plays.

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

Medal writes a full frame every 0.4 seconds, so only those are decoded for the kill feed. Recordings over
3 minutes are read in 2-minute parts, several at once. On the computer it was built on (16 threads), that cut
a 40-minute recording from about 2 minutes to 30 seconds and found the same kills at the same times.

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
- It has been tried on short clips, and on a 40-minute recording made by joining them, but not on a real match.
- Vertical montages take the kill feed from the same fixed place, so they need a 16:9 recording too.

## Development

```
npm install
npm test
npm run typecheck
```

| Path | What it does |
|---|---|
| `src/core` | Reading kills and sound, picking plays, making montages, comparing with marks |
| `src/app` | The desktop app: `main.ts` runs it, `analyzer.ts` reads recordings in its own process, `ui` is the window |
| `src/label` | The marking page and its local server |
| `src/*-cli.ts`, `src/cli.ts` | The commands |
| `test` | Tests, run with Node's built-in test runner. The montage tests use the real FFmpeg |
