# Highlight Finder

Finds the best moments in Valorant recordings and says why it picked each one.

## Use

Needs Node.js 26 and FFmpeg.

```
npm install
npm run detect -- "C:\Medal\Clips\Valorant"
npm run detect -- match.mp4 --json
npm test
```

## Measure it

```
npm run label -- "C:\Medal\Clips\Valorant"
npm run score -- "C:\Medal\Clips\Valorant"
```

`label` starts a page at http://localhost:4321 for marking the real highlights by hand. Your kills
show in yellow on the timeline. The finder's picks are never shown, but they are built from the same kills,
so mark what you would post, not every kill. Marks are saved in `labels.json`.

`score` compares the picks with the marks on finished clips. A pick is right when it shares at least half
of the shorter of the two ranges with a marked highlight, and each can only be matched once.

- **Caught**: how many of the marked highlights were picked.
- **Right picks**: how many of the picks were marked highlights.

## How it works

1. **Kills** (`src/core/killfeed.ts`): Valorant outlines your own kills in yellow. The reader looks for
   that outline, the yellow portrait and the teal and red bars, then follows each banner up the feed so
   it is counted once. Only keyframes are decoded, which keeps it fast.
2. **Audio** (`src/core/audio.ts`): Medal clips can hold game sound, voice chat and mic as separate
   tracks, so the game's volume and people's reactions are measured separately.
3. **Picks** (`src/core/detect.ts`): kills within 10 seconds form one play. More kills rank higher and
   loud voices break ties. If no kills are found, loud moments are used instead.

## Known limits

- Kill reading expects a 16:9 recording, the default feed position and default team colours.
- Times are accurate to about 0.4 s, and it relies on frequent keyframes, as Medal writes.
- Very bright backgrounds can hide a kill banner.
- The audio fallback is much less reliable than kills.
- It has only been checked on short clips, not full matches.
