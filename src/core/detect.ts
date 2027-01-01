import { FRAME_SECONDS, type AudioLevels } from './audio.ts';

export interface Highlight {
  /** Suggested clip range, in seconds. */
  start: number;
  end: number;
  /** 0 to 1. Only comparable between highlights found by the same method. */
  score: number;
  /** What the pick is based on. Audio picks are much less certain. */
  basis: 'kills' | 'audio';
  kills: number[];
  reasons: string[];
}

const SECONDS_BEFORE = 6;
const SECONDS_AFTER = 3;
/** Kills closer together than this belong to the same play. */
const SAME_PLAY_SECONDS = 10;

/** Frames quieter than this count as silence, so they don't drag down a track's normal level. */
const ACTIVE_DB = -60;
const SMOOTH_SECONDS = 3;
const AUDIO_THRESHOLD = 0.5;
const LOUD_VOICES = 0.4;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

/** Centred moving average. */
export function smooth(values: number[], width: number): number[] {
  const half = Math.floor(width / 2);
  const totals = [0];
  for (const value of values) totals.push(totals.at(-1)! + value);
  return values.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(values.length, i + half + 1);
    return (totals[to]! - totals[from]!) / (to - from);
  });
}

/** 0 at the track's usual level, 1 at 12 dB above it, averaged over a few seconds. */
function aboveUsual(level: number[]): number[] {
  const active = level.filter((db) => db > ACTIVE_DB);
  // Under a second of sound is too little to know what "usual" is.
  if (active.length < 1 / FRAME_SECONDS) return level.map(() => 0);
  const usual = median(active);
  return smooth(level.map((db) => clamp01((db - usual) / 12)), Math.round(SMOOTH_SECONDS / FRAME_SECONDS));
}

export function scoreAudio(levels: AudioLevels) {
  const loudness = aboveUsual(levels.game.level);
  const perVoice = levels.voices.map((voice) => aboveUsual(voice.level));
  const voice = loudness.map((_, i) => clamp01(2 * Math.max(0, ...perVoice.map((v) => v[i] ?? 0))));
  const score = loudness.map((l, i) => (levels.voices.length ? 0.75 * l + 0.25 * voice[i]! : l));
  return { score, loudness, voice };
}

function fromKills(kills: number[], voice: number[], duration: number): Highlight[] {
  const plays: number[][] = [];
  for (const kill of [...kills].sort((a, b) => a - b)) {
    const play = plays.at(-1);
    if (play && kill - play.at(-1)! <= SAME_PLAY_SECONDS) play.push(kill);
    else plays.push([kill]);
  }
  return plays.map((play) => {
    const first = play[0]!;
    const last = play.at(-1)!;
    const reactions = voice.slice(
      Math.round(first / FRAME_SECONDS),
      Math.round((last + SECONDS_AFTER) / FRAME_SECONDS),
    );
    const loudVoices = reactions.some((value) => value >= LOUD_VOICES);
    const seconds = Math.max(1, Math.round(last - first));
    const reasons = [play.length === 1 ? '1 kill' : `${play.length} kills in ${seconds}s`];
    if (loudVoices) reasons.push('voices louder than usual');
    return {
      start: Math.max(0, first - SECONDS_BEFORE),
      end: Math.min(duration, last + SECONDS_AFTER),
      // Five kills is an ace. Reactions break ties without outranking another kill.
      score: clamp01((play.length + (loudVoices ? 0.5 : 0)) / 5.5),
      basis: 'kills',
      kills: play,
      reasons,
    };
  });
}

function fromAudio(audio: ReturnType<typeof scoreAudio>, duration: number): Highlight[] {
  const found: Highlight[] = [];
  const { score, voice } = audio;
  for (let i = 0; i < score.length; i++) {
    if (score[i]! < AUDIO_THRESHOLD) continue;
    const from = i;
    let peak = i;
    while (i + 1 < score.length && score[i + 1]! >= AUDIO_THRESHOLD) {
      i++;
      if (score[i]! > score[peak]!) peak = i;
    }
    const start = Math.max(0, from * FRAME_SECONDS - SECONDS_BEFORE);
    const end = Math.min(duration, (i + 1) * FRAME_SECONDS + SECONDS_AFTER);
    const reasons = ['louder than usual'];
    if (voice[peak]! >= LOUD_VOICES) reasons.push('voices louder than usual');
    const previous = found.at(-1);
    if (previous && start <= previous.end) {
      previous.end = end;
      if (score[peak]! > previous.score) Object.assign(previous, { score: score[peak]!, reasons });
    } else {
      found.push({ start, end, score: score[peak]!, basis: 'audio', kills: [], reasons });
    }
  }
  return found;
}

/** Uses kills when the feed shows any, otherwise falls back to loud moments. Best first. */
export function findHighlights(levels: AudioLevels, kills: number[]): Highlight[] {
  const audio = scoreAudio(levels);
  const duration = levels.game.level.length * FRAME_SECONDS;
  const found = kills.length
    ? fromKills(kills, audio.voice, duration)
    : fromAudio(audio, duration);
  return found.sort((a, b) => b.score - a.score || a.start - b.start);
}
