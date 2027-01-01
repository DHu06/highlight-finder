import type { Analyzed, Play, Recording } from '../api.ts';

export interface Item {
  id: number;
  name: string;
  /** Missing while the recording is still being read. */
  duration?: number;
  error?: string;
  /** How much of a long recording has been read, from 0 to 1. */
  progress?: number;
  /** In the order they happen. */
  plays: Play[];
}

const MIN_SECONDS = 1;

export const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Medal puts the date and time in its file names. Other recordings keep their name. */
export function title(name: string): string {
  const parts = /(20\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\d{5}\.\w+$/.exec(name);
  if (!parts) return name;
  const [, year, month, day, hour, minute] = parts.map(Number);
  const when = new Date(year!, month! - 1, day, hour, minute);
  return when.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function toItem({ id, name, review }: Recording): Item {
  return { id, name, duration: review?.duration, plays: review?.plays ?? [] };
}

export function receive(items: Item[], result: Analyzed): Item[] {
  return items.map((item) => {
    if (item.id !== result.id) return item;
    if ('progress' in result) return { ...item, progress: result.progress };
    if ('error' in result) return { ...item, error: explain(result.error) };
    const plays = result.highlights.map((h) => ({ ...h, keep: false })).sort((a, b) => a.start - b.start);
    return { ...item, duration: result.duration, plays };
  });
}

export function explain(message: string): string {
  if (message.includes('ENOENT') && /ff(mpeg|probe)/.test(message)) {
    return 'FFmpeg was not found. Install it, then restart the app.';
  }
  return message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');
}

/** Moves one end of a play, keeping it inside the recording and at least a second long. */
export function moveEdge(play: Play, edge: 'start' | 'end', time: number, duration: number): Play {
  const moved = { ...play, found: play.found ?? { start: play.start, end: play.end } };
  return edge === 'start'
    ? { ...moved, start: Math.max(0, Math.min(time, play.end - MIN_SECONDS)) }
    : { ...moved, end: Math.min(duration, Math.max(time, play.start + MIN_SECONDS)) };
}

/** Puts both ends back where the finder had them. */
export function resetEdges({ found, ...play }: Play): Play {
  return { ...play, ...found };
}
