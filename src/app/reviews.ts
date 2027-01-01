import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Review } from './api.ts';

/** Raise this when the finder changes enough that old results should be thrown away. */
const VERSION = 1;
const MOST_REVIEWS = 1000;
const SAVE_DELAY_MS = 500;

/** Changes whenever the recording itself does, so a replaced file is read again. */
function keyOf(file: string): string {
  const { size, mtimeMs } = statSync(file);
  return `${file}|${size}|${Math.round(mtimeMs)}`;
}

/** Remembers what was found in each recording and what the user changed, in one small file. */
export class Reviews {
  private readonly path: string;
  private readonly saved: Map<string, Review>;
  private timer: NodeJS.Timeout | undefined;

  constructor(path: string) {
    this.path = path;
    this.saved = new Map(load(path));
  }

  get(file: string): Review | undefined {
    return this.saved.get(keyOf(file));
  }

  /** Saves soon rather than now, because dragging an edge changes a review many times a second. */
  set(file: string, review: Review): void {
    const key = keyOf(file);
    this.saved.delete(key); // Adding it again makes it the newest.
    this.saved.set(key, review);
    for (const oldest of this.saved.keys()) {
      if (this.saved.size <= MOST_REVIEWS) break;
      this.saved.delete(oldest);
    }
    this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** Writes anything still waiting. */
  flush(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      // Renaming a finished file means a crash can't leave half of one behind.
      const draft = `${this.path}.new`;
      writeFileSync(draft, JSON.stringify({ version: VERSION, reviews: [...this.saved] }));
      renameSync(draft, this.path);
    } catch (error) {
      console.error(`Could not save reviews: ${(error as Error).message}`);
    }
  }
}

/** A missing or damaged file only costs reading the recordings again, so start fresh. */
function load(path: string): [string, Review][] {
  try {
    const { version, reviews } = JSON.parse(readFileSync(path, 'utf8'));
    return version === VERSION && Array.isArray(reviews) ? reviews : [];
  } catch {
    return [];
  }
}
