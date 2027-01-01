import type { Highlight } from '../core/detect.ts';
import type { Shape } from '../core/montage.ts';

/** What the window and the rest of the app say to each other. */
export interface Recording {
  id: number;
  name: string;
  /** What is remembered from last time, when this recording was reviewed before. */
  review?: Review;
}

/** A highlight the finder suggested, with the user's changes. */
export interface Play extends Highlight {
  keep: boolean;
  /** Where the finder put the edges, once the user has moved them. */
  found?: { start: number; end: number };
}

export interface Review {
  duration: number;
  /** In the order they happen. */
  plays: Play[];
}

/** News about a recording: how far reading has got (0 to 1), what was found, or what went wrong. */
export type Analyzed = { id: number } & (
  { progress: number } | { duration: number; highlights: Highlight[] } | { error: string }
);

/** A part of a recording to save as its own clip. */
export interface Cut {
  id: number;
  start: number;
  end: number;
}

export interface Exported {
  files: string[];
  errors: string[];
}

export interface Api {
  /** Recordings named when the app was started. */
  initial(): Promise<Recording[]>;
  /** Asks the user for videos or a folder. Returns only recordings that were not open yet. */
  choose(kind: 'files' | 'folder'): Promise<Recording[]>;
  drop(files: File[]): Promise<Recording[]>;
  onAnalyzed(listener: (result: Analyzed) => void): () => void;
  /** Remembers a recording's highlights for next time. */
  saveReview(id: number, review: Review): void;
  /** Asks where to save, then saves each cut. Null when the user cancels. */
  exportCuts(cuts: Cut[]): Promise<Exported | null>;
  /** Asks for a song to play under montages. Returns its name, or null when the user cancels. */
  chooseMusic(): Promise<string | null>;
  /** Asks where to save, then joins the cuts into one video. Null when the user cancels. */
  makeMontage(cuts: Cut[], look: { shape: Shape; music: boolean }): Promise<Exported | null>;
  onExportProgress(listener: (done: number) => void): () => void;
  /** Shows an exported clip in its folder. */
  reveal(file: string): Promise<void>;
}
